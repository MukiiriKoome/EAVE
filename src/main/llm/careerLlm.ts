import { budgetConversation, ContextBudgetError, resolveModelContextWindow } from "./budget";
import { loadCareerWorkflowSkill } from "./resumeSkillsLoader";
import {
  buildCareerWorkflowConversation,
  isCvRewriteWorkflow,
  parseCareerWorkflowOutput,
  validateRefinedCvOutput,
  type CareerWorkflowId,
  type ParsedWorkflowOutput,
  type RefinementScope,
  type RefinementValidationAudit,
  type UnifiedCareerProfile,
} from "../../shared/careerWorkflows";
import {
  CategorizedStreamError,
  classifyProviderError,
  formatProviderError,
  redactSecrets,
} from "../../shared/feedback";
import { getProviderSelectedModel, isExternalProviderDestination } from "../../shared/providers";
import type {
  LlmConversation,
  LlmErrorCategory,
  LlmProviderId,
  ModelInfo,
  Settings,
} from "../../shared/types";

function extractKnownSecrets(settings: Settings): string[] {
  return Object.values(settings.apiKeys ?? {}).filter(
    (v): v is string => typeof v === "string" && v.trim().length >= 8,
  );
}

export const CAREER_WORKFLOW_TIMEOUT_MS = 60_000;
export const CAREER_WORKFLOW_MAX_OUTPUT_TOKENS = 4_096;

export interface CareerWorkflowRunRequest {
  requestId: string;
  workflowId: CareerWorkflowId;
  activeResumeMarkdown?: string;
  jobDescriptionText?: string;
  targetRole?: string;
  targetCompany?: string;
  targetCountryOrMarket?: string;
  userInstructions?: string;
  extraInput?: string;
  targetVersionId?: string;
  targetVersionName?: string;
  refinementScope?: RefinementScope;
  userConfirmedExternalSend?: boolean;
}

export type CareerWorkflowErrorCode =
  | "consent-required"
  | "missing-config"
  | "cancelled"
  | "timeout"
  | "context-length"
  | "provider-error"
  | "skill-unavailable";

export interface CareerWorkflowSkillMeta {
  skillId: string;
  source: "local-skill-file" | "bundled-skill-spec";
  resolvedFrom: string;
}

export interface CareerWorkflowRunSuccess {
  ok: true;
  requestId: string;
  workflowId: CareerWorkflowId;
  provider: LlmProviderId;
  model: string;
  output: ParsedWorkflowOutput;
  skillUsed?: CareerWorkflowSkillMeta;
  validationAudit?: RefinementValidationAudit;
  estimatedInputTokens: number;
  budgetWarnings: string[];
  durationMs: number;
}

export interface CareerWorkflowRunFailure {
  ok: false;
  requestId: string;
  workflowId: CareerWorkflowId;
  provider: LlmProviderId;
  model: string;
  errorCode: CareerWorkflowErrorCode;
  errorCategory?: LlmErrorCategory;
  message: string;
  durationMs: number;
}

export type CareerWorkflowRunResult = CareerWorkflowRunSuccess | CareerWorkflowRunFailure;

export type CareerWorkflowTransport = (
  settings: Settings,
  conversation: LlmConversation,
  maxTokens: number,
  signal: AbortSignal,
) => Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }>;

/**
 * Executes a Career Intelligence workflow using Eave's currently configured provider and model.
 * Enforces explicit consent before sending career content to external cloud providers,
 * runs pre-flight context budgeting, supports cancellation/timeouts, and never logs CV/PII.
 */
export async function runCareerWorkflowWithTransport(opts: {
  settings: Settings;
  careerProfile: UnifiedCareerProfile;
  request: CareerWorkflowRunRequest;
  callerSignal: AbortSignal;
  isCurrentRequest?: () => boolean;
  transport: CareerWorkflowTransport;
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined;
  timeoutMs?: number;
}): Promise<CareerWorkflowRunResult> {
  const {
    settings,
    careerProfile,
    request,
    callerSignal,
    isCurrentRequest,
    transport,
    getModelInfo,
    timeoutMs = CAREER_WORKFLOW_TIMEOUT_MS,
  } = opts;

  const startedAt = Date.now();
  const provider = settings.llm.provider;
  const model = getProviderSelectedModel(settings.llm, provider);
  const secrets = extractKnownSecrets(settings);

  const isExternalCloud = isExternalProviderDestination(provider, settings.endpoints);
  const hasConsent =
    careerProfile.contextSettings.allowExternalAiProcessing ||
    Boolean(request.userConfirmedExternalSend);

  if (isExternalCloud && !hasConsent) {
    return {
      ok: false,
      requestId: request.requestId,
      workflowId: request.workflowId,
      provider,
      model,
      errorCode: "consent-required",
      message: `Confirm before sending your career context to ${provider}. You can approve this request or enable Career AI processing in Career Memory.`,
      durationMs: Date.now() - startedAt,
    };
  }

  let loadedSkill;
  try {
    loadedSkill = loadCareerWorkflowSkill(request.workflowId);
  } catch (err) {
    return {
      ok: false,
      requestId: request.requestId,
      workflowId: request.workflowId,
      provider,
      model,
      errorCode: "skill-unavailable",
      message:
        err instanceof Error && err.message
          ? err.message
          : `Required ResumeSkill for "${request.workflowId}" could not be loaded.`,
      durationMs: Date.now() - startedAt,
    };
  }

  const rawConversation = buildCareerWorkflowConversation({
    workflowId: request.workflowId,
    careerProfile,
    activeResumeMarkdown: request.activeResumeMarkdown,
    jobDescriptionText: request.jobDescriptionText,
    targetRole: request.targetRole,
    targetCompany: request.targetCompany,
    targetCountryOrMarket: request.targetCountryOrMarket,
    userInstructions: request.userInstructions,
    extraInput: request.extraInput,
    skillId: loadedSkill.skillId,
    skillInstructions: loadedSkill.instructions,
    targetVersionId: request.targetVersionId,
    targetVersionName: request.targetVersionName,
    refinementScope: request.refinementScope,
  });

  const cachedModelInfo = getModelInfo?.(provider, model) ?? null;
  const ctxSpec = resolveModelContextWindow(provider, cachedModelInfo, undefined, model);
  const adaptiveOutputTokens =
    ctxSpec.tokens >= 32_768
      ? CAREER_WORKFLOW_MAX_OUTPUT_TOKENS
      : ctxSpec.tokens >= 12_000
        ? 2_048
        : Math.max(768, Math.floor(ctxSpec.tokens * 0.3));

  const budget = budgetConversation({
    provider,
    model,
    modelInfo: cachedModelInfo,
    conversation: rawConversation,
    desiredOutputTokens: adaptiveOutputTokens,
  });

  if (!budget.ok) {
    return {
      ok: false,
      requestId: request.requestId,
      workflowId: request.workflowId,
      provider,
      model,
      errorCode: "context-length",
      errorCategory: "context-length",
      message: budget.message,
      durationMs: Date.now() - startedAt,
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = (): void => controller.abort();
  if (callerSignal.aborted) {
    return {
      ok: false,
      requestId: request.requestId,
      workflowId: request.workflowId,
      provider,
      model,
      errorCode: "cancelled",
      errorCategory: "cancelled",
      message: "Career workflow request was cancelled.",
      durationMs: Date.now() - startedAt,
    };
  }
  callerSignal.addEventListener("abort", onCallerAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(10, timeoutMs));

  let abortRejectListener: (() => void) | null = null;
  try {
    const transportPromise = transport(
      settings,
      budget.conversation,
      budget.requestedOutputTokens,
      controller.signal,
    );
    transportPromise.catch(() => undefined);

    const abortPromise = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) {
        reject(new DOMException("Career workflow aborted", "AbortError"));
        return;
      }
      abortRejectListener = (): void => {
        reject(
          new DOMException(
            timedOut ? "Career workflow timed out" : "Career workflow aborted",
            "AbortError",
          ),
        );
      };
      controller.signal.addEventListener("abort", abortRejectListener, { once: true });
    });

    const res = await Promise.race([transportPromise, abortPromise]);

    if (callerSignal.aborted || (isCurrentRequest && !isCurrentRequest())) {
      return {
        ok: false,
        requestId: request.requestId,
        workflowId: request.workflowId,
        provider,
        model,
        errorCode: "cancelled",
        errorCategory: "cancelled",
        message: "Superseded or cancelled before completion.",
        durationMs: Date.now() - startedAt,
      };
    }

    if (timedOut) {
      return {
        ok: false,
        requestId: request.requestId,
        workflowId: request.workflowId,
        provider,
        model,
        errorCode: "timeout",
        errorCategory: "timeout",
        message: "The career workflow timed out before finishing. Try again or switch to a faster model.",
        durationMs: Date.now() - startedAt,
      };
    }

    const parsed = parseCareerWorkflowOutput(res.text, request.workflowId);
    if (!parsed.markdown) {
      return {
        ok: false,
        requestId: request.requestId,
        workflowId: request.workflowId,
        provider,
        model,
        errorCode: "provider-error",
        errorCategory: "server",
        message: "The AI provider returned an empty response. Try again or shorten the input.",
        durationMs: Date.now() - startedAt,
      };
    }

    const validationAudit = isCvRewriteWorkflow(request.workflowId)
      ? validateRefinedCvOutput({
          originalMarkdown: request.activeResumeMarkdown ?? "",
          refinedMarkdown: parsed.markdown,
          careerProfile,
          jobDescriptionText: request.jobDescriptionText,
        })
      : undefined;

    return {
      ok: true,
      requestId: request.requestId,
      workflowId: request.workflowId,
      provider,
      model,
      output: parsed,
      skillUsed: {
        skillId: loadedSkill.skillId,
        source: loadedSkill.source,
        resolvedFrom: loadedSkill.resolvedFrom,
      },
      ...(validationAudit ? { validationAudit } : {}),
      estimatedInputTokens: budget.estimatedInputTokens,
      budgetWarnings: budget.warnings,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    if (callerSignal.aborted) {
      return {
        ok: false,
        requestId: request.requestId,
        workflowId: request.workflowId,
        provider,
        model,
        errorCode: "cancelled",
        errorCategory: "cancelled",
        message: "Career workflow request was cancelled.",
        durationMs: Date.now() - startedAt,
      };
    }
    if (err instanceof ContextBudgetError) {
      return {
        ok: false,
        requestId: request.requestId,
        workflowId: request.workflowId,
        provider,
        model,
        errorCode: "context-length",
        errorCategory: "context-length",
        message: err.message,
        durationMs: Date.now() - startedAt,
      };
    }

    const category =
      err instanceof CategorizedStreamError
        ? err.category
        : classifyProviderError(err, { secrets, timedOut });
    const message =
      err instanceof CategorizedStreamError
        ? redactSecrets(err.message, secrets)
        : redactSecrets(formatProviderError(provider, err, { secrets, timedOut }).message, secrets);
    return {
      ok: false,
      requestId: request.requestId,
      workflowId: request.workflowId,
      provider,
      model,
      errorCode:
        timedOut || category === "timeout"
          ? "timeout"
          : category === "missing-config"
            ? "missing-config"
            : category === "context-length"
              ? "context-length"
              : "provider-error",
      errorCategory: category,
      message,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener("abort", onCallerAbort);
    if (abortRejectListener) {
      controller.signal.removeEventListener("abort", abortRejectListener);
    }
  }
}
