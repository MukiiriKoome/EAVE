/** Renderer-side client for the local Whisper worker. */
import { formatSttError } from "../../../shared/feedback";

interface Pending {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
const pending = new Map<string, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./localWhisper.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent): void => {
    const m = e.data as { type: string; id?: string; text?: string; error?: string };
    if (m.type === "result" && m.id) {
      pending.get(m.id)?.resolve(m.text ?? "");
      pending.delete(m.id);
    } else if (m.type === "ready" && m.id) {
      pending.get(m.id)?.resolve("");
      pending.delete(m.id);
    } else if (m.type === "error" && m.id && pending.has(m.id)) {
      console.warn("[stt:local-whisper] worker error:", m.error);
      pending.get(m.id)?.reject(new Error(formatSttError("local-whisper", m.error).message));
      pending.delete(m.id);
    }
  };
  w.onerror = (e): void => {
    // Reset worker reference so the next call spawns a fresh worker instead of hanging.
    console.warn("[stt:local-whisper] worker crashed:", e.message);
    worker = null;
    const msg = formatSttError("local-whisper", e.message).message;
    for (const p of pending.values()) {
      p.reject(new Error(msg));
    }
    pending.clear();
  };
  w.onmessageerror = (): void => {
    console.warn("[stt:local-whisper] worker message error");
    worker = null;
    const msg = formatSttError("local-whisper", "Malformed worker message").message;
    for (const p of pending.values()) {
      p.reject(new Error(msg));
    }
    pending.clear();
  };
  worker = w;
  return w;
}

/** Terminates the background Whisper worker and rejects any in-flight promises. */
export function terminateLocalWhisper(): void {
  if (worker) {
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    worker = null;
  }
  if (pending.size > 0) {
    for (const p of pending.values()) {
      p.reject(new Error("Local speech recognition stopped."));
    }
    pending.clear();
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("beforeunload", terminateLocalWhisper);
}

/** Kick off model download/initialization ahead of the first utterance and resolve when ready. */
export function warmupLocalWhisper(model: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const id = crypto.randomUUID();
    pending.set(id, { resolve: () => resolve(), reject });
    getWorker().postMessage({ type: "warmup", id, model });
  });
}

export function localWhisperTranscribe(
  audio: Float32Array,
  model: string,
  language: string,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const id = crypto.randomUUID();
    pending.set(id, { resolve, reject });
    // Copy so we can transfer the buffer without detaching the caller's array.
    const copy = audio.slice();
    getWorker().postMessage({ type: "transcribe", id, model, language, audio: copy }, [copy.buffer]);
  });
}
