import {
  isCloudSttProvider,
  STT_PROVIDER_CATALOG,
  type RendererSettings,
  type Speaker,
} from "../../../shared/types";
import { encodeWav16 } from "./audioUtils";
import { localWhisperTranscribe } from "./localWhisperClient";

export interface TranscribeUtteranceMeta {
  requestId?: string;
  sessionGeneration?: number;
  userConfirmedExternalSend?: boolean;
}

/** Generates a short quiet 16 kHz PCM WAV buffer for testing online STT connectivity & latency. */
export function createSyntheticTestWav(durationSec = 0.5, sampleRate = 16000): ArrayBuffer {
  const samples = new Float32Array(Math.max(1600, Math.round(durationSec * sampleRate)));
  return encodeWav16(samples, sampleRate);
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

  if (isCloudSttProvider(provider)) {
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

  const supported = Object.values(STT_PROVIDER_CATALOG)
    .map((entry) => entry.shortLabel)
    .join(", ");
  throw new Error(
    `Voice engine "${provider}" is not supported. Choose ${supported} in Settings.`,
  );
}
