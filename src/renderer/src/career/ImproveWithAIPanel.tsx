import { useEffect, useRef, useState } from "react";
import {
  Brain,
  Check,
  ICON_STROKE,
  Loader2,
  Plus,
  Sparkles,
  Target,
  TrendingUp,
  X,
  Zap,
} from "../components/icons";
import { Button, Card, Input, Notice, SegmentedControl, Textarea, Tooltip } from "../components/ui";
import type { MasterCVDraft, CareerProfileUnion } from "@shared/career";
import { createCareerId, createResumeVersion, isMasterProfile, updateResumeVersionWithHistory } from "@shared/career";
import {
  isCvRewriteWorkflow,
  type CareerWorkflowId,
  type RefinementScope,
  type RefinementValidationAudit,
} from "@shared/careerWorkflows";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { semanticClasses, cvPaperTokens } from "../lib/tokens";
import { CvDocumentBody } from "./CVRenderer";

export interface CvRefinementProposal {
  targetVersionId: string;
  targetVersionName: string;
  isMasterTarget: boolean;
  workflowId: CareerWorkflowId;
  workflowLabel: string;
  skillUsed?: {
    skillId: string;
    source: "local-skill-file" | "bundled-skill-spec";
    resolvedFrom: string;
  };
  baseMarkdown: string;
  proposedMarkdown: string;
  caveats: string[];
  questions: string[];
  validationAudit?: RefinementValidationAudit;
  jobDescriptionText?: string;
  targetRole?: string;
  targetCompany?: string;
}

interface ImproveWithAIPanelProps {
  career: CareerProfileUnion;
  cvDraft: MasterCVDraft | null; // null = improving Master CV
  sourceMarkdown: string;
  sourceVersionId: string;
  sourceVersionName: string;
  isOpen: boolean;
  saving?: boolean;
  onClose: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
  onStageProposalInPreview?: (proposal: CvRefinementProposal) => void;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (workflowId: CareerWorkflowId, opts: Omit<CareerWorkflowApiRequest, "requestId" | "workflowId">) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
  aiReady: boolean;
}

const IMPROVEMENT_WORKFLOWS: Array<{
  id: string;
  label: string;
  description: string;
  workflowId: CareerWorkflowId;
  group: "cv" | "kit";
  materialKind?: "cover-letter" | "linkedin" | "case-study" | "reference-list" | "salary-negotiation" | "offer-comparison";
  icon: typeof Brain;
  requiresJD: boolean;
}> = [
  {
    id: "ats-optimize",
    label: "ATS Optimization",
    description: "Improve keyword matching, section structure, and formatting for applicant tracking systems",
    workflowId: "resume-ats-optimizer",
    group: "cv",
    icon: Target,
    requiresJD: false,
  },
  {
    id: "quantify",
    label: "Add Quantification",
    description: "Identify bullets lacking metrics and suggest specific numbers, percentages, or scale",
    workflowId: "resume-quantifier",
    group: "cv",
    icon: TrendingUp,
    requiresJD: false,
  },
  {
    id: "strengthen-bullets",
    label: "Strengthen Bullets",
    description: "Rewrite achievement bullets with stronger action verbs and measurable outcomes",
    workflowId: "resume-bullet-writer",
    group: "cv",
    icon: Sparkles,
    requiresJD: false,
  },
  {
    id: "clean-format",
    label: "Clean ATS Formatting",
    description: "Standardize headings, hierarchy, and scannable layout without losing facts",
    workflowId: "resume-formatter",
    group: "cv",
    icon: Check,
    requiresJD: false,
  },
  {
    id: "section-builder",
    label: "Rebuild CV Sections",
    description: "Restructure summary, core skills, and experience sections for readability",
    workflowId: "resume-section-builder",
    group: "cv",
    icon: Brain,
    requiresJD: false,
  },
  {
    id: "tailor-jd",
    label: "Tailor to Job Description",
    description: "Rewrite CV sections to match a specific job posting's requirements and keywords",
    workflowId: "resume-tailor",
    group: "cv",
    icon: Target,
    requiresJD: true,
  },
  {
    id: "executive-polish",
    label: "Executive Polish",
    description: "Elevate language for senior leadership roles — strategic impact, P&L, organizational scope",
    workflowId: "executive-resume-writer",
    group: "cv",
    icon: Brain,
    requiresJD: false,
  },
  {
    id: "jd-analyze",
    label: "Analyze Job Posting",
    description: "Audit required vs verified skills and surface gaps before tailoring",
    workflowId: "job-description-analyzer",
    group: "kit",
    icon: Target,
    requiresJD: true,
  },
  {
    id: "version-strategy",
    label: "Version Strategy Guide",
    description: "Organize role-specific versions and changelog recommendations",
    workflowId: "resume-version-manager",
    group: "kit",
    icon: Brain,
    requiresJD: false,
  },
  {
    id: "cover-letter",
    label: "Cover Letter Draft",
    description: "Generate a grounded cover letter anchored in verified experience",
    workflowId: "cover-letter-generator",
    group: "kit",
    materialKind: "cover-letter",
    icon: Sparkles,
    requiresJD: true,
  },
  {
    id: "linkedin-optimize",
    label: "LinkedIn Profile",
    description: "Optimize headline, about summary, and keywords from confirmed records",
    workflowId: "linkedin-profile-optimizer",
    group: "kit",
    materialKind: "linkedin",
    icon: TrendingUp,
    requiresJD: false,
  },
  {
    id: "portfolio-case",
    label: "Portfolio Case Study",
    description: "Turn key projects into STAR / architecture case studies",
    workflowId: "portfolio-case-study-writer",
    group: "kit",
    materialKind: "case-study",
    icon: Brain,
    requiresJD: false,
  },
  {
    id: "reference-list",
    label: "Reference Sheet",
    description: "Format a clean professional reference sheet template",
    workflowId: "reference-list-builder",
    group: "kit",
    materialKind: "reference-list",
    icon: Check,
    requiresJD: false,
  },
  {
    id: "offer-compare",
    label: "Offer Comparison",
    description: "Compare multiple job offers across base, equity, growth, and scope",
    workflowId: "offer-comparison-analyzer",
    group: "kit",
    materialKind: "offer-comparison",
    icon: TrendingUp,
    requiresJD: false,
  },
  {
    id: "salary-negotiation",
    label: "Salary Negotiation Prep",
    description: "Prepare anchored talking points and counter-offer scripts",
    workflowId: "salary-negotiation-prep",
    group: "kit",
    materialKind: "salary-negotiation",
    icon: Target,
    requiresJD: false,
  },
];

export function ImproveWithAIPanel({
  career,
  cvDraft,
  sourceMarkdown,
  sourceVersionId,
  sourceVersionName,
  isOpen,
  saving = false,
  onClose,
  onSaveCareer,
  onStageProposalInPreview,
  workflowState,
  aiReady,
}: ImproveWithAIPanelProps): JSX.Element | null {
  type ImprovementWorkflow = typeof IMPROVEMENT_WORKFLOWS[0];
  const [selectedWorkflow, setSelectedWorkflow] = useState<ImprovementWorkflow>(IMPROVEMENT_WORKFLOWS[0]);
  const [refinementScope, setRefinementScope] = useState<RefinementScope>("full");
  const [jdText, setJdText] = useState(cvDraft?.jobDescription || "");
  const [targetRole, setTargetRole] = useState(
    cvDraft?.targetRole || career.targetRoles[0] || career.identity.headline || "",
  );
  const [targetCompany, setTargetCompany] = useState(cvDraft?.company || "");
  const [targetCountry, setTargetCountry] = useState(
    cvDraft?.targetCountryOrMarket || career.identity.targetCountry || "",
  );
  const [userInstructions, setUserInstructions] = useState("");
  const [improvedMarkdown, setImprovedMarkdown] = useState("");
  const [generatedMeta, setGeneratedMeta] = useState<{
    skillUsed?: CvRefinementProposal["skillUsed"];
    validationAudit?: RefinementValidationAudit;
    questions: string[];
    caveats: string[];
  } | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const applyingRef = useRef(false);

  // Sync metadata cleanly when selected CV version changes while panel is closed or reopened
  useEffect(() => {
    if (!isOpen) return;
    setJdText(cvDraft?.jobDescription || "");
    setTargetRole(cvDraft?.targetRole || career.targetRoles[0] || career.identity.headline || "");
    setTargetCompany(cvDraft?.company || "");
    setTargetCountry(cvDraft?.targetCountryOrMarket || career.identity.targetCountry || "");
  }, [isOpen, cvDraft, career.targetRoles, career.identity.headline, career.identity.targetCountry]);

  if (!isOpen) return null;

  const cvDrafts = isMasterProfile(career) ? career.cvDrafts : undefined;

  const handleGenerate = async () => {
    if (!sourceMarkdown.trim() || workflowState.running) return;

    setIsGenerating(true);
    setGeneratedMeta(null);
    try {
      const result = await workflowState.run(selectedWorkflow.workflowId, {
        activeResumeMarkdown: sourceMarkdown,
        jobDescriptionText: jdText,
        targetRole,
        targetCompany,
        targetCountryOrMarket: targetCountry,
        userInstructions,
        targetVersionId: sourceVersionId,
        targetVersionName: sourceVersionName,
        refinementScope: isCvRewriteWorkflow(selectedWorkflow.workflowId) ? refinementScope : undefined,
        extraInput: selectedWorkflow.group === "kit" ? userInstructions || undefined : undefined,
      });

      if (result?.ok && result.output?.markdown) {
        setImprovedMarkdown(result.output.markdown);
        setGeneratedMeta({
          skillUsed: result.skillUsed,
          validationAudit: result.validationAudit,
          questions: result.output.questions ?? [],
          caveats: result.output.caveats ?? [],
        });
        setShowDiff(true);
      } else if (result && !result.ok && result.errorCode !== "consent-required") {
        feedback.toast(result.message, { tone: "error" });
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApplyToSelected = async () => {
    if (!improvedMarkdown.trim() || applyingRef.current || saving) return;
    applyingRef.current = true;
    try {
      if (selectedWorkflow.group === "kit") {
        if (selectedWorkflow.materialKind && isMasterProfile(career)) {
          const now = Date.now();
          const nextMaterial = {
            id: createCareerId("mat"),
            kind: selectedWorkflow.materialKind,
            title: targetCompany.trim()
              ? `${selectedWorkflow.label} — ${targetCompany.trim()}`
              : selectedWorkflow.label,
            targetRole: targetRole.trim() || career.identity.headline || "Target Role",
            company: targetCompany.trim(),
            countryOrMarket: targetCountry.trim(),
            contentMarkdown: improvedMarkdown,
            workflowId: selectedWorkflow.workflowId,
            sourceCvVersionId: sourceVersionId,
            sourceCvName: sourceVersionName,
            sourceCvSnapshot: sourceMarkdown,
            createdAt: now,
            updatedAt: now,
          };
          const ok = await onSaveCareer(
            { ...career, materials: [nextMaterial, ...career.materials] } as CareerProfileUnion,
            `Saved ${selectedWorkflow.label} to Career Materials`,
          );
          if (ok === false) return;
        } else {
          await copyTextToClipboard(improvedMarkdown);
          feedback.toast(`Copied ${selectedWorkflow.label} to clipboard`, { tone: "success" });
        }
        onClose();
        return;
      }

      if (!cvDraft) {
        const existingMaster = cvDrafts?.find(v => v.kind === "master" && v.status !== "archived");
        const now = Date.now();
        const nextMaster: MasterCVDraft = existingMaster
          ? updateResumeVersionWithHistory(existingMaster, improvedMarkdown, `Applied ${selectedWorkflow.label}`)
          : createResumeVersion(
              {
                name: "Master CV",
                kind: "master",
                targetRole: targetRole.trim() || career.identity.headline || "General",
                company: "",
                status: "ready",
                reviewStatus: "unreviewed",
                contentMarkdown: improvedMarkdown,
                note: `Applied ${selectedWorkflow.label}`,
              },
              now,
            );
        const remaining = cvDrafts?.filter(v => v.id !== nextMaster.id) || [];
        const ok = await onSaveCareer(
          { ...career, cvDrafts: [nextMaster, ...remaining] } as CareerProfileUnion,
          "Applied AI refinements to Master CV (previous snapshot kept in history)",
        );
        if (ok === false) return;
      } else {
        // Updating ONLY the selected tailored/specialized version — Master CV stays untouched!
        const updated = updateResumeVersionWithHistory(cvDraft, improvedMarkdown, `Applied ${selectedWorkflow.label}`);
        const drafts = cvDrafts?.map(v => v.id === cvDraft.id ? updated : v) || [];
        const ok = await onSaveCareer(
          { ...career, cvDrafts: drafts } as CareerProfileUnion,
          `Applied AI refinements to "${cvDraft.name}"`,
        );
        if (ok === false) return;
      }
      onClose();
    } finally {
      applyingRef.current = false;
    }
  };

  const handleSaveAsNewVersion = async () => {
    if (!improvedMarkdown.trim() || !isMasterProfile(career) || applyingRef.current || saving) return;
    applyingRef.current = true;
    try {
      const now = Date.now();
      const masterRef = cvDrafts?.find((v) => v.kind === "master" && v.status !== "archived");
      const versionName = targetCompany.trim()
        ? `${targetRole || selectedWorkflow.label} — ${targetCompany.trim()}`
        : `${sourceVersionName} (${selectedWorkflow.label})`;
      const created = createResumeVersion(
        {
          name: versionName.slice(0, 120),
          kind: "tailored",
          targetRole: targetRole.trim() || career.identity.headline || "General",
          company: targetCompany.trim(),
          sourceVersionId: cvDraft?.sourceVersionId ?? masterRef?.id ?? "master",
          sourceVersionUpdatedAt: masterRef?.updatedAt ?? career.updatedAt,
          jobDescription: jdText.trim() || cvDraft?.jobDescription,
          targetCountryOrMarket: targetCountry.trim(),
          status: "draft",
          reviewStatus: "unreviewed",
          contentMarkdown: improvedMarkdown,
          note: `Refined from ${sourceVersionName} via ${selectedWorkflow.label}`,
        },
        now,
      );
      const ok = await onSaveCareer(
        { ...career, cvDrafts: [created, ...(cvDrafts || [])] },
        `Saved refined draft as new version "${created.name}"`,
      );
      if (ok !== false) {
        onClose();
      }
    } finally {
      applyingRef.current = false;
    }
  };

  const handleOpenInStudioPreview = () => {
    if (!improvedMarkdown.trim() || !onStageProposalInPreview) return;
    onStageProposalInPreview({
      targetVersionId: sourceVersionId,
      targetVersionName: sourceVersionName,
      isMasterTarget: !cvDraft,
      workflowId: selectedWorkflow.workflowId,
      workflowLabel: selectedWorkflow.label,
      skillUsed: generatedMeta?.skillUsed,
      baseMarkdown: sourceMarkdown,
      proposedMarkdown: improvedMarkdown,
      caveats: generatedMeta?.caveats ?? [],
      questions: generatedMeta?.questions ?? [],
      validationAudit: generatedMeta?.validationAudit,
      jobDescriptionText: jdText.trim() || undefined,
      targetRole: targetRole.trim() || undefined,
      targetCompany: targetCompany.trim() || undefined,
    });
    onClose();
  };

  const handleRegenerate = () => {
    setImprovedMarkdown("");
    setShowDiff(false);
  };

  const cvWorkflows = IMPROVEMENT_WORKFLOWS.filter(w => w.group === "cv");
  const kitWorkflows = IMPROVEMENT_WORKFLOWS.filter(w => w.group === "kit");

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg-app/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="improve-ai-title">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-line-subtle bg-bg-elevated p-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-accent-tint text-accent-text">
            <Sparkles size={20} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </div>
          <div>
            <h2 id="improve-ai-title" className="font-title2 font-semibold text-ink-primary">
              Improve with AI &amp; Career Kit — {sourceVersionName}
            </h2>
            <p className="font-caption1 text-ink-secondary">
              Runs official ResumeSkills instructions on your complete selected CV without inventing claims.
            </p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X size={16} strokeWidth={ICON_STROKE} />
        </Button>
      </div>

      {/* Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Workflow Selection */}
        <aside className="w-72 shrink-0 border-r border-line-subtle bg-bg-subtle overflow-y-auto p-4 space-y-4">
          <nav aria-label="Improvement workflows" className="space-y-4">
            <div>
              <p className="font-caption1 font-medium text-ink-muted mb-2">CV Enhancements</p>
              <ul className="space-y-1.5" role="listbox" aria-label="CV enhancements">
                {cvWorkflows.map(wf => (
                  <li key={wf.id}>
                    <Button
                      type="button"
                      role="option"
                      aria-selected={selectedWorkflow.id === wf.id}
                      variant={selectedWorkflow.id === wf.id ? "secondary" : "ghost"}
                      size="sm"
                      className="w-full justify-start gap-2.5 text-left"
                      onClick={() => { setSelectedWorkflow(wf); setImprovedMarkdown(""); setShowDiff(false); }}
                      disabled={workflowState.running || isGenerating}
                    >
                      <wf.icon size={14} strokeWidth={ICON_STROKE} className={selectedWorkflow.id === wf.id ? "text-accent-text" : "text-ink-muted"} aria-hidden="true" />
                      <div className="flex-1 min-w-0 text-left">
                        <div className="font-body-strong text-sm truncate">{wf.label}</div>
                        <div className="font-caption2 text-ink-muted truncate">{wf.description}</div>
                      </div>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-line-subtle pt-3">
              <p className="font-caption1 font-medium text-ink-muted mb-2">Job Kit</p>
              <ul className="space-y-1.5" role="listbox" aria-label="Job kit workflows">
                {kitWorkflows.map(wf => (
                  <li key={wf.id}>
                    <Button
                      type="button"
                      role="option"
                      aria-selected={selectedWorkflow.id === wf.id}
                      variant={selectedWorkflow.id === wf.id ? "secondary" : "ghost"}
                      size="sm"
                      className="w-full justify-start gap-2.5 text-left"
                      onClick={() => { setSelectedWorkflow(wf); setImprovedMarkdown(""); setShowDiff(false); }}
                      disabled={workflowState.running || isGenerating}
                    >
                      <wf.icon size={14} strokeWidth={ICON_STROKE} className={selectedWorkflow.id === wf.id ? "text-accent-text" : "text-ink-muted"} aria-hidden="true" />
                      <div className="flex-1 min-w-0 text-left">
                        <div className="font-body-strong text-sm truncate">{wf.label}</div>
                        <div className="font-caption2 text-ink-muted truncate">{wf.description}</div>
                      </div>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        </aside>

        {/* Right: Configuration & Results */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {workflowState.pendingConsent && (
            <div className="p-4 border-b border-line-subtle">
              <Notice
                tone="warning"
                compact
                title="External AI consent required"
                message="This workflow sends your verified CV text and instructions to your configured AI provider."
                action={
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" size="sm" onClick={workflowState.approveOnce}>
                      Approve Once
                    </Button>
                    <Button variant="secondary" size="sm" onClick={workflowState.alwaysAllow}>
                      Always Allow
                    </Button>
                    <Button variant="ghost" size="sm" onClick={workflowState.dismissConsent}>
                      Cancel
                    </Button>
                  </div>
                }
              />
            </div>
          )}

          {!showDiff ? (
            // Configuration View
            <div className="flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-xl space-y-6">
                <Card variant="borderless" className="space-y-4">
                  <div className="flex items-center gap-2">
                    <selectedWorkflow.icon size={18} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
                    <div>
                      <h3 className="font-body-strong text-ink-primary">{selectedWorkflow.label}</h3>
                      <p className="font-caption1 text-ink-secondary">{selectedWorkflow.description}</p>
                    </div>
                  </div>

                  {isCvRewriteWorkflow(selectedWorkflow.workflowId) && (
                    <div className="space-y-1.5">
                      <label className="font-caption1 text-ink-secondary">Refinement scope (always preserves full CV sections)</label>
                      <SegmentedControl
                        ariaLabel="Refinement scope"
                        size="sm"
                        value={refinementScope}
                        onChange={(v) => setRefinementScope(v as RefinementScope)}
                        options={[
                          { value: "full", label: "Full CV" },
                          { value: "summary", label: "Summary" },
                          { value: "experience", label: "Bullets" },
                          { value: "skills", label: "Skills" },
                        ]}
                      />
                    </div>
                  )}

                  {selectedWorkflow.requiresJD && (
                    <div className="space-y-2">
                      <label className="font-caption1 text-ink-secondary">Job Description <span className="text-state-error">*</span></label>
                      <Textarea
                        rows={5}
                        value={jdText}
                        onChange={e => setJdText(e.target.value)}
                        placeholder="Paste the full job description..."
                        required
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input
                      label="Target Role"
                      value={targetRole}
                      onChange={e => setTargetRole(e.target.value)}
                      placeholder="Senior Backend Engineer"
                    />
                    <Input
                      label="Company (optional)"
                      value={targetCompany}
                      onChange={e => setTargetCompany(e.target.value)}
                      placeholder="Stripe"
                    />
                  </div>
                  <Input
                    label="Country / Market"
                    value={targetCountry}
                    onChange={e => setTargetCountry(e.target.value)}
                    placeholder="Kenya, Remote, UK"
                  />
                  <Textarea
                    label={selectedWorkflow.workflowId === "offer-comparison-analyzer" || selectedWorkflow.workflowId === "salary-negotiation-prep" ? "Offer Details / Context" : "Additional Instructions (optional)"}
                    rows={3}
                    value={userInstructions}
                    onChange={e => setUserInstructions(e.target.value)}
                    placeholder={selectedWorkflow.workflowId === "offer-comparison-analyzer" ? "Paste offer compensation details to compare..." : "Focus on leadership experience, emphasize TypeScript skills, etc."}
                  />

                  <div className="flex justify-end pt-2">
                    <Button
                      variant="primary"
                      size="md"
                      loading={workflowState.running || isGenerating}
                      disabled={!sourceMarkdown.trim() || workflowState.running || isGenerating || (selectedWorkflow.requiresJD && !jdText.trim()) || !aiReady}
                      onClick={handleGenerate}
                    >
                      {isGenerating ? <Loader2 size={16} strokeWidth={2} className="animate-spin" /> : <Zap size={16} strokeWidth={ICON_STROKE} />}
                      <span>Refine {sourceVersionName}</span>
                    </Button>
                  </div>
                </Card>

                <Notice tone="info" compact title="Grounded in verified facts" message="Review generated changes before applying. Eave only rephrases, restructures, or drafts from your confirmed records and never auto-overwrites your Master CV." />
              </div>
            </div>
          ) : (
            // Diff/Result View
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="border-b border-line-subtle bg-bg-elevated p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <Check size={20} strokeWidth={2} className="text-state-success" aria-hidden="true" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-body-strong text-ink-primary">{selectedWorkflow.label} Ready</h3>
                        {generatedMeta?.skillUsed && (
                          <span className="rounded-full bg-bg-subtle border border-line-subtle px-2 py-0.5 font-caption2 text-ink-secondary">
                            Guide: {generatedMeta.skillUsed.skillId} (
                            {generatedMeta.skillUsed.source === "local-skill-file" ? "Local guide" : "Built-in guide"})
                          </span>
                        )}
                      </div>
                      <p className="font-caption1 text-ink-secondary">
                        Review before saving to {sourceVersionName} — or save as an independent new version.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Tooltip label="Back to configuration" side="bottom">
                      <Button variant="ghost" size="sm" onClick={() => setShowDiff(false)}>
                        <span>Back</span>
                      </Button>
                    </Tooltip>
                    <Button variant="secondary" size="sm" onClick={handleRegenerate}>
                      <Zap size={13} strokeWidth={ICON_STROKE} />
                      <span>Regenerate</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        await copyTextToClipboard(improvedMarkdown);
                        feedback.toast("Copied generated output", { tone: "success" });
                      }}
                    >
                      <span>Copy</span>
                    </Button>
                    {selectedWorkflow.group === "cv" && onStageProposalInPreview && (
                      <Button variant="secondary" size="sm" onClick={handleOpenInStudioPreview}>
                        <span>Open in Studio Preview</span>
                      </Button>
                    )}
                    {selectedWorkflow.group === "cv" && isMasterProfile(career) && (
                      <Button variant="secondary" size="sm" loading={saving} onClick={() => void handleSaveAsNewVersion()} disabled={workflowState.running || saving}>
                        <Plus size={13} strokeWidth={2} />
                        <span>Save as New Version</span>
                      </Button>
                    )}
                    <Button variant="primary" size="sm" loading={saving} onClick={() => void handleApplyToSelected()} disabled={workflowState.running || saving}>
                      <Check size={13} strokeWidth={2} />
                      <span>
                        {selectedWorkflow.group === "kit"
                          ? selectedWorkflow.materialKind
                            ? "Save to Materials"
                            : "Done & Copy"
                          : `Apply to ${sourceVersionName}`}
                      </span>
                    </Button>
                  </div>
                </div>

                {generatedMeta?.validationAudit && generatedMeta.validationAudit.warnings.length > 0 && (
                  <Notice
                    tone="warning"
                    compact
                    title="Grounding & structure audit"
                    message={generatedMeta.validationAudit.warnings.join(" ")}
                  />
                )}
                {generatedMeta && generatedMeta.questions.length > 0 && (
                  <Notice
                    tone="info"
                    compact
                    title="Clarification prompts (not inserted into CV)"
                    message={generatedMeta.questions.slice(0, 4).join(" · ")}
                  />
                )}
              </div>

              <div className="flex-1 flex overflow-hidden">
                {/* Original */}
                <div className="w-1/2 border-r border-line-subtle overflow-y-auto p-4 bg-bg-subtle space-y-3">
                  <div className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                    Current: {sourceVersionName}
                  </div>
                  <div className="p-4 rounded-lg shadow-sm" style={{ backgroundColor: cvPaperTokens.bg, color: cvPaperTokens.ink, minHeight: "300px" }}>
                    <CvDocumentBody markdown={sourceMarkdown} />
                  </div>
                </div>

                {/* Improved */}
                <div className="w-1/2 overflow-y-auto p-4 bg-bg-subtle space-y-3">
                  <div className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>Proposed Refinement</div>
                  <div className="p-4 rounded-lg shadow-sm border-2 border-[var(--color-accent)]" style={{ backgroundColor: cvPaperTokens.bg, color: cvPaperTokens.ink, minHeight: "300px" }}>
                    <CvDocumentBody markdown={improvedMarkdown} />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}