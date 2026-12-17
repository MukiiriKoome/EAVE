import { useEffect, useRef, useState } from "react";
import type { LocalWhisperStatus } from "@shared/whisperModels";
import { getSttProviderLabel, STT_PROVIDER_CATALOG } from "@shared/types";
import { formatAudioFeedback } from "@shared/feedback";
import { AudioProbe, formatAudioError } from "../lib/audio";
import { feedback } from "../lib/feedbackService";
import {
  formatProviderLabel,
  isAiReady,
  type DerivedDashboardReadiness,
} from "../lib/readiness";
import { useStore, type CheckStatus } from "../store";
import type { SettingsSection } from "../control/SettingsPanel";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  ICON_STROKE,
  RefreshCw,
} from "./icons";
import { Button, LevelMeter, Notice, Popover, Spinner } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  readiness: DerivedDashboardReadiness;
  onTestAiConnection: () => void | Promise<void>;
}

/**
 * Anchored readiness popover triggered by the single compact header status control.
 * Surfaces live AI connection tests and explicit AudioProbe diagnostics without
 * permanent onboarding counters or auto-starting audio capture.
 */
export function SetupPopover({
  open,
  onClose,
  onOpenSettings,
  readiness,
  onTestAiConnection,
}: Props): JSX.Element | null {
  const settings = useStore((s) => s.settings);
  const listening = useStore((s) => s.listening);
  const micCheck = useStore((s) => s.micCheck);
  const systemCheck = useStore((s) => s.systemCheck);
  const setMicCheck = useStore((s) => s.setMicCheck);
  const setSystemCheck = useStore((s) => s.setSystemCheck);

  const [testingMic, setTestingMic] = useState(false);
  const [testingSystem, setTestingSystem] = useState(false);
  const [whisperStatus, setWhisperStatus] = useState<LocalWhisperStatus | null>(null);
  const micProbeRef = useRef<AudioProbe | null>(null);
  const systemProbeRef = useRef<AudioProbe | null>(null);

  useEffect(() => {
    if (!open || settings?.stt.provider !== "local-whisper") return;
    window.eave?.whisper?.getStatus?.(settings.stt.model).then(setWhisperStatus).catch(() => undefined);
  }, [open, settings?.stt.provider, settings?.stt.model]);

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
          message: cur.signalDetected ? "Signal verified" : formatAudioFeedback("mic-no-signal").message,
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
            ? "Signal verified"
            : formatAudioFeedback("system-no-signal").message,
        });
      }
    }
  };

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

  const aiConfig = isAiReady(settings);
  const micEnabled = settings.capture.micEnabled;
  const sysEnabled = settings.capture.systemEnabled;

  const micStatus: CheckStatus = !micEnabled
    ? "not-configured"
    : listening
      ? "ready"
      : micCheck.status;
  const sysStatus: CheckStatus = !sysEnabled
    ? "not-configured"
    : listening
      ? "ready"
      : systemCheck.status;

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
            ? "Signal verified"
            : "No voice signal detected — check your microphone.",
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
            message: detected ? `Verified · ${label}` : "Speak now to confirm signal…",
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
            ? "Signal verified"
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
            message: detected ? `Verified · ${label}` : "Play audio or voice to confirm…",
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

  const aiRowIconStatus: CheckStatus =
    readiness.aiStatus === "connected"
      ? "ready"
      : readiness.aiStatus === "checking"
        ? "checking"
        : readiness.aiStatus === "failed" || readiness.aiStatus === "not-configured"
          ? "needs-attention"
          : "not-configured";

  const micSubtitle = !micEnabled
    ? "Disabled in Audio settings"
    : listening
      ? "Listening live"
      : micCheck.message || "Enabled (not tested)";

  const sysSubtitle = !sysEnabled
    ? "Disabled in Audio settings"
    : listening
      ? "Listening live"
      : systemCheck.message || "Enabled (not tested)";

  return (
    <Popover
      open={open}
      onClose={onClose}
      align="right"
      widthClass="w-[336px]"
      ariaLabel="System readiness"
      role="dialog"
    >
      <div className="flex items-center justify-between px-3.5 pb-2 pt-3">
        <span className="font-caption1 font-medium text-ink-primary">System readiness</span>
        <span className="font-caption2 text-ink-muted">{formatProviderLabel(settings)}</span>
      </div>

      {/* 1. AI provider */}
      <div className="border-t border-line-subtle px-3.5 py-2.5">
        <div className="flex items-start gap-3">
          <div className="mt-0.5">
            <RowStatusIcon
              status={aiRowIconStatus}
              tone={readiness.aiStatus === "failed" ? "error" : undefined}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-caption1 font-medium text-ink-primary">AI provider</span>
              <span
                className={`font-caption2 font-medium ${
                  readiness.aiTone === "success"
                    ? "text-state-success"
                    : readiness.aiTone === "error"
                      ? "text-state-error"
                      : readiness.aiTone === "warning"
                        ? "text-state-warning"
                        : readiness.aiTone === "accent"
                          ? "text-accent-text"
                          : "text-ink-muted"
                }`}
              >
                {readiness.aiLabel}
              </span>
            </div>
            <p className="mt-0.5 break-words font-caption2 leading-snug text-ink-secondary">
              {readiness.aiDetail}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {aiConfig.ready ? (
                <Button
                  variant={readiness.aiStatus === "failed" ? "secondary" : "ghost"}
                  size="sm"
                  loading={readiness.aiStatus === "checking"}
                  onClick={() => void onTestAiConnection()}
                  className="h-7 px-2.5 font-caption1"
                >
                  <RefreshCw size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  <span>{readiness.aiStatus === "failed" ? "Retry test" : "Test connection"}</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onOpenSettings("ai");
                  }}
                  className="h-7 px-2.5 font-caption1"
                >
                  <span>Configure AI</span>
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenSettings("ai");
                }}
                className="h-7 px-2.5 font-caption1"
              >
                <span>AI settings</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Audio sources */}
      {!micEnabled && !sysEnabled ? (
        <div className="border-t border-line-subtle px-3.5 py-2.5">
          <Notice
            tone="warning"
            compact
            message="Microphone and call audio are both turned off."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenSettings("audio");
                }}
              >
                Audio settings
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {micEnabled && (
            <div className="border-t border-line-subtle px-3.5 py-2.5">
              <div className="flex items-center gap-3">
                <RowStatusIcon status={micStatus} />
                <div className="min-w-0 flex-1">
                  <div className="font-caption1 font-medium text-ink-primary">Microphone</div>
                  <div
                    className={`truncate font-caption2 ${
                      micStatus === "needs-attention" ? "text-state-warning" : "text-ink-secondary"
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
                  className="h-7 px-2.5 font-caption1"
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
          )}

          {sysEnabled && (
            <div className="border-t border-line-subtle px-3.5 py-2.5">
              <div className="flex items-center gap-3">
                <RowStatusIcon status={sysStatus} />
                <div className="min-w-0 flex-1">
                  <div className="font-caption1 font-medium text-ink-primary">Call audio</div>
                  <div
                    className={`truncate font-caption2 ${
                      sysStatus === "needs-attention" ? "text-state-warning" : "text-ink-secondary"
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
                  className="h-7 px-2.5 font-caption1"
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
          )}
        </>
      )}

      {/* Footer link to full audio settings */}
      <div className="border-t border-line-subtle px-3.5 py-2.5">
        <div className="flex items-center gap-3">
          <RowStatusIcon
            status={
              settings.stt.provider === "local-whisper"
                ? whisperStatus?.state === "ready"
                  ? "ready"
                  : whisperStatus
                    ? "needs-attention"
                    : "not-configured"
                : (() => {
                    const keyP = STT_PROVIDER_CATALOG[settings.stt.provider]?.apiKeyProvider;
                    return !keyP || settings.apiKeyStatus[keyP]?.configured
                      ? "ready"
                      : "needs-attention";
                  })()
            }
          />
          <div className="min-w-0 flex-1">
            <div className="font-caption1 font-medium text-ink-primary">Transcription</div>
            <div className="truncate font-caption2 text-ink-secondary">
              {settings.stt.provider === "local-whisper"
                ? whisperStatus?.state === "ready"
                  ? `Local Whisper ready (${whisperStatus.activeModelId.split("/").pop()})`
                  : whisperStatus?.state === "corrupted"
                    ? "Local Whisper needs repair"
                    : whisperStatus?.runtimeAvailable === false
                      ? "Local Whisper runtime unavailable"
                      : whisperStatus
                        ? "Local Whisper not installed"
                        : "Local Whisper"
                : (() => {
                    const sttLabel = getSttProviderLabel(settings.stt.provider);
                    const keyP = STT_PROVIDER_CATALOG[settings.stt.provider]?.apiKeyProvider;
                    const configured = !keyP || Boolean(settings.apiKeyStatus[keyP]?.configured);
                    return configured
                      ? `${sttLabel} online transcription ready`
                      : `${sttLabel} API key needed`;
                  })()}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2.5 font-caption1"
            onClick={() => {
              stopAllProbes();
              onClose();
              onOpenSettings("speech");
            }}
          >
            {settings.stt.provider === "local-whisper" && whisperStatus && whisperStatus.state !== "ready"
              ? "Install"
              : "Configure"}
          </Button>
        </div>
      </div>

      <div className="border-t border-line-subtle px-3.5 py-2">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-between gap-2"
          onClick={() => {
            stopAllProbes();
            onClose();
            onOpenSettings("audio");
          }}
        >
          <span>Audio devices &amp; settings</span>
          <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </Button>
      </div>
    </Popover>
  );
}

function RowStatusIcon({
  status,
  tone,
}: {
  status: CheckStatus;
  tone?: "error";
}): JSX.Element {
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
        className={`shrink-0 ${tone === "error" ? "text-state-error" : "text-state-warning"}`}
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
