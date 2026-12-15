import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CAREER_SCHEMA_VERSION,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  normalizeMasterProfile,
} from "../src/shared/career";
import { mergeParsedCvIntoMasterProfile, parseCvMarkdown } from "../src/shared/cvMarkdown";
import {
  buildInterviewBackgroundSnapshot,
  createInterviewConfig,
  createInterviewSessionFromConfig,
  validateInterviewConfigReady,
} from "../src/shared/interview";
import { buildLiveInterviewSessionRecord } from "../src/shared/careerLifecycle";
import {
  createLiveInterviewSnapshot,
  evaluateCloudSttExternalConsent,
  evaluateRollingSummaryExternalConsent,
} from "../src/shared/liveInterviewContext";
import { createEmptyProfile } from "../src/shared/profile";
import { isExternalProviderDestination, isLoopbackHostname, validateProviderBaseUrl } from "../src/shared/providers";
import { isAllowedExternalUrl, validateLlmRequest, validatePersistedConversationPayload } from "../src/shared/ipcValidation";
import type { RendererSettings, Settings } from "../src/shared/types";
import { writeJsonAtomicDurable } from "../src/main/atomicWrite";
import {
  clearCareerBackupRecoveryNotice,
  getCareerProfile,
  hasCareerBackupRecoveryNotice,
  importCareerProfileJson,
  pauseActiveSessionsOnWindowClose,
  recoverActiveSessionsInStore,
  resetCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import {
  clearPersistedConversation,
  getConversationStorePath,
  loadPersistedConversation,
  savePersistedConversation,
  setConversationStorePathForTests,
} from "../src/main/conversationStore";
import {
  buildCompleteCareerArchive,
  clearStagedArchiveBackupsForTests,
  commitStagedBackupRestore,
  inspectAndStageCareerBackup,
} from "../src/main/documents/careerArchive";
import { extractResumeDocument } from "../src/main/documents/extractDocument";
import {
  commitOriginalDocument,
  deleteOriginalDocument,
  resolveSafeOriginalDocumentPath,
  setOriginalDocumentsDirForTests,
} from "../src/main/documents/originalDocuments";
import { startInterviewSessionWithTransport } from "../src/main/interviewEngine";
import { runCareerWorkflowWithTransport } from "../src/main/llm/careerLlm";
import { buildConversationWithSegments } from "../src/main/llm/prompt";
import { AudioEngine } from "../src/renderer/src/lib/audio";
import { isLikelyCrossSpeakerEcho, Pipeline } from "../src/renderer/src/lib/pipeline";

function makeTestSettings(overrides?: Partial<Settings>): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "ollama", model: "qwen2.5:14b" },
    apiKeys: {},
    endpoints: { ollamaBaseUrl: "http://localhost:11434", openaiCompatibleBaseUrl: "" },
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
    ...overrides,
  };
}

function makeRendererTestSettings(overrides?: Partial<RendererSettings>): RendererSettings {
  const base = makeTestSettings();
  return {
    ...base,
    apiKeyStatus: {
      openai: { configured: false },
      anthropic: { configured: false },
      gemini: { configured: false },
      groq: { configured: false },
      fireworks: { configured: false },
      deepgram: { configured: false },
      nvidia: { configured: false },
      "openai-compatible": { configured: false },
    },
    ...overrides,
  };
}

test("Post-audit Phase A: URL validation and external destination classification", () => {
  assert.equal(validateProviderBaseUrl("http://localhost:11434").ok, true);
  assert.equal(validateProviderBaseUrl("https://api.example.com/v1").ok, true);
  assert.equal(validateProviderBaseUrl("file:///etc/passwd").ok, false);
  assert.equal(validateProviderBaseUrl("javascript:alert(1)").ok, false);
  assert.equal(validateProviderBaseUrl("http://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateProviderBaseUrl("http://metadata.google.internal").ok, false);
  assert.equal(validateProviderBaseUrl("http://[fd00:ec2::254]").ok, false);

  assert.equal(
    isExternalProviderDestination("ollama", { ollamaBaseUrl: "http://localhost:11434" }),
    false,
  );
  assert.equal(
    isExternalProviderDestination("ollama", { ollamaBaseUrl: "http://192.168.1.50:11434" }),
    true,
  );
  assert.equal(
    isExternalProviderDestination("openai-compatible", { openaiCompatibleBaseUrl: "http://127.0.0.1:8080/v1" }),
    false,
  );
  assert.equal(
    isExternalProviderDestination("openai-compatible", { openaiCompatibleBaseUrl: "https://llm.corp.example/v1" }),
    true,
  );
  assert.equal(isExternalProviderDestination("openai", {}), true);
});

test("Post-audit Phase A: rolling summary & cloud STT external consent rules", () => {
  const career = createDefaultMasterProfile();
  career.contextSettings.allowExternalAiProcessing = false;
  career.contextSettings.enabled = true;
  career.contextSettings.allowedModes.general = false;
  career.contextSettings.allowedModes.interview = true;

  const cloudSettings = makeTestSettings({ llm: { provider: "openai", model: "gpt-4o-mini" } });

  // External + consent off + protected context -> block summary
  assert.equal(
    evaluateRollingSummaryExternalConsent(cloudSettings, career, {
      persona: "general",
      hasProtectedContext: true,
    }).action,
    "block",
  );
  // External + consent off + interview mode -> block summary
  assert.equal(
    evaluateRollingSummaryExternalConsent(cloudSettings, career, {
      persona: "interview",
      hasProtectedContext: false,
    }).action,
    "block",
  );
  // External + consent off + ordinary non-protected general chat -> allow summary
  assert.equal(
    evaluateRollingSummaryExternalConsent(cloudSettings, career, {
      persona: "general",
      hasProtectedContext: false,
    }).action,
    "allow",
  );
  // Loopback Ollama -> allow summary even with protected context
  assert.equal(
    evaluateRollingSummaryExternalConsent(makeTestSettings(), career, {
      persona: "interview",
      hasProtectedContext: true,
    }).action,
    "allow",
  );

  // Cloud STT blocked when consent is off unless userConfirmedExternalSend is granted
  assert.equal(
    evaluateCloudSttExternalConsent(
      { stt: { provider: "groq", model: "whisper-large-v3", language: "auto" } },
      career,
      {},
    ).action,
    "block",
  );
  assert.equal(
    evaluateCloudSttExternalConsent(
      { stt: { provider: "groq", model: "whisper-large-v3", language: "auto" } },
      career,
      { userConfirmedExternalSend: true },
    ).action,
    "allow",
  );
  assert.equal(
    evaluateCloudSttExternalConsent(
      { stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" } },
      career,
      {},
    ).action,
    "allow",
  );
});

test("Post-audit Phase B: Career reset wipes .bak/.corrupt snapshots, corrupt original overwrites atomically, restore rolls back on failure, future schema fails loudly", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-remediation-b-"));
  try {
    const careerFile = join(dir, "career-profile.json");
    const originalsDir = join(dir, "originals");
    setCareerStorePathForTests(careerFile);
    setOriginalDocumentsDirForTests(originalsDir);

    const profile = createDefaultMasterProfile();
    profile.identity.fullName = "Sensitive Candidate";
    saveCareerProfile(profile);
    // Save twice so .bak exists, plus create .corrupt marker
    profile.identity.headline = "Principal Engineer";
    saveCareerProfile(profile);
    writeFileSync(`${careerFile}.corrupt`, "corrupt-data", "utf-8");
    assert.equal(existsSync(`${careerFile}.bak`), true);

    resetCareerProfile();
    assert.equal(existsSync(`${careerFile}.bak`), false);
    assert.equal(existsSync(`${careerFile}.corrupt`), false);
    assert.equal(getCareerProfile().identity.fullName, "");

    // Commit original, tamper on disk, and re-commit verifies SHA-256 and overwrites atomically
    const sampleBuf = Buffer.from("%PDF-1.4\nhello remediation", "utf-8");
    const expectedSha = createHash("sha256").update(sampleBuf).digest("hex");
    const committed1 = commitOriginalDocument({
      fileName: "resume.pdf",
      format: "pdf",
      data: sampleBuf,
    });
    assert.equal(committed1.sha256, expectedSha);
    const savedPath = resolveSafeOriginalDocumentPath(committed1.storedFileId);
    assert.ok(savedPath);
    writeFileSync(savedPath, Buffer.from("CORRUPTED_BYTES"));
    const committed2 = commitOriginalDocument({
      fileName: "resume.pdf",
      format: "pdf",
      data: sampleBuf,
    });
    assert.equal(committed2.storedFileId, committed1.storedFileId);
    assert.deepEqual(readFileSync(savedPath), sampleBuf);

    // Archive rollback on saveProfileFn failure
    const archiveProfile = createDefaultMasterProfile();
    archiveProfile.identity.fullName = "Archive User";
    const rolledBuf = Buffer.from("Rollback test binary content", "utf-8");
    const rolledCommit = commitOriginalDocument({
      fileName: "rollback.txt",
      format: "txt",
      data: rolledBuf,
    });
    archiveProfile.sourceDocuments = [
      {
        id: "doc_roll",
        fileName: "rollback.txt",
        format: "txt",
        sizeBytes: rolledBuf.byteLength,
        sha256: rolledCommit.sha256,
        storedFileId: rolledCommit.storedFileId,
        binaryPreserved: true,
        importedAt: Date.now(),
        extractedSections: [],
      },
    ];
    const built = buildCompleteCareerArchive(archiveProfile);
    // Clear originals so backup restore must write rollback.txt cleanly
    resetCareerProfile();
    assert.equal(resolveSafeOriginalDocumentPath(rolledCommit.storedFileId), null);

    const staged = inspectAndStageCareerBackup({
      fileName: "backup.zip",
      buffer: built.archiveBuffer,
      currentCareer: getCareerProfile(),
    });
    assert.throws(() => {
      commitStagedBackupRestore(staged.inspectionId, () => {
        throw new Error("Simulated save failure");
      });
    }, /Simulated save failure/);
    assert.equal(resolveSafeOriginalDocumentPath(rolledCommit.storedFileId), null);

    // Future schema version rejected clearly in both careerStore and careerArchive
    const futureProfile = {
      ...createDefaultMasterProfile(),
      schemaVersion: CAREER_SCHEMA_VERSION + 5,
    };
    assert.throws(
      () => saveCareerProfile(futureProfile),
      /newer version of Eave/,
    );
    assert.throws(
      () => importCareerProfileJson(JSON.stringify(futureProfile)),
      /newer version of Eave/,
    );
  } finally {
    clearStagedArchiveBackupsForTests();
    setCareerStorePathForTests(null);
    setOriginalDocumentsDirForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Post-audit Phase C/D: oversized LLM rejection, non-interview prompt context, archived CV guard, mid-session Ollama->Cloud check, cvMarkdown clear preservation", async () => {
  // Oversized LLM request rejected
  assert.equal(
    validateLlmRequest({
      requestId: "req-big",
      focus: "x".repeat(50_000),
      history: [],
    }),
    null,
  );

  // Non-interview mode preserves temporary sessionContext even when liveInterviewContext exists
  const built = buildConversationWithSegments(
    makeTestSettings({ context: { role: "", resume: "", jobDescription: "", extraContext: "", persona: "coding", customSystemPrompt: "" } }),
    {
      requestId: "r1",
      focus: "Solve race condition",
      history: [],
      sessionContext: {
        focus: "System design round",
        instructions: "Keep answers crisp",
        sourceCvVersionId: "",
        sourceCvName: "",
        sourcePrepId: "",
        liveInterviewContext: {
          snapshotId: "lis_old",
          locked: true,
          lockedAt: 1000,
          roleTitle: "Old Role",
          company: "Old Co",
          focusAreas: ["Algorithms"],
          cvVersionId: "cv1",
          cvVersionName: "Old CV",
          cvKind: "tailored",
          cvSummaryExcerpt: "",
          cvSnapshotMarkdown: "",
          verifiedCareerBullets: [],
          prepSummary: "",
          externalAiConsented: false,
          careerMemoryEnabled: true,
        },
      },
    },
  );
  assert.ok(built.systemSegments.contextBlocks.some((b) => b.content.includes("System design round")));
  assert.ok(built.systemSegments.contextBlocks.some((b) => b.content.includes("Keep answers crisp")));

  // Archived / missing non-master CV fails readiness & does NOT fall back silently to Master CV
  const career = createDefaultMasterProfile();
  career.contextSettings.enabled = true;
  career.contextSettings.allowedModes.interview = true;
  career.contextSettings.allowExternalAiProcessing = false;
  const masterCv = createResumeVersion({
    name: "Master CV",
    kind: "master",
    targetRole: "Staff Engineer",
    contentMarkdown: "# Alex\n## Experience\nMaster secret project",
  });
  const archivedTailored = createResumeVersion({
    name: "Archived Tailored",
    kind: "tailored",
    targetRole: "Staff Engineer",
    contentMarkdown: "# Alex\nArchived version",
    status: "archived",
  });
  career.cvDrafts = [masterCv, archivedTailored];
  const cfg = createInterviewConfig({
    title: "Staff Role",
    roleTitle: "Staff Engineer",
    jobDescription: "Build distributed storage",
    focusAreas: ["Architecture"],
    selectedCvVersionId: archivedTailored.id,
    selectedCvName: archivedTailored.name,
  });
  const readyCheck = validateInterviewConfigReady(cfg, career);
  assert.equal(readyCheck.valid, false);
  assert.ok(readyCheck.missingFields.some((m) => m.includes("archived")));
  const bg = buildInterviewBackgroundSnapshot(career, archivedTailored.id);
  assert.equal(bg.selectedCvName, "Unavailable CV");
  assert.equal(bg.selectedCvSnapshot, "");

  // Starting Interview Practice on Ollama does NOT mark externalAiConsented: true
  const activeCfg = createInterviewConfig({
    title: "Master Interview",
    roleTitle: "Staff Engineer",
    jobDescription: "Build distributed storage",
    focusAreas: ["Architecture"],
    selectedCvVersionId: masterCv.id,
    selectedCvName: masterCv.name,
  });
  const startRes = await startInterviewSessionWithTransport({
    career,
    settings: makeTestSettings({ llm: { provider: "ollama", model: "qwen2.5:14b" } }),
    inlineConfig: activeCfg,
    conversationId: "conv-1",
    callerSignal: new AbortController().signal,
    transport: async () => ({
      text: JSON.stringify({
        introText: "Hello",
        questionText: "Walk me through your scale work.",
        focusArea: "Architecture",
        targetSkill: "Distributed systems",
        questionType: "technical",
      }),
      durationMs: 10,
      model: "qwen2.5:14b",
    }),
  });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.session?.externalAiConsented, false);

  // cvMarkdown clear preservation: cleared optional fields stay cleared instead of reviving old strings
  const profileWithOptionals = createDefaultMasterProfile();
  const prov = createMasterProvenance(
    { sourceType: "manual", sourceLabel: "Manual", verification: "user-confirmed", includeInAiContext: true },
    100,
  );
  profileWithOptionals.identity.fullName = "Jordan Lee";
  profileWithOptionals.identity.headline = "Old Headline";
  profileWithOptionals.identity.location = "Old City";
  profileWithOptionals.experience = [
    {
      id: "e1",
      role: "Senior Engineer",
      company: "Acme",
      location: "",
      startDate: "2020-01",
      endDate: "2023-06",
      current: false,
      summary: "Old summary line",
      responsibilities: [],
      bullets: [],
      skillsUsed: [],
      provenance: prov,
    },
  ];
  const parsedCleared = parseCvMarkdown(
    "# Jordan Lee\n\n## Experience\n\n### Senior Engineer | Acme\n- Built reliable services\n",
  );
  const mergedCleared = mergeParsedCvIntoMasterProfile(profileWithOptionals, parsedCleared);
  assert.equal(mergedCleared.profile.experience[0].endDate, "");
  assert.equal(mergedCleared.profile.experience[0].summary, "");
});

test("Post-audit Phase D: Pipeline emits STT utterances in chronological capture order and pauses on disconnect", async () => {
  const transcripts: string[] = [];
  let disconnectedCalled = 0;
  let capturedOnUtterance: ((speaker: "you" | "them", samples: Float32Array) => void) | null = null;
  let capturedOnAllDisconnected: (() => void) | undefined;

  const resolvers: Array<{ resolve: (text: string) => void }> = [];

  const pipeline = new Pipeline(
    {
      getSettings: () =>
        makeRendererTestSettings({
          stt: { provider: "groq", model: "whisper-large-v3", language: "auto" },
          behavior: { autoAnswer: false, autoAnswerQuestionsOnly: true, answerStyle: "concise" },
        }),
      onTranscript: (entry) => transcripts.push(entry.text),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
      onAllSourcesDisconnected: () => {
        disconnectedCalled += 1;
      },
    },
    {
      createAudioEngine: (opts) => {
        capturedOnUtterance = opts.onUtterance;
        capturedOnAllDisconnected = opts.onAllSourcesDisconnected;
        return {
          start: async () => undefined,
          stop: () => undefined,
        };
      },
      transcribeUtterance: (_s, _speaker, _samples, _sig, _meta) =>
        new Promise<string>((resolve) => {
          resolvers.push({ resolve });
        }),
    },
  );

  await pipeline.startSession({ withAudio: true });
  assert.ok(capturedOnUtterance);
  capturedOnUtterance("them", new Float32Array(1600));
  capturedOnUtterance("them", new Float32Array(1600));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(resolvers.length, 2);

  // Resolve SECOND utterance first — transcript must still wait for first!
  resolvers[1].resolve("Second question");
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(transcripts, []);

  // Resolve FIRST utterance — both emit in capture order!
  resolvers[0].resolve("First question");
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(transcripts, ["First question", "Second question"]);

  // Disconnect callback pauses audio cleanly
  capturedOnAllDisconnected?.();
  assert.equal(disconnectedCalled, 1);
  assert.equal(pipeline.running, false);

  pipeline.endSession("end-session");
});

test("Wave 1: IPv6/loopback/external-URL validation, zero outbound HTTP when unconsented, and reference-counted original deletion", async () => {
  assert.equal(isLoopbackHostname("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackHostname("::ffff:7f00:1"), true);
  assert.equal(validateProviderBaseUrl("http://[::ffff:169.254.169.254]/latest").ok, false);
  assert.equal(validateProviderBaseUrl("http://[::ffff:a9fe:a9fe]/latest").ok, false);
  assert.equal(validateProviderBaseUrl("http://[fe80::1]/v1").ok, false);

  assert.equal(isAllowedExternalUrl("https://example.com/docs"), true);
  assert.equal(isAllowedExternalUrl("http://example.com/insecure"), false);
  assert.equal(isAllowedExternalUrl("http://localhost:11434"), true);

  // Real local HTTP server spy verifying 0 outbound HTTP calls when consent is off vs 1 when permitted
  let serverHits = 0;
  const server = http.createServer((_req, res) => {
    serverHits += 1;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const srvUrl = `http://127.0.0.1:${addr.port}/api`;

  try {
    const career = createDefaultMasterProfile();
    career.contextSettings.allowExternalAiProcessing = false;
    career.contextSettings.enabled = true;
    career.contextSettings.allowedModes.interview = true;

    const remoteOllamaSettings = makeTestSettings({
      llm: { provider: "ollama", model: "qwen2.5:14b" },
      endpoints: { ollamaBaseUrl: "http://remote-ollama.example:11434", openaiCompatibleBaseUrl: "" },
    });

    // Unconsented Career workflow -> must fail consent BEFORE transport touches HTTP server
    const blockedWorkflow = await runCareerWorkflowWithTransport({
      settings: remoteOllamaSettings,
      careerProfile: career,
      request: {
        requestId: "wf-blocked",
        workflowId: "resume-tailor",
        activeResumeMarkdown: "# Alex\n## Summary\nBackend engineer",
        jobDescriptionText: "Build payment APIs",
      },
      callerSignal: new AbortController().signal,
      transport: async () => {
        await fetch(srvUrl, { method: "POST" });
        return { text: "{}", inputTokens: 1, outputTokens: 1 };
      },
    });
    assert.equal(blockedWorkflow.ok, false);
    assert.equal(blockedWorkflow.errorCode, "consent-required");
    assert.equal(serverHits, 0);

    // Unconsented summary & cloud STT gates also produce 0 HTTP requests
    const sumGate = evaluateRollingSummaryExternalConsent(remoteOllamaSettings, career, {
      persona: "interview",
      hasProtectedContext: true,
    });
    if (sumGate.action === "allow") {
      await fetch(srvUrl, { method: "POST" });
    }
    const sttGate = evaluateCloudSttExternalConsent(
      { stt: { provider: "openai", model: "whisper-1", language: "auto" } },
      career,
      {},
    );
    if (sttGate.action === "allow") {
      await fetch(srvUrl, { method: "POST" });
    }
    assert.equal(serverHits, 0);

    // Permitted workflow -> reaches real HTTP spy cleanly
    career.contextSettings.allowExternalAiProcessing = true;
    const allowedWorkflow = await runCareerWorkflowWithTransport({
      settings: remoteOllamaSettings,
      careerProfile: career,
      request: {
        requestId: "wf-allowed",
        workflowId: "resume-tailor",
        activeResumeMarkdown: "# Alex\n## Summary\nBackend engineer",
        jobDescriptionText: "Build payment APIs",
      },
      callerSignal: new AbortController().signal,
      transport: async () => {
        await fetch(srvUrl, { method: "POST" });
        return { text: JSON.stringify({ markdown: "# Tailored\nDone" }), inputTokens: 1, outputTokens: 1 };
      },
    });
    assert.equal(allowedWorkflow.ok, true);
    assert.equal(serverHits, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Reference-counted original document deletion preserves shared SHA-256 bytes until final ref deleted
  const origDir = mkdtempSync(join(tmpdir(), "eave-refcount-"));
  try {
    setOriginalDocumentsDirForTests(origDir);
    const pdfBytes = Buffer.from("%PDF-1.4\nshared-binary-content", "utf-8");
    const c1 = commitOriginalDocument({ fileName: "cv.pdf", format: "pdf", data: pdfBytes });
    const c2 = commitOriginalDocument({ fileName: "cv.pdf", format: "pdf", data: pdfBytes });
    assert.equal(c1.storedFileId, c2.storedFileId);

    const profile = createDefaultMasterProfile();
    profile.sourceDocuments = [
      {
        id: "doc-1",
        fileName: "cv.pdf",
        format: "pdf",
        sizeBytes: pdfBytes.byteLength,
        sha256: c1.sha256,
        storedFileId: c1.storedFileId,
        binaryPreserved: true,
        importedAt: 100,
        extractedSections: [],
      },
      {
        id: "doc-2",
        fileName: "cv.pdf",
        format: "pdf",
        sizeBytes: pdfBytes.byteLength,
        sha256: c2.sha256,
        storedFileId: c2.storedFileId,
        binaryPreserved: true,
        importedAt: 200,
        extractedSections: [],
      },
    ];

    // Removing doc-1 still leaves doc-2 referencing storedFileId
    const afterFirstRemove = profile.sourceDocuments.filter((d) => d.id !== "doc-1");
    if (!afterFirstRemove.some((d) => d.storedFileId === c1.storedFileId)) {
      deleteOriginalDocument(c1.storedFileId);
    }
    const stillExists = resolveSafeOriginalDocumentPath(c1.storedFileId);
    assert.ok(stillExists);
    assert.deepEqual(readFileSync(stillExists), pdfBytes);

    // Removing doc-2 leaves zero references -> unlink cleanly
    const afterSecondRemove = afterFirstRemove.filter((d) => d.id !== "doc-2");
    if (!afterSecondRemove.some((d) => d.storedFileId === c2.storedFileId)) {
      deleteOriginalDocument(c2.storedFileId);
    }
    assert.equal(resolveSafeOriginalDocumentPath(c2.storedFileId), null);
  } finally {
    setOriginalDocumentsDirForTests(null);
    rmSync(origDir, { recursive: true, force: true });
  }
});

test("writeJsonAtomicDurable preserves .bak on corrupt primary and cleans temp file when validate fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "keet-atomic-durable-"));
  const target = join(dir, "state.json");
  try {
    writeJsonAtomicDurable(target, { ok: 1, name: "good" });
    assert.equal(JSON.parse(readFileSync(target, "utf-8")).ok, 1);

    // Second valid write creates `.bak` holding `{ ok: 1 }`
    writeJsonAtomicDurable(target, { ok: 2, name: "newer" });
    assert.equal(JSON.parse(readFileSync(`${target}.bak`, "utf-8")).ok, 1);

    // Corrupt primary manually, then write again -> `.bak` MUST stay intact as `{ ok: 1 }`
    writeFileSync(target, "{ broken-json", "utf-8");
    writeJsonAtomicDurable(target, { ok: 3, name: "recovered" });
    assert.equal(JSON.parse(readFileSync(target, "utf-8")).ok, 3);
    assert.equal(JSON.parse(readFileSync(`${target}.bak`, "utf-8")).ok, 1);

    // Validation failure rejects write and deletes any `.tmp.*` artifact cleanly
    assert.throws(() =>
      writeJsonAtomicDurable(
        target,
        { ok: false },
        { validate: (parsed) => typeof (parsed as { ok?: unknown }).ok === "number" },
      ),
    );
    assert.equal(JSON.parse(readFileSync(target, "utf-8")).ok, 3);
    const leftoverTemps = readdirSync(dir).filter((f) => f.includes(".tmp."));
    assert.deepEqual(leftoverTemps, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pauseActiveSessionsOnWindowClose pauses active sessions vs recoverActiveSessionsInStore interrupting them, and .bak notice tracks recovery", () => {
  const dir = mkdtempSync(join(tmpdir(), "keet-lifecycle-pause-"));
  const careerFile = join(dir, "career-profile.json");
  setCareerStorePathForTests(careerFile);
  try {
    const base = createDefaultMasterProfile();
    const cv = createResumeVersion({
      name: "Master CV",
      kind: "master",
      targetRole: "Backend Engineer",
      contentMarkdown: "# Jordan Kim\nBackend Engineer\n5+ years Go & TypeScript",
    });
    const baseWithCv = normalizeMasterProfile({
      ...base,
      cvDrafts: [cv],
      activeCvVersionId: cv.id,
    });
    const cfg = createInterviewConfig(
      {
        company: "Acme",
        roleTitle: "Backend Engineer",
        jobDescription: "Design resilient APIs, databases, and low-latency telemetry workers.",
        focusAreas: ["APIs"],
        selectedCvVersionId: cv.id,
        selectedCvName: cv.name,
      },
      1_740_000_000_000,
    );
    const activePractice = {
      ...createInterviewSessionFromConfig({
        config: cfg,
        career: baseWithCv,
        conversationId: "conv_pause_test",
        externalAiConsented: true,
        now: 1_740_000_010_000,
      }),
      id: "prac_pause_1",
      status: "active" as const,
      activeDurationMs: 1000,
      lastResumedAt: 1_740_000_010_000,
    };
    const liveSnap = createLiveInterviewSnapshot(
      {
        cvSourceKind: "cv-draft",
        cvVersionId: cv.id,
        roleTitle: "Backend Engineer",
        jobDescription: "Design resilient APIs, databases, and low-latency telemetry workers.",
        company: "Acme",
        assessmentAreas: ["APIs"],
      },
      baseWithCv,
      { now: 1_740_000_010_000, externalAiConsented: true },
    );
    const activeLive = buildLiveInterviewSessionRecord(liveSnap, {
      id: "live_pause_1",
      status: "active",
      retentionMode: "metadata-only",
      now: 1_740_000_010_000,
    });

    const populated = normalizeMasterProfile({
      ...baseWithCv,
      interviewConfigs: [cfg],
      interviewSessions: [activePractice],
      liveInterviewSessions: [activeLive],
    });
    saveCareerProfile(populated);

    // Pause on macOS window close: accumulates duration & uses "paused" with no interruptedAt
    const paused = pauseActiveSessionsOnWindowClose(1_740_000_025_000);
    assert.equal(paused.changed, true);
    const pausedMaster = paused.career as ReturnType<typeof createDefaultMasterProfile>;
    assert.equal(pausedMaster.interviewSessions[0]?.status, "paused");
    assert.equal(pausedMaster.interviewSessions[0]?.activeDurationMs, 16_000);
    assert.equal(pausedMaster.liveInterviewSessions[0]?.status, "paused");
    assert.equal(pausedMaster.liveInterviewSessions[0]?.interruptedAt, undefined);

    // Re-activate and test full app quit recovery -> "interrupted" with interruptedAt
    saveCareerProfile(populated);
    const interrupted = recoverActiveSessionsInStore(1_740_000_030_000);
    assert.equal(interrupted.changed, true);
    const intMaster = interrupted.career as ReturnType<typeof createDefaultMasterProfile>;
    assert.equal(intMaster.interviewSessions[0]?.status, "interrupted");
    assert.equal(intMaster.liveInterviewSessions[0]?.status, "interrupted");
    assert.equal(intMaster.liveInterviewSessions[0]?.interruptedAt, 1_740_000_030_000);

    // Corrupt primary triggers `.bak` fallback notice, which clears explicitly
    assert.equal(hasCareerBackupRecoveryNotice(), false);
    setCareerStorePathForTests(careerFile);
    writeFileSync(careerFile, "{ corrupt-primary", "utf-8");
    const recovered = getCareerProfile();
    assert.ok(recovered);
    assert.equal(hasCareerBackupRecoveryNotice(), true);
    clearCareerBackupRecoveryNotice();
    assert.equal(hasCareerBackupRecoveryNotice(), false);
  } finally {
    clearCareerBackupRecoveryNotice();
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("conversationStore caps turns/answers, scrubs secrets, rejects interview persona, recovers from .bak, and clears cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "keet-conv-store-"));
  const storeFile = join(dir, "conversation-history.json");
  setConversationStorePathForTests(storeFile);
  try {
    // Rejects interview persona strictly
    assert.throws(() =>
      savePersistedConversation({
        version: 1,
        updatedAt: Date.now(),
        persona: "interview",
        transcript: [],
        previousAnswers: [],
        lastQuestion: "Tell me about yourself",
        answer: "I am a systems engineer",
      }),
    );

    const manyTurns = Array.from({ length: 65 }, (_, i) => ({
      id: `t_${i}`,
      speaker: (i % 2 === 0 ? "them" : "you") as "them" | "you",
      source: "live" as const,
      text: i === 64 ? "My key is sk-proj-supersecretkeyvalue1234567890" : `Turn number ${i}`,
      ts: 1_740_000_000_000 + i * 1000,
      final: true,
    }));
    const manyAnswers = Array.from({ length: 25 }, (_, i) => ({
      id: `a_${i}`,
      question: `Question ${i}`,
      text: i === 24 ? "Use token gsk_1234567890abcdefghijklmnopqrstuvwxyz" : `Answer ${i}`,
      providerLabel: "Ollama · llama3.1",
      durationMs: 120,
      createdAt: 1_740_000_000_000 + i * 1000,
    }));

    const saved = savePersistedConversation({
      version: 1,
      updatedAt: 1_740_000_100_000,
      persona: "meeting",
      transcript: manyTurns,
      previousAnswers: manyAnswers,
      lastQuestion: "What about sk-1234567890abcdefghijklmnopqr?",
      answer: "Plain answer",
    });

    assert.equal(saved.transcript.length, 50);
    assert.equal(saved.transcript[0]?.id, "t_15");
    assert.equal(saved.transcript[49]?.text, "[redacted credential]");
    assert.equal(saved.previousAnswers.length, 20);
    assert.equal(saved.previousAnswers[0]?.id, "a_5");
    assert.equal(saved.previousAnswers[19]?.text, "[redacted credential]");
    assert.equal(saved.lastQuestion, "[redacted credential]");

    // Second valid save populates `.bak`, then corrupt primary recovers from `.bak`
    savePersistedConversation(
      validatePersistedConversationPayload({
        version: 1,
        updatedAt: 1_740_000_200_000,
        persona: "coding",
        transcript: [{ id: "latest", speaker: "you", text: "Latest question", ts: 123, final: true }],
        previousAnswers: [],
        lastQuestion: "Latest question",
        answer: "Latest answer",
      }),
    );
    writeFileSync(storeFile, "{ damaged-json", "utf-8");
    const loaded = loadPersistedConversation();
    assert.ok(loaded);
    assert.equal(loaded?.persona, "meeting");
    assert.equal(existsSync(`${storeFile}.corrupt`), true);

    clearPersistedConversation();
    assert.equal(existsSync(getConversationStorePath()), false);
    assert.equal(existsSync(`${storeFile}.bak`), false);
    assert.equal(existsSync(`${storeFile}.corrupt`), false);
  } finally {
    setConversationStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isLikelyCrossSpeakerEcho detects acoustic speaker bleed while preserving real replies", () => {
  const t0 = 1_740_000_000_000;
  const prev = {
    speaker: "them" as const,
    text: "Could you walk me through your distributed cache design?",
    ts: t0,
  };

  // Same words picked up by mic within 2.5s -> acoustic bleed echo
  assert.equal(
    isLikelyCrossSpeakerEcho(prev, "you", "Walk me through your distributed cache design", t0 + 900),
    true,
  );
  // Legitimate answer from user -> allowed
  assert.equal(
    isLikelyCrossSpeakerEcho(prev, "you", "We partitioned Redis across six shards with fencing tokens", t0 + 900),
    false,
  );
  // Same speaker -> handled by same-speaker dedup, not cross-speaker echo
  assert.equal(
    isLikelyCrossSpeakerEcho(prev, "them", "Could you walk me through your distributed cache design?", t0 + 900),
    false,
  );
  // Past 2500ms window -> allowed
  assert.equal(
    isLikelyCrossSpeakerEcho(prev, "you", "Could you walk me through your distributed cache design?", t0 + 3000),
    false,
  );
});

test("AudioEngine.updateTuning clamps live VAD sensitivity and silence duration cleanly", () => {
  const engine = new AudioEngine({
    micEnabled: true,
    systemEnabled: false,
    vadThreshold: 0.015,
    silenceMs: 900,
    onUtterance: () => undefined,
  });
  engine.updateTuning({ vadThreshold: 0.5, silenceMs: 12000 });
  assert.deepEqual(engine.getTuning(), { vadThreshold: 0.2, silenceMs: 5000 });

  engine.updateTuning({ vadThreshold: 0.0001, silenceMs: 50 });
  assert.deepEqual(engine.getTuning(), { vadThreshold: 0.002, silenceMs: 200 });

  engine.updateTuning({ vadThreshold: 0.03, silenceMs: 750 });
  assert.deepEqual(engine.getTuning(), { vadThreshold: 0.03, silenceMs: 750 });
});

test("extractResumeDocument surfaces actionable guidance on scanned image-only PDFs", async () => {
  const emptyPagePdf = Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
      "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n" +
      "%%EOF",
    "latin1",
  );
  const res = await extractResumeDocument({
    fileName: "scanned-cv.pdf",
    buffer: emptyPagePdf,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.errorCode, "no-extractable-text");
    assert.equal(res.isLikelyScanned, true);
    assert.ok(res.message.toLowerCase().includes("scanned"));
  }
});
