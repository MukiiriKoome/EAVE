import test from "node:test";
import assert from "node:assert/strict";
import { Pipeline } from "../src/renderer/src/lib/pipeline";
import { useStore } from "../src/renderer/src/store";
import { shouldAcceptOverlaySync } from "../src/shared/sessionSync";
import { sanitizeSettingsPatch } from "../src/shared/ipcValidation";
import { createEmptyProfile } from "../src/shared/profile";
import {
  migrateWorkspaceSettings,
  resolveActiveWorkspace,
  resolveConversationPersona,
} from "../src/shared/workspace";
import { LLM_DEFAULT_MODELS, type RendererSettings, type Settings } from "../src/shared/types";

function makeBaseSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "ollama", model: LLM_DEFAULT_MODELS.ollama },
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
    appearance: { theme: "dark" },
    onboarding: { completed: true, skipped: false },
    ...overrides,
  };
}

function makeRendererSettings(overrides: Partial<RendererSettings> = {}): RendererSettings {
  const { apiKeys: _k, ...rest } = makeBaseSettings();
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

test("H4 regression: Pipeline.endSession preserves callbacks for subsequent sessions while app-shutdown silences them", () => {
  let seq = 1;
  const transcripts: string[] = [];
  const startedQuestions: string[] = [];
  const deltas: string[] = [];
  const doneEvents: { gen: number; ok: boolean }[] = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings(),
      onTranscript: (e) => transcripts.push(`${e.sessionGeneration}:${e.text}`),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: (meta) => startedQuestions.push(`${meta.sessionGeneration}:${meta.question}`),
      onAnswerDelta: (d, gen) => deltas.push(`${gen}:${d}`),
      onAnswerDone: (meta) => doneEvents.push({ gen: meta.sessionGeneration, ok: meta.succeeded }),
    },
    {
      createId: () => `id-${seq++}`,
      requestAnswer: (req, handlers) => {
        handlers.onToken(`Answer to ${req.focus}`);
        handlers.onDone();
        return () => undefined;
      },
    },
  );

  // Session 1
  assert.equal(pipeline.startManualSession(), true);
  assert.equal(pipeline.askManual("First question"), true);
  assert.equal(transcripts.length, 1);
  assert.equal(doneEvents.length, 1);

  // End Session 1 normally (e.g. workspace switch or End session)
  pipeline.endSession("end-session");

  // Session 2 on the same singleton Pipeline MUST still deliver all callbacks!
  assert.equal(pipeline.startManualSession(), true);
  assert.equal(pipeline.askManual("Second question"), true);
  assert.equal(transcripts.length, 2);
  assert.ok(transcripts[1].endsWith(":Second question"));
  assert.equal(startedQuestions.length, 2);
  assert.equal(deltas.length, 2);
  assert.ok(deltas[1].endsWith(":Answer to Second question"));
  assert.equal(doneEvents.length, 2);
  assert.equal(doneEvents[1].ok, true);

  // Also verify ended pipeline can re-hydrate a saved Conversation snapshot when switching back
  pipeline.endSession("end-session");
  assert.equal(pipeline.getSessionState(), "ended");
  const rehydrated = pipeline.hydrateSavedConversation({
    version: 1,
    updatedAt: Date.now(),
    persona: "meeting",
    transcript: [
      {
        id: "t-restored",
        speaker: "you",
        source: "manual",
        text: "Saved question",
        ts: Date.now(),
        final: true,
      },
    ],
    previousAnswers: [],
    lastQuestion: "Saved question",
    answer: "Saved answer",
  });
  assert.equal(rehydrated, true);
  assert.equal(pipeline.getSessionState(), "active");

  // Permanent app-shutdown silences callbacks
  pipeline.endSession("app-shutdown");
  assert.equal(pipeline.startManualSession(), true);
  assert.equal(pipeline.askManual("After shutdown"), true);
  assert.equal(transcripts.length, 2);
  assert.equal(deltas.length, 2);
  assert.equal(doneEvents.length, 2);
});

test("M19 regression: Pipeline answerSeq remains monotonic across endSession and blocks stale Session 1 chunks", () => {
  let seq = 1;
  let capturedSession1Handlers: { onToken: (d: string) => void; onDone: () => void } | null = null;
  let callCount = 0;
  const receivedDeltas: string[] = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings(),
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: (d, gen) => receivedDeltas.push(`${gen}:${d}`),
      onAnswerDone: () => undefined,
    },
    {
      createId: () => `id-${seq++}`,
      requestAnswer: (_req, handlers) => {
        callCount += 1;
        if (callCount === 1) {
          capturedSession1Handlers = handlers;
        } else {
          handlers.onToken("Fresh chunk");
          handlers.onDone();
        }
        return () => undefined;
      },
    },
  );

  assert.equal(pipeline.startManualSession(), true);
  assert.equal(pipeline.askManual("Stale request"), true);
  pipeline.endSession("end-session");

  // Start Session 2 and also send a question
  assert.equal(pipeline.startManualSession(), true);
  assert.equal(pipeline.askManual("Fresh request"), true);

  // Fire late tokens from Session 1 — must be rejected cleanly
  capturedSession1Handlers!.onToken("STALE_LEAK");
  capturedSession1Handlers!.onDone();

  assert.equal(
    receivedDeltas.some((d) => d.includes("STALE_LEAK")),
    false,
  );
  assert.equal(
    receivedDeltas.some((d) => d.includes("Fresh chunk")),
    true,
  );
});

test("M2 regression: shouldAcceptOverlaySync transitions cleanly from null -> session-1 -> session-2 while rejecting stale packets", () => {
  const basePayload = {
    listening: false,
    transcribing: false,
    status: "Ready",
    error: null,
    lastQuestion: "Q",
    answer: "A",
    answering: false,
    provider: "ollama",
    persona: "Meeting",
  };

  // Initial overlay mount has expectedSessionId = null and lastAcceptedGeneration = 0
  assert.equal(
    shouldAcceptOverlaySync(
      { ...basePayload, sessionId: "sess-1", sessionGeneration: 1, sessionState: "active" },
      0,
      null,
    ),
    true,
  );

  // Subsequent new session (gen 2, sess-2) must transition cleanly from sess-1 (gen 1)
  assert.equal(
    shouldAcceptOverlaySync(
      { ...basePayload, sessionId: "sess-2", sessionGeneration: 2, sessionState: "active" },
      1,
      "sess-1",
    ),
    true,
  );

  // Older generation packet from sess-1 rejected after gen 2 is bound
  assert.equal(
    shouldAcceptOverlaySync(
      { ...basePayload, sessionId: "sess-1", sessionGeneration: 1, sessionState: "active" },
      2,
      "sess-2",
    ),
    false,
  );

  // Equal generation packet from a different sessionId is rejected unless sessionState === "ended"
  assert.equal(
    shouldAcceptOverlaySync(
      { ...basePayload, sessionId: "sess-1", sessionGeneration: 2, sessionState: "active" },
      2,
      "sess-2",
    ),
    false,
  );
  assert.equal(
    shouldAcceptOverlaySync(
      { ...basePayload, sessionId: "sess-1", sessionGeneration: 2, sessionState: "ended" },
      2,
      "sess-2",
    ),
    true,
  );
});

test("H3 & M3 hardening: debounced auto-answer coalesces rapid turns, cancels on manual question, and rejects control-char-only input", async () => {
  let idSeq = 1;
  let onUtteranceCb: ((speaker: "you" | "them", samples: Float32Array) => void) | null = null;
  let sttTurn = 0;
  const requests: string[] = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings(),
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createId: () => `id-${idSeq++}`,
      autoAnswerDebounceMs: 35,
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        onUtteranceCb = opts.onUtterance;
        return {
          start: async () => undefined,
          stop: () => undefined,
        };
      },
      transcribeUtterance: async () => {
        sttTurn += 1;
        return sttTurn === 1 ? "How did you scale Redis?" : "And what about failover?";
      },
      requestAnswer: (req, handlers) => {
        requests.push(req.focus);
        handlers.onToken("ok");
        handlers.onDone();
        return () => undefined;
      },
    },
  );

  await pipeline.startSession({ withAudio: true });
  onUtteranceCb!("them", new Float32Array([0.1, 0.2]));
  onUtteranceCb!("them", new Float32Array([0.1, 0.2]));
  await new Promise((r) => setTimeout(r, 75));

  assert.equal(requests.length, 1);
  assert.equal(requests[0], "How did you scale Redis? And what about failover?");

  // Queue another auto-answer then immediately submit manual question before debounce fires
  sttTurn = 0;
  onUtteranceCb!("them", new Float32Array([0.1, 0.2]));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pipeline.askManual("Manual override question"), true);
  await new Promise((r) => setTimeout(r, 60));

  // Manual question fired once and cancelled the queued auto-answer
  assert.equal(requests.length, 2);
  assert.equal(requests[1], "Manual override question");

  // M3: Control-character-only input returns false without invoking LLM
  assert.equal(pipeline.askManual("\u0007\u001b\n   \u0008"), false);
  assert.equal(requests.length, 2);

  pipeline.endSession("app-shutdown");
});

test("L1 regression: useStore.endAnswer preserves activeFocusRole and activeFocusSource for Shorter/Regenerate", () => {
  useStore.getState().clearConversation();
  const gen = useStore.getState().sessionGeneration;
  useStore.getState().startAnswer({
    sessionId: "s-1",
    sessionGeneration: gen,
    question: "Explain Raft consensus",
    providerLabel: "Ollama",
    focusRole: "user",
    focusSource: "manual",
  });
  useStore.getState().appendAnswer("Raft elects a single leader per term.", gen);
  useStore.getState().endAnswer(gen);

  const state = useStore.getState();
  assert.equal(state.answering, false);
  assert.equal(state.activeFocusRole, "user");
  assert.equal(state.activeFocusSource, "manual");
});

test("Workspace settings migration & IPC sanitization preserve onboarding and migrate legacy personas safely", () => {
  // 1. Existing onboarded user with Meeting persona (pre-workspace)
  const migratedMeeting = migrateWorkspaceSettings(
    {
      onboarding: { completed: true, skipped: false },
      context: { persona: "coding" },
    },
    makeBaseSettings({
      onboarding: { completed: true, skipped: false },
      context: {
        role: "",
        resume: "",
        jobDescription: "",
        extraContext: "",
        persona: "coding",
        customSystemPrompt: "",
      },
    }),
  );
  assert.equal(migratedMeeting.onboarding?.completed, true);
  assert.equal(migratedMeeting.onboarding?.skipped, false);
  assert.deepEqual(migratedMeeting.workspace, {
    active: "conversation",
    lastConversationPersona: "coding",
    experienceChosen: true,
  });

  // 2. Existing onboarded user previously in Interview persona
  const migratedInterview = migrateWorkspaceSettings(
    {
      onboarding: { completed: true, skipped: false },
      context: { persona: "interview" },
    },
    makeBaseSettings({
      onboarding: { completed: true, skipped: false },
      context: {
        role: "",
        resume: "",
        jobDescription: "",
        extraContext: "",
        persona: "interview",
        customSystemPrompt: "",
      },
    }),
  );
  assert.deepEqual(migratedInterview.workspace, {
    active: "live-interview",
    lastConversationPersona: "meeting",
    experienceChosen: true,
  });

  // 3. Brand new user (no onboarding completed) keeps experienceChosen = false
  const freshUser = migrateWorkspaceSettings(
    null,
    makeBaseSettings({
      onboarding: { completed: false, skipped: false },
    }),
  );
  assert.deepEqual(freshUser.workspace, {
    active: "conversation",
    lastConversationPersona: "meeting",
    experienceChosen: false,
  });

  // 4. Helpers resolve cleanly
  assert.equal(resolveActiveWorkspace(migratedInterview), "live-interview");
  assert.equal(resolveConversationPersona(migratedInterview), "meeting");
  assert.equal(resolveActiveWorkspace(migratedMeeting), "conversation");
  assert.equal(resolveConversationPersona(migratedMeeting), "coding");

  // 5. IPC validation accepts valid workspace fields and rejects invalid ones
  const validPatch = sanitizeSettingsPatch({
    workspace: {
      active: "live-interview",
      lastConversationPersona: "sales",
      experienceChosen: true,
    },
  });
  assert.deepEqual(validPatch.workspace, {
    active: "live-interview",
    lastConversationPersona: "sales",
    experienceChosen: true,
  });

  const invalidPatch = sanitizeSettingsPatch({
    workspace: {
      active: "invalid-space",
      lastConversationPersona: "interview", // cannot be a non-interview conversation fallback
      experienceChosen: "yes",
    },
  });
  assert.equal(invalidPatch.workspace, undefined);
});
