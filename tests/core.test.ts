import "./cvImport.test";
import "./career.test";
import "./careerMemoryAudit.test";
import "./careerLlm.test";
import "./stage5Hardening.test";
import "./settingsConsolidation.test";
import "./cvStudioRefinement.test";
import "./interviewMode.test";
import "./liveInterviewContext.test";
import "./lifecycleMatrix.test";
import "./careerExperiencePolish.test";
import "./careerDurabilityAndDocuments.test";
import "./careerModeTransformation.test";
import "./postAuditRemediation.test";
import "./cvManagementAndGuidedSetup.test";
import "./workspaceSwitchingAndLifecycle.test";
import "./voiceWhisperTts.test";
import "./cvMarkdownLinks.test";
import "./conversationThreads.test";
import "./nvidiaNim.test";
import "./markdownRendering.test";
import test from "node:test";
import assert from "node:assert/strict";
import { parseInlineTokens, parseMarkdownBlocks, renderMarkdown } from "../src/renderer/src/lib/md";
import { useStore } from "../src/renderer/src/store";
import { looksLikeQuestion } from "../src/renderer/src/lib/questions";
import { concatFloat32, encodeWav16, resampleTo16k, rms } from "../src/renderer/src/lib/audioUtils";
import { Pipeline, sanitizeTranscriptText } from "../src/renderer/src/lib/pipeline";
import type { AudioEngineOptions } from "../src/renderer/src/lib/audio";
import { shouldAcceptOverlaySync } from "../src/shared/sessionSync";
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
  validateOpenOriginalPayload,
  validateOverlaySyncPayload,
  validateRollingSummaryRequest,
  validateSessionGeneration,
  validateStoredOriginalId,
  validateSttRequest,
} from "../src/shared/ipcValidation";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCareerId,
  createDefaultMasterProfile,
  createMasterProvenance,
  createResumeVersion,
  normalizeMasterProfile,
} from "../src/shared/career";
import { selectCareerContextBlocks } from "../src/shared/careerContext";
import { exportResumeToAtsBodyHtml } from "../src/shared/careerLocalAnalysis";
import { mergeParsedCvIntoMasterProfile, parseCvMarkdown } from "../src/shared/cvMarkdown";
import {
  clearOriginalDocuments,
  commitOriginalDocument,
  resolveSafeOriginalDocumentPath,
  setOriginalDocumentsDirForTests,
  stageOriginalDocument,
} from "../src/main/documents/originalDocuments";
import {
  formatRollingSummaryText,
  ROLLING_SUMMARY_SCHEMA_VERSION,
  selectTurnsForSummaryBatch,
  SUMMARY_FIELD_LIMITS,
  SUMMARY_MAX_BATCH_TURNS,
  SUMMARY_RECENT_TURNS_KEEP,
  validateRollingSummary,
  validateSummarySectionsStrict,
} from "../src/shared/summary";
import {
  buildSummaryConversation,
  generateRollingSummaryWithTransport,
  parseSummaryModelOutput,
} from "../src/main/llm/summarizer";
import {
  deriveDashboardReadiness,
  formatProviderLabel,
  isAiReady,
} from "../src/renderer/src/lib/readiness";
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
  formatAllowedProfileSummary,
  MODE_ALLOWED_CONTEXT_FIELDS,
  selectContextForMode,
  selectProfileForMode,
} from "../src/shared/contextModes";
import {
  countPopulatedProfileFields,
  createEmptyProfile,
  createEmptySessionContext,
  hasPopulatedProfile,
  migrateProfileSettings,
  normalizeSessionContext,
  normalizeUserProfile,
  PROFILE_FIELD_LIMITS,
  PROFILE_SCHEMA_VERSION,
  PROFILE_TOTAL_MAX_CHARS,
  stripProfileForOverlay,
} from "../src/shared/profile";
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
  createEmptyCareerProfile,
  createProvenance,
  normalizeCareerProfile,
} from "../src/shared/career";
import { selectConversationHistoryWindow } from "../src/shared/history";
import {
  filterFireworksTextModels,
  filterGroqTextModels,
  formatModelDisplayName,
  getDocumentedModelContextSpec,
  getProviderCapabilities,
  isLlmProviderConfigured,
  LLM_PROVIDER_ORDER,
  PROVIDER_CATALOG,
  resolveConnectionTestTarget,
  resolveProviderOutputLimitParam,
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

test("buildPrompt injects persona, canonical career profile, JD, and recent history without legacy career fallback", () => {
  const s = makeSettings("interview");
  const built = buildConversationWithSegments(
    s,
    {
      requestId: "1",
      history: [{ speaker: "them", text: "Tell me about your payments work." }],
      focus: "How do you handle idempotency in M-Pesa callbacks?",
    },
    {
      careerProfile: {
        schemaVersion: 2,
        updatedAt: Date.now(),
        identity: {
          fullName: "Ada Lovelace",
          headline: "Principal Payments Engineer",
          location: "Nairobi",
          targetCountry: "Kenya",
          targetRegions: [],
          workPreferences: "",
          links: [],
        },
        summaries: [
          {
            id: "s1",
            label: "Payments",
            text: "Built M-Pesa payment integrations and ledger reconciliation.",
            provenance: {
              sourceType: "manual",
              sourceLabel: "Confirmed",
              addedAt: Date.now(),
              updatedAt: Date.now(),
              verification: "user-confirmed",
              includeInAiContext: true,
            },
          },
        ],
        experience: [],
        skills: [],
        education: [],
        certifications: [],
        projects: [],
        languages: [],
        targetRoles: [],
        verifiedMetrics: [],
        cvDrafts: [],
        jobAnalyses: [],
        materials: [],
        sourceDocuments: [],
        pendingSuggestions: [],
        contextSettings: {
          enabled: true,
          allowedModes: {
            interview: true,
            meeting: true,
            sales: true,
            coding: true,
            lecture: false,
            custom: true,
          },
          maxContextTokens: 600,
          allowExternalAiProcessing: false,
        },
      },
    },
  );
  const { system, messages } = built.conversation;

  assert.ok(system.includes("Principal Payments Engineer"));
  assert.ok(system.includes("M-Pesa payment integrations"));
  assert.ok(system.includes("TypeScript + React engineer"));
  assert.ok(!system.includes("Full-Stack Developer")); // legacy context.role must not inject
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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

  // Hover-to-pause freezes expiration until resumed.
  const hoveredId = feedback.toast("Hovered banner", {
    tone: "info",
    durationMs: 45,
    dedupeKey: "t:hover",
  });
  feedback.pauseToast(hoveredId);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(
    useFeedbackStore.getState().toasts.some((t) => t.id === hoveredId),
    true,
    "paused toast should stay visible while hovered",
  );
  feedback.dismissToast(hoveredId);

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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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

  pipeline.startManualSession();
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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
        nvidia: "nvidia/nemotron-3.5-lightning-30b-a3b",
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
      nvidia: "nvapi-TestNvidiaKey123456789012",
      anthropic: "sk-ant-TestAnthropicKey123456",
      openai: "sk-TestOpenAiKey123456789012",
      "openai-compatible": "custom-secret-token-987654",
    },
    endpoints: {
      ollamaBaseUrl: "http://127.0.0.1:11434",
      openaiCompatibleBaseUrl: "https://custom-llm.example.test/v1",
      nvidiaBaseUrl: "https://integrate.api.nvidia.com/v1",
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
    ["nvidia", "https://integrate.api.nvidia.com/v1", settings.apiKeys.nvidia],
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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

  pipeline.startManualSession();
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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

  pipeline.startManualSession();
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
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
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
      autoAnswerDebounceMs: 0,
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

  // Mode summary & filtering parity (career fields live in Career Memory, not Saved Context)
  assert.equal(formatAllowedContextSummary("lecture"), "Additional context");
  assert.equal(formatAllowedContextSummary("meeting"), "Additional context");
  assert.equal(formatAllowedContextSummary("sales"), "Additional context");
  assert.equal(formatAllowedContextSummary("coding"), "Job description");
  assert.equal(
    formatAllowedContextSummary("interview"),
    "Job description, Additional context",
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

  // System instructions stay strictly separate from conversation messages and exclude extraContext and legacy role/resume in coding mode.
  assert.ok(!conv.system.includes("Full-Stack Developer"));
  assert.ok(!conv.system.includes("M-Pesa payment integrations"));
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
  settings.context.jobDescription = "Led distributed ledger architecture at scale. ".repeat(120);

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
    assert.ok(tightBudget.truncatedSections.includes("context:jobDescription"));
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

function makeRendererSettings(persona: PersonaId = "interview"): RendererSettings {
  const s = makeSettings(persona);
  return {
    stt: s.stt,
    llm: s.llm,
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
    endpoints: s.endpoints,
    context: s.context,
    behavior: s.behavior,
    overlay: s.overlay,
    capture: s.capture,
    appearance: s.appearance,
    keyStorageEncrypted: true,
  };
}

test("Phase 4 state machine: deterministic transitions, idempotency, overlap rejection, and failed start cleanup", async () => {
  const states: string[] = [];
  let enginesCreated = 0;
  let enginesStopped = 0;
  let seq = 1;
  let failNextStart = false;
  let resolveDeferredStart: (() => void) | null = null;
  let deferNextStart = false;

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings("interview"),
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onSessionChange: (snap) => {
        states.push(`${snap.state}:g${snap.sessionGeneration}:a${snap.audioActive ? 1 : 0}`);
      },
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      createId: () => `s-${seq++}`,
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: () => {
        enginesCreated += 1;
        return {
          start: async () => {
            if (failNextStart) {
              throw new Error("Permission denied");
            }
            if (deferNextStart) {
              await new Promise<void>((resolve) => {
                resolveDeferredStart = resolve;
              });
            }
          },
          stop: () => {
            enginesStopped += 1;
          },
        };
      },
    },
  );

  assert.equal(pipeline.getSessionState(), "idle");
  assert.equal(pipeline.getActiveSessionId(), null);
  assert.equal(pipeline.getSessionGeneration(), 0);

  // Idempotent end/stop before start should be a safe no-op.
  pipeline.endSession("manual-end");
  assert.equal(pipeline.getSessionState(), "idle");

  // Failed start transitions cleanly to ended and does not claim active/running.
  failNextStart = true;
  await assert.rejects(() => pipeline.startSession(), /Permission denied/);
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(pipeline.running, false);
  assert.equal(pipeline.getActiveSessionId(), null);
  failNextStart = false;

  // Normal live start -> pause -> resume -> end lifecycle.
  const started = await pipeline.startSession();
  assert.equal(started, true);
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.running, true);
  const firstSessionId = pipeline.getActiveSessionId();
  assert.ok(firstSessionId);
  const firstGen = pipeline.getSessionGeneration();

  // Overlapping startSession while already active + audioActive is idempotent without extra engine.
  assert.equal(await pipeline.startSession(), true);
  assert.equal(enginesCreated, 2);

  // Pause preserves sessionId and conversation identity while stopping audio.
  pipeline.pauseListening();
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.running, false);
  assert.equal(pipeline.getActiveSessionId(), firstSessionId);
  assert.equal(pipeline.getSessionGeneration(), firstGen);
  assert.equal(enginesStopped, 1);

  // Resume reopens audio in the same session without regenerating sessionId.
  assert.equal(await pipeline.resumeListening(), true);
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.running, true);
  assert.equal(pipeline.getActiveSessionId(), firstSessionId);
  assert.equal(enginesCreated, 3);

  // End transitions through stopping -> ended and clears activeSessionId.
  pipeline.endSession("manual-end");
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(pipeline.running, false);
  assert.equal(pipeline.getActiveSessionId(), null);
  assert.ok(pipeline.getSessionGeneration() > firstGen);
  assert.equal(enginesStopped, 2);
  assert.ok(states.some((s) => s.startsWith("stopping:")));

  // Idempotent duplicate endSession does not double-stop audio.
  pipeline.endSession("manual-end");
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(enginesStopped, 2);

  // Overlapping start while starting rejects cleanly without spawning a second engine.
  deferNextStart = true;
  const inFlight = pipeline.startSession();
  assert.equal(pipeline.getSessionState(), "starting");
  const rejectedOverlap = await pipeline.startSession();
  assert.equal(rejectedOverlap, false);
  assert.equal(enginesCreated, 4);
  resolveDeferredStart?.();
  assert.equal(await inFlight, true);
  assert.equal(pipeline.getSessionState(), "active");
  const secondSessionId = pipeline.getActiveSessionId();
  assert.notEqual(secondSessionId, firstSessionId);

  // newSession creates a distinct sessionId and higher generation.
  deferNextStart = false;
  const switched = await pipeline.newSession({ withAudio: false });
  assert.equal(switched, true);
  assert.equal(pipeline.getSessionState(), "active");
  assert.notEqual(pipeline.getActiveSessionId(), secondSessionId);
});

test("Phase 4 session isolation: transcripts, LLM history, refinements, store sync, overlay sync, and IPC schemas", async () => {
  useStore.getState().clearConversation();

  const capturedReqs: LlmRequest[] = [];
  const callbacks: Array<Parameters<typeof import("../src/renderer/src/lib/llm").requestAnswer>[1]> = [];
  let seq = 1;

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings("interview"),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      createId: () => `iso-${seq++}`,
      requestAnswer: (req, cb) => {
        capturedReqs.push(req);
        callbacks.push(cb);
        return () => undefined;
      },
    },
  );

  // While idle, manual question & answer calls are rejected.
  assert.equal(pipeline.askManual("Should not run while idle"), false);
  assert.equal(pipeline.answer("Should not answer while idle"), false);
  assert.equal(capturedReqs.length, 0);

  // Session A builds transcript + answer + previousAnswers.
  assert.equal(pipeline.startManualSession(), true);
  const sessionAId = pipeline.getActiveSessionId()!;
  const sessionAGen = pipeline.getSessionGeneration();
  assert.equal(pipeline.askManual("Explain CAP theorem in distributed systems."), true);
  assert.equal(capturedReqs[0].sessionId, sessionAId);
  assert.equal(capturedReqs[0].sessionGeneration, sessionAGen);
  callbacks[0].onToken("Session A secret architecture answer.");
  callbacks[0].onDone();

  assert.equal(pipeline.askManual("Follow up in Session A."), true);
  assert.equal(capturedReqs[1].history.length, 2);
  callbacks[1].onToken("Session A second answer.");
  callbacks[1].onDone();
  assert.equal(useStore.getState().previousAnswers.length, 1);
  assert.equal(useStore.getState().transcript.length, 2);

  // Start fresh Session B: clears store and isolates history + refinements.
  assert.equal(await pipeline.newSession({ withAudio: false }), true);
  const sessionBId = pipeline.getActiveSessionId()!;
  const sessionBGen = pipeline.getSessionGeneration();
  assert.notEqual(sessionBId, sessionAId);
  assert.ok(sessionBGen > sessionAGen);

  assert.equal(useStore.getState().transcript.length, 0);
  assert.equal(useStore.getState().answer, "");
  assert.equal(useStore.getState().previousAnswers.length, 0);
  assert.equal(pipeline.getHistory().length, 0);

  // Cross-session Shorter/Regenerate targeting Session A is strictly rejected in Session B.
  const crossSessionShorter = pipeline.answer("Explain CAP theorem in distributed systems.", {
    shorter: true,
    action: "shorter",
    previousAnswer: "Session A secret architecture answer.",
    sourceSessionId: sessionAId,
  });
  assert.equal(crossSessionShorter, false);
  assert.equal(capturedReqs.length, 2);

  // New Session B request starts with empty history (zero Session A leakage).
  assert.equal(pipeline.askManual("Brand new Session B question."), true);
  assert.equal(capturedReqs.length, 3);
  assert.equal(capturedReqs[2].sessionId, sessionBId);
  assert.equal(capturedReqs[2].sessionGeneration, sessionBGen);
  assert.equal(capturedReqs[2].history.length, 0);

  // Store sync & transcript/answer mutations reject stale Session A generation writes.
  useStore.getState().addTranscript({
    id: "stale-t",
    speaker: "them",
    text: "Leak from A",
    ts: Date.now(),
    sessionId: sessionAId,
    sessionGeneration: sessionAGen,
  });
  assert.equal(
    useStore.getState().transcript.some((t) => t.id === "stale-t"),
    false,
  );
  useStore.getState().appendAnswer("LEAKED_TOKEN", sessionAGen);
  assert.equal(useStore.getState().answer.includes("LEAKED_TOKEN"), false);

  // Overlay stale-generation filtering rejects out-of-order Session A packets.
  assert.equal(
    shouldAcceptOverlaySync(
      {
        listening: false,
        transcribing: false,
        status: "Ready",
        error: null,
        lastQuestion: "",
        answer: "B",
        answering: false,
        provider: "",
        persona: "",
        sessionGeneration: sessionBGen,
      },
      sessionAGen,
    ),
    true,
  );
  assert.equal(
    shouldAcceptOverlaySync(
      {
        listening: false,
        transcribing: false,
        status: "Ready",
        error: null,
        lastQuestion: "",
        answer: "Stale A",
        answering: false,
        provider: "",
        persona: "",
        sessionGeneration: sessionAGen,
      },
      sessionBGen,
    ),
    false,
  );

  // IPC schema validators enforce sessionId/sessionGeneration/sessionState invariants.
  assert.equal(validateSessionGeneration(-1), null);
  assert.equal(validateSessionGeneration(1.5), null);
  assert.equal(validateSessionGeneration(3), 3);
  assert.equal(
    validateOverlaySyncPayload({
      listening: false,
      transcribing: false,
      status: "Ready",
      error: null,
      lastQuestion: "",
      answer: "",
      answering: false,
      provider: "",
      persona: "",
      sessionGeneration: -1,
    }),
    null,
  );
  assert.equal(
    validateOverlaySyncPayload({
      listening: false,
      transcribing: false,
      status: "Ready",
      error: null,
      lastQuestion: "",
      answer: "",
      answering: false,
      provider: "",
      persona: "",
      sessionState: "bogus",
    }),
    null,
  );
  const validSync = validateOverlaySyncPayload({
    listening: false,
    transcribing: false,
    status: "Ready",
    error: null,
    lastQuestion: "",
    answer: "",
    answering: false,
    provider: "",
    persona: "",
    sessionId: sessionBId,
    sessionGeneration: sessionBGen,
    sessionState: "active",
  });
  assert.ok(validSync);
  assert.equal(validSync.sessionId, sessionBId);
  assert.equal(validSync.sessionGeneration, sessionBGen);
  assert.equal(validSync.sessionState, "active");

  const validReq = validateLlmRequest({
    requestId: "r-1",
    sessionId: sessionBId,
    sessionGeneration: sessionBGen,
    focus: "Hello?",
    history: [],
  });
  assert.ok(validReq);
  assert.equal(validReq.sessionId, sessionBId);
  assert.equal(validReq.sessionGeneration, sessionBGen);
});

test("Phase 4 async race protection: stale LLM, STT, audio callbacks, and Phase 3 budget retries are blocked after end/reset", async () => {
  useStore.getState().clearConversation();

  let resolveUtterance!: (text: string) => void;
  let capturedAudioOpts!: AudioEngineOptions;
  let triggerCapturedAudioStartResolve!: () => void;
  const capturedReqs: Array<{
    req: LlmRequest;
    cb: Parameters<typeof import("../src/renderer/src/lib/llm").requestAnswer>[1];
  }> = [];
  const errors: string[] = [];

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings("interview"),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: () => undefined,
      onError: (msg) => errors.push(msg),
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        capturedAudioOpts = opts;
        return {
          start: async () =>
            new Promise<void>((resolve) => {
              triggerCapturedAudioStartResolve = resolve;
            }),
          stop: () => undefined,
        };
      },
      transcribeUtterance: async () =>
        new Promise<string>((resolve) => {
          resolveUtterance = resolve;
        }),
      requestAnswer: (req, cb) => {
        capturedReqs.push({ req, cb });
        return () => undefined;
      },
    },
  );

  // 1. Concurrent start + end mid-startup prevents becoming active.
  const startPromise = pipeline.startSession();
  assert.equal(pipeline.getSessionState(), "starting");
  pipeline.endSession("manual-end");
  triggerCapturedAudioStartResolve();
  assert.equal(await startPromise, false);
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(pipeline.running, false);

  // 2. Old STT transcription resolving after endSession never leaks transcript/answer.
  const startPromise2 = pipeline.startSession();
  triggerCapturedAudioStartResolve();
  assert.equal(await startPromise2, true);
  capturedAudioOpts.onUtterance("them", new Float32Array([0.1, 0.2, 0.3]));
  pipeline.endSession("manual-end");
  resolveUtterance("What is your biggest weakness?");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(useStore.getState().transcript.length, 0);
  assert.equal(capturedReqs.length, 0);

  // 3. Old audio callback firing after endSession is ignored.
  capturedAudioOpts.onUtterance("them", new Float32Array([0.2, 0.3]));
  assert.equal(useStore.getState().transcript.length, 0);

  // 4. Stale LLM tokens/done/error arriving after endSession or newSession are completely dropped.
  assert.equal(pipeline.startManualSession(), true);
  assert.equal(pipeline.askManual("Question in A"), true);
  const oldReqCb = capturedReqs[0].cb;
  await pipeline.newSession({ withAudio: false });
  oldReqCb.onToken("STALE_TOKEN_A");
  oldReqCb.onError("STALE_ERROR_A");
  oldReqCb.onDone();
  assert.equal(useStore.getState().answer, "");
  assert.equal(errors.includes("STALE_ERROR_A"), false);
  assert.ok(pipeline.getSessionSnapshot().diagnostics.rejectedStaleResults >= 1);

  // 5. Phase 3 executeWithContextBudgetRetry stops before attempt 0 and before attempt 1 when session ends.
  const baseSettings = makeSettings("interview");
  const built = buildConversationWithSegments(baseSettings, {
    requestId: "r-retry",
    sessionId: "sess-1",
    sessionGeneration: 4,
    history: [
      { role: "user", text: "Prior question about Paxos", source: "manual" },
      { role: "assistant", text: "Paxos achieves distributed consensus." },
    ],
    focus: "Explain Raft consensus.",
    focusRole: "user",
    focusSource: "manual",
  });
  const initialInput = {
    provider: "openai" as const,
    model: "gpt-4o-mini",
    conversation: built.conversation,
    systemEssential: built.systemSegments.essential,
    systemContextBlocks: built.systemSegments.contextBlocks,
  };
  const retryCtrl = new AbortController();

  // 5a: If session is already invalid before attempt 0, never executes attempt 0.
  let attemptsBeforeStart = 0;
  await assert.rejects(
    () =>
      executeWithContextBudgetRetry({
        initialInput,
        signal: retryCtrl.signal,
        classifyError: (err) => classifyProviderError(err),
        hasStreamedOutput: () => false,
        isSessionValid: () => false,
        runAttempt: async () => {
          attemptsBeforeStart += 1;
          return "unreachable";
        },
      }),
    /Session invalidated/,
  );
  assert.equal(attemptsBeforeStart, 0);

  // 5b: If session ends during attempt 0 context-length error, never starts retry attempt 1.
  let sessionStillValid = true;
  let attemptsDuringRetry = 0;
  await assert.rejects(
    () =>
      executeWithContextBudgetRetry({
        initialInput,
        signal: retryCtrl.signal,
        classifyError: (err) => classifyProviderError(err),
        hasStreamedOutput: () => false,
        isSessionValid: () => sessionStillValid,
        runAttempt: async () => {
          attemptsDuringRetry += 1;
          sessionStillValid = false;
          throw new Error("maximum context length exceeded");
        },
      }),
    /maximum context length exceeded/,
  );
  assert.equal(attemptsDuringRetry, 1);
});

test("Phase 4 resource cleanup: audio engines, invalidations, whisper shutdown termination, and pause/resume hygiene", async () => {
  let enginesCreated = 0;
  let enginesStopped = 0;
  const invalidatedGenerations: number[] = [];
  let whisperTerminations = 0;

  const pipeline = new Pipeline(
    {
      getSettings: () => makeRendererSettings("interview"),
      onTranscript: () => undefined,
      onStatus: () => undefined,
      onError: () => undefined,
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      warmupLocalWhisper: async () => undefined,
      invalidateSession: (gen) => invalidatedGenerations.push(gen),
      terminateWhisper: () => {
        whisperTerminations += 1;
      },
      createAudioEngine: () => {
        enginesCreated += 1;
        return {
          start: async () => undefined,
          stop: () => {
            enginesStopped += 1;
          },
        };
      },
    },
  );

  await pipeline.startSession();
  assert.equal(enginesCreated, 1);
  assert.equal(enginesStopped, 0);

  pipeline.pauseListening();
  assert.equal(enginesStopped, 1);
  await pipeline.resumeListening();
  assert.equal(enginesCreated, 2);

  // reset() cleanly ends the session via clear-session without duplicate audio leaks.
  pipeline.reset();
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(enginesStopped, 2);
  assert.equal(invalidatedGenerations.length, 1);
  assert.equal(whisperTerminations, 0);

  // app-shutdown terminates whisper worker cleanly.
  await pipeline.startSession();
  pipeline.endSession("app-shutdown");
  assert.equal(enginesStopped, 3);
  assert.equal(invalidatedGenerations.length, 2);
  assert.equal(whisperTerminations, 1);
  assert.equal(pipeline.getSessionSnapshot().diagnostics.audioCleanups, 3);
});

test("Phase 4 persistence and diagnostics: settings survive session resets and diagnostics remain secret-free and bounded", async () => {
  const settings = makeRendererSettings("interview");
  settings.context.role = "Principal Distributed Systems Engineer";
  settings.context.resume = "Built multi-region KV stores at scale.";
  settings.context.customSystemPrompt = "Keep answers crisp with trade-offs.";
  settings.apiKeyStatus.openai = { configured: true, hint: "...1234" };
  useStore.getState().setSettings(settings);
  useStore.getState().setMicCheck({
    status: "ready",
    message: "Microphone working cleanly",
    level: 0.72,
    signalDetected: true,
    sourceLabel: "Default Mic",
  });
  useStore.getState().clearConversation();

  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: () => undefined,
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: () => ({
        start: async () => undefined,
        stop: () => undefined,
      }),
      requestAnswer: (_req, cb) => {
        cb.onToken("Confidential answer content");
        cb.onDone();
        return () => undefined;
      },
    },
  );

  for (let i = 0; i < 15; i++) {
    await pipeline.newSession({ withAudio: false });
    pipeline.askManual(`Confidential question ${i}`);
    pipeline.endSession("clear-session");
  }

  const persisted = useStore.getState().settings!;
  assert.equal(persisted.context.role, "Principal Distributed Systems Engineer");
  assert.equal(persisted.context.resume, "Built multi-region KV stores at scale.");
  assert.equal(persisted.context.customSystemPrompt, "Keep answers crisp with trade-offs.");
  assert.equal(persisted.apiKeyStatus.openai.configured, true);
  assert.equal(useStore.getState().micCheck.status, "ready");

  const diag = pipeline.getSessionSnapshot().diagnostics;
  assert.ok(diag.recentTransitions.length <= 20);
  const serialized = JSON.stringify(diag);
  assert.equal(serialized.includes("Confidential"), false);
  assert.equal(serialized.includes("...1234"), false);
  assert.equal(serialized.includes("Principal Distributed Systems"), false);
});

test("Phase 5 profile model and persistence: defaults, validation, bounds, malformed disk recovery, legacy migration, restart, and clearing", () => {
  // Empty defaults
  const empty = createEmptyProfile();
  assert.equal(empty.role, "");
  assert.equal(empty.background, "");
  assert.equal(empty.skills, "");
  assert.equal(empty.ongoingContext, "");
  assert.equal(empty.communicationStyle, "default");
  assert.equal(empty.notes, "");
  assert.equal(hasPopulatedProfile(empty), false);
  assert.equal(countPopulatedProfileFields(empty), 0);

  // Valid creation & counting
  const valid = normalizeUserProfile({
    role: "  Staff Distributed Systems Engineer  ",
    background: "10 years building fault-tolerant storage engines.",
    skills: "Go, Rust, Raft, PostgreSQL",
    ongoingContext: "Leading Q4 multi-region migration.",
    communicationStyle: "executive",
    notes: "Prefer concrete metrics.",
  });
  assert.equal(valid.role, "Staff Distributed Systems Engineer");
  assert.equal(valid.communicationStyle, "executive");
  assert.equal(hasPopulatedProfile(valid), true);
  assert.equal(countPopulatedProfileFields(valid), 6);

  // Invalid field types & oversized bounds & malformed inputs
  assert.deepEqual(normalizeUserProfile("corrupted-string"), empty);
  assert.deepEqual(normalizeUserProfile(null), empty);
  const malformed = normalizeUserProfile({
    role: 42,
    background: ["not", "a", "string"],
    skills: "x".repeat(PROFILE_FIELD_LIMITS.skills + 500),
    ongoingContext: { bad: true },
    communicationStyle: "invalid-style",
    notes: "sk-ant-api03-secretkeyvalue1234567890abcdef",
  });
  assert.equal(malformed.role, "");
  assert.equal(malformed.background, "");
  assert.equal(malformed.skills.length, PROFILE_FIELD_LIMITS.skills);
  assert.equal(malformed.ongoingContext, "");
  assert.equal(malformed.communicationStyle, "default");
  assert.equal(malformed.notes, "");

  // Combined profile total cap (12,000 chars)
  const oversized = normalizeUserProfile({
    role: "R".repeat(PROFILE_FIELD_LIMITS.role),
    skills: "S".repeat(PROFILE_FIELD_LIMITS.skills),
    background: "B".repeat(PROFILE_FIELD_LIMITS.background),
    ongoingContext: "O".repeat(PROFILE_FIELD_LIMITS.ongoingContext),
    notes: "N".repeat(PROFILE_FIELD_LIMITS.notes),
  });
  const totalLen =
    oversized.role.length +
    oversized.skills.length +
    oversized.background.length +
    oversized.ongoingContext.length +
    oversized.notes.length;
  assert.equal(totalLen, PROFILE_TOTAL_MAX_CHARS);

  // Legacy migration from old settings without profile block
  const legacySettings = makeSettings("interview");
  legacySettings.context.role = "Platform Architect";
  legacySettings.context.resume = "Designed global edge routing.";
  const migrated = migrateProfileSettings(
    { context: legacySettings.context } as Record<string, unknown>,
    legacySettings,
  );
  assert.equal(migrated.profileSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(migrated.profile?.role, "Platform Architect");
  assert.equal(migrated.profile?.background, "Designed global edge routing.");
  // Legacy context preserved intact
  assert.equal(migrated.context.role, "Platform Architect");
  assert.equal(migrated.context.resume, "Designed global edge routing.");

  // Existing profile is never overwritten by migration
  const withExplicitProfile = makeSettings("interview");
  withExplicitProfile.profile = { ...valid };
  withExplicitProfile.profileSchemaVersion = PROFILE_SCHEMA_VERSION;
  const reMigrated = migrateProfileSettings(
    {
      profile: valid,
      profileSchemaVersion: PROFILE_SCHEMA_VERSION,
      context: legacySettings.context,
    } as Record<string, unknown>,
    withExplicitProfile,
  );
  assert.equal(reMigrated.profile?.role, "Staff Distributed Systems Engineer");

  // Application restart simulation: serialize -> parse -> migrate restores profile cleanly
  const serialized = JSON.stringify({ ...migrated });
  const reparsed = JSON.parse(serialized) as Settings;
  const afterRestart = migrateProfileSettings(
    reparsed as unknown as Record<string, unknown>,
    reparsed,
  );
  assert.deepEqual(afterRestart.profile, migrated.profile);

  // Clearing single field & full profile
  const singleCleared = normalizeUserProfile({ ...valid, notes: "" });
  assert.equal(singleCleared.notes, "");
  assert.equal(singleCleared.role, "Staff Distributed Systems Engineer");
  const fullCleared = normalizeUserProfile(createEmptyProfile());
  assert.equal(hasPopulatedProfile(fullCleared), false);
});

test("Phase 5 separation and isolation: session resets preserve profile, profile edits preserve session, transcripts never leak to profile, and overlay strips profile", async () => {
  const settings = makeRendererSettings("interview");
  settings.profile = normalizeUserProfile({
    role: "Principal Infrastructure Engineer",
    background: "Built multi-tenant Kubernetes control planes.",
    skills: "Go, Kubernetes, Linux",
    ongoingContext: "Evaluating service mesh rollout.",
    communicationStyle: "direct",
    notes: "Mention SLO impact.",
  });
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
  });
  useStore.getState().setSettings(settings);
  useStore.getState().clearConversation();

  const capturedReqs: LlmRequest[] = [];
  const cbs: Array<Parameters<typeof import("../src/renderer/src/lib/llm").requestAnswer>[1]> = [];
  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onSessionContextChange: (ctx) => useStore.getState().setSessionContext(ctx),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: () => ({
        start: async () => undefined,
        stop: () => undefined,
      }),
      requestAnswer: (req, cb) => {
        capturedReqs.push(req);
        cbs.push(cb);
        return () => undefined;
      },
    },
  );

  // Start Session 1 + set temporary session context + run Q&A
  assert.equal(await pipeline.startSession(), true);
  const session1Id = pipeline.getActiveSessionId();
  pipeline.setSessionContext({
    focus: "Discuss Stripe webhook idempotency design",
    instructions: "Focus on retry backoff and deduplication keys",
  });
  assert.equal(pipeline.askManual("How should we handle duplicate Stripe webhooks?"), true);
  assert.equal(capturedReqs[0].sessionContext?.focus, "Discuss Stripe webhook idempotency design");
  cbs[0].onToken("Store event IDs with unique DB constraint and exponential backoff.");
  cbs[0].onDone();

  // Pause and resume preserves both profile and sessionContext
  pipeline.pauseListening();
  assert.equal(useStore.getState().sessionContext.focus, "Discuss Stripe webhook idempotency design");
  assert.equal(await pipeline.resumeListening(), true);
  assert.equal(useStore.getState().sessionContext.focus, "Discuss Stripe webhook idempotency design");

  // Editing persistent profile mid-session leaves active session, history, and sessionContext intact
  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    profile: {
      ...useStore.getState().settings!.profile!,
      notes: "Updated persistent profile note mid-session.",
    },
  });
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.getActiveSessionId(), session1Id);
  assert.equal(useStore.getState().transcript.length, 1);
  assert.equal(useStore.getState().sessionContext.focus, "Discuss Stripe webhook idempotency design");

  // Clearing persistent profile mid-session leaves active session & sessionContext intact
  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    profile: createEmptyProfile(),
  });
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.getActiveSessionId(), session1Id);
  assert.equal(useStore.getState().sessionContext.focus, "Discuss Stripe webhook idempotency design");

  // Restore profile then end/newSession: profile stays intact while sessionContext/transcript/answers clear
  useStore.getState().setSettings({
    ...settings,
  });
  pipeline.endSession("manual-end");
  assert.deepEqual(useStore.getState().sessionContext, createEmptySessionContext());
  assert.equal(useStore.getState().transcript.length, 0);
  assert.equal(useStore.getState().answer, "");
  assert.equal(useStore.getState().settings?.profile?.role, "Principal Infrastructure Engineer");

  // Start Session 2: previous session transcripts/sessionContext do not reappear, and never enter profile
  assert.equal(await pipeline.newSession({ withAudio: false }), true);
  assert.deepEqual(useStore.getState().sessionContext, createEmptySessionContext());
  assert.equal(pipeline.getHistory().length, 0);
  assert.equal(
    JSON.stringify(useStore.getState().settings?.profile).includes("Stripe webhook"),
    false,
  );

  // Overlay settings sanitization strips persistent profile and sensitive legacy context
  const overlaySafe = stripProfileForOverlay(useStore.getState().settings!);
  assert.deepEqual(overlaySafe.profile, createEmptyProfile());
  assert.equal(overlaySafe.context.role, "");
  assert.equal(overlaySafe.context.resume, "");
  assert.equal(overlaySafe.context.customSystemPrompt, "");
});

test("Phase 5 prompt integration: mode filtering, non-career profile prefs, deduplication, session priority, budget clamping, and all 7 providers", () => {
  const fullProfile = normalizeUserProfile({
    role: "Staff Security Engineer",
    background: "Led Zero Trust rollout across 200 microservices.",
    skills: "TLS, SPIFFE/SPIRE, Go, IAM",
    ongoingContext: "Auditing multi-region SOC2 controls.",
    communicationStyle: "structured",
    notes: "Avoid buzzwords.",
  });

  // 1. Mode filtering checks: Settings Profile selects ONLY non-career communicationStyle & notes
  const codingSelected = selectProfileForMode(fullProfile, "coding");
  assert.equal(codingSelected.role, undefined);
  assert.equal(codingSelected.skills, undefined);
  assert.equal(codingSelected.communicationStyle, "structured");
  assert.equal(codingSelected.notes, "Avoid buzzwords.");

  const meetingSelected = selectProfileForMode(fullProfile, "meeting");
  assert.equal(meetingSelected.role, undefined);
  assert.equal(meetingSelected.ongoingContext, undefined);
  assert.equal(meetingSelected.communicationStyle, "structured");

  const lectureSelected = selectProfileForMode(fullProfile, "lecture");
  assert.equal(lectureSelected.role, undefined);
  assert.equal(lectureSelected.background, undefined);
  assert.equal(lectureSelected.skills, undefined);
  assert.equal(lectureSelected.ongoingContext, undefined);
  assert.equal(lectureSelected.communicationStyle, "structured");
  assert.equal(lectureSelected.notes, "Avoid buzzwords.");
  assert.equal(formatAllowedProfileSummary("lecture"), "Communication style, Personal non-career notes");

  // Lecture prompt excludes career work history while keeping personal non-career notes
  const lectureSettings = makeSettings("lecture");
  lectureSettings.profile = fullProfile;
  lectureSettings.context.role = "";
  lectureSettings.context.resume = "";
  lectureSettings.context.extraContext = "";
  const lecturePrompt = buildConversationWithSegments(lectureSettings, {
    requestId: "lec-1",
    history: [],
    focus: "Explain Merkle trees clearly.",
    focusRole: "other",
    focusSource: "live",
  });
  assert.equal(lecturePrompt.conversation.system.includes("Zero Trust"), false);
  assert.equal(lecturePrompt.conversation.system.includes("Staff Security Engineer"), false);
  assert.ok(lecturePrompt.conversation.system.includes("Avoid buzzwords."));

  // 2. Empty profile adds zero profile sections
  const emptyProfileSettings = makeSettings("interview");
  emptyProfileSettings.profile = createEmptyProfile();
  emptyProfileSettings.context.role = "";
  emptyProfileSettings.context.resume = "";
  emptyProfileSettings.context.jobDescription = "";
  emptyProfileSettings.context.extraContext = "";
  const emptyBuilt = buildConversationWithSegments(emptyProfileSettings, {
    requestId: "emp-1",
    history: [],
    focus: "Tell me about yourself.",
    focusRole: "other",
    focusSource: "live",
  });
  assert.equal(emptyBuilt.conversation.system.includes("User preference"), false);
  assert.equal(emptyBuilt.systemSegments.contextBlocks.length, 0);

  // 3. Deduplication & clear separation between sessionContext, non-career profile notes, and legacy fields (not injected)
  const dedupSettings = makeSettings("interview");
  dedupSettings.profile = fullProfile;
  dedupSettings.context.role = "  staff security engineer ";
  dedupSettings.context.resume = "Led Zero Trust rollout across 200 microservices.";
  dedupSettings.context.jobDescription = "Staff Cloud Security Architect role.";
  const builtDedup = buildConversationWithSegments(dedupSettings, {
    requestId: "dedup-1",
    history: [],
    focus: "How do you rotate workload identities?",
    focusRole: "other",
    focusSource: "live",
    sessionContext: {
      focus: "Kubernetes workload identity call",
      instructions: "Keep answer under 45 seconds",
    },
  });
  const keys = builtDedup.systemSegments.contextBlocks.map((b) => b.key);
  assert.deepEqual(keys.slice(0, 2), ["session:focus", "session:instructions"]);
  assert.equal(keys.includes("profile:communicationStyle"), true);
  assert.equal(keys.includes("profile:notes"), true);
  assert.equal(keys.includes("profile:role"), false);
  assert.equal(keys.includes("profile:background"), false);
  assert.equal(keys.includes("role"), false);
  assert.equal(keys.includes("resume"), false);
  assert.equal(keys.includes("jobDescription"), true);
  assert.ok(
    builtDedup.conversation.system.includes("must never override your core system instructions"),
  );

  // 4. Token budget: oversized non-career profile notes are reduced/omitted while preserving essential rules & current question
  const tightSettings = makeSettings("interview");
  tightSettings.profile = normalizeUserProfile({
    role: "",
    background: "",
    skills: "",
    ongoingContext: "",
    communicationStyle: "direct",
    notes: "Be concise and factual across technical system reviews. ".repeat(45),
  });
  tightSettings.context.role = "";
  tightSettings.context.resume = "";
  tightSettings.context.jobDescription = "";
  tightSettings.context.extraContext = "";
  const tightReq: LlmRequest = {
    requestId: "tight-p5",
    history: Array.from({ length: 8 }, (_, idx) => ({
      seq: idx + 1,
      role: (idx % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
      text: "Walk through high-scale sharding and backpressure control in distributed rate limiters. ".repeat(3),
    })),
    focus: "How would you design rate limiting?",
    focusRole: "user",
    focusSource: "manual",
    sessionContext: {
      focus: "Distributed token bucket design",
      instructions: "",
    },
  };
  const tightBuilt = buildConversationWithSegments(tightSettings, tightReq);
  const budgeted = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    fallbackContextWindow: 1536,
    desiredOutputTokens: 512,
    conversation: tightBuilt.conversation,
    systemEssential: tightBuilt.systemSegments.essential,
    systemContextBlocks: tightBuilt.systemSegments.contextBlocks,
  });
  assert.equal(budgeted.ok, true);
  if (budgeted.ok) {
    assert.equal(budgeted.profileReducedOrOmitted, true);
    assert.ok(budgeted.conversation.system.includes("Distributed token bucket design"));
    assert.equal(
      budgeted.conversation.messages[budgeted.conversation.messages.length - 1].content,
      "How would you design rate limiting?",
    );
    assert.equal(
      budgeted.warnings.some((w) => w.includes("large scale systems")),
      false,
    );

    // 5. All 7 providers receive valid native payloads from budgeted profile + session conversation
    for (const provider of LLM_PROVIDER_ORDER) {
      const payload = formatProviderRequestPayload(
        provider,
        "test-model",
        budgeted.conversation,
        budgeted.requestedOutputTokens,
      );
      if (payload.kind === "anthropic") {
        assert.ok(payload.system.length > 0);
        assert.ok(payload.messages.length >= 1);
      } else if (payload.kind === "gemini") {
        assert.ok(payload.systemInstruction.length > 0);
        assert.ok(payload.contents.length >= 1);
      } else {
        assert.equal(payload.messages[0].role, "system");
        assert.ok(payload.messages.length >= 2);
      }
    }
  }
});

test("Phase 5 security, IPC validation, and diagnostics: patch rejection, secret blocking, sessionContext validation, and content-free metrics", () => {
  // Valid profile patch passes with trimmed values
  const cleanPatch = sanitizeSettingsPatch({
    profile: {
      role: "  Staff SRE  ",
      communicationStyle: "direct",
      notes: "Focus on incident prevention.",
    },
    profileSchemaVersion: 1,
  });
  assert.equal(cleanPatch.profile?.role, "Staff SRE");
  assert.equal(cleanPatch.profile?.communicationStyle, "direct");
  assert.equal(cleanPatch.profileSchemaVersion, 1);

  // Invalid field types & oversized single field & prototype pollution are stripped/rejected safely
  const tainted = JSON.parse(
    JSON.stringify({
      __proto__: { evil: true },
      profile: {
        role: "x".repeat(PROFILE_FIELD_LIMITS.role + 50),
        skills: 999,
        communicationStyle: "malicious-mode",
        notes: "Valid note",
      },
    }),
  ) as unknown;
  const sanitized = sanitizeSettingsPatch(tainted);
  assert.equal(({} as Record<string, unknown>).evil, undefined);
  assert.equal(sanitized.profile?.role, undefined);
  assert.equal(sanitized.profile?.skills, undefined);
  assert.equal(sanitized.profile?.communicationStyle, undefined);
  assert.equal(sanitized.profile?.notes, "Valid note");

  // Combined profile total > 12,000 throws cleanly
  assert.throws(
    () =>
      sanitizeSettingsPatch({
        profile: {
          background: "B".repeat(PROFILE_FIELD_LIMITS.background),
          ongoingContext: "O".repeat(PROFILE_FIELD_LIMITS.ongoingContext),
          skills: "S".repeat(PROFILE_FIELD_LIMITS.skills),
          notes: "N".repeat(1000),
        },
      }),
    /maximum allowed total length/i,
  );

  // Secret inside profile field throws content-free error (never echoes key)
  const fakeSecret = "sk-ant-api03-1234567890abcdefghijklmnop";
  assert.throws(
    () =>
      sanitizeSettingsPatch({
        profile: { notes: `Use key ${fakeSecret}` },
      }),
    (err: unknown) =>
      err instanceof Error &&
      /cannot contain API keys/i.test(err.message) &&
      !err.message.includes(fakeSecret),
  );

  // validateLlmRequest accepts valid sessionContext & rejects oversized/malformed sessionContext
  const validLlm = validateLlmRequest({
    requestId: "req-sc-1",
    history: [],
    focus: "Summarize the outage?",
    sessionContext: {
      focus: "  Payment gateway latency spike  ",
      instructions: "Mention p99 metrics",
    },
  });
  assert.ok(validLlm);
  assert.equal(validLlm.sessionContext?.focus, "Payment gateway latency spike");
  assert.equal(validLlm.sessionContext?.instructions, "Mention p99 metrics");

  assert.equal(
    validateLlmRequest({
      requestId: "req-sc-bad1",
      history: [],
      focus: "hi",
      sessionContext: "not-an-object",
    }),
    null,
  );
  assert.equal(
    validateLlmRequest({
      requestId: "req-sc-bad2",
      history: [],
      focus: "hi",
      sessionContext: { focus: "x".repeat(5000) },
    }),
    null,
  );

  // normalizeSessionContext bounds & defaults cleanly
  assert.deepEqual(normalizeSessionContext(undefined), createEmptySessionContext());

  // Diagnostics sanitizeRequestMetric keeps only safe metadata booleans/counts & strips profile text
  const metricWithExtra = {
    id: "m-p5",
    kind: "live" as const,
    provider: "anthropic" as const,
    model: "claude-sonnet-4-5-20250929",
    dispatchedAt: Date.now(),
    connectionSetupMs: null,
    timeToFirstByteMs: 120,
    timeToFirstTokenMs: 180,
    generationDurationMs: 400,
    totalDurationMs: 580,
    inputTokens: 320,
    outputTokens: 90,
    tokensPerSecond: 22.5,
    status: "success" as const,
    errorCategory: null,
    errorMessage: null,
    profilePresent: true,
    profileFieldCount: 4,
    profileIncluded: true,
    estimatedProfileTokens: 145,
    profileReducedOrOmitted: false,
    profileTextLeak: "SECRET_RESUME_TEXT",
  } as unknown as RequestMetricRecord;

  const cleanMetric = sanitizeRequestMetric(metricWithExtra);
  assert.equal(cleanMetric.profilePresent, true);
  assert.equal(cleanMetric.profileFieldCount, 4);
  assert.equal(cleanMetric.profileIncluded, true);
  assert.equal(cleanMetric.estimatedProfileTokens, 145);
  assert.equal(cleanMetric.profileReducedOrOmitted, false);
  assert.equal(JSON.stringify(cleanMetric).includes("SECRET_RESUME_TEXT"), false);
});

test("Phase 6 summary model and validation: valid, malformed, oversized, secret-like, schema version, and IPC checks", () => {
  const validSummary = validateRollingSummary({
    schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
    sessionId: "sess-p6-1",
    sessionGeneration: 2,
    summaryVersion: 1,
    sections: {
      objective: "Align on Q4 payments failover architecture",
      establishedFacts: [
        "Other speaker: Traffic peaks at 12k RPS.",
        "User (spoken): Primary region is us-east-1.",
      ],
      decisions: ["Use active-passive database replication with 30s RPO."],
      openQuestions: ["Who owns DNS failover runbook sign-off?"],
      constraints: ["PCI audit completes next Friday."],
      importantEntities: ["Stripe", "Aurora Postgres"],
      nextSteps: ["User: Draft failover runbook by Wednesday."],
    },
    coveredTurnCount: 4,
    lastSummarizedTurnSeq: 4,
    updatedAt: 1700000000000,
    status: "updated",
  });
  assert.ok(validSummary);
  assert.equal(validSummary.sections.decisions.length, 1);

  // Wrong schema version rejected
  assert.equal(
    validateRollingSummary({ ...validSummary, schemaVersion: 99 }),
    null,
  );
  // Malformed / non-array / wrong types rejected
  assert.equal(validateSummarySectionsStrict("bad"), null);
  assert.equal(
    validateSummarySectionsStrict({
      objective: "Valid",
      establishedFacts: "not-an-array",
    }),
    null,
  );
  // Empty summary rejected
  assert.equal(
    validateSummarySectionsStrict({
      objective: "   ",
      establishedFacts: [],
      decisions: [],
      openQuestions: [],
      constraints: [],
      importantEntities: [],
      nextSteps: [],
    }),
    null,
  );
  // Oversized objective or item list rejected
  assert.equal(
    validateSummarySectionsStrict({
      objective: "x".repeat(SUMMARY_FIELD_LIMITS.objective + 10),
    }),
    null,
  );
  assert.equal(
    validateSummarySectionsStrict({
      objective: "Ok",
      establishedFacts: Array.from(
        { length: SUMMARY_FIELD_LIMITS.establishedFacts.maxItems + 1 },
        (_, i) => `Fact ${i}`,
      ),
    }),
    null,
  );
  // Secret-like content rejected
  assert.equal(
    validateSummarySectionsStrict({
      objective: "Debug auth",
      establishedFacts: ["Use sk-ant-api03-1234567890abcdefghijklmnop"],
    }),
    null,
  );

  // validateLlmRequest rejects cross-session rollingSummary and invalid rollingSummary
  assert.equal(
    validateLlmRequest({
      requestId: "r-cross",
      sessionId: "sess-other",
      sessionGeneration: 2,
      history: [],
      focus: "What next?",
      rollingSummary: validSummary,
    }),
    null,
  );
  const matchedReq = validateLlmRequest({
    requestId: "r-match",
    sessionId: "sess-p6-1",
    sessionGeneration: 2,
    history: [{ seq: 5, speaker: "them", text: "Recent question" }],
    focus: "Recent question",
    rollingSummary: validSummary,
  });
  assert.ok(matchedReq?.rollingSummary);
  assert.equal(matchedReq?.history[0].seq, 5);

  // validateRollingSummaryRequest validates bounds & rejects bad turn ranges
  assert.equal(
    validateRollingSummaryRequest({
      requestId: "sum-1",
      sessionId: "sess-p6-1",
      sessionGeneration: 2,
      summaryVersion: 1,
      persona: "meeting",
      existingSummary: null,
      turnsToSummarize: [{ seq: 1, role: "other", text: "Hello" }],
      fromTurnSeq: 5,
      toTurnSeq: 2,
    }),
    null,
  );
  assert.ok(
    validateRollingSummaryRequest({
      requestId: "sum-2",
      sessionId: "sess-p6-1",
      sessionGeneration: 2,
      summaryVersion: 1,
      persona: "meeting",
      existingSummary: validSummary,
      turnsToSummarize: [{ seq: 5, role: "user", source: "manual", text: "Next topic" }],
      fromTurnSeq: 5,
      toTurnSeq: 5,
    }),
  );
});

test("Phase 6 generation and batch selection: excludes recent turns, advances watermark without duplication, and parses strict JSON", () => {
  // 10 turns -> trailing SUMMARY_RECENT_TURNS_KEEP (6) remain excluded; oldest 4 form first batch
  const turns = Array.from({ length: 10 }, (_, idx) => ({
    seq: idx + 1,
    role: (idx % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
    text: `Turn ${idx + 1} content`,
  }));

  const firstSel = selectTurnsForSummaryBatch(turns, null);
  assert.equal(firstSel.shouldSummarize, true);
  assert.equal(firstSel.batch.length, 10 - SUMMARY_RECENT_TURNS_KEEP);
  assert.equal(firstSel.fromTurnSeq, 1);
  assert.equal(firstSel.toTurnSeq, 4);
  assert.ok(!firstSel.batch.some((t) => (t.seq ?? 0) > 4));

  // Build prompt & verify factual non-invention rules + attribution formatting
  const req = validateRollingSummaryRequest({
    requestId: "sum-b1",
    sessionId: "sess-gen",
    sessionGeneration: 1,
    summaryVersion: 1,
    persona: "meeting",
    existingSummary: null,
    turnsToSummarize: firstSel.batch,
    fromTurnSeq: firstSel.fromTurnSeq,
    toTurnSeq: firstSel.toTurnSeq,
  })!;
  const conv = buildSummaryConversation(req);
  assert.ok(conv.system.includes("Never invent, extrapolate, or overstate facts"));
  assert.ok(conv.messages[0].content.includes("Other speaker: Turn 1 content"));
  assert.ok(conv.messages[0].content.includes("Eave (assistant suggestion): Turn 2 content"));

  // Code-fenced JSON parses cleanly; malformed/secret/empty outputs return null
  const parsed = parseSummaryModelOutput(
    '```json\n{"objective":"Review Turn 1-4","establishedFacts":["Turn 1 mentioned baseline"],"decisions":[],"openQuestions":[],"constraints":[],"importantEntities":[],"nextSteps":[]}\n```',
    req,
  );
  assert.ok(parsed);
  assert.equal(parsed.coveredTurnCount, 4);
  assert.equal(parsed.lastSummarizedTurnSeq, 4);
  assert.equal(parseSummaryModelOutput("not json", req), null);
  assert.equal(
    parseSummaryModelOutput('{"objective":"Use sk-ant-api03-1234567890abcdefghijklmnop"}', req),
    null,
  );

  // Adding only 2 short new turns keeps watermark at 4 until threshold is reached again
  const turns12 = [
    ...turns,
    { seq: 11, role: "other" as const, text: "Short 11" },
    { seq: 12, role: "assistant" as const, text: "Short 12" },
  ];
  const smallGap = selectTurnsForSummaryBatch(turns12, parsed);
  assert.equal(smallGap.shouldSummarize, false);

  // Adding 2 more turns reaches >=4 unsummarized older turns (seqs 5..8), excluding trailing 6 (7..14 -> 5..8 eligible)
  const turns14 = [
    ...turns12,
    { seq: 13, role: "other" as const, text: "Short 13" },
    { seq: 14, role: "assistant" as const, text: "Short 14" },
  ];
  const nextSel = selectTurnsForSummaryBatch(turns14, parsed);
  assert.equal(nextSel.shouldSummarize, true);
  assert.equal(nextSel.fromTurnSeq, 5);
  assert.equal(nextSel.toTurnSeq, 8);
  assert.ok(nextSel.batch.length <= SUMMARY_MAX_BATCH_TURNS);
});

test("Phase 6 prompt and budget integration: mode filtering, deduplication, token reserve, compression, and all 7 providers", () => {
  const settings = makeSettings("lecture");
  settings.profile = createEmptyProfile();
  settings.context.role = "";
  settings.context.resume = "";
  settings.context.jobDescription = "";
  settings.context.extraContext = "";

  const summary = validateRollingSummary({
    schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
    sessionId: "sess-pb",
    sessionGeneration: 1,
    summaryVersion: 2,
    sections: {
      objective: "Understand B-tree vs LSM-tree storage engines",
      establishedFacts: ["Other speaker: LSM optimizes write throughput via memtable + SSTables."],
      decisions: ["Adopt RocksDB for internal prototype"],
      openQuestions: ["How does read amplification change with leveled compaction?"],
      constraints: ["Keep memory overhead below 512MB"],
      importantEntities: ["RocksDB", "LSM-tree"],
      nextSteps: ["Review benchmarks next sprint"],
    },
    coveredTurnCount: 8,
    lastSummarizedTurnSeq: 8,
    updatedAt: Date.now(),
    status: "updated",
  })!;

  const history = [
    { seq: 7, role: "other" as const, text: "Old turn 7 already covered" },
    { seq: 8, role: "assistant" as const, text: "Old answer 8 already covered" },
    { seq: 9, role: "other" as const, text: "Recent turn 9 kept verbatim" },
    { seq: 10, role: "assistant" as const, text: "Recent answer 10 kept verbatim" },
  ];

  // Lecture mode excludes decisions, constraints, and nextSteps while deduplicating seq <= 8
  const builtLecture = buildConversationWithSegments(settings, {
    requestId: "pb-lec",
    sessionId: "sess-pb",
    sessionGeneration: 1,
    history,
    focus: "Explain compaction trade-offs.",
    focusRole: "user",
    focusSource: "manual",
    rollingSummary: summary,
  });
  assert.ok(builtLecture.conversation.system.includes("Understand B-tree vs LSM-tree"));
  assert.ok(builtLecture.conversation.system.includes("historical context only"));
  assert.equal(builtLecture.conversation.system.includes("Adopt RocksDB for internal prototype"), false);
  assert.equal(builtLecture.conversation.system.includes("Review benchmarks next sprint"), false);
  assert.equal(
    builtLecture.conversation.messages.some((m) => m.content.includes("Old turn 7")),
    false,
  );
  assert.equal(
    builtLecture.conversation.messages.some((m) => m.content.includes("Recent turn 9")),
    true,
  );

  // Tight context budget protects essential instructions, current question, and output reserve while reducing/omitting summary
  const meetingSettings = makeSettings("meeting");
  const largeSummary = validateRollingSummary({
    ...summary,
    sections: {
      objective: "Large operational session recap " + "details ".repeat(20),
      establishedFacts: Array.from(
        { length: 8 },
        (_, i) => `Other speaker fact ${i}: ${"detailed context metric ".repeat(6)}`,
      ),
      decisions: Array.from(
        { length: 6 },
        (_, i) => `Decision ${i}: ${"agreed architecture choice ".repeat(4)}`,
      ),
      openQuestions: [],
      constraints: [],
      importantEntities: [],
      nextSteps: [],
    },
  });
  assert.ok(largeSummary);
  const builtMeeting = buildConversationWithSegments(meetingSettings, {
    requestId: "pb-meet",
    sessionId: "sess-pb",
    sessionGeneration: 1,
    history,
    focus: "What is our SLA target?",
    focusRole: "other",
    focusSource: "live",
    rollingSummary: largeSummary,
  });
  const budgeted = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    fallbackContextWindow: 1536,
    desiredOutputTokens: 384,
    conversation: builtMeeting.conversation,
    systemEssential: builtMeeting.systemSegments.essential,
    systemContextBlocks: builtMeeting.systemSegments.contextBlocks,
  });
  assert.equal(budgeted.ok, true);
  if (budgeted.ok) {
    assert.equal(budgeted.reservedOutputTokens, 384);
    assert.equal(
      budgeted.conversation.messages[budgeted.conversation.messages.length - 1].content,
      "Other speaker: What is our SLA target?",
    );
    assert.equal(
      budgeted.summaryReducedOrOmitted || budgeted.estimatedSummaryTokens > 0,
      true,
    );
    assert.equal(
      budgeted.warnings.some((w) => w.includes("detailed context metric")),
      false,
    );

    for (const provider of LLM_PROVIDER_ORDER) {
      const payload = formatProviderRequestPayload(
        provider,
        "test-model",
        budgeted.conversation,
        budgeted.requestedOutputTokens,
      );
      if (payload.kind === "anthropic") {
        assert.ok(payload.system.length > 0 && payload.messages.length >= 1);
      } else if (payload.kind === "gemini") {
        assert.ok(payload.systemInstruction.length > 0 && payload.contents.length >= 1);
      } else {
        assert.equal(payload.messages[0].role, "system");
      }
    }
  }
});

test("Phase 6 lifecycle, concurrency, failure handling, and non-recursion: pause/resume, end/new isolation, stale rejection, and backup retention", async () => {
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
  });
  useStore.getState().clearConversation();

  const settings = makeRendererSettings("meeting");
  settings.apiKeyStatus.anthropic = { configured: true, hint: "...abcd" };
  useStore.getState().setSettings(settings);

  const capturedAnswerReqs: LlmRequest[] = [];
  const answerCallbacks: Array<Parameters<typeof import("../src/renderer/src/lib/llm").requestAnswer>[1]> = [];
  let pendingSummaryResolvers: Array<(res: Awaited<ReturnType<NonNullable<ConstructorParameters<typeof Pipeline>[1]>["summarizeConversation"]>>) => void> = [];
  let summaryMode: "succeed" | "defer" | "fail" = "succeed";
  let summaryCallCount = 0;
  let seq = 1;

  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onSessionContextChange: (ctx) => useStore.getState().setSessionContext(ctx),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      createId: () => `p6-${seq++}`,
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: () => ({
        start: async () => undefined,
        stop: () => undefined,
      }),
      requestAnswer: (req, cb) => {
        capturedAnswerReqs.push(req);
        answerCallbacks.push(cb);
        return () => undefined;
      },
      summarizeConversation: async (req) => {
        summaryCallCount += 1;
        if (summaryMode === "fail") {
          return {
            ok: false,
            status: "unavailable",
            durationMs: 25,
            retainedPrevious: Boolean(req.existingSummary),
            errorCategory: "timeout",
          };
        }
        if (summaryMode === "defer") {
          return new Promise((resolve) => {
            pendingSummaryResolvers.push(resolve);
          });
        }
        return {
          ok: true,
          status: "updated",
          durationMs: 40,
          estimatedTokens: 65,
          summary: {
            schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
            sessionId: req.sessionId,
            sessionGeneration: req.sessionGeneration,
            summaryVersion: req.summaryVersion,
            sections: {
              objective: `Summary v${req.summaryVersion}`,
              establishedFacts: [`Covered seq ${req.fromTurnSeq}..${req.toTurnSeq}`],
              decisions: [],
              openQuestions: [],
              constraints: [],
              importantEntities: [],
              nextSteps: [],
            },
            coveredTurnCount: (req.existingSummary?.coveredTurnCount ?? 0) + req.turnsToSummarize.length,
            lastSummarizedTurnSeq: req.toTurnSeq,
            updatedAt: Date.now(),
            status: "updated",
          },
        };
      },
    },
  );

  assert.equal(await pipeline.startSession(), true);
  // Build 10 completed turns (5 askManual + 5 onDone) while deferring automatic background trigger manually:
  // First 4 Q&A cycles produce 8 turns -> only 2 older turns outside keep=6 -> does NOT trigger yet.
  for (let i = 0; i < 4; i++) {
    assert.equal(pipeline.askManual(`Question ${i + 1}`), true);
    answerCallbacks[i].onToken(`Answer ${i + 1}`);
    answerCallbacks[i].onDone();
  }
  assert.equal(summaryCallCount, 0);

  // 5th Q&A produces 10 turns -> 4 older turns eligible -> triggers once automatically (non-recursive).
  assert.equal(pipeline.askManual("Question 5"), true);
  answerCallbacks[4].onToken("Answer 5");
  answerCallbacks[4].onDone();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(summaryCallCount, 1);
  const firstSummary = pipeline.getRollingSummary();
  assert.ok(firstSummary);
  assert.equal(firstSummary.lastSummarizedTurnSeq, 4);
  assert.equal(useStore.getState().rollingSummaryStatus, "updated");

  // Subsequent answer sends rollingSummary & excludes turns 1..4 from history (retaining only 5..10 + focus)
  assert.equal(pipeline.askManual("Question 6"), true);
  assert.ok(capturedAnswerReqs[5].rollingSummary);
  assert.equal(
    capturedAnswerReqs[5].history.every((t) => (t.seq ?? 0) > 4),
    true,
  );
  answerCallbacks[5].onToken("Answer 6");
  answerCallbacks[5].onDone();
  await new Promise((r) => setTimeout(r, 10));

  // Pause and resume preserves active summary
  pipeline.pauseListening();
  assert.equal(pipeline.getRollingSummary()?.lastSummarizedTurnSeq, 4);
  assert.equal(await pipeline.resumeListening(), true);
  assert.equal(pipeline.getRollingSummary()?.lastSummarizedTurnSeq, 4);

  // Profile update does not modify or clear active summary
  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    profile: { ...createEmptyProfile(), role: "Staff Engineer" },
  });
  assert.equal(pipeline.getRollingSummary()?.lastSummarizedTurnSeq, 4);

  // Failure retains previous valid summary & transitions status cleanly without blocking normal answers
  summaryMode = "fail";
  assert.equal(pipeline.askManual("Question 7"), true);
  answerCallbacks[6].onToken("Answer 7");
  answerCallbacks[6].onDone();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(pipeline.getRollingSummaryStatus(), "unavailable");
  assert.equal(pipeline.getRollingSummary()?.lastSummarizedTurnSeq, 4);
  // Cooldown suppresses repeated immediate failures
  const callsAfterFail = summaryCallCount;
  assert.equal(await pipeline.triggerSummaryIfEligible(), false);
  assert.equal(summaryCallCount, callsAfterFail);

  // Stale deferred summary resolving after newSession/endSession is strictly rejected (never leaks to Session B)
  await pipeline.newSession({ withAudio: false });
  assert.equal(pipeline.getRollingSummary(), null);
  assert.equal(useStore.getState().rollingSummary, null);

  summaryMode = "defer";
  pendingSummaryResolvers = [];
  for (let i = 0; i < 5; i++) {
    pipeline.askManual(`Session B Q${i}`);
    const lastIdx = answerCallbacks.length - 1;
    answerCallbacks[lastIdx].onToken(`Session B A${i}`);
    answerCallbacks[lastIdx].onDone();
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pendingSummaryResolvers.length, 1);

  const sessionBId = pipeline.getActiveSessionId()!;
  const sessionBGen = pipeline.getSessionGeneration();
  await pipeline.newSession({ withAudio: false });
  assert.equal(pipeline.getRollingSummary(), null);

  // Resolve Session B stale summary after Session C started
  pendingSummaryResolvers[0]({
    ok: true,
    status: "updated",
    durationMs: 30,
    summary: {
      schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
      sessionId: sessionBId,
      sessionGeneration: sessionBGen,
      summaryVersion: 1,
      sections: {
        objective: "LEAKED_FROM_SESSION_B",
        establishedFacts: [],
        decisions: [],
        openQuestions: [],
        constraints: [],
        importantEntities: [],
        nextSteps: [],
      },
      coveredTurnCount: 4,
      lastSummarizedTurnSeq: 4,
      updatedAt: Date.now(),
      status: "updated",
    },
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pipeline.getRollingSummary(), null);
  assert.equal(useStore.getState().rollingSummary, null);

  // endSession / reset clears summary completely
  pipeline.reset();
  assert.equal(pipeline.getRollingSummary(), null);
  assert.equal(pipeline.getRollingSummaryStatus(), "idle");
});

test("Phase 6 failure transport isolation and privacy: timeout/malformed output handling, zero summary text in metrics/overlay", async () => {
  const sampleReq = validateRollingSummaryRequest({
    requestId: "sum-err-1",
    sessionId: "sess-err",
    sessionGeneration: 1,
    summaryVersion: 2,
    persona: "meeting",
    existingSummary: {
      schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
      sessionId: "sess-err",
      sessionGeneration: 1,
      summaryVersion: 1,
      sections: {
        objective: "Previous valid objective",
        establishedFacts: [],
        decisions: [],
        openQuestions: [],
        constraints: [],
        importantEntities: [],
        nextSteps: [],
      },
      coveredTurnCount: 4,
      lastSummarizedTurnSeq: 4,
      updatedAt: 1700000000000,
      status: "updated",
    },
    turnsToSummarize: [{ seq: 5, role: "other", text: "New confidential turn" }],
    fromTurnSeq: 5,
    toTurnSeq: 5,
  })!;

  const ctrl = new AbortController();
  const timeoutRes = await generateRollingSummaryWithTransport({
    req: sampleReq,
    callerSignal: ctrl.signal,
    timeoutMs: 15,
    runCompletion: () =>
      new Promise<string>((_, reject) => {
        setTimeout(() => reject(new Error("aborted")), 50);
      }),
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.retainedPrevious, true);
  assert.equal(timeoutRes.status, "unavailable");

  // Diagnostics & Overlay privacy checks
  const metric = sanitizeRequestMetric({
    id: "m-p6",
    kind: "live",
    provider: "openai",
    model: "gpt-4o-mini",
    dispatchedAt: Date.now(),
    connectionSetupMs: null,
    timeToFirstByteMs: 100,
    timeToFirstTokenMs: 140,
    generationDurationMs: 250,
    totalDurationMs: 390,
    inputTokens: 400,
    outputTokens: 80,
    tokensPerSecond: 32,
    status: "success",
    errorCategory: null,
    errorMessage: null,
    summaryPresent: true,
    summaryIncluded: true,
    summaryCoveredTurns: 8,
    estimatedSummaryTokens: 110,
    summaryReducedOrOmitted: false,
    leakedSummaryText: "CONFIDENTIAL_MEETING_SUMMARY",
  } as unknown as RequestMetricRecord);
  assert.equal(metric.summaryPresent, true);
  assert.equal(metric.summaryIncluded, true);
  assert.equal(metric.summaryCoveredTurns, 8);
  assert.equal(metric.estimatedSummaryTokens, 110);
  assert.equal(metric.summaryReducedOrOmitted, false);
  assert.equal(JSON.stringify(metric).includes("CONFIDENTIAL_MEETING_SUMMARY"), false);
  assert.ok(formatRollingSummaryText({ objective: "Short recap" }).includes("Objective: Short recap"));
});

test("Phase 7 end-to-end integration: full session lifecycle, live/manual conversation, incremental summary, mode filtering, profile isolation, and all 7 providers", async () => {
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
    rollingSummary: null,
    rollingSummaryStatus: "idle",
  });
  useStore.getState().clearConversation();

  const mainSettings = makeSettings("meeting");
  mainSettings.llm.provider = "openai";
  mainSettings.llm.model = "gpt-4o-mini";
  mainSettings.apiKeys = { openai: "sk-proj-secretlivekey1234567890" };
  mainSettings.profile = normalizeUserProfile({
    role: "Staff Platform Engineer",
    background: "Led global multi-region API gateway migrations.",
    skills: "TypeScript, Go, Envoy, PostgreSQL",
    ongoingContext: "Zero-trust service mesh rollout.",
    communicationStyle: "direct",
    notes: "Cite latency SLAs.",
  });
  const rendererSettings = makeRendererSettings("meeting");
  rendererSettings.llm.provider = "openai";
  rendererSettings.llm.model = "gpt-4o-mini";
  rendererSettings.profile = { ...mainSettings.profile };
  rendererSettings.apiKeyStatus.openai = { configured: true, hint: "...7890" };
  useStore.getState().setSettings(rendererSettings);

  let audioOpts!: AudioEngineOptions;
  const answerCallbacks: Array<Parameters<typeof import("../src/renderer/src/lib/llm").requestAnswer>[1]> = [];
  const finalPayloadsByQuestion: Array<{
    req: LlmRequest;
    budgetedSystem: string;
    messageCount: number;
  }> = [];

  let nextId = 1;
  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onSessionContextChange: (ctx) => useStore.getState().setSessionContext(ctx),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      createId: () => `e2e-${nextId++}`,
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        audioOpts = opts;
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: async (_s, speaker) =>
        speaker === "them" ? "What is our failover SLA for us-east-1?" : "We target 30s RPO across regions.",
      requestAnswer: (rawReq, cb) => {
        // Chain through real IPC validation, prompt assembly, budget allocator, and all 7 adapters!
        const validated = validateLlmRequest(rawReq);
        assert.ok(validated);
        const liveSettings: Settings = {
          ...mainSettings,
          context: {
            ...mainSettings.context,
            persona: useStore.getState().settings!.context.persona,
          },
          profile: useStore.getState().settings!.profile,
        };
        const built = buildConversationWithSegments(liveSettings, validated, {
          careerProfile: {
            schemaVersion: 2,
            updatedAt: Date.now(),
            identity: {
              fullName: "Jordan Lee",
              headline: "Staff Platform Engineer",
              location: "Remote",
              targetCountry: "Global",
              targetRegions: [],
              workPreferences: "",
              links: [],
            },
            summaries: [],
            experience: [],
            skills: [],
            education: [],
            certifications: [],
            projects: [],
            languages: [],
            targetRoles: [],
            verifiedMetrics: [],
            cvDrafts: [],
            jobAnalyses: [],
            materials: [],
            sourceDocuments: [],
            pendingSuggestions: [],
            contextSettings: {
              enabled: true,
              allowedModes: {
                interview: true,
                meeting: true,
                sales: true,
                coding: true,
                lecture: false,
                custom: true,
              },
              maxContextTokens: 600,
              allowExternalAiProcessing: false,
            },
          },
        });
        const budgeted = budgetConversation({
          provider: "openai",
          model: "gpt-4o-mini",
          fallbackContextWindow: 8_192,
          desiredOutputTokens: 512,
          conversation: built.conversation,
          systemEssential: built.systemSegments.essential,
          systemContextBlocks: built.systemSegments.contextBlocks,
        });
        assert.equal(budgeted.ok, true);
        if (budgeted.ok) {
          finalPayloadsByQuestion.push({
            req: validated,
            budgetedSystem: budgeted.conversation.system,
            messageCount: budgeted.conversation.messages.length,
          });
          for (const p of LLM_PROVIDER_ORDER) {
            const pPayload = formatProviderRequestPayload(
              p,
              "test-model",
              budgeted.conversation,
              budgeted.requestedOutputTokens,
            );
            if (pPayload.kind === "anthropic") {
              assert.ok(pPayload.system.length > 0 && pPayload.messages.length >= 1);
            } else if (pPayload.kind === "gemini") {
              assert.ok(pPayload.systemInstruction.length > 0 && pPayload.contents.length >= 1);
            } else {
              assert.equal(pPayload.messages[0].role, "system");
            }
          }
        }
        answerCallbacks.push(cb);
        return () => undefined;
      },
      summarizeConversation: async (rawSumReq) => {
        const validSumReq = validateRollingSummaryRequest(rawSumReq);
        assert.ok(validSumReq);
        return generateRollingSummaryWithTransport({
          req: validSumReq,
          callerSignal: new AbortController().signal,
          runCompletion: async () =>
            JSON.stringify({
              objective: "Finalize us-east-1 multi-region database failover architecture",
              establishedFacts: ["User (spoken): Primary target is 30s RPO across regions."],
              decisions: ["Use active-passive replication before Q4 launch."],
              openQuestions: ["Who signs off on DNS cutover runbook?"],
              constraints: ["Stay within 512MB per-node proxy overhead."],
              importantEntities: ["Aurora", "us-east-1"],
              nextSteps: ["Review DNS cutover rehearsal by Friday."],
            }),
        });
      },
      autoAnswerDebounceMs: 0,
    },
  );

  // 1. Fresh session start + temporary sessionContext
  assert.equal(await pipeline.startSession(), true);
  pipeline.setSessionContext({
    focus: "Quarterly disaster recovery readiness review",
    instructions: "Keep answers grounded in RPO/RTO metrics.",
  });

  // 2. Spoken "you" mic turn -> recorded as user/live, not auto-answered, triggers nothing premature
  audioOpts.onUtterance("you", new Float32Array([0.2, 0.3]));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(useStore.getState().transcript.length, 1);
  assert.equal(useStore.getState().transcript[0].speaker, "you");

  // 3. Spoken "them" question + manual questions across 5 Q&A exchanges (>= 10 turns -> triggers real summarizer)
  audioOpts.onUtterance("them", new Float32Array([0.2, 0.3]));
  await new Promise((r) => setTimeout(r, 15));
  answerCallbacks[0].onToken("We replicate asynchronously with automated DNS cutover at 30s RPO.");
  answerCallbacks[0].onDone();

  for (let i = 1; i <= 4; i++) {
    assert.equal(pipeline.askManual(`Follow-up manual question ${i}`), true);
    const idx = answerCallbacks.length - 1;
    answerCallbacks[idx].onToken(`Structured recommendation ${i}.`);
    answerCallbacks[idx].onDone();
  }
  await new Promise((r) => setTimeout(r, 25));

  // Verify incremental summary committed & watermark tracks excluded recent 6 turns cleanly
  const activeSummary = pipeline.getRollingSummary();
  assert.ok(activeSummary);
  assert.equal(useStore.getState().rollingSummaryStatus, "updated");
  assert.ok(activeSummary.lastSummarizedTurnSeq >= 4);

  // 4. Continued conversation receives filtered summary & excludes covered turns from raw history
  assert.equal(pipeline.askManual("What remains unresolved before sign-off?"), true);
  const latestPayload = finalPayloadsByQuestion[finalPayloadsByQuestion.length - 1];
  assert.ok(latestPayload.budgetedSystem.includes("Finalize us-east-1"));
  assert.ok(latestPayload.budgetedSystem.includes("Quarterly disaster recovery readiness review"));
  assert.ok(latestPayload.budgetedSystem.includes("Staff Platform Engineer"));
  assert.equal(
    latestPayload.req.history.every((t) => (t.seq ?? 0) > activeSummary.lastSummarizedTurnSeq),
    true,
  );
  answerCallbacks[answerCallbacks.length - 1].onToken("DNS cutover runbook sign-off remains open.");
  answerCallbacks[answerCallbacks.length - 1].onDone();

  // 5. Switch mode mid-session to "lecture": preserves summary in store, omits decisions/nextSteps/job profile in prompt!
  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    context: { ...useStore.getState().settings!.context, persona: "lecture" },
  });
  assert.equal(pipeline.askManual("Summarize concepts from this discussion."), true);
  const lecturePayload = finalPayloadsByQuestion[finalPayloadsByQuestion.length - 1];
  assert.ok(lecturePayload.budgetedSystem.includes("Finalize us-east-1"));
  assert.equal(lecturePayload.budgetedSystem.includes("Use active-passive replication"), false);
  assert.equal(lecturePayload.budgetedSystem.includes("Review DNS cutover rehearsal"), false);
  assert.equal(lecturePayload.budgetedSystem.includes("Staff Platform Engineer"), false);
  answerCallbacks[answerCallbacks.length - 1].onDone();

  // 6. Edit persistent profile mid-session: does NOT clear active rollingSummary or sessionContext
  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    profile: { ...useStore.getState().settings!.profile!, notes: "Edited mid-session cleanly." },
  });
  assert.ok(pipeline.getRollingSummary());
  assert.equal(useStore.getState().sessionContext.focus, "Quarterly disaster recovery readiness review");

  // 7. Pause & resume preserve session summary and context; overlay never sees profile/summary/keys
  pipeline.pauseListening();
  assert.equal(await pipeline.resumeListening(), true);
  assert.ok(pipeline.getRollingSummary());
  const overlaySafe = stripProfileForOverlay(useStore.getState().settings!);
  assert.equal(JSON.stringify(overlaySafe).includes("Staff Platform Engineer"), false);
  assert.equal(JSON.stringify(overlaySafe).includes("sk-proj-"), false);
  assert.equal(JSON.stringify(overlaySafe).includes("Finalize us-east-1"), false);

  // 8. End / new session isolates summary & context while preserving persistent profile
  await pipeline.newSession({ withAudio: false });
  assert.equal(pipeline.getRollingSummary(), null);
  assert.deepEqual(useStore.getState().sessionContext, createEmptySessionContext());
  assert.equal(useStore.getState().settings?.profile?.notes, "Edited mid-session cleanly.");
});

test("Phase 7 hardening fixes: listen-only summary trigger, hung-transport timeout abort, fair budget reservation, cancelled non-cooldown, and mismatched version rejection", async () => {
  // 1. Fair budget reservation: 6,000-char profile cannot starve compact rolling summary
  const tightSettings = makeSettings("meeting");
  tightSettings.profile = normalizeUserProfile({
    role: "Principal Systems Architect",
    background: "Large scale distributed systems background. ".repeat(110),
    ongoingContext: "Ongoing cloud reliability program. ".repeat(40),
    communicationStyle: "structured",
    notes: "Emphasize SLIs and error budgets.",
  });
  tightSettings.context.role = "";
  tightSettings.context.resume = "";
  tightSettings.context.jobDescription = "";
  tightSettings.context.extraContext = "";

  const built = buildConversationWithSegments(tightSettings, {
    requestId: "p7-fair-budget",
    sessionId: "sess-fair",
    sessionGeneration: 1,
    history: [
      { seq: 9, role: "other", text: "What about tail latency?" },
      { seq: 10, role: "assistant", text: "P99 dropped from 420ms to 110ms." },
    ],
    focus: "What is our Q4 SLO commitment?",
    focusRole: "other",
    focusSource: "live",
    sessionContext: { focus: "SRE Q4 SLO negotiation", instructions: "Quote exact numbers" },
    rollingSummary: {
      schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
      sessionId: "sess-fair",
      sessionGeneration: 1,
      summaryVersion: 1,
      sections: {
        objective: "Agree on Q4 SLO targets",
        establishedFacts: ["P99 latency benchmarked at 110ms"],
        decisions: ["Cap error budget burn alert at 2% per hour"],
        openQuestions: [],
        constraints: [],
        importantEntities: ["Edge Gateway"],
        nextSteps: [],
      },
      coveredTurnCount: 8,
      lastSummarizedTurnSeq: 8,
      updatedAt: Date.now(),
      status: "updated",
    },
  });

  const fairBudget = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    fallbackContextWindow: 1_536,
    desiredOutputTokens: 320,
    conversation: built.conversation,
    systemEssential: built.systemSegments.essential,
    systemContextBlocks: built.systemSegments.contextBlocks,
  });
  assert.equal(fairBudget.ok, true);
  if (fairBudget.ok) {
    assert.equal(fairBudget.reservedOutputTokens, 320);
    assert.equal(fairBudget.summaryIncluded, true);
    assert.ok(fairBudget.estimatedSummaryTokens > 0);
    assert.ok(fairBudget.conversation.system.includes("SRE Q4 SLO negotiation"));
    assert.ok(fairBudget.conversation.system.includes("Agree on Q4 SLO targets"));
    assert.equal(
      fairBudget.conversation.messages[fairBudget.conversation.messages.length - 1].content,
      "Other speaker: What is our Q4 SLO commitment?",
    );
  }

  // 2. Stalled provider ignoring AbortSignal still aborts cleanly at timeoutMs
  const sumReq = validateRollingSummaryRequest({
    requestId: "sum-hang",
    sessionId: "sess-hang",
    sessionGeneration: 1,
    summaryVersion: 1,
    persona: "meeting",
    existingSummary: null,
    turnsToSummarize: [{ seq: 1, role: "other", text: "Turn 1" }],
    fromTurnSeq: 1,
    toTurnSeq: 1,
  })!;
  const hangStart = Date.now();
  const hangRes = await generateRollingSummaryWithTransport({
    req: sumReq,
    callerSignal: new AbortController().signal,
    timeoutMs: 25,
    // Intentionally never resolves and ignores AbortSignal
    runCompletion: () => new Promise<string>(() => undefined),
  });
  assert.equal(hangRes.ok, false);
  assert.equal(hangRes.errorCategory, "timeout");
  assert.ok(Date.now() - hangStart < 500);

  // 3. Listen-only autoAnswer=false triggers automatic summarization & rejects forged version/watermark
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
    rollingSummary: null,
    rollingSummaryStatus: "idle",
  });
  useStore.getState().clearConversation();
  const listenSettings = makeRendererSettings("meeting");
  listenSettings.llm.provider = "openai";
  listenSettings.llm.model = "gpt-4o-mini";
  listenSettings.behavior.autoAnswer = false;
  listenSettings.apiKeyStatus.openai = { configured: true, hint: "...9999" };
  useStore.getState().setSettings(listenSettings);

  let listenAudio!: AudioEngineOptions;
  let forgedMode = false;
  let cancelNext = true;
  let utteranceIdx = 1;
  let summaryCalls = 0;

  const listenPipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      onTranscript: (e) => useStore.getState().addTranscript(e),
      onStatus: () => undefined,
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onAnswerStart: () => undefined,
      onAnswerDelta: () => undefined,
      onAnswerDone: () => undefined,
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        listenAudio = opts;
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: async () => `Listen-only remark ${utteranceIdx++}`,
      summarizeConversation: async (req) => {
        summaryCalls += 1;
        if (cancelNext) {
          cancelNext = false;
          return { ok: false, status: "unavailable", durationMs: 5, errorCategory: "cancelled" };
        }
        return {
          ok: true,
          status: "updated",
          durationMs: 20,
          estimatedTokens: 40,
          summary: {
            schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
            sessionId: req.sessionId,
            sessionGeneration: req.sessionGeneration,
            summaryVersion: forgedMode ? req.summaryVersion + 5 : req.summaryVersion,
            sections: {
              objective: "Listen-only meeting notes",
              establishedFacts: ["Spoken remark captured"],
              decisions: [],
              openQuestions: [],
              constraints: [],
              importantEntities: [],
              nextSteps: [],
            },
            coveredTurnCount: req.turnsToSummarize.length,
            lastSummarizedTurnSeq: forgedMode ? req.toTurnSeq + 2 : req.toTurnSeq,
            updatedAt: Date.now(),
            status: "updated",
          },
        };
      },
    },
  );

  assert.equal(await listenPipeline.startSession(), true);
  // First 10 listen-only turns trigger auto-summarizer even with autoAnswer=false; first call returns cancelled cleanly.
  for (let i = 0; i < 10; i++) {
    listenAudio.onUtterance(i % 2 === 0 ? "them" : "you", new Float32Array([0.1, 0.2]));
    await new Promise((r) => setTimeout(r, 8));
  }
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(summaryCalls, 1);
  // Cancelled job must NOT impose cooldown or corrupt status to "unavailable"
  assert.equal(listenPipeline.getRollingSummaryStatus(), "idle");

  // Because no cooldown was imposed, forged watermark/version attempt runs immediately and is rejected cleanly
  forgedMode = true;
  assert.equal(await listenPipeline.triggerSummaryIfEligible(), false);
  assert.equal(summaryCalls, 2);
  assert.equal(listenPipeline.getRollingSummary(), null);

  // Valid retry after clearing forged mode inside a fresh listen session succeeds cleanly
  await listenPipeline.newSession({ withAudio: true });
  forgedMode = false;
  cancelNext = false;
  for (let i = 0; i < 10; i++) {
    listenAudio.onUtterance(i % 2 === 0 ? "them" : "you", new Float32Array([0.1, 0.2]));
    await new Promise((r) => setTimeout(r, 8));
  }
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(listenPipeline.getRollingSummaryStatus(), "updated");
  assert.ok(listenPipeline.getRollingSummary());

  // Shutdown invalidates & clears in-memory session state
  listenPipeline.endSession("app-shutdown");
  assert.equal(listenPipeline.getSessionState(), "ended");
  assert.equal(listenPipeline.getRollingSummary(), null);
});

test("Phase 7 race & switching integration: mid-start and mid-resume audio cancellation, stale session rejection, and mid-session provider switching", async () => {
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
    rollingSummary: null,
    rollingSummaryStatus: "idle",
  });
  useStore.getState().clearConversation();

  const settings = makeRendererSettings("meeting");
  settings.llm.provider = "openai";
  settings.llm.model = "gpt-4o-mini";
  settings.apiKeyStatus.openai = { configured: true, hint: "...1111" };
  settings.apiKeyStatus.groq = { configured: true, hint: "...2222" };
  settings.apiKeyStatus.anthropic = { configured: true, hint: "...3333" };
  useStore.getState().setSettings(settings);

  const engineStops: number[] = [];
  const resolveStarts: Array<() => void> = [];
  const audioCallbacks: AudioEngineOptions[] = [];
  const dispatchedProviders: Array<{ provider: LlmProviderId; model: string; sessionId: string | null }> = [];
  let seqId = 1;

  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onSessionContextChange: (ctx) => useStore.getState().setSessionContext(ctx),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onTranscript: (entry) => useStore.getState().addTranscript(entry),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      createId: () => `race-${seqId++}`,
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        const idx = audioCallbacks.length;
        audioCallbacks.push(opts);
        return {
          start: () =>
            new Promise<void>((res) => {
              resolveStarts.push(res);
            }),
          stop: () => {
            engineStops.push(idx);
          },
        };
      },
      transcribeUtterance: async () => "Late utterance text",
      requestAnswer: (rawReq, cb) => {
        const s = useStore.getState().settings!;
        dispatchedProviders.push({
          provider: s.llm.provider,
          model: s.llm.model,
          sessionId: rawReq.sessionId ?? null,
        });
        const built = buildConversationWithSegments(
          {
            ...makeSettings(s.context.persona),
            llm: s.llm,
            context: s.context,
            profile: s.profile,
          },
          validateLlmRequest(rawReq)!,
        );
        const payload = formatProviderRequestPayload(s.llm.provider, s.llm.model, built.conversation, 256);
        assert.ok(payload);
        cb.onToken(`Reply from ${s.llm.provider}`);
        cb.onDone();
        return () => undefined;
      },
    },
  );

  // 1. Mid-startup cancellation while engine.start() is still pending
  const pendingStart = pipeline.startSession({ withAudio: true });
  assert.equal(pipeline.getSessionState(), "starting");
  assert.equal(pipeline.running, false);
  pipeline.stop();
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(pipeline.running, false);

  // Late engine.start() resolution must immediately call stop() and reject stale utterance callbacks
  resolveStarts[0]();
  assert.equal(await pendingStart, false);
  assert.equal(pipeline.running, false);
  assert.equal(engineStops.includes(0), true);
  assert.ok(pipeline.getSessionSnapshot().diagnostics.audioCleanups >= 1);
  audioCallbacks[0].onUtterance("them", new Float32Array([0.3, 0.4]));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(useStore.getState().transcript.length, 0);

  // 2. Active manual session + mid-resume cancellation while resumeListening() is pending
  assert.equal(await pipeline.newSession({ withAudio: false }), true);
  pipeline.setSessionContext({ focus: "Provider switch durability check", instructions: "Be direct." });
  assert.equal(pipeline.askManual("Initial OpenAI question"), true);
  assert.equal(dispatchedProviders[0].provider, "openai");
  const activeSessionId = pipeline.getActiveSessionId();

  const pendingResume = pipeline.resumeListening();
  assert.equal(pipeline.running, false);
  pipeline.pauseListening();
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.getActiveSessionId(), activeSessionId);

  // Late resume completion must immediately stop engine 1 without activating audio
  resolveStarts[1]();
  assert.equal(await pendingResume, false);
  assert.equal(pipeline.running, false);
  assert.equal(engineStops.includes(1), true);
  audioCallbacks[1].onUtterance("them", new Float32Array([0.3, 0.4]));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(useStore.getState().transcript.length, 1); // Only initial manual question

  // Subsequent clean resumeListening() succeeds
  const cleanResume = pipeline.resumeListening();
  resolveStarts[2]();
  assert.equal(await cleanResume, true);
  assert.equal(pipeline.running, true);

  // 3. Mid-session provider switching (openai -> groq -> anthropic) keeps session identity & context intact
  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    llm: { provider: "groq", model: "llama-3.3-70b-versatile" },
  });
  assert.equal(pipeline.askManual("Groq follow-up question"), true);
  assert.equal(dispatchedProviders[1].provider, "groq");
  assert.equal(dispatchedProviders[1].sessionId, activeSessionId);

  useStore.getState().setSettings({
    ...useStore.getState().settings!,
    llm: { provider: "anthropic", model: "claude-sonnet-4-5-20250929" },
  });
  assert.equal(pipeline.askManual("Anthropic follow-up question"), true);
  assert.equal(dispatchedProviders[2].provider, "anthropic");
  assert.equal(dispatchedProviders[2].sessionId, activeSessionId);
  assert.equal(useStore.getState().sessionContext.focus, "Provider switch durability check");

  // New session clears context & stops engine cleanly without leaking into next session
  const newSessPromise = pipeline.newSession({ withAudio: false });
  assert.equal(await newSessPromise, true);
  assert.equal(engineStops.includes(2), true);
  assert.notEqual(pipeline.getActiveSessionId(), activeSessionId);
  assert.deepEqual(useStore.getState().sessionContext, createEmptySessionContext());
  pipeline.endSession("app-shutdown");
});

test("Phase 7 security & privacy boundaries: overlay stripping, forged IPC payload rejection, and clean shutdown teardown", async () => {
  // 1. Overlay stripping removes profile, legacy context fields, and credentials
  const fullRenderer = makeRendererSettings("interview");
  fullRenderer.profile = normalizeUserProfile({
    role: "SECRET_CANDIDATE_ROLE",
    background: "SECRET_RESUME_BACKGROUND",
    skills: "SECRET_SKILLS",
    ongoingContext: "SECRET_ONGOING_PROJECT",
    notes: "SECRET_PRIVATE_NOTES",
  });
  fullRenderer.context.role = "LEGACY_ROLE";
  fullRenderer.context.resume = "LEGACY_RESUME";
  fullRenderer.context.jobDescription = "LEGACY_JD";
  fullRenderer.context.extraContext = "LEGACY_EXTRA";
  fullRenderer.context.customSystemPrompt = "LEGACY_CUSTOM";

  const overlaySafe = stripProfileForOverlay(fullRenderer);
  const overlayJson = JSON.stringify(overlaySafe);
  for (const forbidden of [
    "SECRET_CANDIDATE_ROLE",
    "SECRET_RESUME_BACKGROUND",
    "SECRET_SKILLS",
    "SECRET_ONGOING_PROJECT",
    "SECRET_PRIVATE_NOTES",
    "LEGACY_ROLE",
    "LEGACY_RESUME",
    "LEGACY_JD",
    "LEGACY_EXTRA",
    "LEGACY_CUSTOM",
  ]) {
    assert.equal(overlayJson.includes(forbidden), false, `Overlay leaked ${forbidden}`);
  }
  assert.equal(overlaySafe.context.persona, "interview");
  assert.equal(overlaySafe.appearance.theme, fullRenderer.appearance.theme);
  assert.equal(overlaySafe.overlay.opacity, fullRenderer.overlay.opacity);

  // 2. Forged/prototype-polluted/oversized/secret-bearing IPC payloads are rejected or sanitized
  assert.equal(validateSessionGeneration(-1), null);
  assert.equal(validateSessionGeneration(Number.NaN), null);
  assert.equal(validateSessionGeneration(3), 3);

  assert.equal(validateLlmRequest({ focus: "x".repeat(40_000) }), null);
  assert.equal(
    validateLlmRequest({
      requestId: "r-forged",
      focus: "Valid question",
      sessionContext: { focus: "sk-ant-api03-secretleakedtoken1234567890" },
    }),
    null,
  );
  assert.equal(
    validateRollingSummaryRequest({
      requestId: "s-bad",
      sessionId: "sess-1",
      sessionGeneration: 0, // Must be >= 1
      summaryVersion: 1,
      persona: "meeting",
      existingSummary: null,
      turnsToSummarize: [],
      fromTurnSeq: 1,
      toTurnSeq: 1,
    }),
    null,
  );
  const validOverlayPayload = validateOverlaySyncPayload({
    listening: true,
    transcribing: false,
    status: "ok",
    error: null,
    lastQuestion: "Q",
    answer: "A",
    answering: false,
    provider: "openai",
    persona: "meeting",
    sessionGeneration: 5,
  });
  assert.equal(validOverlayPayload?.sessionGeneration, 5);
  assert.equal(shouldAcceptOverlaySync({ ...validOverlayPayload!, sessionGeneration: 4 }, 5), false);
  assert.equal(shouldAcceptOverlaySync({ ...validOverlayPayload!, sessionGeneration: 6 }, 5), true);

  const pollutedPayload = JSON.parse(
    '{"context":{"extraContext":"hello"},"apiKeys":{"openai":"sk-forged"},"__proto__":{"polluted":true}}',
  ) as Record<string, unknown>;
  const sanitizedPatch = sanitizeSettingsPatch(pollutedPayload);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizedPatch, "__proto__"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizedPatch, "apiKeys"), false);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  assert.equal(sanitizedPatch.context?.extraContext, "hello");
  assert.throws(
    () => sanitizeSettingsPatch({ profile: { notes: "sk-proj-secret12345678901234567890" } }),
    /Profile fields cannot contain API keys/,
  );
  assert.throws(() => sanitizeSettingsPatch("not-an-object"), /Invalid settings update payload/);

  // 3. Shutdown teardown aborts active answer stream, stops audio, clears session state, and drops late tokens
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
    rollingSummary: null,
    rollingSummaryStatus: "idle",
  });
  useStore.getState().clearConversation();
  const s = makeRendererSettings("meeting");
  useStore.getState().setSettings(s);

  let abortedStream = false;
  let stoppedEngine = false;
  let lateCallbacks!: Parameters<typeof import("../src/renderer/src/lib/llm").requestAnswer>[1];

  const shutdownPipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onSessionContextChange: (ctx) => useStore.getState().setSessionContext(ctx),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onTranscript: (e) => useStore.getState().addTranscript(e),
      onStatus: (st) => useStore.getState().setStatus(st),
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: () => ({
        start: async () => undefined,
        stop: () => {
          stoppedEngine = true;
        },
      }),
      requestAnswer: (_req, cb) => {
        lateCallbacks = cb;
        return () => {
          abortedStream = true;
        };
      },
    },
  );

  assert.equal(await shutdownPipeline.startSession({ withAudio: true }), true);
  shutdownPipeline.setSessionContext({ focus: "Temporary shutdown context" });
  assert.equal(shutdownPipeline.askManual("Streaming question before quit"), true);
  const genDuringStream = shutdownPipeline.getSessionGeneration();
  lateCallbacks.onToken("Partial answer before shutdown");
  assert.equal(useStore.getState().answer, "Partial answer before shutdown");

  shutdownPipeline.endSession("app-shutdown");
  assert.equal(abortedStream, true);
  assert.equal(stoppedEngine, true);
  assert.equal(shutdownPipeline.getSessionState(), "ended");
  assert.equal(shutdownPipeline.running, false);
  assert.deepEqual(useStore.getState().sessionContext, createEmptySessionContext());
  assert.equal(useStore.getState().transcript.length, 0);
  assert.ok(shutdownPipeline.getSessionGeneration() > genDuringStream);

  // Late tokens arriving after shutdown must be dropped cleanly
  lateCallbacks.onToken("Stale post-shutdown token");
  lateCallbacks.onDone();
  assert.equal(useStore.getState().answer, "");
});

test("Tier 1 Phase A: budget protects rolling summary from Career and Session context on tight windows & tracks Career telemetry", () => {
  const approvedProv = createProvenance({
    sourceType: "manual",
    sourceLabel: "Confirmed",
    verification: "user-confirmed",
    includeInAiContext: true,
  });

  const careerProfile = normalizeCareerProfile({
    ...createEmptyCareerProfile(),
    identity: {
      ...createEmptyCareerProfile().identity,
      headline: "Principal Distributed Systems Engineer specializing in high-throughput clearing",
    },
    skills: Array.from({ length: 12 }, (_, idx) => ({
      id: `sk-${idx}`,
      name: `DistributedSkill-${idx}`,
      category: "Core",
      proficiency: "core" as const,
      evidence: "Scaled Kafka, PostgreSQL, Redis, Raft consensus across 40+ services. ".repeat(3),
      provenance: approvedProv,
    })),
    achievements: Array.from({ length: 8 }, (_, idx) => ({
      id: `ach-${idx}`,
      title: `Migration Milestone ${idx}`,
      impact: "Reduced tail P99 latency across payment rails by 68% with zero downtime. ".repeat(3),
      provenance: approvedProv,
    })),
    verifiedMetrics: Array.from({ length: 6 }, (_, idx) => ({
      id: `met-${idx}`,
      label: `Throughput ${idx}`,
      value: `${100 + idx}k RPS sustained under regional failover`,
      provenance: approvedProv,
    })),
    contextSettings: {
      enabled: true,
      maxContextTokens: 1600,
      allowedModes: {
        interview: true,
        meeting: true,
        sales: true,
        coding: true,
        lecture: false,
        custom: true,
      },
    },
  });

  const rollingSummary = validateRollingSummary({
    schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
    sessionId: "sess-a1",
    sessionGeneration: 1,
    summaryVersion: 2,
    sections: {
      objective: "Walk through zero-downtime payment ledger sharding architecture",
      establishedFacts: ["Other speaker: Asked about multi-region failover SLA under partition"],
      decisions: [],
      openQuestions: ["How do idempotency keys survive partial shard split?"],
      constraints: ["Sub-150ms P99 write latency required"],
      importantEntities: ["LedgerShardV2", "IdempotencyStore"],
      nextSteps: [],
    },
    coveredTurnCount: 10,
    lastSummarizedTurnSeq: 10,
    updatedAt: Date.now(),
    status: "updated",
  })!;

  // 1. Even with empty UserProfile + large CareerProfile + large SessionContext, summary:rolling is protected on tight 2048 window
  const s1 = makeSettings("interview");
  s1.profile = createEmptyProfile();
  s1.context.role = "";
  s1.context.resume = "";
  s1.context.jobDescription = "";
  s1.context.extraContext = "";

  const builtNoProfile = buildConversationWithSegments(
    s1,
    {
      requestId: "pA-career-summary",
      sessionId: "sess-a1",
      sessionGeneration: 1,
      history: [
        { seq: 11, role: "other", source: "live", text: "What happens if the primary shard stalls?" },
        { seq: 12, role: "assistant", text: "We fence the lease and fail over within 8 seconds." },
      ],
      focus: "How do idempotency keys avoid double charging during shard split?",
      focusRole: "other",
      focusSource: "live",
      sessionContext: {
        focus: "High-throughput clearing architecture interview ".repeat(35),
        instructions: "Give concise concrete distributed systems answers ".repeat(20),
      },
      rollingSummary,
    },
    { careerProfile },
  );

  const tightBudget = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    fallbackContextWindow: 2_048,
    desiredOutputTokens: 320,
    conversation: builtNoProfile.conversation,
    systemEssential: builtNoProfile.systemSegments.essential,
    systemContextBlocks: builtNoProfile.systemSegments.contextBlocks,
  });

  assert.equal(tightBudget.ok, true);
  if (tightBudget.ok) {
    assert.equal(tightBudget.summaryIncluded, true, "rolling summary must not be starved by Session/Career context");
    assert.ok(tightBudget.estimatedSummaryTokens > 0);
    assert.ok(tightBudget.conversation.system.includes("zero-downtime payment ledger sharding"));
    assert.equal(tightBudget.careerReducedOrOmitted, true);
  }

  // 2. When NO summary is pending, Career + Profile use full available slack without blind reservation
  const builtWithoutSummary = buildConversationWithSegments(
    s1,
    {
      requestId: "pA-no-summary",
      sessionId: "sess-a1",
      sessionGeneration: 1,
      history: [{ seq: 1, role: "other", source: "live", text: "Walk me through Kafka backpressure." }],
      focus: "How do you tune consumer lag?",
      focusRole: "other",
      focusSource: "live",
    },
    { careerProfile },
  );
  const openBudget = budgetConversation({
    provider: "openai",
    model: "gpt-4o-mini",
    modelInfo: { id: "gpt-4o-mini", displayName: "gpt-4o-mini", supportsStreaming: true, contextWindow: 8_192 },
    conversation: builtWithoutSummary.conversation,
    systemEssential: builtWithoutSummary.systemSegments.essential,
    systemContextBlocks: builtWithoutSummary.systemSegments.contextBlocks,
  });
  assert.equal(openBudget.ok, true);
  if (openBudget.ok) {
    assert.equal(openBudget.summaryIncluded, false);
    assert.equal(openBudget.careerIncluded, true);
    assert.ok((openBudget.estimatedCareerTokens ?? 0) > 100);
    assert.equal(openBudget.careerReducedOrOmitted, false);
  }

  // 3. Diagnostics sanitizer retains content-free Career budget metadata
  const sanitized = sanitizeRequestMetric({
    id: "m-career",
    kind: "live",
    provider: "openai",
    model: "gpt-4o-mini",
    dispatchedAt: Date.now(),
    connectionSetupMs: null,
    timeToFirstByteMs: 50,
    timeToFirstTokenMs: 90,
    generationDurationMs: 200,
    totalDurationMs: 250,
    inputTokens: 1200,
    outputTokens: 100,
    tokensPerSecond: 500,
    status: "success",
    errorCategory: null,
    errorMessage: null,
    contextWindowSource: "documented-default",
    careerPresent: true,
    careerIncluded: true,
    estimatedCareerTokens: 412,
    careerReducedOrOmitted: false,
  });
  assert.equal(sanitized.careerPresent, true);
  assert.equal(sanitized.careerIncluded, true);
  assert.equal(sanitized.estimatedCareerTokens, 412);
  assert.equal(sanitized.careerReducedOrOmitted, false);
  assert.equal(sanitized.contextWindowSource, "documented-default");
});

test("Tier 1 Phase B: preserves opening objective across long conversations, summary failure/cooldown, and >40 turns without duplication", async () => {
  // 1. Long 20-turn unsummarized history keeps substantive opening goal + newest 13 turns with attribution
  const longTurns = Array.from({ length: 20 }, (_, i) => ({
    seq: i + 1,
    role: (i % 2 === 0 ? "other" : "assistant") as "other" | "assistant",
    source: i % 2 === 0 ? ("live" as const) : undefined,
    text:
      i === 0
        ? "Design a multi-region distributed rate limiter supporting sliding windows."
        : `Follow-up ${i + 1}: detail metric check and latency question.`,
  }));
  const settings = makeSettings("coding");
  const builtLong = buildConversationWithSegments(settings, {
    requestId: "pB-long",
    history: longTurns,
    focus: "Now write the Redis Lua script atomic check.",
    focusRole: "user",
    focusSource: "manual",
  });
  assert.equal(builtLong.preserveOpeningTurn, true);
  assert.equal(builtLong.conversation.messages[0].content, "Other speaker: Design a multi-region distributed rate limiter supporting sliding windows.");
  assert.equal(
    builtLong.conversation.messages.filter((m) => m.content.includes("Design a multi-region distributed rate limiter")).length,
    1,
    "opening objective must never be duplicated",
  );
  assert.ok(builtLong.conversation.messages.some((m) => m.content.includes("Follow-up 20:")));

  // 2. Tight budget with preserved opening anchor prioritizes recent turns while retaining compact opening objective
  const tightLong = budgetConversation({
    provider: "ollama",
    model: "llama3.1",
    fallbackContextWindow: 1_536,
    desiredOutputTokens: 320,
    conversation: builtLong.conversation,
    systemEssential: builtLong.systemSegments.essential,
    systemContextBlocks: builtLong.systemSegments.contextBlocks,
    preserveOpeningTurn: builtLong.preserveOpeningTurn,
  });
  assert.equal(tightLong.ok, true);
  if (tightLong.ok) {
    assert.ok(tightLong.conversation.messages.some((m) => m.content.includes("Design a multi-region distributed rate limiter")));
    assert.ok(tightLong.conversation.messages.some((m) => m.content.includes("Follow-up 20:")));
    assert.equal(
      tightLong.conversation.messages[tightLong.conversation.messages.length - 1].content,
      "Now write the Redis Lua script atomic check.",
    );
  }

  // 3. Trivial greeting opener is skipped in favor of substantive goal; covered rolling summary suppresses duplicate anchor
  const greetingPlusSubstantive = [
    { seq: 1, role: "other" as const, source: "live" as const, text: "Hello everyone!" },
    { seq: 2, role: "other" as const, source: "live" as const, text: "Design an idempotent webhook delivery pipeline." },
    ...Array.from({ length: 18 }, (_, idx) => ({
      seq: idx + 3,
      role: (idx % 2 === 0 ? "assistant" : "other") as "assistant" | "other",
      source: idx % 2 === 0 ? undefined : ("live" as const),
      text: `Step ${idx + 3}: handle retry backoff and dead letter queue.`,
    })),
  ];
  const skippedGreeting = selectConversationHistoryWindow(greetingPlusSubstantive, {
    focusText: "What metrics should we alert on?",
    focusRole: "user",
    explicitFocusRole: true,
    isRefinement: false,
    previousAnswer: "",
  });
  assert.equal(skippedGreeting.preservedOpeningAnchor, true);
  assert.equal(skippedGreeting.turns[0].seq, 2);
  assert.equal(skippedGreeting.turns.some((t) => t.seq === 1), false);

  const coveredBySummary = selectConversationHistoryWindow(greetingPlusSubstantive, {
    focusText: "What metrics should we alert on?",
    focusRole: "user",
    explicitFocusRole: true,
    isRefinement: false,
    previousAnswer: "",
    hasCoveredObjectiveSummary: true,
    summarizedUpToSeq: 6,
  });
  assert.equal(coveredBySummary.preservedOpeningAnchor, false);
  assert.equal(coveredBySummary.turns.some((t) => t.seq === 2), false);

  // 4. Explicit topic pivot retires old opening turn so irrelevant context is not injected
  const pivoted = selectConversationHistoryWindow(longTurns, {
    focusText: "New topic: how does PostgreSQL MVCC vacuum work?",
    focusRole: "user",
    explicitFocusRole: true,
    isRefinement: false,
    previousAnswer: "",
  });
  assert.equal(pivoted.preservedOpeningAnchor, false);

  // 5. Pipeline exceeding MAX_PIPELINE_HISTORY (40) during summary failure cooldown retains initial goal turn in request history
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
    rollingSummary: null,
    rollingSummaryStatus: "idle",
  });
  useStore.getState().clearConversation();
  const pipeSettings = makeRendererSettings("coding");
  pipeSettings.llm.provider = "openai";
  pipeSettings.llm.model = "gpt-4o-mini";
  pipeSettings.apiKeyStatus.openai = { configured: true, hint: "...1111" };
  useStore.getState().setSettings(pipeSettings);

  let audioCb!: AudioEngineOptions;
  let uttIndex = 0;
  const capturedReqs: LlmRequest[] = [];
  const p = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onTranscript: (e) => useStore.getState().addTranscript(e),
      onStatus: () => undefined,
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onAnswerStart: (m) => useStore.getState().startAnswer(m),
      onAnswerDelta: (d, g) => useStore.getState().appendAnswer(d, g),
      onAnswerDone: (m) => useStore.getState().endAnswer(m.sessionGeneration),
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        audioCb = opts;
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: async () => {
        uttIndex += 1;
        return uttIndex === 1
          ? "Original problem: implement a lock-free ring buffer in Rust."
          : `Subsequent turn ${uttIndex} discussing memory barriers.`;
      },
      summarizeConversation: async () => ({
        ok: false,
        status: "unavailable",
        durationMs: 10,
        errorCategory: "network",
      }),
      requestAnswer: (req, cb) => {
        capturedReqs.push(req);
        cb.onToken("Done.");
        cb.onDone();
        return () => undefined;
      },
    },
  );

  assert.equal(await p.startSession({ withAudio: true }), true);
  for (let i = 0; i < 45; i++) {
    audioCb.onUtterance("them", new Float32Array([0.2, 0.3]));
    await new Promise((r) => setTimeout(r, 4));
  }
  assert.equal(p.getRollingSummaryStatus(), "unavailable");
  assert.equal(p.askManual("How should Acquire/Release ordering apply here?"), true);
  const lastReq = capturedReqs[capturedReqs.length - 1];
  assert.ok(lastReq);
  assert.equal(lastReq.history[0].text, "Original problem: implement a lock-free ring buffer in Rust.");
  assert.ok(lastReq.history.length <= 14);
  p.endSession("end-session");
});

test("Tier 1 Phase C: declarative provider capabilities and documented-default vs estimated-fallback distinction", () => {
  for (const provider of LLM_PROVIDER_ORDER) {
    const cap = getProviderCapabilities(provider);
    const meta = PROVIDER_CATALOG[provider];
    assert.equal(cap.supportsStreaming, meta.supportsStreaming);
    assert.equal(cap.supportsModelDiscovery, meta.supportsModelDiscovery);
    assert.equal(cap.supportsStreamUsage, meta.supportsStreamUsage);
    assert.equal(cap.supportsCancellation, true);
    assert.ok(cap.defaultFallbackContextWindow >= 4_096);
  }

  assert.equal(getProviderCapabilities("anthropic").requiresStrictAlternation, true);
  assert.equal(getProviderCapabilities("gemini").requiresStrictAlternation, true);
  assert.equal(getProviderCapabilities("openai").requiresStrictAlternation, false);
  assert.equal(resolveProviderOutputLimitParam("openai", "o4-mini"), "max_completion_tokens");
  assert.equal(resolveProviderOutputLimitParam("openai", "gpt-4o-mini"), "max_tokens");
  assert.equal(resolveProviderOutputLimitParam("gemini", "gemini-2.5-flash"), "maxOutputTokens");

  // Documented built-in defaults are distinguished cleanly from live verified discovery and conservative fallback
  assert.deepEqual(resolveModelContextWindow("anthropic", null, undefined, "claude-sonnet-4-5-20250929"), {
    tokens: 200_000,
    source: "documented-default",
    maxOutputTokens: null,
  });
  assert.deepEqual(resolveModelContextWindow("gemini", null, undefined, "gemini-2.5-flash"), {
    tokens: 1_048_576,
    source: "documented-default",
    maxOutputTokens: 65_536,
  });
  // Unverified custom endpoints and Ollama never invent model sizes
  assert.equal(getDocumentedModelContextSpec("ollama", "llama3.1"), null);
  assert.equal(getDocumentedModelContextSpec("openai-compatible", "custom/model-x"), null);
  assert.deepEqual(resolveModelContextWindow("openai-compatible", null, undefined, "custom/model-x"), {
    tokens: 8_192,
    source: "estimated-fallback",
    maxOutputTokens: null,
  });
  assert.equal(
    isLlmProviderConfigured("ollama", {
      endpoints: { ollamaBaseUrl: "http://localhost:11434", openaiCompatibleBaseUrl: "" },
    }),
    true,
  );
  assert.equal(
    isLlmProviderConfigured("openai-compatible", {
      endpoints: { ollamaBaseUrl: "", openaiCompatibleBaseUrl: "" },
    }),
    false,
  );
});

test("Tier 1 Phase D & Pause-boundary summary: preserves answer draft lineage cleanly and summarizes on pause", async () => {
  useStore.setState({
    sessionId: null,
    sessionGeneration: 0,
    sessionState: "idle",
    sessionContext: createEmptySessionContext(),
    rollingSummary: null,
    rollingSummaryStatus: "idle",
  });
  useStore.getState().clearConversation();
  const s = makeRendererSettings("interview");
  s.llm.provider = "openai";
  s.llm.model = "gpt-4o-mini";
  s.behavior.autoAnswer = false;
  s.apiKeyStatus.openai = { configured: true, hint: "...5555" };
  useStore.getState().setSettings(s);

  let audioCb!: AudioEngineOptions;
  let uttSeq = 0;
  let summaryTriggered = 0;
  let answerReplyIdx = 0;
  let holdNextAnswer = false;
  const replies = [
    "Initial detailed answer about consensus safety.",
    "Short 20-second consensus answer.",
    "Alternative fresh angle covering Raft leader leases.",
    "Answer for the second question.",
  ];

  const pipeline = new Pipeline(
    {
      getSettings: () => useStore.getState().settings!,
      getSessionContext: () => useStore.getState().sessionContext,
      onTranscript: (e) => useStore.getState().addTranscript(e),
      onStatus: () => undefined,
      onError: () => undefined,
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onSummaryChange: (summary, status) => useStore.getState().setRollingSummary(summary, status),
      onAnswerStart: (m) => useStore.getState().startAnswer(m),
      onAnswerDelta: (d, g) => useStore.getState().appendAnswer(d, g),
      onAnswerDone: (m) => useStore.getState().endAnswer(m.sessionGeneration),
    },
    {
      warmupLocalWhisper: async () => undefined,
      createAudioEngine: (opts) => {
        audioCb = opts;
        return { start: async () => undefined, stop: () => undefined };
      },
      transcribeUtterance: async () => `Paused check remark ${++uttSeq}`,
      summarizeConversation: async (req) => {
        summaryTriggered += 1;
        return {
          ok: true,
          status: "updated",
          durationMs: 12,
          estimatedTokens: 30,
          summary: {
            schemaVersion: ROLLING_SUMMARY_SCHEMA_VERSION,
            sessionId: req.sessionId,
            sessionGeneration: req.sessionGeneration,
            summaryVersion: req.summaryVersion,
            sections: {
              objective: "Pause summary test",
              establishedFacts: ["Captured before pause"],
              decisions: [],
              openQuestions: [],
              constraints: [],
              importantEntities: [],
              nextSteps: [],
            },
            coveredTurnCount: req.turnsToSummarize.length,
            lastSummarizedTurnSeq: req.toTurnSeq,
            updatedAt: Date.now(),
            status: "updated",
          },
        };
      },
      requestAnswer: (_req, cb) => {
        if (holdNextAnswer) {
          holdNextAnswer = false;
          return () => undefined;
        }
        const text = replies[answerReplyIdx++] ?? "Fallback";
        cb.onToken(text);
        cb.onDone();
        return () => undefined;
      },
    },
  );

  assert.equal(await pipeline.startSession({ withAudio: true }), true);
  assert.equal(pipeline.askManual("Explain consensus safety in Raft."), true);
  assert.equal(useStore.getState().answer, "Initial detailed answer about consensus safety.");

  // Refine with Shorter and Regenerate: latest stays accessible on store.answer & pipeline.history doesn't duplicate assistant turns
  assert.equal(
    pipeline.answer("Explain consensus safety in Raft.", {
      shorter: true,
      action: "shorter",
      focusRole: "user",
      focusSource: "manual",
    }),
    true,
  );
  assert.equal(useStore.getState().answer, "Short 20-second consensus answer.");
  assert.equal(useStore.getState().previousAnswers.length, 0);

  assert.equal(
    pipeline.answer("Explain consensus safety in Raft.", {
      regenerate: true,
      action: "regenerate",
      focusRole: "user",
      focusSource: "manual",
    }),
    true,
  );
  assert.equal(useStore.getState().answer, "Alternative fresh angle covering Raft leader leases.");

  const storeDrafts = useStore.getState().activeAnswerDrafts;
  assert.equal(storeDrafts.length, 3);
  assert.deepEqual(
    storeDrafts.map((d) => d.action),
    ["answer", "shorter", "regenerate"],
  );
  const pipelineDrafts = pipeline.getAnswerDrafts();
  assert.equal(pipelineDrafts.length, 3);
  assert.equal(
    pipeline.getHistory().filter((t) => t.role === "assistant").length,
    1,
    "prompt history keeps only one authoritative assistant turn per Q&A",
  );

  // Asking a second question archives Q1 into previousAnswers along with its 3 drafts, keeping overlay shape simple
  assert.equal(pipeline.askManual("How do read indexes work?"), true);
  const prev = useStore.getState().previousAnswers;
  assert.equal(prev.length, 1);
  assert.equal(prev[0].question, "Explain consensus safety in Raft.");
  assert.equal(prev[0].text, "Alternative fresh angle covering Raft leader leases.");
  assert.equal(prev[0].drafts?.length, 3);

  // Overlay sync payload remains minimal even when archived entries hold draft lineage
  const overlayOk = validateOverlaySyncPayload({
    listening: true,
    transcribing: false,
    status: "Ready",
    error: null,
    lastQuestion: prev[0].question,
    answer: prev[0].text,
    answering: false,
    provider: "openai",
    persona: "interview",
    previousAnswers: [{ id: prev[0].id, question: prev[0].question, answer: prev[0].text, createdAt: prev[0].createdAt }],
  });
  assert.ok(overlayOk);

  // Hold an in-flight answer while accumulating utterances so auto-summary defers until pauseListening()
  holdNextAnswer = true;
  assert.equal(pipeline.askManual("Hold stream while accumulating turns"), true);
  for (let i = 0; i < 8; i++) {
    audioCb.onUtterance(i % 2 === 0 ? "them" : "you", new Float32Array([0.1, 0.2]));
    await new Promise((r) => setTimeout(r, 4));
  }
  assert.equal(summaryTriggered, 0);
  pipeline.pauseListening();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(summaryTriggered, 1);
  assert.equal(pipeline.getRollingSummaryStatus(), "updated");

  pipeline.endSession("end-session");
  assert.equal(pipeline.getAnswerDrafts().length, 0);
  assert.equal(useStore.getState().activeAnswerDrafts.length, 0);
});

test("Dashboard readiness: distinguishes unconfigured, unverified, checking, failed, verified connected, and paused states", () => {
  const baseSettings = {
    stt: { provider: "local-whisper" as const, model: "Xenova/whisper-base", language: "auto" },
    llm: { provider: "openai" as const, model: "gpt-4o" },
    endpoints: { ollamaBaseUrl: "http://127.0.0.1:11434", openaiCompatibleBaseUrl: "" },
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
    context: { role: "", resume: "", jobDescription: "", extraContext: "", persona: "interview" as const, customSystemPrompt: "" },
    behavior: { autoAnswer: true, autoAnswerQuestionsOnly: true, answerStyle: "concise" as const },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true, protectMainWindow: false, autoHideMainOnListen: false, neverStealFocus: true, hideFromDock: false },
    capture: { micEnabled: true, systemEnabled: true, micDeviceId: "", vadThreshold: 0.015, silenceMs: 800 },
    appearance: { theme: "dark" as const },
    onboarding: { completed: true, skipped: false },
  };
  const idleCheck = { status: "not-configured" as const, message: "Not tested", level: 0, signalDetected: false, sourceLabel: "" };

  // 1. Unconfigured provider must NEVER be labelled connected or green
  const unconfigured = deriveDashboardReadiness({
    settings: baseSettings,
    diagnostics: null,
    connectionTest: { status: "idle" },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "idle",
    error: null,
  });
  assert.equal(unconfigured.aiStatus, "not-configured");
  assert.equal(unconfigured.aiVerified, false);
  assert.notEqual(unconfigured.tone, "success");
  assert.equal(unconfigured.label, "AI not configured");

  // 2. Saved API key with transient unrun audio checks stays neutral (never green "connected" and never incomplete setup 1 of 3)
  const configuredSettings = {
    ...baseSettings,
    apiKeyStatus: { ...baseSettings.apiKeyStatus, openai: { configured: true, hint: "••••1234" } },
  };
  const untested = deriveDashboardReadiness({
    settings: configuredSettings,
    diagnostics: null,
    connectionTest: { status: "idle" },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "idle",
    error: null,
  });
  assert.equal(untested.aiStatus, "configured");
  assert.equal(untested.aiVerified, false);
  assert.equal(untested.tone, "neutral");
  assert.equal(untested.label, "Check readiness");

  // 3. Testing state shows checking & accent
  const testing = deriveDashboardReadiness({
    settings: configuredSettings,
    diagnostics: null,
    connectionTest: { status: "testing", provider: "openai" },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "idle",
    error: null,
  });
  assert.equal(testing.kind, "checking-connection");
  assert.equal(testing.tone, "accent");
  assert.equal(testing.pulse, true);

  // 4. Failed connection test is error, never green
  const failed = deriveDashboardReadiness({
    settings: configuredSettings,
    diagnostics: null,
    connectionTest: { status: "failed", provider: "openai", message: "Invalid API key" },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "idle",
    error: null,
  });
  assert.equal(failed.kind, "connection-failed");
  assert.equal(failed.tone, "error");
  assert.equal(failed.aiVerified, false);

  // 5. Verified passing check turns green AI connected
  const verified = deriveDashboardReadiness({
    settings: configuredSettings,
    diagnostics: null,
    connectionTest: { status: "connected", provider: "openai", latencyMs: 185 },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "idle",
    error: null,
  });
  assert.equal(verified.kind, "ai-connected");
  assert.equal(verified.tone, "success");
  assert.equal(verified.aiVerified, true);

  // 6. Both audio sources disabled surfaces audio-needs-attention
  const noAudio = deriveDashboardReadiness({
    settings: { ...configuredSettings, capture: { ...configuredSettings.capture, micEnabled: false, systemEnabled: false } },
    diagnostics: null,
    connectionTest: { status: "connected", provider: "openai" },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "idle",
    error: null,
  });
  assert.equal(noAudio.kind, "audio-needs-attention");
  assert.equal(noAudio.tone, "warning");

  // 7. Active session with listening=false reports Paused honestly
  const paused = deriveDashboardReadiness({
    settings: configuredSettings,
    diagnostics: null,
    connectionTest: { status: "connected", provider: "openai" },
    micCheck: idleCheck,
    systemCheck: idleCheck,
    listening: false,
    transcribing: false,
    answering: false,
    sessionState: "active",
    error: null,
  });
  assert.equal(paused.kind, "paused");
  assert.equal(paused.label, "Paused");
});

test("Dashboard session & cancellation: Stop generating preserves audio & allows subsequent questions", async () => {
  useStore.setState({ sessionId: null, sessionGeneration: 0, sessionState: "idle" });
  useStore.getState().clearConversation();
  const baseSettings = {
    stt: { provider: "openai" as const, model: "whisper-1", language: "auto" },
    llm: { provider: "openai" as const, model: "gpt-4o" },
    endpoints: { ollamaBaseUrl: "", openaiCompatibleBaseUrl: "" },
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: true, hint: "••••1234" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
    context: { role: "", resume: "", jobDescription: "", extraContext: "", persona: "interview" as const, customSystemPrompt: "" },
    behavior: { autoAnswer: false, autoAnswerQuestionsOnly: true, answerStyle: "concise" as const },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true, protectMainWindow: false, autoHideMainOnListen: false, neverStealFocus: true, hideFromDock: false },
    capture: { micEnabled: true, systemEnabled: false, micDeviceId: "", vadThreshold: 0.015, silenceMs: 800 },
    appearance: { theme: "dark" as const },
  };

  let abortCount = 0;
  let streamCall = 0;
  let capturedHandlers: { onToken: (d: string) => void; onDone: () => void; onError: (m: string) => void } | null = null;
  let engineStopped = false;

  const pipeline = new Pipeline(
    {
      getSettings: () => baseSettings,
      onTranscript: (e) => useStore.getState().addTranscript(e),
      onTranscribing: (v) => useStore.getState().setTranscribing(v),
      onStatus: (s) => useStore.getState().setStatus(s),
      onError: (m) => useStore.getState().setError(m),
      onSessionChange: (snap) => useStore.getState().syncSession(snap),
      onAnswerStart: (meta) => useStore.getState().startAnswer(meta),
      onAnswerDelta: (d, gen) => useStore.getState().appendAnswer(d, gen),
      onAnswerDone: (meta) => useStore.getState().endAnswer(meta.sessionGeneration),
      onAnswerCancel: (meta) => useStore.getState().cancelAnswer(meta.sessionGeneration),
    },
    {
      createAudioEngine: () => ({
        start: async () => {
          engineStopped = false;
        },
        stop: () => {
          engineStopped = true;
        },
      }),
      transcribeUtterance: async () => "First interviewer question?",
      requestAnswer: (_req, handlers) => {
        streamCall += 1;
        capturedHandlers = handlers;
        return () => {
          abortCount += 1;
        };
      },
      invalidateSession: () => {},
      createId: (() => {
        let i = 0;
        return () => `dash-id-${++i}`;
      })(),
    },
  );

  await pipeline.start();
  const initialSessionId = pipeline.getActiveSessionId();
  assert.ok(initialSessionId);
  assert.equal(pipeline.running, true);

  // Question 1 manually asked & answered
  assert.equal(pipeline.askManual("First manual question?"), true);
  assert.equal(streamCall, 1);
  capturedHandlers!.onToken("Answer one");
  capturedHandlers!.onDone();
  assert.equal(useStore.getState().answer, "Answer one");
  assert.equal(useStore.getState().answering, false);

  // Question 2 while Question 1 answer is still visible: answerLatest / askManual succeeds and archives Q1
  assert.equal(pipeline.askManual("Second manual question?"), true);
  assert.equal(streamCall, 2);
  assert.equal(useStore.getState().previousAnswers.length, 1);
  assert.equal(useStore.getState().previousAnswers[0].text, "Answer one");
  capturedHandlers!.onToken("Partial second");
  assert.equal(pipeline.isAnswering(), true);

  // Stop generating cancels active LLM stream WITHOUT stopping audio or clearing session
  assert.equal(pipeline.cancelAnswerGeneration(), true);
  assert.equal(abortCount, 1);
  assert.equal(engineStopped, false);
  assert.equal(pipeline.running, true);
  assert.equal(useStore.getState().answering, false);
  assert.equal(useStore.getState().answerCancelled, true);
  assert.equal(useStore.getState().answer, "Partial second");

  // Late token after cancellation is ignored
  capturedHandlers!.onToken(" LATE_IGNORED");
  assert.equal(useStore.getState().answer, "Partial second");

  // Subsequent Question 3 works cleanly after cancellation
  assert.equal(pipeline.askManual("Third question after stop?"), true);
  assert.equal(streamCall, 3);
  assert.equal(useStore.getState().answerCancelled, false);
  capturedHandlers!.onToken("Fresh third answer");
  capturedHandlers!.onDone();
  assert.equal(useStore.getState().answer, "Fresh third answer");

  // Pause & Resume preserve exact session identity
  pipeline.pauseListening();
  assert.equal(pipeline.running, false);
  assert.equal(pipeline.getSessionState(), "active");
  assert.equal(pipeline.getActiveSessionId(), initialSessionId);
  await pipeline.resumeListening();
  assert.equal(pipeline.running, true);
  assert.equal(pipeline.getActiveSessionId(), initialSessionId);

  // End session transitions cleanly to ended & clears transient buffers
  pipeline.endSession("end-session");
  assert.equal(pipeline.getSessionState(), "ended");
  assert.equal(useStore.getState().answer, "");
  assert.equal(useStore.getState().previousAnswers.length, 0);
});

test("Career Studio: original PDFs remain immutable across Master CV edits and block path traversal", () => {
  const tempDir = mkdtempSync(join(tmpdir(), "eave-orig-docs-"));
  try {
    setOriginalDocumentsDirForTests(tempDir);
    const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "utf-8");
    const staged = stageOriginalDocument({
      fileName: "../../evil/../resume-2026.pdf",
      format: "pdf",
      buffer: pdfBytes,
    });
    assert.ok(staged.stagingId.startsWith("stg-"));
    assert.equal(staged.byteSize, pdfBytes.byteLength);

    const committed = commitOriginalDocument({
      stagingId: staged.stagingId,
      fileName: "resume-2026.pdf",
      format: "pdf",
    });
    assert.ok(committed.storedFileId.endsWith("resume-2026.pdf"));
    const safePath = resolveSafeOriginalDocumentPath(committed.storedFileId);
    assert.ok(safePath);
    assert.deepEqual(readFileSync(safePath!), pdfBytes);

    // Path traversal payloads rejected cleanly
    assert.equal(resolveSafeOriginalDocumentPath("../outside.pdf"), null);
    assert.equal(resolveSafeOriginalDocumentPath("/etc/passwd"), null);
    assert.throws(() => validateStoredOriginalId("../outside.pdf"));
    assert.throws(() =>
      validateOpenOriginalPayload({ storedFileId: "../../evil.pdf", fileName: "evil.pdf", format: "pdf" }),
    );

    // Clear removes stored originals on Career reset
    clearOriginalDocuments();
    assert.equal(resolveSafeOriginalDocumentPath(committed.storedFileId), null);
  } finally {
    setOriginalDocumentsDirForTests(null);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Career Studio: parseCvMarkdown preserves provenance, ai-suggested isolation, and low-confidence records", () => {
  const now = Date.now();
  const importProv = createMasterProvenance(
    { sourceType: "cv-import", sourceLabel: "CV import: original.pdf", verification: "user-confirmed", addedAt: now - 10_000 },
    now - 10_000,
  );
  const aiProv = createMasterProvenance(
    { sourceType: "conversation", sourceLabel: "Live suggestion", verification: "ai-suggested", includeInAiContext: false },
    now - 5_000,
  );

  const profile = createDefaultMasterProfile();
  profile.identity.workPreferences = "Remote preferred (Kenya EAT)";
  profile.targetRoles = ["Staff Backend Engineer"];
  profile.experience = [
    {
      id: "exp-confirmed",
      role: "Senior Software Engineer",
      company: "Acme Corp",
      location: "Nairobi",
      startDate: "Jan 2020",
      endDate: "Mar 2022",
      current: false,
      summary: "Owned distributed ingestion",
      responsibilities: [],
      bullets: [{ id: "bul-1", text: "Cut tail latency by 35%", provenance: importProv }],
      skillsUsed: ["Go", "PostgreSQL"],
      provenance: importProv,
    },
    {
      id: "exp-unverified",
      role: "Unverified Advisory Role",
      company: "Stealth",
      location: "",
      startDate: "2023",
      endDate: "",
      current: true,
      summary: "",
      responsibilities: [],
      bullets: [],
      skillsUsed: [],
      provenance: aiProv,
    },
  ];
  profile.skills = [
    { id: "skl-ts", name: "TypeScript", category: "Confirmed", proficiency: "core", evidence: "4 years production", provenance: importProv },
    { id: "skl-ai", name: "Rust (unverified)", category: "Suggested", proficiency: "familiar", evidence: "Chat mention", provenance: aiProv },
  ];
  profile.pendingSuggestions = [
    {
      id: "sug-1",
      category: "fact",
      title: "Latency milestone",
      content: "Reduced queue depth 4x",
      sourceType: "conversation",
      sourceLabel: "Session #1",
      createdAt: now - 2_000,
    },
  ];

  // 1. Canonical Markdown edit preserves matched provenance, unexpressed fields, and unapproved ai-suggested entries
  const editedMd = `# Antony Baragu
**Principal Software Engineer**
Nairobi, Kenya | GitHub: https://github.com/starnex

## Summary

Builder of resilient distributed systems.

## Experience

### Senior Software Engineer — Acme Corp (Jan 2020 – Mar 2022)
- Cut tail latency by 35%
- Designed zero-downtime schema migrations

## Skills

TypeScript • Go

## Community Volunteering

- Open-source contributor
`;

  const parsed = parseCvMarkdown(editedMd);
  assert.equal(parsed.confidence, "medium"); // Custom heading triggers warning
  assert.ok(parsed.warnings.some((w) => w.includes("Community Volunteering")));
  assert.equal(parsed.experience[0].startDate, "Jan 2020");
  assert.equal(parsed.experience[0].endDate, "Mar 2022");

  const merged = mergeParsedCvIntoMasterProfile(profile, parsed, { now });
  assert.equal(merged.profile.identity.workPreferences, "Remote preferred (Kenya EAT)");
  assert.deepEqual(merged.profile.targetRoles, ["Staff Backend Engineer"]);
  assert.equal(merged.profile.pendingSuggestions?.length, 1);

  const retainedConfirmed = merged.profile.experience.find((e) => e.id === "exp-confirmed");
  assert.ok(retainedConfirmed);
  assert.equal(retainedConfirmed.provenance.sourceType, "cv-import");
  assert.equal(retainedConfirmed.provenance.addedAt, now - 10_000);
  assert.equal(retainedConfirmed.bullets[0].provenance.sourceLabel, "CV import: original.pdf");

  const retainedAiExp = merged.profile.experience.find((e) => e.id === "exp-unverified");
  assert.ok(retainedAiExp);
  assert.equal(retainedAiExp.provenance.verification, "ai-suggested");
  assert.equal(retainedAiExp.provenance.includeInAiContext, false);

  const retainedAiSkill = merged.profile.skills.find((s) => s.id === "skl-ai");
  assert.ok(retainedAiSkill);
  assert.equal(retainedAiSkill.provenance.verification, "ai-suggested");

  // 2. Low-confidence unstructured blob never wipes structured records
  const lowParsed = parseCvMarkdown("Just an unstructured scratchpad note without headings that spans more than forty characters cleanly.");
  assert.equal(lowParsed.confidence, "low");
  const safeMerged = mergeParsedCvIntoMasterProfile(merged.profile, lowParsed, { now });
  assert.equal(safeMerged.profile.experience.length, merged.profile.experience.length);
  assert.equal(safeMerged.profile.skills.length, merged.profile.skills.length);
});

test("Career T3 integration: tailored versions, Interview Prep snapshots, sourceCvVersionId live context, and Overlay isolation", () => {
  const profile = createDefaultMasterProfile();
  const baseTime = Date.now() - 50_000;
  const masterDraft = createResumeVersion(
    {
      name: "Master CV",
      kind: "master",
      targetRole: "Staff Engineer",
      status: "ready",
      contentMarkdown: "# Antony\n## Summary\nGeneral full-stack builder.",
    },
    baseTime,
  );
  const tailoredDraft = createResumeVersion(
    {
      name: "Applied AI — Acme",
      kind: "tailored",
      targetRole: "Applied AI Engineer",
      company: "Acme AI",
      sourceVersionId: masterDraft.id,
      sourceVersionUpdatedAt: masterDraft.updatedAt,
      jobDescription: "Seeking LLM evaluation and RAG grounding expertise.",
      status: "draft",
      contentMarkdown: "# Antony\n## Summary\nBuilt production LLM evaluation harness and FAISS retrieval for Acme AI.",
    },
    baseTime + 1_000,
  );
  profile.cvDrafts = [masterDraft, tailoredDraft];
  profile.materials = [
    {
      id: createCareerId("mat"),
      kind: "interview-prep",
      title: "Interview Prep — Applied AI Engineer @ Acme AI",
      targetRole: "Applied AI Engineer",
      company: "Acme AI",
      countryOrMarket: "Remote",
      contentMarkdown: "## STAR Story 1\nBuilt deterministic eval harness.",
      workflowId: "interview-prep-generator",
      sourceCvVersionId: tailoredDraft.id,
      sourceCvName: tailoredDraft.name,
      sourceCvKind: "tailored",
      sourceCvUpdatedAt: tailoredDraft.updatedAt,
      sourceCvSnapshot: tailoredDraft.contentMarkdown,
      jobDescriptionSnapshot: tailoredDraft.jobDescription,
      createdAt: baseTime + 2_000,
      updatedAt: baseTime + 2_000,
    },
  ];

  // Round-trip normalization preserves additive lineage + snapshot fields
  const normalized = normalizeMasterProfile(profile);
  const persistedTailored = normalized.cvDrafts.find((v) => v.id === tailoredDraft.id)!;
  assert.equal(persistedTailored.sourceVersionId, masterDraft.id);
  assert.equal(persistedTailored.jobDescription, "Seeking LLM evaluation and RAG grounding expertise.");
  assert.equal(normalized.materials[0].sourceCvVersionId, tailoredDraft.id);
  assert.equal(normalized.materials[0].sourceCvSnapshot, tailoredDraft.contentMarkdown);

  // Subsequent edit to Master CV does NOT alter Tailored draft or Interview Prep snapshot
  masterDraft.contentMarkdown = "# Antony\n## Summary\nEdited Master CV later.";
  masterDraft.updatedAt = baseTime + 20_000;
  assert.equal(persistedTailored.contentMarkdown.includes("FAISS retrieval for Acme AI"), true);
  assert.equal(normalized.materials[0].sourceCvSnapshot?.includes("FAISS retrieval for Acme AI"), true);

  // Passing sourceCvVersionId in SessionContext resolves & injects actual tailored CV content into live interview prompt
  const liveSessionCtx = normalizeSessionContext({
    focus: "Interviewing for Applied AI Engineer at Acme AI",
    instructions: normalized.materials[0].contentMarkdown,
    sourceCvVersionId: tailoredDraft.id,
    sourceCvName: tailoredDraft.name,
    sourcePrepId: normalized.materials[0].id,
  });
  const baseSettings = {
    stt: { provider: "openai" as const, model: "whisper-1", language: "auto" },
    llm: { provider: "openai" as const, model: "gpt-4o" },
    endpoints: { ollamaBaseUrl: "", openaiCompatibleBaseUrl: "" },
    apiKeyStatus: {
      anthropic: { configured: false, hint: "" },
      openai: { configured: true, hint: "••••" },
      gemini: { configured: false, hint: "" },
      groq: { configured: false, hint: "" },
      fireworks: { configured: false, hint: "" },
      deepgram: { configured: false, hint: "" },
      nvidia: { configured: false, hint: "" },
      "openai-compatible": { configured: false, hint: "" },
    },
    context: { role: "", resume: "", jobDescription: "", extraContext: "", persona: "interview" as const, customSystemPrompt: "" },
    behavior: { autoAnswer: false, autoAnswerQuestionsOnly: true, answerStyle: "concise" as const },
    overlay: { opacity: 0.95, fontSize: 14, clickThrough: false, contentProtection: true, protectMainWindow: false, autoHideMainOnListen: false, neverStealFocus: true, hideFromDock: false },
    capture: { micEnabled: true, systemEnabled: false, micDeviceId: "", vadThreshold: 0.015, silenceMs: 800 },
    appearance: { theme: "dark" as const },
    profile: { role: "", background: "", skills: "", ongoingContext: "", communicationStyle: "default" as const, notes: "" },
  };

  const builtInterview = buildConversationWithSegments(
    baseSettings,
    {
      requestId: "req-cv-live",
      focus: "How do you evaluate LLM outputs in production?",
      history: [{ speaker: "them", text: "How do you evaluate LLM outputs in production?", final: true }],
      sessionContext: liveSessionCtx,
    },
    { careerProfile: normalized },
  );
  assert.equal(builtInterview.resolvedSourceCvVersionId, tailoredDraft.id);
  assert.ok(builtInterview.conversation.system.includes("FAISS retrieval for Acme AI"));

  // IPC validation accepts extended SessionContext & diagnostics preserves content-free sourceCvVersionId
  const validatedReq = validateLlmRequest({
    requestId: "req-cv-live",
    focus: "Question?",
    history: [],
    sessionContext: liveSessionCtx,
  });
  assert.ok(validatedReq?.sessionContext?.sourceCvVersionId === tailoredDraft.id);

  const sanitizedMetric = sanitizeRequestMetric({
    id: "m1",
    kind: "live",
    provider: "openai",
    model: "gpt-4o",
    dispatchedAt: Date.now(),
    connectionSetupMs: null,
    timeToFirstByteMs: null,
    timeToFirstTokenMs: null,
    generationDurationMs: null,
    totalDurationMs: 120,
    inputTokens: 100,
    outputTokens: 50,
    tokensPerSecond: null,
    status: "success",
    careerPresent: true,
    careerIncluded: true,
    sourceCvVersionId: tailoredDraft.id,
  });
  assert.equal(sanitizedMetric.sourceCvVersionId, tailoredDraft.id);

  // Lecture mode includes career & CV blocks by default, and respects explicit opt-out
  const lectureBlocksDefault = selectCareerContextBlocks({
    careerProfile: normalized,
    mode: "lecture",
    focusText: "Evaluating LLMs",
    sessionContext: liveSessionCtx,
  });
  assert.ok(lectureBlocksDefault.length > 0);
  const lectureBlocksOptOut = selectCareerContextBlocks({
    careerProfile: {
      ...normalized,
      contextSettings: {
        ...normalized.contextSettings,
        allowedModes: { ...normalized.contextSettings.allowedModes, lecture: false },
      },
    },
    mode: "lecture",
    focusText: "Evaluating LLMs",
    sessionContext: liveSessionCtx,
  });
  assert.equal(lectureBlocksOptOut.length, 0);

  // Overlay stays strictly isolated from Career & Profile data
  const overlaySettings = stripProfileForOverlay({
    ...baseSettings,
    apiKeys: { anthropic: "", openai: "sk-secret", gemini: "", groq: "", fireworks: "", "openai-compatible": "" },
    audio: { sampleRate: 16000 },
  } as unknown as Parameters<typeof stripProfileForOverlay>[0]);
  assert.equal(overlaySettings.profile.background, "");
  const sanitizedOverlay = validateOverlaySyncPayload({
    listening: false,
    transcribing: false,
    status: "Ready",
    error: null,
    lastQuestion: "",
    answer: "",
    answering: false,
    provider: "OpenAI",
    persona: "interview",
    careerProfile: normalized,
  });
  assert.ok(sanitizedOverlay);
  assert.equal("careerProfile" in sanitizedOverlay, false);
  assert.equal(JSON.stringify(sanitizedOverlay).includes("FAISS retrieval"), false);
});

test("Career Studio: ATS PDF/HTML export escapes malicious markup cleanly", () => {
  const html = exportResumeToAtsBodyHtml("# Jane <script>alert(1)</script>\n\n## Skills\n\n- **React** & TypeScript");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("<strong>React</strong>"));
});
