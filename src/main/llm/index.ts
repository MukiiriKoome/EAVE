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
import {
  formatProviderError,
  providerDisplayName,
  redactSecrets,
} from "@shared/feedback";
import { buildPrompt } from "./prompt";

const MAX_TOKENS = 1024;
const STREAM_IDLE_TIMEOUT_MS = 35_000;
const TEST_CONNECTION_TIMEOUT_MS = 12_000;

class ProviderConfigError extends Error {
  constructor(
    message: string,
    public readonly kind: "missingKey" | "missingEndpoint",
  ) {
    super(message);
  }
}

function requireKey(key: string | undefined, provider: LlmProviderId): string {
  if (!key || !key.trim()) {
    throw new ProviderConfigError(
      formatProviderError(provider, null, { missingKey: true }).message,
      "missingKey",
    );
  }
  return key.trim();
}

function createOpenAiClient(settings: Settings): OpenAI {
  const provider = settings.llm.provider;
  let apiKey: string;
  let baseURL: string | undefined;

  if (provider === "ollama") {
    const rawUrl = settings.endpoints.ollamaBaseUrl.trim();
    if (!rawUrl) {
      throw new ProviderConfigError(
        formatProviderError("ollama", null, { missingEndpoint: true }).message,
        "missingEndpoint",
      );
    }
    baseURL = `${rawUrl.replace(/\/$/, "")}/v1`;
    apiKey = "ollama";
  } else if (provider === "openai-compatible") {
    const rawUrl = settings.endpoints.openaiCompatibleBaseUrl.trim();
    if (!rawUrl) {
      throw new ProviderConfigError(
        formatProviderError("openai-compatible", null, { missingEndpoint: true }).message,
        "missingEndpoint",
      );
    }
    baseURL = rawUrl.replace(/\/$/, "");
    apiKey =
      (settings.apiKeys["openai-compatible"] || settings.apiKeys.openai || "").trim() || "none";
  } else {
    apiKey = requireKey(settings.apiKeys.openai, "openai");
  }

  return new OpenAI({ apiKey, baseURL });
}

async function streamAnthropic(
  settings: Settings,
  req: LlmRequest,
  onDelta: (t: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const apiKey = requireKey(settings.apiKeys.anthropic, "anthropic");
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
  const apiKey = requireKey(settings.apiKeys.gemini, "gemini");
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
  callerSignal: AbortSignal,
): Promise<void> {
  const provider = settings.llm.provider;
  const activeKey = settings.apiKeys[provider];

  // Combine caller cancellation with an idle timeout so hung streams fail cleanly.
  const combined = new AbortController();
  let timedOut = false;
  let receivedAny = false;

  const resetIdleTimer = (): ReturnType<typeof setTimeout> =>
    setTimeout(() => {
      timedOut = true;
      combined.abort();
    }, STREAM_IDLE_TIMEOUT_MS);

  let idleTimer = resetIdleTimer();
  const onCallerAbort = (): void => combined.abort();
  if (callerSignal.aborted) combined.abort();
  else callerSignal.addEventListener("abort", onCallerAbort, { once: true });

  const wrappedDelta = (delta: string): void => {
    receivedAny = true;
    clearTimeout(idleTimer);
    idleTimer = resetIdleTimer();
    onDelta(delta);
  };

  try {
    if (provider === "anthropic") {
      await streamAnthropic(settings, req, wrappedDelta, combined.signal);
    } else if (provider === "gemini") {
      await streamGemini(settings, req, wrappedDelta, combined.signal);
    } else {
      await streamOpenAiCompatible(settings, req, wrappedDelta, combined.signal);
    }
  } catch (err) {
    // Caller-initiated cancellation is expected and silent.
    if (callerSignal.aborted && !timedOut) throw err;

    if (err instanceof ProviderConfigError) {
      throw new Error(err.message);
    }

    const detail = redactSecrets(err instanceof Error ? err.message : String(err), [activeKey]);
    console.warn(`[llm:${provider}] stream error:`, detail);

    const formatted = formatProviderError(provider, err, {
      secrets: [activeKey],
      timedOut,
      interrupted: receivedAny && !timedOut,
    });
    throw new Error(formatted.message);
  } finally {
    clearTimeout(idleTimer);
    callerSignal.removeEventListener("abort", onCallerAbort);
  }
}

/** Quick real connectivity & model check for the Settings screen. */
export async function testLlmConnection(settings: Settings): Promise<TestConnectionResult> {
  const provider = settings.llm.provider;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TEST_CONNECTION_TIMEOUT_MS);
  const activeKey = settings.apiKeys[provider];
  const displayName = providerDisplayName(provider);

  try {
    if (provider === "anthropic") {
      const apiKey = requireKey(settings.apiKeys.anthropic, "anthropic");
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

    if (provider === "gemini") {
      const apiKey = requireKey(settings.apiKeys.gemini, "gemini");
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
    if (err instanceof ProviderConfigError) {
      return { ok: false, message: err.message };
    }
    const detail = redactSecrets(err instanceof Error ? err.message : String(err), [activeKey]);
    console.warn(`[llm:${provider}] connection test failed:`, detail);
    const formatted = formatProviderError(provider, err, {
      secrets: [activeKey],
      timedOut,
    });
    return { ok: false, message: formatted.message };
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

    const preferred = fallback.filter((m) => discovered.has(m));
    const rest = [...discovered]
      .filter((m) => !preferred.includes(m))
      .sort()
      .reverse();
    return { models: [...preferred, ...rest], live: true };
  } catch (err) {
    const detail = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    console.warn("[llm:gemini] model discovery failed:", detail);
    const formatted = formatProviderError("gemini", err, { secrets: [apiKey] });
    return {
      models: fallback,
      live: false,
      error: formatted.message,
    };
  }
}
