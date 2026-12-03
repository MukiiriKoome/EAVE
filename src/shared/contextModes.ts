import type { ContextSettings, PersonaId } from "./types";

export type ContextFieldKey = "role" | "resume" | "jobDescription" | "extraContext";

export const CONTEXT_FIELD_LABELS: Record<ContextFieldKey, string> = {
  role: "Role",
  resume: "Resume / CV",
  jobDescription: "Job description",
  extraContext: "Additional context",
};

/**
 * Single source of truth mapping each conversation mode to the saved context
 * fields permitted to be sent to the AI model and advertised in Settings.
 */
export const MODE_ALLOWED_CONTEXT_FIELDS: Record<PersonaId, readonly ContextFieldKey[]> = {
  interview: ["role", "resume", "jobDescription", "extraContext"],
  meeting: ["role", "extraContext"],
  sales: ["role", "extraContext"],
  coding: ["role", "resume", "jobDescription"],
  lecture: ["extraContext"],
  custom: ["role", "resume", "jobDescription", "extraContext"],
};

/** Returns the ordered list of context fields allowed for a conversation mode. */
export function getAllowedContextFields(persona: PersonaId): readonly ContextFieldKey[] {
  return MODE_ALLOWED_CONTEXT_FIELDS[persona] ?? MODE_ALLOWED_CONTEXT_FIELDS.interview;
}

/** Human-readable summary of context fields used by a mode (for Settings UI). */
export function formatAllowedContextSummary(persona: PersonaId): string {
  if (persona === "custom") {
    return "Custom instructions + all saved context fields";
  }
  return getAllowedContextFields(persona)
    .map((key) => CONTEXT_FIELD_LABELS[key])
    .join(", ");
}

/**
 * Selects and trims only the non-empty context fields permitted for the active
 * conversation mode without mutating persisted settings.
 */
export function selectContextForMode(
  context: ContextSettings,
): Partial<Record<ContextFieldKey, string>> {
  const selected: Partial<Record<ContextFieldKey, string>> = {};
  for (const field of getAllowedContextFields(context.persona)) {
    const trimmed = typeof context[field] === "string" ? context[field].trim() : "";
    if (trimmed) {
      selected[field] = trimmed;
    }
  }
  return selected;
}
