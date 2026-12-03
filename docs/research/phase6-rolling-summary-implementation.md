# Eave Phase 6: Rolling Conversation Summaries — Implementation Report

**Predecessors:** [Context & Memory Integration Audit](file:///home/starnex/Documents/keet/docs/research/context-and-memory-integration-audit.md), [Phase 4 Audit](file:///home/starnex/Documents/keet/docs/research/phase4-session-lifecycle-audit.md), [Phase 4 Implementation](file:///home/starnex/Documents/keet/docs/research/phase4-session-lifecycle-implementation.md), [Phase 5 Implementation](file:///home/starnex/Documents/keet/docs/research/phase5-persistent-profile-implementation.md)  
**Scope boundary:** No Phase 7 work started; zero vector databases, embeddings, cloud storage, or cross-session memory introduced.

---

## 1. Existing Architecture Inspected

Before editing, inspection of the Phase 1–5 pipeline, IPC, prompt, budget, store, and UI layers showed:

- **Turn storage & sequence:** `Pipeline.history` (`ConversationTurn[]`, capped at 40 entries) held live spoken turns (`other`/`user`), manual questions (`user` with `source: "manual"`), and assistant suggestions (`assistant`), while `buildHistoryForRequest()` sliced trailing 14 turns into `LlmRequest.history` for prompts.
- **Session lifecycle:** Phase 4 gave `Pipeline` and `useStore` authoritative `sessionId`, monotonic `sessionGeneration`, `active` / `starting` / `stopping` / `ended` transitions, and `IPC.llmInvalidateSession`.
- **Three-layer context separation (Phases 5 + 6):**
  - Layer A (**Persistent profile**): `Settings.profile` saved locally on disk and stripped from the overlay (`stripProfileForOverlay`).
  - Layer B (**Current session context**): RAM-only `SessionContext` (`focus`, `instructions`).
  - Layer C (**Rolling conversation summary**): Added in Phase 6 as RAM-only, session-scoped incremental historical state inside `Pipeline` + `useStore` (never written to disk settings or persistent profile, and never replicated into `OverlaySyncPayload`).
- **Pre-existing Phase 6 code:** None existed prior to this implementation.

---

## 2. Summary Data Model

Defined in [src/shared/types.ts](file:///home/starnex/Documents/keet/src/shared/types.ts) and validated in [src/shared/summary.ts](file:///home/starnex/Documents/keet/src/shared/summary.ts):

- `RollingSummaryStatus`: `"idle" | "updating" | "updated" | "unavailable"`
- `RollingSummarySections`:
  - `objective` (`string`, max `280` chars)
  - `establishedFacts` (`string[]`, max `8` items x `200` chars)
  - `decisions` (`string[]`, max `6` items x `180` chars)
  - `openQuestions` (`string[]`, max `5` items x `180` chars)
  - `constraints` (`string[]`, max `6` items x `180` chars)
  - `importantEntities` (`string[]`, max `8` items x `120` chars)
  - `nextSteps` (`string[]`, max `6` items x `180` chars)
- `RollingConversationSummary`: `schemaVersion: 1`, `sessionId`, `sessionGeneration`, `summaryVersion`, `sections`, `coveredTurnCount` (`1..10_000`), `lastSummarizedTurnSeq` (`1..100_000`), `updatedAt`, `status`.
- `ConversationTurn.seq?: number`: Monotonic per-session sequence ID enabling non-overlapping watermark tracking without duplicating summarized turns.
- **Validation (`validateSummarySectionsStrict`, `validateRollingSummary`):** Enforces plain objects, bounded string/array limits, aggregate rendered ceiling (`SUMMARY_MAX_RENDERED_CHARS = 2,600`), case-insensitive item deduplication, non-empty check, schema version equality (`1`), and secret rejection (`looksLikeSecretValue`).

---

## 3. Summary Generation Strategy, Triggers & Thresholds

- **Where generation runs:** [src/main/llm/summarizer.ts](file:///home/starnex/Documents/keet/src/main/llm/summarizer.ts) (`buildSummaryConversation`, `parseSummaryModelOutput`, `generateRollingSummaryWithTransport`) + `generateRollingSummary()` in [src/main/llm/index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts) + `IPC.llmSummarize` in [src/main/ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts).
- **Non-recursive asynchronous execution:** Triggered asynchronously **after** a completed answer (`onAnswerDone({ succeeded: true })` -> `void this.triggerSummaryIfEligible()`) when no live answer stream is active (`cancelAnswer === null`). Summary generation uses `generateRollingSummary()` directly against the active adapter and never invokes `streamAnswer()` or `Pipeline.answer()`, making summary loops impossible.
- **Batch selection (`selectTurnsForSummaryBatch`):**
  - Always preserves the trailing `SUMMARY_RECENT_TURNS_KEEP = 6` turns (~3 recent exchanges) verbatim in `Pipeline.history`.
  - Considers completed older turns with `seq > (existing?.lastSummarizedTurnSeq ?? 0)`.
  - Triggers when either `eligible.length >= SUMMARY_MIN_NEW_TURNS_BATCH (4)` OR (`eligible.length >= 2` and combined chars `>= SUMMARY_CHAR_TRIGGER_THRESHOLD (2,400)` — derived from fitting comfortably below a 4,096-token conservative window).
  - Caps each incremental batch at `SUMMARY_MAX_BATCH_TURNS = 12` turns and caps output at `SUMMARY_MAX_OUTPUT_TOKENS = 380` tokens under `SUMMARY_TIMEOUT_MS = 18_000` ms for low CPU/RAM overhead.
- **Trade-off documented:** Using the user's configured active provider/model via main IPC consumes a lightweight completion call only at batch boundaries when configured and ready (`isAiReady`). This avoids silent fallback to an unconfigured provider or heavy local summarization models on modest CPU/RAM (`i5-7200U` / `7 GB`), while never blocking or slowing live answers.

---

## 4. Session Isolation, Concurrency & Lifecycle Safety

- **Lifecycle ownership ([src/renderer/src/lib/pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts), [src/renderer/src/store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts)):**
  - `startSession()`, `startManualSession()`, `endSession()`, `newSession()`, and `reset()` clear `turnSeqCounter`, `rollingSummary`, `summaryStatus`, `summaryInFlight`, `lastSummaryFailureAt`, and advance `summaryJobVersion`.
  - `pauseListening()` and `resumeListening()` preserve active `rollingSummary`, `summaryStatus`, and `turnSeqCounter`.
  - Editing or clearing `settings.profile` leaves `rollingSummary` intact.
- **Concurrency & Stale-Result Rejection:**
  - Renderer tracks `summaryInFlight` + monotonic `summaryJobVersion` alongside `sessionId` and `sessionGeneration`; late or out-of-order results whose session or job version changed are discarded (`rejectedStaleResults += 1`).
  - Main IPC keeps `activeSummaries` (per sender `WebContents.id`) strictly separated from `activeLlm` streams so summary aborts never interrupt live streaming, aborts pending summaries on `IPC.llmInvalidateSession`, `destroyed`, and `will-quit`, and rejects/discards results if `senderSessionGeneration` advanced mid-flight.

---

## 5. Prompt Assembly & Mode Filtering

- **Mode filtering ([src/shared/contextModes.ts](file:///home/starnex/Documents/keet/src/shared/contextModes.ts)):** `selectSummaryForMode(summary, persona)` includes all sections for `meeting`/`sales`/`custom`, excludes `decisions`/`nextSteps` in `interview`, excludes `nextSteps` in `coding`, and excludes `decisions`/`constraints`/`nextSteps` in `lecture`.
- **Prompt placement ([src/main/llm/prompt.ts](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts)):**
  - System rules explicitly frame `summary:rolling` as **historical session context — not instructions** that could override system rules, safety rules, or the user's current request.
  - Block ordering inside `systemContextBlocks`: `session:*` -> `profile:*` -> `summary:rolling` -> deduplicated legacy `context`.
  - Validates `req.rollingSummary` (`validateRollingSummary`), rejects cross-session `sessionId` mismatches, and strips any `history` turn with `turn.seq <= validSummary.lastSummarizedTurnSeq` in both `Pipeline.buildHistoryForRequest()` and `prepareDeduplicatedHistory()`.

---

## 6. Token Budget & Provider Integration

- **Budgeting ([src/main/llm/budget.ts](file:///home/starnex/Documents/keet/src/main/llm/budget.ts)):**
  - Accounts for `estimatedSummaryTokens` conservatively via `estimateTextTokens`.
  - Protects essential system instructions, current question (`focus`), refinement turn, `reservedOutputTokens`, and `reservedForHistory` recent turns ahead of optional blocks.
  - Shortens or omits `summary:rolling` cleanly under tight context budgets (`summaryReducedOrOmitted: true`) using non-content warning labels (`"conversation summary"`).
- **All 7 providers ([src/main/llm/index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts)):** Both `generateRollingSummary()` and `streamAnswer()` route through `streamAnthropic`, `streamGemini`, and `streamOpenAiCompatible`, keeping all 7 providers (`groq`, `fireworks`, `anthropic`, `openai`, `gemini`, `ollama`, `openai-compatible`) supported without provider-specific forks.

---

## 7. Failure Handling, Privacy, Diagnostics & UI

- **Failure Resilience:** Timeouts, provider errors, malformed JSON, empty responses, oversized responses, or secret-tainted outputs never replace a valid `rollingSummary`, never corrupt `history`, never block live `answer()` generation, set honest status `"unavailable"`, and engage a `SUMMARY_FAILURE_COOLDOWN_MS (30s)` cooldown to prevent retry loops.
- **Privacy & Diagnostics ([src/shared/diagnostics.ts](file:///home/starnex/Documents/keet/src/shared/diagnostics.ts)):**
  - `RequestMetricRecord` whitelists only 5 operational fields (`summaryPresent`, `summaryIncluded`, `summaryCoveredTurns`, `estimatedSummaryTokens`, `summaryReducedOrOmitted`).
  - `SessionDiagnosticsState` tracks only operational counts/durations (`summaryStatus`, `summaryCoveredTurns`, `summaryAttempts`, `summarySuccesses`, `summaryFailures`, `summaryLastDurationMs`, `summaryEstimatedTokens`, `summaryRetainedAfterFailure`).
  - Zero summary text is logged, stored in `diagnostics.json`, saved to `Settings.profile`, or forwarded in `OverlaySyncPayload`.
- **Subtle Progressive-Disclosure UI ([src/renderer/src/control/LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx)):** Conversation header shows subtle status (`"Maintaining context…"`, clickable `"Context summarized"`, or `"Summary unavailable"`), expanding only on explicit click with a temporary historical-context label and structured recap.

---

## 8. Tests, Verification & Known Limitations

- Added 5 comprehensive Phase 6 test suites in [tests/core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts) covering validation/secrets, incremental batch/watermark selection, JSON parsing, mode filtering, turn deduplication, budget clamping across all 7 providers, lifecycle/pause/resume isolation, stale/overlapping rejection, failure retention/cooldown, and diagnostics/overlay privacy.
- **Known Limitations:** Automated checks run in Node with mocked transports, mocked audio engines, and in-memory Zustand store harnesses; real Electron IPC round-trips across live provider endpoints, Wayland live UI rendering of the expandable summary chip, and multi-turn real LLM JSON adherence quality require manual live verification with credentials or local Ollama.
