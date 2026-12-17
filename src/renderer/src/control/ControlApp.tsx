import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { APP_NAME } from "@shared/branding";
import type { CareerProfileUnion, LiveInterviewSessionRecord } from "@shared/career";
import {
  buildMessagesFromLegacySnapshot,
  deriveConversationTitle,
  migrateV1SnapshotToThread,
  type ConversationPersonaId,
  type ConversationThread,
  type DiagnosticsSnapshot,
  type ExperienceWorkspace,
  type LlmProviderId,
} from "@shared/types";
import {
  CONVERSATION_PERSONA_IDS,
  resolveActiveWorkspace,
  resolveConversationPersona,
} from "@shared/workspace";
import {
  formatAudioFeedback,
  sanitizeErrorText,
  type FeedbackActionKind,
} from "@shared/feedback";
import { PROVIDER_CATALOG } from "@shared/providers";
import { useStore } from "../store";
import { persistLiveInterviewSessionState } from "../lib/liveSessionPersistence";
import { pauseActiveInterview } from "../lib/interviewSessionController";
import { Pipeline, type AnswerOptions } from "../lib/pipeline";
import { ttsController } from "../lib/ttsController";
import {
  clearPendingCvImport,
  clearSelectedCvVersionId,
  clearUnsavedCvDraft,
} from "../career/unsavedCvDraft";
import { feedback } from "../lib/feedbackService";
import {
  deriveDashboardReadiness,
  formatProviderLabel,
  isAiReady,
  PERSONA_DESCRIPTIONS,
  PERSONA_LABELS,
  type ConnectionTestState,
} from "../lib/readiness";
import { EaveBrandTile, EaveMark, useApplyTheme } from "../components/EaveBrand";
import {
  ArrowLeft,
  ChevronDown,
  ICON_STROKE,
  MODE_ICONS,
  Mic,
  MoreHorizontal,
  Pause,
  PictureInPicture2,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Square,
} from "../components/icons";
import { SetupPopover } from "../components/SetupPopover";
import { OnboardingModal } from "../components/OnboardingModal";
import { ExperienceSelectionModal } from "../components/ExperienceSelectionModal";
import {
  Button,
  Dialog,
  FOCUS_RING,
  IconButton,
  Popover,
  Spinner,
  ToastViewport,
  Tooltip,
} from "../components/ui";
import type { CareerNavigationTarget } from "../career/CareerWorkspace";
import { LivePanel } from "./LivePanel";
import type { SettingsSection } from "./SettingsPanel";

const CareerWorkspace = lazy(() =>
  import("../career/CareerWorkspace").then((m) => ({ default: m.CareerWorkspace })),
);
const SettingsPanel = lazy(() =>
  import("./SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);

type View = "session" | "career" | "settings";
type SwitchBlockReason = "listening" | "answering" | "locked-interview" | "practice-interview";

interface PendingWorkspaceSwitch {
  target: ExperienceWorkspace;
  reason: SwitchBlockReason;
}

function getToneChipClasses(
  tone: "success" | "neutral" | "warning" | "error" | "accent",
  interactive = true,
): { chip: string; dot: string } {
  switch (tone) {
    case "success":
      return {
        chip: `border-state-success-border bg-state-success-soft text-state-success ${interactive ? "hover:opacity-90" : ""}`,
        dot: "bg-state-success",
      };
    case "warning":
      return {
        chip: `border-state-warning-border bg-state-warning-soft text-state-warning ${interactive ? "hover:opacity-90" : ""}`,
        dot: "bg-state-warning",
      };
    case "error":
      return {
        chip: `border-state-error-border bg-state-error-soft text-state-error ${interactive ? "hover:opacity-90" : ""}`,
        dot: "bg-state-error",
      };
    case "accent":
      return {
        chip: `border-accent-border bg-accent-tint text-accent-text ${interactive ? "hover:opacity-90" : ""}`,
        dot: "bg-accent-text",
      };
    default:
      return {
        chip: `border-line bg-bg-surface text-ink-secondary ${interactive ? "hover:border-line-strong hover:bg-bg-elevated hover:text-ink-primary" : ""}`,
        dot: "bg-ink-muted",
      };
  }
}

export function ControlApp(): JSX.Element {
  const settings = useStore((s) => s.settings);
  const listening = useStore((s) => s.listening);
  const transcribing = useStore((s) => s.transcribing);
  const answering = useStore((s) => s.answering);
  const sessionState = useStore((s) => s.sessionState);
  const error = useStore((s) => s.error);
  const micCheck = useStore((s) => s.micCheck);
  const systemCheck = useStore((s) => s.systemCheck);
  const sessionContext = useStore((s) => s.sessionContext);
  const activeInterviewSession = useStore((s) => s.activeInterviewSession);
  const setSettings = useStore((s) => s.setSettings);
  const setListening = useStore((s) => s.setListening);
  const setStatus = useStore((s) => s.setStatus);
  const setError = useStore((s) => s.setError);

  const [view, setView] = useState<View>("session");
  const [returnView, setReturnView] = useState<"session" | "career">("session");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("ai");
  const [careerNav, setCareerNav] = useState<CareerNavigationTarget | undefined>(undefined);
  const careerImportSeqRef = useRef(0);
  const [starting, setStarting] = useState(false);
  const [lastFocus, setLastFocus] = useState<string>("");
  const lastFocusRef = useRef<string>("");
  lastFocusRef.current = lastFocus;

  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [experienceSelectionOpen, setExperienceSelectionOpen] = useState(false);
  const [pendingWorkspaceSwitch, setPendingWorkspaceSwitch] =
    useState<PendingWorkspaceSwitch | null>(null);
  const [switchingWorkspace, setSwitchingWorkspace] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);

  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot | null>(null);
  const [careerProfile, setCareerProfile] = useState<CareerProfileUnion | null>(null);
  const [connectionTest, setConnectionTest] = useState<ConnectionTestState>({ status: "idle" });
  const testSeqRef = useRef(0);
  const switchingWorkspaceRef = useRef(false);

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
  const conversationHydratedRef = useRef(false);
  const skipNextConversationSaveRef = useRef(false);
  const prevCaptureSourceRef = useRef<{
    micEnabled: boolean;
    systemEnabled: boolean;
    micDeviceId: string;
  } | null>(null);

  const openSettings = useCallback(
    (sec: SettingsSection = "ai"): void => {
      ttsController.stop();
      setReadinessOpen(false);
      setModeMenuOpen(false);
      setOverflowOpen(false);
      if (view === "session" || view === "career") {
        setReturnView(view);
      }
      setSettingsSection(sec);
      setView("settings");
    },
    [view],
  );

  const openCareer = useCallback(
    (opts?: {
      section?: CareerNavigationTarget["section"];
      openImport?: boolean;
      resumeImportStagingId?: string;
      resumeImportMode?: "local" | "ai";
      draftId?: string;
    }): void => {
      ttsController.stop();
      setReadinessOpen(false);
      setModeMenuOpen(false);
      setOverflowOpen(false);
      const nextImportSeq = opts?.openImport ? ++careerImportSeqRef.current : undefined;
      setCareerNav({
        section: opts?.section ?? "cv",
        ...(nextImportSeq ? { openImportSeq: nextImportSeq } : {}),
        ...(opts?.resumeImportStagingId
          ? { resumeImportStagingId: opts.resumeImportStagingId }
          : {}),
        ...(opts?.resumeImportMode ? { resumeImportMode: opts.resumeImportMode } : {}),
        ...(opts?.draftId ? { draftId: opts.draftId } : {}),
      });
      setView("career");
    },
    [],
  );

  useApplyTheme(settings?.appearance?.theme);

  // Load & subscribe to settings + diagnostics.
  useEffect(() => {
    window.eave.settings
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
    const offSettings = window.eave.settings.onChanged(setSettings);

    window.eave.diagnostics
      ?.get()
      .then(setDiagnostics)
      .catch(() => undefined);
    const offDiag = window.eave.diagnostics?.onUpdated(setDiagnostics);

    window.eave.career
      ?.get()
      .then(setCareerProfile)
      .catch(() => undefined);
    const offCareer = window.eave.career?.onChanged(setCareerProfile);

    return () => {
      offSettings();
      offDiag?.();
      offCareer?.();
    };
  }, [setSettings]);

  const refreshConversationThreads = useCallback(async (): Promise<{
    activeThreadId: string | null;
    threads: ReturnType<typeof useStore.getState>["conversationThreads"];
  } | null> => {
    const res = await window.eave.conversation?.list?.().catch(() => null);
    if (!res) return null;
    useStore.getState().setConversationThreads(res.threads);
    return res;
  }, []);

  const buildCurrentConversationThread = useCallback((): ConversationThread | null => {
    const latest = useStore.getState();
    const latestSettings = latest.settings;
    if (
      !latestSettings ||
      latestSettings.behavior.retainConversationHistory === false ||
      latest.temporaryChat ||
      resolveActiveWorkspace(latestSettings) !== "conversation" ||
      latest.activeInterviewSession ||
      latest.sessionContext.liveInterviewContext?.locked
    ) {
      return null;
    }
    const hasData =
      latest.conversationMessages.length > 0 ||
      latest.transcript.length > 0 ||
      latest.previousAnswers.length > 0 ||
      latest.answer.trim().length > 0;
    if (!hasData) return null;

    const legacyTranscript = latest.transcript.slice(-50);
    const legacyPrevAnswers = latest.previousAnswers.slice(-20).map((entry) => ({
      id: entry.id,
      question: entry.question,
      text: entry.text,
      providerLabel: entry.providerLabel,
      durationMs: entry.durationMs,
      createdAt: entry.createdAt,
      ...(entry.shorter ? { shorter: true } : {}),
      ...(entry.focusRole ? { focusRole: entry.focusRole } : {}),
      ...(entry.focusSource ? { focusSource: entry.focusSource } : {}),
    }));
    const lastQuestion = latest.activeQuestion || lastFocusRef.current || "";
    const now = Date.now();
    const messages =
      latest.conversationMessages.length > 0
        ? latest.conversationMessages
        : buildMessagesFromLegacySnapshot({
            transcript: legacyTranscript,
            previousAnswers: legacyPrevAnswers,
            lastQuestion,
            answer: latest.answer,
            updatedAt: now,
          });
    const threadId = latest.activeThreadId || latest.sessionId || crypto.randomUUID();
    const firstUserText =
      messages.find((m) => m.role === "user")?.text ||
      legacyTranscript[0]?.text ||
      lastQuestion ||
      "";
    const title =
      !latest.activeThreadAutoTitle && latest.activeThreadTitle.trim()
        ? latest.activeThreadTitle.trim()
        : deriveConversationTitle(firstUserText);

    return {
      version: 2,
      id: threadId,
      title,
      titleAutoGenerated: latest.activeThreadAutoTitle,
      pinned: latest.activeThreadPinned,
      persona: resolveConversationPersona(latestSettings),
      createdAt: latest.activeThreadCreatedAt || messages[0]?.createdAt || now,
      updatedAt: now,
      messages,
      transcript: legacyTranscript,
      previousAnswers: legacyPrevAnswers,
      lastQuestion,
      answer: latest.answer,
    };
  }, []);

  const hydrateSavedConversation = useCallback(async (): Promise<void> => {
    const listRes = await refreshConversationThreads();
    const st = useStore.getState();
    const curSettings = st.settings;
    if (
      !curSettings ||
      curSettings.behavior.retainConversationHistory === false ||
      resolveActiveWorkspace(curSettings) !== "conversation"
    ) {
      return;
    }
    if (
      st.listening ||
      st.activeInterviewSession ||
      st.sessionContext.liveInterviewContext?.locked ||
      st.temporaryChat ||
      st.conversationMessages.length > 0 ||
      st.transcript.length > 0 ||
      st.previousAnswers.length > 0 ||
      st.answer.trim().length > 0
    ) {
      return;
    }

    let thread: ConversationThread | null = null;
    const targetId = listRes?.activeThreadId ?? listRes?.threads[0]?.id ?? null;
    if (targetId && window.eave.conversation?.getThread) {
      thread = await window.eave.conversation.getThread(targetId).catch(() => null);
    }
    if (!thread) {
      const legacySnap = await window.eave.conversation?.get().catch(() => null);
      if (legacySnap) {
        thread = migrateV1SnapshotToThread(legacySnap);
      }
    }
    if (!thread) return;

    const p = pipelineRef.current;
    if (!p) return;
    skipNextConversationSaveRef.current = true;
    if (p.hydrateSavedConversation(thread)) {
      st.hydrateConversationThread(thread, p.getSessionGeneration());
      setLastFocus(thread.lastQuestion || "");
    }
  }, [refreshConversationThreads]);

  const flushConversationSaveRef = useRef<() => Promise<void>>(async () => undefined);

  const flushConversationSave = useCallback(async (): Promise<void> => {
    const thread = buildCurrentConversationThread();
    if (!thread) return;
    if (window.eave.conversation?.saveThread) {
      await window.eave.conversation
        .saveThread(thread, { setActive: true })
        .then((saved) => {
          const cur = useStore.getState();
          if (cur.activeThreadId !== saved.id) {
            cur.setActiveThreadMeta({
              id: saved.id,
              title: saved.title,
              pinned: saved.pinned,
              titleAutoGenerated: saved.titleAutoGenerated,
              createdAt: saved.createdAt,
            });
          }
          return refreshConversationThreads();
        })
        .catch(() => undefined);
      return;
    }
    await window.eave.conversation
      ?.save({
        version: 1,
        updatedAt: thread.updatedAt,
        persona: thread.persona,
        transcript: thread.transcript,
        previousAnswers: thread.previousAnswers,
        lastQuestion: thread.lastQuestion,
        answer: thread.answer,
      })
      .catch(() => undefined);
  }, [buildCurrentConversationThread, refreshConversationThreads]);

  flushConversationSaveRef.current = flushConversationSave;

  // Restore saved general (non-interview) conversation history once on launch when enabled.
  useEffect(() => {
    if (!settings || conversationHydratedRef.current) return;
    conversationHydratedRef.current = true;
    if (
      settings.behavior.retainConversationHistory === false ||
      resolveActiveWorkspace(settings) !== "conversation"
    ) {
      return;
    }
    void hydrateSavedConversation();
  }, [settings, hydrateSavedConversation]);

  // Debounce-persist general (non-interview) conversations to local disk.
  useEffect(() => {
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSignature = "";

    const unsubscribe = useStore.subscribe((st) => {
      if (!conversationHydratedRef.current) return;
      const s = st.settings;
      if (!s) return;
      if (
        s.behavior.retainConversationHistory === false ||
        st.temporaryChat ||
        resolveActiveWorkspace(s) !== "conversation" ||
        st.activeInterviewSession ||
        st.sessionContext.liveInterviewContext?.locked ||
        st.answering
      ) {
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }
        return;
      }
      if (
        st.conversationMessages.length === 0 &&
        st.transcript.length === 0 &&
        st.previousAnswers.length === 0 &&
        !st.answer.trim()
      ) {
        return;
      }
      const lastTranscriptId = st.transcript[st.transcript.length - 1]?.id ?? "";
      const lastMsgId = st.conversationMessages[st.conversationMessages.length - 1]?.id ?? "";
      const signature = `${st.activeThreadId}:${st.conversationMessages.length}:${lastMsgId}:${st.transcript.length}:${lastTranscriptId}:${st.previousAnswers.length}:${st.answer.length}:${s.context.persona}`;
      if (signature === lastSignature) return;
      lastSignature = signature;

      if (skipNextConversationSaveRef.current) {
        skipNextConversationSaveRef.current = false;
        return;
      }

      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        const latest = useStore.getState();
        const latestSettings = latest.settings;
        if (
          !latestSettings ||
          latestSettings.behavior.retainConversationHistory === false ||
          latest.temporaryChat ||
          resolveActiveWorkspace(latestSettings) !== "conversation" ||
          latest.activeInterviewSession ||
          latest.sessionContext.liveInterviewContext?.locked ||
          latest.answering
        ) {
          return;
        }
        void flushConversationSave();
      }, 450);
    });

    return () => {
      if (saveTimer) clearTimeout(saveTimer);
      unsubscribe();
    };
  }, [flushConversationSave]);

  // Reset in-flight/local connection test banner and cancel stale active stream when active provider/model changes.
  const activeLlmProvider = settings?.llm.provider;
  const activeLlmModel = settings?.llm.model;
  const prevLlmRef = useRef<{ provider?: LlmProviderId; model?: string }>({});
  useEffect(() => {
    const prev = prevLlmRef.current;
    prevLlmRef.current = { provider: activeLlmProvider, model: activeLlmModel };
    if (
      prev.provider !== undefined &&
      (prev.provider !== activeLlmProvider || prev.model !== activeLlmModel) &&
      pipelineRef.current?.isAnswering()
    ) {
      pipelineRef.current.cancelAnswerGeneration();
    }
    setConnectionTest((prevTest) =>
      prevTest.provider && prevTest.provider !== activeLlmProvider ? { status: "idle" } : prevTest,
    );
  }, [activeLlmProvider, activeLlmModel]);

  // Auto-resolve missing-provider banners once an AI provider is configured.
  useEffect(() => {
    if (settings && isAiReady(settings).ready) {
      feedback.resolveBannersByPrefix("ai:missing-");
    }
  }, [settings]);

  // Apply live VAD sensitivity / pause tuning and notify when capture sources change while listening.
  const captureVadThreshold = settings?.capture.vadThreshold;
  const captureSilenceMs = settings?.capture.silenceMs;
  useEffect(() => {
    if (captureVadThreshold === undefined && captureSilenceMs === undefined) return;
    pipelineRef.current?.updateCaptureTuning({
      vadThreshold: captureVadThreshold,
      silenceMs: captureSilenceMs,
    });
  }, [captureVadThreshold, captureSilenceMs]);

  const captureMicEnabled = settings?.capture.micEnabled;
  const captureSystemEnabled = settings?.capture.systemEnabled;
  const captureMicDeviceId = settings?.capture.micDeviceId ?? "";
  useEffect(() => {
    if (captureMicEnabled === undefined || captureSystemEnabled === undefined) return;
    const prev = prevCaptureSourceRef.current;
    const next = {
      micEnabled: captureMicEnabled,
      systemEnabled: captureSystemEnabled,
      micDeviceId: captureMicDeviceId,
    };
    prevCaptureSourceRef.current = next;
    if (
      prev &&
      useStore.getState().listening &&
      (prev.micEnabled !== next.micEnabled ||
        prev.systemEnabled !== next.systemEnabled ||
        prev.micDeviceId !== next.micDeviceId)
    ) {
      feedback.info(
        "Audio input changed — pause and resume listening to apply the new source.",
        "audio:source-changed",
      );
    }
  }, [captureMicEnabled, captureSystemEnabled, captureMicDeviceId]);

  // Track window visibility events for overlay button state & subtle feedback.
  useEffect(() => {
    if (!window.eave.app.onWindowEvent) return;
    return window.eave.app.onWindowEvent((event) => {
      if (event === "overlay-hidden") {
        setOverlayVisible(false);
        feedback.info("Floating overlay hidden", "window:overlay");
      } else if (event === "overlay-shown") {
        setOverlayVisible(true);
        feedback.info("Floating overlay shown", "window:overlay");
      } else if (event === "control-restored") {
        feedback.info("Main window restored", "window:control");
      }
    });
  }, []);

  // Build pipeline once.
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
      onChannelStatus: (status) => st().setAudioChannelStatus(status),
      onAllSourcesDisconnected: () => {
        st().setListening(false);
        feedback.toast("Audio input disconnected — listening paused", {
          tone: "warning",
          dedupeKey: "audio:all-disconnected",
        });
      },
      onTranscribing: (active) => st().setTranscribing(active),
      onStatus: (s) => st().setStatus(s),
      onError: (m, meta) => {
        st().setError(m);
        st().setLastErrorCategory(meta?.errorCategory ?? null);
      },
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
        st().endAnswer(meta.sessionGeneration, { succeeded: meta.succeeded });
        if (meta.sessionGeneration !== st().sessionGeneration) return;
        if (meta.contextStatus) {
          st().setLastContextStatus(meta.contextStatus);
        }
        if (meta.succeeded) {
          st().setError(null);
          st().setLastErrorCategory(null);
          feedback.resolveBannersByPrefix("ai:");
          if (meta.regenerate) {
            feedback.success("Answer regenerated", "answer:regenerated");
          } else if (meta.shorter) {
            feedback.success("Shorter answer ready", "answer:shorter");
          }
          if (st().sessionContext.liveInterviewContext?.locked) {
            void persistLiveInterviewSessionState({ status: "active" });
          } else if (
            resolveActiveWorkspace(st().settings) === "conversation" &&
            !st().temporaryChat
          ) {
            setTimeout(() => {
              void flushConversationSaveRef.current();
            }, 0);
          }
        }
      },
      onAnswerCancel: (meta) => {
        st().cancelAnswer(meta.sessionGeneration);
      },
    });
    pipelineRef.current = pipeline;
    const onUnload = (): void => {
      void flushConversationSaveRef.current();
      pipeline.endSession("app-shutdown");
    };
    const onPauseLiveAudio = (): void => {
      if (pipeline.running) {
        pipeline.pauseListening();
        st().setListening(false);
      }
    };
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("eave:pause-live-audio", onPauseLiveAudio);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("eave:pause-live-audio", onPauseLiveAudio);
      pipeline.endSession("app-shutdown");
    };
  }, []);

  // Global "answer now" hotkey (Ctrl/Cmd+Enter) — disabled during Interview Practice Mode.
  useEffect(
    () =>
      window.eave.hotkeys.onAnswer(() => {
        if (useStore.getState().activeInterviewSession) return;
        pipelineRef.current?.answerLatest();
      }),
    [],
  );

  // Push overlay sync state outside React render so streaming deltas and transcript updates never re-render ControlApp.
  useEffect(() => {
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const buildAndPush = (): void => {
      const st = useStore.getState();
      const s = st.settings;
      if (st.activeInterviewSession) {
        window.eave.overlay.push({
          listening: false,
          transcribing: false,
          status: "Practice interview in main window",
          error: null,
          lastQuestion: "",
          answer: "",
          answering: false,
          provider: s ? `${s.llm.provider} · ${s.stt.provider}` : "",
          persona: "Interview Practice",
          previousAnswers: [],
          sessionId: st.sessionId,
          sessionGeneration: st.sessionGeneration,
          sessionState: st.sessionState,
        });
        return;
      }
      let lastThem = "";
      for (let i = st.transcript.length - 1; i >= 0; i--) {
        if (st.transcript[i].speaker === "them") {
          lastThem = st.transcript[i].text;
          break;
        }
      }
      window.eave.overlay.push({
        listening: st.listening,
        transcribing: st.transcribing,
        status: st.status,
        error: st.error,
        lastQuestion: lastFocusRef.current || lastThem,
        answer: st.answer,
        answering: st.answering,
        provider: s ? `${s.llm.provider} · ${s.stt.provider}` : "",
        persona: s
          ? resolveActiveWorkspace(s) === "live-interview"
            ? "Live Interview"
            : PERSONA_LABELS[resolveConversationPersona(s)]
          : "",
        previousAnswers: st.previousAnswers.slice(0, 6).map((a) => ({
          id: a.id,
          question: a.question,
          answer: a.text,
          createdAt: a.createdAt,
        })),
        sessionId: st.sessionId,
        sessionGeneration: st.sessionGeneration,
        sessionState: st.sessionState,
      });
    };

    buildAndPush();

    const unsub = useStore.subscribe((state, prev) => {
      const structuralChanged =
        state.listening !== prev.listening ||
        state.transcribing !== prev.transcribing ||
        state.status !== prev.status ||
        state.error !== prev.error ||
        state.answering !== prev.answering ||
        state.answerCancelled !== prev.answerCancelled ||
        state.transcript !== prev.transcript ||
        state.previousAnswers !== prev.previousAnswers ||
        state.settings !== prev.settings ||
        state.sessionId !== prev.sessionId ||
        state.sessionGeneration !== prev.sessionGeneration ||
        state.sessionState !== prev.sessionState ||
        state.activeInterviewSession !== prev.activeInterviewSession;

      if (structuralChanged) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        buildAndPush();
        return;
      }

      if (state.answer !== prev.answer) {
        if (!flushTimer) {
          flushTimer = setTimeout(() => {
            flushTimer = null;
            buildAndPush();
          }, 28);
        }
      }
    });

    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      unsub();
    };
  }, []);

  const runAiConnectionTest = useCallback(async (): Promise<void> => {
    const cur = useStore.getState().settings;
    if (!cur) return;
    if (!isAiReady(cur).ready) {
      openSettings("ai");
      return;
    }

    const provider = cur.llm.provider;
    const model = cur.llm.model;
    const seq = ++testSeqRef.current;

    setConnectionTest({
      status: "testing",
      provider,
      message: `Testing ${formatProviderLabel(cur)}…`,
    });

    try {
      const res = await window.eave.llm.test(provider, model);
      if (testSeqRef.current !== seq) return;
      if (res.provider && res.provider !== provider) {
        const returnedName = PROVIDER_CATALOG[res.provider]?.name ?? res.provider;
        setConnectionTest({
          status: "failed",
          provider,
          message: `Provider mismatch: expected ${PROVIDER_CATALOG[provider]?.name ?? provider}, got ${returnedName}.`,
        });
        return;
      }
      if (res.ok) {
        setConnectionTest({
          status: "connected",
          provider,
          message: res.message,
          latencyMs: res.latencyMs,
        });
        feedback.resolveBannersByPrefix("ai:");
        feedback.success(`${PROVIDER_CATALOG[provider]?.name ?? provider} connected`, "ai:connected");
      } else {
        setConnectionTest({
          status: "failed",
          provider,
          message: res.message,
        });
        feedback.error(res.message, "ai:test-failed");
      }
    } catch (err) {
      if (testSeqRef.current !== seq) return;
      const msg = sanitizeErrorText(err) || "Connection check failed.";
      setConnectionTest({ status: "failed", provider, message: msg });
      feedback.error(msg, "ai:test-failed");
    }
  }, [openSettings]);

  /** Returns true only when in Live Interview workspace and live interview setup is incomplete. */
  const isLiveInterviewSetupRequired = (): boolean => {
    const st = useStore.getState();
    const cur = st.settings;
    if (!cur || resolveActiveWorkspace(cur) !== "live-interview" || st.activeInterviewSession) {
      return false;
    }
    return !st.sessionContext.liveInterviewContext?.locked;
  };

  const start = async (): Promise<void> => {
    if (starting) return;
    if (isLiveInterviewSetupRequired()) {
      feedback.info(
        "Complete Live Interview setup (CV, role, and job description) before starting.",
        "live-interview:setup-required",
      );
      return;
    }
    const cur = useStore.getState().settings;
    if (cur && !cur.capture.micEnabled && !cur.capture.systemEnabled) {
      const fb = formatAudioFeedback("all-sources-disabled");
      feedback.formatted(fb);
      setError(fb.message);
      setReadinessOpen(true);
      return;
    }

    setError(null);
    ttsController.stop();
    feedback.resolveBannersByPrefix("audio:");
    setReadinessOpen(false);
    setStarting(true);
    try {
      await pipelineRef.current?.start();
      if (pipelineRef.current?.running) {
        setListening(true);
        setOverlayVisible(true);
        window.eave.overlay.setVisible(true);
        if (useStore.getState().settings?.overlay.autoHideMainOnListen) {
          window.eave.app.hideControl();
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

  const pauseSession = (): void => {
    if (useStore.getState().sessionContext.liveInterviewContext?.locked) {
      void persistLiveInterviewSessionState({ status: "paused" });
    }
    pipelineRef.current?.pauseListening();
    setListening(false);
    feedback.info("Listening paused (session preserved)", "session:paused");
  };

  const endSession = (): void => {
    const st = useStore.getState();
    if (st.sessionContext.liveInterviewContext?.locked) {
      void persistLiveInterviewSessionState({
        snapshot: st.sessionContext.liveInterviewContext,
        status: "completed",
      });
    }
    pipelineRef.current?.endSession("end-session");
    ttsController.stop();
    setLastFocus("");
    setListening(false);
    feedback.info("Session ended", "session:ended");
  };

  const stopGenerating = (): void => {
    if (pipelineRef.current?.cancelAnswerGeneration()) {
      feedback.info("Stopped generating answer", "answer:stopped");
    }
  };

  const handleModeChange = async (persona: ConversationPersonaId): Promise<void> => {
    setModeMenuOpen(false);
    try {
      const next = await window.eave.settings.set({
        context: { persona },
        workspace: {
          active: "conversation",
          lastConversationPersona: persona,
          experienceChosen: true,
        },
      });
      setSettings(next);
      feedback.info(`Mode: ${PERSONA_LABELS[persona]}`, "mode:changed");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save conversation mode. Try again.",
        "settings:save-failed",
      );
    }
  };

  const commitWorkspaceSwitch = useCallback(
    async (
      target: ExperienceWorkspace,
      opts?: { pendingLiveRecord?: LiveInterviewSessionRecord },
    ): Promise<void> => {
      if (switchingWorkspaceRef.current) return;
      switchingWorkspaceRef.current = true;
      setSwitchingWorkspace(true);
      ttsController.stop();
      setReadinessOpen(false);
      setModeMenuOpen(false);
      setOverflowOpen(false);

      try {
        const st = useStore.getState();
        const curSettings = st.settings;
        const currentWorkspace = resolveActiveWorkspace(curSettings);

        if (target === currentWorkspace && !opts?.pendingLiveRecord) {
          setView("session");
          if (curSettings && !curSettings.workspace?.experienceChosen) {
            const saved = await window.eave.settings
              .set({
                workspace: {
                  active: currentWorkspace,
                  lastConversationPersona: resolveConversationPersona(curSettings),
                  experienceChosen: true,
                },
              })
              .catch(() => null);
            if (saved) setSettings(saved);
          }
          return;
        }

        if (target === "live-interview") {
          if (st.activeInterviewSession) {
            if (st.activeInterviewSession.status === "active") {
              await pauseActiveInterview();
            }
            useStore.getState().setActiveInterviewSession(null);
            useStore.getState().setInterviewError(null);
            useStore.getState().setInterviewConsentRequired(false);
          }

          if (currentWorkspace === "conversation") {
            await flushConversationSave();
          }

          pipelineRef.current?.endSession("clear-session");
          setLastFocus("");
          setListening(false);
          const afterEnd = useStore.getState();
          afterEnd.clearConversation();
          if (opts?.pendingLiveRecord) {
            afterEnd.setPendingContinueLiveSession(opts.pendingLiveRecord);
            afterEnd.unlockLiveInterviewContext();
          } else {
            afterEnd.setPendingContinueLiveSession(null);
          }

          const saved = await window.eave.settings.set({
            context: { persona: "interview" },
            workspace: {
              active: "live-interview",
              lastConversationPersona: resolveConversationPersona(curSettings),
              experienceChosen: true,
            },
          });
          setSettings(saved);
          setView("session");
          return;
        }

        // Switching to Conversation workspace
        if (st.sessionContext.liveInterviewContext?.locked) {
          const updated = await persistLiveInterviewSessionState({
            snapshot: st.sessionContext.liveInterviewContext,
            status: "paused",
          });
          if (updated) setCareerProfile(updated);
        }

        pipelineRef.current?.endSession("clear-session");
        setLastFocus("");
        setListening(false);

        const afterEnd = useStore.getState();
        afterEnd.clearSessionContext();
        afterEnd.setPendingContinueLiveSession(null);
        afterEnd.setActiveLiveSessionRecordId(null);
        afterEnd.clearConversation();

        const targetPersona = resolveConversationPersona(curSettings);
        const saved = await window.eave.settings.set({
          context: { persona: targetPersona },
          workspace: {
            active: "conversation",
            lastConversationPersona: targetPersona,
            experienceChosen: true,
          },
        });
        setSettings(saved);
        setView("session");
        await hydrateSavedConversation();
      } catch (err) {
        feedback.error(
          sanitizeErrorText(err) || "Couldn't switch workspace cleanly. Please try again.",
          "workspace:switch-failed",
        );
      } finally {
        switchingWorkspaceRef.current = false;
        setSwitchingWorkspace(false);
      }
    },
    [flushConversationSave, hydrateSavedConversation, setListening, setSettings],
  );

  const requestWorkspaceSwitch = useCallback(
    (target: ExperienceWorkspace): void => {
      setReadinessOpen(false);
      setModeMenuOpen(false);
      setOverflowOpen(false);
      const st = useStore.getState();
      const currentWorkspace = resolveActiveWorkspace(st.settings);

      if (target === currentWorkspace) {
        setView("session");
        return;
      }

      if (st.listening) {
        setPendingWorkspaceSwitch({ target, reason: "listening" });
        return;
      }
      if (st.answering) {
        setPendingWorkspaceSwitch({ target, reason: "answering" });
        return;
      }
      if (st.activeInterviewSession?.status === "active") {
        setPendingWorkspaceSwitch({ target, reason: "practice-interview" });
        return;
      }
      if (
        currentWorkspace === "live-interview" &&
        st.sessionContext.liveInterviewContext?.locked &&
        (st.transcript.length > 0 || st.previousAnswers.length > 0 || st.answer.trim().length > 0)
      ) {
        setPendingWorkspaceSwitch({ target, reason: "locked-interview" });
        return;
      }

      void commitWorkspaceSwitch(target);
    },
    [commitWorkspaceSwitch],
  );

  const disableClickThrough = async (): Promise<void> => {
    window.eave.overlay.setClickThrough(false);
    try {
      const next = await window.eave.settings.set({ overlay: { clickThrough: false } });
      setSettings(next);
      feedback.info("Overlay unlocked", "overlay:unlock");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save overlay preference. Try again.",
        "settings:save-failed",
      );
    }
  };

  const triggerAnswer = useCallback((text?: string, opts?: AnswerOptions): void => {
    const p = pipelineRef.current;
    if (!p) return;
    if (p.getSessionState() !== "active") {
      if (!text) {
        p.answerLatest();
        return;
      }
      const st = useStore.getState();
      if (!p.startManualSessionWithId(st.activeThreadId || undefined)) return;
    }
    if (text) {
      setLastFocus(text);
      p.answer(text, opts);
    } else {
      p.answerLatest();
    }
  }, []);

  const triggerManual = useCallback((question: string): void => {
    const p = pipelineRef.current;
    if (!p) return;
    const clean = question.trim();
    if (!clean) return;
    const st = useStore.getState();
    if (p.getSessionState() !== "active" && !p.startManualSessionWithId(st.activeThreadId || undefined)) {
      return;
    }
    setLastFocus(clean);
    p.askManual(clean);
  }, []);

  const handleNewChat = useCallback(async (): Promise<void> => {
    const st = useStore.getState();
    if (st.answering) return;
    ttsController.stop();
    await flushConversationSave();
    pipelineRef.current?.endSession("clear-session");
    setLastFocus("");
    const latest = useStore.getState();
    latest.clearConversation();
    latest.setTemporaryChat(false);
    await window.eave.conversation?.setActive?.(null).catch(() => undefined);
    await refreshConversationThreads();
  }, [flushConversationSave, refreshConversationThreads]);

  const handleSelectConversationThread = useCallback(
    async (threadId: string): Promise<void> => {
      const st = useStore.getState();
      if (st.answering || st.listening) return;
      if (!st.temporaryChat && st.activeThreadId === threadId) return;
      ttsController.stop();
      await flushConversationSave();
      const loaded = await window.eave.conversation?.getThread?.(threadId).catch(() => null);
      if (!loaded) return;
      await window.eave.conversation?.setActive?.(threadId).catch(() => undefined);
      pipelineRef.current?.endSession("clear-session");
      setLastFocus(loaded.lastQuestion || "");
      const p = pipelineRef.current;
      if (!p) return;
      skipNextConversationSaveRef.current = true;
      useStore.getState().clearConversation();
      if (p.hydrateSavedConversation(loaded)) {
        useStore.getState().hydrateConversationThread(loaded, p.getSessionGeneration());
      }
      await refreshConversationThreads();
    },
    [flushConversationSave, refreshConversationThreads],
  );

  const handleRenameConversationThread = useCallback(
    async (threadId: string, newTitle: string): Promise<void> => {
      const updated = await window.eave.conversation
        ?.renameThread?.(threadId, newTitle)
        .catch(() => null);
      if (!updated) return;
      const st = useStore.getState();
      if (st.activeThreadId === updated.id) {
        st.setActiveThreadMeta({
          title: updated.title,
          titleAutoGenerated: updated.titleAutoGenerated,
        });
      }
      await refreshConversationThreads();
    },
    [refreshConversationThreads],
  );

  const handleTogglePinConversationThread = useCallback(
    async (threadId: string, pinned: boolean): Promise<void> => {
      const updated = await window.eave.conversation
        ?.pinThread?.(threadId, pinned)
        .catch(() => null);
      if (!updated) return;
      const st = useStore.getState();
      if (st.activeThreadId === updated.id) {
        st.setActiveThreadMeta({ pinned: updated.pinned });
      }
      await refreshConversationThreads();
    },
    [refreshConversationThreads],
  );

  const handleDeleteConversationThread = useCallback(
    async (threadId: string): Promise<void> => {
      const res = await window.eave.conversation?.deleteThread?.(threadId).catch(() => null);
      if (!res) return;
      useStore.getState().setConversationThreads(res.threads);
      if (useStore.getState().activeThreadId === threadId) {
        ttsController.stop();
        pipelineRef.current?.endSession("clear-session");
        setLastFocus("");
        useStore.getState().clearConversation();
        if (res.activeThreadId) {
          const next = await window.eave.conversation
            ?.getThread?.(res.activeThreadId)
            .catch(() => null);
          if (next && pipelineRef.current) {
            skipNextConversationSaveRef.current = true;
            if (pipelineRef.current.hydrateSavedConversation(next)) {
              useStore
                .getState()
                .hydrateConversationThread(next, pipelineRef.current.getSessionGeneration());
              setLastFocus(next.lastQuestion || "");
            }
          }
        }
      }
      feedback.info("Conversation deleted", "conversation:deleted");
    },
    [],
  );

  const handleToggleTemporaryChat = useCallback(async (): Promise<void> => {
    const st = useStore.getState();
    if (st.answering) return;
    ttsController.stop();
    if (!st.temporaryChat) {
      await flushConversationSave();
    }
    pipelineRef.current?.endSession("clear-session");
    setLastFocus("");
    const latest = useStore.getState();
    latest.clearConversation();
    const nextTemporary = !st.temporaryChat;
    latest.setTemporaryChat(nextTemporary);
    if (!nextTemporary) {
      await window.eave.conversation?.setActive?.(null).catch(() => undefined);
    }
  }, [flushConversationSave]);

  const handleEditAndResend = useCallback(
    (userMsgIndex: number, editedText: string): void => {
      const clean = editedText.trim();
      if (!clean) return;
      const st = useStore.getState();
      if (st.answering) return;
      st.truncateMessagesForEdit(userMsgIndex, clean);
      pipelineRef.current?.truncateHistoryForEdit(userMsgIndex);
      triggerManual(clean);
    },
    [triggerManual],
  );

  const handleBannerAction = useCallback(
    (kind: FeedbackActionKind): void => {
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
        case "open-tts-settings":
          openSettings("tts");
          break;
        case "retry-listen":
          void start();
          break;
        case "retry-answer": {
          const st = useStore.getState();
          triggerAnswer(st.activeQuestion || lastFocusRef.current || undefined, {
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
          setReadinessOpen(true);
          break;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openSettings, triggerAnswer],
  );

  const loadIntoSessionContext = useCallback((
    focus: string,
    instructions: string,
    lineage?: { sourceCvVersionId?: string; sourceCvName?: string; sourcePrepId?: string },
  ): void => {
    const patch = {
      focus,
      instructions,
      sourceCvVersionId: lineage?.sourceCvVersionId ?? "",
      sourceCvName: lineage?.sourceCvName ?? "",
      sourcePrepId: lineage?.sourcePrepId ?? "",
    };
    if (pipelineRef.current) {
      pipelineRef.current.setSessionContext(patch);
    } else {
      useStore.getState().setSessionContext(patch);
    }
  }, []);

  const handleContinueLiveSession = useCallback(
    (record: LiveInterviewSessionRecord): void => {
      void commitWorkspaceSwitch("live-interview", { pendingLiveRecord: record });
    },
    [commitWorkspaceSwitch],
  );

  const resetCareer = useCallback(async (): Promise<void> => {
    try {
      const fresh = await window.eave.career.reset();
      setCareerProfile(fresh);
      clearUnsavedCvDraft();
      clearPendingCvImport();
      clearSelectedCvVersionId();
      const st = useStore.getState();
      st.setActiveInterviewSession(null);
      st.setInterviewError(null);
      st.setInterviewConsentRequired(false);
      st.setPendingContinueLiveSession(null);
      st.setActiveLiveSessionRecordId(null);
      st.clearSessionContext();
      if (
        resolveActiveWorkspace(st.settings) === "live-interview" &&
        pipelineRef.current?.getSessionState() === "active"
      ) {
        pipelineRef.current.endSession("clear-session");
        setLastFocus("");
        setListening(false);
      }
      feedback.info("Career data and original documents cleared", "career:reset");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't reset Career records.",
        "career:reset-failed",
      );
    }
  }, [setListening]);

  const eraseAllLocalData = useCallback(async (): Promise<void> => {
    try {
      pipelineRef.current?.endSession("clear-session");
      setLastFocus("");
      setListening(false);
      const freshSettings = await window.eave.app.eraseAllData();
      clearUnsavedCvDraft();
      clearPendingCvImport();
      clearSelectedCvVersionId();
      const st = useStore.getState();
      st.setSettings(freshSettings);
      st.clearConversation();
      st.setActiveInterviewSession(null);
      st.setInterviewError(null);
      st.setInterviewConsentRequired(false);
      st.setPendingContinueLiveSession(null);
      st.setActiveLiveSessionRecordId(null);
      const freshCareer = await window.eave.career?.get().catch(() => null);
      if (freshCareer) setCareerProfile(freshCareer);
      feedback.resolveBannersByPrefix("ai:");
      feedback.resolveBanner("settings:save-failed");
      feedback.success("All local Eave data erased from this device", "app:erased-all");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't erase all local data. Check folder permissions and try again.",
        "app:erase-failed",
      );
    }
  }, [setListening]);

  const aiReadiness = useMemo(
    () => (settings ? isAiReady(settings) : { ready: false, reason: "" }),
    [settings],
  );

  const activeWorkspace = useMemo(
    () => resolveActiveWorkspace(settings),
    [settings],
  );
  const activeConversationMode = useMemo(
    () => resolveConversationPersona(settings),
    [settings],
  );

  const derivedReadiness = useMemo(() => {
    if (!settings) return null;
    const base = deriveDashboardReadiness({
      settings,
      diagnostics,
      connectionTest,
      micCheck,
      systemCheck,
      listening,
      transcribing,
      answering,
      sessionState,
      error,
    });
    if (
      activeWorkspace === "live-interview" &&
      !activeInterviewSession &&
      base.aiStatus !== "not-configured" &&
      base.kind !== "error" &&
      base.kind !== "checking-connection"
    ) {
      const locked = sessionContext.liveInterviewContext;
      if (!locked?.locked) {
        return {
          ...base,
          label: "Setup required",
          tone: "warning" as const,
          pulse: false,
        };
      }
      if (
        settings.llm.provider !== "ollama" &&
        !locked.externalAiConsented &&
        base.tone === "success"
      ) {
        return {
          ...base,
          label: "Consent needed",
          tone: "warning" as const,
          pulse: false,
        };
      }
    }
    if (activeWorkspace === "conversation" && base.kind === "audio-needs-attention") {
      return {
        ...base,
        kind: base.aiStatus === "connected" ? ("ai-connected" as const) : ("ai-configured" as const),
        label: base.aiStatus === "connected" ? "AI connected" : "Check readiness",
        tone: base.aiStatus === "connected" ? ("success" as const) : ("neutral" as const),
        pulse: false,
      };
    }
    return base;
  }, [
    settings,
    activeWorkspace,
    diagnostics,
    connectionTest,
    micCheck,
    systemCheck,
    listening,
    transcribing,
    answering,
    sessionState,
    error,
    activeInterviewSession,
    sessionContext.liveInterviewContext,
  ]);

  if (!settings || !derivedReadiness) {
    return (
      <div className="grid h-screen place-items-center bg-bg-app font-body text-ink-muted">
        <div className="flex items-center gap-2.5">
          <EaveMark size={18} className="text-accent-text" />
          <span>Loading {APP_NAME}…</span>
        </div>
      </div>
    );
  }

  const ActiveModeIcon = MODE_ICONS[activeConversationMode];
  const toneClasses = getToneChipClasses(derivedReadiness.tone);
  const isMac = navigator.platform.toLowerCase().includes("mac");
  const modKey = isMac ? "⌘" : "Ctrl";
  const settingsBackLabel =
    returnView === "career"
      ? "Career"
      : activeWorkspace === "live-interview"
        ? "Live Interview"
        : "Conversation";
  const isLiveInterviewSetupActive =
    view === "session" &&
    activeWorkspace === "live-interview" &&
    !activeInterviewSession &&
    !sessionContext.liveInterviewContext?.locked;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg-app text-ink-primary">
      {/* Compact single-row application header (no overflow-hidden clipping anchored popovers) */}
      <header className="relative z-30 flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-bg-app px-3 sm:px-4">
        {/* Left: Brand + Workspace Navigation + Mode selector (or Settings back nav) */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          {view === "settings" ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setView(returnView)}>
                <ArrowLeft size={15} strokeWidth={ICON_STROKE} />
                <span>{settingsBackLabel}</span>
              </Button>
              <span className="h-4 w-px bg-line-subtle" aria-hidden="true" />
              <span className="font-title3 text-ink-primary">Settings</span>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2" translate="no">
                <EaveBrandTile size="sm" />
                <span className="hidden font-title2 text-ink-primary lg:inline">{APP_NAME}</span>
              </div>

              {/* Persistent Top-Level Workspace Switcher: Conversation | Live Interview | Career */}
              <div
                role="tablist"
                aria-label="Workspaces"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-line-subtle bg-bg-subtle p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "session" && activeWorkspace === "conversation"}
                  disabled={switchingWorkspace}
                  onClick={() => requestWorkspaceSwitch("conversation")}
                  className={`whitespace-nowrap rounded px-2 py-1 font-caption1 font-medium transition-colors sm:px-2.5 ${FOCUS_RING} ${
                    view === "session" && activeWorkspace === "conversation"
                      ? "bg-bg-elevated text-ink-primary shadow-sm"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Conversation
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "session" && activeWorkspace === "live-interview"}
                  disabled={switchingWorkspace}
                  onClick={() => requestWorkspaceSwitch("live-interview")}
                  className={`whitespace-nowrap rounded px-2 py-1 font-caption1 font-medium transition-colors sm:px-2.5 ${FOCUS_RING} ${
                    view === "session" && activeWorkspace === "live-interview"
                      ? "bg-bg-elevated text-ink-primary shadow-sm"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Live Interview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "career"}
                  disabled={switchingWorkspace}
                  onClick={() => {
                    setReadinessOpen(false);
                    setModeMenuOpen(false);
                    setOverflowOpen(false);
                    setView("career");
                  }}
                  className={`whitespace-nowrap rounded px-2 py-1 font-caption1 font-medium transition-colors sm:px-2.5 ${FOCUS_RING} ${
                    view === "career"
                      ? "bg-bg-elevated text-ink-primary shadow-sm"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Career
                </button>
              </div>

              {/* Conversation Style Selector (only inside Conversation workspace) */}
              {view === "session" && activeWorkspace === "conversation" && (
                <div className="relative min-w-0 shrink">
                  <button
                    type="button"
                    onClick={() => {
                      setReadinessOpen(false);
                      setOverflowOpen(false);
                      setModeMenuOpen((o) => !o);
                    }}
                    aria-haspopup="listbox"
                    aria-expanded={modeMenuOpen}
                    aria-label={`Conversation mode: ${PERSONA_LABELS[activeConversationMode]}`}
                    title={PERSONA_DESCRIPTIONS[activeConversationMode]}
                    className={`inline-flex h-btn-sm max-w-[116px] sm:max-w-[148px] items-center gap-1.5 rounded-md border bg-bg-surface px-2.5 font-body-strong transition-colors ${FOCUS_RING} ${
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
                    <span className="truncate">{PERSONA_LABELS[activeConversationMode]}</span>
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
                        const idx = CONVERSATION_PERSONA_IDS.indexOf(activeConversationMode);
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          void handleModeChange(
                            CONVERSATION_PERSONA_IDS[(idx + 1) % CONVERSATION_PERSONA_IDS.length],
                          );
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          void handleModeChange(
                            CONVERSATION_PERSONA_IDS[
                              (idx - 1 + CONVERSATION_PERSONA_IDS.length) %
                                CONVERSATION_PERSONA_IDS.length
                            ],
                          );
                        }
                      }}
                    >
                      <div className="px-2.5 pb-1.5 pt-1 font-caption1 font-medium text-ink-primary">
                        Conversation mode
                      </div>
                      {CONVERSATION_PERSONA_IDS.map((id) => {
                        const selected = id === activeConversationMode;
                        const ModeIcon = MODE_ICONS[id];
                        return (
                          <button
                            key={id}
                            role="option"
                            aria-selected={selected}
                            type="button"
                            onClick={() => void handleModeChange(id)}
                            className={`flex w-full items-start gap-2.5 rounded-md px-3 py-2 text-left transition-colors ${FOCUS_RING} ${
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
                              <div className="font-body-strong">
                                <span className={selected ? "text-accent-text" : "text-ink-primary"}>
                                  {PERSONA_LABELS[id]}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate font-caption1 leading-snug text-ink-secondary">
                                {PERSONA_DESCRIPTIONS[id]}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </Popover>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: Single Readiness Status + Utility Icons + Session Transport Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          {settings.overlay.clickThrough && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void disableClickThrough()}
              className="border-state-warning-border bg-state-warning-soft text-state-warning hover:border-state-warning"
              title={`Overlay is ignoring clicks. Click to unlock (${modKey}+Shift+C).`}
            >
              <ShieldCheck size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span className="hidden font-body-strong sm:inline">Unlock overlay</span>
            </Button>
          )}

          {/* Single truthful, actionable header readiness indicator (hidden on full-window Live Interview Setup) */}
          {view === "session" && !isLiveInterviewSetupActive && (
            <div className="relative">
              <button
                type="button"
                id="eave-readiness-chip"
                onClick={() => {
                  setModeMenuOpen(false);
                  setOverflowOpen(false);
                  if (derivedReadiness.aiStatus === "not-configured") {
                    openSettings("ai");
                    return;
                  }
                  setReadinessOpen((o) => !o);
                }}
                aria-expanded={
                  derivedReadiness.aiStatus === "not-configured" ? undefined : readinessOpen
                }
                aria-haspopup={
                  derivedReadiness.aiStatus === "not-configured" ? undefined : "dialog"
                }
                title={
                  derivedReadiness.aiStatus === "not-configured"
                    ? "Click to configure AI provider"
                    : derivedReadiness.aiDetail
                }
                className={`inline-flex h-btn-sm max-w-[180px] min-[880px]:max-w-[210px] items-center gap-1.5 rounded-full border px-2.5 font-caption1 font-medium transition-colors ${FOCUS_RING} ${toneClasses.chip}`}
              >
                {derivedReadiness.kind === "checking-connection" ? (
                  <Spinner size={11} className="shrink-0" />
                ) : (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${toneClasses.dot} ${
                      derivedReadiness.pulse ? "animate-pulse-soft" : ""
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{derivedReadiness.label}</span>
                {derivedReadiness.aiStatus !== "not-configured" && (
                  <ChevronDown
                    size={12}
                    strokeWidth={ICON_STROKE}
                    className={`shrink-0 opacity-70 transition-transform duration-150 ${
                      readinessOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                )}
              </button>

              {readinessOpen && (
                <SetupPopover
                  open={readinessOpen}
                  onClose={() => setReadinessOpen(false)}
                  onOpenSettings={openSettings}
                  readiness={derivedReadiness}
                  onTestAiConnection={runAiConnectionTest}
                />
              )}
            </div>
          )}

          {/* Direct utility buttons >= 880px */}
          <div className="hidden items-center gap-1 min-[880px]:flex">
            <Tooltip label={`Overlay (${modKey}+\\)`}>
              <IconButton
                size="sm"
                variant="bordered"
                onClick={() => {
                  window.eave.overlay.toggle();
                  setOverlayVisible((v) => !v);
                }}
                aria-label="Toggle floating assistant"
                aria-pressed={overlayVisible}
              >
                <PictureInPicture2 size={15} strokeWidth={ICON_STROKE} />
              </IconButton>
            </Tooltip>

            {view !== "settings" && (
              <Tooltip label="Settings">
                <IconButton
                  size="sm"
                  variant="bordered"
                  onClick={() => openSettings("ai")}
                  aria-label="Settings"
                >
                  <SlidersHorizontal size={15} strokeWidth={ICON_STROKE} />
                </IconButton>
              </Tooltip>
            )}
          </div>

          {/* Overflow utilities menu < 880px so header never crowds or overlaps at compact widths */}
          <div className="relative min-[880px]:hidden">
            <IconButton
              size="sm"
              variant="bordered"
              onClick={() => {
                setModeMenuOpen(false);
                setReadinessOpen(false);
                setOverflowOpen((o) => !o);
              }}
              aria-label="More options"
              aria-expanded={overflowOpen}
              aria-haspopup="menu"
            >
              <MoreHorizontal size={15} strokeWidth={ICON_STROKE} />
            </IconButton>
            <Popover
              open={overflowOpen}
              onClose={() => setOverflowOpen(false)}
              align="right"
              widthClass="w-[210px]"
              ariaLabel="More header options"
              role="menu"
              className="p-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOverflowOpen(false);
                  window.eave.overlay.toggle();
                  setOverlayVisible((v) => !v);
                }}
                className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left font-body text-ink-primary hover:bg-bg-hover ${FOCUS_RING}`}
              >
                <PictureInPicture2 size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Toggle overlay</span>
              </button>
              {view !== "settings" && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => openSettings("ai")}
                  className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left font-body text-ink-primary hover:bg-bg-hover ${FOCUS_RING}`}
                >
                  <SlidersHorizontal size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>Settings</span>
                </button>
              )}
            </Popover>
          </div>

          {/* Truthful Session Transport Controls (hidden during full-window Live Interview Setup) */}
          {view === "session" && activeWorkspace === "live-interview" && !isLiveInterviewSetupActive && (
            <div className="flex items-center gap-1.5" aria-live="polite">
              {listening ? (
                <>
                  <Button variant="secondary" size="sm" onClick={pauseSession}>
                    <Pause size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span className="font-body-strong">Pause</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={endSession}
                    aria-label="End session"
                    title="End the current listening session and clear active session state"
                    className="px-2 md:px-space-3"
                  >
                    <Square size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span className="hidden font-body-strong md:inline">End session</span>
                  </Button>
                </>
              ) : sessionState === "active" ? (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={starting}
                    onClick={() => void start()}
                  >
                    <Play size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span className="font-body-strong">Resume</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={endSession}
                    aria-label="End session"
                    title="End the paused session"
                    className="px-2 md:px-space-3"
                  >
                    <Square size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    <span className="hidden font-body-strong md:inline">End session</span>
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  loading={starting}
                  onClick={() => void start()}
                >
                  <Mic size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span className="font-body-strong">
                    {starting ? "Starting…" : "Start listening"}
                  </span>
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
            workspace={activeWorkspace}
            aiConfigured={aiReadiness.ready}
            aiConnectionFailed={derivedReadiness.aiStatus === "failed"}
            aiReason={aiReadiness.reason}
            focusQuestion={lastFocus}
            careerProfile={careerProfile}
            onCareerProfileUpdated={setCareerProfile}
            onOpenSettings={openSettings}
            onOpenCareer={() => setView("career")}
            onSwitchWorkspace={requestWorkspaceSwitch}
            onContinueLiveSession={handleContinueLiveSession}
            onOpenCvStudio={(draftId) => openCareer({ section: "cv", draftId })}
            onRetryCvImport={(pending) =>
              openCareer({
                section: "cv",
                openImport: true,
                resumeImportStagingId:
                  pending?.stagedFileAvailable && pending.stagingId ? pending.stagingId : undefined,
                resumeImportMode: pending?.mode,
              })
            }
            onOpenInterviewPrep={() => openCareer({ section: "interview-prep" })}
            onBannerAction={handleBannerAction}
            onAnswerNow={() => triggerAnswer()}
            onStopGenerating={stopGenerating}
            onAnswerText={(text, opts) => triggerAnswer(text, opts)}
            onShorterAnswer={(text, opts) =>
              triggerAnswer(text, { ...opts, shorter: true, action: "shorter" })
            }
            onAskManual={triggerManual}
            onNewChat={() => void handleNewChat()}
            onSelectThread={(threadId) => void handleSelectConversationThread(threadId)}
            onRenameThread={(threadId, newTitle) =>
              handleRenameConversationThread(threadId, newTitle)
            }
            onTogglePinThread={(threadId, pinned) =>
              handleTogglePinConversationThread(threadId, pinned)
            }
            onDeleteThread={(threadId) => handleDeleteConversationThread(threadId)}
            onToggleTemporaryChat={() => void handleToggleTemporaryChat()}
            onEditAndResend={handleEditAndResend}
            onStartLiveInterview={start}
            onClear={() => {
              const cur = useStore.getState();
              const isInterview =
                resolveActiveWorkspace(cur.settings) === "live-interview" ||
                Boolean(cur.sessionContext.liveInterviewContext?.locked);
              pipelineRef.current?.endSession("clear-session");
              setLastFocus("");
              useStore.getState().clearConversation();
              if (!isInterview) {
                void handleNewChat();
              }
              feedback.resolveBannersByPrefix("ai:");
              feedback.info("Started a fresh session", "conversation:cleared");
            }}
          />
        ) : view === "career" ? (
          <Suspense
            fallback={
              <div className="grid h-full place-items-center bg-bg-app font-body text-ink-muted">
                Loading Career workspace…
              </div>
            }
          >
            <CareerWorkspace
              initialNavigation={careerNav}
              onOpenAiSettings={() => openSettings("ai")}
              onBackToSession={() => setView("session")}
              onOpenLiveInterview={() => requestWorkspaceSwitch("live-interview")}
              onContinueLiveSession={handleContinueLiveSession}
              onLoadIntoSessionContext={loadIntoSessionContext}
              onResetCareer={resetCareer}
            />
          </Suspense>
        ) : (
          <Suspense
            fallback={
              <div className="grid h-full place-items-center bg-bg-app font-body text-ink-muted">
                Loading Settings…
              </div>
            }
          >
            <SettingsPanel
              initialSection={settingsSection}
              onBannerAction={handleBannerAction}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onOpenCareer={openCareer}
              onResetCareer={resetCareer}
              onEraseAllData={eraseAllLocalData}
            />
          </Suspense>
        )}
      </main>

      <ToastViewport />
      {onboardingOpen && (
        <OnboardingModal
          open={onboardingOpen}
          onClose={() => {
            setOnboardingOpen(false);
            // Show experience selection once after onboarding completes (not skipped)
            const st = useStore.getState();
            const onboarding = st.settings?.onboarding;
            if (
              onboarding?.completed &&
              !onboarding?.skipped &&
              !st.settings?.workspace?.experienceChosen
            ) {
              setExperienceSelectionOpen(true);
            }
          }}
        />
      )}
      {experienceSelectionOpen && (
        <ExperienceSelectionModal
          open={experienceSelectionOpen}
          onClose={() => {
            setExperienceSelectionOpen(false);
            const cur = useStore.getState().settings;
            void window.eave.settings
              .set({
                workspace: {
                  active: resolveActiveWorkspace(cur),
                  lastConversationPersona: resolveConversationPersona(cur),
                  experienceChosen: true,
                },
              })
              .catch(() => undefined);
          }}
          onSelect={(experience) => {
            setExperienceSelectionOpen(false);
            void commitWorkspaceSwitch(experience);
          }}
        />
      )}
      {pendingWorkspaceSwitch && (
        <Dialog
          open={Boolean(pendingWorkspaceSwitch)}
          onClose={() => setPendingWorkspaceSwitch(null)}
          title={
            pendingWorkspaceSwitch.target === "conversation"
              ? "Switch to Conversation?"
              : "Switch to Live Interview?"
          }
          description={
            pendingWorkspaceSwitch.reason === "listening"
              ? "Live audio capture is currently running. Switching will stop audio capture, save your active session state, and open the selected workspace."
              : pendingWorkspaceSwitch.reason === "answering"
                ? "Eave is currently generating an answer. Switching will stop generation, save any completed history, and switch workspaces."
                : pendingWorkspaceSwitch.reason === "practice-interview"
                  ? "An active Practice Interview is in progress. Switching will pause and preserve your Practice Interview progress in Career Interview History before opening Live Interview."
                  : "Your Live Interview session progress will be saved as paused in Career Interview History and cleared from the live screen before returning to Conversation."
          }
          footer={
            <>
              <Button
                data-dialog-safe="true"
                variant="ghost"
                size="sm"
                onClick={() => setPendingWorkspaceSwitch(null)}
              >
                Stay here
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={switchingWorkspace}
                onClick={() => {
                  const target = pendingWorkspaceSwitch.target;
                  setPendingWorkspaceSwitch(null);
                  void commitWorkspaceSwitch(target);
                }}
              >
                {pendingWorkspaceSwitch.reason === "listening"
                  ? "Stop audio & switch"
                  : "Switch workspace"}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
