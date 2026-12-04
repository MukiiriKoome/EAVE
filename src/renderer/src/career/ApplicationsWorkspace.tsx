import { useState } from "react";
import {
  archiveResumeVersion,
  composeMasterResumeMarkdown,
  createCareerId,
  restoreResumeVersion,
  updateResumeVersionWithHistory,
  type ApplicationMaterialKind,
  type CareerProfile,
  type ResumeVersionStatus,
} from "@shared/career";
import {
  compareJobOffersLocal,
  exportResumeToMarkdown,
  type JobOfferInput,
  type OfferComparisonResult,
  type OfferPayPeriod,
} from "@shared/careerLocalAnalysis";
import type { CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { Archive, Download, ICON_STROKE, Plus, RotateCcw, Sparkles } from "../components/icons";
import { Button, Card, Input, Notice, Select, StatusPill, Tabs, Textarea } from "../components/ui";
import { CareerDiffViewer, formatShortDate, WorkflowOutputCard } from "./careerUiHelpers";

type AppSubTab =
  | "versions"
  | "cover-letter"
  | "linkedin"
  | "case-study"
  | "references"
  | "offers";

interface Props {
  career: CareerProfile;
  settings: RendererSettings;
  saving: boolean;
  onSaveCareer: (next: CareerProfile, toastMsg?: string) => Promise<void>;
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
  const [subTab, setSubTab] = useState<AppSubTab>("versions");
  const [compareLeftId, setCompareLeftId] = useState<string>(career.resumeVersions[0]?.id ?? "");
  const [compareRightId, setCompareRightId] = useState<string>(career.resumeVersions[1]?.id ?? "");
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

  const visibleVersions = career.resumeVersions.filter((v) =>
    showArchived ? true : v.status !== "archived",
  );
  const leftVer = career.resumeVersions.find((v) => v.id === compareLeftId);
  const rightVer = career.resumeVersions.find((v) => v.id === compareRightId);
  const masterMd =
    career.resumeVersions.find((v) => v.kind === "master" && v.status !== "archived")
      ?.contentMarkdown || composeMasterResumeMarkdown(career);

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
            { id: "versions", label: `Versions (${career.resumeVersions.length})` },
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
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-ink-primary">
                  Resume Version Manager
                </h3>
                <p className="text-[12px] text-ink-secondary">
                  Maintain your Master CV alongside job-specific tailored versions with status tracking, history snapshots, and archive/restore.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-secondary">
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
              <Notice
                tone="info"
                compact
                message="No resume versions saved yet. Import a CV in Career Profile or create one in Resume Studio / Job Match."
              />
            ) : (
              <div className="space-y-2.5">
                {visibleVersions.map((ver) => (
                  <div
                    key={ver.id}
                    className="rounded-xl border border-line-subtle bg-bg-subtle p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-ink-primary">
                          {ver.name}
                        </span>
                        <StatusPill tone="accent" dot={false}>
                          {ver.kind}
                        </StatusPill>
                        {ver.company && (
                          <span className="text-[12px] text-ink-secondary">@ {ver.company}</span>
                        )}
                        <span className="text-[11px] text-ink-muted">
                          Updated {formatShortDate(ver.updatedAt)} · {ver.changeHistory.length}{" "}
                          snapshot{ver.changeHistory.length === 1 ? "" : "s"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Select
                          value={ver.status}
                          onChange={(e) => {
                            const status = e.target.value as ResumeVersionStatus;
                            void onSaveCareer({
                              ...career,
                              resumeVersions: career.resumeVersions.map((x) =>
                                x.id === ver.id
                                  ? status === "archived"
                                    ? archiveResumeVersion(x)
                                    : { ...x, status, archivedAt: undefined, updatedAt: Date.now() }
                                  : x,
                              ),
                            });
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
                            onClick={() =>
                              void onSaveCareer(
                                {
                                  ...career,
                                  resumeVersions: career.resumeVersions.map((x) =>
                                    x.id === ver.id ? restoreResumeVersion(x) : x,
                                  ),
                                },
                                `Restored "${ver.name}"`,
                              )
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
                            onClick={() =>
                              void onSaveCareer(
                                {
                                  ...career,
                                  resumeVersions: career.resumeVersions.map((x) =>
                                    x.id === ver.id ? archiveResumeVersion(x) : x,
                                  ),
                                },
                                `Archived "${ver.name}"`,
                              )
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
                        >
                          <Download size={12} strokeWidth={ICON_STROKE} />
                        </Button>
                      </div>
                    </div>

                    {ver.changeHistory.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                        <span>Restore snapshot:</span>
                        {ver.changeHistory.slice(0, -1).map((snap) => (
                          <button
                            key={snap.id}
                            type="button"
                            onClick={() =>
                              void onSaveCareer(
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
                                },
                                "Restored previous snapshot",
                              )
                            }
                            className="rounded border border-line-subtle bg-bg-surface px-1.5 py-0.5 hover:border-line-strong hover:text-ink-primary"
                          >
                            {formatShortDate(snap.savedAt)} ({snap.note})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {career.resumeVersions.length >= 2 && (
              <div className="space-y-3 border-t border-line-subtle pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-medium text-ink-primary">Compare versions:</span>
                  <Select
                    value={compareLeftId}
                    onChange={(e) => setCompareLeftId(e.target.value)}
                    options={career.resumeVersions.map((v) => [v.id, v.name])}
                  />
                  <span className="text-ink-muted">vs</span>
                  <Select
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
                    <Sparkles size={12} strokeWidth={ICON_STROKE} />
                    <span>AI Compare Strategy</span>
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
        <Card className="p-4 space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Input
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="Target role"
            />
            <Input
              value={targetCompany}
              onChange={(e) => setTargetCompany(e.target.value)}
              placeholder="Company / Organization (optional)"
            />
            <Input
              value={countryMarket}
              onChange={(e) => setCountryMarket(e.target.value)}
              placeholder="Country / Market (e.g. Kenya, UK, Remote)"
            />
          </div>
          <Textarea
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
              <Sparkles size={13} strokeWidth={ICON_STROKE} />
              <span>Generate Draft</span>
            </Button>
          </div>
        </Card>
      )}

      {subTab === "offers" && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-ink-primary">
                  Multi-Market Offer Comparison &amp; Negotiation
                </h3>
                <p className="text-[12px] text-ink-secondary">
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
                  className="rounded-xl border border-line-subtle bg-bg-subtle p-3 space-y-2"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={offer.company}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) => (i === idx ? { ...o, company: e.target.value } : o)),
                        )
                      }
                      placeholder="Company"
                    />
                    <Input
                      value={offer.countryOrMarket}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, countryOrMarket: e.target.value } : o,
                          ),
                        )
                      }
                      placeholder="Country / Market"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Input
                      value={offer.currency}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) => (i === idx ? { ...o, currency: e.target.value } : o)),
                        )
                      }
                      placeholder="KES / USD"
                    />
                    <Select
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
                      type="number"
                      value={String(offer.basePay)}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, basePay: Number(e.target.value) || 0 } : o,
                          ),
                        )
                      }
                      placeholder="Base pay"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      type="number"
                      value={String(offer.annualBonus)}
                      onChange={(e) =>
                        setOffers((p) =>
                          p.map((o, i) =>
                            i === idx ? { ...o, annualBonus: Number(e.target.value) || 0 } : o,
                          ),
                        )
                      }
                      placeholder="Annual bonus"
                    />
                    <Input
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
                      placeholder="Est. annual equity"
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
                      className="rounded-lg border border-line-subtle bg-bg-surface p-3 text-[12px]"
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
                        <div key={wi} className="mt-1 text-[11px] text-state-warning">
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
                <Sparkles size={13} strokeWidth={ICON_STROKE} />
                <span>AI Offer Trade-off Analysis</span>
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
                <Sparkles size={13} strokeWidth={ICON_STROKE} />
                <span>Negotiation Strategy &amp; Script</span>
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
            Save Draft to Workspace
          </Button>
        )}
      />
    </div>
  );
}
