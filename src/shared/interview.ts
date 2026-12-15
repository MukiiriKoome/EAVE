import type { CareerProfileUnion, MasterProfile, ResumeVersionKind } from "./career";
import { selectCareerContextBlocks } from "./careerContext";
import { looksLikeSecretValue } from "./profile";

function isMasterCareer(career: CareerProfileUnion): career is MasterProfile {
  return "cvDrafts" in career && Array.isArray(career.cvDrafts);
}

function createCareerId(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export type InterviewSessionStatus =
  | "draft"
  | "active"
  | "paused"
  | "completed"
  | "interrupted";

export type InterviewQuestionKind = "main" | "followup";
export type InterviewQuestionType =
  | "experience"
  | "technical"
  | "situational"
  | "judgement";

export interface InterviewConfig {
  id: string;
  title: string;
  company: string;
  roleTitle: string;
  interviewerName: string;
  durationMinutes: number;
  jobDescription: string;
  focusAreas: string[];
  optionalInstructions: string;
  selectedCvVersionId: string;
  selectedCvName: string;
  prepPackId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface InterviewQuestionRecord {
  id: string;
  index: number;
  kind: InterviewQuestionKind;
  parentQuestionId?: string;
  focusArea: string;
  targetSkill: string;
  questionType: InterviewQuestionType;
  promptText: string;
  askedAt: number;
  status: "asked" | "clarification-requested" | "answered" | "skipped";
}

export interface InterviewAnswerRecord {
  id: string;
  questionId: string;
  submissionKey: string;
  text: string;
  inputSource: "manual" | "voice";
  isClarificationRequest: boolean;
  isExplicitSkip: boolean;
  submittedAt: number;
}

export interface InterviewEvaluationRecord {
  id: string;
  questionId: string;
  answerId: string;
  score: number; // 0..10
  earnedMarks: string;
  deductionReason: string;
  feedback: string;
  exampleAnswer: string;
  optionalWordingSuggestion?: string;
  evaluatedAt: number;
}

export interface InterviewClarificationRecord {
  id: string;
  questionId: string;
  requestText: string;
  rephrasedQuestion: string;
  createdAt: number;
}

export interface InterviewMessageItem {
  id: string;
  role: "interviewer" | "candidate" | "feedback" | "system";
  text: string;
  questionId?: string;
  answerId?: string;
  evaluationId?: string;
  score?: number;
  feedback?: string;
  exampleAnswer?: string;
  optionalWordingSuggestion?: string;
  createdAt: number;
}

export interface InterviewFocusAreaAssessment {
  focusArea: string;
  covered: boolean;
  mainQuestionsCount: number;
  followUpQuestionsCount: number;
  averageScore: number | null;
  assessment: string;
}

export interface InterviewFinalReport {
  overallScore: number;
  coveredFocusCount: number;
  totalFocusCount: number;
  focusAreaAssessments: InterviewFocusAreaAssessment[];
  strengthsDemonstrated: string[];
  keyWeaknesses: string[];
  overallAssessment: string;
  biggestSingleImprovement: string;
  aggregationMethod: string;
  generatedAt: number;
}

export interface InterviewSession {
  id: string;
  configId: string;
  conversationId: string;
  status: InterviewSessionStatus;
  company: string;
  roleTitle: string;
  interviewerName: string;
  durationMinutes: number;
  jobDescriptionSnapshot: string;
  focusAreas: string[];
  optionalInstructions: string;
  selectedCvVersionId: string;
  selectedCvName: string;
  selectedCvKind: ResumeVersionKind;
  selectedCvUpdatedAt: number;
  selectedCvSnapshot: string;
  sourceCvDeletedAt?: number;
  sourceCvDeletedName?: string;
  cvSnapshotPurgedAt?: number;
  prepPackId?: string;
  prepPackTitle?: string;
  prepPackSnapshot?: string;
  careerContextSnapshot: string;
  contextPermitted: boolean;
  externalAiConsented: boolean;
  activeDurationMs: number;
  lastResumedAt?: number;
  startedAt: number;
  endedAt?: number;
  updatedAt: number;
  currentQuestionId?: string;
  introText?: string;
  questions: InterviewQuestionRecord[];
  answers: InterviewAnswerRecord[];
  evaluations: InterviewEvaluationRecord[];
  clarifications: InterviewClarificationRecord[];
  messages: InterviewMessageItem[];
  lastFailedSubmission?: {
    questionId: string;
    answerId: string;
    answerText: string;
    errorMessage: string;
    failedAt: number;
  };
  finalReport?: InterviewFinalReport;
}

export interface InterviewPacingPlan {
  targetMainQuestions: number;
  maxMainPerFocus: number;
  maxFollowUpsPerMain: number;
  mainAsked: number;
  followUpsForCurrentMain: number;
  coveredFocusAreas: string[];
  uncoveredFocusAreas: string[];
  nextRecommendedFocusArea: string;
  shouldCompleteSoon: boolean;
}

export interface ParsedInterviewerOpening {
  introText: string;
  questionText: string;
  focusArea: string;
  targetSkill: string;
  questionType: InterviewQuestionType;
}

export interface ParsedInterviewerTurn {
  intent: "clarification" | "skip" | "answer";
  score: number | null;
  earnedMarks: string;
  deductionReason: string;
  feedback: string;
  exampleAnswer: string;
  optionalWordingSuggestion?: string;
  clarificationReply?: string;
  nextAction: "wait_for_answer" | "ask_followup" | "ask_next_main" | "complete_interview";
  nextQuestion?: {
    promptText: string;
    focusArea: string;
    targetSkill: string;
    questionType: InterviewQuestionType;
  };
}

export interface ParsedInterviewerFinalNarrative {
  focusAreaSummaries: Array<{ focusArea: string; assessment: string }>;
  strengthsDemonstrated: string[];
  keyWeaknesses: string[];
  overallAssessment: string;
  biggestSingleImprovement: string;
}

export const DEFAULT_INTERVIEW_DURATION_MINUTES = 20;
export const MAX_INTERVIEW_CONFIGS = 30;
export const MAX_INTERVIEW_SESSIONS = 40;
export const MAX_INTERVIEW_JD_CHARS = 12_000;
export const MAX_INTERVIEW_CV_SNAPSHOT_CHARS = 18_000;
export const MAX_INTERVIEW_PREP_SNAPSHOT_CHARS = 8_000;
export const MAX_INTERVIEW_CAREER_SNAPSHOT_CHARS = 3_000;

const VALID_STATUSES = new Set<InterviewSessionStatus>([
  "draft",
  "active",
  "paused",
  "completed",
  "interrupted",
]);

const VALID_QUESTION_TYPES = new Set<InterviewQuestionType>([
  "experience",
  "technical",
  "situational",
  "judgement",
]);

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function cleanStr(v: unknown, maxLen: number): string {
  if (typeof v !== "string") return "";
  const trimmed = v.trim();
  if (!trimmed || looksLikeSecretValue(trimmed)) return "";
  return trimmed.slice(0, maxLen).trimEnd();
}

function cleanNum(v: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

export function clampInterviewScore(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(10, Math.round(raw * 10) / 10));
}

export function normalizeFocusAreas(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = cleanStr(item, 220);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 16) break;
  }
  return out;
}

export function parseFocusAreasInput(rawText: string): string[] {
  const lines = rawText
    .split(/\r?\n|;|•/g)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s*/, "").trim())
    .filter((line) => line.length >= 2 && !looksLikeSecretValue(line));
  return normalizeFocusAreas(lines);
}

export function createInterviewConfig(
  input: Partial<InterviewConfig>,
  now = Date.now(),
): InterviewConfig {
  const company = cleanStr(input.company, 120);
  const roleTitle = cleanStr(input.roleTitle, 160);
  const title =
    cleanStr(input.title, 180) ||
    [roleTitle || "Practice Interview", company ? `@ ${company}` : ""].filter(Boolean).join(" ");
  return {
    id: cleanStr(input.id, 80) || createCareerId("icfg"),
    title,
    company,
    roleTitle,
    interviewerName: cleanStr(input.interviewerName, 120),
    durationMinutes: Math.round(
      cleanNum(input.durationMinutes, DEFAULT_INTERVIEW_DURATION_MINUTES, 5, 120),
    ),
    jobDescription: cleanStr(input.jobDescription, MAX_INTERVIEW_JD_CHARS),
    focusAreas: normalizeFocusAreas(input.focusAreas),
    optionalInstructions: cleanStr(input.optionalInstructions, 2_000),
    selectedCvVersionId:
      input.selectedCvVersionId === ""
        ? ""
        : cleanStr(input.selectedCvVersionId, 80) || "master",
    selectedCvName: cleanStr(input.selectedCvName, 140) || "Master CV",
    ...(cleanStr(input.prepPackId, 80) ? { prepPackId: cleanStr(input.prepPackId, 80) } : {}),
    createdAt: cleanNum(input.createdAt, now),
    updatedAt: cleanNum(input.updatedAt, now),
  };
}

export function normalizeInterviewConfig(raw: unknown, now = Date.now()): InterviewConfig | null {
  if (!isPlainRecord(raw)) return null;
  return createInterviewConfig(raw as Partial<InterviewConfig>, now);
}

export function normalizeInterviewConfigs(raw: unknown, now = Date.now()): InterviewConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: InterviewConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const cfg = normalizeInterviewConfig(item, now);
    if (!cfg || seen.has(cfg.id)) continue;
    seen.add(cfg.id);
    out.push(cfg);
    if (out.length >= MAX_INTERVIEW_CONFIGS) break;
  }
  return out;
}

export function validateInterviewConfigReady(
  cfg: InterviewConfig,
  career?: CareerProfileUnion,
): {
  valid: boolean;
  missingFields: string[];
} {
  const missing: string[] = [];
  const selectedId = cfg.selectedCvVersionId.trim();
  if (!selectedId) {
    missing.push("Select a CV version (the previously linked CV was deleted)");
  } else if (selectedId !== "none" && career) {
    const drafts = isMasterCareer(career) ? career.cvDrafts : career.resumeVersions;
    const activeDrafts = drafts.filter((d) => d.status !== "archived");
    if (selectedId === "master") {
      const activeMaster = activeDrafts.find((d) => d.kind === "master");
      if (!activeMaster) {
        const archivedMaster = drafts.find((d) => d.kind === "master" && d.status === "archived");
        missing.push(
          archivedMaster
            ? "Master CV is archived — restore it or choose an active CV"
            : "Master CV is not available — add or select an active CV first",
        );
      }
    } else {
      const exactDraft = drafts.find((d) => d.id === selectedId);
      if (exactDraft && exactDraft.status === "archived") {
        missing.push("Selected CV version is archived — choose an active CV");
      } else if (!exactDraft) {
        missing.push(
          activeDrafts.length === 0
            ? "No active CV version is available — restore or create a CV first"
            : "Selected CV version was deleted — choose an active CV",
        );
      }
    }
  }
  if (!cfg.jobDescription.trim()) {
    missing.push("Full job description");
  }
  if (cfg.focusAreas.length === 0) {
    missing.push("At least one exact assessment focus area from the invitation");
  }
  return { valid: missing.length === 0, missingFields: missing };
}

/**
 * Extracts immutable, consent- and provenance-checked background for a new interview session.
 * Never promotes `ai-suggested` records and never overrides `contextSettings.enabled` or `allowedModes.interview`.
 */
export function buildInterviewBackgroundSnapshot(
  career: CareerProfileUnion,
  selectedCvVersionId: string,
  prepPackId?: string,
  contextHint?: {
    roleTitle?: string;
    company?: string;
    focusAreas?: string[];
    jobDescription?: string;
  },
): {
  selectedCvVersionId: string;
  selectedCvName: string;
  selectedCvKind: ResumeVersionKind;
  selectedCvUpdatedAt: number;
  selectedCvSnapshot: string;
  sourceCvDeletedAt?: number;
  sourceCvDeletedName?: string;
  cvSnapshotPurgedAt?: number;
  prepPackId?: string;
  prepPackTitle?: string;
  prepPackSnapshot?: string;
  careerContextSnapshot: string;
  contextPermitted: boolean;
} {
  if (selectedCvVersionId === "none") {
    const contextPermitted = Boolean(
      career.contextSettings.enabled && career.contextSettings.allowedModes.interview,
    );
    return {
      selectedCvVersionId: "none",
      selectedCvName: "No CV attached",
      selectedCvKind: "master",
      selectedCvUpdatedAt: career.updatedAt,
      selectedCvSnapshot: "",
      careerContextSnapshot: "",
      contextPermitted,
    };
  }
  const drafts = isMasterCareer(career) ? career.cvDrafts : career.resumeVersions;
  const activeDrafts = drafts.filter((d) => d.status !== "archived");
  const exactDraft =
    selectedCvVersionId && selectedCvVersionId !== "master"
      ? drafts.find((d) => d.id === selectedCvVersionId)
      : undefined;
  const isArchivedExplicit = Boolean(exactDraft && exactDraft.status === "archived");
  const isDeletedExplicit = Boolean(
    selectedCvVersionId && selectedCvVersionId !== "master" && !exactDraft,
  );
  const matchedCv =
    isArchivedExplicit || isDeletedExplicit
      ? undefined
      : selectedCvVersionId === "master"
        ? activeDrafts.find((d) => d.kind === "master")
        : activeDrafts.find((d) => d.id === selectedCvVersionId);

  const resolvedCvId = matchedCv?.id ?? (selectedCvVersionId || "");
  const resolvedCvName =
    matchedCv?.name ??
    (isArchivedExplicit || isDeletedExplicit || !matchedCv ? "Unavailable CV" : "Master CV");
  const resolvedCvKind: ResumeVersionKind = matchedCv?.kind ?? "master";
  const resolvedCvUpdatedAt = matchedCv?.updatedAt ?? career.updatedAt;

  const contextPermitted = Boolean(
    career.contextSettings.enabled && career.contextSettings.allowedModes.interview,
  );

  // Only include CV snapshot and approved Career Memory when Career Memory permits interview mode.
  const rawCvMarkdown = contextPermitted ? (matchedCv?.contentMarkdown ?? "") : "";
  const selectedCvSnapshot =
    rawCvMarkdown && !looksLikeSecretValue(rawCvMarkdown)
      ? rawCvMarkdown.trim().slice(0, MAX_INTERVIEW_CV_SNAPSHOT_CHARS)
      : "";

  const queryParts = [
    contextHint?.roleTitle ?? "",
    contextHint?.company ?? "",
    ...(contextHint?.focusAreas ?? []),
    (contextHint?.jobDescription ?? "").slice(0, 1200),
    matchedCv?.targetRole ?? "",
    resolvedCvName,
  ].filter((part) => part.trim().length > 0);
  const queryFocusText = queryParts.join(" ");

  let careerContextSnapshot = "";
  if (contextPermitted) {
    const blocks = selectCareerContextBlocks({
      careerProfile: career,
      mode: "interview",
      focusText: queryFocusText,
      excludeActiveCvExcerpt: true,
      sessionContext: {
        focus: queryFocusText.slice(0, 400),
        instructions: "",
        sourceCvVersionId: resolvedCvId,
        sourceCvName: resolvedCvName,
      },
    });
    careerContextSnapshot = blocks
      .map((b) => b.content)
      .join("\n\n")
      .slice(0, MAX_INTERVIEW_CAREER_SNAPSHOT_CHARS);
  }

  const prep = prepPackId
    ? career.materials.find((m) => m.id === prepPackId && m.kind === "interview-prep")
    : undefined;

  return {
    selectedCvVersionId: resolvedCvId,
    selectedCvName: resolvedCvName,
    selectedCvKind: resolvedCvKind,
    selectedCvUpdatedAt: resolvedCvUpdatedAt,
    selectedCvSnapshot,
    ...(prep ? { prepPackId: prep.id, prepPackTitle: prep.title } : {}),
    ...(prep && contextPermitted && !looksLikeSecretValue(prep.contentMarkdown)
      ? { prepPackSnapshot: prep.contentMarkdown.slice(0, MAX_INTERVIEW_PREP_SNAPSHOT_CHARS) }
      : {}),
    careerContextSnapshot,
    contextPermitted,
  };
}

export function createInterviewSessionFromConfig(opts: {
  config: InterviewConfig;
  career: CareerProfileUnion;
  conversationId: string;
  externalAiConsented: boolean;
  now?: number;
}): InterviewSession {
  const now = opts.now ?? Date.now();
  const bg = buildInterviewBackgroundSnapshot(
    opts.career,
    opts.config.selectedCvVersionId,
    opts.config.prepPackId,
    {
      roleTitle: opts.config.roleTitle,
      company: opts.config.company,
      focusAreas: opts.config.focusAreas,
      jobDescription: opts.config.jobDescription,
    },
  );
  return {
    id: createCareerId("isess"),
    configId: opts.config.id,
    conversationId: cleanStr(opts.conversationId, 100) || createCareerId("conv"),
    status: "active",
    company: opts.config.company,
    roleTitle: opts.config.roleTitle,
    interviewerName: opts.config.interviewerName,
    durationMinutes: opts.config.durationMinutes || DEFAULT_INTERVIEW_DURATION_MINUTES,
    jobDescriptionSnapshot: opts.config.jobDescription,
    focusAreas: [...opts.config.focusAreas],
    optionalInstructions: opts.config.optionalInstructions,
    selectedCvVersionId: bg.selectedCvVersionId,
    selectedCvName: bg.selectedCvName,
    selectedCvKind: bg.selectedCvKind,
    selectedCvUpdatedAt: bg.selectedCvUpdatedAt,
    selectedCvSnapshot: bg.selectedCvSnapshot,
    ...(bg.prepPackId ? { prepPackId: bg.prepPackId } : {}),
    ...(bg.prepPackTitle ? { prepPackTitle: bg.prepPackTitle } : {}),
    ...(bg.prepPackSnapshot ? { prepPackSnapshot: bg.prepPackSnapshot } : {}),
    careerContextSnapshot: bg.careerContextSnapshot,
    contextPermitted: bg.contextPermitted,
    externalAiConsented: opts.externalAiConsented,
    activeDurationMs: 0,
    lastResumedAt: now,
    startedAt: now,
    updatedAt: now,
    questions: [],
    answers: [],
    evaluations: [],
    clarifications: [],
    messages: [],
  };
}

export function normalizeInterviewSession(raw: unknown, now = Date.now()): InterviewSession | null {
  if (!isPlainRecord(raw)) return null;
  const id = cleanStr(raw.id, 80);
  if (!id) return null;
  const status: InterviewSessionStatus =
    typeof raw.status === "string" && VALID_STATUSES.has(raw.status as InterviewSessionStatus)
      ? (raw.status as InterviewSessionStatus)
      : "paused";

  const focusAreas = normalizeFocusAreas(raw.focusAreas);
  const questions: InterviewQuestionRecord[] = Array.isArray(raw.questions)
    ? raw.questions
        .filter(isPlainRecord)
        .map((q, idx): InterviewQuestionRecord | null => {
          const qId = cleanStr(q.id, 80);
          const promptText = cleanStr(q.promptText, 1200);
          if (!qId || !promptText) return null;
          const kind: InterviewQuestionKind = q.kind === "followup" ? "followup" : "main";
          const qType: InterviewQuestionType = VALID_QUESTION_TYPES.has(
            q.questionType as InterviewQuestionType,
          )
            ? (q.questionType as InterviewQuestionType)
            : "experience";
          const st =
            q.status === "clarification-requested" ||
            q.status === "answered" ||
            q.status === "skipped"
              ? q.status
              : "asked";
          return {
            id: qId,
            index: cleanNum(q.index, idx + 1, 1, 200),
            kind,
            ...(cleanStr(q.parentQuestionId, 80)
              ? { parentQuestionId: cleanStr(q.parentQuestionId, 80) }
              : {}),
            focusArea: cleanStr(q.focusArea, 220) || focusAreas[0] || "General",
            targetSkill: cleanStr(q.targetSkill, 220) || cleanStr(q.focusArea, 220) || "General",
            questionType: qType,
            promptText,
            askedAt: cleanNum(q.askedAt, now),
            status: st,
          };
        })
        .filter((x): x is InterviewQuestionRecord => x !== null)
        .slice(0, 80)
    : [];

  const answers: InterviewAnswerRecord[] = Array.isArray(raw.answers)
    ? raw.answers
        .filter(isPlainRecord)
        .map((a): InterviewAnswerRecord | null => {
          const aId = cleanStr(a.id, 80);
          const qId = cleanStr(a.questionId, 80);
          const text = cleanStr(a.text, 8_000);
          if (!aId || !qId || !text) return null;
          return {
            id: aId,
            questionId: qId,
            submissionKey: cleanStr(a.submissionKey, 160) || `${qId}:${aId}`,
            text,
            inputSource: a.inputSource === "voice" ? "voice" : "manual",
            isClarificationRequest: a.isClarificationRequest === true,
            isExplicitSkip: a.isExplicitSkip === true,
            submittedAt: cleanNum(a.submittedAt, now),
          };
        })
        .filter((x): x is InterviewAnswerRecord => x !== null)
        .slice(0, 120)
    : [];

  const evaluations: InterviewEvaluationRecord[] = Array.isArray(raw.evaluations)
    ? raw.evaluations
        .filter(isPlainRecord)
        .map((ev): InterviewEvaluationRecord | null => {
          const eId = cleanStr(ev.id, 80);
          const qId = cleanStr(ev.questionId, 80);
          const aId = cleanStr(ev.answerId, 80);
          if (!eId || !qId || !aId) return null;
          return {
            id: eId,
            questionId: qId,
            answerId: aId,
            score: clampInterviewScore(ev.score),
            earnedMarks: cleanStr(ev.earnedMarks, 1500),
            deductionReason: cleanStr(ev.deductionReason, 1500),
            feedback: cleanStr(ev.feedback, 2500),
            exampleAnswer: cleanStr(ev.exampleAnswer, 2500),
            ...(cleanStr(ev.optionalWordingSuggestion, 800)
              ? { optionalWordingSuggestion: cleanStr(ev.optionalWordingSuggestion, 800) }
              : {}),
            evaluatedAt: cleanNum(ev.evaluatedAt, now),
          };
        })
        .filter((x): x is InterviewEvaluationRecord => x !== null)
        .slice(0, 100)
    : [];

  const clarifications: InterviewClarificationRecord[] = Array.isArray(raw.clarifications)
    ? raw.clarifications
        .filter(isPlainRecord)
        .map((c): InterviewClarificationRecord | null => {
          const cId = cleanStr(c.id, 80);
          const qId = cleanStr(c.questionId, 80);
          if (!cId || !qId) return null;
          return {
            id: cId,
            questionId: qId,
            requestText: cleanStr(c.requestText, 1200),
            rephrasedQuestion: cleanStr(c.rephrasedQuestion, 1500),
            createdAt: cleanNum(c.createdAt, now),
          };
        })
        .filter((x): x is InterviewClarificationRecord => x !== null)
        .slice(0, 60)
    : [];

  const messages: InterviewMessageItem[] = Array.isArray(raw.messages)
    ? raw.messages
        .filter(isPlainRecord)
        .map((m): InterviewMessageItem | null => {
          const mId = cleanStr(m.id, 80);
          const text = cleanStr(m.text, 6000);
          if (!mId) return null;
          const role =
            m.role === "candidate" || m.role === "feedback" || m.role === "system"
              ? m.role
              : "interviewer";
          return {
            id: mId,
            role,
            text,
            ...(cleanStr(m.questionId, 80) ? { questionId: cleanStr(m.questionId, 80) } : {}),
            ...(cleanStr(m.answerId, 80) ? { answerId: cleanStr(m.answerId, 80) } : {}),
            ...(cleanStr(m.evaluationId, 80) ? { evaluationId: cleanStr(m.evaluationId, 80) } : {}),
            ...(typeof m.score === "number" ? { score: clampInterviewScore(m.score) } : {}),
            ...(cleanStr(m.feedback, 2500) ? { feedback: cleanStr(m.feedback, 2500) } : {}),
            ...(cleanStr(m.exampleAnswer, 2500)
              ? { exampleAnswer: cleanStr(m.exampleAnswer, 2500) }
              : {}),
            ...(cleanStr(m.optionalWordingSuggestion, 800)
              ? { optionalWordingSuggestion: cleanStr(m.optionalWordingSuggestion, 800) }
              : {}),
            createdAt: cleanNum(m.createdAt, now),
          };
        })
        .filter((x): x is InterviewMessageItem => x !== null)
        .slice(-240)
    : [];

  const cvKind: ResumeVersionKind =
    raw.selectedCvKind === "tailored" || raw.selectedCvKind === "specialized"
      ? raw.selectedCvKind
      : "master";

  return {
    id,
    configId: cleanStr(raw.configId, 80),
    conversationId: cleanStr(raw.conversationId, 100) || id,
    status,
    company: cleanStr(raw.company, 120),
    roleTitle: cleanStr(raw.roleTitle, 160),
    interviewerName: cleanStr(raw.interviewerName, 120),
    durationMinutes: Math.round(
      cleanNum(raw.durationMinutes, DEFAULT_INTERVIEW_DURATION_MINUTES, 5, 120),
    ),
    jobDescriptionSnapshot: cleanStr(raw.jobDescriptionSnapshot, MAX_INTERVIEW_JD_CHARS),
    focusAreas,
    optionalInstructions: cleanStr(raw.optionalInstructions, 2000),
    selectedCvVersionId: cleanStr(raw.selectedCvVersionId, 80) || "master",
    selectedCvName: cleanStr(raw.selectedCvName, 140) || "Master CV",
    selectedCvKind: cvKind,
    selectedCvUpdatedAt: cleanNum(raw.selectedCvUpdatedAt, now),
    selectedCvSnapshot: cleanStr(raw.selectedCvSnapshot, MAX_INTERVIEW_CV_SNAPSHOT_CHARS),
    ...(typeof raw.sourceCvDeletedAt === "number" && Number.isFinite(raw.sourceCvDeletedAt)
      ? { sourceCvDeletedAt: raw.sourceCvDeletedAt }
      : {}),
    ...(cleanStr(raw.sourceCvDeletedName, 140)
      ? { sourceCvDeletedName: cleanStr(raw.sourceCvDeletedName, 140) }
      : {}),
    ...(typeof raw.cvSnapshotPurgedAt === "number" && Number.isFinite(raw.cvSnapshotPurgedAt)
      ? { cvSnapshotPurgedAt: raw.cvSnapshotPurgedAt }
      : {}),
    ...(cleanStr(raw.prepPackId, 80) ? { prepPackId: cleanStr(raw.prepPackId, 80) } : {}),
    ...(cleanStr(raw.prepPackTitle, 180) ? { prepPackTitle: cleanStr(raw.prepPackTitle, 180) } : {}),
    ...(cleanStr(raw.prepPackSnapshot, MAX_INTERVIEW_PREP_SNAPSHOT_CHARS)
      ? { prepPackSnapshot: cleanStr(raw.prepPackSnapshot, MAX_INTERVIEW_PREP_SNAPSHOT_CHARS) }
      : {}),
    careerContextSnapshot: cleanStr(raw.careerContextSnapshot, MAX_INTERVIEW_CAREER_SNAPSHOT_CHARS),
    contextPermitted: raw.contextPermitted === true,
    externalAiConsented: raw.externalAiConsented === true,
    activeDurationMs: cleanNum(raw.activeDurationMs, 0),
    ...(typeof raw.lastResumedAt === "number" && Number.isFinite(raw.lastResumedAt)
      ? { lastResumedAt: raw.lastResumedAt }
      : {}),
    startedAt: cleanNum(raw.startedAt, now),
    ...(typeof raw.endedAt === "number" && Number.isFinite(raw.endedAt)
      ? { endedAt: raw.endedAt }
      : {}),
    updatedAt: cleanNum(raw.updatedAt, now),
    ...(cleanStr(raw.currentQuestionId, 80)
      ? { currentQuestionId: cleanStr(raw.currentQuestionId, 80) }
      : {}),
    ...(cleanStr(raw.introText, 1200) ? { introText: cleanStr(raw.introText, 1200) } : {}),
    questions,
    answers,
    evaluations,
    clarifications,
    messages,
    ...(isPlainRecord(raw.lastFailedSubmission)
      ? {
          lastFailedSubmission: {
            questionId: cleanStr(raw.lastFailedSubmission.questionId, 80),
            answerId: cleanStr(raw.lastFailedSubmission.answerId, 80),
            answerText: cleanStr(raw.lastFailedSubmission.answerText, 8000),
            errorMessage: cleanStr(raw.lastFailedSubmission.errorMessage, 500),
            failedAt: cleanNum(raw.lastFailedSubmission.failedAt, now),
          },
        }
      : {}),
    ...(isPlainRecord(raw.finalReport) ? { finalReport: normalizeFinalReport(raw.finalReport, now) } : {}),
  };
}

function normalizeFinalReport(raw: Record<string, unknown>, now: number): InterviewFinalReport | undefined {
  const overallScore = clampInterviewScore(raw.overallScore);
  const focusAreaAssessments: InterviewFocusAreaAssessment[] = Array.isArray(raw.focusAreaAssessments)
    ? raw.focusAreaAssessments
        .filter(isPlainRecord)
        .map((fa) => ({
          focusArea: cleanStr(fa.focusArea, 220),
          covered: fa.covered === true,
          mainQuestionsCount: cleanNum(fa.mainQuestionsCount, 0, 0, 40),
          followUpQuestionsCount: cleanNum(fa.followUpQuestionsCount, 0, 0, 80),
          averageScore:
            typeof fa.averageScore === "number" && Number.isFinite(fa.averageScore)
              ? clampInterviewScore(fa.averageScore)
              : null,
          assessment: cleanStr(fa.assessment, 1200),
        }))
        .filter((fa) => fa.focusArea.length > 0)
    : [];

  return {
    overallScore,
    coveredFocusCount: cleanNum(raw.coveredFocusCount, 0, 0, 50),
    totalFocusCount: cleanNum(raw.totalFocusCount, focusAreaAssessments.length, 0, 50),
    focusAreaAssessments,
    strengthsDemonstrated: Array.isArray(raw.strengthsDemonstrated)
      ? raw.strengthsDemonstrated.map((s) => cleanStr(s, 400)).filter(Boolean).slice(0, 10)
      : [],
    keyWeaknesses: Array.isArray(raw.keyWeaknesses)
      ? raw.keyWeaknesses.map((s) => cleanStr(s, 400)).filter(Boolean).slice(0, 10)
      : [],
    overallAssessment: cleanStr(raw.overallAssessment, 2500),
    biggestSingleImprovement: cleanStr(raw.biggestSingleImprovement, 1200),
    aggregationMethod:
      cleanStr(raw.aggregationMethod, 600) ||
      "Equal-weighted mean across assessed focus areas; each main question weighted 65% and its linked follow-ups 35%.",
    generatedAt: cleanNum(raw.generatedAt, now),
  };
}

export function normalizeInterviewSessions(raw: unknown, now = Date.now()): InterviewSession[] {
  if (!Array.isArray(raw)) return [];
  const out: InterviewSession[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const sess = normalizeInterviewSession(item, now);
    if (!sess || seen.has(sess.id)) continue;
    seen.add(sess.id);
    out.push(sess);
    if (out.length >= MAX_INTERVIEW_SESSIONS) break;
  }
  return out;
}

export function computeInterviewPacingPlan(session: InterviewSession): InterviewPacingPlan {
  const focusCount = Math.max(1, session.focusAreas.length);
  const duration = Math.max(5, session.durationMinutes || DEFAULT_INTERVIEW_DURATION_MINUTES);
  const maxMainPerFocus = duration >= 28 ? 2 : duration >= 15 ? 2 : 1;
  const maxFollowUpsPerMain = duration >= 12 ? 2 : 1;
  const approxBudgetMains = Math.max(2, Math.min(focusCount * maxMainPerFocus, Math.round(duration / 4)));
  const targetMainQuestions = Math.max(focusCount, approxBudgetMains);

  const mainQuestions = session.questions.filter((q) => q.kind === "main");
  const coveredSet = new Set(mainQuestions.map((q) => q.focusArea.toLowerCase()));
  const coveredFocusAreas = session.focusAreas.filter((f) => coveredSet.has(f.toLowerCase()));
  const uncoveredFocusAreas = session.focusAreas.filter((f) => !coveredSet.has(f.toLowerCase()));

  const currentQuestion = session.questions.find((q) => q.id === session.currentQuestionId);
  const currentMainId = currentQuestion
    ? currentQuestion.kind === "main"
      ? currentQuestion.id
      : currentQuestion.parentQuestionId
    : undefined;
  const followUpsForCurrentMain = currentMainId
    ? session.questions.filter((q) => q.kind === "followup" && q.parentQuestionId === currentMainId).length
    : 0;

  const countsByFocus = new Map<string, number>();
  for (const fa of session.focusAreas) countsByFocus.set(fa.toLowerCase(), 0);
  for (const mq of mainQuestions) {
    const k = mq.focusArea.toLowerCase();
    countsByFocus.set(k, (countsByFocus.get(k) ?? 0) + 1);
  }
  let nextRecommendedFocusArea = uncoveredFocusAreas[0] ?? session.focusAreas[0] ?? "Core competencies";
  if (uncoveredFocusAreas.length === 0 && session.focusAreas.length > 0) {
    let minCount = Infinity;
    for (const fa of session.focusAreas) {
      const cnt = countsByFocus.get(fa.toLowerCase()) ?? 0;
      if (cnt < minCount) {
        minCount = cnt;
        nextRecommendedFocusArea = fa;
      }
    }
  }

  const elapsedMin = session.activeDurationMs / 60_000;
  const shouldCompleteSoon =
    elapsedMin >= duration * 0.9 ||
    (uncoveredFocusAreas.length === 0 && mainQuestions.length >= targetMainQuestions);

  return {
    targetMainQuestions,
    maxMainPerFocus,
    maxFollowUpsPerMain,
    mainAsked: mainQuestions.length,
    followUpsForCurrentMain,
    coveredFocusAreas,
    uncoveredFocusAreas,
    nextRecommendedFocusArea,
    shouldCompleteSoon,
  };
}

/**
 * Computes a deterministic, focus-area-aware final score & breakdown directly from persisted records.
 *
 * Aggregation method:
 * 1. Group scored answers by main-question cluster (`parentQuestionId ?? questionId`).
 * 2. When a main question has linked follow-ups, cluster score = `0.65 * mainScore + 0.35 * mean(followUpScores)`.
 *    (Follow-ups probe depth on the same topic without multiplying its weight over sibling topics.)
 * 3. Average cluster scores within each focus area so every covered focus area contributes equally
 *    to the overall practice score regardless of how many follow-ups a particular area drew.
 */
export function computeDeterministicInterviewAssessment(
  session: InterviewSession,
  now = Date.now(),
): InterviewFinalReport {
  const evalByQuestionId = new Map<string, InterviewEvaluationRecord>();
  for (const ev of session.evaluations) {
    // Keep latest evaluation for each question ID cleanly
    evalByQuestionId.set(ev.questionId, ev);
  }

  const mainQuestions = session.questions.filter((q) => q.kind === "main");
  const followUpsByParent = new Map<string, InterviewQuestionRecord[]>();
  for (const q of session.questions) {
    if (q.kind === "followup" && q.parentQuestionId) {
      const list = followUpsByParent.get(q.parentQuestionId) ?? [];
      list.push(q);
      followUpsByParent.set(q.parentQuestionId, list);
    }
  }

  const clusterScoresByFocus = new Map<
    string,
    { label: string; clusterScores: number[]; mainCount: number; followCount: number }
  >();

  for (const fa of session.focusAreas) {
    clusterScoresByFocus.set(fa.toLowerCase(), {
      label: fa,
      clusterScores: [],
      mainCount: 0,
      followCount: 0,
    });
  }

  for (const mq of mainQuestions) {
    const key = mq.focusArea.toLowerCase();
    const bucket = clusterScoresByFocus.get(key) ?? {
      label: mq.focusArea,
      clusterScores: [],
      mainCount: 0,
      followCount: 0,
    };
    const fups = followUpsByParent.get(mq.id) ?? [];
    bucket.mainCount += 1;
    bucket.followCount += fups.length;

    const mainEval = evalByQuestionId.get(mq.id);
    const fupEvals = fups
      .map((f) => evalByQuestionId.get(f.id))
      .filter((e): e is InterviewEvaluationRecord => Boolean(e));

    if (mainEval && fupEvals.length > 0) {
      const fupMean = fupEvals.reduce((s, e) => s + e.score, 0) / fupEvals.length;
      bucket.clusterScores.push(mainEval.score * 0.65 + fupMean * 0.35);
    } else if (mainEval) {
      bucket.clusterScores.push(mainEval.score);
    } else if (fupEvals.length > 0) {
      const fupMean = fupEvals.reduce((s, e) => s + e.score, 0) / fupEvals.length;
      bucket.clusterScores.push(fupMean);
    }

    clusterScoresByFocus.set(key, bucket);
  }

  const focusAreaAssessments: InterviewFocusAreaAssessment[] = [];
  const assessedFocusScores: number[] = [];

  for (const entry of clusterScoresByFocus.values()) {
    const avg =
      entry.clusterScores.length > 0
        ? Math.round(
            (entry.clusterScores.reduce((s, v) => s + v, 0) / entry.clusterScores.length) * 10,
          ) / 10
        : null;
    if (avg !== null) assessedFocusScores.push(avg);
    focusAreaAssessments.push({
      focusArea: entry.label,
      covered: entry.mainCount > 0 && avg !== null,
      mainQuestionsCount: entry.mainCount,
      followUpQuestionsCount: entry.followCount,
      averageScore: avg,
      assessment:
        avg === null
          ? "Not assessed in this session."
          : avg >= 8.5
            ? `Strong evidence demonstrated (${avg}/10).`
            : avg >= 6.5
              ? `Solid baseline (${avg}/10) with specific evidence gaps noted in feedback.`
              : `Developing evidence (${avg}/10); review detailed answer feedback for concrete missing details.`,
    });
  }

  const overallScore =
    assessedFocusScores.length > 0
      ? Math.round((assessedFocusScores.reduce((s, v) => s + v, 0) / assessedFocusScores.length) * 10) /
        10
      : 0;

  const strengthsDemonstrated = session.evaluations
    .filter((e) => e.score >= 8 && e.earnedMarks.trim())
    .map((e) => e.earnedMarks.trim())
    .slice(0, 4);

  const keyWeaknesses = session.evaluations
    .filter((e) => e.score < 8 && e.deductionReason.trim())
    .map((e) => e.deductionReason.trim())
    .slice(0, 4);

  const coveredCount = focusAreaAssessments.filter((f) => f.covered).length;
  const totalCount = Math.max(session.focusAreas.length, focusAreaAssessments.length);

  return {
    overallScore,
    coveredFocusCount: coveredCount,
    totalFocusCount: totalCount,
    focusAreaAssessments,
    strengthsDemonstrated:
      strengthsDemonstrated.length > 0
        ? strengthsDemonstrated
        : ["Completed practice responses under timed interview conditions."],
    keyWeaknesses:
      keyWeaknesses.length > 0
        ? keyWeaknesses
        : coveredCount < totalCount
          ? ["Not all target focus areas were reached within the session."]
          : ["No major evidence gaps flagged."],
    overallAssessment: `Scored ${overallScore}/10 across ${coveredCount} of ${totalCount} assessed focus area${totalCount === 1 ? "" : "s"} (${session.evaluations.length} evaluated response${session.evaluations.length === 1 ? "" : "s"}).`,
    biggestSingleImprovement:
      keyWeaknesses[0] ||
      "Give specific actions you personally executed, how you verified outcomes, and concrete tradeoffs.",
    aggregationMethod:
      "Equal-weighted mean across assessed focus areas; within each focus area, each main-question cluster combines main question (65%) and linked follow-ups (35%).",
    generatedAt: now,
  };
}

export function isLikelyClarificationRequest(inputText: string): boolean {
  const lower = inputText.trim().toLowerCase();
  if (!lower) return false;
  if (lower.length > 260) return false;
  return /^(?:can you |could you |would you )?(?:clarify|rephrase|repeat|explain what you mean|what do you mean|which part|did you mean|sorry,? what)/i.test(
    lower,
  ) || (lower.endsWith("?") && /\b(clarify|rephrase|mean by|asking about|repeat the question)\b/i.test(lower));
}

export function isExplicitSkipCommand(inputText: string): boolean {
  const lower = inputText.trim().toLowerCase();
  return /^(?:skip|skip question|pass|next question|i (?:want to |will )?(?:skip|pass)(?: this(?: one| question)?)?)\.?$/i.test(
    lower,
  );
}

function extractFirstJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  const candidates: string[] = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(trimmed);

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isPlainRecord(parsed)) return parsed;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export function parseInterviewerOpeningJson(
  rawText: string,
  fallbackFocusArea: string,
): ParsedInterviewerOpening | null {
  const obj = extractFirstJsonObject(rawText);
  if (!obj) return null;
  const introText = cleanStr(obj.introText ?? obj.intro, 1200);
  const questionText = cleanStr(obj.questionText ?? obj.question ?? obj.firstQuestion, 1000);
  if (!questionText) return null;
  const qType: InterviewQuestionType = VALID_QUESTION_TYPES.has(
    obj.questionType as InterviewQuestionType,
  )
    ? (obj.questionType as InterviewQuestionType)
    : "experience";
  return {
    introText:
      introText ||
      "Welcome to your practice interview. I'll ask one question at a time, give you scored feedback and a 10/10 example after each answer, and follow up based on what you share.",
    questionText,
    focusArea: cleanStr(obj.focusArea, 220) || fallbackFocusArea,
    targetSkill: cleanStr(obj.targetSkill, 220) || cleanStr(obj.focusArea, 220) || fallbackFocusArea,
    questionType: qType,
  };
}

export function parseInterviewerTurnJson(rawText: string): ParsedInterviewerTurn | null {
  const obj = extractFirstJsonObject(rawText);
  if (!obj) return null;

  const rawIntent = obj.intent === "clarification" || obj.intent === "skip" ? obj.intent : "answer";
  if (rawIntent === "clarification") {
    const clarificationReply = cleanStr(
      obj.clarificationReply ?? obj.rephrasedQuestion ?? obj.feedback,
      1400,
    );
    if (!clarificationReply) return null;
    return {
      intent: "clarification",
      score: null,
      earnedMarks: "",
      deductionReason: "",
      feedback: "",
      exampleAnswer: "",
      clarificationReply,
      nextAction: "wait_for_answer",
    };
  }

  const score = rawIntent === "skip" ? 0 : clampInterviewScore(obj.score);
  const feedbackObj = isPlainRecord(obj.feedback) ? obj.feedback : null;
  const earnedMarks = cleanStr(
    obj.earnedMarks ?? feedbackObj?.earnedMarks,
    1200,
  );
  const deductionReason = cleanStr(
    obj.deductionReason ?? feedbackObj?.mainDeductionOrWhyFullMarks ?? feedbackObj?.deductionReason,
    1200,
  );
  const feedbackText =
    cleanStr(typeof obj.feedback === "string" ? obj.feedback : feedbackObj?.summary, 2000) ||
    [earnedMarks, deductionReason].filter(Boolean).join(" ") ||
    (score >= 10
      ? "Answered the question completely with clear evidence demonstrating the target skill."
      : "Score reflects evidence demonstrated against the question and target skill.");
  const exampleAnswer = cleanStr(obj.exampleAnswer ?? obj.tenOutOfTenExample, 2200);
  if (!exampleAnswer && rawIntent === "answer") {
    return null;
  }

  const nextAction =
    obj.nextAction === "ask_followup" ||
    obj.nextAction === "ask_next_main" ||
    obj.nextAction === "complete_interview"
      ? obj.nextAction
      : "complete_interview";

  let nextQuestion: ParsedInterviewerTurn["nextQuestion"];
  if (
    (nextAction === "ask_followup" || nextAction === "ask_next_main") &&
    isPlainRecord(obj.nextQuestion)
  ) {
    const promptText = cleanStr(obj.nextQuestion.promptText ?? obj.nextQuestion.question, 1000);
    if (promptText) {
      const qType: InterviewQuestionType = VALID_QUESTION_TYPES.has(
        obj.nextQuestion.questionType as InterviewQuestionType,
      )
        ? (obj.nextQuestion.questionType as InterviewQuestionType)
        : "experience";
      nextQuestion = {
        promptText,
        focusArea: cleanStr(obj.nextQuestion.focusArea, 220) || "General",
        targetSkill:
          cleanStr(obj.nextQuestion.targetSkill, 220) ||
          cleanStr(obj.nextQuestion.focusArea, 220) ||
          "General",
        questionType: qType,
      };
    }
  }

  return {
    intent: rawIntent,
    score,
    earnedMarks,
    deductionReason,
    feedback: feedbackText,
    exampleAnswer:
      exampleAnswer ||
      "[Insert a concrete example using Situation, your specific Action, verification steps, and outcome].",
    ...(cleanStr(obj.optionalWordingSuggestion ?? feedbackObj?.optionalWordingTip, 700)
      ? {
          optionalWordingSuggestion: cleanStr(
            obj.optionalWordingSuggestion ?? feedbackObj?.optionalWordingTip,
            700,
          ),
        }
      : {}),
    nextAction: nextQuestion ? nextAction : "complete_interview",
    ...(nextQuestion ? { nextQuestion } : {}),
  };
}

export function parseInterviewerFinalNarrativeJson(
  rawText: string,
): ParsedInterviewerFinalNarrative | null {
  const obj = extractFirstJsonObject(rawText);
  if (!obj) return null;
  const overallAssessment = cleanStr(obj.overallAssessment, 2200);
  const biggestSingleImprovement = cleanStr(obj.biggestSingleImprovement, 1000);
  if (!overallAssessment || !biggestSingleImprovement) return null;

  const focusAreaSummaries = Array.isArray(obj.focusAreaSummaries)
    ? obj.focusAreaSummaries
        .filter(isPlainRecord)
        .map((f) => ({
          focusArea: cleanStr(f.focusArea, 220),
          assessment: cleanStr(f.assessment, 1000),
        }))
        .filter((f) => f.focusArea && f.assessment)
    : [];

  return {
    focusAreaSummaries,
    strengthsDemonstrated: Array.isArray(obj.strengthsDemonstrated)
      ? obj.strengthsDemonstrated.map((s) => cleanStr(s, 360)).filter(Boolean).slice(0, 6)
      : [],
    keyWeaknesses: Array.isArray(obj.keyWeaknesses)
      ? obj.keyWeaknesses.map((s) => cleanStr(s, 360)).filter(Boolean).slice(0, 6)
      : [],
    overallAssessment,
    biggestSingleImprovement,
  };
}

/**
 * Selects weak (< 7/10) or uncovered focus areas from a practice interview session,
 * sorted lowest average score first for targeted retry sessions.
 */
export function extractWeakFocusAreasForRetry(session: InterviewSession): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const assessments = session.finalReport?.focusAreaAssessments ?? [];

  if (assessments.length > 0) {
    const scoredWeak = assessments
      .filter((fa) => fa.averageScore !== null && fa.averageScore < 7)
      .sort((a, b) => (a.averageScore ?? 0) - (b.averageScore ?? 0));
    const uncovered = assessments.filter((fa) => !fa.covered || fa.averageScore === null);
    for (const item of [...scoredWeak, ...uncovered]) {
      const clean = item.focusArea.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
  }

  if (out.length === 0 && session.evaluations.length > 0) {
    const evalByQuestionId = new Map(session.evaluations.map((ev) => [ev.questionId, ev]));
    const weakQuestions = session.questions
      .map((q) => ({ q, ev: evalByQuestionId.get(q.id) }))
      .filter((pair): pair is { q: InterviewQuestionRecord; ev: InterviewEvaluationRecord } =>
        Boolean(pair.ev && pair.ev.score < 7),
      )
      .sort((a, b) => a.ev.score - b.ev.score);

    for (const { q } of weakQuestions) {
      const clean = q.focusArea.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
  }

  return out;
}
