import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCareerId,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  isMasterProfile,
  updateResumeVersionWithHistory,
} from "../src/shared/career";
import {
  applyCvDeletion,
  clearCareerMemoryOnly,
  clearInterviewHistory,
  resolveDefaultCvSelection,
} from "../src/shared/careerLifecycle";
import { assessCvExtractionQuality, parseResumeText } from "../src/shared/cvImport";
import {
  buildCompleteCareerArchive,
  clearStagedArchiveBackupsForTests,
  commitStagedBackupRestore,
  inspectAndStageCareerBackup,
} from "../src/main/documents/careerArchive";
import {
  commitOriginalDocument,
  setOriginalDocumentsDirForTests,
} from "../src/main/documents/originalDocuments";

test("Synthetic CV matrix (11 patterns): handles real-world layouts, noise, and scanned/corrupted documents safely", () => {
  // 1. Clean single-column standard CV
  const cleanCv = [
    "Amina Mwangi",
    "Senior Backend Engineer",
    "Nairobi, Kenya | amina@example.com | https://github.com/amina-mwangi",
    "",
    "Summary",
    "Distributed systems engineer with 7 years building payment clearing ledgers.",
    "",
    "Experience",
    "Senior Backend Engineer - PayGrid (Jan 2022 - Present)",
    "- Reduced settlement p99 latency by 42% using idempotent queue workers.",
    "- Scaled PostgreSQL ledger partitions past 12M daily transactions.",
    "",
    "Skills",
    "Go, TypeScript, PostgreSQL, Kafka, Redis, Docker",
    "",
    "Education",
    "B.Sc. Computer Science - University of Nairobi (2014 - 2018)",
  ].join("\n");
  const cleanParsed = parseResumeText(cleanCv);
  const cleanQuality = assessCvExtractionQuality({ text: cleanCv, format: "pdf", parsed: cleanParsed });
  assert.equal(cleanQuality.status, "ok");
  assert.equal(cleanParsed.fullName, "Amina Mwangi");
  assert.ok(cleanParsed.experience.length >= 1);
  assert.ok(cleanParsed.skills.includes("PostgreSQL"));

  // 2. Multipage CV with repeated headers/footers
  const multipageCv = [
    cleanCv,
    "",
    "Page 1 of 3",
    "Amina Mwangi - Confidential Resume",
    "Infrastructure Engineer - LedgerFlow (2019 - Dec 2021)",
    "- Migrated legacy cron pipelines to durable workflow workers with 99.98% uptime.",
    "Page 2 of 3",
    "Projects",
    "OpenLedger CLI - Open source reconciliation verifier in Go",
    "Page 3 of 3",
  ].join("\n");
  const multiParsed = parseResumeText(multipageCv);
  const multiQuality = assessCvExtractionQuality({ text: multipageCv, format: "pdf", pageCount: 3, parsed: multiParsed });
  assert.notEqual(multiQuality.status, "poor");
  assert.ok(multiParsed.experience.length >= 1);
  assert.ok(multiParsed.projects.length >= 1);

  // 3. Multi-column layout text with interleaved sidebar skills
  const twoColCv = [
    "Daniel Karanja        CORE SKILLS",
    "Staff Platform Engineer        Rust, Go, Kubernetes, Terraform",
    "EXPERIENCE",
    "Staff Platform Engineer — CloudMesh (2021 - Present)",
    "• Automated zero-downtime Kubernetes cluster upgrades across 18 regions.",
    "• Built eBPF network telemetry pipeline for tenant isolation.",
    "EDUCATION",
    "B.Eng. Software Engineering — Strathmore University (2015 - 2019)",
  ].join("\n");
  const twoColParsed = parseResumeText(twoColCv);
  const twoColQuality = assessCvExtractionQuality({ text: twoColCv, format: "pdf", parsed: twoColParsed });
  assert.notEqual(twoColQuality.status, "poor");
  assert.ok(twoColParsed.experience.length >= 1);

  // 4. Bullets & nested sections (nested sub-bullets + Certifications)
  const nestedCv = [
    "Priya Nair",
    "Principal QA & Reliability Engineer",
    "Experience",
    "Lead SDET - FinRails (2020 - Present)",
    "* Designed contract testing harness:",
    "  - Verified 140 API endpoints across staging and canary.",
    "  - Caught 19 breaking schema regressions prior to release.",
    "Certifications",
    "AWS Certified Solutions Architect - Associate",
    "CKAD: Certified Kubernetes Application Developer",
    "Skills",
    "Playwright, TypeScript, GraphQL, PostgreSQL, Linux",
  ].join("\n");
  const nestedParsed = parseResumeText(nestedCv);
  const nestedQuality = assessCvExtractionQuality({ text: nestedCv, format: "docx", parsed: nestedParsed });
  assert.notEqual(nestedQuality.status, "poor");
  assert.ok(nestedParsed.experience[0]?.bullets.length >= 2);
  assert.ok(nestedParsed.certifications.length >= 2);

  // 5. Unusual fonts / ligatures / symbol noise
  const ligatureCv = [
    "Lukas Novak",
    "Senior Security Architect",
    "Summary",
    "Focus on zero-trust identity architecture and ﬁnancial compliance workflows.",
    "Experience",
    "Security Architect ▪ VaultCore (2021 – Present)",
    "▪ Implemented hardware-backed ﬁdo2 authentication across ﬂeet consoles.",
    "Skills",
    "Identity, OAuth2, OpenSSL, Go, Linux, Kubernetes",
  ].join("\n");
  const ligatureParsed = parseResumeText(ligatureCv);
  const ligatureQuality = assessCvExtractionQuality({ text: ligatureCv, format: "pdf", parsed: ligatureParsed });
  assert.notEqual(ligatureQuality.status, "poor");
  assert.ok(ligatureParsed.skills.length >= 4);

  // 6. Scanned PDF / minimal extracted text -> poor quality, blocked from Master CV
  const scannedQuality = assessCvExtractionQuality({
    text: "Scan 001",
    format: "pdf",
    byteSize: 820_000,
    pageCount: 2,
    isLikelyScanned: true,
    parsed: parseResumeText("Scan 001"),
  });
  assert.equal(scannedQuality.status, "poor");
  assert.ok(scannedQuality.issues.length > 0);

  // 7. Broken encoding / mojibake / replacement glyphs -> flagged poor / needs-review
  const garbled = [
    "\uFFFD\uFFFD\uFFFD \uFFFD\uFFFD\uFFFD\uFFFD \uFFFD\uFFFD\uFFFD",
    "### ### @@@ ~~~ $$$ %%% ^^^",
    "\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD",
  ].join("\n");
  const garbledParsed = parseResumeText(garbled);
  const garbledQuality = assessCvExtractionQuality({ text: garbled, format: "pdf", parsed: garbledParsed });
  assert.equal(garbledQuality.status, "poor");

  // 8. Duplicate section headings
  const dupHeadingsCv = [
    "Samuel Boateng",
    "Product Engineer",
    "Experience",
    "Senior Frontend Engineer - PayHub (2022 - Present)",
    "- Shipped offline-first merchant checkout UI in React.",
    "Experience",
    "Frontend Engineer - RetailOS (2019 - 2022)",
    "- Built accessible design system components.",
    "Skills",
    "React, TypeScript, Electron, Playwright",
  ].join("\n");
  const dupParsed = parseResumeText(dupHeadingsCv);
  const dupQuality = assessCvExtractionQuality({ text: dupHeadingsCv, format: "docx", parsed: dupParsed });
  assert.notEqual(dupQuality.status, "poor");
  assert.ok(dupParsed.experience.length >= 2);

  // 9. Missing dates on experience roles
  const undatedCv = [
    "Grace Osei",
    "Operations Lead",
    "Summary",
    "Cross-functional program lead managing supplier operations.",
    "Experience",
    "Operations Lead - TransitCo",
    "- Coordinated 25 regional hubs across West Africa.",
    "- Cut fulfillment turnaround from 48 hours to 18 hours.",
    "Skills",
    "Operations, SQL, Excel, Logistics, Stakeholder Management",
  ].join("\n");
  const undatedParsed = parseResumeText(undatedCv);
  const undatedQuality = assessCvExtractionQuality({ text: undatedCv, format: "txt", parsed: undatedParsed });
  assert.notEqual(undatedQuality.status, "poor");
  assert.ok(undatedParsed.experience.length >= 1);

  // 10. Out-of-order sections (Skills -> Education -> Experience -> Summary)
  const outOfOrderCv = [
    "Elena Popescu",
    "Data Platform Engineer",
    "Skills",
    "Python, dbt, BigQuery, Airflow, Spark",
    "Education",
    "M.Sc. Data Engineering — Politehnica Bucharest (2016 - 2018)",
    "Experience",
    "Senior Data Engineer - TelemetryOne (2020 - Present)",
    "- Built partitioned BigQuery ingestion processing 8TB daily.",
    "Summary",
    "Data engineer focused on warehouse reliability and cost governance.",
  ].join("\n");
  const orderParsed = parseResumeText(outOfOrderCv);
  const orderQuality = assessCvExtractionQuality({ text: outOfOrderCv, format: "docx", parsed: orderParsed });
  assert.equal(orderQuality.status, "ok");
  assert.ok(orderParsed.skills.includes("BigQuery"));
  assert.ok(orderParsed.experience.length >= 1);
  assert.ok(orderParsed.summary.includes("warehouse reliability"));

  // 11. Contact info & links (email, phone, GitHub, LinkedIn)
  const linksCv = [
    "Mateo Silva",
    "Full-Stack Engineer",
    "Email: mateo@example.dev | Phone: +34 600 112 233",
    "GitHub: https://github.com/mateosilva | LinkedIn: https://linkedin.com/in/mateosilva",
    "Skills",
    "Node.js, React, PostgreSQL, GraphQL",
    "Experience",
    "Software Engineer - CivicTech (2021 - Present)",
    "- Built public procurement analytics portal.",
  ].join("\n");
  const linksParsed = parseResumeText(linksCv);
  const linksQuality = assessCvExtractionQuality({ text: linksCv, format: "txt", parsed: linksParsed });
  assert.equal(linksQuality.status, "ok");
  assert.ok(linksParsed.links.some((l) => l.includes("github.com/mateosilva")));
  assert.ok(linksParsed.links.some((l) => l.includes("linkedin.com/in/mateosilva")));
});

test("CV Version History & Multi-CV Selection: non-destructive snapshot restore and explicit selection rules", () => {
  const t0 = Date.now() - 20_000;
  let draft = createResumeVersion(
    {
      name: "Master CV",
      kind: "master",
      targetRole: "Backend Engineer",
      status: "ready",
      contentMarkdown: "# Alex\n## Summary\nVersion 1 summary.",
      note: "Initial Master CV",
    },
    t0,
  );
  draft = updateResumeVersionWithHistory(
    draft,
    "# Alex\n## Summary\nVersion 2 summary.",
    "Edited summary v2",
    t0 + 5_000,
  );
  draft = updateResumeVersionWithHistory(
    draft,
    "# Alex\n## Summary\nVersion 3 summary.",
    "Edited summary v3",
    t0 + 10_000,
  );
  assert.equal(draft.changeHistory.length, 3);

  // Restoring Version 1 preserves Version 3 in changeHistory without deleting older snapshots
  const v1Snapshot = draft.changeHistory[0];
  const restored = updateResumeVersionWithHistory(
    draft,
    v1Snapshot.contentMarkdown,
    "Restored earlier version",
    t0 + 15_000,
  );
  assert.equal(restored.contentMarkdown, v1Snapshot.contentMarkdown);
  assert.equal(restored.changeHistory.length, 4);
  assert.ok(restored.changeHistory.some((s) => s.contentMarkdown.includes("Version 3 summary.")));

  // Explicit multi-CV selection resolution
  assert.deepEqual(resolveDefaultCvSelection([]), {
    selectedId: "",
    requiresExplicitChoice: false,
    usableCount: 0,
  });
  assert.deepEqual(resolveDefaultCvSelection([{ id: "m1", kind: "master", usable: true }]), {
    selectedId: "m1",
    requiresExplicitChoice: false,
    usableCount: 1,
  });
  assert.deepEqual(
    resolveDefaultCvSelection([
      { id: "m1", kind: "master", usable: true },
      { id: "t1", kind: "tailored", usable: true },
    ]),
    {
      selectedId: "",
      requiresExplicitChoice: true,
      usableCount: 2,
    },
  );
  assert.deepEqual(
    resolveDefaultCvSelection(
      [
        { id: "m1", kind: "master", usable: true },
        { id: "t1", kind: "tailored", usable: true },
      ],
      "t1",
    ),
    {
      selectedId: "t1",
      requiresExplicitChoice: false,
      usableCount: 2,
    },
  );
});

test("Backup & Archive edge cases: empty restore, existing conflict warning, corrupt/unsupported rejection, missing originals, and deletion safety", () => {
  const tempOrigDir = mkdtempSync(join(tmpdir(), "eave-polish-orig-"));
  setOriginalDocumentsDirForTests(tempOrigDir);
  clearStagedArchiveBackupsForTests();

  try {
    const now = Date.now();
    const prov = createMasterProvenance({
      sourceType: "cv-import",
      sourceLabel: "cv.pdf",
      verification: "user-confirmed",
      now,
    });
    const orig = commitOriginalDocument({
      fileName: "cv.pdf",
      format: "pdf",
      data: Buffer.from("%PDF-1.4\n%%EOF\n", "latin1"),
    });

    const sourceProfile = createDefaultMasterProfile();
    sourceProfile.identity.fullName = "Nadia Okafor";
    sourceProfile.identity.headline = "Staff Infrastructure Engineer";
    sourceProfile.sourceDocuments = [
      {
        id: createCareerId("doc"),
        fileName: "cv.pdf",
        format: "pdf",
        importedAt: now,
        charCount: 18,
        excerpt: "Nadia Okafor",
        storedFileId: orig.storedFileId,
        sha256: orig.sha256,
        byteSize: orig.byteSize,
        binaryPreserved: true,
        extractionStatus: "ok",
      },
    ];
    const masterCv = createResumeVersion(
      {
        name: "Master CV",
        kind: "master",
        targetRole: "Staff Infrastructure Engineer",
        status: "ready",
        contentMarkdown: "# Nadia Okafor\n## Summary\nCloud reliability engineer.",
      },
      now,
    );
    const tailoredCv = createResumeVersion(
      {
        name: "Platform — Acme",
        kind: "tailored",
        targetRole: "Platform Engineer",
        company: "Acme",
        sourceVersionId: masterCv.id,
        contentMarkdown: "# Nadia Okafor\n## Summary\nTailored for Acme.",
      },
      now + 100,
    );
    sourceProfile.cvDrafts = [masterCv, tailoredCv];
    sourceProfile.experience = [
      {
        id: createCareerId("exp"),
        role: "Staff Infrastructure Engineer",
        company: "CloudScale",
        location: "Remote",
        startDate: "2021",
        endDate: "",
        current: true,
        summary: "Managed Kubernetes clusters",
        responsibilities: [],
        bullets: [{ id: createCareerId("bul"), text: "Cut outage recovery time 50%", provenance: prov }],
        skillsUsed: ["Kubernetes"],
        provenance: prov,
      },
    ];
    sourceProfile.interviewSessions = [
      {
        id: "prac-restore-1",
        configId: "cfg-1",
        conversationId: "conv-1",
        status: "completed",
        company: "Acme",
        roleTitle: "Platform Engineer",
        interviewerName: "Sam",
        durationMinutes: 20,
        jobDescriptionSnapshot: "Operate Kubernetes at scale.",
        focusAreas: ["Reliability"],
        optionalInstructions: "",
        selectedCvVersionId: tailoredCv.id,
        selectedCvName: tailoredCv.name,
        selectedCvKind: "tailored",
        selectedCvUpdatedAt: tailoredCv.updatedAt,
        selectedCvSnapshot: tailoredCv.contentMarkdown,
        careerContextSnapshot: "Confirmed",
        contextPermitted: true,
        externalAiConsented: true,
        activeDurationMs: 60_000,
        startedAt: now - 10_000,
        endedAt: now - 1_000,
        updatedAt: now - 1_000,
        questions: [],
        answers: [],
        evaluations: [],
        clarifications: [],
        messages: [],
      },
    ];

    const built = buildCompleteCareerArchive(sourceProfile);
    assert.equal(built.bundledOriginalsCount, 1);

    // 1. Corrupt archive rejected cleanly
    const corrupt = inspectAndStageCareerBackup({
      fileName: "broken.zip",
      buffer: Buffer.from("not-a-valid-zip-or-json", "utf-8"),
      currentCareer: createDefaultMasterProfile(),
    });
    assert.equal(corrupt.inspection.ok, false);

    // 2. Unsupported future schema rejected
    const badSchema = inspectAndStageCareerBackup({
      fileName: "future.json",
      buffer: Buffer.from(JSON.stringify({ schemaVersion: 999 }), "utf-8"),
      currentCareer: createDefaultMasterProfile(),
    });
    assert.equal(badSchema.inspection.ok, false);

    // 3. Restore into empty workspace succeeds & restores original file
    const emptyTarget = createDefaultMasterProfile();
    const stagedEmpty = inspectAndStageCareerBackup({
      fileName: "nadia-archive.zip",
      buffer: built.archiveBuffer,
      currentCareer: emptyTarget,
    });
    assert.equal(stagedEmpty.inspection.ok, true);
    assert.ok(stagedEmpty.inspectionId);
    let current = emptyTarget;
    current = commitStagedBackupRestore(stagedEmpty.inspectionId, (next) => next);
    assert.equal(current.identity.fullName, "Nadia Okafor");
    assert.equal(isMasterProfile(current) ? current.cvDrafts.length : 0, 2);
    assert.ok(existsSync(join(tempOrigDir, orig.storedFileId)));

    // 4. Restore again into existing workspace: warns about matching records & does not duplicate IDs
    const stagedConflict = inspectAndStageCareerBackup({
      fileName: "nadia-archive.zip",
      buffer: built.archiveBuffer,
      currentCareer: current,
    });
    assert.equal(stagedConflict.inspection.ok, true);
    assert.ok(stagedConflict.inspection.conflictingCvIds.length === 2);
    assert.ok(stagedConflict.inspection.conflictingSessionIds.length === 1);
    assert.ok(
      stagedConflict.inspection.warnings.some((w) => w.includes("Matching records found")),
    );
    const restoredAgain = commitStagedBackupRestore(stagedConflict.inspectionId!, (next) => next);
    assert.equal(isMasterProfile(restoredAgain) ? restoredAgain.cvDrafts.length : 0, 2);
    assert.equal(isMasterProfile(restoredAgain) ? restoredAgain.interviewSessions?.length : 0, 1);

    // 5. Deleting a CV with snapshot purge preserves original docs and session scores/metadata
    if (isMasterProfile(restoredAgain)) {
      const afterDelete = applyCvDeletion(restoredAgain, tailoredCv.id, {
        purgeHistoricalCvSnapshots: true,
      });
      assert.equal(afterDelete.sourceDocuments.length, 1);
      assert.equal(afterDelete.interviewSessions?.length, 1);
      assert.equal(afterDelete.interviewSessions?.[0].selectedCvSnapshot, "");
      assert.ok(afterDelete.interviewSessions?.[0].sourceCvDeletedAt);

      // 6. Scoped resets preserve other scopes
      const afterMemClear = clearCareerMemoryOnly(afterDelete);
      assert.equal(afterMemClear.experience.length, 0);
      assert.equal(afterMemClear.cvDrafts.length, 1);
      assert.equal(afterMemClear.interviewSessions?.length, 1);

      const afterHistClear = clearInterviewHistory(afterDelete, "practice");
      assert.equal(afterHistClear.interviewSessions?.length ?? 0, 0);
      assert.equal(afterHistClear.cvDrafts.length, 1);
      assert.equal(afterHistClear.experience.length, 1);
    }
  } finally {
    clearStagedArchiveBackupsForTests();
    setOriginalDocumentsDirForTests(null);
    rmSync(tempOrigDir, { recursive: true, force: true });
  }
});
