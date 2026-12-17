import type { ParsedCvStructure, CvDocumentFormat } from "./cvImport";
import {
  normalizeInterviewConfigs,
  normalizeInterviewSessions,
  type InterviewConfig,
  type InterviewSession,
} from "./interview";
import {
  looksLikeSecretValue,
  normalizeUserProfile,
  PROFILE_FIELD_LIMITS,
} from "./profile";
import type { PersonaId, UserProfile } from "./types";

// Schema versions
export const CAREER_SCHEMA_VERSION = 2;
export const CAREER_SCHEMA_VERSION_LEGACY = 1;
export const MAX_CAREER_JSON_BYTES = 8 * 1024 * 1024; // 8 MB backup/storage bound

export type CareerSourceType = "cv-import" | "manual" | "conversation" | "ai-draft";
export type CareerVerificationState = "user-confirmed" | "user-estimate" | "ai-suggested";

export interface CareerSourceAttribution {
  sourceType: CareerSourceType | "settings-profile";
  sourceLabel: string;
  sourceDocumentId?: string;
  addedAt: number;
  updatedAt: number;
}

export type IdentityFieldKey = "fullName" | "preferredName" | "headline" | "email" | "location";

export interface IdentityFieldProvenance {
  sourceType: CareerSourceType | "settings-profile";
  sourceLabel: string;
  verification: CareerVerificationState;
  updatedAt: number;
  lastConfirmedAt?: number;
  sources?: CareerSourceAttribution[];
}

export interface IdentityFieldConflict {
  field: IdentityFieldKey;
  incomingValue: string;
  sourceType: CareerSourceType | "settings-profile";
  sourceLabel: string;
  detectedAt: number;
}

export type ProfessionalSummaryState = "ai-draft" | "user-edited" | "confirmed";

export interface ProfessionalSummaryVersion {
  id: string;
  text: string;
  state: ProfessionalSummaryState;
  savedAt: number;
  sourceLabel: string;
  note?: string;
}

export interface ProfessionalSummaryPendingDraft {
  text: string;
  generatedAt: number;
  sourceLabel: string;
  sourceFactIds: string[];
  sourceFactLabels?: string[];
  sourceFactFingerprint: string;
  mode: "local" | "ai";
}

export interface MasterProfessionalSummary {
  text: string;
  state: ProfessionalSummaryState;
  includeInAiContext: boolean;
  updatedAt: number;
  lastConfirmedAt?: number;
  sourceLabel: string;
  sources: CareerSourceAttribution[];
  sourceFactIds: string[];
  sourceFactLabels?: string[];
  sourceFactFingerprint: string;
  history: ProfessionalSummaryVersion[];
  pendingDraft?: ProfessionalSummaryPendingDraft;
}

export interface CareerDedupMigrationRecord {
  version: number;
  ranAt: number;
  beforeCounts: Record<string, number>;
  afterCounts: Record<string, number>;
  removedDuplicates: number;
  consolidatedSources: number;
}

export interface CareerProvenance {
  sourceType: CareerSourceType;
  sourceLabel: string;
  addedAt: number;
  updatedAt: number;
  lastConfirmedAt?: number;
  verification: CareerVerificationState;
  includeInAiContext: boolean;
  dedupKey?: string;
  sources?: CareerSourceAttribution[];
  archived?: boolean;
}

export interface CareerLink {
  id: string;
  label: string;
  url: string;
}

export interface CareerIdentity {
  fullName: string;
  preferredName?: string;
  headline: string;
  email?: string;
  location: string;
  targetCountry: string;
  targetRegions: string[];
  workPreferences: string;
  links: CareerLink[];
  fieldProvenance?: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>>;
  conflicts?: IdentityFieldConflict[];
}

export interface CareerTextItem {
  id: string;
  label: string;
  text: string;
  provenance: CareerProvenance;
}

export interface CareerBullet {
  id: string;
  text: string;
  provenance: CareerProvenance;
}

export interface CareerExperienceItem {
  id: string;
  role: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  summary: string;
  responsibilities: string[];
  bullets: CareerBullet[];
  skillsUsed: string[];
  provenance: CareerProvenance;
}

export interface CareerAchievementItem {
  id: string;
  title: string;
  impact: string;
  metric: string;
  isEstimate: boolean;
  experienceId?: string;
  provenance: CareerProvenance;
}

export type CareerSkillProficiency = "core" | "proficient" | "familiar";

export interface CareerSkillItem {
  id: string;
  name: string;
  category: string;
  proficiency: CareerSkillProficiency;
  evidence: string;
  provenance: CareerProvenance;
}

export interface CareerEducationItem {
  id: string;
  institution: string;
  degree: string;
  dateRange: string;
  details: string;
  provenance: CareerProvenance;
}

export interface CareerCertificationItem {
  id: string;
  name: string;
  issuer: string;
  date: string;
  provenance: CareerProvenance;
}

export interface CareerProjectItem {
  id: string;
  name: string;
  description: string;
  technologies: string[];
  url: string;
  provenance: CareerProvenance;
}

export interface CareerPublicationItem {
  id: string;
  title: string;
  venueOrIssuer: string;
  date: string;
  url: string;
  provenance: CareerProvenance;
}

export interface CareerMetricItem {
  id: string;
  label: string;
  value: string;
  unit: string;
  timeframe: string;
  basisNote: string;
  isEstimate: boolean;
  provenance: CareerProvenance;
}

export interface CareerSourceDocument {
  id: string;
  fileName: string;
  format: CvDocumentFormat;
  importedAt: number;
  charCount: number;
  excerpt: string;
  storedFileId?: string;
  byteSize?: number;
  sha256?: string;
  binaryPreserved?: boolean;
  extractionStatus?: "ok" | "needs-review" | "poor";
  qualityIssues?: string[];
}

export type ResumeVersionKind = "master" | "tailored" | "specialized";
export type ResumeSpecialtyKind =
  | "tech"
  | "executive"
  | "academic"
  | "creative"
  | "career-changer";

export type ResumeVersionStatus =
  | "draft"
  | "ready"
  | "applied"
  | "interviewing"
  | "archived";

export interface ResumeVersionSnapshot {
  id: string;
  savedAt: number;
  note: string;
  contentMarkdown: string;
}

export interface ResumeVersion {
  id: string;
  name: string;
  kind: ResumeVersionKind;
  specialty?: ResumeSpecialtyKind;
  targetRole: string;
  company: string;
  jobAnalysisId?: string;
  sourceVersionId?: string;
  sourceVersionUpdatedAt?: number;
  sourceDocumentId?: string;
  sourceDocumentName?: string;
  reviewStatus?: "unreviewed" | "reviewed";
  jobDescription?: string;
  targetCountryOrMarket?: string;
  lastSyncedFromMasterAt?: number;
  status: ResumeVersionStatus;
  contentMarkdown: string;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
  changeHistory: ResumeVersionSnapshot[];
}

export interface JobAnalysisRecord {
  id: string;
  title: string;
  company: string;
  countryOrRegion: string;
  rawText: string;
  requiredSkills: string[];
  preferredSkills: string[];
  responsibilities: string[];
  qualifications: string[];
  keywords: string[];
  supportedByRecords: string[];
  needsConfirmation: string[];
  missingFromRecords: string[];
  transferableAngles: string[];
  heuristicCoveragePercent: number;
  strategyNotes: string;
  createdAt: number;
}

export type ApplicationMaterialKind =
  | "cover-letter"
  | "linkedin"
  | "case-study"
  | "reference-list"
  | "interview-prep"
  | "salary-negotiation"
  | "offer-comparison";

export interface ApplicationMaterialRecord {
  id: string;
  kind: ApplicationMaterialKind;
  title: string;
  targetRole: string;
  company: string;
  countryOrMarket: string;
  contentMarkdown: string;
  workflowId: string;
  sourceCvVersionId?: string;
  sourceCvName?: string;
  sourceCvKind?: ResumeVersionKind;
  sourceCvUpdatedAt?: number;
  sourceCvSnapshot?: string;
  jobDescriptionSnapshot?: string;
  createdAt: number;
  updatedAt: number;
}

export type CareerSuggestionCategory = "achievement" | "skill" | "fact" | "experience";

export interface CareerMemorySuggestion {
  id: string;
  category: CareerSuggestionCategory;
  title: string;
  content: string;
  sourceType: CareerSourceType;
  sourceLabel: string;
  createdAt: number;
  duplicateOfId?: string;
  duplicateSummary?: string;
  conflictWithId?: string;
  conflictSummary?: string;
  needsEstimateFlag?: boolean;
}

export interface CareerContextSettings {
  enabled: boolean;
  allowedModes: Record<PersonaId, boolean>;
  maxContextTokens: number;
  allowExternalAiProcessing: boolean;
  /** True once legacy off-by-default migration ran or user explicitly toggled external AI setting. */
  externalAiConsentExplicit?: boolean;
}

// ============================================================================
// SIMPLIFIED MASTER PROFILE SCHEMA (v2)
// Single master CV → AI-assisted improvements → tailored CVs for different roles
// Consolidates 27 top-level arrays into 8 core arrays
// ============================================================================

export type MasterVerificationState = "user-confirmed" | "user-estimate" | "ai-suggested";

export interface MasterProvenance {
  sourceType: CareerSourceType;
  sourceLabel: string;
  addedAt: number;
  updatedAt: number;
  lastConfirmedAt?: number;
  verification: MasterVerificationState;
  includeInAiContext: boolean;
  dedupKey?: string;
  sources?: CareerSourceAttribution[];
  archived?: boolean;
}

export interface MasterLink {
  id: string;
  label: string;
  url: string;
}

export interface MasterIdentity {
  fullName: string;
  preferredName?: string;
  headline: string;
  email?: string;
  location: string;
  targetCountry: string;
  targetRegions: string[];
  workPreferences: string;
  links: MasterLink[];
  fieldProvenance?: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>>;
  conflicts?: IdentityFieldConflict[];
}

export interface MasterSummary {
  id: string;
  label: string;
  text: string;
  provenance: MasterProvenance;
}

export interface MasterExperienceBullet {
  id: string;
  text: string;
  provenance: MasterProvenance;
}

export interface MasterExperience {
  id: string;
  role: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  summary: string;
  responsibilities: string[];
  bullets: MasterExperienceBullet[];
  skillsUsed: string[];
  provenance: MasterProvenance;
}

export type MasterSkillProficiency = "core" | "proficient" | "familiar";

export interface MasterSkill {
  id: string;
  name: string;
  category: string;
  proficiency: MasterSkillProficiency;
  evidence: string;
  provenance: MasterProvenance;
}

export interface MasterEducation {
  id: string;
  institution: string;
  degree: string;
  dateRange: string;
  details: string;
  provenance: MasterProvenance;
}

export interface MasterCertification {
  id: string;
  name: string;
  issuer: string;
  date: string;
  provenance: MasterProvenance;
}

export interface MasterProject {
  id: string;
  name: string;
  description: string;
  technologies: string[];
  url: string;
  provenance: MasterProvenance;
}

export interface MasterLanguage {
  id: string;
  name: string;
  proficiency: string;
  provenance: MasterProvenance;
}

export interface MasterMetric {
  id: string;
  label: string;
  value: string;
  unit: string;
  timeframe: string;
  basisNote: string;
  isEstimate: boolean;
  provenance: MasterProvenance;
}

export interface MasterCVDraft {
  id: string;
  name: string;
  kind: "master" | "tailored" | "specialized";
  specialty?: "tech" | "executive" | "academic" | "creative" | "career-changer";
  targetRole: string;
  company: string;
  jobAnalysisId?: string;
  sourceVersionId?: string;
  sourceVersionUpdatedAt?: number;
  sourceDocumentId?: string;
  sourceDocumentName?: string;
  reviewStatus?: "unreviewed" | "reviewed";
  jobDescription?: string;
  targetCountryOrMarket?: string;
  lastSyncedFromMasterAt?: number;
  status: "draft" | "ready" | "applied" | "interviewing" | "archived";
  contentMarkdown: string;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
  changeHistory: Array<{
    id: string;
    savedAt: number;
    note: string;
    contentMarkdown: string;
  }>;
}

export type LiveInterviewRetentionMode =
  | "metadata-only"
  | "recap-and-summary"
  | "full-transcript";

export type LiveInterviewSessionStatus =
  | "active"
  | "paused"
  | "interrupted"
  | "completed"
  | "discarded";

export interface LiveInterviewRecap {
  objective: string;
  keyQuestions: string[];
  suggestedTalkingPoints: string[];
  followUpNotes: string;
  rollingSummary?: string;
  savedAt: number;
}

export interface LiveInterviewTranscriptSnippet {
  id: string;
  speaker: "them" | "me";
  text: string;
  createdAt: number;
}

export interface LiveInterviewSessionRecord {
  id: string;
  snapshotId: string;
  parentSessionId?: string;
  status: LiveInterviewSessionStatus;
  roleTitle: string;
  company: string;
  interviewerName?: string;
  jobDescriptionExcerpt: string;
  assessmentAreas: string[];
  instructions?: string;
  cvSourceKind: "cv-draft" | "career-memory-only";
  selectedCvVersionId: string;
  selectedCvName: string;
  selectedCvKind?: ResumeVersionKind;
  selectedCvUpdatedAt?: number;
  cvSnapshotExcerpt?: string;
  cvSnapshotPurgedAt?: number;
  sourceCvDeletedAt?: number;
  sourceCvDeletedName?: string;
  prepPackId?: string;
  prepPackTitle?: string;
  retentionMode: LiveInterviewRetentionMode;
  savedRecap?: LiveInterviewRecap;
  savedTranscript?: LiveInterviewTranscriptSnippet[];
  questionCount: number;
  answerCount: number;
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
  interruptedAt?: number;
}

export interface MasterJobAnalysis {
  id: string;
  title: string;
  company: string;
  countryOrRegion: string;
  rawText: string;
  requiredSkills: string[];
  preferredSkills: string[];
  responsibilities: string[];
  qualifications: string[];
  keywords: string[];
  supportedByRecords: string[];
  needsConfirmation: string[];
  missingFromRecords: string[];
  transferableAngles: string[];
  heuristicCoveragePercent: number;
  strategyNotes: string;
  createdAt: number;
}

export interface MasterApplicationMaterial {
  id: string;
  kind: "cover-letter" | "linkedin" | "case-study" | "reference-list" | "interview-prep" | "salary-negotiation" | "offer-comparison";
  title: string;
  targetRole: string;
  company: string;
  countryOrMarket: string;
  contentMarkdown: string;
  workflowId: string;
  sourceCvVersionId?: string;
  sourceCvName?: string;
  sourceCvKind?: ResumeVersionKind;
  sourceCvUpdatedAt?: number;
  sourceCvSnapshot?: string;
  jobDescriptionSnapshot?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MasterSourceDocument {
  id: string;
  fileName: string;
  format: CvDocumentFormat;
  importedAt: number;
  charCount: number;
  excerpt: string;
  storedFileId?: string;
  byteSize?: number;
  sha256?: string;
  binaryPreserved?: boolean;
  extractionStatus?: "ok" | "needs-review" | "poor";
  qualityIssues?: string[];
}

export interface LegacySettingsMigrationRecord {
  lastRunAt: number;
  sourceDigest: string;
  migratedCount: number;
  reviewCount: number;
  skippedCount: number;
  warnings: string[];
  migratedFields: string[];
  skippedFields: string[];
  reviewFields: string[];
}

export interface MasterProfile {
  schemaVersion: number;
  updatedAt: number;
  identity: MasterIdentity;
  summaries: MasterSummary[];
  experience: MasterExperience[];
  skills: MasterSkill[];
  education: MasterEducation[];
  certifications: MasterCertification[];
  projects: MasterProject[];
  languages: MasterLanguage[];
  targetRoles: string[];
  verifiedMetrics: MasterMetric[];
  cvDrafts: MasterCVDraft[];
  jobAnalyses: MasterJobAnalysis[];
  materials: MasterApplicationMaterial[];
  sourceDocuments: MasterSourceDocument[];
  professionalSummary?: MasterProfessionalSummary;
  dedupMigration?: CareerDedupMigrationRecord;
  pendingSuggestions?: CareerMemorySuggestion[];
  legacySettingsMigration?: LegacySettingsMigrationRecord;
  interviewConfigs?: InterviewConfig[];
  interviewSessions?: InterviewSession[];
  liveInterviewSessions?: LiveInterviewSessionRecord[];
  contextSettings: CareerContextSettings;
}

export interface CareerProfile {
  schemaVersion: number;
  updatedAt: number;
  identity: CareerIdentity;
  summaries: CareerTextItem[];
  experience: CareerExperienceItem[];
  achievements: CareerAchievementItem[];
  skills: CareerSkillItem[];
  education: CareerEducationItem[];
  certifications: CareerCertificationItem[];
  projects: CareerProjectItem[];
  publicationsAndAwards: CareerPublicationItem[];
  languages: string[];
  targetRoles: string[];
  verifiedMetrics: CareerMetricItem[];
  careerFacts: CareerTextItem[];
  sourceDocuments: CareerSourceDocument[];
  resumeVersions: ResumeVersion[];
  jobAnalyses: JobAnalysisRecord[];
  materials: ApplicationMaterialRecord[];
  pendingSuggestions: CareerMemorySuggestion[];
  contextSettings: CareerContextSettings;
}

/** Union type for both CareerProfile (v1) and MasterProfile (v2) */
export type CareerProfileUnion = CareerProfile | MasterProfile;

/** Type guard to check if profile is MasterProfile (v2) */
export function isMasterProfile(profile: CareerProfileUnion): profile is MasterProfile {
  return "cvDrafts" in profile;
}

/** Type guard to check if profile is CareerProfile (v1) */
export function isCareerProfile(profile: CareerProfileUnion): profile is CareerProfile {
  return !("cvDrafts" in profile) && "resumeVersions" in profile && "pendingSuggestions" in profile;
}

export type CareerImportResolution = "add" | "replace" | "skip";

export interface CareerImportPreview {
  sourceDocument: CareerSourceDocument;
  parsed?: ParsedCvStructure;
  identityChanges: Partial<CareerIdentity>;
  summaryCandidate: string;
  summaryConflict: string | null;
  newExperience: CareerExperienceItem[];
  conflictingExperience: Array<{
    incoming: CareerExperienceItem;
    existingId: string;
    existingLabel: string;
    resolution: CareerImportResolution;
  }>;
  newSkills: CareerSkillItem[];
  duplicateSkillsCount: number;
  newEducation: CareerEducationItem[];
  newCertifications: string[];
  newProjects: CareerProjectItem[];
  newPublications: string[];
  newLanguages: string[];
  additionalSections?: Array<{ heading: string; content: string }>;
  targetRoleCandidate: string;
  warnings: string[];
}

export interface TextDiffLine {
  type: "same" | "added" | "removed";
  text: string;
}

let idCounter = 0;
export function createCareerId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createDefaultCareerContextSettings(): CareerContextSettings {
  return {
    enabled: true,
    allowedModes: {
      interview: true,
      coding: true,
      meeting: true,
      sales: true,
      custom: true,
      lecture: true,
    },
    maxContextTokens: 1200,
    allowExternalAiProcessing: true,
  };
}

export function createProvenance(
  partial?: Partial<CareerProvenance>,
  now = Date.now(),
): CareerProvenance {
  const sourceType = partial?.sourceType ?? "manual";
  const defaultVerification: CareerVerificationState =
    sourceType === "ai-draft" || sourceType === "conversation"
      ? "ai-suggested"
      : "user-confirmed";
  const verification: CareerVerificationState =
    partial?.verification === "user-estimate" ||
    partial?.verification === "ai-suggested" ||
    partial?.verification === "user-confirmed"
      ? partial.verification
      : defaultVerification;
  return {
    sourceType,
    sourceLabel: (partial?.sourceLabel ?? "Manual entry").slice(0, 140),
    addedAt: typeof partial?.addedAt === "number" ? partial.addedAt : now,
    updatedAt: typeof partial?.updatedAt === "number" ? partial.updatedAt : now,
    lastConfirmedAt:
      verification === "ai-suggested"
        ? partial?.lastConfirmedAt
        : typeof partial?.lastConfirmedAt === "number"
          ? partial.lastConfirmedAt
          : now,
    verification,
    includeInAiContext:
      verification === "ai-suggested"
        ? false
        : typeof partial?.includeInAiContext === "boolean"
          ? partial.includeInAiContext
          : true,
    ...(partial?.dedupKey ? { dedupKey: partial.dedupKey.slice(0, 180) } : {}),
    ...(Array.isArray(partial?.sources) && partial.sources.length > 0
      ? { sources: partial.sources.slice(0, 20) }
      : {}),
    ...(partial?.archived ? { archived: true } : {}),
  };
}

export function createMasterProvenance(
  partial?: Partial<MasterProvenance>,
  now = Date.now(),
): MasterProvenance {
  const sourceType = partial?.sourceType ?? "manual";
  const defaultVerification: MasterVerificationState =
    sourceType === "ai-draft" || sourceType === "conversation"
      ? "ai-suggested"
      : "user-confirmed";
  const verification: MasterVerificationState =
    partial?.verification === "user-estimate" ||
    partial?.verification === "ai-suggested" ||
    partial?.verification === "user-confirmed"
      ? partial.verification
      : defaultVerification;
  return {
    sourceType,
    sourceLabel: (partial?.sourceLabel ?? "Manual entry").slice(0, 140),
    addedAt: typeof partial?.addedAt === "number" ? partial.addedAt : now,
    updatedAt: typeof partial?.updatedAt === "number" ? partial.updatedAt : now,
    lastConfirmedAt:
      verification === "ai-suggested"
        ? partial?.lastConfirmedAt
        : typeof partial?.lastConfirmedAt === "number"
          ? partial.lastConfirmedAt
          : now,
    verification,
    includeInAiContext:
      verification === "ai-suggested"
        ? false
        : typeof partial?.includeInAiContext === "boolean"
          ? partial.includeInAiContext
          : true,
    ...(partial?.dedupKey ? { dedupKey: partial.dedupKey.slice(0, 180) } : {}),
    ...(Array.isArray(partial?.sources) && partial.sources.length > 0
      ? { sources: partial.sources.slice(0, 20) }
      : {}),
    ...(partial?.archived ? { archived: true } : {}),
  };
}

export function createDefaultMasterProfile(): MasterProfile {
  return {
    schemaVersion: CAREER_SCHEMA_VERSION,
    updatedAt: Date.now(),
    identity: {
      fullName: "",
      headline: "",
      location: "",
      targetCountry: "",
      targetRegions: [],
      workPreferences: "",
      links: [],
    },
    summaries: [],
    experience: [],
    skills: [],
    education: [],
    certifications: [],
    projects: [],
    languages: [],
    targetRoles: [],
    verifiedMetrics: [],
    cvDrafts: [],
    jobAnalyses: [],
    materials: [],
    sourceDocuments: [],
    pendingSuggestions: [],
    contextSettings: createDefaultCareerContextSettings(),
  };
}

/**
 * Migrates a legacy CareerProfile (v1) to the new MasterProfile (v2).
 * Maps all 27 top-level arrays into 8 core arrays with provenance preserved.
 * Non-destructive: returns new MasterProfile, does not mutate input.
 */
export function migrateCareerProfileToMaster(legacy: CareerProfile): MasterProfile {
  const now = Date.now();

  // Map identity
  const identity: MasterIdentity = {
    fullName: legacy.identity.fullName,
    headline: legacy.identity.headline,
    location: legacy.identity.location,
    targetCountry: legacy.identity.targetCountry,
    targetRegions: legacy.identity.targetRegions,
    workPreferences: legacy.identity.workPreferences,
    links: legacy.identity.links.map(l => ({
      id: l.id,
      label: l.label,
      url: l.url,
    })),
  };

  // Map summaries + preserve v1 careerFacts & unlinked achievements
  const summaries: MasterSummary[] = legacy.summaries.map(s => ({
    id: s.id,
    label: s.label,
    text: s.text,
    provenance: {
      sourceType: s.provenance.sourceType,
      sourceLabel: s.provenance.sourceLabel,
      addedAt: s.provenance.addedAt,
      updatedAt: s.provenance.updatedAt,
      lastConfirmedAt: s.provenance.lastConfirmedAt,
      verification: s.provenance.verification,
      includeInAiContext: s.provenance.includeInAiContext,
    },
  }));
  for (const fact of legacy.careerFacts) {
    if (!fact.text.trim()) continue;
    summaries.push({
      id: fact.id,
      label: fact.label || "Career Fact",
      text: fact.text,
      provenance: {
        sourceType: fact.provenance.sourceType,
        sourceLabel: fact.provenance.sourceLabel,
        addedAt: fact.provenance.addedAt,
        updatedAt: fact.provenance.updatedAt,
        lastConfirmedAt: fact.provenance.lastConfirmedAt,
        verification: fact.provenance.verification,
        includeInAiContext: fact.provenance.includeInAiContext,
      },
    });
  }

  // Map experience (and preserve achievements linked by experienceId, or promote remaining achievements to summaries)
  const experience: MasterExperience[] = legacy.experience.map(e => ({
    id: e.id,
    role: e.role,
    company: e.company,
    location: e.location,
    startDate: e.startDate,
    endDate: e.endDate,
    current: e.current,
    summary: e.summary,
    responsibilities: e.responsibilities,
    bullets: e.bullets.map(b => ({
      id: b.id,
      text: b.text,
      provenance: {
        sourceType: b.provenance.sourceType,
        sourceLabel: b.provenance.sourceLabel,
        addedAt: b.provenance.addedAt,
        updatedAt: b.provenance.updatedAt,
        lastConfirmedAt: b.provenance.lastConfirmedAt,
        verification: b.provenance.verification,
        includeInAiContext: b.provenance.includeInAiContext,
      },
    })),
    skillsUsed: e.skillsUsed,
    provenance: {
      sourceType: e.provenance.sourceType,
      sourceLabel: e.provenance.sourceLabel,
      addedAt: e.provenance.addedAt,
      updatedAt: e.provenance.updatedAt,
      lastConfirmedAt: e.provenance.lastConfirmedAt,
      verification: e.provenance.verification,
      includeInAiContext: e.provenance.includeInAiContext,
    },
  }));
  for (const ach of legacy.achievements) {
    const achText = [ach.impact, ach.metric ? `(${ach.metric}${ach.isEstimate ? " est." : ""})` : ""]
      .filter(Boolean)
      .join(" ");
    const fullText = ach.title && achText ? `${ach.title}: ${achText}` : ach.title || achText;
    if (!fullText.trim()) continue;
    const achProvenance = {
      sourceType: ach.provenance.sourceType,
      sourceLabel: ach.provenance.sourceLabel,
      addedAt: ach.provenance.addedAt,
      updatedAt: ach.provenance.updatedAt,
      lastConfirmedAt: ach.provenance.lastConfirmedAt,
      verification: ach.provenance.verification,
      includeInAiContext: ach.provenance.includeInAiContext,
    };
    const linkedExp = ach.experienceId ? experience.find((exp) => exp.id === ach.experienceId) : undefined;
    if (linkedExp) {
      linkedExp.bullets.push({ id: ach.id, text: fullText, provenance: achProvenance });
    } else {
      summaries.push({
        id: ach.id,
        label: ach.title || "Achievement",
        text: achText || ach.title,
        provenance: achProvenance,
      });
    }
  }

  // Map skills
  const skills: MasterSkill[] = legacy.skills.map(s => ({
    id: s.id,
    name: s.name,
    category: s.category,
    proficiency: s.proficiency,
    evidence: s.evidence,
    provenance: {
      sourceType: s.provenance.sourceType,
      sourceLabel: s.provenance.sourceLabel,
      addedAt: s.provenance.addedAt,
      updatedAt: s.provenance.updatedAt,
      lastConfirmedAt: s.provenance.lastConfirmedAt,
      verification: s.provenance.verification,
      includeInAiContext: s.provenance.includeInAiContext,
    },
  }));

  // Map education
  const education: MasterEducation[] = legacy.education.map(e => ({
    id: e.id,
    institution: e.institution,
    degree: e.degree,
    dateRange: e.dateRange,
    details: e.details,
    provenance: {
      sourceType: e.provenance.sourceType,
      sourceLabel: e.provenance.sourceLabel,
      addedAt: e.provenance.addedAt,
      updatedAt: e.provenance.updatedAt,
      lastConfirmedAt: e.provenance.lastConfirmedAt,
      verification: e.provenance.verification,
      includeInAiContext: e.provenance.includeInAiContext,
    },
  }));

  // Map certifications + preserve v1 publicationsAndAwards
  const certifications: MasterCertification[] = [
    ...legacy.certifications.map(c => ({
      id: c.id,
      name: c.name,
      issuer: c.issuer,
      date: c.date,
      provenance: {
        sourceType: c.provenance.sourceType,
        sourceLabel: c.provenance.sourceLabel,
        addedAt: c.provenance.addedAt,
        updatedAt: c.provenance.updatedAt,
        lastConfirmedAt: c.provenance.lastConfirmedAt,
        verification: c.provenance.verification,
        includeInAiContext: c.provenance.includeInAiContext,
      },
    })),
    ...legacy.publicationsAndAwards.map(pub => ({
      id: pub.id,
      name: pub.title,
      issuer: pub.venueOrIssuer,
      date: pub.date,
      provenance: {
        sourceType: pub.provenance.sourceType,
        sourceLabel: pub.provenance.sourceLabel,
        addedAt: pub.provenance.addedAt,
        updatedAt: pub.provenance.updatedAt,
        lastConfirmedAt: pub.provenance.lastConfirmedAt,
        verification: pub.provenance.verification,
        includeInAiContext: pub.provenance.includeInAiContext,
      },
    })),
  ];

  // Map projects
  const projects: MasterProject[] = legacy.projects.map(p => ({
    id: p.id,
    name: p.name,
    description: p.description,
    technologies: p.technologies,
    url: p.url,
    provenance: {
      sourceType: p.provenance.sourceType,
      sourceLabel: p.provenance.sourceLabel,
      addedAt: p.provenance.addedAt,
      updatedAt: p.provenance.updatedAt,
      lastConfirmedAt: p.provenance.lastConfirmedAt,
      verification: p.provenance.verification,
      includeInAiContext: p.provenance.includeInAiContext,
    },
  }));

  // Map languages (new structure with proficiency)
  const languages: MasterLanguage[] = legacy.languages.map((l, _idx) => ({
    id: createCareerId("lang"),
    name: l,
    proficiency: "native",
    provenance: createMasterProvenance({ sourceType: "manual", sourceLabel: "Migrated from v1" }, now),
  }));

  // Map targetRoles (direct copy)
  const targetRoles = [...legacy.targetRoles];

  // Map verifiedMetrics
  const verifiedMetrics: MasterMetric[] = legacy.verifiedMetrics.map(m => ({
    id: m.id,
    label: m.label,
    value: m.value,
    unit: m.unit,
    timeframe: m.timeframe,
    basisNote: m.basisNote,
    isEstimate: m.isEstimate,
    provenance: {
      sourceType: m.provenance.sourceType,
      sourceLabel: m.provenance.sourceLabel,
      addedAt: m.provenance.addedAt,
      updatedAt: m.provenance.updatedAt,
      lastConfirmedAt: m.provenance.lastConfirmedAt,
      verification: m.provenance.verification,
      includeInAiContext: m.provenance.includeInAiContext,
    },
  }));

  // Map resumeVersions to cvDrafts
  const cvDrafts: MasterCVDraft[] = legacy.resumeVersions.map(v => ({
    id: v.id,
    name: v.name,
    kind: v.kind,
    specialty: v.specialty,
    targetRole: v.targetRole,
    company: v.company,
    jobAnalysisId: v.jobAnalysisId,
    sourceVersionId: v.sourceVersionId,
    sourceVersionUpdatedAt: v.sourceVersionUpdatedAt,
    jobDescription: v.jobDescription,
    targetCountryOrMarket: v.targetCountryOrMarket,
    lastSyncedFromMasterAt: v.lastSyncedFromMasterAt,
    status: v.status,
    contentMarkdown: v.contentMarkdown,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    archivedAt: v.archivedAt,
    changeHistory: v.changeHistory.map(h => ({
      id: h.id,
      savedAt: h.savedAt,
      note: h.note,
      contentMarkdown: h.contentMarkdown,
    })),
  }));

  // Map jobAnalyses
  const jobAnalyses: MasterJobAnalysis[] = legacy.jobAnalyses.map(j => ({
    id: j.id,
    title: j.title,
    company: j.company,
    countryOrRegion: j.countryOrRegion,
    rawText: j.rawText,
    requiredSkills: j.requiredSkills,
    preferredSkills: j.preferredSkills,
    responsibilities: j.responsibilities,
    qualifications: j.qualifications,
    keywords: j.keywords,
    supportedByRecords: j.supportedByRecords,
    needsConfirmation: j.needsConfirmation,
    missingFromRecords: j.missingFromRecords,
    transferableAngles: j.transferableAngles,
    heuristicCoveragePercent: j.heuristicCoveragePercent,
    strategyNotes: j.strategyNotes,
    createdAt: j.createdAt,
  }));

  // Map materials
  const materials: MasterApplicationMaterial[] = legacy.materials.map(m => ({
    id: m.id,
    kind: m.kind,
    title: m.title,
    targetRole: m.targetRole,
    company: m.company,
    countryOrMarket: m.countryOrMarket,
    contentMarkdown: m.contentMarkdown,
    workflowId: m.workflowId,
    sourceCvVersionId: m.sourceCvVersionId,
    sourceCvName: m.sourceCvName,
    sourceCvKind: m.sourceCvKind,
    sourceCvUpdatedAt: m.sourceCvUpdatedAt,
    sourceCvSnapshot: m.sourceCvSnapshot,
    jobDescriptionSnapshot: m.jobDescriptionSnapshot,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  }));

  // Map sourceDocuments
  const sourceDocuments: MasterSourceDocument[] = legacy.sourceDocuments.map(d => ({
    id: d.id,
    fileName: d.fileName,
    format: d.format,
    importedAt: d.importedAt,
    charCount: d.charCount,
    excerpt: d.excerpt,
    storedFileId: d.storedFileId,
    byteSize: d.byteSize,
    sha256: d.sha256,
    binaryPreserved: d.binaryPreserved,
  }));

  // Build MasterProfile
  return {
    schemaVersion: CAREER_SCHEMA_VERSION,
    updatedAt: legacy.updatedAt,
    identity,
    summaries,
    experience,
    skills,
    education,
    certifications,
    projects,
    languages,
    targetRoles,
    verifiedMetrics,
    cvDrafts,
    jobAnalyses,
    materials,
    sourceDocuments,
    pendingSuggestions: legacy.pendingSuggestions.map((s) => ({ ...s })),
    contextSettings: legacy.contextSettings,
  };
}

export const MASTER_ARRAY_KEYS = [
  "summaries",
  "experience",
  "skills",
  "education",
  "certifications",
  "projects",
  "languages",
  "targetRoles",
  "verifiedMetrics",
  "cvDrafts",
  "jobAnalyses",
  "materials",
  "sourceDocuments",
] as const;

export const MASTER_ALLOWED_TOP_KEYS = new Set<string>([
  "schemaVersion",
  "updatedAt",
  "identity",
  "contextSettings",
  "professionalSummary",
  "dedupMigration",
  "pendingSuggestions",
  "legacySettingsMigration",
  "interviewConfigs",
  "interviewSessions",
  "liveInterviewSessions",
  ...MASTER_ARRAY_KEYS,
]);

/**
 * Validates a MasterProfile (v2) has all required fields and passes integrity checks
 * (plain objects only, no unknown keys, valid version/timestamp, typed arrays).
 */
export function validateMasterProfile(profile: unknown): profile is MasterProfile {
  if (!isPlainRecord(profile)) return false;

  const keys = Object.keys(profile).filter(
    (k) => k !== "__proto__" && k !== "constructor" && k !== "prototype",
  );
  if (keys.length === 0) return false;
  for (const key of keys) {
    if (!MASTER_ALLOWED_TOP_KEYS.has(key)) return false;
  }

  if (typeof profile.schemaVersion !== "number" || profile.schemaVersion !== CAREER_SCHEMA_VERSION) {
    return false;
  }
  if (
    typeof profile.updatedAt !== "number" ||
    !Number.isFinite(profile.updatedAt) ||
    profile.updatedAt < 0
  ) {
    return false;
  }
  if (!isPlainRecord(profile.identity)) return false;
  if (profile.identity.links !== undefined && !Array.isArray(profile.identity.links)) return false;
  if (profile.identity.targetRegions !== undefined && !Array.isArray(profile.identity.targetRegions)) {
    return false;
  }
  if (!isPlainRecord(profile.contextSettings)) return false;
  if (
    profile.contextSettings.allowedModes !== undefined &&
    !isPlainRecord(profile.contextSettings.allowedModes)
  ) {
    return false;
  }
  if (
    profile.professionalSummary !== undefined &&
    !isPlainRecord(profile.professionalSummary)
  ) {
    return false;
  }
  if (
    profile.dedupMigration !== undefined &&
    !isPlainRecord(profile.dedupMigration)
  ) {
    return false;
  }
  if (profile.pendingSuggestions !== undefined && !Array.isArray(profile.pendingSuggestions)) {
    return false;
  }
  if (
    profile.legacySettingsMigration !== undefined &&
    !isPlainRecord(profile.legacySettingsMigration)
  ) {
    return false;
  }
  if (profile.interviewConfigs !== undefined && !Array.isArray(profile.interviewConfigs)) {
    return false;
  }
  if (profile.interviewSessions !== undefined && !Array.isArray(profile.interviewSessions)) {
    return false;
  }
  if (
    profile.liveInterviewSessions !== undefined &&
    !Array.isArray(profile.liveInterviewSessions)
  ) {
    return false;
  }

  for (const arrayKey of MASTER_ARRAY_KEYS) {
    if (!Array.isArray(profile[arrayKey])) return false;
  }

  return true;
}

/**
 * Creates a backup of the current profile before migration.
 * Returns a JSON string that can be restored if migration fails.
 */
export function createProfileBackup(profile: CareerProfile | MasterProfile): string {
  return JSON.stringify(profile, null, 2);
}

/**
 * Restores a profile from a backup JSON string.
 * Validates the restored profile matches expected schema.
 */
export function restoreProfileFromBackup<T extends CareerProfile | MasterProfile>(
  backupJson: string,
  validator: (v: unknown) => v is T
): T {
  const parsed = JSON.parse(backupJson);
  if (!validator(parsed)) {
    throw new Error("Backup validation failed: profile structure mismatch");
  }
  return parsed;
}

export function createEmptyCareerProfile(): CareerProfile {
  return {
    schemaVersion: CAREER_SCHEMA_VERSION_LEGACY,
    updatedAt: Date.now(),
    identity: {
      fullName: "",
      headline: "",
      location: "",
      targetCountry: "",
      targetRegions: [],
      workPreferences: "",
      links: [],
    },
    summaries: [],
    experience: [],
    achievements: [],
    skills: [],
    education: [],
    certifications: [],
    projects: [],
    publicationsAndAwards: [],
    languages: [],
    targetRoles: [],
    verifiedMetrics: [],
    careerFacts: [],
    sourceDocuments: [],
    resumeVersions: [],
    jobAnalyses: [],
    materials: [],
    pendingSuggestions: [],
    contextSettings: createDefaultCareerContextSettings(),
  };
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function containsCorruptBinaryContent(value: unknown): boolean {
  if (typeof value !== "string" || !value) return false;
  if (value.includes("\u0000")) return true;
  // eslint-disable-next-line no-control-regex
  const ctrlCount = (value.match(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g) ?? []).length;
  if (ctrlCount >= 3 || (value.length >= 16 && ctrlCount / value.length > 0.05)) return true;
  if (/\b(?:LiberationSans|DejaVuSans|ArialMT|TimesNewRoman)\b[^\n]{0,30}Version\s+\d/i.test(value)) {
    return true;
  }
  return false;
}

function str(v: unknown, maxLen: number): string {
  if (typeof v !== "string") return "";
  return v
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLen);
}

function strList(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string" && !containsCorruptBinaryContent(item)) {
      const cleaned = str(item, maxLen);
      if (cleaned) {
        out.push(cleaned);
        if (out.length >= maxItems) break;
      }
    }
  }
  return out;
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function normalizeProvenance(raw: unknown, now: number): CareerProvenance {
  if (!isPlainRecord(raw)) return createProvenance({}, now);
  const sourceType: CareerSourceType =
    raw.sourceType === "cv-import" ||
    raw.sourceType === "conversation" ||
    raw.sourceType === "ai-draft" ||
    raw.sourceType === "manual"
      ? raw.sourceType
      : "manual";
  const verification: CareerVerificationState =
    raw.verification === "user-estimate" ||
    raw.verification === "ai-suggested" ||
    raw.verification === "user-confirmed"
      ? raw.verification
      : sourceType === "ai-draft" || sourceType === "conversation"
        ? "ai-suggested"
        : "user-confirmed";
  return {
    sourceType,
    sourceLabel: str(raw.sourceLabel, 140) || "Manual entry",
    addedAt: num(raw.addedAt, now),
    updatedAt: num(raw.updatedAt, now),
    lastConfirmedAt:
      typeof raw.lastConfirmedAt === "number" && Number.isFinite(raw.lastConfirmedAt)
        ? raw.lastConfirmedAt
        : verification === "ai-suggested"
          ? undefined
          : now,
    verification,
    includeInAiContext:
      verification === "ai-suggested"
        ? false
        : typeof raw.includeInAiContext === "boolean"
          ? raw.includeInAiContext
          : true,
  };
}

function normalizeSuggestionList(raw: unknown, now: number): CareerMemorySuggestion[] {
  return (Array.isArray(raw) ? raw : [])
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((s) => ({
      id: str(s.id, 64) || createCareerId("sug"),
      category: (s.category === "achievement" ||
      s.category === "skill" ||
      s.category === "experience"
        ? s.category
        : "fact") as CareerSuggestionCategory,
      title: str(s.title, 180) || "Suggested career item",
      content: str(s.content, 1_500),
      sourceType: (s.sourceType === "cv-import" ||
      s.sourceType === "conversation" ||
      s.sourceType === "manual"
        ? s.sourceType
        : "ai-draft") as CareerSourceType,
      sourceLabel: str(s.sourceLabel, 140) || "AI suggestion",
      createdAt: num(s.createdAt, now),
      duplicateOfId: str(s.duplicateOfId, 64) || undefined,
      duplicateSummary: str(s.duplicateSummary, 240) || undefined,
      conflictWithId: str(s.conflictWithId, 64) || undefined,
      conflictSummary: str(s.conflictSummary, 240) || undefined,
      needsEstimateFlag: typeof s.needsEstimateFlag === "boolean" ? s.needsEstimateFlag : undefined,
    }))
    .filter((s) => s.content.length > 0);
}

export const CAREER_ARRAY_KEYS = [
  "summaries",
  "experience",
  "achievements",
  "skills",
  "education",
  "certifications",
  "projects",
  "publicationsAndAwards",
  "languages",
  "targetRoles",
  "verifiedMetrics",
  "careerFacts",
  "sourceDocuments",
  "resumeVersions",
  "jobAnalyses",
  "materials",
  "pendingSuggestions",
] as const;

export const CAREER_ALLOWED_TOP_KEYS = new Set<string>([
  "schemaVersion",
  "updatedAt",
  "identity",
  "contextSettings",
  ...CAREER_ARRAY_KEYS,
]);

function utf8ByteLengthWithinLimit(text: string, remainingBudget: number): number {
  if (text.length > remainingBudget) {
    return remainingBudget + 1;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
    if (bytes > remainingBudget) {
      return bytes;
    }
  }
  return bytes;
}

/**
 * Verifies raw structured/JSON payload size, nesting depth, and container types
 * before deep cloning or normalization so malformed or oversized payloads fail fast.
 */
export function assertRawCareerPayloadWithinLimit(
  value: unknown,
  maxBytes = MAX_CAREER_JSON_BYTES,
  maxDepth = 24,
): void {
  const seen = new WeakSet<object>();
  let totalBytes = 0;

  const accountBytes = (delta: number): void => {
    totalBytes += delta;
    if (totalBytes > maxBytes) {
      throw new Error("Career profile payload exceeds the 8 MB limit.");
    }
  };

  const walk = (node: unknown, depth: number): void => {
    if (depth > maxDepth) {
      throw new Error("Career profile payload exceeds maximum nesting depth.");
    }
    if (node === null || node === undefined) {
      accountBytes(4);
      return;
    }
    const kind = typeof node;
    if (kind === "string") {
      const s = node as string;
      const len = utf8ByteLengthWithinLimit(s, maxBytes - totalBytes - 2);
      accountBytes(len + 2);
      return;
    }
    if (kind === "number" || kind === "boolean") {
      accountBytes(8);
      return;
    }
    if (kind !== "object") {
      throw new Error("Invalid career profile value type.");
    }

    const obj = node as object;
    if (seen.has(obj)) {
      throw new Error("Invalid cyclic career profile payload.");
    }
    seen.add(obj);

    try {
      if (Array.isArray(obj)) {
        accountBytes(2);
        for (let i = 0; i < obj.length; i += 1) {
          if (i > 0) accountBytes(1);
          walk(obj[i], depth + 1);
        }
        return;
      }

      if (!isPlainRecord(obj)) {
        throw new Error("Invalid career profile container type.");
      }

      accountBytes(2);
      const keys = Object.keys(obj);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const keyBytes = utf8ByteLengthWithinLimit(k, maxBytes - totalBytes - 4);
        accountBytes(keyBytes + 4);
        walk(obj[k], depth + 1);
      }
    } finally {
      seen.delete(obj);
    }
  };

  walk(value, 0);
}

/**
 * Strictly validates that an input object matches CareerProfile structure rather than
 * silently coercing malformed, empty, or wrong-typed payloads into an empty profile.
 */
export function validateCareerRecordShape(
  input: unknown,
  opts: { requireFullSchema?: boolean } = {},
): Record<string, unknown> {
  if (!isPlainRecord(input)) {
    throw new Error("Invalid career profile payload.");
  }

  const keys = Object.keys(input).filter(
    (k) => k !== "__proto__" && k !== "constructor" && k !== "prototype",
  );
  if (keys.length === 0) {
    throw new Error("Invalid career profile payload.");
  }

  for (const key of keys) {
    if (!CAREER_ALLOWED_TOP_KEYS.has(key)) {
      throw new Error(`Unexpected career profile field: ${key}.`);
    }
  }

  if (input.schemaVersion !== undefined) {
    const maxAllowedVersion = opts.requireFullSchema
      ? CAREER_SCHEMA_VERSION_LEGACY
      : CAREER_SCHEMA_VERSION;
    if (
      typeof input.schemaVersion !== "number" ||
      !Number.isInteger(input.schemaVersion) ||
      input.schemaVersion < 1 ||
      input.schemaVersion > maxAllowedVersion
    ) {
      throw new Error("Invalid career profile schema version.");
    }
  } else if (opts.requireFullSchema) {
    throw new Error("Missing career profile schema version.");
  }

  if (input.updatedAt !== undefined) {
    if (typeof input.updatedAt !== "number" || !Number.isFinite(input.updatedAt) || input.updatedAt < 0) {
      throw new Error("Invalid career profile timestamp.");
    }
  }

  if (input.identity !== undefined) {
    if (!isPlainRecord(input.identity)) {
      throw new Error("Invalid career profile identity section.");
    }
    if (input.identity.links !== undefined && !Array.isArray(input.identity.links)) {
      throw new Error("Invalid career profile identity links.");
    }
    if (input.identity.targetRegions !== undefined && !Array.isArray(input.identity.targetRegions)) {
      throw new Error("Invalid career profile target regions.");
    }
  } else if (opts.requireFullSchema) {
    throw new Error("Missing career profile identity section.");
  }

  if (input.contextSettings !== undefined) {
    if (!isPlainRecord(input.contextSettings)) {
      throw new Error("Invalid career profile contextSettings section.");
    }
    if (
      input.contextSettings.allowedModes !== undefined &&
      !isPlainRecord(input.contextSettings.allowedModes)
    ) {
      throw new Error("Invalid career profile allowedModes section.");
    }
  } else if (opts.requireFullSchema) {
    throw new Error("Missing career profile contextSettings section.");
  }

  for (const arrayKey of CAREER_ARRAY_KEYS) {
    const val = input[arrayKey];
    if (val === undefined) {
      if (opts.requireFullSchema) {
        throw new Error(`Missing career profile collection: ${arrayKey}.`);
      }
      continue;
    }
    if (!Array.isArray(val)) {
      throw new Error(`Invalid career profile collection: ${arrayKey}.`);
    }
  }

  return input;
}

/**
 * Recursively verifies that a `CareerProfile` object contains no API keys, tokens,
 * or private-key blocks so secrets can never persist in career storage.
 */
export function assertCareerProfileNoSecrets(value: unknown, depth = 0): void {
  if (depth > 14 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (looksLikeSecretValue(value)) {
      throw new Error("Career records cannot contain API keys or credentials.");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertCareerProfileNoSecrets(item, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const key of Object.keys(value)) {
      assertCareerProfileNoSecrets((value as Record<string, unknown>)[key], depth + 1);
    }
  }
}

/** Normalizes arbitrary untrusted input into a valid, bounded `CareerProfile`. */
export function normalizeCareerProfile(input: unknown): CareerProfile {
  const empty = createEmptyCareerProfile();
  if (!isPlainRecord(input)) return empty;
  const now = num(input.updatedAt, Date.now());

  const idRaw = isPlainRecord(input.identity) ? input.identity : {};
  const linksRaw = Array.isArray(idRaw.links) ? idRaw.links : [];
  const links: CareerLink[] = linksRaw
    .filter(isPlainRecord)
    .slice(0, 12)
    .map((l) => ({
      id: str(l.id, 64) || createCareerId("lnk"),
      label: str(l.label, 80) || "Link",
      url: str(l.url, 320),
    }))
    .filter((l) => l.url.length > 0);

  const identity: CareerIdentity = {
    fullName: str(idRaw.fullName, 140),
    headline: str(idRaw.headline, 240),
    location: str(idRaw.location, 160),
    targetCountry: str(idRaw.targetCountry, 120),
    targetRegions: strList(idRaw.targetRegions, 16, 80),
    workPreferences: str(idRaw.workPreferences, 400),
    links,
  };

  const summaries: CareerTextItem[] = (Array.isArray(input.summaries) ? input.summaries : [])
    .filter(isPlainRecord)
    .slice(0, 20)
    .map((s) => ({
      id: str(s.id, 64) || createCareerId("sum"),
      label: str(s.label, 100) || "Summary",
      text: str(s.text, 4_000),
      provenance: normalizeProvenance(s.provenance, now),
    }))
    .filter((s) => s.text.length > 0);

  const experience: CareerExperienceItem[] = (Array.isArray(input.experience) ? input.experience : [])
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((e) => ({
      id: str(e.id, 64) || createCareerId("exp"),
      role: str(e.role, 180),
      company: str(e.company, 180),
      location: str(e.location, 120),
      startDate: str(e.startDate, 60),
      endDate: str(e.endDate, 60),
      current: Boolean(e.current),
      summary: str(e.summary, 1_500),
      responsibilities: strList(e.responsibilities, 20, 400),
      bullets: (Array.isArray(e.bullets) ? e.bullets : [])
        .filter(isPlainRecord)
        .slice(0, 25)
        .map((b) => ({
          id: str(b.id, 64) || createCareerId("bul"),
          text: str(b.text, 600),
          provenance: normalizeProvenance(b.provenance, now),
        }))
        .filter((b) => b.text.length > 0),
      skillsUsed: strList(e.skillsUsed, 30, 80),
      provenance: normalizeProvenance(e.provenance, now),
    }))
    .filter((e) => e.role || e.company || e.bullets.length > 0);

  const achievements: CareerAchievementItem[] = (
    Array.isArray(input.achievements) ? input.achievements : []
  )
    .filter(isPlainRecord)
    .slice(0, 60)
    .map((a) => ({
      id: str(a.id, 64) || createCareerId("ach"),
      title: str(a.title, 200),
      impact: str(a.impact, 800),
      metric: str(a.metric, 120),
      isEstimate: Boolean(a.isEstimate),
      experienceId: str(a.experienceId, 64) || undefined,
      provenance: normalizeProvenance(a.provenance, now),
    }))
    .filter((a) => a.title || a.impact);

  const skills: CareerSkillItem[] = (Array.isArray(input.skills) ? input.skills : [])
    .filter(isPlainRecord)
    .slice(0, 150)
    .map((s) => {
      const proficiency: CareerSkillProficiency =
        s.proficiency === "core" || s.proficiency === "familiar" ? s.proficiency : "proficient";
      return {
        id: str(s.id, 64) || createCareerId("skl"),
        name: str(s.name, 100),
        category: str(s.category, 80) || "General",
        proficiency,
        evidence: str(s.evidence, 400),
        provenance: normalizeProvenance(s.provenance, now),
      };
    })
    .filter((s) => s.name.length > 0);

  const education: CareerEducationItem[] = (Array.isArray(input.education) ? input.education : [])
    .filter(isPlainRecord)
    .slice(0, 20)
    .map((e) => ({
      id: str(e.id, 64) || createCareerId("edu"),
      institution: str(e.institution, 200),
      degree: str(e.degree, 200),
      dateRange: str(e.dateRange, 80),
      details: str(e.details, 600),
      provenance: normalizeProvenance(e.provenance, now),
    }))
    .filter((e) => e.institution || e.degree);

  const certifications: CareerCertificationItem[] = (
    Array.isArray(input.certifications) ? input.certifications : []
  )
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((c) => ({
      id: str(c.id, 64) || createCareerId("crt"),
      name: str(c.name, 220),
      issuer: str(c.issuer, 160),
      date: str(c.date, 60),
      provenance: normalizeProvenance(c.provenance, now),
    }))
    .filter((c) => c.name.length > 0);

  const projects: CareerProjectItem[] = (Array.isArray(input.projects) ? input.projects : [])
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((p) => ({
      id: str(p.id, 64) || createCareerId("prj"),
      name: str(p.name, 180),
      description: str(p.description, 1_000),
      technologies: strList(p.technologies, 24, 60),
      url: str(p.url, 320),
      provenance: normalizeProvenance(p.provenance, now),
    }))
    .filter((p) => p.name.length > 0);

  const publicationsAndAwards: CareerPublicationItem[] = (
    Array.isArray(input.publicationsAndAwards) ? input.publicationsAndAwards : []
  )
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((p) => ({
      id: str(p.id, 64) || createCareerId("pub"),
      title: str(p.title, 280),
      venueOrIssuer: str(p.venueOrIssuer, 180),
      date: str(p.date, 60),
      url: str(p.url, 320),
      provenance: normalizeProvenance(p.provenance, now),
    }))
    .filter((p) => p.title.length > 0);

  const verifiedMetrics: CareerMetricItem[] = (
    Array.isArray(input.verifiedMetrics) ? input.verifiedMetrics : []
  )
    .filter(isPlainRecord)
    .slice(0, 60)
    .map((m) => ({
      id: str(m.id, 64) || createCareerId("met"),
      label: str(m.label, 180),
      value: str(m.value, 120),
      unit: str(m.unit, 60),
      timeframe: str(m.timeframe, 80),
      basisNote: str(m.basisNote, 300),
      isEstimate: Boolean(m.isEstimate),
      provenance: normalizeProvenance(m.provenance, now),
    }))
    .filter((m) => m.label && m.value);

  const careerFacts: CareerTextItem[] = (Array.isArray(input.careerFacts) ? input.careerFacts : [])
    .filter(isPlainRecord)
    .slice(0, 100)
    .map((f) => ({
      id: str(f.id, 64) || createCareerId("fct"),
      label: str(f.label, 120) || "Career fact",
      text: str(f.text, 1_500),
      provenance: normalizeProvenance(f.provenance, now),
    }))
    .filter((f) => f.text.length > 0);

  const sourceDocuments: CareerSourceDocument[] = (
    Array.isArray(input.sourceDocuments) ? input.sourceDocuments : []
  )
    .filter(isPlainRecord)
    .slice(0, 15)
    .map((d) => ({
      id: str(d.id, 64) || createCareerId("doc"),
      fileName: str(d.fileName, 200) || "resume",
      format: (d.format === "pdf" || d.format === "docx" ? d.format : "txt") as CvDocumentFormat,
      importedAt: num(d.importedAt, now),
      charCount: num(d.charCount, 0),
      excerpt: str(d.excerpt, 24_000),
      ...(str(d.storedFileId, 160) ? { storedFileId: str(d.storedFileId, 160) } : {}),
      ...(typeof d.byteSize === "number" && Number.isFinite(d.byteSize) && d.byteSize >= 0
        ? { byteSize: Math.trunc(d.byteSize) }
        : {}),
      ...(str(d.sha256, 128) ? { sha256: str(d.sha256, 128) } : {}),
      ...(typeof d.binaryPreserved === "boolean" ? { binaryPreserved: d.binaryPreserved } : {}),
      ...(d.extractionStatus === "ok" || d.extractionStatus === "needs-review" || d.extractionStatus === "poor"
        ? { extractionStatus: d.extractionStatus }
        : {}),
      ...(Array.isArray(d.qualityIssues)
        ? { qualityIssues: strList(d.qualityIssues, 12, 240) }
        : {}),
    }));

  const resumeVersions: ResumeVersion[] = (
    Array.isArray(input.resumeVersions) ? input.resumeVersions : []
  )
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((v) => ({
      id: str(v.id, 64) || createCareerId("res"),
      name: str(v.name, 140) || "Untitled Resume",
      kind: (v.kind === "master" || v.kind === "specialized"
        ? v.kind
        : "tailored") as ResumeVersionKind,
      specialty:
        v.specialty === "tech" ||
        v.specialty === "executive" ||
        v.specialty === "academic" ||
        v.specialty === "creative" ||
        v.specialty === "career-changer"
          ? v.specialty
          : undefined,
      targetRole: str(v.targetRole, 180),
      company: str(v.company, 160),
      jobAnalysisId: str(v.jobAnalysisId, 64) || undefined,
      sourceVersionId: str(v.sourceVersionId, 64) || undefined,
      sourceVersionUpdatedAt:
        typeof v.sourceVersionUpdatedAt === "number" && Number.isFinite(v.sourceVersionUpdatedAt)
          ? v.sourceVersionUpdatedAt
          : undefined,
      ...(str(v.sourceDocumentId, 64) ? { sourceDocumentId: str(v.sourceDocumentId, 64) } : {}),
      ...(str(v.sourceDocumentName, 200)
        ? { sourceDocumentName: str(v.sourceDocumentName, 200) }
        : {}),
      ...(v.reviewStatus === "unreviewed" || v.reviewStatus === "reviewed"
        ? { reviewStatus: v.reviewStatus }
        : {}),
      jobDescription: str(v.jobDescription, 30_000) || undefined,
      targetCountryOrMarket: str(v.targetCountryOrMarket, 120) || undefined,
      lastSyncedFromMasterAt:
        typeof v.lastSyncedFromMasterAt === "number" && Number.isFinite(v.lastSyncedFromMasterAt)
          ? v.lastSyncedFromMasterAt
          : undefined,
      status: (v.status === "ready" ||
      v.status === "applied" ||
      v.status === "interviewing" ||
      v.status === "archived"
        ? v.status
        : "draft") as ResumeVersionStatus,
      contentMarkdown: str(v.contentMarkdown, 60_000),
      createdAt: num(v.createdAt, now),
      updatedAt: num(v.updatedAt, now),
      archivedAt: typeof v.archivedAt === "number" ? v.archivedAt : undefined,
      changeHistory: (Array.isArray(v.changeHistory) ? v.changeHistory : [])
        .filter(isPlainRecord)
        .slice(-15)
        .map((h) => ({
          id: str(h.id, 64) || createCareerId("snap"),
          savedAt: num(h.savedAt, now),
          note: str(h.note, 200),
          contentMarkdown: str(h.contentMarkdown, 60_000),
        })),
    }));

  const jobAnalyses: JobAnalysisRecord[] = (Array.isArray(input.jobAnalyses) ? input.jobAnalyses : [])
    .filter(isPlainRecord)
    .slice(0, 30)
    .map((j) => ({
      id: str(j.id, 64) || createCareerId("job"),
      title: str(j.title, 180) || "Target Role",
      company: str(j.company, 160),
      countryOrRegion: str(j.countryOrRegion, 120),
      rawText: str(j.rawText, 30_000),
      requiredSkills: strList(j.requiredSkills, 40, 140),
      preferredSkills: strList(j.preferredSkills, 40, 140),
      responsibilities: strList(j.responsibilities, 30, 300),
      qualifications: strList(j.qualifications, 25, 300),
      keywords: strList(j.keywords, 50, 80),
      supportedByRecords: strList(j.supportedByRecords, 40, 160),
      needsConfirmation: strList(j.needsConfirmation, 40, 160),
      missingFromRecords: strList(j.missingFromRecords, 40, 160),
      transferableAngles: strList(j.transferableAngles, 20, 300),
      heuristicCoveragePercent: Math.max(
        0,
        Math.min(100, Math.round(num(j.heuristicCoveragePercent, 0))),
      ),
      strategyNotes: str(j.strategyNotes, 4_000),
      createdAt: num(j.createdAt, now),
    }));

  const materials: ApplicationMaterialRecord[] = (
    Array.isArray(input.materials) ? input.materials : []
  )
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((m) => ({
      id: str(m.id, 64) || createCareerId("mat"),
      kind: (m.kind === "cover-letter" ||
      m.kind === "linkedin" ||
      m.kind === "case-study" ||
      m.kind === "reference-list" ||
      m.kind === "interview-prep" ||
      m.kind === "salary-negotiation" ||
      m.kind === "offer-comparison"
        ? m.kind
        : "cover-letter") as ApplicationMaterialKind,
      title: str(m.title, 180) || "Draft",
      targetRole: str(m.targetRole, 180),
      company: str(m.company, 160),
      countryOrMarket: str(m.countryOrMarket, 120),
      contentMarkdown: str(m.contentMarkdown, 40_000),
      workflowId: str(m.workflowId, 80),
      ...(str(m.sourceCvVersionId, 80) ? { sourceCvVersionId: str(m.sourceCvVersionId, 80) } : {}),
      ...(str(m.sourceCvName, 140) ? { sourceCvName: str(m.sourceCvName, 140) } : {}),
      ...(m.sourceCvKind === "master" || m.sourceCvKind === "tailored" || m.sourceCvKind === "specialized"
        ? { sourceCvKind: m.sourceCvKind }
        : {}),
      ...(typeof m.sourceCvUpdatedAt === "number" && Number.isFinite(m.sourceCvUpdatedAt)
        ? { sourceCvUpdatedAt: m.sourceCvUpdatedAt }
        : {}),
      ...(str(m.sourceCvSnapshot, 60_000)
        ? { sourceCvSnapshot: str(m.sourceCvSnapshot, 60_000) }
        : {}),
      ...(str(m.jobDescriptionSnapshot, 30_000)
        ? { jobDescriptionSnapshot: str(m.jobDescriptionSnapshot, 30_000) }
        : {}),
      createdAt: num(m.createdAt, now),
      updatedAt: num(m.updatedAt, now),
    }));

  const pendingSuggestions: CareerMemorySuggestion[] = normalizeSuggestionList(
    input.pendingSuggestions,
    now,
  );

  const csRaw = isPlainRecord(input.contextSettings) ? input.contextSettings : {};
  const defaults = createDefaultCareerContextSettings();
  const modesRaw = isPlainRecord(csRaw.allowedModes) ? csRaw.allowedModes : {};
  const contextSettings: CareerContextSettings = {
    enabled: typeof csRaw.enabled === "boolean" ? csRaw.enabled : defaults.enabled,
    allowedModes: {
      interview:
        typeof modesRaw.interview === "boolean" ? modesRaw.interview : defaults.allowedModes.interview,
      coding: typeof modesRaw.coding === "boolean" ? modesRaw.coding : defaults.allowedModes.coding,
      meeting:
        typeof modesRaw.meeting === "boolean" ? modesRaw.meeting : defaults.allowedModes.meeting,
      sales: typeof modesRaw.sales === "boolean" ? modesRaw.sales : defaults.allowedModes.sales,
      custom: typeof modesRaw.custom === "boolean" ? modesRaw.custom : defaults.allowedModes.custom,
      lecture:
        typeof modesRaw.lecture === "boolean" ? modesRaw.lecture : defaults.allowedModes.lecture,
    },
    maxContextTokens: Math.max(
      150,
      Math.min(2400, Math.round(num(csRaw.maxContextTokens, defaults.maxContextTokens))),
    ),
    allowExternalAiProcessing:
      typeof csRaw.allowExternalAiProcessing === "boolean"
        ? csRaw.allowExternalAiProcessing
        : defaults.allowExternalAiProcessing,
    ...(typeof csRaw.externalAiConsentExplicit === "boolean"
      ? { externalAiConsentExplicit: csRaw.externalAiConsentExplicit }
      : {}),
  };

  return {
    schemaVersion: CAREER_SCHEMA_VERSION_LEGACY,
    updatedAt: now,
    identity,
    summaries,
    experience,
    achievements,
    skills,
    education,
    certifications,
    projects,
    publicationsAndAwards,
    languages: strList(input.languages, 20, 60),
    targetRoles: strList(input.targetRoles, 20, 120),
    verifiedMetrics,
    careerFacts,
    sourceDocuments,
    resumeVersions,
    jobAnalyses,
    materials,
    pendingSuggestions,
    contextSettings,
  };
}

export function migrateCareerProfile(raw: unknown): CareerProfile | MasterProfile {
  if (!isPlainRecord(raw)) {
    return createEmptyCareerProfile();
  }

  const schemaVersion = typeof raw.schemaVersion === "number" ? raw.schemaVersion : 1;

  if (schemaVersion >= CAREER_SCHEMA_VERSION) {
    // Already v2 or newer - normalize as MasterProfile
    return normalizeMasterProfile(raw);
  }

  // Legacy v1 - normalize as CareerProfile then migrate to MasterProfile
  const legacy = normalizeCareerProfile(raw);
  return migrateCareerProfileToMaster(legacy);
}

/** Normalizes arbitrary untrusted input into a valid, bounded `MasterProfile` (v2). */
export function normalizeMasterProfile(input: unknown): MasterProfile {
  const empty = createDefaultMasterProfile();
  if (!isPlainRecord(input)) return empty;
  const now = num(input.updatedAt, Date.now());

  const idRaw = isPlainRecord(input.identity) ? input.identity : {};
  const linksRaw = Array.isArray(idRaw.links) ? idRaw.links : [];
  const links: MasterLink[] = linksRaw
    .filter(isPlainRecord)
    .slice(0, 12)
    .map((l) => ({
      id: str(l.id, 64) || createCareerId("lnk"),
      label: str(l.label, 80) || "Link",
      url: str(l.url, 320),
    }))
    .filter((l) => l.url.length > 0);

  const preferredName = str(idRaw.preferredName, 100);
  const email = str(idRaw.email, 160);
  const fieldProvenance = normalizeIdentityFieldProvenance(idRaw.fieldProvenance, now);
  const conflicts = normalizeIdentityConflicts(idRaw.conflicts, now);

  const identity: MasterIdentity = {
    fullName: str(idRaw.fullName, 140),
    ...(preferredName ? { preferredName } : {}),
    headline: str(idRaw.headline, 240),
    ...(email ? { email } : {}),
    location: str(idRaw.location, 160),
    targetCountry: str(idRaw.targetCountry, 120),
    targetRegions: strList(idRaw.targetRegions, 16, 80),
    workPreferences: str(idRaw.workPreferences, 400),
    links,
    ...(fieldProvenance ? { fieldProvenance } : {}),
    ...(conflicts && conflicts.length > 0 ? { conflicts } : {}),
  };

  const summaries: MasterSummary[] = (Array.isArray(input.summaries) ? input.summaries : [])
    .filter(isPlainRecord)
    .filter((s) => !containsCorruptBinaryContent(s.text))
    .slice(0, 20)
    .map((s) => ({
      id: str(s.id, 64) || createCareerId("sum"),
      label: str(s.label, 100) || "Summary",
      text: str(s.text, 4_000),
      provenance: normalizeMasterProvenance(s.provenance, now),
    }))
    .filter((s) => s.text.length > 0);

  const experience: MasterExperience[] = (Array.isArray(input.experience) ? input.experience : [])
    .filter(isPlainRecord)
    .filter((e) => !containsCorruptBinaryContent(e.role) && !containsCorruptBinaryContent(e.company))
    .slice(0, 40)
    .map((e) => ({
      id: str(e.id, 64) || createCareerId("exp"),
      role: str(e.role, 180),
      company: str(e.company, 180),
      location: str(e.location, 120),
      startDate: str(e.startDate, 60),
      endDate: str(e.endDate, 60),
      current: Boolean(e.current),
      summary: str(e.summary, 1_500),
      responsibilities: strList(e.responsibilities, 20, 400),
      bullets: (Array.isArray(e.bullets) ? e.bullets : [])
        .filter(isPlainRecord)
        .filter((b) => !containsCorruptBinaryContent(b.text))
        .slice(0, 25)
        .map((b) => ({
          id: str(b.id, 64) || createCareerId("bul"),
          text: str(b.text, 600),
          provenance: normalizeMasterProvenance(b.provenance, now),
        }))
        .filter((b) => b.text.length > 0),
      skillsUsed: strList(e.skillsUsed, 30, 80),
      provenance: normalizeMasterProvenance(e.provenance, now),
    }))
    .filter((e) => e.role || e.company || e.bullets.length > 0);

  const skills: MasterSkill[] = (Array.isArray(input.skills) ? input.skills : [])
    .filter(isPlainRecord)
    .filter((s) => !containsCorruptBinaryContent(s.name))
    .slice(0, 150)
    .map((s) => {
      const proficiency: MasterSkillProficiency =
        s.proficiency === "core" || s.proficiency === "familiar" ? s.proficiency : "proficient";
      return {
        id: str(s.id, 64) || createCareerId("skl"),
        name: str(s.name, 100),
        category: str(s.category, 80) || "General",
        proficiency,
        evidence: str(s.evidence, 400),
        provenance: normalizeMasterProvenance(s.provenance, now),
      };
    })
    .filter((s) => s.name.length > 0);

  const education: MasterEducation[] = (Array.isArray(input.education) ? input.education : [])
    .filter(isPlainRecord)
    .filter(
      (e) =>
        !containsCorruptBinaryContent(e.institution) &&
        !containsCorruptBinaryContent(e.degree) &&
        !containsCorruptBinaryContent(e.details),
    )
    .slice(0, 20)
    .map((e) => ({
      id: str(e.id, 64) || createCareerId("edu"),
      institution: str(e.institution, 200),
      degree: str(e.degree, 200),
      dateRange: str(e.dateRange, 80),
      details: str(e.details, 600),
      provenance: normalizeMasterProvenance(e.provenance, now),
    }))
    .filter((e) => e.institution || e.degree);

  const certifications: MasterCertification[] = (
    Array.isArray(input.certifications) ? input.certifications : []
  )
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((c) => ({
      id: str(c.id, 64) || createCareerId("crt"),
      name: str(c.name, 220),
      issuer: str(c.issuer, 160),
      date: str(c.date, 60),
      provenance: normalizeMasterProvenance(c.provenance, now),
    }))
    .filter((c) => c.name.length > 0);

  const projects: MasterProject[] = (Array.isArray(input.projects) ? input.projects : [])
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((p) => ({
      id: str(p.id, 64) || createCareerId("prj"),
      name: str(p.name, 180),
      description: str(p.description, 1_000),
      technologies: strList(p.technologies, 24, 60),
      url: str(p.url, 320),
      provenance: normalizeMasterProvenance(p.provenance, now),
    }))
    .filter((p) => p.name.length > 0);

  const languages: MasterLanguage[] = (Array.isArray(input.languages) ? input.languages : [])
    .filter(isPlainRecord)
    .slice(0, 20)
    .map((l) => ({
      id: str(l.id, 64) || createCareerId("lang"),
      name: str(l.name, 60),
      proficiency: str(l.proficiency, 40) || "native",
      provenance: normalizeMasterProvenance(l.provenance, now),
    }))
    .filter((l) => l.name.length > 0);

  const verifiedMetrics: MasterMetric[] = (
    Array.isArray(input.verifiedMetrics) ? input.verifiedMetrics : []
  )
    .filter(isPlainRecord)
    .slice(0, 60)
    .map((m) => ({
      id: str(m.id, 64) || createCareerId("met"),
      label: str(m.label, 180),
      value: str(m.value, 120),
      unit: str(m.unit, 60),
      timeframe: str(m.timeframe, 80),
      basisNote: str(m.basisNote, 300),
      isEstimate: Boolean(m.isEstimate),
      provenance: normalizeMasterProvenance(m.provenance, now),
    }))
    .filter((m) => m.label && m.value);

  const cvDrafts: MasterCVDraft[] = (Array.isArray(input.cvDrafts) ? input.cvDrafts : [])
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((v) => ({
      id: str(v.id, 64) || createCareerId("cv"),
      name: str(v.name, 140) || "Untitled CV",
      kind: (v.kind === "master" || v.kind === "specialized"
        ? v.kind
        : "tailored") as "master" | "tailored" | "specialized",
      specialty:
        v.specialty === "tech" ||
        v.specialty === "executive" ||
        v.specialty === "academic" ||
        v.specialty === "creative" ||
        v.specialty === "career-changer"
          ? v.specialty
          : undefined,
      targetRole: str(v.targetRole, 180),
      company: str(v.company, 160),
      jobAnalysisId: str(v.jobAnalysisId, 64) || undefined,
      ...(str(v.sourceVersionId, 64) ? { sourceVersionId: str(v.sourceVersionId, 64) } : {}),
      ...(typeof v.sourceVersionUpdatedAt === "number" && Number.isFinite(v.sourceVersionUpdatedAt)
        ? { sourceVersionUpdatedAt: v.sourceVersionUpdatedAt }
        : {}),
      ...(str(v.sourceDocumentId, 64) ? { sourceDocumentId: str(v.sourceDocumentId, 64) } : {}),
      ...(str(v.sourceDocumentName, 200)
        ? { sourceDocumentName: str(v.sourceDocumentName, 200) }
        : {}),
      ...(v.reviewStatus === "unreviewed" || v.reviewStatus === "reviewed"
        ? { reviewStatus: v.reviewStatus }
        : {}),
      ...(str(v.jobDescription, 30_000) ? { jobDescription: str(v.jobDescription, 30_000) } : {}),
      ...(str(v.targetCountryOrMarket, 120)
        ? { targetCountryOrMarket: str(v.targetCountryOrMarket, 120) }
        : {}),
      ...(typeof v.lastSyncedFromMasterAt === "number" && Number.isFinite(v.lastSyncedFromMasterAt)
        ? { lastSyncedFromMasterAt: v.lastSyncedFromMasterAt }
        : {}),
      status: (v.status === "ready" ||
      v.status === "applied" ||
      v.status === "interviewing" ||
      v.status === "archived"
        ? v.status
        : "draft") as "draft" | "ready" | "applied" | "interviewing" | "archived",
      contentMarkdown: str(v.contentMarkdown, 60_000),
      createdAt: num(v.createdAt, now),
      updatedAt: num(v.updatedAt, now),
      archivedAt: typeof v.archivedAt === "number" ? v.archivedAt : undefined,
      changeHistory: (Array.isArray(v.changeHistory) ? v.changeHistory : [])
        .filter(isPlainRecord)
        .slice(-15)
        .map((h) => ({
          id: str(h.id, 64) || createCareerId("snap"),
          savedAt: num(h.savedAt, now),
          note: str(h.note, 200),
          contentMarkdown: str(h.contentMarkdown, 60_000),
        })),
    }));

  const jobAnalyses: MasterJobAnalysis[] = (Array.isArray(input.jobAnalyses) ? input.jobAnalyses : [])
    .filter(isPlainRecord)
    .slice(0, 30)
    .map((j) => ({
      id: str(j.id, 64) || createCareerId("job"),
      title: str(j.title, 180) || "Target Role",
      company: str(j.company, 160),
      countryOrRegion: str(j.countryOrRegion, 120),
      rawText: str(j.rawText, 30_000),
      requiredSkills: strList(j.requiredSkills, 40, 140),
      preferredSkills: strList(j.preferredSkills, 40, 140),
      responsibilities: strList(j.responsibilities, 30, 300),
      qualifications: strList(j.qualifications, 25, 300),
      keywords: strList(j.keywords, 50, 80),
      supportedByRecords: strList(j.supportedByRecords, 40, 160),
      needsConfirmation: strList(j.needsConfirmation, 40, 160),
      missingFromRecords: strList(j.missingFromRecords, 40, 160),
      transferableAngles: strList(j.transferableAngles, 20, 300),
      heuristicCoveragePercent: Math.max(
        0,
        Math.min(100, Math.round(num(j.heuristicCoveragePercent, 0))),
      ),
      strategyNotes: str(j.strategyNotes, 4_000),
      createdAt: num(j.createdAt, now),
    }));

  const materials: MasterApplicationMaterial[] = (
    Array.isArray(input.materials) ? input.materials : []
  )
    .filter(isPlainRecord)
    .slice(0, 40)
    .map((m) => ({
      id: str(m.id, 64) || createCareerId("mat"),
      kind: (m.kind === "cover-letter" ||
      m.kind === "linkedin" ||
      m.kind === "case-study" ||
      m.kind === "reference-list" ||
      m.kind === "interview-prep" ||
      m.kind === "salary-negotiation" ||
      m.kind === "offer-comparison"
        ? m.kind
        : "cover-letter") as MasterApplicationMaterial["kind"],
      title: str(m.title, 180) || "Draft",
      targetRole: str(m.targetRole, 180),
      company: str(m.company, 160),
      countryOrMarket: str(m.countryOrMarket, 120),
      contentMarkdown: str(m.contentMarkdown, 40_000),
      workflowId: str(m.workflowId, 80),
      ...(str(m.sourceCvVersionId, 80) ? { sourceCvVersionId: str(m.sourceCvVersionId, 80) } : {}),
      ...(str(m.sourceCvName, 140) ? { sourceCvName: str(m.sourceCvName, 140) } : {}),
      ...(m.sourceCvKind === "master" || m.sourceCvKind === "tailored" || m.sourceCvKind === "specialized"
        ? { sourceCvKind: m.sourceCvKind }
        : {}),
      ...(typeof m.sourceCvUpdatedAt === "number" && Number.isFinite(m.sourceCvUpdatedAt)
        ? { sourceCvUpdatedAt: m.sourceCvUpdatedAt }
        : {}),
      ...(str(m.sourceCvSnapshot, 60_000)
        ? { sourceCvSnapshot: str(m.sourceCvSnapshot, 60_000) }
        : {}),
      ...(str(m.jobDescriptionSnapshot, 30_000)
        ? { jobDescriptionSnapshot: str(m.jobDescriptionSnapshot, 30_000) }
        : {}),
      createdAt: num(m.createdAt, now),
      updatedAt: num(m.updatedAt, now),
    }));

  const sourceDocuments: MasterSourceDocument[] = (
    Array.isArray(input.sourceDocuments) ? input.sourceDocuments : []
  )
    .filter(isPlainRecord)
    .slice(0, 15)
    .map((d) => ({
      id: str(d.id, 64) || createCareerId("doc"),
      fileName: str(d.fileName, 200) || "resume",
      format: (d.format === "pdf" || d.format === "docx" ? d.format : "txt") as CvDocumentFormat,
      importedAt: num(d.importedAt, now),
      charCount: num(d.charCount, 0),
      excerpt: str(d.excerpt, 24_000),
      ...(str(d.storedFileId, 160) ? { storedFileId: str(d.storedFileId, 160) } : {}),
      ...(typeof d.byteSize === "number" && Number.isFinite(d.byteSize) && d.byteSize >= 0
        ? { byteSize: Math.trunc(d.byteSize) }
        : {}),
      ...(str(d.sha256, 128) ? { sha256: str(d.sha256, 128) } : {}),
      ...(typeof d.binaryPreserved === "boolean" ? { binaryPreserved: d.binaryPreserved } : {}),
      ...(d.extractionStatus === "ok" || d.extractionStatus === "needs-review" || d.extractionStatus === "poor"
        ? { extractionStatus: d.extractionStatus }
        : {}),
      ...(Array.isArray(d.qualityIssues)
        ? { qualityIssues: strList(d.qualityIssues, 12, 240) }
        : {}),
    }));

  const csRaw = isPlainRecord(input.contextSettings) ? input.contextSettings : {};
  const defaults = createDefaultCareerContextSettings();
  const modesRaw = isPlainRecord(csRaw.allowedModes) ? csRaw.allowedModes : {};
  const contextSettings: CareerContextSettings = {
    enabled: typeof csRaw.enabled === "boolean" ? csRaw.enabled : defaults.enabled,
    allowedModes: {
      interview:
        typeof modesRaw.interview === "boolean" ? modesRaw.interview : defaults.allowedModes.interview,
      coding: typeof modesRaw.coding === "boolean" ? modesRaw.coding : defaults.allowedModes.coding,
      meeting:
        typeof modesRaw.meeting === "boolean" ? modesRaw.meeting : defaults.allowedModes.meeting,
      sales: typeof modesRaw.sales === "boolean" ? modesRaw.sales : defaults.allowedModes.sales,
      custom: typeof modesRaw.custom === "boolean" ? modesRaw.custom : defaults.allowedModes.custom,
      lecture:
        typeof modesRaw.lecture === "boolean" ? modesRaw.lecture : defaults.allowedModes.lecture,
    },
    maxContextTokens: Math.max(
      150,
      Math.min(2400, Math.round(num(csRaw.maxContextTokens, defaults.maxContextTokens))),
    ),
    allowExternalAiProcessing:
      typeof csRaw.allowExternalAiProcessing === "boolean"
        ? csRaw.allowExternalAiProcessing
        : defaults.allowExternalAiProcessing,
    ...(typeof csRaw.externalAiConsentExplicit === "boolean"
      ? { externalAiConsentExplicit: csRaw.externalAiConsentExplicit }
      : {}),
  };

  const rawMig = isPlainRecord(input.legacySettingsMigration) ? input.legacySettingsMigration : null;
  const legacySettingsMigration: LegacySettingsMigrationRecord | undefined = rawMig
    ? {
        lastRunAt: num(rawMig.lastRunAt, now),
        sourceDigest: str(rawMig.sourceDigest, 120),
        migratedCount: Math.max(0, Math.round(num(rawMig.migratedCount, 0))),
        reviewCount: Math.max(0, Math.round(num(rawMig.reviewCount, 0))),
        skippedCount: Math.max(0, Math.round(num(rawMig.skippedCount, 0))),
        warnings: strList(rawMig.warnings, 20, 300),
        migratedFields: strList(rawMig.migratedFields, 20, 160),
        skippedFields: strList(rawMig.skippedFields, 20, 160),
        reviewFields: strList(rawMig.reviewFields, 20, 160),
      }
    : undefined;

  const professionalSummary = normalizeMasterProfessionalSummary(input.professionalSummary, now);
  const dedupMigration = normalizeDedupMigrationRecord(input.dedupMigration, now);

  const interviewConfigs = normalizeInterviewConfigs(input.interviewConfigs, now);
  const interviewSessions = normalizeInterviewSessions(input.interviewSessions, now);
  const liveInterviewSessions = normalizeLiveInterviewSessions(input.liveInterviewSessions, now);

  return {
    schemaVersion: CAREER_SCHEMA_VERSION,
    updatedAt: now,
    identity,
    summaries,
    experience,
    skills,
    education,
    certifications,
    projects,
    languages,
    targetRoles: strList(input.targetRoles, 20, 120),
    verifiedMetrics,
    cvDrafts,
    jobAnalyses,
    materials,
    sourceDocuments,
    ...(professionalSummary ? { professionalSummary } : {}),
    ...(dedupMigration ? { dedupMigration } : {}),
    pendingSuggestions: normalizeSuggestionList(input.pendingSuggestions, now),
    ...(legacySettingsMigration ? { legacySettingsMigration } : {}),
    ...(interviewConfigs.length > 0 ? { interviewConfigs } : {}),
    ...(interviewSessions.length > 0 ? { interviewSessions } : {}),
    ...(liveInterviewSessions.length > 0 ? { liveInterviewSessions } : {}),
    contextSettings,
  };
}

export function normalizeLiveInterviewSessionRecord(
  raw: unknown,
  now = Date.now(),
): LiveInterviewSessionRecord | null {
  if (!isPlainRecord(raw)) return null;
  const id = str(raw.id, 80);
  const snapshotId = str(raw.snapshotId, 80);
  const roleTitle = str(raw.roleTitle, 200);
  if (!id || !snapshotId || !roleTitle) return null;

  const status: LiveInterviewSessionStatus =
    raw.status === "active" ||
    raw.status === "paused" ||
    raw.status === "interrupted" ||
    raw.status === "completed" ||
    raw.status === "discarded"
      ? raw.status
      : "completed";

  const retentionMode: LiveInterviewRetentionMode =
    raw.retentionMode === "recap-and-summary" || raw.retentionMode === "full-transcript"
      ? raw.retentionMode
      : "metadata-only";

  const cvSourceKind: "cv-draft" | "career-memory-only" =
    raw.cvSourceKind === "career-memory-only" ? "career-memory-only" : "cv-draft";

  let savedRecap: LiveInterviewRecap | undefined;
  if (isPlainRecord(raw.savedRecap)) {
    const objective = str(raw.savedRecap.objective, 800);
    const keyQuestions = strList(raw.savedRecap.keyQuestions, 15, 300);
    const suggestedTalkingPoints = strList(raw.savedRecap.suggestedTalkingPoints, 15, 360);
    const followUpNotes = str(raw.savedRecap.followUpNotes, 2_000);
    const rollingSummary = str(raw.savedRecap.rollingSummary, 3_000) || undefined;
    if (
      objective ||
      keyQuestions.length > 0 ||
      suggestedTalkingPoints.length > 0 ||
      followUpNotes ||
      rollingSummary
    ) {
      savedRecap = {
        objective,
        keyQuestions,
        suggestedTalkingPoints,
        followUpNotes,
        ...(rollingSummary ? { rollingSummary } : {}),
        savedAt: num(raw.savedRecap.savedAt, now),
      };
    }
  }

  let savedTranscript: LiveInterviewTranscriptSnippet[] | undefined;
  if (retentionMode === "full-transcript" && Array.isArray(raw.savedTranscript)) {
    const items: LiveInterviewTranscriptSnippet[] = [];
    for (const item of raw.savedTranscript.slice(-80)) {
      if (!isPlainRecord(item)) continue;
      const text = str(item.text, 1_500);
      if (!text) continue;
      items.push({
        id: str(item.id, 64) || createCareerId("tr"),
        speaker: item.speaker === "me" ? "me" : "them",
        text,
        createdAt: num(item.createdAt, now),
      });
    }
    if (items.length > 0) savedTranscript = items;
  }

  return {
    id,
    snapshotId,
    ...(str(raw.parentSessionId, 80) ? { parentSessionId: str(raw.parentSessionId, 80) } : {}),
    status,
    roleTitle,
    company: str(raw.company, 160),
    ...(str(raw.interviewerName, 120) ? { interviewerName: str(raw.interviewerName, 120) } : {}),
    jobDescriptionExcerpt: str(raw.jobDescriptionExcerpt, 12_000),
    assessmentAreas: strList(raw.assessmentAreas, 10, 100),
    ...(str(raw.instructions, 2_000) ? { instructions: str(raw.instructions, 2_000) } : {}),
    cvSourceKind,
    selectedCvVersionId: str(raw.selectedCvVersionId, 80) || "career-memory",
    selectedCvName: str(raw.selectedCvName, 140) || "CV",
    ...(raw.selectedCvKind === "master" ||
    raw.selectedCvKind === "tailored" ||
    raw.selectedCvKind === "specialized"
      ? { selectedCvKind: raw.selectedCvKind }
      : {}),
    ...(typeof raw.selectedCvUpdatedAt === "number" && Number.isFinite(raw.selectedCvUpdatedAt)
      ? { selectedCvUpdatedAt: raw.selectedCvUpdatedAt }
      : {}),
    ...(str(raw.cvSnapshotExcerpt, 24_000)
      ? { cvSnapshotExcerpt: str(raw.cvSnapshotExcerpt, 24_000) }
      : {}),
    ...(typeof raw.cvSnapshotPurgedAt === "number" && Number.isFinite(raw.cvSnapshotPurgedAt)
      ? { cvSnapshotPurgedAt: raw.cvSnapshotPurgedAt }
      : {}),
    ...(typeof raw.sourceCvDeletedAt === "number" && Number.isFinite(raw.sourceCvDeletedAt)
      ? { sourceCvDeletedAt: raw.sourceCvDeletedAt }
      : {}),
    ...(str(raw.sourceCvDeletedName, 140)
      ? { sourceCvDeletedName: str(raw.sourceCvDeletedName, 140) }
      : {}),
    ...(str(raw.prepPackId, 80) ? { prepPackId: str(raw.prepPackId, 80) } : {}),
    ...(str(raw.prepPackTitle, 160) ? { prepPackTitle: str(raw.prepPackTitle, 160) } : {}),
    retentionMode,
    ...(savedRecap ? { savedRecap } : {}),
    ...(savedTranscript ? { savedTranscript } : {}),
    questionCount: Math.max(0, Math.min(500, Math.round(num(raw.questionCount, 0)))),
    answerCount: Math.max(0, Math.min(500, Math.round(num(raw.answerCount, 0)))),
    startedAt: num(raw.startedAt, now),
    updatedAt: num(raw.updatedAt, now),
    ...(typeof raw.endedAt === "number" && Number.isFinite(raw.endedAt)
      ? { endedAt: raw.endedAt }
      : {}),
    ...(typeof raw.interruptedAt === "number" && Number.isFinite(raw.interruptedAt)
      ? { interruptedAt: raw.interruptedAt }
      : {}),
  };
}

export function normalizeLiveInterviewSessions(
  raw: unknown,
  now = Date.now(),
): LiveInterviewSessionRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveInterviewSessionRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const rec = normalizeLiveInterviewSessionRecord(item, now);
    if (!rec || seen.has(rec.id)) continue;
    seen.add(rec.id);
    out.push(rec);
    if (out.length >= 50) break;
  }
  return out;
}

function normalizeSourceAttributionList(
  raw: unknown,
  fallbackType: CareerSourceType | "settings-profile",
  fallbackLabel: string,
  now: number,
): CareerSourceAttribution[] {
  const list = Array.isArray(raw) ? raw : [];
  const deduped = new Map<string, CareerSourceAttribution>();
  for (const entry of list) {
    if (!isPlainRecord(entry)) continue;
    const sType =
      entry.sourceType === "cv-import" ||
      entry.sourceType === "conversation" ||
      entry.sourceType === "ai-draft" ||
      entry.sourceType === "manual" ||
      entry.sourceType === "settings-profile"
        ? entry.sourceType
        : fallbackType;
    const sLabel = str(entry.sourceLabel, 140) || fallbackLabel;
    const sourceDocumentId = str(entry.sourceDocumentId, 80) || undefined;
    const key = `${sType}::${sLabel.toLowerCase()}::${sourceDocumentId ?? ""}`;
    const prev = deduped.get(key);
    const addedAt = num(entry.addedAt, now);
    const updatedAt = num(entry.updatedAt, addedAt);
    if (prev) {
      deduped.set(key, {
        ...prev,
        addedAt: Math.min(prev.addedAt, addedAt),
        updatedAt: Math.max(prev.updatedAt, updatedAt),
      });
    } else {
      deduped.set(key, {
        sourceType: sType,
        sourceLabel: sLabel,
        ...(sourceDocumentId ? { sourceDocumentId } : {}),
        addedAt,
        updatedAt,
      });
    }
    if (deduped.size >= 20) break;
  }
  return Array.from(deduped.values());
}

const VALID_IDENTITY_FIELDS = new Set<IdentityFieldKey>([
  "fullName",
  "preferredName",
  "headline",
  "email",
  "location",
]);

function normalizeIdentityFieldProvenance(
  raw: unknown,
  now: number,
): Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const out: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> = {};
  for (const field of VALID_IDENTITY_FIELDS) {
    const entry = raw[field];
    if (!isPlainRecord(entry)) continue;
    const sourceType: IdentityFieldProvenance["sourceType"] =
      entry.sourceType === "cv-import" ||
      entry.sourceType === "conversation" ||
      entry.sourceType === "ai-draft" ||
      entry.sourceType === "manual" ||
      entry.sourceType === "settings-profile"
        ? entry.sourceType
        : "manual";
    const verification: CareerVerificationState =
      entry.verification === "user-estimate" ||
      entry.verification === "ai-suggested" ||
      entry.verification === "user-confirmed"
        ? entry.verification
        : "user-confirmed";
    const sourceLabel = str(entry.sourceLabel, 140) || "Manual entry";
    const sources = normalizeSourceAttributionList(entry.sources, sourceType, sourceLabel, now);
    out[field] = {
      sourceType,
      sourceLabel,
      verification,
      updatedAt: num(entry.updatedAt, now),
      ...(typeof entry.lastConfirmedAt === "number" && Number.isFinite(entry.lastConfirmedAt)
        ? { lastConfirmedAt: entry.lastConfirmedAt }
        : verification !== "ai-suggested"
          ? { lastConfirmedAt: now }
          : {}),
      ...(sources.length > 0 ? { sources } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeIdentityConflicts(raw: unknown, now: number): IdentityFieldConflict[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: IdentityFieldConflict[] = [];
  for (const entry of raw) {
    if (!isPlainRecord(entry)) continue;
    const field = typeof entry.field === "string" && VALID_IDENTITY_FIELDS.has(entry.field as IdentityFieldKey)
      ? (entry.field as IdentityFieldKey)
      : null;
    const incomingValue = str(entry.incomingValue, 240);
    if (!field || !incomingValue || containsCorruptBinaryContent(incomingValue)) continue;
    const sourceType: IdentityFieldConflict["sourceType"] =
      entry.sourceType === "cv-import" ||
      entry.sourceType === "conversation" ||
      entry.sourceType === "ai-draft" ||
      entry.sourceType === "manual" ||
      entry.sourceType === "settings-profile"
        ? entry.sourceType
        : "cv-import";
    const sourceLabel = str(entry.sourceLabel, 140) || "CV import";
    const key = `${field}::${incomingValue.toLowerCase()}::${sourceLabel.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      field,
      incomingValue,
      sourceType,
      sourceLabel,
      detectedAt: num(entry.detectedAt, now),
    });
    if (out.length >= 20) break;
  }
  return out;
}

function normalizeMasterProfessionalSummary(
  raw: unknown,
  now: number,
): MasterProfessionalSummary | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const text = str(raw.text, 4_000);
  if (!text || containsCorruptBinaryContent(text)) return undefined;
  const state: ProfessionalSummaryState =
    raw.state === "ai-draft" || raw.state === "user-edited" || raw.state === "confirmed"
      ? raw.state
      : "confirmed";
  const sourceLabel = str(raw.sourceLabel, 140) || "Professional Summary";
  const sources = normalizeSourceAttributionList(raw.sources, "manual", sourceLabel, now);
  const history: ProfessionalSummaryVersion[] = (Array.isArray(raw.history) ? raw.history : [])
    .filter(isPlainRecord)
    .filter((h) => typeof h.text === "string" && !containsCorruptBinaryContent(h.text))
    .slice(-12)
    .map((h) => ({
      id: str(h.id, 64) || createCareerId("sumv"),
      text: str(h.text, 4_000),
      state: (h.state === "ai-draft" || h.state === "user-edited" || h.state === "confirmed"
        ? h.state
        : "confirmed") as ProfessionalSummaryState,
      savedAt: num(h.savedAt, now),
      sourceLabel: str(h.sourceLabel, 140) || sourceLabel,
      ...(str(h.note, 200) ? { note: str(h.note, 200) } : {}),
    }))
    .filter((h) => h.text.length > 0);
  const pdRaw = isPlainRecord(raw.pendingDraft) ? raw.pendingDraft : null;
  const pdText = pdRaw ? str(pdRaw.text, 4_000) : "";
  const pendingDraft: ProfessionalSummaryPendingDraft | undefined =
    pdRaw && pdText && !containsCorruptBinaryContent(pdText)
      ? {
          text: pdText,
          generatedAt: num(pdRaw.generatedAt, now),
          sourceLabel: str(pdRaw.sourceLabel, 140) || "Generated draft",
          sourceFactIds: strList(pdRaw.sourceFactIds, 60, 80),
          ...(Array.isArray(pdRaw.sourceFactLabels)
            ? { sourceFactLabels: strList(pdRaw.sourceFactLabels, 60, 140) }
            : {}),
          sourceFactFingerprint: str(pdRaw.sourceFactFingerprint, 80),
          mode: pdRaw.mode === "ai" ? "ai" : "local",
        }
      : undefined;

  return {
    text,
    state,
    includeInAiContext:
      state === "ai-draft"
        ? false
        : typeof raw.includeInAiContext === "boolean"
          ? raw.includeInAiContext
          : true,
    updatedAt: num(raw.updatedAt, now),
    ...(typeof raw.lastConfirmedAt === "number" && Number.isFinite(raw.lastConfirmedAt)
      ? { lastConfirmedAt: raw.lastConfirmedAt }
      : state !== "ai-draft"
        ? { lastConfirmedAt: now }
        : {}),
    sourceLabel,
    sources,
    sourceFactIds: strList(raw.sourceFactIds, 60, 80),
    ...(Array.isArray(raw.sourceFactLabels)
      ? { sourceFactLabels: strList(raw.sourceFactLabels, 60, 140) }
      : {}),
    sourceFactFingerprint: str(raw.sourceFactFingerprint, 80),
    history,
    ...(pendingDraft ? { pendingDraft } : {}),
  };
}

function normalizeCountRecord(raw: unknown): Record<string, number> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      out[str(k, 40)] = Math.round(v);
    }
  }
  return out;
}

function normalizeDedupMigrationRecord(
  raw: unknown,
  now: number,
): CareerDedupMigrationRecord | undefined {
  if (!isPlainRecord(raw)) return undefined;
  return {
    version: Math.max(1, Math.round(num(raw.version, 1))),
    ranAt: num(raw.ranAt, now),
    beforeCounts: normalizeCountRecord(raw.beforeCounts),
    afterCounts: normalizeCountRecord(raw.afterCounts),
    removedDuplicates: Math.max(0, Math.round(num(raw.removedDuplicates, 0))),
    consolidatedSources: Math.max(0, Math.round(num(raw.consolidatedSources, 0))),
  };
}

function normalizeMasterProvenance(raw: unknown, now: number): MasterProvenance {
  if (!isPlainRecord(raw)) return createMasterProvenance({}, now);
  const sourceType: CareerSourceType =
    raw.sourceType === "cv-import" ||
    raw.sourceType === "conversation" ||
    raw.sourceType === "ai-draft" ||
    raw.sourceType === "manual"
      ? raw.sourceType
      : "manual";
  const verification: MasterVerificationState =
    raw.verification === "user-estimate" ||
    raw.verification === "ai-suggested" ||
    raw.verification === "user-confirmed"
      ? raw.verification
      : sourceType === "ai-draft" || sourceType === "conversation"
        ? "ai-suggested"
        : "user-confirmed";
  const sourceLabel = str(raw.sourceLabel, 140) || "Manual entry";
  const dedupKey = str(raw.dedupKey, 180) || undefined;
  const sources = normalizeSourceAttributionList(raw.sources, sourceType, sourceLabel, now);
  return {
    sourceType,
    sourceLabel,
    addedAt: num(raw.addedAt, now),
    updatedAt: num(raw.updatedAt, now),
    lastConfirmedAt:
      typeof raw.lastConfirmedAt === "number" && Number.isFinite(raw.lastConfirmedAt)
        ? raw.lastConfirmedAt
        : verification === "ai-suggested"
          ? undefined
          : now,
    verification,
    includeInAiContext:
      verification === "ai-suggested"
        ? false
        : typeof raw.includeInAiContext === "boolean"
          ? raw.includeInAiContext
          : true,
    ...(dedupKey ? { dedupKey } : {}),
    ...(sources.length > 0 ? { sources } : {}),
    ...(raw.archived === true ? { archived: true } : {}),
  };
}

function normalizeCmp(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function splitDateRangeParts(dateRange: string): {
  startDate: string;
  endDate: string;
  current: boolean;
} {
  const clean = dateRange.trim();
  if (!clean) return { startDate: "", endDate: "", current: false };
  const parts = clean
    .split(/(?:\s*(?:–|—)\s*|\s+-\s+|\s+\bto\b\s+)/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const startDate = parts[0] ?? clean;
  const endDate = parts[1] ?? "";
  const current = /\b(?:present|current|now)\b/i.test(clean);
  return { startDate, endDate, current };
}

/**
 * Builds a non-destructive import preview mapping parsed CV data onto an existing `CareerProfile`.
 * Flags duplicate skills and conflicting experience entries instead of silently overwriting verified data.
 */
export function buildCareerImportPreview(
  parsed: ParsedCvStructure,
  sourceDoc: Omit<CareerSourceDocument, "id">,
  existing: CareerProfileUnion,
): CareerImportPreview {
  const now = Date.now();
  const warnings: string[] = [];
  const docRecord: CareerSourceDocument = {
    id: createCareerId("doc"),
    ...sourceDoc,
    excerpt: sourceDoc.excerpt.slice(0, 24_000),
  };

  const identityChanges: Partial<CareerIdentity> = {};
  if (parsed.fullName && normalizeCmp(parsed.fullName) !== normalizeCmp(existing.identity.fullName)) {
    identityChanges.fullName = parsed.fullName;
  }
  if (parsed.headline && normalizeCmp(parsed.headline) !== normalizeCmp(existing.identity.headline)) {
    identityChanges.headline = parsed.headline;
  }
  if (parsed.email && normalizeCmp(parsed.email) !== normalizeCmp(existing.identity.email ?? "")) {
    identityChanges.email = parsed.email;
  }
  if (parsed.location && normalizeCmp(parsed.location) !== normalizeCmp(existing.identity.location)) {
    identityChanges.location = parsed.location;
  }
  if (parsed.links.length > 0) {
    const existingUrls = new Set(existing.identity.links.map((l) => l.url.toLowerCase()));
    const freshLinks = parsed.links
      .filter((u) => !existingUrls.has(u.toLowerCase()))
      .map((url) => ({
        id: createCareerId("lnk"),
        label: url.includes("github")
          ? "GitHub"
          : url.includes("linkedin")
            ? "LinkedIn"
            : "Portfolio",
        url,
      }));
    if (freshLinks.length > 0) {
      identityChanges.links = [...existing.identity.links, ...freshLinks].slice(0, 12);
    }
  }

  const prov = createProvenance(
    {
      sourceType: "cv-import",
      sourceLabel: `CV import: ${sourceDoc.fileName}`,
      verification: "user-confirmed",
      includeInAiContext: true,
    },
    now,
  );

  const masterProfSummary = isMasterProfile(existing) ? existing.professionalSummary : undefined;
  const existingSummary =
    masterProfSummary?.text?.trim() ||
    existing.summaries.find((s) => s.provenance.verification !== "ai-suggested")?.text ||
    existing.summaries[0]?.text ||
    "";
  const allExistingSummaryNorms = new Set(
    [
      masterProfSummary?.text ?? "",
      ...existing.summaries.map((s) => s.text),
    ]
      .map(normalizeCmp)
      .filter(Boolean),
  );
  const incomingSummaryNorm = normalizeCmp(parsed.summary || "");
  const summaryCandidate =
    parsed.summary && incomingSummaryNorm && !allExistingSummaryNorms.has(incomingSummaryNorm)
      ? parsed.summary
      : "";
  const summaryConflict = summaryCandidate && existingSummary ? existingSummary : null;

  const newExperience: CareerExperienceItem[] = [];
  const seenBatchExp = new Set<string>();
  const conflictingExperience: CareerImportPreview["conflictingExperience"] = [];
  for (const exp of parsed.experience) {
    const dates = splitDateRangeParts(exp.dateRange);
    const batchKey = `${normalizeCmp(exp.company)}|${normalizeCmp(exp.title)}|${normalizeCmp(dates.startDate)}|${normalizeCmp(dates.current ? "present" : dates.endDate)}`;
    if (seenBatchExp.has(batchKey)) continue;
    seenBatchExp.add(batchKey);

    const item: CareerExperienceItem = {
      id: createCareerId("exp"),
      role: exp.title,
      company: exp.company,
      location: exp.location,
      startDate: dates.startDate,
      endDate: dates.endDate,
      current: dates.current,
      summary: exp.metadata ?? "",
      responsibilities: [],
      bullets: exp.bullets.map((b) => ({
        id: createCareerId("bul"),
        text: b,
        provenance: prov,
      })),
      skillsUsed: [],
      provenance: prov,
    };

    const match = existing.experience.find(
      (e) =>
        normalizeCmp(e.company) === normalizeCmp(exp.company) &&
        (normalizeCmp(e.role) === normalizeCmp(exp.title) || (!exp.company && normalizeCmp(e.role) === normalizeCmp(exp.title))),
    );
    if (match) {
      conflictingExperience.push({
        incoming: item,
        existingId: match.id,
        existingLabel: `${match.role}${match.company ? ` @ ${match.company}` : ""}`,
        resolution: "skip",
      });
    } else {
      newExperience.push(item);
    }
  }

  const existingSkillKeys = new Set(existing.skills.map((s) => normalizeCmp(s.name)));
  const skillCategoryByKey = new Map<string, string>();
  for (const group of parsed.skillGroups ?? []) {
    if (!group.category || group.category === "Confirmed") continue;
    for (const sk of group.skills) {
      const k = normalizeCmp(sk);
      if (k && !skillCategoryByKey.has(k)) {
        skillCategoryByKey.set(k, group.category);
      }
    }
  }
  const newSkills: CareerSkillItem[] = [];
  let duplicateSkillsCount = 0;
  for (const name of parsed.skills) {
    const norm = normalizeCmp(name);
    if (existingSkillKeys.has(norm)) {
      duplicateSkillsCount += 1;
      continue;
    }
    existingSkillKeys.add(norm);
    newSkills.push({
      id: createCareerId("skl"),
      name,
      category: skillCategoryByKey.get(norm) ?? "Extracted",
      proficiency: "proficient",
      evidence: `Listed in ${sourceDoc.fileName}`,
      provenance: prov,
    });
  }

  const existingEduKeys = new Set(
    existing.education.map((e) => `${normalizeCmp(e.institution)}|${normalizeCmp(e.degree)}`),
  );
  const newEducation: CareerEducationItem[] = parsed.education
    .filter((e) => !existingEduKeys.has(`${normalizeCmp(e.institution)}|${normalizeCmp(e.degree)}`))
    .map((e) => ({
      id: createCareerId("edu"),
      institution: e.institution,
      degree: e.degree,
      dateRange: e.dateRange,
      details: e.details,
      provenance: prov,
    }));

  const existingCertKeys = new Set(existing.certifications.map((c) => normalizeCmp(c.name)));
  const newCertifications = parsed.certifications.filter((c) => !existingCertKeys.has(normalizeCmp(c)));

  const existingProjKeys = new Set(existing.projects.map((p) => normalizeCmp(p.name)));
  const newProjects: CareerProjectItem[] = parsed.projects
    .filter((p) => !existingProjKeys.has(normalizeCmp(p.name)))
    .map((p) => ({
      id: createCareerId("prj"),
      name: p.name,
      description: p.description,
      technologies: p.technologies,
      url: p.url ?? "",
      provenance: prov,
    }));

  const existingPubKeys = isCareerProfile(existing)
    ? new Set(existing.publicationsAndAwards.map((p) => normalizeCmp(p.title)))
    : existingCertKeys;
  const newPublications = parsed.publicationsAndAwards.filter(
    (p) => !existingPubKeys.has(normalizeCmp(p)),
  );

  const existingLangKeys = new Set(
    existing.languages.map((l) => normalizeCmp(typeof l === "string" ? l : l.name)),
  );
  const newLanguages = parsed.languages.filter((l) => !existingLangKeys.has(normalizeCmp(l)));

  const targetRoleCandidate =
    parsed.headline && !existing.targetRoles.some((r) => normalizeCmp(r) === normalizeCmp(parsed.headline))
      ? parsed.headline
      : "";

  if (conflictingExperience.length > 0) {
    warnings.push(
      `${conflictingExperience.length} experience ${conflictingExperience.length === 1 ? "entry matches an" : "entries match"} existing confirmed role${conflictingExperience.length === 1 ? "" : "s"} and default to Keep Existing.`,
    );
  }
  if (summaryConflict) {
    warnings.push(
      "Your Career Memory already has a saved Professional Summary. Choose whether to keep it, replace it, or keep both if you sync this CV to Career Memory.",
    );
  }

  return {
    sourceDocument: docRecord,
    parsed,
    identityChanges,
    summaryCandidate,
    summaryConflict,
    newExperience,
    conflictingExperience,
    newSkills,
    duplicateSkillsCount,
    newEducation,
    newCertifications,
    newProjects,
    newPublications,
    newLanguages,
    additionalSections: parsed.additionalSections ?? [],
    targetRoleCandidate,
    warnings,
  };
}

/**
 * Applies a reviewed `CareerImportPreview` to a `CareerProfile`, creating a Master CV version
 * if none exists yet and preserving confirmed records on conflict unless resolved to replace.
 */
export function applyCareerImportPreview(
  existing: CareerProfile,
  preview: CareerImportPreview,
  options?: {
    applyIdentity?: boolean;
    summaryResolution?: CareerImportResolution;
    addNewExperience?: boolean;
    addNewSkills?: boolean;
    addNewOtherSections?: boolean;
    createMasterVersion?: boolean;
  },
): CareerProfile;
export function applyCareerImportPreview(
  existing: MasterProfile,
  preview: CareerImportPreview,
  options?: {
    applyIdentity?: boolean;
    summaryResolution?: CareerImportResolution;
    addNewExperience?: boolean;
    addNewSkills?: boolean;
    addNewOtherSections?: boolean;
    createMasterVersion?: boolean;
  },
): MasterProfile;
export function applyCareerImportPreview(
  existing: CareerProfileUnion,
  preview: CareerImportPreview,
  options?: {
    applyIdentity?: boolean;
    summaryResolution?: CareerImportResolution;
    addNewExperience?: boolean;
    addNewSkills?: boolean;
    addNewOtherSections?: boolean;
    createMasterVersion?: boolean;
  },
): CareerProfileUnion;
export function applyCareerImportPreview(
  existing: CareerProfileUnion,
  preview: CareerImportPreview,
  options?: {
    applyIdentity?: boolean;
    summaryResolution?: CareerImportResolution;
    addNewExperience?: boolean;
    addNewSkills?: boolean;
    addNewOtherSections?: boolean;
    createMasterVersion?: boolean;
  },
): CareerProfileUnion {
  const now = Date.now();
  const docAttrib: CareerSourceAttribution = {
    sourceType: "cv-import",
    sourceLabel: `CV import: ${preview.sourceDocument.fileName}`,
    sourceDocumentId: preview.sourceDocument.id,
    addedAt: now,
    updatedAt: now,
  };
  const prov = createMasterProvenance(
    {
      sourceType: "cv-import",
      sourceLabel: docAttrib.sourceLabel,
      verification: "user-confirmed",
      includeInAiContext: true,
      sources: [docAttrib],
    },
    now,
  );

  const nextFieldProv: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> = {
    ...(existing.identity.fieldProvenance ?? {}),
  };
  const nextConflicts: IdentityFieldConflict[] = [...(existing.identity.conflicts ?? [])];
  const mergeIdentityField = (
    field: IdentityFieldKey,
    currentVal: string | undefined,
    incomingVal: string | undefined,
  ): string | undefined => {
    const cur = (currentVal ?? "").trim();
    const inc = (incomingVal ?? "").trim();
    if (!inc) return currentVal;
    if (!cur) {
      nextFieldProv[field] = {
        sourceType: "cv-import",
        sourceLabel: docAttrib.sourceLabel,
        verification: "user-confirmed",
        updatedAt: now,
        lastConfirmedAt: now,
        sources: [docAttrib],
      };
      return inc;
    }
    if (normalizeCmp(cur) === normalizeCmp(inc)) {
      const prevFp = nextFieldProv[field];
      const existingSources = prevFp?.sources ?? [];
      nextFieldProv[field] = {
        sourceType: prevFp?.sourceType ?? "cv-import",
        sourceLabel: prevFp?.sourceLabel ?? docAttrib.sourceLabel,
        verification: prevFp?.verification ?? "user-confirmed",
        updatedAt: prevFp?.updatedAt ?? now,
        lastConfirmedAt: prevFp?.lastConfirmedAt ?? now,
        sources: [
          ...existingSources.filter((s) => normalizeCmp(s.sourceLabel) !== normalizeCmp(docAttrib.sourceLabel)),
          docAttrib,
        ],
      };
      return cur;
    }
    const existingFp = nextFieldProv[field];
    const existingConfirmed = !existingFp || existingFp.verification !== "ai-suggested";
    if (!existingConfirmed) {
      nextFieldProv[field] = {
        sourceType: "cv-import",
        sourceLabel: docAttrib.sourceLabel,
        verification: "user-confirmed",
        updatedAt: now,
        lastConfirmedAt: now,
        sources: [docAttrib],
      };
      return inc;
    }
    // Preserve confirmed identity and surface conflict instead of silently overwriting
    if (
      !nextConflicts.some(
        (c) =>
          c.field === field &&
          normalizeCmp(c.incomingValue) === normalizeCmp(inc) &&
          normalizeCmp(c.sourceLabel) === normalizeCmp(docAttrib.sourceLabel),
      )
    ) {
      nextConflicts.push({
        field,
        incomingValue: inc,
        sourceType: "cv-import",
        sourceLabel: docAttrib.sourceLabel,
        detectedAt: now,
      });
    }
    return cur;
  };

  const applyId = options?.applyIdentity !== false;
  const nextIdentity: CareerIdentity = {
    ...existing.identity,
    fullName:
      applyId
        ? mergeIdentityField("fullName", existing.identity.fullName, preview.identityChanges.fullName) ?? existing.identity.fullName
        : existing.identity.fullName,
    headline:
      applyId
        ? mergeIdentityField("headline", existing.identity.headline, preview.identityChanges.headline) ?? existing.identity.headline
        : existing.identity.headline,
    ...(applyId
      ? {
          email: mergeIdentityField("email", existing.identity.email, preview.identityChanges.email ?? preview.parsed?.email),
        }
      : {}),
    location:
      applyId
        ? mergeIdentityField("location", existing.identity.location, preview.identityChanges.location) ?? existing.identity.location
        : existing.identity.location,
    links: applyId ? (preview.identityChanges.links ?? existing.identity.links) : existing.identity.links,
    ...(Object.keys(nextFieldProv).length > 0 ? { fieldProvenance: nextFieldProv } : {}),
    ...(nextConflicts.length > 0 ? { conflicts: nextConflicts } : {}),
  };

  let nextSummaries = [...existing.summaries];
  let nextProfSummary: MasterProfessionalSummary | undefined = isMasterProfile(existing)
    ? existing.professionalSummary
    : undefined;
  const summaryRes = options?.summaryResolution ?? (preview.summaryConflict ? "skip" : "add");
  const incomingSummaryText = preview.summaryCandidate || preview.parsed?.summary || "";
  if (incomingSummaryText.trim()) {
    const existingMatchedSum = nextSummaries.find(
      (s) => normalizeCmp(s.text) === normalizeCmp(incomingSummaryText),
    );
    const existingMatchedMaster =
      nextProfSummary && normalizeCmp(nextProfSummary.text) === normalizeCmp(incomingSummaryText);
    if (existingMatchedMaster && nextProfSummary) {
      const mergedSources = [
        ...(nextProfSummary.sources ?? []).filter(
          (s) => normalizeCmp(s.sourceLabel) !== normalizeCmp(docAttrib.sourceLabel),
        ),
        docAttrib,
      ];
      nextProfSummary = {
        ...nextProfSummary,
        sources: mergedSources,
      };
    } else if (existingMatchedSum) {
      const prevSources = existingMatchedSum.provenance.sources ?? [
        {
          sourceType: existingMatchedSum.provenance.sourceType,
          sourceLabel: existingMatchedSum.provenance.sourceLabel,
          addedAt: existingMatchedSum.provenance.addedAt,
          updatedAt: existingMatchedSum.provenance.updatedAt,
        },
      ];
      nextSummaries = nextSummaries.map((s) =>
        s.id === existingMatchedSum.id
          ? {
              ...s,
              provenance: {
                ...s.provenance,
                sources: [
                  ...prevSources.filter(
                    (src) => normalizeCmp(src.sourceLabel) !== normalizeCmp(docAttrib.sourceLabel),
                  ),
                  docAttrib,
                ],
              },
            }
          : s,
      );
    } else if (preview.summaryCandidate && summaryRes !== "skip") {
      if (isMasterProfile(existing)) {
        if (!nextProfSummary || summaryRes === "replace") {
          const prevHistory = nextProfSummary?.history ?? [];
          const nextHistory: ProfessionalSummaryVersion[] =
            nextProfSummary && normalizeCmp(nextProfSummary.text) !== normalizeCmp(preview.summaryCandidate)
              ? [
                  ...prevHistory.slice(-11),
                  {
                    id: createCareerId("sumv"),
                    text: nextProfSummary.text,
                    state: nextProfSummary.state,
                    savedAt: nextProfSummary.updatedAt,
                    sourceLabel: nextProfSummary.sourceLabel,
                    note: `Replaced during ${preview.sourceDocument.fileName} import`,
                  },
                ]
              : prevHistory;
          nextProfSummary = {
            text: preview.summaryCandidate,
            state: "confirmed",
            includeInAiContext: true,
            updatedAt: now,
            lastConfirmedAt: now,
            sourceLabel: docAttrib.sourceLabel,
            sources: [docAttrib],
            sourceFactIds: [],
            sourceFactFingerprint: "",
            history: nextHistory,
          };
        } else {
          // User explicitly chose "add" (keep both): keep authoritative professionalSummary untouched & add distinct summary note
          nextSummaries = [
            {
              id: createCareerId("sum"),
              label: `Summary (${preview.sourceDocument.fileName})`,
              text: preview.summaryCandidate,
              provenance: prov,
            },
            ...nextSummaries,
          ];
        }
      } else {
        const newItem: CareerTextItem = {
          id: createCareerId("sum"),
          label: `Summary (${preview.sourceDocument.fileName})`,
          text: preview.summaryCandidate,
          provenance: prov,
        };
        if (summaryRes === "replace" && nextSummaries.length > 0) {
          nextSummaries = [newItem, ...nextSummaries.slice(1)];
        } else {
          nextSummaries = [newItem, ...nextSummaries];
        }
      }
    }
  }

  let nextExperience = [...existing.experience];
  if (options?.addNewExperience !== false) {
    nextExperience = [...preview.newExperience, ...nextExperience];
  }
  for (const conflict of preview.conflictingExperience) {
    if (conflict.resolution === "replace") {
      nextExperience = nextExperience.map((e) =>
        e.id === conflict.existingId ? { ...conflict.incoming, id: e.id } : e,
      );
    } else if (conflict.resolution === "add") {
      nextExperience.push(conflict.incoming);
    }
  }

  const nextSkills =
    options?.addNewSkills !== false ? [...existing.skills, ...preview.newSkills] : existing.skills;

  const includeOther = options?.addNewOtherSections !== false;
  const nextEducation = includeOther
    ? [...existing.education, ...preview.newEducation]
    : existing.education;
  const nextCertifications = includeOther
    ? [
        ...existing.certifications,
        ...preview.newCertifications.map((name) => ({
          id: createCareerId("crt"),
          name,
          issuer: "",
          date: "",
          provenance: prov,
        })),
      ]
    : existing.certifications;
  const nextProjects = includeOther
    ? [...existing.projects, ...preview.newProjects]
    : existing.projects;
  const nextTargetRoles =
    preview.targetRoleCandidate && !existing.targetRoles.includes(preview.targetRoleCandidate)
      ? [preview.targetRoleCandidate, ...existing.targetRoles]
      : existing.targetRoles;

  const nextDocs = [
    preview.sourceDocument,
    ...existing.sourceDocuments.filter(
      (doc) =>
        !(preview.sourceDocument.sha256 && doc.sha256 === preview.sourceDocument.sha256) &&
        !(
          preview.sourceDocument.storedFileId &&
          doc.storedFileId === preview.sourceDocument.storedFileId
        ),
    ),
  ].slice(0, 15);

  if (isMasterProfile(existing)) {
    const importedPubCerts: MasterCertification[] = includeOther
      ? preview.newPublications.map((title) => ({
          id: createCareerId("crt"),
          name: title,
          issuer: "Publication / Award",
          date: "",
          provenance: prov,
        }))
      : [];
    const nextLanguages: MasterLanguage[] = includeOther
      ? [
          ...existing.languages,
          ...preview.newLanguages.map((name) => ({
            id: createCareerId("lang"),
            name,
            proficiency: "proficient",
            provenance: prov,
          })),
        ]
      : existing.languages;

    const assembled: MasterProfile = normalizeMasterProfile({
      ...existing,
      updatedAt: now,
      identity: nextIdentity,
      summaries: nextSummaries,
      ...(nextProfSummary ? { professionalSummary: nextProfSummary } : {}),
      experience: nextExperience,
      skills: nextSkills,
      education: nextEducation,
      certifications: [...nextCertifications, ...importedPubCerts],
      projects: nextProjects,
      languages: nextLanguages,
      targetRoles: nextTargetRoles,
      sourceDocuments: nextDocs,
    });

    const extraMarkdownSections =
      includeOther && preview.additionalSections && preview.additionalSections.length > 0
        ? preview.additionalSections
            .filter((s) => s.heading.trim() && s.content.trim())
            .map((s) => `## ${s.heading.trim()}\n\n${s.content.trim()}`)
            .join("\n\n")
        : "";

    if (
      options?.createMasterVersion !== false &&
      !assembled.cvDrafts.some((v) => v.kind === "master" && v.status !== "archived")
    ) {
      const baseMasterMd = composeMasterResumeMarkdown(assembled);
      const masterMd = [baseMasterMd, extraMarkdownSections].filter(Boolean).join("\n\n").trim();
      if (masterMd.trim()) {
        assembled.cvDrafts = [
          createResumeVersion(
            {
              name: `Master CV (${preview.sourceDocument.fileName})`,
              kind: "master",
              targetRole: assembled.identity.headline || assembled.targetRoles[0] || "General",
              company: "",
              status: "ready",
              contentMarkdown: masterMd,
            },
            now,
          ),
          ...assembled.cvDrafts,
        ];
      }
    }

    assertCareerProfileNoSecrets(assembled);
    return assembled;
  }

  const nextPublications = includeOther
    ? [
        ...existing.publicationsAndAwards,
        ...preview.newPublications.map((title) => ({
          id: createCareerId("pub"),
          title,
          venueOrIssuer: "",
          date: "",
          url: "",
          provenance: prov,
        })),
      ]
    : existing.publicationsAndAwards;
  const nextLanguages = includeOther
    ? [...existing.languages, ...preview.newLanguages]
    : existing.languages;

  const assembled: CareerProfile = normalizeCareerProfile({
    ...existing,
    updatedAt: now,
    identity: nextIdentity,
    summaries: nextSummaries,
    experience: nextExperience,
    skills: nextSkills,
    education: nextEducation,
    certifications: nextCertifications,
    projects: nextProjects,
    publicationsAndAwards: nextPublications,
    languages: nextLanguages,
    targetRoles: nextTargetRoles,
    sourceDocuments: nextDocs,
  });

  if (
    options?.createMasterVersion !== false &&
    !assembled.resumeVersions.some((v) => v.kind === "master" && v.status !== "archived")
  ) {
    const masterMd = composeMasterResumeMarkdown(assembled);
    if (masterMd.trim()) {
      assembled.resumeVersions = [
        createResumeVersion(
          {
            name: `Master CV (${preview.sourceDocument.fileName})`,
            kind: "master",
            targetRole: assembled.identity.headline || assembled.targetRoles[0] || "General",
            company: "",
            status: "ready",
            contentMarkdown: masterMd,
          },
          now,
        ),
        ...assembled.resumeVersions,
      ];
    }
  }

  assertCareerProfileNoSecrets(assembled);
  return assembled;
}

/**
 * Adds a pending career memory suggestion with automatic duplicate and conflict detection.
 * Never activates a suggestion in AI prompts until the user explicitly approves it.
 */
export function proposeCareerMemorySuggestion(
  profile: CareerProfile,
  input: {
    category: CareerSuggestionCategory;
    title: string;
    content: string;
    sourceType: CareerSourceType;
    sourceLabel: string;
    needsEstimateFlag?: boolean;
  },
): { profile: CareerProfile; suggestion: CareerMemorySuggestion | null };
export function proposeCareerMemorySuggestion(
  profile: MasterProfile,
  input: {
    category: CareerSuggestionCategory;
    title: string;
    content: string;
    sourceType: CareerSourceType;
    sourceLabel: string;
    needsEstimateFlag?: boolean;
  },
): { profile: MasterProfile; suggestion: CareerMemorySuggestion | null };
export function proposeCareerMemorySuggestion(
  profile: CareerProfileUnion,
  input: {
    category: CareerSuggestionCategory;
    title: string;
    content: string;
    sourceType: CareerSourceType;
    sourceLabel: string;
    needsEstimateFlag?: boolean;
  },
): { profile: CareerProfileUnion; suggestion: CareerMemorySuggestion | null };
export function proposeCareerMemorySuggestion(
  profile: CareerProfileUnion,
  input: {
    category: CareerSuggestionCategory;
    title: string;
    content: string;
    sourceType: CareerSourceType;
    sourceLabel: string;
    needsEstimateFlag?: boolean;
  },
): { profile: CareerProfileUnion; suggestion: CareerMemorySuggestion | null } {
  const cleanContent = input.content.trim().slice(0, 1_500);
  if (!cleanContent || looksLikeSecretValue(cleanContent)) {
    return { profile, suggestion: null };
  }

  const normNew = normalizeCmp(cleanContent);
  const normTitle = normalizeCmp(input.title);
  const existingPending = profile.pendingSuggestions ?? [];

  // Check existing pending queue for exact duplicates
  if (existingPending.some((s) => normalizeCmp(s.content) === normNew)) {
    return { profile, suggestion: null };
  }

  // Check confirmed career facts, achievements, or v2 summaries for duplicate / potential conflict
  let duplicateOfId: string | undefined;
  let duplicateSummary: string | undefined;
  let conflictWithId: string | undefined;
  let conflictSummary: string | undefined;

  if (isCareerProfile(profile)) {
    for (const fact of profile.careerFacts) {
      const normFact = normalizeCmp(fact.text);
      if (normFact === normNew) {
        duplicateOfId = fact.id;
        duplicateSummary = fact.text.slice(0, 140);
        break;
      }
      if (normTitle && normalizeCmp(fact.label) === normTitle) {
        conflictWithId = fact.id;
        conflictSummary = `${fact.label}: ${fact.text.slice(0, 120)}`;
      }
    }

    if (!duplicateOfId) {
      for (const ach of profile.achievements) {
        const combined = `${ach.title} ${ach.impact}`;
        if (normalizeCmp(combined) === normNew || normalizeCmp(ach.impact) === normNew) {
          duplicateOfId = ach.id;
          duplicateSummary = ach.impact.slice(0, 140);
          break;
        }
        if (normTitle && normalizeCmp(ach.title) === normTitle && normalizeCmp(ach.impact) !== normNew) {
          conflictWithId = ach.id;
          conflictSummary = `${ach.title}: ${ach.impact.slice(0, 120)}`;
        }
      }
    }
  } else {
    for (const sum of profile.summaries) {
      const normSum = normalizeCmp(sum.text);
      if (normSum === normNew) {
        duplicateOfId = sum.id;
        duplicateSummary = sum.text.slice(0, 140);
        break;
      }
      if (normTitle && normalizeCmp(sum.label) === normTitle && normSum !== normNew) {
        conflictWithId = sum.id;
        conflictSummary = `${sum.label}: ${sum.text.slice(0, 120)}`;
      }
    }
  }

  if (!duplicateOfId && input.category === "skill") {
    const existingSkill = profile.skills.find((s) => normalizeCmp(s.name) === normNew);
    if (existingSkill) {
      duplicateOfId = existingSkill.id;
      duplicateSummary = existingSkill.name;
    }
  }

  const suggestion: CareerMemorySuggestion = {
    id: createCareerId("sug"),
    category: input.category,
    title: input.title.trim().slice(0, 180) || "Suggested career detail",
    content: cleanContent,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel.trim().slice(0, 140) || "Session conversation",
    createdAt: Date.now(),
    duplicateOfId,
    duplicateSummary,
    conflictWithId,
    conflictSummary,
    needsEstimateFlag: input.needsEstimateFlag,
  };

  return {
    profile: {
      ...profile,
      updatedAt: Date.now(),
      pendingSuggestions: [suggestion, ...existingPending].slice(0, 40),
    },
    suggestion,
  };
}

/**
 * Approves (optionally with edited text / estimate flag / overwrite-conflict choice) or rejects
 * a pending `CareerMemorySuggestion`, stamping verification provenance cleanly.
 */
export function reviewCareerMemorySuggestion(
  profile: CareerProfile,
  suggestionId: string,
  decision: "approve" | "reject",
  opts?: {
    editedTitle?: string;
    editedContent?: string;
    isEstimate?: boolean;
    replaceConflict?: boolean;
    includeInAiContext?: boolean;
  },
): CareerProfile;
export function reviewCareerMemorySuggestion(
  profile: MasterProfile,
  suggestionId: string,
  decision: "approve" | "reject",
  opts?: {
    editedTitle?: string;
    editedContent?: string;
    isEstimate?: boolean;
    replaceConflict?: boolean;
    includeInAiContext?: boolean;
  },
): MasterProfile;
export function reviewCareerMemorySuggestion(
  profile: CareerProfileUnion,
  suggestionId: string,
  decision: "approve" | "reject",
  opts?: {
    editedTitle?: string;
    editedContent?: string;
    isEstimate?: boolean;
    replaceConflict?: boolean;
    includeInAiContext?: boolean;
  },
): CareerProfileUnion;
export function reviewCareerMemorySuggestion(
  profile: CareerProfileUnion,
  suggestionId: string,
  decision: "approve" | "reject",
  opts?: {
    editedTitle?: string;
    editedContent?: string;
    isEstimate?: boolean;
    replaceConflict?: boolean;
    includeInAiContext?: boolean;
  },
): CareerProfileUnion {
  const existingPending = profile.pendingSuggestions ?? [];
  const idx = existingPending.findIndex((s) => s.id === suggestionId);
  if (idx < 0) return profile;

  const suggestion = existingPending[idx];
  const remaining = existingPending.filter((s) => s.id !== suggestionId);
  const now = Date.now();

  if (decision === "reject") {
    return {
      ...profile,
      updatedAt: now,
      pendingSuggestions: remaining,
    };
  }

  const title = (opts?.editedTitle ?? suggestion.title).trim().slice(0, 180) || "Confirmed fact";
  const content = (opts?.editedContent ?? suggestion.content).trim().slice(0, 1_500);
  if (!content || looksLikeSecretValue(content)) {
    throw new Error("Approved career fact cannot contain API keys or credentials.");
  }

  const verification: CareerVerificationState = opts?.isEstimate
    ? "user-estimate"
    : "user-confirmed";
  const prov = createProvenance(
    {
      sourceType: suggestion.sourceType,
      sourceLabel: suggestion.sourceLabel,
      addedAt: suggestion.createdAt,
      updatedAt: now,
      lastConfirmedAt: now,
      verification,
      includeInAiContext: opts?.includeInAiContext ?? true,
    },
    now,
  );

  if (isMasterProfile(profile)) {
    let nextSkills = [...profile.skills];
    let nextSummaries = [...profile.summaries];

    if (suggestion.category === "skill") {
      const item: MasterSkill = {
        id: createCareerId("skl"),
        name: content.slice(0, 100),
        category: "Confirmed",
        proficiency: "proficient",
        evidence: suggestion.sourceLabel,
        provenance: prov,
      };
      if (!nextSkills.some((s) => normalizeCmp(s.name) === normalizeCmp(item.name))) {
        nextSkills = [item, ...nextSkills];
      }
    } else {
      const item: MasterSummary = {
        id:
          opts?.replaceConflict && suggestion.conflictWithId
            ? suggestion.conflictWithId
            : createCareerId(suggestion.category === "achievement" ? "ach" : "fct"),
        label: title.slice(0, 100) || (suggestion.category === "achievement" ? "Achievement" : "Confirmed fact"),
        text: content,
        provenance: prov,
      };
      if (opts?.replaceConflict && suggestion.conflictWithId && nextSummaries.some((s) => s.id === suggestion.conflictWithId)) {
        nextSummaries = nextSummaries.map((s) => (s.id === suggestion.conflictWithId ? item : s));
      } else {
        nextSummaries = [item, ...nextSummaries];
      }
    }

    let nextIdentity = profile.identity;
    let nextTargetRoles = [...profile.targetRoles];
    if (
      suggestion.sourceLabel === "settings.profile.role" ||
      suggestion.sourceLabel === "settings.context.role"
    ) {
      const cleanedRole = content
        .replace(/^Legacy role from [^:]+:\s*/i, "")
        .trim()
        .slice(0, 240);
      if (cleanedRole) {
        if (!nextIdentity.headline.trim()) {
          nextIdentity = { ...nextIdentity, headline: cleanedRole };
        }
        const roleKey = normalizeCmp(cleanedRole);
        if (roleKey && !nextTargetRoles.some((r) => normalizeCmp(r) === roleKey)) {
          nextTargetRoles = [cleanedRole.slice(0, 120), ...nextTargetRoles].slice(0, 20);
        }
      }
    }

    return normalizeMasterProfile({
      ...profile,
      updatedAt: now,
      identity: nextIdentity,
      targetRoles: nextTargetRoles,
      skills: nextSkills,
      summaries: nextSummaries,
      pendingSuggestions: remaining,
    });
  }

  let nextAchievements = [...profile.achievements];
  let nextSkills = [...profile.skills];
  let nextFacts = [...profile.careerFacts];

  if (suggestion.category === "achievement") {
    const item: CareerAchievementItem = {
      id: opts?.replaceConflict && suggestion.conflictWithId ? suggestion.conflictWithId : createCareerId("ach"),
      title,
      impact: content,
      metric: "",
      isEstimate: Boolean(opts?.isEstimate),
      provenance: prov,
    };
    if (opts?.replaceConflict && suggestion.conflictWithId) {
      nextAchievements = nextAchievements.map((a) => (a.id === suggestion.conflictWithId ? item : a));
    } else {
      nextAchievements = [item, ...nextAchievements];
    }
  } else if (suggestion.category === "skill") {
    const item: CareerSkillItem = {
      id: createCareerId("skl"),
      name: content.slice(0, 100),
      category: "Confirmed",
      proficiency: "proficient",
      evidence: suggestion.sourceLabel,
      provenance: prov,
    };
    if (!nextSkills.some((s) => normalizeCmp(s.name) === normalizeCmp(item.name))) {
      nextSkills = [item, ...nextSkills];
    }
  } else {
    const item: CareerTextItem = {
      id: opts?.replaceConflict && suggestion.conflictWithId ? suggestion.conflictWithId : createCareerId("fct"),
      label: title.slice(0, 120),
      text: content,
      provenance: prov,
    };
    if (opts?.replaceConflict && suggestion.conflictWithId) {
      nextFacts = nextFacts.map((f) => (f.id === suggestion.conflictWithId ? item : f));
    } else {
      nextFacts = [item, ...nextFacts];
    }
  }

  return normalizeCareerProfile({
    ...profile,
    updatedAt: now,
    achievements: nextAchievements,
    skills: nextSkills,
    careerFacts: nextFacts,
    pendingSuggestions: remaining,
  });
}

/**
 * @deprecated Persistent career data lives in MasterProfile / Career Memory.
 * Retained only for test/backward-compatibility; preserves non-career personal notes without overwriting them.
 */
export function careerProfileToUserProfileDraft(
  career: CareerProfileUnion,
  existingProfile: UserProfile,
): UserProfile {
  const confirmedExp = career.experience
    .filter((e) => e.provenance.verification !== "ai-suggested")
    .slice(0, 6)
    .map((e) => {
      const dates = [e.startDate, e.current ? "Present" : e.endDate].filter(Boolean).join(" - ");
      const head = [e.role, e.company ? `@ ${e.company}` : "", dates ? `(${dates})` : ""]
        .filter(Boolean)
        .join(" ");
      const bullets = e.bullets
        .filter((b) => b.provenance.verification !== "ai-suggested")
        .slice(0, 4)
        .map((b) => `- ${b.text}`);
      return [head, ...bullets].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n\n");

  const masterSummaryText =
    isMasterProfile(career) &&
    career.professionalSummary &&
    career.professionalSummary.state !== "ai-draft" &&
    career.professionalSummary.includeInAiContext
      ? career.professionalSummary.text
      : "";
  const topSummary =
    masterSummaryText ||
    career.summaries.find((s) => s.provenance.verification !== "ai-suggested")?.text ||
    "";
  const background = [topSummary, confirmedExp]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, PROFILE_FIELD_LIMITS.background);

  const skills = career.skills
    .filter((s) => s.provenance.verification !== "ai-suggested")
    .map((s) => s.name)
    .join(", ")
    .slice(0, PROFILE_FIELD_LIMITS.skills);

  const currentRole = career.experience.find((e) => e.current);
  const ongoingContext = [
    currentRole ? `Current role: ${currentRole.role} @ ${currentRole.company}` : "",
    career.targetRoles.length > 0 ? `Target roles: ${career.targetRoles.slice(0, 3).join(", ")}` : "",
    career.identity.targetCountry ? `Target market: ${career.identity.targetCountry}` : "",
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, PROFILE_FIELD_LIMITS.ongoingContext);

  return normalizeUserProfile({
    ...existingProfile,
    role: (career.identity.headline || career.targetRoles[0] || existingProfile.role).slice(
      0,
      PROFILE_FIELD_LIMITS.role,
    ),
    background: background || existingProfile.background,
    skills: skills || existingProfile.skills,
    ongoingContext: ongoingContext || existingProfile.ongoingContext,
    notes: existingProfile.notes,
  });
}

/** Composes a clean, ATS-friendly Master Resume Markdown string from verified career records (v1 or v2). */
export function composeMasterResumeMarkdown(career: CareerProfileUnion): string {
  const lines: string[] = [];
  if (career.identity.fullName) lines.push(`# ${career.identity.fullName}`);
  if (career.identity.headline) lines.push(`**${career.identity.headline}**`);
  if (career.identity.location || career.identity.targetCountry) {
    lines.push(career.identity.location || career.identity.targetCountry);
  }
  const formattedLinks = career.identity.links
    .filter((l) => l.url.trim())
    .map((l) => `[${l.label.trim() || "Portfolio"}](${l.url.trim()})`);
  if (formattedLinks.length > 0) lines.push(formattedLinks.join(" | "));

  const masterProfSummaryText =
    isMasterProfile(career) &&
    career.professionalSummary &&
    career.professionalSummary.state !== "ai-draft"
      ? career.professionalSummary.text
      : "";
  const summary =
    masterProfSummaryText ||
    career.summaries.find((s) => s.provenance.verification !== "ai-suggested")?.text ||
    "";
  if (summary) {
    lines.push("", "## Summary", "", summary);
  }

  const confirmedSkills = career.skills.filter((s) => s.provenance.verification !== "ai-suggested");
  if (confirmedSkills.length > 0) {
    lines.push("", "## Skills", "", confirmedSkills.map((s) => s.name).join(" • "));
  }

  const confirmedExp = career.experience.filter(
    (e) => e.provenance.verification !== "ai-suggested",
  );
  if (confirmedExp.length > 0) {
    lines.push("", "## Experience");
    for (const exp of confirmedExp) {
      const dates = [exp.startDate, exp.current ? "Present" : exp.endDate]
        .filter(Boolean)
        .join(" – ");
      const header = [
        `### ${exp.role || "Role"}`,
        exp.company ? `— ${exp.company}` : "",
        dates ? `(${dates})` : "",
      ]
        .filter(Boolean)
        .join(" ");
      lines.push("", header);
      if (exp.summary) lines.push(exp.summary);
      for (const bul of exp.bullets.filter((b) => b.provenance.verification !== "ai-suggested")) {
        lines.push(`- ${bul.text}`);
      }
    }
  }

  if (isCareerProfile(career) && career.achievements.length > 0) {
    lines.push("", "## Verified Achievements");
    for (const a of career.achievements.filter((x) => x.provenance.verification !== "ai-suggested")) {
      lines.push(`- ${a.title ? `**${a.title}:** ` : ""}${a.impact}${a.isEstimate ? " [Estimate]" : ""}`);
    }
  } else if (career.verifiedMetrics.length > 0) {
    const confirmedMetrics = career.verifiedMetrics.filter(
      (m) => m.provenance.verification !== "ai-suggested",
    );
    if (confirmedMetrics.length > 0) {
      lines.push("", "## Key Metrics");
      for (const m of confirmedMetrics) {
        lines.push(
          `- **${m.label}:** ${m.value}${m.unit ? ` ${m.unit}` : ""}${m.timeframe ? ` (${m.timeframe})` : ""}${m.isEstimate ? " [Estimate]" : ""}`,
        );
      }
    }
  }

  const confirmedProjects = career.projects.filter(
    (p) => p.provenance.verification !== "ai-suggested",
  );
  if (confirmedProjects.length > 0) {
    lines.push("", "## Projects");
    for (const p of confirmedProjects) {
      lines.push(`- **${p.name}**${p.description ? `: ${p.description}` : ""}${p.url ? ` (${p.url})` : ""}`);
    }
  }

  const confirmedEducation = career.education.filter(
    (e) => e.provenance.verification !== "ai-suggested",
  );
  if (confirmedEducation.length > 0) {
    lines.push("", "## Education");
    for (const e of confirmedEducation) {
      lines.push(`- ${[e.degree, e.institution, e.dateRange].filter(Boolean).join(" — ")}`);
    }
  }

  const confirmedCertifications = career.certifications.filter(
    (c) => c.provenance.verification !== "ai-suggested",
  );
  if (confirmedCertifications.length > 0) {
    lines.push("", "## Certifications");
    for (const c of confirmedCertifications) {
      lines.push(`- ${[c.name, c.issuer, c.date].filter(Boolean).join(" — ")}`);
    }
  }

  if (isCareerProfile(career) && career.publicationsAndAwards.length > 0) {
    const confirmedPubs = career.publicationsAndAwards.filter(
      (pub) => pub.provenance.verification !== "ai-suggested",
    );
    if (confirmedPubs.length > 0) {
      lines.push("", "## Publications & Awards");
      for (const pub of confirmedPubs) {
        lines.push(`- ${[pub.title, pub.venueOrIssuer, pub.date].filter(Boolean).join(" — ")}`);
      }
    }
  }

  const confirmedLanguages = career.languages.filter(
    (l) => typeof l === "string" || l.provenance.verification !== "ai-suggested",
  );
  if (confirmedLanguages.length > 0) {
    lines.push(
      "",
      "## Languages",
      "",
      confirmedLanguages.map((l) => (typeof l === "string" ? l : l.name)).filter(Boolean).join(", "),
    );
  }

  return lines.join("\n").trim();
}

/** Creates a new `ResumeVersion` with its initial history snapshot. */
export function createResumeVersion(
  input: {
    name: string;
    kind: ResumeVersionKind;
    specialty?: ResumeSpecialtyKind;
    targetRole: string;
    company?: string;
    jobAnalysisId?: string;
    sourceVersionId?: string;
    sourceVersionUpdatedAt?: number;
    sourceDocumentId?: string;
    sourceDocumentName?: string;
    reviewStatus?: "unreviewed" | "reviewed";
    jobDescription?: string;
    targetCountryOrMarket?: string;
    status?: ResumeVersionStatus;
    contentMarkdown: string;
    note?: string;
  },
  now = Date.now(),
): ResumeVersion {
  const id = createCareerId("res");
  return {
    id,
    name: input.name.trim().slice(0, 140) || "Untitled Resume",
    kind: input.kind,
    specialty: input.specialty,
    targetRole: input.targetRole.trim().slice(0, 180),
    company: (input.company ?? "").trim().slice(0, 160),
    jobAnalysisId: input.jobAnalysisId,
    ...(input.sourceVersionId ? { sourceVersionId: input.sourceVersionId } : {}),
    ...(input.sourceVersionUpdatedAt !== undefined
      ? { sourceVersionUpdatedAt: input.sourceVersionUpdatedAt }
      : {}),
    ...(input.sourceDocumentId ? { sourceDocumentId: input.sourceDocumentId } : {}),
    ...(input.sourceDocumentName ? { sourceDocumentName: input.sourceDocumentName.slice(0, 200) } : {}),
    ...(input.reviewStatus ? { reviewStatus: input.reviewStatus } : {}),
    ...(input.jobDescription ? { jobDescription: input.jobDescription.slice(0, 30_000) } : {}),
    ...(input.targetCountryOrMarket
      ? { targetCountryOrMarket: input.targetCountryOrMarket.slice(0, 120) }
      : {}),
    status: input.status ?? "draft",
    contentMarkdown: input.contentMarkdown.slice(0, 60_000),
    createdAt: now,
    updatedAt: now,
    changeHistory: [
      {
        id: createCareerId("snap"),
        savedAt: now,
        note: input.note?.trim().slice(0, 200) || "Initial version",
        contentMarkdown: input.contentMarkdown.slice(0, 60_000),
      },
    ],
  };
}

/** Updates a `ResumeVersion` cleanly without overwriting earlier history snapshots. */
export function updateResumeVersionWithHistory(
  version: ResumeVersion,
  nextMarkdown: string,
  note = "Updated draft",
): ResumeVersion {
  const now = Date.now();
  const bounded = nextMarkdown.slice(0, 60_000);
  const unchanged = version.contentMarkdown === bounded;
  const history = unchanged
    ? version.changeHistory
    : [
        ...version.changeHistory.slice(-14),
        {
          id: createCareerId("snap"),
          savedAt: now,
          note: note.trim().slice(0, 200) || "Edited",
          contentMarkdown: bounded,
        },
      ];
  return {
    ...version,
    contentMarkdown: bounded,
    updatedAt: now,
    changeHistory: history,
  };
}

export function archiveResumeVersion(version: ResumeVersion): ResumeVersion {
  const now = Date.now();
  return {
    ...version,
    status: "archived",
    archivedAt: now,
    updatedAt: now,
  };
}

export function restoreResumeVersion(version: ResumeVersion): ResumeVersion {
  return {
    ...version,
    status: version.kind === "master" ? "ready" : "draft",
    archivedAt: undefined,
    updatedAt: Date.now(),
  };
}

/** Simple LCS-based line diff helper for before-and-after comparison. */
export function diffTextLines(before: string, after: string): TextDiffLine[] {
  const a = before.replace(/\r\n?/g, "\n").split("\n").slice(0, 350);
  const b = after.replace(/\r\n?/g, "\n").split("\n").slice(0, 350);
  const m = a.length;
  const n = b.length;

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? 1 + dp[i + 1][j + 1]
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: TextDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "removed", text: a[i] });
      i++;
    } else {
      out.push({ type: "added", text: b[j] });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: "removed", text: a[i++] });
  }
  while (j < n) {
    out.push({ type: "added", text: b[j++] });
  }
  return out;
}

export function exportCareerProfileJson(profile: CareerProfileUnion): string {
  return JSON.stringify(profile, null, 2);
}

export function parseCareerProfileJson(rawJson: string): CareerProfileUnion {
  if (rawJson.length > MAX_CAREER_JSON_BYTES) {
    throw new Error("Career backup file exceeds the 8 MB import limit.");
  }
  const parsed: unknown = JSON.parse(rawJson);
  if (!isPlainRecord(parsed)) {
    throw new Error("Invalid Career Profile backup format.");
  }
  assertRawCareerPayloadWithinLimit(parsed, MAX_CAREER_JSON_BYTES);
  // Try v1 validation first, then v2
  try {
    validateCareerRecordShape(parsed, { requireFullSchema: false });
  } catch {
    // If v1 validation fails, try v2
    if (!validateMasterProfile(parsed)) {
      throw new Error("Invalid Career Profile backup format.");
    }
  }
  assertCareerProfileNoSecrets(parsed);
  return migrateCareerProfile(parsed);
}
