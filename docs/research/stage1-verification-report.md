# Eave Stage 1 — Post-Implementation Verification and Code Review Report

**Date:** 2026-12-03  
**Reviewed Baseline:** Stage 1 privacy hardening working tree (`main`, post-commit `d3161ba` + uncommitted Stage 1 changes)  
**Host Environment:** `Desktop: ubuntu:GNOME` | `Session: wayland` | `Desktop session: ubuntu`

---

## 1. Diff Review Findings

Audited every modified and newly added file across `git status --short`, `git diff --stat`, `git diff src/ tests/`, and `src/shared/privacyStatus.ts`:

- `src/shared/types.ts`, `src/shared/privacyStatus.ts`, `src/shared/overlayBounds.ts`
- `src/shared/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`
- `src/main/settings.ts`, `src/main/windows.ts`, `src/main/index.ts`, `src/main/ipc.ts`
- `src/renderer/src/control/SettingsPanel.tsx`, `src/renderer/src/components/SetupPopover.tsx`
- `tests/core.test.ts`

**Summary:** Changes are well-scoped, avoid unnecessary rewrites or native dependencies, and preserve unrelated untracked files (`.agents/`, `eave_refined_original_palette.html`, `skills-lock.json`, `docs/research/screen-capture-privacy-audit.md`). However, initial line-by-line review uncovered **5 confirmed Stage 1 defects**, all of which were corrected and re-verified before closing this review (detailed in Sections 2 and 10).

---

## 2. Confirmed Implementation Defects (Discovered & Corrected)

1. **Defect 1 — Status Broadcast Race When Toggling Privacy Settings (`src/main/ipc.ts`, `src/main/windows.ts`, `src/renderer/src/control/SettingsPanel.tsx`)**
   - **Root Cause:** `IPC.settingsSet` saved settings without broadcasting updated `PrivacyRuntimeStatus`, and `SettingsPanel.tsx` fired `void savePatch(...)` asynchronously in parallel with `window.keet.overlay.setContentProtection(v)`, `setMainContentProtection(v)`, and `setVisibleOnAllWorkspaces(v)`. Because main-process IPC `send()` could run *before* `saveSettings()` committed `cache`, `getPrivacyRuntimeStatus()` could temporarily read stale `protectionRequested` booleans or leave UI status stale.
   - **Correction:** Exported `broadcastPrivacyStatus()` in `src/main/windows.ts`; updated `IPC.settingsSet` to invoke `applyOverlayWorkspaceVisibility()` and `broadcastPrivacyStatus()` whenever `partial.overlay` changes; updated the three `SettingsPanel.tsx` toggles to `await savePatch(...)` before issuing the window-level IPC calls.

2. **Defect 2 — Misleading Shield Icon & Notice Tone on Supported Windows When Failed/Disabled (`src/renderer/src/control/SettingsPanel.tsx`)**
   - **Root Cause:** The Shield icon (`ShieldCheck` vs `ShieldAlert`) and `<Notice tone={...}>` checked `|| platformInfo?.captureProtection === "supported"`, overriding `privacyStatus.overall` whenever Windows `nativeContentProtection` was true — even if `privacyStatus.overall` was `"disabled"` or `"unavailable"`.
   - **Correction:** Derived a single `effectiveOverall` state (`privacyStatus?.overall ?? ...`) and drove both the icon and `<Notice tone>` strictly from `effectiveOverall` (`"failed"` → error/`ShieldAlert`; `"native-requested-unverified"` → accent `ShieldCheck`/info; `"fallback-hidden"` → muted `ShieldAlert`/info; `"disabled"`/`"unavailable"` → muted/warning `ShieldAlert`).

3. **Defect 3 — Redundant Double Call in `setOverlayVisibleOnAllWorkspaces` (`src/main/windows.ts`)**
   - **Root Cause:** `setOverlayVisibleOnAllWorkspaces(enabled)` called `applyOverlayWorkspaceVisibility()` (reading old/current settings) immediately before `overlayWindow.setVisibleOnAllWorkspaces(enabled, ...)`.
   - **Correction:** Removed the redundant `applyOverlayWorkspaceVisibility()` call inside `setOverlayVisibleOnAllWorkspaces()`.

4. **Defect 4 — Non-Atomic `panicHidden` Flag Ordering & Hidden-Window `setBounds` Clamping (`src/main/windows.ts`)**
   - **Root Cause:** In `togglePanicHide()`, `overlayWindow?.hide()` and `controlWindow?.hide()` triggered `"hide"` listeners that called `broadcastPrivacyStatus()` *before* `panicHidden = true` was set, briefly emitting stale `panicHidden: false`. Additionally, `clampControlWindowToDisplays()` and `clampCurrentOverlayToDisplays()` ran `setBounds()` on hidden windows during display/power events even when not visible.
   - **Correction:** Moved `panicHidden = true` *before* `.hide()`, and added a `force = false` guard (`if (!force && !win.isVisible()) return;`) to both display-clamping helpers while passing `force = true` immediately before `.show()` / `.showInactive()`.

5. **Defect 5 — Hidden Main Window Fallback Status Reported as `"Disabled"` (`src/shared/privacyStatus.ts`)**
   - **Root Cause:** When `autoHideMainOnListen` hid `controlWindow` on Linux/macOS (where `protectMainWindow` defaults to `false`), `!protectionRequested` returned `"disabled"` instead of `"fallback-hidden"` because `!panicHidden` was false.
   - **Correction:** Updated `computeWindowPrivacyStatus()` to report `"fallback-hidden"` (`"Hidden (fallback)"`) whenever `!visible && (panicHidden || (role === "control" && platform.captureProtection !== "supported"))`.

---

## 3. Settings Migration Verification

Verified all 8 required migration cases via pure logic inspection (`src/shared/privacyStatus.ts:18-49`, `src/main/settings.ts:217-276`) and automated tests (`tests/core.test.ts:597-649`):

| # | Migration Scenario | Result & Evidence |
| :--- | :--- | :--- |
| 1 | Fresh install on supported Windows (`build >= 19041`) | Sets `protectMainWindow: true`, `protectMainWindowUserSet: false`, `privacySchemaVersion: 1`. |
| 2 | Fresh install on Linux | Sets `protectMainWindow: false`, `protectMainWindowUserSet: false`. |
| 3 | Fresh install on macOS | Sets `protectMainWindow: false`, `protectMainWindowUserSet: false`. |
| 4 | Existing settings with `protectMainWindow: true` | Preserved (`true`). |
| 5 | Existing settings with `protectMainWindow: false` | Preserved (`false`), even on Windows 11. |
| 6 | Existing settings missing `protectMainWindow` key | Migrated to platform default (`true` on Windows `>= 19041`, `false` on macOS/Linux). |
| 7 | Existing settings with `protectMainWindowUserSet: true` | Strictly preserved (`protectMainWindowUserSet: true`). |
| 8 | Reset settings (`raw = null`) | Re-applies `migratePrivacySettings(null, DEFAULT_SETTINGS, platformInfo)`. |

- **Known Limitation (Legacy Default `false` vs. Deliberate `false`):** Before `protectMainWindowUserSet` was introduced, legacy installs saved `protectMainWindow: false` regardless of whether the user intentionally disabled it or simply kept the old default. `migratePrivacySettings` cannot distinguish those two legacy states without guessing, so it **safely errs on the side of preserving existing `false`** (case 5) and marks `protectMainWindowUserSet: true` cleanly once the user explicitly toggles the setting (`src/main/settings.ts:249-251`).
- **No Unnecessary Rewrites:** `getSettings()` migrates in memory on read and only writes to disk when `saveSettings()`, `setApiKey()`, or `resetSettings()` is called (`src/main/settings.ts:217-276`).

---

## 4. Panic-Hide Behaviour Verification

Traced every window-creation/restoration path across `src/main/`:

| Trigger / Path | Behaviour When `panicHidden === true` | Code Reference |
| :--- | :--- | :--- |
| Second application instance | Calls `handleSecondInstance()` → `decideSecondInstanceAction(true)` returns `"ignore-panic-hidden"` → no window shown. | `src/main/index.ts:148-150`, `src/main/windows.ts:517-522` |
| Tray **Show Eave** / tray icon click | Deliberate recovery route: calls `showControlWindow()`, which clears `panicHidden = false` and restores `controlWindow`. | `src/main/tray.ts:63, 89`, `src/main/windows.ts:501-515` |
| Global shortcut (`Ctrl/Cmd+Shift+H`) | Calls `togglePanicHide()`, restoring only whichever windows were visible prior to panic hide (or `showControlWindow()` if neither). | `src/main/index.ts:79-83`, `src/main/windows.ts:565-584` |
| Failed shortcut registration | Surface `Unavailable` pill + warning notice in `Settings → Keyboard shortcuts`; users can trigger `panicToggle()` from **Settings → Privacy**, **SetupPopover**, or **Tray menu**. | `src/renderer/src/control/SettingsPanel.tsx:1360-1415`, `SetupPopover.tsx:359-369` |
| Display changes (`metrics-changed` / `removed` / `added`) & `powerMonitor` | Only re-applies protection and clamps bounds (`force = false`, skipped while `!isVisible()`). Never calls `.show()`. | `src/main/windows.ts:132-160, 203-217, 338-366` |
| `ready-to-show` on startup / recreation | Checks `if (!panicHidden)` before showing `controlWindow`; `overlayWindow` always starts `show: false`. | `src/main/windows.ts:219-226, 319` |
| Settings changes (`settings:set`) | Only calls `broadcast(next)`, `applyOverlayWorkspaceVisibility()`, and `broadcastPrivacyStatus()`. Never shows hidden windows. | `src/main/ipc.ts:59-66` |

---

## 5. Background Processing Verification

- **Code Lifecycle Audit:** `controlWindow` sets `webPreferences.backgroundThrottling: false` (`src/main/windows.ts:197`). `hideControlWindow()` (`:524-528`), `setOverlayVisible(false)` (`:493-498`), and `togglePanicHide()` (`:558-559`) call `.hide()`, never `.close()` or `.destroy()`. Therefore Chromium does not freeze renderer timers, WebAudio `AudioContext` capture (`src/renderer/src/lib/audio.ts`), the Whisper WebWorker (`localWhisperClient.ts`), `Pipeline` (`pipeline.ts`), or IPC listeners, while LLM streaming runs in the main process (`src/main/ipc.ts:82-112`).
- **Live Electron Hidden-Renderer Smoke Test:** Tested hiding a `BrowserWindow` with `backgroundThrottling: false` running `out/preload/index.js` + `out/renderer/control.html` (`smoke_stage1_wayland.mjs`): interval counters kept advancing smoothly while `win.isVisible() === false` (`tick1: 4 → tick2: 11`, `backgroundRunningWhileHidden: true`), and restored cleanly (`visAfterRestore: true`).
- **Limitation:** Real physical microphone + system/call audio + live Whisper STT + LLM streaming end-to-end while hidden during a real call was **not** run in this verification pass and still requires manual audio testing.

---

## 6. Privacy Status Reporting Verification

Verified every status transition in `src/shared/privacyStatus.ts` and `tests/core.test.ts`:
- **Windows `setContentProtection(true)` succeeded:** Reports `native-requested-unverified` (`"OS exclusion requested (unverified)"`) — **never** `"verified"` or green `"Protected"`.
- **Native call throws error:** Captures sanitized error into `overlayProtectionError` / `controlProtectionError`, clears `controlProtectionError` on `controlWindow` close, and reports `failed` (`"Protection failed"`).
- **Hidden via Panic Hide or `autoHideMainOnListen` on unsupported OS:** Reports `fallback-hidden` (`"All windows hidden (fallback)"` / `"Hidden (fallback)"`), clearly distinct from native exclusion.
- **Linux / macOS when visible:** Reports `unavailable` (`"Unavailable on full desktop"` / `"Partial — app-dependent (unverified)"`).
- **User disables protection while visible:** Reports `disabled`.
- **Runtime sync:** `SettingsPanel.tsx` fetches initial status via `window.keet.app.getPrivacyStatus()` and subscribes to live `app:privacy-status-changed` pushes (`SettingsPanel.tsx:188-195`).

---

## 7. IPC & Renderer Integration Verification

- **Registered channels (`src/main/ipc.ts`, `src/preload/index.ts`, `src/shared/ipc.ts`, `src/shared/api.ts`):** `IPC.appGetPrivacyStatus` (`app:get-privacy-status`), `IPC.appPrivacyStatusChanged` (`app:privacy-status-changed`), and `IPC.overlaySetVisibleOnAllWorkspaces` (`overlay:set-visible-on-all-workspaces`) match end-to-end across shared types, preload `contextBridge`, main IPC, and renderer.
- **No privileged API leak:** Renderer cannot touch raw API keys (`toRendererSettings`), `BrowserWindow`, or `globalShortcut` internals directly; only read-only status and explicit toggle IPCs exist.
- **Cleanup:** `SettingsPanel.tsx` returns `() => { off?.(); }` on unmount (`:192-194`); `controlWindow` and `overlayWindow` both remove all 3 `screen` display listeners (`display-metrics-changed`, `display-removed`, `display-added`) on `closed` (`windows.ts:229-231, 370-372`); `powerMonitor` listeners are removed in `will-quit` (`index.ts:163-164`).

---

## 8. Manual & Local Smoke Tests Actually Performed

- **Environment Output:**
  - `Desktop: ubuntu:GNOME`
  - `Session: wayland`
  - `Desktop session: ubuntu`
- **Electron Runtime Smoke Test (`smoke_stage1_wayland.mjs` against compiled `out/renderer/control.html` + `out/preload/index.js`):**
  - `WAYLAND_SHORTCUT_RESULTS: [{"accelerator":"CommandOrControl+\\","registered":true},{"accelerator":"CommandOrControl+Shift+C","registered":true},{"accelerator":"CommandOrControl+Shift+H","registered":true},{"accelerator":"CommandOrControl+Return","registered":true}]` *(Electron runs via XWayland by default on Ubuntu GNOME Wayland unless `--ozone-platform=wayland` is passed; registration succeeded, though cross-application key delivery while another Wayland client is focused was not manually tested.)*
  - `PRIVACY_UI_CHECK: {"privacyUiText":"Capture exclusion statusUnavailable on full desktopWarning: Unavailable on full desktopLinux GNOME/Mutter does not allow Electron apps to hide from full-monitor PipeWire capture.Floating assistantUnavailableMain control windowDisabled"}`
  - `SMOKE_HIDE_RESTORE_BG: {"visWhileHidden":false,"tick1":4,"tick2":11,"backgroundRunningWhileHidden":true,"visAfterRestore":true}`
- **What Was NOT Tested:** No live screen-sharing capture test (Zoom, Google Meet, Microsoft Teams, Discord, OBS), no physical sleep/wake cycle, and no physical monitor unplugging on Windows, macOS, or Linux.

---

## 9. Automated Test & Build Results

Command executed after all Defect 1–5 fixes and test additions:
`npm run typecheck && npm run lint && npm test && npm run build`

- **`tsc --noEmit -p tsconfig.node.json` & `tsc --noEmit -p tsconfig.web.json`**: **Passed (0 errors)**
- **`eslint .`**: **Passed (0 errors, 0 warnings)**
- **`npm test` (`tests/core.test.ts`)**: **23 / 23 passed** (`duration_ms: 197.47ms`, bundle `out/core.test.mjs 165.1kb`), including:
  - `migratePrivacySettings defaults protectMainWindow on supported Windows while preserving explicit choices` (all 8 scenarios)
  - `second-instance handler and workspace visibility helpers uphold privacy invariants`
  - `privacy status model distinguishes requested-unverified, fallback-hidden, unavailable, failed, and disabled` (including auto-hidden control window fallback check)
- **`electron-vite build`**: **Passed** (`out/main/index.js 72.19 kB`, `out/preload/index.js 5.01 kB`, `out/renderer/control-BEwmlWlB.js 218.52 kB`, `out/renderer/overlay-DDSvJvzT.js 28.59 kB`).

---

## 10. Remaining Limitations

1. Electron's `setContentProtection()` remains an unverified `void` OS call on Windows (Win32 `GetWindowDisplayAffinity` is not queried until Stage 2+ if ever warranted).
2. macOS 14+ ScreenCaptureKit ignores `NSWindowSharingNone` during full-desktop shares.
3. Linux Wayland (`ubuntu:GNOME` Mutter) and X11 provide no client-side API to exclude windows from full-desktop capture.
4. Legacy settings containing `protectMainWindow: false` without `protectMainWindowUserSet` are preserved as `false` rather than overwritten, requiring manual enablement or Reset Settings if a legacy Windows user wants main-window protection on.
5. Real-world cross-app global shortcut behavior on Wayland and live call audio continuity while hidden remain unverified against external desktop applications.
