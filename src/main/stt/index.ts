import type { SttTranscribeRequest, SttTranscribeResult } from "@shared/types";
import { getSettings } from "../settings";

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
 * Cloud transcription of a single utterance (WAV). Local providers
 * (local-whisper / webspeech) run entirely in the renderer and never reach here.
 */
export async function transcribeCloud(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
  const cfg = ENDPOINTS[req.provider];
  if (!cfg) return { text: "", error: `Cloud STT provider "${req.provider}" is not supported.` };

  const key = (getSettings().apiKeys[cfg.keyName] || "").trim();
  if (!key) return { text: "", error: `No API key set for ${req.provider}. Add it in Settings.` };

  // If the model id looks like a local (HF) model, fall back to the cloud default.
  const model = req.model && !req.model.includes("/") ? req.model : cfg.defaultModel;

  const form = new FormData();
  form.append("file", new Blob([req.wav], { type: "audio/wav" }), "audio.wav");
  form.append("model", model);
  form.append("response_format", "json");
  if (req.language && req.language !== "auto") form.append("language", req.language);

  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) {
      const body = await res.text();
      return { text: "", error: `STT ${res.status}: ${body.slice(0, 200)}` };
    }
    const data = (await res.json()) as { text?: string };
    return { text: (data.text || "").trim() };
  } catch (err) {
    return { text: "", error: err instanceof Error ? err.message : String(err) };
  }
}
