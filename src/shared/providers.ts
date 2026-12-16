import {
  LLM_DEFAULT_MODELS,
  LLM_MODEL_SUGGESTIONS,
  type ApiKeyProvider,
  type ApiKeyStatus,
  type LlmProviderId,
  type ModelInfo,
} from "./types";

export type ProviderProtocolFamily = "anthropic" | "gemini" | "openai-compatible";
export type ProviderMessageFormat = "anthropic-messages" | "gemini-contents" | "openai-chat";
export type ProviderSystemInstructionMode =
  | "top-level-system"
  | "system-instruction"
  | "system-message";
export type ProviderOutputLimitParam =
  | "max_tokens"
  | "max_completion_tokens"
  | "maxOutputTokens";

export interface ProviderMessageOverheadSpec {
  systemWrapperTokens: number;
  perMessageTokens: number;
  replyPrimingTokens: number;
}

export interface ProviderCapabilities {
  protocolFamily: ProviderProtocolFamily;
  messageFormat: ProviderMessageFormat;
  systemInstructionMode: ProviderSystemInstructionMode;
  requiresStrictAlternation: boolean;
  supportsSystemInstructions: boolean;
  supportsStreaming: boolean;
  supportsCancellation: boolean;
  supportsModelDiscovery: boolean;
  supportsStreamUsage: boolean | "unknown";
  outputLimitParam: ProviderOutputLimitParam | "model-dependent";
  defaultFallbackContextWindow: number;
  messageOverhead: ProviderMessageOverheadSpec;
}

export interface KnownModelContextSpec {
  contextWindow: number;
  maxOutputTokens?: number;
}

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
  endpointField?: "ollamaBaseUrl" | "openaiCompatibleBaseUrl" | "nvidiaBaseUrl";
  supportsStreaming: boolean;
  supportsModelDiscovery: boolean;
  /** True when streaming endpoints report token counts with stream_options / native metadata. */
  supportsStreamUsage: boolean | "unknown";
  defaultModel: string;
  capabilities: ProviderCapabilities;
}

const DEFAULT_OPENAI_OVERHEAD: ProviderMessageOverheadSpec = {
  systemWrapperTokens: 4,
  perMessageTokens: 4,
  replyPrimingTokens: 3,
};

export const NVIDIA_NIM_DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1";

export const LLM_PROVIDER_ORDER: LlmProviderId[] = [
  "gemini",
  "groq",
  "fireworks",
  "nvidia",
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
    capabilities: {
      protocolFamily: "openai-compatible",
      messageFormat: "openai-chat",
      systemInstructionMode: "system-message",
      requiresStrictAlternation: false,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: true,
      supportsStreamUsage: true,
      outputLimitParam: "max_tokens",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: DEFAULT_OPENAI_OVERHEAD,
    },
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
    capabilities: {
      protocolFamily: "openai-compatible",
      messageFormat: "openai-chat",
      systemInstructionMode: "system-message",
      requiresStrictAlternation: false,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: true,
      supportsStreamUsage: true,
      outputLimitParam: "max_tokens",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: DEFAULT_OPENAI_OVERHEAD,
    },
  },
  nvidia: {
    id: "nvidia",
    name: "NVIDIA NIM",
    shortName: "NVIDIA NIM",
    description:
      "NVIDIA-hosted open-weight chat, reasoning, and multimodal models via build.nvidia.com (OpenAI-compatible; free developer tier subject to rate limits).",
    websiteUrl: "https://build.nvidia.com/",
    apiKeyUrl: "https://build.nvidia.com/settings/api-keys",
    apiKeyUrlLabel: "NVIDIA Build",
    apiBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL,
    requiresApiKey: true,
    apiKeyProvider: "nvidia",
    endpointField: "nvidiaBaseUrl",
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.nvidia,
    capabilities: {
      protocolFamily: "openai-compatible",
      messageFormat: "openai-chat",
      systemInstructionMode: "system-message",
      requiresStrictAlternation: false,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: true,
      supportsStreamUsage: true,
      outputLimitParam: "max_tokens",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: DEFAULT_OPENAI_OVERHEAD,
    },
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
    capabilities: {
      protocolFamily: "gemini",
      messageFormat: "gemini-contents",
      systemInstructionMode: "system-instruction",
      requiresStrictAlternation: true,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: true,
      supportsStreamUsage: true,
      outputLimitParam: "maxOutputTokens",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: { systemWrapperTokens: 6, perMessageTokens: 5, replyPrimingTokens: 3 },
    },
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
    capabilities: {
      protocolFamily: "anthropic",
      messageFormat: "anthropic-messages",
      systemInstructionMode: "top-level-system",
      requiresStrictAlternation: true,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: false,
      supportsStreamUsage: true,
      outputLimitParam: "max_tokens",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: { systemWrapperTokens: 8, perMessageTokens: 6, replyPrimingTokens: 4 },
    },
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
    capabilities: {
      protocolFamily: "openai-compatible",
      messageFormat: "openai-chat",
      systemInstructionMode: "system-message",
      requiresStrictAlternation: false,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: true,
      supportsStreamUsage: true,
      outputLimitParam: "model-dependent",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: DEFAULT_OPENAI_OVERHEAD,
    },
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
    endpointField: "ollamaBaseUrl",
    supportsStreaming: true,
    supportsModelDiscovery: true,
    supportsStreamUsage: true,
    defaultModel: LLM_DEFAULT_MODELS.ollama,
    capabilities: {
      protocolFamily: "openai-compatible",
      messageFormat: "openai-chat",
      systemInstructionMode: "system-message",
      requiresStrictAlternation: false,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: true,
      supportsStreamUsage: true,
      outputLimitParam: "max_tokens",
      defaultFallbackContextWindow: 4_096,
      messageOverhead: DEFAULT_OPENAI_OVERHEAD,
    },
  },
  "openai-compatible": {
    id: "openai-compatible",
    name: "OpenAI-compatible endpoint",
    shortName: "Custom",
    description:
      "Any custom OpenAI-compatible Chat Completions URL (OpenRouter, LiteLLM, LM Studio, vLLM).",
    requiresApiKey: false,
    apiKeyProvider: "openai-compatible",
    endpointField: "openaiCompatibleBaseUrl",
    supportsStreaming: true,
    supportsModelDiscovery: false,
    supportsStreamUsage: "unknown",
    defaultModel: LLM_DEFAULT_MODELS["openai-compatible"],
    capabilities: {
      protocolFamily: "openai-compatible",
      messageFormat: "openai-chat",
      systemInstructionMode: "system-message",
      requiresStrictAlternation: false,
      supportsSystemInstructions: true,
      supportsStreaming: true,
      supportsCancellation: true,
      supportsModelDiscovery: false,
      supportsStreamUsage: "unknown",
      outputLimitParam: "max_tokens",
      defaultFallbackContextWindow: 8_192,
      messageOverhead: DEFAULT_OPENAI_OVERHEAD,
    },
  },
};

/**
 * Vendor-documented context windows for well-known built-in model IDs only.
 * Never guesses limits for custom, Ollama, or unverified model IDs.
 */
const DOCUMENTED_MODEL_CONTEXT_WINDOWS: Partial<
  Record<LlmProviderId, Record<string, KnownModelContextSpec>>
> = {
  anthropic: {
    "claude-sonnet-4-5-20250929": { contextWindow: 200_000 },
    "claude-haiku-4-5-20251001": { contextWindow: 200_000 },
    "claude-opus-4-5-20251101": { contextWindow: 200_000 },
  },
  openai: {
    "gpt-4o-mini": { contextWindow: 128_000, maxOutputTokens: 16_384 },
    "gpt-4o": { contextWindow: 128_000, maxOutputTokens: 16_384 },
    "o4-mini": { contextWindow: 200_000 },
  },
  gemini: {
    "gemini-2.5-flash": { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
    "gemini-2.5-flash-lite": { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
    "gemini-2.5-pro": { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  },
  nvidia: {
    "moonshotai/kimi-k3.1-pro": { contextWindow: 1_048_576 },
    "qwen/qwen4-35b-a3b": { contextWindow: 1_048_576 },
  },
};

/** Returns the declarative capability specification for a provider. */
export function getProviderCapabilities(provider: LlmProviderId): ProviderCapabilities {
  return PROVIDER_CATALOG[provider].capabilities;
}

/**
 * Resolves a vendor-documented context window only for known built-in models.
 * Returns null for custom endpoints, Ollama, or unrecognized model IDs.
 */
export function getDocumentedModelContextSpec(
  provider: LlmProviderId,
  modelId: string | undefined | null,
): KnownModelContextSpec | null {
  const raw = (modelId ?? "").trim();
  if (!raw) return null;
  const normalized = provider === "gemini" ? raw.replace(/^models\//, "") : raw;
  return DOCUMENTED_MODEL_CONTEXT_WINDOWS[provider]?.[normalized] ?? null;
}

/** Resolves the token-limit parameter name for a provider and selected model. */
export function resolveProviderOutputLimitParam(
  provider: LlmProviderId,
  model: string,
): ProviderOutputLimitParam {
  const cap = getProviderCapabilities(provider);
  if (cap.outputLimitParam !== "model-dependent") {
    return cap.outputLimitParam;
  }
  return provider === "openai" && /^o[134](-|$)/i.test(model.trim())
    ? "max_completion_tokens"
    : "max_tokens";
}

const REASONING_MODEL_ID_RE =
  /(reasoning|reasoner|thinking|\bdeepseek-r\d|\bo[134](-|$)|nemotron-3|qwen4|kimi-k\d|glm-5|step-5|minimax-m3|inkling)/i;

/**
 * Returns true when a model emits internal reasoning tokens (`reasoning_content` /
 * `thinking`) that share `max_tokens` with the visible final answer.
 */
export function isLikelyReasoningModel(
  _provider: LlmProviderId,
  modelId: string,
  modelInfo?: ModelInfo | null,
): boolean {
  if (modelInfo?.supportsReasoning === true) return true;
  if (modelInfo?.supportsReasoning === false) return false;
  const clean = modelId.trim().toLowerCase();
  if (!clean) return false;
  return REASONING_MODEL_ID_RE.test(clean);
}

/**
 * Resolves a safe live-response output token budget.
 * Reasoning models share `max_tokens` between internal thinking and final answer tokens,
 * so a 1024 cap causes zero visible answer tokens on moderately complex prompts.
 */
export function resolveLiveOutputTokenBudget(
  provider: LlmProviderId,
  modelId: string,
  modelInfo?: ModelInfo | null,
  defaultTokens = 1_024,
): number {
  if (!isLikelyReasoningModel(provider, modelId, modelInfo)) {
    return defaultTokens;
  }
  const knownContextWindow =
    (typeof modelInfo?.contextWindow === "number" && modelInfo.contextWindow > 0
      ? modelInfo.contextWindow
      : null) ??
    getDocumentedModelContextSpec(provider, modelId)?.contextWindow ??
    getProviderCapabilities(provider).defaultFallbackContextWindow;

  if (knownContextWindow >= 16_384) {
    return Math.max(defaultTokens, 4_096);
  }
  return Math.max(defaultTokens, 3_072);
}

export function formatModelDisplayName(provider: LlmProviderId, modelId: string): string {
  const clean = modelId.trim();
  if (!clean) return "Default model";
  if (provider === "fireworks") {
    const short = clean.replace(/^accounts\/[^/]+\/models\//, "");
    return short || clean;
  }
  if (provider === "nvidia") {
    const slash = clean.indexOf("/");
    if (slash > 0 && slash < clean.length - 1) {
      const owner = clean.slice(0, slash);
      const model = clean.slice(slash + 1);
      return `${model} (${owner})`;
    }
    return clean;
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
    v === "nvidia" ||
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
    endpoints: { ollamaBaseUrl: string; openaiCompatibleBaseUrl: string; nvidiaBaseUrl?: string };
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

  if (provider === "nvidia") {
    const effectiveUrl = opts.endpoints.nvidiaBaseUrl?.trim() || NVIDIA_NIM_DEFAULT_BASE_URL;
    return validateProviderBaseUrl(effectiveUrl).ok && hasKey("nvidia");
  }

  const meta = PROVIDER_CATALOG[provider];
  if (meta.endpointField) {
    const raw = opts.endpoints[meta.endpointField] ?? "";
    return raw.trim().length > 0 && validateProviderBaseUrl(raw).ok;
  }
  return meta.apiKeyProvider ? hasKey(meta.apiKeyProvider) : false;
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

/**
 * Hosted NVIDIA NIM model IDs known to return 404 or Deprecated on the default
 * hosted gateway (`integrate.api.nvidia.com/v1`), informed by Free Claude Code's
 * catalog exclusions. Custom self-hosted NIM endpoints bypass this list.
 */
export const NVIDIA_NIM_HOSTED_MODEL_EXCLUSIONS = new Set<string>([
  "nvidia/nemotron-3-super-120b-a12b",
  "01-ai/yi-large",
  "adept/fuyu-8b",
  "ai21labs/jamba-1.5-large-instruct",
  "aisingapore/sea-lion-7b-instruct",
  "bigcode/starcoder2-15b",
]);

const NVIDIA_NON_CHAT_RE =
  /(embed|rerank|nvclip|video-detector|gliner|nemoguard|safety-guard|content-safety|whisper|parakeet|magpie|fastpitch|tts|asr|audio|diffusion|flux|sdxl|stable-diffusion|imagen|cosmos-predict|cosmos-transfer|calibration|riva-translate)/i;

/**
 * Filters NVIDIA NIM `/v1/models` responses to chat-completion text/VLM models,
 * preserving exact model IDs and extracting API-reported context window and
 * capability flags only when explicitly returned by the API.
 */
export function filterNvidiaNimTextModels(
  rawModels: unknown[],
  opts: { isDefaultHostedBase?: boolean } = {},
): ModelInfo[] {
  const seen = new Set<string>();
  const out: ModelInfo[] = [];
  const applyHostedExclusions = opts.isDefaultHostedBase !== false;

  for (const item of rawModels) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;

    if (Array.isArray(obj.supported_endpoints) && obj.supported_endpoints.length > 0) {
      const endpoints = obj.supported_endpoints.filter(
        (ep): ep is string => typeof ep === "string",
      );
      if (endpoints.length > 0 && !endpoints.some((ep) => ep.includes("/chat/completions"))) {
        continue;
      }
    }

    if (NVIDIA_NON_CHAT_RE.test(id)) continue;
    if (applyHostedExclusions && NVIDIA_NIM_HOSTED_MODEL_EXCLUSIONS.has(id)) continue;

    seen.add(id);

    const contextWindow =
      typeof obj.context_window === "number" &&
      Number.isFinite(obj.context_window) &&
      obj.context_window > 0
        ? obj.context_window
        : null;
    const maxOutputTokens =
      typeof obj.max_output_tokens === "number" &&
      Number.isFinite(obj.max_output_tokens) &&
      obj.max_output_tokens > 0
        ? obj.max_output_tokens
        : null;
    const ownedBy = typeof obj.owned_by === "string" ? obj.owned_by : undefined;

    out.push({
      id,
      displayName: formatModelDisplayName("nvidia", id),
      supportsStreaming: true,
      contextWindow,
      ...(maxOutputTokens !== null ? { maxOutputTokens } : {}),
      ...(ownedBy ? { ownedBy } : {}),
      ...(typeof obj.supports_thinking === "boolean"
        ? { supportsReasoning: obj.supports_thinking }
        : {}),
      ...(typeof obj.supports_tools === "boolean"
        ? { supportsTools: obj.supports_tools }
        : {}),
      ...(typeof obj.supports_structured_output === "boolean"
        ? { supportsStructuredOutput: obj.supports_structured_output }
        : {}),
      ...(obj.model_type === "vlm" ? { supportsVision: true } : {}),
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

const METADATA_BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata",
  "fd00:ec2::254",
]);

/** Returns true when a hostname refers strictly to the local loopback interface. */
export function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    clean === "localhost" ||
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "0:0:0:0:0:0:0:1" ||
    clean === "::ffff:127.0.0.1" ||
    clean === "::ffff:7f00:1" ||
    clean.endsWith(".localhost")
  );
}

/**
 * Validates user-supplied provider base URLs (`ollamaBaseUrl`, `openaiCompatibleBaseUrl`)
 * and classifies whether the destination points strictly to loopback vs an external network host.
 */
export function validateProviderBaseUrl(
  rawUrl: string,
): { ok: true; normalized: string; isLocal: boolean } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a valid HTTP or HTTPS server URL." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Server URL is not a valid HTTP or HTTPS address." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// URLs are supported for AI endpoints." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Endpoint URLs cannot include embedded usernames or passwords." };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "0:0:0:0:0:0:0:0" ||
    METADATA_BLOCKED_HOSTS.has(host) ||
    host.startsWith("169.254.") ||
    host.startsWith("::ffff:169.254.") ||
    host.startsWith("::ffff:a9fe:") ||
    host.startsWith("fe80:")
  ) {
    return { ok: false, error: "That endpoint address is not permitted." };
  }
  return {
    ok: true,
    normalized: trimmed.replace(/\/+$/, ""),
    isLocal: isLoopbackHostname(host),
  };
}

/**
 * Determines whether sending requests to the active provider leaves the local machine.
 * Remote Ollama, custom endpoints, and hosted NVIDIA NIM endpoints are treated as external
 * destinations, whereas loopback Ollama, loopback custom, and loopback self-hosted NIM servers stay local.
 */
export function isExternalProviderDestination(
  provider: LlmProviderId,
  endpoints?: { ollamaBaseUrl?: string; openaiCompatibleBaseUrl?: string; nvidiaBaseUrl?: string },
): boolean {
  if (provider === "ollama") {
    const raw = endpoints?.ollamaBaseUrl?.trim() ?? "";
    if (!raw) return false;
    const checked = validateProviderBaseUrl(raw);
    return checked.ok ? !checked.isLocal : true;
  }
  if (provider === "openai-compatible") {
    const raw = endpoints?.openaiCompatibleBaseUrl?.trim() ?? "";
    if (!raw) return true;
    const checked = validateProviderBaseUrl(raw);
    return checked.ok ? !checked.isLocal : true;
  }
  if (provider === "nvidia") {
    const raw = endpoints?.nvidiaBaseUrl?.trim() || NVIDIA_NIM_DEFAULT_BASE_URL;
    const checked = validateProviderBaseUrl(raw);
    return checked.ok ? !checked.isLocal : true;
  }
  return true;
}
