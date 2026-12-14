import type { RendererSettings, Speaker } from "@shared/types";
import { encodeWav16 } from "./audioUtils";
import { localWhisperTranscribe } from "./localWhisperClient";

export interface TranscribeUtteranceMeta {
  requestId?: string;
  sessionGeneration?: number;
  userConfirmedExternalSend?: boolean;
}

/** Transcribe one finalized utterance (16 kHz mono) using the selected provider. */
export async function transcribeUtterance(
  settings: RendererSettings,
  _speaker: Speaker,
  samples16k: Float32Array,
  signal?: AbortSignal,
  meta?: TranscribeUtteranceMeta,
): Promise<string> {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const { provider, model, language } = settings.stt;

  if (provider === "local-whisper") {
    return localWhisperTranscribe(
      samples16k,
      model || "Xenova/whisper-tiny.en",
      language,
      signal,
      meta,
    );
  }

  if (provider === "openai" || provider === "groq") {
    const wav = encodeWav16(samples16k, 16000);
    const requestId = meta?.requestId?.trim() || crypto.randomUUID();
    const onAbort = (): void => {
      window.keet?.stt?.cancel?.(requestId);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await window.keet.stt.transcribe({
        provider,
        model,
        language,
        wav,
        requestId,
        ...(meta?.sessionGeneration !== undefined
          ? { sessionGeneration: meta.sessionGeneration }
          : {}),
        ...(meta?.userConfirmedExternalSend !== undefined
          ? { userConfirmedExternalSend: meta.userConfirmedExternalSend }
          : {}),
      });
      if (signal?.aborted || res.cancelled) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (res.error) throw new Error(res.error);
      return res.text;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  throw new Error(
    `Voice engine "${provider}" is not supported. Choose Local Whisper, Groq, or OpenAI in Setup.`,
  );
}
