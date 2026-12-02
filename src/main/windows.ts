import { app, BrowserWindow, screen, shell } from "electron";
import { join } from "node:path";
import { getSettings, saveSettings } from "./settings";
import { APP_NAME } from "@shared/branding";
import { IPC, type AppWindowEvent } from "@shared/ipc";

let controlWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let panicHidden = false;
let wasOverlayVisibleBeforePanic = false;
let wasControlVisibleBeforePanic = true;
let dragAnchor: { dx: number; dy: number; width: number; height: number } | null = null;

const preload = join(__dirname, "../preload/index.js");
const isDev = !!process.env.ELECTRON_RENDERER_URL;

function loadRoute(win: BrowserWindow, htmlFile: string): void {
  if (isDev) {
    win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${htmlFile}`);
  } else {
    win.loadFile(join(__dirname, `../renderer/${htmlFile}`));
  }
}

export function getControlWindow(): BrowserWindow | null {
  return controlWindow;
}

export function getOverlayWindow(): BrowserWindow | null {
  return overlayWindow;
}

function reapplyOverlayProtection(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    overlayWindow.setContentProtection(getSettings().overlay.contentProtection);
  } catch (err) {
    console.warn("Failed to apply overlay content protection:", err);
  }
}

function reapplyMainProtection(): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  try {
    controlWindow.setContentProtection(getSettings().overlay.protectMainWindow);
  } catch (err) {
    console.warn("Failed to apply main-window content protection:", err);
  }
}

export function createControlWindow(): BrowserWindow {
  controlWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 760,
    minHeight: 540,
    title: APP_NAME,
    backgroundColor: "#101218",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: false,
      // Keep audio capture, VAD, and local Whisper running smoothly when the user
      // chooses to hide or minimize the main window during a live call.
      backgroundThrottling: false,
    },
  });

  // Apply optional main-window capture protection BEFORE first show, and re-assert on lifecycle/display changes.
  reapplyMainProtection();
  const onMainDisplayChanged = (): void => reapplyMainProtection();
  controlWindow.on("show", reapplyMainProtection);
  controlWindow.on("restore", reapplyMainProtection);
  screen.on("display-metrics-changed", onMainDisplayChanged);

  controlWindow.once("ready-to-show", () => {
    reapplyMainProtection();
    controlWindow?.show();
  });

  controlWindow.on("closed", () => {
    screen.removeListener("display-metrics-changed", onMainDisplayChanged);
    controlWindow = null;
    // Close the hidden overlay too so closing the main window doesn't leave a zombie process.
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.close();
    }
  });

  // Open target=_blank / window.open links in the OS browser, never in-app.
  controlWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  loadRoute(controlWindow, "control.html");
  return controlWindow;
}

export function createOverlayWindow(): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 420;
  const height = 500;

  const settings = getSettings();

  // On Linux X11/Wayland, focusable:false blocks window-manager move/resize grabs on
  // frameless transparent windows, so keep the overlay focusable on Linux.
  const canUseNonFocusable = process.platform !== "linux";

  overlayWindow = new BrowserWindow({
    width,
    height,
    minWidth: 320,
    minHeight: 240,
    x: workArea.x + workArea.width - width - 24,
    y: workArea.y + 24,
    frame: false,
    transparent: true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    focusable: canUseNonFocusable ? !settings.overlay.neverStealFocus : true,
    type:
      process.platform === "darwin"
        ? "panel"
        : process.platform === "win32"
          ? "toolbar"
          : undefined,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: false,
    },
  });

  overlayWindow.setAlwaysOnTop(true, "screen-saver");
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Apply content protection BEFORE the window ever becomes visible.
  overlayWindow.setContentProtection(settings.overlay.contentProtection);
  applyClickThrough(settings.overlay.clickThrough);
  applyHideFromDock(settings.overlay.hideFromDock);

  // Re-assert protection on lifecycle and display topology changes.
  const onDisplayChanged = (): void => reapplyOverlayProtection();
  overlayWindow.on("ready-to-show", reapplyOverlayProtection);
  overlayWindow.on("show", reapplyOverlayProtection);
  overlayWindow.on("restore", reapplyOverlayProtection);
  overlayWindow.on("hide", () => {
    dragAnchor = null;
  });
  screen.on("display-metrics-changed", onDisplayChanged);

  overlayWindow.on("closed", () => {
    screen.removeListener("display-metrics-changed", onDisplayChanged);
    dragAnchor = null;
    overlayWindow = null;
  });

  loadRoute(overlayWindow, "overlay.html");
  return overlayWindow;
}

/** Ensures the overlay exists (recreating it cleanly with protection if previously closed). */
export function ensureOverlayWindow(): BrowserWindow {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    return createOverlayWindow();
  }
  return overlayWindow;
}

export function applyClickThrough(enabled: boolean): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  if (enabled) {
    overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    overlayWindow.setIgnoreMouseEvents(false);
  }
}

export function toggleClickThrough(): boolean {
  const next = !getSettings().overlay.clickThrough;
  saveSettings({ overlay: { clickThrough: next } });
  applyClickThrough(next);
  return next;
}

export function setOverlayContentProtection(enabled: boolean): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    overlayWindow.setContentProtection(enabled);
  } catch (err) {
    console.warn("Failed to set overlay content protection:", err);
  }
}

export function setMainWindowContentProtection(enabled: boolean): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  try {
    controlWindow.setContentProtection(enabled);
  } catch (err) {
    console.warn("Failed to set main-window content protection:", err);
  }
}

export function setOverlayFocusable(focusable: boolean): void {
  if (process.platform === "linux") return;
  overlayWindow?.setFocusable(focusable);
}

export function beginOverlayDrag(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const bounds = overlayWindow.getBounds();
  dragAnchor = {
    dx: cursor.x - bounds.x,
    dy: cursor.y - bounds.y,
    width: bounds.width,
    height: bounds.height,
  };
}

export function moveOverlayDrag(): void {
  if (!overlayWindow || overlayWindow.isDestroyed() || !dragAnchor) return;
  const cursor = screen.getCursorScreenPoint();
  overlayWindow.setBounds({
    x: Math.round(cursor.x - dragAnchor.dx),
    y: Math.round(cursor.y - dragAnchor.dy),
    width: dragAnchor.width,
    height: dragAnchor.height,
  });
}

export function endOverlayDrag(): void {
  dragAnchor = null;
}

export function applyHideFromDock(hidden: boolean): void {
  if (process.platform === "darwin" && app.dock) {
    if (hidden) app.dock.hide();
    else void app.dock.show();
  }
}

function emitWindowEvent(event: AppWindowEvent): void {
  if (controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send(IPC.appWindowEvent, event);
  }
}

export function setOverlayVisible(visible: boolean): void {
  if (visible) {
    const win = ensureOverlayWindow();
    const wasVisible = win.isVisible();
    panicHidden = false;
    reapplyOverlayProtection();
    win.showInactive();
    if (!wasVisible) emitWindowEvent("overlay-shown");
  } else if (overlayWindow && !overlayWindow.isDestroyed()) {
    const wasVisible = overlayWindow.isVisible();
    overlayWindow.hide();
    if (wasVisible) emitWindowEvent("overlay-hidden");
  }
}

export function showControlWindow(): void {
  panicHidden = false;
  if (!controlWindow || controlWindow.isDestroyed()) {
    createControlWindow();
    return;
  }
  const wasHidden = !controlWindow.isVisible() || controlWindow.isMinimized();
  reapplyMainProtection();
  if (controlWindow.isMinimized()) controlWindow.restore();
  controlWindow.show();
  controlWindow.focus();
  if (wasHidden) emitWindowEvent("control-restored");
}

export function hideControlWindow(): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  controlWindow.hide();
}

export function toggleOverlay(): boolean {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    setOverlayVisible(true);
    return true;
  }
  const visible = overlayWindow.isVisible();
  setOverlayVisible(!visible);
  return !visible;
}

/**
 * Panic hotkey (Ctrl/Cmd+Shift+H): instantly hides ALL Eave windows (control + overlay)
 * without stopping audio capture, and restores them on the next press.
 * If both windows are already hidden (e.g. main auto-hid and overlay was closed),
 * restores the main control window so the user always has a reliable recovery path.
 */
export function togglePanicHide(): boolean {
  if (!panicHidden) {
    const overlayVis = !!overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible();
    const controlVis = !!controlWindow && !controlWindow.isDestroyed() && controlWindow.isVisible();

    if (!overlayVis && !controlVis) {
      showControlWindow();
      return false;
    }

    wasOverlayVisibleBeforePanic = overlayVis;
    wasControlVisibleBeforePanic = controlVis;
    if (overlayVis) overlayWindow?.hide();
    if (controlVis) controlWindow?.hide();
    panicHidden = true;
    return true;
  }

  panicHidden = false;
  let restoredAny = false;
  if (wasControlVisibleBeforePanic && controlWindow && !controlWindow.isDestroyed()) {
    reapplyMainProtection();
    controlWindow.showInactive();
    restoredAny = true;
  }
  if (wasOverlayVisibleBeforePanic) {
    const win = ensureOverlayWindow();
    reapplyOverlayProtection();
    win.showInactive();
    restoredAny = true;
  }
  if (!restoredAny) {
    showControlWindow();
  }
  return false;
}
