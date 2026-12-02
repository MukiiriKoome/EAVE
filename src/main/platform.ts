import os from "node:os";
import type { PlatformInfo } from "@shared/types";

export interface PlatformProbeInput {
  platform: string;
  release: string;
  env: Record<string, string | undefined>;
}

/**
 * Pure, testable platform capture-exclusion capability detector.
 * Never marks macOS ScreenCaptureKit or Linux full-desktop sharing as fully protected.
 */
export function detectPlatformCapabilities(input: PlatformProbeInput): PlatformInfo {
  const { platform, release, env } = input;

  if (platform === "win32") {
    const build = parseWindowsBuild(release);
    if (build >= 19041) {
      return {
        platform,
        sessionType: "dwm",
        desktopEnv: "windows",
        captureProtection: "supported",
        captureSummary: "Supported on Windows 10 (2004+) & Windows 11",
        captureDetail:
          "Uses Windows WDA_EXCLUDEFROMCAPTURE so protected Eave windows remain visible to you while omitted from full-desktop shares and recordings. Always verify once with your meeting app before a live call.",
        nativeContentProtection: true,
      };
    }
    return {
      platform,
      sessionType: "dwm",
      desktopEnv: "windows",
      captureProtection: "partial",
      captureSummary: "Partial on older Windows builds",
      captureDetail:
        "Windows builds earlier than 10 2004 (19041) replace protected windows with a solid black rectangle instead of hiding them cleanly. Update Windows or share a single application window.",
      nativeContentProtection: false,
    };
  }

  if (platform === "darwin") {
    return {
      platform,
      sessionType: "quartz",
      desktopEnv: "macos",
      captureProtection: "partial",
      captureSummary: "Partial on macOS (app-dependent)",
      captureDetail:
        "Eave applies NSWindowSharingNone, which blocks legacy screenshots, but modern ScreenCaptureKit apps (Chrome, Zoom, OBS) on macOS 14+ can still capture it during full-desktop sharing. Share a single window or verify with a self-call.",
      nativeContentProtection: false,
    };
  }

  if (platform === "linux") {
    const sessionType = detectLinuxSessionType(env);
    const desktopEnv = detectLinuxDesktop(env);
    const sessionLabel =
      sessionType === "wayland" ? "Wayland" : sessionType === "x11" ? "X11" : "Linux";

    if (desktopEnv === "kde") {
      return {
        platform,
        sessionType,
        desktopEnv,
        captureProtection: "unsupported",
        captureSummary: `Not supported automatically on Linux (KDE ${sessionLabel})`,
        captureDetail:
          "Electron cannot exclude windows from full-desktop capture on Linux. In KDE System Settings → Window Management → Window Rules, add an “Exclude from screencast” rule for Eave, or share a single window instead of your entire screen.",
        nativeContentProtection: false,
      };
    }

    if (desktopEnv === "hyprland") {
      return {
        platform,
        sessionType,
        desktopEnv,
        captureProtection: "unsupported",
        captureSummary: "Not supported automatically on Linux (Hyprland)",
        captureDetail:
          "Electron cannot exclude windows from full-desktop capture on Linux. Add a Hyprland noscreenshare window rule for Eave, or share a single application window instead of your entire display.",
        nativeContentProtection: false,
      };
    }

    if (desktopEnv === "gnome") {
      return {
        platform,
        sessionType,
        desktopEnv,
        captureProtection: "unsupported",
        captureSummary: `Not supported for full-desktop share on Linux (GNOME ${sessionLabel})`,
        captureDetail:
          "Linux GNOME/Mutter does not allow Electron apps to hide from full-monitor PipeWire capture. Share a single application window or browser tab instead, or press Ctrl+Shift+H to hide Eave windows.",
        nativeContentProtection: false,
      };
    }

    return {
      platform,
      sessionType,
      desktopEnv: desktopEnv || "linux",
      captureProtection: "unsupported",
      captureSummary: `Not supported for full-desktop share on Linux (${sessionLabel})`,
      captureDetail:
        "Electron's capture exclusion has no effect on Linux. Share a single application window or browser tab rather than your entire desktop, or press Ctrl+Shift+H to hide Eave windows.",
      nativeContentProtection: false,
    };
  }

  return {
    platform,
    sessionType: "unknown",
    desktopEnv: "",
    captureProtection: "unsupported",
    captureSummary: "Capture exclusion unavailable on this platform",
    captureDetail:
      "Share a single application window rather than your entire screen, or press Ctrl/Cmd+Shift+H to hide Eave windows.",
    nativeContentProtection: false,
  };
}

export function getPlatformInfo(): PlatformInfo {
  return detectPlatformCapabilities({
    platform: process.platform,
    release: os.release(),
    env: process.env,
  });
}

function parseWindowsBuild(release: string): number {
  const parts = release.split(".");
  const build = Number.parseInt(parts[2] ?? "0", 10);
  return Number.isFinite(build) ? build : 0;
}

function detectLinuxSessionType(env: Record<string, string | undefined>): string {
  const explicit = (env.XDG_SESSION_TYPE || "").toLowerCase();
  if (explicit === "wayland" || explicit === "x11") return explicit;
  if (env.WAYLAND_DISPLAY) return "wayland";
  if (env.DISPLAY) return "x11";
  return "unknown";
}

function detectLinuxDesktop(env: Record<string, string | undefined>): string {
  const raw = `${env.XDG_CURRENT_DESKTOP || ""} ${env.DESKTOP_SESSION || ""}`.toLowerCase();
  if (raw.includes("hyprland")) return "hyprland";
  if (raw.includes("kde") || raw.includes("plasma")) return "kde";
  if (raw.includes("gnome") || raw.includes("ubuntu")) return "gnome";
  if (raw.includes("sway")) return "sway";
  if (raw.includes("xfce")) return "xfce";
  if (raw.includes("cinnamon")) return "cinnamon";
  if (raw.includes("cosmic")) return "cosmic";
  return "";
}
