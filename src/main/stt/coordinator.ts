import { randomUUID } from "node:crypto";
import { formatSttError, redactSecrets } from "../../shared/feedback";
import {
  isCloudSttProvider,
  STT_DEFAULT_MODELS,
  STT_MODEL_SUGGESTIONS,
  type ApiKeyProvider,
  type CloudSttProviderId,
  type SttProviderId,
  type SttTranscribeRequest,
  type SttTranscribeResult,
} from "../../shared/types";

export const CLOUD_STT_ENDPOINTS: Record<
  CloudSttProviderId,
  { url: string; keyName: ApiKeyProvider; defaultModel: string }
> = {
  groq: {
    url: "https://api.groq.com/openai/v1/audio/transcriptions",
    keyName: "groq",
    defaultModel: STT_DEFAULT_MODELS.groq,
  },
  deepgram: {
    url: "https://api.deepgram.com/v1/listen",
    keyName: "deepgram",
    defaultModel: STT_DEFAULT_MODELS.deepgram,
  },
  fireworks: {
    url: "https://audio-turbo.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions",
    keyName: "fireworks",
    defaultModel: STT_DEFAULT_MODELS.fireworks,
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/models",
    keyName: "gemini",
    defaultModel: STT_DEFAULT_MODELS.gemini,
  },
  openai: {
    url: "https://api.openai.com/v1/audio/transcriptions",
    keyName: "openai",
    defaultModel: STT_DEFAULT_MODELS.openai,
  },
};

export function resolveFireworksSttUrl(model: string): string {
  return model.toLowerCase().includes("turbo")
    ? "https://audio-turbo.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions"
    : "https://audio-prod.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions";
}

/**
 * Resolves a provider-compatible cloud STT model ID, rejecting local HuggingFace IDs
 * (`owner/model`) and preset models belonging exclusively to a different STT provider.
 */
export function resolveCloudSttModel(
  provider: SttProviderId,
  requestedModel: string,
  fallbackModel: string,
): string {
  const clean = requestedModel.trim();
  if (!clean || clean.includes("/")) {
    return fallbackModel;
  }
  const ownPresets = STT_MODEL_SUGGESTIONS[provider] ?? [];
  if (ownPresets.includes(clean)) {
    return clean;
  }
  for (const [otherProvider, models] of Object.entries(STT_MODEL_SUGGESTIONS)) {
    if (otherProvider !== provider && models.includes(clean)) {
      return fallbackModel;
    }
  }
  return clean;
}

export interface CloudSttCoordinatorDeps {
  getSenderGeneration: (senderId: number) => number;
  runTranscribe: (req: SttTranscribeRequest, signal: AbortSignal) => Promise<SttTranscribeResult>;
  createId?: () => string;
}

export interface CloudSttCoordinator {
  transcribe: (
    senderId: number,
    req: SttTranscribeRequest,
    isSenderAlive: () => boolean,
  ) => Promise<SttTranscribeResult>;
  cancel: (senderId: number, requestId?: string) => number;
  invalidateSender: (senderId: number) => number;
  abortAll: () => number;
  activeCount: () => number;
}

/**
 * Tracks active main-process cloud STT requests per sender and session generation,
 * ensuring pause/stop cancellation, session invalidation, window destruction, and app quit
 * immediately abort in-flight uploads and block stale late completions.
 */
export function createCloudSttCoordinator(deps: CloudSttCoordinatorDeps): CloudSttCoordinator {
  const active = new Map<
    string,
    { controller: AbortController; senderId: number; sessionGeneration?: number }
  >();
  const makeId = deps.createId ?? (() => randomUUID());

  const makeKey = (senderId: number, requestId: string): string => `${senderId}:${requestId}`;

  const abortByKey = (key: string): boolean => {
    const entry = active.get(key);
    if (!entry) return false;
    entry.controller.abort();
    active.delete(key);
    return true;
  };

  const cancel = (senderId: number, requestId?: string): number => {
    const trimmed = requestId?.trim();
    if (trimmed) {
      return abortByKey(makeKey(senderId, trimmed)) ? 1 : 0;
    }
    let count = 0;
    for (const [key, entry] of active.entries()) {
      if (entry.senderId === senderId) {
        entry.controller.abort();
        active.delete(key);
        count += 1;
      }
    }
    return count;
  };

  const invalidateSender = (senderId: number): number => cancel(senderId);

  const abortAll = (): number => {
    const count = active.size;
    for (const entry of active.values()) {
      entry.controller.abort();
    }
    active.clear();
    return count;
  };

  const transcribe = async (
    senderId: number,
    req: SttTranscribeRequest,
    isSenderAlive: () => boolean,
  ): Promise<SttTranscribeResult> => {
    const currentGen = deps.getSenderGeneration(senderId);
    if (req.sessionGeneration !== undefined && req.sessionGeneration < currentGen) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    if (!isSenderAlive()) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }

    const requestId = req.requestId?.trim() || makeId();
    const key = makeKey(senderId, requestId);
    abortByKey(key);

    const controller = new AbortController();
    active.set(key, {
      controller,
      senderId,
      sessionGeneration: req.sessionGeneration,
    });

    try {
      const result = await deps.runTranscribe(req, controller.signal);
      const stillCurrent =
        !controller.signal.aborted &&
        isSenderAlive() &&
        (req.sessionGeneration === undefined ||
          req.sessionGeneration >= deps.getSenderGeneration(senderId));

      if (!stillCurrent || result.cancelled) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return result;
    } catch {
      if (controller.signal.aborted || !isSenderAlive()) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return {
        text: "",
        error: "Eave couldn't finish speech transcription. Check Speech recognition settings.",
      };
    } finally {
      if (active.get(key)?.controller === controller) {
        active.delete(key);
      }
    }
  };

  return {
    transcribe,
    cancel,
    invalidateSender,
    abortAll,
    activeCount: () => active.size,
  };
}

export interface CloudSttExecutionDeps {
  getApiKey: (keyName: ApiKeyProvider) => string;
  getAllSecrets: () => string[];
  timeoutMs?: number;
}

const DEFAULT_STT_TIMEOUT_MS = 20_000;

function extractCloudTranscript(provider: CloudSttProviderId, payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  if (provider === "deepgram") {
    const dg = payload as {
      results?: { channels?: Array<{ alternatives?: Array<{ transcript?: unknown }> }> };
    };
    const transcript = dg.results?.channels?.[0]?.alternatives?.[0]?.transcript;
    return typeof transcript === "string" ? transcript.trim() : "";
  }
  if (provider === "gemini") {
    const gem = payload as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
    };
    const parts = gem.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return "";
    return parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .join("")
      .trim();
  }
  const openaiLike = payload as { text?: unknown };
  return typeof openaiLike.text === "string" ? openaiLike.text.trim() : "";
}

function buildCloudFetchInit(
  provider: CloudSttProviderId,
  model: string,
  req: SttTranscribeRequest,
  key: string,
  signal: AbortSignal,
): { url: string; init: RequestInit } {
  const cfg = CLOUD_STT_ENDPOINTS[provider];
  const lang = req.language.trim();

  if (provider === "deepgram") {
    const url = new URL(cfg.url);
    url.searchParams.set("model", model);
    url.searchParams.set("smart_format", "true");
    url.searchParams.set("punctuate", "true");
    if (lang && lang !== "auto") {
      url.searchParams.set("language", lang);
    } else {
      url.searchParams.set("detect_language", "true");
    }
    return {
      url: url.toString(),
      init: {
        method: "POST",
        headers: {
          Authorization: `Token ${key}`,
          "Content-Type": "audio/wav",
        },
        body: new Uint8Array(req.wav),
        signal,
      },
    };
  }

  if (provider === "gemini") {
    const prompt =
      lang && lang !== "auto"
        ? `Transcribe the spoken audio verbatim (language hint: ${lang}). Return only the spoken words with standard punctuation and no commentary. If there is no speech, return an empty string.`
        : "Transcribe the spoken audio verbatim. Return only the spoken words with standard punctuation and no commentary. If there is no speech, return an empty string.";
    return {
      url: `${cfg.url}/${encodeURIComponent(model)}:generateContent`,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inline_data: {
                    mime_type: "audio/wav",
                    data: Buffer.from(req.wav).toString("base64"),
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0 },
        }),
        signal,
      },
    };
  }

  const form = new FormData();
  form.append("file", new Blob([req.wav], { type: "audio/wav" }), "audio.wav");
  form.append("model", model);
  form.append("response_format", "json");
  if (lang && lang !== "auto") form.append("language", lang);

  return {
    url: provider === "fireworks" ? resolveFireworksSttUrl(model) : cfg.url,
    init: {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal,
    },
  };
}

/**
 * Pure main-process cloud STT executor supporting Groq, Deepgram, Fireworks AI,
 * Google Gemini, and OpenAI with uniform abort, timeout, and secret redaction.
 */
export async function executeCloudSttRequest(
  req: SttTranscribeRequest,
  deps: CloudSttExecutionDeps,
  callerSignal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<SttTranscribeResult> {
  if (!isCloudSttProvider(req.provider)) {
    return {
      text: "",
      error:
        "Selected speech recognition provider isn't supported. Choose Local Whisper, Groq, Deepgram, Fireworks AI, Google Gemini, or OpenAI in Settings.",
    };
  }

  if (callerSignal?.aborted) {
    return { text: "", cancelled: true, error: "Cancelled" };
  }

  const cfg = CLOUD_STT_ENDPOINTS[req.provider];
  const key = deps.getApiKey(cfg.keyName).trim();
  const initialSecrets = deps.getAllSecrets();
  if (!key) {
    return {
      text: "",
      error: formatSttError(req.provider, null, { missingKey: true }).message,
    };
  }

  const collectSecrets = (): string[] =>
    Array.from(new Set([key, ...initialSecrets, ...deps.getAllSecrets()].filter(Boolean)));

  const model = resolveCloudSttModel(req.provider, req.model, cfg.defaultModel);
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = (): void => controller.abort();
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
  const timeoutMs = deps.timeoutMs ?? DEFAULT_STT_TIMEOUT_MS;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const { url, init } = buildCloudFetchInit(req.provider, model, req, key, controller.signal);
    const res = await fetchFn(url, init);
    if (callerSignal?.aborted) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    if (!res.ok) {
      const secrets = collectSecrets();
      const body = redactSecrets((await res.text()).slice(0, 240), secrets);
      console.warn(`[stt:${req.provider}] HTTP ${res.status}:`, body);
      return {
        text: "",
        error: formatSttError(req.provider, body, { status: res.status, secrets }).message,
      };
    }
    const data: unknown = await res.json();
    if (callerSignal?.aborted) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    return { text: extractCloudTranscript(req.provider, data) };
  } catch (err) {
    if (callerSignal?.aborted && !timedOut) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    const secrets = collectSecrets();
    const detail = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
    console.warn(`[stt:${req.provider}] transcription failed:`, detail);
    return {
      text: "",
      error: formatSttError(req.provider, err, { secrets }).message,
    };
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}
