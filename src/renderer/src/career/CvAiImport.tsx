import { useEffect, useRef, useState } from "react";
import {
  composeMasterResumeMarkdown,
  createCareerId,
  createProvenance,
  createResumeVersion,
  isCareerProfile,
  isMasterProfile,
} from "@shared/career";
import type { CareerProfileUnion, MasterCVDraft, MasterProfile } from "@shared/career";
import { deduplicateMasterProfile, normalizeDedupText } from "@shared/careerDedup";
import { replaceCvDraftContent } from "@shared/careerLifecycle";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { RendererSettings } from "@shared/types";
import type { DocumentExtractionSuccess } from "@shared/cvImport";
import { feedback } from "../lib/feedbackService";
import { ArrowLeft, ArrowRight, Check, FileText, ICON_STROKE, Loader2, RefreshCw, ShieldCheck, Sparkles, X } from "../components/icons";
import { Button, Card, Dialog, Notice, Textarea, Tabs } from "../components/ui";

import { clearPendingCvImport, writePendingCvImport } from "./unsavedCvDraft";

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  resumeStagingId?: string;
  replaceTargetDraft?: MasterCVDraft | null;
  onCompleted?: (result: {
    draftId?: string;
    draftName?: string;
    mode: "added" | "replaced" | "memory-only";
  }) => void;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<boolean | void>;
  onClose: () => void;
}

interface ParsedCvData {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
  summary: string;
  experience: Array<{
    title: string;
    company: string;
    dateRange: string;
    location: string;
    bullets: string[];
    rawHeader: string;
  }>;
  skills: string[];
  education: Array<{
    institution: string;
    degree: string;
    dateRange: string;
    details: string;
  }>;
  certifications: string[];
  projects: Array<{
    name: string;
    description: string;
    technologies: string[];
    url?: string;
  }>;
  publicationsAndAwards: string[];
  languages: string[];
  detectedSections: string[];
}

interface MergeDecision {
  field: string;
  choice: "keep" | "take" | "merge";
  mergedValue?: string;
}

function getCurrentSummary(profile: CareerProfileUnion): string {
  const confirmed = profile.summaries.find(s => s.provenance.verification !== "ai-suggested");
  return confirmed?.text || "";
}

function getCurrentSkills(profile: CareerProfileUnion): string {
  return profile.skills
    .filter(s => s.provenance.verification !== "ai-suggested")
    .map(s => s.name)
    .join(", ");
}


function buildAiDraftMarkdown(parsed: ParsedCvData): string {
  const lines: string[] = [];
  if (parsed.fullName?.trim()) lines.push(`# ${parsed.fullName.trim()}`);
  if (parsed.headline?.trim()) lines.push(`**${parsed.headline.trim()}**`);
  const contact = [parsed.email, parsed.phone, parsed.location, ...(parsed.links || [])]
    .map((s) => s?.trim())
    .filter(Boolean);
  if (contact.length > 0) lines.push(contact.join(" · "));
  if (parsed.summary?.trim()) {
    lines.push("", "## Summary", "", parsed.summary.trim());
  }
  if (parsed.experience?.length > 0) {
    lines.push("", "## Experience");
    for (const exp of parsed.experience) {
      const heading = [exp.title, exp.company ? `@ ${exp.company}` : ""].filter(Boolean).join(" ");
      const meta = [exp.dateRange, exp.location].filter(Boolean).join(" · ");
      lines.push("", `### ${heading || exp.rawHeader || "Experience"}`);
      if (meta) lines.push(`*${meta}*`);
      for (const b of exp.bullets || []) {
        if (b?.trim()) lines.push(`- ${b.trim()}`);
      }
    }
  }
  if (parsed.skills?.length > 0) {
    lines.push("", "## Skills", "", parsed.skills.filter(Boolean).join(", "));
  }
  if (parsed.projects?.length > 0) {
    lines.push("", "## Projects");
    for (const p of parsed.projects) {
      lines.push("", `### ${p.name}`);
      if (p.description?.trim()) lines.push(p.description.trim());
      if (p.technologies?.length > 0) lines.push(`*Tech: ${p.technologies.join(", ")}*`);
    }
  }
  if (parsed.education?.length > 0) {
    lines.push("", "## Education");
    for (const ed of parsed.education) {
      lines.push(`- **${ed.degree || ed.institution}**${ed.degree && ed.institution ? ` — ${ed.institution}` : ""}${ed.dateRange ? ` (${ed.dateRange})` : ""}`);
    }
  }
  if (parsed.certifications?.length > 0) {
    lines.push("", "## Certifications");
    for (const c of parsed.certifications) {
      if (c?.trim()) lines.push(`- ${c.trim()}`);
    }
  }
  if (parsed.languages?.length > 0) {
    lines.push("", "## Languages", "", parsed.languages.filter(Boolean).join(", "));
  }
  return lines.join("\n").trim();
}

export function CvAiImport({
  career,
  settings: _settings,
  saving,
  resumeStagingId,
  replaceTargetDraft = null,
  onCompleted,
  onSaveCareer,
  onClose,
}: Props): JSX.Element {
  const [step, setStep] = useState<"pick" | "extract" | "review">("pick");
  const [extraction, setExtraction] = useState<DocumentExtractionSuccess | null>(null);
  const [parsedData, setParsedData] = useState<ParsedCvData | null>(null);
  const [aiResult, setAiResult] = useState<string>("");
  const [aiLoading, setAiLoading] = useState(false);
  const [pendingConsent, setPendingConsent] = useState(false);
  const [mergeDecisions, setMergeDecisions] = useState<Record<string, MergeDecision>>({});
  const [mergeDialog, setMergeDialog] = useState<{
    key: string;
    label: string;
    currentValue: string;
    aiValue: string;
    draft: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<"side-by-side" | "ai-extracted" | "original">("side-by-side");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pickStepRef = useRef<HTMLDivElement>(null);
  const extractStepRef = useRef<HTMLDivElement>(null);
  const reviewStepRef = useRef<HTMLDivElement>(null);
  const resumedStagingRef = useRef<string | null>(null);

  useEffect(() => {
    if (!resumeStagingId || extraction || resumedStagingRef.current === resumeStagingId) {
      return;
    }
    resumedStagingRef.current = resumeStagingId;
    setStep("extract");
    void window.keet.documents
      .resumeStagedImport(resumeStagingId)
      .then((res) => {
        if (!res.ok) {
          clearPendingCvImport();
          feedback.toast(`Extraction failed: ${res.message}`, { tone: "error" });
          setStep("pick");
          return;
        }
        setExtraction(res);
        setStep("review");
      })
      .catch(() => {
        clearPendingCvImport();
        setStep("pick");
      });
  }, [resumeStagingId, extraction]);

  // Focus management for step changes
  useEffect(() => {
    const refMap = {
      pick: pickStepRef,
      extract: extractStepRef,
      review: reviewStepRef,
    };
    const ref = refMap[step];
    ref.current?.focus();
  }, [step]);

  // Fields that can be merged
  const mergeableFields = [
    { key: "fullName", label: "Full Name", aiValue: parsedData?.fullName || "", currentValue: career.identity.fullName || "" },
    { key: "headline", label: "Headline", aiValue: parsedData?.headline || "", currentValue: career.identity.headline || "" },
    { key: "location", label: "Location", aiValue: parsedData?.location || "", currentValue: career.identity.location || "" },
    { key: "summary", label: "Professional Summary", aiValue: parsedData?.summary || "", currentValue: getCurrentSummary(career) },
    { key: "skills", label: "Skills", aiValue: parsedData?.skills.join(", ") || "", currentValue: getCurrentSkills(career) },
  ];

  const handlePickFile = () => {
    fileInputRef.current?.click();
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validTypes = [".pdf", ".docx", ".txt"];
    const ext = file.name.toLowerCase().slice(file.name.lastIndexOf("."));
    if (!validTypes.includes(ext)) {
      feedback.toast("Unsupported file type. Please use PDF, DOCX, or TXT.", { tone: "error" });
      return;
    }

    setStep("extract");
    try {
      const arrayBuffer = await file.arrayBuffer();
      const res = await window.keet.documents.extractBuffer({
        fileName: file.name,
        data: new Uint8Array(arrayBuffer),
      });

      if (!res.ok) {
        feedback.toast(`Extraction failed: ${res.message}`, { tone: "error" });
        setStep("pick");
        return;
      }

      setExtraction(res);
      writePendingCvImport({
        fileName: res.fileName,
        mode: "ai",
        savedAt: Date.now(),
        stagingId: res.stagingId,
        format: res.format,
        sha256: res.sha256,
        byteSize: res.byteSize,
      });
      setStep("review");
    } catch (err) {
      feedback.toast(err instanceof Error ? err.message : "Failed to extract text from file.", { tone: "error" });
      setStep("pick");
    }
  };

  const runAiExtraction = async (userConfirmedExternalSend = false) => {
    if (!extraction?.ok || !extraction.text) return;

    setAiLoading(true);
    setPendingConsent(false);
    try {
      const res = await window.keet.career.runWorkflow({
        requestId: `cv-ai-import-${Date.now()}`,
        workflowId: "cv-ai-import" as CareerWorkflowId,
        extraInput: extraction.text,
        userConfirmedExternalSend,
        userInstructions: "Extract all structured data from this CV. Return ONLY the JSON object with the specified fields. Do not include any markdown or extra commentary.",
      });

      if (res.ok && res.output.markdown) {
        setAiResult(res.output.markdown);
        try {
          const jsonMatch = res.output.markdown.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            setParsedData(parsed);
            initializeMergeDecisions();
          }
        } catch {
          // If JSON parsing fails, still show the markdown
        }
      } else if (!res.ok && res.errorCode === "consent-required") {
        setPendingConsent(true);
      } else {
        const failure = res as { ok: false; message: string };
        feedback.toast(failure.message, { tone: "error" });
      }
    } catch (err) {
      feedback.toast(err instanceof Error ? err.message : "Failed to run AI extraction", { tone: "error" });
    } finally {
      setAiLoading(false);
    }
  };

  const initializeMergeDecisions = () => {
    const decisions: Record<string, MergeDecision> = {};

    mergeableFields.forEach(({ key, aiValue, currentValue }) => {
      const hasAi = aiValue.trim().length > 0;
      const hasCurrent = currentValue.trim().length > 0;

      if (hasAi && hasCurrent && aiValue.trim().toLowerCase() !== currentValue.trim().toLowerCase()) {
        decisions[key] = { field: key, choice: "keep" };
      } else if (hasAi && !hasCurrent) {
        decisions[key] = { field: key, choice: "take" };
      } else if (!hasAi && hasCurrent) {
        decisions[key] = { field: key, choice: "keep" };
      } else {
        decisions[key] = { field: key, choice: "keep" };
      }
    });

    setMergeDecisions(decisions);
  };

  const handleMergeChoice = (field: string, choice: "keep" | "take" | "merge", mergedValue?: string) => {
    setMergeDecisions(prev => ({
      ...prev,
      [field]: { field, choice, mergedValue },
    }));
  };

  const applyMergeDecisions = async () => {
    if (!parsedData) return;

    const now = Date.now();
    const prov = createProvenance(
      { sourceType: "cv-import", sourceLabel: "CV Import (AI)", verification: "ai-suggested" },
      now,
    );

    const updatedCareer = { ...career };
    let hasChanges = false;

    // Apply decisions to identity fields
    const identityUpdates: Partial<typeof updatedCareer.identity> = {};

    if (mergeDecisions.fullName?.choice === "take") {
      identityUpdates.fullName = parsedData.fullName;
      hasChanges = true;
    } else if (mergeDecisions.fullName?.choice === "merge" && mergeDecisions.fullName.mergedValue) {
      identityUpdates.fullName = mergeDecisions.fullName.mergedValue;
      hasChanges = true;
    }

    if (mergeDecisions.headline?.choice === "take") {
      identityUpdates.headline = parsedData.headline;
      hasChanges = true;
    } else if (mergeDecisions.headline?.choice === "merge" && mergeDecisions.headline.mergedValue) {
      identityUpdates.headline = mergeDecisions.headline.mergedValue;
      hasChanges = true;
    }

    if (mergeDecisions.location?.choice === "take") {
      identityUpdates.location = parsedData.location;
      hasChanges = true;
    } else if (mergeDecisions.location?.choice === "merge" && mergeDecisions.location.mergedValue) {
      identityUpdates.location = mergeDecisions.location.mergedValue;
      hasChanges = true;
    }

    if (Object.keys(identityUpdates).length > 0) {
      updatedCareer.identity = { ...updatedCareer.identity, ...identityUpdates };
    }

    // Apply summary decision
    if (mergeDecisions.summary?.choice !== "keep") {
      const newSummary = mergeDecisions.summary.choice === "take"
        ? parsedData.summary
        : mergeDecisions.summary.mergedValue || parsedData.summary;

      if (newSummary.trim()) {
        const cleanSum = newSummary.trim();
        if (isCareerProfile(updatedCareer)) {
          if (
            !updatedCareer.summaries.some(
              (s) => normalizeDedupText(s.text) === normalizeDedupText(cleanSum),
            )
          ) {
            updatedCareer.summaries = [
              {
                id: createCareerId("sum"),
                label: "AI Import",
                text: cleanSum,
                provenance: prov,
              } as any,
              ...updatedCareer.summaries,
            ];
            hasChanges = true;
          }
        } else {
          const master = updatedCareer as MasterProfile;
          const existingMasterText = master.professionalSummary?.text ?? "";
          if (normalizeDedupText(existingMasterText) !== normalizeDedupText(cleanSum)) {
            master.summaries = [
              {
                id: createCareerId("sum"),
                label: "AI Import",
                text: cleanSum,
                provenance: prov,
              } as any,
              ...master.summaries.filter(
                (s) => normalizeDedupText(s.text) !== normalizeDedupText(cleanSum),
              ),
            ];
            hasChanges = true;
          }
        }
      }
    }

    // Apply skills decision (deduplicated against existing records)
    if (mergeDecisions.skills?.choice !== "keep") {
      const newSkills = mergeDecisions.skills.choice === "take"
        ? parsedData.skills
        : (mergeDecisions.skills.mergedValue || parsedData.skills.join(", ")).split(",").map(s => s.trim()).filter(Boolean);

      const existingSkillNames = new Set(
        updatedCareer.skills.map((s) => normalizeDedupText(s.name)),
      );
      const filteredSkills = newSkills.filter((name) => {
        const k = normalizeDedupText(name);
        if (!k || existingSkillNames.has(k)) return false;
        existingSkillNames.add(k);
        return true;
      });
      if (filteredSkills.length > 0) {
        const newSkillEntries = filteredSkills.map(name => ({
          id: createCareerId("skl"),
          name,
          category: "Confirmed",
          proficiency: "core" as const,
          evidence: "",
          provenance: prov,
        }));
        updatedCareer.skills = [...newSkillEntries, ...updatedCareer.skills];
        hasChanges = true;
      }
    }

    // Apply experience (deduplicated against existing records)
    if (parsedData.experience.length > 0) {
      const existingExpKeys = new Set(
        updatedCareer.experience.map(
          (e) => `${e.role.trim().toLowerCase()}|${e.company.trim().toLowerCase()}`,
        ),
      );
      const newExpEntries = parsedData.experience
        .filter(
          (exp) =>
            !existingExpKeys.has(
              `${exp.title.trim().toLowerCase()}|${exp.company.trim().toLowerCase()}`,
            ),
        )
        .map((exp) => {
          const dateParts = exp.dateRange.split(/[-–—]/);
          const startDate = dateParts[0]?.trim() || "";
          const endDatePart = dateParts[1]?.trim() || "";
          const current = /present|current|now/i.test(exp.dateRange);

          return {
            id: createCareerId("exp"),
            role: exp.title,
            company: exp.company,
            location: exp.location,
            startDate,
            endDate: current ? "" : endDatePart,
            current,
            summary: "",
            responsibilities: [],
            bullets: exp.bullets.map((b) => ({
              id: createCareerId("bul"),
              text: b,
              provenance: prov,
            })),
            skillsUsed: [],
            provenance: prov,
          };
        });
      if (newExpEntries.length > 0) {
        updatedCareer.experience = [...newExpEntries, ...updatedCareer.experience];
        hasChanges = true;
      }
    }

    // Apply education (deduplicated against existing records)
    if (parsedData.education.length > 0) {
      const existingEduKeys = new Set(
        updatedCareer.education.map(
          (e) => `${e.institution.trim().toLowerCase()}|${e.degree.trim().toLowerCase()}`,
        ),
      );
      const newEduEntries = parsedData.education
        .filter(
          (edu) =>
            !existingEduKeys.has(
              `${edu.institution.trim().toLowerCase()}|${edu.degree.trim().toLowerCase()}`,
            ),
        )
        .map((edu) => ({
          id: createCareerId("edu"),
          institution: edu.institution,
          degree: edu.degree,
          dateRange: edu.dateRange,
          details: edu.details,
          provenance: prov,
        }));
      if (newEduEntries.length > 0) {
        updatedCareer.education = [...newEduEntries, ...updatedCareer.education];
        hasChanges = true;
      }
    }

    // Apply certifications (deduplicated)
    if (parsedData.certifications.length > 0) {
      const existingCertKeys = new Set(
        updatedCareer.certifications.map((c) => c.name.trim().toLowerCase()),
      );
      const newCertEntries = parsedData.certifications
        .filter((cert) => !existingCertKeys.has(cert.trim().toLowerCase()))
        .map((cert) => ({
          id: createCareerId("cert"),
          name: cert,
          issuer: "",
          date: "",
          provenance: prov,
        }));
      if (newCertEntries.length > 0) {
        updatedCareer.certifications = [...newCertEntries, ...updatedCareer.certifications];
        hasChanges = true;
      }
    }

    // Apply projects (deduplicated)
    if (parsedData.projects.length > 0) {
      const existingProjKeys = new Set(
        updatedCareer.projects.map((p) => p.name.trim().toLowerCase()),
      );
      const newProjEntries = parsedData.projects
        .filter((proj) => !existingProjKeys.has(proj.name.trim().toLowerCase()))
        .map((proj) => ({
          id: createCareerId("prj"),
          name: proj.name,
          description: proj.description,
          technologies: proj.technologies,
          url: proj.url || "",
          provenance: prov,
        }));
      if (newProjEntries.length > 0) {
        updatedCareer.projects = [...newProjEntries, ...updatedCareer.projects];
        hasChanges = true;
      }
    }

    // Apply languages
    if (parsedData.languages.length > 0) {
      if (isCareerProfile(updatedCareer)) {
        // v1: languages is string[]
        const newLangEntries = parsedData.languages.filter(l => !updatedCareer.languages.includes(l));
        updatedCareer.languages = [...newLangEntries, ...updatedCareer.languages];
      } else {
        // v2: languages is MasterLanguage[]
        const existingNames = new Set(updatedCareer.languages.map(l => l.name.toLowerCase()));
        const newLangEntries = parsedData.languages
          .filter(l => !existingNames.has(l.toLowerCase()))
          .map(lang => ({
            id: createCareerId("lang"),
            name: lang,
            proficiency: "",
            provenance: prov,
          }));
        (updatedCareer as MasterProfile).languages = [...newLangEntries, ...updatedCareer.languages];
      }
      hasChanges = true;
    }

    // Apply publications and awards
    if (Array.isArray(parsedData.publicationsAndAwards) && parsedData.publicationsAndAwards.length > 0) {
      if (isCareerProfile(updatedCareer)) {
        const newPubEntries = parsedData.publicationsAndAwards.map(pub => ({
          id: createCareerId("pub"),
          title: pub,
          venueOrIssuer: "",
          date: "",
          url: "",
          provenance: prov,
        }));
        updatedCareer.publicationsAndAwards = [...newPubEntries, ...updatedCareer.publicationsAndAwards];
      } else {
        const newPubCerts = parsedData.publicationsAndAwards.map(pub => ({
          id: createCareerId("cert"),
          name: pub,
          issuer: "Publication / Award",
          date: "",
          provenance: prov,
        }));
        (updatedCareer as MasterProfile).certifications = [...newPubCerts, ...updatedCareer.certifications];
      }
      hasChanges = true;
    }

    if (hasChanges || extraction || replaceTargetDraft) {
      let docRecord: MasterProfile["sourceDocuments"][number] | undefined;
      if (extraction) {
        let preservedMeta: {
          storedFileId?: string;
          sha256?: string;
          byteSize?: number;
          binaryPreserved?: boolean;
        } = {};
        if (extraction.stagingId) {
          try {
            const preserved = await window.keet.documents.preserveOriginal({
              stagingId: extraction.stagingId,
              fileName: extraction.fileName,
              format: extraction.format,
            });
            if (preserved.ok && preserved.storedFileId) {
              preservedMeta = {
                storedFileId: preserved.storedFileId,
                sha256: preserved.sha256,
                byteSize: preserved.byteSize,
                binaryPreserved: true,
              };
            }
          } catch {
            // Preserve extracted text even if binary original could not be copied.
          }
        }
        docRecord = {
          id: createCareerId("doc"),
          fileName: extraction.fileName,
          format: extraction.format,
          importedAt: now,
          charCount: extraction.charCount,
          excerpt: extraction.text.slice(0, 24_000),
          ...(extraction.qualityReport
            ? {
                extractionStatus: extraction.qualityReport.status,
                qualityIssues: extraction.qualityReport.issues
                  .map((i) => `${i.title}: ${i.detail}`)
                  .slice(0, 12),
              }
            : {}),
          ...preservedMeta,
        };
        updatedCareer.sourceDocuments = [
          docRecord,
          ...updatedCareer.sourceDocuments.filter(
            (d) =>
              !(d.fileName === docRecord!.fileName && d.sha256 && d.sha256 === docRecord!.sha256),
          ),
        ].slice(0, 15);
      }

      const aiDraftMd = buildAiDraftMarkdown(parsedData);
      let finalCareer: CareerProfileUnion = {
        ...updatedCareer,
        updatedAt: now,
      };
      let completedResult: {
        draftId?: string;
        draftName?: string;
        mode: "added" | "replaced" | "memory-only";
      } = { mode: "memory-only" };

      if (isMasterProfile(finalCareer)) {
        const draftMarkdown =
          aiDraftMd.replace(/\s+/g, "").length >= 40
            ? aiDraftMd
            : composeMasterResumeMarkdown(finalCareer);

        if (replaceTargetDraft) {
          const isTailored = replaceTargetDraft.kind !== "master";
          const targetBase = isTailored
            ? {
                ...career,
                ...(docRecord
                  ? {
                      sourceDocuments: [
                        docRecord,
                        ...career.sourceDocuments.filter(
                          (d) =>
                            !(docRecord!.sha256 && d.sha256 === docRecord!.sha256) &&
                            !(docRecord!.storedFileId && d.storedFileId === docRecord!.storedFileId),
                        ),
                      ].slice(0, 15),
                    }
                  : {}),
              }
            : finalCareer;
          if (isMasterProfile(targetBase)) {
            const replaced = replaceCvDraftContent(targetBase, replaceTargetDraft.id, {
              contentMarkdown: draftMarkdown,
              note: `Replaced via AI import${extraction?.fileName ? ` (${extraction.fileName})` : ""}`,
              sourceDocument: docRecord,
              reviewStatus: "unreviewed",
              now,
            });
            if (!replaced.ok) {
              feedback.toast(replaced.reason, { tone: "error" });
              return;
            }
            finalCareer = replaced.career;
            completedResult = {
              draftId: replaced.updated.id,
              draftName: replaced.updated.name,
              mode: "replaced",
            };
          }
        } else if (draftMarkdown.replace(/\s+/g, "").length >= 40) {
          const hasMaster = finalCareer.cvDrafts.some(
            (d) => d.kind === "master" && d.status !== "archived",
          );
          const created = createResumeVersion(
            {
              name: hasMaster
                ? (extraction?.fileName?.replace(/\.[^.]+$/, "").trim() || "AI Imported CV")
                : "Master CV",
              kind: hasMaster ? "tailored" : "master",
              targetRole:
                parsedData.headline ||
                finalCareer.identity.headline ||
                finalCareer.targetRoles[0] ||
                "General",
              status: hasMaster ? "draft" : "ready",
              sourceDocumentId: docRecord?.id,
              sourceDocumentName: docRecord?.fileName,
              reviewStatus: "unreviewed",
              contentMarkdown: draftMarkdown,
              note: `Imported via AI${extraction?.fileName ? ` from ${extraction.fileName}` : ""}`,
            },
            now,
          );
          finalCareer = {
            ...finalCareer,
            cvDrafts: [created, ...finalCareer.cvDrafts],
          };
          completedResult = {
            draftId: created.id,
            draftName: created.name,
            mode: "added",
          };
        }
      }

      const payloadToSave = isMasterProfile(finalCareer)
        ? deduplicateMasterProfile(finalCareer, now).profile
        : finalCareer;

      const ok = await onSaveCareer(
        payloadToSave,
        replaceTargetDraft
          ? `Replaced "${replaceTargetDraft.name}" (previous copy kept in history)`
          : `Imported CV data from ${extraction?.fileName || "file"}`,
      );
      if (ok === false) return;
      clearPendingCvImport();
      feedback.toast(
        replaceTargetDraft
          ? `Replaced "${replaceTargetDraft.name}" with AI-extracted content.`
          : "CV imported. Review details anytime in Career Memory & CV Studio.",
        { tone: "success" },
      );
      onCompleted?.(completedResult);
      onClose();
    } else {
      feedback.toast("No changes to apply.", { tone: "info" });
    }
  };

  const renderMergeField = ({ key, label, aiValue, currentValue }: { key: string; label: string; aiValue: string; currentValue: string }) => {
    const decision = mergeDecisions[key];
    const hasConflict = aiValue && currentValue && aiValue.trim().toLowerCase() !== currentValue.trim().toLowerCase();
    const hasAi = aiValue.trim().length > 0;
    const hasCurrent = currentValue.trim().length > 0;

    if (!hasAi && !hasCurrent) return null;

    return (
      <Card variant="borderless" className="p-4 space-y-3">
        <div className="font-body-strong text-ink-primary">{label}</div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Current (My) Value */}
          <div className={`rounded-lg border p-3 ${hasCurrent ? "bg-bg-surface" : "bg-bg-subtle"}`}>
            <div className="flex items-center gap-1.5 font-caption2 text-ink-muted mb-2">
              <ShieldCheck size={10} strokeWidth={ICON_STROKE} className="text-state-success" />
              <span>My Record (Verified)</span>
            </div>
            <div className="font-mono font-caption1 text-ink-secondary min-h-[40px] whitespace-pre-wrap">
              {currentValue || <span className="text-ink-muted italic">(empty)</span>}
            </div>
          </div>

          {/* AI Extracted Value */}
          <div className={`rounded-lg border p-3 ${hasAi ? "bg-accent-tint" : "bg-bg-subtle"}`}>
            <div className="flex items-center gap-1.5 font-caption2 text-ink-muted mb-2">
              <Sparkles size={10} strokeWidth={ICON_STROKE} className="text-accent-text" />
              <span>AI Extracted (Suggested)</span>
            </div>
            <div className="font-mono font-caption1 text-ink-secondary min-h-[40px] whitespace-pre-wrap">
              {aiValue || <span className="text-ink-muted italic">(not found in CV)</span>}
            </div>
          </div>
        </div>

        {/* Merge Controls */}
        {hasConflict && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line-subtle">
            <span className="font-caption2 text-ink-muted">Conflict detected — choose:</span>
            <Button
              variant={decision?.choice === "keep" ? "primary" : "ghost"}
              size="sm"
              onClick={() => handleMergeChoice(key, "keep")}
            >
              Keep Mine
            </Button>
            <Button
              variant={decision?.choice === "take" ? "primary" : "ghost"}
              size="sm"
              onClick={() => handleMergeChoice(key, "take")}
            >
              Take Incoming
            </Button>
            <Button
              variant={decision?.choice === "merge" ? "primary" : "ghost"}
              size="sm"
              onClick={() => {
                setMergeDialog({
                  key,
                  label,
                  currentValue,
                  aiValue,
                  draft: decision?.mergedValue ?? currentValue,
                });
              }}
            >
              Merge
            </Button>
            {decision?.choice === "merge" && decision.mergedValue && (
              <span className="font-caption2 text-state-success ml-2">Merged: {decision.mergedValue.slice(0, 50)}...</span>
            )}
          </div>
        )}

        {!hasConflict && hasAi && !hasCurrent && (
          <div className="pt-2 border-t border-line-subtle">
            <Button variant="secondary" size="sm" onClick={() => handleMergeChoice(key, "take")}>
              <ArrowRight size={12} strokeWidth={2} /> Add to Profile
            </Button>
          </div>
        )}

        {!hasConflict && !hasAi && hasCurrent && (
          <div className="pt-2 border-t border-line-subtle">
            <span className="font-caption1 text-ink-muted">No AI suggestion for this field — keeping verified record.</span>
          </div>
        )}
      </Card>
    );
  };

  if (step === "pick") {
    return (
      <div ref={pickStepRef} tabIndex={-1} className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-title2 font-semibold text-ink-primary">AI-Assisted CV Import</h2>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <X size={16} strokeWidth={ICON_STROKE} />
          </Button>
        </div>

        <Card variant="tint" className="p-8 text-center">
          <FileText size={48} strokeWidth={ICON_STROKE} className="mx-auto text-accent-text mb-4" />
          <h3 className="font-title3 font-semibold text-ink-primary mb-2">Upload your CV</h3>
          <p className="font-body text-ink-secondary mb-6 max-w-md mx-auto">
            Upload a PDF, DOCX, or TXT file. Eave will extract the text locally, then use AI to structure it into your Career Profile with full review control.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button variant="primary" size="lg" onClick={handlePickFile} className="w-full sm:w-auto">
              <FileText size={16} strokeWidth={ICON_STROKE} />
              <span>Choose CV File</span>
            </Button>
            <Button variant="secondary" size="lg" onClick={onClose} className="w-full sm:w-auto">
              Cancel
            </Button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt"
            onChange={handleFileSelect}
            className="hidden"
          />
        </Card>

        <Notice tone="info" compact message="File is processed locally — text extracted on your machine. AI extraction only runs with your explicit consent. Every extracted field is tagged as AI-suggested — never auto-accepted. You control merge decisions: Keep mine / Take incoming / Merge." />
      </div>
    );
  }

  if (step === "extract") {
    return (
      <div ref={extractStepRef} tabIndex={-1} className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-title2 font-semibold text-ink-primary">Extracting Text…</h2>
          <Button variant="ghost" size="sm" onClick={() => setStep("pick")}>
            <X size={16} strokeWidth={ICON_STROKE} />
          </Button>
        </div>

        <Card variant="tint" className="p-8 text-center">
          <Loader2 size={48} strokeWidth={ICON_STROKE} className="mx-auto text-accent-text mb-4 animate-spin" />
          <h3 className="font-title3 font-semibold text-ink-primary mb-2">Reading your CV</h3>
          <p className="font-body text-ink-secondary">Extracting text from <strong>{extraction?.fileName || "file"}</strong>…</p>
        </Card>
      </div>
    );
  }

  // Step === "review"
  const tabsItems = [
    { id: "side-by-side", label: "Side-by-Side Review" },
    { id: "ai-extracted", label: "AI Extracted Only" },
    { id: "original", label: "Original Text" },
  ];

  return (
    <div ref={reviewStepRef} tabIndex={-1} className="max-w-5xl mx-auto space-y-4 h-[calc(100vh-200px)] flex flex-col">
      <div className="flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setStep("pick")}>
            <ArrowLeft size={16} strokeWidth={ICON_STROKE} />
          </Button>
          <h2 className="font-title2 font-semibold text-ink-primary">Review &amp; Merge</h2>
          {extraction && (
            <span className="font-caption2 text-ink-muted bg-bg-subtle px-2 py-0.5 rounded">
              {extraction.fileName} · {extraction.charCount.toLocaleString()} chars
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void runAiExtraction(false)} loading={aiLoading} disabled={!!aiResult}>
            <RefreshCw size={14} strokeWidth={ICON_STROKE} />
            <span>{aiResult ? "Re-run AI Extraction" : "Extract with AI"}</span>
          </Button>
          <Button variant="primary" size="sm" onClick={applyMergeDecisions} loading={saving} disabled={!parsedData}>
            <Check size={14} strokeWidth={2} />
            <span>Apply to Profile</span>
          </Button>
        </div>
      </div>

      {extraction?.qualityReport && extraction.qualityReport.status !== "ok" && (
        <Notice
          tone={extraction.qualityReport.status === "poor" ? "error" : "warning"}
          compact
          title={
            extraction.qualityReport.status === "poor"
              ? "Poor text extraction detected"
              : "Extraction warnings detected"
          }
          message={`${extraction.qualityReport.issues.map((i) => i.title).join(" · ")}. Review all extracted fields carefully — AI suggestions remain excluded from live prompts until you confirm them in Career Memory.`}
        />
      )}

      {pendingConsent && (
        <Notice
          tone="warning"
          compact
          title="External AI consent required"
          message="AI-Assisted Import sends the extracted CV text to your configured provider. Your CV is not auto-saved and remains local unless you approve."
          action={
            <Button variant="primary" size="sm" onClick={() => void runAiExtraction(true)} loading={aiLoading}>
              Approve Once &amp; Extract
            </Button>
          }
        />
      )}

      {!aiLoading && !parsedData && !aiResult && !pendingConsent && (
        <Card variant="tint" className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="font-caption1 text-ink-secondary">
            Text extracted locally ({extraction?.charCount.toLocaleString() ?? 0} chars). Click <strong>Extract with AI</strong> to structure sections for review, or inspect the raw extracted text below.
          </div>
          <Button variant="primary" size="sm" onClick={() => void runAiExtraction(false)}>
            <Sparkles size={13} strokeWidth={ICON_STROKE} />
            <span>Extract with AI</span>
          </Button>
        </Card>
      )}

      {aiLoading && (
        <Card variant="tint" className="p-4 text-center">
          <Loader2 size={24} strokeWidth={ICON_STROKE} className="mx-auto text-accent-text mb-2 animate-spin" />
          <p className="font-body text-ink-secondary">AI is structuring your CV data…</p>
        </Card>
      )}

      {!aiLoading && !parsedData && aiResult && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Notice tone="warning" compact message="The AI returned a response that couldn't be parsed as structured JSON. Retry AI extraction or review the raw output below." />
            <Button variant="secondary" size="sm" onClick={() => void runAiExtraction(false)} loading={aiLoading}>
              <RefreshCw size={13} strokeWidth={ICON_STROKE} />
              <span>Retry AI Extraction</span>
            </Button>
          </div>
          <Textarea
            label="Raw AI Output"
            rows={15}
            value={aiResult}
            readOnly
            className="font-mono font-caption1"
          />
        </Card>
      )}

      {parsedData && (
        <div className="flex-1 overflow-hidden flex flex-col">
          <Tabs
            items={tabsItems}
            value={activeTab}
            onChange={(id) => setActiveTab(id as "side-by-side" | "ai-extracted" | "original")}
            ariaLabel="CV Import Review Tabs"
            className="flex-shrink-0"
          />

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {activeTab === "side-by-side" && (
              <div className="space-y-4">
                <Notice tone="info" compact message="For each field with a conflict, choose Keep Mine (your verified record), Take Incoming (AI extraction), or Merge (combine both). Fields without conflicts can be added with one click." />
                <div className="space-y-4">
                  {mergeableFields.map(field => renderMergeField(field))}

                  {/* Experience section */}
                  {parsedData.experience.length > 0 && (
                    <Card variant="borderless" className="p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="font-body-strong text-ink-primary">Experience ({parsedData.experience.length} entries)</div>
                        <span className="font-caption2 text-ink-muted">All entries will be added as AI-suggested</span>
                      </div>
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {parsedData.experience.map((exp, idx) => (
                          <div key={idx} className="rounded-lg border border-line-subtle bg-accent-tint p-3 font-caption1">
                            <div className="font-medium text-ink-primary">
                              {exp.title} {exp.company ? ` @ ${exp.company}` : ""} {exp.dateRange ? `(${exp.dateRange})` : ""}
                            </div>
                            {exp.location && <div className="text-ink-secondary">📍 {exp.location}</div>}
                            {exp.bullets.length > 0 && (
                              <ul className="mt-1 ml-4 list-disc space-y-0.5">
                                {exp.bullets.slice(0, 3).map((b, i) => (
                                  <li key={i} className="text-ink-secondary">{b}</li>
                                ))}
                                {exp.bullets.length > 3 && <li className="text-ink-muted">+{exp.bullets.length - 3} more</li>}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  {/* Education section */}
                  {parsedData.education.length > 0 && (
                    <Card variant="borderless" className="p-4 space-y-3">
                      <div className="font-body-strong text-ink-primary">Education ({parsedData.education.length} entries)</div>
                      <div className="space-y-1">
                        {parsedData.education.map((edu, idx) => (
                          <div key={idx} className="rounded-lg border border-line-subtle bg-accent-tint p-2 font-caption1">
                            <div className="font-medium text-ink-primary">{edu.degree} — {edu.institution}</div>
                            {edu.dateRange && <div className="text-ink-secondary">{edu.dateRange}</div>}
                            {edu.details && <div className="text-ink-secondary">{edu.details}</div>}
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  {/* Projects section */}
                  {parsedData.projects.length > 0 && (
                    <Card variant="borderless" className="p-4 space-y-3">
                      <div className="font-body-strong text-ink-primary">Projects ({parsedData.projects.length} entries)</div>
                      <div className="space-y-1">
                        {parsedData.projects.map((proj, idx) => (
                          <div key={idx} className="rounded-lg border border-line-subtle bg-accent-tint p-2 font-caption1">
                            <div className="font-medium text-ink-primary">{proj.name}</div>
                            {proj.description && <div className="text-ink-secondary">{proj.description.slice(0, 120)}…</div>}
                            {proj.technologies.length > 0 && <div className="text-ink-muted">Tech: {proj.technologies.join(", ")}</div>}
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  {/* Certifications, Languages, Publications */}
                  {(parsedData.certifications.length > 0 || parsedData.languages.length > 0 || parsedData.publicationsAndAwards.length > 0) && (
                    <Card variant="borderless" className="p-4 space-y-3">
                      {parsedData.certifications.length > 0 && (
                        <div>
                          <div className="font-caption2 text-ink-muted mb-1">Certifications</div>
                          <div className="flex flex-wrap gap-1">{parsedData.certifications.map((c, i) => <span key={i} className="px-2 py-0.5 bg-accent-tint text-accent-text rounded font-caption2">{c}</span>)}</div>
                        </div>
                      )}
                      {parsedData.languages.length > 0 && (
                        <div>
                          <div className="font-caption2 text-ink-muted mb-1">Languages</div>
                          <div className="flex flex-wrap gap-1">{parsedData.languages.map((l, i) => <span key={i} className="px-2 py-0.5 bg-accent-tint text-accent-text rounded font-caption2">{l}</span>)}</div>
                        </div>
                      )}
                      {parsedData.publicationsAndAwards.length > 0 && (
                        <div>
                          <div className="font-caption2 text-ink-muted mb-1">Publications &amp; Awards</div>
                          <ul className="ml-4 list-disc space-y-0.5 font-caption1 text-ink-secondary">
                            {parsedData.publicationsAndAwards.map((p, i) => <li key={i}>{p}</li>)}
                          </ul>
                        </div>
                      )}
                    </Card>
                  )}
                </div>
              </div>
            )}

            {activeTab === "ai-extracted" && (
              <Card variant="borderless" className="h-full">
                <Textarea
                  label="AI Extracted Output (Markdown)"
                  rows={35}
                  value={aiResult}
                  readOnly
                  className="font-mono font-caption1 h-full"
                />
              </Card>
            )}

            {activeTab === "original" && extraction?.ok && (
              <Card variant="borderless" className="h-full">
                <Textarea
                  label="Original Extracted Text"
                  rows={35}
                  value={extraction.text}
                  readOnly
                  className="font-mono font-caption1 h-full"
                />
              </Card>
            )}
          </div>
        </div>
      )}
      <Dialog
        open={Boolean(mergeDialog)}
        onClose={() => setMergeDialog(null)}
        title={mergeDialog ? `Merge ${mergeDialog.label}` : "Merge field"}
        description="Edit the combined value to keep in your Career Profile."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setMergeDialog(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (!mergeDialog) return;
                handleMergeChoice(mergeDialog.key, "merge", mergeDialog.draft);
                setMergeDialog(null);
              }}
            >
              Apply Merge
            </Button>
          </div>
        }
      >
        {mergeDialog && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-2.5">
                <div className="font-caption2 font-medium text-ink-muted">Mine (verified)</div>
                <p className="mt-1 whitespace-pre-wrap font-caption1 text-ink-secondary">
                  {mergeDialog.currentValue || "(empty)"}
                </p>
              </div>
              <div className="rounded-lg border border-line-subtle bg-bg-subtle p-2.5">
                <div className="font-caption2 font-medium text-ink-muted">Incoming (imported)</div>
                <p className="mt-1 whitespace-pre-wrap font-caption1 text-ink-secondary">
                  {mergeDialog.aiValue || "(empty)"}
                </p>
              </div>
            </div>
            <Textarea
              label="Merged value"
              rows={4}
              value={mergeDialog.draft}
              onChange={(e) =>
                setMergeDialog((prev) => (prev ? { ...prev, draft: e.target.value } : null))
              }
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}