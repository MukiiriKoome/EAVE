import type {
  DiagnosticsSnapshot,
  LlmProviderId,
  PersonaId,
  RendererSettings,
  SessionLifecycleState,
} from "@shared/types";
import { formatModelDisplayName, isLlmProviderConfigured } from "../../../shared/providers";
import type { SourceCheckState } from "../store";

export const PERSONA_LABELS: Record<PersonaId, string> = {
  interview: "Interview",
  meeting: "Meeting",
  sales: "Sales",
  coding: "Coding",
  lecture: "Lecture",
  custom: "Custom",
};

export const PERSONA_DESCRIPTIONS: Record<PersonaId, string> = {
  interview:
    "Helps formulate clear, natural answers to interview questions using your background and supplied context.",
  meeting:
    "Helps understand discussion points, formulate responses and identify important decisions.",
  sales:
    "Helps with customer conversations, objections, product explanations and professional responses.",
  coding:
    "Gives concise technical approaches, clean working code, and time/space complexity.",
  lecture:
    "Explains complex topics in plain language and highlights key takeaways to note.",
  custom: "Follows your own custom system instructions configured in Settings.",
};

export function isAiReady(settings: RendererSettings): { ready: boolean; reason: string } {
  const p = settings.llm.provider;
  const configured = isLlmProviderConfigured(p, {
    endpoints: settings.endpoints,
    apiKeyStatus: settings.apiKeyStatus,
  });

  if (p === "ollama") {
    return configured
      ? { ready: true, reason: `Ollama · ${settings.llm.model || "llama3.1"}` }
      : { ready: false, reason: "Set your Ollama URL in Settings to start generating responses." };
  }
  if (p === "openai-compatible") {
    return configured
      ? { ready: true, reason: `Custom · ${settings.llm.model || "model"}` }
      : {
          ready: false,
          reason: "Set your custom endpoint URL in Settings to start generating responses.",
        };
  }
  if (!configured) {
    return { ready: false, reason: "Connect an AI provider to start generating responses." };
  }

  const prefix =
    p === "gemini"
      ? "Gemini"
      : p === "groq"
        ? "Groq"
        : p === "fireworks"
          ? "Fireworks"
          : p === "nvidia"
            ? "NVIDIA NIM"
            : p === "anthropic"
              ? "Anthropic"
              : "OpenAI";

  return {
    ready: true,
    reason: `${prefix} · ${formatModelDisplayName(p, settings.llm.model)}`,
  };
}

/** Compact human-readable model label for the answer metadata bar and setup popover. */
export function formatProviderLabel(settings: RendererSettings): string {
  const { provider, model } = settings.llm;
  if (provider === "gemini") {
    if (!model) return "Google Gemini";
    return model
      .replace(/^gemini-/i, "Gemini ")
      .replace(/-/g, " ")
      .replace(/\b(flash|pro|lite|ultra|nano)\b/gi, (m) => m[0].toUpperCase() + m.slice(1).toLowerCase());
  }
  if (provider === "groq") {
    return model ? `Groq · ${formatModelDisplayName("groq", model)}` : "Groq";
  }
  if (provider === "fireworks") {
    return model ? `Fireworks · ${formatModelDisplayName("fireworks", model)}` : "Fireworks AI";
  }
  if (provider === "nvidia") {
    return model ? `NVIDIA NIM · ${formatModelDisplayName("nvidia", model)}` : "NVIDIA NIM";
  }
  if (provider === "anthropic") {
    return model ? `Claude · ${model}` : "Anthropic";
  }
  if (provider === "openai") {
    return model || "OpenAI";
  }
  if (provider === "ollama") {
    return `Ollama · ${model || "llama3.1"}`;
  }
  return model || "Custom endpoint";
}

export type HeaderStatusKind =
  | "generating"
  | "transcribing"
  | "listening"
  | "paused"
  | "error"
  | "checking-connection"
  | "connection-failed"
  | "ai-not-configured"
  | "audio-needs-attention"
  | "ai-connected"
  | "ai-configured";

export type SemanticTone = "success" | "neutral" | "warning" | "error" | "accent";

export interface ConnectionTestState {
  status: "idle" | "testing" | "connected" | "failed";
  provider?: LlmProviderId;
  message?: string;
  latencyMs?: number;
}

export interface DerivedDashboardReadiness {
  /** Compact header pill kind prioritizing immediate operational truth. */
  kind: HeaderStatusKind;
  label: string;
  tone: SemanticTone;
  pulse: boolean;
  /** Separate AI provider verification state (never defaults unverified keys to green). */
  aiStatus: "not-configured" | "configured" | "checking" | "connected" | "failed";
  aiLabel: string;
  aiTone: SemanticTone;
  aiDetail: string;
  /** True only when the active provider has passed an actual connection check. */
  aiVerified: boolean;
  /** Audio configuration / hardware check state respecting disabled channels. */
  audioStatus: "ready" | "configured" | "checking" | "needs-attention" | "disabled";
  audioLabel: string;
  audioTone: SemanticTone;
  audioDetail: string;
}

/**
 * Computes a single truthful operational status for the main dashboard header and
 * readiness popover. Distinguishes saved credentials from verified reachability,
 * and separates configuration from live hardware/session states.
 */
export function deriveDashboardReadiness(input: {
  settings: RendererSettings;
  diagnostics: DiagnosticsSnapshot | null;
  connectionTest: ConnectionTestState;
  micCheck: SourceCheckState;
  systemCheck: SourceCheckState;
  listening: boolean;
  transcribing: boolean;
  answering: boolean;
  sessionState: SessionLifecycleState;
  error: string | null;
}): DerivedDashboardReadiness {
  const {
    settings,
    diagnostics,
    connectionTest,
    micCheck,
    systemCheck,
    listening,
    transcribing,
    answering,
    sessionState,
    error,
  } = input;

  const provider = settings.llm.provider;
  const aiConfig = isAiReady(settings);
  const health = diagnostics?.health[provider];
  const matchesActiveTest = !connectionTest.provider || connectionTest.provider === provider;

  let aiStatus: DerivedDashboardReadiness["aiStatus"];
  let aiLabel: string;
  let aiTone: SemanticTone;
  let aiDetail: string;

  if (!aiConfig.ready) {
    aiStatus = "not-configured";
    aiLabel = "AI not configured";
    aiTone = "warning";
    aiDetail = aiConfig.reason;
  } else if (matchesActiveTest && connectionTest.status === "testing") {
    aiStatus = "checking";
    aiLabel = "Checking connection";
    aiTone = "accent";
    aiDetail = `Testing ${formatProviderLabel(settings)}…`;
  } else if (matchesActiveTest && connectionTest.status === "failed") {
    aiStatus = "failed";
    aiLabel = "Connection failed";
    aiTone = "error";
    aiDetail = connectionTest.message || "Provider connection check failed.";
  } else if (matchesActiveTest && connectionTest.status === "connected") {
    aiStatus = "connected";
    aiLabel = "AI connected";
    aiTone = "success";
    aiDetail =
      connectionTest.latencyMs !== undefined
        ? `${formatProviderLabel(settings)} · ${Math.round(connectionTest.latencyMs)} ms`
        : connectionTest.message || `${formatProviderLabel(settings)} verified`;
  } else if (health?.status === "testing") {
    aiStatus = "checking";
    aiLabel = "Checking connection";
    aiTone = "accent";
    aiDetail = `Testing ${formatProviderLabel(settings)}…`;
  } else if (
    health?.status === "auth-failed" ||
    health?.status === "inference-failed" ||
    health?.status === "unavailable"
  ) {
    aiStatus = "failed";
    aiLabel = "Connection failed";
    aiTone = "error";
    aiDetail = health.lastErrorMessage || "Last connection attempt failed.";
  } else if (health?.status === "connected") {
    aiStatus = "connected";
    aiLabel = "AI connected";
    aiTone = "success";
    aiDetail =
      health.lastLatencyMs !== null
        ? `${formatProviderLabel(settings)} · ${Math.round(health.lastLatencyMs)} ms`
        : `${formatProviderLabel(settings)} verified`;
  } else {
    aiStatus = "configured";
    aiLabel = "AI ready to test";
    aiTone = "neutral";
    aiDetail = `${formatProviderLabel(settings)} · Click to verify connection`;
  }

  const micEnabled = settings.capture.micEnabled;
  const sysEnabled = settings.capture.systemEnabled;
  const bothDisabled = !micEnabled && !sysEnabled;

  let audioStatus: DerivedDashboardReadiness["audioStatus"];
  let audioLabel: string;
  let audioTone: SemanticTone;
  let audioDetail: string;

  if (bothDisabled) {
    audioStatus = "disabled";
    audioLabel = "Audio disabled";
    audioTone = "warning";
    audioDetail = "Microphone and call audio are both turned off in Audio settings.";
  } else if (
    (micEnabled && micCheck.status === "checking") ||
    (sysEnabled && systemCheck.status === "checking")
  ) {
    audioStatus = "checking";
    audioLabel = "Checking audio";
    audioTone = "accent";
    audioDetail = "Listening for audio signal…";
  } else if (
    (micEnabled && micCheck.status === "needs-attention") ||
    (sysEnabled && systemCheck.status === "needs-attention")
  ) {
    audioStatus = "needs-attention";
    audioLabel = "Audio needs attention";
    audioTone = "warning";
    audioDetail =
      (micEnabled && micCheck.status === "needs-attention" ? micCheck.message : "") ||
      (sysEnabled && systemCheck.status === "needs-attention" ? systemCheck.message : "") ||
      "Enabled audio source could not be verified.";
  } else if (
    listening ||
    ((!micEnabled || micCheck.status === "ready") && (!sysEnabled || systemCheck.status === "ready"))
  ) {
    audioStatus = "ready";
    audioLabel = listening ? "Audio active" : "Audio verified";
    audioTone = "success";
    audioDetail = [
      micEnabled ? "Mic active" : null,
      sysEnabled ? "Call audio active" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  } else {
    audioStatus = "configured";
    audioLabel = [
      micEnabled ? "Mic on" : null,
      sysEnabled ? "Call on" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    audioTone = "neutral";
    audioDetail = "Enabled in Audio settings (click to run diagnostic test).";
  }

  // Pick single most relevant header state (never display multiple redundant chips).
  if (error) {
    return {
      kind: "error",
      label: aiStatus === "failed" ? "Connection failed" : "Attention needed",
      tone: "error",
      pulse: false,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: aiStatus === "connected",
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (aiStatus === "checking") {
    return {
      kind: "checking-connection",
      label: "Checking connection",
      tone: "accent",
      pulse: true,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: false,
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (aiStatus === "not-configured") {
    return {
      kind: "ai-not-configured",
      label: "AI not configured",
      tone: "warning",
      pulse: false,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: false,
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (aiStatus === "failed") {
    return {
      kind: "connection-failed",
      label: "Connection failed",
      tone: "error",
      pulse: false,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: false,
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (answering) {
    return {
      kind: "generating",
      label: "Generating",
      tone: "accent",
      pulse: true,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: aiStatus === "connected",
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (transcribing) {
    return {
      kind: "transcribing",
      label: "Transcribing",
      tone: "accent",
      pulse: true,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: aiStatus === "connected",
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (listening) {
    return {
      kind: "listening",
      label: "Listening",
      tone: "success",
      pulse: true,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: aiStatus === "connected",
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (sessionState === "active") {
    return {
      kind: "paused",
      label: "Paused",
      tone: "neutral",
      pulse: false,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: aiStatus === "connected",
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (audioStatus === "needs-attention" || audioStatus === "disabled") {
    return {
      kind: "audio-needs-attention",
      label: "Audio needs attention",
      tone: "warning",
      pulse: false,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: aiStatus === "connected",
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  if (aiStatus === "connected") {
    return {
      kind: "ai-connected",
      label: "AI connected",
      tone: "success",
      pulse: false,
      aiStatus,
      aiLabel,
      aiTone,
      aiDetail,
      aiVerified: true,
      audioStatus,
      audioLabel,
      audioTone,
      audioDetail,
    };
  }

  return {
    kind: "ai-configured",
    label: "Check readiness",
    tone: "neutral",
    pulse: false,
    aiStatus,
    aiLabel,
    aiTone,
    aiDetail,
    aiVerified: false,
    audioStatus,
    audioLabel,
    audioTone,
    audioDetail,
  };
}
