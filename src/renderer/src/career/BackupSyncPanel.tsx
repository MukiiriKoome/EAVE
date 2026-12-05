import { useRef, useState } from "react";
import {
  careerProfileToUserProfileDraft,
  exportCareerProfileJson,
  isMasterProfile,
  MAX_CAREER_JSON_BYTES,
  parseCareerProfileJson,
  type CareerProfileUnion,
} from "@shared/career";
import type { UserProfile } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { Check, Download, ShieldCheck, Upload } from "../components/icons";
import { Button, Card, Notice } from "../components/ui";

interface Props {
  career: CareerProfileUnion;
  persistentProfile: UserProfile;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
  onSyncToPersistentProfile: (nextProfile: UserProfile) => Promise<void>;
}

/** Local backup export/restore and explicit Persistent Profile sync (no remote cloud storage). */
export function BackupSyncPanel({
  career,
  persistentProfile,
  saving,
  onSaveCareer,
  onSyncToPersistentProfile,
}: Props): JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingRestore, setPendingRestore] = useState<{
    fileName: string;
    profile: CareerProfileUnion;
  } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const draftCount = isMasterProfile(career)
    ? career.cvDrafts.length
    : career.resumeVersions.length;
  const originalsCount = career.sourceDocuments.length;

  const handleExportJson = async (): Promise<void> => {
    const json = exportCareerProfileJson(career);
    const res = await window.keet.career.exportFile({
      suggestedName: "eave-career-backup",
      content: json,
      format: "json",
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Saved JSON backup (${res.fileName})`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRestoreError(null);
    if (file.size > MAX_CAREER_JSON_BYTES) {
      setRestoreError("Backup file exceeds the 8 MB import limit.");
      setPendingRestore(null);
      return;
    }
    try {
      const text = await file.text();
      const validated = parseCareerProfileJson(text);
      setPendingRestore({ fileName: file.name, profile: validated });
    } catch (err) {
      setPendingRestore(null);
      setRestoreError(err instanceof Error ? err.message : "Invalid Career JSON backup file.");
    }
  };

  const handleConfirmRestore = async (): Promise<void> => {
    if (!pendingRestore) return;
    try {
      await onSaveCareer(
        pendingRestore.profile,
        `Restored Career backup from ${pendingRestore.fileName}`,
      );
      setPendingRestore(null);
      setRestoreError(null);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : "Could not save restored backup.");
    }
  };

  const restoreVersionCount = pendingRestore
    ? isMasterProfile(pendingRestore.profile)
      ? pendingRestore.profile.cvDrafts.length
      : pendingRestore.profile.resumeVersions.length
    : 0;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-title2 font-semibold tracking-[-0.015em] text-ink-primary">
          Local Backup &amp; Profile Sync
        </h2>
        <p className="font-caption1 leading-relaxed text-ink-secondary">
          Eave stores Career records strictly on this device with restricted file permissions — there is no remote cloud sync service. Use portable JSON backups to transfer or back up your Master CV safely.
        </p>
      </div>

      <Card variant="borderless" className="p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="font-body-strong font-semibold text-ink-primary">
              Portable JSON Backup &amp; Restore
            </h3>
            <p className="font-caption1 text-ink-secondary">
              Currently storing {career.experience.length} roles, {career.skills.length} skills, {draftCount} CV version{draftCount === 1 ? "" : "s"}, and {originalsCount} original document{originalsCount === 1 ? "" : "s"} metadata. Restoring a v1 or v2 backup validates structure and secrets before saving and preserves a local `.bak` recovery copy.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="primary" size="sm" onClick={() => void handleExportJson()}>
            <Download size={13} />
            <span>Export JSON Backup</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={saving}
          >
            <Upload size={13} />
            <span>Choose Backup File (.json)</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
            aria-label="Choose Career JSON backup file"
          />
        </div>

        {restoreError && <Notice tone="error" compact message={restoreError} />}

        {pendingRestore && (
          <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2.5">
            <div className="font-body-strong font-semibold text-ink-primary">
              Review Backup Before Restoring: {pendingRestore.fileName}
            </div>
            <p className="font-caption1 text-ink-secondary">
              {pendingRestore.profile.identity.fullName || "Unnamed profile"}
              {pendingRestore.profile.identity.headline ? ` · ${pendingRestore.profile.identity.headline}` : ""}
              {" — "}
              {pendingRestore.profile.experience.length} roles, {pendingRestore.profile.skills.length} skills,{" "}
              {restoreVersionCount} CV versions.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setPendingRestore(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                onClick={() => void handleConfirmRestore()}
              >
                <Check size={13} />
                <span>Confirm Restore</span>
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card variant="borderless" className="p-4 space-y-3">
        <div>
          <h3 className="font-body-strong font-semibold text-ink-primary">
            Sync Summary to Live Session Profile
          </h3>
          <p className="font-caption1 text-ink-secondary">
            Copies only verified career highlights (headline, confirmed experience, core skills, and target market) into your Persistent Profile for live sessions. Never syncs unapproved AI suggestions or raw CV files, and never exposes Career data to the overlay.
          </p>
        </div>
        <div className="flex justify-start">
          <Button
            variant="secondary"
            size="sm"
            loading={saving}
            onClick={() =>
              void onSyncToPersistentProfile(
                careerProfileToUserProfileDraft(career, persistentProfile),
              )
            }
          >
            <span>Sync Verified Summary to Persistent Profile</span>
          </Button>
        </div>
      </Card>
    </div>
  );
}
