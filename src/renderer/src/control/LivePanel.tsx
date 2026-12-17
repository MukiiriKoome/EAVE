import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  proposeCareerMemorySuggestion,
  type CareerProfileUnion,
  type LiveInterviewRetentionMode,
  type LiveInterviewSessionRecord,
} from "@shared/career";
import type { FeedbackActionKind } from "@shared/feedback";
import type {
  ExperienceWorkspace,
  InputSource,
  LiveInterviewContextSnapshot,
  TranscriptEntry,
} from "@shared/types";
import type { AnswerOptions } from "../lib/pipeline";
import { useStore, type AnswerEntry } from "../store";
import { persistLiveInterviewSessionState } from "../lib/liveSessionPersistence";
import { submitCandidateInterviewResponse } from "../lib/interviewSessionController";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { looksLikeQuestion } from "../lib/questions";
import { formatProviderLabel } from "../lib/readiness";
import { DEFAULT_TTS_SETTINGS } from "@shared/tts";
import { ttsController, useTtsPlayback } from "../lib/ttsController";
import { isActiveRecordingPhase, useVoiceDictation } from "../lib/useVoiceDictation";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { EaveMark } from "../components/EaveBrand";
import { SpeakControls } from "../components/SpeakControls";
import { ConversationChatView, type PendingDictatedText } from "./ConversationChatView";
import { ConversationSidebar } from "./ConversationSidebar";
import { LiveInterviewSetupPanel } from "./LiveInterviewSetupPanel";
import { StartupRecoveryBanner } from "./StartupRecoveryBanner";
import type { PendingCvImportState } from "../career/unsavedCvDraft";
import {
  InterviewEvaluatorPane,
  InterviewHeaderBar,
  InterviewProgressRail,
  QuickInterviewPickerDialog,
} from "./InterviewRoomPanes";
import {
  AlignLeft,
  ArrowUp,
  ChevronDown,
  Copy,
  Edit,
  Eye,
  ICON_STROKE,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
  X,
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
  SegmentedControl,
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
  workspace: ExperienceWorkspace;
  aiConfigured: boolean;
  aiConnectionFailed?: boolean;
  aiReason: string;
  focusQuestion: string;
  onOpenSettings: (section?: SettingsSection) => void;
  onOpenCareer: () => void;
  onOpenCvStudio?: (draftId?: string) => void;
  onRetryCvImport?: (pending?: PendingCvImportState) => void;
  onOpenInterviewPrep?: () => void;
  onSwitchWorkspace: (target: ExperienceWorkspace) => void;
  onContinueLiveSession?: (record: LiveInterviewSessionRecord) => void;
  careerProfile?: CareerProfileUnion | null;
  onCareerProfileUpdated?: (next: CareerProfileUnion) => void;
  onBannerAction: (kind: FeedbackActionKind) => void;
  onAnswerNow: () => void;
  onStopGenerating: () => void;
  onAnswerText: (text: string, opts?: AnswerOptions) => void;
  onShorterAnswer: (text: string, opts?: AnswerOptions) => void;
  onAskManual: (question: string) => void;
  onNewChat?: () => void;
  onSelectThread?: (threadId: string) => void;
  onRenameThread?: (threadId: string, newTitle: string) => Promise<void> | void;
  onTogglePinThread?: (threadId: string, pinned: boolean) => Promise<void> | void;
  onDeleteThread?: (threadId: string) => Promise<void> | void;
  onToggleTemporaryChat?: () => void;
  onEditAndResend?: (userMsgIndex: number, editedText: string) => void;
  onClear: () => void;
  onStartLiveInterview?: () => void | Promise<void>;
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
  isLiveInterview,
  answering,
  modKey,
  onAnswerText,
}: {
  entry: TranscriptEntry;
  isActiveQuestion: boolean;
  isLiveInterview?: boolean;
  answering: boolean;
  modKey: string;
  onAnswerText: (text: string, opts?: AnswerOptions) => void;
}): JSX.Element {
  const isThem = entry.speaker === "them";
  const isManual = entry.source === "manual";
  const canAnswerTurn = isThem || isManual;
  const isPastQuestion = canAnswerTurn && !isActiveQuestion && looksLikeQuestion(entry.text);
  const speakerLabel = isLiveInterview
    ? isThem
      ? "Interviewer"
      : isManual
        ? "You · Typed"
        : entry.source === "live"
          ? "You · Mic"
          : "You"
    : isThem
      ? "Them"
      : isManual
        ? "You · Asked"
        : "You";

  return (
    <article className="transcript-item group mb-3.5">
      <div className="mb-1 flex items-center gap-2 font-caption1 text-ink-muted">
        <span className={canAnswerTurn ? "font-body-strong text-ink-secondary" : ""}>
          {speakerLabel}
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
              className={`ml-auto rounded px-1.5 py-0.5 font-caption2 font-medium text-accent-text transition-colors hover:bg-accent-tint hover:text-accent-text disabled:opacity-30 ${FOCUS_RING}`}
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
  workspace,
  aiConfigured,
  aiConnectionFailed = false,
  aiReason,
  focusQuestion,
  onOpenSettings,
  onOpenCareer,
  onOpenCvStudio,
  onRetryCvImport,
  onOpenInterviewPrep,
  onSwitchWorkspace,
  onContinueLiveSession,
  careerProfile = null,
  onCareerProfileUpdated,
  onBannerAction,
  onAnswerNow,
  onStopGenerating,
  onAnswerText,
  onShorterAnswer,
  onAskManual,
  onNewChat,
  onSelectThread,
  onRenameThread,
  onTogglePinThread,
  onDeleteThread,
  onToggleTemporaryChat,
  onEditAndResend,
  onClear,
  onStartLiveInterview,
}: Props): JSX.Element {
  const settings = useStore((s) => s.settings);
  const conversationThreads = useStore((s) => s.conversationThreads);
  const conversationMessages = useStore((s) => s.conversationMessages);
  const activeThreadId = useStore((s) => s.activeThreadId);
  const temporaryChat = useStore((s) => s.temporaryChat);
  const clearSessionContext = useStore((s) => s.clearSessionContext);
  const sessionId = useStore((s) => s.sessionId);
  const sessionState = useStore((s) => s.sessionState);
  const sessionContext = useStore((s) => s.sessionContext);
  const setSessionContext = useStore((s) => s.setSessionContext);
  const unlockLiveInterviewContext = useStore((s) => s.unlockLiveInterviewContext);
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
  const activeAnswerDrafts = useStore((s) => s.activeAnswerDrafts);
  const activeDraftIndex = useStore((s) => s.activeDraftIndex);
  const setActiveDraftIndex = useStore((s) => s.setActiveDraftIndex);
  const lastContextStatus = useStore((s) => s.lastContextStatus);
  const lastErrorCategory = useStore((s) => s.lastErrorCategory);
  const audioChannelStatus = useStore((s) => s.audioChannelStatus);
  const error = useStore((s) => s.error);
  const previousAnswers = useStore((s) => s.previousAnswers);
  const activeInterviewSession = useStore((s) => s.activeInterviewSession);
  const interviewBusy = useStore((s) => s.interviewBusy);
  const interviewError = useStore((s) => s.interviewError);
  const interviewConsentRequired = useStore((s) => s.interviewConsentRequired);

  const pendingContinueLiveSession = useStore((s) => s.pendingContinueLiveSession);
  const setPendingContinueLiveSession = useStore((s) => s.setPendingContinueLiveSession);
  const setLiveInterviewRetentionMode = useStore((s) => s.setLiveInterviewRetentionMode);
  const setActiveLiveSessionRecordId = useStore((s) => s.setActiveLiveSessionRecordId);
  const [recapDialogOpen, setRecapDialogOpen] = useState(false);
  const [recapNotes, setRecapNotes] = useState("");
  const [savingRecap, setSavingRecap] = useState(false);
  const proposingInsightRef = useRef(false);
  const micEnabled = settings?.capture?.micEnabled ?? false;
  const systemEnabled = settings?.capture?.systemEnabled ?? false;

  const [manualInput, setManualInput] = useState("");
  const [manualInputSource, setManualInputSource] = useState<"manual" | "voice">("manual");
  const [conversationDictatedText, setConversationDictatedText] =
    useState<PendingDictatedText | null>(null);
  const conversationDictationSeqRef = useRef(0);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [summaryOpenSessionId, setSummaryOpenSessionId] = useState<string | null>(null);
  const [inspectContextOpen, setInspectContextOpen] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [narrowPane, setNarrowPane] = useState<"answer" | "conversation">("answer");
  const [quickInterviewPickerOpen, setQuickInterviewPickerOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 900 : true,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 900px)");
    const onChange = (e: MediaQueryListEvent): void => {
      if (!e.matches) {
        setSidebarOpen(false);
      }
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [interviewLeftTab, setInterviewLeftTab] = useState<"progress" | "dialogue">("progress");
  const [inspectedQuestionId, setInspectedQuestionId] = useState<string | null>(null);

  useEffect(() => {
    setInspectedQuestionId(null);
  }, [activeInterviewSession?.id, activeInterviewSession?.currentQuestionId]);

  useEffect(() => {
    setRecapNotes("");
  }, [sessionContext.liveInterviewContext?.snapshotId, sessionId]);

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
        id: "open-speech-settings",
        label: "Speech recognition (Whisper)",
        description: "Install Local Whisper or choose cloud transcription",
        keywords: ["whisper", "speech", "stt", "transcription", "voice", "dictation"],
        section: "Settings",
        action: () => onOpenSettings("speech"),
      },
      {
        id: "open-tts-settings",
        label: "Speech playback (Read aloud)",
        description: "Configure OS or OpenAI read-aloud voice settings",
        keywords: ["tts", "read aloud", "voice", "speech playback", "speaker"],
        section: "Settings",
        action: () => onOpenSettings("tts"),
      },
      {
        id: "propose-career-insight",
        label: "Propose career insight",
        description: "Queue current answer for Career Memory review",
        keywords: ["career", "memory", "insight", "propose", "save"],
        section: "Career",
        action: async () => {
          if (!answer || proposingInsightRef.current) return;
          proposingInsightRef.current = true;
          try {
            const current = await window.eave.career.get();
            const proposed = proposeCareerMemorySuggestion(current as CareerProfileUnion, {
              category: "achievement",
              title: activeQuestionText.slice(0, 120),
              content: answer.slice(0, 1200),
              sourceType: "conversation",
              sourceLabel: `Session answer (${new Date().toLocaleDateString()})`,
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
            proposingInsightRef.current = false;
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
        id: "switch-workspace",
        label:
          workspace === "conversation"
            ? "Switch to Live Interview workspace"
            : "Switch to Conversation workspace",
        description:
          workspace === "conversation"
            ? "Open Live Interview with CV/role setup and live audio capture"
            : "Return to direct AI Conversation without audio or CV setup",
        keywords: ["switch", "workspace", "conversation", "live", "interview"],
        section: "Workspace",
        action: () =>
          onSwitchWorkspace(workspace === "conversation" ? "live-interview" : "conversation"),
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
      workspace,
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
      onSwitchWorkspace,
      onCareerProfileUpdated,
      copyTranscript,
    ],
  );

  const feedRef = useRef<HTMLDivElement>(null);
  const feedStickRef = useRef(true);
  const answerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null);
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

      // Cmd/Ctrl+B: Toggle conversation sidebar
      if (modKey && (e.key === "b" || e.key === "B")) {
        if (workspace === "conversation" && !activeInterviewSession) {
          e.preventDefault();
          setSidebarOpen((v) => !v);
          return;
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
  }, [answering, hasOtherSpeakerTurn, onAnswerNow, activeInterviewSession, workspace]);

  useEffect(() => {
    const onCommandPalette = (): void => setCommandPaletteOpen(true);
    window.addEventListener("eave:command-palette", onCommandPalette as EventListener);
    return () =>
      window.removeEventListener("eave:command-palette", onCommandPalette as EventListener);
  }, []);

  const ttsPlayback = useTtsPlayback();
  const isInterviewMode = Boolean(activeInterviewSession);
  const isLiveInterviewMode = workspace === "live-interview" && !isInterviewMode;
  const lockedLiveContext =
    isLiveInterviewMode && sessionContext.liveInterviewContext?.locked
      ? sessionContext.liveInterviewContext
      : null;
  const liveSetupRequired = isLiveInterviewMode && !lockedLiveContext;

  const sessionScopeKey = isInterviewMode
    ? `interview:${activeInterviewSession?.id ?? "none"}:${activeInterviewSession?.currentQuestionId ?? "none"}`
    : `conversation:${activeThreadId ?? sessionId ?? "new"}`;

  const pendingVoiceReplyRef = useRef<{ scopeKey: string } | null>(null);
  const pendingVoiceInterviewReplyRef = useRef<{
    sessionId: string;
    prevEvalCount: number;
  } | null>(null);
  const lastInterviewEvalCountRef = useRef<{ sessionId: string; count: number }>({
    sessionId: "",
    count: 0,
  });

  const submitConversationPrompt = useCallback(
    (rawText: string, source: "manual" | "voice"): void => {
      const q = rawText.trim();
      if (!q || answering) return;
      pendingVoiceReplyRef.current = source === "voice" ? { scopeKey: sessionScopeKey } : null;
      setManualInput("");
      setManualInputSource("manual");
      setNarrowPane("answer");
      onAskManual(q);
    },
    [answering, sessionScopeKey, onAskManual],
  );

  const submitInterviewPrompt = useCallback(
    (rawText: string, source: "manual" | "voice"): void => {
      const q = rawText.trim();
      if (!q || !activeInterviewSession || interviewBusy || activeInterviewSession.status !== "active") {
        return;
      }
      pendingVoiceInterviewReplyRef.current =
        source === "voice"
          ? {
              sessionId: activeInterviewSession.id,
              prevEvalCount: activeInterviewSession.evaluations.length,
            }
          : null;
      setManualInput("");
      setManualInputSource("manual");
      void submitCandidateInterviewResponse({
        answerText: q,
        inputSource: source,
      });
    },
    [activeInterviewSession, interviewBusy],
  );

  const dictation = useVoiceDictation({
    settings,
    sessionScopeKey,
    onTranscribed: (spokenText) => {
      if (workspace === "conversation" && !isInterviewMode) {
        setConversationDictatedText({
          id: ++conversationDictationSeqRef.current,
          text: spokenText,
        });
        return;
      }
      setManualInput((prev) => {
        const trimmed = prev.trimEnd();
        return trimmed ? `${trimmed} ${spokenText}` : spokenText;
      });
      setManualInputSource("voice");
      requestAnimationFrame(() => {
        if (isInterviewMode) {
          composerTextareaRef.current?.focus();
        } else {
          composerRef.current?.focus();
        }
      });
    },
    onAutoSubmit: (spokenText) => {
      if (isInterviewMode) {
        submitInterviewPrompt(spokenText, "voice");
      } else {
        submitConversationPrompt(spokenText, "voice");
      }
    },
  });

  useEffect(() => {
    dictation.cancel();
    dictation.clearError();
    pendingVoiceReplyRef.current = null;
    pendingVoiceInterviewReplyRef.current = null;
    ttsController.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, isInterviewMode, activeThreadId]);

  useEffect(() => {
    return () => {
      ttsController.stop();
    };
  }, []);

  const submitManual = (): void => {
    const q = manualInput.trim();
    if (!q) return;
    const sourceForSubmit = manualInputSource;
    if (activeInterviewSession) {
      submitInterviewPrompt(q, sourceForSubmit);
      return;
    }
    submitConversationPrompt(q, sourceForSubmit);
  };

  const interviewAnswerBlocked =
    isInterviewMode &&
    (interviewBusy || activeInterviewSession?.status !== "active");
  const isBusyComposing = isInterviewMode
    ? interviewAnswerBlocked
    : answering || liveSetupRequired;

  const displayedDraftIndex =
    activeDraftIndex !== null &&
    activeDraftIndex >= 0 &&
    activeDraftIndex < activeAnswerDrafts.length
      ? activeDraftIndex
      : Math.max(0, activeAnswerDrafts.length - 1);
  const displayedAnswerText =
    !answering && activeAnswerDrafts.length > 0
      ? (activeAnswerDrafts[displayedDraftIndex]?.text ?? answer)
      : answer;
  const lastAssistantMsg =
    conversationMessages.length > 0 &&
    conversationMessages[conversationMessages.length - 1]?.role === "assistant"
      ? conversationMessages[conversationMessages.length - 1]
      : null;
  const activeAnswerId =
    workspace === "conversation" && lastAssistantMsg
      ? `chat:${lastAssistantMsg.id}`
      : `live:current:${sessionId ?? "none"}:${activeQuestion || focusQuestion || "none"}:${displayedDraftIndex}`;
  const prevAutoReadCompletedRef = useRef<{ answering: boolean; text: string }>({
    answering: false,
    text: "",
  });

  useEffect(() => {
    if (answering || !displayedAnswerText.trim()) {
      ttsController.stopIfActive(activeAnswerId);
    }
  }, [answering, displayedAnswerText, activeAnswerId]);

  // Automatic Conversation read-aloud after streaming completes cleanly.
  useEffect(() => {
    const wasAnswering = prevAutoReadCompletedRef.current.answering;
    prevAutoReadCompletedRef.current = { answering, text: displayedAnswerText };
    if (!wasAnswering || answering) return;

    const pendingVoice = pendingVoiceReplyRef.current;
    pendingVoiceReplyRef.current = null;
    if (answerCancelled || error || !displayedAnswerText.trim()) return;
    if (workspace !== "conversation" || isInterviewMode || listening) return;

    const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(settings?.tts ?? {}) };
    if (!ttsCfg.enabled) return;

    const voiceMatched = Boolean(pendingVoice && pendingVoice.scopeKey === sessionScopeKey);
    const shouldSpeak = ttsCfg.autoRead === true || (voiceMatched && ttsCfg.autoReadVoiceReplies !== false);
    if (shouldSpeak) {
      void ttsController
        .play(activeAnswerId, displayedAnswerText, settings, { sessionKey: sessionScopeKey })
        .catch(() => undefined);
    }
  }, [
    answering,
    answerCancelled,
    error,
    displayedAnswerText,
    workspace,
    isInterviewMode,
    listening,
    settings,
    activeAnswerId,
    sessionScopeKey,
  ]);

  // Automatic Interview Prep evaluation read-aloud when voice answers complete evaluation cleanly.
  useEffect(() => {
    if (!activeInterviewSession) {
      lastInterviewEvalCountRef.current = { sessionId: "", count: 0 };
      pendingVoiceInterviewReplyRef.current = null;
      return;
    }

    const curCount = activeInterviewSession.evaluations.length;
    const prevRec = lastInterviewEvalCountRef.current;
    if (prevRec.sessionId !== activeInterviewSession.id) {
      lastInterviewEvalCountRef.current = { sessionId: activeInterviewSession.id, count: curCount };
      return;
    }

    if (curCount <= prevRec.count || interviewBusy) return;
    lastInterviewEvalCountRef.current = { sessionId: activeInterviewSession.id, count: curCount };

    const pending = pendingVoiceInterviewReplyRef.current;
    pendingVoiceInterviewReplyRef.current = null;

    if (
      interviewError ||
      activeInterviewSession.status === "paused" ||
      activeInterviewSession.status === "interrupted" ||
      listening
    ) {
      return;
    }

    const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(settings?.tts ?? {}) };
    if (!ttsCfg.enabled) return;

    const voiceMatched = Boolean(
      pending && pending.sessionId === activeInterviewSession.id && curCount > pending.prevEvalCount,
    );
    const shouldSpeak =
      ttsCfg.autoRead === true || (voiceMatched && ttsCfg.autoReadVoiceReplies !== false);
    if (!shouldSpeak) return;

    const latestEval = activeInterviewSession.evaluations[curCount - 1];
    if (!latestEval) return;
    const nextQ =
      activeInterviewSession.status === "active"
        ? activeInterviewSession.questions.find(
            (q) => q.id === activeInterviewSession.currentQuestionId,
          )
        : undefined;

    const spokenParts = [
      `Score ${latestEval.score} out of 10.`,
      latestEval.earnedMarks,
      latestEval.deductionReason ? `To improve: ${latestEval.deductionReason}` : "",
      latestEval.feedback,
      nextQ ? `Next question: ${nextQ.promptText}` : "",
    ]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ");

    if (!spokenParts) return;
    void ttsController
      .play(`interview:feedback:${latestEval.id}`, spokenParts, settings, {
        sessionKey: `interview:${activeInterviewSession.id}`,
      })
      .catch(() => undefined);
  }, [activeInterviewSession, interviewBusy, interviewError, listening, settings]);

  const handleLockLiveSnapshot = useCallback(
    (
      snapshot: LiveInterviewContextSnapshot,
      startAudio: boolean,
      retentionMode: LiveInterviewRetentionMode,
      parentSessionId?: string,
    ): void => {
      const recordId = `lisess_${snapshot.snapshotId.replace(/^lis_/, "")}`;
      setLiveInterviewRetentionMode(retentionMode);
      setActiveLiveSessionRecordId(recordId);
      setPendingContinueLiveSession(null);
      setSessionContext({
        focus: snapshot.company
          ? `${snapshot.roleTitle} at ${snapshot.company}`
          : snapshot.roleTitle,
        instructions: snapshot.instructions ?? "",
        sourceCvVersionId: snapshot.cvVersionId,
        sourceCvName: snapshot.cvVersionName,
        sourcePrepId: snapshot.prepPackId ?? "",
        liveInterviewContext: snapshot,
      });
      void persistLiveInterviewSessionState({
        snapshot,
        status: "active",
        parentSessionId,
        overrideRecordId: recordId,
        overrideRetentionMode: retentionMode,
      }).then((updated) => {
        if (updated) onCareerProfileUpdated?.(updated);
      });
      setInspectContextOpen(false);
      feedback.success(
        `Locked Live Interview context: ${snapshot.roleTitle} (${snapshot.cvVersionName})`,
        "live-interview:locked",
      );
      if (startAudio) {
        void onStartLiveInterview?.();
      }
    },
    [
      onStartLiveInterview,
      setSessionContext,
      setLiveInterviewRetentionMode,
      setActiveLiveSessionRecordId,
      setPendingContinueLiveSession,
      onCareerProfileUpdated,
    ],
  );

  const handleSaveRecap = useCallback(async (): Promise<void> => {
    const snapshot = sessionContext.liveInterviewContext;
    if (!snapshot?.locked) return;
    setSavingRecap(true);
    try {
      const st = useStore.getState();
      const questions = st.transcript
        .filter((t) => t.speaker === "them" || t.source === "manual")
        .slice(-10)
        .map((q) => q.text.slice(0, 280));
      const firstLineOf = (raw: string): string =>
        raw.split(/\r?\n/)[0]?.trim() || "";
      const answerPoints = [
        firstLineOf(st.answer),
        ...st.previousAnswers.slice(0, 6).map((a) => firstLineOf(a.text)),
      ].filter(Boolean);
      const talkingPoints = Array.from(new Set(answerPoints)).slice(0, 6);
      const summaryParts: string[] = [];
      if (st.rollingSummary?.sections.objective) {
        summaryParts.push(st.rollingSummary.sections.objective);
      }
      if (st.rollingSummary?.sections.establishedFacts?.length) {
        summaryParts.push(
          `Key points: ${st.rollingSummary.sections.establishedFacts.slice(0, 4).join("; ")}`,
        );
      }
      if (st.rollingSummary?.sections.nextSteps?.length) {
        summaryParts.push(
          `Next steps: ${st.rollingSummary.sections.nextSteps.slice(0, 4).join("; ")}`,
        );
      }
      const rollingSummaryText = summaryParts.join("\n").slice(0, 1_600);
      const updated = await persistLiveInterviewSessionState({
        snapshot,
        status: listening ? "active" : "completed",
        overrideRetentionMode:
          st.liveInterviewRetentionMode === "full-transcript"
            ? "full-transcript"
            : "recap-and-summary",
        savedRecap: {
          objective: snapshot.company
            ? `${snapshot.roleTitle} @ ${snapshot.company}`
            : snapshot.roleTitle,
          keyQuestions: questions,
          suggestedTalkingPoints: talkingPoints,
          followUpNotes: recapNotes.trim().slice(0, 2_000),
          ...(rollingSummaryText ? { rollingSummary: rollingSummaryText } : {}),
          savedAt: Date.now(),
        },
      });
      if (!updated) {
        feedback.toast("Could not save interview recap. Check local storage permissions and try again.", {
          tone: "error",
        });
        return;
      }
      onCareerProfileUpdated?.(updated);
      setRecapDialogOpen(false);
      feedback.success("Saved post-interview recap to Interview Prep history", "live-interview:recap");
    } catch (err) {
      feedback.toast(
        err instanceof Error ? err.message : "Could not save interview recap.",
        { tone: "error" },
      );
    } finally {
      setSavingRecap(false);
    }
  }, [sessionContext.liveInterviewContext, listening, recapNotes, onCareerProfileUpdated]);

  const handleResumeInterruptedPractice = useCallback(
    async (sessionId: string): Promise<void> => {
      const gen = useStore.getState().sessionGeneration;
      const res = await window.eave.interview.resume({
        sessionId,
        sessionGeneration: gen,
      });
      if (res.ok && res.session) {
        if (res.career) onCareerProfileUpdated?.(res.career);
        useStore.getState().setActiveInterviewSession(res.session);
        feedback.info(`Resumed practice interview: ${res.session.roleTitle}`, "interview:resumed");
      } else {
        feedback.error(res.message || "Could not resume interrupted practice session.");
      }
    },
    [onCareerProfileUpdated],
  );

  const handleContinueLiveFromRecovery = useCallback(
    (record: LiveInterviewSessionRecord): void => {
      if (onContinueLiveSession) {
        onContinueLiveSession(record);
        return;
      }
      setPendingContinueLiveSession(record);
      unlockLiveInterviewContext();
      onSwitchWorkspace("live-interview");
    },
    [
      onContinueLiveSession,
      setPendingContinueLiveSession,
      unlockLiveInterviewContext,
      onSwitchWorkspace,
    ],
  );

  const handleConsentRetry = useCallback((): void => {
    if (!activeQuestion && !latestCandidateText) return;
    if (sessionContext.liveInterviewContext) {
      setSessionContext({
        liveInterviewContext: {
          ...sessionContext.liveInterviewContext,
          externalAiConsented: true,
        },
      });
    }
    const q = activeQuestion || focusQuestion || latestCandidateText;
    onAnswerText(q, {
      focusRole: activeFocusRole,
      focusSource: activeFocusSource,
      action: "answer",
      userConfirmedExternalSend: true,
    });
  }, [
    activeFocusRole,
    activeFocusSource,
    activeQuestion,
    focusQuestion,
    latestCandidateText,
    onAnswerText,
    sessionContext.liveInterviewContext,
    setSessionContext,
  ]);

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
  const composerBorderClass = isActiveRecordingPhase(dictation.phase)
    ? "border-state-error-border ring-1 ring-state-error-soft"
    : dictation.phase === "transcribing" ||
        dictation.phase === "submitting" ||
        dictation.phase === "requesting"
      ? "border-accent-border"
      : "border-line focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft";

  const renderPlaybackStrip = (): JSX.Element | null => {
    if (workspace !== "conversation" && !isInterviewMode) return null;
    if (ttsPlayback.isPreview) return null;
    if (
      ttsPlayback.status !== "playing" &&
      ttsPlayback.status !== "paused" &&
      ttsPlayback.status !== "loading"
    ) {
      return null;
    }

    const isPaused = ttsPlayback.status === "paused";
    const isLoading = ttsPlayback.status === "loading";
    return (
      <div
        data-testid="tts-playback-strip"
        role="region"
        aria-label="Speech playback status"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-subtle bg-bg-surface px-3 py-1.5 shadow-xs"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Volume2
            size={14}
            className={isPaused ? "text-ink-muted shrink-0" : "text-accent-text shrink-0"}
            aria-hidden="true"
          />
          <span className="truncate font-caption1 font-medium text-ink-primary">
            {isLoading
              ? "Preparing natural voice…"
              : isPaused
                ? "Reading paused"
                : "Reading response aloud"}
          </span>
          {ttsPlayback.totalChunks > 1 && (
            <span className="font-caption2 tabular-nums text-ink-muted shrink-0">
              {ttsPlayback.chunkIndex + 1}/{ttsPlayback.totalChunks}
            </span>
          )}
          {ttsPlayback.fallbackNotice && (
            <span
              className="rounded-full bg-state-warning-soft px-2 py-0.5 font-caption2 text-state-warning"
              title={ttsPlayback.fallbackNotice}
            >
              Fallback voice
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isPaused ? (
            <Button
              variant="secondary"
              size="xs"
              onClick={() => void ttsController.resume()}
              aria-label="Resume reading"
            >
              <Play size={11} aria-hidden="true" />
              <span>Resume</span>
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void ttsController.pause()}
              aria-label="Pause reading"
            >
              <Pause size={11} aria-hidden="true" />
              <span>Pause</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            onClick={() => void ttsController.replay()}
            aria-label="Replay reading"
          >
            <RotateCcw size={11} aria-hidden="true" />
            <span>Replay</span>
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => ttsController.stop()}
            aria-label="Stop reading"
          >
            <Square size={10} className="fill-current" aria-hidden="true" />
            <span>Stop</span>
          </Button>
          {dictation.phase === "idle" && !listening && (
            <Button
              variant="secondary"
              size="xs"
              onClick={() => void dictation.startRecording()}
              aria-label="Interrupt and speak"
            >
              <Mic size={11} aria-hidden="true" />
              <span>Speak</span>
            </Button>
          )}
        </div>
      </div>
    );
  };

  const renderDictationError = (): JSX.Element | null => {
    if ((workspace !== "conversation" && !isInterviewMode) || !dictation.error) return null;
    return (
      <Notice
        tone="warning"
        compact
        message={dictation.error.message}
        action={
          <div className="flex items-center gap-1">
            {dictation.error.actionKind === "open-speech-settings" && (
              <Button variant="secondary" size="xs" onClick={() => onOpenSettings("speech")}>
                Speech settings
              </Button>
            )}
            {dictation.error.actionKind === "open-audio-settings" && (
              <Button variant="secondary" size="xs" onClick={() => onOpenSettings("audio")}>
                Audio settings
              </Button>
            )}
            <Button variant="ghost" size="xs" onClick={dictation.clearError}>
              Dismiss
            </Button>
          </div>
        }
      />
    );
  };

  const renderInlineDictationStatus = (inlineCompact = false): JSX.Element | null => {
    if ((workspace !== "conversation" && !isInterviewMode) || dictation.phase === "idle") {
      return null;
    }
    const secs = Math.floor(dictation.elapsedMs / 1000);
    const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    const autoSubmitOnPause = settings?.tts?.autoSubmitOnPause !== false;

    if (isActiveRecordingPhase(dictation.phase)) {
      const phaseLabel =
        dictation.phase === "waiting_pause"
          ? autoSubmitOnPause
            ? "Pause detected — sending…"
            : "Paused"
          : dictation.phase === "speaking"
            ? "Listening…"
            : autoSubmitOnPause
              ? "Listening — speak naturally"
              : "Listening";

      return (
        <div
          data-testid="dictation-status-bar"
          role="status"
          aria-live="polite"
          className="flex min-w-0 flex-1 flex-col gap-1"
        >
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-4 items-center gap-[2.5px]" aria-hidden="true">
                {[0.45, 0.9, 1.0, 0.72, 0.4].map((mult, i) => (
                  <span
                    key={i}
                    className={`w-[2px] rounded-full transition-[height] duration-100 ease-out ${
                      dictation.phase === "speaking"
                        ? "bg-state-error opacity-95"
                        : "bg-accent opacity-75"
                    }`}
                    style={{ height: `${Math.round(4 + Math.min(1, dictation.level * mult) * 11)}px` }}
                  />
                ))}
              </span>
              <span className="font-caption1 tabular-nums text-ink-secondary">{clock}</span>
              {!inlineCompact && (
                <span className="truncate font-caption1 text-ink-secondary">{phaseLabel}</span>
              )}
              {!inlineCompact && dictation.partialTranscript && (
                <span className="hidden truncate font-caption2 italic text-ink-muted sm:inline">
                  “{dictation.partialTranscript}”
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="dictation-send-now-button"
                onClick={() => void dictation.stopAndSubmitNow()}
                aria-label="Send voice message now"
                title="Send voice message immediately"
                className={`inline-flex h-6 items-center gap-1 rounded-full border border-accent-border bg-accent-tint px-2 font-caption2 font-medium text-accent-text transition-colors hover:bg-accent hover:text-accent-fg ${FOCUS_RING}`}
              >
                <ArrowUp size={11} strokeWidth={2.2} />
                <span>Send now</span>
              </button>
              <button
                type="button"
                data-testid="dictation-cancel-button"
                onClick={dictation.cancel}
                aria-label="Cancel recording"
                title="Cancel recording (Esc)"
                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
              >
                <X size={13} strokeWidth={1.8} />
              </button>
            </div>
          </div>
          {autoSubmitOnPause && dictation.phase === "waiting_pause" && dictation.pauseProgress > 0 && (
            <div
              data-testid="dictation-pause-progress"
              className="h-[2px] w-full overflow-hidden rounded-full bg-bg-subtle"
              aria-hidden="true"
            >
              <div
                className="h-full bg-accent transition-[width] duration-75"
                style={{ width: `${Math.round(dictation.pauseProgress * 100)}%` }}
              />
            </div>
          )}
        </div>
      );
    }

    const busyLabel =
      dictation.phase === "submitting"
        ? "Sending…"
        : dictation.phase === "transcribing"
          ? "Transcribing…"
          : "Starting mic…";

    return (
      <div
        data-testid="dictation-status-bar"
        role="status"
        aria-live="polite"
        className="flex min-w-0 flex-1 items-center justify-between gap-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Spinner size={12} />
          <span className="truncate font-caption1 text-accent-text">{busyLabel}</span>
        </div>
        <button
          type="button"
          data-testid="dictation-cancel-button"
          onClick={dictation.cancel}
          aria-label="Cancel recording"
          title="Cancel (Esc)"
          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
        >
          <X size={13} strokeWidth={1.8} />
        </button>
      </div>
    );
  };

  const renderMicButton = (testId: string): JSX.Element | null => {
    if (workspace !== "conversation" && !isInterviewMode) return null;
    const isRecording = isActiveRecordingPhase(dictation.phase);
    const isBusyVoice =
      dictation.phase === "requesting" ||
      dictation.phase === "transcribing" ||
      dictation.phase === "submitting";
    const micDisabled =
      listening ||
      isBusyVoice ||
      (isInterviewMode && activeInterviewSession?.status !== "active") ||
      (!isRecording && isBusyComposing);

    const title = listening
      ? "Stop Live listening first to dictate here"
      : isRecording
        ? "Finish speaking & process"
        : isBusyVoice
          ? "Processing speech…"
          : "Speak naturally (microphone)";

    const stateClass = isBusyVoice
      ? "border-accent-border bg-accent-tint text-accent-text"
      : isRecording
        ? "border-state-error-border bg-state-error-soft text-state-error hover:border-state-error animate-rec-ring"
        : "border-transparent bg-transparent text-ink-secondary hover:bg-bg-hover hover:text-ink-primary";

    return (
      <button
        type="button"
        data-testid={testId}
        disabled={micDisabled}
        onClick={() => {
          if (isRecording) {
            void dictation.stopAndTranscribe();
          } else {
            void dictation.startRecording();
          }
        }}
        aria-label={
          isRecording
            ? "Stop voice recording"
            : isBusyVoice
              ? "Processing voice input"
              : "Record voice input"
        }
        aria-pressed={isRecording}
        title={title}
        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-[background-color,border-color,color,transform,box-shadow] duration-150 active:scale-[0.94] disabled:pointer-events-none disabled:opacity-40 ${FOCUS_RING} ${stateClass}`}
      >
        {isBusyVoice ? (
          <Spinner size={13} />
        ) : isRecording ? (
          <span className="block h-2 w-2 rounded-[2px] bg-current" aria-hidden="true" />
        ) : (
          <Mic size={15} strokeWidth={1.75} />
        )}
      </button>
    );
  };

  const renderTranscriptItem = useCallback(
    (entry: TranscriptEntry, idx: number) => (
      <TranscriptRow
        entry={entry}
        isActiveQuestion={idx === activeQuestionIndex}
        isLiveInterview={isLiveInterviewMode}
        answering={answering}
        modKey={modKey}
        onAnswerText={onAnswerText}
      />
    ),
    [activeQuestionIndex, isLiveInterviewMode, answering, modKey, onAnswerText],
  );
  const transcriptItemKey = useCallback((entry: TranscriptEntry) => entry.id, []);

  return (
    <div className="flex h-full flex-col bg-bg-app">
      <BannerStack onAction={onBannerAction} />

      <StartupRecoveryBanner
        workspace={workspace}
        career={careerProfile}
        onContinueLiveSession={handleContinueLiveFromRecovery}
        onResumePracticeSession={handleResumeInterruptedPractice}
        onOpenInterviewHistory={() => {
          if (onOpenInterviewPrep) onOpenInterviewPrep();
          else onOpenCareer();
        }}
        onOpenCvStudio={(draftId) => {
          if (onOpenCvStudio) onOpenCvStudio(draftId);
          else onOpenCareer();
        }}
        onRetryCvImport={onRetryCvImport}
        onCareerUpdated={(next) => onCareerProfileUpdated?.(next)}
      />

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

      {workspace === "conversation" && !isInterviewMode ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <ConversationSidebar
            open={sidebarOpen}
            onCloseMobile={() => {
              if (typeof window !== "undefined" && window.innerWidth < 900) {
                setSidebarOpen(false);
              }
            }}
            onToggleCollapse={() => setSidebarOpen((v) => !v)}
            threads={conversationThreads}
            activeThreadId={activeThreadId}
            temporaryChat={temporaryChat}
            busy={answering}
            onNewChat={() => (onNewChat ? onNewChat() : onClear())}
            onSelectThread={(threadId) => onSelectThread?.(threadId)}
            onRenameThread={(threadId, newTitle) =>
              onRenameThread?.(threadId, newTitle)
            }
            onTogglePinThread={(threadId, pinned) =>
              onTogglePinThread?.(threadId, pinned)
            }
            onDeleteThread={(threadId) => onDeleteThread?.(threadId)}
          />
          <ConversationChatView
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onNewChat={() => (onNewChat ? onNewChat() : onClear())}
            onToggleTemporaryChat={() => onToggleTemporaryChat?.()}
            onRenameActiveThread={(newTitle) => {
              if (activeThreadId && onRenameThread) {
                return onRenameThread(activeThreadId, newTitle);
              }
            }}
            aiConfigured={aiConfigured}
            aiConnectionFailed={aiConnectionFailed}
            aiReason={aiReason}
            modKey={modKey}
            pendingDictatedText={conversationDictatedText}
            dictationPhase={dictation.phase}
            dictationErrorNode={renderDictationError()}
            inlineDictationStatusNode={renderInlineDictationStatus(false)}
            micButtonNode={renderMicButton("conversation-mic-button")}
            playbackBannerNode={renderPlaybackStrip()}
            activeSessionKey={sessionScopeKey}
            composerBorderClass={composerBorderClass}
            onSubmitPrompt={submitConversationPrompt}
            onStopGenerating={onStopGenerating}
            onAskManual={onAskManual}
            onAnswerText={onAnswerText}
            onShorterAnswer={onShorterAnswer}
            onEditAndResend={(userMsgIndex, editedText) =>
              onEditAndResend?.(userMsgIndex, editedText)
            }
            onConsentRetry={handleConsentRetry}
            onOpenSettings={(sec) => onOpenSettings(sec)}
            onOpenCareer={onOpenCareer}
            onSwitchToLiveInterview={() => onSwitchWorkspace("live-interview")}
            onStartQuickPractice={() => setQuickInterviewPickerOpen(true)}
            sessionContext={sessionContext}
            onClearSessionContext={clearSessionContext}
            lastContextStatus={lastContextStatus}
            onCareerProfileUpdated={onCareerProfileUpdated}
          />
        </div>
      ) : liveSetupRequired && settings ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <LiveInterviewSetupPanel
            settings={settings}
            aiConfigured={aiConfigured}
            continueSession={pendingContinueLiveSession}
            onDismissContinueSession={() => setPendingContinueLiveSession(null)}
            onLockSnapshot={handleLockLiveSnapshot}
            onOpenCareer={onOpenCareer}
            onOpenSettings={onOpenSettings}
            onStartQuickPractice={() => setQuickInterviewPickerOpen(true)}
          />
        </div>
      ) : (
        <>
          {/* Compact responsive pane switcher (< 860px) so neither pane crushes below desktop width */}
          <div
            role="tablist"
            aria-label="Workspace panes"
            className="flex shrink-0 items-center gap-1 border-b border-line-subtle bg-bg-app px-3 py-1.5 min-[860px]:hidden"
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

          {/* Main two-pane workspace at >= 860px, tabbed single-pane below */}
          <div className="grid min-h-0 flex-1 grid-cols-1 min-[860px]:grid-cols-[minmax(280px,3.6fr)_minmax(0,8.4fr)] xl:grid-cols-[minmax(320px,3.6fr)_minmax(0,8.4fr)]">
        {/* Left Pane: Conversation Transcript + Manual Composer */}
        <section
          aria-label="Conversation"
          className={`relative min-h-0 flex-col border-line-subtle bg-bg-app min-[860px]:flex min-[860px]:border-r ${
            narrowPane === "conversation" ? "flex" : "hidden"
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3.5">
            <div className="flex min-w-0 items-center gap-2">
              {isInterviewMode ? (
                <SegmentedControl
                  ariaLabel="Interview panel view"
                  size="sm"
                  value={interviewLeftTab}
                  onChange={(v) => setInterviewLeftTab(v === "dialogue" ? "dialogue" : "progress")}
                  options={[
                    { value: "progress", label: "Progress" },
                    { value: "dialogue", label: "Dialogue" },
                  ]}
                />
              ) : (
                <h2 className="shrink-0 font-caption1 font-medium text-ink-muted">
                  Conversation
                </h2>
              )}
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

          {!isInterviewMode && isLiveInterviewMode && lockedLiveContext && (
            <div className="mx-4 mb-2 rounded-md border border-accent-border bg-bg-subtle px-2.5 py-2 font-caption2 text-ink-secondary">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded bg-accent-tint px-1.5 py-0.5 font-medium text-accent-text">
                      <ShieldCheck size={11} strokeWidth={ICON_STROKE} />
                      <span>Locked</span>
                    </span>
                    <span className="truncate font-medium text-ink-primary">
                      {lockedLiveContext.roleTitle}
                      {lockedLiveContext.company ? ` @ ${lockedLiveContext.company}` : ""}
                    </span>
                    <span className="truncate rounded bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      CV: {lockedLiveContext.cvVersionName}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
                    <span>
                      {lockedLiveContext.verifiedCandidateFacts.length} verified records
                      {lockedLiveContext.excludedUnverifiedCount > 0
                        ? ` · ${lockedLiveContext.excludedUnverifiedCount} unverified excluded`
                        : ""}
                    </span>
                    {listening && audioChannelStatus && !audioChannelStatus.systemActive && (
                      <span className="text-state-warning">
                        · Call audio off (mic/manual only)
                      </span>
                    )}
                    {lastContextStatus &&
                      (lastContextStatus.careerReducedOrOmitted ||
                        lastContextStatus.truncatedSections.length > 0) && (
                        <span
                          className="text-state-warning"
                          title={lastContextStatus.warnings.join(" ")}
                        >
                          · Budget trimmed ({lastContextStatus.truncatedSections.join(", ") || "context"})
                        </span>
                      )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setRecapDialogOpen(true)}
                    title="Save post-interview recap notes locally (no audio saved)"
                  >
                    <span>Save Recap</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setInspectContextOpen((v) => !v)}
                  >
                    <Eye size={12} strokeWidth={ICON_STROKE} />
                    <span>{inspectContextOpen ? "Hide" : "Inspect"}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={answering}
                    onClick={() => {
                      setInspectContextOpen(false);
                      unlockLiveInterviewContext();
                      if (sessionState === "active") {
                        onClear();
                      }
                    }}
                    title="Unlock Live Interview setup to change CV, role, or job description"
                  >
                    <Edit size={12} strokeWidth={ICON_STROKE} />
                    <span>Edit setup</span>
                  </Button>
                </div>
              </div>
              {inspectContextOpen && (
                <div className="mt-2 space-y-1 border-t border-line-subtle pt-2 font-caption2 text-ink-secondary">
                  <div>
                    <span className="font-medium text-ink-primary">Format:</span>{" "}
                    {lockedLiveContext.cvContentFormat === "markdown-text"
                      ? `Markdown/extracted text (${lockedLiveContext.cvExtractionQuality})`
                      : "Verified Career Memory only"}
                  </div>
                  {lockedLiveContext.assessmentAreas.length > 0 && (
                    <div>
                      <span className="font-medium text-ink-primary">Focus areas:</span>{" "}
                      {lockedLiveContext.assessmentAreas.join(", ")}
                    </div>
                  )}
                  <div className="line-clamp-3">
                    <span className="font-medium text-ink-primary">JD excerpt:</span>{" "}
                    {lockedLiveContext.jobDescription}
                  </div>
                </div>
              )}
            </div>
          )}

          {!isInterviewMode && !lockedLiveContext && hasSessionFocus && (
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
              interviewLeftTab === "progress" ? (
                <InterviewProgressRail
                  session={activeInterviewSession}
                  inspectedQuestionId={inspectedQuestionId}
                  onSelectQuestion={(qid) => setInspectedQuestionId(qid)}
                />
              ) : (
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
              )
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
            {renderDictationError()}
            {renderPlaybackStrip()}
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
            <div
              className={`flex gap-2 rounded-lg border bg-bg-surface pl-3.5 pr-2 transition-[border-color,box-shadow,background-color] duration-200 ${composerBorderClass} ${
                isInterviewMode ? "items-end py-2" : "items-center py-1"
              }`}
            >
              <label htmlFor="prompt-input" className="visually-hidden">
                {isInterviewMode ? "Type your interview answer" : "Ask Eave a question"}
              </label>
              {isInterviewMode ? (
                <div className="min-w-0 flex-1 space-y-1">
                  <textarea
                    ref={composerTextareaRef}
                    id="prompt-input"
                    name="prompt"
                    rows={3}
                    maxLength={8000}
                    autoComplete="off"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      if (!e.target.value.trim()) setManualInputSource("manual");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        e.preventDefault();
                        submitManual();
                      }
                    }}
                    disabled={isBusyComposing}
                    placeholder={
                      activeInterviewSession?.status === "paused" ||
                      activeInterviewSession?.status === "interrupted"
                        ? "Interview paused — click Resume to answer…"
                        : activeInterviewSession?.status === "completed"
                          ? "Interview completed"
                          : "Type your interview answer…"
                    }
                    className="min-h-[68px] max-h-40 w-full min-w-0 resize-y bg-transparent font-body leading-relaxed text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
                  />
                  {(dictation.phase !== "idle" || manualInput.length > 0) && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="min-w-0 flex-1">
                        {renderInlineDictationStatus(false)}
                      </div>
                      {manualInput.length > 0 && (
                        <div className="shrink-0 font-caption2 tabular-nums text-ink-muted">
                          {manualInput.length.toLocaleString()} / 8,000
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : dictation.phase !== "idle" && !manualInput ? (
                <div className="flex h-7 min-w-0 flex-1 items-center animate-fade-in">
                  {renderInlineDictationStatus(false)}
                </div>
              ) : (
                <>
                  <input
                    ref={composerRef}
                    id="prompt-input"
                    name="prompt"
                    type="text"
                    autoComplete="off"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      if (!e.target.value.trim()) setManualInputSource("manual");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        e.preventDefault();
                        submitManual();
                      }
                    }}
                    disabled={isBusyComposing}
                    placeholder={
                      liveSetupRequired
                        ? "Complete Live Interview setup to ask questions…"
                        : "Ask a question…"
                    }
                    className="h-7 min-w-0 flex-1 bg-transparent font-body text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
                  />
                  {dictation.phase !== "idle" && (
                    <div className="shrink-0">{renderInlineDictationStatus(true)}</div>
                  )}
                </>
              )}
              {renderMicButton("conversation-mic-button")}
              <IconButton
                size="xs"
                variant="primary"
                rounded="full"
                disabled={!manualInput.trim() || isBusyComposing || dictation.phase !== "idle"}
                onClick={submitManual}
                aria-label={isInterviewMode ? "Submit interview answer" : "Send question"}
                title={isInterviewMode ? "Submit answer (Enter)" : "Send question (Enter)"}
                className="h-7 w-7 shrink-0"
              >
                {isBusyComposing ? <Spinner size={13} /> : <ArrowUp size={15} strokeWidth={1.9} />}
              </IconButton>
            </div>
          </div>
        </section>

        {/* Right Pane: Suggested Answer Workspace */}
        <section
          aria-label="Suggested answer"
          className={`min-h-0 flex-col bg-bg-app min-[860px]:flex ${
            narrowPane === "answer" ? "flex" : "hidden"
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-3.5 sm:px-6 min-[860px]:px-7">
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
              inspectedQuestionId={inspectedQuestionId}
              onClearInspect={() => setInspectedQuestionId(null)}
              onOpenInterviewPrep={() => {
                if (onOpenInterviewPrep) onOpenInterviewPrep();
                else onOpenCareer();
              }}
              onOpenSettings={() => onOpenSettings("ai")}
              onOpenTtsSettings={() => onOpenSettings("tts")}
            />
          ) : (
            <>
          {/* Scrollable Answer Column */}
          <div
            ref={answerRef}
            className="scroll-panel min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-2 sm:px-6 min-[860px]:px-7"
          >
            {answer || answering || answerCancelled || Boolean(error) || previousAnswers.length > 0 ? (
              <div className="max-w-[78ch] pt-0.5">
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
                ) : displayedAnswerText ? (
                  <div>
                    <AnswerMarkdown
                      content={displayedAnswerText}
                      streaming={answering}
                      className="font-body"
                    />

                    {!answering && activeAnswerDrafts.length > 1 && (
                      <div
                        className="mt-3 flex flex-wrap items-center gap-1.5"
                        aria-label="Answer draft versions"
                      >
                        <span className="font-caption2 text-ink-muted">Drafts:</span>
                        {activeAnswerDrafts.map((d, idx) => {
                          const selected = idx === displayedDraftIndex;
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
                              onClick={() => setActiveDraftIndex(idx)}
                              className={`rounded-full px-2 py-0.5 font-caption2 transition-colors ${FOCUS_RING} ${
                                selected
                                  ? "bg-accent-tint font-medium text-accent-text"
                                  : "bg-bg-subtle text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                              }`}
                            >
                              v{idx + 1} · {label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {!answering && (
                      <div className="mt-5 flex flex-wrap items-center gap-1.5">
                        <SpeakControls
                          id={activeAnswerId}
                          text={displayedAnswerText}
                          onOpenTtsSettings={() => onOpenSettings("tts")}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void copyText(displayedAnswerText, "Copied")}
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
                                  previousAnswer: displayedAnswerText,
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
                                  previousAnswer: displayedAnswerText,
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
                                if (proposingInsightRef.current) return;
                                proposingInsightRef.current = true;
                                try {
                                  const current = await window.eave.career.get();
                                  const proposed = proposeCareerMemorySuggestion(
                                    current as CareerProfileUnion,
                                    {
                                      category: "achievement",
                                      title: activeQuestionText.slice(0, 120),
                                      content: displayedAnswerText.slice(0, 1200),
                                      sourceType: "conversation",
                                      sourceLabel: `Session answer (${new Date().toLocaleDateString()})`,
                                    },
                                  );
                                  if (proposed.suggestion) {
                                    const saved = await window.eave.career.save(proposed.profile);
                                    onCareerProfileUpdated?.(saved);
                                    feedback.toast("Proposed for Career Memory review (not auto-saved)", {
                                      tone: "info",
                                    });
                                  } else {
                                    feedback.toast("Already queued or contains restricted tokens", {
                                      tone: "warning",
                                    });
                                  }
                                } catch (err) {
                                  feedback.toast(
                                    err instanceof Error ? err.message : "Could not propose career insight",
                                    { tone: "error" },
                                  );
                                } finally {
                                  proposingInsightRef.current = false;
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        {lastErrorCategory === "consent-required" && activeQuestionText ? (
                          <Button variant="primary" size="sm" onClick={handleConsentRetry}>
                            Allow for this session &amp; retry
                          </Button>
                        ) : activeQuestionText ? (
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
                        ) : null}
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
                          onOpenTtsSettings={() => onOpenSettings("tts")}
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
              /* Calm minimal empty state — workspace-aware copy and direct switch shortcut */
              <div className="mx-auto flex h-full w-full max-w-[540px] flex-col justify-center pb-8">
                <EmptyState
                  icon={<EaveMark size={20} />}
                  title={
                    workspace === "conversation"
                      ? "Ask Eave anything."
                      : "Ready for your live interview."
                  }
                  description={
                    workspace === "conversation"
                      ? "Direct AI conversation — type a question or use the microphone below. No CV or call setup needed."
                      : "Click Start listening to capture interview audio, or type a question below."
                  }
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        {lastErrorCategory === "consent-required" && activeQuestionText ? (
                          <Button variant="primary" size="sm" onClick={handleConsentRetry}>
                            Allow for this session &amp; retry
                          </Button>
                        ) : activeQuestionText ? (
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
                        ) : null}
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
                    {workspace === "conversation" && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => onSwitchWorkspace("live-interview")}
                      >
                        Switch to Live Interview
                      </Button>
                    )}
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
            </>
          )}

          {/* Mobile/compact persistent manual composer when viewing Answer tab < 860px */}
          <div className="shrink-0 space-y-1.5 border-t border-line-subtle px-4 py-2.5 min-[860px]:hidden">
            {renderDictationError()}
            {renderPlaybackStrip()}
            <div
              className={`flex gap-2 rounded-lg border bg-bg-surface pl-3 pr-2 transition-[border-color,box-shadow,background-color] duration-200 ${composerBorderClass} ${
                isInterviewMode ? "items-end py-2" : "items-center py-1"
              }`}
            >
              <label htmlFor="prompt-input-compact" className="visually-hidden">
                {isInterviewMode ? "Type your interview answer" : "Ask Eave a question"}
              </label>
              {isInterviewMode ? (
                <div className="min-w-0 flex-1 space-y-1">
                  <textarea
                    id="prompt-input-compact"
                    name="prompt-compact"
                    rows={2}
                    maxLength={8000}
                    autoComplete="off"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      if (!e.target.value.trim()) setManualInputSource("manual");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        e.preventDefault();
                        submitManual();
                      }
                    }}
                    disabled={isBusyComposing}
                    placeholder={
                      activeInterviewSession?.status === "paused" ||
                      activeInterviewSession?.status === "interrupted"
                        ? "Interview paused — click Resume to answer…"
                        : activeInterviewSession?.status === "completed"
                          ? "Interview completed"
                          : "Type your interview answer…"
                    }
                    className="min-h-[52px] max-h-32 w-full min-w-0 resize-y bg-transparent font-body leading-relaxed text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
                  />
                  {(dictation.phase !== "idle" || manualInput.length > 0) && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="min-w-0 flex-1">
                        {renderInlineDictationStatus(false)}
                      </div>
                      {manualInput.length > 0 && (
                        <div className="shrink-0 font-caption2 tabular-nums text-ink-muted">
                          {manualInput.length.toLocaleString()} / 8,000
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : dictation.phase !== "idle" && !manualInput ? (
                <div className="flex h-7 min-w-0 flex-1 items-center animate-fade-in">
                  {renderInlineDictationStatus(false)}
                </div>
              ) : (
                <>
                  <input
                    id="prompt-input-compact"
                    name="prompt-compact"
                    type="text"
                    autoComplete="off"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      if (!e.target.value.trim()) setManualInputSource("manual");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        e.preventDefault();
                        submitManual();
                      }
                    }}
                    disabled={isBusyComposing}
                    placeholder={
                      liveSetupRequired
                        ? "Complete Live Interview setup first…"
                        : "Ask a question…"
                    }
                    className="h-7 min-w-0 flex-1 bg-transparent font-body text-ink-primary placeholder:text-ink-muted outline-none disabled:opacity-50"
                  />
                  {dictation.phase !== "idle" && (
                    <div className="shrink-0">{renderInlineDictationStatus(true)}</div>
                  )}
                </>
              )}
              {renderMicButton("conversation-mic-button-compact")}
              <IconButton
                size="xs"
                variant="primary"
                rounded="full"
                disabled={!manualInput.trim() || isBusyComposing || dictation.phase !== "idle"}
                onClick={submitManual}
                aria-label={isInterviewMode ? "Submit interview answer" : "Send question"}
                title={isInterviewMode ? "Submit answer (Enter)" : "Send question (Enter)"}
                className="h-7 w-7 shrink-0"
              >
                {isBusyComposing ? <Spinner size={13} /> : <ArrowUp size={15} strokeWidth={1.9} />}
              </IconButton>
            </div>
            {liveSetupRequired && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-state-warning-border bg-state-warning-soft px-2.5 py-1.5 font-caption2 text-ink-secondary">
                <span>Choose a CV &amp; role before asking questions.</span>
                <Button variant="secondary" size="xs" onClick={() => setNarrowPane("answer")}>
                  Complete setup
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>
        </>
      )}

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

      {recapDialogOpen && lockedLiveContext && (
        <Dialog
          open={recapDialogOpen}
          onClose={() => setRecapDialogOpen(false)}
          title={`Save Recap — ${lockedLiveContext.roleTitle}${lockedLiveContext.company ? ` @ ${lockedLiveContext.company}` : ""}`}
          description={`CV: ${lockedLiveContext.cvVersionName}. Audio is never saved; recap notes are stored locally in Interview Prep history.`}
          footer={
            <>
              <Button
                data-dialog-safe="true"
                variant="ghost"
                size="sm"
                onClick={() => setRecapDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={savingRecap}
                onClick={() => void handleSaveRecap()}
              >
                Save Recap Notes
              </Button>
            </>
          }
        >
          <div className="space-y-2 py-1">
            <label htmlFor="live-recap-notes" className="block font-caption1 font-medium text-ink-primary">
              Follow-up notes &amp; takeaways (optional)
            </label>
            <textarea
              id="live-recap-notes"
              rows={4}
              value={recapNotes}
              onChange={(e) => setRecapNotes(e.target.value)}
              placeholder="Key interviewer questions, feedback received, next round expectations…"
              className="w-full rounded-md border border-line bg-bg-surface px-3 py-2 font-body text-ink-primary outline-none focus:border-accent"
            />
          </div>
        </Dialog>
      )}
    </div>
  );
}

const PreviousAnswerItem = memo(function PreviousAnswerItem({
  entry,
  disabled,
  onCopy,
  onRegenerate,
  onOpenTtsSettings,
}: {
  entry: AnswerEntry;
  disabled: boolean;
  onCopy: () => void;
  onRegenerate?: () => void;
  onOpenTtsSettings?: () => void;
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
      className="rounded-lg border border-line-subtle bg-bg-surface transition-colors hover:border-line"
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
            <div className="flex flex-wrap items-center gap-1.5">
              <SpeakControls
                id={`live:prev:${entry.id}`}
                text={entry.text}
                compact
                onOpenTtsSettings={onOpenTtsSettings}
              />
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
