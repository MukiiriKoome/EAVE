import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  createCareerId,
  createMasterProvenance,
  isCareerProfile,
  migrateCareerProfileToMaster,
  normalizeMasterProfile,
  proposeCareerMemorySuggestion,
  type CareerProfileUnion,
  type LegacySettingsMigrationRecord,
  type MasterProfile,
  type MasterProvenance,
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

  const buildMigratedReviewProv = (fieldSource: string): MasterProvenance =>
    createMasterProvenance(
      {
        sourceType: "manual",
        sourceLabel: `Migrated from legacy Settings (${fieldSource})`,
        verification: "ai-suggested",
        lastConfirmedAt: undefined,
        includeInAiContext: false,
      },
      now,
    );

  // 1. Roles (`settings.profile.role` & `settings.context.role`)
  // Unverified legacy Settings roles never overwrite `identity.headline` or bypass review;
  // matching existing headline/targetRoles is skipped, new/conflicting values queue for review.
  const roleCandidates = [
    { source: "settings.profile.role", value: extracted.profileRole },
    { source: "settings.context.role", value: extracted.contextRole },
  ].filter((r) => r.value.length > 0);

  const seenRoleValues = new Set<string>();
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

    if (!normIncoming || seenRoleValues.has(normIncoming)) {
      skippedFields.push(`${rc.source} (duplicate of migrated field)`);
      skippedCount += 1;
      continue;
    }
    seenRoleValues.add(normIncoming);

    if (existingHeadline && (normExisting === normIncoming || normTargetRoles.has(normIncoming))) {
      skippedFields.push(`${rc.source} (already present in Career Profile)`);
      skippedCount += 1;
    } else if (normTargetRoles.has(normIncoming)) {
      skippedFields.push(`${rc.source} (already present in target roles)`);
      skippedCount += 1;
    } else {
      const queued = proposeCareerMemorySuggestion(working, {
        category: "fact",
        title: existingHeadline
          ? "Legacy Settings role conflict (review)"
          : "Legacy Settings role (review)",
        content: `Legacy role from ${rc.source}: ${rc.value}`,
        sourceType: "manual",
        sourceLabel: rc.source,
      });
      if (queued.suggestion) {
        working = queued.profile;
        reviewFields.push(
          existingHeadline
            ? `${rc.source} -> Pending Review Queue (conflicts with existing headline)`
            : `${rc.source} -> Pending Review Queue (awaiting confirmation)`,
        );
        reviewCount += 1;
        contentMutated = true;
      } else {
        skippedFields.push(`${rc.source} (already queued for review)`);
        skippedCount += 1;
      }
    }
  }

  // 2. Skills (`settings.profile.skills`)
  // Existing skills are never downgraded or overwritten; newly extracted tokens stay
  // `verification: "ai-suggested"` + `includeInAiContext: false` until user confirmation.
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
      let existingMatchedCount = 0;

      for (const token of rawTokens) {
        if (token.length < 2) continue;
        // Long sentence-like notes in skills might be ambiguous prose rather than crisp skill tags
        if (token.length > 64 || token.split(/\s+/).length > 6 || /[.!?]$/.test(token)) {
          ambiguousSkillLines.push(token);
          continue;
        }
        const key = normalizeCmp(token);
        if (!key) continue;
        if (existingSkillKeys.has(key)) {
          existingMatchedCount += 1;
          continue;
        }
        existingSkillKeys.add(key);
        newSkills.push({
          id: createCareerId("skl"),
          name: token,
          category: "Migrated",
          proficiency: "proficient",
          evidence: "Migrated from legacy Settings Profile (awaiting confirmation)",
          provenance: buildMigratedReviewProv("settings.profile.skills"),
        });
      }

      if (newSkills.length > 0) {
        working = {
          ...working,
          skills: [...working.skills, ...newSkills].slice(0, 150),
        };
        migratedFields.push(
          `settings.profile.skills -> ${newSkills.length} skill${newSkills.length === 1 ? "" : "s"} (awaiting confirmation)`,
        );
        migratedCount += newSkills.length;
        contentMutated = true;
      } else if (ambiguousSkillLines.length === 0 && existingMatchedCount > 0) {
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

    const careerHasExistingNarrative =
      Boolean(working.professionalSummary) ||
      working.summaries.length > 0 ||
      working.experience.length > 0 ||
      working.cvDrafts.some((d) => d.kind === "master" && d.contentMarkdown.trim().length > 0);

    const parsed = parseResumeText(nc.value);
    const hasStructuredCvSignals =
      parsed.experience.length > 0 ||
      parsed.education.length > 0 ||
      (parsed.summary.length > 0 && parsed.skills.length > 0) ||
      parsed.detectedSections.length >= 2;

    if (!careerHasExistingNarrative && hasStructuredCvSignals) {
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
      const reviewProv = buildMigratedReviewProv(nc.source);
      const safePreview = {
        ...preview,
        identityChanges: {},
        targetRoleCandidate: "",
      };
      const preMerge = working;
      const migratedDraft = applyCareerImportPreview(preMerge, safePreview, {
        applyIdentity: false,
        summaryResolution: "add",
        createMasterVersion: false,
      }) as MasterProfile;

      // Retag ALL newly created records across every collection as unverified (`ai-suggested`,
      // `includeInAiContext: false`) with migration provenance, preserving existing records
      // intact and leaving identity/targetRoles/cvDrafts untouched until confirmed by the user.
      const prevSummaryIds = new Set(preMerge.summaries.map((b) => b.id));
      const prevExpIds = new Set(preMerge.experience.map((b) => b.id));
      const prevSkillIds = new Set(preMerge.skills.map((b) => b.id));
      const prevEduIds = new Set(preMerge.education.map((b) => b.id));
      const prevCertIds = new Set(preMerge.certifications.map((b) => b.id));
      const prevProjIds = new Set(preMerge.projects.map((b) => b.id));
      const prevLangIds = new Set(preMerge.languages.map((b) => b.id));

      working = normalizeMasterProfile({
        ...migratedDraft,
        identity: preMerge.identity,
        targetRoles: preMerge.targetRoles,
        ...(preMerge.professionalSummary
          ? { professionalSummary: preMerge.professionalSummary }
          : migratedDraft.professionalSummary
            ? {
                professionalSummary: {
                  ...migratedDraft.professionalSummary,
                  state: "ai-draft" as const,
                  includeInAiContext: false,
                  sourceLabel: reviewProv.sourceLabel,
                },
              }
            : {}),
        summaries: migratedDraft.summaries.map((s) =>
          !prevSummaryIds.has(s.id) ? { ...s, provenance: reviewProv } : s,
        ),
        experience: migratedDraft.experience.map((e) =>
          !prevExpIds.has(e.id)
            ? {
                ...e,
                provenance: reviewProv,
                bullets: e.bullets.map((b) => ({ ...b, provenance: reviewProv })),
              }
            : e,
        ),
        skills: migratedDraft.skills.map((s) =>
          !prevSkillIds.has(s.id) ? { ...s, provenance: reviewProv } : s,
        ),
        education: migratedDraft.education.map((ed) =>
          !prevEduIds.has(ed.id) ? { ...ed, provenance: reviewProv } : ed,
        ),
        certifications: migratedDraft.certifications.map((c) =>
          !prevCertIds.has(c.id) ? { ...c, provenance: reviewProv } : c,
        ),
        projects: migratedDraft.projects.map((p) =>
          !prevProjIds.has(p.id) ? { ...p, provenance: reviewProv } : p,
        ),
        languages: migratedDraft.languages.map((l) =>
          !prevLangIds.has(l.id) ? { ...l, provenance: reviewProv } : l,
        ),
        sourceDocuments: preMerge.sourceDocuments,
      });

      for (const conflict of preview.conflictingExperience) {
        const queuedConflict = proposeCareerMemorySuggestion(working, {
          category: "fact",
          title: `Legacy Settings role conflict: ${conflict.existingLabel} (review)`,
          content: `${conflict.incoming.role}${conflict.incoming.company ? ` @ ${conflict.incoming.company}` : ""}: ${conflict.incoming.bullets.map((b) => b.text).join("; ")}`,
          sourceType: "manual",
          sourceLabel: nc.source,
        });
        if (queuedConflict.suggestion) {
          working = queuedConflict.profile;
          reviewFields.push(`${nc.source} (${conflict.existingLabel}) -> Pending Review Queue`);
          reviewCount += 1;
        }
      }

      migratedFields.push(`${nc.source} -> structured Career records (awaiting confirmation)`);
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
