import {
  looksLikeSecretValue,
  normalizeUserProfile,
  PROFILE_FIELD_LIMITS,
  PROFILE_TOTAL_MAX_CHARS,
} from "./profile";
import type { UserProfile } from "./types";

export const MAX_CV_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_CV_EXTRACTED_CHARS = 150_000;
export const SUPPORTED_CV_EXTENSIONS = [".pdf", ".docx", ".txt"] as const;

export type CvDocumentFormat = "pdf" | "docx" | "txt";

export type CvExtractionErrorCode =
  | "unsupported-format"
  | "file-too-large"
  | "empty-file"
  | "malformed-file"
  | "encrypted-pdf"
  | "no-extractable-text"
  | "extraction-failed";

export interface CvExtractionWarning {
  code:
    | "scanned-pdf"
    | "ocr-applied"
    | "truncated-text"
    | "partial-extraction"
    | "secret-stripped"
    | "profile-truncated"
    | "quality-needs-review";
  message: string;
}

export type CvQualityStatus = "ok" | "needs-review" | "poor";

export type CvQualityIssueCode =
  | "replacement-chars"
  | "control-chars"
  | "binary-content"
  | "garbled-unicode"
  | "missing-headings"
  | "duplicate-headings"
  | "broken-bullets"
  | "merged-sections"
  | "malformed-dates"
  | "duplicate-or-truncated-links"
  | "content-loss-short"
  | "scanned-pdf"
  | "duplicated-content"
  | "reading-order-inverted"
  | "skills-prose-contamination"
  | "malformed-experience-entries"
  | "malformed-projects";

export interface CvQualityIssue {
  code: CvQualityIssueCode;
  severity: "warning" | "error";
  title: string;
  detail: string;
}

export interface CvExtractionQualityReport {
  status: CvQualityStatus;
  issues: CvQualityIssue[];
  metrics: {
    charCount: number;
    byteSize?: number;
    pageCount?: number;
    replacementCharCount: number;
    controlCharCount: number;
    puaOrMojibakeCount: number;
    detectedHeadingCount: number;
    duplicateHeadings: string[];
  };
}

export interface DocumentExtractionSuccess {
  ok: true;
  fileName: string;
  format: CvDocumentFormat;
  text: string;
  charCount: number;
  pageCount?: number;
  isLikelyScanned: boolean;
  ocrUsed?: boolean;
  warnings: CvExtractionWarning[];
  qualityReport?: CvExtractionQualityReport;
  stagingId?: string;
  sha256?: string;
  byteSize?: number;
}

export interface DocumentExtractionFailure {
  ok: false;
  fileName: string;
  format: CvDocumentFormat | "unknown";
  errorCode: CvExtractionErrorCode;
  message: string;
  isLikelyScanned?: boolean;
}

export type DocumentExtractionResult = DocumentExtractionSuccess | DocumentExtractionFailure;

export interface CvPickAndExtractResponse {
  cancelled: boolean;
  fileName?: string;
  result?: DocumentExtractionResult;
}

export interface ParsedCvExperience {
  title: string;
  company: string;
  dateRange: string;
  location: string;
  metadata?: string;
  bullets: string[];
  rawHeader: string;
}

export interface ParsedCvEducation {
  institution: string;
  degree: string;
  dateRange: string;
  details: string;
}

export interface ParsedCvProject {
  name: string;
  dateRange?: string;
  description: string;
  technologies: string[];
  url?: string;
}

export interface ParsedCvSkillGroup {
  category: string;
  skills: string[];
}

export interface ParsedCvAdditionalSection {
  heading: string;
  content: string;
}

export interface ParsedCvStructure {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
  summary: string;
  experience: ParsedCvExperience[];
  skills: string[];
  skillGroups?: ParsedCvSkillGroup[];
  education: ParsedCvEducation[];
  certifications: string[];
  projects: ParsedCvProject[];
  publicationsAndAwards: string[];
  languages: string[];
  additionalSections: ParsedCvAdditionalSection[];
  ongoingCue: string;
  detectedSections: string[];
  rawTextLength: number;
}

export type CvProfileFieldKey =
  | "role"
  | "background"
  | "skills"
  | "ongoingContext"
  | "notes";

export type CvFieldStatus = "extracted" | "missing" | "unchanged" | "conflict";
export type CvFieldMergeMode = "replace" | "merge";

export interface CvFieldProposal {
  field: CvProfileFieldKey;
  label: string;
  proposedValue: string;
  currentValue: string;
  status: CvFieldStatus;
  accepted: boolean;
  mergeMode: CvFieldMergeMode;
  secretStripped: boolean;
  truncatedToFit: boolean;
  sourceNotes: string[];
}

export interface CvProfileImportProposal {
  fileName: string;
  format: CvDocumentFormat;
  parsed: ParsedCvStructure;
  fields: Record<CvProfileFieldKey, CvFieldProposal>;
  warnings: CvExtractionWarning[];
  extractedCount: number;
  missingCount: number;
}

export const CV_PROFILE_FIELD_LABELS: Record<CvProfileFieldKey, string> = {
  role: "Role or occupation",
  background: "Professional background",
  skills: "Skills & areas of expertise",
  ongoingContext: "Ongoing professional context",
  notes: "Custom profile notes",
};

const CV_PROFILE_FIELD_ORDER: readonly CvProfileFieldKey[] = [
  "role",
  "background",
  "skills",
  "ongoingContext",
  "notes",
];

/** Determines document format from filename extension or optional MIME type. */
export function detectCvFormat(fileName: string, mimeType?: string): CvDocumentFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".txt")) return "txt";
  const mime = (mimeType ?? "").trim().toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  if (mime === "text/plain") return "txt";
  return null;
}

const SECTION_HEADING_MAP: Array<{ section: string; patterns: RegExp[] }> = [
  {
    section: "summary",
    patterns: [
      /^(?:professional\s+|executive\s+|career\s+)?summary$/i,
      /^(?:career\s+)?(?:profile|overview|objective|about(?:\s+me)?)$/i,
      /^why\s+i(?:'|’)m\s+a\s+(?:strong\s+)?fit\b/i,
    ],
  },
  {
    section: "experience",
    patterns: [
      /^(?:[\w&/,+-]+\s+){0,5}experience$/i,
      /^(?:work|employment|career)\s+history$/i,
      /^(?:positions|appointments)$/i,
    ],
  },
  {
    section: "skills",
    patterns: [
      /^(?:[\w&/,+-]+\s+){0,3}skills(?:\s*(?:&|and)\s*(?:expertise|competencies|tools|technologies))?$/i,
      /^(?:core\s+)?competencies$/i,
      /^(?:tech(?:nical)?\s+stack|technologies|tools(?:\s+&\s+technologies)?)$/i,
      /^areas\s+of\s+expertise$/i,
    ],
  },
  {
    section: "education",
    patterns: [
      /^education(?:\s*(?:&|and)\s*(?:training|qualifications))?$/i,
      /^academic\s+(?:background|qualifications|credentials)$/i,
    ],
  },
  {
    section: "certifications",
    patterns: [
      /^(?:certifications?|licenses?(?:\s*(?:&|and)\s*certifications?)?|accreditations?)$/i,
      /^professional\s+(?:development|credentials)$/i,
    ],
  },
  {
    section: "projects",
    patterns: [
      /^(?:[\w&/,+-]+\s+){0,4}projects$/i,
      /^(?:selected|featured|design|technical|architecture)\s+portfolio$/i,
      /^open\s+source(?:\s+projects)?$/i,
    ],
  },
  {
    section: "publications",
    patterns: [
      /^(?:publications?|papers?|patents?|presentations?|talks)$/i,
      /^(?:honors?|awards?(?:\s*(?:&|and)\s*honors?)?|recognitions?)$/i,
    ],
  },
  {
    section: "languages",
    patterns: [/^languages?$/i],
  },
  {
    section: "links",
    patterns: [
      /^(?:selected\s+)?links$/i,
      /^(?:profile|social|online|contact|portfolio)\s+(?:links|profiles)$/i,
      /^online\s+profiles?$/i,
    ],
  },
];

function cleanHeadingLine(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*\*|\*\*$/g, "")
    .replace(/\s*\([^)]{2,48}\)\s*$/g, "")
    .replace(/[:\-–—_]+$/, "")
    .trim();
}

function classifyHeading(line: string): string | null {
  const trimmed = line.trim();
  // `### ...` is a role/subsection heading, never a top-level CV section heading
  if (trimmed.startsWith("### ")) return null;
  // Contact / key-value URL lines are never section headings
  if (trimmed.includes("|") || /https?:\/\/|linkedin\.com|github\.com|mailto:|@/i.test(trimmed)) {
    return null;
  }
  const cleaned = cleanHeadingLine(line);
  if (!cleaned || cleaned.length > 68 || cleaned.split(/\s+/).length > 8) {
    return null;
  }
  for (const entry of SECTION_HEADING_MAP) {
    if (entry.patterns.some((p) => p.test(cleaned))) {
      return entry.section;
    }
  }
  return null;
}

const KNOWN_SINGLE_WORD_CUSTOM_HEADINGS = new Set([
  "REFERENCES",
  "REFEREES",
  "VOLUNTEERING",
  "INTERESTS",
  "HOBBIES",
  "AFFILIATIONS",
  "ACTIVITIES",
  "COURSEWORK",
]);

function isCustomSectionHeading(
  line: string,
  prevLineBlank: boolean,
  candidateName: string,
  prevLineText?: string,
): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("### ") || isBulletLine(trimmed)) return null;
  if (trimmed.startsWith("## ")) {
    const title = cleanHeadingLine(trimmed);
    return title && title.length <= 72 ? title : null;
  }
  const withoutColon = trimmed.replace(/[:\-–—_]+$/, "").trim();
  if (!withoutColon || withoutColon.length < 4 || withoutColon.length > 64) return null;
  if (/[.!?]$|,$/.test(withoutColon) || /\d/.test(withoutColon)) return null;
  if (withoutColon.includes("@") || /https?:\/\//i.test(withoutColon) || withoutColon.includes("|")) {
    return null;
  }
  if (candidateName && withoutColon.toLowerCase() === candidateName.toLowerCase()) {
    return null;
  }
  const words = withoutColon.split(/\s+/);
  if (words.length > 7) return null;
  const isAllCaps =
    /[A-Z]{3}/.test(withoutColon) &&
    withoutColon === withoutColon.toUpperCase() &&
    (prevLineBlank || Boolean(prevLineText && (words.length >= 2 || isBulletLine(prevLineText))));
  if (!isAllCaps) return null;
  if (words.length === 1) {
    return KNOWN_SINGLE_WORD_CUSTOM_HEADINGS.has(withoutColon) ? withoutColon : null;
  }
  // Ignore tiny 2-word skill labels like "VERSION CONTROL" or "PROGRAMMING LANGUAGES" unless preceded by blank & multi-char non-skill phrase
  if (
    /^(?:VERSION CONTROL|PROGRAMMING LANGUAGES|CLOUD INFRASTRUCTURE|WEB FRAMEWORKS|AI TOOLS|CORE TOOLS)$/i.test(
      withoutColon,
    )
  ) {
    return null;
  }
  return withoutColon;
}

const DATE_RANGE_REGEX =
  /\b(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?|(?:19|20)\d{2})\s*(?:[-–—to]{1,3}|\/)\s*(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}|(?:19|20)\d{2}|Present|Current|Now)\b/i;

const SINGLE_YEAR_SUFFIX_REGEX = /(?:\||—|–|,|\()\s*((?:19|20)\d{2})\s*\)?\s*$/;

function normalizeExtractedLine(line: string): string {
  return line
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function isBulletLine(line: string): boolean {
  return /^(?:[-*•▪◦‣–—]|\d+[.)])\s+/.test(line);
}

function stripBulletPrefix(line: string): string {
  return line.replace(/^(?:[-*•▪◦‣–—]|\d+[.)])\s+/, "").trim();
}

function isPageMarkerLine(line: string): boolean {
  const t = line.trim();
  return /^(?:page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d{1,3})$/i.test(t);
}

/** Joins a wrapped continuation line cleanly onto the previous text, closing hyphenated or slash breaks. */
function joinWrappedText(prev: string, next: string): string {
  const a = prev.trimEnd();
  const b = next.trimStart();
  if (!a) return b;
  if (!b) return a;
  // Rejoin end-of-line word hyphenation (`auto-\nformat` or `4-\nrole` stays hyphenated when modifier)
  if (a.endsWith("/")) {
    return `${a}${b}`;
  }
  // Hyphenated compound split across lines (`auto-` + `format`, `M-` + `Pesa`, `(Final-` + `Year)`) keeps the hyphen, drops the break
  if (/^[A-Za-z(]/.test(b) && /[A-Za-z0-9]-$/.test(a) && !/\s-$/.test(a)) {
    return `${a}${b}`;
  }
  return `${a} ${b}`;
}

/** Splits delimited tokens (`,`, `;`, `•`, `·`, `|`) ONLY outside parentheses, preserving slashes like `Next.js 14/15` & `C/C++`. */
function splitOutsideParens(text: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let parenDepth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
      continue;
    }
    if (parenDepth === 0 && (ch === "," || ch === ";" || ch === "•" || ch === "·" || ch === "|")) {
      const t = current.trim();
      if (t) tokens.push(t);
      current = "";
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) tokens.push(tail);
  return tokens;
}

function looksLikeProseFragment(token: string): boolean {
  const t = token.trim();
  if (!t) return true;
  if (t.length > 78) return true;
  const wordCount = t.split(/\s+/).length;
  if (wordCount >= 7 && /[.!?]$/.test(t)) return true;
  if (
    wordCount >= 5 &&
    /\b(?:seeking|delivering|specializ(?:ing|ed)|architected|designed|engineered|experienc(?:e|ed)\s+in|challenges)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  return false;
}

function parseCategorizedSkillLine(line: string): { category: string; items: string[] } {
  const cleaned = stripBulletPrefix(line).replace(/\*\*(.+?)\*\*/g, "$1").trim();
  let category = "Confirmed";
  let body = cleaned;

  const catMatch = cleaned.match(/^([A-Za-z][A-Za-z0-9 /&+-]{1,36}):\s*(.+)$/);
  if (catMatch && !/^https?$/i.test(catMatch[1])) {
    const rawCat = catMatch[1].trim();
    const isGenericLabel = /^(?:core skills|technical skills|skills|technologies|tech stack)$/i.test(rawCat);
    category = isGenericLabel ? "Confirmed" : rawCat;
    body = catMatch[2].trim();
  }

  const rawTokens = splitOutsideParens(body);
  const expandedTokens: string[] = [];
  for (const tok of rawTokens) {
    // Expand classic short slash pairs like `C/C++` only when explicitly two short language names (`C/C++` stays intact or splits if <=3 chars; keep compound UI terms like `Next.js 14/15`, `shadcn/ui/Radix`, `CI/CD` intact!)
    expandedTokens.push(tok);
  }

  const items = expandedTokens
    .map((s) => s.replace(/\s+/g, " ").replace(/^[•·,;|-]+|[•·,;|-]+$/g, "").trim())
    .filter((s) => {
      if (!s || s.length > 68) return false;
      if (s.length === 1 && !/^[CR]$/i.test(s)) return false;
      if (looksLikeProseFragment(s)) return false;
      return true;
    });

  return { category, items };
}

function splitSkillLine(line: string): string[] {
  return parseCategorizedSkillLine(line).items;
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>()]+|(?:linkedin\.com\/in|github\.com)\/[^\s<>()]+/gi);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const clean = m.replace(/[.,;:]+$/, "");
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out.slice(0, 8);
}

const BULLET_VERB_PREFIX_RE =
  /^(?:Built|Designed|Implemented|Developed|Engineered|Architected|Created|Shipped|Led|Managed|Owned|Migrated|Reduced|Increased|Automated|Integrated|Deployed|Maintained|Refactored|Optimized|Established|Coordinated|Collaborated|Delivered|Trained|Tested|Verified)\b/i;

function isExperienceMetadataLine(line: string): boolean {
  const t = line.trim();
  return (
    /^(?:Live\b[^:]*:|Stack:|Tech(?:\s+Stack)?:|Environment:|Tools?:|Key\s+Stack:|Website:|URL:|Separate\s+entity\b)/i.test(
      t,
    ) || /\|\s*(?:Stack|Tech(?:\s+Stack)?|Environment)\s*:/i.test(t)
  );
}

function parseExperienceSection(lines: string[]): ParsedCvExperience[] {
  const entries: ParsedCvExperience[] = [];
  let current: ParsedCvExperience | null = null;

  const pushCurrent = (): void => {
    if (!current) return;
    if (current.title || current.company || current.bullets.length > 0) {
      entries.push(current);
    }
    current = null;
  };

  // Pre-merge lines cleanly:
  // - Skip standalone page numbers (`1`, `2`, `Page 2`)
  // - Join two-line role headers ending with trailing separator (`Wande Realty |\n2023–2025`)
  const mergedLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || isPageMarkerLine(raw)) continue;
    const next = i + 1 < lines.length ? lines[i + 1].trim() : "";
    if (
      !raw.startsWith("### ") &&
      !isBulletLine(raw) &&
      /[|—–]$/.test(raw) &&
      next &&
      (DATE_RANGE_REGEX.test(next) || /^(?:19|20)\d{2}$/.test(next))
    ) {
      mergedLines.push(`${raw} ${next}`);
      i += 1;
      continue;
    }
    mergedLines.push(raw);
  }

  for (const trimmedRaw of mergedLines) {
    const isMdRoleHeading = trimmedRaw.startsWith("### ");
    const line = trimmedRaw.replace(/^#{1,6}\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1").trim();

    if (!isMdRoleHeading && isBulletLine(line)) {
      const bullet = stripBulletPrefix(line);
      if (bullet) {
        if (!current) {
          current = {
            title: "",
            company: "",
            dateRange: "",
            location: "",
            bullets: [],
            rawHeader: "",
          };
        }
        current.bullets.push(bullet);
      }
      continue;
    }

    // Wrapped italic metadata inside canonical Markdown (`*Live ... | Stack: ...*`)
    if (/^\*[^*]+\*$/.test(line) && current && current.bullets.length === 0) {
      const meta = line.slice(1, -1).trim();
      current.metadata = current.metadata ? `${current.metadata} · ${meta}` : meta;
      continue;
    }

    if (current && current.bullets.length === 0 && isExperienceMetadataLine(line)) {
      current.metadata = current.metadata ? `${current.metadata} · ${line}` : line;
      continue;
    }

    const dateMatch = line.match(DATE_RANGE_REGEX);
    const singleYearMatch = !dateMatch ? line.match(SINGLE_YEAR_SUFFIX_REGEX) : null;
    const effectiveDate = dateMatch ? dateMatch[0].trim() : singleYearMatch ? singleYearMatch[1].trim() : "";

    const hasRoleSep = /\s(?:\||—|–|▪|@|at)\s|\s-\s/i.test(line);
    const startsWithVerbOrMeta = BULLET_VERB_PREFIX_RE.test(line) || isExperienceMetadataLine(line);
    const looksLikeContinuation =
      current !== null &&
      current.bullets.length > 0 &&
      !isMdRoleHeading &&
      !effectiveDate &&
      (!hasRoleSep || startsWithVerbOrMeta || /^[a-z]/.test(line) || line.includes("://"));

    const looksLikeRoleHeader =
      isMdRoleHeading ||
      (Boolean(effectiveDate) && !startsWithVerbOrMeta) ||
      (!looksLikeContinuation && hasRoleSep && !startsWithVerbOrMeta && line.length <= 120 && !/[.!?]$/.test(line));

    if (looksLikeRoleHeader) {
      // Check if previous line was a role title without date and this line just adds company/dates
      if (
        current &&
        current.bullets.length === 0 &&
        !current.dateRange &&
        effectiveDate &&
        line.length <= 96 &&
        !/\s(?:—|–|\||at|@)\s/i.test(line)
      ) {
        current.dateRange = effectiveDate;
        const withoutDate = line.replace(dateMatch ? dateMatch[0] : effectiveDate, "").replace(/[|,\-–—()\s]+$/g, "").trim();
        if (withoutDate && !current.company) {
          current.company = withoutDate;
        }
        continue;
      }

      pushCurrent();
      let withoutDate = line;
      if (dateMatch) {
        withoutDate = line.replace(dateMatch[0], "");
      } else if (singleYearMatch && singleYearMatch.index !== undefined) {
        withoutDate = line.slice(0, singleYearMatch.index);
      }
      withoutDate = withoutDate.replace(/\(\s*\)|[|,\-–—]+$/g, "").trim();

      let title = withoutDate;
      let company = "";
      const atMatch = withoutDate.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
      const pipeParts = withoutDate.split(/\s*(?:\||—|–|▪|\s-\s)\s*/).filter(Boolean);
      if (atMatch) {
        title = atMatch[1].trim();
        company = atMatch[2].trim();
      } else if (pipeParts.length >= 2) {
        title = pipeParts[0].trim();
        company = pipeParts.slice(1).join(" · ").trim();
      } else if (withoutDate.includes(",")) {
        const commaParts = withoutDate.split(",").map((p) => p.trim()).filter(Boolean);
        if (commaParts.length >= 2 && commaParts[0].length <= 60) {
          title = commaParts[0];
          company = commaParts[1];
        }
      }
      current = {
        title,
        company,
        dateRange: effectiveDate,
        location: "",
        bullets: [],
        rawHeader: line,
      };
      continue;
    }

    if (!current) {
      current = {
        title: line.slice(0, 120),
        company: "",
        dateRange: "",
        location: "",
        bullets: [],
        rawHeader: line,
      };
    } else if (current.bullets.length > 0) {
      // Join PDF-wrapped continuation text cleanly onto the active bullet instead of creating a fake role/bullet
      const lastIdx = current.bullets.length - 1;
      current.bullets[lastIdx] = joinWrappedText(current.bullets[lastIdx], line);
    } else if (!current.company && !isExperienceMetadataLine(line) && line.length <= 80 && !/[.!?]$/.test(line)) {
      current.company = line;
    } else {
      current.metadata = current.metadata ? `${current.metadata} ${line}` : line;
    }
  }

  pushCurrent();
  return entries.slice(0, 20);
}

function parseEducationSection(lines: string[]): ParsedCvEducation[] {
  const out: ParsedCvEducation[] = [];
  let pending: ParsedCvEducation | null = null;

  const flush = (): void => {
    if (pending && (pending.institution || pending.degree)) {
      pending.institution = pending.institution.replace(/\(\s*\)/g, "").trim();
      pending.degree = pending.degree.replace(/\(\s*\)/g, "").trim();
      pending.details = pending.details.replace(/\(\s*\)/g, "").replace(/[;\s]+$/g, "").trim();
      const key = `${pending.institution.trim().toLowerCase()}|${pending.degree.trim().toLowerCase()}|${pending.dateRange.trim().toLowerCase()}`;
      if (
        !out.some(
          (e) =>
            `${e.institution.trim().toLowerCase()}|${e.degree.trim().toLowerCase()}|${e.dateRange.trim().toLowerCase()}` ===
            key,
        )
      ) {
        out.push(pending);
      }
    }
    pending = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || isPageMarkerLine(trimmed)) continue;
    const line = stripBulletPrefix(trimmed).replace(/\*\*(.+?)\*\*/g, "$1").trim();
    if (!line) continue;

    const dateMatch = line.match(DATE_RANGE_REGEX) ?? line.match(/\b(?:19|20)\d{2}\b/);
    const dateRange = dateMatch ? dateMatch[0].trim() : "";
    const withoutDate = (dateRange ? line.replace(dateRange, "") : line)
      .replace(/\(\s*\)/g, "")
      .replace(/[|,\-–—]+$/g, "")
      .trim();

    const degreePattern =
      /\b(?:B\.?Sc?\.?|B\.?A\.?|M\.?Sc?\.?|M\.?A\.?|M\.?B\.?A\.?|Ph\.?D\.?|B\.?Eng\.?|M\.?Eng\.?|Bachelor|Master|Doctor|Associate|Diploma|Certificate|Nanodegree|Fellowship|Bootcamp|Degree|Software\s+Engineering)\b/i;
    const schoolPattern = /\b(?:University|College|Institute|School|Academy|Polytechnic|Africa|Coursera|Udacity)\b/i;
    const hasSepAndDate = /\s(?:\||—|–)\s/.test(withoutDate) && Boolean(dateRange);
    const looksDegree = degreePattern.test(withoutDate);
    const looksSchool = schoolPattern.test(withoutDate);

    if (looksSchool || looksDegree || hasSepAndDate || !pending) {
      if (pending && !pending.degree && looksDegree && !looksSchool && !hasSepAndDate) {
        pending.degree = withoutDate;
        if (!pending.dateRange && dateRange) pending.dateRange = dateRange;
        continue;
      }
      if (pending && !pending.institution && looksSchool && !looksDegree && !hasSepAndDate) {
        pending.institution = withoutDate;
        if (!pending.dateRange && dateRange) pending.dateRange = dateRange;
        continue;
      }
      flush();
      const parts = withoutDate.split(/\s*(?:\||—|–)\s*/).filter(Boolean);
      const flatParts = parts.length >= 2 ? parts : withoutDate.split(/\s*,\s*/).filter(Boolean);
      const schoolPart = flatParts.find((p) => schoolPattern.test(p) && !degreePattern.test(p)) ?? flatParts.find((p) => schoolPattern.test(p));
      const degreePart = flatParts.find((p) => degreePattern.test(p) && p !== schoolPart);
      const institution =
        schoolPart ?? (flatParts.length >= 2 && looksDegree ? flatParts[1] : flatParts[0] ?? withoutDate);
      const degree =
        degreePart ??
        (flatParts.length >= 2 && schoolPart
          ? flatParts.find((p) => p !== schoolPart) ?? ""
          : looksDegree
            ? flatParts[0] ?? withoutDate
            : flatParts[1] ?? "");
      const remaining = flatParts.filter((p) => p !== institution && p !== degree);
      pending = {
        institution: institution.trim(),
        degree: degree.trim(),
        dateRange,
        details: remaining.join(", "),
      };
    } else {
      pending.details = pending.details ? `${pending.details}; ${line}` : line;
    }
  }
  flush();
  return out.slice(0, 10);
}

const TABLE_HEADER_WORDS = new Set(["project", "period", "stack", "highlights", "dates", "tech stack", "technologies", "summary", "description", "role"]);

function isProjectTableHeaderRow(line: string): boolean {
  const cells = line.split("|").map((c) => c.trim().toLowerCase()).filter(Boolean);
  if (cells.length >= 3 && cells.every((c) => TABLE_HEADER_WORDS.has(c))) return true;
  if (cells.length === 1 && TABLE_HEADER_WORDS.has(cells[0])) return true;
  return false;
}

/** Splits a leading date expression (`2023–2024`, `Sep 2025–Apr 2026`, `2024–Present`, `2024`) from trailing cell text. */
function splitLeadingDate(cell: string): { date: string; rest: string } | null {
  const m =
    /^((?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:\s*[–—-]\s*(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*)?(?:(?:19|20)\d{2}|Present|Current|Now)?)?)(?=\s|$)\s*(.*)$/i.exec(
      cell.trim(),
    );
  if (!m) return null;
  return { date: m[1].replace(/[–—-]\s*$/, (d) => d.trim()).trim(), rest: m[2].trim() };
}

/** Joins Flagship role/stack lines that wrap mid-stack (`… Cloudinary,` + `Mapbox, PostgreSQL - …`). */
function mergeWrappedRoleStackLines(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (
      /^(?:Solo|Author|Creator|Maintainer|Lead|Developer|Founder|Builder|Architect)[^|]{0,56}\|/.test(line.trim()) &&
      /,$/.test(line.trim())
    ) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      if (j < lines.length) {
        line = `${line.trim()} ${lines[j].trim()}`;
        i = j;
      }
    }
    out.push(line);
  }
  return out;
}

function parseProjectsSection(inputLines: string[]): ParsedCvProject[] {
  const lines = mergeWrappedRoleStackLines(inputLines);
  const out: ParsedCvProject[] = [];
  let current: ParsedCvProject | null = null;
  let inTableMode = false;
  let sawBlankSinceLastLine = false;
  let currentTableStackRaw = "";

  const flush = (): void => {
    if (current) {
      if (currentTableStackRaw) {
        const techs = splitOutsideParens(currentTableStackRaw).filter(
          (t) => t.length <= 48 && !/[.!?]$/.test(t),
        );
        current.technologies = Array.from(new Set([...current.technologies, ...techs]));
      }
      current.name = current.name.replace(/\s+/g, " ").trim();
      current.dateRange = current.dateRange?.replace(/\s+/g, " ").trim();
      current.description = current.description.replace(/\s+/g, " ").trim();
      if (current.name && !TABLE_HEADER_WORDS.has(current.name.toLowerCase())) {
        out.push(current);
      }
    }
    current = null;
    currentTableStackRaw = "";
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      sawBlankSinceLastLine = true;
      continue;
    }
    if (isPageMarkerLine(trimmed)) continue;
    if (isProjectTableHeaderRow(trimmed)) {
      inTableMode = true;
      continue;
    }

    const isMdProjectHeading = trimmed.startsWith("### ");
    const line = trimmed.replace(/^#{1,6}\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1").trim();
    const url = extractUrls(line)[0];

    // Canonical markdown `### Project Name (Period)` exits table mode cleanly
    if (isMdProjectHeading) {
      inTableMode = false;
      flush();
      const parenDate = /\(([^()]+)\)\s*$/.exec(line);
      let name = line;
      let dateRange = "";
      if (parenDate && (DATE_RANGE_REGEX.test(parenDate[1]) || /\b(?:19|20)\d{2}\b/.test(parenDate[1]))) {
        dateRange = parenDate[1].trim();
        name = line.slice(0, parenDate.index).trim();
      }
      current = { name, dateRange, description: "", technologies: [], url };
      sawBlankSinceLastLine = false;
      continue;
    }

    // `*Stack: ...*` or `Stack: ...` metadata line on active project
    if (current) {
      const strippedItalic = /^\*[^*]+\*$/.test(line) ? line.slice(1, -1).trim() : line;
      const stackMatch = strippedItalic.match(/^(?:Tech(?:\s+Stack)?|Stack)\s*:\s*(.+)$/i);
      if (stackMatch) {
        const techs = splitOutsideParens(stackMatch[1]).filter(Boolean);
        current.technologies = Array.from(new Set([...current.technologies, ...techs]));
        sawBlankSinceLastLine = false;
        continue;
      }
    }

    if (isBulletLine(line) && current) {
      inTableMode = false;
      const desc = stripBulletPrefix(line);
      current.description = current.description ? `${current.description} ${desc}` : desc;
      if (url && !current.url) current.url = url;
      sawBlankSinceLastLine = false;
      continue;
    }

    const pipeCells = line.split(/\s*\|\s*/).filter(Boolean);

    // Flagship / prose `Project Name — Subtitle` (no table pipe columns) exits table mode cleanly
    if (inTableMode && pipeCells.length === 1 && /\s[—–]\s/.test(line) && !/^[a-z]/.test(line)) {
      inTableMode = false;
    }

    // Inside a tabular Projects section (`Project | Period | Stack | Highlights`):
    // - A row whose Column 1 has a date/year (`Mdaftari | 2023–2024`, `vaafiti | 2024–Present`) starts a new row
    // - Wrapped sub-lines (`Year) | 2026`, `TypeScript, | ...`, `Biometric Auth`) merge cleanly into `current`
    if (inTableMode) {
      const c1Lead = pipeCells.length >= 2 ? splitLeadingDate(pipeCells[1]) : null;
      const c1HasDate =
        pipeCells.length >= 2 &&
        (Boolean(c1Lead) ||
          /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s*$/i.test(pipeCells[1]));
      const looksLikeNewTableRowStart =
        !current ||
        (pipeCells.length >= 2 &&
          !current.name.endsWith("-") &&
          !/^(?:Biometric|Year\)|20\d{2}|19\d{2})$/i.test(pipeCells[0]) &&
          !/,$/.test(pipeCells[0]) &&
          (c1HasDate || (sawBlankSinceLastLine && pipeCells.length >= 3)));

      if (looksLikeNewTableRowStart && pipeCells.length >= 2) {
        flush();
        const [c0, c1, ...rest] = pipeCells;
        let dateRange = "";
        let stackCell = "";
        let descCells: string[] = rest;
        if (c1Lead) {
          // `2023–2024 React,` -> date + stack fragment; `2024–Present Three.js/R3F, 3D SaaS…` -> date + stack + highlights
          dateRange = c1Lead.date;
          if (rest.length > 0) {
            stackCell = c1Lead.rest;
          } else {
            const stackPrefix = /^((?:[^,;]{1,30},\s*)+)(.*)$/.exec(c1Lead.rest);
            stackCell = stackPrefix ? stackPrefix[1].trim() : "";
            descCells = [stackPrefix ? stackPrefix[2] : c1Lead.rest];
          }
          if (rest.length > 0 && !stackCell) {
            stackCell = rest[0];
            descCells = rest.slice(1);
          }
        } else if (/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(c1)) {
          dateRange = c1.trim();
          stackCell = rest[0] ?? "";
          descCells = rest.slice(1);
        } else {
          stackCell = c1;
        }
        currentTableStackRaw = stackCell.trim();
        current = {
          name: c0.trim(),
          ...(dateRange ? { dateRange } : {}),
          description: descCells.join(" ").trim(),
          technologies: [],
          url,
        };
        sawBlankSinceLastLine = false;
        continue;
      }

      if (current) {
        if (pipeCells.length >= 3) {
          // Wrapped row containing partial name/period/stack/highlight slices in columns
          const [p0, p1, p2, ...pRest] = pipeCells;
          if (/^\d{4}$/.test(p0) || /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4}\s*[–-])/i.test(p0)) {
            current.dateRange = current.dateRange ? joinWrappedText(current.dateRange, p0) : p0;
            currentTableStackRaw = joinWrappedText(currentTableStackRaw, p1);
            current.description = joinWrappedText(current.description, [p2, ...pRest].join(" "));
          } else if (pipeCells.length === 4) {
            current.name = joinWrappedText(current.name, p0);
            current.dateRange = current.dateRange ? joinWrappedText(current.dateRange, p1) : p1;
            currentTableStackRaw = joinWrappedText(currentTableStackRaw, p2);
            current.description = joinWrappedText(current.description, pRest.join(" "));
          } else {
            current.name = joinWrappedText(current.name, p0);
            if (/^\d{4}$/.test(p1) || DATE_RANGE_REGEX.test(p1)) {
              current.dateRange = current.dateRange ? joinWrappedText(current.dateRange, p1) : p1;
            } else {
              currentTableStackRaw = joinWrappedText(currentTableStackRaw, p1);
            }
            current.description = joinWrappedText(current.description, [p2, ...pRest].join(" "));
          }
        } else if (pipeCells.length === 2) {
          const [p0, p1] = pipeCells;
          if (/^(?:20\d{2}|19\d{2}|20\d{2}[–-]20\d{2})$/.test(p0)) {
            current.dateRange = current.dateRange ? joinWrappedText(current.dateRange, p0) : p0;
            currentTableStackRaw = joinWrappedText(currentTableStackRaw, p1);
          } else {
            currentTableStackRaw = joinWrappedText(currentTableStackRaw, p0);
            current.description = joinWrappedText(current.description, p1);
          }
        } else {
          currentTableStackRaw = joinWrappedText(currentTableStackRaw, line);
        }
        sawBlankSinceLastLine = false;
        continue;
      }
    }

    // Handle `Name — Subtitle` / Flagship Project headers
    const inlineRoleStackMatch = line.match(
      /^((?:Solo|Author|Creator|Maintainer|Lead|Developer|Founder|Builder|Architect)[^|]{0,56})\s*\|\s*(.+)$/,
    );
    if (inlineRoleStackMatch && current) {
      inTableMode = false;
      const right = inlineRoleStackMatch[2].trim();
      const bulletSplitIdx = right.search(/\s+\|\s+-\s+|\s+-\s+(?=[A-Z0-9])/);
      const stackRaw = bulletSplitIdx >= 0 ? right.slice(0, bulletSplitIdx).replace(/\|\s*$/, "").trim() : right;
      const bulletsRaw = bulletSplitIdx >= 0 ? right.slice(bulletSplitIdx).replace(/^\s*\|\s*/, "").trim() : "";
      const techs = splitOutsideParens(stackRaw).filter((t) => t.length <= 48 && !/[.!?]$/.test(t));
      current.technologies = Array.from(new Set([...current.technologies, ...techs]));
      if (bulletsRaw) {
        current.description = current.description
          ? `${current.description} ${bulletsRaw.replace(/^\s*-\s+/, "")}`
          : bulletsRaw.replace(/^\s*-\s+/, "");
      }
      sawBlankSinceLastLine = false;
      continue;
    }

    if (pipeCells.length >= 3) {
      flush();
      const [c0, c1, c2, ...rest] = pipeCells;
      const c1IsDate = DATE_RANGE_REGEX.test(c1) || /\b(?:19|20)\d{2}\b/.test(c1);
      const dateRange = c1IsDate ? c1.trim() : "";
      const stackCell = c1IsDate ? c2 : c1;
      const descCells = c1IsDate ? rest : [c2, ...rest];
      const technologies = splitOutsideParens(stackCell).filter((t) => t.length <= 48 && !/[.!?]$/.test(t));
      current = {
        name: c0.trim(),
        ...(dateRange ? { dateRange } : {}),
        description: descCells.join(" ").trim(),
        technologies,
        url,
      };
      sawBlankSinceLastLine = false;
      continue;
    }

    const colonIdx = line.indexOf(":");
    const sepMatch = line.match(/^(.{2,72}?)\s*(?:\||—|–|\s-\s)\s*(.+)$/);
    const startsWithContinuationWord =
      /^(?:[a-z]|-\s|[0-9]+%|[<>=])/.test(line) && !/^[\w.-]{2,40}\s[—–]\s[A-Z0-9]/.test(line);
    if (colonIdx > 1 && colonIdx < 54 && !line.startsWith("http") && !isBulletLine(line) && !startsWithContinuationWord) {
      inTableMode = false;
      flush();
      current = {
        name: line.slice(0, colonIdx).trim(),
        description: line.slice(colonIdx + 1).trim(),
        technologies: [],
        url,
      };
    } else if (sepMatch && !startsWithContinuationWord) {
      inTableMode = false;
      flush();
      current = {
        name: sepMatch[1].trim(),
        description: sepMatch[2].trim(),
        technologies: [],
        url,
      };
    } else if (!current) {
      current = {
        name: stripBulletPrefix(line),
        description: "",
        technologies: [],
        url,
      };
    } else {
      current.description = joinWrappedText(current.description, stripBulletPrefix(line));
      if (url && !current.url) current.url = url;
    }
    sawBlankSinceLastLine = false;
  }
  flush();
  return out.slice(0, 16);
}

/**
 * Deterministically parses plain extracted resume/CV text into structured sections.
 * Never invents facts or calls external services.
 */
export function parseResumeText(rawText: string): ParsedCvStructure {
  const normalizedLines = rawText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(normalizeExtractedLine);

  const headerLines: string[] = [];
  const sectionBuckets = new Map<string, string[]>();
  const customSectionOrder: string[] = [];
  const customBuckets = new Map<string, string[]>();
  const detectedSections: string[] = [];
  let activeKind: "standard" | "custom" | null = null;
  let activeKey = "";

  for (let i = 0; i < normalizedLines.length; i++) {
    const line = normalizedLines[i];
    const prevBlank = i === 0 || normalizedLines[i - 1] === "";
    if (!line) {
      if (activeKind === "standard") {
        const list = sectionBuckets.get(activeKey);
        if (list && list[list.length - 1] !== "") list.push("");
      } else if (activeKind === "custom") {
        const list = customBuckets.get(activeKey);
        if (list && list[list.length - 1] !== "") list.push("");
      }
      continue;
    }

    if (isPageMarkerLine(line)) continue;

    const heading = classifyHeading(line);
    if (heading) {
      activeKind = "standard";
      activeKey = heading;
      if (!sectionBuckets.has(heading)) {
        sectionBuckets.set(heading, []);
        detectedSections.push(heading);
      }
      continue;
    }

    const firstHeaderName =
      headerLines.find((h) => h && !h.includes("@") && !/https?:\/\//i.test(h) && h.length <= 64) ?? "";
    const prevLineText = i > 0 ? normalizedLines[i - 1] : "";
    const customHeading = activeKind !== null ? isCustomSectionHeading(line, prevBlank, firstHeaderName, prevLineText) : null;
    if (customHeading) {
      activeKind = "custom";
      activeKey = customHeading;
      if (!customBuckets.has(customHeading)) {
        customBuckets.set(customHeading, []);
        customSectionOrder.push(customHeading);
        detectedSections.push(customHeading.toLowerCase());
      }
      continue;
    }

    if (activeKind === null) {
      headerLines.push(line);
    } else if (activeKind === "standard") {
      sectionBuckets.get(activeKey)!.push(line);
    } else {
      customBuckets.get(activeKey)!.push(line);
    }
  }

  const allText = normalizedLines.join("\n");
  const email = allText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? "";
  const phone =
    allText.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]?\d{3,4}[\s.-]?\d{3,4}/)?.[0]?.trim() ??
    "";
  const linkSectionUrls = extractUrls((sectionBuckets.get("links") ?? []).join("\n"));
  const headerAndSummaryUrls = extractUrls([...headerLines, ...(sectionBuckets.get("links") ?? [])].join("\n"));
  const fallbackUrls = extractUrls(allText);
  const mergedLinks: string[] = [];
  const seenUrlKeys = new Set<string>();
  for (const u of [...headerAndSummaryUrls, ...linkSectionUrls, ...fallbackUrls]) {
    const clean = /^https?:\/\//i.test(u) ? u : `https://${u}`;
    const k = clean.toLowerCase();
    if (!seenUrlKeys.has(k)) {
      seenUrlKeys.add(k);
      mergedLinks.push(clean);
    }
  }
  const links = mergedLinks.slice(0, 8);

  let fullName = "";
  let headline = "";
  let location = "";
  const looseSummaryLines: string[] = [];

  for (const hLine of headerLines) {
    const cleanHLine = hLine.replace(/^#\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1").trim();
    const isContactOnly =
      (email && cleanHLine.includes(email)) ||
      (phone && cleanHLine.includes(phone)) ||
      /^https?:\/\//i.test(cleanHLine) ||
      /linkedin\.com|github\.com|portfolio:/i.test(cleanHLine) ||
      /^(?:github|linkedin|portfolio|website|email|phone):$/i.test(cleanHLine);

    if (!fullName && !isContactOnly && cleanHLine.length <= 64 && !/[.!?]$/.test(cleanHLine)) {
      const parts = cleanHLine.split(/\s*[|—–]\s*/).filter(Boolean);
      fullName = parts[0] ?? cleanHLine;
      if (parts.length > 1 && !headline) {
        headline = parts.slice(1).join(" · ");
      }
      continue;
    }

    if (
      !headline &&
      !isContactOnly &&
      cleanHLine.length <= 96 &&
      !/[.!?]$/.test(cleanHLine) &&
      !/^\d/.test(cleanHLine)
    ) {
      headline = cleanHLine;
      continue;
    }

    if (
      !location &&
      isContactOnly &&
      /[A-Za-z]+,\s*[A-Za-z]{2,}/.test(cleanHLine)
    ) {
      const locMatch = cleanHLine.match(/\b([A-Za-z .-]+,\s*[A-Za-z]{2,})\b/);
      if (locMatch) location = locMatch[1].trim();
    }

    if (!isContactOnly && cleanHLine.length > 25) {
      looseSummaryLines.push(cleanHLine);
    }
  }

  const summaryLines = sectionBuckets.get("summary") ?? looseSummaryLines;
  const summary = summaryLines.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

  const experience = parseExperienceSection(sectionBuckets.get("experience") ?? []);
  if (!headline && experience.length > 0 && experience[0].title) {
    headline = experience[0].title;
  }

  // Rejoin PDF-wrapped skill lines onto preceding categorized line when continuation lacks `Category:`
  const rawSkillLines = sectionBuckets.get("skills") ?? [];
  const mergedSkillLines: string[] = [];
  for (const sLine of rawSkillLines) {
    if (!sLine.trim()) continue;
    const prev = mergedSkillLines[mergedSkillLines.length - 1];
    if (prev) {
      const openCount = (prev.match(/\(/g) ?? []).length;
      const closeCount = (prev.match(/\)/g) ?? []).length;
      const startsNewCat = /^[A-Za-z][A-Za-z0-9 /&+-]{1,36}:\s*/.test(sLine);
      const prevHasCat = /^[A-Za-z][A-Za-z0-9 /&+-]{1,36}:\s*/.test(prev);
      if (!startsNewCat && (openCount > closeCount || /[,/]$/.test(prev) || prevHasCat)) {
        mergedSkillLines[mergedSkillLines.length - 1] = joinWrappedText(prev, sLine);
        continue;
      }
    }
    mergedSkillLines.push(sLine);
  }

  const rawSkills: string[] = [];
  const skillSet = new Set<string>();
  const skillGroupMap = new Map<string, string[]>();
  const skillGroupOrder: string[] = [];

  for (const line of mergedSkillLines) {
    const parsedCat = parseCategorizedSkillLine(line);
    if (parsedCat.items.length === 0) continue;
    if (!skillGroupMap.has(parsedCat.category)) {
      skillGroupMap.set(parsedCat.category, []);
      skillGroupOrder.push(parsedCat.category);
    }
    const groupList = skillGroupMap.get(parsedCat.category)!;
    for (const token of parsedCat.items) {
      const key = token.toLowerCase();
      if (!skillSet.has(key)) {
        skillSet.add(key);
        rawSkills.push(token);
      }
      if (!groupList.some((g) => g.toLowerCase() === key)) {
        groupList.push(token);
      }
    }
  }
  const skillGroups: ParsedCvSkillGroup[] = skillGroupOrder.map((category) => ({
    category,
    skills: skillGroupMap.get(category) ?? [],
  }));

  const education = parseEducationSection(sectionBuckets.get("education") ?? []);
  const certifications = (sectionBuckets.get("certifications") ?? [])
    .filter(Boolean)
    .map(stripBulletPrefix)
    .slice(0, 20);
  const projects = parseProjectsSection(sectionBuckets.get("projects") ?? []);
  const publicationsAndAwards = (sectionBuckets.get("publications") ?? [])
    .filter(Boolean)
    .map(stripBulletPrefix)
    .slice(0, 20);
  const languages = (sectionBuckets.get("languages") ?? [])
    .filter(Boolean)
    .flatMap(splitSkillLine)
    .slice(0, 12);
  const additionalSections: ParsedCvAdditionalSection[] = customSectionOrder
    .map((heading) => ({
      heading,
      content: (customBuckets.get(heading) ?? []).join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    }))
    .filter((sec) => Boolean(sec.content))
    .slice(0, 12);

  let ongoingCue = "";
  const currentRole = experience.find((exp) =>
    /\b(?:present|current|now)\b/i.test(exp.dateRange),
  );
  if (currentRole) {
    const roleLabel = [currentRole.title, currentRole.company].filter(Boolean).join(" at ");
    ongoingCue = roleLabel
      ? `Currently working as ${roleLabel}${currentRole.dateRange ? ` (${currentRole.dateRange})` : ""}.`
      : "";
  }

  return {
    fullName,
    headline,
    email,
    phone,
    location,
    links,
    summary,
    experience,
    skills: rawSkills.slice(0, 80),
    ...(skillGroups.length > 0 ? { skillGroups } : {}),
    education,
    certifications,
    projects,
    publicationsAndAwards,
    languages,
    additionalSections,
    ongoingCue,
    detectedSections,
    rawTextLength: rawText.length,
  };
}

/**
 * Faithfully composes canonical Eave CV Markdown directly from a single parsed CV structure.
 * Never mixes records from Career Memory and never summarises or omits roles, dates, or sections.
 */
export function composeParsedCvMarkdown(parsed: ParsedCvStructure): string {
  const lines: string[] = [];

  if (parsed.fullName) {
    lines.push(`# ${parsed.fullName}`);
  }
  if (parsed.headline) {
    lines.push(`**${parsed.headline}**`);
  }
  if (parsed.location) {
    lines.push(parsed.location);
  }
  const emailPhoneParts = [
    parsed.email ? `Email: ${parsed.email}` : "",
    parsed.phone ? `Phone: ${parsed.phone}` : "",
  ].filter(Boolean);
  if (emailPhoneParts.length > 0) {
    lines.push(emailPhoneParts.join(" | "));
  }
  const formattedHeaderLinks = parsed.links
    .map((rawUrl) => rawUrl.trim())
    .filter(Boolean)
    .map((url) => {
      const normalizedUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      const lower = normalizedUrl.toLowerCase();
      const label = lower.includes("github.com")
        ? "GitHub"
        : lower.includes("linkedin.com")
          ? "LinkedIn"
          : "Portfolio";
      return `[${label}](${normalizedUrl})`;
    });
  if (formattedHeaderLinks.length > 0) {
    lines.push(formattedHeaderLinks.join(" | "));
  }

  if (parsed.summary) {
    lines.push("", "## Professional Summary", "", parsed.summary);
  }

  if ((parsed.skillGroups && parsed.skillGroups.length > 0) || parsed.skills.length > 0) {
    lines.push("", "## Technical Skills", "");
    const meaningfulGroups = parsed.skillGroups?.filter((g) => g.skills.length > 0) ?? [];
    const hasNamedCategories = meaningfulGroups.some((g) => g.category !== "Confirmed");
    if (hasNamedCategories) {
      for (const group of meaningfulGroups) {
        if (group.category === "Confirmed") {
          lines.push(group.skills.join(" • "));
        } else {
          lines.push(`**${group.category}:** ${group.skills.join(", ")}`);
        }
      }
    } else {
      lines.push(parsed.skills.join(" • "));
    }
  }

  if (parsed.experience.length > 0) {
    lines.push("", "## Experience");
    for (const exp of parsed.experience) {
      const titleCompany = [exp.title || "Role", exp.company].filter(Boolean).join(" — ");
      const dates = exp.dateRange ? ` (${exp.dateRange})` : "";
      lines.push("", `### ${titleCompany}${dates}`);
      if (exp.location) lines.push(exp.location);
      if (exp.metadata) lines.push(`*${exp.metadata}*`);
      for (const bullet of exp.bullets) {
        if (bullet.trim()) lines.push(`- ${bullet.trim()}`);
      }
    }
  }

  if (parsed.projects.length > 0) {
    lines.push("", "## Projects");
    for (const proj of parsed.projects) {
      if (proj.dateRange || proj.technologies.length > 0) {
        lines.push("", `### ${proj.name}${proj.dateRange ? ` (${proj.dateRange})` : ""}`);
        if (proj.technologies.length > 0) {
          lines.push(`*Stack: ${proj.technologies.join(", ")}*`);
        }
        if (proj.description) {
          lines.push(`- ${proj.description}`);
        }
        if (proj.url) {
          lines.push(`- Link: ${proj.url}`);
        }
      } else {
        const descPart = proj.description ? `: ${proj.description}` : "";
        const urlPart = proj.url ? ` (${proj.url})` : "";
        lines.push(`- **${proj.name}**${descPart}${urlPart}`);
      }
    }
  }

  if (parsed.education.length > 0) {
    lines.push("", "## Education");
    for (const edu of parsed.education) {
      const head = [edu.degree, edu.institution].filter(Boolean).join(" — ");
      const datePart = edu.dateRange ? ` (${edu.dateRange})` : "";
      const detailPart = edu.details ? ` — ${edu.details}` : "";
      lines.push(`- **${head || edu.institution}**${datePart}${detailPart}`);
    }
  }

  if (parsed.certifications.length > 0) {
    lines.push("", "## Certifications");
    for (const cert of parsed.certifications) {
      lines.push(`- ${cert}`);
    }
  }

  if (parsed.publicationsAndAwards.length > 0) {
    lines.push("", "## Publications & Awards");
    for (const pub of parsed.publicationsAndAwards) {
      lines.push(`- ${pub}`);
    }
  }

  if (parsed.languages.length > 0) {
    lines.push("", "## Languages", "", parsed.languages.join(", "));
  }

  for (const sec of parsed.additionalSections) {
    if (sec.heading.trim() && sec.content.trim()) {
      lines.push("", `## ${sec.heading.trim()}`, "", sec.content.trim());
    }
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function truncateCleanly(
  value: string,
  maxLen: number,
): { text: string; truncated: boolean } {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return { text: trimmed, truncated: false };
  const slice = trimmed.slice(0, Math.max(0, maxLen - 1));
  const lastBreak = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf(". "));
  const cut = lastBreak > maxLen * 0.6 ? slice.slice(0, lastBreak) : slice;
  return { text: `${cut.trimEnd()}…`, truncated: true };
}

function redactSecretLines(value: string): { text: string; secretStripped: boolean } {
  if (!value.trim()) return { text: "", secretStripped: false };
  if (!looksLikeSecretValue(value)) return { text: value, secretStripped: false };
  const safeLines = value
    .split("\n")
    .filter((line) => !looksLikeSecretValue(line))
    .join("\n")
    .trim();
  return { text: safeLines, secretStripped: true };
}

function formatExperienceForProfile(experience: ParsedCvExperience[]): string {
  return experience
    .map((exp) => {
      const header = [
        exp.title,
        exp.company ? `@ ${exp.company}` : "",
        exp.dateRange ? `(${exp.dateRange})` : "",
      ]
        .filter(Boolean)
        .join(" ");
      const bullets = exp.bullets.slice(0, 6).map((b) => `- ${b}`);
      return [header, ...bullets].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

function formatNotesFromCv(parsed: ParsedCvStructure): string {
  const blocks: string[] = [];
  if (parsed.education.length > 0) {
    const eduLines = parsed.education.map((e) =>
      [e.degree, e.institution, e.dateRange].filter(Boolean).join(" — "),
    );
    blocks.push(`Education:\n${eduLines.join("\n")}`);
  }
  if (parsed.certifications.length > 0) {
    blocks.push(`Certifications:\n${parsed.certifications.join("; ")}`);
  }
  if (parsed.projects.length > 0) {
    const projLines = parsed.projects
      .slice(0, 6)
      .map((p) => (p.description ? `${p.name}: ${p.description}` : p.name));
    blocks.push(`Notable Projects:\n${projLines.join("\n")}`);
  }
  if (parsed.publicationsAndAwards.length > 0) {
    blocks.push(
      `Publications & Awards:\n${parsed.publicationsAndAwards.slice(0, 5).join("; ")}`,
    );
  }
  if (parsed.languages.length > 0) {
    blocks.push(`Languages: ${parsed.languages.join(", ")}`);
  }
  return blocks.join("\n\n");
}

/**
 * Maps parsed CV structure into Eave's Persistent `UserProfile` fields with
 * per-field status, diff against existing profile, secret checks, and budget limits.
 */
export function buildUserProfileProposalFromCv(
  extraction: Pick<DocumentExtractionSuccess, "fileName" | "format" | "warnings">,
  parsed: ParsedCvStructure,
  existingInput: UserProfile,
): CvProfileImportProposal {
  const existing = normalizeUserProfile(existingInput);
  const warnings: CvExtractionWarning[] = [...extraction.warnings];

  const roleRaw = parsed.headline || parsed.experience[0]?.title || "";
  const backgroundParts: string[] = [];
  if (parsed.summary) backgroundParts.push(parsed.summary);
  if (parsed.experience.length > 0) {
    backgroundParts.push(formatExperienceForProfile(parsed.experience));
  }
  const backgroundRaw = backgroundParts.join("\n\n");
  const skillsRaw = parsed.skills.join(", ");
  const ongoingRaw = parsed.ongoingCue;
  const notesRaw = formatNotesFromCv(parsed);

  const rawByField: Record<CvProfileFieldKey, { value: string; notes: string[] }> = {
    role: {
      value: roleRaw,
      notes: roleRaw ? ["Extracted from CV headline / latest role"] : [],
    },
    background: {
      value: backgroundRaw,
      notes: [
        ...(parsed.summary ? ["Includes professional summary"] : []),
        ...(parsed.experience.length > 0
          ? [`Includes ${parsed.experience.length} experience ${parsed.experience.length === 1 ? "entry" : "entries"}`]
          : []),
      ],
    },
    skills: {
      value: skillsRaw,
      notes: parsed.skills.length > 0 ? [`${parsed.skills.length} skills extracted`] : [],
    },
    ongoingContext: {
      value: ongoingRaw,
      notes: ongoingRaw ? ["Inferred from current/present role"] : [],
    },
    notes: {
      value: notesRaw,
      notes: [
        ...(parsed.education.length > 0 ? ["Education"] : []),
        ...(parsed.certifications.length > 0 ? ["Certifications"] : []),
        ...(parsed.projects.length > 0 ? ["Projects"] : []),
        ...(parsed.publicationsAndAwards.length > 0 ? ["Publications/Awards"] : []),
      ],
    },
  };

  // Respect combined 12,000-character limit across the five text fields.
  const fields = {} as Record<CvProfileFieldKey, CvFieldProposal>;
  let remainingTotal = PROFILE_TOTAL_MAX_CHARS;
  let extractedCount = 0;
  let missingCount = 0;
  let anySecretStripped = false;
  let anyTruncated = false;

  const budgetOrder: readonly CvProfileFieldKey[] = [
    "role",
    "skills",
    "background",
    "ongoingContext",
    "notes",
  ];

  const prepared: Record<
    CvProfileFieldKey,
    { text: string; secretStripped: boolean; truncated: boolean; notes: string[] }
  > = {
    role: { text: "", secretStripped: false, truncated: false, notes: [] },
    background: { text: "", secretStripped: false, truncated: false, notes: [] },
    skills: { text: "", secretStripped: false, truncated: false, notes: [] },
    ongoingContext: { text: "", secretStripped: false, truncated: false, notes: [] },
    notes: { text: "", secretStripped: false, truncated: false, notes: [] },
  };

  for (const field of budgetOrder) {
    const source = rawByField[field];
    const safe = redactSecretLines(source.value);
    const maxAllowed = Math.min(PROFILE_FIELD_LIMITS[field], Math.max(0, remainingTotal));
    const fitted = maxAllowed > 0 ? truncateCleanly(safe.text, maxAllowed) : { text: "", truncated: safe.text.length > 0 };
    remainingTotal = Math.max(0, remainingTotal - fitted.text.length);
    if (safe.secretStripped) anySecretStripped = true;
    if (fitted.truncated) anyTruncated = true;
    prepared[field] = {
      text: fitted.text,
      secretStripped: safe.secretStripped,
      truncated: fitted.truncated,
      notes: source.notes,
    };
  }

  for (const field of CV_PROFILE_FIELD_ORDER) {
    const item = prepared[field];
    const currentValue = existing[field];
    const proposedValue = item.text;
    let status: CvFieldStatus;
    if (!proposedValue) {
      status = "missing";
      missingCount += 1;
    } else if (
      currentValue &&
      currentValue.trim().toLowerCase() === proposedValue.trim().toLowerCase()
    ) {
      status = "unchanged";
      extractedCount += 1;
    } else if (currentValue && currentValue.trim().length > 0) {
      status = "conflict";
      extractedCount += 1;
    } else {
      status = "extracted";
      extractedCount += 1;
    }

    fields[field] = {
      field,
      label: CV_PROFILE_FIELD_LABELS[field],
      proposedValue,
      currentValue,
      status,
      accepted: Boolean(proposedValue) && status !== "unchanged",
      mergeMode: currentValue.trim().length > 0 && field !== "role" ? "merge" : "replace",
      secretStripped: item.secretStripped,
      truncatedToFit: item.truncated,
      sourceNotes: item.notes,
    };
  }

  if (anySecretStripped) {
    warnings.push({
      code: "secret-stripped",
      message: "Credential-like tokens found in the document were stripped for safety.",
    });
  }
  if (anyTruncated) {
    warnings.push({
      code: "profile-truncated",
      message: `Long sections were trimmed to fit within the ${PROFILE_TOTAL_MAX_CHARS.toLocaleString()}-character persistent profile limit.`,
    });
  }

  return {
    fileName: extraction.fileName,
    format: extraction.format,
    parsed,
    fields,
    warnings,
    extractedCount,
    missingCount,
  };
}

/**
 * Applies user-reviewed CV field proposals onto an existing `UserProfile` cleanly,
 * enforcing field limits, total character cap, and secret rejection.
 */
export function applyCvProfileProposal(
  existingInput: UserProfile,
  fields: Record<CvProfileFieldKey, Pick<CvFieldProposal, "proposedValue" | "accepted" | "mergeMode">>,
): UserProfile {
  const base = normalizeUserProfile(existingInput);
  const next: UserProfile = { ...base };

  for (const key of CV_PROFILE_FIELD_ORDER) {
    const item = fields[key];
    if (!item || !item.accepted) continue;
    const candidate = item.proposedValue.trim();
    if (!candidate) continue;

    if (item.mergeMode === "merge" && base[key].trim().length > 0) {
      if (key === "skills") {
        const existingTokens = base[key]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const existingLower = new Set(existingTokens.map((s) => s.toLowerCase()));
        const extraTokens = candidate
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s && !existingLower.has(s.toLowerCase()));
        next[key] = [...existingTokens, ...extraTokens]
          .join(", ")
          .slice(0, PROFILE_FIELD_LIMITS[key]);
      } else {
        const sep = key === "role" ? " / " : "\n\n";
        next[key] = `${base[key].trim()}${sep}${candidate}`.slice(0, PROFILE_FIELD_LIMITS[key]);
      }
    } else {
      next[key] = candidate.slice(0, PROFILE_FIELD_LIMITS[key]);
    }
  }

  return normalizeUserProfile(next);
}

/**
 * Inspects extracted CV text & structure for extraction defects, corruption,
 * truncation, or scanned-document artifacts so poor extractions are flagged for review
 * rather than promoted into trusted Career records.
 */
export function assessCvExtractionQuality(params: {
  text: string;
  format: CvDocumentFormat;
  byteSize?: number;
  pageCount?: number;
  isLikelyScanned?: boolean;
  parsed?: ParsedCvStructure;
}): CvExtractionQualityReport {
  const { text, format, byteSize, pageCount, isLikelyScanned = false } = params;
  const issues: CvQualityIssue[] = [];
  const raw = text ?? "";
  const lines = raw.split(/\r?\n/);

  const replacementCharCount = (raw.match(/\uFFFD/g) ?? []).length;
  if (replacementCharCount > 0) {
    issues.push({
      code: "replacement-chars",
      severity: replacementCharCount >= 5 ? "error" : "warning",
      title: "Unrecognized characters detected",
      detail: `Found ${replacementCharCount} replacement character${replacementCharCount === 1 ? "" : "s"} (U+FFFD) from incomplete font or encoding decoding.`,
    });
  }

  // eslint-disable-next-line no-control-regex
  const controlCharCount = (raw.match(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g) ?? []).length;
  if (controlCharCount > 0) {
    issues.push({
      code: "control-chars",
      severity: controlCharCount >= 5 ? "error" : "warning",
      title: "Unexpected control characters",
      detail: `Found ${controlCharCount} raw control character${controlCharCount === 1 ? "" : "s"} in extracted text.`,
    });
  }

  const puaCount = (raw.match(/[\uE000-\uF8FF]/g) ?? []).length;
  const mojibakeMatches = raw.match(/(?:Ã[\x80-\xBF]|â€™|â€“|â€”|â€œ|â€|cid:\d+)/g) ?? [];
  const puaOrMojibakeCount = puaCount + mojibakeMatches.length;
  if (puaOrMojibakeCount > 0) {
    issues.push({
      code: "garbled-unicode",
      severity: puaOrMojibakeCount >= 8 ? "error" : "warning",
      title: "Garbled Unicode or custom font glyphs",
      detail: `Detected ${puaOrMojibakeCount} garbled glyph or encoding sequence${puaOrMojibakeCount === 1 ? "" : "s"}.`,
    });
  }

  const nonWhitespace = raw.replace(/\s+/g, "");
  const symbolHeavy = nonWhitespace.replace(/[a-zA-Z0-9À-ÿ.,;:!?@#$%&*()[\]{}<>/\\|_+="'`~-]/g, "");
  const looksBinary =
    /(?:\bendobj\b|\bendstream\b|\/FlateDecode|\bxref\b|\bstartxref\b)/.test(raw) ||
    raw.includes("PK\u0003\u0004") ||
    (nonWhitespace.length >= 20 && symbolHeavy.length / nonWhitespace.length > 0.28);
  if (looksBinary) {
    issues.push({
      code: "binary-content",
      severity: "error",
      title: "Binary or raw container syntax leaked into text",
      detail: "Extracted output looks like raw binary/PDF stream syntax rather than clean resume prose.",
    });
  }

  if (isLikelyScanned) {
    issues.push({
      code: "scanned-pdf",
      severity: "error",
      title: "PDF appears scanned or image-only",
      detail: "Very little selectable text was recovered from the PDF pages.",
    });
  }

  const compactLen = nonWhitespace.length;
  const expectedMinPerPage = pageCount && pageCount > 1 ? pageCount * 100 : 80;
  const implausiblyShortForBytes =
    format === "pdf" && byteSize !== undefined && byteSize >= 30_000 && compactLen < 220;
  if (
    !isLikelyScanned &&
    (compactLen < 60 || (pageCount && pageCount >= 2 && compactLen < expectedMinPerPage) || implausiblyShortForBytes)
  ) {
    issues.push({
      code: "content-loss-short",
      severity: compactLen < 60 || implausiblyShortForBytes ? "error" : "warning",
      title: "Extraction looks incomplete relative to file size",
      detail: `Recovered ${compactLen.toLocaleString()} non-space characters${pageCount ? ` across ${pageCount} page${pageCount === 1 ? "" : "s"}` : ""}${byteSize ? ` (${Math.max(1, Math.round(byteSize / 1024))} KB file)` : ""}.`,
    });
  }

  // Heading counts & duplicate headings (exact normalized heading labels so valid subsections like
  // "Independent Projects (Solo)" + "Flagship Projects" are not falsely flagged as duplicates)
  const headingLabelCounts = new Map<string, { section: string; count: number }>();
  const headingLineIndices: Array<{ idx: number; section: string }> = [];
  let detectedHeadingCount = 0;
  lines.forEach((line, idx) => {
    const section = classifyHeading(line);
    if (section) {
      detectedHeadingCount += 1;
      headingLineIndices.push({ idx, section });
      const labelKey = line
        .trim()
        .replace(/^#{1,6}\s+/, "")
        .replace(/^\*\*|\*\*$/g, "")
        .replace(/[:\-–—_]+$/, "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
      const prev = headingLabelCounts.get(labelKey);
      headingLabelCounts.set(labelKey, { section, count: (prev?.count ?? 0) + 1 });
    }
  });
  const duplicateHeadings = Array.from(
    new Set(
      Array.from(headingLabelCounts.values())
        .filter((entry) => entry.count > 1)
        .map((entry) => entry.section),
    ),
  );

  if (compactLen > 140 && detectedHeadingCount === 0) {
    issues.push({
      code: "missing-headings",
      severity: "warning",
      title: "No standard resume headings recognized",
      detail: "Sections such as Summary, Experience, Skills, or Education were not clearly detected.",
    });
  }
  if (duplicateHeadings.length > 0) {
    issues.push({
      code: "duplicate-headings",
      severity: "warning",
      title: "Duplicate section headings detected",
      detail: `Repeated section heading${duplicateHeadings.length === 1 ? "" : "s"}: ${duplicateHeadings.join(", ")}. Check for multi-column interleaved extraction.`,
    });
  }

  // Reading-order inversion check (e.g. negative-Y coordinate flip placing header/email after sections)
  if (headingLineIndices.length >= 2 && lines.length >= 12) {
    const firstHeadingIdx = headingLineIndices[0].idx;
    const headerSlice = lines.slice(0, Math.max(1, firstHeadingIdx)).join("\n");
    const bottomSliceStart = Math.max(firstHeadingIdx + 1, Math.floor(lines.length * 0.65));
    const bottomSlice = lines.slice(bottomSliceStart).join("\n");
    const hasEmailOrLinkAtTop =
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|github\.com|linkedin\.com/i.test(headerSlice);
    const hasEmailAndLinksAtBottom =
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(bottomSlice) &&
      /(?:github\.com|linkedin\.com)/i.test(bottomSlice);
    const topStartsWithLonePageNum = /^\s*1\s*$/.test(lines.find((l) => l.trim().length > 0) ?? "");
    if ((!hasEmailOrLinkAtTop && hasEmailAndLinksAtBottom && firstHeadingIdx <= 5) || (topStartsWithLonePageNum && hasEmailAndLinksAtBottom)) {
      issues.push({
        code: "reading-order-inverted",
        severity: "error",
        title: "Document reading order appears inverted",
        detail: "Header contact details appeared after main CV sections (typical of flipped PDF page coordinates).",
      });
    }
  }

  // Structural integrity checks against parsed CV sections
  const parsedForCheck = params.parsed;
  if (parsedForCheck) {
    const proseLikeSkills = parsedForCheck.skills.filter(
      (s) => s.length > 62 || (/^[a-z]/.test(s) && s.split(/\s+/).length >= 4 && /[.]$/.test(s)),
    );
    if (proseLikeSkills.length >= 2 || (parsedForCheck.skills.length >= 4 && proseLikeSkills.length / parsedForCheck.skills.length >= 0.25)) {
      issues.push({
        code: "skills-prose-contamination",
        severity: proseLikeSkills.length >= 4 ? "error" : "warning",
        title: "Prose sentences leaked into Skills",
        detail: `Found ${proseLikeSkills.length} sentence-like fragment${proseLikeSkills.length === 1 ? "" : "s"} parsed as skills.`,
      });
    }

    const suspiciousRoles = parsedForCheck.experience.filter(
      (exp) =>
        (!exp.title && exp.bullets.length > 0) ||
        (!exp.company && !exp.dateRange && exp.bullets.length === 0) ||
        (!exp.company && /^[a-z]/.test(exp.title)),
    );
    if (suspiciousRoles.length >= 2 || (parsedForCheck.experience.length >= 4 && suspiciousRoles.length >= 1 && suspiciousRoles.length / parsedForCheck.experience.length >= 0.35)) {
      issues.push({
        code: "malformed-experience-entries",
        severity: suspiciousRoles.length >= 3 ? "error" : "warning",
        title: "Experience entries may be split across wrapped lines",
        detail: `Detected ${suspiciousRoles.length} incomplete or fragment experience entr${suspiciousRoles.length === 1 ? "y" : "ies"} without employer or dates.`,
      });
    }

    const suspiciousProjects = parsedForCheck.projects.filter(
      (p) => p.name.length <= 4 && !p.description && !p.url,
    );
    if (suspiciousProjects.length >= 2) {
      issues.push({
        code: "malformed-projects",
        severity: "warning",
        title: "Project entries look fragmented",
        detail: `Detected ${suspiciousProjects.length} short project fragment${suspiciousProjects.length === 1 ? "" : "s"} (possibly from a multi-column table).`,
      });
    }
  }

  // Detect duplicated consecutive or repeated Education / Experience entries (>= 35 chars repeated 2+ times)
  const lineFreq = new Map<string, number>();
  for (const line of lines) {
    const norm = line.trim().replace(/\s+/g, " ").toLowerCase();
    if (norm.length >= 36 && /\b(?:university|college|institute|b\.?sc|m\.?sc|engineer|developer)\b/i.test(norm)) {
      lineFreq.set(norm, (lineFreq.get(norm) ?? 0) + 1);
    }
  }
  const duplicatedKeyLines = Array.from(lineFreq.entries()).filter(([, c]) => c > 1);
  if (duplicatedKeyLines.length > 0) {
    issues.push({
      code: "duplicated-content",
      severity: "warning",
      title: "Duplicated Education or Role entries detected",
      detail: `Detected ${duplicatedKeyLines.length} repeated Education/Experience line${duplicatedKeyLines.length === 1 ? "" : "s"} across pages or columns.`,
    });
  }

  // Broken bullets (empty bullet lines, PUA bullet chars like \uF0B7, inline crushed bullets)
  const brokenBulletLines = lines.filter((line) => {
    const trimmed = line.trim();
    if (/^(?:[-*•▪◦‣–—]|\uF0B7)$/.test(trimmed)) return true;
    const inlineBullets = trimmed.match(/(?:•|▪|\uF0B7)/g) ?? [];
    return inlineBullets.length >= 4 && trimmed.length > 60;
  });
  if (brokenBulletLines.length > 0) {
    issues.push({
      code: "broken-bullets",
      severity: "warning",
      title: "Broken or collapsed bullet formatting",
      detail: `Detected ${brokenBulletLines.length} line${brokenBulletLines.length === 1 ? "" : "s"} with empty or fused bullet markers.`,
    });
  }

  // Suspiciously merged multi-column / multi-section lines
  const mergedSectionLines = lines.filter((line) => {
    const trimmed = line.trim();
    if (trimmed.length < 180) return false;
    const dateMatches = trimmed.match(new RegExp(DATE_RANGE_REGEX.source, "gi")) ?? [];
    const embeddedHeadings =
      trimmed.match(/\b(?:WORK EXPERIENCE|PROFESSIONAL SUMMARY|TECHNICAL SKILLS|EDUCATION|CERTIFICATIONS)\b/gi) ??
      [];
    return dateMatches.length >= 2 || embeddedHeadings.length >= 2;
  });
  if (mergedSectionLines.length > 0) {
    issues.push({
      code: "merged-sections",
      severity: "warning",
      title: "Multiple columns or sections merged onto one line",
      detail: `Found ${mergedSectionLines.length} dense line${mergedSectionLines.length === 1 ? "" : "s"} where separate sections or dates may have collapsed together.`,
    });
  }

  // Malformed dates
  const malformedDateMatches = raw.match(
    /(?:\b(?:19|20)\d{2}\s*[-–—]\s*(?=$|\n|\r)|\b(?:19|20)\s+\d{2}\b|\b\d{3}\s*[-–—]\s*(?:19|20)\d{2}\b)/gm,
  );
  if (malformedDateMatches && malformedDateMatches.length > 0) {
    issues.push({
      code: "malformed-dates",
      severity: "warning",
      title: "Potentially truncated or malformed dates",
      detail: `Detected ${malformedDateMatches.length} incomplete or split date expression${malformedDateMatches.length === 1 ? "" : "s"}.`,
    });
  }

  // Duplicate or truncated contact links
  const rawUrls = raw.match(/https?:\/\/[^\s<>()]+|(?:linkedin\.com\/in|github\.com)\/[^\s<>()]*/gi) ?? [];
  const truncatedLinks = rawUrls.filter(
    (u) =>
      /^(?:https?:\/\/|linkedin\.com\/in\/|github\.com\/)$/i.test(u) ||
      /(?:\.\.\.|…|-)$/.test(u),
  );
  const urlFreq = new Map<string, number>();
  for (const u of rawUrls) {
    const key = u.toLowerCase().replace(/[.,;:]+$/, "");
    urlFreq.set(key, (urlFreq.get(key) ?? 0) + 1);
  }
  const hasDuplicateLinks = Array.from(urlFreq.values()).some((count) => count > 1);
  if (truncatedLinks.length > 0 || hasDuplicateLinks) {
    issues.push({
      code: "duplicate-or-truncated-links",
      severity: truncatedLinks.length > 0 ? "warning" : "warning",
      title: truncatedLinks.length > 0 ? "Truncated contact links detected" : "Duplicate contact links detected",
      detail:
        truncatedLinks.length > 0
          ? `Found link${truncatedLinks.length === 1 ? "" : "s"} that may have wrapped or cut off (${truncatedLinks[0]}).`
          : "One or more contact URLs appear multiple times (common in repeated page headers/footers).",
    });
  }

  const hasError = issues.some((i) => i.severity === "error");
  const status: CvQualityStatus = hasError
    ? "poor"
    : issues.length > 0
      ? "needs-review"
      : "ok";

  return {
    status,
    issues,
    metrics: {
      charCount: raw.length,
      ...(byteSize !== undefined ? { byteSize } : {}),
      ...(pageCount !== undefined ? { pageCount } : {}),
      replacementCharCount,
      controlCharCount,
      puaOrMojibakeCount,
      detectedHeadingCount,
      duplicateHeadings,
    },
  };
}
