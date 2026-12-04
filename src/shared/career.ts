import type { ParsedCvStructure, CvDocumentFormat } from "./cvImport";
import {
  looksLikeSecretValue,
  normalizeUserProfile,
  PROFILE_FIELD_LIMITS,
} from "./profile";
import type { PersonaId, UserProfile } from "./types";

export const CAREER_SCHEMA_VERSION = 1;
export const MAX_CAREER_JSON_BYTES = 8 * 1024 * 1024; // 8 MB backup/storage bound

export type CareerSourceType = "cv-import" | "manual" | "conversation" | "ai-draft";
export type CareerVerificationState = "user-confirmed" | "user-estimate" | "ai-suggested";

export interface CareerProvenance {
  sourceType: CareerSourceType;
  sourceLabel: string;
  addedAt: number;
  updatedAt: number;
  lastConfirmedAt?: number;
  verification: CareerVerificationState;
  includeInAiContext: boolean;
}

export interface CareerLink {
  id: string;
  label: string;
  url: string;
}

export interface CareerIdentity {
  fullName: string;
  headline: string;
  location: string;
  targetCountry: string;
  targetRegions: string[];
  workPreferences: string;
  links: CareerLink[];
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

export type CareerImportResolution = "add" | "replace" | "skip";

export interface CareerImportPreview {
  sourceDocument: CareerSourceDocument;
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
      lecture: false,
    },
    maxContextTokens: 600,
    allowExternalAiProcessing: false,
  };
}

export function createProvenance(
  partial?: Partial<CareerProvenance>,
  now = Date.now(),
): CareerProvenance {
  const verification: CareerVerificationState =
    partial?.verification === "user-estimate" || partial?.verification === "ai-suggested"
      ? partial.verification
      : "user-confirmed";
  return {
    sourceType: partial?.sourceType ?? "manual",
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
  };
}

export function createEmptyCareerProfile(): CareerProfile {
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

function str(v: unknown, maxLen: number): string {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, maxLen);
}

function strList(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string" && item.trim()) {
      out.push(item.trim().slice(0, maxLen));
      if (out.length >= maxItems) break;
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
      createdAt: num(m.createdAt, now),
      updatedAt: num(m.updatedAt, now),
    }));

  const pendingSuggestions: CareerMemorySuggestion[] = (
    Array.isArray(input.pendingSuggestions) ? input.pendingSuggestions : []
  )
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
      Math.min(1800, Math.round(num(csRaw.maxContextTokens, defaults.maxContextTokens))),
    ),
    allowExternalAiProcessing:
      typeof csRaw.allowExternalAiProcessing === "boolean"
        ? csRaw.allowExternalAiProcessing
        : defaults.allowExternalAiProcessing,
  };

  return {
    schemaVersion: CAREER_SCHEMA_VERSION,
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

export function migrateCareerProfile(raw: unknown): CareerProfile {
  return normalizeCareerProfile(raw);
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
  const parts = clean.split(/\s*(?:-|–|—|to)\s*/i).filter(Boolean);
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
  existing: CareerProfile,
): CareerImportPreview {
  const now = Date.now();
  const warnings: string[] = [];
  const docRecord: CareerSourceDocument = {
    id: createCareerId("doc"),
    ...sourceDoc,
    excerpt: sourceDoc.excerpt.slice(0, 24_000),
  };

  const identityChanges: Partial<CareerIdentity> = {};
  if (parsed.fullName && parsed.fullName !== existing.identity.fullName) {
    identityChanges.fullName = parsed.fullName;
  }
  if (parsed.headline && parsed.headline !== existing.identity.headline) {
    identityChanges.headline = parsed.headline;
  }
  if (parsed.location && parsed.location !== existing.identity.location) {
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

  const existingSummary = existing.summaries[0]?.text ?? "";
  const summaryCandidate =
    parsed.summary && normalizeCmp(parsed.summary) !== normalizeCmp(existingSummary)
      ? parsed.summary
      : "";
  const summaryConflict = summaryCandidate && existingSummary ? existingSummary : null;

  const newExperience: CareerExperienceItem[] = [];
  const conflictingExperience: CareerImportPreview["conflictingExperience"] = [];
  for (const exp of parsed.experience) {
    const dates = splitDateRangeParts(exp.dateRange);
    const item: CareerExperienceItem = {
      id: createCareerId("exp"),
      role: exp.title,
      company: exp.company,
      location: exp.location,
      startDate: dates.startDate,
      endDate: dates.endDate,
      current: dates.current,
      summary: "",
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
  const newSkills: CareerSkillItem[] = [];
  let duplicateSkillsCount = 0;
  for (const name of parsed.skills) {
    if (existingSkillKeys.has(normalizeCmp(name))) {
      duplicateSkillsCount += 1;
      continue;
    }
    existingSkillKeys.add(normalizeCmp(name));
    newSkills.push({
      id: createCareerId("skl"),
      name,
      category: "Extracted",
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

  const existingPubKeys = new Set(
    existing.publicationsAndAwards.map((p) => normalizeCmp(p.title)),
  );
  const newPublications = parsed.publicationsAndAwards.filter(
    (p) => !existingPubKeys.has(normalizeCmp(p)),
  );

  const existingLangKeys = new Set(existing.languages.map(normalizeCmp));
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
    warnings.push("Summary differs from your currently saved summary; review before overwriting.");
  }

  return {
    sourceDocument: docRecord,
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
): CareerProfile {
  const now = Date.now();
  const prov = createProvenance(
    {
      sourceType: "cv-import",
      sourceLabel: `CV import: ${preview.sourceDocument.fileName}`,
      verification: "user-confirmed",
      includeInAiContext: true,
    },
    now,
  );

  const nextIdentity: CareerIdentity =
    options?.applyIdentity !== false
      ? {
          ...existing.identity,
          ...preview.identityChanges,
          links: preview.identityChanges.links ?? existing.identity.links,
        }
      : existing.identity;

  let nextSummaries = [...existing.summaries];
  const summaryRes = options?.summaryResolution ?? (preview.summaryConflict ? "skip" : "add");
  if (preview.summaryCandidate && summaryRes !== "skip") {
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
  const nextTargetRoles =
    preview.targetRoleCandidate && !existing.targetRoles.includes(preview.targetRoleCandidate)
      ? [preview.targetRoleCandidate, ...existing.targetRoles]
      : existing.targetRoles;

  const nextDocs = [preview.sourceDocument, ...existing.sourceDocuments].slice(0, 15);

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
): { profile: CareerProfile; suggestion: CareerMemorySuggestion | null } {
  const cleanContent = input.content.trim().slice(0, 1_500);
  if (!cleanContent || looksLikeSecretValue(cleanContent)) {
    return { profile, suggestion: null };
  }

  const normNew = normalizeCmp(cleanContent);
  const normTitle = normalizeCmp(input.title);

  // Check existing pending queue for exact duplicates
  if (profile.pendingSuggestions.some((s) => normalizeCmp(s.content) === normNew)) {
    return { profile, suggestion: null };
  }

  // Check confirmed career facts & achievements for duplicate / potential conflict
  let duplicateOfId: string | undefined;
  let duplicateSummary: string | undefined;
  let conflictWithId: string | undefined;
  let conflictSummary: string | undefined;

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
      pendingSuggestions: [suggestion, ...profile.pendingSuggestions].slice(0, 40),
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
): CareerProfile {
  const idx = profile.pendingSuggestions.findIndex((s) => s.id === suggestionId);
  if (idx < 0) return profile;

  const suggestion = profile.pendingSuggestions[idx];
  const remaining = profile.pendingSuggestions.filter((s) => s.id !== suggestionId);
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

/** Projects verified `CareerProfile` records into a concise Persistent `UserProfile` draft. */
export function careerProfileToUserProfileDraft(
  career: CareerProfile,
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

  const topSummary =
    career.summaries.find((s) => s.provenance.verification !== "ai-suggested")?.text ?? "";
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

  const eduNotes = career.education
    .slice(0, 3)
    .map((e) => [e.degree, e.institution, e.dateRange].filter(Boolean).join(" — "))
    .join("; ");
  const certNotes = career.certifications
    .slice(0, 5)
    .map((c) => c.name)
    .join("; ");
  const notes = [eduNotes ? `Education: ${eduNotes}` : "", certNotes ? `Certifications: ${certNotes}` : ""]
    .filter(Boolean)
    .join("\n")
    .slice(0, PROFILE_FIELD_LIMITS.notes);

  return normalizeUserProfile({
    ...existingProfile,
    role: (career.identity.headline || career.targetRoles[0] || existingProfile.role).slice(
      0,
      PROFILE_FIELD_LIMITS.role,
    ),
    background: background || existingProfile.background,
    skills: skills || existingProfile.skills,
    ongoingContext: ongoingContext || existingProfile.ongoingContext,
    notes: notes || existingProfile.notes,
  });
}

/** Composes a clean, ATS-friendly Master Resume Markdown string from verified career records. */
export function composeMasterResumeMarkdown(career: CareerProfile): string {
  const lines: string[] = [];
  if (career.identity.fullName) lines.push(`# ${career.identity.fullName}`);
  if (career.identity.headline) lines.push(`**${career.identity.headline}**`);
  const metaParts = [
    career.identity.location || career.identity.targetCountry,
    ...career.identity.links.map((l) => `${l.label}: ${l.url}`),
  ].filter(Boolean);
  if (metaParts.length > 0) lines.push(metaParts.join(" | "));

  const summary = career.summaries.find((s) => s.provenance.verification !== "ai-suggested");
  if (summary) {
    lines.push("", "## Summary", "", summary.text);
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

  if (career.achievements.length > 0) {
    lines.push("", "## Verified Achievements");
    for (const a of career.achievements.filter((x) => x.provenance.verification !== "ai-suggested")) {
      lines.push(`- ${a.title ? `**${a.title}:** ` : ""}${a.impact}${a.isEstimate ? " [Estimate]" : ""}`);
    }
  }

  if (career.projects.length > 0) {
    lines.push("", "## Projects");
    for (const p of career.projects) {
      lines.push(`- **${p.name}**${p.description ? `: ${p.description}` : ""}${p.url ? ` (${p.url})` : ""}`);
    }
  }

  if (career.education.length > 0) {
    lines.push("", "## Education");
    for (const e of career.education) {
      lines.push(`- ${[e.degree, e.institution, e.dateRange].filter(Boolean).join(" — ")}`);
    }
  }

  if (career.certifications.length > 0) {
    lines.push("", "## Certifications");
    for (const c of career.certifications) {
      lines.push(`- ${[c.name, c.issuer, c.date].filter(Boolean).join(" — ")}`);
    }
  }

  if (career.publicationsAndAwards.length > 0) {
    lines.push("", "## Publications & Awards");
    for (const pub of career.publicationsAndAwards) {
      lines.push(`- ${[pub.title, pub.venueOrIssuer, pub.date].filter(Boolean).join(" — ")}`);
    }
  }

  if (career.languages.length > 0) {
    lines.push("", "## Languages", "", career.languages.join(", "));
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

export function exportCareerProfileJson(profile: CareerProfile): string {
  return JSON.stringify(profile, null, 2);
}

export function parseCareerProfileJson(rawJson: string): CareerProfile {
  if (rawJson.length > MAX_CAREER_JSON_BYTES) {
    throw new Error("Career backup file exceeds the 8 MB import limit.");
  }
  const parsed: unknown = JSON.parse(rawJson);
  if (!isPlainRecord(parsed)) {
    throw new Error("Invalid Career Profile backup format.");
  }
  assertCareerProfileNoSecrets(parsed);
  return migrateCareerProfile(parsed);
}
