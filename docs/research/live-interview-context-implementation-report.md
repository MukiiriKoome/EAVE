# Eave — Live Interview Context & Assistance (with T3 Conversation Intelligence Reuse) Implementation Report

**Date:** 2026-12-06  
**Branch:** `main` (all changes intentionally left unstaged/uncommitted for review; prior work preserved)  
**Scope:** Implementation of mandatory live-interview context setup, immutable session snapshots, provenance/consent enforcement, capability-accurate prompting, T3 conversation-intelligence reuse, audio/pipeline hardening, and Interview Practice coexistence fixes.

---

## 1. Architecture Review & Design Decisions

### 1.1 Single Source of Truth & Canonical Reuse
Rather than introducing a second CV store, upload path, conversation UI, interview engine, summarizer, or provider capability matrix, the implementation integrates Eave's existing canonical modules:
- **CV & Career Source of Truth:** `CareerWorkspace` / `CVRenderer` (`src/shared/career.ts`) and `CvImportModal` (`src/renderer/src/career/CvImportModal.tsx`) remain the sole CV import, extraction-quality, and storage pipeline. `LiveInterviewSetupPanel` embeds `CvImportModal` directly when the user imports or replaces a CV inside Live Interview mode.
- **Role / Application / Prep Prefill:** `buildLiveInterviewPrefillOptions` (`src/shared/liveInterviewContext.ts`) reads existing non-archived `cvDrafts` (or legacy `resumeVersions`), `interviewConfigs`, `jobAnalyses`, and `materials` (`kind === "interview-prep"`) without mutating Master CV or saved records.
- **Clear Mode Separation:**
  - **Live Interview Assistance (`persona === "interview"`, no `activeInterviewSession`):** Real-time candidate copilot inside `LivePanel` — listens to interviewer questions, grounds spoken reply suggestions in the locked CV + JD + verified Career Memory snapshot, never asks mock interview questions, and never produces mock scores or evaluation reports.
  - **Interview Practice Mode (`activeInterviewSession !== null`):** Structured interviewer simulator and evaluator owned by `src/main/interviewEngine.ts`, `InterviewRoomPanes.tsx`, and `career.interviewSessions`.
  - **Normal Conversations (`meeting`, `sales`, `coding`, `lecture`, `custom`):** Unchanged direct conversation flow.

### 1.2 Immutable Live Interview Session Snapshot
- Starting a Live Interview session (`Start Live Interview` or `Lock Context (Manual Ready)`) locks a bounded `LiveInterviewContextSnapshot` (`src/shared/types.ts`, `src/shared/liveInterviewContext.ts`) into `useStore.sessionContext.liveInterviewContext`.
- Subsequent edits to Master CV, tailored CV drafts, or Career Memory during the interview **never** overwrite or mutate the active session's `cvMarkdownSnapshot`, `jobDescription`, `roleTitle`, or `verifiedCandidateFacts`.
- Only verified facts (`verification !== "ai-suggested"` and `includeInAiContext === true`, excluding pending `pendingSuggestions`) are snapshotted into `verifiedCandidateFacts`; excluded unverified items are counted explicitly in `excludedUnverifiedCount`.
- Session cleanup preserves pre-locked `sessionContext.liveInterviewContext` on `startSession` / `startManualSession` / `pauseListening` / `resumeListening` (`Pipeline.clearSessionConversationBuffers(preserveSessionContext)` and `useStore.syncSession`), and clears it on `endSession` / `clearConversation` / `Edit setup` without touching Career Storage.

### 1.3 External AI Consent Enforcement in Main Process
- `evaluateLiveExternalConsent` (`src/shared/liveInterviewContext.ts`, re-exported by `src/main/llm/index.ts`) runs inside `executeLiveAnswerStream` (`src/main/llm/liveStreamCore.ts`) before any provider network call:
  - **Local Ollama (`provider === "ollama"`):** Automatically permitted without cloud consent.
  - **Live Snapshot or Explicit CV on Cloud Providers (`allowExternalAiProcessing === false` and no session confirmation):** Blocked before network dispatch with `CategorizedStreamError(..., "consent-required")` and `IPC.llmEnd.errorCategory === "consent-required"`, surfacing an inline **"Allow for this session & retry"** recovery action in `LivePanel`.
  - **Normal Non-Interview Conversations on Cloud Providers (`allowExternalAiProcessing === false`):** Never silently transmit Career Memory; strip career blocks (`careerAccess: { allowed: false, excludedReason: "external-consent-disabled" }`), reflect the withheld status in the prompt ledger and `LiveContextDeliveryStatus`, and continue normal conversation cleanly.

### 1.4 Live Interview Persistence Decision
- Live Interview snapshots (`LiveInterviewContextSnapshot`) remain transient, session-scoped runtime state in `SessionContext` rather than creating a second persistent interview session array competing with `career.interviewSessions`. Saved configs/analyses continue to live in `career.interviewConfigs` / `career.jobAnalyses`, leaving optional persistence of post-interview recap metadata as a clean future product-owner choice.

---

## 2. Summary of Changes Made

### Shared Layer (`src/shared/`)
- [`src/shared/types.ts`](file:///home/starnex/Documents/keet/src/shared/types.ts): Added `LiveInterviewCvSourceKind`, `LiveInterviewCvQuality`, `LiveInterviewEvidenceItem`, `LiveInterviewContextSnapshot`, `LiveContextDeliveryStatus`, `"consent-required"` in `LlmErrorCategory`, `userConfirmedExternalSend` on `LlmRequest`, and `errorCategory` / `contextStatus` on `LlmStreamEnd`.
- [`src/shared/liveInterviewContext.ts`](file:///home/starnex/Documents/keet/src/shared/liveInterviewContext.ts): New module containing `assessLiveInterviewCvUsability` (reusing `assessCvExtractionQuality`), `collectVerifiedCareerEvidence`, `buildLiveInterviewPrefillOptions`, `validateLiveInterviewSetup`, `createLiveInterviewSnapshot`, `selectLiveInterviewContextBlocks` (section-ranked CV selection up to 4,200 chars rather than the 700-char excerpt cap, full role + JD selection up to 3,400 chars, verified facts, and clearly demarcated optional prep notes), `validateLiveInterviewSnapshotPayload`, and `evaluateLiveExternalConsent`.
- [`src/shared/profile.ts`](file:///home/starnex/Documents/keet/src/shared/profile.ts): Extended `normalizeSessionContext` and `hasPopulatedSessionContext` for `liveInterviewContext` while keeping `stripProfileForOverlay` isolated.
- [`src/shared/ipcValidation.ts`](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts): Validated and bounded `sessionContext.liveInterviewContext` and `userConfirmedExternalSend` in `validateLlmRequest`.

### Main Process (`src/main/`)
- [`src/main/llm/liveStreamCore.ts`](file:///home/starnex/Documents/keet/src/main/llm/liveStreamCore.ts): Extracted consent verification, capability-aware prompt construction, and `executeWithContextBudgetRetry` orchestration returning structured `LiveContextDeliveryStatus`.
- [`src/main/llm/index.ts`](file:///home/starnex/Documents/keet/src/main/llm/index.ts): Updated `streamAnswer` to delegate through `executeLiveAnswerStream`, returning `LiveContextDeliveryStatus` and throwing `CategorizedStreamError` on consent or context budget failures; re-exported `evaluateLiveExternalConsent`.
- [`src/main/ipc.ts`](file:///home/starnex/Documents/keet/src/main/ipc.ts): Forwarded `contextStatus` and `errorCategory` cleanly over `IPC.llmEnd`.
- [`src/main/llm/prompt.ts`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts): Upgraded `MODE_SPECS.interview` (live candidate assistant, zero mock interviewer/scoring behavior), added compact `Capabilities & Context` truthfulness ledger (explicitly stating no local filesystem, PDF/DOCX binary, or code-execution access plus exact attached vs withheld status), and routed locked live snapshots through `selectLiveInterviewContextBlocks`.
- [`src/main/llm/budget.ts`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts): Added optional `priority?: "essential" | "normal"` to `SystemContextBlock` so essential live role/JD/CV blocks are prioritized over optional blocks while keeping T3 rolling-summary and history reserves protected.
- [`src/main/llm/summarizer.ts`](file:///home/starnex/Documents/keet/src/main/llm/summarizer.ts): Hardened rule #3 in `SUMMARY_SYSTEM_PROMPT` so `Eave (assistant suggestion):` turns are never promoted into candidate `establishedFacts`.
- [`src/main/interviewEngine.ts`](file:///home/starnex/Documents/keet/src/main/interviewEngine.ts): Updated `upsertConfigAndSession` to auto-pause any other `"active"` `InterviewSession` when starting a new active Practice session.

### Renderer (`src/renderer/src/`)
- [`src/renderer/src/lib/audio.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/audio.ts): Exported `AudioChannelStatus` and emitted honest channel status across start, disconnect, and stop so mic-only fallback when system loopback is off/unavailable is surfaced cleanly.
- [`src/renderer/src/lib/questions.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/questions.ts): Added interview prompt starters (`"talk me through"`, `"share an example"`, etc.) and ignored short backchannels (`"okay"`, `"makes sense"`, etc.).
- [`src/renderer/src/lib/llm.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/llm.ts): Forwarded `contextStatus` and `errorCategory` from `IPC.llmEnd`.
- [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts): Added `normalizeUtteranceForDedup` (6s normalized + overlapping partial duplicate suppression), preserved `sessionContext` on session startup while clearing on session end, and forwarded `userConfirmedExternalSend`, `onChannelStatus`, `contextStatus`, and `errorCategory`.
- [`src/renderer/src/store.ts`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts): Added `lastContextStatus`, `lastErrorCategory`, `audioChannelStatus`, `activeDraftIndex`, and `unlockLiveInterviewContext`; fixed `syncSession` so pre-locked `liveInterviewContext` survives the `"starting"` transition.
- [`src/renderer/src/control/LiveInterviewSetupPanel.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/control/LiveInterviewSetupPanel.tsx): New integrated setup card inside Live Interview mode enforcing usable CV (via selection, verified Career Memory fallback, or inline canonical `CvImportModal`), role title, full JD, optional focus areas / prep pack, consent confirmation, and audio warnings before locking `LiveInterviewContextSnapshot`.
- [`src/renderer/src/control/LivePanel.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx): Integrated `LiveInterviewSetupPanel`, Live Interview status strip (`Locked`, role, CV version, verified/excluded counts, mic-only audio indicator, T3 budget truncation notice, `Inspect`, `Edit setup`), **"Allow for this session & retry"** consent recovery, interactive T3 draft lineage pill switcher (`v1 · Initial`, `v2 · Shorter`, etc.), and hiding the unrelated `sessionContext` `"Clear"` bar in Interview Practice Mode.
- [`src/renderer/src/control/ControlApp.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx): Gated `start`, `triggerManual`, and `triggerAnswer` when Live Interview setup is incomplete; updated header readiness chip to display `"Setup required"` / `"Consent needed"` truthfully instead of green `"Ready"`; fixed `resetCareer` cleanup and guarded `CommandOrControl+Return` hotkey during Interview Practice Mode.
- [`src/renderer/src/career/CareerWorkspace.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx): Reserved constant line height on the CV Studio target subtitle (`min-h-[18px]`) to eliminate the ~20px vertical layout shift under a stationary cursor during hover preview.

---

## 3. T3 Conversation Intelligence Reuse (Addendum Verification)

All six T3 mechanisms were reused directly without creating parallel implementations:
1. **Protected Rolling Summary Budget & Career Telemetry:** Reused `budgetConversation` (`src/main/llm/budget.ts`) with its 35% rolling-summary reserve and `35%` history reserve, extending `SystemContextBlock` with `priority?: "essential" | "normal"` and surfacing `truncatedSections` / `careerReducedOrOmitted` back to `LivePanel` via `LiveContextDeliveryStatus`.
2. **Opening Objective Preservation:** Reused `Pipeline.openingGoalTurn` + `selectConversationHistoryWindow` (`src/shared/history.ts`) so the interviewer's opening topic remains anchored across long live sessions.
3. **Declarative Provider Capabilities & Context-Window Metadata:** Reused `getProviderCapabilities`, `getDocumentedModelContextSpec`, and `resolveModelContextWindow` (`src/shared/providers.ts`, `src/main/llm/budget.ts`) across budgeting and prompt formatting for all 7 providers.
4. **Answer Draft Lineage:** Reused `Pipeline.draftLineage` + `useStore.activeAnswerDrafts` and added an interactive version switcher (`v1 · Initial`, `v2 · Shorter`, etc.) in `LivePanel.tsx` so earlier suggestions remain accessible when shortening or regenerating.
5. **Pause-Boundary Rolling Summary:** Verified and tested `Pipeline.pauseListening()` triggering `triggerSummaryIfEligible()` while retaining `sessionContext.liveInterviewContext` across pause and resume.
6. **Strict Speaker Attribution:** Preserved `Other speaker:` / `User (spoken):` / `User (typed question):` / `Eave (assistant suggestion):` separation across `prompt.ts` and `summarizer.ts`, explicitly preventing AI suggestions from being treated as candidate `establishedFacts`.

---

## 4. Coexistence Fixes & Privacy/Overlay Isolation Verification

All 5 documented coexistence issues and privacy requirements are fixed and verified:
1. **`resetCareer` cleanup (`ControlApp.tsx`):** Clears `activeInterviewSession`, `interviewError`, `interviewConsentRequired`, and `sessionContext` (and ends an active `interview` live session if running).
2. **Global hotkey guard (`ControlApp.tsx`):** `window.keet.hotkeys.onAnswer` returns early when `useStore.getState().activeInterviewSession` is active.
3. **Single active Interview Practice session (`interviewEngine.ts`):** `upsertConfigAndSession` auto-pauses any prior `"active"` session before saving a new `"active"` session.
4. **Hide unrelated Clear bar (`LivePanel.tsx`):** `hasSessionFocus` clear bar is suppressed during both Interview Practice Mode and locked Live Interview Mode.
5. **Distinct lifecycle semantics (`Pipeline`, `store.ts`, `LivePanel.tsx`, `ControlApp.tsx`):** Clear / Pause / Resume / End transition deterministically without corrupting Master CV or Career Memory.
6. **Overlay Isolation:** `stripProfileForOverlay`, `validateOverlaySyncPayload`, and `ControlApp` `overlay.push` never expose `liveInterviewContext`, `cvMarkdownSnapshot`, `jobDescription`, `verifiedCandidateFacts`, or API keys to the floating overlay.

---

## 5. Automated Verification Results (Post-Final-Edit)

All commands below were executed sequentially after the final source edit:

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | **Passed** (0 errors across `tsconfig.node.json` & `tsconfig.web.json`) |
| ESLint | `npm run lint` | **Passed** (0 errors, 0 warnings) |
| Production Build | `npm run build` | **Passed** (main, preload, and renderer bundles built cleanly) |
| Unit & Integration Suite | `npm test` | **Passed: 118 / 118** (0 failed, 0 skipped — includes 111 existing tests + 7 new suites in [`tests/liveInterviewContext.test.ts`](file:///home/starnex/Documents/keet/tests/liveInterviewContext.test.ts)) |
| Electron E2E (Live Interview) | `xvfb-run -a node .../scratch/verify-live-interview-context.mjs` | **Passed** (`LIVE_INTERVIEW_E2E_PASSED`) |
| Electron E2E (Interview Practice) | `xvfb-run -a node .../scratch/verify-interview-mode.mjs` | **Passed** (`PASS verify-interview-mode: completed full UI lifecycle across 6 LLM calls with 0 page errors.`) |
| Electron E2E (Consolidation) | `xvfb-run -a node .../scratch/verify-consolidation.mjs` | **Passed** (`SETTINGS_CONSOLIDATION_E2E_PASSED`) |
| Electron E2E (CV Studio Preview) | `xvfb-run -a node .../scratch/verify-cv-studio-preview.mjs` | **Passed** (`CV_STUDIO_PREVIEW_E2E_PASSED`) |
| Diff Hygiene | `git diff --check` | **Passed** (exit code 0) |

---

## 6. Manual Verification Checklist (Recommended on Real Hardware / Live Calls)

Because headless CI/Xvfb mocks audio capture and LLM endpoints, manually verify the following on a desktop audio device:
1. **Real Call Audio Loopback + Mic Attribution:** Join a test call with System Audio loopback enabled (PipeWire/PulseAudio monitor on Linux or BlackHole on macOS). Confirm remote interviewer questions transcribe as `Them` and auto-generate spoken coaching suggestions while your own microphone (`You`) transcribes for follow-up context without self-triggering suggestions.
2. **Interviewer Follow-Up & Interruption:** Ask a follow-up mid-stream from a second speaker or via manual input and verify the prior stream cancels cleanly while the new question's suggestion streams in.
3. **Live Cloud Consent Toggle vs Ollama:** Test locking context with OpenAI/Anthropic/Gemini while `allowExternalAiProcessing` is `false` (verify header shows `"Consent needed"` and main process blocks until session consent or Ollama switch).

---

## 7. Open Product-Owner Decisions

1. **Optional Post-Interview Session History Persistence:** Currently, `LiveInterviewContextSnapshot` and its live Q&A transcript/summary remain session-scoped in memory (cleared on End Session / Clear) so live interview transcripts never clutter `career-profile.json` or leak into other sessions. Decide whether users should get an explicit opt-in **"Save recap to Career Workspace"** action at the end of a Live Interview session.
