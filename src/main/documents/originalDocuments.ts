import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { MAX_CV_FILE_BYTES, type CvDocumentFormat } from "../../shared/cvImport";
import { extractDocxBuffer } from "./docxParser";
import { extractTxtBuffer } from "./txtParser";

interface StagedOriginalEntry {
  stagingId: string;
  fileName: string;
  format: CvDocumentFormat;
  buffer: Buffer;
  sha256: string;
  byteSize: number;
  createdAt: number;
}

export interface PreservedOriginalDocumentResult {
  storedFileId: string;
  fileName: string;
  format: CvDocumentFormat;
  sha256: string;
  byteSize: number;
}

const MAX_STAGED_ORIGINALS = 6;
const STAGED_TTL_MS = 30 * 60 * 1000;
const stagedOriginals = new Map<string, StagedOriginalEntry>();

let resolveUserDataDir: (() => string) | null = null;
let overrideOriginalsDirForTests: string | null = null;

/** Registers Electron's `userData` directory resolver for original CV binary storage. */
export function registerOriginalDocumentsUserDataDirResolver(fn: () => string): void {
  resolveUserDataDir = fn;
}

/** Overrides original CV storage directory for isolated Node unit/integration tests. */
export function setOriginalDocumentsDirForTests(dirPath: string | null): void {
  overrideOriginalsDirForTests = dirPath;
  stagedOriginals.clear();
}

export function getOriginalsDir(): string {
  const baseDir = overrideOriginalsDirForTests ?? resolveUserDataDir?.();
  if (!baseDir) {
    throw new Error("Original document storage directory is not initialized.");
  }
  const targetDir = overrideOriginalsDirForTests ? baseDir : join(baseDir, "career", "originals");
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  }
  return targetDir;
}

function pruneStagedOriginals(now = Date.now()): void {
  for (const [id, entry] of stagedOriginals.entries()) {
    if (now - entry.createdAt > STAGED_TTL_MS) {
      stagedOriginals.delete(id);
    }
  }
  while (stagedOriginals.size > MAX_STAGED_ORIGINALS) {
    const oldestKey = stagedOriginals.keys().next().value;
    if (!oldestKey) break;
    stagedOriginals.delete(oldestKey);
  }
}

function sanitizeStoredFileComponent(fileName: string, format: CvDocumentFormat): string {
  const base = basename(fileName.trim()) || `cv.${format}`;
  const dotIdx = base.lastIndexOf(".");
  const rawStem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  const stem =
    rawStem
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "cv";
  const ext = `.${format}`;
  return `${stem}${ext}`;
}

export function isValidStoredFileId(storedFileId: string): boolean {
  if (!storedFileId || storedFileId.length > 160) return false;
  if (storedFileId.includes("/") || storedFileId.includes("\\") || storedFileId.includes("..")) {
    return false;
  }
  return /^[a-zA-Z0-9._-]+$/.test(storedFileId);
}

/**
 * Stages a validated CV buffer in memory during import review so cancelled imports never
 * leave orphaned binaries on disk, while providing `sha256` & `byteSize` metadata immediately.
 */
export function stageOriginalDocument(input: {
  fileName: string;
  format: CvDocumentFormat;
  buffer: Buffer | Uint8Array;
}): { stagingId: string; sha256: string; byteSize: number } {
  const now = Date.now();
  pruneStagedOriginals(now);
  const buf = Buffer.isBuffer(input.buffer) ? Buffer.from(input.buffer) : Buffer.from(input.buffer);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const stagingId = `stg-${sha256.slice(0, 12)}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  stagedOriginals.set(stagingId, {
    stagingId,
    fileName: basename(input.fileName.trim()) || `cv.${input.format}`,
    format: input.format,
    buffer: buf,
    sha256,
    byteSize: buf.byteLength,
    createdAt: now,
  });
  pruneStagedOriginals(now);
  return { stagingId, sha256, byteSize: buf.byteLength };
}

/**
 * Persists an immutable copy of an imported CV document under `userData/career/originals/`.
 * Existing files with identical content hash are reused; files are never overwritten in place.
 */
export function commitOriginalDocument(input: {
  stagingId?: string;
  fileName?: string;
  format?: CvDocumentFormat;
  data?: Uint8Array | Buffer;
}): PreservedOriginalDocumentResult {
  const staged = input.stagingId ? stagedOriginals.get(input.stagingId) : undefined;
  const buf = input.data
    ? Buffer.isBuffer(input.data)
      ? Buffer.from(input.data)
      : Buffer.from(input.data)
    : staged?.buffer;

  if (!buf || buf.byteLength === 0) {
    throw new Error("Original CV file buffer is no longer available. Re-select the file to preserve it.");
  }
  if (buf.byteLength > MAX_CV_FILE_BYTES) {
    throw new Error("Original CV file exceeds the 10 MB storage limit.");
  }

  const format: CvDocumentFormat =
    input.format ?? staged?.format ?? "pdf";
  const fileName = basename((input.fileName ?? staged?.fileName ?? `cv.${format}`).trim()) || `cv.${format}`;
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const safeBase = sanitizeStoredFileComponent(fileName, format);
  const storedFileId = `${sha256.slice(0, 12)}-${safeBase}`.slice(0, 150);
  if (!isValidStoredFileId(storedFileId)) {
    throw new Error("Invalid stored original document identifier.");
  }

  const dir = getOriginalsDir();
  const destPath = join(dir, storedFileId);
  if (!existsSync(destPath)) {
    writeFileSync(destPath, buf, { mode: 0o600, flag: "wx" });
    try {
      chmodSync(destPath, 0o600);
    } catch {
      // Ignore on filesystems without POSIX permissions.
    }
  }

  if (input.stagingId) {
    stagedOriginals.delete(input.stagingId);
  }

  return {
    storedFileId,
    fileName,
    format,
    sha256,
    byteSize: buf.byteLength,
  };
}

/** Resolves a verified read-only path inside `userData/career/originals/`, or `null` if invalid/missing. */
export function resolveSafeOriginalDocumentPath(storedFileId: string): string | null {
  if (!isValidStoredFileId(storedFileId)) return null;
  try {
    const dir = resolve(getOriginalsDir());
    const target = resolve(dir, storedFileId);
    const rel = relative(dir, target);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
      return null;
    }
    if (!existsSync(target) || !statSync(target).isFile()) return null;
    return target;
  } catch {
    return null;
  }
}

/** Reads readable text from a preserved `.txt` or `.docx` original for read-only viewing. */
export function readOriginalDocumentPreviewText(storedFileId: string): string | null {
  const filePath = resolveSafeOriginalDocumentPath(storedFileId);
  if (!filePath) return null;
  const ext = extname(filePath).toLowerCase();
  const buf = readFileSync(filePath);
  if (ext === ".txt") {
    return extractTxtBuffer(buf).text;
  }
  if (ext === ".docx") {
    return extractDocxBuffer(buf).text;
  }
  return null;
}

/** Reads a preserved original document safely for inline in-workspace preview (never re-parsing PDFs repeatedly). */
export function readOriginalDocumentPreviewPayload(input: {
  storedFileId?: string;
  fileName: string;
  format: CvDocumentFormat;
  fallbackExcerpt?: string;
}): {
  ok: boolean;
  format: CvDocumentFormat;
  fileName: string;
  binaryAvailable: boolean;
  pdfBytes?: Uint8Array;
  textContent?: string;
  byteSize?: number;
  error?: string;
} {
  const safePath = input.storedFileId
    ? resolveSafeOriginalDocumentPath(input.storedFileId)
    : null;

  if (safePath && input.format === "pdf") {
    const buf = readFileSync(safePath);
    return {
      ok: true,
      format: "pdf",
      fileName: input.fileName,
      binaryAvailable: true,
      pdfBytes: new Uint8Array(buf),
      textContent: input.fallbackExcerpt ?? "",
      byteSize: buf.byteLength,
    };
  }

  if (safePath) {
    const buf = readFileSync(safePath);
    const extracted =
      input.format === "txt"
        ? extractTxtBuffer(buf).text
        : input.format === "docx"
          ? extractDocxBuffer(buf).text
          : input.fallbackExcerpt ?? "";
    return {
      ok: true,
      format: input.format,
      fileName: input.fileName,
      binaryAvailable: true,
      textContent: extracted || input.fallbackExcerpt || "",
      byteSize: buf.byteLength,
    };
  }

  const excerpt = input.fallbackExcerpt?.trim() ?? "";
  if (excerpt) {
    return {
      ok: true,
      format: input.format,
      fileName: input.fileName,
      binaryAvailable: false,
      textContent: excerpt,
    };
  }

  return {
    ok: false,
    format: input.format,
    fileName: input.fileName,
    binaryAvailable: false,
    error: "Original document binary is unavailable on disk. Re-import the file to store a permanent read-only copy.",
  };
}

export function deleteOriginalDocument(storedFileId: string): void {
  const filePath = resolveSafeOriginalDocumentPath(storedFileId);
  if (!filePath) return;
  try {
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup.
  }
}

export function clearOriginalDocuments(): void {
  stagedOriginals.clear();
  try {
    const dir = getOriginalsDir();
    for (const entry of readdirSync(dir)) {
      if (!isValidStoredFileId(entry)) continue;
      try {
        unlinkSync(join(dir, entry));
      } catch {
        // Best-effort cleanup.
      }
    }
  } catch {
    // Originals directory may not exist yet.
  }
}
