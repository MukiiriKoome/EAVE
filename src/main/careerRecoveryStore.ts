import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type {
  CareerRecoveryState,
  PendingCvImportState,
  UnsavedCvDraftState,
} from "../shared/careerLifecycle";
import {
  discardStagedOriginalDocument,
  hasStagedOriginalDocument,
} from "./documents/originalDocuments";

const PENDING_IMPORT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_UNSAVED_DRAFT_CHARS = 250_000;

let resolveUserDataDir: (() => string) | null = null;
let overrideRecoveryFilePathForTests: string | null = null;

export function registerCareerRecoveryUserDataDirResolver(fn: () => string): void {
  resolveUserDataDir = fn;
}

export function setCareerRecoveryFileForTests(filePath: string | null): void {
  overrideRecoveryFilePathForTests = filePath;
}

function emptyRecoveryState(): CareerRecoveryState {
  return {
    version: 1,
    unsavedCvDraft: null,
    pendingCvImport: null,
  };
}

export function getCareerRecoveryFilePath(): string {
  if (overrideRecoveryFilePathForTests) {
    const dir = dirname(overrideRecoveryFilePathForTests);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    return overrideRecoveryFilePathForTests;
  }
  const baseDir = resolveUserDataDir?.();
  if (!baseDir) {
    throw new Error("Career recovery store userData directory resolver not registered.");
  }
  const careerDir = join(baseDir, "career");
  if (!existsSync(careerDir)) mkdirSync(careerDir, { recursive: true, mode: 0o700 });
  return join(careerDir, "career-recovery.json");
}

function normalizeUnsavedCvDraft(raw: unknown): UnsavedCvDraftState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<UnsavedCvDraftState>;
  if (
    typeof r.draftId !== "string" ||
    !r.draftId.trim() ||
    typeof r.draftName !== "string" ||
    typeof r.contentMarkdown !== "string" ||
    typeof r.savedAt !== "number" ||
    !Number.isFinite(r.savedAt)
  ) {
    return null;
  }
  if (!r.contentMarkdown.trim() || r.contentMarkdown.length > MAX_UNSAVED_DRAFT_CHARS) {
    return null;
  }
  return {
    draftId: r.draftId.trim().slice(0, 120),
    draftName: r.draftName.trim().slice(0, 200) || "Untitled CV",
    contentMarkdown: r.contentMarkdown,
    baseUpdatedAt:
      typeof r.baseUpdatedAt === "number" && Number.isFinite(r.baseUpdatedAt)
        ? r.baseUpdatedAt
        : 0,
    savedAt: r.savedAt,
  };
}

function normalizePendingCvImport(raw: unknown, now = Date.now()): PendingCvImportState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<PendingCvImportState>;
  if (
    typeof r.fileName !== "string" ||
    !r.fileName.trim() ||
    (r.mode !== "local" && r.mode !== "ai") ||
    typeof r.savedAt !== "number" ||
    !Number.isFinite(r.savedAt)
  ) {
    return null;
  }
  if (now - r.savedAt > PENDING_IMPORT_MAX_AGE_MS) {
    return null;
  }
  const stagingId =
    typeof r.stagingId === "string" && r.stagingId.trim()
      ? r.stagingId.trim().slice(0, 120)
      : undefined;
  const format =
    r.format === "pdf" || r.format === "docx" || r.format === "txt" ? r.format : undefined;
  const sha256 =
    typeof r.sha256 === "string" && r.sha256.trim() ? r.sha256.trim().slice(0, 128) : undefined;
  const byteSize =
    typeof r.byteSize === "number" && Number.isFinite(r.byteSize) && r.byteSize > 0
      ? Math.round(r.byteSize)
      : undefined;
  return {
    fileName: r.fileName.trim().slice(0, 260),
    mode: r.mode,
    savedAt: r.savedAt,
    ...(stagingId ? { stagingId } : {}),
    ...(format ? { format } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(byteSize ? { byteSize } : {}),
  };
}

function hydrateRecoveryState(rawState: CareerRecoveryState): CareerRecoveryState {
  const pending = rawState.pendingCvImport;
  if (!pending) return rawState;
  const stagedFileAvailable = Boolean(
    pending.stagingId && hasStagedOriginalDocument(pending.stagingId),
  );
  return {
    ...rawState,
    pendingCvImport: {
      ...pending,
      stagedFileAvailable,
    },
  };
}

function persistRecoveryState(state: CareerRecoveryState): void {
  const target = getCareerRecoveryFilePath();
  const tmp = `${target}.tmp`;
  const cleanPending = state.pendingCvImport
    ? (() => {
        const { stagedFileAvailable: _transient, ...rest } = state.pendingCvImport;
        return rest;
      })()
    : null;
  const payload = JSON.stringify(
    {
      version: 1,
      unsavedCvDraft: state.unsavedCvDraft,
      pendingCvImport: cleanPending,
    },
    null,
    2,
  );
  const fd = openSync(tmp, "w", 0o600);
  try {
    writeFileSync(fd, payload, { encoding: "utf-8" });
    try {
      fsyncSync(fd);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOSYS" && code !== "EINVAL" && code !== "EROFS") {
        throw err;
      }
    }
  } finally {
    closeSync(fd);
  }
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Non-POSIX filesystems ignore POSIX mode bits.
  }
  renameSync(tmp, target);
  try {
    chmodSync(target, 0o600);
  } catch {
    // Non-POSIX filesystems ignore POSIX mode bits.
  }
}

function readRawRecoveryState(): CareerRecoveryState {
  const filePath = getCareerRecoveryFilePath();
  if (!existsSync(filePath)) return emptyRecoveryState();
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as Partial<CareerRecoveryState>;
    if (!parsed || typeof parsed !== "object") return emptyRecoveryState();
    return {
      version: 1,
      unsavedCvDraft: normalizeUnsavedCvDraft(parsed.unsavedCvDraft),
      pendingCvImport: normalizePendingCvImport(parsed.pendingCvImport),
    };
  } catch {
    return emptyRecoveryState();
  }
}

export function readCareerRecoveryState(): CareerRecoveryState {
  return hydrateRecoveryState(readRawRecoveryState());
}

export function saveUnsavedCvDraftInStore(draft: UnsavedCvDraftState): CareerRecoveryState {
  const normalized = normalizeUnsavedCvDraft(draft);
  if (!normalized) {
    throw new Error("Invalid unsaved CV draft recovery payload.");
  }
  const current = readRawRecoveryState();
  const next: CareerRecoveryState = {
    version: 1,
    unsavedCvDraft: normalized,
    pendingCvImport: current.pendingCvImport,
  };
  persistRecoveryState(next);
  return hydrateRecoveryState(next);
}

export function clearUnsavedCvDraftInStore(expectedDraftId?: string): CareerRecoveryState {
  const current = readRawRecoveryState();
  if (
    expectedDraftId &&
    current.unsavedCvDraft &&
    current.unsavedCvDraft.draftId !== expectedDraftId
  ) {
    return hydrateRecoveryState(current);
  }
  const next: CareerRecoveryState = {
    version: 1,
    unsavedCvDraft: null,
    pendingCvImport: current.pendingCvImport,
  };
  persistRecoveryState(next);
  return hydrateRecoveryState(next);
}

export function savePendingCvImportInStore(pending: PendingCvImportState): CareerRecoveryState {
  const normalized = normalizePendingCvImport(pending);
  if (!normalized) {
    throw new Error("Invalid pending CV import recovery payload.");
  }
  const current = readRawRecoveryState();
  if (
    current.pendingCvImport?.stagingId &&
    current.pendingCvImport.stagingId !== normalized.stagingId
  ) {
    discardStagedOriginalDocument(current.pendingCvImport.stagingId);
  }
  const next: CareerRecoveryState = {
    version: 1,
    unsavedCvDraft: current.unsavedCvDraft,
    pendingCvImport: normalized,
  };
  persistRecoveryState(next);
  return hydrateRecoveryState(next);
}

export function clearPendingCvImportInStore(): CareerRecoveryState {
  const current = readRawRecoveryState();
  if (current.pendingCvImport?.stagingId) {
    discardStagedOriginalDocument(current.pendingCvImport.stagingId);
  }
  const next: CareerRecoveryState = {
    version: 1,
    unsavedCvDraft: current.unsavedCvDraft,
    pendingCvImport: null,
  };
  persistRecoveryState(next);
  return hydrateRecoveryState(next);
}

export function clearAllCareerRecoveryInStore(): CareerRecoveryState {
  const current = readRawRecoveryState();
  if (current.pendingCvImport?.stagingId) {
    discardStagedOriginalDocument(current.pendingCvImport.stagingId);
  }
  const empty = emptyRecoveryState();
  try {
    persistRecoveryState(empty);
  } catch {
    // Best-effort during reset/restore cleanup.
  }
  return empty;
}
