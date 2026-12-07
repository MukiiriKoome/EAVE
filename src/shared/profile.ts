import { validateLiveInterviewSnapshotPayload } from "./liveInterviewContext";
import type {
  CommunicationStylePreference,
  RendererSettings,
  SessionContext,
  Settings,
  UserProfile,
} from "./types";

export const PROFILE_SCHEMA_VERSION = 1;

export const PROFILE_FIELD_LIMITS = {
  role: 240,
  background: 6_000,
  skills: 2_000,
  ongoingContext: 4_000,
  notes: 2_000,
} as const;

export const PROFILE_TOTAL_MAX_CHARS = 12_000;

export const SESSION_CONTEXT_LIMITS = {
  focus: 4_000,
  instructions: 2_000,
  sourceCvVersionId: 80,
  sourceCvName: 140,
  sourcePrepId: 80,
} as const;

export const VALID_COMMUNICATION_STYLES: ReadonlySet<CommunicationStylePreference> = new Set([
  "default",
  "direct",
  "conversational",
  "structured",
  "executive",
]);

export const COMMUNICATION_STYLE_LABELS: Record<CommunicationStylePreference, string> = {
  default: "Default (adapt to mode)",
  direct: "Direct & straightforward",
  conversational: "Natural & conversational",
  structured: "Structured & analytical",
  executive: "Executive & outcome-focused",
};

export const COMMUNICATION_STYLE_GUIDANCE: Record<
  Exclude<CommunicationStylePreference, "default">,
  string
> = {
  direct: "Use plain, direct phrasing. Get straight to the point without hedging or filler.",
  conversational: "Keep a natural, approachable spoken tone that sounds effortless in live conversation.",
  structured: "Organize points logically with clear criteria, steps, or explicit trade-offs.",
  executive: "Lead with high-level outcomes, business impact, decisions, and risks.",
};

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
  /\bsk-proj-[A-Za-z0-9_-]{16,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bgsk_[A-Za-z0-9]{20,}\b/,
  /\bfw_[A-Za-z0-9]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function createEmptyProfile(): UserProfile {
  return {
    role: "",
    background: "",
    skills: "",
    ongoingContext: "",
    communicationStyle: "default",
    notes: "",
  };
}

export function createEmptySessionContext(): SessionContext {
  return {
    focus: "",
    instructions: "",
  };
}

/**
 * Returns true if a text value appears to contain an API key, secret token,
 * or private key block so credentials are never stored in profile or context fields.
 */
export function looksLikeSecretValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return SECRET_VALUE_PATTERNS.some((re) => re.test(trimmed));
}

function sanitizeProfileField(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || looksLikeSecretValue(trimmed)) return "";
  return trimmed.slice(0, maxLen).trimEnd();
}

const PROFILE_TEXT_ALLOCATION_ORDER: readonly (keyof typeof PROFILE_FIELD_LIMITS)[] = [
  "role",
  "skills",
  "background",
  "ongoingContext",
  "notes",
];

/**
 * Normalizes any raw/untrusted profile value into a bounded, secret-free `UserProfile`.
 */
export function normalizeUserProfile(input: unknown): UserProfile {
  if (!isPlainRecord(input)) {
    return createEmptyProfile();
  }

  const rawStyle = input.communicationStyle;
  const communicationStyle: CommunicationStylePreference =
    typeof rawStyle === "string" &&
    VALID_COMMUNICATION_STYLES.has(rawStyle as CommunicationStylePreference)
      ? (rawStyle as CommunicationStylePreference)
      : "default";

  const out: UserProfile = {
    role: sanitizeProfileField(input.role, PROFILE_FIELD_LIMITS.role),
    background: sanitizeProfileField(input.background, PROFILE_FIELD_LIMITS.background),
    skills: sanitizeProfileField(input.skills, PROFILE_FIELD_LIMITS.skills),
    ongoingContext: sanitizeProfileField(input.ongoingContext, PROFILE_FIELD_LIMITS.ongoingContext),
    communicationStyle,
    notes: sanitizeProfileField(input.notes, PROFILE_FIELD_LIMITS.notes),
  };

  let remaining = PROFILE_TOTAL_MAX_CHARS;
  for (const field of PROFILE_TEXT_ALLOCATION_ORDER) {
    const val = out[field];
    if (remaining <= 0) {
      out[field] = "";
      continue;
    }
    if (val.length > remaining) {
      out[field] = val.slice(0, remaining).trimEnd();
    }
    remaining -= out[field].length;
  }

  return out;
}

export function normalizeSessionContext(input: unknown): SessionContext {
  if (!isPlainRecord(input)) {
    return createEmptySessionContext();
  }
  const focus =
    typeof input.focus === "string"
      ? input.focus.trim().slice(0, SESSION_CONTEXT_LIMITS.focus).trimEnd()
      : "";
  const instructions =
    typeof input.instructions === "string"
      ? input.instructions.trim().slice(0, SESSION_CONTEXT_LIMITS.instructions).trimEnd()
      : "";
  const sourceCvVersionId =
    typeof input.sourceCvVersionId === "string"
      ? input.sourceCvVersionId.trim().slice(0, SESSION_CONTEXT_LIMITS.sourceCvVersionId)
      : "";
  const sourceCvName =
    typeof input.sourceCvName === "string"
      ? input.sourceCvName.trim().slice(0, SESSION_CONTEXT_LIMITS.sourceCvName)
      : "";
  const sourcePrepId =
    typeof input.sourcePrepId === "string"
      ? input.sourcePrepId.trim().slice(0, SESSION_CONTEXT_LIMITS.sourcePrepId)
      : "";
  const liveInterviewContext = validateLiveInterviewSnapshotPayload(input.liveInterviewContext);
  return {
    focus,
    instructions,
    ...(sourceCvVersionId ? { sourceCvVersionId } : {}),
    ...(sourceCvName ? { sourceCvName } : {}),
    ...(sourcePrepId ? { sourcePrepId } : {}),
    ...(liveInterviewContext ? { liveInterviewContext } : {}),
  };
}

export function hasPopulatedSessionContext(ctx: SessionContext | undefined | null): boolean {
  if (!ctx) return false;
  return (
    ctx.focus.trim().length > 0 ||
    ctx.instructions.trim().length > 0 ||
    Boolean(ctx.sourceCvVersionId?.trim()) ||
    Boolean(ctx.liveInterviewContext?.locked)
  );
}

export function countPopulatedProfileFields(profile: UserProfile | undefined | null): number {
  if (!profile) return 0;
  let count = 0;
  if (profile.role.trim().length > 0) count += 1;
  if (profile.background.trim().length > 0) count += 1;
  if (profile.skills.trim().length > 0) count += 1;
  if (profile.ongoingContext.trim().length > 0) count += 1;
  if (profile.communicationStyle !== "default") count += 1;
  if (profile.notes.trim().length > 0) count += 1;
  return count;
}

export function hasPopulatedProfile(profile: UserProfile | undefined | null): boolean {
  return countPopulatedProfileFields(profile) > 0;
}

/**
 * Idempotently migrates persisted settings to include `profile` (schema v1).
 * For legacy files without a `profile` block, seeds `profile.role` and `profile.background`
 * from `context.role` / `context.resume` while leaving `context` intact.
 */
export function migrateProfileSettings(
  raw: Record<string, unknown> | null,
  merged: Settings,
): Settings {
  const rawVersion =
    raw && typeof raw.profileSchemaVersion === "number" && Number.isFinite(raw.profileSchemaVersion)
      ? raw.profileSchemaVersion
      : 0;
  const hasRawProfile = Boolean(raw && isPlainRecord(raw.profile));

  let nextProfile = hasRawProfile
    ? normalizeUserProfile(raw?.profile)
    : normalizeUserProfile(merged.profile);

  if (rawVersion < PROFILE_SCHEMA_VERSION && !hasRawProfile) {
    const legacyRole =
      typeof merged.context?.role === "string" ? merged.context.role.trim() : "";
    const legacyResume =
      typeof merged.context?.resume === "string" ? merged.context.resume.trim() : "";

    nextProfile = normalizeUserProfile({
      ...nextProfile,
      ...(legacyRole && !looksLikeSecretValue(legacyRole)
        ? { role: legacyRole.slice(0, PROFILE_FIELD_LIMITS.role) }
        : {}),
      ...(legacyResume && !looksLikeSecretValue(legacyResume)
        ? { background: legacyResume.slice(0, PROFILE_FIELD_LIMITS.background) }
        : {}),
    });
  }

  return {
    ...merged,
    profile: nextProfile,
    profileSchemaVersion: PROFILE_SCHEMA_VERSION,
  };
}

/**
 * Returns a sanitized copy of RendererSettings safe to replicate into the floating overlay
 * window, stripping persistent user profile and sensitive legacy context text.
 */
export function stripProfileForOverlay(settings: RendererSettings): RendererSettings {
  return {
    ...settings,
    profile: createEmptyProfile(),
    context: {
      ...settings.context,
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      customSystemPrompt: "",
    },
  };
}
