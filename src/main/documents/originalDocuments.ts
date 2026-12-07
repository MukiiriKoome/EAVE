import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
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
const STAGED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STAGING_ID_RE = /^stg-[a-zA-Z0-9._-]+$/;
const stagedOriginals = new Map<string, StagedOriginalEntry>();

let resolveUserDataDir: (() => string) | null = null;
let overrideOriginalsDirForTests: string | null = null;

function isValidStagingId(stagingId: string): boolean {
  return (
    typeof stagingId === "string" &&
    stagingId.length > 4 &&
    stagingId.length <= 120 &&
    !stagingId.includes("..") &&
    STAGING_ID_RE.test(stagingId)
  );
}

function writeFileDurable(
  destPath: string,
  data: string | Buffer,
  options?: { encoding?: BufferEncoding; exclusive?: boolean },
): void {
  const flags = options?.exclusive ? "wx" : "w";
  const fd = openSync(destPath, flags, 0o600);
  try {
    if (typeof data === "string") {
      writeFileSync(fd, data, { encoding: options?.encoding ?? "utf-8" });
    } else {
      writeFileSync(fd, data);
    }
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
    chmodSync(destPath, 0o600);
  } catch {
    // Ignore on non-POSIX filesystems.
  }
}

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

export function getStagingDir(): string | null {
  const baseDir = overrideOriginalsDirForTests ?? resolveUserDataDir?.();
  if (!baseDir) return null;
  const targetDir = overrideOriginalsDirForTests
    ? join(baseDir, ".staging")
    : join(baseDir, "career", "staging");
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  }
  return targetDir;
}

function unlinkStagingFiles(dir: string, stagingId: string): void {
  if (!isValidStagingId(stagingId)) return;
  for (const ext of [".json", ".bin", ".json.tmp", ".bin.tmp"]) {
    const target = join(dir, `${stagingId}${ext}`);
    try {
      if (existsSync(target)) unlinkSync(target);
    } catch {
      // Best-effort cleanup.
    }
  }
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
  const dir = getStagingDir();
  if (!dir) return;
  try {
    const entries: { id: string; createdAt: number }[] = [];
    const seenJsonIds = new Set<string>();
    const allFiles = readdirSync(dir);
    for (const file of allFiles) {
      if (!file.endsWith(".json")) continue;
      const id = file.slice(0, -".json".length);
      if (!isValidStagingId(id)) continue;
      seenJsonIds.add(id);
      try {
        const raw = JSON.parse(readFileSync(join(dir, file), "utf-8")) as { createdAt?: unknown };
        const createdAt = typeof raw.createdAt === "number" ? raw.createdAt : 0;
        if (now - createdAt > STAGED_TTL_MS) {
          unlinkStagingFiles(dir, id);
          stagedOriginals.delete(id);
        } else {
          entries.push({ id, createdAt });
        }
      } catch {
        unlinkStagingFiles(dir, id);
      }
    }
    for (const file of allFiles) {
      if (!file.endsWith(".bin")) continue;
      const id = file.slice(0, -".bin".length);
      if (!isValidStagingId(id) || seenJsonIds.has(id)) continue;
      try {
        const st = statSync(join(dir, file));
        if (now - st.mtimeMs > STAGED_TTL_MS) {
          unlinkStagingFiles(dir, id);
        }
      } catch {
        // Ignore stat failures during best-effort staging cleanup.
      }
    }
    if (entries.length > MAX_STAGED_ORIGINALS) {
      entries.sort((a, b) => a.createdAt - b.createdAt);
      for (const extra of entries.slice(0, entries.length - MAX_STAGED_ORIGINALS)) {
        unlinkStagingFiles(dir, extra.id);
        stagedOriginals.delete(extra.id);
      }
    }
  } catch {
    // Staging directory may be unavailable.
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
 * Stages a validated CV buffer on disk under `userData/career/staging/` (and caches in memory)
 * so interrupted imports survive abrupt restarts and can be committed later without re-picking.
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
  const safeFileName = basename(input.fileName.trim()) || `cv.${input.format}`;
  const entry: StagedOriginalEntry = {
    stagingId,
    fileName: safeFileName,
    format: input.format,
    buffer: buf,
    sha256,
    byteSize: buf.byteLength,
    createdAt: now,
  };
  stagedOriginals.set(stagingId, entry);
  const stagingDir = getStagingDir();
  if (stagingDir && isValidStagingId(stagingId)) {
    try {
      const binTmp = join(stagingDir, `${stagingId}.bin.tmp`);
      const binDest = join(stagingDir, `${stagingId}.bin`);
      writeFileDurable(binTmp, buf);
      renameSync(binTmp, binDest);

      const metaTmp = join(stagingDir, `${stagingId}.json.tmp`);
      const metaDest = join(stagingDir, `${stagingId}.json`);
      writeFileDurable(
        metaTmp,
        JSON.stringify({
          stagingId,
          fileName: safeFileName,
          format: input.format,
          sha256,
          byteSize: buf.byteLength,
          createdAt: now,
        }),
      );
      renameSync(metaTmp, metaDest);
    } catch {
      // Fall back to in-memory cache if disk staging is temporarily read-only.
    }
  }
  pruneStagedOriginals(now);
  return { stagingId, sha256, byteSize: buf.byteLength };
}

/** Reads a staged CV document from memory or `userData/career/staging/`, returning `null` if unavailable/expired. */
export function readStagedOriginalDocument(stagingId: string): StagedOriginalEntry | null {
  if (!isValidStagingId(stagingId)) return null;
  const cached = stagedOriginals.get(stagingId);
  if (cached) {
    if (Date.now() - cached.createdAt > STAGED_TTL_MS) {
      discardStagedOriginalDocument(stagingId);
      return null;
    }
    return cached;
  }
  const dir = getStagingDir();
  if (!dir) return null;
  const metaPath = join(dir, `${stagingId}.json`);
  const binPath = join(dir, `${stagingId}.bin`);
  if (!existsSync(metaPath) || !existsSync(binPath)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, "utf-8")) as {
      fileName?: unknown;
      format?: unknown;
      sha256?: unknown;
      byteSize?: unknown;
      createdAt?: unknown;
    };
    const createdAt = typeof meta.createdAt === "number" ? meta.createdAt : 0;
    if (Date.now() - createdAt > STAGED_TTL_MS) {
      discardStagedOriginalDocument(stagingId);
      return null;
    }
    const format: CvDocumentFormat =
      meta.format === "pdf" || meta.format === "docx" || meta.format === "txt"
        ? meta.format
        : "pdf";
    const fileName =
      typeof meta.fileName === "string" && meta.fileName.trim()
        ? basename(meta.fileName.trim())
        : `cv.${format}`;
    const buffer = readFileSync(binPath);
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_CV_FILE_BYTES) {
      return null;
    }
    const sha256 =
      typeof meta.sha256 === "string" && meta.sha256
        ? meta.sha256
        : createHash("sha256").update(buffer).digest("hex");
    const entry: StagedOriginalEntry = {
      stagingId,
      fileName,
      format,
      buffer,
      sha256,
      byteSize: buffer.byteLength,
      createdAt,
    };
    stagedOriginals.set(stagingId, entry);
    return entry;
  } catch {
    return null;
  }
}

export function hasStagedOriginalDocument(stagingId: string): boolean {
  return readStagedOriginalDocument(stagingId) !== null;
}

export function discardStagedOriginalDocument(stagingId: string): void {
  if (!isValidStagingId(stagingId)) return;
  stagedOriginals.delete(stagingId);
  const dir = getStagingDir();
  if (dir) {
    unlinkStagingFiles(dir, stagingId);
  }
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
  const staged = input.stagingId ? readStagedOriginalDocument(input.stagingId) : null;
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
  let shouldWrite = true;
  if (existsSync(destPath)) {
    try {
      const existingHash = createHash("sha256").update(readFileSync(destPath)).digest("hex");
      if (existingHash === sha256) {
        shouldWrite = false;
      }
    } catch {
      // Existing binary could not be read; replace atomically.
    }
  }
  if (shouldWrite) {
    const tmpPath = `${destPath}.tmp.${process.pid}.${Date.now()}`;
    try {
      writeFileDurable(tmpPath, buf, { exclusive: true });
      renameSync(tmpPath, destPath);
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        // Best-effort temp cleanup.
      }
      throw err;
    }
  }

  if (input.stagingId) {
    discardStagedOriginalDocument(input.stagingId);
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
    const stagingDir = getStagingDir();
    if (stagingDir) {
      for (const entry of readdirSync(stagingDir)) {
        try {
          unlinkSync(join(stagingDir, entry));
        } catch {
          // Best-effort cleanup.
        }
      }
    }
  } catch {
    // Staging directory may not exist yet.
  }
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
