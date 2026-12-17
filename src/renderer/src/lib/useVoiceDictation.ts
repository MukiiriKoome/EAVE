import { useCallback, useEffect, useRef, useState } from "react";
import { formatSttError, sanitizeErrorText } from "../../../shared/feedback";
import { DEFAULT_TTS_SETTINGS } from "../../../shared/tts";
import {
  isCloudSttProvider,
  STT_PROVIDER_CATALOG,
  type RendererSettings,
} from "../../../shared/types";
import { useStore } from "../store";
import { transcribeUtterance } from "./stt";
import { ttsController } from "./ttsController";
import {
  DEFAULT_PAUSE_SILENCE_MS,
  VoiceDictationController,
  type DictationVadState,
} from "./voiceDictation";

export type DictationPhase =
  | "idle"
  | "requesting"
  | "listening"
  | "speaking"
  | "waiting_pause"
  | "transcribing"
  | "submitting";

export interface DictationErrorState {
  message: string;
  actionKind?: "open-speech-settings" | "open-audio-settings";
}

const NOISE_ONLY_RE =
  /^([[(]?\s*(blank_audio|silence|inaudible|music|applause|noise)\s*[\])]?|\.{2,}|\W+)$/i;

export function cleanDictatedText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean || NOISE_ONLY_RE.test(clean)) return "";
  return clean;
}

export function isActiveRecordingPhase(phase: DictationPhase): boolean {
  return phase === "listening" || phase === "speaking" || phase === "waiting_pause";
}

export function useVoiceDictation(opts: {
  settings: RendererSettings | null;
  sessionScopeKey?: string;
  onTranscribed: (text: string) => void;
  onAutoSubmit?: (text: string) => Promise<void> | void;
}) {
  const { settings, sessionScopeKey = "default", onTranscribed, onAutoSubmit } = opts;
  const listening = useStore((s) => s.listening);

  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [level, setLevel] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [pauseProgress, setPauseProgress] = useState(0);
  const [partialTranscript, setPartialTranscript] = useState("");
  const [error, setError] = useState<DictationErrorState | null>(null);

  const controllerRef = useRef<VoiceDictationController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const partialAbortRef = useRef<AbortController | null>(null);
  const partialInFlightRef = useRef(false);
  const finalizingRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const scopeKeyRef = useRef(sessionScopeKey);
  scopeKeyRef.current = sessionScopeKey;
  const onTranscribedRef = useRef(onTranscribed);
  onTranscribedRef.current = onTranscribed;
  const onAutoSubmitRef = useRef(onAutoSubmit);
  onAutoSubmitRef.current = onAutoSubmit;
  const finalizeRecordingRef = useRef<(mode: "auto" | "submit-now" | "edit") => Promise<void>>(
    async () => {},
  );

  const smoothedLevelRef = useRef(0);
  const flushedLevelRef = useRef(0);
  const lastLevelFlushRef = useRef(0);
  const lastElapsedSecRef = useRef(-1);

  const resetMeterState = useCallback((): void => {
    smoothedLevelRef.current = 0;
    flushedLevelRef.current = 0;
    lastLevelFlushRef.current = 0;
    lastElapsedSecRef.current = -1;
    setLevel(0);
    setElapsedMs(0);
    setPauseProgress(0);
    setPartialTranscript("");
  }, []);

  const cancel = useCallback((): void => {
    finalizingRef.current = false;
    controllerRef.current?.cancel();
    controllerRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    partialAbortRef.current?.abort();
    partialAbortRef.current = null;
    partialInFlightRef.current = false;
    setPhase("idle");
    resetMeterState();
  }, [resetMeterState]);

  // Allow pressing Escape while dictating/requesting to cancel cleanly without mouse travel.
  useEffect(() => {
    if (phase === "idle") return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, cancel]);

  // Cancel dictation immediately if Live Interview listening activates.
  useEffect(() => {
    if (listening && phase !== "idle") {
      cancel();
    }
  }, [listening, phase, cancel]);

  useEffect(() => {
    return () => {
      controllerRef.current?.cancel();
      abortRef.current?.abort();
      partialAbortRef.current?.abort();
    };
  }, []);

  const finalizeRecording = useCallback(
    async (mode: "auto" | "submit-now" | "edit"): Promise<void> => {
      if (finalizingRef.current) return;
      const ctrl = controllerRef.current;
      if (!ctrl) {
        setPhase("idle");
        return;
      }

      finalizingRef.current = true;
      const capturedScopeKey = scopeKeyRef.current;

      partialAbortRef.current?.abort();
      partialAbortRef.current = null;
      partialInFlightRef.current = false;

      const samples16k = ctrl.stop();
      controllerRef.current = null;
      resetMeterState();

      try {
        if (samples16k.length === 0) {
          setPhase("idle");
          setError({
            message:
              "No speech detected. Speak clearly near your microphone before pausing or stopping.",
          });
          return;
        }

        const curSettings = settingsRef.current;
        if (!curSettings) {
          setPhase("idle");
          return;
        }

        setPhase("transcribing");
        setError(null);
        const ac = new AbortController();
        abortRef.current = ac;

        const raw = await transcribeUtterance(curSettings, "you", samples16k, ac.signal);
        if (ac.signal.aborted || scopeKeyRef.current !== capturedScopeKey) {
          return;
        }

        const cleaned = cleanDictatedText(raw);
        if (!cleaned) {
          setError({
            message: "No clear speech was recognized. Try again or type your message below.",
          });
          return;
        }

        const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(curSettings.tts ?? {}) };
        const shouldAutoSubmit =
          mode === "submit-now" || (mode === "auto" && ttsCfg.autoSubmitOnPause !== false);

        if (shouldAutoSubmit && onAutoSubmitRef.current) {
          setPhase("submitting");
          await onAutoSubmitRef.current(cleaned);
        } else {
          onTranscribedRef.current(cleaned);
        }
      } catch (err) {
        if (
          abortRef.current?.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        const msg = sanitizeErrorText(err) || "Could not transcribe microphone recording.";
        const needsSpeechSettings =
          /not installed|missing|corrupt|checksum|runtime|api key|external ai/i.test(msg);
        setError({
          message: msg,
          actionKind: needsSpeechSettings ? "open-speech-settings" : undefined,
        });
      } finally {
        abortRef.current = null;
        finalizingRef.current = false;
        setPhase("idle");
      }
    },
    [resetMeterState],
  );

  finalizeRecordingRef.current = finalizeRecording;

  const stopAndTranscribe = useCallback(async (): Promise<void> => {
    const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(settingsRef.current?.tts ?? {}) };
    await finalizeRecording(ttsCfg.autoSubmitOnPause !== false ? "auto" : "edit");
  }, [finalizeRecording]);

  const stopAndSubmitNow = useCallback(async (): Promise<void> => {
    await finalizeRecording("submit-now");
  }, [finalizeRecording]);

  const startRecording = useCallback(async (): Promise<void> => {
    if (phase !== "idle" || finalizingRef.current) return;
    const curSettings = settingsRef.current;
    if (!curSettings) return;

    if (useStore.getState().listening) {
      setError({
        message: "Live Interview listening is active. Pause or stop listening before dictating here.",
      });
      return;
    }

    // Interrupt any AI read-aloud immediately so the user can speak naturally.
    ttsController.stop();
    setError(null);
    resetMeterState();

    if (isCloudSttProvider(curSettings.stt.provider)) {
      const apiKeyProvider = STT_PROVIDER_CATALOG[curSettings.stt.provider].apiKeyProvider;
      if (apiKeyProvider && !curSettings.apiKeyStatus[apiKeyProvider]?.configured) {
        setError({
          message: formatSttError(curSettings.stt.provider, null, { missingKey: true }).message,
          actionKind: "open-speech-settings",
        });
        return;
      }
    }

    if (
      curSettings.stt.provider === "local-whisper" &&
      typeof window !== "undefined" &&
      window.eave?.whisper?.getStatus
    ) {
      try {
        const whisperStatus = await window.eave.whisper.getStatus(curSettings.stt.model);
        if (whisperStatus.state !== "ready") {
          setError({
            message:
              whisperStatus.state === "not-installed"
                ? "Local Whisper model is not installed yet. Install it in Speech recognition settings (or use a fast cloud STT provider) before dictating."
                : whisperStatus.message || "Local Whisper is not ready yet.",
            actionKind: "open-speech-settings",
          });
          return;
        }
      } catch {
        // Proceed cleanly; transcribe call reports specific error if bridge is unavailable.
      }
    }

    const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(curSettings.tts ?? {}) };
    const capturedScopeKey = scopeKeyRef.current;

    const ctrl = new VoiceDictationController({
      micDeviceId: curSettings.capture.micDeviceId || undefined,
      autoSubmitOnPause: ttsCfg.autoSubmitOnPause !== false,
      pauseSilenceMs: ttsCfg.pauseSilenceMs || DEFAULT_PAUSE_SILENCE_MS,
      vadThreshold: curSettings.capture.vadThreshold || 0.015,
      isLiveListeningActiveFn: () => useStore.getState().listening,
      onLevel: (rawLvl) => {
        const boosted = Math.min(1, rawLvl * 6);
        const smoothed = smoothedLevelRef.current * 0.58 + boosted * 0.42;
        smoothedLevelRef.current = smoothed;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        if (
          now - lastLevelFlushRef.current >= 65 &&
          Math.abs(smoothed - flushedLevelRef.current) >= 0.015
        ) {
          lastLevelFlushRef.current = now;
          flushedLevelRef.current = smoothed;
          setLevel(smoothed);
        }
      },
      onElapsedMs: (ms) => {
        const sec = Math.floor(ms / 1000);
        if (sec !== lastElapsedSecRef.current) {
          lastElapsedSecRef.current = sec;
          setElapsedMs(sec * 1000);
        }
      },
      onVadStateChange: (vadState: DictationVadState, nextPauseProgress: number) => {
        if (controllerRef.current !== ctrl) return;
        setPhase(vadState);
        setPauseProgress(nextPauseProgress);
      },
      onPartialAudioReady: (samples16k) => {
        // Show non-blocking live preview on fast Cloud STT; skip on CPU Local Whisper to avoid contending with final inference.
        const latestSettings = settingsRef.current;
        if (
          !latestSettings ||
          !isCloudSttProvider(latestSettings.stt.provider) ||
          partialInFlightRef.current ||
          finalizingRef.current ||
          controllerRef.current !== ctrl
        ) {
          return;
        }
        partialInFlightRef.current = true;
        const ac = new AbortController();
        partialAbortRef.current = ac;
        void transcribeUtterance(latestSettings, "you", samples16k, ac.signal)
          .then((raw) => {
            if (
              ac.signal.aborted ||
              controllerRef.current !== ctrl ||
              scopeKeyRef.current !== capturedScopeKey
            ) {
              return;
            }
            const clean = cleanDictatedText(raw);
            if (clean) setPartialTranscript(clean);
          })
          .catch(() => undefined)
          .finally(() => {
            partialInFlightRef.current = false;
            if (partialAbortRef.current === ac) partialAbortRef.current = null;
          });
      },
      onPauseSubmitRequested: () => {
        if (controllerRef.current !== ctrl) return;
        void finalizeRecordingRef.current("auto");
      },
      onMaxDurationReached: () => {
        if (controllerRef.current !== ctrl) return;
        void finalizeRecordingRef.current("auto");
      },
      onDisconnected: (msg) => {
        controllerRef.current = null;
        setPhase("idle");
        resetMeterState();
        setError({ message: msg, actionKind: "open-audio-settings" });
      },
    });
    controllerRef.current = ctrl;
    setPhase("requesting");

    try {
      await ctrl.start();
      if (controllerRef.current === ctrl && ctrl.isRecording()) {
        setPhase("listening");
      } else {
        setPhase("idle");
      }
    } catch (err) {
      if (controllerRef.current === ctrl) {
        controllerRef.current = null;
      }
      setPhase("idle");
      setError({
        message: sanitizeErrorText(err) || "Could not access your microphone.",
        actionKind: "open-audio-settings",
      });
    }
  }, [phase, resetMeterState]);

  return {
    phase,
    level,
    elapsedMs,
    pauseProgress,
    partialTranscript,
    error,
    clearError: () => setError(null),
    startRecording,
    stopAndTranscribe,
    stopAndSubmitNow,
    cancel,
  };
}
