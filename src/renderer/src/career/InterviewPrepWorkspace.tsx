import { useEffect, useMemo, useState } from "react";
import {
  createCareerId,
  isCareerProfile,
  isMasterProfile,
  type CareerProfileUnion,
  type LiveInterviewSessionRecord,
  type ResumeVersionKind,
} from "@shared/career";
import {
  resolveDefaultCvSelection,
  resolveSessionCvLineageStatus,
} from "@shared/careerLifecycle";
import { summarizeCareerMemoryReadiness } from "@shared/careerContext";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import {
  DEFAULT_INTERVIEW_DURATION_MINUTES,
  extractWeakFocusAreasForRetry,
  parseFocusAreasInput,
  validateInterviewConfigReady,
  type InterviewConfig,
  type InterviewSession,
} from "@shared/interview";
import type { RendererSettings } from "@shared/types";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { useStore } from "../store";
import {
  launchInterviewSession,
  resumeActiveInterview,
} from "../lib/interviewSessionController";
import { feedback } from "../lib/feedbackService";
import { ttsController } from "../lib/ttsController";
import { SpeakControls } from "../components/SpeakControls";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Edit,
  ICON_STROKE,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "../components/icons";
import { Combobox } from "../components/Combobox";
import { Button, Card, Dialog, Input, Notice, SegmentedControl, Textarea } from "../components/ui";
import { EmptyCvStateCard } from "./EmptyCvStateCard";
import { formatShortDate, WorkflowOutputCard } from "./careerUiHelpers";
import { CompactAttemptRow, InterviewReportView } from "./InterviewReportView";
import { semanticClasses } from "../lib/tokens";

function extractFocusAreasFromJd(jdText: string): string[] {
  const lower = jdText.toLowerCase();
  const candidates: string[] = [];
  const rules: Array<[RegExp, string]> = [
    [/system design|distributed|scalab|high[- ]throughput|microservic/i, "System design & scalability"],
    [/api|graphql|rest|backend|service architecture|latency/i, "API design & backend architecture"],
    [/postgres|mysql|database|sql|query|index|sharding|storage/i, "Database design & performance"],
    [/test|testing|ci\/cd|verification|qa|automation/i, "Testing, verification & reliability"],
    [/incident|on-call|observab|monitoring|logging|metrics|debug/i, "Debugging & incident response"],
    [/security|auth|oauth|rbac|encrypt|complian/i, "Security & access control"],
    [/frontend|react|typescript|ui|accessibility|a11y|css/i, "Frontend architecture & UI quality"],
    [/mentor|ownership|lead|stakeholder|cross-functional|collaborat/i, "Ownership & technical leadership"],
  ];
  for (const [pattern, label] of rules) {
    if (pattern.test(lower)) candidates.push(label);
  }
  if (candidates.length === 0) {
    const bulletLines = jdText
      .split(/\r?\n/)
      .map((line) => line.replace(/^[\s\-*•\d.)]+/, "").trim())
      .filter((line) => line.length >= 12 && line.length <= 72);
    for (const line of bulletLines.slice(0, 4)) {
      candidates.push(line.replace(/[.]+$/, ""));
    }
  }
  return candidates.slice(0, 6);
}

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
  onOpenCvStudio?: () => void;
  onOpenCareerMemory?: () => void;
  onImportCv?: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
  onCareerUpdated?: (next: CareerProfileUnion) => void;
  onLoadIntoSessionContext: (
    focus: string,
    instructions: string,
    lineage?: { sourceCvVersionId?: string; sourceCvName?: string; sourcePrepId?: string },
  ) => void;
  onOpenAiSettings: () => void;
  onGoToLiveSession?: () => void;
  onOpenLiveInterview?: () => void;
  onContinueLiveSession?: (record: LiveInterviewSessionRecord) => void;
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
  onOpenCvStudio,
  onOpenCareerMemory,
  onImportCv,
  onSaveCareer,
  onCareerUpdated,
  onLoadIntoSessionContext,
  onOpenAiSettings,
  onGoToLiveSession,
  onOpenLiveInterview,
  workflowState,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);
  const interviewBusy = useStore((s) => s.interviewBusy);
  const interviewConsentRequired = useStore((s) => s.interviewConsentRequired);
  const interviewError = useStore((s) => s.interviewError);

  const allDrafts = useMemo(
    () => (isV1 ? career.resumeVersions : career.cvDrafts),
    [career, isV1],
  );
  const drafts = useMemo(
    () => allDrafts.filter((v) => v.status !== "archived"),
    [allDrafts],
  );
  const archivedCount = useMemo(
    () => allDrafts.filter((v) => v.status === "archived").length,
    [allDrafts],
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

    if (masterDraft) {
      opts.push({
        id: masterDraft.id,
        name: masterDraft.name || "Master CV",
        kind: "master",
        updatedAt: masterDraft.updatedAt,
        targetRole: masterDraft.targetRole || career.targetRoles[0] || career.identity.headline || "",
        company: masterDraft.company || "",
        jobDescription: masterDraft.jobDescription || "",
        markdown: masterDraft.contentMarkdown,
      });
    }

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

  const cvSelectionResolution = useMemo(() => {
    const usableCount = versionOptions.filter((v) => v.markdown.trim().length > 0).length;
    if (usableCount >= 2) {
      return resolveDefaultCvSelection(
        versionOptions.map((v) => ({
          id: v.id,
          kind: v.kind,
          usable: v.markdown.trim().length > 0,
        })),
        selectedCvVersionId,
      );
    }
    const onlyUsable = versionOptions.find((v) => v.markdown.trim().length > 0) ?? versionOptions[0];
    return {
      selectedId:
        selectedCvVersionId && versionOptions.some((o) => o.id === selectedCvVersionId)
          ? selectedCvVersionId
          : onlyUsable?.id ?? "",
      requiresExplicitChoice: false,
      usableCount,
    };
  }, [versionOptions, selectedCvVersionId]);

  const [localVersionId, setLocalVersionId] = useState<string>(cvSelectionResolution.selectedId);
  useEffect(() => {
    if (selectedCvVersionId && versionOptions.some((o) => o.id === selectedCvVersionId)) {
      setLocalVersionId(selectedCvVersionId);
      return;
    }
    if (!selectedCvVersionId && cvSelectionResolution.requiresExplicitChoice) {
      setLocalVersionId((prev) =>
        prev && versionOptions.some((o) => o.id === prev) ? prev : "",
      );
      return;
    }
    if (!localVersionId || !versionOptions.some((o) => o.id === localVersionId)) {
      setLocalVersionId(cvSelectionResolution.selectedId);
    }
  }, [selectedCvVersionId, versionOptions, cvSelectionResolution, localVersionId]);

  const selectedVersion = localVersionId
    ? versionOptions.find((o) => o.id === localVersionId)
    : undefined;
  const requiresExplicitCvChoice = cvSelectionResolution.requiresExplicitChoice && !selectedVersion;

  const savedPreps = useMemo(
    () => career.materials.filter((m) => m.kind === "interview-prep"),
    [career.materials],
  );
  const savedConfigs: InterviewConfig[] = useMemo(
    () => (isMasterProfile(career) ? career.interviewConfigs ?? [] : []),
    [career],
  );
  const savedSessions: InterviewSession[] = useMemo(
    () => (isMasterProfile(career) ? career.interviewSessions ?? [] : []),
    [career],
  );
  const liveSessionCount = isMasterProfile(career)
    ? (career.liveInterviewSessions ?? []).length
    : 0;

  const hasSavedHistory =
    savedSessions.length > 0 || savedConfigs.length > 0 || savedPreps.length > 0;

  const [activeView, setActiveView] = useState<"home" | "configure" | "report">(() =>
    hasSavedHistory ? "home" : "configure",
  );
  const [homeTab, setHomeTab] = useState<"sessions" | "configs" | "packs">("sessions");
  const [historyQuery, setHistoryQuery] = useState("");
  const [pendingDeleteSession, setPendingDeleteSession] = useState<{
    id: string;
    label: string;
  } | null>(null);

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
  const [showOptionalSettings, setShowOptionalSettings] = useState(false);
  const [activeSnapshot, setActiveSnapshot] = useState<ActivePrepSnapshot | null>(null);
  const [reviewingSessionId, setReviewingSessionId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [practiceWithoutCv, setPracticeWithoutCv] = useState(false);

  // Clear without-CV flag automatically once at least one CV becomes available
  useEffect(() => {
    if (versionOptions.length > 0 && practiceWithoutCv) {
      setPracticeWithoutCv(false);
    }
  }, [versionOptions.length, practiceWithoutCv]);

  useEffect(() => {
    return () => {
      ttsController.stop();
    };
  }, []);

  const reviewingSession = reviewingSessionId
    ? savedSessions.find((s) => s.id === reviewingSessionId) ?? null
    : null;

  const unfinishedPracticeSessions = useMemo(
    () =>
      savedSessions.filter(
        (s) => s.status === "paused" || s.status === "interrupted" || s.status === "active",
      ),
    [savedSessions],
  );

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

  const applySavedPrepToForm = (prepId: string, openConfigure = false): void => {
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
    if (openConfigure) {
      setShowOptionalSettings(true);
      setActiveView("configure");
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
    if (cfg.interviewerName || cfg.prepPackId || cfg.optionalInstructions) {
      setShowOptionalSettings(true);
    }
    if (cfg.selectedCvVersionId && versionOptions.some((o) => o.id === cfg.selectedCvVersionId)) {
      setLocalVersionId(cfg.selectedCvVersionId);
      onSelectCvVersionId?.(cfg.selectedCvVersionId);
    }
    setReviewingSessionId(null);
    setActiveView("configure");
  };

  const prefillFromSession = (
    sess: InterviewSession,
    nextFocusAreas: string[],
    opts?: { preserveConfigId?: boolean },
  ): void => {
    setEditingConfigId(opts?.preserveConfigId && sess.configId ? sess.configId : "");
    setTargetRole(sess.roleTitle || "");
    setCompany(sess.company || "");
    setInterviewerName(sess.interviewerName || "");
    setDurationMinutes(sess.durationMinutes || DEFAULT_INTERVIEW_DURATION_MINUTES);
    setJdText(sess.jobDescriptionSnapshot || "");
    setFocusAreas(nextFocusAreas);
    setOptionalInstructions(sess.optionalInstructions || "");
    setSelectedPrepPackId("");
    if (sess.interviewerName || sess.optionalInstructions) {
      setShowOptionalSettings(true);
    }
    if (
      sess.selectedCvVersionId &&
      versionOptions.some((o) => o.id === sess.selectedCvVersionId)
    ) {
      setLocalVersionId(sess.selectedCvVersionId);
      onSelectCvVersionId?.(sess.selectedCvVersionId);
    }
    setReviewingSessionId(null);
    setActiveView("configure");
  };

  const handleRetryWeakAreas = (weakAreas: string[], sess: InterviewSession): void => {
    prefillFromSession(sess, weakAreas, { preserveConfigId: false });
    feedback.toast(
      `Loaded ${weakAreas.length} weak focus area${weakAreas.length === 1 ? "" : "s"} into setup`,
      { tone: "info" },
    );
  };

  const handleAdjustSetupFromSession = (sess: InterviewSession): void => {
    prefillFromSession(sess, sess.focusAreas, { preserveConfigId: true });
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
      durationMinutes: Math.max(
        5,
        Math.min(120, Number(durationMinutes) || DEFAULT_INTERVIEW_DURATION_MINUTES),
      ),
      jobDescription: jdText.trim(),
      focusAreas: mergedFocusAreas.slice(0, 16),
      optionalInstructions: optionalInstructions.trim(),
      selectedCvVersionId: selectedVersion?.id ?? (practiceWithoutCv ? "none" : ""),
      selectedCvName: selectedVersion?.name ?? (practiceWithoutCv ? "No CV attached" : ""),
      ...(selectedPrepPackId ? { prepPackId: selectedPrepPackId } : {}),
    };
  };

  const handleSaveConfig = async (): Promise<void> => {
    if (isV1) {
      feedback.toast("Upgrade to MasterProfile v2 in CV Studio to save interview setups.", {
        tone: "warning",
      });
      return;
    }
    setSavingConfig(true);
    try {
      const payload = buildDraftConfigPayload();
      const updated = await window.eave.interview.saveConfig(payload);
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
      const readiness = validateInterviewConfigReady(
        {
          id: payload.id ?? "tmp",
          title: payload.roleTitle ?? "",
          company: payload.company ?? "",
          roleTitle: payload.roleTitle ?? "",
          interviewerName: payload.interviewerName ?? "",
          durationMinutes: payload.durationMinutes ?? DEFAULT_INTERVIEW_DURATION_MINUTES,
          jobDescription: payload.jobDescription ?? "",
          focusAreas: payload.focusAreas ?? [],
          optionalInstructions: payload.optionalInstructions ?? "",
          selectedCvVersionId: payload.selectedCvVersionId ?? "",
          selectedCvName: payload.selectedCvName ?? "",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        career,
      );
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
      sourceCvVersionId: selectedVersion?.id ?? "",
      sourceCvName: selectedVersion?.name ?? "",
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
    const ok = await onSaveCareer(
      {
        ...career,
        materials: [nextMaterial, ...career.materials].slice(0, 40),
      },
      "Saved interview prep pack with source CV snapshot",
    );
    if (ok !== false) {
      setSelectedPrepPackId(nextMaterial.id);
    }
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

  const optionalFilledCount =
    (interviewerName.trim() ? 1 : 0) +
    (selectedPrepPackId ? 1 : 0) +
    (optionalInstructions.trim() ? 1 : 0);

  const effectiveView: "home" | "configure" | "report" =
    reviewingSession && activeView === "report"
      ? "report"
      : activeView === "report"
        ? "home"
        : activeView;

  const memoryReadiness = summarizeCareerMemoryReadiness(
    career,
    "interview",
    [targetRole, company, ...focusAreas, jdText].filter(Boolean).join(" "),
  );
  const memoryActive = memoryReadiness.globalEnabled && memoryReadiness.modeEnabled;
  const providerSummary =
    settings?.llm.provider === "ollama"
      ? "Local (Ollama)"
      : memoryReadiness.externalAiAllowed
        ? "Cloud AI approved"
        : "Asks before cloud AI";

  const openLiveWorkspace = onOpenLiveInterview ?? onGoToLiveSession;

  const scoredSessions = useMemo(
    () =>
      [...savedSessions]
        .filter((s) => Boolean(s.finalReport) && s.evaluations.length > 0)
        .sort((a, b) => (b.endedAt ?? b.updatedAt) - (a.endedAt ?? a.updatedAt)),
    [savedSessions],
  );
  const averageScore = useMemo(() => {
    if (scoredSessions.length === 0) return null;
    const sum = scoredSessions.reduce((acc, s) => acc + (s.finalReport?.overallScore ?? 0), 0);
    return Math.round((sum / scoredSessions.length) * 10) / 10;
  }, [scoredSessions]);
  const bestScore = useMemo(() => {
    if (scoredSessions.length === 0) return null;
    return Math.max(...scoredSessions.map((s) => s.finalReport?.overallScore ?? 0));
  }, [scoredSessions]);
  const latestCompletedSession = scoredSessions[0] ?? null;
  const recommendedWeakAreas = useMemo(
    () => (latestCompletedSession ? extractWeakFocusAreasForRetry(latestCompletedSession) : []),
    [latestCompletedSession],
  );
  const linkedPrepPack = selectedPrepPackId
    ? savedPreps.find((p) => p.id === selectedPrepPackId) ?? null
    : null;

  const mergedFocusCount = useMemo(() => {
    const pending = focusAreaInput.trim() ? parseFocusAreasInput(focusAreaInput) : [];
    const seen = new Set(focusAreas.map((a) => a.toLowerCase()));
    let count = focusAreas.length;
    for (const item of pending) {
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        count += 1;
      }
    }
    return count;
  }, [focusAreas, focusAreaInput]);

  return (
    <div className="space-y-4">
      {effectiveView === "report" && reviewingSession ? (
        <div className="w-full">
          <InterviewReportView
            session={reviewingSession}
            career={career}
            onBackToList={() => {
              setReviewingSessionId(null);
              setActiveView("home");
            }}
            onStartAnotherAttempt={() =>
              void handleStartPracticeInterview({
                configId: reviewingSession.configId || undefined,
              })
            }
            onRetryWeakAreas={handleRetryWeakAreas}
            onAdjustSetup={handleAdjustSetupFromSession}
          />
        </div>
      ) : effectiveView === "configure" ? (
        <div className="w-full grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
          {/* Left Primary Column: Practice Interview Setup */}
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {hasSavedHistory && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveView("home")}
                  >
                    <ArrowLeft size={14} strokeWidth={ICON_STROKE} />
                    <span>Back to sessions</span>
                  </Button>
                )}
                <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                  {editingConfigId ? "Edit practice setup" : "Prepare mock interview"}
                </h3>
              </div>
              {editingConfigId && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setEditingConfigId("");
                    setInterviewerName("");
                    setOptionalInstructions("");
                    setSelectedPrepPackId("");
                    if (cvSelectionResolution.requiresExplicitChoice) {
                      setLocalVersionId("");
                    }
                  }}
                >
                  New setup
                </Button>
              )}
            </div>

            <Card className="p-5 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                <Input
                  label="Duration (minutes)"
                  type="number"
                  min={5}
                  max={120}
                  value={String(durationMinutes)}
                  onChange={(e) =>
                    setDurationMinutes(
                      Math.max(5, Math.min(120, Number(e.target.value) || DEFAULT_INTERVIEW_DURATION_MINUTES)),
                    )
                  }
                />
              </div>

              {versionOptions.length === 0 ? (
                practiceWithoutCv ? (
                  <Notice
                    tone="info"
                    compact
                    title="Practising without a CV"
                    message="Questions will be tailored to the job description and focus areas you enter below."
                    action={
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => (onImportCv ? onImportCv() : onOpenCvStudio?.())}
                      >
                        Add CV instead
                      </Button>
                    }
                  />
                ) : (
                  <EmptyCvStateCard
                    compact
                    title="No CV added yet"
                    description={
                      archivedCount > 0
                        ? `You have ${archivedCount} archived CV${archivedCount === 1 ? "" : "s"} in CV Studio. Restore one, add a new CV, or practice from the job description alone.`
                        : "Add a CV so mock interviews and prep notes reflect your real experience, or continue without a CV."
                    }
                    primaryLabel="Add your CV"
                    onPrimary={() => (onImportCv ? onImportCv() : onOpenCvStudio?.())}
                    secondaryLabel="Continue without a CV"
                    onSecondary={() => setPracticeWithoutCv(true)}
                    tertiaryLabel={onOpenCvStudio ? "Open CV Studio" : undefined}
                    onTertiary={onOpenCvStudio}
                  />
                )
              ) : (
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
                    value={selectedVersion?.id ?? ""}
                    onChange={(e) => handleVersionSelect(e.target.value)}
                    className="h-[36px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 font-body text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                  >
                    {cvSelectionResolution.requiresExplicitChoice && !selectedVersion && (
                      <option value="">
                        Multiple CVs available ({cvSelectionResolution.usableCount}) — choose which CV to use…
                      </option>
                    )}
                    {versionOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.kind === "master"
                          ? `${opt.name} (Master · ${formatShortDate(opt.updatedAt)})`
                          : `${opt.name} (${opt.kind === "tailored" ? "Tailored" : "Specialized"}${
                              opt.company ? ` · ${opt.company}` : opt.targetRole ? ` · ${opt.targetRole}` : ""
                            } · ${formatShortDate(opt.updatedAt)})`}
                      </option>
                    ))}
                  </select>
                  {requiresExplicitCvChoice && (
                    <p className="font-caption2 text-state-warning">
                      Multiple CVs exist in CV Studio. Pick which one to use so Eave never guesses.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block font-caption2 font-medium text-ink-secondary">
                    Exact assessment focus areas
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={jdText.trim().length < 20}
                    onClick={() => {
                      const suggested = extractFocusAreasFromJd(jdText);
                      if (suggested.length === 0) {
                        feedback.toast("Paste a more detailed job description to suggest focus areas.", {
                          tone: "info",
                        });
                        return;
                      }
                      const seen = new Set(focusAreas.map((a) => a.toLowerCase()));
                      const additions = suggested.filter((a) => !seen.has(a.toLowerCase()));
                      if (additions.length === 0) {
                        feedback.toast("Those JD focus areas are already listed.", { tone: "info" });
                        return;
                      }
                      setFocusAreas([...focusAreas, ...additions].slice(0, 16));
                      feedback.toast(
                        `Added ${additions.length} focus area${additions.length === 1 ? "" : "s"} from the job description`,
                        { tone: "success" },
                      );
                    }}
                  >
                    <Sparkles size={12} strokeWidth={ICON_STROKE} />
                    <span>Suggest focus areas from JD</span>
                  </Button>
                </div>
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
                          className="p-0.5 rounded-full text-ink-muted hover:text-state-error hover:bg-state-error-soft transition-colors"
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

              {/* Progressive Disclosure for Optional Interview Settings */}
              <div className="rounded-lg border border-line-subtle bg-bg-subtle overflow-hidden">
                <button
                  type="button"
                  aria-expanded={showOptionalSettings}
                  onClick={() => setShowOptionalSettings((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-bg-hover transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-caption1 font-medium text-ink-primary">
                      Optional interview settings
                    </span>
                    {!showOptionalSettings && optionalFilledCount > 0 && (
                      <span className="font-caption2 text-ink-muted">
                        · {optionalFilledCount} set
                      </span>
                    )}
                  </div>
                  {showOptionalSettings ? (
                    <ChevronUp size={15} className="text-ink-muted" />
                  ) : (
                    <ChevronDown size={15} className="text-ink-muted" />
                  )}
                </button>

                {showOptionalSettings && (
                  <div className="border-t border-line-subtle px-3.5 py-3 space-y-3 bg-bg-surface">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Input
                        label="Interviewer name (optional)"
                        value={interviewerName}
                        onChange={(e) => setInterviewerName(e.target.value)}
                        placeholder="e.g., Alex or Panel Lead"
                      />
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
                          onChange={(e) => applySavedPrepToForm(e.target.value, false)}
                          className="h-[36px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 font-body text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                        >
                          <option value="">None linked</option>
                          {savedPreps.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title}
                            </option>
                          ))}
                        </select>
                        {(() => {
                          if (!selectedPrepPackId) return null;
                          const linkedPrep = savedPreps.find((p) => p.id === selectedPrepPackId);
                          if (!linkedPrep) return null;
                          const prepLineage = resolveSessionCvLineageStatus(career, {
                            cvVersionId: linkedPrep.sourceCvVersionId,
                            cvName: linkedPrep.sourceCvName,
                            cvUpdatedAt: linkedPrep.sourceCvUpdatedAt,
                          });
                          if (prepLineage.status === "intact") return null;
                          return (
                            <p className="font-caption2 text-state-warning">{prepLineage.detail}</p>
                          );
                        })()}
                      </div>
                    </div>
                    <Textarea
                      label="Optional interview instructions"
                      rows={2}
                      value={optionalInstructions}
                      onChange={(e) => setOptionalInstructions(e.target.value)}
                      placeholder="Optional: round type, seniority bar, or extra scenario preferences…"
                    />
                  </div>
                )}
              </div>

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
                  disabled={
                    savingConfig ||
                    isV1 ||
                    requiresExplicitCvChoice ||
                    (!selectedVersion && !practiceWithoutCv)
                  }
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
                    disabled={!selectedVersion?.markdown.trim() || workflowState.running || requiresExplicitCvChoice}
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
                    disabled={
                      interviewBusy ||
                      requiresExplicitCvChoice ||
                      (!selectedVersion && !practiceWithoutCv)
                    }
                    onClick={() => void handleStartPracticeInterview()}
                  >
                    <Play size={15} strokeWidth={ICON_STROKE} />
                    <span>Start Interview</span>
                  </Button>
                </div>
              </div>
            </Card>
          </div>

          {/* Sticky Right Companion Rail: Live Setup Readiness & Prep Notes */}
          <aside className="space-y-4 lg:sticky lg:top-0">
            <Card variant="borderless" className="p-4 space-y-3" aria-label="Interview context readiness">
              <div className="flex items-center justify-between gap-2">
                <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                  Setup readiness
                </h4>
                <span className="font-caption2 text-ink-muted">{providerSummary}</span>
              </div>

              <ul className="space-y-2 font-caption1">
                <li className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-ink-secondary">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                        targetRole.trim()
                          ? "bg-state-success-soft text-state-success"
                          : "border border-line-strong text-transparent"
                      }`}
                    >
                      <Check size={10} strokeWidth={2.5} />
                    </span>
                    <span>Target role</span>
                  </span>
                  <span className="truncate max-w-[160px] text-ink-primary font-medium text-right">
                    {targetRole.trim()
                      ? `${targetRole.trim()}${company.trim() ? ` · ${company.trim()}` : ""}`
                      : "Missing"}
                  </span>
                </li>

                <li className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-ink-secondary">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                        selectedVersion || practiceWithoutCv
                          ? "bg-state-success-soft text-state-success"
                          : "border border-line-strong text-transparent"
                      }`}
                    >
                      <Check size={10} strokeWidth={2.5} />
                    </span>
                    <span>CV</span>
                  </span>
                  <span className="truncate max-w-[160px] text-ink-primary text-right">
                    {selectedVersion
                      ? selectedVersion.name
                      : practiceWithoutCv
                        ? "Without CV"
                        : "Choose CV"}
                  </span>
                </li>

                <li className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-ink-secondary">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                        mergedFocusCount > 0
                          ? "bg-state-success-soft text-state-success"
                          : "border border-line-strong text-transparent"
                      }`}
                    >
                      <Check size={10} strokeWidth={2.5} />
                    </span>
                    <span>Focus areas</span>
                  </span>
                  <span className="text-ink-primary tabular-nums text-right">
                    {mergedFocusCount > 0 ? `${mergedFocusCount} selected` : "Add at least 1"}
                  </span>
                </li>

                <li className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-ink-secondary">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                        jdText.trim().length >= 20
                          ? "bg-state-success-soft text-state-success"
                          : "border border-line-strong text-transparent"
                      }`}
                    >
                      <Check size={10} strokeWidth={2.5} />
                    </span>
                    <span>Job description</span>
                  </span>
                  <span className="text-ink-primary tabular-nums text-right">
                    {jdText.trim().length >= 20
                      ? `${jdText.trim().split(/\s+/).length} words`
                      : "Paste JD"}
                  </span>
                </li>
              </ul>

              <div className="border-t border-line-subtle pt-2.5 flex flex-wrap items-center justify-between gap-2 font-caption1">
                <div className="text-ink-secondary">
                  <strong className="font-medium text-ink-primary">Career Memory:</strong>{" "}
                  {memoryActive ? (
                    <span className="tabular-nums">
                      {memoryReadiness.totalVerifiedCount} confirmed
                      {memoryReadiness.matchedForQueryCount > 0
                        ? ` (${memoryReadiness.matchedForQueryCount} matched)`
                        : ""}
                    </span>
                  ) : (
                    <span className="text-state-warning">Off for Interviews</span>
                  )}
                </div>
                {!memoryActive ? (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          contextSettings: {
                            ...career.contextSettings,
                            enabled: true,
                            allowedModes: {
                              ...career.contextSettings.allowedModes,
                              interview: true,
                            },
                          },
                        },
                        "Enabled Career Memory for Interview mode",
                      )
                    }
                  >
                    Enable
                  </Button>
                ) : (
                  <Button variant="ghost" size="xs" onClick={onOpenAiSettings}>
                    AI settings
                  </Button>
                )}
              </div>
            </Card>

            {activeSnapshot && (
              <div className="rounded-lg border border-line-subtle bg-bg-subtle px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="font-caption1 text-ink-secondary">
                  Prep notes snapshot:{" "}
                  <span className="font-medium text-ink-primary">{activeSnapshot.sourceCvName}</span> ·{" "}
                  {formatShortDate(activeSnapshot.startedAt)}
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

            {hasOutput || workflowState.running || workflowState.pendingConsent ? (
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
            ) : linkedPrepPack ? (
              <Card variant="borderless" className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-caption2 font-semibold uppercase tracking-wide text-accent-text">
                      Linked prep pack
                    </div>
                    <div className="font-body-strong text-ink-primary truncate">
                      {linkedPrepPack.title}
                    </div>
                  </div>
                  <SpeakControls
                    id={`configure-pack:${linkedPrepPack.id}`}
                    text={linkedPrepPack.contentMarkdown}
                    compact
                  />
                </div>
                <div className="max-h-36 overflow-hidden">
                  <AnswerMarkdown
                    content={linkedPrepPack.contentMarkdown}
                    compact
                    className="font-caption1"
                  />
                </div>
              </Card>
            ) : (
              <Card variant="borderless" className="p-4 space-y-1.5">
                <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                  Preparation notes
                </h4>
                <p className="font-caption1 text-ink-secondary leading-relaxed">
                  Click <strong className="font-medium text-ink-primary">Generate prep notes</strong> to create tailored talking points alongside your setup before starting your mock interview.
                </p>
              </Card>
            )}
          </aside>
        </div>
      ) : (
        /* Home View: Clean 2-Column Practice Workspace (Live Interview history stays in Live Interview) */
        <div className="w-full grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
          {/* Left Primary Column: Practice Sessions, Saved Setups, Prep Packs */}
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl
                ariaLabel="Interview prep view"
                size="sm"
                value={homeTab}
                onChange={(v) => setHomeTab(v as "sessions" | "configs" | "packs")}
                options={[
                  { value: "sessions", label: `Practice sessions (${savedSessions.length})` },
                  { value: "configs", label: `Saved setups (${savedConfigs.length})` },
                  { value: "packs", label: `Prep packs (${savedPreps.length})` },
                ]}
              />
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  setEditingConfigId("");
                  setActiveView("configure");
                }}
              >
                <Plus size={15} strokeWidth={ICON_STROKE} />
                <span>Prepare interview</span>
              </Button>
            </div>

          {unfinishedPracticeSessions.length > 0 && (() => {
            const latest = unfinishedPracticeSessions[0];
            return (
              <div
                data-testid="practice-unfinished-strip"
                className="rounded-xl border border-line-subtle bg-bg-subtle px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-body-strong text-ink-primary truncate">
                    Unfinished practice: {latest.roleTitle || "Practice Interview"}
                    {latest.company ? ` @ ${latest.company}` : ""}
                  </div>
                  <div className="font-caption1 text-ink-secondary">
                    {latest.questions.length} question{latest.questions.length === 1 ? "" : "s"} saved ·{" "}
                    {formatShortDate(latest.updatedAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="xs"
                    disabled={interviewBusy}
                    onClick={() => void handleResumeSession(latest.id)}
                  >
                    <Play size={12} strokeWidth={ICON_STROKE} />
                    <span>Continue practice</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setPendingDeleteSession({
                        id: latest.id,
                        label: `${latest.roleTitle}${latest.company ? ` @ ${latest.company}` : ""}`,
                      })
                    }
                  >
                    Delete
                  </Button>
                </div>
              </div>
            );
          })()}

          {homeTab === "sessions" && (
            <Card variant="borderless" className="p-4 space-y-3">
              {savedSessions.length > 0 && (
                <Input
                  aria-label="Search practice sessions"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Search by role, company, or CV…"
                />
              )}
              {(() => {
                const needle = historyQuery.trim().toLowerCase();
                const filtered = savedSessions
                  .filter(
                    (s) =>
                      !needle ||
                      [s.roleTitle, s.company, s.selectedCvName, s.status].some(
                        (f) => typeof f === "string" && f.toLowerCase().includes(needle),
                      ),
                  )
                  .sort((a, b) => b.updatedAt - a.updatedAt);

                if (filtered.length === 0) {
                  return (
                    <div className="py-4 text-center space-y-2">
                      <p className={`${semanticClasses.type.body} ${semanticClasses.text.secondary}`}>
                        {needle
                          ? `No practice sessions match “${historyQuery.trim()}”.`
                          : "No practice interviews completed yet."}
                      </p>
                      {needle ? (
                        <Button variant="ghost" size="xs" onClick={() => setHistoryQuery("")}>
                          Clear search
                        </Button>
                      ) : (
                        <Button variant="secondary" size="sm" onClick={() => setActiveView("configure")}>
                          Start your first practice interview
                        </Button>
                      )}
                    </div>
                  );
                }

                return (
                  <div className="space-y-2">
                    {filtered.map((sess) => (
                      <CompactAttemptRow
                        key={sess.id}
                        session={sess}
                        career={career}
                        onReview={() => {
                          setReviewingSessionId(sess.id);
                          setActiveView("report");
                        }}
                        onResume={() => void handleResumeSession(sess.id)}
                        onDelete={() =>
                          setPendingDeleteSession({
                            id: sess.id,
                            label: `${sess.roleTitle}${sess.company ? ` @ ${sess.company}` : ""}`,
                          })
                        }
                      />
                    ))}
                  </div>
                );
              })()}
            </Card>
          )}

          {homeTab === "configs" && (
            <Card variant="borderless" className="p-4 space-y-2.5">
              {savedConfigs.length === 0 ? (
                <div className="py-4 text-center space-y-2">
                  <p className={`${semanticClasses.type.body} ${semanticClasses.text.secondary}`}>
                    No saved interview setups yet.
                  </p>
                  <Button variant="secondary" size="sm" onClick={() => setActiveView("configure")}>
                    Create a setup
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  {savedConfigs.map((cfg) => {
                    const attempts = sessionsByConfig.get(cfg.id) ?? [];
                    const completed = attempts.filter((a) => a.finalReport && a.evaluations.length > 0);
                    const latestScore = completed[0]?.finalReport?.overallScore;
                    const bestScore =
                      completed.length > 0
                        ? Math.max(...completed.map((c) => c.finalReport!.overallScore))
                        : undefined;
                    return (
                      <div
                        key={cfg.id}
                        className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2.5 ${semanticClasses.type.caption1}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary} truncate`}>
                              {cfg.title}
                            </div>
                            <div className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                              {cfg.durationMinutes} min · {cfg.focusAreas.length} focus area
                              {cfg.focusAreas.length === 1 ? "" : "s"} · CV: {cfg.selectedCvName}
                              {attempts.length > 0
                                ? ` · ${attempts.length} attempt${attempts.length === 1 ? "" : "s"}${
                                    latestScore !== undefined
                                      ? ` (latest ${latestScore}/10, best ${bestScore}/10)`
                                      : ""
                                  }`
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
                              onClick={() => void handleStartPracticeInterview({ configId: cfg.id })}
                            >
                              <Play size={11} strokeWidth={ICON_STROKE} />
                              <span>{attempts.length > 0 ? "Retry" : "Start"}</span>
                            </Button>
                            <button
                              type="button"
                              aria-label={`Delete ${cfg.title}`}
                              className="p-1 rounded text-ink-muted hover:text-state-error"
                              onClick={() => {
                                void window.eave.interview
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
              )}
            </Card>
          )}

          {homeTab === "packs" && (
            <Card variant="borderless" className="p-4 space-y-2.5">
              {savedPreps.length === 0 ? (
                <div className="py-4 text-center space-y-2">
                  <p className={`${semanticClasses.type.body} ${semanticClasses.text.secondary}`}>
                    No preparation packs saved yet. Generate prep notes during setup when you want custom talking points.
                  </p>
                  <Button variant="secondary" size="sm" onClick={() => setActiveView("configure")}>
                    Prepare interview
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SpeakControls id={`prep-pack:${prep.id}`} text={prep.contentMarkdown} compact />
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => applySavedPrepToForm(prep.id, true)}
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
              )}
            </Card>
          )}
          </div>

          {/* Sticky Right Companion Rail: Practice Overview, Recommended Drill & Preparation Context */}
          <aside className="space-y-4 lg:sticky lg:top-0">
            <Card variant="borderless" className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                  Practice overview
                </h4>
                <span className="font-caption2 text-ink-muted tabular-nums">
                  {savedConfigs.length} setup{savedConfigs.length === 1 ? "" : "s"}
                </span>
              </div>

              {scoredSessions.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-bg-subtle px-2.5 py-2">
                    <div className="font-caption2 text-ink-muted">Scored</div>
                    <div className="font-title3 font-semibold text-ink-primary tabular-nums">
                      {scoredSessions.length}
                    </div>
                  </div>
                  <div className="rounded-lg bg-bg-subtle px-2.5 py-2">
                    <div className="font-caption2 text-ink-muted">Average</div>
                    <div className="font-title3 font-semibold text-ink-primary tabular-nums">
                      {averageScore}/10
                    </div>
                  </div>
                  <div className="rounded-lg bg-bg-subtle px-2.5 py-2">
                    <div className="font-caption2 text-ink-muted">Best</div>
                    <div className="font-title3 font-semibold text-accent-text tabular-nums">
                      {bestScore}/10
                    </div>
                  </div>
                </div>
              ) : (
                <p className="font-caption1 text-ink-secondary">
                  No scored sessions yet. Complete a practice round to see your score trend and focus gaps.
                </p>
              )}

              {latestCompletedSession && recommendedWeakAreas.length > 0 && (
                <div className="border-t border-line-subtle pt-3 space-y-2">
                  <div className="font-caption2 font-semibold uppercase tracking-wide text-accent-text">
                    Recommended next drill
                  </div>
                  <p className="font-caption1 text-ink-secondary">
                    From {latestCompletedSession.roleTitle || "your latest session"}:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {recommendedWeakAreas.slice(0, 4).map((area) => (
                      <span
                        key={area}
                        className="rounded-full border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary"
                      >
                        {area}
                      </span>
                    ))}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full justify-center"
                    onClick={() => handleRetryWeakAreas(recommendedWeakAreas, latestCompletedSession)}
                  >
                    <Sparkles size={13} strokeWidth={ICON_STROKE} />
                    <span>Drill weak areas</span>
                  </Button>
                </div>
              )}
            </Card>

            <Card variant="borderless" className="p-4 space-y-2.5">
              <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                Preparation context
              </h4>
              <div className="space-y-2 font-caption1">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-caption2 text-ink-muted">Active CV</div>
                    <div className="truncate text-ink-primary font-medium">
                      {selectedVersion
                        ? selectedVersion.name
                        : requiresExplicitCvChoice
                          ? `${versionOptions.length} CVs — choose in setup`
                          : "No CV added yet"}
                    </div>
                  </div>
                  {onOpenCvStudio && (
                    <Button variant="ghost" size="xs" onClick={onOpenCvStudio}>
                      CV Studio
                    </Button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-line-subtle pt-2">
                  <div className="min-w-0">
                    <div className="font-caption2 text-ink-muted">Career Memory</div>
                    <div className="text-ink-primary">
                      {memoryActive ? (
                        <span className="tabular-nums">{memoryReadiness.totalVerifiedCount} confirmed</span>
                      ) : (
                        <span className="text-state-warning">Off for Interviews</span>
                      )}
                    </div>
                  </div>
                  {onOpenCareerMemory && (
                    <Button variant="ghost" size="xs" onClick={onOpenCareerMemory}>
                      Review
                    </Button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-line-subtle pt-2">
                  <div className="min-w-0">
                    <div className="font-caption2 text-ink-muted">AI provider</div>
                    <div className="text-ink-secondary">{providerSummary}</div>
                  </div>
                  <Button variant="ghost" size="xs" onClick={onOpenAiSettings}>
                    Settings
                  </Button>
                </div>
              </div>
            </Card>

            {openLiveWorkspace && (
              <Card variant="borderless" className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    Live Interview
                  </h4>
                  {liveSessionCount > 0 && (
                    <span className="font-caption2 text-ink-muted tabular-nums">
                      {liveSessionCount} saved
                    </span>
                  )}
                </div>
                <p className="font-caption1 text-ink-secondary leading-relaxed">
                  Real-time call transcription and quiet answer suggestions stay in the Live Interview workspace.
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-center"
                  onClick={openLiveWorkspace}
                >
                  {liveSessionCount > 0
                    ? `View ${liveSessionCount} Live Interview session${liveSessionCount === 1 ? "" : "s"} →`
                    : "Open Live Interview →"}
                </Button>
              </Card>
            )}
          </aside>
        </div>
      )}

      {/* Delete Practice Session Confirmation Dialog */}
      <Dialog
        open={pendingDeleteSession !== null}
        onClose={() => setPendingDeleteSession(null)}
        title="Delete Practice Session?"
        description={`This permanently removes "${pendingDeleteSession?.label || "this session"}" from your local history. Your Master CV, tailored CVs, and Career Memory are untouched.`}
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setPendingDeleteSession(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!pendingDeleteSession) return;
                const { id } = pendingDeleteSession;
                setPendingDeleteSession(null);
                void window.eave.interview.deleteSession(id).then((updated) => {
                  onCareerUpdated?.(updated);
                  feedback.info("Deleted session from history", "session:deleted");
                });
              }}
            >
              Delete session
            </Button>
          </>
        }
      />
    </div>
  );
}
