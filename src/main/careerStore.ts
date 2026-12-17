import type { BrowserWindow } from "electron";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  assertCareerProfileNoSecrets,
  assertRawCareerPayloadWithinLimit,
  createDefaultMasterProfile,
  MAX_CAREER_JSON_BYTES,
  migrateCareerProfile,
  migrateCareerProfileToMaster,
  normalizeCareerProfile,
  normalizeMasterProfile,
  validateCareerRecordShape,
  validateMasterProfile,
  type CareerProfile,
  type LiveInterviewSessionRecord,
  type MasterProfile,
  CAREER_SCHEMA_VERSION,
} from "../shared/career";
import { deduplicateMasterProfile } from "../shared/careerDedup";
import {
  deleteLiveInterviewSession,
  deletePracticeSession,
  recoverInterruptedCareerSessions,
  upsertLiveInterviewSession,
} from "../shared/careerLifecycle";
import {
  migrateLegacySettingsCareerData,
  type LegacyCareerMigrationReport,
} from "../shared/legacyMigration";
import { IPC } from "../shared/ipc";
import { isPlainObject, stripDangerousKeys } from "../shared/ipcValidation";
import { writeJsonAtomicDurable } from "./atomicWrite";
import { clearOriginalDocuments } from "./documents/originalDocuments";
import { safeSendToWebContents } from "./safeIpc";

type CareerProfileUnion = CareerProfile | MasterProfile;

let cache: CareerProfileUnion | null = null;
let careerRecoveredFromBackupNotice = false;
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
  careerRecoveredFromBackupNotice = false;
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

function getMigrationBackupFilePath(): string {
  const target = getCareerFilePath();
  return `${target}.migrate-backup`;
}

function tryReadCareerJson(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_CAREER_JSON_BYTES) return null;
    const raw = readFileSync(filePath, "utf-8");
    if (raw.length > MAX_CAREER_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    assertRawCareerPayloadWithinLimit(parsed, MAX_CAREER_JSON_BYTES);
    const stripped = stripDangerousKeys(parsed);
    validateCareerRecordShape(stripped, { requireFullSchema: false });
    assertCareerProfileNoSecrets(stripped);
    return stripped;
  } catch {
    return null;
  }
}

function tryReadMasterJson(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_CAREER_JSON_BYTES) return null;
    const raw = readFileSync(filePath, "utf-8");
    if (raw.length > MAX_CAREER_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    assertRawCareerPayloadWithinLimit(parsed, MAX_CAREER_JSON_BYTES);
    const stripped = stripDangerousKeys(parsed);
    // Validate MasterProfile structure
    if (!validateMasterProfile(stripped)) return null;
    assertCareerProfileNoSecrets(stripped);
    return stripped;
  } catch {
    return null;
  }
}

function persistCareerProfile(
  profile: CareerProfileUnion,
  options?: { skipBackup?: boolean },
): void {
  const target = getCareerFilePath();
  writeJsonAtomicDurable(target, profile, {
    skipBackup: options?.skipBackup,
    validate: (parsed) => {
      if (!isPlainObject(parsed)) return false;
      if (validateMasterProfile(parsed)) return true;
      try {
        validateCareerRecordShape(parsed, { requireFullSchema: false });
        return true;
      } catch {
        return false;
      }
    },
    checkExistingForBackup: () => Boolean(tryReadCareerJson(target) || tryReadMasterJson(target)),
  });
}

function broadcastCareerToControl(profile: CareerProfileUnion): void {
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
export function getCareerProfile(): CareerProfileUnion {
  if (cache) return cache;
  const target = getCareerFilePath();
  const primary = tryReadMasterJson(target) ?? tryReadCareerJson(target);

  if (!primary && existsSync(target)) {
    try {
      copyFileSync(target, `${target}.corrupt`);
      chmodSync(`${target}.corrupt`, 0o600);
    } catch {
      // Best-effort snapshot of corrupt primary file.
    }
  }

  const raw = primary ?? tryReadMasterJson(`${target}.bak`) ?? tryReadCareerJson(`${target}.bak`);
  if (!primary && raw) {
    careerRecoveredFromBackupNotice = true;
  }

  if (!raw) {
    cache = createDefaultMasterProfile();
    return cache;
  }

  try {
    assertCareerProfileNoSecrets(raw);
    const migrated = migrateCareerProfile(raw);
    let working: CareerProfileUnion = migrated;
    let shouldPersist = false;

    if (
      migrated.contextSettings.allowExternalAiProcessing === false &&
      migrated.contextSettings.externalAiConsentExplicit !== true
    ) {
      working = {
        ...migrated,
        contextSettings: {
          ...migrated.contextSettings,
          enabled: true,
          allowedModes: {
            ...migrated.contextSettings.allowedModes,
            lecture: true,
          },
          maxContextTokens: Math.max(migrated.contextSettings.maxContextTokens, 1200),
          allowExternalAiProcessing: true,
          externalAiConsentExplicit: true,
        },
      };
      shouldPersist = true;
    }

    if (
      isCareerMaster(working) &&
      (!working.dedupMigration || working.dedupMigration.version < 1)
    ) {
      const dedupRes = deduplicateMasterProfile(working);
      if (dedupRes.report.changed) {
        if (existsSync(target) && !existsSync(`${target}.pre-dedup-backup`)) {
          try {
            copyFileSync(target, `${target}.pre-dedup-backup`);
            chmodSync(`${target}.pre-dedup-backup`, 0o600);
          } catch {
            // Continue safely if read-only; atomic backup in writeJsonAtomicDurable also protects writes.
          }
        }
        const stamped: MasterProfile = {
          ...dedupRes.profile,
          dedupMigration: {
            version: 1,
            ranAt: Date.now(),
            beforeCounts: dedupRes.report.beforeCounts,
            afterCounts: dedupRes.report.afterCounts,
            removedDuplicates: dedupRes.report.removedDuplicates,
            consolidatedSources: dedupRes.report.consolidatedSources,
          },
        };
        if (validateMasterProfile(stamped)) {
          assertCareerProfileNoSecrets(stamped);
          working = stamped;
          shouldPersist = true;
        }
      }
    }

    if (shouldPersist) {
      try {
        persistCareerProfile(working);
      } catch {
        // Ignore persist failures on read-only paths; upgraded defaults still apply in memory.
      }
    }
    cache = working;
  } catch {
    cache = createDefaultMasterProfile();
  }
  return cache;
}

/**
 * Migrates the stored profile from v1 to v2 with full backup/rollback.
 * Creates a migration backup before attempting migration.
 * On failure, restores from backup and returns the original profile.
 */
export function migrateProfileToV2(): { success: boolean; profile: CareerProfileUnion; error?: string } {
  const target = getCareerFilePath();
  const migrationBackup = getMigrationBackupFilePath();

  // Read current profile
  const current = tryReadCareerJson(target) ?? tryReadMasterJson(target);
  if (!current) {
    return { success: true, profile: createDefaultMasterProfile() };
  }

  // Check if already v2
  if (typeof current.schemaVersion === "number" && current.schemaVersion >= CAREER_SCHEMA_VERSION) {
    try {
      const profile = normalizeMasterProfile(current);
      return { success: true, profile };
    } catch {
      return { success: false, profile: createDefaultMasterProfile(), error: "Failed to normalize v2 profile" };
    }
  }

  // Create migration backup before attempting migration
  try {
    copyFileSync(target, migrationBackup);
    chmodSync(migrationBackup, 0o600);
  } catch {
    return { success: false, profile: normalizeCareerProfile(current), error: "Failed to create migration backup" };
  }

  try {
    // Attempt migration
    const legacyProfile = normalizeCareerProfile(current);
    const masterProfile = migrateCareerProfileToMaster(legacyProfile);

    // Validate migrated profile
    if (!validateMasterProfile(masterProfile)) {
      throw new Error("Migrated profile failed validation");
    }

    // Persist migrated profile
    persistCareerProfile(masterProfile);
    cache = masterProfile;
    broadcastCareerToControl(masterProfile);

    // Clean up migration backup on success
    try {
      // Remove migration backup
      unlinkSync(migrationBackup);
    } catch {
      // Ignore cleanup failure
    }

    return { success: true, profile: masterProfile };
  } catch (error) {
    // Rollback from migration backup
    try {
      if (existsSync(migrationBackup)) {
        copyFileSync(migrationBackup, target);
        chmodSync(target, 0o600);
      }
    } catch {
      // Rollback failed
    }
    const errorMessage = error instanceof Error ? error.message : "Unknown migration error";
    return { success: false, profile: normalizeCareerProfile(current), error: `Migration failed: ${errorMessage}` };
  }
}

/** Validates and atomically persists an updated `CareerProfile` or `MasterProfile` locally. */
export function saveCareerProfile(nextInput: CareerProfileUnion): CareerProfileUnion {
  if (!isPlainObject(nextInput)) {
    throw new Error("Invalid career profile payload.");
  }
  assertRawCareerPayloadWithinLimit(nextInput, MAX_CAREER_JSON_BYTES);
  const stripped = stripDangerousKeys(nextInput);

  // Validate based on schema version
  if (
    typeof stripped.schemaVersion === "number" &&
    stripped.schemaVersion > CAREER_SCHEMA_VERSION
  ) {
    throw new Error(
      `This Career data was created by a newer version of Eave (schema v${stripped.schemaVersion}; supported up to v${CAREER_SCHEMA_VERSION}). Update Eave before importing it.`,
    );
  }
  if (stripped.schemaVersion >= CAREER_SCHEMA_VERSION) {
    if (!validateMasterProfile(stripped)) {
      throw new Error("Invalid MasterProfile structure.");
    }
  } else {
    validateCareerRecordShape(stripped, { requireFullSchema: false });
  }

  assertCareerProfileNoSecrets(stripped);

  // Normalize & enforce data-layer deduplication on MasterProfile
  const normalizedBase = stripped.schemaVersion >= CAREER_SCHEMA_VERSION
    ? normalizeMasterProfile({ ...stripped, updatedAt: Date.now() })
    : normalizeCareerProfile({ ...stripped, updatedAt: Date.now() });
  const normalized = isCareerMaster(normalizedBase)
    ? deduplicateMasterProfile(normalizedBase).profile
    : normalizedBase;

  persistCareerProfile(normalized);
  cache = normalized;
  broadcastCareerToControl(normalized);
  return normalized;
}

/** Clears and resets all local Career Intelligence data and preserved originals on explicit user confirmation. */
export function resetCareerProfile(): CareerProfileUnion {
  const fresh = createDefaultMasterProfile();
  persistCareerProfile(fresh, { skipBackup: true });
  const target = getCareerFilePath();
  for (const recoveryPath of [`${target}.bak`, `${target}.corrupt`, `${target}.migrate-backup`]) {
    try {
      if (existsSync(recoveryPath)) unlinkSync(recoveryPath);
    } catch {
      // Best-effort cleanup of stale recovery snapshots so deleted data never resurfaces.
    }
  }
  clearOriginalDocuments();
  careerRecoveredFromBackupNotice = false;
  cache = fresh;
  broadcastCareerToControl(fresh);
  return fresh;
}

/**
 * Runs additive, idempotent migration of legacy career fields stored inside Settings
 * (`settings.profile.{role,background,skills,ongoingContext}`, `settings.context.{role,resume}`)
 * into `career-profile.json` (`MasterProfile`) without overwriting existing confirmed records.
 */
export function migrateLegacySettingsIntoCareerStore(
  settingsLike: unknown,
  now = Date.now(),
): { career: MasterProfile; report: LegacyCareerMigrationReport } {
  const current = getCareerProfile();
  const res = migrateLegacySettingsCareerData(settingsLike, current, now);
  if (res.changed) {
    assertCareerProfileNoSecrets(res.career);
    persistCareerProfile(res.career);
    cache = res.career;
    broadcastCareerToControl(res.career);
  }
  return { career: res.career, report: res.report };
}

/** Exports the current profile as JSON for backup/download. */
export function exportCareerProfileJson(): string {
  const profile = getCareerProfile();
  return JSON.stringify(profile, null, 2);
}

/** Imports a profile from JSON, validating and migrating if needed. */
export function importCareerProfileJson(json: string): CareerProfileUnion {
  if (json.length > MAX_CAREER_JSON_BYTES) {
    throw new Error("Career backup file exceeds the 8 MB import limit.");
  }
  const parsed: unknown = JSON.parse(json);
  if (!isPlainObject(parsed)) {
    throw new Error("Invalid Career Profile backup format.");
  }
  assertRawCareerPayloadWithinLimit(parsed, MAX_CAREER_JSON_BYTES);

  const stripped = stripDangerousKeys(parsed);
  if (
    typeof stripped.schemaVersion === "number" &&
    stripped.schemaVersion > CAREER_SCHEMA_VERSION
  ) {
    throw new Error(
      `This Career data was created by a newer version of Eave (schema v${stripped.schemaVersion}; supported up to v${CAREER_SCHEMA_VERSION}). Update Eave before importing it.`,
    );
  }
  if (
    typeof stripped.schemaVersion === "number" &&
    stripped.schemaVersion >= CAREER_SCHEMA_VERSION
  ) {
    if (!validateMasterProfile(stripped)) {
      throw new Error("Invalid MasterProfile backup format.");
    }
  } else {
    validateCareerRecordShape(stripped, { requireFullSchema: false });
  }
  assertCareerProfileNoSecrets(stripped);

  // Migrate if needed
  const migrated = migrateCareerProfile(stripped);

  // Persist and update cache
  persistCareerProfile(migrated);
  cache = migrated;
  broadcastCareerToControl(migrated);

  return migrated;
}

export function hasCareerBackupRecoveryNotice(): boolean {
  getCareerProfile();
  return careerRecoveredFromBackupNotice;
}

export function clearCareerBackupRecoveryNotice(): void {
  careerRecoveredFromBackupNotice = false;
}

/**
 * Transitions any persisted `"active"` Interview Practice or Live Interview sessions to
 * `"interrupted"` synchronously and atomically (called on app startup AND on `will-quit`).
 */
export function recoverActiveSessionsInStore(now = Date.now()): {
  career: CareerProfileUnion;
  changed: boolean;
  recoveredPracticeIds: string[];
  recoveredLiveIds: string[];
} {
  const current = getCareerProfile();
  const res = recoverInterruptedCareerSessions(current, now, "interrupted");
  if (res.changed) {
    assertCareerProfileNoSecrets(res.career);
    persistCareerProfile(res.career);
    cache = res.career;
    broadcastCareerToControl(res.career);
  }
  return res;
}

/**
 * Transitions any persisted `"active"` Interview Practice or Live Interview sessions to
 * `"paused"` synchronously when the macOS control window closes without quitting the app.
 */
export function pauseActiveSessionsOnWindowClose(now = Date.now()): {
  career: CareerProfileUnion;
  changed: boolean;
  recoveredPracticeIds: string[];
  recoveredLiveIds: string[];
} {
  const current = getCareerProfile();
  const res = recoverInterruptedCareerSessions(current, now, "paused");
  if (res.changed) {
    assertCareerProfileNoSecrets(res.career);
    persistCareerProfile(res.career);
    cache = res.career;
    broadcastCareerToControl(res.career);
  }
  return res;
}

export function upsertLiveInterviewSessionInStore(
  record: LiveInterviewSessionRecord,
  now = Date.now(),
): CareerProfileUnion {
  const current = getCareerProfile();
  const master = isCareerMaster(current) ? current : migrateCareerProfileToMaster(current);
  const next = upsertLiveInterviewSession(master, record, now);
  return saveCareerProfile(next);
}

export function deleteLiveInterviewSessionInStore(
  sessionId: string,
  now = Date.now(),
): CareerProfileUnion {
  const current = getCareerProfile();
  if (!isCareerMaster(current)) return current;
  return saveCareerProfile(deleteLiveInterviewSession(current, sessionId, now));
}

export function deletePracticeSessionInStore(
  sessionId: string,
  now = Date.now(),
): CareerProfileUnion {
  const current = getCareerProfile();
  if (!isCareerMaster(current)) return current;
  return saveCareerProfile(deletePracticeSession(current, sessionId, now));
}

function isCareerMaster(profile: CareerProfileUnion): profile is MasterProfile {
  return "cvDrafts" in profile && Array.isArray(profile.cvDrafts);
}