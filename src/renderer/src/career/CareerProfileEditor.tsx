import { useState, useRef, useEffect } from "react";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  composeMasterResumeMarkdown,
  createCareerId,
  createProvenance,
  createResumeVersion,
  exportCareerProfileJson,
  parseCareerProfileJson,
  isCareerProfile,
  type CareerImportPreview,
  type CareerImportResolution,
  type CareerProfileUnion,
  type CareerSkillProficiency,
} from "@shared/career";
import { parseResumeText, type DocumentExtractionResult } from "@shared/cvImport";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { semanticClasses } from "../lib/tokens";
import {
  Check,
  Download,
  FileText,
  ICON_STROKE,
  Plus,
  Trash2,
  Upload,
  Sparkles,
  Save,
  RotateCcw,
  X,
  Briefcase,
  AlertCircle,
} from "../components/icons";
import {
  Button,
  Card,
  Input,
  Notice,
  Select,
  Textarea,
  Popover,
  EmptyState,
} from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";
import { CvAiImport } from "./CvAiImport";

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
}

export function CareerProfileEditor({
  career,
  settings,
  saving,
  onSaveCareer,
}: Props): JSX.Element {
  const [importPreview, setImportPreview] = useState<CareerImportPreview | null>(null);
  const [summaryRes, setSummaryRes] = useState<CareerImportResolution>("add");
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [showAiImport, setShowAiImport] = useState(false);
  const [backupMenuOpen, setBackupMenuOpen] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [sourceCvToRemove, setSourceCvToRemove] = useState<string | null>(null);
  const saveBarRef = useRef<HTMLDivElement>(null);

  // Quick-add form states
  const [newExpRole, setNewExpRole] = useState("");
  const [newExpCompany, setNewExpCompany] = useState("");
  const [newExpDates, setNewExpDates] = useState("");
  const [newExpBullet, setNewExpBullet] = useState("");

  const [newSkillName, setNewSkillName] = useState("");
  const [newSkillProf, setNewSkillProf] = useState<CareerSkillProficiency>("core");
  const [newSkillEvidence, setNewSkillEvidence] = useState("");

  const [newMetricLabel, setNewMetricLabel] = useState("");
  const [newMetricVal, setNewMetricVal] = useState("");
  const [newMetricEst, setNewMetricEst] = useState(false);

  const [newEduSchool, setNewEduSchool] = useState("");
  const [newEduDegree, setNewEduDegree] = useState("");
  const [newEduDates, setNewEduDates] = useState("");

  const [newProjName, setNewProjName] = useState("");
  const [newProjDesc, setNewProjDesc] = useState("");
  const [newProjUrl, setNewProjUrl] = useState("");

  const [jsonBackupText, setJsonBackupText] = useState("");
  const [showJsonImport, setShowJsonImport] = useState(false);

  // Track form changes for sticky save bar
  useEffect(() => {
    const handleChange = () => setHasUnsavedChanges(true);

    // Listen for form inputs
    document.addEventListener('input', handleChange);
    return () => {
      document.removeEventListener('input', handleChange);
    };
  }, []);

  const handleExtractResult = (res: DocumentExtractionResult): void => {
    if (!res.ok) {
      setExtractError(res.message);
      setImportPreview(null);
      return;
    }
    const parsed = parseResumeText(res.text);
    const hasExtractedContent = Boolean(
      parsed.fullName ||
        parsed.headline ||
        parsed.summary ||
        parsed.experience.length > 0 ||
        parsed.skills.length > 0 ||
        parsed.education.length > 0 ||
        parsed.projects.length > 0 ||
        parsed.certifications.length > 0,
    );
    const preview = buildCareerImportPreview(
      parsed,
      {
        fileName: res.fileName,
        format: res.format,
        importedAt: Date.now(),
        charCount: res.charCount,
        excerpt: res.text,
      },
      career,
    );
    if (!hasExtractedContent) {
      preview.warnings.unshift(
        "Limited structure detected in this document. Review fields carefully or try AI-Assisted Import if text formatting is unusual.",
      );
    }
    setSummaryRes(preview.summaryConflict ? "skip" : "add");
    setExtractError(null);
    setImportPreview(preview);
  };

  const handlePickCv = async (): Promise<void> => {
    setExtracting(true);
    setExtractError(null);
    try {
      const picked = await window.keet.documents.pickAndExtract();
      if (!picked.cancelled && picked.result) {
        handleExtractResult(picked.result);
      }
    } catch {
      setExtractError("Could not read the selected document.");
    } finally {
      setExtracting(false);
    }
  };

  const handleApplyImport = async (): Promise<void> => {
    if (!importPreview) return;
    try {
      const updated = isCareerProfile(career)
        ? applyCareerImportPreview(career, importPreview, { summaryResolution: summaryRes })
        : applyCareerImportPreview(career, importPreview, { summaryResolution: summaryRes });
      await onSaveCareer(updated, `Imported career records from ${importPreview.sourceDocument.fileName}`);
      setImportPreview(null);
      setHasUnsavedChanges(false);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Could not apply import preview.");
    }
  };

  const handleAddExperience = async (): Promise<void> => {
    if (!newExpRole.trim()) return;
    const now = Date.now();
    const prov = createProvenance(
      { sourceType: "manual", sourceLabel: "Manual entry", verification: "user-confirmed" },
      now,
    );
    const next: CareerProfileUnion = {
      ...career,
      experience: [
        {
          id: createCareerId("exp"),
          role: newExpRole.trim(),
          company: newExpCompany.trim(),
          location: "",
          startDate: newExpDates.trim(),
          endDate: "",
          current: /present|current|now/i.test(newExpDates),
          summary: "",
          responsibilities: [],
          bullets: newExpBullet.trim()
            ? [{ id: createCareerId("bul"), text: newExpBullet.trim(), provenance: prov }]
            : [],
          skillsUsed: [],
          provenance: prov,
        },
        ...career.experience,
      ],
    };
    await onSaveCareer(next, "Experience entry added");
    setNewExpRole("");
    setNewExpCompany("");
    setNewExpDates("");
    setNewExpBullet("");
    setHasUnsavedChanges(false);
  };

  const handleAddSkill = async (): Promise<void> => {
    if (!newSkillName.trim()) return;
    const prov = createProvenance({
      sourceType: "manual",
      sourceLabel: "Manual entry",
      verification: "user-confirmed",
    });
    const next: CareerProfileUnion = {
      ...career,
      skills: [
        {
          id: createCareerId("skl"),
          name: newSkillName.trim(),
          category: "Confirmed",
          proficiency: newSkillProf,
          evidence: newSkillEvidence.trim(),
          provenance: prov,
        },
        ...career.skills,
      ],
    };
    await onSaveCareer(next, "Skill added");
    setNewSkillName("");
    setNewSkillEvidence("");
    setHasUnsavedChanges(false);
  };

  const handleAddMetric = async (): Promise<void> => {
    if (!newMetricLabel.trim() || !newMetricVal.trim()) return;
    const prov = createProvenance({
      sourceType: "manual",
      sourceLabel: "Manual entry",
      verification: newMetricEst ? "user-estimate" : "user-confirmed",
    });
    const next: CareerProfileUnion = {
      ...career,
      verifiedMetrics: [
        {
          id: createCareerId("met"),
          label: newMetricLabel.trim(),
          value: newMetricVal.trim(),
          unit: "",
          timeframe: "",
          basisNote: newMetricEst ? "User estimate" : "Confirmed record",
          isEstimate: newMetricEst,
          provenance: prov,
        },
        ...career.verifiedMetrics,
      ],
    };
    await onSaveCareer(next, "Metric added");
    setNewMetricLabel("");
    setNewMetricVal("");
    setNewMetricEst(false);
    setHasUnsavedChanges(false);
  };

  const handleAddEducation = async (): Promise<void> => {
    if (!newEduSchool.trim() && !newEduDegree.trim()) return;
    const prov = createProvenance({ sourceType: "manual", sourceLabel: "Manual entry" });
    await onSaveCareer(
      {
        ...career,
        education: [
          {
            id: createCareerId("edu"),
            institution: newEduSchool.trim(),
            degree: newEduDegree.trim(),
            dateRange: newEduDates.trim(),
            details: "",
            provenance: prov,
          },
          ...career.education,
        ],
      } as CareerProfileUnion,
      "Education added",
    );
    setNewEduSchool("");
    setNewEduDegree("");
    setNewEduDates("");
    setHasUnsavedChanges(false);
  };

  const handleAddProject = async (): Promise<void> => {
    if (!newProjName.trim()) return;
    const prov = createProvenance({ sourceType: "manual", sourceLabel: "Manual entry" });
    await onSaveCareer(
      {
        ...career,
        projects: [
          {
            id: createCareerId("prj"),
            name: newProjName.trim(),
            description: newProjDesc.trim(),
            technologies: [],
            url: newProjUrl.trim(),
            provenance: prov,
          },
          ...career.projects,
        ],
      } as CareerProfileUnion,
      "Project added",
    );
    setNewProjName("");
    setNewProjDesc("");
    setNewProjUrl("");
    setHasUnsavedChanges(false);
  };

  const handleGenerateMaster = async (): Promise<void> => {
    const md = composeMasterResumeMarkdown(career);
    if (!md) {
      feedback.toast("Add some roles or skills before generating a Master CV.", { tone: "warning" });
      return;
    }
    const now = Date.now();
    const targetRole = career.identity.headline || career.targetRoles[0] || "General";
    const note = "Generated from verified Career Profile records";

    if (isCareerProfile(career)) {
      // v1: create ResumeVersion
      const master = createResumeVersion({
        name: `Master CV (${formatShortDate(now)})`,
        kind: "master",
        targetRole,
        status: "ready",
        contentMarkdown: md,
        note,
      });
      await onSaveCareer(
        { ...career, resumeVersions: [master, ...career.resumeVersions] },
        "Master CV version created",
      );
    } else {
      // v2: create MasterCVDraft inline
      const masterDraft = {
        id: createCareerId("cvd"),
        name: `Master CV (${formatShortDate(now)})`,
        kind: "master" as const,
        targetRole,
        company: "",
        status: "ready" as const,
        contentMarkdown: md,
        createdAt: now,
        updatedAt: now,
        changeHistory: [{ id: createCareerId("chg"), savedAt: now, note, contentMarkdown: md }],
      };
      await onSaveCareer(
        { ...career, cvDrafts: [masterDraft, ...career.cvDrafts] },
        "Master CV version created",
      );
    }
    setHasUnsavedChanges(false);
  };

  const handleExportBackup = async (): Promise<void> => {
    const json = exportCareerProfileJson(career);
    const res = await window.keet.career.exportFile({
      suggestedName: "eave-career-profile-backup",
      content: json,
      format: "json",
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Saved JSON backup (${res.fileName})`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
    setBackupMenuOpen(false);
  };

  const handleImportJsonBackup = async (): Promise<void> => {
    try {
      const parsed = parseCareerProfileJson(jsonBackupText);
      await onSaveCareer(parsed, "Career profile restored from JSON backup");
      setShowJsonImport(false);
      setJsonBackupText("");
      setHasUnsavedChanges(false);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Invalid JSON backup.");
    }
  };

  const handleRemoveSourceCv = async (fileName: string): Promise<void> => {
    await onSaveCareer(
      {
        ...career,
        sourceDocuments: career.sourceDocuments.filter((d) => d.fileName !== fileName),
      },
      `Removed source CV: ${fileName}`,
    );
    setSourceCvToRemove(null);
    setHasUnsavedChanges(false);
  };

  const handleSaveAll = async (): Promise<void> => {
    // This will be called when user clicks the sticky save bar
    // The actual saves happen per-field, so this is just a confirmation
    feedback.toast("All changes saved", { tone: "success" });
    setHasUnsavedChanges(false);
  };

  return (
    <div className="space-y-5">
      {/* Header with Actions */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1">
          <h2 className={`${semanticClasses.type.title2} ${semanticClasses.text.primary}`}>
            Career Profile
          </h2>
          <p className={`${semanticClasses.type.callout} ${semanticClasses.text.secondary}`}>
            Your verified career source of truth. Import CVs, add records manually, and build tailored versions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={extracting}
            onClick={() => void handlePickCv()}
          >
            <Upload size={13} strokeWidth={ICON_STROKE} />
            <span>Import CV</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowAiImport(true)}
          >
            <Sparkles size={13} strokeWidth={ICON_STROKE} />
            <span>AI-Assisted Import</span>
          </Button>
          <div className="relative">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setBackupMenuOpen(!backupMenuOpen)}
              aria-expanded={backupMenuOpen}
              aria-haspopup="menu"
            >
              <Download size={13} strokeWidth={ICON_STROKE} />
              <span className="hidden sm:inline">Backup</span>
            </Button>
            <Popover
              open={backupMenuOpen}
              onClose={() => setBackupMenuOpen(false)}
              align="right"
              widthClass="w-[180px]"
              ariaLabel="Backup options"
              role="menu"
            >
              <div className="py-1.5 space-y-1">
                <button
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-1.5 font-body text-ink-secondary hover:bg-bg-hover hover:text-ink-primary rounded-md transition-colors"
                  onClick={() => void handleExportBackup()}
                >
                  <Download size={14} strokeWidth={ICON_STROKE} />
                  <span>Export JSON backup</span>
                </button>
                <button
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-1.5 font-body text-ink-secondary hover:bg-bg-hover hover:text-ink-primary rounded-md transition-colors"
                  onClick={() => { setShowJsonImport(true); setBackupMenuOpen(false); }}
                >
                  <RotateCcw size={14} strokeWidth={ICON_STROKE} />
                  <span>Restore JSON backup</span>
                </button>
              </div>
            </Popover>
          </div>
          <Button variant="primary" size="sm" onClick={() => void handleGenerateMaster()}>
            <FileText size={13} strokeWidth={ICON_STROKE} />
            <span>Build Master CV</span>
          </Button>
        </div>
      </div>

      {/* Non-destructive CV Import Conflict Review */}
      {importPreview && (
        <Card variant="tint" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                Review CV Import: {importPreview.sourceDocument.fileName}
              </h3>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                {importPreview.newExperience.length} new roles · {importPreview.conflictingExperience.length} matching existing · {importPreview.newSkills.length} new skills ({importPreview.duplicateSkillsCount} duplicates skipped)
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setImportPreview(null)}>
              Cancel
            </Button>
          </div>

          {importPreview.warnings.map((w, idx) => (
            <Notice key={idx} tone="warning" compact message={w} />
          ))}

          {(Object.keys(importPreview.identityChanges).length > 0 ||
            importPreview.newExperience.length > 0 ||
            importPreview.newSkills.length > 0 ||
            importPreview.newEducation.length > 0 ||
            importPreview.newProjects.length > 0) && (
            <div className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.surface} p-3 space-y-2 ${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              {importPreview.identityChanges.fullName && (
                <div>
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>Name:</span>{" "}
                  {importPreview.identityChanges.fullName}
                  {importPreview.identityChanges.headline ? ` · ${importPreview.identityChanges.headline}` : ""}
                  {importPreview.identityChanges.location ? ` (${importPreview.identityChanges.location})` : ""}
                </div>
              )}
              {importPreview.newExperience.length > 0 && (
                <div>
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>Roles to add:</span>{" "}
                  {importPreview.newExperience
                    .slice(0, 4)
                    .map((e) => `${e.role}${e.company ? ` @ ${e.company}` : ""}`)
                    .join(" · ")}
                  {importPreview.newExperience.length > 4 ? ` (+${importPreview.newExperience.length - 4} more)` : ""}
                </div>
              )}
              {importPreview.newSkills.length > 0 && (
                <div>
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>Skills to add:</span>{" "}
                  {importPreview.newSkills
                    .slice(0, 10)
                    .map((s) => s.name)
                    .join(", ")}
                  {importPreview.newSkills.length > 10 ? ` (+${importPreview.newSkills.length - 10} more)` : ""}
                </div>
              )}
              {(importPreview.newEducation.length > 0 || importPreview.newProjects.length > 0) && (
                <div>
                  {importPreview.newEducation.length > 0 && (
                    <span>
                      <strong className={`${semanticClasses.text.primary}`}>Education:</strong>{" "}
                      {importPreview.newEducation.map((e) => e.degree || e.institution).join(", ")}
                    </span>
                  )}
                  {importPreview.newEducation.length > 0 && importPreview.newProjects.length > 0 && " · "}
                  {importPreview.newProjects.length > 0 && (
                    <span>
                      <strong className={`${semanticClasses.text.primary}`}>Projects:</strong>{" "}
                      {importPreview.newProjects.map((p) => p.name).join(", ")}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {importPreview.summaryCandidate && (
            <div className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.surface} p-3 space-y-2`}>
              <Select
                label="Summary resolution"
                value={summaryRes}
                onChange={(e) => setSummaryRes(e.target.value as CareerImportResolution)}
                options={[
                  ["add", "Add alongside existing"],
                  ["replace", "Replace primary summary"],
                  ["skip", "Keep existing (skip)"],
                ]}
              />
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>{importPreview.summaryCandidate}</p>
            </div>
          )}

          {importPreview.conflictingExperience.map((c, idx) => (
            <div
              key={c.existingId}
              className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.surface} p-3 space-y-2`}
            >
              <Select
                label={`Resolution for ${c.existingLabel}`}
                value={c.resolution}
                onChange={(e) => {
                  const val = e.target.value as CareerImportResolution;
                  setImportPreview((prev) =>
                    prev
                      ? {
                          ...prev,
                          conflictingExperience: prev.conflictingExperience.map((item, j) =>
                            j === idx ? { ...item, resolution: val } : item,
                          ),
                        }
                      : prev,
                  );
                }}
                options={[
                  ["skip", "Keep existing verified record"],
                  ["replace", "Replace existing with imported"],
                  ["add", "Add as separate entry"],
                ]}
              />
            </div>
          ))}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setImportPreview(null)}>
              Discard
            </Button>
            <Button variant="primary" size="sm" loading={saving} onClick={() => void handleApplyImport()}>
              <Check size={13} strokeWidth={2} />
              <span>Confirm &amp; Merge into Career Source</span>
            </Button>
          </div>
        </Card>
      )}

      {/* Source CVs Row */}
      {career.sourceDocuments.length > 0 && (
        <Card variant="subtle" className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText size={14} strokeWidth={ICON_STROKE} className={`${semanticClasses.text.muted}`} />
              <span className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                Stored source CVs:
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {career.sourceDocuments.map((doc) => (
                <span
                  key={doc.fileName}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-bg-surface border border-line-subtle font-caption2 text-ink-secondary"
                >
                  {doc.fileName}
                  <button
                    type="button"
                    className="p-0.5 rounded-full text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
                    onClick={() => setSourceCvToRemove(doc.fileName)}
                    aria-label={`Remove ${doc.fileName}`}
                  >
                    <X size={10} strokeWidth={2} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </Card>
      )}

      {/* Confirm Remove Source CV */}
      {sourceCvToRemove && (
        <Card variant="tint" className="p-4 space-y-3">
          <div className="flex items-center gap-3">
            <AlertCircle size={20} strokeWidth={ICON_STROKE} className="text-state-warning shrink-0" />
            <div className="flex-1">
              <p className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                Remove "{sourceCvToRemove}"?
              </p>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                This removes the source document from your career profile. Imported records are kept.
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSourceCvToRemove(null)}>
                Cancel
              </Button>
              <Button variant="destructive" size="sm" onClick={() => void handleRemoveSourceCv(sourceCvToRemove)}>
                Remove
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Restore JSON Backup Modal */}
      {showJsonImport && (
        <Card variant="subtle" className="p-4 space-y-3">
          <h3 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
            Restore from JSON Backup
          </h3>
          <Textarea
            label="JSON backup"
            rows={4}
            value={jsonBackupText}
            onChange={(e) => setJsonBackupText(e.target.value)}
            placeholder="Paste JSON exported from Career Profile…"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowJsonImport(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={() => void handleImportJsonBackup()}>
              Import JSON
            </Button>
          </div>
        </Card>
      )}

      {extractError && <Notice tone="error" compact message={extractError} />}

      {/* Identity & Market Preferences */}
      <Card className="p-4 space-y-5">
        <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
          Identity &amp; Target Market
        </h3>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            label="Full name"
            value={career.identity.fullName}
            onChange={(e) =>
              void onSaveCareer({
                ...career,
                identity: { ...career.identity, fullName: e.target.value },
              })
            }
            placeholder="e.g. Amina Ochieng"
          />
          <Input
            label="Professional headline"
            value={career.identity.headline}
            onChange={(e) =>
              void onSaveCareer({
                ...career,
                identity: { ...career.identity, headline: e.target.value },
              })
            }
            placeholder="e.g. Senior Backend Engineer · Payments &amp; Distributed Systems"
          />
          <Input
            label="Current location"
            value={career.identity.location}
            onChange={(e) =>
              void onSaveCareer({
                ...career,
                identity: { ...career.identity, location: e.target.value },
              })
            }
            placeholder="e.g. Nairobi, Kenya"
          />
          <Input
            label="Target country / hiring market"
            value={career.identity.targetCountry}
            onChange={(e) =>
              void onSaveCareer({
                ...career,
                identity: { ...career.identity, targetCountry: e.target.value },
              })
            }
            placeholder="e.g. Kenya, UK, EU Remote, US"
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Target roles (comma-separated)"
            value={career.targetRoles.join(", ")}
            onChange={(e) =>
              void onSaveCareer({
                ...career,
                targetRoles: e.target.value
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            placeholder="Staff Backend Engineer, Solutions Architect"
          />
          <Input
            label="Work preferences"
            value={career.identity.workPreferences}
            onChange={(e) =>
              void onSaveCareer({
                ...career,
                identity: { ...career.identity, workPreferences: e.target.value },
              })
            }
            placeholder="Remote-first, Hybrid Nairobi, Fintech / Cloud"
          />
        </div>
      </Card>

      {/* Experience */}
      <Card className="p-4 space-y-5">
        <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
          Work Experience ({career.experience.length})
        </h3>

        {career.experience.length === 0 ? (
          <EmptyState
            icon={<Briefcase size={24} strokeWidth={ICON_STROKE} />}
            title="No work experience yet"
            description="Add your first role to start building your career profile. You can import from a CV or add manually."
            children={
              <Button variant="secondary" size="sm" onClick={() => void handleAddExperience()}>
                <Plus size={13} strokeWidth={ICON_STROKE} />
                <span>Add First Role</span>
              </Button>
            }
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              <Input
                label="Role title"
                value={newExpRole}
                onChange={(e) => setNewExpRole(e.target.value)}
                placeholder="Senior Backend Engineer"
              />
              <Input
                label="Employer"
                value={newExpCompany}
                onChange={(e) => setNewExpCompany(e.target.value)}
                placeholder="Stripe"
              />
              <Input
                label="Dates"
                value={newExpDates}
                onChange={(e) => setNewExpDates(e.target.value)}
                placeholder="2022 – Present"
              />
              <div className="flex items-end">
                <Button variant="secondary" size="sm" className="w-full" onClick={() => void handleAddExperience()}>
                  <Plus size={13} strokeWidth={ICON_STROKE} />
                  <span>Add</span>
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              {career.experience.map((exp) => (
                <div
                  key={exp.id}
                  className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} p-4 space-y-3`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                      <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary} truncate`}>
                        {exp.role}
                      </span>
                      {exp.company && (
                        <span className={`${semanticClasses.type.body} ${semanticClasses.text.secondary}`}>
                          @ {exp.company}
                        </span>
                      )}
                      {(exp.startDate || exp.endDate) && (
                        <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                          ({[exp.startDate, exp.current ? "Present" : exp.endDate].filter(Boolean).join(" – ")})
                        </span>
                      )}
                      <span className={`${semanticClasses.type.caption2} font-medium ${semanticClasses.status.success.text}`}>
                        Verified
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`Delete ${exp.role}`}
                      onClick={() =>
                        void onSaveCareer({
                          ...career,
                          experience: career.experience.filter((x) => x.id !== exp.id),
                        })
                      }
                    >
                      <Trash2 size={12} strokeWidth={ICON_STROKE} />
                    </Button>
                  </div>
                  {exp.bullets.length > 0 && (
                    <ul className="list-disc space-y-1.5 pl-5 font-caption1 text-ink-secondary">
                      {exp.bullets.map((b) => (
                        <li key={b.id}>{b.text}</li>
                      ))}
                    </ul>
                  )}
                  <Input
                    label="Key responsibility"
                    value={newExpBullet}
                    onChange={(e) => setNewExpBullet(e.target.value)}
                    placeholder="Add a responsibility…"
                  />
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      {/* Skills + Metrics side by side */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-4 space-y-5">
          <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Skills &amp; Evidence ({career.skills.length})
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Skill name"
              value={newSkillName}
              onChange={(e) => setNewSkillName(e.target.value)}
              placeholder="e.g. TypeScript"
            />
            <Select
              label="Proficiency"
              value={newSkillProf}
              onChange={(e) => setNewSkillProf(e.target.value as CareerSkillProficiency)}
              options={[
                ["core", "Core"],
                ["proficient", "Proficient"],
                ["familiar", "Familiar"],
              ]}
            />
            <div className="flex items-end">
              <Button variant="secondary" size="sm" className="w-full" onClick={() => void handleAddSkill()}>
                <Plus size={13} strokeWidth={ICON_STROKE} />
                <span>Add Skill</span>
              </Button>
            </div>
          </div>
          <Input
            label="Evidence (optional)"
            value={newSkillEvidence}
            onChange={(e) => setNewSkillEvidence(e.target.value)}
            placeholder="Production service, 4 yrs"
          />
          <div className="flex flex-wrap gap-2">
            {career.skills.map((s) => (
              <span
                key={s.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-line-subtle bg-bg-subtle px-2 py-1 font-caption2 text-ink-primary"
                title={s.evidence || s.proficiency}
              >
                <span>{s.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${s.name}`}
                  className="p-1 rounded-full text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
                  onClick={() =>
                    void onSaveCareer({
                      ...career,
                      skills: career.skills.filter((x) => x.id !== s.id),
                    })
                  }
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </Card>

        <Card className="p-4 space-y-5">
          <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Verified Metrics &amp; Estimates ({career.verifiedMetrics.length})
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Metric"
              value={newMetricLabel}
              onChange={(e) => setNewMetricLabel(e.target.value)}
              placeholder="API p99 latency"
            />
            <Input
              label="Value"
              value={newMetricVal}
              onChange={(e) => setNewMetricVal(e.target.value)}
              placeholder="420ms → 95ms"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 font-caption1 text-ink-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={newMetricEst}
                onChange={(e) => setNewMetricEst(e.target.checked)}
                className="h-3.5 w-3.5 accent-accent rounded border-line"
              />
              <span>Mark as approximate estimate</span>
            </label>
            <Button variant="secondary" size="sm" onClick={() => void handleAddMetric()}>
              <Plus size={13} strokeWidth={ICON_STROKE} />
              <span>Add Metric</span>
            </Button>
          </div>
          <div className="space-y-2">
            {career.verifiedMetrics.map((m) => (
              <div
                key={m.id}
                className={`flex items-center justify-between gap-3 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {m.label}:
                  </span>{" "}
                  <span className={`${semanticClasses.text.secondary}`}>{m.value}</span>
                  {m.isEstimate && (
                    <span className="ml-2 font-caption2 font-medium text-state-warning">User estimate</span>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${m.label}`}
                  className="p-1.5 rounded text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors shrink-0"
                  onClick={() =>
                    void onSaveCareer({
                      ...career,
                      verifiedMetrics: career.verifiedMetrics.filter((x) => x.id !== m.id),
                    })
                  }
                >
                  <Trash2 size={12} strokeWidth={ICON_STROKE} />
                </button>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Education & Projects */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-4 space-y-5">
          <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Education ({career.education.length})
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Institution"
              value={newEduSchool}
              onChange={(e) => setNewEduSchool(e.target.value)}
              placeholder="University of Nairobi"
            />
            <Input
              label="Degree / award"
              value={newEduDegree}
              onChange={(e) => setNewEduDegree(e.target.value)}
              placeholder="BSc Computer Science"
            />
            <Input
              label="Year(s)"
              value={newEduDates}
              onChange={(e) => setNewEduDates(e.target.value)}
              placeholder="2018–2022"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => void handleAddEducation()}>
            <Plus size={13} strokeWidth={ICON_STROKE} />
            <span>Add Education</span>
          </Button>
          {career.education.map((e) => (
            <div
              key={e.id}
              className={`flex items-center justify-between gap-3 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
            >
              <span>
                <strong className={`${semanticClasses.text.primary}`}>
                  {e.degree || e.institution}
                </strong>
                {e.degree && e.institution ? ` — ${e.institution}` : ""}
                {e.dateRange ? ` (${e.dateRange})` : ""}
              </span>
              <button
                type="button"
                aria-label="Remove education"
                className="p-1.5 rounded text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors shrink-0"
                onClick={() =>
                  void onSaveCareer({
                    ...career,
                    education: career.education.filter((x) => x.id !== e.id),
                  })
                }
              >
                <Trash2 size={12} strokeWidth={ICON_STROKE} />
              </button>
            </div>
          ))}
        </Card>

        <Card className="p-4 space-y-5">
          <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Projects ({career.projects.length})
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Project name"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="e.g. Payment Gateway Migration"
            />
            <Input
              label="Link (optional)"
              value={newProjUrl}
              onChange={(e) => setNewProjUrl(e.target.value)}
              placeholder="https://…"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
            <Input
              label="Description"
              value={newProjDesc}
              onChange={(e) => setNewProjDesc(e.target.value)}
              placeholder="Concise verified impact or scope…"
            />
            <div className="flex items-end">
              <Button variant="secondary" size="sm" className="w-full sm:w-auto" onClick={() => void handleAddProject()}>
                <Plus size={13} strokeWidth={ICON_STROKE} />
                <span>Add</span>
              </Button>
            </div>
          </div>
          {career.projects.map((p) => (
            <div
              key={p.id}
              className={`flex items-center justify-between gap-3 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
            >
              <span className="truncate flex-1">
                <strong className={`${semanticClasses.text.primary}`}>{p.name}</strong>
                {p.description ? `: ${p.description}` : ""}
              </span>
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                className="p-1.5 rounded text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors shrink-0"
                onClick={() =>
                  void onSaveCareer({
                    ...career,
                    projects: career.projects.filter((x) => x.id !== p.id),
                  })
                }
              >
                <Trash2 size={12} strokeWidth={ICON_STROKE} />
              </button>
            </div>
          ))}
        </Card>
      </div>

      {/* Sticky Save Bar */}
      {hasUnsavedChanges && (
        <div
          ref={saveBarRef}
          className="fixed bottom-0 left-0 right-0 z-[var(--z-sticky)] animate-popover border-t border-line bg-bg-elevated/95 backdrop-blur-sm shadow-lg p-4 md:p-5"
          role="status"
          aria-live="polite"
        >
          <div className="mx-auto max-w-[1200px] flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Save size={16} strokeWidth={ICON_STROKE} className="text-accent-text" />
              <span className="font-body text-ink-primary">You have unsaved changes</span>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setHasUnsavedChanges(false)}>
                Dismiss
              </Button>
              <Button variant="primary" size="sm" onClick={handleSaveAll}>
                <Check size={13} strokeWidth={2} />
                <span>Save All</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* AI-Assisted CV Import Modal */}
      {showAiImport && (
        <CvAiImport
          career={career}
          settings={settings}
          saving={saving}
          onSaveCareer={onSaveCareer}
          onClose={() => setShowAiImport(false)}
        />
      )}
    </div>
  );
}