import { useEffect, useRef, useState } from "react";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  composeMasterResumeMarkdown,
  createCareerId,
  createMasterProvenance,
  createResumeVersion,
  isCareerProfile,
  isMasterProfile,
  proposeCareerMemorySuggestion,
  type CareerImportPreview,
  type CareerImportResolution,
  type CareerProfileUnion,
  type MasterCVDraft,
  type MasterProfile,
  updateResumeVersionWithHistory,
} from "@shared/career";
import { replaceCvDraftContent } from "@shared/careerLifecycle";
import {
  assessCvExtractionQuality,
  parseResumeText,
  type CvExtractionQualityReport,
  type DocumentExtractionResult,
  type DocumentExtractionSuccess,
} from "@shared/cvImport";
import type { RendererSettings } from "@shared/types";
import { FileText, ICON_STROKE, Sparkles, Upload, X } from "../components/icons";
import { Button, Card, Notice, SegmentedControl, Textarea } from "../components/ui";
import { CvAiImport } from "./CvAiImport";
import { clearPendingCvImport, writePendingCvImport } from "./unsavedCvDraft";

export interface CvImportCompletionResult {
  draftId?: string;
  draftName?: string;
  mode: "added" | "replaced" | "memory-only";
}

interface Props {
  isOpen: boolean;
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  resumeStagingId?: string;
  resumeMode?: "local" | "ai";
  replaceTargetDraft?: MasterCVDraft | null;
  initialTarget?: "new-cv" | "update-master";
  onCompleted?: (result: CvImportCompletionResult) => void;
  onClose: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
}

/**
 * Unified CV import and Replace CV modal supporting both local deterministic extraction
 * (zero network calls) and consent-gated AI-assisted structuring, while preserving an
 * immutable copy of imported PDF/DOCX/TXT source files and CV version history.
 */
export function CvImportModal({
  isOpen,
  career,
  settings,
  saving,
  resumeStagingId,
  resumeMode,
  replaceTargetDraft = null,
  initialTarget,
  onCompleted,
  onClose,
  onSaveCareer,
}: Props): JSX.Element | null {
  const [mode, setMode] = useState<"local" | "ai">(resumeMode ?? "local");
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stagingId, setStagingId] = useState<string | undefined>(undefined);
  const [extractionMeta, setExtractionMeta] = useState<DocumentExtractionSuccess | null>(null);
  const [editableText, setEditableText] = useState("");
  const [showManualTextEdit, setShowManualTextEdit] = useState(false);
  const [qualityReport, setQualityReport] = useState<CvExtractionQualityReport | null>(null);
  const [preview, setPreview] = useState<CareerImportPreview | null>(null);
  const [summaryRes, setSummaryRes] = useState<CareerImportResolution>("add");
  const [importTarget, setImportTarget] = useState<"new-cv" | "update-master" | "memory-only">(
    initialTarget ?? "new-cv",
  );
  const [mergeMasterMemoryOnReplace, setMergeMasterMemoryOnReplace] = useState(true);
  const applyingRef = useRef(false);
  const resumedStagingRef = useRef<string | null>(null);
  const resumeStateRef = useRef({
    preview: null as CareerImportPreview | null,
    mode: "local" as "local" | "ai",
    onResult: (_res: DocumentExtractionResult): void => {},
  });
  resumeStateRef.current.preview = preview;
  resumeStateRef.current.mode = mode;

  useEffect(() => {
    if (!isOpen) {
      resumedStagingRef.current = null;
      return;
    }
    setError(null);
    setMergeMasterMemoryOnReplace(true);
    if (initialTarget) {
      setImportTarget(initialTarget);
    }
    if (resumeMode && resumeMode !== resumeStateRef.current.mode) {
      setMode(resumeMode);
    }
    if (
      (resumeMode ?? "local") !== "local" ||
      !resumeStagingId ||
      resumeStateRef.current.preview ||
      resumedStagingRef.current === resumeStagingId
    ) {
      return;
    }
    resumedStagingRef.current = resumeStagingId;
    setExtracting(true);
    setError(null);
    void window.keet.documents
      .resumeStagedImport(resumeStagingId)
      .then((res) => {
        if (!res.ok) {
          clearPendingCvImport();
        }
        resumeStateRef.current.onResult(res);
      })
      .catch(() => {
        setError("Could not resume the staged CV import.");
      })
      .finally(() => {
        setExtracting(false);
      });
  }, [isOpen, initialTarget, resumeMode, resumeStagingId]);

  if (!isOpen) return null;

  const hasExistingMasterDraft = isMasterProfile(career)
    ? career.cvDrafts.some((d) => d.kind === "master" && d.status !== "archived")
    : career.resumeVersions.some((d) => d.kind === "master" && d.status !== "archived");

  const buildPreviewFromText = (
    res: DocumentExtractionSuccess,
    sourceText: string,
  ): void => {
    const parsed = parseResumeText(sourceText);
    const quality = assessCvExtractionQuality({
      text: sourceText,
      format: res.format,
      byteSize: res.byteSize,
      pageCount: res.pageCount,
      isLikelyScanned: res.isLikelyScanned,
      parsed,
    });
    const hasContent = Boolean(
      parsed.fullName ||
        parsed.headline ||
        parsed.summary ||
        parsed.experience.length > 0 ||
        parsed.skills.length > 0 ||
        parsed.education.length > 0 ||
        parsed.projects.length > 0 ||
        parsed.certifications.length > 0,
    );
    const built = buildCareerImportPreview(
      parsed,
      {
        fileName: res.fileName,
        format: res.format,
        importedAt: Date.now(),
        charCount: sourceText.length,
        excerpt: sourceText,
        sha256: res.sha256,
        byteSize: res.byteSize,
        extractionStatus: quality.status,
        qualityIssues: quality.issues.map((i) => `${i.title}: ${i.detail}`).slice(0, 12),
      },
      career,
    );
    for (const w of res.warnings) {
      if (!built.warnings.includes(w.message)) {
        built.warnings.push(w.message);
      }
    }
    if (!hasContent) {
      built.warnings.unshift(
        "Limited structure detected in this document. Review fields carefully, edit extracted text manually, or switch to AI-Assisted Import.",
      );
    }
    setQualityReport(quality);
    setSummaryRes(built.summaryConflict || quality.status === "poor" ? "skip" : "add");
    setImportTarget(
      quality.status === "poor"
        ? "memory-only"
        : initialTarget ?? (hasExistingMasterDraft ? "new-cv" : "update-master"),
    );
    setError(null);
    setPreview(built);
    writePendingCvImport({
      fileName: res.fileName,
      mode: "local",
      savedAt: Date.now(),
      stagingId: res.stagingId,
      format: res.format,
      sha256: res.sha256,
      byteSize: res.byteSize,
    });
  };

  const handleExtractionResult = (res: DocumentExtractionResult): void => {
    if (!res.ok) {
      setError(res.message);
      setPreview(null);
      setStagingId(undefined);
      setExtractionMeta(null);
      setQualityReport(null);
      return;
    }
    setStagingId(res.stagingId);
    setExtractionMeta(res);
    setEditableText(res.text);
    setShowManualTextEdit(res.qualityReport?.status === "poor" || res.isLikelyScanned);
    buildPreviewFromText(res, res.text);
  };
  resumeStateRef.current.onResult = handleExtractionResult;

  const handleReparseEditedText = (): void => {
    if (!extractionMeta) return;
    buildPreviewFromText(extractionMeta, editableText);
  };

  const handlePickLocal = async (): Promise<void> => {
    setExtracting(true);
    setError(null);
    try {
      const picked = await window.keet.documents.pickAndExtract();
      if (!picked.cancelled && picked.result) {
        handleExtractionResult(picked.result);
      }
    } catch {
      setError("Could not read the selected document.");
    } finally {
      setExtracting(false);
    }
  };

  const handleApplyLocal = async (): Promise<void> => {
    if (!preview || applyingRef.current || saving) return;
    applyingRef.current = true;
    setError(null);
    try {
      let nextPreview = preview;
      if (stagingId) {
        const preserved = await window.keet.documents.preserveOriginal({
          stagingId,
          fileName: preview.sourceDocument.fileName,
          format: preview.sourceDocument.format,
        });
        if (preserved.ok && preserved.storedFileId) {
          nextPreview = {
            ...preview,
            sourceDocument: {
              ...preview.sourceDocument,
              storedFileId: preserved.storedFileId,
              sha256: preserved.sha256 ?? preview.sourceDocument.sha256,
              byteSize: preserved.byteSize ?? preview.sourceDocument.byteSize,
              binaryPreserved: true,
            },
          };
        }
      }

      const isPoorQuality = qualityReport?.status === "poor";
      if (replaceTargetDraft && isPoorQuality) {
        setError(
          `Blocked replacing "${replaceTargetDraft.name}" because the extracted text quality is poor. Correct the text manually, retry with AI-assisted import, or choose another file.`,
        );
        return;
      }

      if (isPoorQuality && isMasterProfile(career)) {
        // Never promote corrupted/poor extraction directly into trusted Master CV records:
        // preserve original binary + record sourceDocument marked for review + queue excerpt/summary safely for review.
        const reviewProv = createMasterProvenance({
          sourceType: "cv-import",
          sourceLabel: `Low-quality CV import (${nextPreview.sourceDocument.fileName})`,
          verification: "ai-suggested",
          includeInAiContext: false,
        });
        let updatedMaster: MasterProfile = {
          ...career,
          updatedAt: Date.now(),
          sourceDocuments: [
            {
              ...nextPreview.sourceDocument,
              extractionStatus: "poor" as const,
            },
            ...career.sourceDocuments.filter(
              (d) =>
                !(
                  nextPreview.sourceDocument.sha256 &&
                  d.sha256 === nextPreview.sourceDocument.sha256
                ) &&
                !(
                  nextPreview.sourceDocument.storedFileId &&
                  d.storedFileId === nextPreview.sourceDocument.storedFileId
                ),
            ),
          ].slice(0, 15),
          skills: [
            ...career.skills,
            ...nextPreview.newSkills.map((s) => ({
              ...s,
              id: s.id || createCareerId("skl"),
              provenance: reviewProv,
            })),
          ].slice(0, 150),
        };
        const reviewText =
          nextPreview.summaryCandidate || editableText.trim().slice(0, 1_400);
        if (reviewText) {
          updatedMaster = proposeCareerMemorySuggestion(updatedMaster, {
            category: "fact",
            title: `Review extracted CV (${nextPreview.sourceDocument.fileName})`,
            content: reviewText,
            sourceType: "cv-import",
            sourceLabel: nextPreview.sourceDocument.fileName,
          }).profile;
        }
        const ok = await onSaveCareer(
          updatedMaster,
          `Preserved original "${nextPreview.sourceDocument.fileName}" — flagged extraction for review`,
        );
        if (ok === false) return;
        clearPendingCvImport();
        setPreview(null);
        setStagingId(undefined);
        onCompleted?.({ mode: "memory-only" });
        onClose();
        return;
      }

      if (replaceTargetDraft && isMasterProfile(career)) {
        const shouldMergeMemory =
          replaceTargetDraft.kind === "master" && mergeMasterMemoryOnReplace;
        const baseForReplace = shouldMergeMemory
          ? (applyCareerImportPreview(career, nextPreview, {
              summaryResolution: summaryRes,
            }) as MasterProfile)
          : career;

        const composedFromPreview = (() => {
          const tempProfile = shouldMergeMemory
            ? baseForReplace
            : (applyCareerImportPreview(career, nextPreview, {
                summaryResolution: summaryRes,
              }) as MasterProfile);
          const extraSectionsMd =
            nextPreview.additionalSections && nextPreview.additionalSections.length > 0
              ? nextPreview.additionalSections
                  .filter((s) => s.heading.trim() && s.content.trim())
                  .map((s) => `## ${s.heading.trim()}\n\n${s.content.trim()}`)
                  .join("\n\n")
              : "";
          return [composeMasterResumeMarkdown(tempProfile), extraSectionsMd]
            .filter(Boolean)
            .join("\n\n")
            .trim();
        })();

        const replacementMd =
          composedFromPreview.replace(/\s+/g, "").length >= 40
            ? composedFromPreview
            : editableText.trim();

        const replaced = replaceCvDraftContent(baseForReplace, replaceTargetDraft.id, {
          contentMarkdown: replacementMd,
          note: `Replaced from ${nextPreview.sourceDocument.fileName}`,
          sourceDocument: nextPreview.sourceDocument,
          reviewStatus: "unreviewed",
        });

        if (!replaced.ok) {
          setError(replaced.reason);
          return;
        }

        const ok = await onSaveCareer(
          replaced.career,
          `Replaced "${replaceTargetDraft.name}" (previous copy kept in history)`,
        );
        if (ok === false) return;
        clearPendingCvImport();
        setPreview(null);
        setStagingId(undefined);
        onCompleted?.({
          draftId: replaced.updated.id,
          draftName: replaced.updated.name,
          mode: "replaced",
        });
        onClose();
        return;
      }

      let updated: CareerProfileUnion = isCareerProfile(career)
        ? applyCareerImportPreview(career, nextPreview, { summaryResolution: summaryRes })
        : applyCareerImportPreview(career, nextPreview, { summaryResolution: summaryRes });

      let completedDraft: { draftId?: string; draftName?: string; mode: "added" | "memory-only" } = {
        mode: "memory-only",
      };

      if (!isPoorQuality && isMasterProfile(updated) && importTarget !== "memory-only") {
        const extraSectionsMd =
          nextPreview.additionalSections && nextPreview.additionalSections.length > 0
            ? nextPreview.additionalSections
                .filter((s) => s.heading.trim() && s.content.trim())
                .map((s) => `## ${s.heading.trim()}\n\n${s.content.trim()}`)
                .join("\n\n")
            : "";
        const composed = [composeMasterResumeMarkdown(updated), extraSectionsMd]
          .filter(Boolean)
          .join("\n\n")
          .trim();
        if (composed.trim()) {
          if (importTarget === "update-master") {
            const existingMaster = updated.cvDrafts.find(
              (v) => v.kind === "master" && v.status !== "archived",
            );
            const nextMaster = existingMaster
              ? {
                  ...updateResumeVersionWithHistory(
                    existingMaster,
                    composed,
                    `Updated from ${nextPreview.sourceDocument.fileName}`,
                  ),
                  sourceDocumentId: nextPreview.sourceDocument.id,
                  sourceDocumentName: nextPreview.sourceDocument.fileName,
                  reviewStatus: "unreviewed" as const,
                }
              : createResumeVersion({
                  name: "Master CV",
                  kind: "master",
                  targetRole: updated.identity.headline || updated.targetRoles[0] || "General",
                  status: "ready",
                  sourceDocumentId: nextPreview.sourceDocument.id,
                  sourceDocumentName: nextPreview.sourceDocument.fileName,
                  reviewStatus: "unreviewed",
                  contentMarkdown: composed,
                  note: `Seeded from ${nextPreview.sourceDocument.fileName}`,
                });
            updated = {
              ...updated,
              cvDrafts: [
                nextMaster,
                ...updated.cvDrafts.filter((v) => v.id !== nextMaster.id),
              ],
            };
            completedDraft = {
              draftId: nextMaster.id,
              draftName: nextMaster.name,
              mode: "added",
            };
          } else {
            const baseName = nextPreview.sourceDocument.fileName.replace(/\.[^.]+$/, "").trim() || "Imported CV";
            const newDraft = createResumeVersion({
              name: baseName,
              kind: "tailored",
              targetRole: updated.identity.headline || updated.targetRoles[0] || "General",
              status: "draft",
              sourceVersionId: updated.cvDrafts.find((v) => v.kind === "master" && v.status !== "archived")?.id,
              sourceDocumentId: nextPreview.sourceDocument.id,
              sourceDocumentName: nextPreview.sourceDocument.fileName,
              reviewStatus: "unreviewed",
              contentMarkdown: composed,
              note: `Imported as separate CV from ${nextPreview.sourceDocument.fileName}`,
            });
            updated = {
              ...updated,
              cvDrafts: [newDraft, ...updated.cvDrafts],
            };
            completedDraft = {
              draftId: newDraft.id,
              draftName: newDraft.name,
              mode: "added",
            };
          }
        }
      }

      const ok = await onSaveCareer(
        updated,
        `Imported "${nextPreview.sourceDocument.fileName}" and preserved original copy`,
      );
      if (ok === false) return;
      clearPendingCvImport();
      setPreview(null);
      setStagingId(undefined);
      onCompleted?.(completedDraft);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply imported CV.");
    } finally {
      applyingRef.current = false;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-bg-app/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cv-import-modal-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle bg-bg-elevated px-5 py-3.5">
        <div className="flex items-center gap-3">
          <Upload size={18} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
          <div>
            <h2 id="cv-import-modal-title" className="font-title2 font-semibold text-ink-primary">
              {replaceTargetDraft ? `Replace “${replaceTargetDraft.name}”` : "Import CV / Resume"}
            </h2>
            <p className="font-caption1 text-ink-secondary">
              {replaceTargetDraft
                ? "Upload a newer PDF, DOCX, or TXT to update this CV in place. The previous version stays in history and originals stay read-only."
                : "Original PDF/DOCX files are preserved read-only alongside your editable CVs."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <SegmentedControl
            ariaLabel="CV import method"
            size="sm"
            value={mode}
            onChange={(m) => setMode(m === "ai" ? "ai" : "local")}
            options={[
              { value: "local", label: "Local extract" },
              { value: "ai", label: "AI-assisted" },
            ]}
          />
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close import dialog">
            <X size={16} strokeWidth={ICON_STROKE} />
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {mode === "ai" ? (
          <CvAiImport
            career={career}
            settings={settings}
            saving={saving}
            resumeStagingId={resumeMode === "ai" ? resumeStagingId : undefined}
            replaceTargetDraft={replaceTargetDraft}
            onCompleted={onCompleted}
            onSaveCareer={onSaveCareer}
            onClose={onClose}
          />
        ) : (
          <div className="mx-auto max-w-3xl space-y-5">
            {!preview ? (
              <Card variant="tint" className="p-8 text-center space-y-4">
                <FileText size={40} strokeWidth={ICON_STROKE} className="mx-auto text-accent-text" aria-hidden="true" />
                <div className="space-y-1.5">
                  <h3 className="font-title3 font-semibold text-ink-primary">
                    Extract &amp; review locally on this device
                  </h3>
                  <p className="font-body text-ink-secondary max-w-lg mx-auto">
                    Choose a text-based PDF, DOCX, or TXT file. Nothing is sent to external AI providers, and your original file stays untouched in local storage.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <Button variant="primary" size="md" loading={extracting} onClick={() => void handlePickLocal()}>
                    <Upload size={14} strokeWidth={ICON_STROKE} />
                    <span>Choose PDF, DOCX, or TXT</span>
                  </Button>
                  <Button variant="secondary" size="md" onClick={() => setMode("ai")}>
                    <Sparkles size={14} strokeWidth={ICON_STROKE} />
                    <span>Use AI-assisted extraction instead</span>
                  </Button>
                </div>
              </Card>
            ) : (
              <Card variant="borderless" className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-title3 font-semibold text-ink-primary">
                        Review extracted details — {preview.sourceDocument.fileName}
                      </h3>
                      <span
                        className={`rounded-full border px-2 py-0.5 font-caption2 font-medium ${
                          qualityReport?.status === "poor"
                            ? "border-state-error-border bg-state-error-soft text-state-error"
                            : qualityReport?.status === "needs-review"
                              ? "border-state-warning-border bg-state-warning-soft text-state-warning"
                              : "border-state-success-border bg-state-success-soft text-state-success"
                        }`}
                      >
                        {qualityReport?.status === "poor"
                          ? "Poor text quality"
                          : qualityReport?.status === "needs-review"
                            ? "Needs quick check"
                            : "Ready to save"}
                      </span>
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-2 font-caption2 text-ink-secondary pt-0.5"
                      aria-label="Import pipeline status"
                    >
                      <span className="text-state-success font-medium">1. File read</span>
                      <span className="text-ink-muted" aria-hidden="true">→</span>
                      <span className="text-state-success font-medium">2. Text extracted</span>
                      <span className="text-ink-muted" aria-hidden="true">→</span>
                      <span
                        className={`font-medium ${
                          qualityReport?.status === "poor"
                            ? "text-state-error"
                            : qualityReport?.status === "needs-review"
                              ? "text-state-warning"
                              : "text-state-success"
                        }`}
                      >
                        3. Quality check ({qualityReport?.status === "poor" ? "low signal" : qualityReport?.status === "needs-review" ? "check fields" : "passed"})
                      </span>
                      <span className="text-ink-muted" aria-hidden="true">→</span>
                      <span className="text-ink-primary font-medium">
                        4. Original preserved on save
                      </span>
                    </div>
                    <p className="font-caption1 text-ink-secondary">
                      {preview.newExperience.length} new role{preview.newExperience.length === 1 ? "" : "s"},{" "}
                      {preview.conflictingExperience.length} conflict{preview.conflictingExperience.length === 1 ? "" : "s"},{" "}
                      {preview.newSkills.length} skill{preview.newSkills.length === 1 ? "" : "s"},{" "}
                      {preview.newEducation.length} education, {preview.newProjects.length} project{preview.newProjects.length === 1 ? "" : "s"}
                      {preview.additionalSections && preview.additionalSections.length > 0
                        ? `, ${preview.additionalSections.length} additional section${preview.additionalSections.length === 1 ? "" : "s"}`
                        : ""}.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowManualTextEdit((v) => !v)}
                    >
                      {showManualTextEdit ? "Hide text editor" : "Edit extracted text"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        clearPendingCvImport();
                        setPreview(null);
                        setStagingId(undefined);
                        setExtractionMeta(null);
                      }}
                    >
                      Choose another file
                    </Button>
                  </div>
                </div>

                {qualityReport && qualityReport.status !== "ok" && (
                  <div
                    className={`rounded-lg border p-3 space-y-2 ${
                      qualityReport.status === "poor"
                        ? "border-state-error-border bg-state-error-soft/40"
                        : "border-state-warning-border bg-state-warning-soft/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-body-strong text-ink-primary">
                        {qualityReport.status === "poor"
                          ? "Poor extraction quality — held out of trusted Master CV"
                          : "Extraction needs careful review"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button variant="secondary" size="xs" onClick={() => setShowManualTextEdit(true)}>
                          Correct text manually
                        </Button>
                        <Button variant="secondary" size="xs" onClick={() => setMode("ai")}>
                          Retry with AI-assisted
                        </Button>
                      </div>
                    </div>
                    <ul className="list-disc pl-5 space-y-1 font-caption1 text-ink-secondary">
                      {qualityReport.issues.map((iss, idx) => (
                        <li key={`${iss.code}-${idx}`}>
                          <strong className="text-ink-primary">{iss.title}:</strong> {iss.detail}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {showManualTextEdit && (
                  <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-caption1 font-medium text-ink-primary">
                        Correct extracted text manually before parsing
                      </span>
                      <Button variant="secondary" size="xs" onClick={handleReparseEditedText}>
                        Re-parse edited text
                      </Button>
                    </div>
                    <Textarea
                      label="Editable extracted CV text"
                      rows={8}
                      value={editableText}
                      onChange={(e) => setEditableText(e.target.value)}
                      className="font-mono font-caption1"
                    />
                  </div>
                )}

                {preview.warnings.length > 0 && (
                  <Notice tone="warning" compact message={preview.warnings.join(" ")} />
                )}

                {preview.summaryCandidate && (
                  <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-caption1 font-medium text-ink-primary">
                        {preview.summaryConflict ? "Summary differs from current summary" : "Extracted Summary"}
                      </span>
                      <SegmentedControl
                        ariaLabel="Summary merge choice"
                        size="sm"
                        value={summaryRes}
                        onChange={(v) => setSummaryRes(v as CareerImportResolution)}
                        options={[
                          { value: "add", label: "Add" },
                          ...(preview.summaryConflict ? [{ value: "replace", label: "Replace" }] : []),
                          { value: "skip", label: "Skip" },
                        ]}
                      />
                    </div>
                    <p className="font-caption1 text-ink-secondary line-clamp-3">{preview.summaryCandidate}</p>
                  </div>
                )}

                {preview.conflictingExperience.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-caption1 font-medium text-ink-primary">Experience conflicts</div>
                    {preview.conflictingExperience.map((c, idx) => (
                      <div key={c.existingId} className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-caption1 font-medium text-ink-primary">
                            {c.incoming.role} @ {c.incoming.company}
                          </span>
                          <SegmentedControl
                            ariaLabel={`Conflict resolution for ${c.incoming.role}`}
                            size="sm"
                            value={c.resolution}
                            onChange={(choice) =>
                              setPreview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      conflictingExperience: prev.conflictingExperience.map((item, j) =>
                                        j === idx
                                          ? { ...item, resolution: choice as CareerImportResolution }
                                          : item,
                                      ),
                                    }
                                  : prev,
                              )
                            }
                            options={[
                              { value: "skip", label: "Keep existing" },
                              { value: "replace", label: "Replace" },
                              { value: "add", label: "Add duplicate" },
                            ]}
                          />
                        </div>
                        <p className="font-caption2 text-ink-secondary">
                          {c.incoming.summary ||
                            c.incoming.bullets[0]?.text ||
                            `Incoming update for existing record: ${c.existingLabel}`}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {replaceTargetDraft ? (
                  qualityReport?.status === "poor" ? (
                    <Notice
                      tone="error"
                      compact
                      title={`Cannot replace “${replaceTargetDraft.name}” with poor extraction`}
                      message="Your existing CV has not been changed. Correct the extracted text manually, retry with AI-assisted extraction, or choose a clearer file."
                    />
                  ) : (
                    <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3.5 space-y-2.5">
                      <div className="font-caption1 font-medium text-ink-primary">
                        Replacing “{replaceTargetDraft.name}” ({replaceTargetDraft.kind === "master" ? "Master CV" : "Tailored CV"})
                      </div>
                      <p className="font-caption2 text-ink-secondary">
                        Previous CV text will be saved in Version History, your new uploaded file will be preserved read-only, and past interview snapshots remain unchanged.
                      </p>
                      {replaceTargetDraft.kind === "master" && (
                        <label className="flex items-start gap-2 font-caption2 text-ink-secondary cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={mergeMasterMemoryOnReplace}
                            onChange={(e) => setMergeMasterMemoryOnReplace(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-line accent-accent"
                          />
                          <span>Also merge new roles &amp; skills from this file into Career Memory</span>
                        </label>
                      )}
                    </div>
                  )
                ) : qualityReport?.status === "poor" ? (
                  <Notice
                    tone="warning"
                    compact
                    title="Poor extraction — Master CV protected"
                    message="Original file will be preserved safely and extracted snippets queued for review without creating or overwriting your Master CV."
                  />
                ) : (
                  <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2">
                    <div className="font-caption1 font-medium text-ink-primary">
                      How should Eave store the extracted CV?
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                      <label className="flex items-start gap-2 rounded-md border border-line-subtle bg-bg-surface px-2.5 py-2 cursor-pointer">
                        <input
                          type="radio"
                          name="cv-import-target"
                          checked={importTarget === "new-cv"}
                          onChange={() => setImportTarget("new-cv")}
                          className="mt-0.5"
                        />
                        <span className="font-caption2 text-ink-secondary">
                          <strong className="block text-ink-primary">Add as new separate CV</strong>
                          {hasExistingMasterDraft
                            ? "Keeps Master CV untouched."
                            : "Creates a role-specific CV draft."}
                        </span>
                      </label>
                      <label className="flex items-start gap-2 rounded-md border border-line-subtle bg-bg-surface px-2.5 py-2 cursor-pointer">
                        <input
                          type="radio"
                          name="cv-import-target"
                          checked={importTarget === "update-master"}
                          onChange={() => setImportTarget("update-master")}
                          className="mt-0.5"
                        />
                        <span className="font-caption2 text-ink-secondary">
                          <strong className="block text-ink-primary">
                            {hasExistingMasterDraft ? "Replace Master CV" : "Set as Master CV"}
                          </strong>
                          {hasExistingMasterDraft
                            ? "Saves a version snapshot first."
                            : "Sets your main Master CV."}
                        </span>
                      </label>
                      <label className="flex items-start gap-2 rounded-md border border-line-subtle bg-bg-surface px-2.5 py-2 cursor-pointer">
                        <input
                          type="radio"
                          name="cv-import-target"
                          checked={importTarget === "memory-only"}
                          onChange={() => setImportTarget("memory-only")}
                          className="mt-0.5"
                        />
                        <span className="font-caption2 text-ink-secondary">
                          <strong className="block text-ink-primary">Original &amp; Memory only</strong>
                          Leaves CV Studio drafts untouched.
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      clearPendingCvImport();
                      onClose();
                    }}
                    disabled={saving}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={saving}
                    disabled={Boolean(replaceTargetDraft && qualityReport?.status === "poor")}
                    onClick={() => void handleApplyLocal()}
                  >
                    {replaceTargetDraft
                      ? `Replace “${replaceTargetDraft.name}”`
                      : qualityReport?.status === "poor"
                        ? "Preserve original & queue for review"
                        : "Save CV & preserve original"}
                  </Button>
                </div>
              </Card>
            )}

            {error && <Notice tone="error" compact message={error} />}
          </div>
        )}
      </div>
    </div>
  );
}
