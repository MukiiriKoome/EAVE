import test from "node:test";
import assert from "node:assert/strict";
import { parseInlineTokens, parseMarkdownBlocks, renderMarkdown } from "../src/renderer/src/lib/md";
import { useStore } from "../src/renderer/src/store";
import { looksLikeQuestion } from "../src/renderer/src/lib/questions";
import { concatFloat32, encodeWav16, resampleTo16k, rms } from "../src/renderer/src/lib/audioUtils";
import { sanitizeTranscriptText } from "../src/renderer/src/lib/pipeline";
import { formatProviderLabel, isAiReady } from "../src/renderer/src/lib/readiness";
import { buildPrompt } from "../src/main/llm/prompt";
import { detectPlatformCapabilities } from "../src/main/platform";
import type { PersonaId, RendererSettings, Settings } from "../src/shared/types";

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
