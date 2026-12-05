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
import { isMasterProfile } from "@shared/career";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import { updateResumeVersionWithHistory } from "@shared/career";
import { exportResumeToAtsHtml } from "@shared/careerLocalAnalysis";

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
  icon: typeof Brain;
  requiresJD: boolean;
}> = [
  {
    id: "ats-optimize",
    label: "ATS Optimization",
    description: "Improve keyword matching, section structure, and formatting for applicant tracking systems",
    workflowId: "resume-ats-optimizer",
    icon: Target,
    requiresJD: false,
  },
  {
    id: "quantify",
    label: "Add Quantification",
    description: "Identify bullets lacking metrics and suggest specific numbers, percentages, or scale",
    workflowId: "resume-bullet-writer",
    icon: TrendingUp,
    requiresJD: false,
  },
  {
    id: "tailor-jd",
    label: "Tailor to Job Description",
    description: "Rewrite CV sections to match a specific job posting's requirements and keywords",
    workflowId: "resume-tailor",
    icon: Target,
    requiresJD: true,
  },
  {
    id: "strengthen-bullets",
    label: "Strengthen Bullets",
    description: "Rewrite achievement bullets with stronger action verbs and measurable outcomes",
    workflowId: "resume-bullet-writer",
    icon: Sparkles,
    requiresJD: false,
  },
  {
    id: "executive-polish",
    label: "Executive Polish",
    description: "Elevate language for senior leadership roles — strategic impact, P&L, organizational scope",
    workflowId: "executive-resume-writer",
    icon: Brain,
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
  if (!isOpen) return null;

  const cvDrafts = isMasterProfile(career) ? career.cvDrafts : undefined;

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

    if (!cvDraft) {
      // Applying to Master CV - create a new version or update existing
      const draft = {
        ...career,
        cvDrafts: cvDrafts?.map(v =>
          v.kind === "master" && v.status !== "archived"
            ? { ...v, contentMarkdown: improvedMarkdown, updatedAt: Date.now() }
            : v
        ) || [],
      };
      await onSaveCareer(draft as CareerProfileUnion, "Applied AI improvements to Master CV");
    } else {
      // Applying to tailored/specialized version
      const updated = updateResumeVersionWithHistory(cvDraft, improvedMarkdown, "Applied AI improvements");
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

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg-app/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="improve-ai-title">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-line-subtle bg-bg-elevated p-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-accent-tint text-accent-text">
            <Sparkles size={20} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </div>
          <div>
            <h2 id="improve-ai-title" className="font-title2 font-semibold text-ink-primary">Improve with AI</h2>
            <p className="font-caption1 text-ink-secondary">AI-powered enhancements for your CV</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X size={16} strokeWidth={ICON_STROKE} />
        </Button>
      </div>

      {/* Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Workflow Selection */}
        <aside className="w-72 shrink-0 border-r border-line-subtle bg-bg-subtle overflow-y-auto p-4">
          <nav aria-label="Improvement workflows">
            <p className="font-caption1 text-ink-muted mb-3">Choose enhancement</p>
            <ul className="space-y-2" role="listbox">
              {IMPROVEMENT_WORKFLOWS.map(wf => (
                <li key={wf.id}>
                  <Button
                    type="button"
                    role="option"
                    aria-selected={selectedWorkflow.id === wf.id}
                    variant={selectedWorkflow.id === wf.id ? "secondary" : "ghost"}
                    size="sm"
                    className="w-full justify-start gap-3 text-left"
                    onClick={() => { setSelectedWorkflow(wf); setImprovedMarkdown(""); setShowDiff(false); }}
                    disabled={workflowState.running || isGenerating}
                  >
                    <wf.icon size={14} strokeWidth={ICON_STROKE} className={selectedWorkflow.id === wf.id ? "text-accent-text" : "text-ink-muted"} aria-hidden="true" />
                    <div className="flex-1 text-left">
                      <div className="font-body-strong text-sm">{wf.label}</div>
                      <div className="font-caption2 text-ink-muted truncate">{wf.description}</div>
                    </div>
                  </Button>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        {/* Right: Configuration & Results */}
        <div className="flex-1 flex flex-col overflow-hidden">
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
                    label="Additional Instructions (optional)"
                    rows={3}
                    value={userInstructions}
                    onChange={e => setUserInstructions(e.target.value)}
                    placeholder="Focus on leadership experience, emphasize Python skills, etc."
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
                      <span>Generate Improvement</span>
                    </Button>
                  </div>
                </Card>

                <Notice tone="info" compact title="How it works" message="AI analyzes your Master CV and applies the selected enhancement. Review the diff before applying. Your verified facts are never fabricated — AI only rephrases, restructures, and optimizes existing content." />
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
                      <h3 className="font-body-strong text-ink-primary">Improvement Generated</h3>
                      <p className="font-caption1 text-ink-secondary">Review the changes below</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Tooltip label={showDiff ? "Hide diff" : "Show diff"} side="bottom">
                      <Button variant="ghost" size="sm" onClick={() => setShowDiff(!showDiff)}>
                        <Target size={14} strokeWidth={ICON_STROKE} />
                        <span>{showDiff ? "Hide" : "Show"} Diff</span>
                      </Button>
                    </Tooltip>
                    <Button variant="secondary" size="sm" onClick={handleRegenerate}>
                      <Zap size={13} strokeWidth={ICON_STROKE} />
                      <span>Regenerate</span>
                    </Button>
                    <Button variant="primary" size="sm" onClick={handleApply} disabled={workflowState.running}>
                      <Check size={13} strokeWidth={2} />
                      <span>Apply Changes</span>
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex-1 flex overflow-hidden">
                {/* Original */}
                <div className="w-1/2 border-r border-line-subtle overflow-y-auto p-4 bg-bg-subtle">
                  <div className="mb-3 font-caption1 text-ink-secondary">Original</div>
                  <div className="prose prose-gray max-w-none p-4 bg-white rounded-lg" style={{ fontSize: "10pt", lineHeight: 1.5, minHeight: "300px" }} dangerouslySetInnerHTML={{ __html: masterMd ? exportResumeToAtsHtml("Master CV", masterMd) : "" }} />
                  <pre className="prose prose-gray max-w-none p-4 bg-white rounded-lg font-mono text-xs overflow-auto" style={{ maxHeight: "400px", whiteSpace: "pre-wrap" }}>
                    {masterMd}
                  </pre>
                </div>

                {/* Improved */}
                <div className="w-1/2 overflow-y-auto p-4 bg-white">
                  <div className="mb-3 font-caption1 text-ink-secondary">Improved</div>
                  <pre className="prose prose-gray max-w-none p-4 bg-white rounded-lg font-mono text-xs overflow-auto" style={{ maxHeight: "400px", whiteSpace: "pre-wrap", border: "2px solid var(--color-accent)", background: "var(--color-bg-accent-tint)" }}>
                    {improvedMarkdown}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}