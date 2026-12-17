import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  createCareerId,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  normalizeMasterProfile,
  type MasterProfile,
} from "../src/shared/career";
import {
  inspectCareerContextSelection,
  selectCareerContextBlocks,
  summarizeCareerMemoryReadiness,
} from "../src/shared/careerContext";
import {
  applyProfessionalSummaryDraft,
  buildDeterministicProfessionalSummary,
  deduplicateMasterProfile,
  deduplicateRepeatedCvMarkdownSections,
  isProfessionalSummaryStale,
  resolveIdentityFieldConflict,
  restoreProfessionalSummaryVersion,
  stageProfessionalSummaryDraft,
  updateIdentityField,
  updateProfessionalSummaryManually,
} from "../src/shared/careerDedup";
import { parseResumeText } from "../src/shared/cvImport";
import { mergeParsedCvIntoMasterProfile, parseCvMarkdown } from "../src/shared/cvMarkdown";
import {
  getCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";

function makeTempProfilePath(): { dir: string; filePath: string } {
  const dir = mkdtempSync(join(tmpdir(), "eave-career-mem-audit-"));
  return { dir, filePath: join(dir, "career-profile.json") };
}

test("Career Memory Audit: importing same CV twice is idempotent and preserves supporting sources", () => {
  const cvText = `Ada Lovelace
Principal Distributed Systems Architect
Nairobi, Kenya | ada@example.com
https://github.com/adalovelace

Professional Summary
Systems architect specializing in fault-tolerant consensus protocols and low-latency telemetry.

Experience
Staff Engineer @ PayBridge (2022 - Present)
- Built deterministic ledger replay reducing recovery time by 45%.

Skills
TypeScript, Rust, Kafka

Education
B.Sc. Computer Science — University of Nairobi (2018)`;

  const parsed = parseResumeText(cvText);
  const base = createDefaultMasterProfile();

  const p1 = buildCareerImportPreview(
    parsed,
    {
      fileName: "CV_Ada.pdf",
      format: "pdf",
      importedAt: 1_000,
      charCount: cvText.length,
      excerpt: cvText,
      sha256: "abc123",
    },
    base,
  );
  const afterFirst = applyCareerImportPreview(base, p1);
  assert.equal(afterFirst.identity.fullName, "Ada Lovelace");
  assert.equal(afterFirst.identity.email, "ada@example.com");
  assert.equal(afterFirst.identity.fieldProvenance?.fullName?.sourceLabel, "CV import: CV_Ada.pdf");
  assert.ok(afterFirst.professionalSummary);
  assert.equal(afterFirst.summaries.length, 0, "summary stored once in authoritative professionalSummary");

  // Re-import the exact same CV with a second filename -> zero new duplicates, both sources retained!
  const p2 = buildCareerImportPreview(
    parsed,
    {
      fileName: "CV_Ada_Copy.docx",
      format: "docx",
      importedAt: 2_000,
      charCount: cvText.length,
      excerpt: cvText,
      sha256: "def456",
    },
    afterFirst,
  );
  assert.equal(p2.summaryCandidate, "");
  assert.equal(p2.newExperience.length, 0);
  assert.equal(p2.duplicateSkillsCount, 3);

  const afterSecond = applyCareerImportPreview(afterFirst, p2);
  assert.equal(afterSecond.experience.length, 1);
  assert.equal(afterSecond.skills.length, 3);
  assert.equal(afterSecond.education.length, 1);
  assert.ok(afterSecond.professionalSummary);
  const summarySources = afterSecond.professionalSummary!.sources.map((s) => s.sourceLabel);
  assert.ok(summarySources.includes("CV import: CV_Ada.pdf"));
  assert.ok(summarySources.includes("CV import: CV_Ada_Copy.docx"));
});

test("Career Memory Audit: repeated Master CV Markdown sync & repeated section blocks stay deduplicated", () => {
  const repeatedBlock = `## Professional Summary

Distributed systems engineer focused on deterministic replay and real-time audio pipelines.

## Experience

### Lead Engineer — Axiom (2023 – Present)
- Scaled event ingestion to 50k msg/sec.

## Skills

TypeScript • Rust • Postgres`;

  const duplicatedMarkdown = `# Grace Hopper\n**Distributed Systems Engineer**\nAustin, TX\n\n${repeatedBlock}\n\n${repeatedBlock}\n\n${repeatedBlock}`;

  const parsed = parseCvMarkdown(duplicatedMarkdown);
  assert.equal(parsed.summaries.length, 1);
  assert.equal(parsed.experience.length, 1);
  assert.equal(parsed.skills.length, 3);

  const seed = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    cvDrafts: [
      createResumeVersion({
        name: "Master CV",
        kind: "master",
        targetRole: "Systems Engineer",
        contentMarkdown: duplicatedMarkdown,
      }),
    ],
  });

  const merged1 = mergeParsedCvIntoMasterProfile(seed, parsed, { now: 10_000 });
  const merged2 = mergeParsedCvIntoMasterProfile(merged1.profile, parsed, { now: 20_000 });
  assert.equal(merged2.profile.summaries.length, 0);
  assert.ok(merged2.profile.professionalSummary);
  assert.equal(merged2.profile.experience.length, 1);
  assert.equal(merged2.profile.skills.length, 3);

  // Deduplicating CV draft Markdown collapses 3x repeated section blocks and saves snapshot in changeHistory
  const cleanedMd = deduplicateRepeatedCvMarkdownSections(duplicatedMarkdown);
  assert.equal(cleanedMd.changed, true);
  assert.equal((cleanedMd.markdown.match(/## Professional Summary/g) ?? []).length, 1);
  const fullDedup = deduplicateMasterProfile(seed, 30_000);
  assert.equal(fullDedup.report.cleanedDraftIds.length, 1);
  assert.ok((fullDedup.profile.cvDrafts[0].changeHistory?.length ?? 0) >= 1);
});

test("Career Memory Audit: consolidates 10 identical summaries and detects identity conflicts", () => {
  const repeatedSummary =
    "Full-stack software engineer with expertise building TypeScript web platforms, microservices, and resilient data pipelines.";
  const profile: MasterProfile = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    identity: {
      fullName: "Antony Gichuki",
      headline: "Founder & Technical Lead",
      location: "Nairobi, Kenya",
      targetCountry: "Kenya",
      targetRegions: [],
      workPreferences: "",
      links: [],
    },
    sourceDocuments: [
      {
        id: "doc-pdf-1",
        fileName: "CV_Software_Engineering.pdf",
        format: "pdf",
        importedAt: 1_000,
        charCount: 3000,
        excerpt: "Antony Gichuki",
      },
    ],
    summaries: [
      {
        id: "sum-1",
        label: "Professional Summary",
        text: repeatedSummary,
        provenance: createMasterProvenance(
          { sourceType: "cv-import", sourceLabel: "CV import: CV_Software_Engineering.pdf" },
          1_000,
        ),
      },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `sum-dup-${i + 2}`,
        label: "Professional Summary",
        text: repeatedSummary,
        provenance: createMasterProvenance(
          { sourceType: "manual", sourceLabel: "Master CV Markdown" },
          5_000,
        ),
      })),
    ],
  });

  const { profile: deduped, report } = deduplicateMasterProfile(profile, 6_000);
  assert.equal(report.removedDuplicates, 9);
  assert.equal(deduped.summaries.length, 0);
  assert.ok(deduped.professionalSummary);
  assert.equal(deduped.professionalSummary!.text, repeatedSummary);
  const srcLabels = deduped.professionalSummary!.sources.map((s) => s.sourceLabel);
  assert.ok(srcLabels.includes("CV import: CV_Software_Engineering.pdf"));
  assert.ok(srcLabels.includes("Master CV Markdown"));

  // Identity conflict check: importing a CV with a different name never overwrites confirmed fullName silently
  const otherCv = "Anthony G. Kimani\nSenior Backend Engineer\nSummary\nDifferent engineer profile.";
  const conflictPreview = buildCareerImportPreview(
    parseResumeText(otherCv),
    {
      fileName: "Other_CV.pdf",
      format: "pdf",
      importedAt: 7_000,
      charCount: otherCv.length,
      excerpt: otherCv,
    },
    deduped,
  );
  const afterConflictImport = applyCareerImportPreview(deduped, conflictPreview);
  assert.equal(afterConflictImport.identity.fullName, "Antony Gichuki");
  assert.ok((afterConflictImport.identity.conflicts?.length ?? 0) >= 1);
  const nameConflict = afterConflictImport.identity.conflicts!.find((c) => c.field === "fullName");
  assert.ok(nameConflict);
  assert.equal(nameConflict!.incomingValue, "Anthony G. Kimani");

  const resolvedKeep = resolveIdentityFieldConflict(afterConflictImport, nameConflict!, "keep-current");
  assert.equal(resolvedKeep.identity.fullName, "Antony Gichuki");
  assert.equal(resolvedKeep.identity.conflicts?.some((c) => c.field === "fullName"), false);

  const resolvedTake = resolveIdentityFieldConflict(afterConflictImport, nameConflict!, "use-incoming");
  assert.equal(resolvedTake.identity.fullName, "Anthony G. Kimani");
  assert.equal(resolvedTake.identity.fieldProvenance?.fullName?.sourceLabel, "CV import: Other_CV.pdf");
});

test("Career Memory Audit: summary synthesis, manual edit protection, stale detection, and version restore", () => {
  const confirmedProv = createMasterProvenance({ verification: "user-confirmed", includeInAiContext: true });
  const aiProv = createMasterProvenance({ sourceType: "ai-draft", verification: "ai-suggested" });

  let profile: MasterProfile = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    identity: {
      fullName: "Nadia Mensah",
      headline: "Staff Backend Engineer",
      location: "Accra",
      targetCountry: "",
      targetRegions: [],
      workPreferences: "",
      links: [],
    },
    experience: [
      {
        id: "exp-1",
        role: "Staff Backend Engineer",
        company: "LedgerFlow",
        location: "",
        startDate: "2022",
        endDate: "",
        current: true,
        summary: "",
        responsibilities: [],
        bullets: [
          { id: "b1", text: "Cut checkout P99 latency to 65ms", provenance: confirmedProv },
          { id: "b2", text: "UNVERIFIED_SECRET_CLAIM", provenance: aiProv },
        ],
        skillsUsed: [],
        provenance: confirmedProv,
      },
      {
        id: "exp-unverified",
        role: "Fake VP of Spaceflight",
        company: "Phantom Corp",
        location: "",
        startDate: "",
        endDate: "",
        current: false,
        summary: "",
        responsibilities: [],
        bullets: [],
        skillsUsed: [],
        provenance: aiProv,
      },
    ],
    skills: [
      { id: "s1", name: "Go", category: "Backend", proficiency: "core", evidence: "", provenance: confirmedProv },
      { id: "s2", name: "COBOL_UNVERIFIED", category: "Legacy", proficiency: "familiar", evidence: "", provenance: aiProv },
    ],
  });

  const synth = buildDeterministicProfessionalSummary(profile);
  assert.match(synth.text, /Staff Backend Engineer/);
  assert.match(synth.text, /Go/);
  assert.equal(synth.text.includes("Phantom Corp"), false);
  assert.equal(synth.text.includes("COBOL_UNVERIFIED"), false);

  // Manual edit protected when regenerating
  profile = updateProfessionalSummaryManually(profile, "Custom user-crafted summary about LedgerFlow.", { confirm: false });
  assert.equal(profile.professionalSummary?.state, "user-edited");
  assert.equal(isProfessionalSummaryStale(profile), false);

  profile = stageProfessionalSummaryDraft(profile, {
    text: synth.text,
    mode: "local",
    sourceLabel: "Confirmed Career Facts",
    sourceFactIds: synth.sourceFactIds,
    sourceFactLabels: synth.sourceFactLabels,
    sourceFactFingerprint: synth.sourceFactFingerprint,
  });
  assert.equal(profile.professionalSummary?.text, "Custom user-crafted summary about LedgerFlow.");
  assert.equal(profile.professionalSummary?.pendingDraft?.text, synth.text);

  profile = applyProfessionalSummaryDraft(profile, { decision: "confirm" });
  assert.equal(profile.professionalSummary?.text, synth.text);
  assert.equal(profile.professionalSummary?.state, "confirmed");
  assert.equal(profile.professionalSummary?.history.length, 1);

  // Restoring previous summary version works cleanly
  const prevVersionId = profile.professionalSummary!.history[0].id;
  profile = restoreProfessionalSummaryVersion(profile, prevVersionId);
  assert.equal(profile.professionalSummary?.text, "Custom user-crafted summary about LedgerFlow.");

  // Mutating confirmed facts marks summary stale
  profile = normalizeMasterProfile({
    ...profile,
    skills: [
      ...profile.skills,
      { id: "s3", name: "Rust", category: "Systems", proficiency: "core", evidence: "", provenance: confirmedProv },
    ],
  });
  assert.equal(isProfessionalSummaryStale(profile), true);

  // Identity manual update clears conflicts
  profile = updateIdentityField(profile, "preferredName", "Nadia", { confirm: true });
  assert.equal(profile.identity.preferredName, "Nadia");
  assert.equal(profile.identity.fieldProvenance?.preferredName?.verification, "user-confirmed");
});

test("Career Memory Audit: accurate counts, mode-aware context selection, exclusions, and disabled toggles", () => {
  const confirmed = createMasterProvenance({ verification: "user-confirmed", includeInAiContext: true });
  const excluded = createMasterProvenance({ verification: "user-confirmed", includeInAiContext: false });
  const archived = createMasterProvenance({ verification: "user-confirmed", includeInAiContext: true, archived: true });
  const unverified = createMasterProvenance({ sourceType: "ai-draft", verification: "ai-suggested" });

  let profile: MasterProfile = normalizeMasterProfile({
    ...createDefaultMasterProfile(),
    identity: {
      fullName: "Samira Patel",
      headline: "Distributed Systems Engineer",
      location: "Toronto",
      targetCountry: "",
      targetRegions: [],
      workPreferences: "",
      links: [],
    },
    professionalSummary: {
      text: "Distributed systems engineer building consensus storage and telemetry.",
      state: "confirmed",
      includeInAiContext: true,
      updatedAt: 1_000,
      lastConfirmedAt: 1_000,
      sourceLabel: "Master CV",
      sources: [{ sourceType: "manual", sourceLabel: "Master CV", addedAt: 1_000, updatedAt: 1_000 }],
      sourceFactIds: [],
      sourceFactFingerprint: "",
      history: [],
    },
    experience: [
      { id: "e1", role: "Lead Engineer", company: "ScaleDB", location: "", startDate: "2023", endDate: "", current: true, summary: "", responsibilities: [], bullets: [{ id: "b1", text: "Sharded storage across 120 nodes", provenance: confirmed }], skillsUsed: [], provenance: confirmed },
      { id: "e2", role: "EXCLUDED_ROLE", company: "HiddenCo", location: "", startDate: "", endDate: "", current: false, summary: "", responsibilities: [], bullets: [], skillsUsed: [], provenance: excluded },
      { id: "e3", role: "ARCHIVED_ROLE", company: "OldCo", location: "", startDate: "", endDate: "", current: false, summary: "", responsibilities: [], bullets: [], skillsUsed: [], provenance: archived },
      { id: "e4", role: "UNVERIFIED_ROLE", company: "DraftCo", location: "", startDate: "", endDate: "", current: false, summary: "", responsibilities: [], bullets: [], skillsUsed: [], provenance: unverified },
    ],
    skills: [
      { id: "s1", name: "Rust", category: "Systems", proficiency: "core", evidence: "", provenance: confirmed },
      { id: "s2", name: "TypeScript", category: "Web", proficiency: "proficient", evidence: "", provenance: confirmed },
      { id: "s3", name: "ARCHIVED_SKILL", category: "Old", proficiency: "familiar", evidence: "", provenance: archived },
    ],
    cvDrafts: [
      createResumeVersion({
        name: "Master CV",
        kind: "master",
        targetRole: "Systems Engineer",
        contentMarkdown: "# Samira Patel\n**Distributed Systems Engineer**\n\n## Summary\n\nDistributed systems engineer building consensus storage and telemetry.\n\n## Experience\n\n### Lead Engineer — ScaleDB (2023 – Present)\n- Sharded storage across 120 nodes",
      }),
    ],
  });

  const readiness = summarizeCareerMemoryReadiness(profile, "custom");
  // Unique confirmed non-archived: 1 summary + 2 exp (e1, e2) + 2 skills (s1, s2) = 5
  assert.equal(readiness.uniqueConfirmedCount, 5);
  assert.equal(readiness.includedInAiCount, 4); // e1, s1, s2, summary
  assert.equal(readiness.excludedCount, 1); // e2
  assert.equal(readiness.archivedCount, 2); // e3, s3
  assert.equal(readiness.pendingReviewCount, 1); // e4

  // General casual conversation does not dump full raw CV excerpt
  const casualInspect = inspectCareerContextSelection({
    careerProfile: profile,
    mode: "custom",
    focusText: "quick question about nvidia",
  });
  const casualText = casualInspect.blocks.map((b) => b.content).join("\n");
  assert.doesNotMatch(casualText, /Active CV version \(/);
  assert.doesNotMatch(casualText, /EXCLUDED_ROLE|ARCHIVED_ROLE|UNVERIFIED_ROLE|ARCHIVED_SKILL/);
  // Summary appears at most once
  assert.equal(
    (casualText.match(/Distributed systems engineer building consensus storage and telemetry\./g) ?? []).length,
    1,
  );

  // Interview mode with CV question doesn't duplicate the exact summary text inside raw CV excerpt
  const interviewInspect = inspectCareerContextSelection({
    careerProfile: profile,
    mode: "interview",
    focusText: "Tell me about ScaleDB",
  });
  const interviewText = interviewInspect.blocks.map((b) => b.content).join("\n");
  assert.match(interviewText, /Active CV version \(/);
  assert.equal(
    (interviewText.match(/Distributed systems engineer building consensus storage and telemetry\./g) ?? []).length,
    1,
  );

  // Disabling mode or global Career Memory stops injection completely
  profile = normalizeMasterProfile({
    ...profile,
    contextSettings: {
      ...profile.contextSettings,
      allowedModes: { ...profile.contextSettings.allowedModes, coding: false },
    },
  });
  assert.equal(selectCareerContextBlocks({ careerProfile: profile, mode: "coding" }).length, 0);

  profile = normalizeMasterProfile({
    ...profile,
    contextSettings: { ...profile.contextSettings, enabled: false },
  });
  assert.equal(selectCareerContextBlocks({ careerProfile: profile, mode: "custom" }).length, 0);
});

test("Career Memory Audit: startup DB migration creates .pre-dedup-backup, removes duplicates, and survives restart", () => {
  const { dir, filePath } = makeTempProfilePath();
  const prevSummary = "Backend specialist in distributed ledgers and real-time APIs.";
  const corruptedDuplicateDb = {
    schemaVersion: 2,
    updatedAt: 10_000,
    identity: {
      fullName: "Kenji Sato",
      headline: "Backend Engineer",
      location: "Tokyo",
      targetCountry: "",
      targetRegions: [],
      workPreferences: "",
      links: [
        { id: "l1", label: "GitHub", url: "https://github.com/kenji" },
        { id: "l2", label: "Portfolio", url: "https://github.com/kenji" },
      ],
    },
    summaries: [
      {
        id: "sum-orig",
        label: "Professional Summary",
        text: prevSummary,
        provenance: { sourceType: "cv-import", sourceLabel: "CV import: Kenji.pdf", addedAt: 1000, updatedAt: 1000, verification: "user-confirmed", includeInAiContext: true },
      },
      ...Array.from({ length: 5 }, (_, i) => ({
        id: createCareerId(`dup-${i}`),
        label: "Professional Summary",
        text: prevSummary,
        provenance: { sourceType: "manual", sourceLabel: "Master CV Markdown", addedAt: 2000, updatedAt: 2000, verification: "user-confirmed", includeInAiContext: true },
      })),
    ],
    experience: [
      { id: "e1", role: "Backend Engineer", company: "PayJP", location: "", startDate: "2022", endDate: "", current: true, summary: "", responsibilities: [], bullets: [], skillsUsed: [], provenance: { sourceType: "cv-import", sourceLabel: "CV import: Kenji.pdf", addedAt: 1000, updatedAt: 1000, verification: "user-confirmed", includeInAiContext: true } },
      { id: "e2", role: "Backend Engineer", company: "PayJP", location: "", startDate: "2022", endDate: "", current: true, summary: "", responsibilities: [], bullets: [], skillsUsed: [], provenance: { sourceType: "manual", sourceLabel: "Master CV Markdown", addedAt: 2000, updatedAt: 2000, verification: "user-confirmed", includeInAiContext: true } },
    ],
    skills: [
      { id: "s1", name: "Go", category: "Confirmed", proficiency: "core", evidence: "", provenance: { sourceType: "manual", sourceLabel: "Master CV Markdown", addedAt: 1000, updatedAt: 1000, verification: "user-confirmed", includeInAiContext: true } },
      { id: "s2", name: "Go", category: "Confirmed", proficiency: "proficient", evidence: "", provenance: { sourceType: "manual", sourceLabel: "Master CV Markdown", addedAt: 2000, updatedAt: 2000, verification: "user-confirmed", includeInAiContext: true } },
    ],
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
    contextSettings: createDefaultMasterProfile().contextSettings,
  };

  try {
    writeFileSync(filePath, JSON.stringify(corruptedDuplicateDb, null, 2), "utf8");
    setCareerStorePathForTests(filePath);
    const loaded = getCareerProfile() as MasterProfile;
    assert.ok(existsSync(`${filePath}.pre-dedup-backup`), "Pre-migration backup file created");
    assert.equal(loaded.summaries.length, 0);
    assert.ok(loaded.professionalSummary);
    assert.equal(loaded.professionalSummary!.text, prevSummary);
    assert.equal(loaded.experience.length, 1);
    assert.equal(loaded.skills.length, 1);
    assert.equal(loaded.skills[0].proficiency, "core");
    assert.equal(loaded.identity.links.length, 1);
    assert.ok(loaded.dedupMigration);
    assert.equal(loaded.dedupMigration!.version, 1);
    assert.ok(loaded.dedupMigration!.removedDuplicates >= 7);

    // Simulated restart: clear cache & reload from disk
    setCareerStorePathForTests(filePath);
    const reloaded = getCareerProfile() as MasterProfile;
    assert.equal(reloaded.experience.length, 1);
    assert.equal(reloaded.skills.length, 1);
    assert.equal(reloaded.professionalSummary?.text, prevSummary);

    // Attempting to save a duplicate record again gets deduplicated automatically at save boundary
    const savedAfter = saveCareerProfile({
      ...reloaded,
      skills: [...reloaded.skills, { ...reloaded.skills[0], id: "s-extra-dup" }],
    }) as MasterProfile;
    assert.equal(savedAfter.skills.length, 1);

    const rawOnDisk = JSON.parse(readFileSync(filePath, "utf8")) as MasterProfile;
    assert.equal(rawOnDisk.skills.length, 1);
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});
