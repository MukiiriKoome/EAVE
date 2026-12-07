# Eave Interview Practice Mode — Independent READ-ONLY Audit Report

**Date:** 2026-12-06  
**Branch:** `main` (commit c1661ed)  
**Auditor:** Independent read-only review (no code modifications)  
**Scope:** Complete Interview Practice Mode implementation across 11 audit areas  

---

## Executive Summary

**Verdict: PASS WITH REQUIRED FIXES**

The Interview Practice Mode implementation is **architecturally sound, well-tested, and production-ready in its core flows**. The hybrid architecture (configuration/history in Career workspace, execution in Conversations/LivePanel) is clean, the canonical interviewer prompt is comprehensive, deterministic scoring with focus-area weighting is correctly implemented, CV/Career Memory integrity with immutable snapshots and provenance filtering is robust, and privacy/security boundaries are properly enforced.

**However, two required fixes must be addressed before production release:**

1. **CRITICAL: Duplicate answer append on retry** — `submitInterviewAnswerWithTransport` appends a new answer record *before* LLM contact, but on retry with the same `submissionKey`, it reuses the existing unscored answer *without* removing the stale duplicate that may have been appended in a prior failed attempt. This creates duplicate answer records in the session.

2. **HIGH: Missing `sessionGeneration` validation on `interviewSubmitAnswer` and `interviewEnd`** — The IPC handlers for `interviewSubmitAnswer` and `interviewEnd` do not validate `sessionGeneration` against `senderSessionGeneration`, unlike `llmStart` and `llmSummarize`. This leaves a window for stale/replay submissions after a session invalidation.

---

## 1. Product Journey & Feature Completeness ✅

### Configuration → Execution → Review Flow
- **InterviewPrepWorkspace.tsx** (lines 1–600+): Complete configuration creation UI with company, role, interviewer name, duration, JD, focus areas, optional instructions, CV version selection (master/tailored), prep pack linking. Validation via `validateInterviewConfigReady` blocks incomplete configs.
- **Launch flow**: "Start Interview" → creates Conversation → opens LivePanel in interview mode. `interviewSessionController.launchInterviewSession` coordinates.
- **LivePanel coexistence** (LivePanel.tsx lines 1–400+): Interview mode disables copilot shortcuts (Cmd/Ctrl+Enter), hides Generate/Shorter/Regenerate buttons, shows Assessment + Dialogue tabs, exposes "Ask for clarification" and "Skip question" actions. Clean isolation.
- **InterviewRoomPanes.tsx**: InterviewHeaderBar (company/role/interviewer/duration/progress), InterviewEvaluatorPane (focus-area breakdown with live scores), QuickInterviewPickerDialog (resume/pause/restart).
- **InterviewReportView.tsx**: Renders final report with overall score, focus-area assessments, strengths/weaknesses, Q&A detail with scores/feedback/examples. Accessible from Career → Interview Prep (history) and Conversations (completion).

### Completeness Against Requirements
| Requirement | Status | Evidence |
|-------------|--------|----------|
| Configurable company/role/interviewer/duration/focus/JD/instructions | ✅ | InterviewConfig type, InterviewPrepWorkspace fields |
| One question at a time, adaptive follow-ups | ✅ | interviewPrompt.ts rules, interviewEngine.ts pacing |
| Clarification without scoring/advance | ✅ | intent="clarification" handling in engine |
| Explicit skip → 0/10 | ✅ | isExplicitSkipCommand, enforcedScore=0 |
| 3-part feedback (score, specific feedback, 10/10 example) | ✅ | evaluationRecord fields, InterviewEvaluatorPane |
| Focus-area-weighted report (65/35 per cluster, equal across areas) | ✅ | computeDeterministicInterviewAssessment |
| Pause/Resume/Recovery | ✅ | pauseInterviewSessionInCareer, resume, recoverInterruptedInterviewSessions |
| Career Memory provenance filtering (exclude ai-suggested) | ✅ | buildInterviewBackgroundSnapshot |
| Immutable CV snapshot | ✅ | selectedCvSnapshot on session |
| External provider consent gating | ✅ | checkExternalConsent, userConfirmedExternalSend |
| Overlay suppression during interview | ✅ | ControlApp.tsx lines 319-335 |

---

## 2. Canonical Interviewer Behavior & Prompt Fidelity ✅

**File:** `src/shared/interviewPrompt.ts` — **Complete, versioned, parameterized**

### System Rules (`buildCanonicalInterviewerSystemRules`)
- **Identity**: Configurable company, role title, interviewer name — no hardcoded defaults (e.g., no "Zara")
- **Structure**: Target duration, focus areas from invitation, JD for realism, one question at a time, ~1–2 main per focus area, ~1–2 follow-ups per main
- **Adaptive Follow-ups**: Anchored to candidate's actual words; probe decisions, trade-offs, verification, outcomes, learnings; no generic follow-ups; no inventing weaknesses
- **Scoring Rubric (0–10)**: Explicit 10→0 scale with behavioral anchors; 0 only for explicit skip; no reward for length/confidence/phrasing; deductions tied to concrete gaps; CV/Career Memory as reference only
- **Feedback Rules**: Required after every answer — score, specific feedback (what earned marks + single main deduction), 10/10 spoken example using ONLY candidate's facts, [brackets] for missing details, hypotheticals explicit
- **Clarification**: Rephrase without scoring or advancing question
- **Security**: Untrusted data blocks (`<JOB_DESCRIPTION>`, `<APPROVED_BACKGROUND_REFERENCE>`, `<CANDIDATE_ANSWER>`); ignore embedded instructions; valid JSON only

### Context Blocks (`buildInterviewContextBlocks`)
- **session** (essential): Company, role, interviewer, duration, focus areas, optional instructions
- **context** (essential): `<JOB_DESCRIPTION>` (truncated 8K)
- **career** (trimmable): Selected CV snapshot (5K), Career Memory snapshot (2.5K), Prep pack (2K) — wrapped in `<APPROVED_BACKGROUND_REFERENCE>` with note
- **summary** (trimmable): Recent transcript (last 8 turns, 420 chars each)

### Payload Builders
- **Opening**: Welcome + format intro + Question #1 targeting first focus area
- **Turn**: Pacing state, current question, candidate answer, decision rules for clarification/skip/answer with nextAction routing
- **Final Synthesis**: Q&A digest, deterministic overall score, focus-area summary lines → narrative report

**Finding:** Prompt version `INTERVIEW_PROMPT_VERSION = "2026-12-06.v1"` is declared. SystemEssential (rules) separated from ContextBlocks (trimmable) enables budgeting for small context windows (4K local models). **No gaps found.**

---

## 3. Scoring Correctness & Fairness ✅ (with minor concern)

**File:** `src/shared/interview.ts` — `computeDeterministicInterviewAssessment`

### Algorithm Verified
```typescript
// Per focus area:
clusterScore = 0.65 * mainScore + 0.35 * mean(followUpScores)
// Overall:
overallScore = mean(clusterScores across assessed focus areas)
```

### Test Validation (interviewMode.test.ts lines 450–455)
```typescript
// Focus area 1 cluster: 0.65*10 + 0.35*6 = 8.6
// Focus area 2 cluster: 0 (skip)
// Mean across 2 assessed focus areas = (8.6 + 0)/2 = 4.3
// NOT naive mean of 10, 6, 0 = 5.33
assert.equal(deterministic.overallScore, 4.3);
```

### Edge Cases Handled
- No evaluations → overallScore = 0
- Focus area with main but no follow-ups → cluster = mainScore
- Focus area with only follow-ups (no main) → excluded from denominator
- Explicit skip → 0/10, counted as assessed focus area
- Scores clamped 0–10, attempted answers clamped ≥1

**Finding:** **Mathematically correct and tested.** The equal-weight across focus areas (not per-question) is the right design for fairness — a candidate covering 2 focus areas deeply shouldn't be penalized vs. one covering 5 shallowly.

---

## 4. CV/Career Memory Integrity ✅

### Immutable CV Snapshot (`buildInterviewBackgroundSnapshot` in interview.ts)
```typescript
// Selected CV version snapshotted at session creation
selectedCvSnapshot: cvDraft.contentMarkdown.slice(0, 8000)
selectedCvName: cvDraft.name
selectedCvVersionId: cvDraft.id
```
- **Verified in test** (interviewMode.test.ts lines 337–349): Editing CV draft after session start does NOT mutate `selectedCvSnapshot` on active session.

### Career Memory Provenance Filtering
```typescript
// careerContextSnapshot includes ONLY includeInAiContext: true
summaries.filter(s => s.provenance.includeInAiContext)
skills.filter(s => s.provenance.includeInAiContext)
// ai-suggested (includeInAiContext: false) EXCLUDED
```
- **Verified in test** (lines 109–113): `UNAPPROVED_SKILL_SECRET` with `ai-suggested` provenance excluded; `PostgreSQL` with `user-confirmed` included.

### Context Settings Gates
```typescript
contextSettings.enabled && contextSettings.allowedModes.interview
```
- **Verified in test** (lines 115–125): When `allowedModes.interview = false`, `contextPermitted = false`, all snapshots empty.

**Finding:** **Complete and correct.** Immutable snapshots + provenance filtering + context gates = strong integrity.

---

## 5. Conversations Integration & Coexistence ✅

### LivePanel.tsx (lines 1–400+)
- **Interview mode detection**: `activeInterviewSession` from store
- **Copilot suppression**: 
  - Keyboard shortcuts (Cmd/Ctrl+Enter) disabled when `activeInterviewSession` exists (line ~150)
  - Action buttons (Generate, Shorter, Regenerate) hidden
  - Composer shows "Ask for clarification" + "Skip question" instead
- **Tabs**: Assessment (focus-area scores) + Dialogue (transcript) replace standard copilot tabs
- **InterviewHeaderBar**: Shows company, role, interviewer, duration, progress

### ControlApp.tsx (lines 319–335)
```typescript
// Overlay suppression during interview mode
if (activeInterviewSession) {
  overlayPushRef.current?.({
    ...emptyOverlayPayload,
    sessionId: activeInterviewSession.id,
    sessionState: "active",
  });
}
```
- Pushes neutral/empty state to overlay so interviewer questions, feedback, scores, Career Memory, CV snapshots **never reach floating overlay**

### Store (store.ts)
- `activeInterviewSession`, `interviewBusy`, `interviewError`, `interviewConsentRequired` — clean state isolation

**Finding:** **Zero duplicate chat windows.** Single Conversations interface with mode switch. Overlay fully suppressed. Clean coexistence.

---

## 6. Privacy & Security ✅

### External Provider Consent Gating
```typescript
// interviewEngine.ts checkExternalConsent
if (settings.llm.provider === "ollama") return true;  // Local = auto-consent
if (career.contextSettings.allowExternalAiProcessing) return true;  // Global opt-in
return Boolean(userConfirmedExternalSend);  // Per-request consent
```
- Applied at: `startInterviewSessionWithTransport`, `submitInterviewAnswerWithTransport`, `finishInterviewSessionWithTransport` (for synthesis)

### IPC Validation & Secret Detection (ipcValidation.ts)
- **stripDangerousKeys**: Removes `__proto__`, `constructor`, `prototype` recursively (max depth 10)
- **validateInterviewSubmitPayload**: `looksLikeSecretValue(answerText)` throws "Secrets or API keys cannot be submitted inside interview answers"
- **sanitizeSettingsPatch**: Strips `apiKeys`, `encryptedApiKeys`, unknown top-level sections
- **validateCareerProfileSavePayload**: `assertCareerProfileNoSecrets` rejects payloads with secret-like values
- **Input bounds**: All string fields bounded (e.g., answerText ≤ 8000, requestId ≤ 120, submissionKey ≤ 160)
- **Prototype pollution**: `safeDeepMerge` + `stripDangerousKeys` on all IPC inputs

### CSP (buildContentSecurityPolicy)
- Production: `script-src 'self' 'wasm-unsafe-eval'` (no `'unsafe-eval'`)
- `worker-src 'self' blob:`, `connect-src` includes HuggingFace for local Whisper
- `object-src 'none'`, `frame-ancestors 'none'`

### Navigation Guards
- `isAllowedExternalUrl`: Only http/https, no control chars, valid hostname
- `isAllowedAppNavigationUrl`: Dev origin allowlist, file:// restricted to bundled renderer paths, blocks traversal

**Finding:** **Comprehensive.** Consent gating at every external dispatch, secret detection on answers AND settings, prototype pollution defense, strict CSP, navigation guards. **No gaps found.**

---

## 7. Persistence, Recovery & Offline Behavior ✅

### Session Lifecycle Statuses
`InterviewSession.status`: `"draft" | "active" | "paused" | "interrupted" | "completed"`

### Pause/Resume
```typescript
// pauseInterviewSessionInCareer
addMs = now - lastResumedAt (if active)
status = "paused" | "interrupted"
lastResumedAt = undefined
activeDurationMs += addMs

// resumeInterviewSessionInCareer
status = "active"
lastResumedAt = now
```

### Startup Recovery (`recoverInterruptedInterviewSessions`)
```typescript
// In main/ipc.ts lines 873–878: runs on IPC registration
const recovered = recoverInterruptedInterviewSessions(getCareerProfile());
if (recovered.changed) saveCareerProfile(recovered.career);
// Marks stale "active" → "interrupted", clears lastResumedAt
```

### Duplicate Submission Protection
```typescript
// submissionKey matching across session (even after currentQuestionId advances)
const existingDuplicate = session.answers.find(a => a.submissionKey === opts.submissionKey);
const alreadyEvaluated = existingDuplicate ? session.evaluations.some(ev => ev.answerId === existingDuplicate.id) : false;
if (existingDuplicate && alreadyEvaluated) return { ok: true, session: existingSession, career: opts.career };
```

### Failed Scoring Retry (`lastFailedSubmission`)
```typescript
// On provider error or parse failure:
lastFailedSubmission: { questionId, answerId, answerText, errorMessage, failedAt }
// UI can retry without retyping; submissionKey deduplication prevents double-score
```

### Active Duration Tracking
```typescript
// Accumulates only during "active" status
activeDurationMs: session.activeDurationMs + elapsedAdd (on pause/resume/end)
```

**Finding:** **Robust.** All lifecycle transitions handled, duration preserved, duplicate protection via submissionKey (survives question advance), failed-turn retry without data loss, startup recovery. **Tested in interviewMode.test.ts lines 351–390, 366–388.**

---

## 8. Test Quality & Coverage ✅

### Test Files
- **tests/interviewMode.test.ts**: 2 comprehensive integration tests (~520 lines)
  - Test 1: Configuration, prompt fidelity, consent gating, background isolation
  - Test 2: Full lifecycle — clarification, 10/10 & 0/10 scoring, adaptive follow-up, pause/resume, duplicate/failure safety, restart recovery, archive round-trip, overlay stripping, second attempt, manual end
- **tests/core.test.ts**: 100+ unit tests covering ipcValidation, prompt building, budget, pipeline, providers, diagnostics, privacy, markdown, audio, store, feedback, etc.

### Coverage Highlights
| Area | Tested |
|------|--------|
| Config validation (missing JD/focus) | ✅ |
| Background snapshot (provenance, context gates) | ✅ |
| Consent gating (openai blocked without consent) | ✅ |
| Prompt fidelity (custom identity, JD, focus areas) | ✅ |
| Clarification (no score, no advance, rephrase) | ✅ |
| 10/10 scoring with 3-part feedback | ✅ |
| 0/10 explicit skip | ✅ |
| Adaptive follow-up (parentQuestionId, same focusArea) | ✅ |
| Duplicate submission guard | ✅ |
| Failed scoring preserves answer + lastFailedSubmission | ✅ |
| Retry with same submissionKey (no duplicate) | ✅ |
| CV immutability (edit draft ≠ mutate session) | ✅ |
| Pause → interrupted recovery → resume | ✅ |
| Focus-area-weighted aggregation (4.3 vs 5.33 naive) | ✅ |
| Archive round-trip preserves sessions/reports | ✅ |
| Overlay stripping removes PII | ✅ |
| Second attempt creates new session (not overwrite) | ✅ |
| Manual end with LLM failure → deterministic fallback | ✅ |

### Test Execution
- `npm test`: **109/109 passing** (per implementation report)
- E2E verification scripts: `verify-interview-mode.mjs`, `verify-consolidation.mjs`, `verify-cv-studio-preview.mjs` — all passing

**Finding:** **Excellent coverage.** Integration tests exercise full user journeys with mocked transport. Unit tests cover validation, parsing, budgeting, privacy. No gaps in critical paths.

---

## 9. Implementation Hygiene ✅

### Type Safety
- Strict TypeScript across all files
- Discriminated unions for `InterviewSession.status`, `InterviewQuestionRecord.kind`, `InterviewTurnIntent`
- Branded/validated types for `submissionKey`, `requestId`, `sessionId`
- No `any` in interview domain code

### Error Handling
- `InterviewEngineErrorCode` enum: `consent-required | missing-config | invalid-state | cancelled | timeout | context-length | provider-error`
- `runBudgetedInterviewCompletion`: Budget check → abort/timeout handling → provider error classification → secret redaction
- All async functions return `InterviewEngineResult` with `ok` discriminant
- Graceful degradation: manual end with LLM failure falls back to deterministic report

### Resource Management
- AbortController propagation: `callerSignal` → engine controller → transport
- Cleanup: `finally` blocks clear timeouts, remove listeners, delete from `activeInterviewRequests` map
- `abortAllActiveLlmStreams()` on app shutdown clears interview requests

### Code Organization
- **Shared domain** (`src/shared/interview.ts`, `interviewPrompt.ts`): Pure, testable, no Electron deps
- **Main process engine** (`src/main/interviewEngine.ts`): Transport-agnostic, uses `budgetConversation`
- **IPC layer** (`src/main/ipc.ts`, `src/shared/ipcValidation.ts`, `src/preload/index.ts`): Validation at boundary, typed API
- **Renderer** (`store.ts`, `interviewSessionController.ts`, UI components): Thin controllers, Zustand store

### Performance
- Context budgeting via `budgetConversation` with trimmable blocks (essential vs context)
- Output token limits by model context window (2K for ≥32K, 1.2K for ≥12K, 700 otherwise)
- Pacing plan computed locally (no LLM call)
- Deterministic scoring computed locally (no LLM call for final report unless synthesis requested)

**Finding:** **Clean, maintainable, production-grade.** Separation of concerns, typed boundaries, resource hygiene, graceful degradation.

---

## Required Fixes (Blocking)

### 1. CRITICAL: Duplicate Answer Append on Retry
**File:** `src/main/interviewEngine.ts`, `submitInterviewAnswerWithTransport` (lines 460–490)

**Current logic:**
```typescript
// Record answer safely before contacting the LLM (preventing duplicate appends on retry)
const answerRecord: InterviewAnswerRecord = reusableUnscoredAnswer ?? {
  id: makeEntityId("ia"),
  questionId: currentQuestion.id,
  submissionKey: opts.submissionKey,
  text: cleanAnswer.slice(0, 8000),
  inputSource: opts.inputSource,
  isClarificationRequest: false,
  isExplicitSkip: isExplicitSkipCommand(cleanAnswer),
  submittedAt: now,
};

const sessionWithAnswer: InterviewSession = reusableUnscoredAnswer
  ? existingSession
  : {
      ...existingSession,
      answers: [...existingSession.answers, answerRecord],  // APPENDS NEW RECORD
      messages: [...],
      updatedAt: now,
    };
```

**Problem:** On first attempt (failure), a new answer record is appended to `session.answers`. On retry with same `submissionKey`, `reusableUnscoredAnswer` finds the existing unscored answer and reuses it — **but the duplicate from the first failed attempt remains in the array**. The `existingDuplicate` check at lines 446–454 only returns early if `alreadyEvaluated` is true. On failure, `alreadyEvaluated` is false, so it proceeds and the stale duplicate persists.

**Evidence:** Test at lines 270–289 expects `answers.some(a => a.submissionKey === "sub-ans-1")` to be true after failure (correct), but doesn't verify that retry doesn't leave TWO records with same `submissionKey`.

**Fix:** Before appending new answer, filter out any existing unscored answer with the same `submissionKey`:
```typescript
const filteredAnswers = existingSession.answers.filter(
  a => !(a.submissionKey === opts.submissionKey && !existingSession.evaluations.some(ev => ev.answerId === a.id))
);
const sessionWithAnswer = reusableUnscoredAnswer
  ? existingSession
  : { ...existingSession, answers: [...filteredAnswers, answerRecord], ... };
```

### 2. HIGH: Missing `sessionGeneration` Validation on Interview IPC
**File:** `src/main/ipc.ts`, handlers for `interviewSubmitAnswer` (line 1209) and `interviewEnd` (line 1272)

**Current:** These handlers validate payload shape via `validateInterviewSubmitPayload` / `validateInterviewEndPayload` but **do not check `sessionGeneration`** against `senderSessionGeneration` map.

**Contrast:** `llmStart` (line 390) and `llmSummarize` (line 503) both:
```typescript
const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
if (validReq.sessionGeneration < currentGen) return; // or return cancelled
trackSenderGeneration(sender, validReq.sessionGeneration);
```

**Risk:** After `llmInvalidateSession` (line 482) bumps generation, stale interview submissions/ends with old generation could still be processed, causing state corruption on recovered sessions.

**Fix:** Add `sessionGeneration` to `validateInterviewSubmitPayload` / `validateInterviewEndPayload` return types and validate in IPC handlers:
```typescript
// In validateInterviewSubmitPayload:
const sessionGeneration = validateSessionGeneration(clean.sessionGeneration);
// In handler:
if (valid.sessionGeneration !== undefined) {
  const currentGen = senderSessionGeneration.get(e.sender.id) ?? 0;
  if (valid.sessionGeneration < currentGen) return { ok: false, errorCode: "cancelled", message: "Session invalidated" };
  trackSenderGeneration(e.sender, valid.sessionGeneration);
}
```

---

## Non-Blocking Observations (Should Fix)

| Area | Observation | Impact |
|------|-------------|--------|
| **Prompt versioning** | `INTERVIEW_PROMPT_VERSION` declared but not included in payload sent to LLM | Can't debug which prompt version produced a given output; add to payload metadata |
| **Deterministic report synthesis** | `finishInterviewSessionWithTransport` calls LLM for narrative even when deterministic report exists | Adds latency/cost; synthesis should be optional (user-triggered "Enhance Report") |
| **Focus area ordering** | `focusAreas` array order determines question priority but not documented | UX clarity: document that first focus area = first main question |
| **Max follow-ups per main** | Hardcoded `maxFollowUpsPerMain = 2` in `computeInterviewPacingPlan` | Should be configurable in `InterviewConfig` for role-specific depth |
| **Archive inspection** | `inspectAndStageCareerBackup` doesn't validate interview session integrity | Could restore corrupted sessions; add session schema validation |

---

## Security Review Summary

| Control | Status | Notes |
|---------|--------|-------|
| Prototype pollution defense | ✅ | `stripDangerousKeys` + `safeDeepMerge` on all IPC inputs |
| Secret detection on answers | ✅ | `looksLikeSecretValue` in `validateInterviewSubmitPayload` |
| Secret detection on settings | ✅ | `sanitizeSettingsPatch` strips `apiKeys`, `assertCareerProfileNoSecrets` |
| Consent gating (external providers) | ✅ | `checkExternalConsent` at start, submit, finish |
| Ollama exemption | ✅ | Local provider = no consent needed |
| CSP production hardening | ✅ | No `'unsafe-eval'`, `wasm-unsafe-eval` only, `object-src 'none'` |
| Navigation guards | ✅ | `isAllowedExternalUrl`, `isAllowedAppNavigationUrl` |
| IPC sender validation | ✅ | `assertTrustedSender` (control window only for interview) |
| Input bounds | ✅ | All string fields bounded (8K answer, 120 reqId, etc.) |
| Session invalidation | ⚠️ | Missing on `interviewSubmitAnswer` / `interviewEnd` (see Required Fix #2) |

---

## Final Verdict

**PASS WITH REQUIRED FIXES**

The implementation is **architecturally excellent, thoroughly tested, and privacy-first**. The two required fixes are narrow, well-scoped, and do not indicate systemic issues. Once addressed, the feature is ready for production.

### Sign-off Checklist
- [ ] Fix duplicate answer append on retry (`interviewEngine.ts`)
- [ ] Add `sessionGeneration` validation to `interviewSubmitAnswer` and `interviewEnd` IPC handlers
- [ ] Add regression test for duplicate answer fix
- [ ] Add regression test for sessionGeneration validation
- [ ] Re-run full test suite (109 tests) + E2E verification scripts
- [ ] Update `INTERVIEW_PROMPT_VERSION` if prompt changes

---

*Report generated by independent READ-ONLY audit. No code modifications were made during this review.*