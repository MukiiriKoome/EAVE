import { concatFloat32, resampleTo16k } from "./audioUtils";

export interface VadSegment {
  utteranceId: string;
  samples16k: Float32Array;
  final: boolean;
}

export interface VadSegmenterOptions {
  sampleRate: number;
  vadThreshold: number;
  silenceMs: number;
  emitPartials?: boolean;
  minUtteranceSec?: number;
  maxUtteranceSec?: number;
  minPartialSec?: number;
  partialIntervalMs?: number;
  onSegment: (segment: VadSegment) => void;
}

const DEFAULT_MIN_UTTERANCE_SEC = 0.35;
const DEFAULT_MAX_UTTERANCE_SEC = 15;
const DEFAULT_MIN_PARTIAL_SEC = 1.4;
const DEFAULT_PARTIAL_INTERVAL_MS = 2400;

/**
 * Energy-based VAD segmenter with optional progressive partial utterance emission
 * during continuous speech, decoupling segmentation logic from Web Audio nodes.
 */
export class VadSegmenter {
  private collecting = false;
  private utteranceId = "";
  private buffer: Float32Array[] = [];
  private bufferLen = 0;
  private lastVoiceMs = 0;
  private lastPartialMs = 0;

  private readonly minUtteranceSec: number;
  private readonly maxUtteranceSec: number;
  private readonly minPartialSec: number;
  private readonly partialIntervalMs: number;

  constructor(private opts: VadSegmenterOptions) {
    this.minUtteranceSec = opts.minUtteranceSec ?? DEFAULT_MIN_UTTERANCE_SEC;
    this.maxUtteranceSec = opts.maxUtteranceSec ?? DEFAULT_MAX_UTTERANCE_SEC;
    this.minPartialSec = opts.minPartialSec ?? DEFAULT_MIN_PARTIAL_SEC;
    this.partialIntervalMs = opts.partialIntervalMs ?? DEFAULT_PARTIAL_INTERVAL_MS;
  }

  push(frame: Float32Array, frameRms: number, nowMs: number): void {
    const { sampleRate, vadThreshold, silenceMs, emitPartials } = this.opts;

    if (frameRms > vadThreshold) {
      if (!this.collecting) {
        this.collecting = true;
        this.utteranceId = crypto.randomUUID();
        this.lastPartialMs = nowMs;
      }
      this.lastVoiceMs = nowMs;
      this.buffer.push(new Float32Array(frame));
      this.bufferLen += frame.length;

      const durationSec = this.bufferLen / sampleRate;
      if (durationSec >= this.maxUtteranceSec) {
        this.flushFinal();
      } else if (
        emitPartials &&
        durationSec >= this.minPartialSec &&
        nowMs - this.lastPartialMs >= this.partialIntervalMs
      ) {
        this.lastPartialMs = nowMs;
        this.emitPartial();
      }
      return;
    }

    if (!this.collecting) return;

    this.buffer.push(new Float32Array(frame));
    this.bufferLen += frame.length;

    if (
      nowMs - this.lastVoiceMs >= silenceMs ||
      this.bufferLen / sampleRate >= this.maxUtteranceSec
    ) {
      this.flushFinal();
    }
  }

  reset(): void {
    this.collecting = false;
    this.utteranceId = "";
    this.buffer = [];
    this.bufferLen = 0;
    this.lastVoiceMs = 0;
    this.lastPartialMs = 0;
  }

  private emitPartial(): void {
    if (this.bufferLen === 0) return;
    const merged = concatFloat32(this.buffer);
    const samples16k = resampleTo16k(merged, this.opts.sampleRate);
    this.opts.onSegment({
      utteranceId: this.utteranceId,
      samples16k,
      final: false,
    });
  }

  private flushFinal(): void {
    const { buffer, bufferLen, utteranceId } = this;
    this.reset();
    if (bufferLen / this.opts.sampleRate < this.minUtteranceSec) return;
    const merged = concatFloat32(buffer);
    const samples16k = resampleTo16k(merged, this.opts.sampleRate);
    this.opts.onSegment({
      utteranceId,
      samples16k,
      final: true,
    });
  }
}
