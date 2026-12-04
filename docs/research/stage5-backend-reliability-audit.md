# Eave Stage 5: Backend, Electron Reliability, Security & Integration Hardening Audit

**Date:** 2026-12-04
**Branch:** `main` (base commit `90dbb2b`)
**Target Platform:** Ubuntu Linux / GNOME Wayland (secondary reference: Windows / macOS where desktop APIs differ cleanly; KDE Plasma and KWin are out of scope for Eave's primary desktop target)

---

## 1. Executive Summary

This report documents the complementary **backend, Electron main-process, IPC, AI provider, audio/STT lifecycle, persistence, security, and Linux packaging/startup** audit and hardening performed alongside Stage 5 frontend work.

Eight confirmed defects (3 High, 4 Medium, 1 Low) were fixed with minimal, targeted patches, verified with 7 new Stage 5 regression tests (`tests/stage5Hardening.test.ts`), full Node TypeScript checks, ESLint on all touched files, a production `electron-vite build`, and an isolated Electron production smoke test.

---

## 2. Scope & Subsystems Audited

| Subsystem | Files Audited |
|---|---|
| Electron Main, Windows & Platform | `src/main/index.ts`, `src/main/windows.ts`, `src/main/appIcon.ts`, `src/main/tray.ts`, `src/main/safeIpc.ts` |
| IPC Validation & Preload Surface | `src/shared/ipcValidation.ts`, `src/main/ipc.ts`, `src/preload/index.ts` |
| Settings, Diagnostics & Career Persistence | `src/main/settings.ts`, `src/main/diagnostics.ts`, `src/main/careerStore.ts` |
| AI Providers & Career Workflows | `src/main/llm/providerService.ts`, `src/main/llm/index.ts`, `src/main/llm/careerLlm.ts`, `src/main/llm/budget.ts`, `src/main/llm/prompt.ts` |
| Audio Capture, Local Whisper & Pipeline | `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/localWhisperClient.ts`, `src/renderer/src/lib/stt.ts`, `src/renderer/src/lib/pipeline.ts` |
| Packaging & Startup | `electron-builder.yml`, `out/main/index.js`, `out/preload/index.js` |

---

## 3. Confirmed Findings & Fixes Applied

### [HIGH-1] Unvalidated `shell.openExternal(url)` and Missing Navigation Guards
- **Files:** `src/main/windows.ts`, `src/shared/ipcValidation.ts`
- **Root Cause:**
  1. `createControlWindow()` passed raw `url` straight to `shell.openExternal(url)` inside `setWindowOpenHandler` without validating the scheme via `isAllowedExternalUrl(url)`.
  2. `createOverlayWindow()` had no `setWindowOpenHandler`.
  3. Neither `controlWindow` nor `overlayWindow` installed a `will-navigate` handler to block top-level navigation to external origins, `javascript:`/`data:` URLs, or arbitrary local `file://` paths (e.g., via drag-and-drop).
- **Fix:**
  - Added pure URL validator `isAllowedAppNavigationUrl(rawUrl, opts)` in `src/shared/ipcValidation.ts` allowing only bundled renderer files (`control.html`, `overlay.html`, `index.html` under `out/renderer/`) in production or exact `devOrigin` in dev, rejecting `..` traversal, control chars, `javascript:`, `data:`, and external origins.
  - Added `attachWindowNavigationGuards(win)` in `src/main/windows.ts` and attached it to both `controlWindow` and `overlayWindow`, gating `shell.openExternal` on `isAllowedExternalUrl(url)` and cancelling disallowed `will-navigate` transitions.

### [HIGH-2] Cross-Provider Credential Leakage (`openai` -> `openai-compatible`)
- **File:** `src/main/llm/providerService.ts`
- **Root Cause:** `resolveOpenAiCompatibleTarget` fell back to `settings.apiKeys.openai` whenever `settings.apiKeys["openai-compatible"]` was empty (`settings.apiKeys["openai-compatible"] || settings.apiKeys.openai`). Configuring `openai-compatible` with a third-party base URL and no custom API key would silently transmit the user's OpenAI API key to that custom endpoint.
- **Fix:** Removed the fallback so `openai-compatible` reads strictly `(settings.apiKeys["openai-compatible"] || "").trim() || "none"`.

### [HIGH-3] Overbroad Renderer Capabilities (`sandbox: false` & Overlay Capture Permissions)
- **Files:** `src/main/windows.ts`, `src/main/index.ts`
- **Root Cause:**
  1. Compiled `out/preload/index.js` uses only sandbox-safe `electron` APIs (`clipboard`, `contextBridge`, `ipcRenderer`), yet both `controlWindow` and `overlayWindow` set `sandbox: false` and omitted explicit `nodeIntegration: false` / `webviewTag: false`.
  2. `setPermissionRequestHandler` and `setDisplayMediaRequestHandler` in `src/main/index.ts` allowed `"media"` / `"display-capture"` for `overlayWindow` as well as `controlWindow`, and omitted `setPermissionCheckHandler`.
- **Fix:**
  - Enabled `sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`, and `webviewTag: false` on both windows in `src/main/windows.ts`.
  - Restricted `setPermissionRequestHandler`, `setPermissionCheckHandler`, and `setDisplayMediaRequestHandler` strictly to `controlWindow`'s `WebContents` / `mainFrame` in `src/main/index.ts`.

### [HIGH-4] Main-Process Crash on Disposed `WebFrameMain` During IPC Broadcasts
- **Files:** `src/main/safeIpc.ts`, `src/main/windows.ts`, `src/main/index.ts`, `src/main/settings.ts`, `src/main/diagnostics.ts`, `src/main/tray.ts`, `src/main/ipc.ts`, `src/main/careerStore.ts`
- **Root Cause:** Main-process callers checked only `!win.isDestroyed()` before calling `win.webContents.send(...)`. During hide/close/shutdown transitions (reproduced live during smoke testing in `broadcastPrivacyStatus`), the renderer's `mainFrame` can be disposed before `isDestroyed()` becomes `true`, throwing `Error: Render frame was disposed before WebFrameMain could be accessed`.
- **Fix:** Added `safeSendToWebContents(wc, channel, ...args)` in `src/main/safeIpc.ts` verifying `!wc.isDestroyed()`, `!wc.isCrashed?.()`, and truthy `mainFrame` wrapped in `try/catch`, and migrated all main-process `.webContents.send(...)` calls to use it.

### [MEDIUM-1] Async MediaStream / AudioContext Resource Leaks on Interrupted Start
- **File:** `src/renderer/src/lib/audio.ts`
- **Root Cause:** Calling `stop()` on `AudioEngine` or `AudioProbe` while `await openMicrophoneStream()` or `await openSystemAudioStream()` was pending (for example, cancelling mid GNOME Wayland permission/portal prompt) left the resolved `MediaStream` tracks running and (in `AudioProbe`) constructed a fresh `AudioContext` after `stop()` returned.
- **Fix:** Added monotonic `startSeq` counters to `AudioEngine` and `AudioProbe` (incremented on `start()` and `stop()`). Every `await` point re-checks `seq === this.startSeq` (and `!this.stopping`), stopping resolved tracks immediately and aborting setup without emitting false error banners.

### [MEDIUM-2] Unbounded Whisper Queue, Zombie Crashed Workers & Missing Timeout/Abort Cleanup
- **Files:** `src/renderer/src/lib/localWhisperClient.ts`, `src/renderer/src/lib/stt.ts`, `src/renderer/src/lib/pipeline.ts`
- **Root Cause:**
  1. `localWhisperClient.ts` cleared the `worker` variable on `onerror` / `onmessageerror` without calling `w.terminate()`, leaving broken worker instances allocated.
  2. Warmup and transcribe requests had no timeout or `AbortSignal` cleanup, retaining pending entries and promises indefinitely on hung inference or mid-session cancellation.
  3. `Pipeline.handleUtterance` had no bound on concurrent in-flight transcriptions, allowing rapid speech bursts on low-RAM laptops to queue unbounded resampled `Float32Array` buffers.
- **Fix:**
  - Terminated failed/corrupted workers before nulling `worker` in `localWhisperClient.ts`.
  - Added `180s` warmup timeout, `60s` transcribe timeout, and `AbortSignal` listener + cleanup on `localWhisperTranscribe` -> `transcribeUtterance` -> `Pipeline.handleUtterance`.
  - Added `MAX_INFLIGHT_TRANSCRIPTIONS = 3` cap in `Pipeline.handleUtterance`, dropping overflow segments safely via `rejectedStaleResults`.

### [MEDIUM-3] Provider Abort Check, Career Timeout Late-Resolve Guard, Store Modes & Cancel Cleanup
- **Files:** `src/main/llm/index.ts`, `src/main/llm/careerLlm.ts`, `src/main/ipc.ts`, `src/main/settings.ts`, `src/main/diagnostics.ts`, `src/main/careerStore.ts`
- **Fixes:**
  - `src/main/llm/index.ts`: Added `if (signal.aborted) break;` at loop top of `streamAnthropic` and `streamOpenAiCompatible`.
  - `src/main/llm/careerLlm.ts`: Added explicit `if (timedOut)` failure return right after `await transport(...)` so custom transports ignoring `AbortSignal` cannot resolve successfully after timeout; lowered minimum clamp from `1000ms` to `10ms` for fast unit verification while keeping the `38_000ms` production default intact.
  - `src/main/ipc.ts`: Trimmed/validated `requestId`, deleted cancelled map entries, and cleared `latestCareerRequestId` in `IPC.careerCancelWorkflow`.
  - `src/main/settings.ts` & `src/main/diagnostics.ts`: Enforced owner-only `0o600` file permissions on atomic writes and renames (`settings.json` stores encrypted/plaintext API keys).
  - `src/main/careerStore.ts`: Preserved a `career-profile.json.corrupt` snapshot before `.bak` fallback on unreadable primary JSON, and avoided overwriting `.bak` unless the existing primary parses cleanly.

### [LOW-1] Unpackaged Linux Icon Resolution & `BrowserWindow` Empty-Icon Warnings
- **Files:** `src/main/appIcon.ts`, `src/main/windows.ts`
- **Root Cause:** Running unpackaged `electron out/main/index.js` resolved `app.getAppPath()` to `out/main`, returning `undefined` from `getAppIconPath()`, which `windows.ts` passed as `icon: undefined`, triggering Chromium `native_image` warnings on both windows.
- **Fix:** Added `join(__dirname, "../../build", ...segments)` fallback in `appIcon.ts` and spread `...(appIconPath ? { icon: appIconPath } : {})` conditionally in `windows.ts`.

---

## 4. Recommendations & Non-Blocking Architectural Observations

These items were noted during audit and are **not defects requiring immediate code churn**:
1. **`settings.ts` backup guard parity:** `careerStore.ts` now validates primary JSON before refreshing `.bak`; `settings.ts` could adopt the same primary validation check before `.bak` copy in a future polish pass (both keep `.corrupt` primary snapshots when unreadable).
2. **`ScriptProcessorNode` deprecation in Web Audio:** `AudioEngine` and `AudioProbe` currently use `createScriptProcessor(4096/2048, 1, 1)` on the renderer thread. Migrating to `AudioWorklet` is an optional future optimization for lower audio-thread jitter, outside the minimal bug-fix scope of Stage 5.
3. **`allowExternalAiProcessing` persistence check:** Career workflows already fail closed with `"consent-required"` unless `allowExternalAiProcessing` is enabled or `userConfirmedExternalSend` is passed per call.

---

## 5. Platform Behavior & Ubuntu GNOME Wayland Limitations

- **Window capture protection (`setContentProtection`):** On Ubuntu GNOME Wayland, compositor-level capture exclusion is not exposed to applications through Electron's `setContentProtection`; `detectPlatformCapabilities` accurately classifies GNOME Wayland as `unsupported`, and Eave relies on quick-hide panic shortcuts (`Ctrl+Shift+H`), auto-hide-on-listen, and local-only storage rather than false protection guarantees.
- **Global shortcuts & overlay focus on Linux Wayland:** `windows.ts` intentionally keeps `focusable: true` on Linux so frameless transparent overlay windows remain movable/resizable under Wayland window managers; Wayland sessions may restrict global shortcut binding depending on desktop portal settings, reflected honestly in `PrivacyRuntimeStatus.shortcuts`.
- **Verification scope:** All builds, automated Node tests, and isolated Electron smoke tests in Stage 5 ran on **Linux (`out/main/index.js`)**. Windows (`DWM` capture exclusion, `.ico`, keychain DPAPI) and macOS (`ScreenCaptureKit`, `.icns`, Keychain/panel behavior) were **not** executed on native hardware.

---

## 6. Verification Summary

| Check | Scope / Command | Result |
|---|---|---|
| Node TypeScript check | `npm run typecheck:node` | **Passed** (0 errors) |
| Web TypeScript check | `npm run typecheck:web` | **0 errors in Stage 5 backend/lib files**; 4 remaining errors are strictly inside Claude Code's concurrent uncommitted frontend files (`ui.tsx:794`, `LivePanel.tsx:564,817`, `sessionStyle.ts:52`) |
| ESLint (Stage 5 owned files) | `npx eslint ...` on all 19 modified/added backend, shared, lib & test TS files | **Passed** (0 errors, 0 warnings) |
| Automated Test Suite | `npm test` (including `tests/stage5Hardening.test.ts`) | **78/78 passed**, 0 failed |
| Production Bundle | `npm run build` (`electron-vite build`) | **Passed** (`main`, `preload`, `renderer` built cleanly) |
| Isolated Electron Smoke Test | `XDG_CONFIG_HOME=/tmp/eave-stage5-smoke-* --user-data-dir=... --no-sandbox --disable-gpu --disable-software-rasterizer --disable-dev-shm-usage out/main/index.js` | **Passed** — clean 8s startup with `sandbox: true`, zero `Render frame was disposed before WebFrameMain could be accessed` errors, zero `electron_api_native_image` warnings |

### Manual Checks Still Outstanding
1. Full interactive GUI session on Ubuntu GNOME Wayland (live mic + PipeWire screen audio capture, tray menu click-through, panic hide/restore, overlay drag/resize, real API streaming + cancellation).
2. Native Windows 11 and macOS hardware checks (beyond Linux scope of this environment).
