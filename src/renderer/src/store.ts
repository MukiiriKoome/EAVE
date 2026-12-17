import { create } from "zustand";
import type {
  LiveInterviewRetentionMode,
  LiveInterviewSessionRecord,
} from "../../shared/career";
import type { InterviewSession } from "../../shared/interview";
import {
  deriveConversationTitle,
  type AnswerDraft,
  type ConversationMessage,
  type ConversationThread,
  type ConversationThreadSummary,
  type InputSource,
  type LiveContextDeliveryStatus,
  type LiveInterviewContextSnapshot,
  type LlmErrorCategory,
  type LlmRequestAction,
  type PersistedConversationSnapshot,
  type RendererSettings,
  type RollingConversationSummary,
  type RollingSummaryStatus,
  type SessionContext,
  type SessionDiagnosticsState,
  type SessionLifecycleState,
  type SessionSnapshot,
  type Speaker,
  type TranscriptEntry,
} from "../../shared/types";
import { createEmptySessionContext, normalizeSessionContext } from "../../shared/profile";
import type { AudioChannelStatus } from "./lib/audio";
import { createInitialSessionDiagnostics } from "./lib/pipeline";

export type CheckStatus = "not-configured" | "checking" | "ready" | "needs-attention";

export interface SourceCheckState {
  status: CheckStatus;
  message: string;
  level: number;
  signalDetected: boolean;
  sourceLabel: string;
}

export interface AnswerEntry {
  id: string;
  sessionId?: string | null;
  question: string;
  text: string;
  providerLabel: string;
  durationMs: number | null;
  createdAt: number;
  shorter?: boolean;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
  drafts?: AnswerDraft[];
}

const MAX_DRAFTS_PER_ANSWER = 8;

function appendDistinctDraft(
  drafts: readonly AnswerDraft[],
  candidate: Omit<AnswerDraft, "id"> & { id?: string },
): AnswerDraft[] {
  const clean = candidate.text.trim();
  if (!clean) return [...drafts];
  if (drafts.length > 0 && drafts[drafts.length - 1].text.trim() === clean) {
    return [...drafts];
  }
  return [
    ...drafts,
    {
      id: candidate.id ?? crypto.randomUUID(),
      action: candidate.action,
      text: candidate.text,
      ...(candidate.providerLabel ? { providerLabel: candidate.providerLabel } : {}),
      durationMs: candidate.durationMs ?? null,
      createdAt: candidate.createdAt,
    },
  ].slice(-MAX_DRAFTS_PER_ANSWER);
}

export interface AnswerStartMeta {
  sessionId?: string | null;
  sessionGeneration?: number;
  question?: string;
  providerLabel?: string;
  shorter?: boolean;
  regenerate?: boolean;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
}

const INITIAL_MIC_CHECK: SourceCheckState = {
  status: "not-configured",
  message: "Not tested",
  level: 0,
  signalDetected: false,
  sourceLabel: "",
};

const INITIAL_SYSTEM_CHECK: SourceCheckState = {
  status: "not-configured",
  message: "Not tested",
  level: 0,
  signalDetected: false,
  sourceLabel: "",
};

interface KeetState {
  settings: RendererSettings | null;
  sessionId: string | null;
  sessionGeneration: number;
  sessionState: SessionLifecycleState;
  sessionDiagnostics: SessionDiagnosticsState;
  sessionContext: SessionContext;
  rollingSummary: RollingConversationSummary | null;
  rollingSummaryStatus: RollingSummaryStatus;
  listening: boolean;
  transcribing: boolean;
  status: string;
  error: string | null;
  micLevel: number;
  systemLevel: number;
  micCheck: SourceCheckState;
  systemCheck: SourceCheckState;
  transcript: TranscriptEntry[];
  /** Latest (active or most recent completed) answer text. */
  answer: string;
  answering: boolean;
  answerCancelled: boolean;
  activeAnswerSessionId: string | null;
  activeQuestion: string;
  activeProviderLabel: string;
  activeShorter: boolean;
  activeAction: LlmRequestAction;
  activeAnswerDrafts: AnswerDraft[];
  activeFocusRole: "user" | "other";
  activeFocusSource: InputSource;
  answerStartedAt: number | null;
  answerDurationMs: number | null;
  /** Earlier completed answers from this session, newest first. */
  previousAnswers: AnswerEntry[];
  /** Latest backend delivery/budget status for live context & truncation visibility. */
  lastContextStatus: LiveContextDeliveryStatus | null;
  lastErrorCategory: LlmErrorCategory | null;
  audioChannelStatus: AudioChannelStatus | null;
  /** Optional selected index into activeAnswerDrafts for viewing earlier drafts (null = latest). */
  activeDraftIndex: number | null;
  /** Persistent Conversation workspace multi-thread state (T3 Chat model). */
  activeThreadId: string | null;
  activeThreadTitle: string;
  activeThreadPinned: boolean;
  activeThreadAutoTitle: boolean;
  activeThreadCreatedAt: number | null;
  temporaryChat: boolean;
  conversationThreads: ConversationThreadSummary[];
  conversationMessages: ConversationMessage[];
  activeReplacingAssistantMsgId: string | null;
  /** Unified Practice Interview session state (owned inside Conversations when active). */
  activeInterviewSession: InterviewSession | null;
  interviewBusy: boolean;
  interviewError: string | null;
  interviewConsentRequired: boolean;
  liveInterviewSnapshot: LiveInterviewContextSnapshot | null;
  liveInterviewRetentionMode: LiveInterviewRetentionMode;
  activeLiveSessionRecordId: string | null;
  pendingContinueLiveSession: LiveInterviewSessionRecord | null;

  setSettings: (s: RendererSettings) => void;
  syncSession: (snap: SessionSnapshot) => void;
  setSessionContext: (patch: Partial<SessionContext>) => void;
  clearSessionContext: () => void;
  unlockLiveInterviewContext: () => void;
  setLiveInterviewRetentionMode: (mode: LiveInterviewRetentionMode) => void;
  setActiveLiveSessionRecordId: (id: string | null) => void;
  setPendingContinueLiveSession: (record: LiveInterviewSessionRecord | null) => void;
  setRollingSummary: (
    summary: RollingConversationSummary | null,
    status: RollingSummaryStatus,
  ) => void;
  setListening: (v: boolean) => void;
  setTranscribing: (v: boolean) => void;
  setStatus: (s: string) => void;
  setError: (e: string | null) => void;
  setLastContextStatus: (status: LiveContextDeliveryStatus | null) => void;
  setLastErrorCategory: (category: LlmErrorCategory | null) => void;
  setAudioChannelStatus: (status: AudioChannelStatus | null) => void;
  setActiveDraftIndex: (idx: number | null) => void;
  setAudioLevel: (speaker: Speaker, level: number) => void;
  setMicCheck: (patch: Partial<SourceCheckState>) => void;
  setSystemCheck: (patch: Partial<SourceCheckState>) => void;
  addTranscript: (e: TranscriptEntry) => void;
  setConversationThreads: (threads: ConversationThreadSummary[]) => void;
  setActiveThreadMeta: (patch: {
    id?: string | null;
    title?: string;
    pinned?: boolean;
    titleAutoGenerated?: boolean;
    createdAt?: number | null;
    temporaryChat?: boolean;
  }) => void;
  setTemporaryChat: (v: boolean) => void;
  truncateMessagesForEdit: (userMsgIndex: number, editedText: string) => void;
  hydrateConversationThread: (
    thread: ConversationThread,
    sessionGeneration?: number,
  ) => void;
  hydratePersistedConversation: (
    snapshot: PersistedConversationSnapshot,
    sessionGeneration?: number,
  ) => void;
  clearConversation: () => void;
  startAnswer: (meta?: AnswerStartMeta) => void;
  appendAnswer: (delta: string, sessionGeneration?: number) => void;
  endAnswer: (sessionGeneration?: number, opts?: { succeeded?: boolean }) => void;
  cancelAnswer: (sessionGeneration?: number) => void;
  setAnswer: (text: string) => void;
  setActiveInterviewSession: (session: InterviewSession | null) => void;
  setInterviewBusy: (busy: boolean) => void;
  setInterviewError: (err: string | null) => void;
  setInterviewConsentRequired: (required: boolean) => void;
}

export const useStore = create<KeetState>()((set) => ({
  settings: null,
  sessionId: null,
  sessionGeneration: 0,
  sessionState: "idle",
  sessionDiagnostics: createInitialSessionDiagnostics(),
  sessionContext: createEmptySessionContext(),
  rollingSummary: null,
  rollingSummaryStatus: "idle",
  listening: false,
  transcribing: false,
  status: "Ready when you are.",
  error: null,
  micLevel: 0,
  systemLevel: 0,
  micCheck: INITIAL_MIC_CHECK,
  systemCheck: INITIAL_SYSTEM_CHECK,
  transcript: [],
  answer: "",
  answering: false,
  answerCancelled: false,
  activeAnswerSessionId: null,
  activeQuestion: "",
  activeProviderLabel: "",
  activeShorter: false,
  activeAction: "answer",
  activeAnswerDrafts: [],
  activeFocusRole: "other",
  activeFocusSource: "live",
  answerStartedAt: null,
  answerDurationMs: null,
  previousAnswers: [],
  lastContextStatus: null,
  lastErrorCategory: null,
  audioChannelStatus: null,
  activeDraftIndex: null,
  activeThreadId: null,
  activeThreadTitle: "New conversation",
  activeThreadPinned: false,
  activeThreadAutoTitle: true,
  activeThreadCreatedAt: null,
  temporaryChat: false,
  conversationThreads: [],
  conversationMessages: [],
  activeReplacingAssistantMsgId: null,
  activeInterviewSession: null,
  interviewBusy: false,
  interviewError: null,
  interviewConsentRequired: false,
  liveInterviewSnapshot: null,
  liveInterviewRetentionMode: "metadata-only",
  activeLiveSessionRecordId: null,
  pendingContinueLiveSession: null,

  setSettings: (s) => set({ settings: s }),
  syncSession: (snap) =>
    set((st) => {
      if (snap.sessionGeneration < st.sessionGeneration) return st;
      const shouldResetTransient =
        snap.state === "ended" ||
        (snap.sessionId !== null && st.sessionId !== null && snap.sessionId !== st.sessionId) ||
        (snap.state === "starting" && st.sessionState !== "starting");

      return {
        sessionId: snap.sessionId,
        sessionGeneration: snap.sessionGeneration,
        sessionState: snap.state,
        sessionDiagnostics: snap.diagnostics,
        listening: snap.audioActive,
        ...(shouldResetTransient
          ? {
              transcript: [],
              answer: "",
              answering: false,
              answerCancelled: false,
              activeAnswerSessionId: snap.sessionId,
              activeQuestion: "",
              activeProviderLabel: "",
              activeShorter: false,
              activeAction: "answer" as const,
              activeAnswerDrafts: [],
              activeDraftIndex: null,
              activeFocusRole: "other" as const,
              activeFocusSource: "live" as const,
              answerStartedAt: null,
              answerDurationMs: null,
              previousAnswers: [],
              lastContextStatus: null,
              lastErrorCategory: null,
              ...(snap.state === "ended"
                ? {
                    sessionContext: createEmptySessionContext(),
                    liveInterviewSnapshot: null,
                    activeLiveSessionRecordId: null,
                    audioChannelStatus: null,
                  }
                : {}),
              rollingSummary: null,
              rollingSummaryStatus: "idle" as const,
              transcribing: false,
              error: null,
              micLevel: 0,
              systemLevel: 0,
            }
          : {}),
      };
    }),
  setSessionContext: (patch) =>
    set((st) => {
      const nextCtx = normalizeSessionContext({ ...st.sessionContext, ...patch });
      return {
        sessionContext: nextCtx,
        liveInterviewSnapshot: nextCtx.liveInterviewContext ?? null,
      };
    }),
  clearSessionContext: () =>
    set({
      sessionContext: createEmptySessionContext(),
      liveInterviewSnapshot: null,
      activeLiveSessionRecordId: null,
    }),
  unlockLiveInterviewContext: () =>
    set((st) => ({
      sessionContext: normalizeSessionContext({
        ...st.sessionContext,
        liveInterviewContext: undefined,
      }),
      liveInterviewSnapshot: null,
      activeLiveSessionRecordId: null,
      lastContextStatus: null,
      lastErrorCategory: null,
    })),
  setLiveInterviewRetentionMode: (liveInterviewRetentionMode) =>
    set({ liveInterviewRetentionMode }),
  setActiveLiveSessionRecordId: (activeLiveSessionRecordId) =>
    set({ activeLiveSessionRecordId }),
  setPendingContinueLiveSession: (pendingContinueLiveSession) =>
    set({ pendingContinueLiveSession }),
  setRollingSummary: (summary, status) =>
    set((st) => {
      if (summary && st.sessionId && summary.sessionId !== st.sessionId) return st;
      if (summary && summary.sessionGeneration < st.sessionGeneration) return st;
      return { rollingSummary: summary, rollingSummaryStatus: status };
    }),
  setListening: (v) => set({ listening: v }),
  setTranscribing: (v) => set({ transcribing: v }),
  setStatus: (s) => set({ status: s }),
  setError: (e) => set({ error: e }),
  setLastContextStatus: (lastContextStatus) => set({ lastContextStatus }),
  setLastErrorCategory: (lastErrorCategory) => set({ lastErrorCategory }),
  setAudioChannelStatus: (audioChannelStatus) => set({ audioChannelStatus }),
  setActiveDraftIndex: (activeDraftIndex) => set({ activeDraftIndex }),
  setAudioLevel: (speaker, level) =>
    set(speaker === "you" ? { micLevel: level } : { systemLevel: level }),
  setMicCheck: (patch) => set((st) => ({ micCheck: { ...st.micCheck, ...patch } })),
  setSystemCheck: (patch) => set((st) => ({ systemCheck: { ...st.systemCheck, ...patch } })),
  setConversationThreads: (conversationThreads) => set({ conversationThreads }),
  setActiveThreadMeta: (patch) =>
    set(() => ({
      ...(patch.id !== undefined ? { activeThreadId: patch.id } : {}),
      ...(patch.title !== undefined ? { activeThreadTitle: patch.title } : {}),
      ...(patch.pinned !== undefined ? { activeThreadPinned: patch.pinned } : {}),
      ...(patch.titleAutoGenerated !== undefined
        ? { activeThreadAutoTitle: patch.titleAutoGenerated }
        : {}),
      ...(patch.createdAt !== undefined ? { activeThreadCreatedAt: patch.createdAt } : {}),
      ...(patch.temporaryChat !== undefined ? { temporaryChat: patch.temporaryChat } : {}),
    })),
  setTemporaryChat: (temporaryChat) => set({ temporaryChat }),
  truncateMessagesForEdit: (userMsgIndex, editedText) =>
    set((st) => {
      const prior = st.conversationMessages.slice(0, Math.max(0, userMsgIndex));
      const truncatedTranscript = prior
        .filter((m) => m.role === "user")
        .map((m) => ({
          id: m.id,
          speaker: "you" as const,
          source: m.source ?? ("manual" as const),
          text: m.text,
          ts: m.createdAt,
          final: true,
          sessionGeneration: st.sessionGeneration,
        }));
      const rebuiltPrevAnswers: AnswerEntry[] = [];
      for (let i = 0; i < prior.length; i++) {
        const msg = prior[i];
        if (msg.role === "assistant") {
          const prevUser = i > 0 && prior[i - 1].role === "user" ? prior[i - 1] : null;
          rebuiltPrevAnswers.unshift({
            id: msg.id,
            sessionId: st.activeThreadId ?? st.sessionId,
            question: prevUser?.text ?? "",
            text: msg.text,
            providerLabel: msg.providerLabel ?? "",
            durationMs: msg.durationMs ?? null,
            createdAt: msg.createdAt,
            ...(msg.shorter ? { shorter: true } : {}),
            ...(msg.drafts ? { drafts: msg.drafts } : {}),
          });
        }
      }
      void editedText;
      return {
        conversationMessages: prior,
        transcript: truncatedTranscript,
        previousAnswers: rebuiltPrevAnswers.slice(0, 20),
        answer: "",
        activeQuestion: "",
        activeAnswerDrafts: [],
        activeDraftIndex: null,
        activeReplacingAssistantMsgId: null,
      };
    }),
  addTranscript: (e) =>
    set((st) => {
      if (
        e.sessionGeneration !== undefined &&
        e.sessionGeneration < st.sessionGeneration
      ) {
        return st;
      }
      const nextTranscript = [...st.transcript, e].slice(-200);
      const isConversationMode = st.settings?.context.persona !== "interview";
      if (!isConversationMode || !e.text.trim()) {
        return { transcript: nextTranscript };
      }
      const alreadyLastSame =
        st.conversationMessages.length > 0 &&
        st.conversationMessages[st.conversationMessages.length - 1].id === e.id;
      const nextMessages: ConversationMessage[] = alreadyLastSame
        ? st.conversationMessages
        : [
            ...st.conversationMessages,
            {
              id: e.id,
              role: "user" as const,
              text: e.text,
              createdAt: e.ts,
              source: e.source ?? "manual",
            },
          ].slice(-200);

      // Assign stable thread ID + title on the first user turn of a non-temporary chat
      const assignThreadId = !st.temporaryChat && !st.activeThreadId;
      const nextId = assignThreadId ? st.sessionId || crypto.randomUUID() : st.activeThreadId;
      const nextTitle =
        assignThreadId || (st.activeThreadAutoTitle && st.conversationMessages.length === 0)
          ? deriveConversationTitle(e.text)
          : st.activeThreadTitle;

      return {
        transcript: nextTranscript,
        conversationMessages: nextMessages,
        activeThreadId: nextId,
        activeThreadTitle: nextTitle,
        activeThreadCreatedAt: st.activeThreadCreatedAt ?? e.ts,
      };
    }),
  hydrateConversationThread: (thread, sessionGeneration) =>
    set((st) => {
      const targetGen = sessionGeneration ?? st.sessionGeneration;
      return {
        sessionGeneration: targetGen,
        sessionId: thread.id,
        activeThreadId: thread.id,
        activeThreadTitle: thread.title,
        activeThreadPinned: thread.pinned,
        activeThreadAutoTitle: thread.titleAutoGenerated,
        activeThreadCreatedAt: thread.createdAt,
        temporaryChat: false,
        conversationMessages: thread.messages.slice(-200),
        transcript: thread.transcript.slice(-50).map((t) => ({
          ...t,
          sessionGeneration: targetGen,
        })),
        previousAnswers: thread.previousAnswers.slice(-20),
        answer: thread.answer,
        activeQuestion: thread.lastQuestion,
        activeAnswerDrafts: [],
        activeDraftIndex: null,
        activeReplacingAssistantMsgId: null,
        answering: false,
        answerCancelled: false,
        error: null,
      };
    }),
  hydratePersistedConversation: (snapshot, sessionGeneration) =>
    set((st) => {
      const targetGen = sessionGeneration ?? st.sessionGeneration;
      return {
        sessionGeneration: targetGen,
        transcript: snapshot.transcript.slice(-50).map((t) => ({
          ...t,
          sessionGeneration: targetGen,
        })),
        previousAnswers: snapshot.previousAnswers.slice(-20),
        answer: snapshot.answer,
        activeQuestion: snapshot.lastQuestion,
        answering: false,
        answerCancelled: false,
        error: null,
      };
    }),
  clearConversation: () =>
    set({
      transcript: [],
      answer: "",
      answering: false,
      answerCancelled: false,
      activeAnswerSessionId: null,
      activeQuestion: "",
      activeProviderLabel: "",
      activeShorter: false,
      activeAction: "answer",
      activeAnswerDrafts: [],
      activeDraftIndex: null,
      activeFocusRole: "other",
      activeFocusSource: "live",
      answerStartedAt: null,
      answerDurationMs: null,
      previousAnswers: [],
      sessionContext: createEmptySessionContext(),
      liveInterviewSnapshot: null,
      activeLiveSessionRecordId: null,
      activeThreadId: null,
      activeThreadTitle: "New conversation",
      activeThreadPinned: false,
      activeThreadAutoTitle: true,
      activeThreadCreatedAt: null,
      conversationMessages: [],
      activeReplacingAssistantMsgId: null,
      rollingSummary: null,
      rollingSummaryStatus: "idle",
      lastContextStatus: null,
      lastErrorCategory: null,
      audioChannelStatus: null,
      transcribing: false,
      error: null,
    }),
  startAnswer: (meta) =>
    set((st) => {
      if (
        meta?.sessionGeneration !== undefined &&
        meta.sessionGeneration < st.sessionGeneration
      ) {
        return st;
      }
      const nextQuestion = meta?.question ?? st.activeQuestion;
      // Do not archive the current draft as an ordinary completed turn when
      // regenerating or shortening the currently active question.
      const isReplacingCurrent =
        (Boolean(meta?.regenerate) && (!meta?.question || meta?.question === st.activeQuestion)) ||
        (Boolean(meta?.shorter) && Boolean(meta?.question) && meta?.question === st.activeQuestion);

      const nextAction: LlmRequestAction = meta?.shorter
        ? "shorter"
        : meta?.regenerate
          ? "regenerate"
          : "answer";

      // Preserve prior draft version when replacing the current active answer via Shorter/Regenerate.
      const preservedCurrentDrafts: AnswerDraft[] = st.answer.trim()
        ? appendDistinctDraft(st.activeAnswerDrafts, {
            action: st.activeAction,
            text: st.answer,
            providerLabel: st.activeProviderLabel,
            durationMs: st.answerDurationMs,
            createdAt: st.answerStartedAt ?? Date.now(),
          })
        : st.activeAnswerDrafts;

      const archived: AnswerEntry[] =
        st.answer.trim() && !isReplacingCurrent
          ? [
              {
                id: crypto.randomUUID(),
                sessionId: st.activeAnswerSessionId ?? st.sessionId,
                question: st.activeQuestion,
                text: st.answer,
                providerLabel: st.activeProviderLabel,
                durationMs: st.answerDurationMs,
                createdAt: st.answerStartedAt ?? Date.now(),
                shorter: st.activeShorter || undefined,
                focusRole: st.activeFocusRole,
                focusSource: st.activeFocusSource,
                ...(preservedCurrentDrafts.length > 0 ? { drafts: preservedCurrentDrafts } : {}),
              },
              ...st.previousAnswers,
            ].slice(0, 20)
          : st.previousAnswers;

      const nextFocusRole = meta?.focusRole ?? st.activeFocusRole;
      const nextFocusSource =
        meta?.focusSource ?? (nextFocusRole === "user" ? "manual" : "live");

      const lastMsg = st.conversationMessages[st.conversationMessages.length - 1];
      const replacingAssistantMsgId =
        isReplacingCurrent && lastMsg?.role === "assistant" ? lastMsg.id : null;

      return {
        previousAnswers: archived,
        answer: "",
        answering: true,
        answerCancelled: false,
        activeAnswerSessionId: meta?.sessionId ?? st.sessionId,
        activeQuestion: nextQuestion,
        activeProviderLabel: meta?.providerLabel ?? st.activeProviderLabel,
        activeShorter: Boolean(meta?.shorter),
        activeAction: nextAction,
        activeAnswerDrafts: isReplacingCurrent ? preservedCurrentDrafts : [],
        activeDraftIndex: null,
        activeReplacingAssistantMsgId: replacingAssistantMsgId,
        activeFocusRole: nextFocusRole,
        activeFocusSource: nextFocusSource,
        answerStartedAt: Date.now(),
        answerDurationMs: null,
        error: null,
        lastErrorCategory: null,
      };
    }),
  appendAnswer: (delta, sessionGeneration) =>
    set((st) => {
      if (sessionGeneration !== undefined && sessionGeneration !== st.sessionGeneration) {
        return st;
      }
      return { answer: st.answer + delta };
    }),
  endAnswer: (sessionGeneration, opts) =>
    set((st) => {
      if (sessionGeneration !== undefined && sessionGeneration !== st.sessionGeneration) {
        return st;
      }
      const succeeded = opts?.succeeded !== false;
      const durationMs =
        st.answerStartedAt && st.answer.length > 0
          ? Math.max(100, Date.now() - st.answerStartedAt)
          : null;
      const nextDrafts =
        succeeded && st.answer.trim()
          ? appendDistinctDraft(st.activeAnswerDrafts, {
              action: st.activeAction,
              text: st.answer,
              providerLabel: st.activeProviderLabel,
              durationMs,
              createdAt: st.answerStartedAt ?? Date.now(),
            })
          : st.activeAnswerDrafts;
      const isConversationMode = st.settings?.context.persona !== "interview";
      let nextConversationMessages = st.conversationMessages;
      if (succeeded && isConversationMode && st.answer.trim()) {
        if (st.activeReplacingAssistantMsgId) {
          nextConversationMessages = st.conversationMessages.map((m) =>
            m.id === st.activeReplacingAssistantMsgId
              ? {
                  ...m,
                  text: st.answer,
                  providerLabel: st.activeProviderLabel || m.providerLabel,
                  durationMs,
                  shorter: st.activeShorter || undefined,
                  drafts: nextDrafts,
                }
              : m,
          );
        } else {
          nextConversationMessages = [
            ...st.conversationMessages,
            {
              id: crypto.randomUUID(),
              role: "assistant" as const,
              text: st.answer,
              createdAt: st.answerStartedAt ?? Date.now(),
              ...(st.activeProviderLabel ? { providerLabel: st.activeProviderLabel } : {}),
              durationMs,
              ...(st.activeShorter ? { shorter: true } : {}),
              ...(nextDrafts.length > 0 ? { drafts: nextDrafts } : {}),
            },
          ].slice(-200);
        }
      }

      return {
        answering: false,
        answerCancelled: false,
        answerDurationMs: durationMs,
        activeAnswerDrafts: nextDrafts,
        activeDraftIndex: nextDrafts.length > 0 ? nextDrafts.length - 1 : null,
        activeReplacingAssistantMsgId: null,
        conversationMessages: nextConversationMessages,
      };
    }),
  cancelAnswer: (sessionGeneration) =>
    set((st) => {
      if (sessionGeneration !== undefined && sessionGeneration !== st.sessionGeneration) {
        return st;
      }
      if (!st.answering) return st;
      const durationMs =
        st.answerStartedAt && st.answer.length > 0
          ? Math.max(100, Date.now() - st.answerStartedAt)
          : null;
      return {
        answering: false,
        answerCancelled: true,
        answerDurationMs: durationMs,
      };
    }),
  setAnswer: (text) => set({ answer: text }),
  setActiveInterviewSession: (session) =>
    set({
      activeInterviewSession: session,
      interviewError: null,
      interviewConsentRequired: false,
    }),
  setInterviewBusy: (busy) => set({ interviewBusy: busy }),
  setInterviewError: (err) => set({ interviewError: err }),
  setInterviewConsentRequired: (required) => set({ interviewConsentRequired: required }),
}));
