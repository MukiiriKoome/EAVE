import type { SttTranscribeRequest, SttTranscribeResult } from "@shared/types";
import { formatSttError, redactSecrets } from "@shared/feedback";
import { getSettings } from "../settings";

const STT_TIMEOUT_MS = 20_000;

const ENDPOINTS: Record<string, { url: string; keyName: string; defaultModel: string }> = {
  openai: {
    url: "https://api.openai.com/v1/audio/transcriptions",
    keyName: "openai",
    defaultModel: "whisper-1",
  },
  groq: {
    url: "https://api.groq.com/openai/v1/audio/transcriptions",
    keyName: "groq",
    defaultModel: "whisper-large-v3-turbo",
  },
};

/**
 * Cloud transcription of a single utterance (WAV). Local Whisper runs entirely
 * in the renderer worker and never reaches here.
 */
export async function transcribeCloud(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
  const cfg = ENDPOINTS[req.provider];
  if (!cfg) {
    return {
      text: "",
      error:
        "Selected speech recognition provider isn't supported. Choose Local Whisper, Groq, or OpenAI in Settings.",
    };
  }

  const key = (getSettings().apiKeys[cfg.keyName] || "").trim();
  if (!key) {
    return {
      text: "",
      error: formatSttError(req.provider, null, { missingKey: true }).message,
    };
  }

  const model = req.model && !req.model.includes("/") ? req.model : cfg.defaultModel;

  const form = new FormData();
  form.append("file", new Blob([req.wav], { type: "audio/wav" }), "audio.wav");
  form.append("model", model);
  form.append("response_format", "json");
  if (req.language && req.language !== "auto") form.append("language", req.language);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STT_TIMEOUT_MS);

  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = redactSecrets((await res.text()).slice(0, 240), [key]);
      console.warn(`[stt:${req.provider}] HTTP ${res.status}:`, body);
      return {
        text: "",
        error: formatSttError(req.provider, body, { status: res.status, secrets: [key] }).message,
      };
    }
    const data = (await res.json()) as { text?: string };
    return { text: (data.text || "").trim() };
  } catch (err) {
    const detail = redactSecrets(err instanceof Error ? err.message : String(err), [key]);
    console.warn(`[stt:${req.provider}] transcription failed:`, detail);
    return {
      text: "",
      error: formatSttError(req.provider, err, { secrets: [key] }).message,
    };
  } finally {
    clearTimeout(timer);
  }
}
