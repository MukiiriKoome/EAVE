import type { ConversationRole, ConversationTurn } from "./types";

export const DEFAULT_MAX_HISTORY_TURNS = 14;
export const MAX_OPENING_ANCHOR_CHARS = 480;

const SMALLTALK_OPENER_RE =
  /^(hi|hello|hey|good\s+(morning|afternoon|evening)|how\s+are\s+you|can\s+you\s+hear\s+me|are\s+we\s+ready|mic\s+check|testing(\s+\d+)*|ok(ay)?|thanks|thank\s+you|sounds\s+good|got\s+it|sure|yes|no|bye|goodbye)[.!?\s]*$/i;

const EXPLICIT_TOPIC_PIVOT_RE =
  /\b(new\s+topic|different\s+topic|switching\s+gears|change\s+of\s+subject|unrelated\s+question|forget\s+the\s+(earlier|previous)|moving\s+on\s+to\s+a\s+new)\b/i;

/** Resolves a conversation turn's semantic role cleanly for legacy and multi-turn turns. */
export function resolveConversationTurnRole(turn: ConversationTurn): ConversationRole {
  if (turn.role === "assistant" || turn.role === "user" || turn.role === "other") {
    return turn.role;
  }
  return turn.speaker === "you" ? "user" : "other";
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function countWords(text: string): number {
  const clean = normalizeWhitespace(text);
  if (!clean) return 0;
  return clean.split(" ").length;
}

/**
 * Returns true if a non-assistant turn carries meaningful conversational framing
 * rather than trivial greeting/audio-check chatter.
 */
export function isSubstantiveOpeningTurn(turn: ConversationTurn): boolean {
  if (resolveConversationTurnRole(turn) === "assistant") return false;
  const clean = normalizeWhitespace(turn.text);
  if (!clean) return false;
  if (SMALLTALK_OPENER_RE.test(clean)) return false;
  const words = countWords(clean);
  return clean.length >= 16 || words >= 4;
}

/**
 * Finds the earliest substantive non-assistant turn suitable as a session goal anchor.
 */
export function selectOpeningObjectiveTurn(
  turns: readonly ConversationTurn[],
): ConversationTurn | null {
  for (const turn of turns) {
    if (isSubstantiveOpeningTurn(turn)) {
      return {
        ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
        role: resolveConversationTurnRole(turn),
        ...(turn.speaker ? { speaker: turn.speaker } : {}),
        ...(turn.source ? { source: turn.source } : {}),
        text: turn.text.trim(),
      };
    }
  }
  return null;
}

/**
 * Compacts an elided opening anchor without rewriting speaker attribution or semantics.
 */
export function compactOpeningAnchorTurn(
  turn: ConversationTurn,
  maxChars = MAX_OPENING_ANCHOR_CHARS,
): ConversationTurn {
  const trimmed = turn.text.trim();
  if (trimmed.length <= maxChars) {
    return { ...turn, text: trimmed };
  }
  const cutSlice = trimmed.slice(0, maxChars - 1);
  const lastSpace = cutSlice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? lastSpace : cutSlice.length;
  return {
    ...turn,
    text: `${trimmed.slice(0, cut).trimEnd()}…`,
  };
}

function turnsMatchIdentity(a: ConversationTurn, b: ConversationTurn): boolean {
  if (a.seq !== undefined && b.seq !== undefined) {
    return a.seq === b.seq;
  }
  return (
    resolveConversationTurnRole(a) === resolveConversationTurnRole(b) &&
    normalizeWhitespace(a.text) === normalizeWhitespace(b.text)
  );
}

/**
 * Checks whether an older opening turn still appears relevant or was superseded by
 * an explicit topic pivot / covered rolling summary objective.
 */
export function isOpeningTurnRelevant(opts: {
  openingTurn: ConversationTurn;
  recentTurns: readonly ConversationTurn[];
  focusText: string;
  hasCoveredObjectiveSummary: boolean;
  hasExplicitSessionFocus?: boolean;
}): boolean {
  if (opts.hasCoveredObjectiveSummary) return false;
  if (!isSubstantiveOpeningTurn(opts.openingTurn)) return false;

  // Explicit user topic pivot in recent turns or current focus retires the stale anchor.
  if (EXPLICIT_TOPIC_PIVOT_RE.test(opts.focusText)) {
    return false;
  }
  for (const t of opts.recentTurns) {
    if (resolveConversationTurnRole(t) !== "assistant" && EXPLICIT_TOPIC_PIVOT_RE.test(t.text)) {
      return false;
    }
  }
  return true;
}

export interface SelectedHistoryWindow {
  turns: ConversationTurn[];
  preservedOpeningAnchor: boolean;
}

/**
 * Selects up to `maxTurns` chronological turns for a prompt while:
 * 1) filtering out turns already covered by an active rolling summary watermark,
 * 2) avoiding duplication with trailing refinement answers or current focus,
 * 3) prioritizing recent turns, and
 * 4) preserving a substantive opening objective turn when intermediate turns are
 *    elided and no active summary covers it yet.
 */
export function selectConversationHistoryWindow(
  history: readonly ConversationTurn[],
  opts: {
    focusText: string;
    focusRole: "user" | "other";
    explicitFocusRole: boolean;
    isRefinement: boolean;
    previousAnswer: string;
    summarizedUpToSeq?: number;
    hasCoveredObjectiveSummary?: boolean;
    hasExplicitSessionFocus?: boolean;
    openingTurnHint?: ConversationTurn | null;
    maxTurns?: number;
  },
): SelectedHistoryWindow {
  const maxTurns = opts.maxTurns ?? DEFAULT_MAX_HISTORY_TURNS;
  const watermark = opts.summarizedUpToSeq ?? 0;

  const normalized = history
    .filter((t) => t.seq === undefined || t.seq > watermark)
    .map((t) => ({
      ...(t.seq !== undefined ? { seq: t.seq } : {}),
      role: resolveConversationTurnRole(t),
      ...(t.speaker ? { speaker: t.speaker } : {}),
      ...(t.source ? { source: t.source } : {}),
      text: t.text.trim(),
    }))
    .filter((t) => t.text.length > 0);

  // When refining an answer, strip the trailing assistant turn if it matches previousAnswer
  // so it is emitted cleanly once in the refinement tail.
  if (opts.isRefinement && normalized.length > 0) {
    const last = normalized[normalized.length - 1];
    if (last.role === "assistant" && (!opts.previousAnswer || last.text === opts.previousAnswer)) {
      normalized.pop();
    }
  }

  // Strip a trailing non-assistant entry that duplicates the current question.
  if (normalized.length > 0 && opts.focusText) {
    const last = normalized[normalized.length - 1];
    const roleMatches = !opts.explicitFocusRole || last.role === opts.focusRole;
    if (last.role !== "assistant" && roleMatches && last.text === opts.focusText) {
      normalized.pop();
    }
  }

  // Identify candidate opening objective from unsummarized pool or preserved hint (when summary doesn't cover it).
  const hintUsable =
    opts.openingTurnHint &&
    (opts.openingTurnHint.seq === undefined || opts.openingTurnHint.seq > watermark)
      ? {
          ...(opts.openingTurnHint.seq !== undefined ? { seq: opts.openingTurnHint.seq } : {}),
          role: resolveConversationTurnRole(opts.openingTurnHint),
          ...(opts.openingTurnHint.speaker ? { speaker: opts.openingTurnHint.speaker } : {}),
          ...(opts.openingTurnHint.source ? { source: opts.openingTurnHint.source } : {}),
          text: opts.openingTurnHint.text.trim(),
        }
      : null;

  const firstInPool = selectOpeningObjectiveTurn(normalized);
  const openingCandidate =
    hintUsable &&
    isSubstantiveOpeningTurn(hintUsable) &&
    (!firstInPool ||
      (hintUsable.seq !== undefined &&
        firstInPool.seq !== undefined &&
        hintUsable.seq <= firstInPool.seq) ||
      !normalized.some((t) => turnsMatchIdentity(t, hintUsable)))
      ? hintUsable
      : firstInPool;

  if (normalized.length <= maxTurns) {
    // Even if <= maxTurns remain in memory, earlier turns >40 may have evicted the opening objective
    // while rollingSummary was unavailable/cooldown. Prepend compacted hint safely without exceeding maxTurns.
    if (
      hintUsable &&
      openingCandidate &&
      turnsMatchIdentity(openingCandidate, hintUsable) &&
      !normalized.some((t) => turnsMatchIdentity(t, hintUsable)) &&
      isOpeningTurnRelevant({
        openingTurn: hintUsable,
        recentTurns: normalized,
        focusText: opts.focusText,
        hasCoveredObjectiveSummary: Boolean(opts.hasCoveredObjectiveSummary),
        hasExplicitSessionFocus: opts.hasExplicitSessionFocus,
      }) &&
      (!opts.focusText || normalizeWhitespace(hintUsable.text) !== normalizeWhitespace(opts.focusText))
    ) {
      const keptTail =
        normalized.length >= maxTurns ? normalized.slice(-(maxTurns - 1)) : normalized;
      return {
        turns: [compactOpeningAnchorTurn(hintUsable), ...keptTail],
        preservedOpeningAnchor: keptTail.length > 0,
      };
    }
    return { turns: normalized, preservedOpeningAnchor: false };
  }

  // Long unsummarized window: take newest turns, and reserve 1 slot for relevant opening goal if elided.
  const recentWindowSize = Math.max(1, maxTurns - 1);
  const recentTail = normalized.slice(-recentWindowSize);

  const alreadyInRecent =
    openingCandidate !== null && recentTail.some((t) => turnsMatchIdentity(t, openingCandidate));
  const duplicatesFocus =
    openingCandidate !== null &&
    opts.focusText.length > 0 &&
    normalizeWhitespace(openingCandidate.text) === normalizeWhitespace(opts.focusText);

  if (
    openingCandidate &&
    !alreadyInRecent &&
    !duplicatesFocus &&
    isOpeningTurnRelevant({
      openingTurn: openingCandidate,
      recentTurns: recentTail,
      focusText: opts.focusText,
      hasCoveredObjectiveSummary: Boolean(opts.hasCoveredObjectiveSummary),
      hasExplicitSessionFocus: opts.hasExplicitSessionFocus,
    })
  ) {
    return {
      turns: [compactOpeningAnchorTurn(openingCandidate), ...recentTail],
      preservedOpeningAnchor: true,
    };
  }

  return {
    turns: normalized.slice(-maxTurns),
    preservedOpeningAnchor: false,
  };
}
