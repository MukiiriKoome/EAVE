import { useMemo } from "react";
import {
  CAREER_SCHEMA_VERSION_LEGACY,
  type CareerProfileUnion,
  type MasterExperience,
  type MasterSkill,
  type MasterEducation,
  type MasterProject,
  type MasterCertification,
  type MasterSummary,
  type MasterIdentity,
  type MasterLanguage,
  type MasterMetric,
  isMasterProfile,
  composeMasterResumeMarkdown,
} from "@shared/career";
import {
  parseAtsInlineRuns,
  parseAtsMarkdownBlocks,
} from "@shared/careerLocalAnalysis";
import type { MasterCVDraft } from "@shared/career";
import { semanticClasses, cvPaperTokens } from "../lib/tokens";

/** Props for CVRenderer - can render either a CV draft or the full MasterProfile */
interface CVRendererProps {
  /** The CV draft to render (for tailored/specialized versions) */
  cvDraft?: MasterCVDraft;
  /** The full MasterProfile (for Master CV rendering) */
  masterProfile?: MasterProfile;
  /** Optional title override */
  title?: string;
  /** Whether to render in print/PDF mode (removes interactive elements) */
  printMode?: boolean;
  /** Custom className for the root element */
  className?: string;
}

/** Type for the data we need from MasterProfile for rendering */
interface MasterProfile {
  identity: MasterIdentity;
  summaries: MasterSummary[];
  experience: MasterExperience[];
  skills: MasterSkill[];
  education: MasterEducation[];
  certifications: MasterCertification[];
  projects: MasterProject[];
  languages: MasterLanguage[];
  verifiedMetrics: MasterMetric[];
}

function InlineRuns({ text }: { text: string }): JSX.Element {
  const runs = parseAtsInlineRuns(text);
  return (
    <>
      {runs.map((run, idx) => {
        if (run.href) {
          return (
            <a key={idx} href={run.href} target="_blank" rel="noreferrer noopener">
              {run.text}
            </a>
          );
        }
        if (run.code) return <code key={idx}>{run.text}</code>;
        if (run.bold) return <strong key={idx}>{run.text}</strong>;
        if (run.italic) return <em key={idx}>{run.text}</em>;
        return <span key={idx}>{run.text}</span>;
      })}
    </>
  );
}

/**
 * Pure React ATS CV document renderer scoped to `.eave-cv-sheet`.
 * Never injects global `<style>` or unescaped HTML into the application DOM.
 */
export function CvDocumentBody({
  markdown,
  className = "",
}: {
  markdown: string;
  className?: string;
}): JSX.Element {
  const blocks = useMemo(() => parseAtsMarkdownBlocks(markdown), [markdown]);
  return (
    <div className={`eave-cv-sheet ${className}`.trim()}>
      {blocks.map((block, idx) => {
        if (block.type === "hr") {
          return <hr key={idx} />;
        }
        if (block.type === "ul" || block.type === "ol") {
          const ListTag = block.type;
          return (
            <ListTag key={idx}>
              {block.items.map((item, j) => (
                <li key={j}>
                  <InlineRuns text={item} />
                </li>
              ))}
            </ListTag>
          );
        }
        if (block.type === "table") {
          return (
            <table key={idx}>
              <thead>
                <tr>
                  {block.headers.map((h, hIdx) => (
                    <th key={hIdx}>
                      <InlineRuns text={h} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx}>
                        <InlineRuns text={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }
        if (block.type === "h3") {
          return (
            <h3 key={idx} className={block.dateSuffix ? "eave-cv-role-row" : undefined}>
              <span>
                <InlineRuns text={block.text} />
              </span>
              {block.dateSuffix && <span className="eave-cv-role-date">{block.dateSuffix}</span>}
            </h3>
          );
        }
        const Tag = block.type;
        return (
          <Tag key={idx}>
            <InlineRuns text={block.text} />
          </Tag>
        );
      })}
    </div>
  );
}

/** Render the CV as a professional document */
export function CVRenderer({
  cvDraft,
  masterProfile,
  title,
  printMode = false,
  className = "",
}: CVRendererProps): JSX.Element {
  // Determine which content to render
  const content = useMemo(() => {
    if (cvDraft) {
      return cvDraft.contentMarkdown;
    }
    if (masterProfile) {
      // Convert MasterProfile to CareerProfile format for composeMasterResumeMarkdown
      const careerProfile: CareerProfileUnion = {
        schemaVersion: CAREER_SCHEMA_VERSION_LEGACY,
        updatedAt: Date.now(),
        identity: masterProfile.identity,
        summaries: masterProfile.summaries.map(s => ({
          id: s.id,
          label: s.label,
          text: s.text,
          provenance: {
            sourceType: "manual",
            sourceLabel: "Master CV",
            addedAt: s.provenance.addedAt,
            updatedAt: s.provenance.updatedAt,
            lastConfirmedAt: s.provenance.lastConfirmedAt,
            verification: s.provenance.verification,
            includeInAiContext: s.provenance.includeInAiContext,
          },
        })),
        experience: masterProfile.experience.map(e => ({
          id: e.id,
          role: e.role,
          company: e.company,
          location: e.location,
          startDate: e.startDate,
          endDate: e.endDate,
          current: e.current,
          summary: e.summary,
          responsibilities: e.responsibilities,
          bullets: e.bullets.map(b => ({
            id: b.id,
            text: b.text,
            provenance: {
              sourceType: b.provenance.sourceType,
              sourceLabel: b.provenance.sourceLabel,
              addedAt: b.provenance.addedAt,
              updatedAt: b.provenance.updatedAt,
              lastConfirmedAt: b.provenance.lastConfirmedAt,
              verification: b.provenance.verification,
              includeInAiContext: b.provenance.includeInAiContext,
            },
          })),
          skillsUsed: e.skillsUsed,
          provenance: {
            sourceType: e.provenance.sourceType,
            sourceLabel: e.provenance.sourceLabel,
            addedAt: e.provenance.addedAt,
            updatedAt: e.provenance.updatedAt,
            lastConfirmedAt: e.provenance.lastConfirmedAt,
            verification: e.provenance.verification,
            includeInAiContext: e.provenance.includeInAiContext,
          },
        })),
        achievements: [],
        skills: masterProfile.skills.map(s => ({
          id: s.id,
          name: s.name,
          category: s.category,
          proficiency: s.proficiency,
          evidence: s.evidence,
          provenance: {
            sourceType: s.provenance.sourceType,
            sourceLabel: s.provenance.sourceLabel,
            addedAt: s.provenance.addedAt,
            updatedAt: s.provenance.updatedAt,
            lastConfirmedAt: s.provenance.lastConfirmedAt,
            verification: s.provenance.verification,
            includeInAiContext: s.provenance.includeInAiContext,
          },
        })),
        education: masterProfile.education.map(e => ({
          id: e.id,
          institution: e.institution,
          degree: e.degree,
          dateRange: e.dateRange,
          details: e.details,
          provenance: {
            sourceType: e.provenance.sourceType,
            sourceLabel: e.provenance.sourceLabel,
            addedAt: e.provenance.addedAt,
            updatedAt: e.provenance.updatedAt,
            lastConfirmedAt: e.provenance.lastConfirmedAt,
            verification: e.provenance.verification,
            includeInAiContext: e.provenance.includeInAiContext,
          },
        })),
        certifications: masterProfile.certifications.map(c => ({
          id: c.id,
          name: c.name,
          issuer: c.issuer,
          date: c.date,
          provenance: {
            sourceType: c.provenance.sourceType,
            sourceLabel: c.provenance.sourceLabel,
            addedAt: c.provenance.addedAt,
            updatedAt: c.provenance.updatedAt,
            lastConfirmedAt: c.provenance.lastConfirmedAt,
            verification: c.provenance.verification,
            includeInAiContext: c.provenance.includeInAiContext,
          },
        })),
        projects: masterProfile.projects.map(p => ({
          id: p.id,
          name: p.name,
          description: p.description,
          technologies: p.technologies,
          url: p.url,
          provenance: {
            sourceType: p.provenance.sourceType,
            sourceLabel: p.provenance.sourceLabel,
            addedAt: p.provenance.addedAt,
            updatedAt: p.provenance.updatedAt,
            lastConfirmedAt: p.provenance.lastConfirmedAt,
            verification: p.provenance.verification,
            includeInAiContext: p.provenance.includeInAiContext,
          },
        })),
        publicationsAndAwards: [],
        languages: masterProfile.languages.map(l => l.name),
        targetRoles: [],
        verifiedMetrics: masterProfile.verifiedMetrics.map(m => ({
          id: m.id,
          label: m.label,
          value: m.value,
          unit: m.unit,
          timeframe: m.timeframe,
          basisNote: "",
          isEstimate: m.isEstimate,
          provenance: {
            sourceType: "manual",
            sourceLabel: "Master CV",
            addedAt: Date.now(),
            updatedAt: Date.now(),
            lastConfirmedAt: Date.now(),
            verification: "user-confirmed",
            includeInAiContext: true,
          },
        })),
        careerFacts: [],
        sourceDocuments: [],
        resumeVersions: [],
        jobAnalyses: [],
        materials: [],
        pendingSuggestions: [],
        contextSettings: {
          enabled: true,
          allowedModes: { interview: true, coding: true, meeting: true, sales: true, custom: true, lecture: false },
          maxContextTokens: 600,
          allowExternalAiProcessing: false,
        },
      };
      return composeMasterResumeMarkdown(careerProfile);
    }
    return "";
  }, [cvDraft, masterProfile]);

  if (!content.trim()) {
    return (
      <div className={`${semanticClasses.shadow.card} ${semanticClasses.space.p[4]} md:${semanticClasses.space.p[6]} ${semanticClasses.radius.lg} ${className}`} style={{ width: "100%", boxSizing: "border-box" }}>
        <div className="text-center py-12" style={{ color: "var(--cv-paper-muted)" }}>
          <p className="font-medium text-lg">No CV content to display</p>
          <p className="text-sm mt-1">Create a Master CV or tailored version to see it rendered here.</p>
        </div>
      </div>
    );
  }

  return (
    <article
      className={`cv-document ${printMode ? "cv-document--print p-0" : `${semanticClasses.space.p[4]} md:${semanticClasses.space.p[6]}`} ${semanticClasses.shadow.card} ${semanticClasses.radius.lg} ${className}`}
      style={{
        width: "100%",
        maxWidth: "210mm",
        boxSizing: "border-box",
        margin: "0 auto",
        backgroundColor: cvPaperTokens.bg,
        color: cvPaperTokens.ink,
      }}
      role="document"
      aria-label={title || "Curriculum Vitae"}
    >
      <CvDocumentBody markdown={content} />
    </article>
  );
}

/** Helper to get a MasterProfile from CareerProfileUnion */
export function getMasterProfile(career: CareerProfileUnion): MasterProfile | null {
  if (isMasterProfile(career)) {
    return {
      identity: career.identity,
      summaries: career.summaries,
      experience: career.experience,
      skills: career.skills,
      education: career.education,
      certifications: career.certifications,
      projects: career.projects,
      languages: career.languages,
      verifiedMetrics: career.verifiedMetrics,
    };
  }
  return null;
}