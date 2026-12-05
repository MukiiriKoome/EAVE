import { useState } from "react";
import {
  composeMasterResumeMarkdown,
  createCareerId,
  createResumeVersion,
  isCareerProfile,
  type CareerProfileUnion,
  type JobAnalysisRecord,
} from "@shared/career";
import {
  analyzeJobDescriptionLocal,
  type LocalJobAnalysisResult,
} from "@shared/careerLocalAnalysis";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { Check, ICON_STROKE, Target, Upload, Zap, Sparkles, Wand, Wand2 } from "../components/icons";
import { Button, Card, Input, Notice, Textarea } from "../components/ui";
import { CareerDiffViewer, WorkflowOutputCard } from "./careerUiHelpers";

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
  onLoadIntoSessionContext: (focus: string, instructions: string) => void;
  onOpenAiSettings: () => void;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (workflowId: CareerWorkflowId, opts: {
      activeResumeMarkdown?: string;
      jobDescriptionText?: string;
      targetRole?: string;
      targetCompany?: string;
      targetCountryOrMarket?: string;
    }) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
}

export function JobMatchWorkspace({
  career,
  settings,
  saving,
  onSaveCareer,
  onLoadIntoSessionContext,
  onOpenAiSettings,
  workflowState,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);

  const [jobTitle, setJobTitle] = useState("");
  const [company, setCompany] = useState("");
  const [countryOrRegion, setCountryOrRegion] = useState(career.identity.targetCountry || "");
  const [jdText, setJdText] = useState("");
  const [localResult, setLocalResult] = useState<LocalJobAnalysisResult | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  // For v2, use cvDrafts instead of resumeVersions
  const masterVersions = isV1
    ? career.resumeVersions.filter((v) => v.kind === "master" && v.status !== "archived")
    : career.cvDrafts.filter((v) => v.kind === "master" && v.status !== "archived");

  const baseResumeMarkdown =
    masterVersions[0]?.contentMarkdown || (isV1 ? composeMasterResumeMarkdown(career) : "");

  const handleImportJdFile = async (): Promise<void> => {
    setExtractError(null);
    try {
      const picked = await window.keet.documents.pickAndExtract();
      if (picked.cancelled || !picked.result) return;
      if (!picked.result.ok) {
        setExtractError(picked.result.message);
        return;
      }
      setJdText(picked.result.text);
      if (isCareerProfile(career)) {
        const local = analyzeJobDescriptionLocal(picked.result.text, career);
        setLocalResult(local);
        if (!jobTitle.trim() && local.titleGuess) setJobTitle(local.titleGuess);
      } else {
        setLocalResult(null);
        feedback.toast("Local job analysis is only available for legacy Career Profile (v1).", { tone: "warning" });
      }
    } catch {
      setExtractError("Could not read the selected job posting file.");
    }
  };

  const handleRunLocalAnalysis = async (): Promise<void> => {
    if (!jdText.trim()) return;
    if (isCareerProfile(career)) {
      const local = analyzeJobDescriptionLocal(jdText, career);
      setLocalResult(local);

      const resolvedTitle = jobTitle.trim() || local.titleGuess || "Target Role";
      if (!jobTitle.trim()) setJobTitle(resolvedTitle);

      const record: JobAnalysisRecord = {
        id: createCareerId("job"),
        title: resolvedTitle,
        company: company.trim(),
        countryOrRegion: countryOrRegion.trim(),
        rawText: jdText.slice(0, 30_000),
        requiredSkills: local.requiredSkills,
        preferredSkills: local.preferredSkills,
        responsibilities: local.responsibilities,
        qualifications: local.qualifications,
        keywords: local.keywords,
        supportedByRecords: local.supportedByRecords,
        needsConfirmation: local.needsConfirmation,
        missingFromRecords: local.missingFromRecords,
        transferableAngles: local.transferableAngles,
        heuristicCoveragePercent: local.heuristicCoveragePercent,
        strategyNotes: "",
        createdAt: Date.now(),
      };

      await onSaveCareer(
        { ...career, jobAnalyses: [record, ...career.jobAnalyses].slice(0, 30) },
        "Job description analyzed & saved",
      );
    } else {
      setLocalResult(null);
      feedback.toast("Local job analysis is only available for legacy Career Profile (v1).", { tone: "warning" });
    }
  };

  const handleSaveTailoredVersion = async (tailoredMarkdown: string): Promise<void> => {
    if (!isV1) {
      feedback.toast("Saving tailored versions is only available for legacy Career Profile (v1).", { tone: "warning" });
      return;
    }
    const labelRole = jobTitle.trim() || "Target Role";
    const versionName = company.trim()
      ? `${labelRole} — ${company.trim()}`
      : `Tailored: ${labelRole}`;
    const nextVersion = createResumeVersion({
      name: versionName,
      kind: "tailored",
      targetRole: labelRole,
      company: company.trim(),
      jobAnalysisId: career.jobAnalyses[0]?.id,
      status: "draft",
      contentMarkdown: tailoredMarkdown,
      note: `Tailored from verified Career records for ${labelRole}`,
    });
    await onSaveCareer(
      { ...career, resumeVersions: [nextVersion, ...career.resumeVersions] },
      `Saved tailored version "${nextVersion.name}"`,
    );
  };

  return (
    <div className="space-y-4">
      <Card variant="borderless" className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 font-body-strong font-semibold text-ink-primary">
              <Target size={15} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
              <span>Target Job Description</span>
            </h3>
            <p className="font-caption1 text-ink-secondary">
              Analyze requirements against your verified Career Profile before tailoring.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void handleImportJdFile()}>
            <Upload size={13} strokeWidth={ICON_STROKE} />
            <span>Import JD file (.pdf/.docx/.txt)</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input
            label="Role title"
            value={jobTitle}
            onChange={(e) => setJobTitle(e.target.value)}
            placeholder="Senior Backend Engineer"
          />
          <Input
            label="Company / organization"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Stripe"
          />
          <Input
            label="Country / market"
            value={countryOrRegion}
            onChange={(e) => setCountryOrRegion(e.target.value)}
            placeholder="Kenya, Remote"
          />
        </div>

        <Textarea
          label="Job description"
          rows={7}
          value={jdText}
          onChange={(e) => setJdText(e.target.value)}
          placeholder="Paste the full job description or requirements here…"
        />

        {extractError && <Notice tone="error" compact message={extractError} />}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={!jdText.trim()}
            onClick={() => {
              onLoadIntoSessionContext(
                `Role: ${jobTitle.trim() || "Target Role"}${company.trim() ? ` at ${company.trim()}` : ""}${countryOrRegion.trim() ? ` (${countryOrRegion.trim()})` : ""}`,
                `Target job requirements summary:\n${jdText.trim().slice(0, 1_500)}`,
              );
              feedback.toast("Loaded job context into temporary Live Session Context", {
                tone: "success",
              });
            }}
          >
            Use in live interview session
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={saving}
              disabled={!jdText.trim()}
              onClick={() => void handleRunLocalAnalysis()}
            >
              Analyze Locally
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={workflowState.running}
              disabled={!jdText.trim()}
              onClick={() =>
                void workflowState.run("job-description-analyzer", {
                  activeResumeMarkdown: baseResumeMarkdown,
                  jobDescriptionText: jdText,
                  targetRole: jobTitle,
                  targetCompany: company,
                  targetCountryOrMarket: countryOrRegion,
                })
              }
            >
              <Zap size={13} strokeWidth={ICON_STROKE} />
              <span>AI deep analysis</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={workflowState.running}
              disabled={!jdText.trim()}
              onClick={() =>
                void workflowState.run("resume-tailor", {
                  activeResumeMarkdown: baseResumeMarkdown,
                  jobDescriptionText: jdText,
                  targetRole: jobTitle,
                  targetCompany: company,
                  targetCountryOrMarket: countryOrRegion,
                })
              }
            >
              <Zap size={13} strokeWidth={ICON_STROKE} />
              <span>Generate tailored resume</span>
            </Button>
          </div>
        </div>
      </Card>

      {/* Local Requirement & Evidence Breakdown */}
      {localResult && (
        <Card variant="borderless" className="p-4 space-y-3">
          <h4 className="font-body-strong font-semibold text-ink-primary">
            Evidence Breakdown vs. Verified Records · Heuristic keyword match: {localResult.heuristicCoveragePercent}%
          </h4>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-state-success-border bg-state-success-soft p-3 font-caption1">
              <div className="font-semibold text-state-success">
                Supported by records ({localResult.supportedByRecords.length})
              </div>
              <p className="mt-1.5 leading-relaxed text-ink-primary">
                {localResult.supportedByRecords.join(", ") || "None detected yet — import or add skills."}
              </p>
            </div>
            <div className="rounded-lg border border-state-warning-border bg-state-warning-soft p-3 font-caption1">
              <div className="font-semibold text-state-warning">
                Needs confirmation ({localResult.needsConfirmation.length})
              </div>
              <p className="mt-1.5 leading-relaxed text-ink-primary">
                {localResult.needsConfirmation.join(", ") || "No pending suggestions match."}
              </p>
            </div>
            <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 font-caption1">
              <div className="font-semibold text-ink-primary">
                Missing from records ({localResult.missingFromRecords.length})
              </div>
              <p className="mt-1.5 leading-relaxed text-ink-secondary">
                {localResult.missingFromRecords.join(", ") || "All top keywords covered."}
              </p>
            </div>
          </div>
          {localResult.transferableAngles.length > 0 && (
            <p className="font-caption1 text-ink-secondary">
              <strong className="text-ink-primary">Transferable angle:</strong>{" "}
              {localResult.transferableAngles.join(" ")}
            </p>
          )}
        </Card>
      )}

      {/* CV Improvement Workflows (ResumeSkills) */}
      <Card variant="borderless" className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-2 font-body-strong font-semibold text-ink-primary">
              <Wand size={15} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
              <span>CV Improvement (ResumeSkills)</span>
            </h4>
            <p className="font-caption1 text-ink-secondary">
              Enhance your Master CV with AI-powered analysis and rewriting. All suggestions preserve verified facts only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void workflowState.run("resume-ats-optimizer", {
                  activeResumeMarkdown: baseResumeMarkdown,
                })
              }
              disabled={workflowState.running || !baseResumeMarkdown.trim()}
            >
              <Zap size={13} strokeWidth={ICON_STROKE} />
              <span>ATS Optimizer</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void workflowState.run("resume-bullet-writer", {
                  activeResumeMarkdown: baseResumeMarkdown,
                })
              }
              disabled={workflowState.running || !baseResumeMarkdown.trim()}
            >
              <Sparkles size={13} strokeWidth={ICON_STROKE} />
              <span>Bullet Writer</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void workflowState.run("resume-quantifier", {
                  activeResumeMarkdown: baseResumeMarkdown,
                })
              }
              disabled={workflowState.running || !baseResumeMarkdown.trim()}
            >
              <Wand2 size={13} strokeWidth={ICON_STROKE} />
              <span>Quantifier</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void workflowState.run("resume-formatter", {
                  activeResumeMarkdown: baseResumeMarkdown,
                })
              }
              disabled={workflowState.running || !baseResumeMarkdown.trim()}
            >
              <Wand2 size={13} strokeWidth={ICON_STROKE} />
              <span>Formatter</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void workflowState.run("resume-section-builder", {
                  activeResumeMarkdown: baseResumeMarkdown,
                })
              }
              disabled={workflowState.running || !baseResumeMarkdown.trim()}
            >
              <Target size={13} strokeWidth={ICON_STROKE} />
              <span>Section Builder</span>
            </Button>
          </div>
        </div>
        <Notice tone="info" compact message="These workflows run against your Master CV. Review output before saving — verified facts are never overwritten without explicit approval." />
      </Card>

      {/* AI Output + Before/After Diff for Tailoring */}
      <WorkflowOutputCard
        result={workflowState.result}
        running={workflowState.running}
        pendingConsent={workflowState.pendingConsent}
        settings={settings}
        onCancel={workflowState.cancel}
        onOpenAiSettings={onOpenAiSettings}
        onApproveOnce={workflowState.approveOnce}
        onAlwaysAllow={workflowState.alwaysAllow}
        onDismissConsent={workflowState.dismissConsent}
        extraActions={(markdown) =>
          workflowState.result?.ok && workflowState.result.workflowId === "resume-tailor" ? (
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              onClick={() => void handleSaveTailoredVersion(markdown)}
            >
              <Check size={13} strokeWidth={2} />
              <span>Save as New Tailored Version</span>
            </Button>
          ) : (
            <></>
          )
        }
      />

      {workflowState.result?.ok &&
        workflowState.result.workflowId === "resume-tailor" &&
        baseResumeMarkdown && (
          <CareerDiffViewer
            before={baseResumeMarkdown}
            after={workflowState.result.output.markdown}
            beforeLabel="Master CV"
            afterLabel="Tailored Draft"
          />
        )}
    </div>
  );
}
