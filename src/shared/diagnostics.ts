import type {
  BenchmarkProviderResult,
  LlmProviderId,
  ModelDiscoveryResult,
  ProviderHealthRecord,
  ProviderHealthStatus,
  ProviderPerformanceSummary,
  RequestMetricRecord,
  TestConnectionResult,
} from "./types";

export const MAX_REQUEST_HISTORY = 100;
export const MAX_BENCHMARK_HISTORY = 15;
export const BENCHMARK_MAX_OUTPUT_TOKENS = 160;
export const BENCHMARK_CONTROLLED_PROMPT =
  "Provide three concise bullet points explaining how to debug high API latency in a production Node.js service.";

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function nonNegativeIntOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

/**
 * Computes generated output tokens per second cleanly from measured generation duration
 * (`first token -> completion`). Returns null when either value is missing or non-positive.
 */
export function calculateTokensPerSecond(
  outputTokens: number | null | undefined,
  generationDurationMs: number | null | undefined,
): number | null {
  if (
    typeof outputTokens !== "number" ||
    !Number.isFinite(outputTokens) ||
    outputTokens <= 0 ||
    typeof generationDurationMs !== "number" ||
    !Number.isFinite(generationDurationMs) ||
    generationDurationMs <= 0
  ) {
    return null;
  }
  return Math.round((outputTokens / (generationDurationMs / 1000)) * 10) / 10;
}

/**
 * Whitelists strictly operational metadata fields so diagnostics history can never store
 * prompts, transcripts, generated answers, API keys, or HTTP headers.
 */
export function sanitizeRequestMetric(raw: RequestMetricRecord): RequestMetricRecord {
  const contextWindowTokens = finiteOrNull(raw.contextWindowTokens);
  const contextWindowSource =
    raw.contextWindowSource === "verified" ||
    raw.contextWindowSource === "documented-default" ||
    raw.contextWindowSource === "estimated-fallback"
      ? raw.contextWindowSource
      : undefined;
  const estimatedInputTokens = finiteOrNull(raw.estimatedInputTokens);
  const reservedOutputTokens = finiteOrNull(raw.reservedOutputTokens);
  const requestedOutputTokens = finiteOrNull(raw.requestedOutputTokens);
  const retainedMessageCount = nonNegativeIntOrUndefined(raw.retainedMessageCount);
  const omittedMessageCount = nonNegativeIntOrUndefined(raw.omittedMessageCount);
  const historyReduced = typeof raw.historyReduced === "boolean" ? raw.historyReduced : undefined;
  const budgetRetries = nonNegativeIntOrUndefined(raw.budgetRetries);
  const profilePresent = typeof raw.profilePresent === "boolean" ? raw.profilePresent : undefined;
  const profileFieldCount = nonNegativeIntOrUndefined(raw.profileFieldCount);
  const profileIncluded = typeof raw.profileIncluded === "boolean" ? raw.profileIncluded : undefined;
  const estimatedProfileTokens = finiteOrNull(raw.estimatedProfileTokens);
  const profileReducedOrOmitted =
    typeof raw.profileReducedOrOmitted === "boolean" ? raw.profileReducedOrOmitted : undefined;
  const careerPresent = typeof raw.careerPresent === "boolean" ? raw.careerPresent : undefined;
  const careerIncluded = typeof raw.careerIncluded === "boolean" ? raw.careerIncluded : undefined;
  const estimatedCareerTokens = finiteOrNull(raw.estimatedCareerTokens);
  const careerReducedOrOmitted =
    typeof raw.careerReducedOrOmitted === "boolean" ? raw.careerReducedOrOmitted : undefined;
  const sourceCvVersionId =
    typeof raw.sourceCvVersionId === "string" && raw.sourceCvVersionId.trim()
      ? raw.sourceCvVersionId.trim().replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 80) || undefined
      : undefined;
  const summaryPresent = typeof raw.summaryPresent === "boolean" ? raw.summaryPresent : undefined;
  const summaryIncluded = typeof raw.summaryIncluded === "boolean" ? raw.summaryIncluded : undefined;
  const summaryCoveredTurns = nonNegativeIntOrUndefined(raw.summaryCoveredTurns);
  const estimatedSummaryTokens = finiteOrNull(raw.estimatedSummaryTokens);
  const summaryReducedOrOmitted =
    typeof raw.summaryReducedOrOmitted === "boolean" ? raw.summaryReducedOrOmitted : undefined;
  const chunkCount = nonNegativeIntOrUndefined(raw.chunkCount);
  const reasoningChunkCount = nonNegativeIntOrUndefined(raw.reasoningChunkCount);
  const reasoningTokens =
    raw.reasoningTokens === null ? null : finiteOrNull(raw.reasoningTokens);
  const finishReason =
    typeof raw.finishReason === "string" && raw.finishReason.trim()
      ? raw.finishReason.trim().slice(0, 40)
      : raw.finishReason === null
        ? null
        : undefined;
  const retryCount = nonNegativeIntOrUndefined(raw.retryCount);
  const timeoutPhase =
    raw.timeoutPhase === "connect" ||
    raw.timeoutPhase === "first-token" ||
    raw.timeoutPhase === "reasoning" ||
    raw.timeoutPhase === "idle" ||
    raw.timeoutPhase === "total"
      ? raw.timeoutPhase
      : raw.timeoutPhase === null
        ? null
        : undefined;
  const httpStatus =
    typeof raw.httpStatus === "number" && Number.isInteger(raw.httpStatus) && raw.httpStatus >= 100 && raw.httpStatus <= 599
      ? raw.httpStatus
      : raw.httpStatus === null
        ? null
        : undefined;
  const providerErrorCode =
    typeof raw.providerErrorCode === "string" && raw.providerErrorCode.trim()
      ? raw.providerErrorCode.trim().slice(0, 64)
      : raw.providerErrorCode === null
        ? null
        : undefined;
  const reasoningMode =
    raw.reasoningMode === "disabled" ||
    raw.reasoningMode === "budgeted" ||
    raw.reasoningMode === "default" ||
    raw.reasoningMode === "fallback-disabled"
      ? raw.reasoningMode
      : undefined;

  return {
    id: String(raw.id).slice(0, 128),
    kind:
      raw.kind === "benchmark" || raw.kind === "career" || raw.kind === "summary"
        ? raw.kind
        : "live",
    provider: raw.provider,
    model: String(raw.model || "").slice(0, 256),
    dispatchedAt: Number.isFinite(raw.dispatchedAt) ? raw.dispatchedAt : Date.now(),
    connectionSetupMs: finiteOrNull(raw.connectionSetupMs),
    timeToFirstByteMs: finiteOrNull(raw.timeToFirstByteMs),
    timeToFirstTokenMs: finiteOrNull(raw.timeToFirstTokenMs),
    generationDurationMs: finiteOrNull(raw.generationDurationMs),
    totalDurationMs: finiteOrNull(raw.totalDurationMs) ?? 0,
    inputTokens: finiteOrNull(raw.inputTokens),
    outputTokens: finiteOrNull(raw.outputTokens),
    tokensPerSecond: finiteOrNull(raw.tokensPerSecond),
    status: raw.status,
    errorCategory: raw.errorCategory ?? null,
    errorMessage: raw.errorMessage ? String(raw.errorMessage).slice(0, 240) : null,
    ...(contextWindowTokens !== null ? { contextWindowTokens } : {}),
    ...(contextWindowSource !== undefined ? { contextWindowSource } : {}),
    ...(estimatedInputTokens !== null ? { estimatedInputTokens } : {}),
    ...(reservedOutputTokens !== null ? { reservedOutputTokens } : {}),
    ...(requestedOutputTokens !== null ? { requestedOutputTokens } : {}),
    ...(retainedMessageCount !== undefined ? { retainedMessageCount } : {}),
    ...(omittedMessageCount !== undefined ? { omittedMessageCount } : {}),
    ...(historyReduced !== undefined ? { historyReduced } : {}),
    ...(budgetRetries !== undefined ? { budgetRetries } : {}),
    ...(profilePresent !== undefined ? { profilePresent } : {}),
    ...(profileFieldCount !== undefined ? { profileFieldCount } : {}),
    ...(profileIncluded !== undefined ? { profileIncluded } : {}),
    ...(estimatedProfileTokens !== null ? { estimatedProfileTokens } : {}),
    ...(profileReducedOrOmitted !== undefined ? { profileReducedOrOmitted } : {}),
    ...(careerPresent !== undefined ? { careerPresent } : {}),
    ...(careerIncluded !== undefined ? { careerIncluded } : {}),
    ...(estimatedCareerTokens !== null ? { estimatedCareerTokens } : {}),
    ...(careerReducedOrOmitted !== undefined ? { careerReducedOrOmitted } : {}),
    ...(sourceCvVersionId !== undefined ? { sourceCvVersionId } : {}),
    ...(summaryPresent !== undefined ? { summaryPresent } : {}),
    ...(summaryIncluded !== undefined ? { summaryIncluded } : {}),
    ...(summaryCoveredTurns !== undefined ? { summaryCoveredTurns } : {}),
    ...(estimatedSummaryTokens !== null ? { estimatedSummaryTokens } : {}),
    ...(summaryReducedOrOmitted !== undefined ? { summaryReducedOrOmitted } : {}),
    ...(chunkCount !== undefined ? { chunkCount } : {}),
    ...(reasoningChunkCount !== undefined ? { reasoningChunkCount } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(finishReason !== undefined ? { finishReason } : {}),
    ...(retryCount !== undefined ? { retryCount } : {}),
    ...(timeoutPhase !== undefined ? { timeoutPhase } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(providerErrorCode !== undefined ? { providerErrorCode } : {}),
    ...(reasoningMode !== undefined ? { reasoningMode } : {}),
  };
}

export function appendRequestMetric(
  history: RequestMetricRecord[],
  record: RequestMetricRecord,
): RequestMetricRecord[] {
  const clean = sanitizeRequestMetric(record);
  return [clean, ...history].slice(0, MAX_REQUEST_HISTORY);
}

export function averageNullable(values: (number | null | undefined)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      sum += v;
      count += 1;
    }
  }
  return count > 0 ? Math.round((sum / count) * 10) / 10 : null;
}

export function summarizeRequestWindow(
  records: RequestMetricRecord[],
  provider: LlmProviderId | "all",
  windowSize: 10 | 50 | 100,
): ProviderPerformanceSummary {
  const scoped =
    provider === "all" ? records.slice(0, windowSize) : records.filter((r) => r.provider === provider).slice(0, windowSize);

  let successCount = 0;
  let failureCount = 0;
  let timeoutCount = 0;
  let cancelledCount = 0;

  for (const r of scoped) {
    if (r.status === "success") successCount += 1;
    else if (r.status === "timeout") {
      timeoutCount += 1;
      failureCount += 1;
    } else if (r.status === "failure") {
      failureCount += 1;
    } else if (r.status === "cancelled") {
      cancelledCount += 1;
    }
  }

  const settled = successCount + failureCount;
  const successful = scoped.filter((r) => r.status === "success");

  return {
    provider,
    windowSize,
    requestCount: scoped.length,
    successCount,
    failureCount,
    timeoutCount,
    cancelledCount,
    successRatePct: settled > 0 ? Math.round((successCount / settled) * 1000) / 10 : null,
    avgTimeToFirstByteMs: averageNullable(successful.map((r) => r.timeToFirstByteMs)),
    avgTimeToFirstTokenMs: averageNullable(successful.map((r) => r.timeToFirstTokenMs)),
    avgGenerationDurationMs: averageNullable(successful.map((r) => r.generationDurationMs)),
    avgTotalDurationMs: averageNullable(successful.map((r) => r.totalDurationMs)),
    avgTokensPerSecond: averageNullable(successful.map((r) => r.tokensPerSecond)),
    lastRequestAt: scoped[0]?.dispatchedAt ?? null,
  };
}

/**
 * Evaluates benchmark comparability and generates neutral default-provider guidance without
 * ever switching active settings automatically.
 */
export function buildBenchmarkAssessment(results: BenchmarkProviderResult[]): {
  directlyComparable: boolean;
  comparabilityNote: string;
  recommendation: string | null;
} {
  if (results.length === 0) {
    return {
      directlyComparable: false,
      comparabilityNote: "No provider results recorded.",
      recommendation: null,
    };
  }

  if (results.length === 1) {
    const only = results[0];
    return {
      directlyComparable: false,
      comparabilityNote:
        "Only one provider ran in this benchmark. Configure and select at least two providers to compare latency side-by-side.",
      recommendation:
        only.status === "success"
          ? `${only.providerName} (${only.model}) completed cleanly with ${only.timeToFirstTokenMs ?? "—"} ms TTFT and ${only.totalDurationMs} ms total response time.`
          : `${only.providerName} failed this run (${only.errorCategory ?? "error"}). Resolve connectivity or authentication before using it as default.`,
    };
  }

  const normalizeFamily = (modelId: string): string =>
    modelId
      .toLowerCase()
      .replace(/^accounts\/[^/]+\/models\//, "")
      .replace(/[^a-z0-9]/g, "");

  const uniqueFamilies = new Set(results.map((r) => normalizeFamily(r.model)));
  const directlyComparable = uniqueFamilies.size === 1;

  const comparabilityNote = directlyComparable
    ? "Both providers ran equivalent model identifiers with the same controlled prompt and output limit, so timings are directly comparable for this network session."
    : "Providers used different models (different parameter counts, weights, or reasoning behaviour). Speed differences reflect both provider infrastructure and model choice, not an apples-to-apples hardware comparison.";

  const succeeded = results.filter((r) => r.status === "success");
  if (succeeded.length === 0) {
    return {
      directlyComparable,
      comparabilityNote,
      recommendation:
        "All selected providers failed or timed out during this benchmark. Inspect the error categories before changing your default provider.",
    };
  }

  if (succeeded.length === 1) {
    const winner = succeeded[0];
    return {
      directlyComparable,
      comparabilityNote,
      recommendation: `From this run, ${winner.providerName} (${winner.model}) is the most reliable candidate because it succeeded while ${results.length - 1} other provider(s) failed.`,
    };
  }

  // Prefer lower TTFT and lower total time balanced across this session.
  const ranked = [...succeeded].sort((a, b) => {
    const aTtft = a.timeToFirstTokenMs ?? a.totalDurationMs;
    const bTtft = b.timeToFirstTokenMs ?? b.totalDurationMs;
    const aScore = aTtft * 0.6 + a.totalDurationMs * 0.4;
    const bScore = bTtft * 0.6 + b.totalDurationMs * 0.4;
    return aScore - bScore;
  });

  const best = ranked[0];
  const ttftStr = best.timeToFirstTokenMs !== null ? `${Math.round(best.timeToFirstTokenMs)} ms` : "N/A";
  const tpsStr = best.tokensPerSecond !== null ? `${best.tokensPerSecond} tok/s` : "unreported tok/s";

  return {
    directlyComparable,
    comparabilityNote,
    recommendation: `From your current network connection, ${best.providerName} (${best.model}) responded fastest overall (${ttftStr} first token, ${Math.round(best.totalDurationMs)} ms total, ${tpsStr}). Review response quality and pricing before setting your default.`,
  };
}

export function createEmptyHealthRecord(
  provider: LlmProviderId,
  configured: boolean,
): ProviderHealthRecord {
  return {
    provider,
    configured,
    status: "not-tested",
    testedModelId: null,
    lastOutcome: null,
    lastTestedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastLatencyMs: null,
    lastErrorCategory: null,
    lastErrorMessage: null,
    lastModelDiscoveryStatus: "not-run",
    lastModelDiscoveryAt: null,
    lastModelDiscoveryLive: null,
    lastModelDiscoveryError: null,
    discoveredModelCount: null,
  };
}

export function normalizeHealthRecord(
  provider: LlmProviderId,
  raw: Partial<ProviderHealthRecord> | undefined,
  configured: boolean,
): ProviderHealthRecord {
  const base = createEmptyHealthRecord(provider, configured);
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    provider,
    configured,
    testedModelId: raw.testedModelId ?? null,
    lastOutcome: raw.lastOutcome ?? null,
    lastModelDiscoveryStatus:
      raw.lastModelDiscoveryStatus ??
      (raw.lastModelDiscoveryError
        ? "error"
        : raw.lastModelDiscoveryLive === true
          ? "live"
          : raw.lastModelDiscoveryAt
            ? "fallback"
            : "not-run"),
  };
}

export function mapTestResultToHealthStatus(
  result: TestConnectionResult,
  configured: boolean,
): ProviderHealthStatus {
  if (result.ok) return "connected";
  switch (result.outcome) {
    case "auth-failed":
      return "auth-failed";
    case "model-unavailable":
    case "inference-failed":
      return "inference-failed";
    case "missing-credentials":
    case "unreachable":
    case "timeout":
    case "rate-limited":
      return "unavailable";
    default:
      if (result.errorCategory === "auth") return "auth-failed";
      if (result.errorCategory === "invalid-model") return "inference-failed";
      return configured ? "unavailable" : "unavailable";
  }
}

export function applyConnectionTestStart(
  rec: ProviderHealthRecord,
  model: string,
): void {
  rec.status = "testing";
  rec.testedModelId = model || rec.testedModelId;
}

export function applyConnectionTestResult(
  rec: ProviderHealthRecord,
  result: TestConnectionResult,
): void {
  const now = result.testedAt ?? Date.now();
  rec.lastTestedAt = now;
  rec.testedModelId = result.model ?? rec.testedModelId;
  rec.lastLatencyMs = typeof result.latencyMs === "number" ? result.latencyMs : null;
  rec.lastOutcome = result.outcome ?? (result.ok ? "success" : "inference-failed");
  rec.status = mapTestResultToHealthStatus(result, rec.configured);

  if (result.ok) {
    rec.lastSuccessAt = now;
    rec.lastErrorCategory = null;
    rec.lastErrorMessage = null;
  } else {
    rec.lastFailureAt = now;
    rec.lastErrorCategory = result.errorCategory ?? "unknown";
    rec.lastErrorMessage = result.message.slice(0, 240);
  }
}

/**
 * Updates independent model discovery telemetry without altering inference health status.
 */
export function applyModelDiscoveryResult(
  rec: ProviderHealthRecord,
  result: ModelDiscoveryResult,
): void {
  rec.lastModelDiscoveryAt = result.fetchedAt ?? Date.now();
  rec.lastModelDiscoveryLive = result.live;
  rec.lastModelDiscoveryStatus =
    result.status ?? (result.error ? "error" : result.live ? "live" : "fallback");
  rec.lastModelDiscoveryError = result.error ? result.error.slice(0, 240) : null;
  rec.discoveredModelCount = result.models.length;
}
