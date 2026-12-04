import type {
  RendererSettings,
  Speaker,
  TranscriptEntry,
  ConversationTurn,
  LlmRequest,
} from "@shared/types";
import {
  formatProviderError,
  formatSttError,
  type FormattedFeedback,
} from "../../../shared/feedback";
import { AudioEngine, type UtteranceMeta } from "./audio";
import { transcribeUtterance } from "./stt";
import { requestAnswer } from "./llm";
import { looksLikeQuestion } from "./questions";
import { warmupLocalWhisper } from "./localWhisperClient";

export interface PipelineCallbacks {
  getSettings: () => RendererSettings;
  onTranscript: (e: TranscriptEntry) => void;
  onTranscriptRemove?: (id: string) => void;
  onLevel?: (speaker: Speaker, level: number) => void;
  onTranscribing?: (active: boolean) => void;
  onStatus: (s: string) => void;
  onError: (message: string) => void;
  onFeedback?: (fb: FormattedFeedback) => void;
  onNotice?: (message: string, tone?: "info" | "warning" | "success", dedupeKey?: string) => void;
  onAnswerStart: (meta: { question: string; shorter?: boolean; regenerate?: boolean }) => void;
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

/**
 * Orchestrates the real-time loop: audio -> VAD/utterance -> STT -> transcript
 * -> (auto or manual) LLM answer. Owns the rolling conversation history.
 */
export class Pipeline {
  private engine: AudioEngine | null = null;
  private starting = false;
  private activeTranscriptions = 0;
  private inFlightPartials = new Set<string>();
  private partialShownIds = new Set<string>();
  private finalizedIds = new Set<string>();
  private lastUtterance: { speaker: Speaker; text: string; ts: number } | null = null;
  private history: ConversationTurn[] = [];
  private cancelAnswer: (() => void) | null = null;

  constructor(private cb: PipelineCallbacks) {}

  get running(): boolean {
    return this.engine !== null;
  }

  async start(): Promise<void> {
    if (this.engine || this.starting) return;
    this.starting = true;

    try {
      const s = this.cb.getSettings();
      const isLocalWhisper = s.stt.provider === "local-whisper";

      const engine = new AudioEngine({
        micEnabled: s.capture.micEnabled,
        systemEnabled: s.capture.systemEnabled,
        micDeviceId: s.capture.micDeviceId,
        vadThreshold: s.capture.vadThreshold,
        silenceMs: s.capture.silenceMs,
        emitPartials: isLocalWhisper,
        onUtterance: this.handleUtterance,
        onLevel: this.cb.onLevel,
        onError: this.cb.onError,
        onFeedback: this.cb.onFeedback,
      });

      this.cb.onStatus("Requesting audio access…");
      await engine.start();
      this.engine = engine;

      if (isLocalWhisper) {
        this.cb.onStatus("Preparing local speech model…");
        warmupLocalWhisper(s.stt.model || "Xenova/whisper-base")
          .then(() => {
            if (this.engine === engine) this.cb.onStatus("Listening to your conversation.");
          })
          .catch((err) => {
            if (this.engine === engine) {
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
      this.starting = false;
    }
  }

  stop(): void {
    this.engine?.stop();
    this.engine = null;
    this.starting = false;
    this.activeTranscriptions = 0;
    this.inFlightPartials.clear();
    this.partialShownIds.clear();
    this.finalizedIds.clear();
    this.cb.onTranscribing?.(false);
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.cb.onStatus("Ready when you are.");
  }

  private markFinalized(id: string): void {
    this.finalizedIds.add(id);
    if (this.finalizedIds.size > 50) {
      const oldest = this.finalizedIds.values().next().value;
      if (oldest) this.finalizedIds.delete(oldest);
    }
  }

  private handleUtterance = async (
    speaker: Speaker,
    samples: Float32Array,
    meta: UtteranceMeta = { utteranceId: crypto.randomUUID(), final: true },
  ): Promise<void> => {
    const { utteranceId, final } = meta;

    if (!final) {
      if (this.inFlightPartials.has(utteranceId) || this.finalizedIds.has(utteranceId)) {
        return;
      }
      this.inFlightPartials.add(utteranceId);
      try {
        const raw = await transcribeUtterance(this.cb.getSettings(), speaker, samples);
        const text = sanitizeTranscriptText(raw);
        if (!text || !this.engine || this.finalizedIds.has(utteranceId)) return;
        this.partialShownIds.add(utteranceId);
        this.cb.onTranscript({
          id: utteranceId,
          speaker,
          text,
          ts: Date.now(),
          final: false,
        });
      } catch {
        // Ignore transient partial transcription errors; final utterance handles surfaced errors.
      } finally {
        this.inFlightPartials.delete(utteranceId);
      }
      return;
    }

    this.markFinalized(utteranceId);
    this.activeTranscriptions += 1;
    this.cb.onTranscribing?.(true);

    let text = "";
    try {
      const raw = await transcribeUtterance(this.cb.getSettings(), speaker, samples);
      text = sanitizeTranscriptText(raw);
    } catch (err) {
      if (this.partialShownIds.delete(utteranceId)) {
        this.cb.onTranscriptRemove?.(utteranceId);
      }
      const provider = this.cb.getSettings().stt.provider;
      const fb = formatSttError(provider, err);
      this.cb.onFeedback?.(fb);
      this.cb.onError(fb.message);
      return;
    } finally {
      this.activeTranscriptions = Math.max(0, this.activeTranscriptions - 1);
      this.cb.onTranscribing?.(this.activeTranscriptions > 0);
    }

    if (!text) {
      if (this.partialShownIds.delete(utteranceId)) {
        this.cb.onTranscriptRemove?.(utteranceId);
      }
      return;
    }

    // Prevent repeated identical segments from the same speaker within 3.5 seconds.
    const now = Date.now();
    if (
      this.lastUtterance &&
      this.lastUtterance.speaker === speaker &&
      this.lastUtterance.text.toLowerCase() === text.toLowerCase() &&
      now - this.lastUtterance.ts < 3500
    ) {
      if (this.partialShownIds.delete(utteranceId)) {
        this.cb.onTranscriptRemove?.(utteranceId);
      }
      return;
    }
    this.lastUtterance = { speaker, text, ts: now };
    this.partialShownIds.delete(utteranceId);

    this.pushEntry(speaker, text, utteranceId);

    const s = this.cb.getSettings();
    if (speaker === "them" && s.behavior.autoAnswer) {
      if (!s.behavior.autoAnswerQuestionsOnly || looksLikeQuestion(text)) this.answer(text);
    }
  };

  private pushEntry(speaker: Speaker, text: string, id: string = crypto.randomUUID()): void {
    const entry: TranscriptEntry = {
      id,
      speaker,
      text,
      ts: Date.now(),
      final: true,
    };
    this.cb.onTranscript(entry);
    this.history.push({ speaker, text });
    if (this.history.length > 40) this.history = this.history.slice(-40);
  }

  /** Lets the user type a question manually (great for quick tests or silent follow-ups). */
  askManual(question: string): void {
    const clean = question.trim();
    if (!clean) return;
    this.pushEntry("them", clean);
    this.answer(clean);
  }

  answer(focus: string, opts?: { shorter?: boolean; regenerate?: boolean }): void {
    this.cancelAnswer?.();
    const provider = this.cb.getSettings().llm.provider;
    const req: LlmRequest = {
      requestId: crypto.randomUUID(),
      history: this.history.slice(-12),
      focus,
      shorter: opts?.shorter || undefined,
    };
    let receivedChars = 0;
    this.cb.onAnswerStart({
      question: focus,
      shorter: opts?.shorter,
      regenerate: opts?.regenerate,
    });
    this.cancelAnswer = requestAnswer(req, {
      onToken: (delta) => {
        receivedChars += delta.length;
        this.cb.onAnswerDelta(delta);
      },
      onDone: () => {
        this.cancelAnswer = null;
        if (receivedChars === 0) {
          const fb = formatProviderError(provider, null, { empty: true });
          this.cb.onFeedback?.(fb);
          this.cb.onError(fb.message);
          this.cb.onAnswerDone({
            succeeded: false,
            regenerate: opts?.regenerate,
            shorter: opts?.shorter,
          });
          return;
        }
        this.cb.onAnswerDone({
          succeeded: true,
          regenerate: opts?.regenerate,
          shorter: opts?.shorter,
        });
      },
      onError: (m) => {
        this.cancelAnswer = null;
        const fb = formatProviderError(provider, m, {
          interrupted: receivedChars > 0,
        });
        // Preserve already-sanitized main-process phrasing when present.
        const resolved = { ...fb, message: m || fb.message };
        this.cb.onFeedback?.(resolved);
        this.cb.onError(resolved.message);
        this.cb.onAnswerDone({
          succeeded: false,
          regenerate: opts?.regenerate,
          shorter: opts?.shorter,
        });
      },
    });
  }

  answerLatest(): void {
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].speaker === "them") {
        this.answer(this.history[i].text);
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
    this.history = [];
    this.lastUtterance = null;
    this.cancelAnswer?.();
    this.cancelAnswer = null;
  }
}
