<div align="center">

# Eave

**The calm, local-first real-time meeting & interview copilot.**

Eave captures your microphone and call audio separately, transcribes speech live, and drafts structured AI answers in both a focused desktop workspace and a floating assistant overlay. Your audio, transcripts, and API keys stay on your machine—requests go only to the AI provider you choose.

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
      <p align="center"><sub><b>First-run &amp; Try Eave</b> — ask immediately without starting a call</sub></p>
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

- **Dual-channel live audio &amp; VAD**: Captures your microphone (**You**) and system/call audio (**Them**) independently, segments utterances with energy-based VAD, and filters silence artifacts.
- **Local-first &amp; cloud speech-to-text**:
  - **Local Whisper** (`@huggingface/transformers`) running privately in-app with no API key required.
  - **Groq** (`whisper-large-v3-turbo`) and **OpenAI** (`whisper-1`, `gpt-4o-transcribe`) for fast cloud transcription.
- **Native multi-provider AI streaming**:
  - **Google Gemini** (`@google/genai`, `gemini-2.5-flash` default + live model discovery)
  - **Anthropic Claude** (`claude-sonnet-4-5-20250929`, `haiku`, `opus`)
  - **OpenAI** (`gpt-4o-mini`, `gpt-4o`, `o4-mini`)
  - **Ollama** (100% local/offline) and **OpenAI-compatible** endpoints (OpenRouter, LiteLLM, LM Studio)
- **Focused Conversation &amp; Answer Workspace**:
  - Asymmetric split prioritizing the **Suggested answer** (`65ch` reading width, `15px` typography, streaming caret, elapsed time).
  - Highlighted active **Question** card, quiet transcript history, and smart auto-scroll with a **Latest** jump pill.
  - Polished fenced code blocks with one-click **Copy**, plus **Copy**, **Shorter**, **Regenerate**, and expandable **Previous answers** history.
  - **Try Eave** manual composer with clickable examples so you can test any provider before joining a call.
- **Six Conversation Modes &amp; Context Injection**:
  - Distinct prompts for **Interview**, **Meeting**, **Sales**, **Coding**, **Lecture**, and **Custom** instructions.
  - Fold your **Role**, **Resume**, **Job Description / Agenda**, and **Additional Notes** into every response.
- **Floating Assistant Overlay &amp; Global Shortcuts**:
  - Always-on-top, draggable, resizable, adjustable opacity &amp; font size, **Pass-through** click-through mode, and system tray controls.
  - Global hotkeys: `Ctrl/Cmd + \` (toggle overlay), `Ctrl/Cmd + Enter` (answer now), `Ctrl/Cmd + Shift + C` (toggle click-through), `Ctrl/Cmd + Shift + H` (panic hide/restore all).
- **Encrypted Key Storage &amp; Honest Capture Privacy**:
  - API keys are encrypted via Electron `safeStorage` in the main process and never exposed to the renderer.
  - Platform-aware screen-capture privacy reporting (Windows 10/11 `WDA_EXCLUDEFROMCAPTURE`, macOS `NSWindowSharingNone` partial/app-dependent warning, and honest Linux Wayland/X11 full-desktop limitation notice).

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

Production build &amp; installers:

```bash
npm run typecheck      # TypeScript check (main + preload + renderer)
npm run lint           # ESLint
npm test               # Core unit & regression tests
npm run build          # Production build (electron-vite)
npm run package        # Build installer for current OS (electron-builder)
```

---

## Documentation

- [Phase 1 &amp; 2 Privacy Review](./docs/privacy-review-phase1-2.md)
- [Phase 3 Conversation &amp; Answers](./docs/phase3-conversation-answers.md)
- [Phone Companion Mode Proposal (Design Only)](./docs/phone-companion-proposal.md)
