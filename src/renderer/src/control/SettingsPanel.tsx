import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { APP_NAME, APP_TAGLINE } from "@shared/branding";
import { formatAllowedContextSummary } from "@shared/contextModes";
import {
  sanitizeErrorText,
  validateCustomPrompt,
  type FeedbackActionKind,
} from "@shared/feedback";
import {
  STT_DEFAULT_MODELS,
  STT_MODEL_SUGGESTIONS,
  type ApiKeyProvider,
  type PersonaId,
  type PlatformInfo,
  type PrivacyRuntimeStatus,
  type PrivacyStatusCode,
  type RendererSettings,
  type SettingsPatch,
  type SttProviderId,
  type TestConnectionResult,
  type ThemeMode,
} from "@shared/types";
import { shouldOverlaySpanAllWorkspaces } from "@shared/privacyStatus";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import {
  formatProviderLabel,
  isAiReady,
  PERSONA_DESCRIPTIONS,
  PERSONA_LABELS,
} from "../lib/readiness";
import { AiProvidersPanel } from "../components/AiProvidersPanel";
import { AudioCheck } from "../components/AudioCheck";
import { HowEaveWorks } from "../components/HowEaveWorks";
import { SecureKeyField } from "../components/SecureKeyField";
import {
  AudioLines,
  BookOpen,
  Check,
  Cpu,
  ICON_STROKE,
  KeyRound,
  Keyboard,
  MODE_ICONS,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  UserRound,
  Volume2,
} from "../components/icons";
import {
  BannerStack,
  Button,
  Dialog,
  FOCUS_RING,
  FieldMessage,
  Input,
  Kbd,
  Notice,
  Select,
  StatusPill,
  Switch,
  Textarea,
} from "../components/ui";

export type SettingsSection =
  | "general"
  | "appearance"
  | "ai"
  | "audio"
  | "speech"
  | "context"
  | "modes"
  | "behavior"
  | "privacy"
  | "shortcuts"
  | "how-it-works"
  | "keys";

const NAV_ITEMS: { id: SettingsSection; label: string; icon: LucideIcon }[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "ai", label: "AI providers", icon: Cpu },
  { id: "audio", label: "Audio", icon: Volume2 },
  { id: "speech", label: "Speech recognition", icon: AudioLines },
  { id: "context", label: "Context & profile", icon: UserRound },
  { id: "modes", label: "Conversation modes", icon: Sparkles },
  { id: "behavior", label: "Assistant behaviour", icon: KeyRound },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "how-it-works", label: "How Eave works", icon: BookOpen },
];

const PERSONA_ORDER: PersonaId[] = [
  "interview",
  "meeting",
  "sales",
  "coding",
  "lecture",
  "custom",
];

const ALL_KEY_PROVIDERS: {
  id: ApiKeyProvider;
  label: string;
  desc: string;
  keyUrl?: string;
  keyUrlLabel?: string;
}[] = [
  {
    id: "gemini",
    label: "Google Gemini",
    desc: "Fast, free-tier friendly AI responses via Google AI Studio",
    keyUrl: "https://aistudio.google.com/apikey",
    keyUrlLabel: "Google AI Studio",
  },
  {
    id: "groq",
    label: "Groq",
    desc: "Powers ultra-fast Groq LLM models and Groq Cloud Whisper",
    keyUrl: "https://console.groq.com/keys",
    keyUrlLabel: "Groq Console",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    desc: "Serverless inference for open-weight chat & reasoning models",
    keyUrl: "https://app.fireworks.ai",
    keyUrlLabel: "Fireworks AI Dashboard",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    desc: "Required for Claude models",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyUrlLabel: "Anthropic Console",
  },
  {
    id: "openai",
    label: "OpenAI",
    desc: "Used for GPT models and OpenAI Whisper",
    keyUrl: "https://platform.openai.com/api-keys",
    keyUrlLabel: "OpenAI Platform",
  },
  {
    id: "openai-compatible",
    label: "OpenAI-compatible",
    desc: "Optional key for OpenRouter, LiteLLM, or custom endpoints",
  },
];

export function SettingsPanel({
  initialSection = "ai",
  onBannerAction,
  onOpenOnboarding,
}: {
  initialSection?: SettingsSection;
  onBannerAction?: (kind: FeedbackActionKind) => void;
  onOpenOnboarding?: () => void;
}): JSX.Element {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [clearContextDialogOpen, setClearContextDialogOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [platformInfo, setPlatformInfo] = useState<PlatformInfo | null>(null);
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyRuntimeStatus | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    window.keet.app.getPlatform().then(setPlatformInfo).catch(() => undefined);
    window.keet.app.getPrivacyStatus?.().then(setPrivacyStatus).catch(() => undefined);
    const off = window.keet.app.onPrivacyStatusChanged?.(setPrivacyStatus);
    return () => {
      off?.();
    };
  }, []);

  if (!settings) return <div className="p-6 text-sm text-ink-muted">Loading settings…</div>;

  /** Persists settings and only claims success after disk write actually succeeds. */
  const savePatch = async (
    patch: SettingsPatch,
    opts?: { toast?: string; dedupeKey?: string; tone?: "success" | "info" },
  ): Promise<boolean> => {
    try {
      const next = await window.keet.settings.set(patch);
      setSettings(next);
      feedback.resolveBanner("settings:save-failed");
      if (opts?.toast) {
        feedback.toast(opts.toast, {
          tone: opts.tone ?? "success",
          dedupeKey: opts.dedupeKey,
        });
      }
      return true;
    } catch (err) {
      feedback.banner({
        dedupeKey: "settings:save-failed",
        tone: "error",
        title: "Settings couldn't be saved",
        message:
          sanitizeErrorText(err) ||
          "Eave couldn't write your settings to disk. Check permissions and try again.",
      });
      return false;
    }
  };

  const handleSttProviderChange = async (provider: SttProviderId): Promise<void> => {
    const suggestions = STT_MODEL_SUGGESTIONS[provider];
    const keepModel = suggestions.includes(settings.stt.model);
    const nextModel = keepModel ? settings.stt.model : STT_DEFAULT_MODELS[provider];
    await savePatch({ stt: { provider, model: nextModel } });
  };

  const runTest = async (): Promise<void> => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.keet.llm.test(settings.llm.provider, settings.llm.model);
      setTestResult(res);
      if (res.ok) {
        feedback.resolveBannersByPrefix("ai:");
        feedback.success("Provider connected", "ai:connected");
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message:
          sanitizeErrorText(err) ||
          "Eave couldn't reach the AI provider. Check your connection and retry.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleResetAll = async (): Promise<void> => {
    setResetting(true);
    try {
      const next = await window.keet.settings.reset();
      setSettings(next);
      setTestResult(null);
      setResetDialogOpen(false);
      feedback.resolveBanner("settings:save-failed");
      feedback.info("Settings reset to defaults", "settings:reset");
    } catch (err) {
      feedback.banner({
        dedupeKey: "settings:save-failed",
        tone: "error",
        title: "Reset failed",
        message:
          sanitizeErrorText(err) ||
          "Eave couldn't reset your settings on disk. Check folder permissions and try again.",
      });
    } finally {
      setResetting(false);
    }
  };

  const handleClearContext = async (): Promise<void> => {
    const ok = await savePatch(
      {
        context: {
          role: "",
          resume: "",
          jobDescription: "",
          extraContext: "",
        },
      },
      { toast: "Saved context cleared", dedupeKey: "context:cleared", tone: "info" },
    );
    if (ok) setClearContextDialogOpen(false);
  };

  const readiness = isAiReady(settings);
  const theme: ThemeMode = settings.appearance?.theme ?? "dark";
  const filledContextCount = [
    settings.context.role,
    settings.context.resume,
    settings.context.jobDescription,
    settings.context.extraContext,
  ].filter((v) => v.trim().length > 0).length;
  const customPromptWarning = validateCustomPrompt(
    settings.context.persona,
    settings.context.customSystemPrompt,
  );

  return (
    <div className="flex h-full bg-bg-app">
      {/* Left Settings Sidebar */}
      <aside className="flex w-[224px] shrink-0 flex-col border-r border-line-subtle bg-bg-subtle p-3">
        <nav className="space-y-0.5" aria-label="Settings sections">
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            const needsDot = !readiness.ready && (item.id === "keys" || item.id === "ai");
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setSection(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${FOCUS_RING} ${
                  active
                    ? "bg-accent-tint font-medium text-accent-text"
                    : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                }`}
              >
                <Icon
                  size={15}
                  strokeWidth={ICON_STROKE}
                  className={`shrink-0 ${active ? "text-accent-text" : "text-ink-muted"}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {needsDot && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-state-warning"
                    aria-label="Needs configuration"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto border-t border-line-subtle px-2 pt-3 text-[11.5px] text-ink-muted">
          <div className="flex items-center gap-2">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                readiness.ready ? "bg-state-success" : "bg-state-warning"
              }`}
              aria-hidden="true"
            />
            <span className="truncate">
              {readiness.ready ? formatProviderLabel(settings) : "AI setup needed"}
            </span>
          </div>
        </div>
      </aside>

      {/* Right Content Area */}
      <div className="flex min-h-0 flex-1 flex-col bg-bg-app">
        {onBannerAction && <BannerStack onAction={onBannerAction} />}

        <div className="scroll-panel min-h-0 flex-1 overflow-y-auto px-8 py-7">
          <div
            key={section}
            className={`animate-entry mx-auto ${
              section === "ai" || section === "how-it-works" ? "max-w-[780px]" : "max-w-[612px]"
            }`}
          >
            {section === "general" && (
              <SectionShell
                title="General"
                description={`${APP_NAME} — ${APP_TAGLINE}. Settings and encrypted API keys stay locally on your device; transcripts and saved context are sent to your selected cloud provider when used.`}
              >
                <SettingGroup title="Status & setup">
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div>
                      <div className="text-[13.5px] font-medium text-ink-primary">
                        Assistant readiness
                      </div>
                      <div className="mt-0.5 text-[12px] text-ink-secondary">{readiness.reason}</div>
                    </div>
                    <Button variant="secondary" size="md" loading={testing} onClick={() => void runTest()}>
                      Test connection
                    </Button>
                  </div>
                  {onOpenOnboarding && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-ink-primary">
                          Guided setup
                        </div>
                        <div className="mt-0.5 text-[12px] text-ink-secondary">
                          Reopen the 3-step setup guide to configure your AI provider, test audio, and try a sample question.
                        </div>
                      </div>
                      <Button variant="secondary" size="sm" onClick={onOpenOnboarding}>
                        Open setup guide
                      </Button>
                    </div>
                  )}
                  {testResult && (
                    <div className="pb-3.5">
                      <Notice
                        tone={testResult.ok ? "success" : "error"}
                        compact
                        message={testResult.message}
                      />
                    </div>
                  )}
                </SettingGroup>

                <SettingGroup title="Reset">
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div>
                      <div className="text-[13.5px] font-medium text-ink-primary">
                        Reset to defaults
                      </div>
                      <div className="mt-0.5 text-[12px] text-ink-secondary">
                        Restores every preference to its default and clears saved API keys.
                      </div>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setResetDialogOpen(true)}>
                      <RotateCcw size={13} strokeWidth={ICON_STROKE} />
                      <span>Reset settings</span>
                    </Button>
                  </div>
                </SettingGroup>
              </SectionShell>
            )}

            {section === "appearance" && (
              <SectionShell
                title="Appearance"
                description="Customise the visual theme and how the floating assistant behaves on your desktop."
              >
                <SettingGroup title="Theme">
                  <div className="grid grid-cols-1 gap-2.5 py-3.5 sm:grid-cols-3">
                    {(
                      [
                        ["dark", "Dark", "Deep navy & soft lavender", Moon],
                        ["light", "Light", "Cool alabaster & crisp ink", Sun],
                        ["system", "System", "Matches your OS theme", Monitor],
                      ] as [ThemeMode, string, string, LucideIcon][]
                    ).map(([id, label, desc, Icon]) => {
                      const active = theme === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            void savePatch(
                              { appearance: { theme: id } },
                              { toast: `Theme: ${label}`, dedupeKey: "theme:changed", tone: "info" },
                            )
                          }
                          className={`rounded-xl border p-3 text-left transition-colors ${FOCUS_RING} ${
                            active
                              ? "border-accent bg-accent-tint"
                              : "border-line-subtle bg-bg-surface hover:border-line hover:bg-bg-elevated"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Icon
                              size={15}
                              strokeWidth={ICON_STROKE}
                              className={active ? "text-accent-text" : "text-ink-muted"}
                              aria-hidden="true"
                            />
                            {active && (
                              <Check
                                size={14}
                                strokeWidth={2}
                                className="text-accent-text"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <div
                            className={`mt-2 text-[13px] font-medium ${
                              active ? "text-accent-text" : "text-ink-primary"
                            }`}
                          >
                            {label}
                          </div>
                          <div className="mt-0.5 text-[11.5px] leading-snug text-ink-muted">
                            {desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </SettingGroup>

                <SettingGroup title="Floating assistant">
                  <div className="grid grid-cols-1 gap-5 py-3.5 sm:grid-cols-2">
                    <RangeField
                      label="Surface opacity"
                      valueText={`${Math.round(Math.max(0.7, settings.overlay.opacity) * 100)}%`}
                      min={0.7}
                      max={1}
                      step={0.02}
                      value={Math.max(0.7, settings.overlay.opacity)}
                      onChange={(v) => void savePatch({ overlay: { opacity: v } })}
                    />
                    <RangeField
                      label="Answer font size"
                      valueText={`${settings.overlay.fontSize}px`}
                      min={12}
                      max={20}
                      step={1}
                      value={settings.overlay.fontSize}
                      onChange={(v) => void savePatch({ overlay: { fontSize: v } })}
                    />
                  </div>
                  <ToggleRow
                    label="Click-through mode"
                    description="Allows mouse clicks to pass through the floating assistant. Press Ctrl/Cmd+Shift+C or use the tray icon to regain control."
                    checked={settings.overlay.clickThrough}
                    onChange={(v) => {
                      void savePatch({ overlay: { clickThrough: v } });
                      window.keet.overlay.setClickThrough(v);
                    }}
                  />
                </SettingGroup>
              </SectionShell>
            )}

            {section === "privacy" && (() => {
              const effectiveOverall: PrivacyStatusCode =
                privacyStatus?.overall ??
                (platformInfo?.captureProtection === "supported"
                  ? "native-requested-unverified"
                  : "unavailable");
              const overallLabel =
                privacyStatus?.overallLabel ??
                (platformInfo?.captureProtection === "supported"
                  ? "OS exclusion requested (unverified)"
                  : platformInfo?.captureProtection === "partial"
                    ? "Partial — app-dependent (unverified)"
                    : "Unavailable on full desktop");
              const overallDetail =
                privacyStatus?.overallDetail ?? platformInfo?.captureDetail ?? "";

              return (
              <SectionShell
                title="Privacy"
                description="Control screen-capture exclusion, window auto-hide, workspace visibility, and focus behaviour during shared calls."
              >
                <SettingGroup title="Screen-capture privacy">
                  {(privacyStatus || platformInfo) && (
                    <div className="mb-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-primary">
                          {effectiveOverall === "native-requested-unverified" ? (
                            <ShieldCheck
                              size={15}
                              strokeWidth={ICON_STROKE}
                              className="text-accent-text"
                              aria-hidden="true"
                            />
                          ) : (
                            <ShieldAlert
                              size={15}
                              strokeWidth={ICON_STROKE}
                              className={
                                effectiveOverall === "failed"
                                  ? "text-state-error"
                                  : effectiveOverall === "disabled" ||
                                      effectiveOverall === "fallback-hidden"
                                    ? "text-ink-muted"
                                    : "text-state-warning"
                              }
                              aria-hidden="true"
                            />
                          )}
                          <span>Capture exclusion status</span>
                        </span>
                        <PrivacyStatusPill code={effectiveOverall} label={overallLabel} />
                      </div>

                      <Notice
                        tone={
                          effectiveOverall === "failed"
                            ? "error"
                            : effectiveOverall === "native-requested-unverified" ||
                                effectiveOverall === "fallback-hidden"
                              ? "info"
                              : "warning"
                        }
                        compact
                        title={overallLabel}
                        message={overallDetail}
                      />

                      {privacyStatus && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="flex items-center justify-between rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 text-[12px]">
                            <span className="text-ink-secondary">Floating assistant</span>
                            <PrivacyStatusPill
                              code={privacyStatus.overlay.status}
                              label={privacyStatus.overlay.label}
                            />
                          </div>
                          <div className="flex items-center justify-between rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 text-[12px]">
                            <span className="text-ink-secondary">Main control window</span>
                            <PrivacyStatusPill
                              code={privacyStatus.control.status}
                              label={privacyStatus.control.label}
                            />
                          </div>
                        </div>
                      )}

                      {settings.keyStorageEncrypted === false && (
                        <Notice
                          tone="warning"
                          compact
                          title="API key storage is unencrypted"
                          message="OS keychain encryption is unavailable on this session, so saved API keys fall back to plain text in Eave's local settings file. Enable GNOME Keyring or KWallet to encrypt keys at rest."
                        />
                      )}
                    </div>
                  )}

                  <ToggleRow
                    label="Exclude floating assistant from screen capture"
                    description="Requests OS capture exclusion for the floating overlay before it becomes visible (effective on Windows 10 2004+/11 and legacy macOS capture)."
                    checked={settings.overlay.contentProtection}
                    onChange={async (v) => {
                      const ok = await savePatch({ overlay: { contentProtection: v } });
                      if (ok) window.keet.overlay.setContentProtection(v);
                    }}
                  />
                  <ToggleRow
                    label="Also exclude main Eave window from screen capture"
                    description="Applies OS capture exclusion to the main control window where supported. Enabled by default on Windows 10 2004+/11 to protect transcripts and context."
                    checked={settings.overlay.protectMainWindow}
                    onChange={async (v) => {
                      const ok = await savePatch({
                        overlay: { protectMainWindow: v, protectMainWindowUserSet: true },
                      });
                      if (ok) window.keet.app.setMainContentProtection(v);
                    }}
                  />
                  <ToggleRow
                    label="Hide main window when live session starts"
                    description="Keeps your desktop clear while audio keeps running. Reopen anytime from the floating assistant, the system tray, or Ctrl/Cmd+Shift+H."
                    checked={settings.overlay.autoHideMainOnListen}
                    onChange={(v) => void savePatch({ overlay: { autoHideMainOnListen: v } })}
                  />
                  {platformInfo && (
                    <ToggleRow
                      label="Show floating assistant on all workspaces"
                      description={
                        platformInfo.nativeContentProtection
                          ? "Keeps the protected floating assistant visible across virtual desktops and full-screen spaces."
                          : "Off by default on platforms without capture exclusion so moving Eave to another workspace keeps it off shared displays."
                      }
                      checked={shouldOverlaySpanAllWorkspaces(settings.overlay, platformInfo)}
                      onChange={async (v) => {
                        const ok = await savePatch({ overlay: { visibleOnAllWorkspaces: v } });
                        if (ok) window.keet.overlay.setVisibleOnAllWorkspaces?.(v);
                      }}
                    />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="min-w-0 flex-1 pr-2">
                      <div className="text-[13.5px] font-medium text-ink-primary">
                        Quick fallback hide
                      </div>
                      <div className="mt-0.5 text-[12px] text-ink-secondary">
                        Hide both Eave windows immediately without stopping background audio. Restore anytime from the tray menu.
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => window.keet.app.panicToggle()}
                    >
                      Hide all windows
                    </Button>
                  </div>
                  {platformInfo?.platform !== "linux" ? (
                    <ToggleRow
                      label="Never steal focus"
                      description="Keeps your meeting or browser window focused when the overlay appears."
                      checked={settings.overlay.neverStealFocus}
                      onChange={(v) => {
                        void savePatch({ overlay: { neverStealFocus: v } });
                        window.keet.overlay.setFocusable(!v);
                      }}
                    />
                  ) : (
                    <div className="py-3 text-[12px] leading-relaxed text-ink-muted">
                      Focusability stays enabled on Linux so the floating assistant remains smoothly
                      draggable and resizable across Wayland and X11.
                    </div>
                  )}
                  {platformInfo?.platform === "darwin" && (
                    <ToggleRow
                      label="Hide from macOS Dock"
                      description="Removes Eave from the Dock and Cmd+Tab switcher."
                      checked={settings.overlay.hideFromDock}
                      onChange={(v) => {
                        void savePatch({ overlay: { hideFromDock: v } });
                        window.keet.overlay.setHideFromDock(v);
                      }}
                    />
                  )}
                </SettingGroup>
              </SectionShell>
              );
            })()}

            {section === "audio" && (
              <SectionShell
                title="Audio"
                description="Test your microphone and call audio independently, choose input devices, and tune voice detection."
              >
                <SettingGroup title="Audio diagnostics">
                  <AudioCheck />
                </SettingGroup>

                <SettingGroup title="Active sources">
                  <ToggleRow
                    label="Microphone (You)"
                    description="Captures your own voice for conversation context."
                    checked={settings.capture.micEnabled}
                    onChange={(v) => void savePatch({ capture: { micEnabled: v } })}
                  />
                  <ToggleRow
                    label="System / call audio (Them)"
                    description="Captures the other participant from Zoom, Meet, or Teams."
                    checked={settings.capture.systemEnabled}
                    onChange={(v) => void savePatch({ capture: { systemEnabled: v } })}
                  />
                </SettingGroup>

                <details className="group rounded-xl border border-line-subtle bg-bg-surface">
                  <summary
                    className={`flex cursor-pointer list-none items-center justify-between rounded-xl px-4 py-3 text-[12.5px] font-medium text-ink-secondary transition-colors hover:text-ink-primary ${FOCUS_RING}`}
                  >
                    <span>Advanced voice detection</span>
                    <span className="text-[11.5px] text-ink-muted group-open:hidden">Show</span>
                    <span className="hidden text-[11.5px] text-ink-muted group-open:inline">
                      Hide
                    </span>
                  </summary>
                  <div className="space-y-4 border-t border-line-subtle px-4 py-3.5">
                    <RangeField
                      label="Voice sensitivity threshold"
                      valueText={settings.capture.vadThreshold.toFixed(3)}
                      hint="Lower values pick up quieter speech; higher values ignore background noise."
                      min={0.005}
                      max={0.05}
                      step={0.001}
                      value={settings.capture.vadThreshold}
                      onChange={(v) => void savePatch({ capture: { vadThreshold: v } })}
                    />
                    <RangeField
                      label="Silence pause before transcribing"
                      valueText={`${(settings.capture.silenceMs / 1000).toFixed(2)}s`}
                      hint="How long a speaker pauses before Eave finalises the utterance."
                      min={350}
                      max={2000}
                      step={50}
                      value={settings.capture.silenceMs}
                      onChange={(v) => void savePatch({ capture: { silenceMs: v } })}
                    />
                  </div>
                </details>
              </SectionShell>
            )}

            {section === "speech" && (
              <SectionShell
                title="Speech recognition"
                description="Choose how Eave transcribes spoken audio. Local Whisper runs privately on your device."
              >
                <SettingGroup>
                  <div className="space-y-4 py-3.5">
                    <Field label="Transcription provider">
                      <Select
                        value={settings.stt.provider}
                        onChange={(e) => void handleSttProviderChange(e.target.value as SttProviderId)}
                        options={[
                          ["local-whisper", "Local Whisper (Private, no key required)"],
                          ["groq", "Groq Cloud (Fast Whisper API)"],
                          ["openai", "OpenAI Cloud (Whisper / GPT-4o Transcribe)"],
                        ]}
                      />
                    </Field>
                    <Field label="Model">
                      <DebouncedInput
                        value={settings.stt.model}
                        onCommit={(v) => void savePatch({ stt: { model: v } })}
                        list="stt-models"
                      />
                      <datalist id="stt-models">
                        {(STT_MODEL_SUGGESTIONS[settings.stt.provider] ?? []).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </Field>
                    <Field
                      label="Language"
                      hint='Use "auto" to detect automatically, or an ISO code like "en" or "sw".'
                    >
                      <DebouncedInput
                        value={settings.stt.language}
                        onCommit={(v) => void savePatch({ stt: { language: v || "auto" } })}
                        placeholder="auto"
                      />
                    </Field>
                  </div>
                </SettingGroup>
              </SectionShell>
            )}

            {section === "ai" && (
              <AiProvidersPanel
                settings={settings}
                onSettingsUpdated={setSettings}
                savePatch={savePatch}
              />
            )}

            {section === "keys" && (
              <SectionShell
                title="API keys"
                description={
                  settings.keyStorageEncrypted === false
                    ? "Keys connect Eave directly to your chosen provider. They stay in the main process and are never returned to the UI, but OS keychain encryption is currently unavailable."
                    : "Keys connect Eave directly to your chosen provider. They are encrypted in the main process and never returned in plain text."
                }
              >
                {settings.keyStorageEncrypted === false && (
                  <Notice
                    tone="warning"
                    title="OS keychain encryption unavailable"
                    message="Your desktop session does not provide an active OS keyring (such as GNOME Keyring or KWallet). Saved API keys are stored in plain text in your local Eave settings file instead of encrypted storage. Keys still stay in the main process and are never exposed to the UI."
                  />
                )}
                <div className="space-y-3">
                  {ALL_KEY_PROVIDERS.map((p) => (
                    <SecureKeyField
                      key={p.id}
                      provider={p.id}
                      label={p.label}
                      description={p.desc}
                      keyUrl={p.keyUrl}
                      keyUrlLabel={p.keyUrlLabel}
                      status={settings.apiKeyStatus[p.id]}
                      keyStorageEncrypted={settings.keyStorageEncrypted}
                      onSaved={setSettings}
                    />
                  ))}
                </div>
              </SectionShell>
            )}

            {section === "modes" && (
              <SectionShell
                title="Conversation modes"
                description="Choose how Eave shapes its system instructions, tone, and structure for each kind of conversation."
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {PERSONA_ORDER.map((id) => {
                    const Icon = MODE_ICONS[id];
                    const active = settings.context.persona === id;
                    const meta: Record<
                      PersonaId,
                      { output: string; example: string }
                    > = {
                      interview: {
                        output: "Concise, first-person talking points & STAR beats.",
                        example: "\"Tell me about a time you handled a production outage.\"",
                      },
                      meeting: {
                        output: "Crisp summaries, trade-offs, and next-step phrasing.",
                        example: "\"Should we ship this behind a feature flag this sprint?\"",
                      },
                      sales: {
                        output: "Value-focused framing, objection handling, and discovery.",
                        example: "\"How does this compare to our current vendor?\"",
                      },
                      coding: {
                        output: "Direct solution, clean code snippet, and complexity.",
                        example: "\"Implement an idempotent webhook handler in TypeScript.\"",
                      },
                      lecture: {
                        output: "Plain-language explanations with clear analogies.",
                        example: "\"What is the difference between optimistic and pessimistic locking?\"",
                      },
                      custom: {
                        output: "Follows your custom system instructions verbatim.",
                        example: "\"Answer in French using 3 short bullet points.\"",
                      },
                    };
                    const m = meta[id];
                    const contextUsed = formatAllowedContextSummary(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => void savePatch({ context: { persona: id } })}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${FOCUS_RING} ${
                          active
                            ? "border-accent bg-accent-tint"
                            : "border-line-subtle bg-bg-surface hover:border-line hover:bg-bg-elevated"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-ink-primary">
                            <Icon size={15} strokeWidth={ICON_STROKE} className="text-accent-text" />
                            {PERSONA_LABELS[id]}
                          </span>
                          {active && <StatusPill tone="accent">Active</StatusPill>}
                        </div>
                        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-secondary">
                          {PERSONA_DESCRIPTIONS[id]}
                        </p>
                        <div className="mt-2.5 space-y-1 text-[11.5px] text-ink-muted">
                          <div>
                            <span className="font-medium text-ink-secondary">Output:</span> {m.output}
                          </div>
                          <div>
                            <span className="font-medium text-ink-secondary">Example:</span> {m.example}
                          </div>
                          <div>
                            <span className="font-medium text-ink-secondary">Uses:</span> {contextUsed}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </SectionShell>
            )}

            {section === "behavior" && (
              <SectionShell
                title="Assistant behaviour"
                description="Control when Eave responds automatically and how suggested answers are structured."
              >
                <SettingGroup>
                  <div className="py-3.5">
                    <Field label="Response style">
                      <Select
                        value={settings.behavior.answerStyle}
                        onChange={(e) =>
                          void savePatch({
                            behavior: {
                              answerStyle: e.target.value as RendererSettings["behavior"]["answerStyle"],
                            },
                          })
                        }
                        options={[
                          ["concise", "Concise (3–5 tight bullets, easy to read aloud)"],
                          ["detailed", "Detailed (structured explanation with reasoning)"],
                        ]}
                      />
                    </Field>
                  </div>
                  <ToggleRow
                    label="Auto-answer after the other speaker finishes"
                    description="Drafts a suggested response automatically at the end of an utterance."
                    checked={settings.behavior.autoAnswer}
                    onChange={(v) => void savePatch({ behavior: { autoAnswer: v } })}
                  />
                  <ToggleRow
                    label="Only auto-answer questions and prompts"
                    description="Skips casual remarks and brief acknowledgements."
                    checked={settings.behavior.autoAnswerQuestionsOnly}
                    onChange={(v) => void savePatch({ behavior: { autoAnswerQuestionsOnly: v } })}
                  />
                </SettingGroup>
              </SectionShell>
            )}

            {section === "context" && (
              <SectionShell
                title="Context and profile"
                description="Your active mode and personal background are included in Eave's instructions so answers sound grounded in your real experience."
              >
                <Notice
                  tone="info"
                  compact
                  title="How your context is used"
                  message="Only the fields you fill in here are sent to your selected AI provider when generating answers. Leave any field blank if you prefer not to share it."
                />
                <SettingGroup title="Conversation mode">
                  <div className="grid grid-cols-1 gap-2 py-3.5 sm:grid-cols-2 lg:grid-cols-3">
                    {PERSONA_ORDER.map((id) => {
                      const active = settings.context.persona === id;
                      const ModeIcon = MODE_ICONS[id];
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            void savePatch(
                              { context: { persona: id } },
                              {
                                toast: `Mode: ${PERSONA_LABELS[id]}`,
                                dedupeKey: "mode:changed",
                                tone: "info",
                              },
                            )
                          }
                          className={`rounded-xl border p-3 text-left transition-colors ${FOCUS_RING} ${
                            active
                              ? "border-accent bg-accent-tint"
                              : "border-line-subtle bg-bg-surface hover:border-line hover:bg-bg-elevated"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <ModeIcon
                              size={15}
                              strokeWidth={ICON_STROKE}
                              className={active ? "text-accent-text" : "text-ink-muted"}
                              aria-hidden="true"
                            />
                            {active && (
                              <Check
                                size={13}
                                strokeWidth={2}
                                className="text-accent-text"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <div
                            className={`mt-2 text-[12.5px] font-medium ${
                              active ? "text-accent-text" : "text-ink-primary"
                            }`}
                          >
                            {PERSONA_LABELS[id]}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                            {PERSONA_DESCRIPTIONS[id]}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {settings.context.persona === "custom" && (
                    <div className="pb-3.5">
                      <Field
                        label="Custom system instructions"
                        hint="Replaces the built-in mode instructions whenever Custom mode is active."
                        warning={customPromptWarning}
                      >
                        <DebouncedTextArea
                          value={settings.context.customSystemPrompt}
                          onCommit={(v) => void savePatch({ context: { customSystemPrompt: v } })}
                          rows={3}
                          placeholder="Describe how Eave should respond…"
                        />
                      </Field>
                    </div>
                  )}
                </SettingGroup>

                <SettingGroup
                  title={`Personal context${filledContextCount > 0 ? ` · ${filledContextCount} active` : ""}`}
                  action={
                    filledContextCount > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11.5px] text-ink-muted hover:text-state-error"
                        onClick={() => setClearContextDialogOpen(true)}
                      >
                        <Trash2 size={12} strokeWidth={ICON_STROKE} />
                        <span>Clear context</span>
                      </Button>
                    ) : undefined
                  }
                >
                  <div className="space-y-3.5 py-3.5">
                    <Notice
                      tone="info"
                      compact
                      message="Everything below stays local and is sent only to your chosen AI provider alongside each question."
                    />
                    <Field label="Role / target position">
                      <DebouncedInput
                        value={settings.context.role}
                        onCommit={(v) => void savePatch({ context: { role: v } })}
                        placeholder="e.g. Senior Product Engineer"
                      />
                    </Field>
                    <Field label="Resume / background">
                      <DebouncedTextArea
                        value={settings.context.resume}
                        onCommit={(v) => void savePatch({ context: { resume: v } })}
                        rows={4}
                        placeholder="Paste key experience, projects, metrics, and skills…"
                      />
                    </Field>
                    <Field label="Job description or meeting agenda">
                      <DebouncedTextArea
                        value={settings.context.jobDescription}
                        onCommit={(v) => void savePatch({ context: { jobDescription: v } })}
                        rows={3}
                        placeholder="Paste the job posting, product brief, or meeting goals…"
                      />
                    </Field>
                    <Field label="Additional notes">
                      <DebouncedTextArea
                        value={settings.context.extraContext}
                        onCommit={(v) => void savePatch({ context: { extraContext: v } })}
                        rows={2}
                        placeholder="Any extra constraints, talking points, or facts Eave should keep in mind…"
                      />
                    </Field>
                  </div>
                </SettingGroup>
              </SectionShell>
            )}

            {section === "shortcuts" && (
              <SectionShell
                title="Keyboard shortcuts"
                description="Global shortcuts work even while your call or browser window is in focus, when permitted by your display server."
              >
                {privacyStatus &&
                  privacyStatus.shortcuts.some((s) => !s.registered) && (
                    <Notice
                      tone="warning"
                      compact
                      title="Some global shortcuts could not be registered"
                      message="Your current desktop session (such as Wayland) restricts global keyboard grabs. You can still hide, restore, and toggle click-through anytime from the system tray icon or in-app buttons."
                    />
                  )}
                <SettingGroup>
                  <ShortcutRow
                    label="Toggle floating assistant"
                    desc="Show or hide the floating overlay window"
                    keys="Ctrl / Cmd + \"
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "toggleOverlay")?.registered
                    }
                  />
                  <ShortcutRow
                    label="Answer now"
                    desc="Immediately draft an answer for the latest remark"
                    keys="Ctrl / Cmd + Enter"
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "answerNow")?.registered
                    }
                  />
                  <ShortcutRow
                    label="Toggle click-through"
                    desc="Enable or disable overlay click-through to regain window control"
                    keys="Ctrl / Cmd + Shift + C"
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "toggleClickThrough")
                        ?.registered
                    }
                  />
                  <ShortcutRow
                    label="Hide / restore all windows"
                    desc="Instantly hide both Eave windows without stopping audio"
                    keys="Ctrl / Cmd + Shift + H"
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "panicHide")?.registered
                    }
                  />
                  <ShortcutRow
                    label="Send manual prompt"
                    desc="Submit a question from the conversation composer"
                    keys="Enter"
                  />
                </SettingGroup>
              </SectionShell>
            )}

            {section === "how-it-works" && <HowEaveWorks />}
          </div>
        </div>
      </div>

      {/* Confirmation dialog for clearing saved personal context */}
      <Dialog
        open={clearContextDialogOpen}
        onClose={() => setClearContextDialogOpen(false)}
        title="Clear saved context?"
        description="This removes your saved role, resume, job description, and additional notes. Your API keys and other preferences stay intact."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setClearContextDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => void handleClearContext()}
            >
              Clear context
            </Button>
          </>
        }
      />

      {/* Confirmation dialog for destructive settings reset */}
      <Dialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        title="Reset all settings?"
        description={
          settings.keyStorageEncrypted === false
            ? "This restores every Eave preference to its factory default and removes all saved API keys from local storage."
            : "This restores every Eave preference to its factory default and removes all saved API keys from encrypted storage."
        }
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setResetDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={resetting}
              onClick={() => void handleResetAll()}
            >
              Reset everything
            </Button>
          </>
        }
      />
    </div>
  );
}

/* -------------------------------------------------------------- Primitives */

function SectionShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-ink-primary">{title}</h1>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">{description}</p>
      </header>
      <div className="space-y-6">{children}</div>
    </div>
  );
}

function SettingGroup({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <section>
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between gap-2">
          {title ? <h2 className="text-[12px] font-medium text-ink-muted">{title}</h2> : <span />}
          {action}
        </div>
      )}
      <div className="divide-y divide-line-subtle border-y border-line-subtle">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  error,
  warning,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  warning?: string | null;
  children: ReactNode;
}): JSX.Element {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12.5px] font-medium text-ink-primary">{label}</span>
      {children}
      {error ? (
        <FieldMessage tone="error" message={error} />
      ) : warning ? (
        <FieldMessage tone="warning" message={warning} />
      ) : (
        hint && <span className="mt-1 block text-[11.5px] text-ink-muted">{hint}</span>
      )}
    </label>
  );
}

function DebouncedInput({
  value,
  onCommit,
  onValidate,
  onErrorChange,
  error = false,
  placeholder,
  list,
}: {
  value: string;
  onCommit: (v: string) => void;
  onValidate?: (v: string) => string | null;
  onErrorChange?: (err: string | null) => void;
  error?: boolean;
  placeholder?: string;
  list?: string;
}): JSX.Element {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);

  useEffect(() => {
    if (local === value) return;
    const t = setTimeout(() => {
      const err = onValidate ? onValidate(local) : null;
      onErrorChange?.(err);
      if (!err) onCommit(local);
    }, 350);
    return () => clearTimeout(t);
  }, [local, value, onCommit, onValidate, onErrorChange]);

  return (
    <Input
      type="text"
      autoComplete="off"
      spellCheck={false}
      error={error}
      value={local}
      placeholder={placeholder}
      list={list}
      onChange={(e) => {
        const next = e.target.value;
        setLocal(next);
        if (error && onValidate) {
          onErrorChange?.(onValidate(next));
        }
      }}
      onBlur={() => {
        const err = onValidate ? onValidate(local) : null;
        onErrorChange?.(err);
        if (!err && local !== value) onCommit(local);
      }}
    />
  );
}

function DebouncedTextArea({
  value,
  onCommit,
  rows,
  placeholder,
}: {
  value: string;
  onCommit: (v: string) => void;
  rows: number;
  placeholder?: string;
}): JSX.Element {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);

  useEffect(() => {
    if (local === value) return;
    const t = setTimeout(() => onCommit(local), 400);
    return () => clearTimeout(t);
  }, [local, value, onCommit]);

  return (
    <Textarea
      rows={rows}
      value={local}
      placeholder={placeholder}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        if (local !== value) onCommit(local);
      }}
    />
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className="flex-1 text-left focus:outline-none"
      >
        <div className="text-[13.5px] font-medium text-ink-primary">{label}</div>
        {description && (
          <div className="mt-0.5 text-[12px] leading-snug text-ink-secondary">{description}</div>
        )}
      </button>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

function RangeField({
  label,
  valueText,
  hint,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueText: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}): JSX.Element {
  return (
    <label className="block">
      <div className="mb-1.5 flex items-center justify-between text-[12.5px]">
        <span className="font-medium text-ink-primary">{label}</span>
        <span className="font-mono text-[11.5px] tabular-nums text-ink-secondary">{valueText}</span>
      </div>
      <input
        type="range"
        className="w-full cursor-pointer"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      {hint && <span className="mt-1 block text-[11.5px] text-ink-muted">{hint}</span>}
    </label>
  );
}

function PrivacyStatusPill({
  code,
  label,
}: {
  code: PrivacyStatusCode;
  label: string;
}): JSX.Element {
  const tone =
    code === "failed"
      ? "error"
      : code === "unavailable"
        ? "warning"
        : code === "native-requested-unverified"
          ? "accent"
          : "neutral";
  return <StatusPill tone={tone}>{label}</StatusPill>;
}

function ShortcutRow({
  label,
  desc,
  keys,
  registered,
}: {
  label: string;
  desc: string;
  keys: string;
  registered?: boolean;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div>
        <div className="flex items-center gap-2">
          <span className="text-[13.5px] font-medium text-ink-primary">{label}</span>
          {registered !== undefined && (
            <StatusPill tone={registered ? "success" : "warning"}>
              {registered ? "Active" : "Unavailable"}
            </StatusPill>
          )}
        </div>
        <div className="mt-0.5 text-[12px] text-ink-secondary">{desc}</div>
      </div>
      <Kbd>{keys}</Kbd>
    </div>
  );
}
