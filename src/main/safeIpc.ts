/**
 * Structural subset of Electron WebContents used so main-process IPC send guards
 * remain testable in Node without importing `"electron"` at runtime.
 */
export interface SafeWebContentsLike {
  isDestroyed(): boolean;
  isCrashed?: () => boolean;
  mainFrame?: unknown;
  send(channel: string, ...args: unknown[]): void;
}

/**
 * Safely sends an IPC event to a WebContents instance, returning `false` without
 * throwing if the target is missing, destroyed, crashed, or has a disposed mainFrame.
 */
export function safeSendToWebContents(
  wc: SafeWebContentsLike | null | undefined,
  channel: string,
  ...args: unknown[]
): boolean {
  if (!wc) return false;
  try {
    if (wc.isDestroyed()) return false;
    if (typeof wc.isCrashed === "function" && wc.isCrashed()) return false;
    if ("mainFrame" in wc && !wc.mainFrame) return false;
    wc.send(channel, ...args);
    return true;
  } catch {
    return false;
  }
}
