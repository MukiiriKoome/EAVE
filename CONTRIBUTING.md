# Contributing to Keet

Thanks for your interest in Keet. Contributions of every size are welcome: bug reports, docs fixes, small polish PRs, and roadmap features alike. This guide covers how to get set up, how the project is laid out, and the conventions that keep the codebase coherent.

If you are planning something large (anything from the [ROADMAP](./ROADMAP.md), or a change that touches the process boundaries), please open an issue first so we can agree on the approach before you write a lot of code.

## Prerequisites

- **Node >= 20**
- npm (ships with Node)
- Git

## Getting started

```bash
git clone https://github.com/eeshsaxena/keet.git
cd keet
npm install
npm run dev
```

`npm run dev` launches the app with electron-vite and hot reload.

## Scripts

These are the real scripts in `package.json`. Please do not add ad-hoc ones without discussion.

| Command | What it does |
| --- | --- |
| `npm run dev` | Launch the app in development with hot reload. |
| `npm run build` | Type-check-safe production build (electron-vite). |
| `npm run typecheck` | Type-check the Node and web sides (`typecheck:node` + `typecheck:web`). |
| `npm run lint` | Run ESLint across the repo. |
| `npm run package` | Build an installer for the current OS (electron-builder). |
| `npm run package:win` / `:mac` / `:linux` | Build a platform-specific installer. |

Before opening a PR, please run:

```bash
npm run typecheck
npm run lint
npm run build
```

and make sure they pass.

## Project layout

Keet is a standard Electron three-layer app. Keep code in the layer where it belongs; the boundaries are the whole point of the design.

```
src/
  main/       Node / Electron main process: settings + API keys, LLM providers
              (streaming), cloud STT, window creation, and the stealth flags.
              Secrets live here and only here.
  preload/    The contextBridge layer. Exposes a typed, minimal `window.keet`
              IPC surface to the renderer. No business logic.
  renderer/   React UI: control panel + overlay, audio capture (mic + system
              loopback), VAD + WAV encoding, and the local STT worker.
  shared/     Types and constants used across all three layers:
                types.ts     - Settings, providers, transcript, LLM/STT shapes
                ipc.ts       - Centralized IPC channel names (never hardcode a
                               channel string; import from here)
                branding.ts  - App name / tagline / id, the single source of truth
```

## Conventions

A few rules keep the codebase safe and consistent. Please follow them in PRs.

- **TypeScript everywhere.** No new `.js` source in `src/`. Prefer explicit shared types from `src/shared/types.ts` over inline shapes that can drift.
- **API keys never leave the main process.** They must not reach the renderer, the DOM, logs, or any URL. LLM and cloud-STT calls that need keys run in main and stream results back over IPC. This is a hard rule; PRs that leak a key into the renderer will be asked to change.
- **Use the centralized IPC channel names.** Import channel constants from `src/shared/ipc.ts`; do not hardcode `"llm:start"`-style strings in main, preload, or renderer.
- **Keep the preload thin.** It is a typed bridge, not a place for logic. Add a minimal, typed method to `window.keet` and put the work in main or renderer.
- **Local-first and bring-your-own-key stay defaults.** New providers are welcome, but the app must keep working with no cloud key set, and no data should be sent anywhere except the provider the user explicitly chose.
- **Rename the app in one place.** Product name, tagline, and app id come from `src/shared/branding.ts` and `package.json`; do not scatter the literal name through the code.
- **Match the existing style.** Run `npm run lint` and follow what the linter and the surrounding code already do.

## Adding a provider

New STT and LLM providers are a great first contribution:

1. Add the provider's id to the relevant union in `src/shared/types.ts` (`SttProviderId` or `LlmProviderId`).
2. Implement it in the main process (for cloud / key-bearing providers) or in the renderer worker (for a local, in-page engine like the transformers.js Whisper path).
3. Wire it into settings and the control-panel UI.
4. Update the provider tables in the [README](./README.md).

## Pull requests

- Branch from the default branch and keep PRs focused; one logical change per PR is easiest to review.
- Describe **what** changed and **why**. Link the issue it addresses.
- Make sure `typecheck`, `lint`, and `build` pass.
- Update docs (README / ROADMAP) when your change affects behavior, providers, or the roadmap.

## Reporting bugs and requesting features

Open an issue with clear steps to reproduce (for bugs) or the problem you are trying to solve (for features). Please include your OS, Node version, and which STT / LLM providers you were using, since a lot of behavior depends on that combination.

## Responsible use

Keet is a dual-use tool. Please keep contributions aligned with the legitimate productivity and accessibility uses described in the README's Responsible use section. By contributing you agree your contributions are licensed under the project's [MIT License](./LICENSE).

Thanks for helping make Keet better.
