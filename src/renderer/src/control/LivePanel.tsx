import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isCareerProfile, proposeCareerMemorySuggestion } from "@shared/career";
import type { FeedbackActionKind } from "@shared/feedback";
import type { InputSource } from "@shared/types";
import type { AnswerOptions } from "../lib/pipeline";
import { useStore, type AnswerEntry } from "../store";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { looksLikeQuestion } from "../lib/questions";
import { formatProviderLabel } from "../lib/readiness";
import { getReadinessStyle, getSessionStateLabel, getSessionStateStyle } from "../lib/sessionStyle";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { EaveMark } from "../components/EaveBrand";
import {
  AlignLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Copy,
  ICON_STROKE,
  Loader2,
  Mic,
  RefreshCw,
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

const EXAMPLE_QUESTIONS = [
  "Help me introduce myself in a job interview",
  "Explain how REST APIs work in simple terms",
  "How should I respond to a client who says our price is too high?",
];

interface Props {
  readiness: { ready: boolean; reason: string };
  focusQuestion: string;
  onOpenSettings: (section?: SettingsSection) => void;
  onBannerAction: (kind: FeedbackActionKind) => void;
  onAnswerNow: () => void;
  onAnswerText: (text: string, opts?: AnswerOptions) => void;
  onShorterAnswer: (text: string, opts?: AnswerOptions) => void;
  onAskManual: (question: string) => void;
  onClear: () => void;
}

/**
 * Unified compound status indicator for the Live workspace.
 * Consolidates session state, transcription state, rolling summary status,
 * and audio channel status into a single accessible component with proper priority hierarchy.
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
  micLevel,
  systemLevel,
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
  micLevel: number;
  systemLevel: number;
}): JSX.Element | null {
  // Priority 1: Rolling summary updating (most immediate)
  if (sessionState === "active" && rollingSummaryStatus === "updating") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-caption2 font-medium bg-bg-subtle text-ink-muted"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden="true" />
        <span>Maintaining context…</span>
      </span>
    );
  }

  // Priority 2: Rolling summary unavailable with content
  if (sessionState === "active" && rollingSummaryStatus === "unavailable" && rollingSummary) {
    return (
      <button
        type="button"
        onClick={onSummaryToggle}
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-caption2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] bg-state-warning/15 text-state-warning hover:bg-state-warning/25"
        aria-expanded={summaryOpen}
        aria-controls="rolling-summary-panel"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-state-warning" aria-hidden="true" />
        <span>Summary unavailable</span>
      </button>
    );
  }

  // Priority 3: Rolling summary updated (show as button to open)
  if (sessionState === "active" && rollingSummaryStatus === "updated") {
    return (
      <button
        type="button"
        onClick={onSummaryToggle}
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-caption2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] bg-accent-tint text-accent-text hover:bg-accent-soft"
        aria-expanded={summaryOpen}
        aria-controls="rolling-summary-panel"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-accent-text" aria-hidden="true" />
        <span>Context summarized</span>
      </button>
    );
  }

  // Priority 4: Rolling summary unavailable (no content)
  if (sessionState === "active" && rollingSummaryStatus === "unavailable" && !rollingSummary) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-caption2 font-medium bg-state-warning/15 text-state-warning"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-state-warning" aria-hidden="true" />
        <span>Summary unavailable</span>
      </span>
    );
  }

  // Priority 5: Active listening/transcribing
  if (listening) {
    const isTranscribing = transcribing;
    const speakingMic = micEnabled && micLevel > 0.014;
    const speakingSys = systemEnabled && systemLevel > 0.014;
    return (
      <span
        className={`inline-flex flex-col items-start gap-0.5 rounded-full px-2 py-0.5 font-caption2 font-medium ${
          isTranscribing
            ? "bg-accent-tint text-accent-text"
            : "bg-state-success-soft text-state-success"
        }`}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isTranscribing ? "bg-accent-text animate-pulse-soft" : "bg-state-success"
            }`}
            aria-hidden="true"
          />
          <span>{isTranscribing ? "Transcribing…" : "Listening"}</span>
        </span>
        {(micEnabled || systemEnabled) && (
          <span className="inline-flex items-center gap-1.5 font-caption1 text-inherit/80">
            {systemEnabled && (
              <span className="inline-flex items-center gap-1">
                <span
                  className={`h-1.5 w-1.5 rounded-full transition-colors duration-100 flex-shrink-0 ${
                    speakingSys ? "bg-state-success animate-pulse-soft" : "bg-inherit/45"
                  }`}
                  aria-hidden="true"
                />
                <span className="font-body-strong">{speakingSys ? "Them speaking" : "Them"}</span>
              </span>
            )}
            {micEnabled && (
              <span className="inline-flex items-center gap-1">
                <Mic
                  size={11}
                  strokeWidth={1.8}
                  className={`shrink-0 transition-colors duration-100 ${
                    speakingMic ? "text-state-success animate-pulse-soft" : "text-inherit/60"
                  }`}
                  aria-hidden="true"
                />
                <span className="font-body-strong">{speakingMic ? "You speaking" : "You"}</span>
              </span>
            )}
          </span>
        )}
      </span>
    );
  }

  // Priority 6: Session active but not listening
  if (sessionState === "active") {
    const speakingMic = micEnabled && micLevel > 0.014;
    const speakingSys = systemEnabled && systemLevel > 0.014;
    return (
      <span
        className="inline-flex flex-col items-start gap-0.5 rounded-full px-2 py-0.5 font-caption2 font-medium bg-accent-tint text-accent-text"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-accent-text" aria-hidden="true" />
          <span>Active</span>
        </span>
        {(micEnabled || systemEnabled) && (
          <span className="inline-flex items-center gap-1.5 font-caption1 text-inherit/80">
            {systemEnabled && (
              <span className="inline-flex items-center gap-1">
                <span
                  className={`h-1.5 w-1.5 rounded-full transition-colors duration-100 flex-shrink-0 ${
                    speakingSys ? "bg-state-success animate-pulse-soft" : "bg-inherit/45"
                  }`}
                  aria-hidden="true"
                />
                <span className="font-body-strong">{speakingSys ? "Them speaking" : "Them"}</span>
              </span>
            )}
            {micEnabled && (
              <span className="inline-flex items-center gap-1">
                <Mic
                  size={11}
                  strokeWidth={1.8}
                  className={`shrink-0 transition-colors duration-100 ${
                    speakingMic ? "text-state-success animate-pulse-soft" : "text-inherit/60"
                  }`}
                  aria-hidden="true"
                />
                <span className="font-body-strong">{speakingMic ? "You speaking" : "You"}</span>
              </span>
            )}
          </span>
        )}
      </span>
    );
  }

  // Priority 7: Starting/stopping states
  if (sessionState === "starting" || sessionState === "stopping") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-caption2 font-medium bg-bg-subtle text-ink-secondary"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-ink-muted animate-pulse-soft" aria-hidden="true" />
        <span>{sessionState === "starting" ? "Starting…" : "Ending…"}</span>
      </span>
    );
  }

  // Priority 8: Ended state
  if (sessionState === "ended") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-caption2 font-medium bg-bg-subtle text-ink-muted"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
        <span>Ended</span>
      </span>
    );
  }

  // Priority 9: Idle (no status shown)
  return null;
}

export function LivePanel({
  readiness,
  focusQuestion,
  onOpenSettings,
  onBannerAction,
  onAnswerNow,
  onAnswerText,
  onShorterAnswer,
  onAskManual,
  onClear,
}: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const sessionId = useStore((s) => s.sessionId);
  const sessionState = useStore((s) => s.sessionState);
  const rollingSummary = useStore((s) => s.rollingSummary);
  const rollingSummaryStatus = useStore((s) => s.rollingSummaryStatus);
  const listening = useStore((s) => s.listening);
  const transcribing = useStore((s) => s.transcribing);
  const micLevel = useStore((s) => s.micLevel);
  const systemLevel = useStore((s) => s.systemLevel);
  const transcript = useStore((s) => s.transcript);
  const answer = useStore((s) => s.answer);
  const answering = useStore((s) => s.answering);
  const activeQuestion = useStore((s) => s.activeQuestion);
  const activeFocusRole = useStore((s) => s.activeFocusRole);
  const activeFocusSource = useStore((s) => s.activeFocusSource);
  const activeProviderLabel = useStore((s) => s.activeProviderLabel);
  const error = useStore((s) => s.error);
  const previousAnswers = useStore((s) => s.previousAnswers);

  const micEnabled = settings?.capture?.micEnabled ?? false;
  const systemEnabled = settings?.capture?.systemEnabled ?? false;

  const [manualInput, setManualInput] = useState("");
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [summaryOpenSessionId, setSummaryOpenSessionId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const summaryOpen = Boolean(
    rollingSummary && sessionState === "active" && summaryOpenSessionId === sessionId,
  );

  // Derived values used in command palette
  const hasContent = transcript.length > 0 || Boolean(answer) || previousAnswers.length > 0;
  const lastThemIndex = findLastQuestionCandidateIndex(transcript);
  const effectiveFocus = activeQuestion || focusQuestion;
  const activeQuestionText =
    effectiveFocus || (lastThemIndex >= 0 ? transcript[lastThemIndex].text : "");
  const hasOtherSpeakerTurn = lastThemIndex >= 0;

  // Stable callbacks for command palette actions
  const copyText = useCallback(async (text: string, label = "Answer copied", dedupeKey = "clipboard:copy"): Promise<void> => {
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
  }, []);

  const copyTranscript = useCallback(async (): Promise<void> => {
    if (transcript.length === 0) return;
    const text = transcript
      .map((t) => `[${formatTime(t.ts)}] ${t.speaker === "them" ? "Them" : "You"}: ${t.text}`)
      .join("\n");
    await copyText(text, "Transcript copied", "clipboard:transcript");
  }, [transcript, copyText]);

  // Command palette items
  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => [
    {
      id: "answer-now",
      label: "Answer now",
      description: "Generate answer for latest remark",
      keywords: ["answer", "generate", "reply"],
      section: "Session",
      action: () => { if (hasOtherSpeakerTurn && !answering && !answer && onAnswerNow) onAnswerNow(); },
      disabled: !(hasOtherSpeakerTurn && !answering && !answer),
    },
    {
      id: "clear-session",
      label: "Clear conversation",
      description: "Start a new session",
      keywords: ["clear", "reset", "new", "session"],
      section: "Session",
      action: () => { if (hasContent) setConfirmClearOpen(true); else onClear(); },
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
      description: "Open capture settings",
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
          if (!isCareerProfile(current)) {
            feedback.toast("Career Memory suggestions are only available for legacy Career Profile (v1).", { tone: "warning" });
            return;
          }
          const proposed = proposeCareerMemorySuggestion(current, {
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
      label: "Open Career Workspace",
      description: "Open Career Intelligence workspace",
      keywords: ["career", "workspace", "profile", "resume", "jobs"],
      section: "Career",
      action: () => window.keet.app.showControl(),
    },
  ], [hasOtherSpeakerTurn, answering, answer, hasContent, sessionState, transcript.length, activeQuestionText, onAnswerNow, onClear, onOpenSettings, copyTranscript]);

  const feedRef = useRef<HTMLDivElement>(null);
  const feedStickRef = useRef(true);
  const answerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const prevAnsweringRef = useRef(false);

  // Track whether the user is near the bottom of the transcript so new speech never yanks their scroll position.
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
    if (!el || transcript.length === 0) return;
    if (feedStickRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      setShowJumpToLatest(true);
    }
  }, [transcript]);

  // When a brand-new answer begins, bring the reading pane cleanly back to the top so the lead sentence is visible.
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
    const onKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.toLowerCase().includes("mac");
      const modKey = isMac ? e.metaKey : e.ctrlKey;

      // ⌘Enter / Ctrl+Enter: Answer now (generate answer for latest remark)
      if (modKey && e.key === "Enter") {
        e.preventDefault();
        if (hasOtherSpeakerTurn && !answering && !answer && onAnswerNow) {
          onAnswerNow();
        }
      }

      // ⌘K / Ctrl+K: Open command palette (global)
      if (modKey && e.key === "k") {
        e.preventDefault();
        // Dispatch custom event for global command palette
        window.dispatchEvent(new CustomEvent("eave:command-palette"));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [answering, answer, hasOtherSpeakerTurn, onAnswerNow]);

  // Command palette event listener
  useEffect(() => {
    const onCommandPalette = () => setCommandPaletteOpen(true);
    window.addEventListener("eave:command-palette", onCommandPalette as EventListener);
    return () => window.removeEventListener("eave:command-palette", onCommandPalette as EventListener);
  }, []);

  const submitManual = (): void => {
    const q = manualInput.trim();
    if (!q || answering) return;
    setManualInput("");
    onAskManual(q);
  };

  const handleExampleClick = (question: string): void => {
    if (answering) return;
    if (readiness.ready) {
      onAskManual(question);
    } else {
      setManualInput(question);
      composerRef.current?.focus();
    }
  };

  const activeQuestionIndex = findHighlightedQuestionIndex(
    transcript,
    effectiveFocus,
    lastThemIndex,
  );

  const isMac = navigator.platform.toLowerCase().includes("mac");
  const modKey = isMac ? "⌘" : "Ctrl";

  const providerName =
    activeProviderLabel || (settings ? formatProviderLabel(settings) : "");

  // answerMeta for display in right pane header
  const answerMeta = answering
    ? "Writing…"
    : answer && providerName
      ? providerName
      : "";

  // Determine AI generation state
  const aiGenerationState = answering
    ? (answer ? "streaming" : "thinking")
    : (answer ? "done" : (error ? "failed" : "idle"));

  return (
    <div className="flex h-full flex-col bg-bg-app">
      {/* Unified deduplicated persistent banner stack */}
      <BannerStack onAction={onBannerAction} />

      {/* Asymmetric two-pane workspace: quiet 4.4fr Conversation | prominent 7.6fr Suggested answer */}
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(290px,4.4fr)_minmax(0,7.6fr)]">
        {/* Left Pane: Quiet Conversation Transcript + Pill Composer */}
        <section
          aria-label="Conversation"
          className="relative flex min-h-0 flex-col border-b border-line-subtle bg-bg-app md:border-b-0 md:border-r"
        >
          <div className="flex shrink-0 items-center justify-between px-4 pb-1.5 pt-3.5">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-caption1 text-ink-muted shrink-0">Conversation</h2>

              {/* Unified compound status indicator - fixed width to prevent layout shift */}
              <div className="min-w-[200px] flex-shrink-0" aria-live="polite" aria-atomic="true">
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
                  micLevel={micLevel}
                  systemLevel={systemLevel}
                />
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Tooltip label="Copy transcript">
                <IconButton
                  size="xs"
                  variant="ghost"
                  disabled={transcript.length === 0}
                  onClick={() => void copyTranscript()}
                  aria-label="Copy transcript"
                >
                  <Copy size={14} strokeWidth={ICON_STROKE} />
                </IconButton>
              </Tooltip>
              <Tooltip label="New session (clear conversation)">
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
            </div>
          </div>

          {summaryOpen && rollingSummary && sessionState === "active" && (
            <div className="mx-4 mb-2 rounded-lg border border-line-subtle bg-bg-surface px-3 py-2.5 font-caption2 text-ink-secondary">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink-primary">
                  Session summary · {rollingSummary.coveredTurnCount} earlier turns
                </span>
                <span className="font-caption2 text-ink-muted">Temporary · Cleared on reset</span>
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
            {transcript.length === 0 ? (
              <div className="space-y-3 pt-0.5">
                <p className="font-body leading-relaxed text-ink-secondary">
                  Speech from your call will appear here.
                </p>
              </div>
            ) : (
              <VirtualList
                items={transcript}
                itemKey={(entry) => entry.id}
                estimatedItemHeight={120}
                role="feed"
                ariaLabel="Conversation transcript"
                renderItem={(entry, idx) => {
                  const isThem = entry.speaker === "them";
                  const isManual = entry.source === "manual";
                  const canAnswerTurn = isThem || isManual;
                  const isActiveQuestion = idx === activeQuestionIndex;
                  const isPastQuestion =
                    canAnswerTurn && !isActiveQuestion && looksLikeQuestion(entry.text);

                  return (
                    <article key={entry.id} className="transcript-item group mb-3.5">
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
                              className={`ml-auto rounded px-1.5 py-0.5 font-caption2 font-medium text-accent-text/70 transition-colors hover:text-accent-text hover:bg-accent-tint/50 disabled:opacity-30 ${FOCUS_RING}`}
                            >
                              Answer
                            </button>
                          </Tooltip>
                        )}
                      </div>

                      {isActiveQuestion ? (
                        <div className="mt-1.5 rounded-lg bg-accent-tint px-3 py-2.5">
                          <div className="mb-0.5 font-caption2 font-medium text-accent-text">
                            Question
                          </div>
                          <p className="break-words font-body leading-[1.55] text-ink-primary">
                            {entry.text}
                          </p>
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
                }}
              />
            )}
          </div>

          {/* Non-intrusive jump-to-latest pill if new speech arrived while user scrolled up */}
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

          {/* Sleek pill composer - refined with design tokens */}
          <div className="shrink-0 px-4 pb-4 pt-2.5">
            <div className="flex items-center gap-2 rounded-lg border border-line bg-bg-surface py-1 pl-3.5 pr-3 transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft">
              <label htmlFor="prompt-input" className="visually-hidden">
                Ask Eave anything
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
                disabled={answering}
                placeholder="Ask Eave anything"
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
        </section>

        {/* Right Pane: Suggested Answer Workspace (Primary Focal Center) */}
        <section aria-label="Suggested answer" className="flex min-h-0 flex-col bg-bg-app">
          <div className="flex shrink-0 items-center justify-between gap-3 px-7 pb-2 pt-3.5">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-caption1 text-ink-muted shrink-0">Suggested answer</h2>
              {previousAnswers.length > 0 && (answer || answering) && (
                <span className="rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text shrink-0">
                  Latest
                </span>
              )}

              {/* AI Generation State Indicator - refined with design tokens, fixed width to prevent layout shift */}
              <div className="min-w-[180px] flex-shrink-0" aria-live="polite" aria-atomic="true">
                {(() => {
                  if (aiGenerationState === "thinking") {
                    return (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text" aria-live="polite">
                        <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                        <span>Thinking…</span>
                      </span>
                    );
                  }
                  if (aiGenerationState === "streaming") {
                    return (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-medium text-accent-text" aria-live="polite">
                        <span className="h-1.5 w-1.5 rounded-full bg-accent-text animate-pulse-soft" aria-hidden="true" />
                        <span>Generating…</span>
                      </span>
                    );
                  }
                  if (aiGenerationState === "failed") {
                    return (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-state-error/15 px-2 py-0.5 font-caption2 font-medium text-state-error" aria-live="assertive">
                        <span className="h-1.5 w-1.5 rounded-full bg-state-error" aria-hidden="true" />
                        <span>Failed</span>
                      </span>
                    );
                  }
                  if (aiGenerationState === "done") {
                    return null;
                  }
                  return (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-bg-subtle px-2 py-0.5 font-caption2 font-medium text-ink-muted" aria-live="polite">
                      <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
                      <span>Ready</span>
                    </span>
                  );
                })()}
              </div>
            </div>

            <div className="flex items-center gap-2.5" aria-live="polite">
              {answerMeta && (
                <span className="font-caption1 tabular-nums text-ink-muted">{answerMeta}</span>
              )}
              {hasOtherSpeakerTurn && !answering && !answer && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onAnswerNow}
                  title={`Generate answer for latest remark (${modKey}+Enter)`}
                >
                  <Zap size={13} strokeWidth={ICON_STROKE} />
                  <span className="font-body-strong">Answer now</span>
                </Button>
              )}
            </div>
          </div>

          {/* Scrollable Answer Column */}
          <div ref={answerRef} className="scroll-panel min-h-0 flex-1 overflow-y-auto px-7 pb-8 pt-2">
            {answer || answering || previousAnswers.length > 0 ? (
              <div className="max-w-[65ch] pt-0.5">
                {/* Latest Suggested Answer (Primary Prominence) */}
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

                    {/* Accessible post-answer actions - refined */}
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
                                  if (!isCareerProfile(current)) {
                                    feedback.toast("Career Memory suggestions are only available for legacy Career Profile (v1).", { tone: "warning" });
                                    return;
                                  }
                                  const proposed = proposeCareerMemorySuggestion(current, {
                                    category: "achievement",
                                    title: activeQuestionText.slice(0, 120),
                                    content: answer.slice(0, 1200),
                                    sourceType: "conversation",
                                    sourceLabel: `Session answer (${new Date().toLocaleDateString()})`,
                                  });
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
                ) : null}

                {/* Previous Answers (Visually Subordinate & Quietly Separated) - refined */}
                {previousAnswers.length > 0 && (
                  <div className="mt-8 border-t border-line-subtle pt-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="font-caption1 text-ink-muted">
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
              /* Calm centered Empty State — no large empty answer box */
              <div className="mx-auto flex h-full w-full max-w-[436px] flex-col justify-center pb-8">
                <EmptyState
                  icon={<EaveMark size={20} />}
                  title={sessionState === "active" ? (listening ? "Live session in progress" : "Session active") : "Ask, or start listening"}
                  description={sessionState === "active"
                    ? (listening
                        ? "Transcript and answers will appear here as the conversation unfolds."
                        : "Start listening or ask a question to begin.")
                    : "Answers appear here as the conversation unfolds."}
                >
                  {/* Status indicators when no answer yet */}
                  <div className="mt-4 space-y-3">
                    {/* Session state indicator */}
                    {(() => {
                      const style = getSessionStateStyle(sessionState, listening);
                      return (
                        <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-caption1 font-medium ${style.bg} ${style.text}`}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${style.dotBg} ${style.dotAnimation ?? ""}`}
                            aria-hidden="true"
                          />
                          <span>{getSessionStateLabel(sessionState, listening)}</span>
                        </div>
                      );
                    })()}

                    {/* AI readiness indicator */}
                    {(() => {
                      const style = getReadinessStyle(readiness.ready);
                      return (
                        <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-caption1 font-medium ${style.bg} ${style.text}`}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${style.dotBg}`}
                            aria-hidden="true"
                          />
                          <span>{readiness.ready ? "AI provider connected" : readiness.reason}</span>
                        </div>
                      );
                    })()}

                    {/* Audio sources indicator */}
                    <div className="inline-flex items-center gap-2 rounded-full bg-bg-subtle px-3 py-1.5 font-caption1 font-medium text-ink-secondary">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          settings?.capture.micEnabled ? "bg-state-success" : "bg-ink-muted"
                        }`}
                        aria-hidden="true"
                      />
                      <span>Mic: {settings?.capture.micEnabled ? "Enabled" : "Disabled"}</span>
                      <span className="w-px h-4 bg-line mx-1" aria-hidden="true" />
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          settings?.capture.systemEnabled ? "bg-state-success" : "bg-ink-muted"
                        }`}
                        aria-hidden="true"
                      />
                      <span>Call: {settings?.capture.systemEnabled ? "Enabled" : "Disabled"}</span>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2">
                    {EXAMPLE_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => handleExampleClick(q)}
                        className={`group flex w-full items-center justify-between gap-3 rounded-[10px] border border-line bg-bg-surface px-3.5 py-2.5 text-left font-body-strong text-ink-primary transition-colors hover:border-line-strong hover:bg-bg-elevated ${FOCUS_RING}`}
                      >
                        <span className="min-w-0 flex-1 leading-snug">{q}</span>
                        <ArrowRight
                          size={15}
                          strokeWidth={ICON_STROKE}
                          aria-hidden="true"
                          className="shrink-0 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink-primary"
                        />
                      </button>
                    ))}
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-caption1 text-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <Kbd ariaLabel={`${modKey} key`}>{modKey}</Kbd>
                      <Kbd ariaLabel="Enter key">Enter</Kbd>
                      <span className="ml-0.5">answer now</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Kbd ariaLabel={`${modKey} key`}>{modKey}</Kbd>
                      <Kbd ariaLabel="Backslash key">\\</Kbd>
                      <span className="ml-0.5">overlay</span>
                    </span>
                  </div>

                  {!readiness.ready && (
                    <Notice
                      tone="warning"
                      compact
                      className="mt-5"
                      message="Connect an AI provider to generate responses."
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
                  )}
                </EmptyState>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Accessible confirmation dialog before wiping conversation history */}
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

      {/* Command Palette */}
      <CommandPalette
        items={commandPaletteItems}
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onAction={(item) => item.action()}
        placeholder="Search commands…"
      />
    </div>
  );
}

/**
 * Quieter, expandable history item that keeps earlier answers accessible without
 * competing visually with the latest suggested answer.
 */
function PreviousAnswerItem({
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
    <div className="rounded-lg border border-line-subtle bg-bg-surface/65 transition-colors hover:border-line" style={{ contentVisibility: "auto", containIntrinsicSize: "120px" }}>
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
}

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

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

function formatTime(ts: number): string {
  return TIME_FMT.format(ts);
}
