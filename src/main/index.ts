import { app, BrowserWindow, session, desktopCapturer, globalShortcut } from "electron";
import { registerIpc } from "./ipc";
import {
  createControlWindow,
  createOverlayWindow,
  getControlWindow,
  showControlWindow,
  toggleClickThrough,
  toggleOverlay,
  togglePanicHide,
} from "./windows";
import { createTray, destroyTray } from "./tray";
import { IPC } from "@shared/ipc";
import { APP_ID, APP_NAME } from "@shared/branding";

function setupSession(): void {
  const ses = session.defaultSession;

  // Allow mic + screen/system-audio capture (the user still triggers it in-app).
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "media" || permission === "display-capture");
  });

  // When the renderer calls getDisplayMedia(), grant the primary screen as the
  // video source and the system's audio loopback as the audio source. On Windows
  // this yields true system audio; on macOS loopback is limited; on Linux Wayland
  // cancelling the portal returns no sources and must be handled without throwing.
  ses.setDisplayMediaRequestHandler((_request, callback) => {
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
  const bindings: [string, () => void][] = [
    ["CommandOrControl+\\", () => toggleOverlay()],
    ["CommandOrControl+Shift+C", () => toggleClickThrough()],
    ["CommandOrControl+Shift+H", () => togglePanicHide()],
    [
      "CommandOrControl+Return",
      () => {
        getControlWindow()?.webContents.send(IPC.hotkeyAnswer);
      },
    ],
  ];

  for (const [accel, handler] of bindings) {
    try {
      const ok = globalShortcut.register(accel, handler);
      if (!ok) {
        console.warn(`Global shortcut ${accel} could not be registered on this session.`);
      }
    } catch (err) {
      console.warn(`Global shortcut ${accel} registration failed:`, err);
    }
  }
}

function createWindows(): void {
  createControlWindow();
  createOverlayWindow(); // created hidden; shown when the user starts listening
}

function bootstrap(): void {
  setupSession();
  registerIpc();
  createWindows();
  createTray();
  registerShortcuts();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.setName(APP_NAME);
  if (process.platform === "win32") app.setAppUserModelId(APP_ID);

  app.on("second-instance", () => {
    showControlWindow();
  });

  app.whenReady().then(bootstrap);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindows();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    destroyTray();
  });
}
