# Eave — Critical Remediation Implementation Report

**Audit Reference:** [system-wide-product-audit.md](file:///home/starnex/Documents/keet/docs/research/system-wide-product-audit.md)  
**Roadmap Reference:** [system-wide-audit-improvement-roadmap.md](file:///home/starnex/Documents/keet/docs/research/system-wide-audit-improvement-roadmap.md)  
**Target Baseline:** `596b0fa` (`main`)

---

## Executive Summary

This report documents the remediation pass executed across Phases A–F following the system-wide audit. Changes targeted critical data privacy and external AI consent gaps, SSRF/sandbox hardening, Career storage and original document durability, crash/lifecycle recovery, STT ordering and audio disconnect handling, onboarding and accessibility fixes, and regression test + Electron E2E verification.

All unit tests (`npm test` -> **135/135** passing, including new regression suite `tests/postAuditRemediation.test.ts`), static checks (`npm run typecheck`, `npm run lint`), production build (`npm run build`), and Electron E2E suites (`verify-post-audit-remediation.mjs` plus 8 existing Career/Interview E2E suites) ran cleanly under `xvfb-run -a`.

---

## Implemented Remediations by Phase

### Phase A — External AI Consent, Destination Classification & Endpoint Validation

- **SSRF & Loopback Classification (`src/shared/providers.ts`):**
  - Exported `isLoopbackHostname(hostname)`, `validateProviderBaseUrl(rawUrl)`, and `isExternalProviderDestination(provider, endpoints)`.
  - Enforced `http:` / `https:` URL schemes and blocked cloud metadata hosts (`169.254.169.254`, `metadata.google.internal`, `metadata`, `fd00:ec2::254`, `169.254.*`).
  - Treated remote `ollamaBaseUrl` hosts as external destinations while keeping loopback `ollama` and loopback `openai-compatible` endpoints classified as local.
- **IPC Patch & Runtime Validation (`src/shared/ipcValidation.ts`, `src/main/llm/providerService.ts`):**
  - Validated `endpoints.ollamaBaseUrl` and `endpoints.openaiCompatibleBaseUrl` via `validateProviderBaseUrl` on settings updates (preserving `""` clearing).
  - Enforced `validateProviderBaseUrl` in `resolveOpenAiCompatibleTarget` and Ollama `/api/tags` model discovery (`src/main/llm/providerService.ts`) so invalid or metadata URLs loaded from disk cannot be fetched.
- **Rolling Summary & Cloud STT Consent Enforcement (`src/shared/liveInterviewContext.ts`, `src/shared/types.ts`, `src/shared/ipcValidation.ts`, `src/renderer/src/lib/stt.ts`, `src/renderer/src/lib/pipeline.ts`, `src/main/ipc.ts`):**
  - Added `evaluateRollingSummaryExternalConsent` and `evaluateCloudSttExternalConsent`.
  - Propagated `hasProtectedContext` and `userConfirmedExternalSend` from renderer STT/summary callers to main-process `IPC.sttTranscribe` and `IPC.llmSummarize`.
  - Paused background summaries when external destination + disabled external AI consent + protected context (`hasProtectedContext`, `persona === "interview"`, or active mode Career Memory) coincide, while allowing ordinary non-protected cloud chat and loopback Ollama to summarize normally.
- **Live & Practice Consent Precision (`src/main/llm/careerLlm.ts`, `src/main/interviewEngine.ts`, `src/renderer/src/control/LiveInterviewSetupPanel.tsx`, `src/renderer/src/lib/interviewSessionController.ts`, `src/renderer/src/control/InterviewRoomPanes.tsx`):**
  - Replaced `provider !== "ollama"` checks with `isExternalProviderDestination`.
  - Prevented Interview Practice start (`startInterviewSessionWithTransport`) and Live setup (`LiveInterviewSetupPanel`) from setting `externalAiConsented: true` merely because Ollama ran at session start, preserving consent re-checks on mid-session Ollama -> cloud switches.
  - Scoped `retryFailedInterviewResponse(opts?: { approveExternal?: boolean })` so only explicit `"Approve & score response"` sends `approveExternal: true`.

### Phase B — Data Integrity & Document Storage Safety

- **Clean Career Reset (`src/main/careerStore.ts`):**
  - Added `options?: { skipBackup?: boolean }` to `persistCareerProfile`; `resetCareerProfile()` skips refreshing `.bak` and best-effort removes `${target}.bak`, `${target}.corrupt`, and `${target}.migrate-backup` recovery files so cleared data never resurfaces.
- **Future Schema Guard (`src/main/careerStore.ts`, `src/main/documents/careerArchive.ts`):**
  - Rejected payloads with `schemaVersion > CAREER_SCHEMA_VERSION` in `saveCareerProfile`, `importCareerProfileJson`, and `validateBackupProfilePayload` with an explicit upgrade error instead of failing opaquely or downgrading structure.
- **Atomic Original Document Writes & Staging Cleanup (`src/main/documents/originalDocuments.ts`):**
  - Verified existing binary SHA-256 in `commitOriginalDocument` before skipping rewrites; wrote new or mismatched files via temporary path + `writeFileDurable` (`fsyncSync`, `0o600`) + `renameSync`.
  - Extended `pruneStagedOriginals` to clean orphaned expired `.bin` files lacking a matching `.json` metadata file.
- **Backup Restore Rollback (`src/main/documents/careerArchive.ts`):**
  - Tracked `existingBefore` IDs vs newly restored files in `commitStagedBackupRestore` and rolled back newly written originals if hash verification or `saveProfileFn` fails.
- **Reference-Counted Original Deletion (`src/renderer/src/career/CareerWorkspace.tsx`, `src/main/ipc.ts`):**
  - Checked `sourceDocuments` before invoking or executing `deleteOriginalDocument(storedFileId)` so shared binary files are preserved while any sibling document record references them.

### Phase C — Security Hardening & Application Lifecycle Recovery

- **PDF Export & Print Sandbox (`src/main/ipc.ts`, `src/shared/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`):**
  - Added `hardenExportHtmlWithCsp()` injecting `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">`.
  - Set `javascript: false`, `setWindowOpenHandler(() => ({ action: "deny" }))`, and `will-navigate` denial on `pdfWindow` in `IPC.careerExportFile` and on the new `IPC.careerPrintCv` (`career.printCv`) handler.
  - Added `will-navigate` denial and `javascript: false` on the extracted-text HTML original document viewer window (`IPC.documentsOpenOriginal`), and registered viewer windows with `trackAuxWindow`.
- **IPC Sender Restrictions & Oversized LLM Error Feedback (`src/main/ipc.ts`):**
  - Restricted `IPC.overlaySetContentProtection`, `IPC.overlaySetFocusable`, `IPC.overlaySetHideFromDock`, `IPC.overlaySetVisibleOnAllWorkspaces`, and `IPC.appSetMainContentProtection` strictly to `["control"]`.
  - Emitted `IPC.llmEnd` with `{ requestId, errorCategory: "context-length", error }` when `validateLlmRequest` rejects an oversized payload carrying a valid string `requestId`.
  - Gated `IPC.overlayPush` emission of `IPC.overlaySync` on `overlayWindow.isVisible()` and added `registerOverlayShowSyncHook` to flush the latest buffered payload whenever the overlay opens or restores.
- **Window Crash Recovery, Bounds & Durability (`src/main/windows.ts`, `src/main/settingsPersistence.ts`, `src/main/interviewEngine.ts`):**
  - Added rate-limited `render-process-gone` recovery on `controlWindow` and automatic recreation on `overlayWindow` (`ensureOverlayWindow` also checks `webContents.isCrashed()`).
  - Closed tracked auxiliary viewer windows and ran `recoverActiveSessionsInStore()` in `controlWindow.on("closed")`.
  - Persisted overlay `"moved"` bounds, emitted `"overlay-hidden"` / `"overlay-shown"` in `togglePanicHide()`, and exported `resetOverlayWindowBoundsToDefault()` (wired into `IPC.settingsReset`).
  - Added `fsyncSync` handling in `writeSettingsAtomic` (`src/main/settingsPersistence.ts`).
  - Added `onBeforeEvaluate` persistence hook in `submitInterviewAnswerWithTransport` (`src/main/interviewEngine.ts`) saving `lastFailedSubmission` prior to awaiting LLM evaluation without mutating `session.answers` or `session.messages` prior to completion.

### Phase D — Audio/STT Ordering, Disconnect Handling & Core Workflows

- **Chronological STT Ordering & Disconnect Reset (`src/renderer/src/lib/pipeline.ts`, `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/localWhisperClient.ts`):**
  - Added monotonic `utteranceSeqCounter` / `nextEmitSeq` / `pendingUtterances` buffering in `Pipeline.handleUtterance` so out-of-order STT results commit strictly in capture order.
  - Wired `AudioEngine` all-source disconnect detection (`onAllSourcesDisconnected`) to tear down capture cleanly and pause `Pipeline` + update `ControlApp` state with a warning toast.
  - Added `resetWorkerAfterInterrupt` in `localWhisperClient.ts` to terminate hung WASM workers on abort or timeout.
- **Live Audio vs Practice Isolation (`src/renderer/src/lib/interviewSessionController.ts`, `src/renderer/src/control/ControlApp.tsx`):**
  - Dispatched `"eave:pause-live-audio"` when launching or resuming Interview Practice so active live capture pauses cleanly.
- **Combobox Portal & Onboarding Fixes (`src/renderer/src/components/Combobox.tsx`, `src/renderer/src/components/OnboardingModal.tsx`):**
  - Removed the printable-key `e.preventDefault()` handler blocking typing in `Combobox` and rendered the dropdown via `createPortal(..., document.body)` at `z-[var(--z-tooltip)]` so it renders cleanly above modals.
  - Added editable/validated Base URL configuration for `ollama` and `openai-compatible` in `OnboardingModal`, fixed `handleSkip` to persist `onboarding: { completed: true, skipped: true }`, and made the Step 3 toggle shortcut OS-aware.
- **Career, Prompt, Interview & Markdown Fixes (`src/renderer/src/career/CareerWorkspace.tsx`, `src/renderer/src/career/MasterCV.tsx`, `src/renderer/src/career/CvAiImport.tsx`, `src/renderer/src/career/CreateVersionPanel.tsx`, `src/renderer/src/career/SyncFromMasterModal.tsx`, `src/main/llm/prompt.ts`, `src/shared/interview.ts`, `src/shared/cvMarkdown.ts`):**
  - Replaced `window.open` print popups with `window.keet.career.printCv`.
  - Replaced `window.prompt()` in `CvAiImport` with an accessible inline `<Dialog>`.
  - Added `useEffect` state resets when `CreateVersionPanel` or `SyncFromMasterModal` opens/switches targets.
  - Fixed `prompt.ts` so `sessionCtx.focus` and `sessionCtx.instructions` remain attached in non-interview modes even if an inactive `liveInterviewContext` object exists.
  - Updated `validateInterviewConfigReady` and `buildInterviewBackgroundSnapshot` to reject explicitly selected archived CVs instead of silently falling back to Master CV.
  - Removed `||` field fallbacks in `mergeParsedCvIntoMasterProfile` so cleared optional Markdown fields stay cleared.

### Phase E — Accessibility, Narrow Layout Polish & Audit Tooling

- `src/renderer/src/components/Disclosure.tsx`: Added `aria-expanded`, `aria-controls`, and panel `id`.
- `src/renderer/src/components/ui.tsx`: Used `role="alert"` on error `Toast`s, optional `htmlFor` + wrapping in `SettingRow`, click-propagation isolation + unmount-safe focus restoration in `CommandPalette`.
- `src/renderer/src/control/SettingsPanel.tsx`: Made sidebar width responsive (`w-[196px] sm:w-[220px] md:w-[240px]`) and moved `"Clear context"` out of `<summary>` into the expanded disclosure panel (eliminating nested interactive controls).
- `src/renderer/src/control/LivePanel.tsx`: Added explicit error feedback in `handleSaveRecap` and narrow `<720px` role/CV setup guidance inside the compact composer container.
- `src/renderer/src/control/InterviewRoomPanes.tsx`: Surfaced linked archived-CV warnings inside `QuickInterviewPickerDialog`.
- `tools/ui-audit.mjs`: Updated navigation selectors (`[role="tab"]:has-text("Career")`, `CV Studio`, `Interview prep`, `Career memory`, `Backup & sync`, `Live`, etc.) and exited non-zero whenever required screens are skipped.

---

## Verification Evidence

All commands below were executed against the final edited tree:

- **`npm run typecheck`** (`typecheck:node` + `typecheck:web`): Passed (`0` errors).
- **`npm run lint`** (`eslint .`): Passed (`0` errors).
- **`npm run build`** (`electron-vite build`): Passed (`out/main/index.js`, `out/preload/index.js`, `out/renderer/*`).
- **`npm test`**: Passed **135/135** tests across existing suites and `tests/postAuditRemediation.test.ts` (0 failed, 0 skipped).
- **Playwright Electron E2E verification under `xvfb-run -a`:**
  - `verify-post-audit-remediation.mjs`: Passed (`POST_AUDIT_REMEDIATION_E2E_OK`) — verified onboarding skip persistence across relaunch, body-portaled typable Combobox above dialogs, OpenAI-compatible URL field, metadata SSRF stripping over IPC, `IPC.llmEnd` error on oversized LLM payload, sandboxed CSP PDF export, and `.bak`/`.corrupt` deletion on `career:reset`.
  - `verify-career-transformation.mjs`: Passed (`ok: true`).
  - `verify-durability-and-documents.mjs`: Passed (`ALL_DURABILITY_AND_REAL_DOC_E2E_PASSED`).
  - `verify-career-experience-matrix.mjs`: Passed (`CAREER_EXPERIENCE_MATRIX_E2E_PASSED`).
  - `verify-complete-lifecycle.mjs`: Passed (`COMPLETE_LIFECYCLE_E2E_PASSED`).
  - `verify-interview-mode.mjs`: Passed (`0` page errors).
  - `verify-live-interview-context.mjs`: Passed (`LIVE_INTERVIEW_E2E_PASSED`).
  - `verify-cv-studio-preview.mjs`: Passed (`CV_STUDIO_PREVIEW_E2E_PASSED`).
  - `verify-consolidation.mjs`: Passed (`SETTINGS_CONSOLIDATION_E2E_PASSED`).

---

## Honest Scope & Remaining Limitations

- **Untested in headless Linux CI:** Physical microphone/speaker hardware capture (`AudioEngine` browser media hardware streams), live third-party cloud LLM/STT API keys (`OpenAI`, `Anthropic`, `Gemini`, `Groq`, `Fireworks`), and native macOS/Windows installers/system print dialogs (print IPC was verified up to hidden sandboxed window + `career:export-file` `printToPDF` under Xvfb; native OS print spoolers were not exercised interactively).
- **`impeccable` CLI:** `which impeccable` returned not installed on this machine, so static checks relied on `eslint` and TypeScript.
- **Deferred Architecture Items:** Migrating `ScriptProcessorNode` to `AudioWorklet`, optional persistent history for ordinary non-interview chats, and an all-in-one local app-data wipe button (`settings.json` + Whisper model cache alongside `career-profile.json`) remain planned roadmap items.
