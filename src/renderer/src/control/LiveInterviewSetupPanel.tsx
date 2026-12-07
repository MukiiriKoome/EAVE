import { useEffect, useMemo, useState } from "react";
import type {
  CareerProfileUnion,
  LiveInterviewRetentionMode,
  LiveInterviewSessionRecord,
} from "@shared/career";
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
import type { LiveInterviewContextSnapshot, RendererSettings } from "@shared/types";
import { formatShortDate } from "../career/careerUiHelpers";
import { CvImportModal, type CvImportCompletionResult } from "../career/CvImportModal";
import { EmptyCvStateCard } from "../career/EmptyCvStateCard";
import { Disclosure } from "../components/Disclosure";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  FileText,
  ICON_STROKE,
  Mic,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
} from "../components/icons";
import {
  Button,
  Card,
  FOCUS_RING,
  Input,
  Notice,
  Select,
  Textarea,
} from "../components/ui";
import { feedback } from "../lib/feedbackService";
import { useStore } from "../store";
import type { SettingsSection } from "./SettingsPanel";

type SetupStep = 1 | 2 | 3 | 4;

const STEP_META: Array<{ step: SetupStep; shortLabel: string }> = [
  { step: 1, shortLabel: "CV" },
  { step: 2, shortLabel: "Opportunity" },
  { step: 3, shortLabel: "Job details" },
  { step: 4, shortLabel: "Review" },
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

/**
 * Progressive 4-step guided Live Interview setup inside Conversations (`persona === "interview"`).
 * Guides users calmly from CV choice -> Role & Company -> Job Description -> Review & Start,
 * while reusing canonical Career & CV Studio records and locking an immutable snapshot.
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

  // Keep selected CV honest if the chosen CV is deleted or archived from CV Studio while setup is open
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
  const step1Done = validation.cvUsable;
  const step2Done = roleLen >= LIVE_INTERVIEW_MIN_ROLE_CHARS;
  const step3Done = jdLen >= LIVE_INTERVIEW_MIN_JD_CHARS;
  const canOpenStep = (target: SetupStep): boolean => {
    if (target === 1) return true;
    if (target === 2) return step1Done;
    if (target === 3) return step1Done && step2Done;
    return validation.ready;
  };

  const isLocalProvider = !isExternalProviderDestination(settings.llm.provider, settings.endpoints);
  const providerLabel = PROVIDER_CATALOG[settings.llm.provider]?.name ?? settings.llm.provider;
  const externalAllowed = Boolean(career?.contextSettings.allowExternalAiProcessing);
  const consentSatisfied = isLocalProvider || externalAllowed || sessionExternalConsent;
  const systemAudioOff = !settings.capture.systemEnabled;

  const selectedCvOption = prefill.cvOptions.find((c) => c.id === draft.cvVersionId);
  const chosenPrepPack = prefill.prepOptions.find((p) => p.id === draft.prepPackId);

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

  if (loading) {
    return (
      <div className="mx-auto flex h-full w-full max-w-[600px] items-center justify-center px-6 py-8">
        <p className="font-body text-ink-muted">Loading your CV &amp; Career context…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[640px] space-y-4 py-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Briefcase size={16} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
            <h3 className="font-title3 text-ink-primary">Live Interview Setup</h3>
          </div>
          <p className="mt-1 font-caption1 text-ink-secondary">
            Set your CV, role, and job description step by step. Later CV edits won&apos;t change this call.
          </p>
        </div>
        <Button
          variant="ghost"
          size="xs"
          onClick={onStartQuickPractice}
          title="Open mock Interview Practice simulator instead"
        >
          Practice mode
        </Button>
      </div>

      {/* Stepper */}
      <nav
        aria-label="Live interview setup steps"
        className="grid grid-cols-4 gap-1.5 rounded-lg border border-line-subtle bg-bg-subtle p-1"
      >
        {STEP_META.map((item) => {
          const active = step === item.step;
          const completed =
            (item.step === 1 && step1Done && step > 1) ||
            (item.step === 2 && step2Done && step > 2) ||
            (item.step === 3 && step3Done && step > 3) ||
            (item.step === 4 && validation.ready && step === 4);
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
              className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-caption1 transition-colors ${FOCUS_RING} ${
                active
                  ? "bg-bg-surface text-ink-primary font-medium shadow-xs border border-line-subtle"
                  : completed
                    ? "text-ink-primary hover:bg-bg-hover cursor-pointer"
                    : reachable
                      ? "text-ink-secondary hover:bg-bg-hover cursor-pointer"
                      : "text-ink-muted opacity-60 cursor-not-allowed"
              }`}
            >
              {completed ? (
                <CheckCircle2 size={13} strokeWidth={ICON_STROKE} className="text-state-success shrink-0" aria-hidden="true" />
              ) : (
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-caption2 tabular-nums ${
                    active
                      ? "bg-accent text-accent-fg font-medium"
                      : "bg-bg-elevated text-ink-muted"
                  }`}
                >
                  {item.step}
                </span>
              )}
              <span className="truncate">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {continueSession && (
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
      )}

      {!aiConfigured && (
        <Notice
          tone="warning"
          compact
          message="Connect an AI provider before generating live suggestions."
          action={
            <Button variant="secondary" size="xs" onClick={() => onOpenSettings("ai")}>
              Configure AI
            </Button>
          }
        />
      )}

      {prefill.prefillSources.length > 0 && step < 4 && (
        <Card className="p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="live-interview-prefill"
              className="font-caption1 font-medium text-ink-secondary"
            >
              Prefill from saved application or prep
            </label>
            <div className="min-w-[240px] flex-1 sm:max-w-[340px]">
              <Select
                id="live-interview-prefill"
                value=""
                options={[
                  ["", "Choose saved job analysis or prep setup…"],
                  ...prefill.prefillSources.map((src): [string, string] => [src.id, src.label]),
                ]}
                onChange={(e) => {
                  if (e.target.value) applyPrefillSource(e.target.value);
                }}
              />
            </div>
          </div>
        </Card>
      )}

      {/* Main Step Card */}
      <Card className="p-5 space-y-4">
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="font-body-strong text-ink-primary">
                  Which CV should Eave use for this interview?
                </h4>
                <p className="mt-0.5 font-caption1 text-ink-secondary">
                  Choose an existing CV or import a new one right here.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="secondary" size="xs" onClick={() => setImportOpen(true)}>
                  <Upload size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Import CV</span>
                </Button>
                <Button variant="ghost" size="xs" onClick={onOpenCareer}>
                  CV Studio
                </Button>
              </div>
            </div>

            {prefill.cvOptions.length === 0 ? (
              <EmptyCvStateCard
                compact
                title="No CV added yet"
                description="Add a CV so Eave grounds live suggestions in your real projects, dates, and experience."
                primaryLabel="Add your CV"
                onPrimary={() => setImportOpen(true)}
                secondaryLabel="Open CV Studio"
                onSecondary={onOpenCareer}
              />
            ) : (
              <div className="space-y-2" role="radiogroup" aria-label="Candidate CV version">
                {prefill.requiresExplicitCvChoice &&
                  draft.cvSourceKind === "cv-draft" &&
                  !draft.cvVersionId && (
                    <Notice
                      tone="info"
                      compact
                      message="Multiple CVs exist in CV Studio. Select the exact CV for this interview."
                    />
                  )}
                {prefill.cvOptions.length === 1 && (
                  <p className="font-caption2 text-ink-muted">
                    Using your {prefill.cvOptions[0].kind === "master" ? "Master CV" : prefill.cvOptions[0].name}. You can create tailored versions anytime in CV Studio.
                  </p>
                )}

                {prefill.cvOptions.map((opt) => {
                  const checked =
                    draft.cvSourceKind === "cv-draft" && draft.cvVersionId === opt.id;
                  return (
                    <label
                      key={opt.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                        checked
                          ? "border-accent bg-accent-tint/20"
                          : "border-line-subtle bg-bg-surface hover:border-line-strong hover:bg-bg-hover"
                      }`}
                    >
                      <input
                        type="radio"
                        name="live-cv-choice"
                        checked={checked}
                        onChange={() => handleSelectCvDraft(opt.id)}
                        className="mt-1 h-4 w-4 accent-accent"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-body-strong text-ink-primary truncate">
                            {opt.name}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <span className="rounded-full border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary">
                              {opt.kind === "master"
                                ? "Master CV"
                                : opt.kind === "specialized"
                                  ? "Specialized"
                                  : "Tailored"}
                            </span>
                            {!opt.usable ? (
                              <span className="rounded-full border border-state-error-border bg-state-error-soft px-2 py-0.5 font-caption2 text-state-error">
                                Poor extraction
                              </span>
                            ) : opt.reviewStatus === "unreviewed" || opt.quality === "needs-review" ? (
                              <span className="rounded-full border border-state-warning-border bg-state-warning-soft px-2 py-0.5 font-caption2 text-state-warning">
                                {opt.reviewStatus === "unreviewed" ? "Unreviewed" : "Needs review"}
                              </span>
                            ) : (
                              <span className="rounded-full border border-state-success-border bg-state-success-soft px-2 py-0.5 font-caption2 text-state-success">
                                Ready
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="font-caption2 text-ink-muted flex flex-wrap gap-x-2">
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
                            className="mt-1.5"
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
                    </label>
                  );
                })}
              </div>
            )}

            {prefill.hasVerifiedCareerMemory && (
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                  draft.cvSourceKind === "career-memory-only"
                    ? "border-accent bg-accent-tint/20"
                    : "border-line-subtle bg-bg-subtle hover:border-line-strong"
                }`}
              >
                <input
                  type="radio"
                  name="live-cv-choice"
                  checked={draft.cvSourceKind === "career-memory-only"}
                  onChange={handleSelectCareerMemoryOnly}
                  className="mt-1 h-4 w-4 accent-accent"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-caption1 font-medium text-ink-primary">
                    Continue without a CV file (Verified Career Memory only)
                  </div>
                  <div className="font-caption2 text-ink-muted">
                    Uses your {prefill.verifiedRecordCount} confirmed Career Memory item
                    {prefill.verifiedRecordCount === 1 ? "" : "s"}; project bullets from CV documents won&apos;t be attached.
                  </div>
                </div>
              </label>
            )}

            {prefill.excludedUnverifiedCount > 0 && (
              <p className="font-caption2 text-ink-muted">
                {prefill.excludedUnverifiedCount} unverified Career Memory suggestion
                {prefill.excludedUnverifiedCount === 1 ? "" : "s"} stay excluded until approved.
              </p>
            )}

            <div className="flex items-center justify-end pt-1">
              <Button
                variant="primary"
                size="sm"
                disabled={!step1Done}
                onClick={() => setStep(2)}
              >
                <span>Continue to Opportunity</span>
                <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h4 className="font-body-strong text-ink-primary">
                What role are you interviewing for?
              </h4>
              <p className="mt-0.5 font-caption1 text-ink-secondary">
                Tell Eave the position title and, optionally, the company.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="live-interview-role"
                  className="mb-1 block font-caption1 font-medium text-ink-primary"
                >
                  Target role / title *
                </label>
                <Input
                  id="live-interview-role"
                  autoComplete="off"
                  value={draft.roleTitle}
                  onChange={(e) => setDraft((prev) => ({ ...prev, roleTitle: e.target.value }))}
                  placeholder="e.g. Senior Backend Engineer…"
                />
                {roleLen > 0 && !step2Done && (
                  <p className="mt-1 font-caption2 text-state-warning" aria-live="polite">
                    Enter at least {LIVE_INTERVIEW_MIN_ROLE_CHARS} characters for the role title.
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="live-interview-company"
                  className="mb-1 block font-caption1 font-medium text-ink-secondary"
                >
                  Company (optional)
                </label>
                <Input
                  id="live-interview-company"
                  autoComplete="off"
                  value={draft.company}
                  onChange={(e) => setDraft((prev) => ({ ...prev, company: e.target.value }))}
                  placeholder="e.g. Paystack…"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
                <ArrowLeft size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Back</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!step2Done}
                onClick={() => setStep(3)}
              >
                <span>Continue to Job details</span>
                <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h4 className="font-body-strong text-ink-primary">
                Add the job description
              </h4>
              <p className="mt-0.5 font-caption1 text-ink-secondary">
                Paste what the team is hiring for so Eave highlights the right stories from your CV.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="live-interview-jd"
                className="block font-caption1 font-medium text-ink-primary"
              >
                Job Description *
              </label>
              <Textarea
                id="live-interview-jd"
                autoComplete="off"
                rows={6}
                value={draft.jobDescription}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, jobDescription: e.target.value }))
                }
                placeholder="Paste role responsibilities, key skills, and expectations…"
              />
              <div className="flex items-center justify-between font-caption2 tabular-nums" aria-live="polite">
                {step3Done ? (
                  <span className="inline-flex items-center gap-1 text-state-success">
                    <CheckCircle2 size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Job description ready ({jdLen.toLocaleString()} characters)</span>
                  </span>
                ) : (
                  <span className="text-ink-secondary">
                    Add at least {LIVE_INTERVIEW_MIN_JD_CHARS} characters so Eave can match your experience ({jdLen}/{LIVE_INTERVIEW_MIN_JD_CHARS})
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
                      Interviewer Name / Panel
                    </label>
                    <Input
                      id="live-interview-interviewer"
                      autoComplete="off"
                      value={draft.interviewerName}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, interviewerName: e.target.value }))
                      }
                      placeholder="e.g. VP Engineering…"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="live-interview-areas"
                      className="mb-1 block font-caption2 font-medium text-ink-secondary"
                    >
                      Assessment Areas (comma-separated)
                    </label>
                    <Input
                      id="live-interview-areas"
                      autoComplete="off"
                      value={areasText}
                      onChange={(e) => setAreasText(e.target.value)}
                      placeholder="e.g. Distributed systems, Leadership…"
                    />
                  </div>
                </div>

                {prefill.prepOptions.length > 0 && (
                  <div>
                    <label
                      htmlFor="live-interview-prep"
                      className="mb-1 block font-caption2 font-medium text-ink-secondary"
                    >
                      Reference Interview Prep Pack (guidance only)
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
                    Session Instructions (optional)
                  </label>
                  <Input
                    id="live-interview-instructions"
                    autoComplete="off"
                    value={draft.instructions}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, instructions: e.target.value }))
                    }
                    placeholder="e.g. Highlight payment idempotency metrics concisely…"
                  />
                </div>
              </div>
            </Disclosure>

            <div className="flex items-center justify-between gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
                <ArrowLeft size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Back</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!step3Done}
                onClick={() => setStep(4)}
              >
                <span>Review &amp; Start</span>
                <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h4 className="font-body-strong text-ink-primary">
                Review your interview setup
              </h4>
              <p className="mt-0.5 font-caption1 text-ink-secondary">
                Starting locks these details for this live call so later CV edits won&apos;t interfere.
              </p>
            </div>

            {/* Summary Review Rows */}
            <div className="divide-y divide-line-subtle rounded-lg border border-line-subtle bg-bg-subtle">
              <div className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-caption2 font-medium text-ink-muted">
                    <FileText size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span>Candidate CV</span>
                  </div>
                  <div className="mt-0.5 font-body-strong text-ink-primary truncate">
                    {validation.selectedCvName || selectedCvOption?.name || "None selected"}
                  </div>
                  {selectedCvOption && (
                    <div className="font-caption2 text-ink-muted">
                      {selectedCvOption.kind === "master"
                        ? "Master CV"
                        : selectedCvOption.kind === "specialized"
                          ? "Specialized CV"
                          : "Tailored CV"}{" "}
                      · v{selectedCvOption.versionCount} · Updated{" "}
                      {formatShortDate(selectedCvOption.updatedAt)}
                    </div>
                  )}
                </div>
                <Button variant="ghost" size="xs" onClick={() => setStep(1)}>
                  Edit
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="font-caption2 font-medium text-ink-muted">Opportunity</div>
                  <div className="mt-0.5 font-body-strong text-ink-primary truncate">
                    {draft.roleTitle.trim()}
                    {draft.company.trim() ? ` @ ${draft.company.trim()}` : ""}
                  </div>
                </div>
                <Button variant="ghost" size="xs" onClick={() => setStep(2)}>
                  Edit
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-caption2 font-medium text-ink-muted">
                    Job description ({jdLen.toLocaleString()} chars)
                  </div>
                  <p className="mt-0.5 font-caption1 text-ink-secondary line-clamp-2">
                    {draft.jobDescription.trim()}
                  </p>
                  {(draft.interviewerName.trim() || parsedAreas.length > 0 || chosenPrepPack) && (
                    <div className="mt-1 font-caption2 text-ink-muted">
                      {[
                        draft.interviewerName.trim() ? `Interviewer: ${draft.interviewerName.trim()}` : "",
                        parsedAreas.length > 0 ? `${parsedAreas.length} focus areas` : "",
                        chosenPrepPack ? `Prep: ${chosenPrepPack.title}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  )}
                </div>
                <Button variant="ghost" size="xs" onClick={() => setStep(3)}>
                  Edit
                </Button>
              </div>
            </div>

            {/* Session History & Privacy Retention Choice */}
            <div className="rounded-md border border-line-subtle bg-bg-subtle px-3 py-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="live-interview-retention"
                  className="font-caption1 font-medium text-ink-primary"
                >
                  Session History &amp; Privacy
                </label>
                <div className="min-w-[230px] flex-1 sm:max-w-[320px]">
                  <Select
                    id="live-interview-retention"
                    value={retentionMode}
                    options={[
                      ["metadata-only", "Metadata only (recommended default)"],
                      ["recap-and-summary", "Save recap & rolling summary (no audio)"],
                      ["full-transcript", "Save full text transcript & recap (no audio)"],
                    ]}
                    onChange={(e) => setRetentionMode(e.target.value as LiveInterviewRetentionMode)}
                  />
                </div>
              </div>
              <p className="font-caption2 text-ink-muted">
                Microphone &amp; call audio are never saved to disk.{" "}
                {retentionMode === "metadata-only"
                  ? "Only role, company, CV lineage, and Q&A counts are stored in Interview Prep history."
                  : retentionMode === "recap-and-summary"
                    ? "Saves metadata plus rolling summary and post-interview recap notes locally."
                    : "Saves metadata, rolling summary, post-interview recap, and text Q&A transcript locally."}
              </p>
            </div>

            {/* Truthful Consent & Audio Source Status */}
            {!isLocalProvider && !externalAllowed && (
              <div className="rounded-md border border-state-warning-border bg-state-warning-soft px-3 py-2.5">
                <label className="flex cursor-pointer items-start gap-2.5 font-caption1 text-ink-primary">
                  <input
                    type="checkbox"
                    checked={sessionExternalConsent}
                    onChange={(e) => setSessionExternalConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-line accent-accent"
                  />
                  <span>
                    <span className="font-medium">Allow external AI processing for this session:</span>{" "}
                    External AI processing is currently off in Career Settings. Check to permit sending this session&apos;s locked CV, JD, and live questions to{" "}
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

            {systemAudioOff && (
              <div className="flex items-start gap-2 rounded-md border border-line-subtle bg-bg-subtle px-3 py-2 font-caption2 text-ink-secondary">
                <AlertTriangle
                  size={14}
                  strokeWidth={ICON_STROKE}
                  className="mt-0.5 shrink-0 text-state-warning"
                  aria-hidden="true"
                />
                <span className="flex-1">
                  Call / system audio capture is currently off. Only microphone (&ldquo;You&rdquo;) and typed questions will be captured until you enable System Audio.
                </span>
                <Button variant="ghost" size="xs" onClick={() => onOpenSettings("audio")}>
                  <SlidersHorizontal size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Audio</span>
                </Button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setStep(3)}>
                <ArrowLeft size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Back</span>
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!validation.ready || listening}
                  onClick={() => handleLock(false)}
                  title="Lock CV, role, and JD snapshot without opening microphone/system audio yet"
                >
                  <ShieldCheck size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Lock Context (Manual Ready)</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!validation.ready || !consentSatisfied || listening}
                  onClick={() => handleLock(true)}
                >
                  <Mic size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Start Live Interview</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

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
