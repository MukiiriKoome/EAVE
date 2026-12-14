import { useEffect } from "react";
import type { CareerProfileUnion } from "@shared/career";
import { resolveSessionCvLineageStatus } from "@shared/careerLifecycle";
import type { InterviewSession } from "@shared/interview";
import { ttsController } from "../lib/ttsController";
import { SpeakControls } from "../components/SpeakControls";
import { Button, Card } from "../components/ui";
import { Check, ICON_STROKE, Play, RotateCcw, Trash2 } from "../components/icons";
import { formatShortDate } from "./careerUiHelpers";
import { semanticClasses } from "../lib/tokens";

interface Props {
  session: InterviewSession;
  career?: CareerProfileUnion | null;
  onStartAnotherAttempt?: () => void;
  onBackToList?: () => void;
}

export function InterviewReportView({
  session,
  career = null,
  onStartAnotherAttempt,
  onBackToList,
}: Props): JSX.Element {
  useEffect(() => {
    ttsController.stop();
  }, [session.id]);

  useEffect(() => {
    return () => {
      ttsController.stop();
    };
  }, []);

  const report = session.finalReport;
  const lineage = resolveSessionCvLineageStatus(career, {
    cvVersionId: session.selectedCvVersionId,
    cvName: session.selectedCvName,
    cvUpdatedAt: session.selectedCvUpdatedAt,
    sourceCvDeletedAt: session.sourceCvDeletedAt,
    cvSnapshotPurgedAt: session.cvSnapshotPurgedAt,
  });
  if (!report) {
    return (
      <Card variant="borderless" className="p-4">
        <p className={`${semanticClasses.type.body} ${semanticClasses.text.secondary}`}>
          No final assessment generated yet for this interview session.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card variant="borderless" className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className={`${semanticClasses.type.title2} ${semanticClasses.text.primary}`}>
                {session.roleTitle || "Practice Interview"}
                {session.company ? ` · ${session.company}` : ""}
              </h3>
              <span className="rounded-full border border-accent-border bg-accent-tint px-2.5 py-0.5 font-caption1 font-semibold text-accent-text tabular-nums">
                Overall: {report.overallScore} / 10
              </span>
            </div>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.muted}`}>
              {session.interviewerName ? `Interviewer: ${session.interviewerName} · ` : ""}
              CV: {session.selectedCvName} ({session.selectedCvKind}) ·{" "}
              <span
                title={lineage.detail}
                className={
                  lineage.status === "deleted"
                    ? "text-state-error font-medium"
                    : lineage.status === "updated" || lineage.status === "archived"
                      ? "text-state-warning font-medium"
                      : ""
                }
              >
                {lineage.label}
              </span>
              {session.cvSnapshotPurgedAt ? " (CV text removed)" : ""} ·{" "}
              {report.coveredFocusCount}/{report.totalFocusCount} focus areas assessed ·{" "}
              {formatShortDate(session.endedAt ?? session.updatedAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onBackToList && (
              <Button variant="ghost" size="sm" onClick={onBackToList}>
                Close report
              </Button>
            )}
            {onStartAnotherAttempt && (
              <Button variant="primary" size="sm" onClick={onStartAnotherAttempt}>
                <RotateCcw size={13} strokeWidth={ICON_STROKE} />
                <span>Practice again</span>
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className={`${semanticClasses.type.body} ${semanticClasses.text.primary} flex-1 leading-relaxed`}>
            {report.overallAssessment}
          </p>
          <SpeakControls
            id={`report:overall:${session.id}`}
            text={`${report.overallAssessment}\n\nHighest-leverage improvement: ${report.biggestSingleImprovement}`}
            compact
            label="Read summary"
          />
        </div>

        <div className="rounded-lg border border-accent-border/70 bg-accent-tint/40 p-3.5 space-y-1">
          <div className="font-caption2 font-semibold uppercase tracking-wide text-accent-text">
            Highest-Leverage Single Improvement
          </div>
          <p className={`${semanticClasses.type.body} ${semanticClasses.text.primary}`}>
            {report.biggestSingleImprovement}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className={`rounded-lg ${semanticClasses.bg.subtle} p-3.5 space-y-1.5`}>
            <div className="font-caption1 font-medium text-ink-primary flex items-center gap-1.5">
              <Check size={13} className="text-state-success" />
              <span>Strengths demonstrated</span>
            </div>
            <ul className="space-y-1 list-disc pl-4 font-caption1 text-ink-secondary">
              {report.strengthsDemonstrated.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
          <div className={`rounded-lg ${semanticClasses.bg.subtle} p-3.5 space-y-1.5`}>
            <div className="font-caption1 font-medium text-ink-primary">
              Missing evidence & gaps
            </div>
            <ul className="space-y-1 list-disc pl-4 font-caption1 text-ink-secondary">
              {report.keyWeaknesses.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      </Card>

      <Card variant="borderless" className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Focus-Area Performance
          </h4>
          <span className="font-caption2 text-ink-muted" title={report.aggregationMethod}>
            Weighted by focus area (65% main · 35% follow-up)
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {report.focusAreaAssessments.map((fa) => (
            <div
              key={fa.focusArea}
              className={`rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} p-3 space-y-1`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-body-strong text-ink-primary truncate">{fa.focusArea}</span>
                <span className="shrink-0 rounded-full border border-line-subtle bg-bg-surface px-2 py-0.5 font-caption2 font-medium text-ink-primary tabular-nums">
                  {fa.averageScore !== null ? `${fa.averageScore} / 10` : "Not covered"}
                </span>
              </div>
              <p className="font-caption1 text-ink-secondary">{fa.assessment}</p>
              <p className="font-caption2 text-ink-muted">
                {fa.mainQuestionsCount} main · {fa.followUpQuestionsCount} follow-up
              </p>
            </div>
          ))}
        </div>
      </Card>

      {session.questions.length > 0 && (
        <Card variant="borderless" className="p-5 space-y-3">
          <h4 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
            Questions Asked &amp; Individual Results ({session.questions.length})
          </h4>
          <div className="space-y-3">
            {session.questions.map((q) => {
              const ans = session.answers.find(
                (a) => a.questionId === q.id && !a.isClarificationRequest,
              );
              const ev = session.evaluations.find((e) => e.questionId === q.id);
              return (
                <div
                  key={q.id}
                  className={`rounded-lg border ${semanticClasses.border.subtle} bg-bg-surface p-3.5 space-y-2`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 font-caption2 text-ink-muted">
                      <span className="rounded bg-bg-subtle px-1.5 py-0.5 font-medium text-ink-primary">
                        {q.kind === "followup" ? `Follow-up · ${q.focusArea}` : `Q${q.index} · ${q.focusArea}`}
                      </span>
                      <span>{q.questionType}</span>
                    </div>
                    {ev ? (
                      <span className="rounded-full bg-accent-tint px-2.5 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
                        {ev.score} / 10
                      </span>
                    ) : (
                      <span className="font-caption2 text-ink-muted">{q.status}</span>
                    )}
                  </div>
                  <p className="font-body-strong text-ink-primary">{q.promptText}</p>
                  {ans && (
                    <div className="rounded bg-bg-subtle px-3 py-2 font-caption1 text-ink-secondary">
                      <span className="font-medium text-ink-primary">Your answer: </span>
                      {ans.text}
                    </div>
                  )}
                  {ev && (
                    <div className="space-y-1.5 font-caption1">
                      <p className="text-ink-secondary">
                        <span className="font-medium text-ink-primary">Feedback: </span>
                        {ev.feedback}
                      </p>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="flex-1 text-ink-secondary">
                          <span className="font-medium text-ink-primary">10/10 example: </span>
                          {ev.exampleAnswer}
                        </p>
                        <SpeakControls
                          id={`report:example:${session.id}:${q.id}`}
                          text={`${ev.feedback}\n\n${ev.exampleAnswer}`}
                          compact
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}

export function CompactAttemptRow({
  session,
  career = null,
  onReview,
  onResume,
  onDelete,
}: {
  session: InterviewSession;
  career?: CareerProfileUnion | null;
  onReview: () => void;
  onResume: () => void;
  onDelete?: () => void;
}): JSX.Element {
  const resumable = session.status === "paused" || session.status === "interrupted" || session.status === "active";
  const lineage = resolveSessionCvLineageStatus(career, {
    cvVersionId: session.selectedCvVersionId,
    cvName: session.selectedCvName,
    cvUpdatedAt: session.selectedCvUpdatedAt,
    sourceCvDeletedAt: session.sourceCvDeletedAt,
    cvSnapshotPurgedAt: session.cvSnapshotPurgedAt,
  });
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border ${semanticClasses.border.subtle} ${semanticClasses.bg.subtle} px-3 py-2 ${semanticClasses.type.caption1}`}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-bg-elevated px-1.5 py-0.5 font-caption2 font-medium text-ink-secondary">
            Practice
          </span>
          <span className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary} truncate`}>
            {session.roleTitle || "Practice Interview"}
            {session.company ? ` @ ${session.company}` : ""}
          </span>
          {session.finalReport ? (
            <span className="rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
              {session.finalReport.overallScore} / 10
            </span>
          ) : (
            <span className="rounded-full border border-state-warning-border bg-state-warning-soft px-2 py-0.5 font-caption2 text-state-warning">
              {session.status === "interrupted" ? "Interrupted" : session.status === "paused" ? "Paused" : "In progress"}
            </span>
          )}
          {lineage.status !== "intact" && (
            <span
              title={lineage.detail}
              className={`rounded-full px-2 py-0.5 font-caption2 ${
                lineage.status === "deleted"
                  ? "bg-state-error-soft text-state-error"
                  : "bg-state-warning-soft text-state-warning"
              }`}
            >
              {lineage.label}
            </span>
          )}
        </div>
        <div className={`${semanticClasses.type.caption2} ${semanticClasses.text.muted}`}>
          {session.questions.length} question{session.questions.length === 1 ? "" : "s"} ·{" "}
          CV: {session.selectedCvName}
          {session.cvSnapshotPurgedAt ? " (CV text removed)" : ""} · {formatShortDate(session.updatedAt)}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {resumable ? (
          <Button variant="primary" size="xs" onClick={onResume}>
            <Play size={11} strokeWidth={ICON_STROKE} />
            <span>Resume</span>
          </Button>
        ) : session.finalReport ? (
          <Button variant="secondary" size="xs" onClick={onReview}>
            <span>Review report</span>
          </Button>
        ) : null}
        {onDelete && (
          <button
            type="button"
            aria-label={`Delete practice session ${session.roleTitle}`}
            title="Delete session"
            onClick={onDelete}
            className="p-1 rounded text-ink-muted hover:text-state-error transition-colors"
          >
            <Trash2 size={12} strokeWidth={ICON_STROKE} />
          </button>
        )}
      </div>
    </div>
  );
}
