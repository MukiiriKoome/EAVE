import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { isPlainObject, stripDangerousKeys } from "../shared/ipcValidation";
import { enforceOwnerOnlyMode, writeJsonAtomicDurable } from "./atomicWrite";

export { enforceOwnerOnlyMode };

/** Upper bound on persisted `settings.json` payload size to prevent DoS / heap exhaustion on load. */
export const MAX_SETTINGS_JSON_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Safely reads, size-checks, parses, and sanitizes a persisted settings JSON file.
 * Returns `null` if missing, non-file, oversized, malformed, non-plain-object, or unreadable.
 */
export function readValidatedSettingsJson(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_SETTINGS_JSON_BYTES) return null;
    const raw = readFileSync(filePath, "utf-8");
    if (raw.length > MAX_SETTINGS_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    return stripDangerousKeys(parsed);
  } catch {
    return null;
  }
}

/**
 * Atomically persists settings with `0o600` permissions, refreshing `.bak` ONLY when
 * the existing primary parses as a valid plain object so corruption never clobbers `.bak`.
 */
export function writeSettingsAtomic(targetFile: string, payload: unknown): void {
  writeJsonAtomicDurable(targetFile, payload, {
    validate: (parsed) => isPlainObject(parsed),
    checkExistingForBackup: () => readValidatedSettingsJson(targetFile) !== null,
  });
}

/**
 * Migrates valid legacy settings (e.g. `keet` -> `eave`) using strict size/JSON validation,
 * prototype stripping, and restrictive `0o600` atomic creation.
 */
export function migrateLegacySettingsIfNeeded(
  targetFile: string,
  legacyFiles: readonly string[],
): boolean {
  if (existsSync(targetFile)) return false;
  for (const legacyFile of legacyFiles) {
    if (!legacyFile || legacyFile === targetFile) continue;
    const validated = readValidatedSettingsJson(legacyFile);
    if (!validated) continue;
    try {
      writeSettingsAtomic(targetFile, validated);
      return true;
    } catch {
      // Fall through if atomic migration write fails.
    }
  }
  return false;
}

export interface LoadedSettingsResult {
  raw: Record<string, unknown> | null;
  migratedLegacy: boolean;
  recoveredFromBackup: boolean;
  hadCorruptPrimary: boolean;
}

/**
 * Loads settings cleanly with legacy migration, corrupt snapshot (`0o600`), and `.bak` recovery.
 */
export function loadPersistedSettingsWithRecovery(
  targetFile: string,
  legacyFiles: readonly string[],
): LoadedSettingsResult {
  const migratedLegacy = migrateLegacySettingsIfNeeded(targetFile, legacyFiles);
  const primary = readValidatedSettingsJson(targetFile);
  if (primary) {
    return {
      raw: primary,
      migratedLegacy,
      recoveredFromBackup: false,
      hadCorruptPrimary: false,
    };
  }

  let hadCorruptPrimary = false;
  if (existsSync(targetFile)) {
    hadCorruptPrimary = true;
    try {
      copyFileSync(targetFile, `${targetFile}.corrupt`);
      enforceOwnerOnlyMode(`${targetFile}.corrupt`);
    } catch {
      // Best-effort snapshot of unreadable/corrupt file.
    }
    console.warn("[settings] Primary settings.json was unreadable or invalid; attempting backup recovery.");
    const backup = readValidatedSettingsJson(`${targetFile}.bak`);
    return {
      raw: backup,
      migratedLegacy,
      recoveredFromBackup: Boolean(backup),
      hadCorruptPrimary,
    };
  }

  // Primary missing cleanly (e.g. partial deletion) — still check `.bak` safely.
  const backup = readValidatedSettingsJson(`${targetFile}.bak`);
  return {
    raw: backup,
    migratedLegacy,
    recoveredFromBackup: Boolean(backup),
    hadCorruptPrimary,
  };
}
