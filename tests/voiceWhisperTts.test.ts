import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { LocalWhisperManager } from "../src/main/stt/localWhisperManager";
import {
  executeCloudSttRequest,
  resolveCloudSttModel,
  resolveFireworksSttUrl,
} from "../src/main/stt/coordinator";
import { MainTtsService, parseSpdSayVoicesOutput } from "../src/main/tts";
import { LocalKokoroManager } from "../src/main/tts/localKokoroManager";
import { TtsController } from "../src/renderer/src/lib/ttsController";
import {
  DictationSilenceDetector,
  VoiceDictationController,
} from "../src/renderer/src/lib/voiceDictation";
import {
  DEFAULT_LOCAL_WHISPER_MODEL,
  resolveWhisperModelSpec,
} from "../src/shared/whisperModels";
import {
  DEFAULT_TTS_SETTINGS,
  KOKORO_MODEL_ID,
  KOKORO_TTS_VOICES,
  encodeFloat32MonoAsWav,
  prepareTextForSpeech,
  resolveVoiceWithFallback,
  splitSpeechChunks,
  wrapPcm16MonoAsWav,
} from "../src/shared/tts";
import {
  sanitizeSettingsPatch,
  validateLocalWhisperTranscribeRequest,
  validateSttRequest,
  validateTtsCloudSynthesizeRequest,
  validateTtsKokoroSynthesizeRequest,
  validateTtsSpeakChunkRequest,
  validateWhisperModelId,
} from "../src/shared/ipcValidation";
import {
  evaluateCloudSttExternalConsent,
  evaluateCloudTtsExternalConsent,
} from "../src/shared/liveInterviewContext";
import { createDefaultMasterProfile } from "../src/shared/career";
import { createEmptyProfile } from "../src/shared/profile";
import {
  LLM_DEFAULT_MODELS,
  STT_DEFAULT_MODELS,
  type ApiKeyProvider,
  type RendererSettings,
  type Settings,
} from "../src/shared/types";

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    stt: {
      provider: "local-whisper",
      model: DEFAULT_LOCAL_WHISPER_MODEL,
      language: "auto",
    },
    llm: {
      provider: "ollama",
      model: LLM_DEFAULT_MODELS.ollama,
    },
    apiKeys: {},
    endpoints: {
      ollamaBaseUrl: "http://localhost:11434",
      openaiCompatibleBaseUrl: "",
    },
    context: {
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      persona: "meeting",
      customSystemPrompt: "",
    },
    profile: createEmptyProfile(),
    behavior: {
      autoAnswer: true,
      autoAnswerQuestionsOnly: true,
      answerStyle: "concise",
      retainConversationHistory: true,
    },
    overlay: {
      opacity: 0.95,
      fontSize: 14,
      clickThrough: false,
      contentProtection: true,
      protectMainWindow: false,
      autoHideMainOnListen: false,
      neverStealFocus: true,
      hideFromDock: false,
    },
    capture: {
      micEnabled: true,
      systemEnabled: true,
      micDeviceId: "",
      vadThreshold: 0.015,
      silenceMs: 900,
    },
    tts: { ...DEFAULT_TTS_SETTINGS },
    appearance: { theme: "dark" },
    onboarding: { completed: true, skipped: false },
    ...overrides,
  };
}

function makeRendererSettings(overrides: Partial<RendererSettings> = {}): RendererSettings {
  const { apiKeys: _k, ...rest } = makeSettings();
  return {
    ...rest,
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
    keyStorageEncrypted: true,
    ...overrides,
  };
}

function buildMockModelRepoFiles(modelId: string) {
  const spec = resolveWhisperModelSpec(modelId);
  const files = new Map<string, { bytes: Buffer; sha256: string }>();
  const siblings: Array<{ rfilename: string; size: number; lfs: { oid: string; size: number } }> = [];

  for (const rel of spec.requiredFiles) {
    const content = rel.endsWith(".json")
      ? Buffer.from(JSON.stringify({ modelId, file: rel }), "utf-8")
      : Buffer.from(`MOCK_BINARY_${modelId}_${rel}`, "utf-8");
    const sha256 = createHash("sha256").update(content).digest("hex");
    files.set(rel, { bytes: content, sha256 });
    siblings.push({ rfilename: rel, size: content.byteLength, lfs: { oid: sha256, size: content.byteLength } });
  }
  return { spec, files, siblings };
}

test("Whisper: detects missing runtime and missing model cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-whisper-test-"));
  try {
    const noRuntimeMgr = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: false, detail: "ONNX runtime binary missing." }),
    });
    const rtStatus = noRuntimeMgr.getStatus(DEFAULT_LOCAL_WHISPER_MODEL);
    assert.equal(rtStatus.runtimeAvailable, false);
    assert.equal(rtStatus.state, "runtime-missing");
    assert.ok(rtStatus.missingItems.some((item) => /runtime/i.test(item)));

    const missingModelMgr = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Runtime ready" }),
    });
    const mStatus = missingModelMgr.getStatus(DEFAULT_LOCAL_WHISPER_MODEL);
    assert.equal(mStatus.runtimeAvailable, true);
    assert.equal(mStatus.state, "not-installed");
    assert.ok(mStatus.missingItems.some((item) => item.includes("Whisper Tiny")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Whisper: install verifies SHA-256 + genuine smoke test, persists across restarts, and skips duplicate download", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-whisper-install-"));
  try {
    const { spec, files, siblings } = buildMockModelRepoFiles(DEFAULT_LOCAL_WHISPER_MODEL);
    let fetchCalls = 0;
    let smokeTestsRun = 0;

    const fakeFetch: typeof fetch = async (input) => {
      fetchCalls += 1;
      const url = String(input);
      if (url.includes("/api/models/")) {
        return new Response(JSON.stringify({ siblings }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const match = url.match(/\/resolve\/main\/(.+)$/);
      const rel = match?.[1] ?? "";
      const file = files.get(rel);
      if (!file) return new Response("Not Found", { status: 404 });
      return new Response(new Uint8Array(file.bytes), { status: 200 });
    };

    const workerOp = async (op: { type: string; modelsRoot?: string }) => {
      if (op.type === "smoke-test") {
        smokeTestsRun += 1;
        return { durationMs: 42 };
      }
      if (op.type === "transcribe") {
        return { text: "Hello Eave, ready for the interview." };
      }
      return {};
    };

    const mgr1 = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Runtime ready" }),
      fetchFn: fakeFetch,
      runWorkerOpFn: workerOp,
    });

    const phases: string[] = [];
    const installRes = await mgr1.installModel(spec.id, (p) => phases.push(p.phase));
    assert.equal(installRes.ok, true);
    assert.equal(installRes.status.state, "ready");
    assert.equal(smokeTestsRun, 1);
    assert.ok(phases.includes("downloading"));
    assert.ok(phases.includes("verifying"));
    assert.ok(phases.includes("ready"));

    const callsAfterInstall = fetchCalls;
    // Simulate app restart with a fresh LocalWhisperManager pointing at the same userData dir.
    const mgr2 = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Runtime ready" }),
      fetchFn: fakeFetch,
      runWorkerOpFn: workerOp,
    });
    assert.equal(mgr2.getStatus(spec.id).state, "ready");

    // Installing again avoids redundant downloads and runs verification only.
    const reinstallRes = await mgr2.installModel(spec.id);
    assert.equal(reinstallRes.ok, true);
    assert.equal(fetchCalls, callsAfterInstall);
    assert.equal(smokeTestsRun, 2);

    // Transcription runs cleanly once verified.
    const tx = await mgr2.transcribe({
      model: spec.id,
      language: "en",
      audioBytes: new Uint8Array(new Float32Array(1600).buffer),
    });
    assert.equal(tx.text, "Hello Eave, ready for the interview.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Whisper: detects bare unverified files and corrupted checksums safely, cleans up failed/cancelled downloads, and supports retry & delete", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-whisper-corrupt-"));
  try {
    const { spec, files, siblings } = buildMockModelRepoFiles(DEFAULT_LOCAL_WHISPER_MODEL);

    // 1. Bare ONNX file without verified manifest must never be reported as ready.
    const bareDir = join(dir, "Xenova", "whisper-tiny.en", "onnx");
    mkdirSync(bareDir, { recursive: true });
    writeFileSync(join(bareDir, "encoder_model_quantized.onnx"), "unverified");
    const mgrBare = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Runtime ready" }),
    });
    assert.equal(mgrBare.getStatus(spec.id).state, "corrupted");

    // 2. Network failure cleans staging dir cleanly.
    const mgrFail = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Runtime ready" }),
      fetchFn: async () => {
        throw new Error("ENOTFOUND huggingface.co");
      },
    });
    const failedRes = await mgrFail.installModel(spec.id);
    assert.equal(failedRes.ok, false);
    assert.match(failedRes.error || "", /internet connection|huggingface/i);
    assert.equal(
      readdirSync(dir).some((name) => name.startsWith(".staging-")),
      false,
    );

    // 3. Successful retry installs cleanly; then corrupting an .onnx file is caught by verifyModel().
    const mgrGood = new LocalWhisperManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Runtime ready" }),
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/api/models/")) {
          return new Response(JSON.stringify({ siblings }), { status: 200 });
        }
        const rel = url.match(/\/resolve\/main\/(.+)$/)?.[1] ?? "";
        const f = files.get(rel);
        return f ? new Response(new Uint8Array(f.bytes), { status: 200 }) : new Response("", { status: 404 });
      },
      runWorkerOpFn: async () => ({ durationMs: 25 }),
    });
    assert.equal((await mgrGood.installModel(spec.id)).ok, true);

    const onnxPath = join(dir, "Xenova", "whisper-tiny.en", "onnx", "encoder_model_quantized.onnx");
    const mutated = Buffer.from(files.get("onnx/encoder_model_quantized.onnx")!.bytes);
    mutated[0] = mutated[0] ^ 0xff; // same byte length, broken SHA-256!
    writeFileSync(onnxPath, mutated);

    const verifyRes = await mgrGood.verifyModel(spec.id);
    assert.equal(verifyRes.ok, false);
    assert.match(verifyRes.error || "", /checksum|corrupt/i);

    const delRes = await mgrGood.deleteModel(spec.id);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.status.state, "not-installed");
    assert.equal(existsSync(join(dir, "Xenova", "whisper-tiny.en")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("VoiceDictationController: permission, capture, level metering, release on stop/cancel, and isolation from Live Interview", async () => {
  // 1. Live listening active blocks dictation immediately without opening mic
  const blocked = new VoiceDictationController({
    isLiveListeningActiveFn: () => true,
  });
  await assert.rejects(() => blocked.start(), /Live Interview audio capture is active/i);

  // 2. Permission denied surfaces plain-language error
  const denied = new VoiceDictationController({
    openMicFn: async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    },
  });
  await assert.rejects(() => denied.start(), /permission|denied|microphone/i);

  // 3. Mock WebAudio environment capturing PCM, releasing tracks & closing AudioContext cleanly
  const origAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  let trackStopped = 0;
  let ctxClosed = 0;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let getDisplayMediaCalled = false;

  try {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: {
          getDisplayMedia: async () => {
            getDisplayMediaCalled = true;
            throw new Error("Should not request display media");
          },
        },
      },
    });
    let processCb: ((e: { inputBuffer: { getChannelData: (n: number) => Float32Array } }) => void) | null = null;
    (globalThis as Record<string, unknown>).AudioContext = class FakeAudioContext {
      sampleRate = 16_000;
      state = "running";
      destination = {};
      async resume() {}
      createMediaStreamSource() {
        return { connect: () => {}, disconnect: () => {} };
      }
      createGain() {
        return { gain: { value: 0 }, connect: () => {}, disconnect: () => {} };
      }
      createScriptProcessor() {
        const node = {
          set onaudioprocess(fn: typeof processCb) {
            processCb = fn;
          },
          get onaudioprocess() {
            return processCb;
          },
          connect: () => {},
          disconnect: () => {},
        };
        return node;
      }
      async close() {
        ctxClosed += 1;
      }
    };

    const levels: number[] = [];
    const ctrl = new VoiceDictationController({
      onLevel: (lvl) => levels.push(lvl),
      openMicFn: async () =>
        ({
          getAudioTracks: () => [
            {
              onended: null,
              stop: () => {
                trackStopped += 1;
              },
            },
          ],
          getTracks: () => [
            {
              onended: null,
              stop: () => {
                trackStopped += 1;
              },
            },
          ],
        }) as unknown as MediaStream,
    });

    await ctrl.start();
    assert.equal(ctrl.isRecording(), true);
    assert.equal(getDisplayMediaCalled, false);

    // Feed 0.3s (4800 samples) of speech-like audio frame
    const speechFrame = new Float32Array(4800);
    speechFrame.fill(0.15);
    processCb?.({ inputBuffer: { getChannelData: () => speechFrame } });
    assert.ok(levels.some((l) => l > 0.1));

    const captured = ctrl.stop();
    assert.equal(ctrl.isRecording(), false);
    assert.equal(captured.length, 4800);
    assert.equal(trackStopped, 1);
    assert.equal(ctxClosed, 1);

    // Cancel discards audio cleanly
    await ctrl.start();
    processCb?.({ inputBuffer: { getChannelData: () => speechFrame } });
    ctrl.cancel();
    assert.equal(ctrl.isRecording(), false);
    assert.equal(trackStopped, 2);
    assert.equal(ctxClosed, 2);
  } finally {
    (globalThis as Record<string, unknown>).AudioContext = origAudioContext;
    if (origNavDesc) {
      Object.defineProperty(globalThis, "navigator", origNavDesc);
    }
  }
});

test("TTS helpers & TtsController: long Markdown preparation, chunking without truncation, Play/Pause/Resume/Stop/Replay, zero overlap & consent", async () => {
  const md = [
    "## Key Architectural Choices",
    "",
    "- Built a **crash-safe** pipeline with [verification](https://example.com).",
    "- Maintained `zero-downtime` deployments across regions.",
    "",
    "Here is a longer paragraph explaining latency budgets, queue isolation, and backpressure handling across distributed workers without dropping messages under load.",
  ].join("\n");

  const prepared = prepareTextForSpeech(md);
  assert.ok(!prepared.includes("##"));
  assert.ok(!prepared.includes("https://example.com"));
  assert.ok(prepared.includes("crash-safe"));
  assert.ok(prepared.includes("verification."));

  // Long answer > 4000 chars preserves all words across chunks without truncation
  const longText = Array.from({ length: 45 }, (_, i) => `Sentence number ${i + 1} explains system resilience clearly.`).join(" ");
  const chunks = splitSpeechChunks(longText, 180);
  assert.ok(chunks.length > 5);
  assert.ok(chunks.every((c) => c.length <= 185));
  assert.ok(chunks.join(" ").includes("Sentence number 1"));
  assert.ok(chunks.join(" ").includes("Sentence number 45"));

  // Controller tests with controllable system speech mock
  const spoken: string[] = [];
  let stopCalls = 0;
  let resolveCurrentChunk: ((res: { ok: boolean; cancelled?: boolean }) => void) | null = null;

  const controller = new TtsController({
    bridge: {
      getStatus: async () => ({ systemBackendAvailable: true }),
      stopSystem: () => {
        stopCalls += 1;
        if (resolveCurrentChunk) {
          const r = resolveCurrentChunk;
          resolveCurrentChunk = null;
          r({ ok: false, cancelled: true });
        }
      },
      speakChunk: (req) => {
        spoken.push(req.text);
        return new Promise((resolve) => {
          resolveCurrentChunk = resolve;
        });
      },
      synthesizeCloud: async () => ({ ok: false, error: "Not used in system test" }),
      cancelCloud: () => {},
    },
  });

  const settings = makeRendererSettings();
  const playPromise = controller.play("ans-1", "First sentence. Second sentence.", settings);
  assert.equal(controller.getSnapshot().activeId, "ans-1");
  assert.equal(controller.getSnapshot().status, "playing");

  // Pause & Resume
  await controller.pause();
  assert.equal(controller.getSnapshot().status, "paused");
  assert.ok(stopCalls >= 1);

  const resumePromise = controller.resume();
  assert.equal(controller.getSnapshot().status, "playing");

  // Starting another answer ("ans-2") stops "ans-1" with zero overlap
  const play2Promise = controller.play("ans-2", "Second answer starts immediately.", settings);
  assert.equal(controller.getSnapshot().activeId, "ans-2");

  // Complete chunk cleanly
  resolveCurrentChunk?.({ ok: true });
  await Promise.all([playPromise, resumePromise, play2Promise]);
  assert.equal(controller.getSnapshot().status, "idle");
  assert.ok(spoken.includes("Second answer starts immediately."));

  // Replay works cleanly
  const replayPromise = controller.replay("ans-2", "Second answer starts immediately.", settings);
  assert.equal(controller.getSnapshot().activeId, "ans-2");
  resolveCurrentChunk?.({ ok: true });
  await replayPromise;
  assert.equal(controller.getSnapshot().status, "idle");

  // Missing TTS engine produces actionable error
  const brokenController = new TtsController({
    bridge: {
      getStatus: async () => ({ systemBackendAvailable: false }),
      stopSystem: () => {},
      speakChunk: async () => ({ ok: false, error: "No local OS speech engine was found." }),
      synthesizeCloud: async () => ({ ok: false }),
      cancelCloud: () => {},
    },
  });
  await brokenController.play("ans-err", "Hello world.", settings);
  assert.equal(brokenController.getSnapshot().status, "error");
  assert.match(brokenController.getSnapshot().error || "", /no local os speech engine/i);
});

test("MainTtsService & External Consent: enforces OpenAI TTS external consent and validates Whisper/TTS IPC payloads", async () => {
  const career = createDefaultMasterProfile();
  career.contextSettings.allowExternalAiProcessing = false;

  const systemSettings = makeSettings({ tts: { ...DEFAULT_TTS_SETTINGS, provider: "system" } });
  const cloudSettings = makeSettings({
    apiKeys: { openai: "sk-test-openai-key-123456" },
    tts: { ...DEFAULT_TTS_SETTINGS, provider: "openai", voice: "alloy" },
  });

  assert.equal(evaluateCloudTtsExternalConsent(systemSettings, career).action, "allow");
  assert.equal(evaluateCloudTtsExternalConsent(cloudSettings, career).action, "block");
  assert.equal(
    evaluateCloudTtsExternalConsent(cloudSettings, career, { userConfirmedExternalSend: true }).action,
    "allow",
  );

  let fetchCalled = false;
  const ttsSvc = new MainTtsService({
    platform: "linux",
    findExecutableFn: () => null,
    fetchFn: async () => {
      fetchCalled = true;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    },
  });

  const blockedCloud = await ttsSvc.synthesizeCloudChunk(
    { requestId: "req-1", text: "Hello", model: "tts-1", voice: "alloy", rate: 1 },
    cloudSettings,
    career,
  );
  assert.equal(blockedCloud.ok, false);
  assert.equal(blockedCloud.errorCode, "consent-required");
  assert.equal(fetchCalled, false);

  const allowedCloud = await ttsSvc.synthesizeCloudChunk(
    {
      requestId: "req-2",
      text: "Hello",
      model: "tts-1",
      voice: "alloy",
      rate: 1,
      userConfirmedExternalSend: true,
    },
    cloudSettings,
    career,
  );
  assert.equal(allowedCloud.ok, true);
  assert.equal(fetchCalled, true);

  // IPC validation checks
  const patched = sanitizeSettingsPatch({
    tts: { enabled: false, provider: "openai", voice: "nova", rate: 4.5, autoRead: true },
  });
  assert.equal(patched.tts?.enabled, false);
  assert.equal(patched.tts?.provider, "openai");
  assert.equal(patched.tts?.voice, "nova");
  assert.equal(patched.tts?.rate, 2); // clamped max
  assert.equal(patched.tts?.autoRead, true);

  assert.equal(validateWhisperModelId("Xenova/whisper-tiny.en"), "Xenova/whisper-tiny.en");
  assert.equal(validateWhisperModelId("../../../etc/passwd"), null);
  assert.notEqual(
    validateLocalWhisperTranscribeRequest({
      model: "Xenova/whisper-tiny.en",
      language: "en",
      audio: new Uint8Array(16),
    }),
    null,
  );
  assert.equal(
    validateTtsSpeakChunkRequest({ requestId: "r1", text: "Hello", rate: 1.1 })?.text,
    "Hello",
  );
  assert.equal(
    validateTtsCloudSynthesizeRequest({
      requestId: "r2",
      text: "Hello",
      model: "tts-1",
      voice: "alloy",
      rate: 1.0,
    })?.voice,
    "alloy",
  );
});

test("Cloud STT: routes Groq, Deepgram, Fireworks, Gemini, and OpenAI cleanly with secret redaction, abort, and consent checks", async () => {
  const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]).buffer;
  const keys: Partial<Record<ApiKeyProvider, string>> = {
    groq: "gsk_test_secret_1234567890",
    deepgram: "dg_test_secret_1234567890",
    fireworks: "fw_test_secret_1234567890",
    gemini: "AIzaSyTestSecretKey1234567890",
    openai: "sk-proj-test_secret_1234567890",
  };
  const deps = {
    getApiKey: (k: ApiKeyProvider) => keys[k] || "",
    getAllSecrets: () => Object.values(keys).filter((v): v is string => Boolean(v)),
  };

  // Cross-provider model resolution safety
  assert.equal(resolveCloudSttModel("groq", "nova-3", STT_DEFAULT_MODELS.groq), "whisper-large-v3-turbo");
  assert.equal(resolveCloudSttModel("deepgram", "Xenova/whisper-tiny.en", STT_DEFAULT_MODELS.deepgram), "nova-3");
  assert.equal(resolveFireworksSttUrl("whisper-v3-turbo"), "https://audio-turbo.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions");
  assert.equal(resolveFireworksSttUrl("whisper-v3"), "https://audio-prod.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions");

  // 1. Groq (OpenAI multipart + Bearer)
  const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
  const groqRes = await executeCloudSttRequest(
    { provider: "groq", model: "whisper-large-v3-turbo", language: "en", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(JSON.stringify({ text: " Groq hello world " }), { status: 200 });
    },
  );
  assert.equal(groqRes.text, "Groq hello world");
  assert.equal(calls[0]?.url, "https://api.groq.com/openai/v1/audio/transcriptions");
  assert.equal(calls[0]?.headers.Authorization, `Bearer ${keys.groq}`);
  assert.ok(calls[0]?.body instanceof FormData);

  // 2. Deepgram (raw audio/wav + Token header + query params)
  const dgRes = await executeCloudSttRequest(
    { provider: "deepgram", model: "nova-3", language: "auto", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(
        JSON.stringify({
          results: { channels: [{ alternatives: [{ transcript: "Deepgram Nova three." }] }] },
        }),
        { status: 200 },
      );
    },
  );
  assert.equal(dgRes.text, "Deepgram Nova three.");
  assert.match(calls[1]?.url || "", /^https:\/\/api\.deepgram\.com\/v1\/listen\?/);
  assert.match(calls[1]?.url || "", /model=nova-3/);
  assert.match(calls[1]?.url || "", /detect_language=true/);
  assert.equal(calls[1]?.headers.Authorization, `Token ${keys.deepgram}`);
  assert.equal(calls[1]?.headers["Content-Type"], "audio/wav");

  // Deepgram explicit language param
  const dgLangRes = await executeCloudSttRequest(
    { provider: "deepgram", model: "nova-3", language: "en", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(
        JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "English check" }] }] } }),
        { status: 200 },
      );
    },
  );
  assert.equal(dgLangRes.text, "English check");
  assert.match(calls[2]?.url || "", /language=en/);

  // 3. Fireworks (turbo vs prod routing)
  const fwTurbo = await executeCloudSttRequest(
    { provider: "fireworks", model: "whisper-v3-turbo", language: "auto", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(JSON.stringify({ text: "Fireworks turbo" }), { status: 200 });
    },
  );
  assert.equal(fwTurbo.text, "Fireworks turbo");
  assert.equal(calls[3]?.url, "https://audio-turbo.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions");

  const fwProd = await executeCloudSttRequest(
    { provider: "fireworks", model: "whisper-v3", language: "auto", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(JSON.stringify({ text: "Fireworks v3" }), { status: 200 });
    },
  );
  assert.equal(fwProd.text, "Fireworks v3");
  assert.equal(calls[4]?.url, "https://audio-prod.us-virginia-1.direct.fireworks.ai/v1/audio/transcriptions");

  // 4. Google Gemini (x-goog-api-key header, never key in URL, inline_data base64)
  const gemRes = await executeCloudSttRequest(
    { provider: "gemini", model: "gemini-2.5-flash-lite", language: "en", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Gemini speech transcript." }] } }],
        }),
        { status: 200 },
      );
    },
  );
  assert.equal(gemRes.text, "Gemini speech transcript.");
  assert.equal(
    calls[5]?.url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent",
  );
  assert.ok(!calls[5]?.url.includes(keys.gemini!));
  assert.equal(calls[5]?.headers["x-goog-api-key"], keys.gemini);
  const gemPayload = JSON.parse(String(calls[5]?.body));
  assert.equal(gemPayload.contents[0].parts[1].inline_data.mime_type, "audio/wav");

  // 5. OpenAI default model & endpoint
  const oaRes = await executeCloudSttRequest(
    { provider: "openai", model: "gpt-4o-mini-transcribe", language: "auto", wav },
    deps,
    undefined,
    async (input, init) => {
      calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
      return new Response(JSON.stringify({ text: "OpenAI mini transcribe" }), { status: 200 });
    },
  );
  assert.equal(oaRes.text, "OpenAI mini transcribe");
  assert.equal(calls[6]?.url, "https://api.openai.com/v1/audio/transcriptions");

  // Error path: missing key & secret redaction on 401
  const missingKeyRes = await executeCloudSttRequest(
    { provider: "deepgram", model: "nova-3", language: "auto", wav },
    { getApiKey: () => "", getAllSecrets: () => [] },
  );
  assert.match(missingKeyRes.error || "", /Deepgram/i);

  const authFail = await executeCloudSttRequest(
    { provider: "deepgram", model: "nova-3", language: "auto", wav },
    deps,
    undefined,
    async () =>
      new Response(JSON.stringify({ err_msg: `Invalid key ${keys.deepgram}` }), { status: 401 }),
  );
  assert.ok(authFail.error);
  assert.ok(!authFail.error.includes(keys.deepgram!));
  assert.match(authFail.error, /Deepgram/i);

  // Cancellation via AbortSignal
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  const aborted = await executeCloudSttRequest(
    { provider: "groq", model: "whisper-large-v3-turbo", language: "auto", wav },
    deps,
    abortCtrl.signal,
  );
  assert.equal(aborted.cancelled, true);

  // Validation & consent enforcement across all 5 cloud providers
  for (const p of ["groq", "deepgram", "fireworks", "gemini", "openai"] as const) {
    assert.notEqual(
      validateSttRequest({ provider: p, model: STT_DEFAULT_MODELS[p], language: "auto", wav }),
      null,
    );
    const patchedStt = sanitizeSettingsPatch({ stt: { provider: p, model: STT_DEFAULT_MODELS[p] } });
    assert.equal(patchedStt.stt?.provider, p);
  }
  const restrictedCareer = createDefaultMasterProfile();
  restrictedCareer.contextSettings.allowExternalAiProcessing = false;
  assert.equal(
    evaluateCloudSttExternalConsent(
      makeSettings({ stt: { provider: "deepgram", model: "nova-3", language: "auto" } }),
      restrictedCareer,
    ).action,
    "block",
  );
});

test("System TTS voice parser & CLI args: parses all regional voices past 40 Afrikaans lines, detects espeak-ng robotic hint, and passes pitch/volume", async () => {
  // Reproduce the exact Ubuntu spd-say -L truncation bug (>50 Afrikaans +variants before English)
  const fakeSpdLines = [
    "                     NAME                 LANGUAGE                  VARIANT",
    "                Afrikaans                       af                     none",
    ...Array.from(
      { length: 55 },
      (_, i) => `          Afrikaans+Var${i}                       af                   Var${i}`,
    ),
    "        English (America)                    en-US                     none",
    "  English (Great Britain)                    en-GB                     none",
    "       English (Scotland)           en-GB-SCOTLAND                     none",
    "English (America)+Demonic                    en-US                  Demonic",
    "          French (France)                    fr-FR                     none",
  ].join("\n");

  const parsed = parseSpdSayVoicesOutput(fakeSpdLines, "basic");
  assert.ok(!parsed.some((v) => v.id.includes("+")), "Novelty +variant entries must be filtered");
  assert.equal(parsed[0]?.language, "en-US");
  assert.equal(parsed[0]?.languageLabel, "English (US)");
  assert.equal(parsed[1]?.language, "en-GB");
  assert.ok(parsed.some((v) => v.id === "English (Scotland)"));
  assert.ok(parsed.some((v) => v.id === "French (France)"));

  const spawnedCalls: Array<{ bin: string; args: string[] }> = [];
  const makeMockChild = (): ChildProcess => {
    const child = new EventEmitter() as unknown as ChildProcess;
    setTimeout(() => child.emit("close", 0, null), 5);
    return child;
  };

  const linuxSvc = new MainTtsService({
    platform: "linux",
    findExecutableFn: (name) => (name === "spd-say" ? "/usr/bin/spd-say" : null),
    execFileSyncFn: ((_bin: string, args: readonly string[]) => {
      if (args.includes("-O")) return "OUTPUT MODULES\nespeak-ng\n";
      if (args.includes("-L")) return fakeSpdLines;
      return "";
    }) as unknown as typeof import("node:child_process").execFileSync,
    spawnFn: ((bin: string, args: readonly string[]) => {
      spawnedCalls.push({ bin, args: [...args] });
      return makeMockChild();
    }) as unknown as typeof import("node:child_process").spawn,
  });

  assert.equal(linuxSvc.detectSystemQualityHint(), "robotic");
  const status = linuxSvc.getStatus(
    makeSettings({ tts: { ...DEFAULT_TTS_SETTINGS, provider: "system", voice: "DeletedVoice" } }),
    null,
  );
  assert.equal(status.systemQualityHint, "robotic");
  assert.match(status.voiceFallbackNotice || "", /DeletedVoice/);
  assert.equal(status.resolvedVoiceId, "English (America)");

  const spoke = await linuxSvc.speakSystemChunk({
    requestId: "sys-1",
    text: "Testing pitch and volume.",
    rate: 1.2,
    pitch: 1.15,
    volume: 0.8,
    voice: "English (Great Britain)",
  });
  assert.equal(spoke.ok, true);
  const spdCall = spawnedCalls.find((c) => c.args.includes("Testing pitch and volume."));
  assert.ok(spdCall);
  assert.equal(spdCall.args[spdCall.args.indexOf("-r") + 1], "20");
  assert.equal(spdCall.args[spdCall.args.indexOf("-p") + 1], "15");
  assert.equal(spdCall.args[spdCall.args.indexOf("-i") + 1], "-20");
  assert.equal(spdCall.args[spdCall.args.indexOf("-y") + 1], "English (Great Britain)");
});

test("Voice settings persistence, validation, and cloud TTS providers (Gemini PCM->WAV + Groq Orpheus + consent)", async () => {
  const patch = sanitizeSettingsPatch({
    tts: {
      enabled: true,
      provider: "kokoro",
      voice: "bm_george",
      model: KOKORO_MODEL_ID,
      rate: 1.15,
      pitch: 1.1,
      volume: 0.85,
      autoRead: false,
      autoReadVoiceReplies: true,
      autoSubmitOnPause: true,
      pauseSilenceMs: 2100,
    },
  });
  assert.equal(patch.tts?.provider, "kokoro");
  assert.equal(patch.tts?.voice, "bm_george");
  assert.equal(patch.tts?.rate, 1.15);
  assert.equal(patch.tts?.pitch, 1.1);
  assert.equal(patch.tts?.volume, 0.85);
  assert.equal(patch.tts?.autoReadVoiceReplies, true);
  assert.equal(patch.tts?.autoSubmitOnPause, true);
  assert.equal(patch.tts?.pauseSilenceMs, 2100);

  // Clamp out-of-range pitch, volume, pauseSilenceMs
  const clamped = sanitizeSettingsPatch({
    tts: { pitch: 9, volume: -2, pauseSilenceMs: 99999 },
  });
  assert.equal(clamped.tts?.pitch, 1.25);
  assert.equal(clamped.tts?.volume, 0.1);
  assert.equal(clamped.tts?.pauseSilenceMs, 4000);

  assert.equal(
    validateTtsKokoroSynthesizeRequest({ requestId: "k1", text: "Hello", voice: "af_heart", rate: 1.0 })?.voice,
    "af_heart",
  );
  assert.equal(
    validateTtsCloudSynthesizeRequest({
      requestId: "g1",
      provider: "gemini",
      text: "Hello Gemini",
      model: "gemini-2.5-flash-preview-tts",
      voice: "Kore",
      rate: 1.0,
    })?.provider,
    "gemini",
  );

  // Consent checks: system & kokoro are ALWAYS local; openai/gemini/groq enforce consent
  const restrictedCareer = createDefaultMasterProfile();
  restrictedCareer.contextSettings.allowExternalAiProcessing = false;
  assert.equal(
    evaluateCloudTtsExternalConsent(makeSettings({ tts: { ...DEFAULT_TTS_SETTINGS, provider: "kokoro" } }), restrictedCareer).action,
    "allow",
  );
  for (const cp of ["openai", "gemini", "groq"] as const) {
    assert.equal(
      evaluateCloudTtsExternalConsent(makeSettings({ tts: { ...DEFAULT_TTS_SETTINGS, provider: cp } }), restrictedCareer).action,
      "block",
    );
  }

  // Gemini TTS REST integration + raw 24 kHz PCM -> valid RIFF WAV wrapping + voice fallback
  const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const rawPcm = new Uint8Array(480);
  rawPcm.fill(0x22);
  const fakeWav = wrapPcm16MonoAsWav(rawPcm, 24_000);
  assert.equal(String.fromCharCode(...fakeWav.subarray(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...fakeWav.subarray(8, 12)), "WAVE");
  assert.equal(fakeWav.byteLength, 44 + 480);

  const svc = new MainTtsService({
    fetchFn: async (input, init) => {
      const url = String(input);
      calls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: "audio/L16;rate=24000",
                        data: Buffer.from(rawPcm).toString("base64"),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(fakeWav, { status: 200 });
    },
  });

  const allowedCareer = createDefaultMasterProfile();
  allowedCareer.contextSettings.allowExternalAiProcessing = true;

  const geminiRes = await svc.synthesizeCloudChunk(
    {
      requestId: "gem-1",
      provider: "gemini",
      text: "Hello from Gemini.",
      model: "gemini-2.5-flash-preview-tts",
      voice: "NonexistentVoice",
      rate: 1.0,
    },
    makeSettings({
      apiKeys: { gemini: "AIzaSyTestSecretKey99999999" },
      tts: { ...DEFAULT_TTS_SETTINGS, provider: "gemini" },
    }),
    allowedCareer,
  );
  assert.equal(geminiRes.ok, true);
  assert.equal(geminiRes.mimeType, "audio/wav");
  assert.equal(geminiRes.usedFallback, true);
  assert.equal(geminiRes.fallbackVoiceId, "Kore");
  assert.ok(geminiRes.audio && String.fromCharCode(...geminiRes.audio.subarray(0, 4)) === "RIFF");
  assert.ok(!calls[0]?.url.includes("AIzaSy"), "Gemini API key must never be placed in URL");
  assert.equal(calls[0]?.headers["x-goog-api-key"], "AIzaSyTestSecretKey99999999");

  const groqRes = await svc.synthesizeCloudChunk(
    {
      requestId: "groq-1",
      provider: "groq",
      text: "Hello from Groq Orpheus.",
      model: "canopylabs/orpheus-v1-english",
      voice: "troy",
      rate: 1.0,
    },
    makeSettings({
      apiKeys: { groq: "gsk_test_secret_99999999" },
      tts: { ...DEFAULT_TTS_SETTINGS, provider: "groq" },
    }),
    allowedCareer,
  );
  assert.equal(groqRes.ok, true);
  assert.equal(groqRes.mimeType, "audio/wav");
  assert.equal(calls[1]?.url, "https://api.groq.com/openai/v1/audio/speech");
  assert.match(calls[1]?.body || "", /"voice":"troy"/);
});

test("LocalKokoroManager: opt-in install progress, verify, offline WAV synthesis with fallback, and delete lifecycle", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-kokoro-mgr-test-"));
  try {
    const progressEvents: string[] = [];
    const manager = new LocalKokoroManager({
      getModelsRoot: () => dir,
      checkRuntimeFn: () => ({ available: true, detail: "Mock ONNX CPU runtime ready." }),
      runWorkerOpFn: async (op, _signal, onProgress) => {
        if (op.type === "install") {
          onProgress?.({ status: "progress", file: "onnx/model_quantized.onnx", progress: 45, loaded: 40_000_000, total: 92_000_000 });
          const modelDir = join(dir, "onnx-community", "Kokoro-82M-v1.0-ONNX");
          mkdirSync(join(modelDir, "onnx"), { recursive: true });
          writeFileSync(join(modelDir, "config.json"), '{"model_type":"istftnet"}');
          writeFileSync(join(modelDir, "tokenizer.json"), '{"version":"1.0","vocab":{}}');
          writeFileSync(join(modelDir, "onnx", "model_quantized.onnx"), Buffer.alloc(1024, 7));
          return { durationMs: 320 };
        }
        if (op.type === "smoke-test") {
          return { durationMs: 180 };
        }
        if (op.type === "synthesize") {
          const samples = new Float32Array(2400);
          for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin(i * 0.1);
          return { samples, sampleRate: 24_000, durationMs: 210 };
        }
        return {};
      },
    });

    assert.equal(manager.getStatus().state, "not-installed");
    const blockedBeforeInstall = await manager.synthesize({
      requestId: "k-before",
      text: "Hello",
      voice: "af_heart",
      rate: 1.0,
    });
    assert.equal(blockedBeforeInstall.ok, false);

    const installed = await manager.install((p) => progressEvents.push(p.state));
    assert.equal(installed.ok, true);
    assert.equal(installed.status.state, "ready");
    assert.ok(progressEvents.includes("downloading"));
    assert.ok(progressEvents.includes("ready"));

    const synth = await manager.synthesize({
      requestId: "k-ok",
      text: "Testing Kokoro voice.",
      voice: "invalid_voice_id",
      rate: 1.05,
    });
    assert.equal(synth.ok, true);
    assert.equal(synth.mimeType, "audio/wav");
    assert.equal(synth.usedFallback, true);
    assert.equal(synth.fallbackVoiceId, "af_heart");
    assert.ok(synth.audio && String.fromCharCode(...synth.audio.subarray(0, 4)) === "RIFF");

    const verified = await manager.verify();
    assert.equal(verified.ok, true);

    const deleted = manager.deleteModel();
    assert.equal(deleted.ok, true);
    assert.equal(manager.getStatus().state, "not-installed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TtsController: look-ahead chunk prefetching, per-voice preview, volume, fallback notices, session isolation & Markdown cleaning", async () => {
  const cleaned = prepareTextForSpeech(
    "### Summary 🚀\n\nVisit https://example.com/secret?a=1 and check <b>bold &amp; clean</b>.\n```ts\nconst x = 1;\nconst y = 2;\n```\n- First item\n- Second item",
  );
  assert.ok(!cleaned.includes("https://"));
  assert.ok(!cleaned.includes("<b>"));
  assert.ok(!cleaned.includes("🚀"));
  assert.ok(cleaned.includes("bold and clean"));
  assert.ok(cleaned.includes("Code example omitted from speech."));

  const synthRequests: string[] = [];
  const volumesSeen: number[] = [];
  const audioTriggers: Array<() => void> = [];
  const sampleWav = encodeFloat32MonoAsWav(new Float32Array(1200).fill(0.1), 24_000);

  const controller = new TtsController({
    bridge: {
      getStatus: async () => ({ systemBackendAvailable: true }),
      stopSystem: () => {},
      speakChunk: async () => ({ ok: true }),
      synthesizeCloud: async () => ({ ok: true, audio: sampleWav, mimeType: "audio/wav" }),
      cancelCloud: () => {},
      synthesizeKokoro: async (req) => {
        synthRequests.push(req.text);
        return {
          ok: true,
          audio: sampleWav,
          mimeType: "audio/wav",
          ...(req.voice === "missing_voice" ? { usedFallback: true, fallbackVoiceId: "af_heart" } : {}),
        };
      },
      cancelKokoro: () => {},
    },
    createAudio: () => {
      const fakeAudio = {
        volume: 1,
        paused: false,
        src: "",
        onended: null as (() => void) | null,
        onerror: null as (() => void) | null,
        pause() {
          this.paused = true;
        },
        play() {
          volumesSeen.push(this.volume);
          this.paused = false;
          audioTriggers.push(() => this.onended?.());
          return Promise.resolve();
        },
      };
      return fakeAudio as unknown as HTMLAudioElement;
    },
  });

  const kokoroSettings = makeRendererSettings({
    tts: { ...DEFAULT_TTS_SETTINGS, provider: "kokoro", voice: "af_heart", volume: 0.65 },
  });
  const twoChunksText = `${"A".repeat(140)}. ${"B".repeat(140)}.`;
  const playPromise = controller.play("chat:m1", twoChunksText, kokoroSettings, {
    sessionKey: "conversation:thread-1",
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(synthRequests.length, 2, "Chunk 2 must be prefetched while chunk 1 is playing");
  assert.equal(volumesSeen[0], 0.65, "Configured volume must be applied to audio element");

  controller.stopForSession("conversation:thread-1");
  await playPromise;
  assert.equal(controller.getSnapshot().status, "idle");

  const previewPromise = controller.previewVoice("kokoro", "bm_george", kokoroSettings);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(controller.getSnapshot().activeId, "preview:kokoro:bm_george");
  assert.equal(controller.getSnapshot().isPreview, true);
  await controller.previewVoice("kokoro", "bm_george", kokoroSettings);
  await previewPromise;
  assert.equal(controller.getSnapshot().status, "idle");
  assert.equal(kokoroSettings.tts.voice, "af_heart");

  const fallbackInfo = resolveVoiceWithFallback("kokoro", "missing_voice", KOKORO_TTS_VOICES);
  assert.equal(fallbackInfo.usedFallback, true);
  assert.equal(fallbackInfo.voiceId, "af_heart");
  assert.match(fallbackInfo.fallbackReason || "", /missing_voice/);
});

test("DictationSilenceDetector: adaptive noise floor, mid-sentence thinking pause reset, auto-submit once, and cancel reset", () => {
  const detector = new DictationSilenceDetector({
    baseThreshold: 0.015,
    pauseSilenceMs: 1800,
    minSpeechMs: 120,
    minUtteranceMs: 450,
  });

  let now = 1000;
  detector.reset(now);

  for (let i = 0; i < 10; i++) {
    now += 40;
    const s = detector.processFrame(0.004, now);
    assert.equal(s.state, "listening");
    assert.equal(s.shouldSubmit, false);
  }

  // Brief 80ms keyboard click ignored
  now += 40;
  assert.equal(detector.processFrame(0.08, now).state, "listening");
  now += 40;
  assert.equal(detector.processFrame(0.08, now).state, "listening");
  now += 40;
  assert.equal(detector.processFrame(0.004, now).state, "listening");

  // User speaks for 640ms -> enters "speaking"
  for (let i = 0; i < 16; i++) {
    now += 40;
    const s = detector.processFrame(0.09, now);
    assert.equal(s.shouldSubmit, false);
  }
  assert.equal(detector.getState(), "speaking");

  // Natural mid-sentence thinking pause (1000ms < 1800ms) -> waits without submitting
  let lastProgress = 0;
  for (let i = 0; i < 25; i++) {
    now += 40;
    const s = detector.processFrame(0.004, now);
    assert.equal(s.state, "waiting_pause");
    assert.equal(s.shouldSubmit, false);
    lastProgress = s.pauseProgress;
  }
  assert.ok(lastProgress > 0.45 && lastProgress < 0.7);

  // User resumes speaking -> silence timer & pauseProgress reset immediately
  now += 40;
  const resumed = detector.processFrame(0.085, now);
  assert.equal(resumed.state, "speaking");
  assert.equal(resumed.pauseProgress, 0);
  assert.equal(resumed.shouldSubmit, false);

  // User finishes sentence and pauses for full 1800ms -> submits EXACTLY ONCE
  let submitCount = 0;
  for (let i = 0; i < 60; i++) {
    now += 40;
    const s = detector.processFrame(0.003, now);
    if (s.shouldSubmit) submitCount += 1;
  }
  assert.equal(submitCount, 1, "Pause auto-submit must fire once and never duplicate");

  detector.reset(now + 100);
  assert.equal(detector.getState(), "listening");
  assert.equal(detector.getSpeechMs(), 0);
});
