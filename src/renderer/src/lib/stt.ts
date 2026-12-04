import type { RendererSettings, Speaker } from "@shared/types";
import { encodeWav16 } from "./audioUtils";
import { localWhisperTranscribe } from "./localWhisperClient";

/** Transcribe one finalized utterance (16 kHz mono) using the selected provider. */
export async function transcribeUtterance(
  settings: RendererSettings,
  _speaker: Speaker,
  samples16k: Float32Array,
  signal?: AbortSignal,
): Promise<string> {
  const { provider, model, language } = settings.stt;

  if (provider === "local-whisper") {
    return localWhisperTranscribe(samples16k, model || "Xenova/whisper-base", language, signal);
  }

  if (provider === "openai" || provider === "groq") {
    const wav = encodeWav16(samples16k, 16000);
    const res = await window.keet.stt.transcribe({ provider, model, language, wav });
    if (res.error) throw new Error(res.error);
    return res.text;
  }

  throw new Error(
    `Voice engine "${provider}" is not supported. Choose Local Whisper, Groq, or OpenAI in Setup.`,
  );
}
