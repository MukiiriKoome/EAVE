# Eave — Interview Practice Mode Blocker Fixes Report

**Date:** 2026-12-06  
**Branch:** `main` (`HEAD` at `c1661ed`, unstaged working changes)  
**Audit Addressed:** [interview-mode-independent-review.md](file:///home/starnex/Documents/keet/docs/research/interview-mode-independent-review.md)  
**Status:** Both blocking findings resolved and verified; changes left unstaged for review (no commits, staging, or pushes)

---

## 1. Root Causes & Fixes Applied

### Blocker 1 (CRITICAL) — Answer Retry Integrity (`src/main/interviewEngine.ts`)

- **Root Cause:**  
  In `submitInterviewAnswerWithTransport`, failing during LLM evaluation or JSON parsing persisted a candidate answer record (and candidate message) alongside `lastFailedSubmission` so the answer would not be lost. When the submission was retried with the same `submissionKey`, `reusableUnscoredAnswer` reused that unscored record, **but**:
  1. Any other stale unscored non-clarification answer records (e.g., from an earlier abandoned/failed `submissionKey` on the active question, or any hypothetical duplicate `submissionKey` record) and their candidate messages were left behind in `session.answers` and `session.messages`.
  2. Replaying an already-processed clarification `submissionKey` could pass through because `alreadyProcessed` checked only `evaluations` (not `isClarificationRequest === true`).
  3. Cross-question replay of an unscored key or re-evaluating a question that already had an evaluation lacked explicit defense-in-depth guards.
- **How Retry Identity & Answer Persistence Now Work (`submitInterviewAnswerWithTransport`):**
  1. **Processed-Submission Short-Circuit:** Checks `evaluatedAnswerIds.has(existingDuplicate.id) || existingDuplicate.isClarificationRequest === true`. If already processed (whether scored answer, skip, or clarification), returns `{ ok: true, session: existingSession, career: opts.career }` immediately without invoking the LLM or mutating state.
  2. **Cross-Question & Double-Evaluation Guards:** Rejects cross-question unscored key reuse (`"invalid-state"`) and rejects evaluation if `currentQuestion.id` already has an entry in `existingSession.evaluations`.
  3. **In-Place Reuse & Stale-Record Hygiene:** Reuses `reusableUnscoredAnswer` in-place (preserving `id`, `submissionKey`, `submittedAt`, and keeping a single `candidate` message), while pruning any stale unscored non-clarification records on `currentQuestion.id` (or matching `submissionKey`) and their orphan `candidate` messages. Valid prior clarification records (`isClarificationRequest: true`) are preserved.
  4. **Recoverability Preserved:** Provider errors, parse failures, and cancellations during evaluation continue to retain the single preserved answer record + `lastFailedSubmission` so retrying after failure or after app crash/restart recovery (`recoverInterruptedInterviewSessions` → `resumeInterviewSessionInCareer`) scores the original answer without creating duplicates or advancing twice.

---

### Blocker 2 (HIGH) — `sessionGeneration` Validation & Race Protection (`src/shared/ipcValidation.ts`, `src/main/interviewEngine.ts`, `src/main/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/renderer/src/lib/interviewSessionController.ts`)

- **Root Cause:**  
  Unlike `IPC.llmStart`, `IPC.llmSummarize`, and `IPC.sttTranscribe`, the interview IPC handlers (`IPC.interviewStart`, `IPC.interviewSubmitAnswer`, `IPC.interviewPause`, `IPC.interviewResume`, `IPC.interviewEnd`) did not require, validate, or enforce `sessionGeneration` against `senderSessionGeneration`, nor serialize overlapping async session mutations against post-invalidation/pause/completion overwrites.
- **How `sessionGeneration` & State-Mutation Safety Are Enforced:**
  1. **Strict Schema Enforcement (No Renderer Bypass):**
     - [ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts): `validateInterviewStartPayload`, `validateInterviewSubmitPayload`, `validateInterviewSessionActionPayload`, and `validateInterviewEndPayload` all require a non-negative bounded integer `sessionGeneration` validated via `validateSessionGeneration(...)`, throwing on omission or malformed values.
     - [api.ts](file:///home/starnex/Documents/keet/src/shared/api.ts) & [index.ts](file:///home/starnex/Documents/keet/src/preload/index.ts): Updated `window.keet.interview` signatures (`start`, `submitAnswer`, `pause`, `resume`, `end`) to carry `sessionGeneration`.
  2. **Main-Process Coordinator (`createInterviewIpcCoordinator` in [interviewEngine.ts](file:///home/starnex/Documents/keet/src/main/interviewEngine.ts)) & [ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts):**
     - Checks `valid.sessionGeneration < getSenderGeneration(senderId)` at entry and returns typed `{ ok: false, errorCode: "stale-session", message }` without calling the LLM or touching disk.
     - Tracks `senderSessionGeneration` via `trackSenderGeneration` and ensures `sender.once("destroyed", ...)` aborts/invalidates active interview requests (`interviewCoordinator.invalidateSender`).
     - Hooks `IPC.llmInvalidateSession` into `interviewCoordinator.invalidateSender(e.sender.id)` and `abortAllActiveLlmStreams()` into `interviewCoordinator.abortAll()`.
     - Uses a per-`sessionId` async queue (`withSessionLock`) so overlapping requests (e.g., concurrent identical submissions, or `submitAnswer` racing with `pause` / `end`) read fresh `getCareerProfile()` snapshots and cannot clobber paused/completed states.
     - Performs post-await freshness and status checks before `saveCareerProfile(...)`: if invalidated mid-flight, discards the late response and returns `errorCode: "stale-session"`; if paused/ended/completed mid-flight, refuses stale overwrites and preserves `invalid-state` / `cancelled` semantics distinctly.
  3. **Renderer Controller ([interviewSessionController.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/interviewSessionController.ts)):**
     - Captures `sessionGeneration` from `useStore.getState().sessionGeneration`, sends it in all session-mutating interview IPC calls, ignores responses if generation shifted mid-flight, and handles `errorCode === "stale-session"` distinctly from provider errors without corrupting `activeInterviewSession`.

---

## 2. Exact Files & Functions Changed

- [src/shared/ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts): `validateInterviewStartPayload`, `validateInterviewSubmitPayload`, `validateInterviewSessionActionPayload` (added), `validateInterviewEndPayload`
- [src/shared/api.ts](file:///home/starnex/Documents/keet/src/shared/api.ts): `KeetApi["interview"]` (`start`, `submitAnswer`, `pause`, `resume`, `end`)
- [src/preload/index.ts](file:///home/starnex/Documents/keet/src/preload/index.ts): `interview.pause`, `interview.resume`
- [src/main/interviewEngine.ts](file:///home/starnex/Documents/keet/src/main/interviewEngine.ts): `InterviewEngineErrorCode` (`"stale-session"`), `submitInterviewAnswerWithTransport`, `createInterviewIpcCoordinator` (added)
- [src/main/ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts): `ensureSenderLifecycle`, `trackSenderGeneration`, `interviewCoordinator`, `abortAllActiveLlmStreams`, `IPC.llmInvalidateSession`, `IPC.interviewStart`, `IPC.interviewSubmitAnswer`, `IPC.interviewPause`, `IPC.interviewResume`, `IPC.interviewEnd`, `IPC.interviewCancel`
- [src/renderer/src/lib/interviewSessionController.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/interviewSessionController.ts): `launchInterviewSession`, `submitCandidateInterviewResponse`, `pauseActiveInterview`, `resumeActiveInterview`, `endActiveInterview`
- [tests/interviewMode.test.ts](file:///home/starnex/Documents/keet/tests/interviewMode.test.ts): Added two regression test suites covering retry integrity and IPC `sessionGeneration` / concurrency boundaries

No modifications were made to `src/shared/interviewPrompt.ts`, `src/shared/interview.ts` scoring math, UI components, CV Studio, or Career Memory.

---

## 3. Regression Tests & Verification Results

### Unit & Integration Tests (`tests/interviewMode.test.ts` inside `npm test`)
Added two dedicated regression suites bringing total suite count to **111 tests** (`tests 111, pass 111, fail 0, cancelled 0, skipped 0`):
1. **Answer retry integrity suite:** Proves clarification replay idempotency, consecutive failure preservation without duplicate records (`answers`, `messages`), interrupted-session crash/recovery retry with same `submissionKey` yielding exactly 1 answer + 1 evaluation + 1 question advance, post-completion `submissionKey` replay leaving the session byte-for-byte unchanged with 0 LLM calls, replacement of stale failed unscored answers when a new `submissionKey` succeeds, and safe completion when final synthesis fails after evaluation.
2. **IPC boundary & `sessionGeneration` suite:** Exercises `createInterviewIpcCoordinator` + `validateInterview*Payload` + real `careerStore` disk persistence to prove payload bypass rejection (`missing`, `-1`, `1.5`, `"2"`), valid current-generation operations, rejection of stale-generation `start`/`submitAnswer`/`pause`/`resume`/`end` (`"stale-session"`), mid-flight invalidation aborting & discarding late writes cleanly, same-generation failure/retry, duplicate replay idempotency, concurrent submission serialization, in-flight `submitAnswer` vs `pause` race safety, and post-completion rejection (`"invalid-state"`).

### Command Verification
- `npm run typecheck && npm run lint && npm run build && npm test && git diff --check` (run after final code/report edits): **0 errors, 111/111 tests passing**.
- Electron E2E scripts under `xvfb-run -a` (run against the final built `out/` bundle):
  - `verify-interview-mode.mjs`: `PASS verify-interview-mode: completed full UI lifecycle across 6 LLM calls with 0 page errors.` (extended to also test live `window.keet.interview` IPC rejection for missing and invalidated `sessionGeneration`).
  - `verify-consolidation.mjs`: `SETTINGS_CONSOLIDATION_E2E_PASSED`
  - `verify-cv-studio-preview.mjs`: `CV_STUDIO_PREVIEW_E2E_PASSED` (note: an initial sequential run timed out transiently on hover preview in Xvfb; immediate standalone re-run exited 0 cleanly).

---

## 4. Remaining Limitations & Git State

- `createInterviewIpcCoordinator` enforces generation validity via the IPC boundary (`senderSessionGeneration` / `validateSessionGeneration`); non-session Career configuration CRUD (`interviewSaveConfig`, `interviewDeleteConfig`) intentionally remains generation-independent so Career Prep configs can be edited outside an active live session.
- Automated E2E verification exercises the real Electron app and live IPC channels against a local mock OpenAI-compatible HTTP server; live external provider APIs were not called in CI.
- **Git status:** Changes remain unstaged on `main`; no `git add`, `git commit`, or `git push` was run.
