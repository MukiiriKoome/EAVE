import { useState } from "react";
import {
  archiveResumeVersion,
  composeMasterResumeMarkdown,
  createCareerId,
  isCareerProfile,
  restoreResumeVersion,
  updateResumeVersionWithHistory,
  type ApplicationMaterialKind,
  type CareerProfileUnion,
  type ResumeSpecialtyKind,
  type ResumeVersionStatus,
} from "@shared/career";
import { formatShortDate } from "./careerUiHelpers";
import {
  compareJobOffersLocal,
  exportResumeToAtsHtml,
  exportResumeToMarkdown,
  type JobOfferInput,
  type OfferComparisonResult,
  type OfferPayPeriod,
} from "@shared/careerLocalAnalysis";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { Archive, Briefcase, Code2, Download, FileText, GraduationCap, ICON_STROKE, Palette, Plus, Printer, RotateCcw, Users, Zap } from "../components/icons";
import { Button, Card, Input, Notice, Select, Tabs, Textarea } from "../components/ui";
import { CareerDiffViewer, WorkflowOutputCard } from "./careerUiHelpers";

type AppSubTab =
  | "versions"
  | "cover-letter"
  | "linkedin"
  | "case-study"
  | "references"
  | "offers";

interface Props {
  career: CareerProfileUnion;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfileUnion, toastMsg?: string) => Promise<void>;
  onOpenAiSettings: () => void;
  workflowState: {
    running: boolean;
    pendingConsent: boolean;
    result: CareerWorkflowApiResult | null;
    run: (workflowId: CareerWorkflowId, opts: {
      activeResumeMarkdown?: string;
      jobDescriptionText?: string;
      targetRole?: string;
      targetCompany?: string;
      targetCountryOrMarket?: string;
      userInstructions?: string;
      extraInput?: string;
    }) => Promise<CareerWorkflowApiResult | null>;
    approveOnce: () => void;
    alwaysAllow: () => void;
    dismissConsent: () => void;
    cancel: () => void;
  };
}

export function ApplicationsWorkspace({
  career,
  settings,
  onSaveCareer,
  onOpenAiSettings,
  workflowState,
}: Props): JSX.Element {
  const isV1 = isCareerProfile(career);

  // For v2, use cvDrafts instead of resumeVersions
  const versions = isV1 ? career.resumeVersions : career.cvDrafts;

  const [subTab, setSubTab] = useState<AppSubTab>("versions");
  const [compareLeftId, setCompareLeftId] = useState<string>(versions[0]?.id ?? "");
  const [compareRightId, setCompareRightId] = useState<string>(versions[1]?.id ?? "");
  const [showArchived, setShowArchived] = useState(false);

  // Materials form inputs
  const [targetRole, setTargetRole] = useState(
    career.targetRoles[0] || career.identity.headline || "",
  );
  const [targetCompany, setTargetCompany] = useState(career.jobAnalyses[0]?.company || "");
  const [countryMarket, setCountryMarket] = useState(career.identity.targetCountry || "Kenya");
  const [jdSnippet, setJdSnippet] = useState(career.jobAnalyses[0]?.rawText || "");
  const [extraNotes, setExtraNotes] = useState("");

  // Multi-currency / multi-country Offer Comparison state
  const [offers, setOffers] = useState<JobOfferInput[]>([
    {
      id: "offer-1",
      company: "Offer A",
      roleTitle: career.identity.headline || "Senior Engineer",
      countryOrMarket: career.identity.targetCountry || "Kenya",
      currency: "KES",
      payPeriod: "monthly",
      basePay: 450_000,
      annualBonus: 300_000,
      annualEquityValue: 0,
      equityIsEstimate: false,
      workModel: "hybrid",
      benefitsScore: 4,
      growthScore: 4,
    },
    {
      id: "offer-2",
      company: "Offer B",
      roleTitle: career.identity.headline || "Senior Engineer",
      countryOrMarket: "Remote (International)",
      currency: "USD",
      payPeriod: "annual",
      basePay: 72_000,
      annualBonus: 0,
      annualEquityValue: 5_000,
      equityIsEstimate: true,
      workModel: "remote",
      benefitsScore: 3,
      growthScore: 5,
    },
  ]);
  const [offerCompResult, setOfferCompResult] = useState<OfferComparisonResult | null>(null);

  const visibleVersions = versions.filter((v) =>
    showArchived ? true : v.status !== "archived",
  );
  const leftVer = versions.find((v) => v.id === compareLeftId);
  const rightVer = versions.find((v) => v.id === compareRightId);
  const masterMd =
    versions.find((v) => v.kind === "master" && v.status !== "archived")
      ?.contentMarkdown || (isV1 ? composeMasterResumeMarkdown(career) : "");

  const saveMaterial = async (kind: ApplicationMaterialKind, md: string): Promise<void> => {
    const now = Date.now();
    const record = {
      id: createCareerId("mat"),
      kind,
      title: `${kind.replace(/-/g, " ")} — ${targetRole || "Draft"}`,
      targetRole: targetRole.trim(),
      company: targetCompany.trim(),
      countryOrMarket: countryMarket.trim(),
      contentMarkdown: md,
      workflowId: workflowState.result?.workflowId ?? kind,
      createdAt: now,
      updatedAt: now,
    };
    await onSaveCareer(
      { ...career, materials: [record, ...career.materials].slice(0, 40) },
      `Saved ${kind.replace(/-/g, " ")} draft`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs<AppSubTab>
          ariaLabel="Application materials and versions"
          value={subTab}
          onChange={setSubTab}
          items={[
            { id: "versions", label: `Versions (${versions.length})` },
            { id: "cover-letter", label: "Cover Letter" },
            { id: "linkedin", label: "LinkedIn" },
            { id: "case-study", label: "Case Studies" },
            { id: "references", label: "References" },
            { id: "offers", label: "Offers & Negotiation" },
          ]}
        />
      </div>

      {subTab === "versions" && (
        <div className="space-y-4">
          <Card variant="borderless" className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-body-strong font-semibold text-ink-primary">
                  Resume Version Manager
                </h3>
                <p className="font-caption1 text-ink-secondary">
                  Maintain your Master CV alongside job-specific tailored versions with status tracking, history snapshots, and archive/restore.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 font-caption1 text-ink-secondary">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                  className="h-3.5 w-3.5 accent-accent"
                />
                <span>Show archived</span>
              </label>
            </div>

            {visibleVersions.length === 0 ? (
              <>
                <CreateVersionPanel
                  career={career}
                  masterMd={masterMd}
                  workflowState={workflowState}
                  onSaveCareer={onSaveCareer}
                  isV1={isV1}
                />
                <Notice
                  tone="info"
                  compact
                  message="No resume versions saved yet. Import a CV in Career Profile or create one below."
                />
              </>
            ) : (
              <>
                <CreateVersionPanel
                  career={career}
                  masterMd={masterMd}
                  workflowState={workflowState}
                  onSaveCareer={onSaveCareer}
                  isV1={isV1}
                />
                <div className="space-y-2.5">
                {visibleVersions.map((ver) => (
                  <div
                    key={ver.id}
                    className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-body-strong font-semibold text-ink-primary">
                          {ver.name}
                        </span>
                        <span className="font-caption2 text-ink-muted">{ver.kind}</span>
                        {ver.company && (
                          <span className="font-caption1 text-ink-secondary">@ {ver.company}</span>
                        )}
                        <span className="font-caption2 text-ink-muted">
                          Updated {formatShortDate(ver.updatedAt)} · {ver.changeHistory.length}{" "}
                          snapshot{ver.changeHistory.length === 1 ? "" : "s"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Select
                          value={ver.status}
                          onChange={(e) => {
                            if (!isV1) {
                              feedback.toast("Version management is only available for legacy Career Profile (v1).", { tone: "warning" });
                              return;
                            }
                            const status = e.target.value as ResumeVersionStatus;
                            const nextVersions = career.resumeVersions.map((x) =>
                              x.id === ver.id
                                ? status === "archived"
                                  ? archiveResumeVersion(x)
                                  : { ...x, status, archivedAt: undefined, updatedAt: Date.now() }
                                : x,
                            );
                            void onSaveCareer({ ...career, resumeVersions: nextVersions } as CareerProfileUnion);
                          }}
                          options={[
                            ["draft", "Draft"],
                            ["ready", "Ready"],
                            ["applied", "Applied"],
                            ["interviewing", "Interviewing"],
                            ["archived", "Archived"],
                          ]}
                        />
                        {ver.status === "archived" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!isV1}
                            onClick={() =>
                              isV1
                                ? void onSaveCareer(
                                    {
                                      ...career,
                                      resumeVersions: career.resumeVersions.map((x) =>
                                        x.id === ver.id ? restoreResumeVersion(x) : x,
                                      ),
                                    } as CareerProfileUnion,
                                    `Restored "${ver.name}"`,
                                  )
                                : undefined
                            }
                          >
                            <RotateCcw size={12} strokeWidth={ICON_STROKE} />
                            <span>Restore</span>
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Archive ${ver.name}`}
                            disabled={!isV1}
                            onClick={() =>
                              isV1
                                ? void onSaveCareer(
                                    {
                                      ...career,
                                      resumeVersions: career.resumeVersions.map((x) =>
                                        x.id === ver.id ? archiveResumeVersion(x) : x,
                                      ),
                                    } as CareerProfileUnion,
                                    `Archived "${ver.name}"`,
                                  )
                                : undefined
                            }
                          >
                            <Archive size={12} strokeWidth={ICON_STROKE} />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            const res = await window.keet.career.exportFile({
                              suggestedName: ver.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                              content: exportResumeToMarkdown(ver.contentMarkdown),
                              format: "md",
                            });
                            if (!res.cancelled && !res.error) {
                              feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
                            }
                          }}
                          aria-label="Export Markdown"
                        >
                          <Download size={12} strokeWidth={ICON_STROKE} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            const res = await window.keet.career.exportFile({
                              suggestedName: ver.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                              content: exportResumeToAtsHtml(ver.name, ver.contentMarkdown),
                              format: "html",
                            });
                            if (!res.cancelled && !res.error) {
                              feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
                            }
                          }}
                          aria-label="Export HTML"
                        >
                          <FileText size={12} strokeWidth={ICON_STROKE} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            const res = await window.keet.career.exportFile({
                              suggestedName: ver.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                              content: exportResumeToAtsHtml(ver.name, ver.contentMarkdown),
                              format: "pdf",
                            });
                            if (!res.cancelled && !res.error) {
                              feedback.toast(`Exported ${res.fileName}`, { tone: "success" });
                            }
                          }}
                          aria-label="Export PDF"
                        >
                          <FileText size={12} strokeWidth={ICON_STROKE} />
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const printWindow = window.open("", "_blank", "width=800,height=1000");
                            if (!printWindow) {
                              feedback.toast("Please allow popups to print", { tone: "warning" });
                              return;
                            }
                            const htmlContent = exportResumeToAtsHtml(ver.name, ver.contentMarkdown);
                            printWindow.document.write(htmlContent);
                            printWindow.document.close();
                            printWindow.focus();
                            printWindow.onload = () => printWindow.print();
                          }}
                          aria-label="Print"
                        >
                          <Printer size={12} strokeWidth={ICON_STROKE} />
                        </Button>
                      </div>
                    </div>

                    {ver.changeHistory.length > 1 && isV1 && (
                      <div className="flex flex-wrap items-center gap-1.5 font-caption2 text-ink-muted">
                        <span>Restore snapshot:</span>
                        {ver.changeHistory.slice(0, -1).map((snap) => (
                          <button
                            key={snap.id}
                            type="button"
                            onClick={() =>
                              isV1
                                ? void onSaveCareer(
                                    {
                                      ...career,
                                      resumeVersions: career.resumeVersions.map((x) =>
                                        x.id === ver.id
                                          ? updateResumeVersionWithHistory(
                                              x,
                                              snap.contentMarkdown,
                                              `Restored snapshot from ${formatShortDate(snap.savedAt)}`,
                                            )
                                          : x,
                                      ),
                                    } as CareerProfileUnion,
                                    "Restored previous snapshot",
                                  )
                                : undefined
                            }
                            className="rounded border border-line-subtle bg-bg-surface px-space-3 py-1 hover:border-line-strong hover:text-ink-primary font-caption2 transition-colors"
                          >
                            {formatShortDate(snap.savedAt)} ({snap.note})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

            {isV1 && career.resumeVersions.length >= 2 && (
              <div className="space-y-3 border-t border-line-subtle pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    label="Compare: left version"
                    value={compareLeftId}
                    onChange={(e) => setCompareLeftId(e.target.value)}
                    options={career.resumeVersions.map((v) => [v.id, v.name])}
                  />
                  <span className="text-ink-muted">vs</span>
                  <Select
                    label="Compare: right version"
                    value={compareRightId}
                    onChange={(e) => setCompareRightId(e.target.value)}
                    options={career.resumeVersions.map((v) => [v.id, v.name])}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!leftVer || !rightVer}
                    onClick={() =>
                      void workflowState.run("resume-version-manager", {
                        activeResumeMarkdown: leftVer?.contentMarkdown,
                        extraInput: rightVer?.contentMarkdown,
                        targetRole,
                      })
                    }
                  >
                    <Zap size={12} strokeWidth={ICON_STROKE} />
                    <span>AI compare strategy</span>
                  </Button>
                </div>

                {leftVer && rightVer && (
                  <CareerDiffViewer
                    before={leftVer.contentMarkdown}
                    after={rightVer.contentMarkdown}
                    beforeLabel={leftVer.name}
                    afterLabel={rightVer.name}
                  />
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {(subTab === "cover-letter" ||
        subTab === "linkedin" ||
        subTab === "case-study" ||
        subTab === "references") && (
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Input
              label="Target role"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="Senior Backend Engineer"
            />
            <Input
              label="Company / organization (optional)"
              value={targetCompany}
              onChange={(e) => setTargetCompany(e.target.value)}
              placeholder="Stripe"
            />
            <Input
              label="Country / market"
              value={countryMarket}
              onChange={(e) => setCountryMarket(e.target.value)}
              placeholder="Kenya, UK, Remote"
            />
          </div>
          <Textarea
            label={
              subTab === "case-study"
                ? "Case study focus"
                : subTab === "references"
                  ? "Referee roles"
                  : "Notes / angle (optional)"
            }
            rows={4}
            value={extraNotes}
            onChange={(e) => setExtraNotes(e.target.value)}
            placeholder={
              subTab === "case-study"
                ? "Describe which verified project or architecture initiative you want framed as a portfolio case study…"
                : subTab === "references"
                  ? "Optional referee roles (Eave will use placeholders and never fabricate contact details)…"
                  : "Optional notes, specific angle, or company alignment points…"
            }
          />
          <Textarea
            label="Target JD excerpt (optional)"
            rows={3}
            value={jdSnippet}
            onChange={(e) => setJdSnippet(e.target.value)}
            placeholder="Optional target job description excerpt…"
          />
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="sm"
              loading={workflowState.running}
              onClick={() => {
                const wf: CareerWorkflowId =
                  subTab === "cover-letter"
                    ? "cover-letter-generator"
                    : subTab === "linkedin"
                      ? "linkedin-profile-optimizer"
                      : subTab === "case-study"
                        ? "portfolio-case-study-writer"
                        : "reference-list-builder";
                void workflowState.run(wf, {
                  activeResumeMarkdown: masterMd,
                  jobDescriptionText: jdSnippet,
                  targetRole,
                  targetCompany,
                  targetCountryOrMarket: countryMarket,
                  userInstructions: extraNotes,
                });
              }}
            >
              <Zap size={13} strokeWidth={ICON_STROKE} />
              <span>Generate Draft</span>
            </Button>
          </div>
        </Card>
      )}

      {subTab === "offers" && (
        <div className="space-y-4">
          <Card variant="borderless" className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-body-strong font-semibold text-ink-primary">
                  Multi-Market Offer Comparison &amp; Negotiation
                </h3>
                <p className="font-caption1 text-ink-secondary">
                  Supports local currencies (e.g. KES, USD, EUR, GBP), monthly/annual/hourly periods, and non-US markets without fabricated salary benchmarks.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setOffers((prev) => [
                      ...prev,
                      {
                        id: createCareerId("offer"),
                        company: `Offer ${prev.length + 1}`,
                        roleTitle: targetRole || "Role",
                        countryOrMarket: countryMarket || "Kenya",
                        currency: "KES",
                        payPeriod: "monthly",
                        basePay: 0,
                        annualBonus: 0,
                        annualEquityValue: 0,
                        equityIsEstimate: true,
                        workModel: "remote",
                        benefitsScore: 3,
                        growthScore: 4,
                      },
                    ])
                  }
                >
                  <Plus size={12} strokeWidth={ICON_STROKE} />
                  <span>Add Offer</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setOfferCompResult(compareJobOffersLocal(offers))}
                >
                  Compare Locally
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {offers.map((offer, idx) => (
                <div
                  key={offer.id}
                  className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label="Company"
                      value={offer.company}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) => (i === idx ? { ...o, company: e.target.value } : o)),
                        )
                      }
                      placeholder="Stripe"
                    />
                    <Input
                      label="Country / market"
                      value={offer.countryOrMarket}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, countryOrMarket: e.target.value } : o,
                          ),
                        )
                      }
                      placeholder="Kenya, Remote"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Input
                      label="Currency"
                      value={offer.currency}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) => (i === idx ? { ...o, currency: e.target.value } : o)),
                        )
                      }
                      placeholder="KES / USD"
                    />
                    <Select
                      label="Pay period"
                      value={offer.payPeriod}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, payPeriod: e.target.value as OfferPayPeriod } : o,
                          ),
                        )
                      }
                      options={[
                        ["monthly", "Monthly"],
                        ["annual", "Annual"],
                        ["hourly", "Hourly"],
                      ]}
                    />
                    <Input
                      label="Base pay"
                      type="number"
                      value={String(offer.basePay)}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, basePay: Number(e.target.value) || 0 } : o,
                          ),
                        )
                      }
                      placeholder="e.g. 450000"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label="Annual bonus"
                      type="number"
                      value={String(offer.annualBonus)}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, annualBonus: Number(e.target.value) || 0 } : o,
                          ),
                        )
                      }
                      placeholder="e.g. 300000"
                    />
                    <Input
                      label="Est. annual equity"
                      type="number"
                      value={String(offer.annualEquityValue)}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx
                              ? { ...o, annualEquityValue: Number(e.target.value) || 0 }
                              : o,
                          ),
                        )
                      }
                      placeholder="e.g. 5000"
                    />
                  </div>
                </div>
              ))}
            </div>

            {offerCompResult && (
              <div className="space-y-2 border-t border-line-subtle pt-3">
                {offerCompResult.caveats.map((c, i) => (
                  <Notice key={i} tone="warning" compact message={c} />
                ))}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {offerCompResult.offers.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-lg border border-line-subtle bg-bg-surface p-3 font-caption1"
                    >
                      <div className="font-semibold text-ink-primary">
                        {row.company} ({row.countryOrMarket})
                      </div>
                      <div className="mt-1 text-ink-secondary">
                        Annual guaranteed: {row.currency} {row.annualizedTotalGuaranteed.toLocaleString()}{" "}
                        ({row.currency} {row.monthlyEquivalentGuaranteed.toLocaleString()}/mo)
                      </div>
                      <div className="text-ink-secondary">
                        With equity: {row.currency} {row.annualizedTotalWithEquity.toLocaleString()} ·{" "}
                        {row.benefitsWeightLabel}
                      </div>
                      {row.warnings.map((w, wi) => (
                        <div key={wi} className="mt-1 font-caption2 text-state-warning">
                          {w}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-line-subtle pt-3">
              <Button
                variant="secondary"
                size="sm"
                loading={workflowState.running}
                onClick={() =>
                  void workflowState.run("offer-comparison-analyzer", {
                    targetRole,
                    targetCountryOrMarket: countryMarket,
                    extraInput: JSON.stringify(offers, null, 2),
                    userInstructions: extraNotes,
                  })
                }
              >
                <Zap size={13} strokeWidth={ICON_STROKE} />
                <span>AI offer trade-off analysis</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={workflowState.running}
                onClick={() =>
                  void workflowState.run("salary-negotiation-prep", {
                    activeResumeMarkdown: masterMd,
                    targetRole,
                    targetCompany,
                    targetCountryOrMarket: countryMarket,
                    extraInput: JSON.stringify(offers, null, 2),
                    userInstructions: extraNotes,
                  })
                }
              >
                <Zap size={13} strokeWidth={ICON_STROKE} />
                <span>Negotiation strategy &amp; script</span>
              </Button>
            </div>
          </Card>
        </div>
      )}

      <WorkflowOutputCard
        result={workflowState.result}
        running={workflowState.running}
        pendingConsent={workflowState.pendingConsent}
        settings={settings}
        onCancel={workflowState.cancel}
        onOpenAiSettings={onOpenAiSettings}
        onApproveOnce={workflowState.approveOnce}
        onAlwaysAllow={workflowState.alwaysAllow}
        onDismissConsent={workflowState.dismissConsent}
        extraActions={(md) => (
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void saveMaterial(
                subTab === "linkedin"
                  ? "linkedin"
                  : subTab === "case-study"
                    ? "case-study"
                    : subTab === "references"
                      ? "reference-list"
                      : subTab === "offers"
                        ? "salary-negotiation"
                        : "cover-letter",
                md,
              )
            }
          >
            Save draft to workspace
          </Button>
        )}
      />
    </div>
  );
}

// ============================================================================
// Create Version Panel - Independent Tailored & Specialized Version Creation
// ============================================================================

interface CreateVersionPanelProps {
  career: CareerProfileUnion;
  masterMd: string;
  workflowState: Props["workflowState"];
  onSaveCareer: Props["onSaveCareer"];
  isV1: boolean;
}

function CreateVersionPanel({
  career,
  masterMd,
  workflowState,
  onSaveCareer,
  isV1,
}: CreateVersionPanelProps): JSX.Element {
  const [jdText, setJdText] = useState("");
  const [targetRole, setTargetRole] = useState(career.targetRoles[0] || career.identity.headline || "");
  const [targetCompany, setTargetCompany] = useState("");
  const [targetCountry, setTargetCountry] = useState(career.identity.targetCountry || "Kenya");

  const handleCreateTailored = async () => {
    if (!jdText.trim() || !masterMd.trim()) return;
    const result = await workflowState.run("resume-tailor", {
      activeResumeMarkdown: masterMd,
      jobDescriptionText: jdText,
      targetRole,
      targetCompany,
      targetCountryOrMarket: targetCountry,
    });
    if (result?.ok && isV1) {
      const versionName = targetCompany.trim()
        ? `${targetRole} — ${targetCompany.trim()}`
        : `Tailored: ${targetRole}`;
      const { createResumeVersion } = await import("@shared/career");
      const nextVersion = createResumeVersion({
        name: versionName,
        kind: "tailored",
        targetRole,
        company: targetCompany.trim(),
        jobAnalysisId: career.jobAnalyses[0]?.id,
        status: "draft",
        contentMarkdown: result.output.markdown,
        note: `Tailored from verified Career records for ${targetRole}`,
      });
      // TypeScript narrowing: isV1 ensures career is CareerProfile
      const v1Career = career as import("@shared/career").CareerProfile;
      await onSaveCareer(
        { ...v1Career, resumeVersions: [nextVersion, ...v1Career.resumeVersions] },
        `Created tailored version "${nextVersion.name}"`,
      );
    }
  };

  const handleCreateSpecialized = async (specialty: ResumeSpecialtyKind, workflowId: CareerWorkflowId) => {
    if (!masterMd.trim()) return;
    const result = await workflowState.run(workflowId, {
      activeResumeMarkdown: masterMd,
      targetRole: targetRole || undefined,
      targetCompany: targetCompany || undefined,
      targetCountryOrMarket: targetCountry || undefined,
    });
    if (result?.ok && isV1) {
      const { createResumeVersion } = await import("@shared/career");
      const specialtyLabels: Record<ResumeSpecialtyKind, string> = {
        tech: "Technical",
        executive: "Executive",
        academic: "Academic",
        creative: "Creative",
        "career-changer": "Career Pivot",
      };
      const nextVersion = createResumeVersion({
        name: `${specialtyLabels[specialty]}: ${targetRole || "General"}`,
        kind: "specialized",
        specialty,
        targetRole,
        company: targetCompany.trim(),
        status: "draft",
        contentMarkdown: result.output.markdown,
        note: `${specialtyLabels[specialty]} track version from Master CV`,
      });
      // TypeScript narrowing: isV1 ensures career is CareerProfile
      const v1Career = career as import("@shared/career").CareerProfile;
      await onSaveCareer(
        { ...v1Career, resumeVersions: [nextVersion, ...v1Career.resumeVersions] },
        `Created ${specialtyLabels[specialty]} version`,
      );
    }
  };

  return (
    <div className="space-y-3 pt-1">
      <div className="flex items-center gap-2">
        <Plus size={16} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
        <h4 className="font-body-strong font-semibold text-ink-primary">Create New Version</h4>
      </div>
      <p className="font-caption1 text-ink-secondary">
        Generate independent tailored or specialized resume versions from your Master CV.
      </p>

      {/* Tailored from Job Description */}
      <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Briefcase size={14} strokeWidth={ICON_STROKE} className="text-ink-muted" aria-hidden="true" />
            <span className="font-body-strong text-ink-primary">Tailored for a Specific Job</span>
          </div>
          <span className="font-caption2 text-ink-muted">AI-powered</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            label="Target role"
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            placeholder="Senior Backend Engineer"
          />
          <Input
            label="Company (optional)"
            value={targetCompany}
            onChange={(e) => setTargetCompany(e.target.value)}
            placeholder="Stripe"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            label="Country / market"
            value={targetCountry}
            onChange={(e) => setTargetCountry(e.target.value)}
            placeholder="Kenya, Remote, UK"
          />
        </div>
        <Textarea
          label="Job description"
          rows={4}
          value={jdText}
          onChange={(e) => setJdText(e.target.value)}
          placeholder="Paste the full job description to tailor your resume against its requirements…"
        />
        <Button
          variant="primary"
          size="sm"
          loading={workflowState.running}
          disabled={!jdText.trim() || !masterMd.trim() || workflowState.running}
          onClick={handleCreateTailored}
        >
          <Zap size={12} strokeWidth={ICON_STROKE} />
          <span>Generate Tailored Version</span>
        </Button>
      </div>

      {/* Specialized Tracks */}
      <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Code2 size={14} strokeWidth={ICON_STROKE} className="text-ink-muted" aria-hidden="true" />
            <span className="font-body-strong text-ink-primary">Specialized Resume Tracks</span>
          </div>
          <span className="font-caption2 text-ink-muted">AI-powered</span>
        </div>
        <p className="font-caption1 text-ink-secondary">
          Create domain-specific versions emphasizing relevant skills and experience patterns.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
          <Button
            variant="secondary"
            size="sm"
            loading={workflowState.running}
            disabled={!masterMd.trim() || workflowState.running}
            onClick={() => handleCreateSpecialized("tech", "tech-resume-optimizer")}
          >
            <Code2 size={12} strokeWidth={ICON_STROKE} />
            <span>Technical</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={workflowState.running}
            disabled={!masterMd.trim() || workflowState.running}
            onClick={() => handleCreateSpecialized("executive", "executive-resume-writer")}
          >
            <Users size={12} strokeWidth={ICON_STROKE} />
            <span>Executive</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={workflowState.running}
            disabled={!masterMd.trim() || workflowState.running}
            onClick={() => handleCreateSpecialized("academic", "academic-cv-builder")}
          >
            <GraduationCap size={12} strokeWidth={ICON_STROKE} />
            <span>Academic</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={workflowState.running}
            disabled={!masterMd.trim() || workflowState.running}
            onClick={() => handleCreateSpecialized("creative", "creative-portfolio-resume")}
          >
            <Palette size={12} strokeWidth={ICON_STROKE} />
            <span>Creative</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={workflowState.running}
            disabled={!masterMd.trim() || workflowState.running}
            onClick={() => handleCreateSpecialized("career-changer", "career-changer-translator")}
          >
            <Briefcase size={12} strokeWidth={ICON_STROKE} />
            <span>Career Pivot</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
