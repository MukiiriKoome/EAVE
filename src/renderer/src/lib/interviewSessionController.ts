import type { InterviewConfig, InterviewSession } from "@shared/interview";
import type { CareerProfileUnion } from "@shared/career";
import { useStore } from "../store";
import { feedback } from "./feedbackService";
import { ttsController } from "./ttsController";

let activeRequestId = "";

function makeReqId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Starts a unified Interview Mode session from a saved config or inline setup,
 * loading the resulting session into Conversations (`activeInterviewSession`) without losing
 * lineage or leaking into LivePanel copilot answer generation.
 */
export async function launchInterviewSession(opts: {
  configId?: string;
  inlineConfig?: Partial<InterviewConfig>;
  userConfirmedExternalSend?: boolean;
  onStarted?: (session: InterviewSession, career?: CareerProfileUnion) => void;
}): Promise<boolean> {
  const st = useStore.getState();
  if (st.interviewBusy) return false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("eave:pause-live-audio"));
  }

  const requestId = makeReqId("istart");
  const sessionGeneration = st.sessionGeneration;
  activeRequestId = requestId;
  st.setInterviewBusy(true);
  st.setInterviewError(null);
  st.setInterviewConsentRequired(false);

  try {
    const convId = `conv-${Date.now().toString(36)}`;
    const res = await window.keet.interview.start({
      requestId,
      ...(opts.configId ? { configId: opts.configId } : {}),
      ...(opts.inlineConfig ? { inlineConfig: opts.inlineConfig } : {}),
      conversationId: convId,
      sessionGeneration,
      ...(opts.userConfirmedExternalSend ? { userConfirmedExternalSend: true } : {}),
    });

    if (activeRequestId !== requestId || useStore.getState().sessionGeneration !== sessionGeneration) {
      return false;
    }

    if (!res.ok || !res.session) {
      if (res.errorCode === "stale-session") {
        const msg = res.message || "Interview session expired. Please try starting again.";
        useStore.getState().setInterviewError(msg);
        feedback.toast(msg, { tone: "warning" });
        return false;
      }
      if (res.errorCode === "consent-required") {
        useStore.getState().setInterviewConsentRequired(true);
      }
      const msg = res.message || "Could not start practice interview.";
      useStore.getState().setInterviewError(msg);
      feedback.toast(msg, { tone: res.errorCode === "consent-required" ? "warning" : "error" });
      return false;
    }

    useStore.getState().setActiveInterviewSession(res.session);
    useStore.getState().setSessionContext({
      focus: `Practice interview: ${res.session.roleTitle || "Role"}${res.session.company ? ` @ ${res.session.company}` : ""}`,
      instructions: "",
      sourceCvVersionId: res.session.selectedCvVersionId,
      sourceCvName: res.session.selectedCvName,
      sourcePrepId: res.session.prepPackId ?? "",
    });
    opts.onStarted?.(res.session, res.career);
    feedback.success("Practice interview started", "interview:started");
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to start interview session.";
    useStore.getState().setInterviewError(msg);
    feedback.error(msg, "interview:start-failed");
    return false;
  } finally {
    if (activeRequestId === requestId) {
      activeRequestId = "";
      useStore.getState().setInterviewBusy(false);
    }
  }
}

export async function submitCandidateInterviewResponse(opts: {
  answerText: string;
  inputSource?: "manual" | "voice";
  submissionKey?: string;
  userConfirmedExternalSend?: boolean;
}): Promise<boolean> {
  const st = useStore.getState();
  const session = st.activeInterviewSession;
  if (!session || st.interviewBusy) return false;
  const clean = opts.answerText.trim();
  if (!clean || !session.currentQuestionId) return false;

  const requestId = makeReqId("isub");
  const sessionGeneration = st.sessionGeneration;
  const submissionKey =
    opts.submissionKey || `${session.id}:${session.currentQuestionId}:${Date.now()}`;
  activeRequestId = requestId;
  st.setInterviewBusy(true);
  st.setInterviewError(null);
  st.setInterviewConsentRequired(false);

  try {
    const res = await window.keet.interview.submitAnswer({
      requestId,
      sessionId: session.id,
      answerText: clean,
      submissionKey,
      inputSource: opts.inputSource ?? "manual",
      sessionGeneration,
      ...(opts.userConfirmedExternalSend ? { userConfirmedExternalSend: true } : {}),
    });

    if (activeRequestId !== requestId || useStore.getState().sessionGeneration !== sessionGeneration) {
      return false;
    }

    if (res.errorCode === "stale-session") {
      const msg = res.message || "Your interview session changed. Resume from Interview Prep or retry.";
      useStore.getState().setInterviewError(msg);
      feedback.toast(msg, { tone: "warning" });
      return false;
    }

    if (res.session) {
      useStore.getState().setActiveInterviewSession(res.session);
    }

    if (!res.ok) {
      if (res.errorCode === "consent-required") {
        useStore.getState().setInterviewConsentRequired(true);
      }
      const msg = res.message || "Could not evaluate answer cleanly. Retry without retyping.";
      useStore.getState().setInterviewError(msg);
      feedback.toast(msg, { tone: "error" });
      return false;
    }

    if (res.session?.status === "completed") {
      feedback.success("Interview completed — assessment saved to Interview Prep", "interview:completed");
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to submit interview response.";
    useStore.getState().setInterviewError(msg);
    feedback.error(msg, "interview:submit-failed");
    return false;
  } finally {
    if (activeRequestId === requestId) {
      activeRequestId = "";
      useStore.getState().setInterviewBusy(false);
    }
  }
}

export async function retryFailedInterviewResponse(opts?: {
  approveExternal?: boolean;
}): Promise<boolean> {
  const session = useStore.getState().activeInterviewSession;
  const failed = session?.lastFailedSubmission;
  if (!session || !failed) return false;
  const existingAnswer = session.answers.find((a) => a.id === failed.answerId);
  return submitCandidateInterviewResponse({
    answerText: failed.answerText,
    submissionKey: existingAnswer?.submissionKey || `${session.id}:${failed.questionId}:retry-${failed.answerId}`,
    inputSource: existingAnswer?.inputSource ?? "manual",
    ...(opts?.approveExternal ? { userConfirmedExternalSend: true } : {}),
  });
}

export async function pauseActiveInterview(): Promise<void> {
  ttsController.stop();
  const st = useStore.getState();
  const session = st.activeInterviewSession;
  if (!session || session.status !== "active") return;
  const sessionGeneration = st.sessionGeneration;
  try {
    const res = await window.keet.interview.pause({
      sessionId: session.id,
      sessionGeneration,
    });
    if (useStore.getState().sessionGeneration !== sessionGeneration) return;
    if (res.ok && res.session) {
      useStore.getState().setActiveInterviewSession(res.session);
      feedback.info("Practice interview paused (progress preserved)", "interview:paused");
    } else if (res.errorCode === "stale-session" && res.message) {
      feedback.toast(res.message, { tone: "warning" });
    }
  } catch (err) {
    feedback.error(err instanceof Error ? err.message : "Could not pause interview.", "interview:pause-failed");
  }
}

export async function resumeActiveInterview(sessionId?: string): Promise<boolean> {
  const st = useStore.getState();
  const id = sessionId ?? st.activeInterviewSession?.id;
  if (!id || st.interviewBusy) return false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("eave:pause-live-audio"));
  }
  const sessionGeneration = st.sessionGeneration;
  st.setInterviewBusy(true);
  try {
    const res = await window.keet.interview.resume({
      sessionId: id,
      sessionGeneration,
    });
    if (useStore.getState().sessionGeneration !== sessionGeneration) return false;
    if (res.ok && res.session) {
      useStore.getState().setActiveInterviewSession(res.session);
      useStore.getState().setSessionContext({
        focus: `Practice interview: ${res.session.roleTitle || "Role"}${res.session.company ? ` @ ${res.session.company}` : ""}`,
        instructions: "",
        sourceCvVersionId: res.session.selectedCvVersionId,
        sourceCvName: res.session.selectedCvName,
        sourcePrepId: res.session.prepPackId ?? "",
      });
      feedback.info("Practice interview resumed", "interview:resumed");
      return true;
    }
    if (res.errorCode === "stale-session" && res.message) {
      feedback.toast(res.message, { tone: "warning" });
    }
  } catch (err) {
    feedback.error(err instanceof Error ? err.message : "Could not resume interview.", "interview:resume-failed");
  } finally {
    useStore.getState().setInterviewBusy(false);
  }
  return false;
}

export async function endActiveInterview(): Promise<void> {
  ttsController.stop();
  const st = useStore.getState();
  const session = st.activeInterviewSession;
  if (!session || st.interviewBusy) return;

  const requestId = makeReqId("iend");
  const sessionGeneration = st.sessionGeneration;
  activeRequestId = requestId;
  st.setInterviewBusy(true);
  st.setInterviewError(null);

  try {
    const res = await window.keet.interview.end({
      requestId,
      sessionId: session.id,
      sessionGeneration,
    });
    if (activeRequestId !== requestId || useStore.getState().sessionGeneration !== sessionGeneration) {
      return;
    }
    if (res.errorCode === "stale-session") {
      const msg = res.message || "Interview session expired before finalizing.";
      useStore.getState().setInterviewError(msg);
      feedback.toast(msg, { tone: "warning" });
      return;
    }
    if (res.session) {
      useStore.getState().setActiveInterviewSession(res.session);
    }
    if (res.ok) {
      feedback.success("Interview finished & report saved to Interview Prep", "interview:ended");
    } else if (res.message) {
      useStore.getState().setInterviewError(res.message);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not finalize interview.";
    useStore.getState().setInterviewError(msg);
  } finally {
    if (activeRequestId === requestId) {
      activeRequestId = "";
      useStore.getState().setInterviewBusy(false);
    }
  }
}

export function cancelInFlightInterviewRequest(): void {
  if (!activeRequestId) return;
  window.keet.interview.cancel(activeRequestId);
  activeRequestId = "";
  useStore.getState().setInterviewBusy(false);
}

export function exitInterviewMode(): void {
  ttsController.stop();
  useStore.getState().setActiveInterviewSession(null);
  useStore.getState().setInterviewError(null);
  useStore.getState().setInterviewConsentRequired(false);
  useStore.getState().setSessionContext({
    focus: "",
    instructions: "",
    sourceCvVersionId: "",
    sourceCvName: "",
    sourcePrepId: "",
  });
}
