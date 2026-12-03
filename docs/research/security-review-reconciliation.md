# Eave — Security & Reliability Review Reconciliation (Stage 2)

**Date:** 2026-12-03  
**Reconciles:** [`docs/research/security-reliability-review.md`](file:///home/starnex/Documents/keet/docs/research/security-reliability-review.md)  
**Scope:** Line-by-line verification of every finding against the actual codebase in `/home/starnex/Documents/keet` and classification of Stage 2 remediation status.

---

## Summary of Classifications

Every finding from the independent review is classified into one of six categories:

- **confirmed** — Replicated in code inspection and still open/deferred (non-blocking or outside Stage 2 scope).
- **fixed** — Confirmed in code and resolved in Stage 2 (or already resolved in Stage 1).
- **partially fixed** — Core code guardrails implemented in Stage 2; broader architectural or release work remains.
- **invalid** — Contradicted by actual source code (misread synchronous behavior, existing cleanup, or already-implemented guard).
- **duplicate** — Repeats an already tracked item under a different section ID.
- **requiring external testing** — Depends on live credentials, physical audio hardware, macOS/Windows hosts, X11, or signing certificates not present in this Linux Wayland environment.

---

## Complete Finding-by-Finding Reconciliation

| ID | Review Summary | Classification | Actual Code Evidence & Action Taken |
| :--- | :--- | :--- | :--- |
| **VULN-001** | Inconsistent IPC runtime validation; suggests adding Zod (High) | **fixed** (downgraded to Medium) | Confirmed `settings:set`, boolean overlay toggles, `stt:transcribe`, and `overlay:push` lacked strict validation in `src/main/ipc.ts`. Fixed without adding external dependencies via zero-dependency validators (`sanitizeSettingsPatch`, `validateBooleanArg`, `validateLlmRequest`, `validateSttRequest`, `validateOverlaySyncPayload`, `safeDeepMerge`) in `src/shared/ipcValidation.ts` and enforced in `src/main/ipc.ts`. |
| **VULN-002** | Settings write race condition; suggests async mutex (High) | **invalid** (for mutex) / **fixed** (for prototype-pollution & backup) | `getSettings()`, `safeDeepMerge()`, `persist()` (`writeFileSync` + `renameSync`), cache update, and `broadcast()` in `src/main/settings.ts` execute 100% synchronously on Node's single JS thread with zero `await` points, so async interleaving cannot occur. Confirmed missing prototype-pollution guard and backup/corruption recovery (`DAT-005`), both fixed in `src/main/settings.ts`. |
| **VULN-003** | Stale LLM response overwrite; claims `requestAnswer` cancel ignores main process (High) | **partially invalid** / **fixed** | Claim about local-only cancel was inaccurate: `src/renderer/src/lib/llm.ts:13-29` already sends `IPC.llmCancel` to abort `activeLlm.get(requestId)` and ignores tokens with mismatched `requestId`. However, separate `requestId`s from rapid calls were not superseded by sender in `src/main/ipc.ts` and `Pipeline.answer()` lacked a monotonic sequence guard. Fixed with sender-scoped stream superseding in `src/main/ipc.ts` and `answerSeq` checking in `src/renderer/src/lib/pipeline.ts`. |
| **REL-001** | Single-point audio failure, no `devicechange` or `AudioContext` watchdog | **partially fixed** | Confirmed `AudioEngine` lacked `AudioContext.onstatechange` recovery and `devicechange` monitoring in `src/renderer/src/lib/audio.ts`. Added auto-resume watchdog on unexpected `suspended` state and `devicechange` ended-track detection with clean listener teardown. Multi-step retry and physical Bluetooth/headset hotplug reconnection require external hardware testing. |
| **REL-002** | No STT/LLM circuit breakers or total timeouts | **partially fixed** | Confirmed `streamAnswer()` (`src/main/llm/index.ts`) had 35s idle timeout but no absolute deadline. Added `STREAM_TOTAL_TIMEOUT_MS = 120_000` in `src/main/llm/index.ts`. Stateful circuit breakers and cloud→local STT auto-fallback remain future architectural enhancements. |
| **REL-003** | Local Whisper worker crash has limited recovery / claims silent UI failure | **partially invalid** / **partially fixed** | Error propagation to UI already existed (`localWhisperClient.ts` rejects pending promises and `Pipeline` reports via `onFeedback` + `onError`). Added `onmessageerror` handling alongside `onerror` and explicit `terminateLocalWhisper()` cleanup in `src/renderer/src/lib/localWhisperClient.ts`. Model download progress bar remains a future UI feature. |
| **REL-004** | Pipeline race conditions on start/stop | **fixed** | Confirmed calling `stop()` while `engine.start()` or `transcribeUtterance()` was awaiting could leave an active `AudioEngine` or emit stale transcripts/answers in `src/renderer/src/lib/pipeline.ts`. Fixed via monotonic `sessionId` checks across `start()`, `stop()`, `warmupLocalWhisper()`, and `handleUtterance()`. |
| **REL-005** | `AudioContext` leaked on partial start failure | **partially invalid** / **fixed** | For `channels.length === 0`, `src/renderer/src/lib/audio.ts:217-222` already called `this.stop()`. Confirmed leak risk when `ctx.resume()` threw before line 217 or when `AudioProbe.start()` threw after opening a stream/context (`audio.ts:103-135`). Wrapped both `AudioEngine.start()` and `AudioProbe.start()` in `try/catch { this.stop(); throw err; }`. |
| **REL-006** | IPC listener leak in `ControlApp.tsx:206` (`onAnswer` missing cleanup) | **invalid** | False positive: `src/renderer/src/control/ControlApp.tsx:206` uses an arrow expression body `useEffect(() => window.keet.hotkeys.onAnswer(...), [])`, which returns the unsubscribe function directly to React. |
| **REL-007** | Worker not terminated on app quit | **fixed** | Confirmed `localWhisperClient.ts` had no `beforeunload` termination hook. Added `terminateLocalWhisper()` and `window.addEventListener("beforeunload", terminateLocalWhisper)` in `src/renderer/src/lib/localWhisperClient.ts`. |
| **REL-008** | Overlay/Control window state desync (Low) | **confirmed** | Deferred: low-risk because main-process `IPC.overlayRequestSync` resyncs latest cached `OverlaySyncPayload` on overlay mount. |
| **AUD-001** | `ScriptProcessorNode` deprecated (Low) | **confirmed** | Confirmed non-blocking technical debt (Chromium 130 in Electron 33 supports `ScriptProcessorNode`); `AudioWorklet` migration deferred to a dedicated audio milestone. |
| **AUD-002** | No audio device change handling | **duplicate** (of `REL-001`) | Addressed alongside `REL-001` in `src/renderer/src/lib/audio.ts`; full physical device hotplug requires hardware testing. |
| **AUD-003** | Simultaneous `AudioEngine` and `AudioProbe` capture (Low) | **confirmed** | Deferred: minor CPU cost only when running Settings diagnostics while live listening is active. |
| **AUD-004** | Unbounded audio buffers during VAD | **fixed** | Confirmed `ch.buffer` lacked a hard upper sample bound independent of time-based flush. Added `MAX_BUFFER_SAMPLES = 48_000 * 16` cap checked in both active and silence branches of `onaudioprocess` in `src/renderer/src/lib/audio.ts`. |
| **AI-001** | No total request timeout on LLM streaming | **fixed** | Added `STREAM_TOTAL_TIMEOUT_MS = 120_000` in `src/main/llm/index.ts`. |
| **AI-002** | No request concurrency control | **fixed** | Added per-sender active stream superseding and `MAX_CONCURRENT_LLM_STREAMS = 2` global cap in `src/main/ipc.ts`. |
| **AI-003** | Excessive transcript context sent to LLM | **confirmed** | Deferred: history is bounded at 12 turns (from 40-turn cap); token-budget truncation requires model-specific context metadata. |
| **AI-004** | API key exposure edge case if key rotated mid-stream | **fixed** | Updated `src/main/llm/index.ts` and `src/main/stt/index.ts` to redact all configured keys from `getSettings().apiKeys` (plus initial key for STT) rather than only a single stale key reference. |
| **AI-005** | Missing auto-retry for transient LLM/STT failures (Low) | **confirmed** | Deferred to avoid unexpected token/billing retries; one-click Retry UI remains in place. |
| **SEC-001** | No sender/frame validation in IPC handlers | **fixed** | Added `isTrustedSender` / `assertTrustedSender` checking window `WebContents` role (`control` / `overlay`) and `e.senderFrame === e.sender.mainFrame` across all handlers in `src/main/ipc.ts`, plus window identity check in `setupSession().setPermissionRequestHandler` in `src/main/index.ts`. |
| **SEC-002** | External URL opening validation (Low) | **partially fixed** | Replaced regex check with strict `isAllowedExternalUrl()` in `src/shared/ipcValidation.ts` (`new URL()`, `https:`/`http:` only, non-empty hostname, control chars and whitespace rejected). Host allowlists/confirmation prompt deferred. |
| **SEC-003** | Preload API surface not split by window (Low) | **confirmed** | Architectural enhancement deferred; privileged IPC channels (`settingsSetApiKey`, `settingsReset`, `sttTranscribe`, `llmStart/Cancel/Test/ListModels`, `overlayPush`) now enforce `["control"]`-only sender checks in `src/main/ipc.ts`. |
| **SEC-004** | No Content Security Policy | **fixed** | Added `buildContentSecurityPolicy(isDev, devOrigin)` applied via `session.defaultSession.webRequest.onHeadersReceived` in `src/main/index.ts` for app documents (`file://` and dev origin), permitting `'wasm-unsafe-eval'`, `blob:` workers, and HuggingFace model downloads while omitting `'unsafe-eval'` in production. |
| **SEC-005** | `safeStorage` plaintext fallback on Linux without keyring | **fixed** | Exposed `keyStorageEncrypted` boolean (`safeStorage.isEncryptionAvailable()`) via `toRendererSettings()` in `src/main/settings.ts` & `src/shared/types.ts`, and added honest plaintext-fallback warning notices in `SettingsPanel.tsx` (AI providers, API keys, Privacy, and Reset dialog) without inventing custom encryption. |
| **SEC-006** | `second-instance` bypasses panic hide | **fixed** (Stage 1) | Already fixed in Stage 1 (`src/main/index.ts:148-150` calls `handleSecondInstance()`). |
| **XSS-001** | `AnswerMarkdown` HTML escaping / React rendering | **confirmed** (Informational) | Verified safe; no action needed. |
| **XSS-002** | No CSP `unsafe-eval` present | **fixed** via `SEC-004` | Production CSP explicitly uses `'wasm-unsafe-eval'` only, never `'unsafe-eval'`. |
| **XSS-003** | Markdown HTML link attributes (Informational) | **confirmed** (Informational) | `renderMarkdown()` is not mounted via `dangerouslySetInnerHTML`. |
| **DAT-001** | Bounded history/transcript caps (Informational) | **confirmed** (Informational) | Verified caps remain intact (200 / 20 / 40). |
| **DAT-002** | API keys never cross IPC to renderer (Informational) | **confirmed** (Informational) | Enforced; `sanitizeSettingsPatch` also explicitly strips `apiKeys`/`encryptedApiKeys` on writes. |
| **DAT-003** | Atomic settings writes + `safeStorage` | **confirmed** (Informational) | Preserved and extended with `.bak` snapshot. |
| **DAT-004** | Linux plaintext fallback risk | **duplicate** (of `SEC-005`) | Fixed via honest UI disclosure when `keyStorageEncrypted === false`. |
| **DAT-005** | No settings versioning / migration backup | **partially fixed** | `privacySchemaVersion` persisted since Stage 1; Stage 2 added `.bak` backup before writes and `.corrupt` snapshot + `.bak` fallback recovery in `src/main/settings.ts`. Full schema-migrator/forward-compat key preservation remains minimal. |
| **DAT-006** | Transcript duplication between store and pipeline (Low) | **confirmed** | Deferred low-risk state refactor. |
| **PKG-001** | `electron-builder` configured | **confirmed** (Informational) | Verified present (`electron-builder.yml`). |
| **PKG-002** | No code signing / notarization / CI (Release Eng) | **requiring external testing** | Requires Apple Developer ID, Windows EV certificate, and release CI secrets. |
| **PKG-003** | Explicit `asar: true` / integrity verification (Low) | **confirmed** | Deferred release config hardening. |
| **PKG-004** | `@huggingface/transformers` WASM bundle risk (Low) | **confirmed** | Lockfile pinned; ongoing dependency monitoring. |
| **PKG-005** | No native modules (Informational) | **confirmed** (Informational) | Verified. |
| **PERF-001** | `ScriptProcessorNode` main-thread work (Low) | **duplicate** (of `AUD-001`) | Deferred with `AUD-001`. |
| **PERF-002** | Zustand granular selectors (Informational) | **confirmed** (Informational) | Verified sound. |
| **PERF-003** | Overlay sync frequency (Low) | **confirmed** | Deferred throttling/diff optimization. |
| **PERF-004** | Local Whisper worker ~150MB memory idle unload | **confirmed** | Deferred idle-unload timer (manual teardown on `beforeunload` fixed in `REL-007`). |
| **PERF-005** | No production source maps (Low) | **confirmed** | Deferred build configuration item. |
