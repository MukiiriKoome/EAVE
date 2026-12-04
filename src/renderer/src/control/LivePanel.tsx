import { useEffect, useRef, useState } from "react";
import type { FeedbackActionKind } from "@shared/feedback";
import type { InputSource } from "@shared/types";
import type { AnswerOptions } from "../lib/pipeline";
import { useStore, type AnswerEntry } from "../store";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { looksLikeQuestion } from "../lib/questions";
import { formatProviderLabel } from "../lib/readiness";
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
  MicOff,
  RefreshCw,
  Trash2,
  Zap,
} from "../components/icons";
import {
  BannerStack,
  Button,
  Dialog,
  EmptyState,
  FOCUS_RING,
  IconButton,
  Kbd,
  Notice,
  Skeleton,
  Spinner,
  StatusIndicator,
  Tooltip,
} from "../components/ui";
import type { SettingsSection } from "./SettingsPanel";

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

/** Leaf component so live audio level ticks never re-render the transcript or answer body. */
function LiveChannelIndicators({
  micEnabled,
  systemEnabled,
}: {
  micEnabled: boolean;
  systemEnabled: boolean;
}): JSX.Element {
  const micLevel = useStore((s) => s.micLevel);
  const systemLevel = useStore((s) => s.systemLevel);
  const speakingMic = micEnabled && micLevel > 0.014;
  const speakingSys = systemEnabled && systemLevel > 0.014;
  return (
    <span className="inline-flex items-center gap-2 text-[11.5px] text-ink-muted" aria-live="polite" aria-atomic="true">
      {systemEnabled && (
        <span className="inline-flex items-center gap-1.5" title="System / call audio">
          <span
            className={`h-2 w-2 rounded-full transition-colors duration-100 flex-shrink-0 ${
              speakingSys ? "bg-state-success animate-pulse-soft" : "bg-ink-muted/45"
            }`}
            aria-hidden="true"
          />
          <span className="text-[12px] font-medium">{speakingSys ? "Them speaking" : "Them"}</span>
        </span>
      )}
      {micEnabled && (
        <span className="inline-flex items-center gap-1.5" title="Microphone">
          <Mic size={13} strokeWidth={1.8} className={`shrink-0 transition-colors duration-100 ${
            speakingMic ? "text-state-success animate-pulse-soft" : "text-ink-muted"
          }`} aria-hidden="true" />
          <span className="text-[12px] font-medium">{speakingMic ? "You speaking" : "You"}</span>
        </span>
      )}
      {!micEnabled && !systemEnabled && (
        <span className="inline-flex items-center gap-1.5 text-ink-muted">
          <MicOff size={13} strokeWidth={1.8} aria-hidden="true" />
          <span className="text-[12px]">No audio sources</span>
        </span>
      )}
    </span>
  );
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
  const transcript = useStore((s) => s.transcript);
  const answer = useStore((s) => s.answer);
  const answering = useStore((s) => s.answering);
  const activeQuestion = useStore((s) => s.activeQuestion);
  const activeFocusRole = useStore((s) => s.activeFocusRole);
  const activeFocusSource = useStore((s) => s.activeFocusSource);
  const activeProviderLabel = useStore((s) => s.activeProviderLabel);
  const error = useStore((s) => s.error);
  const previousAnswers = useStore((s) => s.previousAnswers);

  const [manualInput, setManualInput] = useState("");
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [summaryOpenSessionId, setSummaryOpenSessionId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const summaryOpen = Boolean(
    rollingSummary && sessionState === "active" && summaryOpenSessionId === sessionId,
  );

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

  const copyText = async (text: string, label = "Answer copied", dedupeKey = "clipboard:copy"): Promise<void> => {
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
  };

  const copyTranscript = async (): Promise<void> => {
    if (transcript.length === 0) return;
    const text = transcript
      .map((t) => `[${formatTime(t.ts)}] ${t.speaker === "them" ? "Them" : "You"}: ${t.text}`)
      .join("\n");
    await copyText(text, "Transcript copied", "clipboard:transcript");
  };

  const hasContent = transcript.length > 0 || Boolean(answer) || previousAnswers.length > 0;
  const lastThemIndex = findLastQuestionCandidateIndex(transcript);
  const effectiveFocus = activeQuestion || focusQuestion;
  const activeQuestionIndex = findHighlightedQuestionIndex(
    transcript,
    effectiveFocus,
    lastThemIndex,
  );
  const activeQuestionText =
    effectiveFocus || (lastThemIndex >= 0 ? transcript[lastThemIndex].text : "");
  const hasOtherSpeakerTurn = lastThemIndex >= 0;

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

  // Determine session state label
  const getSessionStateLabel = (): string => {
    if (sessionState === "active") return listening ? "Live session" : "Session active";
    if (sessionState === "ended") return "Session ended";
    return "No session";
  };

  // Determine transcription state label
  const getTranscriptionStateLabel = (): {label: string; tone: "success" | "accent" | "warning"} => {
    if (listening && transcribing) return { label: "Transcribing…", tone: "accent" };
    if (listening && !transcribing) return { label: "Listening", tone: "success" };
    return { label: "Idle", tone: "success" };
  };

  const transcriptionState = getTranscriptionStateLabel();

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
            <div className="flex items-center gap-2">
              <h2 className="text-[12px] font-medium text-ink-muted">Conversation</h2>

              {/* Session state pill */}
              {sessionState !== "idle" && (
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  listening
                    ? "bg-state-success-soft text-state-success"
                    : sessionState === "active"
                      ? "bg-accent-tint text-accent-text"
                      : "bg-bg-subtle text-ink-secondary"
                }`}>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    listening ? "bg-state-success animate-pulse-soft" :
                    sessionState === "active" ? "bg-accent-text" : "bg-ink-muted"
                  }`}
                  aria-hidden="true"
                />
                <span>{getSessionStateLabel()}</span>
                </span>
              )}

              {/* Transcription state indicator */}
              {listening && (
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  transcriptionState.tone === "accent"
                    ? "bg-accent-tint text-accent-text"
                    : "bg-state-success-soft text-state-success"
                }`}>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      transcriptionState.tone === "accent"
                        ? "bg-accent-text animate-pulse-soft"
                        : "bg-state-success"
                    }`}
                    aria-hidden="true"
                  />
                  <span>{transcriptionState.label}</span>
                </span>
              )}

              {/* Rolling summary status */}
              {sessionState === "active" && rollingSummaryStatus === "updating" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                  <span>Maintaining context…</span>
                </span>
              )}
              {sessionState === "active" &&
                (rollingSummaryStatus === "updated" ||
                  (rollingSummaryStatus === "unavailable" && rollingSummary)) && (
                  <button
                    type="button"
                    onClick={() =>
                      setSummaryOpenSessionId(summaryOpen ? null : sessionId)
                    }
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${FOCUS_RING} ${
                      rollingSummaryStatus === "unavailable"
                        ? "bg-state-warning/15 text-state-warning"
                        : "bg-accent-tint text-accent-text hover:bg-accent-soft"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        rollingSummaryStatus === "unavailable" ? "bg-state-warning" : "bg-accent-text"
                      }`}
                      aria-hidden="true"
                    />
                    <span>{rollingSummaryStatus === "unavailable" ? "Summary unavailable" : "Context summarized"}</span>
                  </button>
                )}
              {sessionState === "active" &&
                rollingSummaryStatus === "unavailable" &&
                !rollingSummary && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-state-warning/15 px-2 py-0.5 text-[11px] font-medium text-state-warning">
                    <span className="h-1.5 w-1.5 rounded-full bg-state-warning" aria-hidden="true" />
                    <span>Summary unavailable</span>
                  </span>
                )}
            </div>
            <div className="flex items-center gap-1">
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
            <div className="mx-4 mb-2 rounded-lg border border-line-subtle bg-bg-surface px-3 py-2.5 text-[11.5px] text-ink-secondary">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink-primary">
                  Session summary · {rollingSummary.coveredTurnCount} earlier turns
                </span>
                <span className="text-[10.5px] text-ink-muted">Temporary · Cleared on reset</span>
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
                <p className="text-[13.5px] leading-relaxed text-ink-muted">
                  Speech from your call will appear here.
                </p>
                {listening && (
                  <div className="flex items-center gap-3">
                    <StatusIndicator
                      tone={transcribing ? "accent" : "success"}
                      pulse
                      label={transcribing ? "Transcribing…" : "Listening"}
                    />
                    <LiveChannelIndicators
                      micEnabled={Boolean(settings?.capture.micEnabled)}
                      systemEnabled={Boolean(settings?.capture.systemEnabled)}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3.5 pb-2">
                {transcript.map((entry, idx) => {
                  const isThem = entry.speaker === "them";
                  const isManual = entry.source === "manual";
                  const canAnswerTurn = isThem || isManual;
                  const isActiveQuestion = idx === activeQuestionIndex;
                  const isPastQuestion =
                    canAnswerTurn && !isActiveQuestion && looksLikeQuestion(entry.text);

                  return (
                    <article key={entry.id} className="transcript-item group">
                      <div className="mb-1 flex items-center gap-2 text-[12px] text-ink-muted">
                        <span className={canAnswerTurn ? "font-medium text-ink-secondary" : ""}>
                          {isThem ? "Them" : isManual ? "You · Asked" : "You"}
                        </span>
                        <span className="tabular-nums opacity-80">{formatTime(entry.ts)}</span>
                        {canAnswerTurn && !isActiveQuestion && (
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
                            className={`ml-auto rounded px-1.5 py-0.5 text-[11px] font-medium text-accent-text opacity-0 transition-opacity hover:bg-accent-tint group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0 ${FOCUS_RING}`}
                          >
                            Answer
                          </button>
                        )}
                      </div>

                      {isActiveQuestion ? (
                        <div className="mt-1.5 rounded-[10px] bg-accent-tint px-3 py-2.5">
                          <div className="mb-0.5 text-[11px] font-medium text-accent-text">
                            Question
                          </div>
                          <p className="break-words text-[14px] leading-[1.55] text-ink-primary">
                            {entry.text}
                          </p>
                        </div>
                      ) : (
                        <p
                          className={`break-words text-[13.5px] leading-[1.58] ${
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
                })}

                {listening && (
                  <div className="flex items-center gap-3 pt-1">
                    <StatusIndicator
                      tone={transcribing ? "accent" : "success"}
                      pulse
                      label={transcribing ? "Transcribing…" : "Listening"}
                    />
                    <LiveChannelIndicators
                      micEnabled={Boolean(settings?.capture.micEnabled)}
                      systemEnabled={Boolean(settings?.capture.systemEnabled)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Non-intrusive jump-to-latest pill if new speech arrived while user scrolled up */}
          {showJumpToLatest && (
            <div className="pointer-events-none absolute bottom-[74px] left-1/2 z-10 -translate-x-1/2">
              <button
                type="button"
                onClick={jumpFeedToLatest}
                className={`pointer-events-auto inline-flex items-center gap-1 rounded-full border border-line bg-bg-popover px-3 py-1 text-[11.5px] font-medium text-ink-primary shadow-popover transition-colors hover:border-line-strong ${FOCUS_RING}`}
              >
                <span>Latest</span>
                <ChevronDown size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Sleek pill composer */}
          <div className="shrink-0 px-4 pb-4 pt-2.5">
            <div className="flex items-center gap-2 rounded-xl border border-line bg-bg-surface py-[5px] pl-3.5 pr-[5px] transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft">
              <input
                ref={composerRef}
                name="prompt"
                type="text"
                autoComplete="off"
                aria-label="Ask Eave anything"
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
                className="h-7 min-w-0 flex-1 bg-transparent text-[13px] text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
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
            <div className="flex items-center gap-2">
              <h2 className="text-[12px] font-medium text-ink-muted">Suggested answer</h2>
              {previousAnswers.length > 0 && (answer || answering) && (
                <span className="rounded-full bg-accent-tint px-2 py-0.5 text-[10.5px] font-medium text-accent-text">
                  Latest
                </span>
              )}

              {/* AI Generation State Indicator */}
              {(() => {
                if (aiGenerationState === "thinking") {
                  return (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 text-[11px] font-medium text-accent-text" aria-live="polite">
                      <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                      <span>Thinking…</span>
                    </span>
                  );
                }
                if (aiGenerationState === "streaming") {
                  return (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2 py-0.5 text-[11px] font-medium text-accent-text" aria-live="polite">
                      <span className="h-1.5 w-1.5 rounded-full bg-accent-text animate-pulse-soft" aria-hidden="true" />
                      <span>Generating…</span>
                    </span>
                  );
                }
                if (aiGenerationState === "failed") {
                  return (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-state-error/15 px-2 py-0.5 text-[11px] font-medium text-state-error" aria-live="assertive">
                      <span className="h-1.5 w-1.5 rounded-full bg-state-error" aria-hidden="true" />
                      <span>Failed</span>
                    </span>
                  );
                }
                if (aiGenerationState === "done") {
                  return null;
                }
                return (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted" aria-live="polite">
                    <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
                    <span>Ready</span>
                  </span>
                );
              })()}
            </div>

            <div className="flex items-center gap-2.5" aria-live="polite">
              {answerMeta && (
                <span className="text-[12px] tabular-nums text-ink-muted">{answerMeta}</span>
              )}
              {hasOtherSpeakerTurn && !answering && !answer && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onAnswerNow}
                  title={`Generate answer for latest remark (${modKey}+Enter)`}
                >
                  <Zap size={13} strokeWidth={ICON_STROKE} />
                  <span>Answer now</span>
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
                      className="text-[15px]"
                    />

                    {/* Accessible post-answer actions */}
                    {!answering && (
                      <div className="mt-5 flex flex-wrap items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void copyText(answer, "Copied")}
                          title="Copy suggested answer"
                        >
                          <Copy size={14} strokeWidth={ICON_STROKE} />
                          <span>Copy</span>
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
                              <span>Shorter</span>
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
                              <span>Regenerate</span>
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}

                {/* Previous Answers (Visually Subordinate & Quietly Separated) */}
                {previousAnswers.length > 0 && (
                  <div className="mt-8 border-t border-line-subtle pt-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-[12px] font-medium text-ink-muted">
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
                    <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium ${
                      sessionState === "active"
                        ? (listening ? "bg-state-success-soft text-state-success" : "bg-accent-tint text-accent-text")
                        : "bg-bg-subtle text-ink-secondary"
                    }`}>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          sessionState === "active"
                            ? (listening ? "bg-state-success animate-pulse-soft" : "bg-accent-text")
                            : "bg-ink-muted"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{getSessionStateLabel()}</span>
                    </div>

                    {/* AI readiness indicator */}
                    <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium ${
                      readiness.ready
                        ? "bg-state-success-soft text-state-success"
                        : "bg-state-warning-soft text-state-warning"
                    }`}>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          readiness.ready ? "bg-state-success" : "bg-state-warning"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{readiness.ready ? "AI provider connected" : readiness.reason}</span>
                    </div>

                    {/* Audio sources indicator */}
                    <div className="inline-flex items-center gap-2 rounded-full bg-bg-subtle px-3 py-1.5 text-[12px] font-medium text-ink-secondary">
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
                        className={`group flex w-full items-center justify-between gap-3 rounded-[10px] border border-line bg-bg-surface px-3.5 py-2.5 text-left text-[13.5px] text-ink-primary transition-colors hover:border-line-strong hover:bg-bg-elevated ${FOCUS_RING}`}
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

                  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <Kbd>{modKey}</Kbd>
                      <Kbd>Enter</Kbd>
                      <span className="ml-0.5">answer now</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Kbd>{modKey}</Kbd>
                      <Kbd>\</Kbd>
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
    <div className="rounded-xl border border-line-subtle bg-bg-surface/65 transition-colors hover:border-line">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className={`flex w-full items-start justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left ${FOCUS_RING}`}
      >
        <div className="min-w-0 flex-1">
          {entry.question && (
            <div className="truncate text-[12px] font-medium text-ink-secondary">
              {entry.question}
            </div>
          )}
          {!expanded && (
            <div className="mt-0.5 truncate text-[12.5px] text-ink-muted">{firstLine}</div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5 text-[11px] tabular-nums text-ink-muted">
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
          <AnswerMarkdown content={entry.text} compact className="text-[13.5px]" />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] tabular-nums text-ink-muted">
              {entry.providerLabel}
              {entry.durationMs ? ` · ${(entry.durationMs / 1000).toFixed(1)} s` : ""}
              {entry.shorter ? " · Shorter" : ""}
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" className="h-6 px-2 text-[11.5px]" onClick={onCopy}>
                <Copy size={12} strokeWidth={ICON_STROKE} />
                <span>Copy</span>
              </Button>
              {onRegenerate && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  className="h-6 px-2 text-[11.5px]"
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
