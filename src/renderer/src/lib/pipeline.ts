import type {
  AnswerDraft,
  ConversationThread,
  RendererSettings,
  Speaker,
  TranscriptEntry,
  ConversationTurn,
  InputSource,
  LiveContextDeliveryStatus,
  LlmErrorCategory,
  LlmRequest,
  LlmRequestAction,
  PersistedConversationSnapshot,
  RollingConversationSummary,
  RollingSummaryRequest,
  RollingSummaryResult,
  RollingSummaryStatus,
  SessionContext,
  SessionDiagnosticsState,
  SessionLifecycleState,
  SessionSnapshot,
  SessionTransitionReason,
} from "../../../shared/types";
import { buildMessagesFromLegacySnapshot } from "../../../shared/types";
import {
  DEFAULT_MAX_HISTORY_TURNS,
  isSubstantiveOpeningTurn,
  selectConversationHistoryWindow,
} from "../../../shared/history";
import {
  createEmptySessionContext,
  hasPopulatedSessionContext,
  normalizeSessionContext,
} from "../../../shared/profile";
import {
  selectTurnsForSummaryBatch,
  SUMMARY_FAILURE_COOLDOWN_MS,
  validateRollingSummary,
} from "../../../shared/summary";
import { isAiReady } from "./readiness";
import {
  formatProviderError,
  formatSttError,
  type FormattedFeedback,
} from "../../../shared/feedback";
import { AudioEngine, type AudioChannelStatus, type AudioEngineOptions } from "./audio";
import { transcribeUtterance } from "./stt";
import { requestAnswer, requestSummary } from "./llm";
import { looksLikeQuestion } from "./questions";
import { terminateLocalWhisper, warmupLocalWhisper } from "./localWhisperClient";

export interface AudioEngineLike {
  start: () => Promise<void>;
  stop: () => void;
  updateTuning?: (patch: { vadThreshold?: number; silenceMs?: number }) => void;
}

/**
 * Detects cross-speaker acoustic speaker bleed where the microphone picks up the
 * other speaker's call audio within 2.5s with high lexical overlap (>=80%).
 */
export function isLikelyCrossSpeakerEcho(
  prev: { speaker: Speaker; text: string; ts: number } | null,
  nextSpeaker: Speaker,
  nextText: string,
  now: number,
): boolean {
  if (!prev || prev.speaker === nextSpeaker) return false;
  if (now < prev.ts || now - prev.ts > 2500) return false;

  const tokenize = (raw: string): string[] =>
    raw
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);

  const prevTokens = tokenize(prev.text);
  const nextTokens = tokenize(nextText);
  if (prevTokens.length === 0 || nextTokens.length === 0) return false;

  const normPrev = prevTokens.join(" ");
  const normNext = nextTokens.join(" ");
  if (
    normPrev.length >= 12 &&
    normNext.length >= 12 &&
    (normPrev.includes(normNext) || normNext.includes(normPrev))
  ) {
    return true;
  }

  const minLen = Math.min(prevTokens.length, nextTokens.length);
  if (minLen < 3) return false;

  const counts = new Map<string, number>();
  for (const tok of prevTokens) {
    counts.set(tok, (counts.get(tok) ?? 0) + 1);
  }
  let matched = 0;
  for (const tok of nextTokens) {
    const remaining = counts.get(tok) ?? 0;
    if (remaining > 0) {
      counts.set(tok, remaining - 1);
      matched += 1;
    }
  }
  return matched / minLen >= 0.8;
}

export interface PipelineDeps {
  createAudioEngine?: (opts: AudioEngineOptions) => AudioEngineLike;
  transcribeUtterance?: typeof transcribeUtterance;
  requestAnswer?: typeof requestAnswer;
  summarizeConversation?: (req: RollingSummaryRequest) => Promise<RollingSummaryResult>;
  warmupLocalWhisper?: typeof warmupLocalWhisper;
  terminateWhisper?: () => void;
  invalidateSession?: (generation: number) => void;
  createId?: () => string;
  /** Optional override for auto-answer debounce (default: 2500ms). Set to 0 to disable. */
  autoAnswerDebounceMs?: number;
}

export interface AnswerOptions {
  shorter?: boolean;
  regenerate?: boolean;
  action?: LlmRequestAction;
  previousAnswer?: string;
  sourceSessionId?: string | null;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
  userConfirmedExternalSend?: boolean;
}

export interface PipelineCallbacks {
  getSettings: () => RendererSettings;
  getSessionContext?: () => SessionContext;
  onSessionContextChange?: (ctx: SessionContext) => void;
  onSummaryChange?: (
    summary: RollingConversationSummary | null,
    status: RollingSummaryStatus,
  ) => void;
  onTranscript: (e: TranscriptEntry) => void;
  onLevel?: (speaker: Speaker, level: number) => void;
  onChannelStatus?: (status: AudioChannelStatus) => void;
  onAllSourcesDisconnected?: () => void;
  onTranscribing?: (active: boolean) => void;
  onStatus: (s: string) => void;
  onError: (message: string, meta?: { errorCategory?: LlmErrorCategory }) => void;
  onFeedback?: (fb: FormattedFeedback) => void;
  onNotice?: (message: string, tone?: "info" | "warning" | "success", dedupeKey?: string) => void;
  onSessionChange?: (snapshot: SessionSnapshot) => void;
  onAnswerStart: (meta: {
    sessionId: string;
    sessionGeneration: number;
    question: string;
    shorter?: boolean;
    regenerate?: boolean;
    focusRole?: "user" | "other";
    focusSource?: InputSource;
  }) => void;
  onAnswerDelta: (delta: string, sessionGeneration: number) => void;
  onAnswerDone: (meta: {
    sessionGeneration: number;
    succeeded: boolean;
    regenerate?: boolean;
    shorter?: boolean;
    contextStatus?: LiveContextDeliveryStatus;
  }) => void;
  onAnswerCancel?: (meta: { sessionGeneration: number }) => void;
}

const NOISE_ONLY_RE =
  /^([[(]?\s*(blank_audio|silence|inaudible|music|applause)\s*[\])]?|\.{2,}|\W+)$/i;

/** Normalizes punctuation/spacing so partial/duplicate live STT chunks can be deduplicated. */
export function normalizeUtteranceForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Returns cleaned transcript text, or "" if the output is empty / Whisper silence artifact. */
export function sanitizeTranscriptText(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || NOISE_ONLY_RE.test(text)) return "";
  return text;
}

const MAX_PIPELINE_HISTORY = 40;
const MAX_REQUEST_HISTORY_TURNS = DEFAULT_MAX_HISTORY_TURNS;
const MAX_DRAFTS_PER_ANSWER = 8;
const MAX_SESSION_TRANSITIONS = 20;
export const MAX_INFLIGHT_TRANSCRIPTIONS = 3;

export function createInitialSessionDiagnostics(): SessionDiagnosticsState {
  return {
    sessionGeneration: 0,
    state: "idle",
    audioActive: false,
    startedAt: null,
    endedAt: null,
    invalidatedRequests: 0,
    rejectedStaleResults: 0,
    cancelledTranscriptions: 0,
    audioCleanups: 0,
    recentTransitions: [],
    summaryStatus: "idle",
    summaryCoveredTurns: 0,
    summaryAttempts: 0,
    summarySuccesses: 0,
    summaryFailures: 0,
    summaryLastDurationMs: null,
    summaryEstimatedTokens: null,
    summaryRetainedAfterFailure: false,
  };
}

/**
 * Authoritative owner of Eave's conversation session lifecycle:
 * audio -> VAD/utterance -> STT -> transcript -> (auto or manual) LLM answer.
 * Enforces deterministic state transitions, generation-based race guards, and clean isolation.
 */
export class Pipeline {
  private engine: AudioEngineLike | null = null;
  private sessionState: SessionLifecycleState = "idle";
  private activeSessionId: string | null = null;
  private sessionGeneration = 0;
  private audioActive = false;
  private audioTransitioning = false;
  private audioStartSeq = 0;
  private answerSeq = 0;
  private activeTranscriptions = 0;
  private utteranceSeqCounter = 0;
  private nextEmitSeq = 0;
  private pendingUtterances = new Map<number, { speaker: Speaker; text: string } | null>();
  private lastUtterance: { speaker: Speaker; text: string; ts: number } | null = null;
  private history: ConversationTurn[] = [];
  private openingGoalTurn: ConversationTurn | null = null;
  private draftLineage = new Map<number, AnswerDraft[]>();
  private turnSeqCounter = 0;
  private rollingSummary: RollingConversationSummary | null = null;
  private summaryStatus: RollingSummaryStatus = "idle";
  private summaryInFlight = false;
  private summaryJobVersion = 0;
  private lastSummaryFailureAt = 0;
  private sessionContext: SessionContext = createEmptySessionContext();
  private lastCompletedAnswer: { question: string; text: string; sessionId: string } | null = null;
  private cancelAnswer: (() => void) | null = null;
  private transcriptionControllers: AbortController[] = [];

  // H3: Auto-answer debounce/coalescing for rapid "them" utterances
  private autoAnswerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingAutoAnswerContext: string[] = [];

  private diagnostics: SessionDiagnosticsState = createInitialSessionDiagnostics();

  private readonly createEngine: (opts: AudioEngineOptions) => AudioEngineLike;
  private readonly transcribeFn: typeof transcribeUtterance;
  private readonly requestAnswerFn: typeof requestAnswer;
  private readonly summarizeFn: ((req: RollingSummaryRequest) => Promise<RollingSummaryResult>) | null;
  private readonly warmupFn: typeof warmupLocalWhisper;
  private readonly terminateWhisperFn: () => void;
  private readonly invalidateSessionFn: (generation: number) => void;
  private readonly createId: () => string;
  private readonly autoAnswerDebounceMs: number;

  constructor(
    private cb: PipelineCallbacks,
    deps?: PipelineDeps,
  ) {
    this.createEngine = deps?.createAudioEngine ?? ((opts) => new AudioEngine(opts));
    this.transcribeFn = deps?.transcribeUtterance ?? transcribeUtterance;
    this.requestAnswerFn = deps?.requestAnswer ?? requestAnswer;
    this.summarizeFn =
      deps?.summarizeConversation ??
      (typeof window !== "undefined" && typeof window.eave?.llm?.summarize === "function"
        ? requestSummary
        : null);
    this.warmupFn = deps?.warmupLocalWhisper ?? warmupLocalWhisper;
    this.terminateWhisperFn = deps?.terminateWhisper ?? terminateLocalWhisper;
    this.invalidateSessionFn =
      deps?.invalidateSession ??
      ((gen) => {
        if (typeof window !== "undefined") {
          window.eave?.llm?.invalidateSession?.(gen);
        }
      });
    this.createId = deps?.createId ?? (() => crypto.randomUUID());
    this.autoAnswerDebounceMs = deps?.autoAnswerDebounceMs ?? 2500;
  }

  get running(): boolean {
    return this.audioActive;
  }

  isAnswering(): boolean {
    return this.cancelAnswer !== null;
  }

  /**
   * Cancels the currently streaming answer request without interrupting live audio capture
   * or ending the active session.
   */
  cancelAnswerGeneration(): boolean {
    if (!this.cancelAnswer) return false;
    this.answerSeq += 1;
    this.diagnostics.invalidatedRequests += 1;
    const cancel = this.cancelAnswer;
    this.cancelAnswer = null;
    cancel();
    this.cb.onAnswerCancel?.({ sessionGeneration: this.sessionGeneration });
    this.emitSessionSync();
    return true;
  }

  getSessionState(): SessionLifecycleState {
    return this.sessionState;
  }

  getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  getSessionSnapshot(): SessionSnapshot {
    return {
      sessionId: this.activeSessionId,
      sessionGeneration: this.sessionGeneration,
      state: this.sessionState,
      audioActive: this.audioActive,
      diagnostics: {
        ...this.diagnostics,
        recentTransitions: [...this.diagnostics.recentTransitions],
      },
    };
  }

  getSessionContext(): SessionContext {
    if (this.cb.getSessionContext) {
      return normalizeSessionContext(this.cb.getSessionContext());
    }
    return { ...this.sessionContext };
  }

  setSessionContext(patch: Partial<SessionContext>): SessionContext {
    const base = this.getSessionContext();
    const next = normalizeSessionContext({ ...base, ...patch });
    this.sessionContext = next;
    this.cb.onSessionContextChange?.(next);
    return next;
  }

  clearSessionContext(): void {
    this.sessionContext = createEmptySessionContext();
    this.cb.onSessionContextChange?.(createEmptySessionContext());
  }

  getRollingSummary(): RollingConversationSummary | null {
    return this.rollingSummary;
  }

  getRollingSummaryStatus(): RollingSummaryStatus {
    return this.summaryStatus;
  }

  private resetRollingSummaryState(): void {
    this.turnSeqCounter = 0;
    this.rollingSummary = null;
    this.summaryStatus = "idle";
    this.summaryInFlight = false;
    this.summaryJobVersion += 1;
    this.lastSummaryFailureAt = 0;
    this.diagnostics.summaryStatus = "idle";
    this.diagnostics.summaryCoveredTurns = 0;
    this.diagnostics.summaryLastDurationMs = null;
    this.diagnostics.summaryEstimatedTokens = null;
    this.diagnostics.summaryRetainedAfterFailure = false;
    this.cb.onSummaryChange?.(null, "idle");
  }

  private transitionState(to: SessionLifecycleState, reason: SessionTransitionReason): void {
    const from = this.sessionState;
    this.sessionState = to;
    this.diagnostics = {
      ...this.diagnostics,
      sessionGeneration: this.sessionGeneration,
      state: to,
      audioActive: this.audioActive,
      recentTransitions: [
        { ts: Date.now(), from, to, reason, generation: this.sessionGeneration },
        ...this.diagnostics.recentTransitions,
      ].slice(0, MAX_SESSION_TRANSITIONS),
    };
    this.cb.onSessionChange?.(this.getSessionSnapshot());
  }

  private emitSessionSync(): void {
    this.diagnostics = {
      ...this.diagnostics,
      sessionGeneration: this.sessionGeneration,
      state: this.sessionState,
      audioActive: this.audioActive,
    };
    this.cb.onSessionChange?.(this.getSessionSnapshot());
  }

  private isGenerationActive(generation: number): boolean {
    return this.sessionState === "active" && generation === this.sessionGeneration;
  }

  private teardownAudioResources(clearHandlers = true): void {
    this.audioStartSeq += 1;
    for (const controller of this.transcriptionControllers) {
      this.diagnostics.cancelledTranscriptions += 1;
      controller.abort();
    }
    this.transcriptionControllers = [];
    this.activeTranscriptions = 0;
    this.utteranceSeqCounter = 0;
    this.nextEmitSeq = 0;
    this.pendingUtterances.clear();
    this.cb.onTranscribing?.(false);

    // H3: Clear auto-answer debounce timer
    if (this.autoAnswerDebounceTimer) {
      clearTimeout(this.autoAnswerDebounceTimer);
      this.autoAnswerDebounceTimer = null;
      this.pendingAutoAnswerContext = [];
    }

    if (this.engine) {
      this.diagnostics.audioCleanups += 1;
      try {
        this.engine.stop();
      } finally {
        this.engine = null;
      }
    }
    this.audioActive = false;
    if (clearHandlers) {
      this.cb.onChannelStatus?.({ micActive: false, systemActive: false });
      this.cb.onLevel?.("you", 0);
      this.cb.onLevel?.("them", 0);
    }
  }

  private async initializeAudioForCurrentSession(myGeneration: number): Promise<boolean> {
    const myAudioSeq = ++this.audioStartSeq;
    const s = this.cb.getSettings();
    const isLocalWhisper = s.stt.provider === "local-whisper";

    const engine = this.createEngine({
      micEnabled: s.capture.micEnabled,
      systemEnabled: s.capture.systemEnabled,
      micDeviceId: s.capture.micDeviceId,
      vadThreshold: s.capture.vadThreshold,
      silenceMs: s.capture.silenceMs,
      onUtterance: (speaker, samples) => {
        if (this.audioStartSeq !== myAudioSeq) return;
        void this.handleUtterance(speaker, samples, myGeneration);
      },
      onLevel: (speaker, level) => {
        if (
          this.sessionGeneration === myGeneration &&
          this.audioStartSeq === myAudioSeq &&
          this.audioActive
        ) {
          this.cb.onLevel?.(speaker, level);
        }
      },
      onError: (msg) => {
        if (this.sessionGeneration === myGeneration && this.audioStartSeq === myAudioSeq) {
          this.cb.onError(msg);
        }
      },
      onFeedback: (fb) => {
        if (this.sessionGeneration === myGeneration && this.audioStartSeq === myAudioSeq) {
          this.cb.onFeedback?.(fb);
        }
      },
      onChannelStatus: (status) => {
        if (this.sessionGeneration === myGeneration && this.audioStartSeq === myAudioSeq) {
          this.cb.onChannelStatus?.(status);
        }
      },
      onAllSourcesDisconnected: () => {
        if (this.sessionGeneration === myGeneration && this.audioStartSeq === myAudioSeq) {
          this.pauseListening();
          this.cb.onAllSourcesDisconnected?.();
        }
      },
    });

    this.cb.onStatus("Requesting audio access…");
    await engine.start();

    // If pause/end/newSession raced while audio permissions were pending, tear down immediately.
    if (
      myGeneration !== this.sessionGeneration ||
      myAudioSeq !== this.audioStartSeq ||
      (this.sessionState !== "starting" && this.sessionState !== "active")
    ) {
      this.diagnostics.audioCleanups += 1;
      engine.stop();
      return false;
    }

    this.engine = engine;
    this.audioActive = true;

    if (isLocalWhisper) {
      this.cb.onStatus("Preparing local speech model…");
      this.warmupFn(s.stt.model || "Xenova/whisper-tiny.en")
        .then(() => {
          if (
            this.isGenerationActive(myGeneration) &&
            this.audioStartSeq === myAudioSeq &&
            this.engine === engine
          ) {
            this.cb.onStatus("Listening to your conversation.");
          }
        })
        .catch((err) => {
          if (
            this.isGenerationActive(myGeneration) &&
            this.audioStartSeq === myAudioSeq &&
            this.engine === engine
          ) {
            const fb = formatSttError("local-whisper", err);
            this.cb.onFeedback?.(fb);
            this.cb.onError(fb.message);
            this.cb.onStatus("Audio active (speech model error)");
          }
        });
    } else {
      this.cb.onStatus("Listening to your conversation.");
    }
    return true;
  }

  /**
   * Starts a fresh isolated conversation session (and audio capture unless `withAudio: false`).
   * Rejects overlapping calls while `starting` or `stopping` without creating duplicate engines.
   */
  async startSession(opts?: { withAudio?: boolean }): Promise<boolean> {
    const withAudio = opts?.withAudio ?? true;

    if (this.sessionState === "starting" || this.sessionState === "stopping") {
      this.diagnostics.rejectedStaleResults += 1;
      return false;
    }
    if (this.sessionState === "active") {
      if (withAudio && !this.audioActive) {
        return this.resumeListening();
      }
      return true;
    }

    if (!withAudio) {
      return this.startManualSession();
    }

    this.teardownAudioResources();
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.clearSessionConversationBuffers(true);

    this.sessionGeneration += 1;
    const myGeneration = this.sessionGeneration;
    this.activeSessionId = this.createId();
    this.diagnostics = {
      ...this.diagnostics,
      startedAt: Date.now(),
      endedAt: null,
    };
    this.transitionState("starting", "start-live");

    try {
      this.audioTransitioning = true;
      const startedAudio = await this.initializeAudioForCurrentSession(myGeneration);

      if (
        !startedAudio ||
        myGeneration !== this.sessionGeneration ||
        this.getSessionState() !== "starting"
      ) {
        return false;
      }

      this.transitionState("active", "start-live");
      return true;
    } catch (err) {
      if (myGeneration === this.sessionGeneration) {
        this.teardownAudioResources();
        this.sessionGeneration += 1;
        this.activeSessionId = null;
        this.diagnostics.endedAt = Date.now();
        this.transitionState("ended", "start-failed");
      }
      throw err;
    } finally {
      if (myGeneration === this.sessionGeneration || this.getSessionState() !== "active") {
        this.audioTransitioning = false;
      }
    }
  }

  /** Starts an isolated text/manual session without opening audio hardware. */
  startManualSession(): boolean {
    if (this.sessionState === "starting" || this.sessionState === "stopping") {
      this.diagnostics.rejectedStaleResults += 1;
      return false;
    }
    if (this.sessionState === "active" && this.activeSessionId) {
      return true;
    }

    this.teardownAudioResources();
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.clearSessionConversationBuffers(true);

    this.sessionGeneration += 1;
    this.activeSessionId = this.createId();
    this.audioActive = false;
    this.diagnostics = {
      ...this.diagnostics,
      startedAt: Date.now(),
      endedAt: null,
    };
    this.transitionState("starting", "start-manual");
    this.transitionState("active", "start-manual");
    return true;
  }

  /** Pauses live audio capture without ending the session or erasing conversation history. */
  pauseListening(): void {
    if (this.sessionState === "idle" || this.sessionState === "ended" || this.sessionState === "stopping") {
      return;
    }

    if (this.sessionState === "starting") {
      this.answerSeq += 1;
      this.cancelAnswer?.();
      this.cancelAnswer = null;
      this.teardownAudioResources();
      this.sessionGeneration += 1;
      this.invalidateSessionFn(this.sessionGeneration);
      this.activeSessionId = null;
      this.audioTransitioning = false;
      this.diagnostics.endedAt = Date.now();
      this.transitionState("ended", "start-failed");
      this.cb.onStatus("Ready when you are.");
      return;
    }

    // Abort in-flight audio & streaming generation while preserving session history/identity.
    this.answerSeq += 1;
    if (this.cancelAnswer) {
      this.diagnostics.invalidatedRequests += 1;
      this.cancelAnswer();
      this.cancelAnswer = null;
    }
    this.teardownAudioResources();
    this.audioTransitioning = false;
    this.transitionState("active", "pause-audio");
    this.cb.onStatus("Ready when you are.");
    // Capture any eligible older turns accumulated before pausing audio.
    void this.triggerSummaryIfEligible();
  }

  /** Resumes live audio capture inside the currently active session without losing history. */
  async resumeListening(): Promise<boolean> {
    if (this.sessionState !== "active") {
      this.diagnostics.rejectedStaleResults += 1;
      return false;
    }
    if (this.audioActive || this.engine !== null || this.audioTransitioning) {
      return true;
    }

    const myGeneration = this.sessionGeneration;
    const expectedAudioSeq = this.audioStartSeq + 1;
    this.audioTransitioning = true;
    try {
      const startedAudio = await this.initializeAudioForCurrentSession(myGeneration);
      if (!startedAudio || !this.isGenerationActive(myGeneration) || !this.engine) {
        return false;
      }
      this.transitionState("active", "resume-audio");
      return true;
    } catch (err) {
      if (this.sessionGeneration === myGeneration && this.audioStartSeq === expectedAudioSeq) {
        this.teardownAudioResources();
        this.emitSessionSync();
      }
      throw err;
    } finally {
      if (this.audioStartSeq === expectedAudioSeq || this.sessionGeneration !== myGeneration) {
        this.audioTransitioning = false;
      }
    }
  }

  /**
   * Ends the active session, aborts pending async work, invalidates generation counters,
   * clears transient session data, and transitions deterministically to `ended`. Idempotent.
   */
  endSession(reason: SessionTransitionReason = "end-session"): void {
    if (this.sessionState === "idle" || this.sessionState === "ended" || this.sessionState === "stopping") {
      return;
    }

    this.transitionState("stopping", reason);

    // Immediately invalidate every async callback and main-process LLM/retry task
    this.sessionGeneration += 1;
    this.answerSeq += 1;
    this.activeSessionId = null;
    this.audioTransitioning = false;

    if (this.cancelAnswer) {
      this.diagnostics.invalidatedRequests += 1;
      this.cancelAnswer();
      this.cancelAnswer = null;
    }
    this.invalidateSessionFn(this.sessionGeneration);
    this.teardownAudioResources();

    if (reason === "app-shutdown") {
      // Only neutralize callbacks permanently when tearing down the app/pipeline itself;
      // normal session resets must keep callbacks active for subsequent sessions (generation guards isolate stale ones).
      this.cb.onTranscript = () => {};
      this.cb.onAnswerDelta = () => {};
      this.cb.onAnswerDone = () => {};
      this.cb.onAnswerCancel = () => {};
      this.cb.onAnswerStart = () => {};
      this.terminateWhisperFn();
    }

    this.clearSessionConversationBuffers();
    this.diagnostics.endedAt = Date.now();
    this.transitionState("ended", reason);
    this.cb.onStatus("Ready when you are.");
  }

  /** Ends any current session cleanly and starts an isolated replacement session. */
  async newSession(opts?: { withAudio?: boolean }): Promise<boolean> {
    this.endSession("new-session");
    return this.startSession(opts);
  }

  /** Backward-compatible live listening start (resumes paused session or starts new). */
  async start(): Promise<void> {
    if (this.sessionState === "active") {
      await this.resumeListening();
      return;
    }
    await this.startSession({ withAudio: true });
  }

  /** Backward-compatible pause/stop listening (stops audio without wiping active session). */
  stop(): void {
    this.pauseListening();
  }

  /** Applies live capture sensitivity/pause tuning without restarting audio hardware. */
  updateCaptureTuning(patch: { vadThreshold?: number; silenceMs?: number }): void {
    this.engine?.updateTuning?.(patch);
  }

  private async handleUtterance(
    speaker: Speaker,
    samples: Float32Array,
    generationAtStart: number,
  ): Promise<void> {
    if (
      !this.isGenerationActive(generationAtStart) ||
      !this.audioActive ||
      this.activeTranscriptions >= MAX_INFLIGHT_TRANSCRIPTIONS
    ) {
      this.diagnostics.rejectedStaleResults += 1;
      return;
    }

    const audioSeqAtStart = this.audioStartSeq;
    const seq = this.utteranceSeqCounter++;
    const controller = new AbortController();
    this.transcriptionControllers.push(controller);
    this.activeTranscriptions += 1;
    this.cb.onTranscribing?.(true);

    let text = "";
    let onAbort: (() => void) | null = null;
    try {
      const ctx = this.cb.getSessionContext?.();
      const raw = await Promise.race([
        this.transcribeFn(this.cb.getSettings(), speaker, samples, controller.signal, {
          requestId: this.createId(),
          sessionGeneration: generationAtStart,
          userConfirmedExternalSend: Boolean(ctx?.liveInterviewContext?.externalAiConsented),
        }),
        new Promise<never>((_, reject) => {
          onAbort = (): void => reject(new DOMException("Aborted", "AbortError"));
          controller.signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
      text = sanitizeTranscriptText(raw);
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (!aborted && this.isGenerationActive(generationAtStart)) {
        const provider = this.cb.getSettings().stt.provider;
        const fb = formatSttError(provider, err);
        this.cb.onFeedback?.(fb);
        this.cb.onError(fb.message);
      }
      if (this.isGenerationActive(generationAtStart) && audioSeqAtStart === this.audioStartSeq) {
        this.pendingUtterances.set(seq, null);
        this.drainPendingUtterances();
      }
      return;
    } finally {
      if (onAbort) {
        controller.signal.removeEventListener("abort", onAbort);
      }
      const idx = this.transcriptionControllers.indexOf(controller);
      if (idx >= 0) this.transcriptionControllers.splice(idx, 1);
      if (
        generationAtStart === this.sessionGeneration &&
        audioSeqAtStart === this.audioStartSeq &&
        this.sessionState === "active"
      ) {
        this.activeTranscriptions = Math.max(0, this.activeTranscriptions - 1);
        this.cb.onTranscribing?.(this.activeTranscriptions > 0);
      }
    }

    // Strict stale-result rejection after async transcription resolves
    if (
      !this.isGenerationActive(generationAtStart) ||
      audioSeqAtStart !== this.audioStartSeq
    ) {
      if (text) this.diagnostics.rejectedStaleResults += 1;
      return;
    }

    this.pendingUtterances.set(seq, text ? { speaker, text } : null);
    this.drainPendingUtterances();
  }

  private drainPendingUtterances(): void {
    while (this.pendingUtterances.has(this.nextEmitSeq)) {
      const item = this.pendingUtterances.get(this.nextEmitSeq);
      this.pendingUtterances.delete(this.nextEmitSeq);
      this.nextEmitSeq += 1;
      if (item) {
        this.commitTranscribedUtterance(item.speaker, item.text);
      }
    }
  }

  private commitTranscribedUtterance(speaker: Speaker, text: string): void {
    // Prevent repeated or overlapping partial segments from the same speaker within 6 seconds.
    const now = Date.now();
    const normNew = normalizeUtteranceForDedup(text);
    const normPrev = this.lastUtterance
      ? normalizeUtteranceForDedup(this.lastUtterance.text)
      : "";
    if (
      this.lastUtterance &&
      this.lastUtterance.speaker === speaker &&
      now - this.lastUtterance.ts < 6000 &&
      normNew.length > 0 &&
      (normPrev === normNew ||
        (normNew.length >= 12 && normPrev.includes(normNew)) ||
        (now - this.lastUtterance.ts < 2000 &&
          normPrev.length >= 16 &&
          normNew.startsWith(normPrev)))
    ) {
      return;
    }
    if (isLikelyCrossSpeakerEcho(this.lastUtterance, speaker, text, now)) {
      return;
    }
    this.lastUtterance = { speaker, text, ts: now };

    this.pushEntry(speaker, text, "live");

    const s = this.cb.getSettings();
    let triggeredAnswer = false;
    if (speaker === "them" && s.behavior.autoAnswer) {
      if (!s.behavior.autoAnswerQuestionsOnly || looksLikeQuestion(text)) {
        // H3: Debounce/coalesce rapid "them" utterances to avoid auto-answer spam
        this.scheduleAutoAnswer(text);
        triggeredAnswer = true;
      }
    }
    if (!triggeredAnswer) {
      void this.triggerSummaryIfEligible();
    }
  }

  /** H3: Schedule auto-answer with debounce to coalesce rapid utterances */
  private scheduleAutoAnswer(text: string): void {
    const myGeneration = this.sessionGeneration;
    this.pendingAutoAnswerContext.push(text);
    if (this.autoAnswerDebounceTimer) {
      clearTimeout(this.autoAnswerDebounceTimer);
      this.autoAnswerDebounceTimer = null;
    }
    if (this.autoAnswerDebounceMs <= 0) {
      // Debounce disabled - trigger immediately
      const combined = this.pendingAutoAnswerContext.join(" ");
      this.pendingAutoAnswerContext = [];
      this.answer(combined, {
        focusRole: "other",
        focusSource: "live",
        action: "answer",
      });
    } else {
      this.autoAnswerDebounceTimer = setTimeout(() => {
        this.autoAnswerDebounceTimer = null;
        if (!this.isGenerationActive(myGeneration) || !this.audioActive) {
          this.pendingAutoAnswerContext = [];
          return;
        }
        const combined = this.pendingAutoAnswerContext.join(" ");
        this.pendingAutoAnswerContext = [];
        this.answer(combined, {
          focusRole: "other",
          focusSource: "live",
          action: "answer",
        });
      }, this.autoAnswerDebounceMs);
    }
  }

  private pushEntry(speaker: Speaker, text: string, source: InputSource = "live"): void {
    if (this.sessionState !== "active" || !this.activeSessionId) return;
    const entry: TranscriptEntry = {
      id: this.createId(),
      speaker,
      source,
      sessionId: this.activeSessionId,
      sessionGeneration: this.sessionGeneration,
      text,
      ts: Date.now(),
      final: true,
    };
    this.cb.onTranscript(entry);
    const turn: ConversationTurn = {
      seq: ++this.turnSeqCounter,
      role: speaker === "you" ? "user" : "other",
      speaker,
      source,
      text,
    };
    if (!this.openingGoalTurn && isSubstantiveOpeningTurn(turn)) {
      this.openingGoalTurn = { ...turn };
    }
    this.history.push(turn);
    if (this.history.length > MAX_PIPELINE_HISTORY) {
      this.history = this.history.slice(-MAX_PIPELINE_HISTORY);
    }
  }

  /**
   * Submits a manually typed question into the active session.
   * Rejects cleanly (returns false) when no session is active (`idle` / `stopping` / `ended`).
   */
  askManual(question: string, opts?: { userConfirmedExternalSend?: boolean }): boolean {
    if (this.sessionState !== "active" || !this.activeSessionId) {
      this.diagnostics.rejectedStaleResults += 1;
      return false;
    }
    // M3: Input sanitization - max length, basic sanitization
    const MAX_QUESTION_LENGTH = 4000;
    const clean = question.trim().slice(0, MAX_QUESTION_LENGTH);
    if (!clean) return false;
    // Remove control characters except newlines/tabs
    // eslint-disable-next-line no-control-regex
    const sanitized = clean.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, "");
    if (!sanitized.trim()) return false;
    this.pushEntry("you", sanitized, "manual");
    return this.answer(sanitized, {
      focusRole: "user",
      focusSource: "manual",
      action: "answer",
      ...(opts?.userConfirmedExternalSend !== undefined
        ? { userConfirmedExternalSend: opts.userConfirmedExternalSend }
        : {}),
    });
  }

  private clearSessionConversationBuffers(preserveSessionContext = false): void {
    this.history = [];
    this.openingGoalTurn = null;
    this.draftLineage.clear();
    this.resetRollingSummaryState();
    if (!preserveSessionContext) {
      this.sessionContext = createEmptySessionContext();
    }
    this.lastUtterance = null;
    this.lastCompletedAnswer = null;
  }

  private appendDraftLineage(turnSeq: number, action: LlmRequestAction, text: string): void {
    const clean = text.trim();
    if (!clean || turnSeq <= 0) return;
    const existing = this.draftLineage.get(turnSeq) ?? [];
    if (existing.length > 0 && existing[existing.length - 1].text === clean) return;
    const next: AnswerDraft[] = [
      ...existing,
      {
        id: this.createId(),
        action,
        text: clean,
        createdAt: Date.now(),
      },
    ].slice(-MAX_DRAFTS_PER_ANSWER);
    this.draftLineage.set(turnSeq, next);
  }

  /** Returns preserved draft versions (`answer` / `shorter` / `regenerate`) for a turn or latest answer. */
  getAnswerDrafts(turnSeq?: number): readonly AnswerDraft[] {
    if (turnSeq !== undefined) {
      return this.draftLineage.get(turnSeq) ?? [];
    }
    for (let i = this.history.length - 1; i >= 0; i--) {
      const seq = this.history[i].seq;
      if (this.history[i].role === "assistant" && seq !== undefined) {
        return this.draftLineage.get(seq) ?? [];
      }
    }
    return [];
  }

  getHistory(): readonly ConversationTurn[] {
    return this.history;
  }

  private buildHistoryForRequest(
    focusText: string,
    focusRole: "user" | "other",
    action: LlmRequestAction,
    previousAnswer: string | undefined,
  ): ConversationTurn[] {
    const watermark = this.rollingSummary?.lastSummarizedTurnSeq;
    const hasCoveredObjectiveSummary = Boolean(
      this.rollingSummary && this.rollingSummary.sections.objective.trim().length > 0,
    );
    return selectConversationHistoryWindow(this.history, {
      focusText,
      focusRole,
      explicitFocusRole: true,
      isRefinement: action === "shorter" || action === "regenerate",
      previousAnswer: (previousAnswer ?? "").trim(),
      summarizedUpToSeq: watermark,
      hasCoveredObjectiveSummary,
      hasExplicitSessionFocus: Boolean(this.getSessionContext().focus),
      openingTurnHint: this.openingGoalTurn,
      maxTurns: MAX_REQUEST_HISTORY_TURNS,
    }).turns;
  }

  private recordAssistantAnswer(
    finalAnswer: string,
    action: LlmRequestAction,
    previousAnswer: string | undefined,
  ): void {
    const clean = finalAnswer.trim();
    if (!clean) return;

    if (action === "shorter" || action === "regenerate") {
      const prevClean = (previousAnswer ?? "").trim();
      if (prevClean) {
        for (let i = this.history.length - 1; i >= 0; i--) {
          if (this.history[i].role === "assistant" && this.history[i].text.trim() === prevClean) {
            const seq = this.history[i].seq ?? ++this.turnSeqCounter;
            this.appendDraftLineage(seq, "answer", this.history[i].text);
            this.appendDraftLineage(seq, action, clean);
            this.history[i] = { ...this.history[i], seq, role: "assistant", text: clean };
            return;
          }
        }
      }
      if (
        this.history.length > 0 &&
        this.history[this.history.length - 1].role === "assistant"
      ) {
        const lastIdx = this.history.length - 1;
        const seq = this.history[lastIdx].seq ?? ++this.turnSeqCounter;
        this.appendDraftLineage(seq, "answer", this.history[lastIdx].text);
        this.appendDraftLineage(seq, action, clean);
        this.history[lastIdx] = {
          ...this.history[lastIdx],
          seq,
          role: "assistant",
          text: clean,
        };
        return;
      }
    }

    const seq = ++this.turnSeqCounter;
    this.appendDraftLineage(seq, action, clean);
    this.history.push({ seq, role: "assistant", text: clean });
    if (this.history.length > MAX_PIPELINE_HISTORY) {
      this.history = this.history.slice(-MAX_PIPELINE_HISTORY);
    }
  }

  /**
   * Triggers incremental rolling-summary generation if the current active session has
   * enough unsummarized older turns beyond the trailing recent window and passes cooldown/readiness.
   */
  async triggerSummaryIfEligible(): Promise<boolean> {
    if (
      !this.summarizeFn ||
      this.sessionState !== "active" ||
      !this.activeSessionId ||
      this.summaryInFlight ||
      this.cancelAnswer !== null
    ) {
      return false;
    }

    const settings = this.cb.getSettings();
    if (!isAiReady(settings).ready) return false;

    if (
      this.lastSummaryFailureAt > 0 &&
      Date.now() - this.lastSummaryFailureAt < SUMMARY_FAILURE_COOLDOWN_MS
    ) {
      return false;
    }

    const selection = selectTurnsForSummaryBatch(this.history, this.rollingSummary);
    if (!selection.shouldSummarize) return false;

    const mySessionId = this.activeSessionId;
    const myGeneration = this.sessionGeneration;
    const myJobVersion = ++this.summaryJobVersion;
    const nextSummaryVersion = (this.rollingSummary?.summaryVersion ?? 0) + 1;

    const ctx = this.cb.getSessionContext?.();
    const hasProtectedContext = Boolean(
      ctx?.liveInterviewContext?.locked ||
        ctx?.sourceCvVersionId?.trim() ||
        settings.context.persona === "interview",
    );
    const req: RollingSummaryRequest = {
      requestId: this.createId(),
      sessionId: mySessionId,
      sessionGeneration: myGeneration,
      summaryVersion: nextSummaryVersion,
      persona: settings.context.persona,
      existingSummary: this.rollingSummary,
      turnsToSummarize: selection.batch.map((t) => ({ ...t })),
      fromTurnSeq: selection.fromTurnSeq,
      toTurnSeq: selection.toTurnSeq,
      hasProtectedContext,
      userConfirmedExternalSend: Boolean(ctx?.liveInterviewContext?.externalAiConsented),
    };

    this.summaryInFlight = true;
    this.summaryStatus = "updating";
    this.diagnostics.summaryStatus = "updating";
    this.diagnostics.summaryAttempts = (this.diagnostics.summaryAttempts ?? 0) + 1;
    this.cb.onSummaryChange?.(this.rollingSummary, "updating");

    try {
      const result = await this.summarizeFn(req);

      // Strict stale-result & concurrency guard: reject if session changed, ended, or superseded.
      if (
        this.sessionState !== "active" ||
        this.activeSessionId !== mySessionId ||
        this.sessionGeneration !== myGeneration ||
        this.summaryJobVersion !== myJobVersion
      ) {
        this.diagnostics.rejectedStaleResults += 1;
        return false;
      }

      const validSummary = result.ok && result.summary ? validateRollingSummary(result.summary) : null;
      if (
        validSummary &&
        validSummary.sessionId === mySessionId &&
        validSummary.sessionGeneration === myGeneration &&
        validSummary.summaryVersion === req.summaryVersion &&
        validSummary.lastSummarizedTurnSeq === req.toTurnSeq
      ) {
        this.rollingSummary = validSummary;
        this.summaryStatus = "updated";
        this.diagnostics.summaryStatus = "updated";
        this.diagnostics.summarySuccesses = (this.diagnostics.summarySuccesses ?? 0) + 1;
        this.diagnostics.summaryCoveredTurns = validSummary.coveredTurnCount;
        this.diagnostics.summaryLastDurationMs = result.durationMs;
        this.diagnostics.summaryEstimatedTokens = result.estimatedTokens ?? null;
        this.diagnostics.summaryRetainedAfterFailure = false;
        this.cb.onSummaryChange?.(validSummary, "updated");
        this.emitSessionSync();
        return true;
      }

      if (result.errorCategory === "cancelled") {
        const fallbackStatus: RollingSummaryStatus = this.rollingSummary ? "updated" : "idle";
        this.summaryStatus = fallbackStatus;
        this.diagnostics.summaryStatus = fallbackStatus;
        this.cb.onSummaryChange?.(this.rollingSummary, fallbackStatus);
        this.emitSessionSync();
        return false;
      }

      this.lastSummaryFailureAt = Date.now();
      this.summaryStatus = "unavailable";
      this.diagnostics.summaryStatus = "unavailable";
      this.diagnostics.summaryFailures = (this.diagnostics.summaryFailures ?? 0) + 1;
      this.diagnostics.summaryLastDurationMs = result.durationMs;
      this.diagnostics.summaryRetainedAfterFailure = Boolean(this.rollingSummary);
      this.cb.onSummaryChange?.(this.rollingSummary, "unavailable");
      this.emitSessionSync();
      return false;
    } catch {
      if (
        this.sessionState !== "active" ||
        this.activeSessionId !== mySessionId ||
        this.sessionGeneration !== myGeneration ||
        this.summaryJobVersion !== myJobVersion
      ) {
        this.diagnostics.rejectedStaleResults += 1;
        return false;
      }
      this.lastSummaryFailureAt = Date.now();
      this.summaryStatus = "unavailable";
      this.diagnostics.summaryStatus = "unavailable";
      this.diagnostics.summaryFailures = (this.diagnostics.summaryFailures ?? 0) + 1;
      this.diagnostics.summaryRetainedAfterFailure = Boolean(this.rollingSummary);
      this.cb.onSummaryChange?.(this.rollingSummary, "unavailable");
      this.emitSessionSync();
      return false;
    } finally {
      if (this.summaryJobVersion === myJobVersion) {
        this.summaryInFlight = false;
      }
    }
  }

  answer(focus: string, opts?: AnswerOptions): boolean {
    if (this.sessionState !== "active" || !this.activeSessionId) {
      this.diagnostics.rejectedStaleResults += 1;
      return false;
    }

    const cleanFocus = focus.trim();
    if (!cleanFocus) return false;

    // Clear any pending debounced auto-answer so an explicit/manual question is never overwritten.
    if (this.autoAnswerDebounceTimer) {
      clearTimeout(this.autoAnswerDebounceTimer);
      this.autoAnswerDebounceTimer = null;
      this.pendingAutoAnswerContext = [];
    }

    const action: LlmRequestAction =
      opts?.action ?? (opts?.shorter ? "shorter" : opts?.regenerate ? "regenerate" : "answer");

    // Prevent refinements referencing an answer from a previous ended session.
    if (
      (action === "shorter" || action === "regenerate") &&
      opts?.sourceSessionId !== undefined &&
      opts.sourceSessionId !== this.activeSessionId
    ) {
      this.diagnostics.rejectedStaleResults += 1;
      return false;
    }

    const mySessionId = this.activeSessionId;
    const myGeneration = this.sessionGeneration;
    const seq = ++this.answerSeq;
    if (this.cancelAnswer) {
      this.diagnostics.invalidatedRequests += 1;
      this.cancelAnswer();
    }

    const provider = this.cb.getSettings().llm.provider;
    const focusRole: "user" | "other" =
      opts?.focusRole ?? (opts?.focusSource === "manual" ? "user" : "other");
    const focusSource: InputSource =
      opts?.focusSource ?? (focusRole === "user" ? "manual" : "live");

    const fallbackPrevious =
      (action === "shorter" || action === "regenerate") &&
      opts?.previousAnswer === undefined &&
      this.lastCompletedAnswer?.sessionId === mySessionId &&
      this.lastCompletedAnswer?.question === cleanFocus
        ? this.lastCompletedAnswer.text
        : undefined;
    const previousAnswer = (opts?.previousAnswer ?? fallbackPrevious)?.trim() || undefined;

    const effectiveSessionContext = this.getSessionContext();
    const activeSummary =
      this.rollingSummary && this.rollingSummary.sessionId === mySessionId
        ? this.rollingSummary
        : undefined;
    const req: LlmRequest = {
      requestId: this.createId(),
      sessionId: mySessionId,
      sessionGeneration: myGeneration,
      history: this.buildHistoryForRequest(cleanFocus, focusRole, action, previousAnswer),
      focus: cleanFocus,
      focusRole,
      focusSource,
      action,
      shorter: action === "shorter" || undefined,
      ...(previousAnswer ? { previousAnswer } : {}),
      ...(hasPopulatedSessionContext(effectiveSessionContext)
        ? { sessionContext: effectiveSessionContext }
        : {}),
      ...(opts?.userConfirmedExternalSend !== undefined
        ? { userConfirmedExternalSend: opts.userConfirmedExternalSend }
        : {}),
      ...(activeSummary ? { rollingSummary: activeSummary } : {}),
    };

    let fullAnswer = "";
    this.cb.onAnswerStart({
      sessionId: mySessionId,
      sessionGeneration: myGeneration,
      question: cleanFocus,
      shorter: action === "shorter" || undefined,
      regenerate: action === "regenerate" || undefined,
      focusRole,
      focusSource,
    });

    const RENDERER_STREAM_WATCHDOG_MS = 160_000;
    let settled = false;
    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
    const clearWatchdog = (): void => {
      if (watchdogTimer) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };
    const armWatchdog = (): void => {
      clearWatchdog();
      watchdogTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const cancelFn = this.cancelAnswer;
        this.cancelAnswer = null;
        try {
          cancelFn?.();
        } catch {
          // Ignore teardown errors on watchdog timeout
        }
        if (seq !== this.answerSeq || !this.isGenerationActive(myGeneration)) {
          return;
        }
        const fb = formatProviderError(provider, new Error("Stream timed out"), {
          timedOut: true,
          interrupted: fullAnswer.length > 0,
        });
        this.cb.onFeedback?.(fb);
        this.cb.onError(fb.message, { errorCategory: "timeout" });
        this.cb.onAnswerDone({
          sessionGeneration: myGeneration,
          succeeded: false,
          regenerate: action === "regenerate" || undefined,
          shorter: action === "shorter" || undefined,
        });
      }, RENDERER_STREAM_WATCHDOG_MS);
      (watchdogTimer as unknown as { unref?: () => void }).unref?.();
    };

    const rawCancel = this.requestAnswerFn(req, {
      onToken: (delta) => {
        if (settled || seq !== this.answerSeq || !this.isGenerationActive(myGeneration)) {
          this.diagnostics.rejectedStaleResults += 1;
          return;
        }
        armWatchdog();
        fullAnswer += delta;
        this.cb.onAnswerDelta(delta, myGeneration);
      },
      onCancel: () => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        if (seq !== this.answerSeq || !this.isGenerationActive(myGeneration)) {
          this.diagnostics.rejectedStaleResults += 1;
          return;
        }
        this.cancelAnswer = null;
        this.cb.onAnswerCancel?.({ sessionGeneration: myGeneration });
      },
      onDone: (doneMeta) => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        if (seq !== this.answerSeq || !this.isGenerationActive(myGeneration)) {
          this.diagnostics.rejectedStaleResults += 1;
          return;
        }
        this.cancelAnswer = null;
        const trimmedAnswer = fullAnswer.trim();
        if (trimmedAnswer.length === 0) {
          const fb = formatProviderError(provider, null, { empty: true });
          this.cb.onFeedback?.(fb);
          this.cb.onError(fb.message, { errorCategory: "empty" });
          this.cb.onAnswerDone({
            sessionGeneration: myGeneration,
            succeeded: false,
            regenerate: action === "regenerate" || undefined,
            shorter: action === "shorter" || undefined,
            ...(doneMeta?.contextStatus ? { contextStatus: doneMeta.contextStatus } : {}),
          });
          return;
        }
        this.recordAssistantAnswer(trimmedAnswer, action, previousAnswer);
        this.lastCompletedAnswer = {
          question: cleanFocus,
          text: trimmedAnswer,
          sessionId: mySessionId,
        };
        this.cb.onAnswerDone({
          sessionGeneration: myGeneration,
          succeeded: true,
          regenerate: action === "regenerate" || undefined,
          shorter: action === "shorter" || undefined,
          ...(doneMeta?.contextStatus ? { contextStatus: doneMeta.contextStatus } : {}),
        });
        void this.triggerSummaryIfEligible();
      },
      onError: (m, errMeta) => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        if (seq !== this.answerSeq || !this.isGenerationActive(myGeneration)) {
          this.diagnostics.rejectedStaleResults += 1;
          return;
        }
        this.cancelAnswer = null;
        if (errMeta?.errorCategory === "consent-required") {
          const msg =
            m ||
            "External AI processing is disabled. Allow sending your CV and interview context for this session or switch to local Ollama.";
          this.cb.onError(msg, { errorCategory: "consent-required" });
          this.cb.onAnswerDone({
            sessionGeneration: myGeneration,
            succeeded: false,
            regenerate: action === "regenerate" || undefined,
            shorter: action === "shorter" || undefined,
          });
          return;
        }
        const fb = formatProviderError(provider, m, {
          interrupted: fullAnswer.length > 0,
          empty: errMeta?.errorCategory === "empty",
        });
        // Preserve already-sanitized main-process phrasing when present.
        const resolved = { ...fb, message: m || fb.message };
        this.cb.onFeedback?.(resolved);
        this.cb.onError(resolved.message, errMeta);
        this.cb.onAnswerDone({
          sessionGeneration: myGeneration,
          succeeded: false,
          regenerate: action === "regenerate" || undefined,
          shorter: action === "shorter" || undefined,
        });
      },
    });
    if (!settled) {
      armWatchdog();
      this.cancelAnswer = () => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        rawCancel();
      };
    }
    return true;
  }

  answerLatest(): void {
    if (this.sessionState !== "active" || !this.activeSessionId) {
      this.cb.onNotice?.(
        "No active conversation session yet. Start listening or ask a question below.",
        "info",
        "answer:no-session",
      );
      return;
    }
    for (let i = this.history.length - 1; i >= 0; i--) {
      const turn = this.history[i];
      const role = turn.role ?? (turn.speaker === "you" ? "user" : "other");
      if (role === "other") {
        this.answer(turn.text, {
          focusRole: "other",
          focusSource: turn.source ?? "live",
          action: "answer",
        });
        return;
      }
    }
    for (let i = this.history.length - 1; i >= 0; i--) {
      const turn = this.history[i];
      const role = turn.role ?? (turn.speaker === "you" ? "user" : "other");
      if (role === "user" && turn.source === "manual") {
        this.answer(turn.text, {
          focusRole: "user",
          focusSource: "manual",
          action: "answer",
        });
        return;
      }
    }
    this.cb.onNotice?.(
      "No question detected yet. Start listening or type a question below.",
      "info",
      "answer:no-question",
    );
  }

  /**
   * Starts a manual text-only session using an optional stable session ID.
   */
  startManualSessionWithId(stableSessionId?: string): boolean {
    if (this.sessionState === "starting") return false;
    if (this.sessionState === "active" && this.activeSessionId) {
      if (stableSessionId) this.activeSessionId = stableSessionId;
      return true;
    }
    this.teardownAudioResources();
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.clearSessionConversationBuffers(true);
    this.sessionGeneration += 1;
    this.activeSessionId = stableSessionId || this.createId();
    this.audioActive = false;
    this.diagnostics = {
      ...this.diagnostics,
      startedAt: Date.now(),
      endedAt: null,
    };
    this.transitionState("starting", "start-manual");
    this.transitionState("active", "start-manual");
    return true;
  }

  /** Rewinds pipeline conversation history cleanly to match an edited earlier user turn. */
  truncateHistoryForEdit(keepMessageCount: number): void {
    const keepTurns: ConversationTurn[] = [];
    let count = 0;
    for (const turn of this.history) {
      if (turn.role === "user" || turn.role === "other" || turn.role === "assistant") {
        if (count >= keepMessageCount) break;
        count += 1;
      }
      keepTurns.push(turn);
    }
    this.history = keepTurns;
    const lastAssistant = [...keepTurns].reverse().find((t) => t.role === "assistant");
    const lastUser = [...keepTurns].reverse().find((t) => t.role !== "assistant");
    this.lastCompletedAnswer =
      lastAssistant && this.activeSessionId
        ? { question: lastUser?.text ?? "", text: lastAssistant.text, sessionId: this.activeSessionId }
        : null;
  }

  /** Restores an ordinary non-interview conversation thread or v1 snapshot cleanly without opening audio hardware. */
  hydrateSavedConversation(
    snapshot: PersistedConversationSnapshot | ConversationThread,
  ): boolean {
    if (this.sessionState !== "idle" && this.sessionState !== "ended") {
      return false;
    }
    const threadMessages =
      "messages" in snapshot && Array.isArray(snapshot.messages) && snapshot.messages.length > 0
        ? snapshot.messages
        : buildMessagesFromLegacySnapshot(snapshot);

    if (
      threadMessages.length === 0 &&
      snapshot.transcript.length === 0 &&
      snapshot.previousAnswers.length === 0 &&
      !snapshot.answer.trim()
    ) {
      return false;
    }

    this.teardownAudioResources();
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.clearSessionConversationBuffers(true);

    this.sessionGeneration += 1;
    this.activeSessionId = "id" in snapshot && snapshot.id ? snapshot.id : this.createId();
    this.audioActive = false;

    const restoredTurns: ConversationTurn[] = [];
    let seq = 0;
    for (const msg of threadMessages) {
      seq += 1;
      const turn: ConversationTurn =
        msg.role === "assistant"
          ? { seq, role: "assistant", text: msg.text }
          : {
              seq,
              role: "user",
              speaker: "you",
              source: msg.source ?? "manual",
              text: msg.text,
            };
      if (!this.openingGoalTurn && isSubstantiveOpeningTurn(turn)) {
        this.openingGoalTurn = { ...turn };
      }
      restoredTurns.push(turn);
    }

    const lastAssistant = [...threadMessages].reverse().find((m) => m.role === "assistant");
    const lastUser = [...threadMessages].reverse().find((m) => m.role === "user");
    const latestAnswer =
      lastAssistant?.text.trim() ||
      snapshot.answer.trim() ||
      snapshot.previousAnswers[snapshot.previousAnswers.length - 1]?.text.trim() ||
      "";
    const latestQuestion =
      lastUser?.text.trim() ||
      snapshot.lastQuestion.trim() ||
      snapshot.previousAnswers[snapshot.previousAnswers.length - 1]?.question.trim() ||
      "";
    if (latestAnswer) {
      this.lastCompletedAnswer = {
        question: latestQuestion,
        text: latestAnswer,
        sessionId: this.activeSessionId,
      };
    }

    this.turnSeqCounter = seq;
    this.history = restoredTurns.slice(-MAX_PIPELINE_HISTORY);
    this.diagnostics = {
      ...this.diagnostics,
      startedAt: ("createdAt" in snapshot ? snapshot.createdAt : snapshot.updatedAt) || Date.now(),
      endedAt: null,
    };
    this.transitionState("starting", "start-manual");
    this.transitionState("active", "start-manual");
    return true;
  }

  /** Returns the active conversation/thread session identifier. */
  getSessionId(): string | null {
    return this.activeSessionId;
  }

  /** Ends and isolates any active/pending session while preserving persistent app settings. */
  reset(): void {
    this.endSession("clear-session");
  }
}
