import type { Speaker } from "@shared/types";
import { concatFloat32, resampleTo16k, rms } from "./audioUtils";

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
}

const MIN_UTTERANCE_SEC = 0.35;
const MAX_UTTERANCE_SEC = 15;

interface Channel {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  processor: ScriptProcessorNode;
  sink: GainNode;
  collecting: boolean;
  buffer: Float32Array[];
  bufferLen: number;
  lastVoiceTs: number;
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

  async start(
    kind: "microphone" | "system",
    opts: {
      micDeviceId?: string;
      onLevel: (level: number, detected: boolean) => void;
      onEnded?: () => void;
    },
  ): Promise<{ label: string }> {
    this.stop();

    const stream =
      kind === "microphone"
        ? await openMicrophoneStream(opts.micDeviceId)
        : await openSystemAudioStream();

    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (track) {
      track.onended = () => {
        this.stop();
        opts.onEnded?.();
      };
    }

    this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") await this.ctx.resume();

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
  }

  stop(): void {
    try {
      if (this.processor) this.processor.onaudioprocess = null;
      this.source?.disconnect();
      this.processor?.disconnect();
      this.sink?.disconnect();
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

  constructor(private opts: AudioEngineOptions) {}

  async start(): Promise<void> {
    this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
    const rate = this.ctx.sampleRate;

    if (this.opts.micEnabled) {
      try {
        const mic = await openMicrophoneStream(this.opts.micDeviceId);
        this.addChannel("you", mic, rate);
      } catch (err) {
        this.opts.onError?.(formatAudioError("microphone", err));
      }
    }

    if (this.opts.systemEnabled) {
      try {
        const audioOnly = await openSystemAudioStream();
        audioOnly.getAudioTracks().forEach((t) => {
          t.onended = () => {
            this.opts.onError?.("System audio capture ended. Click Start Listening to reconnect.");
          };
        });
        this.addChannel("them", audioOnly, rate);
      } catch (err) {
        this.opts.onError?.(formatAudioError("system", err));
      }
    }

    if (this.channels.length === 0) {
      this.stop();
      throw new Error(
        "We can't access your audio yet. Check your microphone and system audio permissions.",
      );
    }
  }

  private addChannel(speaker: Speaker, stream: MediaStream, rate: number): void {
    if (!this.ctx) return;
    const source = this.ctx.createMediaStreamSource(stream);
    const processor = this.ctx.createScriptProcessor(4096, 1, 1);
    const sink = this.ctx.createGain();
    sink.gain.value = 0;

    const ch: Channel = {
      stream,
      source,
      processor,
      sink,
      collecting: false,
      buffer: [],
      bufferLen: 0,
      lastVoiceTs: 0,
    };

    processor.onaudioprocess = (e): void => {
      const input = e.inputBuffer.getChannelData(0);
      const level = rms(input);
      this.opts.onLevel?.(speaker, level);
      const now = performance.now();

      if (level > this.opts.vadThreshold) {
        ch.collecting = true;
        ch.lastVoiceTs = now;
        ch.buffer.push(new Float32Array(input));
        ch.bufferLen += input.length;
        if (ch.bufferLen / rate >= MAX_UTTERANCE_SEC) this.flush(speaker, ch, rate);
      } else if (ch.collecting) {
        ch.buffer.push(new Float32Array(input));
        ch.bufferLen += input.length;
        if (now - ch.lastVoiceTs >= this.opts.silenceMs) this.flush(speaker, ch, rate);
      }
    };

    source.connect(processor);
    processor.connect(sink);
    sink.connect(this.ctx.destination);
    this.channels.push(ch);
  }

  private flush(speaker: Speaker, ch: Channel, rate: number): void {
    const { buffer, bufferLen } = ch;
    ch.buffer = [];
    ch.bufferLen = 0;
    ch.collecting = false;
    if (bufferLen / rate < MIN_UTTERANCE_SEC) return;
    const merged = concatFloat32(buffer);
    const samples16k = resampleTo16k(merged, rate);
    this.opts.onUtterance(speaker, samples16k);
  }

  stop(): void {
    for (const ch of this.channels) {
      try {
        ch.processor.onaudioprocess = null;
        ch.source.disconnect();
        ch.processor.disconnect();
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
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return source === "microphone"
      ? "Eave needs microphone access to hear your side of the conversation."
      : "System audio permission was declined. Allow screen/audio access to capture the other speaker.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return source === "microphone"
      ? "No microphone was found. Connect one or turn off Microphone in Audio settings."
      : "No system audio source was found on this device.";
  }
  const msg = err instanceof Error ? err.message : String(err);
  return source === "microphone" ? `Microphone unavailable: ${msg}` : msg;
}
