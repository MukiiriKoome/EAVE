import {
  createCareerId,
  createMasterProvenance,
  type MasterCertification,
  type MasterEducation,
  type MasterExperience,
  type MasterIdentity,
  type MasterLanguage,
  type MasterLink,
  type MasterMetric,
  type MasterProfessionalSummary,
  type MasterProfile,
  type MasterProject,
  type MasterProvenance,
  type MasterSkill,
  type MasterSkillProficiency,
  type MasterSummary,
} from "./career";
import {
  deduplicateMasterProfile,
  deduplicateRepeatedCvMarkdownSections,
  isProfessionalSummaryRecord,
  mergeSourceAttributions,
} from "./careerDedup";

export interface ParsedCvSectionExperience {
  role: string;
  company: string;
  startDate: string;
  endDate: string;
  current: boolean;
  summary: string;
  bullets: string[];
}

export interface ParsedCvSectionSkill {
  name: string;
  category: string;
  proficiency: MasterSkillProficiency;
  evidence: string;
}

export interface ParsedCvMarkdownResult {
  identity: {
    fullName: string;
    headline: string;
    location: string;
    email?: string;
    phone?: string;
    links: Array<{ label: string; url: string }>;
  };
  summaries: Array<{ label: string; text: string }>;
  experience: ParsedCvSectionExperience[];
  skills: ParsedCvSectionSkill[];
  projects: Array<{ name: string; description: string; url: string }>;
  education: Array<{ degree: string; institution: string; dateRange: string; details: string }>;
  certifications: Array<{ name: string; issuer: string; date: string }>;
  languages: Array<{ name: string; proficiency: string }>;
  verifiedMetrics: Array<{
    label: string;
    value: string;
    unit: string;
    timeframe: string;
    isEstimate: boolean;
  }>;
  presentSections: string[];
  unparsedSections: Array<{ heading: string; content: string }>;
  warnings: string[];
  confidence: "high" | "medium" | "low";
}

function normKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stripMdBold(value: string): string {
  return value.replace(/\*\*(.+?)\*\*/g, "$1").trim();
}

function splitDateRangeFromHeader(rawDates: string): {
  startDate: string;
  endDate: string;
  current: boolean;
} {
  const clean = rawDates.trim();
  if (!clean) return { startDate: "", endDate: "", current: false };
  const current = /\b(?:present|current|now)\b/i.test(clean);
  const parts = clean
    .split(/\s*(?:–|—|\s+-\s+|\s+to\s+)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return {
      startDate: parts[0],
      endDate: /\b(?:present|current|now)\b/i.test(parts[1]) ? "" : parts[1],
      current,
    };
  }
  return { startDate: clean, endDate: "", current };
}

function canonicalizeProfileLinkLabel(rawLabel: string, url: string): string {
  const cleanLabel = stripMdBold(rawLabel).replace(/:+$/, "").trim();
  const lowerUrl = url.toLowerCase();
  if (/github\.com\b/.test(lowerUrl)) return "GitHub";
  if (/linkedin\.com\b/.test(lowerUrl)) return "LinkedIn";
  if (
    /^portfolio$/i.test(cleanLabel) ||
    /^website$/i.test(cleanLabel) ||
    /^personal\s+(?:site|website|portfolio)$/i.test(cleanLabel) ||
    /^link$/i.test(cleanLabel) ||
    (!cleanLabel && /\.(?:netlify\.app|vercel\.app|github\.io|me|dev)\b/i.test(lowerUrl))
  ) {
    return cleanLabel && !/^link$/i.test(cleanLabel) && !/^website$/i.test(cleanLabel)
      ? cleanLabel.slice(0, 60)
      : "Portfolio";
  }
  return (cleanLabel || "Portfolio").slice(0, 60);
}

function isProfileLinkUrlOrLabel(label: string, url: string): boolean {
  const lowerUrl = url.toLowerCase();
  const lowerLabel = label.toLowerCase();
  if (/(?:github\.com|linkedin\.com)\b/.test(lowerUrl)) return true;
  if (/^(?:github|linkedin|portfolio|website|personal\s+website|personal\s+site)$/i.test(lowerLabel)) {
    return true;
  }
  return false;
}

export function extractStructuredLinksFromText(
  text: string,
): { links: Array<{ label: string; url: string }>; leftoverText: string } {
  let working = text.trim();
  const extracted: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();

  const pushLink = (rawLabel: string, rawUrl: string): void => {
    const url = rawUrl.trim().replace(/[),.;:]+$/, "").slice(0, 300);
    if (!/^https?:\/\/\S+$/i.test(url)) return;
    const norm = url.toLowerCase();
    if (seenUrls.has(norm)) return;
    seenUrls.add(norm);
    extracted.push({
      label: canonicalizeProfileLinkLabel(rawLabel, url),
      url,
    });
  };

  // 1. Markdown links [Label](https://...)
  working = working.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, (_m, lbl: string, url: string) => {
    pushLink(lbl, url);
    return "";
  });

  // 2. Remaining segments separated by pipes or bullets or newlines
  const remainingSegments: string[] = [];
  for (const seg of working.split(/\s*\|\s*|\n+/).map((s) => s.trim()).filter(Boolean)) {
    const cleanSeg = seg.replace(/^[-*•]\s+/, "").trim();
    const labeled = /^([^:]{2,48}):\s*(https?:\/\/\S+)$/i.exec(cleanSeg);
    if (labeled) {
      pushLink(labeled[1], labeled[2]);
      continue;
    }
    const bare = /^(https?:\/\/\S+)$/i.exec(cleanSeg);
    if (bare) {
      pushLink("", bare[1]);
      continue;
    }
    const inlineUrls = cleanSeg.match(/https?:\/\/\S+/gi);
    if (inlineUrls && inlineUrls.length > 0 && cleanSeg.replace(/https?:\/\/\S+/gi, "").replace(/[^a-z0-9]/gi, "").length <= 16) {
      for (const u of inlineUrls) {
        const hintLabel = cleanSeg.replace(u, "").replace(/[-*:|()]+/g, " ").trim();
        pushLink(hintLabel, u);
      }
      continue;
    }
    remainingSegments.push(seg);
  }

  return {
    links: extracted,
    leftoverText: remainingSegments.join(" | ").trim(),
  };
}

/**
 * Removes standalone `## Selected Links` / `## Links` sections from CV Markdown and places
 * canonical `[GitHub](url) | [LinkedIn](url) | [Portfolio](url)` links in the contact header
 * immediately below Name / Title / Location / Email|Phone without touching unrelated sections.
 */
export function relocateSelectedLinksToHeader(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return markdown;
  const lines = normalized.split("\n");

  const sectionRanges: Array<{ start: number; end: number; lines: string[]; leftover: string[] }> = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("## ")) {
      const heading = trimmed.slice(3).trim();
      const withoutParens = heading.replace(/\s*\([^)]{2,48}\)\s*$/g, "");
      const key = normKey(withoutParens);
      if (
        key === "selected links" ||
        key === "links" ||
        key === "profile links" ||
        key === "online profiles" ||
        key === "social links" ||
        key === "portfolio links"
      ) {
        let end = i + 1;
        while (end < lines.length && !lines[end].trim().startsWith("## ")) {
          end += 1;
        }
        sectionRanges.push({
          start: i,
          end,
          lines: lines.slice(i + 1, end),
          leftover: [],
        });
        i = end;
        continue;
      }
    }
    i += 1;
  }

  if (sectionRanges.length === 0) return markdown;

  const collectedLinks: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();

  // Scan existing header links first to prevent duplicates
  const firstH2 = lines.findIndex((l) => l.trim().startsWith("## "));
  const headerSliceEnd = firstH2 >= 0 ? firstH2 : lines.length;
  for (let h = 0; h < headerSliceEnd; h++) {
    const parsedHeader = extractStructuredLinksFromText(lines[h]);
    for (const l of parsedHeader.links) {
      seenUrls.add(l.url.toLowerCase());
    }
  }

  for (const range of sectionRanges) {
    for (const rawBodyLine of range.lines) {
      const t = rawBodyLine.trim();
      if (!t) continue;
      const { links, leftoverText } = extractStructuredLinksFromText(t);
      let keptAnyUnmapped = false;
      for (const l of links) {
        if (!seenUrls.has(l.url.toLowerCase())) {
          seenUrls.add(l.url.toLowerCase());
          collectedLinks.push(l);
        }
      }
      if (leftoverText) {
        keptAnyUnmapped = true;
      }
      if (keptAnyUnmapped) {
        range.leftover.push(leftoverText);
      } else if (links.length === 0) {
        range.leftover.push(rawBodyLine);
      }
    }
  }

  if (collectedLinks.length === 0) return markdown;

  // Rebuild lines omitting emptied Selected Links sections
  const rebuilt: string[] = [];
  let cursor = 0;
  for (const range of sectionRanges) {
    rebuilt.push(...lines.slice(cursor, range.start));
    if (range.leftover.length > 0) {
      rebuilt.push(lines[range.start], ...range.leftover);
    }
    cursor = range.end;
  }
  rebuilt.push(...lines.slice(cursor));

  // Insert extracted links into header block immediately after name/title/location/email/phone
  const nextFirstH2 = rebuilt.findIndex((l) => l.trim().startsWith("## "));
  let insertAt = nextFirstH2 >= 0 ? nextFirstH2 : rebuilt.length;
  while (insertAt > 0 && !rebuilt[insertAt - 1].trim()) {
    insertAt -= 1;
  }

  const formattedLinksLine = collectedLinks.map((l) => `[${l.label}](${l.url})`).join(" | ");
  // Check if the last non-empty header line already contains profile links — merge cleanly
  if (insertAt > 0) {
    const lastHeaderLine = rebuilt[insertAt - 1];
    const existingLineLinks = extractStructuredLinksFromText(lastHeaderLine);
    const nonLinkMeta = existingLineLinks.leftoverText;
    if (existingLineLinks.links.length > 0 && !nonLinkMeta) {
      const mergedMap = new Map<string, { label: string; url: string }>();
      for (const l of [...existingLineLinks.links, ...collectedLinks]) {
        const k = l.url.toLowerCase();
        if (!mergedMap.has(k)) mergedMap.set(k, l);
      }
      rebuilt[insertAt - 1] = Array.from(mergedMap.values())
        .map((l) => `[${l.label}](${l.url})`)
        .join(" | ");
      return rebuilt.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    }
  }

  const out = [...rebuilt];
  out.splice(insertAt, 0, formattedLinksLine);
  if (nextFirstH2 >= 0) {
    // Ensure a clean blank line before the first `## ` heading
    const afterInsertIdx = insertAt + 1;
    if (out[afterInsertIdx] && out[afterInsertIdx].trim().startsWith("## ")) {
      out.splice(afterInsertIdx, 0, "");
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function classifyHeading(
  rawHeading: string,
):
  | "summary"
  | "experience"
  | "skills"
  | "projects"
  | "education"
  | "certifications"
  | "languages"
  | "metrics"
  | "links"
  | "unknown" {
  const withoutParens = rawHeading.replace(/\s*\([^)]{2,48}\)\s*$/g, "");
  const h = normKey(withoutParens);
  if (
    h === "selected links" ||
    h === "links" ||
    h === "profile links" ||
    h === "online profiles" ||
    h === "profiles" ||
    h === "contact links" ||
    h === "contact and links" ||
    h === "social links" ||
    h === "portfolio links"
  ) {
    return "links";
  }
  if (
    h === "summary" ||
    h === "professional summary" ||
    h === "executive summary" ||
    h === "profile" ||
    h === "about" ||
    h === "about me"
  ) {
    return "summary";
  }
  if (
    h === "experience" ||
    h === "work experience" ||
    h === "professional experience" ||
    h === "relevant experience" ||
    h === "employment" ||
    h === "employment history" ||
    h.endsWith(" experience")
  ) {
    return "experience";
  }
  if (
    h === "skills" ||
    h === "technical skills" ||
    h === "core competencies" ||
    h.endsWith(" skills")
  ) {
    return "skills";
  }
  if (
    h === "projects" ||
    h === "selected projects" ||
    h === "key projects" ||
    h === "relevant projects" ||
    h.endsWith(" portfolio") ||
    h.endsWith(" projects")
  ) {
    return "projects";
  }
  if (
    h === "education" ||
    h === "academic background" ||
    h === "education training" ||
    h === "education and training"
  ) {
    return "education";
  }
  if (
    h === "certifications" ||
    h === "certificates" ||
    h === "publications awards" ||
    h === "publications and awards"
  ) {
    return "certifications";
  }
  if (h === "languages") {
    return "languages";
  }
  if (
    h === "key metrics" ||
    h === "verified metrics" ||
    h === "metrics" ||
    h === "verified achievements"
  ) {
    return "metrics";
  }
  return "unknown";
}

/**
 * Deterministically parses Master CV Markdown into structured career sections while
 * reporting unparsed sections and low-confidence parses so existing records are never lost.
 */
export function parseCvMarkdown(markdown: string): ParsedCvMarkdownResult {
  const dedupedMd = deduplicateRepeatedCvMarkdownSections(markdown);
  const normalized = dedupedMd.markdown.replace(/\r\n?/g, "\n").trim();
  const lines = normalized.split("\n");

  const result: ParsedCvMarkdownResult = {
    identity: {
      fullName: "",
      headline: "",
      location: "",
      links: [],
    },
    summaries: [],
    experience: [],
    skills: [],
    projects: [],
    education: [],
    certifications: [],
    languages: [],
    verifiedMetrics: [],
    presentSections: [],
    unparsedSections: [],
    warnings: [],
    confidence: "low",
  };

  if (!normalized) {
    return result;
  }

  let currentSection: ReturnType<typeof classifyHeading> | null = null;
  let currentRawHeading = "";
  let sectionBuffer: string[] = [];
  const seenUnknownHeadings = new Set<string>();
  const seenLinkUrls = new Set<string>();

  const pushUniqueLink = (label: string, url: string): void => {
    const norm = url.trim().toLowerCase();
    if (!norm || seenLinkUrls.has(norm)) return;
    seenLinkUrls.add(norm);
    result.identity.links.push({
      label: canonicalizeProfileLinkLabel(label, url),
      url: url.trim().slice(0, 300),
    });
  };

  const flushUnknownSection = (): void => {
    if (currentSection === "unknown" && currentRawHeading) {
      const content = sectionBuffer.join("\n").trim();
      if (content) {
        result.unparsedSections.push({ heading: currentRawHeading, content });
        const headingKey = normKey(currentRawHeading);
        if (!seenUnknownHeadings.has(headingKey)) {
          seenUnknownHeadings.add(headingKey);
          result.warnings.push(
            `Section "## ${currentRawHeading}" does not map to a standard field and will stay in Markdown only.`,
          );
        }
      }
    }
    sectionBuffer = [];
  };

  let skillCategory = "Confirmed";
  let currentExp: ParsedCvSectionExperience | null = null;
  let summaryLines: string[] = [];

  const flushExperience = (): void => {
    if (currentExp && (currentExp.role || currentExp.company || currentExp.bullets.length > 0)) {
      const expKey = `${normKey(currentExp.role)}::${normKey(currentExp.company)}::${normKey(currentExp.startDate)}::${currentExp.current ? "present" : normKey(currentExp.endDate)}`;
      if (
        !result.experience.some(
          (e) =>
            `${normKey(e.role)}::${normKey(e.company)}::${normKey(e.startDate)}::${e.current ? "present" : normKey(e.endDate)}` ===
            expKey,
        )
      ) {
        result.experience.push(currentExp);
      }
    }
    currentExp = null;
  };

  const flushSummary = (): void => {
    const text = summaryLines.join("\n").trim();
    if (text) {
      const textNorm = normKey(text);
      if (!result.summaries.some((s) => normKey(s.text) === textNorm)) {
        result.summaries.push({ label: currentRawHeading || "Professional Summary", text });
      }
    }
    summaryLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (line.startsWith("# ") && currentSection === null) {
      result.identity.fullName = stripMdBold(line.slice(2)).slice(0, 140);
      continue;
    }

    if (line.startsWith("## ")) {
      flushExperience();
      flushSummary();
      flushUnknownSection();
      currentRawHeading = line.slice(3).trim();
      currentSection = classifyHeading(currentRawHeading);
      if (currentSection !== "unknown" && !result.presentSections.includes(currentSection)) {
        result.presentSections.push(currentSection);
      }
      skillCategory = "Confirmed";
      continue;
    }

    if (!line) {
      if (currentSection === "summary" && summaryLines.length > 0) {
        summaryLines.push("");
      }
      continue;
    }

    // Header / contact lines before first ## heading
    if (currentSection === null) {
      if (!result.identity.headline && /^\*\*.+\*\*$/.test(line)) {
        result.identity.headline = stripMdBold(line).slice(0, 200);
        continue;
      }
      if (
        line.includes("|") ||
        /https?:\/\//i.test(line) ||
        /\b(?:email|phone|tel|mobile)\s*:/i.test(line)
      ) {
        const extractedLinks = extractStructuredLinksFromText(line);
        for (const l of extractedLinks.links) {
          pushUniqueLink(l.label, l.url);
        }
        const remainingParts = extractedLinks.leftoverText
          .split(/\s*\|\s*/)
          .map((p) => p.trim())
          .filter(Boolean);
        for (const part of remainingParts) {
          const emailMatch = /^(?:email\s*:\s*)?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})$/i.exec(part);
          if (emailMatch) {
            if (!result.identity.email) result.identity.email = emailMatch[1].trim();
            continue;
          }
          const phoneMatch = /^(?:phone|tel|mobile)\s*:\s*(.+)$/i.exec(part);
          if (phoneMatch) {
            if (!result.identity.phone) result.identity.phone = phoneMatch[1].trim();
            continue;
          }
          if (!result.identity.location) {
            result.identity.location = part.slice(0, 120);
          }
        }
        continue;
      }
      if (!result.identity.headline && result.identity.fullName) {
        result.identity.headline = stripMdBold(line).slice(0, 200);
        continue;
      }
      if (
        result.identity.fullName &&
        result.identity.headline &&
        !result.identity.location &&
        line.length <= 80 &&
        !/[.!?]$/.test(line)
      ) {
        result.identity.location = line.slice(0, 120);
      }
      continue;
    }

    if (currentSection === "links") {
      const extracted = extractStructuredLinksFromText(line);
      for (const l of extracted.links) {
        if (isProfileLinkUrlOrLabel(l.label, l.url) || extracted.links.length > 0) {
          pushUniqueLink(l.label, l.url);
        }
      }
      if (extracted.leftoverText && extracted.links.length === 0) {
        // Preserve non-link text in an unparsed note if needed without emitting Selected Links warning
        result.unparsedSections.push({ heading: currentRawHeading || "Links", content: extracted.leftoverText });
      }
      continue;
    }

    if (currentSection === "unknown") {
      sectionBuffer.push(rawLine);
      continue;
    }

    if (currentSection === "summary") {
      summaryLines.push(line.replace(/^[-*•]\s+/, ""));
      continue;
    }

    if (currentSection === "experience") {
      if (line.startsWith("### ")) {
        flushExperience();
        let headerBody = line.slice(4).trim();
        let startDate = "";
        let endDate = "";
        let current = false;

        const parenDateMatch = /\(([^()]+)\)\s*$/.exec(headerBody);
        if (parenDateMatch) {
          const parsedDates = splitDateRangeFromHeader(parenDateMatch[1]);
          startDate = parsedDates.startDate;
          endDate = parsedDates.endDate;
          current = parsedDates.current;
          headerBody = headerBody.slice(0, parenDateMatch.index).trim();
        }

        let role = headerBody;
        let company = "";
        const sepMatch = /\s+(?:—|–|@|\|)\s+/.exec(headerBody);
        if (sepMatch) {
          role = headerBody.slice(0, sepMatch.index).trim();
          company = headerBody.slice(sepMatch.index + sepMatch[0].length).trim();
        }

        currentExp = {
          role: stripMdBold(role).slice(0, 160),
          company: stripMdBold(company).slice(0, 160),
          startDate: startDate.slice(0, 60),
          endDate: endDate.slice(0, 60),
          current,
          summary: "",
          bullets: [],
        };
        continue;
      }

      if (/^[-*•]\s+/.test(line)) {
        const bulletText = line.replace(/^[-*•]\s+/, "").trim();
        if (!currentExp) {
          currentExp = {
            role: "Experience",
            company: "",
            startDate: "",
            endDate: "",
            current: false,
            summary: "",
            bullets: [],
          };
        }
        if (bulletText) {
          currentExp.bullets.push(bulletText.slice(0, 500));
        }
        continue;
      }

      if (currentExp) {
        currentExp.summary = currentExp.summary
          ? `${currentExp.summary} ${line}`.slice(0, 1000)
          : line.slice(0, 1000);
      }
      continue;
    }

    if (currentSection === "skills") {
      if (line.startsWith("### ")) {
        skillCategory = stripMdBold(line.slice(4)).slice(0, 60) || "Confirmed";
        continue;
      }
      if (/^[-*•]\s+/.test(line)) {
        const item = line.replace(/^[-*•]\s+/, "").trim();
        const boldMatch = /^\*\*(.+?)\*\*(?:\s*\((core|proficient|familiar)\))?(?:\s*(?:—|-|:)\s*(.*))?$/i.exec(
          item,
        );
        if (boldMatch) {
          const profRaw = (boldMatch[2] || "proficient").toLowerCase();
          result.skills.push({
            name: boldMatch[1].trim().slice(0, 100),
            category: skillCategory,
            proficiency:
              profRaw === "core" || profRaw === "familiar" ? profRaw : "proficient",
            evidence: (boldMatch[3] || "").trim().slice(0, 300),
          });
        } else {
          result.skills.push({
            name: stripMdBold(item).slice(0, 100),
            category: skillCategory,
            proficiency: "proficient",
            evidence: "",
          });
        }
        continue;
      }
      const inlineTokens = line
        .split(/\s*(?:•|,|\|)\s*/)
        .map((t) => stripMdBold(t))
        .filter(Boolean);
      for (const token of inlineTokens) {
        result.skills.push({
          name: token.slice(0, 100),
          category: skillCategory,
          proficiency: "proficient",
          evidence: "",
        });
      }
      continue;
    }

    if (currentSection === "projects") {
      const cleanLine = line.replace(/^[-*•]\s+/, "").trim();
      const urlMatch = /\((https?:\/\/[^)]+)\)\s*$/.exec(cleanLine);
      const url = urlMatch ? urlMatch[1].trim().slice(0, 300) : "";
      const bodyWithoutUrl = urlMatch ? cleanLine.slice(0, urlMatch.index).trim() : cleanLine;
      const boldSplit = /^\*\*(.+?)\*\*(?:\s*(?::|—|-)\s*(.*))?$/.exec(bodyWithoutUrl);
      if (boldSplit) {
        result.projects.push({
          name: boldSplit[1].trim().slice(0, 140),
          description: (boldSplit[2] || "").trim().slice(0, 500),
          url,
        });
      } else {
        const colonIdx = bodyWithoutUrl.indexOf(":");
        result.projects.push({
          name: (colonIdx > 0 ? bodyWithoutUrl.slice(0, colonIdx) : bodyWithoutUrl)
            .trim()
            .slice(0, 140),
          description: (colonIdx > 0 ? bodyWithoutUrl.slice(colonIdx + 1) : "")
            .trim()
            .slice(0, 500),
          url,
        });
      }
      continue;
    }

    if (currentSection === "education") {
      const cleanLine = line.replace(/^[-*•]\s+/, "").trim();
      const parts = cleanLine.split(/\s+(?:—|–|\|)\s+/).map((p) => stripMdBold(p)).filter(Boolean);
      result.education.push({
        degree: (parts[0] || cleanLine).slice(0, 160),
        institution: (parts[1] || "").slice(0, 160),
        dateRange: (parts[2] || "").slice(0, 80),
        details: (parts.slice(3).join(" · ") || "").slice(0, 400),
      });
      continue;
    }

    if (currentSection === "certifications") {
      const cleanLine = line.replace(/^[-*•]\s+/, "").trim();
      const parts = cleanLine.split(/\s+(?:—|–|\|)\s+/).map((p) => stripMdBold(p)).filter(Boolean);
      result.certifications.push({
        name: (parts[0] || cleanLine).slice(0, 160),
        issuer: (parts[1] || "").slice(0, 140),
        date: (parts[2] || "").slice(0, 60),
      });
      continue;
    }

    if (currentSection === "languages") {
      const cleanLine = line.replace(/^[-*•]\s+/, "").trim();
      const items = cleanLine.split(/\s*,\s*/).filter(Boolean);
      for (const item of items) {
        const profMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(item);
        if (profMatch) {
          result.languages.push({
            name: stripMdBold(profMatch[1]).slice(0, 60),
            proficiency: profMatch[2].trim().slice(0, 40),
          });
        } else {
          result.languages.push({
            name: stripMdBold(item).slice(0, 60),
            proficiency: "",
          });
        }
      }
      continue;
    }

    if (currentSection === "metrics") {
      const cleanLine = line.replace(/^[-*•]\s+/, "").trim();
      const isEstimate = /\[(?:user\s+)?estimate\]/i.test(cleanLine);
      const withoutTag = cleanLine.replace(/\[(?:user\s+)?estimate\]/gi, "").trim();
      const boldMetric = /^\*\*(.+?):\*\*\s*(.+)$/.exec(withoutTag) ?? /^(.+?):\s*(.+)$/.exec(withoutTag);
      if (boldMetric) {
        let rest = boldMetric[2].trim();
        let timeframe = "";
        const tfMatch = /\(([^)]+)\)\s*$/.exec(rest);
        if (tfMatch) {
          timeframe = tfMatch[1].trim();
          rest = rest.slice(0, tfMatch.index).trim();
        }
        const unitMatch = /^(\S+)\s+(.+)$/.exec(rest);
        result.verifiedMetrics.push({
          label: stripMdBold(boldMetric[1]).slice(0, 120),
          value: (unitMatch ? unitMatch[1] : rest).slice(0, 60),
          unit: (unitMatch ? unitMatch[2] : "").slice(0, 40),
          timeframe: timeframe.slice(0, 60),
          isEstimate,
        });
      }
    }
  }

  flushExperience();
  flushSummary();
  flushUnknownSection();

  const structuralCount =
    (result.identity.fullName ? 1 : 0) +
    (result.summaries.length > 0 ? 1 : 0) +
    (result.experience.length > 0 ? 1 : 0) +
    (result.skills.length > 0 ? 1 : 0) +
    (result.education.length > 0 ? 1 : 0) +
    (result.projects.length > 0 ? 1 : 0);

  if (structuralCount === 0 && normalized.length > 40) {
    result.confidence = "low";
    result.warnings.push(
      "Could not detect standard CV headings (# Name, ## Summary, ## Experience, ## Skills). Existing structured career records were preserved.",
    );
  } else if (result.unparsedSections.length > 0 || structuralCount < 2) {
    result.confidence = "medium";
  } else {
    result.confidence = "high";
  }

  return result;
}

export interface MergeCvMarkdownResult {
  profile: MasterProfile;
  warnings: string[];
  stats: {
    matchedCount: number;
    addedCount: number;
    preservedUnparsedCount: number;
  };
}

function retainUnverifiedItems<T extends { provenance: MasterProvenance }>(items: T[]): T[] {
  return items.filter((item) => item.provenance.verification === "ai-suggested");
}

/**
 * Merges parsed Master CV Markdown back into `MasterProfile` structured records while
 * preserving provenance on unchanged items, keeping `ai-suggested` items isolated from
 * silent promotion, and retaining fields Markdown cannot represent.
 */
export function mergeParsedCvIntoMasterProfile(
  profile: MasterProfile,
  parsed: ParsedCvMarkdownResult,
  opts?: { now?: number; forceLowConfidence?: boolean },
): MergeCvMarkdownResult {
  const now = opts?.now ?? Date.now();
  const warnings = [...parsed.warnings];
  let matchedCount = 0;
  let addedCount = 0;
  let preservedUnparsedCount = 0;

  const hasExistingRecords =
    profile.summaries.length > 0 ||
    profile.experience.length > 0 ||
    profile.skills.length > 0 ||
    profile.education.length > 0;

  if (parsed.confidence === "low" && hasExistingRecords && !opts?.forceLowConfidence) {
    return {
      profile,
      warnings,
      stats: { matchedCount: 0, addedCount: 0, preservedUnparsedCount: 1 },
    };
  }

  const sectionSet = new Set(parsed.presentSections);

  // 1. Identity (preserves workPreferences, targetCountry, targetRegions)
  const existingLinksByUrl = new Map<string, MasterLink>(
    profile.identity.links.map((l) => [l.url.trim().toLowerCase(), l]),
  );
  const nextLinks: MasterLink[] =
    parsed.identity.links.length > 0
      ? parsed.identity.links.map((l) => {
          const matched = existingLinksByUrl.get(l.url.trim().toLowerCase());
          return matched
            ? { ...matched, label: l.label || matched.label }
            : { id: createCareerId("lnk"), label: l.label, url: l.url };
        })
      : profile.identity.links;

  const prevFieldProv = profile.identity.fieldProvenance ?? {};
  const nextFieldProv = { ...prevFieldProv };
  const stampMarkdownIdentity = (
    field: "fullName" | "headline" | "location",
    nextVal: string,
    prevVal: string,
  ): void => {
    if (!nextVal) return;
    const prev = nextFieldProv[field];
    const changed = normKey(nextVal) !== normKey(prevVal);
    const mdSource = {
      sourceType: "manual" as const,
      sourceLabel: "Master CV Markdown",
      addedAt: prev?.updatedAt ?? now,
      updatedAt: now,
    };
    nextFieldProv[field] = {
      sourceType: changed ? "manual" : prev?.sourceType ?? "manual",
      sourceLabel: changed ? "Master CV Markdown" : prev?.sourceLabel ?? "Master CV Markdown",
      verification: "user-confirmed",
      updatedAt: changed ? now : prev?.updatedAt ?? now,
      lastConfirmedAt: now,
      sources: mergeSourceAttributions(prev?.sources ?? [], [mdSource]),
    };
  };

  const nextFullName = parsed.identity.fullName || profile.identity.fullName;
  const nextHeadline = parsed.identity.fullName
    ? parsed.identity.headline
    : parsed.identity.headline || profile.identity.headline;
  const nextLocation = parsed.identity.fullName
    ? parsed.identity.location
    : parsed.identity.location || profile.identity.location;
  stampMarkdownIdentity("fullName", nextFullName, profile.identity.fullName);
  stampMarkdownIdentity("headline", nextHeadline, profile.identity.headline);
  stampMarkdownIdentity("location", nextLocation, profile.identity.location);

  const nextIdentity: MasterIdentity = {
    ...profile.identity,
    fullName: nextFullName,
    headline: nextHeadline,
    location: nextLocation,
    links: nextLinks,
    ...(Object.keys(nextFieldProv).length > 0 ? { fieldProvenance: nextFieldProv } : {}),
  };

  // 2. Authoritative Professional Summary (single record, preserving all sources & non-summary notes)
  let nextProfSummary: MasterProfessionalSummary | undefined = profile.professionalSummary;
  let nextSummaries: MasterSummary[] = profile.summaries;
  if (sectionSet.has("summary") && parsed.summaries.length > 0) {
    const primaryParsed = parsed.summaries[0];
    const nonSummaryConfirmed = profile.summaries.filter(
      (s) => s.provenance.verification !== "ai-suggested" && !isProfessionalSummaryRecord(s),
    );
    const unverifiedExisting = retainUnverifiedItems(profile.summaries);
    preservedUnparsedCount += unverifiedExisting.length;
    const mdSource = {
      sourceType: "manual" as const,
      sourceLabel: "Master CV Markdown",
      addedAt: nextProfSummary?.updatedAt ?? now,
      updatedAt: now,
    };

    if (nextProfSummary) {
      matchedCount += 1;
      const textChanged = normKey(nextProfSummary.text) !== normKey(primaryParsed.text);
      const nextHistory = textChanged
        ? [
            ...nextProfSummary.history.slice(-11),
            {
              id: createCareerId("sumv"),
              text: nextProfSummary.text,
              state: nextProfSummary.state,
              savedAt: nextProfSummary.updatedAt,
              sourceLabel: nextProfSummary.sourceLabel,
              note: "Updated via Master CV Markdown",
            },
          ]
        : nextProfSummary.history;
      nextProfSummary = {
        ...nextProfSummary,
        text: primaryParsed.text,
        state: textChanged ? "user-edited" : nextProfSummary.state,
        updatedAt: textChanged ? now : nextProfSummary.updatedAt,
        lastConfirmedAt: now,
        sourceLabel: textChanged ? "Master CV Markdown" : nextProfSummary.sourceLabel,
        sources: mergeSourceAttributions(nextProfSummary.sources, [mdSource]),
        history: nextHistory,
      };
    } else {
      const existingSummaryRec = profile.summaries.find(
        (s) => s.provenance.verification !== "ai-suggested" && isProfessionalSummaryRecord(s),
      );
      if (existingSummaryRec) {
        matchedCount += 1;
      } else {
        addedCount += 1;
      }
      const baseSources = existingSummaryRec
        ? mergeSourceAttributions(
            existingSummaryRec.provenance.sources ?? [
              {
                sourceType: existingSummaryRec.provenance.sourceType,
                sourceLabel: existingSummaryRec.provenance.sourceLabel,
                addedAt: existingSummaryRec.provenance.addedAt,
                updatedAt: existingSummaryRec.provenance.updatedAt,
              },
            ],
            [mdSource],
          )
        : [mdSource];
      const textChanged = existingSummaryRec
        ? normKey(existingSummaryRec.text) !== normKey(primaryParsed.text)
        : false;
      nextProfSummary = {
        text: primaryParsed.text,
        state: "confirmed",
        includeInAiContext: existingSummaryRec?.provenance.includeInAiContext ?? true,
        updatedAt: textChanged ? now : existingSummaryRec?.provenance.updatedAt ?? now,
        lastConfirmedAt: now,
        sourceLabel: existingSummaryRec && !textChanged ? existingSummaryRec.provenance.sourceLabel : "Master CV Markdown",
        sources: baseSources,
        sourceFactIds: [],
        sourceFactFingerprint: "",
        history: [],
      };
    }
    nextSummaries = [...nonSummaryConfirmed, ...unverifiedExisting];
  } else if (sectionSet.has("summary")) {
    const confirmedExisting = profile.summaries.filter(
      (s) => s.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.summaries);
    preservedUnparsedCount += unverifiedExisting.length;
    nextSummaries = [...confirmedExisting, ...unverifiedExisting];
  } else if (profile.summaries.length > 0) {
    preservedUnparsedCount += profile.summaries.length;
  }

  // 3. Experience
  let nextExperience: MasterExperience[] = profile.experience;
  if (sectionSet.has("experience")) {
    const confirmedExisting = profile.experience.filter(
      (e) => e.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.experience);
    preservedUnparsedCount += unverifiedExisting.length;

    const mapped: MasterExperience[] = parsed.experience.map((pe) => {
      const targetKey = `${normKey(pe.role)}::${normKey(pe.company)}`;
      const existing = confirmedExisting.find(
        (e) =>
          `${normKey(e.role)}::${normKey(e.company)}` === targetKey ||
          (pe.company && normKey(e.company) === normKey(pe.company) && normKey(e.role) === normKey(e.role)),
      );
      if (existing) {
        matchedCount += 1;
        const existingBulletMap = new Map(
          existing.bullets.map((b) => [normKey(b.text), b]),
        );
        const preservedAiBullets = existing.bullets.filter(
          (b) => b.provenance.verification === "ai-suggested",
        );
        const mappedBullets = pe.bullets.map((text) => {
          const prevB = existingBulletMap.get(normKey(text));
          if (prevB && prevB.provenance.verification !== "ai-suggested") {
            matchedCount += 1;
            return prevB;
          }
          addedCount += 1;
          return {
            id: createCareerId("bul"),
            text,
            provenance: createMasterProvenance(
              { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
              now,
            ),
          };
        });
        return {
          ...existing,
          role: pe.role || existing.role,
          company: pe.company || existing.company,
          startDate: pe.startDate,
          endDate: pe.current ? "" : pe.endDate,
          current: pe.current,
          summary: pe.summary,
          bullets: [...mappedBullets, ...preservedAiBullets],
          provenance: { ...existing.provenance, updatedAt: now },
        };
      }

      addedCount += 1;
      const manualProv = createMasterProvenance(
        { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
        now,
      );
      return {
        id: createCareerId("exp"),
        role: pe.role,
        company: pe.company,
        location: "",
        startDate: pe.startDate,
        endDate: pe.endDate,
        current: pe.current,
        summary: pe.summary,
        responsibilities: [],
        bullets: pe.bullets.map((text) => ({
          id: createCareerId("bul"),
          text,
          provenance: manualProv,
        })),
        skillsUsed: [],
        provenance: manualProv,
      };
    });
    nextExperience = [...mapped, ...unverifiedExisting];
  } else if (profile.experience.length > 0) {
    preservedUnparsedCount += profile.experience.length;
  }

  // 4. Skills
  let nextSkills: MasterSkill[] = profile.skills;
  if (sectionSet.has("skills")) {
    const confirmedExisting = profile.skills.filter(
      (s) => s.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.skills);
    preservedUnparsedCount += unverifiedExisting.length;
    const byName = new Map(confirmedExisting.map((s) => [normKey(s.name), s]));

    const mapped: MasterSkill[] = parsed.skills.map((ps) => {
      const prev = byName.get(normKey(ps.name));
      if (prev) {
        matchedCount += 1;
        return {
          ...prev,
          category: ps.category !== "Confirmed" ? ps.category : prev.category,
          proficiency: ps.proficiency || prev.proficiency,
          evidence: ps.evidence,
        };
      }
      addedCount += 1;
      return {
        id: createCareerId("skl"),
        name: ps.name,
        category: ps.category || "Confirmed",
        proficiency: ps.proficiency || "proficient",
        evidence: ps.evidence || "",
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
          now,
        ),
      };
    });
    nextSkills = [...mapped, ...unverifiedExisting];
  } else if (profile.skills.length > 0) {
    preservedUnparsedCount += profile.skills.length;
  }

  // 5. Projects
  let nextProjects: MasterProject[] = profile.projects;
  if (sectionSet.has("projects")) {
    const confirmedExisting = profile.projects.filter(
      (p) => p.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.projects);
    preservedUnparsedCount += unverifiedExisting.length;
    const byName = new Map(confirmedExisting.map((p) => [normKey(p.name), p]));

    const mapped: MasterProject[] = parsed.projects.map((pp) => {
      const prev = byName.get(normKey(pp.name));
      if (prev) {
        matchedCount += 1;
        return {
          ...prev,
          description: pp.description,
          url: pp.url,
          provenance: { ...prev.provenance, updatedAt: now },
        };
      }
      addedCount += 1;
      return {
        id: createCareerId("prj"),
        name: pp.name,
        description: pp.description,
        technologies: [],
        url: pp.url,
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
          now,
        ),
      };
    });
    nextProjects = [...mapped, ...unverifiedExisting];
  } else if (profile.projects.length > 0) {
    preservedUnparsedCount += profile.projects.length;
  }

  // 6. Education
  let nextEducation: MasterEducation[] = profile.education;
  if (sectionSet.has("education")) {
    const confirmedExisting = profile.education.filter(
      (e) => e.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.education);
    preservedUnparsedCount += unverifiedExisting.length;
    const byKey = new Map(
      confirmedExisting.map((e) => [`${normKey(e.degree)}::${normKey(e.institution)}`, e]),
    );

    const mapped: MasterEducation[] = parsed.education.map((pe) => {
      const prev =
        byKey.get(`${normKey(pe.degree)}::${normKey(pe.institution)}`) ??
        confirmedExisting.find((e) => normKey(e.degree) === normKey(pe.degree));
      if (prev) {
        matchedCount += 1;
        return {
          ...prev,
          institution: pe.institution || prev.institution,
          dateRange: pe.dateRange,
          details: pe.details,
        };
      }
      addedCount += 1;
      return {
        id: createCareerId("edu"),
        institution: pe.institution,
        degree: pe.degree,
        dateRange: pe.dateRange,
        details: pe.details,
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
          now,
        ),
      };
    });
    nextEducation = [...mapped, ...unverifiedExisting];
  } else if (profile.education.length > 0) {
    preservedUnparsedCount += profile.education.length;
  }

  // 7. Certifications
  let nextCertifications: MasterCertification[] = profile.certifications;
  if (sectionSet.has("certifications")) {
    const confirmedExisting = profile.certifications.filter(
      (c) => c.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.certifications);
    preservedUnparsedCount += unverifiedExisting.length;
    const byName = new Map(confirmedExisting.map((c) => [normKey(c.name), c]));

    const mapped: MasterCertification[] = parsed.certifications.map((pc) => {
      const prev = byName.get(normKey(pc.name));
      if (prev) {
        matchedCount += 1;
        return { ...prev, issuer: pc.issuer || prev.issuer, date: pc.date || prev.date };
      }
      addedCount += 1;
      return {
        id: createCareerId("crt"),
        name: pc.name,
        issuer: pc.issuer,
        date: pc.date,
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
          now,
        ),
      };
    });
    nextCertifications = [...mapped, ...unverifiedExisting];
  } else if (profile.certifications.length > 0) {
    preservedUnparsedCount += profile.certifications.length;
  }

  // 8. Languages
  let nextLanguages: MasterLanguage[] = profile.languages;
  if (sectionSet.has("languages")) {
    const confirmedExisting = profile.languages.filter(
      (l) => l.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.languages);
    preservedUnparsedCount += unverifiedExisting.length;
    const byName = new Map(confirmedExisting.map((l) => [normKey(l.name), l]));

    const mapped: MasterLanguage[] = parsed.languages.map((pl) => {
      const prev = byName.get(normKey(pl.name));
      if (prev) {
        matchedCount += 1;
        return { ...prev, proficiency: pl.proficiency || prev.proficiency };
      }
      addedCount += 1;
      return {
        id: createCareerId("lng"),
        name: pl.name,
        proficiency: pl.proficiency,
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Master CV Markdown", verification: "user-confirmed" },
          now,
        ),
      };
    });
    nextLanguages = [...mapped, ...unverifiedExisting];
  } else if (profile.languages.length > 0) {
    preservedUnparsedCount += profile.languages.length;
  }

  // 9. Verified metrics
  let nextMetrics: MasterMetric[] = profile.verifiedMetrics;
  if (sectionSet.has("metrics")) {
    const confirmedExisting = profile.verifiedMetrics.filter(
      (m) => m.provenance.verification !== "ai-suggested",
    );
    const unverifiedExisting = retainUnverifiedItems(profile.verifiedMetrics);
    preservedUnparsedCount += unverifiedExisting.length;
    const byLabel = new Map(confirmedExisting.map((m) => [normKey(m.label), m]));

    const mapped: MasterMetric[] = parsed.verifiedMetrics.map((pm) => {
      const prev = byLabel.get(normKey(pm.label));
      if (prev) {
        matchedCount += 1;
        return {
          ...prev,
          value: pm.value,
          unit: pm.unit || prev.unit,
          timeframe: pm.timeframe || prev.timeframe,
          isEstimate: pm.isEstimate || prev.isEstimate,
          provenance: {
            ...prev.provenance,
            verification: pm.isEstimate ? "user-estimate" : prev.provenance.verification,
            updatedAt: now,
          },
        };
      }
      addedCount += 1;
      return {
        id: createCareerId("met"),
        label: pm.label,
        value: pm.value,
        unit: pm.unit,
        timeframe: pm.timeframe,
        basisNote: pm.isEstimate ? "User estimate" : "Master CV entry",
        isEstimate: pm.isEstimate,
        provenance: createMasterProvenance(
          {
            sourceType: "manual",
            sourceLabel: "Master CV Markdown",
            verification: pm.isEstimate ? "user-estimate" : "user-confirmed",
          },
          now,
        ),
      };
    });
    nextMetrics = [...mapped, ...unverifiedExisting];
  } else if (profile.verifiedMetrics.length > 0) {
    preservedUnparsedCount += profile.verifiedMetrics.length;
  }

  const assembled: MasterProfile = {
    ...profile,
    updatedAt: now,
    identity: nextIdentity,
    summaries: nextSummaries,
    ...(nextProfSummary ? { professionalSummary: nextProfSummary } : {}),
    experience: nextExperience,
    skills: nextSkills,
    projects: nextProjects,
    education: nextEducation,
    certifications: nextCertifications,
    languages: nextLanguages,
    verifiedMetrics: nextMetrics,
  };
  const deduped = deduplicateMasterProfile(assembled, now);
  return {
    profile: deduped.profile,
    warnings,
    stats: {
      matchedCount,
      addedCount,
      preservedUnparsedCount,
    },
  };
}
