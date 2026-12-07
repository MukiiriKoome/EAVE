import test from "node:test";
import assert from "node:assert/strict";
import {
  createCareerId,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  normalizeMasterProfile,
  type MasterProfile,
  type MasterSourceDocument,
} from "../src/shared/career";
import {
  applyCvDeletion,
  archiveCvDraftWithSelection,
  buildLiveInterviewSessionRecord,
  inspectCvDeletionImpact,
  replaceCvDraftContent,
  restoreCvDraftCleanly,
  selectFallbackCvAfterRemoval,
} from "../src/shared/careerLifecycle";
import {
  buildInterviewBackgroundSnapshot,
  createInterviewConfig,
  createInterviewSessionFromConfig,
  validateInterviewConfigReady,
} from "../src/shared/interview";
import {
  buildLiveInterviewPrefillOptions,
  createLiveInterviewSnapshot,
  LIVE_INTERVIEW_MIN_JD_CHARS,
  LIVE_INTERVIEW_MIN_ROLE_CHARS,
  validateLiveInterviewSetup,
} from "../src/shared/liveInterviewContext";

function makeProfileWithMasterAndTailored(): {
  career: MasterProfile;
  masterId: string;
  tailoredId: string;
} {
  const base = createDefaultMasterProfile(1_732_000_000_000);
  const prov = createMasterProvenance({
    sourceType: "user-entered",
    sourceLabel: "Manual entry",
    verification: "user-confirmed",
    includeInAiContext: true,
  });

  const master = createResumeVersion(
    {
      name: "Master CV",
      kind: "master",
      targetRole: "Staff Platform Engineer",
      status: "ready",
      contentMarkdown: [
        "# Ada Lovelace",
        "**Staff Platform Engineer**",
        "",
        "## Summary",
        "Designed resilient control planes and telemetry storage serving 99.99% SLA across three regions.",
        "",
        "## Experience",
        "### Staff Platform Engineer @ CloudCore (2022-Present)",
        "- Cut regional tail latency p99 from 420ms to 85ms through connection pooling and batching.",
      ].join("\n"),
    },
    1_732_000_001_000,
  );

  const tailored = createResumeVersion(
    {
      name: "Stripe Staff Backend CV",
      kind: "tailored",
      targetRole: "Staff Backend Engineer",
      company: "Stripe",
      sourceVersionId: master.id,
      sourceVersionUpdatedAt: master.updatedAt,
      status: "draft",
      contentMarkdown: [
        "# Ada Lovelace",
        "**Staff Backend Engineer**",
        "",
        "## Summary",
        "Payment ledger reliability lead focused on idempotent distributed transactions and zero-downtime migrations.",
        "",
        "## Experience",
        "### Staff Platform Engineer @ CloudCore (2022-Present)",
        "- Built idempotent settlement workers handling 40k tx/sec safely.",
      ].join("\n"),
    },
    1_732_000_002_000,
  );

  const masterDoc: MasterSourceDocument = {
    id: createCareerId("doc"),
    fileName: "ada-master-v1.pdf",
    format: "pdf",
    importedAt: 1_732_000_000_500,
    charCount: 380,
    excerpt: "Ada Lovelace Staff Platform Engineer...",
    sha256: "sha_v1",
    storedFileId: "orig_v1.pdf",
    binaryPreserved: true,
    extractionStatus: "ok",
  };

  const career = normalizeMasterProfile({
    ...base,
    identity: {
      fullName: "Ada Lovelace",
      headline: "Staff Platform Engineer",
      location: "London",
      links: [],
      targetCountry: "UK",
    },
    targetRoles: ["Staff Platform Engineer"],
    experience: [
      {
        id: createCareerId("exp"),
        role: "Staff Platform Engineer",
        company: "CloudCore",
        location: "London",
        startDate: "2022",
        endDate: "",
        current: true,
        summary: "Built distributed control planes.",
        responsibilities: [],
        bullets: [
          {
            id: createCareerId("bul"),
            text: "Cut p99 tail latency from 420ms to 85ms.",
            provenance: prov,
          },
        ],
        skillsUsed: ["Go", "PostgreSQL"],
        provenance: prov,
      },
    ],
    skills: [
      {
        id: createCareerId("skl"),
        name: "Go",
        category: "Confirmed",
        proficiency: "core",
        evidence: "6 years production",
        provenance: prov,
      },
    ],
    sourceDocuments: [masterDoc],
    cvDrafts: [master, tailored],
  });

  return { career, masterId: master.id, tailoredId: tailored.id };
}

test("CV Management: Master CV deletion removes Master CV even when Career Memory is rich, updates configs/lineage & preserves tailored CVs", () => {
  const { career, masterId, tailoredId } = makeProfileWithMasterAndTailored();

  const masterConfig = createInterviewConfig({
    title: "Master Interview Config",
    roleTitle: "Staff Platform Engineer",
    jobDescription: "Operate multi-region Kubernetes clusters and SLO automation pipelines.",
    focusAreas: ["Reliability"],
    selectedCvVersionId: masterId,
    selectedCvName: "Master CV",
  });
  const literalMasterConfig = createInterviewConfig({
    title: "Legacy Master Config",
    roleTitle: "Principal Engineer",
    jobDescription: "Lead high-scale storage teams across global edge deployments.",
    focusAreas: ["Architecture"],
    selectedCvVersionId: "master",
    selectedCvName: "Master CV",
  });

  const practiceSession = createInterviewSessionFromConfig({
    config: masterConfig,
    career,
    conversationId: "conv-hist-master",
    externalAiConsented: true,
    now: 1_732_000_010_000,
  });
  practiceSession.status = "completed";

  const snapshot = createLiveInterviewSnapshot(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: masterId,
      roleTitle: "Staff Platform Engineer",
      jobDescription: "Operate multi-region Kubernetes clusters and SLO automation pipelines.",
      company: "CloudCore",
      interviewerName: "",
      assessmentAreas: ["Reliability"],
      instructions: "",
      prepPackId: "",
    },
    career,
    { externalAiConsented: true, now: 1_732_000_020_000 },
  );
  const liveSession = buildLiveInterviewSessionRecord(snapshot, {
    status: "completed",
    retentionMode: "recap-and-summary",
    selectedCvKind: "master",
    selectedCvUpdatedAt: career.cvDrafts[0].updatedAt,
    now: 1_732_000_030_000,
  });

  const populated = normalizeMasterProfile({
    ...career,
    interviewConfigs: [masterConfig, literalMasterConfig],
    interviewSessions: [practiceSession],
    liveInterviewSessions: [liveSession],
  });

  const impact = inspectCvDeletionImpact(populated, { kind: "cv-draft", draftId: masterId });
  assert.equal(impact.isMasterCv, true);
  assert.equal(impact.canDeleteSafely, true);
  assert.equal(impact.linkedConfigIds.length, 2);
  assert.equal(impact.linkedPracticeSessionIds.length, 1);
  assert.equal(impact.linkedLiveSessionIds.length, 1);

  const afterMasterDelete = applyCvDeletion(populated, masterId, {
    purgeHistoricalCvSnapshots: true,
    now: 1_732_000_040_000,
  });

  // Master CV is completely gone; Career Memory & Tailored CV & original doc stay intact
  assert.equal(afterMasterDelete.cvDrafts.some((d) => d.kind === "master"), false);
  const survivingTailored = afterMasterDelete.cvDrafts.find((d) => d.id === tailoredId);
  assert.ok(survivingTailored);
  assert.equal(survivingTailored.sourceVersionId, undefined);
  assert.equal(afterMasterDelete.experience.length, 1);
  assert.equal(afterMasterDelete.skills.length, 1);
  assert.equal(afterMasterDelete.sourceDocuments.length, 1);

  // Linked configs (both exact draftId and literal "master") cleared safely
  for (const cfg of afterMasterDelete.interviewConfigs) {
    assert.equal(cfg.selectedCvVersionId, "");
    assert.ok(cfg.selectedCvName.includes("(Deleted)"));
  }

  // Historical Practice & Live sessions marked deleted & snapshots purged
  assert.ok(afterMasterDelete.interviewSessions[0].sourceCvDeletedAt);
  assert.equal(afterMasterDelete.interviewSessions[0].selectedCvSnapshot, "");
  assert.ok(afterMasterDelete.liveInterviewSessions[0].sourceCvDeletedAt);
  assert.equal(afterMasterDelete.liveInterviewSessions[0].cvSnapshotExcerpt, undefined);

  // Fallback selection chooses surviving tailored CV, and when tailored is also deleted returns "empty"
  assert.deepEqual(selectFallbackCvAfterRemoval(afterMasterDelete, masterId), {
    kind: "tailored",
    versionId: tailoredId,
  });
  const afterAllDeleted = applyCvDeletion(afterMasterDelete, tailoredId, {
    purgeHistoricalCvSnapshots: false,
    now: 1_732_000_050_000,
  });
  assert.equal(afterAllDeleted.cvDrafts.length, 0);
  assert.deepEqual(selectFallbackCvAfterRemoval(afterAllDeleted, tailoredId), { kind: "empty" });

  // Live Interview prefill & Practice validation MUST NOT fabricate Master CV after deletion
  const emptyPrefill = buildLiveInterviewPrefillOptions(afterAllDeleted);
  assert.equal(emptyPrefill.cvOptions.length, 0);
  assert.equal(emptyPrefill.hasVerifiedCareerMemory, true);
  assert.equal(emptyPrefill.initialDraft.cvSourceKind, "cv-draft");
  assert.equal(emptyPrefill.initialDraft.cvVersionId, "");

  assert.equal(
    validateInterviewConfigReady(
      createInterviewConfig({
        roleTitle: "Staff Platform Engineer",
        jobDescription: "Operate multi-region Kubernetes clusters safely.",
        focusAreas: ["Reliability"],
        selectedCvVersionId: "master",
      }),
      afterAllDeleted,
    ).valid,
    false,
  );
  assert.equal(
    validateInterviewConfigReady(
      createInterviewConfig({
        roleTitle: "Staff Platform Engineer",
        jobDescription: "Operate multi-region Kubernetes clusters safely.",
        focusAreas: ["Reliability"],
        selectedCvVersionId: tailoredId,
      }),
      afterAllDeleted,
    ).valid,
    false,
  );
  const unavailableBg = buildInterviewBackgroundSnapshot(afterMasterDelete, masterId);
  assert.equal(unavailableBg.selectedCvName, "Unavailable CV");
  assert.equal(unavailableBg.selectedCvSnapshot, "");
});

test("CV Management: Master CV archive & restore prevent duplicate active Master CVs", () => {
  const { career, masterId, tailoredId } = makeProfileWithMasterAndTailored();

  const archivedProfile = archiveCvDraftWithSelection(career, masterId, 1_732_000_100_000);
  assert.equal(
    archivedProfile.cvDrafts.find((d) => d.id === masterId)?.status,
    "archived",
  );
  assert.deepEqual(selectFallbackCvAfterRemoval(archivedProfile, masterId), {
    kind: "tailored",
    versionId: tailoredId,
  });

  // Add a replacement active Master CV, then restore the older archived Master CV -> older active is auto-archived
  const newMaster = createResumeVersion(
    {
      name: "Master CV v2",
      kind: "master",
      targetRole: "Principal Engineer",
      status: "ready",
      contentMarkdown: "# Ada Lovelace\n## Experience\nLed 8-region platform reliability initiatives at scale.",
    },
    1_732_000_110_000,
  );
  const withNewMaster = normalizeMasterProfile({
    ...archivedProfile,
    cvDrafts: [newMaster, ...archivedProfile.cvDrafts],
  });
  const { career: restoredProfile, restored } = restoreCvDraftCleanly(
    withNewMaster,
    masterId,
    1_732_000_120_000,
  );
  assert.ok(restored);
  assert.equal(restored.id, masterId);
  assert.equal(restored.status, "ready");
  assert.equal(
    restoredProfile.cvDrafts.filter((d) => d.kind === "master" && d.status !== "archived").length,
    1,
  );
  assert.equal(
    restoredProfile.cvDrafts.find((d) => d.id === newMaster.id)?.status,
    "archived",
  );
});

test("CV Management: replaceCvDraftContent updates in place with full history, guards empty extraction & keeps originals/tailored CVs safe", () => {
  const { career, masterId, tailoredId } = makeProfileWithMasterAndTailored();
  const originalMasterMd = career.cvDrafts.find((d) => d.id === masterId)!.contentMarkdown;
  const originalTailoredMd = career.cvDrafts.find((d) => d.id === tailoredId)!.contentMarkdown;

  // Reject empty or too-short replacement without mutating target
  const emptyReject = replaceCvDraftContent(career, masterId, {
    contentMarkdown: "   \n  short text  ",
  });
  assert.equal(emptyReject.ok, false);
  assert.equal(
    career.cvDrafts.find((d) => d.id === masterId)?.contentMarkdown,
    originalMasterMd,
  );

  // Valid replacement of Master CV preserves ID/kind, adds version history & preserves new original alongside old
  const docV2: MasterSourceDocument = {
    id: createCareerId("doc"),
    fileName: "ada-master-v2.pdf",
    format: "pdf",
    importedAt: 1_732_000_200_000,
    charCount: 510,
    excerpt: "Ada Lovelace Principal Engineer...",
    sha256: "sha_v2",
    storedFileId: "orig_v2.pdf",
    binaryPreserved: true,
    extractionStatus: "ok",
  };
  const newMasterMd = [
    "# Ada Lovelace",
    "**Principal Distributed Systems Engineer**",
    "",
    "## Summary",
    "Architected active-active global consensus planes and cut recovery RTO under 15 seconds.",
  ].join("\n");

  const replacedMaster = replaceCvDraftContent(career, masterId, {
    contentMarkdown: newMasterMd,
    sourceDocument: docV2,
    reviewStatus: "unreviewed",
    now: 1_732_000_200_000,
  });
  assert.equal(replacedMaster.ok, true);
  if (!replacedMaster.ok) return;

  assert.equal(replacedMaster.updated.id, masterId);
  assert.equal(replacedMaster.updated.kind, "master");
  assert.equal(replacedMaster.updated.contentMarkdown, newMasterMd);
  assert.equal(replacedMaster.updated.sourceDocumentId, docV2.id);
  assert.equal(replacedMaster.updated.reviewStatus, "unreviewed");
  assert.ok(
    replacedMaster.updated.changeHistory.some((h) => h.contentMarkdown === originalMasterMd),
    "Previous Master CV copy must stay in changeHistory",
  );
  assert.ok(
    replacedMaster.updated.changeHistory.some((h) => h.contentMarkdown === newMasterMd),
    "New Master CV copy must also be recorded in changeHistory",
  );
  assert.equal(replacedMaster.career.sourceDocuments.length, 2);
  assert.equal(
    replacedMaster.career.cvDrafts.find((d) => d.id === tailoredId)?.contentMarkdown,
    originalTailoredMd,
    "Replacing Master CV must never overwrite independent tailored CVs",
  );

  // Replace tailored CV in place: leaves Master CV untouched
  const newTailoredMd = [
    "# Ada Lovelace",
    "**Staff Payments Architect**",
    "",
    "## Summary",
    "Built high-throughput settlement ledgers with double-entry invariants and sub-second reconciliation.",
  ].join("\n");
  const replacedTailored = replaceCvDraftContent(replacedMaster.career, tailoredId, {
    contentMarkdown: newTailoredMd,
    reviewStatus: "reviewed",
    now: 1_732_000_250_000,
  });
  assert.equal(replacedTailored.ok, true);
  if (!replacedTailored.ok) return;
  assert.equal(
    replacedTailored.career.cvDrafts.find((d) => d.id === masterId)?.contentMarkdown,
    newMasterMd,
  );
  assert.equal(replacedTailored.updated.contentMarkdown, newTailoredMd);
});

test("Guided Live Interview Setup: validates exported role and JD length thresholds cleanly", () => {
  const { career, masterId } = makeProfileWithMasterAndTailored();
  const shortJd = "x".repeat(LIVE_INTERVIEW_MIN_JD_CHARS - 1);
  const validJd = "x".repeat(LIVE_INTERVIEW_MIN_JD_CHARS);
  const shortRole = "A".repeat(LIVE_INTERVIEW_MIN_ROLE_CHARS - 1);

  const invalidRoleRes = validateLiveInterviewSetup(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: masterId,
      roleTitle: shortRole,
      jobDescription: validJd,
      company: "",
      interviewerName: "",
      assessmentAreas: [],
      instructions: "",
      prepPackId: "",
    },
    career,
  );
  assert.equal(invalidRoleRes.ready, false);

  const invalidJdRes = validateLiveInterviewSetup(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: masterId,
      roleTitle: "Staff Engineer",
      jobDescription: shortJd,
      company: "",
      interviewerName: "",
      assessmentAreas: [],
      instructions: "",
      prepPackId: "",
    },
    career,
  );
  assert.equal(invalidJdRes.ready, false);

  const validRes = validateLiveInterviewSetup(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: masterId,
      roleTitle: "Staff Engineer",
      jobDescription: validJd,
      company: "",
      interviewerName: "",
      assessmentAreas: [],
      instructions: "",
      prepPackId: "",
    },
    career,
  );
  assert.equal(validRes.ready, true);
});
