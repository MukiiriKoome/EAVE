import type { SttTranscribeRequest, SttTranscribeResult } from "../../shared/types";
import { formatSttError, redactSecrets } from "../../shared/feedback";
import { getSettings } from "../settings";
import { CLOUD_STT_ENDPOINTS, resolveCloudSttModel } from "./coordinator";

export { createCloudSttCoordinator, resolveCloudSttModel } from "./coordinator";

const STT_TIMEOUT_MS = 20_000;

/**
 * Cloud transcription of a single utterance (WAV). Local Whisper runs entirely
 * in the renderer worker and never reaches here.
 */
export async function transcribeCloud(
  req: SttTranscribeRequest,
  callerSignal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<SttTranscribeResult> {
  const cfg =
    req.provider === "openai" || req.provider === "groq"
      ? CLOUD_STT_ENDPOINTS[req.provider]
      : undefined;
  if (!cfg) {
    return {
      text: "",
      error:
        "Selected speech recognition provider isn't supported. Choose Local Whisper, Groq, or OpenAI in Settings.",
    };
  }

  if (callerSignal?.aborted) {
    return { text: "", cancelled: true, error: "Cancelled" };
  }

  const currentSettings = getSettings();
  const key = (currentSettings.apiKeys[cfg.keyName] || "").trim();
  const initialSecrets = Object.values(currentSettings.apiKeys).filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  if (!key) {
    return {
      text: "",
      error: formatSttError(req.provider, null, { missingKey: true }).message,
    };
  }

  const getAllSecrets = (): string[] => {
    const latest = Object.values(getSettings().apiKeys).filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    return Array.from(new Set([key, ...initialSecrets, ...latest]));
  };

  const model = resolveCloudSttModel(req.provider, req.model, cfg.defaultModel);

  const form = new FormData();
  form.append("file", new Blob([req.wav], { type: "audio/wav" }), "audio.wav");
  form.append("model", model);
  form.append("response_format", "json");
  if (req.language && req.language !== "auto") form.append("language", req.language);

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = (): void => controller.abort();
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, STT_TIMEOUT_MS);

  try {
    const res = await fetchFn(cfg.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: controller.signal,
    });
    if (callerSignal?.aborted) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    if (!res.ok) {
      const secrets = getAllSecrets();
      const body = redactSecrets((await res.text()).slice(0, 240), secrets);
      console.warn(`[stt:${req.provider}] HTTP ${res.status}:`, body);
      return {
        text: "",
        error: formatSttError(req.provider, body, { status: res.status, secrets }).message,
      };
    }
    const data = (await res.json()) as { text?: string };
    if (callerSignal?.aborted) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    return { text: (data.text || "").trim() };
  } catch (err) {
    if (callerSignal?.aborted && !timedOut) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    const secrets = getAllSecrets();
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
