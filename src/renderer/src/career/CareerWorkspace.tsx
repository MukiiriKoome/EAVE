import { useCallback, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  createEmptyCareerProfile,
  type CareerProfileUnion,
  isMasterProfile,
  type MasterCVDraft,
} from "@shared/career";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import { normalizeUserProfile } from "@shared/profile";
import type { UserProfile } from "@shared/types";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import { formatProviderLabel, isAiReady } from "../lib/readiness";
import {
  Brain,
  ChevronDown,
  Cloud,
  FileText,
  GraduationCap,
  ICON_STROKE,
  LayoutDashboard,
  ShieldCheck,
  Users,
} from "../components/icons";
import { Button, LoadingState, Popover } from "../components/ui";
import { CareerMemoryPanel } from "./CareerMemoryPanel";
import { CareerProfileEditor } from "./CareerProfileEditor";
import { InterviewPrepWorkspace } from "./InterviewPrepWorkspace";
import { CVRenderer, getMasterProfile } from "./CVRenderer";
import { CVToolbar } from "./CVToolbar";
import { EditCVPanel } from "./EditCVPanel";
import { CreateVersionPanel } from "./CreateVersionPanel";
import { ImproveWithAIPanel } from "./ImproveWithAIPanel";

export type CareerSection =
  | "cv"
  | "profile"
  | "interview-prep"
  | "career-memory"
  | "sync-backup";

// Primary nav items (always visible - exactly 4)
const PRIMARY_NAV_ITEMS: Array<{ id: CareerSection; label: string; icon: LucideIcon; shortcut: number }> = [
  { id: "cv", label: "CV", icon: FileText, shortcut: 1 },
  { id: "profile", label: "Career Profile", icon: GraduationCap, shortcut: 2 },
  { id: "interview-prep", label: "Interview Prep", icon: Brain, shortcut: 3 },
  { id: "career-memory", label: "Career Memory", icon: Users, shortcut: 4 },
];

// Secondary nav items (collapsible under "More")
const SECONDARY_NAV_ITEMS: Array<{ id: CareerSection; label: string; icon: LucideIcon; shortcut: number }> = [
  { id: "sync-backup", label: "Sync & Backup", icon: Cloud, shortcut: 5 },
];

interface Props {
  onOpenAiSettings: () => void;
  onBackToSession: () => void;
  onLoadIntoSessionContext: (focus: string, instructions: string) => void;
  onResetCareer: () => Promise<void>;
}

export function CareerWorkspace({ onOpenAiSettings, onBackToSession, onLoadIntoSessionContext, onResetCareer }: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const setSessionContext = useStore((s) => s.setSessionContext);

  const [career, setCareer] = useState<CareerProfileUnion | null>(null);
  const [section, setSection] = useState<CareerSection>("cv");
  const [saving, setSaving] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  // CV-specific state
  const [selectedVersion, setSelectedVersion] = useState<MasterCVDraft | "master" | null>("master");
  const [editCVOpen, setEditCVOpen] = useState(false);
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [improveAIOpen, setImproveAIOpen] = useState(false);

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
        if (mounted) setCareer(createEmptyCareerProfile());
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

  const loadIntoSessionContext = useCallback(
    (focus: string, instructions: string): void => {
      setSessionContext({ focus, instructions });
      onBackToSession();
    },
    [setSessionContext, onBackToSession],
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return; // Support both ⌘ (Mac) and Ctrl (Windows/Linux)
      const shortcut = parseInt(e.key, 10);
      if (shortcut >= 1 && shortcut <= 5) {
        e.preventDefault();
        let item = PRIMARY_NAV_ITEMS.find((i) => i.shortcut === shortcut);
        if (!item && shortcut >= 5) {
          item = SECONDARY_NAV_ITEMS[shortcut - 5];
        }
        if (item) {
          setResult(null);
          setPendingConsent(false);
          setSection(item.id);
          const panel = document.getElementById(`career-panel-${item.id}`);
          panel?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setResult, setPendingConsent, setSection]);

  if (!settings || !career) {
    return (
      <div className="flex h-full items-center justify-center bg-bg-app">
        <LoadingState label="Loading Career Workspace…" />
      </div>
    );
  }

  const readiness = isAiReady(settings);
  const persistentProfile = normalizeUserProfile(settings.profile);
  const isV2 = isMasterProfile(career);

  // Get master profile for CV rendering
  const masterProfile = getMasterProfile(career);

  // Get the selected CV draft for rendering
  const getCurrentCVDraft = useCallback((): MasterCVDraft | null => {
    if (selectedVersion === "master" || selectedVersion === null) return null;
    return selectedVersion;
  }, [selectedVersion]);

  const currentCVDraft = getCurrentCVDraft();

  // Get master markdown for AI operations
  const masterMd = useCallback(() => {
    if (isV2) {
      const cvDrafts = career.cvDrafts;
      const masterDraft = cvDrafts?.find(v => v.kind === "master" && v.status !== "archived");
      return masterDraft?.contentMarkdown || "";
    }
    // For v1, compose from career data
    const { composeMasterResumeMarkdown } = require("@shared/career");
    return composeMasterResumeMarkdown(career);
  }, [career, isV2]);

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

  // Handle version change from toolbar
  const handleVersionChange = useCallback((version: MasterCVDraft | "master") => {
    setSelectedVersion(version);
    setResult(null);
    setPendingConsent(false);
  }, []);

  // Handle save from EditCVPanel
  const handleEditCVSave = useCallback(async (updatedDraft: MasterCVDraft | "master", markdown: string) => {
    if (isMasterProfile(career)) {
      if (updatedDraft === "master") {
        // Update master CV draft
        const drafts = career.cvDrafts?.map(v =>
          v.kind === "master" && v.status !== "archived"
            ? { ...v, contentMarkdown: markdown, updatedAt: Date.now() }
            : v
        ) || [];
        await saveCareer({ ...career, cvDrafts: drafts } as CareerProfileUnion, "Saved Master CV");
      } else {
        // Update tailored/specialized version
        const drafts = career.cvDrafts?.map(v =>
          v.id === updatedDraft.id ? { ...updatedDraft, contentMarkdown: markdown } : v
        ) || [];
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

  return (
    <div className="flex h-full flex-col bg-bg-app md:flex-row">
      {/* Left navigation rail */}
      <aside className="shrink-0 border-b border-line-subtle bg-bg-subtle p-1.5 md:flex md:w-[228px] md:flex-col md:border-b-0 md:border-r">
        <nav aria-label="Career sections" className="flex flex-wrap gap-1 md:flex-col">
          <div
            role="tablist"
            aria-orientation="vertical"
            className="flex flex-col gap-1"
            onKeyDown={(e) => {
              const tabs = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])')
              );
              const currentIndex = tabs.findIndex((t) => t === document.activeElement);
              if (currentIndex === -1) return;

              let nextIndex = currentIndex;
              if (e.key === "ArrowDown") {
                nextIndex = (currentIndex + 1) % tabs.length;
              } else if (e.key === "ArrowUp") {
                nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
              } else if (e.key === "Home") {
                nextIndex = 0;
              } else if (e.key === "End") {
                nextIndex = tabs.length - 1;
              } else {
                return;
              }
              e.preventDefault();
              tabs[nextIndex]?.focus();
              tabs[nextIndex]?.click();
            }}
          >
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.id === section;
              return (
                <Button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`career-panel-${item.id}`}
                  id={`career-tab-${item.id}`}
                  variant="ghost"
                  size="sm"
                  className={`w-full justify-start gap-2 ${active ? "bg-accent-tint text-accent-text" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
                  onClick={() => {
                    setResult(null);
                    setPendingConsent(false);
                    setSection(item.id);
                    const panel = document.getElementById(`career-panel-${item.id}`);
                    panel?.focus();
                  }}
                >
                  <span className="flex items-center gap-2 flex-1">
                    <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>{item.label}</span>
                    <kbd className="hidden md:inline-flex items-center justify-center h-4 w-4 min-w-[20px] text-[10px] font-semibold text-ink-muted bg-bg-hover rounded border border-line-subtle">
                      ⌘{item.shortcut}
                    </kbd>
                  </span>
                </Button>
              );
            })}

            {/* "More" dropdown for secondary sections */}
            <Popover
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              align="left"
              widthClass="w-[200px]"
              ariaLabel="More career sections"
              role="menu"
            >
              <Button
                type="button"
                role="tab"
                aria-selected={false}
                aria-expanded={moreOpen}
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-2 text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                onClick={() => setMoreOpen((v) => !v)}
              >
                <span className="flex items-center gap-2 flex-1">
                  <LayoutDashboard size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>More</span>
                  <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                </span>
              </Button>
              <div className="py-1" role="menu">
                {SECONDARY_NAV_ITEMS.map((item, index) => {
                  const Icon = item.icon;
                  const active = item.id === section;
                  const shortcut = index + 5; // ⌘5
                  return (
                    <Button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      aria-selected={active}
                      aria-controls={`career-panel-${item.id}`}
                      id={`career-tab-${item.id}`}
                      variant="ghost"
                      size="sm"
                      className={`w-full justify-start gap-2 ${active ? "bg-accent-tint text-accent-text" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
                      onClick={() => {
                        setResult(null);
                        setPendingConsent(false);
                        setSection(item.id);
                        setMoreOpen(false);
                        const panel = document.getElementById(`career-panel-${item.id}`);
                        panel?.focus();
                      }}
                    >
                      <span className="flex items-center gap-2 flex-1">
                        <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>{item.label}</span>
                        <kbd className="hidden md:inline-flex items-center justify-center h-4 w-4 min-w-[20px] text-[10px] font-semibold text-ink-muted bg-bg-hover rounded border border-line-subtle">
                          ⌘{shortcut}
                        </kbd>
                      </span>
                    </Button>
                  );
                })}
              </div>
            </Popover>
          </div>
        </nav>

        <div className="mt-auto hidden space-y-2 border-t border-line-subtle pt-2 md:block">
          <div className="flex items-center gap-1.5 font-caption2 text-ink-muted">
            <ShieldCheck size={12} strokeWidth={ICON_STROKE} className="text-accent-text" />
            <span>Local-first · Isolated from overlay</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="w-full justify-between"
            onClick={onOpenAiSettings}
          >
            <span className="truncate">{formatProviderLabel(settings)}</span>
            <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  readiness.ready ? "bg-state-success" : "bg-state-warning"
                }`}
                aria-hidden="true"
              />
              {readiness.ready ? "Ready" : "Setup"}
            </span>
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {section === "cv" && (
          <div className="flex h-full flex-col">
            {/* CV Document Area - white document on dark app background */}
            <div className="flex-1 flex overflow-y-auto bg-bg-app p-4 md:p-8">
              <div className="mx-auto w-full max-w-[210mm]">
                {/* Toolbar */}
                <div className="mb-4 flex justify-end">
                  <CVToolbar
                    career={career}
                    selectedVersion={currentCVDraft}
                    onVersionChange={handleVersionChange}
                    onCreateVersion={() => setCreateVersionOpen(true)}
                    onEditCV={() => setEditCVOpen(true)}
                    onImproveWithAI={() => setImproveAIOpen(true)}
                    onExportPDF={handleExportPDF}
                    onPrint={handlePrint}
                    onExportMarkdown={handleExportMarkdown}
                    aiReady={readiness.ready}
                    running={running}
                  />
                </div>

                {/* CV Document Renderer */}
                <div className="bg-bg-app">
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
        )}

        {section === "profile" && (
          <div className="h-full overflow-y-auto px-1.5 py-2">
            <div className="mx-auto max-w-[820px] space-y-4" role="tabpanel" aria-labelledby="career-tab-profile" id="career-panel-profile" tabIndex={0}>
              <CareerProfileEditor
                career={career}
                settings={settings}
                persistentProfile={persistentProfile}
                saving={saving}
                onSaveCareer={saveCareer}
                onSyncToPersistentProfile={syncToPersistentProfile}
              />
            </div>
          </div>
        )}

        {section === "interview-prep" && (
          <div className="h-full overflow-y-auto px-1.5 py-2">
            <div className="mx-auto max-w-[820px] space-y-4" role="tabpanel" aria-labelledby="career-tab-interview-prep" id="career-panel-interview-prep" tabIndex={0}>
              <InterviewPrepWorkspace
                career={career}
                settings={settings}
                onSaveCareer={saveCareer}
                onLoadIntoSessionContext={onLoadIntoSessionContext}
                onOpenAiSettings={onOpenAiSettings}
                workflowState={sharedWorkflowState}
              />
            </div>
          </div>
        )}

        {section === "career-memory" && (
          <div className="h-full overflow-y-auto px-1.5 py-2">
            <div className="mx-auto max-w-[820px] space-y-4" role="tabpanel" aria-labelledby="career-tab-career-memory" id="career-panel-career-memory" tabIndex={0}>
              <CareerMemoryPanel
                career={career}
                saving={saving}
                onSaveCareer={saveCareer}
                onResetCareer={onResetCareer}
              />
            </div>
          </div>
        )}

        {section === "sync-backup" && (
          <div className="h-full overflow-y-auto px-1.5 py-2">
            <div className="mx-auto max-w-[820px] space-y-4" role="tabpanel" aria-labelledby="career-tab-sync-backup" id="career-panel-sync-backup" tabIndex={0}>
              <div className="space-y-4">
                <div className="font-title2 font-semibold tracking-[-0.015em] text-ink-primary">
                  Sync &amp; Backup
                </div>
                <p className="font-body leading-relaxed text-ink-secondary">
                  Sync and backup functionality coming soon. This section will include cloud sync,
                  automated backups, and export/import tools.
                </p>
              </div>
            </div>
          </div>
        )}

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
    </div>
  );
}