import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  CategorizedStreamError,
  classifyProviderError,
  formatConnectionTestError,
  formatProviderError,
  redactSecrets,
  validateEndpointUrl,
} from "../src/shared/feedback";
import {
  isValidLlmProvider,
  sanitizeSettingsPatch,
  validateBenchmarkRequest,
} from "../src/shared/ipcValidation";
import {
  filterNvidiaNimTextModels,
  formatModelDisplayName,
  getDocumentedModelContextSpec,
  isExternalProviderDestination,
  isLikelyReasoningModel,
  isLlmProviderConfigured,
  LLM_PROVIDER_ORDER,
  NVIDIA_NIM_DEFAULT_BASE_URL,
  NVIDIA_NIM_HOSTED_MODEL_EXCLUSIONS,
  PROVIDER_CATALOG,
  resolveLiveOutputTokenBudget,
  validateProviderBaseUrl,
} from "../src/shared/providers";
import {
  LLM_DEFAULT_MODELS,
  LLM_MODEL_SUGGESTIONS,
  type Settings,
} from "../src/shared/types";
import { runCareerWorkflowWithTransport } from "../src/main/llm/careerLlm";
import { executeLiveAnswerStream } from "../src/main/llm/liveStreamCore";
import {
  buildNvidiaReasoningExtraBody,
  classifyPromptReasoningNeed,
  clearNvidiaModelCapabilityCacheForTests,
  computeReasoningRetryMaxTokens,
  getNvidiaReasoningCapability,
  isUnsupportedNvidiaReasoningParamError,
  markNvidiaModelReasoningParamUnsupported,
  SlidingWindowRateLimiter,
  isTransientNvidiaError,
  parseRetryAfterMs,
  withNvidiaTransientRetry,
} from "../src/main/llm/nvidiaReliability";
import { selectCareerContextBlocks } from "../src/shared/careerContext";
import { buildConversationWithSegments, formatProviderRequestPayload } from "../src/main/llm/prompt";
import { sanitizeRequestMetric } from "../src/shared/diagnostics";
import { Pipeline } from "../src/renderer/src/lib/pipeline";
import {
  createInMemoryHealthTracker,
  createProviderTestCoordinator,
  resolveOpenAiCompatibleTarget,
} from "../src/main/llm/providerService";
import { generateRollingSummaryWithTransport } from "../src/main/llm/summarizer";
import { createDefaultMasterProfile } from "../src/shared/career";

function makeNvidiaSettings(overrides?: Partial<Settings>): Settings {
  return {
    stt: { provider: "local-whisper", model: "Xenova/whisper-tiny.en", language: "auto" },
    llm: {
      provider: "nvidia",
      model: LLM_DEFAULT_MODELS.nvidia,
      providerModels: { nvidia: LLM_DEFAULT_MODELS.nvidia },
    },
    apiKeys: {
      nvidia: "nvapi-TestNvidiaMockKey9876543210",
    },
    endpoints: {
      ollamaBaseUrl: "http://localhost:11434",
      openaiCompatibleBaseUrl: "",
      nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL,
    },
    context: {
      role: "Staff Distributed Systems Engineer",
      resume: "Built multi-region PostgreSQL and Raft replication services.",
      jobDescription: "Seeking distributed storage engineer.",
      extraContext: "",
      persona: "interview",
      customSystemPrompt: "",
    },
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
    ...overrides,
  };
}

async function withMockHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse, bodyText: string) => void | Promise<void>,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      const bodyText = Buffer.concat(chunks).toString("utf8");
      void Promise.resolve(handler(req, res, bodyText)).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}/v1`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function postChatCompletion(opts: {
  baseUrl: string;
  apiKey: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
}): Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }> {
  const res = await fetch(`${opts.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(opts.body),
    signal: opts.signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${await res.text()}`);
  }
  if (!opts.body.stream) {
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: json.choices?.[0]?.message?.content ?? "",
      inputTokens: json.usage?.prompt_tokens ?? null,
      outputTokens: json.usage?.completion_tokens ?? null,
    };
  }
  const rawSse = await res.text();
  let text = "";
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  for (const line of rawSse.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === "[DONE]") continue;
    const chunk = JSON.parse(payloadStr) as {
      error?: { message?: string };
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
    };
    if (chunk.error) throw new Error(chunk.error.message || "Stream error");
    if (chunk.usage) {
      inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
      outputTokens = chunk.usage.completion_tokens ?? outputTokens;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.reasoning_content) opts.onReasoningDelta?.(delta.reasoning_content);
    if (delta?.content) {
      text += delta.content;
      opts.onDelta?.(delta.content);
    }
  }
  return { text, inputTokens, outputTokens };
}

test("NVIDIA NIM: catalog registration, SSRF URL validation, destination checks, and nvapi secret redaction", () => {
  assert.ok(LLM_PROVIDER_ORDER.includes("nvidia"));
  assert.equal(PROVIDER_CATALOG.nvidia.name, "NVIDIA NIM");
  assert.equal(PROVIDER_CATALOG.nvidia.apiBaseUrl, "https://integrate.api.nvidia.com/v1");
  assert.equal(PROVIDER_CATALOG.nvidia.capabilities.protocolFamily, "openai-compatible");
  assert.equal(PROVIDER_CATALOG.nvidia.supportsModelDiscovery, true);
  assert.ok(LLM_MODEL_SUGGESTIONS.nvidia.length >= 4);
  assert.equal(
    formatModelDisplayName("nvidia", "nvidia/nemotron-3.5-lightning-30b-a3b"),
    "nemotron-3.5-lightning-30b-a3b (nvidia)",
  );

  assert.equal(isValidLlmProvider("nvidia"), true);
  assert.ok(
    validateBenchmarkRequest({ providers: ["groq", "fireworks", "nvidia", "gemini", "openai", "anthropic", "ollama", "openai-compatible"] }),
  );

  // SSRF guards reject metadata IPs, 0.0.0.0, file schemes, and credentialed URLs
  assert.equal(validateProviderBaseUrl("https://integrate.api.nvidia.com/v1").ok, true);
  assert.equal(validateProviderBaseUrl("http://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateProviderBaseUrl("http://0.0.0.0:9000/v1").ok, false);
  assert.equal(validateProviderBaseUrl("https://user:pass@integrate.api.nvidia.com/v1").ok, false);
  assert.equal(validateProviderBaseUrl("file:///etc/passwd").ok, false);
  assert.ok(validateEndpointUrl("http://169.254.169.254/v1", "NVIDIA NIM base URL"));

  // Sanitization rejects SSRF nvidiaBaseUrl while allowing valid custom URL
  const sanitizedBad = sanitizeSettingsPatch({
    endpoints: { nvidiaBaseUrl: "http://169.254.169.254/v1" },
  });
  assert.equal(sanitizedBad.endpoints?.nvidiaBaseUrl, undefined);
  const sanitizedGood = sanitizeSettingsPatch({
    endpoints: { nvidiaBaseUrl: "http://127.0.0.1:8000/v1/" },
  });
  assert.equal(sanitizedGood.endpoints?.nvidiaBaseUrl, "http://127.0.0.1:8000/v1");

  // External destination classifies hosted NIM as external and loopback self-hosted NIM as local
  assert.equal(
    isExternalProviderDestination("nvidia", { nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL }),
    true,
  );
  assert.equal(
    isExternalProviderDestination("nvidia", { nvidiaBaseUrl: "http://127.0.0.1:8000/v1" }),
    false,
  );

  // Configuration requires both valid URL and NVIDIA key
  assert.equal(
    isLlmProviderConfigured("nvidia", {
      endpoints: { ollamaBaseUrl: "", openaiCompatibleBaseUrl: "", nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL },
      apiKeyStatus: {
        anthropic: { configured: false, hint: "" },
        openai: { configured: false, hint: "" },
        gemini: { configured: false, hint: "" },
        groq: { configured: false, hint: "" },
        fireworks: { configured: false, hint: "" },
        nvidia: { configured: false, hint: "" },
        deepgram: { configured: false, hint: "" },
        "openai-compatible": { configured: false, hint: "" },
      },
    }),
    false,
  );
  assert.equal(
    isLlmProviderConfigured("nvidia", {
      endpoints: { ollamaBaseUrl: "", openaiCompatibleBaseUrl: "", nvidiaBaseUrl: "http://169.254.169.254/v1" },
      apiKeys: { nvidia: "nvapi-TestNvidiaMockKey9876543210" },
    }),
    false,
  );
  assert.equal(
    isLlmProviderConfigured("nvidia", {
      endpoints: { ollamaBaseUrl: "", openaiCompatibleBaseUrl: "", nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL },
      apiKeys: { nvidia: "nvapi-TestNvidiaMockKey9876543210" },
    }),
    true,
  );

  // Secret redaction masks nvapi- tokens
  const scrubbed = redactSecrets("Auth error with nvapi-AbCdEfGhIjKlMnOp1234", []);
  assert.ok(!scrubbed.includes("nvapi-AbCdEfGhIjKlMnOp1234"));
  assert.ok(scrubbed.includes("[redacted]"));
});

test("NVIDIA NIM: model catalog filtering extracts capabilities and handles hosted exclusions cleanly", () => {
  const sampleCatalog = [
    {
      id: "nvidia/nemotron-3.5-lightning-30b-a3b",
      owned_by: "nvidia",
    },
    {
      id: "moonshotai/kimi-k3.1-pro",
      owned_by: "moonshotai",
      context_window: 1048576,
      model_type: "vlm",
      supports_structured_output: true,
      supports_thinking: true,
      supports_tools: true,
    },
    {
      id: "nvidia/nemotron-3.5-embed-8b",
      owned_by: "nvidia",
    },
    {
      id: "nvidia/nemotron-3.5-decision-8b",
      owned_by: "nvidia",
      supported_endpoints: ["/v1/decisions", "/v1/systemone"],
    },
    {
      id: "nvidia/parakeet-ctc-1.1b-asr",
      owned_by: "nvidia",
    },
    {
      id: "nvidia/nemotron-3-super-120b-a12b",
      owned_by: "nvidia",
    },
  ];

  // Hosted gateway filters embeds, decision-only endpoints, ASR models, and known hosted-404 exclusions
  const hosted = filterNvidiaNimTextModels(sampleCatalog, { isDefaultHostedBase: true });
  assert.deepEqual(
    hosted.map((m) => m.id),
    ["nvidia/nemotron-3.5-lightning-30b-a3b", "moonshotai/kimi-k3.1-pro"],
  );
  const kimi = hosted[1];
  assert.equal(kimi.contextWindow, 1048576);
  assert.equal(kimi.supportsReasoning, true);
  assert.equal(kimi.supportsTools, true);
  assert.equal(kimi.supportsStructuredOutput, true);
  assert.equal(kimi.supportsVision, true);
  // First model omitted capabilities -> stay undefined (never invented)
  assert.equal(hosted[0].contextWindow, null);
  assert.equal(hosted[0].supportsTools, undefined);

  // Custom self-hosted NIM endpoint keeps models on the hosted exclusion list
  assert.ok(NVIDIA_NIM_HOSTED_MODEL_EXCLUSIONS.has("nvidia/nemotron-3-super-120b-a12b"));
  const selfHosted = filterNvidiaNimTextModels(sampleCatalog, { isDefaultHostedBase: false });
  assert.ok(selfHosted.some((m) => m.id === "nvidia/nemotron-3-super-120b-a12b"));
});

test("NVIDIA NIM: discovery caching, base URL cache invalidation, and error handling via mock HTTP server", async () => {
  let modelsHits = 0;
  let forceMode: "ok" | "unauthorized" | "rate-limit" = "ok";

  await withMockHttpServer((req, res) => {
    if (req.url === "/v1/models" && req.method === "GET") {
      modelsHits += 1;
      assert.equal(req.headers.authorization, "Bearer nvapi-TestNvidiaMockKey9876543210");
      if (forceMode === "unauthorized") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
        return;
      }
      if (forceMode === "rate-limit") {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Too many requests" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: [
            {
              id: "qwen/qwen4-35b-a3b",
              owned_by: "qwen",
              context_window: 1048576,
              supports_thinking: true,
              supports_tools: true,
            },
            {
              id: "nvidia/nemotron-3.5-lightning-30b-a3b",
              owned_by: "nvidia",
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404).end();
  }, async (baseUrl) => {
    const settings = makeNvidiaSettings({
      endpoints: {
        ollamaBaseUrl: "http://localhost:11434",
        openaiCompatibleBaseUrl: "",
        nvidiaBaseUrl: baseUrl,
      },
    });
    const coordinator = createProviderTestCoordinator();
    const tracker = createInMemoryHealthTracker(settings);

    const first = await coordinator.listModels(settings, "nvidia", false, { sink: tracker.sink });
    assert.equal(first.live, true);
    assert.equal(first.status, "live");
    assert.equal(modelsHits, 1);
    assert.ok(first.models.includes("qwen/qwen4-35b-a3b"));
    assert.equal(coordinator.getCachedModelInfo("nvidia", "qwen/qwen4-35b-a3b")?.contextWindow, 1048576);

    // Second call uses cache
    const second = await coordinator.listModels(settings, "nvidia", false, { sink: tracker.sink });
    assert.equal(second.cached, true);
    assert.equal(modelsHits, 1);

    // Changing base URL invalidates cache immediately
    const altSettings = makeNvidiaSettings({
      endpoints: {
        ollamaBaseUrl: "http://localhost:11434",
        openaiCompatibleBaseUrl: "",
        nvidiaBaseUrl: `${baseUrl}/`,
      },
    });
    // Also test 401 and 429 fallback on forced refresh
    forceMode = "unauthorized";
    const authErr = await coordinator.listModels(settings, "nvidia", true, { sink: tracker.sink });
    assert.equal(authErr.live, false);
    assert.equal(authErr.status, "error");
    assert.match(authErr.error || "", /authenticate/i);

    forceMode = "rate-limit";
    const rateErr = await coordinator.listModels(altSettings, "nvidia", false, { sink: tracker.sink });
    assert.equal(rateErr.live, false);
    assert.match(rateErr.error || "", /rate-limit|quota/i);
  });
});

test("NVIDIA NIM: connection tests, FCC error classifications, streaming + reasoning_content, and transient retry", async () => {
  // FCC-derived NVIDIA error classifications
  assert.equal(
    classifyProviderError(new Error("400 Function id 'abc': degraded function cannot be invoked")),
    "server",
  );
  assert.equal(
    classifyProviderError(new Error("400 max_tokens must be at least 1, got -42")),
    "context-length",
  );
  assert.equal(
    classifyProviderError(new Error("404 Model deprecated on hosted endpoint")),
    "invalid-model",
  );
  const nimRateMsg = formatProviderError("nvidia", new Error("429 Too many requests"));
  assert.match(nimRateMsg.message, /never switches|NVIDIA NIM/i);

  // SlidingWindowRateLimiter enforces cap + concurrency + sliding window reset + abort
  let fakeNow = 10_000;
  const limiter = new SlidingWindowRateLimiter({
    rateLimit: 2,
    windowMs: 1_000,
    maxConcurrency: 1,
    now: () => fakeNow,
  });
  const rel1 = await limiter.acquire();
  assert.equal(limiter.getStats().inFlight, 1);
  // Aborted waiter rejects promptly without leaking slot
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  await assert.rejects(() => limiter.acquire(abortCtrl.signal), /Abort/i);
  rel1();
  assert.equal(limiter.getStats().inFlight, 0);
  // Advance past windowMs and verify sliding window prunes expired timestamps
  fakeNow += 1_500;
  assert.equal(limiter.getStats().recentCount, 0);
  const rel2 = await limiter.acquire();
  rel2();

  // withNvidiaTransientRetry retries once pre-stream on 429/degraded and NEVER post-stream or on 401
  let attempts = 0;
  const retriedOk = await withNvidiaTransientRetry({
    signal: new AbortController().signal,
    hasStreamedOutput: () => false,
    sleepFn: async () => undefined,
    run: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("429 Too many requests");
      return "recovered";
    },
  });
  assert.equal(retriedOk, "recovered");
  assert.equal(attempts, 2);

  let streamedAttempts = 0;
  await assert.rejects(
    () =>
      withNvidiaTransientRetry({
        signal: new AbortController().signal,
        hasStreamedOutput: () => true,
        sleepFn: async () => undefined,
        run: async () => {
          streamedAttempts += 1;
          throw new Error("503 Service unavailable");
        },
      }),
    /503/,
  );
  assert.equal(streamedAttempts, 1);
  assert.equal(isTransientNvidiaError(new Error("401 Invalid API key")), false);
  assert.equal(parseRetryAfterMs({ headers: { "retry-after": "2" } }), 2000);

  // Real HTTP SSE streaming + connection test + invalid-model + rate-limit + negative max_tokens budget retry
  let chatCalls = 0;
  await withMockHttpServer((req, res, bodyText) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      chatCalls += 1;
      const parsed = JSON.parse(bodyText) as { model?: string; stream?: boolean; messages?: Array<{ role: string; content: string }> };

      if (parsed.model === "bad/deprecated-model") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Model deprecated or not found" } }));
        return;
      }
      if (parsed.model === "test/rate-once" && chatCalls === 1) {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Rate limit exceeded" } }));
        return;
      }

      if (parsed.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        // Send reasoning_content first (should reset idle timer & NOT pollute user answer text)
        res.write(
          `data: ${JSON.stringify({
            id: "cmpl-1",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: { reasoning_content: "Thinking privately..." } }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: "cmpl-1",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: { content: "Hello from " } }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: "cmpl-1",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: { content: "NVIDIA NIM!" } }],
            usage: { prompt_tokens: 18, completion_tokens: 6 },
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "cmpl-test",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 1 },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  }, async (baseUrl) => {
    const settings = makeNvidiaSettings({
      endpoints: {
        ollamaBaseUrl: "http://localhost:11434",
        openaiCompatibleBaseUrl: "",
        nvidiaBaseUrl: baseUrl,
      },
    });
    const coordinator = createProviderTestCoordinator();
    const tracker = createInMemoryHealthTracker(settings);

    const runOpenAiInference = async ({
      model,
      apiKey,
      baseURL,
      signal,
    }: {
      model: string;
      apiKey: string;
      baseURL: string | undefined;
      signal: AbortSignal;
    }): Promise<void> => {
      await postChatCompletion({
        baseUrl: baseURL || NVIDIA_NIM_DEFAULT_BASE_URL,
        apiKey,
        body: { model, max_tokens: 8, messages: [{ role: "user", content: "Reply with OK." }] },
        signal,
      });
    };

    const okTest = await coordinator.testConnection(settings, "nvidia", LLM_DEFAULT_MODELS.nvidia, {
      sink: tracker.sink,
      transport: { runInferenceTest: runOpenAiInference },
    });
    assert.equal(okTest.ok, true);
    assert.equal(okTest.outcome, "success");

    const badModelTest = await coordinator.testConnection(settings, "nvidia", "bad/deprecated-model", {
      sink: tracker.sink,
      transport: { runInferenceTest: runOpenAiInference },
    });
    assert.equal(badModelTest.ok, false);
    assert.equal(badModelTest.outcome, "model-unavailable");

    // Stream answer through executeLiveAnswerStream against local HTTP server
    const controller = new AbortController();
    const deltas: string[] = [];
    let reasoningSeen = 0;
    const { result: streamedCount, contextStatus } = await executeLiveAnswerStream({
      settings,
      req: {
        requestId: "nim-stream-1",
        history: [{ role: "user", text: "Hi" }, { role: "assistant", text: "Hello!" }],
        focus: "Introduce yourself briefly.",
        focusRole: "user",
        focusSource: "manual",
        userConfirmedExternalSend: true,
      },
      careerProfile: null,
      maxOutputTokensCap: 512,
      callerSignal: controller.signal,
      hasStreamedOutput: () => deltas.length > 0,
      runAttempt: async (budget) => {
        const { apiKey, baseURL } = resolveOpenAiCompatibleTarget(settings, "nvidia", settings.llm.model);
        const payload = formatProviderRequestPayload(
          "nvidia",
          settings.llm.model,
          budget.conversation,
          budget.requestedOutputTokens,
        );
        assert.equal(payload.kind, "openai-compatible");
        if (payload.kind !== "openai-compatible") throw new Error("unexpected");
        await postChatCompletion({
          baseUrl: baseURL || baseUrl,
          apiKey,
          body: {
            model: payload.model,
            messages: payload.messages,
            max_tokens: payload.max_tokens,
            stream: true,
            ...(payload.includeUsage ? { stream_options: { include_usage: true } } : {}),
          },
          signal: controller.signal,
          onReasoningDelta: () => {
            reasoningSeen += 1;
          },
          onDelta: (d) => deltas.push(d),
        });
        return deltas.length;
      },
    });
    assert.ok(streamedCount >= 2);
    assert.equal(reasoningSeen, 1);
    assert.equal(deltas.join(""), "Hello from NVIDIA NIM!");
    assert.ok(!deltas.join("").includes("Thinking privately"));
    assert.equal(contextStatus.mode, "interview");

    // Test retry + rate limiter + OpenAI-compatible completion on transient 429
    chatCalls = 0;
    const retriedRes = await withNvidiaTransientRetry({
      signal: new AbortController().signal,
      hasStreamedOutput: () => false,
      sleepFn: async () => undefined,
      run: () =>
        postChatCompletion({
          baseUrl,
          apiKey: settings.apiKeys.nvidia,
          body: {
            model: "test/rate-once",
            max_tokens: 64,
            messages: [{ role: "user", content: "Ping" }],
          },
        }),
    });
    assert.equal(retriedRes.text, "OK");
    assert.equal(chatCalls, 2);

    // Format connection test error covers invalid model & rate limit cleanly
    const fmt = formatConnectionTestError("nvidia", "bad/model", new Error("404 not found"));
    assert.equal(fmt.outcome, "model-unavailable");
    assert.match(fmt.message, /NVIDIA NIM/);
  });
});

test("NVIDIA NIM: Career LLM consent gating, Rolling Summary, and provider target isolation", async () => {
  const settings = makeNvidiaSettings({
    endpoints: {
      ollamaBaseUrl: "http://localhost:11434",
      openaiCompatibleBaseUrl: "",
      nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL,
    },
  });

  const resolvedTarget = resolveOpenAiCompatibleTarget(settings, "nvidia", LLM_DEFAULT_MODELS.nvidia);
  assert.equal(resolvedTarget.baseURL, NVIDIA_NIM_DEFAULT_BASE_URL);
  assert.equal(resolvedTarget.apiKey, "nvapi-TestNvidiaMockKey9876543210");

  // External consent disabled blocks Career workflow on hosted NVIDIA NIM (never leaks CV)
  const profileNoConsent = createDefaultMasterProfile();
  const blocked = await runCareerWorkflowWithTransport({
    settings,
    careerProfile: {
      ...profileNoConsent,
      contextSettings: { ...profileNoConsent.contextSettings, allowExternalAiProcessing: false },
    },
    request: {
      requestId: "nim-career-blocked",
      workflowId: "interview-prep-generator",
      targetRole: "Staff Engineer",
    },
    callerSignal: new AbortController().signal,
    transport: async () => {
      throw new Error("Must not call transport without consent");
    },
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.errorCode, "consent-required");

  // Consented Career workflow executes cleanly on NVIDIA NIM
  const allowed = await runCareerWorkflowWithTransport({
    settings,
    careerProfile: {
      ...profileNoConsent,
      contextSettings: { ...profileNoConsent.contextSettings, allowExternalAiProcessing: true },
    },
    request: {
      requestId: "nim-career-ok",
      workflowId: "interview-prep-generator",
      targetRole: "Staff Engineer",
      jobDescriptionText: "Design resilient PostgreSQL failover systems with low RTO.",
    },
    callerSignal: new AbortController().signal,
    transport: async () => ({
      text: "### Technical Depth\n- Prepare Raft failover tradeoffs and 30s RPO examples.",
      inputTokens: 120,
      outputTokens: 30,
    }),
  });
  assert.equal(allowed.ok, true);
  if (allowed.ok) assert.equal(allowed.provider, "nvidia");

  // Rolling summary integrates cleanly with local mock HTTP server using NVIDIA NIM
  await withMockHttpServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(
      `data: ${JSON.stringify({
        choices: [
          {
            index: 0,
            delta: {
              content: JSON.stringify({
                objective: "Discuss multi-region storage failover",
                establishedFacts: ["User built PostgreSQL HA"],
                decisions: [],
                openQuestions: [],
                constraints: [],
                importantEntities: ["Patroni"],
                nextSteps: [],
              }),
            },
          },
        ],
      })}\n\n`,
    );
    res.write("data: [DONE]\n\n");
    res.end();
  }, async (baseUrl) => {
    const sumRes = await generateRollingSummaryWithTransport({
      req: {
        sessionId: "sess-nim-1",
        sessionGeneration: 1,
        persona: "interview",
        toTurnSeq: 2,
        summaryVersion: 1,
        turnsToSummarize: [
          { seq: 1, role: "other", source: "live", text: "Tell me about PostgreSQL failover." },
          { seq: 2, role: "assistant", text: "Highlight Patroni DCS consensus." },
        ],
      },
      callerSignal: new AbortController().signal,
      runCompletion: async (conversation, maxTokens, signal) => {
        const payload = formatProviderRequestPayload("nvidia", settings.llm.model, conversation, maxTokens);
        assert.equal(payload.kind, "openai-compatible");
        if (payload.kind !== "openai-compatible") throw new Error("unexpected");
        const out = await postChatCompletion({
          baseUrl,
          apiKey: settings.apiKeys.nvidia,
          body: {
            model: payload.model,
            messages: payload.messages,
            max_tokens: payload.max_tokens,
            stream: true,
          },
          signal,
        });
        return out.text;
      },
    });
    assert.equal(sumRes.ok, true);
    if (sumRes.ok) {
      assert.equal(sumRes.summary.sections.objective, "Discuss multi-region storage failover");
    }
  });
});

test("NVIDIA NIM: live 34-model catalog snapshot filtering, Live Interview cancellation/session isolation, and reasoning-only empty stream classification", async () => {
  // 1. Live 34-model snapshot verification (retains 16 chat-eligible models, excludes 18 non-chat/decision/404 entries)
  const liveSnapshot = [
    { id: "bigcode/starcoder2-15b", owned_by: "bigcode" },
    { id: "fastino/gliner2-pii", owned_by: "fastino" },
    { id: "google/gemma-3-12b-it", owned_by: "google" },
    { id: "google/gemma-3-4b-it", owned_by: "google" },
    { id: "minimaxai/minimax-m3.1-flash", owned_by: "minimaxai" },
    {
      id: "moonshotai/kimi-k3.1-pro",
      owned_by: "moonshotai",
      context_window: 1048576,
      model_type: "vlm",
      supports_structured_output: true,
      supports_thinking: true,
      supports_tools: true,
    },
    { id: "nvidia/ai-synthetic-video-detector", owned_by: "nvidia" },
    { id: "nvidia/cosmos-reason2-8b", owned_by: "nvidia" },
    { id: "nvidia/embed-qa-4", owned_by: "nvidia" },
    { id: "nvidia/ising-calibration-1.5-31b", owned_by: "nvidia" },
    { id: "nvidia/llama-3.1-nemoguard-8b-topic-control", owned_by: "nvidia" },
    { id: "nvidia/llama-3.1-nemotron-safety-guard-8b-v3", owned_by: "nvidia" },
    { id: "nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1", owned_by: "nvidia" },
    { id: "nvidia/llama-3.2-nv-embedqa-1b-v1", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3-ultra-550b-a55b", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3.5-bolt-e4b", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3.5-content-safety", owned_by: "nvidia" },
    {
      id: "nvidia/nemotron-3.5-decision-8b",
      owned_by: "nvidia",
      supported_endpoints: ["/v1/decisions", "/v1/systemone"],
    },
    { id: "nvidia/nemotron-3.5-embed-1b", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3.5-embed-8b", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3.5-lightning-30b-a3b", owned_by: "nvidia" },
    { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", owned_by: "nvidia" },
    { id: "nvidia/nv-embedqa-mistral-7b-v2", owned_by: "nvidia" },
    { id: "nvidia/nvclip", owned_by: "nvidia" },
    { id: "nvidia/riva-translate-4b-instruct-v2", owned_by: "nvidia" },
    {
      id: "perplexity-ai/pplx-decider-v1.3",
      owned_by: "perplexity-ai",
      supported_endpoints: ["/v1/decisions", "/v1/systemone"],
    },
    { id: "poolside/laguna-xs-2.1", owned_by: "poolside" },
    {
      id: "qwen/qwen4-35b-a3b",
      owned_by: "qwen",
      context_window: 1048576,
      model_type: "vlm",
      supports_structured_output: true,
      supports_thinking: true,
      supports_tools: true,
    },
    { id: "snowflake/arctic-embed-l", owned_by: "snowflake" },
    { id: "stepfun-ai/step-5-preview", owned_by: "stepfun-ai" },
    { id: "thinkingmachines/inkling-2-mini", owned_by: "thinkingmachines" },
    { id: "thinkingmachines/inkling-2-small", owned_by: "thinkingmachines" },
    { id: "z-ai/glm-5.3-flash", owned_by: "z-ai" },
  ];
  const filteredLive = filterNvidiaNimTextModels(liveSnapshot, { isDefaultHostedBase: true });
  assert.equal(filteredLive.length, 16);
  assert.equal(filteredLive.some((m) => m.id === "nvidia/nemotron-3.5-decision-8b"), false);
  assert.equal(filteredLive.some((m) => m.id === "perplexity-ai/pplx-decider-v1.3"), false);
  assert.equal(filteredLive.some((m) => m.id === "bigcode/starcoder2-15b"), false);

  // 2. Reasoning-only empty stream error classification
  const emptyErr = new CategorizedStreamError(
    "NVIDIA NIM spent its response budget on internal reasoning without producing a final answer.",
    "empty",
  );
  assert.equal(emptyErr.category, "empty");
  const formattedEmpty = formatProviderError("nvidia", emptyErr, { empty: true });
  assert.equal(formattedEmpty.title, "Empty response");
  assert.match(formattedEmpty.message, /NVIDIA NIM returned an empty response/i);

  // 3. Live Interview + NVIDIA NIM consent, cancellation, and session-switch isolation
  const settings = makeNvidiaSettings({
    context: {
      role: "Staff Distributed Systems Engineer",
      resume: "Built Raft storage engines.",
      jobDescription: "Distributed storage design.",
      extraContext: "",
      persona: "interview",
      customSystemPrompt: "",
    },
  });
  const profileNoConsent = createDefaultMasterProfile();
  profileNoConsent.contextSettings.allowExternalAiProcessing = false;

  await assert.rejects(
    () =>
      executeLiveAnswerStream({
        settings,
        req: {
          requestId: "live-nim-blocked",
          focus: "How does Raft prevent split brain?",
          history: [],
          sessionContext: {
            focus: "",
            instructions: "",
            liveInterviewContext: {
              version: 1,
              snapshotId: "snap-1",
              createdAt: Date.now(),
              locked: true,
              cvSourceKind: "career-memory-only",
              cvVersionId: "career-memory",
              cvVersionName: "Career Memory",
              cvContentFormat: "structured-memory",
              cvExtractionQuality: "ok",
              cvMarkdownSnapshot: "",
              roleTitle: "Staff Distributed Systems Engineer",
              jobDescription: "Lead distributed storage reliability and multi-region failover.",
              assessmentAreas: ["Consensus", "Failover"],
              verifiedCandidateFacts: [],
              excludedUnverifiedCount: 0,
              externalAiConsented: false,
            },
          },
        },
        careerProfile: profileNoConsent,
        maxOutputTokensCap: 512,
        callerSignal: new AbortController().signal,
        hasStreamedOutput: () => false,
        runAttempt: async () => "must-not-run",
      }),
    (err: unknown) => err instanceof CategorizedStreamError && err.category === "consent-required",
  );

  // Mid-stream abort & stale-session generation guard prevent old NVIDIA deltas from leaking across provider switch
  const profileConsented = {
    ...profileNoConsent,
    contextSettings: { ...profileNoConsent.contextSettings, allowExternalAiProcessing: true },
  };
  let activeGeneration = 1;
  const ctrl = new AbortController();
  const captured: string[] = [];
  await assert.rejects(
    () =>
      executeLiveAnswerStream({
        settings,
        req: {
          requestId: "live-nim-cancel",
          focus: "Explain quorum intersection.",
          history: [],
          userConfirmedExternalSend: true,
        },
        careerProfile: profileConsented,
        maxOutputTokensCap: 512,
        callerSignal: ctrl.signal,
        isSessionValid: () => activeGeneration === 1,
        hasStreamedOutput: () => captured.length > 0,
        runAttempt: async () => {
          // Simulate provider/session switch incrementing generation before aborting old stream
          activeGeneration = 2;
          ctrl.abort();
          throw new DOMException("Aborted on session switch", "AbortError");
        },
      }),
    /Abort/i,
  );
  assert.equal(captured.length, 0);
});

test("NVIDIA NIM reasoning token budgets, empty-answer recovery, and career fullName context", async () => {
  // 1. Reasoning model detection & documented NVIDIA context windows
  assert.equal(isLikelyReasoningModel("nvidia", "nvidia/nemotron-3.5-lightning-30b-a3b"), true);
  assert.equal(isLikelyReasoningModel("nvidia", "qwen/qwen4-35b-a3b"), true);
  assert.equal(isLikelyReasoningModel("nvidia", "moonshotai/kimi-k3.1-pro"), true);
  assert.equal(isLikelyReasoningModel("nvidia", "google/gemma-3-12b-it"), false);
  assert.equal(isLikelyReasoningModel("groq", "llama-3.3-70b-versatile"), false);

  assert.equal(getDocumentedModelContextSpec("nvidia", "qwen/qwen4-35b-a3b")?.contextWindow, 1_048_576);
  assert.equal(getDocumentedModelContextSpec("nvidia", "moonshotai/kimi-k3.1-pro")?.contextWindow, 1_048_576);

  assert.equal(resolveLiveOutputTokenBudget("nvidia", "qwen/qwen4-35b-a3b", null, 1024), 4096);
  assert.equal(
    resolveLiveOutputTokenBudget("nvidia", "nvidia/nemotron-3.5-lightning-30b-a3b", null, 1024),
    3072,
  );
  assert.equal(
    resolveLiveOutputTokenBudget(
      "nvidia",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      {
        id: "nvidia/nemotron-3.5-lightning-30b-a3b",
        displayName: "nemotron-3.5-lightning-30b-a3b (nvidia)",
        supportsStreaming: true,
        contextWindow: 131_072,
        supportsReasoning: true,
      },
      1024,
    ),
    4096,
  );
  assert.equal(resolveLiveOutputTokenBudget("nvidia", "google/gemma-3-12b-it", null, 1024), 1024);

  // 2. executeLiveAnswerStream preserves reasoning budgets above 1024 instead of clamping
  const nimSettings = makeNvidiaSettings({
    llm: {
      provider: "nvidia",
      model: "qwen/qwen4-35b-a3b",
      providerModels: { nvidia: "qwen/qwen4-35b-a3b" },
    },
    context: {
      role: "",
      resume: "",
      jobDescription: "",
      extraContext: "",
      persona: "meeting",
      customSystemPrompt: "",
    },
  });
  let observedMaxTokens = 0;
  await executeLiveAnswerStream({
    settings: nimSettings,
    req: {
      requestId: "nim-budget-preserve",
      focus: "What is Raft?",
      history: [],
      userConfirmedExternalSend: true,
    },
    careerProfile: null,
    maxOutputTokensCap: resolveLiveOutputTokenBudget("nvidia", "qwen/qwen4-35b-a3b", null, 1024),
    callerSignal: new AbortController().signal,
    hasStreamedOutput: () => false,
    runAttempt: async (budget) => {
      observedMaxTokens = budget.requestedOutputTokens;
      return "ok";
    },
  });
  assert.equal(observedMaxTokens, 4096);

  // 3. computeReasoningRetryMaxTokens scales safely inside context ceiling
  assert.equal(
    computeReasoningRetryMaxTokens({
      initialMaxTokens: 3072,
      contextWindowTokens: 8192,
      estimatedInputTokens: 900,
    }),
    6144,
  );
  assert.equal(
    computeReasoningRetryMaxTokens({
      initialMaxTokens: 4096,
      contextWindowTokens: 1_048_576,
      estimatedInputTokens: 1200,
    }),
    8192,
  );
  assert.equal(
    computeReasoningRetryMaxTokens({
      initialMaxTokens: 8192,
      contextWindowTokens: 1_048_576,
      estimatedInputTokens: 1200,
    }),
    null,
  );

  // 4. Empty reasoning-only error formats to Regenerate (never misleading Configure AI)
  const emptyErr = new CategorizedStreamError(
    "NVIDIA NIM spent its response budget on internal reasoning without producing a final answer. Try again or pick a faster non-reasoning model in Settings.",
    "empty",
  );
  const formatted = formatProviderError("nvidia", emptyErr.message, { empty: true });
  assert.equal(formatted.title, "Empty response");
  assert.equal(formatted.action?.kind, "retry-answer");
  assert.equal(formatted.action?.label, "Regenerate");

  // 5. Fresh Conversation on external cloud AI attaches Candidate name, Master CV, Target Roles, Education, Skills automatically by default
  const profile = createDefaultMasterProfile();
  assert.equal(profile.contextSettings.allowExternalAiProcessing, true);
  assert.equal(profile.contextSettings.allowedModes.meeting, true);
  assert.equal(profile.contextSettings.allowedModes.lecture, true);
  profile.identity.fullName = "Ada Lovelace";
  profile.identity.location = "London";
  profile.identity.headline = "Principal Distributed Systems Engineer";
  profile.targetRoles = ["Staff Infrastructure Engineer"];
  profile.cvDrafts = [
    {
      id: "cv-master-1",
      name: "Master CV",
      kind: "master",
      targetRole: "Staff Infrastructure Engineer",
      company: "",
      status: "ready",
      contentMarkdown: "# Ada Lovelace\nLed global consensus engine handling 2M ops/sec.",
      createdAt: 1000,
      updatedAt: 1000,
      changeHistory: [],
    },
  ];
  profile.skills = [
    {
      id: "sk-1",
      name: "Distributed Consensus",
      category: "Systems",
      proficiency: "core",
      evidence: "Built Raft cluster",
      provenance: {
        sourceType: "manual",
        sourceLabel: "Manual",
        addedAt: 1000,
        updatedAt: 1000,
        verification: "user-confirmed",
        includeInAiContext: true,
      },
    },
  ];
  profile.education = [
    {
      id: "ed-1",
      institution: "University of Cambridge",
      degree: "BSc Computer Science",
      dateRange: "2014–2018",
      details: "",
      provenance: {
        sourceType: "manual",
        sourceLabel: "Manual",
        addedAt: 1000,
        updatedAt: 1000,
        verification: "user-confirmed",
        includeInAiContext: true,
      },
    },
  ];

  // No sessionContext.sourceCvVersionId and NO userConfirmedExternalSend: should still attach everything automatically on NVIDIA NIM
  let conversationSystem = "";
  const { contextStatus } = await executeLiveAnswerStream({
    settings: nimSettings,
    req: {
      requestId: "nim-fresh-chat-auto-cv",
      focus: "Do you know about me and my background?",
      history: [],
    },
    careerProfile: profile,
    maxOutputTokensCap: 4096,
    callerSignal: new AbortController().signal,
    hasStreamedOutput: () => false,
    runAttempt: async (budget) => {
      conversationSystem = budget.conversation.system;
      return "ok";
    },
  });
  assert.equal(contextStatus.careerContextAttached, true);
  assert.equal(contextStatus.careerExcludedReason, undefined);
  assert.match(conversationSystem, /Candidate name: Ada Lovelace \(London\)/);
  assert.match(conversationSystem, /Active CV version \(Master CV/);
  assert.match(conversationSystem, /Led global consensus engine/);
  assert.match(conversationSystem, /Staff Infrastructure Engineer/);
  assert.match(conversationSystem, /Distributed Consensus/);
  assert.match(conversationSystem, /University of Cambridge/);

  const lectureBlocks = selectCareerContextBlocks({ careerProfile: profile, mode: "lecture" });
  assert.ok(lectureBlocks.some((b) => b.content.includes("Master CV")));
});

test("NVIDIA NIM casual opener reproduction, prompt coherence, model comparison, diagnostics, and terminal Thinking cleanup", () => {
  clearNvidiaModelCapabilityCacheForTests();
  try {
    // 1. Casual opener vs complex reasoning classification
    assert.equal(
      classifyPromptReasoningNeed({
        focusText: "quick question about nvidia second line",
        kind: "live",
        persona: "meeting",
        answerStyle: "concise",
      }),
      "none",
    );
    assert.equal(
      classifyPromptReasoningNeed({
        focusText: "Compare tradeoffs between Raft and Paxos for multi-region distributed consensus.",
        kind: "live",
        persona: "meeting",
        answerStyle: "concise",
      }),
      "bounded",
    );

    // 2. Nemotron vs Gemma reasoning extraBody & unsupported-param fallback cache
    const nemotronNone = buildNvidiaReasoningExtraBody({
      model: "nvidia/nemotron-3.5-lightning-30b-a3b",
      need: "none",
      maxTokens: 1536,
    });
    assert.equal(nemotronNone.reasoningMode, "disabled");
    assert.deepEqual(nemotronNone.extraBody, { chat_template_kwargs: { enable_thinking: false } });

    const nemotronBounded = buildNvidiaReasoningExtraBody({
      model: "nvidia/nemotron-3.5-lightning-30b-a3b",
      need: "bounded",
      maxTokens: 3072,
    });
    assert.equal(nemotronBounded.reasoningMode, "budgeted");
    assert.deepEqual(nemotronBounded.extraBody, {
      chat_template_kwargs: { enable_thinking: true },
      reasoning_budget: 1024,
    });

    const gemma = buildNvidiaReasoningExtraBody({
      model: "google/gemma-3-12b-it",
      need: "bounded",
      maxTokens: 1024,
    });
    assert.equal(gemma.reasoningMode, "default");
    assert.deepEqual(gemma.extraBody, {});
    assert.equal(getNvidiaReasoningCapability("google/gemma-3-12b-it").supportsEnableThinking, false);

    assert.equal(
      isUnsupportedNvidiaReasoningParamError(
        Object.assign(new Error("400 Extra inputs are not permitted: reasoning_budget"), { status: 400 }),
      ),
      true,
    );
    markNvidiaModelReasoningParamUnsupported("nvidia/nemotron-3.5-lightning-30b-a3b", "reasoning_budget");
    const afterBudgetRejected = buildNvidiaReasoningExtraBody({
      model: "nvidia/nemotron-3.5-lightning-30b-a3b",
      need: "bounded",
      maxTokens: 3072,
    });
    assert.deepEqual(afterBudgetRejected.extraBody, { chat_template_kwargs: { enable_thinking: true } });

    // 3. Exact payload inspection for "quick question about nvidia second line" across scenarios:
    //    (a) New chat, (b) 2nd message in existing chat, (c) Career Memory disabled, (d) Gemma, (e) Groq
    const directChatSettings = makeNvidiaSettings({
      context: {
        role: "",
        resume: "",
        jobDescription: "",
        extraContext: "",
        persona: "meeting",
        customSystemPrompt: "",
      },
    });
    const profile = createDefaultMasterProfile();
    profile.identity.fullName = "Ada Lovelace";
    profile.targetRoles = ["Staff Infrastructure Engineer"];

    const builtFirst = buildConversationWithSegments(
      directChatSettings,
      {
        requestId: "r-first",
        focus: "quick question about nvidia second line",
        focusRole: "user",
        focusSource: "manual",
        history: [],
      },
      { careerProfile: profile, careerAccess: { allowed: true } },
    );
    assert.doesNotMatch(builtFirst.conversation.system, /Key point \/ Decision|Draft the user's meeting contribution/);
    assert.match(builtFirst.conversation.system, /direct personal assistant/);
    assert.match(builtFirst.conversation.system, /Candidate name: Ada Lovelace/);

    // 2nd message in same chat & consecutive user turn alternation guard for NVIDIA
    const builtSecond = buildConversationWithSegments(
      directChatSettings,
      {
        requestId: "r-second",
        focus: "quick question about nvidia second line",
        focusRole: "user",
        focusSource: "manual",
        history: [
          { seq: 1, role: "user", source: "manual", text: "Hello" },
          { seq: 2, role: "user", source: "manual", text: "Previous failed turn" },
        ],
      },
      { careerProfile: profile, careerAccess: { allowed: true } },
    );
    const nimPayload = formatProviderRequestPayload(
      "nvidia",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      builtSecond.conversation,
      1536,
    );
    assert.equal(nimPayload.kind, "openai-compatible");
    if (nimPayload.kind === "openai-compatible") {
      // Every non-system message must alternate cleanly without consecutive "user" turns
      const roles = nimPayload.messages.filter((m) => m.role !== "system").map((m) => m.role);
      assert.deepEqual(roles, ["user"]);
    }

    // With Career Memory disabled: direct chat still clean and light
    const noCareerProfile = {
      ...profile,
      contextSettings: { ...profile.contextSettings, enabled: false },
    };
    const builtNoCareer = buildConversationWithSegments(
      directChatSettings,
      {
        requestId: "r-nocareer",
        focus: "quick question about nvidia second line",
        focusRole: "user",
        focusSource: "manual",
        history: [],
      },
      { careerProfile: noCareerProfile, careerAccess: { allowed: true } },
    );
    assert.equal(builtNoCareer.contextLedgerMeta.careerContextAttached, false);

    // Other provider comparison (Groq) uses same direct prompt cleanly
    const groqPayload = formatProviderRequestPayload(
      "groq",
      "llama-3.3-70b-versatile",
      builtFirst.conversation,
      1024,
    );
    assert.equal(groqPayload.kind, "openai-compatible");

    // 4. Structured NVIDIA diagnostics sanitization preserves new fields without leaking content
    const metric = sanitizeRequestMetric({
      id: "m-nim-1",
      kind: "live",
      provider: "nvidia",
      model: "nvidia/nemotron-3.5-lightning-30b-a3b",
      dispatchedAt: 1_740_000_000_000,
      connectionSetupMs: null,
      timeToFirstByteMs: 180,
      timeToFirstTokenMs: 420,
      generationDurationMs: 600,
      totalDurationMs: 1020,
      inputTokens: 450,
      outputTokens: 32,
      tokensPerSecond: 53.3,
      status: "failure",
      errorCategory: "timeout",
      errorMessage: "Stream timed out",
      chunkCount: 0,
      reasoningChunkCount: 48,
      reasoningTokens: 1024,
      finishReason: "length",
      retryCount: 1,
      timeoutPhase: "reasoning",
      httpStatus: 200,
      providerErrorCode: null,
      reasoningMode: "fallback-disabled",
    });
    assert.equal(metric.reasoningChunkCount, 48);
    assert.equal(metric.reasoningTokens, 1024);
    assert.equal(metric.finishReason, "length");
    assert.equal(metric.retryCount, 1);
    assert.equal(metric.timeoutPhase, "reasoning");
    assert.equal(metric.reasoningMode, "fallback-disabled");

    // 5. Pipeline never leaves UI stuck in Thinking... or saves failed partial text on error / cancel
    let answeringState = false;
    let answerCancelledCount = 0;
    let capturedError: string | null = null;
    let capturedAnswer = "";
    let lastDoneMeta: { succeeded: boolean } | null = null;
    const p = new Pipeline(
      {
        getSettings: () => directChatSettings,
        onTranscript: () => undefined,
        onStatus: () => undefined,
        onError: (m) => {
          capturedError = m;
        },
        onAnswerStart: () => {
          answeringState = true;
          capturedError = null;
          capturedAnswer = "";
        },
        onAnswerDelta: (d) => {
          capturedAnswer += d;
        },
        onAnswerDone: (meta) => {
          answeringState = false;
          lastDoneMeta = { succeeded: meta.succeeded };
        },
        onAnswerCancel: () => {
          answeringState = false;
          answerCancelledCount += 1;
        },
      },
      {
        requestAnswer: (_req, h) => {
          // Simulate partial tokens followed by mid-stream timeout error
          h.onToken("Partial text ");
          h.onError("NVIDIA NIM timed out", { errorCategory: "timeout" });
          return () => undefined;
        },
      },
    );
    assert.equal(p.startManualSessionWithId("thread-1"), true);
    assert.equal(p.askManual("quick question about nvidia second line"), true);
    assert.equal(answeringState, false);
    assert.deepEqual(lastDoneMeta, { succeeded: false });
    assert.match(capturedError || "", /timed out/i);
    assert.equal(capturedAnswer, "Partial text ");
    // Partial failed answer must NOT be committed into conversation history
    assert.equal(
      p.getHistory().some((t) => t.role === "assistant"),
      false,
    );

    // Also verify IPC suppressed/cancelled termination clears Thinking cleanly
    const pCancel = new Pipeline(
      {
        getSettings: () => directChatSettings,
        onTranscript: () => undefined,
        onStatus: () => undefined,
        onError: () => undefined,
        onAnswerStart: () => {
          answeringState = true;
        },
        onAnswerDelta: () => undefined,
        onAnswerDone: () => {
          answeringState = false;
        },
        onAnswerCancel: () => {
          answeringState = false;
          answerCancelledCount += 1;
        },
      },
      {
        requestAnswer: (_req, h) => {
          h.onCancel?.();
          return () => undefined;
        },
      },
    );
    assert.equal(pCancel.startManualSessionWithId("thread-2"), true);
    assert.equal(pCancel.askManual("Hi"), true);
    assert.equal(answeringState, false);
    assert.equal(answerCancelledCount, 1);
  } finally {
    clearNvidiaModelCapabilityCacheForTests();
  }
});
