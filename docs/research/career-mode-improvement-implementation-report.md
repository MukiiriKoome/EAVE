# Eave Career Mode Deep Audit & Transformation — Implementation Report

**Date:** 2026-12-07
**Workspace:** `/home/starnex/Documents/keet`
**Companion Audit:** `docs/research/career-mode-deep-audit.md`

---

## 1. Executive Summary

This phase audited and transformed Eave's end-to-end Career experience across **CV Studio**, **Career Memory**, **Interview Prep**, **Interview Practice Room**, **Live Interview Conversations**, and **PDF Export/Import**.

The core bugs diagnosed in the audit were fixed at the architectural root:
1. **PDF `"margins must be less than or equal to pageSize"` crash** during CV PDF export (`src/main/ipc.ts`): Electron `webContents.printToPDF()` received `{ top: 20, bottom: 20, left: 20, right: 20 }` in **inches** against an A4 page (~8.27×11.69 in), throwing `margins must be less than or equal to pageSize`. Switched `printToPDF` to zero Electron margin overrides alongside `preferCSSPageSize: true` so the existing `@page { size: A4; margin: 18mm; }` CSS controls page margins reliably, added `try/finally` `pdfWindow.destroy()`, and replaced raw Electron error strings with actionable messages.
2. **Career Memory ranking & duplicate CV injection** (`src/shared/careerContext.ts`, `src/shared/interview.ts`, `src/shared/careerWorkflows.ts`):
   - `buildInterviewBackgroundSnapshot` and `createInterviewSessionFromConfig` now rank Career Memory records against Role Title, Company, Focus Areas, and Job Description instead of `"Master CV"`, with `excludeActiveCvExcerpt: true` so the 5,000-character CV snapshot is never duplicated inside `careerContextSnapshot`.
   - `buildCompactVerifiedProfileSummary` now enforces `isApprovedForAiSummary` (`includeInAiContext !== false && verification !== "ai-suggested"`) consistently across every structured profile array (`summaries`, `skills`, `experience`, `bullets`, `achievements`, `verifiedMetrics`, `education`, `certifications`, `projects`, `languages`).
   - Added `summarizeCareerMemoryReadiness` to expose live 5-state context readiness cleanly to the UI.
3. **UI, Hierarchy & Practice Room Redesign** guided by installed **Apple Human Interface Design** and **Impeccable** design skills (`impeccable detect --json` -> `[]`, 0 issues):
   - **Interview Practice Room (`InterviewRoomPanes.tsx`, `LivePanel.tsx`):** Added live 1-second elapsed timer (`tabular-nums`, freezes immediately on pause/interruption/completion), clear turn status (`Waiting for answer`, `Evaluating…`, `Paused`, `Interrupted`), left-rail **Progress | Dialogue** toggle with Focus Area → Main Questions → Nested Follow-ups + score badges, click-to-inspect any earlier Question/Answer/Feedback/`10/10 Example Answer (AI suggestion)` with `"Return to current question"`, clarification rendering right inside the Evaluator pane, and a comfortable multi-line `<textarea id="prompt-input">` (`Enter` submits, `Shift+Enter` adds newlines).
   - **CV Studio (`CareerWorkspace.tsx`, `CvImportModal.tsx`):** Simplified the document toolbar from 8 controls to 5 focused actions (`Preview | Markdown`, `Edit sections`, `Improve`, `Export`, `More`), moved `Import CV` & `New version` to the left sidebar rail, placed `Sync from Master` inside `More`, surfaced truthful `Save failed` and `Ready to use · Saved <date>` statuses, and added a 4-step import pipeline clarity strip (`1. File read → 2. Text extracted → 3. Quality check → 4. Original preserved on save`).
   - **Career Memory & Interview Prep (`CareerMemoryPanel.tsx`, `InterviewPrepWorkspace.tsx`):** Added top Context Readiness strips powered by `summarizeCareerMemoryReadiness`, plain-English descriptions, one-click **"Enable for Interviews"** directly inside Interview Prep when Interview Mode memory is off, and a **"Suggest focus areas from JD"** action to extract focus chips from a pasted job description.
   - **Live Interview Attribution (`LivePanel.tsx`):** Clarified Live Interview transcript speaker tags (`Interviewer`, `You · Mic`, `You · Typed`) while preserving Interview Practice isolation.

---

## 2. Design Skills Applied & Static Audit Results

Before modifying UI components, the installed **Apple Design** guidance and **Impeccable** craft skills were read and applied:
- `/home/starnex/.agents/skills/apple-design/SKILL.md` & HIG references (`design-principles.md`, `designing-for-macos.md`, `layout.md`, `typography.md`, `accessibility.md`, `color.md`, `generative-ai.md`)
- `/home/starnex/.claude/skills/impeccable/SKILL.md` (`craft-floor.md`, `operate.md`, `distill.md`) & `/home/starnex/Documents/keet/.agents/skills/web-design-guidelines/SKILL.md`

Executed static detector:
```bash
/home/starnex/.claude/skills/impeccable/scripts/impeccable detect --json \
  src/renderer/src/career/CareerWorkspace.tsx \
  src/renderer/src/career/CareerMemoryPanel.tsx \
  src/renderer/src/career/InterviewPrepWorkspace.tsx \
  src/renderer/src/career/CvImportModal.tsx \
  src/renderer/src/control/InterviewRoomPanes.tsx \
  src/renderer/src/control/LivePanel.tsx
```
- Initial finding: 1 warning in `src/renderer/src/career/CareerWorkspace.tsx` (`border-accent-on-rounded` + `transition-all` on tab buttons).
- Resolved and re-ran `impeccable detect --json`: **`[]` (0 findings, exit code 0)**.

---

## 3. Files Modified & Added During This Transformation

| File | Purpose of Changes |
| :--- | :--- |
| `src/main/ipc.ts` | Fixed `career:export-file` PDF `printToPDF` (`margins` zeroed, `preferCSSPageSize: true`), guaranteed `try/finally` window cleanup, clean user error messaging |
| `src/main/documents/extractDocument.ts` | Clean non-technical fallback error messages on unexpected PDF/DOCX/TXT extraction exceptions |
| `src/shared/careerContext.ts` | Added `excludeActiveCvExcerpt`, `CareerMemoryReadinessSummary`, and `summarizeCareerMemoryReadiness` (including `languages` pending-review count and defensive `sourceCvVersionId` string guard) |
| `src/shared/interview.ts` | Updated `buildInterviewBackgroundSnapshot` and `createInterviewSessionFromConfig` to pass Role/Company/FocusAreas/JD for Career Memory ranking and suppress duplicate CV excerpt |
| `src/shared/careerWorkflows.ts` | Enforced uniform `isApprovedForAiSummary` gating across all structured profile arrays in `buildCompactVerifiedProfileSummary` |
| `src/renderer/src/control/InterviewRoomPanes.tsx` | Added live `MM:SS / Nm` `tabular-nums` clock, `InterviewProgressRail` grouped by Focus Area + follow-ups, earlier Q+A inspection & `"Return to current question"`, and `Interviewer clarification` display |
| `src/renderer/src/control/LivePanel.tsx` | Added `Progress | Dialogue` toggle in Interview Mode left pane, multi-line `<textarea id="prompt-input">` with `Enter` submit / `Shift+Enter` newline, and clearer Live Interview speaker labels (`Interviewer`, `You · Mic`, `You · Typed`) |
| `src/renderer/src/career/CareerWorkspace.tsx` | Simplified CV Studio document toolbar (moved `Import CV` / `New version` to sidebar, `Sync from Master` to `More`), added `saveFailed` error tracking, clearer document status labels, and resolved Impeccable tab styling warning |
| `src/renderer/src/career/CvImportModal.tsx` | Added 4-step import pipeline status strip (`File read → Text extracted → Quality check → Original preserved on save`) |
| `src/renderer/src/career/CareerMemoryPanel.tsx` | Added top `Career Memory readiness` summary strip and simplified headings/copy |
| `src/renderer/src/career/InterviewPrepWorkspace.tsx` | Added 5-state `Interview context readiness` strip with one-click `"Enable for Interviews"` toggle + deterministic `"Suggest focus areas from JD"` extractor |
| `tests/careerModeTransformation.test.ts` | Added unit & integration tests covering unusual PDF MediaBox dimensions (`200x200`, `1200x600`, A4 zero-margin), encrypted/scanned/corrupt/oversize PDFs, `summarizeCareerMemoryReadiness`, prompt assembly, duplicate suppression, `ai-suggested` isolation, and cloud consent gating |
| `tests/core.test.ts` | Registered `import "./careerModeTransformation.test";` |
| `docs/research/career-mode-deep-audit.md` | Full pre-change root-cause audit report |

---

## 4. Verification Results

### A. Static Checks, Build & Unit Tests
- `npm run typecheck` (`typecheck:node` + `typecheck:web`): exited `0`.
- `npm run lint`: exited `0`.
- `npm run build` (`electron-vite build` main + preload + renderer): exited `0`.
- `npm test`: **130 passed, 0 failed, 0 skipped** (all 130 tests in `out/core.test.mjs`, including the new `tests/careerModeTransformation.test.ts`).
- `git diff --check`: exited `0`.

### B. Electron + Playwright E2E Verification (`xvfb-run -a`)
Executed against built production Electron bundles (`out/main/index.js`) in headless Linux Xvfb with local test `userData` directories and mocked local HTTP Ollama / Electron file dialogs:

1. **New Transformation E2E (`verify-career-transformation.mjs`):** **PASSED (exit 0)**
   - Imported multi-page unusual-geometry PDF (`200x200pt` page 1, `1200x600pt` compressed page 2) with 4-step pipeline status strip.
   - Executed real Electron `Export PDF` (`printToPDF`), verified valid `%PDF-` file written to disk (`60,987` bytes).
   - Verified Career Memory readiness strip, disabled Interview Mode memory -> verified `"Off for Interviews"` + one-click `"Enable for Interviews"` in Interview Prep, and `"Suggest focus areas from JD"`.
   - Verified Interview Practice live header clock, `InterviewProgressRail`, clarification inside Evaluator pane, multi-line `<textarea id="prompt-input">` (`Shift+Enter` newline vs `Enter` submit), inspecting Q1 & returning to Q2, switching to Dialogue view, Pause, and End interview.
2. **Existing Career & Interview E2E Suites:**
   - `verify-cv-studio-preview.mjs`: **PASSED** (`CV_STUDIO_PREVIEW_E2E_PASSED`)
   - `verify-consolidation.mjs`: **PASSED** (`SETTINGS_CONSOLIDATION_E2E_PASSED`)
   - `verify-live-interview-context.mjs`: **PASSED** (`LIVE_INTERVIEW_E2E_PASSED`)
   - `verify-interview-mode.mjs`: **PASSED** (`PASS verify-interview-mode: completed full UI lifecycle across 6 LLM calls with 0 page errors.`)
   - `verify-complete-lifecycle.mjs`: **PASSED** (`COMPLETE_LIFECYCLE_E2E_PASSED`)
   - `verify-career-experience-matrix.mjs`: **PASSED** (`CAREER_EXPERIENCE_MATRIX_E2E_PASSED`)
   - `verify-durability-and-documents.mjs`: **PASSED** (`ALL_DURABILITY_AND_REAL_DOC_E2E_PASSED`, Linux idle sample: `7` processes, `1%` CPU, `769.3` MB RSS)
   - Legacy Dec 5 script `verify-career-studio.mjs`: exited `1` at line 134 (`Original document viewer window did not open`) because standalone popout viewer windows were intentionally replaced earlier in the project by inline Original Document preview inside CV Studio (verified by `verify-cv-studio-preview.mjs`).

---

## 5. Honest Verification Scope & Limitations

- **Mocked Local Providers & Dialogs in E2E:** Electron E2E runs exercised real Electron IPC, `BrowserWindow.webContents.printToPDF()`, real renderer UI, and real local file persistence, while substituting a local HTTP mock Ollama server for cloud/model network inference and Playwright hooks for native `dialog.showOpenDialog` / `dialog.showSaveDialog`.
- **Unverified in Automated Runs:** Live external cloud API keys (OpenAI / Anthropic / Gemini / Groq / Fireworks), physical hardware microphone + system loopback capture paths during live calls, native OS GTK/macOS dialog chrome, and arbitrary third-party Acrobat-generated real-world PDFs beyond our custom-constructed PDF 1.4 edge fixtures were not tested in this environment.
