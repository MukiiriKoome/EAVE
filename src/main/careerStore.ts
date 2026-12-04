import type { BrowserWindow } from "electron";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  assertCareerProfileNoSecrets,
  createEmptyCareerProfile,
  MAX_CAREER_JSON_BYTES,
  migrateCareerProfile,
  normalizeCareerProfile,
  type CareerProfile,
} from "../shared/career";
import { IPC } from "../shared/ipc";
import { isPlainObject, stripDangerousKeys } from "../shared/ipcValidation";
import { safeSendToWebContents } from "./safeIpc";

let cache: CareerProfile | null = null;
let overridePathForTests: string | null = null;
let resolveControlWindow: (() => BrowserWindow | null) | null = null;
let resolveUserDataDir: (() => string) | null = null;

/** Registers a lookup so career store updates notify ONLY the Control window (never Overlay). */
export function registerCareerControlWindowResolver(fn: () => BrowserWindow | null): void {
  resolveControlWindow = fn;
}

/** Registers the Electron userData directory resolver during main-process bootstrap. */
export function registerCareerUserDataDirResolver(fn: () => string): void {
  resolveUserDataDir = fn;
}

/** Overrides career-profile storage location for isolated Node/Electron tests. */
export function setCareerStorePathForTests(filePath: string | null): void {
  overridePathForTests = filePath;
  cache = null;
}

function getCareerFilePath(): string {
  if (overridePathForTests) {
    const dir = dirname(overridePathForTests);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    return overridePathForTests;
  }
  const dir = resolveUserDataDir?.();
  if (!dir) {
    throw new Error("Career store path is not initialized.");
  }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, "career-profile.json");
}

function tryReadCareerJson(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf-8");
    if (raw.length > MAX_CAREER_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    return stripDangerousKeys(parsed);
  } catch {
    return null;
  }
}

function persistCareerProfile(profile: CareerProfile): void {
  const target = getCareerFilePath();
  if (existsSync(target)) {
    // Only refresh `.bak` if primary parses as a valid plain object so a corrupt primary never clobbers the last good backup.
    if (tryReadCareerJson(target)) {
      try {
        copyFileSync(target, `${target}.bak`);
        chmodSync(`${target}.bak`, 0o600);
      } catch {
        // Best-effort backup prior to atomic swap.
      }
    }
  }
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(profile, null, 2), { encoding: "utf-8", mode: 0o600 });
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

function broadcastCareerToControl(profile: CareerProfile): void {
  try {
    const control = resolveControlWindow?.();
    if (control && !control.isDestroyed()) {
      safeSendToWebContents(control.webContents, IPC.careerChanged, profile);
    }
  } catch {
    // Ignore broadcast when running outside Electron main window lifecycle (e.g., tests).
  }
}

/** Loads the local Career Source of Truth (`career-profile.json`), recovering from `.bak` if corrupt. */
export function getCareerProfile(): CareerProfile {
  if (cache) return cache;
  const target = getCareerFilePath();
  const primary = tryReadCareerJson(target);
  if (!primary && existsSync(target)) {
    try {
      copyFileSync(target, `${target}.corrupt`);
      chmodSync(`${target}.corrupt`, 0o600);
    } catch {
      // Best-effort snapshot of corrupt primary file.
    }
  }
  const raw = primary ?? tryReadCareerJson(`${target}.bak`);

  if (!raw) {
    cache = createEmptyCareerProfile();
    return cache;
  }

  try {
    assertCareerProfileNoSecrets(raw);
    cache = migrateCareerProfile(raw);
  } catch {
    cache = createEmptyCareerProfile();
  }
  return cache;
}

/** Validates and atomically persists an updated `CareerProfile` locally. */
export function saveCareerProfile(nextInput: CareerProfile): CareerProfile {
  const stripped = stripDangerousKeys(nextInput);
  assertCareerProfileNoSecrets(stripped);
  const normalized = normalizeCareerProfile({
    ...stripped,
    updatedAt: Date.now(),
  });
  persistCareerProfile(normalized);
  cache = normalized;
  broadcastCareerToControl(normalized);
  return normalized;
}

/** Clears and resets all local Career Intelligence data on explicit user confirmation. */
export function resetCareerProfile(): CareerProfile {
  const fresh = createEmptyCareerProfile();
  persistCareerProfile(fresh);
  cache = fresh;
  broadcastCareerToControl(fresh);
  return fresh;
}
