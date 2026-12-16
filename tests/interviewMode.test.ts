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
  createInterviewIpcCoordinator,
  finishInterviewSessionWithTransport,
  pauseInterviewSessionInCareer,
  recoverInterruptedInterviewSessions,
  resumeInterviewSessionInCareer,
  startInterviewSessionWithTransport,
  submitInterviewAnswerWithTransport,
} from "../src/main/interviewEngine";
import {
  validateInterviewEndPayload,
  validateInterviewSessionActionPayload,
  validateInterviewStartPayload,
  validateInterviewSubmitPayload,
} from "../src/shared/ipcValidation";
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

  // Cloud provider blocks only when user explicitly sets allowExternalAiProcessing to false
  const optedOutCareer = {
    ...career,
    contextSettings: { ...career.contextSettings, allowExternalAiProcessing: false },
  };
  const blockedConsent = await startInterviewSessionWithTransport({
    career: optedOutCareer,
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
    const masterDraft = createResumeVersion({
      name: "Platform CV",
      kind: "master",
      targetRole: "Principal Systems Engineer",
      company: "",
      status: "ready",
      contentMarkdown: "# Candidate\nOwned high-throughput clearing services.",
    });
    career.cvDrafts = [masterDraft];
    saveCareerProfile(career);

    const cfg = createInterviewConfig({
      id: "icfg-main",
      company: "KopoGrid",
      roleTitle: "Principal Systems Engineer",
      interviewerName: "Daniel Mwangi",
      durationMinutes: 20,
      jobDescription: "Lead clearing architecture and operational incident verification.",
      focusAreas: ["Verification & Testing", "Architecture Trade-offs"],
      selectedCvVersionId: masterDraft.id,
      selectedCvName: masterDraft.name,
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

test("Interview answer retry integrity: single answer record, stale unscored cleanup, clarification idempotency, post-eval boundary, and recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-interview-retry-integrity-"));
  const careerPath = join(dir, "career-profile.json");
  setCareerStorePathForTests(careerPath);
  try {
    const career = createDefaultMasterProfile();
    const masterDraft = createResumeVersion({
      name: "SRE Master CV",
      kind: "master",
      targetRole: "Senior SRE",
      status: "ready",
      contentMarkdown: "# Candidate\nOperated multi-region Postgres and Kubernetes reliability systems.",
    });
    career.cvDrafts = [masterDraft];
    const cfg = createInterviewConfig({
      id: "icfg-retry",
      company: "PawaPay",
      roleTitle: "Senior SRE",
      interviewerName: "Njeri",
      durationMinutes: 20,
      jobDescription: "Operate multi-region Kubernetes clusters and zero-downtime Postgres upgrades.",
      focusAreas: ["Incident Response", "Database Reliability"],
      selectedCvVersionId: masterDraft.id,
      selectedCvName: masterDraft.name,
    });
    const settings = makeTestSettings("ollama");
    const started = await startInterviewSessionWithTransport({
      career: saveCareerProfile({ ...career, interviewConfigs: [cfg] }),
      settings,
      configId: "icfg-retry",
      conversationId: "conv-retry-1",
      callerSignal: new AbortController().signal,
      now: 1_000,
      transport: async () => ({
        text: JSON.stringify({
          introText: "Hi, I'm Njeri. Let's begin.",
          questionText: "How did you isolate the blast radius during your worst production incident?",
          focusArea: "Incident Response",
          targetSkill: "Incident isolation",
          questionType: "experience",
        }),
        inputTokens: 80,
        outputTokens: 40,
      }),
    });
    assert.equal(started.ok, true);
    const sessId = started.session!.id;
    const q1Id = started.session!.currentQuestionId!;
    let currentCareer = saveCareerProfile(started.career!);

    // A. Clarification replay with same submissionKey is idempotent (no duplicate clarification or LLM call)
    const clarFirst = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "Do you mean database incidents specifically?",
      submissionKey: "sub-clar-1",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 2_000,
      transport: async () => ({
        text: JSON.stringify({
          intent: "clarification",
          clarificationReply: "Any major production outage works — explain how you contained blast radius.",
          nextAction: "wait_for_answer",
        }),
        inputTokens: 80,
        outputTokens: 30,
      }),
    });
    assert.equal(clarFirst.ok, true);
    assert.equal(clarFirst.session!.clarifications.length, 1);
    currentCareer = saveCareerProfile(clarFirst.career!);

    let replayClarCalls = 0;
    const clarReplay = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "Do you mean database incidents specifically?",
      submissionKey: "sub-clar-1",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 2_500,
      transport: async () => {
        replayClarCalls += 1;
        throw new Error("Clarification replay must not contact LLM");
      },
    });
    assert.equal(clarReplay.ok, true);
    assert.equal(replayClarCalls, 0);
    assert.equal(clarReplay.session!.clarifications.length, 1);
    assert.equal(clarReplay.session!.answers.filter((a) => a.submissionKey === "sub-clar-1").length, 1);

    // B. Multiple consecutive failures with same submissionKey -> single preserved answer record, 0 evaluations, Q1 intact
    const ansFail1 = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "We cordoned the failing availability zone and drained read replicas.",
      submissionKey: "sub-q1-final",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 3_000,
      transport: async () => {
        throw new Error("Transient 503");
      },
    });
    assert.equal(ansFail1.ok, false);
    assert.equal(ansFail1.session!.answers.filter((a) => !a.isClarificationRequest).length, 1);
    const preservedId = ansFail1.session!.lastFailedSubmission!.answerId;
    currentCareer = saveCareerProfile(ansFail1.career!);

    const ansFail2 = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "We cordoned the failing availability zone and drained read replicas.",
      submissionKey: "sub-q1-final",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 4_000,
      transport: async () => ({
        text: "NOT_VALID_JSON",
        inputTokens: 90,
        outputTokens: 10,
      }),
    });
    assert.equal(ansFail2.ok, false);
    assert.equal(ansFail2.session!.answers.filter((a) => !a.isClarificationRequest).length, 1);
    assert.equal(ansFail2.session!.answers.find((a) => a.submissionKey === "sub-q1-final")?.id, preservedId);
    assert.equal(ansFail2.session!.messages.filter((m) => m.role === "candidate" && m.answerId === preservedId).length, 1);
    currentCareer = saveCareerProfile(ansFail2.career!);

    // C. Interrupted across failed attempt -> recover + resume -> retry same submissionKey succeeds with 1 answer, 1 eval, 1 advance
    const recoveredAfterCrash = recoverInterruptedInterviewSessions(currentCareer, 4_500);
    assert.equal(recoveredAfterCrash.changed, true);
    const resumedAfterCrash = resumeInterviewSessionInCareer(recoveredAfterCrash.career, sessId, 5_000);
    assert.ok(resumedAfterCrash);
    currentCareer = saveCareerProfile(resumedAfterCrash.career);

    const retrySucceeds = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "We cordoned the failing availability zone and drained read replicas.",
      submissionKey: "sub-q1-final",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 6_000,
      transport: async () => ({
        text: JSON.stringify({
          intent: "answer",
          score: 8,
          earnedMarks: "Named AZ cordoning and replica drain.",
          mainDeductionOrWhyFullMarks: "Missing exact recovery SLA metrics.",
          feedback: "Good isolation via AZ cordoning and replica drain.",
          exampleAnswer: "I cordoned the unhealthy zone and drained replica traffic within [N minutes].",
          nextAction: "ask_next_main",
          nextQuestion: {
            promptText: "How do you validate Postgres minor upgrades before cutover?",
            focusArea: "Database Reliability",
            targetSkill: "Upgrade validation",
            questionType: "technical",
          },
        }),
        inputTokens: 120,
        outputTokens: 90,
      }),
    });
    assert.equal(retrySucceeds.ok, true);
    const q1Answers = retrySucceeds.session!.answers.filter((a) => a.questionId === q1Id && !a.isClarificationRequest);
    assert.equal(q1Answers.length, 1);
    assert.equal(q1Answers[0].id, preservedId);
    assert.equal(q1Answers[0].text, "We cordoned the failing availability zone and drained read replicas.");
    assert.equal(retrySucceeds.session!.messages.filter((m) => m.role === "candidate" && m.answerId === preservedId).length, 1);
    assert.equal(retrySucceeds.session!.evaluations.filter((e) => e.questionId === q1Id).length, 1);
    assert.equal(retrySucceeds.session!.evaluations[0].answerId, preservedId);
    assert.equal(retrySucceeds.session!.questions.length, 2);
    const q2Id = retrySucceeds.session!.currentQuestionId!;
    assert.notEqual(q2Id, q1Id);
    assert.equal(retrySucceeds.session!.lastFailedSubmission, undefined);
    // Original clarification on Q1 was preserved cleanly
    assert.equal(retrySucceeds.session!.clarifications.length, 1);
    currentCareer = saveCareerProfile(retrySucceeds.career!);

    // D. Replaying already-completed submissionKey leaves session byte-for-byte unchanged with zero LLM calls
    let replayCalls = 0;
    const replayDone = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "We cordoned the failing availability zone and drained read replicas.",
      submissionKey: "sub-q1-final",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 7_000,
      transport: async () => {
        replayCalls += 1;
        throw new Error("Already completed submission must not invoke LLM");
      },
    });
    assert.equal(replayDone.ok, true);
    assert.equal(replayCalls, 0);
    assert.deepEqual(replayDone.session, currentCareer.interviewSessions![0]);

    // E. Failed submission with key K_old on Q2 followed by new submission K_new replaces stale unscored K_old cleanly
    const q2FailOld = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "Draft abandoned answer.",
      submissionKey: "sub-q2-old",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 8_000,
      transport: async () => {
        throw new Error("Network drop");
      },
    });
    assert.equal(q2FailOld.ok, false);
    const oldFailedId = q2FailOld.session!.lastFailedSubmission!.answerId;
    currentCareer = saveCareerProfile(q2FailOld.career!);

    // F. Also verify post-eval completion boundary (evaluation succeeds + nextAction=complete_interview + synthesis fails -> deterministic report completes with 1 answer for Q2)
    let callNumOnQ2 = 0;
    const q2NewComplete = await submitInterviewAnswerWithTransport({
      career: currentCareer,
      settings,
      sessionId: sessId,
      answerText: "We run pg_upgrade --check on a restored snapshot and replay read queries.",
      submissionKey: "sub-q2-new",
      inputSource: "manual",
      callerSignal: new AbortController().signal,
      now: 9_000,
      transport: async () => {
        callNumOnQ2 += 1;
        if (callNumOnQ2 === 1) {
          return {
            text: JSON.stringify({
              intent: "answer",
              score: 9,
              earnedMarks: "Used pg_upgrade --check and shadow read replay.",
              mainDeductionOrWhyFullMarks: "Missing rollback snapshot retention time.",
              feedback: "Solid pre-cutover validation.",
              exampleAnswer: "I verified schema compatibility with pg_upgrade --check and replayed production reads on a clone.",
              nextAction: "complete_interview",
            }),
            inputTokens: 100,
            outputTokens: 80,
          };
        }
        // Synthesis call fails -> deterministic fallback must still finalize cleanly
        throw new Error("Synthesis timeout");
      },
    });
    assert.equal(q2NewComplete.ok, true);
    assert.equal(q2NewComplete.session!.status, "completed");
    assert.ok(q2NewComplete.session!.finalReport);
    // Stale unscored sub-q2-old and its orphan candidate message must be gone; only sub-q2-new remains for Q2
    const q2Answers = q2NewComplete.session!.answers.filter((a) => a.questionId === q2Id);
    assert.equal(q2Answers.length, 1);
    assert.equal(q2Answers[0].submissionKey, "sub-q2-new");
    assert.equal(q2NewComplete.session!.answers.some((a) => a.id === oldFailedId), false);
    assert.equal(q2NewComplete.session!.messages.some((m) => m.answerId === oldFailedId), false);
    assert.equal(q2NewComplete.session!.evaluations.filter((e) => e.questionId === q2Id).length, 1);
    assert.equal(q2NewComplete.session!.finalReport!.overallScore, 8.5);
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Interview IPC boundary & sessionGeneration validation: rejects missing/stale/post-completion payloads, aborts mid-flight invalidations, and serializes concurrent submissions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-interview-ipc-gen-"));
  const careerPath = join(dir, "career-profile.json");
  setCareerStorePathForTests(careerPath);
  try {
    // 1. Payload validators block bypass attempts (missing, negative, float, string sessionGeneration)
    assert.throws(() => validateInterviewStartPayload({ requestId: "r1", conversationId: "c1" }), /sessionGeneration/);
    assert.throws(() => validateInterviewStartPayload({ requestId: "r1", conversationId: "c1", sessionGeneration: -1 }), /sessionGeneration/);
    assert.throws(
      () =>
        validateInterviewSubmitPayload({
          requestId: "r1",
          sessionId: "s1",
          answerText: "Hello",
          submissionKey: "k1",
          inputSource: "manual",
        }),
      /sessionGeneration/,
    );
    assert.throws(
      () =>
        validateInterviewSubmitPayload({
          requestId: "r1",
          sessionId: "s1",
          answerText: "Hello",
          submissionKey: "k1",
          inputSource: "manual",
          sessionGeneration: 1.5,
        }),
      /sessionGeneration/,
    );
    assert.throws(() => validateInterviewSessionActionPayload({ sessionId: "s1" }), /sessionGeneration/);
    assert.throws(() => validateInterviewEndPayload({ requestId: "r1", sessionId: "s1", sessionGeneration: "2" }), /sessionGeneration/);

    const validParsed = validateInterviewSubmitPayload({
      requestId: "r1",
      sessionId: "s1",
      answerText: "Canary rollout",
      submissionKey: "k1",
      inputSource: "manual",
      sessionGeneration: 2,
    });
    assert.equal(validParsed.sessionGeneration, 2);

    // Setup coordinator connected to real careerStore persistence & mocked generation/transport
    const senderId = 101;
    let senderGeneration = 2;
    let transportCalls = 0;
    let nowClock = 10_000;
    let customTransportHandler:
      | ((meta: { requestId: string }, signal: AbortSignal) => Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }>)
      | null = null;

    const career = createDefaultMasterProfile();
    const masterDraft = createResumeVersion({
      name: "API Master CV",
      kind: "master",
      targetRole: "Principal Engineer",
      status: "ready",
      contentMarkdown: "# Candidate\nDesigned low-latency multi-tenant API gateways.",
    });
    career.cvDrafts = [masterDraft];
    const cfg = createInterviewConfig({
      id: "icfg-ipc",
      company: "TwigaCloud",
      roleTitle: "Principal Engineer",
      interviewerName: "Amina",
      durationMinutes: 20,
      jobDescription: "Build low-latency distributed API gateways.",
      focusAreas: ["API Architecture", "Reliability"],
      selectedCvVersionId: masterDraft.id,
      selectedCvName: masterDraft.name,
    });
    saveCareerProfile({ ...career, interviewConfigs: [cfg] });
    const settings = makeTestSettings("ollama");

    const coordinator = createInterviewIpcCoordinator({
      getSenderGeneration: (id) => (id === senderId ? senderGeneration : 0),
      trackSenderGeneration: (id, gen) => {
        if (id === senderId && gen > senderGeneration) senderGeneration = gen;
      },
      getCareerProfile,
      saveCareerProfile,
      getSettings: () => settings,
      now: () => (nowClock += 100),
      runTransport: async (_s, _conv, _maxTok, signal, meta) => {
        transportCalls += 1;
        if (customTransportHandler) {
          return customTransportHandler(meta, signal);
        }
        return {
          text: JSON.stringify({
            introText: "Welcome to TwigaCloud.",
            questionText: "Describe how you rate-limit multi-tenant API traffic.",
            focusArea: "API Architecture",
            targetSkill: "Rate limiting",
            questionType: "technical",
          }),
          inputTokens: 80,
          outputTokens: 40,
        };
      },
    });

    // 2. Stale generation rejected BEFORE touching LLM or persisted store
    const staleStart = await coordinator.start(
      senderId,
      { requestId: "st-old", configId: "icfg-ipc", conversationId: "c-old", sessionGeneration: 1 },
      () => true,
    );
    assert.equal(staleStart.ok, false);
    assert.equal(staleStart.errorCode, "stale-session");
    assert.equal(transportCalls, 0);

    // 3. Valid current-generation start succeeds
    const started = await coordinator.start(
      senderId,
      { requestId: "st-2", configId: "icfg-ipc", conversationId: "c-2", sessionGeneration: 2 },
      () => true,
    );
    assert.equal(started.ok, true);
    const sessId = started.session!.id;

    // 4. Stale submit / pause / resume / end rejected when senderGeneration has advanced to 3
    senderGeneration = 3;
    const staleSubmit = await coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-old",
        sessionId: sessId,
        answerText: "Token bucket in Redis",
        submissionKey: "k-stale",
        inputSource: "manual",
        sessionGeneration: 2,
      },
      () => true,
    );
    assert.equal(staleSubmit.ok, false);
    assert.equal(staleSubmit.errorCode, "stale-session");
    assert.equal(coordinator.pause(senderId, { sessionId: sessId, sessionGeneration: 2 }).errorCode, "stale-session");
    assert.equal(coordinator.resume(senderId, { sessionId: sessId, sessionGeneration: 2 }).errorCode, "stale-session");
    const staleEnd = await coordinator.end(
      senderId,
      { requestId: "end-old", sessionId: sessId, sessionGeneration: 2 },
      () => true,
    );
    assert.equal(staleEnd.ok, false);
    assert.equal(staleEnd.errorCode, "stale-session");
    assert.equal(transportCalls, 1);

    // 5. Same-generation failure then valid retry succeeds cleanly with 1 answer record
    customTransportHandler = async () => {
      throw new Error("Simulated transient error");
    };
    const failedSub = await coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-g3-1",
        sessionId: sessId,
        answerText: "Token bucket backed by Redis Lua scripts.",
        submissionKey: "k-g3-1",
        inputSource: "manual",
        sessionGeneration: 3,
      },
      () => true,
    );
    assert.equal(failedSub.ok, false);
    assert.equal(failedSub.errorCode, "provider-error");

    customTransportHandler = async () => ({
      text: JSON.stringify({
        intent: "answer",
        score: 9,
        earnedMarks: "Atomic Redis Lua token bucket.",
        mainDeductionOrWhyFullMarks: "Omitted burst fallback when Redis is unavailable.",
        feedback: "Strong atomic design.",
        exampleAnswer: "We used atomic Redis Lua token buckets and fell back to [in-memory local caps].",
        nextAction: "ask_next_main",
        nextQuestion: {
          promptText: "How do you prevent cascading retries upstream?",
          focusArea: "Reliability",
          targetSkill: "Load shedding",
          questionType: "judgement",
        },
      }),
      inputTokens: 100,
      outputTokens: 60,
    });
    const retrySub = await coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-g3-retry",
        sessionId: sessId,
        answerText: "Token bucket backed by Redis Lua scripts.",
        submissionKey: "k-g3-1",
        inputSource: "manual",
        sessionGeneration: 3,
      },
      () => true,
    );
    assert.equal(retrySub.ok, true);
    assert.equal(retrySub.session!.answers.length, 1);
    assert.equal(retrySub.session!.evaluations.length, 1);

    // 6. Replay of already-processed submissionKey in current generation -> no-op, zero extra LLM calls
    const beforeReplayCalls = transportCalls;
    const replaySub = await coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-g3-replay",
        sessionId: sessId,
        answerText: "Token bucket backed by Redis Lua scripts.",
        submissionKey: "k-g3-1",
        inputSource: "manual",
        sessionGeneration: 3,
      },
      () => true,
    );
    assert.equal(replaySub.ok, true);
    assert.equal(transportCalls, beforeReplayCalls);
    assert.equal(replaySub.session!.answers.length, 1);

    // 7. Concurrent identical submissions serialize -> LLM called once, 1 answer, 1 evaluation for Q2
    let resolveDelayed!: (val: { text: string; inputTokens: number | null; outputTokens: number | null }) => void;
    let delayedHits = 0;
    customTransportHandler = async () => {
      delayedHits += 1;
      return new Promise((resolve) => {
        resolveDelayed = resolve;
      });
    };
    const p1 = coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-conc-1",
        sessionId: sessId,
        answerText: "Jittered backoff plus circuit breakers.",
        submissionKey: "k-g3-q2",
        inputSource: "manual",
        sessionGeneration: 3,
      },
      () => true,
    );
    const p2 = coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-conc-2",
        sessionId: sessId,
        answerText: "Jittered backoff plus circuit breakers.",
        submissionKey: "k-g3-q2",
        inputSource: "manual",
        sessionGeneration: 3,
      },
      () => true,
    );
    await new Promise((r) => setTimeout(r, 10));
    resolveDelayed({
      text: JSON.stringify({
        intent: "answer",
        score: 8,
        earnedMarks: "Backoff with jitter and circuit breakers.",
        mainDeductionOrWhyFullMarks: "Missing retry budget cap.",
        feedback: "Good jittered backoff.",
        exampleAnswer: "We paired exponential jitter with a [10%] retry budget cap.",
        nextAction: "ask_followup",
        nextQuestion: {
          promptText: "Where would you enforce that retry budget?",
          focusArea: "Reliability",
          targetSkill: "Retry budgets",
          questionType: "technical",
        },
      }),
      inputTokens: 100,
      outputTokens: 60,
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(delayedHits, 1);
    assert.equal(r2.session!.answers.length, 2);
    assert.equal(r2.session!.evaluations.length, 2);

    // 8. Generation invalidation mid-flight aborts in-flight submit and discards stale write
    customTransportHandler = async () => {
      // Simulate slow LLM finishing even if signal wasn't awaited inside mock
      await new Promise((r) => setTimeout(r, 25));
      return {
        text: JSON.stringify({
          intent: "answer",
          score: 10,
          earnedMarks: "At ingress",
          mainDeductionOrWhyFullMarks: "Full marks",
          feedback: "Good",
          exampleAnswer: "At the ingress gateway.",
          nextAction: "ask_next_main",
        }),
        inputTokens: 50,
        outputTokens: 40,
      };
    };
    const inFlightSubmit = coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-inflight-inv",
        sessionId: sessId,
        answerText: "At the edge proxy.",
        submissionKey: "k-g3-q3",
        inputSource: "manual",
        sessionGeneration: 3,
      },
      () => true,
    );
    await new Promise((r) => setTimeout(r, 5));
    senderGeneration = 4;
    const abortedCount = coordinator.invalidateSender(senderId);
    assert.equal(abortedCount, 1);
    const invResult = await inFlightSubmit;
    assert.equal(invResult.ok, false);
    assert.equal(invResult.errorCode, "stale-session");
    // Persisted disk state must NOT contain k-g3-q3
    const persistedAfterInv = (getCareerProfile() as ReturnType<typeof createDefaultMasterProfile>).interviewSessions!.find(
      (s) => s.id === sessId,
    )!;
    assert.equal(persistedAfterInv.answers.some((a) => a.submissionKey === "k-g3-q3"), false);

    // 9. Pause racing an in-flight submission aborts the submission and keeps persisted status "paused"
    customTransportHandler = async () => {
      await new Promise((r) => setTimeout(r, 30));
      return {
        text: JSON.stringify({
          intent: "answer",
          score: 8,
          earnedMarks: "Buffered",
          mainDeductionOrWhyFullMarks: "Missing metric",
          feedback: "Good",
          exampleAnswer: "At ingress.",
          nextAction: "ask_next_main",
        }),
        inputTokens: 50,
        outputTokens: 40,
      };
    };
    const raceSub = coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-pause-race",
        sessionId: sessId,
        answerText: "At ingress",
        submissionKey: "k-pause-race",
        inputSource: "manual",
        sessionGeneration: 4,
      },
      () => true,
    );
    await new Promise((r) => setTimeout(r, 5));
    const pauseRaceRes = coordinator.pause(senderId, { sessionId: sessId, sessionGeneration: 4 });
    assert.equal(pauseRaceRes.ok, true);
    const raceSubRes = await raceSub;
    assert.equal(raceSubRes.ok, false);
    assert.equal(raceSubRes.errorCode, "cancelled");
    const persistedAfterPauseRace = (getCareerProfile() as ReturnType<typeof createDefaultMasterProfile>).interviewSessions!.find(
      (s) => s.id === sessId,
    )!;
    assert.equal(persistedAfterPauseRace.status, "paused");
    assert.equal(persistedAfterPauseRace.answers.some((a) => a.submissionKey === "k-pause-race"), false);

    // 10. Resume -> End in current generation 4, then reject submission after completion
    assert.equal(coordinator.resume(senderId, { sessionId: sessId, sessionGeneration: 4 }).ok, true);
    customTransportHandler = async () => {
      throw new Error("Offline synthesis");
    };
    const ended = await coordinator.end(
      senderId,
      { requestId: "end-g4", sessionId: sessId, sessionGeneration: 4 },
      () => true,
    );
    assert.equal(ended.ok, true);
    assert.equal(ended.session!.status, "completed");

    const callsBeforePostComplete = transportCalls;
    const afterComplete = await coordinator.submitAnswer(
      senderId,
      {
        requestId: "sub-after-complete",
        sessionId: sessId,
        answerText: "Late answer after completion",
        submissionKey: "k-after-complete",
        inputSource: "manual",
        sessionGeneration: 4,
      },
      () => true,
    );
    assert.equal(afterComplete.ok, false);
    assert.equal(afterComplete.errorCode, "invalid-state");
    assert.equal(transportCalls, callsBeforePostComplete);
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});
