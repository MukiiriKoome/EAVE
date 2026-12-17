import { useEffect, useMemo, useState } from "react";
import type { CareerProfileUnion } from "@shared/career";
import { resolveSessionCvLineageStatus } from "@shared/careerLifecycle";
import {
  extractWeakFocusAreasForRetry,
  type InterviewQuestionRecord,
  type InterviewSession,
} from "@shared/interview";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { ttsController } from "../lib/ttsController";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { SpeakControls } from "../components/SpeakControls";
import { Button, Card } from "../components/ui";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ICON_STROKE,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
} from "../components/icons";
import { formatShortDate } from "./careerUiHelpers";
import { semanticClasses } from "../lib/tokens";

export { extractWeakFocusAreasForRetry };

interface Props {
  session: InterviewSession;
  career?: CareerProfileUnion | null;
  onStartAnotherAttempt?: () => void;
  onBackToList?: () => void;
  onRetryWeakAreas?: (weakFocusAreas: string[], session: InterviewSession) => void;
  onAdjustSetup?: (session: InterviewSession) => void;
}

interface QuestionGroup {
  parent: InterviewQuestionRecord;
  followUps: InterviewQuestionRecord[];
}

function groupQuestionsWithFollowUps(questions: readonly InterviewQuestionRecord[]): QuestionGroup[] {
  const byId = new Set(questions.map((q) => q.id));
  const groups: QuestionGroup[] = [];
  const groupByParentId = new Map<string, QuestionGroup>();

  for (const q of questions) {
    if (q.kind === "followup" && q.parentQuestionId && byId.has(q.parentQuestionId)) {
      const parentGroup = groupByParentId.get(q.parentQuestionId);
      if (parentGroup) {
        parentGroup.followUps.push(q);
        continue;
      }
    }
    const g: QuestionGroup = { parent: q, followUps: [] };
    groups.push(g);
    groupByParentId.set(q.id, g);
  }
  return groups;
}

export function InterviewReportView({
  session,
  career = null,
  onStartAnotherAttempt,
  onBackToList,
  onRetryWeakAreas,
  onAdjustSetup,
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

  const questionGroups = useMemo(
    () => groupQuestionsWithFollowUps(session.questions),
    [session.questions],
  );

  const defaultExpandedId = useMemo(() => {
    if (questionGroups.length === 0) return null;
    if (session.evaluations.length > 0) {
      let lowestScore = Infinity;
      let lowestParentId = questionGroups[0].parent.id;
      for (const group of questionGroups) {
        const candidates = [group.parent, ...group.followUps];
        for (const q of candidates) {
          const ev = session.evaluations.find((e) => e.questionId === q.id);
          if (ev && ev.score < lowestScore) {
            lowestScore = ev.score;
            lowestParentId = group.parent.id;
          }
        }
      }
      return lowestParentId;
    }
    return questionGroups[0].parent.id;
  }, [questionGroups, session.evaluations]);

  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setExpandedMap(defaultExpandedId ? { [defaultExpandedId]: true } : {});
  }, [session.id, defaultExpandedId]);

  if (!report) {
    return (
      <Card variant="borderless" className="p-4">
        <p className={`${semanticClasses.type.body} ${semanticClasses.text.secondary}`}>
          No final assessment generated yet for this interview session.
        </p>
      </Card>
    );
  }

  const hasScoredAnswers = session.evaluations.length > 0;
  const answeredCount = session.questions.filter((q) =>
    session.answers.some((a) => a.questionId === q.id && !a.isClarificationRequest),
  ).length;
  const durationDisplayMin =
    session.activeDurationMs > 0
      ? Math.max(1, Math.round(session.activeDurationMs / 60_000))
      : session.durationMinutes;
  const weakFocusAreas = extractWeakFocusAreasForRetry(session);
  const weakSkills = Array.from(
    new Set(
      session.evaluations
        .filter((ev) => ev.score < 7)
        .map((ev) => session.questions.find((q) => q.id === ev.questionId)?.targetSkill.trim() ?? "")
        .filter(Boolean),
    ),
  ).slice(0, 4);

  const allExpanded =
    questionGroups.length > 0 && questionGroups.every((g) => Boolean(expandedMap[g.parent.id]));

  const toggleAllQuestions = (): void => {
    const nextValue = !allExpanded;
    const nextMap: Record<string, boolean> = {};
    for (const g of questionGroups) {
      nextMap[g.parent.id] = nextValue;
    }
    setExpandedMap(nextMap);
  };

  const renderQuestionDetail = (q: InterviewQuestionRecord, isFollowUp: boolean): JSX.Element => {
    const ans = session.answers.find(
      (a) => a.questionId === q.id && !a.isClarificationRequest,
    );
    const ev = session.evaluations.find((e) => e.questionId === q.id);

    return (
      <div
        key={q.id}
        className={
          isFollowUp
            ? "ml-4 border-l-2 border-line-subtle pl-3.5 pt-2.5 space-y-2.5"
            : "space-y-3"
        }
      >
        {isFollowUp && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-caption2 text-ink-muted">
              <span className="rounded bg-bg-subtle px-1.5 py-0.5 font-medium text-ink-primary">
                Follow-up · {q.focusArea}
              </span>
              <span>{q.questionType}</span>
            </div>
            {ev ? (
              <span className="rounded-full border border-accent-border bg-accent-tint px-2 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
                {ev.score} / 10
              </span>
            ) : (
              <span className="font-caption2 text-ink-muted">{q.status}</span>
            )}
          </div>
        )}

        <p className={isFollowUp ? "font-body-strong text-ink-primary" : "font-body-strong text-ink-primary"}>
          {q.promptText}
        </p>

        <div className="rounded-lg bg-bg-subtle px-3 py-2.5 space-y-1">
          <div className="font-caption2 font-semibold text-ink-muted">Your answer</div>
          {ans ? (
            <p className="font-caption1 text-ink-secondary whitespace-pre-wrap leading-relaxed">
              {ans.text}
            </p>
          ) : (
            <p className="font-caption1 text-ink-muted italic">
              {q.status === "skipped" ? "Skipped" : "Not answered"}
            </p>
          )}
        </div>

        {ev && (
          <div className="space-y-2.5 font-caption1">
            {ev.earnedMarks && (
              <div className="space-y-0.5">
                <div className="font-caption2 font-semibold text-state-success">What was good</div>
                <AnswerMarkdown content={ev.earnedMarks} compact className="font-body" />
              </div>
            )}

            <div className="space-y-0.5">
              <div className="font-caption2 font-semibold text-ink-primary">What could improve</div>
              {ev.deductionReason && (
                <p className="text-state-warning leading-relaxed">{ev.deductionReason}</p>
              )}
              <AnswerMarkdown content={ev.feedback} compact className="font-body" />
            </div>

            <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-caption2 font-semibold text-ink-primary">
                  Suggested stronger answer
                </span>
                <div className="flex items-center gap-1">
                  <SpeakControls
                    id={`report:example:${session.id}:${q.id}`}
                    text={ev.exampleAnswer}
                    compact
                  />
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      void copyTextToClipboard(ev.exampleAnswer).then((ok) => {
                        if (ok) feedback.success("Suggested answer copied", "clipboard:report-example");
                      });
                    }}
                  >
                    <Copy size={12} strokeWidth={ICON_STROKE} />
                    <span>Copy</span>
                  </Button>
                </div>
              </div>
              <AnswerMarkdown content={ev.exampleAnswer} compact className="font-body" />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
      {/* Primary Column: Performance Summary, Focus Breakdown, Collapsible Q&A */}
      <div className="min-w-0 space-y-4">
        <Card variant="borderless" className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`${semanticClasses.type.title2} ${semanticClasses.text.primary}`}>
                  {session.roleTitle || "Practice Interview"}
                  {session.company ? ` · ${session.company}` : ""}
                </h3>
                {hasScoredAnswers ? (
                  <span className="rounded-full border border-accent-border bg-accent-tint px-2.5 py-0.5 font-caption1 font-semibold text-accent-text tabular-nums">
                    Overall: {report.overallScore} / 10
                  </span>
                ) : (
                  <span className="rounded-full border border-line-subtle bg-bg-subtle px-2.5 py-0.5 font-caption1 font-medium text-ink-secondary">
                    Not scored — no answers evaluated
                  </span>
                )}
              </div>
              <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.muted}`}>
                Practice Interview · {durationDisplayMin} min · {answeredCount}/{session.questions.length} answered ·{" "}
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
                  Back to sessions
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

          <div className="rounded-lg border border-accent-border bg-accent-tint p-3.5 space-y-1">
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
                Missing evidence &amp; gaps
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

        {questionGroups.length > 0 && (
          <Card variant="borderless" className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
                Questions Asked &amp; Individual Results ({session.questions.length})
              </h4>
              <Button variant="ghost" size="xs" onClick={toggleAllQuestions}>
                {allExpanded ? "Collapse all" : "Expand all"}
              </Button>
            </div>
            <div className="space-y-2.5">
              {questionGroups.map((group) => {
                const q = group.parent;
                const isOpen = Boolean(expandedMap[q.id]);
                const ev = session.evaluations.find((e) => e.questionId === q.id);
                const ans = session.answers.find(
                  (a) => a.questionId === q.id && !a.isClarificationRequest,
                );
                return (
                  <div
                    key={q.id}
                    id={`report-q-${q.id}`}
                    className={`rounded-lg border ${semanticClasses.border.subtle} bg-bg-surface overflow-hidden`}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpandedMap((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                      }
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-bg-subtle transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-caption2 text-ink-muted">
                          <span className="rounded bg-bg-subtle px-1.5 py-0.5 font-medium text-ink-primary">
                            {q.kind === "followup" ? `Follow-up · ${q.focusArea}` : `Q${q.index} · ${q.focusArea}`}
                          </span>
                          <span>{q.questionType}</span>
                          {group.followUps.length > 0 && (
                            <span>
                              · {group.followUps.length} follow-up{group.followUps.length === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                        <p className="font-body-strong text-ink-primary line-clamp-1">
                          {q.promptText}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {ev ? (
                          <span className="rounded-full bg-accent-tint px-2.5 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
                            {ev.score} / 10
                          </span>
                        ) : (
                          <span className="font-caption2 text-ink-muted">
                            {ans ? q.status : q.status === "skipped" ? "Skipped" : "Unanswered"}
                          </span>
                        )}
                        {isOpen ? (
                          <ChevronUp size={15} className="text-ink-muted" />
                        ) : (
                          <ChevronDown size={15} className="text-ink-muted" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-line-subtle px-3.5 py-3 space-y-3">
                        {renderQuestionDetail(q, false)}
                        {group.followUps.map((fq) => renderQuestionDetail(fq, true))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        )}
      </div>

      {/* Sticky Right Companion Rail: Actionable Improvement Plan, Question Navigator, Session Snapshot */}
      <aside className="space-y-4 lg:sticky lg:top-0">
        <Card variant="borderless" className="p-4 space-y-3">
          <div className="space-y-0.5">
            <h4 className={`${semanticClasses.type.title3} ${semanticClasses.text.primary}`}>
              Actionable improvement plan
            </h4>
            <p className={`${semanticClasses.type.caption1} ${semanticClasses.text.secondary}`}>
              Focused next steps before your next attempt.
            </p>
          </div>

          <ul className="space-y-2 list-disc pl-4 font-caption1 text-ink-secondary">
            <li>
              <strong className="text-ink-primary font-medium">Primary priority:</strong>{" "}
              {report.biggestSingleImprovement}
            </li>
            {weakFocusAreas.length > 0 && (
              <li>
                <strong className="text-ink-primary font-medium">Focus areas to drill next:</strong>{" "}
                {weakFocusAreas.join(", ")}
              </li>
            )}
            {weakSkills.length > 0 && (
              <li>
                <strong className="text-ink-primary font-medium">Skills to reinforce:</strong>{" "}
                {weakSkills.join(", ")}
              </li>
            )}
          </ul>

          <div className="flex flex-col gap-2 pt-1">
            {onRetryWeakAreas && weakFocusAreas.length > 0 && (
              <Button
                variant="primary"
                size="sm"
                className="w-full justify-center"
                onClick={() => onRetryWeakAreas(weakFocusAreas, session)}
              >
                <Sparkles size={13} strokeWidth={ICON_STROKE} />
                <span>Retry weak areas</span>
              </Button>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {onStartAnotherAttempt && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1 justify-center"
                  onClick={onStartAnotherAttempt}
                >
                  <RotateCcw size={13} strokeWidth={ICON_STROKE} />
                  <span>Practice again</span>
                </Button>
              )}
              {onAdjustSetup && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex-1 justify-center"
                  onClick={() => onAdjustSetup(session)}
                >
                  <span>Adjust setup</span>
                </Button>
              )}
            </div>
          </div>
        </Card>

        {questionGroups.length > 0 && (
          <Card variant="borderless" className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
                Question navigator
              </h4>
              <span className="font-caption2 text-ink-muted tabular-nums">
                {session.questions.length} total
              </span>
            </div>
            <div className="space-y-1">
              {questionGroups.map((group) => {
                const q = group.parent;
                const ev = session.evaluations.find((e) => e.questionId === q.id);
                const isOpen = Boolean(expandedMap[q.id]);
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setExpandedMap((prev) => ({ ...prev, [q.id]: true }));
                      document
                        .getElementById(`report-q-${q.id}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                    }}
                    className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      isOpen
                        ? "border-accent-border bg-accent-tint"
                        : "border-line-subtle bg-bg-subtle hover:bg-bg-hover"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-caption1 font-medium text-ink-primary truncate">
                        Q{q.index} · {q.focusArea}
                        {group.followUps.length > 0 ? ` (+${group.followUps.length})` : ""}
                      </span>
                      <span className="shrink-0 font-caption2 font-medium text-ink-secondary tabular-nums">
                        {ev ? `${ev.score} / 10` : q.status === "skipped" ? "Skipped" : "Unscored"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        )}

        <Card variant="borderless" className="p-4 space-y-2.5">
          <h4 className={`${semanticClasses.type.bodyStrong} ${semanticClasses.text.primary}`}>
            Session details
          </h4>
          <dl className="space-y-2 font-caption1">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Interview type</dt>
              <dd className="text-ink-primary font-medium">Practice Interview</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Duration</dt>
              <dd className="text-ink-primary tabular-nums">{durationDisplayMin} min</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Answered</dt>
              <dd className="text-ink-primary tabular-nums">
                {answeredCount} / {session.questions.length}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Focus coverage</dt>
              <dd className="text-ink-primary tabular-nums">
                {report.coveredFocusCount} / {report.totalFocusCount}
              </dd>
            </div>
            <div className="border-t border-line-subtle pt-2 space-y-0.5">
              <dt className="font-caption2 text-ink-muted">CV snapshot lineage</dt>
              <dd className="text-ink-secondary leading-snug">{lineage.detail}</dd>
            </div>
          </dl>
        </Card>
      </aside>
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
  const hasScored = session.evaluations.length > 0;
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
            hasScored ? (
              <span className="rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
                {session.finalReport.overallScore} / 10
              </span>
            ) : (
              <span className="rounded-full border border-line-subtle bg-bg-surface px-2 py-0.5 font-caption2 text-ink-muted">
                Unscored
              </span>
            )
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
