import { useState } from "react";
import {
  applyCareerImportPreview,
  buildCareerImportPreview,
  careerProfileToUserProfileDraft,
  composeMasterResumeMarkdown,
  createCareerId,
  createProvenance,
  createResumeVersion,
  exportCareerProfileJson,
  parseCareerProfileJson,
  isCareerProfile,
  type CareerImportPreview,
  type CareerImportResolution,
  type CareerProfile,
  type CareerProfileUnion,
  type CareerSkillProficiency,
} from "@shared/career";
import { parseResumeText, type DocumentExtractionResult } from "@shared/cvImport";
import type { RendererSettings, UserProfile } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { semanticClasses } from "../lib/tokens";
import { Check, Download, FileText, ICON_STROKE, Plus, Trash2, Upload, Sparkles } from "../components/icons";
import { Button, Card, Input, Notice, Select, Textarea } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";
import { CvAiImport } from "./CvAiImport";

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  persistentProfile: UserProfile;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
  onSyncToPersistentProfile: (nextProfile: UserProfile) => Promise<void>;
}

export function CareerProfileEditor({
  career,
  settings,
  persistentProfile,
  saving,
  onSaveCareer,
  onSyncToPersistentProfile,
}: Props): JSX.Element {
  const [importPreview, setImportPreview] = useState<CareerImportPreview | null>(null);
  const [summaryRes, setSummaryRes] = useState<CareerImportResolution>("add");
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [showAiImport, setShowAiImport] = useState(false);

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

  const handleExtractResult = (res: DocumentExtractionResult): void => {
    if (!res.ok) {
      setExtractError(res.message);
      setImportPreview(null);
      return;
    }
    if (!isCareerProfile(career)) {
      setExtractError("CV import is only available for legacy Career Profile (v1). Please use JSON backup/restore for v2 profiles.");
      setImportPreview(null);
      return;
    }
    const parsed = parseResumeText(res.text);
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
    if (!isCareerProfile(career)) {
      setExtractError("CV import is only available for legacy Career Profile (v1).");
      return;
    }
    try {
      const updated = applyCareerImportPreview(career, importPreview, {
        summaryResolution: summaryRes,
      });
      await onSaveCareer(updated, `Imported career records from ${importPreview.sourceDocument.fileName}`);
      setImportPreview(null);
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
  };

  const handleGenerateMaster = async (): Promise<void> => {
    // Generate markdown from verified records (works with both v1 and v2 at runtime)
    const md = isCareerProfile(career)
      ? composeMasterResumeMarkdown(career)
      : composeMasterResumeMarkdown(career as unknown as CareerProfile);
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
  };

  const handleImportJsonBackup = async (): Promise<void> => {
    try {
      const parsed = parseCareerProfileJson(jsonBackupText);
      await onSaveCareer(parsed, "Career profile restored from JSON backup");
      setShowJsonImport(false);
      setJsonBackupText("");
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Invalid JSON backup.");
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Import & Sync Actions */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
              Career Source of Truth
            </h3>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Import CVs without overwriting verified records, maintain structured history, and optionally sync a concise summary into Persistent Profile.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              loading={extracting}
              disabled={!isCareerProfile(career)}
              onClick={() => isCareerProfile(career) ? void handlePickCv() : undefined}
            >
              <Upload size={13} strokeWidth={ICON_STROKE} />
              <span>Import CV (.pdf/.docx/.txt)</span>
              {!isCareerProfile(career) && <span className="ml-1 font-caption2">(v1 only)</span>}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setShowAiImport(true)}
              className="bg-accent-text/10 hover:bg-accent-text/20 text-accent-text border-accent-text/30"
            >
              <Sparkles size={13} strokeWidth={ICON_STROKE} />
              <span>AI-Assisted Import</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleGenerateMaster()}>
              <FileText size={13} strokeWidth={ICON_STROKE} />
              <span>Build Master CV</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isCareerProfile(career)}
              onClick={() =>
                isCareerProfile(career)
                  ? void onSyncToPersistentProfile(
                      careerProfileToUserProfileDraft(career, persistentProfile),
                    )
                  : undefined
              }
            >
              Sync to persistent profile
              {!isCareerProfile(career) && <span className="ml-1 font-caption2">(v1 only)</span>}
            </Button>
          </div>
        </div>

        <div className={`flex flex-wrap items-center gap-2 border-t ${semanticClasses.border.subtle} pt-2.5 ${semanticClasses.type.caption2}`}>
          <Button variant="ghost" size="sm" onClick={() => void handleExportBackup()}>
            <Download size={12} strokeWidth={ICON_STROKE} />
            <span>Export JSON backup</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setShowJsonImport((v) => !v)}>
            Restore JSON backup
          </Button>
          {career.sourceDocuments.length > 0 && (
            <span className={`ml-auto ${semanticClasses.text.muted}`}>
              Stored source CVs: {career.sourceDocuments.map((d) => d.fileName).join(", ")}
            </span>
          )}
        </div>

        {showJsonImport && (
          <div className={`mt-3 space-y-2 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} p-3`}>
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
          </div>
        )}

        {extractError && <Notice tone="error" compact message={extractError} />}
      </Card>

      {/* Non-destructive CV Import Conflict Review */}
      {importPreview && (
        <Card variant="tint" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-body-strong font-semibold text-ink-primary">
                Review CV Import: {importPreview.sourceDocument.fileName}
              </h4>
              <p className="font-caption1 text-ink-secondary">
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

          {importPreview.summaryCandidate && (
            <div className="rounded-lg border border-line-subtle bg-bg-surface p-3 space-y-2">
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
              <p className="font-caption1 text-ink-secondary">{importPreview.summaryCandidate}</p>
            </div>
          )}

          {importPreview.conflictingExperience.map((c, idx) => (
            <div
              key={c.existingId}
              className="rounded-lg border border-line-subtle bg-bg-surface p-3 space-y-2"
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

      {/* Identity & Market Preferences */}
      <Card className="p-4 space-y-3">
        <h3 className="font-body-strong font-semibold text-ink-primary">Identity &amp; Target Market</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
            placeholder="e.g. Senior Backend Engineer · Payments & Distributed Systems"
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
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
      <Card className="p-4 space-y-3">
        <h3 className="font-body-strong font-semibold text-ink-primary">
          Work Experience ({career.experience.length})
        </h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
        </div>
        <div className="flex gap-2">
          <Input
            label="Key responsibility"
            value={newExpBullet}
            onChange={(e) => setNewExpBullet(e.target.value)}
            placeholder="Key responsibility"
          />
          <Button variant="secondary" size="sm" onClick={() => void handleAddExperience()}>
            <Plus size={13} strokeWidth={ICON_STROKE} />
            <span>Add</span>
          </Button>
        </div>

        <div className="space-y-2.5">
          {career.experience.map((exp) => (
            <div key={exp.id} className="rounded-lg border border-line-subtle bg-bg-subtle p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-body-strong font-semibold text-ink-primary">{exp.role}</span>
                  {exp.company && <span className="font-body text-ink-secondary">@ {exp.company}</span>}
                  {(exp.startDate || exp.endDate) && (
                    <span className="font-caption2 text-ink-muted">
                      ({[exp.startDate, exp.current ? "Present" : exp.endDate].filter(Boolean).join(" – ")})
                    </span>
                  )}
                  <span className="font-caption2 font-medium text-state-success">Verified</span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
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
                <ul className="mt-1.5 list-disc space-y-1 pl-4 font-caption1 text-ink-secondary">
                  {exp.bullets.map((b) => (
                    <li key={b.id}>{b.text}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </Card>

      {/* Skills + Metrics side by side */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4 space-y-3">
          <h3 className="font-body-strong font-semibold text-ink-primary">
            Skills &amp; Evidence ({career.skills.length})
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
            <Button variant="secondary" size="sm" onClick={() => void handleAddSkill()}>
              <Plus size={13} strokeWidth={ICON_STROKE} />
              <span>Add Skill</span>
            </Button>
          </div>
          <Input
            label="Evidence (optional)"
            value={newSkillEvidence}
            onChange={(e) => setNewSkillEvidence(e.target.value)}
            placeholder="Production service, 4 yrs"
          />
          <div className="flex flex-wrap gap-1.5">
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

        <Card className="p-4 space-y-3">
          <h3 className="font-body-strong font-semibold text-ink-primary">
            Verified Metrics &amp; Estimates ({career.verifiedMetrics.length})
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 font-caption1 text-ink-secondary">
              <input
                type="checkbox"
                checked={newMetricEst}
                onChange={(e) => setNewMetricEst(e.target.checked)}
                className="h-3.5 w-3.5 accent-accent"
              />
              <span>Mark as approximate estimate</span>
            </label>
            <Button variant="secondary" size="sm" onClick={() => void handleAddMetric()}>
              <Plus size={13} strokeWidth={ICON_STROKE} />
              <span>Add Metric</span>
            </Button>
          </div>
          <div className="space-y-1.5">
            {career.verifiedMetrics.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-1.5 font-caption1"
              >
                <div className="min-w-0">
                  <span className="font-medium text-ink-primary">{m.label}:</span>{" "}
                  <span className="text-ink-secondary">{m.value}</span>
                  {m.isEstimate && (
                    <span className="ml-2 font-caption2 font-medium text-state-warning">User estimate</span>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${m.label}`}
                  className="p-1.5 rounded text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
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
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4 space-y-3">
          <h3 className="font-body-strong font-semibold text-ink-primary">
            Education ({career.education.length})
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
              className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-1.5 font-caption1"
            >
              <span>
                <strong className="text-ink-primary">{e.degree || e.institution}</strong>
                {e.degree && e.institution ? ` — ${e.institution}` : ""}
                {e.dateRange ? ` (${e.dateRange})` : ""}
              </span>
              <button
                type="button"
                aria-label="Remove education"
                className="p-1.5 rounded text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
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

        <Card className="p-4 space-y-3">
          <h3 className="font-body-strong font-semibold text-ink-primary">
            Projects ({career.projects.length})
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
          <div className="flex gap-2">
            <Input
              label="Description"
              value={newProjDesc}
              onChange={(e) => setNewProjDesc(e.target.value)}
              placeholder="Concise verified impact or scope…"
            />
            <Button variant="secondary" size="sm" onClick={() => void handleAddProject()}>
              <Plus size={13} strokeWidth={ICON_STROKE} />
              <span>Add</span>
            </Button>
          </div>
          {career.projects.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-1.5 font-caption1"
            >
              <span className="truncate">
                <strong className="text-ink-primary">{p.name}</strong>
                {p.description ? `: ${p.description}` : ""}
              </span>
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                className="p-1.5 rounded text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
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
