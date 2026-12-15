import { useCallback, useEffect, useRef, useState } from "react";
import { formatSttError, sanitizeErrorText } from "../../../shared/feedback";
import {
  isCloudSttProvider,
  STT_PROVIDER_CATALOG,
  type RendererSettings,
} from "../../../shared/types";
import { useStore } from "../store";
import { transcribeUtterance } from "./stt";
import { ttsController } from "./ttsController";
import { VoiceDictationController } from "./voiceDictation";

export type DictationPhase = "idle" | "requesting" | "recording" | "transcribing";

export interface DictationErrorState {
  message: string;
  actionKind?: "open-speech-settings" | "open-audio-settings";
}

const NOISE_ONLY_RE =
  /^([[(]?\s*(blank_audio|silence|inaudible|music|applause|noise)\s*[\])]?|\.{2,}|\W+)$/i;

function cleanDictatedText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean || NOISE_ONLY_RE.test(clean)) return "";
  return clean;
}

export function useVoiceDictation(opts: {
  settings: RendererSettings | null;
  onTranscribed: (text: string) => void;
}) {
  const { settings, onTranscribed } = opts;
  const listening = useStore((s) => s.listening);

  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [level, setLevel] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<DictationErrorState | null>(null);

  const controllerRef = useRef<VoiceDictationController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onTranscribedRef = useRef(onTranscribed);
  onTranscribedRef.current = onTranscribed;
  const stopAndTranscribeRef = useRef<() => Promise<void>>(async () => {});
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
  }, []);

  const cancel = useCallback((): void => {
    controllerRef.current?.cancel();
    controllerRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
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

  // Automatically release mic dictation if Live Interview listening starts or component unmounts.
  useEffect(() => {
    if (listening && phase !== "idle") {
      cancel();
    }
  }, [listening, phase, cancel]);

  useEffect(() => {
    return () => {
      controllerRef.current?.cancel();
      abortRef.current?.abort();
    };
  }, []);

  const stopAndTranscribe = useCallback(async (): Promise<void> => {
    const ctrl = controllerRef.current;
    if (!ctrl) {
      setPhase("idle");
      return;
    }
    const samples16k = ctrl.stop();
    controllerRef.current = null;
    resetMeterState();

    if (samples16k.length === 0) {
      setPhase("idle");
      setError({
        message: "No speech detected. Hold a brief pause before stopping or speak closer to your mic.",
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

    try {
      const raw = await transcribeUtterance(curSettings, "you", samples16k, ac.signal);
      if (ac.signal.aborted) return;
      const cleaned = cleanDictatedText(raw);
      if (!cleaned) {
        setError({
          message: "No clear speech was recognized. Try again or type your message below.",
        });
        return;
      }
      onTranscribedRef.current(cleaned);
    } catch (err) {
      if (
        ac.signal.aborted ||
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
      if (abortRef.current === ac) {
        abortRef.current = null;
      }
      setPhase("idle");
    }
  }, [resetMeterState]);

  stopAndTranscribeRef.current = stopAndTranscribe;

  const startRecording = useCallback(async (): Promise<void> => {
    if (phase !== "idle") return;
    const curSettings = settingsRef.current;
    if (!curSettings) return;

    if (useStore.getState().listening) {
      setError({
        message: "Live Interview listening is active. Pause or stop listening before dictating here.",
      });
      return;
    }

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
      window.keet?.whisper?.getStatus
    ) {
      try {
        const whisperStatus = await window.keet.whisper.getStatus(curSettings.stt.model);
        if (whisperStatus.state !== "ready") {
          setError({
            message:
              whisperStatus.state === "not-installed"
                ? "Local Whisper model is not installed yet. Install it in Speech recognition settings (or onboarding) before dictating."
                : whisperStatus.message || "Local Whisper is not ready yet.",
            actionKind: "open-speech-settings",
          });
          return;
        }
      } catch {
        // Proceed cleanly; transcribe call reports specific error if bridge is unavailable.
      }
    }

    const ctrl = new VoiceDictationController({
      micDeviceId: curSettings.capture.micDeviceId || undefined,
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
      onMaxDurationReached: () => {
        void stopAndTranscribeRef.current();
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
        setPhase("recording");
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
    error,
    clearError: () => setError(null),
    startRecording,
    stopAndTranscribe,
    cancel,
  };
}
