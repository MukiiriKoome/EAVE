import { Menu, Tray, app, nativeTheme } from "electron";
import { APP_NAME } from "@shared/branding";
import { IPC } from "@shared/ipc";
import { getTrayIconImage } from "./appIcon";
import { safeSendToWebContents } from "./safeIpc";
import {
  getControlWindow,
  showControlWindow,
  toggleClickThrough,
  toggleOverlay,
  togglePanicHide,
} from "./windows";

let tray: Tray | null = null;
let themeListenerAttached = false;

const onThemeUpdated = (): void => {
  if (!tray || tray.isDestroyed()) return;
  tray.setImage(getTrayIconImage());
};

export function createTray(): Tray {
  if (tray) return tray;

  tray = new Tray(getTrayIconImage());
  tray.setToolTip(`${APP_NAME} — Click to show or hide`);

  const menu = Menu.buildFromTemplate([
    {
      label: `Show ${APP_NAME}`,
      click: () => showControlWindow(),
    },
    {
      label: "Hide / Restore All (Panic)",
      click: () => togglePanicHide(),
    },
    {
      label: "Toggle Floating Assistant",
      click: () => toggleOverlay(),
    },
    {
      label: "Toggle Click-Through (Ctrl+Shift+C)",
      click: () => toggleClickThrough(),
    },
    {
      label: "Answer Now",
      click: () => safeSendToWebContents(getControlWindow()?.webContents, IPC.hotkeyAnswer),
    },
    { type: "separator" },
    {
      label: `Quit ${APP_NAME}`,
      click: () => app.quit(),
    },
  ]);

  tray.setContextMenu(menu);
  tray.on("click", () => showControlWindow());

  if (process.platform === "win32" && !themeListenerAttached) {
    nativeTheme.on("updated", onThemeUpdated);
    themeListenerAttached = true;
  }

  return tray;
}

export function destroyTray(): void {
  if (themeListenerAttached) {
    nativeTheme.removeListener("updated", onThemeUpdated);
    themeListenerAttached = false;
  }
  tray?.destroy();
  tray = null;
}
