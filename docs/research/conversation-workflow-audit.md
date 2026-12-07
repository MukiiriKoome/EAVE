# Audit Report: "Conversation" Workflow (Direct AI Interaction)

**Date:** 2026-12-07  
**Scope:** Complete trace of the Conversation workflow — from user typing a question in the main window through AI response and overlay sync.

---

## 1. Workflow Overview

The **Conversation** workflow is the direct AI chat experience: the user types or speaks a question in the main control window, and Eave generates an AI response that appears both in the main window and the floating overlay.

**Entry points:**
- Text input: User types in LivePanel's question input and presses Enter (or clicks Ask)
- Hotkey: `Ctrl/Cmd+Enter` triggers "Answer now" on latest transcript
- Manual question: User clicks "Ask" with custom text
- Regenerate/Shorter: User clicks regenerate or shorter on existing answer

**Key characteristic:** This workflow is **manual/intent-driven** — the user explicitly requests an answer.

---

## 2. Complete Data Flow Trace

### 2.1 User Input (Renderer: LivePanel.tsx)

```typescript
// LivePanel.tsx line ~1400-1500
const handleSubmit = (e: React.FormEvent) => {
  e.preventDefault();
  const text = draft.trim();
  if (!text) return;
  onAskManual(text);  // → ControlApp.triggerManual()
};
```

### 2.2 ControlApp Command Routing (ControlApp.tsx)

```typescript
// ControlApp.tsx lines 834-851
const triggerManual = useCallback((question: string): void => {
  const p = pipelineRef.current;
  if (!p) return;
  if (!isLiveInterviewSetupLocked()) { /* show setup required */ return; }
  if (p.getSessionState() !== "active" && !p.startManualSession()) return;
  setLastFocus(clean);
  p.askManual(clean);  // → Pipeline.askManual()
}, []);
```

### 2.3 Pipeline Session Management (pipeline.ts)

```typescript
// pipeline.ts lines ~300-350
askManual(question: string): void {
  if (this.getSessionState() !== "active") {
    if (!this.startManualSession()) return;
  }
  this.answer(question, { source: "manual" });
}

startManualSession(): boolean {
  // Creates new session if none active
  this.sessionId = crypto.randomUUID();
  this.sessionGeneration++;
  this.sessionState = "active";
  this.onSessionChange?.(this.getSessionSnapshot());
  return true;
}

answer(focus: string, opts?: AnswerOptions): void {
  this.answerSeq++;  // Generation guard - invalidates in-flight streams
  this.cancelAnswer();  // Abort previous answer
  const requestId = crypto.randomUUID();
  this.activeAnswerRequestId = requestId;
  this.activeAnswerSessionId = this.sessionId;
  this.activeAnswerGeneration = this.sessionGeneration;
  
  // Notify store answer started
  this.onAnswerStart?.({
    sessionId: this.sessionId,
    sessionGeneration: this.sessionGeneration,
    question: focus,
    providerLabel,
    shorter: opts?.shorter,
    regenerate: opts?.regenerate,
    focusRole: opts?.focusRole,
    focusSource: opts?.focusSource,
  });
  
  // Build context and request LLM
  const messages = this.buildMessages(focus, opts);
  requestAnswer(
    { requestId, sessionId: this.sessionId, sessionGeneration: this.sessionGeneration, messages, ... },
    {
      onToken: (delta, gen) => { if (gen === this.answerSeq) this.onAnswerDelta?.(delta, gen); },
      onDone: (meta) => { if (meta.sessionGeneration === this.answerSeq) this.onAnswerDone?.(meta); },
      onError: (err, gen) => { if (gen === this.answerSeq) this.onAnswerCancel?.({ sessionGeneration: gen }); },
    }
  );
}
```

### 2.4 LLM Request via IPC (llm.ts → preload → ipc.ts)

```typescript
// llm.ts lines 15-30
export function requestAnswer(req: LlmRequest, handlers): void {
  const onToken = (e: IpcRendererEvent, token: LlmStreamToken) => {
    if (token.requestId === req.requestId) handlers.onToken(token.delta, token.generation);
  };
  const onEnd = (e: IpcRendererEvent, end: LlmStreamEnd) => {
    if (end.requestId === req.requestId) {
      cleanup();
      if (end.error) handlers.onError(end.error, end.generation);
      else handlers.onDone({ sessionGeneration: end.generation, ... });
    }
  };
  ipcRenderer.on(IPC.llmToken, onToken);
  ipcRenderer.on(IPC.llmEnd, onEnd);
  ipcRenderer.send(IPC.llmStart, req);  // → Main process
}
```

### 2.5 Main Process LLM Service (main/llm/index.ts)

```typescript
// llm/index.ts lines ~200-400
ipcMain.on(IPC.llmStart, async (e, req: LlmRequest) => {
  // Validate sender is control window
  if (!isTrustedSender(e, ["control"])) return;
  validateLlmRequest(req);
  
  // Cancel any prior stream from same sender
  abortSenderStreams(e.sender);
  
  const controller = new AbortController();
  activeLlm.set(req.requestId, { controller, senderId: e.sender.id, ... });
  
  // Build prompt with system message, history, persona context
  const { systemPrompt, userPrompt } = buildPrompt(settings, req);
  
  // Dispatch to provider adapter
  const provider = providerAdapters[settings.llm.provider];
  await executeTimedStream(
    provider.stream(systemPrompt, userPrompt, settings, controller.signal),
    (delta) => e.sender.send(IPC.llmToken, { requestId: req.requestId, delta, generation: req.sessionGeneration }),
    (err) => e.sender.send(IPC.llmEnd, { requestId: req.requestId, error: err?.message, generation: req.sessionGeneration }),
    () => e.sender.send(IPC.llmEnd, { requestId: req.requestId, generation: req.sessionGeneration })
  );
});
```

### 2.6 Streaming Tokens Back to Renderer

```
Main: executeTimedStream()
  → cb.onDelta(delta) 
  → sender.send(IPC.llmToken, { requestId, delta, generation })
  → Preload: onToken listener (llm.ts)
  → handlers.onToken(delta, generation)
  → Pipeline.onAnswerDelta(delta, gen)
  → Store.appendAnswer(delta, gen)
```

### 2.7 Store Update & Overlay Sync (ControlApp.tsx)

```typescript
// ControlApp.tsx lines 548-642
useEffect(() => {
  const buildAndPush = () => {
    const st = useStore.getState();
    if (st.activeInterviewSession) {
      // Interview mode: suppressed overlay
      window.keet.overlay.push({ listening: false, transcribing: false, status: "Practice interview in main window", ... });
      return;
    }
    // Build payload with latest state
    let lastThem = "";
    for (let i = st.transcript.length - 1; i >= 0; i--) {
      if (st.transcript[i].speaker === "them") { lastThem = st.transcript[i].text; break; }
    }
    window.keet.overlay.push({
      listening: st.listening,
      transcribing: st.transcribing,
      status: st.status,
      error: st.error,
      lastQuestion: lastFocusRef.current || lastThem,
      answer: st.answer,
      answering: st.answering,
      provider: `${s.llm.provider} · ${s.stt.provider}`,
      persona: PERSONA_LABELS[s.context.persona],
      previousAnswers: st.previousAnswers.slice(0, 6).map(...),
      sessionId: st.sessionId,
      sessionGeneration: st.sessionGeneration,
      sessionState: st.sessionState,
    });
  };
  // Subscribe to store changes, push on structural changes or debounced answer changes
}, []);
```

### 2.8 Main Process Relays to Overlay (ipc.ts)

```typescript
// ipc.ts lines ~1000-1050
ipcMain.on(IPC.overlayPush, (e, payload: OverlaySyncPayload) => {
  if (!isTrustedSender(e, ["control"])) return;
  if (!validateOverlaySyncPayload(payload)) return;
  lastOverlayPayload = payload;  // Cache for sync requests
  overlayWindow?.webContents.send(IPC.overlaySync, payload);
});

// Overlay requests sync on mount
ipcMain.on(IPC.overlayRequestSync, (e) => {
  if (lastOverlayPayload) e.sender.send(IPC.overlaySync, lastOverlayPayload);
});
```

### 2.9 Overlay Receives & Renders (OverlayApp.tsx)

```typescript
// OverlayApp.tsx lines 89-106
useEffect(() => {
  const off = window.keet.overlay.onSync((incoming) => {
    if (!shouldAcceptOverlaySync(incoming, lastGenerationRef.current)) return;
    const nextGen = incoming.sessionGeneration ?? lastGenerationRef.current;
    const sessionChanged = nextGen > lastGenerationRef.current;
    lastGenerationRef.current = nextGen;
    if (sessionChanged || incoming.sessionState === "ended") {
      setHistoryOpen(false);
      setExpandedPrevId(null);
      setShowJumpLatest(false);
    }
    setState(incoming);  // Triggers re-render with new answer
  });
  window.keet.overlay.requestSync();
  return off;
}, []);
```

---

## 3. Shared vs Independent Infrastructure

| Component | Conversation Workflow | Start Listening Workflow | Notes |
|-----------|----------------------|-------------------------|-------|
| **Pipeline** | ✅ Used (manual session) | ✅ Used (auto session) | Same instance, different entry points |
| **AudioEngine** | ❌ Not used | ✅ Used (mic + system) | Only for audio capture |
| **STT (local/cloud)** | ❌ Not used | ✅ Used | Only for transcription |
| **LLM Service** | ✅ Used | ✅ Used | Same main process service |
| **Store (Zustand)** | ✅ Used | ✅ Used | Single source of truth |
| **Overlay Sync** | ✅ Used | ✅ Used | Same IPC channel |
| **Session State Machine** | ✅ Manual sessions | ✅ Auto sessions | Same state machine |
| **AnswerSeq Generation** | ✅ Per answer | ✅ Per auto-answer | Same race guard |

---

## 4. Critical Findings

### FINDING-1: No Input Sanitization on Manual Questions
**Severity:** Medium  
**Location:** `pipeline.ts:askManual()` → `pipeline.ts:answer()` → `buildMessages()`  
**Issue:** User-typed questions flow directly into the LLM prompt without length limits, injection checks, or encoding validation. A very long question could exceed context window or cause token budget issues.  
**Fix:** Add input validation in `askManual()` — max length, basic sanitization, token estimation.

### FINDING-2: Regenerate Path Doesn't Clear Previous Answer Visually Before Streaming
**Severity:** Low  
**Location:** `ControlApp.tsx:handleBannerAction()` → `triggerAnswer()` with `regenerate: true`  
**Issue:** When user clicks "Regenerate", the previous answer remains visible until first token arrives. No visual indication that regeneration started until streaming begins.  
**Fix:** Clear `answer` in store immediately on regenerate action, show skeleton/loading state.

### FINDING-3: Manual Session Creation Race Condition
**Severity:** Medium  
**Location:** `pipeline.ts:startManualSession()`  
**Issue:** If two manual questions arrive simultaneously (e.g., user double-clicks Ask), both may call `startManualSession()` and create separate sessions. The second call returns `true` but overwrites `sessionId` and increments `sessionGeneration`.  
**Fix:** Add guard: `if (this.sessionState === "starting") return false;` or use a mutex.

### FINDING-4: Overlay Sync Includes Full Previous Answers on Every Push
**Severity:** Low (performance)  
**Location:** `ControlApp.tsx:buildAndPush()` line 589  
**Issue:** `previousAnswers.slice(0, 6)` sent on every structural change, even when only `answer` delta changed. Overlay only needs this on session change or explicit history update.  
**Fix:** Separate "full sync" (session change) from "delta sync" (answer streaming).

---

## 5. Correctness Verdict

**PASS WITH IMPROVEMENTS** — The Conversation workflow is functionally correct with proper generation-based race guards, session isolation, and clean IPC boundaries. The four findings above are quality/robustness improvements, not correctness bugs.

---

## 6. Architecture Diagram (Conversation Workflow)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CONVERSATION WORKFLOW                                │
└─────────────────────────────────────────────────────────────────────────────┘

USER ACTION                    CONTROL WINDOW                          MAIN PROCESS                    OVERLAY WINDOW
────────────                    ─────────────                          ────────────                    ──────────────

Type question
    │
    ▼
LivePanel.onAskManual(text)
    │
    ▼
ControlApp.triggerManual(text)
    │
    ▼
Pipeline.askManual(text)
    │   ├── New session? → sessionId++, sessionGeneration++, state="active"
    │   ├── answerSeq++ (invalidates prior streams)
    │   ├── cancelAnswer() aborts in-flight
    │   ├── onAnswerStart() → Store.startAnswer()
    │   └── requestAnswer() ──────────────────────────────────────►
    │                                                              │
    │                                                              ▼
    │                                                      ipcMain.on(llm:start)
    │                                                              │
    │                                                              ├── validate sender=control
    │                                                              ├── abortSenderStreams()
    │                                                              ├── buildPrompt(system+user)
    │                                                              ├── providerAdapter.stream()
    │                                                              │
    │                                                              ▼ (streaming)
    │                                                      executeTimedStream()
    │                                                              │
    │                                                              ├── cb.onDelta(delta)
    │                                                              │   └── sender.send(llm:token)
    │                                                              │
    │                                                              ▼
    │                                                      Preload: onToken listener
    │                                                              │
    │                                                              ▼
    │                                                      Pipeline.onAnswerDelta()
    │                                                              │
    │                                                              ▼
    │                                                      Store.appendAnswer(delta)
    │                                                              │
    │                                                              ▼
    │                                              ControlApp useEffect detects change
    │                                                              │
    │                                                              ▼
    │                                                      window.keet.overlay.push()
    │                                                              │
    │                                                              ▼
    │                                                      ipcMain.on(overlay:push)
    │                                                              │
    │                                                              ├── validateOverlaySyncPayload()
    │                                                              ├── lastOverlayPayload = payload
    │                                                              └── overlayWindow.send(overlay:sync)
    │                                                              │
    │                                                              ▼
    │                                                      OverlayApp.onSync()
    │                                                              │
    │                                                              ├── shouldAcceptOverlaySync(gen check)
    │                                                              ├── sessionChanged? reset UI state
    │                                                              └── setState(payload) → RE-RENDER
    │
    ▼
Answer complete → onAnswerDone() → Store.endAnswer() → sync → overlay shows final answer
```

---

*End of Conversation Workflow Audit*