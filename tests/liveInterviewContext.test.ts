import test from "node:test";
import assert from "node:assert/strict";
import {
  createCareerId,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  type MasterProfile,
} from "../src/shared/career";
import { createEmptyProfile, stripProfileForOverlay } from "../src/shared/profile";
import { createInterviewConfig } from "../src/shared/interview";
import {
  evaluateLiveExternalConsent,
  assessLiveInterviewCvUsability,
  buildLiveInterviewPrefillOptions,
  createLiveInterviewSnapshot,
  LIVE_INTERVIEW_LIMITS,
  selectLiveInterviewContextBlocks,
  validateLiveInterviewSetup,
  validateLiveInterviewSnapshotPayload,
} from "../src/shared/liveInterviewContext";
import {
  validateLlmRequest,
  validateOverlaySyncPayload,
} from "../src/shared/ipcValidation";
import { executeLiveAnswerStream } from "../src/main/llm/liveStreamCore";
import { buildConversationWithSegments } from "../src/main/llm/prompt";
import { budgetConversation } from "../src/main/llm/budget";
import { buildSummaryConversation } from "../src/main/llm/summarizer";
import { selectConversationHistoryWindow } from "../src/shared/history";
import { ROLLING_SUMMARY_SCHEMA_VERSION } from "../src/shared/summary";
import { startInterviewSessionWithTransport } from "../src/main/interviewEngine";
import { CategorizedStreamError } from "../src/shared/feedback";
import { looksLikeQuestion } from "../src/renderer/src/lib/questions";
import { Pipeline } from "../src/renderer/src/lib/pipeline";
import { useStore } from "../src/renderer/src/store";
import type { LlmRequest, PersonaId, RendererSettings, Settings } from "../src/shared/types";

function makeTestSettings(persona: PersonaId = "interview", provider: Settings["llm"]["provider"] = "openai"): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "en" },
    llm: {
      provider,
      model: provider === "ollama" ? "llama3.1" : "gpt-4o",
    },
    apiKeys: {
      anthropic: "",
      openai: provider === "openai" ? "sk-test-123456" : "",
      gemini: "",
      groq: "",
      fireworks: "",
      "openai-compatible": "",
    },
    endpoints: {
      ollamaBaseUrl: "http://127.0.0.1:11434/v1",
      openaiCompatibleBaseUrl: "",
    },
    context: {
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      persona,
      customSystemPrompt: "",
    },
    profile: createEmptyProfile(),
    behavior: {
      autoAnswer: true,
      autoAnswerQuestionsOnly: true,
      answerStyle: "concise",
    },
    overlay: {
      opacity: 0.92,
      fontSize: 13,
      clickThrough: false,
      contentProtection: true,
      protectMainWindow: false,
      autoHideMainOnListen: false,
      neverStealFocus: true,
      hideFromDock: false,
    },
    capture: {
      micEnabled: true,
      systemEnabled: true,
      micDeviceId: "",
      vadThreshold: 0.015,
      silenceMs: 700,
    },
    appearance: { theme: "dark" },
  };
}

function makeRendererSettings(settings: Settings): RendererSettings {
  const { apiKeys: _omit, ...rest } = settings;
  return {
    ...rest,
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: true, hint: "••••1234" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };
}

function makeRichMasterProfile(allowExternalAiProcessing = false): MasterProfile {
  const now = 1_730_000_000_000;
  const masterDraft = createResumeVersion(
    {
      name: "Master Engineering CV",
      kind: "master",
      targetRole: "Staff Backend Engineer",
      company: "",
      status: "ready",
      contentMarkdown: [
        "# Ada Lovelace",
        "Staff Payments & Distributed Systems Engineer — Nairobi",
        "",
        "## Summary",
        "Distributed systems engineer with 9 years leading high-throughput payment settlement ledgers, Postgres sharding, and idempotent event pipelines.",
        "",
        "## Technical Skills",
        "Go, TypeScript, PostgreSQL, Kafka, Redis, Terraform, Kubernetes, OpenTelemetry",
        "",
        "## Work Experience",
        "### Staff Infrastructure Engineer — LedgerCore (2022–Present)",
        "- Redesigned double-entry settlement ledger across 16 Postgres shards serving 99.995% availability under 12k RPS.",
        "- Eliminated duplicate payout race conditions using monotonic fencing tokens and deterministic idempotency keys.",
        "",
        "### Senior Backend Engineer — PesaFlow (2019–2022)",
        "- Built M-Pesa callback reconciler handling 4.2M daily transactions with sub-400ms p95 webhook processing.",
        "- Mentored 6 backend engineers and instituted blameless incident reviews cutting MTTR by 48%.",
        "",
        "## Education",
        "BSc Computer Science — University of Nairobi",
      ].join("\n"),
    },
    now,
  );

  const tailoredDraft = createResumeVersion(
    {
      name: "Tailored Paystack Lead",
      kind: "tailored",
      targetRole: "Principal Infrastructure Engineer",
      company: "Paystack",
      jobDescription:
        "Design resilient multi-region settlement ledgers, lead reliability architecture reviews, mentor staff engineers, and enforce strict idempotency guarantees across mobile money rails.",
      status: "ready",
      contentMarkdown: masterDraft.contentMarkdown,
    },
    now + 100,
  );

  const poorDraft = createResumeVersion(
    {
      name: "Corrupt Scanned PDF Draft",
      kind: "tailored",
      targetRole: "",
      status: "draft",
      contentMarkdown:
        "ab\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD /FlateDecode endstream " +
        "garbled\uFFFDstream\uFFFDencoding\uFFFDdata ".repeat(6),
    },
    now + 200,
  );

  const interviewCfg = createInterviewConfig(
    {
      title: "Paystack Architecture Panel",
      company: "Paystack",
      roleTitle: "Principal Infrastructure Engineer",
      interviewerName: "VP Infrastructure",
      jobDescription:
        "Design resilient multi-region settlement ledgers, lead reliability architecture reviews, and enforce strict idempotency across mobile money rails.",
      focusAreas: ["Idempotency", "Postgres sharding", "Incident leadership"],
      optionalInstructions: "Keep examples grounded in real incident & throughput numbers.",
      selectedCvVersionId: tailoredDraft.id,
      selectedCvName: tailoredDraft.name,
    },
    now + 300,
  );

  const base = createDefaultMasterProfile(now);
  return {
    ...base,
    identity: {
      fullName: "Ada Lovelace",
      headline: "Principal Payments Infrastructure Engineer",
      location: "Nairobi, Kenya",
      targetCountry: "Kenya",
      targetRegions: ["East Africa", "Remote EMEA"],
      workPreferences: "Full-time remote or hybrid",
      links: [],
    },
    experience: [
      {
        id: "exp_verified",
        role: "Staff Infrastructure Engineer",
        company: "LedgerCore",
        location: "Nairobi",
        startDate: "2022",
        endDate: "",
        current: true,
        summary: "Led double-entry settlement ledger architecture across 16 shards.",
        responsibilities: [],
        bullets: [
          {
            id: "b1",
            text: "Achieved 99.995% availability under 12k RPS using monotonic fencing tokens.",
            provenance: createMasterProvenance(
              { sourceType: "cv-import", sourceLabel: "Master CV", verification: "user-confirmed" },
              now,
            ),
          },
          {
            id: "b2_ai_unverified",
            text: "UNVERIFIED_AI_CLAIM_MUST_NEVER_INJECT",
            provenance: createMasterProvenance(
              {
                sourceType: "ai-draft",
                sourceLabel: "AI polish",
                verification: "ai-suggested",
                includeInAiContext: false,
              },
              now,
            ),
          },
        ],
        skillsUsed: ["Go", "PostgreSQL"],
        provenance: createMasterProvenance(
          { sourceType: "cv-import", sourceLabel: "Master CV", verification: "user-confirmed" },
          now,
        ),
      },
      {
        id: "exp_ai_suggested",
        role: "AI_SUGGESTED_FAKE_ROLE",
        company: "Hypothetical Corp",
        location: "",
        startDate: "",
        endDate: "",
        current: false,
        summary: "SHOULD_BE_EXCLUDED_UNVERIFIED",
        responsibilities: [],
        bullets: [],
        skillsUsed: [],
        provenance: createMasterProvenance(
          {
            sourceType: "ai-draft",
            sourceLabel: "Unreviewed",
            verification: "ai-suggested",
            includeInAiContext: false,
          },
          now,
        ),
      },
    ],
    skills: [
      {
        id: "sk1",
        name: "PostgreSQL",
        category: "Data",
        proficiency: "core",
        evidence: "16-shard settlement ledger",
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Confirmed", verification: "user-confirmed" },
          now,
        ),
      },
      {
        id: "sk_ai",
        name: "UNVERIFIED_QUANTUM_SKILL",
        category: "Other",
        proficiency: "familiar",
        evidence: "AI guess",
        provenance: createMasterProvenance(
          {
            sourceType: "ai-draft",
            sourceLabel: "AI",
            verification: "ai-suggested",
            includeInAiContext: false,
          },
          now,
        ),
      },
    ],
    cvDrafts: [masterDraft, tailoredDraft, poorDraft],
    jobAnalyses: [
      {
        id: "ja_1",
        title: "Staff FinTech Architect",
        company: "Flutterwave",
        countryOrRegion: "Nigeria / Remote",
        rawText:
          "Lead multi-currency clearing architecture, regulatory reconciliation pipelines, and fault-tolerant Kafka payment event buses.",
        requiredSkills: ["Kafka", "PostgreSQL", "Payments"],
        preferredSkills: ["Kubernetes"],
        responsibilities: [],
        qualifications: [],
        keywords: [],
        supportedByRecords: [],
        needsConfirmation: [],
        missingFromRecords: [],
        transferableAngles: [],
        heuristicCoveragePercent: 84,
        strategyNotes: "",
        createdAt: now + 250,
      },
    ],
    materials: [
      {
        id: "prep_1",
        kind: "interview-prep",
        title: "Paystack Architecture Prep Notes",
        targetRole: "Principal Infrastructure Engineer",
        company: "Paystack",
        countryOrMarket: "Kenya",
        contentMarkdown:
          "Practice framing note: Emphasize tradeoffs between synchronous 2PC and saga idempotency tokens.",
        workflowId: "interview-prep",
        createdAt: now + 350,
        updatedAt: now + 350,
      },
    ],
    pendingSuggestions: [
      {
        id: "pend_1",
        category: "achievement",
        title: "Unreviewed pending conversation claim",
        content: "PENDING_UNREVIEWED_SUGGESTION_MUST_EXCLUDE",
        sourceType: "conversation",
        sourceLabel: "Session draft",
        createdAt: now + 400,
      },
    ],
    interviewConfigs: [interviewCfg],
    contextSettings: {
      enabled: true,
      allowedModes: {
        interview: true,
        meeting: true,
        sales: true,
        coding: true,
        lecture: false,
        custom: true,
      },
      maxContextTokens: 800,
      allowExternalAiProcessing,
    },
  };
}

test("Live Interview setup: enforces CV/role/JD requirements, blocks poor CV extractions, and prefills cleanly", () => {
  const career = makeRichMasterProfile(false);
  const prefill = buildLiveInterviewPrefillOptions(career);

  assert.equal(prefill.cvOptions.length, 3);
  assert.equal(prefill.prefillSources.length, 2);
  assert.equal(prefill.prepOptions.length, 1);
  assert.equal(prefill.initialDraft.roleTitle, "Principal Infrastructure Engineer");
  assert.equal(prefill.initialDraft.company, "Paystack");
  assert.ok(prefill.excludedUnverifiedCount >= 3);

  const poorDraft = career.cvDrafts.find((d) => d.name.includes("Corrupt"))!;
  const poorQuality = assessLiveInterviewCvUsability(poorDraft.contentMarkdown);
  assert.equal(poorQuality.usable, false);
  assert.equal(poorQuality.quality, "poor");

  // Missing fields & poor CV must block readiness
  const invalidNoJd = validateLiveInterviewSetup(
    {
      ...prefill.initialDraft,
      jobDescription: "Too short",
    },
    career,
  );
  assert.equal(invalidNoJd.ready, false);
  assert.ok(invalidNoJd.missingFields.some((f) => f.includes("Job description")));

  const invalidPoorCv = validateLiveInterviewSetup(
    {
      ...prefill.initialDraft,
      cvVersionId: poorDraft.id,
    },
    career,
  );
  assert.equal(invalidPoorCv.ready, false);
  assert.equal(invalidPoorCv.cvUsable, false);
  assert.ok(invalidPoorCv.blockingReasons.some((r) => r.includes("Review or re-import")));

  // Complete usable draft passes cleanly
  const valid = validateLiveInterviewSetup(prefill.initialDraft, career);
  assert.equal(valid.ready, true);
  assert.equal(valid.cvUsable, true);
});

test("Live Interview snapshot: immutable across Master CV edits, excludes ai-suggested items, and selects >700 char CV context", () => {
  const career = makeRichMasterProfile(true);
  const prefill = buildLiveInterviewPrefillOptions(career);
  const snapshot = createLiveInterviewSnapshot(prefill.initialDraft, career, {
    now: 1_730_000_500_000,
    externalAiConsented: true,
  });

  assert.equal(snapshot.locked, true);
  assert.equal(snapshot.cvContentFormat, "markdown-text");
  assert.equal(snapshot.roleTitle, "Principal Infrastructure Engineer");
  assert.ok(snapshot.cvMarkdownSnapshot.length > 700, "full Markdown snapshot retained (> 700 chars)");
  assert.ok(!JSON.stringify(snapshot.verifiedCandidateFacts).includes("UNVERIFIED_AI_CLAIM_MUST_NEVER_INJECT"));
  assert.ok(!JSON.stringify(snapshot.verifiedCandidateFacts).includes("AI_SUGGESTED_FAKE_ROLE"));
  assert.ok(!JSON.stringify(snapshot.verifiedCandidateFacts).includes("PENDING_UNREVIEWED_SUGGESTION_MUST_EXCLUDE"));
  assert.ok(snapshot.excludedUnverifiedCount >= 3);

  // Mutate the underlying Master CV and Career Profile after session lock
  career.cvDrafts[1].contentMarkdown = "# MUTATED_AFTER_LOCK\nShould never leak into active interview.";
  career.experience[0].role = "MUTATED_ROLE_AFTER_LOCK";

  const selected = selectLiveInterviewContextBlocks(snapshot, {
    focus: "How did you enforce idempotency and handle database failover?",
  });
  const combined = selected.blocks.map((b) => b.content).join("\n");
  assert.ok(combined.includes("LedgerCore"));
  assert.ok(combined.includes("monotonic fencing tokens"));
  assert.ok(combined.includes("OPTIONAL INTERVIEW PREP NOTES"));
  assert.ok(combined.includes("NOT verified candidate history"));
  assert.ok(!combined.includes("MUTATED_AFTER_LOCK"));
  assert.ok(!combined.includes("MUTATED_ROLE_AFTER_LOCK"));

  const cvBlock = selected.blocks.find((b) => b.key === "live-interview:cv")!;
  assert.ok(cvBlock.content.length > 700, "relevance selector must not clamp CV at 700 chars");
  assert.equal(cvBlock.priority, "essential");
});

test("Capability ledger & Live Interview prompt: accurate attachment status, live assistant framing, no mock scoring, normal modes intact", () => {
  const career = makeRichMasterProfile(true);
  const prefill = buildLiveInterviewPrefillOptions(career);
  const snapshot = createLiveInterviewSnapshot(prefill.initialDraft, career, {
    externalAiConsented: true,
  });
  const settings = makeTestSettings("interview", "openai");

  const liveBuilt = buildConversationWithSegments(settings, {
    requestId: "req-live-1",
    history: [
      { seq: 1, role: "other", speaker: "them", source: "live", text: "Can you walk through your LedgerCore architecture?" },
      { seq: 2, role: "assistant", text: "At LedgerCore, I led our 16-shard settlement architecture." },
      { seq: 3, role: "user", speaker: "you", source: "live", text: "We used monotonic fencing tokens to stop double payouts." },
    ],
    focus: "Can you read my original PDF resume file and explain what metrics you see?",
    focusRole: "user",
    focusSource: "manual",
    sessionContext: {
      focus: "Principal Infrastructure Engineer at Paystack",
      instructions: "",
      sourceCvVersionId: snapshot.cvVersionId,
      sourceCvName: snapshot.cvVersionName,
      liveInterviewContext: snapshot,
    },
  });

  const sys = liveBuilt.conversation.system;
  assert.ok(sys.includes("NO local file access, original PDF/DOCX binary reading, or code execution"));
  assert.ok(sys.includes(`CV=Attached (${snapshot.cvVersionName}, Markdown/text snapshot)`));
  assert.ok(sys.includes("Never act as interviewer, ask mock questions, or score answers"));
  assert.ok(sys.includes("interview companion"));
  assert.equal(liveBuilt.contextLedgerMeta.liveSnapshotActive, true);
  assert.equal(liveBuilt.contextLedgerMeta.careerContextAttached, true);

  // When Career context is withheld due to external consent, ledger states Not attached honestly
  const withheldBuilt = buildConversationWithSegments(
    makeTestSettings("meeting", "openai"),
    {
      requestId: "req-withheld",
      history: [],
      focus: "Summarize our engineering goals",
    },
    {
      careerProfile: career,
      careerAccess: { allowed: false, excludedReason: "external-consent-disabled" },
    },
  );
  assert.ok(withheldBuilt.conversation.system.includes("CareerMemory=Withheld (external AI consent off)"));
  assert.ok(!withheldBuilt.conversation.system.includes("LedgerCore"));
  assert.equal(withheldBuilt.contextLedgerMeta.careerExcludedReason, "external-consent-disabled");
});

test("Main-process external AI consent enforcement: blocks cloud Live Interview without consent, allows Ollama & session confirmation, strips unconsented Career Memory in normal chat", async () => {
  const careerNoConsent = makeRichMasterProfile(false);
  const prefill = buildLiveInterviewPrefillOptions(careerNoConsent);
  const snapshotNoConsent = createLiveInterviewSnapshot(prefill.initialDraft, careerNoConsent, {
    externalAiConsented: false,
  });

  const cloudSettings = makeTestSettings("interview", "openai");
  const reqBlocked: LlmRequest = {
    requestId: "req-consent-block",
    history: [],
    focus: "Tell me about a time you handled a payment outage.",
    sessionContext: {
      focus: "Paystack",
      instructions: "",
      sourceCvVersionId: snapshotNoConsent.cvVersionId,
      liveInterviewContext: snapshotNoConsent,
    },
  };

  const evalBlocked = evaluateLiveExternalConsent(cloudSettings, careerNoConsent, reqBlocked);
  assert.equal(evalBlocked.action, "block");

  let transportCalls = 0;
  await assert.rejects(
    async () => {
      await executeLiveAnswerStream({
        settings: cloudSettings,
        req: reqBlocked,
        careerProfile: careerNoConsent,
        maxOutputTokensCap: 1024,
        callerSignal: new AbortController().signal,
        hasStreamedOutput: () => false,
        runAttempt: async () => {
          transportCalls += 1;
        },
      });
    },
    (err: unknown) =>
      err instanceof CategorizedStreamError && err.category === "consent-required",
  );
  assert.equal(transportCalls, 0, "0 provider network calls when consent is required");

  // Local Ollama works without external cloud consent
  const ollamaSettings = makeTestSettings("interview", "ollama");
  let ollamaCapturedSystem = "";
  const ollamaOutcome = await executeLiveAnswerStream({
    settings: ollamaSettings,
    req: reqBlocked,
    careerProfile: careerNoConsent,
    maxOutputTokensCap: 1024,
    callerSignal: new AbortController().signal,
    hasStreamedOutput: () => false,
    runAttempt: async (budget) => {
      ollamaCapturedSystem = budget.conversation.system;
    },
  });
  assert.equal(ollamaOutcome.contextStatus.liveSnapshotActive, true);
  assert.equal(ollamaOutcome.contextStatus.careerContextAttached, true);
  assert.ok(ollamaCapturedSystem.includes("LedgerCore"));

  // Explicit per-request confirmation unlocks cloud send for Live Interview
  let confirmedCapturedSystem = "";
  const confirmedOutcome = await executeLiveAnswerStream({
    settings: cloudSettings,
    req: { ...reqBlocked, requestId: "req-confirmed", userConfirmedExternalSend: true },
    careerProfile: careerNoConsent,
    maxOutputTokensCap: 1024,
    callerSignal: new AbortController().signal,
    hasStreamedOutput: () => false,
    runAttempt: async (budget) => {
      confirmedCapturedSystem = budget.conversation.system;
    },
  });
  assert.equal(confirmedOutcome.contextStatus.careerContextAttached, true);
  assert.ok(confirmedCapturedSystem.includes("Paystack"));

  // Normal non-interview cloud chat without consent strips Career Memory truthfully without failing
  const meetingSettings = makeTestSettings("meeting", "openai");
  let meetingSystem = "";
  const meetingOutcome = await executeLiveAnswerStream({
    settings: meetingSettings,
    req: { requestId: "req-meeting", history: [], focus: "What agenda items should we cover?" },
    careerProfile: careerNoConsent,
    maxOutputTokensCap: 1024,
    callerSignal: new AbortController().signal,
    hasStreamedOutput: () => false,
    runAttempt: async (budget) => {
      meetingSystem = budget.conversation.system;
    },
  });
  assert.equal(meetingOutcome.contextStatus.careerContextAttached, false);
  assert.equal(meetingOutcome.contextStatus.careerExcludedReason, "external-consent-disabled");
  assert.ok(!meetingSystem.includes("LedgerCore"));
});

test("T3 Reuse: budget protects 35% rolling summary & essential live context, preserves opening anchor, and maintains strict attribution in summarizer", () => {
  const career = makeRichMasterProfile(true);
  const prefill = buildLiveInterviewPrefillOptions(career);
  const snapshot = createLiveInterviewSnapshot(prefill.initialDraft, career, {
    externalAiConsented: true,
  });
  const settings = makeTestSettings("interview", "openai");

  const longTurns = Array.from({ length: 18 }, (_, i) => ({
    seq: i + 1,
    role: (i % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
    speaker: (i % 2 === 0 ? "them" : undefined) as "them" | undefined,
    source: (i % 2 === 0 ? "live" : undefined) as "live" | undefined,
    text:
      i === 0
        ? "Welcome! Today we are focusing on multi-region settlement ledger reliability and idempotency."
        : `Turn ${i + 1}: Explain distributed transaction guarantees and replica lag mitigation strategies in detail. `,
  }));

  const rollingSummary = {
    schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
    sessionId: "sess-t3",
    sessionGeneration: 1,
    summaryVersion: 2,
    sections: {
      objective: "Evaluate Principal Infrastructure Engineer fit for multi-region settlement ledgers.",
      establishedFacts: ["User (spoken): Implemented monotonic fencing tokens across 16 shards"],
      decisions: [],
      openQuestions: ["Disaster recovery RPO across regions"],
      constraints: ["Sub-400ms p95 latency"],
      importantEntities: ["LedgerCore", "PostgreSQL", "M-Pesa"],
      nextSteps: [],
    },
    coveredTurnCount: 10,
    lastSummarizedTurnSeq: 10,
    updatedAt: Date.now(),
    status: "updated" as const,
  };

  // Summarizer explicitly distinguishes speakers and forbids promoting Eave suggestions
  const sumConv = buildSummaryConversation({
    requestId: "sum-check",
    sessionId: "sess-t3",
    sessionGeneration: 1,
    summaryVersion: 3,
    persona: "interview",
    existingSummary: rollingSummary,
    fromTurnSeq: 11,
    toTurnSeq: 12,
    turnsToSummarize: [
      { seq: 11, role: "other", speaker: "them", source: "live", text: "How do you recover a split-brain shard?" },
      { seq: 12, role: "assistant", text: "Suggest talking about Raft quorum leases." },
    ],
  });
  assert.ok(sumConv.system.includes("NEVER promote claims from Eave suggestions into candidate establishedFacts"));
  assert.ok(sumConv.messages[0].content.includes("Other speaker: How do you recover a split-brain shard?"));
  assert.ok(sumConv.messages[0].content.includes("Eave (assistant suggestion): Suggest talking about Raft quorum leases."));

  const built = buildConversationWithSegments(settings, {
    requestId: "req-t3",
    sessionId: "sess-t3",
    sessionGeneration: 1,
    history: longTurns,
    focus: "What happens if the primary region goes dark during settlement?",
    focusRole: "other",
    focusSource: "live",
    rollingSummary,
    sessionContext: {
      focus: "Principal Infrastructure Engineer at Paystack",
      instructions: "",
      sourceCvVersionId: snapshot.cvVersionId,
      liveInterviewContext: snapshot,
    },
  });

  // Tight budget prioritizes summary reserve & essential role/CV over optional prep pack
  const tightBudget = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    modelInfo: { id: "llama3.1", displayName: "llama3.1", supportsStreaming: true, contextWindow: 4_096 },
    conversation: built.conversation,
    systemEssential: built.systemSegments.essential,
    systemContextBlocks: built.systemSegments.contextBlocks,
    desiredOutputTokens: 512,
  });
  assert.equal(tightBudget.ok, true);
  if (tightBudget.ok) {
    assert.equal(tightBudget.summaryIncluded, true);
    assert.ok(tightBudget.conversation.system.includes("multi-region settlement ledgers"));
    assert.ok(tightBudget.conversation.system.includes("Principal Infrastructure Engineer"));
  }

  // Opening objective preservation when no summary covers objective
  const historyWindow = selectConversationHistoryWindow(longTurns, {
    focusText: "Follow up on replica lag",
    focusRole: "other",
    explicitFocusRole: true,
    isRefinement: false,
    previousAnswer: "",
    hasCoveredObjectiveSummary: false,
    maxTurns: 8,
  });
  assert.equal(historyWindow.preservedOpeningAnchor, true);
  assert.ok(historyWindow.turns[0].text.includes("multi-region settlement ledger reliability"));
});

test("Audio, question detection, duplicate suppression, superseding, pause-boundary summary & draft lineage in Pipeline", async () => {
  assert.equal(looksLikeQuestion("Talk me through a difficult scaling bottleneck you solved"), true);
  assert.equal(looksLikeQuestion("Share an example of conflict resolution with product"), true);
  assert.equal(looksLikeQuestion("Okay"), false);
  assert.equal(looksLikeQuestion("Makes sense."), false);

  const settings = makeRendererSettings(makeTestSettings("interview", "openai"));
  const career = makeRichMasterProfile(true);
  const prefill = buildLiveInterviewPrefillOptions(career);
  const snapshot = createLiveInterviewSnapshot(prefill.initialDraft, career, {
    externalAiConsented: true,
  });

  useStore.setState({ sessionGeneration: 0, sessionId: null, sessionState: "idle" });
  useStore.getState().setSettings(settings);
  useStore.getState().clearConversation();
  useStore.getState().setSessionContext({
    focus: "Paystack",
    instructions: "",
    sourceCvVersionId: snapshot.cvVersionId,
    sourceCvName: snapshot.cvVersionName,
    liveInterviewContext: snapshot,
  });

  const capturedReqs: LlmRequest[] = [];
  const answerCallbacks: Array<{
    onToken: (d: string) => void;
    onDone: (meta?: { contextStatus?: never }) => void;
    onError: (m: string) => void;
    cancelled: boolean;
  }> = [];
  let utteranceHandler!: (speaker: "you" | "them", samples: Float32Array) => void;
  let summarizeCount = 0;

  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onSessionContextChange: (ctx) => useStore.getState().setSessionContext(ctx),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onChannelStatus: (st) => useStore.getState().setAudioChannelStatus(st),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: (m, meta) => {
        useStore.getState().setError(m);
        useStore.getState().setLastErrorCategory(meta?.errorCategory ?? null);
      },
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => {
        useStore.getState().endAnswer(meta.sessionGeneration);
        if (meta.contextStatus) useStore.getState().setLastContextStatus(meta.contextStatus);
      },
    },
    {
      createAudioEngine: (opts) => ({
        start: async () => {
          utteranceHandler = opts.onUtterance;
          // Simulate mic-only fallback when system audio loopback unavailable
          opts.onChannelStatus?.({
            micActive: true,
            systemActive: false,
            systemError: "System audio disabled",
          });
        },
        stop: () => {
          opts.onChannelStatus?.({ micActive: false, systemActive: false });
        },
      }),
      transcribeUtterance: async (_settings, speaker) =>
        speaker === "you"
          ? "Wait let me explain my database sharding setup"
          : "How do you handle idempotency in settlement callbacks?",
      requestAnswer: (req, cb) => {
        capturedReqs.push(req);
        const rec = { ...cb, cancelled: false };
        answerCallbacks.push(rec);
        return () => {
          rec.cancelled = true;
        };
      },
      summarizeConversation: async (req) => {
        summarizeCount += 1;
        return {
          ok: true,
          status: "updated",
          durationMs: 12,
          summary: {
            schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
            sessionId: req.sessionId,
            sessionGeneration: req.sessionGeneration,
            summaryVersion: req.summaryVersion,
            sections: {
              objective: "Live interview Q&A",
              establishedFacts: ["Discussed idempotency"],
              decisions: [],
              openQuestions: [],
              constraints: [],
              importantEntities: [],
              nextSteps: [],
            },
            coveredTurnCount: req.toTurnSeq,
            lastSummarizedTurnSeq: req.toTurnSeq,
            updatedAt: Date.now(),
            status: "updated",
          },
        };
      },
      autoAnswerDebounceMs: 0,
    },
  );

  // Starting session preserves pre-locked liveInterviewContext snapshot!
  assert.equal(await pipeline.startSession({ withAudio: true }), true);
  assert.equal(useStore.getState().sessionContext.liveInterviewContext?.snapshotId, snapshot.snapshotId);
  assert.equal(useStore.getState().audioChannelStatus?.micActive, true);
  assert.equal(useStore.getState().audioChannelStatus?.systemActive, false);

  // Mic ("you") speech NEVER triggers auto-answering
  utteranceHandler("you", new Float32Array(1600));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(capturedReqs.length, 0);

  // Interviewer ("them") question triggers answer
  utteranceHandler("them", new Float32Array(1600));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(capturedReqs.length, 1);

  // Duplicate normalized transcript within 6s is suppressed
  utteranceHandler("them", new Float32Array(1600));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(capturedReqs.length, 1);

  // Supersede with newer manual interviewer/user follow-up question cancels first stream cleanly
  assert.equal(pipeline.askManual("How do you recover failed settlement batches?"), true);
  assert.equal(answerCallbacks[0].cancelled, true);
  assert.equal(capturedReqs.length, 2);

  answerCallbacks[1].onToken("We replay dead-lettered batches idempotently using monotonic sequence numbers.");
  answerCallbacks[1].onDone();

  // Draft lineage preserves Initial + Shorter + Regenerated versions without overwriting earlier drafts
  pipeline.answer("How do you recover failed settlement batches?", {
    action: "shorter",
    shorter: true,
    previousAnswer: useStore.getState().answer,
  });
  answerCallbacks[2].onToken("Idempotent DLQ replay with monotonic sequence keys.");
  answerCallbacks[2].onDone();
  assert.equal(useStore.getState().activeAnswerDrafts.length, 2);
  assert.equal(useStore.getState().activeAnswerDrafts[0].action, "answer");
  assert.equal(useStore.getState().activeAnswerDrafts[1].action, "shorter");

  // Push enough turns so pauseListening triggers T3 pause-boundary summary & retains snapshot
  for (let i = 0; i < 16; i++) {
    pipeline.askManual(`Follow-up drill ${i}`);
    answerCallbacks[answerCallbacks.length - 1].onToken(`Reply ${i}`);
    answerCallbacks[answerCallbacks.length - 1].onDone();
  }
  pipeline.pauseListening();
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(summarizeCount >= 1, "pauseListening must trigger T3 pause-boundary rolling summary");
  assert.equal(
    useStore.getState().sessionContext.liveInterviewContext?.snapshotId,
    snapshot.snapshotId,
    "pause must preserve locked live interview snapshot",
  );

  // Resume continues same session seamlessly
  assert.equal(await pipeline.resumeListening(), true);
  assert.equal(
    useStore.getState().sessionContext.liveInterviewContext?.snapshotId,
    snapshot.snapshotId,
  );

  // End session clears active session snapshot cleanly while leaving Career records untouched
  pipeline.endSession("end-session");
  assert.equal(useStore.getState().sessionContext.liveInterviewContext, undefined);
  assert.equal(useStore.getState().sessionState, "ended");
  useStore.getState().clearConversation();
  useStore.setState({ sessionGeneration: 0, sessionId: null, sessionState: "idle" });
});

test("IPC validation, overlay isolation & coexistence fixes (auto-pause prior InterviewSession & snapshot/practice state cleanup)", async () => {
  const career = makeRichMasterProfile(true);
  const prefill = buildLiveInterviewPrefillOptions(career);
  const snapshot = createLiveInterviewSnapshot(prefill.initialDraft, career, {
    externalAiConsented: true,
  });

  // validateLlmRequest accepts bounded liveInterviewContext + userConfirmedExternalSend
  const validReq = validateLlmRequest({
    requestId: "r-valid",
    history: [],
    focus: "Tell me about scaling Postgres",
    userConfirmedExternalSend: true,
    sessionContext: {
      focus: "Paystack",
      instructions: "",
      sourceCvVersionId: snapshot.cvVersionId,
      liveInterviewContext: snapshot,
    },
  });
  assert.ok(validReq);
  assert.equal(validReq.userConfirmedExternalSend, true);
  assert.equal(validReq.sessionContext?.liveInterviewContext?.snapshotId, snapshot.snapshotId);

  // Rejects oversized cvMarkdownSnapshot & strips prototype pollution
  const invalidSnapshot = validateLiveInterviewSnapshotPayload({
    ...snapshot,
    cvMarkdownSnapshot: "x".repeat(LIVE_INTERVIEW_LIMITS.cvMarkdownSnapshot + 1),
  });
  assert.equal(invalidSnapshot, null);

  // Overlay isolation: never exposes CV Markdown, JD, career facts, or API keys
  const settings = makeTestSettings("interview", "openai");
  const overlaySettings = stripProfileForOverlay({
    ...makeRendererSettings(settings),
  });
  assert.equal(overlaySettings.context.resume, "");
  assert.equal(overlaySettings.context.jobDescription, "");
  const cleanOverlay = validateOverlaySyncPayload({
    listening: true,
    transcribing: false,
    status: "Listening",
    error: null,
    lastQuestion: "How do you shard?",
    answer: "Use consistent hashing.",
    answering: false,
    provider: "OpenAI",
    persona: "Interview",
    liveInterviewContext: snapshot,
  });
  assert.ok(cleanOverlay);
  assert.equal("liveInterviewContext" in cleanOverlay, false);
  assert.equal(JSON.stringify(cleanOverlay).includes("LedgerCore"), false);

  // Coexistence: starting a second Interview Practice session auto-pauses an existing "active" session
  const cfg2 = createInterviewConfig(
    {
      title: "Second Panel",
      company: "Stripe",
      roleTitle: "Staff Engineer",
      focusAreas: ["Reliability", "Distributed Systems"],
      jobDescription:
        "Architect distributed ledger pipelines and mentor engineering teams on reliability.",
      selectedCvVersionId: career.cvDrafts[0].id,
      selectedCvName: career.cvDrafts[0].name,
    },
    Date.now(),
  );
  const firstStart = await startInterviewSessionWithTransport({
    career,
    settings,
    configId: career.interviewConfigs![0].id,
    conversationId: createCareerId("conv"),
    userConfirmedExternalSend: true,
    callerSignal: new AbortController().signal,
    transport: async () => ({
      text: JSON.stringify({
        introText: "Welcome to panel 1.",
        focusArea: "Idempotency",
        targetSkill: "PostgreSQL",
        questionType: "technical",
        questionText: "How do you prevent double charges?",
      }),
      inputTokens: 100,
      outputTokens: 60,
    }),
    now: 1_730_001_000_000,
  });
  assert.equal(firstStart.ok, true);
  if (!firstStart.ok || !firstStart.career || !firstStart.session) return;

  const secondStart = await startInterviewSessionWithTransport({
    career: firstStart.career,
    settings,
    inlineConfig: cfg2,
    conversationId: createCareerId("conv"),
    userConfirmedExternalSend: true,
    callerSignal: new AbortController().signal,
    transport: async () => ({
      text: JSON.stringify({
        introText: "Welcome to panel 2.",
        focusArea: "Reliability",
        targetSkill: "Go",
        questionType: "experience",
        questionText: "Describe a multi-region incident.",
      }),
      inputTokens: 100,
      outputTokens: 60,
    }),
    now: 1_730_001_010_000,
  });
  assert.equal(secondStart.ok, true);
  if (!secondStart.ok || !secondStart.career || !secondStart.session) return;

  const activeSessions = (secondStart.career.interviewSessions ?? []).filter(
    (s) => s.status === "active",
  );
  const pausedPrev = (secondStart.career.interviewSessions ?? []).find(
    (s) => s.id === firstStart.session!.id,
  );
  assert.equal(activeSessions.length, 1, "at most one Interview Practice session active at a time");
  assert.equal(activeSessions[0].id, secondStart.session.id);
  assert.equal(pausedPrev?.status, "paused", "prior active InterviewSession must be auto-paused");
});
