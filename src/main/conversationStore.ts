import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertCareerProfileNoSecrets } from "../shared/career";
import {
  isPlainObject,
  validatePersistedConversationPayload,
} from "../shared/ipcValidation";
import type { PersistedConversationSnapshot } from "../shared/types";
import { enforceOwnerOnlyMode, writeJsonAtomicDurable } from "./atomicWrite";

export const MAX_CONVERSATION_JSON_BYTES = 2 * 1024 * 1024;

let resolveUserDataDir: (() => string) | null = null;
let overridePathForTests: string | null = null;

export function registerConversationUserDataDirResolver(fn: () => string): void {
  resolveUserDataDir = fn;
}

/** Overrides persisted ordinary-conversation storage location for isolated tests. */
export function setConversationStorePathForTests(filePath: string | null): void {
  overridePathForTests = filePath;
}

export function getConversationStorePath(): string {
  if (overridePathForTests) {
    const dir = dirname(overridePathForTests);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    return overridePathForTests;
  }
  const baseDir = resolveUserDataDir?.();
  if (!baseDir) {
    throw new Error("Conversation store userData directory resolver not registered.");
  }
  if (!existsSync(baseDir)) mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  return join(baseDir, "conversation-history.json");
}

function tryReadConversationJson(filePath: string): PersistedConversationSnapshot | null {
  if (!existsSync(filePath)) return null;
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_CONVERSATION_JSON_BYTES) return null;
    const rawText = readFileSync(filePath, "utf-8");
    if (rawText.length > MAX_CONVERSATION_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(rawText);
    if (!isPlainObject(parsed)) return null;
    const sanitized = validatePersistedConversationPayload(parsed);
    assertCareerProfileNoSecrets(sanitized);
    return sanitized;
  } catch {
    return null;
  }
}

/**
 * Loads the persisted local general conversation snapshot (never used for Live Interview
 * or Interview Practice), falling back to `.bak` if primary is damaged.
 */
export function loadPersistedConversation(): PersistedConversationSnapshot | null {
  const target = getConversationStorePath();
  const primary = tryReadConversationJson(target);
  if (primary) return primary;

  if (existsSync(target)) {
    try {
      copyFileSync(target, `${target}.corrupt`);
      enforceOwnerOnlyMode(`${target}.corrupt`);
    } catch {
      // Best-effort snapshot of corrupt primary file.
    }
  }

  return tryReadConversationJson(`${target}.bak`);
}

/**
 * Atomically persists bounded ordinary conversation history to local disk,
 * scrubbing secrets and never saving `"interview"` persona transcripts.
 */
export function savePersistedConversation(raw: unknown): PersistedConversationSnapshot {
  const sanitized = validatePersistedConversationPayload(raw);
  assertCareerProfileNoSecrets(sanitized);
  const target = getConversationStorePath();
  writeJsonAtomicDurable(target, sanitized, {
    skipBackup: false,
    validate: (parsed) => {
      try {
        validatePersistedConversationPayload(parsed);
        return true;
      } catch {
        return false;
      }
    },
    checkExistingForBackup: () => tryReadConversationJson(target) !== null,
  });
  return sanitized;
}

/** Deletes persisted ordinary conversation history along with `.bak` and `.corrupt` copies. */
export function clearPersistedConversation(): void {
  const target = getConversationStorePath();
  for (const path of [target, `${target}.bak`, `${target}.corrupt`]) {
    try {
      rmSync(path, { force: true });
    } catch {
      // Best-effort cleanup of local conversation snapshot.
    }
  }
}
