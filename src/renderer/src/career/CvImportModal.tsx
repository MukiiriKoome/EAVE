import { useState } from "react";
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
  type MasterProfile,
  updateResumeVersionWithHistory,
} from "@shared/career";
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

interface Props {
  isOpen: boolean;
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  onClose: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
}

/**
 * Unified CV import modal in CV Studio supporting both local deterministic extraction
 * (zero network calls) and consent-gated AI-assisted structuring, while preserving an
 * immutable copy of imported PDF/DOCX/TXT source files.
 */
export function CvImportModal({
  isOpen,
  career,
  settings,
  saving,
  onClose,
  onSaveCareer,
}: Props): JSX.Element | null {
  const [mode, setMode] = useState<"local" | "ai">("local");
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stagingId, setStagingId] = useState<string | undefined>(undefined);
  const [extractionMeta, setExtractionMeta] = useState<DocumentExtractionSuccess | null>(null);
  const [editableText, setEditableText] = useState("");
  const [showManualTextEdit, setShowManualTextEdit] = useState(false);
  const [qualityReport, setQualityReport] = useState<CvExtractionQualityReport | null>(null);
  const [preview, setPreview] = useState<CareerImportPreview | null>(null);
  const [summaryRes, setSummaryRes] = useState<CareerImportResolution>("add");
  const [updateMasterDraft, setUpdateMasterDraft] = useState(true);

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
    setUpdateMasterDraft(quality.status !== "poor" && !hasExistingMasterDraft);
    setError(null);
    setPreview(built);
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
    if (!preview) return;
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
            ...career.sourceDocuments,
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
        await onSaveCareer(
          updatedMaster,
          `Preserved original "${nextPreview.sourceDocument.fileName}" — flagged extraction for review`,
        );
        setPreview(null);
        setStagingId(undefined);
        onClose();
        return;
      }

      let updated: CareerProfileUnion = isCareerProfile(career)
        ? applyCareerImportPreview(career, nextPreview, { summaryResolution: summaryRes })
        : applyCareerImportPreview(career, nextPreview, { summaryResolution: summaryRes });

      if (updateMasterDraft && !isPoorQuality && isMasterProfile(updated)) {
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
          const existingMaster = updated.cvDrafts.find(
            (v) => v.kind === "master" && v.status !== "archived",
          );
          const nextMaster = existingMaster
            ? updateResumeVersionWithHistory(
                existingMaster,
                composed,
                `Updated from ${nextPreview.sourceDocument.fileName}`,
              )
            : createResumeVersion({
                name: "Master CV",
                kind: "master",
                targetRole: updated.identity.headline || updated.targetRoles[0] || "General",
                status: "ready",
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
        }
      }

      await onSaveCareer(
        updated,
        `Imported "${nextPreview.sourceDocument.fileName}" and preserved original copy`,
      );
      setPreview(null);
      setStagingId(undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply imported CV.");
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
              Import CV / Resume
            </h2>
            <p className="font-caption1 text-ink-secondary">
              Original PDF/DOCX files are preserved read-only alongside your editable Master CV.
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
                    <h3 className="font-title3 font-semibold text-ink-primary">
                      Review extracted details — {preview.sourceDocument.fileName}
                    </h3>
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
                    <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>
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

                <label className="flex items-start gap-2.5 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={updateMasterDraft}
                    disabled={qualityReport?.status === "poor"}
                    onChange={(e) => setUpdateMasterDraft(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="font-caption1 text-ink-secondary">
                    {qualityReport?.status === "poor"
                      ? "Disabled for poor-quality extractions: original will be preserved cleanly and parsed snippets queued for review without promoting corrupt text into your Master CV."
                      : hasExistingMasterDraft
                        ? "Regenerate Master CV Markdown from merged structured records (leave unchecked to preserve custom Master CV wording while keeping new records)."
                        : "Create Master CV from imported records right now."}
                  </span>
                </label>

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" loading={saving} onClick={() => void handleApplyLocal()}>
                    {qualityReport?.status === "poor"
                      ? "Preserve original & queue for review"
                      : "Apply import & preserve original"}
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
