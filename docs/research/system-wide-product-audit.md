# Eave — System-Wide Product, Lifecycle, Reliability & UX Audit

**Audit Date:** 2026-12-07
**Repository / Commit Audited:** `b-aragu/EAVE` (`main` at `596b0fa`)
**Audit Mode:** Strictly Read-Only (no `src/`, `tests/`, packaging, or `~/.config/keet` user data modified)
**Methodology:** Static source inspection across main, preload, shared, and renderer processes; full-app Impeccable static UI audit; `npm test` (130/130 tests); and controlled headless Electron + Playwright tests against disposable temporary profiles (`xvfb-run -a`).

---

## 1. Executive Summary

Eave has a strong foundation in its newer Career durability systems (`career-profile.json` atomic `fsync` writes, `.bak` backup recovery, immutable original document storage with path-traversal protection, `StartupRecoveryBanner` interrupted-session detection, and live Career Memory context governance). However, viewing Eave **from the perspective of an everyday first-time user from install through daily work, crashes, and uninstall** exposes serious gaps in **privacy/consent enforcement**, **first-run ergonomics**, **real-time audio/STT reliability**, **session/conversation durability**, **document printing/recovery**, and **cross-platform lifecycle consistency**:

- **Overall Health Verdict:** **Functional Core / Needs Targeted System Hardening Before Broad Release.** Career CRUD and Interview Practice state machines are well-tested, while privacy consent boundaries (`llm:summarize` and Cloud STT), live audio/STT concurrency, first-run onboarding (`interview` default lock + `openai-compatible` deadlock), Print CV (`window.open` denial), and macOS/overlay lifecycle consistency contain **2 P0** (`F-01`–`F-02`) and **17 P1** (`F-03`–`F-19`) confirmed defects alongside **20 P2** and **6 P3** issues.
- **Confirmed Severity Breakdown:**
  - **P0 (Critical):** **2** (`F-01` external AI consent bypass in background rolling summarization `llm:summarize`; `F-02` unconsented raw audio transmission in Cloud STT `stt:transcribe` when external AI consent is disabled).
  - **P1 (High):** **17** (`F-03`–`F-19`: first-launch disabled composer; onboarding `openai-compatible` deadlock + dialog click interception; Reset Career leaving full deleted data in `career-profile.json.bak`; Print CV always failing via denied `window.open`; non-atomic `originals/` binary writes with `existsSync` skip + shared SHA-256 deletion corrupting siblings; non-atomic `.zip` archive restore leaving orphaned `originals/`; `CvAiImport` calling unsupported `window.prompt()`; `data:text/html` PDF export missing CSP & navigation guards; SSRF/unvalidated custom endpoint URLs & Ollama remote URL consent bypass; mid-session provider/consent switch bypass; macOS `window-all-closed` leaving active sessions stuck as `"active"`; missing `render-process-gone` crash recovery; `llm:start` silent UI hang on oversized payloads; non-`interview` mode dropping `sessionContext` when `liveSnapshot` is locked + missing Interview CV quality check; Practice/live audio collision + out-of-order/un-cancellable STT & audio disconnect stuck state; broken `Disclosure` nested interactive button + permissive `http://` external URL allowlist; false-green `tools/ui-audit.mjs`).
  - **P2 (Medium):** **20**
  - **P3 (Low):** **6**

---

## 2. Application Architecture Map

Eave is an Electron + React + TypeScript desktop application (`electron-vite`) composed of four runtime contexts:

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Main Process (src/main/index.ts)                                           │
│  ├── Window Manager (src/main/windows.ts): controlWindow + overlayWindow   │
│  ├── IPC Router (src/main/ipc.ts) + safeIpc/assertTrustedSender            │
│  ├── Stores: settings.ts / settingsPersistence.ts / careerStore.ts /       │
│  │           careerRecoveryStore.ts / diagnostics.ts / overlayBoundsPersistence
│  ├── AI & STT: llm/{index,liveStreamCore,prompt,budget,summarizer,careerLlm}│
│  │             stt/{index,coordinator} + interviewEngine.ts                │
│  └── Documents: documents/{extractDocument,pdfParser,docxParser,txtParser, │
│                             originalDocuments,careerArchive}               │
└───────────────▲───────────────────────────────────────▲────────────────────┘
                │ contextBridge (src/preload/index.ts)  │ IPC push/sync
┌───────────────┴───────────────────────┐ ┌─────────────┴────────────────────┐
│ Control Renderer (control.html)       │ │ Overlay Renderer (overlay.html)  │
│  ├── ControlApp.tsx + useStore (Zustand│ │  ├── OverlayApp.tsx              │
│  ├── LivePanel / LiveInterviewSetup   │ │  ├── AnswerMarkdown.tsx          │
│  ├── InterviewRoomPanes               │ │  └── Minimal UI (<ToastViewport>)│
│  ├── SettingsPanel / OnboardingModal  │ └──────────────────────────────────┘
│  ├── CareerWorkspace / CvImportModal  │
│  ├── AudioEngine (ScriptProcessor VAD)│
│  └── Pipeline -> localWhisper.worker  │
│      (lazy 2MB transformers + 21MB wasm│
└───────────────────────────────────────┘
```

### Conflicting Sources of Truth & Architectural Smells
1. **Two Consent Models:** `allowExternalAiProcessing` in `career-profile.json` gates `llm:start` (`evaluateLiveExternalConsent`), `career:run-workflow`, and `interview:*`, yet **never** gates `llm:summarize` (`src/main/ipc.ts:548`) or `stt:transcribe` (`src/main/ipc.ts:350`). Meanwhile, per-session `liveSnapshot.externalAiConsented` / `interviewSession.externalAiConsented` freezes `"ollama"`'s implicit bypass permanently even if the user switches to OpenAI/Anthropic mid-session.
2. **Legacy Profile & Context Fields:** `settings.json` still carries unused legacy `context.role`, `context.resume`, and `profile.{role,background,skills,ongoingContext}` fields alongside active `career-profile.json`, producing dual cleanup banners (`SettingsPanel.tsx:1353, 1688`).
3. **Dual CV Editing Surface Disparity:** Inline Markdown editing in `CareerWorkspace.tsx` autosaves crash drafts (`career-recovery.json` + `localStorage`), whereas structured `EditCVPanel` / `CreateVersionPanel` / `SyncFromMasterModal` hold unsaved form edits solely in local React state.
4. **Print vs Export PDF Split:** `Export PDF` renders via main-process headless `BrowserWindow.printToPDF()` (`src/main/ipc.ts:1419`), while `Print CV` calls renderer `window.open()` (`CareerWorkspace.tsx:1294`), which main's `setWindowOpenHandler` unconditionally denies (`windows.ts:119`).

---

## 3. Complete Feature Inventory

| Feature | Entry Point | UI Components | State Owner | Persistence | Dependencies | Permissions | Failure Handling | Recovery | Tests |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **App Startup & Onboarding** | App launch; Settings -> Setup guide | `OnboardingModal.tsx`, `ControlApp.tsx` | Main `settings` + local React state | `userData/settings.json` (on save/skip) | `providers.ts`, `AudioCheck.tsx` | Mic / system check | Step 1 blocks Continue; `OpenAI-compatible` deadlocked (P1) | Skip button; reopen from Settings | Unit (`settingsConsolidation`), E2E (`verify-consolidation`, `audit-system-wide-journeys`, `audit-lifecycle-gaps`) |
| **Ordinary Conversations** | `Live` tab (`persona !== "interview"`) | `LivePanel.tsx`, `ControlApp.tsx`, `AnswerMarkdown.tsx` | Zustand `useStore` + `Pipeline` in-memory | **Volatile (None on disk)** | Selected LLM provider, `contextModes.ts`, optional Career Memory | None (typing); Media (voice) | Provider errors shown in banner; oversized payload hangs silently (P1) | Retry / Regenerate / Clear; **lost on close/crash** | `tests/core.test.ts`, `audit-system-wide-journeys.mjs` |
| **Rolling Summaries** | Automatic background trigger in `Pipeline` | `LiveStatusCompound` in `LivePanel.tsx` | `Pipeline.rollingSummary` + `useStore` | **Volatile (None on disk)** unless Live Interview saved | Active LLM provider via `IPC.llmSummarize` | **No external consent check (P0)** | Cooldown backoff; secret/oversize schema validation | Retried automatically on later turns | `tests/core.test.ts` (Phase 6/7) |
| **Audio Capture & VAD** | `Start listening` / `Audio & capture` test | `LivePanel.tsx`, `AudioCheck.tsx`, `AudioChannelDots` | `AudioEngine` (`lib/audio.ts`) + Zustand | Device ID & VAD thresholds in `settings.json` | Chromium `getUserMedia`, `getDisplayMedia`, main `setDisplayMediaRequestHandler` | Mic (`media`), Screen/Audio (`display-capture`) | Single-source fallback; full disconnect stuck `listening: true` (P1) | Pause/Stop & Restart listening | Unit (`AudioEngine`, `Pipeline`), manual hardware only |
| **Speech-to-Text (STT)** | Triggered per VAD utterance | Transcript feed in `LivePanel.tsx` | `Pipeline` (`MAX_INFLIGHT_TRANSCRIPTIONS = 3`) | **Volatile** (or Live Interview transcript if opted in) | Local Whisper worker (`transformers.web` + `ort-wasm`) or Cloud Whisper | Cloud OpenAI/Groq unconsented (P0); HuggingFace CDN download | Timeout (20s cloud / 60s local); worker crash respawns; cancel leaves worker running (P1) | Next utterance; no auto-fallback | `tests/stage5Hardening.test.ts` |
| **Live Interview Mode** | `Live` tab (`persona === "interview"` default) | `LiveInterviewSetupPanel.tsx`, `LivePanel.tsx`, `StartupRecoveryBanner.tsx` | Zustand `sessionContext.liveInterviewContext` + `career-profile.json` | Snapshots + optional recap/transcript synced to `career-profile.json` (up to 50) | Selected CV/Career Memory, consent check, `liveSessionPersistence.ts` | Mic + Screen capture + external AI consent | `live-interview:upsert-session` atomic write; macOS window close leaves `"active"` (P1) | `StartupRecoveryBanner` on next restart | `tests/liveInterviewContext.test.ts`, `verify-live-interview-context.mjs`, `verify-complete-lifecycle.mjs` |
| **Interview Practice Mode** | `Career -> Interview prep -> Start Interview` or Command Palette | `InterviewPrepWorkspace.tsx`, `InterviewRoomPanes.tsx`, `InterviewReportView.tsx`, `LivePanel.tsx` | `activeInterviewSession` in Zustand + `career-profile.json` | Saved in `career-profile.json` (`interviewConfigs`, `interviewSessions`) | Selected LLM, `interviewEngine.ts`, `interviewPrompt.ts` | External AI consent (if cloud) | `lastFailedSubmission` preserves answer after LLM error; SIGKILL mid-eval loses in-flight answer | `Pause/Resume` or `StartupRecoveryBanner`; retry button | `tests/interviewMode.test.ts`, `verify-interview-mode.mjs`, `verify-career-transformation.mjs` |
| **Floating Overlay** | `Cmd/Ctrl+\`, Tray, Top-bar button | `OverlayApp.tsx` | Main `overlayWindow` + stripped sync (`overlay:sync`) | Bounds/opacity/flags in `settings.json` (`0o600` un-fsynced) | `windows.ts`, `overlayBoundsPersistence.ts`, `privacyStatus.ts` | Always-on-top, optional `contentProtection` (platform-dependent) | No `render-process-gone` recovery (P1); Wayland positioning limits | Toggle off/on recreates if destroyed | `tests/stage5Hardening.test.ts`, E2E `verify_phase6_overlay.mjs`, `audit-system-wide-journeys.mjs` |
| **CV Studio (Master & Versions)** | `Career -> CV Studio` | `CareerWorkspace.tsx`, `EditCVPanel.tsx`, `CreateVersionPanel.tsx`, `SyncFromMasterModal.tsx`, `CVRenderer.tsx` | `CareerWorkspace` React state -> main `careerStore.ts` | `career-profile.json` (fsync atomic + `.bak`) + `career-recovery.json` (Markdown only) | `cvMarkdown.ts`, `careerLocalAnalysis.ts`, `careerLifecycle.ts` | Local filesystem (`originals/`, exports) | `Save failed` header + toast; Print CV broken via `window.open` (P1) | Version history (15 snapshots); Archive/Restore; Draft recovery | `tests/cvStudioRefinement.test.ts`, `tests/careerExperiencePolish.test.ts`, `verify-cv-studio-preview.mjs`, `verify-career-experience-matrix.mjs` |
| **Document Import, Preview & Export** | `Import CV` / `Upload CV`, `Export` | `CvImportModal.tsx`, `CvAiImport.tsx`, `CareerWorkspace.tsx` | Staging files in `career/staging/` + `pendingCvImport` | Preserved raw bytes in `career/originals/<id>` (non-atomic `wx`, P1) | `pdfParser.ts`, optional `pdftotext`/`pdftoppm`/`tesseract`, `docxParser.ts`, `printToPDF` | OS open/save dialog, optional AI consent (`CvAiImport`) | Stage recovery banner; missing OCR binaries fail silently; `CvAiImport` Merge calls `window.prompt()` (P1) | Re-pick file in `StartupRecoveryBanner` | `tests/cvImport.test.ts`, `tests/careerDurabilityAndDocuments.test.ts`, `tests/careerModeTransformation.test.ts`, `verify-durability-and-documents.mjs`, `verify-career-transformation.mjs` |
| **Career Memory & AI Workflows** | `Career -> Career memory`, `Improve`, `Interview prep` prep notes | `CareerMemoryPanel.tsx`, `ImproveWithAIPanel.tsx`, `InterviewPrepWorkspace.tsx` | `career-profile.json` (`careerContext`, `pendingSuggestions`, `materials`) | `career-profile.json` | `careerContext.ts`, `careerWorkflows.ts`, `careerLlm.ts` | `allowExternalAiProcessing` / per-request confirmation | `ai-suggested` isolated from prompts until confirmed | Edit/Confirm/Reject/Delete; Reset Memory | `tests/career.test.ts`, `tests/careerLlm.test.ts`, `tests/careerModeTransformation.test.ts` |
| **Backup, Archive & Restore** | `Career -> Backup & sync` | `BackupSyncPanel.tsx` | Export/inspect/commit in main (`careerArchive.ts`) | `.zip` archive or `.json` backup at user-chosen path | `careerArchive.ts`, `originalDocuments.ts`, `careerStore.ts` | OS save/open file picker | CRC/traversal/size validation; partial restore leaves orphan `originals/` (P1) | Confirm overwrite dialog; backup comparison | `tests/careerDurabilityAndDocuments.test.ts`, `verify-complete-lifecycle.mjs` |
| **Settings, Privacy & Diagnostics** | Settings tab / gear / Diagnostics | `SettingsPanel.tsx`, `AiProvidersPanel.tsx` | Main `settings.ts` + `diagnostics.ts` | `settings.json` (un-fsynced atomic), `safeStorage` keys, `diagnostics.json` | Keyring (`safeStorage`), IPC validation | OS Keyring / Keychain / DPAPI (plaintext fallback on Linux) | Corrupt `settings.json` falls back silently to `.bak`; `diagnostics.json` wipes on error | `Reset app settings` (doesn't reset live overlay bounds) | `tests/settingsConsolidation.test.ts`, `verify-consolidation.mjs` |
| **Tray & Global Shortcuts** | OS tray icon / `Cmd/Ctrl+\`, `Shift+C`, `Shift+H`, `Return` | System Tray (`tray.ts`), Settings -> Shortcuts | Main `index.ts` (`globalShortcut`) | Shortcut settings in `settings.json` (custom UI bindings vs fixed main bindings) | Electron `globalShortcut`, `Tray` | OS hotkey registration (blocked on Wayland) | Silent registration failure on Live screen; no `toggleListen` hotkey | Re-register / view warning in Settings -> Shortcuts | `audit-system-wide-journeys.mjs` (partial), not automated in `tests/` |

---

## 4. Data Ownership & Persistence Map

| Data Artifact | Location on Disk | Format & Security | Atomic? | Backup / Corrupt Strategy | Cleared By |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **App Settings & Keys** | `userData/settings.json` | JSON (`0o600`); keys encrypted via `safeStorage` in `encryptedApiKeys`, or plaintext `apiKeys` if keyring unavailable | `.tmp` + rename (**no `fsyncSync`**) | `.bak` refreshed on valid save; bad primary moved to `.corrupt` (**no UI alert**) | `Reset app settings` (wipes settings + keys + diagnostics; preserves Career) |
| **Career Profile, CVs, Memory & Sessions** | `userData/career-profile.json` | JSON (`0o600`), schema v2 (`MasterProfile`) + v1 migration | `.tmp` + `fsyncSync` + rename | `.bak` + `.corrupt` + `.migrate-backup` | `Reset Career & Documents` (**bug: pre-reset data copied into `.bak`**) |
| **Unsaved Markdown & Import Staging Pointer** | `userData/career/career-recovery.json` + renderer `localStorage` | JSON (`0o600`) + browser `localStorage` | `.tmp` + `fsyncSync` + rename | None (invalid JSON returns empty recovery) | Save/Discard/Clear draft, Reset Career |
| **Immutable Original CV Binaries** | `userData/career/originals/<sha12>-<name>` | Raw PDF/DOCX/TXT (`0o600`) | **No** (direct open `"wx"` + `existsSync` skip guard) | None (reference-counting absent on delete) | Removing individual original (unlinks shared file!) or Reset Career |
| **Staged Import Files** | `userData/career/staging/<id>.{bin,json}` | Raw file + metadata JSON (`0o600`) | Two separate renames (**orphan `.bin` risk**) | Pruned after 72h (`.json` only) | Commit import, Cancel import, 72h TTL |
| **Diagnostics & Metrics** | `userData/diagnostics.json` | JSON (`0o600`), sanitized counts/timings only | `.tmp` + rename (**no `fsyncSync`**) | None (resets empty on JSON parse error) | `Clear diagnostics history` or `Reset app settings` |
| **Ordinary Chat History & Summaries** | Renderer `useStore` + `Pipeline` RAM only | In-memory arrays (`transcript <= 200`, `previousAnswers <= 20`, `history <= 40`) | N/A | N/A | End/New Session, Clear, App close/crash |
| **Local Whisper ONNX Weights** | Electron Chromium `IndexedDB` / `Cache/` | Downloaded from HuggingFace (`huggingface.co` / `hf.co`) | Chromium cache | Chromium cache eviction | Manual deletion of Chromium cache / `userData` |

---

## 5. Application Lifecycle Analysis

### A. Normal Closing & Reopening
- **Observed empirically (`audit-system-wide-journeys.mjs`):**
  - Settings (`llm.provider`, `context.persona`, `overlay.opacity`) and saved Career data survive normal close (`app.close()`) and reopen (`personaSurvived: "coding"`, `overlayOpacitySurvived: 0.78`, `ollamaSurvived: "ollama"`).
  - **Ordinary Conversations are completely lost on normal close** (`ordinaryConversationSurvived: false`), with zero close-time confirmation or history persistence notice.
  - **Linux & Windows quit trap:** Document preview windows (`documents:open-original` at `src/main/ipc.ts:818-884`) lack a parent window and are not closed in `controlWindow.on("closed")` (`windows.ts:329-339`), keeping the background Electron process alive after the user closes the main window.
  - **macOS `window-all-closed` session lock:** Closing `controlWindow` on macOS keeps the app running without invoking `will-quit` or `recoverActiveSessionsInStore()`. Active Practice or Live Interview sessions remain `status: "active"` in `career-profile.json`, hiding them from `StartupRecoveryBanner` (which only checks `"interrupted"` / `"paused"`) when reopened from the Dock (`activate`).

### B. Unexpected Termination (Crash / SIGKILL / Power Loss)
- **Observed empirically (`audit-system-wide-journeys.mjs`):**
  - During SIGKILL mid-stream (`"First part... "`), saved settings (`ollama`) and `career-profile.json` (`PRIVATE_CANDIDATE_NAME_777`) survived completely intact, while the partial streamed answer and active conversation disappeared (`streamedPartialAnswerSurvivedSigkill: false`).
- **Critical Crash Gaps Confirmed in Code:**
  1. `commitOriginalDocument` writes directly to `career/originals/<id>` (`originalDocuments.ts:363-367`). SIGKILL mid-write leaves a truncated binary that permanently blocks re-import/restore under the `existsSync(destPath)` guard.
  2. `commitStagedBackupRestore` writes originals sequentially before updating `career-profile.json`, leaving orphaned binaries in `originals/` on crash (`careerArchive.ts:783-811`).
  3. Interview Practice `submitInterviewAnswerWithTransport` (`interviewEngine.ts:590`) waits for the LLM call before persisting `career-profile.json`, losing in-flight answers on SIGKILL.
  4. Non-Markdown editors (`EditCVPanel`, `CreateVersionPanel`, `SyncFromMasterModal`) lack draft recovery.
  5. `controlWindow` and `overlayWindow` have zero `render-process-gone` handlers (`windows.ts`); a renderer crash leaves dead blank windows without recovery.

### C. Navigation Persistence
- Switching workspace tabs (`Live`, `Career`, `Settings`) preserves `LivePanel` audio/conversation state because `ControlApp.tsx` keeps panes mounted cleanly and `CareerWorkspace` persists `selectedCvVersionId` across `Career` <-> `Live` switches.
- However, `CreateVersionPanel` and `SyncFromMasterModal` remain mounted in `CareerWorkspace.tsx:2595, 2669` without resetting internal `useState` on reopen or target switch, leaking stale JD/target inputs across drafts. `LivePanel.tsx:424` similarly retains `recapNotes` across Live Interview sessions.

### D. Uninstallation & Reinstallation
- `electron-builder.yml` packages macOS (`dmg`, `zip`), Windows (`nsis`, default `deleteAppDataOnUninstall: false`), and Linux (`AppImage`, `deb`; note `rpm` is absent). There is **no auto-updater**.
- Removing Eave via OS package managers or dragging `.app`/AppImage to Trash **leaves the entire `userData` folder intact**, including `settings.json` (and any plaintext keys or OS keyring items), `career-profile.json` + `.bak`, `career/originals/*`, `diagnostics.json`, and 21MB+ Local Whisper WASM/ONNX model caches.
- Reinstalling cannot distinguish a fresh install from an existing profile: onboarding is silently skipped if previously dismissed, and old personal data immediately loads with zero user notification.

---

## 6. First-Time & Returning-User Journeys

### First-Time User Audit (Observed in `audit-system-wide-journeys.mjs` & `audit-lifecycle-gaps.mjs`)
1. **Launch time:** Cold launch with empty disposable `userDataDir` reached `#eave-readiness-chip` in **3,685 ms** (reopen in **4,399 ms**).
2. **Onboarding friction:**
   - Default provider is Anthropic (paid key, no model picker), while free-tier Google Gemini is listed first without being default.
   - Selecting `"OpenAI-compatible"` inside the onboarding combobox encountered **pointer interception by the dialog layout** (`<div class="mt-space-4">...</div> from <div id="root">...</div> subtree intercepts pointer events`) during click selection, and once selected via keyboard, `OnboardingModal` renders **no Base URL input** — leaving `Continue` permanently disabled (`continueDisabled: true`) even after pasting an API key!
   - Selecting `"Ollama"` marks readiness green (`localhost:11434`) without checking whether Ollama is running.
   - Reopening setup later and pressing `Esc` resets `onboarding.completed` back to `false` (`OnboardingModal.tsx:200`).
   - Step 3 hardcodes `Ctrl+\` on all platforms (`OnboardingModal.tsx:420`).
3. **Immediate post-onboarding wall (`promptDisabledOnFreshInstall: true`):**
   - Skipping or completing onboarding lands on `Live` with default persona `"interview"`.
   - `#prompt-input` is **disabled** (`placeholder="Complete Live Interview setup to ask questions…"`). A first-time user simply wanting to test asking Eave a question cannot type until they discover the mode dropdown (`Interview -> Meeting/Coding`) or upload a CV + fill a 30-char JD in `LiveInterviewSetupPanel`.

### Returning-User Journey
- Returning users see `#eave-readiness-chip`, their Career workspace, Interview configs/history, and `StartupRecoveryBanner` (if an interview/import/draft crashed cleanly or via `will-quit`), **but ordinary chat sessions vanish on every restart**.

---

## 7. Conversations & AI Integration Findings

1. **[P0] Background `llm:summarize` bypasses external AI consent (`src/main/ipc.ts:548-600`, `src/main/llm/summarizer.ts:122-226`)**: Every 8–10 conversation turns, `Pipeline.triggerSummaryIfEligible` transmits conversation history (including candidate answers and interview turns) to the configured cloud provider without ever reading `careerProfile.contextSettings.allowExternalAiProcessing`.
2. **[P0] Cloud STT (`stt:transcribe`) bypasses external AI consent (`src/main/ipc.ts:350-373`, `src/main/stt/index.ts:14-110`)**: Choosing OpenAI or Groq STT streams captured microphone/system audio buffers off-device with zero external-processing consent check.
3. **[P1] `llm:start` silent UI hang (`src/main/ipc.ts:429-432`)**: Failing `validateLlmRequest` (e.g., >32,000 char `focus` or >160,000 char total payload) returns before sending `IPC.llmEnd`, leaving `answering: true` permanently stuck.
4. **[P1] Non-interview mode drops session focus/instructions when `liveSnapshot` is set (`src/main/llm/prompt.ts:231-249, 288`)**: Both `liveSnapshot` AND `sessionCtx.focus`/`sessionCtx.instructions` are skipped when `liveSnapshot && careerAllowed && mode !== "interview"`.
5. **[P1] Remote endpoint & Ollama bypass (`src/shared/ipcValidation.ts:219-230`, `src/main/llm/providerService.ts:522`, `src/shared/liveInterviewContext.ts:1291`)**: Arbitrary URL schemes/LAN hosts pass into `fetch()` and `"ollama"` skips all external AI consent even when pointing to a remote host.
6. **[P2] Zero persistence & search for ordinary conversations (`src/renderer/src/store.ts:189-233`, `ControlApp.tsx:340`)**: Normal chat history is ephemeral across restarts.
7. **[P2] Mid-stream cancel draft mismatch (`src/renderer/src/store.ts:484-499`, `LivePanel.tsx:1596`)**: Cancelling a `"shorter"` or `"regenerate"` attempt hides the cancelled partial draft and jumps back to the previous completed draft.
8. **[P2] Normal-chat explicit CV consent amnesia (`LivePanel.tsx:849-865`)**: Confirming an external cloud send in non-Live-Interview chat only authorizes one message (`userConfirmedExternalSend`), re-prompting on every subsequent turn.

---

## 8. Interview Practice Findings

The Phase C.1 redesign (live `MM:SS` clock, `InterviewProgressRail` grouped by Focus Area, earlier Q+A inspection, clarification display, multi-line `<textarea id="prompt-input">`) works cleanly in `verify-interview-mode.mjs` and `verify-career-transformation.mjs`. Remaining architectural gaps discovered in this audit:
1. **[P1] No empty/poor CV validation on setup/launch (`src/shared/interview.ts:344-412`, `InterviewPrepWorkspace.tsx:166-178`)**: Archived/deleted `selectedCvVersionId` silently falls back to Master CV (even if empty, labeling `selectedCvName: "Master CV"`), and disabling Career Memory silently hides BOTH the CV and Prep Pack behind `contextPermitted: false` (partially surfaced visually now via the Readiness Strip, but runtime snapshot logic still suppresses the selected CV silently if toggled off in Memory while keeping the setup).
2. **[P1] Audio & LLM collision + consent retry override (`interviewSessionController.ts:17-86, 162-173`)**: Starting Practice Interview does not pause/stop active `Pipeline` voice capture/auto-answer, and `retryFailedInterviewResponse` forces `userConfirmedExternalSend: true` on network retries.
3. **[P1] Mid-session Ollama -> Cloud consent bypass (`interviewEngine.ts:303-320, 451`)**: `externalAiConsented` is frozen as `true` if started under Ollama, allowing cloud transmission without consent if the provider changes mid-session.
4. **[P2] Answer length truncation without UI limit (`src/shared/ipcValidation.ts:1489`, `LivePanel.tsx:1388`)**: Answers >8,000 chars fail IPC validation while `<textarea>` has no `maxLength` or counter.
5. **[P2] Crash window during scoring (`interviewEngine.ts:590`)**: Submitted answers aren't persisted until after LLM scoring finishes or errors.

---

## 9. Live Interview Findings

1. **[P1] Acoustic speaker bleed misattribution (`src/renderer/src/lib/audio.ts:50-54, 268`, `src/renderer/src/lib/pipeline.ts:757-768`)**: Chromium `echoCancellation: true` only cancels same-app playback, not Zoom/Meet/Teams desktop audio playing over laptop speakers, contaminating `"you"` turns and bypassing same-speaker deduplication.
2. **[P1] Out-of-order STT insertion under concurrent processing (`pipeline.ts:681-815`)**: With `MAX_INFLIGHT_TRANSCRIPTIONS = 3`, slow multi-second chunks resolve after shorter subsequent chunks and append out of chronological order, corrupting prompt turn ordering. Additional concurrent chunks `>= 3` are silently dropped.
3. **[P1] Mid-session disconnect stuck state (`audio.ts:217-231, 320-331`)**: Physical mic unplugging / track end updates status but leaves `AudioEngine` / `Pipeline` stuck in `listening: true`.
4. **[P1] Mid-session Live Snapshot consent lock (`LiveInterviewSetupPanel.tsx:175`, `liveInterviewContext.ts:1297`)**: Starting Live Interview with Ollama locks `externalAiConsented: true` for all later turns even if switched to OpenAI/Anthropic.
5. **[P2] Incomplete Recap construction & stale `recapNotes` (`LivePanel.tsx:424, 787-810`)**: `handleSaveRecap` omits active `st.answer` and rolling-summary `facts`/`nextSteps`, and `recapNotes` is not cleared across sessions.

---

## 10. Overlay & Screen-Capture Findings

1. **[P1] Missing `render-process-gone` / `unresponsive` recovery (`src/main/windows.ts`)**: Crashing the overlay (or control) renderer leaves a dead blank window until manual app restart (`ensureOverlayWindow` only checks `!isDestroyed()`).
2. **[P2] Overlay IPC privilege leak (`src/main/ipc.ts:617-621, 1496-1500`)**: Overlay WebContents is allowed to invoke `IPC.overlaySetContentProtection` and `IPC.appSetMainContentProtection`, allowing a compromised overlay renderer to disable screen-capture protection on both windows despite `settings:set` restrictions.
3. **[P2] Hidden overlay wakes & burns IPC/DOM (`ControlApp.tsx:359-453`, `ipc.ts:668-670`, `audit-system-wide-journeys.mjs`)**: Verified empirically that hiding the overlay leaves all 7 processes and `744.1 MB` RSS resident in RAM, while `ControlApp` continues pushing `28ms`-throttled streaming markdown deltas to the hidden overlay renderer.
4. **[P2] Window moves & Wayland/macOS capture limits (`src/main/windows.ts:383-399, 464, 544-569`, `src/main/platform.ts:27-110`)**: OS WM drags (`"moved"`) are never persisted (`"resized"` only); Wayland blocks global `setBounds` and screen-coordinate drags while PipeWire captures overlay windows; macOS 14+ ScreenCaptureKit bypasses legacy `NSWindowSharingNone` (`captureProtection: "partial"`).
5. **[P2] Opacity slider mismatch (`0.70` vs `0.72`) & reset failure (`SettingsPanel.tsx:675`, `OverlayApp.tsx:54`, `ipc.ts:332-343`)**: Resetting settings clears disk `overlay.bounds` without resetting the open window's coordinates; `fontSize` scales only markdown answers, not banner chrome.

---

## 11. CV & Career System Findings

1. **[P1] Print CV broken (`CareerWorkspace.tsx:1284-1303`, `audit-lifecycle-gaps.mjs`)**: Confirmed live that `Export -> Print CV` triggers `"Please allow popups to print"` because `windows.ts:119` blocks `window.open`.
2. **[P1] Non-atomic `originals/` writes + un-refcounted delete (`originalDocuments.ts:358-367, 485-493`)**: Truncated crashed files block future re-imports permanently; deleting one duplicate original CV deletes the shared binary underneath sibling entries (`binaryPreserved` lies).
3. **[P1] Unsupported `window.prompt()` in `CvAiImport.tsx:627` & non-atomic archive restore rollback failure (`careerArchive.ts:783-811`)**.
4. **[P1] Silent missing OS binaries (`pdftotext`/`pdftoppm`/`tesseract`) & 6-page OCR cutoff (`pdfParser.ts:1166-1299`)**.
5. **[P2] Markdown round-trip loss & `||` resurrection bug (`cvMarkdown.ts:710-847`, `career.ts:3480-3565`)**: Clearing summary/endDate/URL/institution restores old values; renaming role/company strips `location`/`responsibilities`/`skillsUsed`.
6. **[P2] Future backup `schemaVersion` shows `"Invalid MasterProfile backup format"` (`careerStore.ts:295`, `careerArchive.ts:331`), nested DOCX tables break (`docxParser.ts:262`), `inspectCvDeletionImpact` misses paused/interrupted Live Interviews (`careerLifecycle.ts:275`), and `changeHistory` silently truncates at 15 snapshots.**

---

## 12. Settings & Configuration Findings

- **Single source vs drift:** While core preferences propagate rapidly via `settingsChanged`, **5 capture settings** (`micEnabled`, `systemEnabled`, `micDeviceId`, `vadThreshold`, `silenceMs`) are read once at `AudioEngine.start()` and ignored mid-session (`pipeline.ts:374-413`).
- **`Reset Career & Documents` `.bak` privacy leak (Confirmed Live in `audit-lifecycle-gaps.mjs`):** `persistCareerProfile` backs up old `career-profile.json` -> `career-profile.json.bak` BEFORE overwriting primary with empty `createDefaultMasterProfile()`, leaving `SENSITIVE_CAREER_MARKER_123` intact on disk inside `career-profile.json.bak` (`bakRetainsDeletedNameAfterReset: true`) while UI promises permanent deletion!
- **`Reset app settings`** wipes API keys and `diagnostics.json` (`ipc.ts:341`) without mentioning diagnostics or onboarding reset, and leaves live overlay coordinates unchanged.
- **Corrupt file recovery silence:** Both `settings.json.corrupt` and `career-profile.json.corrupt` fall back to `.bak` with console logs only — zero UI banner informs the user that recent edits may have reverted.

---

## 13. Privacy & Security Findings

- **Strong Foundations:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, prototype pollution stripping (`stripDangerousKeys`), safe path canonicalization (`resolveSafeOriginalDocumentPath`), CRC-32 + traversal checks in `careerArchive.ts`, Overlay isolation (`overlayHasSecrets: false` confirmed live), and whitelisted content-free `diagnostics.json`.
- **Confirmed Gaps:**
  - **[P0]** `llm:summarize` and `stt:transcribe` transmit user transcripts/audio to cloud providers without `allowExternalAiProcessing` consent enforcement.
  - **[P1]** `career:export-file` loads arbitrary HTML via `data:text/html` without CSP headers (`main/index.ts:48` only injects CSP on `file://` and `devOrigin`) or `will-navigate`/`setWindowOpenHandler` guards (`ipc.ts:1368-1415`).
  - **[P1]** Unvalidated custom provider `baseUrl` enables SSRF to LAN/metadata HTTP targets (`ipcValidation.ts:219-230`, `providerService.ts:522`), while `ollama` skips external consent unconditionally.
  - **[P1]** `isAllowedExternalUrl` allows any `http:`/`https:` host (`ipcValidation.ts:1010`), without domain restriction or HTTPS preference.
  - **[P2]** Linux plaintext `apiKeys` fallback when OS Secret Service/keyring is unavailable (`settings.ts:159-169`), plus legacy plaintext keys persisting temporarily in `settings.json.bak`.
  - **[P2]** Overlay WebContents permitted to call `overlaySetContentProtection` / `appSetMainContentProtection` (`ipc.ts:617, 1496`).
  - **[P3]** Shared `preload/index.ts` exposes full `window.keet` API to overlay renderer; `careerLlm.ts` secret redaction threshold `>= 8` vs `>= 6`.

---

## 14. UI/UX & Communication Findings (Apple HIG + Kanso/Shibui/Ma + Impeccable)

Executed system-wide craft detector:
```bash
/home/starnex/.claude/skills/impeccable/scripts/impeccable detect --json $(find src/renderer/src -name "*.tsx" -o -name "*.css" | sort)
```
Result across the entire renderer: **1 warning** (`src/renderer/src/index.css:796` — `"overused-font"`: `"Inter"` font stack), **0 component antipatterns**. However, combining Impeccable + Apple HIG + Japanese minimalism (`Kanso` simplicity, `Shibui` unobtrusive clarity, `Ma` purposeful breathing room) + Playwright inspection revealed **real UX & accessibility failures**:

1. **[P1] Pointer-intercepted Combobox inside Onboarding `Dialog` (`OnboardingModal.tsx:295`, confirmed live):** Selecting `"OpenAI-compatible"` at the bottom of the provider dropdown is blocked by `<div class="mt-space-4">` (`Dialog` overflow/stacking), stalling mouse users on Step 1.
2. **[P1] Invalid Nested Interactive `<Button>` inside `<summary>` (`Disclosure.tsx:31-37`, `SettingsPanel.tsx:1633`):** `Clear context` button lives inside `<summary>`, breaking screen-reader semantics and Space/Enter activation.
3. **[P2] Non-developer jargon & false mental models:** First-time users encounter disabled `#prompt-input` due to hidden default `"interview"` mode; `SettingsPanel` exposes raw `"VAD (0.015)"`, `"OpenAI-compatible"`, `"Ollama"`, `"Xenova/whisper-base"`, `"System loopback"`, `"NSWindowSharingNone"`, and `"PipeWire"`, while `SettingsPanel` (`70%`) conflicts with `OverlayApp` (`72%`).
4. **[P2] Broken Accessibility & Component Ergonomics:**
   - `ToastViewport` (`ui.tsx:949-953`) strips `title` and `action` from rendered toasts.
   - `CommandPalette` (`ui.tsx:2007-2013`) binds `Tab` to execute items instead of standard focus movement.
   - `SettingRow` (`ui.tsx:1764-1769`) renders `<label>` with no `htmlFor`.
   - `Combobox.tsx:128-149` type-ahead `e.preventDefault()` conflicts with `<input>` filtering.
   - `SettingsPanel.tsx:460` keeps fixed `240px` sidebar even on 640px windows, squeezing controls.
   - `LivePanel.tsx:1949-1983` narrow `< 720px` composer drops `<textarea>` multiline support and shows wrong busy icon state (`answering` instead of `isBusyComposing`).
   - `InterviewRoomPanes.tsx:716-731` invokes state mutations + IPC inside render body.

---

## 15. Cross-Feature Integration Findings & Dependency Map

```
  Settings (`settings.json`) ──► LivePanel (`context.persona`, `behavior`, `capture`, `llm`, `overlay`)
        │                         │    ▲
        │                         ▼    │ (`session:sync` stripped!)
        ├──────────────────► OverlayApp (`theme`, `opacity`, `fontSize`, stripped status/answer)
        │
        └──────────────────► Career / Interview engines (`llm`, `endpoints`, `onboarding`)
                                  ▲
  Career (`career-profile.json`) ─┴──► LiveInterviewSetupPanel ──► `sessionContext.liveInterviewContext`
        ├──► CareerWorkspace (CV Studio) ──("Practise")──► InterviewPrepWorkspace ──► Interview Practice
        └──► CareerMemoryPanel (`allowExternalAiProcessing`, `allowedModes`) ──► Live/Practice/Workflows
```

### Verified Integration Disconnects
1. **Local Ollama -> Cloud switch bypasses external AI consent** across BOTH Live Interview (`liveInterviewContext.ts:1297`) and Interview Practice (`interviewEngine.ts:303, 451`), and disables consent gating when `allowExternalAiProcessing` is turned off mid-session.
2. **Changing Mode away from `interview` with a locked `liveSnapshot`** silently wipes BOTH `liveSnapshot` AND `sessionContext.focus/instructions` (`prompt.ts:231-249, 288`).
3. **Scoped & global Resets desynchronize live stores:** `resetCareer` leaves active non-interview sessions running with stale refs; `clearInterviewHistory` leaves active Practice/Live store records active; `resetSettings` resets persona to `"interview"` mid-conversation without clearing `sessionContext`; `deleteCV` leaves `sessionContext.sourceCvVersionId` dangling.
4. **Control <-> Overlay drift:** `togglePanicHide()` fails to emit `overlay-hidden`; `SettingsPanel` opacity slider (`0.70`) disagrees with `OverlayApp` (`0.72`); `settings.reset` clears saved bounds without repositioning the live window.

---

## 16. Uninstall, Reinstall, Backup & Restoration Findings

- **Data left behind after uninstall:** Entire `userData` (`settings.json`, `career-profile.json(.bak)`, `career/originals/`, `career/staging/`, `diagnostics.json`, Chromium `Cache`/`Local Storage` with HuggingFace ONNX models) + OS Keyring entries. Zero warning in installer or Settings.
- **Reinstall behavior:** Reinstall silently inherits old `userData` as an existing profile; cannot differentiate fresh install vs returning user.
- **Backup & Archive findings:**
  - `.zip` archives protect against traversal, ZIP bombs, and CRC tampering (`careerArchive.ts:125-305`), and Portable JSON backups round-trip across fresh installs.
  - **Gaps:** Restoring writes `originals/` one-by-one before atomic profile save without rollback (`careerArchive.ts:783-811`); `existsSync` skips damaged matching filenames (`originalDocuments.ts:365`); backups from future `schemaVersion >= 3` emit `"Invalid MasterProfile backup format"` rather than upgrade/version guidance; `Settings -> General` backups and `Career -> Backup & sync` are separate (API keys & app settings are **not** included in Career archives).

---

## 17. Performance Findings

- **Measured Footprint (Headless Electron `xvfb-run -a`, Linux x86_64):**
  - Cold startup (empty profile -> ready chip): **3,685 ms** (`reopen: 4,399 ms`).
  - Active Main + Visible Overlay: **7 processes, 743.5 MB RSS**.
  - Hidden Overlay: **7 processes, 744.1 MB RSS** (`overlayWindow` stays resident in Chromium RAM).
  - Build bundle breakdown: `out/main/index.js` `714 KB`, `overlay` bundle `31 KB`, `control` `679 KB`, `CareerWorkspace` `437 KB`, `SettingsPanel` `193 KB`, `index` `314 KB`.
- **Lazy Whisper Verified:** `localWhisper.worker` (`1.7 KB`) dynamically loads `2.0 MB` `transformers.web` + `21 MB` `ort-wasm` **only** when Local Whisper runs (`overlay` never loads it).
- **Remaining Performance Bottlenecks:**
  1. **Hidden overlay IPC wakeups:** `ControlApp` streams `28ms`-throttled Markdown deltas to `overlayWindow` even when `isVisible() === false`.
  2. **Main-thread Audio VAD:** Deprecated `ScriptProcessorNode(4096)` + synchronous linear resampling and WAV encoding run on the control renderer UI thread (`backgroundThrottling: false`).
  3. **Cancelled Local Whisper zombie work:** Aborted/timed-out WASM transcriptions/downloads keep running inside the WebWorker (`localWhisperClient.ts:104-154`).
  4. **Duplicate dynamic/static Vite chunks:** Static imports of `career.ts` and `careerLocalAnalysis.ts` keep `ControlApp`/`CareerWorkspace` bundles heavier.

---

## 18. Test Quality Findings

- **Unit & Integration Tests (`tests/`):** 13 test files totaling **14,783 lines**, all **130/130 tests passing** (`npm test` after commit `596b0fa`). Strong coverage for PDF parsing, archive tamper checks, budget math, interview retry state machine, and settings `.bak` recovery.
- **Confirmed Test Quality Gaps:**
  1. **[P1] False-green `tools/ui-audit.mjs`:** Checks obsolete Dec 4 labels (`'Overview'`, `'My Career Profile'`) and skips viewport resize — producing `Total violations: 0` reports in `docs/ui-audit/` while skipping all Career & Settings views!
  2. **[P1] Zero React/DOM component tests in `npm test`:** UI bugs (`window.open` Print failure, `window.prompt()` inside `CvAiImport`, `OnboardingModal` footer click interception, `Disclosure`/`SettingRow` a11y defects, stale modal state) cannot be caught by `node --test`.
  3. **Outdated E2E script:** `verify-career-studio.mjs` (Dec 5) still asserts popped-out original viewer windows superseded by inline CV Studio preview.
  4. **Mocks vs Real Boundaries:** All Electron E2E runs (`verify-*.mjs`, `audit-*.mjs`) mock LLM network calls locally (`127.0.0.1`) and stub OS dialogs via `dialog.showOpenDialog`/`showSaveDialog`; physical audio hardware, macOS/Windows native content protection (`WDA_EXCLUDEFROMCAPTURE` / ScreenCaptureKit), OS keyrings, and real external cloud 429/401/network drops remain untested automatically.

---

## 19. Complete Scenario Matrix

| Scenario ID | User Perspective | Preconditions | Actions | Expected Behaviour | Actual Behaviour | Result | Evidence | Impact | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SCN-01** | Fresh user launching Eave for first time | Empty `userDataDir` | Launch app, skip onboarding, try typing a question | Ready to type a first question or clear non-blocking explanation | `#prompt-input` is `disabled` with `"Complete Live Interview setup to ask questions…"` (`interview` default) | **Fail** | `audit-system-wide-journeys.mjs`, `settings.ts:62` | First-time user blocked from asking a simple question | Default persona `"meeting"` or allow unlocked quick chat / clearer chooser |
| **SCN-02** | Fresh user configuring OpenAI-compatible AI | Fresh `userDataDir`, Onboarding open | Click provider dropdown -> OpenAI-compatible -> paste key | Dropdown option clickable; Base URL shown; Continue enables | Dropdown click intercepted by dialog footer; Base URL absent; `Continue` permanently disabled | **Fail** | `audit-lifecycle-gaps.mjs`, `OnboardingModal.tsx:78,316` | Total onboarding deadlock for custom endpoints | Render Combobox in Portal/top layer; add Base URL field |
| **SCN-03** | User disables External AI processing, runs Live Chat + Cloud STT | `allowExternalAiProcessing: false`, cloud LLM/STT | Send chat turns (>10) + capture speech via Cloud STT | Cloud receives zero unconsented transcripts/audio | `llm:summarize` & `stt:transcribe` transmit turns & audio to cloud silently | **Fail** | `ipc.ts:350,548`, `summarizer.ts:122`, `stt/index.ts:14` | Silent cloud privacy leak (P0) | Gate `llm:summarize` & `stt:transcribe` at main boundary |
| **SCN-04** | User closes app normally after ordinary chat | Ordinary conversation active (`coding` mode), Mock Ollama answer visible | Close app cleanly and reopen same profile | Settings preserved; either chat persisted OR clear warning shown | Settings persisted; ordinary chat vanished silently (`ordinaryConversationSurvived: false`) | **Partial** | `audit-system-wide-journeys.mjs`, `store.ts:189` | Silent loss of all non-interview Q&A on close | Persist bounded local conversation history or warn on close |
| **SCN-05** | App receives `SIGKILL` mid-stream | Slow SSE answer streaming + saved settings/Career | Send `SIGKILL`, relaunch same profile | Settings & Career intact; partial stream handled cleanly | Settings & Career survived intact; partial stream lost (`streamedPartialAnswerSurvivedSigkill: false`) | **Pass (Durable) / Partial (Stream)** | `audit-system-wide-journeys.mjs`, `careerStore.ts:129` | Settings/Career safe; mid-stream text ephemeral | Acceptable for chat; fix crash persistence for Interview answers & `originals/` |
| **SCN-06** | macOS user closes main window during active Interview | macOS (`darwin`), active Practice or Live session | Click red close `X`, then click Dock icon to reopen | Session pauses/interrupts cleanly & recovery banner offers resume | `will-quit` never runs; session stays `status: "active"`, omitted from `StartupRecoveryBanner` | **Fail** (Static) | `index.ts:240-256`, `windows.ts:336`, `careerLifecycle.ts:608` | User trapped or misses recovery banner until Cmd+Q | Call `recoverActiveSessionsInStore` when `controlWindow` closes or treat `"active"` on reopen |
| **SCN-07** | User opens CV Studio and clicks `Export -> Print CV` | Saved Master CV in CV Studio | Click `Export` -> `Print CV` | Native OS print dialog or preview prints CV | Toast `"Please allow popups to print"` shown; nothing prints | **Fail** | `audit-lifecycle-gaps.mjs`, `CareerWorkspace.tsx:1294`, `windows.ts:119` | Print CV completely non-functional | Print via hidden `BrowserWindow.webContents.print()` in main IPC |
| **SCN-08** | User runs `Reset Career & Documents` to erase personal data | Saved `career-profile.json` with personal name | Invoke Career reset -> inspect `userData/` | All personal career data permanently deleted from disk | Primary wiped, **but `.bak` retains full pre-reset profile** (`bakRetainsDeletedNameAfterReset: true`) | **Fail** | `audit-lifecycle-gaps.mjs`, `careerStore.ts:133,317` | Deleted CVs/notes remain readable on disk in `.bak` | Unlink `.bak` & `.corrupt` explicitly during `resetCareerProfile` |
| **SCN-09** | User imports unusual PDF, exports PDF, runs Interview Practice | Custom `200x200` + `1200x600` PDF + Ollama mock | Import -> Export PDF -> Enable Memory -> Suggest Focus -> Practice Q1/Clarify/Inspect/Pause | Clean import, valid `%PDF-` export, smooth Practice UI | All assertions passed (`exportedPdfBytes: 60987`, zero page errors) | **Pass** | `verify-career-transformation.mjs` | Core Career + Practice flow healthy after Phase C | Maintain regression coverage |
| **SCN-10** | Crash mid-write of original CV binary, then re-import same PDF | Write interrupted during `commitOriginalDocument` | Truncated file exists at `originals/<sha12>-cv.pdf`; user re-imports | Truncated binary replaced atomically with valid file | `existsSync(destPath)` skips write permanently; broken file stays | **Fail** (Static) | `originalDocuments.ts:363-367` | Permanent silent corruption of preserved original | Write `originals/` via `.tmp` + `fsyncSync` + atomic `renameSync`; verify SHA |
| **SCN-11** | User locks Live Interview on Ollama, then switches to OpenAI mid-call | Live Interview locked (`externalAiConsented: true` via Ollama) | Switch provider in Settings -> OpenAI -> trigger answer | External AI consent modal prompts before sending CV/transcript to cloud | Cloud sends proceed immediately without consent prompt | **Fail** (Static) | `liveInterviewContext.ts:1297`, `LiveInterviewSetupPanel.tsx:175` | Silent cloud transmission without explicit user consent | Track `localOnlyApproved` vs `cloudConsented` separately; re-check provider on send |
| **SCN-12** | Corrupt `settings.json` on startup + provider 503 outage | Corrupt primary `settings.json` with valid `.bak` + 503 provider | Launch app and submit prompt | App recovers `.bak` safely and surfaces 503 outage cleanly | Persona `"meeting"` recovered; 503 surfaced (`provider503Surfaced: true`) — *but recovery had no UI banner* | **Partial** | `audit-system-wide-journeys.mjs`, `settings.ts:220` | Survives corruption & API outage; quiet revert may surprise user | Surface non-blocking banner when recovering from `.bak` |
| **SCN-13** | Overlay opened with secrets & Career data present | `apiKeys.openai` + private `fullName` set; overlay toggled open & click-through | Inspect overlay DOM + sample RSS visible vs hidden + close main | Zero secrets in overlay; overlay closes on main close | `overlayHasSecrets: false`; closing main closed overlay; hidden RSS stayed `744.1 MB` | **Pass (Isolation) / Partial (RAM)** | `audit-system-wide-journeys.mjs`, `windows.ts:336` | Strong privacy boundary; hidden overlay holds memory | Throttle/pause hidden overlay IPC sync; optional unload after idle |
| **SCN-14** | User uninstalls Eave and later reinstalls | Previous `userData/` populated | Uninstall app -> reinstall -> launch | Clear uninstall warning / option; fresh vs existing detection | All data/keys/caches persist untouched; reinstall resumes silently | **Partial** (Static) | `electron-builder.yml:27-42`, `settings.ts:113` | Privacy surprise on shared machines or expectation mismatch | Document clearly in app + installer; add full "Erase All Local Data" option |
| **SCN-15** | User clicks Merge in AI CV Import conflicts | `CvAiImport` showing conflicting experience/skill | Click `Merge` button | Clean in-app modal/editor opens | Calls `window.prompt()`, which fails in Electron | **Fail** (Static) | `CvAiImport.tsx:627` | Feature broken in Electron | Replace `prompt()` with `<Dialog>` inline editor |
| **SCN-16** | Live audio with speakers (no headphones) + rapid overlapping speech | Dual capture (Mic + System) on real speakers | Interviewer speaks quickly over speakers -> echo into mic -> overlapping STT | Accurate `"them"` attribution and chronological transcript | Mic bleeds `"you"` turns; `MAX_INFLIGHT=3` scrambles transcript order | **Unverified Hardware / Confirmed Race** | `audio.ts:50`, `pipeline.ts:681-815` | Corrupted transcripts and false `"you"` attribution | Serialize transcript appends by utterance sequence; warn on speaker echo |

---

## 20. Prioritised Defects & Recommendations

> Legend: **Confirmed Defect** = verified directly in code (`file:line`) and/or live Electron reproduction. **Suspected / Environment-Dependent** = inferred from OS/Electron platform behavior not executable in headless Linux Xvfb.

### P0 — Critical

1. **`F-01` (Confirmed Defect) — External AI Consent Bypass in Rolling Summarization (`llm:summarize`)**
   - **Feature:** Conversations / Rolling Summary
   - **Location:** `src/main/ipc.ts:548-600`, `src/main/llm/index.ts:854-872`, `src/main/llm/summarizer.ts:122-226`, `src/renderer/src/lib/pipeline.ts:962-1010`
   - **Evidence / Repro:** Disable Career Memory external AI consent (`allowExternalAiProcessing: false`), use a cloud LLM provider (or switch after start), accumulate >= 8 turns until `triggerSummaryIfEligible` fires.
   - **Expected vs Actual:** Expected consent check before sending transcripts to external cloud LLMs; actual code runs `runProviderCompletion` directly with zero consent check.
   - **User Impact & Privacy:** Conversation content (including candidate answers and interview details) is transmitted silently to cloud providers without consent.
   - **Root Cause:** `evaluateLiveExternalConsent` is wired into `llm:start` only, omitted from `llm:summarize`.
   - **Fix:** Enforce external consent in `IPC.llmSummarize` / `summarizer.ts` before invoking cloud transports (suppress summary when unconsented or require confirmed cloud permission).
   - **Regression Test:** Unit test in `tests/liveInterviewContext.test.ts` verifying cloud `generateRollingSummaryWithTransport` blocks/skips when `allowExternalAiProcessing: false` and no session consent exists.

2. **`F-02` (Confirmed Defect) — External AI Consent Bypass in Cloud STT (`stt:transcribe`)**
   - **Feature:** Speech-to-Text (OpenAI / Groq Cloud STT)
   - **Location:** `src/main/ipc.ts:350-373`, `src/main/stt/index.ts:14-110`
   - **Evidence / Repro:** Leave `allowExternalAiProcessing: false`, select OpenAI or Groq under Settings -> Audio -> Transcription, start listening and speak.
   - **Expected vs Actual:** Explicit warning/consent gate before streaming raw microphone/call audio off-device; actual code sends WAV audio directly to external APIs.
   - **User Impact & Privacy:** Raw voice and call participant audio leave the device without checking the user's external AI privacy gate.
   - **Root Cause:** `stt:transcribe` only checks API key presence, ignoring `allowExternalAiProcessing`.
   - **Fix:** Check external AI consent for non-local STT providers (`openai`, `groq`) or separate explicit Cloud STT consent toggle clearly explained in Audio settings and Onboarding.
   - **Regression Test:** Main-process STT coordinator test verifying unconsented cloud STT rejection.

### P1 — High

3. **`F-03` (Confirmed Defect) — First-Launch `#prompt-input` Disabled by Default `"interview"` Persona**
   - **Feature:** First-Time User Experience / Conversations
   - **Location:** `src/main/settings.ts:62`, `src/renderer/src/control/LivePanel.tsx:681-684, 1410`, verified live in `audit-system-wide-journeys.mjs` (`promptDisabledOnFreshInstall: true`)
   - **Fix:** Default fresh installs to `"meeting"` (or provide an unlocked Mode selector CTA right inside the disabled bar / allow quick chat while prompting for Interview setup only on listening/interview answers).
   - **Regression Test:** E2E test checking `#prompt-input` usability on fresh profile once provider configured.

4. **`F-04` (Confirmed Defect) — Onboarding `"openai-compatible"` Deadlock & Combobox Pointer Interception**
   - **Feature:** First-Launch Onboarding (`OnboardingModal.tsx`)
   - **Location:** `src/renderer/src/components/OnboardingModal.tsx:78, 295-370`, `src/shared/providers.ts:454-458`, reproduced live in `audit-lifecycle-gaps.mjs` (`optionClickInterceptedByDialog: true`, `hasBaseUrlInput: false`, `continueDisabled: true`)
   - **Fix:** Portal `Combobox` listbox outside overflowing dialog body and render a Base URL input + validation test button for `openai-compatible` (plus connectivity check for `ollama`).
   - **Regression Test:** Playwright test clicking `"OpenAI-compatible"` in Onboarding dropdown, entering URL + key, and advancing to Step 2.

5. **`F-05` (Confirmed Defect) — `Reset Career & Documents` Leaves Pre-Reset Personal Data in `career-profile.json.bak`**
   - **Feature:** Data Deletion / Career Reset
   - **Location:** `src/main/careerStore.ts:133-135, 317-324`, reproduced live in `audit-lifecycle-gaps.mjs` (`bakRetainsDeletedNameAfterReset: true`)
   - **Fix:** Explicitly `unlinkSync` `career-profile.json.bak` and any `.corrupt` / `.migrate-backup` files inside `resetCareerProfile()` and remove old primary cleanly before writing blank v2 state.
   - **Regression Test:** Unit + E2E assertion verifying zero traces of prior strings exist in `career-profile.json`, `.bak`, `.corrupt`, or `originals/` after reset.

6. **`F-06` (Confirmed Defect) — `Print CV` Permanently Broken by `setWindowOpenHandler` Denial**
   - **Feature:** CV Studio (`Export -> Print CV`)
   - **Location:** `src/renderer/src/career/CareerWorkspace.tsx:1284-1303`, `src/main/windows.ts:119`, reproduced live in `audit-lifecycle-gaps.mjs` (`printFailedWithPopupToast: true`)
   - **Fix:** Replace renderer `window.open` with a main-process IPC `career:print-cv` handler loading an isolated hidden `BrowserWindow` and calling `webContents.print()`.
   - **Regression Test:** IPC/E2E verification that `Print CV` invokes main print pipeline without popup errors.

7. **`F-07` (Confirmed Defect) — Non-Atomic `commitOriginalDocument` + Shared SHA-256 `storedFileId` Deletion Corruption**
   - **Feature:** Original CV Preservation & Deletion
   - **Location:** `src/main/documents/originalDocuments.ts:358-367, 485-493`, `src/renderer/src/career/CareerWorkspace.tsx:1008-1023`
   - **Fix:** Write `originals/` atomically via `.tmp` + `fsyncSync` + `renameSync` (verifying existing files' SHA-256 instead of naive `existsSync`), and reference-count `storedFileId` across `career.sourceDocuments` before calling `deleteOriginal`.
   - **Regression Test:** Unit test importing identical file twice, deleting one record, and verifying second record's PDF bytes remain readable.

8. **`F-08` (Confirmed Defect) — Non-Atomic `.zip` Archive Restore Leaves Orphaned `originals/` on Error**
   - **Feature:** Backup & Archive Restoration (`src/main/documents/careerArchive.ts:772-814`)
   - **Fix:** Track newly written `storedFileId` paths during restore and unlink newly created files on `saveProfileFn` / hash error, or stage outside `originals/` until transaction commits.
   - **Regression Test:** Unit test injecting `saveProfileFn` throw mid-restore and asserting `originals/` directory remains clean.

9. **`F-09` (Confirmed Defect) — Unsupported `window.prompt()` in `CvAiImport` Conflict Merge**
   - **Feature:** AI-Assisted CV Import (`src/renderer/src/career/CvAiImport.tsx:627`)
   - **Fix:** Replace `prompt(...)` with an accessible React `<Dialog>` inline editor.
   - **Regression Test:** Component/E2E test merging conflicting items without `window.prompt`.

10. **`F-10` (Confirmed Defect) — `data:text/html` PDF Export Lacks CSP & Navigation Guards**
    - **Feature:** CV PDF Export (`src/main/ipc.ts:1368-1415`, `src/main/index.ts:45-49`)
    - **Fix:** Attach `setWindowOpenHandler(() => ({ action: "deny" }))`, `will-navigate` denial (allowing only the single data URI or local temp file under `app.getPath("temp")` served with CSP), and inject `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">` inside exported HTML before loading.
    - **Regression Test:** Main-process security test ensuring `pdfWindow` blocks external requests/script execution/navigation.

11. **`F-11` (Confirmed Defect) — SSRF / Unvalidated Custom Endpoint URLs & Remote Ollama Consent Bypass**
    - **Feature:** AI Providers (`src/shared/ipcValidation.ts:219-230`, `src/main/llm/providerService.ts:522`, `src/shared/liveInterviewContext.ts:1291`)
    - **Fix:** Require `http:`/`https:` scheme in URL validator, enforce loopback (`localhost` / `127.0.0.1` / `::1`) check before bypassing external AI consent for `ollama` (and require consent if remote!), and block private cloud metadata IPs (`169.254.169.254`).
    - **Regression Test:** Unit test proving remote `ollamaBaseUrl` does NOT bypass external consent.

12. **`F-12` (Confirmed Defect) — Mid-Session Provider/Consent Switch Bypass in Live Interview & Interview Practice**
    - **Feature:** Live Interview & Interview Practice (`LiveInterviewSetupPanel.tsx:175`, `liveInterviewContext.ts:1297`, `interviewEngine.ts:303, 451`)
    - **Fix:** Record `sessionLocalConsented` separately from `sessionCloudConsented`, re-evaluating `allowExternalAiProcessing` and current provider at send time (`retryFailedInterviewResponse` should also prompt or check current consent rather than hardcoding `true`).
    - **Regression Test:** Unit test switching provider `ollama -> openai` mid-session and asserting `consent-required` fires.

13. **`F-13` (Confirmed Defect) — macOS Window Close Leaves Active Interviews Stuck as `"active"` & Hidden from Recovery**
    - **Feature:** Session Lifecycle / macOS Close (`src/main/index.ts:240-256`, `src/main/windows.ts:329-339`, `src/shared/careerLifecycle.ts:608-627`)
    - **Fix:** Invoke `recoverActiveSessionsInStore()` when `controlWindow` closes (or on `window-all-closed` across all OSes after saving active sessions).
    - **Regression Test:** Unit test calling `buildStartupRecoveryItems` / `recoverActiveSessionsInStore` on close boundary.

14. **`F-14` (Confirmed Defect) — Missing `render-process-gone` Recovery on Control & Overlay Windows**
    - **Feature:** Crash Resilience (`src/main/windows.ts:290-488`)
    - **Fix:** Attach `webContents.on("render-process-gone", ...)` to reload or recreate the crashed window cleanly and notify the user cleanly (`StartupRecoveryBanner`).
    - **Regression Test:** Unit/E2E simulation destroying/recreating crashed WebContents.

15. **`F-15` (Confirmed Defect) — Silent UI Hang in `llm:start` on Invalid/Oversized Payloads**
    - **Feature:** Conversations (`src/main/ipc.ts:429-432`, `src/shared/ipcValidation.ts:507, 676`)
    - **Fix:** When `validateLlmRequest` fails and `raw?.requestId` is a string, emit `IPC.llmEnd` with a user-readable validation error (`"Message or conversation exceeded maximum length"`).
    - **Regression Test:** Unit test validating `IPC.llmEnd` emission when oversized `LlmRequest` hits `ipc.ts`.

16. **`F-16` (Confirmed Defect) — Non-`interview` Mode Silently Drops `sessionContext` When `liveSnapshot` Exists + Interview Practice Poor/Archived CV Silently Falls Back**
    - **Feature:** Prompt Assembly & Interview Setup (`src/main/llm/prompt.ts:231-249, 288`, `src/shared/interview.ts:344-412`, `InterviewPrepWorkspace.tsx:166-178`)
    - **Fix:** Always include `sessionCtx.focus`/`instructions` when `mode !== "interview"`; validate CV readability/existence in `validateInterviewConfigReady` instead of silently substituting Master CV or empty `""`.
    - **Regression Test:** Unit tests verifying non-`interview` context retention and archived-CV block on Practice launch.

17. **`F-17` (Confirmed Defect) — Practice Mode vs Live Audio Collision & Out-of-Order / Un-cancellable Audio & STT**
    - **Feature:** Audio Capture, Pipeline, Local Whisper, Practice Isolation (`pipeline.ts:651-815`, `audio.ts:217-331`, `localWhisperClient.ts:104-154`, `interviewSessionController.ts:17-86`)
    - **Fix:** Pause/stop `Pipeline` before starting Interview Practice; sequence async STT completions strictly by capture sequence ID; transition `AudioEngine` out of `listening` cleanly on full disconnect; terminate hung/aborted Local Whisper worker cleanly (`terminate()` on cancel/timeout); surface guidance for speaker echo & missing OS `pdftotext`/`tesseract` binaries (`pdfParser.ts:1166-1299`).
    - **Regression Test:** Unit tests for out-of-order STT mock completion preservation, disconnect state transition, and worker cancel cleanup.

18. **`F-18` (Confirmed Defect) — Broken Keyboard/Screen-Reader Nested Button (`Disclosure`) & Unvalidated `http://` External URL Allowlist**
    - **Feature:** UI Accessibility (`Disclosure.tsx:31-37`, `SettingsPanel.tsx:1633`) & Navigation Security (`ipcValidation.ts:1010-1026`, `windows.ts:117`)
    - **Fix:** Move `Clear context` button out of `<summary>` into header flex row next to `<summary>`; restrict external URLs or warn on non-HTTPS links.

19. **`F-19` (Confirmed Defect) — False-Green `tools/ui-audit.mjs` Masking Broken/Skipped Pages**
    - **Feature:** Automated UI Audit (`tools/ui-audit.mjs`, `docs/ui-audit/*`)
    - **Fix:** Update selectors to current tabs/routes (`Career`, `CV Studio`, `Interview prep`, `Career memory`, `Backup & sync`, `Settings`), fail build when any route times out instead of logging `0 violations`, and enable viewport testing.

*(Additional **20 P2** and **6 P3** findings documented with full file:line evidence in Sections 2–18 above — including ordinary conversation non-persistence, silent `.bak` recovery notice omission, non-`fsync` settings/diagnostics writes, overlay `setContentProtection` IPC permission from overlay renderer, hidden overlay IPC wakeups, OS drag `"moved"` persistence gaps, missing `toggleListen` hotkey, Markdown round-trip `||` clear bug, `ToastViewport` title/action stripping, `CommandPalette` Tab hijack, `SettingRow` broken `<label>`, narrow composer mismatch, and stale modal state — are itemized and scheduled in the companion Improvement Roadmap.)*
