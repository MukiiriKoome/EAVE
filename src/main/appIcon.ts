import { existsSync } from "node:fs";
import { join } from "node:path";
import { app, nativeImage, nativeTheme } from "electron";

function resolveResourceDir(...segments: string[]): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, ...segments);
  }
  const appRelative = join(app.getAppPath(), "build", ...segments);
  if (existsSync(appRelative)) return appRelative;
  return join(__dirname, "../../build", ...segments);
}

/**
 * Returns the filesystem path to Eave's 512x512 app icon PNG in both dev
 * (`build/icon.png`) and packaged builds (`<resourcesPath>/icons/icon.png`).
 */
export function getAppIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, "icons", "icon.png")]
    : [join(app.getAppPath(), "build", "icon.png"), join(__dirname, "../../build", "icon.png")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Loads Eave's main app icon as a NativeImage when available. */
export function getAppIconImage(): Electron.NativeImage | null {
  const iconPath = getAppIconPath();
  if (!iconPath) return null;
  const img = nativeImage.createFromPath(iconPath);
  return img.isEmpty() ? null : img;
}

/**
 * Loads the platform-appropriate tray icon image:
 * - macOS: template image (`trayTemplate.png` + auto-resolved `@2x`)
 * - Windows: theme-adaptive light or dark monochrome mark
 * - Linux: light monochrome mark for dark desktop panels
 */
export function getTrayIconImage(): Electron.NativeImage {
  const trayDir = resolveResourceDir("tray");
  let filename = "tray-light-32.png";
  if (process.platform === "darwin") {
    filename = "trayTemplate.png";
  } else if (process.platform === "win32") {
    filename = nativeTheme.shouldUseDarkColors ? "tray-light-32.png" : "tray-dark-32.png";
  }

  const candidate = join(trayDir, filename);
  if (existsSync(candidate)) {
    const img = nativeImage.createFromPath(candidate);
    if (!img.isEmpty()) {
      if (process.platform === "darwin") {
        img.setTemplateImage(true);
      }
      return img;
    }
  }

  const fallback = getAppIconImage();
  return fallback ? fallback.resize({ width: 22, height: 22 }) : nativeImage.createEmpty();
}
