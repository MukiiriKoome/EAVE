import { useEffect, useId, useRef, useState } from "react";
import {
  applyCvProfileProposal,
  buildUserProfileProposalFromCv,
  MAX_CV_FILE_BYTES,
  parseResumeText,
  type CvFieldMergeMode,
  type CvFieldProposal,
  type CvProfileFieldKey,
  type CvProfileImportProposal,
  type DocumentExtractionResult,
} from "@shared/cvImport";
import {
  looksLikeSecretValue,
  PROFILE_FIELD_LIMITS,
  PROFILE_TOTAL_MAX_CHARS,
} from "@shared/profile";
import type { UserProfile } from "@shared/types";
import { Check, FileText, ICON_STROKE, ShieldCheck, Upload, X } from "./icons";
import {
  Button,
  Disclosure,
  FieldMessage,
  FOCUS_RING,
  IconButton,
  Input,
  Notice,
  Spinner,
  StatusPill,
  Textarea,
} from "./ui";

const FIELD_ORDER: readonly CvProfileFieldKey[] = [
  "role",
  "background",
  "skills",
  "ongoingContext",
  "notes",
];

interface Props {
  open: boolean;
  existingProfile: UserProfile;
  saving?: boolean;
  onClose: () => void;
  onConfirmSave: (nextProfile: UserProfile, fileName: string) => Promise<void> | void;
}

/**
 * Accessible modal for importing a local CV / resume (.pdf, .docx, .txt),
 * reviewing and editing extracted fields against the existing Persistent Profile,
 * and saving only after explicit user confirmation.
 */
export function CvImportModal({
  open,
  existingProfile,
  saving = false,
  onClose,
  onConfirmSave,
}: Props): JSX.Element | null {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [dragging, setDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [proposal, setProposal] = useState<CvProfileImportProposal | null>(null);

  useEffect(() => {
    if (!open) {
      setDragging(false);
      setExtracting(false);
      setErrorMsg(null);
      setProposal(null);
      return;
    }

    triggerRef.current = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !saving) {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    const closeBtn = dialogRef.current?.querySelector<HTMLElement>(
      'button[aria-label="Close import dialog"]',
    );
    closeBtn?.focus();

    return () => {
      window.removeEventListener("keydown", onKey);
      const prev = triggerRef.current;
      triggerRef.current = null;
      if (prev && prev.isConnected) prev.focus();
    };
  }, [open, saving]);

  if (!open) return null;

  const processExtractionResult = (res: DocumentExtractionResult): void => {
    if (!res.ok) {
      setErrorMsg(res.message);
      setProposal(null);
      return;
    }
    const parsed = parseResumeText(res.text);
    const nextProposal = buildUserProfileProposalFromCv(res, parsed, existingProfile);
    setErrorMsg(null);
    setProposal(nextProposal);
  };

  const handlePickFile = async (): Promise<void> => {
    if (extracting || saving) return;
    setErrorMsg(null);
    setExtracting(true);
    try {
      const response = await window.keet.documents.pickAndExtract();
      if (response.cancelled || !response.result) return;
      processExtractionResult(response.result);
    } catch {
      setErrorMsg("Could not open or read the selected document. Please try another file.");
    } finally {
      setExtracting(false);
    }
  };

  const handleDroppedFile = async (file: File): Promise<void> => {
    if (extracting || saving) return;
    setErrorMsg(null);
    if (file.size === 0) {
      setErrorMsg(`"${file.name}" is empty.`);
      return;
    }
    if (file.size > MAX_CV_FILE_BYTES) {
      const limitMb = Math.round(MAX_CV_FILE_BYTES / (1024 * 1024));
      setErrorMsg(`"${file.name}" exceeds the ${limitMb} MB local import limit.`);
      return;
    }
    setExtracting(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = await window.keet.documents.extractBuffer({
        fileName: file.name,
        data: buf,
        mimeType: file.type || undefined,
      });
      processExtractionResult(res);
    } catch {
      setErrorMsg(`Could not read "${file.name}". Please ensure it is a valid PDF, DOCX, or TXT file.`);
    } finally {
      setExtracting(false);
    }
  };

  const updateProposalField = (
    key: CvProfileFieldKey,
    patch: Partial<CvFieldProposal>,
  ): void => {
    setProposal((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        fields: {
          ...prev.fields,
          [key]: {
            ...prev.fields[key],
            ...patch,
          },
        },
      };
    });
  };

  const acceptedCount = proposal
    ? FIELD_ORDER.filter(
        (key) => proposal.fields[key].accepted && proposal.fields[key].proposedValue.trim().length > 0,
      ).length
    : 0;

  const previewMergedProfile = proposal
    ? applyCvProfileProposal(existingProfile, proposal.fields)
    : existingProfile;

  const projectedChars =
    previewMergedProfile.role.length +
    previewMergedProfile.background.length +
    previewMergedProfile.skills.length +
    previewMergedProfile.ongoingContext.length +
    previewMergedProfile.notes.length;

  const secretError = proposal
    ? FIELD_ORDER.some(
        (k) => proposal.fields[k].accepted && looksLikeSecretValue(proposal.fields[k].proposedValue),
      )
    : false;

  const handleConfirm = async (): Promise<void> => {
    if (!proposal || secretError || acceptedCount === 0 || saving) return;
    await onConfirmSave(previewMergedProfile, proposal.fileName);
  };

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving && !extracting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="animate-popover flex max-h-[90vh] w-full max-w-[700px] flex-col rounded-2xl border border-line bg-bg-popover text-ink-primary shadow-dialog outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="flex items-center gap-2 text-[15.5px] font-semibold tracking-[-0.01em] text-ink-primary"
            >
              <FileText size={16} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
              <span>Import CV / Resume into Persistent Profile</span>
            </h2>
            <p className="mt-1 text-[12.5px] leading-snug text-ink-secondary">
              Extract structured background details locally on your device. Review every field before saving.
            </p>
          </div>
          <IconButton
            size="xs"
            onClick={onClose}
            disabled={saving}
            aria-label="Close import dialog"
          >
            <X size={14} strokeWidth={ICON_STROKE} />
          </IconButton>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <Notice
            tone="info"
            compact
            title="Processed locally on your device"
            message="Text extraction runs locally inside Eave for PDF, DOCX, and TXT files. Your resume is not uploaded to any cloud provider here, and nothing is saved until you click Save to Persistent Profile."
          />

          {!proposal && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!dragging) setDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleDroppedFile(file);
              }}
              className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-9 text-center transition-colors ${
                dragging
                  ? "border-accent bg-accent-tint"
                  : "border-line bg-bg-surface hover:border-line-strong"
              }`}
            >
              {extracting ? (
                <div className="flex flex-col items-center gap-2.5">
                  <Spinner size={20} className="text-accent-text" />
                  <div className="text-[13.5px] font-medium text-ink-primary">
                    Extracting CV text locally…
                  </div>
                  <div className="text-[12px] text-ink-muted">
                    Detecting sections, skills, experience, and credentials
                  </div>
                </div>
              ) : (
                <>
                  <div className="mb-3 grid h-10 w-10 place-items-center rounded-xl bg-accent-tint text-accent-text">
                    <Upload size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  </div>
                  <div className="text-[14px] font-medium text-ink-primary">
                    Drop your CV or resume here
                  </div>
                  <p className="mt-1 max-w-[420px] text-[12.5px] text-ink-secondary">
                    Supports text-based <span className="font-medium text-ink-primary">.pdf</span>,{" "}
                    <span className="font-medium text-ink-primary">.docx</span>, and{" "}
                    <span className="font-medium text-ink-primary">.txt</span> files up to 10 MB.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Button variant="primary" size="md" onClick={() => void handlePickFile()}>
                      Choose file…
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {errorMsg && <FieldMessage tone="error" message={errorMsg} />}

          {proposal && (
            <div className="space-y-3.5">
              {/* Summary banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-subtle bg-bg-surface px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-ink-primary">
                      {proposal.fileName}
                    </span>
                    <StatusPill tone="accent" dot={false}>
                      {proposal.format.toUpperCase()}
                    </StatusPill>
                    <StatusPill tone="success" dot={false}>
                      {proposal.extractedCount} extracted
                    </StatusPill>
                    {proposal.missingCount > 0 && (
                      <StatusPill tone="warning" dot={false}>
                        {proposal.missingCount} needs input
                      </StatusPill>
                    )}
                  </div>
                  <div className="mt-1 text-[11.5px] text-ink-muted">
                    Sections detected:{" "}
                    {proposal.parsed.detectedSections.length > 0
                      ? proposal.parsed.detectedSections.join(", ")
                      : "Header / general text"}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    setProposal(null);
                    setErrorMsg(null);
                  }}
                >
                  Choose another file
                </Button>
              </div>

              {proposal.warnings.map((w, idx) => (
                <Notice
                  key={`${w.code}-${idx}`}
                  tone="warning"
                  compact
                  message={w.message}
                />
              ))}

              {/* Editable field proposals */}
              <div className="space-y-3">
                {FIELD_ORDER.map((key) => {
                  const item = proposal.fields[key];
                  const limit = PROFILE_FIELD_LIMITS[key];
                  const hasCurrent = item.currentValue.trim().length > 0;
                  const statusTone =
                    item.status === "missing"
                      ? "warning"
                      : item.status === "conflict"
                        ? "accent"
                        : item.status === "unchanged"
                          ? "neutral"
                          : "success";
                  const statusText =
                    item.status === "missing"
                      ? "Needs your input"
                      : item.status === "conflict"
                        ? "Differs from saved"
                        : item.status === "unchanged"
                          ? "Matches saved"
                          : "Extracted";

                  return (
                    <div
                      key={key}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        item.accepted
                          ? "border-line bg-bg-surface"
                          : "border-line-subtle bg-bg-subtle opacity-80"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={item.accepted}
                            onChange={(e) =>
                              updateProposalField(key, { accepted: e.target.checked })
                            }
                            className={`h-3.5 w-3.5 accent-accent ${FOCUS_RING}`}
                          />
                          <span className="text-[13px] font-medium text-ink-primary">
                            {item.label}
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill tone={statusTone} dot={false}>
                            {statusText}
                          </StatusPill>
                          {hasCurrent && item.accepted && (
                            <div className="inline-flex rounded-md border border-line-subtle bg-bg-subtle p-0.5 text-[11px]">
                              {(["merge", "replace"] as CvFieldMergeMode[]).map((mode) => (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() => updateProposalField(key, { mergeMode: mode })}
                                  className={`rounded px-1.5 py-0.5 capitalize transition-colors ${FOCUS_RING} ${
                                    item.mergeMode === mode
                                      ? "bg-bg-elevated font-medium text-ink-primary"
                                      : "text-ink-muted hover:text-ink-primary"
                                  }`}
                                >
                                  {mode === "merge" ? "Append / Merge" : "Replace"}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {item.sourceNotes.length > 0 && (
                        <div className="mt-1 text-[11px] text-ink-muted">
                          {item.sourceNotes.join(" · ")}
                        </div>
                      )}

                      <div className="mt-2.5">
                        {key === "role" ? (
                          <Input
                            type="text"
                            maxLength={limit}
                            value={item.proposedValue}
                            placeholder="Add role or occupation manually…"
                            onChange={(e) =>
                              updateProposalField(key, {
                                proposedValue: e.target.value,
                                accepted: e.target.value.trim().length > 0 ? true : item.accepted,
                              })
                            }
                          />
                        ) : (
                          <Textarea
                            rows={key === "background" ? 5 : 3}
                            maxLength={limit}
                            value={item.proposedValue}
                            placeholder={`No ${item.label.toLowerCase()} detected — type to add if helpful…`}
                            onChange={(e) =>
                              updateProposalField(key, {
                                proposedValue: e.target.value,
                                accepted: e.target.value.trim().length > 0 ? true : item.accepted,
                              })
                            }
                          />
                        )}
                      </div>

                      {hasCurrent && (
                        <div className="mt-2">
                          <Disclosure summary="View currently saved value">
                            <div className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-secondary">
                              {item.currentValue}
                            </div>
                          </Disclosure>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {secretError && (
                <FieldMessage
                  tone="error"
                  message="Remove API keys or credentials from the reviewed text before saving."
                />
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle px-5 py-3.5">
          <div className="flex items-center gap-1.5 text-[11.5px] text-ink-muted">
            <ShieldCheck size={13} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
            {proposal ? (
              <span>
                Projected profile size: {projectedChars.toLocaleString()} /{" "}
                {PROFILE_TOTAL_MAX_CHARS.toLocaleString()} chars · {acceptedCount} field
                {acceptedCount === 1 ? "" : "s"} selected
              </span>
            ) : (
              <span>Local extraction only · Never auto-saved</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            {proposal && (
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                disabled={acceptedCount === 0 || secretError}
                onClick={() => void handleConfirm()}
              >
                <Check size={13} strokeWidth={2} aria-hidden="true" />
                <span>Save to Persistent Profile</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
