import { useEffect, useState } from "react";
import {
  composeMasterResumeMarkdown,
  createResumeVersion,
  updateResumeVersionWithHistory,
  type CareerProfile,
} from "@shared/career";
import {
  analyzeResumeAtsLocal,
  exportResumeToAtsHtml,
  exportResumeToMarkdown,
  exportResumeToPlainText,
  findQuantificationOpportunities,
  type AtsHeuristicResult,
  type QuantificationOpportunity,
} from "@shared/careerLocalAnalysis";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { Check, Download, FileText, ICON_STROKE, Sparkles } from "../components/icons";
import { Button, Card, Input, Notice, Select, StatusPill, Textarea } from "../components/ui";
import { CareerDiffViewer, WorkflowOutputCard } from "./careerUiHelpers";

const STUDIO_WORKFLOWS: Array<{ id: CareerWorkflowId; label: string }> = [
  { id: "resume-ats-optimizer", label: "ATS Heuristic Optimization" },
  { id: "resume-bullet-writer", label: "Bullet Rewriter" },
  { id: "resume-quantifier", label: "Quantification Assistant" },
  { id: "resume-formatter", label: "Scannable Formatter" },
  { id: "resume-section-builder", label: "Section Builder" },
  { id: "tech-resume-optimizer", label: "Track: Tech & Engineering" },
  { id: "executive-resume-writer", label: "Track: Executive" },
  { id: "academic-cv-builder", label: "Track: Academic CV" },
  { id: "creative-portfolio-resume", label: "Track: Creative Portfolio" },
  { id: "career-changer-translator", label: "Track: Career Changer" },
];

interface Props {
  career: CareerProfile;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfile, toastMsg?: string) => Promise<void>;
  onOpenAiSettings: () => void;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (workflowId: CareerWorkflowId, opts: {
      activeResumeMarkdown?: string;
      jobDescriptionText?: string;
      userInstructions?: string;
    }) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
}

export function ResumeStudio({
  career,
  settings,
  saving,
  onSaveCareer,
  onOpenAiSettings,
  workflowState,
}: Props): JSX.Element {
  const activeVersions = career.resumeVersions.filter((v) => v.status !== "archived");
  const [selectedId, setSelectedId] = useState<string>(activeVersions[0]?.id ?? "");
  const [draftText, setDraftText] = useState<string>(
    activeVersions[0]?.contentMarkdown ?? composeMasterResumeMarkdown(career),
  );
  const [selectedWorkflow, setSelectedWorkflow] =
    useState<CareerWorkflowId>("resume-ats-optimizer");
  const [targetJdOptional, setTargetJdOptional] = useState("");
  const [instructions, setInstructions] = useState("");
  const [atsLocal, setAtsLocal] = useState<AtsHeuristicResult | null>(null);
  const [quantOps, setQuantOps] = useState<QuantificationOpportunity[] | null>(null);
  const [proposedDiff, setProposedDiff] = useState<string | null>(null);

  const selectedVersion = activeVersions.find((v) => v.id === selectedId) ?? activeVersions[0];

  useEffect(() => {
    if (selectedVersion) {
      setDraftText(selectedVersion.contentMarkdown);
      setProposedDiff(null);
    }
  }, [selectedVersion?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveDraft = async (): Promise<void> => {
    if (!draftText.trim()) return;
    if (!selectedVersion) {
      const created = createResumeVersion({
        name: "Master CV",
        kind: "master",
        targetRole: career.identity.headline || career.targetRoles[0] || "General",
        status: "ready",
        contentMarkdown: draftText,
      });
      await onSaveCareer(
        { ...career, resumeVersions: [created, ...career.resumeVersions] },
        "Created Master CV version",
      );
      setSelectedId(created.id);
      return;
    }

    const updated = updateResumeVersionWithHistory(
      selectedVersion,
      draftText,
      "Saved draft in Resume Studio",
    );
    await onSaveCareer(
      {
        ...career,
        resumeVersions: career.resumeVersions.map((v) => (v.id === updated.id ? updated : v)),
      },
      `Saved changes to ${updated.name}`,
    );
  };

  const handleRunLocalChecks = (): void => {
    setAtsLocal(analyzeResumeAtsLocal(draftText, targetJdOptional));
    setQuantOps(findQuantificationOpportunities(draftText));
  };

  const handleExport = async (format: "md" | "html" | "txt"): Promise<void> => {
    const baseName = (selectedVersion?.name || "eave-resume")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    const content =
      format === "html"
        ? exportResumeToAtsHtml(selectedVersion?.name || "Resume", draftText)
        : format === "txt"
          ? exportResumeToPlainText(draftText)
          : exportResumeToMarkdown(draftText);

    const res = await window.keet.career.exportFile({
      suggestedName: baseName,
      content,
      format,
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: version selector + save + local checks + export */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <FileText size={15} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
            <span className="text-[13.5px] font-semibold text-ink-primary">Active Resume Draft</span>
            {selectedVersion && (
              <StatusPill tone="neutral" dot={false}>
                {selectedVersion.kind} · {selectedVersion.status}
              </StatusPill>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeVersions.length > 0 && (
              <Select
                value={selectedVersion?.id ?? ""}
                onChange={(e) => setSelectedId(e.target.value)}
                options={activeVersions.map((v) => [v.id, `${v.name} (${v.kind})`])}
              />
            )}
            <Button variant="secondary" size="sm" onClick={handleRunLocalChecks}>
              Run Local ATS &amp; Metrics Check
            </Button>
            <Button variant="primary" size="sm" loading={saving} onClick={() => void handleSaveDraft()}>
              Save Snapshot
            </Button>
          </div>
        </div>

        <Textarea
          rows={13}
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          placeholder="Paste a resume draft, import a CV in Career Profile, or build from your verified career records…"
          className="font-mono text-[12.5px] leading-relaxed"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-muted">
          <span>
            {draftText.length.toLocaleString()} chars · Never overwrites previous snapshots without saving
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => void handleExport("md")}>
              <Download size={12} strokeWidth={ICON_STROKE} />
              <span>Export .md</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void handleExport("html")}>
              Export ATS .html
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void handleExport("txt")}>
              Export .txt
            </Button>
          </div>
        </div>
      </Card>

      {/* Local Heuristic ATS & Quantification Results */}
      {atsLocal && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13.5px] font-semibold text-ink-primary">
              Local ATS Heuristic Score: {atsLocal.heuristicScore}/100
            </h4>
            <StatusPill tone="accent" dot={false}>
              Heuristic indicator only — never a pass guarantee
            </StatusPill>
          </div>
          <Notice tone="info" compact message={atsLocal.disclaimer} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {atsLocal.checks.map((chk) => (
              <div
                key={chk.id}
                className="rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 text-[12px]"
              >
                <div className="flex items-center justify-between gap-2 font-medium text-ink-primary">
                  <span>{chk.label}</span>
                  <StatusPill
                    tone={
                      chk.status === "pass"
                        ? "success"
                        : chk.status === "warn"
                          ? "warning"
                          : "error"
                    }
                    dot={false}
                  >
                    {chk.status}
                  </StatusPill>
                </div>
                <p className="mt-1 text-ink-secondary">{chk.detail}</p>
              </div>
            ))}
          </div>
          {atsLocal.missingKeywords.length > 0 && (
            <div className="text-[12px] text-ink-secondary">
              <strong className="text-ink-primary">JD terms not yet in draft:</strong>{" "}
              {atsLocal.missingKeywords.join(", ")} (only include terms that reflect your actual experience).
            </div>
          )}
        </Card>
      )}

      {quantOps && quantOps.length > 0 && (
        <Card className="p-4 space-y-2.5">
          <h4 className="text-[13.5px] font-semibold text-ink-primary">
            Quantification Opportunities ({quantOps.length} unquantified bullets)
          </h4>
          <p className="text-[12px] text-ink-secondary">
            Answer these clarification prompts rather than inventing figures; mark rough approximations as estimates.
          </p>
          <div className="space-y-2">
            {quantOps.slice(0, 5).map((op, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-line-subtle bg-bg-subtle p-2.5 text-[12px]"
              >
                <div className="font-medium text-ink-primary">&ldquo;{op.bullet}&rdquo;</div>
                <div className="mt-1 text-ink-secondary">
                  Questions: {op.suggestedQuestions.join(" ")}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* AI Optimization Workflows */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-[13.5px] font-semibold text-ink-primary">
              AI Resume Assistant (Connected Provider)
            </h4>
            <p className="text-[12px] text-ink-secondary">
              Includes ATS structure optimization, bullet rewriter, quantifier, formatter, section builder, and all 5 specialty tracks.
            </p>
          </div>
          <Select
            value={selectedWorkflow}
            onChange={(e) => setSelectedWorkflow(e.target.value as CareerWorkflowId)}
            options={STUDIO_WORKFLOWS.map((w) => [w.id, w.label])}
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            value={targetJdOptional}
            onChange={(e) => setTargetJdOptional(e.target.value)}
            placeholder="Optional keywords or target JD snippet…"
          />
          <Input
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Optional focus instructions (e.g. tighten bullets for backend scale)…"
          />
        </div>

        <div className="flex justify-end">
          <Button
            variant="primary"
            size="sm"
            loading={workflowState.running}
            disabled={!draftText.trim()}
            onClick={() =>
              void workflowState.run(selectedWorkflow, {
                activeResumeMarkdown: draftText,
                jobDescriptionText: targetJdOptional,
                userInstructions: instructions,
              })
            }
          >
            <Sparkles size={13} strokeWidth={ICON_STROKE} />
            <span>Run Selected Workflow</span>
          </Button>
        </div>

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
          extraActions={(markdown) => (
            <>
              <Button variant="secondary" size="sm" onClick={() => setProposedDiff(markdown)}>
                Compare Before &amp; After
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setDraftText(markdown);
                  setProposedDiff(null);
                  feedback.toast("Loaded AI suggestion into editor — review and Save Snapshot to keep", {
                    tone: "info",
                  });
                }}
              >
                <Check size={13} strokeWidth={2} />
                <span>Load into Editor</span>
              </Button>
            </>
          )}
        />

        {proposedDiff !== null && (
          <div className="space-y-2 pt-2">
            <CareerDiffViewer
              before={draftText}
              after={proposedDiff}
              beforeLabel="Current Draft"
              afterLabel="AI Suggestion"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setProposedDiff(null)}>
                Reject Suggestion
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setDraftText(proposedDiff);
                  setProposedDiff(null);
                }}
              >
                Accept Into Draft
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
