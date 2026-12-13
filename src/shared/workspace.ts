import type {
  ConversationPersonaId,
  ExperienceWorkspace,
  PersonaId,
  RendererSettings,
  Settings,
  WorkspaceSettings,
} from "./types";

export const CONVERSATION_PERSONA_IDS: readonly ConversationPersonaId[] = [
  "meeting",
  "sales",
  "coding",
  "lecture",
  "custom",
] as const;

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  active: "conversation",
  lastConversationPersona: "meeting",
  experienceChosen: false,
};

export function isConversationPersona(value: unknown): value is ConversationPersonaId {
  return (
    value === "meeting" ||
    value === "sales" ||
    value === "lecture" ||
    value === "coding" ||
    value === "custom"
  );
}

export function isExperienceWorkspace(value: unknown): value is ExperienceWorkspace {
  return value === "conversation" || value === "live-interview";
}

export function resolveActiveWorkspace(
  settings: Pick<Settings | RendererSettings, "workspace" | "context"> | null | undefined,
): ExperienceWorkspace {
  if (settings?.workspace?.active && isExperienceWorkspace(settings.workspace.active)) {
    return settings.workspace.active;
  }
  return settings?.context?.persona === "interview" ? "live-interview" : "conversation";
}

export function resolveConversationPersona(
  settings: Pick<Settings | RendererSettings, "workspace" | "context"> | null | undefined,
): ConversationPersonaId {
  if (
    settings?.workspace?.lastConversationPersona &&
    isConversationPersona(settings.workspace.lastConversationPersona)
  ) {
    return settings.workspace.lastConversationPersona;
  }
  const current = settings?.context?.persona;
  return isConversationPersona(current) ? current : "meeting";
}

/**
 * Safely populates or migrates `settings.workspace` for fresh, pre-upgrade, and
 * returning users without modifying `onboarding` flags or losing user state.
 */
export function migrateWorkspaceSettings(
  raw: Record<string, unknown> | null,
  merged: Settings,
): Settings {
  const rawWorkspace =
    raw && typeof raw.workspace === "object" && raw.workspace !== null && !Array.isArray(raw.workspace)
      ? (raw.workspace as Record<string, unknown>)
      : null;

  const fallbackPersona: ConversationPersonaId = isConversationPersona(merged.context.persona)
    ? merged.context.persona
    : "meeting";

  if (!rawWorkspace) {
    // Pre-upgrade user or fresh install: infer safe default workspace from existing persona.
    const inferredActive: ExperienceWorkspace =
      merged.context.persona === "interview" ? "live-interview" : "conversation";
    const onboarded = Boolean(merged.onboarding?.completed);
    return {
      ...merged,
      workspace: {
        active: inferredActive,
        lastConversationPersona: fallbackPersona,
        // Existing users who already completed onboarding can switch right from the header
        // without getting blocked by a redundant onboarding modal.
        experienceChosen: onboarded,
      },
    };
  }

  const active: ExperienceWorkspace = isExperienceWorkspace(rawWorkspace.active)
    ? rawWorkspace.active
    : merged.context.persona === "interview"
      ? "live-interview"
      : "conversation";

  const lastConversationPersona: ConversationPersonaId = isConversationPersona(
    rawWorkspace.lastConversationPersona,
  )
    ? rawWorkspace.lastConversationPersona
    : fallbackPersona;

  const experienceChosen =
    typeof rawWorkspace.experienceChosen === "boolean"
      ? rawWorkspace.experienceChosen
      : Boolean(merged.onboarding?.completed);

  const normalizedContextPersona: PersonaId =
    active === "live-interview"
      ? "interview"
      : isConversationPersona(merged.context.persona)
        ? merged.context.persona
        : lastConversationPersona;

  return {
    ...merged,
    context: {
      ...merged.context,
      persona: normalizedContextPersona,
    },
    workspace: {
      active,
      lastConversationPersona,
      experienceChosen,
    },
  };
}
