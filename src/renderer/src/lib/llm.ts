import type { LlmRequest, RollingSummaryRequest, RollingSummaryResult } from "@shared/types";

export interface AnswerHandlers {
  onToken: (delta: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

/**
 * Start a streaming LLM answer. Returns a cancel function that aborts the
 * request and detaches the listeners.
 */
export function requestAnswer(req: LlmRequest, h: AnswerHandlers): () => void {
  const offToken = window.keet.llm.onToken((t) => {
    if (t.requestId === req.requestId) h.onToken(t.delta);
  });
  const offEnd = window.keet.llm.onEnd((e) => {
    if (e.requestId !== req.requestId) return;
    offToken();
    offEnd();
    if (e.error) h.onError(e.error);
    else h.onDone();
  });
  window.keet.llm.start(req);
  return () => {
    window.keet.llm.cancel(req.requestId);
    offToken();
    offEnd();
  };
}

/** Requests a bounded, incremental session rolling summary from main-process LLM service. */
export function requestSummary(req: RollingSummaryRequest): Promise<RollingSummaryResult> {
  return window.keet.llm.summarize(req);
}
