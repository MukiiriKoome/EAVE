import {
  app,
  BrowserWindow,
  session,
  desktopCapturer,
  globalShortcut,
  powerMonitor,
} from "electron";
import { abortAllActiveLlmStreams, registerIpc } from "./ipc";
import { recoverActiveSessionsInStore } from "./careerStore";
import {
  createControlWindow,
  createOverlayWindow,
  flushOverlayBoundsPersistence,
  getControlWindow,
  handleSecondInstance,
  markAppQuitting,
  reapplyAllProtection,
  setShortcutStatuses,
  toggleClickThrough,
  toggleOverlay,
  togglePanicHide,
} from "./windows";
import { getAppIconImage, getAppIconPath } from "./appIcon";
import { createTray, destroyTray } from "./tray";
import { safeSendToWebContents } from "./safeIpc";
import { IPC } from "@shared/ipc";
import { buildContentSecurityPolicy } from "@shared/ipcValidation";
import { APP_ID, APP_NAME } from "@shared/branding";
import type { GlobalShortcutId, ShortcutRegistrationStatus } from "@shared/types";

function setupSession(): void {
  const ses = session.defaultSession;
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const isDev = Boolean(devUrl);
  let devOrigin = "";
  if (devUrl) {
    try {
      devOrigin = new URL(devUrl).origin;
    } catch {
      devOrigin = "";
    }
  }
  const csp = buildContentSecurityPolicy(isDev, devOrigin || undefined);

  ses.webRequest.onHeadersReceived((details, callback) => {
    const isAppDocument =
      (details.resourceType === "mainFrame" || details.resourceType === "subFrame") &&
      (details.url.startsWith("file://") || (devOrigin ? details.url.startsWith(devOrigin) : false));

    if (!isAppDocument) {
      callback({ cancel: false });
      return;
    }

    const headers: Record<string, string | string[]> = {};
    if (details.responseHeaders) {
      for (const [key, val] of Object.entries(details.responseHeaders)) {
        if (key.toLowerCase() !== "content-security-policy") {
          headers[key] = val;
        }
      }
    }
    headers["Content-Security-Policy"] = [csp];
    callback({ responseHeaders: headers });
  });

  const isControlWebContents = (wc: Electron.WebContents | null | undefined): boolean => {
    const control = getControlWindow();
    return Boolean(wc && control && !control.isDestroyed() && wc.id === control.webContents.id);
  };

  // Allow mic + screen/system-audio capture ONLY for Eave's control window (never overlay).
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(
      isControlWebContents(wc) && (permission === "media" || permission === "display-capture"),
    );
  });

  ses.setPermissionCheckHandler((wc, permission) => {
    return (
      isControlWebContents(wc) &&
      (permission === "media" || (permission as string) === "display-capture")
    );
  });

  // When the control renderer calls getDisplayMedia(), grant the primary screen as the
  // video source and the system's audio loopback as the audio source. On Windows
  // this yields true system audio; on macOS loopback is limited; on Linux Wayland
  // cancelling the portal returns no sources and must be handled without throwing.
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const control = getControlWindow();
    const isTrustedFrame = Boolean(
      control &&
        !control.isDestroyed() &&
        request.frame &&
        request.frame === control.webContents.mainFrame,
    );
    if (!isTrustedFrame) {
      try {
        callback({});
      } catch {
        // Ignore synchronous rejection when declining display capture.
      }
      return;
    }

    desktopCapturer
      .getSources({ types: ["screen"] })
      .then((sources) => {
        try {
          if (sources.length === 0) callback({});
          else callback({ video: sources[0], audio: "loopback" });
        } catch {
          // Electron throws synchronously if video was requested and no stream is granted.
        }
      })
      .catch(() => {
        try {
          callback({});
        } catch {
          // Ignore synchronous rejection when declining display capture.
        }
      });
  });
}

function registerShortcuts(): void {
  const bindings: {
    id: GlobalShortcutId;
    accelerator: string;
    label: string;
    handler: () => void;
  }[] = [
    {
      id: "toggleOverlay",
      accelerator: "CommandOrControl+\\",
      label: "Toggle floating assistant",
      handler: () => toggleOverlay(),
    },
    {
      id: "toggleClickThrough",
      accelerator: "CommandOrControl+Shift+C",
      label: "Toggle click-through",
      handler: () => toggleClickThrough(),
    },
    {
      id: "panicHide",
      accelerator: "CommandOrControl+Shift+H",
      label: "Hide / restore all windows",
      handler: () => togglePanicHide(),
    },
    {
      id: "answerNow",
      accelerator: "CommandOrControl+Return",
      label: "Answer now",
      handler: () => {
        safeSendToWebContents(getControlWindow()?.webContents, IPC.hotkeyAnswer);
      },
    },
  ];

  const statuses: ShortcutRegistrationStatus[] = [];
  for (const b of bindings) {
    try {
      const ok = globalShortcut.register(b.accelerator, b.handler);
      if (!ok) {
        console.warn(`Global shortcut ${b.accelerator} could not be registered on this session.`);
      }
      statuses.push({
        id: b.id,
        accelerator: b.accelerator,
        label: b.label,
        registered: ok,
        error: ok ? undefined : "Not available on this display session (use tray or in-app controls).",
      });
    } catch (err) {
      console.warn(`Global shortcut ${b.accelerator} registration failed:`, err);
      statuses.push({
        id: b.id,
        accelerator: b.accelerator,
        label: b.label,
        registered: false,
        error: "Shortcut registration failed (use tray or in-app controls).",
      });
    }
  }
  setShortcutStatuses(statuses);
}

function createWindows(): void {
  createControlWindow();
  createOverlayWindow(); // created hidden; shown when the user starts listening
}

const onPowerResumeOrUnlock = (): void => {
  reapplyAllProtection();
};

function bootstrap(): void {
  const iconPath = getAppIconPath();
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    copyright: "MIT License",
    ...(iconPath ? { iconPath } : {}),
  });
  if (!app.isPackaged && process.platform === "darwin") {
    const dockIcon = getAppIconImage();
    if (dockIcon) app.dock?.setIcon(dockIcon);
  }
  setupSession();
  registerIpc();
  createWindows();
  createTray();
  registerShortcuts();
  powerMonitor.on("resume", onPowerResumeOrUnlock);
  powerMonitor.on("unlock-screen", onPowerResumeOrUnlock);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.setName(APP_NAME);
  if (process.platform === "win32") app.setAppUserModelId(APP_ID);
  if (process.platform === "linux" && !process.env.CHROME_DESKTOP) {
    process.env.CHROME_DESKTOP = "eave.desktop";
  }

  app.on("second-instance", () => {
    handleSecondInstance();
  });

  app.whenReady().then(bootstrap);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindows();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", () => {
    markAppQuitting();
  });

  app.on("will-quit", () => {
    try {
      recoverActiveSessionsInStore();
    } catch {
      // Best-effort interrupted-session persistence on quit.
    }
    flushOverlayBoundsPersistence();
    abortAllActiveLlmStreams();
    powerMonitor.removeListener("resume", onPowerResumeOrUnlock);
    powerMonitor.removeListener("unlock-screen", onPowerResumeOrUnlock);
    globalShortcut.unregisterAll();
    destroyTray();
  });
}
