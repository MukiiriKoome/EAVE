# Eave — Phase 4: Unified Feedback and Notification System

## 1. Problems Discovered in Audit
- **Duplicated notification state**: `ToastViewport` / `useToastStore` lived in `ui.tsx` with no deduplication, no stacking cap, and no persistent banner counterpart.
- **Silent settings failures**: `src/main/settings.ts` logged disk write errors and mutated the in-memory cache anyway, allowing the renderer to show `"Saved"` toasts even when persistence failed.
- **Raw technical errors**: Provider and STT errors could surface raw HTTP JSON or stack-trace prefixes, and `sanitizeErrorText` / secret redaction was not centralized across main, preload, and renderer.
- **Missing inline validation**: API key, endpoint URL, model ID, and custom prompt fields lacked immediate inline `FieldMessage` guidance.
- **Incomplete dialog accessibility**: `Dialog` lacked a `Tab`/`Shift+Tab` focus trap and safe-default initial focus (`Cancel` rather than destructive `Disconnect`/`Clear`).

## 2. Unified Feedback Architecture
- **Shared Formatter & Sanitizer (`src/shared/feedback.ts`)**:
  - `redactSecrets` & `sanitizeErrorText`: Scrubs API keys (`sk-ant-`, `sk-`, `AIza`, `gsk_`, `Bearer ...`) and strips stack traces.
  - `formatProviderError`, `formatSttError`, `formatAudioFeedback`: Produces consistent 3-part plain-language copy (*what happened*, *impact*, *what to do next*) with stable `dedupeKey`s and actionable recovery kinds (`open-ai-settings`, `open-audio-settings`, `open-speech-settings`, `retry-listen`, `retry-answer`, `open-setup`).
  - Inline validators: `validateApiKey`, `validateEndpointUrl`, `validateModelId`, `validateCustomPrompt`.
- **Unified Renderer Service (`src/renderer/src/lib/feedbackService.ts`)**:
  - `useFeedbackStore` & `feedback` API managing deduplicated stacked **toasts** (max 3, `2600ms` default, keyboard-dismissible) and deduplicated **persistent banners** (max 3, auto-resolved by `resolveBanner` / `resolveBannersByPrefix`).
- **Four Distinct Presentation Types (`src/renderer/src/components/ui.tsx`)**:
  1. **Inline validation (`FieldMessage`)**: Placed directly under form controls with icon + `sr-only` severity prefix and `aria-invalid` on `Input`/`Textarea`/`Select`.
  2. **Persistent banners (`BannerStack` / `Notice`)**: Calm, actionable, deduplicated alerts for unresolved blockers.
  3. **Toast notifications (`ToastViewport`)**: Subtle, stacked, deduplicated pills with `role="status"` / `role="alert"` and keyboard-accessible `×` dismiss.
  4. **Confirmation dialogs (`Dialog`)**: Used for destructive actions (Disconnect provider, Clear saved context, Clear conversation, Reset settings) with `Tab`/`Shift+Tab` focus trap, `Escape` close, and safe-default focus (`data-dialog-safe="true"`).

## 3. Screenshots (Actual Electron App)

### Inline Validation (Dark & Light)
![Inline validation dark](screenshots/phase4-inline-validation-dark.png)
![Inline validation light](screenshots/phase4-inline-validation-light.png)

### Stacked Deduplicated Toasts
![Stacked toasts dark](screenshots/phase4-toast-dark.png)

### Persistent Error Banner & Confirmation Dialog
![Dialog and persistent banner dark](screenshots/phase4-dialog-dark.png)

## 4. Verification Summary
- **Automated (`npm run typecheck && npm run lint && npm test && npm run build`)**: Passed (0 TypeScript errors, 0 ESLint errors, 18/18 unit tests passing, production bundle built).
- **Real Electron UI Verification (`verify_phase4_feedback.mjs`)**:
  - Verified toast deduplication & stacking (`overlay-shown` deduplicated, 2 distinct toasts stacked).
  - Verified inline API key validation preserves input and shows `FieldMessage` without false success toasts.
  - Verified settings save failure (`settings:set` rejection) suppresses `"Settings saved"` toast and displays persistent `"Settings couldn't be saved"` banner.
  - Verified `Disconnect Google Gemini?` dialog focuses `Cancel` (`data-dialog-safe="true"`) by default.
- **Manual Verification Still Recommended**:
  - Live cloud provider outages / real invalid API keys against Gemini, Anthropic, OpenAI, and Groq.
  - Physical microphone and system/call audio hardware disconnects during an active session.
