import { cpus } from "node:os";
import { parentPort } from "node:worker_threads";

if (!parentPort) {
  throw new Error("localWhisperWorker must run inside a Node worker_threads Worker.");
}

type WorkerInMessage =
  | { type: "load"; id: string; modelId: string; modelsRoot: string }
  | { type: "smoke-test"; id: string; modelId: string; modelsRoot: string }
  | {
      type: "transcribe";
      id: string;
      modelId: string;
      modelsRoot: string;
      language: string;
      audio: Float32Array;
    }
  | { type: "dispose"; id: string };

interface PipelineLike {
  (audio: Float32Array, opts?: Record<string, unknown>): Promise<unknown>;
  dispose?: () => Promise<void>;
}

let activePipeline: PipelineLike | null = null;
let loadedModelId = "";
let loadedRoot = "";
let loadPromise: Promise<PipelineLike> | null = null;
let loadKey = "";

async function ensureLoaded(modelId: string, modelsRoot: string): Promise<PipelineLike> {
  const key = `${modelsRoot}::${modelId}`;
  if (activePipeline && loadedModelId === modelId && loadedRoot === modelsRoot) {
    return activePipeline;
  }
  if (loadPromise && loadKey === key) {
    return loadPromise;
  }

  loadKey = key;
  loadPromise = (async () => {
    if (activePipeline?.dispose) {
      try {
        await activePipeline.dispose();
      } catch {
        // Ignore disposal errors when switching models.
      }
      activePipeline = null;
      loadedModelId = "";
      loadedRoot = "";
    }

    const { pipeline, env } = await import("@huggingface/transformers");
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = modelsRoot.endsWith("/") || modelsRoot.endsWith("\\")
      ? modelsRoot
      : `${modelsRoot}/`;

    const threads = Math.max(1, Math.min(2, cpus().length || 2));
    if (env.backends?.onnx?.wasm) {
      env.backends.onnx.wasm.numThreads = threads;
    }

    const loaded = (await pipeline("automatic-speech-recognition", modelId, {
      dtype: "q8",
      local_files_only: true,
    })) as unknown as PipelineLike;

    activePipeline = loaded;
    loadedModelId = modelId;
    loadedRoot = modelsRoot;
    return loaded;
  })();

  try {
    return await loadPromise;
  } finally {
    if (loadKey === key) {
      loadPromise = null;
      loadKey = "";
    }
  }
}

function createSmokeTestSignal(): Float32Array {
  const sampleRate = 16_000;
  const durationSec = 1.25;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const audio = new Float32Array(totalSamples);
  // Subtle low-amplitude modulated speech-band tone so mel feature extraction and decoder execute cleanly.
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const envelope = Math.sin(Math.PI * (t / durationSec));
    audio[i] = 0.04 * envelope * Math.sin(2 * Math.PI * 220 * t);
  }
  return audio;
}

function extractText(out: unknown): string {
  if (Array.isArray(out)) {
    return out
      .map((item) =>
        item && typeof item === "object" && "text" in item ? String((item as { text?: unknown }).text ?? "") : "",
      )
      .join(" ")
      .trim();
  }
  if (out && typeof out === "object" && "text" in out) {
    return String((out as { text?: unknown }).text ?? "").trim();
  }
  return "";
}

parentPort.on("message", async (msg: WorkerInMessage) => {
  if (!parentPort) return;

  if (msg.type === "dispose") {
    try {
      if (activePipeline?.dispose) {
        await activePipeline.dispose();
      }
      activePipeline = null;
      loadedModelId = "";
      loadedRoot = "";
      parentPort.postMessage({ type: "disposed", id: msg.id });
    } catch (err) {
      parentPort.postMessage({
        type: "error",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === "load") {
    try {
      await ensureLoaded(msg.modelId, msg.modelsRoot);
      parentPort.postMessage({ type: "loaded", id: msg.id });
    } catch (err) {
      parentPort.postMessage({
        type: "error",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === "smoke-test") {
    try {
      const started = Date.now();
      const pipe = await ensureLoaded(msg.modelId, msg.modelsRoot);
      const out = await pipe(createSmokeTestSignal(), { chunk_length_s: 30 });
      if (out === null || out === undefined) {
        throw new Error("Whisper smoke test returned empty pipeline output.");
      }
      parentPort.postMessage({
        type: "smoke-ok",
        id: msg.id,
        durationMs: Math.max(1, Date.now() - started),
      });
    } catch (err) {
      parentPort.postMessage({
        type: "error",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === "transcribe") {
    try {
      const pipe = await ensureLoaded(msg.modelId, msg.modelsRoot);
      const isEnglishOnly = msg.modelId.trim().endsWith(".en");
      const opts: Record<string, unknown> = {
        chunk_length_s: 30,
        stride_length_s: 5,
      };
      if (!isEnglishOnly && msg.language && msg.language !== "auto") {
        opts.language = msg.language;
        opts.task = "transcribe";
      }
      const out = await pipe(msg.audio, opts);
      parentPort.postMessage({
        type: "result",
        id: msg.id,
        text: extractText(out),
      });
    } catch (err) {
      parentPort.postMessage({
        type: "error",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
