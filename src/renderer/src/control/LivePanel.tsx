import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { proposeCareerMemorySuggestion, type CareerProfileUnion } from "@shared/career";
import type { FeedbackActionKind } from "@shared/feedback";
import type { InputSource, TranscriptEntry } from "@shared/types";
import type { AnswerOptions } from "../lib/pipeline";
import { useStore, type AnswerEntry } from "../store";
import { submitCandidateInterviewResponse } from "../lib/interviewSessionController";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { looksLikeQuestion } from "../lib/questions";
import { formatProviderLabel } from "../lib/readiness";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { EaveMark } from "../components/EaveBrand";
import {
  InterviewEvaluatorPane,
  InterviewHeaderBar,
  QuickInterviewPickerDialog,
} from "./InterviewRoomPanes";
import {
  AlignLeft,
  ArrowUp,
  ChevronDown,
  Copy,
  ICON_STROKE,
  Loader2,
  Mic,
  RefreshCw,
  Square,
  Trash2,
  Zap,
} from "../components/icons";
import {
  BannerStack,
  Button,
  CommandPalette,
  Dialog,
  EmptyState,
  FOCUS_RING,
  IconButton,
  Kbd,
  Notice,
  Skeleton,
  Spinner,
  Tooltip,
  VirtualList,
  type CommandPaletteItem,
} from "../components/ui";
import type { SettingsSection } from "./SettingsPanel";

function findLastQuestionCandidateIndex(
  transcript: { speaker: string; source?: InputSource }[],
): number {
  for (let i = transcript.length - 1; i >= 0; i--) {
    if (transcript[i].speaker === "them") return i;
  }
  for (let i = transcript.length - 1; i >= 0; i--) {
    if (transcript[i].source === "manual") return i;
  }
  return -1;
}

interface Props {
  aiConfigured: boolean;
  aiConnectionFailed?: boolean;
  aiReason: string;
  focusQuestion: string;
  onOpenSettings: (section?: SettingsSection) => void;
  onOpenCareer: () => void;
  onOpenInterviewPrep?: () => void;
  onBannerAction: (kind: FeedbackActionKind) => void;
  onAnswerNow: () => void;
  onStopGenerating: () => void;
  onAnswerText: (text: string, opts?: AnswerOptions) => void;
  onShorterAnswer: (text: string, opts?: AnswerOptions) => void;
  onAskManual: (question: string) => void;
  onClear: () => void;
}

/**
 * Isolated leaf component for high-frequency mic/system level dots so 23Hz audio
 * meter updates never trigger full LivePanel or AnswerMarkdown re-renders.
 */
const AudioChannelDots = memo(function AudioChannelDots({
  micEnabled,
  systemEnabled,
}: {
  micEnabled: boolean;
  systemEnabled: boolean;
}): JSX.Element | null {
  const micLevel = useStore((s) => s.micLevel);
  const systemLevel = useStore((s) => s.systemLevel);

  if (!micEnabled && !systemEnabled) return null;

  const speakingMic = micEnabled && micLevel > 0.014;
  const speakingSys = systemEnabled && systemLevel > 0.014;

  return (
    <span className="inline-flex items-center gap-2 font-caption2 text-inherit/85">
      {systemEnabled && (
        <span className="inline-flex items-center gap-1">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-100 ${
              speakingSys ? "bg-state-success animate-pulse-soft" : "bg-current opacity-40"
            }`}
            aria-hidden="true"
          />
          <span>{speakingSys ? "Them speaking" : "Call"}</span>
        </span>
      )}
      {micEnabled && (
        <span className="inline-flex items-center gap-1">
          <Mic
            size={11}
            strokeWidth={1.8}
            className={`shrink-0 transition-colors duration-100 ${
              speakingMic ? "text-state-success animate-pulse-soft" : "opacity-65"
            }`}
            aria-hidden="true"
          />
          <span>{speakingMic ? "You speaking" : "Mic"}</span>
        </span>
      )}
    </span>
  );
});

/**
 * Compact operational badge for the Conversation pane header.
 * Never reserves artificial dead width when idle.
 */
function LiveStatusCompound({
  sessionState,
  listening,
  transcribing,
  rollingSummaryStatus,
  rollingSummary,
  summaryOpen,
  onSummaryToggle,
  micEnabled,
  systemEnabled,
}: {
  sessionState: "idle" | "starting" | "active" | "stopping" | "ended";
  listening: boolean;
  transcribing: boolean;
  rollingSummaryStatus: "idle" | "updating" | "updated" | "unavailable";
  rollingSummary: { coveredTurnCount: number } | null;
  summaryOpen: boolean;
  onSummaryToggle: () => void;
  micEnabled: boolean;
  systemEnabled: boolean;
}): JSX.Element | null {
  if (sessionState === "active" && rollingSummaryStatus === "updating") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-bg-subtle px-2 py-0.5 font-caption2 font-medium text-ink-muted"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden="true" />
        <span>Summarizing…</span>
      </span>
    );
  }

  if (sessionState === "active" && rollingSummaryStatus === "unavailable" && rollingSummary) {
    return (
      <button
        type="button"
        onClick={onSummaryToggle}
        className={`inline-flex items-center gap-1.5 rounded-full bg-state-warning-soft px-2 py-0.5 font-caption2 font-medium text-state-warning transition-colors hover:opacity-90 ${FOCUS_RING}`}
        aria-expanded={summaryOpen}
        aria-controls="rolling-summary-panel"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-state-warning" aria-hidden="true" />
        <span>Summary unavailable</span>
      </button>
    );
  }

  if (sessionState === "active" && rollingSummaryStatus === "updated") {
    return (
      <button
        type="button"
        onClick={onSummaryToggle}
        className={`inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text transition-colors hover:bg-accent-soft ${FOCUS_RING}`}
        aria-expanded={summaryOpen}
        aria-controls="rolling-summary-panel"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-accent-text" aria-hidden="true" />
        <span>Summary</span>
      </button>
    );
  }

  if (listening) {
    return (
      <span
        className={`inline-flex items-center gap-2 rounded-full px-2.5 py-0.5 font-caption2 font-medium ${
          transcribing
            ? "bg-accent-tint text-accent-text"
            : "bg-state-success-soft text-state-success"
        }`}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              transcribing ? "bg-accent-text animate-pulse-soft" : "bg-state-success"
            }`}
            aria-hidden="true"
          />
          <span>{transcribing ? "Transcribing…" : "Listening"}</span>
        </span>
        <AudioChannelDots micEnabled={micEnabled} systemEnabled={systemEnabled} />
      </span>
    );
  }

  if (sessionState === "active") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-bg-elevated px-2 py-0.5 font-caption2 font-medium text-ink-secondary"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
        <span>Paused</span>
      </span>
    );
  }

  if (sessionState === "starting" || sessionState === "stopping") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-bg-subtle px-2 py-0.5 font-caption2 font-medium text-ink-secondary"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-ink-muted animate-pulse-soft" aria-hidden="true" />
        <span>{sessionState === "starting" ? "Starting…" : "Ending…"}</span>
      </span>
    );
  }

  if (sessionState === "ended") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-bg-subtle px-2 py-0.5 font-caption2 font-medium text-ink-muted"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
        <span>Ended</span>
      </span>
    );
  }

  return null;
}

const TranscriptRow = memo(function TranscriptRow({
  entry,
  isActiveQuestion,
  answering,
  modKey,
  onAnswerText,
}: {
  entry: TranscriptEntry;
  isActiveQuestion: boolean;
  answering: boolean;
  modKey: string;
  onAnswerText: (text: string, opts?: AnswerOptions) => void;
}): JSX.Element {
  const isThem = entry.speaker === "them";
  const isManual = entry.source === "manual";
  const canAnswerTurn = isThem || isManual;
  const isPastQuestion = canAnswerTurn && !isActiveQuestion && looksLikeQuestion(entry.text);

  return (
    <article className="transcript-item group mb-3.5">
      <div className="mb-1 flex items-center gap-2 font-caption1 text-ink-muted">
        <span className={canAnswerTurn ? "font-body-strong text-ink-secondary" : ""}>
          {isThem ? "Them" : isManual ? "You · Asked" : "You"}
        </span>
        <span className="tabular-nums opacity-80">{formatTime(entry.ts)}</span>
        {canAnswerTurn && !isActiveQuestion && (
          <Tooltip label={`Generate answer for this remark (${modKey}+Enter)`}>
            <button
              type="button"
              onClick={() =>
                onAnswerText(entry.text, {
                  focusRole: isThem ? "other" : "user",
                  focusSource: (entry.source ?? (isThem ? "live" : "manual")) as InputSource,
                  action: "answer",
                })
              }
              disabled={answering}
              className={`ml-auto rounded px-1.5 py-0.5 font-caption2 font-medium text-accent-text/75 transition-colors hover:bg-accent-tint/50 hover:text-accent-text disabled:opacity-30 ${FOCUS_RING}`}
            >
              Answer
            </button>
          </Tooltip>
        )}
      </div>

      {isActiveQuestion ? (
        <div className="mt-1.5 rounded-lg bg-accent-tint px-3 py-2.5">
          <div className="mb-0.5 font-caption2 font-medium text-accent-text">Question</div>
          <p className="break-words font-body leading-[1.55] text-ink-primary">{entry.text}</p>
        </div>
      ) : (
        <p
          className={`break-words font-body leading-[1.58] ${
            isPastQuestion
              ? "border-l-2 border-accent-border pl-2.5 text-ink-secondary"
              : "text-ink-muted"
          }`}
        >
          {entry.text}
        </p>
      )}
    </article>
  );
});

export function LivePanel({
  aiConfigured,
  aiConnectionFailed = false,
  aiReason,
  focusQuestion,
  onOpenSettings,
  onOpenCareer,
  onOpenInterviewPrep,
  onBannerAction,
  onAnswerNow,
  onStopGenerating,
  onAnswerText,
  onShorterAnswer,
  onAskManual,
  onClear,
}: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const sessionId = useStore((s) => s.sessionId);
  const sessionState = useStore((s) => s.sessionState);
  const sessionContext = useStore((s) => s.sessionContext);
  const setSessionContext = useStore((s) => s.setSessionContext);
  const rollingSummary = useStore((s) => s.rollingSummary);
  const rollingSummaryStatus = useStore((s) => s.rollingSummaryStatus);
  const listening = useStore((s) => s.listening);
  const transcribing = useStore((s) => s.transcribing);
  const transcript = useStore((s) => s.transcript);
  const answer = useStore((s) => s.answer);
  const answering = useStore((s) => s.answering);
  const answerCancelled = useStore((s) => s.answerCancelled);
  const activeQuestion = useStore((s) => s.activeQuestion);
  const activeFocusRole = useStore((s) => s.activeFocusRole);
  const activeFocusSource = useStore((s) => s.activeFocusSource);
  const activeProviderLabel = useStore((s) => s.activeProviderLabel);
  const error = useStore((s) => s.error);
  const previousAnswers = useStore((s) => s.previousAnswers);
  const activeInterviewSession = useStore((s) => s.activeInterviewSession);
  const interviewBusy = useStore((s) => s.interviewBusy);
  const interviewError = useStore((s) => s.interviewError);
  const interviewConsentRequired = useStore((s) => s.interviewConsentRequired);

  const micEnabled = settings?.capture?.micEnabled ?? false;
  const systemEnabled = settings?.capture?.systemEnabled ?? false;

  const [manualInput, setManualInput] = useState("");
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [summaryOpenSessionId, setSummaryOpenSessionId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [narrowPane, setNarrowPane] = useState<"answer" | "conversation">("answer");
  const [quickInterviewPickerOpen, setQuickInterviewPickerOpen] = useState(false);

  const summaryOpen = Boolean(
    rollingSummary && sessionState === "active" && summaryOpenSessionId === sessionId,
  );

  const hasContent = transcript.length > 0 || Boolean(answer) || previousAnswers.length > 0;
  const lastThemIndex = findLastQuestionCandidateIndex(transcript);
  const latestCandidateText = lastThemIndex >= 0 ? transcript[lastThemIndex].text : "";
  const hasOtherSpeakerTurn = lastThemIndex >= 0;

  // Derived real question for the currently active/last answer.
  const effectiveFocus = activeQuestion || focusQuestion;
  const activeQuestionText = effectiveFocus || latestCandidateText;
  const hasUnansweredLatestTurn =
    hasOtherSpeakerTurn && !answering && (!answer || latestCandidateText !== activeQuestion);

  const copyText = useCallback(
    async (text: string, label = "Answer copied", dedupeKey = "clipboard:copy"): Promise<void> => {
      if (!text) return;
      const ok = await copyTextToClipboard(text);
      if (ok) {
        feedback.success(label, dedupeKey);
      } else {
        feedback.error(
          "Eave couldn't copy to your clipboard. Check clipboard permissions and try again.",
          "clipboard:error",
        );
      }
    },
    [],
  );

  const copyTranscript = useCallback(async (): Promise<void> => {
    if (transcript.length === 0) return;
    const text = transcript
      .map((t) => `[${formatTime(t.ts)}] ${t.speaker === "them" ? "Them" : "You"}: ${t.text}`)
      .join("\n");
    await copyText(text, "Transcript copied", "clipboard:transcript");
  }, [transcript, copyText]);

  const commandPaletteItems = useMemo<CommandPaletteItem[]>(
    () => [
      {
        id: "answer-now",
        label: "Answer now",
        description: "Generate answer for latest remark",
        keywords: ["answer", "generate", "reply"],
        section: "Session",
        action: () => {
          if (hasOtherSpeakerTurn && !answering) onAnswerNow();
        },
        disabled: !(hasOtherSpeakerTurn && !answering),
      },
      {
        id: "stop-generating",
        label: "Stop generating",
        description: "Cancel current answer generation",
        keywords: ["stop", "cancel", "abort"],
        section: "Session",
        action: () => {
          if (answering) onStopGenerating();
        },
        disabled: !answering,
      },
      {
        id: "clear-session",
        label: "New session",
        description: "Clear conversation and start fresh",
        keywords: ["clear", "reset", "new", "session"],
        section: "Session",
        action: () => {
          if (hasContent) setConfirmClearOpen(true);
          else onClear();
        },
        disabled: !hasContent && sessionState !== "active",
      },
      {
        id: "copy-transcript",
        label: "Copy transcript",
        description: "Copy full conversation to clipboard",
        keywords: ["copy", "transcript", "clipboard"],
        section: "Session",
        action: () => void copyTranscript(),
        disabled: transcript.length === 0,
      },
      {
        id: "open-ai-settings",
        label: "Configure AI provider",
        description: "Open AI settings",
        keywords: ["ai", "settings", "provider", "configure"],
        section: "Settings",
        action: () => onOpenSettings("ai"),
      },
      {
        id: "open-capture-settings",
        label: "Configure audio capture",
        description: "Open audio capture settings",
        keywords: ["audio", "capture", "microphone", "system"],
        section: "Settings",
        action: () => onOpenSettings("audio"),
      },
      {
        id: "propose-career-insight",
        label: "Propose career insight",
        description: "Queue current answer for Career Memory review",
        keywords: ["career", "memory", "insight", "propose", "save"],
        section: "Career",
        action: async () => {
          if (!answer) return;
          try {
            const current = await window.keet.career.get();
            const proposed = proposeCareerMemorySuggestion(current as CareerProfileUnion, {
              category: "achievement",
              title: activeQuestionText.slice(0, 120),
              content: answer.slice(0, 1200),
              sourceType: "conversation",
              sourceLabel: `Session answer (${new Date().toLocaleDateString()})`,
            });
            if (proposed.suggestion) {
              await window.keet.career.save(proposed.profile);
              feedback.toast("Proposed for Career Memory review (not auto-saved)", { tone: "info" });
            } else {
              feedback.toast("Already queued or contains restricted tokens", { tone: "warning" });
            }
          } catch {
            feedback.toast("Could not propose career insight", { tone: "error" });
          }
        },
        disabled: !answer,
      },
      {
        id: "open-career-workspace",
        label: "Open Career workspace",
        description: "Switch to Career & Master CV workspace",
        keywords: ["career", "workspace", "profile", "resume", "cv"],
        section: "Career",
        action: () => onOpenCareer(),
      },
      {
        id: "start-practice-interview",
        label: "Start practice interview",
        description: "Configure or launch a scored mock interview in Conversations",
        keywords: ["interview", "practice", "mock", "prep", "simulator"],
        section: "Career",
        action: () => setQuickInterviewPickerOpen(true),
      },
    ],
    [
      hasOtherSpeakerTurn,
      answering,
      answer,
      hasContent,
      sessionState,
      transcript.length,
      activeQuestionText,
      onAnswerNow,
      onStopGenerating,
      onClear,
      onOpenSettings,
      onOpenCareer,
      copyTranscript,
    ],
  );

  const feedRef = useRef<HTMLDivElement>(null);
  const feedStickRef = useRef(true);
  const answerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const prevAnsweringRef = useRef(false);

  const handleFeedScroll = (): void => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 56;
    feedStickRef.current = nearBottom;
    if (nearBottom && showJumpToLatest) setShowJumpToLatest(false);
  };

  useEffect(() => {
    const el = feedRef.current;
    if (!el || (transcript.length === 0 && (activeInterviewSession?.messages.length ?? 0) === 0)) return;
    if (feedStickRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      setShowJumpToLatest(true);
    }
  }, [transcript, activeInterviewSession?.messages]);

  useEffect(() => {
    if (answering && !prevAnsweringRef.current) {
      answerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
    prevAnsweringRef.current = answering;
  }, [answering]);

  const jumpFeedToLatest = (): void => {
    const el = feedRef.current;
    if (!el) return;
    feedStickRef.current = true;
    setShowJumpToLatest(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  // Global keyboard shortcuts for Live Panel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const isMac = navigator.platform.toLowerCase().includes("mac");
      const modKey = isMac ? e.metaKey : e.ctrlKey;

      // Cmd/Ctrl+Enter: Answer latest remark (disabled in Interview Practice Mode so Eave never leaks answers)
      if (modKey && e.key === "Enter") {
        e.preventDefault();
        if (hasOtherSpeakerTurn && !answering && !activeInterviewSession) {
          onAnswerNow();
        }
      }

      // Cmd/Ctrl+K: Command palette
      if (modKey && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("eave:command-palette"));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [answering, hasOtherSpeakerTurn, onAnswerNow, activeInterviewSession]);

  useEffect(() => {
    const onCommandPalette = (): void => setCommandPaletteOpen(true);
    window.addEventListener("eave:command-palette", onCommandPalette as EventListener);
    return () =>
      window.removeEventListener("eave:command-palette", onCommandPalette as EventListener);
  }, []);

  const submitManual = (): void => {
    const q = manualInput.trim();
    if (!q) return;
    if (activeInterviewSession) {
      if (interviewBusy || activeInterviewSession.status !== "active") return;
      setManualInput("");
      void submitCandidateInterviewResponse({ answerText: q, inputSource: "manual" });
      return;
    }
    if (answering) return;
    setManualInput("");
    setNarrowPane("answer");
    onAskManual(q);
  };

  const isInterviewMode = Boolean(activeInterviewSession);
  const interviewAnswerBlocked =
    isInterviewMode &&
    (interviewBusy || activeInterviewSession?.status !== "active");
  const isBusyComposing = isInterviewMode ? interviewAnswerBlocked : answering;

  const activeQuestionIndex = findHighlightedQuestionIndex(
    transcript,
    effectiveFocus,
    lastThemIndex,
  );

  const isMac = navigator.platform.toLowerCase().includes("mac");
  const modKey = isMac ? "⌘" : "Ctrl";

  const providerName =
    activeProviderLabel || (settings ? formatProviderLabel(settings) : "");

  const answerMeta = answering
    ? "Writing…"
    : answer && providerName
      ? providerName
      : "";

  const aiGenerationState = answering
    ? answer
      ? "streaming"
      : "thinking"
    : answerCancelled
      ? "cancelled"
      : answer
        ? "done"
        : error
          ? "failed"
          : "idle";

  const hasSessionFocus =
    sessionContext.focus.trim().length > 0 ||
    Boolean(sessionContext.sourceCvName?.trim() || sessionContext.sourceCvVersionId?.trim());
  const renderTranscriptItem = useCallback(
    (entry: TranscriptEntry, idx: number) => (
      <TranscriptRow
        entry={entry}
        isActiveQuestion={idx === activeQuestionIndex}
        answering={answering}
        modKey={modKey}
        onAnswerText={onAnswerText}
      />
    ),
    [activeQuestionIndex, answering, modKey, onAnswerText],
  );
  const transcriptItemKey = useCallback((entry: TranscriptEntry) => entry.id, []);

  return (
    <div className="flex h-full flex-col bg-bg-app">
      <BannerStack onAction={onBannerAction} />

      {activeInterviewSession && (
        <InterviewHeaderBar
          session={activeInterviewSession}
          busy={interviewBusy}
          onOpenInterviewPrep={() => {
            if (onOpenInterviewPrep) onOpenInterviewPrep();
            else onOpenCareer();
          }}
        />
      )}

      {/* Compact responsive pane switcher (< 720px) so neither pane crushes below desktop width */}
      <div
        role="tablist"
        aria-label="Workspace panes"
        className="flex shrink-0 items-center gap-1 border-b border-line-subtle bg-bg-app px-3 py-1.5 min-[720px]:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={narrowPane === "answer"}
          onClick={() => setNarrowPane("answer")}
          className={`flex-1 rounded-md px-3 py-1.5 font-caption1 font-medium transition-colors ${FOCUS_RING} ${
            narrowPane === "answer"
              ? "bg-accent-tint text-accent-text"
              : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
          }`}
        >
          {isInterviewMode ? "Assessment" : "Suggested answer"}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={narrowPane === "conversation"}
          onClick={() => setNarrowPane("conversation")}
          className={`flex-1 rounded-md px-3 py-1.5 font-caption1 font-medium transition-colors ${FOCUS_RING} ${
            narrowPane === "conversation"
              ? "bg-accent-tint text-accent-text"
              : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
          }`}
        >
          {isInterviewMode
            ? `Dialogue${activeInterviewSession?.messages.length ? ` (${activeInterviewSession.messages.length})` : ""}`
            : `Conversation${transcript.length > 0 ? ` (${transcript.length})` : ""}`}
        </button>
      </div>

      {/* Main two-pane workspace at >= 720px, tabbed single-pane below */}
      <div className="grid min-h-0 flex-1 grid-cols-1 min-[720px]:grid-cols-[minmax(250px,4.1fr)_minmax(0,7.9fr)]">
        {/* Left Pane: Conversation Transcript + Manual Composer */}
        <section
          aria-label="Conversation"
          className={`relative min-h-0 flex-col border-line-subtle bg-bg-app min-[720px]:flex min-[720px]:border-r ${
            narrowPane === "conversation" ? "flex" : "hidden"
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3.5">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="shrink-0 font-caption1 font-medium text-ink-muted">
                {isInterviewMode ? "Interview Dialogue" : "Conversation"}
              </h2>
              {!isInterviewMode && (
                <LiveStatusCompound
                  sessionState={sessionState}
                  listening={listening}
                  transcribing={transcribing}
                  rollingSummaryStatus={rollingSummaryStatus}
                  rollingSummary={rollingSummary}
                  summaryOpen={summaryOpen}
                  onSummaryToggle={() => setSummaryOpenSessionId(summaryOpen ? null : sessionId)}
                  micEnabled={micEnabled}
                  systemEnabled={systemEnabled}
                />
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Tooltip label="Copy transcript">
                <IconButton
                  size="xs"
                  variant="ghost"
                  disabled={
                    isInterviewMode
                      ? (activeInterviewSession?.messages.length ?? 0) === 0
                      : transcript.length === 0
                  }
                  onClick={() => {
                    if (isInterviewMode && activeInterviewSession) {
                      const txt = activeInterviewSession.messages
                        .map((m) => `[${formatTime(m.createdAt)}] ${m.role}: ${m.text}`)
                        .join("\n\n");
                      void copyText(txt, "Interview transcript copied", "clipboard:transcript");
                    } else {
                      void copyTranscript();
                    }
                  }}
                  aria-label="Copy transcript"
                >
                  <Copy size={14} strokeWidth={ICON_STROKE} />
                </IconButton>
              </Tooltip>
              {!isInterviewMode && (
                <Tooltip label="Clear and start a new session">
                  <IconButton
                    size="xs"
                    variant="ghost"
                    disabled={!hasContent && sessionState !== "active"}
                    onClick={() => {
                      if (hasContent) setConfirmClearOpen(true);
                      else onClear();
                    }}
                    aria-label="New session"
                  >
                    <Trash2 size={14} strokeWidth={ICON_STROKE} />
                  </IconButton>
                </Tooltip>
              )}
            </div>
          </div>

          {hasSessionFocus && (
            <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-md border border-line-subtle bg-bg-subtle px-2.5 py-1.5 font-caption2 text-ink-secondary">
              <span className="truncate" title={sessionContext.focus || sessionContext.sourceCvName}>
                {sessionContext.sourceCvName && (
                  <span className="mr-2 rounded bg-accent-tint px-1.5 py-0.5 text-accent-text font-medium">
                    CV: {sessionContext.sourceCvName}
                  </span>
                )}
                {sessionContext.focus && (
                  <>
                    <span className="font-medium text-ink-primary">Focus:</span> {sessionContext.focus}
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() =>
                  setSessionContext({
                    focus: "",
                    instructions: "",
                    sourceCvVersionId: "",
                    sourceCvName: "",
                    sourcePrepId: "",
                  })
                }
                className={`shrink-0 font-caption2 text-ink-muted hover:text-ink-primary ${FOCUS_RING}`}
              >
                Clear
              </button>
            </div>
          )}

          {summaryOpen && rollingSummary && sessionState === "active" && (
            <div
              id="rolling-summary-panel"
              className="mx-4 mb-2 rounded-lg border border-line-subtle bg-bg-surface px-3 py-2.5 font-caption2 text-ink-secondary"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink-primary">
                  Session summary · {rollingSummary.coveredTurnCount} earlier turns
                </span>
                <span className="font-caption2 text-ink-muted">Temporary</span>
              </div>
              {rollingSummary.sections.objective && (
                <p className="mt-1.5 leading-snug text-ink-primary">
                  <span className="font-medium">Objective:</span>{" "}
                  {rollingSummary.sections.objective}
                </p>
              )}
              {rollingSummary.sections.establishedFacts.length > 0 && (
                <div className="mt-1.5">
                  <span className="font-medium text-ink-secondary">Facts:</span>{" "}
                  {rollingSummary.sections.establishedFacts.join(" · ")}
                </div>
              )}
              {rollingSummary.sections.decisions.length > 0 && (
                <div className="mt-1">
                  <span className="font-medium text-ink-secondary">Decisions:</span>{" "}
                  {rollingSummary.sections.decisions.join(" · ")}
                </div>
              )}
              {rollingSummary.sections.openQuestions.length > 0 && (
                <div className="mt-1">
                  <span className="font-medium text-ink-secondary">Open questions:</span>{" "}
                  {rollingSummary.sections.openQuestions.join(" · ")}
                </div>
              )}
              {rollingSummary.sections.nextSteps.length > 0 && (
                <div className="mt-1">
                  <span className="font-medium text-ink-secondary">Next steps:</span>{" "}
                  {rollingSummary.sections.nextSteps.join(" · ")}
                </div>
              )}
            </div>
          )}

          {/* Scrollable transcript feed */}
          <div
            ref={feedRef}
            onScroll={handleFeedScroll}
            className="scroll-panel min-h-0 flex-1 overflow-y-auto px-4 py-2"
          >
            {isInterviewMode && activeInterviewSession ? (
              <div role="feed" aria-label="Interview conversation" className="space-y-3 py-1">
                {activeInterviewSession.messages.map((msg) => {
                  const isActiveQ =
                    msg.role === "interviewer" &&
                    msg.questionId &&
                    msg.questionId === activeInterviewSession.currentQuestionId;
                  const speakerTitle =
                    msg.role === "candidate"
                      ? "You"
                      : msg.role === "feedback"
                        ? "Scored Feedback"
                        : msg.role === "system"
                          ? "Session Update"
                          : activeInterviewSession.interviewerName || "Interviewer";
                  return (
                    <article key={msg.id} className="transcript-item">
                      <div className="mb-1 flex items-center gap-2 font-caption1 text-ink-muted">
                        <span className="font-body-strong text-ink-secondary">{speakerTitle}</span>
                        <span className="tabular-nums opacity-80">{formatTime(msg.createdAt)}</span>
                        {typeof msg.score === "number" && (
                          <span className="rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
                            {msg.score}/10
                          </span>
                        )}
                      </div>
                      {isActiveQ ? (
                        <div className="rounded-lg bg-accent-tint px-3 py-2.5">
                          <div className="mb-0.5 font-caption2 font-medium text-accent-text">
                            Current question
                          </div>
                          <p className="break-words font-body leading-[1.55] text-ink-primary">
                            {msg.text}
                          </p>
                        </div>
                      ) : msg.role === "feedback" ? (
                        <p className="break-words font-caption1 leading-relaxed text-ink-secondary border-l-2 border-accent-border pl-2.5">
                          {msg.feedback || msg.text}
                        </p>
                      ) : (
                        <p
                          className={`break-words font-body leading-[1.55] ${
                            msg.role === "candidate" ? "text-ink-primary" : "text-ink-secondary"
                          }`}
                        >
                          {msg.text}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : transcript.length === 0 ? (
              <p className="pt-0.5 font-body leading-relaxed text-ink-muted">
                Your conversation will appear here.
              </p>
            ) : (
              <VirtualList
                items={transcript}
                itemKey={transcriptItemKey}
                estimatedItemHeight={120}
                role="feed"
                ariaLabel="Conversation transcript"
                renderItem={renderTranscriptItem}
              />
            )}
          </div>

          {showJumpToLatest && (
            <div className="pointer-events-none absolute bottom-[74px] left-1/2 z-10 -translate-x-1/2">
              <button
                type="button"
                onClick={jumpFeedToLatest}
                className={`pointer-events-auto inline-flex items-center gap-1 rounded-full border border-line bg-bg-popover px-3 py-1 font-caption2 font-medium text-ink-primary shadow-popover transition-colors hover:border-line-strong ${FOCUS_RING}`}
              >
                <span>Latest</span>
                <ChevronDown size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Permanent manual question / interview answer input */}
          <div className="shrink-0 px-4 pb-4 pt-2.5 space-y-1.5">
            {isInterviewMode && activeInterviewSession?.status === "active" && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={interviewBusy}
                  onClick={() =>
                    void submitCandidateInterviewResponse({
                      answerText: "Could you clarify or rephrase the question?",
                      inputSource: "manual",
                    })
                  }
                >
                  Ask for clarification
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={interviewBusy}
                  onClick={() =>
                    void submitCandidateInterviewResponse({
                      answerText: "skip",
                      inputSource: "manual",
                    })
                  }
                >
                  Skip question
                </Button>
              </div>
            )}
            <div className="flex items-center gap-2 rounded-lg border border-line bg-bg-surface py-1 pl-3.5 pr-2 transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft">
              <label htmlFor="prompt-input" className="visually-hidden">
                {isInterviewMode ? "Type your interview answer" : "Ask Eave a question"}
              </label>
              <input
                ref={composerRef}
                id="prompt-input"
                name="prompt"
                type="text"
                autoComplete="off"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submitManual();
                  }
                }}
                disabled={isBusyComposing}
                placeholder={
                  isInterviewMode
                    ? activeInterviewSession?.status === "paused" ||
                      activeInterviewSession?.status === "interrupted"
                      ? "Interview paused — click Resume to answer…"
                      : activeInterviewSession?.status === "completed"
                        ? "Interview completed"
                        : "Type your interview answer…"
                    : "Ask a question…"
                }
                className="h-7 min-w-0 flex-1 bg-transparent font-body text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
              />
              <IconButton
                size="xs"
                variant="primary"
                rounded="full"
                disabled={!manualInput.trim() || isBusyComposing}
                onClick={submitManual}
                aria-label={isInterviewMode ? "Submit interview answer" : "Send question"}
                title={isInterviewMode ? "Submit answer (Enter)" : "Send question (Enter)"}
                className="h-7 w-7"
              >
                {isBusyComposing ? <Spinner size={13} /> : <ArrowUp size={15} strokeWidth={1.9} />}
              </IconButton>
            </div>
          </div>
        </section>

        {/* Right Pane: Suggested Answer Workspace */}
        <section
          aria-label="Suggested answer"
          className={`min-h-0 flex-col bg-bg-app min-[720px]:flex ${
            narrowPane === "answer" ? "flex" : "hidden"
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 px-6 pb-2 pt-3.5 min-[720px]:px-7">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="shrink-0 font-caption1 font-medium text-ink-muted">
                {isInterviewMode ? "Interviewer Assessment" : "Suggested answer"}
              </h2>
              {!isInterviewMode && previousAnswers.length > 0 && (answer || answering) && (
                <span className="shrink-0 rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text">
                  Latest
                </span>
              )}

              {!isInterviewMode && aiGenerationState === "thinking" && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                  <span>Thinking…</span>
                </span>
              )}
              {!isInterviewMode && aiGenerationState === "streaming" && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text"
                  role="status"
                  aria-live="polite"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-accent-text animate-pulse-soft"
                    aria-hidden="true"
                  />
                  <span>Generating…</span>
                </span>
              )}
              {!isInterviewMode && aiGenerationState === "cancelled" && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full bg-bg-elevated px-2 py-0.5 font-caption2 font-medium text-ink-secondary"
                  role="status"
                  aria-live="polite"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
                  <span>Stopped</span>
                </span>
              )}
              {!isInterviewMode && aiGenerationState === "failed" && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full bg-state-error-soft px-2 py-0.5 font-caption2 font-medium text-state-error"
                  role="status"
                  aria-live="assertive"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-state-error" aria-hidden="true" />
                  <span>Failed</span>
                </span>
              )}
            </div>

            {!isInterviewMode && (
              <div className="flex shrink-0 items-center gap-2.5" aria-live="polite">
                {answerMeta && (
                  <span className="hidden font-caption1 tabular-nums text-ink-muted sm:inline">
                    {answerMeta}
                  </span>
                )}
                {answering && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onStopGenerating}
                    title="Stop generating current answer"
                  >
                    <Square size={12} strokeWidth={ICON_STROKE} className="fill-current" aria-hidden="true" />
                    <span className="font-body-strong">Stop generating</span>
                  </Button>
                )}
                {hasUnansweredLatestTurn && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onAnswerNow}
                    title={`Generate answer for latest remark (${modKey}+Enter)`}
                  >
                    <Zap size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span className="font-body-strong">Answer now</span>
                  </Button>
                )}
              </div>
            )}
          </div>

          {isInterviewMode && activeInterviewSession ? (
            <InterviewEvaluatorPane
              session={activeInterviewSession}
              busy={interviewBusy}
              error={interviewError}
              consentRequired={interviewConsentRequired}
              onOpenInterviewPrep={() => {
                if (onOpenInterviewPrep) onOpenInterviewPrep();
                else onOpenCareer();
              }}
              onOpenSettings={() => onOpenSettings("ai")}
            />
          ) : (
            <>
          {/* Scrollable Answer Column */}
          <div
            ref={answerRef}
            className="scroll-panel min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-2 min-[720px]:px-7"
          >
            {answer || answering || answerCancelled || Boolean(error) || previousAnswers.length > 0 ? (
              <div className="max-w-[65ch] pt-0.5">
                {/* Real Current-Question Anchor (never hardcoded) */}
                {(answer || answering || answerCancelled || Boolean(error)) && activeQuestionText && (
                  <div className="mb-3.5 flex items-baseline gap-2 rounded-md border border-line-subtle bg-bg-subtle px-3 py-2">
                    <span className="shrink-0 font-caption2 font-medium text-ink-muted">
                      Question
                    </span>
                    <p
                      className="min-w-0 line-clamp-2 font-body text-ink-primary"
                      title={activeQuestionText}
                    >
                      {activeQuestionText}
                    </p>
                  </div>
                )}

                {answering && !answer ? (
                  <div className="pt-1" aria-label="Generating suggested answer">
                    <Skeleton className="mb-5 h-4 w-[62%]" />
                    <div className="space-y-2.5">
                      <Skeleton className="h-3 w-[94%]" />
                      <Skeleton className="h-3 w-[88%]" />
                      <Skeleton className="h-3 w-[70%]" />
                    </div>
                  </div>
                ) : answer ? (
                  <div>
                    <AnswerMarkdown
                      content={answer}
                      streaming={answering}
                      className="font-body"
                    />

                    {!answering && (
                      <div className="mt-5 flex flex-wrap items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void copyText(answer, "Copied")}
                          title="Copy suggested answer"
                        >
                          <Copy size={14} strokeWidth={ICON_STROKE} />
                          <span className="font-body-strong">Copy</span>
                        </Button>

                        {activeQuestionText && (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="border-line-subtle bg-transparent text-ink-secondary hover:border-line hover:bg-bg-elevated hover:text-ink-primary"
                              onClick={() =>
                                onShorterAnswer(activeQuestionText, {
                                  previousAnswer: answer,
                                  sourceSessionId: sessionId,
                                  focusRole: activeFocusRole,
                                  focusSource: activeFocusSource,
                                })
                              }
                              title="Generate a shorter, tighter answer"
                            >
                              <AlignLeft size={14} strokeWidth={ICON_STROKE} />
                              <span className="font-body-strong">Shorter</span>
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="border-line-subtle bg-transparent text-ink-secondary hover:border-line hover:bg-bg-elevated hover:text-ink-primary"
                              onClick={() =>
                                onAnswerText(activeQuestionText, {
                                  regenerate: true,
                                  action: "regenerate",
                                  previousAnswer: answer,
                                  sourceSessionId: sessionId,
                                  focusRole: activeFocusRole,
                                  focusSource: activeFocusSource,
                                })
                              }
                              title="Regenerate answer"
                            >
                              <RefreshCw size={14} strokeWidth={ICON_STROKE} />
                              <span className="font-body-strong">Regenerate</span>
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="border-line-subtle bg-transparent text-ink-secondary hover:border-line hover:bg-bg-elevated hover:text-ink-primary"
                              onClick={async () => {
                                try {
                                  const current = await window.keet.career.get();
                                  const proposed = proposeCareerMemorySuggestion(
                                    current as CareerProfileUnion,
                                    {
                                      category: "achievement",
                                      title: activeQuestionText.slice(0, 120),
                                      content: answer.slice(0, 1200),
                                      sourceType: "conversation",
                                      sourceLabel: `Session answer (${new Date().toLocaleDateString()})`,
                                    },
                                  );
                                  if (proposed.suggestion) {
                                    await window.keet.career.save(proposed.profile);
                                    feedback.toast("Proposed for Career Memory review (not auto-saved)", {
                                      tone: "info",
                                    });
                                  } else {
                                    feedback.toast("Already queued or contains restricted tokens", {
                                      tone: "warning",
                                    });
                                  }
                                } catch {
                                  feedback.toast("Could not propose career insight", { tone: "error" });
                                }
                              }}
                              title="Queue insight for explicit approval in Career Memory (never auto-saved)"
                            >
                              <Zap size={14} strokeWidth={ICON_STROKE} />
                              <span className="font-body-strong">Propose career insight</span>
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : answerCancelled ? (
                  <Notice
                    tone="info"
                    compact
                    message="Answer generation stopped. Ask another question or retry below."
                    action={
                      activeQuestionText ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            onAnswerText(activeQuestionText, {
                              focusRole: activeFocusRole,
                              focusSource: activeFocusSource,
                              action: "answer",
                            })
                          }
                        >
                          Retry
                        </Button>
                      ) : undefined
                    }
                  />
                ) : error ? (
                  <Notice
                    tone="error"
                    compact
                    message={error}
                    action={
                      <div className="flex items-center gap-1.5">
                        {activeQuestionText && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              onAnswerText(activeQuestionText, {
                                focusRole: activeFocusRole,
                                focusSource: activeFocusSource,
                                action: "answer",
                              })
                            }
                          >
                            Retry
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenSettings("ai")}
                        >
                          AI settings
                        </Button>
                      </div>
                    }
                  />
                ) : null}

                {/* Previous Answers */}
                {previousAnswers.length > 0 && (
                  <div className="mt-8 border-t border-line-subtle pt-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="font-caption1 font-medium text-ink-muted">
                        Previous answers ({previousAnswers.length})
                      </h3>
                    </div>
                    <div className="space-y-2.5">
                      {previousAnswers.map((item) => (
                        <PreviousAnswerItem
                          key={item.id}
                          entry={item}
                          disabled={answering}
                          onCopy={() => void copyText(item.text, "Previous answer copied")}
                          onRegenerate={
                            item.question
                              ? () =>
                                  onAnswerText(item.question, {
                                    regenerate: true,
                                    action: "regenerate",
                                    previousAnswer: item.text,
                                    sourceSessionId: item.sessionId ?? sessionId,
                                    focusRole: item.focusRole,
                                    focusSource: item.focusSource,
                                  })
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Calm minimal empty state — no hardcoded example questions or repeated status pills */
              <div className="mx-auto flex h-full w-full max-w-[420px] flex-col justify-center pb-8">
                <EmptyState
                  icon={<EaveMark size={20} />}
                  title="Start listening or ask a question."
                  description="Answers appear here as your session unfolds."
                >
                  {!aiConfigured ? (
                    <Notice
                      tone="warning"
                      compact
                      className="mt-5"
                      message={aiReason || "Connect an AI provider to generate responses."}
                      action={
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenSettings("ai")}
                        >
                          Configure AI
                        </Button>
                      }
                    />
                  ) : aiConnectionFailed ? (
                    <Notice
                      tone="error"
                      compact
                      className="mt-5"
                      message="Last AI connection check failed. Review your provider settings before starting."
                      action={
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenSettings("ai")}
                        >
                          AI settings
                        </Button>
                      }
                    />
                  ) : error ? (
                  <Notice
                    tone="error"
                    compact
                    message={error}
                    action={
                      <div className="flex items-center gap-1.5">
                        {activeQuestionText && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              onAnswerText(activeQuestionText, {
                                focusRole: activeFocusRole,
                                focusSource: activeFocusSource,
                                action: "answer",
                              })
                            }
                          >
                            Retry
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenSettings("ai")}
                        >
                          AI settings
                        </Button>
                      </div>
                    }
                  />
                ) : null}

                  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-caption1 text-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <Kbd ariaLabel={`${modKey} key`}>{modKey}</Kbd>
                      <Kbd ariaLabel="Enter key">Enter</Kbd>
                      <span className="ml-0.5">answer latest</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Kbd ariaLabel={`${modKey} key`}>{modKey}</Kbd>
                      <Kbd ariaLabel="Backslash key">\</Kbd>
                      <span className="ml-0.5">overlay</span>
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setQuickInterviewPickerOpen(true)}
                    >
                      Practice interview
                    </Button>
                  </div>
                </EmptyState>
              </div>
            )}
          </div>

          {/* Mobile/compact persistent manual composer when viewing Answer tab < 720px */}
          <div className="shrink-0 border-t border-line-subtle px-4 py-2.5 min-[720px]:hidden">
            <div className="flex items-center gap-2 rounded-lg border border-line bg-bg-surface py-1 pl-3 pr-2 transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft">
              <label htmlFor="prompt-input-compact" className="visually-hidden">
                Ask Eave a question
              </label>
              <input
                id="prompt-input-compact"
                name="prompt-compact"
                type="text"
                autoComplete="off"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submitManual();
                  }
                }}
                disabled={answering}
                placeholder="Ask a question…"
                className="h-7 min-w-0 flex-1 bg-transparent font-body text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
              />
              <IconButton
                size="xs"
                variant="primary"
                rounded="full"
                disabled={!manualInput.trim() || answering}
                onClick={submitManual}
                aria-label="Send question"
                title="Send question (Enter)"
                className="h-7 w-7"
              >
                {answering ? <Spinner size={13} /> : <ArrowUp size={15} strokeWidth={1.9} />}
              </IconButton>
            </div>
          </div>
            </>
          )}
        </section>
      </div>

      {confirmClearOpen && (
        <Dialog
          open={confirmClearOpen}
          onClose={() => setConfirmClearOpen(false)}
          title="Clear conversation?"
          description="This removes the current transcript and suggested answers from this session. Your settings and profile context remain untouched."
          footer={
            <>
              <Button
                data-dialog-safe="true"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmClearOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setConfirmClearOpen(false);
                  onClear();
                }}
              >
                Clear conversation
              </Button>
            </>
          }
        />
      )}

      {commandPaletteOpen && (
        <CommandPalette
          items={commandPaletteItems}
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          onAction={(item) => item.action()}
          placeholder="Search commands…"
        />
      )}

      <QuickInterviewPickerDialog
        open={quickInterviewPickerOpen}
        onClose={() => setQuickInterviewPickerOpen(false)}
        onOpenInterviewPrep={() => {
          if (onOpenInterviewPrep) onOpenInterviewPrep();
          else onOpenCareer();
        }}
      />
    </div>
  );
}

const PreviousAnswerItem = memo(function PreviousAnswerItem({
  entry,
  disabled,
  onCopy,
  onRegenerate,
}: {
  entry: AnswerEntry;
  disabled: boolean;
  onCopy: () => void;
  onRegenerate?: () => void;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const firstLine = (
    entry.text
      .split(/\r?\n/)
      .find((l) => l.trim() && !l.trim().startsWith("```")) ?? ""
  )
    .replace(/^#+\s*/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");

  return (
    <div
      className="rounded-lg border border-line-subtle bg-bg-surface/65 transition-colors hover:border-line"
      style={{ contentVisibility: "auto", containIntrinsicSize: "120px" }}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className={`flex w-full items-start justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left ${FOCUS_RING}`}
      >
        <div className="min-w-0 flex-1">
          {entry.question && (
            <div className="truncate font-caption1 font-medium text-ink-secondary">
              {entry.question}
            </div>
          )}
          {!expanded && (
            <div className="mt-0.5 truncate font-body text-ink-secondary">{firstLine}</div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5 font-caption2 tabular-nums text-ink-muted">
          <span>{formatTime(entry.createdAt)}</span>
          <ChevronDown
            size={14}
            strokeWidth={ICON_STROKE}
            aria-hidden="true"
            className={`transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
          />
        </div>
      </button>

      {expanded && (
        <div className="border-t border-line-subtle px-3.5 pb-3 pt-2.5">
          <AnswerMarkdown content={entry.text} compact className="font-body-strong" />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="font-caption2 tabular-nums text-ink-muted">
              {entry.providerLabel}
              {entry.durationMs ? ` · ${(entry.durationMs / 1000).toFixed(1)} s` : ""}
              {entry.shorter ? " · Shorter" : ""}
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="xs" onClick={onCopy}>
                <Copy size={12} strokeWidth={ICON_STROKE} />
                <span>Copy</span>
              </Button>
              {onRegenerate && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={disabled}
                  onClick={onRegenerate}
                >
                  <RefreshCw size={12} strokeWidth={ICON_STROKE} />
                  <span>Regenerate</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

function formatTime(ts: number): string {
  return TIME_FMT.format(ts);
}

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

function findHighlightedQuestionIndex(
  transcript: { speaker: string; source?: InputSource; text: string }[],
  focusQuestion: string,
  lastCandidateIndex: number,
): number {
  if (focusQuestion) {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (
        (transcript[i].speaker === "them" || transcript[i].source === "manual") &&
        transcript[i].text === focusQuestion
      ) {
        return i;
      }
    }
  }
  return lastCandidateIndex;
}
