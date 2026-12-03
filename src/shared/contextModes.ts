import type {
  ContextSettings,
  PersonaId,
  RollingConversationSummary,
  RollingSummarySections,
  UserProfile,
} from "./types";

export type ContextFieldKey = "role" | "resume" | "jobDescription" | "extraContext";

export type ProfileFieldKey =
  | "role"
  | "background"
  | "skills"
  | "ongoingContext"
  | "communicationStyle"
  | "notes";

export type SummarySectionKey = keyof RollingSummarySections;

export const CONTEXT_FIELD_LABELS: Record<ContextFieldKey, string> = {
  role: "Role",
  resume: "Resume / CV",
  jobDescription: "Job description",
  extraContext: "Additional context",
};

export const PROFILE_FIELD_LABELS: Record<ProfileFieldKey, string> = {
  role: "Role / occupation",
  background: "Professional background",
  skills: "Skills & expertise",
  ongoingContext: "Ongoing context",
  communicationStyle: "Communication style",
  notes: "Profile notes",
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

/**
 * Maps each conversation mode to the persistent profile fields relevant to that mode.
 * Lecture mode excludes career/work history while keeping style & general learning notes.
 */
export const MODE_ALLOWED_PROFILE_FIELDS: Record<PersonaId, readonly ProfileFieldKey[]> = {
  interview: ["role", "background", "skills", "ongoingContext", "communicationStyle", "notes"],
  meeting: ["role", "ongoingContext", "communicationStyle", "notes"],
  sales: ["role", "ongoingContext", "communicationStyle", "notes"],
  coding: ["role", "background", "skills", "communicationStyle", "notes"],
  lecture: ["communicationStyle", "notes"],
  custom: ["role", "background", "skills", "ongoingContext", "communicationStyle", "notes"],
};

/** Returns the ordered list of persistent profile fields permitted for a conversation mode. */
export function getAllowedProfileFields(persona: PersonaId): readonly ProfileFieldKey[] {
  return MODE_ALLOWED_PROFILE_FIELDS[persona] ?? MODE_ALLOWED_PROFILE_FIELDS.interview;
}

/** Human-readable summary of persistent profile fields used by a mode. */
export function formatAllowedProfileSummary(persona: PersonaId): string {
  return getAllowedProfileFields(persona)
    .map((key) => PROFILE_FIELD_LABELS[key])
    .join(", ");
}

/**
 * Selects only populated persistent profile fields permitted for `persona`.
 * Omits empty strings and `"default"` communication style.
 */
export function selectProfileForMode(
  profile: UserProfile | undefined,
  persona: PersonaId,
): Partial<UserProfile> {
  if (!profile) return {};
  const selected: Partial<UserProfile> = {};
  for (const field of getAllowedProfileFields(persona)) {
    if (field === "communicationStyle") {
      if (profile.communicationStyle && profile.communicationStyle !== "default") {
        selected.communicationStyle = profile.communicationStyle;
      }
      continue;
    }
    const trimmed = typeof profile[field] === "string" ? profile[field].trim() : "";
    if (trimmed) {
      selected[field] = trimmed;
    }
  }
  return selected;
}

/**
 * Maps each conversation mode to the rolling-summary sections relevant to that mode.
 * Lecture mode keeps concepts/questions/entities while omitting meeting decisions/next steps.
 */
export const MODE_ALLOWED_SUMMARY_SECTIONS: Record<PersonaId, readonly SummarySectionKey[]> = {
  interview: ["objective", "establishedFacts", "openQuestions", "constraints", "importantEntities"],
  meeting: [
    "objective",
    "establishedFacts",
    "decisions",
    "openQuestions",
    "constraints",
    "importantEntities",
    "nextSteps",
  ],
  sales: [
    "objective",
    "establishedFacts",
    "decisions",
    "openQuestions",
    "constraints",
    "importantEntities",
    "nextSteps",
  ],
  coding: [
    "objective",
    "establishedFacts",
    "decisions",
    "openQuestions",
    "constraints",
    "importantEntities",
  ],
  lecture: ["objective", "establishedFacts", "openQuestions", "importantEntities"],
  custom: [
    "objective",
    "establishedFacts",
    "decisions",
    "openQuestions",
    "constraints",
    "importantEntities",
    "nextSteps",
  ],
};

export function getAllowedSummarySections(persona: PersonaId): readonly SummarySectionKey[] {
  return MODE_ALLOWED_SUMMARY_SECTIONS[persona] ?? MODE_ALLOWED_SUMMARY_SECTIONS.interview;
}

/** Filters populated rolling-summary sections according to the active conversation mode. */
export function selectSummaryForMode(
  summary: RollingConversationSummary | null | undefined,
  persona: PersonaId,
): Partial<RollingSummarySections> {
  if (!summary) return {};
  const allowed = new Set(getAllowedSummarySections(persona));
  const out: Partial<RollingSummarySections> = {};
  if (allowed.has("objective") && summary.sections.objective.trim()) {
    out.objective = summary.sections.objective.trim();
  }
  const listFields: (Exclude<SummarySectionKey, "objective">)[] = [
    "establishedFacts",
    "decisions",
    "openQuestions",
    "constraints",
    "importantEntities",
    "nextSteps",
  ];
  for (const field of listFields) {
    if (allowed.has(field) && summary.sections[field].length > 0) {
      out[field] = summary.sections[field];
    }
  }
  return out;
}
