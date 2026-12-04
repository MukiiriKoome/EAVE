import { rms } from "./audioUtils";

const PROCESSOR_NAME = "eave-audio-capture";

/**
 * Self-contained AudioWorkletProcessor executed on the Web Audio rendering thread.
 * Accumulates 128-sample render quanta into `frameSize` chunks, computes RMS off the
 * main thread, and optionally transfers Float32Array frames zero-copy.
 */
const WORKLET_SOURCE = `
class EaveAudioCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.frameSize = Math.max(256, opts.frameSize || 4096);
    this.emitSamples = Boolean(opts.emitSamples);
    this.buffer = new Float32Array(this.frameSize);
    this.offset = 0;
    this.stopped = false;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === "stop") this.stopped = true;
    };
  }

  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0];
    const channel = input && input[0];
    if (!channel || channel.length === 0) return true;

    let readOffset = 0;
    while (readOffset < channel.length) {
      const remaining = this.frameSize - this.offset;
      const copyCount = Math.min(remaining, channel.length - readOffset);
      this.buffer.set(channel.subarray(readOffset, readOffset + copyCount), this.offset);
      this.offset += copyCount;
      readOffset += copyCount;

      if (this.offset >= this.frameSize) {
        let sum = 0;
        for (let i = 0; i < this.frameSize; i++) {
          const v = this.buffer[i];
          sum += v * v;
        }
        const level = Math.sqrt(sum / this.frameSize);

        if (this.emitSamples) {
          const out = this.buffer;
          this.buffer = new Float32Array(this.frameSize);
          this.port.postMessage({ rms: level, samples: out }, [out.buffer]);
        } else {
          this.port.postMessage({ rms: level });
        }
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("${PROCESSOR_NAME}", EaveAudioCaptureProcessor);
`;

const registeredContexts = new WeakMap<AudioContext, Promise<void>>();

async function ensureWorkletLoaded(ctx: AudioContext): Promise<void> {
  const existing = registeredContexts.get(ctx);
  if (existing) return existing;

  const blob = new Blob([WORKLET_SOURCE], { type: "application/javascript" });
  const url = URL.createObjectURL(blob);
  const promise = ctx.audioWorklet.addModule(url).finally(() => {
    URL.revokeObjectURL(url);
  });
  registeredContexts.set(ctx, promise);
  return promise;
}

export interface AudioTap {
  disconnect: () => void;
}

export interface AudioTapOptions {
  frameSize: number;
  emitSamples: boolean;
  onFrame: (level: number, samples?: Float32Array) => void;
}

/**
 * Connects `source -> AudioWorkletNode -> sink` so audio framing and RMS metering run
 * off the main UI thread, with automatic ScriptProcessorNode fallback only if
 * `audioWorklet` is unavailable in the runtime environment.
 */
export async function createAudioTap(
  ctx: AudioContext,
  source: AudioNode,
  sink: AudioNode,
  opts: AudioTapOptions,
): Promise<AudioTap> {
  if (typeof AudioWorkletNode !== "undefined" && ctx.audioWorklet) {
    await ensureWorkletLoaded(ctx);
    const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      processorOptions: {
        frameSize: opts.frameSize,
        emitSamples: opts.emitSamples,
      },
    });
    node.port.onmessage = (e: MessageEvent<{ rms: number; samples?: Float32Array }>): void => {
      opts.onFrame(e.data.rms, e.data.samples);
    };
    source.connect(node);
    node.connect(sink);

    return {
      disconnect: () => {
        try {
          node.port.postMessage({ type: "stop" });
          node.port.onmessage = null;
          node.disconnect();
        } catch {
          /* ignore */
        }
      },
    };
  }

  // Fallback for environments without AudioWorklet support.
  const processor = ctx.createScriptProcessor(opts.frameSize, 1, 1);
  processor.onaudioprocess = (e): void => {
    const input = e.inputBuffer.getChannelData(0);
    const level = rms(input);
    opts.onFrame(level, opts.emitSamples ? new Float32Array(input) : undefined);
  };
  source.connect(processor);
  processor.connect(sink);

  return {
    disconnect: () => {
      try {
        processor.onaudioprocess = null;
        processor.disconnect();
      } catch {
        /* ignore */
      }
    },
  };
}
