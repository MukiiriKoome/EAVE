import { useCallback, useEffect, useRef, useState } from "react";
import {
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
  type CareerProfileUnion,
  isMasterProfile,
  type MasterCVDraft,
  type MasterProfile,
} from "@shared/career";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import { normalizeUserProfile } from "@shared/profile";
import type { UserProfile } from "@shared/types";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import { isAiReady } from "../lib/readiness";
import {
  ArrowLeft,
  ChevronDown,
  Download,
  Edit,
  FileText,
  ICON_STROKE,
  Plus,
  Printer,
  SlidersHorizontal,
  Sparkles,
} from "../components/icons";
import { Button, Popover } from "../components/ui";
import { CareerMemoryPanel } from "./CareerMemoryPanel";
import { CareerProfileEditor } from "./CareerProfileEditor";
import { InterviewPrepWorkspace } from "./InterviewPrepWorkspace";
import { CVRenderer, getMasterProfile } from "./CVRenderer";
import { EditCVPanel } from "./EditCVPanel";
import { CreateVersionPanel } from "./CreateVersionPanel";
import { ImproveWithAIPanel } from "./ImproveWithAIPanel";
import { BackupSyncPanel } from "./BackupSyncPanel";
import { formatShortDate } from "./careerUiHelpers";

export type CareerSection =
  | "cv"
  | "profile"
  | "interview-prep"
  | "career-memory"
  | "backup-sync";

const CAREER_TABS: Array<{ id: CareerSection; label: string }> = [
  { id: "cv", label: "CV" },
  { id: "profile", label: "Career profile" },
  { id: "interview-prep", label: "Interview prep" },
  { id: "career-memory", label: "Career memory" },
  { id: "backup-sync", label: "Backup & sync" },
];

interface Props {
  onOpenAiSettings: () => void;
  onBackToSession: () => void;
  onLoadIntoSessionContext: (focus: string, instructions: string) => void;
  onResetCareer: () => Promise<void>;
}

export function CareerWorkspace({
  onOpenAiSettings,
  onBackToSession,
  onLoadIntoSessionContext,
  onResetCareer,
}: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);

  const [career, setCareer] = useState<CareerProfileUnion | null>(null);
  const [section, setSection] = useState<CareerSection>("cv");
  const [saving, setSaving] = useState(false);

  // CV-specific state
  const [selectedVersion, setSelectedVersion] = useState<MasterCVDraft | "master" | null>("master");
  const [editCVOpen, setEditCVOpen] = useState(false);
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [improveAIOpen, setImproveAIOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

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

  const syncToPersistentProfile = useCallback(
    async (nextProfile: UserProfile): Promise<void> => {
      const updated = await window.keet.settings.set({
        profile: normalizeUserProfile(nextProfile),
      });
      setSettings(updated);
      feedback.toast("Synced verified summary to Persistent Profile", { tone: "success" });
    },
    [setSettings],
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

  const isV2 = career ? isMasterProfile(career) : false;

  // Get master profile for CV rendering
  const masterProfile = career ? getMasterProfile(career) : null;

  // Get the selected CV draft for rendering (resolved live against career.cvDrafts so edits reflect immediately)
  const getCurrentCVDraft = useCallback((): MasterCVDraft | null => {
    if (selectedVersion === "master" || selectedVersion === null || !career) return null;
    if (isMasterProfile(career)) {
      return career.cvDrafts.find((v) => v.id === selectedVersion.id) ?? selectedVersion;
    }
    return selectedVersion;
  }, [selectedVersion, career]);

  const currentCVDraft = getCurrentCVDraft();

  // Get master markdown for AI operations
  const masterMd = useCallback(() => {
    if (!career) return "";
    if (isV2 && isMasterProfile(career)) {
      const masterDraft = career.cvDrafts?.find(v => v.kind === "master" && v.status !== "archived");
      if (masterDraft?.contentMarkdown?.trim()) {
        return masterDraft.contentMarkdown;
      }
      return composeMasterResumeMarkdown(career);
    }
    return composeMasterResumeMarkdown(career);
  }, [career, isV2]);

  // Handle version change from toolbar
  const handleVersionChange = useCallback((version: MasterCVDraft | "master") => {
    setSelectedVersion(version);
    setResult(null);
    setPendingConsent(false);
  }, []);

  // Handle save from EditCVPanel
  const handleEditCVSave = useCallback(async (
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
    if (!career) return;
    if (isMasterProfile(career)) {
      if (updatedDraft === "master" || updatedDraft.kind === "master") {
        const existingMaster = career.cvDrafts?.find((v) => v.kind === "master" && v.status !== "archived");
        const nextMasterDraft: MasterCVDraft = existingMaster
          ? {
              ...existingMaster,
              contentMarkdown: markdown,
              updatedAt: Date.now(),
            }
          : updatedDraft === "master"
            ? {
                id: `cv-master-${Date.now()}`,
                name: "Master CV",
                kind: "master",
                targetRole: masterFields?.identity.headline || career.identity.headline || "General",
                company: "",
                status: "ready",
                contentMarkdown: markdown,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                changeHistory: [],
              }
            : updatedDraft;
        const otherDrafts = career.cvDrafts?.filter((v) => v.id !== nextMasterDraft.id) || [];
        await saveCareer(
          {
            ...career,
            ...(masterFields ?? {}),
            cvDrafts: [nextMasterDraft, ...otherDrafts],
          } as CareerProfileUnion,
          "Saved Master CV",
        );
      } else {
        // Update tailored/specialized version
        const exists = career.cvDrafts?.some((v) => v.id === updatedDraft.id);
        const drafts = exists
          ? career.cvDrafts.map(v =>
              v.id === updatedDraft.id ? { ...updatedDraft, contentMarkdown: markdown } : v
            )
          : [updatedDraft, ...(career.cvDrafts || [])];
        setSelectedVersion(updatedDraft);
        await saveCareer({ ...career, cvDrafts: drafts } as CareerProfileUnion, `Saved "${updatedDraft.name}"`);
      }
    }
    setEditCVOpen(false);
  }, [career, saveCareer]);

  // Handle save from CreateVersionPanel
  const handleCreateVersionSave = useCallback(async (next: CareerProfileUnion, toastMsg?: string) => {
    await saveCareer(next, toastMsg);
    setCreateVersionOpen(false);
  }, [saveCareer]);

  // Handle export PDF
  const handleExportPDF = useCallback(async () => {
    const draft = currentCVDraft;
    const content = draft?.contentMarkdown || masterMd();
    if (!content.trim()) {
      feedback.toast("Add CV details before exporting PDF.", { tone: "warning" });
      return;
    }
    const baseName = (draft?.name || "eave-cv").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const { exportResumeToAtsHtml } = await import("@shared/careerLocalAnalysis");
    const html = exportResumeToAtsHtml(draft?.name || "CV", content);

    const res = await window.keet.career.exportFile({
      suggestedName: baseName,
      content: html,
      format: "pdf",
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  }, [currentCVDraft, masterMd]);

  // Handle print
  const handlePrint = useCallback(async () => {
    const draft = currentCVDraft;
    const content = draft?.contentMarkdown || masterMd();
    if (!content.trim()) {
      feedback.toast("Add CV details before printing.", { tone: "warning" });
      return;
    }
    const { exportResumeToAtsHtml } = await import("@shared/careerLocalAnalysis");
    const htmlContent = exportResumeToAtsHtml(draft?.name || "CV", content);

    const printWindow = window.open("", "_blank", "width=800,height=1000");
    if (!printWindow) {
      feedback.toast("Please allow popups to print", { tone: "warning" });
      return;
    }
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.focus();
    printWindow.onload = () => printWindow.print();
  }, [currentCVDraft, masterMd]);

  // Handle export markdown
  const handleExportMarkdown = useCallback(async () => {
    const draft = currentCVDraft;
    const content = draft?.contentMarkdown || masterMd();
    if (!content.trim()) {
      feedback.toast("Add CV details before exporting Markdown.", { tone: "warning" });
      return;
    }
    const baseName = (draft?.name || "eave-cv").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const { exportResumeToMarkdown } = await import("@shared/careerLocalAnalysis");
    const md = exportResumeToMarkdown(content);

    const res = await window.keet.career.exportFile({
      suggestedName: baseName,
      content: md,
      format: "md",
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  }, [currentCVDraft, masterMd]);

  if (!settings || !career) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--color-bg-app)]">
        <div className="animate-pulse-soft w-8 h-8 rounded-full border-3 border-[var(--color-border-subtle)] border-t-[var(--color-accent)]" />
      </div>
    );
  }

  const readiness = isAiReady(settings);
  const persistentProfile = normalizeUserProfile(settings.profile);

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

  // Build version list for CV tab
  const versions = isMasterProfile(career) ? career.cvDrafts : undefined;
  const masterDraft = versions?.find(v => v.kind === "master" && v.status !== "archived");
  const tailoredVersions = versions?.filter(v => v.kind === "tailored" && v.status !== "archived") || [];
  const specializedVersions = versions?.filter(v => v.kind === "specialized" && v.status !== "archived") || [];

  const getVersionNote = (version: MasterCVDraft | "master" | null) => {
    if (version === "master" || version === null) {
      return "This is your main CV. New versions are created from it.";
    }
    return "Derived from your master CV. To change the source details, edit the master.";
  };

  return (
    <div className="flex h-full flex-col bg-[var(--color-bg-app)]">
      {/* Header */}
      <header className="flex items-center justify-between h-[56px] px-[28px] border-b border-[var(--color-border-subtle)]">
        <div className="flex items-center gap-[12px]">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBackToSession}
            aria-label="Back to session"
          >
            <ArrowLeft size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>Session</span>
          </Button>
          <span className="w-[0.5px] h-[16px] bg-[var(--color-border-default)]" aria-hidden="true" />
          <h1 className="font-title2 font-medium text-[var(--color-text-primary)]">Career</h1>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="w-[32px] h-[32px] p-0"
          onClick={onOpenAiSettings}
          aria-label="Open overlay"
          title="Overlay"
        >
          <SlidersHorizontal size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </Button>
      </header>

      {/* Horizontal Tabs */}
      <div className="flex gap-[26px] overflow-x-auto px-[12px] py-3 border-b border-[var(--color-border-subtle)]" role="tablist" aria-label="Career sections">
        {CAREER_TABS.map((tab) => (
          <Button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            aria-controls={`career-panel-${tab.id}`}
            id={`career-tab-${tab.id}`}
            variant="ghost"
            size="sm"
            className={`h-[38px] px-2 border-b-2 border-transparent bg-transparent ${
              section === tab.id
                ? "text-[var(--color-text-primary)] font-medium border-[var(--color-accent)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
            onClick={() => {
              setResult(null);
              setPendingConsent(false);
              setSection(tab.id);
              const panel = document.getElementById(`career-panel-${tab.id}`);
              panel?.focus();
            }}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-auto px-[40px] py-[28px] md:px-[40px] md:py-[40px]">
        {/* CV Tab */}
        <section className="view" id="v-cv" role="tabpanel" hidden={section !== "cv"}>
          <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[28px]">
            <div className="flex-1 min-w-0">
              <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">CV</h2>
              <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[62ch]">
                Your master CV is the main one. Every other version is derived from it and tailored to a role.
              </p>
            </div>
            <div className="flex items-center gap-[8px] flex-wrap">
              <Button variant="secondary" size="sm" onClick={() => setEditCVOpen(true)} disabled={running}>
                <Edit size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Edit CV</span>
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setImproveAIOpen(true)} disabled={running || !readiness.ready}>
                <span>Improve with AI</span>
              </Button>
              <div className="relative">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setExportOpen((v) => !v)}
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
                        void handleExportPDF();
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
                        void handleExportMarkdown();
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
                <span>Create version</span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-[248px_minmax(0,1fr)] gap-[32px]">
            {/* Versions List */}
            <div className="flex flex-col gap-2 overflow-hidden">
              <p className="font-caption2 text-[var(--color-text-muted)] pl-3 shrink-0">Main CV</p>
              <Button
                type="button"
                role="option"
                aria-selected={selectedVersion === "master" || selectedVersion === null}
                variant={selectedVersion === "master" || selectedVersion === null ? "secondary" : "ghost"}
                size="sm"
                className="w-full justify-start gap-2 text-left rounded-[var(--radius-sm)] px-3 py-2 shrink-0"
                onClick={() => handleVersionChange("master")}
              >
                <span className="flex items-center gap-2 flex-1 min-w-0">
                  <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" className="text-[var(--color-text-accent)] shrink-0" />
                  <span className="flex-1 min-w-0 flex flex-col">
                    <b className="block font-medium text-[var(--color-text-primary)] truncate">Master CV</b>
                    <span className="text-[12px] text-[var(--color-text-muted)] truncate">
                      Updated {formatShortDate(masterDraft?.updatedAt ?? career.updatedAt)}
                    </span>
                  </span>
                </span>
              </Button>
              {(tailoredVersions.length > 0 || specializedVersions.length > 0) && (
                <p className="font-caption2 text-[var(--color-text-muted)] pl-3 mt-5 shrink-0">Derived from master</p>
              )}
              {tailoredVersions.map((v) => (
                <Button
                  key={v.id}
                  type="button"
                  role="option"
                  aria-selected={currentCVDraft?.id === v.id}
                  variant={currentCVDraft?.id === v.id ? "secondary" : "ghost"}
                  size="sm"
                  className="w-full justify-start gap-2 text-left rounded-[var(--radius-sm)] px-3 py-2 shrink-0"
                  onClick={() => handleVersionChange(v)}
                >
                  <span className="flex items-center gap-2 flex-1 min-w-0">
                    <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" className="shrink-0" />
                    <span className="flex-1 min-w-0 flex flex-col">
                      <b className="block font-medium text-[var(--color-text-primary)] truncate">{v.name}</b>
                      <span className="text-[12px] text-[var(--color-text-muted)] truncate">
                        Created {formatShortDate(v.createdAt)}
                      </span>
                    </span>
                  </span>
                </Button>
              ))}
              {specializedVersions.map((v) => (
                <Button
                  key={v.id}
                  type="button"
                  role="option"
                  aria-selected={currentCVDraft?.id === v.id}
                  variant={currentCVDraft?.id === v.id ? "secondary" : "ghost"}
                  size="sm"
                  className="w-full justify-start gap-2 text-left rounded-[var(--radius-sm)] px-3 py-2 shrink-0"
                  onClick={() => handleVersionChange(v)}
                >
                  <span className="flex items-center gap-2 flex-1 min-w-0">
                    <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" className="shrink-0" />
                    <span className="flex-1 min-w-0 flex flex-col">
                      <b className="block font-medium text-[var(--color-text-primary)] truncate">{v.name}</b>
                      <span className="text-[12px] text-[var(--color-text-muted)] truncate">
                        Created {formatShortDate(v.createdAt)}
                      </span>
                    </span>
                  </span>
                </Button>
              ))}
            </div>

            {/* CV Preview */}
            <div className="min-w-0 overflow-hidden">
              <p className="font-body text-[var(--color-text-secondary)] mb-[14px] max-w-[62ch]" id="vnote">
                {getVersionNote(selectedVersion)}
              </p>
              <div className="bg-[var(--color-bg-surface)] border border-[var(--color-border-subtle)] rounded-[var(--radius-lg)] min-w-0 overflow-hidden">
                <div className="p-[32px] min-w-0">
                  <CVRenderer
                    cvDraft={currentCVDraft || undefined}
                    masterProfile={masterProfile || undefined}
                    title={currentCVDraft?.name || "Master CV"}
                    printMode={false}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Career Profile Tab */}
        <section className="view" id="v-profile" role="tabpanel" hidden={section !== "profile"}>
          <div className="max-w-[860px]">
            <CareerProfileEditor
              career={career}
              settings={settings}
              saving={saving}
              onSaveCareer={saveCareer}
            />
          </div>
        </section>

        {/* Interview Prep Tab */}
        <section className="view" id="v-prep" role="tabpanel" hidden={section !== "interview-prep"}>
          <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[28px] max-w-[860px]">
            <div className="flex-1 min-w-0">
              <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">Interview prep</h2>
              <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[62ch]">
                Build STAR stories from your confirmed experience, then send the ones you want to your live conversation.
              </p>
            </div>
          </div>

          <InterviewPrepWorkspace
            career={career}
            settings={settings}
            onSaveCareer={saveCareer}
            onLoadIntoSessionContext={onLoadIntoSessionContext}
            onOpenAiSettings={onOpenAiSettings}
            workflowState={sharedWorkflowState}
          />
        </section>

        {/* Career Memory Tab */}
        <section className="view" id="v-memory" role="tabpanel" hidden={section !== "career-memory"}>
          <div className="flex items-start justify-between gap-[24px] flex-wrap mb-[28px] max-w-[860px]">
            <div className="flex-1 min-w-0">
              <h2 className="font-title1 font-medium tracking-[-0.015em] text-[var(--color-text-primary)]">Career memory</h2>
              <p className="font-body text-[var(--color-text-secondary)] mt-1 max-w-[62ch]">
                Choose what Eave can use from your career during live conversations, review queued insights, and inspect provenance.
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

        {/* Backup & Sync Tab */}
        <section className="view" id="v-backup" role="tabpanel" hidden={section !== "backup-sync"}>
          <div className="max-w-[860px]">
            <BackupSyncPanel
              career={career}
              persistentProfile={persistentProfile}
              saving={saving}
              onSaveCareer={saveCareer}
              onSyncToPersistentProfile={syncToPersistentProfile}
            />
          </div>
        </section>
      </div>

      {/* Modals */}
      <EditCVPanel
        career={career}
        cvDraft={currentCVDraft}
        isOpen={editCVOpen}
        onClose={() => setEditCVOpen(false)}
        onSave={handleEditCVSave}
        onCancel={() => setEditCVOpen(false)}
        aiReady={readiness.ready}
        running={running}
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
        cvDraft={currentCVDraft}
        masterMd={masterMd()}
        isOpen={improveAIOpen}
        onClose={() => setImproveAIOpen(false)}
        onSaveCareer={saveCareer}
        workflowState={sharedWorkflowState}
        aiReady={readiness.ready}
      />
    </div>
  );
}