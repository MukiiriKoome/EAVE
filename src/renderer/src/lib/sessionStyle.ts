import type { SessionLifecycleState } from "@shared/types";

/**
 * Session lifecycle states (from shared/types.ts)
 * 'idle' | 'starting' | 'active' | 'stopping' | 'ended'
 */

/**
 * Returns styling classes for session state pill/badge
 */
export function getSessionStateStyle(
  sessionState: SessionLifecycleState,
  listening: boolean,
): {
  bg: string;
  text: string;
  dotBg: string;
  dotAnimation?: string;
} {
  if (sessionState === "active") {
    if (listening) {
      return {
        bg: "bg-state-success-soft",
        text: "text-state-success",
        dotBg: "bg-state-success",
        dotAnimation: "animate-pulse-soft",
      };
    }
    return {
      bg: "bg-accent-tint",
      text: "text-accent-text",
      dotBg: "bg-accent-text",
    };
  }
  return {
    bg: "bg-bg-subtle",
    text: "text-ink-secondary",
    dotBg: "bg-ink-muted",
  };
}

/**
 * Returns human-readable label for session state
 */
export function getSessionStateLabel(
  sessionState: SessionLifecycleState,
  listening: boolean,
): string {
  if (sessionState === "active") {
    return listening ? "Listening" : "Active";
  }
  if (sessionState === "starting") return "Starting…";
  if (sessionState === "stopping") return "Ending…";
  if (sessionState === "ended") return "Ended";
  return "Idle";
}

/**
 * Returns styling for transcription state
 */
export function getTranscriptionStyle(tone: "accent" | "success"): {
  bg: string;
  text: string;
  dotBg: string;
  dotAnimation?: string;
} {
  if (tone === "accent") {
    return {
      bg: "bg-accent-tint",
      text: "text-accent-text",
      dotBg: "bg-accent-text",
      dotAnimation: "animate-pulse-soft",
    };
  }
  return {
    bg: "bg-state-success-soft",
    text: "text-state-success",
    dotBg: "bg-state-success",
  };
}

/**
 * Returns styling for AI readiness indicator
 */
export function getReadinessStyle(ready: boolean): {
  bg: string;
  text: string;
  dotBg: string;
} {
  if (ready) {
    return {
      bg: "bg-state-success-soft",
      text: "text-state-success",
      dotBg: "bg-state-success",
    };
  }
  return {
    bg: "bg-state-warning-soft",
    text: "text-state-warning",
    dotBg: "bg-state-warning",
  };
}

/**
 * Returns styling for rolling summary status
 */
export function getRollingSummaryStyle(): {
  bg: string;
  text: string;
} {
  return {
    bg: "bg-bg-subtle",
    text: "text-ink-muted",
  };
}