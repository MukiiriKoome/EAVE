# Eave — System-Wide Audit Improvement Roadmap

**Audit Reference:** [system-wide-product-audit.md](file:///home/starnex/Documents/keet/docs/research/system-wide-product-audit.md)  
**Tracker:** [system-wide-remediation-tracker.md](file:///home/starnex/Documents/keet/docs/research/system-wide-remediation-tracker.md)  
**Wave 1–6 Implementation Report:** [system-wide-remediation-implementation-report.md](file:///home/starnex/Documents/keet/docs/research/system-wide-remediation-implementation-report.md)  
**Wave 1–6 Verification Report:** [system-wide-remediation-verification-report.md](file:///home/starnex/Documents/keet/docs/research/system-wide-remediation-verification-report.md)  
**Baseline Commit:** `596b0fa` (`main`)

> [!NOTE]
> **Remediation Status (Waves 1–6 Complete):** All 19 P0/P1 findings (`F-01`–`F-19`) and all 26 P2/P3 improvements (`P2-01`–`P2-20`, `P3-01`–`P3-06`), including previously deferred items (local-first ordinary conversation persistence, `AudioWorklet` capture migration, surfaced OCR warnings, and unified Erase All Local Data), have now been implemented and verified. See the verification report for exact test results and Linux headless environment constraints.

---

## Dependency Order & Execution Streams

Work executed across Waves 1–3, prioritizing consent/destination enforcement and atomic storage guarantees prior to lifecycle recovery, cross-feature consistency, UI/a11y polish, and automated E2E/unit gating.

---

## Stream 1 — Critical Data Integrity & Security (Wave 1) — **COMPLETED**

| Item | Status | Affected Files / Systems | Verification |
| :--- | :--- | :--- | :--- |
| **Enforce external AI consent across `llm:summarize` & Cloud STT** (`F-01`, `F-02`) | **DONE** | `src/main/ipc.ts`, `src/shared/liveInterviewContext.ts`, `src/shared/types.ts`, `src/shared/ipcValidation.ts`, `src/renderer/src/lib/stt.ts`, `src/renderer/src/lib/pipeline.ts` | `tests/postAuditRemediation.test.ts` (unconsented summary + cloud STT blocked when protected context/consent off; ordinary non-protected cloud chat & loopback Ollama allowed). |
| **Loopback verification for Ollama bypass + SSRF URL checks** (`F-11`) | **DONE** | `src/shared/providers.ts`, `src/shared/ipcValidation.ts`, `src/main/llm/providerService.ts`, `src/shared/liveInterviewContext.ts`, `src/main/llm/careerLlm.ts`, `src/main/interviewEngine.ts` | `tests/postAuditRemediation.test.ts` + `verify-post-audit-remediation.mjs` (`169.254.169.254`, `file://`, `javascript:` rejected; remote Ollama treated as external). |
| **Atomic `originals/` writes, refcounted deletion & rollback on `.zip` restore** (`F-07`, `F-08`) | **DONE** | `src/main/documents/originalDocuments.ts`, `src/main/documents/careerArchive.ts`, `src/renderer/src/career/CareerWorkspace.tsx`, `src/main/ipc.ts` | `tests/postAuditRemediation.test.ts` (SHA-256 verification before skip, temp+rename atomic write, `.zip` restore rollback on save failure, refcounted deletion). |
| **Wipe `.bak` / `.corrupt` / backup remnants on `Reset Career & Documents`** (`F-05`) | **DONE** | `src/main/careerStore.ts` (`resetCareerProfile`, `persistCareerProfile`) | `tests/postAuditRemediation.test.ts` + `verify-post-audit-remediation.mjs`. |
| **Future schema version rejection** | **DONE** | `src/main/careerStore.ts`, `src/main/documents/careerArchive.ts` | `tests/postAuditRemediation.test.ts` rejects `schemaVersion > CAREER_SCHEMA_VERSION` with upgrade guidance. |
| **Lock down PDF export sandbox, print IPC, doc viewers & overlay IPC privileges** (`F-10`, `F-18`) | **DONE** | `src/main/ipc.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/shared/api.ts` | `verify-post-audit-remediation.mjs` (`javascript: false`, `<meta>` CSP, `will-navigate` deny on PDF & HTML doc viewer, `["control"]`-only overlay protection IPCs). |

---

## Stream 2 — Application Lifecycle & Recovery (Wave 1 -> Wave 2) — **MOSTLY COMPLETED**

| Item | Status | Affected Files / Systems | Verification / Notes |
| :--- | :--- | :--- | :--- |
| **Run session recovery on window close & persist Practice pending submission pre-LLM** (`F-13`) | **DONE** | `src/main/windows.ts`, `src/main/interviewEngine.ts` | `controlWindow.on("closed")` invokes `recoverActiveSessionsInStore()`; `submitInterviewAnswerWithTransport` persists `lastFailedSubmission` before transport while leaving `session.answers` untouched on mid-flight invalidation (`tests/interviewMode.test.ts`). |
| **Add `render-process-gone` recovery & close aux viewer windows** (`F-14`) | **DONE** | `src/main/windows.ts`, `src/main/ipc.ts` | Rate-limited control reload + overlay recreate on crash; `trackAuxWindow` closes doc viewers with `controlWindow`. |
| **`fsyncSync` on `settings.json` & prune orphan staging `.bin`** | **DONE** | `src/main/settingsPersistence.ts`, `src/main/documents/originalDocuments.ts` | Verified by `npm run typecheck` + `npm test`. |
| **Optional/bounded Ordinary Conversation persistence (`P2-03`)** | **DONE (Wave 2)** | `src/main/conversationStore.ts`, `src/shared/ipcValidation.ts`, `src/main/ipc.ts`, `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/control/ControlApp.tsx`, `src/renderer/src/control/SettingsPanel.tsx` | Bounded local `conversation-history.json` (`<=50` turns, `<=20` answers), secret redaction, `"interview"` exclusion, retention toggle & clear control (`tests/postAuditRemediation.test.ts` + E2E J2). |

---

## Stream 3 — Core Functionality Fixes (Wave 2) — **MOSTLY COMPLETED**

| Item | Status | Affected Files / Systems | Verification / Notes |
| :--- | :--- | :--- | :--- |
| **Fix Print CV via Main IPC & replace `window.prompt()` in `CvAiImport`** (`F-06`, `F-09`) | **DONE** | `src/renderer/src/career/CareerWorkspace.tsx`, `src/renderer/src/career/MasterCV.tsx`, `src/main/ipc.ts`, `src/renderer/src/career/CvAiImport.tsx` | Routed through `IPC.careerPrintCv`; inline `<Dialog>` replaces native `prompt()`. |
| **Fix `llm:start` oversized hang, non-`interview` context drop & archived CV validation** (`F-15`, `F-16`) | **DONE** | `src/main/ipc.ts`, `src/main/llm/prompt.ts`, `src/shared/interview.ts`, `src/main/interviewEngine.ts`, `src/renderer/src/career/InterviewPrepWorkspace.tsx` | `verify-post-audit-remediation.mjs` + `tests/postAuditRemediation.test.ts`. |
| **Fix Audio/STT ordering race, disconnect pause, Practice/Live audio pause & Local Whisper worker reset** (`F-17`) | **DONE** | `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/localWhisperClient.ts`, `src/renderer/src/lib/interviewSessionController.ts`, `src/renderer/src/control/ControlApp.tsx` | `tests/postAuditRemediation.test.ts` (chronological STT ordering + `onAllSourcesDisconnected`). |
| **Markdown cleared optional field preservation** | **DONE** | `src/shared/cvMarkdown.ts` | `tests/postAuditRemediation.test.ts`. |
| **Migrate `ScriptProcessorNode` -> `AudioWorklet` & surfaced OCR page-limit/missing-tool warnings (`P3-05`, `F-17`)** | **DONE (Waves 3 & 5)** | `src/assets/vadCaptureWorklet.js`, `src/renderer/src/lib/audio.ts`, `src/main/documents/pdfParser.ts`, `src/main/documents/extractDocument.ts` | Off-thread `AudioWorkletNode` with `ScriptProcessorNode` fallback + `pdftoppm`/`tesseract` & 6-page OCR warnings (`npm run build` + `tests/postAuditRemediation.test.ts`). |

---

## Stream 4 — Cross-Feature Integration (Wave 2) — **COMPLETED**

| Item | Status | Affected Files / Systems | Verification |
| :--- | :--- | :--- | :--- |
| **Re-evaluate consent live across mid-session provider switches & sync modal reset** (`F-12`) | **DONE** | `src/main/interviewEngine.ts`, `src/renderer/src/control/LiveInterviewSetupPanel.tsx`, `src/renderer/src/career/CreateVersionPanel.tsx`, `src/renderer/src/career/SyncFromMasterModal.tsx` | `tests/postAuditRemediation.test.ts` + Electron E2E runs. |
| **Suppress hidden overlay sync & align bounds/panic/reset state** | **DONE** | `src/main/ipc.ts`, `src/main/windows.ts` | `moved` bounds saved; `overlay-hidden`/`overlay-shown` emitted; `resetOverlayWindowBoundsToDefault` called on `settings:reset`; `overlayPush` skips hidden overlay IPC until opened. |

---

## Stream 5 — UX, Accessibility & Tooling (Wave 2 -> Wave 3) — **MOSTLY COMPLETED**

| Item | Status | Affected Files / Systems | Verification / Notes |
| :--- | :--- | :--- | :--- |
| **Onboarding `OpenAI-compatible` URL + skip persistence + OS shortcuts & Portal Combobox** (`F-03`, `F-04`) | **DONE** | `src/renderer/src/components/OnboardingModal.tsx`, `src/renderer/src/components/Combobox.tsx` | `verify-post-audit-remediation.mjs` (skip persists `completed: true`; Combobox portals above dialogs and supports typing). |
| **Fix `Disclosure`, `SettingRow`, `CommandPalette`, `Toast`, `SettingsPanel`, narrow composer & `QuickInterviewPickerDialog`** (`F-18`) | **DONE** | `Disclosure.tsx`, `ui.tsx`, `SettingsPanel.tsx`, `LivePanel.tsx`, `InterviewRoomPanes.tsx` | Verified via `npm run typecheck`, `npm run lint`, and full Electron UI E2E suite. |
| **Repair `tools/ui-audit.mjs` & add regression suite** (`F-19`) | **DONE** | `tools/ui-audit.mjs`, `tests/postAuditRemediation.test.ts`, `tests/core.test.ts` | Updated route/tab selectors & fail-on-skipped check in `tools/ui-audit.mjs`; 135/135 unit tests pass. |
| **Unified "Erase All Local Data" (`P2-20`)** | **DONE (Wave 6)** | `src/main/ipc.ts`, `src/main/settings.ts`, `src/main/diagnostics.ts`, `src/main/conversationStore.ts`, `src/main/careerStore.ts`, `src/renderer/src/control/SettingsPanel.tsx`, `src/renderer/src/control/ControlApp.tsx` | `IPC.appEraseAllData` with two-step confirmed Privacy UI clears settings, career, originals, conversations, diagnostics, and `.bak`/`.corrupt` siblings (`verify-all-9-journeys.mjs` J9). |
