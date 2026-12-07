import { app, BrowserWindow, screen, shell } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { APP_NAME } from "@shared/branding";
import { sanitizeErrorText } from "@shared/feedback";
import { IPC, type AppWindowEvent } from "@shared/ipc";
import {
  isAllowedAppNavigationUrl,
  isAllowedExternalUrl,
  MAX_OVERLAY_DRAG_STEP_PX,
} from "@shared/ipcValidation";
import {
  clampOverlayBounds,
  clampWindowBounds,
  OVERLAY_DEFAULT_HEIGHT,
  OVERLAY_DEFAULT_WIDTH,
  OVERLAY_MIN_HEIGHT,
  OVERLAY_MIN_WIDTH,
  type Rect,
} from "@shared/overlayBounds";
import {
  computePrivacyRuntimeStatus,
  computeWindowPrivacyStatus,
  decideSecondInstanceAction,
  shouldOverlaySpanAllWorkspaces,
} from "@shared/privacyStatus";
import type { PrivacyRuntimeStatus, ShortcutRegistrationStatus } from "@shared/types";
import { getAppIconPath } from "./appIcon";
import {
  pauseActiveSessionsOnWindowClose,
  recoverActiveSessionsInStore,
} from "./careerStore";
import { createDebouncedBoundsSaver } from "./overlayBoundsPersistence";
import { getPlatformInfo } from "./platform";
import { safeSendToWebContents } from "./safeIpc";
import { getSettings, saveSettings } from "./settings";

const CONTROL_MIN_WIDTH = 760;
const CONTROL_MIN_HEIGHT = 540;

let controlWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let panicHidden = false;
let wasOverlayVisibleBeforePanic = false;
let wasControlVisibleBeforePanic = true;
let dragAnchor: { dx: number; dy: number; width: number; height: number } | null = null;
let lastDragMoveAt = 0;
let lastDragBounds: Rect | null = null;
const DRAG_MOVE_THROTTLE_MS = 12;
let overlayProtectionError: string | null = null;
let controlProtectionError: string | null = null;
let shortcutStatuses: ShortcutRegistrationStatus[] = [];
let pendingOverlayBounds: Rect | null = null;
const auxWindows = new Set<BrowserWindow>();
let onOverlayShowSyncHook: (() => void) | null = null;
let controlCrashReloadTimestamps: number[] = [];
let isAppQuitting = false;

/** Marks that Electron is performing an app quit rather than a macOS window-only close. */
export function markAppQuitting(): void {
  isAppQuitting = true;
}

export function registerOverlayShowSyncHook(cb: (() => void) | null): void {
  onOverlayShowSyncHook = cb;
}

export function trackAuxWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  auxWindows.add(win);
  win.once("closed", () => {
    auxWindows.delete(win);
  });
}

function writeOverlayBounds(bounds: Rect): void {
  try {
    saveSettings({
      overlay: {
        bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      },
    });
  } catch (err) {
    console.warn("Failed to persist overlay bounds:", err);
  }
}

const overlayBoundsSaver = createDebouncedBoundsSaver(() => {
  let target = pendingOverlayBounds;
  pendingOverlayBounds = null;
  if (!target && overlayWindow && !overlayWindow.isDestroyed()) {
    try {
      target = overlayWindow.getBounds();
    } catch {
      target = null;
    }
  }
  if (!target) return;
  writeOverlayBounds(target);
});

/** Flushes any pending debounced overlay bounds write (e.g. on close or app shutdown). */
export function flushOverlayBoundsPersistence(): void {
  if (
    overlayBoundsSaver.hasPending() &&
    !pendingOverlayBounds &&
    overlayWindow &&
    !overlayWindow.isDestroyed()
  ) {
    try {
      pendingOverlayBounds = overlayWindow.getBounds();
    } catch {
      // Ignore if window is already tearing down.
    }
  }
  overlayBoundsSaver.flush();
}

/** Cancels any pending debounced overlay bounds write without saving (e.g. on settings reset). */
export function cancelOverlayBoundsPersistence(): void {
  pendingOverlayBounds = null;
  overlayBoundsSaver.cancel();
}

const preload = join(__dirname, "../preload/index.js");
const isDev = !!process.env.ELECTRON_RENDERER_URL;
const rawRendererRoot = pathToFileURL(join(__dirname, "../renderer")).href;
const ALLOWED_RENDERER_FILE_ROOT = rawRendererRoot.endsWith("/")
  ? rawRendererRoot
  : `${rawRendererRoot}/`;

function getDevOrigin(): string | undefined {
  if (!isDev || !process.env.ELECTRON_RENDERER_URL) return undefined;
  try {
    return new URL(process.env.ELECTRON_RENDERER_URL).origin;
  } catch {
    return undefined;
  }
}

function attachWindowNavigationGuards(win: BrowserWindow): void {
  // Open validated HTTP/HTTPS external URLs in the OS browser, never inside Electron.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // Prevent top-level navigation away from Eave's bundled or dev renderer pages.
  win.webContents.on("will-navigate", (event, url) => {
    if (
      !isAllowedAppNavigationUrl(url, {
        isDev,
        devOrigin: getDevOrigin(),
        allowedFileRoot: ALLOWED_RENDERER_FILE_ROOT,
      })
    ) {
      event.preventDefault();
    }
  });
}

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

export function isPanicHidden(): boolean {
  return panicHidden;
}

export function getPrivacyRuntimeStatus(): PrivacyRuntimeStatus {
  const settings = getSettings();
  const platform = getPlatformInfo();
  const overlayVisible = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
  const controlVisible = Boolean(controlWindow && !controlWindow.isDestroyed() && controlWindow.isVisible());

  const overlay = computeWindowPrivacyStatus({
    role: "overlay",
    protectionRequested: settings.overlay.contentProtection,
    visible: overlayVisible,
    panicHidden,
    lastError: overlayProtectionError,
    platform,
  });

  const control = computeWindowPrivacyStatus({
    role: "control",
    protectionRequested: settings.overlay.protectMainWindow,
    visible: controlVisible,
    panicHidden,
    lastError: controlProtectionError,
    platform,
  });

  return computePrivacyRuntimeStatus({
    platform,
    panicHidden,
    overlay,
    control,
    shortcuts: shortcutStatuses,
  });
}

export function broadcastPrivacyStatus(): void {
  const status = getPrivacyRuntimeStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      safeSendToWebContents(win.webContents, IPC.appPrivacyStatusChanged, status);
    }
  }
}

export function setShortcutStatuses(statuses: ShortcutRegistrationStatus[]): void {
  shortcutStatuses = statuses;
  broadcastPrivacyStatus();
}

function reapplyOverlayProtection(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    overlayWindow.setContentProtection(getSettings().overlay.contentProtection);
    overlayProtectionError = null;
  } catch (err) {
    overlayProtectionError = sanitizeErrorText(err) || "Failed to apply overlay capture protection.";
    console.warn("Failed to apply overlay content protection:", err);
  }
  broadcastPrivacyStatus();
}

function reapplyMainProtection(): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  try {
    controlWindow.setContentProtection(getSettings().overlay.protectMainWindow);
    controlProtectionError = null;
  } catch (err) {
    controlProtectionError = sanitizeErrorText(err) || "Failed to apply main-window capture protection.";
    console.warn("Failed to apply main-window content protection:", err);
  }
  broadcastPrivacyStatus();
}

export function reapplyAllProtection(): void {
  reapplyMainProtection();
  reapplyOverlayProtection();
  clampControlWindowToDisplays();
  clampCurrentOverlayToDisplays();
}

function getDisplayWorkAreas(): { x: number; y: number; width: number; height: number }[] {
  return screen.getAllDisplays().map((d) => d.workArea);
}

function clampControlWindowToDisplays(force = false): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  if (!force && !controlWindow.isVisible()) return;
  const cur = controlWindow.getBounds();
  const clamped = clampWindowBounds(
    cur,
    getDisplayWorkAreas(),
    CONTROL_MIN_WIDTH,
    CONTROL_MIN_HEIGHT,
  );
  if (
    clamped.x !== cur.x ||
    clamped.y !== cur.y ||
    clamped.width !== cur.width ||
    clamped.height !== cur.height
  ) {
    controlWindow.setBounds(clamped);
  }
}

export function applyOverlayWorkspaceVisibility(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const span = shouldOverlaySpanAllWorkspaces(getSettings().overlay, getPlatformInfo());
  try {
    overlayWindow.setVisibleOnAllWorkspaces(span, { visibleOnFullScreen: span });
  } catch (err) {
    console.warn("Failed to update overlay workspace visibility:", err);
  }
}

export function setOverlayVisibleOnAllWorkspaces(enabled: boolean): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    overlayWindow.setVisibleOnAllWorkspaces(enabled, { visibleOnFullScreen: enabled });
  } catch (err) {
    console.warn("Failed to set overlay workspace visibility:", err);
  }
}

export function createControlWindow(): BrowserWindow {
  const appIconPath = getAppIconPath();
  controlWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: CONTROL_MIN_WIDTH,
    minHeight: CONTROL_MIN_HEIGHT,
    title: APP_NAME,
    ...(appIconPath ? { icon: appIconPath } : {}),
    backgroundColor: "#101218",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      plugins: true,
      // Keep audio capture, VAD, and local Whisper running smoothly when the user
      // chooses to hide or minimize the main window during a live call.
      backgroundThrottling: false,
    },
  });

  // Apply optional main-window capture protection BEFORE first show, and re-assert on lifecycle/display changes.
  reapplyMainProtection();
  const onMainDisplayChanged = (): void => {
    reapplyMainProtection();
    clampControlWindowToDisplays();
  };
  controlWindow.on("show", () => {
    reapplyMainProtection();
  });
  controlWindow.on("restore", () => {
    reapplyMainProtection();
    clampControlWindowToDisplays();
  });
  controlWindow.on("hide", broadcastPrivacyStatus);
  screen.on("display-metrics-changed", onMainDisplayChanged);
  screen.on("display-removed", onMainDisplayChanged);
  screen.on("display-added", onMainDisplayChanged);

  controlWindow.once("ready-to-show", () => {
    reapplyMainProtection();
    if (!panicHidden) {
      clampControlWindowToDisplays(true);
      controlWindow?.show();
    }
    broadcastPrivacyStatus();
  });

  controlWindow.on("closed", () => {
    screen.removeListener("display-metrics-changed", onMainDisplayChanged);
    screen.removeListener("display-removed", onMainDisplayChanged);
    screen.removeListener("display-added", onMainDisplayChanged);
    controlWindow = null;
    controlProtectionError = null;
    try {
      if (process.platform === "darwin" && !isAppQuitting) {
        pauseActiveSessionsOnWindowClose();
      } else {
        recoverActiveSessionsInStore();
      }
    } catch {
      // Best-effort active interview session recovery on control window close.
    }
    for (const aux of [...auxWindows]) {
      try {
        if (!aux.isDestroyed()) aux.close();
      } catch {
        // Ignore individual auxiliary window close errors.
      }
    }
    auxWindows.clear();
    // Close the hidden overlay too so closing the main window doesn't leave a zombie process.
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.close();
    }
  });

  controlWindow.webContents.on("render-process-gone", (_ev, details) => {
    if (details.reason === "clean-exit" || !controlWindow || controlWindow.isDestroyed()) {
      return;
    }
    const now = Date.now();
    controlCrashReloadTimestamps = controlCrashReloadTimestamps.filter((ts) => now - ts < 30_000);
    if (controlCrashReloadTimestamps.length >= 2) {
      console.error("[Eave] Control renderer exited repeatedly:", details.reason);
      return;
    }
    controlCrashReloadTimestamps.push(now);
    console.warn(`[Eave] Control renderer crashed (${details.reason}); reloading window.`);
    loadRoute(controlWindow, "control.html");
  });

  attachWindowNavigationGuards(controlWindow);

  loadRoute(controlWindow, "control.html");
  return controlWindow;
}

function persistOverlayBoundsImmediate(): void {
  overlayBoundsSaver.cancel();
  pendingOverlayBounds = null;
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    writeOverlayBounds(overlayWindow.getBounds());
  } catch (err) {
    console.warn("Failed to persist overlay bounds:", err);
  }
}

function clampCurrentOverlayToDisplays(force = false): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  if (!force && !overlayWindow.isVisible()) return;
  const clamped = clampOverlayBounds(overlayWindow.getBounds(), getDisplayWorkAreas());
  const cur = overlayWindow.getBounds();
  if (
    clamped.x !== cur.x ||
    clamped.y !== cur.y ||
    clamped.width !== cur.width ||
    clamped.height !== cur.height
  ) {
    overlayWindow.setBounds(clamped);
  }
}

export function createOverlayWindow(): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const settings = getSettings();

  const defaultBounds = {
    width: OVERLAY_DEFAULT_WIDTH,
    height: OVERLAY_DEFAULT_HEIGHT,
    x: workArea.x + workArea.width - OVERLAY_DEFAULT_WIDTH - 24,
    y: workArea.y + 24,
  };
  const initialBounds = clampOverlayBounds(
    settings.overlay.bounds ?? defaultBounds,
    getDisplayWorkAreas(),
  );

  // On Linux X11/Wayland, focusable:false blocks window-manager move/resize grabs on
  // frameless transparent windows, so keep the overlay focusable on Linux.
  const canUseNonFocusable = process.platform !== "linux";

  const appIconPath = getAppIconPath();
  overlayWindow = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: OVERLAY_MIN_WIDTH,
    minHeight: OVERLAY_MIN_HEIGHT,
    x: initialBounds.x,
    y: initialBounds.y,
    title: APP_NAME,
    ...(appIconPath ? { icon: appIconPath } : {}),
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
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });

  overlayWindow.setAlwaysOnTop(true, "screen-saver");
  applyOverlayWorkspaceVisibility();
  // Apply content protection BEFORE the window ever becomes visible.
  reapplyOverlayProtection();
  applyClickThrough(settings.overlay.clickThrough);
  applyHideFromDock(settings.overlay.hideFromDock);

  // Re-assert protection & clamp bounds on lifecycle and display topology changes.
  const onDisplayChanged = (): void => {
    reapplyOverlayProtection();
    clampCurrentOverlayToDisplays();
  };
  const onResized = (): void => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    try {
      pendingOverlayBounds = overlayWindow.getBounds();
      overlayBoundsSaver.schedule();
    } catch {
      // Ignore if window is closing concurrently.
    }
  };

  overlayWindow.on("ready-to-show", reapplyOverlayProtection);
  overlayWindow.on("show", reapplyOverlayProtection);
  overlayWindow.on("restore", () => {
    reapplyOverlayProtection();
    clampCurrentOverlayToDisplays();
  });
  overlayWindow.on("blur", () => {
    dragAnchor = null;
  });
  overlayWindow.on("hide", () => {
    dragAnchor = null;
    broadcastPrivacyStatus();
  });
  overlayWindow.on("resized", onResized);
  overlayWindow.on("moved", onResized);
  screen.on("display-metrics-changed", onDisplayChanged);
  screen.on("display-removed", onDisplayChanged);
  screen.on("display-added", onDisplayChanged);

  overlayWindow.on("close", () => {
    flushOverlayBoundsPersistence();
  });

  overlayWindow.on("closed", () => {
    flushOverlayBoundsPersistence();
    screen.removeListener("display-metrics-changed", onDisplayChanged);
    screen.removeListener("display-removed", onDisplayChanged);
    screen.removeListener("display-added", onDisplayChanged);
    dragAnchor = null;
    overlayWindow = null;
    overlayProtectionError = null;
    broadcastPrivacyStatus();
  });

  overlayWindow.webContents.on("render-process-gone", (_ev, details) => {
    if (details.reason === "clean-exit") return;
    const wasVis = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
    console.warn(`[Eave] Overlay renderer crashed (${details.reason}); resetting overlay window.`);
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      try {
        overlayWindow.destroy();
      } catch {
        // Ignore destroy failure.
      }
    }
    overlayWindow = null;
    if (wasVis && !panicHidden) {
      const recreated = ensureOverlayWindow();
      reapplyOverlayProtection();
      clampCurrentOverlayToDisplays(true);
      recreated.showInactive();
      onOverlayShowSyncHook?.();
    }
    broadcastPrivacyStatus();
  });

  attachWindowNavigationGuards(overlayWindow);

  loadRoute(overlayWindow, "overlay.html");
  return overlayWindow;
}

/** Ensures the overlay exists (recreating it cleanly with protection if previously closed or crashed). */
export function ensureOverlayWindow(): BrowserWindow {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    return createOverlayWindow();
  }
  if (overlayWindow.webContents.isCrashed()) {
    try {
      overlayWindow.destroy();
    } catch {
      // Ignore destroy failure.
    }
    overlayWindow = null;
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
    overlayProtectionError = null;
  } catch (err) {
    overlayProtectionError = sanitizeErrorText(err) || "Failed to set overlay capture protection.";
    console.warn("Failed to set overlay content protection:", err);
  }
  applyOverlayWorkspaceVisibility();
  broadcastPrivacyStatus();
}

export function setMainWindowContentProtection(enabled: boolean): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  try {
    controlWindow.setContentProtection(enabled);
    controlProtectionError = null;
  } catch (err) {
    controlProtectionError = sanitizeErrorText(err) || "Failed to set main-window capture protection.";
    console.warn("Failed to set main-window content protection:", err);
  }
  broadcastPrivacyStatus();
}

export function setOverlayFocusable(focusable: boolean): void {
  if (process.platform === "linux") return;
  overlayWindow?.setFocusable(focusable);
}

export function beginOverlayDrag(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const bounds = overlayWindow.getBounds();
  lastDragMoveAt = 0;
  lastDragBounds = { ...bounds };
  dragAnchor = {
    dx: cursor.x - bounds.x,
    dy: cursor.y - bounds.y,
    width: bounds.width,
    height: bounds.height,
  };
}

export function moveOverlayDrag(): void {
  if (!overlayWindow || overlayWindow.isDestroyed() || !dragAnchor) return;
  const now = Date.now();
  if (now - lastDragMoveAt < DRAG_MOVE_THROTTLE_MS) return;
  const cursor = screen.getCursorScreenPoint();
  const next = clampOverlayBounds(
    {
      x: Math.round(cursor.x - dragAnchor.dx),
      y: Math.round(cursor.y - dragAnchor.dy),
      width: dragAnchor.width,
      height: dragAnchor.height,
    },
    getDisplayWorkAreas(),
  );
  if (
    lastDragBounds &&
    lastDragBounds.x === next.x &&
    lastDragBounds.y === next.y &&
    lastDragBounds.width === next.width &&
    lastDragBounds.height === next.height
  ) {
    return;
  }
  lastDragMoveAt = now;
  lastDragBounds = { ...next };
  overlayWindow.setBounds(next);
}

export function endOverlayDrag(): void {
  lastDragMoveAt = 0;
  lastDragBounds = null;
  if (!dragAnchor) return;
  dragAnchor = null;
  persistOverlayBoundsImmediate();
}

export function moveOverlayBy(dx: number, dy: number): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const clampedDx = Math.max(
    -MAX_OVERLAY_DRAG_STEP_PX,
    Math.min(MAX_OVERLAY_DRAG_STEP_PX, Math.round(dx)),
  );
  const clampedDy = Math.max(
    -MAX_OVERLAY_DRAG_STEP_PX,
    Math.min(MAX_OVERLAY_DRAG_STEP_PX, Math.round(dy)),
  );
  if (clampedDx === 0 && clampedDy === 0) return;

  const bounds = overlayWindow.getBounds();
  const next = clampOverlayBounds(
    {
      x: bounds.x + clampedDx,
      y: bounds.y + clampedDy,
      width: bounds.width,
      height: bounds.height,
    },
    getDisplayWorkAreas(),
  );
  overlayWindow.setBounds(next);
  let settled = next;
  try {
    const actual = overlayWindow.getBounds();
    settled = { x: actual.x, y: actual.y, width: actual.width, height: actual.height };
  } catch {
    // Fall back to target bounds if unavailable.
  }
  pendingOverlayBounds = settled;
  overlayBoundsSaver.schedule();
}

export function applyHideFromDock(hidden: boolean): void {
  if (process.platform === "darwin" && app.dock) {
    if (hidden) app.dock.hide();
    else void app.dock.show();
  }
}

function emitWindowEvent(event: AppWindowEvent): void {
  if (controlWindow && !controlWindow.isDestroyed()) {
    safeSendToWebContents(controlWindow.webContents, IPC.appWindowEvent, event);
  }
}

export function setOverlayVisible(visible: boolean): void {
  if (visible) {
    const win = ensureOverlayWindow();
    const wasVisible = win.isVisible();
    panicHidden = false;
    reapplyOverlayProtection();
    clampCurrentOverlayToDisplays(true);
    win.showInactive();
    onOverlayShowSyncHook?.();
    broadcastPrivacyStatus();
    if (!wasVisible) emitWindowEvent("overlay-shown");
  } else if (overlayWindow && !overlayWindow.isDestroyed()) {
    const wasVisible = overlayWindow.isVisible();
    overlayWindow.hide();
    broadcastPrivacyStatus();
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
  clampControlWindowToDisplays(true);
  if (controlWindow.isMinimized()) controlWindow.restore();
  controlWindow.show();
  controlWindow.focus();
  broadcastPrivacyStatus();
  if (wasHidden) emitWindowEvent("control-restored");
}

export function handleSecondInstance(): void {
  if (decideSecondInstanceAction(panicHidden) === "ignore-panic-hidden") {
    return;
  }
  showControlWindow();
}

export function hideControlWindow(): void {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  controlWindow.hide();
  broadcastPrivacyStatus();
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
    panicHidden = true;
    if (overlayVis) {
      overlayWindow?.hide();
      emitWindowEvent("overlay-hidden");
    }
    if (controlVis) controlWindow?.hide();
    broadcastPrivacyStatus();
    return true;
  }

  panicHidden = false;
  let restoredAny = false;
  if (wasControlVisibleBeforePanic && controlWindow && !controlWindow.isDestroyed()) {
    reapplyMainProtection();
    clampControlWindowToDisplays(true);
    controlWindow.showInactive();
    restoredAny = true;
  }
  if (wasOverlayVisibleBeforePanic) {
    const win = ensureOverlayWindow();
    reapplyOverlayProtection();
    clampCurrentOverlayToDisplays(true);
    win.showInactive();
    onOverlayShowSyncHook?.();
    emitWindowEvent("overlay-shown");
    restoredAny = true;
  }
  if (!restoredAny) {
    showControlWindow();
  }
  broadcastPrivacyStatus();
  return false;
}

export function resetOverlayWindowBoundsToDefault(): void {
  pendingOverlayBounds = null;
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const { workArea } = screen.getPrimaryDisplay();
  const defaultBounds: Rect = {
    width: OVERLAY_DEFAULT_WIDTH,
    height: OVERLAY_DEFAULT_HEIGHT,
    x: workArea.x + workArea.width - OVERLAY_DEFAULT_WIDTH - 24,
    y: workArea.y + 24,
  };
  overlayWindow.setBounds(clampOverlayBounds(defaultBounds, getDisplayWorkAreas()));
}
