import type { OverlaySyncPayload } from "./ipc";
import type {
  BenchmarkRequest,
  ConversationRole,
  InputSource,
  LlmConversation,
  LlmMessage,
  LlmProviderId,
  LlmRequest,
  LlmRequestAction,
  SettingsPatch,
  SttTranscribeRequest,
} from "./types";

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
  "behavior",
  "overlay",
  "capture",
  "appearance",
  "onboarding",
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

  if (out.stt !== undefined) {
    if (!isPlainObject(out.stt)) {
      delete out.stt;
    } else {
      const next: Record<string, unknown> = {};
      if (out.stt.provider === "local-whisper" || out.stt.provider === "openai" || out.stt.provider === "groq") {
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
      if (ollama !== undefined) next.ollamaBaseUrl = ollama;
      const custom = asBoundedString(out.endpoints.openaiCompatibleBaseUrl, 1024);
      if (custom !== undefined) next.openaiCompatibleBaseUrl = custom;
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

  return out as SettingsPatch;
}

export function isValidLlmProvider(value: unknown): value is LlmProviderId {
  return (
    value === "groq" ||
    value === "fireworks" ||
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
  if (!Array.isArray(input.providers) || input.providers.length === 0 || input.providers.length > 7) {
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

export function validateLlmRequest(input: unknown): LlmRequest | null {
  if (!isPlainObject(input)) return null;
  if (typeof input.requestId !== "string") return null;
  const requestId = input.requestId.trim();
  if (!requestId || requestId.length > 128) return null;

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

    const role: ConversationRole =
      validatedRole ?? (validatedSpeaker === "you" ? "user" : "other");

    history.push({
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

  let totalConversationChars = focus.length + (previousAnswer?.length ?? 0);
  for (const item of history) {
    totalConversationChars += item.text.length;
    if (totalConversationChars > MAX_LLM_TOTAL_CONVERSATION_CHARS) {
      return null;
    }
  }

  return {
    requestId,
    history,
    focus,
    ...(focusRole !== undefined ? { focusRole } : {}),
    ...(focusSource !== undefined ? { focusSource } : {}),
    ...(action !== undefined ? { action } : {}),
    ...(input.shorter !== undefined ? { shorter: input.shorter } : {}),
    ...(previousAnswer !== undefined ? { previousAnswer } : {}),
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
  if (input.provider !== "openai" && input.provider !== "groq") return null;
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

  return {
    provider: input.provider,
    model: input.model,
    language: input.language,
    wav: wavBuffer,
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
  };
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
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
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
    `connect-src ${connectSrc}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
