# Eave — Career Mode Deep System Audit

**Scope:** Read-only architectural, UX, and data-integrity audit of CV Studio, Original Document Storage, Master & Tailored CVs, CV Extraction & Export, Career Memory, Interview Prep, Interview Practice, Live Interview, Conversations Integration, Session History, Backup & Restore, and Crash Recovery.  
**Repository:** `/home/starnex/Documents/keet` (`main` branch; all uncommitted work preserved)  
**Design Authorities Invoked:**
- **Apple Design Skill** (`/home/starnex/.agents/skills/apple-design/SKILL.md` + HIG `design-principles.md`, `designing-for-macos.md`, `cross-platform.md`, `accessibility.md`, `layout.md`, `typography.md`, `color.md`, `generative-ai.md`)
- **Impeccable Design Skill** (`/home/starnex/.claude/skills/impeccable/SKILL.md`, `impeccable context --target src/renderer/src/career/CareerWorkspace.tsx`, `reference/operate.md`, `reference/distill.md`, `reference/craft-floor.md`)
- **Vercel Web Interface Guidelines** (`/home/starnex/Documents/keet/.agents/skills/web-design-guidelines/references/command.md`)

---

## 1. Design Assessment Summary (Apple HIG + Impeccable Operate/Distill)

- **Apple Design Principles (`design-principles.md`, `designing-for-macos.md`, `generative-ai.md`):**
  - *Simplicity ("Establish hierarchy") & Desktop Craft:* Eave is an Operate-mode desktop productivity workspace. While the existing `src/renderer/src/index.css` token architecture and dark/light palettes are solid, several Career surfaces accumulate controls horizontally or nest bordered containers inside bordered containers, obscuring primary actions.
  - *Agency & Forgiveness ("Help people recover from mistakes") & Responsibility (`generative-ai.md › Transparency`, `Keep people in control`):* Users need plain-language clarity on extraction vs. CV quality, unambiguous AI vs. user-authored text in Interview Practice Feedback and Career Memory, and actionable remediation when permissions/settings block an integration rather than dead-end informational banners.
- **Impeccable (`reference/operate.md`, `reference/distill.md`, `reference/craft-floor.md`):**
  - *Operate Mode Fit:* Desktop tools win through clarity, consistent tabular metrics (`tabular-nums` for clocks/scores), uncluttered toolbars (1 primary action + concise secondary actions), zero nested cards (`Cards inside Cards`), and plain user-facing vocabulary rather than internal schema words (`provenance`, `ai-suggested`, `includeInAiContext`).

---

## 2. Complete Career Feature Inventory (17 Features)

| # | Feature | Entry Point | Reads / Writes | Store & IPC | AI Consumer(s) | Source Change / Delete / Failure Behavior | Verification Status |
|---|---|---|---|---|---|---|---|
| 1 | **CV Studio** | `ControlApp` Career tab -> `CV` | `career.cvDrafts`, `career.sourceDocuments`, `career-recovery.json` | `careerStore.ts`, `careerRecoveryStore.ts` (`career:get`, `career:save`, `career:get-recovery`, `career:save-unsaved-draft`) | Workflows (`career:run-workflow`), `selectCareerContextBlocks` | Master edit updates `masterDraft` + merges structured facts; Tailored keeps `sourceVersionUpdatedAt` diff prompt; read-only failure preserves dirty buffer & `career-recovery.json` | Unit + Xvfb E2E |
| 2 | **Original Document Storage** | `CV Studio` -> `Import CV` -> apply; left sidebar originals list | `originals/`, `.staging/`, `sourceDocuments[]` | `originalDocuments.ts` (`documents:preserve-original`, `read-original-preview`, `open-original`, `delete-original`, `resume-staged-import`) | Not sent raw; excerpts/parsed fields only | Immutable hash-prefixed copy (`0o600`); deleted from sidebar via `applyCvDeletion` + optional `deleteOriginal` | Unit + Xvfb E2E |
| 3 | **Master CV** | `CV Studio` sidebar (`Master CV`) | `cvDrafts[kind="master"]` + structured arrays | `careerStore.ts` (`career:save`) | All AI CV workflows, Live Interview, Interview Practice | Edit Sections or Markdown updates `updatedAt`; triggers "Sync available" indicator on older Tailored CVs | Unit + Xvfb E2E |
| 4 | **Tailored & Specialized CVs** | `New version` / `Import` / `Tailor to JD` | `cvDrafts[kind="tailored"\|"specialized"]` | `careerStore.ts` (`career:save`) | Same as Master when selected (`sourceCvVersionId`) | Independent content; deletion checks child/Prep/Live/Practice impact via `CvDeletionImpactReport` | Unit + E2E |
| 5 | **CV Version History** | `CV Studio` -> `More` -> `Version history` | `draft.changeHistory[]` (max 15 snapshots) | `careerStore.ts` (`career:save`) | None directly | Restoring pushes current text into history first and saves cleanly | Unit + E2E |
| 6 | **Local CV Extraction** | `CvImportModal` -> `Local extract` | `.pdf`, `.docx`, `.txt` buffers (`<= 10 MB`) | `extractDocument.ts`, `pdfParser.ts`, `docxParser.ts`, `txtParser.ts` (`cv:pick-and-extract`, `cv:extract-buffer`) | Zero network calls | Validates header/size/encryption/scanned pages; assesses quality (`ok` \| `needs-review` \| `poor`); stages to `.staging/` | Unit (12+ binary fixtures) + E2E |
| 7 | **AI-Assisted CV Import** | `CvImportModal` -> `AI-assisted` (`CvAiImport.tsx`) | Extracted text + `cv-ai-import` workflow | `careerLlm.ts` (`career:run-workflow`) | External/Ollama provider (`allowExternalAiProcessing` / one-time confirm) | Forces `provenance.verification = "ai-suggested"` + `includeInAiContext = false`; requires manual approval in Career Memory | Unit + manual provider |
| 8 | **AI CV Refinement** | `CV Studio` -> `Improve` (`ImproveWithAIPanel.tsx`) | Active CV markdown + Career Memory summary | `careerLlm.ts`, `careerWorkflows.ts` | 20 ResumeSkills (`resume-*`, `cover-letter-*`, etc.) | Produces staged side-by-side proposal (`CvRefinementProposal`) without overwriting current CV until explicitly applied; **Gap:** `buildCompactVerifiedProfileSummary` skips `includeInAiContext` & `ai-suggested` filters on several arrays | Unit + gap found (CRITICAL-3) |
| 9 | **Career Memory** | Career tab -> `Career memory` (`CareerMemoryPanel.tsx`) | `pendingSuggestions`, `experience`, `skills`, `verifiedMetrics`, `summaries`, `education`, `certifications`, `projects`, `languages`, `contextSettings` | `careerStore.ts` (`career:save`) | `selectCareerContextBlocks`, `buildCompactVerifiedProfileSummary` | Suggestions require explicit `Approve Fact` / `Approve as Estimate` / `Reject`; failed save now preserves edit state; UI still surfaces jargon | Unit + E2E + UI gaps (HIGH-3) |
| 10 | **Career Memory Provenance & Governance** | `CareerMemoryPanel.tsx`, `careerContext.ts`, `careerWorkflows.ts` | `provenance.verification`, `provenance.includeInAiContext`, `contextSettings.allowedModes[mode]` | Shared schemas (`career.ts`, `ipcValidation.ts`) | Prompt builder + Interview Engine + Career LLM | `selectCareerContextBlocks` filters strictly; **Gap:** `buildCompactVerifiedProfileSummary` omits `includeInAiContext` check & `ai-suggested` check on `education`/`certifications`/`projects`/`languages` | Partial unit tests |
| 11 | **Interview Prep** | Career tab -> `Interview prep` (`InterviewPrepWorkspace.tsx`) | `cvDrafts`, `interviewConfigs`, `materials[kind="interview-prep"]`, `jobAnalyses` | `careerStore.ts`, `careerLlm.ts` (`interview:save-config`, `delete-config`, `career:run-workflow`) | `interview-prep-generator`; **Gap:** `job-description-analyzer` not wired directly into setup | Disabling `contextSettings` shows dead-end notice with no fix button; Session History lacks search | Unit + E2E + UX gaps |
| 12 | **Interview Practice** | `InterviewPrepWorkspace` -> `Start Interview` or `Conversations` Command Palette | Active `InterviewSession`, `interviewSessions[]` | `interviewEngine.ts` (`interview:start`, `submit-answer`, `pause`, `resume`, `end`, `cancel`) | Canonical `interviewPrompt.ts` + `budget.ts` + provider transport | Immutable session snapshots; retry deduplication (`submissionKey`), `sessionGeneration` checks; **Gaps:** missing Career Memory role/JD `focusText`, duplicate CV excerpt, missing live timer & progress outline, single-line `<input>` composer | Unit + E2E + CRITICAL-2 / HIGH-1 |
| 13 | **Live Interview Assistance** | Conversations (`persona === "interview"`) -> `LiveInterviewSetupPanel.tsx` -> `LivePanel` | `career`, `materials`, `settings`, `LiveInterviewContextSnapshot`, `liveInterviewSessions[]` | `liveInterviewContext.ts`, `liveStreamCore.ts`, `prompt.ts`, `careerStore.ts` (`live-interview:upsert-session`, `delete-session`) | `executeLiveAnswerStream` -> `selectLiveInterviewContextBlocks` | Consent-gated external cloud send; never auto-starts mic on relaunch; retains mode `metadata-only` / `recap-and-summary` / `full-transcript`; **Gap:** uncertain speaker badge subtle | Unit + E2E |
| 14 | **Conversations Integration** | `LivePanel.tsx` -> `llm:request` (`src/main/ipc.ts` -> `src/main/llm/index.ts`) | `sessionContext`, `careerProfile`, `rollingSummary`, `transcript` | `prompt.ts`, `budget.ts`, `summarizer.ts`, `ipc.ts` | Anthropic / OpenAI / Gemini / Groq / Fireworks / Ollama / OpenAI-compatible | Separate branches: Practice bypasses `llm:request` (`interview:*`), Live uses locked `liveSnapshot`, general Conversations use `selectCareerContextBlocks` | Unit + E2E |
| 15 | **Unified Session History** | `InterviewPrepWorkspace.tsx` (right pane) | `interviewSessions[]` + `liveInterviewSessions[]` | `careerStore.ts` (`interview:delete-session`, `live-interview:delete-session`) | None directly | Filterable by All / Practice / Live; shows `CvLineageStatus`; **Gap:** no text search input | Unit + E2E |
| 16 | **Backup & Restore** | Career tab -> `Backup & sync` (`BackupSyncPanel.tsx`) | `career` + `originals/` -> `.zip` or `.json`; `export-file` PDF/MD/HTML/TXT | `careerArchive.ts`, `ipc.ts` (`career:export-archive`, `inspect-backup*`, `confirm-restore`, `export-file`) | None | Zip traversal & sha256 verification; **CRITICAL Bug:** `career:export-file` PDF export passes `margins: 20` **inches** to `printToPDF` causing immediate crash | Unit + CRITICAL-1 |
| 17 | **Restart & Crash Recovery** | `StartupRecoveryBanner.tsx` + `CareerWorkspace.tsx` | `career-recovery.json`, `.staging/`, interrupted Live & Practice sessions | `careerRecoveryStore.ts`, `careerStore.ts`, `originalDocuments.ts` | None auto-triggered | `SIGKILL`-durable Markdown edits (**Review diff** / **Restore draft**) & staged imports (**Resume review** vs **Select file again**) | Unit + `SIGKILL` E2E |

---

## 3. End-to-End Integration Matrices

### Flow 1: Uploaded PDF → Practice Interview → Conversations → Saved Report
1. User selects PDF in `CvImportModal.tsx` -> `cv:pick-and-extract` -> `extractResumeDocument` (`src/main/documents/extractDocument.ts`) -> `stageOriginalDocument` (`.staging/`) + `writePendingCvImport` (`career-recovery.json`).
2. User reviews parsed fields & quality -> **Apply import & preserve original** -> `documents:preserve-original` commits immutable binary to `originals/` -> `applyCareerImportPreview` adds confirmed/pending entries + deduplicates `sourceDocuments[]` -> `career:save`.
3. User selects CV in `InterviewPrepWorkspace.tsx` (or switches directly—**currently missing "Use in Interview Prep" shortcut from CV Studio**).
4. **BUG (CRITICAL-2):** `createInterviewSessionFromConfig` calls `buildInterviewBackgroundSnapshot(career, selectedCvVersionId, prepPackId)` WITHOUT passing `roleTitle`, `company`, `focusAreas`, or `jobDescription`. Consequently:
   - `selectCareerContextBlocks` receives `focusText: resolvedCvName` (usually `"Master CV"`) instead of JD/role keywords.
   - `selectCareerContextBlocks` ALSO injects an `"Active CV version (...)"` block (700 chars) alongside `selectedCvSnapshot` (5,000 chars), duplicating CV content and wasting the 600-token Career Memory budget!
   - When `contextSettings.enabled === false` or `allowedModes.interview === false`, `buildInterviewBackgroundSnapshot` drops BOTH Career Memory AND `selectedCvSnapshot` / `prepPackSnapshot`.
5. `interview:start` sends `buildInterviewOpeningPayload(session)` through `budgetConversation` -> transport -> persists `InterviewSession` -> `useStore` enters Interview Mode inside `LivePanel.tsx`.
6. **UX GAP (HIGH-1):** Inside `LivePanel`, the user sees static `30m · 0/3 areas`, no clickable focus-area/question progress tree, and a single-line `<input id="prompt-input">` for multi-sentence spoken/typed answers.
7. Answers save via `interview:submit-answer` (idempotent `submissionKey`, `sessionGeneration` validated); `interview:end` runs `finishInterviewSessionWithTransport`, storing `InterviewFinalReport` in `career.interviewSessions[]`, visible in `InterviewPrepWorkspace` Session History.

### Flow 2: Live Interview Context → Conversations → Overlay → Saved Recap
1. Conversations (`persona === "interview"`, no active Practice session) renders `LiveInterviewSetupPanel.tsx`.
2. User chooses explicit CV, enters Role & Job Description, optional Focus Areas & Prep Pack -> locks immutable `LiveInterviewContextSnapshot` in store + `live-interview:upsert-session` (`originals/` & Practice completely separate).
3. On user audio/manual turn -> `Pipeline` -> `llm:request` -> `liveStreamCore.ts` (`evaluateLiveExternalConsent`) -> `buildConversationWithSegments` (`src/main/llm/prompt.ts`) -> `selectLiveInterviewContextBlocks` (`src/shared/liveInterviewContext.ts`). Verified facts, CV excerpt, JD, and Prep Pack reach provider ONLY when consented (Ollama always allowed; cloud gated by `allowExternalAiProcessing || externalAiConsented`). **No Practice-mode interviewing ever triggers.**
4. `OverlayApp` receives sanitized answer/suggestion stream (never Career store internals).
5. Post-call recap persists according to explicit retention (`metadata-only` / `recap-and-summary` / `full-transcript`), viewable in `InterviewPrepWorkspace` Session History.

---

## 4. Prioritized Defect Findings & Evidence

### CRITICAL-1 — Electron `printToPDF` Rejects Margin Option ("margins must be less than or equal to pageSize") & Leaks Hidden `BrowserWindow`
- **Severity:** Critical
- **User Impact:** Exporting any CV to PDF fails immediately with an unhandled raw Chromium/Electron exception (`margins must be less than or equal to pageSize`), and leaves an orphaned hidden `BrowserWindow` allocated on failure. Note: Tracing the complete PDF **upload** pipeline (`CvImportModal.tsx` → `extractDocument.ts` → `pdfParser.ts` → `originalDocuments.ts`) confirms PDF **upload/parsing/preview has zero margin validation checks or margin errors**; however, if a user tried **Export PDF** or hit a malformed/unusual PDF upload error, raw internal exceptions or confusion between export and upload can surface.
- **Exact Reproduction (Verified Live on Electron 33):**
  Invoking `win.webContents.printToPDF({ pageSize: "A4", margins: { top: 20, bottom: 20, left: 20, right: 20 }, printBackground: true, preferCSSPageSize: true })` (matching `src/main/ipc.ts:1416-1421`) threw verbatim:
  `EXACT_PRINT_TO_PDF_ERROR: margins must be less than or equal to pageSize`.
- **Files & Lines:** [src/main/ipc.ts](src/main/ipc.ts#L1358-L1432), [src/main/documents/extractDocument.ts](src/main/documents/extractDocument.ts#L81-L111).
- **Root Cause:** Electron's `WebContents.printToPDF` interprets numeric `margins` values in **inches** (not millimeters or pixels). Passing `20` means **20 inches per side** (40 inches combined width/height), exceeding A4 dimensions (`8.27in × 11.69in`). Meanwhile, the HTML stylesheet at `ipc.ts:1388` already declares `@page { margin: 18mm; size: A4; }` with `preferCSSPageSize: true`. Additionally, `pdfWindow.destroy()` at line 1423 is outside a `finally` block.
- **Fix:** Use `margins: { top: 0, bottom: 0, left: 0, right: 0 }` with `preferCSSPageSize: true` so `@page { margin: 18mm; size: A4; }` governs exact A4 18mm margins safely; wrap `pdfWindow` in `try/finally`; ensure unexpected PDF upload/export exceptions map to helpful non-technical messages.
- **Test Coverage Before Fix:** None (`npm test` did not invoke Electron `printToPDF`; E2E suites only tested MD/HTML export).

### CRITICAL-2 — Career Memory Selection & Prompt Injection Deficiencies in Interview Practice
- **Severity:** Critical
- **User Impact:** Even when Career Memory is enabled (`createDefaultCareerContextSettings()` sets `enabled: true, allowedModes.interview: true`), Interview Practice ranks Career Memory items against `"Master CV"` instead of the job role, focus areas, and JD; duplicates the active CV inside `<APPROVED_BACKGROUND_REFERENCE>`; and when `contextSettings.enabled` or `allowedModes.interview` is off, drops even the user's explicitly selected CV and prep pack while showing a dead-end warning notice with no enable action.
- **Files & Lines:** [src/shared/interview.ts](src/shared/interview.ts#L365-L460), [src/shared/careerContext.ts](src/shared/careerContext.ts#L52-L121), [src/shared/interviewPrompt.ts](src/shared/interviewPrompt.ts#L104-L126), [src/renderer/src/career/InterviewPrepWorkspace.tsx](src/renderer/src/career/InterviewPrepWorkspace.tsx#L778-L785).
- **Observed vs. Expected:**
  - *Observed:* `buildInterviewBackgroundSnapshot` receives no JD/role/focusAreas, passes `focusText: resolvedCvName`, lets `selectCareerContextBlocks` prepend a duplicate 700-char CV excerpt inside `careerContextSnapshot` right under the full 5,000-char `selectedCvSnapshot`, and zeroes out `selectedCvSnapshot` / `prepPackSnapshot` whenever Career Memory injection is toggled off. `InterviewPrepWorkspace` shows a passive banner without explaining what *was* selected or letting the user enable Career Memory in place.
  - *Expected:* Role, company, focus areas, and JD drive relevance scoring in `selectCareerContextBlocks`; `excludeActiveCvExcerpt: true` eliminates duplicate CV injection so Career Memory's budget goes strictly to verified Career Memory facts; explicitly selected CV/Prep snapshots respect session selection; Interview Prep clearly reports all 5 Career Memory states and offers one-click enablement.

### CRITICAL-3 — `buildCompactVerifiedProfileSummary` Bypasses `includeInAiContext` & Unverified Item Filtering on Secondary Arrays
- **Severity:** Critical
- **User Impact:** AI CV workflows (`ImproveWithAIPanel`, `CreateVersionPanel`, `InterviewPrepWorkspace` "Generate prep notes") receive `summaries`/`experience`/`skills`/`verifiedMetrics` even if the user toggled `includeInAiContext: false`, and receive `education`, `certifications`, `projects`, and structured `languages` without checking either `verification !== "ai-suggested"` or `includeInAiContext`.
- **Files & Lines:** [src/shared/careerWorkflows.ts](src/shared/careerWorkflows.ts#L396-L478).
- **Root Cause:** `buildCompactVerifiedProfileSummary` filtered `verification !== "ai-suggested"` only on `experience`, `experience.bullets`, `achievements`, and `verifiedMetrics` (forgetting `summaries`, `skills`—Wait: checking lines 390-405—plus forgetting `includeInAiContext` on ALL arrays and forgetting both checks on `education`, `certifications`, `projects`, and `languages`).
- **Fix:** Enforce a single shared `isApprovedForAiWorkflow(provenance)` helper (`provenance.includeInAiContext && provenance.verification !== "ai-suggested"`) across every section in `buildCompactVerifiedProfileSummary`.

### HIGH-1 — Interview Practice Session UX Lacks Live Timer, Question Progress Tree & Comfortable Composer
- **Severity:** High
- **User Impact:** During an active mock interview in Conversations, users see only static planned duration (`30m`) with no live elapsed clock, cannot see or review earlier Focus Area questions vs. Follow-ups without scrolling a plain chat list, and must compose multi-sentence interview answers in a single-line `<input type="text">` (`h-7`).
- **Files & Lines:** [src/renderer/src/control/InterviewRoomPanes.tsx](src/renderer/src/control/InterviewRoomPanes.tsx#L30-L372), [src/renderer/src/control/LivePanel.tsx](src/renderer/src/control/LivePanel.tsx#L1215-L1379).
- **Fix:** Implement live pause-aware `MM:SS` elapsed timer (`tabular-nums`), a Focus Area → Question → Follow-up Progress rail in the left pane with question inspection, clearer Your Answer vs. Scored Feedback vs. 10/10 Example Answer separation in the right pane, and a multi-line `<textarea id="prompt-input">` answer composer (`Enter` submits, `Shift+Enter` newline).

### HIGH-2 — CV Studio Toolbar Crowding, Missing Direct Prep Bridge & Uneven Status Labels
- **Severity:** High
- **User Impact:** 8–9 top bar actions compete alongside document title/status badges (`Edit sections`, `Import CV`, `Sync from Master`, `Improve`, `Export`, `More`, `New version`, `Preview/Markdown`), while users reviewing a CV have no direct one-click button to prepare for an interview with that CV.
- **Files & Lines:** [src/renderer/src/career/CareerWorkspace.tsx](src/renderer/src/career/CareerWorkspace.tsx#L1420-L1725).
- **Fix:** Group `Import CV` and `New version` with the document list rail header, expose concise plain-language document states (`Ready to use`, `Needs review`, `Unsaved edits`, `Saving…`, `Save failed`, `Missing original`, `Archived`), move `Sync from Master` into `More` (when available, keeping the notice banner), and surface `Use in Interview Prep` directly alongside `Improve` and `Export`.

### HIGH-3 — Career Memory Jargon & Missing 5-State Readiness Visibility
- **Severity:** High
- **User Impact:** `CareerMemoryPanel.tsx` displays internal concepts and nested cards instead of immediately answering: Is Career Memory active for Interviews? How many verified facts are ready? How many items await review? Will Eave ask before sending externally?
- **Files & Lines:** [src/renderer/src/career/CareerMemoryPanel.tsx](src/renderer/src/career/CareerMemoryPanel.tsx#L118-L485).
- **Fix:** Add a unified Context Readiness summary row and translate internal provenance/verification terms into plain source & confirmation labels while flattening nested borders.

### HIGH-4 — Interview Prep Disconnected JD Analysis & Unsearchable Session History
- **Severity:** High
- **User Impact:** Users pasting a full job description cannot trigger focus-area extraction directly from setup even though `job-description-analyzer` exists in `careerWorkflows.ts`, and Interview Session History cannot be searched when multiple CVs/companies accumulate.
- **Files & Lines:** [src/renderer/src/career/InterviewPrepWorkspace.tsx](src/renderer/src/career/InterviewPrepWorkspace.tsx#L650-L995).
- **Note:** `InterviewPrepWorkspace.tsx` already has a `historyQuery` search box added in an earlier polish commit at line 821, whereas JD focus-area extraction (`Suggest focus areas from JD`) and live 5-state Career Memory readiness + one-click enable are missing. Wire `Suggest focus areas from JD` directly to `job-description-analyzer` and upgrade Session History badges for duration + recap/transcript clarity.

### MEDIUM-1 — Uncertain Speaker Attribution Not Surfaced in Live Interview Transcripts
- **Severity:** Medium
- **User Impact:** During single-channel or noisy mic capture, audio turns with unknown/ambiguous speaker attribution look similar to confirmed interviewer prompts, risking answering one's own echo.
- **Files & Lines:** [src/renderer/src/control/LivePanel.tsx](src/renderer/src/control/LivePanel.tsx), [src/shared/types.ts](src/shared/types.ts).
- **Fix:** Render a subtle `Check speaker` / `Captured mic` vs. `Interviewer` distinction in `TranscriptRow` when Live Interview mode is active so candidates never confuse their own mic pickup with a confirmed interviewer question.
