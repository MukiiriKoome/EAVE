import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isCareerProfile, proposeCareerMemorySuggestion, type CareerProfileUnion } from "@shared/career";
import { inspectCareerContextSelection } from "@shared/careerContext";
import { isExternalProviderDestination } from "@shared/providers";
import type { ConversationMessage, LiveContextDeliveryStatus, SessionContext } from "@shared/types";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { EaveMark } from "../components/EaveBrand";
import { SpeakControls } from "../components/SpeakControls";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit,
  Eye,
  EyeOff,
  Loader2,
  PanelLeft,
  Plus,
  RefreshCw,
  Square,
  Zap,
} from "../components/icons";
import { Button, FOCUS_RING, IconButton, Kbd, Notice, Popover, Tooltip } from "../components/ui";
import type { AnswerOptions } from "../lib/pipeline";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { truncateMarkdownSafely } from "../lib/md";
import { isActiveRecordingPhase, type DictationPhase } from "../lib/useVoiceDictation";
import { useStore } from "../store";

const STARTER_PROMPTS = [
  "Help me prepare a crisp 60-second introduction for an engineering role.",
  "Break down tradeoffs between eventual consistency and strong consistency.",
  "Review how I should explain a difficult architecture migration.",
  "Draft a concise follow-up thank-you note after a technical screen.",
];

const LONG_RESPONSE_COLLAPSE_CHARS = 2600;

export interface PendingDictatedText {
  id: number;
  text: string;
}

interface Props {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onNewChat: () => void;
  onToggleTemporaryChat: () => void;
  onRenameActiveThread: (newTitle: string) => Promise<void> | void;
  aiConfigured: boolean;
  aiConnectionFailed?: boolean;
  aiReason: string;
  modKey: string;
  pendingDictatedText: PendingDictatedText | null;
  dictationPhase: DictationPhase;
  dictationErrorNode: ReactNode;
  inlineDictationStatusNode: ReactNode;
  micButtonNode: ReactNode;
  playbackBannerNode?: ReactNode;
  activeSessionKey?: string;
  composerBorderClass: string;
  onSubmitPrompt: (text: string, source: "manual" | "voice") => void;
  onStopGenerating: () => void;
  onAskManual: (question: string) => void;
  onAnswerText: (text: string, opts?: AnswerOptions) => void;
  onShorterAnswer: (text: string, opts?: AnswerOptions) => void;
  onEditAndResend: (userMsgIndex: number, editedText: string) => void;
  onConsentRetry: () => void;
  onOpenSettings: (section?: "ai" | "tts" | "speech") => void;
  onOpenCareer?: () => void;
  onSwitchToLiveInterview: () => void;
  onStartQuickPractice: () => void;
  sessionContext: SessionContext;
  onClearSessionContext: () => void;
  lastContextStatus: LiveContextDeliveryStatus | null;
  onCareerProfileUpdated?: (next: CareerProfileUnion) => void;
}

export function ConversationChatView({
  sidebarOpen,
  onToggleSidebar,
  onNewChat,
  onToggleTemporaryChat,
  onRenameActiveThread,
  aiConfigured,
  aiConnectionFailed,
  aiReason,
  modKey,
  pendingDictatedText,
  dictationPhase,
  dictationErrorNode,
  inlineDictationStatusNode,
  micButtonNode,
  playbackBannerNode,
  activeSessionKey,
  composerBorderClass,
  onSubmitPrompt,
  onStopGenerating,
  onAskManual,
  onAnswerText,
  onShorterAnswer,
  onEditAndResend,
  onConsentRetry,
  onOpenSettings,
  onOpenCareer,
  onSwitchToLiveInterview,
  onStartQuickPractice,
  sessionContext,
  onClearSessionContext,
  onCareerProfileUpdated,
}: Props): JSX.Element {
  const activeThreadId = useStore((s) => s.activeThreadId);
  const activeThreadTitle = useStore((s) => s.activeThreadTitle);
  const temporaryChat = useStore((s) => s.temporaryChat);
  const messages = useStore((s) => s.conversationMessages);
  const answering = useStore((s) => s.answering);
  const answer = useStore((s) => s.answer);
  const answerCancelled = useStore((s) => s.answerCancelled);
  const activeQuestion = useStore((s) => s.activeQuestion);
  const activeProviderLabel = useStore((s) => s.activeProviderLabel);
  const activeAnswerDrafts = useStore((s) => s.activeAnswerDrafts);
  const activeDraftIndex = useStore((s) => s.activeDraftIndex);
  const setActiveDraftIndex = useStore((s) => s.setActiveDraftIndex);
  const activeFocusRole = useStore((s) => s.activeFocusRole);
  const activeFocusSource = useStore((s) => s.activeFocusSource);
  const sessionId = useStore((s) => s.sessionId);
  const error = useStore((s) => s.error);
  const lastErrorCategory = useStore((s) => s.lastErrorCategory);
  const activeReplacingAssistantMsgId = useStore((s) => s.activeReplacingAssistantMsgId);
  const settings = useStore((s) => s.settings);
  const setSessionContext = useStore((s) => s.setSessionContext);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [editingMsgIndex, setEditingMsgIndex] = useState<number | null>(null);
  const [editingMsgText, setEditingMsgText] = useState("");
  const [expandedLongIds, setExpandedLongIds] = useState<Record<string, boolean>>({});
  const [contextOpen, setContextOpen] = useState(false);
  const [careerProfile, setCareerProfile] = useState<CareerProfileUnion | null>(null);
  const proposingRef = useRef(false);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);
  const [showJumpLatest, setShowJumpLatest] = useState(false);

  const handleFeedScroll = useCallback((): void => {
    const el = feedScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom < 48;
    userScrolledUpRef.current = !isNearBottom;
    setShowJumpLatest(!isNearBottom);
  }, []);

  const jumpToLatest = useCallback((): void => {
    userScrolledUpRef.current = false;
    setShowJumpLatest(false);
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void window.eave.career
      .get()
      .then((c) => {
        if (!cancelled) setCareerProfile(c);
      })
      .catch(() => undefined);
    const unsub = window.eave.career.onChanged((c) => {
      if (!cancelled) setCareerProfile(c);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const usableCvDrafts = useMemo(() => {
    if (!careerProfile) return [];
    const list = isCareerProfile(careerProfile)
      ? careerProfile.resumeVersions
      : careerProfile.cvDrafts;
    return list.filter((d) => d.status !== "archived");
  }, [careerProfile]);

  const contextMode = settings?.context.persona ?? "custom";
  const contextInspection = useMemo(
    () =>
      inspectCareerContextSelection({
        careerProfile,
        mode: contextMode,
        sessionContext,
      }),
    [careerProfile, contextMode, sessionContext],
  );
  const isExternalProvider = settings
    ? isExternalProviderDestination(settings.llm.provider, settings.endpoints)
    : true;

  useEffect(() => {
    setEditingTitle(false);
    setEditingMsgIndex(null);
    userScrolledUpRef.current = false;
    setShowJumpLatest(false);
  }, [activeThreadId, temporaryChat]);

  useEffect(() => {
    if (!userScrolledUpRef.current) {
      feedEndRef.current?.scrollIntoView({ block: "end" });
    }
  }, [messages.length, answering, answer.length]);

  const copyText = async (txt: string, toastMsg: string): Promise<void> => {
    const ok = await copyTextToClipboard(txt);
    if (ok) feedback.success(toastMsg, "clipboard:copy");
  };

  const commitTitleRename = async (): Promise<void> => {
    const clean = titleDraft.trim();
    setEditingTitle(false);
    if (!clean || !activeThreadId || temporaryChat) return;
    await onRenameActiveThread(clean);
  };

  const handleProposeInsight = async (questionText: string, answerText: string): Promise<void> => {
    if (proposingRef.current) return;
    proposingRef.current = true;
    try {
      const current = await window.eave.career.get();
      const proposed = proposeCareerMemorySuggestion(current as CareerProfileUnion, {
        category: "achievement",
        title: questionText.slice(0, 120),
        content: answerText.slice(0, 1200),
        sourceType: "conversation",
        sourceLabel: `Conversation (${new Date().toLocaleDateString()})`,
      });
      if (proposed.suggestion) {
        const saved = await window.eave.career.save(proposed.profile);
        onCareerProfileUpdated?.(saved);
        feedback.toast("Proposed for Career Memory review (not auto-saved)", { tone: "info" });
      } else {
        feedback.toast("Already queued or contains restricted tokens", { tone: "warning" });
      }
    } catch (err) {
      feedback.toast(
        err instanceof Error ? err.message : "Could not propose career insight",
        { tone: "error" },
      );
    } finally {
      proposingRef.current = false;
    }
  };

  const isEmpty = messages.length === 0 && !answering && !answer.trim() && !answerCancelled && !error;
  const hasSessionFocus = Boolean(sessionContext.focus || sessionContext.sourceCvName);

  // Determine active streaming response display
  const activeSelectedDraft =
    !answering && activeDraftIndex !== null && activeAnswerDrafts[activeDraftIndex]
      ? activeAnswerDrafts[activeDraftIndex]
      : activeAnswerDrafts[activeAnswerDrafts.length - 1];

  const renderMessageStream = (): JSX.Element => {
    // Exclude in-place replaced message while streaming its replacement so there are zero duplicates
    const visibleMessages: ConversationMessage[] = activeReplacingAssistantMsgId && answering
      ? messages.filter((m) => m.id !== activeReplacingAssistantMsgId)
      : messages;

    const lastAssistantIdx = (() => {
      for (let i = visibleMessages.length - 1; i >= 0; i--) {
        if (visibleMessages[i].role === "assistant") return i;
      }
      return -1;
    })();

    return (
      <div
        role="log"
        aria-label="Conversation messages"
        data-testid="conversation-message-feed"
        className="mx-auto w-full max-w-[760px] space-y-6 px-4 pb-8 pt-6 sm:px-6"
      >
        {temporaryChat && visibleMessages.length > 0 && (
          <div
            data-testid="temporary-chat-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-state-warning-border bg-state-warning-soft px-3.5 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-2 font-caption1 text-ink-primary">
              <EyeOff size={14} className="shrink-0 text-state-warning" aria-hidden="true" />
              <span>
                <strong className="font-medium text-state-warning">Temporary chat</strong>
                {" — messages stay only for this session and won't be saved to history."}
              </span>
            </div>
            <Button
              variant="ghost"
              size="xs"
              disabled={answering}
              onClick={onToggleTemporaryChat}
            >
              Switch to saved chat
            </Button>
          </div>
        )}
        {visibleMessages.map((msg, idx) => {
          if (msg.role === "user") {
            const isEditingThis = editingMsgIndex === idx;
            return (
              <div key={msg.id} className="group flex flex-col items-end">
                {isEditingThis ? (
                  <div className="w-full max-w-[85%] rounded-2xl border border-accent-border bg-bg-surface p-3 space-y-2">
                    <textarea
                      aria-label="Edit message"
                      rows={3}
                      value={editingMsgText}
                      onChange={(e) => setEditingMsgText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          e.preventDefault();
                          const clean = editingMsgText.trim();
                          if (clean) {
                            setEditingMsgIndex(null);
                            onEditAndResend(idx, clean);
                          }
                        } else if (e.key === "Escape") {
                          setEditingMsgIndex(null);
                        }
                      }}
                      className="w-full resize-y bg-transparent font-body text-ink-primary outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <Button variant="ghost" size="xs" onClick={() => setEditingMsgIndex(null)}>
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="xs"
                        disabled={!editingMsgText.trim() || answering}
                        onClick={() => {
                          const clean = editingMsgText.trim();
                          if (!clean) return;
                          setEditingMsgIndex(null);
                          onEditAndResend(idx, clean);
                        }}
                      >
                        <Check size={12} />
                        <span>Send edited</span>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex max-w-[82%] min-w-0 flex-col items-end gap-1">
                    <div className="max-w-full min-w-0 rounded-2xl rounded-tr-sm border border-line-subtle bg-bg-surface px-4 py-2.5 font-body text-ink-primary">
                      <AnswerMarkdown content={msg.text} compact className="font-body" />
                    </div>
                    <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => void copyText(msg.text, "Copied message")}
                        className="rounded px-1.5 py-0.5 font-caption2 text-ink-muted hover:bg-bg-hover hover:text-ink-primary"
                      >
                        Copy
                      </button>
                      {!answering && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsgIndex(idx);
                            setEditingMsgText(msg.text);
                          }}
                          className="rounded px-1.5 py-0.5 font-caption2 text-ink-muted hover:bg-bg-hover hover:text-ink-primary"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          }

          // Assistant message
          const isLatestAssistant = idx === lastAssistantIdx && !answering;
          const prevUserMsg = idx > 0 && visibleMessages[idx - 1].role === "user"
            ? visibleMessages[idx - 1]
            : null;
          const effectiveDrafts =
            isLatestAssistant && activeAnswerDrafts.length > 1
              ? activeAnswerDrafts
              : msg.drafts ?? [];
          const displayText =
            isLatestAssistant && activeSelectedDraft && effectiveDrafts.length > 0
              ? activeSelectedDraft.text
              : msg.text;
          const isLong = displayText.length > LONG_RESPONSE_COLLAPSE_CHARS;
          const isExpanded = Boolean(expandedLongIds[msg.id]);
          const shownContent =
            isLong && !isExpanded
              ? truncateMarkdownSafely(displayText, LONG_RESPONSE_COLLAPSE_CHARS)
              : displayText;

          return (
            <div key={msg.id} className="space-y-2.5">
              <div className="flex items-center gap-2 font-caption2 text-ink-muted">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-accent-tint text-accent-text">
                  <EaveMark size={12} />
                </span>
                <span className="font-medium text-ink-secondary">Eave</span>
                {msg.providerLabel && <span>· {msg.providerLabel}</span>}
                {typeof msg.durationMs === "number" && (
                  <span className="tabular-nums">· {(msg.durationMs / 1000).toFixed(1)}s</span>
                )}
              </div>

              <div className="pl-7 min-w-0 space-y-3">
                <AnswerMarkdown
                  content={shownContent}
                  streaming={Boolean(answering && idx === lastAssistantIdx)}
                  className="font-body"
                />

                {isLong && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedLongIds((prev) => ({ ...prev, [msg.id]: !isExpanded }))
                    }
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-caption1 text-accent-text hover:bg-accent-tint ${FOCUS_RING}`}
                  >
                    {isExpanded ? (
                      <>
                        <ChevronUp size={13} />
                        <span>Collapse long answer</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown size={13} />
                        <span>Show full response ({displayText.length.toLocaleString()} chars)</span>
                      </>
                    )}
                  </button>
                )}

                {isLatestAssistant && effectiveDrafts.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="Answer draft versions">
                    <span className="font-caption2 text-ink-muted">Drafts:</span>
                    {effectiveDrafts.map((d, dIdx) => {
                      const selected =
                        activeDraftIndex !== null
                          ? dIdx === activeDraftIndex
                          : dIdx === effectiveDrafts.length - 1;
                      const label =
                        d.action === "shorter"
                          ? "Shorter"
                          : d.action === "regenerate"
                            ? "Regenerated"
                            : "Initial";
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setActiveDraftIndex(dIdx)}
                          className={`rounded-full px-2 py-0.5 font-caption2 transition-colors ${FOCUS_RING} ${
                            selected
                              ? "bg-accent-tint font-medium text-accent-text"
                              : "bg-bg-subtle text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                          }`}
                        >
                          v{dIdx + 1} · {label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {!answering && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <SpeakControls
                      id={`chat:${msg.id}`}
                      text={displayText}
                      sessionKey={activeSessionKey}
                      compact
                      onOpenTtsSettings={() => onOpenSettings("tts")}
                    />
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => void copyText(displayText, "Copied")}
                      title="Copy response"
                    >
                      <Copy size={13} />
                      <span>Copy</span>
                    </Button>
                    {prevUserMsg && isLatestAssistant && (
                      <>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() =>
                            onShorterAnswer(prevUserMsg.text, {
                              previousAnswer: displayText,
                              sourceSessionId: activeThreadId ?? sessionId,
                              focusRole: "user",
                              focusSource: "manual",
                            })
                          }
                          title="Generate a shorter, tighter answer"
                        >
                          <AlignLeft size={13} />
                          <span>Shorter</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() =>
                            onAnswerText(prevUserMsg.text, {
                              regenerate: true,
                              action: "regenerate",
                              previousAnswer: displayText,
                              sourceSessionId: activeThreadId ?? sessionId,
                              focusRole: "user",
                              focusSource: "manual",
                            })
                          }
                          title="Regenerate answer"
                        >
                          <RefreshCw size={13} />
                          <span>Regenerate</span>
                        </Button>
                      </>
                    )}
                    {prevUserMsg && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => void handleProposeInsight(prevUserMsg.text, displayText)}
                        title="Queue insight for explicit approval in Career Memory"
                      >
                        <Zap size={13} />
                        <span>Propose career insight</span>
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Active streaming response block */}
        {answering && (
          <div className="space-y-2.5" aria-live="polite">
            <div className="flex items-center gap-2 font-caption2 text-ink-muted">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-accent-tint text-accent-text">
                <EaveMark size={12} />
              </span>
              <span className="font-medium text-ink-secondary">Eave</span>
              {activeProviderLabel && <span>· {activeProviderLabel}</span>}
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-tint px-2 py-0.5 text-accent-text">
                <Loader2 size={11} className="animate-spin" />
                <span>{answer ? "Generating…" : "Thinking…"}</span>
              </span>
            </div>
            <div className="pl-7 min-w-0">
              {answer ? (
                <AnswerMarkdown content={answer} streaming className="font-body" />
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="h-3.5 w-[65%] animate-pulse rounded bg-bg-elevated" />
                  <div className="h-3 w-[88%] animate-pulse rounded bg-bg-elevated" />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Cancelled / error inline recovery */}
        {!answering && answerCancelled && (
          <div className="pl-7">
            <Notice
              tone="info"
              compact
              message="Generation stopped."
              action={
                activeQuestion ? (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      onAnswerText(activeQuestion, {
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
          </div>
        )}

        {!answering && error && (
          <div className="pl-7 space-y-2.5" data-testid="conversation-error-state">
            {answer.trim() && (
              <div className="rounded-xl border border-dashed border-line-default bg-bg-subtle p-3 space-y-1.5">
                <div className="font-caption2 font-medium text-ink-muted">
                  Partial response (interrupted before completion)
                </div>
                <AnswerMarkdown content={answer} className="font-body" />
              </div>
            )}
            <Notice
              tone="error"
              compact
              message={error}
              action={
                <div className="flex flex-wrap items-center gap-1.5">
                  {lastErrorCategory === "consent-required" && activeQuestion ? (
                    <Button variant="primary" size="xs" onClick={onConsentRetry}>
                      Allow for this session &amp; retry
                    </Button>
                  ) : activeQuestion ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() =>
                        onAnswerText(activeQuestion, {
                          focusRole: activeFocusRole,
                          focusSource: activeFocusSource,
                          action: "answer",
                        })
                      }
                    >
                      Retry
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="xs" onClick={() => onOpenSettings("ai")}>
                    AI settings
                  </Button>
                </div>
              }
            />
          </div>
        )}

        <div ref={feedEndRef} />
      </div>
    );
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-bg-app">
      {/* Subtle quiet top bar inside Conversation */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-subtle px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {!sidebarOpen && (
            <Tooltip label={`Show sidebar (${modKey}+B)`}>
              <button
                type="button"
                aria-label="Show conversation sidebar"
                onClick={onToggleSidebar}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-md text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
              >
                <PanelLeft size={15} />
              </button>
            </Tooltip>
          )}

          {editingTitle && activeThreadId && !temporaryChat ? (
            <input
              type="text"
              aria-label="Edit active conversation title"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void commitTitleRename()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitTitleRename();
                } else if (e.key === "Escape") {
                  setEditingTitle(false);
                }
              }}
              className="h-7 min-w-[180px] rounded-md border border-accent-border bg-bg-surface px-2 font-body-strong text-ink-primary outline-none"
            />
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              {temporaryChat && (
                <EyeOff size={14} className="shrink-0 text-state-warning" aria-hidden="true" />
              )}
              <span className="truncate font-body-strong text-ink-primary">
                {temporaryChat ? "Temporary chat" : activeThreadTitle || "New conversation"}
              </span>
              {temporaryChat ? (
                <span
                  data-testid="conversation-mode-pill"
                  className="inline-flex shrink-0 items-center rounded-full border border-dashed border-state-warning-border bg-state-warning-soft px-2 py-0.5 font-caption2 font-medium text-state-warning"
                >
                  Not saved
                </span>
              ) : (
                <span
                  data-testid="conversation-mode-pill"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-muted"
                >
                  <Check size={10} aria-hidden="true" />
                  <span>{activeThreadId ? "Saved" : "Auto-saves"}</span>
                </span>
              )}
              {activeThreadId && !temporaryChat && (
                <button
                  type="button"
                  aria-label="Rename current conversation"
                  title="Rename conversation"
                  onClick={() => {
                    setTitleDraft(activeThreadTitle);
                    setEditingTitle(true);
                  }}
                  className="rounded p-1 text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary"
                >
                  <Edit size={12} />
                </button>
              )}
            </div>
          )}

          {hasSessionFocus && (
            <span className="hidden items-center gap-1.5 rounded-full border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary sm:inline-flex">
              <span className="max-w-[24ch] truncate">
                {sessionContext.sourceCvName ? `CV: ${sessionContext.sourceCvName}` : sessionContext.focus}
              </span>
              <button
                type="button"
                aria-label="Clear session context"
                onClick={onClearSessionContext}
                className="text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!sidebarOpen && (
            <Button variant="ghost" size="xs" disabled={answering} onClick={onNewChat}>
              <Plus size={13} />
              <span className="hidden sm:inline">New chat</span>
            </Button>
          )}
          <div className="relative">
            <Tooltip label="Inspect Career Memory and CV context for this chat">
              <button
                type="button"
                data-testid="conversation-context-button"
                aria-expanded={contextOpen}
                onClick={() => setContextOpen((v) => !v)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 font-caption1 transition-colors ${
                  contextOpen
                    ? "border-accent-border bg-accent-soft text-accent-text"
                    : "border-line-subtle bg-bg-subtle text-ink-secondary hover:text-ink-primary"
                } ${FOCUS_RING}`}
              >
                <Eye size={12} aria-hidden="true" />
                <span>Context</span>
                {contextInspection.includedItems.length > 0 && (
                  <span className="font-caption2 text-ink-muted tabular-nums">
                    {contextInspection.includedItems.length}
                  </span>
                )}
              </button>
            </Tooltip>
            <Popover
              open={contextOpen}
              onClose={() => setContextOpen(false)}
              align="right"
              widthClass="w-[340px]"
              ariaLabel="Conversation context preview"
            >
              <div className="p-3.5 space-y-3 font-caption1" data-testid="conversation-context-popover">
                <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-2.5">
                  <div>
                    <div className="font-body-strong text-ink-primary">Conversation Context</div>
                    <div className="font-caption2 text-ink-muted mt-0.5">
                      {temporaryChat
                        ? "Temporary chat (not saved) · Career Memory stays read-only"
                        : "Saved chat history · Career Memory is stored separately"}
                    </div>
                  </div>
                  {onOpenCareer && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setContextOpen(false);
                        onOpenCareer();
                      }}
                    >
                      Manage
                    </Button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="conversation-cv-select"
                    className="block font-caption2 font-medium text-ink-secondary"
                  >
                    Active CV for this chat
                  </label>
                  <select
                    id="conversation-cv-select"
                    value={sessionContext.sourceCvVersionId || ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        setSessionContext({ sourceCvVersionId: "", sourceCvName: "" });
                      } else if (val === "career-memory-only") {
                        setSessionContext({
                          sourceCvVersionId: "career-memory-only",
                          sourceCvName: "Career Memory only",
                        });
                      } else {
                        const chosen = usableCvDrafts.find((d) => d.id === val);
                        setSessionContext({
                          sourceCvVersionId: val,
                          sourceCvName: chosen?.name || "",
                        });
                      }
                    }}
                    className="h-8 w-full rounded-md border border-line-subtle bg-bg-subtle px-2 font-caption1 text-ink-primary outline-none focus:border-accent-border"
                  >
                    <option value="">Auto (Career Memory + relevant CV)</option>
                    <option value="career-memory-only">Career Memory only (no CV draft)</option>
                    {usableCvDrafts.map((draft) => (
                      <option key={draft.id} value={draft.id}>
                        {draft.kind === "master" ? `Master CV: ${draft.name}` : draft.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-caption2 text-ink-muted">
                    <span>
                      {isExternalProvider
                        ? `External AI (${settings?.llm.provider ?? "cloud"})`
                        : `Local AI (${settings?.llm.provider ?? "local"})`}
                    </span>
                    <span className="tabular-nums">
                      ~{contextInspection.estimatedTokens} / {contextInspection.tokenBudget} tok
                    </span>
                  </div>
                  {contextInspection.disabledReason ? (
                    <div className="rounded-md bg-bg-subtle px-2.5 py-2 text-ink-muted">
                      {contextInspection.disabledReason === "disabled-globally"
                        ? "Career Memory is turned off."
                        : contextInspection.disabledReason === "disabled-for-mode"
                          ? `Career Memory is paused for ${contextMode} mode.`
                          : "No confirmed Career Memory items match yet."}
                    </div>
                  ) : isExternalProvider && !careerProfile?.contextSettings.allowExternalAiProcessing ? (
                    <div className="rounded-md border border-state-warning-border bg-state-warning-soft px-2.5 py-2 text-state-warning">
                      External AI processing is turned off in Career Memory.
                    </div>
                  ) : (
                    <ul className="max-h-44 overflow-y-auto space-y-1">
                      {contextInspection.includedItems.map((item) => (
                        <li
                          key={item.id}
                          className="rounded-md bg-bg-subtle px-2.5 py-1.5 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-ink-primary truncate">{item.label}</span>
                            <span className="font-caption2 text-ink-muted shrink-0">
                              ~{item.tokens} tok
                            </span>
                          </div>
                          <div className="font-caption2 text-ink-muted truncate">{item.reason}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Popover>
          </div>
          <div
            role="group"
            aria-label="Chat persistence mode"
            className="inline-flex items-center rounded-lg border border-line-subtle bg-bg-subtle p-0.5"
          >
            <Tooltip label="Saved chat — automatically stored in your local sidebar history">
              <button
                type="button"
                data-testid="saved-chat-toggle"
                aria-pressed={!temporaryChat}
                disabled={answering}
                onClick={() => {
                  if (temporaryChat) onToggleTemporaryChat();
                }}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 font-caption1 transition-colors disabled:opacity-50 ${
                  !temporaryChat
                    ? "bg-bg-surface font-medium text-ink-primary shadow-xs"
                    : "text-ink-muted hover:text-ink-primary"
                } ${FOCUS_RING}`}
              >
                <Check size={12} aria-hidden="true" />
                <span className="hidden sm:inline">Saved</span>
              </button>
            </Tooltip>
            <Tooltip
              label={
                temporaryChat
                  ? "Temporary chat active — messages won't be saved to history"
                  : "Switch to temporary chat (not saved to history)"
              }
            >
              <button
                type="button"
                data-testid="temporary-chat-toggle"
                aria-pressed={temporaryChat}
                disabled={answering}
                onClick={onToggleTemporaryChat}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 font-caption1 transition-colors disabled:opacity-50 ${
                  temporaryChat
                    ? "border border-dashed border-state-warning-border bg-state-warning-soft font-medium text-state-warning"
                    : "border border-transparent text-ink-muted hover:text-ink-primary"
                } ${FOCUS_RING}`}
              >
                <EyeOff size={12} aria-hidden="true" />
                <span className="hidden sm:inline">Temporary</span>
              </button>
            </Tooltip>
          </div>
        </div>
      </div>

      {/* Main scrollable conversation canvas */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={feedScrollRef}
          onScroll={handleFeedScroll}
          className="scroll-panel h-full overflow-y-auto overflow-x-hidden"
        >
        {isEmpty ? (
          <div className="mx-auto flex h-full w-full max-w-[660px] flex-col justify-center px-5 py-8">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                {temporaryChat ? (
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-dashed border-state-warning-border bg-state-warning-soft text-state-warning">
                    <EyeOff size={18} aria-hidden="true" />
                  </div>
                ) : (
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-accent-tint text-accent-text">
                    <EaveMark size={19} />
                  </div>
                )}
                {temporaryChat && (
                  <span className="inline-flex items-center rounded-full border border-dashed border-state-warning-border bg-state-warning-soft px-2.5 py-0.5 font-caption2 font-medium text-state-warning">
                    Not saved to history
                  </span>
                )}
              </div>
              <h1 className="font-title2 font-medium tracking-[-0.015em] text-ink-primary">
                {temporaryChat ? "Temporary chat" : "Ask Eave anything."}
              </h1>
              <p className="max-w-[52ch] font-body text-ink-secondary">
                {temporaryChat
                  ? "Nothing you ask here is saved to disk or added to your sidebar history. Switch back to Saved anytime to keep conversations."
                  : "Conversations save automatically to your local history so you can search, pin, and pick up right where you left off."}
              </p>
            </div>

            {!aiConfigured ? (
              <Notice
                tone="warning"
                compact
                className="mt-5"
                message={aiReason || "Connect an AI provider to start chatting."}
                action={
                  <Button variant="secondary" size="sm" onClick={() => onOpenSettings("ai")}>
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
                  <Button variant="secondary" size="sm" onClick={() => onOpenSettings("ai")}>
                    AI settings
                  </Button>
                }
              />
            ) : null}

            <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  data-testid="conversation-starter-prompt"
                  onClick={() => onAskManual(prompt)}
                  className={`rounded-xl border border-line-subtle bg-bg-surface px-3.5 py-2.5 text-left font-caption1 leading-snug text-ink-secondary transition-colors hover:border-accent-border hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
                >
                  {prompt}
                </button>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-caption1 text-ink-muted">
              <span className="inline-flex items-center gap-1">
                <Kbd ariaLabel="Enter key">Enter</Kbd>
                <span>to send</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <Kbd ariaLabel={`${modKey} key`}>{modKey}</Kbd>
                <Kbd ariaLabel="Backslash key">\</Kbd>
                <span>overlay</span>
              </span>
              <Button variant="ghost" size="xs" onClick={onSwitchToLiveInterview}>
                Switch to Live Interview
              </Button>
              <Button variant="ghost" size="xs" onClick={onStartQuickPractice}>
                Practice interview
              </Button>
            </div>
          </div>
        ) : (
          renderMessageStream()
        )}
        </div>
        {showJumpLatest && !isEmpty && (
          <button
            type="button"
            onClick={jumpToLatest}
            data-testid="conversation-jump-latest"
            className={`animate-entry absolute bottom-4 right-5 inline-flex items-center gap-1 rounded-full border border-line bg-bg-popover px-3 py-1.5 font-caption1 font-medium text-ink-primary shadow-toast hover:border-line-strong ${FOCUS_RING}`}
          >
            <ArrowDown size={12} aria-hidden="true" />
            <span>Latest</span>
          </button>
        )}
      </div>

      {/* Centered bottom multiline composer (state-isolated to keep typing lag-free) */}
      <ConversationComposer
        activeThreadId={activeThreadId}
        temporaryChat={temporaryChat}
        answering={answering}
        pendingDictatedText={pendingDictatedText}
        dictationPhase={dictationPhase}
        dictationErrorNode={dictationErrorNode}
        inlineDictationStatusNode={inlineDictationStatusNode}
        micButtonNode={micButtonNode}
        playbackBannerNode={playbackBannerNode}
        composerBorderClass={composerBorderClass}
        onSubmitPrompt={onSubmitPrompt}
        onStopGenerating={onStopGenerating}
      />
    </div>
  );
}

interface ConversationComposerProps {
  activeThreadId: string | null;
  temporaryChat: boolean;
  answering: boolean;
  pendingDictatedText: PendingDictatedText | null;
  dictationPhase: DictationPhase;
  dictationErrorNode: ReactNode;
  inlineDictationStatusNode: ReactNode;
  micButtonNode: ReactNode;
  playbackBannerNode?: ReactNode;
  composerBorderClass: string;
  onSubmitPrompt: (text: string, source: "manual" | "voice") => void;
  onStopGenerating: () => void;
}

const ConversationComposer = memo(function ConversationComposer({
  activeThreadId,
  temporaryChat,
  answering,
  pendingDictatedText,
  dictationPhase,
  dictationErrorNode,
  inlineDictationStatusNode,
  micButtonNode,
  playbackBannerNode,
  composerBorderClass,
  onSubmitPrompt,
  onStopGenerating,
}: ConversationComposerProps): JSX.Element {
  const [draft, setDraft] = useState("");
  const [inputSource, setInputSource] = useState<"manual" | "voice">("manual");
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const lastHeightRef = useRef<number>(40);
  const lastAppliedDictationIdRef = useRef<number>(0);

  // Clear local draft only when switching threads or toggling temporary mode.
  useEffect(() => {
    setDraft("");
    setInputSource("manual");
  }, [activeThreadId, temporaryChat]);

  // Append newly finished voice dictation once without coupling LivePanel to keystrokes.
  useEffect(() => {
    if (!pendingDictatedText || pendingDictatedText.id === lastAppliedDictationIdRef.current) {
      return;
    }
    lastAppliedDictationIdRef.current = pendingDictatedText.id;
    const spoken = pendingDictatedText.text.trim();
    if (!spoken) return;
    setDraft((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed} ${spoken}` : spoken;
    });
    setInputSource("voice");
    requestAnimationFrame(() => {
      composerRef.current?.focus();
    });
  }, [pendingDictatedText]);

  // Auto-grow textarea height smoothly while avoiding unnecessary DOM reflows on short single-line keystrokes.
  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    if (!draft.includes("\n") && draft.length < 48 && lastHeightRef.current === 40) {
      return;
    }
    el.style.height = "auto";
    const nextHeight = Math.min(168, Math.max(40, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    lastHeightRef.current = nextHeight;
  }, [draft]);

  const submitCurrentDraft = (): void => {
    const clean = draft.trim();
    if (!clean || answering || dictationPhase !== "idle") return;
    const source = inputSource;
    setDraft("");
    setInputSource("manual");
    onSubmitPrompt(clean, source);
  };

  return (
    <div className="shrink-0 px-4 pb-4 pt-2 sm:px-6">
      <div className="mx-auto max-w-[760px] space-y-1.5">
        {dictationErrorNode}
        {playbackBannerNode}
        <div
          className={`flex flex-col gap-1.5 rounded-2xl border px-3.5 py-2.5 shadow-surface transition-[border-color,box-shadow,background-color] duration-200 ${
            temporaryChat && dictationPhase === "idle"
              ? "border-dashed border-state-warning-border bg-bg-subtle"
              : `bg-bg-surface ${composerBorderClass}`
          }`}
        >
          <label htmlFor="prompt-input" className="visually-hidden">
            Ask Eave a question
          </label>
          {dictationPhase !== "idle" && !draft ? (
            <div className="flex min-h-[40px] items-center">{inlineDictationStatusNode}</div>
          ) : (
            <textarea
              ref={composerRef}
              id="prompt-input"
              name="prompt"
              rows={1}
              autoComplete="off"
              value={draft}
              onChange={(e) => {
                const next = e.target.value;
                setDraft(next);
                if (!next.trim()) setInputSource("manual");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  submitCurrentDraft();
                }
              }}
              disabled={
                answering ||
                dictationPhase === "transcribing" ||
                dictationPhase === "submitting"
              }
              placeholder={
                temporaryChat
                  ? "Ask in temporary chat (not saved)…"
                  : "Ask a question… (Shift+Enter for new line)"
              }
              className="min-h-[40px] max-h-[168px] w-full resize-none bg-transparent py-1 font-body leading-relaxed text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
            />
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              {dictationPhase !== "idle" && draft ? (
                inlineDictationStatusNode
              ) : temporaryChat ? (
                <span className="inline-flex items-center gap-1.5 font-caption2 font-medium text-state-warning">
                  <EyeOff size={11} aria-hidden="true" />
                  <span>Temporary · Not saved to history</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-caption2 text-ink-muted">
                  <Check size={11} aria-hidden="true" />
                  <span>
                    {activeThreadId ? "Saved locally to history" : "Saves automatically to history"}
                  </span>
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {micButtonNode}
              {answering ? (
                <IconButton
                  size="xs"
                  variant="bordered"
                  rounded="full"
                  onClick={onStopGenerating}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="h-7 w-7 shrink-0"
                >
                  <Square size={13} strokeWidth={1.8} className="fill-current" />
                </IconButton>
              ) : !isActiveRecordingPhase(dictationPhase) ? (
                <IconButton
                  size="xs"
                  variant="primary"
                  rounded="full"
                  disabled={!draft.trim() || dictationPhase !== "idle"}
                  onClick={submitCurrentDraft}
                  aria-label="Send question"
                  title="Send question (Enter)"
                  className="h-7 w-7 shrink-0"
                >
                  <ArrowUp size={15} strokeWidth={1.9} />
                </IconButton>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
