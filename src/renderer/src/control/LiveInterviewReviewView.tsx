import type { CareerProfileUnion, LiveInterviewSessionRecord } from "@shared/career";
import { resolveSessionCvLineageStatus } from "@shared/careerLifecycle";
import { formatShortDate } from "../career/careerUiHelpers";
import { ArrowLeft, Info, Mic, Trash2 } from "../components/icons";
import { Button, Card, Notice } from "../components/ui";

interface Props {
  record: LiveInterviewSessionRecord;
  career: CareerProfileUnion | null;
  onBack: () => void;
  onContinueSegment: (record: LiveInterviewSessionRecord) => void;
  onDeleteRecord: (record: LiveInterviewSessionRecord) => void;
}

/**
 * Honest, non-fabricated review view for any Live Interview session (completed,
 * paused, or interrupted). Clearly separates actually captured data from unavailable audio/scores.
 */
export function LiveInterviewReviewView({
  record,
  career,
  onBack,
  onContinueSegment,
  onDeleteRecord,
}: Props): JSX.Element {
  const lineage = resolveSessionCvLineageStatus(career, {
    cvSourceKind: record.cvSourceKind,
    cvVersionId: record.selectedCvVersionId,
    cvName: record.selectedCvName,
    cvUpdatedAt: record.selectedCvUpdatedAt,
    sourceCvDeletedAt: record.sourceCvDeletedAt,
    cvSnapshotPurgedAt: record.cvSnapshotPurgedAt,
  });

  const privacySummary =
    record.retentionMode === "metadata-only"
      ? "Metadata only (no audio or text transcript was recorded or persisted)"
      : record.retentionMode === "recap-and-summary"
        ? "Recap and rolling notes saved locally (microphone & call audio are never saved)"
        : "Saved text transcript and recap locally (microphone & call audio are never saved)";

  const hasRecap = Boolean(record.savedRecap);
  const hasTranscript = Boolean(record.savedTranscript && record.savedTranscript.length > 0);
  const isResumable = record.status === "interrupted" || record.status === "paused";

  return (
    <div className="mx-auto max-w-[780px] space-y-5 px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={14} />
          <span>Back to Live sessions</span>
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onDeleteRecord(record)}
            className="text-state-error hover:bg-state-error-soft hover:text-state-error"
          >
            <Trash2 size={13} />
            <span>Delete</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => onContinueSegment(record)}
          >
            <Mic size={13} />
            <span>{isResumable ? "Continue segment" : "Start new segment with setup"}</span>
          </Button>
        </div>
      </div>

      {/* Interview Overview */}
      <Card variant="borderless" className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-accent-tint px-2.5 py-0.5 font-caption2 font-semibold text-accent-text">
                Live Interview
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 font-caption2 font-medium ${
                  record.status === "completed"
                    ? "bg-state-success-soft text-state-success"
                    : "border border-state-warning-border bg-state-warning-soft text-state-warning"
                }`}
              >
                {record.status === "interrupted"
                  ? "Interrupted"
                  : record.status === "paused"
                    ? "Paused"
                    : record.status === "active"
                      ? "Active"
                      : "Completed"}
              </span>
            </div>
            <h1 className="text-[20px] font-medium tracking-[-0.01em] text-ink-primary">
              {record.roleTitle}
              {record.company ? ` @ ${record.company}` : ""}
            </h1>
            <p className="font-caption1 text-ink-muted">
              {formatShortDate(record.updatedAt)} · CV: {record.selectedCvName} (
              <span title={lineage.detail}>{lineage.label}</span>)
              {record.interviewerName ? ` · Interviewer: ${record.interviewerName}` : ""}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-3 border-t border-line-subtle pt-3.5 sm:grid-cols-2 font-caption1">
          <div>
            <dt className="font-caption2 text-ink-muted">Privacy &amp; storage</dt>
            <dd className="mt-0.5 text-ink-primary">{privacySummary}</dd>
          </div>
          <div>
            <dt className="font-caption2 text-ink-muted">CV lineage</dt>
            <dd className="mt-0.5 text-ink-primary">{lineage.detail}</dd>
          </div>
          {record.assessmentAreas.length > 0 && (
            <div className="sm:col-span-2">
              <dt className="font-caption2 text-ink-muted">Focus areas</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {record.assessmentAreas.map((area) => (
                  <span
                    key={area}
                    className="rounded-md border border-line-subtle bg-bg-subtle px-2 py-0.5 font-caption2 text-ink-secondary"
                  >
                    {area}
                  </span>
                ))}
              </dd>
            </div>
          )}
        </dl>

        {(!hasRecap || !hasTranscript) && (
          <Notice
            tone="info"
            compact
            title="What is and isn't stored"
            message={
              record.retentionMode === "metadata-only"
                ? "This session used Metadata-only privacy. Role details, CV lineage, and focus areas are saved; live audio, transcripts, and automated scores were never captured or stored."
                : !hasTranscript && !hasRecap
                  ? "Audio recording stopped safely and no manual recap or transcript text was saved for this session. You can continue a new segment below without restarting capture automatically."
                  : "Live audio is never stored. Only the saved text summary/transcript below was persisted locally."
            }
          />
        )}
      </Card>

      {/* Saved Recap */}
      {record.savedRecap && (
        <Card variant="borderless" className="p-5 space-y-3">
          <h2 className="font-title3 text-ink-primary">Saved Session Recap</h2>
          {record.savedRecap.rollingSummary && (
            <div className="space-y-1">
              <div className="font-caption2 font-medium text-ink-muted">Summary</div>
              <p className="font-body leading-relaxed text-ink-secondary whitespace-pre-wrap">
                {record.savedRecap.rollingSummary}
              </p>
            </div>
          )}
          {record.savedRecap.keyQuestions.length > 0 && (
            <div className="space-y-1">
              <div className="font-caption2 font-medium text-ink-muted">Captured Questions</div>
              <ul className="list-disc space-y-1 pl-4 font-caption1 text-ink-secondary">
                {record.savedRecap.keyQuestions.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ul>
            </div>
          )}
          {record.savedRecap.suggestedTalkingPoints.length > 0 && (
            <div className="space-y-1">
              <div className="font-caption2 font-medium text-ink-muted">
                Talking Points Used
              </div>
              <ul className="list-disc space-y-1 pl-4 font-caption1 text-ink-secondary">
                {record.savedRecap.suggestedTalkingPoints.map((tp, idx) => (
                  <li key={idx}>{tp}</li>
                ))}
              </ul>
            </div>
          )}
          {record.savedRecap.followUpNotes && (
            <div className="space-y-1">
              <div className="font-caption2 font-medium text-ink-muted">Follow-up Notes</div>
              <p className="font-body text-ink-secondary whitespace-pre-wrap">
                {record.savedRecap.followUpNotes}
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Saved Transcript */}
      {record.savedTranscript && record.savedTranscript.length > 0 && (
        <Card variant="borderless" className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-title3 text-ink-primary">
              Saved Text Transcript ({record.savedTranscript.length})
            </h2>
            <span className="inline-flex items-center gap-1 font-caption2 text-ink-muted">
              <Info size={12} />
              <span>Speaker labels are captured text only</span>
            </span>
          </div>
          <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
            {record.savedTranscript.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-line-subtle bg-bg-subtle px-3 py-2 font-caption1"
              >
                <span className="font-medium text-ink-primary">
                  {item.speaker === "me" ? "You" : "Interviewer"}:{" "}
                </span>
                <span className="text-ink-secondary">{item.text}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
