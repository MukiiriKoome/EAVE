# Eave — CV Management Simplification, Replacement & Deletion Reliability Report

## 1. Root Cause Analysis: Why Master CV Deletion Appeared Broken

Deleting the Master CV appeared broken because persistence deletion succeeded (`applyCvDeletion` removed the `kind === "master"` draft from `career.cvDrafts` and saved `career-profile.json`), while three overlapping fallback layers in the renderer and validation helpers reconstructed or displayed a phantom Master CV whenever `masterDraft === null`:

1. **Silent Career-Memory reconstruction in CV Studio (`src/renderer/src/career/CareerWorkspace.tsx`):**
   - `masterMd()` fell back to `composeMasterResumeMarkdown(career)` whenever `masterDraft` was `null`.
   - Deleting Master CV intentionally preserves Career Memory (`experience`, `skills`, `identity`), so the instant `masterDraft` became `null`, `activeCvMarkdown` synthesized a replacement preview from Career Memory.
2. **Unconditional sidebar slot and fallback preview (`src/renderer/src/career/CareerWorkspace.tsx`):**
   - The sidebar always rendered a clickable `"Master CV"` item even when `masterDraft === null`, displaying `career.updatedAt` as its timestamp.
   - `<CVRenderer>` fell back to `masterProfile={masterProfile}` whenever `masterDraft` was absent, and the welcome empty state was suppressed unless `sourceDocuments`, `experience`, and `skills` were all empty.
3. **Post-deletion selection & `"master"` alias fallbacks (`src/renderer/src/career/CareerWorkspace.tsx`, `src/renderer/src/career/InterviewPrepWorkspace.tsx`, `src/shared/interview.ts`, `src/shared/careerLifecycle.ts`, `src/renderer/src/control/InterviewRoomPanes.tsx`):**
   - `handleConfirmDeleteCv` did not fall back to surviving tailored CVs when Master CV was deleted, nor did it clear active Markdown draft buffers (`markdownDraft`) or `"master"` aliases in `sessionContext` / `pendingContinueLiveSession`.
   - `InterviewPrepWorkspace` unconditionally prepended a synthetic `"Master CV"` option built via `composeMasterResumeMarkdown(career)` even with zero CVs.
   - `validateInterviewConfigReady` skipped validating `career` when `selectedCvVersionId === "master"`, and failed to reject deleted tailored CV IDs when other active CVs existed.
   - `applyCvDeletion` and `inspectCvDeletionImpact` checked `draft.id` but missed configs/sessions storing the literal `"master"` identifier.

## 2. Changes Implemented Across the CV Lifecycle

### Canonical Lifecycle Helpers (`src/shared/careerLifecycle.ts`, `src/shared/interview.ts`)
- **`applyCvDeletion` & `inspectCvDeletionImpact`:** Now match both `draft.id` and literal `"master"` when deleting or inspecting a Master CV, clear linked `interviewConfigs`, mark historical `interviewSessions` and `liveInterviewSessions` (`sourceCvDeletedAt` / `sourceCvDeletedName`, respecting the snapshot-purge toggle), and cleanly detach child tailored CVs (`sourceVersionId: undefined`) without deleting them.
- **First-class `replaceCvDraftContent`:** Updates an active Master or tailored CV draft in place while:
  - Preserving `id`, `kind`, `name`, `targetRole`, `company`, `jobDescription`, and `sourceVersionId`.
  - Guaranteeing the previous Markdown copy is saved in `changeHistory` before applying the replacement.
  - Rejecting empty, whitespace-only, or short (<40 non-whitespace chars) extracted replacements without modifying the existing CV.
  - Preserving uploaded original files in `career.sourceDocuments` (capped/deduped) without deleting earlier originals or altering past interview snapshots.
- **`archiveCvDraftWithSelection` & `restoreCvDraftCleanly`:** Support archiving and restoring **both** Master CV and tailored CVs. When restoring an archived Master CV while another active Master CV exists, the existing active Master CV is automatically archived so ambiguous duplicate Master CVs never occur.
- **`selectFallbackCvAfterRemoval`:** Selects the next active Master CV, first active tailored CV, or `{ kind: "empty" }` after archival/deletion.
- **`validateInterviewConfigReady` & `buildInterviewBackgroundSnapshot` (`src/shared/interview.ts`):** Reject missing, archived, or deleted `"master"` and tailored CV references instead of silently falling back; support explicit `"none"` (`Continue without a CV`) opt-in when no CVs exist.

### First-Class Replacement & Import UX (`src/renderer/src/career/CvImportModal.tsx`, `src/renderer/src/career/CvAiImport.tsx`, `src/renderer/src/career/EmptyCvStateCard.tsx`)
- Added `replaceTargetDraft`, `initialTarget`, and `onCompleted` props to `CvImportModal` and `CvAiImport`.
- **Replace CV mode:** Opens with clear context (`Replace "<name>"`), blocks replacement when extraction quality is `poor`, preserves Version History and original binary/text files, offers optional non-destructive Career Memory merge when replacing Master CV (default on), and isolates tailored CV replacements so Master CV and Career Memory are never overwritten.
- **Add / Import mode:** Clearly distinguishes **Add as new separate CV**, **Set as Master CV** / **Replace Master CV**, and **Original & Memory only**, and auto-selects newly added or replaced CVs via `onCompleted`.

### Simplified CV Studio & Honest Master CV Deletion (`src/renderer/src/career/CareerWorkspace.tsx`)
- Removed silent `composeMasterResumeMarkdown` reconstruction in `masterMd()`, sidebar Master CV slot, and `<CVRenderer>`.
- When `masterDraft === null`, the sidebar shows a clear empty slot (`"No Master CV yet."` + **Add Master CV** + optional **Restore** if an archived Master CV exists).
- When zero active CVs exist, CV Studio renders `<EmptyCvStateCard>` with primary **Upload CV (PDF / DOCX / TXT)**, **Write Master CV**, optional explicit **Build from Career Memory** (when Career Memory has confirmed items), and **Restore Backup** / **Restore archived**.
- Promoted **Replace CV** to a top-level toolbar button (plus sidebar quick icon on Master CV and item inside `More ▾`), enabled **Archive** on Master CV, added **"Archive instead"** in the Delete CV confirmation dialog, auto-expanded the Archived section on archive with kind labels + **Restore** + permanent **Delete**, and clarified sidebar actions (**Add CV**, **Tailor CV**).
- Also fixed a JSX template interpolation bug caught during screenshot inspection (`Target: ${...}` in tailored CV subtitle).

## 3. Verification Summary

### Verified
- **Unit & Lifecycle Suite (`npm test` -> `146/146` passing):**
  - `tests/cvManagementAndGuidedSetup.test.ts` verified Master CV deletion with rich Career Memory & linked configs/sessions, tailored CV preservation, `replaceCvDraftContent` in-place replacement (Master and tailored) with history & empty-content rejection, Master CV archive/restore duplicate-prevention, and `validateInterviewConfigReady` / `buildInterviewBackgroundSnapshot` deletion/archive rejection.
  - Updated `tests/interviewMode.test.ts` fixtures where tests had previously relied on the unvalidated `"master"` bypass or mismatched generated draft IDs.
- **Build & Static Gates (`npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check`):** All exited `0` with 0 errors and 0 warnings.
- **UI/UX Design Audit (`impeccable detect --json`):** Returned `[]` (0 violations) across all 8 modified/created UI components.
- **Headless Electron E2E (`verify-cv-management-and-guided-setup.mjs` + visual screenshot inspection):**
  - Verified empty profile shows zero phantom Master CV, Replace CV modal (`Replace "Master CV"`) opens cleanly, Archiving Master CV moves it to Archived & Restore recovers it, Deleting Master CV immediately removes it from sidebar/preview even with Career Memory populated, tailored CV survives intact, and **across a full Electron process restart** using the same isolated `--user-data-dir`, Master CV remains deleted on disk and in UI.
  - Also re-ran and passed `verify-all-9-journeys.mjs`, `verify-interview-mode.mjs`, `verify-live-interview-context.mjs`, `verify-career-experience-matrix.mjs`, `verify-post-audit-remediation.mjs`, and `verify-durability-and-documents.mjs` (updating scratch E2E selectors for the new empty-state copy, `"Continue without a CV"` button, and 4-step Live Interview flow).

### Partially Verified / Scope Notes
- **Replace CV end-to-end file replacement in Electron E2E:** File-picker/replace logic, quality blocking, and `replaceCvDraftContent` persistence were verified via unit tests and Replace modal UI open/cancel in headless Electron; performing a full mocked `dialog.showOpenDialog` Replace CV apply + restart inside Electron E2E was not separately scripted beyond the existing PDF/DOCX import durability flow in `verify-durability-and-documents.mjs`.
- **AI-assisted replacement (`CvAiImport`):** Compiled and typechecked cleanly, not exercised live against an external AI API in headless tests.
