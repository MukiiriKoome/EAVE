# Eave Career Durability, Real Document Verification & Cross-System Reliability Report

**Branch:** `main`  
**Status:** Verified — all TypeScript, ESLint, Vite/Electron build, 128 unit/integration tests, and all 7 headless Xvfb Electron E2E suites passing (0 git commits/pushes performed; all prior uncommitted work preserved).

---

## 1. Executive Summary

This hardening pass independently audited and resolved the remaining durability, real-document parsing, save-contract consistency, and crash-recovery gaps across Eave's Career Studio, CV Import, Interview Prep, Practice Mode, and Live Interview flows:

1. **Crash-Safe Persistence & Disk Recovery (`career-recovery.json` + `.staging/`)**
   - `persistCareerProfile` in [src/main/careerStore.ts](src/main/careerStore.ts) now flushes writes with `openSync` + `writeFileSync` + `fsyncSync` (safely tolerating `ENOSYS`/`EINVAL`/`EROFS`) + `closeSync` before `renameSync`.
   - New [src/main/careerRecoveryStore.ts](src/main/careerRecoveryStore.ts) stores unsaved CV Markdown edits and pending CV import state in `<userData>/career/career-recovery.json` with the same atomic `fsyncSync` write pattern, corrupt-JSON degradation, and 7-day import expiry—eliminating data loss caused by Chromium's lazy `localStorage` LevelDB WAL flushing on abrupt `SIGKILL`.
   - Original CV staging in [src/main/documents/originalDocuments.ts](src/main/documents/originalDocuments.ts) moved from an in-memory-only `Map` to disk-backed `<userData>/career/staging/` (`<stagingId>.bin` + `.json`), validated by strict `stg-[a-zA-Z0-9._-]+$` identifiers and cleaned up on commit, discard, clear, or Career reset/backup restore.
   - `StartupRecoveryBanner` ([src/renderer/src/control/StartupRecoveryBanner.tsx](src/renderer/src/control/StartupRecoveryBanner.tsx)) dynamically hydrates live `stagedFileAvailable` state and truthfully distinguishes **Resume review** (when staged bytes exist on disk and reload directly into extraction review via `documents:resume-staged-import`) vs. **Select file again** (when only metadata exists or the staged file is gone).
   - `CareerWorkspace` ([src/renderer/src/career/CareerWorkspace.tsx](src/renderer/src/career/CareerWorkspace.tsx)) flushes unsaved drafts after 150ms, on `beforeunload`, and on unmount, and adds a **Review diff** toggle (`<CareerDiffViewer>`) inside the recovered-draft notice.

2. **Real DOCX Parser Hardening (`docxParser.ts`)**
   - Fixed a critical table-normalization bug in [src/main/documents/docxParser.ts](src/main/documents/docxParser.ts) where row text normalized from `<w:tbl>` cells was re-wrapped in `<w:p><w:r><w:t>...</w:t></w:r></w:p>` without XML escaping—causing `<`, `>`, and `&` content (e.g., `p99 < 50ms at > 10k req/s`, `R&D`) to be misinterpreted as XML tags and stripped.
   - Added relationship parsing (`word/_rels/*.rels`) so external `<w:hyperlink r:id="...">` URLs and `mailto:` addresses in document bodies, tables, headers, and footers are preserved in extracted text when missing from visible run text.

3. **Transactional `saveCareer` Contracts, Duplicate Suppression & Race Guards**
   - [src/shared/career.ts](src/shared/career.ts) (`applyCareerImportPreview`) and [src/renderer/src/career/CvImportModal.tsx](src/renderer/src/career/CvImportModal.tsx) deduplicate `sourceDocuments` by `sha256` and `storedFileId` before prepending.
   - Fixed remaining `saveCareer` failure contracts and duplicate-submission races across:
     - [src/renderer/src/control/LiveInterviewSetupPanel.tsx](src/renderer/src/control/LiveInterviewSetupPanel.tsx) (`handleSaveCareerFromImport` returns `Promise<boolean>` with error toast on failure),
     - [src/renderer/src/career/CareerMemoryPanel.tsx](src/renderer/src/career/CareerMemoryPanel.tsx) (`handleReview` clears edit state only when `onSaveCareer` succeeds),
     - [src/renderer/src/career/InterviewPrepWorkspace.tsx](src/renderer/src/career/InterviewPrepWorkspace.tsx) (`handleSavePrep` selects the new pack only when `onSaveCareer` succeeds),
     - [src/renderer/src/career/EditCVPanel.tsx](src/renderer/src/career/EditCVPanel.tsx) (added `saving` prop + `savingRef` + `localSaving` lock and disabled Save/Cancel controls while saving; stays open on `false`),
     - [src/renderer/src/control/LivePanel.tsx](src/renderer/src/control/LivePanel.tsx) (`proposingInsightRef` guard around both `"Propose career insight"` actions), and
     - [src/renderer/src/lib/interviewSessionController.ts](src/renderer/src/lib/interviewSessionController.ts) (`resumeActiveInterview` guarded with `st.interviewBusy`).

---

## 2. Files Added & Modified in This Hardening Pass

| Scope | File | Summary of Changes |
|---|---|---|
| Shared Types & Validation | [src/shared/career.ts](src/shared/career.ts) | Deduplicate `sourceDocuments` by `sha256` / `storedFileId` in `applyCareerImportPreview` |
| Shared Lifecycle Types | [src/shared/careerLifecycle.ts](src/shared/careerLifecycle.ts) | Export canonical `PendingCvImportState` and `CareerRecoveryState` |
| IPC Contracts | [src/shared/ipc.ts](src/shared/ipc.ts), [src/shared/api.ts](src/shared/api.ts), [src/shared/ipcValidation.ts](src/shared/ipcValidation.ts), [src/preload/index.ts](src/preload/index.ts) | Add `documents:resume-staged-import`, `career:get-recovery`, `career:save-unsaved-draft`, `career:clear-unsaved-draft`, `career:save-pending-import`, `career:clear-pending-import` with strict schema & secret checks |
| Main Persistence & Recovery | [src/main/careerStore.ts](src/main/careerStore.ts), [src/main/careerRecoveryStore.ts](src/main/careerRecoveryStore.ts), [src/main/ipc.ts](src/main/ipc.ts) | `fsyncSync` atomic persistence, `career-recovery.json` store, IPC handlers, recovery cleanup on reset/restore |
| Document Staging & Parsing | [src/main/documents/originalDocuments.ts](src/main/documents/originalDocuments.ts), [src/main/documents/docxParser.ts](src/main/documents/docxParser.ts) | Disk-backed `.staging/` (`fsyncSync`, 7-day TTL, traversal guard), DOCX XML table escaping (`escapeXmlText`), `.rels` hyperlink extraction |
| Renderer Recovery & UI Contracts | [src/renderer/src/career/unsavedCvDraft.ts](src/renderer/src/career/unsavedCvDraft.ts), [src/renderer/src/career/CareerWorkspace.tsx](src/renderer/src/career/CareerWorkspace.tsx), [src/renderer/src/career/CvImportModal.tsx](src/renderer/src/career/CvImportModal.tsx), [src/renderer/src/career/CvAiImport.tsx](src/renderer/src/career/CvAiImport.tsx), [src/renderer/src/control/StartupRecoveryBanner.tsx](src/renderer/src/control/StartupRecoveryBanner.tsx), [src/renderer/src/control/ControlApp.tsx](src/renderer/src/control/ControlApp.tsx) | Durable recovery reads/writes, **Review diff** viewer, **Resume review** vs. **Select file again**, `draftId` deep link, poor-quality `sourceDocuments` deduplication |
| Save Contracts & Concurrency Guards | [src/renderer/src/control/LiveInterviewSetupPanel.tsx](src/renderer/src/control/LiveInterviewSetupPanel.tsx), [src/renderer/src/career/CareerMemoryPanel.tsx](src/renderer/src/career/CareerMemoryPanel.tsx), [src/renderer/src/career/InterviewPrepWorkspace.tsx](src/renderer/src/career/InterviewPrepWorkspace.tsx), [src/renderer/src/career/EditCVPanel.tsx](src/renderer/src/career/EditCVPanel.tsx), [src/renderer/src/control/LivePanel.tsx](src/renderer/src/control/LivePanel.tsx), [src/renderer/src/lib/interviewSessionController.ts](src/renderer/src/lib/interviewSessionController.ts) | Boolean failure propagation, preserved state on write error, `savingRef` / `proposingInsightRef` / `interviewBusy` race protection |
| Automated Tests & Report | [tests/careerDurabilityAndDocuments.test.ts](tests/careerDurabilityAndDocuments.test.ts), [tests/core.test.ts](tests/core.test.ts), [docs/research/career-durability-and-real-document-verification-report.md](docs/research/career-durability-and-real-document-verification-report.md) | 12 real binary PDF/DOCX fixtures, durable recovery/staging unit tests, lineage/resume tests, and this report |

---

## 3. Verification Evidence & Honest Separation of Coverage

All checks below ran cleanly **after the final edits**, using isolated temporary `--user-data-dir` directories without touching `~/.config/keet`.

### 3.1 Automated Unit & Integration Tests (`npm test`)

- **Command:** `npm run typecheck && npm run lint && npm test`
- **Outcome:** **128 / 128 tests passed**, 0 failed, 0 skipped (`typecheck:node` exit 0, `typecheck:web` exit 0, `eslint .` 0 errors / 0 warnings).
- **12 Real Programmatic Binary PDF & DOCX Fixtures (`tests/careerDurabilityAndDocuments.test.ts`):**
  1. Valid single-page PDF 1.4 (`xref`/`%%EOF`) -> `extractResumeDocument` -> `parseResumeText` -> `assessCvExtractionQuality` -> `applyCareerImportPreview` -> `exportResumeToAtsBodyHtml`: extracted cleanly and exported valid ATS HTML.
  2. Multi-page FlateDecode PDF 1.4 (`pageCount === 2`): preserved experience and skills across both pages.
  3. Two-column positioned PDF 1.4: retained section identity and core skills without scrambling.
  4. Escaped punctuation & operators in PDF 1.4 (`(Staff)`, `< 40ms`, `> 12k TPS`): preserved accurately.
  5. Encrypted `/Encrypt` PDF: rejected cleanly with `errorCode === "encrypted-pdf"`.
  6. Image-only scanned PDF (`Do` image operator, zero text): flagged `no-extractable-text` and `isLikelyScanned: true`.
  7. Malformed PDF stream: rejected cleanly with `errorCode === "malformed-file"` / `"no-extractable-text"`.
  8. Oversized document (> 10 MB `MAX_CV_FILE_BYTES`): rejected with `errorCode === "file-too-large"`.
  9. Valid OOXML DOCX (headers, styled headings, bullets, footers): preserved all sections.
  10. OOXML DOCX `<w:tbl>` containing `R&D`, `< 50ms`, `> 10k req/s`: preserved all cells and `<` / `>` / `&` characters after Stage 3 fix.
  11. OOXML DOCX with `word/_rels/document.xml.rels` and `word/_rels/header1.xml.rels` external `<w:hyperlink>` targets (`https://...` and `mailto:...`): resolved and preserved URLs/emails in body, header, and table cells.
  12. Corrupt DOCX ZIP missing `word/document.xml`: rejected cleanly with `errorCode === "malformed-file"`.
- **Durability & Lineage Unit Assertions:** verified `careerRecoveryStore` atomic persistence, mismatched `draftId` guard, disk `.staging/` survival across simulated restart (`setOriginalDocumentsDirForTests`), path-traversal rejection on `stagingId`, `stagedFileAvailable` toggle on disk removal, corrupt `career-recovery.json` resilience, read-only directory `0o555` error throwing with intact prior data, `sourceDocuments` deduplication by `sha256`/`storedFileId`, and idempotent `resumeInterviewSessionInCareer`.

### 3.2 Headless Xvfb Electron E2E Verification (`xvfb-run -a`)

All **7 Electron E2E suites** ran against the compiled production bundle (`npm run build`) in isolated temporary `--user-data-dir` instances:

| Suite | Scope Verified | Result |
|---|---|---|
| `verify-durability-and-documents.mjs` *(new)* | Real binary DOCX `<w:tbl>` & `.rels` hyperlink IPC extraction; full UI PDF import + `originals/` commit + valid `%PDF-` preview bytes; abrupt `SIGKILL` recovery of unsaved Markdown (`career-recovery.json` + **Review diff** + **Restore draft**); abrupt `SIGKILL` mid-import -> **Resume review** -> complete save; missing staged binary -> truthful **Select file again**; `0o555` read-only Edit Sections failure keeps modal open & preserves edits | **PASSED** (`ALL_DURABILITY_AND_REAL_DOC_E2E_PASSED`, 0 `pageerror`s) |
| `verify-career-experience-matrix.mjs` | First-time onboarding, read-only `0o555` Markdown failure guard, duplicate CV/prep safeguards, version history & restore, Archive/Portable JSON backup & duplicate-free restore, updated unstaged import **Select file again** check | **PASSED** (`CAREER_EXPERIENCE_MATRIX_E2E_PASSED`) |
| `verify-complete-lifecycle.mjs` | End-to-end onboarding -> import -> tailored CVs -> Prep -> Practice -> Live -> deletion impact & lineage preservation | **PASSED** (`COMPLETE_LIFECYCLE_E2E_PASSED`) |
| `verify-live-interview-context.mjs` | Live Interview context locking, CV selection, external consent, reload & recovery | **PASSED** (`LIVE_INTERVIEW_E2E_PASSED`) |
| `verify-interview-mode.mjs` | Full Practice Mode UI & IPC lifecycle across simulated turns | **PASSED** (`0 page errors`) |
| `verify-consolidation.mjs` | Legacy v1 settings migration & consolidation into Career v2 store | **PASSED** (`SETTINGS_CONSOLIDATION_E2E_PASSED`) |
| `verify-cv-studio-preview.mjs` | Multi-CV selection persistence, hover vs. pinned preview isolation, Chromium PDF viewer bytes | **PASSED** (`CV_STUDIO_PREVIEW_E2E_PASSED`) |

### 3.3 Measured Linux Headless Idle Stats

Measured inside `verify-durability-and-documents.mjs` after settling 1.5s in Career Studio and sampling `/proc/<pid>/stat` delta over a 2.0s idle window across the Electron process tree:
- **Process count:** `7` processes (main, GPU/zygote, renderer, helpers)
- **Idle CPU (2s `/proc` delta window):** `0.5%`
- **Total resident set size (RSS):** `780.3 MB`

### 3.4 Remaining Manual Desktop Checks (Not Executable in Headless Linux)

- Interactive native OS file dialog selection (`dialog.showOpenDialog` UX outside Playwright mock) on Linux/macOS/Windows desktop sessions.
- Live microphone + system audio loop capture during an external audio call alongside the translucent HUD overlay on physical desktop displays.
- Third-party word-processor exports (e.g., LibreOffice/Word/Acrobat PDF exports with unusual custom font encodings) and visual dark/light contrast spot-checking in the native desktop compositor.
