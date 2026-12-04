import test from "node:test";
import assert from "node:assert/strict";
import { parseInlineTokens, parseMarkdownBlocks, renderMarkdown } from "../src/renderer/src/lib/md";
import { useStore } from "../src/renderer/src/store";
import { looksLikeQuestion } from "../src/renderer/src/lib/questions";
import { concatFloat32, encodeWav16, resampleTo16k, rms } from "../src/renderer/src/lib/audioUtils";
import { sanitizeTranscriptText } from "../src/renderer/src/lib/pipeline";
import {
  formatProviderLabel,
  isAiReady,
  shouldAutoOpenOnboarding,
} from "../src/renderer/src/lib/readiness";
import { VadSegmenter, type VadSegment } from "../src/renderer/src/lib/vad";
import { buildPrompt } from "../src/main/llm/prompt";
import { detectPlatformCapabilities } from "../src/main/platform";
import {
  classifyAudioError,
  formatAudioFeedback,
  formatProviderError,
  formatSttError,
  redactSecrets,
  sanitizeErrorText,
  validateApiKey,
  validateCustomPrompt,
  validateEndpointUrl,
  validateModelId,
} from "../src/shared/feedback";
import { feedback, useFeedbackStore } from "../src/renderer/src/lib/feedbackService";
import { clampOverlayBounds } from "../src/shared/overlayBounds";
import type { LlmProviderId, PersonaId, RendererSettings, Settings } from "../src/shared/types";

function makeSettings(persona: PersonaId = "interview"): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "anthropic", model: "claude-sonnet-4-5-20250929" },
    apiKeys: {},
    endpoints: { ollamaBaseUrl: "http://localhost:11434", openaiCompatibleBaseUrl: "" },
    context: {
      role: "Full-Stack Developer",
      resume: "Built M-Pesa payment integrations in Node.js",
      jobDescription: "Looking for TypeScript + React engineer",
      extraContext: "Keep examples practical",
      persona,
      customSystemPrompt: "",
    },
    behavior: {
      autoAnswer: true,
      autoAnswerQuestionsOnly: true,
      answerStyle: "concise",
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
  };
}

test("renderMarkdown escapes HTML and formats headings, bold, italics, lists, and code", () => {
  const md = [
    "## Summary",
    "Use **clear** and *simple* `code` <script>alert(1)</script>",
    "- First item",
    "- Second item",
    "1. Step one",
    "```ts",
    "const x = 1 < 2;",
    "```",
  ].join("\n");

  const html = renderMarkdown(md);
  assert.ok(!html.includes("<script>"), "raw HTML tags must be escaped");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("<h2>Summary</h2>"));
  assert.ok(html.includes("<strong>clear</strong>"));
  assert.ok(html.includes("<em>simple</em>"));
  assert.ok(html.includes("<code>code</code>"));
  assert.ok(html.includes("<ul><li>First item</li><li>Second item</li></ul>"));
  assert.ok(html.includes("<ol><li>Step one</li></ol>"));
  assert.ok(html.includes("<pre><code>const x = 1 &lt; 2;\n</code></pre>"));
});

test("looksLikeQuestion detects questions and prompts accurately", () => {
  assert.equal(looksLikeQuestion("Can you explain how Redis works?"), true);
  assert.equal(looksLikeQuestion("Tell me about a time you fixed a tough bug"), true);
  assert.equal(looksLikeQuestion("Implement a rate limiter"), true);
  assert.equal(looksLikeQuestion("Okay, sounds good."), false);
  assert.equal(looksLikeQuestion("   "), false);
});

test("audioUtils computes RMS, concatenates, resamples to 16k, and encodes valid WAV", () => {
  const a = new Float32Array([0.5, -0.5]);
  const b = new Float32Array([0.5, -0.5]);
  const merged = concatFloat32([a, b]);
  assert.equal(merged.length, 4);
  assert.ok(Math.abs(rms(merged) - 0.5) < 1e-6);

  const samples48k = new Float32Array(480);
  const resampled = resampleTo16k(samples48k, 48000);
  assert.equal(resampled.length, 160);

  const wav = encodeWav16(new Float32Array([0, 0.5, -0.5, 1, -1]), 16000);
  const view = new DataView(wav);
  const riff = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  const wave = String.fromCharCode(
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11),
  );
  assert.equal(riff, "RIFF");
  assert.equal(wave, "WAVE");
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(wav.byteLength, 44 + 5 * 2);
});

test("buildPrompt injects persona, resume, JD, and recent history", () => {
  const { system, user } = buildPrompt(makeSettings("interview"), {
    requestId: "1",
    history: [{ speaker: "them", text: "Tell me about your payments work." }],
    focus: "How do you handle idempotency in M-Pesa callbacks?",
  });

  assert.ok(system.includes("Full-Stack Developer"));
  assert.ok(system.includes("M-Pesa payment integrations"));
  assert.ok(system.includes("TypeScript + React engineer"));
  assert.ok(user.includes("How do you handle idempotency in M-Pesa callbacks?"));
});

test("conversation modes produce meaningfully distinct prompts and formats", () => {
  const req = {
    requestId: "mode-test",
    history: [],
    focus: "Why should we choose this approach?",
  };
  const modes: PersonaId[] = ["interview", "meeting", "sales", "coding", "lecture", "custom"];
  const systems = new Map<PersonaId, string>();
  const users = new Map<PersonaId, string>();

  for (const mode of modes) {
    const out = buildPrompt(makeSettings(mode), req);
    systems.set(mode, out.system);
    users.set(mode, out.user);
  }

  // Every mode must have a unique system prompt.
  assert.equal(new Set(systems.values()).size, modes.length);
  assert.ok(systems.get("interview")!.includes("interview companion"));
  assert.ok(systems.get("meeting")!.includes("decision"));
  assert.ok(systems.get("sales")!.includes("objection"));
  assert.ok(systems.get("coding")!.includes("Time and Space complexity"));
  assert.ok(systems.get("lecture")!.includes("lecture"));
  // Empty custom mode must still have a valid non-empty role fallback.
  assert.ok(systems.get("custom")!.includes("conversation companion"));

  // Custom system prompt overrides default custom role when provided.
  const customSettings = makeSettings("custom");
  customSettings.context.customSystemPrompt = "Answer strictly as a legal compliance reviewer.";
  const customOut = buildPrompt(customSettings, req);
  assert.ok(customOut.system.includes("legal compliance reviewer"));
});

test("sanitizeTranscriptText filters silence artifacts and preserves real speech", () => {
  assert.equal(sanitizeTranscriptText("   "), "");
  assert.equal(sanitizeTranscriptText("[BLANK_AUDIO]"), "");
  assert.equal(sanitizeTranscriptText("(silence)"), "");
  assert.equal(sanitizeTranscriptText("..."), "");
  assert.equal(sanitizeTranscriptText("  Hello   world  "), "Hello world");
});

test("isAiReady accurately reports provider configuration status", () => {
  const base = makeSettings("interview");
  const rendererSettings: RendererSettings = {
    ...base,
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };

  assert.equal(isAiReady(rendererSettings).ready, false);

  rendererSettings.apiKeyStatus.anthropic = { configured: true, hint: "••••1234" };
  assert.equal(isAiReady(rendererSettings).ready, true);

  rendererSettings.llm = { provider: "gemini", model: "gemini-2.5-flash" };
  assert.equal(isAiReady(rendererSettings).ready, false);
  rendererSettings.apiKeyStatus.gemini = { configured: true, hint: "••••5678" };
  assert.equal(isAiReady(rendererSettings).ready, true);

  rendererSettings.llm = { provider: "ollama", model: "llama3.1" };
  assert.equal(isAiReady(rendererSettings).ready, true);
});

test("detectPlatformCapabilities classifies Windows, macOS, and Linux accurately without overclaiming", () => {
  // Windows 11 (build 22631 >= 19041) -> supported
  const win11 = detectPlatformCapabilities({ platform: "win32", release: "10.0.22631", env: {} });
  assert.equal(win11.captureProtection, "supported");
  assert.equal(win11.nativeContentProtection, true);

  // Older Windows 10 (build 18363 < 19041) -> partial
  const winOld = detectPlatformCapabilities({ platform: "win32", release: "10.0.18363", env: {} });
  assert.equal(winOld.captureProtection, "partial");
  assert.equal(winOld.nativeContentProtection, false);

  // macOS 15 Sequoia -> partial (never falsely marked "supported" due to ScreenCaptureKit)
  const mac = detectPlatformCapabilities({ platform: "darwin", release: "24.1.0", env: {} });
  assert.equal(mac.captureProtection, "partial");
  assert.equal(mac.nativeContentProtection, false);
  assert.ok(mac.captureDetail.includes("ScreenCaptureKit"));

  // Linux GNOME Wayland -> unsupported
  const gnome = detectPlatformCapabilities({
    platform: "linux",
    release: "6.8.0",
    env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
  });
  assert.equal(gnome.captureProtection, "unsupported");
  assert.equal(gnome.nativeContentProtection, false);
  assert.equal(gnome.sessionType, "wayland");
  assert.equal(gnome.desktopEnv, "gnome");

  // Linux KDE Plasma -> unsupported automatically, mentions KWin Window Rules
  const kde = detectPlatformCapabilities({
    platform: "linux",
    release: "6.8.0",
    env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "KDE" },
  });
  assert.equal(kde.captureProtection, "unsupported");
  assert.equal(kde.desktopEnv, "kde");
  assert.ok(kde.captureDetail.includes("Exclude from screencast"));

  // Linux Hyprland -> unsupported automatically, mentions noscreenshare
  const hypr = detectPlatformCapabilities({
    platform: "linux",
    release: "6.8.0",
    env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "Hyprland" },
  });
  assert.equal(hypr.captureProtection, "unsupported");
  assert.equal(hypr.desktopEnv, "hyprland");
  assert.ok(hypr.captureDetail.includes("noscreenshare"));
});

test("buildPrompt applies shorter brevity directive when requested", () => {
  const settings = makeSettings("interview");
  settings.behavior.answerStyle = "detailed";

  const normal = buildPrompt(settings, {
    requestId: "r1",
    history: [],
    focus: "Walk me through a project where you traded speed for quality.",
  });
  const brief = buildPrompt(settings, {
    requestId: "r2",
    history: [],
    focus: "Walk me through a project where you traded speed for quality.",
    shorter: true,
  });

  assert.notEqual(normal.system, brief.system);
  assert.ok(brief.system.includes("notably shorter"));
  assert.ok(!normal.system.includes("notably shorter"));
});

test("formatProviderLabel formats provider and model cleanly for UI metadata", () => {
  const base = makeSettings("interview");
  const rs: RendererSettings = {
    ...base,
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: false, hint: "" },
      gemini: { configured: true, hint: "••••1234" },
      groq: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };

  rs.llm = { provider: "gemini", model: "gemini-2.5-flash" };
  assert.equal(formatProviderLabel(rs), "Gemini 2.5 Flash");

  rs.llm = { provider: "gemini", model: "gemini-2.5-flash-lite" };
  assert.equal(formatProviderLabel(rs), "Gemini 2.5 Flash Lite");

  rs.llm = { provider: "anthropic", model: "claude-sonnet-4-5-20250929" };
  assert.equal(formatProviderLabel(rs), "Claude · claude-sonnet-4-5-20250929");

  rs.llm = { provider: "ollama", model: "llama3.1" };
  assert.equal(formatProviderLabel(rs), "Ollama · llama3.1");
});

test("parseMarkdownBlocks parses headings, lists, code blocks, and unclosed streaming fences safely", () => {
  const md = [
    "## Approach",
    "Use **idempotency** with `UNIQUE` keys.",
    "",
    "1. Validate signature",
    "2. Insert event key",
    "",
    "```ts",
    "export async function handleWebhook(id: string) {",
    "  return db.insert({ id }).onConflictDoNothing();",
    "}",
    "```",
  ].join("\n");

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[1].type, "paragraph");
  assert.equal(blocks[2].type, "ol");
  assert.equal(blocks[3].type, "code");
  if (blocks[3].type === "code") {
    assert.equal(blocks[3].language, "ts");
    assert.ok(blocks[3].code.includes("onConflictDoNothing"));
    assert.equal(blocks[3].streaming, undefined);
  }

  // Unclosed code fence while streaming must be flagged as streaming without throwing.
  const partial = parseMarkdownBlocks("Here is the fix:\n```python\ndef retry():\n  return True");
  const last = partial[partial.length - 1];
  assert.equal(last.type, "code");
  if (last.type === "code") {
    assert.equal(last.language, "python");
    assert.equal(last.streaming, true);
    assert.ok(last.code.includes("def retry():"));
  }

  // Inline tokenizer preserves literal HTML characters without executing or dropping them.
  const inline = parseInlineTokens("Use **bold**, *italic*, and `x < y` safely.");
  assert.deepEqual(
    inline.map((t) => t.type),
    ["text", "strong", "text", "em", "text", "code", "text"],
  );
});

test("store archives completed answers into previousAnswers and clears cleanly", () => {
  const st = useStore.getState();
  st.clearConversation();

  st.startAnswer({ question: "First question?", providerLabel: "Gemini 2.5 Flash" });
  st.appendAnswer("First answer body.");
  st.endAnswer();

  assert.equal(useStore.getState().answer, "First answer body.");
  assert.equal(useStore.getState().previousAnswers.length, 0);

  // Starting a second answer archives the first answer cleanly.
  st.startAnswer({ question: "Second question?", providerLabel: "Gemini 2.5 Flash", shorter: true });
  st.appendAnswer("Second answer body.");
  st.endAnswer();

  const after = useStore.getState();
  assert.equal(after.answer, "Second answer body.");
  assert.equal(after.activeQuestion, "Second question?");
  assert.equal(after.previousAnswers.length, 1);
  assert.equal(after.previousAnswers[0].question, "First question?");
  assert.equal(after.previousAnswers[0].text, "First answer body.");

  after.clearConversation();
  assert.equal(useStore.getState().answer, "");
  assert.equal(useStore.getState().previousAnswers.length, 0);
});

test("all six modes inject role, resume, JD, and extraContext into prompts sent to models", () => {
  const modes: PersonaId[] = ["interview", "meeting", "sales", "coding", "lecture", "custom"];
  for (const mode of modes) {
    const settings = makeSettings(mode);
    if (mode === "custom") settings.context.customSystemPrompt = "Be a sharp architecture advisor.";
    const { system, user } = buildPrompt(settings, {
      requestId: `trace-${mode}`,
      history: [{ speaker: "you", text: "I led the payments rewrite." }],
      focus: "How would you scale this service?",
    });

    assert.ok(system.includes("Full-Stack Developer"), `${mode} should inject role`);
    assert.ok(system.includes("M-Pesa payment integrations"), `${mode} should inject resume`);
    assert.ok(system.includes("TypeScript + React engineer"), `${mode} should inject JD`);
    assert.ok(system.includes("Keep examples practical"), `${mode} should inject extraContext`);
    assert.ok(user.includes("I led the payments rewrite."), `${mode} should include history`);
    assert.ok(user.includes("How would you scale this service?"), `${mode} should include focus`);
  }
});

test("redactSecrets and sanitizeErrorText scrub API keys and stack traces", () => {
  const secret = "AIzaSyFakeTestSecretKey1234567890";
  const raw = new Error(
    `Request failed with key ${secret} and Bearer tok_abcdefgh12345678\n    at streamGemini (/app/src/main/llm/index.ts:90:12)`,
  );

  const sanitized = sanitizeErrorText(raw, [secret]);
  assert.ok(!sanitized.includes(secret), "known secret must be redacted");
  assert.ok(!sanitized.includes("tok_abcdefgh12345678"), "bearer token must be redacted");
  assert.ok(!sanitized.includes("at streamGemini"), "stack trace frames must be stripped");

  const scrubbed = redactSecrets("Anthropic key sk-ant-api03-secretvalue12345 failed");
  assert.ok(!scrubbed.includes("sk-ant-api03-secretvalue12345"));
  assert.ok(scrubbed.includes("[redacted]"));
});

test("formatProviderError covers all five providers and failure modes in plain language", () => {
  const providers: LlmProviderId[] = [
    "gemini",
    "anthropic",
    "openai",
    "ollama",
    "openai-compatible",
  ];
  for (const p of providers) {
    const auth = formatProviderError(p, new Error("401 Unauthorized: invalid API key"));
    assert.equal(auth.tone, "error");
    assert.equal(auth.dedupeKey, `ai:auth:${p}`);
    assert.equal(auth.action?.kind, "open-ai-settings");

    const rate = formatProviderError(p, new Error("429 RESOURCE_EXHAUSTED quota exceeded"));
    assert.equal(rate.tone, "warning");
    assert.equal(rate.dedupeKey, `ai:ratelimit:${p}`);

    const timeout = formatProviderError(p, new Error("AbortError"), { timedOut: true });
    assert.equal(timeout.dedupeKey, `ai:timeout:${p}`);

    const empty = formatProviderError(p, null, { empty: true });
    assert.equal(empty.dedupeKey, `ai:empty:${p}`);

    const interrupted = formatProviderError(p, new Error("socket closed"), { interrupted: true });
    assert.ok(interrupted.message.length > 20);
  }

  // Gemini auth error specifically mentions Google AI Studio.
  const gemAuth = formatProviderError("gemini", new Error("API_KEY_INVALID"));
  assert.ok(gemAuth.message.includes("Google AI Studio"));

  // Ollama network error gives local-server guidance.
  const ollamaNet = formatProviderError("ollama", new Error("connect ECONNREFUSED 127.0.0.1:11434"));
  assert.equal(ollamaNet.dedupeKey, "ai:network:ollama");
  assert.ok(ollamaNet.message.includes("Start Ollama"));

  // Generic unexpected JSON/SDK error never exposes raw payload.
  const opaque = formatProviderError("openai", new Error('{"raw_internal_trace":"xyz_internal"}'));
  assert.ok(!opaque.message.includes("raw_internal_trace"));
});

test("formatSttError and formatAudioFeedback produce clean actionable messages", () => {
  const groqAuth = formatSttError("groq", '{"error":{"message":"Invalid API key"}}', {
    status: 401,
  });
  assert.equal(groqAuth.dedupeKey, "stt:auth:groq");
  assert.ok(!groqAuth.message.includes('{"error"'));
  assert.equal(groqAuth.action?.kind, "open-speech-settings");

  const localFail = formatSttError("local-whisper", new Error("ORT WASM segfault internal"));
  assert.equal(localFail.dedupeKey, "stt:local-whisper");
  assert.ok(!localFail.message.includes("segfault"));

  assert.equal(
    classifyAudioError("microphone", new DOMException("Denied", "NotAllowedError")),
    "mic-denied",
  );
  assert.equal(
    classifyAudioError("microphone", new DOMException("No device", "NotFoundError")),
    "mic-missing",
  );
  assert.equal(
    classifyAudioError("microphone", new DOMException("In use", "NotReadableError")),
    "mic-busy",
  );
  assert.equal(
    classifyAudioError("system", new Error("No call audio track was shared")),
    "system-no-track",
  );

  const micDenied = formatAudioFeedback("mic-denied");
  assert.equal(micDenied.blocking, true);
  assert.equal(micDenied.action?.kind, "open-audio-settings");
});

test("inline field validators catch malformed keys, URLs, model IDs, and empty custom prompts", () => {
  assert.ok(validateApiKey("gemini", "") !== null);
  assert.ok(validateApiKey("gemini", "not-a-gemini-key-12345") !== null);
  assert.equal(validateApiKey("gemini", "AIzaSyValidLookingKey123456"), null);

  assert.ok(validateApiKey("anthropic", "sk-wrong-1234567890") !== null);
  assert.equal(validateApiKey("anthropic", "sk-ant-validkey123456"), null);

  assert.ok(validateApiKey("openai", "sk-valid with spaces 123") !== null);
  assert.equal(validateApiKey("openai", "sk-proj-validkey123456"), null);

  assert.ok(validateEndpointUrl("ftp://invalid", "Base URL") !== null);
  assert.ok(validateEndpointUrl("not a url", "Base URL") !== null);
  assert.equal(validateEndpointUrl("http://localhost:11434", "Ollama base URL"), null);
  assert.equal(validateEndpointUrl("https://openrouter.ai/api/v1", "Base URL"), null);

  assert.ok(validateModelId("", true) !== null);
  assert.ok(validateModelId("bad model name", false) !== null);
  assert.equal(validateModelId("llama3.1", true), null);

  assert.ok(validateCustomPrompt("custom", "   ") !== null);
  assert.equal(validateCustomPrompt("custom", "Be direct."), null);
  assert.equal(validateCustomPrompt("interview", ""), null);
});

test("feedbackService deduplicates toasts, expires timers cleanly, and manages persistent banners", async () => {
  feedback.clearAll();

  // Duplicate toasts with same dedupeKey collapse into one entry.
  const id1 = feedback.success("Answer copied", "clipboard:copy");
  const id2 = feedback.success("Answer copied", "clipboard:copy");
  assert.equal(id1, id2);
  assert.equal(useFeedbackStore.getState().toasts.length, 1);

  // Distinct toasts stack cleanly up to cap (3) and expire automatically.
  feedback.toast("Short toast", { tone: "info", durationMs: 40, dedupeKey: "t:short" });
  assert.equal(useFeedbackStore.getState().toasts.length, 2);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(
    useFeedbackStore.getState().toasts.some((t) => t.dedupeKey === "t:short"),
    false,
    "short toast should expire automatically",
  );

  // Manual dismissal removes toast immediately.
  feedback.dismissToast(id1);
  assert.equal(useFeedbackStore.getState().toasts.length, 0);

  // Persistent banners deduplicate by dedupeKey and resolve selectively by prefix.
  feedback.formatted(formatProviderError("gemini", new Error("401 invalid")));
  feedback.formatted(formatProviderError("gemini", new Error("401 invalid")));
  feedback.formatted(formatAudioFeedback("mic-denied"));
  assert.equal(useFeedbackStore.getState().banners.length, 2);

  feedback.resolveBannersByPrefix("ai:");
  const remaining = useFeedbackStore.getState().banners;
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].dedupeKey, "audio:mic-denied");

  feedback.clearAll();
  assert.equal(useFeedbackStore.getState().banners.length, 0);
});

test("clampOverlayBounds keeps overlay reachable across display boundaries and monitor disconnects", () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1080 };
  // Dragging way off top-right clamps back so header stays reachable
  const offTopRight = clampOverlayBounds({ x: 2400, y: -300, width: 420, height: 500 }, [primary]);
  assert.equal(offTopRight.y, 0);
  assert.equal(offTopRight.x, 1920 - 120);

  // Disconnected secondary monitor snaps cleanly onto remaining primary display
  const disconnected = clampOverlayBounds({ x: 3000, y: 200, width: 420, height: 500 }, [primary]);
  assert.ok(disconnected.x <= primary.width - 120);

  // Oversized bounds clamp to display dimensions
  const smallDisplay = { x: 0, y: 0, width: 800, height: 600 };
  const oversized = clampOverlayBounds({ x: 50, y: 50, width: 1200, height: 900 }, [smallDisplay]);
  assert.equal(oversized.width, 800);
  assert.equal(oversized.height, 600);
});

test("shouldAutoOpenOnboarding opens only for unconfigured first-run users", () => {
  const base = makeSettings("interview");
  const mk = (overrides?: Partial<RendererSettings>): RendererSettings => ({
    ...base,
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
    onboarding: { completed: false, skipped: false },
    ...overrides,
  });

  // Unconfigured first run -> auto-open
  assert.equal(shouldAutoOpenOnboarding(mk()), true);

  // Already configured provider -> do not auto-open
  const configured = mk();
  configured.apiKeyStatus.anthropic = { configured: true, hint: "••••1234" };
  assert.equal(shouldAutoOpenOnboarding(configured), false);

  // Completed or skipped -> do not auto-open even if unconfigured
  assert.equal(shouldAutoOpenOnboarding(mk({ onboarding: { completed: true, skipped: false } })), false);
  assert.equal(shouldAutoOpenOnboarding(mk({ onboarding: { completed: false, skipped: true } })), false);
});

test("VadSegmenter emits progressive partial segments and finalizes cleanly on silence", () => {
  const segments: VadSegment[] = [];
  const vad = new VadSegmenter({
    sampleRate: 16000,
    vadThreshold: 0.02,
    silenceMs: 300,
    emitPartials: true,
    minUtteranceSec: 0.2,
    maxUtteranceSec: 5,
    minPartialSec: 0.4,
    partialIntervalMs: 400,
    onSegment: (seg) => segments.push(seg),
  });

  const frame = new Float32Array(3200).fill(0.1); // 0.2s per frame at 16 kHz
  const silent = new Float32Array(3200).fill(0);

  // Leading silence is ignored
  vad.push(silent, 0, 0);
  assert.equal(segments.length, 0);

  // 0.6s continuous speech -> crosses minPartialSec (0.4s) & partialIntervalMs (400ms)
  vad.push(frame, 0.1, 200);
  vad.push(frame, 0.1, 400);
  vad.push(frame, 0.1, 650);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].final, false);
  const partialId = segments[0].utteranceId;

  // Silence gap >= 300ms finalizes the same utteranceId
  vad.push(silent, 0, 800);
  vad.push(silent, 0, 1000);
  assert.equal(segments.length, 2);
  assert.equal(segments[1].final, true);
  assert.equal(segments[1].utteranceId, partialId);
  assert.ok(segments[1].samples16k.length >= 16000);
});

test("store upsertTranscript updates partial entries in place and removeTranscript cleans up", () => {
  const st = useStore.getState();
  st.clearConversation();

  st.upsertTranscript({
    id: "utt-1",
    speaker: "them",
    text: "Tell me about",
    ts: 1000,
    final: false,
  });
  assert.equal(useStore.getState().transcript.length, 1);
  assert.equal(useStore.getState().transcript[0].final, false);

  // Finalizing same utteranceId updates in place without duplicating
  st.upsertTranscript({
    id: "utt-1",
    speaker: "them",
    text: "Tell me about your distributed systems work.",
    ts: 1500,
    final: true,
  });
  assert.equal(useStore.getState().transcript.length, 1);
  assert.equal(useStore.getState().transcript[0].final, true);
  assert.equal(
    useStore.getState().transcript[0].text,
    "Tell me about your distributed systems work.",
  );

  st.removeTranscript("utt-1");
  assert.equal(useStore.getState().transcript.length, 0);
});
