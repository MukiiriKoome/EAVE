# EAVE — Complete CV, Career Data & Interview Session Lifecycle Implementation Report

Date: 2026-12-06  
Branch: `main` (unstaged working tree; prior uncommitted changes preserved cleanly)

---

## 1. Phase 1 — Canonical Data Ownership Model

All career, CV, configuration, practice, and live interview session state is governed by one canonical local store (`userData/career-profile.json`, `MasterProfile` v2 in `src/shared/career.ts`) plus immutable original binaries (`userData/career/originals/`), isolated from `settings.json` and never exposed to the stealth overlay window.

| Entity | Canonical Location | Owner Module(s) | Mutability & Lineage | Verification & Retention Rules |
| --- | --- | --- | --- | --- |
| **Original Uploaded Document** (`MasterSourceDocument` + binary file) | `career-profile.json` + `career/originals/<storedFileId>` | `originalDocuments.ts`, `careerStore.ts` | Immutable binary bytes + SHA-256 hash; deletable explicitly via `Remove original` without deleting editable CVs | Records `extractionStatus` (`ok`, `needs-review`, `poor`) and `qualityIssues` |
| **Master CV** (`MasterCVDraft`, `kind: "master"`) | `MasterProfile.cvDrafts[]` | `career.ts`, `CareerWorkspace.tsx` | Editable via Markdown or sections; appends timestamped `changeHistory` snapshots | Newly imported drafts start with `reviewStatus: "unreviewed"` and link `sourceDocumentId`/`sourceDocumentName`; poor extractions cannot create or overwrite Master CV |
| **Tailored / Specialized CV Versions** (`MasterCVDraft`, `kind: "tailored" \| "specialized"`) | `MasterProfile.cvDrafts[]` | `career.ts`, `careerLifecycle.ts`, `CareerWorkspace.tsx` | Independent copy with `sourceVersionId` + `sourceVersionUpdatedAt` parent lineage; supports Rename, Duplicate, Archive/Restore, Sync-from-Master, Delete | Editing/deleting a parent never mutates child copies or rewrites past sessions |
| **Career Memory** (`experience`, `skills`, `summaries`, `verifiedMetrics`, `pendingSuggestions`) | `MasterProfile` | `career.ts`, `legacyMigration.ts`, `CareerMemoryPanel.tsx` | User-confirmed / user-estimate vs pending `ai-suggested` (`includeInAiContext: false`) | Never auto-promotes unverified extracted/AI claims; individually clearable without deleting CVs or interviews |
| **Interview Configs** (`InterviewConfig[]`) | `MasterProfile.interviewConfigs[]` | `interview.ts`, `InterviewPrepWorkspace.tsx` | Editable template storing `selectedCvVersionId` | If linked CV is deleted, `selectedCvVersionId` is cleared to `""` and `validateInterviewConfigReady` prompts for re-selection rather than silently rebinding |
| **Interview Practice Sessions** (`InterviewSession[]`) | `MasterProfile.interviewSessions[]` | `interview.ts`, `interviewEngine.ts`, `careerLifecycle.ts` | Locked snapshot (`selectedCvSnapshot`, `jobDescriptionSnapshot`, `careerContextSnapshot`) preserved for active/paused/interrupted/completed/history | Marked `interrupted` atomically on startup/quit; CV deletion preserves Q&A/scores/report and either purges `selectedCvSnapshot` (`cvSnapshotPurgedAt`) or keeps readable with `sourceCvDeletedAt` |
| **Live Interview Sessions** (`LiveInterviewSessionRecord[]`) | `MasterProfile.liveInterviewSessions[]` | `career.ts`, `careerLifecycle.ts`, `liveInterviewContext.ts`, `liveSessionPersistence.ts` | Strictly distinct from Practice (`Live Interview`); locked snapshot (`cvSourceKind`, `selectedCvVersionId`, optional `cvSnapshotExcerpt`) + explicit `retentionMode` | **Never stores microphone or system audio.** Defaults to `metadata-only`; optional `recap-and-summary` or `full-transcript`; purged cleanly if user chooses on CV deletion |
| **Unsaved Local CV Studio Draft** | `localStorage` (`eave:unsaved-cv-draft:v1`) | `unsavedCvDraft.ts`, `CareerWorkspace.tsx`, `StartupRecoveryBanner.tsx` | Temporary recoverable Markdown buffer while `markdownDirty === true` | Cleared immediately on Save, Discard, or Career Reset; prevents silent loss without creating duplicate CV versions |

---

## 2. Gaps Found & Implemented Fixes Across Phases 2–9 + Recovery

### Phase 2 — First-Time User Experience (Cases A–D)
- **Case A (Empty workspace):** `CareerWorkspace.tsx` renders an actionable welcome card in CV Studio offering **Upload CV**, **Write Master CV**, or **Restore Backup**. `LiveInterviewSetupPanel.tsx` explains CV import vs Career Memory-only honestly without allowing ungrounded live starts.
- **Case B & D (First CV upload & unreviewed extraction):** `CvImportModal.tsx` tags created/updated drafts with `reviewStatus: "unreviewed"` and `sourceDocumentId`/`sourceDocumentName`. `CareerWorkspace.tsx` surfaces an **"Imported CV awaiting review"** banner with **Mark as Reviewed** (and automatically marks `"reviewed"` on manual Save).
- **Poor extraction protection:** Poor extractions in `CvImportModal.tsx` remain explicitly blocked from creating or overwriting the Master CV while preserving the immutable original and queueing snippets safely for review.
- **Career Memory-only fallback:** Validated in `validateLiveInterviewSetup`, labeled `Career Memory only` across Setup and Session History with explicit notice that bullet-level CV evidence is absent.

### Phase 3 — Multiple CVs & Version Management
- **No blind auto-selection across multiple CVs:** Added `resolveDefaultCvSelection` in `src/shared/careerLifecycle.ts` and wired it into `buildLiveInterviewPrefillOptions` (`src/shared/liveInterviewContext.ts`). Auto-selects ONLY when a linked interview config matches or a single usable CV exists; when 2+ usable CVs exist without a linked preference, `requiresExplicitCvChoice` leaves selection unset with an explicit prompt.
- **Second CV upload safety:** When Master CV already exists, `CvImportModal.tsx` defaults to **Save as new separate CV** rather than overwriting Master CV (with explicit options to **Update Master CV (keeps version history)** or **Original + Memory only**).
- **Full multi-CV actions:** Added **Duplicate** (`duplicateCvDraft` preserving `sourceVersionId`), **Rename** (`renameCvDraft`), and **Archive / Restore** in `CareerWorkspace.tsx`.
- **Rich CV selector metadata:** Both `LiveInterviewSetupPanel.tsx` and `InterviewPrepWorkspace.tsx` display CV kind, target role/company, accurate version number (`Math.max(1, changeHistory.length)`), updated date, source document name, and `unreviewed` indicator.

### Phase 4 & 5 — Interview Practice & Live Interview Persistence & Privacy
- Added `LiveInterviewSessionRecord`, `LiveInterviewRecap`, `LiveInterviewTranscriptSnippet`, and `LiveInterviewRetentionMode` to `src/shared/career.ts` with full normalization, secret rejection (`assertCareerProfileNoSecrets`), and strict IPC schema validation (`validateLiveInterviewSessionRecordPayload`, `validateSessionRecordIdPayload`).
- Added control-window-only atomic IPC channels (`liveInterview.upsertSession`, `liveInterview.deleteSession`, `interview.deleteSession`) in `src/shared/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/main/careerStore.ts`, and `src/main/ipc.ts`.
- Wired `LivePanel.tsx` and `ControlApp.tsx` via `src/renderer/src/lib/liveSessionPersistence.ts` to persist Live Interview sessions on lock/start, answer completion, pause, end, and **Save Recap**, while enforcing the default `"metadata-only"` retention policy and never saving audio.
- Clicking **Continue segment** on an interrupted Live Interview populates `LiveInterviewSetupPanel` via `buildContinueDraftFromLiveSession` with the original context (and warns if the referenced CV was edited or deleted), requiring explicit fresh audio & external AI consent confirmation before starting.

### Phase 6 — CV Edit, Replacement, Archive & Deletion Integrity
- Implemented `inspectCvDeletionImpact` and `applyCvDeletion` in `src/shared/careerLifecycle.ts`:
  - Checks child tailored CVs, linked `interviewConfigs`, `materials`, `interviewSessions`, `liveInterviewSessions`, and running `LiveInterviewContextSnapshot`.
  - Blocks deletion when a CV is locked in an active Live Interview session or referenced by an active/paused Practice session.
  - Warns clearly when deleting the last usable CV.
  - **Never silently cascade-deletes** historical Practice or Live Interview sessions, and gives the user an explicit choice to **purge saved CV text snapshots** from past sessions (`cvSnapshotPurgedAt`) vs keep historical snapshots readable.
- Fixed `createInterviewConfig` in `src/shared/interview.ts` so a cleared `selectedCvVersionId: ""` after CV deletion stays `""` (instead of silently defaulting back to `"master"`), causing `validateInterviewConfigReady` to request re-selection cleanly.
- Original document removal (`requestRemoveOriginalDocument`) now shows a confirmation dialog listing derived CV drafts that remain intact.

### Phase 7 — Backup, Complete Archive Restore & Granular Resets
- Enhanced `src/main/documents/careerArchive.ts` with shared `buildBackupSummaryAndConflicts`: reports `interviewConfigCount`, `practiceSessionCount`, `liveSessionCount`, `liveRecapCount`, and detects `conflictingCvIds` / `conflictingSessionIds` when restoring over an existing workspace.
- Verified v1 schema backup restoration migrates cleanly to v2 `MasterProfile`, and missing original binaries reconcile honestly (`binaryPreserved: false` + warnings).
- Added scoped cleanup dialogs in `src/renderer/src/career/BackupSyncPanel.tsx`: **Clear Interview History** (`all` / `practice` / `live`), **Clear Career Memory** (`clearCareerMemoryOnly`), and **Reset Career & Documents** (which also clears active/pending UI interview state and unsaved CV draft in `ControlApp.tsx`). Verified `settings.reset()` never deletes Career CVs or interview history.

### Phase 9 — Coherent Unified Session History
- Upgraded `src/renderer/src/career/InterviewPrepWorkspace.tsx` with a unified **Interview Session History** section (`All | Practice | Live` filter) displaying both Practice reports and Live Interview sessions/recaps with clear type distinctions, statuses, dynamic `resolveSessionCvLineageStatus` badges (`Matches current CV`, `CV updated since session`, `Source CV archived`, `Source CV deleted`, `Career Memory only`), snapshot-purge indicators, Live Recap/Transcript viewer dialog, `Continue segment`, and individual delete controls.
- Added `resolveSessionCvLineageStatus` and purged snapshot notices to `src/renderer/src/career/InterviewReportView.tsx`.

---

## 3. Application Close, Return & Crash Recovery Matrix

| Scenario | Behavior Before Close/Crash | Exit / Quit Hook | On Next App Startup | User Return Experience (`StartupRecoveryBanner.tsx`) |
| --- | --- | --- | --- | --- |
| **Active Live Interview** | `LiveInterviewSessionRecord` persisted (`status: "active"`) in `career-profile.json` | `beforeunload` ends live audio pipeline; `app.on("will-quit")` runs `recoverActiveSessionsInStore()` synchronously | Startup `recoverActiveSessionsInStore()` ensures any crash-left `"active"` record becomes `"interrupted"` atomically (`interruptedAt`) | Calm single banner lists Interrupted Live Interview with **Continue segment** (re-opens setup + consent/audio gate, zero auto-audio), **Review**, and **Discard** |
| **Active Interview Practice** | Incremental state saved on every question/answer/evaluation turn | `app.on("will-quit")` marks `"active"` Practice session as `"interrupted"` | Startup `recoverActiveSessionsInStore()` transitions any crash-left `"active"` Practice session to `"interrupted"` | Listed distinctly alongside any interrupted Live session with **Resume Practice** (resumes cleanly without duplicate opening question) and **Discard** |
| **Paused Practice or Live** | Persisted with `status: "paused"` | Remains `"paused"` safely | Preserved without duplication or audio auto-start | Surfaced cleanly in Startup Recovery Banner and Unified Session History |
| **Unsaved CV Studio Markdown edits** | Debounced draft saved in `localStorage` (`eave:unsaved-cv-draft:v1`); `beforeunload` warns on close | Saved local draft persists across window close/crash | `StartupRecoveryBanner` & `CareerWorkspace` compare `savedAt >= draft.updatedAt` | Banner offers **Open CV Studio** or **Discard**; CV Studio offers inline **Restore draft** / **Discard** without creating duplicate versions |
| **Clean completed / empty workspace** | All sessions `"completed"` or none started; no dirty CV buffer | No interrupted state | `buildStartupRecoveryItems` returns `[]` | Zero recovery banners shown |

---

## 4. Verification Results

All checks ran after the final application code edit:

1. **TypeScript check (`npm run typecheck`):** Passed (`tsc --noEmit -p tsconfig.node.json` + `tsc --noEmit -p tsconfig.web.json`, 0 errors).
2. **ESLint (`npm run lint`):** Passed (0 errors).
3. **Production build (`npm run build`):** Passed (`out/main/index.js`, `out/preload/index.js`, renderer bundles built cleanly).
4. **Unit & Lifecycle Matrix Tests (`npm test`):** **122 / 122 passing** (0 failures, 0 skipped), including `tests/lifecycleMatrix.test.ts` covering Phases 2–7, crash/quit recovery, multi-session disambiguation, CV deletion impact/purge, archive round-trip, conflict detection, v1 restore, and scoped resets.
5. **Real Headless Electron E2E Verification (`xvfb-run -a`):**
   - `verify-complete-lifecycle.mjs` (two-launch real close → restart recovery test): **Passed (`COMPLETE_LIFECYCLE_E2E_PASSED`)** — verified multi-CV explicit choice, live session lock & `will-quit` `"interrupted"` persistence, startup recovery banner with crashed Practice + interrupted Live disambiguated and `Start listening` inactive, CV deletion impact counts + snapshot purge preserving historical sessions with `"Source CV deleted"` and `(snapshot purged)`, and `settings.reset()` preserving Career data & interview history.
   - `verify-live-interview-context.mjs`: **Passed (`LIVE_INTERVIEW_E2E_PASSED`)**.
   - `verify-interview-mode.mjs`: **Passed (`PASS verify-interview-mode: completed full UI lifecycle across 6 LLM calls with 0 page errors.`)**.
   - `verify-consolidation.mjs`: **Passed (`SETTINGS_CONSOLIDATION_E2E_PASSED`)**.
   - `verify-cv-studio-preview.mjs`: **Passed (`CV_STUDIO_PREVIEW_E2E_PASSED`)**.
6. **Repository hygiene (`git diff --check` & `git status --short`):** Exit 0, zero whitespace issues, all changes unstaged on `main`.

---

## 5. Manual Checklist for User Review

- [ ] Upload a first CV in **Career → CV Studio** and confirm it shows the **"Imported CV awaiting review"** banner until **Mark as Reviewed** or Save.
- [ ] Upload a second CV and confirm the modal defaults to **Save as new separate CV** rather than overwriting Master CV.
- [ ] Rename and duplicate a CV version, then verify **Live Interview Setup** prompts explicitly when 2+ usable CVs exist without a linked config.
- [ ] Start a Live Interview with **Save recap & rolling summary**, ask a question or lock context, quit the app completely, relaunch, and verify the calm recovery banner appears with **audio stopped** and **Continue segment** / **Discard** options.
- [ ] Delete a CV referenced by historical sessions, test purging snapshots, and confirm sessions remain in **Interview prep → Interview Session History** with the **Source CV deleted** badge.
