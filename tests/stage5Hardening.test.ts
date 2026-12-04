import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAllowedAppNavigationUrl } from "../src/shared/ipcValidation";
import { safeSendToWebContents } from "../src/main/safeIpc";
import { resolveOpenAiCompatibleTarget } from "../src/main/llm/providerService";
import { runCareerWorkflowWithTransport } from "../src/main/llm/careerLlm";
import {
  getCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import { createEmptyCareerProfile } from "../src/shared/career";
import { createEmptyProfile } from "../src/shared/profile";
import { AudioEngine } from "../src/renderer/src/lib/audio";
import { MAX_INFLIGHT_TRANSCRIPTIONS, Pipeline } from "../src/renderer/src/lib/pipeline";
import { LLM_DEFAULT_MODELS, type RendererSettings, type Settings } from "../src/shared/types";

function makeBaseSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "openai-compatible", model: "llama-3.3-70b" },
    apiKeys: {},
    endpoints: {
      ollamaBaseUrl: "http://localhost:11434",
      openaiCompatibleBaseUrl: "https://custom.endpoint.invalid/v1",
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
    ...overrides,
  };
}

function makeRendererSettings(): RendererSettings {
  const base = makeBaseSettings({ llm: { provider: "anthropic", model: LLM_DEFAULT_MODELS.anthropic } });
  const { apiKeys: _k, ...rest } = base;
  return {
    ...rest,
    stt: { provider: "groq", model: "whisper-large-v3-turbo", language: "auto" },
    apiKeyStatus: {
      anthropic: { configured: true, hint: "••••1234" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: true, hint: "••••5678" },
      fireworks: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };
}

test("Stage 5: isAllowedAppNavigationUrl restricts navigation to Eave renderer origins", () => {
  const prodOpts = {
    isDev: false,
    allowedFileRoot: "file:///opt/eave/resources/app.asar/out/renderer/",
  };

  assert.equal(
    isAllowedAppNavigationUrl("file:///opt/eave/resources/app.asar/out/renderer/control.html", prodOpts),
    true,
  );
  assert.equal(
    isAllowedAppNavigationUrl("file:///opt/eave/resources/app.asar/out/renderer/overlay.html?v=1#top", prodOpts),
    true,
  );
  assert.equal(isAllowedAppNavigationUrl("file:///etc/passwd", prodOpts), false);
  assert.equal(
    isAllowedAppNavigationUrl("file:///opt/eave/resources/app.asar/out/renderer/../main/index.js", prodOpts),
    false,
  );
  assert.equal(
    isAllowedAppNavigationUrl("file:///opt/eave/resources/app.asar/out/renderer/%2e%2e/control.html", prodOpts),
    false,
  );
  assert.equal(isAllowedAppNavigationUrl("https://evil.example.com/", prodOpts), false);
  assert.equal(isAllowedAppNavigationUrl("javascript:alert(1)", prodOpts), false);
  assert.equal(isAllowedAppNavigationUrl("data:text/html,<script>alert(1)</script>", prodOpts), false);

  const devOpts = {
    isDev: true,
    devOrigin: "http://localhost:5173",
    allowedFileRoot: "file:///opt/eave/out/renderer/",
  };
  assert.equal(isAllowedAppNavigationUrl("http://localhost:5173/control.html", devOpts), true);
  assert.equal(isAllowedAppNavigationUrl("http://localhost:9999/control.html", devOpts), false);
  assert.equal(isAllowedAppNavigationUrl("https://evil.example.com/control.html", devOpts), false);
});

test("Stage 5: safeSendToWebContents handles destroyed, crashed, disposed, and throwing WebContents", () => {
  assert.equal(safeSendToWebContents(null, "ch"), false);
  assert.equal(safeSendToWebContents(undefined, "ch"), false);

  let sent = 0;
  assert.equal(
    safeSendToWebContents(
      {
        isDestroyed: () => true,
        mainFrame: {},
        send: () => {
          sent += 1;
        },
      },
      "ch",
    ),
    false,
  );
  assert.equal(
    safeSendToWebContents(
      {
        isDestroyed: () => false,
        isCrashed: () => true,
        mainFrame: {},
        send: () => {
          sent += 1;
        },
      },
      "ch",
    ),
    false,
  );
  assert.equal(
    safeSendToWebContents(
      {
        isDestroyed: () => false,
        mainFrame: null,
        send: () => {
          sent += 1;
        },
      },
      "ch",
    ),
    false,
  );
  assert.equal(
    safeSendToWebContents(
      {
        isDestroyed: () => false,
        mainFrame: {},
        send: () => {
          throw new Error("Render frame was disposed before WebFrameMain could be accessed");
        },
      },
      "ch",
    ),
    false,
  );
  assert.equal(sent, 0);

  const delivered: Array<{ ch: string; arg: unknown }> = [];
  assert.equal(
    safeSendToWebContents(
      {
        isDestroyed: () => false,
        isCrashed: () => false,
        mainFrame: {},
        send: (ch, arg) => {
          delivered.push({ ch, arg });
        },
      },
      "eave:ping",
      42,
    ),
    true,
  );
  assert.deepEqual(delivered, [{ ch: "eave:ping", arg: 42 }]);
});

test("Stage 5: resolveOpenAiCompatibleTarget never leaks OpenAI API keys to custom endpoints", () => {
  const settingsWithOnlyOpenAi = makeBaseSettings({
    apiKeys: {
      openai: "sk-real-openai-secret-1234567890",
      "openai-compatible": "",
    },
  });

  const customTarget = resolveOpenAiCompatibleTarget(
    settingsWithOnlyOpenAi,
    "openai-compatible",
    "llama-3.3-70b",
  );
  assert.equal(customTarget.baseURL, "https://custom.endpoint.invalid/v1");
  assert.equal(customTarget.apiKey, "none");
  assert.notEqual(customTarget.apiKey, "sk-real-openai-secret-1234567890");

  const openaiTarget = resolveOpenAiCompatibleTarget(settingsWithOnlyOpenAi, "openai", "gpt-4.1");
  assert.equal(openaiTarget.apiKey, "sk-real-openai-secret-1234567890");

  const settingsWithCustomKey = makeBaseSettings({
    apiKeys: {
      openai: "sk-real-openai-secret-1234567890",
      "openai-compatible": "sk-custom-only-key",
    },
  });
  const explicitCustomTarget = resolveOpenAiCompatibleTarget(
    settingsWithCustomKey,
    "openai-compatible",
    "llama-3.3-70b",
  );
  assert.equal(explicitCustomTarget.apiKey, "sk-custom-only-key");
});

test("Stage 5: runCareerWorkflowWithTransport fails with timeout if transport ignores AbortSignal and resolves late", async () => {
  const profile = createEmptyCareerProfile();
  profile.contextSettings.allowExternalAiProcessing = true;
  const settings = makeBaseSettings({
    llm: { provider: "openai", model: "gpt-4.1" },
    apiKeys: { openai: "sk-proj-testkey1234567890" },
  });

  const ac = new AbortController();
  const res = await runCareerWorkflowWithTransport({
    settings,
    careerProfile: profile,
    request: {
      requestId: "timeout-late-resolve",
      workflowId: "resume-tailor",
      jobDescriptionText: "Backend role",
    },
    callerSignal: ac.signal,
    timeoutMs: 25,
    transport: async () => {
      await new Promise((r) => setTimeout(r, 70));
      return { text: "## Tailored Resume\nStill resolved late", inputTokens: 10, outputTokens: 10 };
    },
  });

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.errorCode, "timeout");
    assert.equal(res.errorCategory, "timeout");
  }
});

test("Stage 5: careerStore preserves corrupt snapshot and avoids clobbering valid .bak", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-career-stage5-"));
  const file = join(dir, "career-profile.json");
  try {
    setCareerStorePathForTests(file);
    const initial = createEmptyCareerProfile();
    initial.identity.fullName = "First Name";
    saveCareerProfile(initial);

    const second = getCareerProfile();
    second.identity.fullName = "Backed Up Name";
    saveCareerProfile(second);

    // Corrupt primary JSON
    writeFileSync(file, "{not-valid-json", "utf-8");
    setCareerStorePathForTests(file); // clear in-memory cache

    const recovered = getCareerProfile();
    assert.equal(recovered.identity.fullName, "First Name");
    assert.equal(existsSync(`${file}.corrupt`), true);
    assert.equal(readFileSync(`${file}.corrupt`, "utf-8"), "{not-valid-json");

    // Verify saving again after corruption still keeps valid JSON in `.bak`
    writeFileSync(file, "{corrupt-again", "utf-8");
    recovered.identity.fullName = "Third Name";
    saveCareerProfile(recovered);
    const bakParsed = JSON.parse(readFileSync(`${file}.bak`, "utf-8")) as {
      identity?: { fullName?: string };
    };
    assert.equal(bakParsed.identity?.fullName, "First Name");
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Stage 5: AudioEngine stops asynchronously resolved MediaStream tracks when stop() races start()", async () => {
  const origAudioContext = globalThis.AudioContext;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  let trackStops = 0;
  let resolveGums: ((stream: MediaStream) => void) | null = null;
  const fakeTrack = {
    onended: null as (() => void) | null,
    readyState: "live",
    stop: () => {
      trackStops += 1;
      fakeTrack.readyState = "ended";
    },
  };
  const fakeStream = {
    getAudioTracks: () => [fakeTrack],
    getVideoTracks: () => [],
    getTracks: () => [fakeTrack],
  } as unknown as MediaStream;

  class FakeAudioContext {
    sampleRate = 48000;
    state = "running" as AudioContextState;
    onstatechange: (() => void) | null = null;
    destination = {};
    resume = async (): Promise<void> => undefined;
    close = async (): Promise<void> => undefined;
    createMediaStreamSource = () => ({ connect: () => undefined, disconnect: () => undefined });
    createScriptProcessor = () => ({
      onaudioprocess: null,
      connect: () => undefined,
      disconnect: () => undefined,
    });
    createGain = () => ({
      gain: { value: 1 },
      connect: () => undefined,
      disconnect: () => undefined,
    });
  }

  try {
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext =
      FakeAudioContext as unknown as typeof AudioContext;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: () =>
            new Promise<MediaStream>((resolve) => {
              resolveGums = resolve;
            }),
        },
      },
    });

    const engine = new AudioEngine({
      micEnabled: true,
      systemEnabled: false,
      vadThreshold: 0.015,
      silenceMs: 900,
      onUtterance: () => undefined,
    });

    const startPromise = engine.start();
    // Wait a microtask so start() reaches await openMicrophoneStream()
    await new Promise((r) => setTimeout(r, 10));
    engine.stop();
    // Resolve getUserMedia after stop() already ran
    assert.ok(resolveGums, "getUserMedia should have been invoked");
    resolveGums!(fakeStream);
    await startPromise;

    assert.equal(trackStops, 1, "asynchronously resolved mic track must be stopped immediately");
  } finally {
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext = origAudioContext;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, "navigator", origNavigatorDesc);
    } else {
      delete (globalThis as unknown as Record<string, unknown>).navigator;
    }
  }
});

test("Stage 5: Pipeline bounds concurrent live transcriptions and forwards AbortSignal", async () => {
  const settings = makeRendererSettings();
  let capturedOnUtterance: ((speaker: "you" | "them", samples: Float32Array) => void) | null = null;
  let inFlight = 0;
  let maxInFlight = 0;
  let sawSignalCount = 0;
  const resolvers: Array<() => void> = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => settings,
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createAudioEngine: (opts) => {
        capturedOnUtterance = opts.onUtterance;
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: (_s, _speaker, _samples, signal) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (signal instanceof AbortSignal) sawSignalCount += 1;
        return new Promise<string>((resolve) => {
          resolvers.push(() => {
            inFlight -= 1;
            resolve("Hello world");
          });
        });
      },
    },
  );

  await pipeline.startSession({ withAudio: true });
  assert.ok(capturedOnUtterance);

  // Burst 6 utterances simultaneously -> cap should hold concurrency at MAX_INFLIGHT_TRANSCRIPTIONS (3)
  for (let i = 0; i < 6; i += 1) {
    capturedOnUtterance!("you", new Float32Array(1600));
  }
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(maxInFlight, MAX_INFLIGHT_TRANSCRIPTIONS);
  assert.equal(sawSignalCount, MAX_INFLIGHT_TRANSCRIPTIONS);
  assert.equal(pipeline.getSessionSnapshot().diagnostics.rejectedStaleResults, 3);

  resolvers.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 15));
  pipeline.endSession("user-ended");
});
