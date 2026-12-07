# Audit Report: Session Lifecycle & Race Conditions

**Date:** 2026-12-07  
**Scope:** Deep analysis of session state machine, generation-based isolation, answer sequence guards, and concurrency hazards across both workflows.

---

## 1. Session State Machine

**File:** `src/renderer/src/lib/pipeline.ts`

### 1.1 State Definitions

```typescript
// pipeline.ts lines ~50-70
type SessionLifecycleState = 
  | "idle"        // No session, no audio, no history
  | "starting"    // AudioEngine initializing, not yet capturing
  | "active"      // Capturing audio (Listen) or ready for questions (Conv)
  | "paused"      // Audio stopped, session preserved, can resume
  | "stopping"    // Cleaning up, transitioning to ended
  | "ended";      // Session terminated, history cleared
```

### 1.2 State Transitions

```
                    ┌─────────────────────────────────────────────────────────┐
                    │                    SESSION STATE MACHINE                 │
                    └─────────────────────────────────────────────────────────┘

     ┌────────┐                                                               
     │ IDLE   │                                                               
     └────┬───┘                                                               
          │ Pipeline.start() (Start Listening)                               
          │ Pipeline.startManualSession() (Conversation)                     
          ▼                                                                   
     ┌───────────┐     AudioEngine.start() succeeds                         
     │ STARTING  │──────────────────────────────────────────────┐            
     └─────┬─────┘                                              │            
           │ AudioEngine.start() fails                          │            
           ▼                                                    │            
     ┌────────┐                                                │            
     │  IDLE  │◄───────────────────────────────────────────────┘            
     └────────┘                                                               
           │                                                                   
           │ Pipeline.pauseListening()                                       
           ▼                                                                   
     ┌────────┐     Pipeline.resumeListening()                              
     │ PAUSED │──────────────────────────────────────────────┐               
     └────┬───┘                                              │               
          │ Pipeline.stop() / endSession()                   │               
          ▼                                                  │               
     ┌───────────┐                                           │               
     │ STOPPING  │                                           │               
     └─────┬─────┘                                           │               
           │ Cleanup complete                                 │               
           ▼                                                  │               
     ┌───────┐                                                │               
     │ ENDED │                                                │               
     └───┬───┘                                                │               
         │                                                    │               
         │ Pipeline.start() / startManualSession()            │               
         └────────────────────────────────────────────────────┘               
                     (new sessionId, sessionGeneration++)
```

### 1.3 Session Identity

```typescript
// pipeline.ts lines ~80-100
private sessionId: string | null = null;
private sessionGeneration = 0;

getSessionSnapshot(): SessionSnapshot {
  return {
    sessionId: this.sessionId,
    sessionGeneration: this.sessionGeneration,
    state: this.sessionState,
    // ... other fields
  };
}

// New session created on:
start(): Promise<void> {
  this.sessionId = crypto.randomUUID();
  this.sessionGeneration++;
  this.sessionState = "active";
}

startManualSession(): boolean {
  if (this.sessionState === "active") return true;  // Reuse existing
  this.sessionId = crypto.randomUUID();
  this.sessionGeneration++;
  this.sessionState = "active";
  return true;
}

endSession(reason: string): void {
  this.sessionState = "ended";
  this.sessionId = null;  // Cleared!
  this.onSessionChange?.(this.getSessionSnapshot());
}
```

---

## 2. Generation-Based Isolation Mechanisms

### 2.1 Answer Sequence (`answerSeq`) — Per-Answer Race Guard

```typescript
// pipeline.ts lines ~150-200
private answerSeq = 0;

answer(focus: string, opts?: AnswerOptions): void {
  this.answerSeq++;                    // 1. NEW GENERATION
  this.cancelAnswer();                 // 2. Abort prior in-flight
  
  const requestId = crypto.randomUUID();
  this.activeAnswerRequestId = requestId;
  this.activeAnswerSessionId = this.sessionId;
  this.activeAnswerGeneration = this.sessionGeneration;
  
  requestAnswer(req, {
    onToken: (delta, gen) => { 
      if (gen === this.answerSeq) this.onAnswerDelta?.(delta, gen);  // 3. Validate
    },
    onDone: (meta) => { 
      if (meta.sessionGeneration === this.answerSeq) this.onAnswerDone?.(meta);  // 3. Validate
    },
    onError: (err, gen) => { 
      if (gen === this.answerSeq) this.onAnswerCancel?.({ sessionGeneration: gen });  // 3. Validate
    },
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

**Invariant:** Only the most recent `answer()` call's callbacks execute. All prior in-flight streams are ignored.

### 2.2 Session Generation — Per-Session Race Guard

```typescript
// pipeline.ts
private sessionGeneration = 0;

// Incremented on: start(), startManualSession(), endSession() (not cleared, just sessionId cleared)
// Used in: LlmRequest.sessionGeneration, OverlaySyncPayload.sessionGeneration

// Store validation (store.ts)
endAnswer: (generation) => {
  const { activeAnswerGeneration } = getState();
  if (generation !== activeAnswerGeneration) return;  // Stale session
  // ...
},

// Overlay validation (shared/sessionSync.ts)
export function shouldAcceptOverlaySync(
  incoming: OverlaySyncPayload,
  lastAcceptedGeneration: number,
): boolean {
  if (incoming.sessionGeneration === undefined) return true;
  return incoming.sessionGeneration >= lastAcceptedGeneration;
}
```

### 2.3 Request ID — Per-Request Correlation

```typescript
// llm.ts (renderer) → ipc.ts (main) → llm/index.ts (main)
const requestId = crypto.randomUUID();

// Main tracks active streams by requestId
const activeLlm = new Map<string, { controller, senderId, requestId, sessionGeneration }>();

// Cancel by requestId
ipcMain.on(IPC.llmCancel, (e, requestId) => {
  const entry = activeLlm.get(requestId);
  if (entry && entry.senderId === e.sender.id) {
    entry.controller.abort();
  }
});
```

---

## 3. Concurrency Scenarios Analysis

### 3.1 Scenario: Rapid Manual Questions (Conversation)

```
User clicks "Ask" → Pipeline.askManual("Q1") → answerSeq=1
User clicks "Ask" → Pipeline.askManual("Q2") → answerSeq=2 (cancels #1)
User clicks "Ask" → Pipeline.askManual("Q3") → answerSeq=3 (cancels #2)

LLM Stream #1: tokens arrive → gen=1 ≠ answerSeq(3) → IGNORED
LLM Stream #2: tokens arrive → gen=2 ≠ answerSeq(3) → IGNORED
LLM Stream #3: tokens arrive → gen=3 === answerSeq(3) → ACCEPTED
```

**Verdict:** ✅ Correctly handled by `answerSeq` guard.

### 3.2 Scenario: Auto-Answer During Manual Answer (Start Listening + Conversation)

```
Start Listening active, "them" asks question
→ Pipeline.answer("auto Q") → answerSeq=1

User types manual question, presses Enter
→ Pipeline.askManual("manual Q") → answerSeq=2 (cancels auto)

Auto stream tokens → gen=1 ≠ 2 → IGNORED
Manual stream tokens → gen=2 === 2 → ACCEPTED
```

**Verdict:** ✅ Correctly handled. Manual takes priority.

### 3.3 Scenario: Rapid Pause/Resume (Start Listening)

```
User clicks Pause → Pipeline.pauseListening() → sessionState="paused"
User clicks Resume → Pipeline.resumeListening() → sessionState="active" (SAME sessionId)

AudioEngine continues from where it left off (not recreated)
sessionGeneration unchanged
answerSeq unchanged
```

**Verdict:** ✅ Correct. Session preserved.

### 3.4 Scenario: Stop Then Start (New Session)

```
User clicks End Session → Pipeline.endSession() → sessionState="ended", sessionId=null
User clicks Start Listening → Pipeline.start() → NEW sessionId, sessionGeneration++

Old session's in-flight LLM: sessionGeneration mismatch → IGNORED by store/overlay
```

**Verdict:** ✅ Correctly handled by sessionGeneration.

### 3.5 Scenario: Overlay Receives Stale Payload After Session Change

```
Session A (gen=5): Control pushes payload with gen=5
User ends session → Session B (gen=6) starts
Overlay receives delayed payload from Session A (gen=5)

Overlay: shouldAcceptOverlaySync(gen=5, lastAccepted=6) → FALSE → REJECTED
```

**Verdict:** ✅ Correctly handled by overlay generation check.

### 3.6 Scenario: Concurrent LLM Streams from Different Senders

```
Control sends llm:start (reqId=A, gen=1)
Overlay triggers answer → main sends hotkey:answer → control sends llm:start (reqId=B, gen=2)

Main: activeLlm.has(A) → abortSenderStreams(control) cancels A
Main: activeLlm.has(B) → proceeds with B
MAX_CONCURRENT_LLM_STREAMS = 2 (global cap)
```

**Verdict:** ✅ Correctly handled by main process abort logic.

---

## 4. Race Condition Findings

### RACE-1: `AudioEngine` Not Stopped on `endSession()` — State Leak
**Severity:** High  
**Location:** `pipeline.ts:endSession()`  
**Issue:** `endSession()` sets `sessionState = "ended"`, `sessionId = null`, but **does not call** `this.audioEngine?.stop()`. If user clicks "End Session" while Start Listening is active, `AudioEngine` continues running, capturing audio, emitting utterances to pipeline callbacks. Pipeline is in "ended" state but callbacks still fire.  
**Impact:** Ghost audio processing, transcript pollution, potential auto-answers after session ended.  
**Fix:** Add `this.audioEngine?.stop(); this.audioEngine = null;` in `endSession()`.

### RACE-2: `start()` Called While `AudioEngine` Running — Double Engine
**Severity:** High  
**Location:** `pipeline.ts:start()`  
**Issue:** If user double-clicks "Start Listening" rapidly, `start()` creates new `AudioEngine` without stopping previous. Old engine continues emitting utterances to new pipeline's callbacks. Two engines capturing audio simultaneously.  
**Impact:** Duplicate transcripts, double API calls, audio resource conflicts.  
**Fix:** Add guard at start of `start()`: `if (this.audioEngine) { await this.audioEngine.stop(); this.audioEngine = null; }`

### RACE-3: `answerSeq` Not Reset on `endSession()` — Generation Leak
**Severity:** Medium  
**Location:** `pipeline.ts:endSession()`  
**Issue:** `answerSeq` increments continuously across sessions. After many sessions, could approach `Number.MAX_SAFE_INTEGER`. More importantly, if a stale LLM stream from previous session completes after new session starts, its `generation` (old answerSeq) could coincidentally match new session's `answerSeq` if wrapped.  
**Impact:** Theoretical stale response acceptance.  
**Fix:** Reset `answerSeq = 0` in `endSession()` or `start()`.

### RACE-4: `rollingSummary` Not Cleared on Session Change
**Severity:** Medium  
**Location:** `pipeline.ts:start()` / `startManualSession()` / store `syncSession`  
**Issue:** When new session starts, `rollingSummary` from previous session persists in store. Pipeline's `onSummaryChange` callback fires but store doesn't auto-clear. New session's LLM context includes old summary.  
**Impact:** Context contamination across sessions.  
**Fix:** In `syncSession`, if `snap.sessionId !== current.sessionId`, clear `rollingSummary`.

### RACE-5: Overlay `shouldAcceptOverlaySync` Doesn't Validate `sessionId`
**Severity:** Medium  
**Location:** `shared/sessionSync.ts`  
**Issue:** Only validates `sessionGeneration`. If user: Session A (gen=5) → End → Session B (gen=6) → End → Session C (gen=5, wrapped), overlay could accept Session A's delayed payload for Session C. Unlikely but possible.  
**Impact:** Stale overlay state display.  
**Fix:** Pass expected `sessionId` to validation function.

### RACE-6: `previousAnswers` Array Mutation During Iteration
**Severity:** Low  
**Location:** `store.ts:endAnswer()` → `set({ previousAnswers: [newAnswer, ...previousAnswers.slice(0,19)] })`  
**Issue:** Zustand setter uses functional update but reads `previousAnswers` from current state. If multiple `endAnswer` fire concurrently (different generations), they could read stale `previousAnswers` and lose entries.  
**Impact:** Lost answer history under extreme concurrency.  
**Fix:** Use functional updater: `set(state => ({ previousAnswers: [newAnswer, ...state.previousAnswers.slice(0,19)] }))`

### RACE-7: `transcript` Cap Race — 201st Entry Loses 1st
**Severity:** Low  
**Location:** `store.ts:addTranscript()` → `set({ transcript: [...transcript.slice(-199), entry] })`  
**Issue:** Same as above — concurrent additions could cause off-by-one or lost entries.  
**Fix:** Functional updater.

### RACE-8: `activeFocusRole` / `activeFocusSource` Not Validated on `endAnswer`
**Severity:** Low  
**Location:** `store.ts:endAnswer()`  
**Issue:** These fields are set in `startAnswer` but not cleared in `endAnswer` (only `answering`, `answer`, `activeQuestion` cleared). If next `startAnswer` doesn't set them (e.g., different code path), stale values persist.  
**Impact:** Incorrect metadata on next answer.  
**Fix:** Clear in `endAnswer` or ensure all `startAnswer` paths set them.

---

## 5. Session Persistence & Recovery

### 5.1 Conversation History Persistence (ControlApp.tsx)

```typescript
// ControlApp.tsx lines 289-370
// Debounced save (900ms) to main process via IPC.conversationSave
// Only when:
// - retainConversationHistory !== false
// - persona !== "interview"
// - No active interview session
// - Not currently answering
// Saves: transcript (last 50), previousAnswers (last 20), lastQuestion, answer draft
```

### 5.2 Live Interview Session Persistence (liveSessionPersistence.ts)

```typescript
// Separate persistence for interview mode
// Saves: sessionId, status, snapshot (CV, role, JD), transcript, answers
// Can be resumed via "Continue Live Session" in Career workspace
```

### 5.3 Overlay Bounds Persistence (overlayBoundsPersistence.ts)

```typescript
// Saves overlay window position/size to settings.overlay.bounds
// Restored on window creation, clamped to current displays
```

---

## 6. Correctness Verdict

**PASS WITH REQUIRED FIXES** — The session lifecycle and race condition handling is fundamentally sound with well-designed generation guards (`answerSeq`, `sessionGeneration`, `requestId`). However, RACE-1 and RACE-2 are **critical correctness bugs** that cause actual incorrect behavior (ghost audio processing, double engines). RACE-3, RACE-4, RACE-5 are robustness issues. RACE-6, RACE-7, RACE-8 are low-severity edge cases.

---

## 7. Race Condition Summary Table

| ID | Component | Trigger | Impact | Severity | Fix Complexity |
|----|-----------|---------|--------|----------|----------------|
| RACE-1 | Pipeline.endSession | End Session while listening | Ghost audio, auto-answers after end | High | Low (2 lines) |
| RACE-2 | Pipeline.start | Double-click Start Listening | Double AudioEngine, duplicate transcripts | High | Low (3 lines) |
| RACE-3 | Pipeline.answerSeq | Long-running app | Theoretical stale acceptance | Medium | Low (1 line) |
| RACE-4 | Store.rollingSummary | New session start | Context contamination | Medium | Low (1 line) |
| RACE-5 | Overlay sync validation | Session gen wrap | Stale overlay display | Medium | Low (1 line) |
| RACE-6 | Store.previousAnswers | Concurrent endAnswer | Lost history entries | Low | Low (functional update) |
| RACE-7 | Store.transcript | Concurrent addTranscript | Lost transcript entries | Low | Low (functional update) |
| RACE-8 | Store.activeFocusRole | Missing clear | Incorrect metadata | Low | Low (1 line) |

---

## 8. Architecture Diagram: Race Guard Layers

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    THREE-LAYER RACE PROTECTION                               │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  LAYER 1: RENDERER (Pipeline)                                               │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │ answerSeq (per-answer)                                              │    │
│  │ • Incremented on every answer() call                                │    │
│  │ • cancelAnswer() aborts prior via callback + IPC                    │    │
│  │ • Callbacks validate: if (gen !== this.answerSeq) return;           │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                    │                                        │
│                                    ▼                                        │
│  LAYER 2: PRELOAD/RENDERER (llm.ts requestAnswer)                         │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │ requestId correlation                                               │    │
│  │ • Unique requestId per LLM request                                  │    │
│  │ • onToken/onEnd listeners filter by requestId                       │    │
│  │ • Cleanup on cancel/end                                             │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                    │                                        │
│                                    ▼                                        │
│  LAYER 3: MAIN PROCESS (ipc.ts + llm/index.ts)                             │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │ AbortController + Sender-based stream management                    │    │
│  │ • activeLlm Map<requestId, {controller, senderId}>                 │    │
│  │ • llmStart: abortSenderStreams(sender) — cancels sender's prior    │    │
│  │ • llmCancel: aborts by requestId (validated senderId)              │    │
│  │ • MAX_CONCURRENT_LLM_STREAMS = 2 (global cap)                      │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                    │                                        │
│                                    ▼                                        │
│  LAYER 4: SESSION ISOLATION (sessionGeneration)                            │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │ sessionGeneration (per-session)                                     │    │
│  │ • Incremented on start()/startManualSession()                      │    │
│  │ • Included in LlmRequest, OverlaySyncPayload                       │    │
│  │ • Store validates: if (gen !== activeAnswerGeneration) return      │    │
│  │ • Overlay validates: shouldAcceptOverlaySync(gen, lastAccepted)    │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

*End of Session Lifecycle & Race Conditions Audit*