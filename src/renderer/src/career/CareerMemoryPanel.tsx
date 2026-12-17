import { useMemo, useState } from "react";
import {
  isCareerProfile,
  isMasterProfile,
  reviewCareerMemorySuggestion,
  type CareerProfileUnion,
  type IdentityFieldKey,
  type MasterProvenance,
} from "@shared/career";
import {
  inspectCareerContextSelection,
  summarizeCareerMemoryReadiness,
} from "@shared/careerContext";
import {
  applyProfessionalSummaryDraft,
  buildDeterministicProfessionalSummary,
  deduplicateMasterProfile,
  isProfessionalSummaryRecord,
  isProfessionalSummaryStale,
  resolveIdentityFieldConflict,
  restoreProfessionalSummaryVersion,
  stageProfessionalSummaryDraft,
  updateIdentityField,
  updateProfessionalSummaryManually,
} from "@shared/careerDedup";
import { isExternalProviderDestination } from "@shared/providers";
import type { PersonaId, RendererSettings } from "@shared/types";
import { PERSONA_LABELS } from "../lib/readiness";
import { feedback } from "../lib/feedbackService";
import {
  Archive,
  Check,
  Clock,
  Cloud,
  Cpu,
  Edit,
  Eye,
  FileText,
  ICON_STROKE,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from "../components/icons";
import {
  Button,
  Card,
  Disclosure,
  Input,
  Notice,
  SegmentedControl,
  SettingRow,
  StatusPill,
  Switch,
  Textarea,
  VirtualList,
  type SegmentedControlOption,
} from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";
import { semanticClasses } from "../lib/tokens";

const MODE_LIST: PersonaId[] = ["interview", "coding", "meeting", "sales", "custom", "lecture"];
const INSPECTOR_MODES: Array<{ id: PersonaId; label: string }> = [
  { id: "interview", label: "Interview" },
  { id: "coding", label: "Coding" },
  { id: "meeting", label: "Meeting" },
  { id: "sales", label: "Sales" },
  { id: "custom", label: "General" },
];

type FactCategoryFilter =
  | "all"
  | "experience"
  | "skills"
  | "projects"
  | "education"
  | "metrics-notes"
  | "archived";

interface Props {
  career: CareerProfileUnion;
  settings?: RendererSettings | null;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
  onResetCareer?: () => Promise<void>;
  onOpenCvStudio?: () => void;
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
    case "compact":
      return 600;
    case "balanced":
      return 1200;
    case "detailed":
      return 2000;
  }
};

function formatProvenanceSources(prov: MasterProvenance): string {
  const list = prov.sources && prov.sources.length > 0 ? prov.sources : [];
  if (list.length > 0) {
    const labels = Array.from(new Set(list.map((s) => s.sourceLabel).filter(Boolean)));
    return labels.join(" · ");
  }
  return prov.sourceLabel;
}

const IDENTITY_FIELD_LABELS: Record<IdentityFieldKey, string> = {
  fullName: "Full name",
  preferredName: "Preferred name",
  headline: "Professional title",
  email: "Email",
  location: "Location",
};

interface NormalizedFactRow {
  id: string;
  kind:
    | "experience"
    | "skill"
    | "project"
    | "education"
    | "certification"
    | "metric"
    | "language"
    | "note";
  categoryLabel: string;
  title: string;
  detail: string;
  sourcesText: string;
  provenance: MasterProvenance;
}

export function CareerMemoryPanel({
  career,
  settings,
  saving: _saving,
  onSaveCareer,
  onOpenCvStudio,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);
  const master = isMasterProfile(career) ? career : null;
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

  const [editingSuggestionId, setEditingSuggestionId] = useState<string | null>(null);
  const [editSuggestionText, setEditSuggestionText] = useState("");

  // Identity editing state
  const [editingIdentityField, setEditingIdentityField] = useState<IdentityFieldKey | null>(null);
  const [identityDraft, setIdentityDraft] = useState("");

  // Professional Summary state
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState("");
  const [generatingAiSummary, setGeneratingAiSummary] = useState(false);
  const [draftEditText, setDraftEditText] = useState<string | null>(null);

  // AI Context Inspector state
  const [inspectorMode, setInspectorMode] = useState<PersonaId>("interview");
  const [inspectorQuery, setInspectorQuery] = useState("");

  // Facts Browser state
  const [categoryFilter, setCategoryFilter] = useState<FactCategoryFilter>("all");
  const [factSearch, setFactSearch] = useState("");

  const activeProvider = settings?.llm.provider ?? "openai";
  const isExternalAi = settings
    ? isExternalProviderDestination(activeProvider, settings.endpoints)
    : true;

  const currentContextSize = getContextSizeFromTokens(career.contextSettings.maxContextTokens);
  const memoryReadiness = useMemo(
    () => summarizeCareerMemoryReadiness(career, inspectorMode, inspectorQuery),
    [career, inspectorMode, inspectorQuery],
  );
  const contextInspection = useMemo(
    () =>
      inspectCareerContextSelection({
        careerProfile: career,
        mode: inspectorMode,
        focusText: inspectorQuery,
      }),
    [career, inspectorMode, inspectorQuery],
  );

  const staleSummary = master ? isProfessionalSummaryStale(master) : false;
  const profSummary = master?.professionalSummary;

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
      setEditingSuggestionId(null);
      setEditSuggestionText("");
    }
  };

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

  const handleConsolidateDuplicates = (): void => {
    if (!master) return;
    const deduped = deduplicateMasterProfile(master);
    void onSaveCareer(
      deduped.profile,
      `Consolidated ${deduped.report.removedDuplicates} duplicate record${deduped.report.removedDuplicates === 1 ? "" : "s"}`,
    );
  };

  const handleGenerateLocalSummary = (): void => {
    if (!master) return;
    const synth = buildDeterministicProfessionalSummary(master);
    if (!synth.text) {
      feedback.toast("Add at least one confirmed role, skill, or title first.", { tone: "warning" });
      return;
    }
    const staged = stageProfessionalSummaryDraft(master, {
      text: synth.text,
      mode: "local",
      sourceLabel: "Confirmed Career Facts (local synthesis)",
      sourceFactIds: synth.sourceFactIds,
      sourceFactLabels: synth.sourceFactLabels,
      sourceFactFingerprint: synth.sourceFactFingerprint,
    });
    setDraftEditText(null);
    void onSaveCareer(staged, "Prepared summary draft for review");
  };

  const handleGenerateAiSummary = async (): Promise<void> => {
    if (!master || generatingAiSummary) return;
    if (isExternalAi && !master.contextSettings.allowExternalAiProcessing) {
      feedback.toast("Enable external AI processing below or use Local synthesis.", { tone: "warning" });
      return;
    }
    setGeneratingAiSummary(true);
    try {
      const res = await window.eave.career.runWorkflow({
        requestId: `prof-summary-${Date.now()}`,
        workflowId: "professional-summary",
        targetRole: master.identity.headline || master.targetRoles[0],
        userConfirmedExternalSend: master.contextSettings.allowExternalAiProcessing,
      });
      if (!res.ok) {
        feedback.toast(res.message, { tone: "error" });
        return;
      }
      const cleanOutput = res.output.markdown.trim();
      if (!cleanOutput) {
        feedback.toast("AI returned an empty summary.", { tone: "warning" });
        return;
      }
      const staged = stageProfessionalSummaryDraft(master, {
        text: cleanOutput,
        mode: "ai",
        sourceLabel: `AI summary (${res.model})`,
      });
      setDraftEditText(null);
      await onSaveCareer(staged, "Generated AI summary draft — review before saving");
    } catch (err) {
      feedback.toast(err instanceof Error ? err.message : "Could not generate AI summary.", {
        tone: "error",
      });
    } finally {
      setGeneratingAiSummary(false);
    }
  };

  const factRows = useMemo<NormalizedFactRow[]>(() => {
    const rows: NormalizedFactRow[] = [];
    for (const exp of career.experience) {
      if (exp.provenance.verification === "ai-suggested") continue;
      rows.push({
        id: exp.id,
        kind: "experience",
        categoryLabel: "Experience",
        title: `${exp.role}${exp.company ? ` @ ${exp.company}` : ""}`,
        detail: [
          [exp.startDate, exp.current ? "Present" : exp.endDate].filter(Boolean).join(" – "),
          exp.bullets.filter((b) => b.provenance.verification !== "ai-suggested").slice(0, 2).map((b) => b.text).join(" · "),
        ]
          .filter(Boolean)
          .join(" — "),
        sourcesText: formatProvenanceSources(exp.provenance),
        provenance: exp.provenance,
      });
    }
    for (const skl of career.skills) {
      if (skl.provenance.verification === "ai-suggested") continue;
      rows.push({
        id: skl.id,
        kind: "skill",
        categoryLabel: `Skill · ${skl.proficiency}`,
        title: skl.name,
        detail: [skl.category, skl.evidence].filter(Boolean).join(" · "),
        sourcesText: formatProvenanceSources(skl.provenance),
        provenance: skl.provenance,
      });
    }
    for (const prj of career.projects) {
      if (prj.provenance.verification === "ai-suggested") continue;
      rows.push({
        id: prj.id,
        kind: "project",
        categoryLabel: "Project",
        title: prj.name,
        detail: prj.description || prj.url,
        sourcesText: formatProvenanceSources(prj.provenance),
        provenance: prj.provenance,
      });
    }
    for (const edu of career.education) {
      if (edu.provenance.verification === "ai-suggested") continue;
      rows.push({
        id: edu.id,
        kind: "education",
        categoryLabel: "Education",
        title: edu.degree || edu.institution,
        detail: [edu.degree ? edu.institution : "", edu.dateRange, edu.details].filter(Boolean).join(" · "),
        sourcesText: formatProvenanceSources(edu.provenance),
        provenance: edu.provenance,
      });
    }
    for (const crt of career.certifications) {
      if (crt.provenance.verification === "ai-suggested") continue;
      rows.push({
        id: crt.id,
        kind: "certification",
        categoryLabel: "Certification",
        title: crt.name,
        detail: [crt.issuer, crt.date].filter(Boolean).join(" · "),
        sourcesText: formatProvenanceSources(crt.provenance),
        provenance: crt.provenance,
      });
    }
    for (const met of career.verifiedMetrics) {
      if (met.provenance.verification === "ai-suggested") continue;
      rows.push({
        id: met.id,
        kind: "metric",
        categoryLabel: met.isEstimate ? "Estimate Metric" : "Verified Metric",
        title: met.label,
        detail: `${met.value}${met.unit ? ` ${met.unit}` : ""}${met.timeframe ? ` (${met.timeframe})` : ""}`,
        sourcesText: formatProvenanceSources(met.provenance),
        provenance: met.provenance,
      });
    }
    if (!isV1) {
      for (const lang of career.languages) {
        if (typeof lang === "string" || lang.provenance.verification === "ai-suggested") continue;
        rows.push({
          id: lang.id,
          kind: "language",
          categoryLabel: "Language",
          title: lang.name,
          detail: lang.proficiency,
          sourcesText: formatProvenanceSources(lang.provenance),
          provenance: lang.provenance,
        });
      }
      for (const sum of career.summaries) {
        if (sum.provenance.verification === "ai-suggested") continue;
        if (isProfessionalSummaryRecord(sum)) continue;
        rows.push({
          id: sum.id,
          kind: "note",
          categoryLabel: "Confirmed Note",
          title: sum.label || "Highlight",
          detail: sum.text,
          sourcesText: formatProvenanceSources(sum.provenance),
          provenance: sum.provenance,
        });
      }
    } else {
      for (const fact of career.careerFacts) {
        if (fact.provenance.verification === "ai-suggested") continue;
        rows.push({
          id: fact.id,
          kind: "note",
          categoryLabel: "Confirmed Note",
          title: fact.label,
          detail: fact.text,
          sourcesText: formatProvenanceSources(fact.provenance),
          provenance: fact.provenance,
        });
      }
    }
    return rows;
  }, [career, isV1]);

  const filteredFactRows = useMemo(() => {
    const q = factSearch.trim().toLowerCase();
    return factRows.filter((row) => {
      const isArch = Boolean(row.provenance.archived);
      if (categoryFilter === "archived") {
        if (!isArch) return false;
      } else {
        if (isArch) return false;
        if (categoryFilter === "experience" && row.kind !== "experience") return false;
        if (categoryFilter === "skills" && row.kind !== "skill") return false;
        if (categoryFilter === "projects" && row.kind !== "project") return false;
        if (categoryFilter === "education" && row.kind !== "education") return false;
        if (
          categoryFilter === "metrics-notes" &&
          row.kind !== "metric" &&
          row.kind !== "note" &&
          row.kind !== "certification" &&
          row.kind !== "language"
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.detail.toLowerCase().includes(q) ||
        row.sourcesText.toLowerCase().includes(q)
      );
    });
  }, [factRows, categoryFilter, factSearch]);

  const updateRowProvenance = (
    row: NormalizedFactRow,
    patch: Partial<MasterProvenance>,
  ): void => {
    const applyPatch = <T extends { id: string; provenance: MasterProvenance }>(arr: T[]): T[] =>
      arr.map((x) => (x.id === row.id ? { ...x, provenance: { ...x.provenance, ...patch } } : x));

    if (row.kind === "experience") {
      void onSaveCareer({ ...career, experience: applyPatch(career.experience) } as CareerProfileUnion);
    } else if (row.kind === "skill") {
      void onSaveCareer({ ...career, skills: applyPatch(career.skills) } as CareerProfileUnion);
    } else if (row.kind === "project") {
      void onSaveCareer({ ...career, projects: applyPatch(career.projects) } as CareerProfileUnion);
    } else if (row.kind === "education") {
      void onSaveCareer({ ...career, education: applyPatch(career.education) } as CareerProfileUnion);
    } else if (row.kind === "certification") {
      void onSaveCareer({ ...career, certifications: applyPatch(career.certifications) } as CareerProfileUnion);
    } else if (row.kind === "metric") {
      void onSaveCareer({ ...career, verifiedMetrics: applyPatch(career.verifiedMetrics) } as CareerProfileUnion);
    } else if (row.kind === "language" && !isV1) {
      void onSaveCareer({
        ...career,
        languages: career.languages.map((x) =>
          typeof x !== "string" && x.id === row.id
            ? { ...x, provenance: { ...x.provenance, ...patch } }
            : x,
        ),
      } as CareerProfileUnion);
    } else if (row.kind === "note") {
      if (isV1) {
        void onSaveCareer({ ...career, careerFacts: applyPatch(career.careerFacts) });
      } else {
        void onSaveCareer({ ...career, summaries: applyPatch(career.summaries) });
      }
    }
  };

  const deleteFactRow = (row: NormalizedFactRow): void => {
    if (row.kind === "experience") {
      void onSaveCareer({ ...career, experience: career.experience.filter((x) => x.id !== row.id) } as CareerProfileUnion);
    } else if (row.kind === "skill") {
      void onSaveCareer({ ...career, skills: career.skills.filter((x) => x.id !== row.id) } as CareerProfileUnion);
    } else if (row.kind === "project") {
      void onSaveCareer({ ...career, projects: career.projects.filter((x) => x.id !== row.id) } as CareerProfileUnion);
    } else if (row.kind === "education") {
      void onSaveCareer({ ...career, education: career.education.filter((x) => x.id !== row.id) } as CareerProfileUnion);
    } else if (row.kind === "certification") {
      void onSaveCareer({ ...career, certifications: career.certifications.filter((x) => x.id !== row.id) } as CareerProfileUnion);
    } else if (row.kind === "metric") {
      void onSaveCareer({ ...career, verifiedMetrics: career.verifiedMetrics.filter((x) => x.id !== row.id) } as CareerProfileUnion);
    } else if (row.kind === "language" && !isV1) {
      void onSaveCareer({
        ...career,
        languages: career.languages.filter((x) => typeof x === "string" || x.id !== row.id),
      } as CareerProfileUnion);
    } else if (row.kind === "note") {
      if (isV1) {
        void onSaveCareer({ ...career, careerFacts: career.careerFacts.filter((x) => x.id !== row.id) });
      } else {
        void onSaveCareer({ ...career, summaries: career.summaries.filter((x) => x.id !== row.id) });
      }
    }
  };

  const identityFields: Array<{ key: IdentityFieldKey; value: string; optionalEmpty?: boolean }> = [
    { key: "fullName", value: career.identity.fullName || "" },
    { key: "preferredName", value: career.identity.preferredName || "", optionalEmpty: true },
    { key: "headline", value: career.identity.headline || "" },
    { key: "email", value: career.identity.email || "", optionalEmpty: true },
    { key: "location", value: career.identity.location || "" },
  ];

  return (
    <div className="space-y-5">
      {/* 1. Readiness & Accurate Unique Counts Strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-4 py-2.5 font-caption1"
        aria-label="Career Memory readiness"
        data-testid="career-memory-readiness-strip"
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
            {memoryReadiness.globalEnabled
              ? "Active across Eave"
              : "Career Memory paused globally"}
          </span>
          <span className="text-ink-muted">·</span>
          <span className="text-ink-secondary tabular-nums" data-testid="unique-confirmed-count">
            {memoryReadiness.uniqueConfirmedCount} unique confirmed fact
            {memoryReadiness.uniqueConfirmedCount === 1 ? "" : "s"}
          </span>
          <span className="text-ink-muted">·</span>
          <span className="text-ink-muted tabular-nums">
            {memoryReadiness.includedInAiCount} active in AI
          </span>
          {memoryReadiness.excludedCount > 0 && (
            <>
              <span className="text-ink-muted">·</span>
              <span className="text-ink-muted tabular-nums">
                {memoryReadiness.excludedCount} excluded
              </span>
            </>
          )}
          {memoryReadiness.pendingReviewCount > 0 && (
            <>
              <span className="text-ink-muted">·</span>
              <span className="text-state-warning tabular-nums">
                {memoryReadiness.pendingReviewCount} needing review
              </span>
            </>
          )}
          {memoryReadiness.archivedCount > 0 && (
            <>
              <span className="text-ink-muted">·</span>
              <span className="text-ink-muted tabular-nums">
                {memoryReadiness.archivedCount} archived
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          {memoryReadiness.duplicateCount > 0 && master && (
            <Button variant="secondary" size="xs" onClick={handleConsolidateDuplicates}>
              Consolidate {memoryReadiness.duplicateCount} duplicate
              {memoryReadiness.duplicateCount === 1 ? "" : "s"}
            </Button>
          )}
          <span className="inline-flex items-center gap-1 font-caption2 text-ink-muted">
            {isExternalAi ? <Cloud size={12} /> : <Cpu size={12} />}
            <span>
              {isExternalAi
                ? memoryReadiness.externalAiAllowed
                  ? `Cloud & local AI (${activeProvider})`
                  : "Restricted to local AI / asks first"
                : `Local AI (${activeProvider})`}
            </span>
          </span>
        </div>
      </div>

      {/* 2. Dedicated Identity Layer Card */}
      <Card variant="borderless" className="p-4 space-y-4" data-testid="career-identity-card">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line-subtle pb-3">
          <div className="flex items-center gap-2">
            <UserRound size={16} strokeWidth={ICON_STROKE} className="text-ink-muted" />
            <div>
              <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                Who Eave thinks you are
              </h3>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                Confirmed identity fields used across chats and CVs, showing where each detail came from.
              </p>
            </div>
          </div>
          {career.identity.links.length > 0 && (
            <span className="font-caption2 text-ink-muted">
              {career.identity.links.length} public link{career.identity.links.length === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {(career.identity.conflicts?.length ?? 0) > 0 && master && (
          <div className="space-y-2" data-testid="identity-conflicts-banner">
            {career.identity.conflicts!.map((conflict, idx) => (
              <div
                key={`${conflict.field}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-state-warning-border bg-state-warning-soft px-3 py-2.5 font-caption1"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-body-strong text-ink-primary">
                    Conflicting {IDENTITY_FIELD_LABELS[conflict.field]} from {conflict.sourceLabel}
                  </div>
                  <div className="text-ink-secondary mt-0.5">
                    Current: <strong>{career.identity[conflict.field] || "(empty)"}</strong> · Incoming:{" "}
                    <strong>{conflict.incomingValue}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      void onSaveCareer(
                        resolveIdentityFieldConflict(master, conflict, "keep-current"),
                        "Kept confirmed identity value",
                      )
                    }
                  >
                    Keep current
                  </Button>
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={() =>
                      void onSaveCareer(
                        resolveIdentityFieldConflict(master, conflict, "use-incoming"),
                        `Updated ${IDENTITY_FIELD_LABELS[conflict.field]}`,
                      )
                    }
                  >
                    Use incoming
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="divide-y divide-line-subtle">
          {identityFields.map(({ key, value, optionalEmpty }) => {
            const prov = career.identity.fieldProvenance?.[key];
            const isEditing = editingIdentityField === key;
            if (optionalEmpty && !value && !isEditing && key === "preferredName") {
              return (
                <div key={key} className="flex items-center justify-between gap-2 py-2.5 font-caption1">
                  <span className="text-ink-muted">Preferred name (optional)</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setEditingIdentityField(key);
                      setIdentityDraft(value);
                    }}
                  >
                    Add preferred name
                  </Button>
                </div>
              );
            }
            return (
              <div key={key} className="flex flex-wrap items-center justify-between gap-3 py-2.5 font-caption1">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-ink-muted w-32 shrink-0">{IDENTITY_FIELD_LABELS[key]}</span>
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2 flex-1">
                        <input
                          type="text"
                          aria-label={`Edit ${IDENTITY_FIELD_LABELS[key]}`}
                          value={identityDraft}
                          onChange={(e) => setIdentityDraft(e.target.value)}
                          className="h-8 min-w-[220px] flex-1 rounded-md border border-accent-border bg-bg-surface px-2.5 font-body text-ink-primary outline-none"
                        />
                        <Button
                          variant="primary"
                          size="xs"
                          onClick={() => {
                            if (!master) return;
                            const next = updateIdentityField(master, key, identityDraft, {
                              confirm: true,
                            });
                            setEditingIdentityField(null);
                            void onSaveCareer(next, `Confirmed ${IDENTITY_FIELD_LABELS[key]}`);
                          }}
                        >
                          Confirm &amp; Save
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setEditingIdentityField(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <>
                        <span className="font-body-strong text-ink-primary">
                          {value || <span className="font-normal text-ink-muted">Not set</span>}
                        </span>
                        {value && (
                          <StatusPill
                            tone={prov?.verification === "ai-suggested" ? "warning" : "success"}
                          >
                            {prov?.verification === "ai-suggested" ? "Unconfirmed" : "Confirmed"}
                          </StatusPill>
                        )}
                      </>
                    )}
                  </div>
                  {!isEditing && value && (
                    <div className="text-ink-muted pl-0 sm:pl-34 font-caption2">
                      Source: {prov?.sourceLabel || "Career Profile"}
                      {prov?.sources && prov.sources.length > 1
                        ? ` (+${prov.sources.length - 1} matching source${prov.sources.length - 1 === 1 ? "" : "s"})`
                        : ""}
                    </div>
                  )}
                </div>
                {!isEditing && (
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={`Edit ${IDENTITY_FIELD_LABELS[key]}`}
                    onClick={() => {
                      setEditingIdentityField(key);
                      setIdentityDraft(value);
                    }}
                  >
                    <Edit size={12} strokeWidth={ICON_STROKE} />
                    <span>{value ? "Edit" : "Set"}</span>
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* 3. Single Authoritative Professional Summary Card */}
      {master && (
        <Card variant="borderless" className="p-4 space-y-3.5" data-testid="professional-summary-card">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line-subtle pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                  Professional Summary
                </h3>
                {profSummary && (
                  <StatusPill
                    tone={
                      profSummary.state === "confirmed"
                        ? "success"
                        : profSummary.state === "user-edited"
                          ? "accent"
                          : "warning"
                    }
                  >
                    {profSummary.state === "confirmed"
                      ? "Confirmed"
                      : profSummary.state === "user-edited"
                        ? "User-edited"
                        : "AI draft (needs confirmation)"}
                  </StatusPill>
                )}
                {staleSummary && (
                  <StatusPill tone="warning">
                    May be outdated (facts changed)
                  </StatusPill>
                )}
              </div>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                One canonical summary built from your verified profile — never duplicated as separate facts.
              </p>
            </div>
            {profSummary && (
              <Switch
                label="Include Professional Summary in AI context"
                checked={profSummary.includeInAiContext}
                onChange={(val) =>
                  void onSaveCareer({
                    ...master,
                    professionalSummary: {
                      ...profSummary,
                      includeInAiContext: val,
                    },
                  })
                }
              />
            )}
          </div>

          {/* Pending Draft Preview (when user generated/regenerated without silently overwriting!) */}
          {profSummary?.pendingDraft && (
            <div
              className="rounded-lg border border-accent-border bg-accent-soft/40 p-3.5 space-y-3"
              data-testid="summary-draft-preview"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-body-strong text-ink-primary">
                  Proposed Summary Preview ({profSummary.pendingDraft.mode === "ai" ? "AI draft" : "Synthesized from confirmed facts"})
                </span>
                <span className="font-caption2 text-ink-muted">
                  Review before updating your saved summary
                </span>
              </div>
              <Textarea
                label="Review or refine draft summary"
                value={draftEditText ?? profSummary.pendingDraft.text}
                onChange={(e) => setDraftEditText(e.target.value)}
                rows={4}
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraftEditText(null);
                    void onSaveCareer(
                      applyProfessionalSummaryDraft(master, { decision: "discard" }),
                      "Discarded draft",
                    );
                  }}
                >
                  Discard
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const edited = draftEditText ?? profSummary.pendingDraft?.text;
                    setDraftEditText(null);
                    void onSaveCareer(
                      applyProfessionalSummaryDraft(master, {
                        decision: "save-draft",
                        editedText: edited,
                      }),
                      "Saved as draft",
                    );
                  }}
                >
                  Save Draft
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const edited = draftEditText ?? profSummary.pendingDraft?.text;
                    setDraftEditText(null);
                    void onSaveCareer(
                      applyProfessionalSummaryDraft(master, {
                        decision: "confirm",
                        editedText: edited,
                      }),
                      "Confirmed Professional Summary",
                    );
                  }}
                >
                  <Check size={12} strokeWidth={2} />
                  <span>Confirm &amp; Save</span>
                </Button>
              </div>
            </div>
          )}

          {editingSummary ? (
            <div className="space-y-2.5">
              <Textarea
                label="Edit Professional Summary"
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                rows={5}
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setEditingSummary(false)}>
                  Cancel
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const next = updateProfessionalSummaryManually(master, summaryDraft, {
                      confirm: false,
                    });
                    setEditingSummary(false);
                    void onSaveCareer(next, "Saved edited summary");
                  }}
                >
                  Save Edit
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const next = updateProfessionalSummaryManually(master, summaryDraft, {
                      confirm: true,
                    });
                    setEditingSummary(false);
                    void onSaveCareer(next, "Confirmed Professional Summary");
                  }}
                >
                  Confirm &amp; Save
                </Button>
              </div>
            </div>
          ) : profSummary ? (
            <div className="space-y-3">
              <p className="font-body text-ink-primary leading-relaxed whitespace-pre-line">
                {profSummary.text}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-ink-muted font-caption2">
                <span>
                  Sources:{" "}
                  {profSummary.sources.length > 0
                    ? profSummary.sources.map((s) => s.sourceLabel).join(" · ")
                    : profSummary.sourceLabel}{" "}
                  · Updated {formatShortDate(profSummary.updatedAt)}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {profSummary.state === "ai-draft" && !profSummary.pendingDraft && (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          void onSaveCareer(
                            applyProfessionalSummaryDraft(master, { decision: "discard" }),
                            "Discarded unconfirmed summary",
                          )
                        }
                      >
                        Discard
                      </Button>
                      <Button
                        variant="primary"
                        size="xs"
                        onClick={() =>
                          void onSaveCareer(
                            applyProfessionalSummaryDraft(master, { decision: "confirm" }),
                            "Confirmed Professional Summary",
                          )
                        }
                      >
                        <Check size={12} strokeWidth={2} />
                        <span>Confirm summary</span>
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setSummaryDraft(profSummary.text);
                      setEditingSummary(true);
                    }}
                  >
                    <Edit size={12} strokeWidth={ICON_STROKE} />
                    <span>Edit</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={handleGenerateLocalSummary}
                  >
                    <RefreshCw size={12} strokeWidth={ICON_STROKE} />
                    <span>Regenerate from facts</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={generatingAiSummary}
                    onClick={() => void handleGenerateAiSummary()}
                  >
                    {generatingAiSummary ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Sparkles size={12} strokeWidth={ICON_STROKE} />
                    )}
                    <span>Draft with AI</span>
                  </Button>
                </div>
              </div>

              {(profSummary.sourceFactLabels?.length ?? 0) > 0 && (
                <Disclosure summary={`Source facts (${profSummary.sourceFactLabels!.length})`}>
                  <ul className="space-y-1 font-caption1 text-ink-secondary pt-1">
                    {profSummary.sourceFactLabels!.map((lbl, idx) => (
                      <li key={idx}>• {lbl}</li>
                    ))}
                  </ul>
                </Disclosure>
              )}

              {profSummary.history.length > 0 && (
                <Disclosure summary={`Previous versions (${profSummary.history.length})`}>
                  <div className="space-y-2 pt-1">
                    {[...profSummary.history].reverse().map((ver) => (
                      <div
                        key={ver.id}
                        className="rounded-lg bg-bg-subtle p-2.5 space-y-1 font-caption1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-ink-primary">
                            {formatShortDate(ver.savedAt)} · {ver.sourceLabel}
                          </span>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() =>
                              void onSaveCareer(
                                restoreProfessionalSummaryVersion(master, ver.id),
                                "Restored previous Professional Summary",
                              )
                            }
                          >
                            <RotateCcw size={12} strokeWidth={ICON_STROKE} />
                            <span>Restore</span>
                          </Button>
                        </div>
                        <p className="text-ink-secondary line-clamp-3">{ver.text}</p>
                      </div>
                    ))}
                  </div>
                </Disclosure>
              )}
            </div>
          ) : (
            <div className="rounded-lg bg-bg-subtle p-3.5 flex flex-wrap items-center justify-between gap-3">
              <p className="font-caption1 text-ink-secondary">
                No Professional Summary saved yet. Generate one from your confirmed career records or write your own.
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="primary" size="sm" onClick={handleGenerateLocalSummary}>
                  Generate from confirmed facts
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={generatingAiSummary}
                  onClick={() => void handleGenerateAiSummary()}
                >
                  Draft with AI
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSummaryDraft("");
                    setEditingSummary(true);
                  }}
                >
                  Write manually
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 4. AI Context Inspector ("What Eave sends to AI") & Preferences */}
      <Card variant="borderless" className="p-4 space-y-4" data-testid="ai-context-inspector-card">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line-subtle pb-3">
          <div className="flex items-center gap-2">
            <Eye size={16} strokeWidth={ICON_STROKE} className="text-ink-muted" />
            <div>
              <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                What Eave sends to AI
              </h3>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
                Preview exactly which confirmed records match each mode within your context budget.
              </p>
            </div>
          </div>
          <span className="font-caption2 text-ink-muted tabular-nums">
            {contextInspection.includedItems.length} selected · ~{contextInspection.estimatedTokens} / {contextInspection.tokenBudget} tokens
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-bg-subtle p-1">
            {INSPECTOR_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setInspectorMode(m.id)}
                className={`rounded-md px-2.5 py-1 font-caption2 transition-colors ${
                  inspectorMode === m.id
                    ? "bg-bg-surface font-medium text-ink-primary shadow-xs"
                    : "text-ink-muted hover:text-ink-primary"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="min-w-[200px] flex-1">
            <Input
              label="Sample prompt or focus topic (optional)"
              placeholder="e.g., distributed systems, React, system design..."
              value={inspectorQuery}
              onChange={(e) => setInspectorQuery(e.target.value)}
            />
          </div>
        </div>

        {contextInspection.disabledReason ? (
          <Notice
            tone="warning"
            compact
            message={
              contextInspection.disabledReason === "disabled-globally"
                ? "Career Memory injection is turned off — zero records will be sent to AI."
                : contextInspection.disabledReason === "disabled-for-mode"
                  ? `Career Memory is paused for ${PERSONA_LABELS[inspectorMode]} mode.`
                  : "No active confirmed records match this mode yet."
            }
          />
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 font-caption2 text-ink-muted">
              <span>Included items ({contextInspection.includedItems.length}):</span>
              <span>Excluded unverified: {contextInspection.excludedCounts.unverified}</span>
              <span>· Excluded by you: {contextInspection.excludedCounts.excludedByUser}</span>
              <span>· Archived: {contextInspection.excludedCounts.archived}</span>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {contextInspection.includedItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg bg-bg-subtle px-3 py-2 font-caption1 space-y-0.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink-primary">{item.label}</span>
                    <span className="font-caption2 text-ink-muted">
                      {item.reason} · ~{item.tokens} tok
                    </span>
                  </div>
                  <p className="text-ink-secondary line-clamp-2">{item.snippet}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <Disclosure summary="When Career Memory is used & external AI settings">
          <div className="space-y-4 pt-2">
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

            <div className="border-t border-line-subtle pt-3 space-y-3">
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

              <div>
                <label className="block font-caption2 font-medium text-ink-secondary mb-2">
                  Context detail level
                </label>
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
          </div>
        </Disclosure>
      </Card>

      {/* 5. Pending Suggestions Queue */}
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
            message="No pending suggestions. Facts proposed from conversations or workflows appear here for review."
          />
        ) : (
          <VirtualList
            items={pendingSuggestions}
            itemKey={(s) => s.id}
            estimatedItemHeight={200}
            role="list"
            ariaLabel="Pending suggestions"
            className="space-y-2.5"
            renderItem={(s) => {
              const isEditing = editingSuggestionId === s.id;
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
                      value={editSuggestionText}
                      onChange={(e) => setEditSuggestionText(e.target.value)}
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
                          setEditingSuggestionId(s.id);
                          setEditSuggestionText(s.content);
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
                          editedContent: isEditing ? editSuggestionText : undefined,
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
                          editedContent: isEditing ? editSuggestionText : undefined,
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

      {/* Unverified Structured Records awaiting confirmation */}
      {unverifiedStructuredCount > 0 && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div>
            <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
              Records Awaiting Confirmation ({unverifiedStructuredCount})
            </h3>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Imported records kept isolated from AI prompts until you confirm or discard them.
            </p>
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
                        "Dismissed unconfirmed summary",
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
                        "Confirmed note",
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
                        "Dismissed project",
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
                        `Confirmed "${prj.name}"`,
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

      {/* 6. Categorized Confirmed Facts Browser (all categories, deduplicated, searchable) */}
      <Card variant="borderless" className="p-4 space-y-4" data-testid="confirmed-facts-browser">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
              Confirmed Facts ({factRows.filter((r) => !r.provenance.archived).length}
              {profSummary && profSummary.state !== "ai-draft" ? " + Summary" : ""})
            </h3>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Toggle AI inclusion, inspect source history, archive outdated items, or remove records.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-ink-muted" />
            <input
              type="text"
              aria-label="Filter confirmed facts"
              placeholder="Search facts or sources..."
              value={factSearch}
              onChange={(e) => setFactSearch(e.target.value)}
              className="h-8 w-full rounded-md border border-line-subtle bg-bg-subtle pl-8 pr-2.5 font-caption1 text-ink-primary placeholder:text-ink-muted focus:border-accent-border focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Fact categories">
          {(
            [
              { id: "all", label: `All (${factRows.filter((r) => !r.provenance.archived).length})` },
              { id: "experience", label: `Experience (${memoryReadiness.byCategory.experience})` },
              { id: "skills", label: `Skills (${memoryReadiness.byCategory.skills})` },
              { id: "projects", label: `Projects (${memoryReadiness.byCategory.projects})` },
              { id: "education", label: `Education (${memoryReadiness.byCategory.education})` },
              {
                id: "metrics-notes",
                label: `Metrics & Notes (${
                  memoryReadiness.byCategory.metrics +
                  memoryReadiness.byCategory.notes +
                  memoryReadiness.byCategory.certifications +
                  memoryReadiness.byCategory.languages
                })`,
              },
              ...(memoryReadiness.archivedCount > 0
                ? [{ id: "archived" as FactCategoryFilter, label: `Archived (${memoryReadiness.archivedCount})` }]
                : []),
            ] as Array<{ id: FactCategoryFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={categoryFilter === tab.id}
              onClick={() => setCategoryFilter(tab.id)}
              className={`rounded-md px-2.5 py-1 font-caption2 transition-colors ${
                categoryFilter === tab.id
                  ? "bg-accent-soft font-medium text-accent-text border border-accent-border"
                  : "bg-bg-subtle text-ink-secondary hover:text-ink-primary border border-transparent"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filteredFactRows.length === 0 ? (
          <Notice
            tone="info"
            compact
            message={
              factSearch
                ? "No confirmed facts match your search filter."
                : "No records in this category yet."
            }
          />
        ) : (
          <VirtualList
            items={filteredFactRows}
            itemKey={(r) => `${r.kind}:${r.id}`}
            estimatedItemHeight={90}
            role="list"
            ariaLabel="Confirmed career facts"
            className="space-y-2 max-h-[420px] overflow-y-auto pr-1"
            renderItem={(row) => (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                      {row.title}
                    </span>
                    <span className={`${semanticClasses.type.caption2} text-ink-muted`}>
                      {row.categoryLabel}
                    </span>
                    <span
                      className={`${semanticClasses.type.caption2} font-medium ${
                        row.provenance.verification === "user-estimate"
                          ? semanticClasses.status.warning.text
                          : semanticClasses.status.success.text
                      }`}
                    >
                      {row.provenance.verification === "user-estimate" ? "User estimate" : "Confirmed"}
                    </span>
                  </div>
                  {row.detail && (
                    <p className={`${semanticClasses.text.secondary} line-clamp-2`}>{row.detail}</p>
                  )}
                  <div className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted} flex items-center gap-1`}>
                    <Clock size={10} />
                    <span>
                      {row.sourcesText} · {formatShortDate(row.provenance.lastConfirmedAt ?? row.provenance.updatedAt)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!row.provenance.archived && (
                    <Switch
                      label={`Include ${row.title} in AI context`}
                      hideLabel
                      checked={row.provenance.includeInAiContext}
                      onChange={(val) => updateRowProvenance(row, { includeInAiContext: val })}
                    />
                  )}
                  <button
                    type="button"
                    aria-label={row.provenance.archived ? `Restore ${row.title}` : `Archive ${row.title}`}
                    title={row.provenance.archived ? "Restore from archive" : "Archive record"}
                    className="rounded p-1 text-ink-muted hover:text-ink-primary"
                    onClick={() => updateRowProvenance(row, { archived: !row.provenance.archived })}
                  >
                    {row.provenance.archived ? (
                      <RotateCcw size={12} strokeWidth={ICON_STROKE} />
                    ) : (
                      <Archive size={12} strokeWidth={ICON_STROKE} />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${row.title}`}
                    title="Delete record"
                    className="rounded p-1 text-ink-muted hover:text-state-error"
                    onClick={() => deleteFactRow(row)}
                  >
                    <Trash2 size={12} strokeWidth={ICON_STROKE} />
                  </button>
                </div>
              </div>
            )}
          />
        )}

        {/* Source Management & CV Replacement Explanation */}
        <Disclosure summary={`Imported sources & CV replacement policy (${career.sourceDocuments.length})`}>
          <div className="space-y-3 pt-2 font-caption1">
            <p className="text-ink-secondary">
              Replacing a CV updates only that CV draft and preserves the previous version in CV version history. Your confirmed identity, edited Professional Summary, and independent Career Memory records remain safe unless you explicitly confirm new changes.
            </p>
            {career.sourceDocuments.length === 0 ? (
              <p className="text-ink-muted">No source documents imported yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {career.sourceDocuments.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-bg-subtle px-3 py-1.5"
                  >
                    <span className="inline-flex items-center gap-1.5 text-ink-primary font-medium">
                      <FileText size={12} />
                      <span>{doc.fileName}</span>
                    </span>
                    <span className="font-caption2 text-ink-muted">
                      {doc.format.toUpperCase()} · Imported {formatShortDate(doc.importedAt)}
                      {doc.binaryPreserved ? " · Original preserved" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {onOpenCvStudio && (
              <Button variant="secondary" size="xs" onClick={onOpenCvStudio}>
                Manage CVs in CV Studio
              </Button>
            )}
          </div>
        </Disclosure>
      </Card>
    </div>
  );
}
