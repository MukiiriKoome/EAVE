# Eave — Approved Dashboard Product, UX & Information Architecture Implementation Record

**Date:** 2026-12-05  
**Scope:** Implementation of the approved findings from [dashboard-product-ux-audit.md](file:///home/starnex/Documents/keet/docs/research/dashboard-product-ux-audit.md) directly on `main` (unstaged/uncommitted as requested), while preserving concurrent Career workspace changes in [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx) and [CVRenderer.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CVRenderer.tsx).

---

## 1. Summary of Implemented Changes
- Stripped hardcoded sample prompt cards, duplicate status pills, and permanent `"Setup 1 of 3"` onboarding progress from the main Live dashboard.
- Replaced duplicated header/empty-state badges with one truthful, actionable readiness status indicator backed by real provider diagnostics and explicit audio probing.
- Fixed portal positioning for `Popover` so header menus and dialogs never clip inside `<header>`, fixed `<Input>` / `<Textarea>` child rendering (resolving a React #137 crash in `AiProvidersPanel` when opening AI Settings), and fixed `Cmd/Ctrl+Enter` + `Answer now` blocking on subsequent questions.
- Replaced ambiguous `Stop` with honest session transport controls (`Start listening` → `Pause` + `End session` → `Resume` + `End session`), added `Stop generating` during AI streaming, and added a real current-question anchor in the answer pane.
- Unified CSS typography scalar tokens (`--text-*` + valid `.font-*` rules) and complete light-theme `--color-*` overrides across Live, Settings, and Career workspaces.
- Replaced broken no-op Career callbacks in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), wired `Cmd/Ctrl+K` Career navigation, eliminated header collisions across `1120×760`, `900×700`, `760×700`, and `640×700`, and isolated high-frequency re-renders (`micLevel`/`systemLevel`, per-token overlay pushes, memoized markdown).

---

## 2. Findings from the Original Audit Confirmed
- **Clipped header popovers:** Confirmed `<header overflow-hidden>` clipped both Conversation Mode listbox (`444px`) and Setup Checklist (`366px`) to `54px`.
- **Collapsed typography tokens:** Confirmed dark mode lacked `--font-*` tokens and light mode used invalid CSS `font:` shorthands with tracking, collapsing `Eave`, headings, labels, and buttons to `16px / weight 400`.
- **Light theme mismatch:** Confirmed `CareerWorkspace` remained `rgb(16, 18, 24)` inside a light window (`rgb(246, 246, 250)`) because `--color-bg-*` / `--color-text-*` were omitted from `[data-theme="light"]`.
- **Subsequent-question hotkey block & empty failure state:** Confirmed `!answer` prevented `Cmd/Ctrl+Enter` and `Answer now` after the first answer; live verification also caught an additional defect where `Input` spread `<FieldMessage>` children onto `<input>` (`AiProvidersPanel.tsx:710,735,805`) and where failed answer requests without archived answers reverted to the empty-state screen.
- **Note on Career double header:** Commit `a85eb15` (landed concurrently on `main`) had already removed `CareerWorkspace`'s duplicate internal `<header>`, so no duplicate-header edits inside [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx) were required.

---

## 3. Files Modified
- [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) — Top-level `Live | Career` switcher, single actionable `#eave-readiness-chip`, truthful `Start listening` / `Pause` / `Resume` / `End session` transport, diagnostics subscription & genuine connection test handler, responsive `< 720px` overflow menu + flex sizing, decoupled `useStore.subscribe` overlay push, `React.lazy` splits for `CareerWorkspace` / `SettingsPanel`, conditional modal mounting, and real `onLoadIntoSessionContext` / `onResetCareer` callbacks.
- [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx) — Removed `EXAMPLE_QUESTIONS` & empty-state pill stack, added calm empty copy, fixed `Cmd/Ctrl+Enter` + `Answer now` subsequent-question logic, added `Stop generating` + inline failure recovery + real current-question anchor, wired `onOpenCareer`, added `< 720px` responsive pane tabs (`Answer` / `Conversation`), isolated `micLevel`/`systemLevel` into `AudioChannelDots`, memoized `TranscriptRow` & `PreviousAnswerItem`.
- [readiness.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/readiness.ts) — Added `deriveDashboardReadiness`, `DerivedDashboardReadiness`, `ConnectionTestState`, and `HeaderStatusKind` preserving `isAiReady` and `formatProviderLabel`.
- [SetupPopover.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/SetupPopover.tsx) — Repurposed into an actionable `System readiness` popover (AI connection verification, explicit `Test connection` / `Configure AI` actions, enabled-only `AudioProbe` mic/call checks, no onboarding counters or window-hide clutter).
- [ui.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx) — Portal-based viewport-clamped `Popover` (`createPortal` + resize/scroll tracking + outside click + Escape focus return), safe `children` rendering on `Input` / `Textarea`, removed circular runtime `Combobox` re-export.
- [OnboardingModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/OnboardingModal.tsx) / [AiProvidersPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AiProvidersPanel.tsx) / [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx) — Updated `Combobox` imports directly to `Combobox` across chunks, and removed raw `<strong>` markup from `InterviewPrepWorkspace` empty-state description.
- [pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts) & [store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts) — Exposed `cancelAnswerGeneration()`, `isAnswering()`, `onAnswerCancel`, and `answerCancelled` without interrupting live audio capture.
- [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx) — Displays `Paused` honestly when `sessionState === "active" && !listening`.
- [icons.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/icons.tsx) — Exported `Pause`, `Play`, and `MoreHorizontal`.
- [AnswerMarkdown.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AnswerMarkdown.tsx) — Memoized `parseMarkdownBlocks` with `useMemo` + `React.memo`.
- [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css) & [tailwind.config.cjs](file:///home/starnex/Documents/keet/tailwind.config.cjs) — Unified scalar typography tokens (`--text-*`), valid `.font-*` rules, shared structural `:root` tokens, complete light-mode `--color-*` / `--shadow-*` parity, consistent radii, and missing `ui.tsx` utility classes.
- [core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts) — Added unit/integration tests for `deriveDashboardReadiness` states and `Pipeline.cancelAnswerGeneration` + subsequent manual questions + pause/resume/end lifecycle.

---

## 4. Hardcoded Dashboard Content Removed
- Deleted `EXAMPLE_QUESTIONS` array (`Help me introduce myself in a job interview`, `Explain how REST APIs work in simple terms`, `How should I respond to a client who says our price is too high?`), `handleExampleClick`, and starter question button cards from [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).
- Deleted the 3 stacked empty-state status badges (`Idle`, `AI provider connected`, `Mic: Enabled | Call: Enabled`) and removed `"• Ready"` from `Suggested answer`'s idle header.
- Verified via `rg` and live DOM check that zero production references to `EXAMPLE_QUESTIONS` remain.

---

## 5. Status and Readiness Behaviour
- **Single header status control (`#eave-readiness-chip`):** Driven by `deriveDashboardReadiness` across real priority states: `Connection failed` / `Attention needed` (`error`/red), `Checking connection` (`accent`/spinner), `AI not configured` (`warning`/amber), `Generating` (`accent`), `Transcribing` (`accent`), `Listening` (`success`/green), `Paused` (`neutral`), `Audio needs attention` (`warning`/amber), `AI connected` (`success`/green — **only** when `diagnostics.health[provider].status === "connected"` or a live `llm.test()` succeeded), and `Check readiness` (`neutral` — when credentials are saved on disk but not yet verified reachable).
- **Actionable click behavior:** Clicking when unconfigured navigates straight to `Settings -> AI providers`. Clicking when configured opens the `System readiness` popover where users can run an authentic `window.keet.llm.test()` connection check (no model/provider fallback) or explicitly run `Microphone` / `Call audio` probes (never auto-capturing on open).

---

## 6. Header and Session-Control Changes
- **Portal Popovers + Header Layout:** Removed `overflow-hidden` from `<header>` and converted `Popover` to portal into `document.body` with viewport clamping, dynamic resize/scroll repositioning, outside click, and `Escape` focus return.
- **Session Transport:** Replaced misleading `Stop` (`pauseListening()`) + hidden `Trash2` end action with clear state-driven controls:
  - Idle/Ended: **`Start listening`**
  - Listening: **`Pause`** + **`End session`** (icon-compact below `md`)
  - Paused: **`Resume`** + **`End session`**
- **Answer Streaming Controls & Anchor:** Exposed **`Stop generating`** (`pipeline.cancelAnswerGeneration()`, keeping live audio capture intact) and rendered a compact 2-line-clamped **`Question`** anchor above streaming, completed, stopped, and failed answers.

---

## 7. Typography and Theme Corrections
- Shared scalar sizes (`--text-display: 28px`, `--text-title1: 18px`, `--text-title2: 15px`, `--text-title3: 13px`, `--text-body: 13px`, `--text-callout: 12px`, `--text-caption1: 11px`, `--text-caption2: 10px`) live once on `:root`; `.font-*` rules apply explicit `font-size`, `line-height`, `letter-spacing`, and heading weights without overriding `.font-medium` / `.font-semibold` utilities.
- Verified computed typography in dark mode (`Eave`: `15px / 600`, `Conversation`: `11px / 500`, empty title: `13px / 600`, CTA: `13px / 500`).
- Light theme (`[data-theme="light"]`) now overrides `--color-bg-*`, `--color-text-*`, `--color-border-*`, `--color-accent*`, semantic statuses, and shadows uniformly across Live, Settings, and Career (`rgb(246, 246, 250)` matched across outer app and `CareerWorkspace`).

---

## 8. Career Navigation Fixes
- Replaced ad-hoc `"Career"` pill + back button with a clean segmented `Live | Career` workspace switcher in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) (`Settings` remains a utility button returning to whichever workspace opened it).
- Wired `onOpenCareer={() => setView("career")}` so `Cmd/Ctrl+K` `"Open Career workspace"` switches directly to Career.
- Replaced no-op stubs `onLoadIntoSessionContext` and `onResetCareer` in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) with live `pipelineRef.current?.setSessionContext` + `window.keet.career.reset()`.

---

## 9. Responsive Improvements
- Below `720px` (`640×700`): `LivePanel` presents clean full-height `Suggested answer | Conversation (N)` pane tabs alongside a persistent bottom manual composer; `ControlApp` moves secondary utilities (`Toggle overlay`, `Settings`) into a compact `More options` menu and collapses `End session` label cleanly (`md:inline`).
- At `>= 720px` (`760×700`, `900×700`, `1120×760`): dual-pane layout sits side-by-side (`260/500`, `308/593`, `383/737`) with zero header overlaps and zero horizontal overflow across all four tested viewport sizes.

---

## 10. Performance Optimizations
- Isolated `micLevel` / `systemLevel` subscriptions inside `AudioChannelDots`, eliminating ~23Hz full-tree re-renders of [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).
- Decoupled overlay state synchronization into a `useStore.subscribe` effect in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) with ~28ms delta batching, removing `answer`, `transcript`, and `previousAnswers` subscriptions from root `ControlApp`.
- Memoized `AnswerMarkdown` (`useMemo` + `React.memo`), `TranscriptRow`, and `PreviousAnswerItem`; conditionalized closed modals/popovers; split `CareerWorkspace` (`284.5 kB`) and `SettingsPanel` (`214.7 kB`) via `React.lazy`.

---

## 11. Tests Executed and Exact Results
Final run after all edits:
- `npm test`: **93 passed, 0 failed** (includes new `Dashboard readiness` and `Dashboard session & cancellation` tests in [core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts)).
- `npm run typecheck:node`: **0 errors**.
- `npm run typecheck:web`: 0 errors across all files modified by this task; 4 pre-existing `TS6133` unused-symbol errors remain in concurrent uncommitted [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx) (`formatShortDate`, `onBackToSession`, `masterDraft`, `getVersionNote`).
- `npm run lint`: **0 errors** (same 4 unused-var warnings solely in concurrent `CareerWorkspace.tsx`).
- `npm run build`: **Passed** cleanly with zero circular-chunk warnings.
- `git diff --check`: **Passed** cleanly.

---

## 12. Electron Runtime Verification
Verified against the production bundle inside `xvfb-run` + Playwright with an isolated temporary `--user-data-dir` (`DASHBOARD_ELECTRON_VERIFY_PASSED`, zero `pageerror` exceptions):
- Confirmed unconfigured `"AI not configured"` pill opens `AI providers & diagnostics` cleanly.
- Confirmed Mode dropdown (`356.7px` tall) and `System readiness` popover (`271.6px` tall) render cleanly outside `<header>` with zero clipping, close on `Escape` and outside click, and switch modes.
- Confirmed returning configured user sees `"Check readiness"` (`neutral`), not `"Setup 1 of 3"` or green `"AI connected"`.
- Confirmed subsequent manual questions update `Question` anchor from Q1 -> Q2 and display inline failure recovery cleanly.
- Confirmed `Cmd/Ctrl+K` → `"Open Career workspace"` renders 1 header and switches cleanly to Light mode (`rgb(246, 246, 250)` across both `ControlApp` and `CareerWorkspace`).
- Confirmed zero header overlaps, zero horizontal header overflow, and full pane usability at `1120×760`, `900×700`, `760×700`, and `640×700`.

---

## 13. Remaining Limitations
- Concurrent uncommitted edits by the other session in `CareerWorkspace.tsx` (`TS6133` unused symbols) and `CVRenderer.tsx` were intentionally preserved untouched.
- No live provider API keys or real physical microphone / call-loopback hardware streams were present inside the headless Xvfb test container, so live cloud LLM token streaming responses and physical microphone audio waveform captures are covered by mocked `Pipeline` integration tests rather than live external hardware/network traffic.

---

## 14. Manual Tests Still Required
1. Run an actual live provider test (`OpenAI` / `Anthropic` / `Gemini` / `Ollama`) with a real credential to confirm end-to-end streaming + mid-stream `Stop generating` abort on live network sockets.
2. Run a real audio call test on the desktop (with real microphone & system loopback) to verify `Start listening` → `Pause` → `Resume` → `End session` and `OverlayApp` `Paused` state sync during a live call.
3. Verify keyboard-only focus order across `Live | Career`, Mode dropdown Arrow keys, `System readiness` popover, and `CommandPalette` interactively on Linux/macOS/Windows.
