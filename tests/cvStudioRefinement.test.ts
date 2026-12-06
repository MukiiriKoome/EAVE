import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractResumeDocument } from "../src/main/documents/extractDocument";
import { normalizeExtractedDocumentText } from "../src/main/documents/pdfParser";
import {
  commitOriginalDocument,
  readOriginalDocumentPreviewPayload,
  setOriginalDocumentsDirForTests,
} from "../src/main/documents/originalDocuments";
import {
  buildCareerWorkflowConversation,
  isCvRewriteWorkflow,
  parseCareerWorkflowOutput,
  validateRefinedCvOutput,
} from "../src/shared/careerWorkflows";
import {
  configureResumeSkillsLoaderForTests,
  loadCareerWorkflowSkill,
} from "../src/main/llm/resumeSkillsLoader";
import { runCareerWorkflowWithTransport } from "../src/main/llm/careerLlm";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
} from "../src/shared/career";
import { assessCvExtractionQuality, parseResumeText } from "../src/shared/cvImport";
import {
  exportResumeToAtsBodyHtml,
  exportResumeToAtsHtml,
  parseAtsInlineRuns,
  parseAtsMarkdownBlocks,
} from "../src/shared/careerLocalAnalysis";
import {
  buildContentSecurityPolicy,
  validateCareerWorkflowPayload,
} from "../src/shared/ipcValidation";
import { createEmptyProfile } from "../src/shared/profile";
import { LLM_DEFAULT_MODELS, type LlmProviderId, type Settings } from "../src/shared/types";

function makeTestProviderSettings(provider: LlmProviderId): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider, model: LLM_DEFAULT_MODELS[provider] },
    apiKeys: { openai: "sk-proj-test1234567890abcdef" },
    endpoints: {
      ollamaBaseUrl: "http://localhost:11434",
      openaiCompatibleBaseUrl: "https://example.invalid/v1",
    },
    context: {
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      persona: "interview",
      customSystemPrompt: "",
    },
    profile: createEmptyProfile(),
    behavior: { autoAnswer: true, autoAnswerQuestionsOnly: true, answerStyle: "concise" },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true },
    capture: { micEnabled: true, systemEnabled: true, micDeviceId: "", vadThreshold: 0.015, silenceMs: 900 },
    appearance: { theme: "dark" },
  };
}

function buildPdfWithObjStmFontsAndBinaryNoise(): Buffer {
  // Construct a synthetic multi-page PDF with:
  // - Compressed /ObjStm storing Catalog, Pages, Page 1, Page 2, and 2 subset Identity-H Fonts
  // - Separate /ToUnicode CMap streams (collision test: CID 0x0001 means 'H' in Font 1 and 'E' in Font 2)
  // - Embedded binary font /Length1 stream containing bogus "endobj" / binary control chars (must be ignored!)
  // - Array-form beginbfrange in CMap 2
  const cmap1 = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 begincodespacerange <0000> <ffff> endcodespacerange",
    "6 beginbfchar",
    "<0001> <0057>", // W
    "<0002> <0061>", // a
    "<0003> <006e>", // n
    "<0004> <006a>", // j
    "<0005> <0069>", // i
    "<0006> <006b>", // k
    "endbfchar",
    "1 beginbfrange",
    "<0007> <0009> [<0075> <0020> <004d>]", // u, space, M
    "endbfrange",
    "endcmap",
  ].join("\n");

  const cmap2 = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 begincodespacerange <0000> <ffff> endcodespacerange",
    "5 beginbfchar",
    "<0001> <0045>", // E (collides intentionally with 0x0001 -> W in Font 1!)
    "<0002> <0064>", // d
    "<0003> <0075>", // u
    "<0004> <0063>", // c
    "<0005> <0061>", // a
    "endbfchar",
    "endcmap",
  ].join("\n");

  const page1Stream = [
    "BT",
    "/F1 16 Tf 1 0 0 1 72 760 Tm <000100020003000400050006000700080009> Tj",
    "/F1 11 Tf 1 0 0 1 72 735 Tm (Senior Backend Engineer \\227 Nairobi, Kenya) Tj",
    "/F2 12 Tf 1 0 0 1 72 700 Tm <00010002000300040005> Tj",
    "/F1 12 Tf 1 0 0 1 106 700 Tm (tion) Tj",
    "/F1 10 Tf 1 0 0 1 72 680 Tm (B.Sc. Computer Science \\227 Jomo Kenyatta University of Agriculture & Technology) Tj",
    "/F1 10 Tf 1 0 0 1 72 30 Tm (Page 1 of 2) Tj",
    "ET",
  ].join("\n");

  const page2Stream = [
    "BT",
    "/F1 12 Tf 1 0 0 1 72 760 Tm (EXPERIENCE) Tj",
    "/F1 10 Tf 1 0 0 1 72 740 Tm (Backend Engineer | Savanna Pay | 2021 - Present) Tj",
    "/F1 10 Tf 1 0 0 1 72 724 Tm (\\225 Built idempotent settlement APIs in TypeScript and PostgreSQL.) Tj",
    "/F1 10 Tf 1 0 0 1 72 30 Tm (Page 2 of 2) Tj",
    "ET",
  ].join("\n");

  // Fake binary TrueType /Length1 font stream with NULs & literal parens that naive parsers leak!
  const fakeFontBinary = Buffer.concat([
    Buffer.from("\x00\x01\x00\x00(endobj << /BinaryLeak >>)\x03\x04\x07\x00", "latin1"),
    Buffer.alloc(240, 0x05),
  ]);

  // Objects stored inside /ObjStm: 1(Catalog), 2(Pages), 3(Page1), 4(Page2), 5(Font1), 6(Font2), 7(Resources)
  const objDefs: Array<[number, string]> = [
    [1, "<</Type /Catalog/Pages 2 0 R>>"],
    [2, "<</Type /Pages/Count 2/Kids [3 0 R 4 0 R]>>"],
    [3, "<</Type /Page/Parent 2 0 R/Contents 10 0 R/Resources 7 0 R>>"],
    [4, "<</Type /Page/Parent 2 0 R/Contents 11 0 R/Resources 7 0 R>>"],
    [5, "<</Type /Font/Subtype /Type0/Encoding /Identity-H/ToUnicode 12 0 R>>"],
    [6, "<</Type /Font/Subtype /Type0/Encoding /Identity-H/ToUnicode 13 0 R>>"],
    [7, "<</Font <</F1 5 0 R /F2 6 0 R>>>>"],
  ];

  let bodyStr = "";
  const headerParts: string[] = [];
  for (const [id, text] of objDefs) {
    headerParts.push(`${id} ${bodyStr.length}`);
    bodyStr += `${text}\n`;
  }
  const objStmHeader = `${headerParts.join(" ")}\n`;
  const objStmCompressed = deflateSync(Buffer.from(`${objStmHeader}${bodyStr}`, "latin1"));

  const cmap1Def = deflateSync(Buffer.from(cmap1, "latin1"));
  const cmap2Def = deflateSync(Buffer.from(cmap2, "latin1"));
  const p1Def = deflateSync(Buffer.from(page1Stream, "latin1"));
  const p2Def = deflateSync(Buffer.from(page2Stream, "latin1"));
  const fontDef = deflateSync(fakeFontBinary);

  const chunks: Buffer[] = [Buffer.from("%PDF-1.7\n", "latin1")];
  const pushStreamObj = (id: number, dict: string, data: Buffer): void => {
    chunks.push(Buffer.from(`${id} 0 obj\n${dict}\nstream\n`, "latin1"));
    chunks.push(data);
    chunks.push(Buffer.from("\nendstream\nendobj\n", "latin1"));
  };

  pushStreamObj(10, `<</Filter /FlateDecode/Length ${p1Def.length}>>`, p1Def);
  pushStreamObj(11, `<</Filter /FlateDecode/Length ${p2Def.length}>>`, p2Def);
  pushStreamObj(12, `<</Filter /FlateDecode/Length ${cmap1Def.length}>>`, cmap1Def);
  pushStreamObj(13, `<</Filter /FlateDecode/Length ${cmap2Def.length}>>`, cmap2Def);
  pushStreamObj(14, `<</Length1 ${fakeFontBinary.length}/Filter /FlateDecode/Length ${fontDef.length}>>`, fontDef);
  pushStreamObj(
    15,
    `<</Type /ObjStm/N ${objDefs.length}/First ${objStmHeader.length}/Filter /FlateDecode/Length ${objStmCompressed.length}>>`,
    objStmCompressed,
  );
  chunks.push(Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1"));
  return Buffer.concat(chunks);
}

test("CV extraction root-cause fix: unpacks /ObjStm, isolates per-font ToUnicode CMaps, ignores /Length1 font binaries, and keeps reading order", async () => {
  const prevPath = process.env.PATH;
  const pdfBuf = buildPdfWithObjStmFontsAndBinaryNoise();

  try {
    // Force pure-Node PDF extraction path even on hosts with Poppler installed!
    process.env.PATH = "";
    const res = await extractResumeDocument({
      fileName: "wanjiku-synthetic-cv.pdf",
      buffer: pdfBuf,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.pageCount, 2);
    assert.ok(res.text.includes("Wanjiku M"), `Expected Font 1 CMap decoding, got: ${res.text}`);
    assert.ok(res.text.includes("Education"), `Expected isolated Font 2 CMap decoding without collision, got: ${res.text}`);
    assert.ok(res.text.includes("Jomo Kenyatta University of Agriculture & Technology"));
    assert.ok(res.text.includes("Savanna Pay"));
    assert.ok(!res.text.includes("BinaryLeak"), "Binary /Length1 font stream must never leak into extracted text");
    assert.ok(!res.text.includes("Page 1 of 2"), "Repeating page footers must be stripped cleanly");
    assert.ok(!res.text.includes("Page 2 of 2"));

    // Quality checks: zero control characters, zero replacement characters, zero binary syntax
    assert.equal(res.qualityReport?.metrics.controlCharCount, 0);
    assert.equal(res.qualityReport?.metrics.replacementCharCount, 0);
  } finally {
    process.env.PATH = prevPath;
  }
});

test("CV extraction normalizes ligatures, PUA bullets, repeating headers, and preserves custom sections without merging into Education", () => {
  const page1 = [
    "Kamau Njoroge",
    "Nairobi, Kenya | github.com/kamau-dev",
    "SUMMARY",
    "Built high-reliability payment ﬂows with certi\ufb01ed accuracy.",
    "TECHNICAL SKILLS (Prioritized for Backend)",
    "TypeScript, Go, PostgreSQL",
    "EDUCATION",
    "- B.Sc. Software Engineering — University of Nairobi (2017 - 2021)",
    "- B.Sc. Software Engineering — University of Nairobi (2017 - 2021)",
    "WORK AUTHORIZATION & SETUP",
    "Eligible for remote global contracts; fibre backup in Nairobi.",
  ].join("\n");

  const page2 = [
    "Kamau Njoroge",
    "AI VIDEO EVALUATION EXPERIENCE",
    "QA Lead | VisionLabs | 2022 - Present",
    "\uf0b7 Evaluated 1,200+ synthetic clips for physics consistency.",
    "Page 2 of 2",
  ].join("\n");

  const normalized = normalizeExtractedDocumentText(`${page1}\n\n${page2}`, [page1, page2]);
  assert.ok(normalized.includes("flows with certified accuracy"), "Ligatures (fl/fi) should normalize cleanly");
  assert.ok(normalized.includes("- Evaluated 1,200+ synthetic clips"), "PUA bullets should normalize to '- '");
  assert.ok(!normalized.includes("Page 2 of 2"));

  const parsed = parseResumeText(normalized);
  assert.equal(parsed.education.length, 1, "Duplicate identical Education rows must deduplicate");
  assert.equal(parsed.experience.length, 1, "Domain-qualified experience headings must parse experience");
  assert.equal(parsed.skills.length, 3, "Parenthesized Technical Skills heading must extract skills");
  assert.ok(
    parsed.additionalSections.some((s) => s.heading === "WORK AUTHORIZATION & SETUP"),
    "Unmapped custom section must stay isolated instead of merging into Education",
  );
  assert.ok(
    !parsed.education[0].details.includes("fibre backup"),
    "Subsequent custom section prose must never leak into Education details",
  );

  // Quality checker detects duplicated Education lines when passed raw
  const dupQuality = assessCvExtractionQuality({ text: page1, format: "pdf", byteSize: 40_000, pageCount: 1 });
  assert.ok(dupQuality.issues.some((i) => i.code === "duplicated-content"));

  // Apply import preview -> Master CV preserves custom additional sections cleanly
  const master = createDefaultMasterProfile();
  const preview = buildCareerImportPreview(
    parsed,
    {
      fileName: "kamau.pdf",
      format: "pdf",
      importedAt: Date.now(),
      charCount: normalized.length,
      excerpt: normalized,
      extractionStatus: "needs-review",
    },
    master,
  );
  const imported = applyCareerImportPreview(master, preview, { createMasterVersion: true });
  assert.ok(imported.cvDrafts[0]?.contentMarkdown.includes("## WORK AUTHORIZATION & SETUP"));
  assert.ok(imported.cvDrafts[0]?.contentMarkdown.includes("University of Nairobi"));
});

test("CV extraction DOCX parser preserves Word Heading styles, list bullets, and table rows", async () => {
  // Build minimal valid DOCX ZIP containing Heading1, Heading2, ListParagraph, and a 2-column Competency table
  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Faith Chebet</w:t></w:r></w:p>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>TECHNICAL SKILLS (Prioritized)</w:t></w:r></w:p>`,
    `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Languages</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Python, SQL, TypeScript</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>EXPERIENCE</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t>Data Engineer | Rift Analytics | 2023 - Present</w:t></w:r></w:p>`,
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Built streaming ETL pipelines cleanly.</w:t></w:r></w:p>`,
    `</w:body></w:document>`,
  ].join("");

  const entryData = Buffer.from(xml, "utf8");
  const entryName = Buffer.from("word/document.xml", "utf8");
  // Build minimal uncompressed (store=0) valid ZIP
  const lfh = Buffer.alloc(30 + entryName.length);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(0, 8); // store
  lfh.writeUInt32LE(entryData.length, 18);
  lfh.writeUInt32LE(entryData.length, 22);
  lfh.writeUInt16LE(entryName.length, 26);
  entryName.copy(lfh, 30);

  const cdh = Buffer.alloc(46 + entryName.length);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt32LE(entryData.length, 20);
  cdh.writeUInt32LE(entryData.length, 24);
  cdh.writeUInt16LE(entryName.length, 28);
  cdh.writeUInt32LE(0, 42);
  entryName.copy(cdh, 46);

  const cdOffset = lfh.length + entryData.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdh.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  const docxBuf = Buffer.concat([lfh, entryData, cdh, eocd]);
  const res = await extractResumeDocument({ fileName: "faith.docx", buffer: docxBuf });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.ok(res.text.includes("# Faith Chebet"));
  assert.ok(res.text.includes("## TECHNICAL SKILLS (Prioritized)"));
  assert.ok(res.text.includes("Languages | Python, SQL, TypeScript"));
  assert.ok(res.text.includes("- Built streaming ETL pipelines cleanly."));
});

test("ResumeSkills integration: loads real SKILL.md or bundled spec, passes full CV, enforces canonical format, and audits hallucinations", async () => {
  const skillDir = mkdtempSync(join(tmpdir(), "eave-skills-test-"));
  try {
    mkdirSync(join(skillDir, "resume-tailor"), { recursive: true });
    writeFileSync(
      join(skillDir, "resume-tailor", "SKILL.md"),
      "---\nname: resume-tailor\n---\n# Resume Tailor\nLead with most relevant verified achievements and reorder skills truthfully.",
      "utf8",
    );

    configureResumeSkillsLoaderForTests({ searchDirs: [skillDir], disableDiskFiles: false });
    const loadedDisk = loadCareerWorkflowSkill("resume-tailor");
    assert.equal(loadedDisk.skillId, "resume-tailor");
    assert.equal(loadedDisk.source, "local-skill-file");
    assert.ok(loadedDisk.instructions.includes("Lead with most relevant verified achievements"));

    configureResumeSkillsLoaderForTests({ disableDiskFiles: true });
    const loadedBundled = loadCareerWorkflowSkill("resume-tailor");
    assert.equal(loadedBundled.source, "bundled-skill-spec");

    // Verify large CV Markdown (>14,000 chars previously truncated) passes in full up to 50k chars
    const longExperienceBullet = "Architected distributed payment reconciliation pipelines across multi-region clusters. ".repeat(220);
    const bigCvMd = [
      "# Otieno Ochieng",
      "**Principal Backend Engineer**",
      "Nairobi, Kenya | GitHub: https://github.com/otieno",
      "",
      "## Summary",
      "Backend engineer focused on financial infrastructure.",
      "",
      "## Skills",
      "Go • TypeScript • PostgreSQL",
      "",
      "## Experience",
      "### Senior Engineer — SavannaPay (2021 – Present)",
      `- ${longExperienceBullet}`,
      "",
      "## Education",
      "- B.Sc. Computer Science — Strathmore University (2016 – 2020)",
    ].join("\n");
    assert.ok(bigCvMd.length > 16_000);

    const profile = createDefaultMasterProfile();
    profile.identity.fullName = "Otieno Ochieng";
    profile.experience.push({
      id: "exp-1",
      role: "Senior Engineer",
      company: "SavannaPay",
      location: "Nairobi",
      startDate: "2021",
      endDate: "",
      current: true,
      summary: "",
      responsibilities: [],
      bullets: [{ id: "b-1", text: "Built payment pipelines.", provenance: createMasterProvenance() }],
      skillsUsed: ["Go", "PostgreSQL"],
      provenance: createMasterProvenance(),
    });
    profile.skills.push({
      id: "s-1",
      name: "Go",
      category: "Languages",
      proficiency: "core",
      evidence: "4 yrs",
      provenance: createMasterProvenance(),
    });
    profile.education.push({
      id: "edu-1",
      institution: "Strathmore University",
      degree: "B.Sc. Computer Science",
      dateRange: "2016 - 2020",
      details: "",
      provenance: createMasterProvenance(),
    });
    profile.contextSettings.allowExternalAiProcessing = true;

    const tailoredDraft = createResumeVersion({
      name: "Staff SWE — Acme",
      kind: "tailored",
      targetRole: "Staff SWE",
      company: "Acme",
      contentMarkdown: bigCvMd,
    });
    profile.cvDrafts.push(tailoredDraft);

    const conv = buildCareerWorkflowConversation({
      workflowId: "resume-tailor",
      careerProfile: profile,
      activeResumeMarkdown: tailoredDraft.contentMarkdown,
      jobDescriptionText: "Requires Kubernetes and Go experience.",
      targetVersionId: tailoredDraft.id,
      targetVersionName: tailoredDraft.name,
      skillId: loadedDisk.skillId,
      skillInstructions: loadedDisk.instructions,
    });
    assert.ok(conv.system.includes('<RESUME_SKILL_INSTRUCTIONS skill="resume-tailor">'));
    assert.ok(conv.system.includes("CANONICAL EAVE CV MARKDOWN"));
    assert.ok(conv.messages[0].content.includes("Staff SWE — Acme"));
    // Verify text past the old 14,000-char limit was NOT dropped
    assert.ok(conv.messages[0].content.includes("Strathmore University"));

    // Test runCareerWorkflowWithTransport end-to-end with fabricated additions & Needs Confirmation extraction
    const wfRes = await runCareerWorkflowWithTransport({
      settings: makeTestProviderSettings("openai"),
      careerProfile: profile,
      request: {
        requestId: "wf-audit-test",
        workflowId: "resume-tailor",
        activeResumeMarkdown: tailoredDraft.contentMarkdown,
        jobDescriptionText: "Seeking Kubernetes and Go engineer.",
        targetVersionId: tailoredDraft.id,
        targetVersionName: tailoredDraft.name,
        userConfirmedExternalSend: true,
      },
      callerSignal: new AbortController().signal,
      transport: async () => ({
        text: [
          "```markdown",
          "# Otieno Ochieng",
          "**Staff Backend Engineer**",
          "",
          "## Summary",
          "Backend specialist with 99% uptime impact.",
          "",
          "## Skills",
          "Go • Kubernetes",
          "",
          "## Experience",
          "### Senior Engineer — SavannaPay (2021 – Present)",
          "- Architected payment systems with $5M savings.",
          "### Consultant — InventedCorp (2019 – 2020)",
          "- Managed Kubernetes clusters.",
          "",
          "## Needs Confirmation / Questions",
          "- Do you have production Kubernetes experience?",
          "```",
        ].join("\n"),
        inputTokens: 400,
        outputTokens: 250,
      }),
    });

    assert.equal(wfRes.ok, true);
    if (!wfRes.ok) return;
    assert.equal(wfRes.skillUsed?.skillId, "resume-tailor");
    assert.equal(wfRes.skillUsed?.source, "bundled-skill-spec");
    // Needs Confirmation should be extracted into questions[] & stripped from canonical CV markdown on rewrite workflows
    assert.ok(!wfRes.output.markdown.includes("## Needs Confirmation / Questions"));
    assert.equal(wfRes.output.questions[0], "Do you have production Kubernetes experience?");

    assert.ok(wfRes.validationAudit);
    assert.ok(wfRes.validationAudit!.droppedSections.includes("education"), "Must flag dropped Education section");
    assert.ok(wfRes.validationAudit!.unverifiedAdditions.employers.includes("InventedCorp"), "Must flag invented employer");
    assert.ok(wfRes.validationAudit!.unverifiedAdditions.metrics.some((m) => m.includes("99%") || m.includes("$5M")));
    assert.ok(wfRes.validationAudit!.unverifiedAdditions.skillsFromJd.includes("Kubernetes"), "Must flag JD keyword added without evidence");

    // Faithful canonical refinement yields zero audit warnings or dropped sections
    const faithfulAudit = validateRefinedCvOutput({
      originalMarkdown: tailoredDraft.contentMarkdown,
      refinedMarkdown: [
        "# Otieno Ochieng",
        "**Principal Backend Engineer**",
        "Nairobi, Kenya | GitHub: https://github.com/otieno",
        "",
        "## Summary",
        "Backend engineer specializing in resilient Go and PostgreSQL infrastructure.",
        "",
        "## Skills",
        "Go • TypeScript • PostgreSQL",
        "",
        "## Experience",
        "### Senior Engineer — SavannaPay (2021 – Present)",
        "- Architected multi-region payment settlement pipelines.",
        "",
        "## Education",
        "- B.Sc. Computer Science — Strathmore University (2016 – 2020)",
      ].join("\n"),
      careerProfile: profile,
      jobDescriptionText: "Seeking Go and PostgreSQL engineer.",
    });
    assert.equal(faithfulAudit.validStructure, true);
    assert.equal(faithfulAudit.isCanonicalMarkdown, true);
    assert.deepEqual(faithfulAudit.droppedSections, []);
    assert.deepEqual(faithfulAudit.warnings, []);

    // Advisory workflow retains ## Needs Confirmation inside markdown for reading
    assert.equal(isCvRewriteWorkflow("job-description-analyzer"), false);
    const advisory = parseCareerWorkflowOutput(
      "## Summary\nMatch breakdown\n\n## Needs Confirmation / Questions\n- Confirm tenure",
      "job-description-analyzer",
    );
    assert.ok(advisory.markdown.includes("## Needs Confirmation / Questions"));

    // Payload validation allows targetVersionId / refinementScope and rejects invalid workflow ids
    const validPayload = validateCareerWorkflowPayload({
      requestId: "r-1",
      workflowId: "resume-ats-optimizer",
      targetVersionId: tailoredDraft.id,
      targetVersionName: tailoredDraft.name,
      refinementScope: "experience",
    });
    assert.equal(validPayload.targetVersionId, tailoredDraft.id);
    assert.equal(validPayload.refinementScope, "experience");
  } finally {
    configureResumeSkillsLoaderForTests({ searchDirs: null, disableDiskFiles: false });
    rmSync(skillDir, { recursive: true, force: true });
  }
});

test("Inline original document preview IPC helper reads PDF bytes safely, blocks traversal, and CVRenderer formats links/tables/dates safely", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-orig-preview-"));
  try {
    setOriginalDocumentsDirForTests(dir);
    const samplePdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n", "latin1");
    const committed = commitOriginalDocument({
      fileName: "Wanjiku CV.pdf",
      format: "pdf",
      data: samplePdf,
    });

    const preview = readOriginalDocumentPreviewPayload({
      storedFileId: committed.storedFileId,
      fileName: committed.fileName,
      format: "pdf",
      fallbackExcerpt: "Fallback text",
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.binaryAvailable, true);
    assert.equal(Buffer.compare(Buffer.from(preview.pdfBytes!), samplePdf), 0);

    // Path traversal attempt falls back safely without leaking host files
    const traversal = readOriginalDocumentPreviewPayload({
      storedFileId: "../../etc/passwd",
      fileName: "passwd.pdf",
      format: "pdf",
    });
    assert.equal(traversal.ok, false);
    assert.equal(traversal.binaryAvailable, false);
  } finally {
    setOriginalDocumentsDirForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }

  // CVRenderer inline & block fidelity (links, code, tables, hr, right-aligned dates, XSS safety)
  const sampleMd = [
    "# Wanjiku Njoroge",
    "**Staff Engineer**",
    "Nairobi | [GitHub](https://github.com/wanjiku) | [Evil](javascript:alert(1)) | `Go`",
    "",
    "---",
    "",
    "## Experience",
    "### Senior Engineer — PayGrid Africa (Jan 2022 – Present)",
    "- Built *resilient* settlement workers",
    "",
    "| Skill | Proficiency |",
    "| --- | --- |",
    "| TypeScript | Core |",
  ].join("\n");

  const blocks = parseAtsMarkdownBlocks(sampleMd);
  assert.ok(blocks.some((b) => b.type === "hr"));
  assert.ok(blocks.some((b) => b.type === "h3" && b.dateSuffix === "Jan 2022 – Present"));
  assert.ok(blocks.some((b) => b.type === "table" && b.rows[0]?.[0] === "TypeScript"));

  const runs = parseAtsInlineRuns("See [GitHub](https://github.com/wanjiku) and [Bad](javascript:alert(1))");
  assert.equal(runs.find((r) => r.text === "GitHub")?.href, "https://github.com/wanjiku");
  assert.equal(runs.find((r) => r.text === "Bad")?.href, undefined);

  const html = exportResumeToAtsBodyHtml(sampleMd);
  assert.ok(html.includes('href="https://github.com/wanjiku"'));
  assert.ok(!html.includes("javascript:alert(1)"));
  assert.ok(html.includes('class="eave-cv-role-date"'));
  assert.ok(html.includes("<em>resilient</em>"));
  assert.ok(html.includes("<table>"));

  const fullDoc = exportResumeToAtsHtml("Wanjiku CV", sampleMd);
  assert.ok(fullDoc.includes("overflow-wrap: anywhere"));

  const prodCsp = buildContentSecurityPolicy(false);
  assert.ok(prodCsp.includes("object-src 'none'"));
  assert.ok(prodCsp.includes("frame-src 'self' blob:"));
});
