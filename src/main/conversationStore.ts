import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertCareerProfileNoSecrets } from "../shared/career";
import {
  CONVERSATION_MAX_THREADS,
  isPlainObject,
  validateConversationThreadPayload,
  validatePersistedConversationPayload,
  validatePersistedConversationStore,
} from "../shared/ipcValidation";
import {
  deriveConversationTitle,
  migrateV1SnapshotToThread,
  summarizeConversationThread,
  type ConversationThread,
  type ConversationThreadSummary,
  type PersistedConversationSnapshot,
  type PersistedConversationStore,
} from "../shared/types";
import { enforceOwnerOnlyMode, writeJsonAtomicDurable } from "./atomicWrite";

export const MAX_CONVERSATION_JSON_BYTES = 8 * 1024 * 1024;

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

function tryReadConversationStoreJson(filePath: string): PersistedConversationStore | null {
  if (!existsSync(filePath)) return null;
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_CONVERSATION_JSON_BYTES) return null;
    const rawText = readFileSync(filePath, "utf-8");
    if (rawText.length > MAX_CONVERSATION_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(rawText);
    if (!isPlainObject(parsed)) return null;
    const sanitized = validatePersistedConversationStore(parsed);
    assertCareerProfileNoSecrets(sanitized);
    return sanitized;
  } catch {
    return null;
  }
}

function sortThreadsForDisplay(threads: readonly ConversationThread[]): ConversationThread[] {
  return [...threads].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

function writeConversationStoreAtomic(store: PersistedConversationStore): PersistedConversationStore {
  const validated = validatePersistedConversationStore(store);
  assertCareerProfileNoSecrets(validated);
  const target = getConversationStorePath();
  writeJsonAtomicDurable(target, validated, {
    skipBackup: false,
    validate: (parsed) => {
      try {
        validatePersistedConversationStore(parsed);
        return true;
      } catch {
        return false;
      }
    },
    checkExistingForBackup: () => tryReadConversationStoreJson(target) !== null,
  });
  return validated;
}

/**
 * Loads the persisted v2 multi-thread conversation store (automatically migrating legacy
 * v1 snapshots without discarding messages), falling back to `.bak` if primary is damaged.
 */
export function loadConversationStore(): PersistedConversationStore {
  const target = getConversationStorePath();
  const primary = tryReadConversationStoreJson(target);
  if (primary) return primary;

  if (existsSync(target)) {
    try {
      copyFileSync(target, `${target}.corrupt`);
      enforceOwnerOnlyMode(`${target}.corrupt`);
    } catch {
      // Best-effort snapshot of corrupt primary file.
    }
  }

  return (
    tryReadConversationStoreJson(`${target}.bak`) ?? {
      version: 2,
      activeThreadId: null,
      threads: [],
    }
  );
}

export function listConversationThreads(): {
  activeThreadId: string | null;
  threads: ConversationThreadSummary[];
} {
  const store = loadConversationStore();
  return {
    activeThreadId: store.activeThreadId,
    threads: sortThreadsForDisplay(store.threads).map(summarizeConversationThread),
  };
}

export function getConversationThread(threadId: string): ConversationThread | null {
  const store = loadConversationStore();
  return store.threads.find((t) => t.id === threadId) ?? null;
}

export function saveConversationThread(
  raw: unknown,
  opts: { setActive?: boolean } = {},
): ConversationThread {
  const incoming = validateConversationThreadPayload(raw);
  assertCareerProfileNoSecrets(incoming);
  const store = loadConversationStore();
  const existingIdx = store.threads.findIndex((t) => t.id === incoming.id);
  const existing = existingIdx >= 0 ? store.threads[existingIdx] : null;

  // Preserve custom user title unless explicitly changed; preserve pinned if caller omitted change
  const finalThread: ConversationThread = existing
    ? {
        ...incoming,
        createdAt: existing.createdAt,
        title: existing.titleAutoGenerated
          ? incoming.title
          : incoming.titleAutoGenerated
            ? existing.title
            : incoming.title,
        titleAutoGenerated: existing.titleAutoGenerated && incoming.titleAutoGenerated,
      }
    : incoming;

  const remaining = store.threads.filter((t) => t.id !== finalThread.id);
  const updatedThreads = sortThreadsForDisplay([finalThread, ...remaining]).slice(
    0,
    CONVERSATION_MAX_THREADS,
  );
  const nextActiveId = opts.setActive === false ? store.activeThreadId : finalThread.id;

  writeConversationStoreAtomic({
    version: 2,
    activeThreadId: nextActiveId,
    threads: updatedThreads,
  });
  return finalThread;
}

export function renameConversationThread(
  threadId: string,
  title: string,
): ConversationThread | null {
  const cleanTitle = title.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!cleanTitle) return null;
  const store = loadConversationStore();
  const target = store.threads.find((t) => t.id === threadId);
  if (!target) return null;
  const updated: ConversationThread = {
    ...target,
    title: cleanTitle,
    titleAutoGenerated: false,
    updatedAt: Date.now(),
  };
  writeConversationStoreAtomic({
    ...store,
    threads: store.threads.map((t) => (t.id === threadId ? updated : t)),
  });
  return updated;
}

export function setConversationThreadPinned(
  threadId: string,
  pinned: boolean,
): ConversationThread | null {
  const store = loadConversationStore();
  const target = store.threads.find((t) => t.id === threadId);
  if (!target) return null;
  const updated: ConversationThread = {
    ...target,
    pinned,
  };
  writeConversationStoreAtomic({
    ...store,
    threads: sortThreadsForDisplay(store.threads.map((t) => (t.id === threadId ? updated : t))),
  });
  return updated;
}

export function deleteConversationThread(threadId: string): {
  activeThreadId: string | null;
  threads: ConversationThreadSummary[];
} {
  const store = loadConversationStore();
  const remaining = store.threads.filter((t) => t.id !== threadId);
  const sorted = sortThreadsForDisplay(remaining);
  const nextActiveId =
    store.activeThreadId === threadId ? sorted[0]?.id ?? null : store.activeThreadId;
  writeConversationStoreAtomic({
    version: 2,
    activeThreadId: nextActiveId,
    threads: sorted,
  });
  return {
    activeThreadId: nextActiveId,
    threads: sorted.map(summarizeConversationThread),
  };
}

export function setActiveConversationThread(threadId: string | null): {
  activeThreadId: string | null;
} {
  const store = loadConversationStore();
  const nextActive =
    threadId && store.threads.some((t) => t.id === threadId) ? threadId : null;
  if (nextActive !== store.activeThreadId) {
    writeConversationStoreAtomic({
      ...store,
      activeThreadId: nextActive,
    });
  }
  return { activeThreadId: nextActive };
}

/**
 * Backward-compatible single-snapshot reader returning the active thread in v1 shape.
 */
export function loadPersistedConversation(): PersistedConversationSnapshot | null {
  const store = loadConversationStore();
  if (store.threads.length === 0) return null;
  const active =
    (store.activeThreadId
      ? store.threads.find((t) => t.id === store.activeThreadId)
      : null) ?? store.threads[0];
  if (!active) return null;
  return {
    version: 1,
    updatedAt: active.updatedAt,
    persona: active.persona,
    transcript: active.transcript,
    previousAnswers: active.previousAnswers,
    lastQuestion: active.lastQuestion,
    answer: active.answer,
  };
}

/**
 * Backward-compatible v1 snapshot writer (updates active thread or `"legacy-thread-1"`).
 */
export function savePersistedConversation(raw: unknown): PersistedConversationSnapshot {
  const sanitized = validatePersistedConversationPayload(raw);
  assertCareerProfileNoSecrets(sanitized);
  const store = loadConversationStore();
  const targetId = store.activeThreadId || store.threads[0]?.id || "legacy-thread-1";
  const existing = store.threads.find((t) => t.id === targetId);
  const migrated = migrateV1SnapshotToThread(sanitized);
  const threadToSave: ConversationThread = {
    ...migrated,
    id: targetId,
    pinned: existing?.pinned ?? false,
    createdAt: existing?.createdAt ?? migrated.createdAt,
    title:
      existing && !existing.titleAutoGenerated
        ? existing.title
        : deriveConversationTitle(
            migrated.messages.find((m) => m.role === "user")?.text || sanitized.lastQuestion || "",
          ),
    titleAutoGenerated: existing ? existing.titleAutoGenerated : true,
  };
  saveConversationThread(threadToSave, { setActive: true });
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
