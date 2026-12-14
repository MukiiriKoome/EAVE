/** Curated CPU-compatible Local Whisper models, status types, and verification contracts. */

export const DEFAULT_LOCAL_WHISPER_MODEL = "Xenova/whisper-tiny.en";

export type WhisperModelState =
  | "not-installed"
  | "downloading"
  | "verifying"
  | "ready"
  | "corrupted"
  | "runtime-missing"
  | "error";

export interface WhisperModelSpec {
  id: string;
  label: string;
  languages: "en" | "multilingual";
  recommended: boolean;
  /** Approximate quantized (q8) download size in MB. */
  approxDownloadMb: number;
  /** Approximate peak RAM usage in GB on CPU. */
  approxRamGb: number;
  speedLabel: string;
  accuracyLabel: string;
  description: string;
  /** Required quantized ONNX files + tokenizer/config files for offline execution. */
  requiredFiles: readonly string[];
}

const WHISPER_COMMON_FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "vocab.json",
  "merges.txt",
  "added_tokens.json",
  "normalizer.json",
  "special_tokens_map.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
] as const;

export const WHISPER_MODEL_CATALOG: readonly WhisperModelSpec[] = [
  {
    id: "Xenova/whisper-tiny.en",
    label: "Whisper Tiny (English)",
    languages: "en",
    recommended: true,
    approxDownloadMb: 43,
    approxRamGb: 0.9,
    speedLabel: "Fastest on CPU",
    accuracyLabel: "Good for clear English",
    description: "Recommended lightweight default (~43 MB download, ~0.9 GB RAM). Runs smoothly on laptops without a GPU.",
    requiredFiles: WHISPER_COMMON_FILES,
  },
  {
    id: "Xenova/whisper-tiny",
    label: "Whisper Tiny (Multilingual)",
    languages: "multilingual",
    recommended: false,
    approxDownloadMb: 44,
    approxRamGb: 0.9,
    speedLabel: "Fastest on CPU",
    accuracyLabel: "Good multilingual",
    description: "Lightweight multilingual option (~44 MB download, ~0.9 GB RAM). Supports non-English speech.",
    requiredFiles: WHISPER_COMMON_FILES,
  },
  {
    id: "Xenova/whisper-base.en",
    label: "Whisper Base (English)",
    languages: "en",
    recommended: false,
    approxDownloadMb: 78,
    approxRamGb: 1.1,
    speedLabel: "Balanced on CPU",
    accuracyLabel: "Better English accuracy",
    description: "Higher accuracy for technical terms (~78 MB download, ~1.1 GB RAM). Slower on dual-core CPUs.",
    requiredFiles: WHISPER_COMMON_FILES,
  },
  {
    id: "Xenova/whisper-base",
    label: "Whisper Base (Multilingual)",
    languages: "multilingual",
    recommended: false,
    approxDownloadMb: 78,
    approxRamGb: 1.1,
    speedLabel: "Balanced on CPU",
    accuracyLabel: "Better multilingual",
    description: "Balanced multilingual accuracy (~78 MB download, ~1.1 GB RAM).",
    requiredFiles: WHISPER_COMMON_FILES,
  },
  {
    id: "Xenova/whisper-small",
    label: "Whisper Small (Multilingual)",
    languages: "multilingual",
    recommended: false,
    approxDownloadMb: 245,
    approxRamGb: 1.8,
    speedLabel: "Heavy on CPU",
    accuracyLabel: "Highest local accuracy",
    description: "Best local accuracy (~245 MB download, ~1.8 GB RAM). Recommended only with 8 GB+ RAM.",
    requiredFiles: WHISPER_COMMON_FILES,
  },
] as const;

export const WHISPER_CATALOG_IDS: readonly string[] = WHISPER_MODEL_CATALOG.map((m) => m.id);

export function resolveWhisperModelSpec(modelId: string | undefined | null): WhisperModelSpec {
  const trimmed = (modelId ?? "").trim();
  const exact = WHISPER_MODEL_CATALOG.find((m) => m.id === trimmed);
  if (exact) return exact;
  return WHISPER_MODEL_CATALOG[0];
}

export function isSupportedWhisperModelId(modelId: string): boolean {
  return WHISPER_MODEL_CATALOG.some((m) => m.id === modelId.trim());
}

export interface WhisperInstalledFileRecord {
  relativePath: string;
  size: number;
  sha256: string;
}

export interface WhisperModelManifest {
  schemaVersion: 1;
  modelId: string;
  dtype: "q8";
  installedAt: number;
  verifiedAt: number;
  smokeTestDurationMs?: number;
  totalBytes: number;
  files: WhisperInstalledFileRecord[];
}

export interface WhisperHardwareInfo {
  platform: string;
  arch: string;
  totalRamGb: number;
  freeRamGb: number;
  cpuCores: number;
  freeDiskMb: number | null;
  meetsMinimumResources: boolean;
  warning?: string;
}

export interface WhisperModelStatusEntry {
  spec: WhisperModelSpec;
  state: "not-installed" | "ready" | "corrupted";
  installedBytes: number;
  verifiedAt: number | null;
  issue?: string;
}

export interface LocalWhisperStatus {
  runtimeAvailable: boolean;
  runtimeDetail: string;
  modelsDir: string;
  activeModelId: string;
  state: WhisperModelState;
  message: string;
  missingItems: string[];
  hardware: WhisperHardwareInfo;
  models: WhisperModelStatusEntry[];
}

export interface WhisperInstallProgress {
  modelId: string;
  phase: "checking" | "downloading" | "verifying" | "smoke-testing" | "ready" | "cancelled" | "error";
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  currentFile?: string;
  message: string;
}

export interface WhisperOperationResult {
  ok: boolean;
  status: LocalWhisperStatus;
  error?: string;
  cancelled?: boolean;
}

export interface WhisperTranscribeRequest {
  model: string;
  language: string;
  /** 16 kHz mono Float32 PCM serialized over IPC as Uint8Array or Float32Array. */
  audio: Float32Array | Uint8Array;
  requestId?: string;
  sessionGeneration?: number;
}

export interface WhisperTranscribeResult {
  text: string;
  error?: string;
  cancelled?: boolean;
}
