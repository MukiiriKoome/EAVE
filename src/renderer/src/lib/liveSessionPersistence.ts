import type {
  CareerProfileUnion,
  LiveInterviewRecap,
  LiveInterviewRetentionMode,
  LiveInterviewSessionStatus,
  LiveInterviewTranscriptSnippet,
  ResumeVersionKind,
} from "@shared/career";
import { buildLiveInterviewSessionRecord } from "@shared/careerLifecycle";
import type { LiveInterviewContextSnapshot } from "@shared/types";
import { useStore } from "../store";

export async function persistLiveInterviewSessionState(opts?: {
  snapshot?: LiveInterviewContextSnapshot;
  status?: LiveInterviewSessionStatus;
  parentSessionId?: string;
  selectedCvKind?: ResumeVersionKind;
  selectedCvUpdatedAt?: number;
  savedRecap?: LiveInterviewRecap;
  overrideRecordId?: string;
  overrideRetentionMode?: LiveInterviewRetentionMode;
}): Promise<CareerProfileUnion | null> {
  const st = useStore.getState();
  const snapshot = opts?.snapshot ?? st.sessionContext.liveInterviewContext;
  if (!snapshot?.locked) return null;

  const retentionMode = opts?.overrideRetentionMode ?? st.liveInterviewRetentionMode;
  const recordId =
    opts?.overrideRecordId ??
    st.activeLiveSessionRecordId ??
    `lisess_${snapshot.snapshotId.replace(/^lis_/, "")}`;

  const questionEntries = st.transcript.filter(
    (t) => t.speaker === "them" || t.source === "manual",
  );
  const answerCount =
    st.previousAnswers.length + (st.answer.trim() && !st.answering ? 1 : 0);
  const questionCount = Math.max(questionEntries.length, answerCount);

  let savedRecap: LiveInterviewRecap | undefined = opts?.savedRecap;
  if (!savedRecap && retentionMode !== "metadata-only") {
    const rollingText = st.rollingSummary
      ? [
          st.rollingSummary.sections.objective,
          st.rollingSummary.sections.establishedFacts.slice(0, 3).join("; "),
          st.rollingSummary.sections.nextSteps.slice(0, 2).join("; "),
        ]
          .filter(Boolean)
          .join(" — ")
      : undefined;
    savedRecap = {
      objective: snapshot.company
        ? `${snapshot.roleTitle} @ ${snapshot.company}`
        : snapshot.roleTitle,
      keyQuestions: questionEntries.slice(-10).map((q) => q.text.slice(0, 280)),
      suggestedTalkingPoints: st.previousAnswers
        .slice(0, 6)
        .map((a) => a.text.split(/\r?\n/)[0]?.trim() || "")
        .filter(Boolean)
        .slice(0, 6),
      followUpNotes: "",
      ...(rollingText ? { rollingSummary: rollingText } : {}),
      savedAt: Date.now(),
    };
  }

  let savedTranscript: LiveInterviewTranscriptSnippet[] | undefined;
  if (retentionMode === "full-transcript" && st.transcript.length > 0) {
    savedTranscript = st.transcript.slice(-80).map((t) => ({
      id: t.id,
      speaker: t.speaker === "you" ? "me" : "them",
      text: t.text.slice(0, 1_500),
      createdAt: t.ts,
    }));
  }

  const record = buildLiveInterviewSessionRecord(snapshot, {
    id: recordId,
    parentSessionId: opts?.parentSessionId,
    status: opts?.status ?? "active",
    retentionMode,
    selectedCvKind: opts?.selectedCvKind,
    selectedCvUpdatedAt: opts?.selectedCvUpdatedAt,
    questionCount,
    answerCount,
    savedRecap,
    savedTranscript,
  });

  useStore.getState().setActiveLiveSessionRecordId(record.id);
  try {
    return await window.keet.liveInterview.upsertSession(record);
  } catch {
    return null;
  }
}
