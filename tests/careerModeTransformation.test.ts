import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { extractResumeDocument } from "../src/main/documents/extractDocument";
import { MAX_CV_FILE_BYTES } from "../src/shared/cvImport";
import {
  createCareerId,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  type MasterProfile,
} from "../src/shared/career";
import { selectCareerContextBlocks, summarizeCareerMemoryReadiness } from "../src/shared/careerContext";
import { buildCompactVerifiedProfileSummary } from "../src/shared/careerWorkflows";
import {
  buildInterviewBackgroundSnapshot,
  createInterviewConfig,
  createInterviewSessionFromConfig,
} from "../src/shared/interview";
import {
  buildInterviewOpeningPayload,
  buildInterviewTurnPayload,
} from "../src/shared/interviewPrompt";
import { createEmptyProfile } from "../src/shared/profile";
import { createLiveInterviewSnapshot } from "../src/shared/liveInterviewContext";
import { buildConversationWithSegments } from "../src/main/llm/prompt";
import { executeLiveAnswerStream } from "../src/main/llm/liveStreamCore";
import { CategorizedStreamError } from "../src/shared/feedback";
import type { Settings } from "../src/shared/types";

function escapePdfLiteral(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildCustomGeometryPdf(
  pages: Array<{ lines: string[]; mediaBox: string; cropBox?: string; trimBox?: string }>,
  opts?: { compress?: boolean; encrypted?: boolean; customProducer?: string },
): Buffer {
  const objects: Array<{ id: number; body: Buffer }> = [];
  const pagesObjId = 2;
  const fontObjId = 3;
  const pageObjIds: number[] = [];
  let nextId = 4;

  for (const page of pages) {
    const contentId = nextId++;
    const pageId = nextId++;
    pageObjIds.push(pageId);
    const streamBody = [
      "BT",
      "/F1 11 Tf",
      "36 740 Td",
      ...page.lines.flatMap((line) => [`(${escapePdfLiteral(line)}) Tj`, "0 -15 Td"]),
      "ET",
    ].join("\n");
    const raw = Buffer.from(streamBody, "latin1");
    const data = opts?.compress ? deflateSync(raw) : raw;
    const filter = opts?.compress ? "/Filter /FlateDecode " : "";
    objects.push({
      id: contentId,
      body: Buffer.concat([
        Buffer.from(`<< ${filter}/Length ${data.length} >>\nstream\n`, "latin1"),
        data,
        Buffer.from("\nendstream", "latin1"),
      ]),
    });
    const extraBoxes = [
      page.cropBox ? `/CropBox ${page.cropBox}` : "",
      page.trimBox ? `/TrimBox ${page.trimBox}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    objects.push({
      id: pageId,
      body: Buffer.from(
        `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox ${page.mediaBox} ${extraBoxes} /Resources << /Font << /F1 ${fontObjId} 0 R >> >> /Contents ${contentId} 0 R >>`,
        "latin1",
      ),
    });
  }

  const infoId = nextId++;
  const header = Buffer.from("%PDF-1.4\n", "latin1");
  const baseObjects: Array<{ id: number; body: Buffer }> = [
    { id: 1, body: Buffer.from(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`, "latin1") },
    {
      id: pagesObjId,
      body: Buffer.from(
        `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>`,
        "latin1",
      ),
    },
    {
      id: fontObjId,
      body: Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "latin1"),
    },
    ...objects,
    {
      id: infoId,
      body: Buffer.from(
        `<< /Producer (${escapePdfLiteral(opts?.customProducer ?? "Keet Unusual Margin Generator")}) >>`,
        "latin1",
      ),
    },
  ];
  baseObjects.sort((a, b) => a.id - b.id);

  const chunks: Buffer[] = [header];
  const offsets: number[] = [0];
  let cursor = header.length;
  for (const obj of baseObjects) {
    const prefix = Buffer.from(`${obj.id} 0 obj\n`, "latin1");
    const suffix = Buffer.from("\nendobj\n", "latin1");
    offsets[obj.id] = cursor;
    chunks.push(prefix, obj.body, suffix);
    cursor += prefix.length + obj.body.length + suffix.length;
  }

  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${baseObjects.length + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= baseObjects.length; id += 1) {
    xrefLines.push(`${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`);
  }
  const encryptPart = opts?.encrypted ? ` /Encrypt << /Filter /Standard /V 2 /R 3 >>` : "";
  const trailer = `trailer\n<< /Size ${baseObjects.length + 1} /Root 1 0 R /Info ${infoId} 0 R${encryptPart} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("") + trailer, "latin1"));
  return Buffer.concat(chunks);
}

function makeRichProfile(): MasterProfile {
  const base = createDefaultMasterProfile(1_700_000_000_000);
  const confirmed = (source: string) =>
    createMasterProvenance({
      source: "manual",
      sourceLabel: source,
      verification: "user-confirmed",
      includeInAiContext: true,
    });
  const excluded = (source: string) =>
    createMasterProvenance({
      source: "manual",
      sourceLabel: source,
      verification: "user-confirmed",
      includeInAiContext: false,
    });
  const suggested = (source: string) =>
    createMasterProvenance({
      source: "ai-suggested",
      sourceLabel: source,
      verification: "ai-suggested",
      includeInAiContext: false,
    });

  return {
    ...base,
    identity: {
      fullName: "Amara Okafor",
      headline: "Staff Payments & Distributed Systems Engineer",
      location: "Lagos",
      targetRoles: ["Staff Backend Engineer"],
      targetCountry: "UK",
    },
    summaries: [
      {
        id: createCareerId("sum"),
        label: "Ledger Reliability Highlight",
        text: "Operated dual-write PostgreSQL reconciliation workers at 99.995% settlement accuracy.",
        targetRoles: ["Staff Backend Engineer"],
        provenance: confirmed("Manual entry"),
      },
      {
        id: createCareerId("sum"),
        label: "Excluded Summary",
        text: "SECRET_EXCLUDED_SUMMARY_SHOULD_NOT_LEAK",
        targetRoles: ["Staff Backend Engineer"],
        provenance: excluded("Hidden summary"),
      },
    ],
    experience: [
      {
        id: createCareerId("exp"),
        company: "PayBridge",
        role: "Staff Backend Engineer",
        location: "Remote",
        startDate: "2022-01",
        endDate: "Present",
        current: true,
        bullets: [
          {
            id: createCareerId("b"),
            text: "Re-architected idempotency key store and cut settlement p99 latency by 44%.",
            provenance: confirmed("CV edit"),
          },
          {
            id: createCareerId("b"),
            text: "EXCLUDED_BULLET_SECRET_999",
            provenance: excluded("Hidden bullet"),
          },
        ],
        provenance: confirmed("CV edit"),
      },
    ],
    skills: [
      {
        id: createCareerId("sk"),
        name: "PostgreSQL Idempotency",
        category: "Databases",
        level: "expert",
        provenance: confirmed("Confirmed skill"),
      },
      {
        id: createCareerId("sk"),
        name: "EXCLUDED_SKILL_SECRET",
        category: "Hidden",
        level: "expert",
        provenance: excluded("Hidden"),
      },
    ],
    verifiedMetrics: [
      {
        id: createCareerId("met"),
        label: "Settlement p99 Latency Reduction",
        value: "44",
        unit: "%",
        timeframe: "2024",
        context: "PostgreSQL partitioning and queue batching during peak payout windows.",
        isEstimate: false,
        provenance: confirmed("Postmortem review"),
      },
      {
        id: createCareerId("met"),
        label: "EXCLUDED_METRIC_TOKEN",
        value: "99",
        unit: "%",
        timeframe: "2024",
        context: "Should never enter prompt",
        isEstimate: false,
        provenance: excluded("Hidden"),
      },
    ],
    education: [
      {
        id: createCareerId("edu"),
        institution: "UNVERIFIED_UNI_AI_SUGGESTED",
        degree: "MSc",
        field: "Distributed Systems",
        startDate: "2018",
        endDate: "2020",
        notes: "",
        provenance: suggested("AI import"),
      },
    ],
    certifications: [
      {
        id: createCareerId("cert"),
        name: "UNVERIFIED_CERT_AI_SUGGESTED",
        issuer: "Cloud",
        date: "2024",
        provenance: suggested("AI import"),
      },
    ],
    projects: [
      {
        id: createCareerId("proj"),
        name: "UNVERIFIED_PROJECT_AI_SUGGESTED",
        description: "Draft",
        url: "",
        highlights: [],
        provenance: suggested("AI import"),
      },
    ],
    languages: [
      {
        id: createCareerId("lang"),
        name: "UNVERIFIED_LANG_AI_SUGGESTED",
        proficiency: "Native",
        provenance: suggested("AI import"),
      },
    ],
    pendingSuggestions: [
      {
        id: createCareerId("ps"),
        category: "metric",
        title: "Pending AI Suggestion",
        content: "UNAPPROVED_PENDING_FACT_MUST_NOT_LEAK",
        sourceLabel: "Live extract",
        createdAt: 1_700_000_000_000,
      },
    ],
  };
}

function makeTestSettings(provider: Settings["llm"]["provider"] = "openai"): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "en" },
    llm: { provider, model: provider === "ollama" ? "llama3.1" : "gpt-4o" },
    apiKeys: {
      anthropic: "",
      openai: provider === "openai" ? "sk-test-token" : "",
      gemini: "",
      groq: "",
      fireworks: "",
      "openai-compatible": "",
    },
    endpoints: { ollamaBaseUrl: "http://127.0.0.1:11434/v1", openaiCompatibleBaseUrl: "" },
    context: { role: "", resume: "", jobDescription: "", extraContext: "", persona: "interview", customSystemPrompt: "" },
    profile: createEmptyProfile(),
    behavior: { autoAnswer: true, autoAnswerQuestionsOnly: true, answerStyle: "concise" },
    overlay: {
      opacity: 0.92,
      fontSize: 13,
      clickThrough: false,
      contentProtection: true,
      protectMainWindow: false,
      autoHideMainOnListen: false,
      neverStealFocus: true,
      hideFromDock: false,
    },
    capture: { micEnabled: true, systemEnabled: true },
    keybinds: { toggleOverlay: "", toggleListen: "", answerNow: "" },
  };
}

test("PDF extraction handles unusual MediaBox dimensions, offsets, metadata, multipage, and safely rejects corrupted/encrypted/oversize files", async () => {
  // 1. Unusual tiny square 200x200pt + negative origin + wide 1200x600pt page 2 + CropBox/TrimBox
  const unusualBuf = buildCustomGeometryPdf(
    [
      {
        lines: [
          "Amara Okafor",
          "Staff Backend Engineer",
          "Summary: Built idempotent payment settlement rails at 99.99% uptime.",
        ],
        mediaBox: "[0 0 200 200]",
        cropBox: "[0 0 200 200]",
      },
      {
        lines: [
          "Experience",
          "PayBridge — Staff Engineer (2022 - Present)",
          "- Cut settlement p99 latency by 44% across PostgreSQL shards.",
        ],
        mediaBox: "[-36 -36 1200 600]",
        trimBox: "[0 0 1164 564]",
      },
    ],
    { compress: true, customProducer: "Custom Zero-Margin Resume Engine (v9.1)" },
  );

  const extracted = await extractResumeDocument({
    fileName: "unusual-dimensions.pdf",
    buffer: unusualBuf,
  });
  assert.equal(extracted.ok, true);
  if (extracted.ok) {
    assert.equal(extracted.format, "pdf");
    assert.equal(extracted.pageCount, 2);
    assert.match(extracted.text, /Amara Okafor/);
    assert.match(extracted.text, /settlement p99 latency by 44%/);
  }

  // 2. Zero-margin A4 MediaBox
  const zeroMarginA4Buf = buildCustomGeometryPdf([
    {
      lines: ["Amara Okafor", "Experience: Zero-margin A4 layout resume verification"],
      mediaBox: "[0 0 595 842]",
    },
  ]);
  const a4Result = await extractResumeDocument({
    fileName: "zero-margin-a4.pdf",
    buffer: zeroMarginA4Buf,
  });
  assert.equal(a4Result.ok, true);
  if (a4Result.ok) {
    assert.match(a4Result.text, /Zero-margin A4 layout resume verification/);
  }

  // 3. Encrypted PDF rejected cleanly without crashing
  const encryptedBuf = buildCustomGeometryPdf(
    [{ lines: ["Secret Resume"], mediaBox: "[0 0 612 792]" }],
    { encrypted: true },
  );
  const encryptedRes = await extractResumeDocument({
    fileName: "encrypted.pdf",
    buffer: encryptedBuf,
  });
  assert.equal(encryptedRes.ok, false);
  if (!encryptedRes.ok) {
    assert.match(encryptedRes.message, /password-protected/i);
  }

  // 4. Scanned / empty PDF gives actionable error
  const blankBuf = buildCustomGeometryPdf([{ lines: [], mediaBox: "[0 0 612 792]" }]);
  const blankRes = await extractResumeDocument({
    fileName: "scanned.pdf",
    buffer: blankBuf,
  });
  assert.equal(blankRes.ok, false);
  if (!blankRes.ok) {
    assert.match(blankRes.message, /selectable text|image-only|scanned/i);
  }

  // 5. Corrupt PDF binary fails gracefully without stack trace noise
  const corruptRes = await extractResumeDocument({
    fileName: "corrupt.pdf",
    buffer: Buffer.from("%PDF-1.4\ncorrupted-binary-stream\x00\x01\xff"),
  });
  assert.equal(corruptRes.ok, false);
  if (!corruptRes.ok) {
    assert.match(corruptRes.message, /Could not|readable|corrupt|unable|extract/i);
  }

  // 6. Oversize >10MB file rejected upfront
  const oversizeRes = await extractResumeDocument({
    fileName: "too-big.pdf",
    buffer: Buffer.alloc(MAX_CV_FILE_BYTES + 1, 0x20),
  });
  assert.equal(oversizeRes.ok, false);
  if (!oversizeRes.ok) {
    assert.equal(oversizeRes.errorCode, "file-too-large");
    assert.match(oversizeRes.message, /exceeds/i);
  }
});

test("Career Memory readiness, JD-matched prompt injection, duplicate CV suppression, and ai-suggested/excluded filtering hold end-to-end", async () => {
  const profile = makeRichProfile();
  const cvMarkdown = "# Amara Okafor\nStaff Backend Engineer\n- Led PayBridge settlement rails";

  const readiness = summarizeCareerMemoryReadiness(
    profile,
    "interview",
    "Staff Backend Engineer PayBridge PostgreSQL Idempotency Settlement",
  );
  assert.equal(readiness.globalEnabled, true);
  assert.equal(readiness.modeEnabled, true);
  assert.ok(readiness.totalVerifiedCount >= 4);
  assert.ok(readiness.matchedForQueryCount >= 1);
  assert.equal(readiness.pendingReviewCount, 5); // 1 pendingSuggestion + 4 ai-suggested (edu, cert, proj, lang)
  assert.equal(readiness.externalAiAllowed, true);

  // 1. Interview Practice snapshot uses role/JD for Career Memory ranking and omits duplicate CV excerpt
  const profileWithCv: MasterProfile = {
    ...profile,
    cvDrafts: [
      createResumeVersion({
        name: "Master CV",
        kind: "master",
        targetRole: "Staff Backend Engineer",
        contentMarkdown: cvMarkdown,
        note: "Initial CV",
      }),
    ],
  };
  const cfg = createInterviewConfig({
    company: "PayBridge",
    roleTitle: "Staff Backend Engineer",
    durationMinutes: 25,
    jobDescription: "Own PostgreSQL idempotency and high-throughput settlement p99 latency.",
    focusAreas: ["PostgreSQL Idempotency", "Settlement Reliability"],
    selectedCvVersionId: "master",
    selectedCvName: "Master CV",
  });
  const bg = buildInterviewBackgroundSnapshot(profileWithCv, cfg.selectedCvVersionId, undefined, {
    roleTitle: cfg.roleTitle,
    company: cfg.company,
    focusAreas: cfg.focusAreas,
    jobDescription: cfg.jobDescription,
  });
  assert.match(bg.selectedCvSnapshot, /Led PayBridge settlement rails/);
  assert.match(bg.careerContextSnapshot, /PostgreSQL Idempotency|Settlement p99 Latency Reduction/);
  assert.doesNotMatch(bg.careerContextSnapshot, /Active CV version \(/);
  assert.doesNotMatch(bg.careerContextSnapshot, /SECRET_EXCLUDED_SUMMARY|EXCLUDED_METRIC_TOKEN|UNAPPROVED_PENDING_FACT/);

  const session = createInterviewSessionFromConfig({
    config: cfg,
    career: profileWithCv,
    resolvedCvMarkdown: cvMarkdown,
  });
  const openingPayload = buildInterviewOpeningPayload(session);
  const openingText = [
    openingPayload.systemEssential,
    ...openingPayload.systemContextBlocks.map((b) => b.content),
  ].join("\n");
  assert.match(openingText, /Settlement p99 Latency Reduction|PostgreSQL Idempotency/);
  assert.doesNotMatch(openingText, /EXCLUDED_BULLET_SECRET_999|EXCLUDED_SKILL_SECRET|UNVERIFIED_/);

  const q1 = {
    id: "iq_1",
    index: 1,
    kind: "main" as const,
    focusArea: "PostgreSQL Idempotency",
    targetSkill: "Idempotent writes",
    questionType: "technical" as const,
    promptText: "How did you guarantee idempotency at PayBridge?",
    askedAt: Date.now(),
    status: "asked" as const,
  };
  const turnPayload = buildInterviewTurnPayload({
    session: { ...session, questions: [q1], currentQuestionId: q1.id },
    currentQuestion: q1,
    candidateAnswer: "We used composite idempotency keys partitioned by tenant and settled in PostgreSQL.",
  });
  const turnText = turnPayload.systemContextBlocks.map((b) => b.content).join("\n");
  assert.doesNotMatch(turnText, /SECRET_EXCLUDED_SUMMARY|UNAPPROVED_PENDING_FACT|UNVERIFIED_/);

  // 2. Career workflow summary excludes BOTH includeInAiContext:false and ai-suggested across all sections
  const compactSummary = buildCompactVerifiedProfileSummary(profile);
  assert.match(compactSummary, /Operated dual-write PostgreSQL reconciliation workers/);
  assert.match(compactSummary, /Settlement p99 Latency Reduction/);
  assert.doesNotMatch(
    compactSummary,
    /SECRET_EXCLUDED_SUMMARY|EXCLUDED_BULLET_SECRET_999|EXCLUDED_SKILL_SECRET|EXCLUDED_METRIC_TOKEN|UNVERIFIED_/,
  );

  // 3. selectCareerContextBlocks matches JD and obeys excludeActiveCvExcerpt
  const ctxBlocks = selectCareerContextBlocks({
    careerProfile: profile,
    mode: "interview",
    focusText: "PostgreSQL Settlement",
    excludeActiveCvExcerpt: true,
  });
  const ctxJoined = ctxBlocks.map((b) => b.content).join("\n");
  assert.doesNotMatch(ctxJoined, /Active CV version \(/);
  assert.match(ctxJoined, /PostgreSQL Idempotency/);

  // 4. Live Interview prompt assembly & external AI consent gate
  const snapshot = createLiveInterviewSnapshot(
    {
      cvSourceKind: "cv-draft",
      cvVersionId: profileWithCv.cvDrafts[0].id,
      roleTitle: "Staff Backend Engineer",
      company: "PayBridge",
      interviewerName: "",
      jobDescription: "Own PostgreSQL idempotency and settlement reliability.",
      assessmentAreas: ["PostgreSQL Idempotency"],
      instructions: "",
      prepPackId: "",
    },
    profileWithCv,
  );
  const liveReq = {
    requestId: "req-live-transform",
    sessionGeneration: 1,
    history: [],
    focus: "Tell me about your PostgreSQL work and metric improvement.",
    focusRole: "other" as const,
    focusSource: "live" as const,
    sessionContext: {
      focus: "Staff Backend Engineer @ PayBridge",
      instructions: "",
      sourceCvVersionId: snapshot.cvVersionId,
      sourceCvName: snapshot.cvVersionName,
      liveInterviewContext: snapshot,
    },
  };
  const built = buildConversationWithSegments(makeTestSettings("openai"), liveReq, {
    careerProfile: profileWithCv,
    careerAccess: { allowed: true },
  });
  assert.match(built.conversation.system, /Master CV|Led PayBridge settlement rails/);
  assert.match(built.conversation.system, /PostgreSQL Idempotency|Settlement p99 Latency Reduction/);
  assert.doesNotMatch(built.conversation.system, /SECRET_EXCLUDED_SUMMARY|EXCLUDED_METRIC_TOKEN|UNVERIFIED_/);

  await assert.rejects(
    async () => {
      await executeLiveAnswerStream({
        settings: makeTestSettings("openai"),
        req: liveReq,
        careerProfile: {
          ...profileWithCv,
          contextSettings: {
            ...profileWithCv.contextSettings,
            allowExternalAiProcessing: false,
          },
        },
        maxOutputTokensCap: 1024,
        callerSignal: new AbortController().signal,
        hasStreamedOutput: () => false,
        runAttempt: async () => {
          throw new Error("Should not call external provider when opted out");
        },
      });
    },
    (err: unknown) => err instanceof CategorizedStreamError && err.category === "consent-required",
  );
});
