# Audit Report: Shared Infrastructure Deep Dive

**Date:** 2026-12-07  
**Scope:** Analysis of components shared between Conversation and Start Listening workflows — Pipeline, Store, LLM Service, IPC, Overlay Sync, Session Management.

---

## 1. Shared Components Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           SHARED INFRASTRUCTURE LAYER                        │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐    ┌──────────┐  │
│  │   Pipeline   │◄───│   Store      │◄───│  LLM Service │    │   IPC    │  │
│  │  (session    │    │  (Zustand)   │    │  (main proc) │    │  Router  │  │
│  │   lifecycle) │    │              │    │              │    │          │  │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘    └────┬─────┘  │
│         │                   │                   │                 │         │
│         └───────────────────┼───────────────────┼─────────────────┘         │
│                             ▼                   ▼                           │
│                    ┌─────────────────┐ ┌─────────────────┐                 │
│                    │  Overlay Sync   │ │  Session State  │                 │
│                    │  (IPC push)     │ │  Machine        │                 │
│                    └────────┬────────┘ └────────┬────────┘                 │
│                             │                   │                           │
│                             ▼                   ▼                           │
│                    ┌─────────────────────────────────────┐                 │
│                    │         Overlay Window              │                 │
│                    │    (read-only mirror + triggers)    │                 │
│                    └─────────────────────────────────────┘                 │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Pipeline: The Central Orchestrator

**File:** `src/renderer/src/lib/pipeline.ts` (1472 lines)

### 2.1 Responsibilities
- **Session lifecycle**: `idle` → `starting` → `active` → `paused` → `stopping` → `ended`
- **Audio orchestration**: Creates/manages `AudioEngine` for Start Listening
- **Utterance handling**: Receives VAD utterances, routes to STT, manages transcript
- **Answer generation**: Coordinates LLM requests with race guards
- **State synchronization**: Callbacks to Store, Overlay sync triggers

### 2.2 Session State Machine

```typescript
// pipeline.ts lines ~100-150
type SessionLifecycleState = "idle" | "starting" | "active" | "paused" | "stopping" | "ended";

getSessionState(): SessionLifecycleState { return this.sessionState; }

start(): Promise<void>           // → "starting" → "active" (Start Listening)
startManualSession(): boolean    // → "active" with new sessionId (Conversation)
pauseListening(): void           // → "paused" (preserves session)
resumeListening(): void          // → "active" (same session)
stop(): void                     // → "stopping" → "ended" (clears session)
endSession(reason): void         // → "ended" (full cleanup)
reset(): void                    // → "idle" (full reset)
```

### 2.3 Generation-Based Race Guards (Critical Correctness Mechanism)

```typescript
// pipeline.ts lines ~150-200
private answerSeq = 0;              // Increments per answer() call
private activeAnswerRequestId: string | null = null;
private activeAnswerSessionId: string | null = null;
private activeAnswerGeneration: number = 0;

answer(focus: string, opts?: AnswerOptions): void {
  this.answerSeq++;                    // NEW GENERATION - invalidates prior
  this.cancelAnswer();                 // Abort in-flight via callback
  
  this.activeAnswerRequestId = requestId;
  this.activeAnswerSessionId = this.sessionId;
  this.activeAnswerGeneration = this.sessionGeneration;
  
  requestAnswer(req, {
    onToken: (delta, gen) => { if (gen === this.answerSeq) this.onAnswerDelta?.(delta, gen); },
    onDone: (meta) => { if (meta.sessionGeneration === this.answerSeq) this.onAnswerDone?.(meta); },
    onError: (err, gen) => { if (gen === this.answerSeq) this.onAnswerCancel?.({ sessionGeneration: gen }); },
  });
}

cancelAnswer(): void {
  if (this.activeAnswerRequestId) {
    this.onAnswerCancel?.({ sessionGeneration: this.answerSeq });
    window.keet.llm.cancel(this.activeAnswerRequestId);
    this.activeAnswerRequestId = null;
  }
}
```

**Key invariant:** Only callbacks matching the current `answerSeq` are processed. This prevents stale streaming tokens from overwriting newer answers.

### 2.4 Session Generation Isolation

```typescript
// pipeline.ts
private sessionGeneration = 0;
private sessionId: string | null = null;

start(): Promise<void> {
  this.sessionId = crypto.randomUUID();
  this.sessionGeneration++;
  this.sessionState = "active";
  this.onSessionChange?.(this.getSessionSnapshot());
}

startManualSession(): boolean {
  if (this.sessionState === "active") return true;  // Reuse existing
  this.sessionId = crypto.randomUUID();
  this.sessionGeneration++;
  this.sessionState = "active";
  this.onSessionChange?.(this.getSessionSnapshot());
  return true;
}
```

**Overlay validation** (`shared/sessionSync.ts`):
```typescript
export function shouldAcceptOverlaySync(
  incoming: OverlaySyncPayload,
  lastAcceptedGeneration: number,
): boolean {
  if (incoming.sessionGeneration === undefined) return true;
  return incoming.sessionGeneration >= lastAcceptedGeneration;
}
```

---

## 3. Store: Single Source of Truth (Zustand)

**File:** `src/renderer/src/store.ts` (532 lines)

### 3.1 State Structure

```typescript
// store.ts lines ~50-150
interface ConversationState {
  // Session
  sessionId: string | null;
  sessionGeneration: number;
  sessionState: SessionLifecycleState;
  
  // Audio
  listening: boolean;
  transcribing: boolean;
  audioLevels: { you: number; them: number };
  audioChannelStatus: AudioChannelStatus;
  
  // Transcript & Answers
  transcript: TranscriptEntry[];        // Capped at 200
  previousAnswers: PreviousAnswer[];    // Completed answers
  answer: string;                       // Current streaming answer
  answering: boolean;
  answerCancelled: boolean;
  activeQuestion: string | null;
  activeAnswerSessionId: string | null;
  activeAnswerGeneration: number;
  activeFocusRole: "you" | "them" | null;
  activeFocusSource: "manual" | "transcript" | null;
  
  // Status & Errors
  status: string;
  error: string | null;
  lastErrorCategory: ErrorCategory | null;
  lastContextStatus: ContextStatus | null;
  rollingSummary: string;
  rollingSummaryStatus: "idle" | "generating" | "ready" | "error";
  
  // Interview/Live Interview
  activeInterviewSession: InterviewSession | null;
  pendingContinueLiveSession: LiveInterviewSessionRecord | null;
  interviewError: string | null;
  interviewConsentRequired: boolean;
  
  // Settings & Context
  settings: RendererSettings | null;
  sessionContext: SessionContext;
  
  // Actions (setters, mutators)
}
```

### 3.2 Key Actions Relevant to Both Workflows

```typescript
// store.ts lines ~200-400
addTranscript: (entry) => {
  set({ transcript: [...transcript.slice(-199), entry] });  // Cap at 200
},

startAnswer: (meta) => {
  set({
    answer: "",
    answering: true,
    answerCancelled: false,
    activeQuestion: meta.question,
    activeAnswerSessionId: meta.sessionId,
    activeAnswerGeneration: meta.sessionGeneration,
    activeFocusRole: meta.focusRole,
    activeFocusSource: meta.focusSource,
  });
},

appendAnswer: (delta, generation) => {
  const { answer, answering, activeAnswerGeneration } = getState();
  if (generation !== activeAnswerGeneration) return;  // Race guard
  if (!answering) return;
  set({ answer: answer + delta });
},

endAnswer: (generation) => {
  const { answer, activeAnswerGeneration, previousAnswers, activeQuestion, ... } = getState();
  if (generation !== activeAnswerGeneration) return;  // Race guard
  if (answer.trim()) {
    set({
      previousAnswers: [
        { id: crypto.randomUUID(), question: activeQuestion, text: answer, ... },
        ...previousAnswers.slice(0, 19),  // Cap at 20
      ],
    });
  }
  set({ answering: false, answer: "", activeQuestion: null, ... });
},

cancelAnswer: (generation) => {
  const { activeAnswerGeneration } = getState();
  if (generation !== activeAnswerGeneration) return;
  set({ answering: false, answerCancelled: true, answer: "", activeQuestion: null });
},

syncSession: (snap) => {
  set({ sessionId: snap.sessionId, sessionGeneration: snap.sessionGeneration, sessionState: snap.state });
},

clearConversation: () => {
  set({ transcript: [], previousAnswers: [], answer: "", answering: false, ... });
},
```

### 3.3 Persistence (Conversation History Only)

```typescript
// ControlApp.tsx lines 289-370 - Debounced save to main process
// Only saves when:
// - Not in interview mode
// - retainConversationHistory !== false
// - No active interview session
// - Not currently answering
// Saves: transcript (last 50), previousAnswers (last 20), lastQuestion, current answer draft
```

---

## 4. LLM Service: Main Process Provider Abstraction

**File:** `src/main/llm/index.ts` (872 lines)

### 4.1 Provider Adapters

```typescript
// llm/index.ts lines ~50-150
const providerAdapters: Record<LlmProviderId, ProviderAdapter> = {
  anthropic: new AnthropicAdapter(),
  gemini: new GeminiAdapter(),
  openai: new OpenAICompatibleAdapter("openai"),
  groq: new OpenAICompatibleAdapter("groq"),
  fireworks: new OpenAICompatibleAdapter("fireworks"),
  ollama: new OllamaAdapter(),
  "openai-compatible": new OpenAICompatibleAdapter("openai-compatible"),
};
```

### 4.2 Streaming with Telemetry

```typescript
// llm/index.ts lines ~200-350
async function executeTimedStream(
  stream: AsyncIterable<string>,
  onDelta: (delta: string) => void,
  onError: (err: Error) => void,
  onEnd: () => void,
  requestId: string,
): Promise<void> {
  const startTime = performance.now();
  let firstTokenTime: number | null = null;
  let tokenCount = 0;
  
  try {
    for await (const chunk of stream) {
      if (firstTokenTime === null) firstTokenTime = performance.now();
      tokenCount++;
      onDelta(chunk);
    }
    onEnd();
  } catch (err) {
    onError(err);
  } finally {
    const totalDurationMs = performance.now() - startTime;
    const generationDurationMs = firstTokenTime ? performance.now() - firstTokenTime : totalDurationMs;
    const tokensPerSecond = tokenCount / (generationDurationMs / 1000);
    
    // Persist operational telemetry
    markProviderRequestEnd(provider, model, {
      requestId,
      totalDurationMs,
      generationDurationMs,
      tokensPerSecond,
      timeToFirstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined,
      status: err ? "error" : "success",
    });
  }
}
```

### 4.3 Concurrency Control

```typescript
// ipc.ts lines ~800-850
const MAX_CONCURRENT_LLM_STREAMS = 2;
const activeLlm = new Map<string, { controller: AbortController; senderId: number; ... }>();

ipcMain.on(IPC.llmStart, (e, req) => {
  // Abort any prior stream from SAME SENDER
  abortSenderStreams(e.sender);
  
  // Cap global concurrent streams
  if (activeLlm.size >= MAX_CONCURRENT_LLM_STREAMS) {
    // Abort oldest
    const oldest = activeLlm.values().next().value;
    oldest.controller.abort();
  }
  
  const controller = new AbortController();
  activeLlm.set(req.requestId, { controller, senderId: e.sender.id, ... });
  // ... execute stream
});

ipcMain.on(IPC.llmCancel, (e, requestId) => {
  const entry = activeLlm.get(requestId);
  if (entry && entry.senderId === e.sender.id) {
    entry.controller.abort();
  }
});
```

### 4.4 Rolling Summaries (Shared Feature)

```typescript
// llm/index.ts lines ~500-600
ipcMain.handle(IPC.llmSummarize, async (e, req: RollingSummaryRequest) => {
  // Takes transcript + previous summary → generates condensed summary
  // Used by Pipeline to maintain context window within token limits
  const summary = await provider.summarize(systemPrompt, userPrompt);
  return { summary, tokensUsed };
});
```

---

## 5. IPC Router: Security Boundary

**File:** `src/main/ipc.ts` (1692 lines)

### 5.1 Sender Validation

```typescript
// ipc.ts lines ~50-80
function isTrustedSender(e: IpcMainInvokeEvent | Electron.IpcMainEvent, allowedRoles: ("control" | "overlay")[]): boolean {
  const sender = e.sender;
  const frame = e.senderFrame;
  
  // Must be main frame (not iframe)
  if (frame !== sender.mainFrame) return false;
  
  // Must be one of our known windows
  const isControl = sender === controlWindow?.webContents;
  const isOverlay = sender === overlayWindow?.webContents;
  
  if (!isControl && !isOverlay) return false;
  
  const role = isControl ? "control" : "overlay";
  return allowedRoles.includes(role);
}
```

### 5.2 Channel Access Control Matrix

| Channel | Control | Overlay | Notes |
|---------|---------|---------|-------|
| `settings:set-api-key` | ✅ | ❌ | Keys never leave main |
| `settings:reset` | ✅ | ❌ | |
| `stt:transcribe` | ✅ | ❌ | Audio data only from control |
| `llm:start` | ✅ | ❌ | LLM requests only from control |
| `llm:cancel` | ✅ | ❌ | |
| `llm:test` | ✅ | ❌ | |
| `diagnostics:*` | ✅ | ❌ | |
| `overlay:push` | ✅ | ❌ | Only control pushes state |
| `overlay:toggle` | ✅ | ✅ | Both can toggle visibility |
| `overlay:set-click-through` | ✅ | ✅ | |
| `overlay:set-visible` | ✅ | ✅ | |
| `overlay:trigger-answer` | ❌ | ✅ | Overlay triggers answer in control |
| `hotkey:answer` | — | — | Main → Control only |
| `interview:*` | ✅ | ❌ | Career features control-only |
| `career:*` | ✅ | ❌ | |
| `conversation:*` | ✅ | ❌ | |

### 5.3 Settings Filtering for Overlay (IPC-011)

```typescript
// ipc.ts lines ~200-250
ipcMain.handle(IPC.settingsSet, async (e, partial: SettingsPatch) => {
  if (!isTrustedSender(e, ["control", "overlay"])) throw new Error("Untrusted sender");
  
  const isOverlaySender = e.sender === overlayWindow?.webContents;
  let sanitized = partial;
  
  if (isOverlaySender) {
    // Overlay can ONLY modify these overlay sub-keys
    const allowedOverlayKeys = ["opacity", "clickThrough", "fontSize"] as const;
    const overlayPatch = partial.overlay ?? {};
    const filteredOverlay: Partial<OverlaySettings> = {};
    for (const key of allowedOverlayKeys) {
      if (key in overlayPatch) filteredOverlay[key] = overlayPatch[key];
    }
    sanitized = { overlay: filteredOverlay };
    // Strip all other top-level keys (llm, stt, capture, behavior, context, etc.)
  }
  
  return settings.set(sanitized);
});
```

---

## 6. Overlay Sync Protocol

### 6.1 Payload Structure

```typescript
// shared/ipc.ts lines 118-140
export interface OverlaySyncPayload {
  listening: boolean;
  transcribing: boolean;
  status: string;
  error: string | null;
  lastQuestion: string;
  answer: string;
  answering: boolean;
  provider: string;
  persona: string;
  previousAnswers?: OverlayPreviousAnswer[];
  sessionId?: string | null;
  sessionGeneration?: number;
  sessionState?: SessionLifecycleState;
}
```

### 6.2 Push Path (Control → Main → Overlay)

```typescript
// ControlApp.tsx: useEffect builds payload → window.keet.overlay.push(payload)
// preload: ipcRenderer.send(IPC.overlayPush, payload)
// ipc.ts: validates sender=control, validates payload, caches, forwards
// overlayWindow.webContents.send(IPC.overlaySync, payload)
```

### 6.3 Pull Path (Overlay Requests Sync on Mount)

```typescript
// OverlayApp.tsx: window.keet.overlay.requestSync()
// preload: ipcRenderer.send(IPC.overlayRequestSync)
// ipc.ts: if (lastOverlayPayload) e.sender.send(IPC.overlaySync, lastOverlayPayload)
```

### 6.4 Generation Validation (Overlay Side)

```typescript
// OverlayApp.tsx lines 89-106
const lastGenerationRef = useRef(0);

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
    setState(incoming);
  });
  window.keet.overlay.requestSync();
  return off;
}, []);
```

---

## 7. Critical Findings: Shared Infrastructure

### FINDING-1: Pipeline Holds References to Stale Callbacks After Session End
**Severity:** Medium  
**Location:** `pipeline.ts:endSession()`  
**Issue:** When `endSession()` is called, it sets `running = false`, `sessionState = "ended"`, but doesn't nullify `onTranscript`, `onAnswerDelta`, `onAnswerDone`, `onAnswerCancel` callbacks. If an in-flight LLM stream completes after session end, it could call these callbacks and mutate store state for a dead session.  
**Fix:** In `endSession()`, set all callbacks to no-op functions or nullify them.

### FINDING-2: Store `previousAnswers` Cap Is 20 But Overlay Only Shows 6
**Severity:** Low (inconsistency)  
**Location:** `store.ts` (cap 20) vs `ControlApp.tsx:buildAndPush()` (slice 0,6)  
**Issue:** Store keeps 20 previous answers but overlay only receives 6. If user scrolls overlay history, they see only 6. If they open main window, they see 20. Inconsistent UX.  
**Fix:** Align caps or make overlay cap configurable.

### FINDING-3: No Validation of `sessionId` in Overlay Sync
**Severity:** Medium  
**Location:** `shared/sessionSync.ts:shouldAcceptOverlaySync()`  
**Issue:** Only validates `sessionGeneration`. If generations are close (e.g., user rapidly pauses/resumes), overlay could accept payload from previous session with same or higher generation. Should also validate `sessionId` matches expected.  
**Fix:** Pass expected `sessionId` to `shouldAcceptOverlaySync` and validate both.

### FINDING-4: `AudioEngine` Not Cleaned Up on Pipeline `stop()`/`endSession()`
**Severity:** High  
**Location:** `pipeline.ts:stop()` and `endSession()`  
**Issue:** `stop()` calls `audioEngine?.stop()` but `endSession()` does not. If user calls "End Session" while listening, `AudioEngine` continues running, capturing audio, emitting utterances to dead pipeline callbacks.  
**Fix:** `endSession()` must call `this.audioEngine?.stop()` and `this.audioEngine = null`.

### FINDING-5: `answerSeq` Can Overflow (Theoretical)
**Severity:** Low  
**Location:** `pipeline.ts:answerSeq++`  
**Issue:** `answerSeq` is a number that increments on every `answer()` call. In extremely long sessions (thousands of answers), it could approach `Number.MAX_SAFE_INTEGER`. Not practical but theoretically possible.  
**Fix:** Reset `answerSeq` on `endSession()` or use `BigInt`.

### FINDING-6: Rolling Summary Not Invalidated on Session Change
**Severity:** Medium  
**Location:** `pipeline.ts:start()` / `startManualSession()`  
**Issue:** When new session starts, `rollingSummary` from previous session persists in store. Pipeline calls `onSummaryChange` but store doesn't auto-clear. Could contaminate context for new session.  
**Fix:** Clear `rollingSummary` in `syncSession` when `sessionId` changes.

### FINDING-7: IPC `overlay:push` Validation Is Minimal
**Severity:** Medium  
**Location:** `ipc.ts:validateOverlaySyncPayload()`  
**Issue:** Validation checks types but not semantic consistency (e.g., `answering: true` but `answer: ""`, `listening: true` but `sessionState: "ended"`). Malformed payloads from compromised renderer could cause overlay UI glitches.  
**Fix:** Add semantic validation rules.

---

## 8. Correctness Verdict

**PASS WITH REQUIRED FIXES** — The shared infrastructure is well-architected with strong isolation (generation guards, sender validation, capability separation). However, FINDING-1, FINDING-3, FINDING-4, and FINDING-6 are correctness issues that can cause state corruption or UI inconsistency under realistic usage patterns.

---

## 9. Architecture Summary: How the Two Workflows Diverge/Converge

```
                    ┌────────────────────────────────────────┐
                    │         PIPELINE (Single Instance)     │
                    │  ┌──────────────────────────────────┐  │
                    │  │ Session State Machine            │  │
                    │  │ idle → starting → active → paused│  │
                    │  │         → stopping → ended       │  │
                    │  └──────────────────────────────────┘  │
                    │                  │                     │
                    │      ┌───────────┴───────────┐         │
                    │      ▼                       ▼         │
                    │ ┌─────────┐             ┌─────────┐    │
                    │ │Manual   │             │Auto     │    │
                    │ │Session  │             │Session  │    │
                    │ │(Conv)   │             │(Listen) │    │
                    │ └────┬────┘             └────┬────┘    │
                    │      │                       │          │
                    │      ▼                       ▼          │
                    │ ┌─────────┐             ┌─────────┐    │
                    │ │answer() │             │answer() │    │
                    │ │(manual) │             │(auto)   │    │
                    │ └────┬────┘             └────┬────┘    │
                    │      │                       │          │
                    │      └───────────┬───────────┘          │
                    │                  ▼                     │
                    │         ┌──────────────┐               │
                    │         │  LLM Request │               │
                    │         │  (same path) │               │
                    │         └──────┬───────┘               │
                    │                │                        │
                    └────────────────┼────────────────────────┘
                                     ▼
                    ┌────────────────────────────────────────┐
                    │           STORE (Zustand)              │
                    │  - transcript (both)                   │
                    │  - previousAnswers (both)              │
                    │  - answer/answering (both)             │
                    │  - sessionId/generation/state (both)   │
                    │  - listening/transcribing (Listen only)│
                    │  - audioLevels (Listen only)           │
                    └────────────────┬───────────────────────┘
                                     │
                    ┌────────────────┼────────────────┐
                    ▼                ▼                ▼
            ┌─────────────┐  ┌─────────────┐  ┌─────────────┐
            │  Overlay    │  │  Main Win   │  │  Persistence│
            │  (mirror)   │  │  (full UI)  │  │  (Conv only)│
            └─────────────┘  └─────────────┘  └─────────────┘
```

---

*End of Shared Infrastructure Audit*