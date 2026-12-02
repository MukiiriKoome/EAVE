/** Shared types used across the main, preload, and renderer processes. */

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export type Speaker = "you" | "them";

export type SttProviderId =
  | "local-whisper" // in-renderer, transformers.js (Whisper) — private, no key
  | "openai" // OpenAI audio/transcriptions (whisper-1 / gpt-4o-transcribe)
  | "groq"; // Groq whisper-large-v3-turbo — fast + cheap cloud

export type ApiKeyProvider = "anthropic" | "openai" | "gemini" | "groq" | "openai-compatible";

export interface ApiKeyStatus {
  configured: boolean;
  /** Masked hint such as "••••ab12", never the raw key. */
  hint: string;
}

export type LlmProviderId =
  | "anthropic" // Claude (default)
  | "openai" // GPT
  | "gemini" // Google Gemini (@google/genai)
  | "ollama" // 100% local
  | "openai-compatible"; // any OpenAI-compatible endpoint (LiteLLM, OpenRouter, LM Studio...)

export type PersonaId =
  | "interview"
  | "meeting"
  | "sales"
  | "lecture"
  | "coding"
  | "custom";

export type AnswerStyle = "concise" | "detailed";

export type ThemeMode = "dark" | "light" | "system";

export interface AppearanceSettings {
  theme: ThemeMode;
}

export interface SttSettings {
  provider: SttProviderId;
  /** Model id, meaning depends on provider (e.g. "onnx-community/whisper-base"). */
  model: string;
  /** BCP-47-ish language hint, or "auto". */
  language: string;
}

export interface LlmSettings {
  provider: LlmProviderId;
  model: string;
}

export interface ContextSettings {
  role: string;
  resume: string;
  jobDescription: string;
  extraContext: string;
  persona: PersonaId;
  /** Only used when persona === "custom". */
  customSystemPrompt: string;
}

export interface BehaviorSettings {
  /** Auto-generate an answer whenever the other party finishes speaking. */
  autoAnswer: boolean;
  /** Only auto-answer when the utterance looks like a question/prompt. */
  autoAnswerQuestionsOnly: boolean;
  answerStyle: AnswerStyle;
}

export type CaptureProtectionLevel = "supported" | "partial" | "unsupported";

export interface OverlaySettings {
  opacity: number; // 0.3 – 1
  fontSize: number; // px
  clickThrough: boolean;
  /** Exclude the overlay from screen capture / screen share (best effort). */
  contentProtection: boolean;
  /** Also apply OS capture exclusion to the main Eave control window where supported. */
  protectMainWindow: boolean;
  /** Automatically hide the main Eave window when live listening starts (opt-in). */
  autoHideMainOnListen: boolean;
  /** Keep the overlay non-focusable so showing/interacting never steals focus from the call. */
  neverStealFocus: boolean;
  /** Hide app from Dock / app switcher where supported (macOS). */
  hideFromDock: boolean;
  /** Last persisted overlay window bounds (clamped to active displays on restore). */
  bounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface PlatformInfo {
  platform: "win32" | "darwin" | "linux" | string;
  sessionType: string;
  desktopEnv: string;
  captureProtection: CaptureProtectionLevel;
  captureSummary: string;
  captureDetail: string;
  /** True ONLY when captureProtection === "supported" (Windows 10 2004+ / Windows 11). */
  nativeContentProtection: boolean;
}

export interface CaptureSettings {
  micEnabled: boolean;
  systemEnabled: boolean;
  /** Preferred microphone MediaDeviceInfo.deviceId, or "" for system default. */
  micDeviceId: string;
  /** RMS energy threshold (0–1) above which audio counts as speech. */
  vadThreshold: number;
  /** Silence gap (ms) that ends an utterance and flushes it to the STT engine. */
  silenceMs: number;
}

export interface Settings {
  stt: SttSettings;
  llm: LlmSettings;
  /** Keyed by a provider/service id, e.g. { anthropic, openai, groq, "openai-compatible" }. Main process only. */
  apiKeys: Record<string, string>;
  endpoints: {
    ollamaBaseUrl: string;
    openaiCompatibleBaseUrl: string;
  };
  context: ContextSettings;
  behavior: BehaviorSettings;
  overlay: OverlaySettings;
  capture: CaptureSettings;
  appearance: AppearanceSettings;
  onboarding?: {
    completed: boolean;
    skipped: boolean;
  };
}

/** Safe subset of Settings exposed to renderer windows (raw API keys never leave main). */
export interface RendererSettings extends Omit<Settings, "apiKeys"> {
  apiKeyStatus: Record<ApiKeyProvider, ApiKeyStatus>;
}

export type SettingsPatch = DeepPartial<Omit<Settings, "apiKeys">>;

export interface TestConnectionResult {
  ok: boolean;
  message: string;
}

export const LLM_DEFAULT_MODELS: Record<LlmProviderId, string> = {
  anthropic: "claude-sonnet-4-5-20250929",
  openai: "gpt-4o-mini",
  gemini: "gemini-2.5-flash",
  ollama: "llama3.1",
  "openai-compatible": "",
};

export const LLM_MODEL_SUGGESTIONS: Record<LlmProviderId, string[]> = {
  anthropic: ["claude-sonnet-4-5-20250929", "claude-haiku-4-5-20251001", "claude-opus-4-5-20251101"],
  openai: ["gpt-4o-mini", "gpt-4o", "o4-mini"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"],
  ollama: ["llama3.1", "qwen2.5", "mistral-nemo"],
  "openai-compatible": [],
};

export const STT_DEFAULT_MODELS: Record<SttProviderId, string> = {
  "local-whisper": "Xenova/whisper-base",
  groq: "whisper-large-v3-turbo",
  openai: "whisper-1",
};

export const STT_MODEL_SUGGESTIONS: Record<SttProviderId, string[]> = {
  "local-whisper": [
    "Xenova/whisper-tiny.en",
    "Xenova/whisper-base",
    "Xenova/whisper-small",
    "onnx-community/whisper-base",
  ],
  groq: ["whisper-large-v3-turbo", "whisper-large-v3"],
  openai: ["whisper-1", "gpt-4o-transcribe"],
};

export interface TranscriptEntry {
  id: string;
  speaker: Speaker;
  text: string;
  ts: number;
  /** false while an utterance is still being refined (partial). */
  final: boolean;
}

/** One turn in the conversation history sent to the LLM. */
export interface ConversationTurn {
  speaker: Speaker;
  text: string;
}

export interface LlmRequest {
  requestId: string;
  /** Recent conversation, oldest first. */
  history: ConversationTurn[];
  /** The specific utterance to answer (usually the latest "them" turn). */
  focus: string;
  /** Optional one-off brevity override triggered by the "Shorter" answer action. */
  shorter?: boolean;
}

export interface LlmStreamToken {
  requestId: string;
  delta: string;
}

export interface LlmStreamEnd {
  requestId: string;
  error?: string;
}

export interface SttTranscribeRequest {
  provider: SttProviderId;
  model: string;
  language: string;
  /** 16-bit PCM WAV bytes. */
  wav: ArrayBuffer;
}

export interface SttTranscribeResult {
  text: string;
  error?: string;
}
