<div align="center">

# Eave

**The calm, local-first real-time conversation, career & live interview copilot.**

Eave combines three integrated desktop workspaces—**Conversation**, **Live Interview**, and **Career**—plus a floating assistant overlay. Your CVs, career memory, conversation history, downloaded speech models, and encrypted API keys stay on your device, and requests go only to the AI or speech provider you choose and permit.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-informational)](#quickstart)
[![Built with Electron](https://img.shields.io/badge/built%20with-Electron-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)

<br />

<img src="./docs/screenshots/eave-answered-code-dark.png" alt="Eave main workspace showing quiet transcript, highlighted question, copyable code block, and suggested answer" width="860" />

</div>

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-empty-dark.png" alt="Eave empty state with Try Eave examples and setup indicator" />
      <p align="center"><sub><b>First-run &amp; Conversation</b> — ask immediately without starting a call</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-answered-light.png" alt="Eave light theme with highlighted question and suggested answer" />
      <p align="center"><sub><b>Light Theme</b> — cool alabaster surfaces with crisp contrast</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-overlay-dark.png" alt="Eave floating assistant overlay" />
      <p align="center"><sub><b>Floating Overlay</b> — draggable, resizable, adjustable opacity &amp; pass-through</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-settings-ai.png" alt="Eave AI provider settings with Google Gemini" />
      <p align="center"><sub><b>Provider Settings</b> — native Google Gemini, Anthropic, OpenAI, Ollama &amp; custom endpoints</sub></p>
    </td>
  </tr>
</table>

---

## Capabilities

- **Three Dedicated Workspaces (`Conversation` · `Live Interview` · `Career`)**:
  - **Conversation**: Independent AI workspace with natural follow-ups, rolling context summaries, six selectable modes (**Interview**, **Meeting**, **Sales**, **Coding**, **Lecture**, and **Custom**), **Saved context notes**, **Microphone voice input**, and **Read aloud** playback—no call or CV required.
  - **Live Interview**: 4-step guided session setup linking your CV, role, job description, privacy retention policy, and external AI consent before starting real-time dual-channel audio capture (**Microphone (You)** + **System / call audio (Them)**) and floating overlay synchronization.
  - **Career Workspace**:
    - **CV Studio**: Manage your **Master CV**, create role-tailored versions, edit Markdown with live preview, track version history & diffs, export print-ready ATS PDF/HTML, and preserve uploaded PDF/DOCX/TXT originals immutably.
    - **Interview Prep & Practice Simulator**: Generate role-tailored prep packs and rehearse with an interactive AI interviewer that tracks focus areas, scores answers (`0–10`), provides feedback and `10/10` examples, and saves structured session reports.
    - **Career Memory**: Review, approve, or isolate AI-suggested career insights with strict approval and mode-filtering rules before any live or practice session uses them.
    - **Backup & Sync**: Export and validate full local backups and restore archived CVs safely with atomic persistence.
- **Local-First & Cloud Speech-to-Text (`Audio & Voice → Speech recognition`)**:
  - **Local Whisper** running in a main-process Node worker via `@huggingface/transformers` + `onnxruntime-node` (CPU `q8` quantized models, default `Xenova/whisper-tiny.en` ~43 MB—no GPU or API key required) with guided onboarding/settings install, SHA-256 checksum verification, and a real ONNX smoke test before marking ready.
  - **Groq** (`whisper-large-v3-turbo`) and **OpenAI** (`whisper-1`, `gpt-4o-transcribe`) cloud transcription options.
- **Conversation & Practice Microphone Dictation**:
  - Single-button start/stop toggle inside the composer (`Record` → `Listening` inline meter & timer → `Transcribing…`, `Esc` or `×` to cancel) that inserts transcribed text for review/editing without starting call capture or touching Live Interview state.
- **Read-Aloud Text-to-Speech (`Audio & Voice → Speech playback`)**:
  - **Play**, **Pause**, **Resume**, **Stop**, and **Replay** controls beside answers in **Conversation**, **Interview Prep**, **Practice Interview**, and saved **Interview Reports** (long-text chunking, single active stream, auto-stop on workspace/session changes, opt-in auto-read off by default).
  - **System speech** offline OS playback by default (`spd-say` / `espeak-ng` / `espeak` on Linux, `say` on macOS, `System.Speech` on Windows) plus optional **OpenAI Cloud TTS** gated by External AI consent.
- **Native Multi-Provider AI Streaming**:
  - **Google Gemini**, **Anthropic Claude**, **OpenAI**, **Ollama** (local or remote endpoint classification), and **OpenAI-compatible** servers (OpenRouter, LiteLLM, LM Studio).
- **Responsive Desktop UI, Overlay & Global Shortcuts**:
  - Clean layout scaling from compact half-screen windows (`640×520`) up to widescreen displays, light & dark themes, reduced-motion support, and header overflow controls.
  - Always-on-top, draggable, resizable **Floating Overlay** with opacity, font size, **Pass-through** mode, and tray controls (`Ctrl/Cmd + \`, `Ctrl/Cmd + Enter`, `Ctrl/Cmd + Shift + C`, `Ctrl/Cmd + Shift + H`).
- **Encrypted Key Storage & Honest Capture Privacy**:
  - API keys are encrypted via Electron `safeStorage` in the main process and never exposed to the renderer.
  - Platform-aware screen-capture privacy reporting (Windows 10/11 `WDA_EXCLUDEFROMCAPTURE`, macOS `NSWindowSharingNone` partial/app-dependent warning, and Linux Wayland/X11 full-desktop notice).

---

## Quickstart

Requirements: **Node &gt;= 20**.

```bash
# 1. Clone
git clone https://github.com/b-aragu/EAVE.git
cd EAVE

# 2. Install
npm install

# 3. Run in development
npm run dev
```

Verification &amp; production builds:

```bash
npm run typecheck      # TypeScript check (main + preload + renderer)
npm run lint           # ESLint
npm test               # Core unit & regression suite
npm run build          # Production build (electron-vite)
npm run package        # Build installer for current OS (electron-builder)
```

---

## Documentation

- [Overlay Architecture](./docs/overlay-architecture.md)
- [Screen-Capture Privacy Audit](./docs/screen-capture-privacy-audit.md)
- [Privacy Review (Phase 1 &amp; 2)](./docs/privacy-review-phase1-2.md)
- [Privacy Hardening (Stage 1)](./docs/privacy-stage1-hardening.md)
- [Phase 3 Conversation &amp; Answers](./docs/phase3-conversation-answers.md)
- [Phase 4 Feedback System](./docs/phase4-feedback-system.md)
- [Phase 5 Settings &amp; Onboarding](./docs/phase5-settings-onboarding.md)
- [Phase 6 Floating Assistant](./docs/phase6-floating-assistant.md)
- [Phase 7 Final Product Review](./docs/phase7-final-product-review.md)
- [Phone Companion Mode Proposal (Design Only)](./docs/phone-companion-proposal.md)
