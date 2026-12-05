# Eave — Career Workspace, CV Studio & T3 Live Context Implementation Report

**Date:** 2026-12-05  
**Base Audit:** [career-workspace-end-to-end-audit.md](file:///home/starnex/Documents/keet/docs/research/career-workspace-end-to-end-audit.md)  
**Branch:** `main` (uncommitted implementation working tree, preserving collaborator changes cleanly)

---

## 1. Executive Summary

Consolidated Eave's Career experience into one connected workflow centered on **CV Studio**:

**Import original CV (immutable) → Review extracted records → Edit Master CV (Markdown or Sections) → Create independent Tailored versions → Select a CV version for Interview Prep (stable snapshot) → Activate the approved CV context (`sourceCvVersionId`) inside Live Interviews.**

All additive migrations preserve existing v1 `CareerProfile` / v2 `MasterProfile` records, pending AI suggestions (`verification: "ai-suggested"`), provenance metadata, verified metrics, T3 rolling-summary context budgeting, and strict Overlay privacy boundaries.

---

## 2. Audit Findings Reconciled Against Codebase

### Findings Already Resolved Prior to This Pass
- `IPC.careerRunWorkflow` (`workflowId` catalog validation) was already enforced in main-process `validateCareerWorkflowPayload` ([ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts)).
- `CVRenderer.tsx` had already memoized markdown composition (`useMemo`) and removed hardcoded `minHeight: "297mm"` clamping overflow (preserved and extended with paper token background).
- Duplicate internal `<header>` in `CareerWorkspace.tsx` had already been removed in `a85eb15`.

### Confirmed Defects Fixed
- **Separate Career Profile tab & split workflows:** Removed redundant `Career profile` tab and unified local/AI CV import (`CvImportModal.tsx`), original PDF preservation, Markdown/Section editing, tailored version management, and provenance inspection inside **CV Studio** (`CareerWorkspace.tsx`). Also surfaced AI-imported `ai-suggested` records inside `CareerMemoryPanel.tsx` so nothing extracted becomes unreachable.
- **Tailored versions & original documents invisible in CV Studio sidebar:** Fixed `CareerWorkspace.tsx` sidebar to render `Master CV`, active `Tailored versions` (with out-of-sync indicators and archive/restore), and immutable `Original PDFs & Docs`. Fixed Master CV button text truncation so dates never clip.
- **No original binary persistence or native PDF viewer:** Added `src/main/documents/originalDocuments.ts` (`stageOriginalDocument`, `commitOriginalDocument`, path-traversal-guarded `resolveSafeOriginalDocumentPath`) plus `IPC.documentsPreserveOriginal`, `IPC.documentsOpenOriginal` (sandboxed Electron `BrowserWindow` with `plugins: true` for PDFs and escaped read-only viewer for DOCX/TXT/legacy excerpts), and `IPC.documentsDeleteOriginal`.
- **Missing Markdown → Structured parse-on-save (`parseCvMarkdown`):** Implemented `src/shared/cvMarkdown.ts` (`parseCvMarkdown`, `mergeParsedCvIntoMasterProfile`) so canonical Markdown edits synchronize structured records while preserving provenance, keeping `ai-suggested` items isolated from silent promotion, retaining unexpressed fields (`workPreferences`, `pendingSuggestions`, `contextSettings`, etc.), and guarding against low-confidence overwrites.
- **`EditCVPanel` tailored draft bug:** Fixed `EditCVPanel.tsx` so opening section editing on a tailored `cvDraft` seeds form fields from `parseCvMarkdown(cvDraft.contentMarkdown)` rather than overwriting with `MasterProfile` fields, while Master saves preserve unapproved `ai-suggested` items.
- **Tailored version lineage & Sync from Master:** Extended `CreateVersionPanel.tsx` and added `SyncFromMasterModal.tsx` so tailored versions store `sourceVersionId`, `sourceVersionUpdatedAt`, and `jobDescription`, and sync via an explicit before/after diff preview (`changeHistory` snapshot before applying) rather than silently clobbering tailored edits.
- **Interview Prep version selection & snapshot stability:** Extended `InterviewPrepWorkspace.tsx` with explicit `#prep-cv-version-select`, immutable `ActivePrepSnapshot` + persisted `sourceCvSnapshot`/`sourceCvVersionId` on saved `interview-prep` packs, and drift alerts offering intentional `"Start new prep with updated CV"`.
- **Live interview `sourceCvVersionId` context & telemetry:** Extended `SessionContext`, `validateLlmRequest`, `selectCareerContextBlocks`, `buildConversationWithSegments`, `streamAnswer`, and `RequestMetricRecord` diagnostics so the selected CV version's actual content reaches the LLM prompt and diagnostics record `sourceCvVersionId` without leaking Career/CV data to `OverlayApp`.
- **PDF export `markdownToHtml` regex bugs & scanned PDF guidance:** Replaced brittle regex HTML conversion in `src/main/ipc.ts` with `exportResumeToAtsBodyHtml` + print CSS variables and improved scanned-PDF recovery guidance in `src/main/documents/extractDocument.ts`. Fixed `splitDateRangeParts` in `src/shared/career.ts` for `"Jan 2020 – Mar 2022"` / month names containing `"to"`.
- **Pre-existing unused-symbol TS/Lint issues:** Cleared all 4 `TS6133` warnings/errors in `CareerWorkspace.tsx`.

---

## 3. Data-Model Changes & Backward-Compatible Migration

All schema additions are strictly optional (`?`) and normalized safely alongside legacy v1/v2 snapshots:
- `MasterCVDraft` / `ResumeVersion` ([career.ts](file:///home/starnex/Documents/keet/src/shared/career.ts)): added `sourceVersionId?`, `sourceVersionUpdatedAt?`, `jobDescription?`, `targetCountryOrMarket?`, `lastSyncedFromMasterAt?`.
- `MasterApplicationMaterial` / `ApplicationMaterialRecord`: added `sourceCvVersionId?`, `sourceCvName?`, `sourceCvKind?`, `sourceCvUpdatedAt?`, `sourceCvSnapshot?`, `jobDescriptionSnapshot?`.
- `MasterSourceDocument` / `CareerSourceDocument`: added `storedFileId?`, `byteSize?`, `sha256?`, `binaryPreserved?`.
- `SessionContext` ([types.ts](file:///home/starnex/Documents/keet/src/shared/types.ts), [profile.ts](file:///home/starnex/Documents/keet/src/shared/profile.ts)): added `sourceCvVersionId?`, `sourceCvName?`, `sourcePrepId?`.
- `RequestMetricRecord` ([types.ts](file:///home/starnex/Documents/keet/src/shared/types.ts), [diagnostics.ts](file:///home/starnex/Documents/keet/src/shared/diagnostics.ts)): added content-free `sourceCvVersionId?`.

---

## 4. Files Changed

### Created
- [originalDocuments.ts](file:///home/starnex/Documents/keet/src/main/documents/originalDocuments.ts) — Immutable `userData/career/originals/` staging, SHA-256 commit, strict path confinement, DOCX/TXT preview text reader, and reset cleanup.
- [cvMarkdown.ts](file:///home/starnex/Documents/keet/src/shared/cvMarkdown.ts) — Deterministic `parseCvMarkdown` and provenance-preserving `mergeParsedCvIntoMasterProfile`.
- [CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx) — Unified local deterministic + AI-assisted CV import modal preserving immutable originals.
- [SyncFromMasterModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/SyncFromMasterModal.tsx) — Explicit diff-reviewed `Sync from Master` workflow for tailored/specialized versions.

### Modified
- Shared schemas & logic: [career.ts](file:///home/starnex/Documents/keet/src/shared/career.ts), [careerContext.ts](file:///home/starnex/Documents/keet/src/shared/careerContext.ts), [careerLocalAnalysis.ts](file:///home/starnex/Documents/keet/src/shared/careerLocalAnalysis.ts), [cvImport.ts](file:///home/starnex/Documents/keet/src/shared/cvImport.ts), [diagnostics.ts](file:///home/starnex/Documents/keet/src/shared/diagnostics.ts), [ipc.ts](file:///home/starnex/Documents/keet/src/shared/ipc.ts), [ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts), [api.ts](file:///home/starnex/Documents/keet/src/shared/api.ts), [profile.ts](file:///home/starnex/Documents/keet/src/shared/profile.ts), [types.ts](file:///home/starnex/Documents/keet/src/shared/types.ts).
- Main & Preload: [careerStore.ts](file:///home/starnex/Documents/keet/src/main/careerStore.ts), [extractDocument.ts](file:///home/starnex/Documents/keet/src/main/documents/extractDocument.ts), [ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts), [index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts), [prompt.ts](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts), [preload/index.ts](file:///home/starnex/Documents/keet/src/preload/index.ts).
- Renderer UI: [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx), [CVRenderer.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CVRenderer.tsx), [EditCVPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/EditCVPanel.tsx), [CreateVersionPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CreateVersionPanel.tsx), [CvAiImport.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvAiImport.tsx), [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx), [CareerMemoryPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerMemoryPanel.tsx), [BackupSyncPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx), [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).
- Tests & Docs: [core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts), [context-and-memory-integration-audit.md](file:///home/starnex/Documents/keet/docs/research/context-and-memory-integration-audit.md).

---

## 5. Verification Results

- `npm test`: **97 passed, 0 failed, 0 skipped** (includes 4 new end-to-end tests covering immutable original PDF storage + traversal checks, `parseCvMarkdown` provenance & `ai-suggested` isolation & low-confidence guards, tailored version + prep snapshot stability + `sourceCvVersionId` live prompt/diagnostics propagation + Overlay isolation, and ATS HTML escaping).
- `npm run typecheck` (`typecheck:node` + `typecheck:web`): **0 errors**.
- `npm run lint`: **0 errors, 0 warnings**.
- `npm run build` (`electron-vite build`): **Passed** cleanly (`out/main/index.js`, `out/preload/index.js`, `out/renderer/*`).
- `git diff --check`: **Passed**.
- Isolated headless `xvfb-run` + Playwright runtime verification against production Electron build (`CAREER_STUDIO_E2E_PASSED`, 0 `pageerror` exceptions):
  - Verified exact 4 consolidated Career tabs (`["CV Studio", "Interview prep", "Career memory", "Backup & sync"]`).
  - Verified real IPC original document preservation into `userData/career/originals/` + opening read-only viewer window.
  - Verified Markdown Master CV editing & saving -> cold Electron relaunch persistence of both Master CV draft and parsed structured records (`experience`, `skills`) + preserved original files.
  - Verified independent Tailored version sidebar rendering, `Interview Prep` version selection (`cv-tailored-acme`), `Activate` push to Live `SessionContext` (`CV: Applied AI — Acme AI` badge), and clean `OverlayApp` isolation.

---

## 6. Known Limitations & Remaining Manual Checks

- **Deprecated legacy component still on disk (unused):** `src/renderer/src/career/CareerProfileEditor.tsx` is no longer wired into navigation now that CV Studio + Career Memory subsume its flows; kept on disk until approved for deletion in a cleanup pass.
- **Manual checks still recommended:**
  1. Open a real multi-page `.pdf` CV interactively through `Import CV` -> click the entry in `Original PDFs & Docs` on desktop Linux/macOS/Windows to verify native Chromium PDFium scrolling and zoom inside the viewer window, plus test `Export PDF` visually with an external PDF reader.
  2. Run a real cloud LLM provider pass (`OpenAI` / `Anthropic` / `Gemini`) for `Create version` (tailored JD), `Improve with AI`, `Sync from Master` re-tailor, and `Interview Prep` STAR generation against live network responses.
  3. Trigger a real live audio session with an activated Tailored CV pack to confirm streamed interview answers ground in the selected tailored CV under `Interview` mode while staying excluded in `Lecture` mode.
