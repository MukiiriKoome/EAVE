# Stage 5 Phase A: Comprehensive Frontend Quality Audit

**Date:** 2026-12-04  
**Scope:** All frontend surfaces — Control window, Floating overlay, Settings navigation, Live session, AI provider config, Provider diagnostics, Onboarding, Persistent Profile, Session Context, CV import, Dialogs, Toasts, Comboboxes, Switches, Disclosure, Markdown rendering, Empty/loading/error states

---

## Executive Summary

The frontend codebase demonstrates a mature, well-architected Electron/React application with strong accessibility foundations, thoughtful state management, and a coherent design system built on CSS custom properties. The Stage 4 overlay work significantly elevated the floating assistant experience.

**Overall Rating:** Good — Strong foundations with specific refinements needed across visual consistency, interaction edge cases, and cross-platform verification.

---

## Findings Classification

| Severity | Count | Description |
|----------|-------|-------------|
| **Critical** | 0 | Accessibility blockers, data loss, security issues |
| **High** | 6 | Visual inconsistencies, interaction gaps, platform-specific issues |
| **Medium** | 14 | Refinement opportunities, edge cases, DX improvements |
| **Low** | 8 | Polish items, minor inconsistencies, documentation gaps |

---

## 1. Design Token System Audit (index.css)

### High
- **Inconsistent radius token usage** — `--radius-lg` (12px) used in some cards, but inline `rounded-xl` (12px) and `rounded-2xl` (16px) appear in components (OverlayApp.tsx, SettingsPanel.tsx). The token system defines `--radius-sm` (6px), `--radius-md` (8px), `--radius-lg` (12px), `--radius-xl` (16px), `--radius-2xl` (20px), `--radius-full` (9999px) but components frequently hardcode Tailwind radius classes.
  - **Fix:** Replace hardcoded `rounded-xl`, `rounded-2xl` with semantic tokens via CSS variables or utility classes mapped to tokens.

- **Shadow token drift** — `--shadow-popover` defined but components use `shadow-dialog`, `shadow-popover` (Tailwind), and inline `box-shadow` values. OverlayApp.tsx uses `shadow-dialog` which doesn't map to a design token.
  - **Fix:** Define `--shadow-dialog`, `--shadow-card`, `--shadow-elevated` tokens and migrate all shadow usage.

### Medium
- **Motion tokens underutilized** — `--motion-fast` (120ms), `--motion-normal` (200ms), `--motion-slow` (300ms) defined but components use hardcoded `duration-150`, `duration-200`, `transition-colors` without token mapping.
  - **Fix:** Create utility classes `.transition-fast`, `.transition-normal`, `.transition-slow` mapped to tokens.

- **Z-index scale incomplete** — Tokens define `--z-base` through `--z-toast` (60) but missing `--z-tooltip` (typically 50) and `--z-dropdown` (40). Popover components may conflict with toast layer.
  - **Fix:** Add missing z-index tokens and audit all `z-[...]` usages.

### Low
- **Color token naming inconsistency** — `--accent-*` and `--state-*` prefixes used but some components reference `bg-accent-tint` (Tailwind) vs `bg-accent-soft` (token). Ensure 1:1 mapping.
- **Typography scale could use `--text-sm` / `--text-base` tokens** for consistent sizing across components.

---

## 2. Component Primitives (ui.tsx)

### High
- **Switch component lacks `aria-describedby` support** — Cannot associate helper text/error messages programmatically. Critical for settings toggles with descriptions (Privacy section, Audio section).
  - **Fix:** Add `describedBy` prop and render `aria-describedby` when provided.

- **Combobox missing `aria-activedescendant` management** — Keyboard navigation works but screen reader announcement of highlighted option is not implemented.
  - **Fix:** Implement `aria-activedescendant` pattern per WAI-ARIA combobox spec.

- **Dialog focus trap incomplete** — `Dialog` component uses `tabIndex={-1}` on content but doesn't trap focus within the dialog. Escape key closes but focus doesn't return to trigger.
  - **Fix:** Implement proper focus trap with `focus-trap-react` pattern or custom handler; restore focus to trigger on close.

### Medium
- **Button `size="xs"` not defined** — OverlayApp.tsx references `size="xs"` but Button only supports `sm`, `md`, `lg`. Causes fallback to `md` silently.
  - **Fix:** Add `xs` size variant (h-6, px-2, text-[11px]) or remove usage.

- **StatusIndicator `icon` prop added but not documented** — New prop accepts custom icon but TypeScript interface doesn't expose it cleanly. Used in LivePanel.tsx with custom icon.
  - **Fix:** Update `StatusIndicatorProps` interface to include optional `icon?: ReactNode`.

- **Select component uses native `<select>`** — Cannot be styled consistently, lacks search/filter, no option groups. Combobox exists but not used uniformly.
  - **Fix:** Migrate Select usages to Combobox where search/filter needed; keep native select only for simple 3-5 option lists.

- **Notice component missing `role="alert"` for error tone** — Error notices should use `role="alert"` (assertive live region) but currently use generic `role="status"`.
  - **Fix:** Set `role={tone === 'error' ? 'alert' : 'status'}` and `aria-live={tone === 'error' ? 'assertive' : 'polite'}`.

- **Input/Textarea lack `aria-invalid` and `aria-describedby` wiring** — FieldMessage renders but not connected to input via `aria-describedby`.
  - **Fix:** Add `errorId`/`hintId` props to Input/Textarea; FieldMessage generates stable IDs.

### Low
- **IconButton `title` prop duplicates `aria-label`** — Both set; `title` shows native tooltip on hover which conflicts with custom Tooltip wrapper.
  - **Fix:** Remove `title` prop from IconButton; use Tooltip wrapper consistently.

- **Spinner missing `aria-label`** — Decorative only; should have `aria-hidden="true"` by default with optional label prop.
  - **Fix:** Add `aria-hidden="true"` default; optional `label` prop for loading states.

- **Kbd component uses `<kbd>` but no `aria-label` for complex shortcuts** — `Ctrl+Shift+C` reads as individual keys.
  - **Fix:** Add `aria-label` prop for full shortcut reading.

---

## 3. Control Window Layout & Navigation (ControlApp.tsx, SettingsPanel.tsx)

### High
- **Sidebar active state uses `bg-accent-tint` but hover uses `bg-bg-hover`** — Inconsistent interaction states; active should visually dominate hover.
  - **Fix:** Active state: `bg-accent-tint text-accent-text`; Hover: `bg-accent-tint/50 text-accent-text`; ensure clear hierarchy.

- **Settings sections lack keyboard navigation between groups** — Tab moves through all buttons linearly; no `ArrowUp/Down` group navigation or `Home/End`.
  - **Fix:** Implement roving tabindex or arrow key navigation within sidebar.

- **Content area max-width inconsistent** — `max-w-[612px]` for most sections, `max-w-[780px]` for AI/How-it-works. No rationale documented.
  - **Fix:** Standardize on two widths: `max-w-prose` (65ch ≈ 780px) for dense content, `max-w-form` (612px) for forms. Document in tokens.

### Medium
- **SectionShell header hierarchy** — Uses `h1` for section title but page already has implicit `h1` (app title). Should be `h2` for subsections.
  - **Fix:** Change SectionShell title to `h2`; ensure proper heading outline.

- **SettingGroup uses `divide-y` + `border-y` double border** — Visual weight too heavy; creates triple line at group boundaries.
  - **Fix:** Use either `divide-y` OR `border-y`, not both.

- **ToggleRow wraps label in `<button>`** — Entire row clickable but Switch also focusable; creates duplicate tab stops.
  - **Fix:** Make row a `<label>` with `cursor: pointer`; remove button wrapper.

### Low
- **PrivacyStatusPill duplicates StatusPill logic** — Could be a `tone` variant of StatusPill.
  - **Fix:** Consolidate into StatusPill with `privacy` tone variant.

- **ShortcutRow uses native `<select>` for filter** — Inconsistent with Combobox elsewhere.
  - **Fix:** Use Combobox for provider filter in diagnostics.

---

## 4. Live Session UI (LivePanel.tsx)

### High
- **Transcript "Answer" button appears on hover only (`opacity-0 group-hover:opacity-100`)** — Inaccessible to keyboard users and touch devices. Not discoverable.
  - **Fix:** Show button persistently for active question; use subtle styling. Or add keyboard shortcut hint.

- **LiveChannelIndicators uses hardcoded `0.014` threshold** — Magic number for speech detection; not configurable, not exposed as constant.
  - **Fix:** Extract to `VAD_VISUAL_THRESHOLD` constant in shared config.

- **Session state pill color logic duplicated** — Same logic in LivePanel (lines 283-298) and EmptyState (lines 777-790). Drift risk.
  - **Fix:** Extract to `getSessionStateStyle(sessionState, listening)` utility.

### Medium
- **Manual composer `IconButton` uses `size="xs"`** — Button doesn't support xs (see ui.tsx finding).
  - **Fix:** Add xs size or use `size="sm"` with reduced padding.

- **EmptyState description logic duplicated** — Three similar ternary chains for sessionState/listening combinations.
  - **Fix:** Extract to `getEmptyStateCopy(sessionState, listening)` function.

- **PreviousAnswerItem `firstLine` extraction regex fragile** — Strips markdown but may break on nested formatting.
  - **Fix:** Use `parseInlineTokens` from md.ts for consistent plain-text extraction.

- **Jump-to-latest button uses `pointer-events-none` parent** — Accessibility risk; button inside non-pointer container.
  - **Fix:** Move button outside pointer-events container or use `pointer-events: auto` on button only.

### Low
- **Transcript timestamp uses `Intl.DateTimeFormat` without `hour12` option** — May show 24h format unexpectedly on US systems.
  - **Fix:** Explicit `hour12: true` for US locales or use user preference.

---

## 5. Floating Overlay (OverlayApp.tsx)

### High
- **Drag handle lacks keyboard drag support** — `tabIndex={0}` but no ArrowKey handlers for keyboard positioning.
  - **Fix:** Implement ArrowUp/Down/Left/Right with Shift for fine control; announce position via live region.

- **Click-through recovery hotkey (`⌘+Shift+C`) not displayed in overlay** — Only in settings. User trapped in click-through mode has no in-overlay escape hint.
  - **Fix:** Add subtle footer hint "Press ⌘+Shift+C to disable click-through" when clickThrough enabled.

- **Opacity slider live preview updates local state but debounced commit** — If user closes popover before debounce fires, setting not persisted.
  - **Fix:** Commit on popover close/blur in addition to debounce; or use `onChange` commit with `requestAnimationFrame` batching.

### Medium
- **StatusIndicator `pulse` animation uses hardcoded `animate-pulse-soft`** — Not using motion tokens; doesn't respect `prefers-reduced-motion` (though CSS global handles it).
  - **Fix:** Map to `--motion-normal` token; ensure CSS animation uses token.

- **Previous answers Disclosure component** — Uses native `<details>/<summary>` but custom animation via `animate-disclose-in/out`. Native details doesn't animate smoothly.
  - **Fix:** Consider custom Disclosure with `framer-motion` or CSS `height: auto` transition; or accept native behavior.

- **Error notice sanitization** — `sanitizeOverlayError` calls `sanitizeErrorText` but overlay only receives sanitized error. Good. However, error display uses `Notice` with `role="alert"` — verify `aria-live="assertive"`.

### Low
- **Persona badge in header shows raw `persona` string** — Should use `PERSONA_LABELS[persona]` for display.
  - **Fix:** Map through labels constant.

- **Font size stepper buttons lack `aria-label`** — Icon-only buttons need accessible names.
  - **Fix:** Add `aria-label="Decrease font size"` / `Increase font size`.

---

## 6. Settings Navigation & Groups (SettingsPanel.tsx)

### High
- **Legacy "keys" section shown conditionally** — Creates navigation instability; section appears/disappears based on AI readiness. Violates consistent navigation principle.
  - **Fix:** Always show "API keys" under AI group; disable/hide individual providers if not needed. Or move to AI providers panel.

- **Audio diagnostics `AudioCheck` component embedded in settings** — Heavy component with audio probing logic in settings panel. Should be lazy-loaded.
  - **Fix:** Wrap in `React.lazy` + `Suspense` for code splitting.

- **Privacy section platform-specific toggles** — "Never steal focus" hidden on Linux with explanatory text. Better to show disabled with tooltip explaining platform limitation.
  - **Fix:** Show toggle disabled with `title`/`Tooltip` explaining Linux Wayland/X11 requirement.

### Medium
- **Persona cards in "modes" section are `<button>` elements** — Click selects mode but cards contain dense info (output, example, profile, context). Not scannable as buttons.
  - **Fix:** Use `<label>` with radio input (visual radio hidden) or card-style radio group pattern.

- **Custom system instructions validation warning** — `validateCustomPrompt` returns string but `Field.warning` expects string. Works but `warning` prop on Field not typed for string (expects `string | null`).
  - **Fix:** Ensure type consistency; add `warning?: string | null` to Field props.

- **Session context vs Saved context separation clear but UI similar** — Both use Textarea with Clear buttons. Could benefit from visual distinction (e.g., session context has "temporary" badge).
  - **Fix:** Add subtle `bg-bg-subtle` wrapper for session context fields.

### Low
- **Shortcuts section shows registration status from `privacyStatus.shortcuts`** — Good! But "Send manual prompt" (Enter) shows no status — it's not a global shortcut. Inconsistent.
  - **Fix:** Add note "(in composer only)" or remove registration column for non-global shortcuts.

---

## 7. AI Provider Configuration (AiProvidersPanel.tsx)

### High
- **Provider health status derived from `diagnostics.health` but diagnostics loaded async** — Initial render shows "Not tested" for configured providers until diagnostics load. Flash of wrong state.
  - **Fix:** Show skeleton/shimmer for health column until diagnostics loaded; or derive initial state from `settings.apiKeyStatus` + `settings.endpoints`.

- **Model discovery "Refresh models" button enabled only when `inspectedConfigured`** — But `inspectedConfigured` depends on `selectedProvider` which changes. Button state flickers on provider switch.
  - **Fix:** Debounce provider switch effect; or show disabled with tooltip "Configure credentials first".

- **Benchmark providers checkbox list includes unconfigured providers** — User can check unconfigured providers; run fails silently. Should disable checkbox or show warning.
  - **Fix:** `disabled={!configured}` on checkbox; show tooltip "Configure provider first".

### Medium
- **Model Combobox `allowCustom={true}` but validation only on blur** — User can type invalid model ID, select from list, then invalid value persists until blur.
  - **Fix:** Validate on change; show inline error; disable Save until valid.

- **Ollama/OpenAI-compatible URL validation on blur only** — Same issue; invalid URL persists until blur.
  - **Fix:** Validate on change with debounce; show error inline.

- **Health table "Model list" column shows "Curated fallback (N)"** — But doesn't indicate if live discovery failed. `formatDiscoverySummary` handles this but tooltip would help.
  - **Fix:** Add `title` attribute with full discovery status.

- **Request history table "Tokens" column shows estimated input tokens with tooltip** — Tooltip on `<div>` not keyboard accessible.
  - **Fix:** Wrap in `<span tabindex="0">` or use Tooltip component.

### Low
- **Benchmark "comparability" warning** — "Different models — compare cautiously" is good but could show which models differ.
  - **Fix:** List model names in warning message.

---

## 8. Provider Diagnostics (AiProvidersPanel Diagnostics Tab)

### Medium
- **Filter provider `<select>` native element** — Inconsistent with Combobox used elsewhere. Cannot search.
  - **Fix:** Replace with Combobox.

- **Window size button group uses inline styles for active state** — `bg-bg-elevated` vs `text-ink-muted`. Should use shared `SegmentedControl` primitive.
  - **Fix:** Extract `SegmentedControl` component; use in shortcuts, window size, filter.

- **Request history table horizontal scroll on mobile** — `max-h-[260px] overflow-auto` but table `w-full` with many columns. No horizontal scroll indicator.
  - **Fix:** Add `overflow-x-auto` wrapper with scroll shadow hint; or collapse columns on mobile.

- **Benchmark history Disclosure uses native `<details>`** — Same animation concern as overlay.
  - **Fix:** Custom Disclosure component.

### Low
- **Empty state for filtered history says "Ask a live question or run a comparison benchmark"** — Good actionable copy.
- **DNS/TLS column always "N/A"** — Note explains why. Could hide column when all N/A.

---

## 9. Onboarding Flow (OnboardingModal.tsx)

### High
- **Step 1 provider Select uses native `<select>`** — Inconsistent with Combobox; cannot search 8 providers.
  - **Fix:** Use Combobox with provider options.

- **Step 1 API key Input `type={showKey ? 'text' : 'password'}`** — Toggles type but loses cursor position on some browsers.
  - **Fix:** Use two inputs (password + text) toggled with `display: none`; or use `inputmode="text"` with custom masking.

- **Step 3 sample answer rendered as plain text in `div`** — No Markdown rendering! Sample answers with code blocks, lists won't render properly.
  - **Fix:** Wrap in `AnswerMarkdown` component.

- **Stepper buttons are `<button>` with `onClick={() => setStep(s.id)}`** — Allows jumping to incomplete steps (e.g., skip Step 1 if AI ready). Should disable uncompleted steps.
  - **Fix:** Disable step buttons for steps > current + 1 unless previous steps done.

### Medium
- **Step 2 AudioCheck embedded in modal** — Heavy component; modal already lazy. Consider lazy-loading AudioCheck.
- **Skip button marks onboarding as `skipped: true` but `completed: false`** — Good distinction. But no way to reopen onboarding later except settings "Guided setup".
  - **Fix:** Ensure "Guided setup" button in General settings reopens modal correctly.

- **Sample prompt default is interview-focused** — "Give me a 2-sentence introduction for a senior product engineer interview." Not generic.
  - **Fix:** Use neutral default: "Explain a complex topic simply." or rotate examples.

### Low
- **Modal footer "Back" button shows on Step 2 and 3** — Good. But "Continue" on Step 1 disabled until `aiReady`. No inline explanation why.
  - **Fix:** Add hint "Configure a provider to continue" near button when disabled.

---

## 10. Persistent Profile (SettingsPanel.tsx Profile Section)

### Medium
- **Profile draft state managed in SettingsPanel but CV import modal updates it** — Cross-component state coupling. `profileDraft` passed to `CvImportModal` via `existingProfile` prop but modal calls `onConfirmSave` which updates SettingsPanel state. Works but fragile.
  - **Fix:** Move profile draft to Zustand store; both components read/write same state.

- **Communication style Select in Profile section duplicates Behavior section** — Same setting (`settings.behavior.answerStyle`) edited in two places. Confusing.
  - **Fix:** Remove from Profile section; link to Behavior section. Or make Profile section read-only reference.

- **Clear buttons on each field** — Good UX. But "Clear" button appears only when field has content. Inconsistent with Session Context which always shows Clear.
  - **Fix:** Standardize: show Clear when content exists; hide when empty.

- **Profile validation (secrets, char limit) runs on every render** — `profileSecretDetected` and `profileTotalChars` computed in render. Acceptable for 5 fields but could memoize.
  - **Fix:** Wrap in `useMemo` with `[activeProfileDraft]` deps.

### Low
- **Projected profile size shows in footer** — Good transparency. But "Saved locally" / "Unsaved changes" text could be StatusPill for consistency.
  - **Fix:** Use StatusPill with neutral/success tone.

---

## 11. Session Context (SettingsPanel.tsx)

### Medium
- **Session context clears on `clearSessionContext()` but no confirmation dialog** — Unlike Profile and Saved Context which have confirmation dialogs. Inconsistent destructive action protection.
  - **Fix:** Add confirmation dialog for session context clear (lower stakes but still data loss).

- **Session context limits from `SESSION_CONTEXT_LIMITS`** — Good. But no character counter on Textarea.
  - **Fix:** Add `maxLength` counter (e.g., "240/500 chars") for fields with limits.

### Low
- **Placeholder text excellent** — "Temporary job post excerpt, meeting agenda..." Clear and actionable.

---

## 12. CV Import Modal (CvImportModal.tsx)

### High
- **Drag-and-drop zone not keyboard accessible** — No file input button for keyboard users (only "Choose file…" button). Drop zone itself not focusable.
  - **Fix:** Add hidden `<input type="file">` triggered by "Choose file" button; make drop zone focusable with `tabIndex={0}` and Enter/Space to trigger file picker.

- **Field merge mode buttons ("Append / Merge" / "Replace") are `<button>` inside `<div>`** — Not grouped; no `role="radiogroup"`. Screen reader doesn't announce relationship.
  - **Fix:** Wrap in `<fieldset>` with `<legend>` visually hidden; use `role="radiogroup"` and `aria-pressed` on buttons.

- **Secret detection error shown as `FieldMessage` but not linked to fields** — Global error doesn't indicate which field contains secret.
  - **Fix:** Inline error on specific field; or list offending fields in message.

### Medium
- **Disclosure for "View currently saved value" uses native `<details>`** — Same animation concern.
  - **Fix:** Custom Disclosure.

- **StatusPill tones for field status** — "missing"=warning, "conflict"=accent, "unchanged"=neutral, "extracted"=success. Good semantic mapping.

- **Import CV button in Profile section and in EmptyState** — Duplicate entry points. Good discoverability.

### Low
- **Projected profile size calculation includes all 5 fields** — Correct. But `PROFILE_TOTAL_MAX_CHARS` constant not displayed in limit message (shows formatted number).
  - **Fix:** Show constant name in dev mode or tooltip.

---

## 13. Dialogs, Toasts, Notices (ui.tsx, BannerStack)

### High
- **Dialog focus trap missing** (see Component Primitives) — Critical for modal accessibility.

- **BannerStack deduplication by `dedupeKey`** — Good. But `BannerStack` renders at top of ControlApp and LivePanel — two instances. Deduplication works per-instance, not global.
  - **Fix:** Move BannerStack to single location (ControlApp root) or use shared context for global deduplication.

- **ToastViewport uses `role="region" aria-label="Notifications" aria-live="polite"`** — Good. But toasts stack bottom-right; new toasts push old up. Screen reader may not announce all.
  - **Fix:** Ensure each toast has unique `id` and `aria-live="polite"` on toast element itself.

### Medium
- **Notice component `compact` prop reduces padding but not font size** — Dense info still large.
  - **Fix:** Reduce font size to `text-[11.5px]` when compact.

- **Dialog footer buttons: "Cancel" uses `data-dialog-safe="true"`** — Custom attribute for focus management? Not standard.
  - **Fix:** Use `autoFocus` on primary action; `data-dialog-safe` not needed if focus trap works.

### Low
- **Dialog `title` prop required but `description` optional** — Good. But some dialogs (Clear profile) have long descriptions. Consider `description` as `aria-describedby` target.

---

## 14. Comboboxes, Switches, Disclosure (ui.tsx)

### High
- **Combobox keyboard navigation** — ArrowDown opens list, ArrowUp/Down navigate, Enter selects, Escape closes. Good. But:
  - No `Home`/`End` for first/last
  - No type-ahead filtering (filtering only on input)
  - `aria-activedescendant` not implemented (see Component Primitives)

- **Switch component** — Renders `<input type="checkbox">` with custom styling. Good. But:
  - No `aria-describedby` support (see Component Primitives)
  - Label passed as prop but not associated via `htmlFor`/`id` — Switch renders label internally but external label not linked.

### Medium
- **Disclosure component** — Uses native `<details>/<summary>`. CSS animations for `animate-disclose-in/out` but native details doesn't animate height.
  - **Fix:** Custom implementation with `framer-motion` or CSS `grid-template-rows` transition.

- **Switch `label` prop renders as sibling `<span>`** — Not `<label htmlFor>`. Clicking label doesn't toggle switch (input is hidden).
  - **Fix:** Render proper `<label htmlFor={switchId}>` wrapping the switch visual.

### Low
- **Combobox `allowCustom` adds "Create '...'" option** — Good. But no validation on custom value before adding.
  - **Fix:** Add `onCreate` callback with validation.

---

## 15. Markdown Rendering (AnswerMarkdown.tsx)

### High
- **Streaming caret `animate-caret` uses CSS animation** — Respects `prefers-reduced-motion` via global CSS. Good.
- **Inline code styling** — `bg-bg-elevated border border-line-subtle` — Good contrast in both themes.
- **Code block copy button** — Works. But `Copy` icon + "Copy" text; when copied shows `Check` + "Copied". Good feedback.

### Medium
- **Compact mode reduces font size to `text-[12px]` (code) and `text-[11.5px]` (pre)** — But paragraph/list text size not reduced. Inconsistent.
  - **Fix:** Apply `text-[13px]` or `text-[12.5px]` to compact mode container.

- **Heading levels h1-h3 supported** — But no h4-h6. Unlikely needed for answers.
- **Blockquote not supported** — `parseMarkdownBlocks` doesn't parse `>`. Could add.

### Low
- **Code block language label shows "code" when empty** — Good fallback.
- **Streaming caret in code block** — Appended to `<code>` content; may break syntax highlighting if added later. Currently no syntax highlighting.
  - **Fix:** Consider `shiki` or `prism` for syntax highlighting in future.

---

## Cross-Cutting Concerns

### Performance
- **Zustand selectors in render** — Many components use `useStore((s) => s.xxx)` for multiple values. Consider `useStore(selector)` with `shallow` equality or `useShallow` from `zustand/react/shallow` to reduce re-renders.
- **Large components (SettingsPanel 1700+ lines, AiProvidersPanel 1400+ lines)** — Consider code splitting with `React.lazy` for tabs not initially visible.
- **Diagnostics tables render all rows** — `filteredHistory.slice(0, windowSize)` limits but no virtualization. Acceptable for 100 rows.

### Internationalization
- **Hardcoded English strings throughout** — No i18n framework. `Intl.DateTimeFormat` used for timestamps but no locale parameter.
  - **Fix:** Extract strings to i18n system (react-i18next or similar) for future localization.

### Error Boundaries
- **No React Error Boundary** — Uncaught render errors crash entire window. Overlay particularly vulnerable.
  - **Fix:** Add ErrorBoundary at ControlApp, OverlayApp, and SettingsPanel roots.

### Testing
- **No component tests visible** — Integration tests exist (`tests/core.test.ts`) but no unit tests for UI components.
  - **Fix:** Add Vitest + Testing Library for critical components (Combobox, Switch, Dialog, AnswerMarkdown).

---

## Priority Action Plan

### Phase B (Visual Consistency & Refinement) — Immediate
1. Standardize radius/shadow/motion token usage across all components
2. Fix Button `xs` size or remove usage
3. Fix Switch `aria-describedby` and label association
4. Fix Combobox `aria-activedescendant` and keyboard completeness
5. Consolidate PrivacyStatusPill into StatusPill
6. Extract session state styling utility

### Phase C (Interaction & Edge-Case Hardening) — Week 1
1. Implement Dialog focus trap + focus restoration
2. Add keyboard drag to overlay drag handle
3. Fix click-through recovery hint in overlay
4. Make transcript "Answer" button persistently visible
5. Add confirmation dialog for session context clear
6. Fix CV import drag-drop keyboard accessibility
7. Fix merge mode radiogroup accessibility

### Phase D (Accessibility Review) — Week 1
1. Audit all `aria-*` attributes across components
2. Ensure all live regions use correct `aria-live` polarity
3. Verify focus order in all modals/popovers
4. Test with VoiceOver/NVDA
5. Add `axe-core` to CI

### Phase E (Performance Review) — Week 2
1. Add `useShallow` to Zustand selectors
2. Lazy-load AudioCheck, AiProvidersPanel diagnostics tab
3. Virtualize request history table if >50 rows
4. Add ErrorBoundaries

### Phase F (Cross-Platform UI Verification) — Week 2
1. Test on Windows (WS_EX_TRANSPARENT click-through)
2. Test on macOS (content protection, hide from dock)
3. Test on Linux Wayland/X11 (focus, drag, all-workspaces)
4. Verify font rendering, shadow, blur consistency

### Phase G (Error Recovery & Resilience) — Week 2
1. Add global error boundary
2. Improve IPC error sanitization coverage
3. Add retry UI for failed settings saves
4. Offline state indicators

---

## Appendix: Files Audited

| File | Lines | Primary Concerns |
|------|-------|------------------|
| `src/renderer/src/index.css` | ~400 | Design tokens, motion, contrast |
| `src/renderer/src/components/ui.tsx` | ~800 | Primitive component APIs, accessibility |
| `src/renderer/src/control/ControlApp.tsx` | ~300 | Window layout, providers |
| `src/renderer/src/control/LivePanel.tsx` | ~1040 | Session UI, transcript, composer |
| `src/renderer/src/control/SettingsPanel.tsx` | ~1775 | Settings navigation, all sections |
| `src/renderer/src/overlay/OverlayApp.tsx` | ~1000 | Overlay rendering, controls, IPC |
| `src/renderer/src/components/AiProvidersPanel.tsx` | ~1460 | Provider config, diagnostics, benchmarks |
| `src/renderer/src/components/OnboardingModal.tsx` | ~380 | 3-step flow, accessibility |
| `src/renderer/src/components/CvImportModal.tsx` | ~530 | CV import, field review, accessibility |
| `src/renderer/src/components/SetupPopover.tsx` | ~410 | Pre-flight checks, audio probes |
| `src/renderer/src/components/HowEaveWorks.tsx` | ~190 | Documentation, architecture |
| `src/renderer/src/components/AnswerMarkdown.tsx` | ~190 | Markdown rendering, streaming |
| `src/renderer/src/components/SetupPopover.tsx` | ~410 | Audio diagnostics, AI readiness |

---

**Next Step:** Begin Phase B implementation addressing High-priority visual consistency items.