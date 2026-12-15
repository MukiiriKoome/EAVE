import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isAllowedAppNavigationUrl,
  MAX_OVERLAY_DRAG_STEP_PX,
  validateCareerProfileSavePayload,
  validateOverlayDragDelta,
  validateSttRequest,
} from "../src/shared/ipcValidation";
import { clampOverlayBounds, type Rect } from "../src/shared/overlayBounds";
import {
  createDebouncedBoundsSaver,
  dispatchOverlayDragBy,
} from "../src/main/overlayBoundsPersistence";
import { safeSendToWebContents } from "../src/main/safeIpc";
import {
  createInMemoryHealthTracker,
  createProviderTestCoordinator,
  resolveOpenAiCompatibleTarget,
} from "../src/main/llm/providerService";
import { runCareerWorkflowWithTransport } from "../src/main/llm/careerLlm";
import {
  getCareerProfile,
  resetCareerProfile,
  saveCareerProfile,
  setCareerStorePathForTests,
} from "../src/main/careerStore";
import { createCloudSttCoordinator, resolveCloudSttModel } from "../src/main/stt/coordinator";
import {
  loadPersistedSettingsWithRecovery,
  MAX_SETTINGS_JSON_BYTES,
  writeSettingsAtomic,
} from "../src/main/settingsPersistence";
import { sanitizeRequestMetric } from "../src/shared/diagnostics";
import { CategorizedStreamError } from "../src/shared/feedback";
import { createDefaultMasterProfile, createEmptyCareerProfile } from "../src/shared/career";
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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

test("Stage 5 Integration: overlayDragBy validates sender, rejects bad inputs, clamps ±200px, and respects display bounds", () => {
  // Verify exact single listener registration in src/main/ipc.ts
  const ipcSource = readFileSync(join(process.cwd(), "src/main/ipc.ts"), "utf-8");
  const listenerMatches = ipcSource.match(/ipcMain\.on\(\s*IPC\.overlayDragBy/g) ?? [];
  assert.equal(listenerMatches.length, 1, "expected exactly one IPC.overlayDragBy listener");

  // Direct validator checks
  assert.equal(validateOverlayDragDelta("10", 0), null);
  assert.equal(validateOverlayDragDelta(NaN, 10), null);
  assert.equal(validateOverlayDragDelta(10, Infinity), null);
  assert.equal(validateOverlayDragDelta(0, 0), null);
  assert.equal(validateOverlayDragDelta(5000, 0), null);
  assert.equal(validateOverlayDragDelta(0, -5000), null);
  assert.deepEqual(validateOverlayDragDelta(350, -250), {
    dx: MAX_OVERLAY_DRAG_STEP_PX,
    dy: -MAX_OVERLAY_DRAG_STEP_PX,
  });
  assert.deepEqual(validateOverlayDragDelta(-10.4, 1.2), { dx: -10, dy: 1 });

  const applied: Array<{ dx: number; dy: number }> = [];
  const spy = (dx: number, dy: number): void => {
    applied.push({ dx, dy });
  };

  // Untrusted sender rejected even with valid deltas
  assert.equal(dispatchOverlayDragBy(false, [10, 0], spy), false);
  // Unexpected extra payload args rejected
  assert.equal(dispatchOverlayDragBy(true, [10, 0, "extra"], spy), false);
  assert.equal(dispatchOverlayDragBy(true, [10], spy), false);
  // Invalid/unreasonable deltas rejected
  assert.equal(dispatchOverlayDragBy(true, [NaN, 10], spy), false);
  assert.equal(dispatchOverlayDragBy(true, [9999, 0], spy), false);
  assert.equal(applied.length, 0);

  // Valid and clamped movements applied + bounded to display work area
  const workArea: Rect = { x: 0, y: 0, width: 1280, height: 720 };
  let bounds: Rect = { x: 1000, y: 40, width: 420, height: 500 };
  const moveWithClamp = (dx: number, dy: number): void => {
    applied.push({ dx, dy });
    bounds = clampOverlayBounds(
      { ...bounds, x: bounds.x + dx, y: bounds.y + dy },
      [workArea],
    );
  };

  assert.equal(dispatchOverlayDragBy(true, [450, -300], moveWithClamp), true);
  assert.deepEqual(applied[0], { dx: 200, dy: -200 });
  // Clamped horizontally so >= 120px stays inside 1280px workArea, and vertically >= 0
  assert.equal(bounds.x, 1160);
  assert.equal(bounds.y, 0);

  assert.equal(dispatchOverlayDragBy(true, [-10, 1], moveWithClamp), true);
  assert.deepEqual(applied[1], { dx: -10, dy: 1 });
  assert.equal(bounds.x, 1150);
  assert.equal(bounds.y, 1);
});

test("Stage 5 Integration: debounced overlay persistence coalesces rapid key repeats and flushes on close/quit", async () => {
  let latestX = 100;
  const writes: number[] = [];
  const saver = createDebouncedBoundsSaver(() => {
    writes.push(latestX);
  }, 35);

  // Rapid repeated arrow-key sequence -> immediate move (latestX updates), zero immediate writes
  for (let i = 1; i <= 10; i += 1) {
    latestX = 100 + i * 10;
    saver.schedule();
  }
  assert.equal(saver.hasPending(), true);
  assert.equal(writes.length, 0);

  // After debounce window settles -> exactly 1 write with the final position
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(saver.hasPending(), false);
  assert.deepEqual(writes, [200]);

  // Simulate closing window / quitting mid-burst -> explicit flush writes once immediately and cancels timer
  latestX = 240;
  saver.schedule();
  latestX = 260;
  saver.schedule();
  assert.equal(saver.hasPending(), true);
  saver.flush();
  assert.equal(saver.hasPending(), false);
  assert.deepEqual(writes, [200, 260]);

  // Waiting past timer delay must NOT trigger a duplicate write
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(writes, [200, 260]);

  // Cancel drops pending persistence cleanly (e.g. settings reset)
  latestX = 300;
  saver.schedule();
  saver.cancel();
  assert.equal(saver.hasPending(), false);
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(writes, [200, 260]);
});

test("DEF-03: career:save & careerStore reject malformed/null/oversized payloads without wiping saved data", () => {
  const dir = mkdtempSync(join(tmpdir(), "eave-def03-"));
  const filePath = join(dir, "career-profile.json");
  setCareerStorePathForTests(filePath);

  try {
    const initial = createEmptyCareerProfile();
    initial.identity.fullName = "Grace Hopper";
    initial.targetRoles = ["Distinguished Engineer"];
    const saved1 = saveCareerProfile(initial);
    const updated = { ...saved1, targetRoles: ["Distinguished Engineer", "Chief Architect"] };
    saveCareerProfile(updated);

    // Legitimate empty profile creation still passes strict IPC payload validation & resets intentionally
    const emptyValid = createEmptyCareerProfile();
    assert.equal(validateCareerProfileSavePayload(emptyValid).schemaVersion, 1);

    // Malformed / null / primitive / empty / wrong-type / unknown / oversized payloads fail closed at IPC boundary
    const badIpcInputs: unknown[] = [
      null,
      undefined,
      "not-an-object",
      123,
      [],
      {},
      { bogus: true },
      { ...saved1, schemaVersion: 99 },
      { ...saved1, identity: "broken" },
      { ...saved1, experience: "broken" },
      { ...saved1, contextSettings: [] },
      { ...saved1, extraUnknownField: "nope" },
      { ...saved1, notesBlob: undefined },
    ];
    for (const bad of badIpcInputs) {
      assert.throws(() => validateCareerProfileSavePayload(bad));
    }

    // Cyclic object fails fast without crashing
    const cyclic: Record<string, unknown> = { ...saved1 };
    cyclic.identity = { ...saved1.identity, loop: cyclic };
    assert.throws(() => validateCareerProfileSavePayload(cyclic));

    // Raw oversized (>8 MB) payload fails BEFORE expensive normalization
    const bloated = {
      ...saved1,
      summaries: [
        {
          id: "sum-big",
          label: "Huge",
          text: "x".repeat(8 * 1024 * 1024 + 64),
          provenance: {
            sourceType: "manual",
            sourceLabel: "Manual",
            addedAt: Date.now(),
            updatedAt: Date.now(),
            verification: "user-confirmed",
            includeInAiContext: true,
          },
        },
      ],
    };
    assert.throws(() => validateCareerProfileSavePayload(bloated));

    // Direct saveCareerProfile calls with null/empty/bad containers throw and preserve existing files
    for (const badDirect of [null, undefined, "oops", 42, [], {}, { wrongKey: 1 }, { experience: {} }]) {
      assert.throws(() => saveCareerProfile(badDirect as unknown as ReturnType<typeof createEmptyCareerProfile>));
    }

    setCareerStorePathForTests(null);
    setCareerStorePathForTests(filePath);
    const intact = getCareerProfile();
    assert.equal(intact.identity.fullName, "Grace Hopper");
    assert.deepEqual(intact.targetRoles, ["Distinguished Engineer", "Chief Architect"]);

    // Structurally invalid primary JSON on disk (e.g. "{}" or wrong types) triggers .bak recovery & avoids .bak overwrite
    writeFileSync(filePath, '{"experience":"corrupted"}', "utf-8");
    setCareerStorePathForTests(filePath);
    const recoveredFromBak = getCareerProfile();
    assert.equal(recoveredFromBak.identity.fullName, "Grace Hopper");
    assert.equal(existsSync(`${filePath}.corrupt`), true);

    // Hardened v2 MasterProfile IPC validation: valid v2 passes, unknown keys / invalid containers fail closed
    const validMaster = createDefaultMasterProfile();
    assert.equal(validateCareerProfileSavePayload(validMaster).schemaVersion, 2);
    for (const badV2 of [
      { ...validMaster, extraUnknownField: "nope" },
      { ...validMaster, cvDrafts: "broken" },
      { ...validMaster, updatedAt: -1 },
      { ...validMaster, contextSettings: [] },
    ]) {
      assert.throws(() => validateCareerProfileSavePayload(badV2));
    }

    // Valid intentional reset clears cleanly
    const cleared = resetCareerProfile();
    assert.equal(cleared.identity.fullName, "");
  } finally {
    setCareerStorePathForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("DEF-05: Gemini model discovery enforces timeout and abort handling on hung transport", async () => {
  const settings = makeBaseSettings({
    llm: { provider: "gemini", model: "gemini-2.5-flash" },
    apiKeys: { gemini: "AIzaSyValidTestKey1234567890" },
  });
  const coordinator = createProviderTestCoordinator();
  const tracker = createInMemoryHealthTracker(settings);

  const startedAt = Date.now();
  const result = await coordinator.listModels(settings, "gemini", true, {
    timeoutMs: 30,
    sink: tracker.sink,
    transport: {
      // Simulate SDK / socket hang that ignores signal completely
      listGeminiModels: () => new Promise(() => undefined),
    },
  });
  const elapsed = Date.now() - startedAt;

  assert.equal(result.provider, "gemini");
  assert.equal(result.status, "error");
  assert.equal(result.live, false);
  assert.ok(elapsed < 1_000, `Expected bounded timeout, took ${elapsed}ms`);
  assert.match(result.error ?? "", /took too long to respond|timed out/i);
  assert.equal(tracker.getHealth("gemini").lastModelDiscoveryStatus, "error");
});

test("DEF-06: Career workflow times out truly hung transports via Promise.race & preserves stream error category", async () => {
  const career = createEmptyCareerProfile();
  career.contextSettings.allowExternalAiProcessing = true;
  const settings = makeBaseSettings({
    llm: { provider: "groq", model: "llama-3.3-70b-versatile" },
    apiKeys: { groq: "gsk_testkey1234567890abcdef" },
  });

  // 1. Transport that NEVER settles (ignores AbortSignal) still rejects promptly at timeout
  const t0 = Date.now();
  const hungRes = await runCareerWorkflowWithTransport({
    settings,
    careerProfile: career,
    request: {
      requestId: "career-truly-hung",
      workflowId: "resume-tailor",
      jobDescriptionText: "Systems engineer",
    },
    callerSignal: new AbortController().signal,
    timeoutMs: 25,
    transport: () => new Promise(() => undefined),
  });
  assert.equal(hungRes.ok, false);
  if (!hungRes.ok) {
    assert.equal(hungRes.errorCode, "timeout");
    assert.equal(hungRes.errorCategory, "timeout");
  }
  assert.ok(Date.now() - t0 < 1_000);

  // 2. Pre-categorized stream error preserves category without double-wrapping
  const catRes = await runCareerWorkflowWithTransport({
    settings,
    careerProfile: career,
    request: {
      requestId: "career-rate-limit",
      workflowId: "resume-ats-optimizer",
      activeResumeMarkdown: "- Built backend APIs",
    },
    callerSignal: new AbortController().signal,
    transport: async () => {
      throw new CategorizedStreamError("Groq hit its rate limit.", "rate-limit");
    },
  });
  assert.equal(catRes.ok, false);
  if (!catRes.ok) {
    assert.equal(catRes.errorCategory, "rate-limit");
    assert.match(catRes.message, /Groq hit its rate limit/i);
  }

  // 3. RequestMetricRecord sanitizer preserves "career" and "summary" telemetry kinds without prompts
  const metric = sanitizeRequestMetric({
    id: "career-m1",
    kind: "career",
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    dispatchedAt: Date.now(),
    connectionSetupMs: null,
    timeToFirstByteMs: 120,
    timeToFirstTokenMs: 140,
    generationDurationMs: 320,
    totalDurationMs: 460,
    inputTokens: 100,
    outputTokens: 50,
    tokensPerSecond: 156.2,
    status: "success",
    errorCategory: null,
    errorMessage: null,
  });
  assert.equal(metric.kind, "career");
});

test("DEF-07: Cloud STT cancellation aborts pending requests cleanly and rejects stale session completions", async () => {
  // 1. Model validation rejects cross-provider presets & HF models
  assert.equal(resolveCloudSttModel("openai", "whisper-large-v3-turbo", "whisper-1"), "whisper-1");
  assert.equal(resolveCloudSttModel("groq", "whisper-1", "whisper-large-v3-turbo"), "whisper-large-v3-turbo");
  assert.equal(resolveCloudSttModel("openai", "Xenova/whisper-base", "whisper-1"), "whisper-1");
  assert.equal(resolveCloudSttModel("openai", "gpt-4o-transcribe", "whisper-1"), "gpt-4o-transcribe");

  // 2. IPC validator checks requestId & sessionGeneration bounds
  const wav = new Uint8Array([1, 2, 3, 4]).buffer;
  assert.ok(validateSttRequest({ provider: "groq", model: "whisper-large-v3-turbo", language: "en", wav, requestId: "r1", sessionGeneration: 2 }));
  assert.equal(validateSttRequest({ provider: "groq", model: "whisper-large-v3-turbo", language: "en", wav, requestId: "   " }), null);
  assert.equal(validateSttRequest({ provider: "groq", model: "whisper-large-v3-turbo", language: "en", wav, sessionGeneration: -1 }), null);

  // 3. Coordinator cancels in-flight cloud STT and blocks stale session generations
  let senderGen = 1;
  let abortedSignals = 0;
  let releaseDelayed: (() => void) | null = null;
  const coordinator = createCloudSttCoordinator({
    getSenderGeneration: () => senderGen,
    runTranscribe: (_req, signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          abortedSignals += 1;
          resolve({ text: "", cancelled: true, error: "Cancelled" });
        });
        releaseDelayed = () => resolve({ text: "late stale audio" });
      }),
  });

  // Stale generation before dispatch is dropped immediately
  const preStale = await coordinator.transcribe(
    7,
    { provider: "groq", model: "whisper-large-v3-turbo", language: "en", wav, requestId: "stt-old", sessionGeneration: 0 },
    () => true,
  );
  assert.equal(preStale.cancelled, true);

  // Pending request aborted on cancel(senderId, requestId)
  const pendingPromise = coordinator.transcribe(
    7,
    { provider: "groq", model: "whisper-large-v3-turbo", language: "en", wav, requestId: "stt-1", sessionGeneration: 1 },
    () => true,
  );
  assert.equal(coordinator.activeCount(), 1);
  assert.equal(coordinator.cancel(7, "stt-1"), 1);
  const cancelledRes = await pendingPromise;
  assert.equal(cancelledRes.cancelled, true);
  assert.equal(abortedSignals, 1);
  assert.equal(coordinator.activeCount(), 0);

  // Session invalidation aborts active upload even if transport resolves late with text
  const pendingGenPromise = coordinator.transcribe(
    7,
    { provider: "openai", model: "whisper-1", language: "en", wav, requestId: "stt-2", sessionGeneration: 1 },
    () => true,
  );
  senderGen = 2;
  assert.equal(coordinator.invalidateSender(7), 1);
  releaseDelayed?.();
  const invRes = await pendingGenPromise;
  assert.equal(invRes.cancelled, true);
  assert.notEqual(invRes.text, "late stale audio");

  // 4. Pipeline forwards AbortSignal + requestId/sessionGeneration & tracks pause/resume accurately
  let fakeEngineOpts: { onUtterance: (spk: "them", s: Float32Array) => void } | null = null;
  const transcripts: string[] = [];
  let abortedInPipeline = false;
  let resolveSlowStt: ((v: string) => void) | null = null;
  let callIdx = 0;

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings(),
      onTranscript: (t) => transcripts.push(t.text),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createAudioEngine: (opts) => {
        fakeEngineOpts = opts as { onUtterance: (spk: "them", s: Float32Array) => void };
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: (_s, _spk, _samples, signal, meta) => {
        callIdx += 1;
        assert.ok(meta?.requestId);
        assert.equal(meta?.sessionGeneration, 1);
        if (callIdx === 1) {
          return new Promise<string>((resolve) => {
            signal?.addEventListener("abort", () => {
              abortedInPipeline = true;
            });
            resolveSlowStt = resolve;
          });
        }
        return Promise.resolve("Fresh utterance after resume");
      },
      requestAnswer: () => () => undefined,
    },
  );

  await pipeline.startSession({ withAudio: true });
  fakeEngineOpts!.onUtterance("them", new Float32Array([0.1, 0.2]));
  // User pauses mid-cloud-STT -> must abort in-flight request
  pipeline.pauseListening();
  assert.equal(abortedInPipeline, true);
  resolveSlowStt?.("Old pre-pause text");
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(transcripts, []);

  // Resuming within same session works cleanly and ignores aborted pre-pause text
  await pipeline.resumeListening();
  fakeEngineOpts!.onUtterance("them", new Float32Array([0.1, 0.2]));
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(transcripts, ["Fresh utterance after resume"]);
});

test("DEF-08: settingsPersistence enforces 0600 modes, validates legacy migration, bounds file size, and shields .bak", () => {
  const root = mkdtempSync(join(tmpdir(), "eave-def08-"));
  try {
    const legacyDir = join(root, "keet");
    const targetDir = join(root, "Eave");
    const legacyFile = join(legacyDir, "settings.json");
    const targetFile = join(targetDir, "settings.json");

    // 1. Legacy migration from world-readable 0644 file produces 0600 file and strips prototype keys
    writeSettingsAtomic(legacyFile, { llm: { provider: "groq" } });
    writeFileSync(
      legacyFile,
      '{"llm":{"provider":"groq","model":"llama-3.3-70b-versatile"},"apiKeys":{"groq":"gsk_legacy_key_123456"},"__proto__":{"polluted":true}}',
      { encoding: "utf-8", mode: 0o644 },
    );
    chmodSync(legacyFile, 0o644);

    const migratedLoad = loadPersistedSettingsWithRecovery(targetFile, [legacyFile]);
    assert.equal(migratedLoad.migratedLegacy, true);
    assert.equal((migratedLoad.raw?.llm as { provider?: string })?.provider, "groq");
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    if (process.platform !== "win32") {
      assert.equal(statSync(targetFile).mode & 0o777, 0o600);
    }

    // 2. Subsequent write refreshes .bak with 0600 permissions
    writeSettingsAtomic(targetFile, { llm: { provider: "openai", model: "gpt-4o" } });
    if (process.platform !== "win32") {
      assert.equal(statSync(`${targetFile}.bak`).mode & 0o777, 0o600);
    }

    // 3. Corrupt primary -> snapshot .corrupt (0600) + recover .bak + next write does NOT overwrite good .bak
    writeFileSync(targetFile, "{CORRUPT_SETTINGS_JSON", { encoding: "utf-8", mode: 0o644 });
    const recoveredLoad = loadPersistedSettingsWithRecovery(targetFile, []);
    assert.equal(recoveredLoad.hadCorruptPrimary, true);
    assert.equal(recoveredLoad.recoveredFromBackup, true);
    assert.equal((recoveredLoad.raw?.llm as { provider?: string })?.provider, "groq");
    assert.equal(existsSync(`${targetFile}.corrupt`), true);
    if (process.platform !== "win32") {
      assert.equal(statSync(`${targetFile}.corrupt`).mode & 0o777, 0o600);
    }

    // Writing new valid settings over a corrupted primary leaves the last valid `.bak` intact
    writeSettingsAtomic(targetFile, { llm: { provider: "anthropic" } });
    const bakContent = JSON.parse(readFileSync(`${targetFile}.bak`, "utf-8")) as {
      llm?: { provider?: string };
    };
    assert.equal(bakContent.llm?.provider, "groq");

    // 4. Oversized (> 2 MB) settings.json is ignored safely rather than causing unbounded parse
    const hugeTarget = join(root, "huge", "settings.json");
    writeSettingsAtomic(hugeTarget, { llm: { provider: "anthropic" } });
    writeFileSync(hugeTarget, "x".repeat(MAX_SETTINGS_JSON_BYTES + 1024), "utf-8");
    const hugeLoad = loadPersistedSettingsWithRecovery(hugeTarget, []);
    assert.equal(hugeLoad.hadCorruptPrimary, true);
    assert.equal(hugeLoad.raw, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
