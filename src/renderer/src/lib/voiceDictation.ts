import { classifyAudioError, formatAudioFeedback } from "../../../shared/feedback";
import { openMicrophoneStream } from "./audio";
import { concatFloat32, resampleTo16k, rms } from "./audioUtils";

export const MAX_DICTATION_SECONDS = 60;
const MIN_DICTATION_SAMPLES_16K = 3200; // ~0.2s at 16 kHz

export interface VoiceDictationOptions {
  micDeviceId?: string;
  onLevel?: (level: number) => void;
  onElapsedMs?: (elapsedMs: number) => void;
  onMaxDurationReached?: () => void;
  onDisconnected?: (message: string) => void;
  openMicFn?: (deviceId?: string) => Promise<MediaStream>;
  isLiveListeningActiveFn?: () => boolean;
}

/**
 * Lightweight, microphone-only dictation capture controller for Conversation and
 * Interview Practice. Never captures system/call audio, never touches Live Interview
 * Pipeline state, and always releases mic tracks & AudioContext deterministically.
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

  constructor(private opts: VoiceDictationOptions = {}) {}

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

      const source = ctx.createMediaStreamSource(stream);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      this.source = source;
      this.sink = sink;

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
            if (!this.recording) return;
            const chunk = ev.data?.chunk;
            if (!chunk || chunk.length === 0) return;
            this.chunks.push(chunk);
            this.opts.onLevel?.(rms(chunk));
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
          if (!this.recording) return;
          const data = new Float32Array(e.inputBuffer.getChannelData(0));
          this.chunks.push(data);
          this.opts.onLevel?.(rms(data));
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
