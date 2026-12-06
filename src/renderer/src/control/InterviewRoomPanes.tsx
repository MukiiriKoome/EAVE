import { useState } from "react";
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

  return (
    <div className="shrink-0 border-b border-line-subtle bg-bg-surface/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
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
        <span className="rounded bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary tabular-nums">
          {session.status === "completed"
            ? `Completed (${session.finalReport?.overallScore ?? 0}/10)`
            : currentQ
              ? `Q${currentQ.index}${currentQ.kind === "followup" ? " Follow-up" : ""} · ${currentQ.focusArea}`
              : "Active"}{" "}
          · {session.durationMinutes}m · {pacing.coveredFocusAreas.length}/{session.focusAreas.length || 1} areas
        </span>
        <span className="hidden sm:inline rounded bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-muted">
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

export function InterviewEvaluatorPane({
  session,
  busy,
  error,
  consentRequired,
  onOpenInterviewPrep,
  onOpenSettings,
}: {
  session: InterviewSession;
  busy: boolean;
  error: string | null;
  consentRequired: boolean;
  onOpenInterviewPrep: () => void;
  onOpenSettings: () => void;
}): JSX.Element {
  const [expandedEvalId, setExpandedEvalId] = useState<string | null>(null);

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
  const latestEval =
    session.evaluations.length > 0
      ? session.evaluations[session.evaluations.length - 1]
      : null;
  const latestEvalQuestion: InterviewQuestionRecord | undefined = latestEval
    ? session.questions.find((q) => q.id === latestEval.questionId)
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
                  <Button variant="primary" size="xs" onClick={() => void retryFailedInterviewResponse()}>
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

        {/* Current Question Card */}
        {currentQ && (
          <div className="rounded-xl border border-accent-border bg-accent-tint/35 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 font-caption2">
                <span className="rounded bg-accent-tint px-2 py-0.5 font-semibold text-accent-text">
                  {currentQ.kind === "followup" ? "Follow-up Question" : `Main Question #${currentQ.index}`}
                </span>
                <span className="rounded bg-bg-surface px-2 py-0.5 text-ink-secondary border border-line-subtle">
                  Focus: {currentQ.focusArea}
                </span>
                <span className="text-ink-muted">· {currentQ.questionType}</span>
              </div>
              {busy && (
                <span className="inline-flex items-center gap-1.5 font-caption2 text-accent-text">
                  <Loader2 size={12} className="animate-spin" />
                  <span>Evaluating…</span>
                </span>
              )}
            </div>
            <p className="font-title3 text-ink-primary leading-snug">{currentQ.promptText}</p>
            <p className="font-caption2 text-ink-muted">
              Assessing: {currentQ.targetSkill}. Choose your own concrete example and answer in the conversation box.
            </p>
          </div>
        )}

        {/* Latest Scored Evaluation Card */}
        {latestEval && (
          <div className="rounded-xl border border-line bg-bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <span className="font-caption2 uppercase tracking-wider text-ink-muted">
                  Latest Answer Feedback
                </span>
                {latestEvalQuestion && (
                  <p className="font-caption1 text-ink-secondary line-clamp-1">
                    {latestEvalQuestion.promptText}
                  </p>
                )}
              </div>
              <span className="rounded-full border border-accent-border bg-accent-tint px-3 py-1 font-title3 font-semibold text-accent-text tabular-nums">
                {latestEval.score} / 10
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="font-caption2 font-semibold text-ink-primary">Specific feedback</div>
              <p className="font-body text-ink-secondary leading-relaxed">{latestEval.feedback}</p>
              {latestEval.optionalWordingSuggestion && (
                <p className="font-caption1 text-ink-muted">
                  Optional wording note: {latestEval.optionalWordingSuggestion}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-line-subtle bg-bg-subtle p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-caption2 font-semibold text-ink-primary">
                  10/10 Example Answer (in your voice)
                </span>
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
              <p className="font-body text-ink-primary leading-relaxed">
                {latestEval.exampleAnswer}
              </p>
            </div>
          </div>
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
                  className="rounded-lg border border-line-subtle bg-bg-surface/65 overflow-hidden"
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
  const [loaded, setLoaded] = useState(false);
  const busy = useStore((s) => s.interviewBusy);

  if (!open) return null;

  if (!loaded) {
    setLoaded(true);
    void window.keet.career
      .get()
      .then((profile) => {
        if ("cvDrafts" in profile) {
          setConfigs(profile.interviewConfigs ?? []);
          setSessions(
            (profile.interviewSessions ?? []).filter(
              (s) => s.status === "paused" || s.status === "interrupted" || s.status === "active",
            ),
          );
        }
      })
      .catch(() => undefined);
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        setLoaded(false);
        onClose();
      }}
      title="Start or Resume Practice Interview"
      description="Run a structured practice interview inside Conversations using your Interview Prep setup."
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLoaded(false);
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setLoaded(false);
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
                className="flex items-center justify-between gap-2 rounded-lg border border-state-warning-border bg-state-warning-soft/30 px-3 py-2"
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
                      if (ok) {
                        setLoaded(false);
                        onClose();
                      }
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
            {configs.map((cfg) => (
              <div
                key={cfg.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="font-body-strong text-ink-primary truncate">{cfg.title}</div>
                  <div className="font-caption2 text-ink-muted truncate">
                    {cfg.durationMinutes} min · {cfg.focusAreas.slice(0, 3).join(", ")}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={busy}
                  onClick={() => {
                    void launchInterviewSession({ configId: cfg.id }).then((ok) => {
                      if (ok) {
                        setLoaded(false);
                        onClose();
                      }
                    });
                  }}
                >
                  Start
                </Button>
              </div>
            ))}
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
