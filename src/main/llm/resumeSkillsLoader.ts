import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { CareerWorkflowId } from "../../shared/careerWorkflows";

export interface LoadedCareerSkill {
  skillId: string;
  workflowId: CareerWorkflowId;
  source: "local-skill-file" | "bundled-skill-spec";
  resolvedFrom: string;
  instructions: string;
}

const MAX_SKILL_FILE_BYTES = 128 * 1024;
const MAX_SKILL_INSTRUCTION_CHARS = 2_800;

const WORKFLOW_TO_SKILL_ID: Record<CareerWorkflowId, string> = {
  "resume-ats-optimizer": "resume-ats-optimizer",
  "resume-bullet-writer": "resume-bullet-writer",
  "resume-quantifier": "resume-quantifier",
  "resume-formatter": "resume-formatter",
  "resume-section-builder": "resume-section-builder",
  "job-description-analyzer": "job-description-analyzer",
  "resume-tailor": "resume-tailor",
  "resume-version-manager": "resume-version-manager",
  "offer-comparison-analyzer": "offer-comparison-analyzer",
  "cover-letter-generator": "cover-letter-generator",
  "linkedin-profile-optimizer": "linkedin-profile-optimizer",
  "portfolio-case-study-writer": "portfolio-case-study-writer",
  "reference-list-builder": "reference-list-builder",
  "interview-prep-generator": "interview-prep-generator",
  "salary-negotiation-prep": "salary-negotiation-prep",
  "tech-resume-optimizer": "tech-resume-optimizer",
  "executive-resume-writer": "executive-resume-writer",
  "academic-cv-builder": "academic-cv-builder",
  "creative-portfolio-resume": "creative-portfolio-resume",
  "career-changer-translator": "career-changer-translator",
  "cv-ai-import": "resume-section-builder",
  "professional-summary": "resume-section-builder",
};

/**
 * Compact verified ResumeSkills instruction baselines used ONLY when local disk
 * `SKILL.md` files are absent (e.g., packaged distribution on end-user systems).
 */
const BUNDLED_RESUME_SKILL_SPECS: Record<string, string> = {
  "resume-ats-optimizer":
    "Audit and optimize the CV for Applicant Tracking Systems: preserve standard linear single-column hierarchy, align section headings (Professional Summary, Skills, Experience, Education, Projects, Certifications), incorporate exact supported keywords naturally from the candidate's verified history or target JD without stuffing, use crisp MM/YYYY dates, and remove multi-column/table parser traps.",
  "resume-bullet-writer":
    "Transform passive job-duty bullets into strong achievement-focused statements using active verbs, STAR/CAR framing, and the X-Y-Z structure ('Accomplished X as measured by Y by doing Z'). Never invent metrics, team headcounts, or responsibilities missing from source records.",
  "resume-quantifier":
    "Identify bullets lacking measurable scope (cost, time saved, percentage change, scale/volume, SLA/quality, cadence) and tighten phrasing around verified figures already present. Where concrete metrics are missing, preserve factual accuracy and list crisp clarification questions under '## Needs Confirmation / Questions' rather than guessing numbers.",
  "resume-formatter":
    "Restructure CV Markdown into Eave's clean, single-column ATS-readable layout: `# Name`, `**Headline**`, single-line contact/links metadata, concise Summary, scannable Technical Skills grouping, chronological Experience with standardized `### Role — Company (Start – End)` headers and `- ` bullets, Projects, Education, Certifications, and preserved additional sections.",
  "resume-section-builder":
    "Strengthen or build targeted CV sections matched to career stage: concise impact-focused Summary ([Identity] + [Scope] + [Core Skills] + [Value]), scannable grouped Skills, achievement-led Experience, clean Education, and structured Projects — strictly from verified records.",
  "job-description-analyzer":
    "Deconstruct the target job description into Must-Have Requirements, Preferred Qualifications, Core Responsibilities, Domain Keywords, and Culture/Collaboration signals. Cross-reference transparently against verified CV evidence into Supported, Transferable, and Missing/Confirmation-Needed.",
  "resume-tailor":
    "Tailor the complete CV for the target posting by prioritizing the most relevant verified experiences, foregrounding matching confirmed skills, aligning bullet emphasis/terminology truthfully, and rewriting the Professional Summary for the target role — never fabricating skills, dates, titles, or outcomes.",
  "resume-version-manager":
    "Advise on version positioning and diff hygiene across the Master CV and role-specific tailored versions: identify shared base facts vs role-specific emphasis and keep tailored edits isolated from canonical Master history.",
  "offer-comparison-analyzer":
    "Compare offers transparently across base pay, variable compensation, equity, benefits, growth trajectory, flexibility, and regional tax/currency context without inventing external benchmarks.",
  "cover-letter-generator":
    "Write a specific, concise cover letter anchored in verified roles, projects, and outcomes from the candidate's CV aligned with the target role, avoiding generic boilerplate or invented company anecdotes.",
  "linkedin-profile-optimizer":
    "Produce aligned LinkedIn headline variants, About narrative, and key role highlights grounded in verified CV history without contradicting dates or titles.",
  "portfolio-case-study-writer":
    "Transform verified projects into structured engineering/product case studies (Context -> Architecture/Constraints -> Key Trade-offs -> Verified Outcomes) without inventing unverified metrics.",
  "reference-list-builder":
    "Prepare a clean reference list layout and permission-outreach email template using explicit `[Placeholder]` fields rather than inventing referee names or contact details.",
  "interview-prep-generator":
    "Build STAR stories and likely interview questions strictly grounded in confirmed CV roles and projects, explicitly calling out where quantitative details should be prepared verbally.",
  "salary-negotiation-prep":
    "Create market-appropriate negotiation framing, value anchors, and counter-offer scripts adapted to the stated region/currency without citing unverified live salary percentiles.",
  "tech-resume-optimizer":
    "Optimize technical CVs for engineering/product screening: crisp categorized Skills (Languages, Frameworks, Cloud/Infra, Databases), GitHub/portfolio links, architectural depth, reliability/latency/scale impact anchored strictly in verified projects and roles.",
  "executive-resume-writer":
    "Elevate senior leadership framing around strategic scope, cross-functional execution, and business/organizational impact anchored strictly in verified remit without inflating P&L or headcount.",
  "academic-cv-builder":
    "Organize research appointments, peer-reviewed publications, grants, fellowships, and teaching experience cleanly in scholarly CV structure.",
  "creative-portfolio-resume":
    "Highlight verifiable deliverables, interactive/design systems, media outcomes, and portfolio URLs cleanly inside a linear ATS-parseable structure.",
  "career-changer-translator":
    "Bridge prior experience into the target domain using transferable skills and outcomes without altering real historical job titles, employers, or dates.",
};

let overrideSkillSearchDirsForTests: string[] | null = null;
let disableLocalSkillFilesForTests = false;

/** Allows isolated tests to point skill loading at a temp dir or force bundled-spec mode. */
export function configureResumeSkillsLoaderForTests(opts: {
  searchDirs?: string[] | null;
  disableDiskFiles?: boolean;
}): void {
  if (opts.searchDirs !== undefined) overrideSkillSearchDirsForTests = opts.searchDirs;
  if (opts.disableDiskFiles !== undefined) disableLocalSkillFilesForTests = opts.disableDiskFiles;
}

function getDefaultSkillSearchDirs(): string[] {
  if (overrideSkillSearchDirsForTests !== null) {
    return overrideSkillSearchDirsForTests;
  }
  const home = homedir();
  return [
    join(home, ".gemini", "config", "skills"),
    join(home, ".agents", "skills"),
    join(process.cwd(), ".agents", "skills"),
  ];
}

function stripSkillFrontmatterAndTrim(rawMarkdown: string): string {
  const normalized = rawMarkdown.replace(/\r\n?/g, "\n").trim();
  const withoutFm = normalized.replace(/^---\n[\s\S]*?\n---\n+/, "").trim();
  if (withoutFm.length <= MAX_SKILL_INSTRUCTION_CHARS) {
    return withoutFm;
  }
  const sliced = withoutFm.slice(0, MAX_SKILL_INSTRUCTION_CHARS);
  const lastNewline = sliced.lastIndexOf("\n");
  const cut = lastNewline > MAX_SKILL_INSTRUCTION_CHARS * 0.65 ? sliced.slice(0, lastNewline) : sliced;
  return `${cut.trimEnd()}\n\n[Skill guide truncated to fit prompt budget]`;
}

/**
 * Resolves and loads the exact ResumeSkills instruction set for `workflowId`.
 * Never silently substitutes an unrelated skill.
 */
export function loadCareerWorkflowSkill(workflowId: CareerWorkflowId): LoadedCareerSkill {
  const skillId = WORKFLOW_TO_SKILL_ID[workflowId];
  if (!skillId) {
    throw new Error(`No ResumeSkill mapping defined for workflow "${workflowId}".`);
  }

  if (!disableLocalSkillFilesForTests) {
    for (const rootDir of getDefaultSkillSearchDirs()) {
      const candidatePath = resolve(rootDir, skillId, "SKILL.md");
      const safePrefix = resolve(rootDir);
      if (!candidatePath.startsWith(`${safePrefix}/`) && candidatePath !== safePrefix) {
        continue;
      }
      try {
        if (!existsSync(candidatePath)) continue;
        const st = statSync(candidatePath);
        if (!st.isFile() || st.size === 0 || st.size > MAX_SKILL_FILE_BYTES) continue;
        const raw = readFileSync(candidatePath, "utf8");
        const instructions = stripSkillFrontmatterAndTrim(raw);
        if (instructions) {
          return {
            skillId,
            workflowId,
            source: "local-skill-file",
            resolvedFrom: candidatePath,
            instructions,
          };
        }
      } catch {
        // Fall through to next candidate directory
      }
    }
  }

  const bundled = BUNDLED_RESUME_SKILL_SPECS[skillId];
  if (!bundled) {
    throw new Error(`Skill specification "${skillId}" is missing and inaccessible.`);
  }
  return {
    skillId,
    workflowId,
    source: "bundled-skill-spec",
    resolvedFrom: `bundled://resume-skills/${skillId}`,
    instructions: bundled,
  };
}
