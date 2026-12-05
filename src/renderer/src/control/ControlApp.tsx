import { useCallback, useEffect, useRef, useState } from "react";
import { APP_NAME } from "@shared/branding";
import type { PersonaId } from "@shared/types";
import {
  formatAudioFeedback,
  sanitizeErrorText,
  type FeedbackActionKind,
} from "@shared/feedback";
import { useStore } from "../store";
import { Pipeline, type AnswerOptions } from "../lib/pipeline";
import { feedback } from "../lib/feedbackService";
import {
  formatProviderLabel,
  isAiReady,
  PERSONA_DESCRIPTIONS,
  PERSONA_LABELS,
} from "../lib/readiness";
import { EaveBrandTile, EaveMark, useApplyTheme } from "../components/EaveBrand";
import {
  ArrowLeft,
  Briefcase,
  Check,
  ChevronDown,
  ICON_STROKE,
  Mic,
  MODE_ICONS,
  PictureInPicture2,
  SlidersHorizontal,
  Square,
  ShieldCheck,
} from "../components/icons";
import { SetupPopover } from "../components/SetupPopover";
import { OnboardingModal } from "../components/OnboardingModal";
import {
  Button,
  FOCUS_RING,
  IconButton,
  Popover,
  ToastViewport,
  Tooltip,
} from "../components/ui";
import { CareerWorkspace } from "../career/CareerWorkspace";
import { LivePanel } from "./LivePanel";
import { SettingsPanel, type SettingsSection } from "./SettingsPanel";

type View = "session" | "career" | "settings";

const MODE_ORDER: PersonaId[] = [
  "interview",
  "meeting",
  "sales",
  "coding",
  "lecture",
  "custom",
];

/** Leaf component so high-frequency audio levels never re-render the full app tree. */
function LiveAcousticBars(): JSX.Element {
  const micLevel = useStore((s) => s.micLevel);
  const systemLevel = useStore((s) => s.systemLevel);
  const active = Math.min(1, Math.max(micLevel, systemLevel) * 9);
  const s1 = Math.max(0.28, active);
  const s2 = Math.max(0.45, active * 0.85);
  const s3 = Math.max(0.22, active * 0.65);

  return (
    <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
      <span
        className="h-full w-[2px] origin-bottom rounded-full bg-state-success transition-transform duration-100"
        style={{ transform: `scaleY(${s1})` }}
      />
      <span
        className="h-full w-[2px] origin-bottom rounded-full bg-state-success transition-transform duration-100"
        style={{ transform: `scaleY(${s2})` }}
      />
      <span
        className="h-full w-[2px] origin-bottom rounded-full bg-state-success transition-transform duration-100"
        style={{ transform: `scaleY(${s3})` }}
      />
    </span>
  );
}

export function ControlApp(): JSX.Element {
  const settings = useStore((s) => s.settings);
  const listening = useStore((s) => s.listening);
  const transcribing = useStore((s) => s.transcribing);
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);
  const micCheck = useStore((s) => s.micCheck);
  const systemCheck = useStore((s) => s.systemCheck);
  const setSettings = useStore((s) => s.setSettings);
  const setListening = useStore((s) => s.setListening);
  const setStatus = useStore((s) => s.setStatus);
  const setError = useStore((s) => s.setError);

  const [view, setView] = useState<View>("session");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("ai");
  const [starting, setStarting] = useState(false);
  const [lastFocus, setLastFocus] = useState<string>("");
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);

  useEffect(() => {
    if (!settings) return;
    if (
      !settings.onboarding?.completed &&
      !settings.onboarding?.skipped &&
      !isAiReady(settings).ready
    ) {
      setOnboardingOpen(true);
    }
  }, [settings]);
  const pipelineRef = useRef<Pipeline | null>(null);

  const openSettings = useCallback((sec: SettingsSection = "ai"): void => {
    setSetupOpen(false);
    setModeMenuOpen(false);
    setSettingsSection(sec);
    setView("settings");
  }, []);

  useApplyTheme(settings?.appearance?.theme);

  // Load + subscribe settings.
  useEffect(() => {
    window.keet.settings
      .get()
      .then(setSettings)
      .catch((err) => {
        feedback.banner({
          dedupeKey: "settings:load-failed",
          tone: "error",
          title: "Couldn't load settings",
          message: `${sanitizeErrorText(err) || "Eave couldn't read saved preferences."} Defaults are active for this session.`,
        });
      });
    return window.keet.settings.onChanged(setSettings);
  }, [setSettings]);

  // Auto-resolve missing-provider banners once an AI provider is configured.
  useEffect(() => {
    if (settings && isAiReady(settings).ready) {
      feedback.resolveBannersByPrefix("ai:missing-");
    }
  }, [settings]);

  // Subtle deduplicated feedback for window visibility events (overlay toggle, main restore).
  useEffect(() => {
    if (!window.keet.app.onWindowEvent) return;
    return window.keet.app.onWindowEvent((event) => {
      if (event === "overlay-hidden") {
        feedback.info("Floating overlay hidden", "window:overlay");
      } else if (event === "overlay-shown") {
        feedback.info("Floating overlay shown", "window:overlay");
      } else if (event === "control-restored") {
        feedback.info("Main window restored", "window:control");
      }
    });
  }, []);

  // Build the pipeline once. All callbacks read fresh state via getState().
  useEffect(() => {
    const st = useStore.getState;
    const pipeline = new Pipeline({
      getSettings: () =>
        st().settings ??
        (() => {
          throw new Error("Settings not loaded yet");
        })(),
      getSessionContext: () => st().sessionContext,
      onSessionContextChange: (ctx) => st().setSessionContext(ctx),
      onSummaryChange: (summary, status) => st().setRollingSummary(summary, status),
      onSessionChange: (snap) => {
        const prevSessionId = st().sessionId;
        st().syncSession(snap);
        if (snap.state === "ended" || snap.sessionId !== prevSessionId) {
          setLastFocus("");
        }
      },
      onTranscript: (e) => {
        st().addTranscript(e);
        if (e.speaker === "them" || e.source === "manual") setLastFocus(e.text);
      },
      onLevel: (speaker, level) => st().setAudioLevel(speaker, level),
      onTranscribing: (active) => st().setTranscribing(active),
      onStatus: (s) => st().setStatus(s),
      onError: (m) => st().setError(m),
      onFeedback: (fb) => feedback.formatted(fb),
      onNotice: (message, tone = "info", dedupeKey) =>
        feedback.toast(message, { tone, dedupeKey }),
      onAnswerStart: (meta) => {
        const curSettings = st().settings;
        st().startAnswer({
          sessionId: meta.sessionId,
          sessionGeneration: meta.sessionGeneration,
          question: meta.question,
          providerLabel: curSettings ? formatProviderLabel(curSettings) : "",
          shorter: meta.shorter,
          regenerate: meta.regenerate,
          focusRole: meta.focusRole,
          focusSource: meta.focusSource,
        });
      },
      onAnswerDelta: (d, gen) => st().appendAnswer(d, gen),
      onAnswerDone: (meta) => {
        st().endAnswer(meta.sessionGeneration);
        if (meta.sessionGeneration !== st().sessionGeneration) return;
        if (meta.succeeded) {
          st().setError(null);
          feedback.resolveBannersByPrefix("ai:");
          if (meta.regenerate) {
            feedback.success("Answer regenerated", "answer:regenerated");
          } else if (meta.shorter) {
            feedback.success("Shorter answer ready", "answer:shorter");
          }
        }
      },
    });
    pipelineRef.current = pipeline;
    const onUnload = (): void => pipeline.endSession("app-shutdown");
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      pipeline.endSession("app-shutdown");
    };
  }, []);

  // Global "answer now" hotkey (Ctrl/Cmd+Enter) and overlay trigger.
  useEffect(() => window.keet.hotkeys.onAnswer(() => pipelineRef.current?.answerLatest()), []);

  // Mirror UI state to the floating assistant overlay.
  const transcript = useStore((s) => s.transcript);
  const answer = useStore((s) => s.answer);
  const answering = useStore((s) => s.answering);
  const previousAnswers = useStore((s) => s.previousAnswers);
  const sessionId = useStore((s) => s.sessionId);
  const sessionGeneration = useStore((s) => s.sessionGeneration);
  const sessionState = useStore((s) => s.sessionState);

  useEffect(() => {
    let lastThem = "";
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === "them") {
        lastThem = transcript[i].text;
        break;
      }
    }
    window.keet.overlay.push({
      listening,
      transcribing,
      status,
      error,
      lastQuestion: lastFocus || lastThem,
      answer,
      answering,
      provider: settings ? `${settings.llm.provider} · ${settings.stt.provider}` : "",
      persona: settings ? PERSONA_LABELS[settings.context.persona] : "",
      previousAnswers: previousAnswers.slice(0, 6).map((a) => ({
        id: a.id,
        question: a.question,
        answer: a.text,
        createdAt: a.createdAt,
      })),
      sessionId,
      sessionGeneration,
      sessionState,
    });
  }, [
    listening,
    transcribing,
    status,
    error,
    transcript,
    answer,
    answering,
    settings,
    lastFocus,
    previousAnswers,
    sessionId,
    sessionGeneration,
    sessionState,
  ]);

  const start = async (): Promise<void> => {
    if (starting) return;
    const cur = useStore.getState().settings;
    if (cur && !cur.capture.micEnabled && !cur.capture.systemEnabled) {
      const fb = formatAudioFeedback("all-sources-disabled");
      feedback.formatted(fb);
      setError(fb.message);
      setSetupOpen(true);
      return;
    }

    setError(null);
    feedback.resolveBannersByPrefix("audio:");
    setSetupOpen(false);
    setStarting(true);
    try {
      await pipelineRef.current?.start();
      if (pipelineRef.current?.running) {
        setListening(true);
        window.keet.overlay.setVisible(true);
        // Only hide the main window if the user explicitly opted into autoHideMainOnListen.
        if (useStore.getState().settings?.overlay.autoHideMainOnListen) {
          window.keet.app.hideControl();
        }
      } else {
        setListening(false);
      }
    } catch (e) {
      const msg = sanitizeErrorText(e) || formatAudioFeedback("no-audio-sources").message;
      setError(msg);
      setListening(false);
      setStatus("Ready when you are.");
    } finally {
      setStarting(false);
    }
  };

  const stop = (): void => {
    pipelineRef.current?.stop();
    setListening(false);
  };

  const handleModeChange = async (persona: PersonaId): Promise<void> => {
    setModeMenuOpen(false);
    try {
      const next = await window.keet.settings.set({ context: { persona } });
      setSettings(next);
      feedback.info(`Mode: ${PERSONA_LABELS[persona]}`, "mode:changed");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save conversation mode. Try again.",
        "settings:save-failed",
      );
    }
  };

  const disableClickThrough = async (): Promise<void> => {
    window.keet.overlay.setClickThrough(false);
    try {
      const next = await window.keet.settings.set({ overlay: { clickThrough: false } });
      setSettings(next);
      feedback.info("Overlay unlocked", "overlay:unlock");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save overlay preference. Try again.",
        "settings:save-failed",
      );
    }
  };

  const triggerAnswer = (text?: string, opts?: AnswerOptions): void => {
    const p = pipelineRef.current;
    if (!p) return;
    if (p.getSessionState() !== "active") {
      if (!text) {
        p.answerLatest();
        return;
      }
      if (!p.startManualSession()) return;
    }
    if (text) {
      setLastFocus(text);
      p.answer(text, opts);
    } else {
      p.answerLatest();
    }
  };

  const triggerManual = (question: string): void => {
    const p = pipelineRef.current;
    if (!p) return;
    const clean = question.trim();
    if (!clean) return;
    if (p.getSessionState() !== "active" && !p.startManualSession()) {
      return;
    }
    setLastFocus(clean);
    p.askManual(clean);
  };

  const handleBannerAction = (kind: FeedbackActionKind): void => {
    switch (kind) {
      case "open-ai-settings":
        openSettings("ai");
        break;
      case "open-audio-settings":
        openSettings("audio");
        break;
      case "open-speech-settings":
        openSettings("speech");
        break;
      case "retry-listen":
        void start();
        break;
      case "retry-answer": {
        const st = useStore.getState();
        triggerAnswer(st.activeQuestion || lastFocus || undefined, {
          regenerate: true,
          action: "regenerate",
          previousAnswer: st.answer || undefined,
          sourceSessionId: st.activeAnswerSessionId ?? st.sessionId,
          focusRole: st.activeFocusRole,
          focusSource: st.activeFocusSource,
        });
        break;
      }
      case "open-setup":
        setSetupOpen(true);
        break;
    }
  };

  if (!settings) {
    return (
      <div className="grid h-screen place-items-center bg-bg-app text-sm text-ink-muted">
        <div className="flex items-center gap-2.5">
          <EaveMark size={18} className="text-accent-text" />
          <span>Loading {APP_NAME}…</span>
        </div>
      </div>
    );
  }

  const readiness = isAiReady(settings);
  const activeMode = settings.context.persona;
  const ActiveModeIcon = MODE_ICONS[activeMode];

  // Honest 3-item setup count: AI provider, Microphone, Call audio.
  const micReady = (listening && settings.capture.micEnabled) || micCheck.status === "ready";
  const sysReady = (listening && settings.capture.systemEnabled) || systemCheck.status === "ready";
  const readyCount = [readiness.ready, micReady, sysReady].filter(Boolean).length;
  const allReady = readyCount === 3;

  const isMac = navigator.platform.toLowerCase().includes("mac");
  const modKey = isMac ? "⌘" : "Ctrl";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg-app text-ink-primary">
      {/* Compact single-row application header (54px) - refined with design tokens */}
      <header className="relative z-30 flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-bg-app px-4 overflow-hidden">
        {/* Left: Brand identity + Mode selector (or Settings back nav) */}
        <div className="flex min-w-0 items-center gap-2">
          {view !== "session" ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setView("session")}>
                <ArrowLeft size={15} strokeWidth={ICON_STROKE} />
                <span>Session</span>
              </Button>
              <span className="h-4 w-px bg-line-subtle" aria-hidden="true" />
              <span className="font-title3 text-ink-primary">
                {view === "career" ? "Career" : "Settings"}
              </span>
            </>
          ) : (
            <>
              <div className="mr-1 flex items-center gap-2" translate="no">
                <EaveBrandTile size="sm" />
                <span className="font-title2 text-ink-primary">{APP_NAME}</span>
              </div>

              {/* Conversation Mode Dropdown - refined with clear active state */}
              <div className="relative ml-1">
                <button
                  type="button"
                  onClick={() => {
                    setSetupOpen(false);
                    setModeMenuOpen((o) => !o);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={modeMenuOpen}
                  aria-label={`Conversation mode: ${PERSONA_LABELS[activeMode]}`}
                  title={PERSONA_DESCRIPTIONS[activeMode]}
                  className={`inline-flex h-btn-sm items-center gap-2 rounded-lg border bg-bg-surface px-space-3 font-body-strong transition-colors ${FOCUS_RING} ${
                    modeMenuOpen
                      ? "border-accent bg-accent-tint text-accent-text"
                      : "border-line text-ink-primary hover:border-line-strong hover:bg-bg-elevated"
                  }`}
                >
                  <ActiveModeIcon
                    size={14}
                    strokeWidth={ICON_STROKE}
                    className={`shrink-0 ${modeMenuOpen ? "text-accent-text" : "text-ink-secondary"}`}
                    aria-hidden="true"
                  />
                  <span className="truncate max-w-[140px]">{PERSONA_LABELS[activeMode]}</span>
                  <ChevronDown
                    size={13}
                    strokeWidth={ICON_STROKE}
                    className={`shrink-0 text-ink-muted transition-transform duration-150 ${
                      modeMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <Popover
                  open={modeMenuOpen}
                  onClose={() => setModeMenuOpen(false)}
                  align="left"
                  widthClass="w-[316px]"
                  role="listbox"
                  ariaLabel="Conversation mode"
                  className="p-1.5"
                >
                  <div
                    onKeyDown={(e) => {
                      const idx = MODE_ORDER.indexOf(activeMode);
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        void handleModeChange(MODE_ORDER[(idx + 1) % MODE_ORDER.length]);
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        void handleModeChange(
                          MODE_ORDER[(idx - 1 + MODE_ORDER.length) % MODE_ORDER.length],
                        );
                      }
                    }}
                  >
                    <div className="px-2.5 pb-1.5 pt-1 font-caption1 font-medium text-ink-primary">
                      Conversation mode
                    </div>
                    {MODE_ORDER.map((id) => {
                      const selected = id === activeMode;
                      const ModeIcon = MODE_ICONS[id];
                      return (
                        <button
                          key={id}
                          role="option"
                          aria-selected={selected}
                          type="button"
                          onClick={() => void handleModeChange(id)}
                          className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-colors ${FOCUS_RING} ${
                            selected
                              ? "bg-accent-tint text-ink-primary"
                              : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                          }`}
                        >
                          <ModeIcon
                            size={15}
                            strokeWidth={ICON_STROKE}
                            className={`mt-0.5 shrink-0 ${
                              selected ? "text-accent-text" : "text-ink-muted"
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2 font-body-strong">
                              <span className={selected ? "text-accent-text" : "text-ink-primary"}>
                                {PERSONA_LABELS[id]}
                              </span>
                              {selected && (
                                <Check
                                  size={14}
                                  strokeWidth={2}
                                  className="shrink-0 text-accent-text"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <div className="mt-0.5 font-caption1 leading-snug text-ink-primary/70 truncate">
                              {PERSONA_DESCRIPTIONS[id]}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </Popover>
              </div>
            </>
          )}
        </div>

        <div className="flex-1" />

        {/* Right: Status cluster, utility controls, and primary listening CTA */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Click-through unlock banner (only when active) */}
          {settings.overlay.clickThrough && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void disableClickThrough()}
              className="border-state-warning-border bg-state-warning-soft text-state-warning hover:border-state-warning"
              title={`Overlay is ignoring clicks. Click to unlock (${modKey}+Shift+C).`}
            >
              <ShieldCheck size={13} strokeWidth={ICON_STROKE} className="mr-1" aria-hidden="true" />
              <span className="font-body-strong">Unlock overlay</span>
            </Button>
          )}

          {view === "session" && (
            <>
              {/* Setup readiness status - refined with design tokens */}
              <div className="relative">
                <button
                  type="button"
                  id="eave-setup-chip"
                  onClick={() => {
                    setModeMenuOpen(false);
                    setSetupOpen((o) => !o);
                  }}
                  aria-expanded={setupOpen}
                  aria-haspopup="dialog"
                  className={`inline-flex h-btn-sm items-center gap-2 rounded-full border bg-bg-surface px-space-3 font-body transition-colors ${FOCUS_RING} ${
                    allReady
                      ? "border-state-success-border bg-state-success-soft text-state-success"
                      : "border-line text-ink-primary hover:border-line-strong hover:bg-bg-elevated"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      allReady ? "bg-state-success" : "bg-state-warning"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-body-strong">{allReady ? "Ready" : `Setup ${readyCount} of 3`}</span>
                  <ChevronDown
                    size={13}
                    strokeWidth={ICON_STROKE}
                    className={`text-ink-muted transition-transform duration-150 ${
                      setupOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <SetupPopover
                  open={setupOpen}
                  onClose={() => setSetupOpen(false)}
                  onOpenSettings={openSettings}
                  onOpenOnboarding={() => setOnboardingOpen(true)}
                />
              </div>

              {/* AI Connection status indicator - refined */}
              <div
                className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 font-body transition-colors sm:flex ${
                  readiness.ready
                    ? "border-state-success-border bg-state-success-soft text-state-success"
                    : "border-state-warning-border bg-state-warning-soft text-state-warning"
                }`}
                title={readiness.reason}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: readiness.ready ? "var(--color-state-success)" : "var(--color-state-warning)"
                  }}
                  aria-hidden="true"
                />
                <span className="font-body-strong">{readiness.ready ? "AI connected" : "AI needed"}</span>
              </div>
            </>
          )}

          {/* Career Workspace button */}
          {view !== "career" && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setSetupOpen(false);
                setModeMenuOpen(false);
                setView("career");
              }}
              title="Open Career Intelligence Workspace"
            >
              <Briefcase size={14} strokeWidth={ICON_STROKE} />
              <span className="font-body-strong">Career</span>
            </Button>
          )}

          {/* Overlay toggle */}
          <Tooltip label={`Overlay (${modKey}+\\)`}>
            <IconButton
              size="sm"
              variant="bordered"
              onClick={() => window.keet.overlay.toggle()}
              aria-label="Toggle floating assistant"
              aria-pressed={false}
            >
              <PictureInPicture2 size={16} strokeWidth={ICON_STROKE} />
            </IconButton>
          </Tooltip>

          {/* Settings button */}
          {view !== "settings" && (
            <Tooltip label="Settings">
              <IconButton
                size="sm"
                variant="bordered"
                onClick={() => openSettings("ai")}
                aria-label="Settings"
              >
                <SlidersHorizontal size={16} strokeWidth={ICON_STROKE} />
              </IconButton>
            </Tooltip>
          )}

          {view === "session" && (
            <div className="ml-0.5 flex items-center gap-1.5" aria-live="polite">
              {listening ? (
                <>
                  {/* Live status indicator with clear visual states - refined */}
                  <div
                    className="hidden items-center gap-2 rounded-lg bg-state-success-soft px-3 py-1.5 font-body text-state-success sm:flex"
                    title={status}
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                  >
                    <span className="flex items-center gap-1 font-body-strong">
                      <span className="h-1.5 w-1.5 rounded-full bg-state-success animate-pulse-soft" aria-hidden="true" />
                      <span>{transcribing ? "Transcribing…" : "Listening"}</span>
                    </span>
                    <LiveAcousticBars />
                  </div>
                  <Button variant="secondary" size="md" onClick={stop}>
                    <Square size={13} strokeWidth={ICON_STROKE} className="fill-current" />
                    <span className="font-body-strong">Stop</span>
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  size="md"
                  loading={starting}
                  onClick={() => void start()}
                >
                  <Mic size={15} strokeWidth={ICON_STROKE} />
                  <span className="font-body-strong">{starting ? "Starting…" : "Start listening"}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Main body */}
      <main className="min-h-0 flex-1">
        {view === "session" ? (
          <LivePanel
            readiness={readiness}
            focusQuestion={lastFocus}
            onOpenSettings={openSettings}
            onBannerAction={handleBannerAction}
            onAnswerNow={() => triggerAnswer()}
            onAnswerText={(text, opts) => triggerAnswer(text, opts)}
            onShorterAnswer={(text, opts) =>
              triggerAnswer(text, { ...opts, shorter: true, action: "shorter" })
            }
            onAskManual={triggerManual}
            onClear={() => {
              pipelineRef.current?.endSession("clear-session");
              setLastFocus("");
              useStore.getState().clearConversation();
              feedback.resolveBannersByPrefix("ai:");
              feedback.info("Started a fresh session", "conversation:cleared");
            }}
          />
        ) : view === "career" ? (
          <CareerWorkspace
            onOpenAiSettings={() => openSettings("ai")}
            onBackToSession={() => setView("session")}
            onLoadIntoSessionContext={async () => {}}
            onResetCareer={async () => {}}
          />
        ) : (
          <SettingsPanel
            initialSection={settingsSection}
            onBannerAction={handleBannerAction}
            onOpenOnboarding={() => setOnboardingOpen(true)}
          />
        )}
      </main>

      <ToastViewport />
      <OnboardingModal open={onboardingOpen} onClose={() => setOnboardingOpen(false)} />
    </div>
  );
}
