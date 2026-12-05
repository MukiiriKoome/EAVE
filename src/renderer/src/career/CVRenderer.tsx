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
      {runs.map((run, idx) =>
        run.bold ? <strong key={idx}>{run.text}</strong> : <span key={idx}>{run.text}</span>,
      )}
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
        if (block.type === "ul") {
          return (
            <ul key={idx}>
              {block.items.map((item, j) => (
                <li key={j}>
                  <InlineRuns text={item} />
                </li>
              ))}
            </ul>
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

  // Crisp white CV sheet in both light and dark application themes
  const paperBackground = "#ffffff";
  const paperInk = "#111827";

  if (!content.trim()) {
    return (
      <div
        className={`rounded-xl shadow-xl p-8 md:p-12 ${className}`}
        style={{
          width: "210mm",
          minHeight: "297mm",
          boxSizing: "border-box",
          backgroundColor: paperBackground,
          color: paperInk,
        }}
      >
        <div className="text-center py-12" style={{ color: "#6b7280" }}>
          <p className="font-medium text-lg">No CV content to display</p>
          <p className="text-sm mt-1">Create a Master CV or tailored version to see it rendered here.</p>
        </div>
      </div>
    );
  }

  return (
    <article
      className={`cv-document ${printMode ? "cv-document--print p-0" : "p-8 md:p-12"} rounded-xl shadow-xl ${className}`}
      style={{
        width: "210mm",
        minHeight: "297mm",
        boxSizing: "border-box",
        backgroundColor: paperBackground,
        color: paperInk,
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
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