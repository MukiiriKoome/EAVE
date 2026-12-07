# Eave — System-Wide Audit Coverage Register

**Audit Date:** 2026-12-07
**Baseline Commit:** `596b0fa` (`main`)

---

## 1. Feature & Area Coverage Matrix

| Application Surface | Inspected Statically | Executed Live / Automated | Gaps Not Verified Directly |
| :--- | :--- | :--- | :--- |
| **App Startup & Fresh Profile Creation** | `index.ts`, `settings.ts`, `settingsPersistence.ts`, `ControlApp.tsx` | **Yes** (`audit-system-wide-journeys.mjs`: measured `3685ms` cold start, `initialFiles`, disabled `#prompt-input`) | Native OS installer first-launch flows on macOS Gatekeeper & Windows SmartScreen |
| **Onboarding Flow & Gating** | `OnboardingModal.tsx`, `providers.ts`, `AudioCheck.tsx` | **Yes** (`audit-system-wide-journeys.mjs`, `audit-lifecycle-gaps.mjs`: reproduced `openai-compatible` deadlock & combobox click interception) | Real HuggingFace Whisper model download UX over slow/metered networks inside Onboarding |
| **Normal Closing, Tray & Quitting** | `index.ts`, `windows.ts`, `tray.ts`, `ControlApp.tsx` | **Yes** (`audit-system-wide-journeys.mjs`, `audit-lifecycle-gaps.mjs`: close+reopen, close main while overlay open) | Actual macOS Dock/tray & Windows tray native interactions (Linux Xvfb tested) |
| **Crash / SIGKILL Recovery & Writes** | `careerStore.ts`, `careerRecoveryStore.ts`, `settingsPersistence.ts`, `originalDocuments.ts`, `diagnostics.ts` | **Yes** (`audit-system-wide-journeys.mjs` SIGKILL mid-stream, `.bak` corrupt settings recovery; `verify-durability-and-documents.mjs`) | Power-loss mid-`writeFileDurable` on `originals/` (`commitOriginalDocument` non-atomic gap confirmed by code inspection) |
| **Packaging, Uninstall & Reinstall** | `electron-builder.yml`, `package.json`, `settings.ts`, `safeStorage` usage | **No** (read-only audit prohibited modifying host OS / packages) | Live execution of NSIS `.exe`, `.deb`, AppImage, and `.dmg` installers & uninstallers |
| **Ordinary Conversations & AI Providers** | `LivePanel.tsx`, `ipc.ts`, `llm/{index,liveStreamCore,prompt,budget,summarizer,providerService}` | **Yes** (`audit-system-wide-journeys.mjs`: Mock Ollama chat, 503 failure, restart volatility; 130 unit tests) | Live real API keys (`OpenAI`, `Anthropic`, `Gemini`, `Groq`, `Fireworks`) |
| **Interview Practice Mode** | `InterviewPrepWorkspace.tsx`, `InterviewRoomPanes.tsx`, `interviewEngine.ts`, `interview.ts`, `interviewPrompt.ts` | **Yes** (`verify-interview-mode.mjs`, `verify-career-transformation.mjs`, `tests/interviewMode.test.ts`) | Real-time mid-session provider switch `ollama -> cloud` in live E2E (proven in static inspection) |
| **Live Interview Mode** | `LiveInterviewSetupPanel.tsx`, `liveInterviewContext.ts`, `liveSessionPersistence.ts` | **Yes** (`verify-live-interview-context.mjs`, `verify-complete-lifecycle.mjs`, `tests/liveInterviewContext.test.ts`) | Live interview with physical microphone + desktop Zoom/Teams speaker audio bleed |
| **Floating Overlay & Screen Protection** | `OverlayApp.tsx`, `windows.ts`, `overlayBoundsPersistence.ts`, `platform.ts`, `privacyStatus.ts` | **Yes** (`audit-system-wide-journeys.mjs` bounds, click-through, secret isolation, RSS visible/hidden; `verify_phase6_overlay.mjs`) | Windows `WDA_EXCLUDEFROMCAPTURE`, macOS `ScreenCaptureKit` share test, real multi-monitor fractional DPI, Wayland/KWin screencast rule test |
| **Audio Capture, VAD & STT** | `audio.ts`, `audioUtils.ts`, `pipeline.ts`, `localWhisperClient.ts`, `localWhisper.worker.ts`, `stt/*` | **Partial** (Unit tests for `AudioEngine` & `Pipeline` race/cancel; `localWhisper` worker bundles inspected) | Physical microphone capture, loopback audio on macOS/Windows, real WebWorker WASM transcription timings |
| **CV Studio, Import, Export & Print** | `CareerWorkspace.tsx`, `CvImportModal.tsx`, `CvAiImport.tsx`, `EditCVPanel.tsx`, `documents/*`, `cvMarkdown.ts` | **Yes** (`verify-cv-studio-preview.mjs`, `verify-career-transformation.mjs`, `verify-durability-and-documents.mjs`, `audit-lifecycle-gaps.mjs` reproducing `Print CV` failure) | Real external Acrobat PDFs with exotic fonts/scans; native `pdftoppm`/`tesseract` missing-binary behavior live |
| **Career Memory & AI Workflows** | `CareerMemoryPanel.tsx`, `careerContext.ts`, `careerWorkflows.ts`, `careerLlm.ts` | **Yes** (`tests/careerModeTransformation.test.ts`, `verify-career-transformation.mjs`) | Real AI workflow response streaming in `CvAiImport` UI (note `prompt()` bug confirmed statically) |
| **Backup, Archive & Data Reset** | `BackupSyncPanel.tsx`, `careerArchive.ts`, `careerStore.ts`, `careerLifecycle.ts` | **Yes** (`verify-career-experience-matrix.mjs`, `verify-complete-lifecycle.mjs`, `audit-lifecycle-gaps.mjs` reproducing `.bak` retention after Reset Career) | Real-world archive restoration across different future app versions (`schemaVersion >= 3`) |
| **Settings, Shortcuts & Privacy Controls** | `SettingsPanel.tsx`, `AiProvidersPanel.tsx`, `settings.ts`, `ipc.ts` | **Partial** (`verify-consolidation.mjs`, `tests/settingsConsolidation.test.ts`) | Linux GNOME Keyring / macOS Keychain / Windows DPAPI decryption after OS user/password migration |
| **UI/UX & Accessibility Craft** | All `src/renderer/src/**/*.tsx` + `index.css` + Apple/Impeccable guidance | **Yes** (`impeccable detect --json` full scan; Playwright locator/pointer interception reproduction in Onboarding) | Automated React DOM / screen-reader (`axe-core`) suite across updated UI routes (`tools/ui-audit.mjs` outdated) |

---

## 2. Executed Verification Summary

| Check / Suite | Outcome | Key Observed Evidence |
| :--- | :--- | :--- |
| **`npm test`** (`tests/core.test.ts` + all 12 companion test suites, post-`596b0fa`) | **PASS (130/130)** | `0` failed, `0` skipped, `35.2s` runtime in isolated Node test runner. |
| **`impeccable detect --json` across all `src/renderer/src` `.tsx`/`.css`** | **1 warning** | Only `src/renderer/src/index.css:796` (`"overused-font"` `"Inter"`); zero component-level antipattern flags across `.tsx` files. |
| **`audit-system-wide-journeys.mjs` (`xvfb-run -a`, disposable `tmpdir` profiles)** | **PASS (Exit 0)** | Proved cold start `3685ms`; `#prompt-input` disabled on fresh launch (`interview` default); settings & `career` survive close & `SIGKILL`; ordinary chat vanishes on close (`ordinaryConversationSurvived: false`); overlay DOM leak-free (`overlayHasSecrets: false`); hidden overlay holds `744.1 MB` RSS (`7` processes); corrupt `settings.json` recovers from `.bak` (`"meeting"`). |
| **`audit-lifecycle-gaps.mjs` (`xvfb-run -a`, disposable `tmpdir` profiles)** | **PASS (Exit 0)** | Reproduced `OnboardingModal` `OpenAI-compatible` dropdown pointer interception + missing Base URL (`continueDisabled: true`), `Reset Career` leaving deleted marker in `career-profile.json.bak` (`bakRetainsDeletedNameAfterReset: true`), and `Print CV` failing (`"Please allow popups to print"`). |
| **8 Existing + New Career/Interview Electron E2E Suites** (executed right before `596b0fa` commit with identical code) | **8 PASS, 1 Legacy Fail** | `verify-career-transformation.mjs` (`60,987`-byte valid PDF export), `verify-cv-studio-preview.mjs`, `verify-consolidation.mjs`, `verify-live-interview-context.mjs`, `verify-interview-mode.mjs`, `verify-complete-lifecycle.mjs`, `verify-career-experience-matrix.mjs`, `verify-durability-and-documents.mjs` all passed (`verify-career-studio.mjs` Dec 5 legacy script failed on superseded popout viewer assertion). |

---

## 3. Known Limitations & Remaining Unverified Risks

1. **OS Platform Boundaries Not Executable Here (Linux Headless Xvfb Only):** Windows `WDA_EXCLUDEFROMCAPTURE` & NSIS uninstaller behavior, macOS `NSWindowSharingNone` vs ScreenCaptureKit & Dock `hideFromDock` / `window-all-closed` runtime behavior, and real Wayland / KWin PipeWire screencast exclusion rules were verified from source code only.
2. **Hardware Audio & Real External API Calls:** Real laptop microphone + speaker acoustic echo bleed, mid-call USB headset disconnect events, Local Whisper WASM live download latency, and external cloud HTTP `401`/`429`/timeout behaviors rely on code path analysis and local mock servers.
3. **Host Safety Compliance:** User profile `~/.config/keet`, live dev server processes, and installed binaries were untouched throughout all tests.
