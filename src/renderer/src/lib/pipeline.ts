import type {
  RendererSettings,
  Speaker,
  TranscriptEntry,
  ConversationTurn,
  InputSource,
  LlmRequest,
  LlmRequestAction,
} from "@shared/types";
import {
  formatProviderError,
  formatSttError,
  type FormattedFeedback,
} from "../../../shared/feedback";
import { AudioEngine, type AudioEngineOptions } from "./audio";
import { transcribeUtterance } from "./stt";
import { requestAnswer } from "./llm";
import { looksLikeQuestion } from "./questions";
import { warmupLocalWhisper } from "./localWhisperClient";

export interface AudioEngineLike {
  start: () => Promise<void>;
  stop: () => void;
}

export interface PipelineDeps {
  createAudioEngine?: (opts: AudioEngineOptions) => AudioEngineLike;
  transcribeUtterance?: typeof transcribeUtterance;
  requestAnswer?: typeof requestAnswer;
  warmupLocalWhisper?: typeof warmupLocalWhisper;
  createId?: () => string;
}

export interface AnswerOptions {
  shorter?: boolean;
  regenerate?: boolean;
  action?: LlmRequestAction;
  previousAnswer?: string;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
}

export interface PipelineCallbacks {
  getSettings: () => RendererSettings;
  onTranscript: (e: TranscriptEntry) => void;
  onLevel?: (speaker: Speaker, level: number) => void;
  onTranscribing?: (active: boolean) => void;
  onStatus: (s: string) => void;
  onError: (message: string) => void;
  onFeedback?: (fb: FormattedFeedback) => void;
  onNotice?: (message: string, tone?: "info" | "warning" | "success", dedupeKey?: string) => void;
  onAnswerStart: (meta: {
    question: string;
    shorter?: boolean;
    regenerate?: boolean;
    focusRole?: "user" | "other";
    focusSource?: InputSource;
  }) => void;
  onAnswerDelta: (delta: string) => void;
  onAnswerDone: (meta: { succeeded: boolean; regenerate?: boolean; shorter?: boolean }) => void;
}

const NOISE_ONLY_RE =
  /^([[(]?\s*(blank_audio|silence|inaudible|music|applause)\s*[\])]?|\.{2,}|\W+)$/i;

/** Returns cleaned transcript text, or "" if the output is empty / Whisper silence artifact. */
export function sanitizeTranscriptText(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || NOISE_ONLY_RE.test(text)) return "";
  return text;
}

const MAX_PIPELINE_HISTORY = 40;
const MAX_REQUEST_HISTORY_TURNS = 14;

/**
 * Orchestrates the real-time loop: audio -> VAD/utterance -> STT -> transcript
 * -> (auto or manual) LLM answer. Owns the rolling conversation history.
 */
export class Pipeline {
  private engine: AudioEngineLike | null = null;
  private starting = false;
  private sessionId = 0;
  private answerSeq = 0;
  private activeTranscriptions = 0;
  private lastUtterance: { speaker: Speaker; text: string; ts: number } | null = null;
  private history: ConversationTurn[] = [];
  private lastCompletedAnswer: { question: string; text: string } | null = null;
  private cancelAnswer: (() => void) | null = null;
  private readonly createEngine: (opts: AudioEngineOptions) => AudioEngineLike;
  private readonly transcribeFn: typeof transcribeUtterance;
  private readonly requestAnswerFn: typeof requestAnswer;
  private readonly warmupFn: typeof warmupLocalWhisper;
  private readonly createId: () => string;
  // Track in-flight transcription promises for clean shutdown
  private transcriptionControllers: AbortController[] = [];
  private readonly transcriptionTimeoutMs = 5000;

  constructor(
    private cb: PipelineCallbacks,
    deps?: PipelineDeps,
  ) {
    this.createEngine = deps?.createAudioEngine ?? ((opts) => new AudioEngine(opts));
    this.transcribeFn = deps?.transcribeUtterance ?? transcribeUtterance;
    this.requestAnswerFn = deps?.requestAnswer ?? requestAnswer;
    this.warmupFn = deps?.warmupLocalWhisper ?? warmupLocalWhisper;
    this.createId = deps?.createId ?? (() => crypto.randomUUID());
  }

  get running(): boolean {
    return this.engine !== null;
  }

  async start(): Promise<void> {
    if (this.engine || this.starting) return;
    this.starting = true;
    const mySession = ++this.sessionId;

    try {
      const s = this.cb.getSettings();
      const isLocalWhisper = s.stt.provider === "local-whisper";

      const engine = this.createEngine({
        micEnabled: s.capture.micEnabled,
        systemEnabled: s.capture.systemEnabled,
        micDeviceId: s.capture.micDeviceId,
        vadThreshold: s.capture.vadThreshold,
        silenceMs: s.capture.silenceMs,
        onUtterance: (speaker, samples) => {
          void this.handleUtterance(speaker, samples, mySession);
        },
        onLevel: this.cb.onLevel,
        onError: this.cb.onError,
        onFeedback: this.cb.onFeedback,
      });

      this.cb.onStatus("Requesting audio access…");
      await engine.start();

      // If stop() ran while audio permissions/setup were pending, tear down immediately.
      if (mySession !== this.sessionId) {
        engine.stop();
        return;
      }

      this.engine = engine;

      if (isLocalWhisper) {
        this.cb.onStatus("Preparing local speech model…");
        this.warmupFn(s.stt.model || "Xenova/whisper-base")
          .then(() => {
            if (this.sessionId === mySession && this.engine === engine) {
              this.cb.onStatus("Listening to your conversation.");
            }
          })
          .catch((err) => {
            if (this.sessionId === mySession && this.engine === engine) {
              const fb = formatSttError("local-whisper", err);
              this.cb.onFeedback?.(fb);
              this.cb.onError(fb.message);
              this.cb.onStatus("Audio active (speech model error)");
            }
          });
      } else {
        this.cb.onStatus("Listening to your conversation.");
      }
    } finally {
      if (this.sessionId === mySession) {
        this.starting = false;
      }
    }
  }

  stop(): void {
    this.sessionId += 1;
    this.answerSeq += 1;

    // Abort all in-flight transcriptions
    for (const controller of this.transcriptionControllers) {
      controller.abort();
    }
    // Wait briefly for transcription promises to settle (cleanup, not blocking indefinitely)
    if (this.transcriptionControllers.length > 0) {
      const waitForTranscriptions = async (): Promise<void> => {
        const start = Date.now();
        while (this.transcriptionControllers.length > 0 && Date.now() - start < this.transcriptionTimeoutMs) {
          await new Promise((r) => setTimeout(r, 50));
        }
      };
      // Fire-and-forget; stop() is synchronous but we don't want to block the UI thread
      // The sessionId increment above ensures any late completions are discarded.
      void waitForTranscriptions();
    }

    this.engine?.stop();
    this.engine = null;
    this.starting = false;
    this.activeTranscriptions = 0;
    this.cb.onTranscribing?.(false);
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.cb.onStatus("Ready when you are.");
  }

  private async handleUtterance(
    speaker: Speaker,
    samples: Float32Array,
    sessionAtStart: number,
  ): Promise<void> {
    if (sessionAtStart !== this.sessionId) return;

    const controller = new AbortController();
    this.transcriptionControllers.push(controller);
    this.activeTranscriptions += 1;
    this.cb.onTranscribing?.(true);

    let text = "";
    try {
      // Wrap transcription in a promise that can be aborted
      const raw = await Promise.race([
        this.transcribeFn(this.cb.getSettings(), speaker, samples),
        new Promise<never>((_, reject) => {
          const onAbort = (): void => reject(new DOMException("Aborted", "AbortError"));
          controller.signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
      text = sanitizeTranscriptText(raw);
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (!aborted && sessionAtStart === this.sessionId) {
        const provider = this.cb.getSettings().stt.provider;
        const fb = formatSttError(provider, err);
        this.cb.onFeedback?.(fb);
        this.cb.onError(fb.message);
      }
      return;
    } finally {
      // Remove this controller from the tracking array
      const idx = this.transcriptionControllers.indexOf(controller);
      if (idx >= 0) this.transcriptionControllers.splice(idx, 1);
      if (sessionAtStart === this.sessionId) {
        this.activeTranscriptions = Math.max(0, this.activeTranscriptions - 1);
        this.cb.onTranscribing?.(this.activeTranscriptions > 0);
      }
    }

    // Discard transcriptions completed after stop()/restart.
    if (sessionAtStart !== this.sessionId || !text) return;

    // Prevent repeated identical segments from the same speaker within 3.5 seconds.
    const now = Date.now();
    if (
      this.lastUtterance &&
      this.lastUtterance.speaker === speaker &&
      this.lastUtterance.text.toLowerCase() === text.toLowerCase() &&
      now - this.lastUtterance.ts < 3500
    ) {
      return;
    }
    this.lastUtterance = { speaker, text, ts: now };

    this.pushEntry(speaker, text, "live");

    const s = this.cb.getSettings();
    if (speaker === "them" && s.behavior.autoAnswer) {
      if (!s.behavior.autoAnswerQuestionsOnly || looksLikeQuestion(text)) {
        this.answer(text, {
          focusRole: "other",
          focusSource: "live",
          action: "answer",
        });
      }
    }
  }

  private pushEntry(speaker: Speaker, text: string, source: InputSource = "live"): void {
    const entry: TranscriptEntry = {
      id: this.createId(),
      speaker,
      source,
      text,
      ts: Date.now(),
      final: true,
    };
    this.cb.onTranscript(entry);
    this.history.push({
      role: speaker === "you" ? "user" : "other",
      speaker,
      source,
      text,
    });
    if (this.history.length > MAX_PIPELINE_HISTORY) {
      this.history = this.history.slice(-MAX_PIPELINE_HISTORY);
    }
  }

  /** Lets the user type a question manually (recorded explicitly as user input, not other speaker). */
  askManual(question: string): void {
    const clean = question.trim();
    if (!clean) return;
    this.pushEntry("you", clean, "manual");
    this.answer(clean, {
      focusRole: "user",
      focusSource: "manual",
      action: "answer",
    });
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
    const copy = this.history.map((turn) => ({ ...turn }));
    const prevClean = (previousAnswer ?? "").trim();

    if ((action === "shorter" || action === "regenerate") && copy.length > 0) {
      const last = copy[copy.length - 1];
      if (last.role === "assistant" && (!prevClean || last.text.trim() === prevClean)) {
        copy.pop();
      }
    }

    if (copy.length > 0 && focusText) {
      const last = copy[copy.length - 1];
      const lastRole = last.role ?? (last.speaker === "you" ? "user" : "other");
      if (lastRole !== "assistant" && lastRole === focusRole && last.text.trim() === focusText) {
        copy.pop();
      }
    }

    return copy.slice(-MAX_REQUEST_HISTORY_TURNS);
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
            this.history[i] = { role: "assistant", text: clean };
            return;
          }
        }
      }
      if (
        this.history.length > 0 &&
        this.history[this.history.length - 1].role === "assistant"
      ) {
        this.history[this.history.length - 1] = { role: "assistant", text: clean };
        return;
      }
    }

    this.history.push({ role: "assistant", text: clean });
    if (this.history.length > MAX_PIPELINE_HISTORY) {
      this.history = this.history.slice(-MAX_PIPELINE_HISTORY);
    }
  }

  answer(focus: string, opts?: AnswerOptions): void {
    const cleanFocus = focus.trim();
    if (!cleanFocus) return;

    const seq = ++this.answerSeq;
    this.cancelAnswer?.();
    const provider = this.cb.getSettings().llm.provider;

    const action: LlmRequestAction =
      opts?.action ?? (opts?.shorter ? "shorter" : opts?.regenerate ? "regenerate" : "answer");
    const focusRole: "user" | "other" =
      opts?.focusRole ?? (opts?.focusSource === "manual" ? "user" : "other");
    const focusSource: InputSource =
      opts?.focusSource ?? (focusRole === "user" ? "manual" : "live");

    const fallbackPrevious =
      (action === "shorter" || action === "regenerate") &&
      opts?.previousAnswer === undefined &&
      this.lastCompletedAnswer?.question === cleanFocus
        ? this.lastCompletedAnswer.text
        : undefined;
    const previousAnswer = (opts?.previousAnswer ?? fallbackPrevious)?.trim() || undefined;

    const req: LlmRequest = {
      requestId: this.createId(),
      history: this.buildHistoryForRequest(cleanFocus, focusRole, action, previousAnswer),
      focus: cleanFocus,
      focusRole,
      focusSource,
      action,
      shorter: action === "shorter" || undefined,
      ...(previousAnswer ? { previousAnswer } : {}),
    };

    let fullAnswer = "";
    this.cb.onAnswerStart({
      question: cleanFocus,
      shorter: action === "shorter" || undefined,
      regenerate: action === "regenerate" || undefined,
      focusRole,
      focusSource,
    });
    this.cancelAnswer = this.requestAnswerFn(req, {
      onToken: (delta) => {
        if (seq !== this.answerSeq) return;
        fullAnswer += delta;
        this.cb.onAnswerDelta(delta);
      },
      onDone: () => {
        if (seq !== this.answerSeq) return;
        this.cancelAnswer = null;
        const trimmedAnswer = fullAnswer.trim();
        if (trimmedAnswer.length === 0) {
          const fb = formatProviderError(provider, null, { empty: true });
          this.cb.onFeedback?.(fb);
          this.cb.onError(fb.message);
          this.cb.onAnswerDone({
            succeeded: false,
            regenerate: action === "regenerate" || undefined,
            shorter: action === "shorter" || undefined,
          });
          return;
        }
        this.recordAssistantAnswer(trimmedAnswer, action, previousAnswer);
        this.lastCompletedAnswer = { question: cleanFocus, text: trimmedAnswer };
        this.cb.onAnswerDone({
          succeeded: true,
          regenerate: action === "regenerate" || undefined,
          shorter: action === "shorter" || undefined,
        });
      },
      onError: (m) => {
        if (seq !== this.answerSeq) return;
        this.cancelAnswer = null;
        const fb = formatProviderError(provider, m, {
          interrupted: fullAnswer.length > 0,
        });
        // Preserve already-sanitized main-process phrasing when present.
        const resolved = { ...fb, message: m || fb.message };
        this.cb.onFeedback?.(resolved);
        this.cb.onError(resolved.message);
        this.cb.onAnswerDone({
          succeeded: false,
          regenerate: action === "regenerate" || undefined,
          shorter: action === "shorter" || undefined,
        });
      },
    });
  }

  answerLatest(): void {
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

  reset(): void {
    this.answerSeq += 1;
    this.history = [];
    this.lastUtterance = null;
    this.lastCompletedAnswer = null;
    this.cancelAnswer?.();
    this.cancelAnswer = null;
  }
}
