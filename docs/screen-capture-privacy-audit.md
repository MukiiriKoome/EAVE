# Eave — Screen Capture Exclusion & Privacy Audit

_Audit date: 2026-12-02 · Scope: Read-only technical audit (no code changes)_

---

## 1. Current Implementation & Exact Code References

| Component | File & Lines | Current Behaviour |
|---|---|---|
| **Overlay creation & flags** | `src/main/windows.ts:68-120` | Creates `overlayWindow` with `frame: false`, `transparent: true`, `skipTaskbar: true`, `resizable: true`, `movable: true`, `show: false`, `backgroundColor: "#00000000"`. Sets `focusable: false` on Windows/macOS when `neverStealFocus` is true (`true` on Linux so WM grabs/resizing work). Sets `type: "panel"` on macOS, `"toolbar"` on Windows, `undefined` on Linux. Calls `setAlwaysOnTop(true, "screen-saver")` (`:106`), `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` (`:107`), `setContentProtection(settings.overlay.contentProtection)` (`:110`), `applyClickThrough(...)` (`:111`), and `applyHideFromDock(...)` (`:112`). |
| **Main control window** | `src/main/windows.ts:32-66` | Creates `controlWindow` (`1120×760`, `autoHideMenuBar: true`). Does **not** call `setContentProtection()`. Closing `controlWindow` closes `overlayWindow` (`:50-56`). |
| **Content-protection toggle** | `src/main/windows.ts:138-140` | `setOverlayContentProtection(enabled)` calls `overlayWindow?.setContentProtection(enabled)`. |
| **Click-through logic** | `src/main/windows.ts:122-136` | `applyClickThrough(enabled)` calls `overlayWindow.setIgnoreMouseEvents(true, { forward: true })` when enabled and `setIgnoreMouseEvents(false)` when disabled. `toggleClickThrough()` persists to settings and re-applies. |
| **Hide / show / panic hide** | `src/main/windows.ts:181-231` | `setOverlayVisible()` uses `showInactive()` / `hide()`. `togglePanicHide()` (`Ctrl/Cmd+Shift+H`) hides/restores both `controlWindow` and `overlayWindow` without stopping audio capture. |
| **Settings defaults** | `src/main/settings.ts:51-58` | `overlay.contentProtection: true`, `overlay.clickThrough: false`, `overlay.neverStealFocus: true`, `overlay.hideFromDock: false`, `overlay.opacity: 0.95`. |
| **IPC handlers** | `src/main/ipc.ts:44-51`, `:99-111`, `:132-135` | `settings:reset` re-applies default `clickThrough`, `contentProtection`, `focusable`, `hideFromDock`. `overlay:set-content-protection` updates live overlay. `app:get-platform` returns `{ platform: process.platform, nativeContentProtection: process.platform === "win32" || process.platform === "darwin" }`. |
| **Global shortcuts & lifecycle** | `src/main/index.ts:49-60`, `:88-90` | Registers `Ctrl/Cmd+\` (toggle overlay), `Ctrl/Cmd+Shift+C` (toggle click-through), `Ctrl/Cmd+Shift+H` (panic hide all), `Ctrl/Cmd+Return` (answer now). On macOS `activate`, recreates both windows if all windows were closed. |
| **Renderer UI & platform notice** | `src/renderer/src/control/SettingsPanel.tsx:326-374` | Displays a `Notice` based on `platformInfo.nativeContentProtection` (green on Windows/macOS, amber warning on Linux) and exposes toggles for `contentProtection`, `neverStealFocus`, `hideFromDock` (macOS only), and `clickThrough`. |

---

## 2. Direct Answers to Core Audit Questions

1. **Is Eave currently attempting to exclude its overlay from screen captures?**
   **Yes.** `createOverlayWindow()` calls `overlayWindow.setContentProtection(settings.overlay.contentProtection)` (`src/main/windows.ts:110`), and Settings calls `window.keet.overlay.setContentProtection(v)` (`SettingsPanel.tsx:346`).
2. **Does protection apply to the floating overlay, main window, or both?**
   **Floating overlay only.** `createControlWindow()` (`src/main/windows.ts:32-66`) never calls `setContentProtection()`.
3. **Does Eave remain visible locally when protection is enabled?**
   **Yes.** `setContentProtection(true)` never hides the window from the local physical display (`WDA_EXCLUDEFROMCAPTURE` on Windows and `NSWindowSharingNone` on macOS only restrict capture APIs).
4. **Is protection enabled by default?**
   **Yes.** `DEFAULT_SETTINGS.overlay.contentProtection` is `true` (`src/main/settings.ts:55`).
5. **Does protection survive hiding, showing, recreating, or restarting?**
   - **Restart:** Yes — persisted in `settings.json` and applied in `createOverlayWindow()`.
   - **Hide/show:** Usually preserved by the OS on the same native window handle, **but Eave does not re-assert `setContentProtection()` on `show` / `showInactive()`**.
   - **Recreating after unexpected close:** **No.** If `overlayWindow` is closed (`windows.ts:114-116` sets `overlayWindow = null`), `setOverlayVisible()` and `toggleOverlay()` return early without recreating the overlay.
6. **What happens when the user shares the entire desktop?**
   - **Windows 10 2004+ / 11:** Overlay is excluded by DWM (`WDA_EXCLUDEFROMCAPTURE`); viewers see the desktop underneath. Main window is **still visible** unless hidden/minimized.
   - **macOS (Sonoma 14 / Sequoia 15+):** Legacy CoreGraphics captures exclude the overlay, **but modern ScreenCaptureKit (SCK) full-display captures can still capture `NSWindowSharingNone` windows**.
   - **Linux (X11 & Wayland):** **Overlay IS visible** to viewers because Electron's `setContentProtection()` is a no-op on Linux.
7. **What happens when the user shares an individual application window?**
   - Sharing a single other window (e.g., Chrome, VS Code, PowerPoint) generally excludes Eave's overlay on **Windows, macOS, and Wayland**, because the compositor captures only the target window's buffer (on X11, some legacy compositors capture overlapping screen regions rather than isolated window buffers).
8. **What happens with ordinary screenshots and screen recordings?**
   - **Windows 10 2004+ / 11:** Excluded from Snipping Tool, Win+PrintScreen, OBS Display Capture (DXGI/WGC), etc.
   - **macOS:** Excluded from legacy `CGWindowListCreateImage` / standard screenshot flows, but **may appear** in ScreenCaptureKit-based recorders (OBS 30+, modern Chromium/Zoom).
   - **Linux:** **Appears** in standard screenshots and full-screen recordings unless excluded by a compositor-specific rule (KDE KWin / Hyprland).
9. **Can the current implementation accidentally expose Eave?**
   **Yes, in five concrete ways:**
   1. **Main control window** has no content protection and is captured during full-desktop share unless hidden/minimized.
   2. **Linux** has zero OS-level protection from Electron's `setContentProtection()`.
   3. **macOS 14/15+ ScreenCaptureKit** apps can capture `NSWindowSharingNone` windows on full-screen share.
   4. **Settings UI currently reports macOS as uniformly protected** (`nativeContentProtection: true` → green success notice in `SettingsPanel.tsx:329`), which can give false confidence on Sonoma/Sequoia.
   5. **Toggling protection on while already visible** takes effect on the next composition frame (brief window of exposure).

---

## 3. What Is Working vs. What Is Missing or Incorrect

### Already Working
- `overlay.contentProtection` defaults to `true`, persists across restarts, and is applied before the overlay is first shown (`show: false` → `setContentProtection(true)` → `showInactive()`), avoiding a first-frame flash.
- `settings:reset` re-applies live overlay flags (`clickThrough`, `contentProtection`, `focusable`, `hideFromDock`).
- Pointer-anchored IPC dragging (`beginOverlayDrag` / `moveOverlayDrag`) works independently of `-webkit-app-region: drag` on Linux, Windows, and macOS.
- Three click-through recovery paths exist (`Ctrl/Cmd+Shift+C`, System Tray, and **Unlock overlay** button in the main header).
- Global panic hide (`Ctrl/Cmd+Shift+H`) hides both windows without stopping audio capture.

### Missing or Incorrect
1. **Binary platform capability model (`nativeContentProtection: boolean`) is misleading on macOS:** Treats macOS identically to Windows 10 2004+/11 despite ScreenCaptureKit bypassing `NSWindowSharingNone` on macOS 14/15+.
2. **No Linux desktop environment / display-server detection:** Does not distinguish X11 vs. Wayland, or KDE KWin (supports user "Exclude from screencast" rule) vs. GNOME Mutter (no native rule) vs. Hyprland (`noscreenshare` rule).
3. **No optional content protection on the main control window** (or auto-minimize main window when starting a live session).
4. **No overlay auto-recreation** if `overlayWindow` is destroyed while `controlWindow` remains open.
5. **No re-assertion of `setContentProtection()` on `show` / `display-metrics-changed`**.
6. **No in-app verification workflow** to guide users to test capture exclusion with their actual conferencing app before a live call.

---

## 4. Platform-by-Platform Capability Table

| Platform | Electron `setContentProtection(true)` | Underlying OS API | Full-Desktop Share Behaviour | Single-Window Share (Other App) | Status Classification |
|---|---|---|---|---|---|
| **Windows 10 (2004+) & Windows 11** | Supported | `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` | Overlay omitted cleanly; viewers see underlying desktop. *(Older Win10 < 2004 renders a solid black rectangle via `WDA_MONITOR` fallback.)* | Excluded | **Supported** *(verified by official Microsoft & Electron docs; live app verification pending on Windows host)* |
| **macOS 14 (Sonoma) & 15+ (Sequoia)** | Supported (legacy API) | `[NSWindow setSharingType:NSWindowSharingNone]` | **Inconsistent / Partial:** Legacy CoreGraphics captures omit it, but modern **ScreenCaptureKit (SCK)** full-display captures (Chrome, Zoom, OBS 30+) can still capture it. | Generally excluded when sharing another specific window | **Partial / App-Dependent** *(verified by Apple/SCK behaviour; live verification pending on macOS host)* |
| **Linux — X11** | **No-op** (unsupported) | None in Electron/X11 | **Visible** to viewers. | May leak if legacy X11 capturer grabs screen coordinates instead of isolated window pixmap. | **Unsupported** |
| **Linux — Wayland (GNOME / Mutter)** | **No-op** (unsupported) | None exposed to apps (`ext-image-capture-source-v1` not yet an app-side opt-out) | **Visible** to viewers on entire-monitor PipeWire share. | **Excluded** when sharing a single other window or browser tab via XDG portal. | **Unsupported (Full Screen)** / **Safe via Window Share** |
| **Linux — Wayland (KDE Plasma / KWin)** | **No-op** (unsupported) | User-configured KWin Window Rule: *"Exclude from screencast"* | **Visible by default**; **can be excluded** if the user manually adds a KWin Window Rule for Eave. | **Excluded** on single-window share. | **User-Configurable via KWin Rule** |
| **Linux — Wayland (Hyprland)** | **No-op** (unsupported) | User-configured rule: `windowrule = noscreenshare` | **Visible by default**; **can be excluded** via user Hyprland config. | **Excluded** on single-window share. | **User-Configurable via Compositor Rule** |

---

## 5. Known Limitations

- **Electron cannot enforce capture exclusion on Linux:** There is no cross-compositor Linux API equivalent to `WDA_EXCLUDEFROMCAPTURE`. No Electron flag or CSS property can hide a window from GNOME/Mutter full-screen PipeWire capture.
- **macOS ScreenCaptureKit:** Apple treats `NSWindowSharingNone` as legacy; Electron cannot force ScreenCaptureKit consumers to omit a non-DRM window during full-display capture.
- **No return value / failure signal from `setContentProtection()`:** Electron's API returns `void`, so Eave cannot programmatically confirm that the OS accepted the affinity flag.
- **Hardware / external capture:** Capture cards, cameras, and kernel-level proctoring agents operate outside user-space display-affinity flags.

---

## 6. Recommended Architecture

1. **Three-Tier Capability Detection (`src/main/platform.ts`):**
   Replace the boolean `nativeContentProtection` with a structured capability report:
   - `level`: `"supported"` (Windows 10 2004+ / 11), `"partial"` (macOS — with explicit ScreenCaptureKit caveat), or `"unsupported"` (Linux, with detected session `wayland` / `x11` and desktop `gnome` / `kde` / `hyprland` / `other` via `XDG_SESSION_TYPE` and `XDG_CURRENT_DESKTOP`).
   - Actionable, honest guidance tailored to the exact detected environment (e.g., KDE KWin rule steps on KDE; single-window/tab sharing or Phone Companion Mode on GNOME).
2. **Lifecycle Hardening (`src/main/windows.ts`):**
   - Auto-recreate `overlayWindow` inside `ensureOverlayWindow()` if it was closed/destroyed.
   - Re-assert `setContentProtection(settings.overlay.contentProtection)` on overlay `show` and `screen.on("display-metrics-changed")`.
   - Add an optional setting: **"Also exclude main Eave window from screen capture"** (default `false` or opt-in) + **"Auto-hide main window when starting live listening"** so the main window isn't accidentally left visible on a shared desktop.
3. **True Cross-Platform Fallback (Optional Phase 2):**
   - **Local Wi-Fi Phone / Second-Device Companion Mode** (QR code + PIN on local LAN) so Linux and macOS SCK users who *must* share their entire desktop can view live answers on a second device with 0 pixels rendered on the shared screen.

---

## 7. Reproducible Test Matrix & Current Results

> **Honesty note:** This audit was conducted on **Ubuntu Linux (Wayland)** with no code changes. All Windows and macOS rows and third-party conferencing app tests below are explicitly marked **Untested** until executed on those platforms.

| Capture Tool | Share Mode | Windows 10 2004+/11 | macOS 14/15+ (SCK) | Linux Wayland (GNOME) | Linux Wayland (KDE/Hyprland w/ Rule) |
|---|---|---|---|---|---|
| **Zoom** | Entire desktop | Untested *(expected: excluded)* | Untested *(risk: visible under SCK)* | Untested *(expected: visible)* | Untested *(expected: excluded w/ rule)* |
| **Zoom** | Single window | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* |
| **Google Meet (Chrome)** | Entire desktop | Untested *(expected: excluded)* | Untested *(risk: visible under SCK)* | Untested *(expected: visible)* | Untested *(expected: excluded w/ rule)* |
| **Google Meet (Chrome)** | Single window / tab | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* |
| **Microsoft Teams** | Entire desktop | Untested *(expected: excluded)* | Untested *(risk: visible under SCK)* | Untested *(expected: visible)* | Untested *(expected: excluded w/ rule)* |
| **Microsoft Teams** | Single window | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* |
| **OBS Studio** | Display capture | Untested *(expected: excluded)* | Untested *(risk: visible under SCK)* | Untested *(expected: visible)* | Untested *(expected: excluded w/ rule)* |
| **OBS Studio** | Window capture | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* | Untested *(expected: excluded)* |
| **Native OS Screenshot / Recorder** | Full screen | Untested *(expected: excluded)* | Untested *(legacy: excluded; SCK: varies)* | **Observed visible** *(user screenshot confirmed overlay appears in Linux capture)* | Untested |

### Reproducible Test Procedure (Per Cell)
1. Launch Eave (`npm run dev` or packaged build) and open the floating overlay (`Ctrl/Cmd+\`).
2. Confirm **Exclude from screen sharing & recording** is enabled in **Settings → Appearance**.
3. Place Eave's floating overlay directly on top of a visible desktop application (e.g., browser or editor).
4. Start screen share / recording in the target tool (first **Entire Desktop**, then **Single Application Window**).
5. Verify on a second viewer device (or in the recorded video/image):
   - Local user still sees Eave and can drag/click its controls.
   - Viewer sees the underlying application with **no Eave overlay and no black rectangle**.
6. Toggle `Ctrl/Cmd+\` (hide/show), `Ctrl/Cmd+Shift+H` (panic hide/restore), and `Ctrl/Cmd+Shift+C` (click-through) during capture and confirm protection does not regress.

---

## 8. Phased Implementation Status

- **Phase 1 — Honest Platform Capability Detection & Messaging (`COMPLETED`):**
  - Added `src/main/platform.ts` (`detectPlatformCapabilities` / `getPlatformInfo`) classifying Windows 10 2004+/11 (`supported`), older Windows & macOS ScreenCaptureKit (`partial`), and Linux GNOME/KDE/Hyprland/X11 (`unsupported`).
  - Updated `PlatformInfo`, `IPC.appGetPlatform`, and `SettingsPanel.tsx` → **Appearance → Screen capture privacy** so neither macOS nor Linux is ever misrepresented as fully protected.
- **Phase 2 — Overlay Lifecycle & Main-Window Privacy Hardening (`COMPLETED`):**
  - Added `ensureOverlayWindow()` auto-recreation, protection-before-show, and re-assertion on `show`, `restore`, and `screen.on("display-metrics-changed")` in `src/main/windows.ts`.
  - Added `backgroundThrottling: false` on `controlWindow`, opt-in `protectMainWindow` and `autoHideMainOnListen` settings, main-window hide/show IPCs, and a 1-click **Open main Eave window** button in `OverlayApp.tsx` (in addition to System Tray and `Ctrl/Cmd+Shift+H`).
  - Verified on Ubuntu Linux (kernel `7.0.0-44-generic`, GNOME Wayland): live platform detection reported `captureProtection: "unsupported"`, `sessionType: "wayland"`, `desktopEnv: "gnome"`; main-window hide/restore preserved the window; overlay maintained `alwaysOnTop: true`, moved bounds (`120,120 → 200,180`), and recreated cleanly after close.
- **Phase 3 — Cross-Platform Matrix Execution & Optional Phone Companion Mode (`NOT STARTED — awaiting approval`):**
  - Execute the full Zoom / Meet / Teams / OBS matrix on real Windows 11 and macOS 15 hosts.
  - Optionally implement Local Wi-Fi Phone Companion Mode for guaranteed 0-pixel full-desktop privacy on Linux and macOS SCK.
