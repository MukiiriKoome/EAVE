import { useState } from "react";
import {
  reviewCareerMemorySuggestion,
  type CareerProfile,
} from "@shared/career";
import type { PersonaId } from "@shared/types";
import { PERSONA_LABELS } from "../lib/readiness";
import { Check, ICON_STROKE, Trash2, X } from "../components/icons";
import { Button, Card, Dialog, Input, Notice, Select, StatusPill, Switch } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";

const MODE_LIST: PersonaId[] = ["interview", "coding", "meeting", "sales", "custom", "lecture"];

interface Props {
  career: CareerProfile;
  saving: boolean;
  onSaveCareer: (next: CareerProfile, toastMsg?: string) => Promise<void>;
  onResetCareer: () => Promise<void>;
}

export function CareerMemoryPanel({
  career,
  saving,
  onSaveCareer,
  onResetCareer,
}: Props): JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [resetOpen, setResetOpen] = useState(false);

  const handleReview = async (
    id: string,
    decision: "approve" | "reject",
    opts?: { editedContent?: string; isEstimate?: boolean; replaceConflict?: boolean },
  ): Promise<void> => {
    const next = reviewCareerMemorySuggestion(career, id, decision, opts);
    await onSaveCareer(
      next,
      decision === "approve" ? "Approved into Career Memory" : "Suggestion dismissed",
    );
    setEditingId(null);
    setEditText("");
  };

  return (
    <div className="space-y-4">
      {/* Live AI Injection & External Consent Settings */}
      <Card className="p-4 space-y-3.5">
        <div>
          <h3 className="text-[13.5px] font-semibold text-ink-primary">
            Career Memory Controls &amp; Conversation Injection
          </h3>
          <p className="text-[12px] text-ink-secondary">
            Only confirmed items with AI-context enabled reach live Eave conversations — unapproved AI suggestions never enter prompts, and Lecture mode is excluded by default.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-3">
          <div>
            <div className="text-[12.5px] font-medium text-ink-primary">
              Enable Career Memory in live Eave answers
            </div>
            <div className="text-[11.5px] text-ink-muted">
              Selectively injects relevant verified skills, achievements, and facts within the token budget.
            </div>
          </div>
          <Switch
            label="Enable Career Memory injection"
            checked={career.contextSettings.enabled}
            onChange={(val) =>
              void onSaveCareer({
                ...career,
                contextSettings: { ...career.contextSettings, enabled: val },
              })
            }
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-3">
          <div>
            <div className="text-[12.5px] font-medium text-ink-primary">
              Allow external AI provider workflows in Career Workspace
            </div>
            <div className="text-[11.5px] text-ink-muted">
              When off, Eave asks for explicit confirmation before sending Career records or job descriptions to external cloud AI providers.
            </div>
          </div>
          <Switch
            label="Allow external AI processing"
            checked={career.contextSettings.allowExternalAiProcessing}
            onChange={(val) =>
              void onSaveCareer({
                ...career,
                contextSettings: {
                  ...career.contextSettings,
                  allowExternalAiProcessing: val,
                },
              })
            }
          />
        </div>

        <div className="space-y-2 border-t border-line-subtle pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-primary">
              Allowed conversation modes
            </span>
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-ink-muted">Context budget cap:</span>
              <Select
                value={String(career.contextSettings.maxContextTokens)}
                onChange={(e) =>
                  void onSaveCareer({
                    ...career,
                    contextSettings: {
                      ...career.contextSettings,
                      maxContextTokens: Number(e.target.value) || 600,
                    },
                  })
                }
                options={[
                  ["300", "Compact (~300 tokens)"],
                  ["600", "Balanced (~600 tokens)"],
                  ["900", "Expanded (~900 tokens)"],
                  ["1200", "Rich (~1,200 tokens)"],
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {MODE_LIST.map((m) => {
              const active = career.contextSettings.allowedModes[m];
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    void onSaveCareer({
                      ...career,
                      contextSettings: {
                        ...career.contextSettings,
                        allowedModes: {
                          ...career.contextSettings.allowedModes,
                          [m]: !active,
                        },
                      },
                    })
                  }
                  className={`rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors ${
                    active
                      ? "border-accent bg-accent-tint text-accent-text"
                      : "border-line-subtle bg-bg-subtle text-ink-muted hover:text-ink-primary"
                  }`}
                >
                  {PERSONA_LABELS[m]}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Pending Suggestions Queue */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-semibold text-ink-primary">
            Pending Review Queue ({career.pendingSuggestions.length})
          </h3>
          <StatusPill tone="warning" dot={false}>
            Excluded from AI until approved
          </StatusPill>
        </div>

        {career.pendingSuggestions.length === 0 ? (
          <Notice
            tone="info"
            compact
            message="No pending suggestions. You can propose facts from completed live session answers or AI career workflows for review here."
          />
        ) : (
          <div className="space-y-2.5">
            {career.pendingSuggestions.map((s) => {
              const isEditing = editingId === s.id;
              return (
                <div
                  key={s.id}
                  className="rounded-xl border border-line bg-bg-subtle p-3 space-y-2 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink-primary">{s.title}</span>
                      <StatusPill tone="accent" dot={false}>
                        {s.category}
                      </StatusPill>
                      <span className="text-ink-muted">Source: {s.sourceLabel}</span>
                    </div>
                    <span className="text-[11px] text-ink-muted">
                      {formatShortDate(s.createdAt)}
                    </span>
                  </div>

                  {s.duplicateSummary && (
                    <Notice
                      tone="warning"
                      compact
                      message={`Possible duplicate of existing record: "${s.duplicateSummary}"`}
                    />
                  )}
                  {s.conflictSummary && (
                    <Notice
                      tone="warning"
                      compact
                      message={`Conflicts with existing record: "${s.conflictSummary}"`}
                    />
                  )}

                  {isEditing ? (
                    <Input
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      aria-label="Edit suggestion content"
                    />
                  ) : (
                    <p className="text-ink-secondary">{s.content}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {!isEditing && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingId(s.id);
                          setEditText(s.content);
                        }}
                      >
                        Edit
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleReview(s.id, "reject")}
                    >
                      <X size={12} strokeWidth={ICON_STROKE} />
                      <span>Reject</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void handleReview(s.id, "approve", {
                          editedContent: isEditing ? editText : undefined,
                          isEstimate: true,
                        })
                      }
                    >
                      Approve as Estimate
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        void handleReview(s.id, "approve", {
                          editedContent: isEditing ? editText : undefined,
                          isEstimate: false,
                          replaceConflict: Boolean(s.conflictWithId),
                        })
                      }
                    >
                      <Check size={12} strokeWidth={2} />
                      <span>Approve Fact</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Confirmed Career Facts & Achievements Provenance Table */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-semibold text-ink-primary">
              Confirmed Career Memory &amp; Provenance ({career.careerFacts.length + career.achievements.length})
            </h3>
            <p className="text-[12px] text-ink-secondary">
              Toggle whether individual confirmed records can appear in live session context, or remove outdated entries.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-state-error"
            onClick={() => setResetOpen(true)}
          >
            <Trash2 size={12} strokeWidth={ICON_STROKE} />
            <span>Reset All Career Data</span>
          </Button>
        </div>

        <div className="space-y-2">
          {career.careerFacts.map((fact) => (
            <div
              key={fact.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 text-[12px]"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-ink-primary">{fact.label}</span>
                  <StatusPill
                    tone={fact.provenance.verification === "user-estimate" ? "warning" : "success"}
                    dot={false}
                  >
                    {fact.provenance.verification === "user-estimate" ? "User estimate" : "Confirmed"}
                  </StatusPill>
                  <span className="text-[11px] text-ink-muted">
                    {fact.provenance.sourceLabel} · confirmed{" "}
                    {formatShortDate(fact.provenance.lastConfirmedAt ?? fact.provenance.updatedAt)}
                  </span>
                </div>
                <p className="text-ink-secondary">{fact.text}</p>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  label={`Include ${fact.label} in AI context`}
                  checked={fact.provenance.includeInAiContext}
                  onChange={(val) =>
                    void onSaveCareer({
                      ...career,
                      careerFacts: career.careerFacts.map((x) =>
                        x.id === fact.id
                          ? { ...x, provenance: { ...x.provenance, includeInAiContext: val } }
                          : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={`Delete ${fact.label}`}
                  className="text-ink-muted hover:text-state-error"
                  onClick={() =>
                    void onSaveCareer({
                      ...career,
                      careerFacts: career.careerFacts.filter((x) => x.id !== fact.id),
                    })
                  }
                >
                  <Trash2 size={12} strokeWidth={ICON_STROKE} />
                </button>
              </div>
            </div>
          ))}

          {career.achievements.map((ach) => (
            <div
              key={ach.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 text-[12px]"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-ink-primary">{ach.title || "Achievement"}</span>
                  <StatusPill tone={ach.isEstimate ? "warning" : "success"} dot={false}>
                    {ach.isEstimate ? "User estimate" : "Verified achievement"}
                  </StatusPill>
                  <span className="text-[11px] text-ink-muted">
                    {ach.provenance.sourceLabel} · confirmed{" "}
                    {formatShortDate(ach.provenance.lastConfirmedAt ?? ach.provenance.updatedAt)}
                  </span>
                </div>
                <p className="text-ink-secondary">{ach.impact}</p>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  label={`Include ${ach.title} in AI context`}
                  checked={ach.provenance.includeInAiContext}
                  onChange={(val) =>
                    void onSaveCareer({
                      ...career,
                      achievements: career.achievements.map((x) =>
                        x.id === ach.id
                          ? { ...x, provenance: { ...x.provenance, includeInAiContext: val } }
                          : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={`Delete ${ach.title}`}
                  className="text-ink-muted hover:text-state-error"
                  onClick={() =>
                    void onSaveCareer({
                      ...career,
                      achievements: career.achievements.filter((x) => x.id !== ach.id),
                    })
                  }
                >
                  <Trash2 size={12} strokeWidth={ICON_STROKE} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Dialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Reset all Career Intelligence data?"
        description="This permanently removes your saved Career Source of Truth, Resume Versions, Job Analyses, Application Drafts, and Career Memory. Your Settings and Live Session stay intact."
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setResetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={saving}
              onClick={async () => {
                await onResetCareer();
                setResetOpen(false);
              }}
            >
              Reset Career Data
            </Button>
          </>
        }
      />
    </div>
  );
}
