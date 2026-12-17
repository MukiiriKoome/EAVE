import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_LOCAL_WHISPER_MODEL,
  WHISPER_MODEL_CATALOG,
  type LocalWhisperStatus,
  type WhisperInstallProgress,
} from "../../../shared/whisperModels";
import type { RendererSettings } from "../../../shared/types";
import { feedback } from "../lib/feedbackService";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ICON_STROKE,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "./icons";
import { Button, Notice, Select, Spinner } from "./ui";

interface Props {
  settings: RendererSettings;
  onSettingsUpdated?: (next: RendererSettings) => void;
  /** Compact layout used during First-Run Onboarding (Step 2). */
  compact?: boolean;
  /** Optional callback notified whenever readiness changes (e.g. to update onboarding badge). */
  onStatusChange?: (status: LocalWhisperStatus) => void;
}

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

export function WhisperSetupCard({
  settings,
  onSettingsUpdated,
  compact = false,
  onStatusChange,
}: Props): JSX.Element {
  const activeModelId = settings.stt.model?.trim() || DEFAULT_LOCAL_WHISPER_MODEL;
  const [selectedModelId, setSelectedModelId] = useState<string>(() =>
    WHISPER_MODEL_CATALOG.some((m) => m.id === activeModelId)
      ? activeModelId
      : DEFAULT_LOCAL_WHISPER_MODEL,
  );
  const [status, setStatus] = useState<LocalWhisperStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [progress, setProgress] = useState<WhisperInstallProgress | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (WHISPER_MODEL_CATALOG.some((m) => m.id === activeModelId)) {
      setSelectedModelId(activeModelId);
    }
  }, [activeModelId]);

  const refreshStatus = useCallback(
    async (modelToCheck?: string): Promise<void> => {
      if (!window.eave?.whisper?.getStatus) {
        setLoadingStatus(false);
        return;
      }
      try {
        const res = await window.eave.whisper.getStatus(modelToCheck ?? selectedModelId);
        setStatus(res);
        onStatusChange?.(res);
      } catch {
        // Ignore transient status read failures.
      } finally {
        setLoadingStatus(false);
      }
    },
    [selectedModelId, onStatusChange],
  );

  useEffect(() => {
    void refreshStatus(selectedModelId);
  }, [selectedModelId, refreshStatus]);

  useEffect(() => {
    const off = window.eave?.whisper?.onProgress?.((prog) => {
      setProgress(prog);
    });
    return () => {
      off?.();
    };
  }, []);

  const currentSpec =
    WHISPER_MODEL_CATALOG.find((m) => m.id === selectedModelId) ?? WHISPER_MODEL_CATALOG[0];
  const currentEntry = status?.models.find((m) => m.spec.id === currentSpec.id);
  const isReady = status?.runtimeAvailable && currentEntry?.state === "ready";
  const isCorrupted = currentEntry?.state === "corrupted";
  const runtimeMissing = status !== null && !status.runtimeAvailable;
  const isOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  const persistModelSelection = async (nextModelId: string): Promise<void> => {
    setSelectedModelId(nextModelId);
    setActionError(null);
    if (settings.stt.provider === "local-whisper" && settings.stt.model !== nextModelId) {
      try {
        const next = await window.eave.settings.set({
          stt: { provider: "local-whisper", model: nextModelId },
        });
        onSettingsUpdated?.(next);
      } catch {
        // Non-blocking; model selection still updates local card state.
      }
    }
  };

  const handleInstall = async (): Promise<void> => {
    if (!window.eave?.whisper?.install || installing) return;
    setActionError(null);
    setInstalling(true);
    setProgress({
      modelId: currentSpec.id,
      phase: "checking",
      bytesDownloaded: 0,
      totalBytes: currentSpec.approxDownloadMb * 1024 * 1024,
      percent: 2,
      message: `Preparing ${currentSpec.label}…`,
    });

    try {
      // Save model preference immediately so selected model matches active Local Whisper model.
      if (settings.stt.provider === "local-whisper" && settings.stt.model !== currentSpec.id) {
        const updated = await window.eave.settings
          .set({ stt: { provider: "local-whisper", model: currentSpec.id } })
          .catch(() => null);
        if (updated) onSettingsUpdated?.(updated);
      }

      const res = await window.eave.whisper.install(currentSpec.id);
      setStatus(res.status);
      onStatusChange?.(res.status);
      if (res.ok) {
        setProgress(null);
        feedback.success(`${currentSpec.label} installed & verified`, "whisper:installed");
      } else if (res.cancelled) {
        setProgress(null);
        feedback.info("Whisper model download cancelled", "whisper:cancelled");
      } else {
        setActionError(res.error || "Could not install Local Whisper model.");
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not install Local Whisper model.",
      );
    } finally {
      setInstalling(false);
    }
  };

  const handleCancelInstall = (): void => {
    window.eave?.whisper?.cancelInstall?.();
  };

  const handleVerify = async (): Promise<void> => {
    if (!window.eave?.whisper?.verify || verifying) return;
    setActionError(null);
    setVerifying(true);
    try {
      const res = await window.eave.whisper.verify(currentSpec.id);
      setStatus(res.status);
      onStatusChange?.(res.status);
      if (res.ok) {
        feedback.success("Local Whisper verification test passed", "whisper:verified");
      } else {
        setActionError(res.error || "Verification test failed.");
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Verification test failed.");
    } finally {
      setVerifying(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!window.eave?.whisper?.deleteModel || removing) return;
    setActionError(null);
    setRemoving(true);
    try {
      const res = await window.eave.whisper.deleteModel(currentSpec.id);
      setStatus(res.status);
      onStatusChange?.(res.status);
      feedback.info(`Removed ${currentSpec.label}`, "whisper:removed");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not remove Whisper model.");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div
      data-testid="whisper-setup-card"
      className="rounded-xl border border-line-subtle bg-bg-surface p-4 space-y-3"
    >
      {/* Header row: what Local Whisper is + live status pill */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-body-strong font-medium text-ink-primary">
              Local Whisper transcription
            </span>
            {loadingStatus ? (
              <span className="inline-flex items-center gap-1 font-caption2 text-ink-muted">
                <Spinner size={11} />
                <span>Checking…</span>
              </span>
            ) : isReady ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-state-success-soft px-2 py-0.5 font-caption2 font-medium text-state-success">
                <CheckCircle2 size={11} strokeWidth={2} aria-hidden="true" />
                <span>Ready · Verified</span>
              </span>
            ) : runtimeMissing ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-state-error-soft px-2 py-0.5 font-caption2 font-medium text-state-error">
                <AlertTriangle size={11} strokeWidth={2} aria-hidden="true" />
                <span>Runtime unavailable</span>
              </span>
            ) : isCorrupted ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-state-error-soft px-2 py-0.5 font-caption2 font-medium text-state-error">
                <AlertTriangle size={11} strokeWidth={2} aria-hidden="true" />
                <span>Needs repair</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-state-warning-soft px-2 py-0.5 font-caption2 font-medium text-state-warning">
                <span>Not installed</span>
              </span>
            )}
          </div>
          <p className="font-caption1 leading-snug text-ink-secondary">
            Runs speech recognition privately on your CPU with no API key. Only the one-time model download (~{currentSpec.approxDownloadMb} MB) requires internet access.
          </p>
        </div>
      </div>

      {/* Model selector & hardware guidance */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="min-w-0">
          <label
            htmlFor={compact ? "whisper-model-onboarding" : "whisper-model-settings"}
            className="mb-1 block font-caption2 font-medium text-ink-muted"
          >
            CPU speech model
          </label>
          <Select
            id={compact ? "whisper-model-onboarding" : "whisper-model-settings"}
            value={currentSpec.id}
            disabled={installing || verifying || removing}
            onChange={(e) => void persistModelSelection(e.target.value)}
            options={WHISPER_MODEL_CATALOG.map((m) => {
              const entry = status?.models.find((x) => x.spec.id === m.id);
              const badge =
                entry?.state === "ready"
                  ? "Installed"
                  : m.recommended
                    ? "Recommended"
                    : `${m.approxDownloadMb} MB`;
              return [m.id, `${m.label} · ${badge} (${m.approxDownloadMb} MB)`];
            })}
          />
        </div>
        <div className="font-caption2 text-ink-muted sm:pb-2">
          {currentSpec.speedLabel} · ~{currentSpec.approxRamGb} GB RAM
        </div>
      </div>

      <p className="font-caption2 leading-relaxed text-ink-muted">
        {currentSpec.description}
        {status?.hardware && (
          <>
            {" "}
            Your device: {status.hardware.totalRamGb} GB RAM · {status.hardware.cpuCores} CPU threads
            {status.hardware.freeDiskMb !== null ? ` · ${status.hardware.freeDiskMb} MB free disk` : ""}.
          </>
        )}
      </p>

      {/* Missing / corrupted / hardware notes */}
      {status && status.missingItems.length > 0 && !installing && !isReady && (
        <div className="rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 font-caption2 text-ink-secondary">
          <span className="font-medium text-ink-primary">Missing: </span>
          {status.missingItems.join(" · ")}
          {isOffline && " (You appear to be offline — connect to the internet to download.)"}
        </div>
      )}

      {status?.hardware && !status.hardware.meetsMinimumResources && status.hardware.warning && (
        <Notice tone="warning" compact message={status.hardware.warning} />
      )}

      {actionError && <Notice tone="error" compact message={actionError} />}

      {/* Download / Verification progress bar */}
      {installing && progress && (
        <div className="space-y-1.5 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 font-caption2">
            <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
              <Loader2 size={12} strokeWidth={2} className="animate-spin text-accent-text" />
              <span>{progress.message}</span>
            </span>
            <span className="tabular-nums text-ink-muted">
              {progress.percent}%
              {progress.totalBytes > 0
                ? ` (${formatMb(progress.bytesDownloaded)} / ${formatMb(progress.totalBytes)})`
                : ""}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-elevated">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-150"
              style={{ width: `${Math.max(3, Math.min(100, progress.percent))}%` }}
            />
          </div>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-2">
          {!isReady ? (
            <>
              <Button
                variant="primary"
                size="sm"
                loading={installing}
                disabled={runtimeMissing || installing || verifying}
                onClick={() => void handleInstall()}
              >
                <Download size={13} strokeWidth={ICON_STROKE} />
                <span>
                  {installing
                    ? "Installing…"
                    : isCorrupted
                      ? `Reinstall (${currentSpec.approxDownloadMb} MB)`
                      : actionError
                        ? "Retry install"
                        : `Install now (${currentSpec.approxDownloadMb} MB)`}
                </span>
              </Button>
              {installing && (
                <Button variant="ghost" size="sm" onClick={handleCancelInstall}>
                  Cancel
                </Button>
              )}
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                loading={verifying}
                disabled={verifying || removing || installing}
                onClick={() => void handleVerify()}
              >
                <ShieldCheck size={13} strokeWidth={ICON_STROKE} />
                <span>{verifying ? "Testing…" : "Run transcription test"}</span>
              </Button>
              {!compact && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={verifying || removing || installing}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 size={13} strokeWidth={ICON_STROKE} />
                  <span>Remove model</span>
                </Button>
              )}
            </>
          )}
        </div>

        <Button
          variant="ghost"
          size="xs"
          disabled={loadingStatus || installing}
          onClick={() => void refreshStatus(currentSpec.id)}
          title="Recheck Whisper installation & disk status"
        >
          <RefreshCw size={12} strokeWidth={ICON_STROKE} />
          <span>Refresh</span>
        </Button>
      </div>
    </div>
  );
}
