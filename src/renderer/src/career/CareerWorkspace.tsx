import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
  createResumeVersion,
  isMasterProfile,
  updateResumeVersionWithHistory,
  type CareerProfileUnion,
  type LiveInterviewSessionRecord,
  type MasterCVDraft,
  type MasterProfile,
  type MasterSourceDocument,
} from "@shared/career";
import {
  applyCvDeletion,
  archiveCvDraftWithSelection,
  duplicateCvDraft,
  inspectCvDeletionImpact,
  removeSourceDocumentCleanly,
  renameCvDraft,
  restoreCvDraftCleanly,
  selectFallbackCvAfterRemoval,
  type CvDeletionImpactReport,
} from "@shared/careerLifecycle";
import {
  mergeParsedCvIntoMasterProfile,
  parseCvMarkdown,
  relocateSelectedLinksToHeader,
} from "@shared/cvMarkdown";
import { exportResumeToAtsHtml, exportResumeToMarkdown } from "@shared/careerLocalAnalysis";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import { isAiReady } from "../lib/readiness";
import {
  Archive,
  Check,
  ChevronDown,
  Copy,
  Download,
  Edit,
  ExternalLink,
  Eye,
  FileText,
  ICON_STROKE,
  MoreHorizontal,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "../components/icons";
import { Button, Dialog, Input, Notice, Popover, SegmentedControl, Textarea } from "../components/ui";
import {
  clearUnsavedCvDraft,
  flushUnsavedCvDraft,
  readDurableCareerRecovery,
  readSelectedCvVersionId,
  writeSelectedCvVersionId,
  writeUnsavedCvDraft,
} from "./unsavedCvDraft";
import { CareerMemoryPanel } from "./CareerMemoryPanel";
import { InterviewPrepWorkspace } from "./InterviewPrepWorkspace";
import { CVRenderer, CvDocumentBody } from "./CVRenderer";
import { EditCVPanel } from "./EditCVPanel";
import { CreateVersionPanel } from "./CreateVersionPanel";
import { ImproveWithAIPanel, type CvRefinementProposal } from "./ImproveWithAIPanel";
import { BackupSyncPanel } from "./BackupSyncPanel";
import { CvImportModal, type CvImportCompletionResult } from "./CvImportModal";
import { EmptyCvStateCard } from "./EmptyCvStateCard";
import { SyncFromMasterModal } from "./SyncFromMasterModal";
import { CareerDiffViewer, formatShortDate } from "./careerUiHelpers";

type StudioDocumentTarget =
  | { kind: "master" }
  | { kind: "tailored"; versionId: string }
  | { kind: "original"; docId: string };

interface CachedOriginalPreview {
  ok: boolean;
  binaryAvailable: boolean;
  blobUrl?: string;
  textContent: string;
  byteSize?: number;
  error?: string;
}

const HOVER_PREVIEW_DELAY_MS = 110;
const MAX_CACHED_ORIGINAL_PREVIEWS = 8;

export type CareerSection =
  | "cv"
  | "interview-prep"
  | "career-memory"
  | "backup-sync";

const CAREER_TABS: Array<{ id: CareerSection; label: string }> = [
  { id: "cv", label: "CV Studio" },
  { id: "interview-prep", label: "Interview prep" },
  { id: "career-memory", label: "Career memory" },
  { id: "backup-sync", label: "Backup & sync" },
];

export interface CareerNavigationTarget {
  section?: CareerSection;
  openImportSeq?: number;
  resumeImportStagingId?: string;
  resumeImportMode?: "local" | "ai";
  draftId?: string;
}

interface Props {
  initialNavigation?: CareerNavigationTarget;
  onOpenAiSettings: () => void;
  onBackToSession: () => void;
  onOpenLiveInterview?: () => void;
  onContinueLiveSession?: (record: LiveInterviewSessionRecord) => void;
  onLoadIntoSessionContext: (
    focus: string,
    instructions: string,
    lineage?: { sourceCvVersionId?: string; sourceCvName?: string; sourcePrepId?: string },
  ) => void;
  onResetCareer: () => Promise<void>;
}

export function CareerWorkspace({
  initialNavigation,
  onOpenAiSettings,
  onBackToSession,
  onOpenLiveInterview,
  onContinueLiveSession,
  onLoadIntoSessionContext,
  onResetCareer,
}: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const sessionContext = useStore((s) => s.sessionContext);

  const [career, setCareer] = useState<CareerProfileUnion | null>(null);
  const [section, setSection] = useState<CareerSection>(initialNavigation?.section ?? "cv");
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const savingRef = useRef(false);

  // CV Studio state: explicit separation of selection (persisted), hover preview, editing, and AI proposal
  const [selectedTarget, setSelectedTarget] = useState<StudioDocumentTarget>(() => {
    const navDraftId = initialNavigation?.draftId;
    if (navDraftId) {
      return navDraftId === "master"
        ? { kind: "master" }
        : { kind: "tailored", versionId: navDraftId };
    }
    const savedId = readSelectedCvVersionId();
    if (savedId && savedId !== "master") {
      return { kind: "tailored", versionId: savedId };
    }
    return { kind: "master" };
  });
  const [hoveredTarget, setHoveredTarget] = useState<StudioDocumentTarget | null>(null);
  const [pendingSwitchTarget, setPendingSwitchTarget] = useState<StudioDocumentTarget | null>(null);
  const [studioMode, setStudioMode] = useState<"preview" | "markdown">("preview");
  const [originalViewMode, setOriginalViewMode] = useState<"document" | "text">("document");
  const [markdownDraft, setMarkdownDraft] = useState<string>("");
  const [markdownDirty, setMarkdownDirty] = useState(false);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [showProvenance, setShowProvenance] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [explicitPrepCvId, setExplicitPrepCvId] = useState<string | undefined>(undefined);

  // Embedded original document preview cache (revoked on eviction/unmount, never re-parses PDFs on hover)
  const originalPreviewCacheRef = useRef<Map<string, CachedOriginalPreview>>(new Map());
  const [originalPreviews, setOriginalPreviews] = useState<Record<string, CachedOriginalPreview>>({});
  const [loadingOriginalKey, setLoadingOriginalKey] = useState<string | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  // Staged AI refinement proposal for right-hand preview review
  const [proposedRefinement, setProposedRefinement] = useState<CvRefinementProposal | null>(null);
  const [proposalViewMode, setProposalViewMode] = useState<"preview" | "diff">("preview");

  // Backward-compatible string helper for existing downstream components
  const setSelectedVersionId = useCallback((id: string): void => {
    const nextTarget: StudioDocumentTarget =
      id === "master" ? { kind: "master" } : { kind: "tailored", versionId: id };
    setSelectedTarget(nextTarget);
    writeSelectedCvVersionId(id);
  }, []);

  // Modals / Popovers
  const [editCVOpen, setEditCVOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(
    Boolean(initialNavigation?.openImportSeq),
  );
  const [replaceTargetDraft, setReplaceTargetDraft] = useState<MasterCVDraft | null>(null);
  const [importInitialTarget, setImportInitialTarget] = useState<"new-cv" | "update-master" | undefined>(
    undefined,
  );
  const [resumeImport, setResumeImport] = useState<{
    stagingId?: string;
    mode?: "local" | "ai";
  }>(() => ({
    stagingId: initialNavigation?.resumeImportStagingId,
    mode: initialNavigation?.resumeImportMode,
  }));
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [improveAIOpen, setImproveAIOpen] = useState(false);
  const [syncMasterOpen, setSyncMasterOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [selectedHistoryIdx, setSelectedHistoryIdx] = useState(0);
  const [historyViewMode, setHistoryViewMode] = useState<"preview" | "diff">("preview");

  const liveInterviewSnapshot = useStore((s) => s.liveInterviewSnapshot);
  const [renameTargetDraft, setRenameTargetDraft] = useState<MasterCVDraft | null>(null);
  const [renameDraftValue, setRenameDraftValue] = useState("");
  const [deleteCvModal, setDeleteCvModal] = useState<{
    draft: MasterCVDraft;
    impact: CvDeletionImpactReport;
  } | null>(null);
  const [purgeSnapshotsOnDelete, setPurgeSnapshotsOnDelete] = useState(true);
  const [removeOrigModal, setRemoveOrigModal] = useState<{
    doc: MasterSourceDocument;
    impact: CvDeletionImpactReport;
  } | null>(null);
  const [recoverableLocalDraft, setRecoverableLocalDraft] = useState<{
    draftId: string;
    draftName: string;
    contentMarkdown: string;
    savedAt: number;
  } | null>(null);
  const [showRecoveredDraftDiff, setShowRecoveredDraftDiff] = useState(false);
  const dirtyDraftRef = useRef<{
    draftId: string;
    draftName: string;
    contentMarkdown: string;
    baseUpdatedAt: number;
    savedAt: number;
  } | null>(null);

  const lastHandledImportSeqRef = useRef<number>(initialNavigation?.openImportSeq ?? 0);
  useEffect(() => {
    if (initialNavigation?.section) {
      setSection(initialNavigation.section);
    }
    if (initialNavigation?.draftId) {
      setSelectedVersionId(initialNavigation.draftId);
    }
    if (
      initialNavigation?.openImportSeq &&
      initialNavigation.openImportSeq !== lastHandledImportSeqRef.current
    ) {
      lastHandledImportSeqRef.current = initialNavigation.openImportSeq;
      setSection("cv");
      setResumeImport({
        stagingId: initialNavigation.resumeImportStagingId,
        mode: initialNavigation.resumeImportMode,
      });
      setImportModalOpen(true);
    }
  }, [initialNavigation, setSelectedVersionId]);

  // Shared workflow runner state
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CareerWorkflowApiResult | null>(null);
  const [pendingConsent, setPendingConsent] = useState(false);
  const activeReqIdRef = useRef<string>("");
  const pendingReqRef = useRef<Omit<CareerWorkflowApiRequest, "requestId"> | null>(null);

  useEffect(() => {
    let mounted = true;
    window.keet.career
      .get()
      .then((loaded) => {
        if (mounted) setCareer(loaded);
      })
      .catch(() => {
        if (mounted) setCareer(createDefaultMasterProfile());
      });
    const off = window.keet.career.onChanged((updated) => {
      if (mounted) setCareer(updated);
    });
    return () => {
      mounted = false;
      off();
    };
  }, []);

  const saveCareer = useCallback(
    async (next: CareerProfileUnion, toastMsg?: string): Promise<boolean> => {
      if (savingRef.current) {
        return false;
      }
      savingRef.current = true;
      setSaving(true);
      setSaveFailed(false);
      try {
        const persisted = await window.keet.career.save(next);
        setCareer(persisted);
        setSaveFailed(false);
        if (toastMsg) {
          feedback.toast(toastMsg, { tone: "success", dedupeKey: `career:${toastMsg}` });
        }
        return true;
      } catch (err) {
        setSaveFailed(true);
        feedback.toast(
          err instanceof Error ? err.message : "Could not save changes locally. Your edits are preserved here.",
          { tone: "error" },
        );
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [],
  );

  const handleBackupRestored = useCallback(
    (restored: CareerProfileUnion, toastMsg?: string): void => {
      setCareer(restored);
      setMarkdownDirty(false);
      setSaveFailed(false);
      setSelectedVersionId("master");
      if (toastMsg) {
        feedback.toast(toastMsg, { tone: "success", dedupeKey: "career:backup-restored" });
      }
    },
    [setSelectedVersionId],
  );

  const executeWorkflow = useCallback(
    async (
      reqWithoutId: Omit<CareerWorkflowApiRequest, "requestId">,
    ): Promise<CareerWorkflowApiResult | null> => {
      const reqId = `career-wf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeReqIdRef.current = reqId;
      setRunning(true);
      setPendingConsent(false);
      try {
        const res = await window.keet.career.runWorkflow({
          ...reqWithoutId,
          requestId: reqId,
        });
        if (activeReqIdRef.current !== reqId) return null;
        if (!res.ok && res.errorCode === "consent-required") {
          pendingReqRef.current = reqWithoutId;
          setPendingConsent(true);
          setResult(null);
          return res;
        }
        pendingReqRef.current = null;
        setResult(res);
        return res;
      } catch {
        return null;
      } finally {
        if (activeReqIdRef.current === reqId) setRunning(false);
      }
    },
    [],
  );

  const runWorkflow = useCallback(
    (
      workflowId: CareerWorkflowId,
      opts: Omit<CareerWorkflowApiRequest, "requestId" | "workflowId">,
    ) => executeWorkflow({ workflowId, ...opts }),
    [executeWorkflow],
  );

  const cancelWorkflow = useCallback((): void => {
    if (activeReqIdRef.current) {
      window.keet.career.cancelWorkflow(activeReqIdRef.current);
      activeReqIdRef.current = "";
    }
    setRunning(false);
  }, []);

  const approveOnce = useCallback((): void => {
    const pending = pendingReqRef.current;
    if (!pending) return;
    void executeWorkflow({ ...pending, userConfirmedExternalSend: true });
  }, [executeWorkflow]);

  const alwaysAllow = useCallback((): void => {
    const pending = pendingReqRef.current;
    if (!career || !pending) return;
    void saveCareer({
      ...career,
      contextSettings: { ...career.contextSettings, allowExternalAiProcessing: true },
    } as CareerProfileUnion).then((ok) => {
      if (ok) {
        return executeWorkflow({ ...pending, userConfirmedExternalSend: true });
      }
      return null;
    });
  }, [career, saveCareer, executeWorkflow]);

  const allDrafts = useMemo<MasterCVDraft[]>(() => {
    if (!career) return [];
    if (isMasterProfile(career)) return career.cvDrafts;
    return career.resumeVersions;
  }, [career]);

  const masterDraft = useMemo(
    () => allDrafts.find((v) => v.kind === "master" && v.status !== "archived") ?? null,
    [allDrafts],
  );

  const tailoredDrafts = useMemo(
    () => allDrafts.filter((v) => v.kind !== "master" && v.status !== "archived"),
    [allDrafts],
  );

  const archivedDrafts = useMemo(
    () => allDrafts.filter((v) => v.status === "archived"),
    [allDrafts],
  );

  const selectedOriginalDoc = useMemo(
    () =>
      selectedTarget.kind === "original" && career
        ? career.sourceDocuments.find((d) => d.id === selectedTarget.docId) ?? null
        : null,
    [selectedTarget, career],
  );

  const isViewingMaster =
    selectedTarget.kind === "master" ||
    (selectedTarget.kind === "tailored" &&
      (!tailoredDrafts.some((d) => d.id === selectedTarget.versionId) ||
        (masterDraft !== null && selectedTarget.versionId === masterDraft.id)));

  const currentTailoredDraft = useMemo(
    () =>
      selectedTarget.kind === "tailored"
        ? tailoredDrafts.find((v) => v.id === selectedTarget.versionId) ?? null
        : null,
    [selectedTarget, tailoredDrafts],
  );

  const openImportModal = useCallback(
    (opts?: {
      replaceDraft?: MasterCVDraft | null;
      initialTarget?: "new-cv" | "update-master";
    }) => {
      setReplaceTargetDraft(opts?.replaceDraft ?? null);
      setImportInitialTarget(opts?.initialTarget);
      setImportModalOpen(true);
    },
    [],
  );

  // If persisted selected CV ID no longer exists in non-archived CVs, fall back safely
  useEffect(() => {
    if (!career) return;
    if (selectedTarget.kind === "tailored") {
      const exists = tailoredDrafts.some((v) => v.id === selectedTarget.versionId);
      if (!exists) {
        const fb = selectFallbackCvAfterRemoval(career);
        if (fb.kind === "tailored") {
          setSelectedTarget({ kind: "tailored", versionId: fb.versionId });
          writeSelectedCvVersionId(fb.versionId);
        } else {
          setSelectedTarget({ kind: "master" });
          writeSelectedCvVersionId(fb.kind === "master" ? "master" : "");
        }
      }
      return;
    }
    if (selectedTarget.kind === "master" && !masterDraft && tailoredDrafts.length > 0) {
      // Master CV was deleted or archived while tailored CVs exist: select first active tailored CV
      const first = tailoredDrafts[0];
      if (first) {
        setSelectedTarget({ kind: "tailored", versionId: first.id });
        writeSelectedCvVersionId(first.id);
      }
    }
  }, [career, selectedTarget, masterDraft, tailoredDrafts]);

  const previewTarget = hoveredTarget ?? selectedTarget;
  const isHoverPreviewing =
    hoveredTarget !== null &&
    (hoveredTarget.kind !== selectedTarget.kind ||
      (hoveredTarget.kind === "tailored" &&
        selectedTarget.kind === "tailored" &&
        hoveredTarget.versionId !== selectedTarget.versionId) ||
      (hoveredTarget.kind === "original" &&
        selectedTarget.kind === "original" &&
        hoveredTarget.docId !== selectedTarget.docId));

  const previewTailoredDraft = useMemo(
    () =>
      previewTarget.kind === "tailored"
        ? tailoredDrafts.find((v) => v.id === previewTarget.versionId) ?? null
        : null,
    [previewTarget, tailoredDrafts],
  );

  const previewOriginalDoc = useMemo(
    () =>
      previewTarget.kind === "original" && career
        ? career.sourceDocuments.find((d) => d.id === previewTarget.docId) ?? null
        : null,
    [previewTarget, career],
  );

  const previewActiveDraft = useMemo(
    () =>
      previewTailoredDraft ??
      (previewTarget.kind === "master" ? masterDraft : currentTailoredDraft ?? masterDraft),
    [previewTailoredDraft, previewTarget.kind, masterDraft, currentTailoredDraft],
  );

  const selectedActiveDraft = useMemo(
    () => (selectedTarget.kind === "original" ? null : currentTailoredDraft ?? (isViewingMaster ? masterDraft : null)),
    [selectedTarget.kind, currentTailoredDraft, isViewingMaster, masterDraft],
  );

  const masterMd = useCallback(() => {
    if (!career || !masterDraft) return "";
    return masterDraft.contentMarkdown;
  }, [career, masterDraft]);

  const activeCvMarkdown = useMemo(() => {
    if (!career) return "";
    if (currentTailoredDraft) return currentTailoredDraft.contentMarkdown;
    return isViewingMaster ? masterMd() : "";
  }, [career, currentTailoredDraft, isViewingMaster, masterMd]);

  // Keep inline markdown draft synced ONLY with the pinned editing target (never hover preview)
  useEffect(() => {
    if (!markdownDirty && selectedTarget.kind !== "original") {
      setMarkdownDraft(activeCvMarkdown);
    }
  }, [activeCvMarkdown, markdownDirty, selectedTarget.kind]);

  // Recoverable durable draft persistence + accidental close/reload guard
  useEffect(() => {
    if (!markdownDirty || selectedTarget.kind === "original") {
      dirtyDraftRef.current = null;
      return;
    }
    const targetDraft = currentTailoredDraft ?? masterDraft;
    const draftId = targetDraft?.id ?? "master";
    const draftName = targetDraft?.name ?? "Master CV";
    const baseUpdatedAt = targetDraft?.updatedAt ?? career?.updatedAt ?? 0;
    const snapshot = {
      draftId,
      draftName,
      contentMarkdown: markdownDraft,
      baseUpdatedAt,
      savedAt: Date.now(),
    };
    dirtyDraftRef.current = snapshot;
    const timer = window.setTimeout(() => {
      void flushUnsavedCvDraft(snapshot);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    markdownDirty,
    markdownDraft,
    selectedTarget.kind,
    currentTailoredDraft,
    masterDraft,
    career?.updatedAt,
  ]);

  useEffect(() => {
    return () => {
      if (dirtyDraftRef.current) {
        writeUnsavedCvDraft(dirtyDraftRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!markdownDirty || selectedTarget.kind === "original") return;
    const handler = (e: BeforeUnloadEvent): void => {
      if (dirtyDraftRef.current) {
        writeUnsavedCvDraft(dirtyDraftRef.current);
      }
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [markdownDirty, selectedTarget.kind]);

  useEffect(() => {
    let active = true;
    if (!career || selectedTarget.kind === "original" || markdownDirty) {
      setRecoverableLocalDraft(null);
      setShowRecoveredDraftDiff(false);
      return;
    }
    const currentId = currentTailoredDraft?.id ?? masterDraft?.id ?? "master";
    const currentUpdated = currentTailoredDraft?.updatedAt ?? masterDraft?.updatedAt ?? career.updatedAt;
    void readDurableCareerRecovery().then((rec) => {
      if (!active) return;
      const stored = rec.unsavedCvDraft;
      if (!stored) {
        setRecoverableLocalDraft(null);
        setShowRecoveredDraftDiff(false);
        return;
      }
      const matchesCurrent =
        stored.draftId === currentId ||
        (stored.draftId === "master" && isViewingMaster);
      if (
        matchesCurrent &&
        stored.savedAt >= currentUpdated &&
        stored.contentMarkdown.trim() &&
        stored.contentMarkdown !== activeCvMarkdown
      ) {
        setRecoverableLocalDraft({
          draftId: stored.draftId,
          draftName: stored.draftName,
          contentMarkdown: stored.contentMarkdown,
          savedAt: stored.savedAt,
        });
      } else {
        setRecoverableLocalDraft(null);
        setShowRecoveredDraftDiff(false);
      }
    });
    return () => {
      active = false;
    };
  }, [
    career,
    selectedTarget.kind,
    markdownDirty,
    currentTailoredDraft,
    masterDraft,
    isViewingMaster,
    activeCvMarkdown,
  ]);

  // Clean up object URLs and hover timers on unmount
  useEffect(() => {
    const cache = originalPreviewCacheRef.current;
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
      for (const item of cache.values()) {
        if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
      }
      cache.clear();
    };
  }, []);

  const loadOriginalPreview = useCallback(async (doc: MasterSourceDocument): Promise<void> => {
    const cacheKey = `${doc.id}:${doc.sha256 || doc.importedAt}`;
    if (originalPreviewCacheRef.current.has(cacheKey)) {
      return;
    }
    setLoadingOriginalKey(cacheKey);
    try {
      const res = await window.keet.documents.readOriginalPreview({
        storedFileId: doc.storedFileId,
        fileName: doc.fileName,
        format: doc.format,
        fallbackExcerpt: doc.excerpt,
      });
      let blobUrl: string | undefined;
      if (res.ok && res.format === "pdf" && res.pdfBytes && res.pdfBytes.byteLength > 0) {
        const copy = new Uint8Array(res.pdfBytes.byteLength);
        copy.set(res.pdfBytes);
        blobUrl = URL.createObjectURL(new Blob([copy], { type: "application/pdf" }));
      }
      const entry: CachedOriginalPreview = {
        ok: res.ok,
        binaryAvailable: res.binaryAvailable,
        blobUrl,
        textContent: res.textContent ?? doc.excerpt ?? "",
        byteSize: res.byteSize ?? doc.byteSize,
        error: res.error,
      };
      const cache = originalPreviewCacheRef.current;
      cache.set(cacheKey, entry);
      if (cache.size > MAX_CACHED_ORIGINAL_PREVIEWS) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) {
          const evicted = cache.get(oldestKey);
          if (evicted?.blobUrl) URL.revokeObjectURL(evicted.blobUrl);
          cache.delete(oldestKey);
        }
      }
      setOriginalPreviews((prev) => ({ ...prev, [cacheKey]: entry }));
    } catch {
      const fallbackEntry: CachedOriginalPreview = {
        ok: Boolean(doc.excerpt),
        binaryAvailable: false,
        textContent: doc.excerpt || "",
        error: doc.excerpt ? undefined : "Could not load original document preview.",
      };
      setOriginalPreviews((prev) => ({ ...prev, [cacheKey]: fallbackEntry }));
    } finally {
      setLoadingOriginalKey((cur) => (cur === cacheKey ? null : cur));
    }
  }, []);

  // Load embedded original document when an original document is pinned
  useEffect(() => {
    if (selectedOriginalDoc) {
      void loadOriginalPreview(selectedOriginalDoc);
    }
  }, [selectedOriginalDoc, loadOriginalPreview]);

  const clearHoverPreview = useCallback((): void => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredTarget(null);
  }, []);

  const scheduleHoverPreview = useCallback((target: StudioDocumentTarget): void => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoveredTarget(target);
    }, HOVER_PREVIEW_DELAY_MS);
  }, []);

  const commitTargetSelection = useCallback(
    (target: StudioDocumentTarget): void => {
      clearHoverPreview();
      setPendingSwitchTarget(null);
      setSelectedTarget(target);
      if (target.kind === "master") {
        writeSelectedCvVersionId("master");
      } else if (target.kind === "tailored") {
        writeSelectedCvVersionId(target.versionId);
      } else {
        setStudioMode("preview");
      }
      setMarkdownDirty(false);
      setParseWarnings([]);
      setResult(null);
      setPendingConsent(false);
      setProposedRefinement(null);
    },
    [clearHoverPreview],
  );

  const requestSelectTarget = useCallback(
    (target: StudioDocumentTarget): void => {
      const sameTarget =
        target.kind === selectedTarget.kind &&
        (target.kind === "master" ||
          (target.kind === "tailored" &&
            selectedTarget.kind === "tailored" &&
            target.versionId === selectedTarget.versionId) ||
          (target.kind === "original" &&
            selectedTarget.kind === "original" &&
            target.docId === selectedTarget.docId));
      if (sameTarget) {
        clearHoverPreview();
        return;
      }
      if (markdownDirty && selectedTarget.kind !== "original") {
        clearHoverPreview();
        setPendingSwitchTarget(target);
        return;
      }
      commitTargetSelection(target);
    },
    [selectedTarget, markdownDirty, clearHoverPreview, commitTargetSelection],
  );

  const handleSelectVersion = useCallback(
    (nextId: string): void => {
      requestSelectTarget(
        nextId === "master" || (masterDraft && nextId === masterDraft.id)
          ? { kind: "master" }
          : { kind: "tailored", versionId: nextId },
      );
    },
    [masterDraft, requestSelectTarget],
  );

  const handleSidebarKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>, commitTarget: StudioDocumentTarget): void => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        requestSelectTarget(commitTarget);
        return;
      }
      if (e.key === "Escape") {
        clearHoverPreview();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const container = e.currentTarget.closest("[data-studio-sidebar='true']");
        if (!container) return;
        const buttons = Array.from(
          container.querySelectorAll<HTMLButtonElement>("[data-studio-nav-item='true']"),
        );
        const idx = buttons.indexOf(e.currentTarget as HTMLButtonElement);
        if (idx < 0) return;
        e.preventDefault();
        const nextIdx =
          e.key === "ArrowDown"
            ? Math.min(buttons.length - 1, idx + 1)
            : Math.max(0, idx - 1);
        buttons[nextIdx]?.focus();
      }
    },
    [requestSelectTarget, clearHoverPreview],
  );

  // Save inline Markdown edits (for Master CV: parse + merge preserving provenance; for Tailored: independent draft)
  const handleSaveMarkdown = useCallback(async (): Promise<boolean> => {
    if (!career || !isMasterProfile(career)) return false;
    const now = Date.now();
    if (isViewingMaster) {
      const normalizedMarkdown = relocateSelectedLinksToHeader(markdownDraft);
      const parsed = parseCvMarkdown(normalizedMarkdown);
      const merged = mergeParsedCvIntoMasterProfile(career, parsed, { now });
      const existingMaster = merged.profile.cvDrafts.find(
        (v) => v.kind === "master" && v.status !== "archived",
      );
      const nextMasterDraft: MasterCVDraft = existingMaster
        ? {
            ...updateResumeVersionWithHistory(existingMaster, normalizedMarkdown, "Edited Master CV Markdown"),
            reviewStatus: "reviewed",
          }
        : createResumeVersion(
            {
              name: "Master CV",
              kind: "master",
              targetRole: merged.profile.identity.headline || merged.profile.targetRoles[0] || "General",
              status: "ready",
              reviewStatus: "reviewed",
              contentMarkdown: normalizedMarkdown,
              note: "Created Master CV Markdown",
            },
            now,
          );
      const remaining = merged.profile.cvDrafts.filter((v) => v.id !== nextMasterDraft.id);
      const ok = await saveCareer(
        {
          ...merged.profile,
          cvDrafts: [nextMasterDraft, ...remaining],
        },
        parsed.confidence === "low"
          ? "Saved Master CV Markdown (structured records kept intact)"
          : "Saved Master CV & updated structured records",
      );
      if (!ok) return false;
      if (normalizedMarkdown !== markdownDraft) {
        setMarkdownDraft(normalizedMarkdown);
      }
      setParseWarnings(Array.from(new Set(merged.warnings)));
      dirtyDraftRef.current = null;
      clearUnsavedCvDraft();
      setRecoverableLocalDraft(null);
      setShowRecoveredDraftDiff(false);
      setMarkdownDirty(false);
      return true;
    }

    if (currentTailoredDraft) {
      const updatedTailored: MasterCVDraft = {
        ...updateResumeVersionWithHistory(
          currentTailoredDraft,
          markdownDraft,
          "Edited tailored version Markdown",
        ),
        reviewStatus: "reviewed",
      };
      const drafts = career.cvDrafts.map((v) =>
        v.id === updatedTailored.id ? updatedTailored : v,
      );
      const ok = await saveCareer(
        { ...career, cvDrafts: drafts },
        `Saved "${updatedTailored.name}"`,
      );
      if (!ok) return false;
      dirtyDraftRef.current = null;
      clearUnsavedCvDraft();
      setRecoverableLocalDraft(null);
      setShowRecoveredDraftDiff(false);
      setMarkdownDirty(false);
      return true;
    }
    return false;
  }, [career, isViewingMaster, markdownDraft, currentTailoredDraft, saveCareer]);

  // Save from structured EditCVPanel (preserves unapproved ai-suggested entries intact!)
  const handleEditCVSave = useCallback(
    async (
      updatedDraft: MasterCVDraft | "master",
      markdown: string,
      masterFields?: Pick<
        MasterProfile,
        | "identity"
        | "summaries"
        | "experience"
        | "skills"
        | "education"
        | "projects"
        | "certifications"
        | "languages"
        | "verifiedMetrics"
      >,
    ): Promise<boolean> => {
      if (!career || !isMasterProfile(career)) return false;
      let ok = false;
      if (updatedDraft === "master" || updatedDraft.kind === "master") {
        const existingMaster = career.cvDrafts.find(
          (v) => v.kind === "master" && v.status !== "archived",
        );
        const nextMasterDraft: MasterCVDraft = existingMaster
          ? {
              ...updateResumeVersionWithHistory(existingMaster, markdown, "Updated in section editor"),
              reviewStatus: "reviewed",
            }
          : updatedDraft === "master"
            ? createResumeVersion({
                name: "Master CV",
                kind: "master",
                targetRole: masterFields?.identity.headline || career.identity.headline || "General",
                status: "ready",
                reviewStatus: "reviewed",
                contentMarkdown: markdown,
                note: "Created in section editor",
              })
            : { ...updatedDraft, reviewStatus: "reviewed" };

        const keepAiSuggested = <T extends { provenance: { verification: string } }>(
          edited: T[],
          existing: T[],
        ): T[] => [
          ...edited,
          ...existing.filter((item) => item.provenance.verification === "ai-suggested"),
        ];

        const mergedMasterFields = masterFields
          ? {
              identity: masterFields.identity,
              summaries: keepAiSuggested(masterFields.summaries, career.summaries),
              experience: keepAiSuggested(masterFields.experience, career.experience),
              skills: keepAiSuggested(masterFields.skills, career.skills),
              education: keepAiSuggested(masterFields.education, career.education),
              projects: keepAiSuggested(masterFields.projects, career.projects),
              certifications: keepAiSuggested(masterFields.certifications, career.certifications),
              languages: keepAiSuggested(masterFields.languages, career.languages),
              verifiedMetrics: keepAiSuggested(masterFields.verifiedMetrics, career.verifiedMetrics),
            }
          : {};

        const otherDrafts = career.cvDrafts.filter((v) => v.id !== nextMasterDraft.id);
        ok = await saveCareer(
          {
            ...career,
            ...mergedMasterFields,
            cvDrafts: [nextMasterDraft, ...otherDrafts],
          },
          "Saved Master CV",
        );
      } else {
        const drafts = career.cvDrafts.some((v) => v.id === updatedDraft.id)
          ? career.cvDrafts.map((v) =>
              v.id === updatedDraft.id
                ? { ...updatedDraft, contentMarkdown: markdown, reviewStatus: "reviewed" as const }
                : v,
            )
          : [{ ...updatedDraft, reviewStatus: "reviewed" as const }, ...career.cvDrafts];
        ok = await saveCareer({ ...career, cvDrafts: drafts }, `Saved "${updatedDraft.name}"`);
        if (ok) {
          setSelectedVersionId(updatedDraft.id);
        }
      }
      if (!ok) return false;
      clearUnsavedCvDraft();
      setRecoverableLocalDraft(null);
      setMarkdownDirty(false);
      setEditCVOpen(false);
      return true;
    },
    [career, saveCareer, setSelectedVersionId],
  );

  const handleCreateVersionSave = useCallback(
    async (next: CareerProfileUnion, toastMsg?: string): Promise<boolean> => {
      const ok = await saveCareer(next, toastMsg);
      if (!ok) return false;
      if (isMasterProfile(next) && next.cvDrafts.length > 0) {
        const newestTailored = next.cvDrafts.find((v) => v.kind !== "master" && v.status !== "archived");
        if (newestTailored) setSelectedVersionId(newestTailored.id);
      }
      setCreateVersionOpen(false);
      return true;
    },
    [saveCareer, setSelectedVersionId],
  );

  const handleArchiveDraft = useCallback(
    async (draft: MasterCVDraft) => {
      if (!career || !isMasterProfile(career)) return;
      const next = archiveCvDraftWithSelection(career, draft.id);
      const ok = await saveCareer(next, `Archived "${draft.name}"`);
      if (!ok) return;
      setShowArchived(true);
      const st = useStore.getState();
      if (
        st.sessionContext.sourceCvVersionId === draft.id ||
        (draft.kind === "master" && st.sessionContext.sourceCvVersionId === "master")
      ) {
        st.setSessionContext({
          sourceCvVersionId: "",
          sourceCvName: "",
        });
      }
      const fb = selectFallbackCvAfterRemoval(next, draft.id);
      if (fb.kind === "tailored") {
        setSelectedTarget({ kind: "tailored", versionId: fb.versionId });
        writeSelectedCvVersionId(fb.versionId);
      } else {
        setSelectedTarget({ kind: "master" });
        writeSelectedCvVersionId(fb.kind === "master" ? "master" : "");
      }
      if (
        (selectedTarget.kind === "master" && draft.kind === "master") ||
        currentTailoredDraft?.id === draft.id
      ) {
        dirtyDraftRef.current = null;
        clearUnsavedCvDraft();
        setRecoverableLocalDraft(null);
        setMarkdownDraft("");
        setMarkdownDirty(false);
        setStudioMode("preview");
      }
    },
    [career, selectedTarget, currentTailoredDraft, saveCareer],
  );

  const handleRestoreDraft = useCallback(
    async (draft: MasterCVDraft) => {
      if (!career || !isMasterProfile(career)) return;
      const { career: next, restored } = restoreCvDraftCleanly(career, draft.id);
      const ok = await saveCareer(next, `Restored "${draft.name}"`);
      if (ok && restored) {
        setSelectedVersionId(restored.kind === "master" ? "master" : restored.id);
      }
    },
    [career, saveCareer, setSelectedVersionId],
  );

  const handleBuildMasterFromMemory = useCallback(async () => {
    if (!career || !isMasterProfile(career)) return;
    const composed = composeMasterResumeMarkdown(career).trim();
    if (!composed) {
      feedback.toast("No Career Memory items available yet to build a Master CV.", { tone: "warning" });
      return;
    }
    const now = Date.now();
    const created = createResumeVersion(
      {
        name: "Master CV",
        kind: "master",
        targetRole: career.identity.headline || career.targetRoles[0] || "General",
        status: "ready",
        reviewStatus: "reviewed",
        contentMarkdown: composed,
        note: "Built from Career Memory",
      },
      now,
    );
    const ok = await saveCareer(
      {
        ...career,
        cvDrafts: [created, ...career.cvDrafts],
      },
      "Created Master CV from Career Memory",
    );
    if (ok) {
      setSelectedVersionId("master");
      setStudioMode("preview");
    }
  }, [career, saveCareer, setSelectedVersionId]);

  const handleImportCompleted = useCallback(
    (res: CvImportCompletionResult) => {
      if (res.mode === "memory-only" || !res.draftId) return;
      if (replaceTargetDraft?.kind === "master") {
        setSelectedVersionId("master");
        return;
      }
      if (replaceTargetDraft) {
        setSelectedVersionId(res.draftId);
        return;
      }
      setSelectedVersionId(res.draftName === "Master CV" ? "master" : res.draftId);
    },
    [replaceTargetDraft, setSelectedVersionId],
  );

  const handlePopOutOriginalDocument = useCallback(async (doc: MasterSourceDocument) => {
    const res = await window.keet.documents.openOriginal({
      storedFileId: doc.storedFileId,
      fileName: doc.fileName,
      format: doc.format,
      fallbackExcerpt: doc.excerpt,
    });
    if (!res.ok && res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  }, []);

  const requestRemoveOriginalDocument = useCallback(
    (doc: MasterSourceDocument) => {
      if (!career) return;
      const impact = inspectCvDeletionImpact(
        career,
        { kind: "original-doc", docId: doc.id },
        liveInterviewSnapshot,
      );
      setRemoveOrigModal({ doc, impact });
    },
    [career, liveInterviewSnapshot],
  );

  const handleRemoveOriginalDocument = useCallback(
    async (doc: MasterSourceDocument) => {
      if (!career) return;
      const nextCareer = isMasterProfile(career)
        ? removeSourceDocumentCleanly(career, doc.id)
        : { ...career, sourceDocuments: career.sourceDocuments.filter((d) => d.id !== doc.id) };
      const nextDocs = nextCareer.sourceDocuments;
      const ok = await saveCareer(
        nextCareer as CareerProfileUnion,
        `Removed "${doc.fileName}"`,
      );
      if (!ok) return;
      if (
        doc.storedFileId &&
        !nextDocs.some((d) => d.storedFileId === doc.storedFileId)
      ) {
        try {
          await window.keet.documents.deleteOriginal(doc.storedFileId);
        } catch {
          // Best-effort file cleanup.
        }
      }
      const cacheKey = `${doc.id}:${doc.sha256 || doc.importedAt}`;
      const cached = originalPreviewCacheRef.current.get(cacheKey);
      if (cached?.blobUrl) {
        URL.revokeObjectURL(cached.blobUrl);
      }
      originalPreviewCacheRef.current.delete(cacheKey);
      if (selectedTarget.kind === "original" && selectedTarget.docId === doc.id) {
        setSelectedTarget({ kind: "master" });
        writeSelectedCvVersionId("master");
      }
      setRemoveOrigModal(null);
    },
    [career, selectedTarget, saveCareer],
  );

  const handleDuplicateDraft = useCallback(
    async (draft: MasterCVDraft) => {
      if (!career || !isMasterProfile(career)) return;
      const { career: nextCareer, created } = duplicateCvDraft(career, draft.id);
      const ok = await saveCareer(nextCareer, `Duplicated "${draft.name}"`);
      if (ok) {
        setSelectedVersionId(created.id);
      }
    },
    [career, saveCareer, setSelectedVersionId],
  );

  const openRenameDialog = useCallback((draft: MasterCVDraft) => {
    setRenameTargetDraft(draft);
    setRenameDraftValue(draft.name);
  }, []);

  const handleConfirmRename = useCallback(async () => {
    if (!career || !isMasterProfile(career) || !renameTargetDraft) return;
    const trimmed = renameDraftValue.trim();
    if (!trimmed) return;
    const next = renameCvDraft(career, renameTargetDraft.id, trimmed);
    const ok = await saveCareer(next, `Renamed CV to "${trimmed}"`);
    if (ok) {
      setRenameTargetDraft(null);
    }
  }, [career, renameTargetDraft, renameDraftValue, saveCareer]);

  const openDeleteCvDialog = useCallback(
    (draft: MasterCVDraft) => {
      if (!career) return;
      const impact = inspectCvDeletionImpact(
        career,
        { kind: "cv-draft", draftId: draft.id },
        liveInterviewSnapshot,
      );
      setPurgeSnapshotsOnDelete(true);
      setDeleteCvModal({ draft, impact });
    },
    [career, liveInterviewSnapshot],
  );

  const handleConfirmDeleteCv = useCallback(async () => {
    if (!career || !isMasterProfile(career) || !deleteCvModal) return;
    const { draft, impact } = deleteCvModal;
    if (!impact.canDeleteSafely) return;
    const next = applyCvDeletion(career, draft.id, {
      purgeHistoricalCvSnapshots: purgeSnapshotsOnDelete,
    });
    const ok = await saveCareer(next, `Deleted "${draft.name}"`);
    if (!ok) return;
    const st = useStore.getState();
    if (
      st.sessionContext.sourceCvVersionId === draft.id ||
      (draft.kind === "master" && st.sessionContext.sourceCvVersionId === "master")
    ) {
      st.setSessionContext({
        sourceCvVersionId: "",
        sourceCvName: "",
      });
    }
    if (
      st.pendingContinueLiveSession?.selectedCvVersionId === draft.id ||
      (draft.kind === "master" && st.pendingContinueLiveSession?.selectedCvVersionId === "master")
    ) {
      st.setPendingContinueLiveSession(null);
    }
    const fb = selectFallbackCvAfterRemoval(next, draft.id);
    if (fb.kind === "tailored") {
      setSelectedTarget({ kind: "tailored", versionId: fb.versionId });
      writeSelectedCvVersionId(fb.versionId);
    } else {
      setSelectedTarget({ kind: "master" });
      writeSelectedCvVersionId(fb.kind === "master" ? "master" : "");
    }
    if (
      (selectedTarget.kind === "master" && draft.kind === "master") ||
      currentTailoredDraft?.id === draft.id ||
      (draft.kind === "master" && masterDraft === null)
    ) {
      dirtyDraftRef.current = null;
      clearUnsavedCvDraft();
      setRecoverableLocalDraft(null);
      setShowRecoveredDraftDiff(false);
      setMarkdownDraft("");
      setMarkdownDirty(false);
      setStudioMode("preview");
      setProposedRefinement(null);
    }
    setDeleteCvModal(null);
  }, [
    career,
    deleteCvModal,
    purgeSnapshotsOnDelete,
    selectedTarget,
    currentTailoredDraft,
    masterDraft,
    saveCareer,
  ]);

  const handleMarkDraftReviewed = useCallback(
    async (draft: MasterCVDraft) => {
      if (!career || !isMasterProfile(career)) return;
      const nextDrafts = career.cvDrafts.map((d) =>
        d.id === draft.id ? { ...d, reviewStatus: "reviewed" as const, updatedAt: Date.now() } : d,
      );
      await saveCareer({ ...career, cvDrafts: nextDrafts }, `Marked "${draft.name}" as reviewed`);
    },
    [career, saveCareer],
  );

  const handleRestoreHistorySnapshot = useCallback(
    async (draft: MasterCVDraft, contentMarkdown: string, savedAt: number) => {
      if (!career || !isMasterProfile(career)) return;
      const now = Date.now();
      const note = `Restored earlier version from ${formatShortDate(savedAt)}`;
      if (draft.kind === "master") {
        const parsed = parseCvMarkdown(contentMarkdown);
        const merged = mergeParsedCvIntoMasterProfile(career, parsed, { now });
        const nextMaster: MasterCVDraft = {
          ...updateResumeVersionWithHistory(draft, contentMarkdown, note),
          reviewStatus: "reviewed",
        };
        const remaining = merged.profile.cvDrafts.filter((v) => v.id !== nextMaster.id);
        const ok = await saveCareer(
          { ...merged.profile, cvDrafts: [nextMaster, ...remaining] },
          "Restored earlier Master CV version (previous copy kept in history)",
        );
        if (!ok) return;
      } else {
        const updatedDraft: MasterCVDraft = {
          ...updateResumeVersionWithHistory(draft, contentMarkdown, note),
          reviewStatus: "reviewed",
        };
        const ok = await saveCareer(
          {
            ...career,
            cvDrafts: career.cvDrafts.map((v) => (v.id === updatedDraft.id ? updatedDraft : v)),
          },
          `Restored earlier version of "${draft.name}"`,
        );
        if (!ok) return;
      }
      clearUnsavedCvDraft();
      setRecoverableLocalDraft(null);
      setMarkdownDirty(false);
      setVersionHistoryOpen(false);
    },
    [career, saveCareer],
  );

  const handleApplyStagedProposalToSelected = useCallback(async () => {
    if (!proposedRefinement || !career || !isMasterProfile(career)) return;
    const now = Date.now();
    if (proposedRefinement.isMasterTarget) {
      const existingMaster = career.cvDrafts.find(
        (v) => v.kind === "master" && v.status !== "archived",
      );
      const nextMaster = existingMaster
        ? updateResumeVersionWithHistory(
            existingMaster,
            proposedRefinement.proposedMarkdown,
            `Applied ${proposedRefinement.workflowLabel}`,
          )
        : createResumeVersion(
            {
              name: "Master CV",
              kind: "master",
              targetRole: career.identity.headline || career.targetRoles[0] || "General",
              status: "ready",
              contentMarkdown: proposedRefinement.proposedMarkdown,
              note: `Applied ${proposedRefinement.workflowLabel}`,
            },
            now,
          );
      const remaining = career.cvDrafts.filter((v) => v.id !== nextMaster.id);
      const ok = await saveCareer(
        { ...career, cvDrafts: [nextMaster, ...remaining] },
        "Applied AI refinements to Master CV",
      );
      if (!ok) return;
      clearUnsavedCvDraft();
      setRecoverableLocalDraft(null);
      setMarkdownDirty(false);
      setProposedRefinement(null);
      return;
    }

    const targetDraft = career.cvDrafts.find((v) => v.id === proposedRefinement.targetVersionId);
    if (!targetDraft) return;
    const updated = updateResumeVersionWithHistory(
      targetDraft,
      proposedRefinement.proposedMarkdown,
      `Applied ${proposedRefinement.workflowLabel}`,
    );
    const ok = await saveCareer(
      { ...career, cvDrafts: career.cvDrafts.map((v) => (v.id === updated.id ? updated : v)) },
      `Applied AI refinements to "${updated.name}"`,
    );
    if (!ok) return;
    clearUnsavedCvDraft();
    setRecoverableLocalDraft(null);
    setMarkdownDirty(false);
    setProposedRefinement(null);
  }, [proposedRefinement, career, saveCareer]);

  const handleSaveStagedProposalAsNew = useCallback(async () => {
    if (!proposedRefinement || !career || !isMasterProfile(career)) return;
    const now = Date.now();
    const versionName = proposedRefinement.targetCompany
      ? `${proposedRefinement.targetRole || proposedRefinement.workflowLabel} — ${proposedRefinement.targetCompany}`
      : `${proposedRefinement.targetVersionName} (${proposedRefinement.workflowLabel})`;
    const created = createResumeVersion(
      {
        name: versionName.slice(0, 120),
        kind: "tailored",
        targetRole:
          proposedRefinement.targetRole || career.identity.headline || career.targetRoles[0] || "General",
        company: proposedRefinement.targetCompany || "",
        sourceVersionId: masterDraft?.id ?? "master",
        sourceVersionUpdatedAt: masterDraft?.updatedAt ?? career.updatedAt,
        jobDescription: proposedRefinement.jobDescriptionText,
        status: "draft",
        reviewStatus: "unreviewed",
        contentMarkdown: proposedRefinement.proposedMarkdown,
        note: `Refined from ${proposedRefinement.targetVersionName} (${proposedRefinement.workflowLabel})`,
      },
      now,
    );
    const ok = await saveCareer(
      { ...career, cvDrafts: [created, ...career.cvDrafts] },
      `Saved refined CV as "${created.name}"`,
    );
    if (!ok) return;
    setSelectedVersionId(created.id);
    clearUnsavedCvDraft();
    setRecoverableLocalDraft(null);
    setMarkdownDirty(false);
    setProposedRefinement(null);
  }, [proposedRefinement, career, masterDraft, saveCareer, setSelectedVersionId]);

  const handleExportFormat = useCallback(
    async (format: "pdf" | "md" | "html") => {
      const content = activeCvMarkdown;
      if (!content.trim()) {
        feedback.toast("Add CV details before exporting.", { tone: "warning" });
        return;
      }
      const docName = currentTailoredDraft?.name || masterDraft?.name || "Master CV";
      const baseName = docName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      let payloadContent = content;
      if (format === "pdf" || format === "html") {
        payloadContent = exportResumeToAtsHtml(docName, content);
      } else {
        payloadContent = exportResumeToMarkdown(content);
      }

      const res = await window.keet.career.exportFile({
        suggestedName: baseName,
        content: payloadContent,
        format,
      });
      if (!res.cancelled && !res.error) {
        feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
      } else if (res.error) {
        feedback.toast(res.error, { tone: "error" });
      }
    },
    [activeCvMarkdown, currentTailoredDraft, masterDraft],
  );

  const handlePrint = useCallback(async () => {
    const content = activeCvMarkdown;
    if (!content.trim()) {
      feedback.toast("Add CV details before printing.", { tone: "warning" });
      return;
    }
    const docName = currentTailoredDraft?.name || masterDraft?.name || "Master CV";
    const htmlContent = exportResumeToAtsHtml(docName, content);

    const res = await window.keet.career.printCv(htmlContent);
    if (!res.ok && res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  }, [activeCvMarkdown, currentTailoredDraft, masterDraft]);

  const handleUseInLiveInterview = useCallback(() => {
    const activeDraft = currentTailoredDraft ?? (isViewingMaster ? masterDraft : null);
    if (!activeDraft || !activeCvMarkdown.trim()) {
      feedback.toast("Add or import a CV before activating it in a live interview.", { tone: "warning" });
      return;
    }
    const versionId = activeDraft.id;
    const versionName = activeDraft.name || "Master CV";
    const focus = currentTailoredDraft
      ? `${currentTailoredDraft.targetRole || versionName}${currentTailoredDraft.company ? ` @ ${currentTailoredDraft.company}` : ""}`
      : career?.identity.headline || `Live interview using ${versionName}`;
    const instructions = currentTailoredDraft?.jobDescription
      ? `Prioritize evidence aligned with ${versionName}:\n${currentTailoredDraft.jobDescription.slice(0, 1_400)}`
      : `Ground answers in approved ${versionName} experience and verified metrics.`;

    onLoadIntoSessionContext(focus, instructions, {
      sourceCvVersionId: versionId,
      sourceCvName: versionName,
    });
    feedback.toast(`Activated "${versionName}" as your live interview CV.`, {
      tone: "success",
      title: "CV ready for Live Interview",
      dedupeKey: "career:use-in-live",
      action: onOpenLiveInterview
        ? { label: "Open Live Interview", onClick: onOpenLiveInterview }
        : undefined,
    });
  }, [
    activeCvMarkdown,
    currentTailoredDraft,
    isViewingMaster,
    masterDraft,
    career,
    onLoadIntoSessionContext,
    onOpenLiveInterview,
  ]);

  if (!settings || !career) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--color-bg-app)]">
        <div className="animate-pulse-soft w-8 h-8 rounded-full border-3 border-[var(--color-border-subtle)] border-t-[var(--color-accent)]" />
      </div>
    );
  }

  const readiness = isAiReady(settings);

  const sharedWorkflowState = {
    running,
    pendingConsent,
    result,
    run: runWorkflow,
    approveOnce,
    alwaysAllow,
    dismissConsent: () => setPendingConsent(false),
    cancel: cancelWorkflow,
  };

  const masterUpdatedAt = masterDraft?.updatedAt ?? career.updatedAt;
  const confirmedFactsCount =
    career.experience.filter((e) => e.provenance.verification !== "ai-suggested").length +
    career.skills.filter((s) => s.provenance.verification !== "ai-suggested").length +
    career.verifiedMetrics.filter((m) => m.provenance.verification !== "ai-suggested").length;
  const estimateCount = career.verifiedMetrics.filter(
    (m) => m.isEstimate || m.provenance.verification === "user-estimate",
  ).length;
  const pendingCount =
    (career.pendingSuggestions?.length ?? 0) +
    career.experience.filter((e) => e.provenance.verification === "ai-suggested").length +
    career.skills.filter((s) => s.provenance.verification === "ai-suggested").length;

  const isTailoredBehindMaster = Boolean(
    currentTailoredDraft &&
      masterDraft &&
      (currentTailoredDraft.sourceVersionUpdatedAt ?? currentTailoredDraft.createdAt) <
        masterDraft.updatedAt,
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-bg-app)]">
      {/* Consolidated 4-tab Career Navigation */}
      <div
        className="flex items-center justify-between gap-2 border-b border-[var(--color-border-subtle)] px-3 py-2.5 sm:gap-4 sm:px-5"
      >
        <div className="flex gap-1.5 overflow-x-auto sm:gap-3" role="tablist" aria-label="Career workspace sections">
          {CAREER_TABS.map((tab) => (
            <Button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={section === tab.id}
              aria-controls={`v-${tab.id}`}
              id={`career-tab-${tab.id}`}
              variant="ghost"
              size="sm"
              className={`h-[34px] px-3 rounded-[var(--radius-sm)] border transition-colors duration-150 ${
                section === tab.id
                  ? "text-[var(--color-text-primary)] font-medium border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] shadow-sm"
                  : "border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
              }`}
              onClick={() => {
                setResult(null);
                setPendingConsent(false);
                if (tab.id !== "interview-prep") {
                  setExplicitPrepCvId(undefined);
                }
                setSection(tab.id);
              }}
            >
              <span>{tab.label}</span>
              {tab.id === "career-memory" && pendingCount > 0 && (
                <span className="ml-1.5 rounded-full bg-state-warning-soft px-1.5 py-0.5 font-caption2 text-state-warning">
                  {pendingCount}
                </span>
              )}
            </Button>
          ))}
        </div>

        {sessionContext.sourceCvName && (
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <span className="font-caption2 text-[var(--color-text-secondary)]">
              Live CV: <strong className="text-[var(--color-text-primary)] font-medium">{sessionContext.sourceCvName}</strong>
            </span>
            <Button variant="ghost" size="xs" onClick={onOpenLiveInterview ?? onBackToSession}>
              Open Live
            </Button>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 min-w-0 px-3 py-4 sm:px-5 sm:py-5 md:px-7 md:py-6">
        {/* Tab 1: CV Studio */}
        {section === "cv" && (
          <section className="view flex flex-col h-full min-h-0 overflow-y-auto lg:overflow-hidden" id="v-cv" role="tabpanel" aria-labelledby="career-tab-cv">
            {/* CV Studio Toolbar */}
            <div className="flex items-center justify-between gap-3 flex-wrap mb-4 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-title2 font-semibold text-[var(--color-text-primary)] truncate">
                    {proposedRefinement
                      ? `${proposedRefinement.workflowLabel} — ${proposedRefinement.targetVersionName}`
                      : previewOriginalDoc
                        ? previewOriginalDoc.fileName
                        : previewActiveDraft
                          ? previewActiveDraft.name
                          : "No CV added yet"}
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 font-caption2 font-medium ${
                      isHoverPreviewing
                        ? "bg-state-warning-soft text-state-warning border border-state-warning-border"
                        : previewOriginalDoc
                          ? "bg-bg-subtle text-ink-secondary border border-line-subtle"
                          : previewTailoredDraft
                            ? "bg-bg-subtle text-ink-secondary border border-line-subtle"
                            : previewActiveDraft
                              ? "bg-accent-tint text-accent-text"
                              : "bg-bg-subtle text-ink-muted border border-line-subtle"
                    }`}
                  >
                    {isHoverPreviewing
                      ? "Hover preview — click to select"
                      : previewOriginalDoc
                        ? `${previewOriginalDoc.format.toUpperCase()} · Immutable original`
                        : previewTailoredDraft
                          ? previewTailoredDraft.kind === "specialized"
                            ? "Specialized · tailored CV"
                            : "Tailored CV"
                          : previewActiveDraft
                            ? "Master CV · source of truth"
                            : "Empty · add or create CV"}
                  </span>
                  {saving ? (
                    <span className="font-caption2 text-ink-muted">Saving…</span>
                  ) : (
                    <>
                      {saveFailed && (
                        <span className="font-caption2 font-medium text-state-error">Save failed</span>
                      )}
                      {markdownDirty && selectedTarget.kind !== "original" ? (
                        <span className="font-caption2 text-state-warning">Unsaved Markdown edits</span>
                      ) : previewOriginalDoc ? (
                        <span className="font-caption2 text-ink-muted">
                          {previewOriginalDoc.binaryPreserved ? "Original preserved" : "Text copy only"}
                          {(previewOriginalDoc.extractionStatus === "poor" ||
                            previewOriginalDoc.extractionStatus === "needs-review") &&
                            " · Needs review"}
                          {" · Imported "}
                          {formatShortDate(previewOriginalDoc.importedAt)}
                        </span>
                      ) : previewActiveDraft ? (
                        <span className="font-caption2 text-ink-muted">
                          Ready to use · Saved {formatShortDate(previewActiveDraft.updatedAt)}
                        </span>
                      ) : null}
                    </>
                  )}
                </div>
                <p className="font-caption1 text-[var(--color-text-secondary)] mt-0.5 truncate min-h-[18px]">
                  {previewTailoredDraft && (previewTailoredDraft.targetRole || previewTailoredDraft.company)
                    ? `Target: ${[previewTailoredDraft.targetRole, previewTailoredDraft.company].filter(Boolean).join(" @ ")}`
                    : "\u00A0"}
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {selectedTarget.kind !== "original" && !proposedRefinement && (selectedActiveDraft || studioMode === "markdown") && (
                  <SegmentedControl
                    ariaLabel="CV editor mode"
                    size="sm"
                    value={studioMode}
                    onChange={(m) => setStudioMode(m === "markdown" ? "markdown" : "preview")}
                    options={[
                      { value: "preview", label: "Preview" },
                      { value: "markdown", label: "Markdown" },
                    ]}
                  />
                )}
                {selectedActiveDraft && selectedTarget.kind !== "original" && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openImportModal({ replaceDraft: selectedActiveDraft })}
                      disabled={running || saving}
                      title="Upload a newer file to replace this CV in place (keeps history)"
                    >
                      <RefreshCw size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      <span>Replace CV</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSaveFailed(false);
                        setEditCVOpen(true);
                      }}
                      disabled={running}
                    >
                      <Edit size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      <span>Edit sections</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setImproveAIOpen(true)}
                      disabled={running || !readiness.ready}
                    >
                      <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      <span>Improve</span>
                    </Button>
                  </>
                )}
                {selectedActiveDraft && selectedTarget.kind !== "original" && (
                <div className="relative">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setMoreActionsOpen(false);
                      setExportOpen((v) => !v);
                    }}
                    disabled={running}
                    aria-expanded={exportOpen}
                    aria-haspopup="menu"
                  >
                    <Download size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Export</span>
                    <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  </Button>
                  <Popover
                    open={exportOpen}
                    onClose={() => setExportOpen(false)}
                    align="right"
                    widthClass="w-[188px]"
                    ariaLabel="Export CV options"
                    role="menu"
                  >
                    <div className="py-1">
                      <Button
                        type="button"
                        role="menuitem"
                        variant="ghost"
                        size="sm"
                        className="w-full justify-start gap-2"
                        onClick={() => {
                          setExportOpen(false);
                          void handleExportFormat("pdf");
                        }}
                      >
                        <Download size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>Export PDF</span>
                      </Button>
                      <Button
                        type="button"
                        role="menuitem"
                        variant="ghost"
                        size="sm"
                        className="w-full justify-start gap-2"
                        onClick={() => {
                          setExportOpen(false);
                          void handleExportFormat("md");
                        }}
                      >
                        <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>Export Markdown</span>
                      </Button>
                      <Button
                        type="button"
                        role="menuitem"
                        variant="ghost"
                        size="sm"
                        className="w-full justify-start gap-2"
                        onClick={() => {
                          setExportOpen(false);
                          void handleExportFormat("html");
                        }}
                      >
                        <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>Export HTML (ATS)</span>
                      </Button>
                      <Button
                        type="button"
                        role="menuitem"
                        variant="ghost"
                        size="sm"
                        className="w-full justify-start gap-2"
                        onClick={() => {
                          setExportOpen(false);
                          void handlePrint();
                        }}
                      >
                        <Printer size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>Print CV</span>
                      </Button>
                    </div>
                  </Popover>
                </div>
                )}
                {(() => {
                  const activeDraft = selectedActiveDraft;
                  if (!activeDraft || selectedTarget.kind === "original") return null;
                  const historyCount = activeDraft.changeHistory?.length ?? 0;
                  return (
                    <div className="relative">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setExportOpen(false);
                          setMoreActionsOpen((v) => !v);
                        }}
                        disabled={running || saving}
                        aria-expanded={moreActionsOpen}
                        aria-haspopup="menu"
                        aria-label="More CV actions"
                      >
                        <MoreHorizontal size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>More</span>
                      </Button>
                      <Popover
                        open={moreActionsOpen}
                        onClose={() => setMoreActionsOpen(false)}
                        align="right"
                        widthClass="w-[216px]"
                        ariaLabel="More CV actions"
                        role="menu"
                      >
                        <div className="py-1">
                          <Button
                            type="button"
                            role="menuitem"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2"
                            onClick={() => {
                              setMoreActionsOpen(false);
                              openImportModal({ replaceDraft: activeDraft });
                            }}
                            disabled={running || saving}
                          >
                            <RefreshCw size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Replace CV file</span>
                          </Button>
                          {currentTailoredDraft && selectedTarget.kind === "tailored" && (
                            <Button
                              type="button"
                              role="menuitem"
                              variant="ghost"
                              size="sm"
                              className="w-full justify-start gap-2"
                              onClick={() => {
                                setMoreActionsOpen(false);
                                setSyncMasterOpen(true);
                              }}
                              disabled={running || !masterDraft}
                            >
                              <RefreshCw size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                              <span>Sync from Master</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            role="menuitem"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2"
                            onClick={() => {
                              setMoreActionsOpen(false);
                              setSelectedHistoryIdx(0);
                              setHistoryViewMode("preview");
                              setVersionHistoryOpen(true);
                            }}
                          >
                            <RotateCcw size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Version history ({historyCount})</span>
                          </Button>
                          <Button
                            type="button"
                            role="menuitem"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2"
                            onClick={() => {
                              setMoreActionsOpen(false);
                              void handleDuplicateDraft(activeDraft);
                            }}
                            disabled={running || saving}
                          >
                            <Copy size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Duplicate</span>
                          </Button>
                          <Button
                            type="button"
                            role="menuitem"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2"
                            onClick={() => {
                              setMoreActionsOpen(false);
                              openRenameDialog(activeDraft);
                            }}
                            disabled={running || saving}
                          >
                            <Edit size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Rename</span>
                          </Button>
                          <Button
                            type="button"
                            role="menuitem"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2"
                            onClick={() => {
                              setMoreActionsOpen(false);
                              void handleArchiveDraft(activeDraft);
                            }}
                            disabled={running || saving}
                          >
                            <Archive size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Archive</span>
                          </Button>
                          <Button
                            type="button"
                            role="menuitem"
                            variant="ghost"
                            size="sm"
                            className="w-full justify-start gap-2 text-ink-muted hover:text-state-error"
                            onClick={() => {
                              setMoreActionsOpen(false);
                              openDeleteCvDialog(activeDraft);
                            }}
                            disabled={running || saving}
                          >
                            <Trash2 size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Delete</span>
                          </Button>
                        </div>
                      </Popover>
                    </div>
                  );
                })()}
              </div>
            </div>

            {recoverableLocalDraft && !markdownDirty && selectedTarget.kind !== "original" && (
              <div className="mb-3 shrink-0 space-y-2">
                <Notice
                  tone="info"
                  compact
                  title={`Recovered unsaved edits for "${recoverableLocalDraft.draftName}"`}
                  message={`Unsaved Markdown changes from ${formatShortDate(recoverableLocalDraft.savedAt)} were preserved on disk before your last close.`}
                  action={
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setShowRecoveredDraftDiff((v) => !v)}
                      >
                        {showRecoveredDraftDiff ? "Hide diff" : "Review diff"}
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => {
                          setMarkdownDraft(recoverableLocalDraft.contentMarkdown);
                          setMarkdownDirty(true);
                          setStudioMode("markdown");
                          setRecoverableLocalDraft(null);
                          setShowRecoveredDraftDiff(false);
                        }}
                      >
                        Restore draft
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          dirtyDraftRef.current = null;
                          clearUnsavedCvDraft();
                          setRecoverableLocalDraft(null);
                          setShowRecoveredDraftDiff(false);
                        }}
                      >
                        Discard
                      </Button>
                    </div>
                  }
                />
                {showRecoveredDraftDiff && (
                  <div className="rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3">
                    <CareerDiffViewer
                      before={activeCvMarkdown}
                      after={recoverableLocalDraft.contentMarkdown}
                      beforeLabel="Saved version"
                      afterLabel="Recovered edits"
                    />
                  </div>
                )}
              </div>
            )}

            {(() => {
              const activeDraft = currentTailoredDraft ?? masterDraft;
              if (!activeDraft || activeDraft.reviewStatus !== "unreviewed" || previewOriginalDoc) {
                return null;
              }
              return (
                <div className="mb-3 shrink-0">
                  <Notice
                    tone="warning"
                    compact
                    title="Imported CV awaiting review"
                    message={`Extracted from ${activeDraft.sourceDocumentName || "uploaded document"}. Check dates, roles, and numbers before treating this CV as verified.`}
                    action={
                      <Button
                        variant="secondary"
                        size="xs"
                        loading={saving}
                        onClick={() => void handleMarkDraftReviewed(activeDraft)}
                      >
                        Mark as Reviewed
                      </Button>
                    }
                  />
                </div>
              );
            })()}

            {isTailoredBehindMaster && !previewOriginalDoc && (
              <div className="mb-3 shrink-0">
                <Notice
                  tone="warning"
                  compact
                  message="Your Master CV has newer edits since this version was created. Custom tailored edits remain safe until you review and sync."
                  action={
                    <Button variant="secondary" size="xs" onClick={() => setSyncMasterOpen(true)}>
                      Review Sync from Master
                    </Button>
                  }
                />
              </div>
            )}

            {parseWarnings.length > 0 && (
              <div className="mb-3 shrink-0">
                <Notice tone="warning" compact message={Array.from(new Set(parseWarnings)).join(" ")} />
              </div>
            )}

            {/* Studio Grid: Sticky Versions & Originals Sidebar + Unified Document Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-5 flex-1 min-h-0">
              {/* Left Sidebar (supports hover temporary preview + keyboard ArrowUp/ArrowDown + click/Enter selection) */}
              <aside
                data-studio-sidebar="true"
                className="flex flex-col gap-4 lg:max-h-full lg:overflow-y-auto pr-1"
                onMouseLeave={clearHoverPreview}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    clearHoverPreview();
                  }
                }}
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openImportModal()}
                    disabled={running}
                    className="justify-center"
                  >
                    <Upload size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Add CV</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setCreateVersionOpen(true)}
                    disabled={running}
                    className="justify-center"
                  >
                    <Plus size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Tailor CV</span>
                  </Button>
                </div>

                {/* Master CV */}
                <div className="space-y-1.5">
                  <p className="font-caption2 font-medium uppercase tracking-wider text-[var(--color-text-muted)] px-2">
                    Master CV
                  </p>
                  {masterDraft ? (
                    <div
                      className={`group flex items-center gap-1 rounded-[var(--radius-sm)] border transition-colors ${
                        selectedTarget.kind === "master"
                          ? "bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border-[var(--color-accent)] shadow-sm"
                          : hoveredTarget?.kind === "master"
                            ? "bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] border-[var(--color-border-subtle)]"
                            : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)] border-transparent"
                      }`}
                    >
                      <button
                        type="button"
                        data-studio-nav-item="true"
                        aria-pressed={selectedTarget.kind === "master"}
                        onClick={() => requestSelectTarget({ kind: "master" })}
                        onMouseEnter={() => scheduleHoverPreview({ kind: "master" })}
                        onMouseLeave={clearHoverPreview}
                        onFocus={() => scheduleHoverPreview({ kind: "master" })}
                        onKeyDown={(e) => handleSidebarKeyDown(e, { kind: "master" })}
                        className="flex-1 min-w-0 flex items-center gap-2.5 px-3 py-2 text-left"
                      >
                        <FileText size={14} strokeWidth={ICON_STROKE} className="text-[var(--color-text-accent)] shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-body font-medium truncate">{masterDraft.name}</span>
                          <span className="block font-caption2 text-[var(--color-text-muted)] truncate">
                            v{Math.max(1, masterDraft.changeHistory?.length ?? 1)} · {formatShortDate(masterDraft.updatedAt)}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Replace ${masterDraft.name}`}
                        title="Replace Master CV"
                        onClick={() => openImportModal({ replaceDraft: masterDraft })}
                        className="mr-1 p-1 rounded text-ink-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-accent-text transition-opacity"
                      >
                        <RefreshCw size={12} strokeWidth={ICON_STROKE} />
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-3 py-2.5 space-y-2">
                      <p className="font-caption2 text-[var(--color-text-secondary)]">
                        No Master CV yet.
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => openImportModal({ initialTarget: "update-master" })}
                        >
                          <Upload size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
                          <span>Add Master CV</span>
                        </Button>
                        {archivedDrafts.find((d) => d.kind === "master") && (
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              const archivedMaster = archivedDrafts.find((d) => d.kind === "master");
                              if (archivedMaster) void handleRestoreDraft(archivedMaster);
                            }}
                          >
                            <RotateCcw size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
                            <span>Restore</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Tailored / Specialized Versions */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-2">
                    <p className="font-caption2 font-medium uppercase tracking-wider text-[var(--color-text-muted)]">
                      Tailored versions ({tailoredDrafts.length})
                    </p>
                  </div>
                  {tailoredDrafts.length === 0 ? (
                    <p className="px-2 font-caption2 text-[var(--color-text-muted)]">
                      No tailored versions yet. Use Tailor CV to create a role-specific copy.
                    </p>
                  ) : (
                    <div className="space-y-1" role="listbox" aria-label="Tailored CV versions">
                      {tailoredDrafts.map((ver) => {
                        const selected = selectedTarget.kind === "tailored" && selectedTarget.versionId === ver.id;
                        const hovered = hoveredTarget?.kind === "tailored" && hoveredTarget.versionId === ver.id;
                        const behind =
                          masterDraft &&
                          (ver.sourceVersionUpdatedAt ?? ver.createdAt) < masterDraft.updatedAt;
                        return (
                          <div
                            key={ver.id}
                            className={`group flex items-center gap-1 rounded-[var(--radius-sm)] border transition-colors ${
                              selected
                                ? "bg-[var(--color-bg-surface)] border-[var(--color-accent)] shadow-sm"
                                : hovered
                                  ? "bg-[var(--color-bg-hover)] border-[var(--color-border-subtle)]"
                                  : "border-transparent hover:bg-[var(--color-bg-hover)]"
                            }`}
                          >
                            <button
                              type="button"
                              role="option"
                              data-studio-nav-item="true"
                              aria-selected={selected}
                              onClick={() => requestSelectTarget({ kind: "tailored", versionId: ver.id })}
                              onMouseEnter={() => scheduleHoverPreview({ kind: "tailored", versionId: ver.id })}
                              onMouseLeave={clearHoverPreview}
                              onFocus={() => scheduleHoverPreview({ kind: "tailored", versionId: ver.id })}
                              onKeyDown={(e) => handleSidebarKeyDown(e, { kind: "tailored", versionId: ver.id })}
                              className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 text-left"
                            >
                              <FileText size={13} strokeWidth={ICON_STROKE} className="text-ink-muted shrink-0" aria-hidden="true" />
                              <span className="min-w-0 flex-1">
                                <span className="block font-caption1 font-medium text-[var(--color-text-primary)] truncate">
                                  {ver.name}
                                </span>
                                <span className="block font-caption2 text-[var(--color-text-muted)] truncate">
                                  {ver.company || ver.targetRole || (ver.kind === "specialized" ? "Specialized" : "Tailored")}
                                  {behind ? " · Sync available" : ""}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Archive ${ver.name}`}
                              title="Archive version"
                              onClick={() => void handleArchiveDraft(ver)}
                              className="mr-1.5 p-1 rounded text-ink-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-state-warning transition-opacity"
                            >
                              <Archive size={12} strokeWidth={ICON_STROKE} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Original Imported Documents (Immutable) */}
                <div className="space-y-1.5 pt-2 border-t border-[var(--color-border-subtle)]">
                  <p className="font-caption2 font-medium uppercase tracking-wider text-[var(--color-text-muted)] px-2">
                    Original PDFs &amp; Docs ({career.sourceDocuments.length})
                  </p>
                  {career.sourceDocuments.length === 0 ? (
                    <p className="px-2 font-caption2 text-[var(--color-text-muted)]">
                      Imported source files stay preserved read-only here.
                    </p>
                  ) : (
                    <div className="space-y-1" role="listbox" aria-label="Original imported documents">
                      {career.sourceDocuments.map((doc) => {
                        const selected = selectedTarget.kind === "original" && selectedTarget.docId === doc.id;
                        const hovered = hoveredTarget?.kind === "original" && hoveredTarget.docId === doc.id;
                        return (
                          <div
                            key={doc.id}
                            className={`group flex items-center gap-1 rounded-[var(--radius-sm)] border transition-colors ${
                              selected
                                ? "bg-[var(--color-bg-surface)] border-[var(--color-accent)] shadow-sm"
                                : hovered
                                  ? "bg-[var(--color-bg-hover)] border-[var(--color-border-subtle)]"
                                  : "border-transparent hover:bg-[var(--color-bg-hover)]"
                            }`}
                          >
                            <button
                              type="button"
                              role="option"
                              data-studio-nav-item="true"
                              aria-selected={selected}
                              onClick={() => requestSelectTarget({ kind: "original", docId: doc.id })}
                              onMouseEnter={() => scheduleHoverPreview({ kind: "original", docId: doc.id })}
                              onMouseLeave={clearHoverPreview}
                              onFocus={() => scheduleHoverPreview({ kind: "original", docId: doc.id })}
                              onKeyDown={(e) => handleSidebarKeyDown(e, { kind: "original", docId: doc.id })}
                              title={`Preview immutable original ${doc.fileName}`}
                              className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-left"
                            >
                              <Eye size={12} strokeWidth={ICON_STROKE} className="text-ink-muted shrink-0" aria-hidden="true" />
                              <span className="min-w-0 flex-1">
                                <span className="block font-caption1 text-[var(--color-text-primary)] truncate">
                                  {doc.fileName}
                                </span>
                                <span className="block font-caption2 text-[var(--color-text-muted)] truncate">
                                  {doc.format.toUpperCase()} · {doc.binaryPreserved ? "Original preserved" : "Text copy"}
                                  {(doc.extractionStatus === "poor" || doc.extractionStatus === "needs-review") &&
                                    " · Review extraction"}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove original document ${doc.fileName}`}
                              onClick={() => requestRemoveOriginalDocument(doc)}
                              className="mr-1 p-1 rounded text-ink-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-state-error transition-opacity"
                            >
                              <Trash2 size={11} strokeWidth={ICON_STROKE} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Archived Drafts */}
                {archivedDrafts.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[var(--color-border-subtle)]">
                    <button
                      type="button"
                      onClick={() => setShowArchived((v) => !v)}
                      className="w-full flex items-center justify-between px-2 py-1 font-caption2 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                    >
                      <span>Archived ({archivedDrafts.length})</span>
                      <ChevronDown
                        size={12}
                        className={`transition-transform ${showArchived ? "rotate-180" : ""}`}
                      />
                    </button>
                    {showArchived && (
                      <div className="space-y-1">
                        {archivedDrafts.map((arch) => (
                          <div
                            key={arch.id}
                            className="flex items-center justify-between gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 bg-[var(--color-bg-subtle)]"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="block font-caption2 text-ink-secondary truncate">
                                {arch.name}
                              </span>
                              <span className="block font-caption2 text-ink-muted">
                                {arch.kind === "master" ? "Master CV" : "Tailored CV"}
                              </span>
                            </div>
                            <Button variant="ghost" size="xs" onClick={() => void handleRestoreDraft(arch)}>
                              <RotateCcw size={11} />
                              <span>Restore</span>
                            </Button>
                            <button
                              type="button"
                              aria-label={`Delete archived ${arch.name}`}
                              title="Delete permanently"
                              onClick={() => openDeleteCvDialog(arch)}
                              className="p-1 rounded text-ink-muted hover:text-state-error transition-colors"
                            >
                              <Trash2 size={11} strokeWidth={ICON_STROKE} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Quick Cross-Workspace Connection Actions */}
                <div className="pt-2 border-t border-[var(--color-border-subtle)] space-y-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full justify-start gap-2"
                    onClick={() => {
                      const fallbackId = currentTailoredDraft?.id ?? masterDraft?.id;
                      setExplicitPrepCvId(fallbackId);
                      setSection("interview-prep");
                    }}
                    disabled={!selectedActiveDraft || !activeCvMarkdown.trim()}
                  >
                    <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Practise in Interview Prep</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start gap-2"
                    onClick={handleUseInLiveInterview}
                    disabled={!selectedActiveDraft || !activeCvMarkdown.trim()}
                  >
                    <ShieldCheck size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Use in Live Interview</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="w-full justify-start text-ink-muted"
                    onClick={() => setShowProvenance((v) => !v)}
                  >
                    <span>{showProvenance ? "Hide details" : "Show details"}</span>
                  </Button>
                </div>
              </aside>

              {/* Right Main Document Pane */}
              <div className="flex flex-col min-w-0 min-h-0 flex-1 gap-3">
                {showProvenance && (
                  <div className="rounded-lg border border-line-subtle bg-bg-subtle px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="font-caption1 text-ink-secondary flex flex-wrap items-center gap-3">
                      <span>
                        <strong className="text-ink-primary font-medium">{confirmedFactsCount}</strong> confirmed records
                      </span>
                      <span>
                        <strong className="text-ink-primary font-medium">{estimateCount}</strong> user estimates
                      </span>
                      <span className={pendingCount > 0 ? "text-state-warning font-medium" : ""}>
                        <strong>{pendingCount}</strong> pending AI approval
                      </span>
                    </div>
                    <Button variant="ghost" size="xs" onClick={() => setSection("career-memory")}>
                      Manage in Career memory
                    </Button>
                  </div>
                )}

                {proposedRefinement && !isHoverPreviewing ? (
                  <div className="flex flex-col flex-1 min-h-0 gap-3">
                    <div className="rounded-[var(--radius-lg)] border border-[var(--color-accent)] bg-[var(--color-bg-surface)] p-3.5 space-y-2.5 shrink-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Sparkles size={15} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
                          <span className="font-body-strong text-ink-primary">
                            AI Refinement Proposal for {proposedRefinement.targetVersionName}
                          </span>
                          {proposedRefinement.skillUsed && (
                            <span className="rounded-full bg-bg-subtle border border-line-subtle px-2 py-0.5 font-caption2 text-ink-secondary">
                              {proposedRefinement.skillUsed.skillId} (
                              {proposedRefinement.skillUsed.source === "local-skill-file" ? "Local guide" : "Built-in guide"})
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <SegmentedControl
                            ariaLabel="Proposal comparison view"
                            size="sm"
                            value={proposalViewMode}
                            onChange={(v) => setProposalViewMode(v === "diff" ? "diff" : "preview")}
                            options={[
                              { value: "preview", label: "Refined preview" },
                              { value: "diff", label: "Compare changes" },
                            ]}
                          />
                          <Button variant="ghost" size="xs" onClick={() => setProposedRefinement(null)}>
                            Discard
                          </Button>
                          {isMasterProfile(career) && (
                            <Button
                              variant="secondary"
                              size="xs"
                              loading={saving}
                              onClick={() => void handleSaveStagedProposalAsNew()}
                            >
                              Save as New Version
                            </Button>
                          )}
                          <Button
                            variant="primary"
                            size="xs"
                            loading={saving}
                            onClick={() => void handleApplyStagedProposalToSelected()}
                          >
                            <Check size={12} />
                            <span>Apply to {proposedRefinement.targetVersionName}</span>
                          </Button>
                        </div>
                      </div>

                      {proposedRefinement.validationAudit && proposedRefinement.validationAudit.warnings.length > 0 && (
                        <Notice
                          tone="warning"
                          compact
                          message={proposedRefinement.validationAudit.warnings.join(" ")}
                        />
                      )}
                      {proposedRefinement.questions.length > 0 && (
                        <Notice
                          tone="info"
                          compact
                          title="Clarification prompts (kept out of CV document)"
                          message={proposedRefinement.questions.slice(0, 4).join(" · ")}
                        />
                      )}
                    </div>

                    <div className="flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-border-subtle)] rounded-[var(--radius-lg)] p-4 overflow-auto">
                      {proposalViewMode === "diff" ? (
                        <CareerDiffViewer
                          before={proposedRefinement.baseMarkdown}
                          after={proposedRefinement.proposedMarkdown}
                          beforeLabel={`Current: ${proposedRefinement.targetVersionName}`}
                          afterLabel="Proposed AI Refinement"
                        />
                      ) : (
                        <article
                          className="cv-document p-6 rounded-[var(--radius-lg)] shadow-sm mx-auto"
                          style={{
                            width: "100%",
                            maxWidth: "210mm",
                            backgroundColor: "var(--cv-paper-bg)",
                            color: "var(--cv-paper-ink)",
                          }}
                        >
                          <CvDocumentBody markdown={proposedRefinement.proposedMarkdown} />
                        </article>
                      )}
                    </div>
                  </div>
                ) : previewOriginalDoc ? (
                  (() => {
                    const cacheKey = `${previewOriginalDoc.id}:${previewOriginalDoc.sha256 || previewOriginalDoc.importedAt}`;
                    const cached = originalPreviews[cacheKey];
                    const isLoadingDoc = loadingOriginalKey === cacheKey;
                    const showEmbeddedPdf =
                      !isHoverPreviewing &&
                      previewOriginalDoc.format === "pdf" &&
                      Boolean(cached?.blobUrl) &&
                      originalViewMode === "document";
                    return (
                      <div className="flex flex-col flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-border-subtle)] rounded-[var(--radius-lg)] p-4 gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line-subtle shrink-0">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-body-strong text-ink-primary truncate">
                                {previewOriginalDoc.fileName}
                              </span>
                              <span className="rounded-full bg-bg-subtle border border-line-subtle px-2 py-0.5 font-caption2 text-ink-secondary">
                                {previewOriginalDoc.binaryPreserved ? "Immutable Binary Preserved" : "Extracted Excerpt Only"}
                              </span>
                              {previewOriginalDoc.byteSize !== undefined && (
                                <span className="font-caption2 text-ink-muted">
                                  {Math.max(1, Math.round(previewOriginalDoc.byteSize / 1024))} KB
                                </span>
                              )}
                            </div>
                          </div>
                          {!isHoverPreviewing && (
                            <div className="flex items-center gap-2">
                              {previewOriginalDoc.format === "pdf" && cached?.blobUrl && (
                                <SegmentedControl
                                  ariaLabel="Original document view mode"
                                  size="sm"
                                  value={originalViewMode}
                                  onChange={(m) => setOriginalViewMode(m === "text" ? "text" : "document")}
                                  options={[
                                    { value: "document", label: "PDF View" },
                                    { value: "text", label: "Extracted Text" },
                                  ]}
                                />
                              )}
                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => void handlePopOutOriginalDocument(previewOriginalDoc)}
                              >
                                <ExternalLink size={12} strokeWidth={ICON_STROKE} />
                                <span>Pop out window</span>
                              </Button>
                            </div>
                          )}
                        </div>

                        {(previewOriginalDoc.extractionStatus === "poor" ||
                          previewOriginalDoc.extractionStatus === "needs-review") && (
                          <Notice
                            tone={previewOriginalDoc.extractionStatus === "poor" ? "error" : "warning"}
                            compact
                            title={
                              previewOriginalDoc.extractionStatus === "poor"
                                ? "Flagged extraction — original preserved safely"
                                : "Extraction review notes"
                            }
                            message={
                              previewOriginalDoc.qualityIssues?.slice(0, 2).join(" ") ||
                              "Check extracted details against this original file before promoting to Master CV."
                            }
                          />
                        )}

                        {isHoverPreviewing && !cached ? (
                          <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-line-subtle bg-bg-subtle p-4 space-y-2">
                            <p className="font-caption1 text-ink-secondary">
                              Click to open full embedded preview of immutable original {previewOriginalDoc.format.toUpperCase()} document.
                            </p>
                            {previewOriginalDoc.excerpt && (
                              <pre className="whitespace-pre-wrap break-words font-mono font-caption1 text-ink-primary leading-relaxed">
                                {previewOriginalDoc.excerpt.slice(0, 2_400)}
                              </pre>
                            )}
                          </div>
                        ) : isLoadingDoc ? (
                          <div className="flex-1 flex items-center justify-center text-ink-secondary font-body">
                            Loading preserved original document…
                          </div>
                        ) : showEmbeddedPdf && cached?.blobUrl ? (
                          <div className="flex-1 min-h-0 flex flex-col">
                            <iframe
                              title={`Original PDF — ${previewOriginalDoc.fileName}`}
                              src={cached.blobUrl}
                              className="w-full flex-1 min-h-[520px] rounded-md border border-line-subtle bg-white"
                            />
                          </div>
                        ) : (
                          <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-line-subtle bg-bg-subtle p-4">
                            {cached?.error && !cached.textContent ? (
                              <Notice tone="warning" compact message={cached.error} />
                            ) : (
                              <pre className="whitespace-pre-wrap break-words font-mono font-caption1 text-ink-primary leading-relaxed">
                                {cached?.textContent || previewOriginalDoc.excerpt || "No readable text excerpt stored for this file."}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : isHoverPreviewing && previewActiveDraft ? (
                  <div className="flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-accent)]/50 rounded-[var(--radius-lg)] min-w-0 p-4 overflow-auto">
                    <CVRenderer
                      cvDraft={previewActiveDraft}
                      title={previewActiveDraft.name}
                      printMode={false}
                    />
                  </div>
                ) : studioMode === "markdown" ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 min-h-0">
                    <div className="flex flex-col min-h-0 rounded-[var(--radius-lg)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3.5 gap-2.5">
                      <div className="flex items-center justify-between gap-2 shrink-0">
                        <span className="font-caption1 font-medium text-ink-primary">
                          {isViewingMaster
                            ? `${masterDraft?.name || "Master CV"} Markdown`
                            : `${currentTailoredDraft?.name} Markdown`}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {markdownDirty && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                dirtyDraftRef.current = null;
                                clearUnsavedCvDraft();
                                setRecoverableLocalDraft(null);
                                setShowRecoveredDraftDiff(false);
                                setMarkdownDraft(activeCvMarkdown);
                                setMarkdownDirty(false);
                                setParseWarnings([]);
                              }}
                            >
                              Discard
                            </Button>
                          )}
                          <Button
                            variant="primary"
                            size="xs"
                            loading={saving}
                            disabled={(!markdownDirty && !isViewingMaster) || !markdownDraft.trim()}
                            onClick={() => void handleSaveMarkdown()}
                          >
                            <Save size={12} />
                            <span>{isViewingMaster ? "Save Master CV" : "Save Version"}</span>
                          </Button>
                        </div>
                      </div>
                      <Textarea
                        label="CV Markdown editor"
                        aria-label="CV Markdown editor"
                        value={markdownDraft}
                        onChange={(e) => {
                          setMarkdownDraft(e.target.value);
                          setMarkdownDirty(true);
                        }}
                        rows={22}
                        className="flex-1 min-h-[340px] font-mono font-caption1 resize-none"
                        placeholder="# Your Name&#10;**Headline**&#10;&#10;## Summary&#10;..."
                      />
                    </div>
                    <div className="flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-border-subtle)] rounded-[var(--radius-lg)] p-4 overflow-auto">
                      {markdownDraft.trim() ? (
                        <article
                          className="cv-document p-6 rounded-[var(--radius-lg)] shadow-sm mx-auto"
                          style={{
                            width: "100%",
                            maxWidth: "210mm",
                            backgroundColor: "var(--cv-paper-bg)",
                            color: "var(--cv-paper-ink)",
                          }}
                        >
                          <CvDocumentBody markdown={markdownDraft} />
                        </article>
                      ) : selectedActiveDraft ? (
                        <CVRenderer
                          cvDraft={selectedActiveDraft}
                          title={selectedActiveDraft.name}
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center p-6 text-center font-caption1 text-ink-muted">
                          Write or paste your CV in Markdown on the left to preview it here.
                        </div>
                      )}
                    </div>
                  </div>
                ) : !selectedActiveDraft ? (
                  <div className="flex-1 min-h-0 overflow-auto">
                    <EmptyCvStateCard
                      title={
                        career.experience.length > 0 || career.skills.length > 0
                          ? "Your Master CV has not been created yet"
                          : "No CVs in CV Studio yet"
                      }
                      description="Upload a PDF, DOCX, or TXT resume to create your Master CV while keeping the original file untouched read-only, or write it in Markdown."
                      primaryLabel="Upload CV (PDF / DOCX / TXT)"
                      onPrimary={() => openImportModal({ initialTarget: "update-master" })}
                      secondaryLabel="Write Master CV"
                      onSecondary={() => setStudioMode("markdown")}
                      archivedCount={archivedDrafts.length}
                      onRestoreArchived={() => setShowArchived(true)}
                      tertiaryLabel={
                        career.experience.length > 0 || career.skills.length > 0
                          ? "Build from Career Memory"
                          : "Restore Backup"
                      }
                      onTertiary={
                        career.experience.length > 0 || career.skills.length > 0
                          ? () => void handleBuildMasterFromMemory()
                          : () => setSection("backup-sync")
                      }
                    />
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-border-subtle)] rounded-[var(--radius-lg)] min-w-0 p-4 overflow-auto">
                    <CVRenderer
                      cvDraft={selectedActiveDraft}
                      title={selectedActiveDraft.name}
                      printMode={false}
                    />
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Tab 2: Interview Prep */}
        {section === "interview-prep" && (
          <section className="view flex flex-col h-full min-h-0 overflow-auto" id="v-interview-prep" role="tabpanel" aria-labelledby="career-tab-interview-prep">
            <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[24px] w-full max-w-[1280px] shrink-0">
              <div className="flex-1 min-w-0">
                <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">Interview prep</h2>
                <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[68ch]">
                  Choose a Master or tailored CV to prepare talking points, run simulated mock interviews with scored feedback, and review past practice sessions.
                </p>
              </div>
            </div>

            <div className="w-full max-w-[1280px]">
              <InterviewPrepWorkspace
                career={career}
                settings={settings}
                selectedCvVersionId={explicitPrepCvId}
                onSelectCvVersionId={(id) => {
                  setExplicitPrepCvId(id || undefined);
                  if (id) handleSelectVersion(id);
                }}
                onOpenCvStudio={() => setSection("cv")}
                onOpenCareerMemory={() => setSection("career-memory")}
                onImportCv={() => {
                  openImportModal();
                }}
                onSaveCareer={saveCareer}
                onCareerUpdated={setCareer}
                onLoadIntoSessionContext={onLoadIntoSessionContext}
                onOpenAiSettings={onOpenAiSettings}
                onGoToLiveSession={onBackToSession}
                onOpenLiveInterview={onOpenLiveInterview}
                onContinueLiveSession={onContinueLiveSession}
                workflowState={sharedWorkflowState}
              />
            </div>
          </section>
        )}

        {/* Tab 3: Career Memory */}
        {section === "career-memory" && (
          <section className="view flex flex-col h-full min-h-0 overflow-auto" id="v-career-memory" role="tabpanel" aria-labelledby="career-tab-career-memory">
            <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[24px] w-full max-w-[1280px] shrink-0">
              <div className="flex-1 min-w-0">
                <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">Career memory</h2>
                <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[68ch]">
                  Control which confirmed career facts Eave can reference in conversations, review suggested additions, and check where each fact came from.
                </p>
              </div>
            </div>

            <div className="w-full max-w-[1280px]">
              <CareerMemoryPanel
                career={career}
                settings={settings}
                saving={saving}
                onSaveCareer={saveCareer}
                onResetCareer={onResetCareer}
                onOpenCvStudio={() => setSection("cv")}
              />
            </div>
          </section>
        )}

        {/* Tab 4: Backup & Sync */}
        {section === "backup-sync" && (
          <section className="view flex flex-col h-full min-h-0 overflow-auto" id="v-backup-sync" role="tabpanel" aria-labelledby="career-tab-backup-sync">
            <div className="w-full max-w-[1280px]">
              <BackupSyncPanel
                career={career}
                saving={saving}
                onBackupRestored={handleBackupRestored}
                onSaveCareer={saveCareer}
                onResetCareer={onResetCareer}
                onNavigateToMemory={() => setSection("career-memory")}
              />
            </div>
          </section>
        )}
      </div>

      {/* Modals */}
      <EditCVPanel
        career={career}
        cvDraft={currentTailoredDraft}
        isOpen={editCVOpen}
        onClose={() => setEditCVOpen(false)}
        onSave={handleEditCVSave}
        onCancel={() => setEditCVOpen(false)}
        aiReady={readiness.ready}
        running={running}
        saving={saving}
      />

      <CvImportModal
        isOpen={importModalOpen}
        career={career}
        settings={settings}
        saving={saving}
        resumeStagingId={resumeImport.stagingId}
        resumeMode={resumeImport.mode}
        replaceTargetDraft={replaceTargetDraft}
        initialTarget={importInitialTarget}
        onCompleted={handleImportCompleted}
        onClose={() => {
          setImportModalOpen(false);
          setReplaceTargetDraft(null);
          setImportInitialTarget(undefined);
          setResumeImport({});
        }}
        onSaveCareer={saveCareer}
      />

      <CreateVersionPanel
        career={career}
        masterMd={masterMd()}
        isOpen={createVersionOpen}
        saving={saving}
        onClose={() => setCreateVersionOpen(false)}
        onSaveCareer={handleCreateVersionSave}
        workflowState={sharedWorkflowState}
        aiReady={readiness.ready}
      />

      <ImproveWithAIPanel
        career={career}
        cvDraft={currentTailoredDraft}
        sourceMarkdown={markdownDirty && selectedTarget.kind !== "original" ? markdownDraft : activeCvMarkdown}
        sourceVersionId={currentTailoredDraft?.id ?? masterDraft?.id ?? "master"}
        sourceVersionName={currentTailoredDraft?.name || "Master CV"}
        isOpen={improveAIOpen}
        saving={saving}
        onClose={() => setImproveAIOpen(false)}
        onSaveCareer={saveCareer}
        onStageProposalInPreview={(proposal) => {
          setProposedRefinement(proposal);
          setProposalViewMode("preview");
        }}
        workflowState={sharedWorkflowState}
        aiReady={readiness.ready}
      />

      <Dialog
        open={pendingSwitchTarget !== null}
        onClose={() => setPendingSwitchTarget(null)}
        title="Unsaved CV Markdown changes"
        description={`You have unsaved edits in "${isViewingMaster ? "Master CV" : currentTailoredDraft?.name || "current draft"}". Save them or discard before switching documents?`}
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setPendingSwitchTarget(null)}
            >
              Keep editing
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                dirtyDraftRef.current = null;
                clearUnsavedCvDraft();
                setRecoverableLocalDraft(null);
                setShowRecoveredDraftDiff(false);
                if (pendingSwitchTarget) commitTargetSelection(pendingSwitchTarget);
              }}
            >
              Discard changes
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              onClick={() => {
                const target = pendingSwitchTarget;
                void handleSaveMarkdown().then((ok) => {
                  if (ok && target) commitTargetSelection(target);
                });
              }}
            >
              Save &amp; switch
            </Button>
          </>
        }
      />

      <SyncFromMasterModal
        isOpen={syncMasterOpen}
        career={career}
        draft={currentTailoredDraft}
        masterMd={masterMd()}
        masterUpdatedAt={masterUpdatedAt}
        aiReady={readiness.ready}
        saving={saving}
        workflowState={sharedWorkflowState}
        onClose={() => setSyncMasterOpen(false)}
        onSaveCareer={saveCareer}
      />

      {/* Rename CV Dialog */}
      <Dialog
        open={renameTargetDraft !== null}
        onClose={() => setRenameTargetDraft(null)}
        title={`Rename "${renameTargetDraft?.name || "CV"}"`}
        description="Give this CV version a clear name for Interview Prep and Live Interview selection."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setRenameTargetDraft(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              disabled={!renameDraftValue.trim()}
              onClick={() => void handleConfirmRename()}
            >
              Save name
            </Button>
          </>
        }
      >
        <div className="py-1">
          <Input
            label="CV name"
            value={renameDraftValue}
            onChange={(e) => setRenameDraftValue(e.target.value)}
            placeholder="e.g., Master Engineering CV"
          />
        </div>
      </Dialog>

      {/* Safe CV Deletion & Snapshot Impact Dialog */}
      <Dialog
        open={deleteCvModal !== null}
        onClose={() => setDeleteCvModal(null)}
        title={`Delete "${deleteCvModal?.draft.name || "CV"}"?`}
        description={
          deleteCvModal?.impact.blockReason ||
          (deleteCvModal?.impact.isMasterCv
            ? "Removes Master CV from CV Studio. Existing tailored CVs, Career Memory facts, original uploaded files, and past interviews stay intact."
            : "Deletes this tailored CV from CV Studio. Original uploaded files and past interviews stay intact.")
        }
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setDeleteCvModal(null)}
            >
              Cancel
            </Button>
            {deleteCvModal && deleteCvModal.draft.status !== "archived" && (
              <Button
                variant="secondary"
                size="sm"
                loading={saving}
                disabled={!deleteCvModal.impact.canDeleteSafely}
                onClick={() => {
                  const targetDraft = deleteCvModal.draft;
                  setDeleteCvModal(null);
                  void handleArchiveDraft(targetDraft);
                }}
              >
                <Archive size={13} strokeWidth={ICON_STROKE} />
                <span>Archive instead</span>
              </Button>
            )}
            <Button
              variant="destructive"
              size="sm"
              loading={saving}
              disabled={!deleteCvModal?.impact.canDeleteSafely}
              onClick={() => void handleConfirmDeleteCv()}
            >
              Delete CV
            </Button>
          </>
        }
      >
        {deleteCvModal && (
          <div className="space-y-3 py-1">
            {deleteCvModal.impact.isLastUsableCv && (
              <Notice
                tone="warning"
                compact
                title="Last usable CV"
                message="Deleting this leaves no usable CV in CV Studio. Future interviews will require uploading a CV or explicitly using Verified Career Memory only."
              />
            )}
            <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-1 font-caption1 text-ink-secondary">
              <div>Tailored versions based on this CV: {deleteCvModal.impact.childDraftIds.length}</div>
              <div>Saved interview setups referencing this CV: {deleteCvModal.impact.linkedConfigIds.length}</div>
              <div>Interview Practice sessions referencing this CV: {deleteCvModal.impact.linkedPracticeSessionIds.length}</div>
              <div>Live Interview sessions referencing this CV: {deleteCvModal.impact.linkedLiveSessionIds.length}</div>
            </div>
            {(deleteCvModal.impact.historicalPracticeCount > 0 ||
              deleteCvModal.impact.historicalLiveCount > 0) && (
              <div className="space-y-1.5">
                <div className="font-caption1 font-medium text-ink-primary">
                  Saved CV text in past interview reports
                </div>
                <label className="flex items-start gap-2 font-caption2 text-ink-secondary cursor-pointer">
                  <input
                    type="radio"
                    checked={purgeSnapshotsOnDelete}
                    onChange={() => setPurgeSnapshotsOnDelete(true)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-ink-primary">Delete CV &amp; remove saved CV text</strong> from past session reports (keeps role details, Q&amp;A, and scores).
                  </span>
                </label>
                <label className="flex items-start gap-2 font-caption2 text-ink-secondary cursor-pointer">
                  <input
                    type="radio"
                    checked={!purgeSnapshotsOnDelete}
                    onChange={() => setPurgeSnapshotsOnDelete(false)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-ink-primary">Delete CV from Studio only</strong> (keep CV text readable inside past reports).
                  </span>
                </label>
              </div>
            )}
          </div>
        )}
      </Dialog>

      {/* CV Version History & Snapshot Restore Dialog */}
      {(() => {
        const activeDraft = selectedActiveDraft;
        const snapshots = activeDraft
          ? [...(activeDraft.changeHistory ?? [])].slice().reverse()
          : [];
        const selectedSnapshot = snapshots[selectedHistoryIdx] ?? snapshots[0] ?? null;
        return (
          <Dialog
            open={versionHistoryOpen && Boolean(activeDraft)}
            onClose={() => setVersionHistoryOpen(false)}
            title={`Version history — ${activeDraft?.name || "Master CV"}`}
            description="Every save records a snapshot locally. Restoring an earlier copy preserves the current CV in history."
            widthClass="max-w-4xl"
            footer={
              <>
                <Button
                  data-dialog-safe="true"
                  variant="ghost"
                  size="sm"
                  onClick={() => setVersionHistoryOpen(false)}
                >
                  Close
                </Button>
                {activeDraft && selectedSnapshot && (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={saving}
                    disabled={selectedSnapshot.contentMarkdown === activeCvMarkdown}
                    onClick={() =>
                      void handleRestoreHistorySnapshot(
                        activeDraft,
                        selectedSnapshot.contentMarkdown,
                        selectedSnapshot.savedAt,
                      )
                    }
                  >
                    <RotateCcw size={13} strokeWidth={ICON_STROKE} />
                    <span>Restore this version</span>
                  </Button>
                )}
              </>
            }
          >
            {snapshots.length === 0 ? (
              <Notice
                tone="info"
                compact
                message="No saved snapshots recorded yet. Edit and save this CV to start building version history."
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
                <div className="max-h-[380px] space-y-1.5 overflow-y-auto pr-1" role="listbox" aria-label="Saved CV snapshots">
                  {snapshots.map((snap, idx) => {
                    const active = idx === (snapshots[selectedHistoryIdx] ? selectedHistoryIdx : 0);
                    return (
                      <button
                        key={snap.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => setSelectedHistoryIdx(idx)}
                        className={`w-full rounded-md border px-2.5 py-2 text-left transition-colors ${
                          active
                            ? "border-accent bg-bg-surface text-ink-primary"
                            : "border-line-subtle bg-bg-subtle text-ink-secondary hover:text-ink-primary"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-caption1 font-medium truncate">
                            {idx === 0 ? "Latest saved" : formatShortDate(snap.savedAt)}
                          </span>
                          <span className="font-caption2 text-ink-muted shrink-0">
                            {snap.contentMarkdown.split("\n").length} lines
                          </span>
                        </div>
                        <div className="truncate font-caption2 text-ink-muted">
                          {snap.note || "Saved snapshot"} · {formatShortDate(snap.savedAt)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selectedSnapshot && (
                  <div className="flex min-h-0 flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-caption1 text-ink-secondary">
                        Saved {formatShortDate(selectedSnapshot.savedAt)} — {selectedSnapshot.note || "Saved snapshot"}
                      </span>
                      <SegmentedControl
                        ariaLabel="Version snapshot view"
                        size="sm"
                        value={historyViewMode}
                        onChange={(v) => setHistoryViewMode(v === "diff" ? "diff" : "preview")}
                        options={[
                          { value: "preview", label: "Preview" },
                          { value: "diff", label: "Compare with current" },
                        ]}
                      />
                    </div>
                    <div className="max-h-[340px] overflow-y-auto rounded-lg border border-line-subtle bg-bg-surface p-3.5">
                      {historyViewMode === "diff" ? (
                        <CareerDiffViewer
                          before={activeCvMarkdown}
                          after={selectedSnapshot.contentMarkdown}
                          beforeLabel="Current CV"
                          afterLabel={`Snapshot (${formatShortDate(selectedSnapshot.savedAt)})`}
                        />
                      ) : (
                        <article
                          className="cv-document p-4 rounded-md mx-auto"
                          style={{
                            backgroundColor: "var(--cv-paper-bg)",
                            color: "var(--cv-paper-ink)",
                          }}
                        >
                          <CvDocumentBody markdown={selectedSnapshot.contentMarkdown} />
                        </article>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Dialog>
        );
      })()}

      {/* Safe Original Document Removal Dialog */}
      <Dialog
        open={removeOrigModal !== null}
        onClose={() => setRemoveOrigModal(null)}
        title={`Remove original file "${removeOrigModal?.doc.fileName || ""}"?`}
        description="Removing this preserved binary frees local disk storage and disables original PDF/DOCX preview. Any editable Master or tailored CV drafts already created from it remain intact in CV Studio."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setRemoveOrigModal(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={saving}
              onClick={() => {
                if (removeOrigModal) void handleRemoveOriginalDocument(removeOrigModal.doc);
              }}
            >
              Remove original file
            </Button>
          </>
        }
      >
        {removeOrigModal && removeOrigModal.impact.linkedDraftsFromOriginalNames.length > 0 && (
          <Notice
            tone="info"
            compact
            message={`Derived CV drafts kept safely: ${removeOrigModal.impact.linkedDraftsFromOriginalNames.join(", ")}`}
          />
        )}
      </Dialog>
    </div>
  );
}
