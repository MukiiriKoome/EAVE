# Eave — Interview Practice Mode Implementation Report

**Date:** 2026-12-06  
**Branch:** `main`  
**Status:** Implemented & verified (typecheck, lint, build, unit/integration suite, and Electron E2E verification)

---

## 1. Architecture Overview

Interview Practice Mode runs as a hybrid architecture inside Eave with zero duplicate chat windows:

1. **Configuration, History & Results (`InterviewPrepWorkspace`, `InterviewReportView`)**
   - [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx) owns interview configuration creation, editing, deletion, attempt history, paused/interrupted session resumption, optional prep pack linking, and direct launch into Conversations (**Start Interview**).
   - [InterviewReportView.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewReportView.tsx) renders persisted end-of-interview reports inside both Career → Interview Prep and Conversations (upon completion).
2. **Domain Model, Scoring, Grounding & Prompt Specification (`src/shared/`)**
   - [interview.ts](file:///home/starnex/Documents/keet/src/shared/interview.ts) defines `InterviewConfig`, `InterviewSession`, `InterviewQuestionRecord`, `InterviewAnswerRecord`, `InterviewEvaluationRecord`, `InterviewClarificationRecord`, `InterviewMessageRecord`, `InterviewFinalReport`, pacing estimation (`computeInterviewPacingPlan`), focus-area-weighted report aggregation (`computeDeterministicInterviewAssessment`), background snapshot construction (`buildInterviewBackgroundSnapshot`), and strict JSON parsers (`parseInterviewerOpeningJson`, `parseInterviewerTurnJson`, `parseInterviewerFinalNarrativeJson`).
   - [interviewPrompt.ts](file:///home/starnex/Documents/keet/src/shared/interviewPrompt.ts) stores the canonical parameterized interviewer specification (`buildCanonicalInterviewerSystemRules`) and budgeted payload builders (`buildInterviewContextBlocks`, `buildInterviewOpeningPayload`, `buildInterviewTurnPayload`, `buildInterviewFinalSynthesisPayload`) separating `systemEssential` from trimmable `systemContextBlocks` (`session`, `context`, `career`, `summary`) so tight context windows (including 4K-token local models) remain functional without dropping core rules or the active question/answer.
   - [career.ts](file:///home/starnex/Documents/keet/src/shared/career.ts) persists `interviewConfigs` and `interviewSessions` on `MasterProfile` (`career-profile.json` and Complete Career Archives).
3. **Stateful Engine & IPC Layer (`src/main/`, `src/preload/`)**
   - [interviewEngine.ts](file:///home/starnex/Documents/keet/src/main/interviewEngine.ts) implements `startInterviewSessionWithTransport`, `submitInterviewAnswerWithTransport`, `pauseInterviewSessionInCareer`, `resumeInterviewSessionInCareer`, `finishInterviewSessionWithTransport`, and `recoverInterruptedInterviewSessions` using `budgetConversation` and existing multi-provider routing.
   - [ipc.ts](file:///home/starnex/Documents/keet/src/shared/ipc.ts), [api.ts](file:///home/starnex/Documents/keet/src/shared/api.ts), [ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts), [index.ts](file:///home/starnex/Documents/keet/src/preload/index.ts), and [ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts) expose control-window-only `window.keet.interview` channels and validate/persist every mutation in the main process.
4. **Conversations Interview Experience & Coexistence (`src/renderer/src/control/`, `store.ts`)**
   - [store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts) and [interviewSessionController.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/interviewSessionController.ts) manage `activeInterviewSession`, `interviewBusy`, `interviewError`, and `interviewConsentRequired`.
   - [InterviewRoomPanes.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/InterviewRoomPanes.tsx) and [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx) integrate Interview Mode directly into the existing two-pane Conversations view (`InterviewHeaderBar`, `InterviewEvaluatorPane`, `QuickInterviewPickerDialog`, conversation feed, manual composer, plus `Ask for clarification` and `Skip question` actions).

---

## 2. Coexistence With Live Copilot Mode & Privacy Boundaries

- **Coexistence inside `LivePanel`:** When `activeInterviewSession` is null, Conversations and `LivePanel` operate identically to standard copilot mode (live transcription, suggested answer generation, Shorter/Regenerate controls, keyboard shortcuts, and overlay output).
- **Isolation while Interview Mode is active:**
  - `generateAnswer` keyboard shortcuts and live copilot action buttons (`Generate answer`, etc.) are disabled/hidden in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).
  - [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) suppresses Interview Mode data from `overlay.push` so the floating overlay never receives interviewer questions, feedback, scores, Career Memory, or CV snapshots.
- **Career Memory, CV Snapshots & Consent:**
  - `buildInterviewBackgroundSnapshot` enforces `career.contextSettings.enabled` and `career.contextSettings.allowedModes.interview`, excludes unapproved `ai-suggested` suggestions, and snapshots the selected CV version (`master` or tailored draft) onto the session so later CV edits cannot alter an active or completed interview record.
  - External providers require explicit user consent (`externalAiConsented` / `userConfirmedExternalSend`) before dispatching answers or starting sessions when cloud processing is not pre-approved.

---

## 3. Interviewer Behavior, Scoring & Recovery Guarantees

- **Strict Interviewer Persona:** Configurable Company, Role Title, Interviewer Name (no hardcoded defaults), Duration (default 20 minutes), Focus Areas, Job Description, and Optional Instructions. Opens with a welcome/format intro and Question #1 immediately, one question at a time.
- **Adaptive Follow-ups & Clarification:** Follow-ups are anchored to what the candidate actually said; clarification requests (`Ask for clarification` or natural clarification questions) rephrase the active question without scoring or advancing `currentQuestionId`.
- **Scoring & Examples:**
  - Explicit skips (`Skip question` or `"skip"` / `"pass"`) receive `0/10`.
  - Attempted answers score on `0–10` (clamped `>= 1` on attempted answers) with 3-part feedback: numerical score, specific feedback explaining earned marks and deduction reason (with phrasing suggestions kept optional), and a grounded `10/10` spoken example using `[square brackets]` for missing details and explicit hypotheticals without fabricating accomplishments.
- **Focus-Area Weighted Report:** `computeDeterministicInterviewAssessment` aggregates each main-question cluster as `65%` main score + `35%` mean of linked follow-up scores, then takes the equal-weighted mean across assessed focus areas. Both completion paths (automatic and manual **End interview**) produce reproducible quantitative assessments persisted in `career-profile.json`.
- **Reliability & Recovery:**
  - Duplicate client submissions share `submissionKey` handling (matching across the session even after `currentQuestionId` advances) so double-submits or retries never append duplicate answers or double-score.
  - Failed scoring turns store `lastFailedSubmission` on the session so the candidate can retry scoring without retyping or losing their answer.
  - Pause, Resume, Retry, and startup `recoverInterruptedInterviewSessions` (marking unclosed `"active"` sessions on restart as `"interrupted"`) preserve question position, transcript history, scores, and active duration.

---

## 4. Files Created & Modified for Interview Mode

### Created
- [src/shared/interview.ts](file:///home/starnex/Documents/keet/src/shared/interview.ts)
- [src/shared/interviewPrompt.ts](file:///home/starnex/Documents/keet/src/shared/interviewPrompt.ts)
- [src/main/interviewEngine.ts](file:///home/starnex/Documents/keet/src/main/interviewEngine.ts)
- [src/renderer/src/lib/interviewSessionController.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/interviewSessionController.ts)
- [src/renderer/src/control/InterviewRoomPanes.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/InterviewRoomPanes.tsx)
- [src/renderer/src/career/InterviewReportView.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewReportView.tsx)
- [tests/interviewMode.test.ts](file:///home/starnex/Documents/keet/tests/interviewMode.test.ts)
- [docs/research/interview-mode-implementation.md](file:///home/starnex/Documents/keet/docs/research/interview-mode-implementation.md)

### Modified
- [src/shared/career.ts](file:///home/starnex/Documents/keet/src/shared/career.ts)
- [src/shared/ipc.ts](file:///home/starnex/Documents/keet/src/shared/ipc.ts)
- [src/shared/api.ts](file:///home/starnex/Documents/keet/src/shared/api.ts)
- [src/shared/ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts)
- [src/preload/index.ts](file:///home/starnex/Documents/keet/src/preload/index.ts)
- [src/main/ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts)
- [src/renderer/src/store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts)
- [src/renderer/src/control/ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx)
- [src/renderer/src/control/LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx)
- [src/renderer/src/career/InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx)
- [src/renderer/src/career/CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx)
- [tests/core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts)

---

## 5. Verification

Verified with a built Electron bundle (`out/`) and local mock OpenAI-compatible HTTP server under `xvfb-run -a`:
- `npm run typecheck && npm run lint && npm run build && npm test`: **109/109 tests passing** (0 failed, 0 skipped), zero TypeScript/ESLint/Vite build errors.
- `verify-interview-mode.mjs`: full UI flow (`Career → Interview Prep → Start Interview → Conversations Interview Mode [clarification, answer 9/10, pause/resume, follow-up 7/10, skip 0/10, final focus-area-weighted 4.2/10 report] → Career Report View`), 6 mock LLM calls, 0 page errors.
- `verify-consolidation.mjs`: passed (`SETTINGS_CONSOLIDATION_E2E_PASSED`).
- `verify-cv-studio-preview.mjs`: passed (`CV_STUDIO_PREVIEW_E2E_PASSED`).
