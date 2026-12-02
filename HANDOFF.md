# Keet — Engineering Handoff

_Last updated: 2026-09-03_

Running maintainer log. Kept factual and skimmable; rewrite it each session.

## What Keet is

An open-source, local-first, real-time meeting and interview copilot. It captures the other party's audio on a call (Zoom / Meet / Teams), transcribes it live, and shows AI-generated answers and notes in a stealth, always-on-top overlay that is excluded from screen sharing. It is a privacy-respecting, MIT-licensed alternative to closed products (Parakeet AI, Cluely / Final Round AI).

**Goal:** a flagship OSS repo aiming for GitHub stars. Positioning is a best-of-breed superset that merges the strongest ideas from NexQ, Natively, and Meetily, with NVIDIA Parakeet ASR as the flagship local STT engine on the roadmap ("the open Parakeet, powered by the real Parakeet"). Local-first and bring-your-own-key throughout: audio and keys stay on the user's machine.

Repo: `github.com/eeshsaxena/keet`. License: MIT. Author: Eesh Saxena.

## Current state (v0.1 MVP)

**Pushed public + CI green (2026-09-03).** Repo live at https://github.com/eeshsaxena/keet, `main` @ 71d3fb8. GitHub Actions CI (npm ci → typecheck → lint → build on Node 20) passes on a clean checkout. `npm run typecheck` / `lint` / `build` all green locally too; the build bundles the ONNX wasm locally (~21 MB), so local Whisper works offline once the model is fetched. NOT yet runtime-tested end to end (needs a real call + mic/screen permission on the user's machine).

Full v0.1 MVP is IMPLEMENTED (not just scaffolded) on Electron + electron-vite + React + TypeScript + Tailwind. Stack pinned in `package.json`: Electron 33, electron-vite 2, React 18, TypeScript 5.7, Tailwind 3, zustand 5, `@anthropic-ai/sdk`, `openai`, `@huggingface/transformers` (transformers.js).

Implemented feature scope for v0.1:

- Cross-platform desktop app (Windows / macOS / Linux) with two windows: Control panel and stealth Overlay.
- Stealth overlay: transparent, frameless, always-on-top, hidden from taskbar; adjustable opacity + font size; optional click-through; content-protection to exclude it from screen share / recording (best-effort, Electron `setContentProtection`).
- Dual-channel audio capture: mic ("you") + system / loopback ("them"), separated so the transcript is speaker-labeled.
- Energy-based VAD segmenting speech into utterances and flushing them to STT.
- Pluggable local-first STT: local Whisper via transformers.js (default, no key, downloads model on first use), Groq (`whisper-large-v3-turbo`), OpenAI. (`webspeech` exists in the type but is NOT wired — moved to roadmap.)
- Pluggable BYOK LLM with streaming answers: Anthropic Claude (default), OpenAI, Ollama (local), any OpenAI-compatible endpoint (LiteLLM / OpenRouter / LM Studio).
- Live transcript (you vs. them) + streaming AI answer in the overlay.
- Persona modes: interview, meeting, sales, lecture, coding, custom.
- Context injection: role, resume, job description, freeform extra context.
- Auto-answer on end-of-speech (optional "questions only" filter) + manual "answer now".
- Answer styles: concise / detailed.
- Local settings + API-key storage in the app user-data dir; keys held in the main process, never in the renderer / DOM.

## Repo layout

```
src/
  main/       Node/Electron main: settings + keys, LLM providers (streaming
              over IPC), cloud STT, window creation + stealth flags. Secrets only here.
  preload/    contextBridge: typed, minimal `window.keet` (settings, llm, stt,
              window control). No logic.
  renderer/   React: control panel + overlay, audio capture (mic + system
              loopback via getDisplayMedia / desktopCapturer), VAD + WAV encode,
              local STT worker (transformers.js).
  shared/     Cross-process contract, committed:
                types.ts     - Settings, provider unions, transcript, LLM/STT shapes
                ipc.ts       - Centralized IPC channel names
                branding.ts  - APP_NAME / APP_TAGLINE / APP_ID (single source of truth)
```

Config in place at repo root: `electron.vite.config.ts`, `tailwind.config.cjs`, `postcss.config.cjs`, `tsconfig.json` (+ `tsconfig.node.json`, `tsconfig.web.json`), `.gitignore`, `LICENSE`.

## How to run

```bash
npm install
npm run dev
```

Node >= 20 required. Other scripts: `npm run build` (electron-vite production build), `npm run typecheck` (node + web), `npm run lint`, `npm run package[:win|:mac|:linux]` (electron-builder installers).

## Known limitations

- **macOS system-audio capture is limited** and may require a virtual audio device (e.g. BlackHole). Windows uses WASAPI loopback and works out of the box; Linux depends on the loopback setup.
- **Local Whisper downloads a model on first use** (transformers.js). First run needs network and disk; offline after that.
- **STT today is batch-per-utterance** (flushed by VAD), not true streaming. Sub-second streaming (Parakeet / sherpa-onnx, Deepgram / AssemblyAI) is roadmap.
- **Content-protection is best-effort** via `setContentProtection`; effectiveness varies by OS and capture method.

## Next steps (prioritized, from the roadmap)

1. **Wire NVIDIA Parakeet streaming STT via sherpa-onnx** — flagship local engine, true streaming, ~4x faster than Whisper. Add a `parakeet` STT provider with model download/caching and partial-result streaming into the transcript. Highest-impact item.
2. **True streaming cloud STT** — Deepgram / AssemblyAI websockets for sub-500ms latency, BYOK.
3. **Local RAG** — sqlite-vec store over resume + uploaded docs (PDF/DOCX/MD) with a profile-intelligence router that classifies each question and picks sources; fully local.
4. **Post-call notes** — summary, action items, decisions, follow-up email; export to MD / JSON / text.

Full roadmap with rationale: `ROADMAP.md`. See also `README.md` (positioning, architecture, config) and `CONTRIBUTING.md` (dev setup, conventions, provider-addition guide).
