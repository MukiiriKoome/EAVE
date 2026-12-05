import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  composeMasterResumeMarkdown,
  createCareerId,
  createMasterProvenance,
  createResumeVersion,
  isCareerProfile,
  migrateCareerProfileToMaster,
  normalizeMasterProfile,
  proposeCareerMemorySuggestion,
  type CareerProfileUnion,
  type LegacySettingsMigrationRecord,
  type MasterProfile,
  type MasterSkill,
} from "./career";
import { parseResumeText } from "./cvImport";
import { looksLikeSecretValue } from "./profile";

export interface LegacyCareerMigrationReport {
  ranAt: number;
  sourceDigest: string;
  changed: boolean;
  alreadyUpToDate: boolean;
  migratedCount: number;
  reviewCount: number;
  skippedCount: number;
  migratedFields: string[];
  skippedFields: string[];
  reviewFields: string[];
  warnings: string[];
}

export interface LegacyCareerMigrationResult {
  career: MasterProfile;
  changed: boolean;
  report: LegacyCareerMigrationReport;
}

interface ExtractedLegacyFields {
  profileRole: string;
  profileBackground: string;
  profileSkills: string;
  profileOngoingContext: string;
  contextRole: string;
  contextResume: string;
  warnings: string[];
}

function normalizeCmp(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function cleanTextField(raw: unknown, fieldLabel: string, maxLen: number, warnings: string[]): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") {
    warnings.push(`Ignored malformed legacy field "${fieldLabel}" (expected text).`);
    return "";
  }
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (looksLikeSecretValue(trimmed)) {
    warnings.push(`Skipped legacy field "${fieldLabel}" because it contained credential-like text.`);
    return "";
  }
  // Reject raw binary / control-heavy blobs cleanly
  // eslint-disable-next-line no-control-regex
  const ctrlMatches = trimmed.match(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g) ?? [];
  if (ctrlMatches.length > 4) {
    warnings.push(`Skipped legacy field "${fieldLabel}" due to malformed binary/control characters.`);
    return "";
  }
  return trimmed.slice(0, maxLen);
}

function isReadableProseOrCvText(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (compact.length < 2) return false;
  const letterDigits = compact.replace(/[^a-zA-Z0-9À-ÿ]/g, "").length;
  return letterDigits / compact.length >= 0.45;
}

function fnv1aHex(input: string, seed = 0x811c9dc5): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function computeLegacySourceDigest(fields: Omit<ExtractedLegacyFields, "warnings">): string {
  const payload = JSON.stringify([
    fields.profileRole,
    fields.profileBackground,
    fields.profileSkills,
    fields.profileOngoingContext,
    fields.contextRole,
    fields.contextResume,
  ]);
  return `${fnv1aHex(payload, 0x811c9dc5)}${fnv1aHex(payload, 0x9e3779b1)}`;
}

function extractLegacyFields(settingsLike: unknown): ExtractedLegacyFields {
  const warnings: string[] = [];
  const root =
    settingsLike && typeof settingsLike === "object" && !Array.isArray(settingsLike)
      ? (settingsLike as Record<string, unknown>)
      : {};
  const profileObj =
    root.profile && typeof root.profile === "object" && !Array.isArray(root.profile)
      ? (root.profile as Record<string, unknown>)
      : {};
  const contextObj =
    root.context && typeof root.context === "object" && !Array.isArray(root.context)
      ? (root.context as Record<string, unknown>)
      : {};

  return {
    profileRole: cleanTextField(profileObj.role, "settings.profile.role", 240, warnings),
    profileBackground: cleanTextField(profileObj.background, "settings.profile.background", 12_000, warnings),
    profileSkills: cleanTextField(profileObj.skills, "settings.profile.skills", 4_000, warnings),
    profileOngoingContext: cleanTextField(profileObj.ongoingContext, "settings.profile.ongoingContext", 6_000, warnings),
    contextRole: cleanTextField(contextObj.role, "settings.context.role", 512, warnings),
    contextResume: cleanTextField(contextObj.resume, "settings.context.resume", 100_000, warnings),
    warnings,
  };
}

function hasAnyLegacyContent(fields: Omit<ExtractedLegacyFields, "warnings">): boolean {
  return Boolean(
    fields.profileRole ||
      fields.profileBackground ||
      fields.profileSkills ||
      fields.profileOngoingContext ||
      fields.contextRole ||
      fields.contextResume,
  );
}

/**
 * Safely migrates legacy career-related fields stored inside Settings
 * (`profile.{role,background,skills,ongoingContext}` and `context.{role,resume}`)
 * into canonical `MasterProfile` / Career Memory without deleting or overwriting
 * newer user-confirmed records or creating duplicates on repeated runs.
 */
export function migrateLegacySettingsCareerData(
  settingsLike: unknown,
  careerInput: CareerProfileUnion,
  now = Date.now(),
): LegacyCareerMigrationResult {
  const baseMaster: MasterProfile = isCareerProfile(careerInput)
    ? migrateCareerProfileToMaster(careerInput)
    : normalizeMasterProfile(careerInput);

  const extracted = extractLegacyFields(settingsLike);
  const digest = computeLegacySourceDigest(extracted);
  const previousRecord = baseMaster.legacySettingsMigration;

  if (!hasAnyLegacyContent(extracted) && extracted.warnings.length === 0) {
    return {
      career: baseMaster,
      changed: false,
      report: {
        ranAt: previousRecord?.lastRunAt ?? now,
        sourceDigest: digest,
        changed: false,
        alreadyUpToDate: true,
        migratedCount: 0,
        reviewCount: 0,
        skippedCount: 0,
        migratedFields: [],
        skippedFields: [],
        reviewFields: [],
        warnings: [],
      },
    };
  }

  if (previousRecord && previousRecord.sourceDigest === digest) {
    return {
      career: baseMaster,
      changed: false,
      report: {
        ranAt: previousRecord.lastRunAt,
        sourceDigest: digest,
        changed: false,
        alreadyUpToDate: true,
        migratedCount: previousRecord.migratedCount,
        reviewCount: previousRecord.reviewCount,
        skippedCount: previousRecord.skippedCount,
        migratedFields: previousRecord.migratedFields,
        skippedFields: previousRecord.skippedFields,
        reviewFields: previousRecord.reviewFields,
        warnings: [...new Set([...extracted.warnings, ...previousRecord.warnings])],
      },
    };
  }

  let working: MasterProfile = normalizeMasterProfile(baseMaster);
  const migratedFields: string[] = [];
  const skippedFields: string[] = [];
  const reviewFields: string[] = [];
  const warnings: string[] = [...extracted.warnings];
  let migratedCount = 0;
  let reviewCount = 0;
  let skippedCount = 0;
  let contentMutated = false;

  const prov = createMasterProvenance(
    {
      sourceType: "manual",
      sourceLabel: "Migrated from legacy Settings",
      verification: "user-confirmed",
      includeInAiContext: true,
    },
    now,
  );

  // 1. Roles (`settings.profile.role` & `settings.context.role`)
  const roleCandidates = [
    { source: "settings.profile.role", value: extracted.profileRole },
    { source: "settings.context.role", value: extracted.contextRole },
  ].filter((r) => r.value.length > 0);

  for (const rc of roleCandidates) {
    if (!isReadableProseOrCvText(rc.value)) {
      warnings.push(`Skipped "${rc.source}" because it does not appear to contain readable text.`);
      skippedCount += 1;
      skippedFields.push(`${rc.source} (unreadable)`);
      continue;
    }
    const existingHeadline = working.identity.headline.trim();
    const normIncoming = normalizeCmp(rc.value);
    const normExisting = normalizeCmp(existingHeadline);
    const normTargetRoles = new Set(working.targetRoles.map((t) => normalizeCmp(t)));

    if (!existingHeadline) {
      working = {
        ...working,
        identity: { ...working.identity, headline: rc.value.slice(0, 240) },
        targetRoles: normTargetRoles.has(normIncoming)
          ? working.targetRoles
          : [rc.value.slice(0, 120), ...working.targetRoles].slice(0, 20),
      };
      migratedFields.push(`${rc.source} -> identity.headline`);
      migratedCount += 1;
      contentMutated = true;
    } else if (normExisting === normIncoming || normTargetRoles.has(normIncoming)) {
      skippedFields.push(`${rc.source} (already present in Career Profile)`);
      skippedCount += 1;
    } else {
      const queued = proposeCareerMemorySuggestion(working, {
        category: "fact",
        title: "Legacy Settings role (review)",
        content: `Legacy role from ${rc.source}: ${rc.value}`,
        sourceType: "manual",
        sourceLabel: rc.source,
      });
      if (queued.suggestion) {
        working = queued.profile;
        reviewFields.push(`${rc.source} -> Pending Review Queue (conflicts with existing headline)`);
        reviewCount += 1;
        contentMutated = true;
      } else {
        skippedFields.push(`${rc.source} (already queued for review)`);
        skippedCount += 1;
      }
    }
  }

  // 2. Skills (`settings.profile.skills`)
  if (extracted.profileSkills) {
    if (!isReadableProseOrCvText(extracted.profileSkills)) {
      warnings.push(`Skipped "settings.profile.skills" because it does not appear to contain readable text.`);
      skippedFields.push("settings.profile.skills (unreadable)");
      skippedCount += 1;
    } else {
      const rawTokens = extracted.profileSkills
        .replace(/^(?:technical\s+)?skills\s*:\s*/i, "")
        .split(/[,;\n|•]+/)
        .map((t) => t.trim())
        .filter(Boolean);

      const existingSkillKeys = new Set(working.skills.map((s) => normalizeCmp(s.name)));
      const newSkills: MasterSkill[] = [];
      const ambiguousSkillLines: string[] = [];

      for (const token of rawTokens) {
        if (token.length < 2) continue;
        // Long sentence-like notes in skills might be ambiguous prose rather than crisp skill tags
        if (token.length > 64 || token.split(/\s+/).length > 6 || /[.!?]$/.test(token)) {
          ambiguousSkillLines.push(token);
          continue;
        }
        const key = normalizeCmp(token);
        if (!key || existingSkillKeys.has(key)) continue;
        existingSkillKeys.add(key);
        newSkills.push({
          id: createCareerId("skl"),
          name: token,
          category: "Migrated",
          proficiency: "proficient",
          evidence: "Migrated from legacy Settings Profile",
          provenance: prov,
        });
      }

      if (newSkills.length > 0) {
        working = {
          ...working,
          skills: [...working.skills, ...newSkills].slice(0, 150),
        };
        migratedFields.push(`settings.profile.skills -> ${newSkills.length} skill${newSkills.length === 1 ? "" : "s"}`);
        migratedCount += newSkills.length;
        contentMutated = true;
      } else if (ambiguousSkillLines.length === 0) {
        skippedFields.push("settings.profile.skills (already present in Career skills)");
        skippedCount += 1;
      }

      if (ambiguousSkillLines.length > 0) {
        const queued = proposeCareerMemorySuggestion(working, {
          category: "fact",
          title: "Legacy Settings skills text (review)",
          content: ambiguousSkillLines.join("; "),
          sourceType: "manual",
          sourceLabel: "settings.profile.skills",
        });
        if (queued.suggestion) {
          working = queued.profile;
          reviewFields.push("settings.profile.skills (prose) -> Pending Review Queue");
          reviewCount += 1;
          contentMutated = true;
        }
      }
    }
  }

  // 3. Background & Legacy Resume (`settings.profile.background`, `settings.context.resume`)
  const narrativeCandidates = [
    { source: "settings.profile.background", value: extracted.profileBackground },
    { source: "settings.context.resume", value: extracted.contextResume },
  ].filter((c) => c.value.length > 0);

  const seenNarrative = new Set<string>();
  for (const nc of narrativeCandidates) {
    const normText = normalizeCmp(nc.value);
    if (!normText || seenNarrative.has(normText)) {
      skippedFields.push(`${nc.source} (duplicate of migrated field)`);
      skippedCount += 1;
      continue;
    }
    seenNarrative.add(normText);

    if (!isReadableProseOrCvText(nc.value)) {
      warnings.push(`Skipped "${nc.source}" because it appears malformed or non-text.`);
      skippedFields.push(`${nc.source} (malformed)`);
      skippedCount += 1;
      continue;
    }

    const careerHasConfirmedNarrative =
      working.summaries.some((s) => s.provenance.verification !== "ai-suggested") ||
      working.experience.some((e) => e.provenance.verification !== "ai-suggested") ||
      working.cvDrafts.some((d) => d.kind === "master" && d.contentMarkdown.trim().length > 0);

    const parsed = parseResumeText(nc.value);
    const hasStructuredCvSignals =
      parsed.experience.length > 0 ||
      parsed.education.length > 0 ||
      (parsed.summary.length > 0 && parsed.skills.length > 0) ||
      parsed.detectedSections.length >= 2;

    if (!careerHasConfirmedNarrative && hasStructuredCvSignals) {
      const preview = buildCareerImportPreview(
        parsed,
        {
          fileName: `${nc.source}-migrated.txt`,
          format: "txt",
          importedAt: now,
          charCount: nc.value.length,
          excerpt: nc.value,
        },
        working,
      );
      const overrideToManualProv = (p: typeof prov) => ({
        ...p,
        sourceType: "manual" as const,
        sourceLabel: `Migrated from ${nc.source}`,
      });
      const migratedDraft = applyCareerImportPreview(working, preview, {
        summaryResolution: "add",
        createMasterVersion: false,
      }) as MasterProfile;

      // Retag imported items cleanly as manual migration provenance and drop synthetic sourceDocuments
      // unless user explicitly uploaded a file (legacy settings strings are text state, not binary CV uploads).
      working = normalizeMasterProfile({
        ...migratedDraft,
        summaries: migratedDraft.summaries.map((s) =>
          s.provenance.sourceLabel.includes(nc.source) || !baseMaster.summaries.some((b) => b.id === s.id)
            ? { ...s, provenance: overrideToManualProv(s.provenance) }
            : s,
        ),
        experience: migratedDraft.experience.map((e) =>
          !baseMaster.experience.some((b) => b.id === e.id)
            ? {
                ...e,
                provenance: overrideToManualProv(e.provenance),
                bullets: e.bullets.map((b) => ({ ...b, provenance: overrideToManualProv(b.provenance) })),
              }
            : e,
        ),
        skills: migratedDraft.skills.map((s) =>
          !baseMaster.skills.some((b) => b.id === s.id)
            ? { ...s, provenance: overrideToManualProv(s.provenance) }
            : s,
        ),
        education: migratedDraft.education.map((ed) =>
          !baseMaster.education.some((b) => b.id === ed.id)
            ? { ...ed, provenance: overrideToManualProv(ed.provenance) }
            : ed,
        ),
        sourceDocuments: baseMaster.sourceDocuments,
      });

      if (!working.cvDrafts.some((d) => d.kind === "master" && d.status !== "archived")) {
        const md = composeMasterResumeMarkdown(working);
        if (md.trim()) {
          working.cvDrafts = [
            createResumeVersion(
              {
                name: "Master CV",
                kind: "master",
                targetRole: working.identity.headline || working.targetRoles[0] || "General",
                status: "ready",
                contentMarkdown: md,
                note: `Migrated from ${nc.source}`,
              },
              now,
            ),
            ...working.cvDrafts,
          ];
        }
      }

      migratedFields.push(`${nc.source} -> structured Career records & Master CV`);
      migratedCount += 1;
      contentMutated = true;
    } else {
      // Either Career Memory already has confirmed records, or legacy text isn't a clear CV structure.
      // Check if an identical summary/experience snippet is already represented cleanly.
      const alreadyInSummaries = working.summaries.some((s) => {
        const existingNorm = normalizeCmp(s.text);
        return existingNorm === normText || (normText.length >= 24 && existingNorm.includes(normText));
      });
      const alreadyInExperience = working.experience.some((e) => {
        const expText = normalizeCmp([e.role, e.company, e.summary, ...e.bullets.map((b) => b.text)].join(" "));
        return normText.length >= 16 && expText.includes(normText);
      });

      if (alreadyInSummaries || alreadyInExperience) {
        skippedFields.push(`${nc.source} (already covered in Career Memory)`);
        skippedCount += 1;
      } else {
        const queued = proposeCareerMemorySuggestion(working, {
          category: "fact",
          title:
            nc.source === "settings.context.resume"
              ? "Legacy saved resume text (review)"
              : "Legacy Settings background (review)",
          content: nc.value.slice(0, 1_500),
          sourceType: "manual",
          sourceLabel: nc.source,
        });
        if (queued.suggestion) {
          working = queued.profile;
          reviewFields.push(`${nc.source} -> Pending Review Queue`);
          reviewCount += 1;
          contentMutated = true;
        } else {
          skippedFields.push(`${nc.source} (already queued for review)`);
          skippedCount += 1;
        }
      }
    }
  }

  // 4. Ongoing professional context (`settings.profile.ongoingContext`) -> reviewable queue
  if (extracted.profileOngoingContext) {
    if (!isReadableProseOrCvText(extracted.profileOngoingContext)) {
      warnings.push(`Skipped "settings.profile.ongoingContext" because it does not contain readable text.`);
      skippedFields.push("settings.profile.ongoingContext (unreadable)");
      skippedCount += 1;
    } else {
      const normOngoing = normalizeCmp(extracted.profileOngoingContext);
      const alreadyCovered = working.summaries.some(
        (s) => normalizeCmp(s.text) === normOngoing || (normOngoing.length >= 20 && normalizeCmp(s.text).includes(normOngoing)),
      );
      if (alreadyCovered) {
        skippedFields.push("settings.profile.ongoingContext (already covered in Career Memory)");
        skippedCount += 1;
      } else {
        const queued = proposeCareerMemorySuggestion(working, {
          category: "fact",
          title: "Legacy ongoing context (review)",
          content: extracted.profileOngoingContext.slice(0, 1_500),
          sourceType: "manual",
          sourceLabel: "settings.profile.ongoingContext",
        });
        if (queued.suggestion) {
          working = queued.profile;
          reviewFields.push("settings.profile.ongoingContext -> Pending Review Queue");
          reviewCount += 1;
          contentMutated = true;
        } else {
          skippedFields.push("settings.profile.ongoingContext (already queued)");
          skippedCount += 1;
        }
      }
    }
  }

  const record: LegacySettingsMigrationRecord = {
    lastRunAt: now,
    sourceDigest: digest,
    migratedCount,
    reviewCount,
    skippedCount,
    warnings: warnings.slice(0, 20),
    migratedFields: migratedFields.slice(0, 20),
    skippedFields: skippedFields.slice(0, 20),
    reviewFields: reviewFields.slice(0, 20),
  };

  const nextMaster = normalizeMasterProfile({
    ...working,
    updatedAt: contentMutated ? now : working.updatedAt,
    legacySettingsMigration: record,
  });

  const digestChanged = previousRecord?.sourceDigest !== digest;
  const changed = contentMutated || digestChanged;

  return {
    career: nextMaster,
    changed,
    report: {
      ranAt: now,
      sourceDigest: digest,
      changed,
      alreadyUpToDate: !changed,
      migratedCount,
      reviewCount,
      skippedCount,
      migratedFields,
      skippedFields,
      reviewFields,
      warnings,
    },
  };
}
