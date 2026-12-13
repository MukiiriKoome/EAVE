import type { OverlaySyncPayload } from "./ipc";

export function shouldAcceptOverlaySync(
  incoming: OverlaySyncPayload,
  lastAcceptedGeneration: number,
  expectedSessionId?: string | null,
): boolean {
  if (incoming.sessionGeneration === undefined) return true;
  if (incoming.sessionGeneration > lastAcceptedGeneration) return true;
  if (incoming.sessionGeneration < lastAcceptedGeneration) return false;
  // Equal generation: accept if no session bound yet, matching session, or explicit end transition
  if (expectedSessionId != null && incoming.sessionId !== expectedSessionId) {
    return incoming.sessionState === "ended";
  }
  return true;
}
