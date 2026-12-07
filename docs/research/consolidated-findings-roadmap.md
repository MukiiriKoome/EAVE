# Consolidated Findings & Remediation Roadmap

**Date:** 2026-12-07  
**Scope:** Unified view of all findings from the four workflow audits, prioritized by severity and impact.

---

## 1. Executive Summary

| Audit | Critical | High | Medium | Low | Total |
|-------|----------|------|--------|-----|-------|
| Conversation Workflow | 0 | 0 | 2 | 2 | 4 |
| Start Listening Workflow | 0 | 1 | 4 | 2 | 7 |
| Shared Infrastructure | 0 | 1 | 5 | 1 | 7 |
| IPC & Security | 0 | 0 | 6 | 1 | 7 |
| Session Lifecycle & Races | 0 | 2 | 3 | 3 | 8 |
| **TOTAL** | **0** | **4** | **20** | **9** | **33** |

**No Critical (system-breaking) findings.** Four High-severity findings require immediate attention. Twenty Medium findings should be addressed in next sprint. Nine Low findings are quality improvements.

---

## 2. High-Severity Findings (Must Fix)

### H1: AudioEngine Not Stopped on `endSession()` — Ghost Audio Processing
**Source:** Session Lifecycle Audit (RACE-1)  
**File:** `src/renderer/src/lib/pipeline.ts:endSession()`  
**Impact:** After user clicks "End Session", microphone/system audio continues capturing. Utterances still emitted to pipeline callbacks. Can trigger auto-answers, pollute transcript, waste STT/LLM calls.  
**Fix:** 
```typescript
// In endSession():
this.audioEngine?.stop();
this.audioEngine = null;
```

### H2: `start()` Creates Double AudioEngine on Rapid Clicks
**Source:** Session Lifecycle Audit (RACE-2)  
**File:** `src/renderer/src/lib/pipeline.ts:start()`  
**Impact:** Double-click "Start Listening" → two AudioEngines running simultaneously → duplicate transcripts, double STT/LLM calls, audio device conflicts.  
**Fix:**
```typescript
// At start of start():
if (this.audioEngine) {
  await this.audioEngine.stop();
  this.audioEngine = null;
}
```

### H3: No Deduplication for Rapid-Fire Auto-Answers
**Source:** Start Listening Audit (FINDING-1)  
**File:** `src/renderer/src/lib/pipeline.ts:handleUtterance()`  
**Impact:** Multiple "them" utterances in quick succession each trigger separate `answer()` call. Each increments `answerSeq`, cancels previous. Wastes LLM quota, creates UI flicker.  
**Fix:** Add debounce/coalescing window (2-3s) for auto-answers:
```typescript
private autoAnswerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
private pendingAutoAnswerContext: string[] = [];

private scheduleAutoAnswer(text: string): void {
  this.pendingAutoAnswerContext.push(text);
  if (this.autoAnswerDebounceTimer) clearTimeout(this.autoAnswerDebounceTimer);
  this.autoAnswerDebounceTimer = setTimeout(() => {
    const combined = this.pendingAutoAnswerContext.join(" ");
    this.pendingAutoAnswerContext = [];
    this.answer(combined, { source: "auto", focusSource: "transcript" });
  }, 2500);
}
```

### H4: Pipeline Callbacks Not Nullified on Session End — State Corruption
**Source:** Shared Infrastructure Audit (FINDING-1)  
**File:** `src/renderer/src/lib/pipeline.ts:endSession()`  
**Impact:** In-flight LLM streams completing after `endSession()` can call `onAnswerDelta`/`onAnswerDone`/`onAnswerCancel` and mutate store for dead session.  
**Fix:**
```typescript
// In endSession():
this.onTranscript = () => {};
this.onAnswerDelta = () => {};
this.onAnswerDone = () => {};
this.onAnswerCancel = () => {};
this.onAnswerStart = () => {};
// Or set to null and add null checks in call sites
```

---

## 3. Medium-Severity Findings (Should Fix)

### M1: `rollingSummary` Not Cleared on Session Change
**Source:** Session Lifecycle (RACE-4), Shared Infra (FINDING-6)  
**Fix:** In `syncSession`, clear if `sessionId` changed.

### M2: Overlay Sync Validation Missing `sessionId` Check
**Source:** Session Lifecycle (RACE-5), Shared Infra (FINDING-3)  
**Fix:** Pass expected `sessionId` to `shouldAcceptOverlaySync`.

### M3: No Input Sanitization on Manual Questions
**Source:** Conversation Audit (FINDING-1)  
**Fix:** Add max length, basic sanitization, token estimation in `askManual()`.

### M4: `looksLikeQuestion()` Heuristic Is Fragile
**Source:** Start Listening Audit (FINDING-2)  
**Fix:** Expand patterns or add lightweight classifier.

### M5: No Transcript Deduplication Across VAD Boundaries
**Source:** Start Listening Audit (FINDING-3)  
**Fix:** Merge adjacent same-speaker entries within 2s window.

### M6: System Audio Capture Error Handling Weak
**Source:** Start Listening Audit (FINDING-5)  
**Fix:** Map error codes to OS-specific user guidance (macOS Screen Recording, Windows privacy settings).

### M7: Local Whisper WebWorker Has No Timeout Guard
**Source:** Start Listening Audit (FINDING-6)  
**Fix:** `Promise.race` with timeout, fallback to cloud STT.

### M8: Overlay Sync Payload Semantic Validation Missing
**Source:** IPC Security Audit (FINDING-1)  
**Fix:** Add semantic rules (e.g., `answering && !answer` → invalid).

### M9: No Rate Limit on Overlay `triggerAnswer`
**Source:** IPC Security Audit (FINDING-2)  
**Fix:** Per-window rate limit (1 request per 2s) in main process.

### M10: `settings:set` from Overlay Allows Click-Through Without Confirmation
**Source:** IPC Security Audit (FINDING-3)  
**Fix:** Require user gesture or add cooldown.

### M11: `app:eraseAllData` Role Check Not at Handler Entry
**Source:** IPC Security Audit (FINDING-4)  
**Fix:** Move `isTrustedSender` check to first line of handler.

### M12: `llmInvalidateSession` Accepts Any Generation
**Source:** IPC Security Audit (FINDING-5)  
**Fix:** Validate against known sessions or remove if unused.

### M13: CSP Nonce for Inline Scripts
**Source:** IPC Security Audit (FINDING-6)  
**Fix:** Verify CSP uses nonces/hashes, not `'unsafe-inline'`.

### M14: DesktopCapturer Source Selection No User Consent UI
**Source:** IPC Security Audit (FINDING-7)  
**Fix:** Present source selection in control window before capture.

### M15: Regenerate Path Doesn't Clear Previous Answer Visually
**Source:** Conversation Audit (FINDING-2)  
**Fix:** Clear `answer` in store immediately on regenerate, show skeleton.

### M16: Manual Session Creation Race Condition
**Source:** Conversation Audit (FINDING-3)  
**Fix:** Guard: `if (this.sessionState === "starting") return false;`

### M17: Overlay Sync Includes Full Previous Answers on Every Push
**Source:** Conversation Audit (FINDING-4)  
**Fix:** Separate full sync (session change) from delta sync (answer streaming).

### M18: Store `previousAnswers` Cap (20) vs Overlay Display (6) Inconsistent
**Source:** Shared Infra Audit (FINDING-2)  
**Fix:** Align caps or make overlay cap configurable.

### M19: `answerSeq` Can Overflow (Theoretical)
**Source:** Shared Infra Audit (FINDING-5)  
**Fix:** Reset `answerSeq = 0` in `endSession()` or use `BigInt`.

### M20: Store Functional Updates for Concurrent Mutations
**Source:** Session Lifecycle (RACE-6, RACE-7)  
**Fix:** Use functional updaters in `endAnswer`, `addTranscript`.

---

## 4. Low-Severity Findings (Nice to Have)

### L1: `activeFocusRole` / `activeFocusSource` Not Cleared on `endAnswer`
**Source:** Session Lifecycle (RACE-8)  
**Fix:** Clear in `endAnswer`.

### L2: Overlay Click-Through Recovery Notice Could Be More Prominent
**Source:** General UX observation  
**Fix:** Enhance visual prominence.

### L3: AnswerMarkdown Streaming Could Show Token Count
**Source:** General UX observation  
**Fix:** Add optional token counter in overlay header.

### L4: No Keyboard Shortcut Hint for "Answer Now" in Overlay Empty State
**Source:** General UX observation  
**Fix:** Show `Ctrl/Cmd+Enter` hint when no answer.

### L5: Pipeline `status` Strings Not Internationalized
**Source:** General observation  
**Fix:** Extract to i18n system.

### L6: AudioEngine `MAX_BUFFER_SAMPLES` Hardcoded
**Source:** General observation  
**Fix:** Make configurable via settings.

### L7: Local Whisper Model Not User-Selectable
**Source:** General observation  
**Fix:** Add model selection in settings.

### L8: Rolling Summary Token Budget Not Exposed
**Source:** General observation  
**Fix:** Show context usage in diagnostics.

### L9: No Automated Test for Race Conditions
**Source:** General observation  
**Fix:** Add integration tests simulating rapid clicks, concurrent streams.

---

## 5. Remediation Roadmap

### Sprint 1 (Week 1-2): Critical Correctness Fixes
| ID | Task | Files | Est. Hours |
|----|------|-------|------------|
| H1 | Stop AudioEngine in `endSession()` | `pipeline.ts` | 1 |
| H2 | Guard `start()` against double AudioEngine | `pipeline.ts` | 1 |
| H3 | Add auto-answer debounce/coalescing | `pipeline.ts` | 4 |
| H4 | Nullify pipeline callbacks in `endSession()` | `pipeline.ts` | 1 |
| **Subtotal** | | | **7** |

### Sprint 2 (Week 3-4): Session Integrity & Security
| ID | Task | Files | Est. Hours |
|----|------|-------|------------|
| M1 | Clear `rollingSummary` on session change | `pipeline.ts`, `store.ts` | 2 |
| M2 | Add `sessionId` validation to overlay sync | `sessionSync.ts`, `OverlayApp.tsx` | 2 |
| M8 | Semantic validation for overlay payload | `ipc.ts` | 3 |
| M9 | Rate limit overlay `triggerAnswer` | `ipc.ts` | 2 |
| M11 | Move role check to handler entry | `ipc.ts` | 1 |
| M16 | Guard manual session creation race | `pipeline.ts` | 1 |
| **Subtotal** | | | **11** |

### Sprint 3 (Week 5-6): Quality & Robustness
| ID | Task | Files | Est. Hours |
|----|------|-------|------------|
| M3 | Input sanitization on manual questions | `pipeline.ts` | 2 |
| M4 | Improve `looksLikeQuestion()` heuristic | `pipeline.ts` | 3 |
| M5 | Transcript deduplication | `pipeline.ts` | 3 |
| M6 | Better system audio error messages | `audio.ts`, `main/index.ts` | 4 |
| M7 | Local Whisper timeout + fallback | `localWhisperClient.ts`, `pipeline.ts` | 4 |
| M10 | Click-through requires user gesture | `ipc.ts`, `OverlayApp.tsx` | 2 |
| M12 | Remove/validate `llmInvalidateSession` | `ipc.ts`, `preload/index.ts` | 1 |
| M13 | Verify CSP nonces | `main/index.ts` | 2 |
| M14 | DesktopCapturer source selection UI | `main/index.ts`, `LivePanel.tsx` | 5 |
| M20 | Functional updates for store mutations | `store.ts` | 2 |
| **Subtotal** | | | **28** |

### Sprint 4 (Week 7-8): Polish & UX
| ID | Task | Files | Est. Hours |
|----|------|-------|------------|
| M15 | Clear answer on regenerate | `ControlApp.tsx`, `store.ts` | 2 |
| M17 | Separate full vs delta overlay sync | `ControlApp.tsx` | 3 |
| M18 | Align previousAnswers caps | `store.ts`, `ControlApp.tsx` | 1 |
| M19 | Reset answerSeq on session end | `pipeline.ts` | 1 |
| L1 | Clear focusRole/focusSource on endAnswer | `store.ts` | 1 |
| L9 | Add race condition integration tests | `tests/` | 8 |
| **Subtotal** | | | **16** |

**Total Estimated Effort: ~62 hours (~2 weeks for 1 engineer, 1 week for 2)**

---

## 6. Architecture Strengths (What Works Well)

1. **Generation-based isolation** (`answerSeq`, `sessionGeneration`, `requestId`) is a robust, well-implemented pattern that correctly handles all identified race scenarios.

2. **Capability separation** between control and overlay windows is correctly enforced at IPC layer with sender validation and payload filtering.

3. **API keys never leave main process** — stored in `safeStorage`, accessed only by provider adapters.

4. **Overlay is truly read-only** — cannot trigger STT, LLM, or access sensitive data.

5. **Session persistence** correctly distinguishes Conversation history (user-facing) from Interview sessions (structured).

6. **AudioEngine backgroundThrottling: false** ensures capture continues when control window minimized/hidden.

7. **Panic hide** properly preserves audio/processing while hiding UI.

8. **Rolling summaries** maintain context within token budgets.

9. **Provider abstraction** cleanly supports 7+ LLM providers with unified streaming interface.

10. **Diagnostics/telemetry** captured at main process for operational visibility.

---

## 7. Files Requiring Changes (Priority Order)

| Priority | File | Findings Addressed |
|----------|------|-------------------|
| P0 | `src/renderer/src/lib/pipeline.ts` | H1, H2, H3, H4, M1, M3, M4, M5, M16, M19 |
| P0 | `src/renderer/src/store.ts` | M1, M20, L1 |
| P1 | `src/main/ipc.ts` | M8, M9, M11, M12 |
| P1 | `src/shared/sessionSync.ts` | M2 |
| P1 | `src/renderer/src/overlay/OverlayApp.tsx` | M2, M10 |
| P2 | `src/renderer/src/lib/audio.ts` | M6 |
| P2 | `src/main/index.ts` | M6, M13, M14 |
| P2 | `src/renderer/src/lib/localWhisperClient.ts` | M7 |
| P3 | `src/renderer/src/control/ControlApp.tsx` | M15, M17 |
| P3 | `src/renderer/src/control/LivePanel.tsx` | M14 |
| P4 | `tests/` (new) | L9 |

---

## 8. Testing Strategy for Remediation

### Unit Tests (Add to existing test suite)
- `pipeline.test.ts`: Race conditions (H1, H2, H3, H4, M16)
- `sessionSync.test.ts`: Generation validation (M2)
- `store.test.ts`: Functional updates (M20), cap alignment (M18)
- `ipc.test.ts`: Payload validation (M8), rate limiting (M9)

### Integration Tests (New)
- **Rapid Start/Stop**: Click Start Listening 5x rapidly → verify single AudioEngine
- **Concurrent Answers**: Trigger 3 manual questions in 500ms → verify only last completes
- **Auto-Answer Coalescing**: Simulate 3 "them" utterances in 1s → verify single LLM call
- **Session Transition**: Start Listening → End → Start Conversation → verify no ghost state
- **Overlay Sync**: Simulate delayed payload from old session → verify rejected

### E2E Tests (Playwright)
- Full Start Listening workflow: permission grant → capture → transcription → answer → overlay display
- Conversation workflow: type question → answer → regenerate → shorter → overlay sync
- Panic hide/restore: verify audio continues during hide

---

## 9. Risk Assessment if Findings Not Addressed

| Risk | Likelihood | Impact | Mitigation if Deferred |
|------|------------|--------|------------------------|
| Ghost audio after End Session | High (common user action) | Privacy concern, wasted API costs | User education: "Wait for session to fully end" |
| Double AudioEngine on double-click | Medium (common) | Audio conflicts, duplicate transcripts | Debounce Start button in UI (1s) |
| Auto-answer spam | Medium (meetings with rapid Q&A) | API quota exhaustion | Monitor API usage, add server-side rate limit |
| Stale overlay state | Low (requires timing) | UI confusion | Acceptable UX degradation |
| Context contamination | Low (session switching) | Wrong answers | User notices and re-asks |

---

*End of Consolidated Findings & Remediation Roadmap*