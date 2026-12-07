import { useRef, useState } from "react";
import type { CareerBackupInspection } from "@shared/api";
import {
  exportCareerProfileJson,
  isMasterProfile,
  type CareerProfileUnion,
} from "@shared/career";
import { clearCareerMemoryOnly, clearInterviewHistory } from "@shared/careerLifecycle";
import { feedback } from "../lib/feedbackService";
import { useStore } from "../store";
import { Archive, Check, Download, FileText, RotateCcw, ShieldCheck, Upload } from "../components/icons";
import { Button, Card, Dialog, Notice } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";

interface Props {
  career: CareerProfileUnion;
  saving: boolean;
  onBackupRestored: (restored: CareerProfileUnion, toastMsg?: string) => void;
  onSaveCareer?: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
  onResetCareer: () => Promise<void>;
  onNavigateToMemory?: () => void;
}

/** Local backup export/restore (Portable JSON vs Complete Archive .zip) and explicit Career Reset. */
export function BackupSyncPanel({
  career,
  saving,
  onBackupRestored,
  onSaveCareer,
  onResetCareer,
  onNavigateToMemory,
}: Props): JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoringRef = useRef(false);
  const [inspecting, setInspecting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [exportingArchive, setExportingArchive] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  const [clearHistoryScope, setClearHistoryScope] = useState<"all" | "practice" | "live">("all");
  const [clearMemoryOpen, setClearMemoryOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [stagedBackup, setStagedBackup] = useState<{
    inspectionId: string;
    inspection: CareerBackupInspection;
  } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const draftCount = isMasterProfile(career)
    ? career.cvDrafts.length
    : career.resumeVersions.length;
  const originalsCount = career.sourceDocuments.length;
  const preservedOriginalsCount = career.sourceDocuments.filter((d) => d.binaryPreserved).length;
  const practiceCount = isMasterProfile(career) ? (career.interviewSessions?.length ?? 0) : 0;
  const liveCount = isMasterProfile(career) ? (career.liveInterviewSessions?.length ?? 0) : 0;
  const memoryCount =
    career.experience.length +
    career.skills.length +
    career.summaries.length +
    career.verifiedMetrics.length +
    (career.pendingSuggestions?.length ?? 0);
  const legacyMigration = isMasterProfile(career) ? career.legacySettingsMigration : undefined;

  const handleExportJson = async (): Promise<void> => {
    const json = exportCareerProfileJson(career);
    const res = await window.keet.career.exportFile({
      suggestedName: "eave-career-backup",
      content: json,
      format: "json",
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Saved Portable JSON backup (${res.fileName})`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  };

  const handleExportArchive = async (): Promise<void> => {
    setExportingArchive(true);
    try {
      const res = await window.keet.career.exportArchive();
      if (res.cancelled) return;
      if (res.error) {
        feedback.toast(res.error, { tone: "error" });
        return;
      }
      const missingNote =
        res.missingOriginals && res.missingOriginals.length > 0
          ? ` (${res.missingOriginals.length} original binary file missing locally)`
          : "";
      feedback.toast(
        `Saved Complete Career Archive (${res.fileName}) with ${res.bundledOriginalsCount ?? 0} original document${res.bundledOriginalsCount === 1 ? "" : "s"}${missingNote}`,
        { tone: "success" },
      );
    } catch (err) {
      feedback.toast(
        err instanceof Error ? err.message : "Could not export Complete Career Archive.",
        { tone: "error" },
      );
    } finally {
      setExportingArchive(false);
    }
  };

  const handleChooseBackupNative = async (): Promise<void> => {
    setInspecting(true);
    setRestoreError(null);
    try {
      const res = await window.keet.career.inspectBackupFile();
      if (res.cancelled || !res.inspection) return;
      if (!res.inspection.ok || !res.inspectionId) {
        setStagedBackup(null);
        setRestoreError(res.inspection.error || "Selected backup could not be validated.");
        return;
      }
      setStagedBackup({
        inspectionId: res.inspectionId,
        inspection: res.inspection,
      });
    } catch (err) {
      setStagedBackup(null);
      setRestoreError(err instanceof Error ? err.message : "Could not inspect backup file.");
    } finally {
      setInspecting(false);
    }
  };

  const handleFileInputFallback = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setInspecting(true);
    setRestoreError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await window.keet.career.inspectBackupBuffer({
        fileName: file.name,
        data: bytes,
      });
      if (!res.inspection.ok || !res.inspectionId) {
        setStagedBackup(null);
        setRestoreError(res.inspection.error || "Selected backup could not be validated.");
        return;
      }
      setStagedBackup({
        inspectionId: res.inspectionId,
        inspection: res.inspection,
      });
    } catch (err) {
      setStagedBackup(null);
      setRestoreError(err instanceof Error ? err.message : "Could not validate backup file.");
    } finally {
      setInspecting(false);
    }
  };

  const handleConfirmRestore = async (): Promise<void> => {
    if (!stagedBackup || restoringRef.current || restoring) return;
    restoringRef.current = true;
    setRestoring(true);
    setRestoreError(null);
    try {
      const restored = await window.keet.career.confirmRestore(stagedBackup.inspectionId);
      onBackupRestored(
        restored,
        `Restored ${stagedBackup.inspection.kind === "archive" ? "Complete Career Archive" : "Portable JSON backup"} from ${stagedBackup.inspection.fileName || "backup"}`,
      );
      setStagedBackup(null);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : "Could not restore selected backup.");
    } finally {
      restoringRef.current = false;
      setRestoring(false);
    }
  };

  const handleConfirmResetCareer = async (): Promise<void> => {
    setResetting(true);
    try {
      await onResetCareer();
      setResetDialogOpen(false);
      setStagedBackup(null);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-title2 font-semibold tracking-[-0.015em] text-ink-primary">
          Career Backup, Archive &amp; Reset
        </h2>
        <p className="font-caption1 leading-relaxed text-ink-secondary">
          All Career data stays locally on this device. App preferences and API keys are stored separately and are never included in Career backups.
        </p>
      </div>

      {/* Explicit comparison of Portable JSON vs Complete Career Archive */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card variant="borderless" className="p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <FileText size={15} className="text-accent-text shrink-0" aria-hidden="true" />
              <h3 className="font-body-strong font-semibold text-ink-primary">
                A. Portable JSON Backup (.json)
              </h3>
            </div>
            <p className="font-caption1 text-ink-secondary leading-relaxed">
              Lightweight text backup containing your Master CV &amp; {draftCount} tailored version{draftCount === 1 ? "" : "s"}, Career Memory history, and interview records.
            </p>
            <p className="font-caption2 text-ink-muted">
              Does <strong>not</strong> include original uploaded PDF/DOCX files.
            </p>
          </div>
          <div className="pt-1">
            <Button variant="secondary" size="sm" onClick={() => void handleExportJson()}>
              <Download size={13} />
              <span>Export Portable JSON</span>
            </Button>
          </div>
        </Card>

        <Card variant="borderless" className="p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Archive size={15} className="text-accent-text shrink-0" aria-hidden="true" />
              <h3 className="font-body-strong font-semibold text-ink-primary">
                B. Complete Career Archive (.zip)
              </h3>
            </div>
            <p className="font-caption1 text-ink-secondary leading-relaxed">
              Full verifiable backup including everything in Portable JSON <strong>plus {preservedOriginalsCount} preserved original file{preservedOriginalsCount === 1 ? "" : "s"}</strong> ({originalsCount} document record{originalsCount === 1 ? "" : "s"}).
            </p>
            <p className="font-caption2 text-ink-muted">
              Recommended before switching computers or resetting Career storage.
            </p>
          </div>
          <div className="pt-1">
            <Button
              variant="primary"
              size="sm"
              loading={exportingArchive}
              onClick={() => void handleExportArchive()}
            >
              <Download size={13} />
              <span>Export Complete Archive (.zip)</span>
            </Button>
          </div>
        </Card>
      </div>

      {/* Validated Restore Card */}
      <Card variant="borderless" className="p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="font-body-strong font-semibold text-ink-primary">
              Validate &amp; Restore Backup (.zip or .json)
            </h3>
            <p className="font-caption1 text-ink-secondary">
              Every backup is checked for data format, file integrity, and secret safety before showing a preview. A local safety copy of your current workspace is saved first.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            variant="secondary"
            size="sm"
            loading={inspecting}
            disabled={saving || restoring}
            onClick={() => void handleChooseBackupNative()}
          >
            <Upload size={13} />
            <span>Choose Backup (.zip or .json)</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            onChange={(e) => void handleFileInputFallback(e)}
            className="hidden"
            aria-label="Choose Career backup file"
          />
        </div>

        {restoreError && <Notice tone="error" compact message={restoreError} />}

        {stagedBackup && stagedBackup.inspection.profileSummary && (
          <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-body-strong font-semibold text-ink-primary">
                Review {stagedBackup.inspection.kind === "archive" ? "Complete Career Archive" : "Portable JSON Backup"}:{" "}
                {stagedBackup.inspection.fileName}
              </div>
              <span className="font-caption2 rounded-full border border-state-success-border bg-state-success-soft px-2 py-0.5 text-state-success">
                Validated · {stagedBackup.inspection.profileSummary.verifiedOriginalsCount} original{stagedBackup.inspection.profileSummary.verifiedOriginalsCount === 1 ? "" : "s"} verified
              </span>
            </div>
            <p className="font-caption1 text-ink-secondary">
              {stagedBackup.inspection.profileSummary.fullName || "Unnamed profile"}
              {stagedBackup.inspection.profileSummary.headline
                ? ` · ${stagedBackup.inspection.profileSummary.headline}`
                : ""}{" "}
              — {stagedBackup.inspection.profileSummary.experienceCount} roles,{" "}
              {stagedBackup.inspection.profileSummary.skillsCount} skills,{" "}
              {stagedBackup.inspection.profileSummary.draftCount} CV version
              {stagedBackup.inspection.profileSummary.draftCount === 1 ? "" : "s"},{" "}
              {stagedBackup.inspection.profileSummary.practiceSessionCount ?? 0} Practice &amp;{" "}
              {stagedBackup.inspection.profileSummary.liveSessionCount ?? 0} Live interview record
              {(stagedBackup.inspection.profileSummary.liveSessionCount ?? 0) === 1 ? "" : "s"} (
              {stagedBackup.inspection.profileSummary.liveRecapCount ?? 0} saved recap
              {(stagedBackup.inspection.profileSummary.liveRecapCount ?? 0) === 1 ? "" : "s"}),{" "}
              {stagedBackup.inspection.profileSummary.originalsBundledCount} /{" "}
              {stagedBackup.inspection.profileSummary.originalsMetadataCount} original binaries included.
              {" "}Saved {formatShortDate(stagedBackup.inspection.profileSummary.updatedAt)}.
            </p>
            {stagedBackup.inspection.warnings.map((w, idx) => (
              <Notice
                key={idx}
                tone={stagedBackup.inspection.isOlderThanCurrent ? "warning" : "info"}
                compact
                message={w}
              />
            ))}
            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStagedBackup(null)}
                disabled={restoring}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={restoring}
                onClick={() => void handleConfirmRestore()}
              >
                <Check size={13} />
                <span>
                  {stagedBackup.inspection.isOlderThanCurrent
                    ? "Replace Newer Data with Backup"
                    : "Confirm & Restore"}
                </span>
              </Button>
            </div>
          </div>
        )}
      </Card>

      {legacyMigration && (
        <Card variant="borderless" className="p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-body-strong font-semibold text-ink-primary">
              Legacy Settings Migration Summary
            </h3>
            <span className="font-caption2 text-ink-muted">
              Checked {formatShortDate(legacyMigration.lastRunAt)}
            </span>
          </div>
          <p className="font-caption1 text-ink-secondary">
            Migrated {legacyMigration.migratedCount} field{legacyMigration.migratedCount === 1 ? "" : "s"}, queued{" "}
            {legacyMigration.reviewCount} item{legacyMigration.reviewCount === 1 ? "" : "s"} for review, skipped{" "}
            {legacyMigration.skippedCount} duplicate/existing item{legacyMigration.skippedCount === 1 ? "" : "s"}.
          </p>
          {legacyMigration.reviewCount > 0 && onNavigateToMemory && (
            <Button variant="secondary" size="xs" onClick={onNavigateToMemory}>
              Review migrated items in Career memory
            </Button>
          )}
        </Card>
      )}

      {/* Explicit Scoped Reset Controls (strictly isolated from Settings) */}
      <Card variant="borderless" className="p-4 space-y-3 border border-line-subtle">
        <div>
          <h3 className="font-body-strong font-semibold text-ink-primary">
            Scoped Data Cleanup &amp; Reset
          </h3>
          <p className="font-caption1 text-ink-secondary mt-0.5">
            Each action only removes its stated scope. Settings preferences and API keys are stored separately and are never altered here.
          </p>
        </div>

        {onSaveCareer && isMasterProfile(career) && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line-subtle">
              <div>
                <div className="font-body font-medium text-ink-primary">
                  Clear Interview History ({practiceCount} Practice · {liveCount} Live)
                </div>
                <p className="font-caption2 text-ink-secondary">
                  Removes Interview Practice sessions and/or Live Interview session records &amp; recaps while keeping all CVs, originals, and Career Memory intact.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={practiceCount === 0 && liveCount === 0}
                onClick={() => setClearHistoryOpen(true)}
              >
                <span>Clear Interview History</span>
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line-subtle">
              <div>
                <div className="font-body font-medium text-ink-primary">
                  Clear Career Memory ({memoryCount} records)
                </div>
                <p className="font-caption2 text-ink-secondary">
                  Removes structured Career Memory items and pending review suggestions while preserving your CV Studio documents, originals, and interview history.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={memoryCount === 0}
                onClick={() => setClearMemoryOpen(true)}
              >
                <span>Clear Career Memory</span>
              </Button>
            </div>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line-subtle">
          <div>
            <div className="font-body font-medium text-ink-primary">
              Reset All Career &amp; Documents ({draftCount} CVs · {originalsCount} originals · {practiceCount + liveCount} sessions)
            </div>
            <p className="font-caption2 text-ink-secondary">
              Permanently deletes Master Profile, all CV versions, Career Memory, Interview Prep &amp; Live session records, and preserved original files.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setResetDialogOpen(true)}>
            <RotateCcw size={13} />
            <span>Reset Career &amp; Documents</span>
          </Button>
        </div>
      </Card>

      {onSaveCareer && isMasterProfile(career) && (
        <>
          <Dialog
            open={clearHistoryOpen}
            onClose={() => setClearHistoryOpen(false)}
            title="Clear Interview History?"
            description="Choose which interview records to remove. Your CVs, original files, and Career Memory remain untouched."
            footer={
              <>
                <Button
                  data-dialog-safe="true"
                  variant="ghost"
                  size="sm"
                  onClick={() => setClearHistoryOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  loading={saving}
                  onClick={() => {
                    const scope = clearHistoryScope;
                    void onSaveCareer(
                      clearInterviewHistory(career, scope),
                      "Cleared selected interview history",
                    ).then((ok) => {
                      if (ok !== false) {
                        const st = useStore.getState();
                        if (scope === "all" || scope === "practice") {
                          st.setActiveInterviewSession(null);
                          st.setInterviewError(null);
                          st.setInterviewConsentRequired(false);
                        }
                        if (scope === "all" || scope === "live") {
                          st.setPendingContinueLiveSession(null);
                          st.setActiveLiveSessionRecordId(null);
                        }
                        setClearHistoryOpen(false);
                      }
                    });
                  }}
                >
                  Clear selected history
                </Button>
              </>
            }
          >
            <div className="space-y-2 py-1">
              <label className="flex items-center gap-2 font-caption1 text-ink-primary cursor-pointer">
                <input
                  type="radio"
                  checked={clearHistoryScope === "all"}
                  onChange={() => setClearHistoryScope("all")}
                />
                <span>All interview history ({practiceCount} Practice, {liveCount} Live)</span>
              </label>
              <label className="flex items-center gap-2 font-caption1 text-ink-primary cursor-pointer">
                <input
                  type="radio"
                  checked={clearHistoryScope === "live"}
                  onChange={() => setClearHistoryScope("live")}
                />
                <span>Live Interview records &amp; saved recaps only ({liveCount})</span>
              </label>
              <label className="flex items-center gap-2 font-caption1 text-ink-primary cursor-pointer">
                <input
                  type="radio"
                  checked={clearHistoryScope === "practice"}
                  onChange={() => setClearHistoryScope("practice")}
                />
                <span>Interview Practice sessions only ({practiceCount})</span>
              </label>
            </div>
          </Dialog>

          <Dialog
            open={clearMemoryOpen}
            onClose={() => setClearMemoryOpen(false)}
            title="Clear Career Memory?"
            description={`This clears ${memoryCount} structured Career Memory records and pending suggestions. Your Master CV, tailored CV versions, original documents, and interview session history stay intact.`}
            footer={
              <>
                <Button
                  data-dialog-safe="true"
                  variant="ghost"
                  size="sm"
                  onClick={() => setClearMemoryOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  loading={saving}
                  onClick={() => {
                    void onSaveCareer(
                      clearCareerMemoryOnly(career),
                      "Cleared Career Memory records (CV Studio & interview history kept)",
                    ).then((ok) => {
                      if (ok !== false) setClearMemoryOpen(false);
                    });
                  }}
                >
                  Clear Career Memory
                </Button>
              </>
            }
          />
        </>
      )}

      <Dialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        title="Reset Career & Documents?"
        description={`This permanently removes ${draftCount} CV version(s), ${memoryCount} Career Memory records, ${originalsCount} original document record(s), and ${practiceCount + liveCount} interview session(s). Your Settings preferences, communication style, non-career notes, and API keys will NOT be changed.`}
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
              onClick={() => void handleConfirmResetCareer()}
            >
              Reset Career &amp; Documents
            </Button>
          </>
        }
      />
    </div>
  );
}
