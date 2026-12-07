import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { isPlainObject } from "../shared/ipcValidation";

export interface AtomicWriteOptions {
  /** Skip updating the `.bak` backup file before replacing the target. */
  skipBackup?: boolean;
  /** Optional schema/domain validator applied on the written temp file before swap (and default backup check). */
  validate?: (parsed: unknown) => boolean;
  /** Optional custom validator run on the parsed existing primary before copying to `.bak`. */
  checkExistingForBackup?: (raw: unknown) => boolean;
}

let tempSequence = 0;

/** Restricts persisted JSON/backup files to owner read/write where supported by the OS. */
export function enforceOwnerOnlyMode(filePath: string): void {
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Non-POSIX filesystems ignore POSIX mode bits.
  }
}

/** Ignores benign `fsyncSync` unsupported errors on virtual/read-only filesystems. */
function safeFsyncFd(fd: number, allowDirectoryErrors = false): void {
  try {
    fsyncSync(fd);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOSYS" || code === "EINVAL" || code === "EROFS") {
      return;
    }
    if (allowDirectoryErrors && (code === "EISDIR" || code === "EBADF" || code === "EACCES")) {
      return;
    }
    throw err;
  }
}

function shouldRefreshBackup(targetFile: string, opts?: AtomicWriteOptions): boolean {
  try {
    const rawText = readFileSync(targetFile, "utf-8");
    const parsed: unknown = JSON.parse(rawText);
    if (opts?.checkExistingForBackup) {
      return opts.checkExistingForBackup(parsed);
    }
    if (opts?.validate) {
      return opts.validate(parsed);
    }
    return isPlainObject(parsed);
  } catch {
    return false;
  }
}

/**
 * Atomically writes JSON to disk with backup protection, temp-file `fsync`, read-back
 * parse/validation prior to rename, `0o600` permissions, and best-effort directory `fsync`.
 */
export function writeJsonAtomicDurable(
  targetFile: string,
  payload: unknown,
  opts?: AtomicWriteOptions,
): void {
  const dir = dirname(targetFile);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  if (!opts?.skipBackup && existsSync(targetFile) && shouldRefreshBackup(targetFile, opts)) {
    try {
      copyFileSync(targetFile, `${targetFile}.bak`);
      enforceOwnerOnlyMode(`${targetFile}.bak`);
    } catch {
      // Best-effort backup prior to atomic swap.
    }
  }

  tempSequence = (tempSequence + 1) % 1_000_000;
  const tmp = `${targetFile}.tmp.${process.pid}.${Date.now()}.${tempSequence}`;
  const payloadText = JSON.stringify(payload, null, 2);

  try {
    const fd = openSync(tmp, "w", 0o600);
    try {
      writeFileSync(fd, payloadText, { encoding: "utf-8" });
      safeFsyncFd(fd);
    } finally {
      closeSync(fd);
    }

    const writtenText = readFileSync(tmp, "utf-8");
    const verifiedParsed: unknown = JSON.parse(writtenText);
    if (opts?.validate && !opts.validate(verifiedParsed)) {
      throw new Error(`Atomic write read-back validation failed for ${targetFile}`);
    }

    enforceOwnerOnlyMode(tmp);
    renameSync(tmp, targetFile);
    enforceOwnerOnlyMode(targetFile);

    try {
      const dirFd = openSync(dir, "r");
      try {
        safeFsyncFd(dirFd, true);
      } finally {
        closeSync(dirFd);
      }
    } catch {
      // Directory fsync is best-effort across Linux/macOS/Windows filesystems.
    }
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Ignore cleanup failures.
    }
    throw err;
  }
}
