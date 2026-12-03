import {
  LLM_DEFAULT_MODELS,
  LLM_MODEL_SUGGESTIONS,
  type ApiKeyProvider,
  type ApiKeyStatus,
  type LlmProviderId,
  type ModelInfo,
} from "./types";

export interface ProviderMetadata {
  id: LlmProviderId;
  name: string;
  shortName: string;
  description: string;
  websiteUrl?: string;
  apiKeyUrl?: string;
  apiKeyUrlLabel?: string;
  apiBaseUrl?: string;
  requiresApiKey: boolean;
  apiKeyProvider?: ApiKeyProvider;
  supportsStreaming: boolean;
  supportsModelDiscovery: boolean;
  /** True when streaming endpoints report token counts with stream_options / native metadata. */
  supportsStreamUsage: boolean | "unknown";
  defaultModel: string;
}

export const LLM_PROVIDER_ORDER: LlmProviderId[] = [
  "gemini",
  "groq",
  "fireworks",
  "anthropic",
  "openai",
  "ollama",
  "openai-compatible",
];

export const PROVIDER_CATALOG: Record<LlmProviderId, ProviderMetadata> = {
  groq: {
    id: "groq",
    name: "Groq",
    shortName: "Groq",
    description:
      "Low-latency cloud inference for open-weight models via OpenAI-compatible APIs (also powers Groq Cloud Whisper).",
    websiteUrl: "https://groq.com",
    apiKeyUrl: "https://console.groq.com/keys",
    apiKeyUrlLabel: "Groq Console",
    apiBaseUrl: "https://api.groq.com/openai/v1",
    requiresApiKey: true,
    apiKeyProvider: "groq",
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.groq,
  },
  fireworks: {
    id: "fireworks",
    name: "Fireworks AI",
    shortName: "Fireworks",
    description:
      "Fast serverless inference for open-weight chat and reasoning models using Fireworks model paths.",
    websiteUrl: "https://fireworks.ai",
    apiKeyUrl: "https://app.fireworks.ai",
    apiKeyUrlLabel: "Fireworks AI Dashboard",
    apiBaseUrl: "https://api.fireworks.ai/inference/v1",
    requiresApiKey: true,
    apiKeyProvider: "fireworks",
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.fireworks,
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    shortName: "Gemini",
    description:
      "Fast multimodal and text generation models through the Google Gemini API.",
    websiteUrl: "https://ai.google.dev",
    apiKeyUrl: "https://aistudio.google.com/apikey",
    apiKeyUrlLabel: "Google AI Studio",
    requiresApiKey: true,
    apiKeyProvider: "gemini",
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.gemini,
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic (Claude)",
    shortName: "Anthropic",
    description:
      "Claude models via the official Anthropic Messages API with streaming and token usage reporting.",
    websiteUrl: "https://www.anthropic.com",
    apiKeyUrl: "https://console.anthropic.com/settings/keys",
    apiKeyUrlLabel: "Anthropic Console",
    requiresApiKey: true,
    apiKeyProvider: "anthropic",
    supportsStreaming: true,
    supportsModelDiscovery: false,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.anthropic,
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    shortName: "OpenAI",
    description:
      "GPT and o-series models via OpenAI Chat Completions (also powers OpenAI Cloud Whisper).",
    websiteUrl: "https://platform.openai.com",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    apiKeyUrlLabel: "OpenAI Platform",
    apiBaseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    apiKeyProvider: "openai",
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.openai,
  },
  ollama: {
    id: "ollama",
    name: "Ollama (Local)",
    shortName: "Ollama",
    description:
      "Runs open-weight models locally on your machine with zero cloud API key required.",
    websiteUrl: "https://ollama.com",
    apiBaseUrl: "http://localhost:11434",
    requiresApiKey: false,
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.ollama,
  },
  "openai-compatible": {
    id: "openai-compatible",
    name: "OpenAI-compatible endpoint",
    shortName: "Custom",
    description:
      "Any custom OpenAI-compatible Chat Completions URL (OpenRouter, LiteLLM, LM Studio, vLLM).",
    requiresApiKey: false,
    apiKeyProvider: "openai-compatible",
    supportsStreaming: true,
    supportsModelDiscovery: false,
    supportsStreamUsage: "unknown",
    defaultModel: LLM_DEFAULT_MODELS["openai-compatible"],
  },
};

export function formatModelDisplayName(provider: LlmProviderId, modelId: string): string {
  const clean = modelId.trim();
  if (!clean) return "Default model";
  if (provider === "fireworks") {
    const short = clean.replace(/^accounts\/[^/]+\/models\//, "");
    return short || clean;
  }
  if (provider === "gemini") {
    return clean.replace(/^models\//, "");
  }
  return clean;
}

export function getFallbackModels(provider: LlmProviderId): ModelInfo[] {
  return (LLM_MODEL_SUGGESTIONS[provider] ?? []).map((id) => ({
    id,
    displayName: formatModelDisplayName(provider, id),
    supportsStreaming: true,
    contextWindow: null,
  }));
}

export function getProviderSelectedModel(
  llm: { provider: LlmProviderId; model: string; providerModels?: Partial<Record<LlmProviderId, string>> },
  provider: LlmProviderId,
): string {
  if (llm.provider === provider && llm.model.trim()) {
    return llm.model.trim();
  }
  const remembered = llm.providerModels?.[provider]?.trim();
  if (remembered) return remembered;
  return LLM_DEFAULT_MODELS[provider];
}

function isKnownLlmProviderId(v: unknown): v is LlmProviderId {
  return (
    v === "groq" ||
    v === "fireworks" ||
    v === "gemini" ||
    v === "anthropic" ||
    v === "openai" ||
    v === "ollama" ||
    v === "openai-compatible"
  );
}

/**
 * Resolves the exact provider and model for a dedicated connection test.
 * Strictly forbids falling back to the active provider when an explicit override
 * is provided but invalid.
 */
export function resolveConnectionTestTarget(
  llm: { provider: LlmProviderId; model: string; providerModels?: Partial<Record<LlmProviderId, string>> },
  rawProvider: unknown,
  rawModel?: unknown,
): { ok: true; provider: LlmProviderId; model: string } | { ok: false; message: string } {
  let provider: LlmProviderId;
  if (rawProvider === undefined) {
    provider = llm.provider;
  } else if (isKnownLlmProviderId(rawProvider)) {
    provider = rawProvider;
  } else {
    return {
      ok: false,
      message: "Invalid AI provider specified for connection test.",
    };
  }

  let model = "";
  if (rawModel !== undefined) {
    if (typeof rawModel !== "string" || rawModel.length > 256) {
      return {
        ok: false,
        message: `Invalid model identifier specified for ${PROVIDER_CATALOG[provider].name} connection test.`,
      };
    }
    model = rawModel.trim();
  }

  if (!model) {
    model = getProviderSelectedModel(llm, provider);
  }

  return { ok: true, provider, model };
}

export function isLlmProviderConfigured(
  provider: LlmProviderId,
  opts: {
    endpoints: { ollamaBaseUrl: string; openaiCompatibleBaseUrl: string };
    apiKeyStatus?: Record<ApiKeyProvider, ApiKeyStatus>;
    apiKeys?: Record<string, string>;
    model?: string;
  },
): boolean {
  const hasKey = (p: ApiKeyProvider): boolean => {
    if (opts.apiKeyStatus) return Boolean(opts.apiKeyStatus[p]?.configured);
    if (opts.apiKeys) return Boolean(opts.apiKeys[p]?.trim());
    return false;
  };

  switch (provider) {
    case "ollama":
      return opts.endpoints.ollamaBaseUrl.trim().length > 0;
    case "openai-compatible":
      return opts.endpoints.openaiCompatibleBaseUrl.trim().length > 0;
    case "groq":
      return hasKey("groq");
    case "fireworks":
      return hasKey("fireworks");
    case "gemini":
      return hasKey("gemini");
    case "anthropic":
      return hasKey("anthropic");
    case "openai":
      return hasKey("openai");
  }
}

const GROQ_NON_TEXT_RE = /(whisper|tts|playai|orpheus|guard|safeguard|prompt-guard|distil-whisper|audio)/i;

/**
 * Filters Groq `/openai/v1/models` items to text-generation chat models, preserving
 * exact model IDs and API-reported context_window when present.
 */
export function filterGroqTextModels(rawModels: unknown[]): ModelInfo[] {
  const seen = new Set<string>();
  const out: ModelInfo[] = [];

  for (const item of rawModels) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;
    if (obj.active === false) continue;
    if (GROQ_NON_TEXT_RE.test(id)) continue;

    seen.add(id);
    const contextWindow =
      typeof obj.context_window === "number" && Number.isFinite(obj.context_window) && obj.context_window > 0
        ? obj.context_window
        : null;
    const ownedBy = typeof obj.owned_by === "string" ? obj.owned_by : undefined;

    out.push({
      id,
      displayName: formatModelDisplayName("groq", id),
      supportsStreaming: true,
      contextWindow,
      ownedBy,
    });
  }

  return out;
}

const FIREWORKS_NON_TEXT_RE =
  /(whisper|embedding|embed|rerank|flux|stable-diffusion|sdxl|image|video|tts|stt|audio|controlnet|lora)/i;

/**
 * Filters Fireworks model catalog responses to text-generation serverless chat models.
 * Accepts both the control-plane `{ models: [...] }` schema and OpenAI `{ data: [...] }` schema.
 */
export function filterFireworksTextModels(rawPayload: unknown): ModelInfo[] {
  if (!rawPayload || typeof rawPayload !== "object") return [];
  const root = rawPayload as Record<string, unknown>;
  const list = Array.isArray(root.models)
    ? root.models
    : Array.isArray(root.data)
      ? root.data
      : [];

  const seen = new Set<string>();
  const out: ModelInfo[] = [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id =
      typeof obj.name === "string"
        ? obj.name.trim()
        : typeof obj.id === "string"
          ? obj.id.trim()
          : "";
    if (!id || seen.has(id)) continue;

    if (obj.chat === false) continue;
    if (obj.supportsServerless === false) continue;
    if (typeof obj.state === "string" && obj.state !== "READY") continue;
    if (FIREWORKS_NON_TEXT_RE.test(id)) continue;

    seen.add(id);
    const ctx =
      typeof obj.contextLength === "number" && Number.isFinite(obj.contextLength) && obj.contextLength > 0
        ? obj.contextLength
        : typeof obj.context_length === "number" && Number.isFinite(obj.context_length) && obj.context_length > 0
          ? obj.context_length
          : null;

    const maxOutputTokens =
      typeof obj.maxOutputTokens === "number" && Number.isFinite(obj.maxOutputTokens) && obj.maxOutputTokens > 0
        ? obj.maxOutputTokens
        : typeof obj.max_output_tokens === "number" && Number.isFinite(obj.max_output_tokens) && obj.max_output_tokens > 0
          ? obj.max_output_tokens
          : null;

    const apiDisplay =
      typeof obj.displayName === "string" && obj.displayName.trim()
        ? obj.displayName.trim()
        : formatModelDisplayName("fireworks", id);

    out.push({
      id,
      displayName: apiDisplay,
      supportsStreaming: true,
      contextWindow: ctx,
      ...(maxOutputTokens !== null ? { maxOutputTokens } : {}),
      ownedBy: typeof obj.owned_by === "string" ? obj.owned_by : undefined,
    });
  }

  return out;
}

const OPENAI_CHAT_INCLUDE_RE = /^(gpt-|o[134](-|$)|chatgpt-)/i;
const OPENAI_NON_CHAT_EXCLUDE_RE = /(audio|realtime|tts|whisper|image|embedding|moderation|search|transcribe|diarize)/i;

/**
 * Filters OpenAI `/v1/models` items to text chat/reasoning models.
 */
export function filterOpenAiTextModels(rawModels: unknown[]): ModelInfo[] {
  const seen = new Set<string>();
  const out: ModelInfo[] = [];

  for (const item of rawModels) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;
    if (!OPENAI_CHAT_INCLUDE_RE.test(id) || OPENAI_NON_CHAT_EXCLUDE_RE.test(id)) continue;

    seen.add(id);
    out.push({
      id,
      displayName: id,
      supportsStreaming: true,
      contextWindow: null,
      ownedBy: typeof obj.owned_by === "string" ? obj.owned_by : undefined,
    });
  }

  return out;
}
