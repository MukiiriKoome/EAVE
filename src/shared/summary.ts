import type {
  ConversationTurn,
  RollingConversationSummary,
  RollingSummarySections,
  RollingSummaryStatus,
} from "./types";
import { looksLikeSecretValue } from "./profile";

export const ROLLING_SUMMARY_SCHEMA_VERSION = 1;

/** Keep the most recent turns verbatim so near-term conversational flow stays exact. */
export const SUMMARY_RECENT_TURNS_KEEP = 6;

/** Minimum completed unsummarized turns before triggering a standard incremental summary batch. */
export const SUMMARY_MIN_NEW_TURNS_BATCH = 4;

/**
 * Character threshold (~600+ estimated tokens against a conservative 4,096-token window)
 * allowing earlier summarization when verbose turns threaten history budget headroom.
 */
export const SUMMARY_CHAR_TRIGGER_THRESHOLD = 2_400;

/** Cap turns per summary batch so generation stays lightweight on modest hardware & small models. */
export const SUMMARY_MAX_BATCH_TURNS = 12;

export const SUMMARY_MAX_OUTPUT_TOKENS = 380;
export const SUMMARY_TIMEOUT_MS = 18_000;
export const SUMMARY_FAILURE_COOLDOWN_MS = 30_000;
export const SUMMARY_MAX_RENDERED_CHARS = 2_600;

export const SUMMARY_FIELD_LIMITS = {
  objective: 280,
  establishedFacts: { maxItems: 8, maxChars: 200 },
  decisions: { maxItems: 6, maxChars: 180 },
  openQuestions: { maxItems: 5, maxChars: 180 },
  constraints: { maxItems: 6, maxChars: 180 },
  importantEntities: { maxItems: 8, maxChars: 120 },
  nextSteps: { maxItems: 6, maxChars: 180 },
} as const;

const VALID_SUMMARY_STATUSES: ReadonlySet<RollingSummaryStatus> = new Set([
  "idle",
  "updating",
  "updated",
  "unavailable",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function createEmptySummarySections(): RollingSummarySections {
  return {
    objective: "",
    establishedFacts: [],
    decisions: [],
    openQuestions: [],
    constraints: [],
    importantEntities: [],
    nextSteps: [],
  };
}

export function hasPopulatedSummarySections(
  sections: Partial<RollingSummarySections> | undefined | null,
): boolean {
  if (!sections) return false;
  if (typeof sections.objective === "string" && sections.objective.trim().length > 0) return true;
  const arrays = [
    sections.establishedFacts,
    sections.decisions,
    sections.openQuestions,
    sections.constraints,
    sections.importantEntities,
    sections.nextSteps,
  ];
  return arrays.some((arr) => Array.isArray(arr) && arr.length > 0);
}

function validateStringListStrict(
  value: unknown,
  maxItems: number,
  maxChars: number,
): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const trimmed = item.replace(/\s+/g, " ").trim();
    if (!trimmed) continue;
    if (trimmed.length > maxChars || looksLikeSecretValue(trimmed)) return null;
    const dedup = trimmed.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    clean.push(trimmed);
  }
  return clean;
}

/**
 * Strictly validates structured rolling-summary sections. Returns `null` if malformed,
 * oversized, empty, or containing secret-like strings.
 */
export function validateSummarySectionsStrict(input: unknown): RollingSummarySections | null {
  if (!isPlainRecord(input)) return null;

  if (typeof input.objective !== "string") return null;
  const objective = input.objective.replace(/\s+/g, " ").trim();
  if (objective.length > SUMMARY_FIELD_LIMITS.objective || looksLikeSecretValue(objective)) {
    return null;
  }

  const establishedFacts = validateStringListStrict(
    input.establishedFacts ?? [],
    SUMMARY_FIELD_LIMITS.establishedFacts.maxItems,
    SUMMARY_FIELD_LIMITS.establishedFacts.maxChars,
  );
  const decisions = validateStringListStrict(
    input.decisions ?? [],
    SUMMARY_FIELD_LIMITS.decisions.maxItems,
    SUMMARY_FIELD_LIMITS.decisions.maxChars,
  );
  const openQuestions = validateStringListStrict(
    input.openQuestions ?? [],
    SUMMARY_FIELD_LIMITS.openQuestions.maxItems,
    SUMMARY_FIELD_LIMITS.openQuestions.maxChars,
  );
  const constraints = validateStringListStrict(
    input.constraints ?? [],
    SUMMARY_FIELD_LIMITS.constraints.maxItems,
    SUMMARY_FIELD_LIMITS.constraints.maxChars,
  );
  const importantEntities = validateStringListStrict(
    input.importantEntities ?? [],
    SUMMARY_FIELD_LIMITS.importantEntities.maxItems,
    SUMMARY_FIELD_LIMITS.importantEntities.maxChars,
  );
  const nextSteps = validateStringListStrict(
    input.nextSteps ?? [],
    SUMMARY_FIELD_LIMITS.nextSteps.maxItems,
    SUMMARY_FIELD_LIMITS.nextSteps.maxChars,
  );

  if (
    !establishedFacts ||
    !decisions ||
    !openQuestions ||
    !constraints ||
    !importantEntities ||
    !nextSteps
  ) {
    return null;
  }

  const sections: RollingSummarySections = {
    objective,
    establishedFacts,
    decisions,
    openQuestions,
    constraints,
    importantEntities,
    nextSteps,
  };

  if (!hasPopulatedSummarySections(sections)) return null;
  if (formatRollingSummaryText(sections).length > SUMMARY_MAX_RENDERED_CHARS) return null;

  return sections;
}

/** Validates an entire `RollingConversationSummary` object across IPC & state boundaries. */
export function validateRollingSummary(input: unknown): RollingConversationSummary | null {
  if (!isPlainRecord(input)) return null;
  if (input.schemaVersion !== ROLLING_SUMMARY_SCHEMA_VERSION) return null;

  if (typeof input.sessionId !== "string") return null;
  const sessionId = input.sessionId.trim();
  if (!sessionId || sessionId.length > 128) return null;

  if (
    typeof input.sessionGeneration !== "number" ||
    !Number.isInteger(input.sessionGeneration) ||
    input.sessionGeneration < 0 ||
    input.sessionGeneration > 1_000_000_000
  ) {
    return null;
  }

  if (
    typeof input.summaryVersion !== "number" ||
    !Number.isInteger(input.summaryVersion) ||
    input.summaryVersion < 1 ||
    input.summaryVersion > 1_000_000
  ) {
    return null;
  }

  if (
    typeof input.coveredTurnCount !== "number" ||
    !Number.isInteger(input.coveredTurnCount) ||
    input.coveredTurnCount < 1 ||
    input.coveredTurnCount > 10_000
  ) {
    return null;
  }

  if (
    typeof input.lastSummarizedTurnSeq !== "number" ||
    !Number.isInteger(input.lastSummarizedTurnSeq) ||
    input.lastSummarizedTurnSeq < 1 ||
    input.lastSummarizedTurnSeq > 100_000
  ) {
    return null;
  }

  if (typeof input.updatedAt !== "number" || !Number.isFinite(input.updatedAt) || input.updatedAt < 0) {
    return null;
  }

  if (
    typeof input.status !== "string" ||
    !VALID_SUMMARY_STATUSES.has(input.status as RollingSummaryStatus)
  ) {
    return null;
  }

  const sections = validateSummarySectionsStrict(input.sections);
  if (!sections) return null;

  return {
    schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
    sessionId,
    sessionGeneration: input.sessionGeneration,
    summaryVersion: input.summaryVersion,
    sections,
    coveredTurnCount: input.coveredTurnCount,
    lastSummarizedTurnSeq: input.lastSummarizedTurnSeq,
    updatedAt: input.updatedAt,
    status: input.status as RollingSummaryStatus,
  };
}

/**
 * Identifies the next batch of older, completed, unsummarized turns while always
 * keeping the most recent `SUMMARY_RECENT_TURNS_KEEP` turns verbatim in history.
 */
export function selectTurnsForSummaryBatch(
  history: readonly ConversationTurn[],
  existing: RollingConversationSummary | null,
): {
  shouldSummarize: boolean;
  batch: ConversationTurn[];
  fromTurnSeq: number;
  toTurnSeq: number;
} {
  if (history.length <= SUMMARY_RECENT_TURNS_KEEP) {
    return { shouldSummarize: false, batch: [], fromTurnSeq: 0, toTurnSeq: 0 };
  }

  const watermark = existing?.lastSummarizedTurnSeq ?? 0;
  const olderPool = history.slice(0, -SUMMARY_RECENT_TURNS_KEEP);
  const eligible = olderPool.filter(
    (t) =>
      typeof t.seq === "number" &&
      Number.isInteger(t.seq) &&
      t.seq > watermark &&
      t.text.trim().length > 0,
  );

  if (eligible.length === 0) {
    return { shouldSummarize: false, batch: [], fromTurnSeq: 0, toTurnSeq: 0 };
  }

  const totalEligibleChars = eligible.reduce((sum, t) => sum + t.text.trim().length, 0);
  const meetsCountThreshold = eligible.length >= SUMMARY_MIN_NEW_TURNS_BATCH;
  const meetsSizeThreshold =
    eligible.length >= 2 && totalEligibleChars >= SUMMARY_CHAR_TRIGGER_THRESHOLD;

  if (!meetsCountThreshold && !meetsSizeThreshold) {
    return { shouldSummarize: false, batch: [], fromTurnSeq: 0, toTurnSeq: 0 };
  }

  const batch = eligible.slice(0, SUMMARY_MAX_BATCH_TURNS);
  const fromTurnSeq = batch[0].seq!;
  const toTurnSeq = batch[batch.length - 1].seq!;

  return {
    shouldSummarize: true,
    batch,
    fromTurnSeq,
    toTurnSeq,
  };
}

/** Renders structured summary sections into clean, bounded readable text. */
export function formatRollingSummaryText(sections: Partial<RollingSummarySections>): string {
  const parts: string[] = [];
  if (typeof sections.objective === "string" && sections.objective.trim()) {
    parts.push(`Objective: ${sections.objective.trim()}`);
  }
  const addList = (label: string, items: string[] | undefined): void => {
    if (!items || items.length === 0) return;
    parts.push(`${label}:\n${items.map((item) => `- ${item}`).join("\n")}`);
  };
  addList("Established facts", sections.establishedFacts);
  addList("Decisions", sections.decisions);
  addList("Open questions", sections.openQuestions);
  addList("Constraints", sections.constraints);
  addList("Key entities", sections.importantEntities);
  addList("Next steps", sections.nextSteps);
  return parts.join("\n");
}
