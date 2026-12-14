import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, freemem, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { sanitizeErrorText } from "../../shared/feedback";
import {
  DEFAULT_LOCAL_WHISPER_MODEL,
  resolveWhisperModelSpec,
  WHISPER_MODEL_CATALOG,
  type LocalWhisperStatus,
  type WhisperHardwareInfo,
  type WhisperInstalledFileRecord,
  type WhisperInstallProgress,
  type WhisperModelManifest,
  type WhisperModelState,
  type WhisperModelStatusEntry,
  type WhisperOperationResult,
  type WhisperTranscribeResult,
} from "../../shared/whisperModels";
import { writeJsonAtomicDurable } from "../atomicWrite";

const MANIFEST_FILE = "manifest.json";
const WHISPER_TRANSCRIBE_TIMEOUT_MS = 60_000;
const WHISPER_LOAD_TIMEOUT_MS = 90_000;
const MIN_REQUIRED_RAM_GB = 3.5;

let userDataDirResolver: (() => string) | null = null;

export function registerWhisperUserDataDirResolver(fn: () => string): void {
  userDataDirResolver = fn;
}

function defaultModelsRoot(): string {
  const base = userDataDirResolver?.() || process.cwd();
  const root = join(base, "models", "whisper");
  if (!existsSync(root)) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
  }
  return root;
}

interface HfRepoSibling {
  rfilename?: string;
  size?: number;
  blobId?: string;
  lfs?: { oid?: string; size?: number };
}

interface WorkerOpResult {
  text?: string;
  durationMs?: number;
}

export type WorkerOpFn = (
  op:
    | { type: "load"; modelId: string; modelsRoot: string }
    | { type: "smoke-test"; modelId: string; modelsRoot: string }
    | { type: "transcribe"; modelId: string; modelsRoot: string; language: string; audio: Float32Array }
    | { type: "dispose" },
  signal?: AbortSignal,
) => Promise<WorkerOpResult>;

export interface LocalWhisperManagerDeps {
  getModelsRoot?: () => string;
  fetchFn?: typeof fetch;
  checkRuntimeFn?: () => { available: boolean; detail: string };
  runWorkerOpFn?: WorkerOpFn;
  getHardwareFn?: (modelsRoot: string) => WhisperHardwareInfo;
  workerPath?: string;
  huggingfaceBaseUrl?: string;
}

function defaultCheckRuntime(): { available: boolean; detail: string } {
  try {
    const req = createRequire(import.meta.url);
    req.resolve("@huggingface/transformers");
    req.resolve("onnxruntime-node");
    const ort = req("onnxruntime-node") as { listSupportedBackends?: () => Array<{ name: string; bundled?: boolean }> };
    const backends = ort.listSupportedBackends?.() ?? [];
    const cpuBundled = backends.some((b) => b.name === "cpu");
    if (!cpuBundled && backends.length > 0) {
      return {
        available: false,
        detail: "ONNX Runtime CPU backend is unavailable on this machine.",
      };
    }
    return {
      available: true,
      detail: "In-app ONNX CPU runtime ready (no external system install required).",
    };
  } catch (err) {
    return {
      available: false,
      detail: `Local speech runtime unavailable: ${sanitizeErrorText(err) || "missing native ONNX module."}`,
    };
  }
}

function defaultGetHardware(modelsRoot: string): WhisperHardwareInfo {
  const totalRamGb = Math.round((totalmem() / 1024 ** 3) * 10) / 10;
  const freeRamGb = Math.round((freemem() / 1024 ** 3) * 10) / 10;
  const cpuCores = Math.max(1, cpus().length || 1);
  let freeDiskMb: number | null = null;
  try {
    const targetDir = existsSync(modelsRoot) ? modelsRoot : dirname(modelsRoot);
    const fsInfo = statfsSync(targetDir);
    freeDiskMb = Math.round((Number(fsInfo.bavail) * Number(fsInfo.bsize)) / (1024 * 1024));
  } catch {
    freeDiskMb = null;
  }

  let meetsMinimumResources = true;
  let warning: string | undefined;
  if (totalRamGb < MIN_REQUIRED_RAM_GB) {
    meetsMinimumResources = false;
    warning = `This device reports ${totalRamGb} GB RAM. Local Whisper needs at least ${MIN_REQUIRED_RAM_GB} GB RAM; cloud STT may perform more reliably.`;
  } else if (freeDiskMb !== null && freeDiskMb < 150) {
    meetsMinimumResources = false;
    warning = `Only ${freeDiskMb} MB free disk space remains in ${modelsRoot}. Free at least 150 MB to install Local Whisper.`;
  } else if (totalRamGb <= 8 && cpuCores <= 4) {
    warning = `Detected ${totalRamGb} GB RAM · ${cpuCores} CPU threads. Whisper Tiny (English, ~43 MB) is recommended for responsive CPU transcription.`;
  }

  return {
    platform: process.platform,
    arch: process.arch,
    totalRamGb,
    freeRamGb,
    cpuCores,
    freeDiskMb,
    meetsMinimumResources,
    ...(warning ? { warning } : {}),
  };
}

function isValidManifest(raw: unknown, expectedModelId: string): raw is WhisperModelManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const m = raw as Partial<WhisperModelManifest>;
  if (m.schemaVersion !== 1 || m.dtype !== "q8" || m.modelId !== expectedModelId) return false;
  if (typeof m.installedAt !== "number" || typeof m.verifiedAt !== "number" || m.verifiedAt <= 0) {
    return false;
  }
  if (!Array.isArray(m.files) || m.files.length === 0) return false;
  for (const f of m.files) {
    if (
      !f ||
      typeof f.relativePath !== "string" ||
      typeof f.size !== "number" ||
      f.size <= 0 ||
      typeof f.sha256 !== "string" ||
      f.sha256.length < 16
    ) {
      return false;
    }
  }
  return true;
}

function sha256File(filePath: string): string {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function safeModelDir(modelsRoot: string, modelId: string): string {
  const parts = modelId.split("/").filter(Boolean);
  if (parts.length !== 2 || parts.some((p) => p === "." || p === ".." || /[\\:]/.test(p))) {
    throw new Error(`Unsupported Whisper model identifier: ${modelId}`);
  }
  const target = resolve(modelsRoot, parts[0], parts[1]);
  const rootResolved = resolve(modelsRoot);
  if (!target.startsWith(`${rootResolved}${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error("Invalid model storage path.");
  }
  return target;
}

function safeFileInDir(baseDir: string, relativePath: string): string {
  const norm = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = norm.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) {
    throw new Error(`Unsafe model file path: ${relativePath}`);
  }
  const full = resolve(baseDir, ...segments);
  const baseResolved = resolve(baseDir);
  if (!full.startsWith(`${baseResolved}${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error(`Path traversal rejected: ${relativePath}`);
  }
  return full;
}

export class LocalWhisperManager {
  private readonly getModelsRootFn: () => string;
  private readonly fetchFn: typeof fetch;
  private readonly checkRuntimeFn: () => { available: boolean; detail: string };
  private readonly getHardwareFn: (modelsRoot: string) => WhisperHardwareInfo;
  private readonly customWorkerOpFn?: WorkerOpFn;
  private readonly workerPathOverride?: string;
  private readonly hfBaseUrl: string;

  private worker: Worker | null = null;
  private workerPending = new Map<
    string,
    {
      resolve: (res: WorkerOpResult) => void;
      reject: (err: Error) => void;
      cleanup: () => void;
    }
  >();
  private activeInstallPromise: Promise<WhisperOperationResult> | null = null;
  private activeInstallModelId = "";
  private activeInstallController: AbortController | null = null;
  private activeTranscriptions = new Map<string, AbortController>();

  constructor(deps?: LocalWhisperManagerDeps) {
    this.getModelsRootFn = deps?.getModelsRoot ?? defaultModelsRoot;
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.checkRuntimeFn = deps?.checkRuntimeFn ?? defaultCheckRuntime;
    this.getHardwareFn = deps?.getHardwareFn ?? defaultGetHardware;
    this.customWorkerOpFn = deps?.runWorkerOpFn;
    this.workerPathOverride = deps?.workerPath;
    this.hfBaseUrl = (deps?.huggingfaceBaseUrl ?? "https://huggingface.co").replace(/\/+$/, "");
  }

  private resolveWorkerScriptPath(): string {
    if (this.workerPathOverride) return this.workerPathOverride;
    const candidate = join(__dirname, "localWhisperWorker.js");
    if (existsSync(candidate)) return candidate;
    const outCandidate = join(process.cwd(), "out", "main", "localWhisperWorker.js");
    if (existsSync(outCandidate)) return outCandidate;
    throw new Error("Local Whisper worker bundle is missing. Rebuild Eave (`npm run build`).");
  }

  private terminateWorker(reason = "Local Whisper worker stopped."): void {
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
    w.on("message", (m: { type: string; id?: string; text?: string; durationMs?: number; error?: string }) => {
      if (!m?.id) return;
      const entry = this.workerPending.get(m.id);
      if (!entry) return;
      this.workerPending.delete(m.id);
      entry.cleanup();
      if (m.type === "error") {
        entry.reject(new Error(m.error || "Local Whisper worker failed."));
      } else {
        entry.resolve({ text: m.text, durationMs: m.durationMs });
      }
    });
    w.on("error", (err) => {
      if (this.worker === w) {
        this.terminateWorker(`Local Whisper worker error: ${sanitizeErrorText(err)}`);
      }
    });
    w.on("exit", (code) => {
      if (this.worker === w) {
        this.terminateWorker(
          code === 0
            ? "Local Whisper worker exited."
            : `Local Whisper worker exited unexpectedly (code ${code}).`,
        );
      }
    });
    this.worker = w;
    return w;
  }

  private runWorkerOp: WorkerOpFn = (op, signal) => {
    if (this.customWorkerOpFn) {
      return this.customWorkerOpFn(op, signal);
    }
    if (signal?.aborted) {
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    }

    return new Promise<WorkerOpResult>((resolveOp, rejectOp) => {
      const id = randomUUID();
      const timeoutMs =
        op.type === "transcribe" ? WHISPER_TRANSCRIBE_TIMEOUT_MS : WHISPER_LOAD_TIMEOUT_MS;

      const onAbort = (): void => {
        const entry = this.workerPending.get(id);
        if (!entry) return;
        this.workerPending.delete(id);
        entry.cleanup();
        entry.reject(new DOMException("Aborted", "AbortError"));
        // Restart worker on transcription abort so native CPU inference doesn't stay wedged.
        this.terminateWorker("Local speech transcription cancelled.");
      };

      const timer = setTimeout(() => {
        const entry = this.workerPending.get(id);
        if (!entry) return;
        this.workerPending.delete(id);
        entry.cleanup();
        entry.reject(new Error("Local speech transcription timed out."));
        this.terminateWorker("Local speech transcription timed out.");
      }, timeoutMs);

      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      this.workerPending.set(id, { resolve: resolveOp, reject: rejectOp, cleanup });

      try {
        const w = this.ensureWorker();
        if (op.type === "transcribe") {
          const copy = op.audio.slice();
          w.postMessage(
            {
              type: "transcribe",
              id,
              modelId: op.modelId,
              modelsRoot: op.modelsRoot,
              language: op.language,
              audio: copy,
            },
            [copy.buffer],
          );
        } else {
          w.postMessage({ ...op, id });
        }
      } catch (err) {
        const entry = this.workerPending.get(id);
        this.workerPending.delete(id);
        entry?.cleanup();
        rejectOp(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  /** Inspects disk manifest + file presence & sizes for one curated model without trusting bare files. */
  private inspectModelEntry(modelsRoot: string, modelId: string, verifyHashes = false): WhisperModelStatusEntry {
    const spec = resolveWhisperModelSpec(modelId);
    let modelDir: string;
    try {
      modelDir = safeModelDir(modelsRoot, spec.id);
    } catch (err) {
      return {
        spec,
        state: "corrupted",
        installedBytes: 0,
        verifiedAt: null,
        issue: sanitizeErrorText(err),
      };
    }

    if (!existsSync(modelDir)) {
      return {
        spec,
        state: "not-installed",
        installedBytes: 0,
        verifiedAt: null,
      };
    }

    const manifestPath = join(modelDir, MANIFEST_FILE);
    if (!existsSync(manifestPath)) {
      let existingBytes = 0;
      try {
        existingBytes = readdirSync(modelDir).length;
      } catch {
        existingBytes = 0;
      }
      if (existingBytes === 0) {
        return {
          spec,
          state: "not-installed",
          installedBytes: 0,
          verifiedAt: null,
        };
      }
      return {
        spec,
        state: "corrupted",
        installedBytes: 0,
        verifiedAt: null,
        issue: "Model directory exists without a verified installation manifest. Reinstall to verify.",
      };
    }

    let manifest: unknown;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    } catch {
      return {
        spec,
        state: "corrupted",
        installedBytes: 0,
        verifiedAt: null,
        issue: "Whisper installation manifest is corrupted. Reinstall the model.",
      };
    }

    if (!isValidManifest(manifest, spec.id)) {
      return {
        spec,
        state: "corrupted",
        installedBytes: 0,
        verifiedAt: null,
        issue: "Whisper model manifest is incomplete or from an incompatible format. Reinstall to verify.",
      };
    }

    let totalBytes = 0;
    const manifestByPath = new Map(manifest.files.map((f) => [f.relativePath, f]));
    for (const reqFile of spec.requiredFiles) {
      const rec = manifestByPath.get(reqFile);
      if (!rec) {
        return {
          spec,
          state: "corrupted",
          installedBytes: totalBytes,
          verifiedAt: null,
          issue: `Required file ${reqFile} is missing from the model manifest.`,
        };
      }
      let fullPath: string;
      try {
        fullPath = safeFileInDir(modelDir, reqFile);
      } catch (err) {
        return {
          spec,
          state: "corrupted",
          installedBytes: totalBytes,
          verifiedAt: null,
          issue: sanitizeErrorText(err),
        };
      }
      if (!existsSync(fullPath)) {
        return {
          spec,
          state: "corrupted",
          installedBytes: totalBytes,
          verifiedAt: null,
          issue: `Model file ${reqFile} is missing from disk.`,
        };
      }
      const st = statSync(fullPath);
      if (st.size !== rec.size || st.size <= 0) {
        return {
          spec,
          state: "corrupted",
          installedBytes: totalBytes,
          verifiedAt: null,
          issue: `Model file ${reqFile} size mismatch (${st.size} vs expected ${rec.size} bytes).`,
        };
      }
      if (verifyHashes && rec.sha256) {
        const actualSha = sha256File(fullPath);
        if (actualSha !== rec.sha256) {
          return {
            spec,
            state: "corrupted",
            installedBytes: totalBytes,
            verifiedAt: null,
            issue: `Checksum verification failed for ${reqFile}. The file may be corrupted.`,
          };
        }
      }
      totalBytes += st.size;
    }

    return {
      spec,
      state: "ready",
      installedBytes: totalBytes,
      verifiedAt: manifest.verifiedAt,
    };
  }

  getStatus(requestedModelId?: string): LocalWhisperStatus {
    const modelsRoot = this.getModelsRootFn();
    const spec = resolveWhisperModelSpec(requestedModelId || DEFAULT_LOCAL_WHISPER_MODEL);
    const runtime = this.checkRuntimeFn();
    const hardware = this.getHardwareFn(modelsRoot);
    const models = WHISPER_MODEL_CATALOG.map((m) => this.inspectModelEntry(modelsRoot, m.id, false));
    const activeEntry = models.find((m) => m.spec.id === spec.id) ?? models[0];

    const missingItems: string[] = [];
    if (!runtime.available) missingItems.push("Local ONNX speech runtime");
    if (activeEntry.state === "not-installed") {
      missingItems.push(`${spec.label} model (~${spec.approxDownloadMb} MB)`);
    } else if (activeEntry.state === "corrupted") {
      missingItems.push(`${spec.label} model repair (${activeEntry.issue || "corrupted"})`);
    }

    let state: WhisperModelState;
    let message: string;

    if (!runtime.available) {
      state = "runtime-missing";
      message = runtime.detail;
    } else if (this.activeInstallPromise && this.activeInstallModelId === spec.id) {
      state = "downloading";
      message = `Installing ${spec.label}…`;
    } else if (activeEntry.state === "ready") {
      state = "ready";
      message = `${spec.label} installed and verified (${Math.round(activeEntry.installedBytes / (1024 * 1024))} MB on disk).`;
    } else if (activeEntry.state === "corrupted") {
      state = "corrupted";
      message = activeEntry.issue || `${spec.label} failed verification and needs to be reinstalled.`;
    } else {
      state = "not-installed";
      message = `${spec.label} (${spec.approxDownloadMb} MB) is not downloaded yet. Install once to transcribe privately offline.`;
    }

    return {
      runtimeAvailable: runtime.available,
      runtimeDetail: runtime.detail,
      modelsDir: modelsRoot,
      activeModelId: spec.id,
      state,
      message,
      missingItems,
      hardware,
      models,
    };
  }

  cancelInstall(): void {
    this.activeInstallController?.abort();
  }

  async installModel(
    requestedModelId?: string,
    onProgress?: (progress: WhisperInstallProgress) => void,
  ): Promise<WhisperOperationResult> {
    const spec = resolveWhisperModelSpec(requestedModelId || DEFAULT_LOCAL_WHISPER_MODEL);

    if (this.activeInstallPromise) {
      if (this.activeInstallModelId === spec.id) {
        return this.activeInstallPromise;
      }
      return {
        ok: false,
        status: this.getStatus(spec.id),
        error: `Another Whisper installation (${this.activeInstallModelId}) is currently in progress.`,
      };
    }

    this.activeInstallModelId = spec.id;
    const clearActiveInstall = (): void => {
      this.activeInstallController = null;
      this.activeInstallModelId = "";
      if (this.activeInstallPromise === run) {
        this.activeInstallPromise = null;
      }
    };

    const run = (async (): Promise<WhisperOperationResult> => {
      const modelsRoot = this.getModelsRootFn();
      if (!existsSync(modelsRoot)) {
        mkdirSync(modelsRoot, { recursive: true, mode: 0o700 });
      }

      const emit = (p: Omit<WhisperInstallProgress, "modelId">): void => {
        onProgress?.({ modelId: spec.id, ...p });
      };

      const runtime = this.checkRuntimeFn();
      if (!runtime.available) {
        clearActiveInstall();
        emit({
          phase: "error",
          bytesDownloaded: 0,
          totalBytes: 0,
          percent: 0,
          message: runtime.detail,
        });
        return {
          ok: false,
          status: this.getStatus(spec.id),
          error: runtime.detail,
        };
      }

      // Avoid redundant downloads if already present AND checksum + smoke-test verified.
      const existing = this.inspectModelEntry(modelsRoot, spec.id, true);
      if (existing.state === "ready") {
        emit({
          phase: "smoke-testing",
          bytesDownloaded: existing.installedBytes,
          totalBytes: existing.installedBytes,
          percent: 98,
          message: `Verifying existing ${spec.label}…`,
        });
        try {
          await this.runWorkerOp({ type: "smoke-test", modelId: spec.id, modelsRoot });
          clearActiveInstall();
          emit({
            phase: "ready",
            bytesDownloaded: existing.installedBytes,
            totalBytes: existing.installedBytes,
            percent: 100,
            message: `${spec.label} is already installed and verified.`,
          });
          return { ok: true, status: this.getStatus(spec.id) };
        } catch {
          // Existing install failed smoke-test; fall through to clean reinstall.
        }
      }

      const hardware = this.getHardwareFn(modelsRoot);
      if (hardware.freeDiskMb !== null && hardware.freeDiskMb < spec.approxDownloadMb + 60) {
        clearActiveInstall();
        const msg = `Not enough free disk space (${hardware.freeDiskMb} MB free, need at least ${spec.approxDownloadMb + 60} MB).`;
        emit({ phase: "error", bytesDownloaded: 0, totalBytes: 0, percent: 0, message: msg });
        return { ok: false, status: this.getStatus(spec.id), error: msg };
      }

      const controller = new AbortController();
      this.activeInstallController = controller;
      const stagingDir = join(modelsRoot, `.staging-${randomUUID()}`);
      const stagedModelDir = safeModelDir(stagingDir, spec.id);

      try {
        emit({
          phase: "checking",
          bytesDownloaded: 0,
          totalBytes: spec.approxDownloadMb * 1024 * 1024,
          percent: 2,
          message: `Fetching ${spec.label} manifest…`,
        });

        const metaUrl = `${this.hfBaseUrl}/api/models/${spec.id}?blobs=true`;
        const metaRes = await this.fetchFn(metaUrl, { signal: controller.signal });
        if (!metaRes.ok) {
          throw new Error(`Could not fetch Whisper model metadata (HTTP ${metaRes.status}).`);
        }
        const metaJson = (await metaRes.json()) as { siblings?: HfRepoSibling[] };
        const siblings = Array.isArray(metaJson.siblings) ? metaJson.siblings : [];
        const byPath = new Map<string, HfRepoSibling>();
        for (const item of siblings) {
          if (item && typeof item.rfilename === "string") {
            byPath.set(item.rfilename, item);
          }
        }

        const planned: Array<{ relativePath: string; expectedSize: number; expectedSha256: string }> = [];
        let totalExpectedBytes = 0;
        for (const reqFile of spec.requiredFiles) {
          const sib = byPath.get(reqFile);
          if (!sib) {
            throw new Error(`Model repository ${spec.id} is missing required file ${reqFile}.`);
          }
          const expectedSize = sib.lfs?.size ?? sib.size ?? 0;
          const expectedSha256 = sib.lfs?.oid || "";
          planned.push({ relativePath: reqFile, expectedSize, expectedSha256 });
          totalExpectedBytes += Math.max(0, expectedSize);
        }
        if (totalExpectedBytes <= 0) {
          totalExpectedBytes = spec.approxDownloadMb * 1024 * 1024;
        }

        mkdirSync(stagedModelDir, { recursive: true, mode: 0o700 });
        let bytesDownloaded = 0;
        const installedRecords: WhisperInstalledFileRecord[] = [];

        for (const item of planned) {
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          const fileUrl = `${this.hfBaseUrl}/${spec.id}/resolve/main/${item.relativePath}`;
          const destPath = safeFileInDir(stagedModelDir, item.relativePath);
          mkdirSync(dirname(destPath), { recursive: true, mode: 0o700 });

          const fileRes = await this.fetchFn(fileUrl, { signal: controller.signal });
          if (!fileRes.ok) {
            throw new Error(`Download failed for ${item.relativePath} (HTTP ${fileRes.status}).`);
          }

          const hasher = createHash("sha256");
          let fileBytes = 0;

          if (fileRes.body && typeof fileRes.body.getReader === "function") {
            const reader = fileRes.body.getReader();
            const ws = createWriteStream(destPath, { mode: 0o600 });
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (controller.signal.aborted) {
                  throw new DOMException("Aborted", "AbortError");
                }
                if (value && value.byteLength > 0) {
                  hasher.update(value);
                  fileBytes += value.byteLength;
                  bytesDownloaded += value.byteLength;
                  await new Promise<void>((resWrite, rejWrite) => {
                    ws.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength), (err) =>
                      err ? rejWrite(err) : resWrite(),
                    );
                  });
                  const pct = Math.min(89, Math.max(3, Math.round((bytesDownloaded / totalExpectedBytes) * 88)));
                  emit({
                    phase: "downloading",
                    bytesDownloaded,
                    totalBytes: totalExpectedBytes,
                    percent: pct,
                    currentFile: item.relativePath,
                    message: `Downloading ${item.relativePath}…`,
                  });
                }
              }
              await new Promise<void>((resEnd, rejEnd) => {
                ws.end((err?: Error | null) => (err ? rejEnd(err) : resEnd()));
              });
            } catch (err) {
              ws.destroy();
              throw err;
            }
          } else {
            const buf = Buffer.from(await fileRes.arrayBuffer());
            hasher.update(buf);
            fileBytes = buf.byteLength;
            bytesDownloaded += fileBytes;
            const { writeFileSync } = await import("node:fs");
            writeFileSync(destPath, buf, { mode: 0o600 });
          }

          if (fileBytes <= 0) {
            throw new Error(`Downloaded empty file for ${item.relativePath}.`);
          }
          if (item.expectedSize > 0 && fileBytes !== item.expectedSize) {
            throw new Error(
              `Downloaded file ${item.relativePath} truncated (${fileBytes} vs ${item.expectedSize} bytes).`,
            );
          }
          const actualSha = hasher.digest("hex");
          if (item.expectedSha256 && actualSha !== item.expectedSha256) {
            throw new Error(
              `Integrity check failed for ${item.relativePath} (checksum mismatch).`,
            );
          }
          if (item.relativePath.endsWith(".json")) {
            JSON.parse(readFileSync(destPath, "utf-8"));
          }

          installedRecords.push({
            relativePath: item.relativePath,
            size: fileBytes,
            sha256: actualSha,
          });
        }

        emit({
          phase: "verifying",
          bytesDownloaded,
          totalBytes: Math.max(bytesDownloaded, totalExpectedBytes),
          percent: 91,
          message: "Verifying downloaded files and running speech smoke test…",
        });

        const smokeRes = await this.runWorkerOp(
          { type: "smoke-test", modelId: spec.id, modelsRoot: stagingDir },
          controller.signal,
        );

        const now = Date.now();
        const manifestPayload: WhisperModelManifest = {
          schemaVersion: 1,
          modelId: spec.id,
          dtype: "q8",
          installedAt: now,
          verifiedAt: now,
          smokeTestDurationMs: smokeRes.durationMs,
          totalBytes: bytesDownloaded,
          files: installedRecords,
        };
        writeJsonAtomicDurable(join(stagedModelDir, MANIFEST_FILE), manifestPayload, {
          skipBackup: true,
          validate: (parsed) => isValidManifest(parsed, spec.id),
        });

        const finalDir = safeModelDir(modelsRoot, spec.id);
        const backupDir = `${finalDir}.bak-${randomUUID()}`;
        mkdirSync(dirname(finalDir), { recursive: true, mode: 0o700 });
        if (existsSync(finalDir)) {
          renameSync(finalDir, backupDir);
        }
        try {
          renameSync(stagedModelDir, finalDir);
          if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true });
        } catch (swapErr) {
          if (!existsSync(finalDir) && existsSync(backupDir)) {
            renameSync(backupDir, finalDir);
          }
          throw swapErr;
        }

        clearActiveInstall();
        emit({
          phase: "ready",
          bytesDownloaded,
          totalBytes: Math.max(bytesDownloaded, totalExpectedBytes),
          percent: 100,
          message: `${spec.label} installed and verified.`,
        });

        return { ok: true, status: this.getStatus(spec.id) };
      } catch (err) {
        clearActiveInstall();
        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          /aborted/i.test(err instanceof Error ? err.message : "");
        if (isAbort) {
          emit({
            phase: "cancelled",
            bytesDownloaded: 0,
            totalBytes: 0,
            percent: 0,
            message: "Whisper model installation cancelled.",
          });
          return {
            ok: false,
            cancelled: true,
            status: this.getStatus(spec.id),
            error: "Whisper installation cancelled.",
          };
        }

        const rawMsg = sanitizeErrorText(err);
        const offline = /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|fetch failed|network|timeout/i.test(rawMsg);
        const friendly = offline
          ? "Could not reach Hugging Face to download Local Whisper. Check your internet connection and try again."
          : rawMsg || "Failed to install Local Whisper model.";
        emit({
          phase: "error",
          bytesDownloaded: 0,
          totalBytes: 0,
          percent: 0,
          message: friendly,
        });
        return {
          ok: false,
          status: this.getStatus(spec.id),
          error: friendly,
        };
      } finally {
        clearActiveInstall();
        try {
          if (existsSync(stagingDir)) rmSync(stagingDir, { recursive: true, force: true });
        } catch {
          // Ignore staging cleanup failures.
        }
      }
    })();

    this.activeInstallPromise = run;
    try {
      return await run;
    } finally {
      if (this.activeInstallPromise === run) {
        this.activeInstallPromise = null;
        this.activeInstallModelId = "";
      }
    }
  }

  async verifyModel(requestedModelId?: string): Promise<WhisperOperationResult> {
    const modelsRoot = this.getModelsRootFn();
    const spec = resolveWhisperModelSpec(requestedModelId || DEFAULT_LOCAL_WHISPER_MODEL);
    const runtime = this.checkRuntimeFn();
    if (!runtime.available) {
      return { ok: false, status: this.getStatus(spec.id), error: runtime.detail };
    }

    const check = this.inspectModelEntry(modelsRoot, spec.id, true);
    if (check.state !== "ready") {
      return {
        ok: false,
        status: this.getStatus(spec.id),
        error: check.issue || `${spec.label} is not installed. Click Install now to download and verify it.`,
      };
    }

    try {
      const smoke = await this.runWorkerOp({
        type: "smoke-test",
        modelId: spec.id,
        modelsRoot,
      });
      const modelDir = safeModelDir(modelsRoot, spec.id);
      const manifestPath = join(modelDir, MANIFEST_FILE);
      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as WhisperModelManifest;
      manifest.verifiedAt = Date.now();
      manifest.smokeTestDurationMs = smoke.durationMs;
      writeJsonAtomicDurable(manifestPath, manifest, {
        validate: (parsed) => isValidManifest(parsed, spec.id),
      });
      return { ok: true, status: this.getStatus(spec.id) };
    } catch (err) {
      return {
        ok: false,
        status: this.getStatus(spec.id),
        error: `Whisper verification failed: ${sanitizeErrorText(err) || "runtime error."}`,
      };
    }
  }

  async deleteModel(modelId: string): Promise<WhisperOperationResult> {
    const modelsRoot = this.getModelsRootFn();
    const spec = resolveWhisperModelSpec(modelId);
    if (this.activeInstallPromise && this.activeInstallModelId === spec.id) {
      this.cancelInstall();
    }
    // Dispose any loaded worker pipeline before removing files.
    await this.runWorkerOp({ type: "dispose" }).catch(() => undefined);
    const dir = safeModelDir(modelsRoot, spec.id);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
    return { ok: true, status: this.getStatus(spec.id) };
  }

  async warmup(requestedModelId?: string): Promise<WhisperOperationResult> {
    const modelsRoot = this.getModelsRootFn();
    const spec = resolveWhisperModelSpec(requestedModelId || DEFAULT_LOCAL_WHISPER_MODEL);
    const runtime = this.checkRuntimeFn();
    if (!runtime.available) {
      return { ok: false, status: this.getStatus(spec.id), error: runtime.detail };
    }
    const check = this.inspectModelEntry(modelsRoot, spec.id, false);
    if (check.state !== "ready") {
      return {
        ok: false,
        status: this.getStatus(spec.id),
        error:
          check.state === "not-installed"
            ? `Local Whisper model (${spec.label}) is not installed. Install it in Speech settings first.`
            : check.issue || `Local Whisper model (${spec.label}) failed verification.`,
      };
    }

    try {
      await this.runWorkerOp({ type: "load", modelId: spec.id, modelsRoot });
      return { ok: true, status: this.getStatus(spec.id) };
    } catch (err) {
      return {
        ok: false,
        status: this.getStatus(spec.id),
        error: sanitizeErrorText(err) || "Could not load Local Whisper model.",
      };
    }
  }

  async transcribe(req: {
    model: string;
    language: string;
    audioBytes: Uint8Array;
    requestId?: string;
    externalSignal?: AbortSignal;
  }): Promise<WhisperTranscribeResult> {
    const modelsRoot = this.getModelsRootFn();
    const spec = resolveWhisperModelSpec(req.model || DEFAULT_LOCAL_WHISPER_MODEL);

    const runtime = this.checkRuntimeFn();
    if (!runtime.available) {
      return { text: "", error: runtime.detail };
    }
    const check = this.inspectModelEntry(modelsRoot, spec.id, false);
    if (check.state !== "ready") {
      return {
        text: "",
        error:
          check.state === "not-installed"
            ? `Local Whisper model (${spec.label}) is not installed. Install it in Speech settings first.`
            : check.issue || `Local Whisper model (${spec.label}) failed verification.`,
      };
    }

    if (req.audioBytes.byteLength < 4 || req.audioBytes.byteLength % 4 !== 0) {
      return { text: "", error: "Captured audio buffer was empty or invalid." };
    }

    const requestId = req.requestId?.trim() || randomUUID();
    this.activeTranscriptions.get(requestId)?.abort();
    const controller = new AbortController();
    this.activeTranscriptions.set(requestId, controller);

    const onExternalAbort = (): void => controller.abort();
    req.externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const floatAudio = new Float32Array(
        req.audioBytes.buffer,
        req.audioBytes.byteOffset,
        req.audioBytes.byteLength / 4,
      ).slice();

      const res = await this.runWorkerOp(
        {
          type: "transcribe",
          modelId: spec.id,
          modelsRoot,
          language: req.language || "auto",
          audio: floatAudio,
        },
        controller.signal,
      );
      if (controller.signal.aborted) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return { text: (res.text ?? "").trim() };
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError") ||
        /aborted|cancelled/i.test(err instanceof Error ? err.message : "")
      ) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return {
        text: "",
        error: sanitizeErrorText(err) || "Local Whisper transcription failed.",
      };
    } finally {
      req.externalSignal?.removeEventListener("abort", onExternalAbort);
      if (this.activeTranscriptions.get(requestId) === controller) {
        this.activeTranscriptions.delete(requestId);
      }
    }
  }

  cancelTranscribe(requestId?: string): number {
    if (requestId?.trim()) {
      const ctrl = this.activeTranscriptions.get(requestId.trim());
      if (!ctrl) return 0;
      ctrl.abort();
      this.activeTranscriptions.delete(requestId.trim());
      return 1;
    }
    const count = this.activeTranscriptions.size;
    for (const ctrl of this.activeTranscriptions.values()) {
      ctrl.abort();
    }
    this.activeTranscriptions.clear();
    return count;
  }

  shutdown(): void {
    this.cancelInstall();
    this.cancelTranscribe();
    this.terminateWorker("Local Whisper shutdown.");
  }

  eraseAllModels(): void {
    this.shutdown();
    const root = this.getModelsRootFn();
    if (existsSync(root)) {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

export const localWhisperManager = new LocalWhisperManager();
