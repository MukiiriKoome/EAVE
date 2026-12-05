import { useState } from "react";
import {
  Brain,
  Check,
  ICON_STROKE,
  Loader2,
  Sparkles,
  Target,
  TrendingUp,
  X,
  Zap,
} from "../components/icons";
import { Button, Card, Input, Notice, Textarea, Tooltip } from "../components/ui";
import type { MasterCVDraft, CareerProfileUnion } from "@shared/career";
import { createCareerId, isMasterProfile, updateResumeVersionWithHistory } from "@shared/career";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { semanticClasses, cvPaperTokens } from "../lib/tokens";
import { CvDocumentBody } from "./CVRenderer";

interface ImproveWithAIPanelProps {
  career: CareerProfileUnion;
  cvDraft: MasterCVDraft | null; // null = improving Master CV
  masterMd: string;
  isOpen: boolean;
  onClose: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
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
      userInstructions?: string;
      extraInput?: string;
    }) => Promise<CareerWorkflowApiResult | null>;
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
  masterMd,
  isOpen,
  onClose,
  onSaveCareer,
  workflowState,
  aiReady,
}: ImproveWithAIPanelProps): JSX.Element | null {
  type ImprovementWorkflow = typeof IMPROVEMENT_WORKFLOWS[0];
  const [selectedWorkflow, setSelectedWorkflow] = useState<ImprovementWorkflow>(IMPROVEMENT_WORKFLOWS[0]);
  const [jdText, setJdText] = useState("");
  const [targetRole, setTargetRole] = useState(career.targetRoles[0] || career.identity.headline || "");
  const [targetCompany, setTargetCompany] = useState("");
  const [targetCountry, setTargetCountry] = useState(career.identity.targetCountry || "Kenya");
  const [userInstructions, setUserInstructions] = useState("");
  const [improvedMarkdown, setImprovedMarkdown] = useState("");
  const [showDiff, setShowDiff] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);

  if (!isOpen) return null;

  const cvDrafts = isMasterProfile(career) ? career.cvDrafts : undefined;

  const handleGenerate = async () => {
    if (!masterMd.trim() || workflowState.running) return;

    setIsGenerating(true);
    try {
      const result = await workflowState.run(selectedWorkflow.workflowId, {
        activeResumeMarkdown: masterMd,
        jobDescriptionText: jdText,
        targetRole,
        targetCompany,
        targetCountryOrMarket: targetCountry,
        userInstructions,
        extraInput: selectedWorkflow.group === "kit" ? userInstructions || undefined : undefined,
      });

      if (result?.ok && result.output?.markdown) {
        setImprovedMarkdown(result.output.markdown);
        setShowDiff(true);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApply = async () => {
    if (!improvedMarkdown.trim()) return;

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
          createdAt: now,
          updatedAt: now,
        };
        await onSaveCareer(
          { ...career, materials: [nextMaterial, ...career.materials] } as CareerProfileUnion,
          `Saved ${selectedWorkflow.label} to Career Materials`,
        );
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
        : {
            id: createCareerId("cv"),
            name: "Master CV",
            kind: "master",
            targetRole: targetRole.trim() || career.identity.headline || "General",
            company: "",
            status: "ready",
            contentMarkdown: improvedMarkdown,
            createdAt: now,
            updatedAt: now,
            changeHistory: [{ id: createCareerId("snap"), savedAt: now, note: `Applied ${selectedWorkflow.label}`, contentMarkdown: improvedMarkdown }],
          };
      const remaining = cvDrafts?.filter(v => v.id !== nextMaster.id) || [];
      await onSaveCareer(
        { ...career, cvDrafts: [nextMaster, ...remaining] } as CareerProfileUnion,
        "Applied AI improvements to Master CV",
      );
    } else {
      // Applying to tailored/specialized version
      const updated = updateResumeVersionWithHistory(cvDraft, improvedMarkdown, `Applied ${selectedWorkflow.label}`);
      const drafts = cvDrafts?.map(v => v.id === cvDraft.id ? updated : v) || [];
      await onSaveCareer(
        { ...career, cvDrafts: drafts } as CareerProfileUnion,
        `Applied AI improvements to "${cvDraft.name}"`,
      );
    }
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
            <h2 id="improve-ai-title" className="font-title2 font-semibold text-ink-primary">Improve with AI &amp; Career Kit</h2>
            <p className="font-caption1 text-ink-secondary">AI enhancements grounded strictly in your verified CV</p>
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
                      disabled={!masterMd.trim() || workflowState.running || isGenerating || (selectedWorkflow.requiresJD && !jdText.trim()) || !aiReady}
                      onClick={handleGenerate}
                    >
                      {isGenerating ? <Loader2 size={16} strokeWidth={2} className="animate-spin" /> : <Zap size={16} strokeWidth={ICON_STROKE} />}
                      <span>Generate</span>
                    </Button>
                  </div>
                </Card>

                <Notice tone="info" compact title="Grounded in verified facts" message="Review generated changes before applying. Eave only rephrases, restructures, or drafts from your confirmed records and never auto-overwrites your Master CV." />
              </div>
            </div>
          ) : (
            // Diff/Result View
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="border-b border-line-subtle bg-bg-elevated p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Check size={20} strokeWidth={2} className="text-state-success" aria-hidden="true" />
                    <div>
                      <h3 className="font-body-strong text-ink-primary">{selectedWorkflow.label} Ready</h3>
                      <p className="font-caption1 text-ink-secondary">Review the changes before accepting</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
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
                    <Button variant="primary" size="sm" onClick={handleApply} disabled={workflowState.running}>
                      <Check size={13} strokeWidth={2} />
                      <span>
                        {selectedWorkflow.group === "kit"
                          ? selectedWorkflow.materialKind
                            ? "Save to Materials"
                            : "Done & Copy"
                          : "Apply Changes"}
                      </span>
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex-1 flex overflow-hidden">
                {/* Original */}
                <div className="w-1/2 border-r border-line-subtle overflow-y-auto p-4 bg-bg-subtle space-y-3">
                  <div className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>Current CV</div>
                  <div className="p-4 rounded-lg shadow-sm" style={{ backgroundColor: cvPaperTokens.bg, color: cvPaperTokens.ink, minHeight: "300px" }}>
                    <CvDocumentBody markdown={masterMd} />
                  </div>
                </div>

                {/* Improved */}
                <div className="w-1/2 overflow-y-auto p-4 bg-bg-subtle space-y-3">
                  <div className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>Generated Output</div>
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