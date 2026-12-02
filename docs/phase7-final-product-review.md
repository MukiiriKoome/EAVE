# Eave — Phase 7: End-to-End Product Verification and Final Quality Review

## 1. Overall Product Assessment
Eave is a cohesive, dependable desktop AI companion across its Main Control Window, 10-section Settings, 3-step Onboarding, Unified Feedback System, and Floating Assistant. End-to-end Phase 7 verification uncovered **1 high-severity bug** and **3 medium-severity issues** — all fixed and verified with automated tests and real Electron QA runs.

## 2. Test Environment
- **OS / Kernel**: Ubuntu Linux (`Linux 7.0.0-44-generic x86_64`)
- **Display Server / Desktop**: Wayland (`XDG_SESSION_TYPE=wayland`, `XDG_CURRENT_DESKTOP=ubuntu:GNOME`)
- **Runtime**: Electron 33, React 18, TypeScript 5.7, electron-vite 2

## 3. Bugs Discovered & Fixed in Phase 7

| Severity | Issue | Fix | Verification |
| :--- | :--- | :--- | :--- |
| **High** | `isAiReady(settings)` returns `{ ready, reason }` (an object, always truthy). `!isAiReady(settings)` in `ControlApp.tsx` prevented `OnboardingModal` from auto-opening on first run, and `OnboardingModal.tsx` treated unconfigured providers as ready. | Updated both `ControlApp.tsx` and `OnboardingModal.tsx` to read `isAiReady(settings).ready`. | Verified in real Electron (`verify_phase7_e2e.mjs`): modal auto-opens on first run with unconfigured provider. |
| **Medium** | Saving an API key on Onboarding Step 1 immediately jumped to Step 2 via `useEffect([open, settings])`, preventing users from clicking **Test connection** on Step 1. | Scoped Step 1 skip to fresh modal open (`wasOpenRef`) only. | Verified in Electron: `{"stayedOnStep1":true,"showsConnected":true}`. |
| **Medium** | Once a user skipped onboarding, there was no UI control to reopen the 3-step setup guide later. | Added **Open 3-step setup guide** in `SetupPopover.tsx` and **Open setup guide** in `Settings → General` (`SettingsPanel.tsx`). | Verified in Electron: `{"hadReentryButton":true,"reopened":true}`. |
| **Medium** | `src/main/ipc.ts` lacked runtime validation on `settings:set-api-key`, `llm:start`, and `open-external` arguments, and `Settings → General` wording implied everything stayed strictly local without noting cloud provider transmission. | Added runtime provider/payload/URL guards in `src/main/ipc.ts` and updated the General privacy description to accurately distinguish local encrypted storage from cloud AI/STT transmission. | Verified via `typecheck`, `lint`, `test`, and `build`. |

## 4. Verification Results

### A. Automated Tests (`npm run typecheck && npm run lint && npm test && npm run build`)
- **TypeScript (`tsc --noEmit` node + web)**: Passed (0 errors).
- **ESLint**: Passed (0 errors, 0 warnings).
- **Unit & Regression Tests (`tests/core.test.ts`)**: **20 / 20 passed**, covering Markdown parsing/escaping, question detection, audio resampling & WAV encoding, all 6 conversation modes, `concise` vs `detailed` style guidance & blank-context omission, `shorter` directive, `isAiReady`, platform capability detection, `previousAnswers` archival, secret redaction & error sanitization, all 5 provider error formatters, STT/audio error formatters, inline validators, `feedbackService` deduplication/expiry/banners, and `clampOverlayBounds`.
- **Production Build (`electron-vite build`)**: Succeeded cleanly (`main`, `preload`, `control`, `overlay`, local Whisper worker).

### B. Real Electron Interaction Tests (`verify_phase7_e2e.mjs` + Phase 4–6 harnesses)
- **First-Time Onboarding**: Auto-opens on unconfigured first launch, accepts API key, stays on Step 1 for **Test connection** (controlled IPC handler), skips cleanly, and reopens from `Settings → General`.
- **Overlay Code-Block Copy**: Clicking `Copy typescript snippet` in `OverlayApp` verified real native Electron `clipboard.readText()` contains `handleWebhook`.
- **Overlay Dragging, Opacity & Click-Through**: Verified pointer drag IPC (`dragStart`/`dragMove`/`dragEnd`), `isAlwaysOnTop: true`, live opacity adjustment (`78%`), click-through `Locked` badge & warning recovery banner, close/recreate without duplicate windows, and Dark/Light themes.
- **Small Window Layout**: Verified `780×560` Light theme renders cleanly without clipping or overflow.

### C. Privacy & Security Audit
- Raw API keys never cross IPC to the renderer (`toRendererSettings` sends only `apiKeyStatus: { configured, hint }`).
- API keys are encrypted via Electron `safeStorage` when OS keychain encryption is available.
- `redactSecrets` & `sanitizeErrorText` scrub credentials (`sk-ant-`, `sk-`, `AIza`, `gsk_`, `Bearer ...`) and stack traces.
- Settings persistence writes atomically (`.tmp` + `renameSync`) *before* mutating in-memory `cache`, throwing a user-facing error on disk failure.
- Window lifecycle listeners (`display-metrics-changed`, `display-removed`) are cleaned up on `closed` to prevent listener leaks.

## 5. Screenshots (Actual Electron App)

### Onboarding Step 1 (Auto-Opened & Connection Verified)
![Onboarding Step 1 verified](screenshots/phase7-onboarding-verified.png)

### Small Window Layout (780×560, Light Theme)
![Small window light theme](screenshots/phase7-small-window-light.png)

## 6. Manual Tests Still Outstanding & Platform Limitations
The following cannot be fully verified in an automated headless/controlled harness and require your interactive desktop testing:
1. **Live Cloud Providers**: Real API calls, streaming latency, and quota/rate-limit handling against live Gemini, Anthropic, OpenAI, Groq, and local Ollama instances with real credentials.
2. **Physical Audio Hardware & Third-Party Call Apps**: Real microphone selection/disconnects, VAD utterance segmentation, and system/call audio capture with live Zoom, Google Meet, or Microsoft Teams calls.
3. **Physical Wayland Pointer Drag & Global Hotkeys**: Physical mouse dragging of the overlay across multi-monitor setups and physical `Ctrl+Shift+C` / `Ctrl+Shift+H` global shortcut recovery while another application has focus.
4. **Cross-Platform Behaviour**: Windows (`WDA_EXCLUDEFROMCAPTURE` full-desktop exclusion) and macOS (Dock hiding, non-focusable overlay, BlackHole loopback) require native Windows/macOS machines.
5. **Ubuntu GNOME Wayland Limitation (Preserved Honestly)**: Full-desktop screen-capture exclusion is unsupported on Linux Wayland compositors; Eave accurately reports this status and recommends sharing a single application window rather than the entire desktop.
