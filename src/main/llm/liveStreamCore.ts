import type {
  LiveContextDeliveryStatus,
  LlmProviderId,
  LlmRequest,
  ModelInfo,
  Settings,
} from "@shared/types";
import type { CareerProfileUnion } from "../../shared/career";
import { CategorizedStreamError, classifyProviderError } from "../../shared/feedback";
import { evaluateLiveExternalConsent } from "../../shared/liveInterviewContext";
import { getProviderSelectedModel } from "../../shared/providers";
import {
  ContextBudgetError,
  type ContextBudgetSuccess,
  DEFAULT_REQUESTED_OUTPUT_TOKENS,
  executeWithContextBudgetRetry,
} from "./budget";
import { buildConversationWithSegments, type BuiltConversationSegments } from "./prompt";

export interface LiveStreamExecutionMeta {
  built: BuiltConversationSegments;
  careerPresent: boolean;
  sourceCvVersionId?: string;
  profileFieldCount: number;
  profilePresent: boolean;
  summaryPresent: boolean;
  summaryCoveredTurns: number;
}

/**
 * Enforces external AI consent, builds the capability-aware conversation, and runs
 * context budgeting + retry against a caller-supplied streaming transport.
 */
export async function executeLiveAnswerStream<T>(opts: {
  settings: Settings;
  req: LlmRequest;
  careerProfile: CareerProfileUnion | null;
  cachedModelInfo?: ModelInfo | null;
  maxOutputTokensCap: number;
  callerSignal: AbortSignal;
  isSessionValid?: () => boolean;
  hasStreamedOutput: () => boolean;
  onBudgetError?: (
    err: ContextBudgetError,
    meta: LiveStreamExecutionMeta,
  ) => void;
  runAttempt: (
    budget: ContextBudgetSuccess,
    retryIndex: number,
    meta: LiveStreamExecutionMeta,
  ) => Promise<T>;
}): Promise<{
  result: T;
  contextStatus: LiveContextDeliveryStatus;
  provider: LlmProviderId;
  model: string;
}> {
  const { settings, req, careerProfile } = opts;
  const provider = settings.llm.provider;
  const model = getProviderSelectedModel(settings.llm, provider);

  const consent = evaluateLiveExternalConsent(settings, careerProfile, req);
  if (consent.action === "block") {
    throw new CategorizedStreamError(consent.message, "consent-required");
  }

  const built = buildConversationWithSegments(settings, req, {
    careerProfile,
    careerAccess:
      consent.action === "strip-career"
        ? { allowed: false, excludedReason: consent.reason }
        : { allowed: true },
  });

  const profileFieldCount = built.systemSegments.contextBlocks.filter(
    (b) => b.category === "profile",
  ).length;
  const profilePresent = profileFieldCount > 0;
  const careerPresent = built.systemSegments.contextBlocks.some((b) => b.category === "career");
  const sourceCvVersionId =
    built.resolvedSourceCvVersionId ?? req.sessionContext?.sourceCvVersionId;
  const summaryPresent = Boolean(req.rollingSummary);
  const summaryCoveredTurns = req.rollingSummary?.coveredTurnCount ?? 0;

  const meta: LiveStreamExecutionMeta = {
    built,
    careerPresent,
    sourceCvVersionId,
    profileFieldCount,
    profilePresent,
    summaryPresent,
    summaryCoveredTurns,
  };

  try {
    const outcome = await executeWithContextBudgetRetry({
      initialInput: {
        provider,
        model,
        modelInfo: opts.cachedModelInfo ?? null,
        conversation: built.conversation,
        systemEssential: built.systemSegments.essential,
        systemContextBlocks: built.systemSegments.contextBlocks,
        preserveTrailingRefinementTurns: built.preserveTrailingRefinementTurns,
        preserveOpeningTurn: built.preserveOpeningTurn,
        desiredOutputTokens:
          opts.maxOutputTokensCap > 0
            ? Math.trunc(opts.maxOutputTokensCap)
            : DEFAULT_REQUESTED_OUTPUT_TOKENS,
      },
      runAttempt: (budget, retryIndex) => opts.runAttempt(budget, retryIndex, meta),
      classifyError: (err) =>
        err instanceof CategorizedStreamError
          ? err.category
          : classifyProviderError(err),
      hasStreamedOutput: opts.hasStreamedOutput,
      isSessionValid: opts.isSessionValid,
      signal: opts.callerSignal,
    });

    const finalBudget = outcome.finalBudget;
    const ledger = built.contextLedgerMeta;
    const combinedTruncated = Array.from(
      new Set([...ledger.selectionTruncatedSections, ...finalBudget.truncatedSections]),
    );
    const warnings = [...finalBudget.warnings];
    if (ledger.careerExcludedReason === "external-consent-disabled") {
      warnings.push(
        "Career Memory was withheld from this cloud request because external AI processing is disabled in Settings.",
      );
    }

    return {
      result: outcome.result,
      provider,
      model,
      contextStatus: {
        mode: ledger.mode,
        liveSnapshotActive: ledger.liveSnapshotActive,
        careerContextRequested: ledger.careerContextRequested,
        careerContextAttached:
          ledger.careerContextAttached && Boolean(finalBudget.careerIncluded),
        ...(ledger.cvVersionName ? { cvVersionName: ledger.cvVersionName } : {}),
        ...(ledger.roleTitle ? { roleTitle: ledger.roleTitle } : {}),
        truncatedSections: combinedTruncated,
        careerReducedOrOmitted:
          Boolean(finalBudget.careerReducedOrOmitted) ||
          ledger.selectionTruncatedSections.length > 0,
        summaryIncluded: finalBudget.summaryIncluded,
        ...(ledger.careerExcludedReason
          ? { careerExcludedReason: ledger.careerExcludedReason }
          : {}),
        warnings,
      },
    };
  } catch (err) {
    if (err instanceof ContextBudgetError) {
      opts.onBudgetError?.(err, meta);
    }
    throw err;
  }
}
