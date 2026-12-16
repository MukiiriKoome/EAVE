import { useState } from "react";
import {
  isCareerProfile,
  reviewCareerMemorySuggestion,
  type CareerProfileUnion,
} from "@shared/career";
import { summarizeCareerMemoryReadiness } from "@shared/careerContext";
import type { PersonaId } from "@shared/types";
import { PERSONA_LABELS } from "../lib/readiness";
import { Check, ICON_STROKE, Trash2, X } from "../components/icons";
import { Button, Card, Input, Notice, Switch, VirtualList, SegmentedControl, type SegmentedControlOption, SettingRow } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";
import { semanticClasses } from "../lib/tokens";

const MODE_LIST: PersonaId[] = ["interview", "coding", "meeting", "sales", "custom", "lecture"];

interface Props {
  career: CareerProfileUnion;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
  onResetCareer?: () => Promise<void>;
}

type ContextSize = "compact" | "balanced" | "detailed";

const CONTEXT_SIZE_OPTIONS: SegmentedControlOption<ContextSize>[] = [
  { value: "compact", label: "Compact (~600)" },
  { value: "balanced", label: "Balanced (~1,200)" },
  { value: "detailed", label: "Detailed (~2,000)" },
];

const getContextSizeFromTokens = (tokens: number): ContextSize => {
  if (tokens <= 800) return "compact";
  if (tokens <= 1500) return "balanced";
  return "detailed";
};

const getTokensFromContextSize = (size: ContextSize): number => {
  switch (size) {
    case "compact": return 600;
    case "balanced": return 1200;
    case "detailed": return 2000;
  }
};

export function CareerMemoryPanel({
  career,
  saving: _saving,
  onSaveCareer,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);
  const pendingSuggestions = career.pendingSuggestions ?? [];
  const unverifiedExp = career.experience.filter((e) => e.provenance.verification === "ai-suggested");
  const unverifiedSkills = career.skills.filter((s) => s.provenance.verification === "ai-suggested");
  const unverifiedSummaries = career.summaries.filter((s) => s.provenance.verification === "ai-suggested");
  const unverifiedEducation = career.education.filter((ed) => ed.provenance.verification === "ai-suggested");
  const unverifiedCerts = career.certifications.filter((c) => c.provenance.verification === "ai-suggested");
  const unverifiedProjects = career.projects.filter((p) => p.provenance.verification === "ai-suggested");
  const unverifiedLanguages = career.languages.filter(
    (l): l is Exclude<typeof l, string> => typeof l !== "string" && l.provenance.verification === "ai-suggested",
  );
  const unverifiedStructuredCount =
    unverifiedExp.length +
    unverifiedSkills.length +
    unverifiedSummaries.length +
    unverifiedEducation.length +
    unverifiedCerts.length +
    unverifiedProjects.length +
    unverifiedLanguages.length;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  const handleReview = async (
    id: string,
    decision: "approve" | "reject",
    opts?: { editedContent?: string; isEstimate?: boolean; replaceConflict?: boolean },
  ): Promise<void> => {
    const next = isCareerProfile(career)
      ? reviewCareerMemorySuggestion(career, id, decision, opts)
      : reviewCareerMemorySuggestion(career, id, decision, opts);
    const ok = await onSaveCareer(
      next,
      decision === "approve" ? "Approved into Career Memory" : "Suggestion dismissed",
    );
    if (ok !== false) {
      setEditingId(null);
      setEditText("");
    }
  };

  const currentContextSize = getContextSizeFromTokens(career.contextSettings.maxContextTokens);
  const memoryReadiness = summarizeCareerMemoryReadiness(career, "interview");

  const handleContextSizeChange = (size: ContextSize): void => {
    void onSaveCareer({
      ...career,
      contextSettings: {
        ...career.contextSettings,
        maxContextTokens: getTokensFromContextSize(size),
      },
    });
  };

  const handleToggleMode = (mode: PersonaId): void => {
    const active = career.contextSettings.allowedModes[mode];
    void onSaveCareer({
      ...career,
      contextSettings: {
        ...career.contextSettings,
        allowedModes: {
          ...career.contextSettings.allowedModes,
          [mode]: !active,
        },
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Calm Context Readiness Summary Strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-4 py-2.5 font-caption1"
        aria-label="Career Memory readiness"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              memoryReadiness.globalEnabled && memoryReadiness.modeEnabled
                ? "bg-state-success"
                : "bg-state-warning"
            }`}
            aria-hidden="true"
          />
          <span className="font-body-strong text-ink-primary">
            {memoryReadiness.globalEnabled && memoryReadiness.modeEnabled
              ? "Active in Conversations, Meetings & Interviews"
              : !memoryReadiness.globalEnabled
                ? "Career Memory paused globally"
                : "Paused in Interview mode"}
          </span>
          <span className="text-ink-muted">·</span>
          <span className="text-ink-secondary tabular-nums">
            {memoryReadiness.totalVerifiedCount} confirmed fact
            {memoryReadiness.totalVerifiedCount === 1 ? "" : "s"}
          </span>
          {memoryReadiness.pendingReviewCount > 0 && (
            <>
              <span className="text-ink-muted">·</span>
              <span className="text-state-warning tabular-nums">
                {memoryReadiness.pendingReviewCount} needing review
              </span>
            </>
          )}
        </div>
        <span className="font-caption2 text-ink-muted">
          {memoryReadiness.externalAiAllowed ? "Active with cloud & local AI" : "Restricted to local AI / asks first"}
        </span>
      </div>

      {/* Live AI Injection & External Consent Settings */}
      <Card variant="borderless" className="p-4 space-y-4">
        <div className="space-y-1 border-b border-line-subtle pb-4">
          <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            When Career Memory is used
          </h3>
          <p className={`${semanticClasses.type.callout} ${semanticClasses.text.secondary}`}>
            Confirmed facts appear in Eave answers when relevant. Items needing review stay excluded until confirmed.
          </p>
        </div>

        <SettingRow
          label="Enable Career Memory in live answers"
          description="Selectively injects relevant verified skills, achievements, and facts within the token budget."
        >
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
        </SettingRow>

        <SettingRow
          label="Allow external AI processing"
          description="On by default so external AI providers automatically use your CV and Career Memory in Conversations, Live Meetings, and Interviews. Turn off only if you want to restrict cloud sharing."
        >
          <Switch
            label="Allow external AI processing"
            checked={career.contextSettings.allowExternalAiProcessing}
            onChange={(val) =>
              void onSaveCareer({
                ...career,
                contextSettings: {
                  ...career.contextSettings,
                  allowExternalAiProcessing: val,
                  externalAiConsentExplicit: true,
                },
              })
            }
          />
        </SettingRow>

        <div className="border-t border-line-subtle pt-4 space-y-4">
          <div>
            <label className="block font-caption2 font-medium text-ink-secondary mb-2">
              Conversation modes that can use Career Memory
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {MODE_LIST.map((m) => {
                const active = career.contextSettings.allowedModes[m];
                return (
                  <button
                    key={m}
                    type="button"
                    role="switch"
                    aria-checked={active}
                    aria-label={`${PERSONA_LABELS[m]} mode`}
                    onClick={() => handleToggleMode(m)}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-caption2 font-medium transition-colors ${
                      active
                        ? `${semanticClasses.status.accent.border} ${semanticClasses.status.accent.bg} ${semanticClasses.status.accent.text}`
                        : `${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} ${semanticClasses.text.secondary} hover:${semanticClasses.border.default} hover:${semanticClasses.text.primary}`
                    }`}
                  >
                    <Check
                      size={12}
                      strokeWidth={2}
                      className={`shrink-0 transition-opacity ${
                        active ? "opacity-100 text-accent-text" : "opacity-0"
                      }`}
                    />
                    <span>{PERSONA_LABELS[m]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-line-subtle pt-4">
            <label className="block font-caption2 font-medium text-ink-secondary mb-2">
              Context detail level
            </label>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.muted} mb-2`}>
              How much verified detail to include when Career Memory is injected into conversations.
            </p>
            <SegmentedControl
              options={CONTEXT_SIZE_OPTIONS}
              value={currentContextSize}
              onChange={handleContextSizeChange}
              ariaLabel="Context detail level"
              size="md"
              fullWidth
            />
          </div>
        </div>
      </Card>

      {/* Pending Suggestions Queue */}
      <Card variant="borderless" className="p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Pending Review Queue ({pendingSuggestions.length})
          </h3>
          <span className={`${semanticClasses.type.caption2} text-state-warning`}>
            Excluded from AI until approved
          </span>
        </div>

        {pendingSuggestions.length === 0 ? (
          <Notice
            tone="info"
            compact
            message="No pending suggestions. You can propose facts from completed live answers or AI workflows for review here."
          />
        ) : (
          <VirtualList
            items={pendingSuggestions}
            itemKey={(s) => s.id}
            estimatedItemHeight={200}
            role="list"
            ariaLabel="Pending suggestions"
            className="space-y-2.5"
            renderItem={(s, _index) => {
              const isEditing = editingId === s.id;
              return (
                <div className={`rounded-lg ${semanticClasses.bg.subtle} p-3 space-y-2 ${semanticClasses.type.caption1}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                        {s.title}
                      </span>
                      <span className={`${semanticClasses.type.caption2} font-medium ${semanticClasses.text.accent}`}>
                        {s.category}
                      </span>
                      <span className={`${semanticClasses.text.muted}`}>Source: {s.sourceLabel}</span>
                    </div>
                    <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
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
                      label="Edit suggestion content"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                    />
                  ) : (
                    <p className={`${semanticClasses.text.secondary}`}>{s.content}</p>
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
            }}
          />
        )}
      </Card>

      {unverifiedStructuredCount > 0 && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                Records Awaiting Confirmation ({unverifiedStructuredCount})
              </h3>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                Imported or migrated records kept isolated from AI prompts until you confirm or discard them.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {unverifiedExp.map((exp) => (
              <div
                key={exp.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {exp.role}{exp.company ? ` @ ${exp.company}` : ""}
                  </span>
                  <span className={`ml-2 ${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                    Experience · {exp.provenance.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        { ...career, experience: career.experience.filter((x) => x.id !== exp.id) },
                        "Dismissed unverified role",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      const confirmedAt = Date.now();
                      void onSaveCareer(
                        {
                          ...career,
                          experience: career.experience.map((x) =>
                            x.id === exp.id
                              ? {
                                  ...x,
                                  bullets: x.bullets.map((b) => ({
                                    ...b,
                                    provenance: {
                                      ...b.provenance,
                                      verification: "user-confirmed",
                                      includeInAiContext: true,
                                      lastConfirmedAt: confirmedAt,
                                    },
                                  })),
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: confirmedAt,
                                  },
                                }
                              : x,
                          ),
                        },
                        `Confirmed "${exp.role}"`,
                      );
                    }}
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}

            {unverifiedSkills.map((sk) => (
              <div
                key={sk.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {sk.name}
                  </span>
                  <span className={`ml-2 ${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                    Skill · {sk.provenance.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        { ...career, skills: career.skills.filter((x) => x.id !== sk.id) },
                        "Dismissed AI-imported skill",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          skills: career.skills.map((x) =>
                            x.id === sk.id
                              ? {
                                  ...x,
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: Date.now(),
                                  },
                                }
                              : x,
                          ),
                        },
                        `Confirmed skill "${sk.name}"`,
                      )
                    }
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}

            {unverifiedSummaries.map((sum) => (
              <div
                key={sum.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {sum.label || "Summary"}
                  </span>
                  <p className={`${semanticClasses.text.secondary} line-clamp-2`}>{sum.text}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        { ...career, summaries: career.summaries.filter((x) => x.id !== sum.id) },
                        "Dismissed AI-imported summary",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          summaries: career.summaries.map((x) =>
                            x.id === sum.id
                              ? {
                                  ...x,
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: Date.now(),
                                  },
                                }
                              : x,
                          ),
                        },
                        "Confirmed imported summary",
                      )
                    }
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}

            {unverifiedEducation.map((edu) => (
              <div
                key={edu.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {edu.degree || edu.institution}
                    {edu.degree && edu.institution ? ` — ${edu.institution}` : ""}
                  </span>
                  <span className={`ml-2 ${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                    Education · {edu.provenance.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        { ...career, education: career.education.filter((x) => x.id !== edu.id) },
                        "Dismissed unverified education",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          education: career.education.map((x) =>
                            x.id === edu.id
                              ? {
                                  ...x,
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: Date.now(),
                                  },
                                }
                              : x,
                          ),
                        },
                        "Confirmed education record",
                      )
                    }
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}

            {unverifiedCerts.map((crt) => (
              <div
                key={crt.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {crt.name}
                  </span>
                  <span className={`ml-2 ${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                    Certification · {crt.provenance.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        { ...career, certifications: career.certifications.filter((x) => x.id !== crt.id) },
                        "Dismissed unverified certification",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          certifications: career.certifications.map((x) =>
                            x.id === crt.id
                              ? {
                                  ...x,
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: Date.now(),
                                  },
                                }
                              : x,
                          ),
                        },
                        `Confirmed "${crt.name}"`,
                      )
                    }
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}

            {unverifiedProjects.map((prj) => (
              <div
                key={prj.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {prj.name}
                  </span>
                  <span className={`ml-2 ${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                    Project · {prj.provenance.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        { ...career, projects: career.projects.filter((x) => x.id !== prj.id) },
                        "Dismissed unverified project",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          projects: career.projects.map((x) =>
                            x.id === prj.id
                              ? {
                                  ...x,
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: Date.now(),
                                  },
                                }
                              : x,
                          ),
                        },
                        `Confirmed project "${prj.name}"`,
                      )
                    }
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}

            {unverifiedLanguages.map((lang) => (
              <div
                key={lang.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1">
                  <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                    {lang.name}
                  </span>
                  <span className={`ml-2 ${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                    Language · {lang.provenance.sourceLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          languages: career.languages.filter(
                            (x) => typeof x === "string" || x.id !== lang.id,
                          ),
                        } as CareerProfileUnion,
                        "Dismissed unverified language",
                      )
                    }
                  >
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void onSaveCareer(
                        {
                          ...career,
                          languages: career.languages.map((x) =>
                            typeof x !== "string" && x.id === lang.id
                              ? {
                                  ...x,
                                  provenance: {
                                    ...x.provenance,
                                    verification: "user-confirmed",
                                    includeInAiContext: true,
                                    lastConfirmedAt: Date.now(),
                                  },
                                }
                              : x,
                          ),
                        } as CareerProfileUnion,
                        `Confirmed language "${lang.name}"`,
                      )
                    }
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Confirmed Career Memory & Provenance Table */}
      <Card variant="borderless" className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
              Confirmed Career Memory (
              {isV1
                ? career.careerFacts.length + career.achievements.length
                : career.summaries.length + career.verifiedMetrics.length}
              )
            </h3>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Toggle whether individual records can appear in live answers, review sources, or remove outdated items. For scoped history or memory resets, open Backup &amp; sync.
            </p>
          </div>
        </div>

        {isV1 ? (
          <>
            <VirtualList
              items={career.careerFacts}
              itemKey={(fact) => fact.id}
              estimatedItemHeight={120}
              role="list"
              ariaLabel="Confirmed facts"
              className="space-y-2"
              renderItem={(fact) => (
                <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                        {fact.label}
                      </span>
                      <span className={`${semanticClasses.type.caption2} font-medium ${
                        fact.provenance.verification === "user-estimate" ? semanticClasses.status.warning.text : semanticClasses.status.success.text
                      }`}>
                        {fact.provenance.verification === "user-estimate" ? "User estimate" : "Confirmed"}
                      </span>
                      <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                        {fact.provenance.sourceLabel} · confirmed{" "}
                        {formatShortDate(fact.provenance.lastConfirmedAt ?? fact.provenance.updatedAt)}
                      </span>
                    </div>
                    <p className={`${semanticClasses.text.secondary}`}>{fact.text}</p>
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
              )}
            />

            <VirtualList
              items={career.achievements}
              itemKey={(ach) => ach.id}
              estimatedItemHeight={120}
              role="list"
              ariaLabel="Confirmed achievements"
              className="space-y-2"
              renderItem={(ach) => (
                <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                        {ach.title || "Achievement"}
                      </span>
                      <span className={`${semanticClasses.type.caption2} font-medium ${ach.isEstimate ? semanticClasses.status.warning.text : semanticClasses.status.success.text}`}>
                        {ach.isEstimate ? "User estimate" : "Verified achievement"}
                      </span>
                      <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                        {ach.provenance.sourceLabel} · confirmed{" "}
                        {formatShortDate(ach.provenance.lastConfirmedAt ?? ach.provenance.updatedAt)}
                      </span>
                    </div>
                    <p className={`${semanticClasses.text.secondary}`}>{ach.impact}</p>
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
              )}
            />
          </>
        ) : (
          <div className="space-y-2.5">
            {career.summaries.length === 0 && career.verifiedMetrics.length === 0 ? (
              <Notice
                tone="info"
                compact
                message="No confirmed memory items yet. Approve queued suggestions above or edit your Master CV in CV Studio."
              />
            ) : (
              <>
                <VirtualList
                  items={career.summaries}
                  itemKey={(sum) => sum.id}
                  estimatedItemHeight={120}
                  role="list"
                  ariaLabel="Confirmed highlights"
                  className="space-y-2"
                  renderItem={(sum) => (
                    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                            {sum.label || "Highlight"}
                          </span>
                          <span className={`${semanticClasses.type.caption2} font-medium ${
                            sum.provenance.verification === "user-estimate"
                              ? semanticClasses.status.warning.text
                              : sum.provenance.verification === "ai-suggested"
                                ? semanticClasses.text.muted
                                : semanticClasses.status.success.text
                          }`}>
                            {sum.provenance.verification === "user-estimate"
                              ? "User estimate"
                              : sum.provenance.verification === "ai-suggested"
                                ? "Unverified / Excluded"
                                : "Confirmed"}
                          </span>
                          <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                            {sum.provenance.sourceLabel} ·{" "}
                            {formatShortDate(sum.provenance.lastConfirmedAt ?? sum.provenance.updatedAt)}
                          </span>
                        </div>
                        <p className={`${semanticClasses.text.secondary}`}>{sum.text}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          label={`Include ${sum.label || "highlight"} in AI context`}
                          checked={sum.provenance.includeInAiContext}
                          onChange={(val) =>
                            void onSaveCareer({
                              ...career,
                              summaries: career.summaries.map((x) =>
                                x.id === sum.id
                                  ? { ...x, provenance: { ...x.provenance, includeInAiContext: val } }
                                  : x,
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          aria-label={`Delete ${sum.label || "highlight"}`}
                          className="text-ink-muted hover:text-state-error"
                          onClick={() =>
                            void onSaveCareer({
                              ...career,
                              summaries: career.summaries.filter((x) => x.id !== sum.id),
                            })
                          }
                        >
                          <Trash2 size={12} strokeWidth={ICON_STROKE} />
                        </button>
                      </div>
                    </div>
                  )}
                />

                <VirtualList
                  items={career.verifiedMetrics}
                  itemKey={(metric) => metric.id}
                  estimatedItemHeight={100}
                  role="list"
                  ariaLabel="Verified metrics"
                  className="space-y-2"
                  renderItem={(metric) => (
                    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                            {metric.label}
                          </span>
                          <span className={`${semanticClasses.type.caption2} font-medium ${metric.isEstimate ? semanticClasses.status.warning.text : semanticClasses.status.success.text}`}>
                            {metric.isEstimate ? "User estimate" : "Verified metric"}
                          </span>
                          <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
                            {metric.provenance.sourceLabel} ·{" "}
                            {formatShortDate(metric.provenance.lastConfirmedAt ?? metric.provenance.updatedAt)}
                          </span>
                        </div>
                        <p className={`${semanticClasses.text.secondary}`}>
                          {metric.value}{metric.unit ? ` ${metric.unit}` : ""}{metric.timeframe ? ` (${metric.timeframe})` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          label={`Include ${metric.label} in AI context`}
                          checked={metric.provenance.includeInAiContext}
                          onChange={(val) =>
                            void onSaveCareer({
                              ...career,
                              verifiedMetrics: career.verifiedMetrics.map((x) =>
                                x.id === metric.id
                                  ? { ...x, provenance: { ...x.provenance, includeInAiContext: val } }
                                  : x,
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          aria-label={`Delete ${metric.label}`}
                          className="text-ink-muted hover:text-state-error"
                          onClick={() =>
                            void onSaveCareer({
                              ...career,
                              verifiedMetrics: career.verifiedMetrics.filter((x) => x.id !== metric.id),
                            })
                          }
                        >
                          <Trash2 size={12} strokeWidth={ICON_STROKE} />
                        </button>
                      </div>
                    </div>
                  )}
                />
              </>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}