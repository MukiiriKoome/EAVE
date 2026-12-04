# Eave — Engineering Handoff

_Last updated: 2026-12-04_

Running maintainer log. Kept factual and skimmable; update when architecture or feature scope changes.

## What Eave is

An open-source, local-first, real-time meeting and interview copilot (originally started as Keet and rebranded to **Eave**, `com.eave.app`). It captures your microphone (**You**) and system/call audio (**Them**) separately, transcribes speech live, and streams structured AI answers in both a focused desktop workspace and a floating always-on-top assistant overlay. Audio, transcripts, and encrypted API keys stay on the user's machine; requests go only to the AI/STT provider explicitly chosen.

## Current state

Implemented on Electron 33 + `electron-vite` 2 + React 18 + TypeScript 5.7 + Tailwind CSS 3 + Zustand 5.

Implemented feature scope:

- **Two-window desktop architecture**:
  - **Control window** (`src/renderer/control.html`): Asymmetric split workspace (`LivePanel.tsx`) prioritizing the Suggested Answer (`65ch` reading width, streaming caret, copyable code blocks, **Copy**, **Shorter**, **Regenerate**, expandable **Previous answers** history, and **Try Eave** manual composer), 10-section **Settings** (`SettingsPanel.tsx`), **Before you start** readiness popover (`SetupPopover.tsx`), and 3-step **Onboarding** (`OnboardingModal.tsx`).
  - **Floating assistant overlay** (`src/renderer/overlay.html`, `OverlayApp.tsx`): Frameless, transparent, always-on-top (`screen-saver` level), `skipTaskbar`, display-clamped bounds persistence (`src/shared/overlayBounds.ts`), pointer-capture drag, inline surface opacity slider (`72%–100%`), click-through mode with recovery notice, smart auto-scroll + **Latest** jump pill, and synced **Previous answers**.
- **System tray & global shortcuts**:
  - Programmatic 22×22 RGBA tray icon and menu (`src/main/tray.ts`).
  - Global shortcuts (`src/main/index.ts`): `Ctrl/Cmd + \` (toggle overlay), `Ctrl/Cmd + Enter` (answer now), `Ctrl/Cmd + Shift + C` (toggle click-through), `Ctrl/Cmd + Shift + H` (panic hide/restore all windows without stopping capture).
- **Audio capture, off-thread VAD, and progressive STT**:
  - Off-main-thread `AudioWorkletNode` capture & RMS metering (`src/renderer/src/lib/audioWorklet.ts`, with `ScriptProcessorNode` fallback if `audioWorklet` is unavailable) for both `AudioEngine` and `AudioProbe` (`src/renderer/src/lib/audio.ts`).
  - Energy-based `VadSegmenter` (`src/renderer/src/lib/vad.ts`) emitting progressive `final: false` partial utterances during continuous local-Whisper speech and `final: true` utterances on pause/max-length.
  - Pluggable STT: **Local Whisper** in a renderer Web Worker via `@huggingface/transformers` (default, offline after first model fetch), **Groq** (`whisper-large-v3-turbo`), and **OpenAI** (`whisper-1`, `gpt-4o-transcribe`).
- **Multi-provider BYOK LLM streaming**:
  - **Google Gemini** (`@google/genai`, `gemini-2.5-flash` default + live model discovery via `ai.models.list()`).
  - **Anthropic Claude** (`@anthropic-ai/sdk`), **OpenAI** (`openai`), **Ollama** (local), and **OpenAI-compatible** endpoints.
  - 6 conversation modes (**Interview**, **Meeting**, **Sales**, **Coding**, **Lecture**, **Custom**) + Role, Resume, Job Description, and Additional Context injection (`src/main/llm/prompt.ts`).
- **Security, unified feedback & honest capture privacy**:
  - API keys encrypted at rest via Electron `safeStorage` in `src/main/settings.ts` (with legacy `keet`/`Keet` `userData` migration) and never sent to renderers (`RendererSettings` exposes only masked `apiKeyStatus` hints).
  - Unified error sanitization (`redactSecrets`, `sanitizeErrorText`, 3-part `formatProviderError` / `formatSttError` / `formatAudioFeedback` in `src/shared/feedback.ts`) + deduplicated toast/banner store (`src/renderer/src/lib/feedbackService.ts`).
  - Honest OS-level screen-capture exclusion reporting (`src/main/platform.ts`): `supported` on Windows 10 2004+/11 (`WDA_EXCLUDEFROMCAPTURE`), `partial` on older Windows and macOS (`NSWindowSharingNone` vs. ScreenCaptureKit), and `unsupported` on Linux Wayland/X11 full-desktop shares.

## Repo layout

```text
src/
  main/
    index.ts        App lifecycle, single-instance lock, media/display permissions, global shortcuts
    windows.ts      Control & Overlay BrowserWindow management, bounds clamping, panic hide
    ipc.ts          IPC handlers, LLM abort tracking, Control -> Overlay state relay
    settings.ts     Atomic settings.json persistence, safeStorage key encryption, migrations
    platform.ts     Platform capture-protection capability detection
    tray.ts         Programmatic system tray icon and menu
    llm/
      index.ts      Streaming LLM clients (Anthropic, Gemini, OpenAI/Ollama/Compatible) + tests/discovery
      prompt.ts     6-mode prompt builder, style guidance, and context injection
    stt/
      index.ts      Cloud STT (OpenAI, Groq) multipart WAV transcription
  preload/
    index.ts        contextBridge exposing typed `window.eave` (`EaveApi`) + clipboard helper
    index.d.ts      Global `Window.eave` type declaration
  renderer/
    control.html / overlay.html
    src/
      store.ts      Zustand session store (`EaveState`)
      control/      `ControlApp.tsx`, `LivePanel.tsx`, `SettingsPanel.tsx`
      overlay/      `OverlayApp.tsx`
      components/   `AnswerMarkdown.tsx`, `AudioCheck.tsx`, `EaveBrand.tsx`, `OnboardingModal.tsx`, `SetupPopover.tsx`, `ui.tsx`, `icons.tsx`
      lib/          `audio.ts`, `audioWorklet.ts`, `audioUtils.ts`, `vad.ts`, `pipeline.ts`, `stt.ts`, `localWhisperClient.ts`, `localWhisper.worker.ts`, `llm.ts`, `questions.ts`, `readiness.ts`, `feedbackService.ts`, `md.ts`, `clipboard.ts`
  shared/
    types.ts        Shared Settings, provider unions, transcript, LLM/STT contracts
    ipc.ts          Centralized `IPC` channel names and `OverlaySyncPayload`
    api.ts          `EaveApi` preload interface
    branding.ts     `APP_NAME`, `APP_TAGLINE`, `APP_ID`
    feedback.ts     Secret redaction, error formatting, inline field validators
    overlayBounds.ts Display-aware overlay bounds clamping
tests/
  core.test.ts      Node test runner unit suite bundled via esbuild
docs/               Phase 1–6 implementation reviews, privacy audits, and screenshots
```

## How to run & verify

Requirements: **Node >= 20**.

```bash
npm ci --onnxruntime-node-install-cuda=skip   # or `npm install` when CUDA binary download isn't needed
npm run dev                                   # Launch electron-vite dev
npm run typecheck                             # Check node + web tsconfigs
npm run lint                                  # Run ESLint
npm test                                      # Bundle & run tests/core.test.ts
npm run build                                 # Production build (electron-vite)
npm run package[:win|:mac|:linux]             # Build OS installer (electron-builder)
```

## Known limitations & roadmap

- **macOS system-audio capture** requires a virtual audio device (e.g., BlackHole) for call loopback; Windows uses WASAPI loopback out of the box; Linux relies on PipeWire/PulseAudio monitor permissions.
- **Local Whisper** downloads the selected Hugging Face ONNX model on first use and caches it locally afterwards.
- **Cloud STT** (`groq`, `openai`) remains batch-per-utterance; true WebSocket cloud streaming (Deepgram / AssemblyAI) and native streaming local ASR (NVIDIA Parakeet via `sherpa-onnx`) remain on the roadmap.
- **Screen-capture exclusion** is OS-dependent (best-effort on macOS ScreenCaptureKit and unavailable for full-monitor shares on Linux Wayland/X11; see `src/main/platform.ts`).

See `ROADMAP.md` for longer-term features (Parakeet streaming STT, local RAG, post-call notes, speaker diarization) and `docs/` for detailed phase verification logs.
