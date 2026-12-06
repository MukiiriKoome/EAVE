import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  archiveResumeVersion,
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
  createResumeVersion,
  isMasterProfile,
  restoreResumeVersion,
  updateResumeVersionWithHistory,
  type CareerProfileUnion,
  type MasterCVDraft,
  type MasterProfile,
  type MasterSourceDocument,
} from "@shared/career";
import { mergeParsedCvIntoMasterProfile, parseCvMarkdown } from "@shared/cvMarkdown";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import { isAiReady } from "../lib/readiness";
import {
  Archive,
  Check,
  ChevronDown,
  Download,
  Edit,
  ExternalLink,
  Eye,
  FileText,
  ICON_STROKE,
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
import { Button, Dialog, Notice, Popover, SegmentedControl, Textarea } from "../components/ui";
import { CareerMemoryPanel } from "./CareerMemoryPanel";
import { InterviewPrepWorkspace } from "./InterviewPrepWorkspace";
import { CVRenderer, CvDocumentBody, getMasterProfile } from "./CVRenderer";
import { EditCVPanel } from "./EditCVPanel";
import { CreateVersionPanel } from "./CreateVersionPanel";
import { ImproveWithAIPanel, type CvRefinementProposal } from "./ImproveWithAIPanel";
import { BackupSyncPanel } from "./BackupSyncPanel";
import { CvImportModal } from "./CvImportModal";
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
}

interface Props {
  initialNavigation?: CareerNavigationTarget;
  onOpenAiSettings: () => void;
  onBackToSession: () => void;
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
  onLoadIntoSessionContext,
  onResetCareer,
}: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const sessionContext = useStore((s) => s.sessionContext);

  const [career, setCareer] = useState<CareerProfileUnion | null>(null);
  const [section, setSection] = useState<CareerSection>(initialNavigation?.section ?? "cv");
  const [saving, setSaving] = useState(false);

  // CV Studio state: explicit separation of selection, hover preview, editing, and AI proposal
  const [selectedTarget, setSelectedTarget] = useState<StudioDocumentTarget>({ kind: "master" });
  const [hoveredTarget, setHoveredTarget] = useState<StudioDocumentTarget | null>(null);
  const [pendingSwitchTarget, setPendingSwitchTarget] = useState<StudioDocumentTarget | null>(null);
  const [studioMode, setStudioMode] = useState<"preview" | "markdown">("preview");
  const [originalViewMode, setOriginalViewMode] = useState<"document" | "text">("document");
  const [markdownDraft, setMarkdownDraft] = useState<string>("");
  const [markdownDirty, setMarkdownDirty] = useState(false);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [showProvenance, setShowProvenance] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  // Embedded original document preview cache (revoked on eviction/unmount, never re-parses PDFs on hover)
  const originalPreviewCacheRef = useRef<Map<string, CachedOriginalPreview>>(new Map());
  const [originalPreviews, setOriginalPreviews] = useState<Record<string, CachedOriginalPreview>>({});
  const [loadingOriginalKey, setLoadingOriginalKey] = useState<string | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  // Staged AI refinement proposal for right-hand preview review
  const [proposedRefinement, setProposedRefinement] = useState<CvRefinementProposal | null>(null);
  const [proposalViewMode, setProposalViewMode] = useState<"preview" | "diff">("preview");

  // Backward-compatible string helper for existing downstream components (e.g. Interview Prep)
  const selectedVersionId =
    selectedTarget.kind === "tailored" ? selectedTarget.versionId : "master";
  const setSelectedVersionId = useCallback((id: string): void => {
    setSelectedTarget(id === "master" ? { kind: "master" } : { kind: "tailored", versionId: id });
  }, []);

  // Modals / Popovers
  const [editCVOpen, setEditCVOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(
    Boolean(initialNavigation?.openImportSeq),
  );
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [improveAIOpen, setImproveAIOpen] = useState(false);
  const [syncMasterOpen, setSyncMasterOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const lastHandledImportSeqRef = useRef<number>(initialNavigation?.openImportSeq ?? 0);
  useEffect(() => {
    if (initialNavigation?.section) {
      setSection(initialNavigation.section);
    }
    if (
      initialNavigation?.openImportSeq &&
      initialNavigation.openImportSeq !== lastHandledImportSeqRef.current
    ) {
      lastHandledImportSeqRef.current = initialNavigation.openImportSeq;
      setSection("cv");
      setImportModalOpen(true);
    }
  }, [initialNavigation]);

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
    async (next: CareerProfileUnion, toastMsg?: string): Promise<void> => {
      setSaving(true);
      try {
        const persisted = await window.keet.career.save(next);
        setCareer(persisted);
        if (toastMsg) {
          feedback.toast(toastMsg, { tone: "success", dedupeKey: `career:${toastMsg}` });
        }
      } catch (err) {
        feedback.toast(
          err instanceof Error ? err.message : "Could not save career records locally.",
          { tone: "error" },
        );
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const handleBackupRestored = useCallback(
    (restored: CareerProfileUnion, toastMsg?: string): void => {
      setCareer(restored);
      setMarkdownDirty(false);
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
    } as CareerProfileUnion).then(() => executeWorkflow({ ...pending, userConfirmedExternalSend: true }));
  }, [career, saveCareer, executeWorkflow]);

  const masterProfile = useMemo(() => (career ? getMasterProfile(career) : null), [career]);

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

  const masterMd = useCallback(() => {
    if (!career) return "";
    if (masterDraft?.contentMarkdown?.trim()) {
      return masterDraft.contentMarkdown;
    }
    return composeMasterResumeMarkdown(career);
  }, [career, masterDraft]);

  const activeCvMarkdown = useMemo(() => {
    if (!career) return "";
    if (currentTailoredDraft) return currentTailoredDraft.contentMarkdown;
    return masterMd();
  }, [career, currentTailoredDraft, masterMd]);

  // Keep inline markdown draft synced ONLY with the pinned editing target (never hover preview)
  useEffect(() => {
    if (!markdownDirty && selectedTarget.kind !== "original") {
      setMarkdownDraft(activeCvMarkdown);
    }
  }, [activeCvMarkdown, markdownDirty, selectedTarget.kind]);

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
      if (target.kind === "original") {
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
  const handleSaveMarkdown = useCallback(async (): Promise<void> => {
    if (!career || !isMasterProfile(career)) return;
    const now = Date.now();
    if (isViewingMaster) {
      const parsed = parseCvMarkdown(markdownDraft);
      const merged = mergeParsedCvIntoMasterProfile(career, parsed, { now });
      setParseWarnings(merged.warnings);
      const existingMaster = merged.profile.cvDrafts.find(
        (v) => v.kind === "master" && v.status !== "archived",
      );
      const nextMasterDraft: MasterCVDraft = existingMaster
        ? updateResumeVersionWithHistory(existingMaster, markdownDraft, "Edited Master CV Markdown")
        : createResumeVersion(
            {
              name: "Master CV",
              kind: "master",
              targetRole: merged.profile.identity.headline || merged.profile.targetRoles[0] || "General",
              status: "ready",
              contentMarkdown: markdownDraft,
              note: "Created Master CV Markdown",
            },
            now,
          );
      const remaining = merged.profile.cvDrafts.filter((v) => v.id !== nextMasterDraft.id);
      await saveCareer(
        {
          ...merged.profile,
          cvDrafts: [nextMasterDraft, ...remaining],
        },
        parsed.confidence === "low"
          ? "Saved Master CV Markdown (structured records kept intact)"
          : "Saved Master CV & updated structured records",
      );
      setMarkdownDirty(false);
      return;
    }

    if (currentTailoredDraft) {
      const updatedTailored = updateResumeVersionWithHistory(
        currentTailoredDraft,
        markdownDraft,
        "Edited tailored version Markdown",
      );
      const drafts = career.cvDrafts.map((v) =>
        v.id === updatedTailored.id ? updatedTailored : v,
      );
      await saveCareer(
        { ...career, cvDrafts: drafts },
        `Saved "${updatedTailored.name}"`,
      );
      setMarkdownDirty(false);
    }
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
    ) => {
      if (!career || !isMasterProfile(career)) return;
      if (updatedDraft === "master" || updatedDraft.kind === "master") {
        const existingMaster = career.cvDrafts.find(
          (v) => v.kind === "master" && v.status !== "archived",
        );
        const nextMasterDraft: MasterCVDraft = existingMaster
          ? updateResumeVersionWithHistory(existingMaster, markdown, "Updated in section editor")
          : updatedDraft === "master"
            ? createResumeVersion({
                name: "Master CV",
                kind: "master",
                targetRole: masterFields?.identity.headline || career.identity.headline || "General",
                status: "ready",
                contentMarkdown: markdown,
                note: "Created in section editor",
              })
            : updatedDraft;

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
        await saveCareer(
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
              v.id === updatedDraft.id ? { ...updatedDraft, contentMarkdown: markdown } : v,
            )
          : [updatedDraft, ...career.cvDrafts];
        setSelectedVersionId(updatedDraft.id);
        await saveCareer({ ...career, cvDrafts: drafts }, `Saved "${updatedDraft.name}"`);
      }
      setMarkdownDirty(false);
      setEditCVOpen(false);
    },
    [career, saveCareer, setSelectedVersionId],
  );

  const handleCreateVersionSave = useCallback(
    async (next: CareerProfileUnion, toastMsg?: string) => {
      await saveCareer(next, toastMsg);
      if (isMasterProfile(next) && next.cvDrafts.length > 0) {
        const newestTailored = next.cvDrafts.find((v) => v.kind !== "master" && v.status !== "archived");
        if (newestTailored) setSelectedVersionId(newestTailored.id);
      }
      setCreateVersionOpen(false);
    },
    [saveCareer, setSelectedVersionId],
  );

  const handleArchiveDraft = useCallback(
    async (draft: MasterCVDraft) => {
      if (!career || !isMasterProfile(career)) return;
      const archived = archiveResumeVersion(draft);
      const nextDrafts = career.cvDrafts.map((d) => (d.id === draft.id ? archived : d));
      if (selectedVersionId === draft.id) {
        setSelectedVersionId("master");
      }
      await saveCareer({ ...career, cvDrafts: nextDrafts }, `Archived "${draft.name}"`);
    },
    [career, selectedVersionId, saveCareer, setSelectedVersionId],
  );

  const handleRestoreDraft = useCallback(
    async (draft: MasterCVDraft) => {
      if (!career || !isMasterProfile(career)) return;
      const restored = restoreResumeVersion(draft);
      const nextDrafts = career.cvDrafts.map((d) => (d.id === draft.id ? restored : d));
      setSelectedVersionId(restored.id);
      await saveCareer({ ...career, cvDrafts: nextDrafts }, `Restored "${draft.name}"`);
    },
    [career, saveCareer, setSelectedVersionId],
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

  const handleRemoveOriginalDocument = useCallback(
    async (doc: MasterSourceDocument) => {
      if (!career) return;
      if (doc.storedFileId) {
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
      }
      const nextDocs = career.sourceDocuments.filter((d) => d.id !== doc.id);
      await saveCareer(
        { ...career, sourceDocuments: nextDocs } as CareerProfileUnion,
        `Removed "${doc.fileName}"`,
      );
    },
    [career, selectedTarget, saveCareer],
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
      await saveCareer(
        { ...career, cvDrafts: [nextMaster, ...remaining] },
        "Applied AI refinements to Master CV",
      );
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
    await saveCareer(
      { ...career, cvDrafts: career.cvDrafts.map((v) => (v.id === updated.id ? updated : v)) },
      `Applied AI refinements to "${updated.name}"`,
    );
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
        contentMarkdown: proposedRefinement.proposedMarkdown,
        note: `Refined from ${proposedRefinement.targetVersionName} (${proposedRefinement.workflowLabel})`,
      },
      now,
    );
    await saveCareer(
      { ...career, cvDrafts: [created, ...career.cvDrafts] },
      `Saved refined CV as "${created.name}"`,
    );
    setSelectedTarget({ kind: "tailored", versionId: created.id });
    setMarkdownDirty(false);
    setProposedRefinement(null);
  }, [proposedRefinement, career, masterDraft, saveCareer]);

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
        const { exportResumeToAtsHtml } = await import("@shared/careerLocalAnalysis");
        payloadContent = exportResumeToAtsHtml(docName, content);
      } else {
        const { exportResumeToMarkdown } = await import("@shared/careerLocalAnalysis");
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
    const { exportResumeToAtsHtml } = await import("@shared/careerLocalAnalysis");
    const htmlContent = exportResumeToAtsHtml(docName, content);

    const printWindow = window.open("", "_blank", "width=800,height=1000");
    if (!printWindow) {
      feedback.toast("Please allow popups to print", { tone: "warning" });
      return;
    }
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.focus();
    printWindow.onload = () => printWindow.print();
  }, [activeCvMarkdown, currentTailoredDraft, masterDraft]);

  const handleUseInLiveInterview = useCallback(() => {
    if (!activeCvMarkdown.trim()) {
      feedback.toast("Add or import a CV before activating it in a live interview.", { tone: "warning" });
      return;
    }
    const versionId = currentTailoredDraft?.id ?? masterDraft?.id ?? "master";
    const versionName = currentTailoredDraft?.name || "Master CV";
    const focus = currentTailoredDraft
      ? `${currentTailoredDraft.targetRole || versionName}${currentTailoredDraft.company ? ` @ ${currentTailoredDraft.company}` : ""}`
      : career?.identity.headline || "Live interview using Master CV";
    const instructions = currentTailoredDraft?.jobDescription
      ? `Prioritize evidence aligned with ${versionName}:\n${currentTailoredDraft.jobDescription.slice(0, 1_400)}`
      : `Ground answers in approved ${versionName} experience and verified metrics.`;

    onLoadIntoSessionContext(focus, instructions, {
      sourceCvVersionId: versionId,
      sourceCvName: versionName,
    });
    feedback.toast(`Activated "${versionName}" for Live Interview`, { tone: "success" });
  }, [activeCvMarkdown, currentTailoredDraft, masterDraft, career, onLoadIntoSessionContext]);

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
    <div className="flex h-full flex-col bg-[var(--color-bg-app)]">
      {/* Consolidated 4-tab Career Navigation */}
      <div
        className="flex items-center justify-between gap-4 border-b border-[var(--color-border-subtle)] px-[20px] py-2.5"
      >
        <div className="flex gap-[22px] overflow-x-auto" role="tablist" aria-label="Career workspace sections">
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
              className={`h-[36px] px-2.5 border-b-2 border-transparent rounded-t-[var(--radius-sm)] transition-all duration-150 ${
                section === tab.id
                  ? "text-[var(--color-text-primary)] font-medium border-[var(--color-accent)] bg-[var(--color-bg-surface)] shadow-sm"
                  : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
              }`}
              onClick={() => {
                setResult(null);
                setPendingConsent(false);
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
            <Button variant="ghost" size="xs" onClick={onBackToSession}>
              Open Live
            </Button>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 px-[20px] py-[20px] md:px-[32px] md:py-[24px]">
        {/* Tab 1: CV Studio */}
        {section === "cv" && (
          <section className="view flex flex-col h-full min-h-0" id="v-cv" role="tabpanel" aria-labelledby="career-tab-cv">
            {/* CV Studio Toolbar */}
            <div className="flex items-center justify-between gap-3 flex-wrap mb-4 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-title2 font-semibold text-[var(--color-text-primary)] truncate">
                    {proposedRefinement
                      ? `${proposedRefinement.workflowLabel} — ${proposedRefinement.targetVersionName}`
                      : previewOriginalDoc
                        ? previewOriginalDoc.fileName
                        : previewTailoredDraft
                          ? previewTailoredDraft.name
                          : "Master CV"}
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 font-caption2 font-medium ${
                      isHoverPreviewing
                        ? "bg-state-warning-soft text-state-warning border border-state-warning-border"
                        : previewOriginalDoc
                          ? "bg-bg-subtle text-ink-secondary border border-line-subtle"
                          : previewTailoredDraft
                            ? "bg-bg-subtle text-ink-secondary border border-line-subtle"
                            : "bg-accent-tint text-accent-text"
                    }`}
                  >
                    {isHoverPreviewing
                      ? "Hover preview — click to select"
                      : previewOriginalDoc
                        ? `${previewOriginalDoc.format.toUpperCase()} · Immutable original`
                        : previewTailoredDraft
                          ? previewTailoredDraft.kind === "specialized"
                            ? "Specialized · derived from Master"
                            : "Tailored · derived from Master"
                          : "Master source of truth"}
                  </span>
                  {saving ? (
                    <span className="font-caption2 text-ink-muted">Saving…</span>
                  ) : markdownDirty && selectedTarget.kind !== "original" ? (
                    <span className="font-caption2 text-state-warning">Unsaved Markdown edits</span>
                  ) : !previewOriginalDoc ? (
                    <span className="font-caption2 text-ink-muted">
                      Saved {formatShortDate((previewTailoredDraft?.updatedAt ?? masterUpdatedAt))}
                    </span>
                  ) : (
                    <span className="font-caption2 text-ink-muted">
                      Imported {formatShortDate(previewOriginalDoc.importedAt)}
                    </span>
                  )}
                </div>
                {previewTailoredDraft && (previewTailoredDraft.targetRole || previewTailoredDraft.company) && (
                  <p className="font-caption1 text-[var(--color-text-secondary)] mt-0.5 truncate">
                    Target: {[previewTailoredDraft.targetRole, previewTailoredDraft.company].filter(Boolean).join(" @ ")}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {selectedTarget.kind !== "original" && !proposedRefinement && (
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
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditCVOpen(true)}
                  disabled={running || selectedTarget.kind === "original"}
                >
                  <Edit size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Edit sections</span>
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setImportModalOpen(true)} disabled={running}>
                  <Upload size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Import CV</span>
                </Button>
                {currentTailoredDraft && selectedTarget.kind === "tailored" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSyncMasterOpen(true)}
                    disabled={running}
                  >
                    <RefreshCw size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Sync from Master</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setImproveAIOpen(true)}
                  disabled={running || !readiness.ready || selectedTarget.kind === "original"}
                >
                  <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Improve</span>
                </Button>
                <div className="relative">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setExportOpen((v) => !v)}
                    disabled={running || selectedTarget.kind === "original"}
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
                <Button variant="primary" size="sm" onClick={() => setCreateVersionOpen(true)} disabled={running}>
                  <Plus size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>New version</span>
                </Button>
              </div>
            </div>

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
                <Notice tone="warning" compact message={parseWarnings.join(" ")} />
              </div>
            )}

            {/* Studio Grid: Sticky Versions & Originals Sidebar + Unified Document Workspace */}
            <div className="grid grid-cols-1 md:grid-cols-[256px_minmax(0,1fr)] gap-6 flex-1 min-h-0">
              {/* Left Sidebar (supports hover temporary preview + keyboard ArrowUp/ArrowDown + click/Enter selection) */}
              <aside
                data-studio-sidebar="true"
                className="flex flex-col gap-4 md:max-h-full md:overflow-y-auto pr-1"
                onMouseLeave={clearHoverPreview}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    clearHoverPreview();
                  }
                }}
              >
                {/* Master CV */}
                <div className="space-y-1.5">
                  <p className="font-caption2 font-medium uppercase tracking-wider text-[var(--color-text-muted)] px-2">
                    Master CV
                  </p>
                  <button
                    type="button"
                    data-studio-nav-item="true"
                    aria-pressed={selectedTarget.kind === "master"}
                    onClick={() => requestSelectTarget({ kind: "master" })}
                    onMouseEnter={() => scheduleHoverPreview({ kind: "master" })}
                    onMouseLeave={clearHoverPreview}
                    onFocus={() => scheduleHoverPreview({ kind: "master" })}
                    onKeyDown={(e) => handleSidebarKeyDown(e, { kind: "master" })}
                    className={`w-full flex items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left transition-colors min-w-0 ${
                      selectedTarget.kind === "master"
                        ? "bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-accent)] shadow-sm"
                        : hoveredTarget?.kind === "master"
                          ? "bg-[var(--color-bg-hover)] text-[var(--color-text-primary)] border border-[var(--color-border-subtle)]"
                          : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)] border border-transparent"
                    }`}
                  >
                    <FileText size={14} strokeWidth={ICON_STROKE} className="text-[var(--color-text-accent)] shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-body font-medium truncate">Master CV</span>
                      <span className="block font-caption2 text-[var(--color-text-muted)] truncate">
                        {formatShortDate(masterUpdatedAt)}
                      </span>
                    </span>
                  </button>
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
                      No tailored versions yet. Use New version to tailor for a role.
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
                              onClick={() => void handleRemoveOriginalDocument(doc)}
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
                            className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 bg-[var(--color-bg-subtle)]"
                          >
                            <span className="font-caption2 text-ink-secondary truncate">{arch.name}</span>
                            <Button variant="ghost" size="xs" onClick={() => void handleRestoreDraft(arch)}>
                              <RotateCcw size={11} />
                              <span>Restore</span>
                            </Button>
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
                    onClick={() => setSection("interview-prep")}
                    disabled={!activeCvMarkdown.trim()}
                  >
                    <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Practise in Interview Prep</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start gap-2"
                    onClick={handleUseInLiveInterview}
                    disabled={!activeCvMarkdown.trim()}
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
                    <span>{showProvenance ? "Hide provenance summary" : "Show provenance"}</span>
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
                              {proposedRefinement.skillUsed.source === "local-skill-file" ? "SKILL.md" : "bundled spec"})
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
                ) : isHoverPreviewing ? (
                  <div className="flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-accent)]/50 rounded-[var(--radius-lg)] min-w-0 p-4 overflow-auto">
                    <CVRenderer
                      cvDraft={previewTailoredDraft || masterDraft || undefined}
                      masterProfile={previewTailoredDraft || masterDraft ? undefined : masterProfile || undefined}
                      title={previewTailoredDraft?.name || "Master CV"}
                      printMode={false}
                    />
                  </div>
                ) : studioMode === "markdown" ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 min-h-0">
                    <div className="flex flex-col min-h-0 rounded-[var(--radius-lg)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3.5 gap-2.5">
                      <div className="flex items-center justify-between gap-2 shrink-0">
                        <span className="font-caption1 font-medium text-ink-primary">
                          {isViewingMaster ? "Master CV Markdown (canonical)" : `${currentTailoredDraft?.name} Markdown`}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {markdownDirty && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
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
                            disabled={!markdownDirty && !isViewingMaster}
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
                      ) : (
                        <CVRenderer
                          cvDraft={currentTailoredDraft || masterDraft || undefined}
                          masterProfile={currentTailoredDraft ? undefined : masterProfile || undefined}
                          title={currentTailoredDraft?.name || "Master CV"}
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 bg-[var(--color-bg-surface)] border border-[var(--color-border-subtle)] rounded-[var(--radius-lg)] min-w-0 p-4 overflow-auto">
                    <CVRenderer
                      cvDraft={currentTailoredDraft || masterDraft || undefined}
                      masterProfile={currentTailoredDraft || masterDraft ? undefined : masterProfile || undefined}
                      title={currentTailoredDraft?.name || "Master CV"}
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
            <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[24px] max-w-[920px] shrink-0">
              <div className="flex-1 min-w-0">
                <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">Interview prep</h2>
                <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[66ch]">
                  Select any Master or tailored CV version to capture a stable preparation snapshot, build grounded STAR stories, and push talking points into your live interview session.
                </p>
              </div>
            </div>

            <InterviewPrepWorkspace
              career={career}
              settings={settings}
              selectedCvVersionId={currentTailoredDraft?.id ?? masterDraft?.id ?? "master"}
              onSelectCvVersionId={handleSelectVersion}
              onSaveCareer={saveCareer}
              onCareerUpdated={setCareer}
              onLoadIntoSessionContext={onLoadIntoSessionContext}
              onOpenAiSettings={onOpenAiSettings}
              onGoToLiveSession={onBackToSession}
              workflowState={sharedWorkflowState}
            />
          </section>
        )}

        {/* Tab 3: Career Memory */}
        {section === "career-memory" && (
          <section className="view flex flex-col h-full min-h-0 overflow-auto" id="v-career-memory" role="tabpanel" aria-labelledby="career-tab-career-memory">
            <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[24px] max-w-[860px] shrink-0">
              <div className="flex-1 min-w-0">
                <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">Career memory</h2>
                <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[62ch]">
                  Govern which verified career facts enter live conversations, review AI-suggested extractions, and inspect provenance.
                </p>
              </div>
            </div>

            <CareerMemoryPanel
              career={career}
              saving={saving}
              onSaveCareer={saveCareer}
              onResetCareer={onResetCareer}
            />
          </section>
        )}

        {/* Tab 4: Backup & Sync */}
        {section === "backup-sync" && (
          <section className="view flex flex-col h-full min-h-0 overflow-auto" id="v-backup-sync" role="tabpanel" aria-labelledby="career-tab-backup-sync">
            <div className="max-w-[860px]">
              <BackupSyncPanel
                career={career}
                saving={saving}
                onBackupRestored={handleBackupRestored}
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
      />

      <CvImportModal
        isOpen={importModalOpen}
        career={career}
        settings={settings}
        saving={saving}
        onClose={() => setImportModalOpen(false)}
        onSaveCareer={saveCareer}
      />

      <CreateVersionPanel
        career={career}
        masterMd={masterMd()}
        isOpen={createVersionOpen}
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
                void handleSaveMarkdown().then(() => {
                  if (target) commitTargetSelection(target);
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
    </div>
  );
}
