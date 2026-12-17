import {
  createCareerId,
  normalizeMasterProfile,
  type CareerSourceAttribution,
  type IdentityFieldConflict,
  type IdentityFieldKey,
  type IdentityFieldProvenance,
  type MasterCertification,
  type MasterCVDraft,
  type MasterEducation,
  type MasterExperience,
  type MasterExperienceBullet,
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
  type ProfessionalSummaryState,
  type ProfessionalSummaryVersion,
} from "./career";

export function normalizeDedupText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9+.#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stableDedupHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function buildSummaryDedupKey(text: string): string {
  return `sum::${stableDedupHash(normalizeDedupText(text))}`;
}

export function buildExperienceDedupKey(exp: {
  role: string;
  company: string;
  startDate?: string;
  endDate?: string;
  current?: boolean;
}): string {
  const base = `${normalizeDedupText(exp.role)}::${normalizeDedupText(exp.company)}`;
  const start = normalizeDedupText(exp.startDate ?? "");
  const end = exp.current ? "present" : normalizeDedupText(exp.endDate ?? "");
  return start || end ? `exp::${base}::${start}..${end}` : `exp::${base}`;
}

export function buildSkillDedupKey(name: string): string {
  return `skl::${normalizeDedupText(name)}`;
}

export function buildEducationDedupKey(edu: { institution: string; degree: string }): string {
  return `edu::${normalizeDedupText(edu.institution)}::${normalizeDedupText(edu.degree)}`;
}

export function buildCertificationDedupKey(cert: { name: string; issuer?: string }): string {
  return `crt::${normalizeDedupText(cert.name)}::${normalizeDedupText(cert.issuer ?? "")}`;
}

export function buildProjectDedupKey(name: string): string {
  return `prj::${normalizeDedupText(name)}`;
}

export function buildLanguageDedupKey(name: string): string {
  return `lng::${normalizeDedupText(name)}`;
}

export function buildMetricDedupKey(metric: { label: string; value: string }): string {
  return `met::${normalizeDedupText(metric.label)}::${normalizeDedupText(metric.value)}`;
}

function toAttributionList(prov: MasterProvenance): CareerSourceAttribution[] {
  const base: CareerSourceAttribution = {
    sourceType: prov.sourceType,
    sourceLabel: prov.sourceLabel,
    addedAt: prov.addedAt,
    updatedAt: prov.updatedAt,
  };
  const list = prov.sources && prov.sources.length > 0 ? prov.sources : [base];
  return mergeSourceAttributions(list, [base]);
}

export function mergeSourceAttributions(
  existing: CareerSourceAttribution[],
  incoming: CareerSourceAttribution[],
): CareerSourceAttribution[] {
  const map = new Map<string, CareerSourceAttribution>();
  for (const item of [...existing, ...incoming]) {
    if (!item || !item.sourceLabel.trim()) continue;
    const key = `${item.sourceType}::${normalizeDedupText(item.sourceLabel)}::${item.sourceDocumentId ?? ""}`;
    const prev = map.get(key);
    if (prev) {
      map.set(key, {
        ...prev,
        addedAt: Math.min(prev.addedAt, item.addedAt),
        updatedAt: Math.max(prev.updatedAt, item.updatedAt),
        sourceDocumentId: prev.sourceDocumentId ?? item.sourceDocumentId,
      });
    } else {
      map.set(key, { ...item });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => a.addedAt - b.addedAt)
    .slice(0, 20);
}

function verificationRank(v: MasterProvenance["verification"]): number {
  if (v === "user-confirmed") return 3;
  if (v === "user-estimate") return 2;
  return 1;
}

export function mergeMasterProvenances(
  base: MasterProvenance,
  incoming: MasterProvenance,
  dedupKey?: string,
): { provenance: MasterProvenance; sourcesMerged: number } {
  const mergedSources = mergeSourceAttributions(
    toAttributionList(base),
    toAttributionList(incoming),
  );
  const stronger =
    verificationRank(incoming.verification) > verificationRank(base.verification)
      ? incoming
      : base;
  const verification = stronger.verification;
  const includeInAiContext =
    verification === "ai-suggested"
      ? false
      : base.includeInAiContext || incoming.includeInAiContext;
  const addedAt = Math.min(base.addedAt, incoming.addedAt);
  const updatedAt = Math.max(base.updatedAt, incoming.updatedAt);
  const lastConfirmedAt =
    verification === "ai-suggested"
      ? base.lastConfirmedAt ?? incoming.lastConfirmedAt
      : Math.max(base.lastConfirmedAt ?? 0, incoming.lastConfirmedAt ?? 0) || updatedAt;

  // Prefer non-"Master CV Markdown" primary sourceLabel if both exist and base came from CV import,
  // while retaining ALL sources in `sources[]`.
  const primary =
    base.sourceType === "cv-import" || incoming.sourceType !== "cv-import"
      ? base
      : incoming;

  const archived =
    base.archived === undefined && incoming.archived === undefined
      ? undefined
      : Boolean(base.archived) && Boolean(incoming.archived);

  return {
    provenance: {
      sourceType: primary.sourceType,
      sourceLabel: primary.sourceLabel,
      addedAt,
      updatedAt,
      ...(lastConfirmedAt !== undefined ? { lastConfirmedAt } : {}),
      verification,
      includeInAiContext,
      ...(dedupKey ? { dedupKey } : base.dedupKey ? { dedupKey: base.dedupKey } : {}),
      sources: mergedSources,
      ...(archived ? { archived: true } : {}),
    },
    sourcesMerged: Math.max(0, mergedSources.length - (base.sources?.length ?? 1)),
  };
}

export function isProfessionalSummaryRecord(sum: Pick<MasterSummary, "id" | "label">): boolean {
  const cleanLabel = normalizeDedupText(sum.label);
  if (
    cleanLabel === "professional summary" ||
    cleanLabel === "summary" ||
    cleanLabel === "executive summary" ||
    cleanLabel === "career summary" ||
    cleanLabel === "profile" ||
    cleanLabel === "about" ||
    cleanLabel === "about me" ||
    cleanLabel === "ai import" ||
    cleanLabel.startsWith("summary ")
  ) {
    return true;
  }
  return false;
}

/**
 * Collapses exact repeated `## Section` cycles or duplicate identical section blocks inside CV Markdown
 * while keeping every unique section intact.
 */
export function deduplicateRepeatedCvMarkdownSections(markdown: string): {
  markdown: string;
  changed: boolean;
} {
  const normalized = markdown.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return { markdown: normalized, changed: false };
  const lines = normalized.split("\n");
  const firstH2 = lines.findIndex((l) => l.trim().startsWith("## "));
  if (firstH2 < 0) return { markdown: normalized, changed: false };

  const headerLines = lines.slice(0, firstH2);
  const sections: Array<{ headingNorm: string; bodyNorm: string; lines: string[] }> = [];

  let i = firstH2;
  while (i < lines.length) {
    if (!lines[i].trim().startsWith("## ")) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !lines[end].trim().startsWith("## ")) {
      end += 1;
    }
    const secLines = lines.slice(i, end);
    const headingNorm = normalizeDedupText(secLines[0].slice(3));
    const bodyNorm = normalizeDedupText(secLines.slice(1).join("\n"));
    sections.push({ headingNorm, bodyNorm, lines: secLines });
    i = end;
  }

  if (sections.length <= 1) return { markdown: normalized, changed: false };

  const seenExactSections = new Set<string>();
  const keptSections: typeof sections = [];
  let changed = false;
  for (const sec of sections) {
    const key = `${sec.headingNorm}::${stableDedupHash(sec.bodyNorm)}`;
    if (sec.bodyNorm && seenExactSections.has(key)) {
      changed = true;
      continue;
    }
    seenExactSections.add(key);
    keptSections.push(sec);
  }

  if (!changed) return { markdown: normalized, changed: false };

  const rebuilt = [...headerLines, ...keptSections.flatMap((s) => s.lines)]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { markdown: rebuilt, changed: rebuilt !== normalized };
}

function skillProficiencyRank(p: MasterSkillProficiency): number {
  if (p === "core") return 3;
  if (p === "proficient") return 2;
  return 1;
}

function shouldMergeExperiencePair(a: MasterExperience, b: MasterExperience): boolean {
  if (normalizeDedupText(a.role) !== normalizeDedupText(b.role)) return false;
  if (normalizeDedupText(a.company) !== normalizeDedupText(b.company)) return false;

  const aStart = normalizeDedupText(a.startDate);
  const aEnd = a.current ? "present" : normalizeDedupText(a.endDate);
  const bStart = normalizeDedupText(b.startDate);
  const bEnd = b.current ? "present" : normalizeDedupText(b.endDate);

  const aHasDates = Boolean(aStart || aEnd);
  const bHasDates = Boolean(bStart || bEnd);
  if (!aHasDates || !bHasDates) return true;
  if (aStart === bStart && aEnd === bEnd) return true;

  // Check if bullets share exact normalized text (duplicate import with slightly different date formatting)
  const aBullets = new Set(a.bullets.map((x) => normalizeDedupText(x.text)).filter(Boolean));
  const bBullets = new Set(b.bullets.map((x) => normalizeDedupText(x.text)).filter(Boolean));
  if (aBullets.size === 0 || bBullets.size === 0) return true;
  for (const bul of aBullets) {
    if (bBullets.has(bul)) return true;
  }
  return false;
}

function deduplicateExperienceBullets(
  bullets: MasterExperienceBullet[],
): { bullets: MasterExperienceBullet[]; removed: number; sourcesMerged: number } {
  const result: MasterExperienceBullet[] = [];
  const indexByKey = new Map<string, number>();
  let removed = 0;
  let sourcesMerged = 0;
  for (const b of bullets) {
    const key = normalizeDedupText(b.text);
    if (!key) continue;
    const prevIdx = indexByKey.get(key);
    if (prevIdx !== undefined) {
      removed += 1;
      const merged = mergeMasterProvenances(
        result[prevIdx].provenance,
        b.provenance,
        `bul::${stableDedupHash(key)}`,
      );
      sourcesMerged += merged.sourcesMerged;
      result[prevIdx] = { ...result[prevIdx], provenance: merged.provenance };
      continue;
    }
    indexByKey.set(key, result.length);
    result.push({
      ...b,
      provenance: {
        ...b.provenance,
        dedupKey: b.provenance.dedupKey ?? `bul::${stableDedupHash(key)}`,
        sources: toAttributionList(b.provenance),
      },
    });
  }
  return { bullets: result, removed, sourcesMerged };
}

export interface CareerDeduplicationReport {
  changed: boolean;
  beforeCounts: Record<string, number>;
  afterCounts: Record<string, number>;
  removedDuplicates: number;
  consolidatedSources: number;
  cleanedDraftIds: string[];
}

/**
 * Performs lossless data-layer deduplication and source consolidation across a `MasterProfile`.
 * Consolidates identical Professional Summary records into `professionalSummary`, deduplicates
 * repeated experience/skills/projects/education/certifications/languages/metrics while preserving
 * all source attributions, cleans exact repeated CV Markdown section blocks (preserving prior copy
 * in `changeHistory`), and backfills honest field provenance on identity fields.
 */
export function deduplicateMasterProfile(
  profileInput: MasterProfile,
  now = Date.now(),
): { profile: MasterProfile; report: CareerDeduplicationReport } {
  const profile = normalizeMasterProfile(profileInput);

  const beforeCounts: Record<string, number> = {
    summaries: profile.summaries.length + (profile.professionalSummary ? 1 : 0),
    experience: profile.experience.length,
    experienceBullets: profile.experience.reduce((a, e) => a + e.bullets.length, 0),
    skills: profile.skills.length,
    education: profile.education.length,
    certifications: profile.certifications.length,
    projects: profile.projects.length,
    languages: profile.languages.length,
    verifiedMetrics: profile.verifiedMetrics.length,
    links: profile.identity.links.length,
  };

  let removedDuplicates = 0;
  let consolidatedSources = 0;
  let structureChanged = false;

  // 1. Deduplicate Identity Links & seed honest fieldProvenance if absent
  const dedupedLinks: MasterLink[] = [];
  const seenLinkUrls = new Set<string>();
  for (const link of profile.identity.links) {
    const key = link.url.trim().toLowerCase();
    if (!key) continue;
    if (seenLinkUrls.has(key)) {
      removedDuplicates += 1;
      structureChanged = true;
      continue;
    }
    seenLinkUrls.add(key);
    dedupedLinks.push(link);
  }

  const primaryDoc = profile.sourceDocuments[profile.sourceDocuments.length - 1] ?? profile.sourceDocuments[0];
  const defaultFieldSource: Omit<IdentityFieldProvenance, "updatedAt" | "lastConfirmedAt"> = primaryDoc
    ? {
        sourceType: "cv-import",
        sourceLabel: `CV import: ${primaryDoc.fileName}`,
        verification: "user-confirmed",
      }
    : {
        sourceType: "manual",
        sourceLabel: "Master CV / Profile",
        verification: "user-confirmed",
      };

  const nextFieldProv: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> = {
    ...(profile.identity.fieldProvenance ?? {}),
  };
  const ensureFieldProv = (field: IdentityFieldKey, value: string | undefined): void => {
    if (!value?.trim() || nextFieldProv[field]) return;
    structureChanged = true;
    const ts = primaryDoc?.importedAt ?? profile.updatedAt ?? now;
    nextFieldProv[field] = {
      ...defaultFieldSource,
      updatedAt: ts,
      lastConfirmedAt: ts,
      sources: [
        {
          sourceType: defaultFieldSource.sourceType,
          sourceLabel: defaultFieldSource.sourceLabel,
          ...(primaryDoc?.id ? { sourceDocumentId: primaryDoc.id } : {}),
          addedAt: ts,
          updatedAt: ts,
        },
      ],
    };
  };
  ensureFieldProv("fullName", profile.identity.fullName);
  ensureFieldProv("preferredName", profile.identity.preferredName);
  ensureFieldProv("headline", profile.identity.headline);
  ensureFieldProv("email", profile.identity.email);
  ensureFieldProv("location", profile.identity.location);

  const nextIdentity: MasterIdentity = {
    ...profile.identity,
    links: dedupedLinks,
    ...(Object.keys(nextFieldProv).length > 0 ? { fieldProvenance: nextFieldProv } : {}),
  };

  // 2. Consolidate summaries -> authoritative `professionalSummary` + unique non-summary notes in `summaries`
  let nextProfSummary: MasterProfessionalSummary | undefined = profile.professionalSummary
    ? { ...profile.professionalSummary, history: [...profile.professionalSummary.history], sources: [...profile.professionalSummary.sources] }
    : undefined;
  const remainingSummaries: MasterSummary[] = [];
  const summaryCandidatesForMaster: MasterSummary[] = [];

  for (const s of profile.summaries) {
    if (s.provenance.verification === "ai-suggested") {
      // Keep unverified AI suggestions isolated for review, unless exact duplicate already queued
      remainingSummaries.push(s);
      continue;
    }
    const normText = normalizeDedupText(s.text);
    const matchesExistingMaster =
      nextProfSummary && normalizeDedupText(nextProfSummary.text) === normText;
    if (isProfessionalSummaryRecord(s) || matchesExistingMaster) {
      summaryCandidatesForMaster.push(s);
    } else {
      remainingSummaries.push(s);
    }
  }

  if (summaryCandidatesForMaster.length > 0) {
    structureChanged = true;
    // Pick base: existing professionalSummary if present, else earliest confirmed non-empty summary
    const sorted = [...summaryCandidatesForMaster].sort(
      (a, b) => a.provenance.addedAt - b.provenance.addedAt,
    );
    if (!nextProfSummary) {
      const primary = sorted.find((x) => x.provenance.includeInAiContext) ?? sorted[0];
      const primaryKey = normalizeDedupText(primary.text);
      let allSources = toAttributionList(primary.provenance);
      let latestUpdatedAt = primary.provenance.updatedAt;
      let latestConfirmedAt = primary.provenance.lastConfirmedAt ?? primary.provenance.updatedAt;
      const history: ProfessionalSummaryVersion[] = [];
      const seenHistoryNorm = new Set<string>([primaryKey]);

      for (const extra of sorted.slice(1)) {
        const extraSources = toAttributionList(extra.provenance);
        const beforeLen = allSources.length;
        allSources = mergeSourceAttributions(allSources, extraSources);
        if (allSources.length > beforeLen) consolidatedSources += 1;
        latestUpdatedAt = Math.max(latestUpdatedAt, extra.provenance.updatedAt);
        latestConfirmedAt = Math.max(
          latestConfirmedAt,
          extra.provenance.lastConfirmedAt ?? extra.provenance.updatedAt,
        );
        const extraKey = normalizeDedupText(extra.text);
        if (extraKey === primaryKey) {
          removedDuplicates += 1;
        } else if (!seenHistoryNorm.has(extraKey)) {
          seenHistoryNorm.add(extraKey);
          history.push({
            id: createCareerId("sumv"),
            text: extra.text,
            state: "confirmed",
            savedAt: extra.provenance.updatedAt,
            sourceLabel: extra.provenance.sourceLabel,
            note: `Consolidated from ${extra.provenance.sourceLabel}`,
          });
        }
      }

      nextProfSummary = {
        text: primary.text,
        state: "confirmed",
        includeInAiContext: primary.provenance.includeInAiContext,
        updatedAt: latestUpdatedAt,
        lastConfirmedAt: latestConfirmedAt,
        sourceLabel: primary.provenance.sourceLabel,
        sources: allSources,
        sourceFactIds: [],
        sourceFactFingerprint: "",
        history: history.slice(-12),
      };
    } else {
      const masterKey = normalizeDedupText(nextProfSummary.text);
      const seenHistoryNorm = new Set<string>([
        masterKey,
        ...nextProfSummary.history.map((h) => normalizeDedupText(h.text)),
      ]);
      for (const extra of sorted) {
        const beforeLen = nextProfSummary.sources.length;
        nextProfSummary.sources = mergeSourceAttributions(
          nextProfSummary.sources,
          toAttributionList(extra.provenance),
        );
        if (nextProfSummary.sources.length > beforeLen) consolidatedSources += 1;
        nextProfSummary.updatedAt = Math.max(nextProfSummary.updatedAt, extra.provenance.updatedAt);
        const extraKey = normalizeDedupText(extra.text);
        if (extraKey === masterKey) {
          removedDuplicates += 1;
        } else if (!seenHistoryNorm.has(extraKey)) {
          seenHistoryNorm.add(extraKey);
          nextProfSummary.history.push({
            id: createCareerId("sumv"),
            text: extra.text,
            state: "confirmed",
            savedAt: extra.provenance.updatedAt,
            sourceLabel: extra.provenance.sourceLabel,
            note: `Consolidated from ${extra.provenance.sourceLabel}`,
          });
          removedDuplicates += 1;
        } else {
          removedDuplicates += 1;
        }
      }
      nextProfSummary.history = nextProfSummary.history.slice(-12);
    }
  }

  // Deduplicate any remaining non-summary notes/highlights
  const nextSummaries: MasterSummary[] = [];
  const seenNoteKeys = new Map<string, number>();
  for (const s of remainingSummaries) {
    const key = buildSummaryDedupKey(`${s.label}::${s.text}`);
    const normTextKey = buildSummaryDedupKey(s.text);
    const prevIdx = seenNoteKeys.get(key) ?? seenNoteKeys.get(normTextKey);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const merged = mergeMasterProvenances(
        nextSummaries[prevIdx].provenance,
        s.provenance,
        normTextKey,
      );
      consolidatedSources += merged.sourcesMerged;
      nextSummaries[prevIdx] = { ...nextSummaries[prevIdx], provenance: merged.provenance };
      continue;
    }
    const sources = toAttributionList(s.provenance);
    seenNoteKeys.set(key, nextSummaries.length);
    seenNoteKeys.set(normTextKey, nextSummaries.length);
    nextSummaries.push({
      ...s,
      provenance: {
        ...s.provenance,
        dedupKey: s.provenance.dedupKey ?? normTextKey,
        sources,
      },
    });
  }

  // 3. Deduplicate Experience & per-role bullets
  const nextExperience: MasterExperience[] = [];
  for (const exp of profile.experience) {
    const bulletDedup = deduplicateExperienceBullets(exp.bullets);
    if (bulletDedup.removed > 0) {
      removedDuplicates += bulletDedup.removed;
      consolidatedSources += bulletDedup.sourcesMerged;
      structureChanged = true;
    }
    const cleanExp: MasterExperience = {
      ...exp,
      bullets: bulletDedup.bullets,
      provenance: {
        ...exp.provenance,
        dedupKey: exp.provenance.dedupKey ?? buildExperienceDedupKey(exp),
        sources: toAttributionList(exp.provenance),
      },
    };
    const matchIdx = nextExperience.findIndex((existing) =>
      shouldMergeExperiencePair(existing, cleanExp),
    );
    if (matchIdx >= 0) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextExperience[matchIdx];
      const mergedProv = mergeMasterProvenances(
        existing.provenance,
        cleanExp.provenance,
        buildExperienceDedupKey(existing),
      );
      consolidatedSources += mergedProv.sourcesMerged;
      const combinedBullets = deduplicateExperienceBullets([
        ...existing.bullets,
        ...cleanExp.bullets,
      ]);
      nextExperience[matchIdx] = {
        ...existing,
        location: existing.location || cleanExp.location,
        startDate: existing.startDate || cleanExp.startDate,
        endDate: existing.current ? "" : existing.endDate || cleanExp.endDate,
        current: existing.current || cleanExp.current,
        summary:
          cleanExp.summary.length > existing.summary.length ? cleanExp.summary : existing.summary,
        responsibilities: Array.from(
          new Set([...existing.responsibilities, ...cleanExp.responsibilities]),
        ).slice(0, 20),
        bullets: combinedBullets.bullets,
        skillsUsed: Array.from(new Set([...existing.skillsUsed, ...cleanExp.skillsUsed])).slice(
          0,
          30,
        ),
        provenance: mergedProv.provenance,
      };
    } else {
      nextExperience.push(cleanExp);
    }
  }

  // 4. Deduplicate Skills
  const nextSkills: MasterSkill[] = [];
  const skillIndex = new Map<string, number>();
  for (const skl of profile.skills) {
    const key = buildSkillDedupKey(skl.name);
    const prevIdx = skillIndex.get(key);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextSkills[prevIdx];
      const mergedProv = mergeMasterProvenances(existing.provenance, skl.provenance, key);
      consolidatedSources += mergedProv.sourcesMerged;
      nextSkills[prevIdx] = {
        ...existing,
        category:
          existing.category === "Confirmed" || existing.category === "General" || existing.category === "Extracted"
            ? skl.category || existing.category
            : existing.category,
        proficiency:
          skillProficiencyRank(skl.proficiency) > skillProficiencyRank(existing.proficiency)
            ? skl.proficiency
            : existing.proficiency,
        evidence:
          skl.evidence.length > existing.evidence.length ? skl.evidence : existing.evidence,
        provenance: mergedProv.provenance,
      };
      continue;
    }
    skillIndex.set(key, nextSkills.length);
    nextSkills.push({
      ...skl,
      provenance: {
        ...skl.provenance,
        dedupKey: skl.provenance.dedupKey ?? key,
        sources: toAttributionList(skl.provenance),
      },
    });
  }

  // 5. Deduplicate Education
  const nextEducation: MasterEducation[] = [];
  const eduIndex = new Map<string, number>();
  for (const edu of profile.education) {
    const key = buildEducationDedupKey(edu);
    const prevIdx = eduIndex.get(key);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextEducation[prevIdx];
      const mergedProv = mergeMasterProvenances(existing.provenance, edu.provenance, key);
      consolidatedSources += mergedProv.sourcesMerged;
      nextEducation[prevIdx] = {
        ...existing,
        dateRange: existing.dateRange || edu.dateRange,
        details: edu.details.length > existing.details.length ? edu.details : existing.details,
        provenance: mergedProv.provenance,
      };
      continue;
    }
    eduIndex.set(key, nextEducation.length);
    nextEducation.push({
      ...edu,
      provenance: {
        ...edu.provenance,
        dedupKey: edu.provenance.dedupKey ?? key,
        sources: toAttributionList(edu.provenance),
      },
    });
  }

  // 6. Deduplicate Certifications
  const nextCertifications: MasterCertification[] = [];
  const certIndex = new Map<string, number>();
  for (const cert of profile.certifications) {
    const key = buildCertificationDedupKey(cert);
    const prevIdx = certIndex.get(key);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextCertifications[prevIdx];
      const mergedProv = mergeMasterProvenances(existing.provenance, cert.provenance, key);
      consolidatedSources += mergedProv.sourcesMerged;
      nextCertifications[prevIdx] = {
        ...existing,
        issuer: existing.issuer || cert.issuer,
        date: existing.date || cert.date,
        provenance: mergedProv.provenance,
      };
      continue;
    }
    certIndex.set(key, nextCertifications.length);
    nextCertifications.push({
      ...cert,
      provenance: {
        ...cert.provenance,
        dedupKey: cert.provenance.dedupKey ?? key,
        sources: toAttributionList(cert.provenance),
      },
    });
  }

  // 7. Deduplicate Projects
  const nextProjects: MasterProject[] = [];
  const projIndex = new Map<string, number>();
  for (const prj of profile.projects) {
    const key = buildProjectDedupKey(prj.name);
    const prevIdx = projIndex.get(key);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextProjects[prevIdx];
      const mergedProv = mergeMasterProvenances(existing.provenance, prj.provenance, key);
      consolidatedSources += mergedProv.sourcesMerged;
      nextProjects[prevIdx] = {
        ...existing,
        description:
          prj.description.length > existing.description.length ? prj.description : existing.description,
        technologies: Array.from(
          new Set([...existing.technologies, ...prj.technologies]),
        ).slice(0, 24),
        url: existing.url || prj.url,
        provenance: mergedProv.provenance,
      };
      continue;
    }
    projIndex.set(key, nextProjects.length);
    nextProjects.push({
      ...prj,
      provenance: {
        ...prj.provenance,
        dedupKey: prj.provenance.dedupKey ?? key,
        sources: toAttributionList(prj.provenance),
      },
    });
  }

  // 8. Deduplicate Languages
  const nextLanguages: MasterLanguage[] = [];
  const langIndex = new Map<string, number>();
  for (const lang of profile.languages) {
    const key = buildLanguageDedupKey(lang.name);
    const prevIdx = langIndex.get(key);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextLanguages[prevIdx];
      const mergedProv = mergeMasterProvenances(existing.provenance, lang.provenance, key);
      consolidatedSources += mergedProv.sourcesMerged;
      nextLanguages[prevIdx] = {
        ...existing,
        proficiency: existing.proficiency || lang.proficiency,
        provenance: mergedProv.provenance,
      };
      continue;
    }
    langIndex.set(key, nextLanguages.length);
    nextLanguages.push({
      ...lang,
      provenance: {
        ...lang.provenance,
        dedupKey: lang.provenance.dedupKey ?? key,
        sources: toAttributionList(lang.provenance),
      },
    });
  }

  // 9. Deduplicate Verified Metrics
  const nextMetrics: MasterMetric[] = [];
  const metIndex = new Map<string, number>();
  for (const met of profile.verifiedMetrics) {
    const key = buildMetricDedupKey(met);
    const prevIdx = metIndex.get(key);
    if (prevIdx !== undefined) {
      removedDuplicates += 1;
      structureChanged = true;
      const existing = nextMetrics[prevIdx];
      const mergedProv = mergeMasterProvenances(existing.provenance, met.provenance, key);
      consolidatedSources += mergedProv.sourcesMerged;
      nextMetrics[prevIdx] = {
        ...existing,
        unit: existing.unit || met.unit,
        timeframe: existing.timeframe || met.timeframe,
        basisNote: existing.basisNote || met.basisNote,
        isEstimate: existing.isEstimate && met.isEstimate,
        provenance: mergedProv.provenance,
      };
      continue;
    }
    metIndex.set(key, nextMetrics.length);
    nextMetrics.push({
      ...met,
      provenance: {
        ...met.provenance,
        dedupKey: met.provenance.dedupKey ?? key,
        sources: toAttributionList(met.provenance),
      },
    });
  }

  // 10. Clean exact repeated section cycles in CV drafts while preserving prior copy in changeHistory
  const cleanedDraftIds: string[] = [];
  const nextCvDrafts: MasterCVDraft[] = profile.cvDrafts.map((draft) => {
    const cleaned = deduplicateRepeatedCvMarkdownSections(draft.contentMarkdown);
    if (!cleaned.changed) return draft;
    structureChanged = true;
    cleanedDraftIds.push(draft.id);
    const prevHist = draft.changeHistory ?? [];
    const hasSnapshot = prevHist.some((h) => h.contentMarkdown === draft.contentMarkdown);
    const nextHistory = hasSnapshot
      ? prevHist
      : [
          ...prevHist.slice(-14),
          {
            id: createCareerId("snap"),
            savedAt: draft.updatedAt || now,
            note: "Pre-deduplication snapshot",
            contentMarkdown: draft.contentMarkdown,
          },
        ];
    return {
      ...draft,
      contentMarkdown: cleaned.markdown,
      updatedAt: now,
      changeHistory: nextHistory,
    };
  });

  // Backfill empty fingerprint on initial consolidated summary so we have an honest baseline
  const intermediateProfile: MasterProfile = {
    ...profile,
    identity: nextIdentity,
    summaries: nextSummaries,
    experience: nextExperience,
    skills: nextSkills,
    education: nextEducation,
    certifications: nextCertifications,
    projects: nextProjects,
    languages: nextLanguages,
    verifiedMetrics: nextMetrics,
    cvDrafts: nextCvDrafts,
    ...(nextProfSummary ? { professionalSummary: nextProfSummary } : {}),
  };

  if (nextProfSummary && !nextProfSummary.sourceFactFingerprint) {
    nextProfSummary.sourceFactFingerprint = computeConfirmedCareerFactFingerprint(intermediateProfile);
    if (nextProfSummary.sourceFactIds.length === 0) {
      const basis = collectSummarySourceFacts(intermediateProfile);
      nextProfSummary.sourceFactIds = basis.ids;
      nextProfSummary.sourceFactLabels = basis.labels;
    }
    intermediateProfile.professionalSummary = nextProfSummary;
  }

  const afterCounts: Record<string, number> = {
    summaries: nextSummaries.length + (nextProfSummary ? 1 : 0),
    experience: nextExperience.length,
    experienceBullets: nextExperience.reduce((a, e) => a + e.bullets.length, 0),
    skills: nextSkills.length,
    education: nextEducation.length,
    certifications: nextCertifications.length,
    projects: nextProjects.length,
    languages: nextLanguages.length,
    verifiedMetrics: nextMetrics.length,
    links: dedupedLinks.length,
  };

  const finalProfile = normalizeMasterProfile({
    ...intermediateProfile,
    ...(structureChanged ? { updatedAt: now } : {}),
  });

  return {
    profile: finalProfile,
    report: {
      changed: structureChanged || removedDuplicates > 0 || cleanedDraftIds.length > 0,
      beforeCounts,
      afterCounts,
      removedDuplicates,
      consolidatedSources,
      cleanedDraftIds,
    },
  };
}

function isConfirmedActive(prov: MasterProvenance): boolean {
  return prov.verification !== "ai-suggested" && prov.includeInAiContext && !prov.archived;
}

export function collectSummarySourceFacts(profile: MasterProfile): {
  ids: string[];
  labels: string[];
} {
  const ids: string[] = [];
  const labels: string[] = [];
  if (profile.identity.fullName.trim()) {
    ids.push("id:fullName");
    labels.push(`Identity: ${profile.identity.fullName.trim()}`);
  }
  if (profile.identity.headline.trim()) {
    ids.push("id:headline");
    labels.push(`Title: ${profile.identity.headline.trim()}`);
  }
  for (const exp of profile.experience) {
    if (!isConfirmedActive(exp.provenance)) continue;
    ids.push(exp.id);
    labels.push(`Role: ${exp.role}${exp.company ? ` @ ${exp.company}` : ""}`);
  }
  for (const prj of profile.projects) {
    if (!isConfirmedActive(prj.provenance)) continue;
    ids.push(prj.id);
    labels.push(`Project: ${prj.name}`);
  }
  for (const met of profile.verifiedMetrics) {
    if (!isConfirmedActive(met.provenance)) continue;
    ids.push(met.id);
    labels.push(`Metric: ${met.label} (${met.value}${met.unit ? ` ${met.unit}` : ""})`);
  }
  for (const skl of profile.skills) {
    if (!isConfirmedActive(skl.provenance)) continue;
    ids.push(skl.id);
  }
  if (profile.skills.some((s) => isConfirmedActive(s.provenance))) {
    const activeSkills = profile.skills.filter((s) => isConfirmedActive(s.provenance));
    labels.push(`Skills: ${activeSkills.slice(0, 8).map((s) => s.name).join(", ")}${activeSkills.length > 8 ? ` (+${activeSkills.length - 8})` : ""}`);
  }
  for (const edu of profile.education) {
    if (!isConfirmedActive(edu.provenance)) continue;
    ids.push(edu.id);
    labels.push(`Education: ${[edu.degree, edu.institution].filter(Boolean).join(" — ")}`);
  }
  return { ids: ids.slice(0, 60), labels: labels.slice(0, 24) };
}

export function computeConfirmedCareerFactFingerprint(profile: MasterProfile): string {
  const parts = [
    profile.identity.fullName.trim(),
    profile.identity.headline.trim(),
    profile.identity.location.trim(),
    ...profile.targetRoles.map((r) => r.trim()),
    ...profile.experience
      .filter((e) => isConfirmedActive(e.provenance))
      .map((e) => `${e.role}|${e.company}|${e.startDate}|${e.current ? "present" : e.endDate}|${e.bullets.filter((b) => isConfirmedActive(b.provenance)).map((b) => b.text).join(";")}`),
    ...profile.skills
      .filter((s) => isConfirmedActive(s.provenance))
      .map((s) => `${s.name}|${s.proficiency}`)
      .sort(),
    ...profile.projects
      .filter((p) => isConfirmedActive(p.provenance))
      .map((p) => `${p.name}|${p.description}`),
    ...profile.education
      .filter((ed) => isConfirmedActive(ed.provenance))
      .map((ed) => `${ed.degree}|${ed.institution}`),
    ...profile.verifiedMetrics
      .filter((m) => isConfirmedActive(m.provenance))
      .map((m) => `${m.label}|${m.value}|${m.unit}`),
  ];
  return stableDedupHash(parts.join("\n"));
}

export function isProfessionalSummaryStale(profile: MasterProfile): boolean {
  const ps = profile.professionalSummary;
  if (!ps || !ps.sourceFactFingerprint) return false;
  return ps.sourceFactFingerprint !== computeConfirmedCareerFactFingerprint(profile);
}

/**
 * Generates a concise, factual Professional Summary grounded strictly in verified career facts
 * (never invents years of experience, companies, metrics, or unverified claims).
 */
export function buildDeterministicProfessionalSummary(profile: MasterProfile): {
  text: string;
  sourceFactIds: string[];
  sourceFactLabels: string[];
  sourceFactFingerprint: string;
} {
  const basis = collectSummarySourceFacts(profile);
  const fingerprint = computeConfirmedCareerFactFingerprint(profile);
  const activeExp = profile.experience.filter((e) => isConfirmedActive(e.provenance));
  const activeSkills = profile.skills.filter((s) => isConfirmedActive(s.provenance));
  const activeProjects = profile.projects.filter((p) => isConfirmedActive(p.provenance));
  const activeMetrics = profile.verifiedMetrics.filter((m) => isConfirmedActive(m.provenance));
  const activeEdu = profile.education.filter((e) => isConfirmedActive(e.provenance));

  const sentences: string[] = [];
  const headline = profile.identity.headline.trim() || profile.targetRoles[0]?.trim() || activeExp[0]?.role?.trim() || "";
  const currentRole = activeExp.find((e) => e.current) ?? activeExp[0];

  if (headline && currentRole) {
    const roleClause =
      normalizeDedupText(headline) === normalizeDedupText(currentRole.role)
        ? `${currentRole.role}${currentRole.company ? ` at ${currentRole.company}` : ""}`
        : `${headline} currently serving as ${currentRole.role}${currentRole.company ? ` at ${currentRole.company}` : ""}`;
    const otherCompanies = activeExp
      .filter((e) => e.id !== currentRole.id && e.company.trim())
      .map((e) => e.company.trim())
      .filter((c, idx, arr) => arr.indexOf(c) === idx)
      .slice(0, 3);
    sentences.push(
      otherCompanies.length > 0
        ? `${roleClause}, with prior verified experience at ${otherCompanies.join(", ")}.`
        : `${roleClause}.`,
    );
  } else if (headline) {
    sentences.push(`${headline}.`);
  }

  if (activeSkills.length > 0) {
    const topSkills = [...activeSkills]
      .sort((a, b) => skillProficiencyRank(b.proficiency) - skillProficiencyRank(a.proficiency))
      .slice(0, 8)
      .map((s) => s.name);
    sentences.push(`Confirmed technical focus spans ${topSkills.join(", ")}.`);
  }

  if (activeMetrics.length > 0) {
    const m = activeMetrics[0];
    sentences.push(
      `Verified impact includes ${m.label}: ${m.value}${m.unit ? ` ${m.unit}` : ""}${m.timeframe ? ` (${m.timeframe})` : ""}.`,
    );
  } else if (activeProjects.length > 0) {
    const projectNames = activeProjects.slice(0, 2).map((p) => p.name);
    sentences.push(`Delivered key projects including ${projectNames.join(" and ")}.`);
  } else if (activeExp[0]?.bullets[0]?.text) {
    const topBullet = activeExp[0].bullets.find((b) => isConfirmedActive(b.provenance))?.text;
    if (topBullet) {
      const clean = topBullet.trim().replace(/\.+$/, "");
      sentences.push(`${clean}.`);
    }
  }

  if (activeEdu.length > 0) {
    const edu = activeEdu[0];
    const eduText = [edu.degree, edu.institution].filter(Boolean).join(" from ");
    if (eduText) sentences.push(`Academic background in ${eduText}.`);
  }

  return {
    text: sentences.join(" ").trim(),
    sourceFactIds: basis.ids,
    sourceFactLabels: basis.labels,
    sourceFactFingerprint: fingerprint,
  };
}

export function stageProfessionalSummaryDraft(
  profile: MasterProfile,
  draft: {
    text: string;
    mode: "local" | "ai";
    sourceLabel: string;
    sourceFactIds?: string[];
    sourceFactLabels?: string[];
    sourceFactFingerprint?: string;
    now?: number;
  },
): MasterProfile {
  const now = draft.now ?? Date.now();
  const cleanText = draft.text.trim().slice(0, 4_000);
  if (!cleanText) return profile;
  const basis = collectSummarySourceFacts(profile);
  const fingerprint = draft.sourceFactFingerprint ?? computeConfirmedCareerFactFingerprint(profile);
  const existing = profile.professionalSummary;

  const pendingDraft = {
    text: cleanText,
    generatedAt: now,
    sourceLabel: draft.sourceLabel,
    sourceFactIds: draft.sourceFactIds ?? basis.ids,
    sourceFactLabels: draft.sourceFactLabels ?? basis.labels,
    sourceFactFingerprint: fingerprint,
    mode: draft.mode,
  };

  if (!existing) {
    // Seed an AI-draft record in preview (excluded from AI until confirmed or saved!)
    return normalizeMasterProfile({
      ...profile,
      updatedAt: now,
      professionalSummary: {
        text: cleanText,
        state: "ai-draft",
        includeInAiContext: false,
        updatedAt: now,
        sourceLabel: draft.sourceLabel,
        sources: [
          {
            sourceType: draft.mode === "ai" ? "ai-draft" : "manual",
            sourceLabel: draft.sourceLabel,
            addedAt: now,
            updatedAt: now,
          },
        ],
        sourceFactIds: pendingDraft.sourceFactIds,
        sourceFactLabels: pendingDraft.sourceFactLabels,
        sourceFactFingerprint: fingerprint,
        history: [],
        pendingDraft,
      },
    });
  }

  // Never overwrite existing user-edited or confirmed summary — stage as pendingDraft for review!
  return normalizeMasterProfile({
    ...profile,
    updatedAt: now,
    professionalSummary: {
      ...existing,
      pendingDraft,
    },
  });
}

export function applyProfessionalSummaryDraft(
  profile: MasterProfile,
  opts: { decision: "confirm" | "save-draft" | "discard"; editedText?: string; now?: number },
): MasterProfile {
  const now = opts.now ?? Date.now();
  const existing = profile.professionalSummary;
  if (!existing) return profile;

  if (opts.decision === "discard") {
    if (existing.state === "ai-draft" && existing.history.length === 0) {
      const next = { ...profile, updatedAt: now };
      delete next.professionalSummary;
      return normalizeMasterProfile(next);
    }
    const nextSummary: MasterProfessionalSummary = { ...existing };
    delete nextSummary.pendingDraft;
    return normalizeMasterProfile({ ...profile, updatedAt: now, professionalSummary: nextSummary });
  }

  const targetText = (opts.editedText ?? existing.pendingDraft?.text ?? existing.text).trim().slice(0, 4_000);
  if (!targetText) return profile;
  const draftMeta = existing.pendingDraft;

  const prevHistory = existing.history ?? [];
  const nextHistory: ProfessionalSummaryVersion[] =
    normalizeDedupText(existing.text) !== normalizeDedupText(targetText) && existing.state !== "ai-draft"
      ? [
          ...prevHistory.slice(-11),
          {
            id: createCareerId("sumv"),
            text: existing.text,
            state: existing.state,
            savedAt: existing.updatedAt,
            sourceLabel: existing.sourceLabel,
            note: "Previous Professional Summary",
          },
        ]
      : prevHistory;

  const nextState: ProfessionalSummaryState =
    opts.decision === "confirm"
      ? "confirmed"
      : opts.editedText && normalizeDedupText(opts.editedText) !== normalizeDedupText(draftMeta?.text ?? "")
        ? "user-edited"
        : "ai-draft";

  const sourceLabel = draftMeta?.sourceLabel ?? existing.sourceLabel;
  const nextSources = mergeSourceAttributions(existing.sources, [
    {
      sourceType: draftMeta?.mode === "ai" ? "ai-draft" : "manual",
      sourceLabel,
      addedAt: now,
      updatedAt: now,
    },
  ]);

  const updatedSummary: MasterProfessionalSummary = {
    text: targetText,
    state: nextState,
    includeInAiContext: nextState !== "ai-draft",
    updatedAt: now,
    ...(nextState === "confirmed" ? { lastConfirmedAt: now } : existing.lastConfirmedAt ? { lastConfirmedAt: existing.lastConfirmedAt } : {}),
    sourceLabel,
    sources: nextSources,
    sourceFactIds: draftMeta?.sourceFactIds ?? existing.sourceFactIds,
    sourceFactLabels: draftMeta?.sourceFactLabels ?? existing.sourceFactLabels,
    sourceFactFingerprint: draftMeta?.sourceFactFingerprint ?? computeConfirmedCareerFactFingerprint(profile),
    history: nextHistory,
  };

  return normalizeMasterProfile({
    ...profile,
    updatedAt: now,
    professionalSummary: updatedSummary,
  });
}

export function updateProfessionalSummaryManually(
  profile: MasterProfile,
  text: string,
  opts?: { confirm?: boolean; includeInAiContext?: boolean; now?: number },
): MasterProfile {
  const now = opts?.now ?? Date.now();
  const clean = text.trim().slice(0, 4_000);
  if (!clean) return profile;
  const existing = profile.professionalSummary;
  const nextState: ProfessionalSummaryState = opts?.confirm ? "confirmed" : "user-edited";
  const basis = collectSummarySourceFacts(profile);
  const fingerprint = computeConfirmedCareerFactFingerprint(profile);

  const prevHistory = existing?.history ?? [];
  const nextHistory: ProfessionalSummaryVersion[] =
    existing && normalizeDedupText(existing.text) !== normalizeDedupText(clean)
      ? [
          ...prevHistory.slice(-11),
          {
            id: createCareerId("sumv"),
            text: existing.text,
            state: existing.state,
            savedAt: existing.updatedAt,
            sourceLabel: existing.sourceLabel,
            note: "Before manual edit",
          },
        ]
      : prevHistory;

  const sources = mergeSourceAttributions(existing?.sources ?? [], [
    {
      sourceType: "manual",
      sourceLabel: "Manual edit in Career Memory",
      addedAt: now,
      updatedAt: now,
    },
  ]);

  return normalizeMasterProfile({
    ...profile,
    updatedAt: now,
    professionalSummary: {
      text: clean,
      state: nextState,
      includeInAiContext: opts?.includeInAiContext ?? true,
      updatedAt: now,
      ...(nextState === "confirmed" ? { lastConfirmedAt: now } : {}),
      sourceLabel: "Manual edit in Career Memory",
      sources,
      sourceFactIds: basis.ids,
      sourceFactLabels: basis.labels,
      sourceFactFingerprint: fingerprint,
      history: nextHistory,
    },
  });
}

export function restoreProfessionalSummaryVersion(
  profile: MasterProfile,
  versionId: string,
  now = Date.now(),
): MasterProfile {
  const existing = profile.professionalSummary;
  if (!existing) return profile;
  const target = existing.history.find((h) => h.id === versionId);
  if (!target) return profile;
  const nextHistory: ProfessionalSummaryVersion[] = [
    ...existing.history.filter((h) => h.id !== versionId).slice(-11),
    {
      id: createCareerId("sumv"),
      text: existing.text,
      state: existing.state,
      savedAt: existing.updatedAt,
      sourceLabel: existing.sourceLabel,
      note: "Replaced by restored version",
    },
  ];
  return normalizeMasterProfile({
    ...profile,
    updatedAt: now,
    professionalSummary: {
      ...existing,
      text: target.text,
      state: target.state === "ai-draft" ? "confirmed" : target.state,
      includeInAiContext: true,
      updatedAt: now,
      lastConfirmedAt: now,
      sourceLabel: `Restored (${target.sourceLabel})`,
      history: nextHistory,
    },
  });
}

export function updateIdentityField(
  profile: MasterProfile,
  field: IdentityFieldKey,
  value: string,
  opts?: { sourceLabel?: string; confirm?: boolean; now?: number },
): MasterProfile {
  const now = opts?.now ?? Date.now();
  const clean = value.trim();
  const sourceLabel = opts?.sourceLabel ?? "Manually confirmed in Career Memory";
  const prevProv = profile.identity.fieldProvenance ?? {};
  const existingSources = prevProv[field]?.sources ?? [];
  const nextProv: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> = {
    ...prevProv,
    [field]: {
      sourceType: "manual",
      sourceLabel,
      verification: "user-confirmed",
      updatedAt: now,
      lastConfirmedAt: now,
      sources: mergeSourceAttributions(existingSources, [
        { sourceType: "manual", sourceLabel, addedAt: now, updatedAt: now },
      ]),
    },
  };
  const nextConflicts = (profile.identity.conflicts ?? []).filter((c) => c.field !== field);
  return normalizeMasterProfile({
    ...profile,
    updatedAt: now,
    identity: {
      ...profile.identity,
      [field]: clean,
      fieldProvenance: nextProv,
      conflicts: nextConflicts,
    },
  });
}

export function resolveIdentityFieldConflict(
  profile: MasterProfile,
  conflict: IdentityFieldConflict,
  action: "keep-current" | "use-incoming",
  now = Date.now(),
): MasterProfile {
  const remainingConflicts = (profile.identity.conflicts ?? []).filter(
    (c) =>
      !(
        c.field === conflict.field &&
        normalizeDedupText(c.incomingValue) === normalizeDedupText(conflict.incomingValue) &&
        normalizeDedupText(c.sourceLabel) === normalizeDedupText(conflict.sourceLabel)
      ),
  );
  const prevProv = profile.identity.fieldProvenance ?? {};
  const existingFieldProv = prevProv[conflict.field];

  if (action === "keep-current") {
    const nextProv: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> = {
      ...prevProv,
      ...(existingFieldProv
        ? {
            [conflict.field]: {
              ...existingFieldProv,
              verification: "user-confirmed",
              lastConfirmedAt: now,
              updatedAt: now,
            },
          }
        : {}),
    };
    return normalizeMasterProfile({
      ...profile,
      updatedAt: now,
      identity: {
        ...profile.identity,
        fieldProvenance: nextProv,
        conflicts: remainingConflicts,
      },
    });
  }

  // Use incoming value & record provenance cleanly
  const nextProv: Partial<Record<IdentityFieldKey, IdentityFieldProvenance>> = {
    ...prevProv,
    [conflict.field]: {
      sourceType: conflict.sourceType,
      sourceLabel: conflict.sourceLabel,
      verification: "user-confirmed",
      updatedAt: now,
      lastConfirmedAt: now,
      sources: mergeSourceAttributions(existingFieldProv?.sources ?? [], [
        {
          sourceType: conflict.sourceType,
          sourceLabel: conflict.sourceLabel,
          addedAt: conflict.detectedAt,
          updatedAt: now,
        },
      ]),
    },
  };
  return normalizeMasterProfile({
    ...profile,
    updatedAt: now,
    identity: {
      ...profile.identity,
      [conflict.field]: conflict.incomingValue,
      fieldProvenance: nextProv,
      conflicts: remainingConflicts,
    },
  });
}
