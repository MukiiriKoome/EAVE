import { createRequire } from "node:module";
import { cpus } from "node:os";
import { parentPort } from "node:worker_threads";

if (!parentPort) {
  throw new Error("localKokoroWorker must run inside a Node worker_threads Worker.");
}

type WorkerInMessage =
  | { type: "install"; id: string; modelId: string; modelsRoot: string }
  | { type: "smoke-test"; id: string; modelId: string; modelsRoot: string }
  | {
      type: "synthesize";
      id: string;
      modelId: string;
      modelsRoot: string;
      voice: string;
      rate: number;
      text: string;
    }
  | { type: "dispose"; id: string };

interface KokoroRawAudio {
  audio: Float32Array;
  sampling_rate: number;
}

interface KokoroInstance {
  generate: (text: string, opts?: { voice?: string; speed?: number }) => Promise<KokoroRawAudio>;
  model?: { dispose?: () => Promise<void> };
}

interface KokoroModule {
  KokoroTTS: {
    from_pretrained: (
      modelId: string,
      opts?: Record<string, unknown>,
    ) => Promise<KokoroInstance>;
  };
}

let activeTts: KokoroInstance | null = null;
let loadedModelId = "";
let loadedRoot = "";
let loadPromise: Promise<KokoroInstance> | null = null;
let loadKey = "";

function configureTransformersEnv(
  env: {
    cacheDir: string | null;
    localModelPath: string;
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    backends?: { onnx?: { wasm?: { numThreads?: number } } };
  },
  modelsRoot: string,
  allowRemote: boolean,
): void {
  const rootWithSlash =
    modelsRoot.endsWith("/") || modelsRoot.endsWith("\\") ? modelsRoot : `${modelsRoot}/`;
  env.cacheDir = modelsRoot;
  env.localModelPath = rootWithSlash;
  env.allowRemoteModels = allowRemote;
  env.allowLocalModels = true;
  const threads = Math.max(1, Math.min(2, cpus().length || 2));
  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.numThreads = threads;
  }
}

async function loadKokoro(
  modelId: string,
  modelsRoot: string,
  allowRemote: boolean,
  onProgress?: (p: Record<string, unknown>) => void,
): Promise<KokoroInstance> {
  const key = `${modelsRoot}::${modelId}::${allowRemote ? "remote" : "local"}`;
  if (!allowRemote && activeTts && loadedModelId === modelId && loadedRoot === modelsRoot) {
    return activeTts;
  }
  if (loadPromise && loadKey === key) {
    return loadPromise;
  }

  loadKey = key;
  loadPromise = (async () => {
    if (activeTts?.model?.dispose) {
      try {
        await activeTts.model.dispose();
      } catch {
        // Ignore disposal errors when switching/reinstalling.
      }
    }
    activeTts = null;
    loadedModelId = "";
    loadedRoot = "";

    // Load both @huggingface/transformers and kokoro-js via CommonJS so env overrides
    // mutate the exact module instance that kokoro.cjs uses.
    const req = createRequire(import.meta.url);
    const transformers = req("@huggingface/transformers") as {
      env: {
        cacheDir: string | null;
        localModelPath: string;
        allowRemoteModels: boolean;
        allowLocalModels: boolean;
        backends?: { onnx?: { wasm?: { numThreads?: number } } };
      };
    };
    configureTransformersEnv(transformers.env, modelsRoot, allowRemote);
    const kokoroMod = req("kokoro-js") as KokoroModule;

    const instance = await kokoroMod.KokoroTTS.from_pretrained(modelId, {
      dtype: "q8",
      device: "cpu",
      ...(!allowRemote ? { local_files_only: true } : {}),
      ...(onProgress ? { progress_callback: onProgress } : {}),
    });

    activeTts = instance;
    loadedModelId = modelId;
    loadedRoot = modelsRoot;
    return instance;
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

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

parentPort.on("message", async (msg: WorkerInMessage) => {
  if (!parentPort) return;

  if (msg.type === "dispose") {
    try {
      await activeTts?.model?.dispose?.();
    } catch {
      // Ignore disposal errors.
    }
    activeTts = null;
    loadedModelId = "";
    loadedRoot = "";
    parentPort.postMessage({ type: "ok", id: msg.id });
    return;
  }

  if (msg.type === "install") {
    const start = Date.now();
    try {
      const tts = await loadKokoro(msg.modelId, msg.modelsRoot, true, (p) => {
        if (!parentPort) return;
        const status = typeof p.status === "string" ? p.status : "";
        const file = typeof p.file === "string" ? p.file : undefined;
        const loaded = typeof p.loaded === "number" ? p.loaded : 0;
        const total = typeof p.total === "number" ? p.total : 0;
        const progress = typeof p.progress === "number" ? p.progress : undefined;
        parentPort.postMessage({
          type: "progress",
          id: msg.id,
          status,
          file,
          loaded,
          total,
          progress,
        });
      });
      const raw = await tts.generate("Hello from Eave.", {
        voice: "af_heart",
        speed: 1.0,
      });
      const rms = computeRms(raw.audio);
      if (raw.audio.length === 0 || rms < 0.001) {
        throw new Error("Kokoro neural voice smoke synthesis produced silent audio.");
      }
      parentPort.postMessage({
        type: "ok",
        id: msg.id,
        durationMs: Date.now() - start,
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

  if (msg.type === "smoke-test") {
    const start = Date.now();
    try {
      const tts = await loadKokoro(msg.modelId, msg.modelsRoot, false);
      const raw = await tts.generate("Hello from Eave.", {
        voice: "af_heart",
        speed: 1.0,
      });
      const rms = computeRms(raw.audio);
      if (raw.audio.length === 0 || rms < 0.001) {
        throw new Error("Kokoro verification produced empty or silent audio.");
      }
      parentPort.postMessage({
        type: "ok",
        id: msg.id,
        durationMs: Date.now() - start,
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

  if (msg.type === "synthesize") {
    const start = Date.now();
    try {
      const tts = await loadKokoro(msg.modelId, msg.modelsRoot, false);
      const speed = Math.max(0.5, Math.min(2.0, Number.isFinite(msg.rate) ? msg.rate : 1.0));
      const raw = await tts.generate(msg.text, {
        voice: msg.voice || "af_heart",
        speed,
      });
      if (!raw?.audio || raw.audio.length === 0) {
        throw new Error("Kokoro synthesized empty audio.");
      }
      const copy = new Float32Array(raw.audio.length);
      copy.set(raw.audio);
      parentPort.postMessage(
        {
          type: "ok",
          id: msg.id,
          samples: copy,
          sampleRate: raw.sampling_rate || 24_000,
          durationMs: Date.now() - start,
        },
        [copy.buffer],
      );
    } catch (err) {
      parentPort.postMessage({
        type: "error",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
