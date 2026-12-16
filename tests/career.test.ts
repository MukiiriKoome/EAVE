import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyCareerImportPreview,
  archiveResumeVersion,
  assertCareerProfileNoSecrets,
  buildCareerImportPreview,
  CAREER_SCHEMA_VERSION,
  careerProfileToUserProfileDraft,
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
  createEmptyCareerProfile,
  createMasterProvenance,
  createProvenance,
  createResumeVersion,
  diffTextLines,
  exportCareerProfileJson,
  isMasterProfile,
  normalizeCareerProfile,
  normalizeMasterProfile,
  parseCareerProfileJson,
  proposeCareerMemorySuggestion,
  restoreResumeVersion,
  reviewCareerMemorySuggestion,
  updateResumeVersionWithHistory,
} from "../src/shared/career";
import { selectCareerContextBlocks } from "../src/shared/careerContext";
import {
  analyzeJobDescriptionLocal,
  analyzeResumeAtsLocal,
  compareJobOffersLocal,
  exportResumeToAtsBodyHtml,
  exportResumeToAtsHtml,
  exportResumeToMarkdown,
  exportResumeToPlainText,
  findQuantificationOpportunities,
  parseAtsMarkdownBlocks,
} from "../src/shared/careerLocalAnalysis";
import { parseResumeText } from "../src/shared/cvImport";
import { validateCareerExportPayload, validateCareerWorkflowPayload, validateOverlaySyncPayload } from "../src/shared/ipcValidation";
import { createEmptyProfile, stripProfileForOverlay } from "../src/shared/profile";
import {
  getCareerProfile,
  resetCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import { budgetConversation } from "../src/main/llm/budget";
import { buildConversationWithSegments } from "../src/main/llm/prompt";
import type { RendererSettings, Settings } from "../src/shared/types";

function makeTestSettings(persona: Settings["context"]["persona"] = "interview"): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "openai", model: "gpt-4o-mini" },
    apiKeys: { openai: "sk-proj-testkey1234567890abcdef" },
    endpoints: { ollamaBaseUrl: "http://localhost:11434", openaiCompatibleBaseUrl: "" },
    context: {
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      persona,
      customSystemPrompt: "",
    },
    profile: createEmptyProfile(),
    behavior: { autoAnswer: true, autoAnswerQuestionsOnly: true, answerStyle: "concise" },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true },
    capture: { micEnabled: true, systemEnabled: true, micDeviceId: "", vadThreshold: 0.015, silenceMs: 900 },
    appearance: { theme: "dark" },
  };
}

test("Career schema, validation, secret rejection, persistence, v1 migration, and .bak corrupt recovery", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-career-store-"));
  const filePath = join(dir, "career-profile.json");
  setCareerStorePathForTests(filePath);

  try {
    const empty = getCareerProfile();
    assert.equal(empty.schemaVersion, CAREER_SCHEMA_VERSION);
    assert.ok(isMasterProfile(empty));
    assert.equal(empty.contextSettings.allowedModes.lecture, true);
    assert.equal(empty.contextSettings.allowExternalAiProcessing, true);
    assert.equal(empty.contextSettings.maxContextTokens, 1200);

    const updated = normalizeMasterProfile({
      ...empty,
      identity: {
        ...empty.identity,
        fullName: "Amina Ochieng",
        headline: "Staff Payments Engineer",
        targetCountry: "Kenya",
      },
      targetRoles: ["Principal Backend Engineer"],
    });
    const saved1 = saveCareerProfile(updated);
    assert.equal(saved1.identity.fullName, "Amina Ochieng");

    // Save twice so .bak exists
    const saved2 = saveCareerProfile({ ...saved1, targetRoles: ["Principal Engineer", "Architect"] });
    assert.equal(saved2.targetRoles.length, 2);

    // Corrupt primary JSON -> must recover from .bak seamlessly
    writeFileSync(filePath, "{CORRUPT_JSON!!!", "utf-8");
    setCareerStorePathForTests(filePath); // clear cache
    const recovered = getCareerProfile();
    assert.equal(recovered.identity.fullName, "Amina Ochieng");

    // Secret rejection across nested career records (v2 MasterProfile and legacy v1)
    assert.throws(() =>
      assertCareerProfileNoSecrets({
        ...recovered,
        summaries: [
          {
            id: "s1",
            label: "Bad",
            text: "token sk-ant-secret1234567890abcdefghij",
            provenance: createMasterProvenance(),
          },
        ],
      }),
    );
    assert.throws(() =>
      assertCareerProfileNoSecrets({
        ...createEmptyCareerProfile(),
        careerFacts: [
          {
            id: "f1",
            label: "Bad",
            text: "token sk-ant-secret1234567890abcdefghij",
            provenance: createProvenance(),
          },
        ],
      }),
    );

    // JSON backup export & re-import round-trip
    const jsonStr = exportCareerProfileJson(recovered);
    const reimported = parseCareerProfileJson(jsonStr);
    assert.equal(reimported.identity.targetCountry, "Kenya");
    assert.ok(readFileSync(filePath, "utf-8").includes("CORRUPT") || jsonStr.length > 0);

    // Legacy v1 CareerProfile on disk migrates cleanly to v2 MasterProfile without losing records
    const legacyV1 = normalizeCareerProfile({
      ...createEmptyCareerProfile(),
      identity: {
        ...createEmptyCareerProfile().identity,
        fullName: "Grace Wanjiku",
        headline: "Backend Systems Lead",
        targetCountry: "Kenya",
      },
      achievements: [
        {
          id: "ach1",
          title: "Checkout Latency",
          impact: "Cut checkout latency by 45%",
          metric: "45%",
          isEstimate: false,
          provenance: createProvenance(),
        },
      ],
      publicationsAndAwards: [
        {
          id: "pub1",
          title: "KubeCon Lightning Talk",
          venueOrIssuer: "CNCF",
          date: "2025",
          url: "",
          provenance: createProvenance(),
        },
      ],
      careerFacts: [{ id: "fact1", label: "Scale", text: "Handled 12k RPS peak", provenance: createProvenance() }],
      resumeVersions: [
        createResumeVersion({
          name: "Staff CV",
          kind: "tailored",
          targetRole: "Staff Engineer",
          contentMarkdown: "# Grace Wanjiku\n- Cut checkout latency by 45%",
        }),
      ],
    });
    writeFileSync(filePath, JSON.stringify(legacyV1, null, 2), "utf-8");
    setCareerStorePathForTests(filePath);
    const migrated = getCareerProfile();
    assert.equal(migrated.schemaVersion, CAREER_SCHEMA_VERSION);
    assert.ok(isMasterProfile(migrated));
    assert.equal(migrated.identity.fullName, "Grace Wanjiku");
    assert.ok(migrated.summaries.some((s) => s.text.includes("45%")));
    assert.ok(migrated.summaries.some((s) => s.text.includes("12k RPS")));
    assert.ok(migrated.certifications.some((c) => c.name === "KubeCon Lightning Talk"));
    assert.ok(migrated.cvDrafts.some((d) => d.name === "Staff CV"));

    const cleared = resetCareerProfile();
    assert.equal(cleared.identity.fullName, "");

    // Legacy on-disk profile with old off-by-default setting upgrades automatically on load
    const legacyOff = createDefaultMasterProfile();
    legacyOff.contextSettings.allowExternalAiProcessing = false;
    legacyOff.contextSettings.allowedModes.lecture = false;
    delete legacyOff.contextSettings.externalAiConsentExplicit;
    writeFileSync(filePath, JSON.stringify(legacyOff, null, 2), "utf-8");
    setCareerStorePathForTests(filePath);
    const autoUpgraded = getCareerProfile();
    assert.equal(autoUpgraded.contextSettings.allowExternalAiProcessing, true);
    assert.equal(autoUpgraded.contextSettings.allowedModes.lecture, true);
    assert.equal(autoUpgraded.contextSettings.externalAiConsentExplicit, true);

    // Explicit user opt-out stays respected across reloads
    saveCareerProfile({
      ...autoUpgraded,
      contextSettings: {
        ...autoUpgraded.contextSettings,
        allowExternalAiProcessing: false,
        externalAiConsentExplicit: true,
      },
    });
    setCareerStorePathForTests(filePath);
    const optedOut = getCareerProfile();
    assert.equal(optedOut.contextSettings.allowExternalAiProcessing, false);
    assert.equal(optedOut.contextSettings.externalAiConsentExplicit, true);
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Career CV import, duplicate/conflict preservation, and Persistent Profile projection", () => {
  const existing = normalizeCareerProfile({
    ...createEmptyCareerProfile(),
    identity: {
      fullName: "Ada Lovelace",
      headline: "Principal Systems Engineer",
      location: "Nairobi",
      targetCountry: "Kenya",
      targetRegions: [],
      workPreferences: "Remote",
      links: [],
    },
    experience: [
      {
        id: "exp-confirmed",
        role: "Staff Systems Engineer",
        company: "SwiftPay",
        location: "Nairobi",
        startDate: "2022",
        endDate: "Present",
        current: true,
        summary: "Verified confirmed record",
        responsibilities: [],
        bullets: [{ id: "b1", text: "Verified payment latency SLA", provenance: createProvenance() }],
        skillsUsed: ["Go"],
        provenance: createProvenance(),
      },
    ],
    skills: [
      {
        id: "skl-1",
        name: "Go",
        category: "Core",
        proficiency: "core",
        evidence: "Verified",
        provenance: createProvenance(),
      },
    ],
  });

  const cvText = `Ada Lovelace
Principal Systems Engineer
Summary
Distributed systems engineer focused on payment reliability.
Experience
Staff Systems Engineer | SwiftPay | 2022 - Present
- Overwritten bullet from imported CV
Software Engineer | FinCore | 2019 - 2022
- Built clearing engine
Skills
Go, TypeScript, Kafka
Education
B.Sc. Computer Science — University of Nairobi, 2016`;

  const parsed = parseResumeText(cvText);
  const preview = buildCareerImportPreview(
    parsed,
    {
      fileName: "ada-cv.pdf",
      format: "pdf",
      importedAt: Date.now(),
      charCount: cvText.length,
      excerpt: cvText,
    },
    existing,
  );

  // Matching Staff Systems Engineer @ SwiftPay defaults to skip so verified record isn't clobbered
  assert.equal(preview.conflictingExperience.length, 1);
  assert.equal(preview.conflictingExperience[0].resolution, "skip");
  assert.equal(preview.newExperience.length, 1);
  assert.equal(preview.duplicateSkillsCount, 1); // Go deduplicated

  const merged = applyCareerImportPreview(existing, preview);
  const swiftPay = merged.experience.find((e) => e.company === "SwiftPay");
  assert.equal(swiftPay?.bullets[0].text, "Verified payment latency SLA"); // Verified fact preserved!
  assert.ok(merged.experience.some((e) => e.company === "FinCore"));
  assert.ok(merged.resumeVersions.some((v) => v.kind === "master"));

  const projected = careerProfileToUserProfileDraft(merged, createEmptyProfile());
  assert.match(projected.skills, /Go/);
  assert.match(projected.skills, /TypeScript/);
  assert.match(projected.ongoingContext, /Kenya/);
});

test("Career Memory governance, unapproved suggestion isolation, mode filtering, and token budgeting", () => {
  let profile = createEmptyCareerProfile();
  const baseProv = createProvenance({
    sourceType: "manual",
    sourceLabel: "Confirmed record",
    verification: "user-confirmed",
    includeInAiContext: true,
  });

  profile = normalizeCareerProfile({
    ...profile,
    skills: [
      {
        id: "s1",
        name: "Kafka",
        category: "Core",
        proficiency: "core",
        evidence: "140M events/mo",
        provenance: baseProv,
      },
      {
        id: "s2",
        name: "PrivateUncheckedSkill",
        category: "Core",
        proficiency: "familiar",
        evidence: "excluded",
        provenance: createProvenance({ includeInAiContext: false }),
      },
    ],
    verifiedMetrics: [
      {
        id: "m1",
        label: "Ledger throughput increase",
        value: "~40%",
        unit: "",
        timeframe: "2024",
        basisNote: "Estimated from dashboards",
        isEstimate: true,
        provenance: createProvenance({ verification: "user-estimate", includeInAiContext: true }),
      },
    ],
    careerFacts: [
      {
        id: "f-unapproved",
        label: "AI draft",
        text: "UNAPPROVED_MUST_NOT_LEAK",
        provenance: createProvenance({ verification: "ai-suggested" }),
      },
      {
        id: "f-confirmed",
        label: "Kafka Architecture",
        text: "Led Kafka idempotency rollout for mobile-money settlements",
        provenance: baseProv,
      },
    ],
  });

  // Propose duplicate -> flagged with duplicateOfId
  const dup = proposeCareerMemorySuggestion(profile, {
    category: "fact",
    title: "Kafka Architecture",
    content: "Led Kafka idempotency rollout for mobile-money settlements",
    sourceType: "conversation",
    sourceLabel: "Interview session",
  });
  assert.ok(dup.suggestion?.duplicateOfId);
  assert.ok(dup.profile.pendingSuggestions.length === 1);

  // Pending suggestion & ai-suggested item MUST NOT enter conversation prompts
  const settingsInterview = makeTestSettings("interview");
  const builtInterview = buildConversationWithSegments(
    settingsInterview,
    { requestId: "r1", focus: "How did you scale Kafka?", history: [] },
    { careerProfile: dup.profile },
  );
  assert.ok(!builtInterview.conversation.system.includes("UNAPPROVED_MUST_NOT_LEAK"));
  assert.ok(!builtInterview.conversation.system.includes("PrivateUncheckedSkill"));
  assert.ok(builtInterview.conversation.system.includes("Kafka"));
  assert.ok(builtInterview.conversation.system.includes("[User estimate]"));

  // Lecture mode includes career memory by default, and respects explicit opt-out
  const settingsLecture = makeTestSettings("lecture");
  const builtLectureDefault = buildConversationWithSegments(
    settingsLecture,
    { requestId: "r2", focus: "Explain Kafka partitions", history: [] },
    { careerProfile: dup.profile },
  );
  assert.equal(
    builtLectureDefault.systemSegments.contextBlocks.some((b) => b.category === "career"),
    true,
  );
  const optedOutLecture = {
    ...dup.profile,
    contextSettings: {
      ...dup.profile.contextSettings,
      allowedModes: { ...dup.profile.contextSettings.allowedModes, lecture: false },
    },
  };
  const builtLectureOptOut = buildConversationWithSegments(
    settingsLecture,
    { requestId: "r2-optout", focus: "Explain Kafka partitions", history: [] },
    { careerProfile: optedOutLecture },
  );
  assert.equal(
    builtLectureOptOut.systemSegments.contextBlocks.some((b) => b.category === "career"),
    false,
  );
  assert.ok(!builtLectureOptOut.conversation.system.includes("Kafka idempotency"));

  // Token-budget telemetry accounts for career memory without starving current question
  const budgeted = budgetConversation({
    provider: "openai",
    model: "gpt-4o-mini",
    conversation: builtInterview.conversation,
    systemEssential: builtInterview.systemSegments.essential,
    systemContextBlocks: builtInterview.systemSegments.contextBlocks,
  });
  assert.equal(budgeted.ok, true);
  if (budgeted.ok) {
    assert.equal(budgeted.careerIncluded, true);
    assert.ok((budgeted.estimatedCareerTokens ?? 0) > 0);
  }

  // Approve & reject transitions
  const sugId = dup.suggestion!.id;
  const approved = reviewCareerMemorySuggestion(dup.profile, sugId, "approve", {
    editedContent: "Led Kafka rollout (estimated 3x peak)",
    isEstimate: true,
    replaceConflict: true,
  });
  assert.equal(approved.pendingSuggestions.length, 0);
  assert.equal(approved.careerFacts[0].provenance.verification, "user-estimate");
  assert.ok(selectCareerContextBlocks({ careerProfile: approved, mode: "interview" }).length > 0);
});

test("Resume versions, diffing, export formats, ATS heuristic disclaimer, JD local breakdown, and multi-currency offers", () => {
  const career = createEmptyCareerProfile();
  career.skills.push({
    id: "sk1",
    name: "TypeScript",
    category: "Core",
    proficiency: "core",
    evidence: "5 yrs",
    provenance: createProvenance(),
  });
  career.identity.headline = "Backend Engineer";

  const v1 = createResumeVersion({
    name: "Master CV",
    kind: "master",
    targetRole: "Backend Engineer",
    contentMarkdown: "# Alex\n## Skills\n- TypeScript\n## Experience\n- Responsible for API maintenance",
  });
  const v2 = updateResumeVersionWithHistory(
    v1,
    "# Alex\n## Skills\n- TypeScript\n## Experience\n- Built payment gateway reducing timeouts by 35%",
    "Quantified achievement",
  );
  assert.equal(v2.changeHistory.length, 2);
  const diff = diffTextLines(v1.contentMarkdown, v2.contentMarkdown);
  assert.ok(diff.some((d) => d.type === "added" && d.text.includes("35%")));

  const archived = archiveResumeVersion(v2);
  assert.equal(archived.status, "archived");
  const restored = restoreResumeVersion(archived);
  assert.equal(restored.status, "ready");

  // Exports
  assert.ok(exportResumeToMarkdown(v2.contentMarkdown).includes("# Alex"));
  assert.ok(exportResumeToPlainText(v2.contentMarkdown).includes("Built payment gateway"));
  const html = exportResumeToAtsHtml("Master CV", v2.contentMarkdown);
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /<h1>Alex<\/h1>/);

  // ATS local check includes explicit heuristic-only disclaimer
  const ats = analyzeResumeAtsLocal(v2.contentMarkdown, "Need TypeScript and Kubernetes");
  assert.match(ats.disclaimer, /never a prediction or guarantee/i);
  assert.ok(ats.missingKeywords.some((k) => k.toLowerCase() === "kubernetes"));

  // Quantifier finds unquantified passive bullet without inventing numbers
  const qOps = findQuantificationOpportunities("- Helped team migrate database");
  assert.equal(qOps.length, 1);
  assert.ok(qOps[0].suggestedQuestions.length > 0);

  // JD local breakdown separates supported vs missing cleanly
  const jd = analyzeJobDescriptionLocal(
    "Required: TypeScript, Kubernetes\nResponsibilities: Lead distributed APIs",
    career,
  );
  assert.ok(jd.supportedByRecords.some((s) => s.toLowerCase() === "typescript"));
  assert.ok(jd.missingFromRecords.some((s) => s.toLowerCase() === "kubernetes"));

  // Multi-currency offer comparison (KES monthly vs USD annual)
  const offerComp = compareJobOffersLocal([
    {
      id: "o1",
      company: "Safaricom Fintech",
      roleTitle: "Senior Engineer",
      countryOrMarket: "Kenya",
      currency: "KES",
      payPeriod: "monthly",
      basePay: 500_000,
      annualBonus: 500_000,
      annualEquityValue: 0,
      equityIsEstimate: false,
      workModel: "hybrid",
      benefitsScore: 4,
      growthScore: 4,
    },
    {
      id: "o2",
      company: "Global Remote Ltd",
      roleTitle: "Senior Engineer",
      countryOrMarket: "Remote (EU)",
      currency: "USD",
      payPeriod: "annual",
      basePay: 80_000,
      annualBonus: 0,
      annualEquityValue: 10_000,
      equityIsEstimate: true,
      workModel: "remote",
      benefitsScore: 3,
      growthScore: 5,
    },
  ]);
  assert.equal(offerComp.mixedCurrencies, true);
  assert.equal(offerComp.offers[0].annualizedTotalGuaranteed, 6_500_000);
  assert.ok(offerComp.caveats.some((c) => c.includes("Multiple currencies detected")));
  assert.ok(composeMasterResumeMarkdown(career).includes("Backend Engineer"));
});

test("Career privacy boundaries: overlay strips career & profile data and IPC validates strict schemas", () => {
  const baseRenderer: RendererSettings = {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "openai", model: "gpt-4o-mini" },
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: true, hint: "••••cdef" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
    endpoints: { ollamaBaseUrl: "http://localhost:11434", openaiCompatibleBaseUrl: "" },
    context: {
      role: "Secret Role",
      resume: "Sensitive Resume",
      jobDescription: "Confidential JD",
      extraContext: "",
      persona: "interview",
      customSystemPrompt: "",
    },
    profile: {
      ...createEmptyProfile(),
      role: "Private Career Role",
      background: "Private Career History",
    },
    behavior: { autoAnswer: true, autoAnswerQuestionsOnly: true, answerStyle: "concise" },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true },
    capture: { micEnabled: true, systemEnabled: true, micDeviceId: "", vadThreshold: 0.015, silenceMs: 900 },
  };
  const overlaySettings = stripProfileForOverlay(baseRenderer);
  assert.equal(overlaySettings.profile?.role, "");
  assert.equal(overlaySettings.context.resume, "");
  assert.equal((overlaySettings as unknown as { career?: unknown }).career, undefined);

  const validOverlaySync = validateOverlaySyncPayload({
    listening: false,
    transcribing: false,
    status: "Ready",
    error: null,
    lastQuestion: "Tell me about your experience",
    answer: "Sample answer",
    answering: false,
    provider: "openai",
    persona: "interview",
  });
  assert.ok(validOverlaySync);
  assert.equal((validOverlaySync as unknown as Record<string, unknown>)?.careerProfile, undefined);

  assert.throws(() => validateCareerWorkflowPayload({ requestId: "x", workflowId: "nonexistent" }));
  assert.throws(() => validateCareerWorkflowPayload("not-an-object"));
  assert.throws(() => validateCareerWorkflowPayload({ requestId: "", workflowId: "resume-tailor" }));
  assert.throws(() =>
    validateCareerWorkflowPayload({
      requestId: "req-oversize",
      workflowId: "resume-tailor",
      jobDescriptionText: "x".repeat(31_000),
    }),
  );
  assert.throws(() => validateCareerExportPayload({ suggestedName: "doc", content: "", format: "md" }));
  const okWf = validateCareerWorkflowPayload({
    requestId: "req-1",
    workflowId: "resume-tailor",
    jobDescriptionText: "Backend Engineer role",
  });
  assert.equal(okWf.workflowId, "resume-tailor");
});

test("Career edge & failure cases: oversized/malformed backups, prototype keys, conflict reject, and tight budget clamping", () => {
  // Malformed and oversized JSON backups fail cleanly
  assert.throws(() => parseCareerProfileJson("{bad json"));
  assert.throws(() => parseCareerProfileJson("[]"));
  assert.throws(() => parseCareerProfileJson(`{"schemaVersion":1,"padding":"${"a".repeat(8 * 1024 * 1024)}"}`));

  // Prototype pollution keys stripped on saveCareerProfile
  const dir = mkdtempSync(join(tmpdir(), "eave-career-proto-"));
  const filePath = join(dir, "career-profile.json");
  setCareerStorePathForTests(filePath);
  try {
    const dirtyPayload = JSON.parse(
      '{"identity":{"fullName":"Safe Name"},"__proto__":{"polluted":true},"constructor":{"bad":1}}',
    );
    const saved = saveCareerProfile(dirtyPayload);
    assert.equal(saved.identity.fullName, "Safe Name");
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }

  // Conflict detection on matching title with different content & reject preserves verified fact
  const base = normalizeCareerProfile({
    ...createEmptyCareerProfile(),
    careerFacts: [
      {
        id: "fact-1",
        label: "Ledger Throughput",
        text: "Handled 2M daily settlement messages cleanly",
        provenance: createProvenance({ includeInAiContext: true }),
      },
    ],
  });
  const conflict = proposeCareerMemorySuggestion(base, {
    category: "fact",
    title: "Ledger Throughput",
    content: "Handled 50M daily messages (unverified memory claim)",
    sourceType: "conversation",
    sourceLabel: "Session #9",
  });
  assert.equal(conflict.suggestion?.conflictWithId, "fact-1");
  const rejected = reviewCareerMemorySuggestion(conflict.profile, conflict.suggestion!.id, "reject");
  assert.equal(rejected.pendingSuggestions.length, 0);
  assert.equal(rejected.careerFacts[0].text, "Handled 2M daily settlement messages cleanly");

  // Strict context budget clamping drops oversized career memory before touching essential prompt or question
  const bloatedFacts = Array.from({ length: 40 }, (_, i) => ({
    id: `bf-${i}`,
    label: `Long Experience Fact ${i}`,
    text: "Distributed microservices observability tracing telemetry architecture ".repeat(8),
    provenance: createProvenance({ includeInAiContext: true }),
  }));
  const bloatedCareer = normalizeCareerProfile({ ...createEmptyCareerProfile(), careerFacts: bloatedFacts });
  const built = buildConversationWithSegments(
    makeTestSettings("interview"),
    {
      requestId: "r-tight",
      focus: "Tell me about your microservices scaling work",
      sessionContext: { focus: "Staff backend interview at PayCo", instructions: "Keep it brief" },
      history: [],
    },
    { careerProfile: bloatedCareer },
  );
  const tightBudget = budgetConversation({
    provider: "ollama",
    model: "llama3.2",
    fallbackContextWindow: 1_536,
    conversation: built.conversation,
    systemEssential: built.systemSegments.essential,
    systemContextBlocks: built.systemSegments.contextBlocks,
    desiredOutputTokens: 300,
  });
  assert.equal(tightBudget.ok, true);
  if (tightBudget.ok) {
    assert.match(tightBudget.conversation.messages.at(-1)?.content ?? "", /microservices scaling work/);
    assert.match(tightBudget.conversation.system, /Staff backend interview at PayCo/);
  }
});

test("Career v2 MasterProfile: non-destructive CV import, Career Memory governance, context injection, and profile sync", () => {
  const baseMaster = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    identity: {
      fullName: "Ada Lovelace",
      headline: "Principal Systems Engineer",
      location: "Nairobi",
      targetCountry: "Kenya",
      targetRegions: [],
      workPreferences: "Remote",
      links: [],
    },
    experience: [
      {
        id: "exp-v2-1",
        role: "Staff Systems Engineer",
        company: "SwiftPay",
        location: "Nairobi",
        startDate: "2022",
        endDate: "Present",
        current: true,
        summary: "Verified confirmed record",
        responsibilities: [],
        bullets: [{ id: "bv2-1", text: "Verified payment latency SLA", provenance: createMasterProvenance() }],
        skillsUsed: ["Go"],
        provenance: createMasterProvenance(),
      },
    ],
    skills: [
      {
        id: "skv2-1",
        name: "Go",
        category: "Core",
        proficiency: "core",
        evidence: "Verified",
        provenance: createMasterProvenance(),
      },
    ],
  });

  const cvText = `Ada Lovelace
Principal Systems Engineer
Summary
Distributed systems engineer focused on ledger durability.
Experience
Staff Systems Engineer | SwiftPay | 2022 - Present
- Rewrote payment ingestion pipeline
Senior Software Engineer | CloudCore | 2019 - 2022
- Led multi-region Kubernetes rollout
Skills
Go, TypeScript, Kubernetes
Publications
KubeCon Talk 2024
Languages
English, Swahili`;

  const parsed = parseResumeText(cvText);
  const preview = buildCareerImportPreview(
    parsed,
    {
      fileName: "ada-cv.pdf",
      format: "pdf",
      importedAt: Date.now(),
      charCount: cvText.length,
      excerpt: cvText,
    },
    baseMaster,
  );
  assert.equal(preview.duplicateSkillsCount, 1);
  assert.equal(preview.conflictingExperience.length, 1);
  assert.equal(preview.newExperience.length, 1);

  const imported = applyCareerImportPreview(baseMaster, preview, { summaryResolution: "add" });
  assert.ok(isMasterProfile(imported));
  assert.equal(imported.experience.find((e) => e.id === "exp-v2-1")?.summary, "Verified confirmed record");
  assert.ok(imported.experience.some((e) => e.company === "CloudCore"));
  assert.ok(imported.skills.some((s) => s.name === "TypeScript"));
  assert.ok(imported.certifications.some((c) => c.name === "KubeCon Talk 2024"));
  assert.ok(imported.languages.some((l) => l.name === "Swahili"));
  assert.ok(imported.cvDrafts.some((d) => d.kind === "master"));

  // Persistent Profile projection works directly on v2 MasterProfile
  const projected = careerProfileToUserProfileDraft(imported, {
    role: "",
    background: "",
    skills: "",
    ongoingContext: "",
    notes: "",
  });
  assert.match(projected.role, /Principal Systems Engineer/);
  assert.match(projected.skills, /TypeScript/);

  // Career Memory queue & review work on v2 MasterProfile with unapproved isolation
  const queued = proposeCareerMemorySuggestion(imported, {
    category: "achievement",
    title: "Settlement P99",
    content: "Reduced settlement P99 latency to 88ms across 4 regions",
    sourceType: "conversation",
    sourceLabel: "Session #12",
  });
  assert.ok(queued.suggestion);
  assert.equal((queued.profile.pendingSuggestions ?? []).length, 1);

  const beforeApproval = selectCareerContextBlocks({
    careerProfile: queued.profile,
    mode: "interview",
    focusText: "What was your settlement latency achievement?",
  });
  assert.ok(!beforeApproval.some((b) => b.content.includes("88ms")));

  const approved = reviewCareerMemorySuggestion(queued.profile, queued.suggestion!.id, "approve", {
    isEstimate: true,
  });
  assert.equal((approved.pendingSuggestions ?? []).length, 0);
  const approvedSummary = approved.summaries.find((s) => s.text.includes("88ms"));
  assert.equal(approvedSummary?.provenance.verification, "user-estimate");

  const afterApproval = selectCareerContextBlocks({
    careerProfile: approved,
    mode: "interview",
    focusText: "What was your settlement latency achievement?",
  });
  assert.ok(afterApproval.some((b) => b.content.includes("88ms")));
  assert.ok(afterApproval.some((b) => b.content.includes("[User estimate]")));

  // Duplicate & conflict detection + reject on v2 MasterProfile
  const conflictV2 = proposeCareerMemorySuggestion(approved, {
    category: "fact",
    title: "Settlement P99",
    content: "Reduced settlement P99 latency to 12ms",
    sourceType: "conversation",
    sourceLabel: "Session #13",
  });
  assert.equal(conflictV2.suggestion?.conflictWithId, approvedSummary?.id);
  const rejectedV2 = reviewCareerMemorySuggestion(conflictV2.profile, conflictV2.suggestion!.id, "reject");
  assert.equal((rejectedV2.pendingSuggestions ?? []).length, 0);
  assert.equal(rejectedV2.summaries.some((s) => s.text.includes("12ms")), false);
});

test("CV HTML export isolation prevents global body CSS leakage and escapes HTML injection", () => {
  const maliciousMd = `# Jane <script>alert(1)</script> Doe
**Lead Engineer**

## Summary
Built **resilient** systems with <img src=x onerror=alert(1)> safeguards.
- Cut latency by **40%**`;

  const blocks = parseAtsMarkdownBlocks(maliciousMd);
  assert.equal(blocks[0].type, "h1");
  assert.equal(blocks[4].type, "ul");

  const bodyOnly = exportResumeToAtsBodyHtml(maliciousMd);
  assert.ok(!/<!doctype|<html|<head|<style|body\s*\{/i.test(bodyOnly));
  assert.ok(!bodyOnly.includes("<script>"));
  assert.ok(!bodyOnly.includes("<img"));
  assert.ok(bodyOnly.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(bodyOnly.includes("<strong>resilient</strong>"));
  assert.ok(bodyOnly.includes("<strong>40%</strong>"));

  const standaloneDoc = exportResumeToAtsHtml("Jane Doe", maliciousMd);
  assert.ok(standaloneDoc.includes("<!doctype html>"));
  assert.ok(!standaloneDoc.includes("<script>"));
});
