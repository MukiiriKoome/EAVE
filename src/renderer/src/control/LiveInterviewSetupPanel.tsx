import { useEffect, useMemo, useState } from "react";
import type {
  CareerProfileUnion,
  LiveInterviewRetentionMode,
  LiveInterviewSessionRecord,
} from "@shared/career";
import { isMasterProfile } from "@shared/career";
import { resolveSessionCvLineageStatus } from "@shared/careerLifecycle";
import {
  buildContinueDraftFromLiveSession,
  buildLiveInterviewPrefillOptions,
  createLiveInterviewSnapshot,
  LIVE_INTERVIEW_MIN_JD_CHARS,
  LIVE_INTERVIEW_MIN_ROLE_CHARS,
  validateLiveInterviewSetup,
  type LiveInterviewPrefillBundle,
  type LiveInterviewSetupDraft,
} from "@shared/liveInterviewContext";
import { isExternalProviderDestination, PROVIDER_CATALOG } from "@shared/providers";
import {
  getSttProviderLabel,
  STT_PROVIDER_CATALOG,
  type LiveInterviewContextSnapshot,
  type RendererSettings,
} from "@shared/types";
import type { LocalWhisperStatus } from "@shared/whisperModels";
import { formatShortDate } from "../career/careerUiHelpers";
import { CvImportModal, type CvImportCompletionResult } from "../career/CvImportModal";
import { Disclosure } from "../components/Disclosure";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  ICON_STROKE,
  Mic,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from "../components/icons";
import {
  Button,
  Dialog,
  FOCUS_RING,
  Input,
  Notice,
  Select,
  Textarea,
} from "../components/ui";
import { feedback } from "../lib/feedbackService";
import { dismissRecoveryItem, isRecoveryItemDismissed } from "../lib/recoveryDismissal";
import { formatProviderLabel } from "../lib/readiness";
import { LiveInterviewReviewView } from "./LiveInterviewReviewView";
import { useStore } from "../store";
import type { SettingsSection } from "./SettingsPanel";

type SetupStep = 1 | 2 | 3 | 4;

const STEP_META: Array<{
  step: SetupStep;
  label: string;
  heading: string;
  lead: string;
  nextAria: string;
}> = [
  {
    step: 1,
    label: "CV",
    heading: "Which CV should Eave use?",
    lead: "Choose the CV Eave should draw on when suggesting live interview answers.",
    nextAria: "Continue to Opportunity",
  },
  {
    step: 2,
    label: "Opportunity",
    heading: "What are you interviewing for?",
    lead: "The role and company help Eave tune technical depth and examples to the position.",
    nextAria: "Continue to Job details",
  },
  {
    step: 3,
    label: "Job details",
    heading: "Add the job description",
    lead: "Paste key responsibilities and skills so Eave highlights your most relevant experience.",
    nextAria: "Continue to Review",
  },
  {
    step: 4,
    label: "Review",
    heading: "Ready to listen?",
    lead: "Confirm your audio setup and privacy preferences, then start live listening or lock text-only mode.",
    nextAria: "Start listening",
  },
];

interface Props {
  settings: RendererSettings;
  aiConfigured: boolean;
  continueSession?: LiveInterviewSessionRecord | null;
  onDismissContinueSession?: () => void;
  onLockSnapshot: (
    snapshot: LiveInterviewContextSnapshot,
    startAudio: boolean,
    retentionMode: LiveInterviewRetentionMode,
    parentSessionId?: string,
  ) => void;
  onOpenCareer: () => void;
  onOpenSettings: (section?: SettingsSection) => void;
  onStartQuickPractice: () => void;
}

const EMPTY_DRAFT: LiveInterviewSetupDraft = {
  cvSourceKind: "cv-draft",
  cvVersionId: "",
  roleTitle: "",
  jobDescription: "",
  company: "",
  interviewerName: "",
  assessmentAreas: [],
  instructions: "",
  prepPackId: "",
};

function countWords(text: string): number {
  const clean = text.trim();
  return clean ? clean.split(/\s+/).length : 0;
}

/**
 * Full-window adaptive Live Interview setup flow:
 * - Left step rail (vertical on lg+, compact horizontal bar below lg)
 * - Spacious central editing canvas without nested dashboard clutter
 * - Right live summary rail (xl+) with inline step Edit jumps
 */
export function LiveInterviewSetupPanel({
  settings,
  aiConfigured,
  continueSession = null,
  onDismissContinueSession,
  onLockSnapshot,
  onOpenCareer,
  onOpenSettings,
  onStartQuickPractice,
}: Props): JSX.Element {
  const listening = useStore((s) => s.listening);
  const micCheck = useStore((s) => s.micCheck);
  const systemCheck = useStore((s) => s.systemCheck);
  const storeRetention = useStore((s) => s.liveInterviewRetentionMode);

  const [career, setCareer] = useState<CareerProfileUnion | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<SetupStep>(1);
  const [draft, setDraft] = useState<LiveInterviewSetupDraft>(EMPTY_DRAFT);
  const [areasText, setAreasText] = useState("");
  const [retentionMode, setRetentionMode] = useState<LiveInterviewRetentionMode>(storeRetention);
  const [continueNotice, setContinueNotice] = useState<string | null>(null);
  const [initializedFromCareer, setInitializedFromCareer] = useState(false);
  const [appliedContinueId, setAppliedContinueId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [savingCareer, setSavingCareer] = useState(false);
  const [sessionExternalConsent, setSessionExternalConsent] = useState(false);
  const [whisperStatus, setWhisperStatus] = useState<LocalWhisperStatus | null>(null);
  const [panelTab, setPanelTab] = useState<"setup" | "history">("setup");
  const [historyQuery, setHistoryQuery] = useState("");
  const [reviewingRecordId, setReviewingRecordId] = useState<string | null>(null);
  const [pendingDeleteLive, setPendingDeleteLive] = useState<LiveInterviewSessionRecord | null>(null);
  const [dismissTick, setDismissTick] = useState(0);

  useEffect(() => {
    if (settings.stt.provider !== "local-whisper") {
      setWhisperStatus(null);
      return;
    }
    window.keet?.whisper?.getStatus?.(settings.stt.model).then(setWhisperStatus).catch(() => undefined);
  }, [settings.stt.provider, settings.stt.model, step]);

  useEffect(() => {
    let mounted = true;
    void window.keet.career
      .get()
      .then((c) => {
        if (!mounted) return;
        setCareer(c);
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const off = window.keet.career.onChanged((next) => {
      if (!mounted) return;
      setCareer(next);
    });
    return () => {
      mounted = false;
      off();
    };
  }, []);

  const prefill: LiveInterviewPrefillBundle = useMemo(
    () => buildLiveInterviewPrefillOptions(career),
    [career],
  );

  // Initialize from continue-session or career prefill
  useEffect(() => {
    if (loading) return;
    if (continueSession && continueSession.id !== appliedContinueId) {
      const built = buildContinueDraftFromLiveSession(continueSession, career);
      setDraft(built.draft);
      setAreasText(built.draft.assessmentAreas.join(", "));
      setRetentionMode(continueSession.retentionMode);
      setContinueNotice(built.notice ?? null);
      setAppliedContinueId(continueSession.id);
      setInitializedFromCareer(true);
      const check = validateLiveInterviewSetup(built.draft, career);
      setStep(built.cvStillAvailable && check.ready ? 4 : 1);
      return;
    }
    if (!initializedFromCareer) {
      setDraft(prefill.initialDraft);
      setAreasText(prefill.initialDraft.assessmentAreas.join(", "));
      setInitializedFromCareer(true);
      const initialCheck = validateLiveInterviewSetup(prefill.initialDraft, career);
      if (initialCheck.ready) {
        setStep(4);
      }
    }
  }, [
    loading,
    initializedFromCareer,
    prefill,
    continueSession,
    appliedContinueId,
    career,
  ]);

  // Keep selected CV accurate if deleted/archived in CV Studio while setup is open
  useEffect(() => {
    if (!initializedFromCareer || loading) return;
    if (draft.cvSourceKind !== "cv-draft" || !draft.cvVersionId) return;
    const stillActive = prefill.cvOptions.some(
      (opt) =>
        opt.id === draft.cvVersionId ||
        (draft.cvVersionId === "master" && opt.kind === "master"),
    );
    if (!stillActive) {
      setDraft((prev) => ({
        ...prev,
        cvVersionId:
          prefill.cvOptions.length === 1 && prefill.cvOptions[0]?.usable
            ? prefill.cvOptions[0].id
            : "",
      }));
      setStep(1);
    }
  }, [initializedFromCareer, loading, draft.cvSourceKind, draft.cvVersionId, prefill.cvOptions]);

  const parsedAreas = useMemo(
    () =>
      areasText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10),
    [areasText],
  );

  const effectiveDraft = useMemo<LiveInterviewSetupDraft>(
    () => ({ ...draft, assessmentAreas: parsedAreas }),
    [draft, parsedAreas],
  );

  const validation = useMemo(
    () => validateLiveInterviewSetup(effectiveDraft, career),
    [effectiveDraft, career],
  );

  const roleLen = draft.roleTitle.trim().length;
  const jdLen = draft.jobDescription.trim().length;
  const jdWords = countWords(draft.jobDescription);
  const step1Done = validation.cvUsable;
  const step2Done = roleLen >= LIVE_INTERVIEW_MIN_ROLE_CHARS;
  const step3Done = jdLen >= LIVE_INTERVIEW_MIN_JD_CHARS;

  const canOpenStep = (target: SetupStep): boolean => {
    if (target === 1) return true;
    if (target === 2) return step1Done;
    if (target === 3) return step1Done && step2Done;
    return validation.ready;
  };

  const canAdvanceCurrent =
    step === 1 ? step1Done : step === 2 ? step2Done : step === 3 ? step3Done : validation.ready;

  const disabledHint = (() => {
    if (canAdvanceCurrent) return "";
    if (step === 1) {
      return prefill.cvOptions.length === 0
        ? "Import or add a CV to continue."
        : "Select a usable CV (or Career Memory) to continue.";
    }
    if (step === 2) {
      return `Enter a role title (at least ${LIVE_INTERVIEW_MIN_ROLE_CHARS} characters) to continue.`;
    }
    if (step === 3) {
      return `Add at least ${LIVE_INTERVIEW_MIN_JD_CHARS} characters of job context (${jdLen}/${LIVE_INTERVIEW_MIN_JD_CHARS}).`;
    }
    return validation.blockingReasons[0] || "Complete earlier setup steps first.";
  })();

  const isLocalProvider = !isExternalProviderDestination(settings.llm.provider, settings.endpoints);
  const providerLabel = PROVIDER_CATALOG[settings.llm.provider]?.name ?? settings.llm.provider;
  const externalAllowed = career ? career.contextSettings.allowExternalAiProcessing !== false : true;
  const consentSatisfied = isLocalProvider || externalAllowed || sessionExternalConsent;
  const micEnabled = settings.capture.micEnabled;
  const systemEnabled = settings.capture.systemEnabled;

  const selectedCvOption = prefill.cvOptions.find((c) => c.id === draft.cvVersionId);
  const chosenPrepPack = prefill.prepOptions.find((p) => p.id === draft.prepPackId);

  const masterOptions = prefill.cvOptions.filter((o) => o.kind === "master");
  const derivedOptions = prefill.cvOptions.filter((o) => o.kind !== "master");

  const readinessReadyCount =
    (aiConfigured ? 1 : 0) +
    (micEnabled && micCheck.status !== "needs-attention" ? 1 : 0) +
    (systemEnabled && systemCheck.status !== "needs-attention" ? 1 : 0);

  const applyPrefillSource = (sourceId: string): void => {
    const src = prefill.prefillSources.find((p) => p.id === sourceId);
    if (!src) return;
    setDraft((prev) => ({
      ...prev,
      roleTitle: src.roleTitle || prev.roleTitle,
      company: src.company || prev.company,
      jobDescription: src.jobDescription || prev.jobDescription,
      interviewerName: src.interviewerName ?? prev.interviewerName,
      instructions: src.instructions ?? prev.instructions,
      prepPackId: src.prepPackId ?? prev.prepPackId,
      ...(src.cvVersionId && prefill.cvOptions.some((c) => c.id === src.cvVersionId)
        ? { cvSourceKind: "cv-draft" as const, cvVersionId: src.cvVersionId }
        : {}),
      ...(src.kind === "job-analysis"
        ? { sourceJobAnalysisId: src.id }
        : { sourceInterviewConfigId: src.id }),
    }));
    if (src.assessmentAreas.length > 0) {
      setAreasText(src.assessmentAreas.join(", "));
    }
    feedback.info(`Prefilled interview context from ${src.label}`, "live-interview:prefill");
  };

  const handleSelectCvDraft = (val: string): void => {
    const chosen = prefill.cvOptions.find((c) => c.id === val);
    setDraft((prev) => ({
      ...prev,
      cvSourceKind: "cv-draft",
      cvVersionId: val,
      roleTitle: prev.roleTitle.trim() ? prev.roleTitle : chosen?.targetRole || prev.roleTitle,
      company: prev.company.trim() ? prev.company : chosen?.company || prev.company,
      jobDescription: prev.jobDescription.trim()
        ? prev.jobDescription
        : chosen?.jobDescription || prev.jobDescription,
    }));
  };

  const handleSelectCareerMemoryOnly = (): void => {
    setDraft((prev) => ({
      ...prev,
      cvSourceKind: "career-memory-only",
      cvVersionId: "career-memory",
    }));
  };

  const handleSaveCareerFromImport = async (
    next: CareerProfileUnion,
    toastMsg?: string,
  ): Promise<boolean> => {
    setSavingCareer(true);
    try {
      const saved = await window.keet.career.save(next);
      setCareer(saved);
      if (toastMsg) feedback.success(toastMsg, "live-interview:cv-imported");
      return true;
    } catch (err) {
      feedback.error(
        err instanceof Error ? err.message : "Could not save imported CV changes locally.",
        "live-interview:cv-import-save-failed",
      );
      return false;
    } finally {
      setSavingCareer(false);
    }
  };

  const handleImportCompleted = (res: CvImportCompletionResult): void => {
    if (res.mode === "memory-only" || !res.draftId) return;
    setDraft((prev) => ({
      ...prev,
      cvSourceKind: "cv-draft",
      cvVersionId: res.draftId!,
    }));
  };

  const handleLock = (startAudio: boolean): void => {
    if (!validation.ready) return;
    if (startAudio && !consentSatisfied) {
      feedback.info(
        `Confirm external AI consent for ${providerLabel} or switch to local Ollama before starting.`,
        "live-interview:consent",
      );
      return;
    }
    const snapshot = createLiveInterviewSnapshot(effectiveDraft, career, {
      externalAiConsented: externalAllowed || sessionExternalConsent,
    });
    onLockSnapshot(snapshot, startAudio, retentionMode, continueSession?.id);
  };

  const stepSummary = (s: SetupStep): string => {
    if (s === 1) {
      if (draft.cvSourceKind === "career-memory-only") return "Career Memory only";
      return selectedCvOption?.name || "Not chosen";
    }
    if (s === 2) {
      if (!draft.roleTitle.trim()) return "Required";
      return draft.company.trim()
        ? `${draft.roleTitle.trim()} @ ${draft.company.trim()}`
        : draft.roleTitle.trim();
    }
    if (s === 3) {
      return jdWords > 0 ? `${jdWords} words` : "Required";
    }
    return `${readinessReadyCount} of 3 ready`;
  };

  const currentMeta = STEP_META[step - 1];

  const renderCvOptionRow = (opt: LiveInterviewPrefillBundle["cvOptions"][number]): JSX.Element => {
    const checked = draft.cvSourceKind === "cv-draft" && draft.cvVersionId === opt.id;
    return (
      <button
        key={opt.id}
        type="button"
        role="radio"
        aria-checked={checked}
        onClick={() => handleSelectCvDraft(opt.id)}
        className={`flex w-full items-start gap-3.5 rounded-xl border px-4 py-3 text-left transition-colors duration-150 ${FOCUS_RING} ${
          checked
            ? "border-accent bg-accent-tint"
            : "border-line bg-bg-surface hover:border-accent-border hover:bg-bg-hover"
        }`}
      >
        <span
          aria-hidden="true"
          className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
            checked
              ? "border-accent bg-accent text-accent-fg"
              : "border-line-strong bg-transparent text-transparent"
          }`}
        >
          <Check size={11} strokeWidth={2.2} />
        </span>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="truncate font-body-strong text-ink-primary">{opt.name}</span>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 font-caption2 ${
                !opt.usable
                  ? "border-state-error-border bg-state-error-soft text-state-error"
                  : opt.reviewStatus === "unreviewed" || opt.quality === "needs-review"
                    ? "border-state-warning-border bg-state-warning-soft text-state-warning"
                    : "border-state-success-border bg-state-success-soft text-state-success"
              }`}
            >
              {!opt.usable
                ? "Poor extraction"
                : opt.reviewStatus === "unreviewed"
                  ? "Unreviewed"
                  : opt.quality === "needs-review"
                    ? "Needs review"
                    : "Ready"}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-2 font-caption2 text-ink-muted">
            <span>v{opt.versionCount}</span>
            <span>· Updated {formatShortDate(opt.updatedAt)}</span>
            {(opt.company || opt.targetRole) && (
              <span>· {[opt.targetRole, opt.company].filter(Boolean).join(" @ ")}</span>
            )}
            {opt.sourceDocumentName && <span>· {opt.sourceDocumentName}</span>}
          </div>
          {checked && !opt.usable && (
            <Notice
              tone="error"
              compact
              className="mt-2"
              message={
                opt.reason ||
                "Selected CV extraction quality is poor. Review or replace it in CV Studio first."
              }
              action={
                <Button variant="secondary" size="xs" onClick={onOpenCareer}>
                  Open CV Studio
                </Button>
              }
            />
          )}
        </div>
      </button>
    );
  };

  useEffect(() => {
    if (continueSession) {
      setPanelTab("setup");
      setReviewingRecordId(null);
    }
  }, [continueSession]);

  const savedLiveSessions = useMemo<LiveInterviewSessionRecord[]>(
    () =>
      career && isMasterProfile(career)
        ? [...(career.liveInterviewSessions ?? [])].sort((a, b) => b.updatedAt - a.updatedAt)
        : [],
    [career],
  );

  const visibleInterruptedLive = useMemo(() => {
    void dismissTick;
    return savedLiveSessions.find(
      (rec) =>
        (rec.status === "interrupted" || rec.status === "paused") &&
        !isRecoveryItemDismissed(`live-${rec.id}`, rec.updatedAt),
    ) ?? null;
  }, [savedLiveSessions, dismissTick]);

  const applyContinueFromRecord = (record: LiveInterviewSessionRecord): void => {
    const built = buildContinueDraftFromLiveSession(record, career);
    setDraft(built.draft);
    setAreasText(built.draft.assessmentAreas.join(", "));
    setRetentionMode(record.retentionMode);
    setContinueNotice(built.notice ?? null);
    setAppliedContinueId(record.id);
    setInitializedFromCareer(true);
    setReviewingRecordId(null);
    setPanelTab("setup");
    const check = validateLiveInterviewSetup(built.draft, career);
    setStep(built.cvStillAvailable && check.ready ? 4 : 1);
  };

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center px-6 py-8">
        <p className="font-body text-ink-muted">Loading your CV &amp; Career context…</p>
      </div>
    );
  }

  const reviewingRecord = reviewingRecordId
    ? savedLiveSessions.find((s) => s.id === reviewingRecordId) ?? null
    : null;

  if (panelTab === "history") {
    const q = historyQuery.trim().toLowerCase();
    const filteredLive = !q
      ? savedLiveSessions
      : savedLiveSessions.filter((s) =>
          [s.roleTitle, s.company, s.selectedCvName, s.status].some((v) =>
            v?.toLowerCase().includes(q),
          ),
        );

    return (
      <div className="flex h-full min-h-0 flex-col bg-bg-app">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-subtle px-5 py-3">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => {
              setReviewingRecordId(null);
              setPanelTab("setup");
            }}>
              <ArrowLeft size={14} />
              <span>Back to setup</span>
            </Button>
            <span className="font-body-strong text-ink-primary">
              Previous Live Interview sessions ({savedLiveSessions.length})
            </span>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-line-subtle bg-bg-surface p-0.5">
            <button
              type="button"
              onClick={() => {
                setReviewingRecordId(null);
                setPanelTab("setup");
              }}
              className="rounded-md px-2.5 py-1 font-caption1 text-ink-secondary hover:text-ink-primary"
            >
              New setup
            </button>
            <button
              type="button"
              aria-current="page"
              className="rounded-md bg-accent-tint px-2.5 py-1 font-caption1 font-medium text-accent-text"
            >
              Previous sessions ({savedLiveSessions.length})
            </button>
          </div>
        </div>

        <div className="scroll-panel min-h-0 flex-1 overflow-y-auto">
          {reviewingRecord ? (
            <LiveInterviewReviewView
              record={reviewingRecord}
              career={career}
              onBack={() => setReviewingRecordId(null)}
              onContinueSegment={applyContinueFromRecord}
              onDeleteRecord={(rec) => setPendingDeleteLive(rec)}
            />
          ) : (
            <div className="mx-auto max-w-[780px] space-y-4 px-4 py-6 sm:px-8">
              {savedLiveSessions.length > 0 && (
                <div className="relative">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                  />
                  <input
                    type="search"
                    aria-label="Search live interview sessions"
                    value={historyQuery}
                    onChange={(e) => setHistoryQuery(e.target.value)}
                    placeholder="Search by role, company, or CV…"
                    className={`h-9 w-full rounded-lg border border-line-subtle bg-bg-surface pl-9 pr-3 font-body text-ink-primary placeholder:text-ink-muted focus:border-accent-border focus:outline-none ${FOCUS_RING}`}
                  />
                </div>
              )}

              {filteredLive.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line-strong p-6 text-center font-body text-ink-muted">
                  {savedLiveSessions.length === 0
                    ? "No Live Interview sessions saved yet."
                    : `No Live Interview sessions match "${historyQuery.trim()}".`}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredLive.map((rec) => {
                    const lineage = resolveSessionCvLineageStatus(career, {
                      cvSourceKind: rec.cvSourceKind,
                      cvVersionId: rec.selectedCvVersionId,
                      cvName: rec.selectedCvName,
                      cvUpdatedAt: rec.selectedCvUpdatedAt,
                      sourceCvDeletedAt: rec.sourceCvDeletedAt,
                      cvSnapshotPurgedAt: rec.cvSnapshotPurgedAt,
                    });
                    const resumable = rec.status === "interrupted" || rec.status === "paused";
                    return (
                      <div
                        key={rec.id}
                        data-testid={`live-history-row-${rec.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-subtle bg-bg-surface px-4 py-3"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-body-strong text-ink-primary">
                              {rec.roleTitle}
                              {rec.company ? ` @ ${rec.company}` : ""}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 font-caption2 ${
                                rec.status === "completed"
                                  ? "bg-state-success-soft text-state-success"
                                  : "border border-state-warning-border bg-state-warning-soft text-state-warning"
                              }`}
                            >
                              {rec.status === "interrupted"
                                ? "Interrupted"
                                : rec.status === "paused"
                                  ? "Paused"
                                  : rec.status === "active"
                                    ? "Active"
                                    : "Completed"}
                            </span>
                          </div>
                          <div className="font-caption2 text-ink-muted">
                            CV: {rec.selectedCvName} ({lineage.label}) ·{" "}
                            {rec.retentionMode === "metadata-only"
                              ? "Metadata only"
                              : rec.retentionMode === "recap-and-summary"
                                ? "Recap saved"
                                : "Transcript & recap"}{" "}
                            · {formatShortDate(rec.updatedAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {resumable && (
                            <Button
                              variant="primary"
                              size="xs"
                              onClick={() => applyContinueFromRecord(rec)}
                            >
                              <Mic size={11} />
                              <span>Continue segment</span>
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => setReviewingRecordId(rec.id)}
                          >
                            <span>Review</span>
                          </Button>
                          <button
                            type="button"
                            aria-label={`Delete live session ${rec.roleTitle}`}
                            onClick={() => setPendingDeleteLive(rec)}
                            className="rounded p-1.5 text-ink-muted transition-colors hover:bg-bg-hover hover:text-state-error"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <Dialog
          open={pendingDeleteLive !== null}
          onClose={() => setPendingDeleteLive(null)}
          title="Delete Live Interview record?"
          description={`"${pendingDeleteLive?.roleTitle || "This session"}" will be permanently removed from your local Live Interview history. Your CVs and Career Memory remain untouched.`}
          footer={
            <>
              <Button
                data-dialog-safe="true"
                variant="ghost"
                size="sm"
                onClick={() => setPendingDeleteLive(null)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (!pendingDeleteLive) return;
                  const id = pendingDeleteLive.id;
                  setPendingDeleteLive(null);
                  void window.keet.liveInterview.deleteSession(id).then((updated) => {
                    setCareer(updated);
                    if (reviewingRecordId === id) setReviewingRecordId(null);
                    feedback.info("Deleted Live Interview record", "live-interview:deleted");
                  });
                }}
              >
                Delete record
              </Button>
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] bg-bg-app lg:grid-cols-[232px_minmax(0,1fr)] lg:grid-rows-1 xl:grid-cols-[240px_minmax(0,1fr)_300px]">
      {/* Left Setup Rail (vertical sidebar >=1024px, horizontal bar <1024px) */}
      <nav
        aria-label="Live interview setup steps"
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line-subtle bg-bg-app px-3 py-2.5 lg:block lg:space-y-1 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-4 lg:py-7"
      >
        <div className="hidden px-2.5 pb-3 font-caption1 font-medium text-ink-muted lg:flex lg:items-center lg:justify-between">
          <span>Interview setup</span>
          {savedLiveSessions.length > 0 && (
            <button
              type="button"
              data-testid="live-previous-sessions-btn"
              onClick={() => setPanelTab("history")}
              className="rounded px-1.5 py-0.5 font-caption2 text-accent-text hover:bg-accent-tint"
            >
              History ({savedLiveSessions.length})
            </button>
          )}
        </div>
        {STEP_META.map((item) => {
          const active = step === item.step;
          const completed =
            (item.step === 1 && step1Done && !active) ||
            (item.step === 2 && step2Done && !active) ||
            (item.step === 3 && step3Done && !active) ||
            (item.step === 4 && validation.ready && !active);
          const reachable = canOpenStep(item.step);
          return (
            <button
              key={item.step}
              type="button"
              disabled={!reachable && !active}
              aria-current={active ? "step" : undefined}
              onClick={() => {
                if (reachable) setStep(item.step);
              }}
              className={`flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors lg:w-full lg:items-start lg:py-2.5 ${FOCUS_RING} ${
                active
                  ? "bg-bg-elevated text-ink-primary"
                  : reachable
                    ? "text-ink-secondary hover:bg-bg-subtle hover:text-ink-primary"
                    : "cursor-not-allowed text-ink-muted opacity-55"
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums transition-colors lg:mt-0.5 ${
                  completed
                    ? "bg-accent text-accent-fg"
                    : active
                      ? "border border-accent text-accent-text font-medium"
                      : "border border-line-strong text-ink-muted"
                }`}
                aria-hidden="true"
              >
                {completed ? <Check size={11} strokeWidth={2.2} /> : item.step}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-body-strong text-ink-primary">
                  {item.label}
                </span>
                <span className="hidden truncate font-caption2 text-ink-muted lg:block">
                  {stepSummary(item.step)}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Center Canvas (scrollable body + pinned step footer) */}
      <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <div className="scroll-panel min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-10 lg:py-7 xl:px-12">
          <div className="mx-auto max-w-[680px]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[24px] leading-[1.25] font-medium tracking-[-0.015em] text-ink-primary">
                {currentMeta.heading}
              </h1>
              <p className="mt-1.5 max-w-[58ch] text-[14px] leading-[1.55] text-ink-secondary">
                {currentMeta.lead}
              </p>
            </div>
            {savedLiveSessions.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                data-testid="live-open-history-button"
                onClick={() => setPanelTab("history")}
              >
                <Clock size={13} />
                <span>Previous sessions ({savedLiveSessions.length})</span>
              </Button>
            )}
          </div>

          {!continueSession && visibleInterruptedLive && (
            <div
              data-testid="live-interrupted-inline-notice"
              className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-surface px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-caption1 font-medium text-ink-primary">
                  Previous interrupted live session: {visibleInterruptedLive.roleTitle}
                  {visibleInterruptedLive.company ? ` @ ${visibleInterruptedLive.company}` : ""}
                </div>
                <div className="font-caption2 text-ink-muted">
                  Audio stopped safely on exit · Saved {formatShortDate(visibleInterruptedLive.updatedAt)}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => applyContinueFromRecord(visibleInterruptedLive)}
                >
                  <span>Continue segment</span>
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setReviewingRecordId(visibleInterruptedLive.id);
                    setPanelTab("history");
                  }}
                >
                  <span>Review</span>
                </Button>
                <button
                  type="button"
                  aria-label="Dismiss interrupted session reminder"
                  onClick={() => {
                    dismissRecoveryItem(
                      `live-${visibleInterruptedLive.id}`,
                      visibleInterruptedLive.updatedAt,
                    );
                    setDismissTick((n) => n + 1);
                  }}
                  className="rounded p-1 text-ink-muted hover:text-ink-primary"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

          {continueSession && (
            <div className="mt-5">
              <Notice
                tone="info"
                compact
                title={`Continuing interrupted Live Interview (${continueSession.roleTitle}${continueSession.company ? ` @ ${continueSession.company}` : ""})`}
                message={
                  continueNotice ||
                  "Previous audio stopped safely on exit. Confirm your setup and consent before starting a new segment."
                }
                action={
                  onDismissContinueSession && (
                    <Button variant="ghost" size="xs" onClick={onDismissContinueSession}>
                      Start fresh
                    </Button>
                  )
                }
              />
            </div>
          )}

          {!aiConfigured && (
            <div className="mt-5">
              <Notice
                tone="warning"
                compact
                message="Connect an AI provider before generating live interview suggestions."
                action={
                  <Button variant="secondary" size="xs" onClick={() => onOpenSettings("ai")}>
                    Configure AI
                  </Button>
                }
              />
            </div>
          )}

          {prefill.prefillSources.length > 0 && step < 4 && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-subtle bg-bg-surface px-4 py-2.5">
              <label
                htmlFor="live-interview-prefill"
                className="font-caption1 font-medium text-ink-secondary"
              >
                Prefill from saved prep or job analysis
              </label>
              <div className="min-w-0 w-full sm:min-w-[200px] sm:flex-1 sm:max-w-[330px]">
                <Select
                  id="live-interview-prefill"
                  value=""
                  options={[
                    ["", "Choose saved setup…"],
                    ...prefill.prefillSources.map((src): [string, string] => [src.id, src.label]),
                  ]}
                  onChange={(e) => {
                    if (e.target.value) applyPrefillSource(e.target.value);
                  }}
                />
              </div>
            </div>
          )}

          {/* Step Body */}
          <div className="mt-7 flex-1">
            {step === 1 && (
              <div className="space-y-4">
                {prefill.cvOptions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line-strong px-6 py-7">
                    <div className="text-[15px] font-medium text-ink-primary">
                      No CV added yet
                    </div>
                    <p className="mt-1 max-w-[50ch] font-body leading-relaxed text-ink-secondary">
                      Import a CV so Eave grounds live suggestions in your real projects, dates, and outcomes.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <Button variant="primary" size="md" onClick={() => setImportOpen(true)}>
                        <Upload size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>Import a CV</span>
                      </Button>
                      <Button variant="ghost" size="md" onClick={onOpenCareer}>
                        Manage CVs
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div role="radiogroup" aria-label="Candidate CV version" className="space-y-4">
                      {prefill.requiresExplicitCvChoice &&
                        draft.cvSourceKind === "cv-draft" &&
                        !draft.cvVersionId && (
                          <Notice
                            tone="info"
                            compact
                            message="Multiple CVs exist in CV Studio. Select the exact CV for this interview."
                          />
                        )}

                      {masterOptions.length > 0 && (
                        <div className="space-y-2">
                          <div className="px-0.5 font-caption1 text-ink-muted">Main CV</div>
                          {masterOptions.map(renderCvOptionRow)}
                        </div>
                      )}

                      {derivedOptions.length > 0 && (
                        <div className="space-y-2">
                          <div className="px-0.5 font-caption1 text-ink-muted">
                            Tailored &amp; specialized
                          </div>
                          {derivedOptions.map(renderCvOptionRow)}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                        <Upload size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>Import a CV</span>
                      </Button>
                      <Button variant="ghost" size="sm" onClick={onOpenCareer}>
                        Manage CVs
                      </Button>
                    </div>
                  </>
                )}

                {prefill.hasVerifiedCareerMemory && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={draft.cvSourceKind === "career-memory-only"}
                    onClick={handleSelectCareerMemoryOnly}
                    className={`flex w-full items-start gap-3.5 rounded-xl border px-4 py-3 text-left transition-colors ${FOCUS_RING} ${
                      draft.cvSourceKind === "career-memory-only"
                        ? "border-accent bg-accent-tint"
                        : "border-line bg-bg-surface hover:border-accent-border hover:bg-bg-hover"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
                        draft.cvSourceKind === "career-memory-only"
                          ? "border-accent bg-accent text-accent-fg"
                          : "border-line-strong bg-transparent text-transparent"
                      }`}
                    >
                      <Check size={11} strokeWidth={2.2} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-body-strong text-ink-primary">
                        Use Verified Career Memory only (no CV file)
                      </div>
                      <div className="mt-0.5 font-caption2 text-ink-muted">
                        Uses {prefill.verifiedRecordCount} confirmed Career Memory record
                        {prefill.verifiedRecordCount === 1 ? "" : "s"} without attaching a CV file.
                      </div>
                    </div>
                  </button>
                )}

                {prefill.excludedUnverifiedCount > 0 && (
                  <p className="font-caption2 text-ink-muted">
                    {prefill.excludedUnverifiedCount} unverified Career Memory suggestion
                    {prefill.excludedUnverifiedCount === 1 ? "" : "s"} stay excluded until approved in Career Memory.
                  </p>
                )}

                <p className="max-w-[58ch] pt-1 font-caption1 text-ink-muted">
                  Eave locks a snapshot of the CV you choose so edits you make later won&apos;t change this interview.
                </p>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="live-interview-role"
                    className="block font-caption1 font-medium text-ink-secondary"
                  >
                    Role *
                  </label>
                  <Input
                    id="live-interview-role"
                    autoComplete="off"
                    value={draft.roleTitle}
                    onChange={(e) => setDraft((prev) => ({ ...prev, roleTitle: e.target.value }))}
                    placeholder="e.g. Senior Backend Engineer"
                  />
                  {roleLen > 0 && !step2Done && (
                    <p className="font-caption2 text-state-warning" aria-live="polite">
                      Enter at least {LIVE_INTERVIEW_MIN_ROLE_CHARS} characters for the role title.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="live-interview-company"
                    className="block font-caption1 font-medium text-ink-secondary"
                  >
                    Company <span className="font-normal text-ink-muted">(optional)</span>
                  </label>
                  <Input
                    id="live-interview-company"
                    autoComplete="off"
                    value={draft.company}
                    onChange={(e) => setDraft((prev) => ({ ...prev, company: e.target.value }))}
                    placeholder="Where are you interviewing?"
                  />
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="live-interview-jd"
                    className="block font-caption1 font-medium text-ink-secondary"
                  >
                    Job description *
                  </label>
                  <Textarea
                    id="live-interview-jd"
                    autoComplete="off"
                    rows={10}
                    className="min-h-[240px]"
                    value={draft.jobDescription}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, jobDescription: e.target.value }))
                    }
                    placeholder="Paste role responsibilities, key skills, and expectations…"
                  />
                  <div
                    className="flex items-center justify-between font-caption2 tabular-nums"
                    aria-live="polite"
                  >
                    {step3Done ? (
                      <span className="inline-flex items-center gap-1 text-state-success">
                        <CheckCircle2 size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>
                          {jdWords} words ({jdLen.toLocaleString()} characters) added
                        </span>
                      </span>
                    ) : (
                      <span className="text-ink-muted">
                        Add at least {LIVE_INTERVIEW_MIN_JD_CHARS} characters ({jdLen}/{LIVE_INTERVIEW_MIN_JD_CHARS})
                      </span>
                    )}
                  </div>
                </div>

                <Disclosure
                  summary={
                    <span className="font-caption1 font-medium text-ink-secondary">
                      Optional interviewer, focus areas &amp; prep pack
                    </span>
                  }
                >
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="live-interview-interviewer"
                          className="mb-1 block font-caption2 font-medium text-ink-secondary"
                        >
                          Interviewer name / panel
                        </label>
                        <Input
                          id="live-interview-interviewer"
                          autoComplete="off"
                          value={draft.interviewerName}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, interviewerName: e.target.value }))
                          }
                          placeholder="e.g. VP Engineering"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="live-interview-areas"
                          className="mb-1 block font-caption2 font-medium text-ink-secondary"
                        >
                          Assessment areas (comma-separated)
                        </label>
                        <Input
                          id="live-interview-areas"
                          autoComplete="off"
                          value={areasText}
                          onChange={(e) => setAreasText(e.target.value)}
                          placeholder="e.g. Distributed systems, Leadership"
                        />
                      </div>
                    </div>

                    {prefill.prepOptions.length > 0 && (
                      <div>
                        <label
                          htmlFor="live-interview-prep"
                          className="mb-1 block font-caption2 font-medium text-ink-secondary"
                        >
                          Reference Interview Prep pack (guidance only)
                        </label>
                        <Select
                          id="live-interview-prep"
                          value={draft.prepPackId}
                          options={[
                            ["", "None"],
                            ...prefill.prepOptions.map((p): [string, string] => [
                              p.id,
                              `${p.title}${p.company ? ` — ${p.company}` : ""}`,
                            ]),
                          ]}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, prepPackId: e.target.value }))
                          }
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="live-interview-instructions"
                        className="mb-1 block font-caption2 font-medium text-ink-secondary"
                      >
                        Session instructions (optional)
                      </label>
                      <Input
                        id="live-interview-instructions"
                        autoComplete="off"
                        value={draft.instructions}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, instructions: e.target.value }))
                        }
                        placeholder="e.g. Keep examples focused on latency metrics"
                      />
                    </div>
                  </div>
                </Disclosure>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                {/* Readiness Checklist */}
                <div className="divide-y divide-line-subtle rounded-xl border border-line-subtle bg-bg-surface">
                  <div className="flex items-center gap-3 px-4 py-3.5">
                    {aiConfigured ? (
                      <CheckCircle2
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-state-success"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-state-warning"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-body-strong text-ink-primary">AI provider</div>
                      <div className="break-words font-caption2 leading-snug text-ink-muted">
                        {aiConfigured ? formatProviderLabel(settings) : "Not configured"}
                      </div>
                    </div>
                    <Button variant="ghost" size="xs" onClick={() => onOpenSettings("ai")}>
                      Change
                    </Button>
                  </div>

                  <div className="flex items-center gap-3 px-4 py-3.5">
                    {micEnabled && micCheck.status === "ready" ? (
                      <CheckCircle2
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-state-success"
                        aria-hidden="true"
                      />
                    ) : micEnabled && micCheck.status !== "needs-attention" ? (
                      <Mic
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-ink-muted"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-state-warning"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-body-strong text-ink-primary">Microphone</div>
                      <div className="break-words font-caption2 leading-snug text-ink-muted">
                        {!micEnabled
                          ? "Disabled in Audio settings"
                          : micCheck.status === "ready"
                            ? "Working"
                            : micCheck.status === "needs-attention"
                              ? micCheck.message || "Needs attention"
                              : "Enabled (ready to test when listening starts)"}
                      </div>
                    </div>
                    <Button variant="secondary" size="xs" onClick={() => onOpenSettings("audio")}>
                      Audio settings
                    </Button>
                  </div>

                  <div className="flex items-center gap-3 px-4 py-3.5">
                    {systemEnabled && systemCheck.status === "ready" ? (
                      <CheckCircle2
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-state-success"
                        aria-hidden="true"
                      />
                    ) : systemEnabled && systemCheck.status !== "needs-attention" ? (
                      <SlidersHorizontal
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-ink-muted"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        size={17}
                        strokeWidth={ICON_STROKE}
                        className="shrink-0 text-state-warning"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-body-strong text-ink-primary">Call / system audio</div>
                      <div className="break-words font-caption2 leading-snug text-ink-muted">
                        {!systemEnabled
                          ? "Turned off (mic & typed questions only until enabled)"
                          : systemCheck.status === "ready"
                            ? "Working"
                            : systemCheck.status === "needs-attention"
                              ? systemCheck.message || "Needs attention"
                              : "Enabled (captures interviewer voice from calls)"}
                      </div>
                    </div>
                    <Button variant="secondary" size="xs" onClick={() => onOpenSettings("audio")}>
                      Audio settings
                    </Button>
                  </div>

                  <div className="flex items-center gap-3 px-4 py-3.5">
                    {settings.stt.provider === "local-whisper" ? (
                      whisperStatus?.state === "ready" ? (
                        <CheckCircle2
                          size={17}
                          strokeWidth={ICON_STROKE}
                          className="shrink-0 text-state-success"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertTriangle
                          size={17}
                          strokeWidth={ICON_STROKE}
                          className="shrink-0 text-state-warning"
                          aria-hidden="true"
                        />
                      )
                    ) : (() => {
                      const sttKeyProvider = STT_PROVIDER_CATALOG[settings.stt.provider]?.apiKeyProvider;
                      const keyConfigured =
                        !sttKeyProvider || Boolean(settings.apiKeyStatus[sttKeyProvider]?.configured);
                      return keyConfigured ? (
                        <CheckCircle2
                          size={17}
                          strokeWidth={ICON_STROKE}
                          className="shrink-0 text-state-success"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertTriangle
                          size={17}
                          strokeWidth={ICON_STROKE}
                          className="shrink-0 text-state-warning"
                          aria-hidden="true"
                        />
                      );
                    })()}
                    <div className="min-w-0 flex-1">
                      <div className="font-body-strong text-ink-primary">Speech transcription</div>
                      <div className="break-words font-caption2 leading-snug text-ink-muted">
                        {settings.stt.provider === "local-whisper"
                          ? whisperStatus?.state === "ready"
                            ? `Local Whisper ready (${whisperStatus.activeModelId.split("/").pop()})`
                            : whisperStatus
                              ? whisperStatus.message
                              : "Checking Local Whisper status…"
                          : (() => {
                              const sttLabel = getSttProviderLabel(settings.stt.provider);
                              const sttKeyProvider = STT_PROVIDER_CATALOG[settings.stt.provider]?.apiKeyProvider;
                              const keyConfigured =
                                !sttKeyProvider || Boolean(settings.apiKeyStatus[sttKeyProvider]?.configured);
                              return keyConfigured
                                ? `${sttLabel} fast online transcription ready`
                                : `${sttLabel} API key needed`;
                            })()}
                      </div>
                    </div>
                    <Button variant="secondary" size="xs" onClick={() => onOpenSettings("speech")}>
                      {settings.stt.provider === "local-whisper" && whisperStatus && whisperStatus.state !== "ready"
                        ? "Install Whisper"
                        : "Speech settings"}
                    </Button>
                  </div>
                </div>

                {/* History & Practice */}
                <div className="divide-y divide-line-subtle rounded-xl border border-line-subtle bg-bg-surface">
                  <div className="space-y-1.5 px-4 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="live-interview-retention"
                        className="font-body-strong text-ink-primary"
                      >
                        Session history &amp; privacy
                      </label>
                      <div className="min-w-0 w-full sm:min-w-[200px] sm:flex-1 sm:max-w-[300px]">
                        <Select
                          id="live-interview-retention"
                          value={retentionMode}
                          options={[
                            ["metadata-only", "Metadata only (recommended)"],
                            ["recap-and-summary", "Save recap & summary (no audio)"],
                            ["full-transcript", "Save text transcript & recap"],
                          ]}
                          onChange={(e) =>
                            setRetentionMode(e.target.value as LiveInterviewRetentionMode)
                          }
                        />
                      </div>
                    </div>
                    <p className="font-caption2 text-ink-muted">
                      Microphone &amp; call audio are never saved to disk.{" "}
                      {retentionMode === "metadata-only"
                        ? "Only role, company, CV lineage, and Q&A counts are kept in Live Interview history."
                        : retentionMode === "recap-and-summary"
                          ? "Saves session summary and post-interview recap notes locally."
                          : "Saves summary, recap notes, and text Q&A transcript locally."}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="font-body-strong text-ink-primary">Practice mode</div>
                      <div className="font-caption2 text-ink-muted">
                        Rehearse with a simulated interviewer before your live call.
                      </div>
                    </div>
                    <Button variant="secondary" size="xs" onClick={onStartQuickPractice}>
                      Open Practice mode
                    </Button>
                  </div>
                </div>

                {!isLocalProvider && !externalAllowed && (
                  <div className="rounded-xl border border-state-warning-border bg-state-warning-soft px-4 py-3">
                    <label className="flex cursor-pointer items-start gap-2.5 font-caption1 text-ink-primary">
                      <input
                        type="checkbox"
                        checked={sessionExternalConsent}
                        onChange={(e) => setSessionExternalConsent(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-line accent-accent"
                      />
                      <span>
                        <span className="font-medium">
                          Allow external AI processing for this session:
                        </span>{" "}
                        External AI processing is off in Career Settings. Permit sending this session&apos;s locked CV, JD, and questions to{" "}
                        <strong>{providerLabel}</strong>, or{" "}
                        <button
                          type="button"
                          onClick={() => onOpenSettings("ai")}
                          className="underline hover:opacity-80"
                        >
                          switch to local Ollama
                        </button>
                        .
                      </span>
                    </label>
                  </div>
                )}

                <p className="font-caption1 text-ink-muted">
                  Use <strong className="font-medium text-ink-secondary">Start Live Interview</strong> to begin audio capture now, or{" "}
                  <strong className="font-medium text-ink-secondary">Lock Context (Manual Ready)</strong> to use typed questions first.
                </p>
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Pinned Bottom Step Navigation Bar */}
        <div className="shrink-0 border-t border-line-subtle bg-bg-app px-4 py-3 sm:px-6 lg:px-10 xl:px-12">
          <div className="mx-auto flex max-w-[680px] flex-wrap items-center gap-2.5">
            {step > 1 && (
              <Button
                variant="ghost"
                size="md"
                onClick={() => setStep((prev) => (prev > 1 ? ((prev - 1) as SetupStep) : 1))}
              >
                <ArrowLeft size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Back</span>
              </Button>
            )}
            <span className="min-w-0 flex-1 font-caption1 text-ink-muted">
              {disabledHint}
            </span>
            {step < 4 ? (
              <Button
                variant="primary"
                size="md"
                aria-label={currentMeta.nextAria}
                disabled={!canAdvanceCurrent}
                onClick={() => setStep((prev) => ((prev + 1) as SetupStep))}
              >
                <span>{step === 3 ? "Review setup" : "Continue"}</span>
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  disabled={!validation.ready || listening}
                  onClick={() => handleLock(false)}
                  title="Lock CV, role, and JD snapshot without opening microphone/system audio yet"
                >
                  <ShieldCheck size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Lock Context (Manual Ready)</span>
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  disabled={!validation.ready || !consentSatisfied || listening}
                  onClick={() => handleLock(true)}
                >
                  <Mic size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Start Live Interview</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right Live Interview Summary Rail (desktop xl+) */}
      <aside
        aria-label="Interview summary"
        className="scroll-panel hidden min-h-0 flex-col overflow-y-auto border-l border-line-subtle px-6 py-7 xl:flex"
      >
        <h2 className="mb-3 font-body-strong text-ink-primary">Your interview</h2>

        <div className="divide-y divide-line-subtle">
          <div className="flex items-start justify-between gap-2.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-caption2 text-ink-muted">CV</div>
              <div
                className={`mt-0.5 truncate font-body ${
                  draft.cvSourceKind === "career-memory-only" || selectedCvOption
                    ? "text-ink-primary"
                    : "text-ink-muted"
                }`}
              >
                {draft.cvSourceKind === "career-memory-only"
                  ? "Verified Career Memory"
                  : selectedCvOption?.name || "Not set"}
              </div>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setStep(1)}>
              Edit
            </Button>
          </div>

          <div className="flex items-start justify-between gap-2.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-caption2 text-ink-muted">Role</div>
              <div
                className={`mt-0.5 truncate font-body ${
                  draft.roleTitle.trim() ? "text-ink-primary" : "text-ink-muted"
                }`}
              >
                {draft.roleTitle.trim() || "Not set"}
              </div>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setStep(2)}>
              Edit
            </Button>
          </div>

          <div className="flex items-start justify-between gap-2.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-caption2 text-ink-muted">Company</div>
              <div
                className={`mt-0.5 truncate font-body ${
                  draft.company.trim() ? "text-ink-primary" : "text-ink-muted"
                }`}
              >
                {draft.company.trim() || "Not set"}
              </div>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setStep(2)}>
              Edit
            </Button>
          </div>

          <div className="flex items-start justify-between gap-2.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-caption2 text-ink-muted">Job description</div>
              <div
                className={`mt-0.5 font-body ${
                  jdWords > 0 ? "text-ink-primary" : "text-ink-muted"
                }`}
              >
                {jdWords > 0 ? `${jdWords} words` : "Not set"}
              </div>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setStep(3)}>
              Edit
            </Button>
          </div>

          {(parsedAreas.length > 0 || chosenPrepPack || draft.interviewerName.trim()) && (
            <div className="flex items-start justify-between gap-2.5 py-3">
              <div className="min-w-0 flex-1">
                <div className="font-caption2 text-ink-muted">Details</div>
                <div className="mt-0.5 font-caption1 text-ink-secondary">
                  {[
                    draft.interviewerName.trim() ? draft.interviewerName.trim() : "",
                    parsedAreas.length > 0 ? `${parsedAreas.length} focus areas` : "",
                    chosenPrepPack ? chosenPrepPack.title : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <Button variant="ghost" size="xs" onClick={() => setStep(3)}>
                Edit
              </Button>
            </div>
          )}
        </div>
      </aside>

      {career && (
        <CvImportModal
          isOpen={importOpen}
          career={career}
          settings={settings}
          saving={savingCareer}
          onCompleted={handleImportCompleted}
          onClose={() => setImportOpen(false)}
          onSaveCareer={handleSaveCareerFromImport}
        />
      )}
    </div>
  );
}
