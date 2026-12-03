# Eave — Stage 1 Privacy Hardening Summary

**Date:** 2026-12-03  
**Scope:** Stage 1 targeted fixes for the confirmed privacy gaps in [screen-capture-privacy-audit.md](research/screen-capture-privacy-audit.md).

## 1. Changes Implemented

1. **Default Main-Window Protection on Supported Windows (`src/shared/types.ts`, `src/shared/privacyStatus.ts`, `src/main/settings.ts`)**
   - Added `privacySchemaVersion` and `overlay.protectMainWindowUserSet` so fresh installs and legacy configs missing `protectMainWindow` default to `true` on supported Windows (`build >= 19041`) and `false` on macOS/Linux.
   - Any explicit existing `protectMainWindow` setting (`true` or `false`) or explicit user toggle (`protectMainWindowUserSet: true`) is strictly preserved across restarts and migrations.
2. **Second-Instance Panic-Hide Guard (`src/shared/privacyStatus.ts`, `src/main/windows.ts`, `src/main/index.ts`)**
   - Updated `app.on("second-instance")` to call `handleSecondInstance()`, which checks `decideSecondInstanceAction(panicHidden)` and ignores restore when `panicHidden` is active so launching a second instance cannot reveal hidden windows mid-call.
3. **Power Resume / Screen Unlock & Display Topology Re-Assertion (`src/main/index.ts`, `src/main/windows.ts`, `src/shared/overlayBounds.ts`)**
   - Hooked `powerMonitor.on("resume")` and `powerMonitor.on("unlock-screen")` (with cleanup on `will-quit`) to re-assert capture protection and clamp both windows onto active displays.
   - Added symmetric `display-metrics-changed`, `display-removed`, and `display-added` listeners (with cleanup on `closed`) on both `controlWindow` and `overlayWindow` using generalized `clampWindowBounds()`. Clamping adjusts off-screen coordinates without calling `.show()`, preventing hidden windows from reappearing during monitor changes.
4. **Global Shortcut Registration Reporting & UI/Tray Fallbacks (`src/main/index.ts`, `src/main/windows.ts`, `src/renderer/src/control/SettingsPanel.tsx`, `src/renderer/src/components/SetupPopover.tsx`)**
   - `registerShortcuts()` records exact `ShortcutRegistrationStatus` (`registered`, `error`) for all four global shortcuts and publishes them to the renderer.
   - `Settings → Keyboard shortcuts` warns when any global shortcut failed to bind (e.g., on Wayland) and labels each shortcut `Active` or `Unavailable`.
   - Added **Hide all windows** buttons in both `Settings → Privacy` and `SetupPopover` alongside the existing tray menu so users can always hide/restore Eave without global shortcuts.
5. **Workspace Visibility Control (`src/shared/privacyStatus.ts`, `src/main/windows.ts`, `src/main/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/control/SettingsPanel.tsx`)**
   - Replaced unconditional `setVisibleOnAllWorkspaces(true)` with `shouldOverlaySpanAllWorkspaces(overlay, platformInfo)`: defaults to `false` on Linux and macOS (and whenever overlay protection is disabled) so moving Eave to another workspace keeps it off shared displays, while remaining overridable in `Settings → Privacy`.
6. **Honest Runtime Privacy Status Model (`src/shared/privacyStatus.ts`, `src/main/windows.ts`, `src/renderer/src/control/SettingsPanel.tsx`)**
   - Tracks per-window errors (`overlayProtectionError`, `controlProtectionError`), requested vs. hidden vs. unavailable states, and broadcasts `PrivacyRuntimeStatus` to the UI.
   - Replaced the misleading green `"Supported"` badge with `"OS exclusion requested (unverified)"` (`accent` pill) when `setContentProtection` succeeds without error on Windows, `"Hidden (fallback)"` when panic-hidden, `"Partial — app-dependent (unverified)"` on macOS, `"Unavailable on full desktop"` on Linux, `"Protection failed"` on API error, and `"Disabled"` when turned off.
7. **Background Audio & Pipeline Continuity Preserved (`src/main/windows.ts`)**
   - Kept `controlWindow` `webPreferences.backgroundThrottling: false` and non-destructive `.hide()` semantics intact so audio capture, VAD, transcription, and LLM streaming keep running while hidden.

## 2. Verification & Remaining Limitations

- **Automated Checks (`npm run typecheck && npm run lint && npm test && npm run build`)**: Passed (0 TypeScript errors, 0 ESLint errors, **23 / 23** unit tests passing, production bundle built).
- **Not Manually Tested in This Pass**: Live full-desktop and single-window screen sharing across external apps (Zoom, Google Meet, Microsoft Teams, Discord, OBS) on Windows 10/11, macOS 14/15+, and Ubuntu Wayland, as well as physical sleep/wake and physical multi-monitor unplugging.
- **Remaining Limitations**: Electron's `setContentProtection()` returns `void` without verifying Win32 `GetWindowDisplayAffinity`; macOS ScreenCaptureKit on macOS 14+ ignores `NSWindowSharingNone`; Linux Wayland and X11 provide no client-side capture-exclusion API; native OS tray chrome remains OS-managed.
