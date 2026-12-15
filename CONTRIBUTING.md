# Contributing to Eave

Thanks for your interest in Eave. Contributions of every size are welcome: bug reports, documentation fixes, UX refinements, reliability hardening, and new providers alike. This guide covers local setup, project structure, test isolation rules, and the conventions that keep Eave predictable and safe.

> Note: Internal package/IPC identifiers still use `keet` (`window.keet`, `package.json`), while the product branding lives in [`src/shared/branding.ts`](./src/shared/branding.ts).

## Prerequisites

- **Node >= 20**
- npm (ships with Node)
- Git

## Getting started

```bash
git clone https://github.com/b-aragu/EAVE.git
cd EAVE
npm install
npm run dev
```

`npm run dev` launches Eave with `electron-vite` hot reload.

## Scripts

These are the real scripts in `package.json`:

| Command | What it does |
| --- | --- |
| `npm run dev` | Launch Eave in development with hot reload. |
| `npm run typecheck` | Type-check main/preload (`tsconfig.node.json`) and renderer (`tsconfig.web.json`). |
| `npm run lint` | Run ESLint across the repository. |
| `npm test` | Bundle (`esbuild`) and run the Node unit &amp; integration suite (`tests/core.test.ts`). |
| `npm run build` | Build main, preload, worker, and renderer production bundles (`out/`). |
| `npm run package` | Package an installer for the current OS (`electron-builder`). |
| `npm run package:win` / `:mac` / `:linux` | Build a platform-specific installer. |

Before opening a pull request, verify that all four pass cleanly:

```bash
npm run typecheck && npm run build && npm run lint && npm test
```

## Project layout

Eave is a strict three-layer Electron application plus a shared contract module and Node test suite:

```text
src/
  main/          Electron main process: encrypted settings & API keys, atomic JSON persistence
                 (`atomicWrite.ts`, `conversationStore.ts`, `careerStore.ts`), LLM streaming,
                 Local Whisper & cloud STT, TTS, CV extraction, and window/tray lifecycle.
  preload/       `contextBridge` surface exposing a minimal typed `window.keet` API.
  shared/        Pure TypeScript types, IPC channels (`ipc.ts`), validation (`ipcValidation.ts`),
                 Career/CV Markdown helpers (`career.ts`, `cvMarkdown.ts`, `cvImport.ts`),
                 interview scoring/pacing (`interview.ts`), and provider definitions (`providers.ts`).
  renderer/src/  React + Tailwind CSS UI:
    control/     Main workspace shell (`ControlApp.tsx`, `LivePanel.tsx`), multi-thread
                 Conversation (`ConversationSidebar.tsx`, `ConversationChatView.tsx`),
                 Live Interview wizard/history/review, Practice room, and Settings.
    career/      CV Studio, Interview Prep (`InterviewPrepWorkspace.tsx`, `InterviewReportView.tsx`),
                 Career Memory, and Backup & Sync.
    overlay/     Always-on-top floating assistant overlay (`OverlayApp.tsx`).
    components/  Shared UI primitives (`ui.tsx`, `OnboardingModal.tsx`, `SpeakControls.tsx`, `AiProvidersPanel.tsx`).
    lib/         Audio capture, Voice Activity Detection, `Pipeline` state machine, TTS, and helpers.
tests/           Unit and integration suites imported into `tests/core.test.ts`.
```

## Engineering conventions

- **API keys never leave the main process.** Secrets are encrypted via Electron `safeStorage` and stored only in main-process settings. Never pass keys over IPC to the renderer, DOM, or logs.
- **Validate IPC at the boundary.** Import channel names from `src/shared/ipc.ts`, assert trusted senders (`assertTrustedSender`) on every handler in `src/main/ipc.ts`, and validate untrusted payloads in `src/shared/ipcValidation.ts`.
- **Keep durable state atomic and recoverable.** Critical local stores (`career-profile.json`, `conversation-history.json`, `settings.json`) use `writeJsonAtomicDurable` with schema validation and `.bak` recovery. Never silently clobber user data.
- **Respect External AI consent & provider boundaries.** Both foreground and background AI/STT/TTS paths must honor user consent preferences and distinguish local models from remote/cloud endpoints accurately.
- **No Tailwind `/opacity` modifiers on CSS-variable colors.** Colors in `tailwind.config.js` resolve directly to CSS custom properties (`var(--...)`), not RGB channels, so Tailwind v3 generates no rules for classes like `bg-accent-tint/50` or `bg-bg-app/95`. Always use solid semantic classes (`bg-accent-tint`, `bg-state-warning-soft`, `bg-state-error-soft`, `bg-bg-surface`, `bg-bg-hover`) or standard `opacity-*` utilities.
- **Use relative imports inside `tests/`-reachable shared/lib code.** `npm test` bundles via `esbuild --platform=node`; code imported by Node tests should avoid Vite `@shared/...` path aliases.
- **Never test against real user profiles.** Always pass an isolated temporary `--user-data-dir` (or temporary store path override in unit tests) and clean up temp folders afterward.

## Adding an AI or Speech provider

1. Add the provider ID and capability metadata in [`src/shared/types.ts`](./src/shared/types.ts) and [`src/shared/providers.ts`](./src/shared/providers.ts) / [`src/shared/ipcValidation.ts`](./src/shared/ipcValidation.ts).
2. Implement streaming/transcription in `src/main/llm/` or `src/main/stt/` respecting external processing consent, timeouts, and cancellation (`AbortSignal`).
3. Surface configuration cleanly in Settings (`AiProvidersPanel.tsx` / `SettingsPanel.tsx`) and update the provider list in [`README.md`](./README.md).
4. Add unit/integration coverage in `tests/` (with mock HTTP transports — no live API keys required in CI).

## Pull requests

- Keep PRs focused and describe **what** changed, **why**, and how you verified it.
- Ensure `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` all pass with zero warnings.
- Include screenshots in PR descriptions for visual/UX changes (`docs/screenshots/` when updating documented screens).

Thanks for helping make Eave more dependable and calm to use.
