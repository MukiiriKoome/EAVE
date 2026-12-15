import { useEffect, useRef, useState } from "react";
import type { LocalWhisperStatus } from "@shared/whisperModels";
import { validateApiKey } from "@shared/feedback";
import { validateProviderBaseUrl } from "@shared/providers";
import {
  CLOUD_STT_PROVIDERS,
  getSttProviderLabel,
  isCloudSttProvider,
  LLM_DEFAULT_MODELS,
  STT_DEFAULT_MODELS,
  STT_PROVIDER_CATALOG,
  type CloudSttProviderId,
  type LlmProviderId,
  type SttProviderId,
  type TestConnectionResult,
} from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { isAiReady } from "../lib/readiness";
import { useStore } from "../store";
import { AudioCheck } from "./AudioCheck";
import { WhisperSetupCard } from "./WhisperSetupCard";
import { EaveMark } from "./EaveBrand";
import { Check, CheckCircle2, Cpu, Eye, EyeOff, ICON_STROKE, Mic, Zap } from "./icons";
import { AnswerMarkdown } from "./AnswerMarkdown";
import { Combobox } from "./Combobox";
import { Button, Dialog, FieldMessage, FOCUS_RING, Input, Notice, Select, Spinner } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Calm, 3-step onboarding modal guiding new users to their first useful answer:
 *   1. Choose & test an AI provider
 *   2. Check microphone & call audio
 *   3. Try Eave with a sample question
 */
export function OnboardingModal({ open, onClose }: Props): JSX.Element | null {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const micCheck = useStore((s) => s.micCheck);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [baseUrlError, setBaseUrlError] = useState<string | null>(null);
  const [savingEndpoint, setSavingEndpoint] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);

  const [samplePrompt, setSamplePrompt] = useState(
    "Give me a 2-sentence introduction for a senior product engineer interview.",
  );
  const [sampleAnswer, setSampleAnswer] = useState("");
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [whisperStatus, setWhisperStatus] = useState<LocalWhisperStatus | null>(null);
  const [sttMode, setSttMode] = useState<"online" | "local">("local");
  const [sttApiKey, setSttApiKey] = useState("");
  const [showSttKey, setShowSttKey] = useState(false);
  const [sttKeyError, setSttKeyError] = useState<string | null>(null);
  const [savingSttKey, setSavingSttKey] = useState(false);

  const wasOpenRef = useRef(false);

  // Skip already-completed Step 1 ONLY when the modal freshly opens (not mid-Step-1 after saving a key).
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened || !settings) return;
    setTestResult(null);
    setKeyError(null);
    setBaseUrlError(null);
    setSttApiKey("");
    setSttKeyError(null);
    const hasConfiguredOnlineStt =
      isCloudSttProvider(settings.stt.provider) ||
      CLOUD_STT_PROVIDERS.some((p) => {
        const keyP = STT_PROVIDER_CATALOG[p].apiKeyProvider;
        return Boolean(keyP && settings.apiKeyStatus[keyP]?.configured);
      });
    setSttMode(hasConfiguredOnlineStt ? "online" : "local");
    setStep(isAiReady(settings).ready ? 2 : 1);
  }, [open, settings]);

  useEffect(() => {
    if (!open || !settings) return;
    if (settings.llm.provider === "ollama") {
      setBaseUrl(settings.endpoints.ollamaBaseUrl || "");
    } else if (settings.llm.provider === "openai-compatible") {
      setBaseUrl(settings.endpoints.openaiCompatibleBaseUrl || "");
    } else {
      setBaseUrl("");
    }
    setBaseUrlError(null);
  }, [
    open,
    settings,
    settings?.llm.provider,
    settings?.endpoints.ollamaBaseUrl,
    settings?.endpoints.openaiCompatibleBaseUrl,
  ]);

  const stepPanelRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Focus management for step changes
  useEffect(() => {
    const panel = stepPanelRefs.current[step];
    if (panel) {
      const focusable = panel.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      focusable?.focus();
    }
  }, [step]);

  if (!open || !settings) return null;

  const aiReady = isAiReady(settings).ready;
  const provider = settings.llm.provider;
  const needsKey = provider !== "ollama";

  const handleProviderChange = async (next: LlmProviderId): Promise<void> => {
    setTestResult(null);
    setKeyError(null);
    try {
      const updated = await window.keet.settings.set({
        llm: { provider: next, model: LLM_DEFAULT_MODELS[next] },
      });
      setSettings(updated);
    } catch {
      feedback.toast("Could not switch provider", { tone: "error" });
    }
  };

  const handleSaveBaseUrl = async (): Promise<void> => {
    if (provider !== "ollama" && provider !== "openai-compatible") return;
    const check = validateProviderBaseUrl(baseUrl);
    if (!check.ok) {
      setBaseUrlError(check.error);
      return;
    }
    setSavingEndpoint(true);
    setBaseUrlError(null);
    try {
      const updated = await window.keet.settings.set({
        endpoints:
          provider === "ollama"
            ? { ollamaBaseUrl: check.normalized }
            : { openaiCompatibleBaseUrl: check.normalized },
      });
      setSettings(updated);
      setBaseUrl(check.normalized);
      feedback.toast("Server URL saved", { tone: "success", dedupeKey: "onboarding:endpoint" });
    } catch {
      setBaseUrlError("Could not save server URL. Check the address and try again.");
    } finally {
      setSavingEndpoint(false);
    }
  };

  const handleSaveKey = async (): Promise<void> => {
    if (provider === "ollama") return;
    const err = validateApiKey(provider, apiKey);
    if (err) {
      setKeyError(err);
      return;
    }
    setSavingKey(true);
    setKeyError(null);
    try {
      const updated = await window.keet.settings.setApiKey(provider, apiKey.trim());
      setSettings(updated);
      setApiKey("");
      feedback.toast("API key saved", { tone: "success", dedupeKey: "onboarding:key" });
    } catch {
      setKeyError("Could not save API key. Please try again.");
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestConnection = async (): Promise<void> => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.keet.llm.test(provider, settings.llm.model);
      if (res.provider !== provider) {
        setTestResult({
          ok: false,
          provider,
          message: `Provider routing mismatch: expected ${provider}, got ${res.provider ?? "legacy response"}. Restart Eave to reload main/preload handlers.`,
        });
        return;
      }
      setTestResult(res);
    } catch {
      setTestResult({ ok: false, provider, message: "Connection test failed." });
    } finally {
      setTesting(false);
    }
  };

  const handleTrySample = async (): Promise<void> => {
    if (!aiReady || !samplePrompt.trim()) return;
    setGenerating(true);
    setSampleAnswer("");
    setSampleError(null);

    const reqId = `onboarding-${Date.now()}`;
    const offDelta = window.keet.llm.onToken((t) => {
      if (t.requestId === reqId) setSampleAnswer((prev) => prev + t.delta);
    });
    const offEnd = window.keet.llm.onEnd((e) => {
      if (e.requestId !== reqId) return;
      offDelta();
      offEnd();
      setGenerating(false);
      if (e.error) setSampleError(e.error);
    });

    try {
      window.keet.llm.start({
        requestId: reqId,
        focus: samplePrompt.trim(),
        history: [],
      });
    } catch {
      offDelta();
      offEnd();
      setGenerating(false);
      setSampleError("Could not start sample request.");
    }
  };

  const handleSkip = async (): Promise<void> => {
    try {
      const updated = await window.keet.settings.set({
        onboarding: { completed: true, skipped: true },
      });
      setSettings(updated);
    } catch {
      /* ignore */
    }
    onClose();
  };

  const handleSelectSttProvider = async (next: SttProviderId): Promise<void> => {
    setSttKeyError(null);
    setSttApiKey("");
    try {
      const updated = await window.keet.settings.set({
        stt: { provider: next, model: STT_DEFAULT_MODELS[next] },
      });
      setSettings(updated);
    } catch {
      feedback.toast("Could not switch speech recognition provider", { tone: "error" });
    }
  };

  const handleSelectSttMode = async (mode: "online" | "local"): Promise<void> => {
    setSttMode(mode);
    setSttKeyError(null);
    if (mode === "local") {
      if (settings.stt.provider !== "local-whisper") {
        await handleSelectSttProvider("local-whisper");
      }
      return;
    }
    if (!isCloudSttProvider(settings.stt.provider)) {
      const configuredCloud =
        CLOUD_STT_PROVIDERS.find((p) => {
          const keyP = STT_PROVIDER_CATALOG[p].apiKeyProvider;
          return p === settings.llm.provider && Boolean(keyP && settings.apiKeyStatus[keyP]?.configured);
        }) ??
        CLOUD_STT_PROVIDERS.find((p) => {
          const keyP = STT_PROVIDER_CATALOG[p].apiKeyProvider;
          return Boolean(keyP && settings.apiKeyStatus[keyP]?.configured);
        }) ??
        "groq";
      await handleSelectSttProvider(configuredCloud);
    }
  };

  const handleSaveSttKey = async (cloudProvider: CloudSttProviderId): Promise<void> => {
    const apiKeyProvider = STT_PROVIDER_CATALOG[cloudProvider].apiKeyProvider;
    if (!apiKeyProvider) return;
    const err = validateApiKey(apiKeyProvider, sttApiKey);
    if (err) {
      setSttKeyError(err);
      return;
    }
    setSavingSttKey(true);
    setSttKeyError(null);
    try {
      const updated = await window.keet.settings.setApiKey(apiKeyProvider, sttApiKey.trim());
      setSettings(updated);
      setSttApiKey("");
      feedback.toast(`${getSttProviderLabel(cloudProvider)} key saved`, {
        tone: "success",
        dedupeKey: "onboarding:stt-key",
      });
    } catch {
      setSttKeyError("Could not save API key. Please try again.");
    } finally {
      setSavingSttKey(false);
    }
  };

  const handleFinish = async (): Promise<void> => {
    try {
      const updated = await window.keet.settings.set({
        onboarding: { completed: true, skipped: false },
      });
      setSettings(updated);
    } catch {
      /* ignore */
    }
    onClose();
  };

  const activeCloudSttKeyConfigured = (() => {
    if (!isCloudSttProvider(settings.stt.provider)) return false;
    const keyP = STT_PROVIDER_CATALOG[settings.stt.provider].apiKeyProvider;
    return !keyP || Boolean(settings.apiKeyStatus[keyP]?.configured);
  })();

  const stepsMeta = [
    { id: 1 as const, label: "AI provider", icon: Cpu, done: aiReady },
    {
      id: 2 as const,
      label: "Audio & Voice",
      icon: Mic,
      done:
        activeCloudSttKeyConfigured ||
        micCheck.status === "ready" ||
        whisperStatus?.state === "ready",
    },
    { id: 3 as const, label: "Try Eave", icon: Zap, done: Boolean(sampleAnswer) },
  ];

  return (
    <Dialog
      open={open}
      onClose={() => void handleSkip()}
      widthClass="max-w-[640px]"
      paddingClass="p-7 pb-6 sm:p-8 sm:pb-6"
      headerBadge={
        <div className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-accent-tint text-accent-text">
          <EaveMark size={20} />
        </div>
      }
      title="Welcome to Eave"
      titleClassName="text-[22px] leading-[1.25] font-medium tracking-[-0.015em] text-ink-primary"
      description="Private, real-time help for interviews, meetings, and calls. Get set up in three quick steps."
      descriptionClassName="mt-1.5 max-w-[54ch] text-[14px] leading-[1.55] text-ink-secondary"
      footerClassName="mt-6 flex w-full items-center justify-between gap-2"
      footer={
        <>
          <Button variant="ghost" size="sm" data-dialog-safe="true" onClick={() => void handleSkip()}>
            Skip for now
          </Button>
          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button variant="secondary" size="sm" onClick={() => setStep((s) => (s === 3 ? 2 : 1))}>
                Back
              </Button>
            )}
            {step < 3 ? (
              <Button
                variant="primary"
                size="md"
                disabled={step === 1 && !aiReady}
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              >
                Continue
              </Button>
            ) : (
              <Button variant="primary" size="md" onClick={() => void handleFinish()}>
                Finish setup
              </Button>
            )}
          </div>
        </>
      }
    >
      {/* Stepper */}
      <div
        role="tablist"
        aria-label="Onboarding steps"
        aria-orientation="horizontal"
        className="mb-5 grid grid-cols-3 gap-1.5 rounded-xl border border-line-subtle bg-bg-subtle p-1"
      >
        {stepsMeta.map((s) => {
          const Icon = s.icon;
          const active = step === s.id;
          const canActivate = s.id === 1 || stepsMeta[s.id - 2]?.done;
          return (
            <button
              key={s.id}
              role="tab"
              type="button"
              id={`onboarding-tab-${s.id}`}
              aria-selected={active}
              aria-current={active ? "step" : undefined}
              aria-disabled={!canActivate}
              aria-controls={`onboarding-panel-${s.id}`}
              onClick={() => canActivate && setStep(s.id)}
              disabled={!canActivate}
              className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 font-caption1 font-medium transition-colors ${FOCUS_RING} ${
                active
                  ? "bg-bg-elevated text-ink-primary shadow-sm"
                  : canActivate
                    ? "text-ink-secondary hover:text-ink-primary"
                    : "cursor-not-allowed text-ink-muted opacity-50"
              }`}
            >
              {s.done && !active ? (
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg">
                  <Check size={10} strokeWidth={2.2} aria-hidden="true" />
                </span>
              ) : s.done ? (
                <CheckCircle2
                  size={14}
                  strokeWidth={ICON_STROKE}
                  className="shrink-0 text-state-success"
                  aria-hidden="true"
                />
              ) : (
                <Icon size={14} strokeWidth={ICON_STROKE} className="shrink-0" aria-hidden="true" />
              )}
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      {step === 1 && (
        <div
          role="tabpanel"
          id="onboarding-panel-1"
          aria-labelledby="onboarding-tab-1"
          tabIndex={0}
          ref={(el) => (stepPanelRefs.current[1] = el)}
          className="space-y-3"
        >
          <Combobox
            value={provider}
            onChange={(v) => void handleProviderChange(v as LlmProviderId)}
            options={[
              { value: "gemini", label: "Google Gemini", description: "Free tier via AI Studio" },
              { value: "groq", label: "Groq", description: "Ultra-fast open models" },
              { value: "fireworks", label: "Fireworks AI", description: "Serverless open models" },
              { value: "nvidia", label: "NVIDIA NIM", description: "Hosted open models via build.nvidia.com" },
              { value: "anthropic", label: "Anthropic", description: "Claude models" },
              { value: "openai", label: "OpenAI", description: "GPT models" },
              { value: "ollama", label: "Ollama", description: "Local, offline" },
              { value: "openai-compatible", label: "OpenAI-compatible", description: "Custom endpoint" },
            ]}
            ariaLabel="Select AI provider"
            placeholder="Select AI provider…"
            allowCustom={false}
          />
          {provider === "gemini" && (
            <p className="font-caption2 leading-relaxed text-ink-muted">
              Free-tier limits and model availability depend on Google&apos;s current offering.
            </p>
          )}
          {provider === "nvidia" && (
            <p className="font-caption2 leading-relaxed text-ink-muted">
              Free developer inference on build.nvidia.com is subject to NVIDIA&apos;s rate limits
              and model availability. You can customize the API URL later in AI Settings.
            </p>
          )}
          {(provider === "ollama" || provider === "openai-compatible") && (
            <div className="space-y-1.5">
              <label className="block font-caption1 font-medium text-ink-secondary">
                {provider === "ollama" ? "Ollama server URL" : "OpenAI-compatible base URL"}
              </label>
              <div className="flex items-center gap-2">
                <Input
                  type="url"
                  className="flex-1"
                  value={baseUrl}
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
                    if (baseUrlError) setBaseUrlError(null);
                  }}
                  placeholder={
                    provider === "ollama"
                      ? "http://localhost:11434"
                      : "https://your-endpoint.example/v1"
                  }
                  error={Boolean(baseUrlError)}
                  autoComplete="off"
                />
                <Button
                  variant="secondary"
                  size="md"
                  loading={savingEndpoint}
                  disabled={!baseUrl.trim()}
                  onClick={() => void handleSaveBaseUrl()}
                >
                  Save URL
                </Button>
              </div>
              <FieldMessage message={baseUrlError} />
            </div>
          )}
          {needsKey && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Input
                    type="password"
                    className={`pr-10 ${showKey ? "hidden" : ""}`}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      if (keyError) setKeyError(null);
                    }}
                    placeholder={
                      provider === "openai-compatible"
                        ? aiReady
                          ? "Optional key configured — enter new key to replace"
                          : "Optional API key (leave blank if not required)"
                        : provider === "nvidia"
                          ? aiReady
                            ? "Key configured — enter new nvapi- key to replace"
                            : "nvapi-…"
                          : aiReady
                            ? "Key configured — enter new key to replace"
                            : "Paste API key"
                    }
                    error={Boolean(keyError)}
                    autoComplete="off"
                  />
                  <Input
                    type="text"
                    className={`pr-10 ${showKey ? "" : "hidden"}`}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      if (keyError) setKeyError(null);
                    }}
                    placeholder={
                      provider === "openai-compatible"
                        ? aiReady
                          ? "Optional key configured — enter new key to replace"
                          : "Optional API key (leave blank if not required)"
                        : provider === "nvidia"
                          ? aiReady
                            ? "Key configured — enter new nvapi- key to replace"
                            : "nvapi-…"
                          : aiReady
                            ? "Key configured — enter new key to replace"
                            : "Paste API key"
                    }
                    error={Boolean(keyError)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className={`absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
                    aria-label={showKey ? "Hide API key" : "Show API key"}
                    aria-pressed={showKey}
                  >
                    {showKey ? (
                      <EyeOff size={14} strokeWidth={ICON_STROKE} />
                    ) : (
                      <Eye size={14} strokeWidth={ICON_STROKE} />
                    )}
                  </button>
                </div>
                <Button
                  variant="secondary"
                  size="md"
                  loading={savingKey}
                  disabled={!apiKey.trim()}
                  onClick={() => void handleSaveKey()}
                >
                  Save
                </Button>
              </div>
              <FieldMessage message={keyError} />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="font-caption1 text-ink-secondary">
              {aiReady ? "Provider configured" : "Configure a provider to continue"}
            </span>
            <Button
              variant="secondary"
              size="sm"
              loading={testing}
              disabled={!aiReady}
              onClick={() => void handleTestConnection()}
            >
              Test connection
            </Button>
          </div>
          {testResult && (
            <Notice
              tone={testResult.ok ? "success" : "error"}
              compact
              message={testResult.message}
            />
          )}
        </div>
      )}

      {step === 2 && (() => {
        const selectedCloudStt: CloudSttProviderId = isCloudSttProvider(settings.stt.provider)
          ? settings.stt.provider
          : "groq";
        const cloudMeta = STT_PROVIDER_CATALOG[selectedCloudStt];
        const cloudKeyProvider = cloudMeta.apiKeyProvider;
        const cloudKeyReady = Boolean(
          cloudKeyProvider && settings.apiKeyStatus[cloudKeyProvider]?.configured,
        );
        return (
          <div
            role="tabpanel"
            id="onboarding-panel-2"
            aria-labelledby="onboarding-tab-2"
            tabIndex={0}
            ref={(el) => (stepPanelRefs.current[2] = el)}
            className="max-h-[420px] space-y-3 overflow-y-auto pr-1"
          >
            <div
              className="grid grid-cols-2 gap-2 rounded-xl border border-line-subtle bg-bg-surface p-1"
              role="group"
              aria-label="Speech recognition mode"
            >
              <button
                type="button"
                data-testid="onboarding-stt-online"
                aria-pressed={sttMode === "online"}
                onClick={() => void handleSelectSttMode("online")}
                className={`rounded-lg px-3 py-2 text-left transition-colors ${FOCUS_RING} ${
                  sttMode === "online"
                    ? "bg-accent-tint text-ink-primary"
                    : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                }`}
              >
                <div className="font-caption1 font-medium">Fast online</div>
                <div className="font-caption2 text-ink-muted">Sub-second cloud STT</div>
              </button>
              <button
                type="button"
                data-testid="onboarding-stt-local"
                aria-pressed={sttMode === "local"}
                onClick={() => void handleSelectSttMode("local")}
                className={`rounded-lg px-3 py-2 text-left transition-colors ${FOCUS_RING} ${
                  sttMode === "local"
                    ? "bg-accent-tint text-ink-primary"
                    : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                }`}
              >
                <div className="font-caption1 font-medium">Offline local (CPU)</div>
                <div className="font-caption2 text-ink-muted">On-device, no key</div>
              </button>
            </div>

            {sttMode === "online" ? (
              <div
                data-testid="onboarding-online-stt-card"
                className="space-y-3 rounded-xl border border-line bg-bg-surface p-3.5"
              >
                <div className="space-y-1.5">
                  <label className="block font-caption1 font-medium text-ink-secondary">
                    Fast online speech provider
                  </label>
                  <Select
                    aria-label="Fast online speech provider"
                    value={selectedCloudStt}
                    onChange={(e) => void handleSelectSttProvider(e.target.value as SttProviderId)}
                    options={[
                      ["groq", "Groq Cloud — Ultra-fast (~200 ms, free tier)"],
                      ["deepgram", "Deepgram — Ultra-fast Nova-3 (~150–300 ms)"],
                      ["fireworks", "Fireworks AI — Ultra-fast Whisper (~200 ms)"],
                      ["gemini", "Google Gemini — Fast (reuses Gemini key)"],
                      ["openai", "OpenAI Cloud — GPT-4o Transcribe / Whisper"],
                    ]}
                  />
                  <p className="font-caption2 text-ink-muted">{cloudMeta.description}</p>
                </div>

                {cloudKeyReady ? (
                  <Notice
                    tone="success"
                    compact
                    title={`Using saved ${cloudMeta.shortLabel} key`}
                    message={`Fast speech recognition (${STT_DEFAULT_MODELS[selectedCloudStt]}) is ready.`}
                  />
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Input
                          type={showSttKey ? "text" : "password"}
                          className="pr-10"
                          value={sttApiKey}
                          onChange={(e) => {
                            setSttApiKey(e.target.value);
                            if (sttKeyError) setSttKeyError(null);
                          }}
                          placeholder={`Paste ${cloudMeta.shortLabel} API key`}
                          error={Boolean(sttKeyError)}
                          autoComplete="off"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSttKey((v) => !v)}
                          className={`absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
                          aria-label={showSttKey ? "Hide speech API key" : "Show speech API key"}
                          aria-pressed={showSttKey}
                        >
                          {showSttKey ? (
                            <EyeOff size={14} strokeWidth={ICON_STROKE} />
                          ) : (
                            <Eye size={14} strokeWidth={ICON_STROKE} />
                          )}
                        </button>
                      </div>
                      <Button
                        variant="secondary"
                        size="md"
                        loading={savingSttKey}
                        disabled={!sttApiKey.trim()}
                        onClick={() => void handleSaveSttKey(selectedCloudStt)}
                      >
                        Save
                      </Button>
                    </div>
                    <FieldMessage message={sttKeyError} />
                  </div>
                )}
              </div>
            ) : (
              <WhisperSetupCard
                settings={settings}
                onSettingsUpdated={setSettings}
                compact
                onStatusChange={setWhisperStatus}
              />
            )}

            <p className="font-caption2 text-ink-muted">
              You can skip speech setup or switch providers anytime in Settings — text Conversation works immediately.
            </p>
            <AudioCheck />
          </div>
        );
      })()}

      {step === 3 && (
        <div
          role="tabpanel"
          id="onboarding-panel-3"
          aria-labelledby="onboarding-tab-3"
          tabIndex={0}
          ref={(el) => (stepPanelRefs.current[3] = el)}
          className="space-y-4"
        >
          <p className="font-body leading-relaxed text-ink-secondary">
            Try a sample question below without starting a live call. After setup, choose between{" "}
            <strong className="text-ink-primary">Conversation</strong> and{" "}
            <strong className="text-ink-primary">Live interview</strong>, or toggle the floating
            overlay anytime with{" "}
            <strong className="text-ink-primary">
              {typeof navigator !== "undefined" && /mac/i.test(navigator.platform) ? "⌘+\\" : "Ctrl+\\"}
            </strong>
            .
          </p>
          <div className="flex items-center gap-2">
            <Input
              value={samplePrompt}
              onChange={(e) => setSamplePrompt(e.target.value)}
              placeholder="Ask a sample question…"
            />
            <Button
              variant="primary"
              size="md"
              disabled={!aiReady || generating || !samplePrompt.trim()}
              onClick={() => void handleTrySample()}
            >
              {generating ? <Spinner size={13} /> : "Ask"}
            </Button>
          </div>
          {sampleError && <Notice tone="error" compact message={sampleError} />}
          {sampleAnswer && (
            <AnswerMarkdown content={sampleAnswer} compact className="max-h-[220px] overflow-y-auto" />
          )}
        </div>
      )}
    </Dialog>
  );
}
