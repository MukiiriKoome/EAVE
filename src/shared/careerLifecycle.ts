import {
  archiveResumeVersion,
  createCareerId,
  createDefaultCareerContextSettings,
  isMasterProfile,
  normalizeMasterProfile,
  restoreResumeVersion,
  updateResumeVersionWithHistory,
  type CareerProfileUnion,
  type LiveInterviewRecap,
  type LiveInterviewRetentionMode,
  type LiveInterviewSessionRecord,
  type LiveInterviewSessionStatus,
  type LiveInterviewTranscriptSnippet,
  type MasterCVDraft,
  type MasterProfile,
  type MasterSourceDocument,
  type ResumeVersionKind,
} from "./career";
import type { InterviewSession } from "./interview";
import type { LiveInterviewContextSnapshot } from "./types";

export type SessionCvLineageState =
  | "career-memory"
  | "intact"
  | "updated"
  | "archived"
  | "deleted";

export interface SessionCvLineageResolution {
  status: SessionCvLineageState;
  label: string;
  detail: string;
  currentDraft?: MasterCVDraft;
}

export interface CvDeletionImpactReport {
  targetKind: "cv-draft" | "original-doc";
  targetId: string;
  targetName: string;
  isMasterCv: boolean;
  isLastUsableCv: boolean;
  isLockedInRunningLiveSession: boolean;
  lockedLiveRoleTitle?: string;
  childDraftIds: string[];
  childDraftNames: string[];
  linkedConfigIds: string[];
  linkedConfigTitles: string[];
  linkedMaterialIds: string[];
  linkedPracticeSessionIds: string[];
  activeOrPausedPracticeCount: number;
  historicalPracticeCount: number;
  linkedLiveSessionIds: string[];
  activeLiveCount: number;
  historicalLiveCount: number;
  linkedDraftsFromOriginalIds: string[];
  linkedDraftsFromOriginalNames: string[];
  canDeleteSafely: boolean;
  blockReason?: string;
}

export interface CvSelectionResolution {
  selectedId: string;
  requiresExplicitChoice: boolean;
  usableCount: number;
}

export interface UnsavedCvDraftState {
  draftId: string;
  draftName: string;
  contentMarkdown: string;
  baseUpdatedAt: number;
  savedAt: number;
}

export interface PendingCvImportState {
  fileName: string;
  mode: "local" | "ai";
  savedAt: number;
  stagingId?: string;
  format?: "pdf" | "docx" | "txt";
  sha256?: string;
  byteSize?: number;
  stagedFileAvailable?: boolean;
}

export interface CareerRecoveryState {
  version: 1;
  unsavedCvDraft: UnsavedCvDraftState | null;
  pendingCvImport: PendingCvImportState | null;
  /** True when corrupted primary Career profile fell back to `.bak` during startup load. */
  careerRecoveredFromBackup?: boolean;
}

export interface StartupRecoveryItem {
  id: string;
  kind: "interrupted-live" | "interrupted-practice" | "unsaved-cv-draft";
  title: string;
  subtitle: string;
  timestamp: number;
  sessionId?: string;
  draftId?: string;
  status?: string;
}

function getDrafts(career: CareerProfileUnion | null): MasterCVDraft[] {
  if (!career) return [];
  if (isMasterProfile(career)) return career.cvDrafts;
  return career.resumeVersions;
}

/**
 * Resolves the relationship between a historical/active session's recorded CV reference
 * and the current state of CV Studio without ever rewriting the historical record.
 */
export function resolveSessionCvLineageStatus(
  career: CareerProfileUnion | null,
  ref: {
    cvSourceKind?: "cv-draft" | "career-memory-only";
    cvVersionId?: string;
    cvName?: string;
    cvUpdatedAt?: number;
    sourceCvDeletedAt?: number;
    cvSnapshotPurgedAt?: number;
  },
): SessionCvLineageResolution {
  if (ref.cvSourceKind === "career-memory-only" || ref.cvVersionId === "career-memory") {
    return {
      status: "career-memory",
      label: "Career Memory only",
      detail: "Session grounded in verified Career Memory (no CV draft attached).",
    };
  }

  const drafts = getDrafts(career);
  const current =
    drafts.find((d) => d.id === ref.cvVersionId) ??
    (ref.cvVersionId === "master" ? drafts.find((d) => d.kind === "master") : undefined);

  if (!current || ref.sourceCvDeletedAt) {
    const purgedDetail = ref.cvSnapshotPurgedAt
      ? " Source CV was deleted and its saved text snapshot was purged."
      : " Source CV was deleted from CV Studio; session metadata and Q&A remain preserved.";
    return {
      status: "deleted",
      label: "Source CV deleted",
      detail: `${ref.cvName || "Original CV"} is no longer in CV Studio.${purgedDetail}`,
    };
  }

  if (current.status === "archived") {
    return {
      status: "archived",
      label: "Source CV archived",
      detail: `"${current.name}" is currently archived in CV Studio.`,
      currentDraft: current,
    };
  }

  if (ref.cvUpdatedAt && current.updatedAt > ref.cvUpdatedAt) {
    return {
      status: "updated",
      label: "CV updated since session",
      detail: `"${current.name}" was edited after this session started; the session kept its original snapshot.`,
      currentDraft: current,
    };
  }

  return {
    status: "intact",
    label: "Matches current CV",
    detail: `"${current.name}" has not changed since this session started.`,
    currentDraft: current,
  };
}

/**
 * Resolves default CV selection honestly:
 * - Honours an explicit linked/preferred CV if usable
 * - Auto-selects when there is exactly 1 usable CV
 * - Leaves selection empty with `requiresExplicitChoice: true` when 2+ usable CVs exist and no preference was set
 */
export function resolveDefaultCvSelection(
  options: Array<{ id: string; usable: boolean; kind?: string }>,
  preferredId?: string,
): CvSelectionResolution {
  const usable = options.filter((o) => o.usable);
  if (preferredId && preferredId.trim()) {
    const exact = usable.find(
      (o) => o.id === preferredId || (preferredId === "master" && o.kind === "master"),
    );
    if (exact) {
      return {
        selectedId: exact.id,
        requiresExplicitChoice: false,
        usableCount: usable.length,
      };
    }
  }
  if (usable.length === 1) {
    return {
      selectedId: usable[0].id,
      requiresExplicitChoice: false,
      usableCount: 1,
    };
  }
  if (usable.length > 1) {
    return {
      selectedId: "",
      requiresExplicitChoice: true,
      usableCount: usable.length,
    };
  }
  return {
    selectedId: "",
    requiresExplicitChoice: false,
    usableCount: 0,
  };
}

/** Inspects exact cross-surface references before deleting a CV draft or original source document. */
export function inspectCvDeletionImpact(
  career: CareerProfileUnion,
  target: { kind: "cv-draft"; draftId: string } | { kind: "original-doc"; docId: string },
  activeLiveSnapshot?: { cvVersionId: string; roleTitle?: string } | null,
): CvDeletionImpactReport {
  const drafts = getDrafts(career);
  if (target.kind === "original-doc") {
    const doc = career.sourceDocuments.find((d) => d.id === target.docId);
    const linkedDrafts = drafts.filter((d) => d.sourceDocumentId === target.docId);
    return {
      targetKind: "original-doc",
      targetId: target.docId,
      targetName: doc?.fileName || "Original document",
      isMasterCv: false,
      isLastUsableCv: false,
      isLockedInRunningLiveSession: false,
      childDraftIds: [],
      childDraftNames: [],
      linkedConfigIds: [],
      linkedConfigTitles: [],
      linkedMaterialIds: [],
      linkedPracticeSessionIds: [],
      activeOrPausedPracticeCount: 0,
      historicalPracticeCount: 0,
      linkedLiveSessionIds: [],
      activeLiveCount: 0,
      historicalLiveCount: 0,
      linkedDraftsFromOriginalIds: linkedDrafts.map((d) => d.id),
      linkedDraftsFromOriginalNames: linkedDrafts.map((d) => d.name),
      canDeleteSafely: true,
    };
  }

  const draft = drafts.find((d) => d.id === target.draftId);
  const draftName = draft?.name || "Selected CV";
  const isMasterCv = draft?.kind === "master";
  const remainingUsableDrafts = drafts.filter(
    (d) =>
      d.id !== target.draftId &&
      d.status !== "archived" &&
      (d.contentMarkdown ?? "").replace(/\s+/g, "").length >= 80,
  );
  const isLastUsableCv = remainingUsableDrafts.length === 0;

  const childDrafts = drafts.filter((d) => d.sourceVersionId === target.draftId);
  const matchesTargetId = (cvId: string | undefined): boolean =>
    Boolean(cvId && (cvId === target.draftId || (isMasterCv && cvId === "master")));
  const linkedConfigs = isMasterProfile(career)
    ? (career.interviewConfigs ?? []).filter((c) => matchesTargetId(c.selectedCvVersionId))
    : [];
  const linkedMaterials = career.materials.filter((m) => matchesTargetId(m.sourceCvVersionId));
  const linkedPractice = isMasterProfile(career)
    ? (career.interviewSessions ?? []).filter((s) => matchesTargetId(s.selectedCvVersionId))
    : [];
  const linkedLive = isMasterProfile(career)
    ? (career.liveInterviewSessions ?? []).filter((s) => matchesTargetId(s.selectedCvVersionId))
    : [];

  const activeOrPausedPracticeCount = linkedPractice.filter(
    (s) => s.status === "active" || s.status === "paused" || s.status === "interrupted",
  ).length;
  const activeLiveCount = linkedLive.filter((s) => s.status === "active").length;
  const isLockedInRunningLiveSession =
    Boolean(
      activeLiveSnapshot?.cvVersionId && matchesTargetId(activeLiveSnapshot.cvVersionId),
    ) || activeLiveCount > 0;

  let blockReason: string | undefined;
  if (isLockedInRunningLiveSession) {
    blockReason =
      "This CV is currently locked in a running Live Interview session. End or pause the Live Interview first before deleting this CV.";
  } else if (activeOrPausedPracticeCount > 0) {
    blockReason = `${activeOrPausedPracticeCount} active or paused Interview Practice session(s) reference this CV. Complete or delete those active sessions before deleting this CV.`;
  }

  return {
    targetKind: "cv-draft",
    targetId: target.draftId,
    targetName: draftName,
    isMasterCv,
    isLastUsableCv,
    isLockedInRunningLiveSession,
    ...(activeLiveSnapshot?.roleTitle ? { lockedLiveRoleTitle: activeLiveSnapshot.roleTitle } : {}),
    childDraftIds: childDrafts.map((d) => d.id),
    childDraftNames: childDrafts.map((d) => d.name),
    linkedConfigIds: linkedConfigs.map((c) => c.id),
    linkedConfigTitles: linkedConfigs.map((c) => c.title || c.roleTitle),
    linkedMaterialIds: linkedMaterials.map((m) => m.id),
    linkedPracticeSessionIds: linkedPractice.map((s) => s.id),
    activeOrPausedPracticeCount,
    historicalPracticeCount: linkedPractice.length - activeOrPausedPracticeCount,
    linkedLiveSessionIds: linkedLive.map((s) => s.id),
    activeLiveCount,
    historicalLiveCount: linkedLive.length - activeLiveCount,
    linkedDraftsFromOriginalIds: [],
    linkedDraftsFromOriginalNames: [],
    canDeleteSafely: !blockReason,
    ...(blockReason ? { blockReason } : {}),
  };
}

/**
 * Permanently deletes a CV draft from CV Studio without silently cascade-deleting historical
 * Interview Practice or Live Interview sessions, and honours the user's snapshot-purge choice.
 */
export function applyCvDeletion(
  career: MasterProfile,
  draftId: string,
  options: { purgeHistoricalCvSnapshots: boolean; now?: number },
): MasterProfile {
  const now = options.now ?? Date.now();
  const target = career.cvDrafts.find((d) => d.id === draftId);
  if (!target) return career;

  const isMasterTarget = target.kind === "master";
  const matchesTargetId = (cvId: string | undefined): boolean =>
    Boolean(cvId && (cvId === draftId || (isMasterTarget && cvId === "master")));

  const nextDrafts = career.cvDrafts
    .filter((d) => d.id !== draftId)
    .map((d) =>
      d.sourceVersionId === draftId
        ? {
            ...d,
            sourceVersionId: undefined,
            updatedAt: now,
          }
        : d,
    );

  const nextConfigs = (career.interviewConfigs ?? []).map((cfg) =>
    matchesTargetId(cfg.selectedCvVersionId)
      ? {
          ...cfg,
          selectedCvVersionId: "",
          selectedCvName: `${cfg.selectedCvName || target.name} (Deleted)`,
          updatedAt: now,
        }
      : cfg,
  );

  const nextPracticeSessions: InterviewSession[] = (career.interviewSessions ?? []).map((sess) => {
    if (!matchesTargetId(sess.selectedCvVersionId)) return sess;
    return {
      ...sess,
      sourceCvDeletedAt: now,
      sourceCvDeletedName: target.name,
      ...(options.purgeHistoricalCvSnapshots
        ? { selectedCvSnapshot: "", cvSnapshotPurgedAt: now }
        : {}),
      updatedAt: now,
    };
  });

  const nextLiveSessions: LiveInterviewSessionRecord[] = (career.liveInterviewSessions ?? []).map(
    (sess) => {
      if (!matchesTargetId(sess.selectedCvVersionId)) return sess;
      return {
        ...sess,
        sourceCvDeletedAt: now,
        sourceCvDeletedName: target.name,
        ...(options.purgeHistoricalCvSnapshots
          ? { cvSnapshotExcerpt: undefined, cvSnapshotPurgedAt: now }
          : {}),
        updatedAt: now,
      };
    },
  );

  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    cvDrafts: nextDrafts,
    interviewConfigs: nextConfigs,
    interviewSessions: nextPracticeSessions,
    liveInterviewSessions: nextLiveSessions,
  });
}

/**
 * Removes an uploaded source document record cleanly while unlinking dangling `sourceDocumentId`
 * references from CV drafts without destroying independent confirmed Career Memory records.
 */
export function removeSourceDocumentCleanly(
  career: MasterProfile,
  docId: string,
  now = Date.now(),
): MasterProfile {
  const nextDocs = career.sourceDocuments.filter((d) => d.id !== docId);
  const nextDrafts = career.cvDrafts.map((d) =>
    d.sourceDocumentId === docId
      ? {
          ...d,
          sourceDocumentId: undefined,
          updatedAt: now,
        }
      : d,
  );
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    sourceDocuments: nextDocs,
    cvDrafts: nextDrafts,
  });
}

/**
 * Replaces an existing active CV draft's content in place (Master or Tailored) while preserving
 * its identity (`id`, `kind`, `name`, role metadata), recording previous content in `changeHistory`,
 * and optionally preserving the uploaded source document without disturbing other CVs or history.
 */
export function replaceCvDraftContent(
  career: MasterProfile,
  draftId: string,
  opts: {
    contentMarkdown: string;
    note?: string;
    sourceDocument?: MasterSourceDocument;
    reviewStatus?: "unreviewed" | "reviewed";
    now?: number;
  },
): { ok: true; career: MasterProfile; updated: MasterCVDraft } | { ok: false; reason: string } {
  const now = opts.now ?? Date.now();
  const target = career.cvDrafts.find((d) => d.id === draftId && d.status !== "archived");
  if (!target) {
    return {
      ok: false,
      reason: "Target CV was not found or is archived. Existing CVs were not modified.",
    };
  }

  const trimmed = opts.contentMarkdown.trim();
  if (trimmed.replace(/\s+/g, "").length < 40) {
    return {
      ok: false,
      reason:
        "Replacement CV text is too short or unreadable (at least 40 characters required). Existing CV was kept unchanged.",
    };
  }

  // Ensure the previous version is always captured in changeHistory before replacement.
  const prevHistory = target.changeHistory ?? [];
  const hasPreviousInHistory =
    target.contentMarkdown.trim().length === 0 ||
    prevHistory.some((h) => h.contentMarkdown === target.contentMarkdown);
  const seededTarget: MasterCVDraft = hasPreviousInHistory
    ? target
    : {
        ...target,
        changeHistory: [
          ...prevHistory.slice(-14),
          {
            id: createCareerId("snap"),
            savedAt: target.updatedAt || now,
            note: "Previous version before replacement",
            contentMarkdown: target.contentMarkdown,
          },
        ],
      };

  const note =
    opts.note?.trim() ||
    (opts.sourceDocument
      ? `Replaced from ${opts.sourceDocument.fileName}`
      : "Replaced CV content");

  const nextVersion = updateResumeVersionWithHistory(seededTarget, trimmed, note);
  const updated: MasterCVDraft = {
    ...nextVersion,
    updatedAt: now,
    status: target.kind === "master" ? "ready" : target.status,
    reviewStatus: opts.reviewStatus ?? "unreviewed",
    ...(opts.sourceDocument
      ? {
          sourceDocumentId: opts.sourceDocument.id,
          sourceDocumentName: opts.sourceDocument.fileName,
        }
      : {}),
  };

  let nextSourceDocs = career.sourceDocuments;
  if (opts.sourceDocument) {
    const incomingDoc = opts.sourceDocument;
    nextSourceDocs = [
      incomingDoc,
      ...career.sourceDocuments.filter(
        (d) =>
          !(incomingDoc.sha256 && d.sha256 === incomingDoc.sha256) &&
          !(incomingDoc.storedFileId && d.storedFileId === incomingDoc.storedFileId) &&
          d.id !== incomingDoc.id,
      ),
    ].slice(0, 15);
  }

  const normalized = normalizeMasterProfile({
    ...career,
    updatedAt: now,
    sourceDocuments: nextSourceDocs,
    cvDrafts: career.cvDrafts.map((d) => (d.id === updated.id ? updated : d)),
  });

  const savedDraft = normalized.cvDrafts.find((d) => d.id === updated.id) ?? updated;
  return { ok: true, career: normalized, updated: savedDraft };
}

/** Archives any CV draft (Master or Tailored) cleanly without deleting it or its history. */
export function archiveCvDraftWithSelection(
  career: MasterProfile,
  draftId: string,
  now = Date.now(),
): MasterProfile {
  const target = career.cvDrafts.find((d) => d.id === draftId);
  if (!target || target.status === "archived") return career;
  const archived = { ...archiveResumeVersion(target), archivedAt: now, updatedAt: now };
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    cvDrafts: career.cvDrafts.map((d) => (d.id === draftId ? archived : d)),
  });
}

/**
 * Restores an archived CV draft cleanly. If restoring an archived Master CV while another active
 * Master CV exists, archives the current active Master CV instead of leaving duplicates or losing data.
 */
export function restoreCvDraftCleanly(
  career: MasterProfile,
  draftId: string,
  now = Date.now(),
): { career: MasterProfile; restored: MasterCVDraft | null } {
  const target = career.cvDrafts.find((d) => d.id === draftId);
  if (!target) return { career, restored: null };
  const restored = { ...restoreResumeVersion(target), updatedAt: now };
  const restoringMaster = restored.kind === "master";

  const nextDrafts = career.cvDrafts.map((d) => {
    if (d.id === draftId) return restored;
    if (restoringMaster && d.kind === "master" && d.status !== "archived") {
      return { ...archiveResumeVersion(d), archivedAt: now, updatedAt: now };
    }
    return d;
  });

  const normalized = normalizeMasterProfile({
    ...career,
    updatedAt: now,
    cvDrafts: nextDrafts,
  });
  return {
    career: normalized,
    restored: normalized.cvDrafts.find((d) => d.id === restored.id) ?? restored,
  };
}

/** Chooses a safe active studio selection after removing or archiving a CV draft. */
export function selectFallbackCvAfterRemoval(
  career: CareerProfileUnion,
  removedDraftId?: string,
): { kind: "master" } | { kind: "tailored"; versionId: string } | { kind: "empty" } {
  const drafts = getDrafts(career).filter(
    (d) => d.status !== "archived" && (!removedDraftId || d.id !== removedDraftId),
  );
  const master = drafts.find((d) => d.kind === "master");
  if (master) return { kind: "master" };
  const firstTailored = drafts.find((d) => d.kind !== "master");
  if (firstTailored) return { kind: "tailored", versionId: firstTailored.id };
  return { kind: "empty" };
}

export function duplicateCvDraft(
  career: MasterProfile,
  draftId: string,
  opts?: { name?: string; now?: number },
): { career: MasterProfile; created: MasterCVDraft } {
  const now = opts?.now ?? Date.now();
  const source = career.cvDrafts.find((d) => d.id === draftId);
  if (!source) {
    throw new Error("Cannot duplicate CV: source draft not found.");
  }
  const cleanName = (opts?.name?.trim() || `${source.name} (Copy)`).slice(0, 140);
  const created: MasterCVDraft = {
    id: createCareerId("cv"),
    name: cleanName,
    kind: source.kind === "master" ? "tailored" : source.kind,
    ...(source.specialty ? { specialty: source.specialty } : {}),
    targetRole: source.targetRole,
    company: source.company,
    ...(source.jobAnalysisId ? { jobAnalysisId: source.jobAnalysisId } : {}),
    sourceVersionId: source.id,
    sourceVersionUpdatedAt: source.updatedAt,
    ...(source.sourceDocumentId ? { sourceDocumentId: source.sourceDocumentId } : {}),
    ...(source.sourceDocumentName ? { sourceDocumentName: source.sourceDocumentName } : {}),
    reviewStatus: source.reviewStatus ?? "reviewed",
    ...(source.jobDescription ? { jobDescription: source.jobDescription } : {}),
    ...(source.targetCountryOrMarket ? { targetCountryOrMarket: source.targetCountryOrMarket } : {}),
    status: "draft",
    contentMarkdown: source.contentMarkdown,
    createdAt: now,
    updatedAt: now,
    changeHistory: [
      {
        id: createCareerId("snap"),
        savedAt: now,
        note: `Duplicated from ${source.name}`,
        contentMarkdown: source.contentMarkdown,
      },
    ],
  };

  return {
    created,
    career: normalizeMasterProfile({
      ...career,
      updatedAt: now,
      cvDrafts: [created, ...career.cvDrafts],
    }),
  };
}

export function renameCvDraft(
  career: MasterProfile,
  draftId: string,
  newName: string,
  now = Date.now(),
): MasterProfile {
  const trimmed = newName.trim().slice(0, 140);
  if (!trimmed) return career;
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    cvDrafts: career.cvDrafts.map((d) =>
      d.id === draftId
        ? {
            ...d,
            name: trimmed,
            updatedAt: now,
          }
        : d,
    ),
  });
}

export function deletePracticeSession(
  career: MasterProfile,
  sessionId: string,
  now = Date.now(),
): MasterProfile {
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    interviewSessions: (career.interviewSessions ?? []).filter((s) => s.id !== sessionId),
  });
}

export function upsertLiveInterviewSession(
  career: MasterProfile,
  record: LiveInterviewSessionRecord,
  now = Date.now(),
): MasterProfile {
  const existing = career.liveInterviewSessions ?? [];
  const filtered = existing.filter((s) => s.id !== record.id);
  const nextRecord: LiveInterviewSessionRecord = {
    ...record,
    updatedAt: record.updatedAt || now,
  };
  const nextList = [nextRecord, ...filtered]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 50);
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    liveInterviewSessions: nextList,
  });
}

export function deleteLiveInterviewSession(
  career: MasterProfile,
  sessionId: string,
  now = Date.now(),
): MasterProfile {
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    liveInterviewSessions: (career.liveInterviewSessions ?? []).filter((s) => s.id !== sessionId),
  });
}

export function clearInterviewHistory(
  career: MasterProfile,
  scope: "practice" | "live" | "all",
  now = Date.now(),
): MasterProfile {
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    ...(scope === "practice" || scope === "all" ? { interviewSessions: [] } : {}),
    ...(scope === "live" || scope === "all" ? { liveInterviewSessions: [] } : {}),
  });
}

export function clearCareerMemoryOnly(career: MasterProfile, now = Date.now()): MasterProfile {
  return normalizeMasterProfile({
    ...career,
    updatedAt: now,
    summaries: [],
    experience: [],
    skills: [],
    education: [],
    certifications: [],
    projects: [],
    languages: [],
    targetRoles: [],
    verifiedMetrics: [],
    pendingSuggestions: [],
    contextSettings: createDefaultCareerContextSettings(),
  });
}

/**
 * Atomically transitions any persisted `status: "active"` Interview Practice OR Live Interview
 * records into `status: "interrupted"` on shutdown/quit/startup so nothing stays falsely active
 * across restarts or crashes. Idempotent and never duplicates records.
 */
export function recoverInterruptedCareerSessions(
  career: CareerProfileUnion,
  now = Date.now(),
  targetStatus: "interrupted" | "paused" = "interrupted",
): {
  career: CareerProfileUnion;
  changed: boolean;
  recoveredPracticeIds: string[];
  recoveredLiveIds: string[];
} {
  if (!isMasterProfile(career)) {
    return { career, changed: false, recoveredPracticeIds: [], recoveredLiveIds: [] };
  }

  const recoveredPracticeIds: string[] = [];
  const recoveredLiveIds: string[] = [];
  let changed = false;

  const nextPractice = (career.interviewSessions ?? []).map((sess) => {
    if (sess.status !== "active") return sess;
    changed = true;
    recoveredPracticeIds.push(sess.id);
    if (targetStatus === "paused") {
      const elapsedMs =
        typeof sess.lastResumedAt === "number" ? Math.max(0, now - sess.lastResumedAt) : 0;
      return {
        ...sess,
        status: "paused" as const,
        activeDurationMs: (sess.activeDurationMs ?? 0) + elapsedMs,
        lastResumedAt: undefined,
        updatedAt: now,
      };
    }
    return {
      ...sess,
      status: "interrupted" as const,
      lastResumedAt: undefined,
      updatedAt: now,
    };
  });

  const nextLive = (career.liveInterviewSessions ?? []).map((sess) => {
    if (sess.status !== "active") return sess;
    changed = true;
    recoveredLiveIds.push(sess.id);
    if (targetStatus === "paused") {
      return {
        ...sess,
        status: "paused" as const,
        interruptedAt: undefined,
        updatedAt: now,
      };
    }
    return {
      ...sess,
      status: "interrupted" as const,
      interruptedAt: now,
      updatedAt: now,
    };
  });

  if (!changed) {
    return { career, changed: false, recoveredPracticeIds: [], recoveredLiveIds: [] };
  }

  return {
    changed: true,
    recoveredPracticeIds,
    recoveredLiveIds,
    career: normalizeMasterProfile({
      ...career,
      interviewSessions: nextPractice,
      liveInterviewSessions: nextLive,
    }),
  };
}

/**
 * Builds prioritized startup recovery items strictly from persisted interrupted sessions
 * and newer unsaved local CV Studio drafts. Never invents items or triggers banners for normal completed states.
 */
export function buildStartupRecoveryItems(
  career: CareerProfileUnion | null,
  unsavedCvDraft?: UnsavedCvDraftState | null,
): StartupRecoveryItem[] {
  const items: StartupRecoveryItem[] = [];

  if (career && isMasterProfile(career)) {
    const interruptedLive = (career.liveInterviewSessions ?? [])
      .filter((s) => s.status === "interrupted" || s.status === "paused")
      .sort((a, b) => b.updatedAt - a.updatedAt);

    for (const live of interruptedLive.slice(0, 2)) {
      items.push({
        id: `recover-live-${live.id}`,
        kind: "interrupted-live",
        sessionId: live.id,
        status: live.status,
        title: `Interrupted Live Interview: ${live.roleTitle}${live.company ? ` @ ${live.company}` : ""}`,
        subtitle: `${live.selectedCvName || "Career context"} · ${live.questionCount} question${live.questionCount === 1 ? "" : "s"} · audio stopped safely`,
        timestamp: live.interruptedAt ?? live.updatedAt,
      });
    }

    const interruptedPractice = (career.interviewSessions ?? [])
      .filter((s) => s.status === "interrupted" || s.status === "paused")
      .sort((a, b) => b.updatedAt - a.updatedAt);

    for (const prac of interruptedPractice.slice(0, 2)) {
      items.push({
        id: `recover-practice-${prac.id}`,
        kind: "interrupted-practice",
        sessionId: prac.id,
        status: prac.status,
        title: `Interrupted Practice: ${prac.roleTitle}${prac.company ? ` @ ${prac.company}` : ""}`,
        subtitle: `${prac.answers.length} answer${prac.answers.length === 1 ? "" : "s"} saved · ${prac.selectedCvName}`,
        timestamp: prac.updatedAt,
      });
    }
  }

  if (unsavedCvDraft && unsavedCvDraft.contentMarkdown.trim().length > 0) {
    const drafts = getDrafts(career);
    const matchingDraft =
      drafts.find((d) => d.id === unsavedCvDraft.draftId) ??
      (unsavedCvDraft.draftId === "master"
        ? drafts.find((d) => d.kind === "master" && d.status !== "archived")
        : undefined);
    const persistedMarkdown = matchingDraft?.contentMarkdown ?? "";
    const isNewerThanSaved = !matchingDraft || unsavedCvDraft.savedAt >= matchingDraft.updatedAt;
    if (isNewerThanSaved && unsavedCvDraft.contentMarkdown !== persistedMarkdown) {
      items.push({
        id: `recover-cv-${unsavedCvDraft.draftId}`,
        kind: "unsaved-cv-draft",
        draftId: unsavedCvDraft.draftId,
        title: `Unsaved CV Studio edits: ${unsavedCvDraft.draftName}`,
        subtitle: "Recoverable local draft saved before close",
        timestamp: unsavedCvDraft.savedAt,
      });
    }
  }

  return items.sort((a, b) => b.timestamp - a.timestamp);
}

/** Helper to construct a LiveInterviewSessionRecord from a locked snapshot without persisting any audio. */
export function buildLiveInterviewSessionRecord(
  snapshot: LiveInterviewContextSnapshot,
  opts: {
    id?: string;
    parentSessionId?: string;
    status: LiveInterviewSessionStatus;
    retentionMode: LiveInterviewRetentionMode;
    selectedCvKind?: ResumeVersionKind;
    selectedCvUpdatedAt?: number;
    questionCount?: number;
    answerCount?: number;
    savedRecap?: LiveInterviewRecap;
    savedTranscript?: LiveInterviewTranscriptSnippet[];
    now?: number;
  },
): LiveInterviewSessionRecord {
  const now = opts.now ?? Date.now();
  return {
    id: opts.id?.trim() || `lisess_${snapshot.snapshotId.replace(/^lis_/, "")}`,
    snapshotId: snapshot.snapshotId,
    ...(opts.parentSessionId ? { parentSessionId: opts.parentSessionId } : {}),
    status: opts.status,
    roleTitle: snapshot.roleTitle,
    company: snapshot.company || "",
    ...(snapshot.interviewerName ? { interviewerName: snapshot.interviewerName } : {}),
    jobDescriptionExcerpt: snapshot.jobDescription.slice(0, 12_000),
    assessmentAreas: [...snapshot.assessmentAreas],
    ...(snapshot.instructions ? { instructions: snapshot.instructions } : {}),
    cvSourceKind: snapshot.cvSourceKind,
    selectedCvVersionId: snapshot.cvVersionId || "career-memory",
    selectedCvName: snapshot.cvVersionName || "CV",
    ...(opts.selectedCvKind ? { selectedCvKind: opts.selectedCvKind } : {}),
    ...(opts.selectedCvUpdatedAt !== undefined ? { selectedCvUpdatedAt: opts.selectedCvUpdatedAt } : {}),
    ...(snapshot.cvSourceKind === "cv-draft" && snapshot.cvMarkdownSnapshot
      ? { cvSnapshotExcerpt: snapshot.cvMarkdownSnapshot.slice(0, 24_000) }
      : {}),
    ...(snapshot.prepPackId ? { prepPackId: snapshot.prepPackId } : {}),
    ...(snapshot.prepPackTitle ? { prepPackTitle: snapshot.prepPackTitle } : {}),
    retentionMode: opts.retentionMode,
    ...(opts.savedRecap ? { savedRecap: opts.savedRecap } : {}),
    ...(opts.retentionMode === "full-transcript" && opts.savedTranscript
      ? { savedTranscript: opts.savedTranscript.slice(-80) }
      : {}),
    questionCount: opts.questionCount ?? 0,
    answerCount: opts.answerCount ?? 0,
    startedAt: snapshot.createdAt || now,
    updatedAt: now,
    ...(opts.status === "completed" ? { endedAt: now } : {}),
    ...(opts.status === "interrupted" ? { interruptedAt: now } : {}),
  };
}
