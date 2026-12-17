<div align="center">

# Eave

**The calm, local-first real-time conversation, career & live interview copilot.**

Eave combines three integrated desktop workspaces—**Conversation**, **Live Interview**, and **Career**—plus a floating assistant overlay. Your CVs, career memory, multi-thread conversation history, downloaded speech models, and encrypted API keys stay on your device, and requests go only to the AI or speech provider you choose and permit.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-informational)](#quickstart)
[![Built with Electron](https://img.shields.io/badge/built%20with-Electron-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)

<br />

<img src="./docs/screenshots/eave-conversation-dark.png" alt="Eave Conversation workspace showing multi-thread sidebar, syntax-highlighted SQL block, and read-aloud actions" width="860" />

</div>

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-conversation-dark.png" alt="Eave multi-thread Conversation workspace in dark mode" />
      <p align="center"><sub><b>Conversation (Dark)</b> — persistent threads, search, pin/rename, temporary chat &amp; voice input</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-conversation-light.png" alt="Eave Conversation workspace in light theme" />
      <p align="center"><sub><b>Conversation (Light)</b> — crisp alabaster surfaces, code blocks &amp; Read aloud controls</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-live-interview-setup.png" alt="Live Interview 4-step guided setup with live summary rail" />
      <p align="center"><sub><b>Live Interview Setup</b> — CV snapshot lock, privacy policy &amp; consent before listening</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-live-interview-review.png" alt="Live Interview truthful session review with saved recap and CV lineage" />
      <p align="center"><sub><b>Live Interview History &amp; Review</b> — saved recap, CV lineage &amp; explicit segment resume</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-career-cv-studio.png" alt="CV Studio side-by-side Markdown editor and live ATS preview" />
      <p align="center"><sub><b>CV Studio</b> — Master &amp; tailored CVs, header link mapping, version history &amp; ATS export</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-interview-prep-home.png" alt="Two-column Interview Prep home with Practice Overview and Recommended Next Drill" />
      <p align="center"><sub><b>Interview Prep Home</b> — practice history alongside score trends &amp; recommended drills</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-interview-configure.png" alt="Two-column Interview Prep configure view with live Setup Readiness checklist" />
      <p align="center"><sub><b>Practice Setup &amp; Notes</b> — focus areas, progressive optional settings &amp; readiness check</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-interview-report.png" alt="Two-column Interview Report with Actionable Improvement Plan and Question Navigator" />
      <p align="center"><sub><b>Interview Report</b> — sticky improvement plan, Question Navigator &amp; nested follow-up review</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-settings-speech.png" alt="Speech recognition settings with Local Whisper and fast online STT options" />
      <p align="center"><sub><b>Speech Recognition</b> — Local Whisper on CPU plus fast online STT (Groq, Deepgram, Fireworks, OpenAI, Gemini)</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-overlay-dark.png" alt="Eave floating assistant overlay rendering syntax-highlighted code, links, and math" />
      <p align="center"><sub><b>Floating Overlay</b> — compact &amp; expanded rich Markdown, code copy, math, opacity &amp; pass-through</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/eave-conversation-markdown.png" alt="Eave Conversation workspace rendering tables, syntax-highlighted TypeScript and Python blocks, links, and math formulas" />
      <p align="center"><sub><b>Rich Markdown &amp; Math</b> — pure-React GFM tables, multi-language highlighting, copyable code &amp; formulas</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/eave-settings-ai.png" alt="Eave AI Provider settings showing NVIDIA NIM, Gemini, Anthropic, OpenAI, and Ollama" />
      <p align="center"><sub><b>AI Providers</b> — NVIDIA NIM, Gemini, Anthropic, OpenAI, Ollama &amp; custom OpenAI-compatible servers</sub></p>
    </td>
  </tr>
</table>

---

## Capabilities

- **Three Dedicated Workspaces (`Conversation` · `Live Interview` · `Career`)**:
  - **Conversation**: Searchable multi-thread sidebar (`Pinned`, `Today`, `Yesterday`, `Previous 7 days`, `Older`), inline rename/delete, `Temporary chat` mode, edit-and-resend, smart scroll (`Latest` jump button), safe Markdown collapse, Context inspector popover, six modes (**Meeting**, **Sales**, **Coding**, **Lecture**, **Interview**, **Custom**), **Microphone voice dictation** with silence auto-submit, and **Read aloud** playback—no call or CV required.
  - **Live Interview**: 4-step guided session setup linking a locked CV snapshot, role, job description, retention policy, and external AI consent before dual-channel capture (**Microphone (You)** + **System / call audio (Them)**), plus dedicated `Previous sessions` history and honest recap/lineage review (`Continue segment` never auto-starts capture).
  - **Career Workspace**:
    - **CV Studio**: Manage your **Master CV**, create role-tailored versions, relocate standalone `## Selected Links` cleanly to contact headers, track version history & diffs, export print-ready ATS PDF/HTML, and preserve uploaded PDF/DOCX/TXT originals immutably.
    - **Interview Prep & Practice Simulator**: Two-column Practice home, live setup readiness checklist & side-by-side prep notes, interactive AI interviewer with Markdown feedback (`What worked`, `What to improve`, `Suggested stronger answer`), and two-column Practice reports with `Actionable improvement plan`, `Retry weak areas`, and collapsible Q&A with nested follow-ups.
    - **Career Memory**: Deduplicated structured career facts, dedicated identity provenance & conflict resolution, verified Professional Summary synthesis from confirmed facts, and strict mode/external-AI approval controls.
    - **Backup & Sync**: Export validated local archives and restore archived CVs safely with atomic persistence (`.bak` recovery).
- **Shared Pure-React Markdown & Math Rendering**:
  - Consistent AST-based Markdown across **Conversation**, **Floating Overlay** (compact &amp; expanded), and **Interview / Career** surfaces—supporting H1–H6 headings, wrapped prose, nested &amp; task lists, blockquotes, aligned horizontally-scrollable GFM tables, linear-time multi-language syntax-highlighted code blocks with reliable copy buttons, sanitized external links, inline/display LaTeX math formatting with currency guards, and streaming partial-token stabilization with zero `dangerouslySetInnerHTML`.
- **Local-First & Fast Online Speech-to-Text (`Audio & Voice → Speech recognition`)**:
  - **Local Whisper** running in a main-process Node worker via `@huggingface/transformers` + `onnxruntime-node` (CPU `q8` quantized models, default `Xenova/whisper-tiny.en` ~43 MB—no GPU or API key required) with SHA-256 verification and real ONNX smoke tests.
  - **Fast Online STT**: **Groq** (`whisper-large-v3-turbo`), **Deepgram** (`nova-3` / `nova-2`), **Fireworks** (`whisper-v3-turbo`), **OpenAI** (`gpt-4o-transcribe` / `whisper-1`), and **Google Gemini** audio transcription for sub-second speed.
- **Natural Read-Aloud Text-to-Speech (`Audio & Voice → Speech playback`)**:
  - **Kokoro Neural TTS** local CPU voices alongside OS speech and optional OpenAI Cloud TTS, complete with a **Voice Catalog & Preview**, speed/pitch/volume sliders, configurable silence-detection hands-free auto-submit, **Auto-read responses**, and **Play / Pause / Resume / Stop / Replay** controls.
- **Native Multi-Provider AI Streaming**:
  - **NVIDIA NIM** (`build.nvidia.com` dynamic model discovery, reasoning-token budget management & stream timeout resilience), **Google Gemini**, **Anthropic Claude**, **OpenAI**, **Ollama** (local or remote endpoint classification), and **OpenAI-compatible** servers (OpenRouter, LiteLLM, LM Studio).
- **Responsive Desktop UI, Notifications & Floating Overlay**:
  - Clean responsive scaling from compact half-screen windows (`660×560`) up to widescreen displays, light & dark themes, Apple-inspired desktop notification toasts, and an always-on-top **Floating Overlay** (`Ctrl/Cmd + \`, `Ctrl/Cmd + Enter`).
- **Encrypted Key Storage & Honest Capture Privacy**:
  - API keys stay encrypted in the Electron main process via `safeStorage` and are never exposed to renderer DOM, storage, or logs.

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
npm test               # Core unit & integration suite (193+ tests)
npm run build          # Production build (electron-vite)
npm run package        # Build installer for current OS (electron-builder)
```

---

## Documentation

- [Contributing Guide](./CONTRIBUTING.md)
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
