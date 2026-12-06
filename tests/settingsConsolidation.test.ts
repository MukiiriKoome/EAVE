import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
  createEmptyCareerProfile,
  createMasterProvenance,
  createProvenance,
  createResumeVersion,
  isMasterProfile,
  migrateCareerProfileToMaster,
  normalizeCareerProfile,
  normalizeMasterProfile,
  reviewCareerMemorySuggestion,
} from "../src/shared/career";
import { selectCareerContextBlocks } from "../src/shared/careerContext";
import { migrateLegacySettingsCareerData } from "../src/shared/legacyMigration";
import { assessCvExtractionQuality } from "../src/shared/cvImport";
import { createEmptyProfile, stripProfileForOverlay } from "../src/shared/profile";
import {
  buildConversationWithSegments,
  buildPrompt,
} from "../src/main/llm/prompt";
import {
  getCareerProfile,
  migrateLegacySettingsIntoCareerStore,
  resetCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import {
  commitOriginalDocument,
  resolveSafeOriginalDocumentPath,
  setOriginalDocumentsDirForTests,
} from "../src/main/documents/originalDocuments";
import {
  buildCompleteCareerArchive,
  clearStagedArchiveBackupsForTests,
  commitStagedBackupRestore,
  inspectAndStageCareerBackup,
  isSafeArchiveEntryPath,
} from "../src/main/documents/careerArchive";
import { extractResumeDocument } from "../src/main/documents/extractDocument";
import type { Settings } from "../src/shared/types";

function makeBaseSettings(persona: Settings["context"]["persona"] = "interview"): Settings {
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

test("Consolidation migration: empty, structured, idempotent repeat, conflict protection, malformed/secrets, and store persistence", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-legacy-mig-"));
  const careerPath = join(dir, "career-profile.json");
  setCareerStorePathForTests(careerPath);

  try {
    // 1. Empty settings + empty career store -> zero changes
    const emptyRes = migrateLegacySettingsCareerData(makeBaseSettings(), createDefaultMasterProfile(), 1_000);
    assert.equal(emptyRes.changed, false);
    assert.equal(emptyRes.report.migratedCount, 0);
    assert.equal(emptyRes.report.reviewCount, 0);

    // 2. Populated legacy settings into empty Career store -> preserves migration provenance WITHOUT auto-promoting to user-confirmed
    const legacySettings = makeBaseSettings();
    legacySettings.profile = {
      role: "Staff Distributed Systems Engineer",
      skills: "Go, Rust, PostgreSQL, Kubernetes",
      background: `Summary
Built multi-region clearing rails and streaming telemetry platforms.

Experience
Principal Engineer | CorePay | 2021 - Present
- Reduced tail P99 write latency by 62%

Education
B.Sc. Computer Science — Makerere University (2014 - 2018)`,
      ongoingContext: "Preparing for Principal Backend loop in London.",
      communicationStyle: "direct",
      notes: "Prefer metric units.",
    };
    legacySettings.context.role = "Staff Distributed Systems Engineer"; // exact dup of profile.role

    const firstMig = migrateLegacySettingsCareerData(legacySettings, createDefaultMasterProfile(), 2_000);
    assert.equal(firstMig.changed, true);
    assert.ok(isMasterProfile(firstMig.career));
    // Unverified legacy role MUST route to Pending Review Queue instead of mutating live headline directly
    assert.equal(firstMig.career.identity.headline, "");
    assert.ok((firstMig.career.pendingSuggestions ?? []).some((s) => s.content.includes("Staff Distributed Systems Engineer")));
    // Migrated skills & experience preserve legacy Settings provenance and stay unverified until user confirmation
    const pgSkill = firstMig.career.skills.find((s) => s.name === "PostgreSQL");
    assert.ok(pgSkill);
    assert.ok(pgSkill.provenance.sourceLabel.includes("legacy Settings"));
    assert.equal(pgSkill.provenance.verification, "ai-suggested");
    assert.equal(pgSkill.provenance.includeInAiContext, false);
    const corePayExp = firstMig.career.experience.find((e) => e.company === "CorePay");
    assert.ok(corePayExp);
    assert.equal(corePayExp.provenance.verification, "ai-suggested");
    assert.equal(corePayExp.provenance.includeInAiContext, false);
    assert.ok(corePayExp.bullets.every((b) => b.provenance.verification === "ai-suggested" && !b.provenance.includeInAiContext));
    assert.ok(firstMig.career.education.every((ed) => ed.provenance.verification === "ai-suggested" && !ed.provenance.includeInAiContext));
    // Auto-publishing an unconfirmed "ready" Master CV is forbidden
    assert.equal(firstMig.career.cvDrafts.length, 0);
    // Unverified migrated records must NEVER leak into live prompts or composed Master CV
    assert.deepEqual(
      selectCareerContextBlocks({ careerProfile: firstMig.career, mode: "interview", focusText: "CorePay PostgreSQL" }),
      [],
    );
    assert.equal(composeMasterResumeMarkdown(firstMig.career), "");
    // Ambiguous/non-CV ongoingContext goes cleanly into pendingSuggestions for review rather than polluting CV experience
    assert.ok((firstMig.career.pendingSuggestions ?? []).some((s) => s.title.includes("ongoing context")));
    assert.ok(firstMig.report.skippedCount >= 1); // duplicate context.role skipped cleanly

    // Explicit user approval promotes queued legacy role cleanly into verified Career Memory & headline
    const roleSug = (firstMig.career.pendingSuggestions ?? []).find((s) => s.content.includes("Staff Distributed Systems Engineer"));
    assert.ok(roleSug);
    const afterRoleApprove = reviewCareerMemorySuggestion(firstMig.career, roleSug.id, "approve");
    assert.equal(afterRoleApprove.identity.headline, "Staff Distributed Systems Engineer");

    // 3. Idempotent repeated run produces zero duplicates & zero mutations
    const secondMig = migrateLegacySettingsCareerData(legacySettings, firstMig.career, 3_000);
    assert.equal(secondMig.changed, false);
    assert.equal(secondMig.career.experience.length, firstMig.career.experience.length);
    assert.equal(secondMig.career.skills.length, firstMig.career.skills.length);
    assert.equal(
      (secondMig.career.pendingSuggestions ?? []).length,
      (firstMig.career.pendingSuggestions ?? []).length,
    );

    // 4. Conflicting existing verified Career headline, skills, and summaries are NEVER overwritten or downgraded
    const establishedCareer = normalizeMasterProfile({
      ...createDefaultMasterProfile(),
      identity: { ...createDefaultMasterProfile().identity, headline: "Verified VP of Platform" },
      skills: [
        {
          id: "skl-verified-go",
          name: "Go",
          category: "Core",
          proficiency: "core",
          evidence: "Verified 6 years",
          provenance: createMasterProvenance({ verification: "user-confirmed", lastConfirmedAt: 1_111, includeInAiContext: true }, 1_111),
        },
        {
          id: "skl-estimate-rust",
          name: "Rust",
          category: "Systems",
          proficiency: "familiar",
          evidence: "Estimated usage",
          provenance: createMasterProvenance({ verification: "user-estimate", lastConfirmedAt: 1_222, includeInAiContext: true }, 1_222),
        },
      ],
      summaries: [
        {
          id: "sum-confirmed",
          label: "Summary",
          text: "Verified executive architecture track record.",
          provenance: createMasterProvenance({ verification: "user-confirmed", lastConfirmedAt: 1_333, includeInAiContext: true }, 1_333),
        },
      ],
    });
    const conflictSettings = makeBaseSettings();
    conflictSettings.profile.role = "Junior PHP Developer";
    conflictSettings.profile.skills = "Go, Rust, LegacyCOBOL";
    conflictSettings.context.resume = "Older unparsed resume narrative from 2018.";
    const conflictRes = migrateLegacySettingsCareerData(conflictSettings, establishedCareer, 4_000);
    assert.equal(conflictRes.career.identity.headline, "Verified VP of Platform");
    assert.equal(conflictRes.career.skills.find((s) => s.id === "skl-verified-go")?.provenance.verification, "user-confirmed");
    assert.equal(conflictRes.career.skills.find((s) => s.id === "skl-verified-go")?.provenance.lastConfirmedAt, 1_111);
    assert.equal(conflictRes.career.skills.find((s) => s.id === "skl-estimate-rust")?.provenance.verification, "user-estimate");
    assert.equal(conflictRes.career.skills.find((s) => s.id === "skl-estimate-rust")?.provenance.includeInAiContext, true);
    // Newly introduced legacy skill remains unverified & excluded from AI context
    const cobol = conflictRes.career.skills.find((s) => s.name === "LegacyCOBOL");
    assert.ok(cobol);
    assert.equal(cobol.provenance.verification, "ai-suggested");
    assert.equal(cobol.provenance.includeInAiContext, false);
    assert.ok((conflictRes.career.pendingSuggestions ?? []).some((s) => s.content.includes("Junior PHP Developer")));
    assert.ok((conflictRes.career.pendingSuggestions ?? []).some((s) => s.content.includes("Older unparsed resume")));

    // 5. Malformed, secret-bearing, and control-char legacy values are safely rejected with warnings while valid sibling fields queue for review
    const malformedSettings = {
      profile: {
        role: 42,
        skills: "sk-ant-api03-verysecretvalue1234567890abcdef, ValidTypeScript",
        background: "Binary\x00\x01\x02\x03\x04\x05corrupt\x07blob",
        ongoingContext: null,
      },
      context: {
        role: "Platform Architect",
        resume: "sk-proj-secretvalue1234567890abcdef",
      },
    };
    const badRes = migrateLegacySettingsCareerData(malformedSettings, createDefaultMasterProfile(), 5_000);
    assert.ok(badRes.report.warnings.length >= 4);
    assert.equal(badRes.career.skills.length, 0); // secret-contaminated skills string is safely rejected
    assert.equal(badRes.career.identity.headline, ""); // role goes to review queue rather than direct promotion
    assert.ok((badRes.career.pendingSuggestions ?? []).some((s) => s.content.includes("Platform Architect")));
    assert.equal(JSON.stringify(badRes.career).includes("sk-ant-"), false);
    assert.equal(JSON.stringify(badRes.career).includes("sk-proj-"), false);

    // 6. Store persistence round-trip (`migrateLegacySettingsIntoCareerStore`)
    resetCareerProfile();
    const persisted = migrateLegacySettingsIntoCareerStore(legacySettings, 6_000);
    assert.ok(persisted.career.experience.some((e) => e.company === "CorePay" && e.provenance.verification === "ai-suggested"));
    setCareerStorePathForTests(careerPath); // clear in-memory cache
    const reloaded = getCareerProfile();
    assert.ok(reloaded.experience.some((e) => e.company === "CorePay" && e.provenance.verification === "ai-suggested"));
    assert.ok(isMasterProfile(reloaded) && reloaded.pendingSuggestions?.some((s) => s.content.includes("Staff Distributed Systems Engineer")));
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Legacy migration provenance semantics: preserves v1 verification levels, blocks AI promotion, and isolates unverified data", () => {
  const confirmedProv = createProvenance(
    { sourceType: "manual", sourceLabel: "Manual entry", verification: "user-confirmed", lastConfirmedAt: 10_000, includeInAiContext: true },
    10_000,
  );
  const estimateProv = createProvenance(
    { sourceType: "manual", sourceLabel: "User estimate", verification: "user-estimate", lastConfirmedAt: 11_000, includeInAiContext: true },
    11_000,
  );
  const aiProv = createProvenance(
    { sourceType: "ai-draft", sourceLabel: "AI draft", verification: "ai-suggested", includeInAiContext: false },
    12_000,
  );

  const v1 = normalizeCareerProfile({
    ...createEmptyCareerProfile(),
    summaries: [
      { id: "sum-1", label: "Confirmed Summary", text: "Verified payment architect", provenance: confirmedProv },
      { id: "sum-ai", label: "AI Summary", text: "AI guessed summary MUST_STAY_ISOLATED", provenance: aiProv },
    ],
    skills: [
      { id: "skl-1", name: "Go", category: "Core", proficiency: "core", evidence: "6 yrs", provenance: confirmedProv },
      { id: "skl-ai", name: "UNVERIFIED_SKILL", category: "AI", proficiency: "familiar", evidence: "Inferred", provenance: aiProv },
    ],
    verifiedMetrics: [
      {
        id: "met-est",
        label: "Throughput",
        value: "~2x",
        unit: "",
        timeframe: "2024",
        basisNote: "Internal dashboard",
        isEstimate: true,
        provenance: estimateProv,
      },
    ],
  });

  // v1 -> v2 migration must preserve all verification tiers verbatim (no downgrade, no promotion)
  const migratedV2 = migrateCareerProfileToMaster(v1);
  assert.equal(migratedV2.summaries.find((s) => s.id === "sum-1")?.provenance.verification, "user-confirmed");
  assert.equal(migratedV2.summaries.find((s) => s.id === "sum-1")?.provenance.lastConfirmedAt, 10_000);
  assert.equal(migratedV2.summaries.find((s) => s.id === "sum-ai")?.provenance.verification, "ai-suggested");
  assert.equal(migratedV2.summaries.find((s) => s.id === "sum-ai")?.provenance.includeInAiContext, false);
  assert.equal(migratedV2.skills.find((s) => s.id === "skl-ai")?.provenance.verification, "ai-suggested");
  assert.equal(migratedV2.verifiedMetrics.find((m) => m.id === "met-est")?.provenance.verification, "user-estimate");

  // Missing verification field on ai-draft / conversation sources must NEVER default to "user-confirmed"
  const unverifiedDraftNormalized = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    education: [
      {
        id: "edu-unv",
        institution: "Unverified Institute",
        degree: "Unconfirmed Certificate",
        dateRange: "2025",
        details: "",
        // Intentionally omit verification on ai-draft source
        provenance: { sourceType: "ai-draft", sourceLabel: "AI draft without verification" } as unknown as ReturnType<typeof createMasterProvenance>,
      },
    ],
    projects: [
      {
        id: "prj-conv",
        name: "Unconfirmed Conversation Project",
        description: "Mentioned briefly in call",
        technologies: ["TypeScript"],
        url: "",
        provenance: { sourceType: "conversation", sourceLabel: "Transcript snippet" } as unknown as ReturnType<typeof createMasterProvenance>,
      },
    ],
  });
  assert.equal(unverifiedDraftNormalized.education[0].provenance.verification, "ai-suggested");
  assert.equal(unverifiedDraftNormalized.education[0].provenance.includeInAiContext, false);
  assert.equal(unverifiedDraftNormalized.projects[0].provenance.verification, "ai-suggested");
  assert.equal(unverifiedDraftNormalized.projects[0].provenance.includeInAiContext, false);
  assert.equal(composeMasterResumeMarkdown(unverifiedDraftNormalized).includes("Unverified Institute"), false);
  assert.equal(composeMasterResumeMarkdown(unverifiedDraftNormalized).includes("Unconfirmed Conversation Project"), false);
});

test("CV import quality assessment: detects encoding corruption, binary leaks, broken formatting, merged sections, short extractions, and PDF pipeline warnings", async () => {
  // 1. Clean CV text passes with status: "ok"
  const cleanCv = `# Amina Ochieng
**Senior Payments Engineer**
https://github.com/aminao

## Summary
Designed settlement rails handling 120M monthly transactions.

## Experience
### Senior Engineer — PayGrid (2021 - Present)
- Built idempotent webhook ingestion in TypeScript and Go

## Skills
TypeScript, Go, PostgreSQL`;
  const okReport = assessCvExtractionQuality({ text: cleanCv, format: "docx", byteSize: 45_000 });
  assert.equal(okReport.status, "ok");
  assert.equal(okReport.issues.length, 0);

  // 2. Replacement chars, control chars, PUA glyphs, binary tokens -> poor
  const corruptText = "Name\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD \x00\x01\x02\x03\x04\x05 \uE001 endobj /FlateDecode";
  const corruptReport = assessCvExtractionQuality({ text: corruptText, format: "pdf", byteSize: 90_000, pageCount: 2 });
  assert.equal(corruptReport.status, "poor");
  const codes = new Set(corruptReport.issues.map((i) => i.code));
  assert.ok(codes.has("replacement-chars"));
  assert.ok(codes.has("control-chars"));
  assert.ok(codes.has("garbled-unicode"));
  assert.ok(codes.has("binary-content"));
  assert.ok(codes.has("content-loss-short"));

  // 3. Structural issues: duplicate headings, broken bullets, merged sections, malformed dates, truncated/duplicate links
  const noisyText = `Jane Doe
https://linkedin.com/in/
https://github.com/jane
https://github.com/jane

Experience
WORK EXPERIENCE ${"Senior Engineer 2019 - 2021 Built APIs 2021 - 2024 Scaled queues ".repeat(3)}
• First point • Second point • Third point • Fourth point • Fifth point in a collapsed row
Experience
Staff Engineer | 2022 - `;
  const noisyReport = assessCvExtractionQuality({ text: noisyText, format: "pdf", byteSize: 20_000, pageCount: 1 });
  assert.notEqual(noisyReport.status, "ok");
  const noisyCodes = new Set(noisyReport.issues.map((i) => i.code));
  assert.ok(noisyCodes.has("duplicate-headings"));
  assert.ok(noisyCodes.has("broken-bullets"));
  assert.ok(noisyCodes.has("merged-sections"));
  assert.ok(noisyCodes.has("malformed-dates"));
  assert.ok(noisyCodes.has("duplicate-or-truncated-links"));

  // 4. End-to-end extractResumeDocument attaches qualityReport for short/scanned PDF
  const pdfStream = "BT (Hi) Tj ET";
  const fakeShortPdf = Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Length ${pdfStream.length} >> stream\n${pdfStream}\nendstream\n%%EOF`,
    "latin1",
  );
  const extracted = await extractResumeDocument({ fileName: "scanned-stub.pdf", buffer: fakeShortPdf });
  assert.equal(extracted.ok, true);
  if (extracted.ok) {
    assert.equal(extracted.isLikelyScanned, true);
    assert.equal(extracted.qualityReport?.status, "poor");
    assert.ok(extracted.warnings.some((w) => w.code === "quality-needs-review"));
  }
});

test("Prompt assembly consolidation: zero duplicate legacy career prose, no legacy fallback when Career unavailable, honors communicationStyle & session CV", () => {
  const settings = makeBaseSettings("interview");
  settings.profile = {
    role: "LEGACY_SETTINGS_ROLE_MUST_NOT_INJECT",
    background: "LEGACY_SETTINGS_BACKGROUND_MUST_NOT_INJECT",
    skills: "LEGACY_SETTINGS_SKILL_MUST_NOT_INJECT",
    ongoingContext: "LEGACY_SETTINGS_ONGOING_MUST_NOT_INJECT",
    communicationStyle: "executive",
    notes: "Use Kenyan Shilling (KES) currency formatting when discussing local metrics.",
  };
  settings.context.role = "LEGACY_CONTEXT_ROLE_MUST_NOT_INJECT";
  settings.context.resume = "LEGACY_CONTEXT_RESUME_MUST_NOT_INJECT";
  settings.context.extraContext = "Panel includes VP of Engineering.";

  const tailoredDraft = createResumeVersion({
    name: "PayStack Platform Lead",
    kind: "tailored",
    targetRole: "Principal Infrastructure Engineer",
    company: "PayStack",
    jobDescription: "Lead high-availability payment gateways across West & East Africa.",
    status: "ready",
    contentMarkdown: "# Amina Ochieng\nLed multi-region ledger migrations with 99.995% availability.",
  });

  const masterProfile = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    identity: { ...createDefaultMasterProfile().identity, headline: "Canonical Staff Payments Architect" },
    cvDrafts: [tailoredDraft],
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
      allowExternalAiProcessing: false,
    },
  });

  // 1. Interview mode uses canonical Career Memory + selected tailored draft + Settings style/notes, ZERO legacy Settings career fields
  const interviewBuilt = buildConversationWithSegments(
    settings,
    {
      requestId: "cons-1",
      history: [],
      focus: "Tell me about leading payment gateway reliability.",
      sessionContext: {
        focus: "PayStack Staff Infrastructure panel",
        instructions: "Lead with availability metrics.",
        sourceCvVersionId: tailoredDraft.id,
        sourceCvName: tailoredDraft.name,
      },
    },
    { careerProfile: masterProfile },
  );

  const sys = interviewBuilt.conversation.system;
  assert.ok(!sys.includes("LEGACY_SETTINGS_ROLE_MUST_NOT_INJECT"));
  assert.ok(!sys.includes("LEGACY_SETTINGS_BACKGROUND_MUST_NOT_INJECT"));
  assert.ok(!sys.includes("LEGACY_SETTINGS_SKILL_MUST_NOT_INJECT"));
  assert.ok(!sys.includes("LEGACY_SETTINGS_ONGOING_MUST_NOT_INJECT"));
  assert.ok(!sys.includes("LEGACY_CONTEXT_ROLE_MUST_NOT_INJECT"));
  assert.ok(!sys.includes("LEGACY_CONTEXT_RESUME_MUST_NOT_INJECT"));

  assert.ok(sys.includes("PayStack Platform Lead"));
  assert.ok(sys.includes("99.995% availability"));
  assert.ok(sys.includes("outcomes, business impact")); // executive communicationStyle
  assert.ok(sys.includes("Kenyan Shilling (KES)")); // non-career personal note
  assert.ok(sys.includes("Panel includes VP of Engineering.")); // non-career extraContext
  assert.equal(interviewBuilt.resolvedSourceCvVersionId, tailoredDraft.id);

  // 2. When Career Memory is unavailable (null) or excluded (lecture mode), NEVER silently fall back to legacy Settings career prose!
  const noCareerFallback = buildPrompt(settings, {
    requestId: "cons-2",
    history: [],
    focus: "Tell me about your background.",
  });
  assert.ok(!noCareerFallback.system.includes("LEGACY_SETTINGS_ROLE_MUST_NOT_INJECT"));
  assert.ok(!noCareerFallback.system.includes("LEGACY_SETTINGS_BACKGROUND_MUST_NOT_INJECT"));
  assert.ok(!noCareerFallback.system.includes("LEGACY_CONTEXT_RESUME_MUST_NOT_INJECT"));
  assert.ok(noCareerFallback.system.includes("Kenyan Shilling (KES)"));

  const lectureSettings = makeBaseSettings("lecture");
  lectureSettings.profile = settings.profile;
  const lectureBuilt = buildConversationWithSegments(
    lectureSettings,
    {
      requestId: "cons-3",
      history: [],
      focus: "Explain Raft leader election.",
      sessionContext: {
        focus: "Distributed consensus lecture",
        instructions: "",
        sourceCvVersionId: tailoredDraft.id,
        sourceCvName: tailoredDraft.name,
      },
    },
    { careerProfile: masterProfile },
  );
  assert.equal(lectureBuilt.systemSegments.contextBlocks.some((b) => b.category === "career"), false);
  assert.ok(!lectureBuilt.conversation.system.includes("99.995% availability"));

  // Overlay still strips all profile/career info
  const safeOverlay = stripProfileForOverlay({
    profile: settings.profile,
    llm: settings.llm,
    stt: settings.stt,
  });
  assert.equal(safeOverlay.profile.notes, "");
  assert.equal(safeOverlay.profile.communicationStyle, "default");
});

test("Complete Career Archive (.zip) vs Portable JSON backup, hash tampering & traversal defense, and restore into fresh store", () => {
  const dirA = mkdtempSync(join(tmpdir(), "eave-arch-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "eave-arch-b-"));
  const careerPathA = join(dirA, "career-profile.json");
  const origDirA = join(dirA, "originals");
  const careerPathB = join(dirB, "career-profile.json");
  const origDirB = join(dirB, "originals");

  try {
    setCareerStorePathForTests(careerPathA);
    setOriginalDocumentsDirForTests(origDirA);
    clearStagedArchiveBackupsForTests();

    const pdfBytes = Buffer.from("%PDF-1.4\nBT (Senior Principal CV) Tj ET\n%%EOF", "utf8");
    const preserved = commitOriginalDocument({
      fileName: "amina-original.pdf",
      format: "pdf",
      data: pdfBytes,
    });

    const profileA = normalizeMasterProfile({
      ...createDefaultMasterProfile(),
      updatedAt: 5_000_000,
      identity: { ...createDefaultMasterProfile().identity, fullName: "Amina Ochieng", headline: "Staff Architect" },
      cvDrafts: [
        createResumeVersion({
          name: "Master CV",
          kind: "master",
          targetRole: "Staff Architect",
          contentMarkdown: "# Amina Ochieng\n**Staff Architect**",
        }),
      ],
      sourceDocuments: [
        {
          id: "doc-1",
          fileName: preserved.fileName,
          format: "pdf",
          importedAt: 5_000_000,
          charCount: 30,
          excerpt: "Senior Principal CV",
          storedFileId: preserved.storedFileId,
          byteSize: preserved.byteSize,
          sha256: preserved.sha256,
          binaryPreserved: true,
        },
      ],
    });
    saveCareerProfile(profileA);

    // 1. Build Complete Career Archive (.zip)
    const builtArchive = buildCompleteCareerArchive(getCareerProfile());
    assert.equal(builtArchive.bundledOriginalsCount, 1);
    assert.equal(builtArchive.missingOriginals.length, 0);

    // 2. Reject path traversal entry names cleanly
    assert.equal(isSafeArchiveEntryPath("../../etc/passwd"), false);
    assert.equal(isSafeArchiveEntryPath("originals/../evil.pdf"), false);
    assert.equal(isSafeArchiveEntryPath("originals/subdir/doc.pdf"), false);
    assert.equal(isSafeArchiveEntryPath(`originals/${preserved.storedFileId}`), true);

    // 3. Portable JSON inspection explicitly notes zero bundled binaries
    const savedProfileA = getCareerProfile();
    const jsonBytes = Buffer.from(JSON.stringify(savedProfileA, null, 2), "utf8");
    const jsonInsp = inspectAndStageCareerBackup({
      fileName: "backup.json",
      buffer: jsonBytes,
      currentCareer: { ...savedProfileA, updatedAt: savedProfileA.updatedAt + 100_000 },
    });
    assert.equal(jsonInsp.inspection.ok, true);
    assert.equal(jsonInsp.inspection.kind, "json");
    assert.equal(jsonInsp.inspection.profileSummary?.originalsMetadataCount, 1);
    assert.equal(jsonInsp.inspection.profileSummary?.originalsBundledCount, 0);
    assert.equal(jsonInsp.inspection.isOlderThanCurrent, true);
    assert.ok(jsonInsp.inspection.warnings.some((w) => w.includes("not bundled in .json")));

    // 4. Switch to clean Store B and restore Complete Archive with verified SHA-256 & original binary bytes
    setCareerStorePathForTests(careerPathB);
    setOriginalDocumentsDirForTests(origDirB);

    const newerCurrent = normalizeMasterProfile({
      ...createDefaultMasterProfile(),
      updatedAt: Date.now() + 999_999,
      identity: { ...createDefaultMasterProfile().identity, fullName: "Newer Local User" },
    });
    const archInsp = inspectAndStageCareerBackup({
      fileName: "eave-career-archive.zip",
      buffer: builtArchive.archiveBuffer,
      currentCareer: newerCurrent,
    });
    assert.equal(archInsp.inspection.ok, true);
    assert.equal(archInsp.inspection.kind, "archive");
    assert.equal(archInsp.inspection.profileSummary?.originalsBundledCount, 1);
    assert.equal(archInsp.inspection.profileSummary?.verifiedOriginalsCount, 1);
    assert.equal(archInsp.inspection.isOlderThanCurrent, true);

    const restored = commitStagedBackupRestore(archInsp.inspectionId!, (next) => saveCareerProfile(next));
    assert.equal(restored.identity.fullName, "Amina Ochieng");
    assert.equal(restored.sourceDocuments[0].binaryPreserved, true);
    const restoredPath = resolveSafeOriginalDocumentPath(restored.sourceDocuments[0].storedFileId!);
    assert.ok(restoredPath);
    assert.deepEqual(readFileSync(restoredPath!), pdfBytes);

    // 5. Tamper test: corrupt a compressed ZIP byte -> CRC-32 or SHA-256 verification blocks restore
    const tampered = Buffer.from(builtArchive.archiveBuffer);
    const mid = Math.floor(tampered.length / 2);
    tampered[mid] = tampered[mid] ^ 0xff;
    const tamperedInsp = inspectAndStageCareerBackup({
      fileName: "tampered.zip",
      buffer: tampered,
      currentCareer: createDefaultMasterProfile(),
    });
    assert.equal(tamperedInsp.inspection.ok, false);
    assert.equal(tamperedInsp.inspectionId, undefined);

    // 6. Incomplete archive lacking originals -> warns truthfully without falsely claiming binaryPreserved: true
    const partialEntryZip = (() => {
      const profBuf = Buffer.from(JSON.stringify(profileA, null, 2), "utf8");
      const manBuf = Buffer.from(
        JSON.stringify({
          format: "eave-career-archive",
          version: 1,
          exportedAt: Date.now(),
          profileSha256: "wrong", // will verify hash mismatch check too
          originals: [],
          missingOriginals: ["amina-original.pdf"],
        }),
        "utf8",
      );
      const makeZipEntry = (name: string, data: Buffer) => ({ name, data });
      // Build tiny zip storing bad profileSha256
      const parts: Array<{ name: string; data: Buffer; comp: Buffer }> = [
        makeZipEntry("manifest.json", manBuf),
        makeZipEntry("career-profile.json", profBuf),
      ].map((e) => ({ ...e, comp: deflateRawSync(e.data) }));
      const crcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[i] = c >>> 0;
      }
      const calcCrc = (b: Buffer) => {
        let c = 0xffffffff;
        for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const local: Buffer[] = [];
      const central: Buffer[] = [];
      let off = 0;
      for (const p of parts) {
        const nb = Buffer.from(p.name, "utf8");
        const crc = calcCrc(p.data);
        const lh = Buffer.alloc(30 + nb.length);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(8, 8);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(p.comp.length, 18);
        lh.writeUInt32LE(p.data.length, 22);
        lh.writeUInt16LE(nb.length, 26);
        nb.copy(lh, 30);
        local.push(lh, p.comp);
        const ch = Buffer.alloc(46 + nb.length);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(8, 10);
        ch.writeUInt32LE(crc, 16);
        ch.writeUInt32LE(p.comp.length, 20);
        ch.writeUInt32LE(p.data.length, 24);
        ch.writeUInt16LE(nb.length, 28);
        ch.writeUInt32LE(off, 42);
        nb.copy(ch, 46);
        central.push(ch);
        off += lh.length + p.comp.length;
      }
      const cd = Buffer.concat(central);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(parts.length, 8);
      eocd.writeUInt16LE(parts.length, 10);
      eocd.writeUInt32LE(cd.length, 12);
      eocd.writeUInt32LE(off, 16);
      return Buffer.concat([...local, cd, eocd]);
    })();
    const hashFailInsp = inspectAndStageCareerBackup({
      fileName: "hash-fail.zip",
      buffer: partialEntryZip,
      currentCareer: createDefaultMasterProfile(),
    });
    assert.equal(hashFailInsp.inspection.ok, false);
    assert.ok(hashFailInsp.inspection.hashMismatches.includes("career-profile.json"));

    // 7. Resetting Career clears profile and originals cleanly without leaving stale files
    const cleared = resetCareerProfile();
    assert.equal(cleared.identity.fullName, "");
    assert.equal(resolveSafeOriginalDocumentPath(preserved.storedFileId), null);
    writeFileSync(careerPathB, ""); // ensure temp clean before rmSync
  } finally {
    clearStagedArchiveBackupsForTests();
    setCareerStorePathForTests(null);
    setOriginalDocumentsDirForTests(null);
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
});
