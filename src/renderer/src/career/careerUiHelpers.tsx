import { useEffect } from "react";
import { diffTextLines, type CareerProfile } from "@shared/career";
import { CAREER_WORKFLOW_CATALOG, type CareerWorkflowId } from "@shared/careerWorkflows";
import type { CareerWorkflowApiResult } from "@shared/api";
import type { RendererSettings } from "@shared/types";
import { isAiReady, formatProviderLabel } from "../lib/readiness";
import { ttsController } from "../lib/ttsController";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { SpeakControls } from "../components/SpeakControls";
import { AlertTriangle, Check, ICON_STROKE, ShieldCheck, X, Zap } from "../components/icons";
import { Button, Notice, Spinner } from "../components/ui";

export function formatShortDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

export function CareerDiffViewer({
  before,
  after,
  beforeLabel = "Current",
  afterLabel = "Proposed",
}: {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
}): JSX.Element {
  const lines = diffTextLines(before, after);
  const changedCount = lines.filter((l) => l.type !== "same").length;

  return (
    <div className="overflow-hidden rounded-lg border border-line-subtle bg-bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-bg-subtle px-3 py-2 font-caption2 text-ink-muted">
        <span>
          Before &amp; After Diff ({beforeLabel} vs. {afterLabel})
        </span>
        <span>
          {changedCount === 0
            ? "No line differences"
            : `${changedCount} changed line${changedCount === 1 ? "" : "s"}`}
        </span>
      </div>
      <div className="max-h-[300px] overflow-y-auto p-2.5 font-mono font-caption2 leading-relaxed">
        {lines.map((line, i) => (
          <div
            key={i}
            className={`whitespace-pre-wrap rounded px-2 py-0.5 ${
              line.type === "added"
                ? "bg-state-success-soft text-state-success"
                : line.type === "removed"
                  ? "bg-state-error-soft text-state-error line-through opacity-80"
                  : "text-ink-secondary"
            }`}
          >
            <span className="mr-2 select-none opacity-65">
              {line.type === "added" ? "+" : line.type === "removed" ? "-" : " "}
            </span>
            {line.text || " "}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CareerConsentPrompt({
  providerLabel,
  onApproveOnce,
  onAlwaysAllow,
  onCancel,
}: {
  providerLabel: string;
  onApproveOnce: () => void;
  onAlwaysAllow: () => void;
  onCancel: () => void;
}): JSX.Element {
  return (
    <div className="rounded-lg border border-state-warning-border bg-state-warning-soft p-3.5 font-body">
      <div className="flex items-start gap-2.5">
        <ShieldCheck
          size={16}
          strokeWidth={ICON_STROKE}
          className="mt-0.5 shrink-0 text-state-warning"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="font-medium text-ink-primary">
            External AI disclosure ({providerLabel})
          </div>
          <p className="font-caption1 leading-relaxed text-ink-secondary">
            Running this workflow sends only your relevant verified career summary and selected draft/job text to{" "}
            <span className="font-medium text-ink-primary">{providerLabel}</span> using your configured API key. Your source files never leave Eave unless you confirm here.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={onApproveOnce}>
              <Check size={13} strokeWidth={2} />
              <span>Send once</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={onAlwaysAllow}>
              Allow for Career Workspace
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WorkflowOutputCard({
  result,
  running,
  pendingConsent,
  settings,
  onCancel,
  onOpenAiSettings,
  onApproveOnce,
  onAlwaysAllow,
  onDismissConsent,
  extraActions,
}: {
  result: CareerWorkflowApiResult | null;
  running: boolean;
  pendingConsent: boolean;
  settings: RendererSettings;
  careerProfile?: CareerProfile;
  onCancel: () => void;
  onOpenAiSettings: () => void;
  onApproveOnce: () => void;
  onAlwaysAllow: () => void;
  onDismissConsent: () => void;
  extraActions?: (markdown: string) => JSX.Element;
}): JSX.Element | null {
  const readiness = isAiReady(settings);
  const providerLabel = formatProviderLabel(settings);

  const activeResultRequestId = result?.ok ? result.requestId : null;
  useEffect(() => {
    if (!activeResultRequestId) {
      ttsController.stop();
    }
  }, [activeResultRequestId]);

  useEffect(() => {
    return () => {
      ttsController.stop();
    };
  }, []);

  if (!readiness.ready && !running && !result && !pendingConsent) {
    return (
      <Notice
        tone="warning"
        compact
        title="No AI provider configured"
        message={`${readiness.reason} Local analyzers still work offline without an AI provider.`}
        action={
          <Button variant="secondary" size="sm" onClick={onOpenAiSettings}>
            Configure AI
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-2.5">
      {pendingConsent && (
        <CareerConsentPrompt
          providerLabel={providerLabel}
          onApproveOnce={onApproveOnce}
          onAlwaysAllow={onAlwaysAllow}
          onCancel={onDismissConsent}
        />
      )}

      {running && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line-subtle bg-bg-surface px-3.5 py-2.5">
          <div className="flex items-center gap-2 font-body text-ink-secondary">
            <Spinner size={14} className="text-accent-text" />
            <span>Running via {providerLabel}…</span>
          </div>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            <X size={13} strokeWidth={ICON_STROKE} />
            <span>Cancel</span>
          </Button>
        </div>
      )}

      {result && !result.ok && result.errorCode !== "consent-required" && (
        <Notice
          tone="error"
          compact
          title="Workflow could not finish"
          message={result.message}
          action={
            result.errorCode === "missing-config" ? (
              <Button variant="secondary" size="sm" onClick={onOpenAiSettings}>
                AI Settings
              </Button>
            ) : undefined
          }
        />
      )}

      {result && result.ok && (
        <div className="rounded-lg bg-bg-surface p-4 space-y-3 border-t border-line-subtle">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Zap size={14} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
              <span className="font-body-strong font-medium text-ink-primary">
                {CAREER_WORKFLOW_CATALOG[result.workflowId]?.title ?? "AI Draft"}
              </span>
              <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                AI Suggestion · Requires review
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SpeakControls
                id={`workflow:${result.requestId}`}
                text={result.output.markdown}
                compact
              />
              <span className="font-caption2 text-ink-muted">
                {result.provider} · {result.model} · ~{result.estimatedInputTokens.toLocaleString()} est. in tokens
              </span>
            </div>
          </div>

          {result.output.caveats.map((c, idx) => (
            <Notice key={idx} tone="info" compact message={c} />
          ))}

          {result.budgetWarnings.map((w, idx) => (
            <div key={idx} className="flex items-center gap-1.5 font-caption2 text-state-warning">
              <AlertTriangle size={12} strokeWidth={ICON_STROKE} />
              <span>{w}</span>
            </div>
          ))}

          <div className="prose-sm max-w-none font-body-strong leading-relaxed text-ink-primary">
            <AnswerMarkdown content={result.output.markdown} />
          </div>

          {extraActions && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-subtle pt-3">
              {extraActions(result.output.markdown)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function WorkflowChipLabel({ id }: { id: CareerWorkflowId }): string {
  return CAREER_WORKFLOW_CATALOG[id].shortLabel;
}
