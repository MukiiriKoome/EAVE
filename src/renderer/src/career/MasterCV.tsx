import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  composeMasterResumeMarkdown,
  isCareerProfile,
  type CareerProfileUnion,
} from "@shared/career";
import {
  analyzeResumeAtsLocal,
  exportResumeToAtsHtml,
  exportResumeToMarkdown,
  exportResumeToPlainText,
  findQuantificationOpportunities,
  type AtsCheckItem,
  type AtsHeuristicResult,
  type QuantificationOpportunity,
} from "@shared/careerLocalAnalysis";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { semanticClasses } from "../lib/tokens";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileText,
  ICON_STROKE,
  Printer,
  RotateCcw,
  Target,
  X,
  Zap,
} from "../components/icons";
import { Button, Card, Notice, Textarea, Tooltip } from "../components/ui";

/** Simple informational tag/badge for non-status labels */
function InfoTag({ children, className = "" }: { children: ReactNode; className?: string }): JSX.Element {
  return (
    <span className={`inline-flex items-center rounded-full ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-2 py-0.5 ${semanticClasses.type.caption2} ${semanticClasses.text.secondary} ${className}`}>
      {children}
    </span>
  );
}

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
}

// Section types for folding
interface CvSection {
  id: string;
  label: string;
  level: number; // heading level (1-3)
  startLine: number;
  endLine: number;
  content: string;
}

interface QuickFixAction {
  id: string;
  label: string;
  description: string;
  apply: (text: string) => string;
  check: AtsCheckItem | null;
}

const DEBOUNCE_MS = 400;

// Parse markdown into sections for folding
function parseSections(text: string): CvSection[] {
  const lines = text.split("\n");
  const sections: CvSection[] = [];
  let currentSection: CvSection | null = null;
  let lastHeadingIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);

    if (headingMatch) {
      // Close previous section
      if (currentSection && lastHeadingIndex >= 0) {
        currentSection.endLine = i - 1;
        currentSection.content = lines.slice(currentSection.startLine, currentSection.endLine + 1).join("\n");
        sections.push(currentSection);
      }

      // Start new section
      currentSection = {
        id: `section-${sections.length}`,
        label: headingMatch[2].trim(),
        level: headingMatch[1].length,
        startLine: i,
        endLine: lines.length - 1,
        content: "",
      };
      lastHeadingIndex = i;
    }
  }

  // Close final section
  if (currentSection && lastHeadingIndex >= 0) {
    currentSection.endLine = lines.length - 1;
    currentSection.content = lines.slice(currentSection.startLine, currentSection.endLine + 1).join("\n");
    sections.push(currentSection);
  }

  // If no sections found, treat entire text as one section
  if (sections.length === 0 && text.trim()) {
    sections.push({
      id: "section-0",
      label: "Document",
      level: 1,
      startLine: 0,
      endLine: lines.length - 1,
      content: text,
    });
  }

  return sections;
}

// Build quick-fix actions based on ATS checks and quantification opportunities
function buildQuickFixes(
  _text: string,
  atsResult: AtsHeuristicResult | null,
  quantOps: QuantificationOpportunity[]
): QuickFixAction[] {
  const fixes: QuickFixAction[] = [];

  // Fix: Add missing standard sections
  if (atsResult) {
    const sectionsCheck = atsResult.checks.find(c => c.id === "sections");
    if (sectionsCheck && sectionsCheck.status !== "pass") {
      fixes.push({
        id: "add-sections",
        label: "Add missing standard sections",
        description: "Insert Summary, Experience, Skills, Education headings",
        check: sectionsCheck,
        apply: (currentText) => {
          const hasSummary = /^#+\s*(summary|profile)\b/im.test(currentText);
          const hasExperience = /^#+\s*(experience|work|employment)\b/im.test(currentText);
          const hasSkills = /^#+\s*(skills|technical\s+skills|competencies)\b/im.test(currentText);
          const hasEducation = /^#+\s*(education|qualifications)\b/im.test(currentText);

          const additions: string[] = [];
          if (!hasSummary) additions.push("## Summary\n\n");
          if (!hasExperience) additions.push("## Experience\n\n");
          if (!hasSkills) additions.push("## Skills\n\n");
          if (!hasEducation) additions.push("## Education\n\n");

          if (additions.length === 0) return currentText;

          // Insert after first heading or at start
          const firstHeadingIdx = currentText.search(/^#\s+/m);
          if (firstHeadingIdx > 0) {
            return currentText.slice(0, firstHeadingIdx) + additions.join("") + currentText.slice(firstHeadingIdx);
          }
          return additions.join("") + currentText;
        },
      });
    }

    // Fix: Improve bullets with action verbs
    const bulletsCheck = atsResult.checks.find(c => c.id === "bullets");
    if (bulletsCheck && bulletsCheck.status !== "pass") {
      fixes.push({
        id: "improve-bullets",
        label: "Strengthen bullet points",
        description: "Start bullets with action verbs; add measurable outcomes",
        check: bulletsCheck,
        apply: (_currentText) => {
          // This is a placeholder - real implementation would be more sophisticated
          return _currentText; // User needs to manually improve
        },
      });
    }

    // Fix: Remove multi-column layout risk
    const layoutCheck = atsResult.checks.find(c => c.id === "layout");
    if (layoutCheck && layoutCheck.status === "warn") {
      fixes.push({
        id: "fix-layout",
        label: "Simplify layout for ATS",
        description: "Remove tables, columns, and complex formatting",
        check: layoutCheck,
        apply: (currentText) => {
          return currentText
            .replace(/\|[^|\n]+\|[^|\n]+\|/g, (match) => match.replace(/\|/g, " — "))
            .replace(/\t+/g, "  ");
        },
      });
    }
  }

  // Fix: Quantification opportunities
  if (quantOps.length > 0) {
    const unquantifiedCount = quantOps.length;
    fixes.push({
      id: "add-metrics",
      label: `Add metrics to ${unquantifiedCount} bullet${unquantifiedCount !== 1 ? "s" : ""}`,
      description: "Attach numbers, percentages, or scale to strengthen impact",
      check: null,
      apply: (currentText) => currentText, // Manual action needed
    });
  }

  // Fix: Missing keywords (if JD provided)
  if (atsResult && atsResult.missingKeywords.length > 0) {
    fixes.push({
      id: "add-keywords",
      label: `Integrate ${Math.min(atsResult.missingKeywords.length, 5)} missing keywords`,
      description: `Consider adding: ${atsResult.missingKeywords.slice(0, 5).join(", ")}`,
      check: atsResult.checks.find(c => c.id === "keywords") || null,
      apply: (currentText) => currentText, // Manual action needed
    });
  }

  return fixes;
}

export function MasterCV({
  career,
  settings: _settings,
  saving,
  onSaveCareer,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);

  // For v2, use cvDrafts instead of resumeVersions
  const masterVersions = isV1
    ? career.resumeVersions.filter((v) => v.kind === "master" && v.status !== "archived")
    : career.cvDrafts.filter((v) => v.kind === "master" && v.status !== "archived");

  const [draftText, setDraftText] = useState<string>(
    masterVersions[0]?.contentMarkdown ?? (isV1 ? composeMasterResumeMarkdown(career) : ""),
  );
  const [atsLocal, setAtsLocal] = useState<AtsHeuristicResult | null>(null);
  const [showAts, setShowAts] = useState(false);
  const [quantOps, setQuantOps] = useState<QuantificationOpportunity[]>([]);
  const [sections, setSections] = useState<CvSection[]>([]);
  const [foldedSections, setFoldedSections] = useState<Set<string>>(new Set());
  const [showQuickFixes, setShowQuickFixes] = useState(false);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [liveScore, setLiveScore] = useState<number | null>(null);
  const [quickFixes, setQuickFixes] = useState<QuickFixAction[]>([]);

  const debounceRef = useRef<number | null>(null);
  const selectedVersion = masterVersions[0];

  // Parse sections whenever draft changes
  useEffect(() => {
    setSections(parseSections(draftText));
  }, [draftText]);

  // Debounced live ATS analysis
  const runLiveAnalysis = useCallback((text: string) => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const ats = analyzeResumeAtsLocal(text, "");
      const qops = findQuantificationOpportunities(text);
      setAtsLocal(ats);
      setQuantOps(qops);
      setLiveScore(ats.heuristicScore);
      setQuickFixes(buildQuickFixes(text, ats, qops));
    }, DEBOUNCE_MS);
  }, []);

  useEffect(() => {
    runLiveAnalysis(draftText);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [draftText, runLiveAnalysis]);

  const handleRunLocalChecks = (): void => {
    setAtsLocal(analyzeResumeAtsLocal(draftText, ""));
    setShowAts(true);
  };

  const handleExport = async (format: "md" | "html" | "txt" | "pdf"): Promise<void> => {
    const baseName = (selectedVersion?.name || "eave-master-cv")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    const content =
      format === "html" || format === "pdf"
        ? exportResumeToAtsHtml(selectedVersion?.name || "Master CV", draftText)
        : format === "txt"
          ? exportResumeToPlainText(draftText)
          : exportResumeToMarkdown(draftText);

    const res = await window.keet.career.exportFile({
      suggestedName: baseName,
      content,
      format,
    });
    if (!res.cancelled && !res.error) {
      feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
    } else if (res.error) {
      feedback.toast(res.error, { tone: "error" });
    }
  };

  const handlePrint = async (): Promise<void> => {
    // Create a print-friendly window
    const printWindow = window.open("", "_blank", "width=800,height=1000");
    if (!printWindow) {
      feedback.toast("Please allow popups to print", { tone: "warning" });
      return;
    }
    const htmlContent = exportResumeToAtsHtml(selectedVersion?.name || "Master CV", draftText);
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.focus();
    // Wait for content to load then print
    printWindow.onload = () => {
      printWindow.print();
    };
  };

  const handleSave = async (): Promise<void> => {
    if (!draftText.trim()) return;
    if (!isV1) {
      feedback.toast("Master CV editing is only available for legacy Career Profile (v1).", { tone: "warning" });
      return;
    }
    if (!selectedVersion) {
      feedback.toast("No master version found. Create one in Resume Studio (legacy).", { tone: "warning" });
      return;
    }

    const { updateResumeVersionWithHistory } = await import("@shared/career");
    const updated = updateResumeVersionWithHistory(selectedVersion, draftText, "Saved Master CV");
    await onSaveCareer(
      {
        ...career,
        resumeVersions: career.resumeVersions.map((v) => (v.id === updated.id ? updated : v)),
      },
      `Saved Master CV`,
    );
  };

  const handleFoldToggle = (sectionId: string) => {
    setFoldedSections(prev => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  };

  const handleFoldAll = (fold: boolean) => {
    if (fold) {
      setFoldedSections(new Set(sections.map(s => s.id)));
    } else {
      setFoldedSections(new Set());
    }
  };

  const applyQuickFix = (fix: QuickFixAction) => {
    const newText = fix.apply(draftText);
    if (newText !== draftText) {
      setDraftText(newText);
      feedback.toast(`Applied: ${fix.label}`, { tone: "success" });
    } else {
      feedback.toast(`${fix.label} requires manual editing`, { tone: "info" });
    }
  };

  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDraftText(e.target.value);
  };

  if (!draftText.trim() && masterVersions.length === 0) {
    return (
      <Card variant="tint" className="p-6 max-w-3xl mx-auto">
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <FileText size={24} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
            <h2 className="font-title2 font-semibold text-ink-primary">No Master CV yet</h2>
          </div>
          <p className="font-body leading-relaxed text-ink-secondary">
            Import a CV in <strong>Career Profile</strong> or run <strong>Job Match</strong> to generate your first Master CV.
            The Master CV is your single source of truth — verified facts only, never AI fabrications.
          </p>
          <div className="flex gap-2">
            <Button variant="primary" size="md" onClick={() => window.keet.career.get()}>
              Import CV
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  // Calculate stats
  const charCount = draftText.length;
  const lineCount = draftText.split("\n").length;
  const wordCount = draftText.trim() ? draftText.trim().split(/\s+/).length : 0;

  const scoreColor = liveScore !== null
    ? liveScore >= 80 ? "text-state-success" : liveScore >= 60 ? "text-state-warning" : "text-state-error"
    : "text-ink-muted";

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      {/* Toolbar */}
      <Card variant="borderless" className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <FileText size={18} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
            <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>Master CV</span>
            {selectedVersion && (
              <span className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>Updated {new Date(selectedVersion.updatedAt).toLocaleDateString()}</span>
            )}
          </div>

          {/* Live ATS Score Badge */}
          <div className="flex items-center gap-2">
            <Tooltip label="Live ATS heuristic score (updates as you type)" side="top">
              <div className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium ${scoreColor} ${semanticClasses.bg.subtle}`}>
                <Target size={11} strokeWidth={2} aria-hidden="true" />
                <span>ATS: {liveScore !== null ? liveScore : "—"}/100</span>
              </div>
            </Tooltip>

            <Button variant="secondary" size="sm" onClick={handleRunLocalChecks}>
              <Zap size={13} strokeWidth={ICON_STROKE} />
              <span>Run Full Check</span>
            </Button>
            <Button variant="primary" size="sm" loading={saving} onClick={() => void handleSave()}>
              <Check size={13} strokeWidth={2} />
              <span>Save</span>
            </Button>
          </div>
        </div>

        {/* Section folding controls */}
        {sections.length > 1 && (
          <div className={`flex flex-wrap items-center gap-2 ${semanticClasses.text.muted} ${semanticClasses.type.caption2} border-t ${semanticClasses.border.subtle} pt-2`}>
            <span className="shrink-0">Sections:</span>
            {sections.map((section) => (
              <Button
                key={section.id}
                variant={foldedSections.has(section.id) ? "secondary" : "ghost"}
                size="xs"
                className="h-btn-xs px-2"
                onClick={() => handleFoldToggle(section.id)}
                aria-pressed={foldedSections.has(section.id)}
                aria-label={foldedSections.has(section.id) ? `Unfold ${section.label}` : `Fold ${section.label}`}
              >
                {section.label}
              </Button>
            ))}
            <div className="flex items-center gap-1 ml-auto">
              <Button variant="ghost" size="xs" onClick={() => handleFoldAll(true)}>
                <ChevronDown size={10} strokeWidth={2} />
                Fold All
              </Button>
              <Button variant="ghost" size="xs" onClick={() => handleFoldAll(false)}>
                <ChevronRight size={10} strokeWidth={2} />
                Unfold All
              </Button>
            </div>
          </div>
        )}

        {/* Quick Fixes Panel */}
        {showQuickFixes && quickFixes.length > 0 && (
          <Card variant="subtle" className="p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>Quick Fixes</h4>
              <Button variant="ghost" size="xs" onClick={() => setShowQuickFixes(false)}>
                <X size={12} strokeWidth={ICON_STROKE} />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickFixes.map((fix) => (
                <Button
                  key={fix.id}
                  variant="secondary"
                  size="xs"
                  onClick={() => applyQuickFix(fix)}
                  disabled={fix.apply(draftText) === draftText}
                >
                  <RotateCcw size={10} strokeWidth={2} />
                  {fix.label}
                </Button>
              ))}
            </div>
          </Card>
        )}

        {/* Markdown Editor with Section Folding */}
        <div className="relative">
          <Textarea
            label="Master CV content (Markdown)"
            rows={28}
            value={draftText}
            onChange={handleDraftChange}
            placeholder="Your Master CV appears here after importing a CV or running Job Match. Verified facts only — no AI fabrications."
            className="font-mono font-caption1 leading-relaxed"
          />

          {/* Word/Char count */}
          <div className="absolute bottom-2 right-2 flex items-center gap-3 font-caption2 text-ink-muted">
            <span>{wordCount.toLocaleString()} words</span>
            <span>{charCount.toLocaleString()} chars</span>
            <span>{lineCount.toLocaleString()} lines</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 font-caption2 text-ink-muted">
          <span>Single source of truth · Never overwrites without Save</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => void handleExport("md")}>
              <Download size={12} strokeWidth={ICON_STROKE} />
              <span>Export .md</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void handleExport("html")}>
              Export ATS .html
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void handleExport("txt")}>
              Export .txt
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void handleExport("pdf")}>
              <FileText size={12} strokeWidth={ICON_STROKE} />
              <span>Export PDF</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={handlePrint}>
              <Printer size={12} strokeWidth={ICON_STROKE} />
              <span>Print</span>
            </Button>
            <Button
              variant={showPrintPreview ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setShowPrintPreview(!showPrintPreview)}
            >
              {showPrintPreview ? (
                <>
                  <EyeOff size={12} strokeWidth={2} />
                  <span>Edit Mode</span>
                </>
              ) : (
                <>
                  <Eye size={12} strokeWidth={2} />
                  <span>Print Preview</span>
                </>
              )}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowQuickFixes(!showQuickFixes)}>
              {showQuickFixes ? (
                <>
                  <Check size={12} strokeWidth={2} />
                  <span>Quick Fixes</span>
                </>
              ) : (
                <>
                  <Zap size={12} strokeWidth={2} />
                  <span>Quick Fixes</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </Card>

      {/* Print Preview Mode */}
      {showPrintPreview && draftText.trim() && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-body-strong font-semibold text-ink-primary">Print Preview</h4>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={handlePrint}>
                <Printer size={13} strokeWidth={ICON_STROKE} />
                <span>Print</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void handleExport("pdf")}>
                <FileText size={13} strokeWidth={ICON_STROKE} />
                <span>Export PDF</span>
              </Button>
            </div>
          </div>
          <div
            className="print-preview-content bg-white border border-line-subtle rounded-lg p-8 max-h-[70vh] overflow-auto"
            style={{
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
              fontSize: "11pt",
              lineHeight: 1.6,
              color: "#1a1a2e",
            }}
            dangerouslySetInnerHTML={{
              __html: exportResumeToAtsHtml(selectedVersion?.name || "Master CV", draftText),
            }}
          />
        </Card>
      )}

      {/* ATS Heuristic Results (Full Check) */}
      {showAts && atsLocal && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-body-strong font-semibold text-ink-primary">
              ATS Heuristic Score: {atsLocal.heuristicScore}/100
            </h4>
            <Button variant="ghost" size="sm" onClick={() => setShowAts(false)}>
              Dismiss
            </Button>
          </div>
          <Notice tone="info" compact message={atsLocal.disclaimer} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {atsLocal.checks.map((chk) => (
              <div
                key={chk.id}
                className="rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 font-caption1"
              >
                <div className="flex items-center justify-between gap-2 font-medium text-ink-primary">
                  <span>{chk.label}</span>
                  <span className={`font-caption2 font-medium ${
                    chk.status === "pass" ? "text-state-success"
                    : chk.status === "warn" ? "text-state-warning"
                    : "text-state-error"
                  }`}>
                    {chk.status}
                  </span>
                </div>
                <p className="mt-1 text-ink-secondary">{chk.detail}</p>
              </div>
            ))}
          </div>
          {atsLocal.missingKeywords.length > 0 && (
            <div className="font-caption1 text-ink-secondary">
              <strong className="text-ink-primary">Keywords not in CV:</strong>{" "}
              {atsLocal.missingKeywords.join(", ")} (only include terms that reflect your actual experience).
            </div>
          )}
        </Card>
      )}

      {/* Quantification Opportunities */}
      {quantOps.length > 0 && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-body-strong font-semibold text-ink-primary">
              Quantification Opportunities ({quantOps.length})
            </h4>
            <Button variant="ghost" size="sm" onClick={() => setShowQuickFixes(true)}>
              <Zap size={13} strokeWidth={ICON_STROKE} />
              View Quick Fixes
            </Button>
          </div>
          <Notice tone="info" compact message="Bullets without measurable outcomes. Add numbers, percentages, or scale to strengthen impact." />
          <div className="space-y-2 max-h-60 overflow-auto">
            {quantOps.slice(0, 8).map((op, idx) => (
              <div key={idx} className="rounded-lg border border-line-subtle bg-bg-subtle p-3 font-caption1">
                <p className="text-ink-primary mb-2">"{op.bullet.slice(0, 120)}{op.bullet.length > 120 ? "…" : ""}"</p>
                <div className="flex flex-wrap gap-1.5 text-ink-secondary">
                  {op.missingSignals.map((signal, si) => (
                    <InfoTag key={si} className="text-[10px]">
                      {signal}
                    </InfoTag>
                  ))}
                </div>
                <details className="mt-2">
                  <summary className="font-caption2 text-accent-text cursor-pointer">Suggested questions</summary>
                  <ul className="mt-1 ml-4 list-disc space-y-0.5 font-caption2 text-ink-secondary">
                    {op.suggestedQuestions.map((q, qi) => (
                      <li key={qi}>{q}</li>
                    ))}
                  </ul>
                </details>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Reminder: verified facts only */}
      <Notice
        tone="info"
        compact
        title="Verified facts only"
        message="This Master CV contains only your confirmed career records. AI suggestions never auto-save here — review in Job Match first."
      />
    </div>
  );
}

