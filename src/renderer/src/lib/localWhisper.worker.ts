/// <reference lib="webworker" />
/**
 * Local speech-to-text worker. Runs Whisper (or any transformers.js ASR model)
 * fully in-process via WASM/WebGPU — no API key, audio never leaves the machine.
 * The model is downloaded from the Hugging Face hub on first use and cached.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;

let transcriber: any = null;
let currentModel = "";
// Deduplicates concurrent warmup + transcribe calls so the model is only loaded once.
let loadingPromise: Promise<unknown> | null = null;
let loadingModel = "";

async function ensure(model: string): Promise<unknown> {
  if (transcriber && currentModel === model) return transcriber;
  if (loadingPromise && loadingModel === model) return loadingPromise;

  loadingModel = model;
  loadingPromise = (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.allowLocalModels = false;
    const loaded = await pipeline("automatic-speech-recognition", model);
    transcriber = loaded;
    currentModel = model;
    return loaded;
  })();

  try {
    return await loadingPromise;
  } finally {
    if (loadingModel === model) {
      loadingPromise = null;
      loadingModel = "";
    }
  }
}

interface TranscribeMsg {
  type: "transcribe";
  id: string;
  model: string;
  language: string;
  audio: Float32Array;
}
interface WarmupMsg {
  type: "warmup";
  id: string;
  model: string;
}
type InMsg = TranscribeMsg | WarmupMsg;

ctx.onmessage = async (e: MessageEvent<InMsg>): Promise<void> => {
  const msg = e.data;
  if (msg.type === "warmup") {
    try {
      await ensure(msg.model);
      ctx.postMessage({ type: "ready", id: msg.id });
    } catch (err) {
      ctx.postMessage({ type: "error", id: msg.id, error: errMsg(err) });
    }
    return;
  }
  if (msg.type === "transcribe") {
    try {
      const t = (await ensure(msg.model)) as any;
      const opts: Record<string, unknown> = { chunk_length_s: 30 };
      if (msg.language && msg.language !== "auto") opts.language = msg.language;
      const out = await t(msg.audio, opts);
      const text = Array.isArray(out)
        ? out.map((o: { text?: string }) => o.text ?? "").join(" ")
        : (out?.text ?? "");
      ctx.postMessage({ type: "result", id: msg.id, text: String(text).trim() });
    } catch (err) {
      ctx.postMessage({ type: "error", id: msg.id, error: errMsg(err) });
    }
  }
};

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
