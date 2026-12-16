import { classifyAudioError, formatAudioFeedback } from "../../../shared/feedback";
import { openMicrophoneStream } from "./audio";
import { concatFloat32, resampleTo16k, rms } from "./audioUtils";

export const MAX_DICTATION_SECONDS = 90;
export const DEFAULT_PAUSE_SILENCE_MS = 1800;
const MIN_DICTATION_SAMPLES_16K = 3200; // ~0.2s at 16 kHz

export type DictationVadState = "listening" | "speaking" | "waiting_pause";

export interface SilenceDetectorConfig {
  baseThreshold?: number;
  pauseSilenceMs?: number;
  minSpeechMs?: number;
  minUtteranceMs?: number;
}

export interface SilenceDetectorStep {
  state: DictationVadState;
  pauseProgress: number;
  shouldSubmit: boolean;
  effectiveThreshold: number;
}

/**
 * Pure, deterministic speech-activity & trailing-pause detector for hands-free dictation.
 * - Adapts gently to ambient room noise while keeping a responsive threshold floor.
 * - Ignores brief sub-120ms clicks/pops so keyboard noise doesn't trigger capture.
 * - Arms trailing pause detection only after meaningful spoken content (>= 450ms speech).
 * - Resets silence timing immediately whenever the user resumes speaking mid-thought.
 */
export class DictationSilenceDetector {
  private readonly baseThreshold: number;
  private readonly pauseSilenceMs: number;
  private readonly minSpeechMs: number;
  private readonly minUtteranceMs: number;

  private noiseFloor: number;
  private lastTs = 0;
  private aboveRunMs = 0;
  private speechMs = 0;
  private silenceStartMs: number | null = null;
  private state: DictationVadState = "listening";
  private triggered = false;

  constructor(cfg?: SilenceDetectorConfig) {
    this.baseThreshold = Math.max(0.005, Math.min(0.08, cfg?.baseThreshold ?? 0.015));
    this.pauseSilenceMs = Math.max(800, Math.min(4000, cfg?.pauseSilenceMs ?? DEFAULT_PAUSE_SILENCE_MS));
    this.minSpeechMs = Math.max(40, Math.min(400, cfg?.minSpeechMs ?? 120));
    this.minUtteranceMs = Math.max(250, Math.min(2000, cfg?.minUtteranceMs ?? 450));
    this.noiseFloor = this.baseThreshold * 0.4;
  }

  reset(nowMs = 0): void {
    this.noiseFloor = this.baseThreshold * 0.4;
    this.lastTs = nowMs;
    this.aboveRunMs = 0;
    this.speechMs = 0;
    this.silenceStartMs = null;
    this.state = "listening";
    this.triggered = false;
  }

  getState(): DictationVadState {
    return this.state;
  }

  getSpeechMs(): number {
    return this.speechMs;
  }

  processFrame(rmsLevel: number, nowMs: number): SilenceDetectorStep {
    if (this.triggered) {
      return {
        state: "waiting_pause",
        pauseProgress: 1,
        shouldSubmit: false,
        effectiveThreshold: this.getThreshold(),
      };
    }

    const dt = this.lastTs > 0 ? Math.max(0, Math.min(400, nowMs - this.lastTs)) : 40;
    this.lastTs = nowMs;

    const threshold = this.getThreshold();
    if (rmsLevel >= threshold) {
      this.aboveRunMs += dt;
      this.silenceStartMs = null;

      if (this.aboveRunMs >= this.minSpeechMs || this.state === "speaking" || this.state === "waiting_pause") {
        this.speechMs += dt;
        this.state = "speaking";
      }

      return {
        state: this.state,
        pauseProgress: 0,
        shouldSubmit: false,
        effectiveThreshold: threshold,
      };
    }

    // Non-speech frame: gently adapt ambient noise floor when below threshold.
    this.aboveRunMs = 0;
    this.noiseFloor = Math.min(0.02, this.noiseFloor * 0.96 + rmsLevel * 0.04);

    if (this.speechMs >= this.minUtteranceMs) {
      if (this.silenceStartMs === null) {
        this.silenceStartMs = nowMs;
      }
      const silenceElapsed = Math.max(0, nowMs - this.silenceStartMs);
      const pauseProgress = Math.max(0, Math.min(1, silenceElapsed / this.pauseSilenceMs));
      this.state = "waiting_pause";

      if (silenceElapsed >= this.pauseSilenceMs) {
        this.triggered = true;
        return {
          state: "waiting_pause",
          pauseProgress: 1,
          shouldSubmit: true,
          effectiveThreshold: threshold,
        };
      }

      return {
        state: "waiting_pause",
        pauseProgress,
        shouldSubmit: false,
        effectiveThreshold: threshold,
      };
    }

    this.state = "listening";
    return {
      state: "listening",
      pauseProgress: 0,
      shouldSubmit: false,
      effectiveThreshold: threshold,
    };
  }

  private getThreshold(): number {
    return Math.max(this.baseThreshold, this.noiseFloor * 2.4);
  }
}

export interface VoiceDictationOptions {
  micDeviceId?: string;
  autoSubmitOnPause?: boolean;
  pauseSilenceMs?: number;
  vadThreshold?: number;
  onLevel?: (level: number) => void;
  onElapsedMs?: (elapsedMs: number) => void;
  onVadStateChange?: (state: DictationVadState, pauseProgress: number) => void;
  onPauseSubmitRequested?: () => void;
  onPartialAudioReady?: (samples16k: Float32Array) => void;
  onMaxDurationReached?: () => void;
  onDisconnected?: (message: string) => void;
  openMicFn?: (deviceId?: string) => Promise<MediaStream>;
  isLiveListeningActiveFn?: () => boolean;
}

/**
 * Lightweight, microphone-only dictation capture controller for Conversation and
 * Interview Practice. Never captures system/call audio, never touches Live Interview
 * Pipeline state, detects natural pauses to support hands-free conversation flow,
 * and always releases mic tracks & AudioContext deterministically.
 */
export class VoiceDictationController {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private trackRef: MediaStreamTrack | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 16_000;
  private recording = false;
  private startSeq = 0;
  private startedAt = 0;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private detector: DictationSilenceDetector;
  private lastEmittedState: DictationVadState = "listening";
  private lastEmittedPausePct = -1;
  private lastPartialSnapshotAt = 0;

  constructor(private opts: VoiceDictationOptions = {}) {
    this.detector = new DictationSilenceDetector({
      baseThreshold: opts.vadThreshold ?? 0.015,
      pauseSilenceMs: opts.pauseSilenceMs ?? DEFAULT_PAUSE_SILENCE_MS,
    });
  }

  isRecording(): boolean {
    return this.recording;
  }

  async start(): Promise<void> {
    if (this.opts.isLiveListeningActiveFn?.()) {
      throw new Error(
        "Live Interview audio capture is active. Pause or stop Live listening before dictating here.",
      );
    }

    this.cancel();
    const seq = ++this.startSeq;

    let stream: MediaStream;
    try {
      const opener = this.opts.openMicFn ?? openMicrophoneStream;
      stream = await opener(this.opts.micDeviceId);
    } catch (err) {
      const fb = formatAudioFeedback(classifyAudioError("microphone", err));
      throw new Error(fb.message);
    }

    const releaseStream = (s: MediaStream): void => {
      s.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    };

    if (seq !== this.startSeq) {
      releaseStream(stream);
      return;
    }

    try {
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.stream = stream;
      this.sampleRate = ctx.sampleRate || 16_000;
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      if (seq !== this.startSeq) {
        this.releaseHardware();
        return;
      }

      const track = stream.getAudioTracks()[0] ?? null;
      this.trackRef = track;
      if (track) {
        track.onended = () => {
          if (!this.recording) return;
          const msg = formatAudioFeedback("mic-disconnected").message;
          this.cancel();
          this.opts.onDisconnected?.(msg);
        };
      }

      this.chunks = [];
      this.recording = true;
      this.startedAt = Date.now();
      this.detector.reset(this.startedAt);
      this.lastEmittedState = "listening";
      this.lastEmittedPausePct = -1;
      this.lastPartialSnapshotAt = this.startedAt;

      const source = ctx.createMediaStreamSource(stream);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      this.source = source;
      this.sink = sink;

      const handleAudioFrame = (data: Float32Array): void => {
        if (!this.recording) return;
        this.chunks.push(data);
        const frameRms = rms(data);
        this.opts.onLevel?.(frameRms);

        const now = Date.now();
        const step = this.detector.processFrame(frameRms, now);
        const pausePct = Math.round(step.pauseProgress * 20);
        if (step.state !== this.lastEmittedState || pausePct !== this.lastEmittedPausePct) {
          this.lastEmittedState = step.state;
          this.lastEmittedPausePct = pausePct;
          this.opts.onVadStateChange?.(step.state, step.pauseProgress);
        }

        if (
          this.opts.onPartialAudioReady &&
          !step.shouldSubmit &&
          this.detector.getSpeechMs() >= 600 &&
          now - this.lastPartialSnapshotAt >= 2600 &&
          step.state === "waiting_pause" &&
          step.pauseProgress >= 0.35 &&
          step.pauseProgress < 0.85
        ) {
          this.lastPartialSnapshotAt = now;
          const snapshot16k = resampleTo16k(concatFloat32(this.chunks), this.sampleRate || 16_000);
          if (snapshot16k.length >= MIN_DICTATION_SAMPLES_16K) {
            this.opts.onPartialAudioReady(snapshot16k);
          }
        }

        if (this.opts.autoSubmitOnPause !== false && step.shouldSubmit) {
          this.opts.onPauseSubmitRequested?.();
        }
      };

      let workletAttached = false;
      if (
        typeof AudioWorkletNode !== "undefined" &&
        ctx.audioWorklet &&
        typeof window !== "undefined"
      ) {
        try {
          const workletUrl = new URL("./vadCaptureWorklet.js", window.location.href).href;
          await ctx.audioWorklet.addModule(workletUrl);
          if (seq !== this.startSeq || !this.recording) {
            this.releaseHardware();
            return;
          }
          const worklet = new AudioWorkletNode(ctx, "eave-vad-capture", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 1,
          });
          this.worklet = worklet;
          worklet.port.onmessage = (ev: MessageEvent<{ chunk?: Float32Array }>): void => {
            const chunk = ev.data?.chunk;
            if (!chunk || chunk.length === 0) return;
            handleAudioFrame(chunk);
          };
          source.connect(worklet);
          worklet.connect(sink);
          sink.connect(ctx.destination);
          workletAttached = true;
        } catch {
          workletAttached = false;
        }
      }

      if (!workletAttached) {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        this.processor = processor;
        processor.onaudioprocess = (e): void => {
          handleAudioFrame(new Float32Array(e.inputBuffer.getChannelData(0)));
        };
        source.connect(processor);
        processor.connect(sink);
        sink.connect(ctx.destination);
      }

      this.tickTimer = setInterval(() => {
        if (!this.recording) return;
        this.opts.onElapsedMs?.(Math.max(0, Date.now() - this.startedAt));
      }, 250);

      this.maxTimer = setTimeout(() => {
        if (this.recording) {
          this.opts.onMaxDurationReached?.();
        }
      }, MAX_DICTATION_SECONDS * 1000);
    } catch (err) {
      this.cancel();
      const fb = formatAudioFeedback(classifyAudioError("microphone", err));
      throw new Error(fb.message);
    }
  }

  /** Stops recording, releases microphone resources immediately, and returns 16 kHz mono PCM. */
  stop(): Float32Array {
    this.startSeq += 1;
    this.recording = false;
    const rawChunks = this.chunks;
    const rate = this.sampleRate || 16_000;
    this.chunks = [];
    this.releaseHardware();

    if (rawChunks.length === 0) {
      return new Float32Array(0);
    }
    const merged = concatFloat32(rawChunks);
    const resampled = resampleTo16k(merged, rate);
    if (resampled.length < MIN_DICTATION_SAMPLES_16K) {
      return new Float32Array(0);
    }
    return resampled;
  }

  /** Cancels recording and discards buffered audio without emitting samples. */
  cancel(): void {
    this.startSeq += 1;
    this.recording = false;
    this.chunks = [];
    this.detector.reset(Date.now());
    this.releaseHardware();
  }

  private releaseHardware(): void {
    if (this.maxTimer) {
      clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    try {
      if (this.worklet) {
        this.worklet.port.onmessage = null;
        this.worklet.disconnect();
      }
      if (this.processor) {
        this.processor.onaudioprocess = null;
        this.processor.disconnect();
      }
      this.source?.disconnect();
      this.sink?.disconnect();
      if (this.trackRef) {
        this.trackRef.onended = null;
        this.trackRef = null;
      }
      this.stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    } catch {
      // Ignore hardware teardown errors.
    }
    this.worklet = null;
    this.processor = null;
    this.source = null;
    this.sink = null;
    this.stream = null;
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.opts.onLevel?.(0);
  }
}
