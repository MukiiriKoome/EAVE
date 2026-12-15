import { app, BrowserWindow, safeStorage } from "electron";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  LLM_DEFAULT_MODELS,
  STT_DEFAULT_MODELS,
  type ApiKeyProvider,
  type ApiKeyStatus,
  type RendererSettings,
  type Settings,
  type SettingsPatch,
} from "@shared/types";
import { IPC } from "@shared/ipc";
import { safeDeepMerge } from "@shared/ipcValidation";
import { migratePrivacySettings, PRIVACY_SCHEMA_VERSION } from "@shared/privacyStatus";
import { DEFAULT_WORKSPACE_SETTINGS, migrateWorkspaceSettings } from "@shared/workspace";
import { NVIDIA_NIM_DEFAULT_BASE_URL } from "@shared/providers";
import { DEFAULT_TTS_SETTINGS } from "@shared/tts";
import {
  createEmptyProfile,
  migrateProfileSettings,
  normalizeUserProfile,
  PROFILE_SCHEMA_VERSION,
  stripProfileForOverlay,
} from "@shared/profile";
import { getPlatformInfo } from "./platform";
import { safeSendToWebContents } from "./safeIpc";
import { loadPersistedSettingsWithRecovery, writeSettingsAtomic } from "./settingsPersistence";

const API_KEY_PROVIDERS: ApiKeyProvider[] = [
  "anthropic",
  "openai",
  "gemini",
  "groq",
  "fireworks",
  "nvidia",
  "deepgram",
  "openai-compatible",
];

/** Legacy placeholder model IDs shipped in v0.1.0 that do not exist on Anthropic's API. */
const LEGACY_MODEL_MIGRATIONS: Record<string, string> = {
  "claude-sonnet-5": LLM_DEFAULT_MODELS.anthropic,
  "claude-opus-5": "claude-opus-4-5-20251101",
};

export const DEFAULT_SETTINGS: Settings = {
  stt: {
    provider: "local-whisper",
    model: STT_DEFAULT_MODELS["local-whisper"],
    language: "auto",
  },
  llm: {
    provider: "anthropic",
    model: LLM_DEFAULT_MODELS.anthropic,
  },
  apiKeys: {},
  endpoints: {
    ollamaBaseUrl: "http://localhost:11434",
    openaiCompatibleBaseUrl: "",
    nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL,
  },
  context: {
    role: "",
    resume: "",
    jobDescription: "",
    extraContext: "",
    persona: "meeting",
    customSystemPrompt: "",
  },
  profile: createEmptyProfile(),
  profileSchemaVersion: PROFILE_SCHEMA_VERSION,
  behavior: {
    autoAnswer: true,
    autoAnswerQuestionsOnly: true,
    answerStyle: "concise",
    retainConversationHistory: true,
  },
  overlay: {
    opacity: 0.95,
    fontSize: 14,
    clickThrough: false,
    contentProtection: true,
    protectMainWindow: false,
    autoHideMainOnListen: false,
    neverStealFocus: true,
    hideFromDock: false,
  },
  capture: {
    micEnabled: true,
    systemEnabled: true,
    micDeviceId: "",
    vadThreshold: 0.015,
    silenceMs: 900,
  },
  tts: { ...DEFAULT_TTS_SETTINGS },
  appearance: {
    theme: "dark",
  },
  onboarding: {
    completed: false,
    skipped: false,
  },
  workspace: { ...DEFAULT_WORKSPACE_SETTINGS },
  privacySchemaVersion: PRIVACY_SCHEMA_VERSION,
};

interface PersistedSettings extends Omit<Settings, "apiKeys"> {
  /** Legacy plaintext keys (auto-migrated to encryptedApiKeys when safeStorage is available). */
  apiKeys?: Record<string, string>;
  /** Base64-encoded OS keychain-encrypted keys (via Electron safeStorage). */
  encryptedApiKeys?: Record<string, string>;
}

let cache: Settings | null = null;
let recoveredFromBackupNotice = false;
let resolveOverlayWindow: (() => BrowserWindow | null) | null = null;

export function registerOverlayWindowResolver(fn: () => BrowserWindow | null): void {
  resolveOverlayWindow = fn;
}

function settingsPath(): string {
  const dir = app.getPath("userData");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, "settings.json");
}

function getLegacySettingsPaths(target: string): string[] {
  const parent = dirname(dirname(target));
  return ["keet", "Keet"]
    .map((legacyName) => join(parent, legacyName, "settings.json"))
    .filter((p) => p !== target);
}

function canEncrypt(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function loadApiKeys(raw: PersistedSettings): Record<string, string> {
  const keys: Record<string, string> = {};
  if (raw.apiKeys && typeof raw.apiKeys === "object") {
    for (const [k, v] of Object.entries(raw.apiKeys)) {
      if (typeof v === "string" && v.trim()) keys[k] = v.trim();
    }
  }
  if (raw.encryptedApiKeys && typeof raw.encryptedApiKeys === "object" && canEncrypt()) {
    for (const [k, b64] of Object.entries(raw.encryptedApiKeys)) {
      if (typeof b64 !== "string" || !b64) continue;
      try {
        const decrypted = safeStorage.decryptString(Buffer.from(b64, "base64")).trim();
        if (decrypted) keys[k] = decrypted;
      } catch {
        // Ignore unreadable entries (e.g. moved across machines/keychains).
      }
    }
  }
  return keys;
}

function persist(settings: Settings): void {
  const { apiKeys, ...rest } = settings;
  const payload: PersistedSettings = { ...rest };

  if (canEncrypt()) {
    const encrypted: Record<string, string> = {};
    for (const [k, v] of Object.entries(apiKeys)) {
      if (v && v.trim()) {
        encrypted[k] = safeStorage.encryptString(v.trim()).toString("base64");
      }
    }
    payload.encryptedApiKeys = encrypted;
  } else {
    payload.apiKeys = apiKeys;
  }

  try {
    writeSettingsAtomic(settingsPath(), payload);
  } catch (err) {
    console.error("Failed to persist settings:", err instanceof Error ? err.message : String(err));
    throw new Error(
      "Eave couldn't save your settings to disk. Check disk space and folder permissions, then try again.",
    );
  }
}

function maskKey(key: string | undefined): ApiKeyStatus {
  const trimmed = (key || "").trim();
  if (!trimmed) return { configured: false, hint: "" };
  const tail = trimmed.length >= 4 ? trimmed.slice(-4) : trimmed;
  return { configured: true, hint: `••••${tail}` };
}

export function toRendererSettings(settings: Settings): RendererSettings {
  const { apiKeys, ...rest } = settings;
  const apiKeyStatus = {} as Record<ApiKeyProvider, ApiKeyStatus>;
  for (const p of API_KEY_PROVIDERS) {
    apiKeyStatus[p] = maskKey(apiKeys[p]);
  }
  return {
    ...rest,
    apiKeyStatus,
    keyStorageEncrypted: canEncrypt(),
    recoveredFromBackup: recoveredFromBackupNotice,
  };
}

export function toOverlayRendererSettings(settings: Settings): RendererSettings {
  return stripProfileForOverlay(toRendererSettings(settings));
}

function broadcast(settings: Settings): void {
  const safe = toRendererSettings(settings);
  const safeOverlay = toOverlayRendererSettings(settings);
  const overlayWin = resolveOverlayWindow?.();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      safeSendToWebContents(
        win.webContents,
        IPC.settingsChanged,
        overlayWin && win === overlayWin ? safeOverlay : safe,
      );
    }
  }
}

export function getSettings(): Settings {
  if (cache) return cache;
  const platformInfo = getPlatformInfo();
  const target = settingsPath();
  const loaded = loadPersistedSettingsWithRecovery(target, getLegacySettingsPaths(target));
  recoveredFromBackupNotice = Boolean(loaded.recoveredFromBackup);
  const raw = loaded.raw as PersistedSettings | null;

  if (raw) {
    const keys = loadApiKeys(raw);
    const merged = safeDeepMerge(DEFAULT_SETTINGS, { ...raw, apiKeys: keys });

    // Auto-migrate invalid legacy Anthropic model IDs.
    if (merged.llm.model in LEGACY_MODEL_MIGRATIONS) {
      merged.llm.model = LEGACY_MODEL_MIGRATIONS[merged.llm.model];
    }
    // Auto-migrate dropped "webspeech" STT provider to local-whisper.
    if ((merged.stt.provider as string) === "webspeech") {
      merged.stt.provider = "local-whisper";
      merged.stt.model = STT_DEFAULT_MODELS["local-whisper"];
    }

    const privacyMigrated = migratePrivacySettings(raw, merged, platformInfo);
    const profileMigrated = migrateProfileSettings(
      raw as unknown as Record<string, unknown>,
      privacyMigrated,
    );
    cache = migrateWorkspaceSettings(raw as unknown as Record<string, unknown>, profileMigrated);

    // Upgrade legacy plaintext API keys to OS keychain encryption cleanly when available.
    if (
      raw.apiKeys &&
      typeof raw.apiKeys === "object" &&
      Object.keys(raw.apiKeys).length > 0 &&
      canEncrypt()
    ) {
      try {
        persist(cache);
      } catch {
        // Ignore read-only filesystem during best-effort key encryption upgrade.
      }
    }
  } else {
    const privacyMigrated = migratePrivacySettings(
      null,
      structuredClone(DEFAULT_SETTINGS),
      platformInfo,
    );
    const profileMigrated = migrateProfileSettings(null, privacyMigrated);
    cache = migrateWorkspaceSettings(null, profileMigrated);
  }
  return cache;
}

export function getRendererSettings(): RendererSettings {
  return toRendererSettings(getSettings());
}

export function getOverlayRendererSettings(): RendererSettings {
  return toOverlayRendererSettings(getSettings());
}

export function saveSettings(partial: SettingsPatch): RendererSettings {
  const current = getSettings();
  const next = safeDeepMerge(current, partial);
  if (partial.overlay && typeof partial.overlay.protectMainWindow === "boolean") {
    next.overlay.protectMainWindowUserSet = true;
  }
  next.profile = normalizeUserProfile(next.profile);
  next.profileSchemaVersion = PROFILE_SCHEMA_VERSION;
  // Preserve existing main-process API keys untouched.
  next.apiKeys = current.apiKeys;
  persist(next);
  cache = next;
  broadcast(next);
  return toRendererSettings(next);
}

export function setApiKey(provider: ApiKeyProvider, value: string): RendererSettings {
  const current = getSettings();
  const trimmed = value.trim();
  const nextKeys = { ...current.apiKeys };
  if (trimmed) nextKeys[provider] = trimmed;
  else delete nextKeys[provider];

  const next: Settings = { ...current, apiKeys: nextKeys };
  persist(next);
  cache = next;
  broadcast(next);
  return toRendererSettings(next);
}

export function resetSettings(): RendererSettings {
  const freshPrivacy = migratePrivacySettings(
    null,
    structuredClone(DEFAULT_SETTINGS),
    getPlatformInfo(),
  );
  const freshProfile = migrateProfileSettings(null, freshPrivacy);
  const fresh = migrateWorkspaceSettings(null, freshProfile);
  persist(fresh);
  recoveredFromBackupNotice = false;
  cache = fresh;
  broadcast(fresh);
  return toRendererSettings(fresh);
}

/** Dismisses the one-time backup recovery notice after user acknowledgment. */
export function dismissSettingsBackupRecoveryNotice(): RendererSettings {
  recoveredFromBackupNotice = false;
  const current = getSettings();
  broadcast(current);
  return toRendererSettings(current);
}

/**
 * Deletes persisted settings files (`settings.json`, `.bak`, `.corrupt`), resets
 * in-memory state and API keys cleanly, and restores unconfigured defaults.
 */
export function eraseAllSettingsFiles(): RendererSettings {
  const target = settingsPath();
  for (const candidate of [target, `${target}.bak`, `${target}.corrupt`]) {
    try {
      rmSync(candidate, { force: true });
    } catch {
      // Best-effort removal of settings snapshots.
    }
  }
  const freshPrivacy = migratePrivacySettings(
    null,
    structuredClone(DEFAULT_SETTINGS),
    getPlatformInfo(),
  );
  const freshProfile = migrateProfileSettings(null, freshPrivacy);
  const fresh = migrateWorkspaceSettings(null, freshProfile);
  recoveredFromBackupNotice = false;
  cache = fresh;
  broadcast(fresh);
  return toRendererSettings(fresh);
}

/**
 * Clears ONLY deprecated legacy career fields stored in Settings (`profile.{role,background,skills,ongoingContext}`
 * and `context.{role,resume}`) after explicit user action, leaving `communicationStyle`, non-career `notes`,
 * `extraContext`, API keys, and all app configuration intact.
 */
export function clearLegacyCareerFieldsFromSettings(): RendererSettings {
  const current = getSettings();
  const next: Settings = {
    ...current,
    profile: normalizeUserProfile({
      ...createEmptyProfile(),
      communicationStyle: current.profile?.communicationStyle ?? "default",
      notes: current.profile?.notes ?? "",
    }),
    profileSchemaVersion: PROFILE_SCHEMA_VERSION,
    context: {
      ...current.context,
      role: "",
      resume: "",
    },
  };
  persist(next);
  cache = next;
  broadcast(next);
  return toRendererSettings(next);
}
