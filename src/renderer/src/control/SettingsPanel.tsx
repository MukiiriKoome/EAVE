import { useEffect, useId, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { APP_NAME, APP_TAGLINE } from "@shared/branding";
import { isMasterProfile, type CareerProfileUnion } from "@shared/career";
import {
  formatAllowedContextSummary,
  formatAllowedProfileSummary,
} from "@shared/contextModes";
import {
  COMMUNICATION_STYLE_LABELS,
  looksLikeSecretValue,
  normalizeUserProfile,
  PROFILE_FIELD_LIMITS,
  SESSION_CONTEXT_LIMITS,
} from "@shared/profile";
import {
  sanitizeErrorText,
  validateCustomPrompt,
  type FeedbackActionKind,
} from "@shared/feedback";
import {
  isCloudSttProvider,
  STT_DEFAULT_MODELS,
  STT_MODEL_SUGGESTIONS,
  STT_PROVIDER_CATALOG,
  type CommunicationStylePreference,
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
import {
  DEFAULT_TTS_SETTINGS,
  OPENAI_TTS_MODELS,
  OPENAI_TTS_VOICES,
  type TtsProviderId,
  type TtsStatus,
} from "@shared/tts";
import { useStore } from "../store";
import { feedback } from "../lib/feedbackService";
import { createSyntheticTestWav } from "../lib/stt";
import { ttsController, useTtsPlayback } from "../lib/ttsController";
import {
  formatProviderLabel,
  isAiReady,
  PERSONA_DESCRIPTIONS,
  PERSONA_LABELS,
} from "../lib/readiness";
import type { CareerSection } from "../career/CareerWorkspace";
import { AiProvidersPanel } from "../components/AiProvidersPanel";
import { AudioCheck } from "../components/AudioCheck";
import { SecureKeyField } from "../components/SecureKeyField";
import { WhisperSetupCard } from "../components/WhisperSetupCard";
import { HowEaveWorks } from "../components/HowEaveWorks";
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  Briefcase,
  Check,
  Cpu,
  FileText,
  ICON_STROKE,
  KeyRound,
  Keyboard,
  MessageSquare,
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
  Upload,
  UserRound,
  Volume2,
} from "../components/icons";
import {
  BannerStack,
  Button,
  Card,
  Dialog,
  Disclosure,
  FOCUS_RING,
  FieldMessage,
  Input,
  Kbd,
  Notice,
  Select,
  Switch,
  Textarea,
} from "../components/ui";

export type SettingsSection =
  // Workspace
  | "general"
  | "appearance"
  // AI
  | "ai"
  | "modes"
  // Input & Voice
  | "audio"
  | "speech"
  | "tts"
  // Context
  | "profile"
  | "session-context"
  | "saved-context"
  // Preferences
  | "behavior"
  | "privacy"
  | "shortcuts"
  // Help
  | "how-it-works";

interface NavGroup {
  label: string;
  items: { id: SettingsSection; label: string; icon: LucideIcon; needsDot?: boolean }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { id: "general", label: "General", icon: SlidersHorizontal },
      { id: "appearance", label: "Appearance", icon: Palette },
    ],
  },
  {
    label: "AI",
    items: [
      { id: "ai", label: "AI providers", icon: Cpu },
      { id: "modes", label: "Conversation modes", icon: MessageSquare },
    ],
  },
  {
    label: "Audio & Voice",
    items: [
      { id: "audio", label: "Audio devices", icon: Volume2 },
      { id: "speech", label: "Speech recognition", icon: AudioLines },
      { id: "tts", label: "Speech playback", icon: Volume2 },
    ],
  },
  {
    label: "Context",
    items: [
      { id: "profile", label: "Profile", icon: UserRound },
      { id: "session-context", label: "Session context", icon: MessageSquare },
      { id: "saved-context", label: "Saved context", icon: BookOpen },
    ],
  },
  {
    label: "Preferences",
    items: [
      { id: "behavior", label: "Assistant behaviour", icon: KeyRound },
      { id: "privacy", label: "Privacy", icon: ShieldCheck },
      { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
    ],
  },
  {
    label: "Help",
    items: [
      { id: "how-it-works", label: "How Eave works", icon: BookOpen },
    ],
  },
];

// Convert to sentence case for sidebar group labels
const GROUP_LABELS: Record<string, string> = {
  Workspace: "Workspace",
  AI: "AI",
  Input: "Input",
  Context: "Context",
  "Audio & Voice": "Audio & Voice",
  Preferences: "Preferences",
  Help: "Help",
};

const PERSONA_ORDER: PersonaId[] = [
  "interview",
  "meeting",
  "sales",
  "coding",
  "lecture",
  "custom",
];

export function SettingsPanel({
  initialSection = "ai",
  onBannerAction,
  onOpenOnboarding,
  onOpenCareer,
  onResetCareer,
  onEraseAllData,
}: {
  initialSection?: SettingsSection;
  onBannerAction?: (kind: FeedbackActionKind) => void;
  onOpenOnboarding?: () => void;
  onOpenCareer?: (opts?: { section?: CareerSection; openImport?: boolean }) => void;
  onResetCareer?: () => Promise<void>;
  onEraseAllData?: () => Promise<void>;
}): JSX.Element {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const sessionContext = useStore((s) => s.sessionContext);
  const setSessionContext = useStore((s) => s.setSessionContext);
  const clearSessionContext = useStore((s) => s.clearSessionContext);
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [sttTesting, setSttTesting] = useState(false);
  const [sttTestResult, setSttTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [savingSttConsent, setSavingSttConsent] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetCareerDialogOpen, setResetCareerDialogOpen] = useState(false);
  const [clearContextDialogOpen, setClearContextDialogOpen] = useState(false);
  const [clearProfileDialogOpen, setClearProfileDialogOpen] = useState(false);
  const [clearSessionContextDialogOpen, setClearSessionContextDialogOpen] = useState(false);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resettingCareer, setResettingCareer] = useState(false);
  const [eraseAllDialogOpen, setEraseAllDialogOpen] = useState(false);
  const [eraseAllConfirmed, setEraseAllConfirmed] = useState(false);
  const [erasingAllData, setErasingAllData] = useState(false);
  const [clearingLegacy, setClearingLegacy] = useState(false);
  const [savingCareerModes, setSavingCareerModes] = useState(false);
  const [career, setCareer] = useState<CareerProfileUnion | null>(null);
  const [platformInfo, setPlatformInfo] = useState<PlatformInfo | null>(null);
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyRuntimeStatus | null>(null);
  const [ttsStatus, setTtsStatus] = useState<TtsStatus | null>(null);
  const ttsPlayback = useTtsPlayback();

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    window.keet.app.getPlatform().then(setPlatformInfo).catch(() => undefined);
    window.keet.app.getPrivacyStatus?.().then(setPrivacyStatus).catch(() => undefined);
    const offPrivacy = window.keet.app.onPrivacyStatusChanged?.(setPrivacyStatus);
    window.keet.career?.get().then(setCareer).catch(() => undefined);
    const offCareer = window.keet.career?.onChanged(setCareer);
    window.keet.tts?.getStatus?.().then(setTtsStatus).catch(() => undefined);
    return () => {
      offPrivacy?.();
      offCareer?.();
    };
  }, []);

  useEffect(() => {
    if (section !== "tts") return;
    window.keet.tts?.getStatus?.().then(setTtsStatus).catch(() => undefined);
  }, [section, settings?.tts?.provider, settings?.apiKeyStatus?.openai?.configured, career?.contextSettings?.allowExternalAiProcessing]);

  if (!settings) return <div className="p-6 text-sm text-ink-muted">Loading settings…</div>;

  const modKey = platformInfo ? (platformInfo.platform === "darwin" ? "⌘" : "Ctrl") : "Ctrl / Cmd";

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
    setSttTestResult(null);
    const suggestions = STT_MODEL_SUGGESTIONS[provider];
    const keepModel = suggestions.includes(settings.stt.model);
    const nextModel = keepModel ? settings.stt.model : STT_DEFAULT_MODELS[provider];
    await savePatch({ stt: { provider, model: nextModel } });
  };

  const runSttTest = async (): Promise<void> => {
    if (!isCloudSttProvider(settings.stt.provider)) return;
    const activeProvider = settings.stt.provider;
    const meta = STT_PROVIDER_CATALOG[activeProvider];
    setSttTesting(true);
    setSttTestResult(null);
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const wav = createSyntheticTestWav(0.5, 16000);
      const res = await window.keet.stt.transcribe({
        provider: activeProvider,
        model: settings.stt.model || STT_DEFAULT_MODELS[activeProvider],
        language: settings.stt.language || "auto",
        wav,
        requestId: `settings-stt-test-${Date.now()}`,
      });
      const elapsedMs = Math.max(
        1,
        Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0),
      );
      if (res.cancelled) {
        setSttTestResult({ ok: false, message: "Speech test cancelled." });
      } else if (res.error) {
        setSttTestResult({ ok: false, message: res.error });
      } else {
        setSttTestResult({
          ok: true,
          message: `Connected to ${meta.shortLabel} (${settings.stt.model || STT_DEFAULT_MODELS[activeProvider]}) · ${elapsedMs} ms round-trip.`,
        });
      }
    } catch (err) {
      setSttTestResult({
        ok: false,
        message:
          sanitizeErrorText(err) ||
          `Could not reach ${meta.shortLabel} speech recognition. Check your key and connection.`,
      });
    } finally {
      setSttTesting(false);
    }
  };

  const enableExternalAiForStt = async (): Promise<void> => {
    if (!career) return;
    setSavingSttConsent(true);
    try {
      const saved = await window.keet.career.save({
        ...career,
        updatedAt: Date.now(),
        contextSettings: {
          ...career.contextSettings,
          allowExternalAiProcessing: true,
        },
      });
      setCareer(saved);
      setSttTestResult(null);
      feedback.success("External AI processing enabled", "stt:consent-enabled");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Could not update External AI preference.",
        "settings:save-failed",
      );
    } finally {
      setSavingSttConsent(false);
    }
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

  const handleResetSettings = async (): Promise<void> => {
    setResetting(true);
    try {
      const next = await window.keet.settings.reset();
      setSettings(next);
      setNotesDraft(null);
      setTestResult(null);
      setResetDialogOpen(false);
      feedback.resolveBanner("settings:save-failed");
      feedback.info("App settings reset (Career & Documents preserved)", "settings:reset");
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

  const handleResetCareerAndDocuments = async (): Promise<void> => {
    setResettingCareer(true);
    try {
      if (onResetCareer) {
        await onResetCareer();
      } else {
        await window.keet.career.reset();
        feedback.info("Career data and original documents cleared", "career:reset");
      }
      const updatedCareer = await window.keet.career.get().catch(() => null);
      if (updatedCareer) setCareer(updatedCareer);
      setResetCareerDialogOpen(false);
    } finally {
      setResettingCareer(false);
    }
  };

  const handleClearContext = async (): Promise<void> => {
    const ok = await savePatch(
      {
        context: {
          jobDescription: "",
          extraContext: "",
        },
      },
      { toast: "Saved non-career context cleared", dedupeKey: "context:cleared", tone: "info" },
    );
    if (ok) setClearContextDialogOpen(false);
  };

  const handleClearLegacyCareer = async (): Promise<void> => {
    setClearingLegacy(true);
    try {
      const next = await window.keet.settings.clearLegacyCareer();
      setSettings(next);
      feedback.info("Cleared legacy Settings career fields (Career Memory preserved)", "profile:legacy-cleared");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't clear legacy Settings career fields.",
        "settings:save-failed",
      );
    } finally {
      setClearingLegacy(false);
    }
  };

  const savedProfile = normalizeUserProfile(settings.profile);
  const activeNotes = notesDraft ?? savedProfile.notes;
  const notesDirty = notesDraft !== null && notesDraft !== savedProfile.notes;
  const notesSecretDetected = looksLikeSecretValue(activeNotes);
  const notesValidationError = notesSecretDetected
    ? "API keys and credentials cannot be stored in notes. Configure keys under AI providers instead."
    : activeNotes.trim().length > PROFILE_FIELD_LIMITS.notes
      ? `Notes exceed ${PROFILE_FIELD_LIMITS.notes.toLocaleString()} characters.`
      : null;

  const handleSaveNotes = async (): Promise<void> => {
    if (notesValidationError || !notesDirty) return;
    setSavingProfile(true);
    try {
      const normalized = normalizeUserProfile({
        ...savedProfile,
        notes: activeNotes,
      });
      const ok = await savePatch(
        { profile: { ...savedProfile, notes: normalized.notes } },
        { toast: "Personal non-career notes saved", dedupeKey: "profile:saved", tone: "success" },
      );
      if (ok) setNotesDraft(null);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleClearProfileNotes = async (): Promise<void> => {
    setSavingProfile(true);
    try {
      const ok = await savePatch(
        { profile: { ...savedProfile, communicationStyle: "default", notes: "" } },
        { toast: "Personal notes & communication style cleared", dedupeKey: "profile:cleared", tone: "info" },
      );
      if (ok) {
        setNotesDraft(null);
        setClearProfileDialogOpen(false);
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleCareerMode = async (mode: PersonaId): Promise<void> => {
    if (!career || savingCareerModes) return;
    setSavingCareerModes(true);
    try {
      const updated = await window.keet.career.save({
        ...career,
        contextSettings: {
          ...career.contextSettings,
          allowedModes: {
            ...career.contextSettings.allowedModes,
            [mode]: !career.contextSettings.allowedModes[mode],
          },
        },
      });
      setCareer(updated);
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't update Career Memory mode permission.",
        "career:mode-save-failed",
      );
    } finally {
      setSavingCareerModes(false);
    }
  };

  const hasLegacyCareerFields = Boolean(
    savedProfile.role.trim() ||
      savedProfile.background.trim() ||
      savedProfile.skills.trim() ||
      savedProfile.ongoingContext.trim() ||
      settings.context.role.trim() ||
      settings.context.resume.trim(),
  );

  const hasSessionCvSelection = Boolean(
    sessionContext.sourceCvVersionId?.trim() || sessionContext.sourceCvName?.trim(),
  );
  const hasSessionContext =
    sessionContext.focus.trim().length > 0 ||
    sessionContext.instructions.trim().length > 0 ||
    hasSessionCvSelection;

  const readiness = isAiReady(settings);
  const theme: ThemeMode = settings.appearance?.theme ?? "dark";
  const filledContextCount = [
    settings.context.jobDescription,
    settings.context.extraContext,
  ].filter((v) => v.trim().length > 0).length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg-app md:flex-row">
      {/* Compact horizontal section strip (< md) */}
      <nav
        aria-label="Settings sections mobile"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line-subtle bg-bg-subtle px-3 py-2 md:hidden"
      >
        {NAV_GROUPS.flatMap((group) =>
          group.items.map((item) => {
            const active = section === item.id;
            const needsDot = !readiness.ready && item.id === "ai";
            const Icon = item.icon;
            return (
              <Button
                key={`mobile-${item.id}`}
                type="button"
                variant="ghost"
                size="xs"
                className={`shrink-0 gap-1.5 ${active ? "bg-accent-tint text-accent-text font-medium" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setSection(item.id)}
              >
                <Icon
                  size={13}
                  strokeWidth={ICON_STROKE}
                  className={active ? "text-accent-text" : "text-ink-muted"}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
                {needsDot && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-state-warning"
                    aria-label="Needs configuration"
                  />
                )}
              </Button>
            );
          }),
        )}
      </nav>

      {/* Left Settings Sidebar (>= md) */}
      <aside className="hidden min-h-0 w-[196px] shrink-0 flex-col border-r border-line-subtle bg-bg-subtle p-2.5 md:flex lg:w-[228px] lg:p-3">
        <nav className="scroll-panel min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5" aria-label="Settings sections">
          {NAV_GROUPS.map((group, groupIndex) => (
            <div key={group.label} className="space-y-1">
              <div className="px-1 pb-0.5 font-caption1 font-medium text-ink-muted">
                {GROUP_LABELS[group.label] ?? group.label}
              </div>
              {group.items.map((item) => {
                const active = section === item.id;
                const needsDot = !readiness.ready && item.id === "ai";
                const Icon = item.icon;
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={`w-full justify-start gap-2 ${active ? "bg-accent-tint text-accent-text font-medium" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setSection(item.id)}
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
                  </Button>
                );
              })}
              {groupIndex < NAV_GROUPS.length - 1 && (
                <div className="border-t border-line-subtle my-1" />
              )}
            </div>
          ))}
        </nav>

        <div className="mt-auto border-t border-line-subtle px-1 pt-2 font-caption2 text-ink-muted">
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
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg-app">
        {onBannerAction && <BannerStack onAction={onBannerAction} />}

        <div className="scroll-panel min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-10 lg:py-7">
          <div
            key={section}
            className={`animate-entry mx-auto w-full ${
              section === "ai" || section === "how-it-works" ? "max-w-[960px]" : "max-w-[860px]"
            }`}
          >
            {section === "general" && (
              <SectionShell
                title="General"
                description={`${APP_NAME} — ${APP_TAGLINE}. Settings and encrypted API keys stay locally on your device; transcripts and saved context are sent to your selected cloud provider when used.`}
              >
                <SettingGroup title="Status & setup">
                  <div className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <div>
                      <div className="font-body-strong text-ink-primary">
                        Assistant readiness
                      </div>
                      <div className="mt-0.5 font-caption1 text-ink-secondary">{readiness.reason}</div>
                    </div>
                    <Button variant="secondary" size="md" loading={testing} onClick={() => void runTest()}>
                      Test connection
                    </Button>
                  </div>
                  {onOpenOnboarding && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-2">
                      <div>
                        <div className="font-body-strong text-ink-primary">
                          Guided setup
                        </div>
                        <div className="mt-0.5 font-caption1 text-ink-secondary">
                          Reopen the 3-step setup guide to configure your AI provider, test audio, and try a sample question.
                        </div>
                      </div>
                      <Button variant="secondary" size="sm" onClick={onOpenOnboarding}>
                        Open setup guide
                      </Button>
                    </div>
                  )}
                  {testResult && (
                    <div className="pb-2">
                      <Notice
                        tone={testResult.ok ? "success" : "error"}
                        compact
                        message={testResult.message}
                      />
                    </div>
                  )}
                </SettingGroup>

                <SettingGroup title="Data &amp; separate resets">
                  <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <div>
                      <div className="font-body-strong text-ink-primary">
                        Reset app settings
                      </div>
                      <div className="mt-0.5 font-caption1 text-ink-secondary">
                        Restores preferences, interaction behaviour, communication style, non-career notes, and API keys. Keeps your Master CV, Career Memory, and original uploaded files intact.
                      </div>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setResetDialogOpen(true)}>
                      <RotateCcw size={13} strokeWidth={ICON_STROKE} />
                      <span>Reset settings</span>
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <div>
                      <div className="font-body-strong text-ink-primary">
                        Reset Career &amp; Documents
                      </div>
                      <div className="mt-0.5 font-caption1 text-ink-secondary">
                        Permanently removes your Master Profile, Master CV, tailored CV versions, Career Memory, Interview Prep packs, and preserved originals. Keeps app preferences and API keys intact.
                      </div>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setResetCareerDialogOpen(true)}>
                      <Trash2 size={13} strokeWidth={ICON_STROKE} />
                      <span>Reset Career &amp; Documents</span>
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
                  <div className="grid grid-cols-1 gap-2.5 py-2 sm:grid-cols-3">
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
                          className={`rounded-lg border p-3 text-left transition-colors ${FOCUS_RING} ${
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
                            className={`mt-2 font-body-strong ${
                              active ? "text-accent-text" : "text-ink-primary"
                            }`}
                          >
                            {label}
                          </div>
                          <div className="mt-0.5 font-caption2 leading-snug text-ink-muted">
                            {desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </SettingGroup>

                <SettingGroup title="Floating assistant">
                  <div className="grid grid-cols-1 gap-5 py-2 sm:grid-cols-2">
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
                    description={`Allows mouse clicks to pass through the floating assistant. Press ${modKey}+Shift+C or use the tray icon to regain control.`}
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
                        <span className="inline-flex items-center gap-1.5 font-body-strong text-ink-primary">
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
                          <div className="flex items-center justify-between rounded-md border border-line-subtle bg-bg-subtle px-3 py-2 font-caption1">
                            <span className="text-ink-secondary">Floating assistant</span>
                            <PrivacyStatusPill
                              code={privacyStatus.overlay.status}
                              label={privacyStatus.overlay.label}
                            />
                          </div>
                          <div className="flex items-center justify-between rounded-md border border-line-subtle bg-bg-subtle px-3 py-2 font-caption1">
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
                    description={`Keeps your desktop clear while audio keeps running. Reopen anytime from the floating assistant, the system tray, or ${modKey}+Shift+H.`}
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
                  <div className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <div className="min-w-0 flex-1 pr-2">
                      <div className="font-body-strong text-ink-primary">
                        Quick fallback hide
                      </div>
                      <div className="mt-0.5 font-caption1 text-ink-secondary">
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
                    <div className="py-2 font-caption1 leading-relaxed text-ink-muted">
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

                <SettingGroup title="Local data & uninstall cleanup">
                  <div className="space-y-3 py-2">
                    <p className="font-caption1 leading-relaxed text-ink-secondary">
                      Eave keeps all data inside your user profile directory (<code className="font-mono text-[11px]">settings.json</code>, <code className="font-mono text-[11px]">career-profile.json</code>, <code className="font-mono text-[11px]">conversation-history.json</code>, <code className="font-mono text-[11px]">diagnostics.json</code>, and downloaded local speech models). Standard app uninstallation leaves user data behind unless you erase it first.
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-body-strong text-ink-primary">
                          Erase all local Eave data
                        </div>
                        <div className="mt-0.5 font-caption1 text-ink-secondary">
                          Permanently deletes your CVs, Career Memory, original documents, saved conversations, interview history, API keys, and settings from this computer.
                        </div>
                      </div>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => {
                          setEraseAllConfirmed(false);
                          setEraseAllDialogOpen(true);
                        }}
                      >
                        <Trash2 size={13} strokeWidth={ICON_STROKE} />
                        <span>Erase all local data</span>
                      </Button>
                    </div>
                  </div>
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

                <Disclosure
                  summary={
                    <span className="flex items-center justify-between w-full">
                      <span>Advanced voice detection</span>
                    </span>
                  }
                  className="rounded-lg border border-line-subtle bg-bg-surface"
                >
                  <div className="space-y-4 border-t border-line-subtle px-4 py-3.5">
                    <RangeField
                      label="Speech detection threshold"
                      valueText={settings.capture.vadThreshold.toFixed(3)}
                      hint="Use headphones during calls if speakers echo into your mic. Lower picks up quieter speech; higher ignores room noise."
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
                </Disclosure>
              </SectionShell>
            )}

            {section === "speech" && (() => {
              const sttProvider = settings.stt.provider;
              const sttMeta = STT_PROVIDER_CATALOG[sttProvider];
              const isCloudStt = isCloudSttProvider(sttProvider);
              const apiKeyProvider = sttMeta.apiKeyProvider;
              const sttKeyConfigured =
                !apiKeyProvider || Boolean(settings.apiKeyStatus[apiKeyProvider]?.configured);
              const externalBlocked = Boolean(
                isCloudStt && career && !career.contextSettings.allowExternalAiProcessing,
              );
              const presetModels = STT_MODEL_SUGGESTIONS[sttProvider] ?? [];
              const modelOptions: [string, string][] = presetModels.map((m) => [m, m]);
              if (settings.stt.model && !presetModels.includes(settings.stt.model)) {
                modelOptions.unshift([settings.stt.model, `${settings.stt.model} (custom)`]);
              }
              return (
                <SectionShell
                  title="Speech recognition"
                  description="Choose how Eave transcribes spoken audio in Conversation, Interview Prep, and Live Interview. Pick a fast online provider for sub-second speed, or Local Whisper for offline CPU privacy."
                >
                  <SettingGroup>
                    <div className="space-y-4 py-3.5">
                      <Field label="Transcription provider" hint={sttMeta.description}>
                        <Select
                          value={sttProvider}
                          onChange={(e) => void handleSttProviderChange(e.target.value as SttProviderId)}
                          options={[
                            ["groq", "Groq Cloud — Ultra-fast (~200 ms, free tier)"],
                            ["deepgram", "Deepgram — Ultra-fast Nova-3 (~150–300 ms)"],
                            ["fireworks", "Fireworks AI — Ultra-fast Whisper (~200 ms)"],
                            ["gemini", "Google Gemini — Fast (reuses Gemini key)"],
                            ["openai", "OpenAI Cloud — GPT-4o Transcribe / Whisper"],
                            ["local-whisper", "Local Whisper — Offline on-device (CPU, no key)"],
                          ]}
                        />
                      </Field>

                      {settings.llm.provider === "nvidia" && (
                        <Notice
                          tone="info"
                          compact
                          title="Speech is configured separately from NVIDIA NIM chat"
                          message="NVIDIA NIM's hosted chat API (integrate.api.nvidia.com/v1) handles text chat only. NVIDIA Parakeet/Nemotron ASR requires Riva gRPC or a self-hosted GPU container, so Eave uses Local Whisper or your chosen online speech provider independently."
                        />
                      )}

                      {sttProvider === "local-whisper" ? (
                        <>
                          <WhisperSetupCard settings={settings} onSettingsUpdated={setSettings} />
                          <Notice
                            tone="info"
                            compact
                            title="Need faster transcription?"
                            message="Local Whisper runs on your laptop CPU and can take several seconds per utterance. Switch to Groq, Deepgram, Fireworks AI, Google Gemini, or OpenAI above for sub-second online speed."
                          />
                        </>
                      ) : (
                        <>
                          <Field label="Speech model">
                            <Select
                              value={settings.stt.model || STT_DEFAULT_MODELS[sttProvider]}
                              onChange={(e) => void savePatch({ stt: { model: e.target.value } })}
                              options={modelOptions}
                            />
                          </Field>

                          {apiKeyProvider && (
                            <SecureKeyField
                              provider={apiKeyProvider}
                              label={sttMeta.shortLabel}
                              description={
                                sttMeta.sharedWithLlm
                                  ? `Shared with ${sttMeta.shortLabel} in AI providers — enter once and use for both speech and AI.`
                                  : `Stored encrypted locally for ${sttMeta.label} speech recognition.`
                              }
                              keyUrl={sttMeta.apiKeyUrl}
                              keyUrlLabel={sttMeta.apiKeyUrlLabel}
                              status={
                                settings.apiKeyStatus[apiKeyProvider] ?? {
                                  configured: false,
                                  hint: "",
                                }
                              }
                              keyStorageEncrypted={settings.keyStorageEncrypted}
                              onSaved={(next) => {
                                setSettings(next);
                                setSttTestResult(null);
                              }}
                            />
                          )}

                          {externalBlocked && (
                            <Notice
                              tone="warning"
                              compact
                              title="External AI processing is currently off"
                              message="Online speech recognition sends recorded audio over HTTPS. Enable External AI processing to transcribe with cloud providers, or switch to Local Whisper."
                              action={
                                <Button
                                  variant="secondary"
                                  size="xs"
                                  loading={savingSttConsent}
                                  onClick={() => void enableExternalAiForStt()}
                                >
                                  Enable External AI
                                </Button>
                              }
                            />
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-subtle bg-bg-surface px-3.5 py-2.5">
                            <p className="min-w-0 flex-1 font-caption2 leading-relaxed text-ink-muted">
                              Utterances are sent directly over HTTPS to {sttMeta.label} ({sttMeta.speedTag}).
                            </p>
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={sttTesting}
                              disabled={!sttKeyConfigured || externalBlocked}
                              onClick={() => void runSttTest()}
                            >
                              Test transcription
                            </Button>
                          </div>

                          {sttTestResult && (
                            <Notice
                              tone={sttTestResult.ok ? "success" : "error"}
                              compact
                              message={sttTestResult.message}
                            />
                          )}
                        </>
                      )}

                      <Field
                        label="Language"
                        hint={
                          sttProvider === "local-whisper" &&
                          settings.stt.model.endsWith(".en")
                            ? "English-only Whisper models always use English automatically."
                            : 'Use "auto" to detect automatically, or an ISO code like "en" or "es".'
                        }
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
              );
            })()}

            {section === "tts" && (() => {
              const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(settings.tts ?? {}) };
              const ttsTestId = "settings:tts-test";
              const testingVoice =
                ttsPlayback.activeId === ttsTestId &&
                (ttsPlayback.status === "playing" || ttsPlayback.status === "loading");
              const sampleText =
                "Hello! Eave is ready to read your Conversation answers and Interview Prep examples aloud cleanly.";
              return (
                <SectionShell
                  title="Speech playback"
                  description="Choose how Eave reads generated AI answers aloud in Conversation, Interview Prep, and Practice sessions."
                >
                  <SettingGroup title="Read-aloud controls">
                    <ToggleRow
                      label="Enable read-aloud speaker controls"
                      description="Show Play, Pause, Stop, and Replay buttons beside AI answers."
                      checked={ttsCfg.enabled}
                      onChange={(v) => {
                        if (!v) ttsController.stop();
                        void savePatch({ tts: { enabled: v } });
                      }}
                    />
                    {ttsCfg.enabled && (
                      <ToggleRow
                        label="Automatically read Conversation answers aloud"
                        description="Off by default. When enabled, Eave begins speaking completed Conversation responses automatically."
                        checked={ttsCfg.autoRead}
                        onChange={(v) => void savePatch({ tts: { autoRead: v } })}
                      />
                    )}
                  </SettingGroup>

                  <SettingGroup title="Voice engine">
                    <div className="space-y-4 py-3.5">
                      <Field label="Speech synthesis provider">
                        <Select
                          value={ttsCfg.provider}
                          onChange={(e) => {
                            ttsController.stop();
                            const nextProvider = e.target.value as TtsProviderId;
                            void savePatch({
                              tts: {
                                provider: nextProvider,
                                voice: nextProvider === "openai" ? "alloy" : "",
                              },
                            });
                          }}
                          options={[
                            ["system", "System speech (Local, offline, built-in OS voice)"],
                            ["openai", "OpenAI Cloud TTS (Natural voice via API key)"],
                          ]}
                        />
                      </Field>

                      {ttsStatus && (
                        <Notice
                          tone={ttsStatus.ready ? "success" : "warning"}
                          compact
                          title={
                            ttsCfg.provider === "system"
                              ? ttsStatus.systemBackendLabel
                              : "OpenAI Cloud Speech"
                          }
                          message={ttsStatus.detail}
                        />
                      )}

                      {settings.llm.provider === "nvidia" && (
                        <Notice
                          tone="info"
                          compact
                          title="Text-to-speech runs independently of NVIDIA NIM"
                          message="NVIDIA Magpie TTS requires a self-hosted GPU NIM container or Riva gRPC function. Use built-in local System speech (offline) or OpenAI Cloud TTS here."
                        />
                      )}

                      {ttsCfg.provider === "system" ? (
                        <Field
                          label="System voice"
                          hint="Optional OS voice selection. Leave Default for your system's primary voice."
                        >
                          <Select
                            value={ttsCfg.voice}
                            onChange={(e) => void savePatch({ tts: { voice: e.target.value } })}
                            options={[
                              ["", "System default voice"],
                              ...(ttsStatus?.systemVoices ?? []).map((v): [string, string] => [
                                v.id,
                                v.label,
                              ]),
                            ]}
                          />
                        </Field>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <Field label="OpenAI voice">
                              <Select
                                value={ttsCfg.voice || "alloy"}
                                onChange={(e) => void savePatch({ tts: { voice: e.target.value } })}
                                options={OPENAI_TTS_VOICES.map((v): [string, string] => [
                                  v.id,
                                  v.label,
                                ])}
                              />
                            </Field>
                            <Field label="Cloud TTS model">
                              <Select
                                value={ttsCfg.model || "tts-1"}
                                onChange={(e) => void savePatch({ tts: { model: e.target.value } })}
                                options={OPENAI_TTS_MODELS.map((m): [string, string] => [m, m])}
                              />
                            </Field>
                          </div>
                          <Notice
                            tone={ttsStatus?.ready ? "info" : "warning"}
                            compact
                            title="External audio synthesis disclosure"
                            message="OpenAI Cloud TTS sends the text of responses you choose to read aloud to OpenAI (api.openai.com) using your saved API key."
                            action={
                              !settings.apiKeyStatus.openai?.configured ? (
                                <Button variant="secondary" size="xs" onClick={() => setSection("ai")}>
                                  Add OpenAI key
                                </Button>
                              ) : undefined
                            }
                          />
                        </>
                      )}

                      <RangeField
                        label="Speaking speed"
                        valueText={`${(ttsCfg.rate || 1.0).toFixed(2)}×`}
                        min={0.75}
                        max={1.5}
                        step={0.05}
                        value={ttsCfg.rate || 1.0}
                        onChange={(v) => void savePatch({ tts: { rate: v } })}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="font-caption1 text-ink-secondary">
                          Verify spoken output on your speakers or headphones.
                        </span>
                        <Button
                          variant={testingVoice ? "secondary" : "primary"}
                          size="sm"
                          disabled={!ttsCfg.enabled}
                          onClick={() => {
                            if (testingVoice) {
                              ttsController.stop();
                            } else {
                              void ttsController.play(ttsTestId, sampleText, settings);
                            }
                          }}
                        >
                          <Volume2 size={13} strokeWidth={ICON_STROKE} />
                          <span>{testingVoice ? "Stop voice test" : "Test voice"}</span>
                        </Button>
                      </div>

                      {ttsPlayback.activeId === ttsTestId && ttsPlayback.error && (
                        <Notice tone="error" compact message={ttsPlayback.error} />
                      )}
                    </div>
                  </SettingGroup>
                </SectionShell>
              );
            })()}

            {section === "ai" && (
              <AiProvidersPanel
                settings={settings}
                onSettingsUpdated={setSettings}
                savePatch={savePatch}
              />
            )}

            {section === "modes" && (
              <SectionShell
                title="Conversation modes"
                description="Choose how Eave shapes system instructions, tone, and structure per conversation type, and inspect Career Memory permissions in one place."
              >
                {career && !career.contextSettings.enabled && (
                  <Notice
                    tone="warning"
                    compact
                    title="Career Memory injection is turned off globally"
                    message="Your Master CV and verified Career Memory will not enter any conversation mode until you enable Career Memory."
                    action={
                      onOpenCareer && (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => onOpenCareer({ section: "career-memory" })}
                        >
                          Manage in Career Memory
                        </Button>
                      )
                    }
                  />
                )}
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
                    const profileUsed = formatAllowedProfileSummary(id);
                    const contextUsed = formatAllowedContextSummary(id);
                    const globalCareerEnabled = career ? career.contextSettings.enabled : false;
                    const modeCareerAllowed = career ? career.contextSettings.allowedModes[id] : false;
                    const effectiveCareerActive = globalCareerEnabled && modeCareerAllowed;
                    return (
                      <div
                        key={id}
                        className={`flex flex-col rounded-lg border p-3 text-left transition-colors ${
                          active
                            ? "border-accent bg-accent-tint"
                            : "border-line-subtle bg-bg-surface hover:border-line hover:bg-bg-elevated"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void savePatch({ context: { persona: id } })}
                          className={`flex w-full flex-col items-start text-left rounded ${FOCUS_RING}`}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 font-title3 text-ink-primary">
                              <Icon size={15} strokeWidth={ICON_STROKE} className="text-accent-text" />
                              {PERSONA_LABELS[id]}
                            </span>
                            {active && (
                              <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 font-caption1 leading-relaxed text-ink-secondary">
                            {PERSONA_DESCRIPTIONS[id]}
                          </p>
                          <div className="mt-2.5 space-y-1 font-caption2 text-ink-muted">
                            <div>
                              <span className="font-medium text-ink-secondary">Output:</span> {m.output}
                            </div>
                            <div>
                              <span className="font-medium text-ink-secondary">Example:</span> {m.example}
                            </div>
                            <div>
                              <span className="font-medium text-ink-secondary">Settings prefs:</span> {profileUsed}
                            </div>
                            <div>
                              <span className="font-medium text-ink-secondary">Saved context:</span> {contextUsed}
                            </div>
                          </div>
                        </button>
                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line-subtle pt-2 font-caption2">
                          <span
                            className={
                              effectiveCareerActive ? "text-state-success font-medium" : "text-ink-muted"
                            }
                          >
                            Career Memory:{" "}
                            {!career
                              ? "Loading…"
                              : !globalCareerEnabled
                                ? "Off globally"
                                : modeCareerAllowed
                                  ? "Permitted"
                                  : "Excluded"}
                          </span>
                          {career && (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={effectiveCareerActive}
                              aria-label={`Allow Career Memory in ${PERSONA_LABELS[id]} mode`}
                              disabled={!globalCareerEnabled || savingCareerModes}
                              onClick={() => void handleToggleCareerMode(id)}
                              className={`rounded px-2 py-0.5 font-caption2 font-medium border transition-colors ${FOCUS_RING} ${
                                !globalCareerEnabled
                                  ? "border-line-subtle bg-bg-subtle text-ink-muted opacity-60 cursor-not-allowed"
                                  : modeCareerAllowed
                                    ? "border-state-success-border bg-state-success-soft text-state-success hover:opacity-90"
                                    : "border-line bg-bg-subtle text-ink-secondary hover:text-ink-primary"
                              }`}
                            >
                              {modeCareerAllowed ? "Allowed" : "Restricted"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {onOpenCareer && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 font-caption1 text-ink-secondary">
                    <span>
                      Career Memory permissions sync directly with{" "}
                      <strong className="text-ink-primary">Career → Career Memory</strong> (single source of truth).
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => onOpenCareer({ section: "career-memory" })}
                    >
                      Open Career Memory
                    </Button>
                  </div>
                )}
                {settings.context.persona === "custom" && (
                  <div className="pt-2">
                    <Field
                      label="Custom system instructions"
                      hint="Replaces the built-in mode instructions whenever Custom mode is active."
                      warning={validateCustomPrompt(
                        settings.context.persona,
                        settings.context.customSystemPrompt,
                      )}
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
              </SectionShell>
            )}

            {section === "behavior" && (
              <SectionShell
                title="Assistant behaviour"
                description="Control when Eave responds automatically and how suggested answers are structured."
              >
                <SettingGroup>
                  <div className="py-2">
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
                  <ToggleRow
                    label="Save general conversation history on this device"
                    description="Keeps non-interview meeting, lecture, sales, and coding chats across restarts. Live Interview and Practice sessions are managed separately."
                    checked={settings.behavior.retainConversationHistory !== false}
                    onChange={(v) => {
                      void savePatch({ behavior: { retainConversationHistory: v } });
                      if (!v) {
                        void window.keet.conversation?.clear().catch(() => undefined);
                      }
                    }}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <p className="font-caption2 text-ink-muted">
                      Stored locally only; API keys and secret patterns are automatically redacted before saving.
                    </p>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        void window.keet.conversation
                          ?.clear()
                          .then(() => {
                            const cur = useStore.getState();
                            if (
                              cur.settings?.context.persona !== "interview" &&
                              !cur.activeInterviewSession &&
                              !cur.sessionContext.liveInterviewContext?.locked
                            ) {
                              cur.clearConversation();
                            }
                            feedback.success(
                              "Saved general conversation history cleared",
                              "conversation:saved-cleared",
                            );
                          })
                          .catch((err) => {
                            feedback.error(
                              sanitizeErrorText(err) || "Couldn't clear saved conversation history.",
                              "conversation:clear-failed",
                            );
                          });
                      }}
                    >
                      Clear saved conversation
                    </Button>
                  </div>
                </SettingGroup>
              </SectionShell>
            )}

            {section === "profile" && (
              <SectionShell
                title="Career Profile & Personal Preferences"
                description="Your CV, work history, skills, and documents are managed in CV Studio and Career Memory. Settings stores only how Eave communicates and optional non-career notes."
              >
                {/* Canonical Career Source-of-Truth Summary Card */}
                {(() => {
                  const isMaster = career && isMasterProfile(career);
                  const drafts = career
                    ? isMaster
                      ? career.cvDrafts.filter((v) => v.status !== "archived")
                      : career.resumeVersions.filter((v) => v.status !== "archived")
                    : [];
                  const hasMasterCv = drafts.some(
                    (d) => d.kind === "master" && d.contentMarkdown.trim().length > 0,
                  );
                  const tailoredCount = drafts.filter((d) => d.kind !== "master").length;
                  const confirmedExpCount = career
                    ? career.experience.filter((e) => e.provenance.verification !== "ai-suggested").length
                    : 0;
                  const confirmedSkillCount = career
                    ? career.skills.filter((s) => s.provenance.verification !== "ai-suggested").length
                    : 0;
                  const pendingReviewCount = career
                    ? (career.pendingSuggestions?.length ?? 0) +
                      career.experience.filter((e) => e.provenance.verification === "ai-suggested").length +
                      career.skills.filter((s) => s.provenance.verification === "ai-suggested").length +
                      career.summaries.filter((s) => s.provenance.verification === "ai-suggested").length +
                      career.education.filter((ed) => ed.provenance.verification === "ai-suggested").length +
                      career.certifications.filter((c) => c.provenance.verification === "ai-suggested").length +
                      career.projects.filter((p) => p.provenance.verification === "ai-suggested").length +
                      career.languages.filter(
                        (l) => typeof l !== "string" && l.provenance.verification === "ai-suggested",
                      ).length
                    : 0;
                  const originalsCount = career?.sourceDocuments.length ?? 0;

                  return (
                    <SettingGroup title="Canonical Career Source of Truth · Managed in CV Studio">
                      <div className="py-2">
                        <Card variant="borderless" className="p-4 space-y-3.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Briefcase size={15} strokeWidth={ICON_STROKE} className="text-accent-text shrink-0" aria-hidden="true" />
                                <span className="font-title3 text-ink-primary truncate">
                                  {career?.identity.fullName || career?.identity.headline || "Career profile not set up yet"}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 font-caption2 font-medium border ${
                                    hasMasterCv
                                      ? "border-state-success-border bg-state-success-soft text-state-success"
                                      : "border-line-subtle bg-bg-subtle text-ink-secondary"
                                  }`}
                                >
                                  {hasMasterCv ? "Master CV ready" : "No Master CV yet"}
                                </span>
                              </div>
                              {career?.identity.fullName && career.identity.headline && (
                                <p className="font-caption1 text-ink-secondary">
                                  {career.identity.headline}
                                  {career.identity.location ? ` · ${career.identity.location}` : ""}
                                </p>
                              )}
                              <p className="font-caption1 text-ink-muted">
                                {confirmedExpCount} confirmed role{confirmedExpCount === 1 ? "" : "s"} ·{" "}
                                {confirmedSkillCount} confirmed skill{confirmedSkillCount === 1 ? "" : "s"} ·{" "}
                                {tailoredCount} tailored CV version{tailoredCount === 1 ? "" : "s"} ·{" "}
                                {originalsCount} original document{originalsCount === 1 ? "" : "s"}
                                {pendingReviewCount > 0 ? ` · ${pendingReviewCount} awaiting review` : ""}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {onOpenCareer && (
                              <>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => onOpenCareer({ section: "cv", openImport: true })}
                                >
                                  <Upload size={13} strokeWidth={ICON_STROKE} />
                                  <span>Import CV in CV Studio</span>
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => onOpenCareer({ section: "cv" })}
                                >
                                  <FileText size={13} strokeWidth={ICON_STROKE} />
                                  <span>Open CV Studio</span>
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => onOpenCareer({ section: "career-memory" })}
                                >
                                  <Sparkles size={13} strokeWidth={ICON_STROKE} />
                                  <span>
                                    Review Career Memory
                                    {pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ""}
                                  </span>
                                </Button>
                              </>
                            )}
                          </div>
                        </Card>
                      </div>
                    </SettingGroup>
                  );
                })()}

                {/* Legacy Settings Career Data Notice (only if older settings.json still holds legacy career fields) */}
                {hasLegacyCareerFields && (
                  <SettingGroup title="Legacy Settings Career Data · Migrated">
                    <div className="py-2 space-y-2.5">
                      <Notice
                        tone="info"
                        compact
                        title="Older Settings career text detected"
                        message={
                          career && isMasterProfile(career) && career.legacySettingsMigration
                            ? `Additive migration checked your older Settings fields (${career.legacySettingsMigration.migratedCount} migrated cleanly, ${career.legacySettingsMigration.reviewCount} queued for review, ${career.legacySettingsMigration.skippedCount} skipped without overwriting). Legacy Settings fields are no longer injected into AI prompts.`
                            : "Older career text was found in Settings. Eave only injects verified Career Memory and Master CV records into AI prompts now."
                        }
                        action={
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onOpenCareer && (
                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => onOpenCareer({ section: "career-memory" })}
                              >
                                Review in Career Memory
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="xs"
                              loading={clearingLegacy}
                              onClick={() => void handleClearLegacyCareer()}
                            >
                              Clear legacy copy
                            </Button>
                          </div>
                        }
                      />
                    </div>
                  </SettingGroup>
                )}

                {/* Settings-owned Non-Career Communication Style & Personal Notes */}
                <SettingGroup
                  title="Interaction & non-career preferences"
                  action={
                    (savedProfile.communicationStyle !== "default" ||
                      savedProfile.notes.trim().length > 0 ||
                      notesDirty) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-ink-muted hover:text-state-error"
                        onClick={() => setClearProfileDialogOpen(true)}
                      >
                        <Trash2 size={12} strokeWidth={ICON_STROKE} />
                        <span>Clear preferences</span>
                      </Button>
                    )
                  }
                >
                  <div className="space-y-4 py-2">
                    <Field
                      label="Communication style"
                      hint="Shapes Eave's spoken tone and phrasing alongside your conversation mode. Response length lives under Assistant behaviour."
                    >
                      <Select
                        value={savedProfile.communicationStyle}
                        onChange={(e) =>
                          void savePatch(
                            {
                              profile: {
                                ...savedProfile,
                                communicationStyle: e.target.value as CommunicationStylePreference,
                              },
                            },
                            { toast: "Communication style updated", dedupeKey: "profile:style", tone: "success" },
                          )
                        }
                        options={Object.entries(COMMUNICATION_STYLE_LABELS) as [
                          CommunicationStylePreference,
                          string,
                        ][]}
                      />
                    </Field>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-body-strong text-ink-primary">
                          Personal non-career notes
                        </span>
                        {activeNotes.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setNotesDraft("")}
                            className="font-caption2 text-ink-muted hover:text-ink-primary"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <Textarea
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={PROFILE_FIELD_LIMITS.notes}
                        rows={3}
                        value={activeNotes}
                        onChange={(e) => setNotesDraft(e.target.value)}
                        placeholder="General preferences or personal reminders (not CV facts, e.g. 'Use metric units' or 'Define jargon simply in meetings')…"
                      />
                      <span className="block font-caption2 text-ink-muted">
                        Kept separate from CV Studio and excluded from the floating overlay.
                      </span>
                    </div>

                    {notesValidationError && (
                      <FieldMessage tone="error" message={notesValidationError} />
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-2">
                      <span className="font-caption2 text-ink-muted">
                        {activeNotes.trim().length.toLocaleString()} /{" "}
                        {PROFILE_FIELD_LIMITS.notes.toLocaleString()} chars ·{" "}
                        {notesDirty ? "Unsaved changes" : "Saved locally"}
                      </span>
                      <div className="flex items-center gap-2">
                        {notesDirty && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={savingProfile}
                            onClick={() => setNotesDraft(null)}
                          >
                            Discard
                          </Button>
                        )}
                        <Button
                          variant="primary"
                          size="sm"
                          loading={savingProfile}
                          disabled={!notesDirty || Boolean(notesValidationError)}
                          onClick={() => void handleSaveNotes()}
                        >
                          Save notes
                        </Button>
                      </div>
                    </div>
                  </div>
                </SettingGroup>
              </SectionShell>
            )}

            {section === "session-context" && (
              <SectionShell
                title="Session context"
                description="Temporary details for your current conversation only. Cleared automatically when you end or start a new session, or restart the app."
              >
                <SettingGroup
                  title="Current session · Temporary"
                  action={
                    hasSessionContext ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-ink-muted hover:text-state-error"
                        onClick={() => setClearSessionContextDialogOpen(true)}
                      >
                        <Trash2 size={12} strokeWidth={ICON_STROKE} />
                        <span>Clear session</span>
                      </Button>
                    ) : undefined
                  }
                >
                  <div className="space-y-3.5 py-2">
                    <Notice
                      tone="info"
                      compact
                      message="Applies only to your active conversation and clears automatically on End/New session or app restart. Never saved into permanent CV Studio or Settings files."
                    />

                    {/* Active CV selection parity with LivePanel */}
                    {(() => {
                      const activeDrafts = career
                        ? (isMasterProfile(career)
                            ? career.cvDrafts
                            : career.resumeVersions
                          ).filter((v) => v.status !== "archived")
                        : [];
                      const matchedSessionDraft = hasSessionCvSelection
                        ? activeDrafts.find(
                            (d) =>
                              d.id === sessionContext.sourceCvVersionId ||
                              (sessionContext.sourceCvVersionId === "master" &&
                                d.kind === "master"),
                          )
                        : undefined;
                      const staleSelection = Boolean(
                        hasSessionCvSelection && career && !matchedSessionDraft,
                      );

                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="font-caption2 font-medium text-ink-muted">
                              Active CV version for this session
                            </div>
                            <div
                              className={`mt-0.5 font-body-strong truncate ${
                                staleSelection ? "text-state-warning" : "text-ink-primary"
                              }`}
                            >
                              {staleSelection
                                ? `${sessionContext.sourceCvName || "Previously selected CV"} is no longer active`
                                : matchedSessionDraft
                                  ? matchedSessionDraft.name
                                  : activeDrafts.length === 0
                                    ? "No CV added yet"
                                    : "Default (Career Memory relevance matching)"}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {hasSessionCvSelection && (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() =>
                                  setSessionContext({
                                    sourceCvVersionId: "",
                                    sourceCvName: "",
                                    sourcePrepId: "",
                                  })
                                }
                              >
                                Clear CV link
                              </Button>
                            )}
                            {onOpenCareer && (
                              <Button
                                variant={activeDrafts.length === 0 ? "primary" : "secondary"}
                                size="xs"
                                onClick={() =>
                                  onOpenCareer({
                                    section: "cv",
                                    openImport: activeDrafts.length === 0,
                                  })
                                }
                              >
                                <span>
                                  {activeDrafts.length === 0
                                    ? "Add your CV"
                                    : "Choose CV in CV Studio"}
                                </span>
                                <ArrowRight size={12} strokeWidth={ICON_STROKE} />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-body-strong text-ink-primary">
                          Session focus or agenda
                        </span>
                        {sessionContext.focus.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSessionContext({ focus: "" })}
                            className="px-space-2 py-0.5 font-caption2 text-ink-muted hover:text-ink-primary rounded transition-colors"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <Textarea
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={SESSION_CONTEXT_LIMITS.focus}
                        rows={2}
                        value={sessionContext.focus}
                        onChange={(e) => setSessionContext({ focus: e.target.value })}
                        placeholder="Temporary job post excerpt, meeting agenda, or problem statement for this call only…"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-body-strong text-ink-primary">
                          Session-specific instructions
                        </span>
                        {sessionContext.instructions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSessionContext({ instructions: "" })}
                            className="px-space-2 py-0.5 font-caption2 text-ink-muted hover:text-ink-primary rounded transition-colors"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <Textarea
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={SESSION_CONTEXT_LIMITS.instructions}
                        rows={2}
                        value={sessionContext.instructions}
                        onChange={(e) => setSessionContext({ instructions: e.target.value })}
                        placeholder="One-off constraints or emphasis for this conversation only…"
                      />
                    </div>
                  </div>
                </SettingGroup>
              </SectionShell>
            )}

            {section === "saved-context" && (
              <SectionShell
                title="Saved context notes"
                description="Reusable non-career background for Meetings, Sales calls, Lectures, or persistent briefs. For role-tailored CVs and interviews, use CV Studio or Session context."
              >
                <Disclosure
                  summary={
                    <span>
                      Saved context notes{filledContextCount > 0 ? ` · ${filledContextCount} active` : ""}
                    </span>
                  }
                  defaultOpen={filledContextCount > 0}
                  className="rounded-lg bg-bg-surface"
                >
                  <div className="space-y-3.5 border-t border-line-subtle px-4 py-2">
                    <Notice
                      tone="info"
                      compact
                      message="Everything below stays local and applies across sessions until cleared. For single-call agendas or target job interviews, prefer temporary Session context or tailored versions in CV Studio."
                      action={
                        filledContextCount > 0 ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-ink-muted hover:text-state-error"
                            onClick={() => setClearContextDialogOpen(true)}
                          >
                            <Trash2 size={12} strokeWidth={ICON_STROKE} />
                            <span>Clear context</span>
                          </Button>
                        ) : undefined
                      }
                    />
                    <Field
                      label="Default call brief or persistent project context"
                      hint="Sent in Interview, Coding, and Custom modes; ignored in Meeting, Sales, and Lecture."
                    >
                      <DebouncedTextArea
                        value={settings.context.jobDescription}
                        onCommit={(v) => void savePatch({ context: { jobDescription: v } })}
                        rows={3}
                        placeholder="Persistent project brief or recurring role context…"
                      />
                    </Field>
                    <Field
                      label="General non-career notes (Meeting, Sales, Lecture)"
                      hint="Useful for recurring terminology, company product positioning, or study topic notes."
                    >
                      <DebouncedTextArea
                        value={settings.context.extraContext}
                        onCommit={(v) => void savePatch({ context: { extraContext: v } })}
                        rows={2}
                        placeholder="Product positioning, recurring client notes, or course topic context…"
                      />
                    </Field>
                    {(settings.context.role.trim() || settings.context.resume.trim()) && (
                      <Notice
                        tone="warning"
                        compact
                        title="Legacy role/resume strings still saved on disk"
                        message="These older fields are superseded by Career Memory & CV Studio and are no longer injected into AI prompts."
                        action={
                          <Button
                            variant="ghost"
                            size="xs"
                            loading={clearingLegacy}
                            onClick={() => void handleClearLegacyCareer()}
                          >
                            Clear legacy copy
                          </Button>
                        }
                      />
                    )}
                  </div>
                </Disclosure>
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
                    keys={`${modKey} + \\`}
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "toggleOverlay")?.registered
                    }
                  />
                  <ShortcutRow
                    label="Answer now"
                    desc="Immediately draft an answer for the latest remark"
                    keys={`${modKey} + Enter`}
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "answerNow")?.registered
                    }
                  />
                  <ShortcutRow
                    label="Toggle click-through"
                    desc="Enable or disable overlay click-through to regain window control"
                    keys={`${modKey} + Shift + C`}
                    registered={
                      privacyStatus?.shortcuts.find((s) => s.id === "toggleClickThrough")
                        ?.registered
                    }
                  />
                  <ShortcutRow
                    label="Hide / restore all windows"
                    desc="Instantly hide both Eave windows without stopping audio"
                    keys={`${modKey} + Shift + H`}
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

      {/* Confirmation dialog for clearing non-career preferences */}
      <Dialog
        open={clearProfileDialogOpen}
        onClose={() => setClearProfileDialogOpen(false)}
        title="Clear personal preferences & notes?"
        description="This clears your communication style preference and personal non-career notes. Your Master CV, Career Memory, original documents, and API keys stay intact."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setClearProfileDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={savingProfile}
              onClick={() => void handleClearProfileNotes()}
            >
              Clear preferences
            </Button>
          </>
        }
      />

      {/* Confirmation dialog for clearing saved personal context */}
      <Dialog
        open={clearContextDialogOpen}
        onClose={() => setClearContextDialogOpen(false)}
        title="Clear saved context notes?"
        description="This removes your saved persistent brief and additional non-career notes. Your Master CV, Career Memory, and API keys stay intact."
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

      {/* Confirmation dialog for resetting app settings ONLY */}
      <Dialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        title="Reset app settings?"
        description={
          settings.keyStorageEncrypted === false
            ? "This restores Eave application preferences and removes saved API keys from local storage. Your Master CV, Career Memory, Interview Prep history, and original documents are NOT deleted."
            : "This restores Eave application preferences and removes saved API keys from encrypted storage. Your Master CV, Career Memory, Interview Prep history, and original documents are NOT deleted."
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
              onClick={() => void handleResetSettings()}
            >
              Reset app settings
            </Button>
          </>
        }
      />

      {/* Confirmation dialog for resetting Career & Documents ONLY */}
      <Dialog
        open={resetCareerDialogOpen}
        onClose={() => setResetCareerDialogOpen(false)}
        title="Reset Career & Documents?"
        description="This permanently removes your Master Profile, Master CV, tailored CV versions, Career Memory, Interview Prep packs, and preserved original uploaded documents. Your app settings and API keys stay intact."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setResetCareerDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={resettingCareer}
              onClick={() => void handleResetCareerAndDocuments()}
            >
              Reset Career &amp; Documents
            </Button>
          </>
        }
      />

      {/* Confirmation dialog for clearing session context */}
      <Dialog
        open={clearSessionContextDialogOpen}
        onClose={() => setClearSessionContextDialogOpen(false)}
        title="Clear session context?"
        description="This removes your session focus and session-specific instructions for the current conversation. Your persistent profile, saved context, and API keys stay intact."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setClearSessionContextDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setClearSessionContextDialogOpen(false);
                clearSessionContext();
              }}
            >
              Clear session context
            </Button>
          </>
        }
      />

      {/* Two-step confirmation dialog for erasing ALL local Eave data */}
      <Dialog
        open={eraseAllDialogOpen}
        onClose={() => {
          if (!erasingAllData) setEraseAllDialogOpen(false);
        }}
        title="Erase all local Eave data?"
        description="This permanently removes every local file Eave created on this device: CVs, Career Memory, original documents, interview history, saved conversations, diagnostics, settings, and API keys. This cannot be undone."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              disabled={erasingAllData}
              onClick={() => setEraseAllDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={!eraseAllConfirmed}
              loading={erasingAllData}
              onClick={() => {
                setErasingAllData(true);
                const runErase = onEraseAllData
                  ? onEraseAllData()
                  : window.keet.app.eraseAllData().then((fresh) => {
                      setSettings(fresh);
                      feedback.success("All local Eave data erased from this device", "app:erased-all");
                    });
                void runErase
                  .then(() => {
                    setEraseAllDialogOpen(false);
                    setEraseAllConfirmed(false);
                  })
                  .finally(() => setErasingAllData(false));
              }}
            >
              Erase everything now
            </Button>
          </>
        }
      >
        <label className="flex items-start gap-2 rounded-md border border-line-subtle bg-bg-subtle p-3 font-caption1 text-ink-primary cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={eraseAllConfirmed}
            onChange={(e) => setEraseAllConfirmed(e.target.checked)}
          />
          <span>
            I understand this permanently deletes all CVs, original files, conversations, interview sessions, API keys, and settings from this computer.
          </span>
        </label>
      </Dialog>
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
        <h2 className="font-title2 text-ink-primary">{title}</h2>
        <p className="mt-1 font-body text-ink-secondary">{description}</p>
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
          {title ? <h2 className="font-caption1 text-ink-muted">{title}</h2> : <span />}
          {action}
        </div>
      )}
      <div className="divide-y divide-line-subtle">{children}</div>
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
      <span className="mb-1.5 block font-body-strong text-ink-primary">{label}</span>
      {children}
      {error ? (
        <FieldMessage tone="error" message={error} />
      ) : warning ? (
        <FieldMessage tone="warning" message={warning} />
      ) : (
        hint && <span className="mt-1 block font-caption2 text-ink-muted">{hint}</span>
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
  const switchId = useId();
  const descId = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
        <div className="font-body-strong text-ink-primary">{label}</div>
        {description && (
          <div id={descId} className="mt-0.5 font-caption1 leading-snug text-ink-secondary">{description}</div>
        )}
      </label>
      <Switch
        id={switchId}
        checked={checked}
        onChange={onChange}
        label={label}
        hideLabel
        describedBy={description ? descId : undefined}
      />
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
      <div className="mb-1.5 flex items-center justify-between font-caption1">
        <span className="font-medium text-ink-primary">{label}</span>
        <span className="font-mono tabular-nums text-ink-secondary">{valueText}</span>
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
      {hint && <span className="mt-1 block font-caption2 text-ink-muted">{hint}</span>}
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
  const dotColor =
    tone === "error"
      ? "bg-state-error"
      : tone === "warning"
      ? "bg-state-warning"
      : tone === "accent"
      ? "bg-accent"
      : "bg-ink-muted";
  return (
    <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
      {label}
    </span>
  );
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
    <div className="flex items-center justify-between gap-4 py-2">
      <div>
        <div className="flex items-center gap-2">
          <span className="font-body-strong text-ink-primary">{label}</span>
          {registered !== undefined && (
            <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  registered ? "bg-state-success" : "bg-state-warning"
                }`}
                aria-hidden="true"
              />
              {registered ? "Active" : "Unavailable"}
            </span>
          )}
        </div>
        <div className="mt-0.5 font-caption1 text-ink-secondary">{desc}</div>
      </div>
      <Kbd ariaLabel={keys}>{keys}</Kbd>
    </div>
  );
}
