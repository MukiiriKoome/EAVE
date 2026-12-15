import {
  applyConnectionTestResult,
  applyConnectionTestStart,
  applyModelDiscoveryResult,
  createEmptyHealthRecord,
} from "../../shared/diagnostics";
import {
  formatConnectionTestError,
  formatProviderError,
  providerDisplayName,
  redactSecrets,
} from "../../shared/feedback";
import {
  filterFireworksTextModels,
  filterGroqTextModels,
  filterNvidiaNimTextModels,
  filterOpenAiTextModels,
  formatModelDisplayName,
  getFallbackModels,
  isLlmProviderConfigured,
  LLM_PROVIDER_ORDER,
  NVIDIA_NIM_DEFAULT_BASE_URL,
  PROVIDER_CATALOG,
  resolveConnectionTestTarget,
  validateProviderBaseUrl,
} from "../../shared/providers";
import type {
  LlmProviderId,
  ModelDiscoveryResult,
  ModelInfo,
  ProviderHealthRecord,
  Settings,
  TestConnectionResult,
} from "../../shared/types";

export const TEST_CONNECTION_TIMEOUT_MS = 12_000;
const MODEL_LIST_TIMEOUT_MS = 10_000;
const MODEL_CACHE_TTL_MS = 5 * 60_000;

export class ProviderConfigError extends Error {
  constructor(
    public readonly provider: LlmProviderId,
    public readonly model: string,
    public readonly kind: "missingKey" | "missingEndpoint",
    message: string,
  ) {
    super(message);
  }
}

export function collectKnownSecrets(settings: Settings): string[] {
  return Object.values(settings.apiKeys).filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
}

export function resolveProviderKey(settings: Settings, provider: LlmProviderId, model = ""): string {
  const key = settings.apiKeys[provider];
  if (!key || !key.trim()) {
    const formatted = formatConnectionTestError(provider, model, null, { missingKey: true });
    throw new ProviderConfigError(provider, model, "missingKey", formatted.message);
  }
  return key.trim();
}

export function resolveOpenAiCompatibleTarget(
  settings: Settings,
  provider: LlmProviderId,
  model = "",
): { apiKey: string; baseURL: string | undefined } {
  if (provider === "groq") {
    return {
      apiKey: resolveProviderKey(settings, "groq", model),
      baseURL: PROVIDER_CATALOG.groq.apiBaseUrl,
    };
  }
  if (provider === "fireworks") {
    return {
      apiKey: resolveProviderKey(settings, "fireworks", model),
      baseURL: PROVIDER_CATALOG.fireworks.apiBaseUrl,
    };
  }
  if (provider === "nvidia") {
    const rawUrl = (settings.endpoints.nvidiaBaseUrl || NVIDIA_NIM_DEFAULT_BASE_URL).trim();
    const urlCheck = validateProviderBaseUrl(rawUrl);
    if (!urlCheck.ok) {
      throw new ProviderConfigError("nvidia", model, "missingEndpoint", urlCheck.error);
    }
    return {
      apiKey: resolveProviderKey(settings, "nvidia", model),
      baseURL: urlCheck.normalized,
    };
  }
  if (provider === "ollama" || provider === "openai-compatible") {
    const rawUrl = (
      provider === "ollama"
        ? settings.endpoints.ollamaBaseUrl
        : settings.endpoints.openaiCompatibleBaseUrl
    ).trim();
    if (!rawUrl) {
      const formatted = formatConnectionTestError(provider, model, null, {
        missingEndpoint: true,
      });
      throw new ProviderConfigError(provider, model, "missingEndpoint", formatted.message);
    }
    const urlCheck = validateProviderBaseUrl(rawUrl);
    if (!urlCheck.ok) {
      throw new ProviderConfigError(provider, model, "missingEndpoint", urlCheck.error);
    }
    if (provider === "ollama") {
      return {
        baseURL: `${urlCheck.normalized}/v1`,
        apiKey: "ollama",
      };
    }
    return {
      baseURL: urlCheck.normalized,
      // Never fall back to settings.apiKeys.openai for custom endpoints so OpenAI credentials cannot leak to third-party servers.
      apiKey: (settings.apiKeys["openai-compatible"] || "").trim() || "none",
    };
  }
  return {
    apiKey: resolveProviderKey(settings, "openai", model),
    baseURL: PROVIDER_CATALOG.openai.apiBaseUrl,
  };
}

export interface ProviderDiagnosticsSink {
  onTestStart?: (provider: LlmProviderId, model: string, settings: Settings) => void;
  onTestComplete?: (provider: LlmProviderId, result: TestConnectionResult, settings: Settings) => void;
  onModelDiscovery?: (provider: LlmProviderId, result: ModelDiscoveryResult, settings: Settings) => void;
}

export interface ProviderTestTransport {
  runInferenceTest?: (params: {
    provider: LlmProviderId;
    model: string;
    apiKey: string;
    baseURL: string | undefined;
    signal: AbortSignal;
  }) => Promise<void>;
  fetchFn?: typeof fetch;
  listGeminiModels?: (
    apiKey: string,
    signal?: AbortSignal,
  ) => Promise<AsyncIterable<{
    name?: string;
    supportedActions?: string[];
    inputTokenLimit?: number;
    outputTokenLimit?: number;
  }>>;
}

export function createInMemoryHealthTracker(initialSettings: Settings): {
  sink: ProviderDiagnosticsSink;
  getHealth: (provider: LlmProviderId) => ProviderHealthRecord;
  snapshotAll: () => Record<LlmProviderId, ProviderHealthRecord>;
  setSettings: (next: Settings) => void;
} {
  let currentSettings = initialSettings;
  const store = {} as Record<LlmProviderId, ProviderHealthRecord>;

  const ensure = (provider: LlmProviderId): ProviderHealthRecord => {
    const configured = isLlmProviderConfigured(provider, {
      endpoints: currentSettings.endpoints,
      apiKeys: currentSettings.apiKeys,
    });
    if (!store[provider]) {
      store[provider] = createEmptyHealthRecord(provider, configured);
    } else {
      store[provider].configured = configured;
    }
    return store[provider];
  };

  for (const p of LLM_PROVIDER_ORDER) ensure(p);

  return {
    setSettings: (next) => {
      currentSettings = next;
      for (const p of LLM_PROVIDER_ORDER) ensure(p);
    },
    getHealth: (provider) => ({ ...ensure(provider) }),
    snapshotAll: () => {
      const out = {} as Record<LlmProviderId, ProviderHealthRecord>;
      for (const p of LLM_PROVIDER_ORDER) out[p] = { ...ensure(p) };
      return out;
    },
    sink: {
      onTestStart: (provider, model, settings) => {
        currentSettings = settings;
        applyConnectionTestStart(ensure(provider), model);
      },
      onTestComplete: (provider, result, settings) => {
        currentSettings = settings;
        applyConnectionTestResult(ensure(provider), result);
      },
      onModelDiscovery: (provider, result, settings) => {
        currentSettings = settings;
        applyModelDiscoveryResult(ensure(provider), result);
      },
    },
  };
}

interface ModelCacheEntry {
  fingerprint: string;
  expiresAt: number;
  result: ModelDiscoveryResult;
}

export interface ProviderTestCoordinator {
  testConnection: (
    settings: Settings,
    rawProvider?: unknown,
    rawModel?: unknown,
    opts?: {
      sink?: ProviderDiagnosticsSink;
      transport?: ProviderTestTransport;
      timeoutMs?: number;
    },
  ) => Promise<TestConnectionResult>;
  listModels: (
    settings: Settings,
    rawProvider: unknown,
    forceRefresh?: boolean,
    opts?: {
      sink?: ProviderDiagnosticsSink;
      transport?: ProviderTestTransport;
      timeoutMs?: number;
    },
  ) => Promise<ModelDiscoveryResult>;
  /** Returns cached live discovery metadata without triggering any network request. */
  getCachedModelInfo: (provider: LlmProviderId, modelId: string) => ModelInfo | null;
  clearModelCache: () => void;
}

function buildDiscoveryFingerprint(settings: Settings, provider: LlmProviderId): string {
  const keyProv = PROVIDER_CATALOG[provider].apiKeyProvider;
  const key = keyProv ? (settings.apiKeys[keyProv] || "").trim() : "";
  const keySig = key ? `${key.length}:${key.slice(-4)}` : "none";
  const endpointSig =
    provider === "ollama"
      ? settings.endpoints.ollamaBaseUrl
      : provider === "openai-compatible"
        ? settings.endpoints.openaiCompatibleBaseUrl
        : provider === "nvidia"
          ? (settings.endpoints.nvidiaBaseUrl || NVIDIA_NIM_DEFAULT_BASE_URL)
          : "";
  return `${provider}|${keySig}|${endpointSig}`;
}

function makeFallbackDiscovery(
  provider: LlmProviderId,
  opts: { error?: string; status?: ModelDiscoveryResult["status"] } = {},
): ModelDiscoveryResult {
  const details = getFallbackModels(provider);
  return {
    provider,
    models: details.map((d) => d.id),
    details,
    live: false,
    status: opts.status ?? (opts.error ? "error" : "fallback"),
    fetchedAt: Date.now(),
    ...(opts.error ? { error: opts.error } : {}),
  };
}

function resolveInferenceRunner(opts: {
  transport?: ProviderTestTransport;
}): NonNullable<ProviderTestTransport["runInferenceTest"]> {
  const runner = opts.transport?.runInferenceTest;
  if (!runner) {
    throw new Error("No inference transport registered for connection test.");
  }
  return runner;
}

export function createProviderTestCoordinator(): ProviderTestCoordinator {
  const activeTests = new Map<LlmProviderId, { seq: number; controller: AbortController }>();
  const activeModelLists = new Map<LlmProviderId, AbortController>();
  const seqCounters = new Map<LlmProviderId, number>();
  const modelCache = new Map<LlmProviderId, ModelCacheEntry>();

  const testConnection: ProviderTestCoordinator["testConnection"] = async (
    settings,
    rawProvider,
    rawModel,
    opts = {},
  ) => {
    const target = resolveConnectionTestTarget(settings.llm, rawProvider, rawModel);
    if (!target.ok) {
      return {
        ok: false,
        outcome: "missing-credentials",
        errorCategory: "missing-config",
        testedAt: Date.now(),
        message: target.message,
      };
    }

    const { provider, model } = target;
    const nextSeq = (seqCounters.get(provider) ?? 0) + 1;
    seqCounters.set(provider, nextSeq);

    // Abort any older in-flight connection test for this exact provider.
    activeTests.get(provider)?.controller.abort();
    const controller = new AbortController();
    activeTests.set(provider, { seq: nextSeq, controller });

    opts.sink?.onTestStart?.(provider, model, settings);

    let timedOut = false;
    const timeoutMs =
      opts.timeoutMs ?? (provider === "nvidia" ? 18_000 : TEST_CONNECTION_TIMEOUT_MS);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const knownSecrets = collectKnownSecrets(settings);
    const displayName = providerDisplayName(provider);
    const startPerf = performance.now();

    const finish = (result: TestConnectionResult): TestConnectionResult => {
      // Only let the newest test for this provider commit its state to diagnostics.
      if (seqCounters.get(provider) === nextSeq) {
        opts.sink?.onTestComplete?.(provider, result, settings);
      }
      if (activeTests.get(provider)?.controller === controller) {
        activeTests.delete(provider);
      }
      return result;
    };

    try {
      let apiKey: string;
      let baseURL: string | undefined;

      if (provider === "anthropic") {
        apiKey = resolveProviderKey(settings, "anthropic", model);
      } else if (provider === "gemini") {
        apiKey = resolveProviderKey(settings, "gemini", model);
      } else {
        const resolved = resolveOpenAiCompatibleTarget(settings, provider, model);
        apiKey = resolved.apiKey;
        baseURL = resolved.baseURL;
      }

      const runner = resolveInferenceRunner(opts);
      await runner({ provider, model, apiKey, baseURL, signal: controller.signal });

      return finish({
        ok: true,
        provider,
        model,
        outcome: "success",
        latencyMs: Math.max(1, Math.round(performance.now() - startPerf)),
        testedAt: Date.now(),
        message: `Connected to ${displayName} (${formatModelDisplayName(provider, model)}).`,
      });
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - startPerf));
      const superseded =
        controller.signal.aborted && !timedOut && seqCounters.get(provider) !== nextSeq;

      if (err instanceof ProviderConfigError) {
        return finish({
          ok: false,
          provider,
          model,
          latencyMs,
          outcome: "missing-credentials",
          errorCategory: "missing-config",
          testedAt: Date.now(),
          message: err.message,
        });
      }

      const detail = redactSecrets(err instanceof Error ? err.message : String(err), knownSecrets);
      if (!superseded) {
        console.warn(`[llm:${provider}] connection test failed:`, detail);
      }

      const formatted = formatConnectionTestError(provider, model, err, {
        secrets: knownSecrets,
        timedOut: timedOut || superseded,
      });

      return finish({
        ok: false,
        provider,
        model,
        latencyMs,
        outcome: formatted.outcome,
        errorCategory: formatted.errorCategory,
        testedAt: Date.now(),
        message: formatted.message,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const listModels: ProviderTestCoordinator["listModels"] = async (
    settings,
    rawProvider,
    forceRefresh = false,
    opts = {},
  ) => {
    const resolved = resolveConnectionTestTarget(settings.llm, rawProvider);
    if (!resolved.ok) {
      return {
        provider: "openai",
        models: [],
        details: [],
        live: false,
        status: "error",
        fetchedAt: Date.now(),
        error: resolved.message,
      };
    }

    const provider = resolved.provider;
    const fingerprint = buildDiscoveryFingerprint(settings, provider);
    const cached = modelCache.get(provider);
    if (
      !forceRefresh &&
      cached &&
      cached.fingerprint === fingerprint &&
      Date.now() < cached.expiresAt
    ) {
      return { ...cached.result, cached: true };
    }

    const timeoutMs = opts.timeoutMs ?? MODEL_LIST_TIMEOUT_MS;
    const prevListCtrl = activeModelLists.get(provider);
    if (prevListCtrl) {
      prevListCtrl.abort();
    }
    const listController = new AbortController();
    activeModelLists.set(provider, listController);
    let timedOut = false;

    const doFetch = opts.transport?.fetchFn ?? fetch;
    const fetchWithTimeout = async (
      url: string,
      headers: Record<string, string>,
    ): Promise<Response> => {
      const ctrl = new AbortController();
      const onOuterAbort = (): void => ctrl.abort();
      if (listController.signal.aborted) ctrl.abort();
      else listController.signal.addEventListener("abort", onOuterAbort, { once: true });
      const t = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);
      try {
        return await doFetch(url, { headers, signal: ctrl.signal, redirect: "error" });
      } finally {
        clearTimeout(t);
        listController.signal.removeEventListener("abort", onOuterAbort);
      }
    };

    const knownSecrets = collectKnownSecrets(settings);

    try {
      let details: ModelInfo[] = [];

      if (provider === "anthropic" || provider === "openai-compatible") {
        const res = makeFallbackDiscovery(provider, { status: "fallback" });
        opts.sink?.onModelDiscovery?.(provider, res, settings);
        return res;
      }

      if (provider === "groq") {
        const apiKey = (settings.apiKeys.groq || "").trim();
        if (!apiKey) {
          const res = makeFallbackDiscovery(provider, { status: "fallback" });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const resp = await fetchWithTimeout("https://api.groq.com/openai/v1/models", {
          Authorization: `Bearer ${apiKey}`,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${await resp.text()}`);
        }
        const json = (await resp.json()) as { data?: unknown[] };
        details = filterGroqTextModels(Array.isArray(json.data) ? json.data : []);
      } else if (provider === "fireworks") {
        const apiKey = (settings.apiKeys.fireworks || "").trim();
        if (!apiKey) {
          const res = makeFallbackDiscovery(provider, { status: "fallback" });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const headers = { Authorization: `Bearer ${apiKey}` };
        const catalogResp = await fetchWithTimeout(
          "https://api.fireworks.ai/v1/accounts/fireworks/models?filter=supports_serverless=true&pageSize=100",
          headers,
        );
        if (catalogResp.ok) {
          details = filterFireworksTextModels(await catalogResp.json());
        } else if (catalogResp.status === 401 || catalogResp.status === 403) {
          throw new Error(`HTTP ${catalogResp.status} ${await catalogResp.text()}`);
        } else {
          const compatResp = await fetchWithTimeout(
            "https://api.fireworks.ai/inference/v1/models",
            headers,
          );
          if (!compatResp.ok) {
            throw new Error(`HTTP ${compatResp.status} ${await compatResp.text()}`);
          }
          details = filterFireworksTextModels(await compatResp.json());
        }
      } else if (provider === "nvidia") {
        const apiKey = (settings.apiKeys.nvidia || "").trim();
        if (!apiKey) {
          const res = makeFallbackDiscovery(provider, { status: "fallback" });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const rawBase = (settings.endpoints.nvidiaBaseUrl || NVIDIA_NIM_DEFAULT_BASE_URL).trim();
        const urlCheck = validateProviderBaseUrl(rawBase);
        if (!urlCheck.ok) {
          const res = makeFallbackDiscovery(provider, { status: "error", error: urlCheck.error });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const resp = await fetchWithTimeout(`${urlCheck.normalized}/models`, {
          Authorization: `Bearer ${apiKey}`,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${await resp.text()}`);
        }
        const json = (await resp.json()) as { data?: unknown[] };
        details = filterNvidiaNimTextModels(Array.isArray(json.data) ? json.data : [], {
          isDefaultHostedBase: urlCheck.normalized === NVIDIA_NIM_DEFAULT_BASE_URL,
        });
      } else if (provider === "openai") {
        const apiKey = (settings.apiKeys.openai || "").trim();
        if (!apiKey) {
          const res = makeFallbackDiscovery(provider, { status: "fallback" });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const resp = await fetchWithTimeout("https://api.openai.com/v1/models", {
          Authorization: `Bearer ${apiKey}`,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${await resp.text()}`);
        }
        const json = (await resp.json()) as { data?: unknown[] };
        details = filterOpenAiTextModels(Array.isArray(json.data) ? json.data : []);
      } else if (provider === "ollama") {
        const rawBase = settings.endpoints.ollamaBaseUrl.trim();
        const urlCheck = rawBase ? validateProviderBaseUrl(rawBase) : null;
        if (!urlCheck || !urlCheck.ok) {
          const res = makeFallbackDiscovery(provider, { status: "fallback" });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const resp = await fetchWithTimeout(`${urlCheck.normalized}/api/tags`, {});
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const json = (await resp.json()) as { models?: { name?: string }[] };
        const seen = new Set<string>();
        for (const m of json.models ?? []) {
          const id = typeof m.name === "string" ? m.name.trim() : "";
          if (id && !seen.has(id)) {
            seen.add(id);
            details.push({
              id,
              displayName: id,
              supportsStreaming: true,
              contextWindow: null,
            });
          }
        }
      } else if (provider === "gemini") {
        const apiKey = (settings.apiKeys.gemini || "").trim();
        if (!apiKey) {
          const res = makeFallbackDiscovery(provider, { status: "fallback" });
          opts.sink?.onModelDiscovery?.(provider, res, settings);
          return res;
        }
        const ctrl = new AbortController();
        const onOuterAbort = (): void => ctrl.abort();
        if (listController.signal.aborted) ctrl.abort();
        else listController.signal.addEventListener("abort", onOuterAbort, { once: true });
        const timer = setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, timeoutMs);

        let abortRejectListener: (() => void) | null = null;
        try {
          const runGeminiDiscovery = async (): Promise<ModelInfo[]> => {
            const pager = opts.transport?.listGeminiModels
              ? await opts.transport.listGeminiModels(apiKey, ctrl.signal)
              : await (async function* (): AsyncGenerator<{
                  name?: string;
                  supportedActions?: string[];
                  inputTokenLimit?: number;
                  outputTokenLimit?: number;
                }> {
                  // Empty default if no Gemini model transport was injected.
                })();
            const items: ModelInfo[] = [];
            for await (const m of pager) {
              if (ctrl.signal.aborted) {
                throw new DOMException("Model discovery aborted", "AbortError");
              }
              const id = (m.name || "").replace(/^models\//, "");
              const actions = m.supportedActions ?? [];
              if (
                id.startsWith("gemini-") &&
                !/(embedding|imagen|veo|tts|aqa|bisheng)/i.test(id) &&
                (actions.length === 0 || actions.includes("generateContent"))
              ) {
                const maxOut =
                  typeof m.outputTokenLimit === "number" &&
                  Number.isFinite(m.outputTokenLimit) &&
                  m.outputTokenLimit > 0
                    ? m.outputTokenLimit
                    : null;
                items.push({
                  id,
                  displayName: formatModelDisplayName("gemini", id),
                  supportsStreaming: true,
                  contextWindow:
                    typeof m.inputTokenLimit === "number" &&
                    Number.isFinite(m.inputTokenLimit) &&
                    m.inputTokenLimit > 0
                      ? m.inputTokenLimit
                      : null,
                  ...(maxOut !== null ? { maxOutputTokens: maxOut } : {}),
                });
              }
            }
            return items;
          };

          const discoveryPromise = runGeminiDiscovery();
          discoveryPromise.catch(() => undefined);
          const abortPromise = new Promise<never>((_, reject) => {
            if (ctrl.signal.aborted) {
              reject(new DOMException("Model discovery timed out", "AbortError"));
              return;
            }
            abortRejectListener = (): void => {
              reject(
                new DOMException(
                  timedOut ? "Model discovery timed out" : "Model discovery aborted",
                  "AbortError",
                ),
              );
            };
            ctrl.signal.addEventListener("abort", abortRejectListener, { once: true });
          });

          const discovered = await Promise.race([discoveryPromise, abortPromise]);
          const fallbackOrder = getFallbackModels("gemini").map((m) => m.id);
          const preferred = discovered
            .filter((d) => fallbackOrder.includes(d.id))
            .sort((a, b) => fallbackOrder.indexOf(a.id) - fallbackOrder.indexOf(b.id));
          const rest = discovered
            .filter((d) => !fallbackOrder.includes(d.id))
            .sort((a, b) => b.id.localeCompare(a.id));
          details = [...preferred, ...rest];
        } finally {
          clearTimeout(timer);
          listController.signal.removeEventListener("abort", onOuterAbort);
          if (abortRejectListener) {
            ctrl.signal.removeEventListener("abort", abortRejectListener);
          }
        }
      }

      if (details.length === 0) {
        const res = makeFallbackDiscovery(provider, { status: "fallback" });
        opts.sink?.onModelDiscovery?.(provider, res, settings);
        return res;
      }

      const preferredIds = getFallbackModels(provider).map((m) => m.id);
      const ordered = [
        ...details
          .filter((d) => preferredIds.includes(d.id))
          .sort((a, b) => preferredIds.indexOf(a.id) - preferredIds.indexOf(b.id)),
        ...details.filter((d) => !preferredIds.includes(d.id)),
      ];

      const result: ModelDiscoveryResult = {
        provider,
        models: ordered.map((d) => d.id),
        details: ordered,
        live: true,
        status: "live",
        fetchedAt: Date.now(),
      };

      modelCache.set(provider, {
        fingerprint,
        expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
        result,
      });
      opts.sink?.onModelDiscovery?.(provider, result, settings);
      return result;
    } catch (err) {
      const superseded = listController.signal.aborted && !timedOut;
      if (superseded) {
        return makeFallbackDiscovery(provider, {
          status: "error",
          error: "Superseded by a newer model refresh request.",
        });
      }
      const detail = redactSecrets(err instanceof Error ? err.message : String(err), knownSecrets);
      console.warn(`[llm:${provider}] model discovery failed:`, detail);
      const formatted = formatProviderError(provider, err, { secrets: knownSecrets, timedOut });
      const res = makeFallbackDiscovery(provider, {
        status: "error",
        error: formatted.message,
      });
      opts.sink?.onModelDiscovery?.(provider, res, settings);
      return res;
    } finally {
      if (activeModelLists.get(provider) === listController) {
        activeModelLists.delete(provider);
      }
    }
  };

  const getCachedModelInfo: ProviderTestCoordinator["getCachedModelInfo"] = (
    provider,
    modelId,
  ) => {
    const target = modelId.trim();
    if (!target) return null;
    const entry = modelCache.get(provider);
    if (!entry) return null;
    const normalizedTarget = formatModelDisplayName(provider, target);
    for (const detail of entry.result.details) {
      if (
        detail.id === target ||
        formatModelDisplayName(provider, detail.id) === normalizedTarget
      ) {
        return detail;
      }
    }
    return null;
  };

  return {
    testConnection,
    listModels,
    getCachedModelInfo,
    clearModelCache: () => modelCache.clear(),
  };
}
