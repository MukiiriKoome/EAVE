import { useEffect, useRef, useState } from "react";
import {
  BENCHMARK_CONTROLLED_PROMPT,
  BENCHMARK_MAX_OUTPUT_TOKENS,
  summarizeRequestWindow,
} from "@shared/diagnostics";
import {
  sanitizeErrorText,
  validateEndpointUrl,
  validateModelId,
} from "@shared/feedback";
import {
  formatModelDisplayName,
  getProviderSelectedModel,
  isLlmProviderConfigured,
  LLM_PROVIDER_ORDER,
  NVIDIA_NIM_DEFAULT_BASE_URL,
  PROVIDER_CATALOG,
} from "@shared/providers";
import {
  LLM_DEFAULT_MODELS,
  LLM_MODEL_SUGGESTIONS,
  type BenchmarkRunRecord,
  type DiagnosticsSnapshot,
  type LlmProviderId,
  type ModelDiscoveryResult,
  type ModelInfo,
  type RendererSettings,
  type SettingsPatch,
  type TestConnectionResult,
} from "@shared/types";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ICON_STROKE,
  RefreshCw,
  Trash2,
} from "./icons";
import { SecureKeyField } from "./SecureKeyField";
import { Combobox } from "./Combobox";
import {
  Button,
  Card,
  Dialog,
  FOCUS_RING,
  FieldMessage,
  Input,
  Notice,
  Select,
  StatusIndicator,
  type StatusTone,
} from "./ui";

type AiSubTab = "setup" | "diagnostics";
type WindowSize = 10 | 50 | 100;

interface Props {
  settings: RendererSettings;
  onSettingsUpdated: (next: RendererSettings) => void;
  savePatch: (
    patch: SettingsPatch,
    opts?: { toast?: string; dedupeKey?: string; tone?: "success" | "info" },
  ) => Promise<boolean>;
}

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "Not available";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function formatShortTime(ts: number | null | undefined): string {
  if (!ts) return "Never";
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function providerConfigState(
  provider: LlmProviderId,
  settings: RendererSettings,
  testingProviders: Partial<Record<LlmProviderId, boolean>>,
  diagnostics: DiagnosticsSnapshot | null,
): {
  state: "not-configured" | "configured" | "testing" | "connected" | "failed";
  label: string;
  tone: StatusTone;
  pulse?: boolean;
} {
  if (testingProviders[provider]) {
    return { state: "testing", label: "Testing…", tone: "accent", pulse: true };
  }
  const health = diagnostics?.health[provider];
  const configured = isLlmProviderConfigured(provider, {
    endpoints: settings.endpoints,
    apiKeyStatus: settings.apiKeyStatus,
  });
  if (!configured) {
    return { state: "not-configured", label: "Not configured", tone: "neutral" };
  }
  const status = health?.status ?? "not-tested";
  switch (status) {
    case "connected":
      return { state: "connected", label: "Connected", tone: "success" };
    case "auth-failed":
      return { state: "failed", label: "Auth failed", tone: "error" };
    case "inference-failed":
      return { state: "failed", label: "Inference failed", tone: "error" };
    case "unavailable":
      return { state: "failed", label: "Unavailable", tone: "warning" };
    default:
      return { state: "configured", label: "Configured", tone: "accent" };
  }
}

function formatDiscoverySummary(health?: {
  lastModelDiscoveryStatus?: string;
  lastModelDiscoveryLive?: boolean | null;
  discoveredModelCount?: number | null;
}): string {
  const count = health?.discoveredModelCount;
  if (count === null || count === undefined) return "Not fetched";
  if (health?.lastModelDiscoveryStatus === "error") return `Discovery failed (${count} fallback)`;
  if (health?.lastModelDiscoveryStatus === "live" || health?.lastModelDiscoveryLive === true) {
    return `Live API (${count})`;
  }
  return `Curated fallback (${count})`;
}

function formatErrorCategoryLabel(cat: string | null | undefined): string {
  switch (cat) {
    case "auth":
      return "Authentication";
    case "rate-limit":
      return "Rate limit";
    case "context-length":
      return "Context limit";
    case "output-limit":
      return "Output limit";
    case "network":
      return "Network";
    case "timeout":
      return "Timeout";
    case "invalid-model":
      return "Invalid model";
    case "server":
      return "Provider outage";
    case "empty":
      return "Empty response";
    case "missing-config":
      return "Missing config";
    case "cancelled":
      return "Cancelled";
    case "unknown":
      return "Error";
    default:
      return "None";
  }
}

export function AiProvidersPanel({
  settings,
  onSettingsUpdated,
  savePatch,
}: Props): JSX.Element {
  const answering = useStore((s) => s.answering);

  const [tab, setTab] = useState<AiSubTab>("setup");
  const [selectedProvider, setSelectedProvider] = useState<LlmProviderId>(settings.llm.provider);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot | null>(null);

  // Per-provider setup / model state
  const [modelDraft, setModelDraft] = useState<string>(
    getProviderSelectedModel(settings.llm, settings.llm.provider),
  );
  const [modelError, setModelError] = useState<string | null>(null);
  const [ollamaUrlError, setOllamaUrlError] = useState<string | null>(null);
  const [customUrlError, setCustomUrlError] = useState<string | null>(null);
  const [nvidiaUrlError, setNvidiaUrlError] = useState<string | null>(null);
  const [discoveryByProvider, setDiscoveryByProvider] = useState<
    Partial<Record<LlmProviderId, ModelDiscoveryResult>>
  >({});
  const [loadingModelsFor, setLoadingModelsFor] = useState<LlmProviderId | null>(null);
  const [testingProviders, setTestingProviders] = useState<Partial<Record<LlmProviderId, boolean>>>({});
  const [testResults, setTestResults] = useState<Partial<Record<LlmProviderId, TestConnectionResult>>>({});
  const testSeqRef = useRef<Partial<Record<LlmProviderId, number>>>({});

  // Diagnostics & benchmark state
  const [windowSize, setWindowSize] = useState<WindowSize>(10);
  const [filterProvider, setFilterProvider] = useState<LlmProviderId | "all">("all");
  const [benchmarkProviders, setBenchmarkProviders] = useState<LlmProviderId[]>(() => {
    const bothSpeed = (["groq", "fireworks"] as LlmProviderId[]).filter((p) =>
      isLlmProviderConfigured(p, { endpoints: settings.endpoints, apiKeyStatus: settings.apiKeyStatus }),
    );
    if (bothSpeed.length >= 2) return bothSpeed;
    const configured = LLM_PROVIDER_ORDER.filter((p) =>
      isLlmProviderConfigured(p, { endpoints: settings.endpoints, apiKeyStatus: settings.apiKeyStatus }),
    );
    return configured.length > 0 ? configured.slice(0, 2) : ["groq", "fireworks"];
  });
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);

  // Load diagnostics & subscribe to live updates (no polling)
  useEffect(() => {
    let active = true;
    window.keet.diagnostics
      ?.get()
      .then((snap) => {
        if (active) setDiagnostics(snap);
      })
      .catch(() => undefined);
    const off = window.keet.diagnostics?.onUpdated((snap) => {
      if (active) setDiagnostics(snap);
    });
    return () => {
      active = false;
      off?.();
    };
  }, []);

  // Sync draft model when inspected provider or saved settings change
  useEffect(() => {
    setModelDraft(getProviderSelectedModel(settings.llm, selectedProvider));
    setModelError(null);
    setOllamaUrlError(null);
    setCustomUrlError(null);
    setNvidiaUrlError(null);
  }, [selectedProvider, settings.llm]);

  const loadModels = async (provider: LlmProviderId, forceRefresh = false): Promise<void> => {
    const meta = PROVIDER_CATALOG[provider];
    if (!meta.supportsModelDiscovery) return;
    setLoadingModelsFor(provider);
    try {
      const res = await window.keet.llm.listModels(provider, forceRefresh);
      const superseded = Boolean(res.error && /superseded/i.test(res.error));
      if (!superseded) {
        setDiscoveryByProvider((prev) => ({ ...prev, [provider]: res }));
      }
      if (forceRefresh && !superseded) {
        if (res.error) {
          feedback.warning(`${meta.name} model refresh fell back to defaults.`, `models:${provider}`);
        } else {
          feedback.success(`${meta.name} models refreshed (${res.models.length})`, `models:${provider}`);
        }
      }
    } catch (err) {
      feedback.warning(
        sanitizeErrorText(err) || `Couldn't load models from ${meta.name}.`,
        `models:${provider}`,
      );
    } finally {
      setLoadingModelsFor((cur) => (cur === provider ? null : cur));
    }
  };

  // Fetch cached/live models when opening a discoverable configured provider
  const inspectedConfigured = isLlmProviderConfigured(selectedProvider, {
    endpoints: settings.endpoints,
    apiKeyStatus: settings.apiKeyStatus,
  });

  useEffect(() => {
    if (
      PROVIDER_CATALOG[selectedProvider].supportsModelDiscovery &&
      inspectedConfigured &&
      !discoveryByProvider[selectedProvider]
    ) {
      void loadModels(selectedProvider, false);
    }
  }, [selectedProvider, inspectedConfigured, discoveryByProvider]);

  const commitModelSelection = async (provider: LlmProviderId, rawModel: string): Promise<boolean> => {
    const trimmed = rawModel.trim();
    const err = validateModelId(trimmed, provider === "openai-compatible");
    setModelError(err);
    if (err) return false;

    const effective = trimmed || LLM_DEFAULT_MODELS[provider];
    const nextMap = { ...(settings.llm.providerModels ?? {}), [provider]: effective };
    const patch: SettingsPatch =
      settings.llm.provider === provider
        ? { llm: { provider, model: effective, providerModels: nextMap } }
        : { llm: { providerModels: nextMap } };

    return savePatch(patch, {
      toast: `Model updated: ${formatModelDisplayName(provider, effective)}`,
      dedupeKey: "settings:model",
      tone: "info",
    });
  };

  const handleTestConnection = async (provider: LlmProviderId): Promise<void> => {
    const model =
      provider === selectedProvider
        ? modelDraft.trim() || getProviderSelectedModel(settings.llm, provider)
        : getProviderSelectedModel(settings.llm, provider);

    const seq = (testSeqRef.current[provider] ?? 0) + 1;
    testSeqRef.current[provider] = seq;

    setTestingProviders((prev) => ({ ...prev, [provider]: true }));
    try {
      const res = await window.keet.llm.test(provider, model);
      if (testSeqRef.current[provider] !== seq) return;

      if (res.provider !== provider) {
        const returnedName = res.provider ? PROVIDER_CATALOG[res.provider]?.name ?? res.provider : "active provider";
        setTestResults((prev) => ({
          ...prev,
          [provider]: {
            ok: false,
            provider,
            model,
            outcome: "inference-failed",
            message: `Provider routing mismatch: requested ${PROVIDER_CATALOG[provider].name}, but the background Electron process tested ${returnedName}. Fully restart Eave so updated main/preload bundles load.`,
          },
        }));
        return;
      }

      setTestResults((prev) => ({ ...prev, [provider]: res }));
      if (res.ok) {
        feedback.resolveBannersByPrefix("ai:");
        feedback.success(`${PROVIDER_CATALOG[provider].name} reachable (${formatMs(res.latencyMs)})`, `test:${provider}`);
      }
      window.keet.diagnostics
        ?.get()
        .then((snap) => setDiagnostics(snap))
        .catch(() => undefined);
    } catch (err) {
      if (testSeqRef.current[provider] !== seq) return;
      setTestResults((prev) => ({
        ...prev,
        [provider]: {
          ok: false,
          provider,
          model,
          outcome: "inference-failed",
          message:
            sanitizeErrorText(err) ||
            `${PROVIDER_CATALOG[provider].name} connection test failed.`,
        },
      }));
    } finally {
      if (testSeqRef.current[provider] === seq) {
        setTestingProviders((prev) => ({ ...prev, [provider]: false }));
      }
    }
  };

  const handleActivateProvider = async (provider: LlmProviderId): Promise<void> => {
    const meta = PROVIDER_CATALOG[provider];
    if (provider === "ollama") {
      const oErr = validateEndpointUrl(settings.endpoints.ollamaBaseUrl, "Ollama base URL");
      setOllamaUrlError(oErr);
      if (oErr) {
        feedback.warning("Fix Ollama base URL before activating.", "settings:invalid");
        return;
      }
    }
    if (provider === "openai-compatible") {
      const cErr = validateEndpointUrl(settings.endpoints.openaiCompatibleBaseUrl, "Base URL");
      setCustomUrlError(cErr);
      if (cErr) {
        feedback.warning("Fix custom Base URL before activating.", "settings:invalid");
        return;
      }
    }
    if (provider === "nvidia") {
      const nUrl = (settings.endpoints.nvidiaBaseUrl || NVIDIA_NIM_DEFAULT_BASE_URL).trim();
      const nErr = validateEndpointUrl(nUrl, "NVIDIA NIM base URL");
      setNvidiaUrlError(nErr);
      if (nErr) {
        feedback.warning("Fix NVIDIA NIM base URL before activating.", "settings:invalid");
        return;
      }
    }
    const candidateModel = modelDraft.trim() || getProviderSelectedModel(settings.llm, provider);
    const mErr = validateModelId(candidateModel, provider === "openai-compatible");
    setModelError(mErr);
    if (mErr) {
      feedback.warning("Fix the highlighted model ID before activating.", "settings:invalid");
      return;
    }

    const nextMap = { ...(settings.llm.providerModels ?? {}), [provider]: candidateModel };
    await savePatch(
      { llm: { provider, model: candidateModel, providerModels: nextMap } },
      {
        toast: `Active provider set to ${meta.name}`,
        dedupeKey: "ai:activated",
        tone: "success",
      },
    );
  };

  const toggleBenchmarkProvider = (provider: LlmProviderId): void => {
    setBenchmarkProviders((prev) =>
      prev.includes(provider) ? prev.filter((p) => p !== provider) : [...prev, provider],
    );
  };

  const handleRunBenchmark = async (): Promise<void> => {
    if (benchmarkProviders.length === 0) return;
    setRunningBenchmark(true);
    setBenchmarkError(null);
    const models: Partial<Record<LlmProviderId, string>> = {};
    for (const p of benchmarkProviders) {
      models[p] = p === selectedProvider ? modelDraft.trim() || getProviderSelectedModel(settings.llm, p) : getProviderSelectedModel(settings.llm, p);
    }
    try {
      await window.keet.diagnostics.runBenchmark({ providers: benchmarkProviders, models });
      feedback.success("Provider comparison finished", "bench:done");
    } catch (err) {
      setBenchmarkError(sanitizeErrorText(err) || "Benchmark failed to run.");
    } finally {
      setRunningBenchmark(false);
    }
  };

  const activeMeta = PROVIDER_CATALOG[settings.llm.provider];
  const activeConfigState = providerConfigState(settings.llm.provider, settings, testingProviders, diagnostics);
  const activeInFlight =
    answering || (diagnostics?.activeRequests[settings.llm.provider] ?? 0) > 0;
  const activeConfigured = isLlmProviderConfigured(settings.llm.provider, {
    endpoints: settings.endpoints,
    apiKeyStatus: settings.apiKeyStatus,
  });

  const selectedMeta = PROVIDER_CATALOG[selectedProvider];
  const selectedHealth = diagnostics?.health[selectedProvider];
  const selectedConfigState = providerConfigState(selectedProvider, settings, testingProviders, diagnostics);
  const selectedDiscovery = discoveryByProvider[selectedProvider];
  const selectedTestResult = testResults[selectedProvider];

  const availableModels: ModelInfo[] =
    selectedDiscovery?.details && selectedDiscovery.details.length > 0
      ? selectedDiscovery.details
      : LLM_MODEL_SUGGESTIONS[selectedProvider].map(
          (id): ModelInfo => ({
            id,
            displayName: formatModelDisplayName(selectedProvider, id),
            supportsStreaming: true,
            contextWindow: null,
          }),
        );

  const selectedModelDetail = availableModels.find((m) => m.id === modelDraft) ?? null;

  // Derived summaries (O(100), clean without effects)
  const requestHistory = diagnostics?.recentRequests ?? [];
  const filteredHistory =
    filterProvider === "all"
      ? requestHistory.slice(0, windowSize)
      : requestHistory.filter((r) => r.provider === filterProvider).slice(0, windowSize);
  const summary = summarizeRequestWindow(requestHistory, filterProvider, windowSize);
  const latestBenchmark: BenchmarkRunRecord | null = diagnostics?.benchmarks[0] ?? null;
  const previousBenchmarks = diagnostics?.benchmarks.slice(1) ?? [];

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-title2 font-semibold tracking-[-0.02em] text-ink-primary">
            AI providers &amp; diagnostics
          </h1>
          <p className="mt-1 font-body-strong leading-relaxed text-ink-secondary">
            Configure cloud or local AI models, verify authentication separately from speed, and
            compare real latency from your network.
          </p>
        </div>

        {/* Sub-navigation tabs */}
        <div
          role="tablist"
          aria-label="AI provider views"
          className="inline-flex rounded-lg border border-line-subtle bg-bg-subtle p-1"
        >
          <button
            role="tab"
            type="button"
            aria-selected={tab === "setup"}
            onClick={() => setTab("setup")}
            className={`rounded-lg px-3 py-1.5 font-caption1 font-medium transition-colors ${FOCUS_RING} ${
              tab === "setup"
                ? "bg-bg-elevated text-ink-primary shadow-sm"
                : "text-ink-muted hover:text-ink-primary"
            }`}
          >
            Providers &amp; setup
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === "diagnostics"}
            onClick={() => setTab("diagnostics")}
            className={`rounded-lg px-3 py-1.5 font-caption1 font-medium transition-colors ${FOCUS_RING} ${
              tab === "diagnostics"
                ? "bg-bg-elevated text-ink-primary shadow-sm"
                : "text-ink-muted hover:text-ink-primary"
            }`}
          >
            Diagnostics &amp; benchmarks
          </button>
        </div>
      </header>

      {/* Active provider status bar */}
      <Card variant="surface" className="px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-body-strong font-medium text-ink-primary">
              <span>{activeMeta.name}</span>
              <span className="text-ink-muted">·</span>
              <span className="truncate font-mono font-body text-ink-secondary">
                {formatModelDisplayName(settings.llm.provider, settings.llm.model)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeInFlight && (
              <StatusIndicator tone="accent" pulse label="Request running" />
            )}
            <StatusIndicator
              tone={activeConfigured ? "neutral" : "warning"}
              label={activeConfigured ? "Configured" : "Key / URL missing"}
            />
            <StatusIndicator
              tone={activeConfigState.tone}
              pulse={activeConfigState.pulse}
              label={activeConfigState.label}
            />
          </div>
        </div>
      </Card>

      {tab === "setup" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[210px_minmax(0,1fr)]">
          {/* Left selector list: inspect & configure any provider without switching active */}
          <div className="space-y-1" role="listbox" aria-label="Select AI provider to configure">
            {LLM_PROVIDER_ORDER.map((id) => {
              const meta = PROVIDER_CATALOG[id];
              const active = settings.llm.provider === id;
              const selected = selectedProvider === id;
              const configState = providerConfigState(id, settings, testingProviders, diagnostics);

              return (
                <button
                  key={id}
                  role="option"
                  aria-selected={selected}
                  type="button"
                  onClick={() => setSelectedProvider(id)}
                  className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors ${FOCUS_RING} ${
                    selected
                      ? "border-accent-border bg-accent-tint text-ink-primary"
                      : "border-line-subtle bg-bg-surface text-ink-secondary hover:border-line hover:text-ink-primary"
                  }`}
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      configState.state === "testing"
                        ? "bg-accent animate-pulse"
                        : configState.state === "connected"
                          ? "bg-state-success"
                          : configState.state === "failed"
                            ? "bg-state-error"
                            : configState.state === "configured"
                              ? "bg-accent"
                              : "bg-line-strong"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate font-body font-medium">
                    {meta.shortName}
                  </span>
                  {active && (
                    <span className="rounded bg-bg-elevated px-1.5 py-0.5 font-caption2 font-medium text-accent-text">
                      Active
                    </span>
                  )}
                  {configState.state === "configured" && !active && (
                    <span className="rounded bg-bg-elevated px-1.5 py-0.5 font-caption2 font-medium text-ink-muted">
                      Ready
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right provider detail & configuration card */}
          <Card variant="borderless" className="space-y-4 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line-subtle pb-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-title4 font-semibold text-ink-primary">{selectedMeta.name}</h2>
                  {settings.llm.provider === selectedProvider && (
                    <span className="font-caption2 font-medium text-accent-text">Active provider</span>
                  )}
                </div>
                <p className="mt-1 font-caption1 leading-relaxed text-ink-secondary">
                  {selectedMeta.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedMeta.websiteUrl && (
                  <button
                    type="button"
                    onClick={() => window.keet.app.openExternal(selectedMeta.websiteUrl!)}
                    className={`inline-flex items-center gap-1 rounded-md border border-line-subtle bg-bg-subtle px-2 py-1 font-caption2 text-ink-secondary hover:border-line hover:text-ink-primary ${FOCUS_RING}`}
                  >
                    <span>Website</span>
                    <ExternalLink size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  </button>
                )}
                {selectedMeta.apiKeyUrl && selectedMeta.apiKeyUrlLabel && (
                  <button
                    type="button"
                    onClick={() => window.keet.app.openExternal(selectedMeta.apiKeyUrl!)}
                    className={`inline-flex items-center gap-1 rounded-md border border-line-subtle bg-bg-subtle px-2 py-1 font-caption2 font-medium text-accent-text hover:border-accent-border ${FOCUS_RING}`}
                  >
                    <span>{selectedMeta.apiKeyUrlLabel}</span>
                    <ExternalLink size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* Verified capabilities (honest — never invented) */}
            <div className="flex flex-wrap items-center gap-2 font-caption2">
              <span className="rounded-md border border-line-subtle bg-bg-subtle px-2 py-0.5 text-ink-secondary">
                Streaming: {selectedMeta.supportsStreaming ? "Supported" : "Not available"}
              </span>
              <span className="rounded-md border border-line-subtle bg-bg-subtle px-2 py-0.5 text-ink-secondary">
                Model list:{" "}
                {selectedMeta.supportsModelDiscovery ? "Live API discovery" : "Manual / curated"}
              </span>
              <span className="rounded-md border border-line-subtle bg-bg-subtle px-2 py-0.5 text-ink-secondary">
                Token usage:{" "}
                {selectedMeta.supportsStreamUsage === true
                  ? "Reported by stream"
                  : "Not available / endpoint-dependent"}
              </span>
            </div>

            {/* Credentials section */}
            {selectedMeta.apiKeyProvider && (
              <div className="space-y-2">
                <SecureKeyField
                  provider={selectedMeta.apiKeyProvider}
                  label={selectedMeta.name}
                  description={
                    selectedMeta.requiresApiKey
                      ? `Stored in main process only. Paste key from ${selectedMeta.apiKeyUrlLabel ?? selectedMeta.name}.`
                      : "Optional bearer key if your custom endpoint requires authentication."
                  }
                  keyUrl={selectedMeta.apiKeyUrl}
                  keyUrlLabel={selectedMeta.apiKeyUrlLabel}
                  status={settings.apiKeyStatus[selectedMeta.apiKeyProvider]}
                  keyStorageEncrypted={settings.keyStorageEncrypted}
                  onSaved={(next) => {
                    onSettingsUpdated(next);
                    setTestResults((prev) => {
                      const copy = { ...prev };
                      delete copy[selectedProvider];
                      return copy;
                    });
                    setDiscoveryByProvider((prev) => {
                      const copy = { ...prev };
                      delete copy[selectedProvider];
                      return copy;
                    });
                    if (
                      selectedMeta.supportsModelDiscovery &&
                      isLlmProviderConfigured(selectedProvider, {
                        endpoints: next.endpoints,
                        apiKeyStatus: next.apiKeyStatus,
                      })
                    ) {
                      void loadModels(selectedProvider, true);
                    }
                  }}
                />
                {settings.keyStorageEncrypted === false && (
                  <Notice
                    tone="warning"
                    compact
                    title="OS keychain encryption unavailable"
                    message="Your session has no active OS keyring, so saved API keys fall back to plain text in Eave's local settings file."
                  />
                )}
              </div>
            )}

            {selectedProvider === "nvidia" && (
              <div className="space-y-3">
                <Notice
                  tone="info"
                  compact
                  message="Free NVIDIA Build endpoints are subject to provider-defined availability and rate limits. Eave never switches you automatically to another paid provider."
                />
                <div className="space-y-1.5">
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Input
                        label="API base URL"
                        value={settings.endpoints.nvidiaBaseUrl ?? NVIDIA_NIM_DEFAULT_BASE_URL}
                        error={Boolean(nvidiaUrlError)}
                        placeholder={NVIDIA_NIM_DEFAULT_BASE_URL}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNvidiaUrlError(
                            val.trim()
                              ? validateEndpointUrl(val, "NVIDIA NIM base URL")
                              : null,
                          );
                          onSettingsUpdated({
                            ...settings,
                            endpoints: { ...settings.endpoints, nvidiaBaseUrl: val },
                          });
                        }}
                        onBlur={(e) => {
                          const trimmed = e.target.value.trim();
                          const nextUrl = trimmed || NVIDIA_NIM_DEFAULT_BASE_URL;
                          const err = validateEndpointUrl(nextUrl, "NVIDIA NIM base URL");
                          setNvidiaUrlError(err);
                          if (!err) {
                            setTestResults((prev) => {
                              const copy = { ...prev };
                              delete copy.nvidia;
                              return copy;
                            });
                            setDiscoveryByProvider((prev) => {
                              const copy = { ...prev };
                              delete copy.nvidia;
                              return copy;
                            });
                            void savePatch({ endpoints: { nvidiaBaseUrl: nextUrl } });
                          }
                        }}
                      />
                    </div>
                    {(settings.endpoints.nvidiaBaseUrl ?? NVIDIA_NIM_DEFAULT_BASE_URL).trim() !==
                      NVIDIA_NIM_DEFAULT_BASE_URL && (
                      <Button
                        variant="ghost"
                        size="md"
                        onClick={() => {
                          setNvidiaUrlError(null);
                          setTestResults((prev) => {
                            const copy = { ...prev };
                            delete copy.nvidia;
                            return copy;
                          });
                          setDiscoveryByProvider((prev) => {
                            const copy = { ...prev };
                            delete copy.nvidia;
                            return copy;
                          });
                          void savePatch({ endpoints: { nvidiaBaseUrl: NVIDIA_NIM_DEFAULT_BASE_URL } });
                        }}
                      >
                        Reset default
                      </Button>
                    )}
                  </div>
                  <FieldMessage tone="error" message={nvidiaUrlError} />
                </div>
              </div>
            )}

            {/* Endpoints for Ollama / OpenAI-compatible */}
            {selectedProvider === "ollama" && (
              <Input
                label="Ollama base URL"
                value={settings.endpoints.ollamaBaseUrl}
                error={Boolean(ollamaUrlError)}
                placeholder="http://localhost:11434"
                onChange={(e) => {
                  const val = e.target.value;
                  setOllamaUrlError(validateEndpointUrl(val, "Ollama base URL"));
                  onSettingsUpdated({
                    ...settings,
                    endpoints: { ...settings.endpoints, ollamaBaseUrl: val },
                  });
                }}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  const err = validateEndpointUrl(val, "Ollama base URL");
                  setOllamaUrlError(err);
                  if (!err) void savePatch({ endpoints: { ollamaBaseUrl: val } });
                }}
              >
                <FieldMessage tone="error" message={ollamaUrlError} />
              </Input>
            )}

            {selectedProvider === "openai-compatible" && (
              <Input
                label="Base URL"
                value={settings.endpoints.openaiCompatibleBaseUrl}
                error={Boolean(customUrlError)}
                placeholder="https://openrouter.ai/api/v1"
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomUrlError(validateEndpointUrl(val, "Base URL"));
                  onSettingsUpdated({
                    ...settings,
                    endpoints: { ...settings.endpoints, openaiCompatibleBaseUrl: val },
                  });
                }}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  const err = validateEndpointUrl(val, "Base URL");
                  setCustomUrlError(err);
                  if (!err) void savePatch({ endpoints: { openaiCompatibleBaseUrl: val } });
                }}
              >
                <FieldMessage tone="error" message={customUrlError} />
              </Input>
            )}

            {/* Model selection */}
            <div className="space-y-2.5 border-t border-line-subtle pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-body font-medium text-ink-primary">Model selection</span>
                {selectedMeta.supportsModelDiscovery && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={loadingModelsFor === selectedProvider}
                    disabled={!inspectedConfigured}
                    onClick={() => void loadModels(selectedProvider, true)}
                  >
                    <RefreshCw size={12} strokeWidth={ICON_STROKE} />
                    <span>Refresh models</span>
                  </Button>
                )}
              </div>

              {availableModels.length > 0 && (
                <Combobox
                  ariaLabel={`${selectedMeta.name} model`}
                  value={modelDraft}
                  onChange={(nextId) => {
                    setModelDraft(nextId);
                    void commitModelSelection(selectedProvider, nextId);
                  }}
                  options={availableModels.map((m) => {
                    const caps: string[] = [];
                    if (m.contextWindow) caps.push(`${Math.round(m.contextWindow / 1000)}k context`);
                    if (m.supportsReasoning === true) caps.push("Reasoning");
                    if (m.supportsTools === true) caps.push("Tools");
                    if (m.supportsStructuredOutput === true) caps.push("JSON");
                    if (m.supportsVision === true) caps.push("Vision");
                    return {
                      value: m.id,
                      label: m.displayName,
                      description: caps.length > 0 ? caps.join(" · ") : undefined,
                      disabled: false,
                    };
                  })}
                  allowCustom={true}
                  placeholder="Select or type model identifier…"
                  loading={loadingModelsFor === selectedProvider}
                  disabled={!inspectedConfigured}
                />
              )}

              <div>
                <Input
                  label="Exact model identifier (manual override)"
                  value={modelDraft}
                  error={Boolean(modelError)}
                  placeholder={
                    selectedMeta.defaultModel || "Enter model identifier…"
                  }
                  onChange={(e) => {
                    setModelDraft(e.target.value);
                    if (modelError) {
                      setModelError(
                        validateModelId(
                          e.target.value,
                          selectedProvider === "openai-compatible",
                        ),
                      );
                    }
                  }}
                  onBlur={() => {
                    if (modelDraft.trim() !== getProviderSelectedModel(settings.llm, selectedProvider)) {
                      void commitModelSelection(selectedProvider, modelDraft);
                    }
                  }}
                >
                  <FieldMessage tone="error" message={modelError} />
                </Input>
                <div className="flex gap-2 mt-1.5">
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={() => void commitModelSelection(selectedProvider, modelDraft)}
                  >
                    Save model
                  </Button>
                </div>

                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-caption2 text-ink-muted">
                  <span>
                    Exact ID: <code className="text-ink-secondary">{modelDraft || "Not set"}</code>
                  </span>
                  <span>
                    Context window:{" "}
                    {selectedModelDetail?.contextWindow
                      ? `${selectedModelDetail.contextWindow.toLocaleString()} tokens`
                      : "Not available"}
                  </span>
                  {selectedModelDetail &&
                    (selectedModelDetail.supportsReasoning === true ||
                      selectedModelDetail.supportsTools === true ||
                      selectedModelDetail.supportsStructuredOutput === true ||
                      selectedModelDetail.supportsVision === true) && (
                      <span>
                        Capabilities:{" "}
                        {[
                          selectedModelDetail.supportsReasoning ? "Reasoning" : null,
                          selectedModelDetail.supportsTools ? "Tools" : null,
                          selectedModelDetail.supportsStructuredOutput ? "Structured output" : null,
                          selectedModelDetail.supportsVision ? "Vision" : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    )}
                  {selectedDiscovery && (
                    <span>
                      Source: {selectedDiscovery.live ? "Live API list" : "Curated fallback"}
                      {selectedDiscovery.cached ? " (cached)" : ""}
                    </span>
                  )}
                </div>
                {selectedDiscovery?.error && (
                  <p className="mt-1 font-caption2 text-state-warning">{selectedDiscovery.error}</p>
                )}
              </div>
            </div>

            {/* Provider health & action footer */}
            <div className="space-y-2.5 border-t border-line-subtle pt-3">
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-caption1 font-medium text-ink-primary">
                    Provider health (reachability &amp; auth only)
                  </span>
                  <StatusIndicator
                    tone={selectedConfigState.tone}
                    pulse={selectedConfigState.pulse}
                    label={selectedConfigState.label}
                  />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-caption2 text-ink-secondary sm:grid-cols-3">
                  <div>
                    <span className="text-ink-muted">Tested model:</span>{" "}
                    <span className="font-mono font-caption2">
                      {selectedHealth?.testedModelId
                        ? formatModelDisplayName(selectedProvider, selectedHealth.testedModelId)
                        : "Not tested"}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted">Last OK:</span>{" "}
                    {formatShortTime(selectedHealth?.lastSuccessAt)}
                  </div>
                  <div>
                    <span className="text-ink-muted">Last test:</span>{" "}
                    {formatShortTime(selectedHealth?.lastTestedAt)}
                  </div>
                  <div>
                    <span className="text-ink-muted">Last check:</span>{" "}
                    {formatMs(selectedHealth?.lastLatencyMs)}
                  </div>
                  <div>
                    <span className="text-ink-muted">Last error:</span>{" "}
                    {formatErrorCategoryLabel(selectedHealth?.lastErrorCategory)}
                  </div>
                  <div>
                    <span className="text-ink-muted">Models:</span>{" "}
                    {formatDiscoverySummary(selectedHealth)}
                  </div>
                </div>
                <p className="mt-1.5 font-caption2 text-ink-muted">
                  A passing connection test verifies credentials right now; it does not guarantee
                  speed or availability under load.
                </p>
              </div>

              {selectedTestResult && (
                <Notice
                  tone={selectedTestResult.ok ? "success" : "error"}
                  compact
                  message={`${selectedTestResult.message}${
                    selectedTestResult.latencyMs ? ` (${formatMs(selectedTestResult.latencyMs)})` : ""
                  }`}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="md"
                  loading={Boolean(testingProviders[selectedProvider])}
                  onClick={() => void handleTestConnection(selectedProvider)}
                >
                  Test connection
                </Button>

                <Button
                  variant={settings.llm.provider === selectedProvider ? "secondary" : "primary"}
                  size="md"
                  disabled={settings.llm.provider === selectedProvider}
                  onClick={() => void handleActivateProvider(selectedProvider)}
                >
                  {settings.llm.provider === selectedProvider
                    ? "Currently active provider"
                    : `Use ${selectedMeta.shortName} as active provider`}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {tab === "diagnostics" && (
        <div className="space-y-5">
          {/* A. Provider Health Matrix */}
          <Card variant="surface" className="p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-body-strong font-semibold text-ink-primary">
                  A. Provider health
                </h2>
                <p className="font-caption2 text-ink-muted">
                  Authentication &amp; reachability status — kept separate from generation speed.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-caption1">
                <caption className="sr-only">Provider health matrix showing configuration status, connection health, and model discovery information for each AI provider</caption>
                <thead>
                  <tr className="border-b border-line-subtle font-caption2 text-ink-muted">
                    <th scope="col" className="py-1.5 pr-3 font-medium">Provider</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">Configured</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">Health status</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">Last success</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">Error category</th>
                    <th scope="col" className="py-1.5 font-medium">Model list</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {LLM_PROVIDER_ORDER.map((id) => {
                    const meta = PROVIDER_CATALOG[id];
                    const h = diagnostics?.health[id];
                    const cfg = isLlmProviderConfigured(id, {
                      endpoints: settings.endpoints,
                      apiKeyStatus: settings.apiKeyStatus,
                    });
                    const configState = providerConfigState(id, settings, testingProviders, diagnostics);
                    return (
                      <tr key={id}>
                        <td className="py-2 pr-3 font-medium text-ink-primary">
                          {meta.shortName}
                          {settings.llm.provider === id && (
                            <span className="ml-1.5 font-caption2 text-accent-text">(Active)</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-ink-secondary">{cfg ? "Yes" : "No"}</td>
                        <td className="py-2 pr-3">
                          <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                configState.tone === "success"
                                  ? "bg-state-success"
                                  : configState.tone === "warning"
                                  ? "bg-state-warning"
                                  : configState.tone === "error"
                                  ? "bg-state-error"
                                  : configState.tone === "accent"
                                  ? "bg-accent"
                                  : "bg-ink-muted"
                              } ${configState.pulse ? "animate-pulse-soft" : ""}`}
                              aria-hidden="true"
                            />
                            {configState.label}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-ink-secondary">
                          {formatShortTime(h?.lastSuccessAt)}
                        </td>
                        <td className="py-2 pr-3 text-ink-secondary">
                          {formatErrorCategoryLabel(h?.lastErrorCategory)}
                        </td>
                        <td className="py-2 text-ink-secondary">
                          {formatDiscoverySummary(h)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* B. Real Request Performance */}
          <Card variant="borderless" className="space-y-3.5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-body-strong font-semibold text-ink-primary">
                  B. Request performance
                </h2>
                <p className="font-caption2 text-ink-muted">
                  Measured from real Eave dispatches — stores timestamps &amp; counts only (never prompts or answers).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  label="Filter by provider"
                  value={filterProvider}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setFilterProvider(e.target.value as LlmProviderId | "all")}
                  options={[
                    ["all", "All providers"],
                    ...LLM_PROVIDER_ORDER.map((id) => [id, PROVIDER_CATALOG[id].shortName] as [string, string]),
                  ]}
                />

                <div className="inline-flex rounded-lg border border-line-subtle bg-bg-subtle p-0.5" role="group" aria-label="Request window size">
                  {([10, 50, 100] as WindowSize[]).map((w) => (
                    <Button
                      key={w}
                      type="button"
                      variant={windowSize === w ? "secondary" : "ghost"}
                      size="sm"
                      onClick={() => setWindowSize(w)}
                    >
                      Last {w}
                    </Button>
                  ))}
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  disabled={requestHistory.length === 0 && (diagnostics?.benchmarks.length ?? 0) === 0}
                  onClick={() => setClearDialogOpen(true)}
                >
                  <Trash2 size={12} strokeWidth={ICON_STROKE} />
                  <span>Clear</span>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3">
                <div className="font-caption2 text-ink-muted">Avg time to first token</div>
                <div className="mt-1 font-mono font-title4 font-semibold text-ink-primary">
                  {formatMs(summary.avgTimeToFirstTokenMs)}
                </div>
              </div>
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3">
                <div className="font-caption2 text-ink-muted">Avg total response</div>
                <div className="mt-1 font-mono font-title4 font-semibold text-ink-primary">
                  {formatMs(summary.avgTotalDurationMs)}
                </div>
              </div>
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3">
                <div className="font-caption2 text-ink-muted">Avg generation speed</div>
                <div className="mt-1 font-mono font-title4 font-semibold text-ink-primary">
                  {summary.avgTokensPerSecond !== null
                    ? `${summary.avgTokensPerSecond} tok/s`
                    : "Not available"}
                </div>
              </div>
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3">
                <div className="font-caption2 text-ink-muted">Success rate / failures</div>
                <div className="mt-1 font-mono font-title4 font-semibold text-ink-primary">
                  {summary.successRatePct !== null ? `${summary.successRatePct}%` : "—"}{" "}
                  <span className="font-caption2 font-normal text-ink-muted">
                    ({summary.failureCount} fail)
                  </span>
                </div>
              </div>
            </div>

            <p className="font-caption2 leading-relaxed text-ink-muted">
              DNS/TCP/TLS connection setup is marked <strong className="text-ink-secondary">Not available</strong>{" "}
              because Electron&apos;s Fetch transport does not expose separate socket handshake phases.
              TTFB (stream open), TTFT (first generated text), Generation (first text to end), and Total
              duration are tracked separately.
            </p>

            {filteredHistory.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line-subtle px-4 py-6 text-center font-caption1 text-ink-muted">
                No request telemetry recorded yet for this filter. Ask a live question or run a
                comparison benchmark below.
              </div>
            ) : (
              <div className="max-h-[260px] overflow-auto rounded-lg border border-line-subtle">
                <table className="w-full text-left font-caption2">
                  <caption className="sr-only">Request performance history showing timing metrics for recent AI requests filtered by provider and window size</caption>
                  <thead className="sticky top-0 bg-bg-elevated font-caption2 text-ink-muted">
                    <tr>
                      <th scope="col" className="px-2.5 py-2 font-medium">Time</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Provider / Model</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">DNS/TLS</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">TTFB</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">TTFT</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Gen</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Total</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Tokens</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Speed</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle font-mono">
                    {filteredHistory.map((r) => (
                      <tr key={r.id} className="hover:bg-bg-hover">
                        <td className="whitespace-nowrap px-2.5 py-1.5 font-sans text-ink-muted">
                          {formatShortTime(r.dispatchedAt)}
                        </td>
                        <td className="px-2.5 py-1.5 font-sans">
                          <div className="font-medium text-ink-primary">
                            {PROVIDER_CATALOG[r.provider]?.shortName ?? r.provider}
                            <span className="ml-1 font-caption2 uppercase text-ink-muted">
                              {r.kind}
                            </span>
                          </div>
                          <div className="max-w-[160px] truncate font-caption2 text-ink-muted">
                            {formatModelDisplayName(r.provider, r.model)}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-muted">
                          {r.connectionSetupMs !== null ? `${r.connectionSetupMs} ms` : "N/A"}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-secondary">
                          {r.timeToFirstByteMs !== null ? `${r.timeToFirstByteMs} ms` : "—"}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-primary">
                          {r.timeToFirstTokenMs !== null ? `${r.timeToFirstTokenMs} ms` : "—"}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-secondary">
                          {r.generationDurationMs !== null ? `${r.generationDurationMs} ms` : "—"}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-primary">
                          {r.totalDurationMs} ms
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-secondary">
                          <div>
                            {r.outputTokens !== null ? r.outputTokens : "N/A"}
                            {r.inputTokens !== null ? ` (${r.inputTokens} in)` : ""}
                          </div>
                          {r.estimatedInputTokens !== null && r.estimatedInputTokens !== undefined && (
                            <div
                              className="font-caption2 text-ink-muted"
                              title={
                                r.contextWindowTokens
                                  ? `Context cap ${r.contextWindowTokens.toLocaleString()} (${r.contextWindowSource === "verified" ? "verified" : "fallback est."}), output limit ${r.requestedOutputTokens ?? "—"}`
                                  : undefined
                              }
                            >
                              ~{r.estimatedInputTokens} est
                              {r.historyReduced ? " · reduced" : ""}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-ink-secondary">
                          {r.tokensPerSecond !== null ? `${r.tokensPerSecond}/s` : "N/A"}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 font-sans">
                          <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                r.status === "success"
                                  ? "bg-state-success"
                                  : r.status === "cancelled"
                                  ? "bg-ink-muted"
                                  : r.status === "timeout"
                                  ? "bg-state-warning"
                                  : "bg-state-error"
                              }`}
                              aria-hidden="true"
                            />
                            {r.status === "success"
                              ? "OK"
                              : formatErrorCategoryLabel(r.errorCategory)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* C. Model Performance & On-Demand Benchmark Comparison */}
          <Card variant="borderless" className="space-y-3.5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-body-strong font-semibold text-ink-primary">
                  C. Model performance &amp; controlled benchmark
                </h2>
                <p className="mt-0.5 font-caption2 leading-relaxed text-ink-secondary">
                  Runs sequentially on demand with one fixed prompt ({BENCHMARK_CONTROLLED_PROMPT.length}{" "}
                  chars, max {BENCHMARK_MAX_OUTPUT_TOKENS} output tokens). Never runs automatically.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {runningBenchmark && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => window.keet.diagnostics.cancelBenchmark()}
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  loading={runningBenchmark}
                  disabled={benchmarkProviders.length === 0}
                  onClick={() => void handleRunBenchmark()}
                >
                  Run benchmark
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {LLM_PROVIDER_ORDER.map((id) => {
                const checked = benchmarkProviders.includes(id);
                const configured = isLlmProviderConfigured(id, {
                  endpoints: settings.endpoints,
                  apiKeyStatus: settings.apiKeyStatus,
                });
                const model =
                  id === selectedProvider
                    ? modelDraft.trim() || getProviderSelectedModel(settings.llm, id)
                    : getProviderSelectedModel(settings.llm, id);

                return (
                  <label
                    key={id}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 font-caption1 transition-colors ${
                      checked
                        ? "border-accent-border bg-accent-tint"
                        : "border-line-subtle bg-bg-subtle"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleBenchmarkProvider(id)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1 font-medium text-ink-primary">
                        <span>{PROVIDER_CATALOG[id].shortName}</span>
                        {!configured && (
                          <span className="font-caption2 text-state-warning">Not configured</span>
                        )}
                      </div>
                      <div className="truncate font-mono font-caption2 text-ink-muted">
                        {formatModelDisplayName(id, model)}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <p className="font-caption2 leading-relaxed text-ink-muted">
              Results depend on your real-world network routing (for example from Nairobi),
              selected model size/architecture, prompt length, and current provider load rather than
              advertised synthetic throughput.
            </p>

            {benchmarkError && <Notice tone="error" compact message={benchmarkError} />}

            {latestBenchmark && (
              <div className="space-y-2.5 border-t border-line-subtle pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 font-caption2 text-ink-muted">
                  <span>Latest benchmark ({formatShortTime(latestBenchmark.ranAt)})</span>
                  <span>
                    Prompt {latestBenchmark.promptChars} chars · Limit {latestBenchmark.maxOutputTokens}{" "}
                    tokens
                  </span>
                </div>

                <div className="overflow-x-auto rounded-lg border border-line-subtle">
                  <table className="w-full text-left font-caption2">
                    <caption className="sr-only">Benchmark comparison results showing timing and performance metrics for each tested provider and model</caption>
                    <thead className="bg-bg-elevated font-caption2 text-ink-muted">
                      <tr>
                        <th scope="col" className="px-2.5 py-2 font-medium">Provider</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">Model</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">TTFB</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">TTFT</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">Total</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">Out tokens</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">Gen speed</th>
                        <th scope="col" className="px-2.5 py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle font-mono">
                      {latestBenchmark.results.map((r) => (
                        <tr key={`${latestBenchmark.id}-${r.provider}`}>
                          <td className="px-2.5 py-2 font-sans font-medium text-ink-primary">
                            {r.providerName}
                          </td>
                          <td className="max-w-[180px] truncate px-2.5 py-2 text-ink-secondary">
                            {formatModelDisplayName(r.provider, r.model)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-ink-secondary">
                            {r.timeToFirstByteMs !== null ? `${r.timeToFirstByteMs} ms` : "—"}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-ink-primary">
                            {r.timeToFirstTokenMs !== null ? `${r.timeToFirstTokenMs} ms` : "—"}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-ink-primary">
                            {r.totalDurationMs > 0 ? `${r.totalDurationMs} ms` : "—"}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-ink-secondary">
                            {r.outputTokens !== null ? r.outputTokens : "N/A"}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-ink-secondary">
                            {r.tokensPerSecond !== null ? `${r.tokensPerSecond} tok/s` : "N/A"}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 font-sans">
                            <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  r.status === "success"
                                    ? "bg-state-success"
                                    : r.status === "cancelled"
                                    ? "bg-ink-muted"
                                    : "bg-state-error"
                                }`}
                                aria-hidden="true"
                              />
                              {r.status === "success"
                                ? "Success"
                                : formatErrorCategoryLabel(r.errorCategory)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <Notice
                  tone={latestBenchmark.directlyComparable ? "info" : "warning"}
                  compact
                  title={
                    latestBenchmark.directlyComparable
                      ? "Directly comparable models"
                      : "Different models — compare cautiously"
                  }
                  message={latestBenchmark.comparabilityNote}
                />

                {latestBenchmark.recommendation && (
                  <Notice
                    tone="info"
                    compact
                    title="Benchmark takeaway (manual selection kept)"
                    message={latestBenchmark.recommendation}
                  />
                )}
              </div>
            )}

            {previousBenchmarks.length > 0 && (
              <div className="border-t border-line-subtle pt-2.5">
                <button
                  type="button"
                  onClick={() => setHistoryOpen((o) => !o)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 font-caption1 font-medium text-ink-secondary hover:text-ink-primary ${FOCUS_RING}`}
                >
                  {historyOpen ? (
                    <ChevronDown size={13} strokeWidth={ICON_STROKE} />
                  ) : (
                    <ChevronRight size={13} strokeWidth={ICON_STROKE} />
                  )}
                  <span>Previous benchmark runs ({previousBenchmarks.length})</span>
                </button>

                {historyOpen && (
                  <div className="mt-2 space-y-2">
                    {previousBenchmarks.map((run) => (
                      <div
                        key={run.id}
                        className="rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 font-caption2"
                      >
                        <div className="mb-1 flex items-center justify-between text-ink-muted">
                          <span>{formatShortTime(run.ranAt)}</span>
                          <span>
                            {run.directlyComparable ? "Comparable models" : "Mixed models"}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-3 text-ink-secondary">
                          {run.results.map((r) => (
                            <span key={`${run.id}-${r.provider}`}>
                              <strong className="font-medium text-ink-primary">
                                {PROVIDER_CATALOG[r.provider]?.shortName ?? r.provider}:
                              </strong>{" "}
                              {r.status === "success"
                                ? `${r.timeToFirstTokenMs ?? "—"} ms TTFT / ${r.totalDurationMs} ms`
                                : formatErrorCategoryLabel(r.errorCategory)}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      <Dialog
        open={clearDialogOpen}
        onClose={() => setClearDialogOpen(false)}
        title="Clear diagnostics history?"
        description="Removes stored request timing metrics and comparison benchmark history from disk. Your API keys and provider settings remain unchanged."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setClearDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={async () => {
                const snap = await window.keet.diagnostics.clear();
                setDiagnostics(snap);
                setClearDialogOpen(false);
                feedback.info("Diagnostics history cleared", "diagnostics:cleared");
              }}
            >
              Clear history
            </Button>
          </>
        }
      />
    </div>
  );
}