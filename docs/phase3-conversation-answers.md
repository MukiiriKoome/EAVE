# Eave — Phase 3: Conversation and Suggested Answers

This document records the Phase 3 implementation, verification results, and remaining manual verification items for Eave's core Conversation and Suggested Answer workspace.

## 1. What Changed

### Quiet, Readable Transcript (`src/renderer/src/control/LivePanel.tsx`)
- Preserved clean `Them` vs. `You` speaker separation and subtle tabular timestamps without cards around every line.
- Highlighted the active question in a soft lavender `--accent-tint` card (`Question`) and marked earlier detected questions (`looksLikeQuestion`) with a restrained `--accent-border` left hairline so users can scan prior questions without visual clutter.
- Added smart scroll tracking (`feedStickRef`): auto-scrolls on incoming speech only when near the bottom, and displays a compact floating **Latest ↓** jump pill if new speech arrives while scrolled up — preventing disruptive layout or scroll jumps.

### Suggested Answers, Copyable Code Blocks & Answer History
- **Structured Pure-React Markdown Renderer (`src/renderer/src/lib/md.ts`, `src/renderer/src/components/AnswerMarkdown.tsx`)**:
  - Added `parseMarkdownBlocks()` and `parseInlineTokens()` while keeping `renderMarkdown()` intact and tested.
  - Renders headings (`h1`–`h3`), paragraphs, bullet and ordered lists (lavender tabular numerals), bold/italic/inline code, and polished fenced code blocks with a language header and a working, keyboard-accessible **Copy** button (confirming with a green `Copied` state and toast).
  - Handles unclosed code fences gracefully while streaming so code blocks stay readable with an inline blinking lavender caret and zero layout flicker.
  - Shared by both the main window (`LivePanel.tsx`) and the floating assistant overlay (`OverlayApp.tsx`).
- **Comfortable Reading Measure & Typography**:
  - Updated the Suggested Answer column to `max-w-[65ch]` (60–70 character sweet spot) with crisp `15px` body typography and generous rhythm.
  - Added an **unfocused-safe clipboard path** (`window.keet.app.copyText` backed by Electron's `clipboard.writeText`, plus Web Clipboard fallback) so **Copy** works reliably in both the main window and non-focusable overlays.
- **Latest vs. Previous Answers (`src/renderer/src/store.ts`, `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/control/ControlApp.tsx`)**:
  - Archived completed answers into `previousAnswers` (newest first, up to 20 per session) whenever a new answer starts or regenerates.
  - Rendered **Previous answers** below a quiet hairline divider with expandable/collapsible items, clean plain-text previews, timestamps, model metadata, and working **Copy** and **Regenerate** actions — keeping the **Latest** answer visually prominent at the top.
- **Long Answers & Scrolling**:
  - Scrolls smoothly to the top of the reading pane when a new answer begins so the user always sees the lead sentence first, without fighting manual scroll on long answers (and fixed the floating overlay so completed long answers do not jump past the opening sentence).
- **Empty States**:
  - Centered airy empty state (`Ask, or start listening`) with clickable **Try Eave** examples, shortcut indicators, and clear next-step guidance when no AI provider is configured — with no empty placeholder answer card.

## 2. Files Modified

- `src/renderer/src/lib/md.ts` — Added `parseMarkdownBlocks` & `parseInlineTokens` (preserving `renderMarkdown`).
- `src/renderer/src/components/AnswerMarkdown.tsx` — New pure-React Markdown + copyable `<CodeBlock>` renderer.
- `src/renderer/src/store.ts` — Added `AnswerEntry`, `activeQuestion`, `activeProviderLabel`, `activeShorter`, and `previousAnswers` archival on `startAnswer`.
- `src/renderer/src/lib/pipeline.ts` — Passed `{ question, shorter }` metadata to `onAnswerStart`.
- `src/renderer/src/control/ControlApp.tsx` — Connected pipeline answer start metadata to store archival.
- `src/renderer/src/control/LivePanel.tsx` — Upgraded transcript highlighting, smart scroll, `max-w-[65ch]` `15px` answer column, `<AnswerMarkdown>`, and `Previous answers` history.
- `src/renderer/src/overlay/OverlayApp.tsx` — Adopted `<AnswerMarkdown>` for copyable code blocks and prevented completed long answers from auto-scrolling past the opening line.
- `src/renderer/src/index.css` & `tailwind.config.cjs` — Added `--accent-border` semantic token and `.answer-body-compact` rules.
- `tests/core.test.ts` — Added unit tests for `parseMarkdownBlocks`, streaming code fences, `useStore` answer archival/clear, and end-to-end prompt tracing across all 6 modes and all personal context fields.

## 3. What Was Actually Tested & Results

### Static Analysis, Unit & Regression Tests, Production Build
- `npm run typecheck` (`tsconfig.node.json` + `tsconfig.web.json`): **Passed (0 errors)**
- `npm run lint` (`eslint .`): **Passed (0 errors, 0 warnings)**
- `npm test` (`tests/core.test.ts`): **Passed (13/13 tests)**
  - Includes end-to-end verification that all 6 conversation modes (`interview`, `meeting`, `sales`, `coding`, `lecture`, `custom`) plus `role`, `resume`, `jobDescription`, `extraContext`, `history`, `focus`, and `shorter` flow directly into the prompt sent to all AI providers.
- `npm run build` (`electron-vite build`): **Passed cleanly**

### Real Electron Renderer & Interactive QA (Ubuntu GNOME Wayland)
Verified against the compiled `out/renderer/*` + `out/preload/index.js` bundles in Electron:
- **Code block Copy button**: Clicked `Copy typescript snippet`, verified green `Copied` state + `"Code copied"` toast + real OS clipboard contents via Electron `clipboard.readText()` (`codeCopyOk: true`).
- **Copy Answer button**: Clicked `Copy`, verified `"Copied"` toast + full Markdown answer text in OS clipboard (`answerCopyOk: true`).
- **Regenerate + Streaming Caret + Unclosed Code Fence**: Clicked `Regenerate`, verified new LLM request fired (`regenTriggered: true`), previous answer archived under **Previous answers (2)**, and streaming code block rendered with inline blinking caret.
- **Long Answer Scrolling**: Verified scrollable answer container (`scrollHeight: 1232 > clientHeight: 635`, programmatic scroll moved cleanly to bottom with zero clipping or sticky overlap).
- **All 6 Conversation Modes**: Switched through Interview, Meeting, Sales, Coding, Lecture, and Custom in the Mode dropdown and verified persisted settings updates (`allModesSwitched: true`).
- **Dark & Light Themes + Floating Overlay**: Visually inspected rendered screenshots for Dark, Light, Streaming, Expanded Previous Answers, and Floating Overlay code rendering.

## 4. Remaining Issues & Limitations

- **Live cloud LLM & audio call verification**: Because no external API key (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) or live video call is present in this environment, live streaming responses from cloud APIs and live microphone/system-audio transcription still require manual verification with the user's keys and devices.
- **Screen-capture privacy against live meeting apps**: As noted in `docs/privacy-review-phase1-2.md`, full-desktop capture exclusion on Linux GNOME Wayland is unsupported by Electron/Mutter and has not been tested against live third-party meeting apps (Zoom, Google Meet, Teams, OBS).
- **Phone Companion Mode**: Intentionally not implemented; see `docs/phone-companion-proposal.md`.
