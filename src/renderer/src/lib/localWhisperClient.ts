/** Renderer-side client for main-process Local Whisper lifecycle and transcription. */
import { DEFAULT_LOCAL_WHISPER_MODEL } from "../../../shared/whisperModels";
import { formatSttError } from "../../../shared/feedback";

export interface LocalWhisperTranscribeMeta {
  requestId?: string;
  sessionGeneration?: number;
}

/** Terminates/cancels any active local Whisper transcription requests cleanly. */
export function terminateLocalWhisper(): void {
  if (typeof window !== "undefined") {
    window.eave?.whisper?.cancelTranscribe?.();
  }
}

/** Warm up and verify the selected local Whisper model before live audio capture begins. */
export async function warmupLocalWhisper(model: string): Promise<void> {
  const targetModel = model?.trim() || DEFAULT_LOCAL_WHISPER_MODEL;
  if (typeof window === "undefined" || !window.eave?.whisper?.warmup) {
    throw new Error("Local speech runtime IPC bridge is unavailable.");
  }
  const res = await window.eave.whisper.warmup(targetModel);
  if (!res.ok) {
    throw new Error(res.error || formatSttError("local-whisper", res.status?.message).message);
  }
}

export async function localWhisperTranscribe(
  audio: Float32Array,
  model: string,
  language: string,
  signal?: AbortSignal,
  meta?: LocalWhisperTranscribeMeta,
): Promise<string> {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (typeof window === "undefined" || !window.eave?.whisper?.transcribe) {
    throw new Error("Local speech runtime IPC bridge is unavailable.");
  }
  if (!audio || audio.length === 0) {
    return "";
  }

  const targetModel = model?.trim() || DEFAULT_LOCAL_WHISPER_MODEL;
  const requestId = meta?.requestId?.trim() || crypto.randomUUID();
  const audioBytes = new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength).slice();

  const onAbort = (): void => {
    window.eave?.whisper?.cancelTranscribe?.(requestId);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const res = await window.eave.whisper.transcribe({
      model: targetModel,
      language: language?.trim() || "auto",
      audio: audioBytes,
      requestId,
      ...(meta?.sessionGeneration !== undefined
        ? { sessionGeneration: meta.sessionGeneration }
        : {}),
    });
    if (signal?.aborted || res.cancelled) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (res.error) {
      throw new Error(res.error);
    }
    return res.text;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}
