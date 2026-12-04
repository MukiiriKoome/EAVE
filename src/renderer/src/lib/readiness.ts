import type { PersonaId, RendererSettings } from "@shared/types";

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
  if (p === "ollama") {
    return settings.endpoints.ollamaBaseUrl.trim()
      ? { ready: true, reason: `Ollama · ${settings.llm.model || "llama3.1"}` }
      : { ready: false, reason: "Set your Ollama URL in Settings to start generating responses." };
  }
  if (p === "openai-compatible") {
    if (!settings.endpoints.openaiCompatibleBaseUrl.trim()) {
      return {
        ready: false,
        reason: "Set your custom endpoint URL in Settings to start generating responses.",
      };
    }
    return { ready: true, reason: `Custom · ${settings.llm.model || "model"}` };
  }
  if (p === "gemini") {
    return settings.apiKeyStatus.gemini.configured
      ? { ready: true, reason: `Gemini · ${settings.llm.model}` }
      : { ready: false, reason: "Connect an AI provider to start generating responses." };
  }
  if (p === "anthropic") {
    return settings.apiKeyStatus.anthropic.configured
      ? { ready: true, reason: `Anthropic · ${settings.llm.model}` }
      : { ready: false, reason: "Connect an AI provider to start generating responses." };
  }
  return settings.apiKeyStatus.openai.configured
    ? { ready: true, reason: `OpenAI · ${settings.llm.model}` }
    : { ready: false, reason: "Connect an AI provider to start generating responses." };
}

/** Returns true when first-run onboarding should open automatically. */
export function shouldAutoOpenOnboarding(settings: RendererSettings): boolean {
  return (
    !settings.onboarding?.completed &&
    !settings.onboarding?.skipped &&
    !isAiReady(settings).ready
  );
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
