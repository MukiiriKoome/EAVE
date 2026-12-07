import { useEffect, useState } from "react";
import type { CareerProfileUnion, MasterCVDraft } from "@shared/career";
import { isMasterProfile, updateResumeVersionWithHistory } from "@shared/career";
import type { CareerWorkflowApiRequest, CareerWorkflowApiResult } from "@shared/api";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import { RefreshCw, Sparkles, X } from "../components/icons";
import { Button, Notice, Textarea } from "../components/ui";
import { CareerDiffViewer, formatShortDate } from "./careerUiHelpers";

interface Props {
  isOpen: boolean;
  career: CareerProfileUnion;
  draft: MasterCVDraft | null;
  masterMd: string;
  masterUpdatedAt: number;
  aiReady: boolean;
  saving: boolean;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (
      workflowId: CareerWorkflowId,
      opts: Omit<CareerWorkflowApiRequest, "requestId" | "workflowId">,
    ) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
  onClose: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
}

/**
 * Explicit, non-destructive "Sync from Master" review flow for tailored and specialized CVs.
 * Always shows a line diff before saving and snapshots the previous tailored draft in changeHistory.
 */
export function SyncFromMasterModal({
  isOpen,
  career,
  draft,
  masterMd,
  masterUpdatedAt,
  aiReady,
  saving,
  workflowState,
  onClose,
  onSaveCareer,
}: Props): JSX.Element | null {
  const [jdText, setJdText] = useState(draft?.jobDescription || career.jobAnalyses[0]?.rawText || "");
  const [proposedMd, setProposedMd] = useState<string>("");

  useEffect(() => {
    if (!isOpen) return;
    setJdText(draft?.jobDescription || career.jobAnalyses[0]?.rawText || "");
    setProposedMd("");
  }, [isOpen, draft?.id, draft?.jobDescription, career.jobAnalyses]);

  if (!isOpen || !draft || !isMasterProfile(career)) return null;

  const isTailored = draft.kind === "tailored";
  const specialtyWorkflowMap: Record<NonNullable<MasterCVDraft["specialty"]>, CareerWorkflowId> = {
    tech: "tech-resume-optimizer",
    executive: "executive-resume-writer",
    academic: "academic-cv-builder",
    creative: "creative-portfolio-resume",
    "career-changer": "career-changer-translator",
  };
  const targetWorkflow: CareerWorkflowId = isTailored
    ? "resume-tailor"
    : draft.specialty
      ? specialtyWorkflowMap[draft.specialty]
      : "resume-tailor";

  const handleRetailorFromMaster = async (): Promise<void> => {
    if (!masterMd.trim()) return;
    const res = await workflowState.run(targetWorkflow, {
      activeResumeMarkdown: masterMd,
      jobDescriptionText: isTailored ? jdText : undefined,
      targetRole: draft.targetRole || undefined,
      targetCompany: draft.company || undefined,
      targetCountryOrMarket: draft.targetCountryOrMarket || career.identity.targetCountry || undefined,
      userInstructions:
        "Update this version using the latest Master CV facts while preserving role-specific focus and never fabricating experience.",
    });
    if (res?.ok && res.output.markdown.trim()) {
      setProposedMd(res.output.markdown);
    }
  };

  const handleApplySync = async (): Promise<void> => {
    if (!proposedMd.trim()) return;
    const now = Date.now();
    const updatedDraftBase = updateResumeVersionWithHistory(
      draft,
      proposedMd,
      `Synced from Master CV (${formatShortDate(masterUpdatedAt)})`,
    );
    const updatedDraft: MasterCVDraft = {
      ...updatedDraftBase,
      sourceVersionId: draft.sourceVersionId ?? "master",
      sourceVersionUpdatedAt: masterUpdatedAt,
      lastSyncedFromMasterAt: now,
      jobDescription: jdText.trim() || draft.jobDescription,
    };
    const nextDrafts = career.cvDrafts.map((d) => (d.id === draft.id ? updatedDraft : d));
    const ok = await onSaveCareer(
      { ...career, cvDrafts: nextDrafts },
      `Synced "${draft.name}" from Master CV`,
    );
    if (ok === false) return;
    setProposedMd("");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-bg-app/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-master-title"
    >
      <div className="flex items-center justify-between border-b border-line-subtle bg-bg-elevated px-5 py-3.5">
        <div className="flex items-center gap-3">
          <RefreshCw size={18} className="text-accent-text" aria-hidden="true" />
          <div>
            <h2 id="sync-master-title" className="font-title2 font-semibold text-ink-primary">
              Sync from Master CV — {draft.name}
            </h2>
            <p className="font-caption1 text-ink-secondary">
              Review changes carefully before updating this tailored draft. Your previous draft is preserved in version history.
            </p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close sync modal">
          <X size={16} />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {workflowState.pendingConsent && (
            <Notice
              tone="warning"
              compact
              title="External AI consent required"
              message="Re-tailoring sends your updated Master CV and job description to your configured AI provider."
              action={
                <div className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={workflowState.approveOnce}>
                    Approve once
                  </Button>
                  <Button variant="secondary" size="sm" onClick={workflowState.alwaysAllow}>
                    Always allow
                  </Button>
                  <Button variant="ghost" size="sm" onClick={workflowState.dismissConsent}>
                    Cancel
                  </Button>
                </div>
              }
            />
          )}

          {isTailored && (
            <Textarea
              label="Target job description"
              rows={4}
              value={jdText}
              onChange={(e) => setJdText(e.target.value)}
              placeholder="Job description used for tailoring…"
            />
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="primary"
              size="sm"
              loading={workflowState.running}
              disabled={!aiReady || !masterMd.trim() || workflowState.running || (isTailored && !jdText.trim())}
              onClick={() => void handleRetailorFromMaster()}
            >
              <Sparkles size={13} />
              <span>Re-tailor with latest Master CV</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!masterMd.trim() || workflowState.running}
              onClick={() => setProposedMd(masterMd)}
            >
              <span>Compare / pull raw Master CV</span>
            </Button>
            {workflowState.running && (
              <Button variant="ghost" size="sm" onClick={workflowState.cancel}>
                Cancel AI run
              </Button>
            )}
          </div>

          {!proposedMd ? (
            <Notice
              tone="info"
              compact
              message="Nothing in this tailored version will be changed until you preview the diff and click Apply synced draft."
            />
          ) : (
            <div className="space-y-4">
              <CareerDiffViewer
                before={draft.contentMarkdown}
                after={proposedMd}
                beforeLabel={`Current: ${draft.name}`}
                afterLabel="Proposed Synced Draft"
              />
              <Textarea
                label="Edit proposed synced draft before applying (optional)"
                rows={10}
                value={proposedMd}
                onChange={(e) => setProposedMd(e.target.value)}
                className="font-mono font-caption1"
              />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
                  Keep current version
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={saving}
                  onClick={() => void handleApplySync()}
                >
                  Apply synced draft
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
