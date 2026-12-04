import { useState } from "react";
import { composeMasterResumeMarkdown, createCareerId, type CareerProfile } from "@shared/career";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { ICON_STROKE, Sparkles } from "../components/icons";
import { Button, Card, Input, Textarea } from "../components/ui";
import { formatShortDate, WorkflowOutputCard } from "./careerUiHelpers";

interface Props {
  career: CareerProfile;
  settings: RendererSettings;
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
  const [targetRole, setTargetRole] = useState(
    career.targetRoles[0] || career.identity.headline || "",
  );
  const [company, setCompany] = useState(career.jobAnalyses[0]?.company || "");
  const [jdText, setJdText] = useState(career.jobAnalyses[0]?.rawText || "");
  const [focusAreas, setFocusAreas] = useState("");

  const masterMd =
    career.resumeVersions.find((v) => v.kind === "master" && v.status !== "archived")
      ?.contentMarkdown || composeMasterResumeMarkdown(career);

  const savedPreps = career.materials.filter((m) => m.kind === "interview-prep");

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

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div>
          <h3 className="text-[13.5px] font-semibold text-ink-primary">
            Interview Preparation &amp; STAR Stories
          </h3>
          <p className="text-[12px] text-ink-secondary">
            Build STAR stories strictly from your confirmed Career Profile experience and send talking points to Live Session Context when you are ready for your interview call.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            placeholder="Target role (e.g. Staff Backend Engineer)"
          />
          <Input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Company / Interview panel focus"
          />
        </div>

        <Input
          value={focusAreas}
          onChange={(e) => setFocusAreas(e.target.value)}
          placeholder="Competencies or rounds to emphasize (e.g. distributed systems, incident leadership, behavioural)…"
        />

        <Textarea
          rows={4}
          value={jdText}
          onChange={(e) => setJdText(e.target.value)}
          placeholder="Optional job description…"
        />

        <div className="flex justify-end">
          <Button
            variant="primary"
            size="sm"
            loading={workflowState.running}
            onClick={() =>
              void workflowState.run("interview-prep-generator", {
                activeResumeMarkdown: masterMd,
                jobDescriptionText: jdText,
                targetRole,
                targetCompany: company,
                targetCountryOrMarket: career.identity.targetCountry,
                userInstructions: focusAreas,
              })
            }
          >
            <Sparkles size={13} strokeWidth={ICON_STROKE} />
            <span>Generate STAR Stories &amp; Practice Questions</span>
          </Button>
        </div>
      </Card>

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
              Load into Live Session Context
            </Button>
            <Button variant="primary" size="sm" onClick={() => void handleSavePrep(md)}>
              Save Prep Pack
            </Button>
          </>
        )}
      />

      {savedPreps.length > 0 && (
        <Card className="p-4 space-y-2.5">
          <h4 className="text-[13px] font-semibold text-ink-primary">
            Saved Interview Prep Packs ({savedPreps.length})
          </h4>
          {savedPreps.map((prep) => (
            <div
              key={prep.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 text-[12px]"
            >
              <div>
                <div className="font-medium text-ink-primary">{prep.title}</div>
                <div className="text-[11px] text-ink-muted">
                  Saved {formatShortDate(prep.createdAt)}
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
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
                Activate for Session
              </Button>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
