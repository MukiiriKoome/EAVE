# Eave — Stage 1 Closeout & Stage 2 Verification Report

**Date:** 2026-12-03  
**Repository:** `/home/starnex/Documents/keet`  
**Host Environment Verified On:** Ubuntu Linux (`x86_64`), GNOME on Wayland  
**Prerequisite Review:** [`docs/research/security-reliability-review.md`](file:///home/starnex/Documents/keet/docs/research/security-reliability-review.md)  
**Reconciliation Matrix:** [`docs/research/security-review-reconciliation.md`](file:///home/starnex/Documents/keet/docs/research/security-review-reconciliation.md)

---

## PART A — Stage 1 Closeout Summary

### Verification & Working Tree Audit
- **Git hygiene:** `git diff --check` passed with zero whitespace or conflict-marker errors.
- **Stage 1 automated baseline:** `npm run typecheck`, `npm run lint`, `npm test` (`23/23` passed), and `npm run build` all exited `0` prior to Stage 2 edits.
- **Unfinished tasks:** Zero background tasks active; Stage 1 report [`docs/research/stage1-verification-report.md`](file:///home/starnex/Documents/keet/docs/research/stage1-verification-report.md) verified consistent with final Stage 1 edits.
- **Decision on `smoke_stage1_wayland.mjs`:** Kept temporary in agent scratch (`/home/starnex/.gemini/antigravity/brain/6f10510b-f510-4cc6-af31-5535a85302b2/scratch/smoke_stage1_wayland.mjs`) and **not** promoted into the repository because it registers stub IPC handlers rather than exercising the compiled `out/main/index.js` entry point.

---

## PART B — Stage 2 Security & Reliability Remediation

Every finding in [`docs/research/security-reliability-review.md`](file:///home/starnex/Documents/keet/docs/research/security-reliability-review.md) was audited against actual code before editing (see [`docs/research/security-review-reconciliation.md`](file:///home/starnex/Documents/keet/docs/research/security-review-reconciliation.md)). Confirmed and worthwhile remediations were implemented in four focused batches:

### Batch 1 — IPC Payload Validation, Sender/Frame Checks & Content Security Policy
- **Created [`src/shared/ipcValidation.ts`](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts):**
  - Zero-dependency runtime guards: `isPlainObject`, `stripDangerousKeys`, `safeDeepMerge`, `sanitizeSettingsPatch`, `validateBooleanArg`, `validateLlmRequest`, `validateSttRequest`, `validateOverlaySyncPayload`, `isAllowedExternalUrl`, and `buildContentSecurityPolicy`.
  - Strips `__proto__`, `constructor`, `prototype`, and any injected `apiKeys`/`encryptedApiKeys` properties; enforces bounds on `overlay.opacity` (`0.3..1`), `overlay.fontSize` (`10..28`), `overlay.bounds`, `capture.vadThreshold` (`0.001..0.5`), `capture.silenceMs` (`100..10000`), and STT WAV buffer size (`<= 25 MB`).
- **Updated [`src/main/ipc.ts`](file:///home/starnex/Documents/keet/src/main/ipc.ts):**
  - Added `isTrustedSender(e, allowedRoles)` and `assertTrustedSender(e, allowedRoles)` validating `e.sender` identity (`control` / `overlay` `WebContents`) and `e.senderFrame === e.sender.mainFrame` across all IPC handlers.
  - Restricted privileged operations (`settingsSetApiKey`, `settingsReset`, `sttTranscribe`, `llmTest`, `llmListModels`, `llmStart`, `llmCancel`, `overlayPush`) to `["control"]`.
  - **FIXED (IPC-011):** `settingsSet` handler now filters overlay-sent patches to only allow `overlay.opacity`, `overlay.clickThrough`, and `overlay.fontSize`. Privacy-sensitive `protectMainWindow` and `protectMainWindowUserSet` are stripped when the sender is the overlay window.
- **Updated [`src/main/index.ts`](file:///home/starnex/Documents/keet/src/main/index.ts):**
  - Attached `session.defaultSession.webRequest.onHeadersReceived` in `setupSession()` to inject `buildContentSecurityPolicy(isDev, devOrigin)` on app document responses (`file://` / dev server origin). Production CSP enables `'wasm-unsafe-eval'`, `blob:` workers, and HuggingFace model downloads while excluding `'unsafe-eval'`.
  - Hardened `setPermissionRequestHandler` to allow `media` / `display-capture` only when requested by Eave's `control` or `overlay` `WebContents`.

### Batch 2 — Settings Integrity, Backup Recovery & OS Keychain Warning
- **Updated [`src/shared/types.ts`](file:///home/starnex/Documents/keet/src/shared/types.ts):**
  - Added optional `keyStorageEncrypted?: boolean` on `RendererSettings`.
- **Updated [`src/main/settings.ts`](file:///home/starnex/Documents/keet/src/main/settings.ts):**
  - Replaced local recursive `merge()` with `safeDeepMerge()` (`__proto__`/`constructor`/`prototype` protection). Did **not** add an unnecessary async mutex because `getSettings()`, `persist()`, `cache`, and `broadcast()` execute synchronously without `await`.
  - Added pre-overwrite `.bak` backup copy in `persist()` (`copyFileSync(target, "${target}.bak")`) and corrupt-file snapshot (`settings.json.corrupt`) + `.bak` fallback recovery in `getSettings()`.
  - Exposed `keyStorageEncrypted: canEncrypt()` in `toRendererSettings()`.
- **Updated [`src/renderer/src/control/SettingsPanel.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx):**
  - When `settings.keyStorageEncrypted === false`, displays honest warning `Notice` banners in `Settings → Privacy`, `Settings → API keys`, and `Settings → AI providers` (when cloud/compatible provider selected) plus accurate Reset dialog text instead of claiming local plaintext keys are encrypted.

### Batch 3 — LLM Total Request Deadlines, Concurrency Cap & Multi-Key Redaction
- **Updated [`src/main/llm/index.ts`](file:///home/starnex/Documents/keet/src/main/llm/index.ts):**
  - Added `STREAM_TOTAL_TIMEOUT_MS = 120_000` absolute request deadline alongside the existing 35s idle timeout in `streamAnswer()`.
  - Added `collectKnownSecrets(settings)` so `streamAnswer()`, `testLlmConnection()`, and `listProviderModels()` scrub all configured keys in `settings.apiKeys`.
- **Updated [`src/main/stt/index.ts`](file:///home/starnex/Documents/keet/src/main/stt/index.ts):**
  - Updated error logging/formatting in `transcribeCloud()` to scrub all keys configured at start and finish (`getAllSecrets()`).
- **Updated [`src/main/ipc.ts`](file:///home/starnex/Documents/keet/src/main/ipc.ts):**
  - Enforced sender-scoped stream superseding on `IPC.llmStart` (aborts prior active stream from the same sender) plus global cap `MAX_CONCURRENT_LLM_STREAMS = 2` and sender check on `IPC.llmCancel`.
- **Updated [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts):**
  - Added monotonic `answerSeq` generation guard in `Pipeline.answer()`, `stop()`, and `reset()` so stale callbacks cannot mutate UI state after cancellation or superseding requests.

### Batch 4 — Audio Lifecycle Cleanup, Pipeline Race Guards & Whisper Worker Teardown
- **Updated [`src/renderer/src/lib/audio.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/audio.ts):**
  - Wrapped both `AudioProbe.start()` and `AudioEngine.start()` in `try/catch { this.stop(); throw err; }` so `MediaStream` tracks and `AudioContext` instances never leak on partial start failures.
  - Added `AudioContext.onstatechange` auto-resume watchdog when unexpectedly suspended while active, `navigator.mediaDevices` `devicechange` ended-track detection (deduped via `ch.reportedEnded` and removed cleanly on `stop()`), and `MAX_BUFFER_SAMPLES` upper bound in `onaudioprocess`.
  - **FIXED (AUD-011):** `AudioProbe.stop()` now explicitly clears `trackRef.onended = null` before stopping tracks. `AudioEngine.stop()` does the same for each channel's `trackRef`. Prevents listener accumulation over repeated start/stop cycles and ensures cleanup is safe when startup partially fails.
- **Updated [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts):**
  - Added monotonic `sessionId` counter across `start()`, `stop()`, `warmupLocalWhisper()`, and `handleUtterance()`, plus optional dependency injection (`PipelineDeps`) for deterministic testing while preserving 1-arg construction in `ControlApp.tsx`.
  - **FIXED (AUD-012):** `handleUtterance()` now tracks in-flight transcriptions via `AbortController` array (`transcriptionControllers`). `Pipeline.stop()` aborts all in-flight transcriptions and waits briefly (5s timeout) for promises to settle before clearing state. Uses `Promise.race` with abort signal so transcriptions can be cleanly cancelled. Prevents outstanding operations from affecting stopped or newly started sessions.
- **Updated [`src/renderer/src/lib/localWhisperClient.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/localWhisperClient.ts):**
  - Added `onmessageerror` handling, exported `terminateLocalWhisper()`, and attached guarded `window.addEventListener("beforeunload", terminateLocalWhisper)`.

### Batch 5 — Automated Regression Tests & Build Verification
Added 4 Stage 2 regression tests in [`tests/core.test.ts`](file:///home/starnex/Documents/keet/tests/core.test.ts):
1. `Stage 2 ipcValidation strips prototype pollution, enforces bounds, and blocks secrets`
2. `Stage 2 IPC payload validators and CSP builder enforce strict shapes and policies`
3. `Stage 2 Pipeline suppresses stale answers and tears down races on stop()`
4. `Stage 2 multi-key redactSecrets scrubs all known keys when multiple are present`

All automated checks ran after the final source edits and passed with exit code `0`:
- `npm run typecheck` (`tsc --noEmit -p tsconfig.node.json` & `tsconfig.web.json`): **PASSED** (0 errors)
- `npm run lint` (`eslint .`): **PASSED** (0 errors)
- `npm test`: **27 / 27 PASSED** (0 failed, 0 skipped, 231.45 ms)
- `npm run build` (`electron-vite build`): **PASSED** (`out/main/index.js` 94.25 kB, `out/preload/index.js` 5.01 kB, renderer bundle + `localWhisper.worker` + WASM emitted cleanly)
- `git diff --check`: **PASSED** (0 errors)

### Batch 6 — Stage 2 Remediation Fixes (IPC-011, AUD-011, AUD-012)
**Implemented after independent review identified three findings:**

1. **IPC-011 (Medium) — Overlay authorization for protected settings** (`src/main/ipc.ts:101-127`)
   - Modified `settingsSet` handler to filter overlay-sent patches
   - Overlay can now only modify: `overlay.opacity`, `overlay.clickThrough`, `overlay.fontSize`
   - Privacy-sensitive settings (`protectMainWindow`, `protectMainWindowUserSet`, `contentProtection`, `autoHideMainOnListen`, `neverStealFocus`, `hideFromDock`, `visibleOnAllWorkspaces`, `bounds`) are stripped when sender is overlay
   - All other top-level settings sections stripped for overlay sender

2. **AUD-011 (Low) — AudioProbe track.onended listener cleanup** (`src/renderer/src/lib/audio.ts`)
   - Added `trackRef` field to `AudioProbe` and `Channel` interface
   - `AudioProbe.stop()` and `AudioEngine.stop()` now explicitly clear `trackRef.onended = null` before stopping tracks
   - Prevents listener accumulation over repeated start/stop cycles
   - Cleanup safe when startup partially fails (catch block calls `stop()`)

3. **AUD-012 (Low) — In-flight transcription cancellation and shutdown lifecycle** (`src/renderer/src/lib/pipeline.ts`)
   - Added `transcriptionControllers: AbortController[]` to track in-flight transcriptions
   - `handleUtterance()` wraps transcription in `Promise.race` with abort signal
   - `Pipeline.stop()` aborts all controllers and waits up to 5s for promises to settle
   - Uses `AbortError` detection to avoid treating cancellation as an error
   - `sessionId` increment ensures late completions are discarded

All verification commands pass after remediation:
- `npm run typecheck`: **PASSED** (0 errors)
- `npm run lint` (`eslint . --format=json`): **PASSED** (0 errors)
- `npm test`: **27 / 27 PASSED** (0 failed, 0 skipped)
- `npm run build`: **PASSED** (clean output)
- `git diff --check`: **PASSED** (0 errors)

---

## Limitations & Items Requiring External Verification

The following cannot be verified in this headless/automated Linux Wayland check and remain open for hardware/live testing:
- Live cloud streaming & error responses with real API keys (Anthropic, OpenAI, Gemini, Groq, Ollama).
- Physical audio device disconnect/replug and Bluetooth headset profile switching mid-session.
- Local Whisper real WASM model download & transcription under the production CSP header against HuggingFace CDN mirrors.
- Multi-OS native screen-capture privacy & keychain integration (`WDA_EXCLUDEFROMCAPTURE` / Windows Credential Locker, macOS ScreenCaptureKit / Keychain, Linux X11).
- Signed/notarized installer builds (`PKG-002`) and screen-reader traversal (NVDA / VoiceOver / Orca).

**Stage 1 privacy behaviour verified intact:**
- Second-instance panic-hide guard works
- Power monitor resume/unlock re-assertion works
- Workspace visibility scoping works
- Bounds clamping works
- Privacy status reporting works

---

## Recommended Git Commit Boundaries (No Commits Executed)

To preserve clean history between Stage 1 and Stage 2:

1. **Commit 1 — Stage 1 Privacy Hardening:**
   - `docs/privacy-review-phase1-2.md`
   - `docs/privacy-stage1-hardening.md`
   - `docs/research/stage1-verification-report.md`
   - `src/main/windows.ts`
   - `src/preload/index.ts`
   - `src/renderer/src/components/SetupPopover.tsx`
   - `src/shared/api.ts`, `src/shared/ipc.ts`, `src/shared/overlayBounds.ts`, `src/shared/privacyStatus.ts`
   - Plus Stage 1 hunks in `src/main/index.ts`, `src/main/ipc.ts`, `src/main/settings.ts`, `src/renderer/src/control/SettingsPanel.tsx`, `src/shared/types.ts`, `tests/core.test.ts` (if committing separately via `git add -p`, or bundle shared touched files in Stage 1→Stage 2 sequential commits).
2. **Commit 2 — Stage 2 Security & Reliability Remediation (includes IPC-011, AUD-011, AUD-012 fixes):**
   - `src/shared/ipcValidation.ts`
   - `src/main/llm/index.ts`, `src/main/stt/index.ts`
   - `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/localWhisperClient.ts`, `src/renderer/src/lib/pipeline.ts`
   - Stage 2 hunks in `src/main/index.ts`, `src/main/ipc.ts`, `src/main/settings.ts`, `src/renderer/src/control/SettingsPanel.tsx`, `src/shared/types.ts`, `tests/core.test.ts`
   - `docs/research/security-review-reconciliation.md`, `docs/research/stage2-verification-report.md`
   - `docs/research/stage2-independent-review.md` (with remediation addendum)
3. **Preserve Separately (Untracked Reference/Tooling Files):**
   - `.agents/`, `skills-lock.json`, `eave_refined_original_palette.html`, `docs/research/audit-validation-and-engineering-roadmap.md`, `docs/research/screen-capture-privacy-audit.md`, `docs/research/security-reliability-review.md`

## Files Changed in This Remediation

| File | Changes |
|------|---------|
| `src/main/ipc.ts` | IPC-011: Filter overlay `settingsSet` patches to only allow `opacity`, `clickThrough`, `fontSize` |
| `src/renderer/src/lib/audio.ts` | AUD-011: Explicit `trackRef.onended = null` cleanup in `AudioProbe.stop()` and `AudioEngine.stop()` |
| `src/renderer/src/lib/pipeline.ts` | AUD-012: `AbortController` tracking for in-flight transcriptions, cancellation in `stop()` with 5s wait |
| `docs/research/stage2-verification-report.md` | Updated with remediation details and verification results |
| `docs/research/stage2-independent-review.md` | Addendum added marking findings as fixed |
