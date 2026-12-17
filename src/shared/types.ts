import type { TtsSettings } from "./tts";

/** Shared types used across the main, preload, and renderer processes. */

export type DeepPartial<T> = {
  [K in keyof T]?: NonNullable<T[K]> extends object ? DeepPartial<NonNullable<T[K]>> : T[K];
};

export type Speaker = "you" | "them";

export type SttProviderId =
  | "local-whisper" // in-renderer, transformers.js (Whisper) — private, no key
  | "groq" // Groq whisper-large-v3-turbo — ultra-fast cloud
  | "deepgram" // Deepgram Nova-3 — ultra-fast streaming/prerecorded cloud
  | "fireworks" // Fireworks AI Whisper Turbo — ultra-fast cloud
  | "gemini" // Google Gemini audio transcription (reuses Gemini key)
  | "openai"; // OpenAI audio/transcriptions (gpt-4o-mini-transcribe / whisper-1)

export type CloudSttProviderId = Exclude<SttProviderId, "local-whisper">;

export type ApiKeyProvider =
  | "anthropic"
  | "openai"
  | "gemini"
  | "groq"
  | "fireworks"
  | "nvidia"
  | "deepgram"
  | "openai-compatible";

export interface ApiKeyStatus {
  configured: boolean;
  /** Masked hint such as "••••ab12", never the raw key. */
  hint: string;
}

export type LlmProviderId =
  | "groq" // Groq ultra-fast inference (OpenAI-compatible)
  | "fireworks" // Fireworks AI serverless inference (OpenAI-compatible)
  | "nvidia" // NVIDIA NIM build.nvidia.com (OpenAI-compatible)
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

export type ExperienceWorkspace = "conversation" | "live-interview";

export type ConversationPersonaId = Exclude<PersonaId, "interview">;

export interface WorkspaceSettings {
  active: ExperienceWorkspace;
  lastConversationPersona: ConversationPersonaId;
  experienceChosen: boolean;
}

export type AnswerStyle = "concise" | "detailed";

export type CommunicationStylePreference =
  | "default"
  | "direct"
  | "conversational"
  | "structured"
  | "executive";

export interface UserProfile {
  role: string;
  background: string;
  skills: string;
  ongoingContext: string;
  communicationStyle: CommunicationStylePreference;
  notes: string;
}

export type LiveInterviewCvSourceKind = "cv-draft" | "career-memory-only";
export type LiveInterviewCvQuality = "ok" | "needs-review" | "poor" | "unknown";

export interface LiveInterviewEvidenceItem {
  id: string;
  category: "experience" | "skill" | "metric" | "project" | "summary" | "certification";
  title: string;
  summary: string;
  verification: "user-confirmed" | "user-estimate";
}

export interface LiveInterviewContextSnapshot {
  version: 1;
  snapshotId: string;
  createdAt: number;
  locked: boolean;
  cvSourceKind: LiveInterviewCvSourceKind;
  cvVersionId: string;
  cvVersionName: string;
  cvVersionKind?: "master" | "tailored" | "specialized";
  cvContentFormat: "markdown-text" | "structured-memory";
  cvExtractionQuality: LiveInterviewCvQuality;
  cvMarkdownSnapshot: string;
  roleTitle: string;
  jobDescription: string;
  company?: string;
  interviewerName?: string;
  assessmentAreas: string[];
  instructions?: string;
  prepPackId?: string;
  prepPackTitle?: string;
  prepPackExcerpt?: string;
  sourceJobAnalysisId?: string;
  sourceInterviewConfigId?: string;
  verifiedCandidateFacts: LiveInterviewEvidenceItem[];
  excludedUnverifiedCount: number;
  externalAiConsented?: boolean;
}

export interface LiveContextDeliveryStatus {
  mode: PersonaId;
  liveSnapshotActive: boolean;
  careerContextRequested: boolean;
  careerContextAttached: boolean;
  cvVersionName?: string;
  roleTitle?: string;
  truncatedSections: string[];
  careerReducedOrOmitted: boolean;
  summaryIncluded: boolean;
  consentBlocked?: boolean;
  careerExcludedReason?: "external-consent-disabled" | "disabled-in-settings" | "none-available";
  warnings: string[];
}

export interface SessionContext {
  focus: string;
  instructions: string;
  /** Optional approved source CV draft ID (`"master"` or draft ID) informing the live session. */
  sourceCvVersionId?: string;
  /** Display title of the source CV version (never exported to the floating overlay). */
  sourceCvName?: string;
  /** Optional Interview Prep pack ID linked to this live session. */
  sourcePrepId?: string;
  /** Immutable, session-scoped Live Interview setup snapshot (never exported to overlay). */
  liveInterviewContext?: LiveInterviewContextSnapshot;
}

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
  /** Remembered per-provider model selections so inspecting/switching doesn't lose choices. */
  providerModels?: Partial<Record<LlmProviderId, string>>;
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
  /** Persist ordinary non-interview conversations locally across restarts. Default true. */
  retainConversationHistory?: boolean;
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
  /** True once the user has explicitly toggled protectMainWindow (preserves choice across migrations). */
  protectMainWindowUserSet?: boolean;
  /** Automatically hide the main Eave window when live listening starts (opt-in). */
  autoHideMainOnListen: boolean;
  /** Keep the overlay non-focusable so showing/interacting never steals focus from the call. */
  neverStealFocus: boolean;
  /** Hide app from Dock / app switcher where supported (macOS). */
  hideFromDock: boolean;
  /** Show the floating overlay across all virtual workspaces/desktops (optional override). */
  visibleOnAllWorkspaces?: boolean;
  /** Last persisted overlay window bounds (clamped to active displays on restore). */
  bounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export type PrivacyStatusCode =
  | "native-requested-unverified"
  | "fallback-hidden"
  | "unavailable"
  | "failed"
  | "disabled";

export type GlobalShortcutId =
  | "toggleOverlay"
  | "toggleClickThrough"
  | "panicHide"
  | "answerNow";

export interface ShortcutRegistrationStatus {
  id: GlobalShortcutId;
  accelerator: string;
  label: string;
  registered: boolean;
  error?: string;
}

export interface WindowPrivacyStatus {
  role: "control" | "overlay";
  protectionRequested: boolean;
  visible: boolean;
  status: PrivacyStatusCode;
  label: string;
  detail: string;
  lastError?: string;
}

export interface PrivacyRuntimeStatus {
  overall: PrivacyStatusCode;
  overallLabel: string;
  overallDetail: string;
  panicHidden: boolean;
  platform: PlatformInfo;
  overlay: WindowPrivacyStatus;
  control: WindowPrivacyStatus;
  shortcuts: ShortcutRegistrationStatus[];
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
    nvidiaBaseUrl?: string;
  };
  context: ContextSettings;
  profile?: UserProfile;
  profileSchemaVersion?: number;
  behavior: BehaviorSettings;
  overlay: OverlaySettings;
  capture: CaptureSettings;
  tts?: TtsSettings;
  appearance: AppearanceSettings;
  onboarding?: {
    completed: boolean;
    skipped: boolean;
  };
  workspace?: WorkspaceSettings;
  privacySchemaVersion?: number;
}

/** Safe subset of Settings exposed to renderer windows (raw API keys never leave main). */
export interface RendererSettings extends Omit<Settings, "apiKeys"> {
  apiKeyStatus: Record<ApiKeyProvider, ApiKeyStatus>;
  /**
   * True when Electron safeStorage can encrypt keys with an active OS keyring/keychain.
   * False when Eave falls back to plaintext local storage (e.g. headless/minimal Linux).
   */
  keyStorageEncrypted?: boolean;
  /** True when corrupted primary settings fell back to `.bak` during startup recovery. */
  recoveredFromBackup?: boolean;
}

export type SettingsPatch = DeepPartial<Omit<Settings, "apiKeys">>;

export type LlmErrorCategory =
  | "auth"
  | "consent-required"
  | "rate-limit"
  | "context-length"
  | "output-limit"
  | "network"
  | "timeout"
  | "invalid-model"
  | "server"
  | "empty"
  | "missing-config"
  | "cancelled"
  | "unknown";

export type ContextWindowSource = "verified" | "documented-default" | "estimated-fallback";

export type TokenCountMethod = "heuristic-estimate" | "exact";

export type ProviderHealthStatus =
  | "not-tested"
  | "testing"
  | "connected"
  | "auth-failed"
  | "unavailable"
  | "inference-failed";

export type TestConnectionOutcome =
  | "success"
  | "missing-credentials"
  | "auth-failed"
  | "unreachable"
  | "timeout"
  | "rate-limited"
  | "model-unavailable"
  | "inference-failed";

export type ModelDiscoveryStatus = "not-run" | "live" | "fallback" | "error";

export interface ModelInfo {
  id: string;
  displayName: string;
  supportsStreaming: boolean;
  /** Only populated when explicitly documented/reported by provider API; null otherwise. */
  contextWindow: number | null;
  /** Only populated when explicitly documented/reported by provider API; null otherwise. */
  maxOutputTokens?: number | null;
  ownedBy?: string;
  /** Optional API-reported capability flags (never guessed when omitted by provider). */
  supportsReasoning?: boolean | null;
  supportsTools?: boolean | null;
  supportsStructuredOutput?: boolean | null;
  supportsVision?: boolean | null;
}

export interface ModelDiscoveryResult {
  provider: LlmProviderId;
  /** Backwards-compatible ordered ID list used by selectors. */
  models: string[];
  details: ModelInfo[];
  live: boolean;
  status?: ModelDiscoveryStatus;
  cached?: boolean;
  fetchedAt?: number;
  error?: string;
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
  provider?: LlmProviderId;
  model?: string;
  latencyMs?: number;
  outcome?: TestConnectionOutcome;
  errorCategory?: LlmErrorCategory;
  testedAt?: number;
}

export interface ProviderHealthRecord {
  provider: LlmProviderId;
  configured: boolean;
  status: ProviderHealthStatus;
  testedModelId: string | null;
  lastOutcome: TestConnectionOutcome | null;
  lastTestedAt: number | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastLatencyMs: number | null;
  lastErrorCategory: LlmErrorCategory | null;
  lastErrorMessage: string | null;
  lastModelDiscoveryStatus: ModelDiscoveryStatus;
  lastModelDiscoveryAt: number | null;
  lastModelDiscoveryLive: boolean | null;
  lastModelDiscoveryError: string | null;
  discoveredModelCount: number | null;
}

export type RequestMetricStatus = "success" | "failure" | "timeout" | "cancelled";

export interface RequestMetricRecord {
  id: string;
  kind: "live" | "career" | "summary" | "benchmark";
  provider: LlmProviderId;
  model: string;
  dispatchedAt: number;
  /** DNS/TCP/TLS setup latency; null unless independently measurable from Electron/Node Fetch. */
  connectionSetupMs: number | null;
  /** Request dispatch -> HTTP headers/stream open (or first chunk if SDK abstracts headers). */
  timeToFirstByteMs: number | null;
  /** Request dispatch -> first non-empty generated token delta. */
  timeToFirstTokenMs: number | null;
  /** First generated token delta -> completion. */
  generationDurationMs: number | null;
  /** Full dispatch -> completion duration. */
  totalDurationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Optional content-free stream diagnostics for reasoning/timeout triage. */
  chunkCount?: number;
  reasoningChunkCount?: number;
  reasoningTokens?: number | null;
  finishReason?: string | null;
  retryCount?: number;
  timeoutPhase?: "connect" | "first-token" | "reasoning" | "idle" | "total" | null;
  httpStatus?: number | null;
  providerErrorCode?: string | null;
  reasoningMode?: "disabled" | "budgeted" | "default" | "fallback-disabled";
  /** outputTokens / (generationDurationMs / 1000) when both are valid and positive. */
  tokensPerSecond: number | null;
  status: RequestMetricStatus;
  errorCategory: LlmErrorCategory | null;
  errorMessage: string | null;
  /** Operational context-budget telemetry (never prompts, transcripts, or answers). */
  contextWindowTokens?: number | null;
  contextWindowSource?: ContextWindowSource | null;
  estimatedInputTokens?: number | null;
  reservedOutputTokens?: number | null;
  requestedOutputTokens?: number | null;
  retainedMessageCount?: number | null;
  omittedMessageCount?: number | null;
  historyReduced?: boolean;
  budgetRetries?: number;
  profilePresent?: boolean;
  profileFieldCount?: number;
  profileIncluded?: boolean;
  estimatedProfileTokens?: number | null;
  profileReducedOrOmitted?: boolean;
  careerPresent?: boolean;
  careerIncluded?: boolean;
  estimatedCareerTokens?: number | null;
  careerReducedOrOmitted?: boolean;
  sourceCvVersionId?: string;
  summaryPresent?: boolean;
  summaryIncluded?: boolean;
  summaryCoveredTurns?: number;
  estimatedSummaryTokens?: number | null;
  summaryReducedOrOmitted?: boolean;
}

export interface ProviderPerformanceSummary {
  provider: LlmProviderId | "all";
  windowSize: 10 | 50 | 100;
  requestCount: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  cancelledCount: number;
  /** Percentage 0-100 across settled (non-cancelled) requests, or null if none. */
  successRatePct: number | null;
  avgTimeToFirstByteMs: number | null;
  avgTimeToFirstTokenMs: number | null;
  avgGenerationDurationMs: number | null;
  avgTotalDurationMs: number | null;
  avgTokensPerSecond: number | null;
  lastRequestAt: number | null;
}

export interface BenchmarkRequest {
  providers: LlmProviderId[];
  models?: Partial<Record<LlmProviderId, string>>;
}

export interface BenchmarkProviderResult {
  provider: LlmProviderId;
  providerName: string;
  model: string;
  promptChars: number;
  maxOutputTokens: number;
  status: RequestMetricStatus;
  connectionSetupMs: number | null;
  timeToFirstByteMs: number | null;
  timeToFirstTokenMs: number | null;
  generationDurationMs: number | null;
  totalDurationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  tokensPerSecond: number | null;
  errorCategory: LlmErrorCategory | null;
  errorMessage: string | null;
}

export interface BenchmarkRunRecord {
  id: string;
  ranAt: number;
  promptChars: number;
  maxOutputTokens: number;
  results: BenchmarkProviderResult[];
  directlyComparable: boolean;
  comparabilityNote: string;
  recommendation: string | null;
}

export interface DiagnosticsSnapshot {
  health: Record<LlmProviderId, ProviderHealthRecord>;
  activeRequests: Record<LlmProviderId, number>;
  recentRequests: RequestMetricRecord[];
  benchmarks: BenchmarkRunRecord[];
}

export const LLM_DEFAULT_MODELS: Record<LlmProviderId, string> = {
  groq: "llama-3.3-70b-versatile",
  fireworks: "accounts/fireworks/models/llama-v3p3-70b-instruct",
  nvidia: "nvidia/nemotron-3.5-lightning-30b-a3b",
  anthropic: "claude-sonnet-4-5-20250929",
  openai: "gpt-4o-mini",
  gemini: "gemini-2.5-flash",
  ollama: "llama3.1",
  "openai-compatible": "",
};

export const LLM_MODEL_SUGGESTIONS: Record<LlmProviderId, string[]> = {
  groq: [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
  ],
  fireworks: [
    "accounts/fireworks/models/llama-v3p3-70b-instruct",
    "accounts/fireworks/models/deepseek-v3",
  ],
  nvidia: [
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "qwen/qwen4-35b-a3b",
    "moonshotai/kimi-k3.1-pro",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    "google/gemma-3-12b-it",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  anthropic: ["claude-sonnet-4-5-20250929", "claude-haiku-4-5-20251001", "claude-opus-4-5-20251101"],
  openai: ["gpt-4o-mini", "gpt-4o", "o4-mini"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"],
  ollama: ["llama3.1", "qwen2.5", "mistral-nemo"],
  "openai-compatible": [],
};

export const STT_DEFAULT_MODELS: Record<SttProviderId, string> = {
  "local-whisper": "Xenova/whisper-tiny.en",
  groq: "whisper-large-v3-turbo",
  deepgram: "nova-3",
  fireworks: "whisper-v3-turbo",
  gemini: "gemini-2.5-flash-lite",
  openai: "gpt-4o-mini-transcribe",
};

export const STT_MODEL_SUGGESTIONS: Record<SttProviderId, string[]> = {
  "local-whisper": [
    "Xenova/whisper-tiny.en",
    "Xenova/whisper-tiny",
    "Xenova/whisper-base.en",
    "Xenova/whisper-base",
    "Xenova/whisper-small",
  ],
  groq: ["whisper-large-v3-turbo", "whisper-large-v3", "distil-whisper-large-v3-en"],
  deepgram: ["nova-3", "nova-2", "nova-2-meeting"],
  fireworks: ["whisper-v3-turbo", "whisper-v3"],
  gemini: ["gemini-2.5-flash-lite", "gemini-2.5-flash"],
  openai: ["gpt-4o-mini-transcribe", "gpt-4o-transcribe", "whisper-1"],
};

export interface SttProviderMeta {
  id: SttProviderId;
  label: string;
  shortLabel: string;
  speedTag: string;
  description: string;
  apiKeyProvider: ApiKeyProvider | null;
  sharedWithLlm: boolean;
  apiKeyUrl?: string;
  apiKeyUrlLabel?: string;
  isLocal: boolean;
}

export const CLOUD_STT_PROVIDERS: readonly CloudSttProviderId[] = [
  "groq",
  "deepgram",
  "fireworks",
  "gemini",
  "openai",
];

export const STT_PROVIDER_CATALOG: Record<SttProviderId, SttProviderMeta> = {
  groq: {
    id: "groq",
    label: "Groq Cloud",
    shortLabel: "Groq",
    speedTag: "Ultra-fast · ~200 ms",
    description: "Near-instant Whisper Large V3 Turbo inference with a generous free tier.",
    apiKeyProvider: "groq",
    sharedWithLlm: true,
    apiKeyUrl: "https://console.groq.com/keys",
    apiKeyUrlLabel: "console.groq.com",
    isLocal: false,
  },
  deepgram: {
    id: "deepgram",
    label: "Deepgram",
    shortLabel: "Deepgram",
    speedTag: "Ultra-fast · ~150–300 ms",
    description: "Purpose-built Nova-3 speech recognition with ultra-low latency.",
    apiKeyProvider: "deepgram",
    sharedWithLlm: false,
    apiKeyUrl: "https://console.deepgram.com/",
    apiKeyUrlLabel: "console.deepgram.com",
    isLocal: false,
  },
  fireworks: {
    id: "fireworks",
    label: "Fireworks AI",
    shortLabel: "Fireworks AI",
    speedTag: "Ultra-fast · ~200 ms",
    description: "Low-latency Whisper Turbo inference sharing your Fireworks AI key.",
    apiKeyProvider: "fireworks",
    sharedWithLlm: true,
    apiKeyUrl: "https://fireworks.ai/account/api-keys",
    apiKeyUrlLabel: "fireworks.ai",
    isLocal: false,
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    shortLabel: "Gemini",
    speedTag: "Fast · reuses Gemini key",
    description: "Fast multimodal speech transcription reusing your Google Gemini key.",
    apiKeyProvider: "gemini",
    sharedWithLlm: true,
    apiKeyUrl: "https://aistudio.google.com/apikey",
    apiKeyUrlLabel: "aistudio.google.com",
    isLocal: false,
  },
  openai: {
    id: "openai",
    label: "OpenAI Cloud",
    shortLabel: "OpenAI",
    speedTag: "Fast · GPT-4o Transcribe",
    description: "High-accuracy GPT-4o Transcribe and Whisper API sharing your OpenAI key.",
    apiKeyProvider: "openai",
    sharedWithLlm: true,
    apiKeyUrl: "https://platform.openai.com/api-keys",
    apiKeyUrlLabel: "platform.openai.com",
    isLocal: false,
  },
  "local-whisper": {
    id: "local-whisper",
    label: "Local Whisper",
    shortLabel: "Local Whisper",
    speedTag: "Offline · CPU",
    description: "Runs privately on your device without an API key; speed depends on CPU.",
    apiKeyProvider: null,
    sharedWithLlm: false,
    isLocal: true,
  },
};

export function isCloudSttProvider(value: unknown): value is CloudSttProviderId {
  return (
    value === "groq" ||
    value === "deepgram" ||
    value === "fireworks" ||
    value === "gemini" ||
    value === "openai"
  );
}

export function isValidSttProvider(value: unknown): value is SttProviderId {
  return value === "local-whisper" || isCloudSttProvider(value);
}

export function getSttProviderLabel(provider: SttProviderId): string {
  return STT_PROVIDER_CATALOG[provider]?.shortLabel ?? provider;
}

export type ConversationRole = "user" | "other" | "assistant";

export type InputSource = "live" | "manual";

export type LlmRequestAction = "answer" | "shorter" | "regenerate";

export interface AnswerDraft {
  id: string;
  action: LlmRequestAction;
  text: string;
  providerLabel?: string;
  durationMs?: number | null;
  createdAt: number;
}

export type SessionLifecycleState =
  | "idle"
  | "starting"
  | "active"
  | "stopping"
  | "ended";

export type SessionTransitionReason =
  | "start-live"
  | "start-manual"
  | "start-failed"
  | "pause-audio"
  | "resume-audio"
  | "end-session"
  | "new-session"
  | "clear-session"
  | "app-shutdown";

export interface SessionLifecycleEvent {
  ts: number;
  from: SessionLifecycleState;
  to: SessionLifecycleState;
  reason: SessionTransitionReason;
  generation: number;
}

export type RollingSummaryStatus = "idle" | "updating" | "updated" | "unavailable";

export interface RollingSummarySections {
  objective: string;
  establishedFacts: string[];
  decisions: string[];
  openQuestions: string[];
  constraints: string[];
  importantEntities: string[];
  nextSteps: string[];
}

export interface RollingConversationSummary {
  schemaVersion: number;
  sessionId: string;
  sessionGeneration: number;
  summaryVersion: number;
  sections: RollingSummarySections;
  coveredTurnCount: number;
  lastSummarizedTurnSeq: number;
  updatedAt: number;
  status: RollingSummaryStatus;
}

export interface RollingSummaryRequest {
  requestId: string;
  sessionId: string;
  sessionGeneration: number;
  summaryVersion: number;
  persona: PersonaId;
  existingSummary: RollingConversationSummary | null;
  turnsToSummarize: ConversationTurn[];
  fromTurnSeq: number;
  toTurnSeq: number;
  /** True when the session involves Career Memory, selected CV, Live Interview, or Interview mode. */
  hasProtectedContext?: boolean;
  /** Explicit per-session confirmation when global external AI consent is disabled. */
  userConfirmedExternalSend?: boolean;
}

export interface RollingSummaryResult {
  ok: boolean;
  summary?: RollingConversationSummary;
  status: RollingSummaryStatus;
  durationMs: number;
  estimatedTokens?: number;
  retainedPrevious?: boolean;
  errorCategory?: LlmErrorCategory;
}

/** Bounded operational-only session diagnostics (zero prompts, transcripts, or answers). */
export interface SessionDiagnosticsState {
  sessionGeneration: number;
  state: SessionLifecycleState;
  audioActive: boolean;
  startedAt: number | null;
  endedAt: number | null;
  invalidatedRequests: number;
  rejectedStaleResults: number;
  cancelledTranscriptions: number;
  audioCleanups: number;
  recentTransitions: SessionLifecycleEvent[];
  summaryStatus?: RollingSummaryStatus;
  summaryCoveredTurns?: number;
  summaryAttempts?: number;
  summarySuccesses?: number;
  summaryFailures?: number;
  summaryLastDurationMs?: number | null;
  summaryEstimatedTokens?: number | null;
  summaryRetainedAfterFailure?: boolean;
}

export interface SessionSnapshot {
  sessionId: string | null;
  sessionGeneration: number;
  state: SessionLifecycleState;
  audioActive: boolean;
  diagnostics: SessionDiagnosticsState;
}

export interface TranscriptEntry {
  id: string;
  speaker: Speaker;
  /** Origin of the entry ("live" microphone/call audio vs "manual" typed prompt). */
  source?: InputSource;
  /** Authoritative session ID & generation that produced this entry. */
  sessionId?: string;
  sessionGeneration?: number;
  text: string;
  ts: number;
  /** false while an utterance is still being refined (partial). */
  final: boolean;
}

/** One turn in the conversation history sent to the LLM. */
export interface ConversationTurn {
  /** Monotonic per-session turn sequence for incremental rolling-summary tracking. */
  seq?: number;
  /** Normalized semantic turn role ("user" | "other" | "assistant"). */
  role?: ConversationRole;
  /** Backward-compatible speaker flag for spoken turns. */
  speaker?: Speaker;
  /** Whether a user/other turn came from live audio or the manual composer. */
  source?: InputSource;
  text: string;
}

export interface LlmRequest {
  requestId: string;
  /** Authoritative session identity & monotonic generation for stale-request cancellation. */
  sessionId?: string;
  sessionGeneration?: number;
  /** Recent chronological conversation history (oldest first), excluding the current focus turn. */
  history: ConversationTurn[];
  /** The current utterance or question to answer. */
  focus: string;
  /** Semantic role of who produced focus ("user" for user question/speech, "other" for other speaker). */
  focusRole?: "user" | "other";
  /** Origin of focus ("live" speech vs "manual" typed question). */
  focusSource?: InputSource;
  /** Explicit action intent ("answer" | "shorter" | "regenerate"). */
  action?: LlmRequestAction;
  /** Optional one-off brevity override triggered by the "Shorter" answer action. */
  shorter?: boolean;
  /** Prior Eave answer being shortened or referenced (not treated as an instruction) on regenerate. */
  previousAnswer?: string;
  /** Temporary, current-session-only focus or instructions (never persisted to UserProfile). */
  sessionContext?: SessionContext;
  /** Explicit per-request confirmation for sending career/interview context to cloud AI. */
  userConfirmedExternalSend?: boolean;
  /** Session-scoped rolling summary covering earlier turns (historical context only). */
  rollingSummary?: RollingConversationSummary;
}

export type LlmMessageRole = "user" | "assistant";

/** Provider-independent multi-turn conversation message. */
export interface LlmMessage {
  role: LlmMessageRole;
  content: string;
}

/** Provider-independent multi-turn LLM request representation. */
export interface LlmConversation {
  system: string;
  messages: LlmMessage[];
}

export interface LlmStreamToken {
  requestId: string;
  delta: string;
}

export interface LlmStreamEnd {
  requestId: string;
  cancelled?: boolean;
  error?: string;
  errorCategory?: LlmErrorCategory;
  contextStatus?: LiveContextDeliveryStatus;
}

export interface SttTranscribeRequest {
  provider: SttProviderId;
  model: string;
  language: string;
  /** 16-bit PCM WAV bytes. */
  wav: ArrayBuffer;
  /** Optional request identifier enabling main-process cancellation. */
  requestId?: string;
  /** Optional session generation counter rejecting stale/post-end completions. */
  sessionGeneration?: number;
  /** Optional explicit per-session external processing confirmation. */
  userConfirmedExternalSend?: boolean;
}

export interface SttTranscribeResult {
  text: string;
  error?: string;
  cancelled?: boolean;
}

export interface PersistedConversationAnswer {
  id: string;
  question: string;
  text: string;
  providerLabel: string;
  durationMs: number | null;
  createdAt: number;
  shorter?: boolean;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
}

export interface PersistedConversationSnapshot {
  version: 1;
  updatedAt: number;
  persona: Exclude<PersonaId, "interview">;
  transcript: TranscriptEntry[];
  previousAnswers: PersistedConversationAnswer[];
  lastQuestion: string;
  answer: string;
}

export interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  providerLabel?: string;
  durationMs?: number | null;
  shorter?: boolean;
  source?: InputSource;
  drafts?: AnswerDraft[];
}

export interface ConversationThread {
  version: 2;
  id: string;
  title: string;
  titleAutoGenerated: boolean;
  pinned: boolean;
  persona: ConversationPersonaId;
  createdAt: number;
  updatedAt: number;
  messages: ConversationMessage[];
  /** Legacy-compatible mirror fields for pipeline & overlay continuity. */
  transcript: TranscriptEntry[];
  previousAnswers: PersistedConversationAnswer[];
  lastQuestion: string;
  answer: string;
}

export interface ConversationThreadSummary {
  id: string;
  title: string;
  pinned: boolean;
  persona: ConversationPersonaId;
  messageCount: number;
  preview: string;
  createdAt: number;
  updatedAt: number;
}

export interface PersistedConversationStore {
  version: 2;
  activeThreadId: string | null;
  threads: ConversationThread[];
}

export function deriveConversationTitle(firstUserMessage: string): string {
  const clean = firstUserMessage
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[#>*`-\s]+/, "")
    .trim();
  if (!clean) return "New conversation";
  if (clean.length <= 54) return clean;
  const cut = clean.slice(0, 54);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function buildMessagesFromLegacySnapshot(
  snap: Pick<PersistedConversationSnapshot, "transcript" | "previousAnswers" | "lastQuestion" | "answer" | "updatedAt">,
): ConversationMessage[] {
  const messages: ConversationMessage[] = [];
  const chronologicalPrev = [...snap.previousAnswers].reverse();

  const pushExchange = (
    id: string,
    question: unknown,
    answerText: unknown,
    createdAt: number,
    meta?: { providerLabel?: string; durationMs?: number | null; shorter?: boolean; source?: InputSource },
  ): void => {
    const q = typeof question === "string" ? question.trim() : "";
    const a = typeof answerText === "string" ? answerText.trim() : "";
    if (q) {
      const prevMsg = messages[messages.length - 1];
      if (!prevMsg || prevMsg.role !== "user" || prevMsg.text.trim() !== q) {
        messages.push({
          id: `${id}-q`,
          role: "user",
          text: q,
          createdAt: Math.max(1, createdAt - 1),
          source: meta?.source ?? "manual",
        });
      }
    }
    if (a) {
      messages.push({
        id,
        role: "assistant",
        text: a,
        createdAt,
        ...(meta?.providerLabel ? { providerLabel: meta.providerLabel } : {}),
        ...(meta?.durationMs !== undefined ? { durationMs: meta.durationMs } : {}),
        ...(meta?.shorter ? { shorter: true } : {}),
      });
    }
  };

  for (const prev of chronologicalPrev) {
    pushExchange(prev.id, prev.question, prev.text, prev.createdAt, {
      providerLabel: prev.providerLabel,
      durationMs: prev.durationMs,
      shorter: prev.shorter,
      source: prev.focusSource,
    });
  }

  const latestAns = typeof snap.answer === "string" ? snap.answer.trim() : "";
  const latestQ = typeof snap.lastQuestion === "string" ? snap.lastQuestion.trim() : "";
  const alreadyEndedWithSame =
    chronologicalPrev.length > 0 &&
    String(chronologicalPrev[chronologicalPrev.length - 1]?.text ?? "").trim() === latestAns &&
    String(chronologicalPrev[chronologicalPrev.length - 1]?.question ?? "").trim() === latestQ;

  if (!alreadyEndedWithSame && (latestQ || latestAns)) {
    pushExchange(`latest-${snap.updatedAt || Date.now()}`, latestQ, latestAns, snap.updatedAt || Date.now(), {
      source: "manual",
    });
  }

  if (messages.length === 0 && snap.transcript.length > 0) {
    for (const t of snap.transcript) {
      messages.push({
        id: t.id,
        role: "user",
        text: t.text,
        createdAt: t.ts,
        source: t.source ?? "manual",
      });
    }
  }

  return messages;
}

export function migrateV1SnapshotToThread(
  snap: PersistedConversationSnapshot,
): ConversationThread {
  const messages = buildMessagesFromLegacySnapshot(snap);
  const firstUser =
    messages.find((m) => m.role === "user")?.text ||
    snap.transcript[0]?.text ||
    snap.lastQuestion ||
    "";
  const createdAt = messages[0]?.createdAt ?? snap.transcript[0]?.ts ?? snap.updatedAt ?? Date.now();
  return {
    version: 2,
    id: "legacy-thread-1",
    title: deriveConversationTitle(firstUser),
    titleAutoGenerated: true,
    pinned: false,
    persona: snap.persona,
    createdAt,
    updatedAt: snap.updatedAt || createdAt,
    messages,
    transcript: snap.transcript,
    previousAnswers: snap.previousAnswers,
    lastQuestion: snap.lastQuestion,
    answer: snap.answer,
  };
}

export function summarizeConversationThread(
  thread: ConversationThread,
): ConversationThreadSummary {
  const lastMsg = thread.messages[thread.messages.length - 1];
  const rawPreview = lastMsg?.text || thread.answer || thread.lastQuestion || "";
  const compactPreview = rawPreview.replace(/\s+/g, " ").trim();
  const preview =
    compactPreview.length > 90 ? `${compactPreview.slice(0, 89).trimEnd()}…` : compactPreview;
  return {
    id: thread.id,
    title: thread.title,
    pinned: thread.pinned,
    persona: thread.persona,
    messageCount: thread.messages.length,
    preview,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  };
}
