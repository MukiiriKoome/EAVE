import { useEffect, useMemo, useState } from "react";
import {
  composeMasterResumeMarkdown,
  createCareerId,
  isCareerProfile,
  isMasterProfile,
  type CareerProfileUnion,
  type ResumeVersionKind,
} from "@shared/career";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import {
  DEFAULT_INTERVIEW_DURATION_MINUTES,
  parseFocusAreasInput,
  validateInterviewConfigReady,
  type InterviewConfig,
  type InterviewSession,
} from "@shared/interview";
import type { RendererSettings } from "@shared/types";
import { useStore } from "../store";
import {
  launchInterviewSession,
  resumeActiveInterview,
} from "../lib/interviewSessionController";
import { feedback } from "../lib/feedbackService";
import {
  Edit,
  ICON_STROKE,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "../components/icons";
import { Combobox } from "../components/Combobox";
import { Button, Card, Input, Notice, Textarea } from "../components/ui";
import { formatShortDate, WorkflowOutputCard } from "./careerUiHelpers";
import { CompactAttemptRow, InterviewReportView } from "./InterviewReportView";
import { semanticClasses } from "../lib/tokens";

export interface ActivePrepSnapshot {
  sourceCvVersionId: string;
  sourceCvName: string;
  sourceCvKind: ResumeVersionKind;
  sourceCvUpdatedAt: number;
  sourceCvSnapshot: string;
  jobDescriptionSnapshot: string;
  targetRole: string;
  company: string;
  startedAt: number;
}

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  selectedCvVersionId?: string;
  onSelectCvVersionId?: (versionId: string) => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
  onCareerUpdated?: (next: CareerProfileUnion) => void;
  onLoadIntoSessionContext: (
    focus: string,
    instructions: string,
    lineage?: { sourceCvVersionId?: string; sourceCvName?: string; sourcePrepId?: string },
  ) => void;
  onOpenAiSettings: () => void;
  onGoToLiveSession?: () => void;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (
      workflowId: CareerWorkflowId,
      opts: {
        activeResumeMarkdown?: string;
        jobDescriptionText?: string;
        targetRole?: string;
        targetCompany?: string;
        targetCountryOrMarket?: string;
        userInstructions?: string;
      },
    ) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
}

export function InterviewPrepWorkspace({
  career,
  settings,
  selectedCvVersionId,
  onSelectCvVersionId,
  onSaveCareer,
  onCareerUpdated,
  onLoadIntoSessionContext,
  onOpenAiSettings,
  onGoToLiveSession,
  workflowState,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);
  const interviewBusy = useStore((s) => s.interviewBusy);
  const interviewConsentRequired = useStore((s) => s.interviewConsentRequired);
  const interviewError = useStore((s) => s.interviewError);

  const drafts = useMemo(
    () =>
      (isV1 ? career.resumeVersions : career.cvDrafts).filter(
        (v) => v.status !== "archived",
      ),
    [career, isV1],
  );
  const masterDraft = drafts.find((v) => v.kind === "master");

  const versionOptions = useMemo(() => {
    const opts: Array<{
      id: string;
      name: string;
      kind: ResumeVersionKind;
      updatedAt: number;
      targetRole: string;
      company: string;
      jobDescription: string;
      markdown: string;
    }> = [];

    const composedMaster = masterDraft?.contentMarkdown?.trim()
      ? masterDraft.contentMarkdown
      : composeMasterResumeMarkdown(career);
    opts.push({
      id: masterDraft?.id ?? "master",
      name: masterDraft?.name || "Master CV",
      kind: "master",
      updatedAt: masterDraft?.updatedAt ?? career.updatedAt,
      targetRole: masterDraft?.targetRole || career.targetRoles[0] || career.identity.headline || "",
      company: "",
      jobDescription: "",
      markdown: composedMaster,
    });

    for (const v of drafts) {
      if (v.kind === "master") continue;
      opts.push({
        id: v.id,
        name: v.name,
        kind: v.kind,
        updatedAt: v.updatedAt,
        targetRole: v.targetRole,
        company: v.company,
        jobDescription: v.jobDescription || "",
        markdown: v.contentMarkdown,
      });
    }
    return opts;
  }, [career, drafts, masterDraft]);

  const [localVersionId, setLocalVersionId] = useState<string>(
    selectedCvVersionId || versionOptions[0]?.id || "master",
  );
  useEffect(() => {
    if (selectedCvVersionId && versionOptions.some((o) => o.id === selectedCvVersionId)) {
      setLocalVersionId(selectedCvVersionId);
    }
  }, [selectedCvVersionId, versionOptions]);

  const selectedVersion =
    versionOptions.find((o) => o.id === localVersionId) ?? versionOptions[0];

  const savedPreps = career.materials.filter((m) => m.kind === "interview-prep");
  const savedConfigs: InterviewConfig[] = useMemo(
    () => (isMasterProfile(career) ? career.interviewConfigs ?? [] : []),
    [career],
  );
  const savedSessions: InterviewSession[] = useMemo(
    () => (isMasterProfile(career) ? career.interviewSessions ?? [] : []),
    [career],
  );

  const [editingConfigId, setEditingConfigId] = useState<string>("");
  const [targetRole, setTargetRole] = useState(
    selectedVersion?.targetRole || career.targetRoles[0] || career.identity.headline || "",
  );
  const [company, setCompany] = useState(
    selectedVersion?.company || career.jobAnalyses[0]?.company || "",
  );
  const [interviewerName, setInterviewerName] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<number>(DEFAULT_INTERVIEW_DURATION_MINUTES);
  const [jdText, setJdText] = useState(
    selectedVersion?.jobDescription || career.jobAnalyses[0]?.rawText || "",
  );
  const [focusAreas, setFocusAreas] = useState<string[]>([]);
  const [focusAreaInput, setFocusAreaInput] = useState("");
  const [optionalInstructions, setOptionalInstructions] = useState("");
  const [selectedPrepPackId, setSelectedPrepPackId] = useState<string>("");
  const [activeSnapshot, setActiveSnapshot] = useState<ActivePrepSnapshot | null>(null);
  const [reviewingSessionId, setReviewingSessionId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  const reviewingSession = reviewingSessionId
    ? savedSessions.find((s) => s.id === reviewingSessionId) ?? null
    : null;

  const handleVersionSelect = (nextId: string): void => {
    setLocalVersionId(nextId);
    onSelectCvVersionId?.(nextId);
    const chosen = versionOptions.find((o) => o.id === nextId);
    if (chosen) {
      if (chosen.targetRole && !targetRole.trim()) setTargetRole(chosen.targetRole);
      if (chosen.company && !company.trim()) setCompany(chosen.company);
      if (chosen.jobDescription && !jdText.trim()) setJdText(chosen.jobDescription);
    }
  };

  const applySavedPrepToForm = (prepId: string): void => {
    setSelectedPrepPackId(prepId);
    const prep = savedPreps.find((p) => p.id === prepId);
    if (!prep) return;
    if (prep.targetRole) setTargetRole(prep.targetRole);
    if (prep.company) setCompany(prep.company);
    if (prep.jobDescriptionSnapshot) setJdText(prep.jobDescriptionSnapshot);
    if (prep.sourceCvVersionId && versionOptions.some((o) => o.id === prep.sourceCvVersionId)) {
      setLocalVersionId(prep.sourceCvVersionId);
      onSelectCvVersionId?.(prep.sourceCvVersionId);
    }
  };

  const loadConfigIntoEditor = (cfg: InterviewConfig): void => {
    setEditingConfigId(cfg.id);
    setTargetRole(cfg.roleTitle);
    setCompany(cfg.company);
    setInterviewerName(cfg.interviewerName);
    setDurationMinutes(cfg.durationMinutes || DEFAULT_INTERVIEW_DURATION_MINUTES);
    setJdText(cfg.jobDescription);
    setFocusAreas(cfg.focusAreas);
    setOptionalInstructions(cfg.optionalInstructions);
    setSelectedPrepPackId(cfg.prepPackId ?? "");
    if (cfg.selectedCvVersionId && versionOptions.some((o) => o.id === cfg.selectedCvVersionId)) {
      setLocalVersionId(cfg.selectedCvVersionId);
      onSelectCvVersionId?.(cfg.selectedCvVersionId);
    }
    setReviewingSessionId(null);
  };

  const handleRemoveFocusArea = (area: string): void => {
    setFocusAreas(focusAreas.filter((a) => a !== area));
  };

  const handleFocusAreaAdd = (value: string): void => {
    const parsed = parseFocusAreasInput(value);
    if (parsed.length === 0) return;
    const seen = new Set(focusAreas.map((a) => a.toLowerCase()));
    const next = [...focusAreas];
    for (const area of parsed) {
      if (!seen.has(area.toLowerCase())) {
        seen.add(area.toLowerCase());
        next.push(area);
      }
    }
    setFocusAreas(next.slice(0, 16));
    setFocusAreaInput("");
  };

  const buildDraftConfigPayload = (): Partial<InterviewConfig> => {
    const pendingParsed = focusAreaInput.trim() ? parseFocusAreasInput(focusAreaInput) : [];
    const mergedFocusAreas = [...focusAreas];
    const seen = new Set(mergedFocusAreas.map((f) => f.toLowerCase()));
    for (const item of pendingParsed) {
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        mergedFocusAreas.push(item);
      }
    }
    return {
      ...(editingConfigId ? { id: editingConfigId } : {}),
      company: company.trim(),
      roleTitle: targetRole.trim(),
      interviewerName: interviewerName.trim(),
      durationMinutes: Math.max(5, Math.min(120, Number(durationMinutes) || DEFAULT_INTERVIEW_DURATION_MINUTES)),
      jobDescription: jdText.trim(),
      focusAreas: mergedFocusAreas.slice(0, 16),
      optionalInstructions: optionalInstructions.trim(),
      selectedCvVersionId: selectedVersion?.id || "master",
      selectedCvName: selectedVersion?.name || "Master CV",
      ...(selectedPrepPackId ? { prepPackId: selectedPrepPackId } : {}),
    };
  };

  const handleSaveConfig = async (): Promise<void> => {
    if (isV1) {
      feedback.toast("Upgrade to MasterProfile v2 in CV Studio to save interview setups.", { tone: "warning" });
      return;
    }
    setSavingConfig(true);
    try {
      const payload = buildDraftConfigPayload();
      const updated = await window.keet.interview.saveConfig(payload);
      onCareerUpdated?.(updated);
      if (isMasterProfile(updated) && updated.interviewConfigs?.[0]) {
        setEditingConfigId(updated.interviewConfigs[0].id);
      }
      feedback.success("Interview configuration saved", "interview:config-saved");
    } catch (err) {
      feedback.error(
        err instanceof Error ? err.message : "Could not save interview configuration.",
        "interview:config-save-failed",
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const handleStartPracticeInterview = async (opts?: {
    configId?: string;
    userConfirmedExternalSend?: boolean;
  }): Promise<void> => {
    const payload = opts?.configId ? undefined : buildDraftConfigPayload();
    if (payload) {
      const readiness = validateInterviewConfigReady({
        id: payload.id ?? "tmp",
        title: payload.roleTitle ?? "",
        company: payload.company ?? "",
        roleTitle: payload.roleTitle ?? "",
        interviewerName: payload.interviewerName ?? "",
        durationMinutes: payload.durationMinutes ?? DEFAULT_INTERVIEW_DURATION_MINUTES,
        jobDescription: payload.jobDescription ?? "",
        focusAreas: payload.focusAreas ?? [],
        optionalInstructions: payload.optionalInstructions ?? "",
        selectedCvVersionId: payload.selectedCvVersionId ?? "master",
        selectedCvName: payload.selectedCvName ?? "Master CV",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      if (!readiness.valid) {
        feedback.toast(`Before starting: provide ${readiness.missingFields.join(" & ")}.`, {
          tone: "warning",
        });
        return;
      }
    }

    await launchInterviewSession({
      ...(opts?.configId ? { configId: opts.configId } : { inlineConfig: payload }),
      userConfirmedExternalSend: opts?.userConfirmedExternalSend,
      onStarted: (_session, updatedCareer) => {
        if (updatedCareer) onCareerUpdated?.(updatedCareer);
        onGoToLiveSession?.();
      },
    });
  };

  const handleResumeSession = async (sessionId: string): Promise<void> => {
    const ok = await resumeActiveInterview(sessionId);
    if (ok) {
      onGoToLiveSession?.();
    }
  };

  const handleSavePrep = async (markdown: string): Promise<void> => {
    const now = Date.now();
    const snap = activeSnapshot ?? {
      sourceCvVersionId: selectedVersion?.id || "master",
      sourceCvName: selectedVersion?.name || "Master CV",
      sourceCvKind: selectedVersion?.kind || ("master" as const),
      sourceCvUpdatedAt: selectedVersion?.updatedAt || career.updatedAt,
      sourceCvSnapshot: selectedVersion?.markdown || "",
      jobDescriptionSnapshot: jdText,
      targetRole: targetRole.trim(),
      company: company.trim(),
      startedAt: now,
    };
    const nextMaterial = {
      id: createCareerId("mat"),
      kind: "interview-prep" as const,
      title: `Interview Prep — ${snap.targetRole || "Role"}${snap.company ? ` @ ${snap.company}` : ""}`,
      targetRole: snap.targetRole,
      company: snap.company,
      countryOrMarket: career.identity.targetCountry,
      contentMarkdown: markdown,
      workflowId: "interview-prep-generator",
      sourceCvVersionId: snap.sourceCvVersionId,
      sourceCvName: snap.sourceCvName,
      sourceCvKind: snap.sourceCvKind,
      sourceCvUpdatedAt: snap.sourceCvUpdatedAt,
      sourceCvSnapshot: snap.sourceCvSnapshot,
      jobDescriptionSnapshot: snap.jobDescriptionSnapshot,
      createdAt: now,
      updatedAt: now,
    };
    await onSaveCareer(
      {
        ...career,
        materials: [nextMaterial, ...career.materials].slice(0, 40),
      },
      "Saved interview prep pack with source CV snapshot",
    );
    setSelectedPrepPackId(nextMaterial.id);
  };

  const startNewPrepSessionWithCurrentVersion = async (): Promise<void> => {
    if (!selectedVersion || !selectedVersion.markdown.trim() || workflowState.running) return;
    const snapshot: ActivePrepSnapshot = {
      sourceCvVersionId: selectedVersion.id,
      sourceCvName: selectedVersion.name,
      sourceCvKind: selectedVersion.kind,
      sourceCvUpdatedAt: selectedVersion.updatedAt,
      sourceCvSnapshot: selectedVersion.markdown,
      jobDescriptionSnapshot: jdText,
      targetRole: targetRole.trim(),
      company: company.trim(),
      startedAt: Date.now(),
    };
    setActiveSnapshot(snapshot);
    await workflowState.run("interview-prep-generator", {
      activeResumeMarkdown: snapshot.sourceCvSnapshot,
      jobDescriptionText: snapshot.jobDescriptionSnapshot,
      targetRole: snapshot.targetRole,
      targetCompany: snapshot.company,
      targetCountryOrMarket: career.identity.targetCountry,
      userInstructions: [focusAreas.join(", "), optionalInstructions].filter(Boolean).join("\n"),
    });
  };

  const hasOutput =
    workflowState.result?.ok === true && typeof workflowState.result.output?.markdown === "string";

  const snapshotSourceCurrent = activeSnapshot
    ? versionOptions.find((v) => v.id === activeSnapshot.sourceCvVersionId)
    : null;
  const sourceEditedSinceSnapshot = Boolean(
    activeSnapshot &&
      snapshotSourceCurrent &&
      (snapshotSourceCurrent.updatedAt > activeSnapshot.sourceCvUpdatedAt ||
        snapshotSourceCurrent.markdown !== activeSnapshot.sourceCvSnapshot),
  );

  const sessionsByConfig = useMemo(() => {
    const map = new Map<string, InterviewSession[]>();
    for (const sess of savedSessions) {
      const list = map.get(sess.configId) ?? [];
      list.push(sess);
      map.set(sess.configId, list);
    }
    return map;
  }, [savedSessions]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Left Pane: Unified Interview Configuration & Prep Form */}
        <Card className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                {editingConfigId ? "Edit Interview Setup" : "Configure Practice Interview"}
              </h3>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                Set the job description, exact focus areas from the invitation, and CV context once, then launch straight into Conversations.
              </p>
            </div>
            {editingConfigId && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setEditingConfigId("");
                  setInterviewerName("");
                  setOptionalInstructions("");
                }}
              >
                New setup
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Role title"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="Staff Backend Engineer"
            />
            <Input
              label="Company"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Acme Systems"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Interviewer name (optional)"
              value={interviewerName}
              onChange={(e) => setInterviewerName(e.target.value)}
              placeholder="e.g., Alex or Panel Lead"
            />
            <Input
              label="Duration (minutes)"
              type="number"
              min={5}
              max={120}
              value={String(durationMinutes)}
              onChange={(e) =>
                setDurationMinutes(Math.max(5, Math.min(120, Number(e.target.value) || DEFAULT_INTERVIEW_DURATION_MINUTES)))
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="prep-cv-version-select"
                className="block font-caption2 font-medium text-ink-secondary"
              >
                CV version
              </label>
              <select
                id="prep-cv-version-select"
                aria-label="Select CV version for interview preparation"
                value={selectedVersion?.id ?? "master"}
                onChange={(e) => handleVersionSelect(e.target.value)}
                className="h-[36px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 font-body text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
              >
                {versionOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.kind === "master"
                      ? `${opt.name} (Master)`
                      : `${opt.name} (${opt.kind === "tailored" ? "Tailored" : "Specialized"})`}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="prep-pack-link-select"
                className="block font-caption2 font-medium text-ink-secondary"
              >
                Saved prep pack (optional)
              </label>
              <select
                id="prep-pack-link-select"
                aria-label="Link saved preparation pack"
                value={selectedPrepPackId}
                onChange={(e) => applySavedPrepToForm(e.target.value)}
                className="h-[36px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 font-body text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
              >
                <option value="">None linked</option>
                {savedPreps.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block font-caption2 font-medium text-ink-secondary">
              Exact assessment focus areas (copied from invitation)
            </label>
            <Combobox
              value={focusAreaInput}
              onChange={handleFocusAreaAdd}
              options={[
                { value: "System design & scalability", label: "System design & scalability" },
                { value: "Technical deep dive & architecture", label: "Technical deep dive & architecture" },
                { value: "Debugging & incident response", label: "Debugging & incident response" },
                { value: "Ownership & engineering judgement", label: "Ownership & engineering judgement" },
                { value: "Cross-functional collaboration", label: "Cross-functional collaboration" },
                { value: "Testing, verification & reliability", label: "Testing, verification & reliability" },
              ]}
              placeholder="Paste exact invitation focus areas or type and press Enter"
              allowCustom
              ariaLabel="Assessment focus areas"
            />
            {focusAreas.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {focusAreas.map((area) => (
                  <span
                    key={area}
                    className="inline-flex items-center gap-1 rounded-full border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary"
                  >
                    <span>{area}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${area}`}
                      className="p-0.5 rounded-full text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
                      onClick={() => handleRemoveFocusArea(area)}
                    >
                      <X size={10} strokeWidth={2} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <Textarea
            label="Full job description"
            rows={5}
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="Paste the complete job description so interviewer questions match the real role…"
          />

          <Textarea
            label="Optional interview instructions"
            rows={2}
            value={optionalInstructions}
            onChange={(e) => setOptionalInstructions(e.target.value)}
            placeholder="Optional: round type, seniority bar, or extra scenario preferences…"
          />

          {interviewConsentRequired && (
            <Notice
              tone="warning"
              compact
              title="Confirm external AI processing"
              message={`Sending this interview configuration${selectedVersion?.markdown.trim() ? ` and ${selectedVersion.name}` : ""} uses ${settings.llm.provider}. Approve once to begin or enable in Career Memory.`}
              action={
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={() =>
                      void handleStartPracticeInterview({ userConfirmedExternalSend: true })
                    }
                  >
                    Approve &amp; start interview
                  </Button>
                  <Button variant="ghost" size="xs" onClick={onOpenAiSettings}>
                    AI settings
                  </Button>
                </div>
              }
            />
          )}

          {interviewError && !interviewConsentRequired && (
            <Notice tone="error" compact message={interviewError} />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              loading={savingConfig}
              disabled={savingConfig || isV1}
              onClick={() => void handleSaveConfig()}
            >
              <Save size={14} strokeWidth={ICON_STROKE} />
              <span>{editingConfigId ? "Update config" : "Save config"}</span>
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={workflowState.running}
                disabled={!selectedVersion?.markdown.trim() || workflowState.running}
                onClick={() => void startNewPrepSessionWithCurrentVersion()}
              >
                {workflowState.running ? (
                  <Loader2 size={14} strokeWidth={2} className="animate-spin" />
                ) : (
                  <Zap size={14} strokeWidth={ICON_STROKE} />
                )}
                <span>Generate prep notes</span>
              </Button>

              <Button
                variant="primary"
                size="md"
                loading={interviewBusy}
                disabled={interviewBusy}
                onClick={() => void handleStartPracticeInterview()}
              >
                <Play size={15} strokeWidth={ICON_STROKE} />
                <span>Start Interview</span>
              </Button>
            </div>
          </div>

          {!career.contextSettings.enabled || !career.contextSettings.allowedModes.interview ? (
            <Notice
              tone="info"
              compact
              message="Career Memory injection in Interview mode is currently off — the interviewer will use only the job description, focus areas, and your spoken/typed answers."
            />
          ) : null}
        </Card>

        {/* Right Pane: Completed Report Review, Configurations & Session History, or Prep Notes */}
        <div className="flex flex-col h-full min-h-0 space-y-4">
          {reviewingSession ? (
            <InterviewReportView
              session={reviewingSession}
              onBackToList={() => setReviewingSessionId(null)}
              onStartAnotherAttempt={() =>
                void handleStartPracticeInterview({
                  configId: reviewingSession.configId || undefined,
                })
              }
            />
          ) : (
            <>
              {/* Active Practice Sessions & Attempt History */}
              <Card variant="borderless" className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                    Practice Sessions &amp; Results ({savedSessions.length})
                  </h4>
                </div>
                {savedSessions.length === 0 ? (
                  <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.muted}`}>
                    No practice interviews completed yet. Configure the job description and focus areas on the left and click <strong>Start Interview</strong>.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {savedSessions.map((sess) => (
                      <CompactAttemptRow
                        key={sess.id}
                        session={sess}
                        onReview={() => setReviewingSessionId(sess.id)}
                        onResume={() => void handleResumeSession(sess.id)}
                      />
                    ))}
                  </div>
                )}
              </Card>

              {/* Saved Interview Configurations & Cross-Attempt Comparison */}
              {savedConfigs.length > 0 && (
                <Card variant="borderless" className="p-4 space-y-2.5">
                  <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    Saved Interview Configurations ({savedConfigs.length})
                  </h4>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {savedConfigs.map((cfg) => {
                      const attempts = sessionsByConfig.get(cfg.id) ?? [];
                      const completed = attempts.filter((a) => a.finalReport);
                      const latestScore = completed[0]?.finalReport?.overallScore;
                      const bestScore =
                        completed.length > 0
                          ? Math.max(...completed.map((c) => c.finalReport!.overallScore))
                          : undefined;
                      return (
                        <div
                          key={cfg.id}
                          className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2.5 ${semanticClasses.type.caption1} space-y-1.5`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary} truncate`}>
                                {cfg.title}
                              </div>
                              <div className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                                {cfg.durationMinutes} min · {cfg.focusAreas.length} focus area{cfg.focusAreas.length === 1 ? "" : "s"} · CV: {cfg.selectedCvName}
                                {attempts.length > 0
                                  ? ` · ${attempts.length} attempt${attempts.length === 1 ? "" : "s"}${latestScore !== undefined ? ` (latest ${latestScore}/10, best ${bestScore}/10)` : ""}`
                                  : ""}
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <Button
                                variant="ghost"
                                size="xs"
                                aria-label={`Edit ${cfg.title}`}
                                onClick={() => loadConfigIntoEditor(cfg)}
                              >
                                <Edit size={12} strokeWidth={ICON_STROKE} />
                                <span>Edit</span>
                              </Button>
                              <Button
                                variant="primary"
                                size="xs"
                                disabled={interviewBusy}
                                onClick={() =>
                                  void handleStartPracticeInterview({ configId: cfg.id })
                                }
                              >
                                <Play size={11} strokeWidth={ICON_STROKE} />
                                <span>{attempts.length > 0 ? "Retry" : "Start"}</span>
                              </Button>
                              <button
                                type="button"
                                aria-label={`Delete ${cfg.title}`}
                                className="p-1 rounded text-ink-muted hover:text-state-error"
                                onClick={() => {
                                  void window.keet.interview
                                    .deleteConfig(cfg.id)
                                    .then((updated) => onCareerUpdated?.(updated));
                                }}
                              >
                                <Trash2 size={13} strokeWidth={ICON_STROKE} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}

              {/* Optional Prep Notes & Snapshot Status */}
              {activeSnapshot && (
                <div className="rounded-lg border border-line-subtle bg-bg-subtle px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="font-caption1 text-ink-secondary">
                    Prep notes snapshot:{" "}
                    <span className="font-medium text-ink-primary">{activeSnapshot.sourceCvName}</span>{" "}
                    · captured {formatShortDate(activeSnapshot.startedAt)}
                  </div>
                  {sourceEditedSinceSnapshot && (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => void startNewPrepSessionWithCurrentVersion()}
                      disabled={workflowState.running}
                    >
                      <RefreshCw size={12} />
                      <span>Regenerate</span>
                    </Button>
                  )}
                </div>
              )}

              {(hasOutput || workflowState.running || workflowState.pendingConsent) && (
                <WorkflowOutputCard
                  result={workflowState.result}
                  running={workflowState.running}
                  pendingConsent={workflowState.pendingConsent}
                  settings={settings}
                  onCancel={workflowState.cancel}
                  onOpenAiSettings={onOpenAiSettings}
                  onApproveOnce={workflowState.approveOnce}
                  onAlwaysAllow={workflowState.alwaysAllow}
                  onDismissConsent={workflowState.dismissConsent}
                  extraActions={(md) => (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const snap = activeSnapshot ?? {
                            sourceCvVersionId: selectedVersion?.id || "master",
                            sourceCvName: selectedVersion?.name || "Master CV",
                            targetRole,
                            company,
                          };
                          onLoadIntoSessionContext(
                            `Interviewing for ${snap.targetRole || "Role"}${snap.company ? ` at ${snap.company}` : ""}`,
                            md.slice(0, 1_800),
                            {
                              sourceCvVersionId: snap.sourceCvVersionId,
                              sourceCvName: snap.sourceCvName,
                            },
                          );
                          feedback.toast(`Loaded prep notes + "${snap.sourceCvName}" into Live Session Context`, {
                            tone: "success",
                          });
                        }}
                      >
                        Load in Live Context
                      </Button>
                      <Button variant="primary" size="sm" onClick={() => void handleSavePrep(md)}>
                        Save prep pack
                      </Button>
                    </>
                  )}
                />
              )}

              {savedPreps.length > 0 && (
                <Card variant="borderless" className="p-4 space-y-2.5 flex-shrink-0">
                  <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    Saved Preparation Packs ({savedPreps.length})
                  </h4>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {savedPreps.map((prep) => (
                      <div
                        key={prep.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary} truncate`}>
                            {prep.title}
                          </div>
                          <div className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                            {prep.sourceCvName ? `From ${prep.sourceCvName} · ` : ""}
                            Saved {formatShortDate(prep.createdAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => applySavedPrepToForm(prep.id)}
                          >
                            <Sparkles size={11} strokeWidth={ICON_STROKE} />
                            <span>Use in setup</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              onLoadIntoSessionContext(
                                `Interview: ${prep.targetRole || "Role"}${prep.company ? ` @ ${prep.company}` : ""}`,
                                prep.contentMarkdown.slice(0, 1_800),
                                {
                                  sourceCvVersionId: prep.sourceCvVersionId,
                                  sourceCvName: prep.sourceCvName,
                                  sourcePrepId: prep.id,
                                },
                              );
                              feedback.toast(`Activated "${prep.title}" for Live session`, {
                                tone: "success",
                              });
                            }}
                          >
                            Activate
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
