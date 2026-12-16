import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { sanitizeErrorText } from "../../shared/feedback";
import {
  encodeFloat32MonoAsWav,
  KOKORO_APPROX_DOWNLOAD_MB,
  KOKORO_APPROX_RAM_GB,
  KOKORO_MODEL_ID,
  KOKORO_TTS_VOICES,
  resolveVoiceWithFallback,
  type KokoroInstallProgress,
  type KokoroModelState,
  type KokoroOperationResult,
  type KokoroStatus,
  type TtsCloudSynthesizeResult,
  type TtsLocalNeuralSynthesizeRequest,
} from "../../shared/tts";
import { writeJsonAtomicDurable } from "../atomicWrite";

const MANIFEST_FILE = "manifest.json";
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const SYNTH_TIMEOUT_MS = 90_000;
const VERIFY_TIMEOUT_MS = 90_000;

let userDataDirResolver: (() => string) | null = null;

export function registerKokoroUserDataDirResolver(fn: () => string): void {
  userDataDirResolver = fn;
}

function defaultModelsRoot(): string {
  const base = userDataDirResolver?.() || process.cwd();
  const root = join(base, "models", "kokoro");
  if (!existsSync(root)) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
  }
  return root;
}

function defaultCheckRuntime(): { available: boolean; detail: string } {
  try {
    const req = createRequire(import.meta.url);
    req.resolve("kokoro-js");
    req.resolve("@huggingface/transformers");
    req.resolve("onnxruntime-node");
    const ort = req("onnxruntime-node") as {
      listSupportedBackends?: () => Array<{ name: string; bundled?: boolean }>;
    };
    const backends = ort.listSupportedBackends?.() ?? [];
    const cpuBundled = backends.some((b) => b.name === "cpu");
    if (!cpuBundled && backends.length > 0) {
      return {
        available: false,
        detail: "ONNX Runtime CPU backend is unavailable on this device.",
      };
    }
    return {
      available: true,
      detail: "In-app Kokoro neural voice runtime ready (runs locally on CPU).",
    };
  } catch (err) {
    return {
      available: false,
      detail: `Kokoro neural voice runtime unavailable: ${sanitizeErrorText(err) || "missing ONNX dependency."}`,
    };
  }
}

interface KokoroManifest {
  schemaVersion: 1;
  modelId: string;
  dtype: "q8";
  installedAt: number;
  verifiedAt: number;
  smokeTestDurationMs?: number;
  totalBytes: number;
}

interface WorkerOpResult {
  samples?: Float32Array;
  sampleRate?: number;
  durationMs?: number;
}

export type KokoroWorkerOpFn = (
  op:
    | { type: "install"; modelId: string; modelsRoot: string }
    | { type: "smoke-test"; modelId: string; modelsRoot: string }
    | {
        type: "synthesize";
        modelId: string;
        modelsRoot: string;
        voice: string;
        rate: number;
        text: string;
      }
    | { type: "dispose" },
  signal?: AbortSignal,
  onProgress?: (p: {
    status?: string;
    file?: string;
    loaded?: number;
    total?: number;
    progress?: number;
  }) => void,
) => Promise<WorkerOpResult>;

export interface LocalKokoroManagerDeps {
  getModelsRoot?: () => string;
  checkRuntimeFn?: () => { available: boolean; detail: string };
  runWorkerOpFn?: KokoroWorkerOpFn;
  workerPath?: string;
}

function safeModelDir(modelsRoot: string): string {
  const [org, repo] = KOKORO_MODEL_ID.split("/");
  const target = resolve(modelsRoot, org, repo);
  const rootResolved = resolve(modelsRoot);
  if (!target.startsWith(`${rootResolved}${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error("Invalid Kokoro storage path.");
  }
  return target;
}

function measureDirBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) total += measureDirBytes(p);
      else if (entry.isFile()) total += statSync(p).size;
    }
  } catch {
    return total;
  }
  return total;
}

function hasRequiredModelFiles(modelDir: string): { ok: boolean; reason?: string } {
  const required = ["config.json", "tokenizer.json", "onnx/model_quantized.onnx"];
  for (const rel of required) {
    const full = join(modelDir, ...rel.split("/"));
    if (!existsSync(full)) {
      return { ok: false, reason: `Missing ${rel}` };
    }
    try {
      if (statSync(full).size < 16) {
        return { ok: false, reason: `Corrupted or empty ${rel}` };
      }
    } catch {
      return { ok: false, reason: `Cannot inspect ${rel}` };
    }
  }
  return { ok: true };
}

function readManifest(modelDir: string): KokoroManifest | null {
  const path = join(modelDir, MANIFEST_FILE);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as Partial<KokoroManifest>;
    if (
      parsed &&
      parsed.schemaVersion === 1 &&
      parsed.modelId === KOKORO_MODEL_ID &&
      parsed.dtype === "q8" &&
      typeof parsed.verifiedAt === "number"
    ) {
      return parsed as KokoroManifest;
    }
    return null;
  } catch {
    return null;
  }
}

export class LocalKokoroManager {
  private readonly getModelsRootFn: () => string;
  private readonly checkRuntimeFn: () => { available: boolean; detail: string };
  private readonly customWorkerOpFn?: KokoroWorkerOpFn;
  private readonly workerPathOverride?: string;

  private worker: Worker | null = null;
  private workerPending = new Map<
    string,
    {
      resolve: (res: WorkerOpResult) => void;
      reject: (err: Error) => void;
      onProgress?: (p: {
        status?: string;
        file?: string;
        loaded?: number;
        total?: number;
        progress?: number;
      }) => void;
      cleanup: () => void;
    }
  >();

  private activeInstallPromise: Promise<KokoroOperationResult> | null = null;
  private activeInstallController: AbortController | null = null;
  private currentOpState: "idle" | "downloading" | "verifying" = "idle";
  private lastErrorMessage: string | undefined;
  private activeSyntheses = new Map<string, AbortController>();

  constructor(deps?: LocalKokoroManagerDeps) {
    this.getModelsRootFn = deps?.getModelsRoot ?? defaultModelsRoot;
    this.checkRuntimeFn = deps?.checkRuntimeFn ?? defaultCheckRuntime;
    this.customWorkerOpFn = deps?.runWorkerOpFn;
    this.workerPathOverride = deps?.workerPath;
  }

  private resolveWorkerScriptPath(): string {
    if (this.workerPathOverride) return this.workerPathOverride;
    const candidate = join(__dirname, "localKokoroWorker.js");
    if (existsSync(candidate)) return candidate;
    const outCandidate = join(process.cwd(), "out", "main", "localKokoroWorker.js");
    if (existsSync(outCandidate)) return outCandidate;
    throw new Error("Kokoro neural voice worker bundle is missing. Rebuild Eave (`npm run build`).");
  }

  private terminateWorker(reason = "Kokoro voice worker stopped."): void {
    const w = this.worker;
    this.worker = null;
    if (w) {
      w.removeAllListeners();
      void w.terminate().catch(() => undefined);
    }
    const entries = Array.from(this.workerPending.values());
    this.workerPending.clear();
    for (const p of entries) {
      p.cleanup();
      p.reject(new Error(reason));
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const scriptPath = this.resolveWorkerScriptPath();
    const w = new Worker(scriptPath);
    w.on(
      "message",
      (m: {
        type: string;
        id?: string;
        samples?: Float32Array;
        sampleRate?: number;
        durationMs?: number;
        error?: string;
        status?: string;
        file?: string;
        loaded?: number;
        total?: number;
        progress?: number;
      }) => {
        if (!m?.id) return;
        const entry = this.workerPending.get(m.id);
        if (!entry) return;
        if (m.type === "progress") {
          entry.onProgress?.({
            status: m.status,
            file: m.file,
            loaded: m.loaded,
            total: m.total,
            progress: m.progress,
          });
          return;
        }
        this.workerPending.delete(m.id);
        entry.cleanup();
        if (m.type === "error") {
          entry.reject(new Error(m.error || "Kokoro voice worker failed."));
        } else {
          entry.resolve({
            samples: m.samples,
            sampleRate: m.sampleRate,
            durationMs: m.durationMs,
          });
        }
      },
    );
    w.on("error", (err) => {
      if (this.worker === w) {
        this.terminateWorker(`Kokoro voice worker error: ${sanitizeErrorText(err)}`);
      }
    });
    w.on("exit", (code) => {
      if (this.worker === w) {
        this.terminateWorker(
          code === 0
            ? "Kokoro voice worker exited."
            : `Kokoro voice worker exited unexpectedly (code ${code}).`,
        );
      }
    });
    this.worker = w;
    return w;
  }

  private runWorkerOp(
    op:
      | { type: "install"; modelId: string; modelsRoot: string }
      | { type: "smoke-test"; modelId: string; modelsRoot: string }
      | {
          type: "synthesize";
          modelId: string;
          modelsRoot: string;
          voice: string;
          rate: number;
          text: string;
        }
      | { type: "dispose" },
    timeoutMs: number,
    signal?: AbortSignal,
    onProgress?: (p: {
      status?: string;
      file?: string;
      loaded?: number;
      total?: number;
      progress?: number;
    }) => void,
  ): Promise<WorkerOpResult> {
    if (this.customWorkerOpFn) {
      return this.customWorkerOpFn(op, signal, onProgress);
    }
    if (signal?.aborted) {
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    }

    const w = this.ensureWorker();
    const id = randomUUID();

    return new Promise<WorkerOpResult>((resolvePromise, rejectPromise) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const onAbort = (): void => {
        this.workerPending.delete(id);
        cleanup();
        // Dispose/terminate active worker cleanly so cancelled download or long synth halts immediately.
        this.terminateWorker("Operation cancelled.");
        rejectPromise(new DOMException("Aborted", "AbortError"));
      };
      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        signal?.removeEventListener("abort", onAbort);
      };

      timer = setTimeout(() => {
        this.workerPending.delete(id);
        cleanup();
        this.terminateWorker("Kokoro operation timed out.");
        rejectPromise(new Error("Kokoro neural voice operation timed out."));
      }, timeoutMs);

      signal?.addEventListener("abort", onAbort, { once: true });
      this.workerPending.set(id, {
        resolve: resolvePromise,
        reject: rejectPromise,
        onProgress,
        cleanup,
      });

      w.postMessage({ ...op, id });
    });
  }

  getStatus(): KokoroStatus {
    const runtime = this.checkRuntimeFn();
    const modelsRoot = this.getModelsRootFn();
    const modelDir = safeModelDir(modelsRoot);
    const downloadedBytes = measureDirBytes(modelDir);

    if (this.currentOpState === "downloading" || this.currentOpState === "verifying") {
      return {
        modelId: KOKORO_MODEL_ID,
        state: this.currentOpState,
        runtimeAvailable: runtime.available,
        runtimeDetail: runtime.detail,
        approxDownloadMb: KOKORO_APPROX_DOWNLOAD_MB,
        approxRamGb: KOKORO_APPROX_RAM_GB,
        downloadedBytes,
        detail:
          this.currentOpState === "downloading"
            ? "Downloading Kokoro-82M neural voices (~92 MB)…"
            : "Verifying Kokoro-82M neural voice synthesis…",
      };
    }

    if (!runtime.available) {
      return {
        modelId: KOKORO_MODEL_ID,
        state: "runtime-missing",
        runtimeAvailable: false,
        runtimeDetail: runtime.detail,
        approxDownloadMb: KOKORO_APPROX_DOWNLOAD_MB,
        approxRamGb: KOKORO_APPROX_RAM_GB,
        downloadedBytes,
        detail: runtime.detail,
        ...(this.lastErrorMessage ? { lastError: this.lastErrorMessage } : {}),
      };
    }

    const filesCheck = hasRequiredModelFiles(modelDir);
    const manifest = readManifest(modelDir);

    let state: KokoroModelState = "not-installed";
    let detail =
      "Kokoro-82M local neural voices are not downloaded yet (~92 MB one-time download, 100% offline afterwards).";

    if (filesCheck.ok && manifest) {
      state = "ready";
      detail = "Kokoro-82M local neural voice pack ready (offline, human-like English voices).";
    } else if (downloadedBytes > 0) {
      state = "corrupted";
      detail = filesCheck.reason
        ? `Kokoro voice pack is incomplete (${filesCheck.reason}). Re-download or remove and install again.`
        : "Kokoro voice verification manifest is missing. Click Verify or reinstall.";
    } else if (this.lastErrorMessage) {
      state = "error";
      detail = this.lastErrorMessage;
    }

    return {
      modelId: KOKORO_MODEL_ID,
      state,
      runtimeAvailable: runtime.available,
      runtimeDetail: runtime.detail,
      approxDownloadMb: KOKORO_APPROX_DOWNLOAD_MB,
      approxRamGb: KOKORO_APPROX_RAM_GB,
      downloadedBytes,
      detail,
      ...(this.lastErrorMessage ? { lastError: this.lastErrorMessage } : {}),
    };
  }

  async install(onProgress?: (p: KokoroInstallProgress) => void): Promise<KokoroOperationResult> {
    if (this.activeInstallPromise) {
      return this.activeInstallPromise;
    }

    const runtime = this.checkRuntimeFn();
    if (!runtime.available) {
      return { ok: false, status: this.getStatus(), error: runtime.detail };
    }

    const controller = new AbortController();
    this.activeInstallController = controller;
    this.lastErrorMessage = undefined;
    this.currentOpState = "downloading";

    const emit = (p: KokoroInstallProgress): void => {
      onProgress?.(p);
    };

    const run = (async (): Promise<KokoroOperationResult> => {
      const modelsRoot = this.getModelsRootFn();
      const modelDir = safeModelDir(modelsRoot);
      mkdirSync(dirname(modelDir), { recursive: true, mode: 0o700 });

      emit({
        state: "downloading",
        progressPct: 3,
        downloadedBytes: 0,
        totalBytes: KOKORO_APPROX_DOWNLOAD_MB * 1024 * 1024,
        message: "Connecting to Hugging Face for Kokoro-82M (~92 MB)...",
      });

      try {
        const res = await this.runWorkerOp(
          { type: "install", modelId: KOKORO_MODEL_ID, modelsRoot },
          INSTALL_TIMEOUT_MS,
          controller.signal,
          (p) => {
            const pct =
              typeof p.progress === "number" && Number.isFinite(p.progress)
                ? Math.max(4, Math.min(92, Math.round(p.progress)))
                : p.total && p.loaded
                  ? Math.max(4, Math.min(92, Math.round((p.loaded / p.total) * 90)))
                  : undefined;
            if (pct !== undefined || p.file) {
              emit({
                state: "downloading",
                progressPct: pct ?? 20,
                downloadedBytes: p.loaded ?? 0,
                totalBytes: p.total || KOKORO_APPROX_DOWNLOAD_MB * 1024 * 1024,
                currentFile: p.file,
                message: p.file ? `Downloading ${p.file}…` : "Downloading Kokoro-82M…",
              });
            }
          },
        );

        this.currentOpState = "verifying";
        emit({
          state: "verifying",
          progressPct: 95,
          downloadedBytes: measureDirBytes(modelDir),
          totalBytes: Math.max(measureDirBytes(modelDir), KOKORO_APPROX_DOWNLOAD_MB * 1024 * 1024),
          message: "Verifying Kokoro voice synthesis...",
        });

        const filesCheck = hasRequiredModelFiles(modelDir);
        if (!filesCheck.ok) {
          throw new Error(
            filesCheck.reason || "Kokoro download finished without expected ONNX model files.",
          );
        }

        const totalBytes = measureDirBytes(modelDir);
        const now = Date.now();
        const manifest: KokoroManifest = {
          schemaVersion: 1,
          modelId: KOKORO_MODEL_ID,
          dtype: "q8",
          installedAt: now,
          verifiedAt: now,
          smokeTestDurationMs: res.durationMs,
          totalBytes,
        };
        writeJsonAtomicDurable(join(modelDir, MANIFEST_FILE), manifest, { skipBackup: true });

        this.currentOpState = "idle";
        emit({
          state: "ready",
          progressPct: 100,
          downloadedBytes: totalBytes,
          totalBytes,
          message: "Kokoro-82M neural voices installed and verified.",
        });
        return {
          ok: true,
          status: this.getStatus(),
          smokeLatencyMs: res.durationMs,
        };
      } catch (err) {
        this.currentOpState = "idle";
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          /aborted|cancelled/i.test(err instanceof Error ? err.message : "");
        if (aborted) {
          emit({
            state: "cancelled",
            progressPct: 0,
            downloadedBytes: 0,
            totalBytes: 0,
            message: "Kokoro download cancelled.",
          });
          return {
            ok: false,
            cancelled: true,
            status: this.getStatus(),
            error: "Kokoro download cancelled.",
          };
        }
        const raw = sanitizeErrorText(err);
        const friendly = /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|fetch failed|network|timeout/i.test(raw)
          ? "Could not reach Hugging Face to download Kokoro neural voices. Check your connection and retry."
          : raw || "Failed to install Kokoro neural voices.";
        this.lastErrorMessage = friendly;
        emit({
          state: "error",
          progressPct: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          message: friendly,
        });
        return {
          ok: false,
          status: this.getStatus(),
          error: friendly,
        };
      } finally {
        if (this.activeInstallController === controller) {
          this.activeInstallController = null;
        }
        this.activeInstallPromise = null;
      }
    })();

    this.activeInstallPromise = run;
    return run;
  }

  cancelInstall(): void {
    this.activeInstallController?.abort();
  }

  async verify(): Promise<KokoroOperationResult> {
    const runtime = this.checkRuntimeFn();
    if (!runtime.available) {
      return { ok: false, status: this.getStatus(), error: runtime.detail };
    }
    const modelsRoot = this.getModelsRootFn();
    const modelDir = safeModelDir(modelsRoot);
    const check = hasRequiredModelFiles(modelDir);
    if (!check.ok) {
      return {
        ok: false,
        status: this.getStatus(),
        error: check.reason || "Kokoro voice pack is missing. Install it first.",
      };
    }

    this.currentOpState = "verifying";
    this.lastErrorMessage = undefined;
    try {
      const res = await this.runWorkerOp(
        { type: "smoke-test", modelId: KOKORO_MODEL_ID, modelsRoot },
        VERIFY_TIMEOUT_MS,
      );
      const totalBytes = measureDirBytes(modelDir);
      const now = Date.now();
      const prev = readManifest(modelDir);
      writeJsonAtomicDurable(
        join(modelDir, MANIFEST_FILE),
        {
          schemaVersion: 1,
          modelId: KOKORO_MODEL_ID,
          dtype: "q8",
          installedAt: prev?.installedAt ?? now,
          verifiedAt: now,
          smokeTestDurationMs: res.durationMs,
          totalBytes,
        } satisfies KokoroManifest,
        { skipBackup: true },
      );
      this.currentOpState = "idle";
      return {
        ok: true,
        status: this.getStatus(),
        smokeLatencyMs: res.durationMs,
      };
    } catch (err) {
      this.currentOpState = "idle";
      const msg = sanitizeErrorText(err) || "Kokoro verification failed.";
      this.lastErrorMessage = msg;
      return { ok: false, status: this.getStatus(), error: msg };
    }
  }

  deleteModel(): KokoroOperationResult {
    this.cancelInstall();
    this.cancelSynthesize();
    this.terminateWorker("Kokoro model deleted.");
    const modelsRoot = this.getModelsRootFn();
    const modelDir = safeModelDir(modelsRoot);
    if (existsSync(modelDir)) {
      rmSync(modelDir, { recursive: true, force: true });
    }
    this.lastErrorMessage = undefined;
    return { ok: true, status: this.getStatus() };
  }

  eraseAllModels(): void {
    this.cancelInstall();
    this.cancelSynthesize();
    this.terminateWorker("Application data erased.");
    const modelsRoot = this.getModelsRootFn();
    if (existsSync(modelsRoot)) {
      rmSync(modelsRoot, { recursive: true, force: true });
    }
    this.lastErrorMessage = undefined;
  }

  async synthesize(
    req: TtsLocalNeuralSynthesizeRequest,
    callerSignal?: AbortSignal,
  ): Promise<TtsCloudSynthesizeResult> {
    if (callerSignal?.aborted) {
      return { ok: false, cancelled: true, error: "Cancelled" };
    }
    const status = this.getStatus();
    if (status.state !== "ready") {
      return {
        ok: false,
        errorCode: "missing-key",
        error:
          status.state === "runtime-missing"
            ? status.detail
            : "Kokoro local neural voices are not installed yet. Open Settings → Speech playback to install (~92 MB) or choose another voice engine.",
      };
    }

    const requestId = req.requestId.trim();
    this.activeSyntheses.get(requestId)?.abort();
    const controller = new AbortController();
    this.activeSyntheses.set(requestId, controller);

    const onCallerAbort = (): void => controller.abort();
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    const voiceResolved = resolveVoiceWithFallback("kokoro", req.voice || "", KOKORO_TTS_VOICES);

    try {
      const modelsRoot = this.getModelsRootFn();
      const res = await this.runWorkerOp(
        {
          type: "synthesize",
          modelId: KOKORO_MODEL_ID,
          modelsRoot,
          voice: voiceResolved.voiceId,
          rate: req.rate,
          text: req.text,
        },
        SYNTH_TIMEOUT_MS,
        controller.signal,
      );

      if (callerSignal?.aborted || controller.signal.aborted) {
        return { ok: false, cancelled: true, error: "Cancelled" };
      }
      if (!res.samples || res.samples.length === 0) {
        return { ok: false, errorCode: "unknown", error: "Kokoro generated empty audio." };
      }

      const wav = encodeFloat32MonoAsWav(res.samples, res.sampleRate || 24_000);
      return {
        ok: true,
        audio: wav,
        mimeType: "audio/wav",
        ...(voiceResolved.usedFallback
          ? { usedFallback: true, fallbackVoiceId: voiceResolved.voiceId }
          : {}),
      };
    } catch (err) {
      if (
        callerSignal?.aborted ||
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return { ok: false, cancelled: true, error: "Cancelled" };
      }
      return {
        ok: false,
        errorCode: "unknown",
        error: sanitizeErrorText(err) || "Kokoro neural voice synthesis failed.",
      };
    } finally {
      callerSignal?.removeEventListener("abort", onCallerAbort);
      if (this.activeSyntheses.get(requestId) === controller) {
        this.activeSyntheses.delete(requestId);
      }
    }
  }

  cancelSynthesize(requestId?: string): number {
    if (requestId?.trim()) {
      const ctrl = this.activeSyntheses.get(requestId.trim());
      if (!ctrl) return 0;
      ctrl.abort();
      this.activeSyntheses.delete(requestId.trim());
      return 1;
    }
    const count = this.activeSyntheses.size;
    for (const ctrl of this.activeSyntheses.values()) {
      ctrl.abort();
    }
    this.activeSyntheses.clear();
    return count;
  }

  shutdown(): void {
    this.cancelInstall();
    this.cancelSynthesize();
    this.terminateWorker("Application shutting down.");
  }
}

export const localKokoroManager = new LocalKokoroManager();
