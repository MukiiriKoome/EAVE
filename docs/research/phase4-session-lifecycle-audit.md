# Eave Phase 4: Session Lifecycle & Conversation Isolation Audit (Stage A)

**Scope:** Pre-implementation audit of session boundaries, resource teardown, async race guards, and control/overlay isolation across Eave (`/home/starnex/Documents/keet`).

---

## 1. Existing Lifecycle Inventory (15 Inspection Points)

1. **Where listening starts:** `ControlApp.tsx:246-277` (`start()`) -> validates audio source config -> calls `pipelineRef.current?.start()` (`src/renderer/src/lib/pipeline.ts:93-151`) -> `useStore.setListening(true)` -> shows overlay.
2. **Where listening stops:** `ControlApp.tsx:279-282` (`stop()`) -> calls `pipelineRef.current?.stop()` (`pipeline.ts:153-182`) -> `useStore.setListening(false)`.
3. **Where microphone capture starts/stops:** `AudioEngine.start()` (`src/renderer/src/lib/audio.ts:202-274`) calls `openMicrophoneStream()` and `openSystemAudioStream()`; `AudioEngine.stop()` (`audio.ts:336-374`) detaches `onaudioprocess`, `onended`, `devicechange`, stops tracks, and closes `AudioContext`.
4. **Where audio streams and tracks are managed:** `AudioEngine.channels` (`src/renderer/src/lib/audio.ts:26-38, 276-323`). Note: `onaudioprocess` and `flush()` do not currently short-circuit on `this.stopping`, and channel buffers are discarded only when `this.channels = []` runs at the end of `stop()`.
5. **Where transcription workers are created, reused, and terminated:** `src/renderer/src/lib/localWhisperClient.ts` lazily spawns a module singleton `Worker` (`./localWhisper.worker.ts`) tracked with `pending = new Map<string, Pending>()` and terminates on `beforeunload` (`terminateLocalWhisper()`).
6. **Where transcript segments are stored:** `useStore.transcript` (`src/renderer/src/store.ts:56`, capped at 200) and `Pipeline.history` (`src/renderer/src/lib/pipeline.ts:67`, capped at 40).
7. **Where conversation history is created/updated:** `Pipeline.pushEntry()` (`pipeline.ts:264-279`) pushes live/manual user/other entries; `Pipeline.recordAssistantAnswer()` (`pipeline.ts:304-332`) appends or replaces `assistant` turns on stream completion.
8. **Where assistant answers are stored:** `useStore.answer` (active answer) + `useStore.previousAnswers` (up to 20 archived entries in `src/renderer/src/store.ts`), plus `Pipeline.history` (`role: "assistant"`) and `Pipeline.lastCompletedAnswer` (`pipeline.ts:68`).
9. **Where previous answers are used for Shorter and Regenerate:** `LivePanel.tsx:504-555` (`Shorter`, `Regenerate`, and `PreviousAnswerItem.onRegenerate`) passes `previousAnswer` into `ControlApp.triggerAnswer` -> `Pipeline.answer()`. Currently neither carries a session ID binding.
10. **Where manual questions enter the pipeline:** `LivePanel.tsx:374-404` -> `ControlApp.triggerManual` -> `Pipeline.askManual()` (`pipeline.ts:282-289`). Note: `askManual` can be invoked even when no session is active or during shutdown without an explicit session start.
11. **Where pending LLM requests are tracked:** Renderer tracks `Pipeline.answerSeq` + `cancelAnswer` (`pipeline.ts:64, 69`), plus `llm.ts:requestAnswer()` listeners. Main tracks `activeLlm = new Map<string, { controller, senderId, startedAt }>()` (`src/main/ipc.ts:99-102`).
12. **Where `AbortController`s are created/used:** Renderer `Pipeline.transcriptionControllers` (`pipeline.ts:75`), Main `IPC.llmStart` (`src/main/ipc.ts:270`), Main `executeTimedStream` combined signal (`src/main/llm/index.ts:302`), and `providerService` test/model discovery controllers.
13. **Where overlay state is synchronized:** `ControlApp.tsx:214-244` effect pushes `OverlaySyncPayload` over `IPC.overlayPush` -> `src/main/ipc.ts:370-377` (`lastOverlayPayload`) -> `IPC.overlaySync` -> `OverlayApp.tsx:68-72`.
14. **Where settings and persistent profile context are stored:** `<userData>/settings.json` (+ `.bak`), managed by `src/main/settings.ts` and mirrored to `useStore.settings`. Note: `context` (`persona`, `role`, `resume`, `jobDescription`, `extraContext`, `customSystemPrompt`) lives in persistent settings today — Eave does not yet have a separate session-notes field or dedicated persistent profile subsystem (deferred to Phase 5).
15. **Whether any session-like identifier or lifecycle state already exists:** Only `Pipeline.sessionId: number` (`pipeline.ts:63`) exists—and it increments **only** on `Pipeline.start()` / `stop()`, NOT on `reset()`, is never assigned a UUID, never leaves `Pipeline`, and is absent from `TranscriptEntry`, `LlmRequest`, `useStore`, `IPC`, `OverlaySyncPayload`, and `diagnostics`.

---

## 2. Explicit Answers to Audit Questions

1. **Does stopping listening currently clear conversation history?**  
   **No.** `Pipeline.stop()` stops audio capture and in-flight requests, leaving `Pipeline.history`, `useStore.transcript`, `useStore.answer`, and `useStore.previousAnswers` intact.
2. **Can pending LLM requests finish after the user stops listening?**  
   `Pipeline.stop()` calls `cancelAnswer?.()`, which sends `IPC.llmCancel` to abort the main controller. However, if `reset()` (`clearConversation`) is called without `stop()`, in-flight transcriptions keep running (`transcriptionControllers` are NOT aborted inside `reset()`!). Also on `will-quit` (`src/main/index.ts:199-204`), `activeLlm` controllers are NOT explicitly aborted.
3. **Can an old response overwrite a newer session's answer?**  
   If an IPC message or delayed event arrived outside `Pipeline.answerSeq` (e.g., overlay sync out-of-order replay via `overlayRequestSync` or a store action fired asynchronously without checking a session generation), or if a Phase 3 `executeWithContextBudgetRetry` retries right around cancellation, there is no shared `sessionGeneration` check in `budget.ts`, `ipc.ts`, `store.ts`, or `OverlayApp.tsx`.
4. **Can an in-flight transcription append text after a new session starts?**  
   Yes during **clear/new session**: `Pipeline.reset()` does **not** increment `this.sessionId` and does **not** abort `this.transcriptionControllers`. An in-flight Whisper/Groq transcription started before Clear will resolve afterward with `sessionAtStart === this.sessionId` and inject stale speech into the freshly cleared conversation!
5. **Can manual questions be submitted after a session ends?**  
   Currently `Pipeline.askManual()` accepts questions regardless of session state because there is no explicit `idle`/`stopping`/`ended` state check; if `ControlApp` calls it via `LivePanel`, it runs without creating or checking an active session.
6. **Can Shorter or Regenerate operate on an answer from an old session?**  
   There is no `sourceSessionId` check on `Shorter` or `Regenerate`; if stale UI state held an item from an old session, it could be dispatched into the new session.
7. **Does the overlay retain stale answer content?**  
   If `endSession` clears store state synchronously, `ControlApp`'s effect should push empty state—but `OverlayApp` currently keeps local UI state (`historyOpen`, `expandedPrevId`, `showJumpLatest`) and accepts any `IPC.overlaySync` payload without verifying `sessionGeneration >= lastAcceptedGeneration`.
8. **Can restarting listening accidentally reuse old transcript history?**  
   **Yes (Confirmed).** Stopping Meeting A and clicking **Start listening** for Meeting B calls `Pipeline.start()`, which reuses Meeting A's `Pipeline.history` (up to 14 turns sent to LLM!) and `useStore.transcript` / `previousAnswers`.
9. **Does application shutdown properly clean up session resources?**  
   `ControlApp` unmount calls `pipelineRef.current?.stop()`, `localWhisperClient` registers `beforeunload -> terminateLocalWhisper()`, and `main/index.ts` unregisters shortcuts/tray. Missing: `ControlApp` `beforeunload` explicit `endSession("app-shutdown")` and `main/ipc.ts` aborting active LLM streams on `will-quit`.
10. **Does switching between live and manual input preserve the intended session?**  
    Yes within one meeting (`askManual` and live listening share `Pipeline`), once live start creates a session OR manual start creates one when `idle`/`ended` and audio pause/resume keeps the same `sessionId`.
11. **Are there multiple independent sources of truth for whether a session is active?**  
    **Yes.** `Pipeline.engine !== null` (`Pipeline.running`), `useStore.listening`, and `Pipeline.starting` can drift if start/stop fail or overlap, while manual-only practice sessions exist without any "active session" representation at all.

---

## 3. Proposed State Machine & Architecture

### Authoritative State Model (`SessionLifecycleState`)

`Pipeline` owns the single authoritative session machine, synchronized outward to `useStore` and `OverlayApp`:

```
  idle ──(startSession / startManualSession)──▶ starting ──(init ok)──▶ active
    ▲                                                │                     │
    │                                          (init fails /        (endSession /
    │                                           raced end)           clear / app-shutdown)
    │                                                ▼                     ▼
    └───────────────(new startSession)──────────── ended ◀──────────── stopping
```

- **`audioActive` (sub-state inside `active`):**
  - `pauseListening()`: Stops audio capture (`AudioEngine`), aborts in-flight transcriptions, sets `audioActive = false` while keeping `sessionState === "active"`, `activeSessionId`, `history`, and `previousAnswers` intact so pausing mid-call doesn't erase notes.
  - `resumeListening()`: Restarts `AudioEngine` within the **same** `sessionId` and `sessionGeneration`.
  - `endSession()` / `New session`: Stops audio + aborts LLM & transcription + increments `sessionGeneration` (both locally and via `IPC.llmInvalidateSession`) + clears all transient session state (`history`, `transcript`, `answer`, `previousAnswers`, overlay) + transitions through `stopping -> ended`, while strictly preserving persistent `settings` (`apiKeys`, provider/model selection, `context`, `appearance`, shortcuts).

### Files Expected to Change

- `src/shared/types.ts`, `src/shared/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/shared/ipcValidation.ts`
- `src/main/llm/budget.ts`, `src/main/llm/index.ts`, `src/main/ipc.ts`, `src/main/index.ts`
- `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/store.ts`
- `src/renderer/src/control/ControlApp.tsx`, `src/renderer/src/control/LivePanel.tsx`, `src/renderer/src/overlay/OverlayApp.tsx`
- `tests/core.test.ts`
- `docs/research/phase4-session-lifecycle-implementation.md` & `docs/research/context-and-memory-integration-audit.md`

### Test Strategy

Cover state transitions, cross-session isolation, async races (LLM stream/completion, transcription resolution, audio callbacks, Phase 3 budget retry after invalidation, overlay stale-generation rejection), resource cleanup idempotency, and persistent settings survival using deterministic mocked dependencies in `tests/core.test.ts`.
