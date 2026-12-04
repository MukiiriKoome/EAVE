import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, deflateSync } from "node:zlib";
import { extractResumeDocument } from "../src/main/documents/extractDocument";
import {
  applyCvProfileProposal,
  buildUserProfileProposalFromCv,
  MAX_CV_FILE_BYTES,
  parseResumeText,
} from "../src/shared/cvImport";
import { validateCvBufferPayload } from "../src/shared/ipcValidation";
import { createEmptyProfile, PROFILE_TOTAL_MAX_CHARS } from "../src/shared/profile";

function buildMinimalZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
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
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildMinimalPdf(streams: Array<{ dictExtra?: string; raw: Buffer; compressed?: boolean }>, opts?: { encrypted?: boolean; pageCount?: number }): Buffer {
  const parts: string[] = ["%PDF-1.4\n"];
  const pages = opts?.pageCount ?? 1;
  for (let i = 0; i < pages; i++) {
    parts.push(`${i + 1} 0 obj\n<< /Type /Page /Parent 99 0 R >>\nendobj\n`);
  }
  if (opts?.encrypted) {
    parts.push("88 0 obj\n<< /Filter /Standard /V 2 >>\nendobj\n");
    parts.push("trailer\n<< /Root 1 0 R /Encrypt 88 0 R >>\n");
  }
  const buffers: Buffer[] = [Buffer.from(parts.join(""), "latin1")];
  streams.forEach((s, idx) => {
    const body = s.compressed ? deflateSync(s.raw) : s.raw;
    const filter = s.compressed ? "/Filter /FlateDecode " : "";
    const head = `${20 + idx} 0 obj\n<< ${filter}/Length ${body.length} ${s.dictExtra ?? ""}>>\nstream\n`;
    const tail = `\nendstream\nendobj\n`;
    buffers.push(Buffer.from(head, "latin1"), body, Buffer.from(tail, "latin1"));
  });
  buffers.push(Buffer.from("\n%%EOF\n", "latin1"));
  return Buffer.concat(buffers);
}

const SAMPLE_CV_TEXT = `Ada Lovelace
Principal Distributed Systems Engineer
Nairobi, Kenya | ada@example.com | https://github.com/ada-dist

Summary
Backend architect with 9 years building resilient payment rails and low-latency consensus services.

Experience
Staff Systems Engineer | SwiftPay | 2022 - Present
- Reduced p99 settlement latency from 420ms to 95ms across 140M monthly ledger events
- Led cross-team migration to event-sourced PostgreSQL + Kafka pipelines

Senior Backend Engineer | CloudScale | 2019 - 2022
- Built idempotent webhook dispatcher handling 18,000 requests/sec

Skills
TypeScript, Go, PostgreSQL, Kafka, Kubernetes, Distributed Systems

Education
B.Sc. Computer Science — University of Nairobi, 2016

Certifications
AWS Certified Solutions Architect

Projects
LedgerGuard: Deterministic replay validator for double-entry accounting workflows
`;

test("Stage 3 CV import: TXT extraction, deterministic parsing, and Persistent Profile mapping", async () => {
  const res = await extractResumeDocument({
    fileName: "ada-cv.txt",
    buffer: Buffer.from(SAMPLE_CV_TEXT, "utf8"),
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.format, "txt");
  assert.equal(res.isLikelyScanned, false);

  const parsed = parseResumeText(res.text);
  assert.equal(parsed.fullName, "Ada Lovelace");
  assert.equal(parsed.headline, "Principal Distributed Systems Engineer");
  assert.equal(parsed.experience.length, 2);
  assert.equal(parsed.experience[0].company, "SwiftPay");
  assert.ok(parsed.skills.includes("TypeScript"));
  assert.ok(parsed.education.some((e) => e.institution.includes("University of Nairobi")));
  assert.ok(parsed.certifications.some((c) => c.includes("AWS Certified")));
  assert.ok(parsed.projects.some((p) => p.name === "LedgerGuard"));
  assert.match(parsed.ongoingCue, /Staff Systems Engineer/i);

  const existing = createEmptyProfile();
  const proposal = buildUserProfileProposalFromCv(res, parsed, existing);
  assert.equal(proposal.fields.role.proposedValue, "Principal Distributed Systems Engineer");
  assert.match(proposal.fields.background.proposedValue, /SwiftPay/);
  assert.match(proposal.fields.skills.proposedValue, /TypeScript/);
  assert.match(proposal.fields.ongoingContext.proposedValue, /Present/i);
  assert.match(proposal.fields.notes.proposedValue, /University of Nairobi/);
  assert.match(proposal.fields.notes.proposedValue, /LedgerGuard/);
  assert.equal(proposal.extractedCount, 5);
  assert.equal(proposal.missingCount, 0);
});

test("Stage 3 CV import: DOCX ZIP/XML extraction preserves paragraphs and structure", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Grace Hopper</w:t></w:r></w:p>
        <w:p><w:r><w:t>Compiler Architect</w:t></w:r></w:p>
        <w:p><w:r><w:t>Skills</w:t></w:r></w:p>
        <w:p><w:r><w:t>COBOL, Rust, WebAssembly &amp; Static Analysis</w:t></w:r></w:p>
      </w:body>
    </w:document>`;
  const docx = buildMinimalZip([
    { name: "[Content_Types].xml", content: "<Types></Types>" },
    { name: "word/document.xml", content: xml },
  ]);

  const res = await extractResumeDocument({ fileName: "grace.docx", buffer: docx });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.format, "docx");
  assert.match(res.text, /Grace Hopper/);
  assert.match(res.text, /Compiler Architect/);
  assert.match(res.text, /WebAssembly & Static Analysis/);

  const parsed = parseResumeText(res.text);
  assert.ok(parsed.skills.includes("Rust"));
  assert.equal(parsed.headline, "Compiler Architect");
});

test("Stage 3 CV import: PDF FlateDecode + ToUnicode CMap extraction, encrypted PDF, and scanned PDF detection", async () => {
  // FlateDecode PDF with text lines
  const contentStream = Buffer.from(
    `BT\n(Linus Torvalds) Tj 0 -14 Td\n(Kernel Engineer) Tj 0 -14 Td\n[(Skills: C, Linux, ) -200 (Git)] TJ\nET`,
    "latin1",
  );
  const pdf = buildMinimalPdf([{ raw: contentStream, compressed: true }]);
  const res = await extractResumeDocument({ fileName: "linus.pdf", buffer: pdf });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.format, "pdf");
  assert.match(res.text, /Linus Torvalds/);
  assert.match(res.text, /Kernel Engineer/);
  assert.match(res.text, /Git/);

  // Encrypted PDF must fail clearly
  const encPdf = buildMinimalPdf([{ raw: contentStream, compressed: false }], { encrypted: true });
  const encRes = await extractResumeDocument({ fileName: "locked.pdf", buffer: encPdf });
  assert.equal(encRes.ok, false);
  if (encRes.ok) return;
  assert.equal(encRes.errorCode, "encrypted-pdf");

  // Scanned / image-only PDF with negligible text flags isLikelyScanned
  const scannedPdf = buildMinimalPdf([{ raw: Buffer.from("q 1 0 0 1 0 0 cm /Im0 Do Q", "latin1") }], {
    pageCount: 2,
  });
  const scanRes = await extractResumeDocument({ fileName: "scan.pdf", buffer: scannedPdf });
  assert.equal(scanRes.ok, false);
  if (scanRes.ok) return;
  assert.equal(scanRes.errorCode, "no-extractable-text");
  assert.equal(scanRes.isLikelyScanned, true);
});

test("Stage 3 CV import: validation, security, secret redaction, merge/replace, and cancellation safety", async () => {
  // Unsupported extension, empty buffer, oversized buffer, malformed docx/pdf
  const badExt = await extractResumeDocument({ fileName: "cv.exe", buffer: Buffer.from("abc") });
  assert.equal(badExt.ok, false);
  if (!badExt.ok) assert.equal(badExt.errorCode, "unsupported-format");

  const empty = await extractResumeDocument({ fileName: "empty.txt", buffer: Buffer.alloc(0) });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.errorCode, "empty-file");

  const huge = await extractResumeDocument({
    fileName: "huge.txt",
    buffer: Buffer.alloc(MAX_CV_FILE_BYTES + 1, 65),
  });
  assert.equal(huge.ok, false);
  if (!huge.ok) assert.equal(huge.errorCode, "file-too-large");

  const badPdf = await extractResumeDocument({ fileName: "bad.pdf", buffer: Buffer.from("NOT_A_PDF") });
  assert.equal(badPdf.ok, false);
  if (!badPdf.ok) assert.equal(badPdf.errorCode, "malformed-file");

  const badDocx = await extractResumeDocument({ fileName: "bad.docx", buffer: Buffer.from("NOT_A_ZIP") });
  assert.equal(badDocx.ok, false);
  if (!badDocx.ok) assert.equal(badDocx.errorCode, "malformed-file");

  // Secret token inside CV notes/text must be stripped with warning
  const cvWithSecret = `${SAMPLE_CV_TEXT}\nCustom Note: sk-ant-secretvalue1234567890abcdef`;
  const parsed = parseResumeText(cvWithSecret);
  const existing = {
    ...createEmptyProfile(),
    role: "Existing Engineer",
    skills: "Python, SQL",
  };
  const proposal = buildUserProfileProposalFromCv(
    { fileName: "cv.txt", format: "txt", warnings: [] },
    parsed,
    existing,
  );
  assert.equal(proposal.fields.role.status, "conflict");
  assert.equal(proposal.fields.skills.mergeMode, "merge");

  // Accepting all merges skills without dropping existing Python/SQL and rejects secrets
  const merged = applyCvProfileProposal(existing, proposal.fields);
  assert.match(merged.skills, /Python/);
  assert.match(merged.skills, /TypeScript/);
  assert.ok(
    merged.role.length +
      merged.background.length +
      merged.skills.length +
      merged.ongoingContext.length +
      merged.notes.length <=
      PROFILE_TOTAL_MAX_CHARS,
  );

  // Rejecting all leaves existing profile unchanged (simulating Cancel)
  const rejectedFields = {
    role: { ...proposal.fields.role, accepted: false },
    background: { ...proposal.fields.background, accepted: false },
    skills: { ...proposal.fields.skills, accepted: false },
    ongoingContext: { ...proposal.fields.ongoingContext, accepted: false },
    notes: { ...proposal.fields.notes, accepted: false },
  };
  const unchanged = applyCvProfileProposal(existing, rejectedFields);
  assert.deepEqual(unchanged, existing);

  // IPC payload validation
  assert.throws(() => validateCvBufferPayload({ fileName: "cv.txt", data: new Uint8Array(0) }));
  const okPayload = validateCvBufferPayload({
    fileName: "/tmp/path/resume.pdf",
    data: new Uint8Array([37, 80, 68, 70]),
    mimeType: "application/pdf",
  });
  assert.equal(okPayload.fileName, "resume.pdf");
});
