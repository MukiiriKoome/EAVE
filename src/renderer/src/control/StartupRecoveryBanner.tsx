import { memo, useEffect, useMemo, useState } from "react";
import { isMasterProfile, type CareerProfileUnion, type LiveInterviewSessionRecord } from "@shared/career";
import { buildStartupRecoveryItems, type StartupRecoveryItem } from "@shared/careerLifecycle";
import {
  clearPendingCvImport,
  clearUnsavedCvDraft,
  readDurableCareerRecovery,
  readPendingCvImport,
  readUnsavedCvDraft,
  type PendingCvImportState,
} from "../career/unsavedCvDraft";
import { formatShortDate } from "../career/careerUiHelpers";
import type { ExperienceWorkspace } from "@shared/types";
import { AlertTriangle, FileText, Mic, Play, RotateCcw, Trash2, Upload, X } from "../components/icons";
import {
  dismissRecoveryItem,
  isRecoveryItemDismissed,
} from "../lib/recoveryDismissal";
import { Button } from "../components/ui";
import { feedback } from "../lib/feedbackService";
import { useStore } from "../store";

interface Props {
  workspace?: ExperienceWorkspace;
  career: CareerProfileUnion | null;
  onContinueLiveSession: (record: LiveInterviewSessionRecord) => void;
  onResumePracticeSession: (sessionId: string) => Promise<void>;
  onOpenInterviewHistory: () => void;
  onOpenCvStudio: (draftId?: string) => void;
  onRetryCvImport?: (pending?: PendingCvImportState) => void;
  onCareerUpdated: (next: CareerProfileUnion) => void;
}

/**
 * Restrained recovery surface:
 * - In Conversation: never displays Live Interview / Practice interrupted banners (those live in their own workspaces).
 *   Only displays automatic backup recovery if a primary JSON file was damaged on startup.
 * - In Live Interview: deferred to LiveInterviewSetupPanel's restrained inline indicator & Previous sessions list.
 */
export const StartupRecoveryBanner = memo(function StartupRecoveryBanner({
  workspace = "conversation",
  career,
  onContinueLiveSession,
  onResumePracticeSession,
  onOpenInterviewHistory,
  onOpenCvStudio,
  onRetryCvImport,
  onCareerUpdated,
}: Props): JSX.Element | null {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const listening = useStore((s) => s.listening);
  const activeInterviewSession = useStore((s) => s.activeInterviewSession);
  const liveInterviewSnapshot = useStore((s) => s.liveInterviewSnapshot);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [unsavedDraft, setUnsavedDraft] = useState(() => readUnsavedCvDraft());
  const [pendingImport, setPendingImport] = useState<PendingCvImportState | null>(() =>
    readPendingCvImport(),
  );
  const [careerRecoveredFromBackup, setCareerRecoveredFromBackup] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setUnsavedDraft(readUnsavedCvDraft());
    setPendingImport(readPendingCvImport());
    void readDurableCareerRecovery().then((rec) => {
      if (!active) return;
      setUnsavedDraft(rec.unsavedCvDraft);
      setPendingImport(rec.pendingCvImport);
      setCareerRecoveredFromBackup(Boolean(rec.careerRecoveredFromBackup));
    });
    return () => {
      active = false;
    };
  }, [career]);

  const isLockedOrActive = Boolean(
    listening || activeInterviewSession || liveInterviewSnapshot?.locked,
  );

  const items = useMemo<StartupRecoveryItem[]>(() => {
    if (isLockedOrActive) {
      return [];
    }
    return buildStartupRecoveryItems(career, unsavedDraft).filter((item) => {
      if (dismissedIds.includes(item.id)) return false;
      if (isRecoveryItemDismissed(item.id, item.timestamp)) return false;
      // Conversation workspace stays distraction-free: interview sessions live in Live Interview & Interview Prep.
      if (workspace === "conversation" && (item.kind === "interrupted-live" || item.kind === "interrupted-practice")) {
        return false;
      }
      // Live Interview workspace shows its own restrained indicator inside Previous sessions / Setup.
      if (workspace === "live-interview" && item.kind === "interrupted-live") {
        return false;
      }
      return true;
    });
  }, [
    career,
    unsavedDraft,
    dismissedIds,
    isLockedOrActive,
    workspace,
  ]);

  const showPendingImport = Boolean(
    !isLockedOrActive &&
      workspace !== "conversation" &&
      pendingImport &&
      !dismissedIds.includes("pending-cv-import") &&
      !isRecoveryItemDismissed("pending-cv-import", pendingImport.savedAt),
  );
  const settingsRecovered = Boolean(settings?.recoveredFromBackup);
  const showBackupNotice = Boolean(
    !isLockedOrActive &&
      (settingsRecovered || careerRecoveredFromBackup) &&
      !dismissedIds.includes("backup-file-recovery"),
  );
  const totalCount = items.length + (showPendingImport ? 1 : 0) + (showBackupNotice ? 1 : 0);

  if (totalCount === 0) return null;

  const dismissBackupRecovery = async (): Promise<void> => {
    setDismissedIds((prev) => [...prev, "backup-file-recovery"]);
    setCareerRecoveredFromBackup(false);
    try {
      const next = await window.keet.app.dismissBackupNotice();
      setSettings(next);
    } catch {
      // Notice already dismissed locally for this session.
    }
  };

  const dismissAll = (): void => {
    for (const item of items) {
      dismissRecoveryItem(item.id, item.timestamp);
    }
    if (showPendingImport && pendingImport) {
      dismissRecoveryItem("pending-cv-import", pendingImport.savedAt);
    }
    setDismissedIds((prev) => [
      ...prev,
      ...items.map((i) => i.id),
      ...(showPendingImport ? ["pending-cv-import"] : []),
      ...(showBackupNotice ? ["backup-file-recovery"] : []),
    ]);
    if (showBackupNotice) {
      void dismissBackupRecovery();
    }
  };

  const handleDiscardItem = async (item: StartupRecoveryItem): Promise<void> => {
    setBusyId(item.id);
    try {
      if (item.kind === "interrupted-live" && item.sessionId) {
        const next = await window.keet.liveInterview.deleteSession(item.sessionId);
        onCareerUpdated(next);
        feedback.info("Removed interrupted Live Interview record", "recovery:discard-live");
      } else if (item.kind === "interrupted-practice" && item.sessionId) {
        const next = await window.keet.interview.deleteSession(item.sessionId);
        onCareerUpdated(next);
        feedback.info("Removed interrupted Interview Practice session", "recovery:discard-practice");
      } else if (item.kind === "unsaved-cv-draft") {
        clearUnsavedCvDraft();
        setUnsavedDraft(null);
        feedback.info("Discarded local unsaved CV draft", "recovery:discard-cv");
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleLiveAction = (item: StartupRecoveryItem, action: "continue" | "review"): void => {
    if (!career || !isMasterProfile(career) || !item.sessionId) return;
    const rec = (career.liveInterviewSessions ?? []).find((s) => s.id === item.sessionId);
    if (!rec) return;
    if (action === "continue") {
      onContinueLiveSession(rec);
    } else {
      onOpenInterviewHistory();
    }
  };

  return (
    <div
      data-testid="startup-recovery-banner"
      className="mx-4 mt-2.5 shrink-0 rounded-lg border border-state-warning-border bg-state-warning-soft px-3.5 py-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-caption1 font-semibold text-ink-primary">
          <AlertTriangle size={14} className="shrink-0 text-state-warning" aria-hidden="true" />
          <span>
            {items.length > 0 || showPendingImport
              ? `Unfinished session${items.length + (showPendingImport ? 1 : 0) > 1 ? `s (${items.length + (showPendingImport ? 1 : 0)})` : ""} saved from your previous run`
              : "Recovered settings or profile from local backup"}
          </span>
        </div>
        <button
          type="button"
          onClick={dismissAll}
          aria-label="Dismiss recovery notice for now"
          className="rounded p-0.5 text-ink-muted hover:text-ink-primary"
        >
          <X size={13} />
        </button>
      </div>
      <p className="mt-0.5 font-caption2 text-ink-secondary">
        {items.length > 0 || showPendingImport
          ? "Saved locally: role details, CV snapshot, and text notes. Live microphone and call audio are never recorded or restored."
          : "Nothing was sent online. Your local files stay on this device."}
      </p>

      <div className="mt-2 space-y-1.5">
        {showBackupNotice && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-subtle bg-bg-surface px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-caption1 font-medium text-ink-primary">
                Automatic backup restored{" "}
                {settingsRecovered && careerRecoveredFromBackup
                  ? "your settings and Career profile"
                  : settingsRecovered
                    ? "your settings"
                    : "your Career profile"}
              </div>
              <div className="truncate font-caption2 text-ink-muted">
                Eave detected a damaged local file during startup and loaded your most recent verified backup automatically.
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="xs"
                onClick={() => void dismissBackupRecovery()}
              >
                <span>Dismiss</span>
              </Button>
            </div>
          </div>
        )}
        {items.slice(0, 3).map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-subtle bg-bg-surface px-2.5 py-1.5"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-caption1 font-medium text-ink-primary">
                {item.title}
              </div>
              <div className="truncate font-caption2 text-ink-muted">
                {item.subtitle} · {formatShortDate(item.timestamp)}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {item.kind === "interrupted-live" && (
                <>
                  <Button
                    variant="primary"
                    size="xs"
                    disabled={busyId === item.id}
                    onClick={() => handleLiveAction(item, "continue")}
                  >
                    <Mic size={11} />
                    <span>Continue segment</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={busyId === item.id}
                    onClick={() => handleLiveAction(item, "review")}
                  >
                    <span>Review</span>
                  </Button>
                </>
              )}
              {item.kind === "interrupted-practice" && item.sessionId && (
                <Button
                  variant="primary"
                  size="xs"
                  loading={busyId === item.id}
                  onClick={() => {
                    if (!item.sessionId) return;
                    setBusyId(item.id);
                    void onResumePracticeSession(item.sessionId).finally(() => setBusyId(null));
                  }}
                >
                  <Play size={11} />
                  <span>Resume Practice</span>
                </Button>
              )}
              {item.kind === "unsaved-cv-draft" && (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => onOpenCvStudio(item.draftId)}
                >
                  <FileText size={11} />
                  <span>Open CV Studio</span>
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                disabled={busyId === item.id}
                onClick={() => void handleDiscardItem(item)}
                title="Discard this unfinished record"
              >
                <Trash2 size={11} />
                <span>Discard</span>
              </Button>
            </div>
          </div>
        ))}
        {showPendingImport && pendingImport && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-subtle bg-bg-surface px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-caption1 font-medium text-ink-primary">
                Interrupted CV import: {pendingImport.fileName}
              </div>
              <div className="truncate font-caption2 text-ink-muted">
                {pendingImport.stagedFileAvailable
                  ? `Extracted locally · Not saved to your CV profile yet · Staged file ready to resume · ${formatShortDate(pendingImport.savedAt)}`
                  : `Closed before saving · Not saved to your CV profile · Re-select file to finish · ${formatShortDate(pendingImport.savedAt)}`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  const currentPending = pendingImport;
                  if (currentPending.stagedFileAvailable && currentPending.stagingId) {
                    setDismissedIds((prev) => [...prev, "pending-cv-import"]);
                  } else {
                    clearPendingCvImport();
                    setPendingImport(null);
                  }
                  if (onRetryCvImport) onRetryCvImport(currentPending);
                  else onOpenCvStudio();
                }}
              >
                <Upload size={11} />
                <span>{pendingImport.stagedFileAvailable ? "Resume review" : "Select file again"}</span>
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  clearPendingCvImport();
                  setPendingImport(null);
                  feedback.info("Discarded interrupted CV import notice", "recovery:discard-import");
                }}
              >
                <Trash2 size={11} />
                <span>Discard</span>
              </Button>
            </div>
          </div>
        )}
        {items.length > 3 && (
          <div className="flex justify-end">
            <Button variant="ghost" size="xs" onClick={onOpenInterviewHistory}>
              <RotateCcw size={11} />
              <span>View all in Session History</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
});
