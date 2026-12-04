import type { LlmRequest } from "@shared/types";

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
  const offToken = window.eave.llm.onToken((t) => {
    if (t.requestId === req.requestId) h.onToken(t.delta);
  });
  const offEnd = window.eave.llm.onEnd((e) => {
    if (e.requestId !== req.requestId) return;
    offToken();
    offEnd();
    if (e.error) h.onError(e.error);
    else h.onDone();
  });
  window.eave.llm.start(req);
  return () => {
    window.eave.llm.cancel(req.requestId);
    offToken();
    offEnd();
  };
}
