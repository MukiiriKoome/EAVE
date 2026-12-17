import type {
  LiveContextDeliveryStatus,
  LlmErrorCategory,
  LlmRequest,
  RollingSummaryRequest,
  RollingSummaryResult,
} from "@shared/types";

export interface AnswerHandlers {
  onToken: (delta: string) => void;
  onDone: (meta?: { contextStatus?: LiveContextDeliveryStatus }) => void;
  onError: (message: string, meta?: { errorCategory?: LlmErrorCategory }) => void;
  onCancel?: () => void;
}

/**
 * Start a streaming LLM answer. Returns a cancel function that aborts the
 * request and detaches the listeners.
 */
export function requestAnswer(req: LlmRequest, h: AnswerHandlers): () => void {
  const offToken = window.eave.llm.onToken((t) => {
    if (t.requestId === req.requestId) h.onToken(t.delta);
  });
  const offEnd = window.eave.llm.onEnd((e) => {
    if (e.requestId !== req.requestId) return;
    offToken();
    offEnd();
    if (e.cancelled) {
      h.onCancel?.();
    } else if (e.error) {
      h.onError(e.error, e.errorCategory ? { errorCategory: e.errorCategory } : undefined);
    } else {
      h.onDone(e.contextStatus ? { contextStatus: e.contextStatus } : undefined);
    }
  });
  window.eave.llm.start(req);
  return () => {
    window.eave.llm.cancel(req.requestId);
    offToken();
    offEnd();
  };
}

/** Requests a bounded, incremental session rolling summary from main-process LLM service. */
export function requestSummary(req: RollingSummaryRequest): Promise<RollingSummaryResult> {
  return window.eave.llm.summarize(req);
}
