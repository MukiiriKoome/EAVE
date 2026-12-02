# Keet Roadmap

This is where Keet is headed. The v0.1 MVP (see the [README](./README.md) for the full "available today" list) already ships the core loop: dual-channel capture, VAD, pluggable local-first STT, pluggable bring-your-own-key streaming LLMs, personas, context injection, and a stealth overlay excluded from screen share.

The items below are drawn deliberately from the best of the existing open-source ecosystem: the strongest ideas from **NexQ**, **Natively**, and **Meetily**, merged into one clean, local-first, MIT-licensed app. None of them are built yet. **Contributions are welcome on any of them**, see [CONTRIBUTING.md](./CONTRIBUTING.md) and open an issue before starting something large so we can align on the approach.

Roughly ordered by priority.

## Near term

### 1. NVIDIA Parakeet streaming STT via sherpa-onnx (flagship)

The headline feature. Add NVIDIA's Parakeet ASR as a local, true-streaming speech-to-text engine through sherpa-onnx: roughly 4x faster than Whisper, with real streaming instead of batch-per-utterance. This is "the open Parakeet, powered by the real Parakeet," and it is the single most impactful thing on this list.

- New `SttProviderId` (`parakeet` / sherpa-onnx) alongside the existing local-whisper path.
- Streaming transcription so partial results land in the transcript before an utterance ends.
- Model download and caching, mirroring the local-Whisper first-run experience.

### 2. True streaming cloud STT (Deepgram / AssemblyAI)

Websocket-based streaming providers for sub-500ms latency when a user prefers cloud STT over local. Keeps the bring-your-own-key model.

### 3. Post-call notes

After a call, generate a summary, action items, decisions, and a ready-to-send follow-up email. Export to Markdown, JSON, and plain text. This is the biggest "meeting assistant" (not just "interview copilot") lever and complements the live loop that already exists.

### 4. Local RAG over your documents

A local vector store (sqlite-vec) over your resume and uploaded docs (PDF / DOCX / MD), plus a **profile-intelligence router** that classifies each incoming question (coding / system-design / behavioral / negotiation) and picks the right sources to ground the answer. Fully local so documents never leave the machine.

## Mid term

### 5. Speaker diarization and naming

Move beyond the two-channel "you vs. them" split to distinguish and name multiple speakers on the "them" channel.

### 6. Screenshot and slide OCR, coding-screen capture

OCR of shared slides and screenshots, and a coding-screen capture path that returns code solutions for on-screen problems.

### 7. Meeting history dashboard, import and re-transcribe

A dashboard of past meetings, plus the ability to import an existing audio file and re-transcribe it with a different model.

### 8. Multi-language translation

Live translation of the transcript, so a call in one language can be read in another in real time.

### 9. Usage and cost tracking

Track tokens and dollars per provider and per session, so bring-your-own-key users can see exactly what they are spending.

## Longer term

### 10. Deeper stealth

Process-name masquerading, hide-from-dock, and a global hotkey to instantly hide or show the overlay, building on the content-protection and always-on-top behavior that ships today.

### 11. Signed installers and auto-update

electron-builder pipelines producing signed installers with auto-update for Windows, macOS, and Linux.

---

## Where these ideas come from

Keet is not a clone of any one product. The roadmap is a merged superset:

- **NexQ** and **Natively** inform the interview-copilot direction: live answers, profile-aware routing, and coding-screen support.
- **Meetily** informs the meeting-assistant direction: local-first transcription and post-call notes and summaries.
- **NVIDIA Parakeet** is the flagship local STT engine and the origin of the name (a *keet* is a baby parakeet).

If you maintain or use one of these projects and see something represented unfairly here, please open an issue; the goal is to credit the ecosystem accurately, not to compete with it dishonestly.
