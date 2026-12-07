# EAVE — Career Experience Polish, Simplification & Reliability Implementation Report

**Date:** 2026-12-06  
**Branch:** `main` (all uncommitted changes preserved; nothing staged, committed, or pushed)  
**Companion Audit Report:** [career-experience-streamlining-audit.md](file:///home/starnex/Documents/keet/docs/research/career-experience-streamlining-audit.md)

---

## 1. What Was Wrong

Phase A read-only inspection identified 12 verified usability, data-integrity, and visual/performance gaps (documented with line numbers and reproduction steps in [career-experience-streamlining-audit.md](file:///home/starnex/Documents/keet/docs/research/career-experience-streamlining-audit.md)):

1. **`saveCareer` swallowed persistence errors** (`Promise<void>`), causing callers in `CareerWorkspace.tsx`, `EditCVPanel.tsx`, `CvImportModal.tsx`, `CvAiImport.tsx`, `CreateVersionPanel.tsx`, `ImproveWithAIPanel.tsx`, `SyncFromMasterModal.tsx`, and `BackupSyncPanel.tsx` to clear dirty flags, delete local unsaved drafts, switch documents, or close modals even if writing to disk failed, and lacked an in-flight guard against double-click duplicate saves.
2. **Inconsistent multi-CV default in Interview Prep:** `InterviewPrepWorkspace.tsx` silently defaulted to Master CV even when 2+ usable CVs existed, contradicting `LiveInterviewSetupPanel.tsx`.
3. **Inaccessible Version History:** `changeHistory` snapshots were saved on every CV edit but never surfaced anywhere in active `CareerWorkspace.tsx`.
4. **Active CV selection reset on navigation/restart:** Switching tabs or restarting Electron reset CV Studio selection to Master CV.
5. **Hidden overlay compositing & duplicate CSS motion rules:** `OverlayApp.tsx` applied `backdrop-blur-xl` and pulsing dot styles even while the transparent overlay window was hidden (`document.visibilityState !== "visible"`), and `index.css` declared `.animate-caret` / `eave-caret-blink` / `prefers-reduced-motion` twice.
6. **Hardcoded `"Kenya"` fallbacks & internal jargon:** `CreateVersionPanel.tsx` and `ImproveWithAIPanel.tsx` defaulted empty `targetCountry` to `"Kenya"`, omitted `saving` lock props and `reviewStatus: "unreviewed"` on newly AI-generated drafts, and exposed developer labels (`SKILL.md`, `bundled spec`, `canonical`, `career-profile.json`, `SHA-256`, `.bak`, `ID overlap detected`, `snapshot purged`, `immutable snapshot`).
7. **Crowded CV Studio toolbar & duplicate resets:** CV Studio showed 9+ buttons simultaneously, `CareerMemoryPanel.tsx` duplicated the Career Reset button/dialog already present in `BackupSyncPanel.tsx`, Unified Session History lacked search and a Practice-vs-Live summary, and `StartupRecoveryBanner.tsx` lacked explicit `"saved vs not saved (audio)"` clarity and interrupted CV import tracking.

---

## 2. What Was Already Working Well

The underlying Career & Session architecture was preserved intact:

- Read-only binary preservation of uploaded PDF/DOCX/TXT originals alongside editable Master & tailored drafts.
- Strict separation between verified Career Memory records (`user-confirmed` / `user-estimate`) and unapproved `ai-suggested` or `poor`-extraction items.
- Live Interview context snapshotting (`LiveInterviewContextSnapshot`) isolating active sessions from mid-call CV edits and preventing auto-audio restart on recovery.
- Atomic write-and-backup persistence (`career-profile.json` + `.bak`) isolated cleanly from `settings.json` / API keys.
- Verified ZIP archive inspection/restore (`manifest.json` SHA-256 checksums, path-traversal blocking, and secret scanning).

---

## 3. What Was Simplified

- **CV Studio Toolbar (`CareerWorkspace.tsx`):** Grouped secondary document actions (`Version history (N)`, `Duplicate`, `Rename`, `Archive`, `Delete`) inside an accessible `More` menu (`role="menu"` / `aria-label="More CV actions"`), leaving primary actions (`Preview | Markdown`, `Edit sections`, `Import CV`, `Sync from Master`, `Improve`, `Export`, `New version`) clean and uncrowded.
- **First-Time Onboarding (`CareerWorkspace.tsx`):** Added a concise 3-card empty-state orientation explaining Master CV & preserved originals, tailored versions, and Interview Practice vs Live Help without cluttering populated workspaces.
- **Interview Prep vs Live Clarity & Session History Search (`InterviewPrepWorkspace.tsx`):** Added a 1-line summary contrasting simulated `Interview Practice` vs real-call `Live Interview`, added a search input (`Search by role, company, or CV…`) with `All | Practice | Live` filters and `Clear search`, and flagged when a linked prep pack's source CV was modified or removed.
- **Deduplicated Destructive Resets (`CareerMemoryPanel.tsx`):** Removed the duplicate `"Reset All Career Data"` button and dialog from Career Memory, keeping scoped cleanup (`Clear Interview History`, `Clear Career Memory`, `Reset Career & Documents`) unified in `Backup & sync`.
- **Plain-English Copy Across Modals & Panels:** Replaced developer/storage jargon across `CareerWorkspace.tsx`, `CvImportModal.tsx`, `ImproveWithAIPanel.tsx`, `BackupSyncPanel.tsx`, `careerArchive.ts`, `LiveInterviewSetupPanel.tsx`, `InterviewReportView.tsx`, and `StartupRecoveryBanner.tsx`.

---

## 4. What Was Fixed

1. **Transactional `saveCareer` Error & Double-Click Protection (`CareerWorkspace.tsx` & Modals):**
   - `saveCareer` now returns `Promise<boolean>` with a synchronous `savingRef` guard to prevent overlapping mutations from double-clicks.
   - All callers (`handleSaveMarkdown`, `handleEditCVSave`, `handleCreateVersionSave`, `handleArchiveDraft`, `handleRestoreDraft`, `handleDuplicateDraft`, `handleConfirmRename`, `handleConfirmDeleteCv`, `handleApplyStagedProposalToSelected`, `handleSaveStagedProposalAsNew`, `handleRemoveOriginalDocument`, `alwaysAllow`, `pendingSwitchTarget` `"Save & switch"`, `CvImportModal`, `CvAiImport`, `CreateVersionPanel`, `ImproveWithAIPanel`, `SyncFromMasterModal`, `BackupSyncPanel`) keep dirty state, unsaved drafts, and open modals intact when a save fails.
   - `BackupSyncPanel.handleConfirmRestore` and `CvImportModal.handleApplyLocal` also enforce synchronous ref guards against rapid double-clicks.
2. **CV Version History Viewer & Restore (`CareerWorkspace.tsx`, `ui.tsx`):**
   - Added a spacious `Version history` dialog (`Dialog` with `widthClass="max-w-4xl"`) displaying `changeHistory` snapshots newest-first, `Preview` vs `Compare with current` diff view, and non-destructive `Restore this version` (which records the displaced version in history first and clears unsaved local draft markers upon save success).
3. **Persistent Selected CV (`unsavedCvDraft.ts`, `CareerWorkspace.tsx`):**
   - Persisted the selected CV target (`SELECTED_CV_VERSION_STORAGE_KEY`) in `localStorage` across tab navigation and Electron restarts, automatically validating against non-archived `tailoredDrafts` and falling back cleanly to Master CV if deleted/archived.
   - Resetting Career in `ControlApp.tsx` clears `unsavedCvDraft`, `pendingCvImport`, and `selectedCvVersionId`.
4. **Honest Multi-CV Selection in Interview Prep (`InterviewPrepWorkspace.tsx`):**
   - Reused `resolveDefaultCvSelection` when 2+ non-empty CVs exist so Interview Prep requires explicit CV selection (unless launched from CV Studio via `Practise in Interview Prep` or a linked config) without breaking empty/single-CV first-time startup.
5. **Interrupted CV Import Recovery & Explicit Saved/Audio Notice (`unsavedCvDraft.ts`, `CvImportModal.tsx`, `CvAiImport.tsx`, `StartupRecoveryBanner.tsx`, `LivePanel.tsx`, `ControlApp.tsx`):**
   - Tracked in-progress mid-review imports in `PENDING_CV_IMPORT_STORAGE_KEY` and surfaced `Interrupted CV import` with `Retry import` and `Discard` in `StartupRecoveryBanner.tsx`, alongside an explicit notice stating that live microphone and call audio are never recorded or restored.
6. **Hidden Overlay & Reduced-Motion Polish (`OverlayApp.tsx`, `index.css`):**
   - Gated `OverlayApp` `backdrop-blur-xl` and pulsing dot state on `document.visibilityState === "visible"` and deduplicated `.animate-caret` / `prefers-reduced-motion` rules in `index.css`.

---

## 5. What Was Deliberately Left Unchanged

- Legacy `ApplicationsWorkspace.tsx` / `JobMatchWorkspace.tsx` placeholders for `"Kenya"` (neither component is mounted inside active `CareerWorkspace.tsx`).
- Core prompt assembly / budget reservation / STT & LLM streaming engines (`src/main/llm/*`, `src/main/interviewEngine.ts`) which were not defective and remain covered by existing regression tests.
- Primary local file names on disk (`career-profile.json`, `career/originals/`, `.bak`) to preserve full backward compatibility with existing user profiles and archive bundles.

---

## 6. Key Architectural & Product Decisions

- **Preserving `verify-interview-mode` 0/1-CV Quick Start:** Applying `resolveDefaultCvSelection` strictly when `usableCount >= 2` ensures users with multiple CVs must choose explicitly, while brand-new users with 0–1 CVs are not blocked from running a quick Practice interview.
- **Client-side `localStorage` for UI Continuity (`selected-cv`, `pending-cv-import`, `unsaved-cv-draft`):** Keeping transient UI selection and interrupted-import state in renderer `localStorage` avoids altering the validated `MasterProfile` disk schema while maintaining strict separation from Career Archives and Settings. Note: because Chromium flushes `localStorage` lazily on background timers, abrupt OS crashes (`SIGKILL`) may drop uncommitted `localStorage` writes made seconds earlier, whereas clean closes flush them deterministically.

---

## 7. Files Modified or Added in This Polish Effort

- **Docs:**
  - [career-experience-streamlining-audit.md](file:///home/starnex/Documents/keet/docs/research/career-experience-streamlining-audit.md)
  - [career-experience-streamlining-implementation-report.md](file:///home/starnex/Documents/keet/docs/research/career-experience-streamlining-implementation-report.md)
- **Main Process:**
  - [careerArchive.ts](file:///home/starnex/Documents/keet/src/main/documents/careerArchive.ts)
- **Renderer / Career & Control UI:**
  - [unsavedCvDraft.ts](file:///home/starnex/Documents/keet/src/renderer/src/career/unsavedCvDraft.ts)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx)
  - [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx)
  - [InterviewReportView.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewReportView.tsx)
  - [CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx)
  - [CvAiImport.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvAiImport.tsx)
  - [CreateVersionPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CreateVersionPanel.tsx)
  - [ImproveWithAIPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/ImproveWithAIPanel.tsx)
  - [EditCVPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/EditCVPanel.tsx)
  - [SyncFromMasterModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/SyncFromMasterModal.tsx)
  - [CareerMemoryPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerMemoryPanel.tsx)
  - [BackupSyncPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx)
  - [StartupRecoveryBanner.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/StartupRecoveryBanner.tsx)
  - [LiveInterviewSetupPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LiveInterviewSetupPanel.tsx)
  - [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx)
  - [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx)
  - [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx)
  - [ui.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx)
  - [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css)
- **Automated Tests & E2E Verification Scripts:**
  - [careerExperiencePolish.test.ts](file:///home/starnex/Documents/keet/tests/careerExperiencePolish.test.ts) (registered in [core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts))
  - Scratch E2E scripts in `/home/starnex/.gemini/antigravity/brain/6f10510b-f510-4cc6-af31-5535a85302b2/scratch/`: `verify-career-experience-matrix.mjs` (new) and `verify-complete-lifecycle.mjs` (updated for `More CV actions` menu & updated copy).

---

## 8. Tests Added

1. **[careerExperiencePolish.test.ts](file:///home/starnex/Documents/keet/tests/careerExperiencePolish.test.ts)** (3 comprehensive `node:test` suites):
   - **11-pattern Synthetic CV Matrix:** Tests `parseResumeText` + `assessCvExtractionQuality` across clean single-column, multipage with repeated page headers, multi-column interleaved skills, nested bullets & certifications, ligature/symbol noise, scanned minimal PDF (`poor`), broken `\uFFFD` encoding (`poor`), duplicate section headings, undated experience roles, out-of-order sections, and full email/phone/GitHub/LinkedIn links.
   - **Version History & Multi-CV Selection:** Tests non-destructive `changeHistory` append/restore and `resolveDefaultCvSelection` across 0, 1, and 2+ usable CVs.
   - **Backup/Archive & Deletion Invariants:** Tests `buildCompleteCareerArchive`, `inspectAndStageCareerBackup`, and `commitStagedBackupRestore` across empty restore, conflict warning + idempotent existing restore, corrupt `.zip`, unsupported `schemaVersion`, plus `applyCvDeletion`, `clearCareerMemoryOnly`, and `clearInterviewHistory`.
2. **`verify-career-experience-matrix.mjs`** (4-launch Playwright Electron E2E verification with isolated temp `--user-data-dir` under `xvfb-run -a`):
   - Launch 1: Empty-workspace onboarding cards, Markdown write + simulated real read-only `userDataDir` (`EACCES`) save failure preserving `Unsaved Markdown edits`, retry save, Version History diff + restore, Duplicate & Rename via `More CV actions`, selected CV retained on navigation, explicit multi-CV choice enforced in Live Setup & Interview Prep.
   - Launch 2: Selected tailored CV persists across Electron restart, Unified Session History search + empty-match clear, Live context lock persisted to disk, forced `SIGKILL` crash simulation.
   - Launch 3: `StartupRecoveryBanner` after `SIGKILL` shows explicit saved-vs-not-saved audio notice, `Interrupted Live Interview`, idle `Start listening` button; `Backup & sync` Career Reset preserves Settings/API keys, rejects corrupt archive, restores into empty workspace, warns on matching records + avoids duplicates on re-restore; sets interrupted import state before clean quit.
   - Launch 4: `Interrupted CV import` recovery notice opens `Import CV / Resume` dialog on `Retry import`, zero `pageerror` exceptions.

---

## 9. Exact Verification Results

All checks below ran cleanly after the final source code edit (without modifying or accessing `~/.config/keet`):

| Check | Command | Observed Result |
|---|---|---|
| TypeScript check | `npm run typecheck` (`node` + `web`) | **PASS** (0 errors) |
| ESLint | `npm run lint` | **PASS** (0 errors) |
| Production bundle | `npm run build` | **PASS** (main + preload + renderer built cleanly) |
| Unit & integration suite | `npm test` | **PASS** (`125 / 125` passing in `out/core.test.mjs`) |
| Career polish E2E matrix | `xvfb-run -a node .../scratch/verify-career-experience-matrix.mjs` | **PASS** (`CAREER_EXPERIENCE_MATRIX_E2E_PASSED`, 0 `pageerror`s) |
| Lifecycle E2E regression | `xvfb-run -a node .../scratch/verify-complete-lifecycle.mjs` | **PASS** (`COMPLETE_LIFECYCLE_E2E_PASSED`) |
| Live context E2E regression | `xvfb-run -a node .../scratch/verify-live-interview-context.mjs` | **PASS** (`LIVE_INTERVIEW_E2E_PASSED`) |
| Interview practice E2E | `xvfb-run -a node .../scratch/verify-interview-mode.mjs` | **PASS** (`6 LLM calls`, 0 page errors) |
| Settings consolidation E2E | `xvfb-run -a node .../scratch/verify-consolidation.mjs` | **PASS** (`SETTINGS_CONSOLIDATION_E2E_PASSED`) |
| CV Studio preview E2E | `xvfb-run -a node .../scratch/verify-cv-studio-preview.mjs` | **PASS** (`CV_STUDIO_PREVIEW_E2E_PASSED`) |
| Diff hygiene | `git diff --check` | **PASS** (exit code 0) |

---

## 10. Remaining Limitations

1. **AI Provider Latency/Quality & Live Audio Capture:** E2E tests used mocked/local Ollama responses and simulated manual Live context rather than live external LLM providers or real ALSA/PipeWire microphone + system monitor streams.
2. **Renderer `localStorage` Flushing Under Hard Crash:** Transient browser `localStorage` keys (`selected-cv`, `pending-cv-import`) depend on Chromium's background flush unless closed cleanly, whereas all Career records (`career-profile.json`) flush synchronously on write.
3. **Unmounted Legacy Panels:** Older `ApplicationsWorkspace.tsx` / `JobMatchWorkspace.tsx` files remain untouched on disk and still contain legacy defaults.

---

## 11. Recommended Manual User Tests

1. **Live Call Audio & Real Provider Flow:** Run an actual live call using microphone + system audio monitor with your real profile, lock a tailored CV, stop/restart the app, and confirm recap & transcript retention behavior.
2. **Real-World PDF & DOCX Rendering:** Import multi-page and multi-column real PDF/DOCX CVs via **Import CV** (`Local extract` & `AI-assisted`), verify inline PDF preview, test `Version history` restore, and export ATS PDF/HTML.
3. **Linux Desktop Idle CPU Check:** Observe `top` / system monitor in your live `electron-vite` desktop session while the floating overlay is hidden to verify whether renderer/GPU idle CPU improved as expected (not measured quantitatively under headless Xvfb).

---

## 12. Unresolved Product Decisions

- **None blocking release.** Note: the **Export Complete Archive (`.zip`)** flow works via IPC and unit tests, while its native OS Save dialog in Playwright headless mode cannot be clicked interactively without mocking `dialog.showSaveDialog`; manual desktop spot-check of native file save/open dialogs is recommended.
