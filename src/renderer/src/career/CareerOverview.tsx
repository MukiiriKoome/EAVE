import { isCareerProfile, type CareerProfileUnion } from "@shared/career";
import { countPopulatedProfileFields } from "@shared/profile";
import type { UserProfile } from "@shared/types";
import {
  Briefcase,
  FileText,
  GraduationCap,
  ICON_STROKE,
  Target,
  Upload,
} from "../components/icons";
import { Button, Card, Notice } from "../components/ui";
import { formatShortDate } from "./careerUiHelpers";

interface Props {
  career: CareerProfileUnion;
  persistentProfile: UserProfile;
  onNavigate: (section: string) => void;
  onOpenImport: () => void;
}

export function CareerOverview({
  career,
  persistentProfile,
  onNavigate,
  onOpenImport,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);
  const hasCareerRecords =
    Boolean(career.identity.headline) ||
    career.experience.length > 0 ||
    career.skills.length > 0 ||
    (isV1 ? career.resumeVersions.length : career.cvDrafts.length) > 0;

  const activeVersions = isV1
    ? career.resumeVersions.filter((v) => v.status !== "archived")
    : career.cvDrafts.filter((v) => v.status !== "archived");
  const persistentCount = countPopulatedProfileFields(persistentProfile);
  const pendingCount = isV1 ? career.pendingSuggestions.length : 0;

  return (
    <div className="space-y-5">
      {!hasCareerRecords ? (
        <Card variant="tint" className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-[520px] space-y-2">
              <h2 className="font-title2 font-semibold tracking-[-0.015em] text-ink-primary">
                Build your verified career source of truth
              </h2>
              <p className="font-body leading-relaxed text-ink-secondary">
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
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-subtle bg-bg-surface p-4">
          <div className="min-w-0">
            <h2 className="truncate font-title2 font-semibold text-ink-primary">
              {career.identity.fullName || "Career Workspace"}
            </h2>
            {career.identity.headline && (
              <p className="mt-1 font-body text-ink-secondary">{career.identity.headline}</p>
            )}
            {career.identity.targetCountry && (
              <p className="mt-1 font-caption1 text-ink-muted">Market: {career.identity.targetCountry}</p>
            )}
            <p className="mt-1 font-caption1 text-ink-muted">
              Last updated {formatShortDate(career.updatedAt)} · Stored locally in{" "}
              <code className="font-mono font-caption2">career-profile.json</code>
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
          <div className="font-title3 font-semibold text-ink-primary">
            {career.experience.length} roles · {career.skills.length} skills
          </div>
          <p className="font-caption1 text-ink-secondary">
            {isV1 ? career.achievements.length : 0} achievements · {career.projects.length} projects ·{" "}
            {career.education.length} education
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="font-title3 font-semibold text-ink-primary">
            {persistentCount} / 5 fields set
          </div>
          <p className="font-caption1 text-ink-secondary">
            Mode-filtered summary reused across sessions; synced only when you choose.
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="font-title3 font-semibold text-ink-primary">
            {activeVersions.length} version{activeVersions.length === 1 ? "" : "s"} ·{" "}
            {career.jobAnalyses.length} job{career.jobAnalyses.length === 1 ? "" : "s"}
          </div>
          <p className="font-caption1 text-ink-secondary">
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
            title: "My career profile",
            desc: "Inspect and edit structured experience, confirmed achievements, verified metrics, skills with evidence, education, and source CVs.",
          },
          {
            sec: "studio" as const,
            icon: FileText,
            title: "Resume studio",
            desc: "Run heuristic ATS checks, rewrite weak bullets, quantify missing metrics cleanly, switch specialty tracks (Tech, Executive, Academic, Creative, Pivot), and export.",
          },
          {
            sec: "job-match" as const,
            icon: Target,
            title: "Job match & tailoring",
            desc: "Analyze a job posting against verified records, spot requirements needing confirmation vs. real gaps, tailor cleanly, and send to Live Interview Session.",
          },
          {
            sec: "applications" as const,
            icon: Briefcase,
            title: "Applications, versions & offers",
            desc: "Manage Master & tailored CV versions with diff history, draft cover letters, LinkedIn narratives, case studies, references, and multi-currency offer comparisons.",
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.sec}
              className="group rounded-lg border border-line-subtle bg-bg-surface p-4 text-left transition-colors hover:border-line-strong hover:bg-bg-elevated focus-within:outline-none focus-within:ring-2 focus-within:ring-accent/45 cursor-pointer"
              onClick={() => onNavigate(item.sec)}
            >
              <button
                type="button"
                className="w-full text-left px-space-3 focus-visible:outline-none focus-visible:ring-0"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate(item.sec);
                }}
                aria-label={item.title}
              >
                <div className="flex items-center gap-2.5">
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent-tint text-accent-text">
                    <Icon size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                  </span>
                  <span className="font-body-strong font-semibold text-ink-primary group-hover:text-accent-text">
                    {item.title}
                  </span>
                </div>
              </button>
              <p className="mt-2 font-caption1 leading-relaxed text-ink-secondary">{item.desc}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
