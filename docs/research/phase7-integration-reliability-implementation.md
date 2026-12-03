# Eave Phase 7: End-to-End Integration, Reliability & Privacy Hardening — Report

**Branch:** `main` (`dda8b45` ahead of `origin/main`)  
**Scope:** System-wide verification, hardening, multi-layer integration testing, live Electron Wayland boot check, and manual verification guide across Phases 1–6 (without starting Phase 8 or adding cross-session memory, embeddings, RAG, or cloud sync).

---

## 1. Initial Repository State (Before Phase 7 Edits)

Before Phase 7 modifications began:
- **Committed baseline (`HEAD = dda8b45`):** Stage 1, Stage 2, Groq/Fireworks providers + strict routing + diagnostics, Context Audit, and Phases 1–3.
- **Uncommitted Phase 4–6 working tree (`23` modified files, zero staged changes):**
  - `docs/research/context-and-memory-integration-audit.md`, `src/main/{index,ipc,settings}.ts`, `src/main/llm/{budget,index,prompt}.ts`, `src/preload/index.ts`, `src/renderer/src/{control/ControlApp,control/LivePanel,control/SettingsPanel,lib/audio,lib/llm,lib/pipeline,overlay/OverlayApp,store}.ts(x)`, `src/shared/{api,contextModes,diagnostics,ipc,ipcValidation,types}.ts`, `tests/core.test.ts`
  - Pre-existing untracked files preserved untouched: `.agents/`, `eave_refined_original_palette.html`, `skills-lock.json`, `docs/research/eave-ui-ux-audit.md`, `docs/research/eave-design-system-implementation.md`, `docs/research/phase4-session-lifecycle-audit.md`, `docs/research/phase4-session-lifecycle-implementation.md`, `docs/research/phase5-persistent-profile-implementation.md`, `docs/research/phase6-rolling-summary-implementation.md`, `src/shared/profile.ts`, `src/shared/sessionSync.ts`, `src/shared/summary.ts`, `src/main/llm/summarizer.ts`.
- **Concurrent agent safety check:** Verified `ps aux` (`claude` PID `114051` was idle at rest, zero `.git/*.lock` files, zero source modifications during inspection). Left the user's running `electron-vite dev` (`PID 94434`) untouched.

---

## 2. Architecture & Execution Paths Inspected

Traced end-to-end execution across:
1. **Session lifecycle & UI ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx), [SettingsPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx), [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx)):** Session creation (`start`, `triggerManual`, `triggerAnswer`), banner retry (`retry-answer`), pause/resume (`stop`), clear/new session (`onClear`), mode switches, profile editing, and `overlay:push` mirroring.
2. **Pipeline & Store ([pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts), [store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts)):** Sequential `turnSeqCounter`, `handleUtterance` -> `pushEntry`, `askManual`, `answer`, `triggerSummaryIfEligible`, and Zustand stale-generation guards.
3. **IPC & Main Process ([ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts), [ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts), [settings.ts](file:///home/starnex/Documents/keet/src/main/settings.ts), [summarizer.ts](file:///home/starnex/Documents/keet/src/main/llm/summarizer.ts), [prompt.ts](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts), [budget.ts](file:///home/starnex/Documents/keet/src/main/llm/budget.ts), [llm/index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts)):** Sender trust validation, `senderSessionGeneration`, `activeLlm` vs `activeSummaries`, overlay settings stripping (`toOverlayRendererSettings`), multi-turn conversion for all 7 providers, and content-free diagnostics (`sanitizeRequestMetric`).

---

## 3. Audit Findings Grouped by Severity & Bugs Fixed

### High / Reliability & State Integrity
1. **Mid-startup cancellation flipped ControlApp UI into false listening state ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx)):**
   - **Reproduction:** User clicks **Start listening**, then stops/cancels before `AudioEngine.start()` finishes resolving (`startSession()` resolves `false` with `pipeline.running === false`). Previously `ControlApp.start()` unconditionally called `setListening(true)` and `window.keet.overlay.setVisible(true)`.
   - **Fix:** Checked `if (pipelineRef.current?.running)` after `await pipelineRef.current?.start()` before marking `listening: true` or showing the overlay; otherwise sets `listening: false`.
2. **Hung provider ignoring `AbortSignal` could stall `generateRollingSummaryWithTransport` ([summarizer.ts](file:///home/starnex/Documents/keet/src/main/llm/summarizer.ts)):**
   - **Reproduction:** If an OpenAI-compatible proxy or transport hangs indefinitely without honouring `AbortSignal`, awaiting `runCompletion` directly stayed hung beyond `SUMMARY_TIMEOUT_MS` / shutdown.
   - **Fix:** Raced `opts.runCompletion(...)` against a clean `controller.signal` abort promise (detaching the listener in `finally` and absorbing post-race rejections safely).
3. **Weak watermark check on returned summary & cooldown triggered on cancellation ([pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts)):**
   - **Reproduction:** (a) A malformed or mismatched IPC result returning `lastSummarizedTurnSeq > req.toTurnSeq` or mismatched `summaryVersion` could advance the watermark past unsummarized turns. (b) Cancelled summary jobs (`errorCategory: "cancelled"`) set `lastSummaryFailureAt` and flipped UI status to `"unavailable"`.
   - **Fix:** Enforced exact `validSummary.summaryVersion === req.summaryVersion && validSummary.lastSummarizedTurnSeq === req.toTurnSeq`, and handled `"cancelled"` cleanly without setting error cooldown or `"unavailable"` status.

### Medium / Continuity & Token-Budget Integration
4. **Listen-only sessions (`autoAnswer: false` or mic/non-question utterances) never triggered rolling summaries ([pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts)):**
   - **Reproduction:** When `autoAnswer` is disabled (or utterances are non-questions), `pushEntry()` accumulated 10+ spoken turns without calling `answer()`, so `onAnswerDone` never ran and `triggerSummaryIfEligible()` never fired until the user manually clicked Answer.
   - **Fix:** Triggered `void this.triggerSummaryIfEligible()` at the end of `handleUtterance()` whenever a live utterance is appended without starting an auto-answer stream.
5. **Large persistent profile (up to `6,000` chars) could starve compact rolling summary under tight token windows ([budget.ts](file:///home/starnex/Documents/keet/src/main/llm/budget.ts)):**
   - **Reproduction:** Because `profile:*` blocks preceded `summary:rolling` in `contextBlocks`, an oversized `profile.background` could consume all `contextAllocationBudget`, leaving `0` tokens for the active session's `summary:rolling` block.
   - **Fix:** Reserved up to 35% of `contextAllocationBudget` (`pendingSummaryReserve`) when both `profile` and `summary` blocks exist, releasing the reserve when reaching `summary` blocks. Essential instructions, current question (`focus`), refinement turns, `reservedOutputTokens`, `reservedForHistory` recent turns, and `session:*` remain higher priority.
6. **Banner `"retry-answer"` omitted `sourceSessionId` ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx)):**
   - **Fix:** Added `sourceSessionId: st.activeAnswerSessionId ?? st.sessionId` so banner-triggered retries honor Phase 4 cross-session isolation.

### Low / IPC Hygiene & Performance
7. **Unified `senderSessionGeneration` tracking across `IPC.llmSummarize` & `IPC.llmStart` plus `destroyed` cleanup ([ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts)):**
   - **Fix:** Added `trackSenderGeneration()` updating the per-sender generation across `IPC.llmStart`, `IPC.llmInvalidateSession`, and `IPC.llmSummarize`, and deleting `senderSessionGeneration` entries on window destroy so closed `WebContents` IDs cannot accumulate.
8. **Zero-copy reverse scan on streaming overlay sync ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx)):**
   - **Fix:** Replaced `[...transcript].reverse().find(...)` with a backward `for` loop on every `answer` token update.

---

## 4. Tests Added in Phase 7

Added 2 end-to-end multi-layer integration tests in [tests/core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts):
1. `Phase 7 end-to-end integration: full session lifecycle, live/manual conversation, incremental summary, mode filtering, profile isolation, and all 7 providers` — chains `Pipeline`, `AudioEngineOptions`, `validateLlmRequest`, `validateRollingSummaryRequest`, `generateRollingSummaryWithTransport`, `buildConversationWithSegments`, `budgetConversation`, `formatProviderRequestPayload` across all 7 providers, `useStore`, and `stripProfileForOverlay`.
2. `Phase 7 hardening fixes: listen-only summary trigger, hung-transport timeout abort, fair budget reservation, cancelled non-cooldown, and mismatched version rejection` — tests listen-only `autoAnswer: false` summary triggering, fair profile vs summary budget reservation, unresponsive transport hard timeout at `timeoutMs`, non-cooldown cancellation handling, forged watermark/version rejection, and `endSession("app-shutdown")` cleanup.

---

## 5. Automated & Live Electron Verification Results

### Automated Checks (ran sequentially after final edits)
- `npm run typecheck`: exited `0` (`tsc --noEmit -p tsconfig.node.json` & `tsc --noEmit -p tsconfig.web.json`).
- `npm run lint`: exited `0` (`eslint .`).
- `npm test`: exited `0` — **57 / 57 passed, 0 failed, 0 cancelled, 0 skipped** (`out/core.test.mjs`). Note: uses Node test runner with mocked audio/STT/LLM HTTP transports rather than real external provider sockets.
- `npm run build`: exited `0` (`electron-vite build` emitted `out/main/index.js`, `out/preload/index.js`, and renderer assets cleanly).
- `git diff --check`: exited `0`.

### Live Electron Boot Smoke Test (Ubuntu GNOME Wayland)
- Ran an isolated temporary-profile launch against the production bundle (`XDG_CONFIG_HOME=/tmp/eave-phase7-live timeout 8s ./node_modules/.bin/electron . --user-data-dir=/tmp/eave-phase7-live --no-sandbox`) while preserving `~/.config/keet` untouched and removing `/tmp/eave-phase7-live` afterward.
- **Observed result:** App booted main, preload, and Chromium processes cleanly and stayed running for the full 8-second window (`EXIT_CODE=124` from `timeout`), creating standard Chromium userData storage directories with zero JavaScript uncaught exceptions or preload failures. As expected on Ubuntu GNOME Wayland without X11 global key grabs, Electron logged the non-fatal shortcut warnings (`Global shortcut ... could not be registered on this session.`).

---

## 6. Ubuntu GNOME Wayland Manual Verification Checklist (For Interactive + Real Provider Testing)

Because automated tests mock external provider APIs and audio hardware, run this live checklist on Ubuntu GNOME Wayland with real credentials / local Ollama:

1. **Fresh session & profile check:** Launch Eave, save entries in **Settings -> Context & profile -> Persistent profile**, open **Conversation** and set a temporary **Session focus**, start a session, and confirm answers reflect both without copying session focus into Persistent profile.
2. **Long session & rolling summary trigger:** Run 10+ spoken/manual Q&A turns (and separately with `Auto-answer` disabled to verify listen-only summarization). Confirm `"Maintaining context…"` -> `"Context summarized"` appears in the Conversation header and clicking it discloses temporary structured sections accurately.
3. **Continued conversation after summary:** Ask follow-up questions referencing Turn 1–3 details and confirm coherent continuity without sluggish prompt growth.
4. **Mid-session mode switch:** Switch mode from **Meeting** -> **Lecture** and confirm lecture explanations exclude career profile details, meeting decisions, and next steps.
5. **Pause / Resume & Mid-session Profile Edit:** Pause and resume listening, and edit a persistent profile note; verify the active rolling summary and session context remain intact.
6. **End Session / New Session Isolation:** Click **New session** (Clear), verify Conversation, Suggested answer, `"Context summarized"` badge, and temporary session context clear while Persistent profile remains saved.
7. **Summary failure resilience:** Disconnect network or point to an unreachable local Ollama endpoint after a summary exists, continue asking questions cleanly with another working setup or observe `"Summary unavailable"` without losing the prior summary or blocking manual answers.
8. **Overlay privacy check:** Inspect the floating overlay window during active sessions; verify Persistent profile, Session instructions, API keys, and Rolling summary never appear inside overlay UI or overlay settings.
9. **Shutdown & Restart:** Quit Eave cleanly (`Ctrl+Q` / tray Quit), relaunch, and verify Persistent profile reloads from disk while no old conversation history, summary, or session context reappears.

---

## 7. Remaining Limitations & Deferred Recommendations

- **Limitations:** Real LLM JSON summary formatting quality across noisy multi-speaker transcripts on smaller open-weight models (`llama-3.1-8b-instant`, local `llama3.1`) and real hardware audio-capture edge cases require interactive testing across live APIs/devices. Clearing in-memory JS references clears application state on Reset/End Session, not physical OS RAM pages (zeroing physical OS process heap is outside Electron's scope).
- **Deferred (Out of Phase 7 Scope — Do Not Start Unprompted):**
  - Optional provider-specific JSON-schema / structured-outputs flags (`response_format` / `responseSchema`) for even higher summary JSON reliability on models that support them.
  - Explicit UI indicator showing when a mode filter hid specific summary or profile sections.
