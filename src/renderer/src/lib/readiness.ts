import type { PersonaId, RendererSettings } from "@shared/types";
import { formatModelDisplayName, isLlmProviderConfigured } from "../../../shared/providers";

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
