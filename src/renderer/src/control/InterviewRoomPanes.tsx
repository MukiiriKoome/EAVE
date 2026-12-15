import { useEffect, useState } from "react";
import type { InterviewConfig, InterviewQuestionRecord, InterviewSession } from "@shared/interview";
import { computeInterviewPacingPlan } from "@shared/interview";
import { useStore } from "../store";
import {
  cancelInFlightInterviewRequest,
  endActiveInterview,
  exitInterviewMode,
  launchInterviewSession,
  pauseActiveInterview,
  resumeActiveInterview,
  retryFailedInterviewResponse,
} from "../lib/interviewSessionController";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { ttsController } from "../lib/ttsController";
import { SpeakControls } from "../components/SpeakControls";
import { Button, Dialog, Notice } from "../components/ui";
import {
  Check,
  ChevronDown,
  Copy,
  ICON_STROKE,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
} from "../components/icons";
import { InterviewReportView } from "../career/InterviewReportView";

function formatElapsedClock(totalMs: number): string {
  const secs = Math.max(0, Math.floor(totalMs / 1000));
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

function computeLiveElapsedMs(session: InterviewSession, nowMs: number): number {
  const base = Math.max(0, session.activeDurationMs ?? 0);
  if (session.status !== "active") return base;
  const anchor = session.lastResumedAt || session.startedAt || nowMs;
  return base + Math.max(0, nowMs - anchor);
}

export function InterviewHeaderBar({
  session,
  busy,
  onOpenInterviewPrep,
}: {
  session: InterviewSession;
  busy: boolean;
  onOpenInterviewPrep: () => void;
}): JSX.Element {
  const currentQ = session.questions.find((q) => q.id === session.currentQuestionId);
  const pacing = computeInterviewPacingPlan(session);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    if (session.status !== "active") return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session.status, session.id, session.lastResumedAt]);

  const elapsedLabel = formatElapsedClock(computeLiveElapsedMs(session, nowMs));
  const statusLabel = busy
    ? "Evaluating…"
    : session.status === "paused"
      ? "Paused"
      : session.status === "interrupted"
        ? "Interrupted"
        : session.status === "completed"
          ? `Completed (${session.finalReport?.overallScore ?? 0}/10)`
          : "Waiting for answer";

  return (
    <div className="shrink-0 border-b border-line-subtle bg-bg-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-accent-border bg-accent-tint px-2.5 py-0.5 font-caption2 font-semibold text-accent-text">
          Interview Practice
        </span>
        <span className="font-body-strong text-ink-primary truncate">
          {session.roleTitle || "Practice Interview"}
          {session.company ? ` @ ${session.company}` : ""}
        </span>
        {session.interviewerName && (
          <span className="font-caption1 text-ink-secondary">
            · Interviewer: {session.interviewerName}
          </span>
        )}
        <span
          className={`rounded px-2 py-0.5 font-caption2 font-medium tabular-nums ${
            busy
              ? "bg-accent-tint text-accent-text"
              : session.status === "paused" || session.status === "interrupted"
                ? "bg-state-warning-soft text-state-warning border border-state-warning-border"
                : "bg-bg-subtle text-ink-secondary"
          }`}
        >
          {statusLabel}
        </span>
        <span className="rounded bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary tabular-nums">
          {currentQ ? `Q${currentQ.index}${currentQ.kind === "followup" ? " Follow-up" : ""}` : "Session"}
          {" · "}
          {elapsedLabel} / {session.durationMinutes}m
          {" · "}
          {pacing.coveredFocusAreas.length}/{session.focusAreas.length || 1} areas
        </span>
        <span className="hidden sm:inline rounded bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-muted truncate max-w-[20ch]">
          CV: {session.selectedCvName}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {busy && (
          <Button
            variant="secondary"
            size="xs"
            onClick={cancelInFlightInterviewRequest}
          >
            <Square size={11} strokeWidth={ICON_STROKE} />
            <span>Cancel</span>
          </Button>
        )}
        {session.status === "active" && (
          <Button
            variant="secondary"
            size="xs"
            disabled={busy}
            onClick={() => void pauseActiveInterview()}
          >
            <Pause size={12} strokeWidth={ICON_STROKE} />
            <span>Pause</span>
          </Button>
        )}
        {(session.status === "paused" || session.status === "interrupted") && (
          <Button
            variant="primary"
            size="xs"
            disabled={busy}
            onClick={() => void resumeActiveInterview()}
          >
            <Play size={12} strokeWidth={ICON_STROKE} />
            <span>Resume</span>
          </Button>
        )}
        {session.status !== "completed" ? (
          <Button
            variant="secondary"
            size="xs"
            disabled={busy}
            onClick={() => void endActiveInterview()}
          >
            <Check size={12} strokeWidth={ICON_STROKE} />
            <span>End interview</span>
          </Button>
        ) : (
          <>
            <Button variant="secondary" size="xs" onClick={onOpenInterviewPrep}>
              <span>View in Interview Prep</span>
            </Button>
            <Button variant="ghost" size="xs" onClick={exitInterviewMode}>
              <span>Done</span>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function InterviewProgressRail({
  session,
  inspectedQuestionId,
  onSelectQuestion,
}: {
  session: InterviewSession;
  inspectedQuestionId: string | null;
  onSelectQuestion: (questionId: string | null) => void;
}): JSX.Element {
  const orderedAreas: string[] = [];
  for (const area of session.focusAreas) {
    if (area && !orderedAreas.includes(area)) orderedAreas.push(area);
  }
  for (const q of session.questions) {
    if (q.focusArea && !orderedAreas.includes(q.focusArea)) orderedAreas.push(q.focusArea);
  }
  if (orderedAreas.length === 0) {
    orderedAreas.push("General assessment");
  }

  const evalByQuestionId = new Map(session.evaluations.map((ev) => [ev.questionId, ev]));

  return (
    <div className="space-y-4 py-1" aria-label="Interview progress by focus area">
      {orderedAreas.map((area) => {
        const areaQuestions = session.questions.filter(
          (q) => (q.focusArea || "General assessment") === area,
        );
        const mainQuestions = areaQuestions.filter((q) => q.kind !== "followup");
        const followups = areaQuestions.filter((q) => q.kind === "followup");

        return (
          <div key={area} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="font-caption2 font-semibold text-ink-secondary truncate">{area}</span>
              <span className="font-caption2 text-ink-muted tabular-nums shrink-0">
                {areaQuestions.length === 0
                  ? "Upcoming"
                  : `${areaQuestions.filter((q) => evalByQuestionId.has(q.id)).length}/${areaQuestions.length}`}
              </span>
            </div>

            {mainQuestions.length === 0 && followups.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line-subtle px-3 py-2 font-caption2 text-ink-muted">
                Not asked yet
              </div>
            ) : (
              <div className="space-y-1">
                {mainQuestions.map((q) => {
                  const childFollowups = followups.filter((f) => f.parentQuestionId === q.id);
                  const ev = evalByQuestionId.get(q.id);
                  const isCurrent = q.id === session.currentQuestionId;
                  const isInspected = inspectedQuestionId === q.id;
                  return (
                    <div key={q.id} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => onSelectQuestion(isCurrent ? null : q.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          isInspected || (isCurrent && !inspectedQuestionId)
                            ? "border-accent-border bg-accent-tint text-ink-primary"
                            : "border-line-subtle bg-bg-surface hover:bg-bg-hover text-ink-secondary"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate font-caption1">
                          <span className="font-semibold text-ink-primary tabular-nums mr-1.5">
                            Q{q.index}
                          </span>
                          {q.promptText}
                        </span>
                        <span className="shrink-0 font-caption2 tabular-nums">
                          {ev ? (
                            <span className="rounded-full bg-accent-tint px-2 py-0.5 font-semibold text-accent-text">
                              {ev.score}/10
                            </span>
                          ) : isCurrent ? (
                            <span className="text-accent-text font-medium">Current</span>
                          ) : (
                            <span className="text-ink-muted">Asked</span>
                          )}
                        </span>
                      </button>

                      {childFollowups.map((fu) => {
                        const fuEv = evalByQuestionId.get(fu.id);
                        const fuCurrent = fu.id === session.currentQuestionId;
                        const fuInspected = inspectedQuestionId === fu.id;
                        return (
                          <button
                            key={fu.id}
                            type="button"
                            onClick={() => onSelectQuestion(fuCurrent ? null : fu.id)}
                            className={`ml-4 w-[calc(100%-1rem)] flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                              fuInspected || (fuCurrent && !inspectedQuestionId)
                                ? "border-accent-border bg-accent-tint text-ink-primary"
                                : "border-line-subtle bg-bg-subtle hover:bg-bg-hover text-ink-secondary"
                            }`}
                          >
                            <span className="min-w-0 flex-1 truncate font-caption2">
                              <span className="font-medium text-ink-muted mr-1">Follow-up:</span>
                              {fu.promptText}
                            </span>
                            <span className="shrink-0 font-caption2 tabular-nums">
                              {fuEv ? (
                                <span className="rounded-full bg-accent-tint px-1.5 py-0.5 font-semibold text-accent-text">
                                  {fuEv.score}/10
                                </span>
                              ) : fuCurrent ? (
                                <span className="text-accent-text font-medium">Current</span>
                              ) : (
                                <span className="text-ink-muted">Asked</span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}

                {followups
                  .filter((fu) => !mainQuestions.some((mq) => mq.id === fu.parentQuestionId))
                  .map((fu) => {
                    const fuEv = evalByQuestionId.get(fu.id);
                    const fuCurrent = fu.id === session.currentQuestionId;
                    const fuInspected = inspectedQuestionId === fu.id;
                    return (
                      <button
                        key={fu.id}
                        type="button"
                        onClick={() => onSelectQuestion(fuCurrent ? null : fu.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                          fuInspected || (fuCurrent && !inspectedQuestionId)
                            ? "border-accent-border bg-accent-tint text-ink-primary"
                            : "border-line-subtle bg-bg-subtle hover:bg-bg-hover text-ink-secondary"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate font-caption2">
                          <span className="font-medium text-ink-muted mr-1">Follow-up:</span>
                          {fu.promptText}
                        </span>
                        <span className="shrink-0 font-caption2 tabular-nums">
                          {fuEv ? (
                            <span className="rounded-full bg-accent-tint px-1.5 py-0.5 font-semibold text-accent-text">
                              {fuEv.score}/10
                            </span>
                          ) : fuCurrent ? (
                            <span className="text-accent-text font-medium">Current</span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function InterviewEvaluatorPane({
  session,
  busy,
  error,
  consentRequired,
  inspectedQuestionId,
  onClearInspect,
  onOpenInterviewPrep,
  onOpenSettings,
  onOpenTtsSettings,
}: {
  session: InterviewSession;
  busy: boolean;
  error: string | null;
  consentRequired: boolean;
  inspectedQuestionId?: string | null;
  onClearInspect?: () => void;
  onOpenInterviewPrep: () => void;
  onOpenSettings: () => void;
  onOpenTtsSettings?: () => void;
}): JSX.Element {
  const [expandedEvalId, setExpandedEvalId] = useState<string | null>(null);

  useEffect(() => {
    ttsController.stop();
  }, [session.id, session.currentQuestionId, inspectedQuestionId]);

  useEffect(() => {
    return () => {
      ttsController.stop();
    };
  }, []);

  if (session.status === "completed" && session.finalReport) {
    return (
      <div className="scroll-panel min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-4">
        <div className="max-w-[76ch] space-y-4">
          <InterviewReportView
            session={session}
            onStartAnotherAttempt={() => {
              if (session.configId) {
                void launchInterviewSession({ configId: session.configId });
              } else {
                onOpenInterviewPrep();
              }
            }}
            onBackToList={exitInterviewMode}
          />
        </div>
      </div>
    );
  }

  const currentQ = session.questions.find((q) => q.id === session.currentQuestionId);
  const inspectedQ =
    inspectedQuestionId && inspectedQuestionId !== session.currentQuestionId
      ? session.questions.find((q) => q.id === inspectedQuestionId)
      : undefined;
  const inspectedAnswer = inspectedQ
    ? [...session.answers].reverse().find((a) => a.questionId === inspectedQ.id)
    : undefined;
  const inspectedEval = inspectedQ
    ? session.evaluations.find((ev) => ev.questionId === inspectedQ.id)
    : undefined;

  const latestEval =
    session.evaluations.length > 0
      ? session.evaluations[session.evaluations.length - 1]
      : null;
  const latestEvalQuestion: InterviewQuestionRecord | undefined = latestEval
    ? session.questions.find((q) => q.id === latestEval.questionId)
    : undefined;
  const latestEvalAnswer = latestEval
    ? [...session.answers].reverse().find((a) => a.questionId === latestEval.questionId)
    : undefined;
  const earlierEvals =
    session.evaluations.length > 1
      ? [...session.evaluations.slice(0, -1)].reverse()
      : [];

  return (
    <div className="scroll-panel min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-3">
      <div className="max-w-[70ch] space-y-4">
        {(session.status === "paused" || session.status === "interrupted") && (
          <Notice
            tone="warning"
            compact
            title={session.status === "interrupted" ? "Interview interrupted before completion" : "Interview paused"}
            message="Your current question, answers, and scores are preserved. Resume when you are ready to answer."
            action={
              <Button variant="primary" size="xs" onClick={() => void resumeActiveInterview()}>
                Resume interview
              </Button>
            }
          />
        )}

        {consentRequired && (
          <Notice
            tone="warning"
            compact
            title="External AI confirmation required"
            message="Confirm once to evaluate your response with your configured cloud AI provider."
            action={
              <div className="flex items-center gap-1.5">
                {session.lastFailedSubmission ? (
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={() => void retryFailedInterviewResponse({ approveExternal: true })}
                  >
                    Approve &amp; score response
                  </Button>
                ) : null}
                <Button variant="ghost" size="xs" onClick={onOpenSettings}>
                  AI settings
                </Button>
              </div>
            }
          />
        )}

        {session.lastFailedSubmission && (
          <Notice
            tone="error"
            compact
            title="Evaluation interrupted — answer saved"
            message={session.lastFailedSubmission.errorMessage || "Provider request failed before scoring."}
            action={
              <Button
                variant="primary"
                size="xs"
                loading={busy}
                onClick={() => void retryFailedInterviewResponse()}
              >
                <RotateCcw size={12} strokeWidth={ICON_STROKE} />
                <span>Retry scoring</span>
              </Button>
            }
          />
        )}

        {error && !session.lastFailedSubmission && !consentRequired && (
          <Notice tone="error" compact message={error} />
        )}

        {inspectedQ ? (
          <div className="rounded-xl border border-line bg-bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 font-caption2">
                <span className="rounded bg-bg-subtle px-2 py-0.5 font-semibold text-ink-primary">
                  Reviewing {inspectedQ.kind === "followup" ? "Follow-up" : `Q${inspectedQ.index}`}
                </span>
                <span className="rounded bg-bg-subtle px-2 py-0.5 text-ink-secondary">
                  {inspectedQ.focusArea}
                </span>
                {inspectedEval && (
                  <span className="rounded-full border border-accent-border bg-accent-tint px-2.5 py-0.5 font-semibold text-accent-text tabular-nums">
                    {inspectedEval.score} / 10
                  </span>
                )}
              </div>
              {onClearInspect && (
                <Button variant="secondary" size="xs" onClick={onClearInspect}>
                  Return to current question
                </Button>
              )}
            </div>

            <div className="space-y-1">
              <div className="font-caption2 font-semibold text-ink-muted">Question</div>
              <p className="font-title3 text-ink-primary leading-snug">{inspectedQ.promptText}</p>
            </div>

            {inspectedAnswer && (
              <div className="space-y-1 border-t border-line-subtle pt-2.5">
                <div className="font-caption2 font-semibold text-ink-muted">Your Answer</div>
                <p className="font-body text-ink-secondary leading-relaxed whitespace-pre-wrap">
                  {inspectedAnswer.text}
                </p>
              </div>
            )}

            {inspectedEval && (
              <>
                {inspectedEval.earnedMarks && (
                  <div className="space-y-1 border-t border-line-subtle pt-2.5">
                    <div className="font-caption2 font-semibold text-state-success">What worked</div>
                    <p className="font-body text-ink-secondary leading-relaxed">
                      {inspectedEval.earnedMarks}
                    </p>
                  </div>
                )}
                <div className="space-y-1 border-t border-line-subtle pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-caption2 font-semibold text-ink-primary">What to improve</div>
                    <SpeakControls
                      id={`interview:inspect-feedback:${inspectedEval.id}`}
                      text={
                        inspectedEval.deductionReason
                          ? `${inspectedEval.deductionReason} ${inspectedEval.feedback}`
                          : inspectedEval.feedback
                      }
                      compact
                      onOpenTtsSettings={onOpenTtsSettings}
                    />
                  </div>
                  {inspectedEval.deductionReason && (
                    <p className="font-caption1 text-state-warning leading-relaxed">
                      {inspectedEval.deductionReason}
                    </p>
                  )}
                  <p className="font-body text-ink-secondary leading-relaxed">
                    {inspectedEval.feedback}
                  </p>
                  {inspectedEval.optionalWordingSuggestion && (
                    <p className="font-caption1 text-ink-muted">
                      Optional wording note: {inspectedEval.optionalWordingSuggestion}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5 border-t border-line-subtle pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-caption2 font-semibold text-ink-primary">
                      Suggested stronger answer
                    </span>
                    <div className="flex items-center gap-1">
                      <SpeakControls
                        id={`interview:inspect-example:${inspectedEval.id}`}
                        text={inspectedEval.exampleAnswer}
                        compact
                        onOpenTtsSettings={onOpenTtsSettings}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          void copyTextToClipboard(inspectedEval.exampleAnswer).then((ok) => {
                            if (ok) feedback.success("Example answer copied", "clipboard:example");
                          });
                        }}
                      >
                        <Copy size={12} strokeWidth={ICON_STROKE} />
                        <span>Copy</span>
                      </Button>
                    </div>
                  </div>
                  <p className="font-body text-ink-primary leading-relaxed">
                    {inspectedEval.exampleAnswer}
                  </p>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Current Question Card */}
            {currentQ && (() => {
              const currentClarifications = session.clarifications.filter(
                (c) => c.questionId === currentQ.id,
              );
              return (
                <div className="rounded-xl border border-accent-border bg-accent-tint p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 font-caption2">
                      <span className="rounded bg-bg-surface px-2 py-0.5 font-semibold text-accent-text border border-accent-border">
                        {currentQ.kind === "followup" ? "Follow-up Question" : `Main Question #${currentQ.index}`}
                      </span>
                      <span className="rounded bg-bg-surface px-2 py-0.5 text-ink-secondary border border-line-subtle">
                        Focus: {currentQ.focusArea}
                      </span>
                      <span className="text-ink-muted">· {currentQ.questionType}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SpeakControls
                        id={`interview:q:${currentQ.id}`}
                        text={currentQ.promptText}
                        compact
                        label="Read question"
                        onOpenTtsSettings={onOpenTtsSettings}
                      />
                      {busy && (
                        <span className="inline-flex items-center gap-1.5 font-caption2 text-accent-text">
                          <Loader2 size={12} className="animate-spin" />
                          <span>Evaluating…</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="font-title3 text-ink-primary leading-snug">{currentQ.promptText}</p>
                  <p className="font-caption2 text-ink-muted">
                    Assessing: {currentQ.targetSkill}. Choose your own concrete example and answer below.
                  </p>
                  {currentClarifications.map((c) => (
                    <div
                      key={c.id}
                      className="border-t border-accent-border pt-2 space-y-0.5"
                    >
                      <div className="font-caption2 font-semibold text-accent-text">
                        Interviewer clarification
                      </div>
                      <p className="font-caption1 text-ink-primary leading-relaxed">
                        {c.rephrasedQuestion}
                      </p>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* Latest Scored Evaluation Card */}
            {latestEval && (
              <div className="rounded-xl border border-line bg-bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <span className="font-caption2 font-semibold text-ink-muted">
                      Latest Answer Feedback
                    </span>
                    {latestEvalQuestion && (
                      <p className="font-caption1 text-ink-secondary line-clamp-1">
                        {latestEvalQuestion.promptText}
                      </p>
                    )}
                  </div>
                  <span className="rounded-full border border-accent-border bg-accent-tint px-3 py-1 font-title3 font-semibold text-accent-text tabular-nums shrink-0">
                    {latestEval.score} / 10
                  </span>
                </div>

                {latestEvalAnswer && (
                  <div className="space-y-1 border-t border-line-subtle pt-2.5">
                    <div className="font-caption2 font-semibold text-ink-muted">Your Answer</div>
                    <p className="font-caption1 text-ink-secondary line-clamp-3 whitespace-pre-wrap">
                      {latestEvalAnswer.text}
                    </p>
                  </div>
                )}

                {latestEval.earnedMarks && (
                  <div className="space-y-1 border-t border-line-subtle pt-2.5">
                    <div className="font-caption2 font-semibold text-state-success">What worked</div>
                    <p className="font-body text-ink-secondary leading-relaxed">
                      {latestEval.earnedMarks}
                    </p>
                  </div>
                )}

                <div className="space-y-1.5 border-t border-line-subtle pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-caption2 font-semibold text-ink-primary">What to improve</div>
                    <SpeakControls
                      id={`interview:feedback:${latestEval.id}`}
                      text={
                        latestEval.deductionReason
                          ? `${latestEval.deductionReason} ${latestEval.feedback}`
                          : latestEval.feedback
                      }
                      compact
                      onOpenTtsSettings={onOpenTtsSettings}
                    />
                  </div>
                  {latestEval.deductionReason && (
                    <p className="font-caption1 text-state-warning leading-relaxed">
                      {latestEval.deductionReason}
                    </p>
                  )}
                  <p className="font-body text-ink-secondary leading-relaxed">{latestEval.feedback}</p>
                  {latestEval.optionalWordingSuggestion && (
                    <p className="font-caption1 text-ink-muted">
                      Optional wording note: {latestEval.optionalWordingSuggestion}
                    </p>
                  )}
                </div>

                <div className="border-t border-line-subtle pt-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-caption2 font-semibold text-ink-primary">
                      Suggested stronger answer
                    </span>
                    <div className="flex items-center gap-1">
                      <SpeakControls
                        id={`interview:example:${latestEval.id}`}
                        text={latestEval.exampleAnswer}
                        compact
                        onOpenTtsSettings={onOpenTtsSettings}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          void copyTextToClipboard(latestEval.exampleAnswer).then((ok) => {
                            if (ok) feedback.success("Example answer copied", "clipboard:example");
                          });
                        }}
                      >
                        <Copy size={12} strokeWidth={ICON_STROKE} />
                        <span>Copy</span>
                      </Button>
                    </div>
                  </div>
                  <p className="font-body text-ink-primary leading-relaxed">
                    {latestEval.exampleAnswer}
                  </p>
                </div>
              </div>
            )}
          </>
        )}

        {/* Earlier Question Evaluations */}
        {earlierEvals.length > 0 && (
          <div className="pt-2 border-t border-line-subtle space-y-2">
            <h3 className="font-caption1 font-medium text-ink-muted">
              Earlier answers ({earlierEvals.length})
            </h3>
            {earlierEvals.map((ev) => {
              const q = session.questions.find((item) => item.id === ev.questionId);
              const open = expandedEvalId === ev.id;
              return (
                <div
                  key={ev.id}
                  className="rounded-lg border border-line-subtle bg-bg-surface overflow-hidden"
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setExpandedEvalId(open ? null : ev.id)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-bg-hover"
                  >
                    <span className="font-caption1 text-ink-primary truncate">
                      {q ? `${q.kind === "followup" ? "Follow-up" : `Q${q.index}`}: ${q.promptText}` : "Question"}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="rounded-full bg-accent-tint px-2 py-0.5 font-caption2 font-semibold text-accent-text tabular-nums">
                        {ev.score}/10
                      </span>
                      <ChevronDown
                        size={14}
                        className={`text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
                      />
                    </span>
                  </button>
                  {open && (
                    <div className="border-t border-line-subtle px-3 py-2.5 space-y-1.5 font-caption1 text-ink-secondary">
                      <p>
                        <strong className="text-ink-primary">Feedback:</strong> {ev.feedback}
                      </p>
                      <p>
                        <strong className="text-ink-primary">10/10 Example:</strong> {ev.exampleAnswer}
                      </p>
                      <div className="pt-1">
                        <SpeakControls
                          id={`interview:earlier:${ev.id}`}
                          text={`${ev.feedback}\n\n${ev.exampleAnswer}`}
                          compact
                          onOpenTtsSettings={onOpenTtsSettings}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function QuickInterviewPickerDialog({
  open,
  onClose,
  onOpenInterviewPrep,
}: {
  open: boolean;
  onClose: () => void;
  onOpenInterviewPrep: () => void;
}): JSX.Element | null {
  const [configs, setConfigs] = useState<InterviewConfig[]>([]);
  const [sessions, setSessions] = useState<InterviewSession[]>([]);
  const [activeCvIds, setActiveCvIds] = useState<Set<string>>(new Set());
  const [hasActiveMaster, setHasActiveMaster] = useState(false);
  const busy = useStore((s) => s.interviewBusy);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void window.keet.career
      .get()
      .then((profile) => {
        if (!active || !("cvDrafts" in profile)) return;
        setConfigs(profile.interviewConfigs ?? []);
        const activeDrafts = (profile.cvDrafts ?? []).filter((d) => d.status !== "archived");
        setActiveCvIds(new Set(activeDrafts.map((d) => d.id)));
        setHasActiveMaster(activeDrafts.some((d) => d.kind === "master"));
        setSessions(
          (profile.interviewSessions ?? []).filter(
            (s) => s.status === "paused" || s.status === "interrupted" || s.status === "active",
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Start or Resume Practice Interview"
      description="Run a structured practice interview inside Conversations using your Interview Prep setup."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              onClose();
              onOpenInterviewPrep();
            }}
          >
            Open Interview Prep
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {sessions.length > 0 && (
          <div className="space-y-1.5">
            <div className="font-caption2 font-semibold uppercase tracking-wide text-ink-muted">
              In-Progress Sessions
            </div>
            {sessions.map((sess) => (
              <div
                key={sess.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-state-warning-border bg-state-warning-soft px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="font-body-strong text-ink-primary truncate">
                    {sess.roleTitle || "Practice Interview"}
                    {sess.company ? ` @ ${sess.company}` : ""}
                  </div>
                  <div className="font-caption2 text-ink-muted">
                    {sess.questions.length} questions · {sess.status}
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="xs"
                  disabled={busy}
                  onClick={() => {
                    void resumeActiveInterview(sess.id).then((ok) => {
                      if (ok) onClose();
                    });
                  }}
                >
                  Resume
                </Button>
              </div>
            ))}
          </div>
        )}

        {configs.length > 0 ? (
          <div className="space-y-1.5">
            <div className="font-caption2 font-semibold uppercase tracking-wide text-ink-muted">
              Saved Interview Configurations
            </div>
            {configs.map((cfg) => {
              const cvUnavailable =
                cfg.selectedCvVersionId !== "none" &&
                (!cfg.selectedCvVersionId ||
                  (cfg.selectedCvVersionId === "master"
                    ? !hasActiveMaster
                    : !activeCvIds.has(cfg.selectedCvVersionId)));
              return (
              <div
                key={cfg.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="font-body-strong text-ink-primary truncate">{cfg.title}</div>
                  <div className="font-caption2 text-ink-muted truncate">
                    {cfg.durationMinutes} min · {cfg.focusAreas.slice(0, 3).join(", ")}
                    {cvUnavailable ? " · Linked CV unavailable (update in Prep)" : ""}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={busy || cvUnavailable}
                  onClick={() => {
                    void launchInterviewSession({ configId: cfg.id }).then((ok) => {
                      if (ok) onClose();
                    });
                  }}
                >
                  Start
                </Button>
              </div>
              );
            })}
          </div>
        ) : sessions.length === 0 ? (
          <p className="font-caption1 text-ink-secondary">
            No saved interview configurations yet. Open Interview Prep to enter the job description, exact assessment focus areas, and CV version.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
