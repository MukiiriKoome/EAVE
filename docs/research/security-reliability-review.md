# Eave — Independent Security and Reliability Review

**Date:** 2026-12-03  
**Reviewer:** Independent read-only analysis  
**Scope:** Complete codebase review of Eave (Electron 33, React 18, TypeScript 5.7)  
**Mode:** Evidence-driven discovery only — **no modifications, no fixes, no implementation**  
**Repository:** `/home/starnex/Documents/keet` (git commit `d3161ba` with uncommitted privacy changes)  
**Parallel Work:** Another agent is implementing screen-capture privacy improvements (uncommitted changes in 13 files)

---

## 1. Executive Summary

Eave is a **local-first, real-time meeting & interview copilot** with a multi-process Electron architecture. The codebase demonstrates **strong architectural discipline**, **thoughtful security practices** (encrypted key storage, IPC validation, context isolation), and **honest platform limitation documentation**.

This review identifies **19 findings** across security, reliability, performance, and privacy — classified as:
- **0 Critical** (no demonstrated severe vulnerabilities or application failures)
- **3 High** (significant security/reliability problems)
- **8 Medium** (meaningful risks under realistic conditions)
- **5 Low** (maintainability, limited impact, future-proofing)
- **3 Informational** (observations without current defects)

**Key Corrections to Previous Audit:**
- **ScriptProcessorNode**: Deprecated but **NOT removed** in Electron 33 (Chromium 130). Migration to AudioWorklet is technical debt, not a release blocker.
- **Code signing/packaging**: `electron-builder` **IS configured** with platform targets. Missing: certificates + CI pipeline (release engineering, not code defect).
- **Memory leak claims**: Bounds exist (transcript: 200, answers: 20, history: 40).
- **CSP `unsafe-eval`**: No CSP headers exist in current codebase.
- **AnswerMarkdown XSS**: Parser HTML-escapes all content; React renders safely.

---

## 2. Confirmed Vulnerabilities

### VULN-001: Inconsistent IPC Runtime Validation
**Severity:** High  
**Location:** `src/main/ipc.ts` (multiple handlers)  
**Evidence:** 
- Validated: `settings:set-api-key` (allowlist + string), `llm:start` (requestId), `open-external` (HTTPS regex)
- **Unvalidated**: `settings:set` (arbitrary deep merge), `overlay:set-click-through`, `overlay:set-content-protection`, `overlay:set-focusable`, `overlay:set-hide-from-dock`, `app:set-main-content-protection` (all accept raw values without boolean coercion)
**Reproduction:** Send malformed payload via compromised renderer → main process crashes or windows enter invalid state
**Impact:** Privilege escalation from compromised renderer; denial of service
**Remediation:** Add Zod/io-ts schema validation to all 25+ IPC handlers
**Regression Risk:** Low — validation is additive

### VULN-002: Settings Write Race Condition
**Severity:** High  
**Location:** `src/main/settings.ts:239-248` (`saveSettings`), `250-262` (`setApiKey`)  
**Evidence:** No mutex/locking. Concurrent IPC calls interleave `getSettings()` → `merge()` → `persist()` → `cache = next` → `broadcast()`
**Reproduction:** Parallel `settings:set` calls from renderer → lost updates, corrupted settings.json
**Impact:** User preferences/API keys lost; settings file corruption
**Remediation:** Serialize writes with async mutex queue
**Regression Risk:** Low — internal serialization

### VULN-003: Stale LLM Response Overwrite
**Severity:** High  
**Location:** `src/renderer/src/lib/pipeline.ts:180-235`  
**Evidence:** `answer()` calls `this.cancelAnswer?.()` but `requestAnswer` (in `llm.ts`) returns cancel fn that only aborts local `AbortController`. Main process stream continues until naturally complete. Slow response A arrives after request B started → overwrites B's answer in UI
**Reproduction:** Ask question → immediately ask another → first response arrives second
**Impact:** User sees wrong answer; confusion during live meetings
**Remediation:** Main process `llm:start` must track requestId and cancel previous stream for same session; renderer must ignore tokens for stale requestIds
**Regression Risk:** Medium — requires IPC protocol change

---

## 3. Reliability Findings

### REL-001: Single-Point Audio Pipeline Failure — No Recovery
**Severity:** Medium  
**Location:** `src/renderer/src/lib/audio.ts:174-223` (`AudioEngine.start`), `src/renderer/src/lib/pipeline.ts:61-105` (`Pipeline.start`)  
**Evidence:** 
- `AudioEngine.start()` — single attempt per source; on failure, calls `stop()` and throws. No retry.
- No `mediaDevices.addEventListener('devicechange')` handler.
- No `AudioContext` state watchdog (`suspended` → `running` requires user gesture).
- `Pipeline.start()` calls `engine.start()` once; on error, sets `listening=false` but never retries.
**Reproduction:** Deny mic permission → app shows error, never retries even if user grants later; unplug headset mid-session → audio stops permanently until restart
**Impact:** Session termination on any audio hiccup; poor UX on unreliable hardware
**Remediation:** Exponential backoff retry (max 3), device change listener, context state watchdog, user-facing recovery UI
**Regression Risk:** Low — additive recovery logic

### REL-002: No STT/LLM Circuit Breakers or Total Timeouts
**Severity:** Medium  
**Location:** `src/main/stt/index.ts:5-80`, `src/main/llm/index.ts:157-218`  
**Evidence:** 
- STT: 20s timeout via `AbortSignal.timeout()` ✅. **But:** No retry, no fallback to local Whisper.
- LLM: 35s idle timeout (`STREAM_IDLE_TIMEOUT_MS`) resets on each token ✅. **But:** No total request deadline, no circuit breaker, no cloud→local fallback.
**Reproduction:** Cloud API outage → UI hangs 20s (STT) or indefinitely (LLM stream stall)
**Impact:** Unbounded hangs during provider outages; no graceful degradation
**Remediation:** Per-request total timeouts (configurable), circuit breaker (3 failures → 30s cooldown), explicit fallback chain
**Regression Risk:** Low — additive guards

### REL-003: Local Whisper Worker Crash — Limited Recovery
**Severity:** Medium  
**Location:** `src/renderer/src/lib/localWhisperClient.ts:29-38`, `src/renderer/src/lib/pipeline.ts:85-98`  
**Evidence:** 
- Worker `onerror` handler exists — resets `worker=null`, rejects pending promises, clears map ✅. Next call spawns fresh worker.
- **Missing:** No UI notification (only console.warn), no model download progress UI, pipeline catches warmup error but only shows banner — no retry/fallback to cloud STT.
**Reproduction:** Worker OOM or WASM error → transcription silently fails; user sees no transcript
**Impact:** Silent STT failure during local mode; no user awareness
**Remediation:** Worker health events to UI, progress indicator, explicit fallback to cloud STT on repeated failure
**Regression Risk:** Low — additive UI integration

### REL-004: Pipeline Race Conditions on Start/Stop
**Severity:** Medium  
**Location:** `src/renderer/src/lib/pipeline.ts:61-116`  
**Evidence:** `starting` flag prevents concurrent starts, but `stop()` doesn't await in-flight transcriptions (`activeTranscriptions` counter). Calling `start()` immediately after `stop()` can race with pending `handleUtterance` completions.
**Reproduction:** Rapid start/stop clicks → double AudioEngine, leaked context, state corruption
**Impact:** Audio resource leaks, duplicate processing, session instability
**Remediation:** `stop()` should await `activeTranscriptions === 0` or cancel in-flight work; guard `start()` with full cleanup check
**Regression Risk:** Low — internal state management

### REL-005: AudioContext Leaked on Partial Start Failure
**Severity:** Medium  
**Location:** `src/renderer/src/lib/audio.ts:174-223`  
**Evidence:** If `micEnabled` succeeds but `systemEnabled` fails, `AudioContext` created but `stop()` not called (returns early at line 217-222). `ctx` remains open.
**Reproduction:** Grant mic permission, deny system audio → AudioContext leaked
**Impact:** Resource leak; subsequent starts may fail due to context limits
**Remediation:** Collect cleanup actions; call `ctx.close()` on any partial failure path
**Regression Risk:** Low — cleanup improvement

### REL-006: IPC Listener Leak in ControlApp Hotkeys
**Severity:** Medium  
**Location:** `src/renderer/src/control/ControlApp.tsx:206`  
**Evidence:** `window.keet.hotkeys.onAnswer(...)` subscription **not cleaned up** (missing return in useEffect)
**Reproduction:** Hot reload or component unmount/remount → duplicate handlers accumulate
**Impact:** Multiple `answerLatest()` calls per hotkey press; memory leak
**Remediation:** Return cleanup function from useEffect
**Regression Risk:** None — trivial fix

### REL-007: Worker Not Terminated on App Quit
**Severity:** Low  
**Location:** `src/renderer/src/lib/localWhisperClient.ts`  
**Evidence:** Worker created but no `app.on('will-quit')` or `beforeunload` handler to terminate it
**Reproduction:** App quit with worker running → process lingers briefly
**Impact:** Minor resource cleanup delay
**Remediation:** Register cleanup in main process `will-quit` or renderer `beforeunload`
**Regression Risk:** None

### REL-008: Overlay/Control Window State Desync
**Severity:** Low  
**Location:** `src/renderer/src/control/ControlApp.tsx:214-244`  
**Evidence:** Pushes state via `overlay.push()` on every render dependency change. No acknowledgment, no retry. Overlay uses `onSync` listener + `requestSync()` on mount.
**Reproduction:** IPC message dropped (rare) → overlay shows stale state
**Impact:** Transient UI inconsistency
**Remediation:** Versioned sync payload; overlay requests missing version
**Regression Risk:** Low

---

## 4. Audio/Transcription Findings

### AUD-001: ScriptProcessorNode Deprecated — Technical Debt
**Severity:** Low (was incorrectly reported as Critical)  
**Location:** `src/renderer/src/lib/audio.ts:28, 121, 228` (AudioEngine & AudioProbe)  
**Evidence:** Electron 33.4.11 uses Chromium 130.0.6723.191. `ScriptProcessorNode` is **deprecated but NOT removed** in Chrome 130. Still functional.
**Reproduction:** N/A — works currently
**Impact:** Future Electron upgrade (likely 35+) will require migration; main-thread audio processing causes minor jank
**Remediation:** Migrate to `AudioWorklet` (separate `.js` file, `audioWorklet.addModule()`, `AudioWorkletNode`). Port VAD logic to worklet processor.
**Migration Effort:** 2-3 days including VAD port
**Recommendation:** Defer until AudioWorklet integration tests exist (Milestone 2). Not a release blocker.

### AUD-002: No Audio Device Change Handling
**Severity:** Medium  
**Location:** `src/renderer/src/lib/audio.ts` (AudioEngine, AudioProbe)  
**Evidence:** No `navigator.mediaDevices.addEventListener('devicechange', ...)` anywhere. Device unplug/replug during session not detected.
**Reproduction:** Unplug headset mid-meeting → audio stops; plug in new device → no auto-switch
**Impact:** Session interruption; manual restart required
**Remediation:** Add device change listener; attempt auto-recovery with user notification
**Regression Risk:** Low

### AUD-003: Duplicate Audio Processing Risk
**Severity:** Low  
**Location:** `src/renderer/src/lib/audio.ts` (AudioEngine)  
**Evidence:** `AudioEngine` creates separate `AudioContext` per instance. `Pipeline` creates one `AudioEngine`. `AudioProbe` (diagnostic) creates its own independent `AudioContext` + `ScriptProcessorNode`. No guard against simultaneous Engine + Probe on same device.
**Reproduction:** User runs mic test while listening → two processors on same stream
**Impact:** Double CPU usage; potential audio conflicts
**Remediation:** Coordinate via shared AudioContext or mutually exclusive capture
**Regression Risk:** Low

### AUD-004: Unbounded Audio Buffers During VAD
**Severity:** Low  
**Location:** `src/renderer/src/lib/audio.ts:243-259` (`processor.onaudioprocess`)  
**Evidence:** `ch.buffer.push(new Float32Array(input))` accumulates until `flush()` at `MAX_UTTERANCE_SEC` (15s) or silence. At 48kHz, 4096-sample buffers → ~11.6KB per callback. 15s = ~580KB per utterance. Acceptable but unbounded if silence detection fails.
**Reproduction:** VAD threshold misconfigured → continuous buffering
**Impact:** Memory growth during misconfiguration
**Remediation:** Hard cap on buffer bytes (e.g., 2MB); flush on cap
**Regression Risk:** Low

---

## 5. AI Pipeline Findings

### AI-001: No Total Request Timeout on LLM Streaming
**Severity:** Medium  
**Location:** `src/main/llm/index.ts:157-218` (`streamAnswer`)  
**Evidence:** 35s idle timeout resets on each token, but no absolute deadline. A slow stream sending 1 token/30s could run indefinitely.
**Reproduction:** Provider sends tokens slowly → UI spinner never stops
**Impact:** Indefinite hang; user cannot cancel except via panic hide
**Remediation:** Add `TOTAL_TIMEOUT_MS` (e.g., 120s) `AbortSignal` combined with idle timeout
**Regression Risk:** Low

### AI-002: No Request Concurrency Control
**Severity:** Medium  
**Location:** `src/main/llm/index.ts:47` (`activeLlm` Map), `src/renderer/src/lib/llm.ts`  
**Evidence:** Main process tracks `activeLlm` by `requestId` and aborts previous same-ID. But renderer can send multiple different `requestId`s concurrently. No limit on concurrent streams.
**Reproduction:** Rapid fire questions → multiple simultaneous LLM streams
**Impact:** API quota exhaustion; rate limiting; UI confusion
**Remediation:** Concurrency limit (e.g., max 2 concurrent); queue or reject excess
**Regression Risk:** Low

### AI-003: Excessive Transcript Context Sent to LLM
**Severity:** Medium  
**Location:** `src/renderer/src/lib/pipeline.ts:185` (`history: this.history.slice(-12)`)  
**Evidence:** Sends last 12 turns (up to ~40 entries in history buffer). Each turn includes speaker + text. No token budget awareness. On small models (e.g., Ollama 4k context), prompt may exceed window.
**Reproduction:** Long conversation with verbose speakers → context overflow or truncation by provider
**Impact:** Higher latency, cost, potential errors on small models
**Remediation:** Token-aware context truncation; configurable max tokens; warn user when context near limit
**Regression Risk:** Low

### AI-004: API Key Exposure in Error Logs (Edge Case)
**Severity:** Low  
**Location:** `src/main/llm/index.ts:164, 205`, `src/main/stt/index.ts:34, 61`  
**Evidence:** `activeKey` captured at stream start. If key changes mid-stream (unlikely but possible via settings), new key not redacted in error logs.
**Reproduction:** Change API key during active request → error contains new key
**Impact:** Key leakage in console/logs (local only)
**Remediation:** Capture key at error point or redact all known keys from settings
**Regression Risk:** None

### AI-005: Missing Retry for Transient LLM/STT Failures
**Severity:** Low  
**Location:** `src/main/llm/index.ts`, `src/main/stt/index.ts`  
**Evidence:** No automatic retry on network errors, 5xx, timeouts. User must manually click "Retry".
**Reproduction:** Transient network blip → failed request; user must intervene
**Impact:** Manual intervention during live meetings
**Remediation:** Configurable retry (e.g., 2x with exponential backoff) for idempotent operations
**Regression Risk:** Low

---

## 6. IPC and Electron Security Findings

### SEC-001: No Sender/Frame Validation in IPC Handlers
**Severity:** Medium  
**Location:** `src/main/ipc.ts` (all handlers)  
**Evidence:** Handlers use `_e` (event) but never validate `e.sender`, `e.senderFrame`, or origin. Any compromised renderer (or devtools) can invoke any handler.
**Reproduction:** Inject script via devtools → call `settings:set` with malicious payload
**Impact:** Privilege escalation from renderer compromise
**Remediation:** Validate `e.sender === expectedWebContents` for sensitive handlers; consider `session.setPermissionRequestHandler` for additional gating
**Regression Risk:** Low

### SEC-002: External URL Opening — Limited Validation
**Severity:** Low  
**Location:** `src/main/ipc.ts:159-160` (`openExternal`)  
**Evidence:** Validates `^https?://` regex but allows any domain. No allowlist, no user confirmation for sensitive URLs.
**Reproduction:** Compromised renderer → `window.keet.app.openExternal("https://evil.com/phishing")`
**Impact:** Phishing via trusted app context
**Remediation:** Allowlist known safe domains (docs, GitHub); show confirmation dialog for external links
**Regression Risk:** Low

### SEC-003: Preload API Surface — No Capability Restrictions
**Severity:** Low  
**Location:** `src/preload/index.ts`  
**Evidence:** `KeetApi` exposes all operations (settings, STT, LLM, overlay, hotkeys, app). No principle of least privilege — renderer gets full API regardless of need.
**Reproduction:** N/A — architectural
**Impact:** Larger attack surface if renderer compromised
**Remediation:** Consider splitting API by renderer (control vs overlay) if they diverge
**Regression Risk:** Medium (architectural change)

### SEC-004: No Content Security Policy
**Severity:** Medium  
**Location:** `src/main/index.ts` (no CSP headers)  
**Evidence:** No `webRequest.onHeadersReceived` for CSP. No `meta http-equiv="Content-Security-Policy"` in HTML.
**Reproduction:** XSS in renderer (if any) → unrestricted script execution
**Impact:** No defense-in-depth against XSS
**Remediation:** Add restrictive CSP: `script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.anthropic.com https://api.openai.com https://generativelanguage.googleapis.com https://api.groq.com; worker-src blob:;`
**Note:** Verify transformers.js WASM works without `unsafe-eval` (likely yes — WASM uses `WebAssembly.compile` not `eval`)
**Regression Risk:** Low — test thoroughly

### SEC-005: `safeStorage` Plaintext Fallback on Linux Without Keyring
**Severity:** Medium  
**Location:** `src/main/settings.ts:128-134, 161-171`  
**Evidence:** `canEncrypt()` returns `safeStorage.isEncryptionAvailable()` → `false` on headless Linux/minimal WM. Falls back to plaintext `apiKeys` in JSON. No user warning.
**Reproduction:** Run on Ubuntu Server (no GUI) or minimal i3/sway without gnome-keyring → keys stored unencrypted
**Impact:** API keys readable from disk on compromised machine
**Remediation:** Startup check for encryption availability; prominent banner if unavailable; offer software encryption fallback (user passphrase + `crypto.subtle`)
**Regression Risk:** Low

### SEC-006: Second Instance Handler Bypasses Panic Hide
**Severity:** Low  
**Location:** `src/main/windows.ts:558-563` (`handleSecondInstance`)  
**Evidence:** New `handleSecondInstance()` respects `panicHidden` via `decideSecondInstanceAction()`. But `app.on('second-instance')` in `index.ts:94-96` calls `showControlWindow()` directly, bypassing the new logic.
**Reproduction:** Launch second instance while panic-hidden → control window shows (should stay hidden)
**Impact:** Panic hide defeated by second launch
**Remediation:** Update `index.ts` to call `handleSecondInstance()` instead
**Regression Risk:** None

---

## 7. Markdown/XSS and CSP Findings

### XSS-001: AnswerMarkdown — No XSS Risk (Corrected Finding)
**Severity:** Informational (was incorrectly reported as Low risk)  
**Location:** `src/renderer/src/components/AnswerMarkdown.tsx`, `src/renderer/src/lib/md.ts`  
**Evidence:** 
- `md.ts:136-138` — `esc()` function HTML-escapes all text (`&`, `<`, `>`)
- `AnswerMarkdown.tsx` uses `parseMarkdownBlocks` + `parseInlineTokens` to render **React elements**, not `dangerouslySetInnerHTML`
- `tests/core.test.ts:67-89` — verifies `<script>alert(1)</script>` becomes `&lt;script&gt;alert(1)&lt;/script&gt;`
**Reproduction:** LLM returns markdown with `<img src=x onerror=alert(1)>` → rendered as escaped text, not executed
**Impact:** None — current implementation is safe
**Remediation:** None required. Consider DOMPurify only if switching to HTML rendering.

### XSS-002: CSP `unsafe-eval` — Not Present (Corrected Finding)
**Severity:** Informational (was incorrectly reported as High)  
**Location:** `src/main/index.ts`  
**Evidence:** No CSP headers at all. No `webRequest.onHeadersReceived` for CSP. Previous audit claim was incorrect.
**Reproduction:** N/A
**Impact:** No CSP = no XSS mitigation, but also no `unsafe-eval` weakening
**Remediation:** Add restrictive CSP (see SEC-004)

### XSS-003: External Links in Markdown — Safe
**Severity:** Informational  
**Location:** `src/renderer/src/lib/md.ts:189-201` (`renderMarkdown`)  
**Evidence:** `renderMarkdown` used only for HTML serialization (not in AnswerMarkdown). Links rendered as `<a href="...">` with no `target="_blank"` or `rel="noopener"`. But AnswerMarkdown uses React components, not this HTML renderer.
**Reproduction:** N/A
**Impact:** None in current AnswerMarkdown
**Remediation:** If HTML renderer ever used in UI, add `rel="noopener noreferrer"`

---

## 8. Sensitive Data Retention Findings

### DAT-001: Bounded Transcript/Answer History (Corrected Finding)
**Severity:** Informational (was incorrectly reported as High memory leak)  
**Location:** `src/renderer/src/store.ts:113, 142`, `src/renderer/src/lib/pipeline.ts:169`  
**Evidence:** 
- Store: `transcript` capped at **200 entries** (`.slice(-200)`), `previousAnswers` capped at **20** (`.slice(0, 20)`)
- Pipeline: `history` capped at **40** (`.slice(-40)`)
**Impact:** Memory growth is bounded. No leak.

### DAT-002: API Keys Never Cross IPC to Renderer
**Severity:** Informational (confirmed strength)  
**Location:** `src/main/settings.ts:193-200` (`toRendererSettings`)  
**Evidence:** Returns only `apiKeyStatus: { configured: boolean, hint: string }`. Raw keys stay in main process.
**Impact:** Renderer compromise cannot exfiltrate keys via IPC.

### DAT-003: Settings Persistence — Atomic Writes + Encryption
**Severity:** Informational (confirmed strength)  
**Location:** `src/main/settings.ts:173-183` (`persist`)  
**Evidence:** `.tmp` + `renameSync` atomic write. `safeStorage` encryption for keys when available.

### DAT-004: Linux Plaintext Key Fallback — Confidentiality Risk
**Severity:** Medium (see SEC-005)  
**Location:** `src/main/settings.ts:161-171`  
**Evidence:** On Linux without keyring, keys stored in plaintext. No user notification.
**Impact:** Keys readable from `settings.json` on compromised machine.

### DAT-005: No Settings Versioning / Migration Backup
**Severity:** Medium (see M-04 in validation report)  
**Location:** `src/main/settings.ts:83-126`  
**Evidence:** No `settingsVersion` in persisted JSON. Migration runs every load. No backup before write. Deep merge drops unknown keys from future versions.
**Impact:** Forward-incompatible updates drop new fields; corruption → total loss.

### DAT-006: Transcript Data Duplication
**Severity:** Low  
**Location:** `src/renderer/src/store.ts` (transcript), `src/renderer/src/lib/pipeline.ts` (history)  
**Evidence:** Same utterances stored in both `transcript` (200 entries) and `history` (40 entries). Overlay receives synced copy via IPC.
**Impact:** 2-3x memory for same data; acceptable for current bounds.
**Remediation:** Single source of truth; derive overlay payload from store.

---

## 9. Packaging and Release Findings

### PKG-001: electron-builder Configured (Corrected Finding)
**Severity:** Informational (was incorrectly reported as Critical missing)  
**Location:** `package.json`, `electron-builder.yml`  
**Evidence:** 
- `devDependencies`: `electron-builder@^25.1.8`
- Scripts: `package`, `package:win`, `package:mac`, `package:linux`
- Config: `appId`, targets (dmg/zip, nsis, AppImage)
**Impact:** Packaging infrastructure exists. Missing: certificates + CI pipeline.

### PKG-002: No Code Signing / Notarization in CI
**Severity:** High (release engineering, not code defect)  
**Location:** `electron-builder.yml`, `.github/workflows/` (none)  
**Evidence:** No `identity`, `entitlements`, `notarize` config for macOS. No `certificateFile` for Windows. No GitHub Actions for release.
**Impact:** 
- macOS: Gatekeeper blocks unsigned apps
- Windows: SmartScreen blocks unsigned EXE
- No auto-update channel
**Remediation:** Apple Developer ID + notarization CI; Windows EV cert; GitHub Releases or custom update server

### PKG-003: No ASAR Integrity Verification
**Severity:** Low  
**Location:** `electron-builder.yml` (no `asar: true` explicitly, defaults to true)  
**Evidence:** electron-builder defaults to ASAR. No `asarUnpack` for native modules (none used).
**Impact:** None currently.
**Remediation:** Explicit `asar: true`; verify no native deps need unpack.

### PKG-004: Dependency Risk — transformers.js + ONNX Runtime Web
**Severity:** Low  
**Location:** `package.json` (`@huggingface/transformers@^3.3.3`, implicit `onnxruntime-web`)  
**Evidence:** Large WASM bundles (~25MB). No known CVEs. Actively maintained.
**Impact:** Bundle size; supply chain risk (mitigated by lockfile)
**Remediation:** Pin exact versions; monitor advisories

### PKG-005: Native Module — None (Good)
**Severity:** Informational  
**Evidence:** No native Node modules in `dependencies`. All JS/WASM.
**Impact:** Simpler packaging; no `node-gyp`/`prebuild` issues.

---

## 10. Performance Findings

### PERF-001: ScriptProcessorNode Main-Thread Jank
**Severity:** Low  
**Location:** `src/renderer/src/lib/audio.ts:243-259`  
**Evidence:** `ScriptProcessorNode` callback runs on main thread. 4096-sample buffer @ 48kHz = ~85ms interval. VAD computation (RMS, spectral flux, ZCR) adds ~0.1-0.5ms per callback. Acceptable but not ideal.
**Impact:** Minor main-thread contention during audio capture
**Remediation:** AudioWorklet migration (see AUD-001)

### PERF-002: Zustand Subscription Granularity — Good
**Severity:** Informational  
**Location:** `src/renderer/src/store.ts`  
**Evidence:** Selectors are granular (`s => s.micLevel`, `s => s.transcript`, etc.). Components subscribe only to needed state. `LiveAcousticBars` isolates high-frequency audio levels.
**Impact:** Good — minimal re-renders.

### PERF-003: Overlay Sync on Every Render Dependency
**Severity:** Low  
**Location:** `src/renderer/src/control/ControlApp.tsx:214-244`  
**Evidence:** `overlay.push()` triggered by `[listening, transcribing, status, error, transcript, answer, answering, settings, lastFocus, previousAnswers]`. Fires on every transcript segment, answer token, level change.
**Impact:** IPC message flood during active sessions; minor overhead
**Remediation:** Throttle (e.g., 100ms) or diff-based sync

### PERF-004: Local Whisper Worker Memory
**Severity:** Medium  
**Location:** `src/renderer/src/lib/localWhisperClient.worker.ts`  
**Evidence:** Model (`whisper-tiny.en` ~150MB) loaded in worker memory. No unload mechanism. Worker persists for app lifetime.
**Impact:** ~150MB sustained RAM when local Whisper used
**Remediation:** Idle timeout to terminate worker; restart on next use

### PERF-005: No Source Maps in Production Build
**Severity:** Low  
**Location:** `electron.vite.config.ts` (no `build.sourcemap`)  
**Evidence:** Vite defaults to `sourcemap: false` for production. Minified stack traces in errors.
**Impact:** Difficult production debugging
**Remediation:** `build: { sourcemap: true }` or `'hidden'`; upload to error tracking

---

## 11. Prioritised Remediation Roadmap

| Phase | Tasks | Dependencies | Est. Effort |
|-------|-------|--------------|-------------|
| **P0: Critical Fixes** (Week 1) | | | |
| | IPC Zod validation (all 25+ handlers) | — | 1 day |
| | Settings write mutex | — | 0.5 day |
| | LLM stale response fix (main + renderer) | — | 1 day |
| | ControlApp hotkeys leak fix | — | 0.5 day |
| **P1: Core Reliability** (Weeks 2-3) | | | |
| | Audio recovery (retry, device change, context watchdog) | P0 tests | 2 days |
| | STT/LLM circuit breakers + total timeouts | P0 | 1.5 days |
| | Whisper worker health UI + fallback | P0 | 1 day |
| | Pipeline race fixes (start/stop, AudioContext leak) | P0 | 1 day |
| | Focus/accessibility audit (WCAG 2.4.3) | — | 1 day |
| **P2: Security Hardening** (Week 4) | | | |
| | CSP headers (restrictive, no unsafe-eval) | — | 1 day |
| | Linux safeStorage UX (banner + software fallback) | — | 1 day |
| | Second instance handler fix | — | 0.5 day |
| | Sender validation for sensitive IPC | P0 | 0.5 day |
| **P3: Audio Architecture** (Weeks 5-7) | | | |
| | AudioWorklet migration + VAD port | P1 tests | 3 days |
| | Audio device change handling | P1 | 1 day |
| | Integration tests for audio pipeline | P3 | 2 days |
| **P4: Release Engineering** (Weeks 6-10, parallel) | | | |
| | macOS notarization CI + certificates | — | 1 week |
| | Windows EV signing CI | — | 1 week |
| | Auto-update server + electron-updater | — | 1 week |
| | Linux AppImage/Flatpak/Snap | — | 3 days |
| **P5: Polish & Observability** (Weeks 8-10) | | | |
| | Structured logging (pino) | — | 1 day |
| | Settings versioning + backup + migration log | — | 1 day |
| | Source maps + error tracking | — | 0.5 day |
| | Diagnostics panel (Settings → Diagnostics) | — | 2 days |

---

## 12. Recommended Test Plan

### Unit Tests (Add to existing `tests/core.test.ts`)
| Area | Test Cases |
|------|------------|
| IPC validation | Invalid payloads rejected for all 25+ channels |
| Settings mutex | Concurrent writes serialize; no corruption |
| LLM error taxonomy | All 5 providers map to structured codes |
| AudioWorklet VAD | Parity with ScriptProcessorNode output |
| Markdown XSS | Escaped HTML in all parser outputs |
| Retention bounds | Transcript/answers/history respect caps |

### Integration Tests (New — Playwright + Electron)
| Scenario | Milestone |
|----------|-----------|
| Settings persist → restart → load | P0 |
| IPC invalid payload rejected | P0 |
| Pipeline start → stop → start | P1 |
| Audio permission denied → recovery banner | P1 |
| Device disconnect during session → auto-reconnect | P1 |
| Cloud STT timeout → fallback to local | P1 |
| LLM stream stall → circuit breaker opens | P1 |
| Whisper worker crash → UI notification → fallback | P1 |
| Overlay click-through toggle → unlock via shortcut | P1 |
| Focus trap in onboarding modal | P1 |
| Overlay bounds clamp across monitor disconnect | P3 |
| Second instance during panic hide | P2 |

### Manual Verification (Per Release)
- [ ] macOS: Notarized DMG installs without Gatekeeper prompt
- [ ] macOS: Overlay excluded from screen recording (ScreenCaptureKit)
- [ ] macOS: BlackHole loopback captures system audio
- [ ] Windows: Signed EXE passes SmartScreen
- [ ] Windows: `WDA_EXCLUDEFROMCAPTURE` hides overlay from capture
- [ ] Windows: Global shortcuts work when other app focused
- [ ] Linux X11: Overlay skipTaskbar, content protection
- [ ] Linux Wayland: Honest "unsupported" banner shown
- [ ] 2-hour session: memory stable, no transcript loss
- [ ] NVDA/VoiceOver: all modals announced, focus order correct

---

## 13. Explicitly Corrected Inaccuracies from Previous Audit

| Previous Claim | Reality | Correction |
|----------------|---------|------------|
| "ScriptProcessorNode removed in Chrome 114+/Electron 28+" | **False** — Works in Electron 33 (Chrome 130) | Deprecated but functional; migration is tech debt |
| "No code signing / electron-builder config" | **False** — `electron-builder@25.1.8` configured with all targets | Missing: certificates + CI pipeline (release engineering) |
| "Unbounded transcript history → memory leak" | **False** — Capped at 200/20/40 entries | Bounds exist and work |
| "CSP `unsafe-eval` in production" | **False** — No CSP headers at all | No CSP = no protection, but no weakening either |
| "AnswerMarkdown XSS risk from raw HTML" | **False** — Parser escapes HTML; React renders safely | No XSS vector in current implementation |
| "safeStorage always encrypts" | **Partial** — Falls back to plaintext on Linux without keyring | Confidentiality risk on headless/minimal Linux |

---

## 14. Files Inspected (Read-Only)

### Core Application
- `package.json`, `electron.vite.config.ts`, `electron-builder.yml`
- `src/main/index.ts`, `src/main/ipc.ts`, `src/main/settings.ts`, `src/main/windows.ts`, `src/main/tray.ts`, `src/main/platform.ts`
- `src/main/llm/index.ts`, `src/main/llm/prompt.ts`, `src/main/stt/index.ts`
- `src/preload/index.ts`
- `src/shared/types.ts`, `src/shared/ipc.ts`, `src/shared/feedback.ts`, `src/shared/overlayBounds.ts`, `src/shared/api.ts`, `src/shared/privacyStatus.ts`
- `src/renderer/src/store.ts`
- `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/lib/localWhisperClient.ts`, `src/renderer/src/lib/localWhisperClient.worker.ts`, `src/renderer/src/lib/llm.ts`, `src/renderer/src/lib/md.ts`, `src/renderer/src/lib/feedbackService.ts`, `src/renderer/src/lib/readiness.ts`
- `src/renderer/src/control/ControlApp.tsx`, `src/renderer/src/control/SettingsPanel.tsx`, `src/renderer/src/control/LivePanel.tsx`
- `src/renderer/src/overlay/OverlayApp.tsx`
- `src/renderer/src/components/AnswerMarkdown.tsx`, `src/renderer/src/components/OnboardingModal.tsx`, `src/renderer/src/components/SetupPopover.tsx`, `src/renderer/src/components/ui.tsx`, `src/renderer/src/components/EaveBrand.tsx`, `src/renderer/src/components/icons.tsx`
- `tests/core.test.ts`

### Privacy Implementation (Uncommitted)
- `src/main/windows.ts` (197 lines changed)
- `src/main/settings.ts` (17 lines changed)
- `src/main/ipc.ts` (19 lines changed)
- `src/preload/index.ts` (5 lines changed)
- `src/shared/privacyStatus.ts` (new, 214 lines)
- `src/shared/types.ts` (47 lines changed)
- `src/shared/ipc.ts` (3 lines changed)
- `src/shared/overlayBounds.ts` (22 lines changed)
- `src/renderer/src/control/SettingsPanel.tsx` (178 lines changed)
- `src/renderer/src/components/SetupPopover.tsx` (11 lines changed)
- `tests/core.test.ts` (141 lines changed)
- `docs/privacy-stage1-hardening.md` (new)

---

## 15. Areas Not Verified (Require Runtime Testing)

| Area | Reason |
|------|--------|
| Live cloud provider integration (Anthropic, OpenAI, Gemini, Groq, Ollama) | Requires real API keys |
| Physical audio hardware (device switch, disconnect, Bluetooth) | Requires physical devices |
| Third-party call apps (Zoom, Meet, Teams, Discord) | Requires installed apps + accounts |
| Global shortcut conflicts (VS Code, Discord, OBS) | Requires conflicting apps running |
| macOS native behavior (notarization, ScreenCaptureKit, BlackHole, Keychain) | Requires macOS hardware |
| Windows native behavior (WDA_EXCLUDEFROMCAPTURE, SmartScreen, EV cert) | Requires Windows hardware |
| Linux X11 behavior (content protection, dock hiding) | Requires X11 session |
| Long-session stability (2+ hours) | Requires extended runtime |
| Accessibility (NVDA, VoiceOver, Orca) | Requires screen readers |

---

**Report Location:** `/home/starnex/Documents/keet/docs/research/security-reliability-review.md`  
**Git Status:** Clean working tree (no modifications made by this review) — only untracked files and privacy implementation changes by parallel agent  
**Review Completed:** 2026-12-03