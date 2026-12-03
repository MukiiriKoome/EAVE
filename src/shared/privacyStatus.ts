import type {
  OverlaySettings,
  PlatformInfo,
  PrivacyRuntimeStatus,
  PrivacyStatusCode,
  Settings,
  ShortcutRegistrationStatus,
  WindowPrivacyStatus,
} from "./types";

export const PRIVACY_SCHEMA_VERSION = 1;

/**
 * Safely migrates privacy defaults so supported platforms (Windows 10 2004+ / 11)
 * protect the main window by default for new installs or unconfigured settings files,
 * while strictly preserving any explicit existing user preference.
 */
export function migratePrivacySettings(
  raw: Partial<Settings> | null | undefined,
  merged: Settings,
  platformInfo: PlatformInfo,
): Settings {
  const next: Settings = {
    ...merged,
    overlay: { ...merged.overlay },
    privacySchemaVersion: PRIVACY_SCHEMA_VERSION,
  };

  if (!raw || typeof raw !== "object") {
    next.overlay.protectMainWindow = platformInfo.nativeContentProtection;
    next.overlay.protectMainWindowUserSet = false;
    return next;
  }

  const rawOverlay = raw.overlay as Partial<OverlaySettings> | undefined;
  if (rawOverlay?.protectMainWindowUserSet === true) {
    next.overlay.protectMainWindow = Boolean(rawOverlay.protectMainWindow);
    next.overlay.protectMainWindowUserSet = true;
  } else if (typeof rawOverlay?.protectMainWindow === "boolean") {
    // Preserve explicit preference even if protectMainWindowUserSet wasn't recorded previously.
    next.overlay.protectMainWindow = rawOverlay.protectMainWindow;
    next.overlay.protectMainWindowUserSet = false;
  } else {
    next.overlay.protectMainWindow = platformInfo.nativeContentProtection;
    next.overlay.protectMainWindowUserSet = false;
  }

  return next;
}

/**
 * Determines whether the overlay should span all virtual desktops/workspaces.
 * Only defaults to true when native capture exclusion is actually supported AND requested
 * so Linux/macOS workspace-isolation strategies are not undermined.
 */
export function shouldOverlaySpanAllWorkspaces(
  overlay: OverlaySettings,
  platformInfo: PlatformInfo,
): boolean {
  if (typeof overlay.visibleOnAllWorkspaces === "boolean") {
    return overlay.visibleOnAllWorkspaces;
  }
  return platformInfo.nativeContentProtection && overlay.contentProtection;
}

/** Ensures launching a second instance never overrides an active panic-hide state. */
export function decideSecondInstanceAction(
  panicHidden: boolean,
): "ignore-panic-hidden" | "show-control" {
  return panicHidden ? "ignore-panic-hidden" : "show-control";
}

/** Computes honest per-window privacy status (never equates requested API calls with verification). */
export function computeWindowPrivacyStatus(input: {
  role: "control" | "overlay";
  protectionRequested: boolean;
  visible: boolean;
  panicHidden: boolean;
  lastError: string | null;
  platform: PlatformInfo;
}): WindowPrivacyStatus {
  const { role, protectionRequested, visible, panicHidden, lastError, platform } = input;

  if (lastError) {
    return {
      role,
      protectionRequested,
      visible,
      status: "failed",
      label: "Protection failed",
      detail: lastError,
      lastError,
    };
  }

  if (!protectionRequested) {
    if (!visible && (panicHidden || (role === "control" && platform.captureProtection !== "supported"))) {
      return {
        role,
        protectionRequested,
        visible,
        status: "fallback-hidden",
        label: "Hidden (fallback)",
        detail: "Window is hidden (fallback only — not OS capture exclusion).",
      };
    }
    return {
      role,
      protectionRequested,
      visible,
      status: "disabled",
      label: "Disabled",
      detail: "Capture protection is disabled for this window.",
    };
  }

  if (platform.captureProtection === "supported") {
    return {
      role,
      protectionRequested,
      visible,
      status: "native-requested-unverified",
      label: "Requested (unverified)",
      detail:
        "OS capture exclusion (WDA_EXCLUDEFROMCAPTURE) was requested via Electron without error. Electron cannot independently verify enforcement; confirm once with your sharing app.",
    };
  }

  if (!visible && (panicHidden || role === "control")) {
    return {
      role,
      protectionRequested,
      visible,
      status: "fallback-hidden",
      label: "Hidden (fallback)",
      detail:
        "Window is hidden as a fallback. Native full-desktop capture exclusion is unavailable on this platform.",
    };
  }

  return {
    role,
    protectionRequested,
    visible,
    status: "unavailable",
    label: platform.captureProtection === "partial" ? "Partial (unverified)" : "Unavailable",
    detail: platform.captureDetail,
  };
}

/** Aggregates per-window and shortcut state into an honest top-level privacy status. */
export function computePrivacyRuntimeStatus(input: {
  platform: PlatformInfo;
  panicHidden: boolean;
  overlay: WindowPrivacyStatus;
  control: WindowPrivacyStatus;
  shortcuts: ShortcutRegistrationStatus[];
}): PrivacyRuntimeStatus {
  const { platform, panicHidden, overlay, control, shortcuts } = input;

  let overall: PrivacyStatusCode;
  let overallLabel: string;
  let overallDetail: string;

  if (overlay.status === "failed" || control.status === "failed") {
    overall = "failed";
    overallLabel = "Protection failed";
    overallDetail = overlay.lastError || control.lastError || platform.captureDetail;
  } else if (panicHidden) {
    overall = "fallback-hidden";
    overallLabel = "All windows hidden (fallback)";
    overallDetail =
      "Both Eave windows are hidden while audio continues in the background. Hiding removes windows locally and is distinct from OS capture exclusion.";
  } else if (platform.captureProtection === "supported") {
    if (overlay.protectionRequested && control.protectionRequested) {
      overall = "native-requested-unverified";
      overallLabel = "OS exclusion requested (unverified)";
      overallDetail =
        "Eave requested Windows WDA_EXCLUDEFROMCAPTURE for both windows via Electron. Electron cannot verify enforcement; test once with your meeting or recording app.";
    } else if (overlay.protectionRequested || control.protectionRequested) {
      overall = "native-requested-unverified";
      overallLabel = "Partial — one window unprotected";
      overallDetail =
        "Only one Eave window has OS capture exclusion requested. Enable protection for both windows to avoid leaking transcripts or answers during full-desktop shares.";
    } else {
      overall = "disabled";
      overallLabel = "Protection disabled";
      overallDetail =
        "OS capture exclusion is turned off for both Eave windows. Enable it above or use single-window sharing.";
    }
  } else if (!overlay.protectionRequested && !control.protectionRequested) {
    overall = "disabled";
    overallLabel = "Protection disabled";
    overallDetail = platform.captureDetail;
  } else {
    overall = "unavailable";
    overallLabel =
      platform.captureProtection === "partial"
        ? "Partial — app-dependent (unverified)"
        : "Unavailable on full desktop";
    overallDetail = platform.captureDetail;
  }

  return {
    overall,
    overallLabel,
    overallDetail,
    panicHidden,
    platform,
    overlay,
    control,
    shortcuts,
  };
}
