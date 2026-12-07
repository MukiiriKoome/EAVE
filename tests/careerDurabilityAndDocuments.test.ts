import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { extractResumeDocument } from "../src/main/documents/extractDocument";
import {
  clearOriginalDocuments,
  commitOriginalDocument,
  discardStagedOriginalDocument,
  hasStagedOriginalDocument,
  readOriginalDocumentPreviewPayload,
  readStagedOriginalDocument,
  setOriginalDocumentsDirForTests,
  stageOriginalDocument,
} from "../src/main/documents/originalDocuments";
import {
  clearAllCareerRecoveryInStore,
  clearPendingCvImportInStore,
  clearUnsavedCvDraftInStore,
  readCareerRecoveryState,
  savePendingCvImportInStore,
  saveUnsavedCvDraftInStore,
  setCareerRecoveryFileForTests,
} from "../src/main/careerRecoveryStore";
import {
  getCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import { resumeInterviewSessionInCareer } from "../src/main/interviewEngine";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
  createResumeVersion,
} from "../src/shared/career";
import { createInterviewConfig, createInterviewSessionFromConfig } from "../src/shared/interview";
import {
  buildStartupRecoveryItems,
  resolveDefaultCvSelection,
  resolveSessionCvLineageStatus,
} from "../src/shared/careerLifecycle";
import { exportResumeToAtsBodyHtml } from "../src/shared/careerLocalAnalysis";
import {
  assessCvExtractionQuality,
  MAX_CV_FILE_BYTES,
  parseResumeText,
} from "../src/shared/cvImport";

function buildValidZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    const compressed = deflateRawSync(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function escapePdfLiteral(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Generates a real specification-valid PDF 1.4 document with Catalog, Pages, Font,
 * compressed or uncompressed content streams, byte-accurate xref table, and %%EOF trailer.
 */
function buildValidPdf14(
  pageContents: string[],
  opts?: { compress?: boolean; encrypted?: boolean },
): Buffer {
  const objects: Array<{ id: number; body: Buffer }> = [];
  const pagesObjId = 2;
  const fontObjId = 3;
  const pageObjIds: number[] = [];
  let nextId = 4;

  for (const content of pageContents) {
    const contentId = nextId++;
    const pageId = nextId++;
    pageObjIds.push(pageId);

    const rawStream = Buffer.from(content, "latin1");
    const streamData = opts?.compress ? deflateSync(rawStream) : rawStream;
    const filter = opts?.compress ? "/Filter /FlateDecode " : "";
    const contentBuf = Buffer.concat([
      Buffer.from(`<< ${filter}/Length ${streamData.length} >>\nstream\n`, "latin1"),
      streamData,
      Buffer.from("\nendstream", "latin1"),
    ]);
    objects.push({ id: contentId, body: contentBuf });
    objects.push({
      id: pageId,
      body: Buffer.from(
        `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjId} 0 R >> >> /Contents ${contentId} 0 R >>`,
        "latin1",
      ),
    });
  }

  objects.unshift(
    {
      id: 1,
      body: Buffer.from(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`, "latin1"),
    },
    {
      id: pagesObjId,
      body: Buffer.from(
        `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>`,
        "latin1",
      ),
    },
    {
      id: fontObjId,
      body: Buffer.from(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        "latin1",
      ),
    },
  );

  let encryptObjId: number | null = null;
  if (opts?.encrypted) {
    encryptObjId = nextId++;
    objects.push({
      id: encryptObjId,
      body: Buffer.from("<< /Filter /Standard /V 2 /R 3 /Length 128 >>", "latin1"),
    });
  }

  objects.sort((a, b) => a.id - b.id);
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = new Map<number, number>();
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets.set(obj.id, cursor);
    const head = Buffer.from(`${obj.id} 0 obj\n`, "latin1");
    const tail = Buffer.from("\nendobj\n", "latin1");
    chunks.push(head, obj.body, tail);
    cursor += head.length + obj.body.length + tail.length;
  }

  const maxObjId = objects[objects.length - 1]?.id ?? 0;
  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${maxObjId + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= maxObjId; id++) {
    const off = offsets.get(id) ?? 0;
    xrefLines.push(`${String(off).padStart(10, "0")} 00000 n \n`);
  }
  const encryptRef = encryptObjId ? ` /Encrypt ${encryptObjId} 0 R` : "";
  const trailer = `trailer\n<< /Size ${maxObjId + 1} /Root 1 0 R${encryptRef} >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("") + trailer, "latin1"));
  return Buffer.concat(chunks);
}

function makePdfTextStream(lines: string[]): string {
  const ops = ["BT", "/F1 11 Tf"];
  let y = 740;
  for (const line of lines) {
    ops.push(`1 0 0 1 54 ${y} Tm (${escapePdfLiteral(line)}) Tj`);
    y -= 16;
  }
  ops.push("ET");
  return ops.join("\n");
}

function makeDocxPackage(opts: {
  documentBodyXml: string;
  documentRelsXml?: string;
  headerXml?: string;
  headerRelsXml?: string;
  footerXml?: string;
}): Buffer {
  const entries: Array<{ name: string; content: string }> = [
    {
      name: "[Content_Types].xml",
      content:
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content:
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${opts.documentBodyXml}</w:body></w:document>`,
    },
  ];
  if (opts.documentRelsXml) {
    entries.push({
      name: "word/_rels/document.xml.rels",
      content: opts.documentRelsXml,
    });
  }
  if (opts.headerXml) {
    entries.push({
      name: "word/header1.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${opts.headerXml}</w:hdr>`,
    });
  }
  if (opts.headerRelsXml) {
    entries.push({
      name: "word/_rels/header1.xml.rels",
      content: opts.headerRelsXml,
    });
  }
  if (opts.footerXml) {
    entries.push({
      name: "word/footer1.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${opts.footerXml}</w:ftr>`,
    });
  }
  return buildValidZip(entries);
}

test("Real Binary Document Matrix (12 PDF & DOCX fixtures): end-to-end extraction, parsing, quality, import preview, and ATS export", async () => {
  // 1. Real single-page valid PDF 1.4
  const cleanPdfBuf = buildValidPdf14([
    makePdfTextStream([
      "Amina Mwangi",
      "Staff Distributed Systems Engineer",
      "Nairobi, Kenya | amina@example.com | https://github.com/amina-dist",
      "Summary",
      "Architect with 8 years designing low-latency payment ledgers and resilient queues.",
      "Experience",
      "Staff Engineer - PayGrid (2022 - Present)",
      "- Reduced settlement p99 latency from 410ms to 48ms across 20M daily ledger events.",
      "- Led migration to idempotent PostgreSQL + Kafka workers.",
      "Skills",
      "Go, TypeScript, PostgreSQL, Kafka, Kubernetes",
      "Education",
      "B.Sc. Computer Science - University of Nairobi (2014 - 2018)",
    ]),
  ]);
  const res1 = await extractResumeDocument({ fileName: "amina-clean.pdf", buffer: cleanPdfBuf });
  assert.equal(res1.ok, true);
  if (res1.ok) {
    const parsed1 = parseResumeText(res1.text);
    const quality1 = assessCvExtractionQuality({
      text: res1.text,
      format: "pdf",
      byteSize: cleanPdfBuf.byteLength,
      pageCount: res1.pageCount,
      isLikelyScanned: res1.isLikelyScanned,
      parsed: parsed1,
    });
    assert.equal(parsed1.fullName, "Amina Mwangi");
    assert.ok(parsed1.skills.includes("PostgreSQL"));
    assert.ok(parsed1.experience.length >= 1);
    assert.notEqual(quality1.status, "poor");

    const base = createDefaultMasterProfile();
    const preview1 = buildCareerImportPreview(
      parsed1,
      { fileName: res1.fileName, format: "pdf", importedAt: Date.now(), charCount: res1.charCount, excerpt: res1.text },
      base,
    );
    const imported1 = applyCareerImportPreview(base, preview1, { summaryResolution: "add" });
    const atsHtml = exportResumeToAtsBodyHtml(composeMasterResumeMarkdown(imported1));
    assert.ok(atsHtml.includes("Amina Mwangi"));
    assert.ok(atsHtml.includes("PayGrid"));
  }

  // 2. Real multi-page FlateDecode PDF 1.4
  const multiPagePdf = buildValidPdf14(
    [
      makePdfTextStream([
        "Daniel Karanja",
        "Principal Platform Engineer",
        "Summary",
        "Platform architect scaling multi-region Kubernetes compute clusters.",
        "Experience",
        "Principal Engineer - CloudMesh (2021 - Present)",
        "- Cut regional failover time by 65% with automated consensus runbooks.",
      ]),
      makePdfTextStream([
        "Senior SRE - RailCore (2018 - 2021)",
        "- Built Prometheus alerting pipelines covering 4,500 microservices.",
        "Skills",
        "Go, Rust, Kubernetes, Terraform, Prometheus",
        "Education",
        "B.Eng. Software Engineering - Strathmore University (2013 - 2017)",
      ]),
    ],
    { compress: true },
  );
  const res2 = await extractResumeDocument({ fileName: "daniel-multipage.pdf", buffer: multiPagePdf });
  assert.equal(res2.ok, true);
  if (res2.ok) {
    assert.equal(res2.pageCount, 2);
    assert.ok(res2.text.includes("CloudMesh"));
    assert.ok(res2.text.includes("RailCore"));
    assert.ok(res2.text.includes("Terraform"));
  }

  // 3. Real two-column positioned PDF 1.4
  const twoColStream = [
    "BT",
    "/F1 12 Tf",
    "1 0 0 1 48 740 Tm (Lina Osei) Tj",
    "1 0 0 1 360 740 Tm (CORE SKILLS) Tj",
    "1 0 0 1 48 720 Tm (Senior Frontend Engineer) Tj",
    "1 0 0 1 360 720 Tm (TypeScript, React, Electron) Tj",
    "1 0 0 1 48 690 Tm (Experience) Tj",
    "1 0 0 1 48 670 Tm (Frontend Lead - FinPulse 2021 - Present) Tj",
    "1 0 0 1 48 652 Tm (- Reduced cold start bundle weight by 38 percent.) Tj",
    "ET",
  ].join("\n");
  const twoColPdf = buildValidPdf14([twoColStream], { compress: true });
  const res3 = await extractResumeDocument({ fileName: "lina-twocol.pdf", buffer: twoColPdf });
  assert.equal(res3.ok, true);
  if (res3.ok) {
    assert.ok(res3.text.includes("Lina Osei"));
    assert.ok(res3.text.includes("FinPulse"));
    assert.ok(res3.text.includes("Electron"));
  }

  // 4. Real PDF with Adobe glyph names / punctuation & escaped chars
  const specialPdf = buildValidPdf14([
    "BT\n/F1 11 Tf\n1 0 0 1 50 740 Tm (Kofi Mensah \\(Staff\\) - C++ & Rust) Tj\n1 0 0 1 50 720 Tm (Summary: Latency < 40ms across > 12k TPS nodes) Tj\n1 0 0 1 50 700 Tm (Experience: Lead Engineer at VaultOps 2020 - Present) Tj\n1 0 0 1 50 680 Tm (Skills: C++, Rust, Kafka, Linux) Tj\nET",
  ]);
  const res4 = await extractResumeDocument({ fileName: "kofi-special.pdf", buffer: specialPdf });
  assert.equal(res4.ok, true);
  if (res4.ok) {
    assert.ok(res4.text.includes("Kofi Mensah (Staff)"));
    assert.ok(res4.text.includes("Latency < 40ms"));
    assert.ok(res4.text.includes("> 12k TPS"));
  }

  // 5. Real encrypted password-protected PDF
  const encryptedPdf = buildValidPdf14([makePdfTextStream(["Confidential"])], {
    compress: true,
    encrypted: true,
  });
  const res5 = await extractResumeDocument({ fileName: "locked.pdf", buffer: encryptedPdf });
  assert.equal(res5.ok, false);
  if (!res5.ok) {
    assert.equal(res5.errorCode, "encrypted-pdf");
  }

  // 6. Real image-only scanned PDF (image Do operator, zero text)
  const scannedPdf = buildValidPdf14(["q 612 0 0 792 0 0 cm /Im0 Do Q"], { compress: false });
  const res6 = await extractResumeDocument({ fileName: "scanned-cv.pdf", buffer: scannedPdf });
  assert.equal(res6.ok, false);
  if (!res6.ok) {
    assert.equal(res6.errorCode, "no-extractable-text");
    assert.equal(res6.isLikelyScanned, true);
  }

  // 7. Malformed/corrupted PDF
  const malformedPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length 20 >>\nstream\nnot-zlib-bytes\nendstream\n", "latin1");
  const res7 = await extractResumeDocument({ fileName: "broken.pdf", buffer: malformedPdf });
  assert.equal(res7.ok, false);
  if (!res7.ok) {
    assert.ok(res7.errorCode === "malformed-file" || res7.errorCode === "no-extractable-text");
  }

  // 8. Oversized file > 10 MB limit
  const oversized = Buffer.alloc(MAX_CV_FILE_BYTES + 128, 0x41);
  const res8 = await extractResumeDocument({ fileName: "huge-cv.txt", buffer: oversized });
  assert.equal(res8.ok, false);
  if (!res8.ok) {
    assert.equal(res8.errorCode, "file-too-large");
  }

  // 9. Valid OOXML DOCX with header, footer, styled headings, bullets
  const docxClean = makeDocxPackage({
    headerXml: "<w:p><w:r><w:t>Tariq Al-Mansoor — Principal Architect</w:t></w:r></w:p>",
    documentBodyXml: [
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Summary</w:t></w:r></w:p>',
      "<w:p><w:r><w:t>Cloud reliability leader with 10 years operating payment gateways.</w:t></w:r></w:p>",
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Experience</w:t></w:r></w:p>',
      "<w:p><w:r><w:t>Principal Architect | NovaPay | 2021 - Present</w:t></w:r></w:p>",
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Maintained 99.995% availability across 40M monthly settlements.</w:t></w:r></w:p>',
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Skills</w:t></w:r></w:p>',
      "<w:p><w:r><w:t>Go, Kubernetes, PostgreSQL, Terraform, Kafka</w:t></w:r></w:p>",
    ].join(""),
    footerXml: "<w:p><w:r><w:t>Dubai, UAE | tariq@novapay.example</w:t></w:r></w:p>",
  });
  const res9 = await extractResumeDocument({ fileName: "tariq-clean.docx", buffer: docxClean });
  assert.equal(res9.ok, true);
  if (res9.ok) {
    assert.ok(res9.text.includes("Tariq Al-Mansoor"));
    assert.ok(res9.text.includes("NovaPay"));
    assert.ok(res9.text.includes("tariq@novapay.example"));
  }

  // 10. Real DOCX with `<w:tbl>` tables containing `<`, `>`, `&` characters (Stage 3 regression test)
  const docxTableSpecial = makeDocxPackage({
    documentBodyXml: [
      "<w:p><w:r><w:t>Nadia Chen</w:t></w:r></w:p>",
      "<w:p><w:r><w:t>Staff Systems Engineer</w:t></w:r></w:p>",
      "<w:p><w:r><w:t>Experience</w:t></w:r></w:p>",
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Core R&amp;D Engine</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>p99 &lt; 50ms at &gt; 10k req/s</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
      "<w:p><w:r><w:t>Skills: Rust, Go, Linux, eBPF</w:t></w:r></w:p>",
    ].join(""),
  });
  const res10 = await extractResumeDocument({ fileName: "nadia-table.docx", buffer: docxTableSpecial });
  assert.equal(res10.ok, true);
  if (res10.ok) {
    assert.ok(res10.text.includes("Core R&D Engine"));
    assert.ok(res10.text.includes("p99 < 50ms at > 10k req/s"));
  }

  // 11. Real DOCX with `word/_rels/document.xml.rels` & `header1.xml.rels` external hyperlinks
  const docxHyperlinks = makeDocxPackage({
    headerXml:
      '<w:p><w:hyperlink r:id="rHdr1"><w:r><w:t>GitHub Portfolio</w:t></w:r></w:hyperlink></w:p>',
    headerRelsXml:
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rHdr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://github.com/nadia-systems" TargetMode="External"/></Relationships>',
    documentBodyXml: [
      "<w:p><w:r><w:t>Nadia Chen</w:t></w:r></w:p>",
      '<w:p><w:r><w:t>Contact: </w:t></w:r><w:hyperlink r:id="rIdLink1"><w:r><w:t>Email Nadia</w:t></w:r></w:hyperlink></w:p>',
      '<w:tbl><w:tr><w:tc><w:p><w:hyperlink r:id="rIdLink2"><w:r><w:t>Case Study</w:t></w:r></w:hyperlink></w:p></w:tc><w:tc><w:p><w:r><w:t>Latency &lt; 35ms</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    ].join(""),
    documentRelsXml:
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLink1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:nadia@systems.dev" TargetMode="External"/><Relationship Id="rIdLink2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://systems.dev/case-study" TargetMode="External"/></Relationships>',
  });
  const res11 = await extractResumeDocument({ fileName: "nadia-links.docx", buffer: docxHyperlinks });
  assert.equal(res11.ok, true);
  if (res11.ok) {
    assert.ok(res11.text.includes("https://github.com/nadia-systems"));
    assert.ok(res11.text.includes("nadia@systems.dev"));
    assert.ok(res11.text.includes("https://systems.dev/case-study"));
    assert.ok(res11.text.includes("Latency < 35ms"));
  }

  // 12. Broken/corrupt DOCX (valid ZIP missing `word/document.xml`)
  const brokenDocx = buildValidZip([{ name: "word/styles.xml", content: "<w:styles/>" }]);
  const res12 = await extractResumeDocument({ fileName: "broken.docx", buffer: brokenDocx });
  assert.equal(res12.ok, false);
  if (!res12.ok) {
    assert.equal(res12.errorCode, "malformed-file");
  }
});

test("Crash-safe careerRecoveryStore & disk-backed staging survive simulated restarts and corrupt recovery files", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-durability-"));
  const careerFile = join(dir, "career-master.json");
  const recoveryFile = join(dir, "career-recovery.json");
  const originalsDir = join(dir, "originals");
  mkdirSync(originalsDir, { recursive: true });

  setCareerStorePathForTests(careerFile);
  setCareerRecoveryFileForTests(recoveryFile);
  setOriginalDocumentsDirForTests(originalsDir);

  try {
    // Save unsaved draft -> verify persisted to career-recovery.json
    const draftSaved = saveUnsavedCvDraftInStore({
      draftId: "master-1",
      draftName: "Master CV",
      contentMarkdown: "# Unsaved Edit\n\nReduced latency by 55%.",
      baseUpdatedAt: 1000,
      savedAt: 2000,
    });
    assert.equal(draftSaved.unsavedCvDraft?.draftId, "master-1");
    assert.ok(existsSync(recoveryFile));

    // Mismatched expectedDraftId must NOT clear another draft's recovery
    const untouched = clearUnsavedCvDraftInStore("other-draft");
    assert.equal(untouched.unsavedCvDraft?.draftId, "master-1");

    // Stage real PDF to disk -> verify `.staging/` files exist
    const pdfBytes = buildValidPdf14([makePdfTextStream(["Recovery Candidate", "Experience", "Engineer at DiskCo"])]);
    const staged = stageOriginalDocument({
      fileName: "recovery-candidate.pdf",
      format: "pdf",
      buffer: pdfBytes,
    });
    assert.ok(staged.stagingId.startsWith("stg-"));
    assert.equal(hasStagedOriginalDocument(staged.stagingId), true);

    const pendingSaved = savePendingCvImportInStore({
      fileName: "recovery-candidate.pdf",
      mode: "local",
      savedAt: Date.now(),
      stagingId: staged.stagingId,
      format: "pdf",
      sha256: staged.sha256,
      byteSize: staged.byteSize,
    });
    assert.equal(pendingSaved.pendingCvImport?.stagedFileAvailable, true);

    // Simulate process restart by clearing in-memory staging map via setOriginalDocumentsDirForTests
    setOriginalDocumentsDirForTests(originalsDir);
    assert.equal(hasStagedOriginalDocument(staged.stagingId), true);
    const hydratedAfterRestart = readCareerRecoveryState();
    assert.equal(hydratedAfterRestart.unsavedCvDraft?.contentMarkdown.includes("55%"), true);
    assert.equal(hydratedAfterRestart.pendingCvImport?.stagedFileAvailable, true);

    const stagedDisk = readStagedOriginalDocument(staged.stagingId);
    assert.ok(stagedDisk);
    assert.equal(stagedDisk.sha256, staged.sha256);

    // Reject path-traversal staging IDs
    assert.equal(hasStagedOriginalDocument("../../etc/passwd"), false);
    assert.equal(readStagedOriginalDocument("../bad"), null);

    // Commit staged file into immutable originals/ using stagingId after simulated restart
    const committed = commitOriginalDocument({ stagingId: staged.stagingId });
    assert.equal(committed.sha256, staged.sha256);
    assert.equal(hasStagedOriginalDocument(staged.stagingId), false);
    const preview = readOriginalDocumentPreviewPayload({
      storedFileId: committed.storedFileId,
      fileName: committed.fileName,
      format: "pdf",
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.binaryAvailable, true);
    assert.ok(preview.pdfBytes && Buffer.from(preview.pdfBytes).toString("latin1").startsWith("%PDF-"));

    // Pending import with missing staged binary truthfully reports stagedFileAvailable === false
    savePendingCvImportInStore({
      fileName: "lost-temp.pdf",
      mode: "local",
      savedAt: Date.now(),
      stagingId: "stg-missing-1234",
      format: "pdf",
    });
    assert.equal(readCareerRecoveryState().pendingCvImport?.stagedFileAvailable, false);
    clearPendingCvImportInStore();
    assert.equal(readCareerRecoveryState().pendingCvImport, null);

    // Corrupt career-recovery.json degrades safely without throwing
    writeFileSync(recoveryFile, "{corrupt json!!!", "utf-8");
    const recoveredEmpty = readCareerRecoveryState();
    assert.equal(recoveredEmpty.unsavedCvDraft, null);
    assert.equal(recoveredEmpty.pendingCvImport, null);

    // Write valid profile -> simulate read-only directory failure -> verify atomic error and intact profile
    const baseSeed = createDefaultMasterProfile();
    const baseProfile = {
      ...baseSeed,
      identity: { ...baseSeed.identity, fullName: "Disk Safe User" },
    };
    const savedProfile = saveCareerProfile(baseProfile);
    assert.equal(savedProfile.identity.fullName, "Disk Safe User");

    const roDir = join(dir, "ro-career");
    mkdirSync(roDir, { recursive: true });
    const roCareerFile = join(roDir, "career-master.json");
    setCareerStorePathForTests(roCareerFile);
    const intactSeed = createDefaultMasterProfile();
    saveCareerProfile({
      ...intactSeed,
      identity: { ...intactSeed.identity, fullName: "Initial Intact Name" },
    });

    chmodSync(roDir, 0o555);
    try {
      assert.throws(() => {
        const blockedSeed = createDefaultMasterProfile();
        saveCareerProfile({
          ...blockedSeed,
          identity: { ...blockedSeed.identity, fullName: "Should Fail Write" },
        });
      });
    } finally {
      chmodSync(roDir, 0o700);
    }
    assert.equal(getCareerProfile().identity.fullName, "Initial Intact Name");

    // clearAllCareerRecoveryInStore & clearOriginalDocuments leave clean slate
    saveUnsavedCvDraftInStore({
      draftId: "d1",
      draftName: "D1",
      contentMarkdown: "temp",
      baseUpdatedAt: 1,
      savedAt: Date.now(),
    });
    clearAllCareerRecoveryInStore();
    assert.equal(readCareerRecoveryState().unsavedCvDraft, null);
    discardStagedOriginalDocument(staged.stagingId);
    clearOriginalDocuments();
  } finally {
    setCareerStorePathForTests(null);
    setCareerRecoveryFileForTests(null);
    setOriginalDocumentsDirForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Duplicate sourceDocuments deduplication, cross-surface lineage, and idempotent interview resume", () => {
  const baseSeed = createDefaultMasterProfile();
  const base = {
    ...baseSeed,
    identity: { ...baseSeed.identity, fullName: "Lineage User", headline: "Staff Engineer" },
  };
  const text = "Lineage User\nStaff Engineer\nSummary\nBuilt payment systems.\nExperience\nStaff Engineer - PayCo (2022 - Present)\n- Scaled ledger.\nSkills\nGo, TypeScript, SQL\n";
  const parsed = parseResumeText(text);
  const sha = createHash("sha256").update(text).digest("hex");

  const previewA = buildCareerImportPreview(
    parsed,
    {
      fileName: "lineage.pdf",
      format: "pdf",
      importedAt: 1000,
      charCount: text.length,
      excerpt: text,
      storedFileId: "abc-lineage.pdf",
      sha256: sha,
      binaryPreserved: true,
    },
    base,
  );
  const afterFirst = applyCareerImportPreview(base, previewA);
  assert.equal(afterFirst.sourceDocuments.length, 1);

  // Re-importing same sha256/storedFileId deduplicates rather than creating duplicate sourceDocuments rows
  const previewB = buildCareerImportPreview(
    parsed,
    {
      fileName: "lineage.pdf",
      format: "pdf",
      importedAt: 2000,
      charCount: text.length,
      excerpt: text,
      storedFileId: "abc-lineage.pdf",
      sha256: sha,
      binaryPreserved: true,
    },
    afterFirst,
  );
  const afterSecond = applyCareerImportPreview(afterFirst, previewB);
  assert.equal(afterSecond.sourceDocuments.length, 1);
  assert.equal(afterSecond.sourceDocuments[0].importedAt, 2000);

  // Tailored CV lineage & interview session resume idempotence
  const masterDraft = createResumeVersion({
    name: "Master CV",
    kind: "master",
    targetRole: "Staff Engineer",
    contentMarkdown: "# Lineage User\n\nMaster body",
  });
  const tailoredDraft = createResumeVersion({
    name: "Stripe Staff CV",
    kind: "tailored",
    sourceVersionId: masterDraft.id,
    targetRole: "Staff Infrastructure Engineer",
    company: "Stripe",
    contentMarkdown: "# Lineage User\n\nStripe tailored body",
  });
  const baseWithDrafts = {
    ...afterSecond,
    cvDrafts: [masterDraft, tailoredDraft],
  };
  const cfg = createInterviewConfig({
    roleTitle: "Staff Infrastructure Engineer",
    company: "Stripe",
    selectedCvVersionId: tailoredDraft.id,
    selectedCvName: tailoredDraft.name,
  });
  const createdSession = createInterviewSessionFromConfig({
    config: cfg,
    career: baseWithDrafts,
    conversationId: "conv-1",
    externalAiConsented: true,
  });
  const interruptedSession = {
    ...createdSession,
    status: "interrupted" as const,
  };
  const populated = {
    ...baseWithDrafts,
    interviewSessions: [interruptedSession],
  };
  assert.equal(
    resolveDefaultCvSelection([
      { id: masterDraft.id, usable: true, kind: "master" },
      { id: tailoredDraft.id, usable: true, kind: "tailored" },
    ]).requiresExplicitChoice,
    true,
  );

  const resumed1 = resumeInterviewSessionInCareer(populated, interruptedSession.id);
  assert.ok(resumed1);
  assert.equal(resumed1.session.status, "active");
  const resumed2 = resumeInterviewSessionInCareer(resumed1.career, interruptedSession.id);
  assert.ok(resumed2);
  assert.equal(resumed2.session.status, "active");
  assert.equal(resumed2.career.interviewSessions.length, 1);

  const lineage = resolveSessionCvLineageStatus(resumed2.career, {
    cvSourceKind: "cv-draft",
    cvVersionId: tailoredDraft.id,
    cvName: tailoredDraft.name,
    cvUpdatedAt: tailoredDraft.updatedAt,
  });
  assert.equal(lineage.status, "intact");

  const recoveryItems = buildStartupRecoveryItems(populated, null);
  assert.equal(recoveryItems.some((i) => i.kind === "interrupted-practice"), true);
});
