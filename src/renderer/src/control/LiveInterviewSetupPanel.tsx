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
  validateLiveInterviewSetup,
  type LiveInterviewPrefillBundle,
  type LiveInterviewSetupDraft,
} from "@shared/liveInterviewContext";
import { formatShortDate } from "../career/careerUiHelpers";
import { isExternalProviderDestination, PROVIDER_CATALOG } from "@shared/providers";
import type { LiveInterviewContextSnapshot, RendererSettings } from "@shared/types";
import { CvImportModal } from "../career/CvImportModal";
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ChevronDown,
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
 * Integrated Live Interview Context setup inside Conversations (`persona === "interview"`).
 * Reuses Career & CV Studio records + canonical CvImportModal to lock an immutable session snapshot.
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
  const [draft, setDraft] = useState<LiveInterviewSetupDraft>(EMPTY_DRAFT);
  const [areasText, setAreasText] = useState("");
  const [retentionMode, setRetentionMode] = useState<LiveInterviewRetentionMode>(storeRetention);
  const [continueNotice, setContinueNotice] = useState<string | null>(null);
  const [initializedFromCareer, setInitializedFromCareer] = useState(false);
  const [appliedContinueId, setAppliedContinueId] = useState<string | null>(null);
  const [showOptional, setShowOptional] = useState(false);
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
      return;
    }
    if (!initializedFromCareer) {
      setDraft(prefill.initialDraft);
      setAreasText(prefill.initialDraft.assessmentAreas.join(", "));
      setInitializedFromCareer(true);
    }
  }, [
    loading,
    initializedFromCareer,
    prefill,
    continueSession,
    appliedContinueId,
    career,
  ]);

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

  const isLocalProvider = !isExternalProviderDestination(settings.llm.provider, settings.endpoints);
  const providerLabel = PROVIDER_CATALOG[settings.llm.provider]?.name ?? settings.llm.provider;
  const externalAllowed = Boolean(career?.contextSettings.allowExternalAiProcessing);
  const consentSatisfied = isLocalProvider || externalAllowed || sessionExternalConsent;
  const systemAudioOff = !settings.capture.systemEnabled;

  const selectedCvOption = prefill.cvOptions.find((c) => c.id === draft.cvVersionId);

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

  const handleCvSelectionChange = (val: string): void => {
    if (val === "__career_memory__") {
      setDraft((prev) => ({
        ...prev,
        cvSourceKind: "career-memory-only",
        cvVersionId: "career-memory",
      }));
      return;
    }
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

  const handleSaveCareerFromImport = async (
    next: CareerProfileUnion,
    toastMsg?: string,
  ): Promise<boolean> => {
    setSavingCareer(true);
    try {
      const saved = await window.keet.career.save(next);
      setCareer(saved);
      const nextBundle = buildLiveInterviewPrefillOptions(saved);
      const bestUsable = nextBundle.cvOptions.find((c) => c.usable);
      if (bestUsable) {
        setDraft((prev) => ({
          ...prev,
          cvSourceKind: "cv-draft",
          cvVersionId: bestUsable.id,
        }));
      }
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
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Briefcase size={16} strokeWidth={ICON_STROKE} className="text-accent-text" />
            <h3 className="font-title3 text-ink-primary">Live Interview Setup</h3>
            <span className="rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text">
              Required before starting
            </span>
          </div>
          <p className="mt-1 font-caption1 text-ink-secondary">
            Choose the exact CV, target role, and job description for this live call. Later edits to your CVs will not affect this session.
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

      {continueSession && (
        <Notice
          tone="info"
          compact
          title={`Continuing from earlier interrupted Live Interview (${continueSession.roleTitle}${continueSession.company ? ` @ ${continueSession.company}` : ""})`}
          message={
            continueNotice ||
            "Previous audio stopped safely on exit. Confirm your CV, retention choice, and external AI consent before starting a new live segment."
          }
          action={
            onDismissContinueSession && (
              <Button variant="ghost" size="xs" onClick={onDismissContinueSession}>
                Start fresh instead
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

      {prefill.prefillSources.length > 0 && (
        <Card className="p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="live-interview-prefill"
              className="font-caption1 font-medium text-ink-secondary"
            >
              Prefill from saved application or prep setup
            </label>
            <div className="min-w-[240px] flex-1 sm:max-w-[340px]">
              <Select
                id="live-interview-prefill"
                value=""
                options={[
                  ["", "Choose saved job analysis or interview config…"],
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

      <Card className="space-y-3.5 p-4">
        {/* 1. Candidate CV selection */}
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="live-interview-cv-select"
              className="flex items-center gap-1.5 font-caption1 font-medium text-ink-primary"
            >
              <FileText size={14} strokeWidth={ICON_STROKE} />
              <span>Candidate CV Version *</span>
            </label>
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="xs" onClick={() => setImportOpen(true)}>
                <Upload size={12} strokeWidth={ICON_STROKE} />
                <span>Import CV</span>
              </Button>
              <Button variant="ghost" size="xs" onClick={onOpenCareer}>
                <span>CV Studio</span>
              </Button>
            </div>
          </div>

          <Select
            id="live-interview-cv-select"
            value={
              draft.cvSourceKind === "career-memory-only"
                ? "__career_memory__"
                : draft.cvVersionId
            }
            options={[
              ...(prefill.cvOptions.length === 0
                ? ([["", "No usable CV draft found — import a CV first"]] as [string, string][])
                : prefill.requiresExplicitCvChoice && !draft.cvVersionId
                  ? ([
                      [
                        "",
                        `Multiple CVs available (${prefill.cvOptions.filter((o) => o.usable).length}) — choose which CV to use…`,
                      ],
                    ] as [string, string][])
                  : []),
              ...prefill.cvOptions.map((opt): [string, string] => [
                opt.id,
                `${opt.name} (${opt.kind === "master" ? "Master CV" : opt.kind}${
                  opt.company ? ` · ${opt.company}` : opt.targetRole ? ` · ${opt.targetRole}` : ""
                } · v${opt.versionCount} · ${formatShortDate(opt.updatedAt)})${
                  opt.usable
                    ? opt.reviewStatus === "unreviewed"
                      ? " — unreviewed import"
                      : opt.quality === "needs-review"
                        ? " — needs review"
                        : " — Ready"
                    : " — Poor extraction (blocked)"
                }`,
              ]),
              ...(prefill.hasVerifiedCareerMemory
                ? ([
                    [
                      "__career_memory__",
                      `Verified Career Memory only (${prefill.verifiedRecordCount} confirmed items)`,
                    ],
                  ] as [string, string][])
                : []),
            ]}
            onChange={(e) => handleCvSelectionChange(e.target.value)}
          />

          {prefill.requiresExplicitCvChoice && draft.cvSourceKind === "cv-draft" && !draft.cvVersionId && (
            <p className="mt-1 font-caption2 text-state-warning">
              You have multiple usable CVs in CV Studio. Select which specific CV should ground this interview so Eave never guesses the wrong resume.
            </p>
          )}

          {selectedCvOption && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 font-caption2 text-ink-muted">
              <span>Version v{selectedCvOption.versionCount}</span>
              <span>· Updated {formatShortDate(selectedCvOption.updatedAt)}</span>
              {selectedCvOption.sourceDocumentName && (
                <span>· Source: {selectedCvOption.sourceDocumentName}</span>
              )}
              {selectedCvOption.reviewStatus === "unreviewed" && (
                <span className="rounded bg-state-warning-soft px-1.5 py-0.5 text-state-warning">
                  Unreviewed extraction
                </span>
              )}
            </div>
          )}

          {selectedCvOption && !selectedCvOption.usable && (
            <Notice
              tone="error"
              compact
              className="mt-2"
              message={
                selectedCvOption.reason ||
                "Selected CV extraction quality is poor. Re-import or review it in CV Studio before starting."
              }
              action={
                <Button variant="secondary" size="xs" onClick={onOpenCareer}>
                  Review in CV Studio
                </Button>
              }
            />
          )}

          {selectedCvOption && selectedCvOption.usable && selectedCvOption.quality === "needs-review" && (
            <p className="mt-1 font-caption2 text-state-warning">
              {selectedCvOption.reason}
            </p>
          )}

          {prefill.excludedUnverifiedCount > 0 && (
            <p className="mt-1 font-caption2 text-ink-muted">
              {prefill.excludedUnverifiedCount} unverified/AI-suggested Career Memory item
              {prefill.excludedUnverifiedCount === 1 ? "" : "s"} will remain excluded until reviewed in Career Memory.
            </p>
          )}
        </div>

        {/* 2. Target Role + Optional Company */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="live-interview-role"
              className="mb-1 block font-caption1 font-medium text-ink-primary"
            >
              Target Role / Title *
            </label>
            <Input
              id="live-interview-role"
              value={draft.roleTitle}
              onChange={(e) => setDraft((prev) => ({ ...prev, roleTitle: e.target.value }))}
              placeholder="e.g. Senior Backend Engineer"
            />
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
              value={draft.company}
              onChange={(e) => setDraft((prev) => ({ ...prev, company: e.target.value }))}
              placeholder="e.g. Paystack"
            />
          </div>
        </div>

        {/* 3. Job Description */}
        <div>
          <label
            htmlFor="live-interview-jd"
            className="mb-1 block font-caption1 font-medium text-ink-primary"
          >
            Job Description *
          </label>
          <Textarea
            id="live-interview-jd"
            rows={4}
            value={draft.jobDescription}
            onChange={(e) => setDraft((prev) => ({ ...prev, jobDescription: e.target.value }))}
            placeholder="Paste the role responsibilities, required skills, and context for this interview…"
          />
        </div>

        {/* 4. Session History & Privacy Retention Choice */}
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

        {/* 5. Collapsible Optional Interview Details */}
        <div>
          <button
            type="button"
            onClick={() => setShowOptional((v) => !v)}
            aria-expanded={showOptional}
            className={`inline-flex items-center gap-1.5 font-caption1 font-medium text-ink-secondary hover:text-ink-primary ${FOCUS_RING}`}
          >
            <ChevronDown
              size={14}
              strokeWidth={ICON_STROKE}
              className={`transition-transform duration-150 ${showOptional ? "rotate-180" : ""}`}
            />
            <span>Optional interviewer, focus areas &amp; prep pack</span>
          </button>

          {showOptional && (
            <div className="mt-2.5 space-y-3 border-t border-line-subtle pt-3">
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
                    Assessment Areas (comma-separated)
                  </label>
                  <Input
                    id="live-interview-areas"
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
                  value={draft.instructions}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, instructions: e.target.value }))
                  }
                  placeholder="e.g. Highlight payment idempotency metrics concisely"
                />
              </div>
            </div>
          )}
        </div>

        {/* 5. Truthful Consent & Audio Source Status */}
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
            />
            <span className="flex-1">
              Call / system audio capture is currently off. Only microphone (&ldquo;You&rdquo;) and typed questions will be captured until you enable System Audio.
            </span>
            <Button variant="ghost" size="xs" onClick={() => onOpenSettings("audio")}>
              <SlidersHorizontal size={12} strokeWidth={ICON_STROKE} />
              <span>Audio</span>
            </Button>
          </div>
        )}

        {/* Validation summary */}
        {!validation.ready && (
          <div className="rounded-md border border-line-subtle bg-bg-subtle px-3 py-2 font-caption2 text-ink-secondary">
            <span className="font-medium text-ink-primary">Required to lock interview context:</span>{" "}
            {validation.missingFields.join(", ") || validation.blockingReasons[0]}
          </div>
        )}

        {validation.ready && (
          <div className="flex items-center gap-1.5 font-caption2 text-state-success">
            <CheckCircle2 size={13} strokeWidth={ICON_STROKE} />
            <span>
              Ready to lock snapshot: {validation.selectedCvName} + {draft.roleTitle.trim()}
              {draft.company.trim() ? ` @ ${draft.company.trim()}` : ""}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            variant="secondary"
            size="sm"
            disabled={!validation.ready || listening}
            onClick={() => handleLock(false)}
            title="Lock CV, role, and JD snapshot without opening microphone/system audio yet"
          >
            <ShieldCheck size={14} strokeWidth={ICON_STROKE} />
            <span>Lock Context (Manual Ready)</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!validation.ready || !consentSatisfied || listening}
            onClick={() => handleLock(true)}
          >
            <Mic size={14} strokeWidth={ICON_STROKE} />
            <span>Start Live Interview</span>
          </Button>
        </div>
      </Card>

      {career && (
        <CvImportModal
          isOpen={importOpen}
          career={career}
          settings={settings}
          saving={savingCareer}
          onClose={() => setImportOpen(false)}
          onSaveCareer={handleSaveCareerFromImport}
        />
      )}
    </div>
  );
}
