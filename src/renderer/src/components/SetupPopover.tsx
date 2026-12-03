import { useEffect, useRef, useState } from "react";
import { formatAudioFeedback } from "@shared/feedback";
import { AudioProbe, formatAudioError } from "../lib/audio";
import { feedback } from "../lib/feedbackService";
import { formatProviderLabel, isAiReady } from "../lib/readiness";
import { useStore, type CheckStatus } from "../store";
import type { SettingsSection } from "../control/SettingsPanel";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  ICON_STROKE,
} from "./icons";
import { Button, FOCUS_RING, LevelMeter, Popover, Spinner } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenOnboarding?: () => void;
}

/**
 * Anchored "Before you start" setup popover triggered by the header readiness pill.
 * Wired strictly to real provider configuration and live AudioProbe diagnostics.
 */
export function SetupPopover({
  open,
  onClose,
  onOpenSettings,
  onOpenOnboarding,
}: Props): JSX.Element | null {
  const settings = useStore((s) => s.settings);
  const listening = useStore((s) => s.listening);
  const micCheck = useStore((s) => s.micCheck);
  const systemCheck = useStore((s) => s.systemCheck);
  const setMicCheck = useStore((s) => s.setMicCheck);
  const setSystemCheck = useStore((s) => s.setSystemCheck);

  const [testingMic, setTestingMic] = useState(false);
  const [testingSystem, setTestingSystem] = useState(false);
  const micProbeRef = useRef<AudioProbe | null>(null);
  const systemProbeRef = useRef<AudioProbe | null>(null);

  const stopAllProbes = (): void => {
    if (micProbeRef.current) {
      micProbeRef.current.stop();
      micProbeRef.current = null;
      setTestingMic(false);
      setMicCheck({ level: 0 });
      const cur = useStore.getState().micCheck;
      if (cur.status === "checking") {
        setMicCheck({
          status: cur.signalDetected ? "ready" : "needs-attention",
          message: cur.signalDetected ? "Working" : formatAudioFeedback("mic-no-signal").message,
        });
      }
    }
    if (systemProbeRef.current) {
      systemProbeRef.current.stop();
      systemProbeRef.current = null;
      setTestingSystem(false);
      setSystemCheck({ level: 0 });
      const cur = useStore.getState().systemCheck;
      if (cur.status === "checking") {
        setSystemCheck({
          status: cur.signalDetected ? "ready" : "needs-attention",
          message: cur.signalDetected
            ? "Working"
            : formatAudioFeedback("system-no-signal").message,
        });
      }
    }
  };

  // Stop probes if the popover closes, unmounts, or live listening starts.
  useEffect(() => {
    if (!open || listening) {
      stopAllProbes();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, listening]);

  useEffect(() => {
    return () => {
      micProbeRef.current?.stop();
      systemProbeRef.current?.stop();
    };
  }, []);

  if (!settings) return null;

  const ai = isAiReady(settings);
  const micStatus: CheckStatus =
    listening && settings.capture.micEnabled ? "ready" : micCheck.status;
  const sysStatus: CheckStatus =
    listening && settings.capture.systemEnabled ? "ready" : systemCheck.status;

  const toggleMicTest = async (): Promise<void> => {
    if (testingMic) {
      micProbeRef.current?.stop();
      micProbeRef.current = null;
      setTestingMic(false);
      setMicCheck({ level: 0 });
      const cur = useStore.getState().micCheck;
      if (cur.status === "checking") {
        setMicCheck({
          status: cur.signalDetected ? "ready" : "needs-attention",
          message: cur.signalDetected
            ? "Working"
            : "No voice signal detected — check your mic.",
        });
      }
      return;
    }

    setTestingMic(true);
    setMicCheck({
      status: "checking",
      message: "Speak now to confirm signal…",
      level: 0,
      signalDetected: false,
    });

    const probe = new AudioProbe();
    micProbeRef.current = probe;
    try {
      const { label } = await probe.start("microphone", {
        micDeviceId: settings.capture.micDeviceId || undefined,
        onLevel: (level, detected) => {
          if (detected) feedback.resolveBannersByPrefix("audio:mic-");
          setMicCheck({
            level,
            signalDetected: detected,
            status: detected ? "ready" : "checking",
            message: detected ? `Working · ${label}` : "Speak now to confirm signal…",
          });
        },
        onEnded: () => {
          setTestingMic(false);
          setMicCheck({
            status: "needs-attention",
            level: 0,
            message: "Microphone disconnected during test.",
          });
        },
      });
      setMicCheck({ sourceLabel: label });
    } catch (err) {
      probe.stop();
      micProbeRef.current = null;
      setTestingMic(false);
      setMicCheck({
        status: "needs-attention",
        level: 0,
        signalDetected: false,
        message: formatAudioError("microphone", err),
      });
    }
  };

  const toggleSystemTest = async (): Promise<void> => {
    if (testingSystem) {
      systemProbeRef.current?.stop();
      systemProbeRef.current = null;
      setTestingSystem(false);
      setSystemCheck({ level: 0 });
      const cur = useStore.getState().systemCheck;
      if (cur.status === "checking") {
        setSystemCheck({
          status: cur.signalDetected ? "ready" : "needs-attention",
          message: cur.signalDetected
            ? "Working"
            : "Connected, but no audio played during test.",
        });
      }
      return;
    }

    setTestingSystem(true);
    setSystemCheck({
      status: "checking",
      message: "Play audio or voice to confirm…",
      level: 0,
      signalDetected: false,
    });

    const probe = new AudioProbe();
    systemProbeRef.current = probe;
    try {
      const { label } = await probe.start("system", {
        onLevel: (level, detected) => {
          if (detected) feedback.resolveBannersByPrefix("audio:system-");
          setSystemCheck({
            level,
            signalDetected: detected,
            status: detected ? "ready" : "checking",
            message: detected ? `Working · ${label}` : "Play audio or voice to confirm…",
          });
        },
        onEnded: () => {
          setTestingSystem(false);
          setSystemCheck({
            status: "needs-attention",
            level: 0,
            message: "Call audio sharing stopped.",
          });
        },
      });
      setSystemCheck({ sourceLabel: label });
    } catch (err) {
      probe.stop();
      systemProbeRef.current = null;
      setTestingSystem(false);
      setSystemCheck({
        status: "needs-attention",
        level: 0,
        signalDetected: false,
        message: formatAudioError("system", err),
      });
    }
  };

  const aiSubtitle = ai.ready ? formatProviderLabel(settings) : "Not configured";
  const micSubtitle =
    listening && settings.capture.micEnabled
      ? "Listening live"
      : micCheck.message || "Not tested";
  const sysSubtitle =
    listening && settings.capture.systemEnabled
      ? "Listening live"
      : systemCheck.message || "Not tested";

  return (
    <Popover
      open={open}
      onClose={onClose}
      align="right"
      widthClass="w-[318px]"
      ariaLabel="Setup checklist"
      role="dialog"
    >
      <div className="px-3.5 pb-2 pt-3 text-[12px] font-medium text-ink-muted">
        Before you start
      </div>

      {/* 1. AI provider */}
      <div className="flex items-center gap-3 border-t border-line-subtle px-3.5 py-2.5">
        <RowStatusIcon status={ai.ready ? "ready" : "not-configured"} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-ink-primary">AI provider</div>
          <div className="truncate text-[12px] text-ink-muted" title={aiSubtitle}>
            {aiSubtitle}
          </div>
        </div>
        <Button
          variant={ai.ready ? "ghost" : "secondary"}
          size="sm"
          className="h-[26px] px-2.5 text-[12px]"
          onClick={() => {
            onClose();
            onOpenSettings("ai");
          }}
        >
          {ai.ready ? "Change" : "Configure"}
        </Button>
      </div>

      {/* 2. Microphone */}
      <div className="border-t border-line-subtle px-3.5 py-2.5">
        <div className="flex items-center gap-3">
          <RowStatusIcon status={micStatus} />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink-primary">Microphone</div>
            <div
              className={`truncate text-[12px] ${
                micStatus === "needs-attention" ? "text-state-warning" : "text-ink-muted"
              }`}
              title={micSubtitle}
            >
              {micSubtitle}
            </div>
          </div>
          <Button
            variant={micStatus === "ready" && !testingMic ? "ghost" : "secondary"}
            size="sm"
            disabled={listening}
            className="h-[26px] px-2.5 text-[12px]"
            onClick={() => void toggleMicTest()}
          >
            {testingMic ? "Stop" : micStatus === "ready" ? "Retest" : "Test"}
          </Button>
        </div>
        {testingMic && (
          <div className="mt-2 pl-[30px]">
            <LevelMeter level={micCheck.level} active={testingMic} label="Mic level" />
          </div>
        )}
      </div>

      {/* 3. Call audio */}
      <div className="border-t border-line-subtle px-3.5 py-2.5">
        <div className="flex items-center gap-3">
          <RowStatusIcon status={sysStatus} />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink-primary">Call audio</div>
            <div
              className={`truncate text-[12px] ${
                sysStatus === "needs-attention" ? "text-state-warning" : "text-ink-muted"
              }`}
              title={sysSubtitle}
            >
              {sysSubtitle}
            </div>
          </div>
          <Button
            variant={sysStatus === "ready" && !testingSystem ? "ghost" : "secondary"}
            size="sm"
            disabled={listening}
            className="h-[26px] px-2.5 text-[12px]"
            onClick={() => void toggleSystemTest()}
          >
            {testingSystem ? "Stop" : sysStatus === "ready" ? "Retest" : "Test"}
          </Button>
        </div>
        {testingSystem && (
          <div className="mt-2 pl-[30px]">
            <LevelMeter level={systemCheck.level} active={testingSystem} label="Call level" />
          </div>
        )}
      </div>

      {/* Quiet link to full audio device selection & voice sensitivity */}
      <div className="border-t border-line-subtle px-3.5 py-2">
        <button
          type="button"
          onClick={() => {
            stopAllProbes();
            onClose();
            onOpenSettings("audio");
          }}
          className={`flex w-full items-center justify-between rounded-md py-0.5 text-[12px] text-ink-muted transition-colors hover:text-ink-primary ${FOCUS_RING}`}
        >
          <span>Audio devices &amp; diagnostics</span>
          <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        {onOpenOnboarding && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenOnboarding();
            }}
            className={`mt-1.5 flex w-full items-center justify-between rounded-md py-0.5 text-[12px] text-accent-text transition-colors hover:opacity-85 ${FOCUS_RING}`}
          >
            <span>Open 3-step setup guide</span>
            <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onClose();
            window.keet.app.panicToggle();
          }}
          className={`mt-1.5 flex w-full items-center justify-between rounded-md py-0.5 text-[12px] text-ink-muted transition-colors hover:text-ink-primary ${FOCUS_RING}`}
        >
          <span>Hide all Eave windows (restore from tray)</span>
          <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
      </div>
    </Popover>
  );
}

function RowStatusIcon({ status }: { status: CheckStatus }): JSX.Element {
  if (status === "ready") {
    return (
      <CheckCircle2
        size={18}
        strokeWidth={ICON_STROKE}
        className="shrink-0 text-state-success"
        aria-hidden="true"
      />
    );
  }
  if (status === "checking") {
    return <Spinner size={16} className="shrink-0 text-accent-text" />;
  }
  if (status === "needs-attention") {
    return (
      <AlertTriangle
        size={17}
        strokeWidth={ICON_STROKE}
        className="shrink-0 text-state-warning"
        aria-hidden="true"
      />
    );
  }
  return (
    <CircleDashed
      size={18}
      strokeWidth={ICON_STROKE}
      className="shrink-0 text-ink-muted"
      aria-hidden="true"
    />
  );
}
