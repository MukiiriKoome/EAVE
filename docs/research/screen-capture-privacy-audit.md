# Eave: Screen Capture Privacy Audit, KWin Research & Cross-Platform Architecture Report

**Date:** 2026-12-02  
**Scope:** Read-only code audit of Eave (`/home/starnex/Documents/keet`), technical source-level analysis of [`henriquejsza/kwin-hide-from-screencast`](https://github.com/henriquejsza/kwin-hide-from-screencast), cross-platform OS capture-exclusion research, and unified privacy architecture proposal.  
**Observed Local Environment (where local runtime facts apply):** Ubuntu Linux (`Linux 7.0.0-44-generic x86_64`), Wayland (`XDG_SESSION_TYPE=wayland`), GNOME (`XDG_CURRENT_DESKTOP=ubuntu:GNOME`), Electron `33.2.1` (`package.json:59`).

---

## 1. Executive Summary

Eave already implements a more honest and lifecycle-hardened privacy foundation than most Electron overlays: it applies Electron's `BrowserWindow.setContentProtection()` before first show on both its floating overlay and (optionally) its main control window, re-asserts protection across show/restore/display-change events, keeps background audio/transcription running while hidden (`backgroundThrottling: false`), and explicitly warns Linux and macOS users rather than claiming universal invisibility.

However, **OS-level screen-capture exclusion is fundamentally platform-bound and cannot be solved universally inside Electron**:

1. **Windows 10 (2004+, build 19041) & Windows 11** is the only mainstream desktop platform where an application can reliably self-exclude its own top-level windows from standard DWM-based full-desktop capture via `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)`, which Electron calls through `setContentProtection(true)`. Even here, Electron returns `void` and never verifies whether the Win32 call succeeded or remains active.
2. **macOS** sets `NSWindow.sharingType = NSWindowSharingNone`, which blocks legacy `CGWindowList` screenshots, **but modern ScreenCaptureKit (SCK) capture on macOS 14+ (Sonoma/Sequoia/newer) ignores `NSWindowSharingNone`**, allowing Chrome, Zoom, Teams, and OBS to capture protected windows during full-display sharing.
3. **Linux has no universal client-side API to exclude an application window from full-desktop capture.** Electron's `setContentProtection()` is a silent no-op on Linux. On X11, any client can read the screen via `XGetImage`/`XShmGetImage`/`XComposite`. On GNOME/Mutter Wayland, Mutter exposes no client protocol or user rule to omit individual windows from full-monitor PipeWire streams. On KDE Plasma Wayland, KWin introduced **compositor-side** `excludeFromCapture` in Plasma 6.6 (upstream MR !8442) and persistent Window Rules in Plasma 6.7 — while `henriquejsza/kwin-hide-from-screencast` is an **unofficial GPL C++ source patch** backporting that mechanism to KWin 6.3.x.
4. **KWin's Hide from Screencast is valuable as an architectural reference and (on native Plasma 6.6+/6.7+) an optional user-guided desktop integration, NOT a dependency or patch Eave should ever install.**

To make Eave's privacy system reliable and trustworthy long-term, Eave should consolidate its scattered window, platform, and settings calls into a single **adapter-based `PrivacyManager`** with a **6-state honest status model**, explicit **window registry**, **sleep/wake and display-topology re-assertion**, **accidental-reveal guards**, and **explicit Fallback Privacy Mode** on platforms where native capture exclusion is unavailable or unverified.

---

## 2. Current Eave Implementation Audit

### 2.1 Architectural Overview & File Inventory

Eave is an Electron `33.2.1` desktop application (`package.json:59`) with two `BrowserWindow` instances created at startup (`src/main/index.ts:74-77`):

| Component | Exact File Path & Lines | Role in Privacy / Visibility |
| :--- | :--- | :--- |
| App bootstrap, session capture & global shortcuts | `src/main/index.ts:16-112` | Registers `getDisplayMedia` loopback handler (`:28-46`), global shortcuts `Ctrl/Cmd+\`, `Ctrl/Cmd+Shift+C`, `Ctrl/Cmd+Shift+H`, `Ctrl/Cmd+Enter` (`:49-72`), creates both windows (`:74-77`), and restores control window on `second-instance` (`:94-96`). |
| Window lifecycle, protection, panic hide & drag | `src/main/windows.ts:14-416` | Manages `controlWindow` (`:58-107`) and `overlayWindow` (`:141-236`), calls `setContentProtection()` (`:43, :52, :195, :265, :274`), `setIgnoreMouseEvents()` (`:246-253`), `app.dock.hide()` (`:318-323`), `setOverlayVisible()` (`:331-344`), `showControlWindow()` / `hideControlWindow()` (`:346-363`), and `togglePanicHide()` (`:381-416`). |
| Platform capability detector | `src/main/platform.ts:14-157` | Pure function `detectPlatformCapabilities()` classifies Windows (`>= 19041` -> `supported`, `< 19041` -> `partial`), macOS (`partial`), and Linux Wayland/X11 across KDE/Hyprland/GNOME/etc. (`unsupported`). |
| System tray recovery | `src/main/tray.ts:54-97` | Exposes `Show Eave`, `Hide / Restore All (Panic)`, `Toggle Floating Assistant`, `Toggle Click-Through (Ctrl+Shift+C)`, `Answer Now`, and `Quit`. |
| Settings persistence & secret encryption | `src/main/settings.ts:29-270` | Persists `overlay` privacy flags atomically via `.tmp` + `renameSync` (`:173-183`). Encrypts API keys via `safeStorage` (`:161-168`); strips raw keys from renderer (`toRendererSettings`, `:193-200`). |
| IPC bridge | `src/main/ipc.ts:43-162`, `src/preload/index.ts:20-73` | Relays privacy toggles (`overlaySetVisible`, `overlaySetClickThrough`, `overlaySetContentProtection`, `overlaySetFocusable`, `overlaySetHideFromDock`, `panicToggle`, `appShowControl`, `appHideControl`, `appSetMainContentProtection`, `appGetPlatform`). |
| Main UI & auto-hide on listen | `src/renderer/src/control/ControlApp.tsx:264-268` | Shows overlay on live session start and hides control window only if `overlay.autoHideMainOnListen` is true. |
| Privacy settings UI | `src/renderer/src/control/SettingsPanel.tsx:578-680` | Displays `platformInfo.captureProtection` badge (`Supported` / `Partial (app-dependent)` / `Unsupported on full desktop`) and toggles for overlay protection, main-window protection, auto-hide main window, never steal focus, and macOS dock hiding. |
| Floating assistant UI | `src/renderer/src/overlay/OverlayApp.tsx:44-560` | Renders live answers, compact Opacity (`72%–100%`) & Click-Through popover, `Locked` warning banner, drag handle, and `Hide` / `Open main Eave window` controls. |
| In-app notifications | `src/renderer/src/components/ui.tsx:580-790`, `src/renderer/src/lib/feedbackService.ts` | All toasts, banners, popovers, tooltips, and dialogs are **DOM-rendered inside existing BrowserWindows**. Eave does **not** use `electron.Notification` or Web `new Notification()` anywhere in `src/` (confirmed via repo-wide grep). |

### 2.2 Detailed Answers to the 12 Audit Questions

| # | Question | Finding & Exact Code Evidence | Verification Status |
| :--- | :--- | :--- | :--- |
| **1** | **What exactly happens when Eave is hidden?** | Three distinct hiding mechanisms exist: **(a) Hide overlay**: `setOverlayVisible(false)` (`src/main/windows.ts:339-343`) calls `overlayWindow.hide()` and sends `IPC.appWindowEvent("overlay-hidden")` to `controlWindow`. **(b) Auto-hide main window**: when starting a live session with `autoHideMainOnListen: true`, `ControlApp.tsx:266-267` calls `window.keet.app.hideControl()` -> `hideControlWindow()` (`src/main/windows.ts:360-363`) -> `controlWindow.hide()`. **(c) Panic hide (`Ctrl/Cmd+Shift+H` or tray)**: `togglePanicHide()` (`src/main/windows.ts:381-416`) records `wasOverlayVisibleBeforePanic` and `wasControlVisibleBeforePanic`, calls `.hide()` on whichever windows are visible, and sets `panicHidden = true`. | **Implemented and verified** (code + Electron lifecycle tests) |
| **2** | **Does it hide the main window, the floating overlay, or both?** | Depends on the trigger: `Ctrl/Cmd+\` or overlay `X` hides **only the floating overlay** (`toggleOverlay`, `windows.ts:365-373`); `autoHideMainOnListen` hides **only the main window** while showing the overlay (`ControlApp.tsx:264-267`); `Ctrl/Cmd+Shift+H` (Panic) hides **both** windows simultaneously (`togglePanicHide`, `windows.ts:381-397`). For OS-level `setContentProtection()`, overlay protection defaults to `true` (`settings.ts:61`), while main-window protection (`protectMainWindow`) defaults to `false` (`settings.ts:62`). | **Implemented and verified** |
| **3** | **Does the application remain operational in the background?** | **Yes.** `controlWindow` sets `webPreferences.backgroundThrottling: false` (`src/main/windows.ts:74`), and hiding calls `.hide()` (never `.close()` or `.destroy()`). Both windows remain alive in memory; main-process IPC, LLM streams, tray, and global shortcuts remain active. | **Implemented and verified** (renderer stays alive while hidden) |
| **4** | **Does hiding affect microphone capture, transcription, AI processing, or response generation?** | **No interruption by design.** Audio capture (`AudioEngine` in `src/renderer/src/lib/audio.ts`), local Whisper WebWorker (`localWhisperClient.ts`), and `Pipeline` (`pipeline.ts`) run inside `controlWindow`'s renderer with `backgroundThrottling: false` (`windows.ts:74`), while LLM streaming runs in the main process (`src/main/ipc.ts:82-112`, `src/main/llm/index.ts`). Real-world audio continuity while hidden under live Ubuntu Wayland calls has not been end-to-end tested with physical calls. | **Implemented; code-verified; live hardware/call audio not verified** |
| **5** | **Are notifications, popups, tooltips, dialogs, menus, and secondary windows also hidden?** | **Partially.** All Eave toasts (`ToastViewport`), banners (`BannerStack`), popovers (`SetupPopover`, Overlay options), tooltips (`Tooltip`), and dialogs (`Dialog`, `OnboardingModal`) are HTML elements rendered inside `controlWindow` or `overlayWindow` (`src/renderer/src/components/ui.tsx`), so they inherit the host window's visibility and `setContentProtection` state. **Gaps:** (1) Eave has **no** native OS `Notification` calls today, so no OS toast leaks exist yet, though no `SensitiveNotificationManager` guards future additions. (2) Native OS tray context menu (`src/main/tray.ts:60-86`) and tray icon (`:57`) are OS-owned surfaces and are **not** excluded from full-screen capture; the tray tooltip (`Eave — Click to show or hide`, `:58`) and menu labels remain visible if opened during screen share. (3) If `controlWindow` has `protectMainWindow: false` (the default!), its dialogs/answers/toasts remain capturable even when `overlayWindow` is protected. | **Partially implemented** |
| **6** | **Does Eave use native OS-level capture exclusion, or merely ordinary window visibility controls?** | **Both.** Eave calls Electron's native `BrowserWindow.setContentProtection(bool)` on `overlayWindow` (`windows.ts:43, 195, 265`) and `controlWindow` (`windows.ts:52, 274`), **and** provides ordinary window visibility controls (`.hide()`, panic hide, auto-hide main window, click-through). On Linux, `setContentProtection` is a no-op, so effectively only ordinary visibility controls work. | **Implemented and verified** |
| **7** | **Does the current approach protect against full-display capture?** | **Platform-dependent:** (a) **Windows 10 2004+ / 11**: Yes for protected windows via DWM `WDA_EXCLUDEFROMCAPTURE`, **implemented but not verified on live Windows hardware in this audit**; note `controlWindow` is unprotected by default (`protectMainWindow: false`). (b) **Windows < 2004**: Partially (renders black box via `WDA_MONITOR`). (c) **macOS**: **No** for modern ScreenCaptureKit full-display sharing on macOS 14+ (blocks legacy `CGWindowList` only). (d) **Linux (Wayland & X11)**: **No** — Eave windows remain visible in full-monitor captures unless hidden via `.hide()` or excluded by an external compositor rule (e.g., KDE Plasma 6.6+ / Hyprland). | **Implemented but not verified on Win/macOS; verified NOT effective on Linux GNOME Wayland** |
| **8** | **Does it protect against individual-window capture?** | If the user shares a *different* application window (e.g., a browser or IDE window) via single-window capture, Eave is naturally excluded on **all** platforms (Windows, macOS, Wayland, X11 compositors) because only that target window's surface is captured. If a user accidentally selects an Eave window itself as the single-window capture target: Windows `WDA_EXCLUDEFROMCAPTURE` omits/blanks it; macOS SCK can still capture it; Linux Wayland/X11 captures it normally unless hidden. | **Partially implemented / OS-dependent** |
| **9** | **Does it behave differently under X11 and Wayland?** | **Yes — in 3 concrete ways:** (1) `setContentProtection()` is a no-op on **both** X11 and Wayland in Electron (`platform.ts:56-111`). (2) `globalShortcut.register()` (`src/main/index.ts:49-72`) works reliably on X11, whereas native Wayland sessions restrict global keyboard grabs (shortcuts like `Ctrl+Shift+H` / `Ctrl+Shift+C` may fail to register or fail to fire when another Wayland app is focused, unless running through XWayland or `GlobalShortcuts` portal). (3) Overlay dragging and focusability: `windows.ts:158, 176` forces `focusable: true` on all Linux (`process.platform === "linux"`) and uses pointer-captured IPC `screen.getCursorScreenPoint()` + `setBounds()` (`windows.ts:285-316`); Wayland compositors may restrict client-initiated `setBounds` positioning on native Wayland surfaces compared to XWayland. | **Implemented; Wayland global-shortcut & native-Wayland `setBounds` limits verified in code/architecture; physical multi-app Wayland test still required** |
| **10** | **What happens when the user switches between monitors, workspaces, or applications?** | **Monitors:** `overlayWindow` listens to `display-metrics-changed` and `display-removed` (`windows.ts:223-224`), re-asserting `setContentProtection` and clamping bounds via `clampOverlayBounds()` (`windows.ts:200-203`). `controlWindow` listens to `display-metrics-changed` (`windows.ts:83`) **but NOT `display-removed`**. **Workspaces:** `overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` (`windows.ts:193`) keeps the overlay following the user across virtual desktops/spaces — which on Linux/macOS SCK means **switching workspaces does NOT hide the overlay from a shared screen!** **Application switching:** On Windows/macOS, `neverStealFocus: true` (`settings.ts:64`) sets `focusable: false` (`windows.ts:176`) so switching apps does not disturb focus; on Linux, `focusable` stays `true` (`windows.ts:158`). | **Implemented and partially verified** (gap: `controlWindow` lacks `display-removed`; overlay follows across workspaces) |
| **11** | **What happens when Eave restarts?** | Privacy settings (`contentProtection`, `protectMainWindow`, `autoHideMainOnListen`, `neverStealFocus`, `hideFromDock`, `clickThrough`, `bounds`, `opacity`) persist atomically in `userData/settings.json` (`src/main/settings.ts:157-184`). On restart, `createControlWindow()` (`windows.ts:79`) and `createOverlayWindow()` (`windows.ts:195-197`) reload persisted settings and apply `setContentProtection`, `applyClickThrough`, and `applyHideFromDock` **before** the window is shown. **Caveat:** `panicHidden` (`windows.ts:16`) is in-memory only, so restarting Eave while panic-hidden will launch with `controlWindow` visible (`windows.ts:87`). | **Implemented and verified** |
| **12** | **Can Eave accidentally reveal sensitive content during a transition, error, notification, or window restoration?** | **Yes — 6 concrete accidental-reveal vectors exist today** (detailed in Section 3 below): (1) `controlWindow` starts visible on launch with `protectMainWindow: false` by default (`settings.ts:62`, `windows.ts:87`); (2) launching a second instance unconditionally calls `showControlWindow()` (`src/main/index.ts:94-96`), breaking panic-hide and revealing the main window; (3) `setContentProtection()` takes effect on the *next* DWM composition frame (1–2 frame race if shown immediately after toggling); (4) `powerMonitor` `resume` / `unlock-screen` events do **not** re-assert protection; (5) pressing `Ctrl/Cmd+Shift+H` when both windows were hidden restores `controlWindow` even if the user only wanted to confirm everything is hidden (`windows.ts:386-389`); (6) `SettingsPanel` errors/banners and `tray` menu labels remain visible on screen if opened while sharing. | **Verified via code inspection** |

---

## 3. Current Protection Gaps

Auditing the actual execution paths exposes **9 concrete gaps** in Eave's current privacy architecture:

1. **No Verification of Native API Success (`src/main/windows.ts:43, 52, 195`)**: Electron's `win.setContentProtection(true)` returns `void` and never surfaces Win32 `GetLastError()` or `GetWindowDisplayAffinity()`. Eave's `detectPlatformCapabilities()` (`src/main/platform.ts:17-30`) assumes protection is active solely from `os.release() >= 19041`, without confirming the call succeeded for each active `BrowserWindow`.
2. **Main Window Unprotected by Default (`src/main/settings.ts:62`)**: `protectMainWindow` defaults to `false`. During a full-desktop share on Windows 10/11, the floating overlay is excluded, but the main window — which contains the full live transcript, resume/CV, job description, and answers — is **fully visible** unless the user manually enables main-window protection or hides it.
3. **Second-Instance Reveal Bypass (`src/main/index.ts:94-96`)**: `app.on("second-instance", () => showControlWindow())` clears `panicHidden = false` (`windows.ts:347`) and forces `controlWindow.show()` + `.focus()`, potentially exposing transcripts mid-share if the user accidentally clicks the desktop launcher.
4. **No Sleep/Wake or Session-Unlock Re-Assertion (`src/main/windows.ts`)**: `powerMonitor` events (`resume`, `unlock-screen`) are not hooked. On Windows and macOS, display-driver resets after sleep/RDP reconnect can reset compositor state or window display attributes.
5. **No Dedicated `PrivacyManager` or Multi-Window Registry**: Privacy logic is split across `windows.ts`, `platform.ts`, `ipc.ts`, `tray.ts`, `ControlApp.tsx`, `SettingsPanel.tsx`, and `OverlayApp.tsx`. Any future window (e.g., detached settings, OAuth/auth dialog, or notification window) would not automatically inherit protection or panic-hide participation.
6. **No Explicit "Fallback Privacy Mode" State**: On Linux and macOS 14+, Eave warns the user in Settings, but does not offer a cohesive Fallback Privacy Mode that suppresses sensitive toast previews/popups and coordinates main-window auto-hide with clear "Fallback active (not capture-excluded)" status.
7. **Wayland Global Shortcut Unreliability (`src/main/index.ts:49-72`)**: `globalShortcut.register()` only logs a `console.warn` on failure; the renderer is never notified that `Ctrl+Shift+H` (panic hide) or `Ctrl+Shift+C` (click-through unlock) failed to bind on Wayland, risking a false sense of quick-hide safety or temporary click-through lock-in.
8. **Composition-Frame Timing Window**: Electron's docs note `setContentProtection(true)` takes effect on the *next* compositor frame. When `ensureOverlayWindow()` creates or toggles protection and immediately calls `win.showInactive()` (`windows.ts:336-337`), a brief 1-frame flash is theoretically possible on Windows if protection was just toggled from `false` -> `true`.
9. **Overlay Workspace Pinning (`src/main/windows.ts:193`)**: `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` causes the overlay to follow the user into full-screen apps and secondary workspaces — desirable when natively excluded on Windows, but dangerous on Linux/macOS SCK if a user tries to isolate Eave on another workspace.

---

## 4. KWin Repository Technical Analysis

**Repository Audited:** [`https://github.com/henriquejsza/kwin-hide-from-screencast`](https://github.com/henriquejsza/kwin-hide-from-screencast)  
**Files Directly Inspected:** `README.md` and the complete 460-line unified diff `kwin-hide-from-screencast.patch`.

### 4.1 What the Repository Actually Is

`kwin-hide-from-screencast` is a **GPL-2.0-or-later C++ source-level backport patch** targeting **KWin 6.3.x** (tested on `v6.3.6`). It backports the core window-exclusion concept introduced upstream in **KDE Plasma 6.6** via [KDE Invent KWin MR !8442](https://invent.kde.org/plasma/kwin/-/merge_requests/8442) (later extended with persistent **Window Rules** in **KDE Plasma 6.7**).

### 4.2 Exact Source-Level Mechanism in the Compositing Pipeline

Inspecting `kwin-hide-from-screencast.patch` reveals the exact pipeline modifications across 10 KWin source files:

1. **Window Model & Recursive Transient Propagation (`src/window.h`, `src/window.cpp`)**:
   - Adds `bool m_excludeFromCapture = false` and Qt property `Q_PROPERTY(bool excludeFromCapture READ excludeFromCapture WRITE setExcludeFromCapture NOTIFY excludeFromCaptureChanged FINAL)`.
   - `Window::setExcludeFromCapture(bool)` recursively calls `window->setExcludeFromCapture(newExcludeFromCapture)` for every window in `m_transients`.
   - `Window::setTransientFor(Window *transientFor)` inherits `m_transientFor->excludeFromCapture()` automatically when a new transient child (dialog, popup, menu) attaches.
2. **User Actions & Scripting Hooks (`src/options.h`, `src/useractions.h/.cpp`, `src/workspace.h`, `src/scripting/workspace_wrapper.h/.cpp`)**:
   - Adds `Options::ExcludeFromCaptureOp` enum, right-click titlebar menu entry **More Actions -> Hide from Screencast** (`view-private` icon), global shortcut action `"Window Exclude From Capture"`, and KWin scripting slot `Workspace::slotWindowExcludeFromCapture()`.
   - Because `excludeFromCapture` is a writable `Q_PROPERTY` on `KWin::Window`, KWin JavaScript scripts (`workspace.windowList()`) can also inspect/toggle `window.excludeFromCapture` when loaded by KWin.
3. **Graphics Pipeline Filtering (`src/plugins/screencast/outputscreencastsource.cpp`, `regionscreencastsource.cpp`)**:
   - **Normal Fast Path (0% overhead)**: Normally, `OutputScreenCastSource::render()` and `RegionScreenCastSource::blit()` copy the already-composited `Compositor::self()->scene()->textureForOutput(m_output)` directly into the PipeWire DMABUF/SHM target framebuffer/QImage.
   - **Filtered Slow Path (when any shown window on that output has `excludeFromCapture() == true`)**:
     - `OutputScreenCastSource::render(QImage *)` allocates an offscreen `GLTexture` (`GL_RGBA8`) + `GLFramebuffer`, calls `renderFiltered(&offscreenTarget)`, and downloads pixels via `grabTexture()`.
     - `OutputScreenCastSource::render(GLFramebuffer *)` calls `renderFiltered(target)` directly.
     - `OutputScreenCastSource::renderFiltered()` clears the target to opaque black (`glClearColor(0.0, 0.0, 0.0, 1.0)`), iterates `workspace()->stackingOrder()`, skips any window where `window->excludeFromCapture()` is `true`, and individually renders every remaining visible window's `WindowItem` via `renderer->renderItem(renderTarget, viewport, windowItem, Scene::PAINT_WINDOW_TRANSFORMED, infiniteRegion(), WindowPaintData{})`.
     - `RegionScreenCastSource::blit(Output *)` performs the same stacking-order loop filtered by `windowGeom.intersects(m_region)`.

### 4.3 Critical Verification vs. README Claims

Evaluating the actual C++ diff against the README's claims exposes **7 major technical caveats**:

| Capability | README Claim | Actual Code Reality (Verified in `kwin-hide-from-screencast.patch`) |
| :--- | :--- | :--- |
| **Full-screen (output) & region capture** | "Works with all screen sharing tools - OBS, Discord, Google Meet, Zoom, etc." | **Confirmed for PipeWire Output & Region sources** on KWin Wayland, because OBS, Chromium/Meet, Zoom, and Discord all consume PipeWire frames from `xdg-desktop-portal-kde` -> KWin's `screencast` plugin. |
| **Individual-window capture** | Implied ("Hide any window from screen capture") | **NOT patched in this repo.** `windowscreencastsource.cpp` is untouched; if the user explicitly picks the window itself in the portal picker, it is still captured. |
| **Static screenshots (Spectacle / Portal)** | Not mentioned | **NOT excluded.** `src/plugins/screenshot/` (`ScreenShot2` D-Bus / XDG Screenshot portal) is untouched; static screenshots still capture excluded windows (also true in upstream Plasma 6.6). |
| **Child windows, dialogs, popups** | "Child windows (dialogs, popups) inherit the exclusion setting" | **Only true for Wayland/X11 transient children (`m_transientFor`).** Independent top-level windows (like Eave's `overlayWindow`, which has no `parent`) do **not** inherit exclusion from `controlWindow`. Desktop notifications owned by `plasmashell` never inherit it. |
| **XWayland applications** | Not explicitly analyzed | **Works for Wayland PipeWire screencasts**, because XWayland apps are managed as `KWin::Window` (`X11Window`) entries in `workspace()->stackingOrder()`. Does **not** protect against another XWayland app reading X11 buffers or running in a pure X11 session. |
| **Persistence across restarts** | "The setting persists for the session" | **Volatile (in-memory only).** The backport does **not** patch `src/rules.cpp` / Window Rules, so closing the window or logging out loses the flag. Persistent Window Rules only arrived natively in **KDE Plasma 6.7**. |
| **Rendering fidelity & HDR/effects** | "Zero performance impact" | Fast path has zero impact; **slow path incurs a full second scene render pass per screencast frame**, omits KWin compositor effects (blur, animations, wallpaper effects if not a window), omits HDR colorspace transforms (`ShaderTrait::TransformColorspace`), and `RegionScreenCastSource::blit` omits `beginFrame`/`endFrame` and buffer clear (risking stale-frame artifacts in region capture). |

### 4.4 Distribution, Maintenance & Integration Assessment

- **Installation requires recompiling and replacing `/usr/bin/kwin_wayland` + system libraries** (`cmake`, `sudo make install`), breaks on every distro KWin security/point update (e.g., `6.3.6` -> `6.3.7` or `6.4`), and carries a **GPL-2.0-or-later** license.
- **No client-facing Wayland protocol exists** in either the patch or upstream Plasma 6.6/6.7: KDE intentionally designed `excludeFromCapture` as a **user/compositor-controlled** property (not an app-controlled DRM/anti-capture flag).
- **Verdict on KWin Integration:** **Never recommend or automate patching KWin.** Instead:
  - On **KDE Plasma 6.6+**, guide users to the native titlebar menu (**More Actions -> Hide from Screencast**) or titlebar button.
  - On **KDE Plasma 6.7+**, guide users to create a persistent **System Settings -> Window Management -> Window Rules** entry matching Eave's window class (`WM_CLASS` / `app_id`) with **Exclude from capture = Force Yes** (this covers both `controlWindow` and `overlayWindow` automatically!).

---

## 5. Cross-Platform Native Capture-Exclusion Research

### 5.1 Windows

- **Electron API:** `BrowserWindow.setContentProtection(true)` ([Electron Docs](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)) calls Win32 [`SetWindowDisplayAffinity(HWND, DWORD)`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity).
- **Mechanism:** On **Windows 10 version 2004 (build 19041) and later** (including Windows 11), Electron passes `WDA_EXCLUDEFROMCAPTURE` (`0x00000011`). The Desktop Window Manager (**DWM**) composites the window normally onto the physical display output, but omits the window completely from DWM-mediated capture APIs (BitBlt/GDI desktop capture, DXGI Desktop Duplication, Windows Graphics Capture `WGC`, Zoom, Teams, Google Meet/Chrome, Discord, OBS Display Capture).
- **Pre-2004 Windows Fallback:** Builds `< 19041` fall back to `WDA_MONITOR` (`0x00000001`), rendering a **solid black rectangle** where the window sits instead of showing underlying desktop pixels.
- **API Constraints:**
  - `hWnd` **must be a top-level window** belonging to the calling process; child `HWND`s return `FALSE`. Every independent top-level `BrowserWindow` (`controlWindow`, `overlayWindow`, future windows) must call `setContentProtection(true)` individually.
  - Requires **DWM composition** (always enabled on Windows 10/11).
  - Takes effect on the **next DWM composition pass** (calling `show()` on the same tick can rarely expose 1 frame if toggled dynamically).
  - **Known Limitations:** Cannot stop physical cameras, HDMI/DisplayPort hardware capture cards, hypervisor/VM host screen capture (VMware/VirtualBox/Hyper-V host recording), kernel-mode display drivers, or certain RDP/Citrix/VDI host-side virtual display capture paths.

### 5.2 macOS

- **Electron API:** `BrowserWindow.setContentProtection(true)` maps to AppKit `[nsWindow setSharingType:NSWindowSharingNone]` ([Apple `NSWindow.sharingType`](https://developer.apple.com/documentation/appkit/nswindow/sharingtype-swift.property)).
- **The ScreenCaptureKit (SCK) Reality (macOS 12.3 -> 14 Sonoma -> 15 Sequoia+):**
  - Historically, `NSWindowSharingNone` blocked legacy CoreGraphics `CGWindowListCreateImage` screenshots and older screen-sharing clients.
  - Apple deprecated `CGWindowListCreateImage` in favor of **ScreenCaptureKit (`SCStream` / `SCContentFilter`)**, which captures directly from macOS's unified WindowServer compositing pipeline.
  - On **macOS 14 and 15+**, **ScreenCaptureKit ignores `NSWindowSharingNone` by default** when capturing a full display (`SCDisplay`), meaning Chromium/Google Meet, Zoom, Microsoft Teams, Discord, and OBS (`mac-capture` SCK source) **will capture Eave's protected overlay during full-desktop sharing**.
  - ScreenCaptureKit *does* support per-window/per-app exclusion via `SCContentFilter(display:excludingApplications:exceptingWindows:)`, **but only the capturing application** (e.g., OBS or Zoom) controls that filter — a target app like Eave cannot unilaterally force itself into another process's `SCContentFilter`.
  - **Bottom Line:** Neither Electron nor a native Swift/Objective-C addon can guarantee full-desktop capture exclusion against ScreenCaptureKit on modern macOS. Eave must continue reporting macOS as **Partial (app-dependent)** and rely on single-window sharing or Fallback Privacy Mode.

### 5.3 Linux

**Does Linux have a universal application-level API to exclude a window from all screen capture?**  
**No.** Electron's `setContentProtection()` is a documented no-op on Linux, and there is no cross-desktop Linux API or finalized Wayland protocol that allows a client application to self-exclude from screen capture.

| Linux Environment | Capture Pipeline | Can an App Self-Exclude? | What Is Realistically Achievable |
| :--- | :--- | :--- | :--- |
| **KDE Plasma / KWin (Wayland)** | `xdg-desktop-portal-kde` -> KWin `screencast` plugin -> PipeWire | **No** (compositor/user-controlled only) | **Native in Plasma 6.6+** (per-session via titlebar menu/shortcut) and **persistent Window Rules in Plasma 6.7+**. Filters Output & Region PipeWire streams (including XWayland windows); does not block Spectacle static screenshots. |
| **GNOME / Mutter (Wayland)** | `xdg-desktop-portal-gnome` -> `org.gnome.Mutter.ScreenCast` -> PipeWire | **No** | **No per-window exclusion in full-monitor shares.** Users must share a **single window / browser tab** via the portal picker, or use Eave's Fallback Privacy Mode (hide/panic-hide). |
| **Hyprland / niri (wlroots / custom Wayland)** | `xdg-desktop-portal-hyprland` / `wlr` / custom -> PipeWire | **No** (compositor rule only) | User-configured compositor rules (`windowrulev2 = noscreenshare` in Hyprland; `block-out-from "screencast"` in niri). |
| **X11 (any DE)** | Direct X server reads: `XGetImage`, `XShmGetImage`, `XComposite` + `XDamage` | **No** | X11 has zero client isolation; any X11 client can read the root framebuffer or redirected window pixmaps. No EWMH atom blocks capture. Only single-window sharing (of another app) or hiding Eave works. |
| **OBS & Meeting Apps on Linux** | PipeWire (`obs-pipewire`, WebRTC Chromium/Electron) on Wayland; `obs-xcomposite` / XSHM on X11 | Follows compositor / X11 rules above | Single-window capture of a *different* app cleanly omits Eave on Wayland and XComposite. Full-display capture includes Eave unless excluded by KWin 6.6+/Hyprland/niri rules or hidden. |

### 5.4 Extensibility to Other Desktop Platforms

A clean `CaptureProtectionProvider` interface isolates all OS-specific calls behind a platform adapter. Future platforms (e.g., a standardized Wayland `ext-image-capture-source` / content-protection protocol extension, COSMIC compositor rules, or future macOS APIs) can be added as a new adapter without altering UI, settings, or window orchestration.

---

## 6. Comparison Matrix

| Approach | Actual Capture Exclusion | Full-Screen Capture | Single-Window Capture (Other App / Self) | Wayland | X11 | Child Windows | Popups & Notifications | Persistence | Compatibility | Complexity | Maintenance Burden | Reliability & Key Limitations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Eave Current Implementation** | Win 10 2004+/11 overlay (default); main opt-in; macOS legacy only | Win 10 2004+: Excluded (overlay); macOS SCK: Visible; Linux: Visible | Other app: Excluded; Self: OS-dependent | No-op (honest warning) | No-op (honest warning) | Separate `BrowserWindow`s managed manually | DOM popups inherit window; tray OS-visible | Persisted in `settings.json` | Electron built-in | Low | Low | Unverified `void` call; `protectMainWindow` off by default; no sleep/wake hook |
| **2. Electron Built-In `setContentProtection`** | Win (DWM) + macOS legacy (`NSWindowSharingNone`) | Win 2004+: Yes; Win <2004: Black box; macOS SCK: No; Linux: No | Other app: Yes; Self: Win yes / macOS SCK no / Linux no | No-op | No-op | Must call per top-level `BrowserWindow` | DOM only; OS `Notification` NOT excluded | In-memory (reapply on create) | Built into Electron | Very Low | Very Low | Returns `void`; 1-frame composition lag; no Linux support |
| **3. Native Windows (`SetWindowDisplayAffinity` + verify)** | True DWM exclusion (`WDA_EXCLUDEFROMCAPTURE`) | Yes (GDI, DXGI, WGC, Zoom, Teams, Meet, OBS) | Other app: Yes; Self: Excluded/blank | N/A | N/A | Per top-level `HWND` only (fails on child `HWND`) | DOM only; Windows Toast Notifications NOT excluded | Per-`HWND` (reapply on recreate/wake) | Win 10 2004+ (19041+) & Win 11 | Low–Med (native verify optional) | Low | Bypassed by hardware capture cards, VM hosts, kernel drivers |
| **4. Native macOS (`NSWindowSharingNone` / SCK)** | Legacy `CGWindowList` only | **Fails** on macOS 14+ ScreenCaptureKit apps | Other app: Yes; Self: Captured by SCK | N/A | N/A | Per `NSWindow` | DOM only; macOS `UNUserNotification` NOT excluded | Per-`NSWindow` | macOS 10.5+ (degraded on 14+) | Low | Low | Cannot block SCK unless capturing app adds Eave to `SCContentFilter` |
| **5. KWin `kwin-hide-from-screencast` (Backport Patch) vs Native Plasma 6.6+/6.7+** | True PipeWire Output/Region exclusion (compositor-side) | Yes for PipeWire Output/Region (OBS, Meet, Zoom, Discord) | Other app: Yes; Self: Backport does **not** filter `WindowScreenCastSource` | **Yes** (KWin Wayland incl. XWayland) | **No** (pure X11) | Transient children (`m_transientFor`) only; independent windows need separate rule | Transient popups yes; `plasmashell` notifications **no**; Spectacle screenshots **no** | Patch: Session only; Plasma 6.7+: Persistent Window Rules | Patch: KWin 6.3.x only; Native: Plasma 6.6+/6.7+ | Very High (patch) / Zero in Eave (native rules) | Extreme (patch breaks on every update) / Low (native guidance) | Never ship compositor patches; guide users to native Plasma 6.6+/6.7+ rules |
| **6. GNOME / Mutter Options** | None for full-monitor shares | **No** (Mutter has no per-window exclusion) | **Yes** when sharing a single window/tab via portal | Single-window sharing only | N/A | N/A | OS notifications (`gnome-shell`) visible in monitor share | N/A | GNOME Wayland | Low (UX guidance) | Very Low | Must rely on single-window sharing or Fallback Privacy Mode |
| **7. X11-Specific Options** | **None** | **No** (`XGetImage` / `XShm` reads full root) | Other app via `XComposite`: Yes; Self: Captured | N/A | **No exclusion possible** | N/A | Visible in root capture | N/A | X11 | N/A | N/A | Fundamentally insecure capture model; fallback hiding required |
| **8. Fallback Privacy Mode (Hide + Suppress Sensitive UI)** | **Not capture exclusion** — removes UI from screen completely | Window absent because hidden | Absent because hidden | **Yes** | **Yes** | All registered Eave windows hidden | Suppresses sensitive previews/popups | User-configurable (`autoHideMainOnListen`) | Universal (all OS/DEs) | Low | Low | User cannot see hidden overlay locally; relies on tray/hotkey/phone companion for reading |

---

## 7. Proposed Eave Cross-Platform Privacy Architecture

Rather than adding heavy dependencies or scattering privacy flags across `windows.ts`, `platform.ts`, `ipc.ts`, and React panels, Eave should consolidate its existing modules into **one unified main-process privacy subsystem** with clean platform adapters:

```mermaid
flowchart TD
    UI["Renderer UI (Settings / Header / Overlay)"] <--> IPC["IPC Boundary (privacy:get-status, privacy:set-policy)"]
    IPC <--> PM["PrivacyManager (Single Source of Truth)"]
    PM --> CD["PrivacyCapabilityDetector (extends src/main/platform.ts)"]
    PM --> REG["ManagedWindowRegistry (control, overlay, future windows)"]
    PM --> WVM["WindowVisibilityManager (hide, panic, auto-hide, restore)"]
    PM --> SNM["SensitiveNotificationManager (preview suppression / redaction)"]
    PM --> CPP["CaptureProtectionProvider Interface"]
    CPP --> WIN["WindowsCaptureProtection (setContentProtection + optional GetWindowDisplayAffinity check)"]
    CPP --> MAC["MacOSCaptureProtection (NSWindowSharingNone + SCK honest caveat)"]
    CPP --> LIN["LinuxCaptureProtection (No-op + KDE 6.6+/6.7+ / Hyprland rule guidance)"]
    PM -.-> PMON["Lifecycle Hooks (ready-to-show, show, restore, display-metrics-changed, display-removed, powerMonitor resume/unlock)"]
```

### 7.1 Integration with Existing Eave Modules

- **Retain & Evolve `src/main/platform.ts`** into `PrivacyCapabilityDetector`: keep the pure `detectPlatformCapabilities()` function (preserving 100% unit testability) and enrich Linux detection with KDE Plasma version inspection (e.g., reading `KDE_SESSION_VERSION` / `kwin_wayland --version` safely once at startup) so Plasma 6.6+/6.7+ users get exact native Window Rules instructions while older KDE/GNOME users get accurate fallback guidance.
- **Extract Privacy Orchestration from `src/main/windows.ts`** into `src/main/privacy/PrivacyManager.ts`:
  - Maintains a `ManagedWindowRegistry` (`Map<WindowRole, BrowserWindow>` where `WindowRole = "control" | "overlay" | "dialog" | "auth"`) so **every** Eave window (current and future) automatically receives policy application, lifecycle re-assertion, and panic-hide participation.
  - Defines `CaptureProtectionProvider`:
    - `applyToWindow(win: BrowserWindow, enabled: boolean): ProtectionApplyResult`
    - `verifyWindow(win: BrowserWindow): boolean | null` (`null` = platform cannot verify)
  - **Windows Adapter (`WindowsCaptureProtection`)**: Calls `win.setContentProtection(enabled)` before first show and waits one microtask/frame if toggling on a visible window. Without a native addon, `verifyWindow()` honestly returns `null` -> status `native-requested-unverified` (on Win 10 2004+); with an optional Win32 `GetWindowDisplayAffinity` readback, returns `native-active-verified`.
  - **macOS Adapter (`MacOSCaptureProtection`)**: Calls `win.setContentProtection(enabled)`, reports `native-requested-unverified` / `partial` with explicit ScreenCaptureKit caveat, and manages `app.dock.hide()` cleanly.
  - **Linux Adapter (`LinuxCaptureProtection`)**: Does not pretend `setContentProtection` works; reports `native-unavailable` and activates **Fallback Privacy Mode** options plus DE-specific guidance (GNOME single-window share; KDE 6.6+/6.7+ native Exclude from Screencast / Window Rules; Hyprland `noscreenshare`).
- **Centralize Visibility & Panic State (`WindowVisibilityManager`)**:
  - Replaces ad-hoc `panicHidden` globals in `windows.ts:16-18`.
  - Fixes the `second-instance` accidental reveal (`src/main/index.ts:94-96`): if `panicHidden === true`, a second-instance launch ignores restore rather than popping `controlWindow` open mid-presentation.
  - On Windows 10 2004+/11 where native exclusion works cleanly, consider defaulting both overlay and main window to protected (or clearly warning when main window is unprotected).
- **Lifecycle Hooks**:
  - Hook `powerMonitor.on("resume")` and `powerMonitor.on("unlock-screen")` to re-apply protection across all registered windows.
  - Add `display-removed` cleanup symmetrically to `controlWindow` (currently only `overlayWindow` has it).
  - Report `globalShortcut.register()` failures to the renderer (`shortcutStatus`) so the UI never promises `Ctrl+Shift+H` or `Ctrl+Shift+C` works on Wayland if the session rejected the grab.
- **`SensitiveNotificationManager`**:
  - Enforces a single policy gate for any future OS desktop notifications or in-app alerts: while Privacy Mode or a live session is active, **never emit OS-level desktop notifications** with transcript or answer text, and suppress non-essential in-app popovers/toasts on unprotected windows.

### 7.2 Honest 6-State Privacy Status Model

Replace the current 3-value static `captureProtection` enum (`supported | partial | unsupported`) with a **runtime per-window + aggregate status model** that never conflates hiding with capture exclusion:

| Status Code | Meaning | UI Badge Tone | Example Trigger |
| :--- | :--- | :--- | :--- |
| `native-active-verified` | Native OS capture exclusion applied **and** programmatically verified | Success (green) | Windows 10 2004+/11 with `GetWindowDisplayAffinity` returning `WDA_EXCLUDEFROMCAPTURE` |
| `native-requested-unverified` | Supported OS API called without error, but OS/Electron cannot confirm runtime enforcement | Info / Accent (blue/lavender) | Windows 10 2004+/11 via Electron `setContentProtection(true)` without native readback, or macOS legacy |
| `native-unavailable` | OS/compositor provides no client capture-exclusion API | Warning (amber) | Linux (GNOME Wayland, KDE Wayland, X11), macOS 14+ ScreenCaptureKit full-desktop share |
| `fallback-active` | Native exclusion unavailable; Fallback Privacy Mode (auto-hide / panic-hide / preview suppression) is active | Neutral / Accent with explicit label `"Hidden (fallback)"` | User enabled Fallback Privacy Mode on Linux/macOS — **never labelled "Protected"** |
| `protection-failed` | Native API threw or verification returned mismatch | Error (red) | `setContentProtection` threw or Win32 affinity reset after driver crash |
| `disabled` | User explicitly turned off capture protection | Neutral (muted) | User toggled protection off in `Settings -> Privacy` |

---

## 8. Recommended Fallback Behaviour

When native capture exclusion is unavailable or unreliable (Linux GNOME/X11, macOS 14+ SCK full-desktop capture):

1. **Clear Recommendation First**: Guide the user to share a **single application window or browser tab** rather than the entire monitor — this is the strongest zero-compromise workflow on GNOME Wayland, X11, and macOS SCK.
2. **One-Action Fallback Privacy Mode**:
   - Auto-hide `controlWindow` when live listening starts (existing `autoHideMainOnListen`, with `backgroundThrottling: false` keeping microphone, call audio, Whisper STT, and LLM streaming running uninterrupted).
   - Provide Panic Hide (`Ctrl/Cmd+Shift+H` + Tray **Hide / Restore All**) to hide every registered Eave window instantly without stopping the session.
   - Disable `setVisibleOnAllWorkspaces(true)` when the user opts into workspace isolation on Linux/macOS, so moving Eave to a separate workspace keeps it off the shared workspace.
   - Suppress sensitive answer/transcript previews in any OS notifications or transient popups.
3. **What Must NEVER Be Treated as a Security Boundary**:
   - **Window opacity (`72%–100%`)**: Low opacity makes answers harder to read locally while remaining completely visible (and enhanceable) in recordings.
   - **Off-screen positioning**: Unreliable across Wayland (compositors clamp coordinates), multi-monitor layouts, and `Alt+Tab` / overview thumbnails.
   - **Taskbar / Dock hiding (`skipTaskbar`, `app.dock.hide`)**: Hides chrome, not rendered window pixels.
   - **Workspace switching (alone)**: Fails whenever `setVisibleOnAllWorkspaces(true)` is active or when the user switches back momentarily.
4. **Honest Copy**: Always display `"Fallback mode active — Eave windows are hidden rather than excluded from capture"` rather than `"Screen-capture protected"`.

---

## 9. Realistic Testing & Verification Matrix

### 9.1 Test Execution Tiers

| Tier | Where It Runs | What It Can Verify | What It Cannot Verify |
| :--- | :--- | :--- | :--- |
| **CI Automated (Unit)** | GitHub Actions / local `npm test` | `detectPlatformCapabilities`, `PrivacyManager` state machine, status transitions, `clampOverlayBounds`, secret redaction, settings persistence | Real DWM / WindowServer / Mutter / KWin compositing |
| **Local Electron Automated (Pixel Verification)** | Dedicated physical/VM test runners per OS | Capturing full screen via an **external** OS capture tool (`ffmpeg`/GDI/WGC on Windows, `screencapture`/SCK CLI on macOS, `grim`/`gnome-screenshot`/OBS PipeWire on Linux) while Eave displays a known solid sentinel color/QR/pattern, then asserting pixel/color absence in the external capture | Must **NOT** substitute Electron's own `desktopCapturer` for external apps — `desktopCapturer` runs inside Eave's process/Chromium stack and may differ from Zoom/Teams/OBS |
| **Manual Real-App QA** | Physical target machines (Win 10 2004+, Win 11, macOS 14/15, Ubuntu GNOME Wayland/X11, KDE Plasma 6.6+/6.7+ Wayland) | Live self-calls with Zoom, Google Meet, Microsoft Teams, Discord, OBS; multi-monitor hotplug; sleep/wake; `Ctrl+Shift+H` / `Ctrl+Shift+C` under Wayland | Cannot be mocked |

### 9.2 Cross-OS & Capture Scenario Matrix

| OS / Session | Capture App / Method | Target Scope | Eave UI Under Test | Expected Result | Evidence to Collect | Pass/Fail Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Windows 10 (2004+) / Windows 11** | OBS (Display Capture / WGC), Zoom, Meet (Chrome), Teams, Discord | Full Desktop | Overlay (`contentProtection: true`) + Main (`protectMainWindow: true`) + Dialogs/Toasts | Visible locally; **omitted** from captured stream (underlying desktop visible) | Side-by-side local photo/reference + external recording frame + pixel sentinel check | **Pass** if 0 sentinel pixels appear in external capture across idle, streaming, dialog open, and post-resize |
| **Windows 10 (2004+) / Windows 11** | OBS / Zoom | Full Desktop after Sleep/Wake & Monitor Hotplug | Overlay + Main Window | Protection re-asserted; no flash on wake or monitor move | Recording spanning monitor disconnect/reconnect & display scale change | **Pass** if Eave never flashes into external stream |
| **macOS 14 / 15+** | Legacy `screencapture` vs ScreenCaptureKit (Chrome Meet, Zoom, OBS SCK) | Full Desktop vs Single Window (other app) | Overlay + Main Window | Full-desktop SCK **expected to capture Eave** (OS limitation); Single-window share of another app omits Eave; Eave UI must show **Partial (app-dependent)** | SCK recording + Settings Privacy screenshot | **Pass** if Eave accurately warns user and never shows green "Protected" for SCK full-desktop share |
| **Ubuntu GNOME (Wayland)** | PipeWire (`xdg-desktop-portal-gnome`) via Chrome Meet, OBS, Discord | Full Monitor vs Single Window | Overlay + Main Window + Panic Hide (`Ctrl+Shift+H`) | Full-monitor captures Eave (honestly reported as **Unsupported**); Single-window share of another app omits Eave; Panic Hide hides both while audio continues | PipeWire recording + Settings screenshot + audio transcript log while hidden | **Pass** if honest warning shown, single-window omits Eave, and Panic/Tray hides cleanly without dropping audio |
| **Ubuntu GNOME (X11)** | OBS (`obs-xcomposite`, `xshm`), Chrome Meet | Full Screen vs Single Window | Overlay + Main Window | Full-screen XSHM captures Eave; Single-window XComposite of another app omits Eave | Recording + Settings screenshot | **Pass** if reported **Unsupported** and Fallback hide works |
| **KDE Plasma 6.6+ / 6.7+ (Wayland)** | PipeWire (`xdg-desktop-portal-kde`) via OBS, Chrome Meet | Full Output & Region (with native KWin Exclude rule) vs Spectacle screenshot | Overlay + Main Window (with Window Rule matching Eave) | Native KWin rule omits Eave from Output/Region PipeWire streams; Spectacle static screenshot still captures Eave | OBS/Meet PipeWire frame + Spectacle screenshot | **Pass** if KWin rule hides both windows in PipeWire stream and Eave docs accurately note Spectacle caveat |

---

## 10. Security & Privacy Threat Model

### 10.1 Four Distinct Security Properties (Do Not Conflate)

1. **Best-Effort Capture Exclusion** (e.g., Windows `WDA_EXCLUDEFROMCAPTURE`, KDE KWin `excludeFromCapture`): Asks the OS compositor to omit Eave's pixels from standard screen-capture streams while remaining locally visible. **Usability/privacy convenience — NOT DRM or anti-surveillance.**
2. **Hiding Eave's Interface** (`.hide()`, Panic Hide, Auto-Hide): Removes Eave's windows from the display completely. Protects against screen sharing *and* shoulder surfing while hidden, at the cost of local visibility.
3. **Protecting Sensitive Data from Other Processes**: OS memory isolation, encrypted API key storage (`safeStorage`), IPC input validation, secret redaction in logs/errors (`redactSecrets`). Independent of screen capture.
4. **Preventing Physical Observation**: Preventing cameras, reflections, or people behind the user from seeing the screen. Software **cannot** solve this.

### 10.2 Threat Coverage Matrix

| Threat / Capture Vector | Windows (`WDA_EXCLUDEFROMCAPTURE`) | macOS (`NSWindowSharingNone`) | Linux GNOME / X11 | KDE Plasma 6.6+ Native Rule | Fallback Hide (`.hide()`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Normal desktop recording (OBS, OS recorder) | Protected (DWM) | Bypassed by SCK (macOS 14+) | Not protected | Protected (PipeWire Output/Region; not Spectacle) | Protected (not drawn) |
| Video-conferencing full-screen share (Zoom, Meet, Teams, Discord) | Protected (DWM) | Bypassed by SCK (macOS 14+) | Not protected | Protected (PipeWire Output/Region) | Protected (not drawn) |
| Video-conferencing single-window share (other app) | Protected | Protected | Protected | Protected | Protected |
| Remote desktop (RDP/VNC/AnyDesk) & VM host capture | **Often NOT protected** (host/virtual display captures full framebuffer) | **Not protected** | **Not protected** | **Not protected** (host/VM) | Protected while hidden |
| Hardware capture cards (HDMI/DP splitter) | **Not protected** | **Not protected** | **Not protected** | **Not protected** | Protected while hidden |
| Physical camera / shoulder surfing | **Not protected** | **Not protected** | **Not protected** | **Not protected** | Protected while hidden |
| Malicious software with admin/root/kernel privileges | **Not protected** (can patch/read GPU/DWM memory or inject DLL) | **Not protected** | **Not protected** | **Not protected** | **Not protected** (can read process memory) |
| Accidental disclosure via OS notifications / tray / errors | **Not protected** unless suppressed by `SensitiveNotificationManager` | **Not protected** unless suppressed | **Not protected** unless suppressed | **Not protected** unless suppressed | Protected if OS notifications suppressed |

---

## 11. Performance & Maintainability Assessment

| Factor | Electron Built-In (`setContentProtection`) | Optional Tiny Win32 Native Addon (`GetWindowDisplayAffinity`) | Compositor-Specific Patch (KWin Patch) |
| :--- | :--- | :--- | :--- |
| **CPU / Memory Overhead** | Negligible (single OS flag per window; zero polling) | Negligible (<1ms check on window show/wake) | High during active capture (second full OpenGL scene render pass per frame in KWin) |
| **Native Dependencies & Packaging** | **Zero** (`electron-builder` builds pure JS/TS for Win/macOS/Linux AppImage) | Adds `node-gyp` / N-API C++ build + Windows-only prebuild matrix | Impossible to package in AppImage; requires root `sudo make install` into `/usr` |
| **Elevated Privileges Required** | None | None | Root (`sudo`) required |
| **Electron Upgrade Risk** | Very low (official stable Electron API) | Low–Medium (N-API ABI-stable, but adds CI cross-compile complexity) | Extreme (breaks on every KDE Plasma / KWin minor update) |
| **Recommendation** | **Primary mechanism** on Windows & macOS legacy | **Defer until post-MVP** (only justified if Windows users report silent `SetWindowDisplayAffinity` failures that need runtime readback verification) | **Reject permanently** as a dependency; document native Plasma 6.6+/6.7+ rules instead |

---

## 12. Prioritised Recommendations

- **P0 (Critical Integrity & Reveal Prevention):**
  1. Guard `app.on("second-instance")` (`src/main/index.ts:94-96`) so launching a second instance while `panicHidden === true` does not accidentally pop `controlWindow` onto a shared screen.
  2. Surface `globalShortcut.register()` failures from `src/main/index.ts:62-71` to the renderer so Wayland users are explicitly informed if `Ctrl+Shift+H` or `Ctrl+Shift+C` could not be globally bound (and reminded to use the tray menu).
  3. Add `powerMonitor` (`resume`, `unlock-screen`) and `controlWindow` `display-removed` re-assertion hooks.
- **P1 (Unified Architecture & Honest Status Model):**
  4. Consolidate `platform.ts` and privacy methods in `windows.ts` behind a unified `PrivacyManager` + `CaptureProtectionProvider` adapters + `ManagedWindowRegistry`.
  5. Adopt the **6-state honest status model** (`native-active-verified`, `native-requested-unverified`, `native-unavailable`, `fallback-active`, `protection-failed`, `disabled`) so Windows Electron calls accurately show `Requested (unverified)` until verified, and Fallback Mode never shows a green "Protected" badge.
  6. On Windows 10 2004+/11, make `protectMainWindow` opt-out (or prominently warn when `controlWindow` is unprotected while `overlayWindow` is protected).
- **P2 (Fallback & Linux UX Polish):**
  7. Add an explicit **Fallback Privacy Mode** toggle for Linux/macOS (auto-hides main window, disables `setVisibleOnAllWorkspaces` if workspace isolation is desired, suppresses transient UI previews, and keeps audio/STT/LLM running).
  8. Detect KDE Plasma 6.6+ vs 6.7+ in `PrivacyCapabilityDetector` to give accurate, version-specific native **Hide from Screencast** / **Window Rules** guidance (including exact `WM_CLASS` / app ID).
  9. Add `SensitiveNotificationManager` guardrails so no future feature can leak answers/transcripts via OS `Notification` APIs.
- **P3 (Optional Future Hardening):**
  10. Evaluate a tiny Windows-only N-API `GetWindowDisplayAffinity` readback check if real-world Windows telemetry shows silent affinity drops, and track upstream Wayland capture-exclusion protocol standardization.

---

## 13. Phased Implementation Roadmap (Future Work — Not Implemented Here)

- **Phase A — Lifecycle & Reveal-Guard Hardening (Small, Low Risk):**
  - Guard `second-instance` against `panicHidden`, wire `powerMonitor` `resume`/`unlock-screen`, add `display-removed` on `controlWindow`, and expose `globalShortcut` registration status to Settings -> Keyboard shortcuts & Privacy.
- **Phase B — Unified `PrivacyManager` & 6-State Status Model:**
  - Introduce `src/main/privacy/PrivacyManager.ts`, `ManagedWindowRegistry`, and `Windows`/`MacOS`/`Linux` `CaptureProtectionProvider` adapters backed by `src/main/platform.ts`.
  - Update `SettingsPanel.tsx` and `OverlayApp.tsx` to render the 6-state honest status model.
- **Phase C — Fallback Privacy Mode & `SensitiveNotificationManager`:**
  - Implement explicit Fallback Privacy Mode presets for Linux/macOS, workspace-isolation toggle (`setVisibleOnAllWorkspaces`), and centralized notification-preview gating.
  - Enhance KDE Plasma 6.6+/6.7+ detection with exact native Window Rules instructions.
- **Phase D — Cross-Platform Real-Capture Verification Suite:**
  - Execute external-capture pixel sentinel tests on Windows 10/11, macOS 14/15+, Ubuntu GNOME Wayland/X11, and KDE Plasma 6.6+/6.7+ Wayland against OBS, Chrome/Meet, Zoom, Teams, and Discord.

---

## 14. References & Source Links

1. **Eave Repository (Audited Local Source):**
   - `src/main/index.ts`, `src/main/windows.ts`, `src/main/platform.ts`, `src/main/tray.ts`, `src/main/settings.ts`, `src/main/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/control/ControlApp.tsx`, `src/renderer/src/control/SettingsPanel.tsx`, `src/renderer/src/overlay/OverlayApp.tsx`, `src/renderer/src/components/ui.tsx`.
2. **KWin Hide from Screencast (Backport & Upstream):**
   - Backport repository: https://github.com/henriquejsza/kwin-hide-from-screencast (`README.md`, `kwin-hide-from-screencast.patch`)
   - Upstream KDE KWin MR !8442 (Plasma 6.6 `excludeFromCapture`): https://invent.kde.org/plasma/kwin/-/merge_requests/8442
   - KDE Plasma 6.7 Window Rules integration (follow-up KWin MRs, e.g. !8828): https://invent.kde.org/plasma/kwin/-/merge_requests/8828
3. **Electron Official Documentation:**
   - `BrowserWindow.setContentProtection(enable)`: https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows
4. **Windows Official Documentation:**
   - Win32 `SetWindowDisplayAffinity` (`WDA_NONE`, `WDA_MONITOR`, `WDA_EXCLUDEFROMCAPTURE`): https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity
   - Win32 `GetWindowDisplayAffinity`: https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindowdisplayaffinity
5. **macOS Official Documentation:**
   - AppKit `NSWindow.sharingType` (`NSWindowSharingNone`): https://developer.apple.com/documentation/appkit/nswindow/sharingtype-swift.property
   - Apple ScreenCaptureKit (`SCStream`, `SCContentFilter`): https://developer.apple.com/documentation/screencapturekit
6. **Linux / Wayland / PipeWire / X11 References:**
   - XDG Desktop Portal ScreenCast specification: https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html
   - Wayland `ext-image-capture-source-v1` protocol: https://wayland.app/protocols/ext-image-capture-source-v1

---

## Final Verdict

| Verdict Question | Direct Engineering Answer |
| :--- | :--- |
| **1. What should we retain from the current implementation?** | Retain `src/main/platform.ts`'s pure capability detector, `src/main/windows.ts`'s pre-show `setContentProtection` + display/show/restore lifecycle hooks, `backgroundThrottling: false`, atomic `settings.json` persistence with `safeStorage` encryption, honest Linux/macOS UI messaging, and tray + panic-hide recovery. |
| **2. What should we improve?** | Consolidate privacy logic into a unified `PrivacyManager` with a `ManagedWindowRegistry` and 6-state honest status model; fix the `second-instance` panic-hide bypass; add `powerMonitor` sleep/wake and `controlWindow` `display-removed` hooks; report failed Wayland global shortcuts to the UI; add an explicit Fallback Privacy Mode and `SensitiveNotificationManager`. |
| **3. What can be reused directly from Electron?** | `BrowserWindow.setContentProtection()`, `setIgnoreMouseEvents()`, `setVisibleOnAllWorkspaces()`, `app.dock.hide()`, `powerMonitor`, `screen` topology events, `safeStorage`, and `Tray`. |
| **4. What would require native platform-specific code?** | Only **optional runtime verification** on Windows (`GetWindowDisplayAffinity` via a tiny N-API addon) if we want `native-active-verified` instead of `native-requested-unverified`. No native code can bypass macOS ScreenCaptureKit or add capture exclusion to GNOME/Mutter or X11. |
| **5. Is the KWin project useful as a direct dependency, an optional integration, or primarily an architectural reference?** | **Primarily an architectural reference** (the repo itself is a GPL C++ patch for KWin 6.3.x that must never be installed or recommended to users). **Upstream native KDE Plasma 6.6+ / 6.7+** is useful as an **optional user-guided desktop integration** via built-in Window Rules. |
| **6. What can we realistically guarantee on each platform?** | **Windows 10 2004+/11:** Strong best-effort DWM capture exclusion for all protected top-level windows (not immune to hardware capture/VMs/kernel tools). **macOS:** Legacy `CGWindowList` blocking only; **cannot** guarantee exclusion from macOS 14+ ScreenCaptureKit full-desktop sharing (single-window sharing or fallback hiding required). **GNOME Wayland:** No full-monitor exclusion; single-window sharing or fallback hiding only. **KDE Wayland:** No app-controlled exclusion; native compositor-controlled exclusion available to users on Plasma 6.6+ (persistent rules in 6.7+). **X11:** No capture exclusion possible; single-window sharing (other app) or fallback hiding only. |
| **7. What is the best architecture for Eave to maintain long-term?** | A lightweight, zero-native-dependency-by-default **`PrivacyManager` + `CaptureProtectionProvider` adapter architecture** in `src/main/privacy/`, backed by Electron's built-in APIs, honest 6-state status reporting, strict fallback hiding, and single-window-sharing guidance where compositors disallow self-exclusion. |
