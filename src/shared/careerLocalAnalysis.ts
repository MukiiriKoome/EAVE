import type { CareerProfile } from "./career";

export interface AtsCheckItem {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface AtsHeuristicResult {
  heuristicScore: number;
  checks: AtsCheckItem[];
  matchedKeywords: string[];
  missingKeywords: string[];
  bulletCount: number;
  quantifiedBulletCount: number;
  methodologyNote: string;
  disclaimer: string;
}

export interface QuantificationOpportunity {
  bullet: string;
  suggestedQuestions: string[];
  missingSignals: string[];
}

export interface LocalJobAnalysisResult {
  titleGuess: string;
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
}

export type OfferPayPeriod = "annual" | "monthly" | "hourly";

export interface JobOfferInput {
  id: string;
  company: string;
  roleTitle: string;
  countryOrMarket: string;
  currency: string;
  payPeriod: OfferPayPeriod;
  basePay: number;
  annualBonus: number;
  annualEquityValue: number;
  equityIsEstimate: boolean;
  equityAssumptions?: string;
  workModel: "remote" | "hybrid" | "onsite";
  benefitsScore: number; // 1-5
  growthScore: number; // 1-5
  notes?: string;
}

export interface ComparedOfferRow extends JobOfferInput {
  annualizedBase: number;
  annualizedTotalGuaranteed: number;
  annualizedTotalWithEquity: number;
  monthlyEquivalentGuaranteed: number;
  benefitsWeightLabel: string;
  warnings: string[];
}

export interface OfferComparisonResult {
  offers: ComparedOfferRow[];
  currenciesDetected: string[];
  mixedCurrencies: boolean;
  caveats: string[];
}

const ACTION_VERBS = new Set([
  "accelerated",
  "architected",
  "automated",
  "built",
  "collaborated",
  "consolidated",
  "created",
  "decreased",
  "delivered",
  "designed",
  "developed",
  "directed",
  "drove",
  "engineered",
  "established",
  "expanded",
  "founded",
  "guided",
  "implemented",
  "improved",
  "increased",
  "initiated",
  "launched",
  "led",
  "managed",
  "mentored",
  "migrated",
  "modernized",
  "negotiated",
  "optimized",
  "orchestrated",
  "owned",
  "pioneered",
  "published",
  "reduced",
  "refactored",
  "redesigned",
  "scaled",
  "shipped",
  "simplified",
  "spearheaded",
  "standardized",
  "streamlined",
  "transformed",
]);

const PASSIVE_PREFIXES = [
  /^responsible\s+for\b/i,
  /^worked\s+on\b/i,
  /^helped\s+(?:to|with)\b/i,
  /^assisted\s+with\b/i,
  /^participated\s+in\b/i,
  /^tasked\s+with\b/i,
  /^duties\s+included\b/i,
];

const STOP_WORDS = new Set([
  "about",
  "above",
  "across",
  "after",
  "against",
  "along",
  "already",
  "also",
  "among",
  "and",
  "another",
  "apply",
  "around",
  "based",
  "because",
  "before",
  "being",
  "below",
  "between",
  "build",
  "building",
  "could",
  "demonstrated",
  "during",
  "either",
  "enable",
  "ensure",
  "including",
  "other",
  "people",
  "position",
  "preferred",
  "related",
  "required",
  "requirements",
  "responsibilities",
  "roles",
  "should",
  "strong",
  "their",
  "there",
  "these",
  "things",
  "those",
  "through",
  "using",
  "where",
  "which",
  "while",
  "with",
  "within",
  "would",
  "years",
]);

function extractBullets(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^(?:[-*•▪◦]|\d+[.)])\s+/.test(l))
    .map((l) => l.replace(/^(?:[-*•▪◦]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

function hasMetric(text: string): boolean {
  return /(?:\d+(?:[.,]\d+)?%|\$?\d[\d,]*(?:\s*(?:k|m|b|x|ms|s|hrs?|hours?|days?|weeks?|months?|users?|customers?|engineers?|requests?|req\/s))?\b)/i.test(
    text,
  );
}

function extractDomainKeywords(text: string, maxCount = 30): string[] {
  const counts = new Map<string, number>();
  // Preserve multi-char technical terms (C++, Node.js, C#, Next.js, AWS, TypeScript, etc.)
  const matches = text.match(/[A-Za-z][A-Za-z0-9+.#/-]{1,30}/g) ?? [];
  for (const raw of matches) {
    const clean = raw.replace(/^[./-]+|[.,;:/-]+$/g, "");
    const lower = clean.toLowerCase();
    if (lower.length < 2 || STOP_WORDS.has(lower)) continue;
    if (/^\d+$/.test(lower)) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, maxCount)
    .map(([word]) => word);
}

/**
 * Performs a deterministic local ATS compatibility heuristic check.
 * Always reports an explicit disclaimer that scores are directional heuristics only.
 */
export function analyzeResumeAtsLocal(
  resumeText: string,
  jobDescription = "",
): AtsHeuristicResult {
  const text = resumeText.trim();
  const checks: AtsCheckItem[] = [];
  let score = 0;

  const charCount = text.length;
  if (charCount >= 400) {
    score += 20;
    checks.push({
      id: "length",
      label: "Substantive extractable text",
      status: charCount > 12_000 ? "warn" : "pass",
      detail:
        charCount > 12_000
          ? `Long resume (${charCount.toLocaleString()} chars); consider tightening for concise scanning.`
          : `${charCount.toLocaleString()} readable characters extracted cleanly.`,
    });
  } else {
    checks.push({
      id: "length",
      label: "Resume text depth",
      status: "fail",
      detail: "Very little resume text provided. Add experience bullets and skills for meaningful review.",
    });
  }

  const lower = text.toLowerCase();
  const standardSections = ["summary", "experience", "skills", "education"];
  const foundSections = standardSections.filter((sec) =>
    new RegExp(`(^|\\n)\\s*(?:#+\\s*)?(?:work\\s+|technical\\s+|professional\\s+)?${sec}\\b`, "i").test(
      text,
    ),
  );
  const sectionPoints = Math.round((foundSections.length / standardSections.length) * 25);
  score += sectionPoints;
  checks.push({
    id: "sections",
    label: "Standard ATS section headings",
    status: foundSections.length >= 3 ? "pass" : foundSections.length >= 2 ? "warn" : "fail",
    detail: `Found ${foundSections.length}/4 standard headings (${foundSections.join(", ") || "none"}).`,
  });

  const bullets = extractBullets(text);
  const quantified = bullets.filter(hasMetric);
  const strongStart = bullets.filter((b) => {
    const firstWord = b.split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
    return ACTION_VERBS.has(firstWord) && !PASSIVE_PREFIXES.some((re) => re.test(b));
  });

  if (bullets.length >= 3) {
    const metricRatio = quantified.length / bullets.length;
    const verbRatio = strongStart.length / bullets.length;
    score += Math.round(metricRatio * 20) + Math.round(verbRatio * 15);
    checks.push({
      id: "bullets",
      label: "Action verbs & measurable outcomes",
      status: quantified.length >= 2 ? "pass" : "warn",
      detail: `${bullets.length} bullets checked · ${quantified.length} include numbers/metrics · ${strongStart.length} start with action verbs.`,
    });
  } else {
    checks.push({
      id: "bullets",
      label: "Structured bullet points",
      status: "warn",
      detail: "Use clear bullet lines (`- ...`) for each role to improve parser and human scanning.",
    });
  }

  const multiColTableRisk = /\t{2,}|(?:\|[^|\n]+){3,}/.test(text);
  if (!multiColTableRisk) {
    score += 10;
    checks.push({
      id: "layout",
      label: "Single-column text linearizability",
      status: "pass",
      detail: "No multi-column table markers or heavy ASCII alignment traps detected.",
    });
  } else {
    score += 4;
    checks.push({
      id: "layout",
      label: "Table / multi-column parser risk",
      status: "warn",
      detail: "Multi-column pipe/tab delimiters detected; verify reading order in plain-text view.",
    });
  }

  let matchedKeywords: string[] = [];
  let missingKeywords: string[] = [];
  if (jobDescription.trim().length > 10) {
    const jdKeywords = extractDomainKeywords(jobDescription, 22);
    matchedKeywords = jdKeywords.filter((k) => lower.includes(k.toLowerCase()));
    missingKeywords = jdKeywords.filter((k) => !lower.includes(k.toLowerCase()));
    const matchRatio = jdKeywords.length > 0 ? matchedKeywords.length / jdKeywords.length : 0;
    score += Math.round(matchRatio * 10);
    checks.push({
      id: "keywords",
      label: "Job-description keyword overlap",
      status: matchRatio >= 0.45 ? "pass" : "warn",
      detail: `${matchedKeywords.length}/${jdKeywords.length} salient terms matched against your current draft.`,
    });
  } else {
    score += 10;
  }

  return {
    heuristicScore: Math.max(0, Math.min(100, score)),
    checks,
    matchedKeywords,
    missingKeywords,
    bulletCount: bullets.length,
    quantifiedBulletCount: quantified.length,
    methodologyNote:
      "Evaluates extractable text density, standard section labels, action-verb usage, quantitative evidence ratio, linear reading order, and optional job-description term overlap.",
    disclaimer:
      "Heuristic compatibility check only — this score is an indicator for readability and structure, never a prediction or guarantee of passing any employer's specific ATS.",
  };
}

/** Identifies bullets lacking quantitative metrics and generates clarification questions. */
export function findQuantificationOpportunities(
  resumeText: string,
): QuantificationOpportunity[] {
  const bullets = extractBullets(resumeText);
  const opportunities: QuantificationOpportunity[] = [];

  for (const bullet of bullets) {
    if (hasMetric(bullet)) continue;
    const missingSignals: string[] = [];
    const suggestedQuestions: string[] = [];
    const bLower = bullet.toLowerCase();

    if (/\b(?:team|led|managed|mentored|cross-functional)\b/.test(bLower)) {
      missingSignals.push("Team size / scope");
      suggestedQuestions.push("How many people or teams were directly involved?");
    }
    if (/\b(?:improv|optimiz|faster|latency|speed|perform|reduc|cost)\b/.test(bLower)) {
      missingSignals.push("Before/after delta");
      suggestedQuestions.push("What was the measurable before vs. after change (e.g., %, ms, hours, or cost saved)?");
    }
    if (/\b(?:built|shipped|launched|system|api|pipeline|service|product|app|customers?|users?)\b/.test(bLower)) {
      missingSignals.push("Scale / adoption");
      suggestedQuestions.push("Roughly how many users, requests, or transactions used this?");
    }
    if (missingSignals.length === 0) {
      missingSignals.push("Outcome / frequency");
      suggestedQuestions.push(
        "What concrete outcome, frequency, or scale can you confirm for this item (mark as an estimate if approximate)?",
      );
    }

    opportunities.push({
      bullet,
      missingSignals,
      suggestedQuestions,
    });
  }

  return opportunities.slice(0, 12);
}

/**
 * Analyzes a job description locally against the user's verified `CareerProfile`,
 * separating supported items from items needing confirmation vs. missing items.
 */
export function analyzeJobDescriptionLocal(
  jdText: string,
  careerProfile: CareerProfile,
): LocalJobAnalysisResult {
  const lines = jdText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const titleGuess =
    lines.find((l) => l.length <= 90 && !/^(?:about|summary|overview|company)\b/i.test(l)) ??
    "Target Role";

  const requiredSkills: string[] = [];
  const preferredSkills: string[] = [];
  const responsibilities: string[] = [];
  const qualifications: string[] = [];

  let mode: "none" | "req" | "pref" | "resp" | "qual" = "none";
  for (const line of lines) {
    const clean = line.replace(/^[-*•▪◦]\s+/, "").trim();
    if (/^(?:required|must\s+have|minimum\s+qualifications|core\s+requirements)\b/i.test(clean)) {
      mode = "req";
      continue;
    }
    if (/^(?:preferred|nice\s+to\s+have|bonus|desired)\b/i.test(clean)) {
      mode = "pref";
      continue;
    }
    if (/^(?:responsibilities|what\s+you.?ll\s+do|role\s+overview|duties)\b/i.test(clean)) {
      mode = "resp";
      continue;
    }
    if (/^(?:qualifications|requirements|what\s+we.?re\s+looking\s+for|skills)\b/i.test(clean)) {
      mode = "qual";
      continue;
    }

    if (mode === "req") requiredSkills.push(clean);
    else if (mode === "pref") preferredSkills.push(clean);
    else if (mode === "resp") responsibilities.push(clean);
    else if (mode === "qual") qualifications.push(clean);
  }

  const keywords = extractDomainKeywords(jdText, 24);
  const confirmedCorpus = [
    careerProfile.identity.headline,
    ...careerProfile.summaries
      .filter((s) => s.provenance.verification !== "ai-suggested")
      .map((s) => s.text),
    ...careerProfile.skills
      .filter((s) => s.provenance.verification !== "ai-suggested")
      .map((s) => `${s.name} ${s.evidence}`),
    ...careerProfile.experience
      .filter((e) => e.provenance.verification !== "ai-suggested")
      .map((e) => `${e.role} ${e.company} ${e.summary} ${e.bullets.map((b) => b.text).join(" ")}`),
    ...careerProfile.projects.map((p) => `${p.name} ${p.description} ${p.technologies.join(" ")}`),
    ...careerProfile.certifications.map((c) => c.name),
    ...careerProfile.careerFacts
      .filter((f) => f.provenance.verification !== "ai-suggested")
      .map((f) => f.text),
  ]
    .join(" ")
    .toLowerCase();

  const supportedByRecords: string[] = [];
  const needsConfirmation: string[] = [];
  const missingFromRecords: string[] = [];

  for (const kw of keywords) {
    const kl = kw.toLowerCase();
    if (confirmedCorpus.includes(kl)) {
      supportedByRecords.push(kw);
    } else if (
      careerProfile.pendingSuggestions.some((s) => s.content.toLowerCase().includes(kl))
    ) {
      needsConfirmation.push(kw);
    } else {
      missingFromRecords.push(kw);
    }
  }

  const transferableAngles: string[] = [];
  if (careerProfile.experience.length > 0 && missingFromRecords.length > 0) {
    transferableAngles.push(
      `Highlight adjacent engineering, systems, or leadership outcomes from your ${careerProfile.experience[0]?.role || "recent"} work that relate to ${missingFromRecords.slice(0, 3).join(", ")}.`,
    );
  }

  const totalCheck = supportedByRecords.length + needsConfirmation.length + missingFromRecords.length;
  const coverage =
    totalCheck > 0 ? Math.round((supportedByRecords.length / totalCheck) * 100) : 0;

  return {
    titleGuess,
    requiredSkills: requiredSkills.slice(0, 20),
    preferredSkills: preferredSkills.slice(0, 20),
    responsibilities: responsibilities.slice(0, 20),
    qualifications: qualifications.slice(0, 20),
    keywords,
    supportedByRecords,
    needsConfirmation,
    missingFromRecords,
    transferableAngles,
    heuristicCoveragePercent: coverage,
  };
}

/**
 * Compares job offers transparently across arbitrary currencies (e.g., KES, USD, EUR, GBP),
 * pay periods (`annual`, `monthly`, `hourly`), and target countries/regions without US-only assumptions.
 */
export function compareJobOffersLocal(offers: JobOfferInput[]): OfferComparisonResult {
  const currenciesSet = new Set<string>();
  const rows: ComparedOfferRow[] = offers.map((offer) => {
    const cur = offer.currency.trim().toUpperCase() || "USD";
    currenciesSet.add(cur);
    const annualizedBase =
      offer.payPeriod === "monthly"
        ? offer.basePay * 12
        : offer.payPeriod === "hourly"
          ? offer.basePay * 2080
          : offer.basePay;
    const annualizedTotalGuaranteed = annualizedBase + Math.max(0, offer.annualBonus);
    const annualizedTotalWithEquity =
      annualizedTotalGuaranteed + Math.max(0, offer.annualEquityValue);
    const monthlyEquivalentGuaranteed = Math.round(annualizedTotalGuaranteed / 12);

    const warnings: string[] = [];
    if (offer.payPeriod === "hourly") {
      warnings.push("Annualized assuming 2,080 working hours/year (estimate).");
    }
    if (offer.annualEquityValue > 0 && offer.equityIsEstimate) {
      warnings.push("Equity figure is marked as a user estimate / subject to vesting & valuation risk.");
    }

    return {
      ...offer,
      currency: cur,
      annualizedBase: Math.round(annualizedBase),
      annualizedTotalGuaranteed: Math.round(annualizedTotalGuaranteed),
      annualizedTotalWithEquity: Math.round(annualizedTotalWithEquity),
      monthlyEquivalentGuaranteed,
      benefitsWeightLabel: `Benefits ${offer.benefitsScore}/5 · Growth ${offer.growthScore}/5`,
      warnings,
    };
  });

  const currenciesDetected = Array.from(currenciesSet);
  const mixedCurrencies = currenciesDetected.length > 1;
  const caveats: string[] = [
    "All compensation figures shown are pre-tax values in each offer's declared currency; net take-home depends on local tax, statutory deductions (e.g., PAYE/NHIF/NSSF or regional equivalents), and purchasing power.",
  ];
  if (mixedCurrencies) {
    caveats.push(
      `Multiple currencies detected (${currenciesDetected.join(", ")}). Do not rank raw totals across currencies without applying an explicit FX conversion and cost-of-living adjustment.`,
    );
  }

  return {
    offers: rows,
    currenciesDetected,
    mixedCurrencies,
    caveats,
  };
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportResumeToMarkdown(markdown: string): string {
  return markdown.trim();
}

export function exportResumeToPlainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

export type AtsMarkdownBlock =
  | { type: "h1"; text: string }
  | { type: "h2"; text: string }
  | { type: "p"; text: string }
  | { type: "h3"; text: string; dateSuffix?: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "hr" }
  | { type: "table"; headers: string[]; rows: string[][] };

export interface AtsInlineRun {
  text: string;
  bold: boolean;
  italic?: boolean;
  code?: boolean;
  href?: string;
}

function isSafeLinkHref(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed) || /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export function splitRoleHeadingDate(rawHeading: string): { title: string; dateSuffix?: string } {
  const trimmed = rawHeading.trim();
  // Match trailing date span `(Jan 2023 – Present)` or `| Jan 2023 – Present` or `| 2024`
  const parenMatch = /\(([^()]*(?:19|20)\d{2}[^()]*)\)\s*$/i.exec(trimmed);
  if (parenMatch) {
    const title = trimmed.slice(0, parenMatch.index).trim();
    if (title) return { title, dateSuffix: parenMatch[1].trim() };
  }
  const pipeMatch = /\|\s*((?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+)?(?:19|20)\d{2}[^|]*)$/i.exec(
    trimmed,
  );
  if (pipeMatch) {
    const title = trimmed.slice(0, pipeMatch.index).trim();
    if (title) return { title, dateSuffix: pipeMatch[1].trim() };
  }
  return { title: trimmed };
}

export function parseAtsInlineRuns(text: string): AtsInlineRun[] {
  const runs: AtsInlineRun[] = [];
  const tokenRegex =
    /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|\[[^\]]+\]\([^)\s]+\)|\*[^*\n]+?\*|https?:\/\/[^\s<>()]+[^\s<>().,;:])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index), bold: false });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith("`") && token.endsWith("`")) {
      runs.push({ text: token.slice(1, -1), bold: false, code: true });
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch) {
        const href = isSafeLinkHref(linkMatch[2]);
        runs.push(
          href
            ? { text: linkMatch[1], bold: false, href }
            : { text: linkMatch[1], bold: false },
        );
      } else {
        runs.push({ text: token, bold: false });
      }
    } else if (token.startsWith("*") && token.endsWith("*")) {
      runs.push({ text: token.slice(1, -1), bold: false, italic: true });
    } else if (/^https?:\/\//i.test(token)) {
      const href = isSafeLinkHref(token);
      runs.push({ text: token, bold: false, ...(href ? { href } : {}) });
    } else {
      runs.push({ text: token, bold: false });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex), bold: false });
  }
  return runs.length > 0 ? runs : [{ text, bold: false }];
}

function splitMarkdownTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isMarkdownTableSeparator(line: string): boolean {
  return /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line.trim());
}

export function parseAtsMarkdownBlocks(markdown: string): AtsMarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: AtsMarkdownBlock[] = [];
  let listItems: string[] = [];
  let listType: "ul" | "ol" | null = null;

  const flushList = (): void => {
    if (listItems.length > 0 && listType) {
      blocks.push({ type: listType, items: listItems });
      listItems = [];
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flushList();
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flushList();
      blocks.push({ type: "hr" });
      continue;
    }
    if (line.startsWith("# ")) {
      flushList();
      blocks.push({ type: "h1", text: line.slice(2).trim() });
    } else if (line.startsWith("## ")) {
      flushList();
      blocks.push({ type: "h2", text: line.slice(3).trim() });
    } else if (line.startsWith("### ")) {
      flushList();
      const split = splitRoleHeadingDate(line.slice(4));
      blocks.push({ type: "h3", text: split.title, dateSuffix: split.dateSuffix });
    } else if (/^[-*•▪◦]\s+/.test(line)) {
      if (listType === "ol") flushList();
      listType = "ul";
      listItems.push(line.replace(/^[-*•▪◦]\s+/, "").trim());
    } else if (/^\d+[.)]\s+/.test(line)) {
      if (listType === "ul") flushList();
      listType = "ol";
      listItems.push(line.replace(/^\d+[.)]\s+/, "").trim());
    } else if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1])
    ) {
      flushList();
      const headers = splitMarkdownTableRow(line);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes("|")) {
        rows.push(splitMarkdownTableRow(lines[j]));
        j += 1;
      }
      blocks.push({ type: "table", headers, rows });
      i = j - 1;
    } else {
      flushList();
      blocks.push({ type: "p", text: line });
    }
  }
  flushList();
  return blocks;
}

function renderInlineEscapedHtml(text: string): string {
  return parseAtsInlineRuns(text)
    .map((run) => {
      const escaped = escapeHtml(run.text);
      if (run.href) {
        return `<a href="${escapeHtml(run.href)}" target="_blank" rel="noreferrer noopener">${escaped}</a>`;
      }
      if (run.code) return `<code>${escaped}</code>`;
      if (run.bold) return `<strong>${escaped}</strong>`;
      if (run.italic) return `<em>${escaped}</em>`;
      return escaped;
    })
    .join("");
}

/** Exports ATS-safe body HTML fragment with no wrapping `<html>`, `<head>`, or `body` styles. */
export function exportResumeToAtsBodyHtml(markdown: string): string {
  const blocks = parseAtsMarkdownBlocks(markdown);
  return blocks
    .map((block) => {
      if (block.type === "hr") return "<hr />";
      if (block.type === "ul") {
        return `<ul>\n${block.items.map((item) => `<li>${renderInlineEscapedHtml(item)}</li>`).join("\n")}\n</ul>`;
      }
      if (block.type === "ol") {
        return `<ol>\n${block.items.map((item) => `<li>${renderInlineEscapedHtml(item)}</li>`).join("\n")}\n</ol>`;
      }
      if (block.type === "table") {
        const thead = `<thead><tr>${block.headers.map((h) => `<th>${renderInlineEscapedHtml(h)}</th>`).join("")}</tr></thead>`;
        const tbody = `<tbody>${block.rows
          .map((row) => `<tr>${row.map((cell) => `<td>${renderInlineEscapedHtml(cell)}</td>`).join("")}</tr>`)
          .join("\n")}</tbody>`;
        return `<table>\n${thead}\n${tbody}\n</table>`;
      }
      if (block.type === "h3") {
        if (block.dateSuffix) {
          return `<h3 class="eave-cv-role-row"><span>${renderInlineEscapedHtml(block.text)}</span><span class="eave-cv-role-date">${escapeHtml(block.dateSuffix)}</span></h3>`;
        }
        return `<h3>${renderInlineEscapedHtml(block.text)}</h3>`;
      }
      return `<${block.type}>${renderInlineEscapedHtml(block.text)}</${block.type}>`;
    })
    .join("\n");
}

export function exportResumeToAtsHtml(title: string, markdown: string): string {
  const bodyHtml = exportResumeToAtsBodyHtml(markdown);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --cv-export-bg: #ffffff;
    --cv-export-ink: #111827;
    --cv-export-muted: #4b5563;
    --cv-export-rule: #d1d5db;
    --cv-export-accent: #1d4ed8;
    --cv-export-font: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif;
  }
  @page { margin: 18mm; size: A4; }
  body { font-family: var(--cv-export-font); background: var(--cv-export-bg); color: var(--cv-export-ink); max-width: 780px; margin: 32px auto; padding: 0 24px; line-height: 1.5; font-size: 10.5pt; overflow-wrap: anywhere; }
  h1 { font-size: 18pt; margin: 0 0 4px; color: var(--cv-export-ink); }
  h2 { font-size: 11.5pt; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1px solid var(--cv-export-rule); padding-bottom: 3px; margin: 18px 0 8px; page-break-after: avoid; break-after: avoid; color: var(--cv-export-ink); }
  h3 { font-size: 10.5pt; margin: 12px 0 4px; page-break-after: avoid; break-after: avoid; color: var(--cv-export-ink); }
  h3.eave-cv-role-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .eave-cv-role-date { font-weight: 500; font-size: 9.5pt; color: var(--cv-export-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
  p { margin: 4px 0; color: var(--cv-export-ink); }
  ul, ol { margin: 4px 0 8px 18px; padding: 0; }
  li { margin-bottom: 3px; break-inside: avoid; }
  a { color: var(--cv-export-accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: #f3f4f6; padding: 1px 4px; border-radius: 3px; }
  hr { border: none; border-top: 1px solid var(--cv-export-rule); margin: 12px 0; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 9.5pt; }
  th, td { border: 1px solid var(--cv-export-rule); padding: 5px 8px; text-align: left; vertical-align: top; }
  th { background: #f9fafb; font-weight: 600; }
  tr { break-inside: avoid; }
  @media print { body { margin: 0; max-width: 100%; padding: 0; } }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
