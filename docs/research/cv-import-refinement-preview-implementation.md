# Eave — CV Import Quality, AI Refinement & Unified Live Preview Implementation Report

## 1. Root Cause Analysis of Earlier Extraction & Preview Problems

Inspection of real multi-page WeasyPrint-generated PDFs (matching `/home/starnex/Documents/minimalist-cv/` layouts) alongside `pdfParser.ts`, `docxParser.ts`, `cvImport.ts`, `ImproveWithAIPanel.tsx`, and `CareerWorkspace.tsx` identified four root defects:

1. **Corrupted PDF extraction and false quality thresholds (`src/main/documents/pdfParser.ts`)**
   - Modern PDFs (including Pandoc + WeasyPrint output) store `/Pages`, `/Page`, and `/Font` dictionaries inside compressed `/Type /ObjStm` streams, compress `/XRef`, embed separate binary TrueType `/FontFile2` (`/Length1`) font streams, and attach separate per-font `/ToUnicode` CMaps containing array `beginbfrange` mappings (`<0001> <0004> [<0041> <0042> ...]`).
   - The previous PDF parser fed raw `/ObjStm`, `/XRef`, and `/Length1` font binary streams into content-stream decoding, merged all `/ToUnicode` CMaps into a single global lookup map (causing glyph ID collisions across embedded fonts), ignored array `bfrange` entries, and only triggered `pdftotext` when extracted text length was `< 60` characters. As a result, a multi-page PDF produced thousands of control and replacement characters while misreporting `pageCount: 1` and skipping `pdftotext` fallback.
2. **Heading/bullet stripping and section leakage (`src/main/documents/docxParser.ts`, `src/shared/cvImport.ts`)**
   - `extractDocxBuffer` removed `<w:pPr>` before inspecting paragraph styles (`Heading1`–`Heading3`, `ListParagraph`, `<w:numPr>`), flattening headings and bullet lists and breaking multi-paragraph `<w:tc>` table cells across lines.
   - `parseResumeText` in `src/shared/cvImport.ts` missed headings with parenthesized qualifiers (e.g., `TECHNICAL SKILLS (Prioritized...)`) or domain prefixes (e.g., `AI VIDEO PRODUCTION EXPERIENCE`), failed to treat unmapped uppercase/custom section headings as section boundaries (leaking trailing sections into `Education`), and could emit duplicate Education entries.
3. **Disconnected AI refinement inputs, skill wiring, and unsafe outputs (`ImproveWithAIPanel.tsx`, `src/shared/careerWorkflows.ts`, `src/main/llm/careerLlm.ts`)**
   - `ImproveWithAIPanel` passed `masterMd` even when refining a tailored `cvDraft`, while `careerWorkflows.ts` truncated drafts at `14,000` characters and allowed `## Needs Confirmation / Questions` blocks inside CV output bodies.
   - Configured ResumeSkills (`SKILL.md`) were not resolved or injected, and no post-generation audit checked whether the AI dropped sections or introduced unsupported employers, credentials, or numeric metrics.
4. **Incoherent CV Studio preview and external PDF windows (`CareerWorkspace.tsx`)**
   - Document selection lacked separation between pinned selection (`selectedTarget`) and non-committing hover/keyboard preview (`hoveredTarget`), did not guard unsaved Markdown edits with a confirmation dialog, and opened original PDFs in a separate Chromium `BrowserWindow` instead of rendering them inside CV Studio.

---

## 2. Files Changed

### Main Process & Documents
- `src/main/documents/pdfParser.ts`: Rewrote object/stream parsing, `/ObjStm` unpacking, per-page/per-font CMap & Win1252 decoding, coordinate-aware line/column reconstruction (`extractRunsFromContentStream`, `reconstructPageText`), post-processing normalization (`normalizeExtractedDocumentText`), and reading-order `pdftotext` quality fallback (`extractPdfBuffer`).
- `src/main/documents/docxParser.ts`: Preserved `Heading1`–`Heading3` Markdown prefixes, `<w:numPr>`/`List` bullet markers, and single-row `<w:tc>` table-cell assembly in `extractDocxBuffer`.
- `src/main/documents/originalDocuments.ts`: Added `readOriginalDocumentPreviewPayload` to return confined original PDF bytes (`binaryAvailable: true`, `bytesBase64`) or DOCX/TXT text cleanly without spawning an external viewer.
- `src/main/ipc.ts` & `src/preload/index.ts` & `src/shared/ipc.ts` & `src/shared/ipcValidation.ts`: Exposed and validated `IPC.documentsReadOriginalPreview`, extended `CareerWorkflowApiRequest`/`CareerWorkflowApiResult` schemas, and tightened HTML/PDF export styling and escaping.
- `src/main/windows.ts`: Enabled `plugins: true` on `controlWindow` only (so Chromium's built-in PDF viewer renders inline `iframe` `blob:` URLs) and added `frame-src 'self' blob:` while retaining `object-src 'none'` in `buildContentSecurityPolicy`.

### AI Skills, Prompts, Validation & Shared Schemas
- `src/main/llm/resumeSkillsLoader.ts` (new): Added `loadCareerWorkflowSkill` and `configureResumeSkillsLoaderForTests`.
- `src/main/llm/careerLlm.ts`: Integrated `loadCareerWorkflowSkill`, adaptive output token sizing via `resolveModelContextWindow`, `validateRefinedCvOutput`, `skillUsed` provenance metadata, and explicit `"skill-unavailable"` error reporting without silent skill substitution.
- `src/shared/careerWorkflows.ts`: Added `RefinementScope`, `RefinementValidationAudit`, `isCvRewriteWorkflow`, `<RESUME_SKILL_INSTRUCTIONS>` injection, separated clarification extraction in `parseCareerWorkflowOutput`, and added `validateRefinedCvOutput`.
- `src/shared/cvImport.ts` & `src/shared/cvMarkdown.ts` & `src/shared/career.ts` & `src/shared/api.ts`: Preserved `ParsedCvAdditionalSection` (`additionalSections`), parenthesized/domain-qualified headings, Education deduplication, `"duplicated-content"` quality assessment, and extended API result/preview types.
- `src/shared/careerLocalAnalysis.ts`: Extended `AtsMarkdownBlock` (`hr`, `ol`, `table`, `h3.dateSuffix` right-aligned dates) and `parseAtsInlineRuns` (`https:`/`mailto:` links, `*italic*`, `` `code` ``) while preserving strict HTML escaping.

### Renderer UI, Styling & Tests
- `src/renderer/src/career/CareerWorkspace.tsx`: Redesigned CV Studio sidebar/preview separation (`selectedTarget`, `hoveredTarget`, `markdownDraft`/`markdownDirty`, unsaved-changes confirmation `Dialog`, bounded cache for `iframe src={blobUrl}` inline PDF preview + `Extracted Text` toggle + opt-in `Pop out window`, and in-Studio AI refinement preview).
- `src/renderer/src/career/ImproveWithAIPanel.tsx`: Passed the active selected document Markdown (`sourceMarkdown`, `sourceVersionId`, `sourceVersionName`), added refinement scope controls, rendered `skillUsed` provenance, `validationAudit` warnings, clarification questions, and explicit `Open in Studio Preview` / `Save as New Version` / `Apply to <Target>` actions.
- `src/renderer/src/career/CVRenderer.tsx` & `src/renderer/src/index.css`: Added sheet-grade typography, right-aligned date ranges on `h3`, clean section spacing, bullet hierarchy, and print/pagination CSS rules (`page-break-inside: avoid` / `break-inside: avoid`).
- `src/renderer/src/career/CvImportModal.tsx` & `src/renderer/src/career/CvAiImport.tsx`: Surfaced custom/additional sections (`additionalSections`) in import review and deduplicated experience, education, certification, and project entries.
- `tests/cvStudioRefinement.test.ts` (new, imported by `tests/core.test.ts`): Added unit and integration coverage for PDF/DOCX extraction, custom-section preservation, `resumeSkillsLoader`, anti-fabrication validation, inline original PDF payload reading, CSP rules, and XSS-safe HTML export.

---

## 3. PDF & DOCX Extraction Improvements

- **`src/main/documents/pdfParser.ts`**:
  - Parses xref tables/streams and decompresses `/Type /ObjStm` object streams so indirect `/Pages`, `/Page`, and `/Font` objects resolve accurately.
  - Resolves per-page `/Resources /Font` mappings to per-font `/ToUnicode` CMaps (`beginbfchar` and scalar + array `beginbfrange`), `/Encoding /Differences`, and Win1252 single-byte fallback without cross-font CMap collisions.
  - Explicitly filters non-content streams (`/ObjStm`, `/XRef`, `/Length1`, `/Image`, `/Metadata`, `begincmap`) before content-stream tokenization.
  - Evaluates spatial text runs (`Tf` font size, `Tm`, `Td`/`TD`/`T*`, `TJ` kerning adjustments) in `extractRunsFromContentStream` and splits two-column layouts in `reconstructPageText` using wide horizontal gutter detection.
  - Applies `normalizeExtractedDocumentText` for Unicode NFC normalization, ligature expansion (`ff`, `fi`, `fl`, `ffi`, `ffl`), Private Use Area bullet cleanup, and repeated running header/footer removal across multi-page documents.
  - Runs `pdftotext` fallback when `pdfjs` fails or internal extraction yields sparse text or quality warnings, scoring candidates and selecting the cleanest reading-order output (`extractPdfBuffer`).
- **`src/main/documents/docxParser.ts`**:
  - Inspects `<w:pPr>` prior to stripping formatting XML so `Heading1`/`Heading2`/`Heading3` emit `#`/`##`/`###` Markdown headings and list paragraphs emit `- ` bullets.
  - Preserves `<w:tc>` table cell paragraphs separated cleanly on rows instead of breaking inline cells across unrelated lines.
- **`src/shared/cvImport.ts` & `src/shared/cvMarkdown.ts`**:
  - Strips parenthesized qualifiers (`cleanHeadingLine`) and recognizes domain-qualified section titles (`... experience`, `... skills`, `... projects`, `... portfolio`).
  - Splits unmapped custom/additional uppercase/title headings via `isCustomSectionHeading` into `additionalSections` (`ParsedCvAdditionalSection[]`), preventing trailing custom sections from merging into `Education`.
  - Deduplicates `parseEducationSection` entries and flags `"duplicated-content"` in `assessCvExtractionQuality`.

---

## 4. AI Refinement Skill Integration & Validation

- **Skill Source & Loader (`src/main/llm/resumeSkillsLoader.ts`)**:
  - `loadCareerWorkflowSkill(workflowId)` resolves local skill files from `~/.gemini/config/skills/<skillId>/SKILL.md` or `~/.agents/skills/<skillId>/SKILL.md` for workflows including `resume-tailor`, `resume-ats-optimizer`, `resume-bullet-writer`, `resume-quantifier`, `resume-section-builder`, `resume-formatter`, `tech-resume-optimizer`, and `career-changer-translator`.
  - When a local skill file is missing in runtime packaging, falls back only to that exact workflow's bundled `bundled://resume-skills/<skillId>` specification (capped at `2,800` chars). Missing unknown/unregistered skills raise an explicit error surfaced by `careerLlm.ts` as `errorCode: "skill-unavailable"` (no silent substitution).
- **Provider Selection, Context Budgeting & Token Limits (`src/main/llm/careerLlm.ts`)**:
  - Runs through `getProviderSelectedModel(settings.llm, settings.llm.provider)` and enforces explicit cloud consent (`allowExternalAiProcessing` or per-request confirmation) whenever `provider !== "ollama"`.
  - Uses `resolveModelContextWindow(provider, cachedModelInfo, undefined, model)` to compute `adaptiveOutputTokens` (scaling from `CAREER_WORKFLOW_MAX_OUTPUT_TOKENS` on >=32K contexts down to `2,048` on >=12K and `Math.max(768, Math.floor(ctxSpec.tokens * 0.3))` on compact/local windows like `4,096`-token Ollama fallbacks) before calling `budgetConversation`.
- **Input / Output Format & Prompt Isolation (`src/shared/careerWorkflows.ts`)**:
  - Passes full selected draft Markdown (up to `50,000` chars inside `<UNTRUSTED_DOCUMENT>` fencing; IPC limit `80,000`) plus optional `refinementScope` (`full`, `summary`, `experience`, `skills`, `section`) and `<RESUME_SKILL_INSTRUCTIONS>`.
  - Enforces canonical Eave CV Markdown structure (`# Name`, `## Summary`, `## Experience`, `## Skills`, `## Education`, etc.) on `isCvRewriteWorkflow` workflows, while separating `## Needs Confirmation / Questions` into `output.clarificationQuestions` (`parseCareerWorkflowOutput`) so meta-questions never pollute the CV document body.
- **Anti-Fabrication Audit (`validateRefinedCvOutput`)**:
  - Compares refined Markdown against the baseline CV (`baseMarkdown`) and verified profile/JD inputs, emitting `RefinementValidationAudit` warnings when major sections are dropped or when previously unseen employers, credentials/degrees, unsupported numeric claims, or JD-only skills appear.
  - `ImproveWithAIPanel.tsx` requires explicit user review (`Open in Studio Preview`, `Save as New Version`, or `Apply to <Target>`) and never overwrites Master CV or active versions silently.

---

## 5. CV Studio Preview Architecture, Selection Behavior & Inline Original Viewer

- **Separated Selection vs. Preview State (`src/renderer/src/career/CareerWorkspace.tsx`)**:
  - `selectedTarget` tracks the committed studio document (`master`, `tailored`, or `original`).
  - `hoveredTarget` tracks transient sidebar pointer hover (`110ms` delay) or keyboard focus without mutating `selectedTarget`. Leaving the sidebar immediately restores `selectedTarget` in the right-hand preview pane.
  - Keyboard navigation handles `ArrowUp` / `ArrowDown` across sidebar targets plus `Enter` / `Space` to commit selection.
- **Unsaved Edit Protection**:
  - `markdownDraft` and `markdownDirty` track inline Markdown edits separately from saved records.
  - Attempting to switch documents while `markdownDirty` is true opens an accessible `Dialog` (`Unsaved CV Markdown changes`) with `Keep editing`, `Discard changes`, and `Save & switch`.
- **In-Studio AI Refinement Review**:
  - Refined outputs opened from `ImproveWithAIPanel` populate `proposedRefinement` directly inside CV Studio with Diff vs. Preview comparison, `validationAudit` banners, and explicit save/apply/discard actions.
- **Embedded Original Document Viewer (`originalDocuments.ts`, `windows.ts`, `CareerWorkspace.tsx`)**:
  - Clicking an imported original document (`pdf`, `docx`, `txt`) fetches `IPC.documentsReadOriginalPreview` (`readOriginalDocumentPreviewPayload`, strictly confined inside the app's `originals` directory after `isValidStoredFileId`).
  - Cached entries (up to `MAX_CACHED_ORIGINAL_PREVIEWS = 8`) convert PDF bytes into an in-memory `Blob` URL rendered inside an embedded `<iframe title="Original PDF — <fileName>">` inside CV Studio (`PDF View` / `Extracted Text` `SegmentedControl` toggle), enabled by `plugins: true` on `controlWindow` and `frame-src 'self' blob:` CSP without launching a separate window unless the user explicitly clicks `Pop out window`.

---

## 6. Verification Scope & Results

| Check | Command | Latest Result |
|---|---|---|
| TypeScript (`node` + `web`) | `npm run typecheck` | Passed (0 errors) |
| ESLint | `npm run lint` | Passed (0 errors, 0 warnings) |
| Production Build | `npm run build` | Passed (`main`, `preload`, `renderer`) |
| Automated Unit & Integration Tests | `npm test` | **106 / 106 passed** (0 failed, 0 skipped) |
| Electron E2E — CV Studio Preview & Inline PDF | `xvfb-run -a node .../scratch/verify-cv-studio-preview.mjs` | Passed (`CV_STUDIO_PREVIEW_E2E_PASSED`, 0 page errors) |
| Electron E2E — Settings / Profile / Career Consolidation | `xvfb-run -a node .../scratch/verify-consolidation.mjs` | Passed (`SETTINGS_CONSOLIDATION_E2E_PASSED`, 0 page errors) |

### Test Coverage Highlights (`tests/cvStudioRefinement.test.ts` + `tests/core.test.ts`)
- Multi-font PDF `ToUnicode` CMap decoding (no mojibake/control characters), `ObjStm`/stream separation, multi-page header/footer deduplication, reading-order fallback, and DOCX heading/bullet/table-cell extraction.
- Custom/additional section preservation (`additionalSections`), parenthesized & domain-qualified headings, and Education deduplication in `parseResumeText`.
- `loadCareerWorkflowSkill` local vs. bundled resolution, adaptive output token calculation, anti-fabrication `validateRefinedCvOutput`, clarification separation, and XSS-safe HTML/PDF export escaping.
- Playwright Electron headless E2E verification using isolated `tmpdir()` `--user-data-dir` instances confirming hover preview without selection mutation, click + `ArrowUp`/`Enter` pinning, unsaved Markdown switch confirmation dialog (`Keep editing` / `Discard changes`), and inline original PDF `<iframe>` rendering (`app.windows().length` unchanged) plus `Extracted Text` toggle.

---

## 7. Manual Verification & Known Limitations

- **Recommended interactive check in a visible desktop session:** Open an external multi-page WeasyPrint/Word CV via the real UI (`Import CV`) using a live configured AI provider, verify Chromium PDFium toolbar controls inside the embedded `<iframe>` on the host compositor, and run one end-to-end live AI refinement workflow (`resume-tailor` or `tech-resume-optimizer`) against your live model endpoint.
- **Known limitations:**
  - Bundled fallback specs for ResumeSkills are concise (`<= 2,800` chars) so environments without local `~/.gemini/config/skills/` or `~/.agents/skills/` files get deterministic workflow structure rather than full skill examples.
  - Anti-fabrication `validateRefinedCvOutput` uses deterministic structural/entity/metric heuristics (`RefinementValidationAudit` warnings); final factual sign-off remains under the user's explicit preview/apply workflow.
  - Complex scanned/image-only PDFs without embedded text streams still require OCR externally (Eave flags them honestly as `poor` / scanned rather than fabricating content).
