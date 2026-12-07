import type { OverlaySyncPayload } from "./ipc";

export function shouldAcceptOverlaySync(
  incoming: OverlaySyncPayload,
  lastAcceptedGeneration: number,
  expectedSessionId?: string | null,
): boolean {
  if (incoming.sessionGeneration === undefined) return true;
  if (expectedSessionId !== undefined && incoming.sessionId !== expectedSessionId) {
    return false;
  }
  return incoming.sessionGeneration >= lastAcceptedGeneration;
}
