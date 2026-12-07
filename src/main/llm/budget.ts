import type {
  ContextWindowSource,
  LlmConversation,
  LlmErrorCategory,
  LlmMessage,
  LlmProviderId,
  ModelInfo,
  TokenCountMethod,
} from "@shared/types";
import {
  getDocumentedModelContextSpec,
  getProviderCapabilities,
  type ProviderMessageOverheadSpec,
} from "../../shared/providers";

export const DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW = 8_192;
export const DEFAULT_UNKNOWN_OLLAMA_CONTEXT_WINDOW = 4_096;
export const MIN_VALID_CONTEXT_WINDOW = 1_024;
export const MAX_VALID_CONTEXT_WINDOW = 4_000_000;
export const DEFAULT_REQUESTED_OUTPUT_TOKENS = 1_024;
export const MIN_SAFETY_MARGIN_TOKENS = 128;
export const MAX_SAFETY_MARGIN_TOKENS = 512;
export const TRUNCATION_MARKER = "\n[... shortened to fit context limit]";

export interface TokenEstimate {
  tokens: number;
  exact: false;
  method: TokenCountMethod;
}

export interface SystemContextBlock {
  key: string;
  content: string;
  category?: "session" | "profile" | "career" | "summary" | "context";
  priority?: "essential" | "normal";
}

export interface ContextBudgetInput {
  provider: LlmProviderId;
  model: string;
  modelInfo?: ModelInfo | null;
  fallbackContextWindow?: number;
  conversation: LlmConversation;
  systemEssential?: string;
  systemContextBlocks?: SystemContextBlock[];
  preserveTrailingRefinementTurns?: boolean;
  preserveOpeningTurn?: boolean;
  desiredOutputTokens?: number;
  historyBudgetScale?: number;
}

export interface ContextBudgetSuccess {
  ok: true;
  provider: LlmProviderId;
  model: string;
  conversation: LlmConversation;
  contextWindowTokens: number;
  contextWindowSource: ContextWindowSource;
  tokenCountMethod: TokenCountMethod;
  estimatedInputTokens: number;
  availableContextTokens: number;
  reservedOutputTokens: number;
  requestedOutputTokens: number;
  safetyMarginTokens: number;
  retainedMessageCount: number;
  omittedMessageCount: number;
  historyReduced: boolean;
  truncatedSections: string[];
  warnings: string[];
  profileIncluded: boolean;
  estimatedProfileTokens: number;
  profileReducedOrOmitted: boolean;
  careerIncluded?: boolean;
  estimatedCareerTokens?: number;
  careerReducedOrOmitted?: boolean;
  summaryIncluded: boolean;
  estimatedSummaryTokens: number;
  summaryReducedOrOmitted: boolean;
}

export interface ContextBudgetFailure {
  ok: false;
  provider: LlmProviderId;
  model: string;
  errorCode: "input-exceeds-context";
  errorCategory: LlmErrorCategory;
  contextWindowTokens: number;
  contextWindowSource: ContextWindowSource;
  tokenCountMethod: TokenCountMethod;
  estimatedEssentialTokens: number;
  availableContextTokens: number;
  reservedOutputTokens: number;
  safetyMarginTokens: number;
  message: string;
}

export type ContextBudgetResult = ContextBudgetSuccess | ContextBudgetFailure;

export class ContextBudgetError extends Error {
  constructor(public readonly budget: ContextBudgetFailure) {
    super(budget.message);
    this.name = "ContextBudgetError";
  }
}

export type ProviderMessageOverhead = ProviderMessageOverheadSpec;

export function getProviderOverheadAssumptions(provider: LlmProviderId): ProviderMessageOverhead {
  return getProviderCapabilities(provider).messageOverhead;
}

/**
 * Lightweight, dependency-free heuristic token estimator.
 * Never claims exact BPE token counts; applies a conservative uncertainty
 * margin across ASCII subwords, numbers, code symbols, and multi-byte UTF-8.
 */
export function estimateTextTokens(text: string): TokenEstimate {
  if (!text) {
    return { tokens: 0, exact: false, method: "heuristic-estimate" };
  }
  const normalized = text.trim();
  if (!normalized) {
    return { tokens: 1, exact: false, method: "heuristic-estimate" };
  }

  let rawTokens = 0;
  let i = 0;
  while (i < normalized.length) {
    const code = normalized.charCodeAt(i);

    // Collapse whitespace runs
    if (code === 32 || code === 9 || code === 10 || code === 13) {
      let wsLen = 0;
      while (
        i < normalized.length &&
        (normalized.charCodeAt(i) === 32 ||
          normalized.charCodeAt(i) === 9 ||
          normalized.charCodeAt(i) === 10 ||
          normalized.charCodeAt(i) === 13)
      ) {
        if (normalized.charCodeAt(i) === 10) rawTokens += 0.35;
        wsLen += 1;
        i += 1;
      }
      rawTokens += Math.min(1.5, wsLen * 0.15);
      continue;
    }

    // ASCII alphabetic word: split long / camelCase / snakeCase subwords conservatively
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      let wordLen = 0;
      let transitions = 0;
      let prevLower = code >= 97 && code <= 122;
      while (i < normalized.length) {
        const c = normalized.charCodeAt(i);
        const isUpper = c >= 65 && c <= 90;
        const isLower = c >= 97 && c <= 122;
        if (!isUpper && !isLower) break;
        if (isUpper && prevLower) transitions += 1;
        prevLower = isLower;
        wordLen += 1;
        i += 1;
      }
      rawTokens += Math.max(1, Math.ceil(wordLen / 4.2) + transitions * 0.5);
      continue;
    }

    // Numeric sequences (digits often tokenize into 1-3 digit groups)
    if (code >= 48 && code <= 57) {
      let digits = 0;
      while (i < normalized.length && normalized.charCodeAt(i) >= 48 && normalized.charCodeAt(i) <= 57) {
        digits += 1;
        i += 1;
      }
      rawTokens += Math.max(1, Math.ceil(digits / 2.5));
      continue;
    }

    // ASCII punctuation / code symbols
    if (code < 128) {
      let syms = 0;
      while (i < normalized.length) {
        const c = normalized.charCodeAt(i);
        if (
          c >= 128 ||
          c === 32 ||
          c === 9 ||
          c === 10 ||
          c === 13 ||
          (c >= 65 && c <= 90) ||
          (c >= 97 && c <= 122) ||
          (c >= 48 && c <= 57)
        ) {
          break;
        }
        syms += 1;
        i += 1;
      }
      rawTokens += syms * 0.78;
      continue;
    }

    // Non-ASCII / Unicode (accented Latin, CJK, emoji, Cyrillic, etc.)
    let utf8Bytes = 0;
    while (i < normalized.length && normalized.charCodeAt(i) >= 128) {
      const cp = normalized.codePointAt(i) ?? 0;
      if (cp <= 0x7ff) utf8Bytes += 2;
      else if (cp <= 0xffff) utf8Bytes += 3;
      else utf8Bytes += 4;
      i += cp > 0xffff ? 2 : 1;
    }
    rawTokens += Math.max(1, utf8Bytes / 1.4);
  }

  // Apply 12% conservative buffer for BPE/SentencePiece variance
  const conservative = Math.max(1, Math.ceil(rawTokens * 1.12));
  return {
    tokens: conservative,
    exact: false,
    method: "heuristic-estimate",
  };
}

export function estimateMessageTokens(
  msg: Pick<LlmMessage, "content">,
  provider: LlmProviderId = "openai",
): TokenEstimate {
  const overhead = getProviderOverheadAssumptions(provider).perMessageTokens;
  const contentEst = estimateTextTokens(msg.content);
  return {
    tokens: overhead + contentEst.tokens,
    exact: false,
    method: "heuristic-estimate",
  };
}

export function estimateConversationTokens(
  conversation: LlmConversation,
  provider: LlmProviderId = "openai",
): TokenEstimate {
  const overhead = getProviderOverheadAssumptions(provider);
  let total = overhead.replyPrimingTokens;
  if (conversation.system.trim()) {
    total += overhead.systemWrapperTokens + estimateTextTokens(conversation.system).tokens;
  }
  for (const msg of conversation.messages) {
    if (!msg.content.trim()) continue;
    total += overhead.perMessageTokens + estimateTextTokens(msg.content).tokens;
  }
  return {
    tokens: total,
    exact: false,
    method: "heuristic-estimate",
  };
}

export function getDefaultUnknownContextWindow(provider: LlmProviderId): number {
  return getProviderCapabilities(provider).defaultFallbackContextWindow;
}

export function resolveModelContextWindow(
  provider: LlmProviderId,
  modelInfo?: ModelInfo | null,
  fallbackOverride?: number,
  modelId?: string,
): { tokens: number; source: ContextWindowSource; maxOutputTokens: number | null } {
  const rawCtx = modelInfo?.contextWindow;
  const documented =
    rawCtx === undefined || rawCtx === null
      ? getDocumentedModelContextSpec(provider, modelId ?? modelInfo?.id)
      : null;

  let tokens: number;
  let source: ContextWindowSource;

  if (
    typeof rawCtx === "number" &&
    Number.isFinite(rawCtx) &&
    Number.isInteger(rawCtx) &&
    rawCtx >= MIN_VALID_CONTEXT_WINDOW &&
    rawCtx <= MAX_VALID_CONTEXT_WINDOW
  ) {
    tokens = rawCtx;
    source = "verified";
  } else if (
    typeof fallbackOverride === "number" &&
    Number.isFinite(fallbackOverride) &&
    fallbackOverride >= MIN_VALID_CONTEXT_WINDOW &&
    fallbackOverride <= MAX_VALID_CONTEXT_WINDOW
  ) {
    tokens = Math.trunc(fallbackOverride);
    source = "estimated-fallback";
  } else if (
    documented !== null &&
    documented.contextWindow >= MIN_VALID_CONTEXT_WINDOW &&
    documented.contextWindow <= MAX_VALID_CONTEXT_WINDOW
  ) {
    tokens = documented.contextWindow;
    source = "documented-default";
  } else {
    tokens = getDefaultUnknownContextWindow(provider);
    source = "estimated-fallback";
  }

  const rawMaxOut = modelInfo?.maxOutputTokens ?? documented?.maxOutputTokens;
  const maxOutputTokens =
    typeof rawMaxOut === "number" &&
    Number.isFinite(rawMaxOut) &&
    rawMaxOut > 0 &&
    rawMaxOut < tokens
      ? Math.trunc(rawMaxOut)
      : null;

  return { tokens, source, maxOutputTokens };
}

function cleanCutIndex(text: string, maxChars: number): number {
  if (maxChars <= 0) return 0;
  if (text.length <= maxChars) return text.length;
  const floor = Math.floor(maxChars * 0.6);
  const paraIdx = text.lastIndexOf("\n", maxChars);
  if (paraIdx >= floor) return paraIdx;
  const spaceIdx = text.lastIndexOf(" ", maxChars);
  if (spaceIdx >= floor) return spaceIdx;
  return maxChars;
}

function fitTextWithinTokens(
  text: string,
  maxTokens: number,
): { text: string; truncated: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { text: "", truncated: false };
  if (estimateTextTokens(trimmed).tokens <= maxTokens) {
    return { text: trimmed, truncated: false };
  }

  const markerTokens = estimateTextTokens(TRUNCATION_MARKER).tokens;
  const targetTokens = Math.max(8, maxTokens - markerTokens);
  // Binary search clean length to fit conservatively under heuristic estimate
  let lo = 0;
  let hi = trimmed.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const slice = trimmed.slice(0, mid);
    if (estimateTextTokens(slice).tokens <= targetTokens) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const cut = cleanCutIndex(trimmed, lo);
  const candidate = `${trimmed.slice(0, cut).trimEnd()}${TRUNCATION_MARKER}`;
  if (estimateTextTokens(candidate).tokens <= maxTokens) {
    return { text: candidate, truncated: true };
  }
  const hardCut = Math.max(0, Math.floor(cut * 0.85));
  return {
    text: `${trimmed.slice(0, hardCut).trimEnd()}${TRUNCATION_MARKER}`,
    truncated: true,
  };
}

function assembleSystemText(essential: string, blocks: string[]): string {
  const parts: string[] = [];
  if (essential.trim()) parts.push(essential.trim());
  for (const b of blocks) {
    if (b.trim()) parts.push(b.trim());
  }
  return parts.join("\n\n");
}

/**
 * Pure context-budget allocator and intelligent history reducer.
 * Guarantees essential system instructions, current question, and output reserve
 * before allocating remaining capacity to mode context and chronological history.
 */
export function budgetConversation(input: ContextBudgetInput): ContextBudgetResult {
  const {
    provider,
    model,
    modelInfo,
    fallbackContextWindow,
    conversation,
    systemEssential,
    systemContextBlocks,
    preserveTrailingRefinementTurns = false,
    preserveOpeningTurn = false,
    desiredOutputTokens = DEFAULT_REQUESTED_OUTPUT_TOKENS,
    historyBudgetScale = 1,
  } = input;

  const {
    tokens: contextWindowTokens,
    source: contextWindowSource,
    maxOutputTokens: modelMaxOutput,
  } = resolveModelContextWindow(provider, modelInfo, fallbackContextWindow, model);

  const overhead = getProviderOverheadAssumptions(provider);
  const safetyMarginTokens = Math.min(
    MAX_SAFETY_MARGIN_TOKENS,
    Math.max(MIN_SAFETY_MARGIN_TOKENS, Math.round(contextWindowTokens * 0.05)),
  );

  const normalizedDesiredOutput = Math.max(1, Math.trunc(desiredOutputTokens));
  const modelOutputCap = modelMaxOutput ?? normalizedDesiredOutput;
  const reservedOutputTokens = Math.max(
    1,
    Math.min(
      normalizedDesiredOutput,
      modelOutputCap,
      Math.floor(contextWindowTokens * 0.5),
    ),
  );

  const availableInputTokens = contextWindowTokens - reservedOutputTokens - safetyMarginTokens;

  const nonEmptyMessages = conversation.messages
    .map((m) => ({ role: m.role, content: m.content.trim() }))
    .filter((m) => m.content.length > 0);

  const essentialText = (systemEssential ?? conversation.system).trim();
  const contextBlocks: SystemContextBlock[] = (systemContextBlocks ?? [])
    .map((b) => ({ key: b.key, content: b.content.trim(), category: b.category }))
    .filter((b) => b.content.length > 0);

  // Separate pinned trailing turns (current question, plus optional refinement pair) from reducible history
  let historyPool: LlmMessage[];
  let pinnedMessages: LlmMessage[];
  let pinnedRefinementAssistantIdx: number | null = null;

  if (preserveTrailingRefinementTurns && nonEmptyMessages.length >= 3) {
    historyPool = nonEmptyMessages.slice(0, -3);
    pinnedMessages = nonEmptyMessages.slice(-3);
    if (pinnedMessages[1]?.role === "assistant") {
      pinnedRefinementAssistantIdx = 1;
    }
  } else if (nonEmptyMessages.length >= 1) {
    historyPool = nonEmptyMessages.slice(0, -1);
    pinnedMessages = nonEmptyMessages.slice(-1);
  } else {
    historyPool = [];
    pinnedMessages = [];
  }

  // Cost of essential system prompt + required core question turns (excluding trimmable refinement assistant if needed)
  const mandatoryPinnedMessages =
    pinnedRefinementAssistantIdx !== null
      ? pinnedMessages.filter((_, idx) => idx !== pinnedRefinementAssistantIdx)
      : pinnedMessages;

  const essentialSysCost = essentialText
    ? overhead.systemWrapperTokens + estimateTextTokens(essentialText).tokens
    : 0;
  const mandatoryPinnedCost = mandatoryPinnedMessages.reduce(
    (sum, m) => sum + estimateMessageTokens(m, provider).tokens,
    0,
  );
  const minimumRequiredInput =
    overhead.replyPrimingTokens + essentialSysCost + mandatoryPinnedCost;

  if (availableInputTokens <= 0 || minimumRequiredInput > availableInputTokens) {
    return {
      ok: false,
      provider,
      model,
      errorCode: "input-exceeds-context",
      errorCategory: "context-length",
      contextWindowTokens,
      contextWindowSource,
      tokenCountMethod: "heuristic-estimate",
      estimatedEssentialTokens: minimumRequiredInput,
      availableContextTokens: Math.max(0, availableInputTokens),
      reservedOutputTokens,
      safetyMarginTokens,
      message: `Current question and core instructions (~${minimumRequiredInput.toLocaleString()} est. tokens) exceed ${model || provider}'s available input budget (${Math.max(0, availableInputTokens).toLocaleString()} tokens). Shorten your question or switch to a larger-context model.`,
    };
  }

  let remainingTokens = availableInputTokens - minimumRequiredInput;
  const truncatedSections: string[] = [];
  const warnings: string[] = [];

  if (contextWindowSource === "estimated-fallback") {
    warnings.push(
      `Using conservative fallback context window estimate (${contextWindowTokens.toLocaleString()} tokens) for ${model || provider}.`,
    );
  }

  // Fit previous assistant answer inside pinned refinement sequence (if applicable)
  const finalPinnedMessages = pinnedMessages.map((m) => ({ ...m }));
  if (pinnedRefinementAssistantIdx !== null) {
    const prevMsg = finalPinnedMessages[pinnedRefinementAssistantIdx];
    const fullCost = estimateMessageTokens(prevMsg, provider).tokens;
    if (fullCost <= remainingTokens) {
      remainingTokens -= fullCost;
    } else if (remainingTokens >= overhead.perMessageTokens + 24) {
      const contentBudget = remainingTokens - overhead.perMessageTokens;
      const fitted = fitTextWithinTokens(prevMsg.content, contentBudget);
      finalPinnedMessages[pinnedRefinementAssistantIdx] = {
        role: prevMsg.role,
        content: fitted.text,
      };
      remainingTokens -= estimateMessageTokens(finalPinnedMessages[pinnedRefinementAssistantIdx], provider).tokens;
      truncatedSections.push("refinement:previous-answer");
      warnings.push("Previous answer was shortened to fit within model context limits.");
    } else {
      // Cannot fit assistant turn without violating output reserve; remove it safely
      finalPinnedMessages.splice(pinnedRefinementAssistantIdx, 1);
      truncatedSections.push("refinement:previous-answer");
      warnings.push("Previous answer omitted because model context window is too small.");
    }
  }

  // Compute how much recent history wants so context blocks don't starve active turns when both exist
  const historyTotalNeed = historyPool.reduce(
    (sum, m) => sum + estimateMessageTokens(m, provider).tokens,
    0,
  );
  const clampedScale = Math.max(0, Math.min(1, historyBudgetScale));
  const reservedForHistory =
    clampedScale > 0 && historyPool.length > 0
      ? Math.min(
          Math.floor(historyTotalNeed * clampedScale),
          Math.floor(remainingTokens * 0.35),
        )
      : 0;

  let contextAllocationBudget = Math.max(0, remainingTokens - reservedForHistory);
  const essentialContextBlocks = contextBlocks.filter(
    (b) => b.category !== "summary" && b.priority === "essential",
  );
  const normalContextBlocks = contextBlocks.filter(
    (b) => b.category !== "summary" && b.priority !== "essential",
  );
  const summaryContextBlocks = contextBlocks.filter((b) => b.category === "summary");
  const orderedContextBlocks = [
    ...essentialContextBlocks,
    ...normalContextBlocks,
    ...summaryContextBlocks,
  ];

  const summaryBlockNeed = orderedContextBlocks
    .filter((b) => b.category === "summary")
    .reduce((sum, b) => sum + estimateTextTokens(b.content).tokens + 2, 0);
  const lastSummaryIdx = orderedContextBlocks.reduce(
    (last, b, idx) => (b.category === "summary" ? idx : last),
    -1,
  );
  const hasPrecedingBlocksAndSummary =
    summaryBlockNeed > 0 &&
    orderedContextBlocks.some((b, idx) => idx < lastSummaryIdx && b.category !== "summary");
  // Protect rolling summary against session, profile, and career context without reserving unused tokens.
  let pendingSummaryReserve = hasPrecedingBlocksAndSummary
    ? Math.min(summaryBlockNeed, Math.floor(contextAllocationBudget * 0.35))
    : 0;

  const retainedContextStrings: string[] = [];
  let currentSysText = essentialText;
  let currentSysTokens = currentSysText ? estimateTextTokens(currentSysText).tokens : 0;
  let profileIncluded = false;
  let estimatedProfileTokens = 0;
  let profileReducedOrOmitted = false;
  let careerIncluded = false;
  let estimatedCareerTokens = 0;
  let careerReducedOrOmitted = false;
  let summaryIncluded = false;
  let estimatedSummaryTokens = 0;
  let summaryReducedOrOmitted = false;

  for (let idx = 0; idx < orderedContextBlocks.length; idx++) {
    const block = orderedContextBlocks[idx];
    const isProfile = block.category === "profile";
    const isCareer = block.category === "career";
    const isSummary = block.category === "summary";
    const isEssentialBlock = block.priority === "essential";
    if (isSummary && idx >= lastSummaryIdx) {
      pendingSummaryReserve = 0;
    }
    const availableForBlock =
      !isSummary && idx < lastSummaryIdx
        ? Math.max(0, contextAllocationBudget - pendingSummaryReserve)
        : contextAllocationBudget;
    const blockLabel = isSummary
      ? "conversation summary"
      : isCareer
        ? "career memory"
        : block.key.replace(/^profile:|^session:|^summary:|^career:/, "");
    if (availableForBlock <= 0) {
      truncatedSections.push(`context:${block.key}`);
      warnings.push(`Omitted saved ${blockLabel} context to fit within model limits.`);
      if (isProfile) profileReducedOrOmitted = true;
      if (isCareer) careerReducedOrOmitted = true;
      if (isSummary) summaryReducedOrOmitted = true;
      continue;
    }
    const withFull = assembleSystemText(essentialText, [...retainedContextStrings, block.content]);
    const fullDelta = estimateTextTokens(withFull).tokens - currentSysTokens;
    const minSliceThreshold = isEssentialBlock ? 20 : 48;
    if (fullDelta <= availableForBlock) {
      retainedContextStrings.push(block.content);
      currentSysText = withFull;
      currentSysTokens += fullDelta;
      contextAllocationBudget -= fullDelta;
      remainingTokens -= fullDelta;
      if (isProfile) {
        profileIncluded = true;
        estimatedProfileTokens += Math.max(0, fullDelta);
      }
      if (isCareer) {
        careerIncluded = true;
        estimatedCareerTokens += Math.max(0, fullDelta);
      }
      if (isSummary) {
        summaryIncluded = true;
        estimatedSummaryTokens += Math.max(0, fullDelta);
      }
    } else if (availableForBlock >= minSliceThreshold) {
      // Leave small 2-token margin for "\n\n" join variance
      const fitted = fitTextWithinTokens(block.content, Math.max(8, availableForBlock - 2));
      if (fitted.text) {
        const withFitted = assembleSystemText(essentialText, [...retainedContextStrings, fitted.text]);
        const fittedDelta = estimateTextTokens(withFitted).tokens - currentSysTokens;
        if (fittedDelta <= availableForBlock) {
          retainedContextStrings.push(fitted.text);
          currentSysText = withFitted;
          currentSysTokens += fittedDelta;
          contextAllocationBudget -= fittedDelta;
          remainingTokens -= fittedDelta;
          if (isProfile) {
            profileIncluded = true;
            estimatedProfileTokens += Math.max(0, fittedDelta);
          }
          if (isCareer) {
            careerIncluded = true;
            estimatedCareerTokens += Math.max(0, fittedDelta);
          }
          if (isSummary) {
            summaryIncluded = true;
            estimatedSummaryTokens += Math.max(0, fittedDelta);
          }
        }
      }
      truncatedSections.push(`context:${block.key}`);
      warnings.push(`Shortened saved ${blockLabel} context to stay within model limits.`);
      if (isProfile) profileReducedOrOmitted = true;
      if (isCareer) careerReducedOrOmitted = true;
      if (isSummary) summaryReducedOrOmitted = true;
    } else {
      truncatedSections.push(`context:${block.key}`);
      warnings.push(`Omitted saved ${blockLabel} context to stay within model limits.`);
      if (isProfile) profileReducedOrOmitted = true;
      if (isCareer) careerReducedOrOmitted = true;
      if (isSummary) summaryReducedOrOmitted = true;
    }
  }

  // Recompute system text and verify exact remaining headroom for history
  const finalSystem = assembleSystemText(essentialText, retainedContextStrings);
  const actualSystemCost = finalSystem
    ? overhead.systemWrapperTokens + estimateTextTokens(finalSystem).tokens
    : 0;
  const pinnedTotalCost = finalPinnedMessages.reduce(
    (sum, m) => sum + estimateMessageTokens(m, provider).tokens,
    0,
  );
  const totalSlackForHistory = Math.max(
    0,
    availableInputTokens - overhead.replyPrimingTokens - actualSystemCost - pinnedTotalCost,
  );
  let historyBudget =
    clampedScale < 1
      ? Math.floor(totalSlackForHistory * clampedScale)
      : totalSlackForHistory;

  // Select newest chronological history turns first, while preserving a compact opening goal anchor when flagged.
  const retainedFromTail: LlmMessage[] = [];
  let oldestRetainedOriginalIdx = historyPool.length;
  let retainedOpeningAnchor = false;

  const packTailContiguously = (endIdx: number, minIdx: number, budget: number): {
    items: LlmMessage[];
    remainingBudget: number;
    oldestIdx: number;
  } => {
    const items: LlmMessage[] = [];
    let rem = budget;
    let oldestIdx = endIdx + 1;
    for (let i = endIdx; i >= minIdx; i--) {
      const turn = historyPool[i];
      const turnCost = estimateMessageTokens(turn, provider).tokens;
      if (turnCost <= rem) {
        items.unshift(turn);
        rem -= turnCost;
        oldestIdx = i;
      } else {
        // Stop on first turn that doesn't fit so newer chronological continuity never skips over gaps.
        break;
      }
    }
    return { items, remainingBudget: rem, oldestIdx };
  };

  if (preserveOpeningTurn && historyPool.length > 1) {
    const openingTurn = historyPool[0];
    const openingCost = estimateMessageTokens(openingTurn, provider).tokens;
    const maxAnchorShare = Math.min(240, Math.floor(historyBudget * 0.3));
    const tailCount = historyPool.length - 1;
    let usedAnchorFirst = false;

    if (openingCost <= maxAnchorShare) {
      const withReserve = packTailContiguously(
        historyPool.length - 1,
        1,
        Math.max(0, historyBudget - openingCost),
      );
      // Keep the opening anchor only if at least two recent turns (or all tail turns) still fit.
      if (withReserve.items.length >= Math.min(2, tailCount)) {
        retainedFromTail.push(openingTurn, ...withReserve.items);
        historyBudget = withReserve.remainingBudget;
        oldestRetainedOriginalIdx = withReserve.oldestIdx === 1 ? 0 : withReserve.oldestIdx;
        retainedOpeningAnchor = true;
        usedAnchorFirst = true;
      }
    }

    if (!usedAnchorFirst) {
      const fullTail = packTailContiguously(historyPool.length - 1, 1, historyBudget);
      retainedFromTail.push(...fullTail.items);
      historyBudget = fullTail.remainingBudget;
      oldestRetainedOriginalIdx = fullTail.oldestIdx;
      // Opportunistically include opening anchor only if tail already fit with room to spare.
      if (oldestRetainedOriginalIdx === 1 && openingCost <= historyBudget) {
        retainedFromTail.unshift(openingTurn);
        historyBudget -= openingCost;
        oldestRetainedOriginalIdx = 0;
        retainedOpeningAnchor = true;
      }
    }
  } else {
    const packed = packTailContiguously(historyPool.length - 1, 0, historyBudget);
    retainedFromTail.push(...packed.items);
    historyBudget = packed.remainingBudget;
    oldestRetainedOriginalIdx = packed.oldestIdx;
  }

  // Avoid orphaned assistant answer when its preceding user question was omitted
  if (retainedOpeningAnchor && retainedFromTail.length > 1) {
    // Anchor at index 0 has role "user"; ensure newest tail after an elided gap does not start with an orphaned assistant answer.
    if (oldestRetainedOriginalIdx > 1 && retainedFromTail[1].role === "assistant") {
      const dropped = retainedFromTail.splice(1, 1)[0];
      historyBudget += estimateMessageTokens(dropped, provider).tokens;
    }
  } else if (
    retainedFromTail.length > 0 &&
    retainedFromTail[0].role === "assistant" &&
    oldestRetainedOriginalIdx > 0
  ) {
    const dropped = retainedFromTail.shift()!;
    historyBudget += estimateMessageTokens(dropped, provider).tokens;
    oldestRetainedOriginalIdx += 1;
  }

  // If no history turn fit whole, consider cleanly shortening the single newest non-assistant turn if useful space exists
  if (
    retainedFromTail.length === 0 &&
    historyPool.length > 0 &&
    clampedScale > 0 &&
    historyBudget >= overhead.perMessageTokens + 96
  ) {
    const latestTurn = historyPool[historyPool.length - 1];
    if (latestTurn.role === "user") {
      const fitted = fitTextWithinTokens(
        latestTurn.content,
        historyBudget - overhead.perMessageTokens,
      );
      if (fitted.text) {
        retainedFromTail.push({ role: latestTurn.role, content: fitted.text });
        truncatedSections.push("history:latest-turn");
      }
    }
  }

  const finalMessages: LlmMessage[] = [...retainedFromTail, ...finalPinnedMessages];
  const budgetedConversation: LlmConversation = {
    system: finalSystem,
    messages: finalMessages,
  };

  const finalInputEstimate = estimateConversationTokens(budgetedConversation, provider).tokens;
  const maxRemainingOutput = Math.max(
    1,
    contextWindowTokens - finalInputEstimate - safetyMarginTokens,
  );
  const requestedOutputTokens = Math.max(
    1,
    Math.min(reservedOutputTokens, modelOutputCap, maxRemainingOutput),
  );

  const omittedMessageCount = Math.max(0, historyPool.length - retainedFromTail.length);
  const historyReduced = omittedMessageCount > 0 || truncatedSections.some((s) => s.startsWith("history:"));

  if (historyReduced) {
    warnings.push(
      `Reduced conversation history (${omittedMessageCount} older ${omittedMessageCount === 1 ? "turn" : "turns"} omitted) to preserve system instructions, current question, and output reserve.`,
    );
  }

  return {
    ok: true,
    provider,
    model,
    conversation: budgetedConversation,
    contextWindowTokens,
    contextWindowSource,
    tokenCountMethod: "heuristic-estimate",
    estimatedInputTokens: finalInputEstimate,
    availableContextTokens: availableInputTokens,
    reservedOutputTokens,
    requestedOutputTokens,
    safetyMarginTokens,
    retainedMessageCount: finalMessages.length,
    omittedMessageCount,
    historyReduced,
    truncatedSections,
    warnings,
    profileIncluded,
    estimatedProfileTokens,
    profileReducedOrOmitted,
    careerIncluded,
    estimatedCareerTokens,
    careerReducedOrOmitted,
    summaryIncluded,
    estimatedSummaryTokens,
    summaryReducedOrOmitted,
  };
}

/**
 * Executes an LLM attempt under pre-flight context budgeting and allows at most
 * one controlled retry with a reduced history budget if the provider still reports
 * a context-length error before any output has been emitted.
 */
export async function executeWithContextBudgetRetry<T>(opts: {
  initialInput: ContextBudgetInput;
  runAttempt: (budget: ContextBudgetSuccess, retryIndex: number) => Promise<T>;
  classifyError: (err: unknown) => LlmErrorCategory;
  hasStreamedOutput: () => boolean;
  isSessionValid?: () => boolean;
  signal: AbortSignal;
}): Promise<{ result: T; finalBudget: ContextBudgetSuccess; budgetRetries: number }> {
  if (opts.signal.aborted || (opts.isSessionValid && !opts.isSessionValid())) {
    throw new DOMException("Session invalidated", "AbortError");
  }

  const firstBudget = budgetConversation(opts.initialInput);
  if (!firstBudget.ok) {
    throw new ContextBudgetError(firstBudget);
  }

  try {
    const result = await opts.runAttempt(firstBudget, 0);
    return { result, finalBudget: firstBudget, budgetRetries: 0 };
  } catch (err) {
    if (
      opts.signal.aborted ||
      (opts.isSessionValid && !opts.isSessionValid()) ||
      opts.hasStreamedOutput() ||
      opts.classifyError(err) !== "context-length"
    ) {
      throw err;
    }

    // Build tighter single-retry budget: shrink history to 0-25% and tighten fallback window if unverified
    const nextFallbackWindow =
      firstBudget.contextWindowSource === "estimated-fallback"
        ? Math.max(MIN_VALID_CONTEXT_WINDOW, Math.floor(firstBudget.contextWindowTokens * 0.6))
        : opts.initialInput.fallbackContextWindow;

    const firstAttemptScale = opts.initialInput.historyBudgetScale ?? 1;
    const retryScale = firstAttemptScale > 0.25 ? 0.25 : 0;

    const retryBudget = budgetConversation({
      ...opts.initialInput,
      fallbackContextWindow: nextFallbackWindow,
      historyBudgetScale: retryScale,
    });

    if (opts.signal.aborted || (opts.isSessionValid && !opts.isSessionValid())) {
      throw err;
    }

    if (!retryBudget.ok || retryBudget.estimatedInputTokens >= firstBudget.estimatedInputTokens) {
      // Try one final zero-history reduction if retry still didn't shrink enough
      const minimalRetry = budgetConversation({
        ...opts.initialInput,
        fallbackContextWindow: nextFallbackWindow,
        historyBudgetScale: 0,
      });
      if (!minimalRetry.ok || minimalRetry.estimatedInputTokens >= firstBudget.estimatedInputTokens) {
        throw err;
      }
      const result = await opts.runAttempt(minimalRetry, 1);
      return { result, finalBudget: minimalRetry, budgetRetries: 1 };
    }

    const result = await opts.runAttempt(retryBudget, 1);
    return { result, finalBudget: retryBudget, budgetRetries: 1 };
  }
}
