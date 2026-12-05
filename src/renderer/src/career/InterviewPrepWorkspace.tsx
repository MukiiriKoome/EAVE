import { useState } from "react";
import { composeMasterResumeMarkdown, createCareerId, isCareerProfile, type CareerProfileUnion } from "@shared/career";
import { formatShortDate } from "./careerUiHelpers";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { ICON_STROKE, Zap, Sparkles, Loader2, X } from "../components/icons";
import { Combobox } from "../components/Combobox";
import { Button, Card, Input, Textarea, EmptyState, Notice } from "../components/ui";
import { WorkflowOutputCard } from "./careerUiHelpers";
import { semanticClasses } from "../lib/tokens";

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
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
      userInstructions?: string;
    }) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
}

export function InterviewPrepWorkspace({
  career,
  settings,
  onSaveCareer,
  onLoadIntoSessionContext,
  onOpenAiSettings,
  workflowState,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);

  // For v2, use cvDrafts instead of resumeVersions
  const masterVersions = isV1
    ? career.resumeVersions.filter((v) => v.kind === "master" && v.status !== "archived")
    : career.cvDrafts.filter((v) => v.kind === "master" && v.status !== "archived");

  const [targetRole, setTargetRole] = useState(
    career.targetRoles[0] || career.identity.headline || "",
  );
  const [company, setCompany] = useState(career.jobAnalyses[0]?.company || "");
  const [jdText, setJdText] = useState(career.jobAnalyses[0]?.rawText || "");
  const [focusAreas, setFocusAreas] = useState<string[]>([]);
  const [focusAreaInput, setFocusAreaInput] = useState("");

  const masterMd = masterVersions[0]?.contentMarkdown || composeMasterResumeMarkdown(career);

  const savedPreps = career.materials.filter((m) => m.kind === "interview-prep");

  const handleRemoveFocusArea = (area: string): void => {
    setFocusAreas(focusAreas.filter((a) => a !== area));
  };

  const handleFocusAreaAdd = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed && !focusAreas.includes(trimmed)) {
      setFocusAreas([...focusAreas, trimmed]);
      setFocusAreaInput("");
    }
  };

  const handleSavePrep = async (markdown: string): Promise<void> => {
    const now = Date.now();
    await onSaveCareer(
      {
        ...career,
        materials: [
          {
            id: createCareerId("mat"),
            kind: "interview-prep" as const,
            title: `Interview Prep — ${targetRole || "Role"}${company ? ` @ ${company}` : ""}`,
            targetRole: targetRole.trim(),
            company: company.trim(),
            countryOrMarket: career.identity.targetCountry,
            contentMarkdown: markdown,
            workflowId: "interview-prep-generator",
            createdAt: now,
            updatedAt: now,
          },
          ...career.materials,
        ].slice(0, 40),
      },
      "Saved interview prep pack",
    );
  };

  const handleGenerate = async (): Promise<void> => {
    if (!masterMd.trim() || workflowState.running) return;
    await workflowState.run("interview-prep-generator", {
      activeResumeMarkdown: masterMd,
      jobDescriptionText: jdText,
      targetRole,
      targetCompany: company,
      targetCountryOrMarket: career.identity.targetCountry,
      userInstructions: focusAreas.join(", "),
    });
  };

  const hasOutput = workflowState.result?.ok === true && typeof workflowState.result.output?.markdown === "string";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="space-y-1">
        <h2 className={`${semanticClasses.type.title2} ${semanticClasses.text.primary}`}>
          Interview Preparation
        </h2>
        <p className={`${semanticClasses.type.callout} ${semanticClasses.text.secondary}`}>
          Generate STAR stories and practice questions from your verified experience.
        </p>
      </div>

      {/* Two-pane layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left Pane: Configuration Form */}
        <Card className="p-5 space-y-5 h-full">
          <div className="space-y-1">
            <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
              Configure Generation
            </h3>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Fill in details to tailor the interview prep to your target role.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Target role"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="Staff Backend Engineer"
            />
            <Input
              label="Company (optional)"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Stripe"
            />
          </div>

          <div className="space-y-2">
            <label className="block font-caption2 font-medium text-ink-secondary mb-1">
              Focus areas / competencies
            </label>
            <Combobox
              value={focusAreaInput}
              onChange={handleFocusAreaAdd}
              options={[
                { value: "distributed-systems", label: "Distributed systems" },
                { value: "incident-leadership", label: "Incident leadership" },
                { value: "behavioural", label: "Behavioural" },
                { value: "system-design", label: "System design" },
                { value: "mentoring-coaching", label: "Mentoring & coaching" },
                { value: "technical-strategy", label: "Technical strategy" },
                { value: "cross-functional", label: "Cross-functional collaboration" },
                { value: "performance-optimization", label: "Performance optimization" },
                { value: "security-compliance", label: "Security & compliance" },
                { value: "cloud-architecture", label: "Cloud architecture" },
              ]}
              placeholder="Type to add (Enter to confirm)"
              allowCustom
              ariaLabel="Focus areas"
            />
            {focusAreas.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {focusAreas.map((area) => (
                  <span
                    key={area}
                    className="inline-flex items-center gap-1 rounded-full border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary"
                  >
                    <span>{area}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${area}`}
                      className="p-0.5 rounded-full text-ink-muted hover:text-state-error hover:bg-state-error/10 transition-colors"
                      onClick={() => handleRemoveFocusArea(area)}
                    >
                      <X size={10} strokeWidth={2} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <Textarea
            label="Job description (optional)"
            rows={4}
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="Paste job description to tailor stories to specific requirements…"
          />

          <div className="flex justify-end pt-2">
            <Button
              variant="primary"
              size="md"
              loading={workflowState.running}
              disabled={!masterMd.trim() || workflowState.running}
              onClick={handleGenerate}
            >
              {workflowState.running ? (
                <Loader2 size={16} strokeWidth={2} className="animate-spin" />
              ) : (
                <Zap size={16} strokeWidth={ICON_STROKE} />
              )}
              <span>Generate stories</span>
            </Button>
          </div>

          {!masterMd.trim() && (
            <Notice tone="warning" compact title="No Master CV found" message="Create a Master CV in the Profile tab before generating interview prep." />
          )}
        </Card>

        {/* Right Pane: Generated Output */}
        <div className="flex flex-col h-full min-h-0">
          {hasOutput ? (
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
              extraActions={(md) => (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      onLoadIntoSessionContext(
                        `Interviewing for ${targetRole || "Role"}${company ? ` at ${company}` : ""}`,
                        md.slice(0, 1_800),
                      );
                      feedback.toast("Loaded interview talking points into Session Context", {
                        tone: "success",
                      });
                    }}
                  >
                    Load into live context
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => void handleSavePrep(md)}>
                    Save prep pack
                  </Button>
                </>
              )}
            />
          ) : (
            <Card className="flex-1 flex flex-col" variant="borderless">
              <EmptyState
                icon={<Sparkles size={32} strokeWidth={ICON_STROKE} className="text-accent-text" />}
                title="No interview prep generated yet"
                description="Configure the options on the left and click Generate stories to create STAR stories and practice questions tailored to your target role."
              />
            </Card>
          )}

          {savedPreps.length > 0 && (
            <Card variant="borderless" className="p-4 space-y-2.5 mt-4 flex-shrink-0">
              <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                Saved Interview Prep Packs ({savedPreps.length})
              </h4>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {savedPreps.map((prep) => (
                  <div
                    key={prep.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary} truncate`}>
                        {prep.title}
                      </div>
                      <div className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                        Saved {formatShortDate(prep.createdAt)}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        onLoadIntoSessionContext(
                          `Interview: ${prep.targetRole || "Role"}${prep.company ? ` @ ${prep.company}` : ""}`,
                          prep.contentMarkdown.slice(0, 1_800),
                        );
                        feedback.toast("Loaded saved prep into Live Session Context", {
                          tone: "success",
                        });
                      }}
                    >
                      Activate
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
