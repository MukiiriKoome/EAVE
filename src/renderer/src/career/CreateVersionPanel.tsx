import { useEffect, useRef, useState } from "react";
import {
  Briefcase,
  Code2,
  GraduationCap,
  ICON_STROKE,
  Palette,
  Plus,
  Target,
  Users,
  Zap,
  X,
} from "../components/icons";
import { Button, Card, Input, Notice, Textarea, Tabs } from "../components/ui";
import type { CareerProfileUnion } from "@shared/career";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import { createResumeVersion, ResumeSpecialtyKind, isMasterProfile } from "@shared/career";

interface CreateVersionPanelProps {
  career: CareerProfileUnion;
  masterMd: string;
  isOpen: boolean;
  saving?: boolean;
  onClose: () => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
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

const SPECIALTY_TRACKS: Array<{ key: ResumeSpecialtyKind; label: string; icon: typeof Code2; workflowId: CareerWorkflowId; description: string }> = [
  { key: "tech", label: "Technical", icon: Code2, workflowId: "tech-resume-optimizer", description: "Emphasize engineering depth, architecture, and technical leadership" },
  { key: "executive", label: "Executive", icon: Users, workflowId: "executive-resume-writer", description: "Focus on strategic impact, P&L, and organizational leadership" },
  { key: "academic", label: "Academic", icon: GraduationCap, workflowId: "academic-cv-builder", description: "Publications, grants, teaching, and research emphasis" },
  { key: "creative", label: "Creative", icon: Palette, workflowId: "creative-portfolio-resume", description: "Portfolio-forward with project showcases and design thinking" },
  { key: "career-changer", label: "Career Pivot", icon: Target, workflowId: "career-changer-translator", description: "Translate transferable skills for industry/role transitions" },
];

export function CreateVersionPanel({
  career,
  masterMd,
  isOpen,
  saving = false,
  onClose,
  onSaveCareer,
  workflowState,
  aiReady,
}: CreateVersionPanelProps): JSX.Element | null {
  const [tab, setTab] = useState<"tailored" | "specialized">("tailored");
  const [jdText, setJdText] = useState("");
  const [targetRole, setTargetRole] = useState(career.targetRoles[0] || career.identity.headline || "");
  const [targetCompany, setTargetCompany] = useState("");
  const [targetCountry, setTargetCountry] = useState(career.identity.targetCountry || "");
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    setTab("tailored");
    setJdText("");
    setTargetCompany("");
    setTargetRole(career.targetRoles[0] || career.identity.headline || "");
    setTargetCountry(career.identity.targetCountry || "");
  }, [isOpen, career.targetRoles, career.identity.headline, career.identity.targetCountry]);

  if (!isOpen) return null;

  const cvDrafts = isMasterProfile(career) ? career.cvDrafts : undefined;
  const masterDraft = cvDrafts?.find((v) => v.kind === "master" && v.status !== "archived");

  const handleCreateTailored = async () => {
    if (!jdText.trim() || !masterMd.trim() || submittingRef.current || saving) return;
    submittingRef.current = true;
    try {
      const result = await workflowState.run("resume-tailor", {
        activeResumeMarkdown: masterMd,
        jobDescriptionText: jdText,
        targetRole,
        targetCompany,
        targetCountryOrMarket: targetCountry.trim() || undefined,
      });
      if (result?.ok) {
        const versionName = targetCompany.trim()
          ? `${targetRole || "Tailored"} — ${targetCompany.trim()}`
          : `Tailored: ${targetRole || "Role"}`;
        const now = Date.now();
        const nextVersion = createResumeVersion(
          {
            name: versionName,
            kind: "tailored",
            targetRole,
            company: targetCompany.trim(),
            jobAnalysisId: career.jobAnalyses[0]?.id,
            sourceVersionId: masterDraft?.id ?? "master",
            sourceVersionUpdatedAt: masterDraft?.updatedAt ?? career.updatedAt,
            jobDescription: jdText.trim(),
            targetCountryOrMarket: targetCountry.trim(),
            status: "draft",
            reviewStatus: "unreviewed",
            contentMarkdown: result.output.markdown,
            note: `Tailored from verified Career records for ${targetRole || "target role"}`,
          },
          now,
        );
        nextVersion.lastSyncedFromMasterAt = now;
        const ok = await onSaveCareer(
          { ...career, cvDrafts: [nextVersion, ...(cvDrafts || [])] } as CareerProfileUnion,
          `Created tailored version "${nextVersion.name}"`,
        );
        if (ok !== false) {
          onClose();
        }
      }
    } finally {
      submittingRef.current = false;
    }
  };

  const handleCreateSpecialized = async (specialty: ResumeSpecialtyKind, workflowId: CareerWorkflowId) => {
    if (!masterMd.trim() || submittingRef.current || saving) return;
    submittingRef.current = true;
    try {
      const result = await workflowState.run(workflowId, {
        activeResumeMarkdown: masterMd,
        targetRole: targetRole || undefined,
        targetCompany: targetCompany || undefined,
        targetCountryOrMarket: targetCountry.trim() || undefined,
      });
      if (result?.ok) {
        const specialtyLabels: Record<ResumeSpecialtyKind, string> = {
          tech: "Technical",
          executive: "Executive",
          academic: "Academic",
          creative: "Creative",
          "career-changer": "Career Pivot",
        };
        const now = Date.now();
        const nextVersion = createResumeVersion(
          {
            name: `${specialtyLabels[specialty]}: ${targetRole || "General"}`,
            kind: "specialized",
            specialty,
            targetRole,
            company: targetCompany.trim(),
            sourceVersionId: masterDraft?.id ?? "master",
            sourceVersionUpdatedAt: masterDraft?.updatedAt ?? career.updatedAt,
            targetCountryOrMarket: targetCountry.trim(),
            status: "draft",
            reviewStatus: "unreviewed",
            contentMarkdown: result.output.markdown,
            note: `${specialtyLabels[specialty]} track version from Master CV`,
          },
          now,
        );
        nextVersion.lastSyncedFromMasterAt = now;
        const ok = await onSaveCareer(
          { ...career, cvDrafts: [nextVersion, ...(cvDrafts || [])] } as CareerProfileUnion,
          `Created ${specialtyLabels[specialty]} version`,
        );
        if (ok !== false) {
          onClose();
        }
      }
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg-app/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="create-version-title">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-line-subtle bg-bg-elevated p-4">
        <div className="flex items-center gap-3">
          <Plus size={24} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
          <div>
            <h2 id="create-version-title" className="font-title2 font-semibold text-ink-primary">Create New Version</h2>
            <p className="font-caption1 text-ink-secondary">Generate independent tailored or specialized resume versions from your Master CV</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X size={16} strokeWidth={ICON_STROKE} />
        </Button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-2xl space-y-6">
          {workflowState.pendingConsent && (
            <Notice
              tone="warning"
              compact
              title="External AI consent required"
              message="Generating a tailored CV version sends your verified Career records and job description to your configured AI provider."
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
          )}

          {/* Tab Navigation */}
          <Tabs<"tailored" | "specialized">
            ariaLabel="Version type"
            value={tab}
            onChange={setTab}
            items={[
              { id: "tailored", label: "Tailored for a Job" },
              { id: "specialized", label: "Specialized Track" },
            ]}
            className="mb-4"
          />

          {tab === "tailored" && (
            <Card variant="borderless" className="space-y-4">
              <div className="flex items-center gap-2">
                <Briefcase size={16} strokeWidth={ICON_STROKE} className="text-ink-muted" aria-hidden="true" />
                <span className="font-body-strong text-ink-primary">Tailored for a Specific Job</span>
                <span className="font-caption2 text-ink-muted ml-auto">AI-powered</span>
              </div>
              <p className="font-caption1 text-ink-secondary">Paste a job description to generate a tailored resume that matches its requirements.</p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                placeholder="Kenya, Remote, UK, US"
              />
              <Textarea
                label="Job Description"
                rows={6}
                value={jdText}
                onChange={e => setJdText(e.target.value)}
                placeholder="Paste the full job description to tailor your resume against its requirements..."
              />
              <div className="flex justify-end pt-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={workflowState.running || saving}
                  disabled={!jdText.trim() || !masterMd.trim() || workflowState.running || saving || !aiReady}
                  onClick={handleCreateTailored}
                >
                  <Zap size={13} strokeWidth={ICON_STROKE} />
                  <span>Generate Tailored Version</span>
                </Button>
              </div>
            </Card>
          )}

          {tab === "specialized" && (
            <Card variant="borderless" className="space-y-4">
              <div className="flex items-center gap-2">
                <Code2 size={16} strokeWidth={ICON_STROKE} className="text-ink-muted" aria-hidden="true" />
                <span className="font-body-strong text-ink-primary">Specialized Resume Tracks</span>
                <span className="font-caption2 text-ink-muted ml-auto">AI-powered</span>
              </div>
              <p className="font-caption1 text-ink-secondary">Create domain-specific versions emphasizing relevant skills and experience patterns.</p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {SPECIALTY_TRACKS.map(track => (
                  <Card key={track.key} variant="subtle" className="p-4 space-y-3 hover:border-line-strong transition-colors">
                    <div className="flex items-start gap-3">
                      <div className="shrink-0 p-2 rounded-lg bg-accent-tint text-accent-text">
                        <track.icon size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="font-body-strong text-ink-primary">{track.label}</h4>
                        <p className="font-caption1 text-ink-secondary mt-0.5">{track.description}</p>
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      loading={workflowState.running || saving}
                      disabled={!masterMd.trim() || workflowState.running || saving || !aiReady}
                      onClick={() => handleCreateSpecialized(track.key, track.workflowId)}
                    >
                      <Zap size={12} strokeWidth={ICON_STROKE} />
                      <span>Create {track.label} Version</span>
                    </Button>
                  </Card>
                ))}
              </div>
            </Card>
          )}

          {/* Common target fields for specialized */}
          {tab === "specialized" && (
            <Card variant="subtle" className="p-4 space-y-3">
              <h4 className="font-body-strong text-ink-primary">Optional Context</h4>
              <p className="font-caption1 text-ink-secondary">Provide context to help AI tailor the specialized version.</p>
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
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}