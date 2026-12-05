import { useCallback, useEffect, useRef, useState } from "react";
import { formatAudioFeedback, sanitizeErrorText } from "@shared/feedback";
import { AudioProbe, formatAudioError, listMicrophoneDevices } from "../lib/audio";
import { feedback } from "../lib/feedbackService";
import { useStore, type CheckStatus } from "../store";
import { Headphones, ICON_STROKE, Mic, Square } from "./icons";
import {
  Button,
  Card,
  LevelMeter,
  Notice,
  Select,
  type StatusTone,
} from "./ui";

export function AudioCheck(): JSX.Element {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const listening = useStore((s) => s.listening);
  const micCheck = useStore((s) => s.micCheck);
  const systemCheck = useStore((s) => s.systemCheck);
  const setMicCheck = useStore((s) => s.setMicCheck);
  const setSystemCheck = useStore((s) => s.setSystemCheck);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [testingSystem, setTestingSystem] = useState(false);
  const micProbeRef = useRef<AudioProbe | null>(null);
  const systemProbeRef = useRef<AudioProbe | null>(null);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await listMicrophoneDevices();
      setDevices(list);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
    const handler = (): void => {
      void refreshDevices();
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", handler);
    return () => {
      navigator.mediaDevices?.removeEventListener?.("devicechange", handler);
      micProbeRef.current?.stop();
      systemProbeRef.current?.stop();
    };
  }, [refreshDevices]);

  if (!settings) return <></>;

  const stopMicTest = (): void => {
    micProbeRef.current?.stop();
    micProbeRef.current = null;
    setTestingMic(false);
    setMicCheck({ level: 0 });
    const current = useStore.getState().micCheck;
    if (current.status === "checking") {
      setMicCheck({
        status: current.signalDetected ? "ready" : "needs-attention",
        message: current.signalDetected
          ? `Verified (${current.sourceLabel || "Microphone"})`
          : formatAudioFeedback("mic-no-signal").message,
      });
    }
  };

  const startMicTest = async (): Promise<void> => {
    setTestingMic(true);
    setMicCheck({
      status: "checking",
      message: "Requesting microphone access…",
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
            message: detected
              ? `Audio signal received (${label})`
              : `Connected to ${label} — speak now to confirm signal…`,
          });
        },
        onEnded: () => {
          setTestingMic(false);
          setMicCheck({
            status: "needs-attention",
            level: 0,
            message: formatAudioFeedback("mic-disconnected").message,
          });
        },
      });
      setMicCheck({
        sourceLabel: label,
        message: `Connected to ${label} — speak now to confirm signal…`,
      });
      void refreshDevices();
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

  const stopSystemTest = (): void => {
    systemProbeRef.current?.stop();
    systemProbeRef.current = null;
    setTestingSystem(false);
    setSystemCheck({ level: 0 });
    const current = useStore.getState().systemCheck;
    if (current.status === "checking") {
      setSystemCheck({
        status: current.signalDetected ? "ready" : "needs-attention",
        message: current.signalDetected
          ? `Verified (${current.sourceLabel || "Call audio"})`
          : formatAudioFeedback("system-no-signal").message,
      });
    }
  };

  const startSystemTest = async (): Promise<void> => {
    setTestingSystem(true);
    setSystemCheck({
      status: "checking",
      message: "Requesting call / system audio access…",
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
            message: detected
              ? `Call audio received (${label})`
              : `Connected to ${label} — play audio or voice to confirm signal…`,
          });
        },
        onEnded: () => {
          setTestingSystem(false);
          setSystemCheck({
            status: "needs-attention",
            level: 0,
            message: formatAudioFeedback("system-disconnected").message,
          });
        },
      });
      setSystemCheck({
        sourceLabel: label,
        message: `Connected to ${label} — play audio or voice to confirm signal…`,
      });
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

  const handleMicDeviceChange = async (deviceId: string): Promise<void> => {
    if (testingMic) stopMicTest();
    try {
      const next = await window.keet.settings.set({ capture: { micDeviceId: deviceId } });
      setSettings(next);
      setMicCheck({
        status: "not-configured",
        message: "Device changed — click Test microphone to verify.",
        signalDetected: false,
        level: 0,
      });
      feedback.info("Microphone selection updated", "audio:device");
    } catch (err) {
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save microphone selection.",
        "settings:save-failed",
      );
    }
  };

  const deviceOptions: [string, string][] = [
    ["", "System default microphone"],
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== "default")
      .map((d, idx): [string, string] => [d.deviceId, d.label || `Microphone ${idx + 1}`]),
  ];

  const hasAudioIssue =
    micCheck.status === "needs-attention" || systemCheck.status === "needs-attention";

  return (
    <div className="space-y-3 py-3">
      {listening && (
        <Notice
          tone="info"
          compact
          message="A live session is currently active. Stop listening before running audio diagnostics."
        />
      )}

      {/* 1. Your microphone */}
      <Card variant="surface" className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent-text">
              <Mic size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-body-strong font-medium text-ink-primary">
                  Your microphone
                </span>
                <StatusBadge status={micCheck.status} />
              </div>
              <p className="mt-0.5 font-caption1 leading-snug text-ink-secondary">
                Captures your own voice (You) for full conversation context.
              </p>
            </div>
          </div>
          <Button
            variant={testingMic ? "secondary" : "primary"}
            size="sm"
            disabled={listening}
            onClick={() => (testingMic ? stopMicTest() : void startMicTest())}
          >
            {testingMic ? (
              <>
                <Square size={12} strokeWidth={ICON_STROKE} className="fill-current" />
                <span>Stop test</span>
              </>
            ) : (
              <>
                <Mic size={13} strokeWidth={ICON_STROKE} />
                <span>Test microphone</span>
              </>
            )}
          </Button>
        </div>

        <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="block">
            <span className="mb-1 block font-caption2 font-medium text-ink-muted">
              Input device
            </span>
            <Select
              name="micDeviceId"
              value={settings.capture.micDeviceId || ""}
              onChange={(e) => void handleMicDeviceChange(e.target.value)}
              options={deviceOptions}
            />
          </label>

          <div className="pb-1.5">
            <LevelMeter level={micCheck.level} active={testingMic} label="Mic level" />
          </div>
        </div>

        <p
          aria-live="polite"
          className={`mt-2.5 font-caption1 leading-snug ${
            micCheck.status === "needs-attention"
              ? "text-state-error"
              : micCheck.status === "ready"
                ? "text-state-success"
                : "text-ink-muted"
          }`}
        >
          {micCheck.message}
        </p>
      </Card>

      {/* 2. Call audio */}
      <Card variant="surface" className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-bg-elevated text-ink-secondary">
              <Headphones size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-body-strong font-medium text-ink-primary">Call audio</span>
                <StatusBadge status={systemCheck.status} />
              </div>
              <p className="mt-0.5 font-caption1 leading-snug text-ink-secondary">
                Captures other participants (Them) from Zoom, Google Meet, or Teams.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={listening}
            onClick={() => (testingSystem ? stopSystemTest() : void startSystemTest())}
          >
            {testingSystem ? (
              <>
                <Square size={12} strokeWidth={ICON_STROKE} className="fill-current" />
                <span>Stop test</span>
              </>
            ) : (
              <>
                <Headphones size={13} strokeWidth={ICON_STROKE} />
                <span>Test call audio</span>
              </>
            )}
          </Button>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
          <span className="font-caption1 text-ink-muted">
            Source: {systemCheck.sourceLabel || "System loopback (requested when testing)"}
          </span>
          <LevelMeter level={systemCheck.level} active={testingSystem} label="Call level" />
        </div>

        <p
          aria-live="polite"
          className={`mt-2.5 font-caption1 leading-snug ${
            systemCheck.status === "needs-attention"
              ? "text-state-error"
              : systemCheck.status === "ready"
                ? "text-state-success"
                : "text-ink-muted"
          }`}
        >
          {systemCheck.message}
        </p>
      </Card>

      {hasAudioIssue && (
        <Notice
          tone="warning"
          compact
          title="Audio issue detected"
          message="Check the troubleshooting guide below to resolve microphone or call-audio capture issues."
        />
      )}

      <details className="rounded-lg border border-line-subtle bg-bg-subtle px-4 py-3 font-caption1 text-ink-secondary">
        <summary className="cursor-pointer select-none font-medium text-ink-primary">
          Audio troubleshooting guide
        </summary>
        <ul className="mt-2.5 space-y-1.5 leading-relaxed text-ink-muted">
          <li>
            <span className="font-medium text-ink-secondary">Missing microphone:</span> Connect a
            headset or USB mic, then reopen Audio settings to refresh the device list.
          </li>
          <li>
            <span className="font-medium text-ink-secondary">Permission denied:</span> Allow
            microphone access in OS Privacy settings, then restart Eave.
          </li>
          <li>
            <span className="font-medium text-ink-secondary">No microphone signal:</span> Check
            hardware mute switches and OS input volume, then run Test microphone again.
          </li>
          <li>
            <span className="font-medium text-ink-secondary">No system / call audio:</span> Play
            audio in your call or browser while testing. On Linux Wayland, select the screen/window
            with audio sharing enabled in the portal prompt.
          </li>
          <li>
            <span className="font-medium text-ink-secondary">Incorrect input device:</span> Choose
            your active headset or mic explicitly in the Microphone dropdown instead of System
            default.
          </li>
          <li>
            <span className="font-medium text-ink-secondary">Device disconnected:</span> If a
            Bluetooth or USB device drops mid-call, stop listening, reconnect, and restart the
            session.
          </li>
          <li>
            <span className="font-medium text-ink-secondary">Unsupported OS capture:</span> On
            macOS, install a virtual loopback device (e.g. BlackHole) if desktop audio is not
            available natively.
          </li>
        </ul>
      </details>
    </div>
  );
}

function StatusBadge({ status }: { status: CheckStatus }): JSX.Element {
  const map: Record<CheckStatus, { tone: StatusTone; label: string; pulse?: boolean }> = {
    "not-configured": { tone: "neutral", label: "Not tested" },
    checking: { tone: "accent", label: "Checking", pulse: true },
    ready: { tone: "success", label: "Working" },
    "needs-attention": { tone: "warning", label: "Needs attention" },
  };
  const cfg = map[status];
  const dotColor =
    cfg.tone === "success"
      ? "bg-state-success"
      : cfg.tone === "warning"
      ? "bg-state-warning"
      : cfg.tone === "accent"
      ? "bg-accent"
      : "bg-ink-muted";
  return (
    <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor} ${cfg.pulse ? "animate-pulse-soft" : ""}`}
        aria-hidden="true"
      />
      {cfg.label}
    </span>
  );
}
