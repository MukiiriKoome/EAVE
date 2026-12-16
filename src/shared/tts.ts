/** Shared text-to-speech types, curated voice catalogs, WAV encoding, and Markdown speech preparation helpers. */

export type TtsProviderId = "kokoro" | "openai" | "gemini" | "groq" | "system";
export type CloudTtsProviderId = "openai" | "gemini" | "groq";

export interface TtsSettings {
  /** Master toggle showing/hiding read-aloud speaker controls. Default true. */
  enabled: boolean;
  /**
   * Speech backend:
   * - "kokoro": Local neural Kokoro-82M ONNX (free, offline, natural speech on CPU)
   * - "openai": OpenAI Cloud TTS (gpt-4o-mini-tts / tts-1-hd / tts-1)
   * - "gemini": Google Gemini TTS (gemini-2.5-flash-preview-tts / pro)
   * - "groq": Groq Orpheus English TTS (canopylabs/orpheus-v1-english)
   * - "system": Built-in OS speech engine (spd-say / espeak-ng / say / PowerShell)
   */
  provider: TtsProviderId;
  /** Provider-specific voice identifier ("" = provider recommended default). */
  voice: string;
  /** Cloud TTS model ID (provider-specific). */
  model: string;
  /** Speech playback rate multiplier (0.75 - 1.5). Default 1.0. */
  rate: number;
  /** Speech pitch multiplier where supported (0.75 - 1.25). Default 1.0. */
  pitch: number;
  /** Playback gain/volume (0.1 - 1.0). Default 1.0. */
  volume: number;
  /** Opt-in: automatically read completed typed-text AI answers aloud. Default false. */
  autoRead: boolean;
  /** Automatically read AI answers & feedback aloud for voice-submitted turns. Default true. */
  autoReadVoiceReplies: boolean;
  /** Automatically submit microphone dictation after a natural speaking pause. Default true. */
  autoSubmitOnPause: boolean;
  /** Pause duration in ms before automatic voice submission (800 - 4000). Default 1800. */
  pauseSilenceMs: number;
}

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  enabled: true,
  provider: "system",
  voice: "",
  model: "gpt-4o-mini-tts",
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  autoRead: false,
  autoReadVoiceReplies: true,
  autoSubmitOnPause: true,
  pauseSilenceMs: 1800,
};

export interface TtsVoiceInfo {
  id: string;
  name: string;
  label: string;
  language: string;
  languageLabel: string;
  accent?: string;
  gender?: "Female" | "Male" | "Neutral";
  style?: string;
  quality: "neural" | "standard" | "basic";
}

export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_APPROX_DOWNLOAD_MB = 92;
export const KOKORO_APPROX_RAM_GB = 0.4;

export const KOKORO_TTS_VOICES: readonly TtsVoiceInfo[] = [
  // American English (Female)
  { id: "af_heart", name: "Heart", label: "Heart — Warm & expressive (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Warm, natural conversation", quality: "neural" },
  { id: "af_bella", name: "Bella", label: "Bella — Clear & confident (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Studio clarity", quality: "neural" },
  { id: "af_nicole", name: "Nicole", label: "Nicole — Soft & calm (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Gentle, attentive", quality: "neural" },
  { id: "af_sarah", name: "Sarah", label: "Sarah — Steady & articulate (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Balanced narration", quality: "neural" },
  { id: "af_nova", name: "Nova", label: "Nova — Bright & crisp (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Modern, upbeat", quality: "neural" },
  { id: "af_sky", name: "Sky", label: "Sky — Light & airy (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Smooth, relaxed", quality: "neural" },
  { id: "af_aoede", name: "Aoede", label: "Aoede — Poised & fluent (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Expressive pacing", quality: "neural" },
  { id: "af_kore", name: "Kore", label: "Kore — Direct & grounded (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Crisp delivery", quality: "neural" },
  { id: "af_jessica", name: "Jessica", label: "Jessica — Friendly & casual (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Natural everyday tone", quality: "neural" },
  { id: "af_river", name: "River", label: "River — Calm & neutral (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Even cadence", quality: "neural" },
  { id: "af_alloy", name: "Alloy", label: "Alloy — Even & clear (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Female", style: "Clean articulation", quality: "neural" },
  // American English (Male)
  { id: "am_michael", name: "Michael", label: "Michael — Warm & assured (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Rich, natural cadence", quality: "neural" },
  { id: "am_fenrir", name: "Fenrir", label: "Fenrir — Resonant & crisp (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Deep, clear articulation", quality: "neural" },
  { id: "am_puck", name: "Puck", label: "Puck — Conversational & engaged (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Lively, approachable", quality: "neural" },
  { id: "am_eric", name: "Eric", label: "Eric — Calm & measured (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Thoughtful delivery", quality: "neural" },
  { id: "am_liam", name: "Liam", label: "Liam — Smooth & direct (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Clear technical explanations", quality: "neural" },
  { id: "am_adam", name: "Adam", label: "Adam — Deep & steady (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Grounded baritone", quality: "neural" },
  { id: "am_onyx", name: "Onyx", label: "Onyx — Low & composed (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Calm baritone", quality: "neural" },
  { id: "am_echo", name: "Echo", label: "Echo — Smooth tenor (US)", language: "en-US", languageLabel: "English (US)", accent: "American", gender: "Male", style: "Clean narration", quality: "neural" },
  // British English (Female)
  { id: "bf_emma", name: "Emma", label: "Emma — Crisp & warm (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Female", style: "Polished British natural", quality: "neural" },
  { id: "bf_isabella", name: "Isabella", label: "Isabella — Calm & refined (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Female", style: "Relaxed narration", quality: "neural" },
  { id: "bf_alice", name: "Alice", label: "Alice — Clear & gentle (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Female", style: "Soft articulate", quality: "neural" },
  { id: "bf_lily", name: "Lily", label: "Lily — Light & expressive (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Female", style: "Natural conversation", quality: "neural" },
  // British English (Male)
  { id: "bm_george", name: "George", label: "George — Clear & authoritative (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Male", style: "Warm British baritone", quality: "neural" },
  { id: "bm_fable", name: "Fable", label: "Fable — Expressive storyteller (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Male", style: "Articulate narration", quality: "neural" },
  { id: "bm_lewis", name: "Lewis", label: "Lewis — Steady & relaxed (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Male", style: "Conversational British", quality: "neural" },
  { id: "bm_daniel", name: "Daniel", label: "Daniel — Clean & composed (UK)", language: "en-GB", languageLabel: "English (UK)", accent: "British", gender: "Male", style: "Measured delivery", quality: "neural" },
] as const;

export const OPENAI_TTS_MODELS = ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"] as const;

export const OPENAI_TTS_VOICES: readonly TtsVoiceInfo[] = [
  { id: "alloy", name: "Alloy", label: "Alloy (Balanced)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "Neutral", gender: "Neutral", style: "Balanced & versatile", quality: "neural" },
  { id: "ash", name: "Ash", label: "Ash (Warm)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Male", style: "Warm & conversational", quality: "neural" },
  { id: "coral", name: "Coral", label: "Coral (Expressive)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Female", style: "Expressive & engaging", quality: "neural" },
  { id: "echo", name: "Echo", label: "Echo (Calm)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Male", style: "Calm & measured", quality: "neural" },
  { id: "fable", name: "Fable", label: "Fable (Clear)", language: "en-GB", languageLabel: "Multilingual / English (UK)", accent: "British", gender: "Neutral", style: "Clear storytelling", quality: "neural" },
  { id: "nova", name: "Nova", label: "Nova (Crisp)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Female", style: "Crisp & energetic", quality: "neural" },
  { id: "onyx", name: "Onyx", label: "Onyx (Deep)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Male", style: "Deep & steady", quality: "neural" },
  { id: "sage", name: "Sage", label: "Sage (Steady)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Female", style: "Steady & reassuring", quality: "neural" },
  { id: "shimmer", name: "Shimmer", label: "Shimmer (Bright)", language: "en-US", languageLabel: "Multilingual / English (US)", accent: "American", gender: "Female", style: "Bright & clear", quality: "neural" },
] as const;

export const GEMINI_TTS_MODELS = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"] as const;

export const GEMINI_TTS_VOICES: readonly TtsVoiceInfo[] = [
  { id: "Kore", name: "Kore", label: "Kore — Firm & clear", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Firm, direct", quality: "neural" },
  { id: "Puck", name: "Puck", label: "Puck — Upbeat & conversational", language: "en-US", languageLabel: "Multilingual / English", gender: "Male", style: "Upbeat, warm", quality: "neural" },
  { id: "Aoede", name: "Aoede", label: "Aoede — Breezy & natural", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Natural cadence", quality: "neural" },
  { id: "Charon", name: "Charon", label: "Charon — Informative & calm", language: "en-US", languageLabel: "Multilingual / English", gender: "Male", style: "Clear, informative", quality: "neural" },
  { id: "Fenrir", name: "Fenrir", label: "Fenrir — Expressive & lively", language: "en-US", languageLabel: "Multilingual / English", gender: "Male", style: "Expressive, dynamic", quality: "neural" },
  { id: "Leda", name: "Leda", label: "Leda — Smooth & youthful", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Smooth, engaging", quality: "neural" },
  { id: "Zephyr", name: "Zephyr", label: "Zephyr — Bright & friendly", language: "en-US", languageLabel: "Multilingual / English", gender: "Neutral", style: "Bright, helpful", quality: "neural" },
  { id: "Orus", name: "Orus", label: "Orus — Steady & articulate", language: "en-US", languageLabel: "Multilingual / English", gender: "Male", style: "Composed, articulate", quality: "neural" },
  { id: "Sulafat", name: "Sulafat", label: "Sulafat — Warm & thoughtful", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Warm, reassuring", quality: "neural" },
  { id: "Achernar", name: "Achernar", label: "Achernar — Soft & gentle", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Soft-spoken", quality: "neural" },
  { id: "Callirrhoe", name: "Callirrhoe", label: "Callirrhoe — Easy-going", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Relaxed, fluent", quality: "neural" },
  { id: "Gacrux", name: "Gacrux", label: "Gacrux — Mature & balanced", language: "en-US", languageLabel: "Multilingual / English", gender: "Female", style: "Experienced narration", quality: "neural" },
] as const;

export const GROQ_TTS_MODELS = ["canopylabs/orpheus-v1-english"] as const;

export const GROQ_TTS_VOICES: readonly TtsVoiceInfo[] = [
  { id: "autumn", name: "Autumn", label: "Autumn — Warm & expressive (English)", language: "en-US", languageLabel: "English", gender: "Female", style: "Natural, warm", quality: "neural" },
  { id: "diana", name: "Diana", label: "Diana — Clear & poised (English)", language: "en-US", languageLabel: "English", gender: "Female", style: "Articulate, steady", quality: "neural" },
  { id: "hannah", name: "Hannah", label: "Hannah — Conversational & crisp (English)", language: "en-US", languageLabel: "English", gender: "Female", style: "Friendly, crisp", quality: "neural" },
  { id: "troy", name: "Troy", label: "Troy — Smooth & direct (English)", language: "en-US", languageLabel: "English", gender: "Male", style: "Clean, conversational", quality: "neural" },
  { id: "daniel", name: "Daniel", label: "Daniel — Calm & balanced (English)", language: "en-US", languageLabel: "English", gender: "Male", style: "Measured, natural", quality: "neural" },
  { id: "austin", name: "Austin", label: "Austin — Engaged & friendly (English)", language: "en-US", languageLabel: "English", gender: "Male", style: "Upbeat, warm", quality: "neural" },
] as const;

export type KokoroModelState =
  | "not-installed"
  | "downloading"
  | "verifying"
  | "ready"
  | "corrupted"
  | "runtime-missing"
  | "error";

export interface KokoroStatus {
  modelId: string;
  state: KokoroModelState;
  runtimeAvailable: boolean;
  runtimeDetail: string;
  approxDownloadMb: number;
  approxRamGb: number;
  downloadedBytes: number;
  detail: string;
  lastError?: string;
}

export interface KokoroInstallProgress {
  state: "downloading" | "verifying" | "ready" | "cancelled" | "error";
  progressPct: number;
  downloadedBytes: number;
  totalBytes: number;
  currentFile?: string;
  message: string;
}

export interface KokoroOperationResult {
  ok: boolean;
  status: KokoroStatus;
  cancelled?: boolean;
  error?: string;
  smokeLatencyMs?: number;
}

export function isCloudTtsProvider(provider: TtsProviderId): provider is CloudTtsProviderId {
  return provider === "openai" || provider === "gemini" || provider === "groq";
}

export function isPitchSupportedForTtsProvider(provider: TtsProviderId): boolean {
  return provider === "system";
}

export function getDefaultVoiceForProvider(provider: TtsProviderId): string {
  switch (provider) {
    case "kokoro":
      return "af_heart";
    case "openai":
      return "coral";
    case "gemini":
      return "Kore";
    case "groq":
      return "autumn";
    case "system":
    default:
      return "";
  }
}

export function getDefaultModelForProvider(provider: TtsProviderId): string {
  switch (provider) {
    case "openai":
      return "gpt-4o-mini-tts";
    case "gemini":
      return "gemini-2.5-flash-preview-tts";
    case "groq":
      return "canopylabs/orpheus-v1-english";
    case "kokoro":
      return KOKORO_MODEL_ID;
    case "system":
    default:
      return "";
  }
}

export function getVoicesForProvider(
  provider: TtsProviderId,
  systemVoices: readonly TtsVoiceInfo[] = [],
): TtsVoiceInfo[] {
  switch (provider) {
    case "kokoro":
      return [...KOKORO_TTS_VOICES];
    case "openai":
      return [...OPENAI_TTS_VOICES];
    case "gemini":
      return [...GEMINI_TTS_VOICES];
    case "groq":
      return [...GROQ_TTS_VOICES];
    case "system":
    default:
      return [...systemVoices];
  }
}

export function resolveVoiceWithFallback(
  provider: TtsProviderId,
  requestedVoice: string,
  availableVoices: readonly TtsVoiceInfo[],
): { voiceId: string; usedFallback: boolean; fallbackReason?: string } {
  const trimmed = requestedVoice.trim();
  const defaultVoice = getDefaultVoiceForProvider(provider);

  if (!trimmed) {
    if (provider === "system" && availableVoices.length > 0) {
      const englishVoice =
        availableVoices.find((v) => /^en[-_]?us$/i.test(v.language)) ??
        availableVoices.find((v) => /^en\b/i.test(v.language)) ??
        availableVoices[0];
      return { voiceId: englishVoice?.id ?? "", usedFallback: false };
    }
    return { voiceId: defaultVoice, usedFallback: false };
  }

  if (availableVoices.length === 0) {
    return {
      voiceId: provider === "system" ? "" : defaultVoice,
      usedFallback: provider === "system" ? trimmed.length > 0 : trimmed !== defaultVoice,
      fallbackReason: `No voice catalog is currently available for ${provider}; using default output.`,
    };
  }

  const exact = availableVoices.find((v) => v.id === trimmed);
  if (exact) {
    return { voiceId: exact.id, usedFallback: false };
  }

  const caseInsensitive = availableVoices.find(
    (v) => v.id.toLowerCase() === trimmed.toLowerCase(),
  );
  if (caseInsensitive) {
    return { voiceId: caseInsensitive.id, usedFallback: false };
  }

  const preferredFallback =
    availableVoices.find((v) => v.id === defaultVoice) ??
    availableVoices.find((v) => /^en\b/i.test(v.language)) ??
    availableVoices[0];
  const fallbackId = preferredFallback?.id ?? "";
  return {
    voiceId: fallbackId,
    usedFallback: true,
    fallbackReason: `Selected voice "${trimmed}" is unavailable; using ${preferredFallback?.name || fallbackId || "default"} instead.`,
  };
}

export interface TtsStatus {
  provider: TtsProviderId;
  systemBackendAvailable: boolean;
  systemBackendLabel: string;
  systemQualityHint: "robotic" | "standard";
  systemVoices: TtsVoiceInfo[];
  kokoroStatus: KokoroStatus;
  cloudKeyConfigured: boolean;
  cloudKeysConfigured: Record<CloudTtsProviderId, boolean>;
  externalConsentAllowed: boolean;
  availableVoices: TtsVoiceInfo[];
  resolvedVoiceId: string;
  voiceFallbackNotice?: string;
  ready: boolean;
  detail: string;
}

export type TtsPlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface TtsPlaybackSnapshot {
  activeId: string | null;
  status: TtsPlaybackStatus;
  chunkIndex: number;
  totalChunks: number;
  error: string | null;
  errorAction?: "open-tts-settings" | "open-ai-settings";
  fallbackNotice?: string | null;
  isPreview?: boolean;
}

export interface TtsSpeakChunkRequest {
  requestId: string;
  text: string;
  rate: number;
  pitch?: number;
  volume?: number;
  voice?: string;
}

export interface TtsSpeakChunkResult {
  ok: boolean;
  cancelled?: boolean;
  usedFallback?: boolean;
  fallbackVoiceId?: string;
  error?: string;
}

export interface TtsLocalNeuralSynthesizeRequest {
  requestId: string;
  text: string;
  voice: string;
  rate: number;
}

export interface TtsCloudSynthesizeRequest {
  requestId: string;
  provider?: CloudTtsProviderId;
  text: string;
  model: string;
  voice: string;
  rate: number;
  userConfirmedExternalSend?: boolean;
}

export interface TtsCloudSynthesizeResult {
  ok: boolean;
  audio?: Uint8Array;
  mimeType?: string;
  cancelled?: boolean;
  usedFallback?: boolean;
  fallbackVoiceId?: string;
  error?: string;
  errorCode?: "missing-key" | "consent-required" | "auth" | "rate-limit" | "network" | "unknown";
}

/**
 * Encodes 16-bit mono PCM bytes into a standard RIFF WAV container.
 * Used cleanly for Gemini TTS (`audio/L16;rate=24000` PCM) and test fixtures.
 */
export function wrapPcm16MonoAsWav(pcmBytes: Uint8Array, sampleRate = 24_000): Uint8Array {
  const safeRate = Math.max(8_000, Math.min(96_000, Math.round(sampleRate)));
  const dataLen = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const out = new Uint8Array(44 + dataLen);
  const view = new DataView(out.buffer);

  const writeAscii = (offset: number, str: string): void => {
    for (let i = 0; i < str.length; i++) {
      out[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // IEEE PCM = 1
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataLen, true);

  if (dataLen > 0) {
    out.set(pcmBytes.subarray(0, dataLen), 44);
  }
  return out;
}

/** Converts normalized [-1, 1] Float32 mono samples into a standard 16-bit PCM WAV buffer. */
export function encodeFloat32MonoAsWav(samples: Float32Array, sampleRate = 24_000): Uint8Array {
  const pcm = new Uint8Array(samples.length * 2);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return wrapPcm16MonoAsWav(pcm, sampleRate);
}

/**
 * Converts Markdown-formatted AI responses into natural spoken prose while preserving
 * sentence endings and paragraph pauses, replacing raw symbols, URLs, HTML tags, and code blocks cleanly.
 */
export function prepareTextForSpeech(rawMarkdown: string): string {
  if (!rawMarkdown) return "";

  let text = rawMarkdown.replace(/\r\n/g, "\n");

  // Replace fenced code blocks with a brief spoken cue (unless tiny single-line expression).
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_match, body: string) => {
    const trimmed = body.trim();
    if (!trimmed) return "";
    const lineCount = trimmed.split("\n").length;
    if (lineCount <= 1 && trimmed.length <= 50 && !/[{}();<>]/.test(trimmed)) {
      return ` ${trimmed}. `;
    }
    return "\nCode example omitted from speech.\n";
  });

  // Unwrap markdown links [label](url) -> label (if label itself is a URL, say "link")
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string) => {
    const clean = label.trim();
    return /^https?:\/\//i.test(clean) ? "" : clean;
  });
  // Remove images ![alt](url)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  // Remove bare HTTP/HTTPS URLs so TTS does not read out long URL characters
  text = text.replace(/\bhttps?:\/\/[^\s)>\]]+/gi, "");

  // Strip HTML tags & common HTML entities cleanly
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, " and ")
    .replace(/&lt;/gi, " less than ")
    .replace(/&gt;/gi, " greater than ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");

  // Strip inline code backticks
  text = text.replace(/`([^`]+)`/g, "$1");
  // Strip bold / italic / strikethrough markers while keeping words
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");
  text = text.replace(/~~(.*?)~~/g, "$1");

  // Remove decorative pictographic emoji / symbols (common in markdown headings)
  try {
    text = text.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "");
  } catch {
    // Fallback if older JS engine lacks property escapes.
  }

  // Normalize headings to natural paused lines
  text = text.replace(/^\s{0,3}#{1,6}\s+(.+)$/gm, (_m, heading: string) => {
    const clean = heading.trim();
    return /[.!?:]$/.test(clean) ? `\n${clean}\n` : `\n${clean}.\n`;
  });

  // Normalize blockquotes and horizontal rules
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*([-*_]){3,}\s*$/gm, "\n");

  // Convert list bullets into clean sentence lines so TTS pauses naturally between bullets
  text = text.replace(/^\s*[-*•]\s+(.+)$/gm, (_m, item: string) => {
    const clean = item.trim();
    return /[.!?:,;]$/.test(clean) ? clean : `${clean}.`;
  });
  text = text.replace(/^\s*(\d+)[.)]\s+(.+)$/gm, (_m, num: string, item: string) => {
    const clean = item.trim();
    const ended = /[.!?:,;]$/.test(clean) ? clean : `${clean}.`;
    return `${num}. ${ended}`;
  });

  // Strip pipe table separators and normalize pipes to soft pauses
  text = text.replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, "");
  text = text.replace(/\|/g, ", ");
  // Clean up orphaned parentheses/brackets left by stripped URLs
  text = text.replace(/\(\s*\)|\[\s*\]/g, "");
  // Convert em-dashes surrounded by spaces into natural comma pauses if needed
  text = text.replace(/\s+—\s+/g, ", ");

  // Collapse multiple blank lines to double newline (paragraph boundary)
  text = text
    .split(/\n{2,}/)
    .map((para) =>
      para
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean)
    .join("\n\n");

  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;!?])/g, "$1")
    .trim();
}

/**
 * Splits prepared speech text into natural paragraph/sentence chunks without truncating
 * any part of long answers.
 */
export function splitSpeechChunks(preparedText: string, maxChars = 260): string[] {
  const clean = preparedText.trim();
  if (!clean) return [];
  const limit = Math.max(80, Math.min(4000, maxChars));

  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const para of paragraphs) {
    if (para.length <= limit) {
      chunks.push(para);
      continue;
    }

    // Split on sentence boundaries while keeping terminal punctuation.
    const sentences = para.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [para];
    let current = "";

    const flushCurrent = (): void => {
      const trimmed = current.trim();
      if (trimmed) chunks.push(trimmed);
      current = "";
    };

    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;

      if (sentence.length > limit) {
        flushCurrent();
        // Split extra-long sentences at clause punctuation or word boundaries without dropping words.
        let remaining = sentence;
        while (remaining.length > limit) {
          const slice = remaining.slice(0, limit);
          let breakAt = Math.max(
            slice.lastIndexOf(", "),
            slice.lastIndexOf("; "),
            slice.lastIndexOf(": "),
            slice.lastIndexOf(" — "),
          );
          if (breakAt < Math.floor(limit * 0.4)) {
            breakAt = slice.lastIndexOf(" ");
          }
          if (breakAt <= 0) {
            breakAt = limit;
          } else {
            breakAt += 1;
          }
          const part = remaining.slice(0, breakAt).trim();
          if (part) chunks.push(part);
          remaining = remaining.slice(breakAt).trim();
        }
        if (remaining) current = remaining;
        continue;
      }

      if (!current) {
        current = sentence;
      } else if (current.length + 1 + sentence.length <= limit) {
        current = `${current} ${sentence}`;
      } else {
        flushCurrent();
        current = sentence;
      }
    }

    flushCurrent();
  }

  return chunks;
}
