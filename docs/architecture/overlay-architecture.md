# Eave — Floating Overlay Architecture & Complete Lifecycle

**Last verified against source:** 2026-12-03  
**Primary source files:** [`windows.ts`](file:///home/starnex/Documents/keet/src/main/windows.ts), [`index.ts`](file:///home/starnex/Documents/keet/src/main/index.ts), [`ipc.ts`](file:///home/starnex/Documents/keet/src/main/ipc.ts), [`index.ts` (preload)](file:///home/starnex/Documents/keet/src/preload/index.ts), [`ControlApp.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), [`OverlayApp.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx), [`pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts), [`store.ts`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts), [`llm/index.ts`](file:///home/starnex/Documents/keet/src/main/llm/index.ts)

---

## 1. High-Level Architectural Split

Eave intentionally splits its user interface into **two separate Electron `BrowserWindow` instances** coordinated by the **Main process**:

1. **Control Window (`controlWindow`)** — Owns audio capture (`AudioEngine`), voice activity detection (VAD), Local Whisper WebWorker orchestration, Zustand session state (`useStore`), settings, diagnostics, and the `Pipeline` that drives STT and LLM requests. Created with `webPreferences.backgroundThrottling: false` so minimizing or hiding it never throttles audio timers or streaming responses.
2. **Floating Overlay (`overlayWindow`)** — A lightweight, transparent, frameless `alwaysOnTop` companion window. It holds **no API keys**, **no microphone/screen-capture streams**, and **no direct LLM client**. It renders read-only state mirrored from the Control window over IPC and can trigger manual actions (ask latest, drag, opacity, click-through, hide).

---

## 2. Architecture Diagram

```mermaid
flowchart TD
  subgraph ControlRenderer["Control Window Renderer (backgroundThrottling: false)"]
    Mic["Microphone + Loopback Audio (AudioEngine)"]
    VAD["Energy VAD -> 16kHz Mono Utterance"]
    Worker["Local Whisper WebWorker"]
    Pipe["Pipeline + Session State (useStore)"]
  end

  subgraph MainProcess["Electron Main Process"]
    WinMgr["Window Manager (windows.ts)"]
    IpcHub["Validated IPC Router (ipc.ts)"]
    SttMain["Cloud STT Client (stt/index.ts)"]
    LlmMain["LLM Adapter + Telemetry (llm/index.ts)"]
    Diag["Diagnostics Store (diagnostics.ts)"]
    Settings["Settings + safeStorage (settings.ts)"]
  end

  subgraph OverlayRenderer["Floating Overlay Renderer (overlay.html)"]
    OverlayUI["OverlayApp (Markdown + Scroll + Controls)"]
  end

  Mic --> VAD
  VAD -->|"local-whisper"| Worker
  VAD -->|"groq / openai (IPC invoke)"| IpcHub
  Worker --> Pipe
  IpcHub --> SttMain
  SttMain --> IpcHub
  IpcHub --> Pipe

  Pipe -->|"IPC llm:start (control only)"| IpcHub
  IpcHub --> LlmMain
  LlmMain -->|"IPC llm:token / llm:end"| IpcHub
  LlmMain -->|"operational metrics"| Diag
  IpcHub --> Pipe

  Pipe -->|"useStore updates"| Pipe
  Pipe -->|"IPC overlay:push (control only)"| IpcHub
  IpcHub -->|"caches lastOverlayPayload + IPC overlay:sync"| OverlayUI
  OverlayUI -->|"IPC overlay:trigger-answer"| IpcHub
  IpcHub -->|"IPC hotkey:answer"| Pipe
  WinMgr -->|"show/hide, bounds clamp, contentProtection"| OverlayUI
  Settings --> WinMgr
```

---

## 3. Complete Lifecycle Walkthrough (15 Core Flows)

### 1. How the overlay window is created
When Electron finishes initializing (`app.whenReady()` -> `bootstrap()` in `src/main/index.ts`), `createWindows()` calls `createControlWindow()` followed by `createOverlayWindow()` in `src/main/windows.ts`:
- Initial bounds default to top-right (`OVERLAY_DEFAULT_WIDTH` × `OVERLAY_DEFAULT_HEIGHT`, 24px margin on `screen.getPrimaryDisplay().workArea`) or restore persisted `settings.overlay.bounds`, clamped via `clampOverlayBounds()` to connected display work areas.
- Created hidden (`show: false`) with `frame: false`, `transparent: true`, `backgroundColor: "#00000000"`, `skipTaskbar: true`, `hasShadow: false`, `fullscreenable: false`, `resizable: true`, `movable: true`, `minimizable: false`, `maximizable: false`.
- Platform window type: `"panel"` on macOS (`darwin`), `"toolbar"` on Windows (`win32`), `undefined` on Linux.
- Focusability: on macOS/Windows, honors `!settings.overlay.neverStealFocus`. On Linux (`X11` / `Wayland`), `focusable` stays `true` because `focusable: false` blocks compositor move/resize grabs on frameless transparent windows.
- Immediately after instantiation — **before the window is ever shown** — `windows.ts` sets `setAlwaysOnTop(true, "screen-saver")`, applies workspace visibility (`applyOverlayWorkspaceVisibility()`), applies `setContentProtection(...)` (`reapplyOverlayProtection()`), applies click-through (`applyClickThrough()`), and applies Dock visibility (`applyHideFromDock()`).

### 2. How the overlay renderer loads
- `createOverlayWindow()` calls `loadRoute(overlayWindow, "overlay.html")`.
- In development (`ELECTRON_RENDERER_URL` set), Electron loads `${ELECTRON_RENDERER_URL}/overlay.html` from Vite. In production, it loads bundled `../renderer/overlay.html` from `out/renderer/`.
- Both document requests pass through `session.defaultSession.webRequest.onHeadersReceived` (`src/main/index.ts`), which injects Eave's `Content-Security-Policy` header (`buildContentSecurityPolicy(isDev, devOrigin)`).
- `overlay.html` boots `src/renderer/src/overlay/main.tsx` -> `<OverlayApp />`.
- Both Control and Overlay windows attach the same preload script (`out/preload/index.js`) with `contextIsolation: true` and `sandbox: false`.

### 3. How the preload bridge exposes permitted functionality
- `src/preload/index.ts` exposes a typed `window.keet` object via `contextBridge.exposeInMainWorld("keet", api)` matching `KeetApi` (`src/shared/api.ts`).
- Raw `ipcRenderer` and Electron internals are never exposed directly to the renderer.
- On the receiving side in `src/main/ipc.ts`, every handler checks `isTrustedSender(e, allowedRoles)` (verifying `e.sender` matches `controlWindow.webContents` or `overlayWindow.webContents` AND `e.senderFrame === e.sender.mainFrame`):
  - **Control-only channels:** `settings:set-api-key`, `settings:reset`, `stt:transcribe`, `llm:*` (`start`, `cancel`, `test`, `list-models`), `diagnostics:*`, and `overlay:push`. A compromised overlay renderer cannot read keys, trigger cloud LLM/STT calls, run benchmarks, or spoof mirrored UI state.
  - **`settings:set` filtering (IPC-011):** When invoked from `overlay`, `ipc.ts` strips all top-level keys except `overlay` and restricts `overlay` updates strictly to `opacity`, `clickThrough`, and `fontSize` (blocking `protectMainWindow`, `contentProtection`, `bounds`, etc.).

### 4. How the main process communicates with the overlay
Main pushes state to `overlayWindow.webContents` along three narrow paths:
- `IPC.overlaySync`: relays the latest validated `OverlaySyncPayload` (`ipc.ts`).
- `IPC.settingsChanged`: `settings.ts:broadcast()` sends sanitized `RendererSettings` (containing masked `apiKeyStatus`, never raw keys) to all non-destroyed windows whenever settings change.
- `IPC.overlayRequestSync`: when `OverlayApp` mounts, it immediately sends `overlay:request-sync`, causing main to reply with `lastOverlayPayload` so the overlay hydrates without waiting for the next React render in `ControlApp`.

### 5. How the control window communicates with the overlay
Renderers never hold direct handles to each other (`Window` references never cross processes):
1. Whenever relevant Zustand state changes in `ControlApp.tsx` (`listening`, `transcribing`, `status`, `error`, `transcript`, `answer`, `answering`, `settings`, `lastFocus`, `previousAnswers`), a `useEffect` builds an `OverlaySyncPayload` (capping `previousAnswers` to 6 items) and calls `window.keet.overlay.push(payload)`.
2. `ipc.ts` validates the control sender + payload (`validateOverlaySyncPayload`), caches it in `lastOverlayPayload`, and forwards `IPC.overlaySync` to `overlayWindow`.
3. Conversely, clicking **Answer** in the overlay calls `window.keet.overlay.triggerAnswer()`, which sends `IPC.overlayTriggerAnswer` to main -> main forwards `IPC.hotkeyAnswer` to `controlWindow` -> `ControlApp` calls `pipelineRef.current?.answerLatest()`.

### 6. How an audio utterance enters the pipeline
1. Starting listening invokes `Pipeline.start()` (`src/renderer/src/lib/pipeline.ts`), creating an `AudioEngine` (`src/renderer/src/lib/audio.ts`) inside `ControlApp`'s renderer.
2. `AudioEngine` opens selected microphone (`getUserMedia`) and system/call audio (`getDisplayMedia`, handled in `main/index.ts` via `desktopCapturer` loopback with video tracks stripped). Both are routed through `AudioContext` -> `ScriptProcessorNode` (with `AudioContext.onstatechange` auto-resume watchdog and `devicechange` track-loss detection).
3. RMS energy VAD (`vadThreshold`, `silenceMs`, hard `MAX_BUFFER_SAMPLES` ceiling) flushes speech segments resampled to 16 kHz mono (`resampleTo16k`).
4. `Pipeline.handleUtterance()` routes audio to either Local Whisper (`localWhisperClient.ts` WebWorker using `@huggingface/transformers`) or Main cloud STT (`IPC.sttTranscribe` -> `stt/index.ts` for Groq/OpenAI).
5. Sanitized non-noise text is pushed via `onTranscript` -> `useStore.addTranscript()` (capped at 200 entries) and `Pipeline.history` (capped at 40 turns).
6. If `speaker === "them"` and `autoAnswer` is enabled (optionally filtered by `looksLikeQuestion()`), `Pipeline.answer(text)` triggers automatically.

### 7. How the LLM receives the request
1. `Pipeline.answer(focus)` assigns a unique `requestId` (`crypto.randomUUID()`), slices `history.slice(-12)`, and calls `requestAnswer(req, handlers)` (`src/renderer/src/lib/llm.ts`).
2. `requestAnswer` registers scoped `onToken` / `onEnd` listeners and sends `IPC.llmStart` with `LlmRequest` to the main process.
3. `ipc.ts` validates the sender (`["control"]`) and request schema (`validateLlmRequest`), aborts any prior stream belonging to the same sender (`MAX_CONCURRENT_LLM_STREAMS = 2`), and calls `streamAnswer()` in `src/main/llm/index.ts`.
4. `streamAnswer()` builds the system & user messages via `buildPrompt(settings, req)` (injecting role, resume, job description, extra context, conversation mode, and optional brevity instructions) and dispatches via the selected provider adapter (Anthropic SDK, `@google/genai`, or shared OpenAI-compatible client for Groq, Fireworks AI, OpenAI, Ollama, and Custom URLs), reading the API key solely inside Main.

### 8. How streamed tokens reach the renderer
1. Inside `executeTimedStream()` (`src/main/llm/index.ts`), each text chunk triggers `cb.onDelta(delta)`, which records `timeToFirstByteMs` / `timeToFirstTokenMs` and emits `sender.send(IPC.llmToken, { requestId, delta })` back to `controlWindow`.
2. When streaming ends (or throws), Main computes `totalDurationMs`, `generationDurationMs`, `tokensPerSecond`, and persists operational telemetry (`markProviderRequestEnd`), then sends `IPC.llmEnd` (`{ requestId, error? }`).
3. `requestAnswer()` matches `t.requestId === req.requestId` and calls `Pipeline`'s `onToken` / `onDone` / `onError` callbacks, which verify `seq === this.answerSeq` before calling `useStore.appendAnswer()` / `endAnswer()`.
4. Store updates trigger `ControlApp`'s mirror `useEffect`, which pushes the updated `answer` and `answering` state over `IPC.overlayPush` -> `IPC.overlaySync` to the overlay.

### 9. How the overlay displays the response
`OverlayApp.tsx` renders:
- A frameless surface with translucent CSS background tokens (`--overlay-rgb`, `--overlay-header-rgb`), adjustable surface opacity clamped to `[0.72, 1.0]` for legibility, and user font size (`12–20 px`).
- Pointer-capture header drag (`dragStart` / `dragMove` / `dragEnd`) translated into clamped screen coordinates via `screen.getCursorScreenPoint()` in `windows.ts`.
- Status indicator (`Writing answer…`, `Transcribing speech…`, `Suggested answer ready`, `Listening`, `Ready`), loading skeleton before the first token, `AnswerMarkdown` streaming output (`overflow-y-auto`), smart scroll locking with a floating **Latest** jump button when scrolled up, and collapsible **Previous answers** accordion.

### 10. What happens when the overlay is hidden
Calling `setOverlayVisible(false)` (`overlayWindow.hide()`, clicking `X` on overlay, tray toggle, or `Ctrl/Cmd+\`):
- Hides `overlayWindow` cleanly without destroying it (`dragAnchor` cleared, `broadcastPrivacyStatus()` updates UI, emits `"overlay-hidden"` event to Control).
- **Nothing in the audio/AI pipeline is stopped:** `AudioEngine`, `LocalWhisperWorker`, `Pipeline`, `useStore`, and in-flight `activeLlm` streams keep running inside `controlWindow` (`backgroundThrottling: false`) and the Main process.

### 11. What happens when the overlay is restored
Calling `setOverlayVisible(true)` (`toggleOverlay()` or Tray -> Toggle Floating Assistant):
- Calls `ensureOverlayWindow()` (recreating it cleanly with protection if previously destroyed).
- Clears `panicHidden = false`, reapplies content protection (`reapplyOverlayProtection()`), clamps bounds onto current active displays (`clampCurrentOverlayToDisplays(true)`), and reveals the window with `win.showInactive()` so focus stays in the user's call window when supported.
- Immediately reflects the latest answers already buffered in `lastOverlayPayload` / `useStore`.

### 12. What happens when Eave enters panic-hidden mode
Triggering `togglePanicHide()` (`Ctrl/Cmd+Shift+H` or Tray -> Hide / Restore All):
- Snapshots which of `overlayWindow` and `controlWindow` were visible (`wasOverlayVisibleBeforePanic`, `wasControlVisibleBeforePanic`), sets `panicHidden = true`, calls `.hide()` on visible windows, and broadcasts `"fallback-hidden"` privacy status.
- If a second instance of Eave is launched while `panicHidden === true`, `handleSecondInstance()` honors `decideSecondInstanceAction(true)` and **refuses to unhide windows** (`src/main/windows.ts`, `src/main/index.ts`).
- Audio capture and background processing continue running silently; pressing `Ctrl/Cmd+Shift+H` again (or selecting Restore) reveals the previously visible windows after reasserting protection and clamping bounds.

### 13. What happens when the application exits
1. Closing `controlWindow` fires `"closed"` (`src/main/windows.ts`), which explicitly closes `overlayWindow` (`if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close()`), preventing zombie overlay processes.
2. When all windows close (non-macOS) or Quit is selected, `app.quit()` triggers `"will-quit"` (`src/main/index.ts`), which removes `powerMonitor` listeners (`resume`, `unlock-screen`), calls `globalShortcut.unregisterAll()`, and `destroyTray()`.
3. Renderer unload triggers `ControlApp`'s `useEffect` cleanup (`pipelineRef.current?.stop()`, aborting `AudioEngine` tracks and `AudioContext`) and `localWhisperClient.ts`'s `beforeunload` listener (`terminateLocalWhisper()`).
4. Open `WebContents` `"destroyed"` listeners abort any in-flight `activeLlm` or `benchmarkController` `AbortController`.

### 14. Which components continue running when the overlay is hidden
When `overlayWindow` is hidden (or closed and later recreated):
- **Continues running:** `controlWindow` (`backgroundThrottling: false`), `AudioEngine` microphone + loopback `MediaStream`s, `LocalWhisperWorker`, `Pipeline` utterance queue & conversation history, `useStore` state, Main-process cloud STT / LLM streams, diagnostics recording, tray menu, and global shortcuts.
- **Paused visually only:** Rendering visible frames in `overlayWindow` (Electron stops visible paints for hidden windows, while `lastOverlayPayload` stays fresh for instant restore).

### 15. What happens when an AI request is cancelled or superseded
Three layered mechanisms ensure stale or aborted responses cannot overwrite newer output:
1. **Renderer sequence guard (`Pipeline.answerSeq`):** Calling `answer()`, `stop()`, or `reset()` increments `this.answerSeq` and invokes the previous `cancelAnswer()` callback. Even if an in-flight IPC event arrives concurrently, callbacks ignore any mismatch with the active `seq`.
2. **Preload/renderer filter (`requestAnswer`):** Calls `window.keet.llm.cancel(req.requestId)` and unsubscribes both `onToken` and `onEnd`, also gating callbacks by `t.requestId === req.requestId`.
3. **Main-process abort & cap (`ipc.ts` + `llm/index.ts`):** `IPC.llmCancel` aborts the entry's `AbortController` (verifying matching `senderId`). `IPC.llmStart` proactively aborts any earlier active stream from the same sender and caps global streams at `MAX_CONCURRENT_LLM_STREAMS = 2`. Cancelled streams record `status: "cancelled"` telemetry and suppress spurious error banners (`aborted ? undefined : message`).

---

## 4. Behavioral Distinctions

| Action / Mechanism | What it actually does | Audio & STT continue? | AI streaming continues? | Capture / privacy effect |
| :--- | :--- | :--- | :--- | :--- |
| **Hide overlay window** | Calls `overlayWindow.hide()` | **Yes** | **Yes** | Removes overlay surface from screen until restored |
| **Panic hide (`Ctrl/Cmd+Shift+H`)** | Hides all visible Eave windows + sets `panicHidden = true` | **Yes** | **Yes** | Complete fallback invisibility across all compositors; second launch suppressed |
| **Screen-capture exclusion (`setContentProtection`)** | Requests OS compositor window exclusion flag | **Yes** | **Yes** | **Best-effort, OS-dependent (see Section 5)** — never treat as guaranteed |
| **Suspending / throttling renderer** | Throttles JS timers in hidden windows (explicitly **disabled** on `controlWindow` via `backgroundThrottling: false`) | Stops/stutters if throttled | Stalls if throttled | None |
| **Stop listening** | Calls `Pipeline.stop()` -> increments `sessionId`, stops `MediaStreamTrack`s, closes `AudioContext`, aborts pending transcriptions | **No (stopped)** | In-flight answer cancelled cleanly | Closes active mic/loopback capture streams |
| **Stop transcription** | Either switching provider, stopping capture, or `terminateLocalWhisper()` | Mic/loopback stops on `Pipeline.stop()` | N/A | Terminates Local Whisper worker thread |
| **Cancel / supersede AI request** | Increments `answerSeq`, fires `IPC.llmCancel` / aborts `AbortController` | **Yes** | **No (aborted)** | Prevents stale text overwriting current answer |

---

## 5. Honest Capture-Exclusion Platform Limitations

As established in [`docs/privacy-review-phase1-2.md`](file:///home/starnex/Documents/keet/docs/privacy-review-phase1-2.md) and [`docs/privacy-stage1-hardening.md`](file:///home/starnex/Documents/keet/docs/privacy-stage1-hardening.md):
- **Windows 10 2004+ / Windows 11:** Electron `setContentProtection(true)` maps to `WDA_EXCLUDEFROMCAPTURE` (effective for standard desktop capture APIs, though **not OS-verified at runtime** and reported honestly as `native-requested-unverified`).
- **macOS:** Relies on `NSWindowSharingNone`, which legacy CGWindow capture obeys, whereas modern `ScreenCaptureKit` desktop capture or certain sharing modes may still include panels (`partial`).
- **Linux X11 / Wayland:** X11/Wayland compositors generally ignore Electron's cross-platform `setContentProtection(true)` flag (`unavailable` for full desktop/screen sharing). On platforms without native exclusion, Eave disables multi-workspace spanning by default (`shouldOverlaySpanAllWorkspaces`) and relies on workspace separation, **Hide all windows (Panic Hide)**, and `autoHideMainOnListen`.
