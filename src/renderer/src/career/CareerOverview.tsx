import type { CareerProfile } from "@shared/career";
import { countPopulatedProfileFields } from "@shared/profile";
import type { UserProfile } from "@shared/types";
import {
  Briefcase,
  FileText,
  GraduationCap,
  ICON_STROKE,
  Layers,
  ShieldCheck,
  Sparkles,
  Target,
  Upload,
} from "../components/icons";
import { Button, Card, Notice, StatusPill } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";

export type CareerSection =
  | "overview"
  | "profile"
  | "studio"
  | "job-match"
  | "applications"
  | "interview"
  | "memory";

interface Props {
  career: CareerProfile;
  persistentProfile: UserProfile;
  onNavigate: (section: CareerSection) => void;
  onOpenImport: () => void;
}

export function CareerOverview({
  career,
  persistentProfile,
  onNavigate,
  onOpenImport,
}: Props): JSX.Element {
  const hasCareerRecords =
    Boolean(career.identity.headline) ||
    career.experience.length > 0 ||
    career.skills.length > 0 ||
    career.resumeVersions.length > 0;

  const activeVersions = career.resumeVersions.filter((v) => v.status !== "archived");
  const persistentCount = countPopulatedProfileFields(persistentProfile);
  const pendingCount = career.pendingSuggestions.length;

  return (
    <div className="space-y-5">
      {!hasCareerRecords ? (
        <Card variant="tint" className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-[520px] space-y-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-accent-text">
                <Sparkles size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Local-first Career Intelligence</span>
              </div>
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-ink-primary">
                Build your verified career source of truth
              </h2>
              <p className="text-[13px] leading-relaxed text-ink-secondary">
                Import your existing CV (PDF, DOCX, or TXT) or enter structured roles, achievements, skills, and target markets. Eave keeps verified facts separate from AI drafts and never adds unconfirmed claims.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button variant="primary" size="md" onClick={onOpenImport}>
                <Upload size={14} strokeWidth={ICON_STROKE} />
                <span>Import your CV</span>
              </Button>
              <Button variant="secondary" size="md" onClick={() => onNavigate("profile")}>
                Build manually
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-subtle bg-bg-surface p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[16px] font-semibold text-ink-primary">
                {career.identity.fullName || "Career Workspace"}
              </h2>
              {career.identity.headline && (
                <StatusPill tone="accent" dot={false}>
                  {career.identity.headline}
                </StatusPill>
              )}
              {career.identity.targetCountry && (
                <StatusPill tone="neutral" dot={false}>
                  Market: {career.identity.targetCountry}
                </StatusPill>
              )}
            </div>
            <p className="mt-1 text-[12px] text-ink-muted">
              Last updated {formatShortDate(career.updatedAt)} · Stored locally in{" "}
              <code className="font-mono text-[11px]">career-profile.json</code>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onOpenImport}>
              <Upload size={13} strokeWidth={ICON_STROKE} />
              <span>Import updated CV</span>
            </Button>
            <Button variant="primary" size="sm" onClick={() => onNavigate("job-match")}>
              <Target size={13} strokeWidth={ICON_STROKE} />
              <span>Analyze job &amp; tailor</span>
            </Button>
          </div>
        </div>
      )}

      {pendingCount > 0 && (
        <Notice
          tone="warning"
          compact
          title={`${pendingCount} pending career memory suggestion${pendingCount === 1 ? "" : "s"}`}
          message="Unapproved suggestions stay out of live AI prompts and resume drafts until you review them."
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate("memory")}>
              Review suggestions
            </Button>
          }
        />
      )}

      {/* Summary metrics across the 3 Eave memory/context layers */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-ink-muted">
            <span>Layer 1 · Career Source of Truth</span>
            <Layers size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </div>
          <div className="text-[18px] font-semibold text-ink-primary">
            {career.experience.length} roles · {career.skills.length} skills
          </div>
          <p className="text-[12px] text-ink-secondary">
            {career.achievements.length} achievements · {career.projects.length} projects ·{" "}
            {career.education.length} education
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-ink-muted">
            <span>Layer 2 · Persistent Profile</span>
            <ShieldCheck size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </div>
          <div className="text-[18px] font-semibold text-ink-primary">
            {persistentCount} / 5 fields set
          </div>
          <p className="text-[12px] text-ink-secondary">
            Mode-filtered summary reused across sessions; synced only when you choose.
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-ink-muted">
            <span>Resume Versions &amp; Jobs</span>
            <FileText size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </div>
          <div className="text-[18px] font-semibold text-ink-primary">
            {activeVersions.length} version{activeVersions.length === 1 ? "" : "s"} ·{" "}
            {career.jobAnalyses.length} job{career.jobAnalyses.length === 1 ? "" : "s"}
          </div>
          <p className="text-[12px] text-ink-secondary">
            Master CV plus role-tailored versions with history snapshots.
          </p>
        </Card>
      </div>

      {/* Focused workflow entry points (coherently grouped — never 20 tabs) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[
          {
            sec: "profile" as const,
            icon: GraduationCap,
            title: "My Career Profile",
            desc: "Inspect and edit structured experience, confirmed achievements, verified metrics, skills with evidence, education, and source CVs.",
          },
          {
            sec: "studio" as const,
            icon: FileText,
            title: "Resume Studio",
            desc: "Run heuristic ATS checks, rewrite weak bullets, quantify missing metrics cleanly, switch specialty tracks (Tech, Executive, Academic, Creative, Pivot), and export.",
          },
          {
            sec: "job-match" as const,
            icon: Target,
            title: "Job Match & Tailoring",
            desc: "Analyze a job posting against verified records, spot requirements needing confirmation vs. real gaps, tailor cleanly, and send to Live Interview Session.",
          },
          {
            sec: "applications" as const,
            icon: Briefcase,
            title: "Applications, Versions & Offers",
            desc: "Manage Master & tailored CV versions with diff history, draft cover letters, LinkedIn narratives, case studies, references, and multi-currency offer comparisons.",
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.sec}
              type="button"
              onClick={() => onNavigate(item.sec)}
              className="group rounded-xl border border-line-subtle bg-bg-surface p-4 text-left transition-colors hover:border-line-strong hover:bg-bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
            >
              <div className="flex items-center gap-2.5">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent-tint text-accent-text">
                  <Icon size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                </span>
                <span className="text-[13.5px] font-semibold text-ink-primary group-hover:text-accent-text">
                  {item.title}
                </span>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-secondary">{item.desc}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
