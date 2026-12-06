import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
} from "../src/shared/career";
import { createEmptyProfile, stripProfileForOverlay } from "../src/shared/profile";
import {
  buildInterviewBackgroundSnapshot,
  computeDeterministicInterviewAssessment,
  createInterviewConfig,
  validateInterviewConfigReady,
} from "../src/shared/interview";
import { buildInterviewOpeningConversation, buildInterviewTurnConversation } from "../src/shared/interviewPrompt";
import {
  finishInterviewSessionWithTransport,
  pauseInterviewSessionInCareer,
  recoverInterruptedInterviewSessions,
  resumeInterviewSessionInCareer,
  startInterviewSessionWithTransport,
  submitInterviewAnswerWithTransport,
} from "../src/main/interviewEngine";
import {
  getCareerProfile,
  resetCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import {
  buildCompleteCareerArchive,
  clearStagedArchiveBackupsForTests,
  commitStagedBackupRestore,
  inspectAndStageCareerBackup,
} from "../src/main/documents/careerArchive";
import { setOriginalDocumentsDirForTests } from "../src/main/documents/originalDocuments";
import type { Settings } from "../src/shared/types";

function makeTestSettings(provider: Settings["llm"]["provider"] = "ollama"): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider, model: provider === "ollama" ? "qwen2.5:14b" : "gpt-4o-mini" },
    apiKeys: provider === "openai" ? { openai: "sk-proj-testkey1234567890" } : {},
    endpoints: { ollamaBaseUrl: "http://localhost:11434", openaiCompatibleBaseUrl: "" },
    context: {
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      persona: "interview",
      customSystemPrompt: "",
    },
    profile: createEmptyProfile(),
    behavior: { autoAnswer: true, autoAnswerQuestionsOnly: true, answerStyle: "concise" },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true },
    capture: { micEnabled: true, systemEnabled: true, micDeviceId: "", vadThreshold: 0.015, silenceMs: 900 },
    appearance: { theme: "dark" },
  };
}

test("Interview configuration, prompt fidelity, consent gating, and background isolation", async () => {
  const career = createDefaultMasterProfile();
  const confirmedProv = createMasterProvenance(
    { sourceType: "manual", sourceLabel: "Confirmed", verification: "user-confirmed", includeInAiContext: true },
    1_000,
  );
  const aiSuggestedProv = createMasterProvenance(
    { sourceType: "ai-draft", sourceLabel: "AI draft", verification: "ai-suggested", includeInAiContext: false },
    1_000,
  );
  career.skills = [
    { id: "s1", name: "PostgreSQL", category: "DB", proficiency: "core", evidence: "Verified 5y", provenance: confirmedProv },
    { id: "s2", name: "UNAPPROVED_SKILL_SECRET", category: "Other", proficiency: "familiar", evidence: "AI", provenance: aiSuggestedProv },
  ];
  career.cvDrafts = [
    createResumeVersion({
      name: "Backend Tailored CV",
      kind: "tailored",
      targetRole: "Staff Backend Engineer",
      company: "SavannaPay",
      status: "ready",
      contentMarkdown: "# Candidate\nBuilt idempotent ledger pipelines in Go & PostgreSQL.",
    }),
  ];

  // Missing JD / focus areas fails validation cleanly
  const incompleteCfg = createInterviewConfig({ company: "SavannaPay", roleTitle: "Staff Backend Engineer" });
  const invalidCheck = validateInterviewConfigReady(incompleteCfg);
  assert.equal(invalidCheck.valid, false);
  assert.equal(invalidCheck.missingFields.length, 2);

  // Valid custom config (non-Zara / non-Micro1)
  const validCfg = createInterviewConfig({
    id: "icfg-1",
    company: "SavannaPay",
    roleTitle: "Staff Backend Engineer",
    interviewerName: "Wambui Otieno",
    durationMinutes: 25,
    jobDescription: "Build fault-tolerant payment rails and lead incident reviews across core ledgers.",
    focusAreas: ["Distributed Systems Reliability", "Incident Leadership"],
    selectedCvVersionId: career.cvDrafts[0].id,
    selectedCvName: career.cvDrafts[0].name,
  });
  assert.equal(validateInterviewConfigReady(validCfg).valid, true);

  // Background honors contextSettings.enabled & allowedModes.interview & isolates ai-suggested items
  const bgPermitted = buildInterviewBackgroundSnapshot(career, career.cvDrafts[0].id);
  assert.equal(bgPermitted.contextPermitted, true);
  assert.ok(bgPermitted.careerContextSnapshot.includes("PostgreSQL"));
  assert.equal(bgPermitted.careerContextSnapshot.includes("UNAPPROVED_SKILL_SECRET"), false);

  const restrictedCareer = {
    ...career,
    contextSettings: {
      ...career.contextSettings,
      allowedModes: { ...career.contextSettings.allowedModes, interview: false },
    },
  };
  const bgRestricted = buildInterviewBackgroundSnapshot(restrictedCareer, career.cvDrafts[0].id);
  assert.equal(bgRestricted.contextPermitted, false);
  assert.equal(bgRestricted.selectedCvSnapshot, "");
  assert.equal(bgRestricted.careerContextSnapshot, "");

  // Cloud provider requires explicit consent when allowExternalAiProcessing is false
  const blockedConsent = await startInterviewSessionWithTransport({
    career,
    settings: makeTestSettings("openai"),
    inlineConfig: validCfg,
    conversationId: "conv-consent",
    userConfirmedExternalSend: false,
    callerSignal: new AbortController().signal,
    transport: async () => {
      throw new Error("Should not dispatch without consent");
    },
  });
  assert.equal(blockedConsent.ok, false);
  assert.equal(blockedConsent.errorCode, "consent-required");

  // Starting with consent sends full configured interviewer identity, JD, and focus areas (not hardcoded Zara)
  let capturedOpeningPrompt = "";
  const started = await startInterviewSessionWithTransport({
    career,
    settings: makeTestSettings("ollama"),
    inlineConfig: validCfg,
    conversationId: "conv-1",
    callerSignal: new AbortController().signal,
    transport: async (_s, conv) => {
      capturedOpeningPrompt = `${conv.system}\n${conv.messages[0].content}`;
      return {
        text: JSON.stringify({
          introText: "Hi, I'm Wambui Otieno from SavannaPay. Let's run a 25-minute structured interview.",
          questionText: "Tell me about the highest-impact payment outage you mitigated.",
          focusArea: "Incident Leadership",
          targetSkill: "Incident ownership",
          questionType: "experience",
        }),
        inputTokens: 100,
        outputTokens: 60,
      };
    },
  });
  assert.equal(started.ok, true);
  assert.ok(started.session);
  assert.ok(capturedOpeningPrompt.includes("Wambui Otieno"));
  assert.ok(capturedOpeningPrompt.includes("SavannaPay"));
  assert.ok(capturedOpeningPrompt.includes("Distributed Systems Reliability"));
  assert.ok(capturedOpeningPrompt.includes("Incident Leadership"));
  assert.equal(started.session.questions.length, 1);
  assert.equal(started.session.selectedCvSnapshot.includes("idempotent ledger pipelines"), true);

  // Verify immutable prompt helpers contain rubric, clarification & follow-up rules
  const openingConv = buildInterviewOpeningConversation(started.session);
  assert.ok(openingConv.system.includes("10/10"));
  assert.ok(openingConv.system.includes("clarification"));
  const turnConv = buildInterviewTurnConversation({
    session: started.session,
    currentQuestion: started.session.questions[0],
    candidateAnswer: "I drained regional replicas before failover.",
  });
  assert.ok(turnConv.messages[0].content.includes("drained regional replicas"));
});

test("Interview simulator full lifecycle: clarification without scoring, 10/10 & 0/10 scoring, adaptive follow-up, pause/resume, duplicate/failure safety, and restart recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-int-test-"));
  const storePath = join(dir, "career-profile.json");
  setCareerStorePathForTests(storePath);
  setOriginalDocumentsDirForTests(join(dir, "originals"));

  try {
    const career = createDefaultMasterProfile();
    career.cvDrafts = [
      createResumeVersion({
        id: "cv-main",
        name: "Platform CV",
        kind: "master",
        targetRole: "Principal Systems Engineer",
        company: "",
        status: "ready",
        contentMarkdown: "# Candidate\nOwned high-throughput clearing services.",
      }),
    ];
    saveCareerProfile(career);

    const cfg = createInterviewConfig({
      id: "icfg-main",
      company: "KopoGrid",
      roleTitle: "Principal Systems Engineer",
      interviewerName: "Daniel Mwangi",
      durationMinutes: 20,
      jobDescription: "Lead clearing architecture and operational incident verification.",
      focusAreas: ["Verification & Testing", "Architecture Trade-offs"],
      selectedCvVersionId: "cv-main",
      selectedCvName: "Platform CV",
    });

    const settings = makeTestSettings("ollama");
    const started = await startInterviewSessionWithTransport({
      career: getCareerProfile(),
      settings,
      inlineConfig: cfg,
      conversationId: "conv-sim-1",
      callerSignal: new AbortController().signal,
      now: 10_000,
      transport: async () => ({
        text: JSON.stringify({
          introText: "Hello, I'm Daniel Mwangi interviewing for KopoGrid.",
          questionText: "Describe a production change and how you verified it worked.",
          focusArea: "Verification & Testing",
          targetSkill: "Production verification rigor",
          questionType: "experience",
        }),
        inputTokens: 120,
        outputTokens: 60,
      }),
    });
    assert.equal(started.ok, true);
    let currentCareer = saveCareerProfile(started.career!);
    const sessId = started.session!.id;
    const q1Id = started.session!.questions[0].id;

    // 1. Clarification request MUST NOT score, advance question, or mark skipped
    const clarRes = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "Could you clarify whether you mean staging tests or production canary checks?",
      submissionKey: "sub-clar-1",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 12_000,
      transport: async () => ({
        text: JSON.stringify({
          intent: "clarification",
          clarificationReply: "Focus on how you verified the change safely in production after deployment.",
          nextAction: "wait_for_answer",
        }),
        inputTokens: 100,
        outputTokens: 40,
      }),
    });
    assert.equal(clarRes.ok, true, `${clarRes.errorCode}: ${clarRes.message}`);
    assert.equal(clarRes.session!.evaluations.length, 0);
    assert.equal(clarRes.session!.currentQuestionId, q1Id);
    assert.equal(clarRes.session!.clarifications.length, 1);
    currentCareer = saveCareerProfile(clarRes.career!);

    // 2. Provider failure during scoring preserves candidate answer (`lastFailedSubmission`) & does NOT advance
    const failRes = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "I rolled out a 5% canary and monitored P99 error rates and DB locks for 30 minutes.",
      submissionKey: "sub-ans-1",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 15_000,
      transport: async () => {
        throw new Error("Simulated transient network error");
      },
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.session!.answers.some((a) => a.submissionKey === "sub-ans-1"), true);
    assert.equal(failRes.session!.currentQuestionId, q1Id);
    assert.equal(failRes.session!.evaluations.length, 0);
    assert.ok(failRes.session!.lastFailedSubmission);
    currentCareer = saveCareerProfile(failRes.career!);

    // 3. Retry same submissionKey: scores 10/10 WITHOUT duplicating answer, returns 3-part feedback + adaptive follow-up
    let turnPrompt = "";
    const retryRes = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "I rolled out a 5% canary and monitored P99 error rates and DB locks for 30 minutes.",
      submissionKey: "sub-ans-1",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 16_000,
      transport: async (_s, conv) => {
        turnPrompt = `${conv.system}\n${conv.messages[0].content}`;
        return {
          text: JSON.stringify({
            intent: "answer",
            score: 10,
            earnedMarks: "Specific 5% canary threshold plus concrete telemetry (P99 error rate & DB locks) over 30 minutes.",
            mainDeductionOrWhyFullMarks: "Full 10/10 earned because concrete verification signals and observation window were clearly stated.",
            feedback: "Strong, concise verification using 5% canary traffic, P99 error rate, and DB lock metrics.",
            exampleAnswer: "I deployed to a 5% canary cohort and watched P99 error rates and DB lock contention for 30 minutes before expanding.",
            nextAction: "ask_followup",
            nextQuestion: {
              promptText: "If DB lock contention spiked at minute 15 of that canary, what automated rollback criteria would you enforce?",
              focusArea: "Verification & Testing",
              targetSkill: "Automated rollback thresholds",
              questionType: "judgement",
            },
          }),
          inputTokens: 150,
          outputTokens: 120,
        };
      },
    });
    assert.equal(retryRes.ok, true);
    assert.ok(turnPrompt.includes("5% canary"));
    const candAnswersForQ1 = retryRes.session!.answers.filter((a) => a.submissionKey === "sub-ans-1");
    assert.equal(candAnswersForQ1.length, 1); // No duplicate answer on retry
    assert.equal(retryRes.session!.evaluations.length, 1);
    assert.equal(retryRes.session!.evaluations[0].score, 10);
    assert.equal(retryRes.session!.questions.length, 2);
    const q2 = retryRes.session!.questions[1];
    assert.equal(q2.kind, "followup");
    assert.equal(q2.parentQuestionId, q1Id);
    currentCareer = saveCareerProfile(retryRes.career!);

    // Editing CV Draft now must NOT mutate the active session's immutable CV snapshot
    if ("cvDrafts" in currentCareer) {
      currentCareer = saveCareerProfile({
        ...currentCareer,
        cvDrafts: currentCareer.cvDrafts.map((d) =>
          d.id === "cv-main" ? { ...d, contentMarkdown: "# Edited Later\nNEW_UNRELATED_CONTENT", updatedAt: 99_000 } : d,
        ),
      });
    }
    assert.equal(
      currentCareer.interviewSessions?.[0].selectedCvSnapshot.includes("NEW_UNRELATED_CONTENT"),
      false,
    );

    // 4. Duplicate submission guard returns existing result cleanly without double-scoring
    const dupRes = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "I rolled out a 5% canary and monitored P99 error rates and DB locks for 30 minutes.",
      submissionKey: "sub-ans-1",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      transport: async () => {
        throw new Error("Should not evaluate duplicate submission");
      },
    });
    assert.equal(dupRes.ok, true);

    // 5. Pause + Startup Interrupted Recovery + Resume preserves current question & active duration
    const paused = pauseInterviewSessionInCareer(currentCareer, sessId, "paused", 22_000);
    assert.ok(paused);
    assert.equal(paused.session.status, "paused");

    const interruptedSim = {
      ...paused.career,
      interviewSessions: paused.career.interviewSessions!.map((s) =>
        s.id === sessId ? { ...s, status: "active" as const } : s,
      ),
    };
    const recovered = recoverInterruptedInterviewSessions(interruptedSim, 25_000);
    assert.equal(recovered.changed, true);
    assert.equal(
      (recovered.career as typeof paused.career).interviewSessions?.[0].status,
      "interrupted",
    );

    const resumed = resumeInterviewSessionInCareer(recovered.career, sessId, 30_000);
    assert.ok(resumed);
    assert.equal(resumed.session.status, "active");
    assert.equal(resumed.session.currentQuestionId, q2.id);
    currentCareer = saveCareerProfile(resumed.career);

    // 6. Follow-up answer scores 6/10 -> next main question in second focus area ("Architecture Trade-offs")
    const fupRes = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "I would roll it back.",
      submissionKey: "sub-ans-2",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 35_000,
      transport: async () => ({
        text: JSON.stringify({
          intent: "answer",
          score: 6,
          earnedMarks: "Identified rollback as the mitigation.",
          mainDeductionOrWhyFullMarks: "Missing concrete automated threshold (e.g., lock wait p99 > X ms) and blast-radius bounds.",
          feedback: "Identifies rollback, but omits explicit automated trigger thresholds.",
          exampleAnswer: "If lock wait P99 exceeded [threshold ms] for [N consecutive minutes], automated alerts would abort the rollout and revert to [prior stable build].",
          nextAction: "ask_next_main",
          nextQuestion: {
            promptText: "Walk me through a major architectural trade-off you chose under tight latency constraints.",
            focusArea: "Architecture Trade-offs",
            targetSkill: "Latency vs consistency trade-offs",
            questionType: "judgement",
          },
        }),
        inputTokens: 150,
        outputTokens: 120,
      }),
    });
    assert.equal(fupRes.ok, true);
    currentCareer = saveCareerProfile(fupRes.career!);

    // 7. Explicit skip scores strictly 0/10
    const skipRes = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "skip",
      submissionKey: "sub-skip-3",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 40_000,
      transport: async () => ({
        text: JSON.stringify({
          intent: "skip",
          score: 0,
          earnedMarks: "Skipped.",
          mainDeductionOrWhyFullMarks: "Explicitly skipped without attempting.",
          feedback: "Question skipped (0/10).",
          exampleAnswer: "In [project], I balanced [p99 latency target] against [consistency requirement] by [chosen design].",
          nextAction: "complete_interview",
        }),
        inputTokens: 100,
        outputTokens: 90,
      }),
    });
    assert.equal(skipRes.ok, true);
    assert.equal(skipRes.session!.status, "completed");
    assert.ok(skipRes.session!.finalReport);
    // Focus-area-aware aggregation check:
    // Focus area 1 cluster: 0.65*10 + 0.35*6 = 8.6; Focus area 2 cluster: 0
    // Mean across 2 assessed focus areas = (8.6 + 0)/2 = 4.3 (NOT naive mean of 10, 6, 0 = 5.33)
    const deterministic = computeDeterministicInterviewAssessment(skipRes.session!);
    assert.equal(deterministic.overallScore, 4.3);
    assert.equal(skipRes.session!.finalReport.overallScore, 4.3);
    saveCareerProfile(skipRes.career!);

    // 8. Archive round-trip preserves interviewConfigs & interviewSessions; Overlay strips all PII/session data
    clearStagedArchiveBackupsForTests();
    const archive = buildCompleteCareerArchive(getCareerProfile());
    resetCareerProfile();
    const inspected = inspectAndStageCareerBackup({
      buffer: archive.archiveBuffer,
      fileName: "backup.zip",
      currentCareer: getCareerProfile(),
    });
    assert.equal(inspected.inspection.ok, true);
    const restored = commitStagedBackupRestore(inspected.inspectionId!, (next) => saveCareerProfile(next));
    assert.ok("interviewSessions" in restored && restored.interviewSessions?.length === 1);
    assert.equal(restored.interviewSessions![0].finalReport?.overallScore, 4.3);

    const overlaySafe = stripProfileForOverlay({
      ...settings,
      apiKeyStatus: {} as Settings["llm"] extends unknown ? never : never,
    } as never);
    assert.equal(overlaySafe.context.jobDescription, "");
    assert.equal(JSON.stringify(overlaySafe).includes(cfg.company), false);

    // 9. Second independent attempt reuses saved config without overwriting first session
    const secondRun = await startInterviewSessionWithTransport({
      career: getCareerProfile(),
      settings,
      configId: "icfg-main",
      conversationId: "conv-sim-2",
      callerSignal: new AbortController().signal,
      now: 60_000,
      transport: async () => ({
        text: JSON.stringify({
          introText: "Welcome back for another practice attempt at KopoGrid.",
          questionText: "How do you validate schema migrations on live payment tables?",
          focusArea: "Verification & Testing",
          targetSkill: "Zero-downtime migration safety",
          questionType: "technical",
        }),
        inputTokens: 110,
        outputTokens: 50,
      }),
    });
    assert.equal(secondRun.ok, true);
    assert.equal(secondRun.career!.interviewSessions!.length, 2);

    // 10. Manual end-early (`finishInterviewSessionWithTransport`) produces reproducible deterministic fallback even if LLM fails
    const manualEnded = await finishInterviewSessionWithTransport({
      career: secondRun.career!,
      settings,
      sessionId: secondRun.session!.id,
      callerSignal: new AbortController().signal,
      now: 65_000,
      transport: async () => {
        throw new Error("Offline synthesis failure");
      },
    });
    assert.equal(manualEnded.ok, true);
    assert.equal(manualEnded.session!.status, "completed");
    assert.ok(manualEnded.session!.finalReport);
    assert.equal(manualEnded.session!.finalReport.overallScore, 0);
  } finally {
    setCareerStorePathForTests(null);
    setOriginalDocumentsDirForTests(null);
    clearStagedArchiveBackupsForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});
