# Eave — Phase 5: Settings, Setup Experience and Onboarding

## 1. Audit Findings
- **Settings Information Architecture**: Privacy controls were nested inside Appearance, and Conversation Modes were only accessible as a compact strip inside Context & Profile.
- **Provider Connection Status**: `Configured` previously used a green success pill, making an untested saved key look identical to a verified connection.
- **Audio Diagnostics**: Microphone and Call Audio diagnostics lacked an expandable troubleshooting guide covering common OS/hardware failure modes.
- **Context & Profile**: Lacked an explicit disclosure explaining that only filled-in fields are sent to the selected AI provider.
- **Onboarding**: No dedicated 3-step onboarding flow existed to guide new users from provider setup to their first answer.

## 2. Information Architecture & Design Decisions
Reorganized `SettingsPanel.tsx` into 10 clear sections:
1. **General**
2. **Appearance** (Theme, Floating assistant opacity, font size, click-through)
3. **AI providers** (Unified provider configuration, `Configured (untested)` / `Testing…` / `Connected` / `Failed` / `Not configured` status, Gemini free-tier note)
4. **Audio** (Independent Microphone & Call Audio diagnostics + collapsible Audio troubleshooting guide)
5. **Speech recognition** (Local Whisper, Groq, OpenAI)
6. **Context & profile** (Role, Resume/CV, Job description, Additional context, privacy disclosure)
7. **Conversation modes** (All 6 modes with expected output, example prompt, context fields used, active indicator)
8. **Assistant behaviour** (Auto-answer, questions-only filter, answer style, advanced VAD settings)
9. **Privacy** (Platform capture-exclusion honesty, overlay & main-window protection, auto-hide main window, focusability)
10. **Keyboard shortcuts**

## 3. Onboarding Workflow (`OnboardingModal.tsx`)
- **Step 1 — AI provider**: Select a provider, save an API key with inline validation, and run **Test connection**.
- **Step 2 — Audio**: Embeds `AudioCheck` for independent microphone and call-audio testing.
- **Step 3 — Try Eave**: Ask a sample question directly in onboarding without starting a live call, with guidance on `Start listening` and `Ctrl+\`.
- **Persistence**: `onboarding: { completed, skipped }` persisted in `Settings` (`src/shared/types.ts`, `src/main/settings.ts`).

## 4. Screenshots (Actual Electron App)

### Conversation Modes (Dark)
![Conversation modes dark](screenshots/phase5-settings-modes-dark.png)

### Privacy (Dark)
![Privacy dark](screenshots/phase5-settings-privacy-dark.png)

### Audio Diagnostics & Troubleshooting (Light)
![Audio diagnostics light](screenshots/phase5-settings-audio-light.png)

## 5. Verification Summary
- **Automated (`npm run typecheck && npm run lint && npm test && npm run build`)**: Passed (0 TypeScript errors, 0 ESLint errors, 18/18 unit tests passing, production bundle built).
- **Real Electron UI Verification (`verify_phase5_ui.mjs`)**: Verified 10-section Settings navigation, Conversation Modes, Privacy, Audio diagnostics in Dark & Light themes, and Onboarding persistence.
- **Remaining Limitations / Manual Verification**:
  - Live cloud provider API key verification and live microphone/system-audio hardware capture require real credentials and physical audio devices.
