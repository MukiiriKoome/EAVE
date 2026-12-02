import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import {
  LLM_MODEL_SUGGESTIONS,
  type LlmProviderId,
  type LlmRequest,
  type Settings,
  type TestConnectionResult,
} from "@shared/types";
import { buildPrompt } from "./prompt";

const MAX_TOKENS = 1024;

function requireKey(key: string | undefined, provider: string): string {
  if (!key || !key.trim()) {
    throw new Error(`No API key set for ${provider}. Add your key in Settings.`);
  }
  return key.trim();
}

function redactSecret(text: string, secret?: string): string {
  if (!secret || secret.length < 6) return text;
  return text.split(secret).join("[redacted]");
}

function friendlyError(err: unknown, provider: string, secretToRedact?: string): string {
  const raw = redactSecret(err instanceof Error ? err.message : String(err), secretToRedact);
  if (/401|403|api.?key.?invalid|authentication|invalid.*api.?key|incorrect api key|permission.?denied/i.test(raw)) {
    return `${provider} rejected your API key. Double-check that it is valid and active in Settings.`;
  }
  if (/404|not.?found|model.*not found|unsupported model/i.test(raw)) {
    return `Selected model is unavailable on ${provider}. Choose another supported model in Settings.`;
  }
  if (/429|rate.?limit|quota|resource_exhausted|insufficient_quota/i.test(raw)) {
    return `${provider} rate limit or quota exceeded. Wait a moment or check your billing/quota.`;
  }
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|ETIMEDOUT|network/i.test(raw)) {
    return provider === "ollama"
      ? "Cannot reach Ollama on this computer. Make sure Ollama is running first."
      : `Network error reaching ${provider}. Check your internet connection or endpoint URL.`;
  }
  return raw;
}

async function streamAnthropic(
  settings: Settings,
  req: LlmRequest,
  onDelta: (t: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const apiKey = requireKey(settings.apiKeys.anthropic, "Anthropic");
  const client = new Anthropic({ apiKey });
  const { system, user } = buildPrompt(settings, req);

  const stream = await client.messages.create(
    {
      model: settings.llm.model,
      max_tokens: MAX_TOKENS,
      system,
      messages: [{ role: "user", content: user }],
      stream: true,
    },
    { signal },
  );

  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      onDelta(event.delta.text);
    }
  }
}

async function streamGemini(
  settings: Settings,
  req: LlmRequest,
  onDelta: (t: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const apiKey = requireKey(settings.apiKeys.gemini, "Google Gemini");
  const ai = new GoogleGenAI({ apiKey });
  const { system, user } = buildPrompt(settings, req);

  const stream = await ai.models.generateContentStream({
    model: settings.llm.model || "gemini-2.5-flash",
    contents: user,
    config: {
      systemInstruction: system,
      maxOutputTokens: MAX_TOKENS,
      abortSignal: signal,
    },
  });

  for await (const chunk of stream) {
    if (signal.aborted) break;
    const delta = chunk.text;
    if (delta) onDelta(delta);
  }
}

function createOpenAiClient(settings: Settings): OpenAI {
  const provider = settings.llm.provider;
  let apiKey: string;
  let baseURL: string | undefined;

  if (provider === "ollama") {
    baseURL = `${settings.endpoints.ollamaBaseUrl.replace(/\/$/, "")}/v1`;
    apiKey = "ollama"; // Ollama ignores the key but the SDK requires a non-empty one.
  } else if (provider === "openai-compatible") {
    baseURL = settings.endpoints.openaiCompatibleBaseUrl.replace(/\/$/, "");
    if (!baseURL) throw new Error("Set the OpenAI-compatible base URL in Settings.");
    apiKey =
      (settings.apiKeys["openai-compatible"] || settings.apiKeys.openai || "").trim() || "none";
  } else {
    apiKey = requireKey(settings.apiKeys.openai, "OpenAI");
  }

  return new OpenAI({ apiKey, baseURL });
}

/** Handles OpenAI, Ollama, and any OpenAI-compatible endpoint (LiteLLM, OpenRouter, LM Studio). */
async function streamOpenAiCompatible(
  settings: Settings,
  req: LlmRequest,
  onDelta: (t: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const client = createOpenAiClient(settings);
  const { system, user } = buildPrompt(settings, req);

  const stream = await client.chat.completions.create(
    {
      model: settings.llm.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      stream: true,
    },
    { signal },
  );

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    if (delta) onDelta(delta);
  }
}

export async function streamAnswer(
  settings: Settings,
  req: LlmRequest,
  onDelta: (t: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const activeKey = settings.apiKeys[settings.llm.provider];
  try {
    if (settings.llm.provider === "anthropic") {
      await streamAnthropic(settings, req, onDelta, signal);
    } else if (settings.llm.provider === "gemini") {
      await streamGemini(settings, req, onDelta, signal);
    } else {
      await streamOpenAiCompatible(settings, req, onDelta, signal);
    }
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error(friendlyError(err, providerDisplayName(settings.llm.provider), activeKey));
  }
}

/** Quick real connectivity & model check for the Settings screen. */
export async function testLlmConnection(settings: Settings): Promise<TestConnectionResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const activeKey = settings.apiKeys[settings.llm.provider];
  const displayName = providerDisplayName(settings.llm.provider);

  try {
    if (settings.llm.provider === "anthropic") {
      const apiKey = requireKey(settings.apiKeys.anthropic, "Anthropic");
      const client = new Anthropic({ apiKey });
      await client.messages.create(
        {
          model: settings.llm.model,
          max_tokens: 8,
          messages: [{ role: "user", content: "Reply with OK." }],
        },
        { signal: controller.signal },
      );
      return { ok: true, message: `Connected to Anthropic (${settings.llm.model}).` };
    }

    if (settings.llm.provider === "gemini") {
      const apiKey = requireKey(settings.apiKeys.gemini, "Google Gemini");
      const model = settings.llm.model || "gemini-2.5-flash";
      const ai = new GoogleGenAI({ apiKey });
      await ai.models.generateContent({
        model,
        contents: "Reply with OK.",
        config: {
          maxOutputTokens: 8,
          abortSignal: controller.signal,
        },
      });
      return { ok: true, message: `Connected to Google Gemini (${model}).` };
    }

    const client = createOpenAiClient(settings);
    await client.chat.completions.create(
      {
        model: settings.llm.model,
        max_tokens: 8,
        messages: [{ role: "user", content: "Reply with OK." }],
      },
      { signal: controller.signal },
    );
    return {
      ok: true,
      message: `Connected to ${displayName} (${settings.llm.model}).`,
    };
  } catch (err) {
    if (controller.signal.aborted) {
      return { ok: false, message: "Connection timed out after 12 seconds." };
    }
    return { ok: false, message: friendlyError(err, displayName, activeKey) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers live supported Gemini models when a key is configured, with a maintained
 * low-latency fallback list when offline or unconfigured.
 */
export async function listProviderModels(
  settings: Settings,
  provider: string,
): Promise<{ models: string[]; live: boolean; error?: string }> {
  const fallback = LLM_MODEL_SUGGESTIONS[provider as LlmProviderId] ?? [];
  if (provider !== "gemini") {
    return { models: fallback, live: false };
  }

  const apiKey = (settings.apiKeys.gemini || "").trim();
  if (!apiKey) {
    return { models: fallback, live: false };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const pager = await ai.models.list();
    const discovered = new Set<string>();

    for await (const m of pager) {
      const id = (m.name || "").replace(/^models\//, "");
      const actions = m.supportedActions ?? [];
      if (
        id.startsWith("gemini-") &&
        !/(embedding|imagen|veo|tts|aqa|bisheng)/i.test(id) &&
        (actions.length === 0 || actions.includes("generateContent"))
      ) {
        discovered.add(id);
      }
    }

    if (discovered.size === 0) {
      return { models: fallback, live: false };
    }

    // Place recommended low-latency models first, followed by other discovered models.
    const preferred = fallback.filter((m) => discovered.has(m));
    const rest = [...discovered]
      .filter((m) => !preferred.includes(m))
      .sort()
      .reverse();
    return { models: [...preferred, ...rest], live: true };
  } catch (err) {
    return {
      models: fallback,
      live: false,
      error: friendlyError(err, "Google Gemini", apiKey),
    };
  }
}

function providerDisplayName(provider: LlmProviderId): string {
  switch (provider) {
    case "gemini":
      return "Google Gemini";
    case "anthropic":
      return "Anthropic";
    case "openai":
      return "OpenAI";
    case "ollama":
      return "Ollama";
    case "openai-compatible":
      return "Custom endpoint";
  }
}
