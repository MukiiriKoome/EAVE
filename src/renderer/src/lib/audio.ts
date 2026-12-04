import type { Speaker } from "@shared/types";
import {
  classifyAudioError,
  formatAudioFeedback,
  type FormattedFeedback,
} from "../../../shared/feedback";
import { createAudioTap, type AudioTap } from "./audioWorklet";
import { VadSegmenter } from "./vad";

export interface UtteranceMeta {
  utteranceId: string;
  final: boolean;
}

export interface AudioEngineOptions {
  micEnabled: boolean;
  systemEnabled: boolean;
  micDeviceId?: string;
  vadThreshold: number;
  silenceMs: number;
  emitPartials?: boolean;
  /** Fired with a partial or finalized utterance, already resampled to 16 kHz mono. */
  onUtterance: (speaker: Speaker, samples16k: Float32Array, meta: UtteranceMeta) => void;
  onLevel?: (speaker: Speaker, level: number) => void;
  onError?: (message: string) => void;
  onFeedback?: (fb: FormattedFeedback) => void;
}

interface Channel {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  tap: AudioTap;
  sink: GainNode;
  vad: VadSegmenter;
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
 * Lightweight single-source diagnostic probe using AudioWorklet-based RMS metering.
 * Lets users verify Mic and Call Audio independently off the main thread.
 */
export class AudioProbe {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private tap: AudioTap | null = null;
  private sink: GainNode | null = null;
  private runId = 0;

  async start(
    kind: "microphone" | "system",
    opts: {
      micDeviceId?: string;
      onLevel: (level: number, detected: boolean) => void;
      onEnded?: () => void;
    },
  ): Promise<{ label: string }> {
    this.stop();
    const myRun = ++this.runId;

    const stream =
      kind === "microphone"
        ? await openMicrophoneStream(opts.micDeviceId)
        : await openSystemAudioStream();

    if (this.runId !== myRun) {
      stream.getTracks().forEach((t) => t.stop());
      return { label: "" };
    }

    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (track) {
      track.onended = () => {
        this.stop();
        opts.onEnded?.();
      };
    }

    const ctx = new AudioContext();
    this.ctx = ctx;
    if (ctx.state === "suspended") await ctx.resume();

    if (this.runId !== myRun) {
      this.stop();
      return { label: "" };
    }

    const source = ctx.createMediaStreamSource(stream);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.source = source;
    this.sink = sink;

    let detected = false;
    const tap = await createAudioTap(ctx, source, sink, {
      frameSize: 2048,
      emitSamples: false,
      onFrame: (level) => {
        if (this.runId !== myRun) return;
        if (level > 0.008) detected = true;
        opts.onLevel(level, detected);
      },
    });

    if (this.runId !== myRun) {
      tap.disconnect();
      return { label: "" };
    }

    this.tap = tap;
    sink.connect(ctx.destination);

    return {
      label: track?.label || (kind === "microphone" ? "Default microphone" : "System call audio"),
    };
  }

  stop(): void {
    this.runId += 1;
    try {
      this.tap?.disconnect();
      this.source?.disconnect();
      this.sink?.disconnect();
      this.stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    } catch {
      /* ignore */
    }
    this.tap = null;
    this.source = null;
    this.sink = null;
    this.stream = null;
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

/**
 * Captures the microphone ("you") and system/loopback audio ("them") via AudioWorklet,
 * segments speech with VadSegmenter, and emits 16 kHz mono partial & final utterances.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private channels: Channel[] = [];
  private stopped = false;

  constructor(private opts: AudioEngineOptions) {}

  async start(): Promise<void> {
    this.stopped = false;
    const ctx = new AudioContext();
    this.ctx = ctx;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (this.stopped) return;

    const rate = ctx.sampleRate;

    if (this.opts.micEnabled) {
      try {
        const mic = await openMicrophoneStream(this.opts.micDeviceId);
        if (this.stopped) {
          mic.getTracks().forEach((t) => t.stop());
          return;
        }
        mic.getAudioTracks().forEach((t) => {
          t.onended = () => {
            const fb = formatAudioFeedback("mic-disconnected");
            this.opts.onFeedback?.(fb);
            this.opts.onError?.(fb.message);
          };
        });
        await this.addChannel("you", mic, rate);
      } catch (err) {
        const fb = formatAudioFeedback(classifyAudioError("microphone", err));
        this.opts.onFeedback?.(fb);
        this.opts.onError?.(fb.message);
      }
    }

    if (this.opts.systemEnabled && !this.stopped) {
      try {
        const audioOnly = await openSystemAudioStream();
        if (this.stopped) {
          audioOnly.getTracks().forEach((t) => t.stop());
          return;
        }
        audioOnly.getAudioTracks().forEach((t) => {
          t.onended = () => {
            const fb = formatAudioFeedback("system-disconnected");
            this.opts.onFeedback?.(fb);
            this.opts.onError?.(fb.message);
          };
        });
        await this.addChannel("them", audioOnly, rate);
      } catch (err) {
        const fb = formatAudioFeedback(classifyAudioError("system", err));
        this.opts.onFeedback?.(fb);
        this.opts.onError?.(fb.message);
      }
    }

    if (!this.stopped && this.channels.length === 0) {
      this.stop();
      const fb = formatAudioFeedback("no-audio-sources");
      this.opts.onFeedback?.(fb);
      throw new Error(fb.message);
    }
  }

  private async addChannel(speaker: Speaker, stream: MediaStream, rate: number): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.stopped) return;

    const source = ctx.createMediaStreamSource(stream);
    const sink = ctx.createGain();
    sink.gain.value = 0;

    const vad = new VadSegmenter({
      sampleRate: rate,
      vadThreshold: this.opts.vadThreshold,
      silenceMs: this.opts.silenceMs,
      emitPartials: this.opts.emitPartials,
      onSegment: (seg) => {
        if (this.stopped) return;
        this.opts.onUtterance(speaker, seg.samples16k, {
          utteranceId: seg.utteranceId,
          final: seg.final,
        });
      },
    });

    const tap = await createAudioTap(ctx, source, sink, {
      frameSize: 4096,
      emitSamples: true,
      onFrame: (level, samples) => {
        if (this.stopped) return;
        this.opts.onLevel?.(speaker, level);
        if (samples) {
          vad.push(samples, level, performance.now());
        }
      },
    });

    if (this.stopped || this.ctx !== ctx) {
      tap.disconnect();
      source.disconnect();
      sink.disconnect();
      stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      return;
    }

    sink.connect(ctx.destination);
    this.channels.push({ stream, source, tap, sink, vad });
  }

  stop(): void {
    this.stopped = true;
    for (const ch of this.channels) {
      try {
        ch.vad.reset();
        ch.tap.disconnect();
        ch.source.disconnect();
        ch.sink.disconnect();
        ch.stream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      } catch {
        /* ignore */
      }
    }
    this.channels = [];
    this.opts.onLevel?.("you", 0);
    this.opts.onLevel?.("them", 0);
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

export function formatAudioError(source: "microphone" | "system", err: unknown): string {
  return formatAudioFeedback(classifyAudioError(source, err)).message;
}
