# Eave — Independent Full-Application Engineering, Architecture, Functionality & Quality Audit

**Repository:** `/home/starnex/Documents/keet` (`main` @ `9dfbbeb`)  
**Audit Date / Snapshot Window:** `2026-12-04T08:02:13+03:00` – `2026-12-04T08:15:37+03:00`  
**Audit Mode:** Strictly read-only inspection & non-destructive verification (`0` implementation or test edits)  
**Target Platform:** Ubuntu Linux / GNOME Wayland (secondary references to Windows / macOS where APIs differ)

---

## Evidence Classification Legend

Every technical statement in this audit uses one of the following explicit evidence tags:

| Tag | Meaning |
|---|---|
| **[Verified]** | Observed directly from a command execution, compiler/linter run, test runner output, or filesystem `stat` in this audit window. |
| **[Code-inspected]** | Read directly from source, test, config, or build files in this audit session with exact file paths and symbol/line references. |
| **[Reported]** | Stated in repository documentation or prior verification reports (`docs/research/*`, `docs/*`), **not** re-executed or independently reproduced in this audit window. |
| **[Unverified]** | Could not be tested in this environment (e.g., live microphone/PipeWire audio hardware, GNOME Wayland portal dialogs, live third-party API keys, Windows `WDA_EXCLUDEFROMCAPTURE`, macOS `BrowserWindow` behavior). |
| **[Defect]** | Confirmed bug, compile failure, security/privacy gap, or regression observed directly in code or tool output during this audit. |

---

## A. Executive Summary

### 1. Overall Engineering Verdict
**Not production-ready as of `2026-12-04T08:14+03:00`.**

While Eave's Electron main-process backend (`9dfbbeb`), token budgeter, local CV/document extraction pipeline, and Career data/prompt-safety architecture show substantial engineering depth, **the live working tree does not currently typecheck cleanly**, contains a **runtime crash in `CareerWorkspace`**, exhibits **active UI regressions/half-finished edits from concurrent UI refactoring**, and lacks **P0/P1 backend safeguards (`career:save` input validation, `listGeminiModels` timeout, `stt:cancel`) as well as any automated UI/DOM or Electron end-to-end tests**.

### 2. What Actually Works Solidly Today
- **Node/Backend Compilation & Core Unit/Integration Suite [Verified]:** `npm run typecheck:node` passes (`0` errors), `npm run lint` passes (`0` errors, `4` warnings), `git diff --check` is clean, and all `80/80` Node tests in `tests/core.test.ts` (which bundle `cvImport.test.ts`, `career.test.ts`, `careerLlm.test.ts`, and `stage5Hardening.test.ts`) pass against mocked/temp harnesses in `3.29s`.
- **Electron Process & Sandbox Hardening [Code-inspected]:** Both `controlWindow` and `overlayWindow` enforce `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webviewTag: false`, CSP injection, `will-navigate` / `setWindowOpenHandler` origin allowlisting (`isAllowedAppNavigationUrl`, `isAllowedExternalUrl`), mainFrame sender-role assertions (`control` vs `overlay`), and control-only media/display-capture permission gating (`src/main/windows.ts`, `src/main/index.ts`, `src/main/ipc.ts`).
- **Session State Machine & Race Protection [Code-inspected] [Verified on unit mocks]:** `Pipeline` (`src/renderer/src/lib/pipeline.ts`) isolates sessions via monotonic `sessionGeneration`, `answerSeq`, `audioStartSeq`, and `summaryJobVersion` counters, bounds live transcription concurrency (`MAX_INFLIGHT_TRANSCRIPTIONS = 3`), and cancels in-flight streams cleanly across pause/end/reset transitions.
- **Prompt Assembly, Token Budgeting & Secret Redaction [Code-inspected] [Verified on unit mocks]:** Supports 7 LLM providers (`anthropic`, `openai`, `gemini`, `groq`, `fireworks`, `openai-compatible`, `ollama`) with mode-scoped Persistent Profile & Career Memory filtering, rolling conversation summarization, conservative token reduction retries (`executeWithContextBudgetRetry`), untrusted-document delimiter sanitization (`wrapUntrustedDocument`), fail-closed Career external AI consent, and API-key encryption (`safeStorage`) with strict overlay stripping (`toOverlayRendererSettings`, `stripProfileForOverlay`).
- **Overlay Clamping & Debounced Persistence [Code-inspected] [Verified on unit mocks]:** Multi-monitor display clamping (`clampOverlayBounds`), `overlayDragBy` delta clamping (`±200 px`), and `350 ms` coalesced bounds persistence flushing cleanly on window close and app quit (`src/main/overlayBoundsPersistence.ts`).

### 3. Critical Blockers & Material Gaps Found
1. **[Defect / P0 Compile & UI Breakage] Active TypeScript Failure (`21` errors across `4` renderer files) [Verified]:** `npm run typecheck:web` fails at `08:14:39+03:00` while Claude Code (`PID 195328`) is mid-edit on UI/UX refinement:
   - `src/renderer/src/components/ui.tsx:564` contains a stray mid-file `import { useId, useRef, useState, useEffect } from "react";` (producing `17` TS errors in `Tooltip`: duplicate hook identifiers, missing `React` default import for `React.Children` / `React.cloneElement`, untyped child props, unused `isFocused`).
   - `src/renderer/src/career/CareerWorkspace.tsx:353` passes `onSaveCareer={saveCarey}` (typo for `saveCareer`), causing a fatal TS error and a runtime `ReferenceError` when opening **Career → Job Match**.
   - Unused local variables in `src/renderer/src/control/LivePanel.tsx:417` (`transcriptionState`) and `src/renderer/src/overlay/OverlayApp.tsx:391-392` (`opacitySliderId`, `fontSizeSliderId`).
   - *Important tooling observation:* `out/` was built at `08:10` without error because `electron-vite build` / Vite / esbuild does **not** run `tsc` before bundling (`package.json:33,37`), allowing broken TSX types (and runtime bugs like `saveCarey`) into `out/`.
2. **[Defect / P0 Data Loss] Unvalidated `career:save` Payload Silently Wipes `career-profile.json` [Code-inspected]:** Calling `window.keet.career.save(null as any)` or a non-object passes `null` through `ipc.ts:645-648` -> `careerStore.ts:138-149` -> `normalizeCareerProfile` (`career.ts:475-477`), silently resetting and persisting an empty `CareerProfile` over valid saved user records; `saveCareerProfile` also lacks a raw payload byte-size cap prior to normalization.
3. **[Defect / P1 UX] Overlay Visual Drag Handle Still Ignores Pointer Drag [Code-inspected]:** In `OverlayApp.tsx:274-296,416-426`, `onHeaderPointerDown` aborts whenever `target.closest("button, ...")`, which matches the `<button aria-label="Drag handle for floating assistant position">` itself. Dragging the grip icon with a mouse does nothing (empty header space works; keyboard arrow keys on the focused button work).
4. **[Defect / P1 Reliability] Hanging External Calls & Missing Cancellation Paths [Code-inspected]:**
   - `listGeminiModels` (`providerService.ts:527-567`, `llm/index.ts:128-131`) lacks any timeout or `AbortSignal` (unlike Groq/Fireworks/OpenAI/Ollama's `10_000 ms` timeout).
   - Career AI workflows via `runProviderCompletion` (`llm/index.ts:787-822`) bypass `diagnostics.ts` latency/failure recording and stream idle timeouts, and `runCareerWorkflowWithTransport` (`careerLlm.ts:189-215`) awaits `transport(...)` directly instead of `Promise.race` with an abort promise (causing indefinite hang if an underlying SDK ignores `signal`).
   - `stt:transcribe` (`src/main/stt/index.ts:53,61-70`) has no `stt:cancel` IPC path when a session stops or ends.
5. **[Gap] Zero Automated UI, DOM, Audio Hardware, or Electron E2E Tests [Code-inspected]:** All `80` automated tests run in Node via `esbuild` on non-JSX TypeScript modules. React components, Playwright/Electron IPC round-trips, Wayland portals, audio hardware capture, and real cloud endpoints have **no automated test coverage**.

---

## B. Repository & Workspace State Snapshot

Captured directly during the audit window (`2026-12-04T08:11:40+03:00` – `08:15:37+03:00`):

- **Branch & `HEAD` [Verified]:** `main` at `9dfbbeb` (`fix(electron): harden backend reliability and security`).
- **Recent Commit History (`git log -n 12 --oneline`) [Verified]:**
  - `9dfbbeb` `fix(electron): harden backend reliability and security`
  - `90dbb2b` `feat(career): add career intelligence workspace`
  - `ba08573` `feat(career): add local CV import and profile mapping`
  - `db8f013` `docs(research): document phase 7 integration verification`
  - `d98fd14` `feat(phase-7): harden integration, reliability, and privacy`
  - `39a6e22` `feat(icons): complete Eave app icon adoption across packaging and UI`
  - `5953232` `feat(ui): redesign AI provider configuration`
  - `bf1e377` `feat(ui): establish accessible design system foundations`
  - `f2d860d` `feat(phase-4-6): implement session lifecycle, persistent profile, rolling summaries, and diagnostics`
  - `dda8b45` `docs: add privacy, security, architecture, and context integration reports`
  - `0db08c4` `feat(context): implement continuity, native multi-turn assembly, and token budgeting`
  - `c4f3d29` `feat(llm): add Groq and Fireworks providers, strict routing, and performance diagnostics`
- **Concurrent Agent Activity [Verified]:** `claude --continue` (`PID 195328`, child of `fcc-claude` `PID 195323`) was actively running during this audit, editing renderer UI files (`08:04–08:09`) and running a build (`08:10`). Zero `electron` or `vite dev` app instances were running at `08:15`.
- **Uncommitted Working Tree Inventory (`19` Modified, `6` Untracked prior to this audit report) [Verified]:**

| File | Git State | Last Modified (`+03:00`) | Likely Area / Owner | Notes |
|---|---|---|---|---|
| `src/shared/api.ts` | `M` | `06:58:59` | Shared / Frontend-Backend | Adds `overlay.dragBy` interface |
| `src/shared/ipc.ts` | `M` | `06:59:10` | Shared / Frontend-Backend | Adds `IPC.overlayDragBy` channel |
| `src/preload/index.ts` | `M` | `06:59:34` | Preload / Shared | Exposes `window.keet.overlay.dragBy` |
| `src/shared/ipcValidation.ts` | `M` | `07:38:48` | Stage 5 Integration / Backend | Adds `validateOverlayDragDelta` (`±200 px`) |
| `src/main/overlayBoundsPersistence.ts` | `??` | `07:38:55` | Stage 5 Integration / Backend | `350 ms` debounced bounds saver + `dispatchOverlayDragBy` |
| `src/main/windows.ts` | `M` | `07:39:45` | Stage 5 Integration / Backend | `moveOverlayBy`, debounce/flush hooks |
| `src/main/ipc.ts` | `M` | `07:39:54` | Stage 5 Integration / Backend | `IPC.overlayDragBy` listener & bounds cancel on reset |
| `src/main/index.ts` | `M` | `07:40:00` | Stage 5 Integration / Backend | Flushes overlay bounds on `will-quit` |
| `tests/stage5Hardening.test.ts` | `M` | `07:40:44` | Stage 5 Integration / Backend | 2 integration tests for drag & debounce |
| `docs/research/stage5-integration-verification.md` | `??` | `07:46:53` | Stage 5 Integration / Backend | Pre-UI-pass integration verification log |
| `src/renderer/src/components/AnswerMarkdown.tsx` | `M` | `05:26:33` | Claude UI / Frontend | Markdown formatting refinements |
| `src/renderer/src/components/Combobox.tsx` | `M` | `06:21:32` | Claude UI / Frontend | WAI-ARIA combobox updates |
| `src/renderer/src/control/SettingsPanel.tsx` | `M` | `07:22:13` | Claude UI / Frontend | Settings refinements |
| `src/renderer/src/lib/sessionStyle.ts` | `??` | `07:22:59` | Claude UI / Frontend | Helper styles for session states |
| `src/renderer/src/components/AiProvidersPanel.tsx` | `M` | `07:24:42` | Claude UI / Frontend | Provider UI refinements |
| `src/renderer/src/components/CvImportModal.tsx` | `M` | `07:26:35` | Claude UI / Frontend | Import review modal updates |
| `src/renderer/src/index.css` | `M` | `07:50:35` | Claude UI / Frontend | Design token adjustments |
| `src/renderer/src/career/CareerWorkspace.tsx` | `M` | `07:58:35` | Claude UI / Frontend | **Contains `saveCarey` TS/runtime bug (`L353`)** |
| `src/renderer/src/components/OnboardingModal.tsx` | `M` | `08:04:35` | Claude UI / Frontend | Stepper `role="tablist"` & focus updates |
| `src/renderer/src/overlay/OverlayApp.tsx` | `M` | `08:05:40` | Claude UI / Frontend | Slider IDs unused (`L391-392`); grip drag bug (`L296`) |
| `src/renderer/src/components/ui.tsx` | `M` | `08:08:45` | Claude UI / Frontend | **Broken mid-file `import` in `Tooltip` (`L564`)** |
| `src/renderer/src/control/LivePanel.tsx` | `M` | `08:09:48` | Claude UI / Frontend | `LiveStatusCompound`; unused `transcriptionState` (`L417`) |
| `docs/overlay-architecture.md` | `??` | `05:36:40` | Claude UI / Docs | Newer doc duplicating/drifting from `docs/architecture/overlay-architecture.md` |
| `docs/research/stage5-frontend-quality-audit.md` | `??` | `06:11:25` | Claude UI / Docs | Stage 5 Phase A frontend audit |
| `docs/research/full-product-design-audit.md` | `??` | `07:41:20` | Claude UI / Docs | 904-line UI/UX design audit |

- **Build Output Status [Verified]:** `out/main/index.js` (`08:10:06`), `out/preload/index.js` (`08:10:06`), `out/renderer/{control,overlay}.html` (`08:10:18`). Notice `out/` predates only nothing after `08:10`, yet reflects the un-typechecked `ui.tsx:564` / `CareerWorkspace.tsx:353` / `LivePanel.tsx:417` / `OverlayApp.tsx:391-392` state.

---

## C. Full Architecture Map

```mermaid
flowchart LR
  subgraph Control["Control Renderer (sandbox: true, backgroundThrottling: false)"]
    UI["ControlApp / LivePanel / SettingsPanel / CareerWorkspace"]
    Store["Zustand Store (store.ts + feedbackService.ts)"]
    Audio["AudioEngine / AudioProbe (WebAudio ScriptProcessorNode)"]
    Pipe["Pipeline State Machine (pipeline.ts)"]
    Worker["LocalWhisper WebWorker (@huggingface/transformers WASM)"]
    UI <--> Store
    Audio -->|"Utterance Float32Array (16kHz)"| Pipe
    Pipe <-->|"local-whisper"| Worker
    Pipe <--> Store
  end

  subgraph Preload["Preload Bridge (contextBridge window.keet)"]
    API["Strict channel & callback wrappers (src/preload/index.ts)"]
  end

  subgraph Main["Electron Main Process"]
    IPC["IPC Handlers + assertTrustedSender (src/main/ipc.ts)"]
    Win["Window Manager + Bounds Clamping & 350ms Debounce (windows.ts + overlayBoundsPersistence.ts)"]
    Sett["Settings + safeStorage Key Store + Profile (settings.ts)"]
    Diag["Diagnostics Ring Buffer & Scrubbed Stats (diagnostics.ts)"]
    CareerStore["Career Store + .bak Recovery (careerStore.ts)"]
    Docs["Local Document Parsers: PDF/DOCX/TXT + pdftotext fallback (src/main/documents/*)"]
    STT["Cloud STT Forwarder: Groq / OpenAI (src/main/stt/index.ts)"]
    LLM["LLM Router + Prompt + Budgeter + Summarizer + Career LLM (src/main/llm/*)"]
    Tray["Tray & Shortcuts (tray.ts + windows.ts)"]
  end

  subgraph Overlay["Overlay Renderer (sandbox: true, stripped profile/career)"]
    OUI["OverlayApp (read-only mirrored state, manual trigger, click-through & dragBy)"]
  end

  Pipe -->|"cloud stt WAV / llm:start / summarize"| API
  UI -->|"career / documents / settings / window ops"| API
  API <--> IPC
  OUI <-->|"overlay-allowed channels only"| API
  IPC --> Win & Sett & Diag & CareerStore & Docs & STT & LLM & Tray
  LLM -->|"HTTPS / local Ollama"| Providers["Anthropic / OpenAI / Gemini / Groq / Fireworks / Custom / Ollama"]
  STT -->|"HTTPS FormData"| SttCloud["Groq / OpenAI Whisper APIs"]
```

### Subsystem Inventory (`src/`)

| Subsystem | Key Files | Responsibility | Status |
|---|---|---|---|
| **Main Bootstrap & Lifecycle** | `src/main/index.ts`, `platform.ts`, `tray.ts`, `appIcon.ts`, `safeIpc.ts` | Single-instance lock, display/media permission gating, OS capability detection, Linux/macOS tray, frame-safe IPC sends, `will-quit` bounds flush | `[Code-inspected]` |
| **Windowing & Bounds** | `src/main/windows.ts`, `overlayBoundsPersistence.ts`, `src/shared/overlayBounds.ts`, `src/shared/privacyStatus.ts` | `controlWindow` & `overlayWindow` creation, `setContentProtection` (best-effort), `focusable` platform split, display work-area clamping, `350 ms` debounced bounds save, panic hide | `[Code-inspected]` |
| **IPC Contracts & Guards** | `src/shared/{api,ipc,ipcValidation,sessionSync}.ts`, `src/preload/{index.ts,index.d.ts}`, `src/main/ipc.ts` | `54` channels with `assertTrustedSender`, `isAllowedAppNavigationUrl`, schema & prototype-pollution sanitization, `overlayDragBy` `±200 px` validation | `[Code-inspected]` |
| **Audio & Speech Pipeline** | `src/renderer/src/lib/{audio,audioUtils,localWhisperClient,localWhisper.worker,stt,pipeline}.ts`, `src/main/stt/index.ts` | Dual-stream capture (Mic + Loopback), energy VAD, 16 kHz PCM resample/WAV encode, in-browser Whisper WASM worker, Groq/OpenAI STT, monotonic session FSM | `[Code-inspected]` |
| **LLM Routing, Prompt & Budget** | `src/main/llm/{index,prompt,budget,summarizer,providerService,careerLlm}.ts`, `src/shared/{providers,contextModes,profile,summary}.ts` | Native multi-turn conversion for 7 providers, model discovery, capacity/429 backoff retry, rolling summary generation, token budgeting, prompt injection delimiters | `[Code-inspected]` |
| **Persistence & Local Docs** | `src/main/{settings,careerStore,diagnostics}.ts`, `src/main/documents/{extractDocument,pdfParser,docxParser,txtParser}.ts`, `src/shared/cvImport.ts` | Atomic temp-write-rename (`0o600` on settings/career), `.bak`/`.corrupt` handling, encrypted API keys (`safeStorage`), pure-Node PDF/DOCX/TXT extraction + `pdftotext` fallback | `[Code-inspected]` |
| **Career Domain & Local Analysis** | `src/shared/{career,careerContext,careerWorkflows,careerLocalAnalysis}.ts` | Grounded truth vs AI suggestions separation, 20 Career workflows, ATS/quantification/JD heuristics, multi-currency offer comparison, line diffing, HTML/MD/TXT export | `[Code-inspected]` |
| **Renderer UI (`Control` & `Overlay`)** | `src/renderer/src/{store,index.css}`, `control/*`, `overlay/*`, `career/*`, `components/*`, `lib/{feedbackService,md,clipboard,llm,sessionStyle}.ts` | React 18 UI, Zustand stores, CSS token system, Markdown renderer; currently **broken under `tsc` due to active Claude edits** | `[Code-inspected]` `[Verified: typecheck fails]` |

---

## D. End-to-End Feature Completeness Matrix

| Feature Area | Intended Functionality | Current Reality | Evidence Status | Notes / Gaps |
|---|---|---|---|---|
| **Session Lifecycle (`Pipeline`)** | Start live/manual session, pause/resume audio, clear/end without cross-session bleed | Monotonic `sessionGeneration`/`answerSeq` FSM cleans timers, aborts LLM & local Whisper, resets rolling summary & store | `[Code-inspected]` `[Verified on unit mocks]` | Hardware audio & live Electron pause/resume cycles remain `[Unverified]` |
| **Audio Capture & VAD** | Dual Mic + Desktop/Tab loopback (`getDisplayMedia`) with RMS VAD & echo gating | `AudioEngine` + `AudioProbe` guard async race with `startSeq`; still uses deprecated `ScriptProcessorNode` | `[Code-inspected]` `[Unverified at runtime]` | GNOME Wayland PipeWire portal UX & real echo cancellation unverified |
| **Local Whisper STT** | In-browser offline transcription via `@huggingface/transformers` | Sandboxed WebWorker with `180 s` warmup / `60 s` transcribe timeouts, deduplicated load, `MAX_INFLIGHT_TRANSCRIPTIONS = 3` | `[Code-inspected]` `[Unverified at runtime]` | Requires internet on first model download (`env.allowLocalModels = false`); cold latency & RAM unmeasured |
| **Cloud STT (`Groq` / `OpenAI`)** | Multipart WAV transcription in main process | Works via `fetch` + `FormData` with `20 s` timeout & secret redaction | `[Code-inspected]` `[Defect]` `[Unverified live]` | **No `stt:cancel` IPC** when session pauses/ends; main allows Groq model ID if sent with OpenAI |
| **7 LLM Providers & Streaming** | Anthropic, OpenAI, Gemini, Groq, Fireworks, OpenAI-Compatible, Ollama streaming + test connection | Unified router, explicit provider attribution, `safeStorage` keys, `openai-compatible` key isolation | `[Code-inspected]` `[Defect]` `[Unverified live]` | `listGeminiModels` lacks timeout (`DEF-05`); `gpt-5*` `max_completion_tokens` check missing (`DEF-12`); live keys untested |
| **Context Memory (Modes / Profile / Rolling Summary)** | Mode-filtered persistent profile + session context + auto rolling summary | Strictly mode-filtered & budgeted; summary uses `Promise.race` abort + strict JSON validation + cooldown | `[Code-inspected]` `[Verified on unit mocks]` | `budget.ts` summary reserve shields from `profile`, not `career:memory` contention (`DEF-12`) |
| **Local CV Import (`PDF` / `DOCX` / `TXT`)** | Extract locally, parse into `UserProfile` review screen, accept/edit/merge/replace | Pure-Node ZIP/PDF/TXT + safe `pdftotext` spawn; `CvImportModal` lets user review/merge before save | `[Code-inspected]` `[Verified on Node tests]` | Array-style PDF `bfrange` unparsed; DOCX cumulative expansion across headers/footers unbudgeted (`DEF-13`) |
| **Career Intelligence Workspace** | Profile truth editor, Resume Studio (20 workflows), Job Match, Applications/Offers, Memory governance | Complete backend/shared engine + 7-section UI implemented and `80` tests covering backend logic | **[Broken in UI]** `[Defect]` | **`CareerWorkspace.tsx:353` crashes on Job Match tab (`saveCarey`)**; `role="tab"` lacks `role="tablist"`; immediate unconfirmed item deletes |
| **Floating Overlay & Click-Through** | Translucent always-on-top viewer, mouse + keyboard drag, click-through, opacity/font controls | `overlayDragBy` + `clampOverlayBounds` + `350 ms` debounced persistence wired cleanly; stripped profile/career | `[Code-inspected]` `[Defect]` | **Grip `<button>` blocks mouse pointer drag (`DEF-04`)**; tooltip typo `(` (`DEF-16`); unused slider IDs fail `tsc` (`DEF-09`); Wayland click-through unverified live |
| **Privacy & Screen-Capture Exclusion** | Best-effort `setContentProtection` + Panic Hide + honest platform status | Honest status taxonomy (`native-requested-unverified`, `unavailable`, `fallback-hidden`, `disabled`, `failed`); panic hide works | `[Code-inspected]` | GNOME Wayland compositor ignores `setContentProtection` on desktop share (`Unsupported` accurately surfaced); Windows/macOS `[Unverified]` |
| **Design System & `ui.tsx` Primitives** | Shared tokens, accessible Tooltip, Dialog, Combobox, RangeSlider | `Dialog` focus trap & `RangeSlider` implemented, **then `Tooltip` refactor broke `ui.tsx`** | **[Broken]** `[Defect]` | Mid-file `import` at `ui.tsx:564` breaks `tsc` (`17` errors) |
| **Diagnostics & User Feedback** | Deduplicated toasts/banners + redacted provider request metrics | `feedbackService.ts` + `diagnostics.ts` record timings, statuses, errors without secrets/transcripts | `[Code-inspected]` | `careerLlm` bypasses `diagnostics.ts` metrics (`DEF-06`) |

---

## E. Prioritised Defect & Risk Register

### Summary Counts
- **P0 (Critical / Blocker):** `3` defects (`DEF-01` – `DEF-03`)
- **P1 (High):** `6` defects (`DEF-04` – `DEF-09`)
- **P2 (Medium):** `6` defects (`DEF-10` – `DEF-15`)
- **P3 (Low):** `2` defects (`DEF-16` – `DEF-17`)

---

### P0 — Critical / Blocker Defects

#### `DEF-01` — Duplicate Mid-File React Import & Untyped Tooltip Break Web TypeScript Build (`17` Errors) `[Verified]` `[Defect]`
- **Location:** `src/renderer/src/components/ui.tsx:3-5, 564-650`
- **Root Cause:** During concurrent UI refactoring (`08:08:45`), `Tooltip` was rewritten with an inline `import { useId, useRef, useState, useEffect } from "react";` placed at line `564` (duplicating lines `3-5`), `React.Children.only` / `React.cloneElement` used without a `React` namespace import (`TS2686`), `child` typed as `{ ref?: React.Ref<HTMLElement> }` lacking `disabled` / event handler fields (`TS2339`, `TS2769`), and `isFocused` left unused (`TS6133`).
- **Impact:** `npm run typecheck` fails; while Vite/esbuild ignores TS types during bundling, `Tooltip` behavior in production is untested and TS IDE checks fail across the renderer.

#### `DEF-02` — `CareerWorkspace` Runtime Crash & Typecheck Failure on `Job Match` View `[Verified]` `[Defect]`
- **Location:** `src/renderer/src/career/CareerWorkspace.tsx:353`
- **Root Cause:** `<JobMatchWorkspace ... onSaveCareer={saveCarey} ... />` references non-existent identifier `saveCarey` instead of `saveCareer`.
- **Impact:** Opening **Career → Job Match** throws `ReferenceError: saveCarey is not defined`, crashing the React tree in the Control window. Fails `npm run typecheck:web` (`TS2552`).

#### `DEF-03` — `career:save` IPC Silently Overwrites Saved Career Data with Empty Profile on Non-Object Input `[Code-inspected]` `[Defect]`
- **Location:** `src/main/ipc.ts:645-648`, `src/main/careerStore.ts:138-149`, `src/shared/career.ts:475-477`
- **Root Cause:** `IPC.careerSave` forwards arbitrary `unknown` input directly to `saveCareerProfile(next as CareerProfile)`. Inside `saveCareerProfile`, `stripDangerousKeys` wraps primitives/arrays or lets `null` flow into `normalizeCareerProfile({ ...stripped, updatedAt: Date.now() })`. If the payload lacks valid arrays/objects (or if `next` is `null`/`"bad"`/`[]`), `normalizeCareerProfile` returns a near-empty `CareerProfile` and **overwrites `career-profile.json` and `.bak`** without throwing a validation error. `careerStore` also only enforces `MAX_CAREER_JSON_BYTES` (`8 MB`) on disk reads, not before normalizing incoming IPC objects.
- **Impact:** Any bug or malformed IPC payload from the renderer silently destroys all saved Career records instead of failing closed.

---

### P1 — High Severity Defects

#### `DEF-04` — Visual Overlay Drag Handle (`GripVertical`) Ignores Mouse Pointer Drag `[Code-inspected]` `[Defect]`
- **Location:** `src/renderer/src/overlay/OverlayApp.tsx:274-296, 416-426`
- **Root Cause:** `<header onPointerDown={onHeaderPointerDown}>` returns immediately when `(e.target as HTMLElement).closest(interactiveSelector)` matches `"button"` or `"[role='button']"`. The visual drag-handle icon is itself a `<button type="button" role="button" aria-label="Drag handle for floating assistant position">`.
- **Impact:** Clicking and dragging directly on the visible 6-dot grip icon does nothing; users must drag empty space elsewhere on the header (whereas keyboard `Arrow` keys work when focused on the button).

#### `DEF-05` — Gemini `listProviderModels` Can Hang Indefinitely Without Timeout `[Code-inspected]` `[Defect]`
- **Location:** `src/main/llm/providerService.ts:527-567`, `src/main/llm/index.ts:128-131`
- **Root Cause:** `groq`, `fireworks`, `openai`, and `ollama` model list fetches use `fetchWithTimeout` (`MODEL_LIST_TIMEOUT_MS = 10_000 ms`), whereas the `gemini` branch awaits `opts.transport.listGeminiModels(apiKey)` (`ai.models.list()`) with zero `AbortSignal` or `Promise.race` timeout.
- **Impact:** A stalled network connection to Google Gemini hangs the AI provider model-picker spinner indefinitely in Settings.

#### `DEF-06` — Career AI Workflows Bypass Request Diagnostics Metrics & Lack Hung-Transport Race Guard `[Code-inspected]` `[Defect]`
- **Location:** `src/main/llm/index.ts:787-822`, `src/main/llm/careerLlm.ts:189-215`
- **Root Cause:**
  1. `runProviderCompletion` calls `streamAnthropic` / `streamGemini` / `streamOpenAiCompatible` directly instead of `executeTimedStream`, omitting `markProviderRequestStart` / `markProviderRequestEnd`, stream idle timeout checks, and `diagnostics.ts` history logging.
  2. `runCareerWorkflowWithTransport` checks `if (timedOut)` only *after* `await transport(...)` settles (unlike `summarizer.ts`, which uses `Promise.race([completionPromise, abortPromise])`).
- **Impact:** Career AI failures/latencies are invisible in Settings AI diagnostics; if a provider SDK socket stalls without honoring `AbortSignal`, the workflow promise never settles.

#### `DEF-07` — Cloud STT (`stt:transcribe`) Cannot Be Cancelled Mid-Flight & Main Lacks Cross-Provider Model Validation `[Code-inspected]` `[Defect]`
- **Location:** `src/main/stt/index.ts:53, 61-70`, `src/main/ipc.ts`
- **Root Cause:** `stt:transcribe` creates a local `AbortController` scoped to `STT_TIMEOUT_MS = 20_000 ms`, and no `stt:cancel` IPC channel exists to abort pending WAV uploads when the user clicks **Stop** or clears the session. Line `53` also only rejects model IDs containing `/` (`Local Whisper` HF IDs), so calling main with `{ provider: "openai", model: "whisper-large-v3-turbo" }` bypasses validation (mitigated in UI only by `SettingsPanel.tsx:296-301`).
- **Impact:** Cloud audio transcription HTTP requests remain alive up to 20s after the user explicitly stopped listening; stale IPC config can send invalid Groq model IDs to OpenAI.

#### `DEF-08` — `settings.ts` Persistence Lacks `careerStore` Guard Parity (`0o600` Legacy Migration, File Size Cap, Pre-Backup Parse Check) `[Code-inspected]` `[Defect]`
- **Location:** `src/main/settings.ts:126-139, 151-159, 200-206`
- **Root Cause:**
  1. Legacy `keet`/`Keet` `settings.json` migration (`L132`) calls `writeFileSync(target, ...)` without `{ mode: 0o600 }`.
  2. `readPersistedJson` (`L154`) calls `JSON.parse(readFileSync(...))` without a file-size cap.
  3. `persist()` (`L202`) blindly copies `target` to `${target}.bak` even if `target` was corrupt JSON on disk prior to write (already noted as non-blocking observation in `stage5-backend-reliability-audit.md:96`, distinct from `careerStore.ts` which checks primary validity first).
- **Impact:** Upgraded legacy settings files can remain world-readable (`0o644` under default umask) until the next settings write, and corrupt primary files could overwrite a valid `.bak` if a save happens after corruption.

#### `DEF-09` — Unused Renderer Variables Fail Strict `typecheck:web` (`noUnusedLocals`) `[Verified]` `[Defect]`
- **Location:** `src/renderer/src/control/LivePanel.tsx:417`, `src/renderer/src/overlay/OverlayApp.tsx:391-392`
- **Root Cause:** Leftover declarations (`transcriptionState` in `LivePanel`; `opacitySliderId` and `fontSizeSliderId` in `OverlayApp`) trigger TS `TS6133` errors and ESLint `no-unused-vars` warnings.

---

### P2 — Medium Severity Defects

#### `DEF-10` — `CareerWorkspace` Navigation Breaks WAI-ARIA `tablist` Semantics `[Code-inspected]` `[Defect]`
- **Location:** `src/renderer/src/career/CareerWorkspace.tsx:253-295, 317`
- **Root Cause:** Seven `<button role="tab" aria-selected={active} aria-controls={...}>` items are rendered inside `<nav aria-label="Career sections">` **without** a `role="tablist"` container or arrow-key tab navigation, while rendering `<div role="tabpanel">` at `L317`.
- **Impact:** Screen readers encounter orphaned `tab` roles outside any `tablist`.

#### `DEF-11` — Immediate Irreversible Deletions Without Confirmation or Undo in Career Lists `[Code-inspected]` `[Defect]`
- **Location:** `src/renderer/src/career/CareerMemoryPanel.tsx:345, 393-405`, `src/renderer/src/career/CareerProfileEditor.tsx:614, 676-688, 740-752, 798, 851`
- **Root Cause:** Deleting verified facts, verified achievements, skills, metrics, experiences, education, or projects immediately mutates and saves `CareerProfile` on a single click without confirmation dialog or undo toast (unlike bulk resets which open `<Dialog>`).
- **Impact:** Accidental clicks permanently remove curated Career records.

#### `DEF-12` — Prompt Budget Reserve Contention & Future `gpt-5*` `max_completion_tokens` Rule `[Code-inspected]` `[Defect]`
- **Location:** `src/main/llm/budget.ts:520-558`, `src/main/llm/prompt.ts:504-506`
- **Root Cause:**
  1. `budget.ts` reserves 35% headroom for `rollingSummary` only when evaluating `profile:*` blocks, not `career:memory` (which sits between `profile` and `rollingSummary` in `prompt.ts`), allowing heavy Career memory injection to crowd out rolling summaries in tight context windows.
  2. `usesMaxCompletionTokens` (`prompt.ts:504-506`) checks `/^o[134](-|$)/i`; if a user enters a custom OpenAI `gpt-5*` reasoning model, `max_tokens` will be sent instead of `max_completion_tokens`.

#### `DEF-13` — Local Parser Edge Cases (`DOCX` Cumulative Decompression Cap & `PDF` Array `bfrange`) `[Code-inspected]` `[Defect]`
- **Location:** `src/main/documents/docxParser.ts:102-141, 195-215`, `src/main/documents/pdfParser.ts:94-110`
- **Root Cause:**
  1. `docxParser.ts` bounds each entry at `25 MB` via `inflateRawSync(..., { maxOutputLength })` and checks header metadata ratio, but does not verify actual `inflated.length` against `entry.uncompressedSize` or enforce a cumulative uncompressed budget across `header*.xml` / `footer*.xml` entries.
  2. `pdfParser.ts` `parseToUnicodeCMap` parses `<start> <end> <dst>` lines but skips `<start> <end> [<dst1> <dst2> ...]` array `bfrange` mappings (mitigated when extracted text `< 60` chars falls back to `pdftotext`).

#### `DEF-14` — Zero Automated React Component, Browser DOM, or Electron Runtime Tests `[Code-inspected]` `[Verified]`
- **Location:** `package.json:39`, `tests/*.ts`
- **Root Cause:** `npm test` bundles `tests/core.test.ts` for `--platform=node` via `esbuild`. There is no React Testing Library / `jsdom` / `happy-dom` / Playwright Electron suite, allowing compile errors (`ui.tsx`) and component crashes (`CareerWorkspace.tsx:353`) to slip past `npm test` and `npm run build`.

#### `DEF-15` — Deprecated `ScriptProcessorNode`, Uncached Offline Whisper First-Run & Unmemoized Markdown Streaming `[Code-inspected]`
- **Location:** `src/renderer/src/lib/audio.ts`, `src/renderer/src/lib/localWhisper.worker.ts:22`, `src/renderer/src/components/AnswerMarkdown.tsx:29`
- **Root Cause:** Audio pipeline still runs deprecated main-thread `ScriptProcessorNode`; Local Whisper worker forces `env.allowLocalModels = false` (requiring remote Hugging Face Hub download before offline capability works); `AnswerMarkdown` re-parses the full answer string via `parseMarkdownBlocks(content)` on every streamed delta (`useMemo` not used, though bounded by typical answer length).

---

### P3 — Low Severity Defects

#### `DEF-16` — Literal Markdown Backticks & Broken Documentation Path in UI Copy `[Code-inspected]` `[Defect]`
- **Location:** `src/renderer/src/overlay/OverlayApp.tsx:639`, `src/renderer/src/components/HowEaveWorks.tsx:156-163, 177`
- **Details:**
  - `OverlayApp.tsx:639` reads `Hide overlay (${modKey}+\\` (missing closing `)`).
  - `HowEaveWorks.tsx:156-163` renders raw markdown backtick characters (`` `win.hide()` ``, `` `AbortController` ``, `` `safeStorage` ``) inside JSX strings, and `L177` points users to `docs/architecture/overlay-architecture.md` even though `docs/overlay-architecture.md` was updated with newer architecture notes.

#### `DEF-17` — Architecture Doc Inaccuracies & Duplicate `overlay-architecture.md` Files `[Code-inspected]` `[Defect]`
- **Location:** `docs/overlay-architecture.md:208-221, 265, 333, 349`, `docs/architecture/overlay-architecture.md`
- **Details:** `docs/overlay-architecture.md:349` claims `eslint-plugin-jsx-a11y rules enforced`, whereas neither `package.json` nor `eslint.config.mjs` installs or enables `eslint-plugin-jsx-a11y`. It also cites stale window dimensions (`380x520`, `focusable: false`), lists `keyboard drag` as `(future)` despite implementation, references nonexistent `shared/sessionSync.test.ts` (tests live in `tests/core.test.ts`), and coexists alongside an older `docs/architecture/overlay-architecture.md`.

---

## F. Security & Privacy Audit

### 1. Electron Isolation & Surface Hardening
| Control | Implementation | Verification | Assessment |
|---|---|---|---|
| **Renderer Sandbox** | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webviewTag: false` on both windows (`src/main/windows.ts`) | `[Code-inspected]`; `[Reported]` runtime check in `stage5-integration-verification.md` | **Strong** |
| **Navigation & Popups** | `attachWindowNavigationGuards(win)` restricts `will-navigate` via `isAllowedAppNavigationUrl` and external `window.open` via `isAllowedExternalUrl` (`src/main/windows.ts`, `src/shared/ipcValidation.ts`) | `[Code-inspected]`; `[Verified on unit tests]` (`stage5Hardening.test.ts:73`) | **Strong** |
| **Media / Display Capture Permissions** | `setPermissionRequestHandler`, `setPermissionCheckHandler`, and `setDisplayMediaRequestHandler` in `src/main/index.ts` permit capture **strictly** for `controlWindow`, denying `overlayWindow` | `[Code-inspected]` | **Strong** |
| **Sender Role Gating** | `assertTrustedSender(e, ["control"])` gates all LLM, STT, Career, Document, and API-key IPC handlers; `overlayDragBy` / `overlay` controls allow `["overlay", "control"]` (`src/main/ipc.ts`) | `[Code-inspected]`; `[Verified on unit tests]` (`stage5Hardening.test.ts:429`) | **Strong** |
| **Overlay Data Isolation** | `toOverlayRendererSettings` runs `stripProfileForOverlay` (`src/main/settings.ts:244-246`); `OverlayApp.tsx` never imports `career`/`cv`/`llm` IPCs; `validateOverlaySyncPayload` strips sensitive data | `[Code-inspected]`; `[Verified on unit tests]` | **Strong** |

### 2. Credentials, Filesystem & Data Handling
- **API Keys & `safeStorage` (`src/main/settings.ts:143-242`):** Main process never returns raw keys to renderers (`toRendererSettings` masks to `••••last4`), encrypts via Electron `safeStorage` when available, and writes `settings.json` atomically with `0o600` (`chmodSync` + write mode). **Weakness (`DEF-08`):** Legacy `keet`/`Keet` settings migration (`settings.ts:132`) writes without explicit `0o600`.
- **Cross-Provider Key Leakage Fixed (`providerService.ts`):** `resolveOpenAiCompatibleTarget` no longer falls back to `settings.apiKeys.openai` (`[Verified]` in `stage5Hardening.test.ts:189`).
- **Prompt Injection & Anti-Fabrication (`src/shared/careerWorkflows.ts`):** Untrusted job descriptions and CV excerpts are wrapped with `wrapUntrustedDocument`, stripping forged `</UNTRUSTED_DOCUMENT>` delimiters, alongside strict truthfulness rules verified across all 20 workflows (`tests/careerLlm.test.ts:47`).
- **Local Document Parsing (`src/main/documents/*`):** `10 MB` upload cap (`MAX_CV_FILE_BYTES`), `500` ZIP entries cap, `25 MB` `maxOutputLength` inflate cap, DOCTYPE/ENTITY regex strip before XML tag stripping, and safe `spawn("pdftotext", ["-enc", "UTF-8", "-layout", "-", "-"])` (`3 s` timeout, `10 MB` stdout cap, no shell). Minor gap: cumulative multi-entry DOCX inflation (`DEF-13`).
- **`career:save` Integrity Gap (`DEF-03`):** Needs strict `isPlainRecord` + schema rejection + raw byte cap before `normalizeCareerProfile`.

### 3. Screen-Capture Privacy Reality (Platform Breakdown)
| Platform | Mechanism | Honest Eave Runtime Status | Audit Verdict |
|---|---|---|---|
| **Ubuntu GNOME Wayland** | `setContentProtection` does **not** exclude Electron windows from Mutter/PipeWire full-screen or window screencasts | Accurately reported as `"unavailable"` / `captureProtection: "unsupported"` (`src/shared/privacyStatus.ts:117-202`) | Rely on **Panic Hide (`Ctrl+Shift+H`)**, auto-hide, or sharing a single browser tab rather than full desktop. `[Code-inspected]` / `[Unverified on compositor]` |
| **Windows 10 2004+ / 11** | Electron `setContentProtection(true)` -> `WDA_EXCLUDEFROMCAPTURE` | Accurately surfaced as `"Requested (unverified)"` (`L123`) | Native enforcement `[Unverified]` in this Linux environment. |
| **macOS** | Legacy `NSWindowSharingNone` API | Surfaced as `"Partial (unverified)"` (`L146, 199`) | Modern ScreenCaptureKit apps may still capture; `[Unverified]`. |

---

## G. Reliability, Race Conditions & Resource Lifecycle Audit

1. **Async Audio & Permission Races (`AudioEngine`, `AudioProbe`, `Pipeline`) [Code-inspected]:** `startSeq` counters prevent orphaned `MediaStream` tracks and `AudioContext` instances if `stop()` executes while `getUserMedia` / `getDisplayMedia` (or GNOME Wayland portal approval) is pending (`stage5Hardening.test.ts:291` passes on mocked streams).
2. **Local Whisper Worker (`localWhisperClient.ts`, `localWhisper.worker.ts`) [Code-inspected]:** Concurrent `warmup` + `transcribe` share `loadingPromise`; errored workers are terminated via `w.terminate()` before reset; calls have `180 s` warmup and `60 s` transcribe timeouts plus `AbortSignal` cleanup; `Pipeline` caps queued/active chunks at `MAX_INFLIGHT_TRANSCRIPTIONS = 3`.
3. **LLM Timeouts & Abort Handling [Code-inspected]:**
   - Live session chat (`llm/index.ts`) runs `executeTimedStream` with abort check and `executeWithContextBudgetRetry` stale session check (`pipeline.ts` invalidation IPC).
   - Rolling summaries (`summarizer.ts`) race `AbortSignal` against hung transports (`stage5`/`phase7` verified).
   - **Gaps:** `listGeminiModels` (`DEF-05`), `careerLlm.ts` (`DEF-06`), and `stt/index.ts` (`DEF-07`) still allow hung or un-cancellable I/O paths.
4. **Disposed `WebFrameMain` Crash Guard [Code-inspected]:** `safeSendToWebContents` (`src/main/safeIpc.ts`) wraps window/frame checks and prevents main-process exceptions during window teardown (`Verified` on unit mocks).
5. **Overlay Persistence Reliability [Code-inspected]:** `350 ms` debounced saver (`overlayBoundsPersistence.ts`) eliminates disk thrashing during held Arrow keys and flushes on overlay `"close"`, `"closed"`, and `app.on("will-quit")`, while cancelling cleanly on `settings:reset` (`Verified` on integration unit tests).

---

## H. Performance & Responsiveness Audit

### 1. Verified Artifact & Bundle Footprint (`out/` built `2026-12-04T08:10`)
| Artifact | Size | Notes |
|---|---|---|
| `out/` total directory | `25 MB` (`du -sh`) | Dominated by ONNX Runtime SIMD WASM binary |
| `out/main/index.js` | `321,162 B` (~321 KB) | Clean single-bundle main process |
| `out/preload/index.js` | `7,280 B` (~7.3 KB) | Minimal sandbox-compatible bridge |
| `control-*.js` + `index-*.js` + CSS | `670 KB` + `299 KB` + `55 KB` | Moderate React bundle (Tailwind + `lucide-react` + Career UI) |
| `overlay-*.js` | `45 KB` | Lightweight floating window bundle |
| `transformers.web-*.js` | `2.0 MB` | Dynamically loaded in `localWhisper.worker.ts` |
| `ort-wasm-simd-threaded.jsep-*.wasm` | `21 MB` | Embedded local inference WASM asset (`node_modules/@huggingface/transformers` = `48 MB`) |

### 2. Rendering, CPU & IPC Responsiveness
- **Contained Audio Metering [Code-inspected]:** High-frequency RMS updates (`micLevel`, `systemLevel`) are subscribed in tiny leaf components (`LiveAcousticBars` in `ControlApp.tsx:58-82` and `LiveChannelIndicators` in `LivePanel.tsx:64-103`), preventing full-tree re-renders on audio frames.
- **Debounced Window Geometry Persistence [Code-inspected]:** Held keyboard nudges (`Arrow` keys in `OverlayApp.tsx`) no longer trigger synchronous `copyFileSync` + atomic write + bidirectional `IPC.settingsChanged` broadcasts per step (`350 ms` coalesce in `overlayBoundsPersistence.ts`).
- **Remaining Performance Concerns [Code-inspected]:**
  - `LivePanel` subscribes to `14` top-level `useStore` slices (`LivePanel.tsx:275-290`), meaning each streamed token updates the entire `LivePanel` component and re-runs `parseMarkdownBlocks` unmemoized in `AnswerMarkdown.tsx:29`.
  - Transcript lists (`slice(-200)` in `store.ts:219`) render unvirtualized DOM `<article>` nodes in `LivePanel` and `OverlayApp`.
  - `AudioEngine` uses deprecated `ScriptProcessorNode` on the renderer main thread (`DEF-15`).
- **Cold Boot & Memory RSS Telemetry [Unverified]:** Not measured in this pass because live `out/` contains un-typechecked mid-edit Claude changes (`DEF-01`, `DEF-02`) and active editing was underway.

---

## I. UI/UX Comparison vs `full-product-design-audit.md`

Comparison against `docs/research/full-product-design-audit.md` (`07:41`) and `docs/research/stage5-frontend-quality-audit.md` (`06:11`), checked directly against the live code at `08:11–08:15`:

| Design Audit Item (Priority & ID) | Audit Requirement | Current Code Reality (`08:11–08:15`) | Status |
|---|---|---|---|
| **C1. Tooltip Accessibility** | Replace CSS-only tooltip with `role="tooltip"`, `aria-describedby`, keyboard trigger | Partially implemented in `ui.tsx:564-667`, **currently broken (`17` TS errors from mid-file `import`)** | **[Broken / In Progress]** |
| **C2. Overlay Sliders Accessibility** | Add `<label>`, `aria-valuetext`, keyboard support, value display (`RangeSlider`) | `RangeSlider` added in `ui.tsx:1183-1333`; `OverlayApp.tsx:391-392` declares `opacitySliderId`/`fontSizeSliderId` unused (`tsc` fail) | **[Partial / TS Error]** |
| **C3. Consolidate LivePanel Status** | Replace `4+` competing status pills with single compound indicator | `LiveStatusCompound` implemented in `LivePanel.tsx:111-262`; unused `transcriptionState` left at `L417` (`tsc` fail) | **[Implemented / TS Error]** |
| **C4. Focus Management on Tab/Step** | Restore/move focus on `CareerWorkspace`, `OnboardingModal`, workflow finish | `OnboardingModal.tsx:62-71` focuses first control on step change; `CareerWorkspace.tsx:274` calls `panel?.focus()`, **broken on `Job Match` crash**; `Dialog` traps focus (`ui.tsx:480-520`) | **[Mostly Implemented]** |
| **C5. Overlay Draggable Header Exclusion** | Header buttons must not trigger drag; visual handle must work cleanly | `onHeaderPointerDown` (`OverlayApp.tsx:274-296`) excludes buttons, **still blocking pointer drag on GripVertical `<button>` (`L416`)** | **[Defect (`DEF-04`)]** |
| **H6. Design Token System** | Coherent CSS variables & strict radius/shadow/motion mapping | `index.css:9-83` defines `--radius-{sm,md,lg}`, `--shadow-{surface,float}`, `--motion-{instant,fast,base}`, but components still mix Tailwind `rounded-xl`/`rounded-2xl` | **[Partial]** |
| **H7. Career Progressive Disclosure Nav (Option A)** | Collapse 7 Career sidebar tabs into grouped progressive disclosure nav | `CareerWorkspace.tsx:37-45, 253` **still renders all 7 flat tabs** and omits `role="tablist"` (`DEF-10`) | **[Not Implemented]** |
| **H8. Reduce StatusPill Overuse (-70%)** | Reserve `StatusPill` for live system state | `Career*` and `AiProvidersPanel` still use `StatusPill` extensively for static metadata/tags (e.g., market badges, estimate tags, version badges) | **[Not Implemented]** |
| **M17–M19. Shared Career Result/Diff & Confirmations** | Shared AI result component, destructive confirmations, empty states | `WorkflowOutputCard` + `CareerDiffViewer` exist in `careerUiHelpers.tsx`; **per-item delete buttons in `CareerMemoryPanel` & `CareerProfileEditor` still lack confirmation/undo (`DEF-11`)** | **[Partial]** |
| **M18/Component Decomposition** | Split oversized files (`SettingsPanel` 2,077L, `AiProvidersPanel` 1,464L, `ui.tsx` 1,339L, `LivePanel` 1,158L, `CareerProfileEditor` 868L, `ApplicationsWorkspace` 708L) | Files remain monolithic at those line counts (`wc -l` verified at `08:11`) | **[Not Implemented]** |

---

## J. Test Coverage, Determinism & Verification Matrix

### 1. Live Verification Ledger (Executed in This Audit Window)
| Check | Exact Command / Method | Timestamp (`+03:00`) | Outcome | Scope & Caveats |
|---|---|---|---|---|
| **Web + Node Typecheck** | `npm run typecheck` (`tsc --noEmit -p tsconfig.{node,web}.json`) | `08:14:08` – `08:14:39` | **`FAILED` (`21` web errors, `0` node errors)** | `CareerWorkspace.tsx:353` (`1`), `ui.tsx` (`17`), `LivePanel.tsx:417` (`1`), `OverlayApp.tsx:391-392` (`2`) |
| **ESLint** | `npm run lint` (`eslint .`) | `08:14:39` | **`PASSED` (`0` errors, `4` warnings)** | `jsx-a11y` plugin **not** installed/enabled; warnings match unused locals |
| **Automated Test Suite** | `npx esbuild tests/core.test.ts --bundle --platform=node --format=esm --outfile=/tmp/eave-audit-core.mjs && node --test /tmp/eave-audit-core.mjs` | `08:14:21` – `08:14:25` | **`PASSED` (`80/80`, `0` fail, `0` skip, `3.29 s`)** | Non-destructive temp bundle avoiding `out/` overwrite; Node-only, excludes `.tsx` & live APIs |
| **Diff / Conflict Marker Check** | `git diff --check` | `08:14:39` | **`PASSED`** | Clean whitespace & zero merge markers |
| **Prior CDP Electron Smoke Probe** | Reported in `docs/research/stage5-integration-verification.md:71-80` | Pre-`07:46` (`[Reported]`) | **Stale** | Executed **before** Claude's `07:50–08:10` UI edits (`ui.tsx`, `LivePanel.tsx`, `OverlayApp.tsx`, `OnboardingModal.tsx`) |

### 2. Test Suite Breakdown (`6,912` test lines across `80` `node:test` cases)
- **`tests/core.test.ts` (`59` tests, `5,250` lines):** Covers Markdown serializer (`renderMarkdown`, `parseMarkdownBlocks`), audio PCM math (`audioUtils`), `LooksLikeQuestion`, `Store` answer archival, `Prompt` & 7-provider formatting, `Budget` estimation & retry reduction, `Mode` filtering, `Persistent Profile`, `Rolling Summaries`, `Pipeline` state/race/shutdown FSM, `ipcValidation`, `feedbackService`, `clampOverlayBounds`, `privacyStatus`, `diagnostics`. *Heavy reliance on injected fake LLM transports and fake `AudioEngine` mocks (`4` mock clusters).*
- **`tests/cvImport.test.ts` (`4` tests, `295` lines):** Real in-memory ZIP/PDF construction + `extractResumeDocument`, deterministic CV parser, secret line redaction, merge/replace mapping. Does **not** test OS file picker dialog or real scanned multi-page PDF OCR fallback failures beyond short streams.
- **`tests/career.test.ts` (`6` tests, `578` lines):** Real filesystem temp store (`careerStore`) + `.bak` recovery, CV-to-Career import, Career Memory isolation, ATS/JD/Offer local math, export formats, strict IPC & overlay stripping.
- **`tests/careerLlm.test.ts` (`2` tests, `262` lines):** Verifies all 20 registered Career workflows, prompt injection sanitization, consent gate, 7-provider compatibility, cancel/timeout/stale rejection using fake async `transport` callbacks.
- **`tests/stage5Hardening.test.ts` (`9` tests, `527` lines):** Verifies `isAllowedAppNavigationUrl`, `safeSendToWebContents` mock frames, `resolveOpenAiCompatibleTarget` key isolation, late-resolve Career timeout, `.bak` preservation on corrupt primary, `AudioEngine` `start()/stop()` MediaStream race (mocked globals), `Pipeline` `MAX_INFLIGHT_TRANSCRIPTIONS = 3`, `overlayDragBy` validation/bounds, `350 ms` debounce/flush timer logic.

### 3. Critical Uncovered Paths
- Zero automated rendering tests for **any `.tsx` component** (`ControlApp`, `LivePanel`, `SettingsPanel`, `OverlayApp`, `Career*`, `CvImportModal`, `OnboardingModal`).
- Zero automated tests wiring real Electron `BrowserWindow` + `preload/index.ts` `contextBridge` + `ipcMain` handlers (`career:save` bad payload vulnerability `DEF-03` went undetected).
- Zero automated tests of `LocalWhisper` real WASM loading/transcription, live `MediaDevices` / PipeWire portals, real `safeStorage` keyring persistence on Linux, or live external SDK network errors/streaming parsers (`@anthropic-ai/sdk`, `@google/genai`, `openai`).

---

## K. Outstanding Work Ledger

| ID | Priority | Category | Work Item | Linked Defect |
|---|---|---|---|---|
| `OW-01` | **P0** | Frontend / TS | Fix `ui.tsx:564` duplicate mid-file import, add `React` import/types in `Tooltip`, remove unused `isFocused` (`ui.tsx:579`) | `DEF-01` |
| `OW-02` | **P0** | Frontend / Bug | Fix `onSaveCareer={saveCarey}` typo -> `saveCareer` in `CareerWorkspace.tsx:353` | `DEF-02` |
| `OW-03` | **P0** | Backend / Security | Validate `isPlainRecord(nextInput)` + raw byte cap (`<= 8 MB`) in `saveCareerProfile` / `IPC.careerSave` so non-object payloads fail closed without wiping `career-profile.json` | `DEF-03` |
| `OW-04` | **P1** | Frontend / Typecheck | Remove unused `transcriptionState` (`LivePanel.tsx:417`) and wire or remove `opacitySliderId` / `fontSizeSliderId` (`OverlayApp.tsx:391-392`) | `DEF-09` |
| `OW-05` | **P1** | Frontend / UX | Allow pointer drag directly on the Overlay `<button aria-label="Drag handle...">` (`data-drag-handle`) while keeping other header buttons excluded | `DEF-04` |
| `OW-06` | **P1** | Backend / Reliability | Add `10 s` `AbortSignal`/race timeout to `listGeminiModels` (`llm/index.ts:128-131` / `providerService.ts`) | `DEF-05` |
| `OW-07` | **P1** | Backend / Reliability | Route `runProviderCompletion` through timed/monitored diagnostics (`diagnostics.ts`) + idle timeout, and wrap `careerLlm.ts` `transport(...)` in `Promise.race` abort | `DEF-06` |
| `OW-08` | **P1** | Backend / STT | Add `stt:cancel` IPC wired into `Pipeline` stop/pause/end + enforce provider-compatible STT model fallback in `src/main/stt/index.ts` | `DEF-07` |
| `OW-09` | **P1** | Backend / Hardening | Enforce `0o600` on `settings.ts` legacy migration, add size limit + pre-`.bak` JSON parse validation matching `careerStore.ts` | `DEF-08` |
| `OW-10` | **P1** | QA / CI | Run `npm run typecheck && npm run lint && npm test && npm run build` cleanly after Claude finishes UI work, then re-run CDP Electron smoke check against fresh `out/` | All P0/P1 |
| `OW-11` | **P2** | A11y / UX | Wrap `CareerWorkspace` nav tabs in `role="tablist"` with arrow-key handling; add confirm/undo to immediate Career deletes | `DEF-10`, `DEF-11` |
| `OW-12` | **P2** | Context / Docs / Parsers | Add `gpt-5*` `max_completion_tokens`, shield `summary:rolling` vs `career:memory` in `budget.ts`, cap cumulative DOCX XML size, fix `OverlayApp:639` typo & `HowEaveWorks`/`overlay-architecture.md` drift | `DEF-12`, `DEF-13`, `DEF-16`, `DEF-17` |
| `OW-13` | **P2** | QA / Automation | Add lightweight React render tests + Electron headless Playwright IPC smoke test into CI | `DEF-14` |

---

## L. Practical Manual Testing Checklist (Ubuntu GNOME Wayland)

| # | Area | Exact Manual Steps on Ubuntu GNOME Wayland | Expected Pass Criteria |
|---|---|---|---|
| 1 | **Clean Build Verification** | Once Claude exits, run `npm run typecheck && npm run lint && npm test && npm run build`. | `0` TS errors, `0` ESLint errors, `80/80` tests pass, clean `out/`. |
| 2 | **Microphone & PipeWire System Audio** | Launch `out/main/index.js`; open **Settings → Audio**; run Mic & Call Audio probes; join a browser audio/Meet call and click **Start listening**, accepting the GNOME XDG Desktop Portal share dialog. | Both "You" and "Them" transcripts appear accurately without audio feedback loops or frozen meters. |
| 3 | **Wayland Portal Cancel & Stop Race** | Click **Start listening**, immediately hit **Cancel** on the GNOME portal dialog (or click **Stop** within `< 300 ms`). | No stuck "Starting…" state, no residual GNOME orange microphone privacy indicator in top bar, clean restart afterward. |
| 4 | **Local Whisper First-Run & Cloud STT Switch** | With `local-whisper` (`Xenova/whisper-base`), speak 3 utterances cleanly, then switch to **Groq** and **OpenAI** in Settings → Speech & test again. | First-run warmup completes (`<= 180 s` timeout), CPU settles between turns, cloud switching uses valid models (`whisper-1` for OpenAI, `whisper-large-v3-turbo` for Groq). |
| 5 | **Overlay Grip Handle, Mouse & Keyboard Drag** | Click/drag directly on the 6-dot `GripVertical` handle AND on empty header space; Tab to the grip button and hold `ArrowLeft`/`ArrowDown` (plus `Shift+Arrow`). | Check whether grip button pointer drag works (`DEF-04` fix check); keyboard nudges glide smoothly, clamp within display bounds, and persist position across restart. |
| 6 | **Click-Through & Recovery on Wayland** | Enable Click-Through (`Ctrl+Shift+C` or overlay gear popover), click through overlay onto terminal/browser below, then recover via `Ctrl+Shift+C`, GNOME Tray menu, or **Unlock overlay** button in main Control window. | Visual click-through indicator appears cleanly; all 3 recovery mechanisms restore click interactivity. |
| 7 | **Panic Hide, Auto-Hide & Shortcut Accuracy** | Open **Settings → Shortcuts**; inspect registered vs Wayland-blocked indicators; trigger `Ctrl+Shift+H` / Tray Panic Hide during an active listening session. | Honest registration state shown; windows hide/restore immediately while live transcription & streaming continue silently; second app launch stays hidden while panic-hidden. |
| 8 | **CV Import & Career Job Match Round-Trip** | Import real PDF, DOCX, and TXT resumes via **Profile → Import CV** and **Career → Overview**; review/merge fields; navigate to **Job Match**, run local analysis + AI workflow (test consent prompt). | No crash on **Job Match** (`DEF-02` fix check); `consent-required` blocks unapproved cloud sends; `career-profile.json` persists safely across restart (`0600`). |
| 9 | **Provider Diagnostics & Timeout Recovery** | Enter a valid key for active LLM provider + test Gemini model dropdown + trigger a sample/live prompt + cancel mid-stream. | Models load cleanly; cancelled stream stops tokens immediately; Settings AI diagnostics record honest timing/status without leaking keys or transcripts. |

---

## M. Prioritised Engineering Roadmap

### Phase 1: Immediate Stabilization (`1–2` days — Required Before Any Commit or Testing)
1. Coordinate with / wait for Claude Code (`PID 195328`) completion; resolve `DEF-01` (`ui.tsx:564` `Tooltip` imports/types), `DEF-02` (`CareerWorkspace.tsx:353` `saveCarey` -> `saveCareer`), and `DEF-09` (unused locals in `LivePanel.tsx`, `OverlayApp.tsx`).
2. Fix `DEF-03` (`career:save` `isPlainRecord` + raw size gate) and `DEF-04` (`OverlayApp.tsx` grip handle `data-drag-handle` exclusion).
3. Fix `DEF-16` (`OverlayApp.tsx:639` parenthesis, `HowEaveWorks.tsx` backticks & doc path).
4. Gate commit on green `npm run typecheck && npm run lint && npm test && npm run build`.

### Phase 2: Backend Reliability, IPC & Automated Test Gaps (`3–5` days)
1. Implement `DEF-05` (`listGeminiModels` `10 s` timeout), `DEF-06` (`runProviderCompletion` diagnostics/idle timeouts + `careerLlm` `Promise.race` abort), `DEF-07` (`stt:cancel` IPC + backend model guard), and `DEF-08` (`settings.ts` `0o600` legacy migration, read cap, valid-primary `.bak` check).
2. Add `DEF-12` (`gpt-5*` token param rule + `budget.ts` Career vs Summary headroom guard) and `DEF-13` (cumulative DOCX XML inflation cap).
3. Close `DEF-14`: Add automated component render smoke tests (React/DOM testing library mounting all main views including `CareerWorkspace` tabs) + automated headless Electron Playwright IPC integration smoke check (verifying `career:save(null)` rejection, `sandbox: true`, `overlayDragBy`, and debounced persistence).

### Phase 3: UI/UX Consolidation & Accessibility (`1` week)
1. Reconcile `docs/research/full-product-design-audit.md` priorities: adopt Option A Progressive Disclosure nav in `CareerWorkspace` with valid `role="tablist"` (`DEF-10`), add destructive confirmations/undo for Career list deletions (`DEF-11`), reduce decorative `StatusPill` density, memoize `AnswerMarkdown` blocks, and split monolithic `SettingsPanel` (`2,077` lines) / `CareerProfileEditor` (`868` lines).
2. Clean up documentation drift (`DEF-17`): consolidate `docs/overlay-architecture.md` vs `docs/architecture/overlay-architecture.md` and remove the false `eslint-plugin-jsx-a11y` claim (or install & enable the plugin).

### Phase 4: Release & Cross-Platform Validation (`1` week)
1. Evaluate migrating `AudioEngine` from `ScriptProcessorNode` to `AudioWorklet` (`DEF-15`) and transcript virtualization if >200-turn sessions show scroll jank.
2. Execute full Ubuntu GNOME Wayland hardware checklist (Section **L**), plus packaged `AppImage`/`deb` startup, cold Whisper download UX, and Windows (`WDA_EXCLUDEFROMCAPTURE`) / macOS (`NSWindowSharingNone`) manual verification prior to distribution.

---

## N. Ownership & Dependency Boundaries

| Track | Owner | Scope & Boundaries | Dependencies |
|---|---|---|---|
| **Frontend UI, Design System & A11y** | Claude Code / Frontend Engineer | `src/renderer/src/{components,control,overlay,career,index.css}` (`DEF-01`, `DEF-02`, `DEF-04`, `DEF-09`, `DEF-10`, `DEF-11`, `DEF-16`, Design Audit Phase 3) | Backend stable IPC contracts (`src/shared/api.ts`, `src/shared/ipc.ts`); must finish `typecheck:web` cleanly before integration tests run |
| **Backend, Electron Main, Security & Contracts** | Backend / Systems Engineer | `src/main/**`, `src/shared/**`, `src/preload/**`, `tests/**` (`DEF-03`, `DEF-05`–`DEF-08`, `DEF-12`, `DEF-13`, `DEF-14`, `DEF-17`) | Avoid editing active `src/renderer/src/*` files until Frontend UI pass stops; coordinate any new IPC channels (`stt:cancel`) via `src/shared/{api,ipc}.ts` + `src/preload/index.ts` |
| **GNOME Wayland Hardware & Live API QA** | Human Operator (Ubuntu Wayland) | Section **L** manual checklist (PipeWire portals, real Mic/Call audio, Whisper download, live 7 LLM + 2 Cloud STT keys, click-through, panic hide) | Requires green Phase 1 build (`out/main/index.js`) with `0` TS errors |
| **Cross-Platform Packaging & Signing QA** | Release / QA on Windows & macOS | `electron-builder` artifacts (`dmg`, `nsis`, `AppImage`, `deb`), Windows `WDA_EXCLUDEFROMCAPTURE` test, macOS notarization & tray checks | Cannot be verified inside Linux workspace (`[Unverified]`) |
