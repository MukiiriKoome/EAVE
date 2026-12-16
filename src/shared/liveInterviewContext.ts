import {
  isCareerProfile,
  isMasterProfile,
  type CareerProfileUnion,
  type CareerVerificationState,
  type LiveInterviewSessionRecord,
} from "./career";
import { resolveDefaultCvSelection } from "./careerLifecycle";
import { selectCareerContextBlocks } from "./careerContext";
import { assessCvExtractionQuality } from "./cvImport";
import { looksLikeSecretValue } from "./profile";
import { isExternalProviderDestination, PROVIDER_CATALOG } from "./providers";
import type {
  ConversationTurn,
  LiveInterviewContextSnapshot,
  LiveInterviewCvQuality,
  LiveInterviewCvSourceKind,
  LiveInterviewEvidenceItem,
  LlmRequest,
  RollingConversationSummary,
  RollingSummaryRequest,
  Settings,
} from "./types";

export const LIVE_INTERVIEW_MIN_ROLE_CHARS = 2;
export const LIVE_INTERVIEW_MIN_JD_CHARS = 30;

export const LIVE_INTERVIEW_LIMITS = {
  snapshotId: 80,
  cvVersionId: 80,
  cvVersionName: 140,
  roleTitle: 200,
  company: 160,
  interviewerName: 120,
  jobDescription: 12_000,
  instructions: 2_000,
  cvMarkdownSnapshot: 24_000,
  prepPackId: 80,
  prepPackTitle: 160,
  prepPackExcerpt: 2_400,
  sourceAnalysisId: 80,
  sourceConfigId: 80,
  maxAssessmentAreas: 10,
  assessmentAreaLen: 100,
  maxVerifiedFacts: 24,
  verifiedFactTitle: 140,
  verifiedFactSummary: 360,
} as const;

export interface LiveInterviewCvOption {
  id: string;
  name: string;
  kind: "master" | "tailored" | "specialized";
  targetRole: string;
  company: string;
  jobDescription: string;
  contentMarkdown: string;
  updatedAt: number;
  versionCount: number;
  reviewStatus: "unreviewed" | "reviewed";
  sourceDocumentName?: string;
  sourceVersionId?: string;
  parentName?: string;
  usable: boolean;
  quality: LiveInterviewCvQuality;
  reason?: string;
}

export interface LiveInterviewPrefillSource {
  id: string;
  kind: "interview-config" | "job-analysis";
  label: string;
  roleTitle: string;
  company: string;
  jobDescription: string;
  cvVersionId?: string;
  interviewerName?: string;
  assessmentAreas: string[];
  instructions?: string;
  prepPackId?: string;
}

export interface LiveInterviewPrepOption {
  id: string;
  title: string;
  targetRole: string;
  company: string;
  excerpt: string;
  sourceCvVersionId?: string;
}

export interface LiveInterviewSetupDraft {
  cvSourceKind: LiveInterviewCvSourceKind;
  cvVersionId: string;
  roleTitle: string;
  jobDescription: string;
  company: string;
  interviewerName: string;
  assessmentAreas: string[];
  instructions: string;
  prepPackId: string;
  sourceJobAnalysisId?: string;
  sourceInterviewConfigId?: string;
}

export interface LiveInterviewPrefillBundle {
  cvOptions: LiveInterviewCvOption[];
  prefillSources: LiveInterviewPrefillSource[];
  prepOptions: LiveInterviewPrepOption[];
  hasVerifiedCareerMemory: boolean;
  verifiedRecordCount: number;
  excludedUnverifiedCount: number;
  requiresExplicitCvChoice: boolean;
  initialDraft: LiveInterviewSetupDraft;
}

export interface LiveInterviewSetupValidation {
  ready: boolean;
  missingFields: string[];
  blockingReasons: string[];
  warnings: string[];
  cvUsable: boolean;
  cvQuality: LiveInterviewCvQuality;
  selectedCvName: string;
}

export interface LiveInterviewBudgetBlock {
  key: string;
  category: "career";
  priority: "essential" | "normal";
  content: string;
}

export interface LiveInterviewSelectionMeta {
  cvVersionName: string;
  roleTitle: string;
  company?: string;
  cvSectionCount: number;
  cvTruncated: boolean;
  jdTruncated: boolean;
  verifiedFactCount: number;
  excludedUnverifiedCount: number;
  prepIncluded: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripSecretLines(text: string, maxLen: number): string {
  if (!text) return "";
  const cleanedLines = text
    .split(/\r?\n/)
    .map((line) => (looksLikeSecretValue(line) ? "[redacted credential line]" : line));
  return cleanedLines.join("\n").trim().slice(0, maxLen).trimEnd();
}

function tokenizeKeywords(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9+.#]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return new Set(tokens);
}

function scoreOverlap(text: string, keywords: Set<string>): number {
  if (keywords.size === 0) return 0;
  const words = tokenizeKeywords(text);
  let score = 0;
  for (const kw of keywords) {
    if (words.has(kw)) score += 1;
  }
  return score;
}

function isVerifiedForLiveInterview(provenance: {
  verification: CareerVerificationState;
  includeInAiContext: boolean;
}): provenance is { verification: "user-confirmed" | "user-estimate"; includeInAiContext: boolean } {
  return provenance.includeInAiContext && provenance.verification !== "ai-suggested";
}

function createSnapshotId(): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `lis_${Date.now().toString(36)}_${rand}`;
}

/**
 * Assesses whether a stored CV Markdown draft is complete and readable enough for
 * grounding a live interview session (blocking empty or poorly extracted/garbled CVs).
 */
export function assessLiveInterviewCvUsability(markdown: string): {
  usable: boolean;
  quality: LiveInterviewCvQuality;
  reason?: string;
} {
  const trimmed = (markdown ?? "").trim();
  const compactLen = trimmed.replace(/\s+/g, "").length;
  if (compactLen === 0) {
    return {
      usable: false,
      quality: "poor",
      reason: "Selected CV has no readable content. Import or edit your CV in CV Studio first.",
    };
  }
  if (compactLen < 80) {
    return {
      usable: false,
      quality: "poor",
      reason: `Selected CV is too brief (${compactLen} characters). Add or re-import full CV content before starting.`,
    };
  }
  const report = assessCvExtractionQuality({ text: trimmed, format: "txt" });
  if (report.status === "poor") {
    const firstIssue = report.issues[0]?.title || "Unreadable or incomplete CV extraction";
    return {
      usable: false,
      quality: "poor",
      reason: `${firstIssue}. Review or re-import this CV in CV Studio before using it in a live interview.`,
    };
  }
  if (report.status === "needs-review") {
    return {
      usable: true,
      quality: "needs-review",
      reason:
        report.issues[0]?.title ||
        "CV formatting has minor extraction warnings; consider reviewing in CV Studio.",
    };
  }
  return { usable: true, quality: "ok" };
}

/** Collects verified Career Memory facts while counting unverified/pending entries excluded. */
export function collectVerifiedCareerEvidence(career: CareerProfileUnion | null): {
  facts: LiveInterviewEvidenceItem[];
  excludedUnverifiedCount: number;
} {
  if (!career) {
    return { facts: [], excludedUnverifiedCount: 0 };
  }

  const facts: LiveInterviewEvidenceItem[] = [];
  let excludedUnverifiedCount = 0;

  if (career.identity.headline?.trim() && !looksLikeSecretValue(career.identity.headline)) {
    facts.push({
      id: "identity:headline",
      category: "summary",
      title: career.identity.fullName?.trim()
        ? `Candidate (${career.identity.fullName.trim()})`
        : "Headline",
      summary: stripSecretLines(career.identity.headline, LIVE_INTERVIEW_LIMITS.verifiedFactSummary),
      verification: "user-confirmed",
    });
  }

  for (const exp of career.experience) {
    if (!isVerifiedForLiveInterview(exp.provenance)) {
      if (exp.provenance.verification === "ai-suggested") excludedUnverifiedCount += 1;
      continue;
    }
    const header = `${exp.role}${exp.company ? ` @ ${exp.company}` : ""}${exp.startDate || exp.endDate ? ` (${exp.startDate}${exp.endDate ? `–${exp.endDate}` : exp.current ? "–Present" : ""})` : ""}`;
    const approvedBullets: string[] = [];
    for (const b of exp.bullets) {
      if (isVerifiedForLiveInterview(b.provenance)) {
        approvedBullets.push(b.text);
      } else if (b.provenance.verification === "ai-suggested") {
        excludedUnverifiedCount += 1;
      }
    }
    const body =
      approvedBullets.length > 0
        ? approvedBullets.slice(0, 3).join(" | ")
        : exp.summary || exp.responsibilities.slice(0, 2).join(" | ");
    facts.push({
      id: exp.id,
      category: "experience",
      title: stripSecretLines(header, LIVE_INTERVIEW_LIMITS.verifiedFactTitle),
      summary: stripSecretLines(
        body || "Confirmed role history",
        LIVE_INTERVIEW_LIMITS.verifiedFactSummary,
      ),
      verification: exp.provenance.verification,
    });
  }

  const approvedSkills = career.skills.filter((s) => {
    if (isVerifiedForLiveInterview(s.provenance)) return true;
    if (s.provenance.verification === "ai-suggested") excludedUnverifiedCount += 1;
    return false;
  });
  if (approvedSkills.length > 0) {
    const skillText = approvedSkills
      .slice(0, 18)
      .map((s) => (s.evidence ? `${s.name} (${s.evidence})` : s.name))
      .join(", ");
    facts.push({
      id: "skills:confirmed",
      category: "skill",
      title: "Confirmed skills",
      summary: stripSecretLines(skillText, LIVE_INTERVIEW_LIMITS.verifiedFactSummary),
      verification: "user-confirmed",
    });
  }

  for (const metric of career.verifiedMetrics) {
    if (!isVerifiedForLiveInterview(metric.provenance)) {
      if (metric.provenance.verification === "ai-suggested") excludedUnverifiedCount += 1;
      continue;
    }
    const text = `${metric.value}${metric.unit ? ` ${metric.unit}` : ""}${metric.timeframe ? ` (${metric.timeframe})` : ""}${metric.basisNote ? ` — ${metric.basisNote}` : ""}`;
    facts.push({
      id: metric.id,
      category: "metric",
      title: stripSecretLines(metric.label, LIVE_INTERVIEW_LIMITS.verifiedFactTitle),
      summary: stripSecretLines(text, LIVE_INTERVIEW_LIMITS.verifiedFactSummary),
      verification: metric.provenance.verification,
    });
  }

  for (const proj of career.projects) {
    if (!isVerifiedForLiveInterview(proj.provenance)) {
      if (proj.provenance.verification === "ai-suggested") excludedUnverifiedCount += 1;
      continue;
    }
    facts.push({
      id: proj.id,
      category: "project",
      title: stripSecretLines(proj.name, LIVE_INTERVIEW_LIMITS.verifiedFactTitle),
      summary: stripSecretLines(
        proj.description || proj.technologies.join(", "),
        LIVE_INTERVIEW_LIMITS.verifiedFactSummary,
      ),
      verification: proj.provenance.verification,
    });
  }

  if (isCareerProfile(career)) {
    for (const ach of career.achievements) {
      if (!isVerifiedForLiveInterview(ach.provenance)) {
        if (ach.provenance.verification === "ai-suggested") excludedUnverifiedCount += 1;
        continue;
      }
      facts.push({
        id: ach.id,
        category: "summary",
        title: stripSecretLines(ach.title || "Achievement", LIVE_INTERVIEW_LIMITS.verifiedFactTitle),
        summary: stripSecretLines(ach.impact, LIVE_INTERVIEW_LIMITS.verifiedFactSummary),
        verification: ach.provenance.verification,
      });
    }
  } else {
    for (const sum of career.summaries) {
      if (!isVerifiedForLiveInterview(sum.provenance)) {
        if (sum.provenance.verification === "ai-suggested") excludedUnverifiedCount += 1;
        continue;
      }
      facts.push({
        id: sum.id,
        category: "summary",
        title: stripSecretLines(sum.label || "Career highlight", LIVE_INTERVIEW_LIMITS.verifiedFactTitle),
        summary: stripSecretLines(sum.text, LIVE_INTERVIEW_LIMITS.verifiedFactSummary),
        verification: sum.provenance.verification,
      });
    }
    excludedUnverifiedCount += career.pendingSuggestions?.length ?? 0;
  }

  if (isCareerProfile(career)) {
    excludedUnverifiedCount += career.pendingSuggestions?.length ?? 0;
  }

  return {
    facts: facts.slice(0, LIVE_INTERVIEW_LIMITS.maxVerifiedFacts),
    excludedUnverifiedCount,
  };
}

/** Collects CV options, saved job/interview configs, prep packs, and an initial smart prefill draft. */
export function buildLiveInterviewPrefillOptions(
  career: CareerProfileUnion | null,
): LiveInterviewPrefillBundle {
  const drafts = !career
    ? []
    : isCareerProfile(career)
      ? career.resumeVersions
      : career.cvDrafts;

  const draftNameById = new Map(drafts.map((d) => [d.id, d.name]));
  const docNameById = new Map((career?.sourceDocuments ?? []).map((doc) => [doc.id, doc.fileName]));

  const cvOptions: LiveInterviewCvOption[] = drafts
    .filter((d) => d.status !== "archived")
    .sort((a, b) => {
      if (a.kind === "master" && b.kind !== "master") return -1;
      if (a.kind !== "master" && b.kind === "master") return 1;
      return b.updatedAt - a.updatedAt;
    })
    .map((d) => {
      const check = assessLiveInterviewCvUsability(d.contentMarkdown);
      const sourceDocName =
        d.sourceDocumentName ??
        (d.sourceDocumentId ? docNameById.get(d.sourceDocumentId) : undefined);
      const parentName = d.sourceVersionId ? draftNameById.get(d.sourceVersionId) : undefined;
      return {
        id: d.id,
        name: d.name,
        kind: d.kind,
        targetRole: d.targetRole || "",
        company: d.company || "",
        jobDescription: d.jobDescription || "",
        contentMarkdown: d.contentMarkdown || "",
        updatedAt: d.updatedAt,
        versionCount: Math.max(1, d.changeHistory?.length ?? 1),
        reviewStatus: d.reviewStatus ?? "reviewed",
        ...(sourceDocName ? { sourceDocumentName: sourceDocName } : {}),
        ...(d.sourceVersionId ? { sourceVersionId: d.sourceVersionId } : {}),
        ...(parentName ? { parentName } : {}),
        usable: check.usable,
        quality: check.quality,
        ...(check.reason ? { reason: check.reason } : {}),
      };
    });

  const prefillSources: LiveInterviewPrefillSource[] = [];
  if (career && isMasterProfile(career)) {
    for (const cfg of career.interviewConfigs ?? []) {
      prefillSources.push({
        id: cfg.id,
        kind: "interview-config",
        label: cfg.title || `${cfg.roleTitle}${cfg.company ? ` @ ${cfg.company}` : ""}`,
        roleTitle: cfg.roleTitle,
        company: cfg.company,
        jobDescription: cfg.jobDescription,
        cvVersionId: cfg.selectedCvVersionId,
        interviewerName: cfg.interviewerName,
        assessmentAreas: cfg.focusAreas.slice(0, LIVE_INTERVIEW_LIMITS.maxAssessmentAreas),
        instructions: cfg.optionalInstructions,
        prepPackId: cfg.prepPackId,
      });
    }
    for (const analysis of career.jobAnalyses ?? []) {
      prefillSources.push({
        id: analysis.id,
        kind: "job-analysis",
        label: `${analysis.title}${analysis.company ? ` @ ${analysis.company}` : ""} (Job Match)`,
        roleTitle: analysis.title,
        company: analysis.company,
        jobDescription: analysis.rawText,
        assessmentAreas: analysis.requiredSkills.slice(0, 6),
      });
    }
  } else if (career) {
    for (const analysis of career.jobAnalyses ?? []) {
      prefillSources.push({
        id: analysis.id,
        kind: "job-analysis",
        label: `${analysis.title}${analysis.company ? ` @ ${analysis.company}` : ""} (Job Match)`,
        roleTitle: analysis.title,
        company: analysis.company,
        jobDescription: analysis.rawText,
        assessmentAreas: analysis.requiredSkills.slice(0, 6),
      });
    }
  }

  const prepOptions: LiveInterviewPrepOption[] = !career
    ? []
    : career.materials
        .filter((m) => m.kind === "interview-prep" && m.contentMarkdown.trim().length > 0)
        .map((m) => ({
          id: m.id,
          title: m.title,
          targetRole: m.targetRole || "",
          company: m.company || "",
          excerpt: stripSecretLines(m.contentMarkdown, LIVE_INTERVIEW_LIMITS.prepPackExcerpt),
          ...(m.sourceCvVersionId ? { sourceCvVersionId: m.sourceCvVersionId } : {}),
        }));

  const evidence = collectVerifiedCareerEvidence(career);
  const latestPrefill = prefillSources[0];
  const cvSelection = resolveDefaultCvSelection(cvOptions, latestPrefill?.cvVersionId);

  const initialCvId = cvSelection.selectedId;
  const chosenCv = cvOptions.find((c) => c.id === initialCvId);
  const cvSourceKind: LiveInterviewCvSourceKind = "cv-draft";

  const initialDraft: LiveInterviewSetupDraft = {
    cvSourceKind,
    cvVersionId: initialCvId,
    roleTitle:
      latestPrefill?.roleTitle ||
      chosenCv?.targetRole ||
      career?.targetRoles[0] ||
      "",
    jobDescription: latestPrefill?.jobDescription || chosenCv?.jobDescription || "",
    company: latestPrefill?.company || chosenCv?.company || "",
    interviewerName: latestPrefill?.interviewerName || "",
    assessmentAreas: latestPrefill?.assessmentAreas ?? [],
    instructions: latestPrefill?.instructions || "",
    prepPackId: latestPrefill?.prepPackId || prepOptions[0]?.id || "",
    ...(latestPrefill?.kind === "job-analysis" ? { sourceJobAnalysisId: latestPrefill.id } : {}),
    ...(latestPrefill?.kind === "interview-config"
      ? { sourceInterviewConfigId: latestPrefill.id }
      : {}),
  };

  return {
    cvOptions,
    prefillSources,
    prepOptions,
    hasVerifiedCareerMemory: evidence.facts.length > 0,
    verifiedRecordCount: evidence.facts.length,
    excludedUnverifiedCount: evidence.excludedUnverifiedCount,
    requiresExplicitCvChoice: cvSelection.requiresExplicitChoice,
    initialDraft,
  };
}

/**
 * Builds a pre-populated setup draft when continuing a new live segment from an interrupted
 * or paused Live Interview record. Requires fresh audio & external AI consent before starting.
 */
export function buildContinueDraftFromLiveSession(
  record: LiveInterviewSessionRecord,
  career: CareerProfileUnion | null,
): {
  draft: LiveInterviewSetupDraft;
  cvStillAvailable: boolean;
  notice?: string;
} {
  const drafts = !career
    ? []
    : isCareerProfile(career)
      ? career.resumeVersions
      : career.cvDrafts;
  const matchingDraft =
    record.cvSourceKind === "cv-draft"
      ? drafts.find(
          (d) => d.id === record.selectedCvVersionId && d.status !== "archived",
        )
      : undefined;

  if (record.cvSourceKind === "career-memory-only") {
    return {
      cvStillAvailable: true,
      draft: {
        cvSourceKind: "career-memory-only",
        cvVersionId: "career-memory",
        roleTitle: record.roleTitle,
        jobDescription: record.jobDescriptionExcerpt,
        company: record.company,
        interviewerName: record.interviewerName ?? "",
        assessmentAreas: [...record.assessmentAreas],
        instructions: record.instructions ?? "",
        prepPackId: record.prepPackId ?? "",
      },
    };
  }

  const notice = !matchingDraft
    ? `Previous CV "${record.selectedCvName}" was deleted or archived since that session. Select a CV below (or Verified Career Memory) to continue.`
    : record.selectedCvUpdatedAt && matchingDraft.updatedAt > record.selectedCvUpdatedAt
      ? `Notice: "${matchingDraft.name}" was edited after your earlier live segment started. The new segment will lock the updated CV.`
      : undefined;

  return {
    cvStillAvailable: Boolean(matchingDraft),
    ...(notice ? { notice } : {}),
    draft: {
      cvSourceKind: "cv-draft",
      cvVersionId: matchingDraft ? matchingDraft.id : "",
      roleTitle: record.roleTitle,
      jobDescription: record.jobDescriptionExcerpt,
      company: record.company,
      interviewerName: record.interviewerName ?? "",
      assessmentAreas: [...record.assessmentAreas],
      instructions: record.instructions ?? "",
      prepPackId: record.prepPackId ?? "",
    },
  };
}

/** Validates whether Live Interview setup is complete enough to lock & start real-time assistance. */
export function validateLiveInterviewSetup(
  draft: LiveInterviewSetupDraft,
  career: CareerProfileUnion | null,
): LiveInterviewSetupValidation {
  const missingFields: string[] = [];
  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  if (draft.roleTitle.trim().length < LIVE_INTERVIEW_MIN_ROLE_CHARS) {
    missingFields.push("Role / job title");
  }
  if (draft.jobDescription.trim().length < LIVE_INTERVIEW_MIN_JD_CHARS) {
    missingFields.push(`Job description (at least ${LIVE_INTERVIEW_MIN_JD_CHARS} characters)`);
  }

  const evidence = collectVerifiedCareerEvidence(career);
  if (evidence.excludedUnverifiedCount > 0) {
    warnings.push(
      `${evidence.excludedUnverifiedCount} unverified/AI-suggested Career Memory item${evidence.excludedUnverifiedCount === 1 ? "" : "s"} will remain excluded until reviewed.`,
    );
  }

  let cvUsable = false;
  let cvQuality: LiveInterviewCvQuality = "unknown";
  let selectedCvName = "";

  if (draft.cvSourceKind === "career-memory-only") {
    selectedCvName = "Verified Career Memory";
    if (evidence.facts.length === 0) {
      missingFields.push("Candidate CV or verified Career Memory");
      blockingReasons.push(
        "No verified Career Memory records exist yet. Import a CV or confirm Career Memory items first.",
      );
    } else {
      cvUsable = true;
      cvQuality = "ok";
      warnings.push(
        "Using verified Career Memory without a full CV document snapshot; project-specific CV bullets will not be available unless a CV draft is selected.",
      );
    }
  } else {
    const drafts = !career
      ? []
      : isCareerProfile(career)
        ? career.resumeVersions
        : career.cvDrafts;
    const matched = drafts.find(
      (d) =>
        d.status !== "archived" &&
        (d.id === draft.cvVersionId || (draft.cvVersionId === "master" && d.kind === "master")),
    );
    if (!matched) {
      missingFields.push("Candidate CV");
      blockingReasons.push("Select or import a CV version from CV Studio before starting.");
    } else {
      selectedCvName = matched.name;
      const check = assessLiveInterviewCvUsability(matched.contentMarkdown);
      cvUsable = check.usable;
      cvQuality = check.quality;
      if (!check.usable) {
        blockingReasons.push(
          check.reason ||
            "Selected CV extraction quality is poor. Review/fix it in CV Studio or re-import before starting.",
        );
      } else if (check.quality === "needs-review" && check.reason) {
        warnings.push(check.reason);
      }
    }
  }

  return {
    ready: missingFields.length === 0 && blockingReasons.length === 0 && cvUsable,
    missingFields,
    blockingReasons,
    warnings,
    cvUsable,
    cvQuality,
    selectedCvName,
  };
}

/** Creates an immutable session-scoped snapshot from a validated Live Interview setup draft. */
export function createLiveInterviewSnapshot(
  draft: LiveInterviewSetupDraft,
  career: CareerProfileUnion | null,
  opts?: { now?: number; externalAiConsented?: boolean },
): LiveInterviewContextSnapshot {
  const now = opts?.now ?? Date.now();
  const drafts = !career
    ? []
    : isCareerProfile(career)
      ? career.resumeVersions
      : career.cvDrafts;
  const chosenDraft =
    draft.cvSourceKind === "cv-draft"
      ? drafts.find(
          (d) =>
            d.status !== "archived" &&
            (d.id === draft.cvVersionId ||
              (draft.cvVersionId === "master" && d.kind === "master")),
        )
      : undefined;

  const prepItem = draft.prepPackId
    ? career?.materials.find((m) => m.id === draft.prepPackId && m.kind === "interview-prep")
    : undefined;

  const evidence = collectVerifiedCareerEvidence(career);
  const cvMarkdownSnapshot = chosenDraft
    ? stripSecretLines(chosenDraft.contentMarkdown, LIVE_INTERVIEW_LIMITS.cvMarkdownSnapshot)
    : "";
  const cvCheck = chosenDraft
    ? assessLiveInterviewCvUsability(cvMarkdownSnapshot)
    : { usable: evidence.facts.length > 0, quality: "ok" as LiveInterviewCvQuality };

  const assessmentAreas = draft.assessmentAreas
    .map((a) => stripSecretLines(a, LIVE_INTERVIEW_LIMITS.assessmentAreaLen))
    .filter(Boolean)
    .slice(0, LIVE_INTERVIEW_LIMITS.maxAssessmentAreas);

  const company = stripSecretLines(draft.company, LIVE_INTERVIEW_LIMITS.company);
  const interviewerName = stripSecretLines(
    draft.interviewerName,
    LIVE_INTERVIEW_LIMITS.interviewerName,
  );
  const instructions = stripSecretLines(draft.instructions, LIVE_INTERVIEW_LIMITS.instructions);

  return {
    version: 1,
    snapshotId: createSnapshotId(),
    createdAt: now,
    locked: true,
    cvSourceKind: chosenDraft ? "cv-draft" : "career-memory-only",
    cvVersionId: chosenDraft ? chosenDraft.id : "career-memory",
    cvVersionName: stripSecretLines(
      chosenDraft ? chosenDraft.name : "Verified Career Memory",
      LIVE_INTERVIEW_LIMITS.cvVersionName,
    ),
    ...(chosenDraft ? { cvVersionKind: chosenDraft.kind } : {}),
    cvContentFormat: chosenDraft ? "markdown-text" : "structured-memory",
    cvExtractionQuality: cvCheck.quality,
    cvMarkdownSnapshot,
    roleTitle: stripSecretLines(draft.roleTitle, LIVE_INTERVIEW_LIMITS.roleTitle),
    jobDescription: stripSecretLines(draft.jobDescription, LIVE_INTERVIEW_LIMITS.jobDescription),
    ...(company ? { company } : {}),
    ...(interviewerName ? { interviewerName } : {}),
    assessmentAreas,
    ...(instructions ? { instructions } : {}),
    ...(prepItem ? { prepPackId: prepItem.id } : {}),
    ...(prepItem
      ? { prepPackTitle: stripSecretLines(prepItem.title, LIVE_INTERVIEW_LIMITS.prepPackTitle) }
      : {}),
    ...(prepItem
      ? {
          prepPackExcerpt: stripSecretLines(
            prepItem.contentMarkdown,
            LIVE_INTERVIEW_LIMITS.prepPackExcerpt,
          ),
        }
      : {}),
    ...(draft.sourceJobAnalysisId ? { sourceJobAnalysisId: draft.sourceJobAnalysisId } : {}),
    ...(draft.sourceInterviewConfigId
      ? { sourceInterviewConfigId: draft.sourceInterviewConfigId }
      : {}),
    verifiedCandidateFacts: evidence.facts,
    excludedUnverifiedCount: evidence.excludedUnverifiedCount,
    ...(opts?.externalAiConsented !== undefined
      ? { externalAiConsented: opts.externalAiConsented }
      : {}),
  };
}

interface ParsedMarkdownSection {
  index: number;
  heading: string;
  body: string;
  isCoreIdentity: boolean;
}

function splitMarkdownSections(markdown: string): ParsedMarkdownSection[] {
  const lines = markdown.split(/\r?\n/);
  const sections: ParsedMarkdownSection[] = [];
  let currentHeading = "Candidate Overview & Core Summary";
  let currentLines: string[] = [];

  const flush = (): void => {
    const body = currentLines.join("\n").trim();
    if (!body) return;
    const normalizedHeading = currentHeading.toLowerCase();
    const isCoreIdentity =
      sections.length === 0 ||
      /(?:summary|profile|skills|competencies|technologies|header|overview)/.test(
        normalizedHeading,
      );
    sections.push({
      index: sections.length,
      heading: currentHeading,
      body,
      isCoreIdentity,
    });
  };

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      flush();
      currentHeading = headingMatch[1].trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  flush();

  if (sections.length === 0 && markdown.trim()) {
    sections.push({
      index: 0,
      heading: "CV Text",
      body: markdown.trim(),
      isCoreIdentity: true,
    });
  }
  return sections;
}

function fitJobDescriptionExcerpt(
  jd: string,
  keywords: Set<string>,
  maxChars: number,
): { text: string; truncated: boolean } {
  const clean = jd.trim();
  if (clean.length <= maxChars) {
    return { text: clean, truncated: false };
  }
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length <= 1) {
    return {
      text: `${clean.slice(0, maxChars - 18).trimEnd()}\n[... JD shortened]`,
      truncated: true,
    };
  }

  const chosen: string[] = [paragraphs[0]];
  let used = paragraphs[0].length;
  const remaining = paragraphs.slice(1).map((p, idx) => ({
    idx,
    text: p,
    score: scoreOverlap(p, keywords),
  }));
  remaining.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const selectedRest: Array<{ idx: number; text: string }> = [];
  for (const item of remaining) {
    if (used + item.text.length + 2 <= maxChars - 24) {
      selectedRest.push({ idx: item.idx, text: item.text });
      used += item.text.length + 2;
    }
  }
  selectedRest.sort((a, b) => a.idx - b.idx);
  for (const item of selectedRest) chosen.push(item.text);

  return {
    text: `${chosen.join("\n\n")}\n[... JD shortened to fit prompt allocation]`,
    truncated: true,
  };
}

/**
 * Selects relevance-ranked, provenance-labeled context blocks from the immutable
 * LiveInterviewContextSnapshot so live assistance gets rich role + JD + CV grounding
 * without dumping blindly or cutting essential CV context at 700 chars.
 */
export function selectLiveInterviewContextBlocks(
  snapshot: LiveInterviewContextSnapshot,
  opts: {
    focus: string;
    history?: ConversationTurn[];
    rollingSummary?: RollingConversationSummary | null;
  },
): { blocks: LiveInterviewBudgetBlock[]; meta: LiveInterviewSelectionMeta } {
  const recentHistory = (opts.history ?? [])
    .slice(-4)
    .map((t) => t.text)
    .join(" ");
  const summaryText = opts.rollingSummary
    ? [
        opts.rollingSummary.sections.objective,
        ...opts.rollingSummary.sections.openQuestions,
        ...opts.rollingSummary.sections.importantEntities,
      ].join(" ")
    : "";

  const queryKeywords = tokenizeKeywords(
    [
      opts.focus,
      recentHistory,
      summaryText,
      snapshot.roleTitle,
      snapshot.company ?? "",
      ...snapshot.assessmentAreas,
    ]
      .filter(Boolean)
      .join(" "),
  );

  const blocks: LiveInterviewBudgetBlock[] = [];

  // 1. Essential role & job description block
  const jdFitted = fitJobDescriptionExcerpt(snapshot.jobDescription, queryKeywords, 3_400);
  const roleLines: string[] = [
    `LIVE INTERVIEW CONTEXT (locked session snapshot ${snapshot.snapshotId}):`,
    `Target role: ${snapshot.roleTitle}${snapshot.company ? ` at ${snapshot.company}` : ""}`,
  ];
  if (snapshot.interviewerName) {
    roleLines.push(`Interviewer: ${snapshot.interviewerName}`);
  }
  if (snapshot.assessmentAreas.length > 0) {
    roleLines.push(`Focus / assessment areas: ${snapshot.assessmentAreas.join(", ")}`);
  }
  if (snapshot.instructions) {
    roleLines.push(`Candidate instructions for this interview: ${snapshot.instructions}`);
  }
  roleLines.push(`Job description:\n${jdFitted.text}`);

  blocks.push({
    key: "live-interview:role-jd",
    category: "career",
    priority: "essential",
    content: roleLines.join("\n"),
  });

  // 2. Essential CV Markdown snapshot (section-ranked for relevance up to ~4,200 chars)
  let cvSectionCount = 0;
  let cvTruncated = false;
  if (snapshot.cvMarkdownSnapshot.trim()) {
    const sections = splitMarkdownSections(snapshot.cvMarkdownSnapshot);
    cvSectionCount = sections.length;
    const MAX_CV_CHARS = 4_200;

    const scored = sections.map((sec) => ({
      ...sec,
      score:
        (sec.isCoreIdentity ? 100 : 0) +
        scoreOverlap(`${sec.heading} ${sec.body}`, queryKeywords) * 6,
    }));
    scored.sort((a, b) => b.score - a.score || a.index - b.index);

    const chosen: ParsedMarkdownSection[] = [];
    let usedChars = 0;
    for (const sec of scored) {
      const rendered = `## ${sec.heading}\n${sec.body}`;
      if (chosen.length === 0 && rendered.length > MAX_CV_CHARS) {
        chosen.push({
          ...sec,
          body: `${sec.body.slice(0, MAX_CV_CHARS - 64).trimEnd()}\n[... section trimmed]`,
        });
        usedChars = MAX_CV_CHARS;
        cvTruncated = true;
        break;
      }
      if (usedChars + rendered.length + 2 <= MAX_CV_CHARS) {
        chosen.push(sec);
        usedChars += rendered.length + 2;
      } else {
        cvTruncated = true;
      }
    }
    chosen.sort((a, b) => a.index - b.index);

    const cvHeader = `CANDIDATE CV SNAPSHOT (${snapshot.cvVersionName}, format: Markdown/extracted text — not raw PDF binary; quality: ${snapshot.cvExtractionQuality}):`;
    const cvBody = chosen.map((s) => `## ${s.heading}\n${s.body}`).join("\n\n");
    blocks.push({
      key: "live-interview:cv",
      category: "career",
      priority: "essential",
      content: `${cvHeader}\n${cvBody}${cvTruncated ? "\n[... remaining CV sections prioritized dynamically by question relevance]" : ""}`,
    });
  }

  // 3. Verified Career Memory facts (normal priority; excluded unverified items never included)
  let includedFacts = 0;
  if (snapshot.verifiedCandidateFacts.length > 0) {
    const rankedFacts = snapshot.verifiedCandidateFacts
      .map((f, idx) => ({
        fact: f,
        idx,
        score: scoreOverlap(`${f.title} ${f.summary}`, queryKeywords) * 4 + (idx < 3 ? 2 : 0),
      }))
      .sort((a, b) => b.score - a.score || a.idx - b.idx);

    const factLines: string[] = [];
    let factChars = 0;
    for (const item of rankedFacts) {
      const tag = item.fact.verification === "user-estimate" ? " [User estimate]" : "";
      const line = `- [${item.fact.category}] ${item.fact.title}: ${item.fact.summary}${tag}`;
      if (factChars + line.length > 1_600 && factLines.length >= 2) break;
      factLines.push(line);
      factChars += line.length + 1;
      includedFacts += 1;
    }

    if (factLines.length > 0) {
      const exclusionNote =
        snapshot.excludedUnverifiedCount > 0
          ? ` (${snapshot.excludedUnverifiedCount} unverified/AI-suggested Career Memory items were excluded)`
          : "";
      blocks.push({
        key: "live-interview:verified-facts",
        category: "career",
        priority: snapshot.cvSourceKind === "career-memory-only" ? "essential" : "normal",
        content: `VERIFIED CANDIDATE EVIDENCE${exclusionNote}:\n${factLines.join("\n")}`,
      });
    }
  }

  // 4. Optional Interview Prep notes (explicitly separated from verified facts)
  let prepIncluded = false;
  if (snapshot.prepPackExcerpt?.trim()) {
    prepIncluded = true;
    blocks.push({
      key: "live-interview:prep-pack",
      category: "career",
      priority: "normal",
      content: `OPTIONAL INTERVIEW PREP NOTES (${snapshot.prepPackTitle || "Linked prep pack"} — AI/draft preparation guidance ONLY, NOT verified candidate history unless corroborated by the CV or Verified Candidate Evidence above):\n${snapshot.prepPackExcerpt}`,
    });
  }

  return {
    blocks,
    meta: {
      cvVersionName: snapshot.cvVersionName,
      roleTitle: snapshot.roleTitle,
      ...(snapshot.company ? { company: snapshot.company } : {}),
      cvSectionCount,
      cvTruncated,
      jdTruncated: jdFitted.truncated,
      verifiedFactCount: includedFacts,
      excludedUnverifiedCount: snapshot.excludedUnverifiedCount,
      prepIncluded,
    },
  };
}

/** Strictly validates an incoming IPC `LiveInterviewContextSnapshot` payload. */
export function validateLiveInterviewSnapshotPayload(
  input: unknown,
): LiveInterviewContextSnapshot | null {
  if (!isPlainRecord(input)) return null;
  if (input.version !== 1) return null;
  if (typeof input.locked !== "boolean") return null;

  if (
    typeof input.snapshotId !== "string" ||
    !input.snapshotId.trim() ||
    input.snapshotId.length > LIVE_INTERVIEW_LIMITS.snapshotId
  ) {
    return null;
  }
  if (typeof input.createdAt !== "number" || !Number.isFinite(input.createdAt)) {
    return null;
  }
  if (input.cvSourceKind !== "cv-draft" && input.cvSourceKind !== "career-memory-only") {
    return null;
  }
  if (
    typeof input.cvVersionId !== "string" ||
    !input.cvVersionId.trim() ||
    input.cvVersionId.length > LIVE_INTERVIEW_LIMITS.cvVersionId
  ) {
    return null;
  }
  if (
    typeof input.cvVersionName !== "string" ||
    !input.cvVersionName.trim() ||
    input.cvVersionName.length > LIVE_INTERVIEW_LIMITS.cvVersionName
  ) {
    return null;
  }
  if (
    input.cvVersionKind !== undefined &&
    input.cvVersionKind !== "master" &&
    input.cvVersionKind !== "tailored" &&
    input.cvVersionKind !== "specialized"
  ) {
    return null;
  }
  if (input.cvContentFormat !== "markdown-text" && input.cvContentFormat !== "structured-memory") {
    return null;
  }
  if (
    input.cvExtractionQuality !== "ok" &&
    input.cvExtractionQuality !== "needs-review" &&
    input.cvExtractionQuality !== "poor" &&
    input.cvExtractionQuality !== "unknown"
  ) {
    return null;
  }
  if (
    typeof input.cvMarkdownSnapshot !== "string" ||
    input.cvMarkdownSnapshot.length > LIVE_INTERVIEW_LIMITS.cvMarkdownSnapshot
  ) {
    return null;
  }
  if (
    typeof input.roleTitle !== "string" ||
    !input.roleTitle.trim() ||
    input.roleTitle.length > LIVE_INTERVIEW_LIMITS.roleTitle
  ) {
    return null;
  }
  if (
    typeof input.jobDescription !== "string" ||
    !input.jobDescription.trim() ||
    input.jobDescription.length > LIVE_INTERVIEW_LIMITS.jobDescription
  ) {
    return null;
  }

  const optionalBounded = (val: unknown, max: number): string | undefined | null => {
    if (val === undefined) return undefined;
    if (typeof val !== "string" || val.length > max) return null;
    const trimmed = val.trim();
    return trimmed || undefined;
  };

  const company = optionalBounded(input.company, LIVE_INTERVIEW_LIMITS.company);
  if (company === null) return null;
  const interviewerName = optionalBounded(
    input.interviewerName,
    LIVE_INTERVIEW_LIMITS.interviewerName,
  );
  if (interviewerName === null) return null;
  const instructions = optionalBounded(input.instructions, LIVE_INTERVIEW_LIMITS.instructions);
  if (instructions === null) return null;
  const prepPackId = optionalBounded(input.prepPackId, LIVE_INTERVIEW_LIMITS.prepPackId);
  if (prepPackId === null) return null;
  const prepPackTitle = optionalBounded(input.prepPackTitle, LIVE_INTERVIEW_LIMITS.prepPackTitle);
  if (prepPackTitle === null) return null;
  const prepPackExcerpt = optionalBounded(
    input.prepPackExcerpt,
    LIVE_INTERVIEW_LIMITS.prepPackExcerpt,
  );
  if (prepPackExcerpt === null) return null;
  const sourceJobAnalysisId = optionalBounded(
    input.sourceJobAnalysisId,
    LIVE_INTERVIEW_LIMITS.sourceAnalysisId,
  );
  if (sourceJobAnalysisId === null) return null;
  const sourceInterviewConfigId = optionalBounded(
    input.sourceInterviewConfigId,
    LIVE_INTERVIEW_LIMITS.sourceConfigId,
  );
  if (sourceInterviewConfigId === null) return null;

  if (
    !Array.isArray(input.assessmentAreas) ||
    input.assessmentAreas.length > LIVE_INTERVIEW_LIMITS.maxAssessmentAreas
  ) {
    return null;
  }
  const assessmentAreas: string[] = [];
  for (const area of input.assessmentAreas) {
    if (typeof area !== "string" || area.length > LIVE_INTERVIEW_LIMITS.assessmentAreaLen) {
      return null;
    }
    const clean = stripSecretLines(area, LIVE_INTERVIEW_LIMITS.assessmentAreaLen);
    if (clean) assessmentAreas.push(clean);
  }

  if (
    !Array.isArray(input.verifiedCandidateFacts) ||
    input.verifiedCandidateFacts.length > LIVE_INTERVIEW_LIMITS.maxVerifiedFacts
  ) {
    return null;
  }
  const validCategories = new Set([
    "experience",
    "skill",
    "metric",
    "project",
    "summary",
    "certification",
  ]);
  const verifiedCandidateFacts: LiveInterviewEvidenceItem[] = [];
  for (const rawItem of input.verifiedCandidateFacts) {
    if (!isPlainRecord(rawItem)) return null;
    if (
      typeof rawItem.id !== "string" ||
      !rawItem.id.trim() ||
      rawItem.id.length > 80 ||
      typeof rawItem.category !== "string" ||
      !validCategories.has(rawItem.category) ||
      typeof rawItem.title !== "string" ||
      rawItem.title.length > LIVE_INTERVIEW_LIMITS.verifiedFactTitle ||
      typeof rawItem.summary !== "string" ||
      rawItem.summary.length > LIVE_INTERVIEW_LIMITS.verifiedFactSummary ||
      (rawItem.verification !== "user-confirmed" && rawItem.verification !== "user-estimate")
    ) {
      return null;
    }
    verifiedCandidateFacts.push({
      id: rawItem.id.trim(),
      category: rawItem.category as LiveInterviewEvidenceItem["category"],
      title: stripSecretLines(rawItem.title, LIVE_INTERVIEW_LIMITS.verifiedFactTitle),
      summary: stripSecretLines(rawItem.summary, LIVE_INTERVIEW_LIMITS.verifiedFactSummary),
      verification: rawItem.verification,
    });
  }

  if (
    typeof input.excludedUnverifiedCount !== "number" ||
    !Number.isInteger(input.excludedUnverifiedCount) ||
    input.excludedUnverifiedCount < 0 ||
    input.excludedUnverifiedCount > 10_000
  ) {
    return null;
  }

  if (
    input.externalAiConsented !== undefined &&
    typeof input.externalAiConsented !== "boolean"
  ) {
    return null;
  }

  return {
    version: 1,
    snapshotId: input.snapshotId.trim(),
    createdAt: input.createdAt,
    locked: input.locked,
    cvSourceKind: input.cvSourceKind,
    cvVersionId: input.cvVersionId.trim(),
    cvVersionName: stripSecretLines(input.cvVersionName, LIVE_INTERVIEW_LIMITS.cvVersionName),
    ...(input.cvVersionKind ? { cvVersionKind: input.cvVersionKind } : {}),
    cvContentFormat: input.cvContentFormat,
    cvExtractionQuality: input.cvExtractionQuality,
    cvMarkdownSnapshot: stripSecretLines(
      input.cvMarkdownSnapshot,
      LIVE_INTERVIEW_LIMITS.cvMarkdownSnapshot,
    ),
    roleTitle: stripSecretLines(input.roleTitle, LIVE_INTERVIEW_LIMITS.roleTitle),
    jobDescription: stripSecretLines(input.jobDescription, LIVE_INTERVIEW_LIMITS.jobDescription),
    ...(company ? { company: stripSecretLines(company, LIVE_INTERVIEW_LIMITS.company) } : {}),
    ...(interviewerName
      ? {
          interviewerName: stripSecretLines(
            interviewerName,
            LIVE_INTERVIEW_LIMITS.interviewerName,
          ),
        }
      : {}),
    assessmentAreas,
    ...(instructions
      ? { instructions: stripSecretLines(instructions, LIVE_INTERVIEW_LIMITS.instructions) }
      : {}),
    ...(prepPackId ? { prepPackId } : {}),
    ...(prepPackTitle
      ? { prepPackTitle: stripSecretLines(prepPackTitle, LIVE_INTERVIEW_LIMITS.prepPackTitle) }
      : {}),
    ...(prepPackExcerpt
      ? {
          prepPackExcerpt: stripSecretLines(
            prepPackExcerpt,
            LIVE_INTERVIEW_LIMITS.prepPackExcerpt,
          ),
        }
      : {}),
    ...(sourceJobAnalysisId ? { sourceJobAnalysisId } : {}),
    ...(sourceInterviewConfigId ? { sourceInterviewConfigId } : {}),
    verifiedCandidateFacts,
    excludedUnverifiedCount: input.excludedUnverifiedCount,
    ...(input.externalAiConsented !== undefined
      ? { externalAiConsented: input.externalAiConsented }
      : {}),
  };
}

export type ExternalConsentEvaluation =
  | { action: "allow" }
  | { action: "strip-career"; reason: "external-consent-disabled" }
  | { action: "block"; reason: "external-consent-disabled"; message: string };

/**
 * Evaluates whether sending career / live-interview context to the active LLM
 * provider is permitted under `allowExternalAiProcessing` and explicit session consent.
 * Uses actual endpoint destination so remote Ollama servers still require external consent.
 */
export function evaluateLiveExternalConsent(
  settings: Pick<Settings, "llm" | "context"> & { endpoints?: Partial<Settings["endpoints"]> },
  career: CareerProfileUnion | null,
  req: Pick<LlmRequest, "sessionContext" | "userConfirmedExternalSend">,
): ExternalConsentEvaluation {
  const provider = settings.llm.provider;
  if (!isExternalProviderDestination(provider, settings.endpoints)) {
    return { action: "allow" };
  }

  const liveSnapshot = req.sessionContext?.liveInterviewContext;
  const hasExplicitCv = Boolean(req.sessionContext?.sourceCvVersionId?.trim());
  const consentGranted = Boolean(
    career?.contextSettings.allowExternalAiProcessing ||
      req.userConfirmedExternalSend ||
      liveSnapshot?.externalAiConsented,
  );

  if (liveSnapshot || hasExplicitCv) {
    if (!consentGranted) {
      const providerLabel = PROVIDER_CATALOG[provider]?.name ?? provider;
      return {
        action: "block",
        reason: "external-consent-disabled",
        message: `External AI processing is off. Allow external AI processing for this session in Live Interview setup/Settings or switch to a local model on this device before sending your CV and interview context to ${providerLabel}.`,
      };
    }
    return { action: "allow" };
  }

  const mode = settings.context.persona;
  const careerEnabledForMode = Boolean(
    career &&
      career.contextSettings.enabled &&
      career.contextSettings.allowedModes[mode] &&
      selectCareerContextBlocks({
        careerProfile: career,
        mode,
        sessionContext: req.sessionContext,
      }).length > 0,
  );
  if (careerEnabledForMode && !consentGranted) {
    return {
      action: "strip-career",
      reason: "external-consent-disabled",
    };
  }

  return { action: "allow" };
}

/**
 * Evaluates whether background rolling summarization (`llm:summarize`) may call
 * an external AI provider when protected CV / interview context or Career Memory is active.
 */
export function evaluateRollingSummaryExternalConsent(
  settings: Pick<Settings, "llm" | "context"> & { endpoints?: Partial<Settings["endpoints"]> },
  career: CareerProfileUnion | null,
  req: Pick<RollingSummaryRequest, "persona" | "hasProtectedContext" | "userConfirmedExternalSend">,
): ExternalConsentEvaluation {
  const provider = settings.llm.provider;
  if (!isExternalProviderDestination(provider, settings.endpoints)) {
    return { action: "allow" };
  }
  if (!career || career.contextSettings.allowExternalAiProcessing || req.userConfirmedExternalSend) {
    return { action: "allow" };
  }

  const careerEnabledForMode = Boolean(
    career.contextSettings.enabled && career.contextSettings.allowedModes[req.persona],
  );
  if (req.hasProtectedContext || req.persona === "interview" || careerEnabledForMode) {
    return {
      action: "block",
      reason: "external-consent-disabled",
      message: "Background conversation summary paused while external AI processing is off.",
    };
  }

  return { action: "allow" };
}

/**
 * Evaluates whether Cloud Speech-to-Text (`groq`, `deepgram`, `fireworks`, `gemini`, `openai`)
 * is permitted to transmit captured microphone and call audio off-device under external AI consent settings.
 */
export function evaluateCloudSttExternalConsent(
  settings: Pick<Settings, "stt">,
  career: CareerProfileUnion | null,
  req?: { userConfirmedExternalSend?: boolean },
): ExternalConsentEvaluation {
  if (settings.stt.provider === "local-whisper") {
    return { action: "allow" };
  }
  if (!career || career.contextSettings.allowExternalAiProcessing || req?.userConfirmedExternalSend) {
    return { action: "allow" };
  }
  return {
    action: "block",
    reason: "external-consent-disabled",
    message:
      "External AI processing is off. Enable External AI processing in Career Memory / Settings or switch transcription to Local Whisper before sending audio to cloud STT.",
  };
}

/**
 * Evaluates whether Cloud Text-to-Speech (`openai`) is permitted to transmit
 * text off-device under external AI consent settings.
 */
export function evaluateCloudTtsExternalConsent(
  settings: Pick<Settings, "tts">,
  career: CareerProfileUnion | null,
  req?: { userConfirmedExternalSend?: boolean },
): ExternalConsentEvaluation {
  const provider = settings.tts?.provider ?? "system";
  if (provider === "system" || provider === "kokoro") {
    return { action: "allow" };
  }
  if (!career || career.contextSettings.allowExternalAiProcessing || req?.userConfirmedExternalSend) {
    return { action: "allow" };
  }
  const label =
    provider === "gemini" ? "Google Gemini" : provider === "groq" ? "Groq" : "OpenAI";
  return {
    action: "block",
    reason: "external-consent-disabled",
    message:
      `External AI processing is off. Enable External AI processing in Career Memory / Settings to use ${label} Cloud Speech, or switch to Kokoro Neural / System Speech (local offline).`,
  };
}
