# Eave Phase 4: Session Lifecycle and Conversation Isolation — Implementation Report

**Status:** Implemented and verified against automated unit/integration tests, TypeScript check, ESLint, and production build.  
**Predecessor:** [Phase 4 Audit](file:///home/starnex/Documents/keet/docs/research/phase4-session-lifecycle-audit.md), [Context & Memory Integration Audit](file:///home/starnex/Documents/keet/docs/research/context-and-memory-integration-audit.md)

---

## 1. Explicit Session State Model & Transition Rules

Phase 4 formalizes Eave's conversation lifecycle in [src/shared/types.ts](file:///home/starnex/Documents/keet/src/shared/types.ts) and enforces it in [Pipeline](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts):

- **States (`SessionLifecycleState`):**
  - `idle`: Initial pre-session state (`activeSessionId === null`, `audioActive === false`).
  - `starting`: Transitional state while opening audio capture (`startSession`) or initializing manual mode (`startManualSession`).
  - `active`: Session holds a live UUID `activeSessionId`, isolated transcript/history/answers, and either active audio (`audioActive === true`) or paused/manual input (`audioActive === false`).
  - `stopping`: Synchronous teardown barrier inside `endSession` while cancelling requests, stopping audio, and notifying main IPC.
  - `ended`: Terminal state for the ended session (`activeSessionId === null`, `audioActive === false`); a fresh session starts with a new UUID and higher `sessionGeneration`.

- **Transition Reasons (`SessionTransitionReason`):** `"start-live"`, `"start-manual"`, `"pause-audio"`, `"resume-audio"`, `"start-failed"`, `"end-session"`, `"new-session"`, `"clear-session"`, `"manual-end"`, `"app-shutdown"`.

- **Enforced Guards:**
  - Overlapping `startSession()` / `startManualSession()` calls while `starting` or `stopping` are rejected (`return false`) and increment `rejectedStaleResults`.
  - Duplicate `startSession()` calls while already `active` & `audioActive` are idempotent (`return true`) without creating duplicate audio engines.
  - Failed audio initialization (`initializeAudioForCurrentSession` throws) tears down resources, advances `sessionGeneration`, clears `activeSessionId`, records `endedAt`, and transitions cleanly to `"ended"` (`running === false`) rather than leaving Eave in a false active state.
  - Duplicate `endSession()` calls while `idle`, `stopping`, or `ended` are safe idempotent no-ops.

---

## 2. Session Identity (`sessionId` + `sessionGeneration`)

Every active session owns:
- `sessionId: string` — UUID (or injected test ID via `PipelineDeps.createId`), attached to `TranscriptEntry`, `LlmRequest`, `AnswerStartMeta`, `AnswerEntry`, and `OverlaySyncPayload`.
- `sessionGeneration: number` — monotonically incremented on session creation, failed startup rollback, pause-during-startup abort, and every `endSession()`.

---

## 3. Authoritative State Ownership Matrix

| Layer | Owner | Authoritative State |
| :--- | :--- | :--- |
| Session orchestration | `Pipeline` (`src/renderer/src/lib/pipeline.ts`) | `sessionState`, `activeSessionId`, `sessionGeneration`, `audioActive`, `history`, `lastCompletedAnswer`, `SessionDiagnosticsState`, audio & transcription controllers, active answer cancellation |
| Control UI store | `useStore` (`src/renderer/src/store.ts`) | Mirrored `sessionId`, `sessionGeneration`, `sessionState`, `sessionDiagnostics`, `transcript`, `answer`, `answering`, `activeAnswerSessionId`, `previousAnswers`, `micLevel`/`systemLevel` |
| Main process IPC | `registerIpc` (`src/main/ipc.ts`) | `senderSessionGeneration` per `WebContents.id`, `activeLlm` map with `AbortController`, `latestOverlayGeneration`, `lastOverlayPayload` |
| Floating overlay | `OverlayApp` (`src/renderer/src/overlay/OverlayApp.tsx`) | Synchronized `OverlaySyncPayload`, `lastGenerationRef`, local `historyOpen` / `expandedPrevId` / `showJumpLatest` UI state |
| Persistent config | Main settings (`settings.ts`) & `useStore.settings` / `micCheck` / `systemCheck` | Preserved across session start, pause, resume, clear, and shutdown |

---

## 4. Cleared vs Preserved Data

| Cleared on `endSession` / `newSession` / `clear-session` | Preserved Across Sessions |
| :--- | :--- |
| `Pipeline.history`, `Pipeline.lastUtterance`, `Pipeline.lastCompletedAnswer`, `activeSessionId` | Active & configured LLM/STT providers, models, API keys, endpoints (`Settings`) |
| `useStore.transcript`, `answer`, `answering`, `activeAnswerSessionId`, `activeQuestion`, `activeProviderLabel`, `activeShorter`, `answerStartedAt`, `answerDurationMs`, `previousAnswers`, `transcribing`, `error`, `micLevel`, `systemLevel` | Persistent `context` profile fields (`role`, `resume`, `jobDescription`, `extraContext`, `persona`, `customSystemPrompt`) |
| `ControlApp.lastFocus` and pending request callbacks | `appearance`, `overlay`, `behavior`, `capture` preferences & window privacy protections |
| `OverlayApp` local `historyOpen`, `expandedPrevId`, `showJumpLatest`, main `lastOverlayPayload` | `useStore.micCheck`, `useStore.systemCheck`, LLM health tracker & request diagnostics history |

---

## 5. Lifecycle Sequences

- **Live Session Start (`startSession()` / `start()`):** Resets transient conversation buffers -> increments `sessionGeneration` -> assigns new `sessionId` -> transitions `idle|ended -> starting` -> requests audio via `AudioEngine` -> verifies generation & state were not invalidated mid-startup -> transitions `starting -> active`.
- **Manual Session (`startManualSession()`):** Initializes an active session with `audioActive: false` when triggered via manual question composer (`ControlApp.triggerManual`) or answer trigger without opening audio hardware.
- **Pause / Resume (`pauseListening()` / `resumeListening()`):**
  - Pause stops active `AudioEngine`, aborts active transcriptions, cancels in-flight answer streaming, and transitions `audioActive: false` while **preserving** `sessionId`, `sessionState === "active"`, `history`, and `transcript`.
  - Resume re-initializes audio capture inside the same `sessionId` and generation (`resume-audio`), rejecting if `sessionState !== "active"` and preventing duplicate audio engines via `audioTransitioning` + `this.engine` guards.
- **End / Clear / New Session (`endSession(reason)` / `newSession(opts)`):** Transitions `-> stopping` -> increments `sessionGeneration` -> clears `activeSessionId` -> cancels active answer callback -> invokes `IPC.llmInvalidateSession(sessionGeneration)` -> stops `AudioEngine` & aborts pending transcription promises -> clears `history` / `lastUtterance` / `lastCompletedAnswer` -> transitions `-> ended` (`useStore.syncSession` resets transient store slices). `newSession()` calls `endSession("new-session")` followed by `startSession(opts)`.
- **App Shutdown:** `ControlApp` unmount/`beforeunload` calls `endSession("app-shutdown")` (which also terminates the Local Whisper web worker via `terminateWhisperFn`), and Electron main `app.on("will-quit")` calls `abortAllActiveLlmStreams()`.

---

## 6. Cancellation Strategy vs Stale-Result Rejection

Phase 4 enforces both active cancellation and post-completion isolation, and keeps the distinction explicit:

- **Truly Cancelled / Stopped:**
  - `AudioEngine.stop()`: sets `this.stopping = true`, drops `onaudioprocess`/`flush` buffers, stops `MediaStreamTrack`s, closes `AudioContext`s, clears channel buffers (`src/renderer/src/lib/audio.ts`).
  - `IPC.llmCancel` / `IPC.llmInvalidateSession` / `app.on("will-quit")`: calls `AbortController.abort()` on active main-process streams in `activeLlm`, aborting provider HTTP/SDK streams where transport supports `AbortSignal`.
  - `executeWithContextBudgetRetry` (`src/main/llm/budget.ts`): checks `isSessionValid?.()` before attempt 0 and before retry attempt 1 so ended sessions cannot start a Phase 3 context-reduction retry.
  - `handleUtterance` (`src/renderer/src/lib/pipeline.ts`): uses per-utterance `AbortController` raced against `transcribeUtterance(...)`.
- **Invalidated & Ignored (Already In-Flight Non-Preemptive Native Work):**
  - `AudioEngine` audio-context creation promises or a running Local Whisper worker inference pass cannot always be preempted mid-C++/WASM call (`pauseListening` aborts the awaiting promise; `"app-shutdown"` terminates the worker).
  - Any late resolution from `startSession`, `transcribeUtterance`, `AudioEngine.onUtterance`/`onLevel`, LLM `onToken`/`onDone`/`onError`, `useStore` mutations (`addTranscript`, `startAnswer`, `appendAnswer`, `endAnswer`, `syncSession`), main-process `IPC.llmStart`/`IPC.overlayPush`, or `OverlayApp` sync (`shouldAcceptOverlaySync`) is strictly dropped whenever `sessionGeneration` no longer matches.
  - Cross-session `Shorter` and `Regenerate` requests carrying `sourceSessionId !== activeSessionId` are rejected in `Pipeline.answer()`.

---

## 7. Overlay Sync, IPC Validation & Bounded Diagnostics

- **Overlay Sync ([src/shared/sessionSync.ts](file:///home/starnex/Documents/keet/src/shared/sessionSync.ts), [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx)):** `shouldAcceptOverlaySync(incoming, lastAcceptedGeneration)` drops stale packets from older generations; session change or `"ended"` closes expandable previous-answer drawers (`historyOpen`, `expandedPrevId`, `showJumpLatest`).
- **IPC Validation ([src/shared/ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts), [src/main/ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts)):** `validateSessionGeneration`, `sessionId`/`sessionGeneration` on `validateLlmRequest`, `sessionId`/`sessionGeneration`/`sessionState` on `validateOverlaySyncPayload`, and `IPC.llmInvalidateSession` (`senderSessionGeneration` & `latestOverlayGeneration` enforcement).
- **Operational Diagnostics (`SessionDiagnosticsState`):** Tracks only safe counters (`sessionGeneration`, `state`, `audioActive`, `startedAt`, `endedAt`, `invalidatedRequests`, `rejectedStaleResults`, `cancelledTranscriptions`, `audioCleanups`) and a rolling ring buffer of at most `20` state transitions (`recentTransitions`) — zero prompts, transcripts, answers, or secrets.

---

## 8. Verification & Known Limitations

- **Automated Verification (`tests/core.test.ts`, running under mocked `AudioEngine`, STT, LLM, and store harnesses in Node):**
  - `Phase 4 state machine: deterministic transitions, idempotency, overlap rejection, and failed start cleanup`
  - `Phase 4 session isolation: transcripts, LLM history, refinements, store sync, overlay sync, and IPC schemas`
  - `Phase 4 async race protection: stale LLM, STT, audio callbacks, and Phase 3 budget retries are blocked after end/reset`
  - `Phase 4 resource cleanup: audio engines, invalidations, whisper shutdown termination, and pause/resume hygiene`
  - `Phase 4 persistence and diagnostics: settings survive session resets and diagnostics remain secret-free and bounded`
  - Combined test suite (`npm test`), `npm run typecheck`, `npm run lint`, and `npm run build` executed cleanly (46 / 46 tests passed).
- **Not Live-Verified in Headless Environment:** End-to-end live Electron window creation, Wayland overlay IPC timing under desktop compositors, live microphone/loopback capture hardware teardown, and real streaming HTTP aborts across live LLM endpoints require manual interactive verification.
- **Deferred Scope:** Persistent profile vs ephemeral session context separation (Phase 5) and rolling session summarization (Phase 6) remain untouched and deferred.
