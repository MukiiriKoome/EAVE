import { Menu, Tray, app, nativeImage } from "electron";
import { APP_NAME } from "@shared/branding";
import { IPC } from "@shared/ipc";
import {
  getControlWindow,
  showControlWindow,
  toggleClickThrough,
  toggleOverlay,
  togglePanicHide,
} from "./windows";

let tray: Tray | null = null;

/**
 * Generates a crisp 22x22 RGBA bitmap icon (emerald green ring + dark center)
 * without external image files. Works reliably across Linux AppIndicator, Windows, and macOS.
 */
function createTrayIcon(): Electron.NativeImage {
  const size = 22;
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = 9.5;
  const innerR = 4.2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const idx = (y * size + x) * 4;

      if (dist <= outerR) {
        if (dist <= innerR) {
          // Deep charcoal core (#111318)
          buf[idx] = 17;
          buf[idx + 1] = 19;
          buf[idx + 2] = 24;
          buf[idx + 3] = 255;
        } else {
          // Eave periwinkle accent (#9B9CFF)
          buf[idx] = 155;
          buf[idx + 1] = 156;
          buf[idx + 2] = 255;
          buf[idx + 3] = 255;
        }
      }
    }
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

export function createTray(): Tray {
  if (tray) return tray;

  tray = new Tray(createTrayIcon());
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
      click: () => getControlWindow()?.webContents.send(IPC.hotkeyAnswer),
    },
    { type: "separator" },
    {
      label: `Quit ${APP_NAME}`,
      click: () => app.quit(),
    },
  ]);

  tray.setContextMenu(menu);
  tray.on("click", () => showControlWindow());

  return tray;
}

export function destroyTray(): void {
  tray?.destroy();
  tray = null;
}
