import { useMemo, useRef, useState, useCallback, useEffect } from "react";
import {
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  FileText,
  ICON_STROKE,
  Plus,
  Save,
  Trash2,
  X,
} from "../components/icons";
import { Button, Card, Input, Textarea, Tooltip } from "../components/ui";
import type {
  MasterCVDraft,
  MasterExperience,
  MasterSkill,
  MasterEducation,
  MasterProject,
  MasterCertification,
  MasterSummary,
  MasterIdentity,
  MasterLanguage,
  MasterMetric,
  MasterProfile,
} from "@shared/career";
import {
  createCareerId,
  createMasterProvenance,
  type CareerProfileUnion,
} from "@shared/career";
import { parseCvMarkdown } from "@shared/cvMarkdown";
import { CvDocumentBody, getMasterProfile } from "./CVRenderer";
import { semanticClasses, cvPaperTokens } from "../lib/tokens";

/** Section definition for the CV editor */
interface CVSection {
  id: string;
  label: string;
  type: "identity" | "summary" | "experience" | "skills" | "education" | "projects" | "certifications" | "languages" | "metrics";
  editable: boolean;
  order: number;
}

/** EditCVPanel Props */
interface EditCVPanelProps {
  career: CareerProfileUnion;
  cvDraft: MasterCVDraft | null; // null = editing Master CV
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    updatedDraft: MasterCVDraft | "master",
    markdown: string,
    masterFields?: Pick<
      MasterProfile,
      | "identity"
      | "summaries"
      | "experience"
      | "skills"
      | "education"
      | "projects"
      | "certifications"
      | "languages"
      | "verifiedMetrics"
    >,
  ) => Promise<boolean | void>;
  onCancel: () => void;
  aiReady: boolean;
  running: boolean;
  saving?: boolean;
}

/** Individual section editor components */
function IdentityEditor({ identity, onChange }: { identity: MasterIdentity; onChange: (next: MasterIdentity) => void }) {
  return (
    <div className="space-y-3" data-section="identity">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Full Name"
          value={identity.fullName}
          onChange={e => onChange({ ...identity, fullName: e.target.value })}
          placeholder="Antony Baragu"
        />
        <Input
          label="Headline / Title"
          value={identity.headline}
          onChange={e => onChange({ ...identity, headline: e.target.value })}
          placeholder="Software Engineer & Technical Product Builder"
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Location"
          value={identity.location}
          onChange={e => onChange({ ...identity, location: e.target.value })}
          placeholder="Nairobi, Kenya"
        />
        <Input
          label="Target Country"
          value={identity.targetCountry}
          onChange={e => onChange({ ...identity, targetCountry: e.target.value })}
          placeholder="Kenya"
        />
      </div>
      <Input
        label="Work Preferences"
        value={identity.workPreferences}
        onChange={e => onChange({ ...identity, workPreferences: e.target.value })}
        placeholder="Remote, Hybrid, On-site preferences..."
      />
      <div className="space-y-2">
        <label className="font-caption1 text-ink-secondary">Links</label>
        {identity.links.map((link, idx) => (
          <div key={link.id} className="flex items-center gap-2">
            <Input
              label="Label"
              value={link.label}
              onChange={e => onChange({ ...identity, links: identity.links.map((l, i) => i === idx ? { ...l, label: e.target.value } : l) })}
              placeholder="GitHub"
              className="flex-1"
            />
            <Input
              label="URL"
              type="url"
              value={link.url}
              onChange={e => onChange({ ...identity, links: identity.links.map((l, i) => i === idx ? { ...l, url: e.target.value } : l) })}
              placeholder="https://github.com/username"
              className="flex-1"
            />
            <Button variant="ghost" size="xs" onClick={() => onChange({ ...identity, links: identity.links.filter((_, i) => i !== idx) })}>
              <X size={12} strokeWidth={ICON_STROKE} />
            </Button>
          </div>
        ))}
        <Button variant="ghost" size="sm" onClick={() => onChange({ ...identity, links: [...identity.links, { id: `link-${Date.now()}`, label: "", url: "" }] })}>
          <Plus size={13} strokeWidth={ICON_STROKE} />
          <span>Add Link</span>
        </Button>
      </div>
    </div>
  );
}

function SummaryEditor({ summaries, onChange }: { summaries: MasterSummary[]; onChange: (next: MasterSummary[]) => void }) {
  return (
    <div className="space-y-3" data-section="summary">
      {summaries.map((summary, idx) => (
        <div key={summary.id} className="space-y-2">
          <div className="flex items-center justify-between">
            <Input
              label="Section Label"
              value={summary.label}
              onChange={e => onChange(summaries.map((s, i) => i === idx ? { ...s, label: e.target.value } : s))}
              placeholder="Professional Summary"
              className="flex-1"
            />
            <Button variant="ghost" size="xs" onClick={() => onChange(summaries.filter((_, i) => i !== idx))}>
              <Trash2 size={12} strokeWidth={ICON_STROKE} />
            </Button>
          </div>
          <Textarea
            label="Content"
            rows={4}
            value={summary.text}
            onChange={e => onChange(summaries.map((s, i) => i === idx ? { ...s, text: e.target.value } : s))}
            placeholder="Write your professional summary..."
          />
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={() => onChange([...summaries, { id: `sum-${Date.now()}`, label: "Summary", text: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Summary Section</span>
      </Button>
    </div>
  );
}

function ExperienceEditor({ experience, onChange }: { experience: MasterExperience[]; onChange: (next: MasterExperience[]) => void }) {
  return (
    <div className="space-y-4" data-section="experience">
      {experience.map((exp, idx) => (
        <Card key={exp.id} variant="subtle" className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-body-strong text-ink-primary">{exp.role || "Role"} @ {exp.company || "Company"}</h4>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="xs" onClick={() => idx > 0 && onChange(moveArrayItem(experience, idx, idx - 1))}><ArrowUp size={12} strokeWidth={ICON_STROKE} /></Button>
              <Button variant="ghost" size="xs" onClick={() => idx < experience.length - 1 && onChange(moveArrayItem(experience, idx, idx + 1))}><ArrowDown size={12} strokeWidth={ICON_STROKE} /></Button>
              <Button variant="ghost" size="xs" onClick={() => onChange(experience.filter((_, i) => i !== idx))}><Trash2 size={12} strokeWidth={ICON_STROKE} /></Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Role"
              value={exp.role}
              onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, role: event.target.value } : item))}
              placeholder="Senior Software Engineer"
            />
            <Input
              label="Company"
              value={exp.company}
              onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, company: event.target.value } : item))}
              placeholder="Stripe"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input
              label="Location"
              value={exp.location}
              onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, location: event.target.value } : item))}
              placeholder="Nairobi, Kenya"
            />
            <Input
              label="Start Date"
              value={exp.startDate}
              onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, startDate: event.target.value } : item))}
              placeholder="Jan 2023"
            />
            <Input
              label="End Date"
              value={exp.endDate}
              onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, endDate: event.target.value } : item))}
              placeholder="Present"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={exp.current}
              onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, current: event.target.checked } : item))}
              className="h-4 w-4 rounded border-line text-accent focus-visible:ring-accent"
            />
            <span className="font-caption1 text-ink-secondary">Current Role</span>
          </label>
          <Textarea
            label="Summary"
            rows={2}
            value={exp.summary}
            onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, summary: event.target.value } : item))}
            placeholder="Brief role overview..."
          />
          <div className="space-y-2">
            <label className="font-caption1 text-ink-secondary">Responsibilities</label>
            {exp.responsibilities.map((resp, ri) => (
              <div key={ri} className="flex items-center gap-2">
                <Input
                  value={resp}
                  onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, responsibilities: item.responsibilities.map((r, j) => j === ri ? event.target.value : r) } : item))}
                  placeholder="Lead backend architecture..."
                  className="flex-1"
                />
                <Button variant="ghost" size="xs" onClick={() => onChange(experience.map((item, i) => i === idx ? { ...item, responsibilities: item.responsibilities.filter((_, j) => j !== ri) } : item))}>
                  <X size={12} strokeWidth={ICON_STROKE} />
                </Button>
              </div>
            ))}
            <Button variant="ghost" size="xs" onClick={() => onChange(experience.map((item, i) => i === idx ? { ...item, responsibilities: [...item.responsibilities, ""] } : item))}>
              <Plus size={12} strokeWidth={ICON_STROKE} />
              <span>Add Responsibility</span>
            </Button>
          </div>
          <div className="space-y-2">
            <label className="font-caption1 text-ink-secondary">Achievement Bullets (quantified)</label>
            {exp.bullets.map((bullet, bi) => (
              <div key={bullet.id} className="flex items-center gap-2">
                <Textarea
                  rows={2}
                  value={bullet.text}
                  onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, bullets: item.bullets.map((b, j) => j === bi ? { ...b, text: event.target.value } : b) } : item))}
                  placeholder="Increased API throughput by 40%..."
                  className="flex-1 font-mono text-sm"
                />
                <Button variant="ghost" size="xs" onClick={() => onChange(experience.map((item, i) => i === idx ? { ...item, bullets: item.bullets.filter((_, j) => j !== bi) } : item))}>
                  <Trash2 size={12} strokeWidth={ICON_STROKE} />
                </Button>
              </div>
            ))}
            <Button variant="ghost" size="xs" onClick={() => onChange(experience.map((item, i) => i === idx ? { ...item, bullets: [...item.bullets, { id: `bul-${Date.now()}`, text: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }] } : item))}>
              <Plus size={12} strokeWidth={ICON_STROKE} />
              <span>Add Bullet</span>
            </Button>
          </div>
          <Input
            label="Skills Used (comma-separated)"
            value={exp.skillsUsed.join(", ")}
            onChange={(event) => onChange(experience.map((item, i) => i === idx ? { ...item, skillsUsed: event.target.value.split(",").map(s => s.trim()).filter(Boolean) } : item))}
            placeholder="TypeScript, React, PostgreSQL, Docker"
          />
        </Card>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...experience, { id: `exp-${Date.now()}`, role: "", company: "", location: "", startDate: "", endDate: "Present", current: true, summary: "", responsibilities: [], bullets: [], skillsUsed: [], provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Experience</span>
      </Button>
    </div>
  );
}

function SkillsEditor({ skills, onChange }: { skills: MasterSkill[]; onChange: (next: MasterSkill[]) => void }) {
  const categories = [...new Set(skills.map(s => s.category))];
  return (
    <div className="space-y-3" data-section="skills">
      {categories.map(cat => (
        <div key={cat} className="space-y-2">
          <h5 className="font-body-strong text-ink-primary capitalize">{cat}</h5>
          {skills.filter(s => s.category === cat).map((skill) => (
            <div key={skill.id} className="flex items-center gap-2">
              <Input
                label="Skill"
                value={skill.name}
                onChange={(event) => onChange(skills.map((s) => s.id === skill.id ? { ...s, name: event.target.value } : s))}
                placeholder="TypeScript"
                className="flex-1"
              />
              <Select
                value={skill.proficiency}
                onChange={(event) => onChange(skills.map((s) => s.id === skill.id ? { ...s, proficiency: event.target.value as "core" | "proficient" | "familiar" } : s))}
                options={[["core", "Core"], ["proficient", "Proficient"], ["familiar", "Familiar"]]}
                className="w-[140px]"
              />
              <Input
                label="Evidence"
                value={skill.evidence}
                onChange={(event) => onChange(skills.map((s) => s.id === skill.id ? { ...s, evidence: event.target.value } : s))}
                placeholder="Project X, Company Y"
                className="flex-1"
              />
              <Button variant="ghost" size="xs" onClick={() => onChange(skills.filter((s) => s.id !== skill.id))}>
                <Trash2 size={12} strokeWidth={ICON_STROKE} />
              </Button>
            </div>
          ))}
          <Button variant="ghost" size="xs" onClick={() => onChange([...skills, { id: `skl-${Date.now()}`, name: "", category: cat, proficiency: "proficient", evidence: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
            <Plus size={12} strokeWidth={ICON_STROKE} />
            <span>Add {cat} Skill</span>
          </Button>
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={() => onChange([...skills, { id: `skl-${Date.now()}`, name: "", category: "New Category", proficiency: "proficient", evidence: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add New Category</span>
      </Button>
    </div>
  );
}

// Simple Select component for inline use
function Select({ value, onChange, options, className = "" }: { value: string; onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void; options: [string, string][]; className?: string }) {
  return (
    <select value={value} onChange={onChange} className={`rounded border border-line-subtle bg-bg-surface px-2 py-1.5 text-sm ${className}`}>
      {options.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
    </select>
  );
}

function EducationEditor({ education, onChange }: { education: MasterEducation[]; onChange: (next: MasterEducation[]) => void }) {
  return (
    <div className="space-y-3" data-section="education">
      {education.map((edu, idx) => (
        <Card key={edu.id} variant="subtle" className="p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h5 className="font-body-strong text-ink-primary">{edu.degree} - {edu.institution}</h5>
            <Button variant="ghost" size="xs" onClick={() => onChange(education.filter((_, i) => i !== idx))}><Trash2 size={12} strokeWidth={ICON_STROKE} /></Button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              label="Institution"
              value={edu.institution}
              onChange={ev => onChange(education.map((item, i) => i === idx ? { ...item, institution: ev.target.value } : item))}
              placeholder="Multimedia University of Kenya"
            />
            <Input
              label="Degree"
              value={edu.degree}
              onChange={ev => onChange(education.map((item, i) => i === idx ? { ...item, degree: ev.target.value } : item))}
              placeholder="BSc Computer Science"
            />
          </div>
          <Input
            label="Date Range"
            value={edu.dateRange}
            onChange={ev => onChange(education.map((item, i) => i === idx ? { ...item, dateRange: ev.target.value } : item))}
            placeholder="Sep 2022 - Apr 2026"
          />
          <Textarea
            label="Details"
            rows={2}
            value={edu.details}
            onChange={ev => onChange(education.map((item, i) => i === idx ? { ...item, details: ev.target.value } : item))}
            placeholder="Relevant coursework, honors, projects..."
          />
        </Card>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...education, { id: `edu-${Date.now()}`, institution: "", degree: "", dateRange: "", details: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Education</span>
      </Button>
    </div>
  );
}

function ProjectsEditor({ projects, onChange }: { projects: MasterProject[]; onChange: (next: MasterProject[]) => void }) {
  return (
    <div className="space-y-3" data-section="projects">
      {projects.map((proj, idx) => (
        <Card key={proj.id} variant="subtle" className="p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h5 className="font-body-strong text-ink-primary">{proj.name}</h5>
            <Button variant="ghost" size="xs" onClick={() => onChange(projects.filter((_, i) => i !== idx))}><Trash2 size={12} strokeWidth={ICON_STROKE} /></Button>
          </div>
          <Input label="Name" value={proj.name} onChange={e => onChange(projects.map((p, i) => i === idx ? { ...p, name: e.target.value } : p))} placeholder="Project Name" />
          <Textarea label="Description" rows={2} value={proj.description} onChange={e => onChange(projects.map((p, i) => i === idx ? { ...p, description: e.target.value } : p))} placeholder="Project description..." />
          <Input label="Technologies (comma-separated)" value={proj.technologies.join(", ")} onChange={e => onChange(projects.map((p, i) => i === idx ? { ...p, technologies: e.target.value.split(",").map(s => s.trim()).filter(Boolean) } : p))} placeholder="React, TypeScript, PostgreSQL" />
          <Input label="URL" type="url" value={proj.url} onChange={e => onChange(projects.map((p, i) => i === idx ? { ...p, url: e.target.value } : p))} placeholder="https://github.com/..." />
        </Card>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...projects, { id: `prj-${Date.now()}`, name: "", description: "", technologies: [], url: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Project</span>
      </Button>
    </div>
  );
}

function CertificationsEditor({ certifications, onChange }: { certifications: MasterCertification[]; onChange: (next: MasterCertification[]) => void }) {
  return (
    <div className="space-y-2" data-section="certifications">
      {certifications.map((cert, idx) => (
        <div key={cert.id} className="flex items-center gap-2">
          <Input label="Name" value={cert.name} onChange={e => onChange(certifications.map((c, i) => i === idx ? { ...c, name: e.target.value } : c))} placeholder="AWS Solutions Architect" className="flex-1" />
          <Input label="Issuer" value={cert.issuer} onChange={e => onChange(certifications.map((c, i) => i === idx ? { ...c, issuer: e.target.value } : c))} placeholder="Amazon Web Services" className="flex-1" />
          <Input label="Date" value={cert.date} onChange={e => onChange(certifications.map((c, i) => i === idx ? { ...c, date: e.target.value } : c))} placeholder="2024" className="w-[100px]" />
          <Button variant="ghost" size="xs" onClick={() => onChange(certifications.filter((_, i) => i !== idx))}><Trash2 size={12} strokeWidth={ICON_STROKE} /></Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...certifications, { id: `crt-${Date.now()}`, name: "", issuer: "", date: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Certification</span>
      </Button>
    </div>
  );
}

function LanguagesEditor({ languages, onChange }: { languages: MasterLanguage[]; onChange: (next: MasterLanguage[]) => void }) {
  return (
    <div className="space-y-2" data-section="languages">
      {languages.map((lang, idx) => (
        <div key={lang.id} className="flex items-center gap-2">
          <Input label="Language" value={lang.name} onChange={e => onChange(languages.map((l, i) => i === idx ? { ...l, name: e.target.value } : l))} placeholder="English" className="flex-1" />
          <Input label="Proficiency" value={lang.proficiency} onChange={e => onChange(languages.map((l, i) => i === idx ? { ...l, proficiency: e.target.value } : l))} placeholder="Native" className="w-[140px]" />
          <Button variant="ghost" size="xs" onClick={() => onChange(languages.filter((_, i) => i !== idx))}><Trash2 size={12} strokeWidth={ICON_STROKE} /></Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...languages, { id: `lang-${Date.now()}`, name: "", proficiency: "", provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Language</span>
      </Button>
    </div>
  );
}

function MetricsEditor({ metrics, onChange }: { metrics: MasterMetric[]; onChange: (next: MasterMetric[]) => void }) {
  return (
    <div className="space-y-2" data-section="metrics">
      {metrics.map((metric, idx) => (
        <div key={metric.id} className="flex items-center gap-2 flex-wrap">
          <Input label="Label" value={metric.label} onChange={e => onChange(metrics.map((m, i) => i === idx ? { ...m, label: e.target.value } : m))} placeholder="Properties managed" className="flex-1 min-w-[150px]" />
          <Input label="Value" value={metric.value} onChange={e => onChange(metrics.map((m, i) => i === idx ? { ...m, value: e.target.value } : m))} placeholder="216" className="w-[80px]" />
          <Input label="Unit" value={metric.unit} onChange={e => onChange(metrics.map((m, i) => i === idx ? { ...m, unit: e.target.value } : m))} placeholder="properties" className="w-[100px]" />
          <Input label="Timeframe" value={metric.timeframe} onChange={e => onChange(metrics.map((m, i) => i === idx ? { ...m, timeframe: e.target.value } : m))} placeholder="2023-2024" className="w-[120px]" />
          <label className="flex items-center gap-1.5 font-caption1 text-ink-secondary">
            <input type="checkbox" checked={metric.isEstimate} onChange={e => onChange(metrics.map((m, i) => i === idx ? { ...m, isEstimate: e.target.checked } : m))} className="h-3.5 w-3.5 accent-accent" />
            <span>Estimate</span>
          </label>
          <Button variant="ghost" size="xs" onClick={() => onChange(metrics.filter((_, i) => i !== idx))}><Trash2 size={12} strokeWidth={ICON_STROKE} /></Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...metrics, { id: `met-${Date.now()}`, label: "", value: "", unit: "", timeframe: "", basisNote: "", isEstimate: false, provenance: { sourceType: "manual", sourceLabel: "Manual entry", addedAt: Date.now(), updatedAt: Date.now(), verification: "user-confirmed", includeInAiContext: true } }])}>
        <Plus size={13} strokeWidth={ICON_STROKE} />
        <span>Add Metric</span>
      </Button>
    </div>
  );
}

/** Helper to move array item */
function moveArrayItem<T>(arr: T[], fromIndex: number, toIndex: number): T[] {
  const result = [...arr];
  const [removed] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, removed);
  return result;
}

/** Main EditCVPanel Component */
export function EditCVPanel({
  career,
  cvDraft,
  isOpen,
  onClose,
  onSave,
  onCancel,
  aiReady: _aiReady,
  running,
  saving = false,
}: EditCVPanelProps): JSX.Element | null {
  // Get master profile data for editing
  const masterProfile = getMasterProfile(career);
  const isEditingMaster = !cvDraft || cvDraft.kind === "master";

  const emptyIdentity: MasterIdentity = useMemo(
    () => ({
      fullName: "",
      headline: "",
      location: "",
      targetCountry: "",
      targetRegions: [],
      workPreferences: "",
      links: [],
    }),
    [],
  );

  // Initialize editable state from career data
  const [identity, setIdentity] = useState<MasterIdentity>(masterProfile?.identity || emptyIdentity);
  const [summaries, setSummaries] = useState<MasterSummary[]>(masterProfile?.summaries || []);
  const [experience, setExperience] = useState<MasterExperience[]>(masterProfile?.experience || []);
  const [skills, setSkills] = useState<MasterSkill[]>(masterProfile?.skills || []);
  const [education, setEducation] = useState<MasterEducation[]>(masterProfile?.education || []);
  const [projects, setProjects] = useState<MasterProject[]>(masterProfile?.projects || []);
  const [certifications, setCertifications] = useState<MasterCertification[]>(masterProfile?.certifications || []);
  const [languages, setLanguages] = useState<MasterLanguage[]>(masterProfile?.languages || []);
  const [metrics, setMetrics] = useState<MasterMetric[]>(masterProfile?.verifiedMetrics || []);

  const [activeSection, setActiveSection] = useState<string>("identity");
  const [showPreview, setShowPreview] = useState(false);
  const [localSaving, setLocalSaving] = useState(false);

  const wasOpenRef = useRef(false);
  const savingRef = useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      if (cvDraft && cvDraft.kind !== "master") {
        const parsed = parseCvMarkdown(cvDraft.contentMarkdown);
        const now = Date.now();
        const draftProv = createMasterProvenance(
          { sourceType: "manual", sourceLabel: cvDraft.name, verification: "user-confirmed" },
          now,
        );
        setIdentity({
          fullName: parsed.identity.fullName || masterProfile?.identity.fullName || "",
          headline: parsed.identity.headline || cvDraft.targetRole || "",
          location: parsed.identity.location || masterProfile?.identity.location || "",
          targetCountry: masterProfile?.identity.targetCountry || "",
          targetRegions: masterProfile?.identity.targetRegions || [],
          workPreferences: masterProfile?.identity.workPreferences || "",
          links: parsed.identity.links.map((l) => ({
            id: createCareerId("lnk"),
            label: l.label,
            url: l.url,
          })),
        });
        setSummaries(
          parsed.summaries.map((s) => ({
            id: createCareerId("sum"),
            label: s.label,
            text: s.text,
            provenance: draftProv,
          })),
        );
        setExperience(
          parsed.experience.map((e) => ({
            id: createCareerId("exp"),
            role: e.role,
            company: e.company,
            location: "",
            startDate: e.startDate,
            endDate: e.endDate,
            current: e.current,
            summary: e.summary,
            responsibilities: [],
            bullets: e.bullets.map((b) => ({
              id: createCareerId("bul"),
              text: b,
              provenance: draftProv,
            })),
            skillsUsed: [],
            provenance: draftProv,
          })),
        );
        setSkills(
          parsed.skills.map((s) => ({
            id: createCareerId("skl"),
            name: s.name,
            category: s.category,
            proficiency: s.proficiency,
            evidence: s.evidence,
            provenance: draftProv,
          })),
        );
        setEducation(
          parsed.education.map((ed) => ({
            id: createCareerId("edu"),
            institution: ed.institution,
            degree: ed.degree,
            dateRange: ed.dateRange,
            details: ed.details,
            provenance: draftProv,
          })),
        );
        setProjects(
          parsed.projects.map((p) => ({
            id: createCareerId("prj"),
            name: p.name,
            description: p.description,
            technologies: [],
            url: p.url,
            provenance: draftProv,
          })),
        );
        setCertifications(
          parsed.certifications.map((c) => ({
            id: createCareerId("crt"),
            name: c.name,
            issuer: c.issuer,
            date: c.date,
            provenance: draftProv,
          })),
        );
        setLanguages(
          parsed.languages.map((l) => ({
            id: createCareerId("lng"),
            name: l.name,
            proficiency: l.proficiency,
            provenance: draftProv,
          })),
        );
        setMetrics(
          parsed.verifiedMetrics.map((m) => ({
            id: createCareerId("met"),
            label: m.label,
            value: m.value,
            unit: m.unit,
            timeframe: m.timeframe,
            basisNote: m.isEstimate ? "Estimate" : "Verified",
            isEstimate: m.isEstimate,
            provenance: draftProv,
          })),
        );
      } else {
        setIdentity(masterProfile?.identity || emptyIdentity);
        setSummaries(
          (masterProfile?.summaries || []).filter((s) => s.provenance.verification !== "ai-suggested"),
        );
        setExperience(
          (masterProfile?.experience || []).filter((e) => e.provenance.verification !== "ai-suggested"),
        );
        setSkills(
          (masterProfile?.skills || []).filter((s) => s.provenance.verification !== "ai-suggested"),
        );
        setEducation(
          (masterProfile?.education || []).filter((e) => e.provenance.verification !== "ai-suggested"),
        );
        setProjects(
          (masterProfile?.projects || []).filter((p) => p.provenance.verification !== "ai-suggested"),
        );
        setCertifications(
          (masterProfile?.certifications || []).filter((c) => c.provenance.verification !== "ai-suggested"),
        );
        setLanguages(
          (masterProfile?.languages || []).filter((l) => l.provenance.verification !== "ai-suggested"),
        );
        setMetrics(
          (masterProfile?.verifiedMetrics || []).filter((m) => m.provenance.verification !== "ai-suggested"),
        );
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, cvDraft, masterProfile, emptyIdentity]);

  // Sections configuration
  const sections: CVSection[] = useMemo(() => [
    { id: "identity", label: "Identity", type: "identity", editable: true, order: 1 },
    { id: "summary", label: "Summary", type: "summary", editable: true, order: 2 },
    { id: "experience", label: "Experience", type: "experience", editable: true, order: 3 },
    { id: "skills", label: "Skills", type: "skills", editable: true, order: 4 },
    { id: "education", label: "Education", type: "education", editable: true, order: 5 },
    { id: "projects", label: "Projects", type: "projects", editable: true, order: 6 },
    { id: "certifications", label: "Certifications", type: "certifications", editable: true, order: 7 },
    { id: "languages", label: "Languages", type: "languages", editable: true, order: 8 },
    { id: "metrics", label: "Metrics", type: "metrics", editable: true, order: 9 },
  ], []);

  // Generate markdown from current state
  const generateMarkdown = useCallback((): string => {
    const lines: string[] = [];
    if (identity.fullName) lines.push(`# ${identity.fullName}`);
    if (identity.headline) lines.push(`**${identity.headline}**`);
    if (identity.location || identity.targetCountry) {
      lines.push(identity.location || identity.targetCountry);
    }
    const formattedLinks = identity.links
      .filter(l => l.url.trim())
      .map(l => `[${l.label.trim() || "Portfolio"}](${l.url.trim()})`);
    if (formattedLinks.length > 0) lines.push(formattedLinks.join(" | "));

    if (summaries.length > 0) {
      lines.push("", "## Summary");
      summaries.filter(s => s.text.trim()).forEach(s => lines.push("", s.text));
    }

    if (experience.length > 0) {
      lines.push("", "## Experience");
      experience.forEach(exp => {
        const dates = [exp.startDate, exp.current ? "Present" : exp.endDate].filter(Boolean).join(" – ");
        const header = [`### ${exp.role || "Role"}`, exp.company ? `— ${exp.company}` : "", dates ? `(${dates})` : ""].filter(Boolean).join(" ");
        lines.push("", header);
        if (exp.summary) lines.push(exp.summary);
        exp.responsibilities.forEach(r => lines.push(`- ${r}`));
        exp.bullets.filter(b => b.text.trim()).forEach(b => lines.push(`- ${b.text}`));
      });
    }

    if (skills.length > 0) {
      lines.push("", "## Skills");
      const byCat = skills.reduce((acc, s) => { (acc[s.category] = acc[s.category] || []).push(s); return acc; }, {} as Record<string, MasterSkill[]>);
      Object.entries(byCat).forEach(([cat, catSkills]) => {
        lines.push(`### ${cat}`, "");
        catSkills.forEach(s => lines.push(`- **${s.name}** (${s.proficiency}) — ${s.evidence}`));
      });
    }

    if (projects.length > 0) {
      lines.push("", "## Projects");
      projects.forEach(p => lines.push(`- **${p.name}**${p.description ? `: ${p.description}` : ""}${p.url ? ` (${p.url})` : ""}`));
    }

    if (education.length > 0) {
      lines.push("", "## Education");
      education.forEach(e => lines.push(`- ${[e.degree, e.institution, e.dateRange].filter(Boolean).join(" — ")}`));
    }

    if (certifications.length > 0) {
      lines.push("", "## Certifications");
      certifications.forEach(c => lines.push(`- ${[c.name, c.issuer, c.date].filter(Boolean).join(" — ")}`));
    }

    if (languages.length > 0) {
      lines.push("", "## Languages", "", languages.map(l => `${l.name} (${l.proficiency})`).join(", "));
    }

    if (metrics.length > 0) {
      lines.push("", "## Verified Metrics");
      metrics.forEach(m => lines.push(`- **${m.label}**: ${m.value} ${m.unit} (${m.timeframe})${m.isEstimate ? " [Estimate]" : ""}`));
    }

    return lines.join("\n").trim();
  }, [identity, summaries, experience, skills, projects, education, certifications, languages, metrics]);

  const liveMarkdown = useMemo(() => generateMarkdown(), [generateMarkdown]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (savingRef.current || saving || running) return;
    savingRef.current = true;
    setLocalSaving(true);
    try {
      const markdown = generateMarkdown();
      if (isEditingMaster) {
        const draft: MasterCVDraft = {
          id: `cv-master-${Date.now()}`,
          name: "Master CV",
          kind: "master",
          targetRole: identity.headline || "General",
          company: "",
          status: "ready",
          contentMarkdown: markdown,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          changeHistory: [{
            id: `snap-${Date.now()}`,
            savedAt: Date.now(),
            note: "Saved from editor",
            contentMarkdown: markdown,
          }],
        };
        const ok = await onSave(draft, markdown, {
          identity,
          summaries,
          experience,
          skills,
          education,
          projects,
          certifications,
          languages,
          verifiedMetrics: metrics,
        });
        if (ok === false) return;
      } else {
        const updatedDraft: MasterCVDraft = {
          ...cvDraft!,
          contentMarkdown: markdown,
          updatedAt: Date.now(),
          changeHistory: [
            ...cvDraft!.changeHistory.slice(-14),
            { id: `snap-${Date.now()}`, savedAt: Date.now(), note: "Edited in section editor", contentMarkdown: markdown }
          ],
        };
        const ok = await onSave(updatedDraft, markdown);
        if (ok === false) return;
      }
      onClose();
    } finally {
      savingRef.current = false;
      setLocalSaving(false);
    }
  };

  const renderSectionEditor = (section: CVSection) => {
    switch (section.type) {
      case "identity": return <IdentityEditor identity={identity} onChange={setIdentity} />;
      case "summary": return <SummaryEditor summaries={summaries} onChange={setSummaries} />;
      case "experience": return <ExperienceEditor experience={experience} onChange={setExperience} />;
      case "skills": return <SkillsEditor skills={skills} onChange={setSkills} />;
      case "education": return <EducationEditor education={education} onChange={setEducation} />;
      case "projects": return <ProjectsEditor projects={projects} onChange={setProjects} />;
      case "certifications": return <CertificationsEditor certifications={certifications} onChange={setCertifications} />;
      case "languages": return <LanguagesEditor languages={languages} onChange={setLanguages} />;
      case "metrics": return <MetricsEditor metrics={metrics} onChange={setMetrics} />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg-app" role="dialog" aria-modal="true" aria-labelledby="edit-cv-title">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-line-subtle bg-bg-elevated p-4">
        <div className="flex items-center gap-3">
          <FileText size={24} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
          <div>
            <h2 id="edit-cv-title" className="font-title2 font-semibold text-ink-primary">Edit CV</h2>
            <p className="font-caption1 text-ink-secondary">Section-based editor with live preview</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Tooltip label={showPreview ? "Hide preview" : "Show live preview"} side="bottom">
            <Button variant="ghost" size="sm" onClick={() => setShowPreview(!showPreview)} className={showPreview ? "bg-accent-tint text-accent-text" : ""}>
              {showPreview ? <EyeOff size={14} strokeWidth={ICON_STROKE} /> : <Eye size={14} strokeWidth={ICON_STROKE} />}
              <span className="hidden sm:inline">{showPreview ? "Hide" : "Show"} Preview</span>
            </Button>
          </Tooltip>
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={running || saving || localSaving}>
            <X size={13} strokeWidth={ICON_STROKE} />
            <span>Cancel</span>
          </Button>
          <Button variant="primary" size="sm" onClick={handleSave} disabled={running || saving || localSaving} loading={running || saving || localSaving}>
            <Save size={13} strokeWidth={ICON_STROKE} />
            <span>Save CV</span>
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Section Navigation */}
        <aside className="w-56 shrink-0 border-r border-line-subtle bg-bg-subtle overflow-y-auto p-3">
          <nav aria-label="CV sections">
            <ul className="space-y-1" role="listbox">
              {sections.map(section => (
                <li key={section.id}>
                  <Button
                    type="button"
                    role="option"
                    aria-selected={activeSection === section.id}
                    variant={activeSection === section.id ? "secondary" : "ghost"}
                    size="sm"
                    className="w-full justify-start gap-2"
                    onClick={() => setActiveSection(section.id)}
                  >
                    <span className="flex-1 truncate">{section.label}</span>
                    {activeSection === section.id && <span className="text-accent-text">▸</span>}
                  </Button>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        {/* Center: Section Editor */}
        <div className="flex-1 overflow-y-auto p-6" style={{ maxWidth: "720px" }}>
          <div className="mx-auto max-w-2xl space-y-6">
            {sections.map(section => (
              <section
                key={section.id}
                id={`section-${section.id}`}
                className={activeSection === section.id ? "block" : "hidden"}
                aria-labelledby={`section-${section.id}-title`}
              >
                <div className="flex items-center justify-between mb-4">
                  <h3 id={`section-${section.id}-title`} className="font-body-strong font-semibold text-ink-primary">{section.label}</h3>
                </div>
                <Card variant="borderless" className="p-4 space-y-4">
                  {renderSectionEditor(section)}
                </Card>
              </section>
            ))}
          </div>
        </div>

        {/* Right: Live Preview */}
        {showPreview && (
          <aside className="w-96 shrink-0 border-l border-line-subtle overflow-y-auto min-h-full bg-[var(--color-bg-surface)]">
            <div className="p-4 border-b border-line-subtle bg-bg-elevated">
              <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>Live Preview</h4>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>Updates as you edit</p>
            </div>
            <div className="p-4 min-h-[calc(100%-80px)]">
              {liveMarkdown ? (
                <div
                  className="p-6 rounded-lg shadow-sm"
                  style={{
                    backgroundColor: cvPaperTokens.bg,
                    color: cvPaperTokens.ink,
                    minHeight: "200mm",
                  }}
                >
                  <CvDocumentBody markdown={liveMarkdown} />
                </div>
              ) : (
                <div className="text-center py-12" style={{ color: "var(--cv-paper-muted)" }}>
                  <FileText size={32} strokeWidth={ICON_STROKE} className="mx-auto mb-2" />
                  <p>Start editing sections to see preview</p>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}