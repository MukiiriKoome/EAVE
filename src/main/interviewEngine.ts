import { classifyProviderError, formatProviderError, redactSecrets } from "../shared/feedback";
import {
  getProviderSelectedModel,
  isExternalProviderDestination,
  isLikelyReasoningModel,
} from "../shared/providers";
import type { LlmConversation, LlmProviderId, ModelInfo, Settings } from "../shared/types";
import { isMasterProfile, normalizeMasterProfile, type CareerProfileUnion, type MasterProfile } from "../shared/career";
import {
  clampInterviewScore,
  computeDeterministicInterviewAssessment,
  computeInterviewPacingPlan,
  createInterviewConfig,
  createInterviewSessionFromConfig,
  isExplicitSkipCommand,
  parseInterviewerFinalNarrativeJson,
  parseInterviewerOpeningJson,
  parseInterviewerTurnJson,
  validateInterviewConfigReady,
  type InterviewAnswerRecord,
  type InterviewConfig,
  type InterviewEvaluationRecord,
  type InterviewFinalReport,
  type InterviewQuestionRecord,
  type InterviewSession,
} from "../shared/interview";
import {
  buildInterviewFinalSynthesisPayload,
  buildInterviewOpeningPayload,
  buildInterviewTurnPayload,
  type InterviewPromptPayload,
} from "../shared/interviewPrompt";
import {
  validateInterviewEndPayload,
  validateInterviewSessionActionPayload,
  validateInterviewStartPayload,
  validateInterviewSubmitPayload,
} from "../shared/ipcValidation";
import {
  budgetConversation,
  ContextBudgetError,
  resolveModelContextWindow,
  type SystemContextBlock,
} from "./llm/budget";
import { collectKnownSecrets } from "./llm/providerService";

export const INTERVIEW_ENGINE_TIMEOUT_MS = 65_000;

export type InterviewEngineTransport = (
  settings: Settings,
  conversation: LlmConversation,
  maxTokens: number,
  signal: AbortSignal,
) => Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }>;

export type InterviewEngineErrorCode =
  | "consent-required"
  | "missing-config"
  | "invalid-state"
  | "stale-session"
  | "cancelled"
  | "timeout"
  | "context-length"
  | "provider-error";

export interface InterviewEngineResult {
  ok: boolean;
  session?: InterviewSession;
  career?: MasterProfile;
  errorCode?: InterviewEngineErrorCode;
  message?: string;
}

function makeEntityId(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function resolveInterviewOutputLimit(
  settings: Settings,
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined,
): number {
  const provider = settings.llm.provider;
  const model = getProviderSelectedModel(settings.llm, provider);
  const info = getModelInfo?.(provider, model) ?? null;
  const spec = resolveModelContextWindow(provider, info, undefined, model);
  if (isLikelyReasoningModel(provider, model, info)) {
    return spec.tokens >= 16_384 ? 4_096 : 2_560;
  }
  if (spec.tokens >= 32_768) return 2_048;
  if (spec.tokens >= 12_000) return 1_200;
  return 700;
}

async function runBudgetedInterviewCompletion(opts: {
  settings: Settings;
  payload: InterviewPromptPayload;
  callerSignal: AbortSignal;
  transport: InterviewEngineTransport;
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined;
  timeoutMs?: number;
}): Promise<
  | { ok: true; text: string }
  | { ok: false; errorCode: InterviewEngineErrorCode; message: string }
> {
  const {
    settings,
    payload,
    callerSignal,
    transport,
    getModelInfo,
    timeoutMs = INTERVIEW_ENGINE_TIMEOUT_MS,
  } = opts;
  const provider = settings.llm.provider;
  const model = getProviderSelectedModel(settings.llm, provider);
  const secrets = collectKnownSecrets(settings);
  const desiredOutputTokens = resolveInterviewOutputLimit(settings, getModelInfo);

  const budget = budgetConversation({
    provider,
    model,
    modelInfo: getModelInfo?.(provider, model) ?? null,
    conversation: payload.conversation,
    systemEssential: payload.systemEssential,
    systemContextBlocks: payload.systemContextBlocks as SystemContextBlock[],
    desiredOutputTokens,
  });

  if (!budget.ok) {
    return {
      ok: false,
      errorCode: "context-length",
      message: budget.message,
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = (): void => controller.abort();
  if (callerSignal.aborted) {
    return { ok: false, errorCode: "cancelled", message: "Interview request was cancelled." };
  }
  callerSignal.addEventListener("abort", onCallerAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(10, timeoutMs));

  let abortListener: (() => void) | null = null;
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
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      abortListener = (): void => {
        reject(new DOMException(timedOut ? "Timed out" : "Aborted", "AbortError"));
      };
      controller.signal.addEventListener("abort", abortListener, { once: true });
    });

    const result = await Promise.race([transportPromise, abortPromise]);
    if (callerSignal.aborted) {
      return { ok: false, errorCode: "cancelled", message: "Interview request was cancelled." };
    }
    if (timedOut) {
      return {
        ok: false,
        errorCode: "timeout",
        message: "The AI interviewer timed out before responding. Retry to continue safely.",
      };
    }
    if (!result.text?.trim()) {
      return {
        ok: false,
        errorCode: "provider-error",
        message: "The AI provider returned an empty interviewer response.",
      };
    }
    return { ok: true, text: result.text };
  } catch (err) {
    if (callerSignal.aborted) {
      return { ok: false, errorCode: "cancelled", message: "Interview request was cancelled." };
    }
    if (err instanceof ContextBudgetError) {
      return { ok: false, errorCode: "context-length", message: err.message };
    }
    const category = classifyProviderError(err, { secrets, timedOut });
    const message = redactSecrets(
      formatProviderError(provider, err, { secrets, timedOut }).message,
      secrets,
    );
    return {
      ok: false,
      errorCode:
        timedOut || category === "timeout"
          ? "timeout"
          : category === "missing-config"
            ? "missing-config"
            : category === "context-length"
              ? "context-length"
              : "provider-error",
      message,
    };
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener("abort", onCallerAbort);
    if (abortListener) controller.signal.removeEventListener("abort", abortListener);
  }
}

function upsertConfigAndSession(
  career: MasterProfile,
  session: InterviewSession,
  configToSave?: InterviewConfig,
): MasterProfile {
  const existingConfigs = career.interviewConfigs ?? [];
  const nextConfigs = configToSave
    ? [configToSave, ...existingConfigs.filter((c) => c.id !== configToSave.id)].slice(0, 30)
    : existingConfigs;

  const existingSessions = career.interviewSessions ?? [];
  const nextExistingSessions =
    session.status === "active"
      ? existingSessions
          .filter((s) => s.id !== session.id)
          .map((s) =>
            s.status === "active"
              ? { ...s, status: "paused" as const, updatedAt: Math.max(s.updatedAt, session.updatedAt) }
              : s,
          )
      : existingSessions.filter((s) => s.id !== session.id);

  const nextSessions = [session, ...nextExistingSessions].slice(0, 40);

  return normalizeMasterProfile({
    ...career,
    updatedAt: Math.max(career.updatedAt, session.updatedAt),
    interviewConfigs: nextConfigs,
    interviewSessions: nextSessions,
  });
}

function checkExternalConsent(
  settings: Settings,
  career: CareerProfileUnion,
  userConfirmedExternalSend?: boolean,
): boolean {
  if (!isExternalProviderDestination(settings.llm.provider, settings.endpoints)) return true;
  if (career.contextSettings.allowExternalAiProcessing) return true;
  return Boolean(userConfirmedExternalSend);
}

/** Starts a new Interview Practice session from a saved or inline configuration. */
export async function startInterviewSessionWithTransport(opts: {
  career: CareerProfileUnion;
  settings: Settings;
  configId?: string;
  inlineConfig?: Partial<InterviewConfig>;
  conversationId: string;
  userConfirmedExternalSend?: boolean;
  callerSignal: AbortSignal;
  transport: InterviewEngineTransport;
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined;
  now?: number;
}): Promise<InterviewEngineResult> {
  if (!isMasterProfile(opts.career)) {
    return {
      ok: false,
      errorCode: "invalid-state",
      message: "Interview sessions require Career v2 MasterProfile storage.",
    };
  }

  const now = opts.now ?? Date.now();
  const savedConfigs = opts.career.interviewConfigs ?? [];
  const baseConfig =
    (opts.configId ? savedConfigs.find((c) => c.id === opts.configId) : undefined) ??
    (opts.inlineConfig ? createInterviewConfig(opts.inlineConfig, now) : undefined);

  if (!baseConfig) {
    return {
      ok: false,
      errorCode: "missing-config",
      message: "Create an interview configuration before starting an interview.",
    };
  }

  const readyCheck = validateInterviewConfigReady(baseConfig, opts.career);
  if (!readyCheck.valid) {
    return {
      ok: false,
      errorCode: "missing-config",
      message: `Complete required interview setup: ${readyCheck.missingFields.join(" and ")}.`,
    };
  }

  const externalConsented = checkExternalConsent(
    opts.settings,
    opts.career,
    opts.userConfirmedExternalSend,
  );
  if (!externalConsented) {
    return {
      ok: false,
      errorCode: "consent-required",
      message: `Confirm before sending your interview details and answer stream to ${opts.settings.llm.provider}.`,
    };
  }

  const session = createInterviewSessionFromConfig({
    config: baseConfig,
    career: opts.career,
    conversationId: opts.conversationId,
    externalAiConsented: Boolean(
      opts.career.contextSettings.allowExternalAiProcessing || opts.userConfirmedExternalSend,
    ),
    now,
  });

  const payload = buildInterviewOpeningPayload(session);
  const completion = await runBudgetedInterviewCompletion({
    settings: opts.settings,
    payload,
    callerSignal: opts.callerSignal,
    transport: opts.transport,
    getModelInfo: opts.getModelInfo,
  });

  if (!completion.ok) {
    return { ok: false, errorCode: completion.errorCode, message: completion.message };
  }

  const opening = parseInterviewerOpeningJson(
    completion.text,
    session.focusAreas[0] || "Role fundamentals",
  );
  if (!opening) {
    return {
      ok: false,
      errorCode: "provider-error",
      message: "The AI interviewer returned an unexpected opening format. Please try again.",
    };
  }

  const q1: InterviewQuestionRecord = {
    id: makeEntityId("iq"),
    index: 1,
    kind: "main",
    focusArea: opening.focusArea,
    targetSkill: opening.targetSkill,
    questionType: opening.questionType,
    promptText: opening.questionText,
    askedAt: now,
    status: "asked",
  };

  const activeSession: InterviewSession = {
    ...session,
    introText: opening.introText,
    currentQuestionId: q1.id,
    questions: [q1],
    messages: [
      {
        id: makeEntityId("im"),
        role: "interviewer",
        text: opening.introText,
        createdAt: now,
      },
      {
        id: makeEntityId("im"),
        role: "interviewer",
        text: q1.promptText,
        questionId: q1.id,
        createdAt: now + 1,
      },
    ],
    updatedAt: now,
  };

  const nextCareer = upsertConfigAndSession(opts.career, activeSession, baseConfig);
  return { ok: true, session: activeSession, career: nextCareer };
}

/**
 * Evaluates a candidate response, explicit skip, or clarification request against the active question.
 * Protects against duplicate submissions and preserves answer state on scoring failure for retry.
 */
export async function submitInterviewAnswerWithTransport(opts: {
  career: CareerProfileUnion;
  settings: Settings;
  sessionId: string;
  answerText: string;
  submissionKey: string;
  inputSource: "manual" | "voice";
  userConfirmedExternalSend?: boolean;
  callerSignal: AbortSignal;
  transport: InterviewEngineTransport;
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined;
  onBeforeEvaluate?: (session: InterviewSession, career: MasterProfile) => void;
  now?: number;
}): Promise<InterviewEngineResult> {
  if (!isMasterProfile(opts.career)) {
    return {
      ok: false,
      errorCode: "invalid-state",
      message: "Interview sessions require Career v2 storage.",
    };
  }

  const now = opts.now ?? Date.now();
  const existingSession = (opts.career.interviewSessions ?? []).find(
    (s) => s.id === opts.sessionId,
  );
  if (!existingSession) {
    return { ok: false, errorCode: "invalid-state", message: "Interview session not found." };
  }
  if (existingSession.status !== "active") {
    return {
      ok: false,
      errorCode: "invalid-state",
      message:
        existingSession.status === "paused" || existingSession.status === "interrupted"
          ? "Resume the interview session before submitting another answer."
          : "This interview session is already completed.",
    };
  }

  const currentQuestion = existingSession.questions.find(
    (q) => q.id === existingSession.currentQuestionId,
  );
  if (!currentQuestion) {
    return {
      ok: false,
      errorCode: "invalid-state",
      message: "No active question found for this interview session.",
    };
  }

  const cleanAnswer = opts.answerText.trim();
  if (!cleanAnswer) {
    return { ok: false, errorCode: "invalid-state", message: "Enter an answer before submitting." };
  }

  if (
    !checkExternalConsent(
      opts.settings,
      opts.career,
      opts.userConfirmedExternalSend || existingSession.externalAiConsented,
    )
  ) {
    return {
      ok: false,
      errorCode: "consent-required",
      message: `Confirm before sending your answer to ${opts.settings.llm.provider}.`,
    };
  }

  const evaluatedAnswerIds = new Set(existingSession.evaluations.map((ev) => ev.answerId));
  const existingDuplicate = existingSession.answers.find(
    (a) => a.submissionKey === opts.submissionKey,
  );
  const alreadyProcessed = existingDuplicate
    ? evaluatedAnswerIds.has(existingDuplicate.id) || existingDuplicate.isClarificationRequest === true
    : false;
  if (existingDuplicate && alreadyProcessed) {
    return { ok: true, session: existingSession, career: opts.career };
  }
  if (existingDuplicate && existingDuplicate.questionId !== currentQuestion.id) {
    return {
      ok: false,
      errorCode: "invalid-state",
      message: "That submission belongs to an earlier question.",
    };
  }
  if (existingSession.evaluations.some((ev) => ev.questionId === currentQuestion.id)) {
    return {
      ok: false,
      errorCode: "invalid-state",
      message: "The current question has already been evaluated.",
    };
  }

  const reusableUnscoredAnswer =
    existingDuplicate &&
    existingDuplicate.questionId === currentQuestion.id &&
    !existingDuplicate.isClarificationRequest
      ? existingDuplicate
      : undefined;

  // Prune any stale unscored non-clarification answers (e.g. from an earlier abandoned/failed key
  // on this question or hypothetical duplicate records) while keeping evaluated answers,
  // clarifications, and the single reused answer record intact.
  const staleAnswerIds = new Set<string>(
    existingSession.answers
      .filter(
        (a) =>
          !evaluatedAnswerIds.has(a.id) &&
          !a.isClarificationRequest &&
          a.id !== reusableUnscoredAnswer?.id &&
          (a.submissionKey === opts.submissionKey || a.questionId === currentQuestion.id),
      )
      .map((a) => a.id),
  );

  // Record answer safely before contacting the LLM (preventing duplicate appends on retry)
  const cleanTruncated = cleanAnswer.slice(0, 8000);
  const answerRecord: InterviewAnswerRecord = reusableUnscoredAnswer
    ? {
        ...reusableUnscoredAnswer,
        text: cleanTruncated,
        inputSource: opts.inputSource,
        isExplicitSkip: isExplicitSkipCommand(cleanTruncated),
      }
    : {
        id: makeEntityId("ia"),
        questionId: currentQuestion.id,
        submissionKey: opts.submissionKey,
        text: cleanTruncated,
        inputSource: opts.inputSource,
        isClarificationRequest: false,
        isExplicitSkip: isExplicitSkipCommand(cleanTruncated),
        submittedAt: now,
      };

  const keptAnswers = existingSession.answers
    .filter((a) => !staleAnswerIds.has(a.id))
    .map((a) => (reusableUnscoredAnswer && a.id === answerRecord.id ? answerRecord : a));
  const finalAnswers = reusableUnscoredAnswer ? keptAnswers : [...keptAnswers, answerRecord];

  let seenCandidateMsgForAnswer = false;
  const keptMessages = existingSession.messages
    .filter((m) => {
      if (m.role === "candidate" && m.answerId && staleAnswerIds.has(m.answerId)) {
        return false;
      }
      if (reusableUnscoredAnswer && m.role === "candidate" && m.answerId === answerRecord.id) {
        if (seenCandidateMsgForAnswer) return false;
        seenCandidateMsgForAnswer = true;
      }
      return true;
    })
    .map((m) =>
      reusableUnscoredAnswer && m.role === "candidate" && m.answerId === answerRecord.id
        ? { ...m, text: answerRecord.text }
        : m,
    );
  const finalMessages =
    reusableUnscoredAnswer && seenCandidateMsgForAnswer
      ? keptMessages
      : [
          ...keptMessages,
          {
            id: makeEntityId("im"),
            role: "candidate" as const,
            text: answerRecord.text,
            questionId: currentQuestion.id,
            answerId: answerRecord.id,
            createdAt: now,
          },
        ];

  const sessionWithAnswer: InterviewSession = {
    ...existingSession,
    answers: finalAnswers,
    messages: finalMessages,
    updatedAt: now,
  };

  const elapsedAdd =
    sessionWithAnswer.lastResumedAt && now > sessionWithAnswer.lastResumedAt
      ? now - sessionWithAnswer.lastResumedAt
      : 0;
  const sessionWithTime: InterviewSession = {
    ...sessionWithAnswer,
    activeDurationMs: sessionWithAnswer.activeDurationMs + elapsedAdd,
    lastResumedAt: now,
    lastFailedSubmission: undefined,
  };

  if (opts.onBeforeEvaluate) {
    const pendingSession: InterviewSession = {
      ...existingSession,
      lastFailedSubmission: {
        questionId: currentQuestion.id,
        answerId: answerRecord.id,
        answerText: answerRecord.text,
        errorMessage: "Answer evaluation was interrupted before completion. Retry to score this answer.",
        failedAt: now,
      },
      updatedAt: now,
    };
    opts.onBeforeEvaluate(pendingSession, upsertConfigAndSession(opts.career, pendingSession));
  }

  const payload = buildInterviewTurnPayload({
    session: sessionWithTime,
    currentQuestion,
    candidateAnswer: answerRecord.text,
    explicitSkipHint: answerRecord.isExplicitSkip,
  });

  const completion = await runBudgetedInterviewCompletion({
    settings: opts.settings,
    payload,
    callerSignal: opts.callerSignal,
    transport: opts.transport,
    getModelInfo: opts.getModelInfo,
  });

  if (!completion.ok) {
    const failedSession: InterviewSession = {
      ...sessionWithTime,
      lastFailedSubmission: {
        questionId: currentQuestion.id,
        answerId: answerRecord.id,
        answerText: answerRecord.text,
        errorMessage: completion.message,
        failedAt: now,
      },
      updatedAt: now,
    };
    const failedCareer = upsertConfigAndSession(opts.career, failedSession);
    return {
      ok: false,
      session: failedSession,
      career: failedCareer,
      errorCode: completion.errorCode,
      message: completion.message,
    };
  }

  const parsedTurn = parseInterviewerTurnJson(completion.text);
  if (!parsedTurn) {
    const failedSession: InterviewSession = {
      ...sessionWithTime,
      lastFailedSubmission: {
        questionId: currentQuestion.id,
        answerId: answerRecord.id,
        answerText: answerRecord.text,
        errorMessage: "Could not parse the interviewer evaluation cleanly. Retry to score this answer.",
        failedAt: now,
      },
      updatedAt: now,
    };
    const failedCareer = upsertConfigAndSession(opts.career, failedSession);
    return {
      ok: false,
      session: failedSession,
      career: failedCareer,
      errorCode: "provider-error",
      message: "Could not parse the interviewer evaluation cleanly. Retry without losing your answer.",
    };
  }

  // Case 1: Clarification request — do NOT score and do NOT advance question.
  if (parsedTurn.intent === "clarification") {
    const updatedAnswers = sessionWithTime.answers.map((a) =>
      a.id === answerRecord.id ? { ...a, isClarificationRequest: true, isExplicitSkip: false } : a,
    );
    const nextSession: InterviewSession = {
      ...sessionWithTime,
      answers: updatedAnswers,
      questions: sessionWithTime.questions.map((q) =>
        q.id === currentQuestion.id ? { ...q, status: "clarification-requested" } : q,
      ),
      clarifications: [
        ...sessionWithTime.clarifications,
        {
          id: makeEntityId("ic"),
          questionId: currentQuestion.id,
          requestText: answerRecord.text,
          rephrasedQuestion: parsedTurn.clarificationReply || currentQuestion.promptText,
          createdAt: now,
        },
      ],
      messages: [
        ...sessionWithTime.messages,
        {
          id: makeEntityId("im"),
          role: "interviewer",
          text: parsedTurn.clarificationReply || currentQuestion.promptText,
          questionId: currentQuestion.id,
          createdAt: now + 1,
        },
      ],
      updatedAt: now,
    };
    return {
      ok: true,
      session: nextSession,
      career: upsertConfigAndSession(opts.career, nextSession),
    };
  }

  // Case 2: Attempted answer or explicit skip
  const isSkip = answerRecord.isExplicitSkip || parsedTurn.intent === "skip";
  const enforcedScore = isSkip
    ? 0
    : Math.max(1, clampInterviewScore(parsedTurn.score ?? 0));

  const evaluationRecord: InterviewEvaluationRecord = {
    id: makeEntityId("iev"),
    questionId: currentQuestion.id,
    answerId: answerRecord.id,
    score: enforcedScore,
    earnedMarks: isSkip
      ? "Skipped without attempting an answer."
      : parsedTurn.earnedMarks || "Marks awarded for relevant points shared.",
    deductionReason: isSkip
      ? "Question explicitly skipped (0/10)."
      : parsedTurn.deductionReason ||
        (enforcedScore >= 10
          ? "Answered the question completely with concrete evidence."
          : "See specific evidence gap above."),
    feedback: parsedTurn.feedback,
    exampleAnswer: parsedTurn.exampleAnswer,
    ...(parsedTurn.optionalWordingSuggestion
      ? { optionalWordingSuggestion: parsedTurn.optionalWordingSuggestion }
      : {}),
    evaluatedAt: now,
  };

  const feedbackMsgText = [
    `Score: ${evaluationRecord.score}/10`,
    evaluationRecord.feedback,
    evaluationRecord.optionalWordingSuggestion
      ? `Optional wording note: ${evaluationRecord.optionalWordingSuggestion}`
      : "",
    `10/10 Example Answer: ${evaluationRecord.exampleAnswer}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  let nextSession: InterviewSession = {
    ...sessionWithTime,
    questions: sessionWithTime.questions.map((q) =>
      q.id === currentQuestion.id ? { ...q, status: isSkip ? "skipped" : "answered" } : q,
    ),
    evaluations: [...sessionWithTime.evaluations, evaluationRecord],
    messages: [
      ...sessionWithTime.messages,
      {
        id: makeEntityId("im"),
        role: "feedback",
        text: feedbackMsgText,
        questionId: currentQuestion.id,
        answerId: answerRecord.id,
        evaluationId: evaluationRecord.id,
        score: evaluationRecord.score,
        feedback: evaluationRecord.feedback,
        exampleAnswer: evaluationRecord.exampleAnswer,
        ...(evaluationRecord.optionalWordingSuggestion
          ? { optionalWordingSuggestion: evaluationRecord.optionalWordingSuggestion }
          : {}),
        createdAt: now + 1,
      },
    ],
    updatedAt: now,
  };

  const pacing = computeInterviewPacingPlan(nextSession);
  let effectiveNextAction = parsedTurn.nextAction;
  if (
    effectiveNextAction === "ask_followup" &&
    pacing.followUpsForCurrentMain >= pacing.maxFollowUpsPerMain
  ) {
    effectiveNextAction = pacing.uncoveredFocusAreas.length > 0 ? "ask_next_main" : "complete_interview";
  }

  if (
    (effectiveNextAction === "ask_followup" || effectiveNextAction === "ask_next_main") &&
    parsedTurn.nextQuestion
  ) {
    const isFollowUp = effectiveNextAction === "ask_followup";
    const mainParentId =
      currentQuestion.kind === "main" ? currentQuestion.id : currentQuestion.parentQuestionId;
    const nextQ: InterviewQuestionRecord = {
      id: makeEntityId("iq"),
      index: nextSession.questions.length + 1,
      kind: isFollowUp ? "followup" : "main",
      ...(isFollowUp && mainParentId ? { parentQuestionId: mainParentId } : {}),
      focusArea: isFollowUp
        ? currentQuestion.focusArea
        : parsedTurn.nextQuestion.focusArea || pacing.nextRecommendedFocusArea,
      targetSkill: parsedTurn.nextQuestion.targetSkill || currentQuestion.targetSkill,
      questionType: parsedTurn.nextQuestion.questionType,
      promptText: parsedTurn.nextQuestion.promptText,
      askedAt: now + 2,
      status: "asked",
    };
    nextSession = {
      ...nextSession,
      currentQuestionId: nextQ.id,
      questions: [...nextSession.questions, nextQ],
      messages: [
        ...nextSession.messages,
        {
          id: makeEntityId("im"),
          role: "interviewer",
          text: nextQ.promptText,
          questionId: nextQ.id,
          createdAt: now + 2,
        },
      ],
    };
    return {
      ok: true,
      session: nextSession,
      career: upsertConfigAndSession(opts.career, nextSession),
    };
  }

  // Interview complete — synthesize final report cleanly
  return finishInterviewSessionWithTransport({
    career: upsertConfigAndSession(opts.career, nextSession),
    settings: opts.settings,
    sessionId: nextSession.id,
    callerSignal: opts.callerSignal,
    transport: opts.transport,
    getModelInfo: opts.getModelInfo,
    now,
  });
}

export function pauseInterviewSessionInCareer(
  career: CareerProfileUnion,
  sessionId: string,
  targetStatus: "paused" | "interrupted" = "paused",
  now = Date.now(),
): { career: MasterProfile; session: InterviewSession } | null {
  if (!isMasterProfile(career)) return null;
  const existing = (career.interviewSessions ?? []).find((s) => s.id === sessionId);
  if (!existing) return null;
  if (existing.status === "completed") {
    return { career, session: existing };
  }
  const addMs =
    existing.status === "active" && existing.lastResumedAt && now > existing.lastResumedAt
      ? now - existing.lastResumedAt
      : 0;
  const updated: InterviewSession = {
    ...existing,
    status: targetStatus,
    activeDurationMs: existing.activeDurationMs + addMs,
    lastResumedAt: undefined,
    updatedAt: now,
  };
  return {
    session: updated,
    career: upsertConfigAndSession(career, updated),
  };
}

export function resumeInterviewSessionInCareer(
  career: CareerProfileUnion,
  sessionId: string,
  now = Date.now(),
): { career: MasterProfile; session: InterviewSession } | null {
  if (!isMasterProfile(career)) return null;
  const existing = (career.interviewSessions ?? []).find((s) => s.id === sessionId);
  if (!existing || existing.status === "completed") return null;
  const updated: InterviewSession = {
    ...existing,
    status: "active",
    lastResumedAt: now,
    updatedAt: now,
  };
  return {
    session: updated,
    career: upsertConfigAndSession(career, updated),
  };
}

export async function finishInterviewSessionWithTransport(opts: {
  career: CareerProfileUnion;
  settings: Settings;
  sessionId: string;
  callerSignal: AbortSignal;
  transport: InterviewEngineTransport;
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined;
  onBeforeEvaluate?: (session: InterviewSession, career: MasterProfile) => void;
  now?: number;
}): Promise<InterviewEngineResult> {
  if (!isMasterProfile(opts.career)) {
    return { ok: false, errorCode: "invalid-state", message: "Career v2 profile required." };
  }
  const now = opts.now ?? Date.now();
  const existing = (opts.career.interviewSessions ?? []).find((s) => s.id === opts.sessionId);
  if (!existing) {
    return { ok: false, errorCode: "invalid-state", message: "Interview session not found." };
  }
  if (existing.status === "completed" && existing.finalReport) {
    return { ok: true, session: existing, career: opts.career };
  }

  const addMs =
    existing.status === "active" && existing.lastResumedAt && now > existing.lastResumedAt
      ? now - existing.lastResumedAt
      : 0;
  const closedBase: InterviewSession = {
    ...existing,
    status: "completed",
    activeDurationMs: existing.activeDurationMs + addMs,
    lastResumedAt: undefined,
    endedAt: now,
    currentQuestionId: undefined,
    updatedAt: now,
  };

  const deterministic = computeDeterministicInterviewAssessment(closedBase, now);
  let finalReport: InterviewFinalReport = deterministic;

  if (
    closedBase.evaluations.length > 0 &&
    checkExternalConsent(opts.settings, opts.career, closedBase.externalAiConsented)
  ) {
    const focusLines = deterministic.focusAreaAssessments.map(
      (f) =>
        `- ${f.focusArea}: ${f.covered ? `${f.averageScore}/10` : "not covered"} (${f.mainQuestionsCount} main, ${f.followUpQuestionsCount} follow-up)`,
    );
    const payload = buildInterviewFinalSynthesisPayload(
      closedBase,
      deterministic.overallScore,
      focusLines,
    );
    const synthesis = await runBudgetedInterviewCompletion({
      settings: opts.settings,
      payload,
      callerSignal: opts.callerSignal,
      transport: opts.transport,
      getModelInfo: opts.getModelInfo,
      timeoutMs: 35_000,
    });
    if (synthesis.ok) {
      const narrative = parseInterviewerFinalNarrativeJson(synthesis.text);
      if (narrative) {
        const byArea = new Map(
          narrative.focusAreaSummaries.map((f) => [f.focusArea.toLowerCase(), f.assessment]),
        );
        finalReport = {
          ...deterministic,
          focusAreaAssessments: deterministic.focusAreaAssessments.map((fa) => ({
            ...fa,
            assessment: byArea.get(fa.focusArea.toLowerCase()) || fa.assessment,
          })),
          strengthsDemonstrated:
            narrative.strengthsDemonstrated.length > 0
              ? narrative.strengthsDemonstrated
              : deterministic.strengthsDemonstrated,
          keyWeaknesses:
            narrative.keyWeaknesses.length > 0
              ? narrative.keyWeaknesses
              : deterministic.keyWeaknesses,
          overallAssessment: narrative.overallAssessment || deterministic.overallAssessment,
          biggestSingleImprovement:
            narrative.biggestSingleImprovement || deterministic.biggestSingleImprovement,
        };
      }
    }
  }

  const completedSession: InterviewSession = {
    ...closedBase,
    finalReport,
    messages: [
      ...closedBase.messages,
      {
        id: makeEntityId("im"),
        role: "system",
        text: `Interview completed — Overall practice score: ${finalReport.overallScore}/10. Top improvement: ${finalReport.biggestSingleImprovement}`,
        score: finalReport.overallScore,
        createdAt: now + 1,
      },
    ],
  };

  return {
    ok: true,
    session: completedSession,
    career: upsertConfigAndSession(opts.career, completedSession),
  };
}

/**
 * Transitions any stale `status: "active"` sessions persisted before an unclean app exit to
 * `"interrupted"` on startup so they can be explicitly resumed without losing progress.
 */
export function recoverInterruptedInterviewSessions(
  career: CareerProfileUnion,
  now = Date.now(),
): { career: CareerProfileUnion; changed: boolean } {
  if (!isMasterProfile(career) || !career.interviewSessions?.length) {
    return { career, changed: false };
  }
  let changed = false;
  const nextSessions = career.interviewSessions.map((sess) => {
    if (sess.status !== "active") return sess;
    changed = true;
    return {
      ...sess,
      status: "interrupted" as const,
      lastResumedAt: undefined,
      updatedAt: now,
    };
  });
  if (!changed) return { career, changed: false };
  return {
    changed: true,
    career: normalizeMasterProfile({
      ...career,
      interviewSessions: nextSessions,
    }),
  };
}

type InterviewAbortReason =
  | "cancel"
  | "invalidate"
  | "pause"
  | "end"
  | "destroyed"
  | "superseded";

interface ActiveInterviewRequest {
  controller: AbortController;
  senderId: number;
  sessionId?: string;
  sessionGeneration: number;
  abortReason?: InterviewAbortReason;
}

export interface InterviewIpcCoordinatorDeps {
  getSenderGeneration: (senderId: number) => number;
  trackSenderGeneration: (senderId: number, generation: number) => void;
  getCareerProfile: () => CareerProfileUnion;
  saveCareerProfile: (profile: CareerProfileUnion) => CareerProfileUnion;
  getSettings: () => Settings;
  getModelInfo?: (provider: LlmProviderId, model: string) => ModelInfo | null | undefined;
  runTransport: (
    settings: Settings,
    conversation: LlmConversation,
    maxTokens: number,
    signal: AbortSignal,
    meta: { requestId: string; totalTimeoutMs: number },
  ) => Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }>;
  now?: () => number;
}

export interface InterviewIpcCoordinator {
  start: (
    senderId: number,
    rawPayload: unknown,
    isSenderAlive: () => boolean,
  ) => Promise<InterviewEngineResult>;
  submitAnswer: (
    senderId: number,
    rawPayload: unknown,
    isSenderAlive: () => boolean,
  ) => Promise<InterviewEngineResult>;
  pause: (senderId: number, rawPayload: unknown) => InterviewEngineResult;
  resume: (senderId: number, rawPayload: unknown) => InterviewEngineResult;
  end: (
    senderId: number,
    rawPayload: unknown,
    isSenderAlive: () => boolean,
  ) => Promise<InterviewEngineResult>;
  cancel: (senderId: number, requestId: string) => boolean;
  invalidateSender: (senderId: number) => number;
  abortAll: () => number;
  activeCount: () => number;
}

/**
 * Coordinates interview IPC requests in main with strict per-sender `sessionGeneration` checks,
 * per-session serialization against concurrent updates, and post-await stale-write guards.
 */
export function createInterviewIpcCoordinator(
  deps: InterviewIpcCoordinatorDeps,
): InterviewIpcCoordinator {
  const activeRequests = new Map<string, ActiveInterviewRequest>();
  const sessionQueues = new Map<string, Promise<unknown>>();
  const getNow = deps.now ?? (() => Date.now());

  const abortEntry = (requestId: string, reason: InterviewAbortReason): boolean => {
    const entry = activeRequests.get(requestId);
    if (!entry) return false;
    entry.abortReason = entry.abortReason ?? reason;
    entry.controller.abort();
    activeRequests.delete(requestId);
    return true;
  };

  const abortSessionRequests = (
    sessionId: string,
    senderId: number,
    reason: InterviewAbortReason,
    excludeRequestId?: string,
  ): number => {
    let count = 0;
    for (const [reqId, entry] of activeRequests.entries()) {
      if (
        entry.senderId === senderId &&
        entry.sessionId === sessionId &&
        reqId !== excludeRequestId
      ) {
        abortEntry(reqId, reason);
        count += 1;
      }
    }
    return count;
  };

  const invalidateSender = (senderId: number): number => {
    let count = 0;
    for (const [reqId, entry] of activeRequests.entries()) {
      if (entry.senderId === senderId) {
        abortEntry(reqId, "invalidate");
        count += 1;
      }
    }
    return count;
  };

  const abortAll = (): number => {
    const count = activeRequests.size;
    for (const reqId of [...activeRequests.keys()]) {
      abortEntry(reqId, "destroyed");
    }
    return count;
  };

  const withSessionLock = async <T>(sessionId: string, fn: () => Promise<T>): Promise<T> => {
    const prev = sessionQueues.get(sessionId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const marker = next.then(
      () => undefined,
      () => undefined,
    );
    sessionQueues.set(sessionId, marker);
    try {
      return await next;
    } finally {
      if (sessionQueues.get(sessionId) === marker) {
        sessionQueues.delete(sessionId);
      }
    }
  };

  const staleResponse = (message: string): InterviewEngineResult => ({
    ok: false,
    errorCode: "stale-session",
    message,
  });

  const cancelledResponse = (message: string): InterviewEngineResult => ({
    ok: false,
    errorCode: "cancelled",
    message,
  });

  const isInvalidated = (
    senderId: number,
    entry: ActiveInterviewRequest,
    reqGeneration: number,
  ): boolean =>
    entry.abortReason === "invalidate" || deps.getSenderGeneration(senderId) > reqGeneration;

  return {
    start: async (senderId, rawPayload, isSenderAlive) => {
      const valid = validateInterviewStartPayload(rawPayload);
      if (valid.sessionGeneration < deps.getSenderGeneration(senderId)) {
        return staleResponse("Interview session generation is stale. Reload and try again.");
      }
      if (!isSenderAlive()) {
        return cancelledResponse("Interview window is no longer active.");
      }
      deps.trackSenderGeneration(senderId, valid.sessionGeneration);
      abortEntry(valid.requestId, "superseded");

      const controller = new AbortController();
      const entry: ActiveInterviewRequest = {
        controller,
        senderId,
        sessionGeneration: valid.sessionGeneration,
      };
      activeRequests.set(valid.requestId, entry);

      try {
        const res = await startInterviewSessionWithTransport({
          career: deps.getCareerProfile(),
          settings: deps.getSettings(),
          configId: valid.configId,
          inlineConfig: valid.inlineConfig as Partial<InterviewConfig> | undefined,
          conversationId: valid.conversationId,
          userConfirmedExternalSend: valid.userConfirmedExternalSend,
          callerSignal: controller.signal,
          getModelInfo: deps.getModelInfo,
          now: getNow(),
          transport: (s, conv, maxTok, sig) =>
            deps.runTransport(s, conv, maxTok, sig, {
              requestId: valid.requestId,
              totalTimeoutMs: 62_000,
            }),
        });

        if (isInvalidated(senderId, entry, valid.sessionGeneration)) {
          return staleResponse("Interview session was invalidated while starting.");
        }
        if (controller.signal.aborted || !isSenderAlive()) {
          return cancelledResponse("Interview start was cancelled.");
        }
        if (res.ok && res.career) {
          const saved = deps.saveCareerProfile(res.career) as MasterProfile;
          return { ok: true, session: res.session, career: saved };
        }
        return res;
      } finally {
        if (activeRequests.get(valid.requestId) === entry) {
          activeRequests.delete(valid.requestId);
        }
      }
    },

    submitAnswer: async (senderId, rawPayload, isSenderAlive) => {
      const valid = validateInterviewSubmitPayload(rawPayload);
      if (valid.sessionGeneration < deps.getSenderGeneration(senderId)) {
        return staleResponse(
          "Your interview submission came from an earlier session generation and was rejected.",
        );
      }
      if (!isSenderAlive()) {
        return cancelledResponse("Interview window is no longer active.");
      }
      deps.trackSenderGeneration(senderId, valid.sessionGeneration);
      abortEntry(valid.requestId, "superseded");

      const controller = new AbortController();
      const entry: ActiveInterviewRequest = {
        controller,
        senderId,
        sessionId: valid.sessionId,
        sessionGeneration: valid.sessionGeneration,
      };
      activeRequests.set(valid.requestId, entry);

      try {
        return await withSessionLock(valid.sessionId, async () => {
          if (isInvalidated(senderId, entry, valid.sessionGeneration)) {
            return staleResponse(
              "Your interview session was reset or invalidated before evaluation.",
            );
          }
          if (controller.signal.aborted || !isSenderAlive()) {
            return cancelledResponse("Interview request was cancelled.");
          }

          const careerAtStart = deps.getCareerProfile();
          const res = await submitInterviewAnswerWithTransport({
            career: careerAtStart,
            settings: deps.getSettings(),
            sessionId: valid.sessionId,
            answerText: valid.answerText,
            submissionKey: valid.submissionKey,
            inputSource: valid.inputSource,
            userConfirmedExternalSend: valid.userConfirmedExternalSend,
            callerSignal: controller.signal,
            getModelInfo: deps.getModelInfo,
            now: getNow(),
            onBeforeEvaluate: (_pendingSession, pendingCareer) => {
              deps.saveCareerProfile(pendingCareer);
            },
            transport: (s, conv, maxTok, sig) =>
              deps.runTransport(s, conv, maxTok, sig, {
                requestId: valid.requestId,
                totalTimeoutMs: 62_000,
              }),
          });

          if (isInvalidated(senderId, entry, valid.sessionGeneration)) {
            return staleResponse(
              "Your interview session changed while evaluating this answer; stale result discarded.",
            );
          }
          if (
            entry.abortReason === "pause" ||
            entry.abortReason === "end" ||
            entry.abortReason === "destroyed" ||
            entry.abortReason === "superseded" ||
            !isSenderAlive()
          ) {
            return cancelledResponse("Interview request was cancelled.");
          }

          const latestProfile = deps.getCareerProfile();
          const latestSession = isMasterProfile(latestProfile)
            ? (latestProfile.interviewSessions ?? []).find((s) => s.id === valid.sessionId)
            : undefined;
          if (latestSession && latestSession.status !== "active") {
            return {
              ok: false,
              errorCode: "invalid-state",
              message:
                latestSession.status === "completed"
                  ? "This interview session is already completed."
                  : "Resume the interview session before submitting another answer.",
            };
          }

          if (res.career) {
            const saved = deps.saveCareerProfile(res.career) as MasterProfile;
            return { ...res, career: saved };
          }
          return res;
        });
      } finally {
        if (activeRequests.get(valid.requestId) === entry) {
          activeRequests.delete(valid.requestId);
        }
      }
    },

    pause: (senderId, rawPayload) => {
      const valid = validateInterviewSessionActionPayload(rawPayload);
      if (valid.sessionGeneration < deps.getSenderGeneration(senderId)) {
        return staleResponse("Pause request belonged to an earlier session generation.");
      }
      deps.trackSenderGeneration(senderId, valid.sessionGeneration);
      abortSessionRequests(valid.sessionId, senderId, "pause");

      const paused = pauseInterviewSessionInCareer(
        deps.getCareerProfile(),
        valid.sessionId,
        "paused",
        getNow(),
      );
      if (!paused) {
        return { ok: false, errorCode: "invalid-state", message: "Interview session not found." };
      }
      const saved = deps.saveCareerProfile(paused.career) as MasterProfile;
      return { ok: true, session: paused.session, career: saved };
    },

    resume: (senderId, rawPayload) => {
      const valid = validateInterviewSessionActionPayload(rawPayload);
      if (valid.sessionGeneration < deps.getSenderGeneration(senderId)) {
        return staleResponse("Resume request belonged to an earlier session generation.");
      }
      deps.trackSenderGeneration(senderId, valid.sessionGeneration);

      const resumed = resumeInterviewSessionInCareer(
        deps.getCareerProfile(),
        valid.sessionId,
        getNow(),
      );
      if (!resumed) {
        return {
          ok: false,
          errorCode: "invalid-state",
          message: "Interview session cannot be resumed.",
        };
      }
      const saved = deps.saveCareerProfile(resumed.career) as MasterProfile;
      return { ok: true, session: resumed.session, career: saved };
    },

    end: async (senderId, rawPayload, isSenderAlive) => {
      const valid = validateInterviewEndPayload(rawPayload);
      if (valid.sessionGeneration < deps.getSenderGeneration(senderId)) {
        return staleResponse("End-interview request came from an earlier session generation.");
      }
      if (!isSenderAlive()) {
        return cancelledResponse("Interview window is no longer active.");
      }
      deps.trackSenderGeneration(senderId, valid.sessionGeneration);
      abortEntry(valid.requestId, "superseded");
      abortSessionRequests(valid.sessionId, senderId, "end", valid.requestId);

      const controller = new AbortController();
      const entry: ActiveInterviewRequest = {
        controller,
        senderId,
        sessionId: valid.sessionId,
        sessionGeneration: valid.sessionGeneration,
      };
      activeRequests.set(valid.requestId, entry);

      try {
        return await withSessionLock(valid.sessionId, async () => {
          if (isInvalidated(senderId, entry, valid.sessionGeneration)) {
            return staleResponse("Interview session was invalidated before finalizing.");
          }
          if (controller.signal.aborted || !isSenderAlive()) {
            return cancelledResponse("Interview finalization was cancelled.");
          }

          const res = await finishInterviewSessionWithTransport({
            career: deps.getCareerProfile(),
            settings: deps.getSettings(),
            sessionId: valid.sessionId,
            callerSignal: controller.signal,
            getModelInfo: deps.getModelInfo,
            now: getNow(),
            transport: (s, conv, maxTok, sig) =>
              deps.runTransport(s, conv, maxTok, sig, {
                requestId: valid.requestId,
                totalTimeoutMs: 35_000,
              }),
          });

          if (isInvalidated(senderId, entry, valid.sessionGeneration)) {
            return staleResponse("Interview session was invalidated while finalizing.");
          }
          if (controller.signal.aborted || !isSenderAlive()) {
            return cancelledResponse("Interview finalization was cancelled.");
          }
          if (res.ok && res.career) {
            const saved = deps.saveCareerProfile(res.career) as MasterProfile;
            return { ok: true, session: res.session, career: saved };
          }
          return res;
        });
      } finally {
        if (activeRequests.get(valid.requestId) === entry) {
          activeRequests.delete(valid.requestId);
        }
      }
    },

    cancel: (senderId, requestId) => {
      const trimmed = requestId.trim();
      if (!trimmed) return false;
      const entry = activeRequests.get(trimmed);
      if (!entry || entry.senderId !== senderId) return false;
      return abortEntry(trimmed, "cancel");
    },

    invalidateSender,
    abortAll,
    activeCount: () => activeRequests.size,
  };
}
