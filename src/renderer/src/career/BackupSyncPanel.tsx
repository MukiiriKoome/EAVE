import { useRef, useState } from "react";
import type { CareerBackupInspection } from "@shared/api";
import {
  exportCareerProfileJson,
  isMasterProfile,
  type CareerProfileUnion,
} from "@shared/career";
import { feedback } from "../lib/feedbackService";
import { Archive, Check, Download, FileText, RotateCcw, ShieldCheck, Upload } from "../components/icons";
import { Button, Card, Dialog, Notice } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";

interface Props {
  career: CareerProfileUnion;
  saving: boolean;
  onBackupRestored: (restored: CareerProfileUnion, toastMsg?: string) => void;
  onResetCareer: () => Promise<void>;
  onNavigateToMemory?: () => void;
}

/** Local backup export/restore (Portable JSON vs Complete Archive .zip) and explicit Career Reset. */
export function BackupSyncPanel({
  career,
  saving,
  onBackupRestored,
  onResetCareer,
  onNavigateToMemory,
}: Props): JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inspecting, setInspecting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [exportingArchive, setExportingArchive] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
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
    if (!stagedBackup) return;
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
          All Career data lives locally on your device (<code className="font-mono font-caption2">career-profile.json</code> and{" "}
          <code className="font-mono font-caption2">career/originals/</code>). Settings preferences and API keys are stored separately and are never mixed into Career backups.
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
              Lightweight text backup containing your Master Profile, Master CV &amp; {draftCount} tailored version{draftCount === 1 ? "" : "s"}, Career Memory provenance, and original-document <strong>metadata &amp; hashes only</strong>.
            </p>
            <p className="font-caption2 text-ink-muted">
              Does <strong>not</strong> include actual binary PDF/DOCX files stored in originals/.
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
              Complete verifiable bundle including everything in Portable JSON <strong>plus {preservedOriginalsCount} preserved original file{preservedOriginalsCount === 1 ? "" : "s"}</strong> ({originalsCount} metadata record{originalsCount === 1 ? "" : "s"}) and a SHA-256 integrity manifest.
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
              Every restore verifies schema integrity, secret safety, path safety, and SHA-256 checksums before previewing changes. A local <code className="font-mono font-caption2">.bak</code> copy is always saved first.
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

      {/* Explicit Reset Career & Documents (strictly isolated from Settings) */}
      <Card variant="borderless" className="p-4 space-y-2.5 border border-line-subtle">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-body-strong font-semibold text-ink-primary">
              Reset Career &amp; Documents
            </h3>
            <p className="font-caption1 text-ink-secondary mt-0.5">
              Permanently deletes Master Profile, Master CV, tailored CV versions, Career Memory, Interview Prep packs, and preserved original files. App preferences and API keys stay intact.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setResetDialogOpen(true)}>
            <RotateCcw size={13} />
            <span>Reset Career &amp; Documents</span>
          </Button>
        </div>
      </Card>

      <Dialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        title="Reset Career & Documents?"
        description="This permanently removes your Master CV, tailored CV versions, Career Memory, provenance, original uploaded documents, and Interview Prep history. Your Settings preferences, communication style, non-career notes, and API keys will NOT be changed."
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
