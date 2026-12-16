import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import {
  BENCHMARK_CONTROLLED_PROMPT,
  BENCHMARK_MAX_OUTPUT_TOKENS,
  buildBenchmarkAssessment,
  calculateTokensPerSecond,
} from "@shared/diagnostics";
import {
  CategorizedStreamError,
  classifyProviderError,
  formatProviderError,
  redactSecrets,
} from "@shared/feedback";
import {
  getProviderCapabilities,
  getProviderSelectedModel,
  PROVIDER_CATALOG,
  resolveLiveOutputTokenBudget,
} from "@shared/providers";
import type {
  BenchmarkProviderResult,
  BenchmarkRequest,
  BenchmarkRunRecord,
  ContextWindowSource,
  LiveContextDeliveryStatus,
  LlmConversation,
  LlmProviderId,
  LlmRequest,
  ModelDiscoveryResult,
  RequestMetricRecord,
  RequestMetricStatus,
  RollingSummaryRequest,
  RollingSummaryResult,
  Settings,
  TestConnectionResult,
} from "@shared/types";
import type { CareerProfileUnion } from "../../shared/career";
import { getCareerProfile } from "../careerStore";
import {
  markConnectionTestStart,
  markProviderRequestEnd,
  markProviderRequestStart,
  recordBenchmarkRun,
  recordConnectionTest,
  recordModelDiscovery,
} from "../diagnostics";
import { ContextBudgetError } from "./budget";
import { executeLiveAnswerStream } from "./liveStreamCore";
import {
  computeReasoningRetryMaxTokens,
  SlidingWindowRateLimiter,
  withNvidiaTransientRetry,
} from "./nvidiaReliability";
import { formatProviderRequestPayload } from "./prompt";
import { generateRollingSummaryWithTransport } from "./summarizer";
import {
  collectKnownSecrets,
  createProviderTestCoordinator,
  ProviderConfigError,
  resolveOpenAiCompatibleTarget,
  resolveProviderKey,
} from "./providerService";

const MAX_TOKENS = 1024;
const STREAM_IDLE_TIMEOUT_MS = 35_000;
const NVIDIA_STREAM_IDLE_TIMEOUT_MS = 45_000;
const STREAM_TOTAL_TIMEOUT_MS = 120_000;
const BENCHMARK_TIMEOUT_MS = 25_000;

const nvidiaLimiter = new SlidingWindowRateLimiter({
  rateLimit: 40,
  windowMs: 60_000,
  maxConcurrency: 4,
});

const testCoordinator = createProviderTestCoordinator();

export function getCachedModelInfo(provider: LlmProviderId, model: string) {
  return testCoordinator.getCachedModelInfo(provider, model);
}

const diagnosticsSink = {
  onTestStart: markConnectionTestStart,
  onTestComplete: recordConnectionTest,
  onModelDiscovery: recordModelDiscovery,
};

const defaultTestTransport = {
  runInferenceTest: async ({
    provider,
    model,
    apiKey,
    baseURL,
    signal,
  }: {
    provider: LlmProviderId;
    model: string;
    apiKey: string;
    baseURL: string | undefined;
    signal: AbortSignal;
  }): Promise<void> => {
    const protocolFamily = getProviderCapabilities(provider).protocolFamily;
    if (protocolFamily === "anthropic") {
      const client = new Anthropic({ apiKey });
      await client.messages.create(
        {
          model,
          max_tokens: 8,
          messages: [{ role: "user", content: "Reply with OK." }],
        },
        { signal },
      );
      return;
    }

    if (protocolFamily === "gemini") {
      const ai = new GoogleGenAI({ apiKey });
      await ai.models.generateContent({
        model: model || "gemini-2.5-flash",
        contents: "Reply with OK.",
        config: {
          maxOutputTokens: 8,
          abortSignal: signal,
        },
      });
      return;
    }

    const client = new OpenAI({ apiKey, baseURL });
    await client.chat.completions.create(
      {
        model,
        max_tokens: 8,
        messages: [{ role: "user", content: "Reply with OK." }],
      },
      { signal },
    );
  },
  listGeminiModels: async (apiKey: string, signal?: AbortSignal) => {
    const ai = new GoogleGenAI({ apiKey });
    return ai.models.list({
      config: signal ? { abortSignal: signal } : undefined,
    });
  },
};

function createOpenAiCompatibleClient(settings: Settings, provider: LlmProviderId): OpenAI {
  const { apiKey, baseURL } = resolveOpenAiCompatibleTarget(settings, provider);
  return new OpenAI({ apiKey, baseURL });
}

interface AdapterCallbacks {
  onFirstByte: () => void;
  onActivity?: () => void;
  onDelta: (t: string) => void;
  onUsage: (usage: { inputTokens?: number | null; outputTokens?: number | null }) => void;
}

async function streamAnthropic(
  settings: Settings,
  model: string,
  conversation: LlmConversation,
  maxTokens: number,
  cb: AdapterCallbacks,
  signal: AbortSignal,
): Promise<void> {
  const apiKey = resolveProviderKey(settings, "anthropic", model);
  const client = new Anthropic({ apiKey });
  const payload = formatProviderRequestPayload("anthropic", model, conversation, maxTokens);
  if (payload.kind !== "anthropic") throw new Error("Unexpected payload kind.");

  const stream = await client.messages.create(
    {
      model: payload.model,
      max_tokens: payload.max_tokens,
      system: payload.system,
      messages: payload.messages,
      stream: true,
    },
    { signal },
  );

  cb.onFirstByte();

  for await (const event of stream) {
    if (signal.aborted) break;
    if (event.type === "message_start" && event.message.usage) {
      cb.onUsage({
        inputTokens: event.message.usage.input_tokens,
        outputTokens: event.message.usage.output_tokens,
      });
    } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      if (event.delta.text) cb.onDelta(event.delta.text);
    } else if (event.type === "message_delta" && event.usage) {
      cb.onUsage({ outputTokens: event.usage.output_tokens });
    }
  }
}

async function streamGemini(
  settings: Settings,
  model: string,
  conversation: LlmConversation,
  maxTokens: number,
  cb: AdapterCallbacks,
  signal: AbortSignal,
): Promise<void> {
  const apiKey = resolveProviderKey(settings, "gemini", model);
  const ai = new GoogleGenAI({ apiKey });
  const payload = formatProviderRequestPayload("gemini", model, conversation, maxTokens);
  if (payload.kind !== "gemini") throw new Error("Unexpected payload kind.");

  const stream = await ai.models.generateContentStream({
    model: payload.model,
    contents: payload.contents,
    config: {
      ...(payload.systemInstruction ? { systemInstruction: payload.systemInstruction } : {}),
      maxOutputTokens: payload.maxOutputTokens,
      abortSignal: signal,
    },
  });

  cb.onFirstByte();

  for await (const chunk of stream) {
    if (signal.aborted) break;
    if (chunk.usageMetadata) {
      cb.onUsage({
        inputTokens: chunk.usageMetadata.promptTokenCount ?? null,
        outputTokens: chunk.usageMetadata.candidatesTokenCount ?? null,
      });
    }
    const delta = chunk.text;
    if (delta) cb.onDelta(delta);
  }
}

async function streamOpenAiCompatible(
  settings: Settings,
  provider: LlmProviderId,
  model: string,
  conversation: LlmConversation,
  maxTokens: number,
  cb: AdapterCallbacks,
  signal: AbortSignal,
): Promise<void> {
  const client = createOpenAiCompatibleClient(settings, provider);
  const payload = formatProviderRequestPayload(provider, model, conversation, maxTokens);
  if (payload.kind !== "openai-compatible") throw new Error("Unexpected payload kind.");

  const limitField =
    payload.outputLimitParam === "max_completion_tokens"
      ? { max_completion_tokens: payload.max_tokens }
      : { max_tokens: payload.max_tokens };

  const stream = await client.chat.completions.create(
    {
      model: payload.model,
      messages: payload.messages,
      ...limitField,
      stream: true,
      ...(payload.includeUsage ? { stream_options: { include_usage: true } } : {}),
    },
    { signal },
  );

  cb.onFirstByte();

  for await (const chunk of stream) {
    if (signal.aborted) break;
    const chunkErr = (chunk as { error?: unknown }).error;
    if (chunkErr) {
      const msg =
        typeof chunkErr === "string"
          ? chunkErr
          : typeof (chunkErr as { message?: unknown }).message === "string"
            ? String((chunkErr as { message?: unknown }).message)
            : JSON.stringify(chunkErr);
      throw new Error(msg);
    }
    if (chunk.usage) {
      cb.onUsage({
        inputTokens: chunk.usage.prompt_tokens ?? null,
        outputTokens: chunk.usage.completion_tokens ?? null,
      });
    }
    const deltaObj = chunk.choices[0]?.delta as
      | {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          thought?: string | null;
        }
      | undefined;
    if (deltaObj?.reasoning_content || deltaObj?.reasoning || deltaObj?.thought) {
      cb.onActivity?.();
    }
    const delta = deltaObj?.content;
    if (delta) cb.onDelta(delta);
  }
}

interface ExecutedStreamOutcome {
  status: RequestMetricStatus;
  connectionSetupMs: number | null;
  timeToFirstByteMs: number | null;
  timeToFirstTokenMs: number | null;
  generationDurationMs: number | null;
  totalDurationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  tokensPerSecond: number | null;
  errorCategory: BenchmarkProviderResult["errorCategory"];
  errorMessage: string | null;
}

interface StreamBudgetMeta {
  contextWindowTokens?: number | null;
  contextWindowSource?: ContextWindowSource | null;
  estimatedInputTokens?: number | null;
  reservedOutputTokens?: number | null;
  requestedOutputTokens?: number | null;
  retainedMessageCount?: number | null;
  omittedMessageCount?: number | null;
  historyReduced?: boolean;
  budgetRetries?: number;
  profilePresent?: boolean;
  profileFieldCount?: number;
  profileIncluded?: boolean;
  estimatedProfileTokens?: number | null;
  profileReducedOrOmitted?: boolean;
  careerPresent?: boolean;
  careerIncluded?: boolean;
  estimatedCareerTokens?: number | null;
  careerReducedOrOmitted?: boolean;
  summaryPresent?: boolean;
  summaryIncluded?: boolean;
  summaryCoveredTurns?: number;
  estimatedSummaryTokens?: number | null;
  summaryReducedOrOmitted?: boolean;
}

async function executeTimedStream(opts: {
  id: string;
  kind: RequestMetricRecord["kind"];
  settings: Settings;
  provider: LlmProviderId;
  model: string;
  conversation: LlmConversation;
  maxTokens: number;
  budgetMeta?: StreamBudgetMeta;
  idleTimeoutMs: number;
  totalTimeoutMs: number;
  onDelta: (t: string) => void;
  callerSignal: AbortSignal;
}): Promise<ExecutedStreamOutcome> {
  const {
    id,
    kind,
    settings,
    provider,
    model,
    conversation,
    maxTokens,
    budgetMeta,
    idleTimeoutMs,
    totalTimeoutMs,
    onDelta,
    callerSignal,
  } = opts;

  const knownSecrets = collectKnownSecrets(settings);
  const combined = new AbortController();
  const dispatchedAt = Date.now();
  const dispatchPerf = performance.now();

  let timedOut = false;
  let receivedAny = false;
  let sawActivity = false;
  let firstByteMs: number | null = null;
  let firstTokenMs: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;

  const resetIdleTimer = (): ReturnType<typeof setTimeout> =>
    setTimeout(() => {
      timedOut = true;
      combined.abort();
    }, idleTimeoutMs);

  let idleTimer = resetIdleTimer();
  const totalTimer = setTimeout(() => {
    timedOut = true;
    combined.abort();
  }, totalTimeoutMs);

  const onCallerAbort = (): void => combined.abort();
  if (callerSignal.aborted) combined.abort();
  else callerSignal.addEventListener("abort", onCallerAbort, { once: true });

  const cb: AdapterCallbacks = {
    onFirstByte: () => {
      if (firstByteMs === null) {
        firstByteMs = Math.max(1, Math.round(performance.now() - dispatchPerf));
      }
    },
    onActivity: () => {
      sawActivity = true;
      if (firstByteMs === null) {
        firstByteMs = Math.max(1, Math.round(performance.now() - dispatchPerf));
      }
      clearTimeout(idleTimer);
      idleTimer = resetIdleTimer();
    },
    onDelta: (delta) => {
      if (firstByteMs === null) {
        firstByteMs = Math.max(1, Math.round(performance.now() - dispatchPerf));
      }
      if (firstTokenMs === null) {
        firstTokenMs = Math.max(1, Math.round(performance.now() - dispatchPerf));
      }
      receivedAny = true;
      clearTimeout(idleTimer);
      idleTimer = resetIdleTimer();
      onDelta(delta);
    },
    onUsage: (usage) => {
      if (typeof usage.inputTokens === "number" && Number.isFinite(usage.inputTokens)) {
        inputTokens = usage.inputTokens;
      }
      if (typeof usage.outputTokens === "number" && Number.isFinite(usage.outputTokens)) {
        outputTokens = usage.outputTokens;
      }
    },
  };

  markProviderRequestStart(provider, settings);

  let onCombinedAbort: (() => void) | null = null;
  let effectiveMaxTokens = maxTokens;
  const resolveRecordedBudgetMeta = (): StreamBudgetMeta | undefined =>
    budgetMeta ? { ...budgetMeta, requestedOutputTokens: effectiveMaxTokens } : undefined;
  try {
    const protocolFamily = getProviderCapabilities(provider).protocolFamily;
    const runOpenAiCompatible = async (attemptMaxTokens: number): Promise<void> => {
      if (provider !== "nvidia") {
        return streamOpenAiCompatible(
          settings,
          provider,
          model,
          conversation,
          attemptMaxTokens,
          cb,
          combined.signal,
        );
      }
      return withNvidiaTransientRetry({
        signal: combined.signal,
        hasStreamedOutput: () => receivedAny,
        run: async () => {
          const release = await nvidiaLimiter.acquire(combined.signal);
          try {
            return await streamOpenAiCompatible(
              settings,
              provider,
              model,
              conversation,
              attemptMaxTokens,
              cb,
              combined.signal,
            );
          } finally {
            release();
          }
        },
      });
    };
    const runSingleStream = (attemptMaxTokens: number): Promise<void> => {
      const p =
        protocolFamily === "anthropic"
          ? streamAnthropic(settings, model, conversation, attemptMaxTokens, cb, combined.signal)
          : protocolFamily === "gemini"
            ? streamGemini(settings, model, conversation, attemptMaxTokens, cb, combined.signal)
            : runOpenAiCompatible(attemptMaxTokens);
      p.catch(() => undefined);
      return p;
    };

    const abortPromise = new Promise<never>((_, reject) => {
      if (combined.signal.aborted) {
        reject(new DOMException("Stream aborted", "AbortError"));
        return;
      }
      onCombinedAbort = (): void => {
        reject(new DOMException(timedOut ? "Stream timed out" : "Stream aborted", "AbortError"));
      };
      combined.signal.addEventListener("abort", onCombinedAbort, { once: true });
    });

    await Promise.race([runSingleStream(maxTokens), abortPromise]);

    if (sawActivity && !receivedAny && !callerSignal.aborted && protocolFamily === "openai-compatible") {
      const retryMaxTokens = computeReasoningRetryMaxTokens({
        initialMaxTokens: maxTokens,
        contextWindowTokens: budgetMeta?.contextWindowTokens,
        estimatedInputTokens: budgetMeta?.estimatedInputTokens,
      });
      if (retryMaxTokens !== null) {
        console.info(
          `[llm:${provider}] ${model} exhausted ${maxTokens} output tokens on reasoning; retrying once with max_tokens=${retryMaxTokens}`,
        );
        effectiveMaxTokens = retryMaxTokens;
        sawActivity = false;
        clearTimeout(idleTimer);
        idleTimer = resetIdleTimer();
        await Promise.race([runSingleStream(retryMaxTokens), abortPromise]);
      }
    }

    if (sawActivity && !receivedAny && !callerSignal.aborted) {
      throw new CategorizedStreamError(
        `${PROVIDER_CATALOG[provider].name} spent its response budget on internal reasoning without producing a final answer. Try again or pick a faster non-reasoning model in Settings.`,
        "empty",
      );
    }

    const totalDurationMs = Math.max(1, Math.round(performance.now() - dispatchPerf));
    const generationDurationMs =
      firstTokenMs !== null ? Math.max(1, totalDurationMs - firstTokenMs) : null;
    const tokensPerSecond = calculateTokensPerSecond(outputTokens, generationDurationMs);

    const outcome: ExecutedStreamOutcome = {
      status: "success",
      // Native Fetch / provider SDKs do not expose separate DNS/TCP/TLS timing breakdown.
      connectionSetupMs: null,
      timeToFirstByteMs: firstByteMs,
      timeToFirstTokenMs: firstTokenMs,
      generationDurationMs,
      totalDurationMs,
      inputTokens,
      outputTokens,
      tokensPerSecond,
      errorCategory: null,
      errorMessage: null,
    };

    markProviderRequestEnd(
      provider,
      {
        id,
        kind,
        provider,
        model,
        dispatchedAt,
        ...outcome,
        ...resolveRecordedBudgetMeta(),
      },
      settings,
    );

    return outcome;
  } catch (err) {
    const totalDurationMs = Math.max(1, Math.round(performance.now() - dispatchPerf));
    const generationDurationMs =
      firstTokenMs !== null ? Math.max(1, totalDurationMs - firstTokenMs) : null;
    const cancelledByCaller = callerSignal.aborted && !timedOut;

    if (cancelledByCaller) {
      const outcome: ExecutedStreamOutcome = {
        status: "cancelled",
        connectionSetupMs: null,
        timeToFirstByteMs: firstByteMs,
        timeToFirstTokenMs: firstTokenMs,
        generationDurationMs,
        totalDurationMs,
        inputTokens,
        outputTokens,
        tokensPerSecond: null,
        errorCategory: "cancelled",
        errorMessage: "Cancelled",
      };
      markProviderRequestEnd(
        provider,
        { id, kind, provider, model, dispatchedAt, ...outcome, ...resolveRecordedBudgetMeta() },
        settings,
      );
      throw err;
    }

    const status: RequestMetricStatus = timedOut ? "timeout" : "failure";

    if (err instanceof ProviderConfigError) {
      const outcome: ExecutedStreamOutcome = {
        status,
        connectionSetupMs: null,
        timeToFirstByteMs: null,
        timeToFirstTokenMs: null,
        generationDurationMs: null,
        totalDurationMs,
        inputTokens: null,
        outputTokens: null,
        tokensPerSecond: null,
        errorCategory: "missing-config",
        errorMessage: err.message,
      };
      markProviderRequestEnd(
        provider,
        { id, kind, provider, model, dispatchedAt, ...outcome, ...resolveRecordedBudgetMeta() },
        settings,
      );
      throw new Error(err.message);
    }

    if (err instanceof CategorizedStreamError) {
      const outcome: ExecutedStreamOutcome = {
        status,
        connectionSetupMs: null,
        timeToFirstByteMs: firstByteMs,
        timeToFirstTokenMs: firstTokenMs,
        generationDurationMs,
        totalDurationMs,
        inputTokens,
        outputTokens,
        tokensPerSecond: null,
        errorCategory: err.category,
        errorMessage: err.message,
      };
      markProviderRequestEnd(
        provider,
        { id, kind, provider, model, dispatchedAt, ...outcome, ...resolveRecordedBudgetMeta() },
        settings,
      );
      throw err;
    }

    const detail = redactSecrets(err instanceof Error ? err.message : String(err), knownSecrets);
    console.warn(`[llm:${provider}] stream error:`, detail);

    const errorCategory = classifyProviderError(err, {
      secrets: knownSecrets,
      timedOut,
    });
    const formatted = formatProviderError(provider, err, {
      secrets: knownSecrets,
      timedOut,
      interrupted: receivedAny && !timedOut,
    });

    const outcome: ExecutedStreamOutcome = {
      status,
      connectionSetupMs: null,
      timeToFirstByteMs: firstByteMs,
      timeToFirstTokenMs: firstTokenMs,
      generationDurationMs,
      totalDurationMs,
      inputTokens,
      outputTokens,
      tokensPerSecond: null,
      errorCategory,
      errorMessage: formatted.message,
    };

    markProviderRequestEnd(
      provider,
      { id, kind, provider, model, dispatchedAt, ...outcome, ...resolveRecordedBudgetMeta() },
      settings,
    );

    throw new CategorizedStreamError(formatted.message, errorCategory);
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
    callerSignal.removeEventListener("abort", onCallerAbort);
    if (onCombinedAbort) {
      combined.signal.removeEventListener("abort", onCombinedAbort);
    }
  }
}

function readCareerProfileSafely(): CareerProfileUnion | null {
  try {
    return getCareerProfile();
  } catch {
    return null;
  }
}

export { evaluateLiveExternalConsent, type ExternalConsentEvaluation } from "../../shared/liveInterviewContext";

export async function streamAnswer(
  settings: Settings,
  req: LlmRequest,
  onDelta: (t: string) => void,
  callerSignal: AbortSignal,
  isSessionValid?: () => boolean,
): Promise<LiveContextDeliveryStatus> {
  const provider = settings.llm.provider;
  const model = getProviderSelectedModel(settings.llm, provider);
  const careerProfile = readCareerProfileSafely();
  const cachedModelInfo = testCoordinator.getCachedModelInfo(provider, model);
  const effectiveMaxOutputCap = resolveLiveOutputTokenBudget(
    provider,
    model,
    cachedModelInfo,
    MAX_TOKENS,
  );
  let streamedAnyDelta = false;

  try {
    const outcome = await executeLiveAnswerStream({
      settings,
      req,
      careerProfile,
      cachedModelInfo,
      maxOutputTokensCap: effectiveMaxOutputCap,
      callerSignal,
      isSessionValid,
      hasStreamedOutput: () => streamedAnyDelta,
      onBudgetError: (err, meta) => {
        markProviderRequestEnd(
          provider,
          {
            id: req.requestId,
            kind: "live",
            provider,
            model,
            dispatchedAt: Date.now(),
            connectionSetupMs: null,
            timeToFirstByteMs: null,
            timeToFirstTokenMs: null,
            generationDurationMs: null,
            totalDurationMs: 0,
            inputTokens: null,
            outputTokens: null,
            tokensPerSecond: null,
            status: "failure",
            errorCategory: "context-length",
            errorMessage: err.message,
            contextWindowTokens: err.budget.contextWindowTokens,
            contextWindowSource: err.budget.contextWindowSource,
            estimatedInputTokens: err.budget.estimatedEssentialTokens,
            reservedOutputTokens: err.budget.reservedOutputTokens,
            requestedOutputTokens: 0,
            retainedMessageCount: 0,
            omittedMessageCount: meta.built.conversation.messages.length,
            historyReduced: false,
            budgetRetries: 0,
            careerPresent: meta.careerPresent,
            careerIncluded: false,
            estimatedCareerTokens: 0,
            careerReducedOrOmitted: meta.careerPresent,
            ...(meta.sourceCvVersionId ? { sourceCvVersionId: meta.sourceCvVersionId } : {}),
          },
          settings,
        );
      },
      runAttempt: (budget, retryIndex, meta) => {
        if (retryIndex === 1 && budget.warnings.length > 0) {
          console.info(
            `[llm:${provider}] retrying with reduced context budget (${budget.retainedMessageCount} messages, ~${budget.estimatedInputTokens} est. input tokens)`,
          );
        }
        return executeTimedStream({
          id: retryIndex === 0 ? req.requestId : `${req.requestId}-r${retryIndex}`,
          kind: "live",
          settings,
          provider,
          model,
          conversation: budget.conversation,
          maxTokens: budget.requestedOutputTokens,
          budgetMeta: {
            contextWindowTokens: budget.contextWindowTokens,
            contextWindowSource: budget.contextWindowSource,
            estimatedInputTokens: budget.estimatedInputTokens,
            reservedOutputTokens: budget.reservedOutputTokens,
            requestedOutputTokens: budget.requestedOutputTokens,
            retainedMessageCount: budget.retainedMessageCount,
            omittedMessageCount: budget.omittedMessageCount,
            historyReduced: budget.historyReduced,
            budgetRetries: retryIndex,
            profilePresent: meta.profilePresent,
            profileFieldCount: meta.profileFieldCount,
            profileIncluded: budget.profileIncluded,
            estimatedProfileTokens: budget.estimatedProfileTokens,
            profileReducedOrOmitted: budget.profileReducedOrOmitted,
            careerPresent: meta.careerPresent,
            careerIncluded: budget.careerIncluded,
            estimatedCareerTokens: budget.estimatedCareerTokens,
            careerReducedOrOmitted: budget.careerReducedOrOmitted,
            ...(meta.sourceCvVersionId ? { sourceCvVersionId: meta.sourceCvVersionId } : {}),
            summaryPresent: meta.summaryPresent,
            summaryIncluded: budget.summaryIncluded,
            summaryCoveredTurns: meta.summaryCoveredTurns,
            estimatedSummaryTokens: budget.estimatedSummaryTokens,
            summaryReducedOrOmitted: budget.summaryReducedOrOmitted,
          },
          idleTimeoutMs:
            provider === "nvidia" ? NVIDIA_STREAM_IDLE_TIMEOUT_MS : STREAM_IDLE_TIMEOUT_MS,
          totalTimeoutMs: STREAM_TOTAL_TIMEOUT_MS,
          onDelta: (delta) => {
            streamedAnyDelta = true;
            onDelta(delta);
          },
          callerSignal,
        });
      },
    });
    return outcome.contextStatus;
  } catch (err) {
    if (err instanceof ContextBudgetError) {
      throw new CategorizedStreamError(err.message, "context-length");
    }
    throw err;
  }
}

/** Quick real connectivity & model check for the Settings screen. */
export async function testLlmConnection(
  settings: Settings,
  overrideProvider?: unknown,
  overrideModel?: unknown,
): Promise<TestConnectionResult> {
  return testCoordinator.testConnection(settings, overrideProvider, overrideModel, {
    sink: diagnosticsSink,
    transport: defaultTestTransport,
  });
}

/**
 * Discovers live supported text-generation models when the provider exposes an authenticated
 * listing endpoint, caching results cleanly for 5 minutes with graceful fallback.
 */
export async function listProviderModels(
  settings: Settings,
  rawProvider: unknown,
  forceRefresh = false,
): Promise<ModelDiscoveryResult> {
  return testCoordinator.listModels(settings, rawProvider, forceRefresh, {
    sink: diagnosticsSink,
    transport: defaultTestTransport,
  });
}

/**
 * Runs an explicit, user-triggered comparison benchmark sequentially across selected
 * providers using a fixed prompt and output cap. Never runs automatically.
 */
export async function runProviderBenchmark(
  settings: Settings,
  req: BenchmarkRequest,
  callerSignal: AbortSignal,
): Promise<BenchmarkRunRecord> {
  const results: BenchmarkProviderResult[] = [];

  for (const provider of req.providers) {
    if (callerSignal.aborted) break;
    const model =
      (req.models?.[provider] ?? "").trim() || getProviderSelectedModel(settings.llm, provider);
    const providerName = PROVIDER_CATALOG[provider].name;

    try {
      const outcome = await executeTimedStream({
        id: `bench-${Date.now()}-${provider}`,
        kind: "benchmark",
        settings,
        provider,
        model,
        conversation: {
          system: "You are a concise technical assistant. Follow length limits strictly.",
          messages: [{ role: "user", content: BENCHMARK_CONTROLLED_PROMPT }],
        },
        maxTokens: BENCHMARK_MAX_OUTPUT_TOKENS,
        idleTimeoutMs: BENCHMARK_TIMEOUT_MS,
        totalTimeoutMs: BENCHMARK_TIMEOUT_MS,
        onDelta: () => undefined,
        callerSignal,
      });

      results.push({
        provider,
        providerName,
        model,
        promptChars: BENCHMARK_CONTROLLED_PROMPT.length,
        maxOutputTokens: BENCHMARK_MAX_OUTPUT_TOKENS,
        ...outcome,
      });
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), collectKnownSecrets(settings));
      const cancelled = callerSignal.aborted;
      results.push({
        provider,
        providerName,
        model,
        promptChars: BENCHMARK_CONTROLLED_PROMPT.length,
        maxOutputTokens: BENCHMARK_MAX_OUTPUT_TOKENS,
        status: cancelled ? "cancelled" : "failure",
        connectionSetupMs: null,
        timeToFirstByteMs: null,
        timeToFirstTokenMs: null,
        generationDurationMs: null,
        totalDurationMs: 0,
        inputTokens: null,
        outputTokens: null,
        tokensPerSecond: null,
        errorCategory: cancelled ? "cancelled" : classifyProviderError(err),
        errorMessage: cancelled ? "Benchmark cancelled" : msg,
      });
      if (cancelled) break;
    }
  }

  const assessment = buildBenchmarkAssessment(results);
  const run: BenchmarkRunRecord = {
    id: `bench-run-${Date.now()}`,
    ranAt: Date.now(),
    promptChars: BENCHMARK_CONTROLLED_PROMPT.length,
    maxOutputTokens: BENCHMARK_MAX_OUTPUT_TOKENS,
    results,
    directlyComparable: assessment.directlyComparable,
    comparabilityNote: assessment.comparabilityNote,
    recommendation: assessment.recommendation,
  };

  recordBenchmarkRun(run, settings);
  return run;
}

export interface ProviderCompletionOptions {
  requestId?: string;
  kind?: RequestMetricRecord["kind"];
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
}

/**
 * Runs a single completion through Eave's shared timed stream & diagnostics pipeline
 * across all 7 supported providers (Anthropic, Gemini, OpenAI, Groq, Fireworks, Ollama, OpenAI-compatible).
 */
export async function runProviderCompletion(
  settings: Settings,
  conversation: LlmConversation,
  maxTokens: number,
  callerSignal: AbortSignal,
  maxChars = 32_000,
  opts: ProviderCompletionOptions = {},
): Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }> {
  const provider = settings.llm.provider;
  const model = getProviderSelectedModel(settings.llm, provider);
  let out = "";

  const outcome = await executeTimedStream({
    id: opts.requestId || `completion-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: opts.kind ?? "career",
    settings,
    provider,
    model,
    conversation,
    maxTokens,
    idleTimeoutMs: opts.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS,
    totalTimeoutMs: opts.totalTimeoutMs ?? STREAM_TOTAL_TIMEOUT_MS,
    onDelta: (delta) => {
      if (out.length < maxChars) {
        const remaining = maxChars - out.length;
        out += delta.length <= remaining ? delta : delta.slice(0, remaining);
      }
    },
    callerSignal,
  });

  return {
    text: out,
    inputTokens: outcome.inputTokens,
    outputTokens: outcome.outputTokens,
  };
}

/**
 * Generates an incremental session rolling summary using the user's currently configured
 * provider and model without interfering with live answer streaming or logging content.
 */
export async function generateRollingSummary(
  settings: Settings,
  req: RollingSummaryRequest,
  callerSignal: AbortSignal,
): Promise<RollingSummaryResult> {
  return generateRollingSummaryWithTransport({
    req,
    callerSignal,
    runCompletion: async (conversation, maxTokens, signal) => {
      const res = await runProviderCompletion(settings, conversation, maxTokens, signal, 8_192, {
        requestId: req.requestId,
        kind: "summary",
        idleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
        totalTimeoutMs: STREAM_TOTAL_TIMEOUT_MS,
      });
      return res.text;
    },
  });
}
