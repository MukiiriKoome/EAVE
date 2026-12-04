import { useState } from "react";
import {
  composeMasterResumeMarkdown,
  createCareerId,
  createResumeVersion,
  type CareerProfile,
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
import { Check, ICON_STROKE, Sparkles, Target, Upload } from "../components/icons";
import { Button, Card, Input, Notice, StatusPill, Textarea } from "../components/ui";
import { CareerDiffViewer, WorkflowOutputCard } from "./careerUiHelpers";

interface Props {
  career: CareerProfile;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfile, toastMsg?: string) => Promise<void>;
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
  const [jobTitle, setJobTitle] = useState("");
  const [company, setCompany] = useState("");
  const [countryOrRegion, setCountryOrRegion] = useState(career.identity.targetCountry || "");
  const [jdText, setJdText] = useState("");
  const [localResult, setLocalResult] = useState<LocalJobAnalysisResult | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  const baseResumeMarkdown =
    career.resumeVersions.find((v) => v.kind === "master" && v.status !== "archived")
      ?.contentMarkdown || composeMasterResumeMarkdown(career);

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
      const local = analyzeJobDescriptionLocal(picked.result.text, career);
      setLocalResult(local);
      if (!jobTitle.trim() && local.titleGuess) setJobTitle(local.titleGuess);
    } catch {
      setExtractError("Could not read the selected job posting file.");
    }
  };

  const handleRunLocalAnalysis = async (): Promise<void> => {
    if (!jdText.trim()) return;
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
  };

  const handleSaveTailoredVersion = async (tailoredMarkdown: string): Promise<void> => {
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
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-primary">
              <Target size={15} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
              <span>Target Job Description</span>
            </h3>
            <p className="text-[12px] text-ink-secondary">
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
            value={jobTitle}
            onChange={(e) => setJobTitle(e.target.value)}
            placeholder="Role title (e.g. Senior Backend Engineer)"
          />
          <Input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Company / Organization"
          />
          <Input
            value={countryOrRegion}
            onChange={(e) => setCountryOrRegion(e.target.value)}
            placeholder="Country / Market (e.g. Kenya, Remote)"
          />
        </div>

        <Textarea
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
            Use in Live Interview Session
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
              <Sparkles size={13} strokeWidth={ICON_STROKE} />
              <span>AI Deep Analysis</span>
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
              <Sparkles size={13} strokeWidth={ICON_STROKE} />
              <span>Generate Tailored Resume</span>
            </Button>
          </div>
        </div>
      </Card>

      {/* Local Requirement & Evidence Breakdown */}
      {localResult && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13.5px] font-semibold text-ink-primary">
              Evidence Breakdown vs. Verified Records
            </h4>
            <StatusPill tone="accent" dot={false}>
              Heuristic keyword match: {localResult.heuristicCoveragePercent}%
            </StatusPill>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-state-success-border bg-state-success-soft p-3 text-[12px]">
              <div className="font-semibold text-state-success">
                Supported by records ({localResult.supportedByRecords.length})
              </div>
              <p className="mt-1.5 leading-relaxed text-ink-primary">
                {localResult.supportedByRecords.join(", ") || "None detected yet — import or add skills."}
              </p>
            </div>
            <div className="rounded-lg border border-state-warning-border bg-state-warning-soft p-3 text-[12px]">
              <div className="font-semibold text-state-warning">
                Needs confirmation ({localResult.needsConfirmation.length})
              </div>
              <p className="mt-1.5 leading-relaxed text-ink-primary">
                {localResult.needsConfirmation.join(", ") || "No pending suggestions match."}
              </p>
            </div>
            <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 text-[12px]">
              <div className="font-semibold text-ink-primary">
                Missing from records ({localResult.missingFromRecords.length})
              </div>
              <p className="mt-1.5 leading-relaxed text-ink-secondary">
                {localResult.missingFromRecords.join(", ") || "All top keywords covered."}
              </p>
            </div>
          </div>
          {localResult.transferableAngles.length > 0 && (
            <p className="text-[12px] text-ink-secondary">
              <strong className="text-ink-primary">Transferable angle:</strong>{" "}
              {localResult.transferableAngles.join(" ")}
            </p>
          )}
        </Card>
      )}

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
