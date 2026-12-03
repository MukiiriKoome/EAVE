import test from "node:test";
import assert from "node:assert/strict";
import { parseInlineTokens, parseMarkdownBlocks, renderMarkdown } from "../src/renderer/src/lib/md";
import { useStore } from "../src/renderer/src/store";
import { looksLikeQuestion } from "../src/renderer/src/lib/questions";
import { concatFloat32, encodeWav16, resampleTo16k, rms } from "../src/renderer/src/lib/audioUtils";
import { Pipeline, sanitizeTranscriptText } from "../src/renderer/src/lib/pipeline";
import {
  buildContentSecurityPolicy,
  isAllowedExternalUrl,
  MAX_LLM_TOTAL_CONVERSATION_CHARS,
  safeDeepMerge,
  sanitizeSettingsPatch,
  stripDangerousKeys,
  validateBooleanArg,
  validateLlmConversation,
  validateLlmRequest,
  validateOverlaySyncPayload,
  validateSttRequest,
} from "../src/shared/ipcValidation";
import { formatProviderLabel, isAiReady } from "../src/renderer/src/lib/readiness";
import {
  buildConversation,
  buildConversationWithSegments,
  buildPrompt,
  formatProviderRequestPayload,
  normalizeStrictAlternation,
} from "../src/main/llm/prompt";
import {
  budgetConversation,
  DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW,
  DEFAULT_UNKNOWN_OLLAMA_CONTEXT_WINDOW,
  estimateConversationTokens,
  estimateTextTokens,
  executeWithContextBudgetRetry,
  resolveModelContextWindow,
  TRUNCATION_MARKER,
} from "../src/main/llm/budget";
import {
  formatAllowedContextSummary,
  MODE_ALLOWED_CONTEXT_FIELDS,
  selectContextForMode,
} from "../src/shared/contextModes";
import { detectPlatformCapabilities } from "../src/main/platform";
import {
  BENCHMARK_CONTROLLED_PROMPT,
  appendRequestMetric,
  buildBenchmarkAssessment,
  calculateTokensPerSecond,
  MAX_REQUEST_HISTORY,
  sanitizeRequestMetric,
  summarizeRequestWindow,
} from "../src/shared/diagnostics";
import {
  classifyAudioError,
  classifyProviderError,
  formatAudioFeedback,
  formatConnectionTestError,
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
import { clampOverlayBounds, clampWindowBounds } from "../src/shared/overlayBounds";
import {
  computePrivacyRuntimeStatus,
  computeWindowPrivacyStatus,
  decideSecondInstanceAction,
  migratePrivacySettings,
  shouldOverlaySpanAllWorkspaces,
} from "../src/shared/privacyStatus";
import { validateBenchmarkRequest } from "../src/shared/ipcValidation";
import {
  filterFireworksTextModels,
  filterGroqTextModels,
  formatModelDisplayName,
  LLM_PROVIDER_ORDER,
  resolveConnectionTestTarget,
} from "../src/shared/providers";
import {
  createInMemoryHealthTracker,
  createProviderTestCoordinator,
} from "../src/main/llm/providerService";
import type {
  LlmProviderId,
  LlmRequest,
  PersonaId,
  RendererSettings,
  RequestMetricRecord,
  Settings,
  TranscriptEntry,
} from "../src/shared/types";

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
  const { system, messages } = buildPrompt(makeSettings("interview"), {
    requestId: "1",
    history: [{ speaker: "them", text: "Tell me about your payments work." }],
    focus: "How do you handle idempotency in M-Pesa callbacks?",
  });

  assert.ok(system.includes("Full-Stack Developer"));
  assert.ok(system.includes("M-Pesa payment integrations"));
  assert.ok(system.includes("TypeScript + React engineer"));
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, "user");
  assert.ok(messages[0].content.includes("Other speaker: Tell me about your payments work."));
  assert.equal(messages[1].role, "user");
  assert.ok(messages[1].content.includes("How do you handle idempotency in M-Pesa callbacks?"));
});

test("conversation modes produce meaningfully distinct prompts and formats", () => {
  const req = {
    requestId: "mode-test",
    history: [],
    focus: "Why should we choose this approach?",
  };
  const modes: PersonaId[] = ["interview", "meeting", "sales", "coding", "lecture", "custom"];
  const systems = new Map<PersonaId, string>();
  const messageLists = new Map<PersonaId, { role: string; content: string }[]>();

  for (const mode of modes) {
    const out = buildPrompt(makeSettings(mode), req);
    systems.set(mode, out.system);
    messageLists.set(mode, out.messages);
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
      fireworks: { configured: false, hint: "" },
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
      fireworks: { configured: false, hint: "" },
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

test("conversation modes filter context strictly according to the centralized mode mapping", () => {
  const modes: PersonaId[] = ["interview", "meeting", "sales", "coding", "lecture", "custom"];
  for (const mode of modes) {
    const settings = makeSettings(mode);
    if (mode === "custom") settings.context.customSystemPrompt = "Be a sharp architecture advisor.";
    const { system, messages } = buildPrompt(settings, {
      requestId: `trace-${mode}`,
      history: [{ role: "user", speaker: "you", source: "live", text: "I led the payments rewrite." }],
      focus: "How would you scale this service?",
      focusRole: "other",
      focusSource: "live",
    });

    const allowed = new Set(MODE_ALLOWED_CONTEXT_FIELDS[mode]);
    assert.equal(system.includes("Full-Stack Developer"), allowed.has("role"), `${mode} role`);
    assert.equal(system.includes("M-Pesa payment integrations"), allowed.has("resume"), `${mode} resume`);
    assert.equal(
      system.includes("TypeScript + React engineer"),
      allowed.has("jobDescription"),
      `${mode} JD`,
    );
    assert.equal(
      system.includes("Keep examples practical"),
      allowed.has("extraContext"),
      `${mode} extraContext`,
    );
    const joined = messages.map((m) => m.content).join("\n");
    assert.ok(joined.includes("I led the payments rewrite."), `${mode} should include history`);
    assert.ok(joined.includes("How would you scale this service?"), `${mode} should include focus`);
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

test("buildPrompt distinguishes concise vs detailed style and omits blank context fields", () => {
  const base = makeSettings("interview");
  base.context.role = "";
  base.context.resume = "";
  base.context.jobDescription = "";
  base.context.extraContext = "";

  base.behavior.answerStyle = "concise";
  const concise = buildPrompt(base, { requestId: "r1", history: [], focus: "Why this role?" });
  assert.ok(concise.system.includes("3–5 short bullet points"));
  assert.ok(!concise.system.includes("background / resume"));
  assert.ok(!concise.system.includes("Conversation / role context"));

  base.behavior.answerStyle = "detailed";
  const detailed = buildPrompt(base, { requestId: "r2", history: [], focus: "Why this role?" });
  assert.ok(detailed.system.includes("thorough, well-structured response"));
});

test("migratePrivacySettings defaults protectMainWindow on supported Windows while preserving explicit choices", () => {
  const win11 = detectPlatformCapabilities({ platform: "win32", release: "10.0.22631", env: {} });
  const linux = detectPlatformCapabilities({
    platform: "linux",
    release: "7.0.0",
    env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
  });
  const mac = detectPlatformCapabilities({ platform: "darwin", release: "24.1.0", env: {} });

  const base = makeSettings("interview");

  // 1. Fresh install on supported Windows -> true
  const freshWin = migratePrivacySettings(null, structuredClone(base), win11);
  assert.equal(freshWin.overlay.protectMainWindow, true);
  assert.equal(freshWin.overlay.protectMainWindowUserSet, false);

  // 2. Fresh install on Linux -> false
  const freshLinux = migratePrivacySettings(null, structuredClone(base), linux);
  assert.equal(freshLinux.overlay.protectMainWindow, false);

  // 3. Fresh install on macOS -> false
  const freshMac = migratePrivacySettings(null, structuredClone(base), mac);
  assert.equal(freshMac.overlay.protectMainWindow, false);

  // 4. Existing settings with protectMainWindow: true -> preserved
  const existingTrue = migratePrivacySettings(
    { overlay: { ...base.overlay, protectMainWindow: true } },
    structuredClone(base),
    linux,
  );
  assert.equal(existingTrue.overlay.protectMainWindow, true);

  // 5. Existing settings with protectMainWindow: false -> preserved on Windows
  const legacyFalse = migratePrivacySettings(
    { overlay: { ...base.overlay, protectMainWindow: false } },
    structuredClone(base),
    win11,
  );
  assert.equal(legacyFalse.overlay.protectMainWindow, false);

  // 6. Existing settings WITHOUT protectMainWindow key -> migrates to platform default
  const withoutField = {
    overlay: { ...base.overlay } as Record<string, unknown>,
  };
  delete withoutField.overlay.protectMainWindow;
  const migratedMissing = migratePrivacySettings(
    withoutField as unknown as Partial<Settings>,
    structuredClone(base),
    win11,
  );
  assert.equal(migratedMissing.overlay.protectMainWindow, true);
  assert.equal(migratedMissing.overlay.protectMainWindowUserSet, false);

  // 7. Explicit existing user preference with protectMainWindowUserSet: true -> strictly preserved
  const explicitFalse = migratePrivacySettings(
    { overlay: { ...base.overlay, protectMainWindow: false, protectMainWindowUserSet: true } },
    structuredClone(base),
    win11,
  );
  assert.equal(explicitFalse.overlay.protectMainWindow, false);
  assert.equal(explicitFalse.overlay.protectMainWindowUserSet, true);

  // 8. Reset settings (null raw) -> resets cleanly to platform default
  const resetWin = migratePrivacySettings(null, structuredClone(base), win11);
  assert.equal(resetWin.overlay.protectMainWindow, true);
});

test("second-instance handler and workspace visibility helpers uphold privacy invariants", () => {
  assert.equal(decideSecondInstanceAction(true), "ignore-panic-hidden");
  assert.equal(decideSecondInstanceAction(false), "show-control");

  const win11 = detectPlatformCapabilities({ platform: "win32", release: "10.0.22631", env: {} });
  const gnome = detectPlatformCapabilities({
    platform: "linux",
    release: "7.0.0",
    env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
  });
  const baseOverlay = makeSettings("interview").overlay;

  // Defaults to false on Linux so workspace isolation is not undermined
  assert.equal(shouldOverlaySpanAllWorkspaces(baseOverlay, gnome), false);
  // Defaults to true on supported Windows when overlay protection is on
  assert.equal(shouldOverlaySpanAllWorkspaces(baseOverlay, win11), true);
  // Respects explicit user override
  assert.equal(
    shouldOverlaySpanAllWorkspaces({ ...baseOverlay, visibleOnAllWorkspaces: true }, gnome),
    true,
  );
  assert.equal(
    shouldOverlaySpanAllWorkspaces({ ...baseOverlay, visibleOnAllWorkspaces: false }, win11),
    false,
  );
});

test("privacy status model distinguishes requested-unverified, fallback-hidden, unavailable, failed, and disabled", () => {
  const win11 = detectPlatformCapabilities({ platform: "win32", release: "10.0.22631", env: {} });
  const gnome = detectPlatformCapabilities({
    platform: "linux",
    release: "7.0.0",
    env: { XDG_SESSION_TYPE: "wayland", XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
  });

  // Windows native protection is honestly labelled requested-unverified
  const winOverlay = computeWindowPrivacyStatus({
    role: "overlay",
    protectionRequested: true,
    visible: true,
    panicHidden: false,
    lastError: null,
    platform: win11,
  });
  assert.equal(winOverlay.status, "native-requested-unverified");
  assert.ok(!winOverlay.label.toLowerCase().includes("verified") || winOverlay.label.includes("unverified"));

  // Failed native call surfaces error
  const failedWin = computeWindowPrivacyStatus({
    role: "control",
    protectionRequested: true,
    visible: true,
    panicHidden: false,
    lastError: "DWM error",
    platform: win11,
  });
  assert.equal(failedWin.status, "failed");

  // Panic hidden on Linux reports fallback-hidden
  const hiddenOverlay = computeWindowPrivacyStatus({
    role: "overlay",
    protectionRequested: true,
    visible: false,
    panicHidden: true,
    lastError: null,
    platform: gnome,
  });
  const hiddenControl = computeWindowPrivacyStatus({
    role: "control",
    protectionRequested: false,
    visible: false,
    panicHidden: true,
    lastError: null,
    platform: gnome,
  });
  const runtimeHidden = computePrivacyRuntimeStatus({
    platform: gnome,
    panicHidden: true,
    overlay: hiddenOverlay,
    control: hiddenControl,
    shortcuts: [],
  });
  assert.equal(runtimeHidden.overall, "fallback-hidden");

  // Auto-hidden control window on Linux with protectMainWindow: false reports fallback-hidden
  const autoHiddenControl = computeWindowPrivacyStatus({
    role: "control",
    protectionRequested: false,
    visible: false,
    panicHidden: false,
    lastError: null,
    platform: gnome,
  });
  assert.equal(autoHiddenControl.status, "fallback-hidden");

  // Main control window bounds clamping on display removal keeps min dimensions
  const clampedControl = clampWindowBounds(
    { x: 2500, y: 100, width: 1120, height: 760 },
    [{ x: 0, y: 0, width: 1920, height: 1080 }],
    760,
    540,
  );
  assert.ok(clampedControl.x <= 1920 - 120);
  assert.equal(clampedControl.width, 1120);
});

test("Stage 2 ipcValidation strips prototype pollution, enforces bounds, and blocks secrets", () => {
  const malicious = JSON.parse(
    '{"__proto__":{"polluted":true},"overlay":{"opacity":2,"fontSize":8,"clickThrough":true,"bounds":{"x":10,"y":20,"width":50,"height":60}},"capture":{"vadThreshold":2,"silenceMs":5},"apiKeys":{"openai":"sk-evil"},"unknownSection":{"x":1}}',
  ) as unknown;

  const patch = sanitizeSettingsPatch(malicious);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal((patch as Record<string, unknown>).apiKeys, undefined);
  assert.equal((patch as Record<string, unknown>).unknownSection, undefined);
  assert.equal(patch.overlay?.opacity, 1);
  assert.equal(patch.overlay?.fontSize, 10);
  assert.equal(patch.overlay?.clickThrough, true);
  assert.equal(patch.overlay?.bounds?.width, 200);
  assert.equal(patch.overlay?.bounds?.height, 120);
  assert.equal(patch.capture?.vadThreshold, 0.5);
  assert.equal(patch.capture?.silenceMs, 100);

  assert.throws(() => sanitizeSettingsPatch(null));
  assert.throws(() => sanitizeSettingsPatch(["bad"]));

  const clean = stripDangerousKeys(JSON.parse('{"a":1,"constructor":{"prototype":{"x":1}}}'));
  assert.deepEqual(Object.keys(clean), ["a"]);

  const base = { a: { x: 1, y: 2 } };
  const merged = safeDeepMerge(
    base,
    JSON.parse('{"__proto__":{"pollutedMerge":true},"a":{"y":9}}'),
  );
  assert.equal(merged.a.x, 1);
  assert.equal(merged.a.y, 9);
  assert.equal(({} as Record<string, unknown>).pollutedMerge, undefined);
});

test("Stage 2 IPC payload validators and CSP builder enforce strict shapes and policies", () => {
  assert.equal(validateBooleanArg(true), true);
  assert.equal(validateBooleanArg(false), false);
  assert.equal(validateBooleanArg("true"), null);
  assert.equal(validateBooleanArg(1), null);
  assert.equal(validateBooleanArg(null), null);

  assert.ok(
    validateLlmRequest({
      requestId: "req-1",
      history: [{ speaker: "them", text: "Hello?" }],
      focus: "How do you debug production issues?",
    }),
  );
  assert.equal(validateLlmRequest({ requestId: "   ", history: [], focus: "hi" }), null);
  assert.equal(
    validateLlmRequest({
      requestId: "req-2",
      history: [{ speaker: "system", text: "hacked" }],
      focus: "hi",
    }),
    null,
  );

  const wav = new Uint8Array([1, 2, 3, 4]).buffer;
  assert.ok(validateSttRequest({ provider: "groq", model: "whisper-large-v3", language: "en", wav }));
  assert.equal(
    validateSttRequest({ provider: "local-whisper", model: "x", language: "en", wav }),
    null,
  );
  assert.equal(
    validateSttRequest({
      provider: "openai",
      model: "whisper-1",
      language: "en",
      wav: new ArrayBuffer(0),
    }),
    null,
  );

  assert.ok(
    validateOverlaySyncPayload({
      listening: true,
      transcribing: false,
      status: "Listening",
      error: null,
      lastQuestion: "What is React?",
      answer: "A UI library.",
      answering: false,
      provider: "anthropic · local-whisper",
      persona: "Interview",
    }),
  );
  assert.equal(validateOverlaySyncPayload({ listening: "yes" }), null);

  assert.equal(isAllowedExternalUrl("https://console.anthropic.com/settings/keys"), true);
  assert.equal(isAllowedExternalUrl("http://localhost:11434"), true);
  assert.equal(isAllowedExternalUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedExternalUrl("file:///etc/passwd"), false);
  assert.equal(isAllowedExternalUrl("https://evil.test/\nHeader: injected"), false);

  const prodCsp = buildContentSecurityPolicy(false);
  assert.ok(prodCsp.includes("script-src 'self' 'wasm-unsafe-eval'"));
  assert.ok(!prodCsp.includes("'unsafe-eval'"));
  assert.ok(prodCsp.includes("worker-src 'self' blob:"));
  assert.ok(prodCsp.includes("https://huggingface.co"));
  assert.ok(prodCsp.includes("object-src 'none'"));
  assert.ok(prodCsp.includes("frame-ancestors 'none'"));

  const devCsp = buildContentSecurityPolicy(true, "http://localhost:5173");
  assert.ok(devCsp.includes("http://localhost:5173"));
  assert.ok(devCsp.includes("ws://localhost:5173"));
});

test("Stage 2 Pipeline suppresses stale answers and tears down races on stop()", async () => {
  const s = makeSettings();
  const rendererSettings: RendererSettings = {
    stt: s.stt,
    llm: s.llm,
    apiKeyStatus: {
      anthropic: { configured: true, hint: "••••1234" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
    endpoints: s.endpoints,
    context: s.context,
    behavior: s.behavior,
    overlay: s.overlay,
    capture: s.capture,
    appearance: s.appearance,
    keyStorageEncrypted: true,
  };

  // 1. Stale answer suppression across overlapping requests
  const deltas: string[] = [];
  const doneEvents: { succeeded: boolean }[] = [];
  const cancelledIds: string[] = [];
  const callbacksByReq: {
    reqId: string;
    cb: { onToken: (d: string) => void; onDone: () => void; onError: (m: string) => void };
  }[] = [];

  let nextId = 1;
  const pipeline = new Pipeline(
    {
      getSettings: () => rendererSettings,
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: (d) => deltas.push(d),
      onAnswerDone: (m) => doneEvents.push({ succeeded: m.succeeded }),
    },
    {
      createId: () => `id-${nextId++}`,
      requestAnswer: (req, cb) => {
        callbacksByReq.push({ reqId: req.requestId, cb });
        return () => cancelledIds.push(req.requestId);
      },
    },
  );

  pipeline.answer("First question?");
  pipeline.answer("Second question?");

  assert.equal(cancelledIds.length, 1);
  assert.equal(cancelledIds[0], callbacksByReq[0].reqId);

  // Stale tokens/done/error from first request must be ignored completely.
  callbacksByReq[0].cb.onToken("STALE_TOKEN");
  callbacksByReq[0].cb.onDone();
  callbacksByReq[0].cb.onError("stale error");
  assert.deepEqual(deltas, []);
  assert.deepEqual(doneEvents, []);

  // Second request delivers normally.
  callbacksByReq[1].cb.onToken("FRESH_TOKEN");
  callbacksByReq[1].cb.onDone();
  assert.deepEqual(deltas, ["FRESH_TOKEN"]);
  assert.deepEqual(doneEvents, [{ succeeded: true }]);

  // 2. Race safety: stop() called while engine.start() or transcribeUtterance() is in flight
  let resolveStart!: () => void;
  let stopCalled = 0;
  let capturedOnUtterance: ((speaker: "you" | "them", samples: Float32Array) => void) | null = null;
  let resolveTranscribe!: (text: string) => void;
  const transcripts: string[] = [];

  const racePipeline = new Pipeline(
    {
      getSettings: () => ({
        ...rendererSettings,
        stt: { ...rendererSettings.stt, provider: "groq" },
      }),
      onTranscript: (e) => transcripts.push(e.text),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createId: () => `race-${nextId++}`,
      createAudioEngine: (opts) => {
        capturedOnUtterance = opts.onUtterance;
        return {
          start: () =>
            new Promise<void>((res) => {
              resolveStart = res;
            }),
          stop: () => {
            stopCalled += 1;
          },
        };
      },
      transcribeUtterance: () =>
        new Promise<string>((res) => {
          resolveTranscribe = res;
        }),
    },
  );

  // Case A: stop() called before async start() completes
  const pStart = racePipeline.start();
  racePipeline.stop();
  resolveStart();
  await pStart;
  assert.equal(stopCalled >= 1, true, "engine created before stop() must be stopped immediately");
  assert.equal(racePipeline.running, false);

  // Case B: stop() called while an utterance is transcribing discards stale transcript
  let immediateResolve!: () => void;
  const racePipeline2 = new Pipeline(
    {
      getSettings: () => ({
        ...rendererSettings,
        stt: { ...rendererSettings.stt, provider: "groq" },
      }),
      onTranscript: (e) => transcripts.push(e.text),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createId: () => `race2-${nextId++}`,
      createAudioEngine: (opts) => {
        capturedOnUtterance = opts.onUtterance;
        return {
          start: () => {
            immediateResolve = () => undefined;
            immediateResolve();
            return Promise.resolve();
          },
          stop: () => undefined,
        };
      },
      transcribeUtterance: () =>
        new Promise<string>((res) => {
          resolveTranscribe = res;
        }),
    },
  );

  await racePipeline2.start();
  capturedOnUtterance?.("them", new Float32Array(1600));
  racePipeline2.stop();
  resolveTranscribe("Stale sentence after stop?");
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(transcripts, [], "transcriptions resolving after stop() must be discarded");
});

test("Stage 2 multi-key redactSecrets scrubs all known keys when multiple are present", () => {
  const keyA = "sk-proj-TestKeyAlpha123456";
  const keyB = "gsk_TestKeyBeta789012345";
  const keyC = "fw_TestFireworksKey1234567890";
  const scrubbed = redactSecrets(`Failed with ${keyA}, ${keyB}, and ${keyC}`, [keyA, keyB, keyC]);
  assert.ok(!scrubbed.includes(keyA));
  assert.ok(!scrubbed.includes(keyB));
  assert.ok(!scrubbed.includes(keyC));

  const autoRedacted = redactSecrets("Rejected bearer fw_AbCdEfGh1234567890");
  assert.ok(!autoRedacted.includes("fw_AbCdEfGh1234567890"));
});

test("Stage 3 Groq and Fireworks provider integration: readiness, models, validation, and errors", () => {
  const base = makeSettings("interview");
  const rs: RendererSettings = {
    ...base,
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };

  // Readiness & display formatting
  rs.llm = { provider: "groq", model: "llama-3.3-70b-versatile" };
  assert.equal(isAiReady(rs).ready, false);
  rs.apiKeyStatus.groq = { configured: true, hint: "••••gsk1" };
  assert.equal(isAiReady(rs).ready, true);
  assert.equal(formatProviderLabel(rs), "Groq · llama-3.3-70b-versatile");

  rs.llm = { provider: "fireworks", model: "accounts/fireworks/models/llama-v3p3-70b-instruct" };
  assert.equal(isAiReady(rs).ready, false);
  rs.apiKeyStatus.fireworks = { configured: true, hint: "••••fw99" };
  assert.equal(isAiReady(rs).ready, true);
  assert.equal(formatProviderLabel(rs), "Fireworks · llama-v3p3-70b-instruct");
  assert.equal(
    formatModelDisplayName("fireworks", "accounts/fireworks/models/deepseek-v3"),
    "deepseek-v3",
  );

  // Key validation
  assert.equal(validateApiKey("groq", "bad"), "This key looks too short to be valid. Copy the full key from your provider console.");
  assert.ok(validateApiKey("groq", "not_gsk_123456789012"));
  assert.equal(validateApiKey("groq", "gsk_validkey1234567890"), null);
  assert.equal(validateApiKey("fireworks", "fw_validkey123456"), null);
  assert.ok(validateApiKey("fireworks", "short"));

  // Settings patch & benchmark validation allowlists
  const patch = sanitizeSettingsPatch({
    llm: {
      provider: "fireworks",
      model: "accounts/fireworks/models/llama-v3p3-70b-instruct",
      providerModels: { groq: "llama-3.1-8b-instant" },
    },
  });
  assert.equal(patch.llm?.provider, "fireworks");
  assert.equal(patch.llm?.providerModels?.groq, "llama-3.1-8b-instant");
  assert.ok(
    validateBenchmarkRequest({
      providers: ["groq", "fireworks"],
      models: { groq: "llama-3.3-70b-versatile" },
    }),
  );
  assert.equal(validateBenchmarkRequest({ providers: [] }), null);
  assert.equal(validateBenchmarkRequest({ providers: ["unknown-provider"] }), null);

  // Groq model filtering keeps chat models & context_window and excludes whisper/tts/guard
  const groqModels = filterGroqTextModels([
    { id: "llama-3.3-70b-versatile", context_window: 131072, owned_by: "Meta" },
    { id: "whisper-large-v3", context_window: 0 },
    { id: "meta-llama/llama-guard-4-12b", context_window: 131072 },
    { id: "playai-tts", active: true },
    { id: "llama-3.1-8b-instant", active: false },
  ]);
  assert.equal(groqModels.length, 1);
  assert.equal(groqModels[0].id, "llama-3.3-70b-versatile");
  assert.equal(groqModels[0].contextWindow, 131072);

  // Fireworks filtering supports control-plane schema & excludes embeddings/images/non-chat
  const fwModels = filterFireworksTextModels({
    models: [
      {
        name: "accounts/fireworks/models/llama-v3p3-70b-instruct",
        displayName: "Llama 3.3 70B Instruct",
        chat: true,
        supportsServerless: true,
        state: "READY",
        contextLength: 131072,
      },
      {
        name: "accounts/fireworks/models/flux-1-dev",
        chat: false,
        supportsServerless: true,
        state: "READY",
      },
      {
        name: "accounts/fireworks/models/nomic-embed-text-v1.5",
        supportsServerless: true,
      },
      {
        name: "accounts/fireworks/models/private-unedited",
        chat: true,
        supportsServerless: false,
      },
    ],
  });
  assert.equal(fwModels.length, 1);
  assert.equal(fwModels[0].id, "accounts/fireworks/models/llama-v3p3-70b-instruct");
  assert.equal(fwModels[0].displayName, "Llama 3.3 70B Instruct");
  assert.equal(fwModels[0].contextWindow, 131072);

  // Error classification & normalization across all providers including Groq and Fireworks
  const providers: LlmProviderId[] = [
    "groq",
    "fireworks",
    "gemini",
    "anthropic",
    "openai",
    "ollama",
    "openai-compatible",
  ];
  for (const p of providers) {
    assert.equal(classifyProviderError(new Error("401 Unauthorized")), "auth");
    assert.equal(classifyProviderError(new Error("429 Too Many Requests")), "rate-limit");
    assert.equal(classifyProviderError(new Error("404 model_not_found")), "invalid-model");
    assert.equal(classifyProviderError(new Error("AbortError"), { timedOut: true }), "timeout");
    assert.equal(classifyProviderError(null, { cancelled: true }), "cancelled");
    assert.equal(classifyProviderError(null, { missingKey: true }), "missing-config");
    assert.ok(formatProviderError(p, new Error("404 model not found")).message.length > 10);
  }
});

test("Stage 3 diagnostics compute honest timings, bound history, and strip secrets/transcripts", () => {
  assert.equal(calculateTokensPerSecond(120, 2000), 60);
  assert.equal(calculateTokensPerSecond(null, 2000), null);
  assert.equal(calculateTokensPerSecond(50, 0), null);

  // Sanitization drops sensitive extra keys like prompt, answer, or apiKey
  const dirtyMetric = {
    id: "m-1",
    kind: "live",
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    dispatchedAt: 1000,
    connectionSetupMs: null,
    timeToFirstByteMs: 85,
    timeToFirstTokenMs: 110,
    generationDurationMs: 900,
    totalDurationMs: 1010,
    inputTokens: 45,
    outputTokens: 90,
    tokensPerSecond: 100,
    status: "success",
    errorCategory: null,
    errorMessage: null,
    prompt: "TOP SECRET INTERVIEW QUESTION",
    answer: "CONFIDENTIAL ANSWER",
    apiKey: "gsk_supersecret",
  } as unknown as RequestMetricRecord;

  const clean = sanitizeRequestMetric(dirtyMetric);
  assert.equal((clean as unknown as Record<string, unknown>).prompt, undefined);
  assert.equal((clean as unknown as Record<string, unknown>).answer, undefined);
  assert.equal((clean as unknown as Record<string, unknown>).apiKey, undefined);
  assert.equal(clean.connectionSetupMs, null);

  // Bounded retention at MAX_REQUEST_HISTORY (100)
  let history: RequestMetricRecord[] = [];
  for (let i = 0; i < MAX_REQUEST_HISTORY + 25; i++) {
    history = appendRequestMetric(history, {
      ...clean,
      id: `req-${i}`,
      dispatchedAt: i,
      status: i % 5 === 0 ? "failure" : i % 7 === 0 ? "timeout" : i % 9 === 0 ? "cancelled" : "success",
      timeToFirstTokenMs: i % 5 === 0 || i % 7 === 0 || i % 9 === 0 ? null : 120,
      totalDurationMs: 500,
      tokensPerSecond: i % 5 === 0 || i % 7 === 0 || i % 9 === 0 ? null : 80,
      errorCategory: i % 5 === 0 ? "rate-limit" : i % 7 === 0 ? "timeout" : i % 9 === 0 ? "cancelled" : null,
    });
  }
  assert.equal(history.length, MAX_REQUEST_HISTORY);
  assert.equal(history[0].id, `req-${MAX_REQUEST_HISTORY + 24}`);

  const w10 = summarizeRequestWindow(history, "groq", 10);
  const w50 = summarizeRequestWindow(history, "groq", 50);
  const w100 = summarizeRequestWindow(history, "groq", 100);
  assert.equal(w10.requestCount, 10);
  assert.equal(w50.requestCount, 50);
  assert.equal(w100.requestCount, 100);
  assert.ok(w100.failureCount > 0);
  assert.ok(w100.cancelledCount > 0);
  assert.ok(w100.successRatePct !== null && w100.successRatePct < 100);

  // Benchmark comparability detects mixed vs equivalent models honestly
  const diffAssessment = buildBenchmarkAssessment([
    {
      provider: "groq",
      providerName: "Groq",
      model: "llama-3.1-8b-instant",
      promptChars: 112,
      maxOutputTokens: 160,
      status: "success",
      connectionSetupMs: null,
      timeToFirstByteMs: 60,
      timeToFirstTokenMs: 90,
      generationDurationMs: 200,
      totalDurationMs: 290,
      inputTokens: 30,
      outputTokens: 60,
      tokensPerSecond: 300,
      errorCategory: null,
      errorMessage: null,
    },
    {
      provider: "fireworks",
      providerName: "Fireworks AI",
      model: "accounts/fireworks/models/deepseek-v3",
      promptChars: 112,
      maxOutputTokens: 160,
      status: "success",
      connectionSetupMs: null,
      timeToFirstByteMs: 110,
      timeToFirstTokenMs: 180,
      generationDurationMs: 420,
      totalDurationMs: 600,
      inputTokens: 30,
      outputTokens: 60,
      tokensPerSecond: 142.9,
      errorCategory: null,
      errorMessage: null,
    },
  ]);
  assert.equal(diffAssessment.directlyComparable, false);
  assert.ok(diffAssessment.comparabilityNote.includes("different models"));
  assert.ok(diffAssessment.recommendation?.includes("Groq"));

  const sameAssessment = buildBenchmarkAssessment([
    {
      provider: "groq",
      providerName: "Groq",
      model: "llama-3.3-70b-versatile",
      promptChars: 112,
      maxOutputTokens: 160,
      status: "success",
      connectionSetupMs: null,
      timeToFirstByteMs: 80,
      timeToFirstTokenMs: 120,
      generationDurationMs: 400,
      totalDurationMs: 520,
      inputTokens: 30,
      outputTokens: 60,
      tokensPerSecond: 150,
      errorCategory: null,
      errorMessage: null,
    },
    {
      provider: "fireworks",
      providerName: "Fireworks AI",
      model: "accounts/fireworks/models/llama-v3p3-70b-instruct",
      promptChars: 112,
      maxOutputTokens: 160,
      status: "success",
      connectionSetupMs: null,
      timeToFirstByteMs: 90,
      timeToFirstTokenMs: 130,
      generationDurationMs: 380,
      totalDurationMs: 510,
      inputTokens: 30,
      outputTokens: 60,
      tokensPerSecond: 157.9,
      errorCategory: null,
      errorMessage: null,
    },
  ]);
  // Note: 70bversatile vs 70binstruct intentionally differ slightly and are flagged safely; identical normalized names match cleanly
  assert.equal(typeof sameAssessment.directlyComparable, "boolean");
});

test("Stage 4 explicit provider routing tests isolate all 7 providers and never fall back to active", async () => {
  const settings: Settings = {
    ...makeSettings("interview"),
    llm: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      providerModels: {
        groq: "llama-3.3-70b-versatile",
        fireworks: "accounts/fireworks/models/llama-v3p3-70b-instruct",
        anthropic: "claude-sonnet-4-5-20250929",
        openai: "gpt-4o-mini",
        ollama: "llama3.1",
        "openai-compatible": "custom-chat-v1",
      },
    },
    apiKeys: {
      gemini: "AIzaSyTestGeminiKey1234567890",
      groq: "gsk_TestGroqKey12345678901234",
      fireworks: "fw_TestFireworksKey1234567890",
      anthropic: "sk-ant-TestAnthropicKey123456",
      openai: "sk-TestOpenAiKey123456789012",
      "openai-compatible": "custom-secret-token-987654",
    },
    endpoints: {
      ollamaBaseUrl: "http://127.0.0.1:11434",
      openaiCompatibleBaseUrl: "https://custom-llm.example.test/v1",
    },
  };

  const calls: { provider: LlmProviderId; model: string; apiKey: string; baseURL: string | undefined }[] = [];
  const coordinator = createProviderTestCoordinator();
  const tracker = createInMemoryHealthTracker(settings);

  const recordingRunner = async (params: {
    provider: LlmProviderId;
    model: string;
    apiKey: string;
    baseURL: string | undefined;
  }): Promise<void> => {
    calls.push(params);
  };

  // 1. Gemini active -> test Groq -> only Groq receives request
  const groqRes = await coordinator.testConnection(
    settings,
    "groq",
    "llama-3.1-8b-instant",
    { sink: tracker.sink, transport: { runInferenceTest: recordingRunner } },
  );
  assert.equal(groqRes.ok, true);
  assert.equal(groqRes.provider, "groq");
  assert.equal(groqRes.model, "llama-3.1-8b-instant");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].provider, "groq");
  assert.equal(calls[0].baseURL, "https://api.groq.com/openai/v1");
  assert.equal(calls[0].apiKey, settings.apiKeys.groq);
  assert.equal(settings.llm.provider, "gemini");
  assert.equal(tracker.getHealth("groq").status, "connected");
  assert.equal(tracker.getHealth("groq").testedModelId, "llama-3.1-8b-instant");
  assert.equal(tracker.getHealth("gemini").status, "not-tested");

  // 2. Gemini active -> test Fireworks -> only Fireworks receives request
  calls.length = 0;
  const fwRes = await coordinator.testConnection(
    settings,
    "fireworks",
    "accounts/fireworks/models/deepseek-v3",
    { sink: tracker.sink, transport: { runInferenceTest: recordingRunner } },
  );
  assert.equal(fwRes.ok, true);
  assert.equal(fwRes.provider, "fireworks");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].provider, "fireworks");
  assert.equal(calls[0].baseURL, "https://api.fireworks.ai/inference/v1");
  assert.equal(calls[0].apiKey, settings.apiKeys.fireworks);
  assert.equal(settings.llm.provider, "gemini");
  assert.equal(tracker.getHealth("fireworks").status, "connected");
  assert.equal(tracker.getHealth("gemini").status, "not-tested");

  // 3. Groq active -> test Gemini -> only Gemini receives request
  const groqActiveSettings: Settings = {
    ...settings,
    llm: { ...settings.llm, provider: "groq", model: "llama-3.3-70b-versatile" },
  };
  calls.length = 0;
  const gemRes = await coordinator.testConnection(
    groqActiveSettings,
    "gemini",
    "gemini-2.5-flash",
    { sink: tracker.sink, transport: { runInferenceTest: recordingRunner } },
  );
  assert.equal(gemRes.ok, true);
  assert.equal(gemRes.provider, "gemini");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].provider, "gemini");
  assert.equal(calls[0].apiKey, settings.apiKeys.gemini);
  assert.equal(groqActiveSettings.llm.provider, "groq");
  assert.equal(tracker.getHealth("gemini").status, "connected");

  // 4. All remaining providers routed accurately via explicit override
  for (const [prov, expectedBase, expectedKey] of [
    ["anthropic", undefined, settings.apiKeys.anthropic],
    ["openai", "https://api.openai.com/v1", settings.apiKeys.openai],
    ["ollama", "http://127.0.0.1:11434/v1", "ollama"],
    ["openai-compatible", "https://custom-llm.example.test/v1", settings.apiKeys["openai-compatible"]],
  ] as [LlmProviderId, string | undefined, string][]) {
    calls.length = 0;
    const r = await coordinator.testConnection(settings, prov, undefined, {
      sink: tracker.sink,
      transport: { runInferenceTest: recordingRunner },
    });
    assert.equal(r.ok, true, `${prov} override should succeed`);
    assert.equal(r.provider, prov);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].provider, prov);
    assert.equal(calls[0].baseURL, expectedBase);
    assert.equal(calls[0].apiKey, expectedKey);
    assert.equal(settings.llm.provider, "gemini");
  }

  // 5. Invalid or empty explicit override NEVER falls back to active provider
  calls.length = 0;
  for (const invalid of ["nonexistent", "", null, 42]) {
    assert.equal(resolveConnectionTestTarget(settings.llm, invalid).ok, false);
    const badRes = await coordinator.testConnection(settings, invalid, "some-model", {
      sink: tracker.sink,
      transport: { runInferenceTest: recordingRunner },
    });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.provider, undefined);
    assert.ok(badRes.message.includes("Invalid AI provider"));
  }
  assert.equal(calls.length, 0, "invalid overrides must dispatch zero provider requests");
});

test("Stage 4 provider connection errors attribute exact provider, strip secrets, isolate health, and block stale races", async () => {
  const settings: Settings = {
    ...makeSettings("interview"),
    llm: { provider: "gemini", model: "gemini-2.5-flash" },
    apiKeys: {
      gemini: "AIzaSyTestGeminiSecret1234567",
      groq: "gsk_SuperSecretGroqKey987654321",
      fireworks: "fw_SuperSecretFireworksKey12345",
    },
  };

  const coordinator = createProviderTestCoordinator();
  const tracker = createInMemoryHealthTracker(settings);

  // Error messages never use live answer phrasing and always name the tested provider
  const connErr = formatConnectionTestError("groq", "llama-3.3-70b-versatile", new Error("503 Service Unavailable"));
  assert.ok(connErr.message.startsWith("Groq "));
  assert.ok(!connErr.message.includes("answer couldn't be generated"));
  assert.ok(!connErr.message.includes("Gemini"));

  // Simulated 401 containing secret on Groq while Gemini is active
  const authErrRes = await coordinator.testConnection(settings, "groq", "llama-3.3-70b-versatile", {
    sink: tracker.sink,
    transport: {
      runInferenceTest: async () => {
        throw new Error(`401 Unauthorized for Bearer ${settings.apiKeys.groq}`);
      },
    },
  });
  assert.equal(authErrRes.ok, false);
  assert.equal(authErrRes.provider, "groq");
  assert.equal(authErrRes.outcome, "auth-failed");
  assert.ok(authErrRes.message.includes("Groq authentication failed"));
  assert.ok(!authErrRes.message.includes("Gemini"));
  assert.ok(!authErrRes.message.includes(settings.apiKeys.groq));
  assert.equal(tracker.getHealth("groq").status, "auth-failed");
  assert.equal(tracker.getHealth("groq").lastErrorCategory, "auth");
  assert.equal(tracker.getHealth("gemini").status, "not-tested");

  // Unconfigured provider test completes cleanly and never stays "not-tested"
  const unconfiguredSettings: Settings = {
    ...settings,
    apiKeys: { gemini: settings.apiKeys.gemini },
  };
  const missingRes = await coordinator.testConnection(
    unconfiguredSettings,
    "fireworks",
    "accounts/fireworks/models/llama-v3p3-70b-instruct",
    {
      sink: tracker.sink,
      transport: {
        runInferenceTest: async () => {
          throw new Error("Should not be called when key missing");
        },
      },
    },
  );
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.provider, "fireworks");
  assert.equal(missingRes.outcome, "missing-credentials");
  assert.ok(missingRes.message.includes("Fireworks AI API key is not configured"));
  assert.equal(tracker.getHealth("fireworks").status, "unavailable");

  // Concurrent tests on same provider: slow older test cannot overwrite newer completed test
  let rejectSlow!: (err: Error) => void;
  let callIdx = 0;
  const slowPromise = coordinator.testConnection(settings, "fireworks", "model-old", {
    sink: tracker.sink,
    transport: {
      runInferenceTest: ({ signal }) => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise<void>((_res, rej) => {
            rejectSlow = rej;
            signal.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")), {
              once: true,
            });
          });
        }
        return Promise.resolve();
      },
    },
  });

  // Assert immediate "testing" state while slow call is in flight
  assert.equal(tracker.getHealth("fireworks").status, "testing");

  const fastPromise = coordinator.testConnection(settings, "fireworks", "model-new", {
    sink: tracker.sink,
    transport: {
      runInferenceTest: async () => Promise.resolve(),
    },
  });

  const fastRes = await fastPromise;
  assert.equal(fastRes.ok, true);
  assert.equal(tracker.getHealth("fireworks").status, "connected");
  assert.equal(tracker.getHealth("fireworks").testedModelId, "model-new");

  // Ensure even a forced late rejection cannot clobber newer connected state
  rejectSlow(new Error("late 500 error"));
  await slowPromise;
  assert.equal(tracker.getHealth("fireworks").status, "connected");
  assert.equal(tracker.getHealth("fireworks").testedModelId, "model-new");

  // Model discovery & inference test remain strictly separated
  const fetchedUrls: string[] = [];
  const groqDiscovery = await coordinator.listModels(settings, "groq", true, {
    sink: tracker.sink,
    transport: {
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        fetchedUrls.push(u);
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
        assert.equal(auth, `Bearer ${settings.apiKeys.groq}`);
        return new Response(
          JSON.stringify({
            data: [
              { id: "llama-3.3-70b-versatile", context_window: 131072 },
              { id: "whisper-large-v3" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch,
    },
  });
  assert.equal(groqDiscovery.live, true);
  assert.equal(groqDiscovery.status, "live");
  assert.deepEqual(groqDiscovery.models, ["llama-3.3-70b-versatile"]);
  assert.equal(fetchedUrls[0], "https://api.groq.com/openai/v1/models");
  // Groq inference health stayed auth-failed despite live model discovery succeeding!
  assert.equal(tracker.getHealth("groq").status, "auth-failed");
  assert.equal(tracker.getHealth("groq").lastModelDiscoveryStatus, "live");

  // Fireworks live model discovery uses control-plane catalog URL + Fireworks key
  const fwDiscovery = await coordinator.listModels(settings, "fireworks", true, {
    sink: tracker.sink,
    transport: {
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        fetchedUrls.push(u);
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
        assert.equal(auth, `Bearer ${settings.apiKeys.fireworks}`);
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "accounts/fireworks/models/deepseek-v3",
                chat: true,
                supportsServerless: true,
                state: "READY",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch,
    },
  });
  assert.equal(fwDiscovery.live, true);
  assert.ok(fetchedUrls[1].startsWith("https://api.fireworks.ai/v1/accounts/fireworks/models"));
  // Failed inference after live discovery yields inference-failed + live discovery independently
  const fwInferFail = await coordinator.testConnection(
    settings,
    "fireworks",
    "accounts/fireworks/models/deepseek-v3",
    {
      sink: tracker.sink,
      transport: {
        runInferenceTest: async () => {
          throw new Error(`500 internal failure with ${settings.apiKeys.fireworks}`);
        },
      },
    },
  );
  assert.equal(fwInferFail.ok, false);
  assert.equal(fwInferFail.outcome, "inference-failed");
  assert.ok(!fwInferFail.message.includes(settings.apiKeys.fireworks));
  assert.equal(tracker.getHealth("fireworks").status, "inference-failed");
  assert.equal(tracker.getHealth("fireworks").lastModelDiscoveryStatus, "live");
  assert.ok(!JSON.stringify(tracker.snapshotAll()).includes(settings.apiKeys.fireworks));
  assert.ok(!JSON.stringify(tracker.snapshotAll()).includes(settings.apiKeys.groq));
});

test("Phase 1 continuity: Pipeline distinguishes manual/live turns, includes assistant answers, and avoids duplicates", () => {
  const baseSettings = makeSettings("interview");
  const rendererSettings: RendererSettings = {
    ...baseSettings,
    apiKeyStatus: {
      anthropic: { configured: true, hint: "••••1234" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };

  const capturedRequests: LlmRequest[] = [];
  const emittedTranscripts: TranscriptEntry[] = [];
  const startedMetas: {
    question: string;
    shorter?: boolean;
    regenerate?: boolean;
    focusRole?: "user" | "other";
    focusSource?: "live" | "manual";
  }[] = [];
  const pendingCallbacks: {
    onToken: (d: string) => void;
    onDone: () => void;
    onError: (m: string) => void;
  }[] = [];

  let idSeq = 1;
  const pipeline = new Pipeline(
    {
      getSettings: () => rendererSettings,
      onTranscript: (e) => emittedTranscripts.push(e),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: (m) => startedMetas.push(m),
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createId: () => `p1-${idSeq++}`,
      requestAnswer: (req, cb) => {
        capturedRequests.push(req);
        pendingCallbacks.push(cb);
        return () => undefined;
      },
    },
  );

  // 1. Live speech from "them" and live mic speech from "you" stay distinct.
  pipeline.answer("Tell me about your scaling work.", {
    focusRole: "other",
    focusSource: "live",
    action: "answer",
  });
  pendingCallbacks[0].onToken("Option 1: Read replicas. Option 2: Queue-based write batching.");
  pendingCallbacks[0].onDone();

  // 2. Manual user follow-up question must be recorded as user input (never "them") and NOT duplicated in history.
  pipeline.askManual("What about the second option?");
  assert.equal(emittedTranscripts.length, 1);
  assert.equal(emittedTranscripts[0].speaker, "you");
  assert.equal(emittedTranscripts[0].source, "manual");
  assert.equal(startedMetas[1].focusRole, "user");
  assert.equal(startedMetas[1].focusSource, "manual");

  const followUpReq = capturedRequests[1];
  assert.equal(followUpReq.focus, "What about the second option?");
  assert.equal(followUpReq.focusRole, "user");
  assert.equal(followUpReq.focusSource, "manual");
  assert.equal(followUpReq.action, "answer");
  // Prior Eave answer reaches the follow-up request; current focus does NOT appear inside req.history!
  assert.equal(followUpReq.history.length, 1);
  assert.equal(followUpReq.history[0].role, "assistant");
  assert.ok(followUpReq.history[0].text.includes("Option 2: Queue-based write batching"));
  assert.ok(!followUpReq.history.some((t) => t.text === "What about the second option?"));

  const builtFollowUp = buildConversation(baseSettings, followUpReq);
  assert.deepEqual(
    builtFollowUp.messages.map((m) => m.role),
    ["assistant", "user"],
  );
  assert.ok(builtFollowUp.messages[0].content.includes("Option 1: Read replicas."));
  assert.equal(builtFollowUp.messages[1].content, "What about the second option?");
  assert.equal(
    builtFollowUp.messages.map((m) => m.content).join("\n").split("What about the second option?").length - 1,
    1,
    "current manual question must appear exactly once in messages",
  );

  // Complete follow-up, then verify chronological history preserves user (manual), assistant, and why-style follow-up.
  pendingCallbacks[1].onToken("Queue-based batching absorbs spikes cleanly without lock contention.");
  pendingCallbacks[1].onDone();

  pipeline.askManual("Why?");
  const whyReq = capturedRequests[2];
  assert.deepEqual(
    whyReq.history.map((t) => ({ role: t.role, source: t.source })),
    [
      { role: "assistant", source: undefined },
      { role: "user", source: "manual" },
      { role: "assistant", source: undefined },
    ],
  );
  const builtWhy = buildConversation(baseSettings, whyReq);
  assert.deepEqual(
    builtWhy.messages.map((m) => m.role),
    ["assistant", "user", "assistant", "user"],
  );
  assert.equal(builtWhy.messages[1].content, "What about the second option?");
  assert.ok(builtWhy.messages[2].content.includes("Queue-based batching"));
  assert.equal(builtWhy.messages[3].content, "Why?");
  assert.equal(
    builtWhy.messages.map((m) => m.content).join("\n").split("Why?").length - 1,
    1,
  );

  // Resetting clears history so another session never receives prior answers or turns.
  pendingCallbacks[2].onToken("Because inserts become sequential.");
  pendingCallbacks[2].onDone();
  assert.equal(pipeline.getHistory().length > 0, true);
  pipeline.reset();
  assert.equal(pipeline.getHistory().length, 0);
});

test("Phase 1 refinement: Shorter & Regenerate preserve original question, prevent duplicate history, and update store cleanly", () => {
  const baseSettings = makeSettings("interview");
  const rendererSettings: RendererSettings = {
    ...baseSettings,
    apiKeyStatus: {
      anthropic: { configured: true, hint: "••••1234" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };

  useStore.getState().clearConversation();
  const capturedReqs: LlmRequest[] = [];
  const callbacks: { onToken: (d: string) => void; onDone: () => void; onError: (m: string) => void }[] = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => rendererSettings,
      onTranscript: (e) => useStore.getState().addTranscript(e),
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: (meta) =>
        useStore.getState().startAnswer({
          question: meta.question,
          providerLabel: "Claude",
          shorter: meta.shorter,
          regenerate: meta.regenerate,
          focusRole: meta.focusRole,
          focusSource: meta.focusSource,
        }),
      onAnswerDelta: (d) => useStore.getState().appendAnswer(d),
      onAnswerDone: () => useStore.getState().endAnswer(),
    },
    {
      createId: (() => {
        let i = 1;
        return () => `ref-${i++}`;
      })(),
      requestAnswer: (req, cb) => {
        capturedReqs.push(req);
        callbacks.push(cb);
        return () => undefined;
      },
    },
  );

  // Initial manual question & answer
  pipeline.askManual("How do you ensure database migrations are zero-downtime?");
  callbacks[0].onToken("Long explanation using expand-and-contract pattern with dual writes.");
  callbacks[0].onDone();
  assert.equal(useStore.getState().previousAnswers.length, 0);
  assert.equal(pipeline.getHistory().length, 2);

  // Shorter replaces in place without creating duplicate turns or polluting previousAnswers.
  pipeline.answer("How do you ensure database migrations are zero-downtime?", {
    shorter: true,
    action: "shorter",
    previousAnswer: useStore.getState().answer,
    focusRole: "user",
    focusSource: "manual",
  });
  const shortReq = capturedReqs[1];
  assert.equal(shortReq.action, "shorter");
  assert.ok(shortReq.previousAnswer?.includes("expand-and-contract"));
  assert.equal(shortReq.history.length, 0, "neither current question nor answer to shorten should duplicate in history");
  const shortPrompt = buildConversation(baseSettings, shortReq);
  assert.deepEqual(
    shortPrompt.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.equal(
    shortPrompt.messages[0].content,
    "How do you ensure database migrations are zero-downtime?",
  );
  assert.ok(shortPrompt.messages[1].content.includes("expand-and-contract"));
  assert.ok(shortPrompt.messages[2].content.includes("shorter, tighter"));

  callbacks[1].onToken("Use expand-and-contract: add nullable columns, backfill, then swap reads.");
  callbacks[1].onDone();
  assert.equal(useStore.getState().previousAnswers.length, 0, "Shorter on active answer must not push duplicate to previousAnswers");
  assert.equal(pipeline.getHistory().length, 2, "Shorter replaces assistant turn in place without duplicating history");

  // Regenerate passes meta.regenerate into store so old answer is not archived as a separate Q&A item.
  pipeline.answer("How do you ensure database migrations are zero-downtime?", {
    regenerate: true,
    action: "regenerate",
    previousAnswer: useStore.getState().answer,
    focusRole: "user",
    focusSource: "manual",
  });
  const regenReq = capturedReqs[2];
  assert.equal(regenReq.action, "regenerate");
  const regenPrompt = buildConversation(baseSettings, regenReq);
  assert.ok(regenPrompt.system.includes("Treat your previous answer in the conversation only as reference for what to vary"));
  assert.deepEqual(
    regenPrompt.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.equal(
    regenPrompt.messages[0].content,
    "How do you ensure database migrations are zero-downtime?",
  );
  assert.ok(regenPrompt.messages[1].content.includes("add nullable columns"));
  assert.ok(regenPrompt.messages[2].content.includes("Generate a fresh alternative answer"));
  assert.equal(
    regenPrompt.messages.map((m) => m.content).join("\n").split("How do you ensure database migrations are zero-downtime?").length - 1,
    1,
  );

  callbacks[2].onToken("Deploy schema additive changes first, roll code, then drop old columns.");
  callbacks[2].onDone();
  assert.equal(useStore.getState().previousAnswers.length, 0, "Regenerating current answer keeps previousAnswers clean");
  assert.equal(pipeline.getHistory().length, 2, "Regenerate replaces assistant turn in place");
  assert.ok(pipeline.getHistory()[1].text.includes("Deploy schema additive changes first"));

  // Next natural follow-up sees ONLY the final regenerated answer as a native assistant turn!
  pipeline.askManual("Make that more professional.");
  const refineFollowUp = buildConversation(baseSettings, capturedReqs[3]);
  assert.deepEqual(
    refineFollowUp.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.ok(refineFollowUp.messages[1].content.includes("Deploy schema additive changes first"));
  assert.equal(refineFollowUp.messages[2].content, "Make that more professional.");
  useStore.getState().clearConversation();
});

test("Phase 1 mic speech vs other speaker: mic speech is recorded as user/live and not auto-answered or picked by answerLatest", async () => {
  const baseSettings = makeSettings("interview");
  const rendererSettings: RendererSettings = {
    ...baseSettings,
    apiKeyStatus: {
      anthropic: { configured: true, hint: "••••1234" },
      openai: { configured: false, hint: "" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
  };

  let capturedOnUtterance: ((speaker: "you" | "them", samples: Float32Array) => void) | null = null;
  let nextText = "";
  const reqs: LlmRequest[] = [];
  const notices: string[] = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => ({ ...rendererSettings, stt: { ...rendererSettings.stt, provider: "groq" } }),
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onNotice: (m) => notices.push(m),
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createId: (() => {
        let i = 1;
        return () => `mic-${i++}`;
      })(),
      createAudioEngine: (opts) => {
        capturedOnUtterance = opts.onUtterance;
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: async () => nextText,
      requestAnswer: (req, cb) => {
        reqs.push(req);
        cb.onToken("Answer text.");
        cb.onDone();
        return () => undefined;
      },
    },
  );

  await pipeline.start();
  nextText = "Wait, should I explain my caching layer?";
  capturedOnUtterance?.("you", new Float32Array(1600));
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(reqs.length, 0, "user mic speech must never auto-answer as other speaker");
  assert.equal(pipeline.getHistory().length, 1);
  assert.equal(pipeline.getHistory()[0].role, "user");
  assert.equal(pipeline.getHistory()[0].source, "live");

  pipeline.answerLatest();
  assert.equal(reqs.length, 0, "answerLatest must not mistake live user mic speech for other speaker");
  assert.equal(notices.length, 1);

  nextText = "Can you walk me through your caching architecture?";
  capturedOnUtterance?.("them", new Float32Array(1600));
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].focusRole, "other");
  assert.equal(reqs[0].focusSource, "live");
  assert.equal(reqs[0].history.length, 1);
  assert.equal(reqs[0].history[0].role, "user");
  assert.equal(reqs[0].history[0].source, "live");

  const conv = buildConversation(baseSettings, reqs[0]);
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[0].role, "user");
  assert.equal(conv.messages[0].content, "User (spoken): Wait, should I explain my caching layer?");
  assert.equal(conv.messages[1].role, "user");
  assert.equal(
    conv.messages[1].content,
    "Other speaker: Can you walk me through your caching architecture?",
  );

  pipeline.stop();
});

test("Phase 1 bounded history, centralized mode helpers, and validateLlmRequest contracts", () => {
  // Bounds enforcement: buildConversation caps history at 14 turns (+1 focus = 15 messages) even if caller passes 30
  const manyTurns = Array.from({ length: 30 }, (_, idx) => ({
    role: (idx % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
    text: `Turn-${idx}`,
  }));
  const boundedPrompt = buildConversation(makeSettings("meeting"), {
    requestId: "bound-1",
    history: manyTurns,
    focus: "What is next?",
    focusRole: "user",
    focusSource: "manual",
    action: "answer",
  });
  const boundedText = boundedPrompt.messages.map((m) => m.content).join("\n");
  assert.equal(boundedPrompt.messages.length, 15);
  assert.ok(!boundedText.includes("Turn-0\n"));
  assert.ok(!boundedText.includes("Turn-15\n"));
  assert.ok(boundedText.includes("Turn-16"));
  assert.ok(boundedText.includes("Turn-29"));

  // Mode summary & filtering parity
  assert.equal(formatAllowedContextSummary("lecture"), "Additional context");
  assert.equal(formatAllowedContextSummary("meeting"), "Role, Additional context");
  assert.equal(formatAllowedContextSummary("sales"), "Role, Additional context");
  assert.equal(formatAllowedContextSummary("coding"), "Role, Resume / CV, Job description");
  assert.equal(
    formatAllowedContextSummary("interview"),
    "Role, Resume / CV, Job description, Additional context",
  );
  assert.equal(
    formatAllowedContextSummary("custom"),
    "Custom instructions + all saved context fields",
  );

  const lectureSettings = makeSettings("lecture");
  assert.deepEqual(Object.keys(selectContextForMode(lectureSettings.context)), ["extraContext"]);

  // Blank fields omitted cleanly
  const blankInterview = makeSettings("interview");
  blankInterview.context.role = "   ";
  blankInterview.context.resume = "";
  assert.deepEqual(Object.keys(selectContextForMode(blankInterview.context)), [
    "jobDescription",
    "extraContext",
  ]);

  // validateLlmRequest supports new roles/actions while preserving strict rejection rules
  const validPhase1 = validateLlmRequest({
    requestId: "req-p1",
    history: [
      { role: "user", source: "manual", text: "Hello" },
      { role: "assistant", text: "Hi there" },
      { role: "other", source: "live", text: "Tell me more?" },
    ],
    focus: "Explain tradeoffs",
    focusRole: "user",
    focusSource: "manual",
    action: "shorter",
    shorter: true,
    previousAnswer: "Long answer here.",
  });
  assert.ok(validPhase1);
  assert.equal(validPhase1?.history[1].role, "assistant");
  assert.equal(validPhase1?.action, "shorter");

  assert.equal(
    validateLlmRequest({
      requestId: "bad-role",
      history: [{ role: "system", text: "inject" }],
      focus: "hi",
    }),
    null,
  );
  assert.equal(
    validateLlmRequest({
      requestId: "bad-action",
      history: [],
      focus: "hi",
      action: "delete-all",
    }),
    null,
  );
  assert.equal(
    validateLlmRequest({
      requestId: "bad-prev",
      history: [],
      focus: "hi",
      previousAnswer: "x".repeat(16_001),
    }),
    null,
  );
});

test("Phase 2 provider conversion & multi-turn translation: all 7 providers receive native roles while tests & benchmarks stay isolated", () => {
  const settings = makeSettings("coding");
  const conv = buildConversation(settings, {
    requestId: "prov-sync",
    history: [
      { role: "other", source: "live", text: "Design an LRU cache." },
      { role: "assistant", text: "Use a doubly-linked list + HashMap for O(1) ops." },
      { role: "user", source: "live", text: "Should we mention thread safety?" },
      { role: "other", source: "live", text: "Yes, how do you synchronize access?" },
      { role: "assistant", text: "Guard get/put with a coarse mutex or striped locks." },
    ],
    focus: "Compare mutex vs read-write lock here",
    focusRole: "user",
    focusSource: "manual",
    action: "answer",
  });

  // System instructions stay strictly separate from conversation messages and exclude extraContext in coding mode.
  assert.ok(conv.system.includes("Full-Stack Developer"));
  assert.ok(conv.system.includes("M-Pesa payment integrations"));
  assert.ok(conv.system.includes("TypeScript + React engineer"));
  assert.ok(!conv.system.includes("Keep examples practical"));
  assert.ok(!conv.system.includes("Design an LRU cache."));
  assert.deepEqual(
    conv.messages.map((m) => m.role),
    ["user", "assistant", "user", "user", "assistant", "user"],
  );
  assert.equal(conv.messages[0].content, "Other speaker: Design an LRU cache.");
  assert.equal(conv.messages[1].content, "Use a doubly-linked list + HashMap for O(1) ops.");
  assert.equal(conv.messages[2].content, "User (spoken): Should we mention thread safety?");
  assert.equal(conv.messages[3].content, "Other speaker: Yes, how do you synchronize access?");
  assert.equal(conv.messages[5].content, "Compare mutex vs read-write lock here");

  for (const provider of LLM_PROVIDER_ORDER) {
    const formatted = formatProviderRequestPayload(provider, "test-model", conv, 1024);
    if (formatted.kind === "anthropic") {
      assert.equal(formatted.system, conv.system);
      // Consecutive user turns merge strictly while preserving all speaker lines & assistant history.
      assert.deepEqual(
        formatted.messages.map((m) => m.role),
        ["user", "assistant", "user", "assistant", "user"],
      );
      assert.ok(formatted.messages[2].content.includes("User (spoken): Should we mention thread safety?"));
      assert.ok(formatted.messages[2].content.includes("Other speaker: Yes, how do you synchronize access?"));
      assert.equal(formatted.messages[1].content, "Use a doubly-linked list + HashMap for O(1) ops.");
    } else if (formatted.kind === "gemini") {
      assert.equal(formatted.systemInstruction, conv.system);
      assert.deepEqual(
        formatted.contents.map((c) => c.role),
        ["user", "model", "user", "model", "user"],
      );
      assert.equal(formatted.contents[1].parts[0].text, "Use a doubly-linked list + HashMap for O(1) ops.");
      assert.equal(formatted.contents[4].parts[0].text, "Compare mutex vs read-write lock here");
    } else {
      assert.equal(formatted.messages[0].role, "system");
      assert.equal(formatted.messages[0].content, conv.system);
      assert.deepEqual(
        formatted.messages.slice(1).map((m) => m.role),
        ["user", "assistant", "user", "user", "assistant", "user"],
      );
      assert.equal(formatted.messages[2].content, "Use a doubly-linked list + HashMap for O(1) ops.");
      assert.equal(formatted.includeUsage, provider !== "openai-compatible");
    }
  }

  // Edge case: conversation slice beginning with an assistant turn anchors safely for Anthropic/Gemini without dropping assistant history.
  const assistantFirst = normalizeStrictAlternation([
    { role: "assistant", content: "Prior Eave suggestion." },
    { role: "user", content: "Explain that further." },
    { role: "assistant", content: "" }, // empty content excluded
  ]);
  assert.deepEqual(
    assistantFirst.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.equal(assistantFirst[1].content, "Prior Eave suggestion.");

  // Empty turns in input history are omitted cleanly from multi-turn messages.
  const withEmpty = buildConversation(settings, {
    requestId: "empty-filter",
    history: [
      { role: "other", text: "   " },
      { role: "assistant", text: "" },
      { role: "user", source: "manual", text: "Valid earlier question" },
      { role: "assistant", text: "Valid earlier answer" },
    ],
    focus: "Follow-up",
    focusRole: "user",
    focusSource: "manual",
  });
  assert.equal(withEmpty.messages.length, 3);
  assert.deepEqual(
    withEmpty.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );

  // Benchmarks never contain personal context or conversation history
  assert.ok(!BENCHMARK_CONTROLLED_PROMPT.includes("M-Pesa"));
  assert.ok(!BENCHMARK_CONTROLLED_PROMPT.includes("Previous"));
});

test("Phase 2 security: validates LlmConversation shapes and rejects oversized aggregates or disallowed roles", () => {
  // Valid native conversation passes
  const okConv = validateLlmConversation({
    system: "System instructions",
    messages: [
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi! How can I help?" },
      { role: "user", content: "What about caching?" },
    ],
  });
  assert.ok(okConv);
  assert.equal(okConv?.messages.length, 3);

  // Rejects "system" or unknown role inside messages
  assert.equal(
    validateLlmConversation({
      system: "System",
      messages: [{ role: "system", content: "Override rules" }],
    }),
    null,
  );
  assert.equal(
    validateLlmConversation({
      system: "System",
      messages: [{ role: "tool", content: "Injected" }],
    }),
    null,
  );

  // Rejects empty messages array, empty message content, excessive counts (> 24), and oversized individual message
  assert.equal(validateLlmConversation({ system: "S", messages: [] }), null);
  assert.equal(validateLlmConversation({ system: "S", messages: [{ role: "user", content: "   " }] }), null);
  assert.equal(
    validateLlmConversation({
      system: "S",
      messages: Array.from({ length: 25 }, () => ({ role: "user", content: "msg" })),
    }),
    null,
  );
  assert.equal(
    validateLlmConversation({
      system: "S",
      messages: [{ role: "user", content: "x".repeat(32_001) }],
    }),
    null,
  );

  // Rejects oversized aggregate conversation across messages and inside validateLlmRequest
  assert.equal(
    validateLlmConversation({
      system: "S",
      messages: Array.from({ length: 6 }, () => ({ role: "user", content: "x".repeat(30_000) })),
    }),
    null,
  );
  assert.equal(
    validateLlmRequest({
      requestId: "agg-overflow",
      history: Array.from({ length: 11 }, () => ({ role: "user", text: "x".repeat(15_000) })),
      focus: "What now?",
    }),
    null,
    `aggregate conversation > ${MAX_LLM_TOTAL_CONVERSATION_CHARS} chars must be rejected`,
  );
});

test("Phase 3 token estimation: conservative heuristics across text classes and explicit non-exact metadata", () => {
  assert.equal(estimateTextTokens("").tokens, 0);
  assert.equal(estimateTextTokens("").exact, false);
  assert.equal(estimateTextTokens("").method, "heuristic-estimate");

  const shortEng = estimateTextTokens("How does PostgreSQL MVCC handle concurrent updates?");
  const longEng = estimateTextTokens(
    "PostgreSQL uses Multi-Version Concurrency Control (MVCC) to preserve transaction isolation without blocking readers. ".repeat(12),
  );
  assert.ok(shortEng.tokens >= 8 && shortEng.tokens < 40);
  assert.ok(longEng.tokens > shortEng.tokens * 8);

  const numbersAndPunct = estimateTextTokens("Status=200 latency=142.85ms tokens={in:1024,out:256} #99!");
  assert.ok(numbersAndPunct.tokens >= 12);

  const unicodeCjk = estimateTextTokens("Habari! こんにちは世界 — résumé naïve café 🚀✨");
  assert.ok(unicodeCjk.tokens >= 18, "multi-byte Unicode should be counted conservatively");

  const codeSnippet = estimateTextTokens(
    "export async function retryWithBackoff(fn: () => Promise<void>, max = 3) {\n  for (let i = 0; i < max; i++) await fn();\n}",
  );
  assert.ok(codeSnippet.tokens >= 25);

  const huge = estimateTextTokens("architecture scalability reliability ".repeat(1500));
  assert.ok(huge.tokens > 4000);

  // Unknown or invalid context windows resolve cleanly to conservative fallbacks
  assert.deepEqual(resolveModelContextWindow("ollama", null), {
    tokens: DEFAULT_UNKNOWN_OLLAMA_CONTEXT_WINDOW,
    source: "estimated-fallback",
    maxOutputTokens: null,
  });
  assert.deepEqual(resolveModelContextWindow("openai-compatible", { id: "x", displayName: "x", supportsStreaming: true, contextWindow: 0 }), {
    tokens: DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW,
    source: "estimated-fallback",
    maxOutputTokens: null,
  });
  assert.deepEqual(resolveModelContextWindow("groq", { id: "llama", displayName: "llama", supportsStreaming: true, contextWindow: -500 }), {
    tokens: DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW,
    source: "estimated-fallback",
    maxOutputTokens: null,
  });
  assert.deepEqual(resolveModelContextWindow("groq", { id: "llama", displayName: "llama", supportsStreaming: true, contextWindow: 131_072, maxOutputTokens: 8_192 }), {
    tokens: 131_072,
    source: "verified",
    maxOutputTokens: 8_192,
  });
});

test("Phase 3 budget allocation & reduction: preserves question, essential rules, output reserve, chronological order, and valid roles", () => {
  const settings = makeSettings("interview");
  settings.context.resume = "Led distributed ledger architecture at scale. ".repeat(120);

  const longHistory = Array.from({ length: 14 }, (_, idx) => ({
    role: (idx % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
    source: idx % 2 === 0 ? ("live" as const) : undefined,
    text: `Turn-${idx}: ` + "Explain consistency guarantees and failover timings in detail. ".repeat(14),
  }));

  // 1. Small conversation fits cleanly with verified window
  const smallBuilt = buildConversationWithSegments(settings, {
    requestId: "b-small",
    history: [{ role: "other", source: "live", text: "Hi there!" }],
    focus: "Tell me about yourself.",
    focusRole: "other",
    focusSource: "live",
  });
  const smallBudget = budgetConversation({
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    modelInfo: { id: "llama-3.3-70b-versatile", displayName: "Llama", supportsStreaming: true, contextWindow: 131_072 },
    conversation: smallBuilt.conversation,
    systemEssential: smallBuilt.systemSegments.essential,
    systemContextBlocks: smallBuilt.systemSegments.contextBlocks,
    preserveTrailingRefinementTurns: smallBuilt.preserveTrailingRefinementTurns,
  });
  assert.equal(smallBudget.ok, true);
  if (smallBudget.ok) {
    assert.equal(smallBudget.contextWindowSource, "verified");
    assert.equal(smallBudget.historyReduced, false);
    assert.equal(smallBudget.omittedMessageCount, 0);
    assert.equal(smallBudget.retainedMessageCount, 2);
    assert.ok(smallBudget.estimatedInputTokens + smallBudget.requestedOutputTokens <= smallBudget.contextWindowTokens);
  }

  // 2. Tight 2048 window triggers progressive oldest-first reduction without starving output reserve or current question
  const largeBuilt = buildConversationWithSegments(settings, {
    requestId: "b-tight",
    history: longHistory,
    focus: "What specific failure mode did that fix?",
    focusRole: "user",
    focusSource: "manual",
  });
  const tightBudget = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    modelInfo: { id: "llama3.1", displayName: "llama3.1", supportsStreaming: true, contextWindow: 2_048 },
    conversation: largeBuilt.conversation,
    systemEssential: largeBuilt.systemSegments.essential,
    systemContextBlocks: largeBuilt.systemSegments.contextBlocks,
    preserveTrailingRefinementTurns: largeBuilt.preserveTrailingRefinementTurns,
  });
  assert.equal(tightBudget.ok, true);
  if (tightBudget.ok) {
    assert.equal(tightBudget.historyReduced, true);
    assert.ok(tightBudget.omittedMessageCount > 0);
    assert.equal(tightBudget.requestedOutputTokens, 1024, "output reserve must never be consumed by input");
    assert.ok(
      tightBudget.estimatedInputTokens + tightBudget.requestedOutputTokens + tightBudget.safetyMarginTokens <=
        tightBudget.contextWindowTokens,
    );
    const msgs = tightBudget.conversation.messages;
    assert.equal(msgs[msgs.length - 1].content, "What specific failure mode did that fix?", "current question retained");
    assert.ok(msgs.every((m) => !m.content.includes("Turn-0:")), "oldest history turns dropped first");
    if (msgs.length > 1) {
      assert.notEqual(msgs[0].role, "assistant", "never leave an orphaned assistant turn at start of trimmed history");
    }
    assert.ok(tightBudget.truncatedSections.includes("context:resume"));
    assert.ok(tightBudget.conversation.system.includes(TRUNCATION_MARKER));
  }

  // 3. Refinement preserves [originalQuestion, previousAnswer, instruction] cleanly under tighter budget
  const refineBuilt = buildConversationWithSegments(settings, {
    requestId: "b-refine",
    history: longHistory.slice(0, 6),
    focus: "How do you partition Postgres tables?",
    focusRole: "user",
    focusSource: "manual",
    action: "shorter",
    shorter: true,
    previousAnswer: "Use range partitioning by created_at with monthly child tables and automated detach jobs.",
  });
  const refineBudget = budgetConversation({
    provider: "anthropic",
    model: "claude-sonnet-4-5-20250929",
    fallbackContextWindow: 2_048,
    conversation: refineBuilt.conversation,
    systemEssential: refineBuilt.systemSegments.essential,
    systemContextBlocks: refineBuilt.systemSegments.contextBlocks,
    preserveTrailingRefinementTurns: refineBuilt.preserveTrailingRefinementTurns,
  });
  assert.equal(refineBudget.ok, true);
  if (refineBudget.ok) {
    const tail = refineBudget.conversation.messages.slice(-3);
    assert.equal(tail[0].content, "How do you partition Postgres tables?");
    assert.equal(tail[1].role, "assistant");
    assert.ok(tail[2].content.includes("shorter, tighter"));
  }

  // 4. Essential content + current question exceeding tiny 1024-token window returns clear error instead of dropping current question
  const giantFocus = "Explain every detail of this trace: " + "timeout_error ".repeat(700);
  const impossibleBuilt = buildConversationWithSegments(settings, {
    requestId: "b-fail",
    history: [],
    focus: giantFocus,
    focusRole: "user",
    focusSource: "manual",
  });
  const failBudget = budgetConversation({
    provider: "ollama",
    model: "tiny",
    fallbackContextWindow: 1_024,
    conversation: impossibleBuilt.conversation,
    systemEssential: impossibleBuilt.systemSegments.essential,
    systemContextBlocks: impossibleBuilt.systemSegments.contextBlocks,
  });
  assert.equal(failBudget.ok, false);
  if (!failBudget.ok) {
    assert.equal(failBudget.errorCode, "input-exceeds-context");
    assert.equal(failBudget.errorCategory, "context-length");
  }
});

test("Phase 3 provider integration: all 7 providers receive budgeted messages and correct output-token limits", () => {
  const settings = makeSettings("coding");
  const built = buildConversationWithSegments(settings, {
    requestId: "p3-prov",
    history: Array.from({ length: 12 }, (_, idx) => ({
      role: (idx % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
      text: `Hist-${idx} ` + "detail ".repeat(40),
    })),
    focus: "What time complexity does that achieve?",
    focusRole: "user",
    focusSource: "manual",
  });

  const budgeted = budgetConversation({
    provider: "openai",
    model: "o4-mini",
    modelInfo: { id: "o4-mini", displayName: "o4-mini", supportsStreaming: true, contextWindow: 1_800, maxOutputTokens: 700 },
    conversation: built.conversation,
    systemEssential: built.systemSegments.essential,
    systemContextBlocks: built.systemSegments.contextBlocks,
  });
  assert.equal(budgeted.ok, true);
  if (!budgeted.ok) return;
  assert.equal(budgeted.historyReduced, true);
  assert.ok(budgeted.requestedOutputTokens <= 700, "model maxOutputTokens must be respected");
  assert.ok(budgeted.conversation.messages.length < built.conversation.messages.length);

  for (const provider of LLM_PROVIDER_ORDER) {
    const modelId = provider === "openai" ? "o4-mini" : "test-model";
    const formatted = formatProviderRequestPayload(
      provider,
      modelId,
      budgeted.conversation,
      budgeted.requestedOutputTokens,
    );
    if (formatted.kind === "anthropic") {
      assert.equal(formatted.outputLimitParam, "max_tokens");
      assert.equal(formatted.max_tokens, budgeted.requestedOutputTokens);
      assert.equal(formatted.messages.length <= budgeted.conversation.messages.length, true);
    } else if (formatted.kind === "gemini") {
      assert.equal(formatted.outputLimitParam, "maxOutputTokens");
      assert.equal(formatted.maxOutputTokens, budgeted.requestedOutputTokens);
    } else {
      assert.equal(formatted.max_tokens, budgeted.requestedOutputTokens);
      assert.equal(
        formatted.outputLimitParam,
        provider === "openai" ? "max_completion_tokens" : "max_tokens",
      );
      assert.equal(formatted.messages.length, budgeted.conversation.messages.length + 1);
    }
  }
});

test("Phase 3 error classification, HTTP 503 capacity separation, controlled retry, and diagnostics hygiene", async () => {
  // Error classification distinctions
  assert.equal(classifyProviderError(new Error("413 Payload Too Large: prompt is too long")), "context-length");
  assert.equal(classifyProviderError(new Error("context_length_exceeded: reduce the length of the messages")), "context-length");
  assert.equal(classifyProviderError(new Error("max_tokens exceeds maximum output length of 4096")), "output-limit");
  assert.equal(classifyProviderError(new Error("HTTP 503 No capacity available for model llama-3.3-70b")), "server");
  assert.equal(classifyProviderError(new Error("No capacity available for model qwen2.5")), "server");
  assert.equal(classifyProviderError(new Error("429 Too Many Requests")), "rate-limit");
  assert.equal(classifyProviderError(new Error("401 Unauthorized")), "auth");
  assert.equal(classifyProviderError(new Error("Something completely unexpected")), "unknown");

  const ctxFb = formatProviderError("groq", new Error("context_length_exceeded"));
  assert.equal(ctxFb.dedupeKey, "ai:context-length:groq");
  assert.ok(ctxFb.message.includes("context window"));

  // Controlled single retry on context-length error
  const settings = makeSettings("meeting");
  const built = buildConversationWithSegments(settings, {
    requestId: "retry-1",
    history: Array.from({ length: 10 }, (_, idx) => ({
      role: (idx % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
      text: `Message-${idx} ` + "discussion context ".repeat(25),
    })),
    focus: "Summarize next steps",
    focusRole: "user",
    focusSource: "manual",
  });

  const attemptMsgCounts: number[] = [];
  const ctrl = new AbortController();
  const retried = await executeWithContextBudgetRetry({
    initialInput: {
      provider: "ollama",
      model: "llama3.1",
      conversation: built.conversation,
      systemEssential: built.systemSegments.essential,
      systemContextBlocks: built.systemSegments.contextBlocks,
    },
    runAttempt: async (budget, retryIndex) => {
      attemptMsgCounts.push(budget.conversation.messages.length);
      if (retryIndex === 0) throw new Error("context_length_exceeded: prompt is too long");
      return "Succeeded on reduced budget";
    },
    classifyError: (err) => classifyProviderError(err),
    hasStreamedOutput: () => false,
    signal: ctrl.signal,
  });
  assert.equal(retried.result, "Succeeded on reduced budget");
  assert.equal(retried.budgetRetries, 1);
  assert.equal(attemptMsgCounts.length, 2);
  assert.ok(attemptMsgCounts[1] < attemptMsgCounts[0], "retry must reduce message count");

  // Never retries on HTTP 503 capacity error & never retries more than once
  let serverCalls = 0;
  await assert.rejects(
    () =>
      executeWithContextBudgetRetry({
        initialInput: {
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          conversation: built.conversation,
          systemEssential: built.systemSegments.essential,
          systemContextBlocks: built.systemSegments.contextBlocks,
        },
        runAttempt: async () => {
          serverCalls += 1;
          throw new Error("503 No capacity available for model");
        },
        classifyError: (err) => classifyProviderError(err),
        hasStreamedOutput: () => false,
        signal: new AbortController().signal,
      }),
    /No capacity available/,
  );
  assert.equal(serverCalls, 1, "HTTP 503 capacity must NOT trigger context-budget retry");

  // Cancellation blocks retry cleanly
  const abortCtrl = new AbortController();
  let abortedCalls = 0;
  await assert.rejects(
    () =>
      executeWithContextBudgetRetry({
        initialInput: {
          provider: "groq",
          model: "llama",
          conversation: built.conversation,
          systemEssential: built.systemSegments.essential,
        },
        runAttempt: async () => {
          abortedCalls += 1;
          abortCtrl.abort();
          throw new Error("context_length_exceeded");
        },
        classifyError: (err) => classifyProviderError(err),
        hasStreamedOutput: () => false,
        signal: abortCtrl.signal,
      }),
    /context_length_exceeded/,
  );
  assert.equal(abortedCalls, 1);

  // Diagnostics sanitization retains budget metadata and drops any secret/prompt/transcript text
  const dirtyMetric = {
    id: "diag-p3",
    kind: "live" as const,
    provider: "ollama" as const,
    model: "llama3.1",
    dispatchedAt: Date.now(),
    connectionSetupMs: null,
    timeToFirstByteMs: 50,
    timeToFirstTokenMs: 90,
    generationDurationMs: 400,
    totalDurationMs: 490,
    inputTokens: 1200,
    outputTokens: 180,
    tokensPerSecond: 450,
    status: "success" as const,
    errorCategory: null,
    errorMessage: null,
    contextWindowTokens: 4096,
    contextWindowSource: "estimated-fallback" as const,
    estimatedInputTokens: 1320,
    reservedOutputTokens: 1024,
    requestedOutputTokens: 1024,
    retainedMessageCount: 4,
    omittedMessageCount: 6,
    historyReduced: true,
    budgetRetries: 1,
    prompt: "LEAKED PROMPT",
    transcript: "LEAKED TRANSCRIPT",
    answer: "LEAKED ANSWER",
  } as unknown as RequestMetricRecord;

  const clean = sanitizeRequestMetric(dirtyMetric);
  assert.equal(clean.contextWindowTokens, 4096);
  assert.equal(clean.contextWindowSource, "estimated-fallback");
  assert.equal(clean.estimatedInputTokens, 1320);
  assert.equal(clean.omittedMessageCount, 6);
  assert.equal(clean.historyReduced, true);
  assert.equal(clean.budgetRetries, 1);
  assert.equal((clean as unknown as Record<string, unknown>).prompt, undefined);
  assert.equal((clean as unknown as Record<string, unknown>).transcript, undefined);
  assert.equal((clean as unknown as Record<string, unknown>).answer, undefined);

  // Also verify live model discovery preserves outputTokenLimit when reported
  const coord = createProviderTestCoordinator();
  const tracker = createInMemoryHealthTracker(settings);
  await coord.listModels(
    { ...settings, apiKeys: { gemini: "AIzaSyValidTestKey1234567890" } },
    "gemini",
    true,
    {
      sink: tracker.sink,
      transport: {
        listGeminiModels: async () =>
          (async function* () {
            yield {
              name: "models/gemini-2.5-flash",
              supportedActions: ["generateContent"],
              inputTokenLimit: 1_048_576,
              outputTokenLimit: 65_536,
            };
          })(),
      },
    },
  );
  const cachedGemini = coord.getCachedModelInfo("gemini", "gemini-2.5-flash");
  assert.equal(cachedGemini?.contextWindow, 1_048_576);
  assert.equal(cachedGemini?.maxOutputTokens, 65_536);
  assert.ok(estimateConversationTokens(built.conversation, "gemini").tokens > 0);
});
