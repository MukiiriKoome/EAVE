import { useCallback, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  createEmptyCareerProfile,
  type CareerProfile,
} from "@shared/career";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import { parseResumeText } from "@shared/cvImport";
import { normalizeUserProfile } from "@shared/profile";
import type { UserProfile } from "@shared/types";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import { formatProviderLabel, isAiReady } from "../lib/readiness";
import {
  Briefcase,
  Compass,
  FileText,
  GraduationCap,
  ICON_STROKE,
  Layers,
  ShieldCheck,
  Sparkles,
  Target,
} from "../components/icons";
import { FOCUS_RING, LoadingState, StatusPill } from "../components/ui";
import { ApplicationsWorkspace } from "./ApplicationsWorkspace";
import { CareerMemoryPanel } from "./CareerMemoryPanel";
import { CareerOverview, type CareerSection } from "./CareerOverview";
import { CareerProfileEditor } from "./CareerProfileEditor";
import { InterviewPrepWorkspace } from "./InterviewPrepWorkspace";
import { JobMatchWorkspace } from "./JobMatchWorkspace";
import { ResumeStudio } from "./ResumeStudio";

const NAV_ITEMS: Array<{ id: CareerSection; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "Overview", icon: Compass },
  { id: "profile", label: "My Career Profile", icon: GraduationCap },
  { id: "studio", label: "Resume Studio", icon: FileText },
  { id: "job-match", label: "Job Match", icon: Target },
  { id: "applications", label: "Applications & Versions", icon: Briefcase },
  { id: "interview", label: "Interview Prep", icon: Sparkles },
  { id: "memory", label: "Career Memory", icon: Layers },
];

interface Props {
  onOpenAiSettings: () => void;
  onBackToSession: () => void;
}

export function CareerWorkspace({ onOpenAiSettings, onBackToSession }: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const setSessionContext = useStore((s) => s.setSessionContext);

  const [career, setCareer] = useState<CareerProfile | null>(null);
  const [section, setSection] = useState<CareerSection>("overview");
  const [saving, setSaving] = useState(false);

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
    async (next: CareerProfile, toastMsg?: string): Promise<void> => {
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

  const resetCareer = useCallback(async (): Promise<void> => {
    setSaving(true);
    try {
      const fresh = await window.keet.career.reset();
      setCareer(fresh);
      setResult(null);
      feedback.toast("Career Intelligence data cleared", { tone: "info" });
    } finally {
      setSaving(false);
    }
  }, []);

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
    }).then(() => executeWorkflow({ ...pending, userConfirmedExternalSend: true }));
  }, [career, saveCareer, executeWorkflow]);

  const handleQuickOverviewImport = async (): Promise<void> => {
    if (!career) return;
    const picked = await window.keet.documents.pickAndExtract();
    if (picked.cancelled || !picked.result) return;
    if (!picked.result.ok) {
      feedback.toast(picked.result.message, { tone: "error" });
      return;
    }
    const parsed = parseResumeText(picked.result.text);
    const preview = buildCareerImportPreview(
      parsed,
      {
        fileName: picked.result.fileName,
        format: picked.result.format,
        importedAt: Date.now(),
        charCount: picked.result.charCount,
        excerpt: picked.result.text,
      },
      career,
    );
    const next = applyCareerImportPreview(career, preview);
    await saveCareer(next, `Imported ${picked.result.fileName} into Career Profile`);
    setSection("profile");
  };

  if (!settings || !career) {
    return (
      <div className="flex h-full items-center justify-center bg-bg-app">
        <LoadingState label="Loading Career Workspace…" />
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

  return (
    <div className="flex h-full flex-col bg-bg-app md:flex-row">
      {/* Left navigation rail (collapses cleanly into horizontal wrap bar below md/768px) */}
      <aside className="shrink-0 border-b border-line-subtle bg-bg-subtle p-3 md:flex md:w-[228px] md:flex-col md:border-b-0 md:border-r">
        <nav aria-label="Career sections" className="flex flex-wrap gap-1 md:flex-col">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === section;
            const badge =
              item.id === "memory" && career.pendingSuggestions.length > 0
                ? career.pendingSuggestions.length
                : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setResult(null);
                  setPendingConsent(false);
                  setSection(item.id);
                }}
                aria-current={active ? "page" : undefined}
                className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium transition-colors ${FOCUS_RING} ${
                  active
                    ? "bg-accent-tint text-accent-text"
                    : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {badge !== null && (
                  <span className="rounded-full bg-state-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-state-warning">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto hidden space-y-2 border-t border-line-subtle pt-3 md:block">
          <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
            <ShieldCheck size={12} strokeWidth={ICON_STROKE} className="text-accent-text" />
            <span>Local-first · Isolated from overlay</span>
          </div>
          <button
            type="button"
            onClick={onOpenAiSettings}
            className="flex w-full items-center justify-between rounded-lg border border-line-subtle bg-bg-surface px-2.5 py-1.5 text-left text-[11.5px] text-ink-secondary hover:border-line-strong hover:text-ink-primary"
          >
            <span className="truncate">{formatProviderLabel(settings)}</span>
            <StatusPill tone={readiness.ready ? "success" : "warning"} dot>
              {readiness.ready ? "Ready" : "Setup"}
            </StatusPill>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-[820px] space-y-4">
          {section === "overview" && (
            <CareerOverview
              career={career}
              persistentProfile={persistentProfile}
              onNavigate={setSection}
              onOpenImport={() => void handleQuickOverviewImport()}
            />
          )}

          {section === "profile" && (
            <CareerProfileEditor
              career={career}
              persistentProfile={persistentProfile}
              saving={saving}
              onSaveCareer={saveCareer}
              onSyncToPersistentProfile={syncToPersistentProfile}
            />
          )}

          {section === "studio" && (
            <ResumeStudio
              career={career}
              settings={settings}
              saving={saving}
              onSaveCareer={saveCareer}
              onOpenAiSettings={onOpenAiSettings}
              workflowState={sharedWorkflowState}
            />
          )}

          {section === "job-match" && (
            <JobMatchWorkspace
              career={career}
              settings={settings}
              saving={saving}
              onSaveCareer={saveCareer}
              onLoadIntoSessionContext={loadIntoSessionContext}
              onOpenAiSettings={onOpenAiSettings}
              workflowState={sharedWorkflowState}
            />
          )}

          {section === "applications" && (
            <ApplicationsWorkspace
              career={career}
              settings={settings}
              saving={saving}
              onSaveCareer={saveCareer}
              onOpenAiSettings={onOpenAiSettings}
              workflowState={sharedWorkflowState}
            />
          )}

          {section === "interview" && (
            <InterviewPrepWorkspace
              career={career}
              settings={settings}
              onSaveCareer={saveCareer}
              onLoadIntoSessionContext={loadIntoSessionContext}
              onOpenAiSettings={onOpenAiSettings}
              workflowState={sharedWorkflowState}
            />
          )}

          {section === "memory" && (
            <CareerMemoryPanel
              career={career}
              saving={saving}
              onSaveCareer={saveCareer}
              onResetCareer={resetCareer}
            />
          )}
        </div>
      </div>
    </div>
  );
}
