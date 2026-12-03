# Eave — Phase 1 & Phase 2 Privacy Implementation Review

This document records a direct code-and-runtime review of the completed Phase 1 (honest platform capture-exclusion capability detection) and Phase 2 (overlay & main-window lifecycle hardening) implementation in `/home/starnex/Documents/keet`.

## 1. Files Audited

- `src/main/platform.ts`
- `src/shared/types.ts`
- `src/main/windows.ts`
- `src/main/ipc.ts`
- `src/main/settings.ts`
- `src/main/index.ts`
- `src/main/tray.ts`
- `src/preload/index.ts` & `src/shared/ipc.ts` & `src/shared/api.ts`
- `src/renderer/src/control/SettingsPanel.tsx`
- `src/renderer/src/control/ControlApp.tsx`
- `src/renderer/src/overlay/OverlayApp.tsx`
- `tests/core.test.ts`

## 2. Verification Matrix

| Check | Status | Code Evidence & Notes |
| --- | --- | --- |
| 1. Platform detection (Windows, macOS, Linux, Wayland, X11, DEs) | **Verified** | `detectPlatformCapabilities()` in `src/main/platform.ts` classifies Windows build `>= 19041` as `supported`, older Windows and macOS as `partial`, and Linux across Wayland/X11 and GNOME/KDE/Hyprland/Sway/XFCE/Cinnamon/COSMIC as `unsupported`. |
| 2. Unsupported platforms never presented as protected | **Verified** | `nativeContentProtection` is `true` strictly when `captureProtection === "supported"`. `SettingsPanel.tsx` displays an amber **Unsupported on full desktop** status pill and actionable notice on Linux, and **Partial (app-dependent)** on macOS. |
| 3. `setContentProtection` lifecycle points | **Hardened & Verified** | Applied before first `show`/`showInactive` on both windows, re-asserted on `ready-to-show`, `show`, `restore`, `display-metrics-changed`, settings reset, and overlay recreation. Never claims Linux protection. |
| 4. Overlay recreation, dragging, resizing, click-through, always-on-top & recovery | **Hardened & Verified** | `ensureOverlayWindow()` recreates closed overlays cleanly; Linux stays `focusable: true` with pointer-captured IPC dragging (`beginOverlayDrag`/`moveOverlayDrag`/`endOverlayDrag`); `Ctrl+Shift+C`, tray menu, and main-window `Unlock overlay` button restore control. |
| 5. Hiding main window does not interrupt audio / STT / LLM | **Verified** | `controlWindow` sets `webPreferences.backgroundThrottling: false`, and `hideControlWindow()` calls `.hide()` rather than `.close()`, keeping renderer AudioContext, VAD, Whisper worker, and LLM streaming active. |
| 6. Privacy settings persistence across restarts | **Hardened & Verified** | `contentProtection`, `protectMainWindow`, `autoHideMainOnListen`, `neverStealFocus`, `hideFromDock`, and `clickThrough` live in `DEFAULT_SETTINGS.overlay`, deep-merge cleanly in `getSettings()`, and now persist via atomic `.tmp` + `renameSync`. |
| 7. Optional main-window protection & auto-hide behaviour | **Hardened & Verified** | Both default to `false` (opt-in). `ControlApp.tsx` hides the control window on live session start only when `overlay.autoHideMainOnListen` is enabled, and the overlay exposes a 1-click **Open main Eave window** button (`app.showControl()`). |

## 3. Issues Found During Audit & Fixed

1. **Main window lacked `display-metrics-changed` re-assertion (`src/main/windows.ts`)**: `createOverlayWindow()` re-applied protection on display changes and removed its listener on `closed`, while `createControlWindow()` did not. Added symmetric `display-metrics-changed` registration and cleanup on `controlWindow.on("closed")`.
2. **Stale `dragAnchor` if overlay closed or hid mid-drag (`src/main/windows.ts`)**: Added `dragAnchor = null` on both `overlayWindow.on("hide")` and `overlayWindow.on("closed")`.
3. **Panic hotkey dead-end when `autoHideMainOnListen` was active (`src/main/windows.ts`)**: If `controlWindow` was hidden by auto-hide and the user closed/hid the overlay, `togglePanicHide()` previously captured `false/false` and restored neither window. Now, if both windows are already hidden (or restoring yields zero visible windows), `togglePanicHide()` calls `showControlWindow()`, matching the UI copy accurately.
4. **IPC handler idempotency (`src/main/ipc.ts`)**: Added an `ipcRegistered` guard inside `registerIpc()` so duplicate calls cannot crash Electron with duplicate `ipcMain.handle()` registrations.
5. **Defensive `setContentProtection` error handling (`src/main/windows.ts`)**: Wrapped `setContentProtection()` calls in `try/catch` with `console.warn` so transient OS/WM errors during display hotplug cannot throw uncaught exceptions.
6. **Atomic settings persistence (`src/main/settings.ts`) & shortcut logging (`src/main/index.ts`)**: Switched `persist()` to write `settings.json.tmp` followed by `renameSync` to prevent truncated settings files on crash, and added return-value logging to `globalShortcut.register()` (helpful on Wayland sessions that restrict X11 global grabs).

## 4. Real Meeting Application Caveat

> **Important:** Screen-capture exclusion has **not** been tested against live third-party meeting or recording applications (Zoom, Google Meet, Microsoft Teams, Discord, OBS) in this environment. On Ubuntu GNOME Wayland, Electron's `setContentProtection()` is an OS/compositor no-op and Eave remains visible during full-monitor PipeWire capture; users on Linux must share a single browser tab or application window rather than the full desktop. Windows 10 2004+/11 and macOS ScreenCaptureKit behaviors still require manual verification on target hardware.

## 5. Stage 1 Privacy Hardening Follow-up

See [privacy-stage1-hardening.md](privacy-stage1-hardening.md) for the subsequent Stage 1 improvements (Windows default main-window protection migration, `second-instance` `panicHidden` guard, `powerMonitor` resume/unlock re-assertion, shortcut registration status reporting, workspace visibility scoping, display-removal bounds clamping, and honest runtime privacy status reporting).
