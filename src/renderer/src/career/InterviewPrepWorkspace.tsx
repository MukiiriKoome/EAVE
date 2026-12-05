import { useEffect, useMemo, useState } from "react";
import {
  composeMasterResumeMarkdown,
  createCareerId,
  isCareerProfile,
  type CareerProfileUnion,
  type ResumeVersionKind,
} from "@shared/career";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { ICON_STROKE, Zap, Sparkles, Loader2, RefreshCw, X } from "../components/icons";
import { Combobox } from "../components/Combobox";
import { Button, Card, Input, Textarea, EmptyState, Notice } from "../components/ui";
import { formatShortDate, WorkflowOutputCard } from "./careerUiHelpers";
import { semanticClasses } from "../lib/tokens";

export interface ActivePrepSnapshot {
  sourceCvVersionId: string;
  sourceCvName: string;
  sourceCvKind: ResumeVersionKind;
  sourceCvUpdatedAt: number;
  sourceCvSnapshot: string;
  jobDescriptionSnapshot: string;
  targetRole: string;
  company: string;
  startedAt: number;
}

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  selectedCvVersionId?: string;
  onSelectCvVersionId?: (versionId: string) => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
  onLoadIntoSessionContext: (
    focus: string,
    instructions: string,
    lineage?: { sourceCvVersionId?: string; sourceCvName?: string; sourcePrepId?: string },
  ) => void;
  onOpenAiSettings: () => void;
  onGoToLiveSession?: () => void;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (
      workflowId: CareerWorkflowId,
      opts: {
        activeResumeMarkdown?: string;
        jobDescriptionText?: string;
        targetRole?: string;
        targetCompany?: string;
        targetCountryOrMarket?: string;
        userInstructions?: string;
      },
    ) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
}

export function InterviewPrepWorkspace({
  career,
  settings,
  selectedCvVersionId,
  onSelectCvVersionId,
  onSaveCareer,
  onLoadIntoSessionContext,
  onOpenAiSettings,
  onGoToLiveSession,
  workflowState,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);
  const drafts = useMemo(
    () =>
      (isV1 ? career.resumeVersions : career.cvDrafts).filter(
        (v) => v.status !== "archived",
      ),
    [career, isV1],
  );
  const masterDraft = drafts.find((v) => v.kind === "master");

  const versionOptions = useMemo(() => {
    const opts: Array<{
      id: string;
      name: string;
      kind: ResumeVersionKind;
      updatedAt: number;
      targetRole: string;
      company: string;
      jobDescription: string;
      markdown: string;
    }> = [];

    const composedMaster = masterDraft?.contentMarkdown?.trim()
      ? masterDraft.contentMarkdown
      : composeMasterResumeMarkdown(career);
    opts.push({
      id: masterDraft?.id ?? "master",
      name: masterDraft?.name || "Master CV",
      kind: "master",
      updatedAt: masterDraft?.updatedAt ?? career.updatedAt,
      targetRole: masterDraft?.targetRole || career.targetRoles[0] || career.identity.headline || "",
      company: "",
      jobDescription: "",
      markdown: composedMaster,
    });

    for (const v of drafts) {
      if (v.kind === "master") continue;
      opts.push({
        id: v.id,
        name: v.name,
        kind: v.kind,
        updatedAt: v.updatedAt,
        targetRole: v.targetRole,
        company: v.company,
        jobDescription: v.jobDescription || "",
        markdown: v.contentMarkdown,
      });
    }
    return opts;
  }, [career, drafts, masterDraft]);

  const [localVersionId, setLocalVersionId] = useState<string>(
    selectedCvVersionId || versionOptions[0]?.id || "master",
  );
  useEffect(() => {
    if (selectedCvVersionId && versionOptions.some((o) => o.id === selectedCvVersionId)) {
      setLocalVersionId(selectedCvVersionId);
    }
  }, [selectedCvVersionId, versionOptions]);

  const selectedVersion =
    versionOptions.find((o) => o.id === localVersionId) ?? versionOptions[0];

  const [targetRole, setTargetRole] = useState(
    selectedVersion?.targetRole || career.targetRoles[0] || career.identity.headline || "",
  );
  const [company, setCompany] = useState(
    selectedVersion?.company || career.jobAnalyses[0]?.company || "",
  );
  const [jdText, setJdText] = useState(
    selectedVersion?.jobDescription || career.jobAnalyses[0]?.rawText || "",
  );
  const [focusAreas, setFocusAreas] = useState<string[]>([]);
  const [focusAreaInput, setFocusAreaInput] = useState("");
  const [activeSnapshot, setActiveSnapshot] = useState<ActivePrepSnapshot | null>(null);

  const handleVersionSelect = (nextId: string): void => {
    setLocalVersionId(nextId);
    onSelectCvVersionId?.(nextId);
    const chosen = versionOptions.find((o) => o.id === nextId);
    if (chosen) {
      if (chosen.targetRole) setTargetRole(chosen.targetRole);
      if (chosen.company) setCompany(chosen.company);
      if (chosen.jobDescription) setJdText(chosen.jobDescription);
    }
  };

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
    const snap = activeSnapshot ?? {
      sourceCvVersionId: selectedVersion?.id || "master",
      sourceCvName: selectedVersion?.name || "Master CV",
      sourceCvKind: selectedVersion?.kind || ("master" as const),
      sourceCvUpdatedAt: selectedVersion?.updatedAt || career.updatedAt,
      sourceCvSnapshot: selectedVersion?.markdown || "",
      jobDescriptionSnapshot: jdText,
      targetRole: targetRole.trim(),
      company: company.trim(),
      startedAt: now,
    };
    const nextMaterial = {
      id: createCareerId("mat"),
      kind: "interview-prep" as const,
      title: `Interview Prep — ${snap.targetRole || "Role"}${snap.company ? ` @ ${snap.company}` : ""}`,
      targetRole: snap.targetRole,
      company: snap.company,
      countryOrMarket: career.identity.targetCountry,
      contentMarkdown: markdown,
      workflowId: "interview-prep-generator",
      sourceCvVersionId: snap.sourceCvVersionId,
      sourceCvName: snap.sourceCvName,
      sourceCvKind: snap.sourceCvKind,
      sourceCvUpdatedAt: snap.sourceCvUpdatedAt,
      sourceCvSnapshot: snap.sourceCvSnapshot,
      jobDescriptionSnapshot: snap.jobDescriptionSnapshot,
      createdAt: now,
      updatedAt: now,
    };
    await onSaveCareer(
      {
        ...career,
        materials: [nextMaterial, ...career.materials].slice(0, 40),
      },
      "Saved interview prep pack with source CV snapshot",
    );
  };

  const startNewPrepSessionWithCurrentVersion = async (): Promise<void> => {
    if (!selectedVersion || !selectedVersion.markdown.trim() || workflowState.running) return;
    const snapshot: ActivePrepSnapshot = {
      sourceCvVersionId: selectedVersion.id,
      sourceCvName: selectedVersion.name,
      sourceCvKind: selectedVersion.kind,
      sourceCvUpdatedAt: selectedVersion.updatedAt,
      sourceCvSnapshot: selectedVersion.markdown,
      jobDescriptionSnapshot: jdText,
      targetRole: targetRole.trim(),
      company: company.trim(),
      startedAt: Date.now(),
    };
    setActiveSnapshot(snapshot);
    await workflowState.run("interview-prep-generator", {
      activeResumeMarkdown: snapshot.sourceCvSnapshot,
      jobDescriptionText: snapshot.jobDescriptionSnapshot,
      targetRole: snapshot.targetRole,
      targetCompany: snapshot.company,
      targetCountryOrMarket: career.identity.targetCountry,
      userInstructions: focusAreas.join(", "),
    });
  };

  const hasOutput = workflowState.result?.ok === true && typeof workflowState.result.output?.markdown === "string";

  // Check if current source CV changed AFTER the active snapshot was captured (without mutating snapshot)
  const snapshotSourceCurrent = activeSnapshot
    ? versionOptions.find((v) => v.id === activeSnapshot.sourceCvVersionId)
    : null;
  const sourceEditedSinceSnapshot = Boolean(
    activeSnapshot &&
      snapshotSourceCurrent &&
      (snapshotSourceCurrent.updatedAt > activeSnapshot.sourceCvUpdatedAt ||
        snapshotSourceCurrent.markdown !== activeSnapshot.sourceCvSnapshot),
  );

  return (
    <div className="space-y-5">
      {/* Two-pane layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left Pane: Configuration Form */}
        <Card className="p-5 space-y-5 h-full">
          <div className="space-y-1">
            <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
              Configure Preparation Session
            </h3>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Select the CV version informing this session. Starting prep captures a stable snapshot so later CV edits won&apos;t alter active talking points.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="prep-cv-version-select"
              className="block font-caption2 font-medium text-ink-secondary"
            >
              CV version for this session
            </label>
            <select
              id="prep-cv-version-select"
              aria-label="Select CV version for interview preparation"
              value={selectedVersion?.id ?? "master"}
              onChange={(e) => handleVersionSelect(e.target.value)}
              className="h-[36px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 font-body text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
            >
              {versionOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.kind === "master"
                    ? `${opt.name} (Master)`
                    : `${opt.name} (${opt.kind === "tailored" ? "Tailored" : "Specialized"})`}
                </option>
              ))}
            </select>
            {selectedVersion && (
              <p className="font-caption2 text-ink-muted">
                Using <span className="text-ink-primary font-medium">{selectedVersion.name}</span>{" "}
                ({selectedVersion.kind === "master" ? "Master CV" : `${selectedVersion.kind} version`}, updated{" "}
                {formatShortDate(selectedVersion.updatedAt)})
              </p>
            )}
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
              disabled={!selectedVersion?.markdown.trim() || workflowState.running}
              onClick={() => void startNewPrepSessionWithCurrentVersion()}
            >
              {workflowState.running ? (
                <Loader2 size={16} strokeWidth={2} className="animate-spin" />
              ) : (
                <Zap size={16} strokeWidth={ICON_STROKE} />
              )}
              <span>Generate stories</span>
            </Button>
          </div>

          {!selectedVersion?.markdown.trim() && (
            <Notice
              tone="warning"
              compact
              title="No CV content found"
              message="Import or author your Master CV in CV Studio before generating interview prep."
            />
          )}
        </Card>

        {/* Right Pane: Generated Output & Snapshot Status */}
        <div className="flex flex-col h-full min-h-0 space-y-3">
          {activeSnapshot && (
            <div className="rounded-lg border border-line-subtle bg-bg-subtle px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="font-caption1 text-ink-secondary">
                Session snapshot: <span className="font-medium text-ink-primary">{activeSnapshot.sourceCvName}</span>{" "}
                ({activeSnapshot.sourceCvKind === "master" ? "Master CV" : `${activeSnapshot.sourceCvKind} CV`}) · captured{" "}
                {formatShortDate(activeSnapshot.startedAt)}
              </div>
              {sourceEditedSinceSnapshot && (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => void startNewPrepSessionWithCurrentVersion()}
                  disabled={workflowState.running}
                >
                  <RefreshCw size={12} />
                  <span>Start new prep with updated CV</span>
                </Button>
              )}
            </div>
          )}

          {sourceEditedSinceSnapshot && (
            <Notice
              tone="info"
              compact
              message="Your source CV was edited after this preparation snapshot started. Active prep notes remain pinned to the original snapshot until you explicitly start a new session."
            />
          )}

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
                      const snap = activeSnapshot ?? {
                        sourceCvVersionId: selectedVersion?.id || "master",
                        sourceCvName: selectedVersion?.name || "Master CV",
                        targetRole,
                        company,
                      };
                      onLoadIntoSessionContext(
                        `Interviewing for ${snap.targetRole || "Role"}${snap.company ? ` at ${snap.company}` : ""}`,
                        md.slice(0, 1_800),
                        {
                          sourceCvVersionId: snap.sourceCvVersionId,
                          sourceCvName: snap.sourceCvName,
                        },
                      );
                      feedback.toast(`Loaded prep + "${snap.sourceCvName}" into Live Session Context`, {
                        tone: "success",
                      });
                    }}
                  >
                    Load into live context
                  </Button>
                  {onGoToLiveSession && (
                    <Button variant="ghost" size="sm" onClick={onGoToLiveSession}>
                      Open Live session
                    </Button>
                  )}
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
                description="Choose a CV version on the left and click Generate stories to create STAR stories and practice questions anchored to a stable CV snapshot."
              />
            </Card>
          )}

          {savedPreps.length > 0 && (
            <Card variant="borderless" className="p-4 space-y-2.5 flex-shrink-0">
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
                        {prep.sourceCvName ? `From ${prep.sourceCvName} · ` : ""}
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
                          {
                            sourceCvVersionId: prep.sourceCvVersionId,
                            sourceCvName: prep.sourceCvName,
                            sourcePrepId: prep.id,
                          },
                        );
                        feedback.toast(
                          `Activated "${prep.title}"${prep.sourceCvName ? ` (${prep.sourceCvName})` : ""} for Live Interview`,
                          { tone: "success" },
                        );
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
