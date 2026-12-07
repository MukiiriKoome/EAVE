import type { Speaker } from "@shared/types";
import {
  classifyAudioError,
  formatAudioFeedback,
  type FormattedFeedback,
} from "../../../shared/feedback";
import { concatFloat32, resampleTo16k, rms } from "./audioUtils";

export interface AudioChannelStatus {
  micActive: boolean;
  systemActive: boolean;
  micError?: string;
  systemError?: string;
}

export interface AudioEngineOptions {
  micEnabled: boolean;
  systemEnabled: boolean;
  micDeviceId?: string;
  vadThreshold: number;
  silenceMs: number;
  /** Fired with a finalized utterance, already resampled to 16 kHz mono. */
  onUtterance: (speaker: Speaker, samples16k: Float32Array) => void;
  onLevel?: (speaker: Speaker, level: number) => void;
  onError?: (message: string) => void;
  onFeedback?: (fb: FormattedFeedback) => void;
  onChannelStatus?: (status: AudioChannelStatus) => void;
  onAllSourcesDisconnected?: () => void;
}

const MIN_UTTERANCE_SEC = 0.35;
const MAX_UTTERANCE_SEC = 15;
const MAX_BUFFER_SAMPLES = 48_000 * (MAX_UTTERANCE_SEC + 1);

interface Channel {
  speaker: Speaker;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  worklet?: AudioWorkletNode;
  processor?: ScriptProcessorNode;
  sink: GainNode;
  collecting: boolean;
  buffer: Float32Array[];
  bufferLen: number;
  lastVoiceTs: number;
  reportedEnded?: boolean;
  trackRef?: MediaStreamTrack | null;
}

/** Shared helper for opening the selected (or default) microphone stream. */
export async function openMicrophoneStream(micDeviceId?: string): Promise<MediaStream> {
  const baseAudio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    channelCount: 1,
  };
  if (micDeviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { ...baseAudio, deviceId: { exact: micDeviceId } },
      });
    } catch (err) {
      // If the previously selected device was unplugged, fall back to system default.
      if (err instanceof DOMException && err.name === "OverconstrainedError") {
        return navigator.mediaDevices.getUserMedia({ audio: baseAudio });
      }
      throw err;
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: baseAudio });
}

/** Shared helper for opening system/call audio loopback stream. */
export async function openSystemAudioStream(): Promise<MediaStream> {
  const display = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: true,
  });
  display.getVideoTracks().forEach((t) => t.stop());
  const audioTracks = display.getAudioTracks();
  if (audioTracks.length === 0) {
    throw new Error(
      "No call audio track was shared. On Linux, check PipeWire/PulseAudio monitor permissions; on macOS, install BlackHole for system audio loopback.",
    );
  }
  return new MediaStream(audioTracks);
}

/** Lists available audio input devices (labels populate after mic permission is granted). */
export async function listMicrophoneDevices(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === "audioinput");
}

/**
 * Lightweight single-source diagnostic probe reusing the exact same capture helpers
 * and RMS metering as AudioEngine. Lets users verify Mic and Call Audio independently.
 */
export class AudioProbe {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private trackRef: MediaStreamTrack | null = null;
  private startSeq = 0;

  async start(
    kind: "microphone" | "system",
    opts: {
      micDeviceId?: string;
      onLevel: (level: number, detected: boolean) => void;
      onEnded?: () => void;
    },
  ): Promise<{ label: string }> {
    this.stop();
    const seq = ++this.startSeq;

    try {
      const stream =
        kind === "microphone"
          ? await openMicrophoneStream(opts.micDeviceId)
          : await openSystemAudioStream();

      if (seq !== this.startSeq) {
        stream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        return { label: "" };
      }

      this.stream = stream;
      const track = stream.getAudioTracks()[0];
      this.trackRef = track;
      if (track) {
        track.onended = () => {
          this.stop();
          opts.onEnded?.();
        };
      }

      this.ctx = new AudioContext();
      if (this.ctx.state === "suspended") await this.ctx.resume();
      if (seq !== this.startSeq || !this.ctx) {
        return { label: "" };
      }

      this.source = this.ctx.createMediaStreamSource(stream);
      this.processor = this.ctx.createScriptProcessor(2048, 1, 1);
      this.sink = this.ctx.createGain();
      this.sink.gain.value = 0;

      let detected = false;
      this.processor.onaudioprocess = (e): void => {
        const level = rms(e.inputBuffer.getChannelData(0));
        if (level > 0.008) detected = true;
        opts.onLevel(level, detected);
      };

      this.source.connect(this.processor);
      this.processor.connect(this.sink);
      this.sink.connect(this.ctx.destination);

      return {
        label: track?.label || (kind === "microphone" ? "Default microphone" : "System call audio"),
      };
    } catch (err) {
      this.stop();
      throw err;
    }
  }

  stop(): void {
    this.startSeq += 1;
    try {
      if (this.processor) this.processor.onaudioprocess = null;
      this.source?.disconnect();
      this.processor?.disconnect();
      this.sink?.disconnect();
      // Explicitly clear onended on the tracked track before stopping to avoid
      // any stray callbacks firing during teardown.
      if (this.trackRef) {
        this.trackRef.onended = null;
        this.trackRef = null;
      }
      this.stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    } catch {
      /* ignore */
    }
    this.source = null;
    this.processor = null;
    this.sink = null;
    this.stream = null;
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

/**
 * Captures the microphone ("you") and system/loopback audio ("them"), runs a
 * simple energy-based VAD on each, and emits one 16 kHz mono utterance whenever a
 * speaker pauses. Provider-agnostic: the emitted samples feed any STT engine.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private channels: Channel[] = [];
  private stopping = false;
  private startSeq = 0;
  private workletReady = false;
  private onDeviceChange: (() => void) | null = null;
  private channelStatus: AudioChannelStatus = { micActive: false, systemActive: false };

  constructor(private opts: AudioEngineOptions) {}

  /** Updates live VAD threshold and silence duration while audio capture is active. */
  updateTuning(patch: { vadThreshold?: number; silenceMs?: number }): void {
    if (typeof patch.vadThreshold === "number" && Number.isFinite(patch.vadThreshold)) {
      this.opts.vadThreshold = Math.max(0.002, Math.min(0.2, patch.vadThreshold));
    }
    if (typeof patch.silenceMs === "number" && Number.isFinite(patch.silenceMs)) {
      this.opts.silenceMs = Math.max(200, Math.min(5000, Math.round(patch.silenceMs)));
    }
  }

  /** Returns active clamped VAD threshold and silence duration. */
  getTuning(): { vadThreshold: number; silenceMs: number } {
    return { vadThreshold: this.opts.vadThreshold, silenceMs: this.opts.silenceMs };
  }

  private notifyDisconnect(speaker: Speaker, ch?: Channel): void {
    if (this.stopping) return;
    if (ch?.reportedEnded) return;
    if (ch) ch.reportedEnded = true;
    const fb = formatAudioFeedback(speaker === "you" ? "mic-disconnected" : "system-disconnected");
    this.channelStatus = {
      ...this.channelStatus,
      ...(speaker === "you"
        ? { micActive: false, micError: fb.message }
        : { systemActive: false, systemError: fb.message }),
    };
    this.opts.onChannelStatus?.({ ...this.channelStatus });
    this.opts.onFeedback?.(fb);
    this.opts.onError?.(fb.message);
    if (this.channels.length > 0 && this.channels.every((c) => c.reportedEnded)) {
      const onAll = this.opts.onAllSourcesDisconnected;
      this.stop();
      onAll?.();
    }
  }

  async start(): Promise<void> {
    this.stop();
    const seq = ++this.startSeq;
    this.stopping = false;
    this.channelStatus = { micActive: false, systemActive: false };

    const releaseStream = (stream: MediaStream): void => {
      stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    };

    try {
      const ctx = new AudioContext();
      this.ctx = ctx;
      ctx.onstatechange = () => {
        if (!this.stopping && this.ctx === ctx && ctx.state === "suspended" && this.channels.length > 0) {
          void ctx.resume().catch(() => undefined);
        }
      };

      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      if (this.stopping || seq !== this.startSeq) return;

      this.workletReady = false;
      if (
        typeof AudioWorkletNode !== "undefined" &&
        ctx.audioWorklet &&
        typeof window !== "undefined"
      ) {
        try {
          const workletUrl = new URL("./vadCaptureWorklet.js", window.location.href).href;
          await ctx.audioWorklet.addModule(workletUrl);
          if (this.stopping || seq !== this.startSeq) return;
          this.workletReady = true;
        } catch {
          // Gracefully fall back to ScriptProcessorNode if worklet fails under CSP or test mocks.
          this.workletReady = false;
        }
      }

      const rate = ctx.sampleRate;

      if (this.opts.micEnabled) {
        try {
          const mic = await openMicrophoneStream(this.opts.micDeviceId);
          if (this.stopping || seq !== this.startSeq) {
            releaseStream(mic);
            return;
          }
          const ch = this.addChannel("you", mic, rate);
          const tracks = mic.getAudioTracks();
          if (ch && tracks.length > 0) {
            ch.trackRef = tracks[0];
            tracks[0].onended = () => this.notifyDisconnect("you", ch);
          }
          if (ch) this.channelStatus.micActive = true;
        } catch (err) {
          if (this.stopping || seq !== this.startSeq) return;
          const fb = formatAudioFeedback(classifyAudioError("microphone", err));
          this.channelStatus.micError = fb.message;
          this.opts.onFeedback?.(fb);
          this.opts.onError?.(fb.message);
        }
      }

      if (this.stopping || seq !== this.startSeq) return;

      if (this.opts.systemEnabled) {
        try {
          const audioOnly = await openSystemAudioStream();
          if (this.stopping || seq !== this.startSeq) {
            releaseStream(audioOnly);
            return;
          }
          const ch = this.addChannel("them", audioOnly, rate);
          const tracks = audioOnly.getAudioTracks();
          if (ch && tracks.length > 0) {
            ch.trackRef = tracks[0];
            tracks[0].onended = () => this.notifyDisconnect("them", ch);
          }
          if (ch) this.channelStatus.systemActive = true;
        } catch (err) {
          if (this.stopping || seq !== this.startSeq) return;
          const fb = formatAudioFeedback(classifyAudioError("system", err));
          this.channelStatus.systemError = fb.message;
          this.opts.onFeedback?.(fb);
          this.opts.onError?.(fb.message);
        }
      }

      if (this.stopping || seq !== this.startSeq) return;

      if (this.channels.length === 0) {
        const fb = formatAudioFeedback("no-audio-sources");
        this.opts.onChannelStatus?.({ ...this.channelStatus });
        this.opts.onFeedback?.(fb);
        throw new Error(fb.message);
      }

      this.opts.onChannelStatus?.({ ...this.channelStatus });

      if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
        this.onDeviceChange = (): void => {
          if (this.stopping) return;
          for (const ch of [...this.channels]) {
            if (this.stopping) break;
            const tracks = ch.stream.getAudioTracks();
            if (tracks.length > 0 && tracks.every((t) => t.readyState === "ended")) {
              this.notifyDisconnect(ch.speaker, ch);
            }
          }
        };
        navigator.mediaDevices.addEventListener("devicechange", this.onDeviceChange);
      }
    } catch (err) {
      this.stop();
      throw err;
    }
  }

  private processAudioChunk(
    speaker: Speaker,
    ch: Channel,
    input: Float32Array,
    rate: number,
    maxSamples: number,
    cloneForBuffer: boolean,
  ): void {
    if (this.stopping) return;
    const level = rms(input);
    this.opts.onLevel?.(speaker, level);
    const now = performance.now();

    if (level > this.opts.vadThreshold) {
      ch.collecting = true;
      ch.lastVoiceTs = now;
      ch.buffer.push(cloneForBuffer ? new Float32Array(input) : input);
      ch.bufferLen += input.length;
      if (ch.bufferLen >= maxSamples) this.flush(speaker, ch, rate);
    } else if (ch.collecting) {
      ch.buffer.push(cloneForBuffer ? new Float32Array(input) : input);
      ch.bufferLen += input.length;
      if (ch.bufferLen >= maxSamples || now - ch.lastVoiceTs >= this.opts.silenceMs) {
        this.flush(speaker, ch, rate);
      }
    }
  }

  private addChannel(speaker: Speaker, stream: MediaStream, rate: number): Channel | undefined {
    if (!this.ctx) return undefined;
    const source = this.ctx.createMediaStreamSource(stream);
    const sink = this.ctx.createGain();
    sink.gain.value = 0;

    const ch: Channel = {
      speaker,
      stream,
      source,
      sink,
      collecting: false,
      buffer: [],
      bufferLen: 0,
      lastVoiceTs: 0,
    };

    const maxSamples = Math.min(MAX_BUFFER_SAMPLES, Math.ceil(rate * MAX_UTTERANCE_SEC));

    if (this.workletReady) {
      try {
        const worklet = new AudioWorkletNode(this.ctx, "eave-vad-capture", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        ch.worklet = worklet;
        worklet.port.onmessage = (ev: MessageEvent<{ chunk?: Float32Array }>): void => {
          const chunk = ev.data?.chunk;
          if (!chunk || chunk.length === 0) return;
          this.processAudioChunk(speaker, ch, chunk, rate, maxSamples, false);
        };
        source.connect(worklet);
        worklet.connect(sink);
        sink.connect(this.ctx.destination);
        this.channels.push(ch);
        return ch;
      } catch {
        ch.worklet = undefined;
      }
    }

    const processor = this.ctx.createScriptProcessor(4096, 1, 1);
    ch.processor = processor;
    processor.onaudioprocess = (e): void => {
      this.processAudioChunk(speaker, ch, e.inputBuffer.getChannelData(0), rate, maxSamples, true);
    };

    source.connect(processor);
    processor.connect(sink);
    sink.connect(this.ctx.destination);
    this.channels.push(ch);
    return ch;
  }

  private flush(speaker: Speaker, ch: Channel, rate: number): void {
    const { buffer, bufferLen } = ch;
    ch.buffer = [];
    ch.bufferLen = 0;
    ch.collecting = false;
    if (this.stopping) return;
    if (bufferLen / rate < MIN_UTTERANCE_SEC) return;
    const merged = concatFloat32(buffer);
    const samples16k = resampleTo16k(merged, rate);
    if (this.stopping) return;
    this.opts.onUtterance(speaker, samples16k);
  }

  stop(): void {
    this.startSeq += 1;
    this.stopping = true;
    if (
      this.onDeviceChange &&
      typeof navigator !== "undefined" &&
      navigator.mediaDevices?.removeEventListener
    ) {
      navigator.mediaDevices.removeEventListener("devicechange", this.onDeviceChange);
    }
    this.onDeviceChange = null;

    for (const ch of this.channels) {
      try {
        ch.buffer = [];
        ch.bufferLen = 0;
        ch.collecting = false;
        if (ch.worklet) {
          ch.worklet.port.onmessage = null;
          ch.worklet.disconnect();
        }
        if (ch.processor) {
          ch.processor.onaudioprocess = null;
          ch.processor.disconnect();
        }
        ch.source.disconnect();
        ch.sink.disconnect();
        // Explicitly clear onended on the tracked track before stopping.
        if (ch.trackRef) {
          ch.trackRef.onended = null;
          ch.trackRef = null;
        }
        ch.stream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      } catch {
        /* ignore */
      }
    }
    this.channels = [];
    this.channelStatus = { micActive: false, systemActive: false };
    this.opts.onChannelStatus?.({ micActive: false, systemActive: false });
    this.opts.onLevel?.("you", 0);
    this.opts.onLevel?.("them", 0);
    if (this.ctx) {
      this.ctx.onstatechange = null;
      this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
  }
}

export function formatAudioError(source: "microphone" | "system", err: unknown): string {
  return formatAudioFeedback(classifyAudioError(source, err)).message;
}
