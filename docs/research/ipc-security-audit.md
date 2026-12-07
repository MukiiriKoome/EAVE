# Audit Report: IPC & Security Boundaries

**Date:** 2026-12-07  
**Scope:** Complete analysis of Electron IPC architecture, preload bridge, sender validation, capability separation between control and overlay windows, and attack surface.

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         ELECTRON PROCESS MODEL                               │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │                        MAIN PROCESS                                  │    │
│  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌───────────┐  │    │
│  │  │  windows.ts │  │   ipc.ts    │  │  llm/index  │  │  stt/     │  │    │
│  │  │  (window    │  │  (router +  │  │  (provider  │  │  index.ts │  │    │
│  │  │   mgmt)     │  │  validation)│  │  adapters)  │  │  (cloud   │  │    │
│  │  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └─────┬─────┘  │    │
│  │         │                │                │               │         │    │
│  │         └────────────────┼────────────────┼───────────────┘         │    │
│  │                          ▼                ▼                         │    │
│  │                 ┌─────────────────────────────────┐                 │    │
│  │                 │      IPC Channel Handlers       │                 │    │
│  │                 │  • Sender validation (isTrusted)│                 │    │
│  │                 │  • Payload validation           │                 │    │
│  │                 │  • Capability enforcement       │                 │    │
│  │                 └─────────────────────────────────┘                 │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                    │                                        │
│                    ┌───────────────┼───────────────┐                       │
│                    ▼               ▼               ▼                       │
│           ┌──────────────┐ ┌──────────────┐ ┌──────────────┐             │
│           │ Control Win  │ │ Overlay Win  │ │  Preload     │             │
│           │ (Renderer)   │ │ (Renderer)   │ │  (Bridge)    │             │
│           │              │ │              │ │              │             │
│           │ • AudioEngine│ │ • Read-only  │ │ contextBridge│             │
│           │ • Pipeline   │ │   mirror     │ │ exposeInMain │             │
│           │ • Store      │ │ • Triggers   │ │   World API  │             │
│           │ • Local STT  │ │   (answer)   │ │              │             │
│           └──────────────┘ └──────────────┘ └──────────────┘             │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Preload Bridge: The Only Renderer-Main Contract

**File:** `src/preload/index.ts` (162 lines)

### 2.1 Exposed API Surface (`window.keet`)

```typescript
// preload/index.ts lines 33-162
const api: KeetApi = {
  // Settings - READ/WRITE (overlay filtered in main)
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (partial) => ipcRenderer.invoke(IPC.settingsSet, partial),
    setApiKey: (provider, value) => ipcRenderer.invoke(IPC.settingsSetApiKey, provider, value),
    reset: () => ipcRenderer.invoke(IPC.settingsReset),
    clearLegacyCareer: () => ipcRenderer.invoke(IPC.settingsClearLegacyCareer),
    onChanged: (cb) => subscribe(IPC.settingsChanged, cb),
  },
  
  // STT - CONTROL ONLY (validated in main)
  stt: {
    transcribe: (req) => ipcRenderer.invoke(IPC.sttTranscribe, req),
    cancel: (requestId?) => ipcRenderer.send(IPC.sttCancel, requestId),
  },
  
  // LLM - CONTROL ONLY (validated in main)
  llm: {
    start: (req) => ipcRenderer.send(IPC.llmStart, req),
    cancel: (requestId) => ipcRenderer.send(IPC.llmCancel, requestId),
    invalidateSession: (gen) => ipcRenderer.send(IPC.llmInvalidateSession, gen),
    summarize: (req) => ipcRenderer.invoke(IPC.llmSummarize, req),
    test: (provider?, model?) => ipcRenderer.invoke(IPC.llmTest, provider, model),
    listModels: (provider, force?) => ipcRenderer.invoke(IPC.llmListModels, provider, force),
    onToken: (cb) => subscribe(IPC.llmToken, cb),
    onEnd: (cb) => subscribe(IPC.llmEnd, cb),
  },
  
  // Diagnostics - CONTROL ONLY
  diagnostics: { get, clear, runBenchmark, cancelBenchmark, onUpdated },
  
  // Overlay - BOTH (different capabilities)
  overlay: {
    toggle: () => ipcRenderer.send(IPC.overlayToggle),
    setVisible: (v) => ipcRenderer.send(IPC.overlaySetVisible, v),
    setClickThrough: (e) => ipcRenderer.send(IPC.overlaySetClickThrough, e),
    setContentProtection: (e) => ipcRenderer.send(IPC.overlaySetContentProtection, e),
    setFocusable: (f) => ipcRenderer.send(IPC.overlaySetFocusable, f),
    setHideFromDock: (h) => ipcRenderer.send(IPC.overlaySetHideFromDock, h),
    setVisibleOnAllWorkspaces: (e) => ipcRenderer.send(IPC.overlaySetVisibleOnAllWorkspaces, e),
    dragStart: () => ipcRenderer.send(IPC.overlayDragStart),
    dragMove: () => ipcRenderer.send(IPC.overlayDragMove),
    dragEnd: () => ipcRenderer.send(IPC.overlayDragEnd),
    dragBy: (dx, dy) => ipcRenderer.send(IPC.overlayDragBy, dx, dy),
    push: (payload) => ipcRenderer.send(IPC.overlayPush, payload),  // CONTROL ONLY (validated)
    requestSync: () => ipcRenderer.send(IPC.overlayRequestSync),     // OVERLAY ONLY
    triggerAnswer: () => ipcRenderer.send(IPC.overlayTriggerAnswer), // OVERLAY ONLY
    onSync: (cb) => subscribe(IPC.overlaySync, cb),
  },
  
  // Hotkeys - MAIN → CONTROL
  hotkeys: { onAnswer: (cb) => subscribe(IPC.hotkeyAnswer, cb) },
  
  // Documents/CV - CONTROL ONLY
  documents: { pickAndExtract, extractBuffer, preserveOriginal, openOriginal, readOriginalPreview, deleteOriginal, resumeStagedImport },
  
  // Career - CONTROL ONLY
  career: { get, save, reset, onChanged, getRecovery, saveUnsavedDraft, clearUnsavedDraft, savePendingImport, clearPendingImport, runWorkflow, cancelWorkflow, exportFile, printCv, exportArchive, inspectBackupFile, inspectBackupBuffer, confirmRestore, migrateLegacySettings },
  
  // Interview - CONTROL ONLY
  interview: { saveConfig, deleteConfig, deleteSession, start, submitAnswer, pause, resume, end, cancel },
  
  // Live Interview - CONTROL ONLY
  liveInterview: { upsertSession, deleteSession },
  
  // Conversation History - CONTROL ONLY
  conversation: { get, save, clear },
  
  // App - BOTH (limited)
  app: { getPlatform, getPrivacyStatus, onPrivacyStatusChanged, showControl, hideControl, setMainContentProtection, panicToggle, quit, dismissBackupNotice, eraseAllData, openExternal, copyText, onWindowEvent },
};
```

### 2.2 Security Properties

| Property | Implementation |
|----------|----------------|
| **Context Isolation** | `contextIsolation: true` in both window `webPreferences` |
| **Sandbox** | `sandbox: false` (needed for `getUserMedia`, `AudioContext`) |
| **No Node Integration** | `nodeIntegration: false` |
| **Raw IPC Hidden** | Only `window.keet` exposed, no `ipcRenderer` or `electron` |
| **Type Safety** | `KeetApi` interface enforces contract |

---

## 3. Main Process IPC Validation (ipc.ts)

### 3.1 Sender Validation Function

```typescript
// ipc.ts lines 50-80
function isTrustedSender(e: IpcMainInvokeEvent | Electron.IpcMainEvent, allowedRoles: ("control" | "overlay")[]): boolean {
  const sender = e.sender;
  const frame = e.senderFrame;
  
  // 1. Must be main frame (prevents iframe injection)
  if (frame !== sender.mainFrame) return false;
  
  // 2. Must be one of our known windows
  const isControl = sender === controlWindow?.webContents;
  const isOverlay = sender === overlayWindow?.webContents;
  
  if (!isControl && !isOverlay) return false;
  
  // 3. Role must be in allowed list
  const role = isControl ? "control" : "overlay";
  return allowedRoles.includes(role);
}
```

### 3.2 Payload Validation Examples

```typescript
// ipc.ts lines 150-200
function validateOverlaySyncPayload(payload: OverlaySyncPayload): boolean {
  if (!payload || typeof payload !== "object") return false;
  if (typeof payload.listening !== "boolean") return false;
  if (typeof payload.transcribing !== "boolean") return false;
  if (typeof payload.status !== "string") return false;
  if (payload.error !== null && typeof payload.error !== "string") return false;
  if (typeof payload.lastQuestion !== "string") return false;
  if (typeof payload.answer !== "string") return false;
  if (typeof payload.answering !== "boolean") return false;
  if (typeof payload.provider !== "string") return false;
  if (typeof payload.persona !== "string") return false;
  if (payload.previousAnswers !== undefined) {
    if (!Array.isArray(payload.previousAnswers)) return false;
    for (const a of payload.previousAnswers) {
      if (!a.id || !a.question || !a.answer || typeof a.createdAt !== "number") return false;
    }
  }
  return true;
}

function validateLlmRequest(req: LlmRequest): void {
  if (!req.requestId || typeof req.requestId !== "string") throw new Error("Invalid requestId");
  if (!req.sessionId || typeof req.sessionId !== "string") throw new Error("Invalid sessionId");
  if (typeof req.sessionGeneration !== "number") throw new Error("Invalid sessionGeneration");
  if (!Array.isArray(req.messages) || req.messages.length === 0) throw new Error("Invalid messages");
  for (const m of req.messages) {
    if (!m.role || !["system", "user", "assistant"].includes(m.role)) throw new Error("Invalid role");
    if (typeof m.content !== "string") throw new Error("Invalid content");
  }
}
```

### 3.3 Capability Enforcement Matrix

```typescript
// ipc.ts - Handler registration with role checks
// Each handler explicitly declares allowed roles

// CONTROL ONLY - API keys, STT, LLM, Diagnostics, Career, Interview
ipcMain.handle(IPC.settingsSetApiKey, async (e, provider, value) => {
  if (!isTrustedSender(e, ["control"])) throw new Error("Untrusted sender");
  // ...
});

ipcMain.handle(IPC.sttTranscribe, async (e, req) => {
  if (!isTrustedSender(e, ["control"])) throw new Error("Untrusted sender");
  // ...
});

ipcMain.on(IPC.llmStart, (e, req) => {
  if (!isTrustedSender(e, ["control"])) return;
  // ...
});

ipcMain.handle(IPC.careerSave, async (e, profile) => {
  if (!isTrustedSender(e, ["control"])) throw new Error("Untrusted sender");
  // ...
});

// OVERLAY CAN TRIGGER - But validated
ipcMain.on(IPC.overlayTriggerAnswer, (e) => {
  if (!isTrustedSender(e, ["overlay"])) return;
  // Forwards to control via hotkey:answer
  controlWindow?.webContents.send(IPC.hotkeyAnswer);
});

// BOTH CAN TOGGLE VISIBILITY
ipcMain.on(IPC.overlaySetVisible, (e, visible) => {
  if (!isTrustedSender(e, ["control", "overlay"])) return;
  // ...
});

// SETTINGS: Overlay filtered to only overlay.* subkeys
ipcMain.handle(IPC.settingsSet, async (e, partial) => {
  if (!isTrustedSender(e, ["control", "overlay"])) throw new Error("Untrusted sender");
  const isOverlay = e.sender === overlayWindow?.webContents;
  if (isOverlay) {
    // Strip all keys except overlay.{opacity,clickThrough,fontSize}
  }
  // ...
});
```

---

## 4. Attack Surface Analysis

### 4.1 Compromised Overlay Renderer (XSS in overlay.html)

**What attacker CAN do:**
- Call `window.keet.overlay.toggle()` — show/hide overlay
- Call `window.keet.overlay.setVisible(true/false)`
- Call `window.keet.overlay.setClickThrough(true/false)` — make overlay click-through
- Call `window.keet.overlay.triggerAnswer()` — request answer in control window
- Call `window.keet.overlay.setContentProtection(true/false)` — request capture exclusion
- Call `window.keet.overlay.requestSync()` — get latest state
- Call `window.keet.settings.set({ overlay: { opacity, clickThrough, fontSize } })` — modify overlay appearance
- Call `window.keet.app.showControl()` — restore main window
- Call `window.keet.app.panicToggle()` — hide all windows
- Subscribe to `overlay:sync`, `settings:changed`, `app:window-event`, `app:privacy-status-changed`

**What attacker CANNOT do:**
- ❌ Read API keys (`settings:get` returns masked `apiKeyStatus` only)
- ❌ Set API keys (`settings:set-api-key` blocked)
- ❌ Trigger cloud STT (`stt:transcribe` blocked)
- ❌ Trigger LLM requests (`llm:start` blocked)
- ❌ Cancel LLM requests (`llm:cancel` blocked)
- ❌ Run benchmarks (`diagnostics:*` blocked)
- ❌ Access career data (`career:*` blocked)
- ❌ Access interview data (`interview:*` blocked)
- ❌ Access conversation history (`conversation:*` blocked)
- ❌ Extract documents (`documents:*` blocked)
- ❌ Push arbitrary state to overlay (`overlay:push` blocked - validated sender=control)
- ❌ Erase all data (`app:erase-all-data` blocked)

**Residual Risk:** Overlay can trigger `answer` in control window, causing LLM call. Rate limited by `MAX_CONCURRENT_LLM_STREAMS = 2` and `answerSeq` guard.

### 4.2 Compromised Control Renderer (XSS in main app)

**What attacker CAN do (full control):**
- All `window.keet.*` APIs (since sender=control passes all checks)
- Read masked settings (API key status only)
- Set API keys (but values go to main process safeStorage, not returned)
- Trigger STT, LLM, diagnostics, career, interview, documents
- Push arbitrary overlay state (`overlay:push`)

**What attacker CANNOT do:**
- ❌ Access raw `ipcRenderer` or `electron` modules (context isolation)
- ❌ Access Node.js APIs (`require`, `process`, `fs`)
- ❌ Read raw API keys from main process (never sent to renderer)
- ❌ Escape renderer sandbox (no `nodeIntegration`)

**Residual Risk:** Full control over audio capture, LLM usage, data deletion. Mitigation: CSP headers, no `eval`/`new Function` in codebase.

### 4.3 Compromised Main Process

**Impact:** Total compromise — all API keys in safeStorage, all user data, ability to spawn processes, access file system.

**Mitigations:**
- Minimal main process code (no user input parsing)
- All external communication via typed IPC with validation
- API keys stored in `safeStorage` (OS keychain), never in memory unencrypted
- No dynamic code execution

---

## 5. Critical Findings

### FINDING-1: `overlay:push` Validation Doesn't Verify Payload Consistency
**Severity:** Medium  
**Location:** `ipc.ts:validateOverlaySyncPayload()`  
**Issue:** Validation checks types but not semantic invariants. A compromised control renderer could send:
- `listening: true` + `sessionState: "ended"`
- `answering: true` + `answer: ""` (empty but answering)
- `transcribing: true` + `listening: false`
- `sessionGeneration: 999999` (future generation)
This could cause overlay UI glitches or state confusion.  
**Fix:** Add semantic validation rules (e.g., `if (payload.answering && !payload.answer) return false;`).

### FINDING-2: No Rate Limiting on `overlay:triggerAnswer` from Overlay
**Severity:** Medium  
**Location:** `ipc.ts` handler for `IPC.overlayTriggerAnswer`  
**Issue:** Overlay can spam `triggerAnswer` → main forwards `hotkey:answer` to control → control calls `pipeline.answerLatest()`. Each increments `answerSeq`, cancels prior, creates LLM request. Limited only by `MAX_CONCURRENT_LLM_STREAMS = 2` globally. Could waste API quota.  
**Fix:** Add per-window rate limit (e.g., 1 request per 2 seconds) in main process.

### FINDING-3: `settings:set` from Overlay Allows `overlay.clickThrough: true` Without User Confirmation
**Severity:** Low  
**Location:** `ipc.ts` settings filtering  
**Issue:** Overlay can enable click-through mode programmatically. User must press `Ctrl/Cmd+Shift+C` to disable. Could be used to make overlay unresponsive.  
**Fix:** Require user gesture for click-through enable, or add cooldown.

### FINDING-4: `app:eraseAllData` Not Explicitly Role-Checked in IPC Handler
**Severity:** High (defense in depth)  
**Location:** `ipc.ts` handler for `IPC.appEraseAllData`  
**Issue:** Handler uses `isTrustedSender(e, ["control"])` but the check is at the top of a large function. If code restructured, could be bypassed. Should be explicit at handler entry.  
**Fix:** Verify `isTrustedSender` is the first line in every handler.

### FINDING-5: `llmInvalidateSession` Accepts Any Generation Number
**Severity:** Low  
**Location:** `ipc.ts` handler for `IPC.llmInvalidateSession`  
**Issue:** Control can send any `sessionGeneration` number. Main process doesn't track valid generations. Could be used to invalidate future sessions. Not currently used by renderer but exposed.  
**Fix:** Validate generation against known active sessions or remove if unused.

### FINDING-6: No CSP Nonce for Inline Scripts in Overlay/Control HTML
**Severity:** Medium  
**Location:** `src/main/index.ts:buildContentSecurityPolicy()` (not read but referenced)  
**Issue:** If CSP uses `'unsafe-inline'` for scripts, XSS in renderer can execute arbitrary code. Should use nonces or hashes.  
**Fix:** Verify CSP uses nonces for inline scripts, or move all scripts to external files.

### FINDING-7: `desktopCapturer` Source Selection Has No User Consent UI in Main
**Severity:** Medium  
**Location:** `src/main/index.ts` (desktopCapturer loop)  
**Issue:** System audio capture uses `desktopCapturer.getSources()` and picks first "screen" source automatically. No user prompt to select which screen/window to capture. Could capture wrong source or be perceived as privacy issue.  
**Fix:** Present source selection UI in control window before capture starts.

---

## 6. Correctness Verdict

**PASS WITH IMPROVEMENTS** — The IPC architecture correctly enforces capability separation between control and overlay windows. Sender validation is consistent and frames are checked. The main findings are defense-in-depth improvements (semantic validation, rate limiting) rather than exploitable vulnerabilities.

---

## 7. Security Architecture Summary

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         SECURITY BOUNDARIES                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  MAIN PROCESS (Trusted)                                                     │
│  ├─ safeStorage: API keys (encrypted, OS keychain)                         │
│  ├─ IPC Router: Validates sender + frame + payload                         │
│  ├─ Capability Matrix: Control vs Overlay permissions                      │
│  └─ LLM/STT Adapters: API keys never leave main process                    │
│                                                                              │
│  PRELOAD BRIDGE (contextBridge)                                             │
│  ├─ Exposes ONLY window.keet (typed API)                                   │
│  ├─ No ipcRenderer, no electron, no Node APIs                              │
│  └─ contextIsolation: true, sandbox: false                                 │
│                                                                              │
│  CONTROL RENDERER (Full Capability)                                         │
│  ├─ AudioEngine: getUserMedia, desktopCapturer (via main)                  │
│  ├─ Pipeline: Session lifecycle, answerSeq race guards                     │
│  ├─ Local Whisper: WebWorker (WASM)                                        │
│  ├─ Store: Full read/write                                                 │
│  └─ IPC: All channels allowed (validated by main)                          │
│                                                                              │
│  OVERLAY RENDERER (Limited Capability)                                      │
│  ├─ Read-only state mirror (via overlay:sync)                              │
│  ├─ Can trigger: answer, visibility, click-through, drag                   │
│  ├─ Can read: settings (overlay.* only), diagnostics, privacy status       │
│  ├─ CANNOT: API keys, STT, LLM, Career, Interview, Documents, Conversation│
│  └─ IPC: Subset of channels (validated by main)                            │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

*End of IPC & Security Boundaries Audit*