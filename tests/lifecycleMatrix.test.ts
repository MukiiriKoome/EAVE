import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  archiveResumeVersion,
  createDefaultMasterProfile,
  createEmptyCareerProfile,
  createMasterProvenance,
  createResumeVersion,
  exportCareerProfileJson,
  isMasterProfile,
  normalizeMasterProfile,
  restoreResumeVersion,
  type LiveInterviewSessionRecord,
  type MasterCVDraft,
  type MasterProfile,
} from "../src/shared/career";
import {
  applyCvDeletion,
  buildLiveInterviewSessionRecord,
  buildStartupRecoveryItems,
  clearCareerMemoryOnly,
  clearInterviewHistory,
  duplicateCvDraft,
  inspectCvDeletionImpact,
  recoverInterruptedCareerSessions,
  renameCvDraft,
  resolveDefaultCvSelection,
  resolveSessionCvLineageStatus,
} from "../src/shared/careerLifecycle";
import {
  buildContinueDraftFromLiveSession,
  buildLiveInterviewPrefillOptions,
  createLiveInterviewSnapshot,
  validateLiveInterviewSetup,
} from "../src/shared/liveInterviewContext";
import { createInterviewConfig, createInterviewSessionFromConfig } from "../src/shared/interview";
import {
  validateCareerProfileSavePayload,
  validateLiveInterviewSessionRecordPayload,
  validateSessionRecordIdPayload,
} from "../src/shared/ipcValidation";
import {
  buildCompleteCareerArchive,
  commitStagedBackupRestore,
  inspectAndStageCareerBackup,
} from "../src/main/documents/careerArchive";
import {
  commitOriginalDocument,
  setOriginalDocumentsDirForTests,
} from "../src/main/documents/originalDocuments";
import {
  deleteLiveInterviewSessionInStore,
  deletePracticeSessionInStore,
  getCareerProfile,
  recoverActiveSessionsInStore,
  resetCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
  upsertLiveInterviewSessionInStore,
} from "../src/main/careerStore";

const SAMPLE_CV_MD = [
  "# Jordan Kim",
  "**Staff Backend & Payments Engineer**",
  "",
  "## Summary",
  "Distributed systems engineer with 8 years building ledger and real-time event pipelines.",
  "",
  "## Technical Skills",
  "Go, TypeScript, PostgreSQL, Kafka, Redis, Kubernetes, OpenTelemetry",
  "",
  "## Experience",
  "### Staff Infrastructure Engineer — LedgerCore (2021–Present)",
  "- Scaled settlement ledger across 16 shards serving 99.995% availability under 12k RPS.",
  "- Eliminated duplicate payout races with monotonic fencing tokens and idempotency keys.",
  "",
  "## Education",
  "BSc Computer Science — University of Nairobi",
].join("\n");

function makeTwoCvProfile(now = 1_731_000_000_000): {
  career: MasterProfile;
  master: MasterCVDraft;
  tailored: MasterCVDraft;
} {
  const master: MasterCVDraft = {
    ...createResumeVersion(
      {
        name: "Master Engineering CV",
        kind: "master",
        targetRole: "Staff Backend Engineer",
        status: "ready",
        reviewStatus: "reviewed",
        sourceDocumentId: "doc_1",
        sourceDocumentName: "jordan-cv.pdf",
        contentMarkdown: SAMPLE_CV_MD,
      },
      now,
    ),
  };
  const tailored: MasterCVDraft = {
    ...createResumeVersion(
      {
        name: "Paystack Architecture CV",
        kind: "tailored",
        targetRole: "Principal Infrastructure Engineer",
        company: "Paystack",
        sourceVersionId: master.id,
        sourceVersionUpdatedAt: master.updatedAt,
        jobDescription:
          "Lead multi-region settlement ledgers, PostgreSQL sharding, idempotent event processing, and high-reliability platform operations.",
        status: "ready",
        reviewStatus: "reviewed",
        contentMarkdown: `${SAMPLE_CV_MD}\n- Designed cross-region reconciliation pipelines for mobile money rails.`,
      },
      now + 1_000,
    ),
  };

  const base = createDefaultMasterProfile(now + 2_000);
  const career = normalizeMasterProfile({
    ...base,
    identity: {
      fullName: "Jordan Kim",
      headline: "Staff Backend & Payments Engineer",
      location: "Nairobi",
      targetCountry: "Kenya",
      targetRegions: ["EMEA"],
      workPreferences: "Remote",
      links: [],
    },
    experience: [
      {
        id: "exp_1",
        role: "Staff Infrastructure Engineer",
        company: "LedgerCore",
        location: "Nairobi",
        startDate: "2021",
        endDate: "",
        current: true,
        summary: "Scaled double-entry settlement ledger across 16 shards.",
        responsibilities: [],
        bullets: [
          {
            id: "b_verified",
            text: "99.995% availability under 12k RPS.",
            provenance: createMasterProvenance(
              { sourceType: "cv-import", sourceLabel: "CV", verification: "user-confirmed" },
              now,
            ),
          },
        ],
        skillsUsed: ["Go", "PostgreSQL"],
        provenance: createMasterProvenance(
          { sourceType: "cv-import", sourceLabel: "CV", verification: "user-confirmed" },
          now,
        ),
      },
    ],
    skills: [
      {
        id: "sk_pg",
        name: "PostgreSQL",
        category: "Data",
        proficiency: "core",
        evidence: "16-shard settlement ledger",
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Manual", verification: "user-confirmed" },
          now,
        ),
      },
    ],
    cvDrafts: [tailored, master],
  });

  return { career, master, tailored };
}

test("Lifecycle Matrix (Phases 2-3): First-time user honesty, unreviewed import status, multi-CV explicit choice & duplicate/rename lineage", () => {
  const empty = createDefaultMasterProfile(1_731_000_000_000);
  const emptyPrefill = buildLiveInterviewPrefillOptions(empty);
  assert.equal(emptyPrefill.cvOptions.length, 0);
  assert.equal(emptyPrefill.hasVerifiedCareerMemory, false);
  assert.equal(emptyPrefill.requiresExplicitCvChoice, false);
  assert.deepEqual(buildStartupRecoveryItems(empty, null), []);

  const emptyValidation = validateLiveInterviewSetup(
    {
      ...emptyPrefill.initialDraft,
      roleTitle: "Backend Engineer",
      jobDescription: "Build distributed APIs, Postgres databases, and reliable workers.",
    },
    empty,
  );
  assert.equal(emptyValidation.ready, false);
  assert.ok(emptyValidation.blockingReasons[0]?.includes("Select or import a CV"));

  // Multi-CV without linked interview config must NOT blindly guess a CV
  const { career, master, tailored } = makeTwoCvProfile();
  const multiPrefill = buildLiveInterviewPrefillOptions(career);
  assert.equal(multiPrefill.requiresExplicitCvChoice, true);
  assert.equal(multiPrefill.initialDraft.cvVersionId, "");
  assert.equal(multiPrefill.cvOptions[0]?.versionCount, 1);

  const explicit = resolveDefaultCvSelection(multiPrefill.cvOptions, master.id);
  assert.equal(explicit.selectedId, master.id);
  assert.equal(explicit.requiresExplicitChoice, false);

  // Duplicate & rename preserve lineage without mutating source
  const dupRes = duplicateCvDraft(career, master.id, {
    name: "Master Engineering CV (Fintech Copy)",
    now: 1_731_000_005_000,
  });
  assert.equal(dupRes.created.sourceVersionId, master.id);
  assert.equal(dupRes.created.kind, "tailored");
  assert.equal(dupRes.career.cvDrafts.length, 3);

  const renamed = renameCvDraft(dupRes.career, dupRes.created.id, "Renamed Fintech CV", 1_731_000_006_000);
  assert.equal(
    renamed.cvDrafts.find((d) => d.id === dupRes.created.id)?.name,
    "Renamed Fintech CV",
  );
  assert.equal(renamed.cvDrafts.find((d) => d.id === master.id)?.name, "Master Engineering CV");

  // Archive & restore keep history intact
  const archivedTailored = archiveResumeVersion(tailored);
  assert.equal(archivedTailored.status, "archived");
  const restoredTailored = restoreResumeVersion(archivedTailored);
  assert.equal(restoredTailored.status, "draft");

  // Unreviewed import badge survives normalization cleanly
  const unreviewed = createResumeVersion({
    name: "Newly Extracted CV",
    kind: "master",
    targetRole: "Engineer",
    reviewStatus: "unreviewed",
    sourceDocumentId: "doc_raw_1",
    sourceDocumentName: "raw.pdf",
    contentMarkdown: SAMPLE_CV_MD,
  });
  const roundTripped = normalizeMasterProfile({ ...career, cvDrafts: [unreviewed] });
  assert.equal(roundTripped.cvDrafts[0]?.reviewStatus, "unreviewed");
  assert.equal(roundTripped.cvDrafts[0]?.sourceDocumentId, "doc_raw_1");
});

test("Lifecycle Matrix (Phases 4-5 + Close/Crash Recovery): Practice & Live Interview persistence, interruption & multi-session startup banner", () => {
  const { career, master, tailored } = makeTwoCvProfile();
  const cfg = createInterviewConfig(
    {
      title: "Paystack Lead Panel",
      company: "Paystack",
      roleTitle: "Principal Infrastructure Engineer",
      jobDescription:
        "Design resilient multi-region settlement ledgers, PostgreSQL sharding, and idempotent event pipelines.",
      focusAreas: ["Idempotency", "Sharding"],
      selectedCvVersionId: tailored.id,
      selectedCvName: tailored.name,
    },
    1_731_000_003_000,
  );
  const activePractice = {
    ...createInterviewSessionFromConfig({
      config: cfg,
      career,
      conversationId: "conv_1",
      externalAiConsented: true,
      now: 1_731_000_004_000,
    }),
    id: "prac_active_1",
    status: "active" as const,
  };

  const snapshot = createLiveInterviewSnapshot(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: master.id,
      roleTitle: "Staff Backend Engineer",
      jobDescription:
        "Design high-throughput settlement systems with strict idempotency and observability guarantees.",
      company: "Flutterwave",
      interviewerName: "VP Platform",
      assessmentAreas: ["Reliability"],
      instructions: "",
      prepPackId: "",
    },
    career,
    { now: 1_731_000_005_000, externalAiConsented: true },
  );

  const activeLive: LiveInterviewSessionRecord = buildLiveInterviewSessionRecord(snapshot, {
    id: "live_active_1",
    status: "active",
    retentionMode: "recap-and-summary",
    selectedCvKind: "master",
    selectedCvUpdatedAt: master.updatedAt,
    questionCount: 2,
    answerCount: 2,
    savedRecap: {
      objective: "Staff Backend Engineer @ Flutterwave",
      keyQuestions: ["How do you handle duplicate webhooks?"],
      suggestedTalkingPoints: ["Deterministic idempotency keys + fencing tokens"],
      followUpNotes: "Strong systems follow-up expected",
      rollingSummary: "Covered double-entry ledger & idempotency.",
      savedAt: 1_731_000_006_000,
    },
    now: 1_731_000_006_000,
  });

  // Never contains audio blobs
  assert.equal("audio" in activeLive, false);
  const validatedLive = validateLiveInterviewSessionRecordPayload(activeLive);
  assert.equal(validatedLive.retentionMode, "recap-and-summary");
  assert.equal(validatedLive.savedTranscript, undefined);
  assert.ok(validateSessionRecordIdPayload(validatedLive.id));

  const populated = normalizeMasterProfile({
    ...career,
    interviewConfigs: [cfg],
    interviewSessions: [activePractice],
    liveInterviewSessions: [activeLive],
  });

  // Crash/quit recovery transitions BOTH active Practice and active Live sessions atomically & idempotently
  const rec1 = recoverInterruptedCareerSessions(populated, 1_731_000_010_000);
  assert.equal(rec1.changed, true);
  assert.deepEqual(rec1.recoveredPracticeIds, ["prac_active_1"]);
  assert.deepEqual(rec1.recoveredLiveIds, ["live_active_1"]);

  const rec2 = recoverInterruptedCareerSessions(rec1.career, 1_731_000_011_000);
  assert.equal(rec2.changed, false);

  // Startup recovery banner disambiguates Live + Practice + unsaved CV Studio draft
  const recoveryItems = buildStartupRecoveryItems(rec1.career, {
    draftId: master.id,
    draftName: master.name,
    contentMarkdown: `${SAMPLE_CV_MD}\n- Unsaved bullet before close`,
    baseUpdatedAt: master.updatedAt,
    savedAt: master.updatedAt + 5_000,
  });
  assert.equal(recoveryItems.length, 3);
  assert.ok(recoveryItems.some((i) => i.kind === "interrupted-live"));
  assert.ok(recoveryItems.some((i) => i.kind === "interrupted-practice"));
  assert.ok(recoveryItems.some((i) => i.kind === "unsaved-cv-draft"));

  // Updating Master CV later shows honest "updated" lineage without mutating historical snapshots
  assert.ok(isMasterProfile(rec1.career));
  const editedCareer = normalizeMasterProfile({
    ...rec1.career,
    cvDrafts: rec1.career.cvDrafts.map((d) =>
      d.id === master.id ? { ...d, updatedAt: master.updatedAt + 20_000, contentMarkdown: "# Edited Master" } : d,
    ),
  });
  const liveLineage = resolveSessionCvLineageStatus(editedCareer, {
    cvSourceKind: "cv-draft",
    cvVersionId: master.id,
    cvName: master.name,
    cvUpdatedAt: master.updatedAt,
  });
  assert.equal(liveLineage.status, "updated");
  const contUpdated = buildContinueDraftFromLiveSession(activeLive, editedCareer);
  assert.equal(contUpdated.cvStillAvailable, true);
  assert.ok(contUpdated.notice?.includes("edited after your earlier live segment started"));
});

test("Lifecycle Matrix (Phase 6): Safe CV deletion impact, active lock guard & snapshot purge vs retain", () => {
  const { career, tailored } = makeTwoCvProfile();
  const cfg = createInterviewConfig(
    {
      title: "Paystack Config",
      company: "Paystack",
      roleTitle: "Principal Engineer",
      jobDescription:
        "Design resilient multi-region settlement ledgers, PostgreSQL sharding, and idempotent event pipelines.",
      focusAreas: ["Reliability"],
      selectedCvVersionId: tailored.id,
      selectedCvName: tailored.name,
    },
    1_731_000_003_000,
  );
  const completedPractice = {
    ...createInterviewSessionFromConfig({
      config: cfg,
      career,
      conversationId: "conv_done",
      externalAiConsented: true,
      now: 1_731_000_004_000,
    }),
    id: "prac_done_1",
    status: "completed" as const,
  };

  const snapshot = createLiveInterviewSnapshot(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: tailored.id,
      roleTitle: "Principal Engineer",
      jobDescription:
        "Design resilient multi-region settlement ledgers, PostgreSQL sharding, and idempotent event pipelines.",
      company: "Paystack",
      interviewerName: "",
      assessmentAreas: ["Reliability"],
      instructions: "",
      prepPackId: "",
    },
    career,
  );
  const completedLive = buildLiveInterviewSessionRecord(snapshot, {
    id: "live_done_1",
    status: "completed",
    retentionMode: "recap-and-summary",
    selectedCvKind: "tailored",
    selectedCvUpdatedAt: tailored.updatedAt,
  });

  const withHistory = normalizeMasterProfile({
    ...career,
    interviewConfigs: [cfg],
    interviewSessions: [completedPractice],
    liveInterviewSessions: [completedLive],
  });

  // 1) Locked in active Live Interview must block deletion safely
  const blockedImpact = inspectCvDeletionImpact(
    withHistory,
    { kind: "cv-draft", draftId: tailored.id },
    { cvVersionId: tailored.id, roleTitle: "Principal Engineer" },
  );
  assert.equal(blockedImpact.canDeleteSafely, false);
  assert.equal(blockedImpact.isLockedInRunningLiveSession, true);

  // 2) Delete WITH snapshot purge: removes CV, clears config dangling ID, keeps sessions, purges CV text
  const afterPurge = applyCvDeletion(withHistory, tailored.id, {
    purgeHistoricalCvSnapshots: true,
    now: 1_731_000_020_000,
  });
  assert.equal(afterPurge.cvDrafts.some((d) => d.id === tailored.id), false);
  assert.equal(afterPurge.interviewConfigs?.[0]?.selectedCvVersionId, "");
  assert.ok(afterPurge.interviewConfigs?.[0]?.selectedCvName.includes("(Deleted)"));
  assert.equal(afterPurge.interviewSessions?.length, 1);
  assert.equal(afterPurge.interviewSessions?.[0]?.selectedCvSnapshot, "");
  assert.ok(afterPurge.interviewSessions?.[0]?.sourceCvDeletedAt);
  assert.ok(afterPurge.interviewSessions?.[0]?.cvSnapshotPurgedAt);
  assert.equal(afterPurge.liveInterviewSessions?.length, 1);
  assert.equal(afterPurge.liveInterviewSessions?.[0]?.cvSnapshotExcerpt, undefined);
  assert.ok(afterPurge.liveInterviewSessions?.[0]?.cvSnapshotPurgedAt);

  const deletedLineage = resolveSessionCvLineageStatus(afterPurge, {
    cvVersionId: tailored.id,
    cvName: tailored.name,
    sourceCvDeletedAt: afterPurge.interviewSessions?.[0]?.sourceCvDeletedAt,
    cvSnapshotPurgedAt: afterPurge.interviewSessions?.[0]?.cvSnapshotPurgedAt,
  });
  assert.equal(deletedLineage.status, "deleted");

  // 3) Delete WITHOUT purge: keeps historical snapshot readable while marking deleted
  const afterRetain = applyCvDeletion(withHistory, tailored.id, {
    purgeHistoricalCvSnapshots: false,
    now: 1_731_000_020_000,
  });
  assert.ok(afterRetain.interviewSessions?.[0]?.selectedCvSnapshot.includes("Jordan Kim"));
  assert.equal(afterRetain.interviewSessions?.[0]?.cvSnapshotPurgedAt, undefined);
  assert.ok(afterRetain.liveInterviewSessions?.[0]?.cvSnapshotExcerpt?.includes("Jordan Kim"));
});

test("Lifecycle Matrix (Phase 7 + Store IPC): Complete Archive round-trip, conflict detection, v1 restore, scoped resets & store lifecycle", () => {
  const dir = mkdtempSync(join(tmpdir(), "keet-lifecycle-matrix-"));
  const origDir = join(dir, "originals");
  const storePath = join(dir, "career-profile.json");
  setCareerStorePathForTests(storePath);
  setOriginalDocumentsDirForTests(origDir);

  try {
    const preserved = commitOriginalDocument({
      fileName: "jordan-master.txt",
      format: "txt",
      data: Buffer.from(SAMPLE_CV_MD, "utf-8"),
    });
    const { career, master, tailored } = makeTwoCvProfile();
    const cfg = createInterviewConfig(
      {
        title: "Round 1 Config",
        company: "Acme",
        roleTitle: "Staff Engineer",
        jobDescription:
          "Build distributed databases and settlement ledgers across multi-region systems.",
        focusAreas: ["Architecture"],
        selectedCvVersionId: master.id,
        selectedCvName: master.name,
      },
      1_731_000_001_000,
    );
    const snap = createLiveInterviewSnapshot(
      {
        cvSourceKind: "cv-draft",
        cvVersionId: master.id,
        roleTitle: "Staff Engineer",
        jobDescription:
          "Build distributed databases and settlement ledgers across multi-region systems.",
        company: "Acme",
        interviewerName: "",
        assessmentAreas: ["Architecture"],
        instructions: "",
        prepPackId: "",
      },
      career,
    );
    const liveRec = buildLiveInterviewSessionRecord(snap, {
      id: "live_store_1",
      status: "active",
      retentionMode: "full-transcript",
      selectedCvKind: "master",
      selectedCvUpdatedAt: master.updatedAt,
      savedRecap: {
        objective: "Staff Engineer @ Acme",
        keyQuestions: ["Walk me through your sharding architecture."],
        suggestedTalkingPoints: ["Fencing tokens"],
        followUpNotes: "Strong match",
        rollingSummary: "Discussed Postgres sharding.",
        savedAt: 1_731_000_005_000,
      },
      savedTranscript: [
        { id: "t1", speaker: "them", text: "Walk me through sharding?", createdAt: 1_731_000_004_000 },
      ],
    });

    const fullProfile = normalizeMasterProfile({
      ...career,
      sourceDocuments: [
        {
          id: "doc_1",
          fileName: "jordan-master.txt",
          format: "txt",
          importedAt: 1_731_000_000_000,
          charCount: SAMPLE_CV_MD.length,
          excerpt: SAMPLE_CV_MD,
          storedFileId: preserved.storedFileId,
          byteSize: preserved.byteSize,
          sha256: preserved.sha256,
          binaryPreserved: true,
          extractionStatus: "ok",
        },
      ],
      interviewConfigs: [cfg],
      liveInterviewSessions: [liveRec],
    });

    // Save via strict IPC validator & store
    const validated = validateCareerProfileSavePayload(fullProfile);
    saveCareerProfile(validated);

    // Recover active session in store on quit/startup
    const rec = recoverActiveSessionsInStore(1_731_000_050_000);
    assert.equal(rec.changed, true);
    assert.deepEqual(rec.recoveredLiveIds, ["live_store_1"]);
    const loaded = getCareerProfile();
    assert.ok(isMasterProfile(loaded));
    assert.equal(loaded.liveInterviewSessions?.[0]?.status, "interrupted");

    // Complete Archive export + conflict inspection + restore
    const built = buildCompleteCareerArchive(loaded);
    assert.equal(built.bundledOriginalsCount, 1);
    const inspected = inspectAndStageCareerBackup({
      fileName: "eave-career-archive.zip",
      buffer: built.archiveBuffer,
      currentCareer: loaded,
    });
    assert.equal(inspected.inspection.ok, true);
    assert.equal(inspected.inspection.profileSummary?.liveSessionCount, 1);
    assert.equal(inspected.inspection.profileSummary?.liveRecapCount, 1);
    assert.ok((inspected.inspection.conflictingCvIds?.length ?? 0) >= 2);
    assert.ok((inspected.inspection.conflictingSessionIds?.length ?? 0) >= 1);

    // Scoped clears: Clear Live Interview history keeps Practice/CV/Memory; Clear Career Memory keeps CVs & history
    const liveCleared = clearInterviewHistory(loaded, "live");
    assert.equal(liveCleared.liveInterviewSessions?.length ?? 0, 0);
    assert.equal(liveCleared.cvDrafts.length, 2);

    const memCleared = clearCareerMemoryOnly(loaded);
    assert.equal(memCleared.experience.length, 0);
    assert.equal(memCleared.skills.length, 0);
    assert.equal(memCleared.cvDrafts.length, 2);
    assert.equal(memCleared.liveInterviewSessions?.length, 1);

    // Upsert & delete in store + Portable JSON restore + v1 restore
    resetCareerProfile();
    upsertLiveInterviewSessionInStore(liveRec);
    assert.equal((getCareerProfile() as MasterProfile).liveInterviewSessions?.length, 1);
    deleteLiveInterviewSessionInStore(liveRec.id);
    assert.equal((getCareerProfile() as MasterProfile).liveInterviewSessions?.length ?? 0, 0);
    deletePracticeSessionInStore("nonexistent");

    // Portable JSON inspection flags missing binary honestly
    const jsonText = exportCareerProfileJson(fullProfile);
    const jsonInspect = inspectAndStageCareerBackup({
      fileName: "backup.json",
      buffer: Buffer.from(jsonText, "utf-8"),
      currentCareer: createDefaultMasterProfile(),
    });
    assert.equal(jsonInspect.inspection.ok, true);
    assert.equal(jsonInspect.inspection.missingOriginals.length, 1);

    // Older v1 schema restore into v2 MasterProfile
    const v1Profile = createEmptyCareerProfile();
    v1Profile.identity.fullName = "Legacy V1 Candidate";
    const v1Inspect = inspectAndStageCareerBackup({
      fileName: "legacy-v1.json",
      buffer: Buffer.from(JSON.stringify(v1Profile), "utf-8"),
      currentCareer: createDefaultMasterProfile(),
    });
    assert.equal(v1Inspect.inspection.ok, true);
    assert.ok(v1Inspect.inspectionId);
    const restoredFromV1 = commitStagedBackupRestore(v1Inspect.inspectionId!, saveCareerProfile);
    assert.ok(isMasterProfile(restoredFromV1));
    assert.equal(restoredFromV1.identity.fullName, "Legacy V1 Candidate");
    assert.ok(tailored.id);
  } finally {
    setCareerStorePathForTests(null);
    setOriginalDocumentsDirForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});
