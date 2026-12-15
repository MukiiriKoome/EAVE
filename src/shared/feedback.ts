import { validateProviderBaseUrl } from "./providers";
import {
  getSttProviderLabel,
  type ApiKeyProvider,
  type LlmErrorCategory,
  type LlmProviderId,
  type PersonaId,
  type SttProviderId,
  type TestConnectionOutcome,
} from "./types";

export type FeedbackTone = "info" | "success" | "warning" | "error";

export type FeedbackActionKind =
  | "open-ai-settings"
  | "open-audio-settings"
  | "open-speech-settings"
  | "open-tts-settings"
  | "retry-listen"
  | "retry-answer"
  | "open-setup";

export interface FormattedFeedback {
  /** Stable key used to prevent duplicate banners or toasts for the same issue. */
  dedupeKey: string;
  tone: FeedbackTone;
  title: string;
  /** Plain-language 3-part message: what happened, impact, and what to do next. */
  message: string;
  /** True when the problem blocks Eave from continuing cleanly until resolved. */
  blocking: boolean;
  action?: {
    label: string;
    kind: FeedbackActionKind;
  };
}

const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{10,}/g,
  /sk-(?:proj-)?[A-Za-z0-9_-]{16,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /gsk_[A-Za-z0-9_-]{16,}/g,
  /fw_[A-Za-z0-9_-]{12,}/g,
  /nvapi-[A-Za-z0-9_-]{12,}/g,
  /(Bearer\s+)[A-Za-z0-9._-]{12,}/gi,
];

/** Scrubs known API keys and common credential formats from messages and logs. */
export function redactSecrets(text: string, secrets: (string | undefined)[] = []): string {
  let clean = text;
  for (const secret of secrets) {
    if (secret && secret.trim().length >= 6) {
      clean = clean.split(secret.trim()).join("[redacted]");
    }
  }
  for (const re of SECRET_PATTERNS) {
    clean = clean.replace(re, (_m, prefix?: string) => (prefix ? `${prefix}[redacted]` : "[redacted]"));
  }
  return clean;
}

/** Strips stack traces, raw JSON error dumps, and technical prefixes from raw errors. */
export function sanitizeErrorText(err: unknown, secrets: (string | undefined)[] = []): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const redacted = redactSecrets(raw, secrets);
  // Drop stack lines and collapse whitespace.
  const firstLine = redacted.split(/\r?\n\s+at\s+/)[0].replace(/\s+/g, " ").trim();
  return firstLine.replace(/^(Error|TypeError|DOMException|AbortError):\s*/i, "");
}

export function providerDisplayName(provider: LlmProviderId): string {
  switch (provider) {
    case "groq":
      return "Groq";
    case "fireworks":
      return "Fireworks AI";
    case "nvidia":
      return "NVIDIA NIM";
    case "gemini":
      return "Google Gemini";
    case "anthropic":
      return "Anthropic";
    case "openai":
      return "OpenAI";
    case "ollama":
      return "Ollama";
    case "openai-compatible":
      return "Custom endpoint";
  }
}

function providerKeySourceHint(provider: LlmProviderId): string {
  switch (provider) {
    case "groq":
      return "Groq Console";
    case "fireworks":
      return "Fireworks AI Dashboard";
    case "nvidia":
      return "NVIDIA Build (build.nvidia.com)";
    case "gemini":
      return "Google AI Studio";
    case "anthropic":
      return "Anthropic Console";
    case "openai":
      return "OpenAI Platform";
    case "ollama":
      return "your local Ollama server";
    case "openai-compatible":
      return "your provider dashboard";
  }
}

const SERVER_CAPACITY_RE =
  /\b(500|502|503|504)\b|overloaded|service unavailable|internal server|no capacity available|capacity temporarily unavailable|degraded function cannot be invoked/i;
const OUTPUT_LIMIT_RE =
  /max_tokens.*(exceed|limit|too large|must be|greater than|invalid)|max_output_tokens.*(exceed|limit|too large|invalid)|max_completion_tokens.*(exceed|limit|too large|must be)|output.?token.?limit|exceeds.*maximum output/i;
const CONTEXT_LENGTH_RE =
  /max_tokens must be at least 1,\s*got\s+-[1-9]\d*|context.?length.?exceeded|maximum context length|prompt is too long|too many tokens|input.*exceeds.*context|request too large|payload too large|\b413\b|exceeds the maximum number of tokens|reduce the length of the messages|context window.*exceeded/i;

/**
 * Classifies a provider error into a structured diagnostic category with zero secrets.
 */
export function classifyProviderError(
  err: unknown,
  opts: {
    secrets?: (string | undefined)[];
    timedOut?: boolean;
    cancelled?: boolean;
    empty?: boolean;
    missingKey?: boolean;
    missingEndpoint?: boolean;
    contextLength?: boolean;
    outputLimit?: boolean;
  } = {},
): LlmErrorCategory {
  if (opts.cancelled) return "cancelled";
  if (opts.missingKey || opts.missingEndpoint) return "missing-config";
  if (opts.empty) return "empty";
  if (opts.outputLimit) return "output-limit";
  if (opts.contextLength) return "context-length";

  const raw = sanitizeErrorText(err, opts.secrets);
  if (
    /isn't configured yet|No server URL is set/i.test(raw)
  ) {
    return "missing-config";
  }
  if (opts.timedOut || /timed?\s*out|timeout|ETIMEDOUT|abort/i.test(raw)) {
    return "timeout";
  }
  if (
    /401|403|api.?key.?invalid|authentication|invalid.*api.?key|incorrect api key|permission.?denied|unauthorized/i.test(
      raw,
    )
  ) {
    return "auth";
  }
  // Check server / capacity availability before context-length or rate-limit heuristics
  // so 503 ("No capacity available for model ...") is never misclassified as context overflow.
  if (SERVER_CAPACITY_RE.test(raw)) {
    return "server";
  }
  if (/max_tokens must be at least 1,\s*got\s+-[1-9]\d*/i.test(raw)) {
    return "context-length";
  }
  if (OUTPUT_LIMIT_RE.test(raw)) {
    return "output-limit";
  }
  if (CONTEXT_LENGTH_RE.test(raw)) {
    return "context-length";
  }
  if (
    /404|not.?found|model.*not found|unsupported model|does not exist|model_not_found|deprecated|does not have access to function/i.test(
      raw,
    )
  ) {
    return "invalid-model";
  }
  if (/429|rate.?limit|quota|resource_exhausted|insufficient_quota|too many requests/i.test(raw)) {
    return "rate-limit";
  }
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|ECONNRESET|network|offline|socket|failed to fetch/i.test(raw)) {
    return "network";
  }
  return "unknown";
}

/**
 * Error raised by provider stream execution carrying pre-classified category metadata
 * and already user-safe redacted text so callers do not double-wrap or lose category info.
 */
export class CategorizedStreamError extends Error {
  constructor(
    message: string,
    public readonly category: LlmErrorCategory,
  ) {
    super(message);
    this.name = "CategorizedStreamError";
  }
}

/**
 * Classifies a dedicated connection-test failure into an explicit connection-test outcome
 * and structured error category.
 */
export function classifyConnectionTestOutcome(
  err: unknown,
  opts: {
    secrets?: (string | undefined)[];
    timedOut?: boolean;
    missingKey?: boolean;
    missingEndpoint?: boolean;
  } = {},
): { outcome: TestConnectionOutcome; errorCategory: LlmErrorCategory } {
  const category = classifyProviderError(err, opts);
  switch (category) {
    case "missing-config":
      return { outcome: "missing-credentials", errorCategory: category };
    case "auth":
      return { outcome: "auth-failed", errorCategory: category };
    case "timeout":
      return { outcome: "timeout", errorCategory: category };
    case "rate-limit":
      return { outcome: "rate-limited", errorCategory: category };
    case "invalid-model":
      return { outcome: "model-unavailable", errorCategory: category };
    case "network":
      return { outcome: "unreachable", errorCategory: category };
    default:
      return { outcome: "inference-failed", errorCategory: category };
  }
}

/**
 * Formats dedicated provider connection-test errors.
 * Always names the tested provider and never uses live answer-generation phrasing
 * ("this answer couldn't be generated").
 */
export function formatConnectionTestError(
  provider: LlmProviderId,
  model: string,
  err: unknown,
  opts: {
    secrets?: (string | undefined)[];
    timedOut?: boolean;
    missingKey?: boolean;
    missingEndpoint?: boolean;
  } = {},
): { outcome: TestConnectionOutcome; errorCategory: LlmErrorCategory; message: string } {
  const name = providerDisplayName(provider);
  const source = providerKeySourceHint(provider);
  const { outcome, errorCategory } = classifyConnectionTestOutcome(err, opts);
  const modelLabel = model ? ` (${model})` : "";

  switch (outcome) {
    case "missing-credentials":
      if (opts.missingEndpoint) {
        return {
          outcome,
          errorCategory,
          message:
            provider === "ollama"
              ? "Ollama base URL is missing. Enter your local server URL (e.g. http://localhost:11434) before testing."
              : `${name} URL is missing. Enter a valid base URL before testing.`,
        };
      }
      return {
        outcome,
        errorCategory,
        message: `${name} API key is not configured. Add your API key from ${source}, then test again.`,
      };

    case "auth-failed":
      return {
        outcome,
        errorCategory,
        message: `${name} authentication failed. Check your API key from ${source} and try again.`,
      };

    case "model-unavailable":
      return {
        outcome,
        errorCategory,
        message: `${name} rejected the selected model ID${modelLabel}. Pick an available model or refresh the model list.`,
      };

    case "rate-limited":
      return {
        outcome,
        errorCategory,
        message: `${name} rate-limited the connection test${modelLabel}. Wait a moment before retrying or check your quota.`,
      };

    case "timeout":
      return {
        outcome,
        errorCategory,
        message: `${name} connection test timed out${modelLabel}. Check your network connection and try again.`,
      };

    case "unreachable":
      return {
        outcome,
        errorCategory,
        message:
          provider === "ollama"
            ? "Ollama could not be reached. Start your local Ollama server or check its base URL."
            : `${name} could not be reached. Check your internet connection or endpoint URL.`,
      };

    case "inference-failed":
    default:
      return {
        outcome: "inference-failed",
        errorCategory,
        message: `${name} was reachable, but the test inference request${modelLabel} failed. Verify the model ID and retry.`,
      };
  }
}

/**
 * Formats any AI provider error into a consistent, plain-language 3-part message
 * (what happened, whether it affects Eave, and what to do next) with zero stack traces or secrets.
 */
export function formatProviderError(
  provider: LlmProviderId,
  err: unknown,
  opts: {
    secrets?: (string | undefined)[];
    timedOut?: boolean;
    interrupted?: boolean;
    empty?: boolean;
    missingKey?: boolean;
    missingEndpoint?: boolean;
    contextLength?: boolean;
    outputLimit?: boolean;
  } = {},
): FormattedFeedback {
  const name = providerDisplayName(provider);
  const source = providerKeySourceHint(provider);
  const category = classifyProviderError(err, opts);

  if (category === "missing-config" && opts.missingKey) {
    return {
      dedupeKey: `ai:missing-key:${provider}`,
      tone: "warning",
      title: `${name} API key needed`,
      message: `${name} isn't configured yet, so Eave can't generate answers. Add your API key from ${source} in Settings.`,
      blocking: true,
      action: { label: "Configure AI", kind: "open-ai-settings" },
    };
  }

  if (category === "missing-config" && opts.missingEndpoint) {
    return {
      dedupeKey: `ai:missing-endpoint:${provider}`,
      tone: "warning",
      title: `${name} URL needed`,
      message: `No server URL is set for ${name}, so Eave can't generate answers. Enter a valid base URL in Settings.`,
      blocking: true,
      action: { label: "Configure AI", kind: "open-ai-settings" },
    };
  }

  if (category === "empty") {
    return {
      dedupeKey: `ai:empty:${provider}`,
      tone: "warning",
      title: "Empty response",
      message: `${name} returned an empty response for this prompt. Your session is still active — click Regenerate or check your selected model in Settings.`,
      blocking: false,
      action: { label: "Regenerate", kind: "retry-answer" },
    };
  }

  if (category === "timeout") {
    return {
      dedupeKey: `ai:timeout:${provider}`,
      tone: "error",
      title: `${name} timed out`,
      message: `${name} took too long to respond, so this answer couldn't finish. Check your connection and try again.`,
      blocking: false,
      action: { label: "Retry", kind: "retry-answer" },
    };
  }

  if (category === "auth") {
    return {
      dedupeKey: `ai:auth:${provider}`,
      tone: "error",
      title: `${name} authentication failed`,
      message: `${name} couldn't authenticate this key, so Eave can't generate answers. Check that you copied the correct key from ${source}, then try again.`,
      blocking: true,
      action: { label: "Configure AI", kind: "open-ai-settings" },
    };
  }

  if (category === "output-limit") {
    return {
      dedupeKey: `ai:output-limit:${provider}`,
      tone: "warning",
      title: "Output limit rejected",
      message: `${name} rejected the requested output-token limit for this model. Choose another model or retry with a shorter question in Settings.`,
      blocking: false,
      action: { label: "Configure AI", kind: "open-ai-settings" },
    };
  }

  if (category === "context-length") {
    return {
      dedupeKey: `ai:context-length:${provider}`,
      tone: "warning",
      title: "Context window exceeded",
      message: `This request exceeded ${name}'s context window even after history reduction. Shorten your saved Resume / Notes in Settings, switch to a larger-context model, or clear older conversation turns.`,
      blocking: false,
      action: { label: "Configure AI", kind: "open-ai-settings" },
    };
  }

  if (category === "invalid-model") {
    return {
      dedupeKey: `ai:model:${provider}`,
      tone: "error",
      title: "Model unavailable",
      message: `The selected model isn't available on ${name}, so Eave can't draft answers with it. Choose another supported model in Settings.`,
      blocking: true,
      action: { label: "Configure AI", kind: "open-ai-settings" },
    };
  }

  if (category === "rate-limit") {
    return {
      dedupeKey: `ai:ratelimit:${provider}`,
      tone: "warning",
      title: "Rate limit reached",
      message:
        provider === "nvidia"
          ? "NVIDIA NIM temporarily rate-limited or reached your free developer quota for this request. Wait briefly and retry, or switch providers explicitly in Settings."
          : `${name} is temporarily limiting requests, so this answer couldn't be generated. Wait a moment before trying again or check your quota.`,
      blocking: false,
      action: { label: "Retry", kind: "retry-answer" },
    };
  }

  if (category === "network") {
    if (provider === "ollama") {
      return {
        dedupeKey: "ai:network:ollama",
        tone: "error",
        title: "Can't reach Ollama",
        message:
          "Eave couldn't connect to Ollama on this computer, so answers can't be generated. Start Ollama or check the Ollama URL in Settings.",
        blocking: true,
        action: { label: "Configure AI", kind: "open-ai-settings" },
      };
    }
    return {
      dedupeKey: `ai:network:${provider}`,
      tone: "error",
      title: "Network problem",
      message: `Eave couldn't reach ${name}, so this answer couldn't be generated. Check your internet connection or endpoint URL and retry.`,
      blocking: false,
      action: { label: "Retry", kind: "retry-answer" },
    };
  }

  if (opts.interrupted) {
    return {
      dedupeKey: `ai:interrupted:${provider}`,
      tone: "warning",
      title: "Response interrupted",
      message: `The connection to ${name} dropped while generating this answer. Any partial text is preserved — click Regenerate to try again.`,
      blocking: false,
      action: { label: "Regenerate", kind: "retry-answer" },
    };
  }

  if (category === "server") {
    return {
      dedupeKey: `ai:server:${provider}`,
      tone: "error",
      title: `${name} temporarily unavailable`,
      message: `${name} is having a temporary service issue, so this answer couldn't be generated. Wait a moment and try again.`,
      blocking: false,
      action: { label: "Retry", kind: "retry-answer" },
    };
  }

  return {
    dedupeKey: `ai:generic:${provider}`,
    tone: "error",
    title: `${name} request failed`,
    message: `Eave couldn't get a response from ${name}. Check your provider settings or connection and try again.`,
    blocking: false,
    action: { label: "Configure AI", kind: "open-ai-settings" },
  };
}

/**
 * Formats speech-to-text failures (Local Whisper, Groq, OpenAI) into plain-language guidance.
 */
export function formatSttError(
  provider: SttProviderId,
  err: unknown,
  opts: { secrets?: (string | undefined)[]; status?: number; missingKey?: boolean } = {},
): FormattedFeedback {
  const raw = sanitizeErrorText(err, opts.secrets);
  const label = getSttProviderLabel(provider);

  if (opts.missingKey) {
    return {
      dedupeKey: `stt:missing-key:${provider}`,
      tone: "warning",
      title: `${label} API key needed`,
      message: `No ${label} API key is saved, so live speech can't be transcribed. Add your key in Settings or switch to Local Whisper.`,
      blocking: true,
      action: { label: "Speech settings", kind: "open-speech-settings" },
    };
  }

  if (provider === "local-whisper") {
    if (/not installed|model.*missing|install.*whisper/i.test(raw)) {
      return {
        dedupeKey: "stt:local-whisper:missing",
        tone: "warning",
        title: "Local Whisper model not installed",
        message:
          "Local Whisper needs a downloaded speech model (~43 MB) before transcribing. Open Speech recognition settings to install and verify it, or switch to a fast online provider (Groq, Deepgram, Fireworks, Gemini, or OpenAI).",
        blocking: true,
        action: { label: "Install Whisper", kind: "open-speech-settings" },
      };
    }
    if (/corrupt|checksum|integrity/i.test(raw)) {
      return {
        dedupeKey: "stt:local-whisper:corrupt",
        tone: "error",
        title: "Local Whisper model corrupted",
        message:
          "The saved Local Whisper model failed integrity verification. Reinstall or verify it in Speech recognition settings.",
        blocking: true,
        action: { label: "Repair Whisper", kind: "open-speech-settings" },
      };
    }
    if (/runtime|onnx/i.test(raw)) {
      return {
        dedupeKey: "stt:local-whisper:runtime",
        tone: "error",
        title: "Local Whisper runtime unavailable",
        message:
          "Eave's local speech runtime could not initialize on this device. Open Speech recognition settings for diagnostics or switch to cloud STT.",
        blocking: true,
        action: { label: "Speech settings", kind: "open-speech-settings" },
      };
    }
    return {
      dedupeKey: "stt:local-whisper",
      tone: "error",
      title: "Local Whisper transcription failed",
      message:
        "Eave couldn't run local Whisper transcription. Open Speech recognition settings to verify your installed model or switch speech provider.",
      blocking: true,
      action: { label: "Speech settings", kind: "open-speech-settings" },
    };
  }

  if (opts.status === 401 || opts.status === 403 || /401|403|unauthorized|invalid.*key/i.test(raw)) {
    return {
      dedupeKey: `stt:auth:${provider}`,
      tone: "error",
      title: `${label} transcription key rejected`,
      message: `${label} couldn't authenticate your API key, so live audio can't be transcribed. Update your ${label} key in Settings or switch to Local Whisper.`,
      blocking: true,
      action: { label: "Speech settings", kind: "open-speech-settings" },
    };
  }

  if (opts.status === 429 || /429|rate.?limit|quota/i.test(raw)) {
    return {
      dedupeKey: `stt:ratelimit:${provider}`,
      tone: "warning",
      title: "Transcription rate limit reached",
      message: `${label} is temporarily limiting transcription requests, so some speech may be skipped. Wait a moment or switch to Local Whisper in Settings.`,
      blocking: false,
      action: { label: "Speech settings", kind: "open-speech-settings" },
    };
  }

  if (/timed?\s*out|abort|ECONNREFUSED|fetch failed|ENOTFOUND|network/i.test(raw)) {
    return {
      dedupeKey: `stt:network:${provider}`,
      tone: "error",
      title: "Transcription network error",
      message: `Eave couldn't reach ${label} to transcribe speech. Check your internet connection or switch to offline Local Whisper in Settings.`,
      blocking: false,
      action: { label: "Speech settings", kind: "open-speech-settings" },
    };
  }

  return {
    dedupeKey: `stt:generic:${provider}`,
    tone: "error",
    title: "Transcription failed",
    message: `Eave couldn't transcribe the last audio segment using ${label}. Audio capture is still running — check Speech recognition settings if this continues.`,
    blocking: false,
    action: { label: "Speech settings", kind: "open-speech-settings" },
  };
}

export type AudioIssueKind =
  | "mic-denied"
  | "mic-missing"
  | "mic-busy"
  | "mic-disconnected"
  | "mic-no-signal"
  | "mic-failed"
  | "system-denied"
  | "system-missing"
  | "system-no-track"
  | "system-disconnected"
  | "system-no-signal"
  | "system-failed"
  | "all-sources-disabled"
  | "no-audio-sources";

/** Classifies a raw audio DOMException / Error into a clean AudioIssueKind. */
export function classifyAudioError(
  source: "microphone" | "system",
  err: unknown,
): AudioIssueKind {
  const name = err instanceof DOMException ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err ?? "");

  if (name === "NotAllowedError" || name === "PermissionDeniedError" || /permission|denied|declined/i.test(msg)) {
    return source === "microphone" ? "mic-denied" : "system-denied";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return source === "microphone" ? "mic-missing" : "system-missing";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return source === "microphone" ? "mic-busy" : "system-failed";
  }
  if (source === "system" && /no call audio track|no audio track/i.test(msg)) {
    return "system-no-track";
  }
  return source === "microphone" ? "mic-failed" : "system-failed";
}

/** Formats audio capture & diagnostic issues into Eave's 3-part plain-language feedback. */
export function formatAudioFeedback(kind: AudioIssueKind): FormattedFeedback {
  switch (kind) {
    case "mic-denied":
      return {
        dedupeKey: "audio:mic-denied",
        tone: "error",
        title: "Microphone access denied",
        message:
          "Eave can't access your microphone, so your voice won't be captured. Allow microphone access in your system permissions or select another input device.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "mic-missing":
      return {
        dedupeKey: "audio:mic-missing",
        tone: "error",
        title: "No microphone found",
        message:
          "Eave couldn't find an available microphone, so your voice can't be captured. Connect a microphone or disable Microphone capture in Audio settings.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "mic-busy":
      return {
        dedupeKey: "audio:mic-busy",
        tone: "error",
        title: "Microphone busy",
        message:
          "Another app is exclusively using your microphone, so Eave can't capture it. Close the conflicting app or pick a different input device in Audio settings.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "mic-disconnected":
      return {
        dedupeKey: "audio:mic-disconnected",
        tone: "warning",
        title: "Microphone disconnected",
        message:
          "Your microphone stream stopped unexpectedly, so Eave is no longer hearing your side. Reconnect your device and restart listening.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "mic-no-signal":
      return {
        dedupeKey: "audio:mic-no-signal",
        tone: "warning",
        title: "No microphone signal",
        message:
          "Eave connected to your microphone but didn't hear any voice during the test. Check that your mic isn't muted or select another device.",
        blocking: false,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "mic-failed":
      return {
        dedupeKey: "audio:mic-failed",
        tone: "error",
        title: "Microphone capture failed",
        message:
          "Eave couldn't start your microphone, so your voice won't be captured. Check your system permissions or select another input device in Audio settings.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "system-denied":
      return {
        dedupeKey: "audio:system-denied",
        tone: "warning",
        title: "Call audio permission declined",
        message:
          "Call audio sharing was cancelled, so Eave can't hear the other speaker automatically. Allow screen/audio capture or type questions manually below.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "system-missing":
    case "system-no-track":
      return {
        dedupeKey: "audio:system-no-track",
        tone: "warning",
        title: "No call audio available",
        message:
          "Eave isn't receiving audio from the call, so it can't transcribe the other speaker. Check your system audio capture settings (PipeWire/PulseAudio on Linux, BlackHole on macOS).",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "system-disconnected":
      return {
        dedupeKey: "audio:system-disconnected",
        tone: "warning",
        title: "Call audio stream stopped",
        message:
          "Call audio capture stopped, so Eave can no longer hear the other speaker. Click Start listening to reconnect.",
        blocking: true,
        action: { label: "Reconnect", kind: "retry-listen" },
      };
    case "system-no-signal":
      return {
        dedupeKey: "audio:system-no-signal",
        tone: "warning",
        title: "No call audio detected",
        message:
          "Eave connected to system audio, but no sound played during the test. Play audio or join a call and test again.",
        blocking: false,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "system-failed":
      return {
        dedupeKey: "audio:system-failed",
        tone: "error",
        title: "Call audio capture failed",
        message:
          "Eave couldn't capture call audio, so the other speaker won't be transcribed. Check your Audio settings or use manual questions instead.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "all-sources-disabled":
      return {
        dedupeKey: "audio:all-disabled",
        tone: "warning",
        title: "Audio sources turned off",
        message:
          "Both microphone and call audio are disabled, so live listening can't start. Enable at least one source in Audio settings.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
    case "no-audio-sources":
      return {
        dedupeKey: "audio:none-started",
        tone: "error",
        title: "Audio capture couldn't start",
        message:
          "Eave couldn't open either your microphone or call audio, so live listening stopped. Check your permissions and test your devices in Audio settings.",
        blocking: true,
        action: { label: "Audio settings", kind: "open-audio-settings" },
      };
  }
}

/* ------------------------------------------------------ Inline Validation */

/** Validates a candidate API key before saving. Returns an actionable message or null if valid. */
export function validateApiKey(provider: ApiKeyProvider, rawValue: string): string | null {
  const value = rawValue.trim();
  if (!value) {
    return "Enter an API key before saving.";
  }
  if (/\s/.test(value)) {
    return "API keys can't contain spaces or line breaks. Paste the key on a single line.";
  }
  if (value.length < 12) {
    return "This key looks too short to be valid. Copy the full key from your provider console.";
  }
  if (provider === "gemini" && !value.startsWith("AIza")) {
    return 'Google Gemini keys normally start with "AIza". Double-check that you copied the key from Google AI Studio.';
  }
  if (provider === "anthropic" && !value.startsWith("sk-ant-")) {
    return 'Anthropic keys normally start with "sk-ant-". Check that you copied the key from Anthropic Console.';
  }
  if (provider === "openai" && !value.startsWith("sk-")) {
    return 'OpenAI keys normally start with "sk-". Check that you copied the key from OpenAI Platform.';
  }
  if (provider === "groq" && !value.startsWith("gsk_")) {
    return 'Groq keys normally start with "gsk_". Check that you copied the key from Groq Console.';
  }
  return null;
}

/** Validates an Ollama, NVIDIA NIM, or OpenAI-compatible HTTP(S) base URL with SSRF guards. */
export function validateEndpointUrl(rawValue: string, label: string): string | null {
  const value = rawValue.trim();
  if (!value) {
    return `Enter a valid ${label} (for example, https://api.example.com/v1).`;
  }
  const checked = validateProviderBaseUrl(value);
  return checked.ok ? null : checked.error;
}

/** Validates a model identifier when required by the active provider. */
export function validateModelId(rawValue: string, required: boolean): string | null {
  const value = rawValue.trim();
  if (!value && required) {
    return "Enter a model ID supported by your endpoint so Eave knows which model to call.";
  }
  if (/\s/.test(value)) {
    return "Model IDs shouldn't contain spaces. Remove any spaces and try again.";
  }
  return null;
}

/** Validates custom persona instructions when Custom mode is selected. */
export function validateCustomPrompt(persona: PersonaId, rawValue: string): string | null {
  if (persona === "custom" && !rawValue.trim()) {
    return "Add custom instructions below, or Eave will fall back to general assistant behaviour.";
  }
  return null;
}
