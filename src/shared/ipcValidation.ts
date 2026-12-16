import type { OverlaySyncPayload } from "./ipc";
import {
  isLoopbackHostname,
  NVIDIA_NIM_DEFAULT_BASE_URL,
  validateProviderBaseUrl,
} from "./providers";
import {
  buildMessagesFromLegacySnapshot,
  deriveConversationTitle,
  isCloudSttProvider,
  isValidSttProvider,
  migrateV1SnapshotToThread,
  type AnswerDraft,
  type BenchmarkRequest,
  CommunicationStylePreference,
  type ConversationMessage,
  ConversationRole,
  type ConversationThread,
  InputSource,
  LlmConversation,
  LlmMessage,
  LlmProviderId,
  LlmRequest,
  LlmRequestAction,
  PersonaId,
  type PersistedConversationAnswer,
  type PersistedConversationSnapshot,
  type PersistedConversationStore,
  RollingConversationSummary,
  RollingSummaryRequest,
  SessionContext,
  SessionLifecycleState,
  SettingsPatch,
  SttTranscribeRequest,
  TranscriptEntry,
} from "./types";
import {
  looksLikeSecretValue,
  PROFILE_FIELD_LIMITS,
  PROFILE_TOTAL_MAX_CHARS,
  SESSION_CONTEXT_LIMITS,
  VALID_COMMUNICATION_STYLES,
} from "./profile";
import { SUMMARY_MAX_BATCH_TURNS, validateRollingSummary } from "./summary";
import type {
  PendingCvImportState,
  UnsavedCvDraftState,
} from "./careerLifecycle";
import {
  assertCareerProfileNoSecrets,
  assertRawCareerPayloadWithinLimit,
  MAX_CAREER_JSON_BYTES,
  normalizeLiveInterviewSessionRecord,
  validateCareerRecordShape,
  validateMasterProfile,
  type CareerProfile,
  type CareerProfileUnion,
  type LiveInterviewSessionRecord,
  type MasterProfile,
} from "./career";
import { CAREER_WORKFLOW_CATALOG, type CareerWorkflowId, type RefinementScope } from "./careerWorkflows";
import { validateLiveInterviewSnapshotPayload } from "./liveInterviewContext";
import { isConversationPersona, isExperienceWorkspace } from "./workspace";
import {
  isSupportedWhisperModelId,
  type WhisperTranscribeRequest,
} from "./whisperModels";
import type {
  CloudTtsProviderId,
  TtsCloudSynthesizeRequest,
  TtsLocalNeuralSynthesizeRequest,
  TtsSpeakChunkRequest,
} from "./tts";

export const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const MAX_LLM_TOTAL_CONVERSATION_CHARS = 160_000;
export const MAX_LLM_SYSTEM_CHARS = 360_000;
export const MAX_LLM_CONVERSATION_MESSAGES = 24;
const MAX_OBJECT_DEPTH = 10;
const MAX_STT_WAV_BYTES = 25 * 1024 * 1024;
const ALLOWED_SETTINGS_TOP_KEYS = new Set([
  "stt",
  "llm",
  "endpoints",
  "context",
  "profile",
  "profileSchemaVersion",
  "behavior",
  "overlay",
  "capture",
  "tts",
  "appearance",
  "onboarding",
  "workspace",
  "privacySchemaVersion",
]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively strips `__proto__`, `constructor`, and `prototype` keys from plain
 * objects and arrays so prototype-pollution payloads cannot cross IPC or persist.
 */
export function stripDangerousKeys<T>(value: T, depth = 0): T {
  if (depth >= MAX_OBJECT_DEPTH || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1)) as unknown as T;
  }
  if (!isPlainObject(value)) {
    return {} as T;
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    clean[key] = stripDangerousKeys(value[key], depth + 1);
  }
  return clean as T;
}

/**
 * Deep-merges persisted or patched objects over defaults while ignoring dangerous
 * keys (`__proto__`, `constructor`, `prototype`) and non-plain prototype objects.
 */
export function safeDeepMerge<T>(base: T, override: unknown, depth = 0): T {
  if (depth >= MAX_OBJECT_DEPTH) {
    return base;
  }
  if (override === undefined) {
    return base;
  }
  if (override === null || typeof override !== "object" || Array.isArray(override)) {
    return override as T;
  }
  if (!isPlainObject(override)) {
    return base;
  }
  const baseObj: Record<string, unknown> = isPlainObject(base) ? base : {};
  const out: Record<string, unknown> = { ...baseObj };
  for (const key of Object.keys(override)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    const nextVal = override[key];
    const baseVal = baseObj[key];
    if (isPlainObject(baseVal) && isPlainObject(nextVal)) {
      out[key] = safeDeepMerge(baseVal, nextVal, depth + 1);
    } else if (isPlainObject(nextVal)) {
      out[key] = stripDangerousKeys(nextVal, depth + 1);
    } else if (Array.isArray(nextVal)) {
      out[key] = stripDangerousKeys(nextVal, depth + 1);
    } else {
      out[key] = nextVal;
    }
  }
  return out as T;
}

function clampFinite(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asBoundedString(value: unknown, maxLen: number): string | undefined {
  return typeof value === "string" && value.length <= maxLen ? value : undefined;
}

/**
 * Validates and sanitizes an incoming renderer `settings:set` patch.
 * Throws on non-object root payloads; strips secrets, unknown top-level sections,
 * dangerous prototype keys, and invalid field types before merging.
 */
export function sanitizeSettingsPatch(input: unknown): SettingsPatch {
  if (!isPlainObject(input)) {
    throw new Error("Invalid settings update payload.");
  }

  const stripped = stripDangerousKeys(input);
  const out: Record<string, unknown> = {};

  for (const key of Object.keys(stripped)) {
    if (key === "apiKeys" || key === "encryptedApiKeys") continue;
    if (!ALLOWED_SETTINGS_TOP_KEYS.has(key)) continue;
    out[key] = stripped[key];
  }

  if (out.privacySchemaVersion !== undefined) {
    const v = clampFinite(out.privacySchemaVersion, 0, 1000);
    if (v === undefined) delete out.privacySchemaVersion;
    else out.privacySchemaVersion = Math.trunc(v);
  }

  if (out.profileSchemaVersion !== undefined) {
    const v = clampFinite(out.profileSchemaVersion, 0, 1000);
    if (v === undefined) delete out.profileSchemaVersion;
    else out.profileSchemaVersion = Math.trunc(v);
  }

  if (out.stt !== undefined) {
    if (!isPlainObject(out.stt)) {
      delete out.stt;
    } else {
      const next: Record<string, unknown> = {};
      if (isValidSttProvider(out.stt.provider)) {
        next.provider = out.stt.provider;
      }
      const model = asBoundedString(out.stt.model, 256);
      if (model !== undefined) next.model = model;
      const language = asBoundedString(out.stt.language, 32);
      if (language !== undefined) next.language = language;
      out.stt = next;
    }
  }

  if (out.llm !== undefined) {
    if (!isPlainObject(out.llm)) {
      delete out.llm;
    } else {
      const next: Record<string, unknown> = {};
      if (isValidLlmProvider(out.llm.provider)) {
        next.provider = out.llm.provider;
      }
      const model = asBoundedString(out.llm.model, 256);
      if (model !== undefined) next.model = model;
      if (isPlainObject(out.llm.providerModels)) {
        const providerModels: Record<string, string> = {};
        for (const [pKey, mVal] of Object.entries(out.llm.providerModels)) {
          if (isValidLlmProvider(pKey)) {
            const bounded = asBoundedString(mVal, 256);
            if (bounded !== undefined) providerModels[pKey] = bounded;
          }
        }
        next.providerModels = providerModels;
      }
      out.llm = next;
    }
  }

  if (out.endpoints !== undefined) {
    if (!isPlainObject(out.endpoints)) {
      delete out.endpoints;
    } else {
      const next: Record<string, unknown> = {};
      const ollama = asBoundedString(out.endpoints.ollamaBaseUrl, 1024);
      if (ollama !== undefined) {
        const trimmed = ollama.trim();
        if (trimmed === "") {
          next.ollamaBaseUrl = "";
        } else {
          const checked = validateProviderBaseUrl(trimmed);
          if (checked.ok) next.ollamaBaseUrl = checked.normalized;
        }
      }
      const custom = asBoundedString(out.endpoints.openaiCompatibleBaseUrl, 1024);
      if (custom !== undefined) {
        const trimmed = custom.trim();
        if (trimmed === "") {
          next.openaiCompatibleBaseUrl = "";
        } else {
          const checked = validateProviderBaseUrl(trimmed);
          if (checked.ok) next.openaiCompatibleBaseUrl = checked.normalized;
        }
      }
      const nvidia = asBoundedString(out.endpoints.nvidiaBaseUrl, 1024);
      if (nvidia !== undefined) {
        const trimmed = nvidia.trim();
        if (trimmed === "") {
          next.nvidiaBaseUrl = NVIDIA_NIM_DEFAULT_BASE_URL;
        } else {
          const checked = validateProviderBaseUrl(trimmed);
          if (checked.ok) next.nvidiaBaseUrl = checked.normalized;
        }
      }
      out.endpoints = next;
    }
  }

  if (out.context !== undefined) {
    if (!isPlainObject(out.context)) {
      delete out.context;
    } else {
      const next: Record<string, unknown> = {};
      const role = asBoundedString(out.context.role, 512);
      if (role !== undefined) next.role = role;
      const resume = asBoundedString(out.context.resume, 100_000);
      if (resume !== undefined) next.resume = resume;
      const jobDescription = asBoundedString(out.context.jobDescription, 100_000);
      if (jobDescription !== undefined) next.jobDescription = jobDescription;
      const extraContext = asBoundedString(out.context.extraContext, 100_000);
      if (extraContext !== undefined) next.extraContext = extraContext;
      const customSystemPrompt = asBoundedString(out.context.customSystemPrompt, 32_000);
      if (customSystemPrompt !== undefined) next.customSystemPrompt = customSystemPrompt;
      if (
        out.context.persona === "interview" ||
        out.context.persona === "meeting" ||
        out.context.persona === "sales" ||
        out.context.persona === "lecture" ||
        out.context.persona === "coding" ||
        out.context.persona === "custom"
      ) {
        next.persona = out.context.persona;
      }
      out.context = next;
    }
  }

  if (out.profile !== undefined) {
    if (!isPlainObject(out.profile)) {
      delete out.profile;
    } else {
      const next: Record<string, unknown> = {};
      let combinedChars = 0;
      const textFields = [
        "role",
        "background",
        "skills",
        "ongoingContext",
        "notes",
      ] as const;
      for (const field of textFields) {
        const rawVal = out.profile[field];
        if (typeof rawVal === "string" && looksLikeSecretValue(rawVal)) {
          throw new Error("Profile fields cannot contain API keys or credentials.");
        }
        const bounded = asBoundedString(rawVal, PROFILE_FIELD_LIMITS[field]);
        if (bounded !== undefined) {
          const trimmed = bounded.trim();
          next[field] = trimmed;
          combinedChars += trimmed.length;
        }
      }
      if (combinedChars > PROFILE_TOTAL_MAX_CHARS) {
        throw new Error("Profile exceeds maximum allowed total length.");
      }
      const styleVal = out.profile.communicationStyle;
      if (
        typeof styleVal === "string" &&
        VALID_COMMUNICATION_STYLES.has(styleVal as CommunicationStylePreference)
      ) {
        next.communicationStyle = styleVal;
      }
      if (Object.keys(next).length > 0) {
        out.profile = next;
      } else {
        delete out.profile;
      }
    }
  }

  if (out.behavior !== undefined) {
    if (!isPlainObject(out.behavior)) {
      delete out.behavior;
    } else {
      const next: Record<string, unknown> = {};
      const autoAnswer = asBoolean(out.behavior.autoAnswer);
      if (autoAnswer !== undefined) next.autoAnswer = autoAnswer;
      const autoAnswerQuestionsOnly = asBoolean(out.behavior.autoAnswerQuestionsOnly);
      if (autoAnswerQuestionsOnly !== undefined) {
        next.autoAnswerQuestionsOnly = autoAnswerQuestionsOnly;
      }
      if (out.behavior.answerStyle === "concise" || out.behavior.answerStyle === "detailed") {
        next.answerStyle = out.behavior.answerStyle;
      }
      const retainConversationHistory = asBoolean(out.behavior.retainConversationHistory);
      if (retainConversationHistory !== undefined) {
        next.retainConversationHistory = retainConversationHistory;
      }
      out.behavior = next;
    }
  }

  if (out.overlay !== undefined) {
    if (!isPlainObject(out.overlay)) {
      delete out.overlay;
    } else {
      const next: Record<string, unknown> = {};
      const opacity = clampFinite(out.overlay.opacity, 0.3, 1);
      if (opacity !== undefined) next.opacity = opacity;
      const fontSize = clampFinite(out.overlay.fontSize, 10, 28);
      if (fontSize !== undefined) next.fontSize = Math.round(fontSize);
      for (const boolKey of [
        "clickThrough",
        "contentProtection",
        "protectMainWindow",
        "protectMainWindowUserSet",
        "autoHideMainOnListen",
        "neverStealFocus",
        "hideFromDock",
        "visibleOnAllWorkspaces",
      ]) {
        const b = asBoolean(out.overlay[boolKey]);
        if (b !== undefined) next[boolKey] = b;
      }
      if (isPlainObject(out.overlay.bounds)) {
        const b = out.overlay.bounds;
        if (
          typeof b.x === "number" &&
          Number.isFinite(b.x) &&
          typeof b.y === "number" &&
          Number.isFinite(b.y) &&
          typeof b.width === "number" &&
          Number.isFinite(b.width) &&
          typeof b.height === "number" &&
          Number.isFinite(b.height)
        ) {
          next.bounds = {
            x: Math.round(b.x),
            y: Math.round(b.y),
            width: Math.max(200, Math.round(b.width)),
            height: Math.max(120, Math.round(b.height)),
          };
        }
      }
      out.overlay = next;
    }
  }

  if (out.capture !== undefined) {
    if (!isPlainObject(out.capture)) {
      delete out.capture;
    } else {
      const next: Record<string, unknown> = {};
      const micEnabled = asBoolean(out.capture.micEnabled);
      if (micEnabled !== undefined) next.micEnabled = micEnabled;
      const systemEnabled = asBoolean(out.capture.systemEnabled);
      if (systemEnabled !== undefined) next.systemEnabled = systemEnabled;
      const micDeviceId = asBoundedString(out.capture.micDeviceId, 512);
      if (micDeviceId !== undefined) next.micDeviceId = micDeviceId;
      const vadThreshold = clampFinite(out.capture.vadThreshold, 0.001, 0.5);
      if (vadThreshold !== undefined) next.vadThreshold = vadThreshold;
      const silenceMs = clampFinite(out.capture.silenceMs, 100, 10_000);
      if (silenceMs !== undefined) next.silenceMs = Math.round(silenceMs);
      out.capture = next;
    }
  }

  if (out.tts !== undefined) {
    if (!isPlainObject(out.tts)) {
      delete out.tts;
    } else {
      const next: Record<string, unknown> = {};
      const enabled = asBoolean(out.tts.enabled);
      if (enabled !== undefined) next.enabled = enabled;
      if (
        out.tts.provider === "system" ||
        out.tts.provider === "kokoro" ||
        out.tts.provider === "openai" ||
        out.tts.provider === "gemini" ||
        out.tts.provider === "groq"
      ) {
        next.provider = out.tts.provider;
      }
      const voice = asBoundedString(out.tts.voice, 128);
      if (voice !== undefined) next.voice = voice.trim();
      const model = asBoundedString(out.tts.model, 128);
      if (model !== undefined) next.model = model.trim();
      const rate = clampFinite(out.tts.rate, 0.5, 2.0);
      if (rate !== undefined) next.rate = Math.round(rate * 100) / 100;
      const pitch = clampFinite(out.tts.pitch, 0.75, 1.25);
      if (pitch !== undefined) next.pitch = Math.round(pitch * 100) / 100;
      const volume = clampFinite(out.tts.volume, 0.1, 1.0);
      if (volume !== undefined) next.volume = Math.round(volume * 100) / 100;
      const autoRead = asBoolean(out.tts.autoRead);
      if (autoRead !== undefined) next.autoRead = autoRead;
      const autoReadVoiceReplies = asBoolean(out.tts.autoReadVoiceReplies);
      if (autoReadVoiceReplies !== undefined) next.autoReadVoiceReplies = autoReadVoiceReplies;
      const autoSubmitOnPause = asBoolean(out.tts.autoSubmitOnPause);
      if (autoSubmitOnPause !== undefined) next.autoSubmitOnPause = autoSubmitOnPause;
      const pauseSilenceMs = clampFinite(out.tts.pauseSilenceMs, 800, 4000);
      if (pauseSilenceMs !== undefined) next.pauseSilenceMs = Math.round(pauseSilenceMs);
      out.tts = next;
    }
  }

  if (out.appearance !== undefined) {
    if (!isPlainObject(out.appearance)) {
      delete out.appearance;
    } else {
      const next: Record<string, unknown> = {};
      if (
        out.appearance.theme === "dark" ||
        out.appearance.theme === "light" ||
        out.appearance.theme === "system"
      ) {
        next.theme = out.appearance.theme;
      }
      out.appearance = next;
    }
  }

  if (out.onboarding !== undefined) {
    if (!isPlainObject(out.onboarding)) {
      delete out.onboarding;
    } else {
      const next: Record<string, unknown> = {};
      const completed = asBoolean(out.onboarding.completed);
      if (completed !== undefined) next.completed = completed;
      const skipped = asBoolean(out.onboarding.skipped);
      if (skipped !== undefined) next.skipped = skipped;
      out.onboarding = next;
    }
  }

  if (out.workspace !== undefined) {
    if (!isPlainObject(out.workspace)) {
      delete out.workspace;
    } else {
      const next: Record<string, unknown> = {};
      if (isExperienceWorkspace(out.workspace.active)) {
        next.active = out.workspace.active;
      }
      if (isConversationPersona(out.workspace.lastConversationPersona)) {
        next.lastConversationPersona = out.workspace.lastConversationPersona;
      }
      const experienceChosen = asBoolean(out.workspace.experienceChosen);
      if (experienceChosen !== undefined) {
        next.experienceChosen = experienceChosen;
      }
      if (Object.keys(next).length > 0) {
        out.workspace = next;
      } else {
        delete out.workspace;
      }
    }
  }

  return out as SettingsPatch;
}

export function isValidLlmProvider(value: unknown): value is LlmProviderId {
  return (
    value === "groq" ||
    value === "fireworks" ||
    value === "nvidia" ||
    value === "anthropic" ||
    value === "openai" ||
    value === "gemini" ||
    value === "ollama" ||
    value === "openai-compatible"
  );
}
export function validateBooleanArg(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function validateBenchmarkRequest(input: unknown): BenchmarkRequest | null {
  if (!isPlainObject(input)) return null;
  if (!Array.isArray(input.providers) || input.providers.length === 0 || input.providers.length > 8) {
    return null;
  }
  const providers: LlmProviderId[] = [];
  const seen = new Set<LlmProviderId>();
  for (const item of input.providers) {
    if (!isValidLlmProvider(item)) return null;
    if (!seen.has(item)) {
      seen.add(item);
      providers.push(item);
    }
  }

  let models: Partial<Record<LlmProviderId, string>> | undefined;
  if (input.models !== undefined) {
    if (!isPlainObject(input.models)) return null;
    models = {};
    for (const [k, v] of Object.entries(input.models)) {
      if (!isValidLlmProvider(k)) return null;
      if (typeof v !== "string" || v.length > 256) return null;
      models[k] = v.trim();
    }
  }

  return models ? { providers, models } : { providers };
}

export function validateSessionGeneration(input: unknown): number | null {
  if (
    typeof input !== "number" ||
    !Number.isFinite(input) ||
    !Number.isInteger(input) ||
    input < 0 ||
    input > 1_000_000_000
  ) {
    return null;
  }
  return input;
}

const VALID_SESSION_STATES = new Set<SessionLifecycleState>([
  "idle",
  "starting",
  "active",
  "stopping",
  "ended",
]);

export function validateLlmRequest(input: unknown): LlmRequest | null {
  if (!isPlainObject(input)) return null;
  if (typeof input.requestId !== "string") return null;
  const requestId = input.requestId.trim();
  if (!requestId || requestId.length > 128) return null;

  let sessionId: string | undefined;
  if (input.sessionId !== undefined) {
    if (typeof input.sessionId !== "string") return null;
    const trimmedSessionId = input.sessionId.trim();
    if (!trimmedSessionId || trimmedSessionId.length > 128) return null;
    sessionId = trimmedSessionId;
  }

  let sessionGeneration: number | undefined;
  if (input.sessionGeneration !== undefined) {
    const validGen = validateSessionGeneration(input.sessionGeneration);
    if (validGen === null) return null;
    sessionGeneration = validGen;
  }

  if (typeof input.focus !== "string") return null;
  const focus = input.focus;
  if (!focus.trim() || focus.length > 32_000) return null;

  if (!Array.isArray(input.history) || input.history.length > 60) return null;
  const history: LlmRequest["history"] = [];
  for (const item of input.history) {
    if (!isPlainObject(item)) return null;
    if (typeof item.text !== "string" || item.text.length > 16_000) return null;

    let validatedRole: ConversationRole | undefined;
    if (item.role !== undefined) {
      if (item.role !== "user" && item.role !== "other" && item.role !== "assistant") {
        return null;
      }
      validatedRole = item.role;
    }

    let validatedSpeaker: "you" | "them" | undefined;
    if (item.speaker !== undefined) {
      if (item.speaker !== "you" && item.speaker !== "them") return null;
      validatedSpeaker = item.speaker;
    }

    if (validatedRole === undefined && validatedSpeaker === undefined) {
      return null;
    }

    let validatedSource: InputSource | undefined;
    if (item.source !== undefined) {
      if (item.source !== "live" && item.source !== "manual") return null;
      validatedSource = item.source;
    }

    let validatedSeq: number | undefined;
    if (item.seq !== undefined) {
      if (
        typeof item.seq !== "number" ||
        !Number.isInteger(item.seq) ||
        item.seq < 1 ||
        item.seq > 100_000
      ) {
        return null;
      }
      validatedSeq = item.seq;
    }

    const role: ConversationRole =
      validatedRole ?? (validatedSpeaker === "you" ? "user" : "other");

    history.push({
      ...(validatedSeq !== undefined ? { seq: validatedSeq } : {}),
      role,
      ...(validatedSpeaker !== undefined ? { speaker: validatedSpeaker } : {}),
      ...(validatedSource !== undefined ? { source: validatedSource } : {}),
      text: item.text,
    });
  }

  let focusRole: LlmRequest["focusRole"];
  if (input.focusRole !== undefined) {
    if (input.focusRole !== "user" && input.focusRole !== "other") return null;
    focusRole = input.focusRole;
  }

  let focusSource: InputSource | undefined;
  if (input.focusSource !== undefined) {
    if (input.focusSource !== "live" && input.focusSource !== "manual") return null;
    focusSource = input.focusSource;
  }

  let action: LlmRequestAction | undefined;
  if (input.action !== undefined) {
    if (input.action !== "answer" && input.action !== "shorter" && input.action !== "regenerate") {
      return null;
    }
    action = input.action;
  }

  if (input.shorter !== undefined && typeof input.shorter !== "boolean") return null;

  let previousAnswer: string | undefined;
  if (input.previousAnswer !== undefined) {
    if (typeof input.previousAnswer !== "string" || input.previousAnswer.length > 16_000) {
      return null;
    }
    previousAnswer = input.previousAnswer;
  }

  let sessionContext: SessionContext | undefined;
  if (input.sessionContext !== undefined) {
    if (!isPlainObject(input.sessionContext)) return null;
    const rawFocus = input.sessionContext.focus;
    const rawInstructions = input.sessionContext.instructions;
    const rawSourceCvVersionId = input.sessionContext.sourceCvVersionId;
    const rawSourceCvName = input.sessionContext.sourceCvName;
    const rawSourcePrepId = input.sessionContext.sourcePrepId;
    if (
      rawFocus !== undefined &&
      (typeof rawFocus !== "string" || rawFocus.length > SESSION_CONTEXT_LIMITS.focus)
    ) {
      return null;
    }
    if (
      rawInstructions !== undefined &&
      (typeof rawInstructions !== "string" ||
        rawInstructions.length > SESSION_CONTEXT_LIMITS.instructions)
    ) {
      return null;
    }
    if (
      rawSourceCvVersionId !== undefined &&
      (typeof rawSourceCvVersionId !== "string" ||
        rawSourceCvVersionId.length > SESSION_CONTEXT_LIMITS.sourceCvVersionId)
    ) {
      return null;
    }
    if (
      rawSourceCvName !== undefined &&
      (typeof rawSourceCvName !== "string" ||
        rawSourceCvName.length > SESSION_CONTEXT_LIMITS.sourceCvName)
    ) {
      return null;
    }
    if (
      rawSourcePrepId !== undefined &&
      (typeof rawSourcePrepId !== "string" ||
        rawSourcePrepId.length > SESSION_CONTEXT_LIMITS.sourcePrepId)
    ) {
      return null;
    }
    const focusText = typeof rawFocus === "string" ? rawFocus.trim() : "";
    const instructionsText = typeof rawInstructions === "string" ? rawInstructions.trim() : "";
    const sourceCvVersionId =
      typeof rawSourceCvVersionId === "string" ? rawSourceCvVersionId.trim() : "";
    const sourceCvName = typeof rawSourceCvName === "string" ? rawSourceCvName.trim() : "";
    const sourcePrepId = typeof rawSourcePrepId === "string" ? rawSourcePrepId.trim() : "";
    let liveInterviewContext: SessionContext["liveInterviewContext"] | undefined;
    if (input.sessionContext.liveInterviewContext !== undefined) {
      const validSnapshot = validateLiveInterviewSnapshotPayload(
        input.sessionContext.liveInterviewContext,
      );
      if (!validSnapshot) return null;
      liveInterviewContext = validSnapshot;
    }
    if (focusText || instructionsText || sourceCvVersionId || liveInterviewContext) {
      sessionContext = {
        focus: focusText,
        instructions: instructionsText,
        ...(sourceCvVersionId ? { sourceCvVersionId } : {}),
        ...(sourceCvName ? { sourceCvName } : {}),
        ...(sourcePrepId ? { sourcePrepId } : {}),
        ...(liveInterviewContext ? { liveInterviewContext } : {}),
      };
    }
  }

  let userConfirmedExternalSend: boolean | undefined;
  if (input.userConfirmedExternalSend !== undefined) {
    if (typeof input.userConfirmedExternalSend !== "boolean") return null;
    userConfirmedExternalSend = input.userConfirmedExternalSend;
  }

  let rollingSummary: RollingConversationSummary | undefined;
  if (input.rollingSummary !== undefined) {
    const validSummary = validateRollingSummary(input.rollingSummary);
    if (!validSummary) return null;
    if (sessionId && validSummary.sessionId !== sessionId) return null;
    rollingSummary = validSummary;
  }

  const liveSnapshotChars = sessionContext?.liveInterviewContext
    ? sessionContext.liveInterviewContext.cvMarkdownSnapshot.length +
      sessionContext.liveInterviewContext.jobDescription.length +
      sessionContext.liveInterviewContext.roleTitle.length +
      (sessionContext.liveInterviewContext.prepPackExcerpt?.length ?? 0)
    : 0;

  let totalConversationChars =
    focus.length +
    (previousAnswer?.length ?? 0) +
    (sessionContext ? sessionContext.focus.length + sessionContext.instructions.length : 0) +
    liveSnapshotChars;
  if (totalConversationChars > MAX_LLM_TOTAL_CONVERSATION_CHARS) {
    return null;
  }
  for (const item of history) {
    totalConversationChars += item.text.length;
    if (totalConversationChars > MAX_LLM_TOTAL_CONVERSATION_CHARS) {
      return null;
    }
  }

  return {
    requestId,
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(sessionGeneration !== undefined ? { sessionGeneration } : {}),
    history,
    focus,
    ...(focusRole !== undefined ? { focusRole } : {}),
    ...(focusSource !== undefined ? { focusSource } : {}),
    ...(action !== undefined ? { action } : {}),
    ...(input.shorter !== undefined ? { shorter: input.shorter } : {}),
    ...(previousAnswer !== undefined ? { previousAnswer } : {}),
    ...(sessionContext !== undefined ? { sessionContext } : {}),
    ...(userConfirmedExternalSend !== undefined ? { userConfirmedExternalSend } : {}),
    ...(rollingSummary !== undefined ? { rollingSummary } : {}),
  };
}

export function validateRollingSummaryRequest(input: unknown): RollingSummaryRequest | null {
  if (!isPlainObject(input)) return null;
  if (typeof input.requestId !== "string") return null;
  const requestId = input.requestId.trim();
  if (!requestId || requestId.length > 128) return null;

  if (typeof input.sessionId !== "string") return null;
  const sessionId = input.sessionId.trim();
  if (!sessionId || sessionId.length > 128) return null;

  const sessionGeneration = validateSessionGeneration(input.sessionGeneration);
  if (sessionGeneration === null) return null;

  if (
    typeof input.summaryVersion !== "number" ||
    !Number.isInteger(input.summaryVersion) ||
    input.summaryVersion < 1 ||
    input.summaryVersion > 1_000_000
  ) {
    return null;
  }

  const VALID_PERSONAS = new Set<PersonaId>([
    "interview",
    "meeting",
    "sales",
    "coding",
    "lecture",
    "custom",
  ]);
  if (typeof input.persona !== "string" || !VALID_PERSONAS.has(input.persona as PersonaId)) {
    return null;
  }
  const persona = input.persona as PersonaId;

  let existingSummary: RollingConversationSummary | null = null;
  if (input.existingSummary !== null && input.existingSummary !== undefined) {
    const validExisting = validateRollingSummary(input.existingSummary);
    if (!validExisting || validExisting.sessionId !== sessionId) return null;
    existingSummary = validExisting;
  }

  if (
    typeof input.fromTurnSeq !== "number" ||
    !Number.isInteger(input.fromTurnSeq) ||
    input.fromTurnSeq < 1 ||
    typeof input.toTurnSeq !== "number" ||
    !Number.isInteger(input.toTurnSeq) ||
    input.toTurnSeq < input.fromTurnSeq ||
    input.toTurnSeq > 100_000
  ) {
    return null;
  }

  if (
    !Array.isArray(input.turnsToSummarize) ||
    input.turnsToSummarize.length === 0 ||
    input.turnsToSummarize.length > SUMMARY_MAX_BATCH_TURNS
  ) {
    return null;
  }

  let totalChars = 0;
  const turns: RollingSummaryRequest["turnsToSummarize"] = [];
  for (const item of input.turnsToSummarize) {
    if (!isPlainObject(item) || typeof item.text !== "string") return null;
    const text = item.text.trim();
    if (!text || text.length > 16_000) return null;
    totalChars += text.length;
    if (totalChars > 32_000) return null;

    let role: ConversationRole | undefined;
    if (item.role === "user" || item.role === "other" || item.role === "assistant") {
      role = item.role;
    } else if (item.speaker === "you") {
      role = "user";
    } else if (item.speaker === "them") {
      role = "other";
    } else {
      return null;
    }

    const seq =
      typeof item.seq === "number" && Number.isInteger(item.seq) && item.seq >= 1
        ? item.seq
        : undefined;

    turns.push({
      ...(seq !== undefined ? { seq } : {}),
      role,
      ...(item.speaker === "you" || item.speaker === "them" ? { speaker: item.speaker } : {}),
      ...(item.source === "live" || item.source === "manual" ? { source: item.source } : {}),
      text,
    });
  }

  return {
    requestId,
    sessionId,
    sessionGeneration,
    summaryVersion: input.summaryVersion,
    persona,
    existingSummary,
    turnsToSummarize: turns,
    fromTurnSeq: input.fromTurnSeq,
    toTurnSeq: input.toTurnSeq,
    ...(typeof input.hasProtectedContext === "boolean"
      ? { hasProtectedContext: input.hasProtectedContext }
      : {}),
    ...(typeof input.userConfirmedExternalSend === "boolean"
      ? { userConfirmedExternalSend: input.userConfirmedExternalSend }
      : {}),
  };
}

export function validateLlmConversation(input: unknown): LlmConversation | null {
  if (!isPlainObject(input)) return null;
  if (typeof input.system !== "string" || input.system.length > MAX_LLM_SYSTEM_CHARS) return null;
  if (!Array.isArray(input.messages)) return null;
  if (input.messages.length === 0 || input.messages.length > MAX_LLM_CONVERSATION_MESSAGES) {
    return null;
  }

  let totalContentChars = 0;
  const messages: LlmMessage[] = [];
  for (const item of input.messages) {
    if (!isPlainObject(item)) return null;
    if (item.role !== "user" && item.role !== "assistant") return null;
    if (typeof item.content !== "string") return null;
    const content = item.content.trim();
    if (!content || content.length > 32_000) return null;
    totalContentChars += content.length;
    if (totalContentChars > MAX_LLM_TOTAL_CONVERSATION_CHARS) return null;
    messages.push({ role: item.role, content });
  }

  return { system: input.system, messages };
}

export function validateSttRequest(input: unknown): SttTranscribeRequest | null {
  if (!isPlainObject(input)) return null;
  if (!isCloudSttProvider(input.provider)) return null;
  if (typeof input.model !== "string" || input.model.length > 128) return null;
  if (typeof input.language !== "string" || input.language.length > 32) return null;

  let wavBuffer: ArrayBuffer | null = null;
  if (input.wav instanceof ArrayBuffer) {
    wavBuffer = input.wav;
  } else if (ArrayBuffer.isView(input.wav)) {
    const view = input.wav;
    wavBuffer = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice().buffer;
  }
  if (!wavBuffer || wavBuffer.byteLength === 0 || wavBuffer.byteLength > MAX_STT_WAV_BYTES) {
    return null;
  }

  let requestId: string | undefined;
  if (input.requestId !== undefined) {
    const trimmed = asBoundedString(input.requestId, 128)?.trim();
    if (!trimmed) return null;
    requestId = trimmed;
  }

  let sessionGeneration: number | undefined;
  if (input.sessionGeneration !== undefined) {
    const validGen = validateSessionGeneration(input.sessionGeneration);
    if (validGen === null) return null;
    sessionGeneration = validGen;
  }

  return {
    provider: input.provider,
    model: input.model,
    language: input.language,
    wav: wavBuffer,
    ...(requestId !== undefined ? { requestId } : {}),
    ...(sessionGeneration !== undefined ? { sessionGeneration } : {}),
    ...(typeof input.userConfirmedExternalSend === "boolean"
      ? { userConfirmedExternalSend: input.userConfirmedExternalSend }
      : {}),
  };
}

export function validateOverlaySyncPayload(input: unknown): OverlaySyncPayload | null {
  if (!isPlainObject(input)) return null;
  if (
    typeof input.listening !== "boolean" ||
    typeof input.transcribing !== "boolean" ||
    typeof input.status !== "string" ||
    (input.error !== null && typeof input.error !== "string") ||
    typeof input.lastQuestion !== "string" ||
    typeof input.answer !== "string" ||
    typeof input.answering !== "boolean" ||
    typeof input.provider !== "string" ||
    typeof input.persona !== "string"
  ) {
    return null;
  }

  let previousAnswers: OverlaySyncPayload["previousAnswers"];
  if (input.previousAnswers !== undefined) {
    if (!Array.isArray(input.previousAnswers) || input.previousAnswers.length > 50) return null;
    previousAnswers = [];
    for (const item of input.previousAnswers) {
      if (
        !isPlainObject(item) ||
        typeof item.id !== "string" ||
        typeof item.question !== "string" ||
        typeof item.answer !== "string" ||
        typeof item.createdAt !== "number" ||
        !Number.isFinite(item.createdAt)
      ) {
        return null;
      }
      previousAnswers.push({
        id: item.id,
        question: item.question,
        answer: item.answer,
        createdAt: item.createdAt,
      });
    }
  }

  let sessionId: string | null | undefined;
  if (input.sessionId !== undefined) {
    if (input.sessionId === null) {
      sessionId = null;
    } else if (typeof input.sessionId === "string" && input.sessionId.length <= 128) {
      sessionId = input.sessionId;
    } else {
      return null;
    }
  }

  let sessionGeneration: number | undefined;
  if (input.sessionGeneration !== undefined) {
    const validGen = validateSessionGeneration(input.sessionGeneration);
    if (validGen === null) return null;
    sessionGeneration = validGen;
  }

  let sessionState: SessionLifecycleState | undefined;
  if (input.sessionState !== undefined) {
    if (
      typeof input.sessionState !== "string" ||
      !VALID_SESSION_STATES.has(input.sessionState as SessionLifecycleState)
    ) {
      return null;
    }
    sessionState = input.sessionState as SessionLifecycleState;
  }

  return {
    listening: input.listening,
    transcribing: input.transcribing,
    status: input.status.slice(0, 500),
    error: input.error === null ? null : input.error.slice(0, 2000),
    lastQuestion: input.lastQuestion.slice(0, 32_000),
    answer: input.answer.slice(0, 128_000),
    answering: input.answering,
    provider: input.provider.slice(0, 200),
    persona: input.persona.slice(0, 200),
    ...(previousAnswers !== undefined ? { previousAnswers } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(sessionGeneration !== undefined ? { sessionGeneration } : {}),
    ...(sessionState !== undefined ? { sessionState } : {}),
  };
}

export const MAX_OVERLAY_DRAG_STEP_PX = 200;
export const MAX_OVERLAY_DRAG_RAW_PX = 2000;

/**
 * Validates and clamps keyboard-driven overlay movement deltas (`overlay:drag-by`).
 * Rejects non-finite, non-numeric, zero-op, or extreme-magnitude coordinates and clamps
 * valid deltas to `±MAX_OVERLAY_DRAG_STEP_PX` (±200 px) per step.
 */
export function validateOverlayDragDelta(
  rawDx: unknown,
  rawDy: unknown,
): { dx: number; dy: number } | null {
  if (
    typeof rawDx !== "number" ||
    typeof rawDy !== "number" ||
    !Number.isFinite(rawDx) ||
    !Number.isFinite(rawDy)
  ) {
    return null;
  }
  if (Math.abs(rawDx) > MAX_OVERLAY_DRAG_RAW_PX || Math.abs(rawDy) > MAX_OVERLAY_DRAG_RAW_PX) {
    return null;
  }
  const dx = Math.max(
    -MAX_OVERLAY_DRAG_STEP_PX,
    Math.min(MAX_OVERLAY_DRAG_STEP_PX, Math.round(rawDx)),
  );
  const dy = Math.max(
    -MAX_OVERLAY_DRAG_STEP_PX,
    Math.min(MAX_OVERLAY_DRAG_STEP_PX, Math.round(rawDy)),
  );
  if (dx === 0 && dy === 0) return null;
  return { dx, dy };
}

export function isAllowedExternalUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  // Reject ASCII control characters or whitespace inside the URL.
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) return false;
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:") return isLoopbackHostname(parsed.hostname);
    return false;
  } catch {
    return false;
  }
}

export interface AppNavigationOptions {
  isDev: boolean;
  devOrigin?: string;
  /** Normalized `file://` URL prefix of the bundled renderer dir, e.g. `file:///.../out/renderer/`. */
  allowedFileRoot?: string;
}

/**
 * Validates in-window top-level navigation targets so `controlWindow` and
 * `overlayWindow` cannot navigate to external web origins, arbitrary local
 * files, or `javascript:`/`data:` URLs.
 */
export function isAllowedAppNavigationUrl(rawUrl: unknown, opts: AppNavigationOptions): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    if (!opts.isDev || !opts.devOrigin) return false;
    try {
      const devUrl = new URL(opts.devOrigin);
      if (devUrl.protocol !== "http:" && devUrl.protocol !== "https:") return false;
      return parsed.origin === devUrl.origin;
    } catch {
      return false;
    }
  }

  if (parsed.protocol === "file:") {
    if (!opts.allowedFileRoot) return false;
    let normalizedRoot: string;
    try {
      const rootUrl = new URL(opts.allowedFileRoot);
      if (rootUrl.protocol !== "file:") return false;
      normalizedRoot = rootUrl.href.endsWith("/") ? rootUrl.href : `${rootUrl.href}/`;
    } catch {
      return false;
    }
    // Reject encoded traversal before/after URL resolution.
    if (/(?:^|\/)\.\.(?:\/|$)/i.test(decodeURIComponent(parsed.pathname))) {
      return false;
    }
    const cleanFileUrl = new URL(parsed.href);
    cleanFileUrl.search = "";
    cleanFileUrl.hash = "";
    const baseHref = cleanFileUrl.href;
    if (!baseHref.startsWith(normalizedRoot)) return false;
    return (
      parsed.pathname.endsWith("/control.html") ||
      parsed.pathname.endsWith("/overlay.html") ||
      parsed.pathname.endsWith("/index.html")
    );
  }

  return false;
}

/**
 * Builds an Electron renderer Content-Security-Policy header value.
 * Production mode omits `'unsafe-eval'` while allowing `'wasm-unsafe-eval'`, `blob:`
 * WebWorkers for local Whisper, and HuggingFace model downloads.
 */
export function buildContentSecurityPolicy(isDev: boolean, devOrigin?: string): string {
  const safeDevOrigin =
    isDev && devOrigin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(devOrigin)
      ? devOrigin
      : "";
  const wsDevOrigin = safeDevOrigin ? safeDevOrigin.replace(/^http/i, "ws") : "";

  const scriptSrc = isDev
    ? [
        "'self'",
        "'unsafe-inline'",
        "'wasm-unsafe-eval'",
        safeDevOrigin || "http://localhost:* http://127.0.0.1:*",
      ].join(" ")
    : "'self' 'wasm-unsafe-eval'";

  const styleSrc = isDev
    ? [
        "'self'",
        "'unsafe-inline'",
        safeDevOrigin || "http://localhost:* http://127.0.0.1:*",
      ].join(" ")
    : "'self' 'unsafe-inline'";

  const connectSrc = [
    "'self'",
    ...(isDev
      ? [
          safeDevOrigin || "http://localhost:* http://127.0.0.1:*",
          wsDevOrigin || "ws://localhost:* ws://127.0.0.1:*",
        ]
      : []),
    "https://huggingface.co",
    "https://*.huggingface.co",
    "https://*.hf.co",
    "blob:",
    "data:",
  ].join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    `connect-src ${connectSrc}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export interface ValidatedCvBufferPayload {
  fileName: string;
  data: Uint8Array;
  mimeType?: string;
}

/** Validates drag-and-drop / buffer CV extraction IPC payloads. */
export function validateCvBufferPayload(input: unknown): ValidatedCvBufferPayload {
  if (!isPlainObject(input)) {
    throw new Error("Invalid document payload.");
  }
  const rawName = typeof input.fileName === "string" ? input.fileName.trim() : "";
  const safeName = rawName.split(/[/\\]/).pop()?.trim() ?? "";
  if (!safeName || safeName.length > 260) {
    throw new Error("Invalid document filename.");
  }

  let data: Uint8Array;
  if (input.data instanceof Uint8Array) {
    data = input.data;
  } else if (input.data instanceof ArrayBuffer) {
    data = new Uint8Array(input.data);
  } else if (ArrayBuffer.isView(input.data)) {
    data = new Uint8Array(input.data.buffer, input.data.byteOffset, input.data.byteLength);
  } else {
    throw new Error("Invalid document byte buffer.");
  }

  if (data.byteLength === 0) {
    throw new Error("The selected document is empty.");
  }
  if (data.byteLength > 10 * 1024 * 1024) {
    throw new Error("Document exceeds the 10 MB local import limit.");
  }

  const mimeType =
    typeof input.mimeType === "string" && input.mimeType.length <= 160
      ? input.mimeType.trim()
      : undefined;

  return { fileName: safeName, data, mimeType };
}

export interface ValidatedPreserveOriginalPayload {
  stagingId?: string;
  fileName: string;
  format: "pdf" | "docx" | "txt";
  data?: Uint8Array;
}

/** Validates original CV binary preservation payloads (Control window only). */
export function validatePreserveOriginalPayload(input: unknown): ValidatedPreserveOriginalPayload {
  if (!isPlainObject(input)) {
    throw new Error("Invalid original document payload.");
  }
  const clean = stripDangerousKeys(input);
  const rawName = typeof clean.fileName === "string" ? clean.fileName.trim() : "";
  const safeName = rawName.split(/[/\\]/).pop()?.trim() ?? "";
  if (!safeName || safeName.length > 260) {
    throw new Error("Invalid original document filename.");
  }
  const format =
    clean.format === "pdf" || clean.format === "docx" || clean.format === "txt"
      ? clean.format
      : null;
  if (!format) {
    throw new Error("Unsupported original document format.");
  }
  const stagingId =
    typeof clean.stagingId === "string" && clean.stagingId.trim()
      ? clean.stagingId.trim().slice(0, 128)
      : undefined;

  let data: Uint8Array | undefined;
  if (clean.data !== undefined) {
    if (clean.data instanceof Uint8Array) {
      data = clean.data;
    } else if (clean.data instanceof ArrayBuffer) {
      data = new Uint8Array(clean.data);
    } else if (ArrayBuffer.isView(clean.data)) {
      data = new Uint8Array(clean.data.buffer, clean.data.byteOffset, clean.data.byteLength);
    } else {
      throw new Error("Invalid original document byte buffer.");
    }
    if (data.byteLength === 0 || data.byteLength > 10 * 1024 * 1024) {
      throw new Error("Original document size is invalid or exceeds 10 MB.");
    }
  }

  if (!stagingId && !data) {
    throw new Error("Missing original document buffer or staging handle.");
  }

  return { stagingId, fileName: safeName, format, data };
}

export interface ValidatedOpenOriginalPayload {
  storedFileId?: string;
  fileName: string;
  format: "pdf" | "docx" | "txt";
  fallbackExcerpt?: string;
  openExternally?: boolean;
}

/** Validates original CV open/view payloads (prevents path traversal). */
export function validateOpenOriginalPayload(input: unknown): ValidatedOpenOriginalPayload {
  if (!isPlainObject(input)) {
    throw new Error("Invalid open original document payload.");
  }
  const clean = stripDangerousKeys(input);
  const rawName = typeof clean.fileName === "string" ? clean.fileName.trim() : "";
  const safeName = rawName.split(/[/\\]/).pop()?.trim() ?? "resume";
  const format =
    clean.format === "pdf" || clean.format === "docx" || clean.format === "txt"
      ? clean.format
      : "pdf";
  const rawStoredId = typeof clean.storedFileId === "string" ? clean.storedFileId.trim() : "";
  if (
    rawStoredId &&
    (rawStoredId.length > 160 ||
      rawStoredId.includes("/") ||
      rawStoredId.includes("\\") ||
      rawStoredId.includes("..") ||
      !/^[a-zA-Z0-9._-]+$/.test(rawStoredId))
  ) {
    throw new Error("Invalid stored original document identifier.");
  }
  const fallbackExcerpt =
    typeof clean.fallbackExcerpt === "string" ? clean.fallbackExcerpt.slice(0, 150_000) : undefined;
  return {
    ...(rawStoredId ? { storedFileId: rawStoredId } : {}),
    fileName: safeName.slice(0, 200),
    format,
    fallbackExcerpt,
    openExternally: asBoolean(clean.openExternally),
  };
}

export function validateStoredOriginalId(input: unknown): string {
  if (typeof input !== "string") {
    throw new Error("Invalid original document identifier.");
  }
  const trimmed = input.trim();
  if (
    !trimmed ||
    trimmed.length > 160 ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    !/^[a-zA-Z0-9._-]+$/.test(trimmed)
  ) {
    throw new Error("Invalid original document identifier.");
  }
  return trimmed;
}

export interface ValidatedCareerWorkflowPayload {
  requestId: string;
  workflowId: CareerWorkflowId;
  activeResumeMarkdown?: string;
  jobDescriptionText?: string;
  targetRole?: string;
  targetCompany?: string;
  targetCountryOrMarket?: string;
  userInstructions?: string;
  extraInput?: string;
  targetVersionId?: string;
  targetVersionName?: string;
  refinementScope?: RefinementScope;
  userConfirmedExternalSend?: boolean;
}

/** Validates Career Intelligence workflow IPC requests. */
export function validateCareerWorkflowPayload(input: unknown): ValidatedCareerWorkflowPayload {
  if (!isPlainObject(input)) {
    throw new Error("Invalid career workflow payload.");
  }
  const clean = stripDangerousKeys(input);
  const requestId = asBoundedString(clean.requestId, 128)?.trim();
  if (!requestId) {
    throw new Error("Missing workflow requestId.");
  }
  const workflowId = asBoundedString(clean.workflowId, 80)?.trim() as CareerWorkflowId | undefined;
  if (!workflowId || !Object.prototype.hasOwnProperty.call(CAREER_WORKFLOW_CATALOG, workflowId)) {
    throw new Error("Unknown career workflow identifier.");
  }

  const checkOptionalText = (key: string, maxLen: number): string | undefined => {
    const val = clean[key];
    if (val === undefined) return undefined;
    if (typeof val !== "string" || val.length > maxLen) {
      throw new Error(`Invalid or oversized career workflow field: ${key}.`);
    }
    return val;
  };

  const rawScope = checkOptionalText("refinementScope", 32);
  const refinementScope: RefinementScope | undefined =
    rawScope === "full" ||
    rawScope === "summary" ||
    rawScope === "experience" ||
    rawScope === "skills" ||
    rawScope === "section"
      ? rawScope
      : undefined;

  return {
    requestId,
    workflowId,
    activeResumeMarkdown: checkOptionalText("activeResumeMarkdown", 80_000),
    jobDescriptionText: checkOptionalText("jobDescriptionText", 30_000),
    targetRole: checkOptionalText("targetRole", 180),
    targetCompany: checkOptionalText("targetCompany", 160),
    targetCountryOrMarket: checkOptionalText("targetCountryOrMarket", 120),
    userInstructions: checkOptionalText("userInstructions", 4_000),
    extraInput: checkOptionalText("extraInput", 40_000),
    targetVersionId: checkOptionalText("targetVersionId", 140),
    targetVersionName: checkOptionalText("targetVersionName", 160),
    refinementScope,
    userConfirmedExternalSend: asBoolean(clean.userConfirmedExternalSend),
  };
}

export interface ValidatedCareerExportPayload {
  suggestedName: string;
  content: string;
  format: "md" | "html" | "txt" | "json" | "pdf";
}

/** Validates file export requests from the Career Intelligence workspace. */
export function validateCareerExportPayload(input: unknown): ValidatedCareerExportPayload {
  if (!isPlainObject(input)) {
    throw new Error("Invalid export payload.");
  }
  const rawName = asBoundedString(input.suggestedName, 180)?.trim() || "eave-career-export";
  const safeName = rawName.split(/[/\\]/).pop()?.replace(/[^A-Za-z0-9._-]/g, "-") || "export";
  const format =
    input.format === "html" || input.format === "txt" || input.format === "json" || input.format === "pdf"
      ? input.format
      : "md";
  const content = asBoundedString(input.content, 8 * 1024 * 1024);
  if (content === undefined || content.length === 0) {
    throw new Error("Nothing to export.");
  }
  return { suggestedName: safeName, content, format };
}

/**
 * Strictly validates an incoming `career:save` IPC payload before normalization or disk write:
 * rejects non-objects, enforces the 8 MB raw payload bound up front, strips dangerous keys,
 * checks full `CareerProfile` (v1) or `MasterProfile` (v2) schema structure, and rejects secrets.
 */
export function validateCareerProfileSavePayload(input: unknown): CareerProfileUnion {
  if (!isPlainObject(input)) {
    throw new Error("Invalid career profile payload.");
  }
  assertRawCareerPayloadWithinLimit(input, MAX_CAREER_JSON_BYTES);
  const stripped = stripDangerousKeys(input);
  assertCareerProfileNoSecrets(stripped);

  // Try v1 validation first, then v2
  try {
    validateCareerRecordShape(stripped, { requireFullSchema: true });
    return stripped as unknown as CareerProfile;
  } catch {
    if (validateMasterProfile(stripped)) {
      return stripped as unknown as MasterProfile;
    }
    throw new Error("Invalid career profile payload structure (neither v1 nor v2).");
  }
}

export function validateInterviewConfigPayload(input: unknown): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new Error("Invalid interview configuration payload.");
  }
  assertRawCareerPayloadWithinLimit(input, 512_000);
  const stripped = stripDangerousKeys(input);
  assertCareerProfileNoSecrets(stripped);
  return stripped;
}

export function validateInterviewStartPayload(input: unknown): {
  requestId: string;
  configId?: string;
  inlineConfig?: Record<string, unknown>;
  conversationId: string;
  sessionGeneration: number;
  userConfirmedExternalSend?: boolean;
} {
  if (!isPlainObject(input)) {
    throw new Error("Invalid interview start request.");
  }
  const clean = stripDangerousKeys(input);
  const requestId = (asBoundedString(clean.requestId, 120) ?? "").trim();
  const conversationId = (asBoundedString(clean.conversationId, 120) ?? "").trim();
  if (!requestId || !conversationId) {
    throw new Error("Interview start requires requestId and conversationId.");
  }
  const sessionGeneration = validateSessionGeneration(clean.sessionGeneration);
  if (sessionGeneration === null) {
    throw new Error("Interview start requires a valid sessionGeneration.");
  }
  const configId = (asBoundedString(clean.configId, 80) ?? "").trim();
  const inlineConfig = isPlainObject(clean.inlineConfig)
    ? validateInterviewConfigPayload(clean.inlineConfig)
    : undefined;
  return {
    requestId,
    ...(configId ? { configId } : {}),
    ...(inlineConfig ? { inlineConfig } : {}),
    conversationId,
    sessionGeneration,
    ...(clean.userConfirmedExternalSend === true ? { userConfirmedExternalSend: true } : {}),
  };
}

export function validateInterviewSubmitPayload(input: unknown): {
  requestId: string;
  sessionId: string;
  answerText: string;
  submissionKey: string;
  inputSource: "manual" | "voice";
  sessionGeneration: number;
  userConfirmedExternalSend?: boolean;
} {
  if (!isPlainObject(input)) {
    throw new Error("Invalid interview answer submission.");
  }
  const clean = stripDangerousKeys(input);
  const requestId = (asBoundedString(clean.requestId, 120) ?? "").trim();
  const sessionId = (asBoundedString(clean.sessionId, 80) ?? "").trim();
  const submissionKey = (asBoundedString(clean.submissionKey, 160) ?? "").trim();
  const answerText = (asBoundedString(clean.answerText, 8_000) ?? "").trim();
  if (!requestId || !sessionId || !submissionKey || !answerText) {
    throw new Error("Missing required interview submission fields.");
  }
  const sessionGeneration = validateSessionGeneration(clean.sessionGeneration);
  if (sessionGeneration === null) {
    throw new Error("Interview submission requires a valid sessionGeneration.");
  }
  if (looksLikeSecretValue(answerText)) {
    throw new Error("Secrets or API keys cannot be submitted inside interview answers.");
  }
  return {
    requestId,
    sessionId,
    answerText,
    submissionKey,
    inputSource: clean.inputSource === "voice" ? "voice" : "manual",
    sessionGeneration,
    ...(clean.userConfirmedExternalSend === true ? { userConfirmedExternalSend: true } : {}),
  };
}

export function validateInterviewSessionActionPayload(input: unknown): {
  sessionId: string;
  sessionGeneration: number;
} {
  if (!isPlainObject(input)) {
    throw new Error("Invalid interview session action payload.");
  }
  const clean = stripDangerousKeys(input);
  const sessionId = (asBoundedString(clean.sessionId, 80) ?? "").trim();
  if (!sessionId) {
    throw new Error("Interview action requires a valid sessionId.");
  }
  const sessionGeneration = validateSessionGeneration(clean.sessionGeneration);
  if (sessionGeneration === null) {
    throw new Error("Interview action requires a valid sessionGeneration.");
  }
  return { sessionId, sessionGeneration };
}

export function validateInterviewEndPayload(input: unknown): {
  requestId: string;
  sessionId: string;
  sessionGeneration: number;
} {
  if (!isPlainObject(input)) {
    throw new Error("Invalid interview end payload.");
  }
  const clean = stripDangerousKeys(input);
  const requestId = (asBoundedString(clean.requestId, 120) ?? "").trim();
  const sessionId = (asBoundedString(clean.sessionId, 80) ?? "").trim();
  if (!requestId || !sessionId) {
    throw new Error("Interview end requires requestId and sessionId.");
  }
  const sessionGeneration = validateSessionGeneration(clean.sessionGeneration);
  if (sessionGeneration === null) {
    throw new Error("Interview end requires a valid sessionGeneration.");
  }
  return { requestId, sessionId, sessionGeneration };
}

export function validateLiveInterviewSessionRecordPayload(input: unknown): LiveInterviewSessionRecord {
  if (!isPlainObject(input)) {
    throw new Error("Invalid Live Interview session payload.");
  }
  assertRawCareerPayloadWithinLimit(input, 512_000);
  const stripped = stripDangerousKeys(input);
  assertCareerProfileNoSecrets(stripped);
  const normalized = normalizeLiveInterviewSessionRecord(stripped);
  if (!normalized) {
    throw new Error("Invalid or incomplete Live Interview session record.");
  }
  return normalized;
}

export function validateSessionRecordIdPayload(input: unknown): string {
  if (typeof input !== "string") {
    throw new Error("Invalid session identifier.");
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 80) {
    throw new Error("Invalid session identifier.");
  }
  return trimmed;
}

export function validateStagingIdPayload(input: unknown): string {
  if (typeof input !== "string") {
    throw new Error("Invalid staged document identifier.");
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 120 || !/^stg-[a-zA-Z0-9._-]+$/.test(trimmed)) {
    throw new Error("Invalid staged document identifier.");
  }
  return trimmed;
}

export function validateUnsavedCvDraftPayload(input: unknown): UnsavedCvDraftState {
  if (!isPlainObject(input)) {
    throw new Error("Invalid unsaved CV draft payload.");
  }
  assertRawCareerPayloadWithinLimit(input, 512_000);
  const clean = stripDangerousKeys(input);
  assertCareerProfileNoSecrets(clean);
  const draftId = (asBoundedString(clean.draftId, 120) ?? "").trim();
  const draftName = (asBoundedString(clean.draftName, 200) ?? "").trim() || "Untitled CV";
  const contentMarkdown = typeof clean.contentMarkdown === "string" ? clean.contentMarkdown : "";
  if (!draftId || !contentMarkdown.trim() || contentMarkdown.length > 250_000) {
    throw new Error("Invalid unsaved CV draft content.");
  }
  const baseUpdatedAt =
    typeof clean.baseUpdatedAt === "number" && Number.isFinite(clean.baseUpdatedAt)
      ? clean.baseUpdatedAt
      : 0;
  const savedAt =
    typeof clean.savedAt === "number" && Number.isFinite(clean.savedAt) && clean.savedAt > 0
      ? clean.savedAt
      : Date.now();
  return {
    draftId,
    draftName,
    contentMarkdown,
    baseUpdatedAt,
    savedAt,
  };
}

export function validateOptionalDraftIdPayload(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "string") {
    throw new Error("Invalid draft identifier.");
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 120) {
    throw new Error("Invalid draft identifier.");
  }
  return trimmed;
}

export function validatePendingCvImportPayload(input: unknown): PendingCvImportState {
  if (!isPlainObject(input)) {
    throw new Error("Invalid pending CV import payload.");
  }
  const clean = stripDangerousKeys(input);
  assertCareerProfileNoSecrets(clean);
  const fileName = (asBoundedString(clean.fileName, 260) ?? "").trim();
  const mode = clean.mode;
  if (!fileName || (mode !== "local" && mode !== "ai")) {
    throw new Error("Invalid pending CV import metadata.");
  }
  const savedAt =
    typeof clean.savedAt === "number" && Number.isFinite(clean.savedAt) && clean.savedAt > 0
      ? clean.savedAt
      : Date.now();
  const rawStagingId = asBoundedString(clean.stagingId, 120)?.trim();
  const stagingId =
    rawStagingId && /^stg-[a-zA-Z0-9._-]+$/.test(rawStagingId) ? rawStagingId : undefined;
  const format =
    clean.format === "pdf" || clean.format === "docx" || clean.format === "txt"
      ? clean.format
      : undefined;
  const sha256 = asBoundedString(clean.sha256, 128)?.trim() || undefined;
  const byteSize =
    typeof clean.byteSize === "number" &&
    Number.isFinite(clean.byteSize) &&
    clean.byteSize > 0 &&
    clean.byteSize <= 10 * 1024 * 1024
      ? Math.round(clean.byteSize)
      : undefined;
  return {
    fileName,
    mode,
    savedAt,
    ...(stagingId ? { stagingId } : {}),
    ...(format ? { format } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(byteSize ? { byteSize } : {}),
  };
}

export const CONVERSATION_MAX_TRANSCRIPT_TURNS = 50;
export const CONVERSATION_MAX_ANSWERS = 20;
export const CONVERSATION_MAX_ANSWER_CHARS = 16_000;
export const CONVERSATION_MAX_TURN_CHARS = 4_000;
export const CONVERSATION_MAX_QUESTION_CHARS = 2_000;

function scrubSecretText(text: string, maxChars: number): string {
  const sliced = text.slice(0, maxChars);
  const scrubbedLines = sliced
    .split(/\r?\n/)
    .map((line) => (looksLikeSecretValue(line) ? "[redacted credential]" : line));
  const joined = scrubbedLines.join("\n");
  return looksLikeSecretValue(joined) ? "[redacted credential]" : joined;
}

export function validatePersistedConversationPayload(
  input: unknown,
): PersistedConversationSnapshot {
  if (!isPlainObject(input)) {
    throw new Error("Invalid persisted conversation payload.");
  }
  const clean = stripDangerousKeys(input);
  const persona = clean.persona;
  if (persona === "interview") {
    throw new Error("Interview sessions cannot be saved to general conversation history.");
  }
  if (
    persona !== "meeting" &&
    persona !== "sales" &&
    persona !== "lecture" &&
    persona !== "coding" &&
    persona !== "custom"
  ) {
    throw new Error("Invalid conversation persona.");
  }

  const rawTranscript = Array.isArray(clean.transcript) ? clean.transcript : [];
  const transcript: TranscriptEntry[] = [];
  for (const item of rawTranscript.slice(-CONVERSATION_MAX_TRANSCRIPT_TURNS)) {
    if (!isPlainObject(item)) continue;
    const id = asBoundedString(item.id, 120)?.trim();
    const speaker = item.speaker;
    const rawText = typeof item.text === "string" ? item.text : "";
    const text = scrubSecretText(rawText, CONVERSATION_MAX_TURN_CHARS).trim();
    if (!id || (speaker !== "you" && speaker !== "them") || !text) continue;
    const ts =
      typeof item.ts === "number" && Number.isFinite(item.ts) && item.ts > 0
        ? item.ts
        : Date.now();
    const source = item.source === "live" || item.source === "manual" ? item.source : undefined;
    transcript.push({
      id,
      speaker,
      ...(source ? { source } : {}),
      text,
      ts,
      final: item.final !== false,
    });
  }

  const rawAnswers = Array.isArray(clean.previousAnswers) ? clean.previousAnswers : [];
  const previousAnswers: PersistedConversationAnswer[] = [];
  for (const item of rawAnswers.slice(-CONVERSATION_MAX_ANSWERS)) {
    if (!isPlainObject(item)) continue;
    const id = asBoundedString(item.id, 120)?.trim();
    const rawQuestion = typeof item.question === "string" ? item.question : "";
    const rawAnswerText = typeof item.text === "string" ? item.text : "";
    const question = scrubSecretText(rawQuestion, CONVERSATION_MAX_QUESTION_CHARS).trim();
    const text = scrubSecretText(rawAnswerText, CONVERSATION_MAX_ANSWER_CHARS).trim();
    if (!id || !text) continue;
    const providerLabel = (asBoundedString(item.providerLabel, 120) ?? "").trim();
    const durationMs =
      typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0
        ? item.durationMs
        : null;
    const createdAt =
      typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? item.createdAt
        : Date.now();
    const focusRole =
      item.focusRole === "user" || item.focusRole === "other" ? item.focusRole : undefined;
    const focusSource =
      item.focusSource === "live" || item.focusSource === "manual" ? item.focusSource : undefined;
    previousAnswers.push({
      id,
      question,
      text,
      providerLabel,
      durationMs,
      createdAt,
      ...(item.shorter === true ? { shorter: true } : {}),
      ...(focusRole ? { focusRole } : {}),
      ...(focusSource ? { focusSource } : {}),
    });
  }

  const lastQuestion =
    typeof clean.lastQuestion === "string"
      ? scrubSecretText(clean.lastQuestion, CONVERSATION_MAX_QUESTION_CHARS).trim()
      : "";
  const answer =
    typeof clean.answer === "string"
      ? scrubSecretText(clean.answer, CONVERSATION_MAX_ANSWER_CHARS)
      : "";
  const updatedAt =
    typeof clean.updatedAt === "number" && Number.isFinite(clean.updatedAt) && clean.updatedAt > 0
      ? clean.updatedAt
      : Date.now();

  return {
    version: 1,
    updatedAt,
    persona,
    transcript,
    previousAnswers,
    lastQuestion,
    answer,
  };
}

export const CONVERSATION_MAX_THREADS = 100;
export const CONVERSATION_MAX_MESSAGES_PER_THREAD = 200;

export function validateConversationThreadPayload(input: unknown): ConversationThread {
  if (!isPlainObject(input)) {
    throw new Error("Invalid conversation thread payload.");
  }
  const clean = stripDangerousKeys(input);
  const legacyBase = validatePersistedConversationPayload({
    ...clean,
    version: 1,
  });

  const idRaw = asBoundedString(clean.id, 120)?.trim();
  const id = idRaw && /^[a-zA-Z0-9_-]{1,120}$/.test(idRaw) ? idRaw : `thread-${Date.now()}`;

  const rawMessages = Array.isArray(clean.messages) ? clean.messages : [];
  const messages: ConversationMessage[] = [];
  for (const item of rawMessages.slice(-CONVERSATION_MAX_MESSAGES_PER_THREAD)) {
    if (!isPlainObject(item)) continue;
    const msgId = asBoundedString(item.id, 120)?.trim();
    const role = item.role;
    const rawText = typeof item.text === "string" ? item.text : "";
    const text = scrubSecretText(rawText, CONVERSATION_MAX_ANSWER_CHARS).trim();
    if (!msgId || (role !== "user" && role !== "assistant") || !text) continue;
    const createdAt =
      typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? item.createdAt
        : Date.now();
    const providerLabel = asBoundedString(item.providerLabel, 120)?.trim();
    const durationMs =
      typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0
        ? item.durationMs
        : undefined;
    const source = item.source === "live" || item.source === "manual" ? item.source : undefined;
    const rawDrafts = Array.isArray(item.drafts) ? item.drafts : [];
    const drafts: AnswerDraft[] = [];
    for (const d of rawDrafts.slice(-8)) {
      if (!isPlainObject(d)) continue;
      const dId = asBoundedString(d.id, 120)?.trim();
      const dText =
        typeof d.text === "string" ? scrubSecretText(d.text, CONVERSATION_MAX_ANSWER_CHARS).trim() : "";
      if (!dId || !dText) continue;
      const action =
        d.action === "shorter" || d.action === "regenerate" || d.action === "answer"
          ? d.action
          : "answer";
      const dCreatedAt =
        typeof d.createdAt === "number" && Number.isFinite(d.createdAt) && d.createdAt > 0
          ? d.createdAt
          : createdAt;
      const dDur =
        typeof d.durationMs === "number" && Number.isFinite(d.durationMs) && d.durationMs >= 0
          ? d.durationMs
          : null;
      const dProv = asBoundedString(d.providerLabel, 120)?.trim();
      drafts.push({
        id: dId,
        action,
        text: dText,
        ...(dProv ? { providerLabel: dProv } : {}),
        durationMs: dDur,
        createdAt: dCreatedAt,
      });
    }
    messages.push({
      id: msgId,
      role,
      text,
      createdAt,
      ...(providerLabel ? { providerLabel } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(item.shorter === true ? { shorter: true } : {}),
      ...(source ? { source } : {}),
      ...(drafts.length > 0 ? { drafts } : {}),
    });
  }

  const normalizedMessages =
    messages.length > 0 ? messages : buildMessagesFromLegacySnapshot(legacyBase);

  const firstUserText =
    normalizedMessages.find((m) => m.role === "user")?.text ||
    legacyBase.lastQuestion ||
    legacyBase.transcript[0]?.text ||
    "";
  const rawTitle = asBoundedString(clean.title, 120)?.trim() ?? "";
  const safeTitle = scrubSecretText(rawTitle, 120).trim();
  const titleAutoGenerated =
    typeof clean.titleAutoGenerated === "boolean" ? clean.titleAutoGenerated : !safeTitle;
  const title = safeTitle || deriveConversationTitle(firstUserText);

  const createdAt =
    typeof clean.createdAt === "number" && Number.isFinite(clean.createdAt) && clean.createdAt > 0
      ? clean.createdAt
      : normalizedMessages[0]?.createdAt ?? legacyBase.updatedAt;

  return {
    version: 2,
    id,
    title,
    titleAutoGenerated,
    pinned: clean.pinned === true,
    persona: legacyBase.persona,
    createdAt,
    updatedAt: legacyBase.updatedAt,
    messages: normalizedMessages,
    transcript: legacyBase.transcript,
    previousAnswers: legacyBase.previousAnswers,
    lastQuestion: legacyBase.lastQuestion,
    answer: legacyBase.answer,
  };
}

export function validatePersistedConversationStore(
  input: unknown,
): PersistedConversationStore {
  if (!isPlainObject(input)) {
    throw new Error("Invalid persisted conversation store.");
  }
  const clean = stripDangerousKeys(input);
  if (clean.version === 1 || (!Array.isArray(clean.threads) && clean.persona !== undefined)) {
    const legacy = validatePersistedConversationPayload(clean);
    const hasData =
      legacy.transcript.length > 0 ||
      legacy.previousAnswers.length > 0 ||
      legacy.answer.trim().length > 0 ||
      legacy.lastQuestion.trim().length > 0;
    if (!hasData) {
      return { version: 2, activeThreadId: null, threads: [] };
    }
    const migrated = migrateV1SnapshotToThread(legacy);
    return {
      version: 2,
      activeThreadId: migrated.id,
      threads: [migrated],
    };
  }

  const rawThreads = Array.isArray(clean.threads) ? clean.threads : [];
  const threads: ConversationThread[] = [];
  const seenIds = new Set<string>();
  for (const item of rawThreads.slice(0, CONVERSATION_MAX_THREADS)) {
    try {
      const validated = validateConversationThreadPayload(item);
      if (!seenIds.has(validated.id)) {
        seenIds.add(validated.id);
        threads.push(validated);
      }
    } catch {
      // Skip malformed individual thread instead of failing whole store recovery
    }
  }
  const rawActive = asBoundedString(clean.activeThreadId, 120)?.trim() || null;
  const activeThreadId = rawActive && seenIds.has(rawActive) ? rawActive : threads[0]?.id ?? null;
  return {
    version: 2,
    activeThreadId,
    threads,
  };
}

const MAX_LOCAL_WHISPER_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_TTS_CHUNK_CHARS = 4096;

export function validateWhisperModelId(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return isSupportedWhisperModelId(trimmed) ? trimmed : null;
}

export function validateLocalWhisperTranscribeRequest(
  input: unknown,
): (Omit<WhisperTranscribeRequest, "audio"> & { audio: Uint8Array }) | null {
  if (!isPlainObject(input)) return null;
  const model = validateWhisperModelId(input.model);
  if (!model) return null;
  if (typeof input.language !== "string" || input.language.length > 32) return null;

  let bytes: Uint8Array | null = null;
  if (input.audio instanceof Float32Array) {
    bytes = new Uint8Array(
      input.audio.buffer.slice(input.audio.byteOffset, input.audio.byteOffset + input.audio.byteLength),
    );
  } else if (input.audio instanceof Uint8Array) {
    bytes = input.audio.slice();
  } else if (input.audio instanceof ArrayBuffer) {
    bytes = new Uint8Array(input.audio.slice(0));
  } else if (ArrayBuffer.isView(input.audio)) {
    const view = input.audio;
    bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
  }
  if (
    !bytes ||
    bytes.byteLength < 4 ||
    bytes.byteLength % 4 !== 0 ||
    bytes.byteLength > MAX_LOCAL_WHISPER_AUDIO_BYTES
  ) {
    return null;
  }

  let requestId: string | undefined;
  if (input.requestId !== undefined) {
    const trimmed = asBoundedString(input.requestId, 128)?.trim();
    if (!trimmed) return null;
    requestId = trimmed;
  }

  let sessionGeneration: number | undefined;
  if (input.sessionGeneration !== undefined) {
    const validGen = validateSessionGeneration(input.sessionGeneration);
    if (validGen === null) return null;
    sessionGeneration = validGen;
  }

  return {
    model,
    language: input.language.trim() || "auto",
    audio: bytes,
    ...(requestId !== undefined ? { requestId } : {}),
    ...(sessionGeneration !== undefined ? { sessionGeneration } : {}),
  };
}

export function validateTtsSpeakChunkRequest(input: unknown): TtsSpeakChunkRequest | null {
  if (!isPlainObject(input)) return null;
  const requestId = asBoundedString(input.requestId, 128)?.trim();
  const text = asBoundedString(input.text, MAX_TTS_CHUNK_CHARS)?.trim();
  if (!requestId || !text) return null;
  const rate =
    typeof input.rate === "number" && Number.isFinite(input.rate)
      ? Math.max(0.5, Math.min(2.0, input.rate))
      : 1.0;
  const pitch =
    typeof input.pitch === "number" && Number.isFinite(input.pitch)
      ? Math.max(0.75, Math.min(1.25, input.pitch))
      : 1.0;
  const volume =
    typeof input.volume === "number" && Number.isFinite(input.volume)
      ? Math.max(0.1, Math.min(1.0, input.volume))
      : 1.0;
  const voice =
    input.voice === undefined
      ? undefined
      : (asBoundedString(input.voice, 128)?.trim() ?? "");
  return {
    requestId,
    text,
    rate,
    pitch,
    volume,
    ...(voice ? { voice } : {}),
  };
}

export function validateTtsKokoroSynthesizeRequest(
  input: unknown,
): TtsLocalNeuralSynthesizeRequest | null {
  if (!isPlainObject(input)) return null;
  const requestId = asBoundedString(input.requestId, 128)?.trim();
  const text = asBoundedString(input.text, MAX_TTS_CHUNK_CHARS)?.trim();
  const voice = asBoundedString(input.voice, 64)?.trim() || "af_heart";
  if (!requestId || !text) return null;
  const rate =
    typeof input.rate === "number" && Number.isFinite(input.rate)
      ? Math.max(0.5, Math.min(2.0, input.rate))
      : 1.0;
  return { requestId, text, voice, rate };
}

export function validateTtsCloudSynthesizeRequest(
  input: unknown,
): TtsCloudSynthesizeRequest | null {
  if (!isPlainObject(input)) return null;
  const requestId = asBoundedString(input.requestId, 128)?.trim();
  const text = asBoundedString(input.text, MAX_TTS_CHUNK_CHARS)?.trim();
  const provider: CloudTtsProviderId =
    input.provider === "gemini" || input.provider === "groq" || input.provider === "openai"
      ? input.provider
      : "openai";
  const defaultModel =
    provider === "gemini"
      ? "gemini-2.5-flash-preview-tts"
      : provider === "groq"
        ? "canopylabs/orpheus-v1-english"
        : "gpt-4o-mini-tts";
  const defaultVoice =
    provider === "gemini" ? "Kore" : provider === "groq" ? "autumn" : "coral";
  const model = asBoundedString(input.model, 128)?.trim() || defaultModel;
  const voice = asBoundedString(input.voice, 64)?.trim() || defaultVoice;
  if (!requestId || !text) return null;
  const rate =
    typeof input.rate === "number" && Number.isFinite(input.rate)
      ? Math.max(0.5, Math.min(2.0, input.rate))
      : 1.0;
  return {
    requestId,
    provider,
    text,
    model,
    voice,
    rate,
    ...(typeof input.userConfirmedExternalSend === "boolean"
      ? { userConfirmedExternalSend: input.userConfirmedExternalSend }
      : {}),
  };
}
