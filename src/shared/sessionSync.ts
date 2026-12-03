import type { OverlaySyncPayload } from "./ipc";

export function shouldAcceptOverlaySync(
  incoming: OverlaySyncPayload,
  lastAcceptedGeneration: number,
): boolean {
  if (incoming.sessionGeneration === undefined) return true;
  return incoming.sessionGeneration >= lastAcceptedGeneration;
}
