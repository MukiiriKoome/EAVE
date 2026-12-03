# Eave Design System Implementation — Stage 2A: Foundations

**Status**: Design Specification (awaiting stable repository)  
**Scope**: Design tokens, component accessibility, Dialog focus restoration, Switch semantics, Combobox, Disclosure, Toast  
**Prerequisite**: Repository must be clean (no uncommitted changes, no active Phase 6+ work)

---

## 1. Design Token Rationalisation

### 1.1 Current State (`src/renderer/src/index.css`)

| Category | Current Count | Target | Rationale |
|----------|---------------|--------|-----------|
| Radii | 5 (`sm`→`2xl`) | 3 (`sm=6`, `md=10`, `lg=16`) | *Kanso* — eliminate redundant steps |
| Shadows | 5 distinct | 2 (`surface`, `float`) | Unify elevation language |
| Motion | 2 durations | 3 (`instant=80ms`, `fast=120ms`, `base=180ms`) | Add micro-feedback tier |
| Accent variants | 6 lavender tokens | 3 (`base`, `soft=10%`, `border`) | Reduce decision fatigue |
| Z-index | Implicit | Explicit scale (5 levels) | Prevent stacking bugs |

### 1.2 Token Changes (CSS-only — no TypeScript duplication)

```css
/* radii — collapse to 3 */
--radius-sm: 6px;
--radius-md: 10px;
--radius-lg: 16px;
/* remove --radius-xl, --radius-2xl */

/* shadows — collapse to 2 */
--shadow-surface: 0 2px 8px rgba(0,0,0,0.15), 0 0 0 1px rgba(255,255,255,0.05);
--shadow-float: 0 12px 32px rgba(0,0,0,0.35), 0 0 0 1px rgba(255,255,255,0.08);

/* motion — add instant tier */
--motion-instant: 80ms;
--motion-fast: 120ms;
--motion-base: 180ms;
/* keep --motion-ease */

/* accent — reduce to 3 */
--accent: #8b7cf6;
--accent-soft: rgba(139, 124, 246, 0.10);
--accent-border: rgba(139, 124, 246, 0.35);
/* remove --accent-hover, --accent-fg, --accent-tint, --accent-text -- migrate to semantic usage */

/* z-index — explicit scale */
--z-base: 0;
--z-dropdown: 100;
--z-popover: 200;
--z-modal: 300;
--z-toast: 400;
--z-overlay: 500;

/* prefers-contrast: more — add overrides */
@media (prefers-contrast: more) {
  :root, [data-theme="dark"] {
    --border-subtle: rgba(255,255,255,0.18);
    --border-default: rgba(255,255,255,0.35);
    --text-muted: #9aa0b0;
    --focus-ring: rgba(139,124,246,0.85);
  }
  [data-theme="light"] {
    --border-subtle: rgba(20,22,40,0.18);
    --border-default: rgba(20,22,40,0.35);
    --text-muted: #5a5f72;
    --focus-ring: rgba(107,92,224,0.75);
  }
}
```

### 1.3 Migration Notes

- **No TypeScript token file** — CSS custom properties remain single source of truth
- **JS access** only via `getComputedStyle(el).getPropertyValue('--token')` where genuinely needed (e.g., `OverlayApp` opacity calculation)
- **Component updates**: All `ui.tsx` components must migrate from hard-coded Tailwind classes to token-driven classes where tokens exist

---

## 2. Component Accessibility Fixes

### 2.1 Dialog — Focus Restoration (`ui.tsx`)

**Current**: No focus restoration on close

**Fix**:
```tsx
// Dialog.tsx
function Dialog({ open, onClose, children, ... }: DialogProps) {
  const triggerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      triggerRef.current = document.activeElement as HTMLElement;
      contentRef.current?.focus();
      // Trap focus
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Tab') trapFocus(e, contentRef.current!);
      };
      document.addEventListener('keydown', handleKeyDown);
      return () => document.removeEventListener('keydown', handleKeyDown);
    } else if (triggerRef.current) {
      triggerRef.current.focus(); // Restore
      triggerRef.current = null;
    }
  }, [open]);

  // ... render with ref={contentRef} tabIndex=-1
}
```

**Verification**: Open any dialog (Onboarding, Reset, Disconnect), press `Esc` or click Cancel → focus returns to trigger button.

### 2.2 Switch — ARIA Semantics (`ui.tsx`)

**Current**: Custom SVG, no `role="switch"`

**Fix**:
```tsx
// Switch.tsx
<label className="inline-flex items-center gap-2 cursor-pointer">
  <span
    role="switch"
    aria-checked={checked}
    aria-disabled={disabled}
    tabIndex={disabled ? -1 : 0}
    onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!checked); } }}
    className={...}
  >
    {/* SVG track/thumb */}
  </span>
  {label && <span className="text-[13px] text-ink-primary">{label}</span>}
</label>
```

**Verification**: VoiceOver/NVDA announces "switch, on/off"; `Space`/`Enter` toggles.

### 2.3 Toast / BannerStack — Accessible Notifications (`ui.tsx`)

**Current**: `BannerStack` renders toasts but lacks `role="status"`, `aria-live`

**Fix**:
```tsx
// Toast.tsx (rename from BannerStack)
function ToastViewport({ className }: { className?: string }) {
  const toasts = useStore(s => s.toasts);
  return (
    <div className={cn('fixed bottom-4 right-4 z-[var(--z-toast)] flex flex-col gap-2', className)} role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map(t => (
        <Toast key={t.id} toast={t} />
      ))}
    </div>
  );
}

function Toast({ toast }: { toast: ToastItem }) {
  return (
    <div role="status" aria-live={toast.tone === 'error' ? 'assertive' : 'polite'} className={cn('animate-popover rounded-xl border px-3.5 py-2.5 shadow-toast flex items-start gap-2.5', toneClasses[toast.tone])}>
      <Icon /> {/* tone-appropriate */}
      <div className="flex-1 min-w-0">
        {toast.title && <div className="font-medium text-ink-primary">{toast.title}</div>}
        <div className="text-[12.5px] text-ink-secondary">{toast.message}</div>
      </div>
      {toast.action && <Button variant="ghost" size="sm" onClick={toast.action.onClick}>{toast.action.label}</Button>}
      <IconButton size="xs" variant="ghost" onClick={() => feedback.dismissToast(toast.id)}><X size={12} /></IconButton>
    </div>
  );
}
```

**Migration**: Replace all `BannerStack` imports with `ToastViewport`; update `feedbackService` to use new toast API.

### 2.4 Select → Combobox Migration Strategy

**Do not replace all `<select>`** — only where search/manual-entry needed (model selector, provider picker).

**Native `<select>` remains** for: theme picker, persona/mode picker, answer style, STT provider (small fixed lists).

---

## 3. Combobox Component (`src/renderer/src/components/Combobox.tsx`)

### 3.1 Justification

Required for:
- **Model selection** (AiProvidersPanel): 10-50 discovered models + manual entry
- **Provider picker** (Add Provider flow): 7 providers with descriptions

### 3.2 API

```tsx
interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

interface ComboboxProps {
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  allowCustom?: boolean;           // default true
  placeholder?: string;
  loading?: boolean;
  error?: string;
  disabled?: boolean;
  ariaLabel: string;
  emptyMessage?: string;
  loadingMessage?: string;
}
```

### 3.3 Behaviour

| Interaction | Action |
|-------------|--------|
| Click input | Open popover, focus input |
| Type | Filter options (client-side, debounced 100ms) |
| `↑`/`↓` | Navigate highlighted option |
| `Enter` | Select highlighted or commit custom value |
| `Escape` | Close, revert to previous value |
| `Tab` | Close, commit if valid |
| Click outside | Close, commit if valid |
| Clear button (×) | Clear value, keep open |

### 3.4 Accessibility

- `role="combobox"` on input
- `aria-expanded`, `aria-controls`, `aria-activedescendant`
- Popover: `role="listbox"`, options `role="option"`
- Announce result count on filter change (`aria-live="polite"`)
- `aria-autocomplete="both"`

### 3.5 Implementation Notes

- Reuse `Popover` from `ui.tsx` (already has portal, focus trap, animation)
- No new dependencies
- Dark/light via CSS tokens
- `prefers-reduced-motion` respected via `--motion-fast`

---

## 4. Disclosure Component (`src/renderer/src/components/Disclosure.tsx`)

### 4.1 Justification

Repeated pattern in:
- SettingsPanel: Advanced VAD details (`<details>`)
- SettingsPanel: Privacy section groups
- AiProvidersPanel: Diagnostics sections
- OnboardingModal: Step content

### 4.2 API

```tsx
interface DisclosureProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}
```

### 4.3 Behaviour

- `<summary>` is focusable button (`role="button"`, `aria-expanded`)
- `Enter`/`Space` toggles
- Content animates with `--motion-fast` (`max-height` transition)
- `prefers-reduced-motion`: instant toggle
- No icon rotation — use `ChevronRight` → `ChevronDown` via CSS

### 4.4 Styling

```tsx
<details className="group rounded-xl border border-line-subtle bg-bg-surface overflow-hidden">
  <summary className="flex items-center justify-between px-4 py-3 list-none cursor-pointer">
    {summary}
    <ChevronRight size={15} className="transition-transform group-open:rotate-90 text-ink-muted" />
  </summary>
  <div className="border-t border-line-subtle px-4 py-3 animate-disclosure">
    {children}
  </div>
</details>
```

```css
@keyframes disclose-in { from { opacity: 0; max-height: 0; } to { opacity: 1; max-height: 500px; } }
@keyframes disclose-out { from { opacity: 1; max-height: 500px; } to { opacity: 0; max-height: 0; } }
.animate-disclosure { animation: disclose-in var(--motion-fast) var(--motion-ease); }
details:not([open]) .animate-disclosure { animation: disclose-out var(--motion-fast) var(--motion-ease); }
@media (prefers-reduced-motion: reduce) { .animate-disclosure { animation: none; } }
```

---

## 5. Implementation Order (Stage 2A)

| Step | Task | Files | Est. |
|------|------|-------|------|
| 1 | Rationalise CSS tokens | `index.css` | 2h |
| 2 | Dialog focus restoration | `ui.tsx` (Dialog) | 2h |
| 3 | Switch ARIA semantics | `ui.tsx` (Switch) | 1h |
| 4 | Toast replacement | `ui.tsx` (Toast, ToastViewport), `feedbackService.ts` | 4h |
| 5 | Combobox component | New `Combobox.tsx`, export from `ui.tsx` | 6h |
| 6 | Disclosure component | New `Disclosure.tsx`, export from `ui.tsx` | 3h |
| 7 | Migrate SettingsPanel advanced sections to Disclosure | `SettingsPanel.tsx` | 2h |
| 8 | Migrate AiProvidersPanel model selector to Combobox | `AiProvidersPanel.tsx` | 3h |
| 9 | Run verification suite | `typecheck`, `lint`, `test`, `build`, `git diff --check` | 1h |

**Total**: ~24h

---

## 6. Verification Checklist

### Automated
- [ ] `npm run typecheck` — zero errors
- [ ] `npm run lint` — zero errors
- [ ] `npm test` — all 46+ tests pass
- [ ] `npm run build` — production build succeeds
- [ ] `git diff --check` — no whitespace issues

### Manual GUI (Dark + Light themes)
- [ ] Dialog: focus restores to trigger on close (Esc, Cancel, backdrop click)
- [ ] Switch: VoiceOver/NVDA announces state; Space/Enter toggles
- [ ] Toast: appears, announces, auto-dismisses (success 4s, error 8s), action works
- [ ] Combobox: filter, keyboard nav, custom entry, escape revert, clear button
- [ ] Disclosure: open/close animation, reduced-motion instant, keyboard toggle
- [ ] SettingsPanel: VAD details, Privacy groups use Disclosure
- [ ] AiProvidersPanel: model selector uses Combobox, discovered + manual work
- [ ] Small window (800×600): no horizontal overflow, popovers reposition
- [ ] `prefers-reduced-motion`: all animations disabled

### Accessibility
- [ ] WCAG 2.2 AA contrast verified (dark/light)
- [ ] `prefers-contrast: more` borders/tokens visible
- [ ] Keyboard-only navigation works everywhere
- [ ] No focus traps leak

---

## 7. Files to Modify / Create

| File | Action |
|------|--------|
| `src/renderer/src/index.css` | Token rationalisation + prefers-contrast |
| `src/renderer/src/components/ui.tsx` | Dialog, Switch, Toast, ToastViewport, exports |
| `src/renderer/src/lib/feedbackService.ts` | Toast API migration |
| `src/renderer/src/components/Combobox.tsx` | **New** |
| `src/renderer/src/components/Disclosure.tsx` | **New** |
| `src/renderer/src/control/SettingsPanel.tsx` | Disclosure migration |
| `src/renderer/src/components/AiProvidersPanel.tsx` | Combobox migration |

---

## 8. Dependencies

**No new npm dependencies**. All components use existing:
- React 18 hooks
- `Popover` from `ui.tsx` (portal, focus trap)
- `FOCUS_RING` token
- Lucide icons (already imported)

---

## 9. Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Combobox accessibility regression | Implement per WAI-ARIA Authoring Practices 1.2; test with VoiceOver + NVDA |
| Toast migration breaks existing callers | Keep `BannerStack` as deprecated alias during transition; migrate callers one-by-one |
| Token changes break unstyled components | Grep for hard-coded color/radius/shadow values; migrate before token removal |
| Dialog focus restoration conflicts with overlay | Overlay uses separate window — no shared DOM; test independently |

---

## 10. Definition of Done (Stage 2A)

- All verification checklist items pass
- No console errors in dev tools
- No TypeScript/ESLint errors
- All existing tests pass + new component tests added
- Manual GUI verification recorded (screenshots or video)
- `docs/research/eave-design-system-implementation.md` updated with actual results

---

*This specification is ready for implementation once the repository is stable (no uncommitted changes, no active concurrent work).*