/** Renderer-side client for the local Whisper worker. */
import { formatSttError } from "../../../shared/feedback";

const WHISPER_WARMUP_TIMEOUT_MS = 180_000;
const WHISPER_TRANSCRIBE_TIMEOUT_MS = 60_000;

interface Pending {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

let worker: Worker | null = null;
const pending = new Map<string, Pending>();

function rejectAllPending(errFactory: () => Error): void {
  const entries = Array.from(pending.values());
  pending.clear();
  for (const p of entries) {
    p.cleanup();
    p.reject(errFactory());
  }
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./localWhisper.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent): void => {
    const m = e.data as { type: string; id?: string; text?: string; error?: string };
    if (!m.id) return;
    const entry = pending.get(m.id);
    if (!entry) return;

    if (m.type === "result") {
      pending.delete(m.id);
      entry.cleanup();
      entry.resolve(m.text ?? "");
    } else if (m.type === "ready") {
      pending.delete(m.id);
      entry.cleanup();
      entry.resolve("");
    } else if (m.type === "error") {
      console.warn("[stt:local-whisper] worker error:", m.error);
      pending.delete(m.id);
      entry.cleanup();
      entry.reject(new Error(formatSttError("local-whisper", m.error).message));
    }
  };
  w.onerror = (e): void => {
    // Terminate broken worker and reset reference so next call spawns a fresh worker.
    console.warn("[stt:local-whisper] worker crashed:", e.message);
    w.onmessage = null;
    w.onerror = null;
    w.onmessageerror = null;
    try {
      w.terminate();
    } catch {
      // Ignore termination errors on crashed workers.
    }
    if (worker === w) worker = null;
    const msg = formatSttError("local-whisper", e.message).message;
    rejectAllPending(() => new Error(msg));
  };
  w.onmessageerror = (): void => {
    console.warn("[stt:local-whisper] worker message error");
    w.onmessage = null;
    w.onerror = null;
    w.onmessageerror = null;
    try {
      w.terminate();
    } catch {
      // Ignore termination errors on broken workers.
    }
    if (worker === w) worker = null;
    const msg = formatSttError("local-whisper", "Malformed worker message").message;
    rejectAllPending(() => new Error(msg));
  };
  worker = w;
  return w;
}

function resetWorkerAfterInterrupt(reason: string): void {
  if (worker) {
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    try {
      worker.terminate();
    } catch {
      // Ignore termination errors.
    }
    worker = null;
  }
  if (pending.size > 0) {
    rejectAllPending(() => new Error(reason));
  }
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
    rejectAllPending(() => new Error("Local speech recognition stopped."));
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("beforeunload", terminateLocalWhisper);
}

/** Kick off model download/initialization ahead of the first utterance and resolve when ready. */
export function warmupLocalWhisper(model: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.cleanup();
      entry.reject(new Error("Local speech model download timed out. Check your connection and try again."));
      resetWorkerAfterInterrupt("Local speech model download timed out.");
    }, WHISPER_WARMUP_TIMEOUT_MS);

    pending.set(id, {
      resolve: () => resolve(),
      reject,
      cleanup: () => clearTimeout(timer),
    });

    try {
      getWorker().postMessage({ type: "warmup", id, model });
    } catch (err) {
      const entry = pending.get(id);
      pending.delete(id);
      entry?.cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function localWhisperTranscribe(
  audio: Float32Array,
  model: string,
  language: string,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<string>((resolve, reject) => {
    const id = crypto.randomUUID();
    const onAbort = (): void => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.cleanup();
      entry.reject(new DOMException("Aborted", "AbortError"));
      resetWorkerAfterInterrupt("Local speech transcription aborted.");
    };

    const timer = setTimeout(() => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.cleanup();
      entry.reject(new Error("Local speech transcription timed out."));
      resetWorkerAfterInterrupt("Local speech transcription timed out.");
    }, WHISPER_TRANSCRIBE_TIMEOUT_MS);

    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    pending.set(id, { resolve, reject, cleanup });
    try {
      // Copy so we can transfer the buffer without detaching the caller's array.
      const copy = audio.slice();
      getWorker().postMessage({ type: "transcribe", id, model, language, audio: copy }, [copy.buffer]);
    } catch (err) {
      const entry = pending.get(id);
      pending.delete(id);
      entry?.cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
