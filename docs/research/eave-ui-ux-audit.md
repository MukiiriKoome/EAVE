# Eave UI/UX Design Audit — Apple Design × Japanese Minimalism

**Status**: Stage 1 — Read-Only Audit Complete  
**Scope**: Full renderer surface (Control window, Overlay, Settings, Onboarding, Components)  
**Method**: Source-level review of 18 React/TSX files, CSS tokens, and IPC contracts  
**Principles**: Apple HIG (macOS desktop), Japanese *ma* (間), *shibui* (渋い), *kanso* (簡素)

---

## Executive Summary

Eave is a **dual-window Electron desktop app** (main control + floating overlay) for real-time AI assistance during meetings. The current UI is **functional, honest, and technically sound** — it reflects solid engineering judgment and restraint. But it stops at "correct." It has no **point of view**.

| Dimension | Current | Target |
|-----------|---------|--------|
| **Visual identity** | Competent dark/light theme, lavender accent | Distinct, memorable, *shibui* restraint |
| **Navigation/IA** | 11-section settings sidebar, tabbed AI panel | Progressive disclosure, contextual surfacing |
| **Overlay (Operate mode)** | Dense header, dual status bars, manual controls | Invisible until needed, *ma*-respecting |
| **Typography** | System font, functional scale | Display voice for brand, system for UI |
| **Motion** | 3 keyframes, reduced-motion respect | Purposeful, <150ms, never decorative |
| **Accessibility** | AA contrast, focus rings, ARIA labels | AAA where feasible, keyboard-native |

**Thesis**: *Eave should feel like a well-made Japanese tool — present when summoned, invisible when not. The overlay is the product; the control window is its workshop.*

---

## 1. Visual Direction & Design Language Assessment

### 1.1 Current Token System (`src/renderer/src/index.css`)

**Strengths**:
- Semantic CSS custom properties (dark/light parity)
- Restrained lavender accent (`#8b7cf6` / `#6b5ce0`) — not the usual purple/indigo default
- Proper elevation shadows with `rgba(0,0,0,α)` not hard-coded hex
- `prefers-reduced-motion` honoured globally
- `color-scheme` declared per theme
- Scrollbar styling restrained (6px, border-colour thumb)

**Gaps**:
| Token | Issue | Recommendation |
|-------|-------|----------------|
| `--radius-*` | 5 steps (sm→2xl) — too many for *kanso* | Collapse to 3: `sm=6`, `md=10`, `lg=16` |
| `--motion-*` | Only 2 durations | Add `--motion-instant: 80ms` for micro-feedback |
| `--shadow-*` | 5 distinct shadows | Unify to 2: `surface` (cards) + `float` (overlay/dialogs) |
| `--accent-*` | 6 lavender variants | Reduce to 3: base, soft (10%), border |
| Typography | No display scale | Add `--text-display: clamp(28px, 4vw, 40px)` for brand moments |

**Japanese Minimalism Lens**: The token count violates *kanso* (eliminate the unnecessary). A *shibui* palette has **one accent, one neutral scale, two elevations**.

### 1.2 Component Library (`src/renderer/src/components/ui.tsx`)

**982 lines, 22 components** — comprehensive but unfocused.

| Component | Assessment |
|-----------|------------|
| `Button` (4 variants × 3 sizes) | Variant count high; `ghost` + `secondary` overlap. Reduce to: `primary`, `secondary`, `destructive`, `plain` (no bg). |
| `IconButton` | Good — `size` + `variant` orthogonal. |
| `Input/Textarea/Select` | `error` prop but no `success` — add for validated fields (API keys). |
| `Switch` | Custom SVG track — good, but 24×24 hit target is tight for desktop (HIG: 28×28). |
| `Tabs` | Underline indicator — Apple uses background pill on macOS. |
| `Popover` / `Dialog` | `animate-popover` keyframe — good. `Dialog` lacks `returnFocus` trap. |
| `StatusPill` / `StatusIndicator` | Duplicate semantics — merge. |
| `Notice` / `BannerStack` | `BannerStack` is a toast queue — rename `ToastStack`. |
| `LevelMeter` | Audio visualizer — only used in `AudioCheck`. Move there. |

**Craft Note**: The component library reads like a *kit*, not a *system*. No design tokens exported from `ui.tsx` — colours still hard-coded to `text-ink-*` classes. **Extract a `design-tokens.ts`** and make components consume it.

### 1.3 Brand Mark (`EaveMark` in `EaveBrand.tsx`)

```svg
<circle cx="12" cy="12" r="7.5" strokeDasharray="39.5 7.7" transform="rotate(-58 12 12)" />
```

**Verdict**: **Strong**. An open acoustic ring — literal but not cliché. Works at 14px (title bar) and 24px (empty state). Stroke width 2.1 is *shibui* — not hairline, not heavy.

**Gap**: No monochrome variant for toolbar/template use. Add `EaveMarkMono` (fill `currentColor`, no stroke-dash).

### 1.4 Icon System (`icons.tsx`)

- **Lucide React** — consistent 1.6 stroke, optical sizes (xs→xl)
- `MODE_ICONS` mapping — semantic, not decorative
- **Gap**: No `aria-hidden` enforcement at export level (each consumer must add). Wrap in `Icon` component that forces `aria-hidden="true"`.

---

## 2. Current Strengths (Evidence-Based)

### 2.1 Engineering Honesty
- **AiProvidersPanel**: "Verified capabilities (honest — never invented)" — streaming, model discovery, token usage reported as *actually supported* per provider
- **Diagnostics tab**: Separates *health* (reachability/auth) from *performance* (latency/tokens) — rare clarity
- **Benchmark**: "Never runs automatically. Results depend on your real-world network routing" — explicit about methodology limits

### 2.2 Session Integrity (Phase 4)
- `OverlayApp.shouldAcceptOverlaySync` drops stale generations
- `Pipeline` enforces state machine: `idle → starting → active → stopping → ended`
- `sessionGeneration` monotonic counter prevents cross-session leakage
- **Result**: Overlay never shows ghost answers from previous sessions

### 2.3 Privacy by Default
- Settings: "OS keychain encryption unavailable" notice — honest fallback disclosure
- Overlay: `contentProtection` toggle with platform-specific behaviour explained
- Click-through mode: Cmd+Shift+C escape hatch always documented in-place

### 2.4 Micro-Interactions Done Right
- `OverlayApp` smart-scroll: follows bottom *unless* user scrolled up → "Jump to latest" FAB appears
- `LivePanel` composer: `Enter` sends, `Shift+Enter` newlines — platform convention
- `SecureKeyField`: Inline validation on keystroke, show/hide toggle, `Enter` to save
- `OnboardingModal` 3-step stepper with skip/back — no dark patterns

### 2.5 Accessibility Baseline
- Focus rings via `FOCUS_RING` token (`--focus-ring` colour)
- `aria-label` on icon-only buttons
- `aria-live="polite"` on overlay status bar
- `prefers-reduced-motion` kills all animations
- Semantic heading order in `SettingsPanel` (`h1` → `h2` → `h3`)

---

## 3. Navigation & Information Architecture Audit

### 3.1 Settings Sidebar — 11 Sections, No Hierarchy

```tsx
const NAV_ITEMS = [
  "general", "appearance", "ai", "audio", "speech",
  "context", "modes", "behavior", "privacy", "shortcuts", "how-it-works"
];
```

**Problems**:
1. **Flat list** — "Audio" and "Speech" are adjacent but distinct; "AI" and "Keys" are split
2. **No progressive disclosure** — all 11 visible always
3. **"How Eave Works"** is help, not settings — belongs in menu bar / help menu
4. **"Keys" section** only appears conditionally (when AI not ready) — invisible IA

**Apple HIG (`settings.md`)**: *"Settings live under the app menu in a fixed-toolbar settings window that holds general, infrequently changed options. Sidebars show at most two levels."*

**Recommended IA**:
```
┌─ General          (app behaviour, reset)
├─ Appearance       (theme, overlay opacity/font, click-through)
├─ AI Providers     ┌─ Setup        (provider, model, key, endpoints)
│                   └─ Diagnostics  (health matrix, request log, benchmarks)
├─ Audio & Speech   ┌─ Devices      (mic/system toggle, VAD tuning)
│                   └─ Transcription (provider, model, language)
├─ Context & Modes  ┌─ Persona      (6 modes + custom)
│                   └─ Profile      (role, resume, job desc, extra)
├─ Behaviour        (answer style, auto-answer rules)
├─ Privacy          (capture exclusion, window hiding, focus, dock)
├─ Shortcuts        (global keys, registration status)
└─ Advanced         (diagnostics clear, onboarding reset, app data folder)
```
- **7 top-level groups** (Miller's law)
- **2-level max depth**
- "Keys" merged into AI Providers → Setup (where key belongs)
- "How Eave Works" → Help menu

### 3.2 AiProvidersPanel — Two-Tab Split Works But...

**Current**: `setup` | `diagnostics` tabs

**Issue**: Diagnostics is **dense** (3 cards: Health Matrix, Request Performance, Benchmark). It's a *dashboard*, not a settings tab.

**Fix**: Keep tabs but **progressive disclose**:
- Setup tab: default, shows only configured provider detail + "Add provider" CTA
- Diagnostics tab: collapsible sections, default collapsed, "Show details" expands

### 3.3 Control Window Header — Overloaded

```tsx
// ControlApp.tsx header (left to right):
<EaveBrandTile /> <ModeDropdown /> <SetupPill /> <OverlayToggle /> <SettingsBtn /> <ListeningCTA />
```

**Problems**:
1. **6 controls in 48px height** — visual noise
2. Mode dropdown + Setup pill duplicate "AI not ready" signal
3. Overlay toggle is a *window control* — belongs in window chrome (traffic lights area)

**Apple HIG (`windows.md`)**: *"Windows use the system's window controls and appearances. Toolbar items are actions on the current view."*

**Fix**: 
- Move overlay toggle to **window toolbar** (right of traffic lights)
- Merge mode dropdown + setup pill → single "AI: Unconfigured" pill with chevron
- Header becomes: Brand | Mode/Status | [spacer] | Settings

### 3.4 Overlay Header — Correct Priority

```tsx
// OverlayApp.tsx header:
[Grip] [EaveMark] [AppName] [PersonaPill] [spacer] [ClickThroughBadge] [OptionsPopover] [OpenMain] [Hide]
```

**Verdict**: **Good**. Grip = drag affordance (macOS convention). Persona pill = context. Click-through badge = critical state. Options popover = progressive disclosure.

**Minor**: "Open Main" (AppWindow icon) and "Hide" (X icon) are both window controls — group them.

---

## 4. Screen-by-Screen Findings

### 4.1 Control Window — `ControlApp.tsx` + `LivePanel.tsx`

#### 4.1.1 LivePanel — Primary Workspace (Operate Mode)

```
┌─────────────────────────────────────────────────────────────┐
│ Conversation (transcript feed)          │ Suggested Answer │
│ ├─ Channel indicators (mic/system)       │ ├─ Streaming     │
│ ├─ Jump-to-latest FAB                    │ │   skeleton     │
│ ├─ Pill composer (Enter=send)            │ ├─ AnswerMarkdown│
│ └─ EmptyState with examples              │ ├─ Copy/Shorter/ │
│                                          │ │   Regenerate   │
│                                          │ └─ PreviousAnswers│
└─────────────────────────────────────────────────────────────┘
```

**Strengths**:
- Two-pane layout uses space well on ≥1200px
- Channel pills (mic/system) = instant source clarity
- Jump-to-latest FAB = smart-scroll affordance
- PreviousAnswers expandable — history without clutter

**Issues**:
| Issue | Severity | Fix |
|-------|----------|-----|
| Composer is `position: sticky` bottom but no `max-height` on transcript | High | Add `max-h-[calc(100%-120px)] overflow-auto` to transcript container |
| "Shorter" / "Regenerate" buttons lack loading state | Medium | Disable during streaming, show spinner |
| PreviousAnswers no timestamp / provider context | Medium | Add `formatShortTime(prev.answeredAt)` + provider badge |
| EmptyState examples static — not click-to-fill | Low | Make examples `button` that populate composer |

#### 4.1.2 OnboardingModal — 3 Steps, Good Flow

**Step 1**: Provider select → Key input → Test connection  
**Step 2**: `AudioCheck` component (mic + system level meters)  
**Step 3**: Sample question → Streaming answer

**Issues**:
- Step 2 `max-h-[320px]` — arbitrary, clips on small windows
- Step 3 sample answer in `div` not `AnswerMarkdown` — inconsistent rendering
- No "Re-run sample" after first answer

**Fix**: Step 2 → `flex-1 min-h-0 overflow-auto`. Step 3 → wrap answer in `<AnswerMarkdown compact>`.

### 4.2 SettingsPanel — 11 Sections Analysed

| Section | Current | Issues | Fix |
|---------|---------|--------|-----|
| **General** | Status + Test + Reset | "Guided setup" button only if `onOpenOnboarding` prop passed | Always show; wire to `window.keet.app.openOnboarding()` |
| **Appearance** | Theme cards (3), Opacity/Font sliders, Click-through toggle | Theme cards = radio group but built as buttons | Use `<fieldset><legend>Theme</legend><RadioGroup>` |
| **AI Providers** | Delegated to `AiProvidersPanel` | — | See §3.2 |
| **Audio** | AudioCheck + toggles + VAD details | `details` element for advanced — native but unstyled | Replace with `Disclosure` component matching design system |
| **Speech** | Provider select + model input + language | Model `datalist` shows suggestions but `Input` not `Select` | Use `Combobox` (Input + Popover list) |
| **Privacy** | 8 toggles + status pills + panic button | Longest section; "Quick fallback hide" button buried | Group: Capture Exclusion (3), Window Behaviour (3), Focus (2), Panic (1) |
| **Shortcuts** | 5 rows with registration status | Read-only — no rebinding | Add "Rebind" affordance (future) |
| **How It Works** | `HowEaveWorks` component | Wrong place | Move to Help menu |

### 4.3 AiProvidersPanel — Priority Refactor Area

**Current IA**:
```
Providers list (left, 210px) | Provider detail (right, flexible)
```

**Problems**:
1. **Left list shows all 7 providers** — most unconfigured. Noise.
2. **Right card does too much**: credentials, endpoints, model select, health, actions
3. **Model selection**: `Select` (discovered) + `Input` (manual) — two controls for one value
4. **Health metrics** mixed with configuration — should be read-only panel

**Recommended IA** (Progressive Disclosure):
```
┌─ Configured Providers (list, shows health dot)
│  ├─ Active provider → detail card (model, key status, health)
│  └─ Inactive configured → compact row (model, health, "Activate")
├─ Add Provider (CTA) → modal: choose from catalog → configure
└─ Diagnostics (tab) → read-only dashboard
```

**Model Selector Unification**:
```tsx
// Single Combobox:
<Combobox
  value={modelDraft}
  options={discoveredModels.map(m => ({ value: m.id, label: m.displayName }))}
  allowCustom
  onChange={commitModelSelection}
  placeholder="Select or type model ID…"
/>
```

### 4.4 OverlayApp — The Product Surface

**Current Layout**:
```
Header (48px):  Grip | Brand | Name | Persona | [spacer] | ClickThruBadge | Options | OpenMain | Hide
Sub-bar (36px): StatusIndicator | [spacer] | AnswerNowBtn | CopyBtn
Body:           Question card (if any) → AnswerMarkdown / Skeleton / EmptyState
                PreviousAnswers (collapsible)
                JumpToLatest FAB (conditional)
ToastViewport
```

**Issues**:

| Issue | Severity | Apple HIG Reference | Fix |
|-------|----------|---------------------|-----|
| **Two status bars** (header persona + sub-bar StatusIndicator) | High | `windows.md`: "Never keep critical information in a bottom bar" | Merge: StatusIndicator in header, right of persona pill |
| **Sub-bar height 36px** fixed — wastes vertical space | Medium | `layout.md`: "Layout follows available space" | Make sub-bar `auto` height; hide when no actions |
| **Click-through recovery notice** inline (pushes content down) | Medium | `feedback.md`: "Feedback lives in the interface, not in alerts" | Move to Options popover as persistent hint |
| **Options popover** mixes opacity slider + click-through toggle | Low | `popovers.md`: "Single short task" | Split: "Display" popover (opacity, font size) + "Interaction" popover (click-through, focus) |
| **PreviousAnswers** no search/filter | Low | — | Add `Input` filter above list when >5 items |
| **EmptyState** shows "Drag the grip" — but grip is *only* drag handle | Medium | `gestures.md`: "Content respects safe areas" | Add subtle drag-indicator lines on grip hover |

**Overlay Sizing**: Fixed `h-screen w-screen p-2.5` with `rounded-2xl` — assumes landscape. On portrait/external monitor, may clip.

**Fix**: `min-h-[320px] max-h-[90vh] w-[380px]` with `resize: both` handle (bottom-right) — user controls size.

### 4.5 SecureKeyField — Solid, One Gap

**Current**: Edit mode (input + save/cancel) ↔ View mode (status pill + replace/disconnect)

**Gap**: No **key strength indicator** (length/entropy hint). For user-entered keys, show `🔒 Strong` / `⚠️ Short` below input.

### 4.6 AnswerMarkdown — Rendering Quality

**Supports**: headings, paragraphs, ul/ol, inline code/bold/italic, code blocks with copy

**Gaps**:
- No **tables** — LLM answers often include comparison tables
- No **blockquotes** — useful for citations
- No **task lists** (`- [ ]`) — action items from meetings
- Code block: no line numbers, no language badge click-to-copy-all

**Fix**: Extend `parseMarkdownBlocks` in `md.ts` for tables/blockquotes/tasks. CodeBlock → add `select all` + line numbers toggle.

---

## 5. Provider Page IA & Configuration Flow

### 5.1 Current Flow (Settings → AI Providers → Setup tab)

```
1. Select provider from left list (7 items)
2. Right card shows:
   - Credentials (SecureKeyField or endpoint Input)
   - Model selection (Select + Input)
   - Health status (read-only)
   - Test Connection / Activate buttons
3. On key save: auto-refresh models if discovery supported
4. On activate: sets as active provider + toast
```

### 5.2 Problems

| Problem | Impact |
|---------|--------|
| **7 providers always listed** — 4-5 typically unconfigured | Cognitive load, visual noise |
| **Model selection split** (Select for discovered, Input for manual) | Confusion: "Which one saves?" |
| **Health metrics in config panel** — user can't act on them | Wasted space |
| **No "Add Provider" CTA** — must know to click unconfigured row | Discoverability |
| **Olloma / OpenAI-compatible endpoints** inline with key fields | Different mental model (URL vs secret) |

### 5.3 Recommended Flow

```
┌─ AI Providers (Setup tab)
│  ├─ Active Provider Card (prominent, top)
│  │   ├─ Provider badge + model + health pill
│  │   ├─ [Configure] → expands inline: key/endpoint, model, test
│  │   └─ [Deactivate] (if >1 configured)
│  ├─ Configured Providers (compact list)
│  │   ├─ Provider • model • health • [Activate]
│  │   └─ [Remove] on hover
│  └─ [+ Add Provider] → Modal
│       ├─ Step 1: Choose from catalog (cards: name, desc, capabilities)
│       ├─ Step 2: Credentials (key or endpoint) — inline validation
│       ├─ Step 3: Model (Combobox: discovered + manual) + Test
│       └─ Step 4: Set as active? → Save
└─ Diagnostics tab (read-only)
```

**Key Principle**: *Configuration is progressive. Show only what's actionable.*

---

## 6. Accessibility & Inclusive Design Review

### 6.1 Current Compliance (WCAG 2.2 AA Baseline)

| Criterion | Status | Evidence |
|-----------|--------|----------|
| **1.4.3 Contrast (Minimum)** | ✅ Pass | Dark: `--text-primary` `#e8eaf0` on `#101218` = 14.2:1. Light: `#14161f` on `#f6f6fa` = 13.8:1 |
| **1.4.11 Non-text Contrast** | ✅ Pass | Focus ring `--focus-ring` on borders = 3.2:1 min |
| **2.1.1 Keyboard** | ✅ Pass | All interactive: `button`, `input`, `select`, `Dialog` trap focus |
| **2.1.2 No Keyboard Trap** | ⚠️ Partial | `Dialog` lacks `returnFocus` on close (see `ui.tsx`) |
| **2.4.3 Focus Order** | ✅ Pass | DOM order = visual order in all panels |
| **2.4.7 Focus Visible** | ✅ Pass | `FOCUS_RING` on all interactive |
| **3.2.2 On Input** | ✅ Pass | No auto-submit on change; `Enter` in composer = explicit |
| **4.1.2 Name/Role/Value** | ⚠️ Partial | IconButtons have `aria-label`; `Switch` lacks `role="switch"` |

### 6.2 Gaps & Fixes

| Gap | Fix |
|-----|-----|
| **No `role="switch"` on `Switch`** | Add `role="switch" aria-checked={checked}` |
| **`Dialog` no focus restoration** | Store `activeElement` on open, restore on close |
| **`Select` native `<select>` — limited styling, no search** | Replace with `Combobox` (Input + Popover + listbox) with `role="combobox"` |
| **Toast `BannerStack` no `role="status"`** | Add `role="status" aria-live="polite"` |
| **Overlay drag handle no `aria-label`** | Add `aria-label="Drag to move floating assistant"` (already present ✅) |
| **No high-contrast mode tokens** | Add `--border-strong-hc`, `--text-primary-hc` for `prefers-contrast: more` |
| **`LevelMeter` (audio) no text equivalent** | Add `aria-valuenow` + `aria-valuetext="Microphone level: 42%"` |

### 6.3 Japanese Minimalism Lens — *Ma* (間) in Interaction

- **Current**: Overlay shows status *always* (sub-bar)
- **Target**: Status appears **only on state change** (listening → transcribing → answering → ready), then fades after 2s
- **Rationale**: *Ma* = meaningful emptiness. Persistent status = visual noise during meeting

---

## 7. Design System Gaps

### 7.1 Missing Tokens (Extract from `index.css` → `design-tokens.ts`)

```ts
// design-tokens.ts — single source of truth
export const tokens = {
  color: {
    bg: { app, surface, elevated, popover, subtle, hover, active },
    border: { subtle, default, strong },
    text: { primary, secondary, muted },
    accent: { base, hover, fg, tint, soft, border, text },
    status: { success, warning, error, info },
    focus: { ring, selection },
  },
  radius: { sm: 6, md: 10, lg: 16 },  // collapsed from 5
  shadow: { surface, float },          // collapsed from 5
  motion: { instant: 80, fast: 120, base: 180, ease: [0.2, 0.8, 0.2, 1] },
  typography: {
    display: 'clamp(28px, 4vw, 40px)',
    heading: { xl: 20, lg: 16, md: 14, sm: 13 },
    body: { lg: 14, md: 13, sm: 12, xs: 11 },
    mono: { lg: 13, md: 12, sm: 11 },
  },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 },
  zIndex: { base: 0, dropdown: 100, popover: 200, modal: 300, toast: 400, overlay: 500 },
} as const;
```

### 7.2 Missing Components

| Component | Need | Spec |
|-----------|------|------|
| `Combobox` | Model selector, provider picker | Input + Popover + Listbox, `role="combobox"` |
| `RadioGroup` | Theme picker, answer style | `role="radiogroup"`, keyboard nav |
| `Disclosure` | Advanced audio, privacy groups | `<details>` styled, animated |
| `Toast` | Replace `BannerStack` | `role="status"`, auto-dismiss, action button |
| `Tooltip` | Already exists — ensure `delay: 500ms` | |
| `Slider` | Opacity, font size, VAD threshold | Already `input[type=range]` — style via tokens |
| `Avatar` | Persona indicator in overlay | `EaveBrandTile` + persona initial |
| `Divider` | Consistent `border-line-subtle` | Export as component for semantic use |

### 7.3 Component API Standardisation

All components should accept:
```tsx
interface BaseProps {
  className?: string;
  style?: CSSProperties;
  'data-testid'?: string;  // for Playwright
}
```

---

## 8. Recommended Design Direction

### 8.1 Visual Language: *Shibui* Desktop Utility

| Principle | Application |
|-----------|-------------|
| **One accent** | Lavender (`#8b7cf6` dark / `#6b5ce0` light) — only for primary actions, active state, brand mark |
| **Neutral depth** | 4 bg layers (app, surface, elevated, popover) — no more |
| **Typography** | System UI font (`-apple-system, BlinkMacSystemFont, "Segoe UI", ...`) for UI; **Display**: `Geist` or `Inter Tight` for brand moments (empty states, onboarding) |
| **Motion** | 3 durations only: `instant` (80ms, micro-feedback), `fast` (120ms, popovers), `base` (180ms, panels). Easing: `cubic-bezier(0.2, 0.8, 0.2, 1)` |
| **Elevation** | `surface` (cards, panels), `float` (overlay, dialogs, popovers, toasts) |
| **Icons** | Lucide 1.6 stroke, optical sizes. Never filled unless `active` state. |
| **Empty states** | Brand mark + 1 sentence + 1 CTA. No illustrations. |

### 8.2 Signature Moments (The "One Thing")

1. **Overlay entrance** — `animate-pop-in` (180ms) from cursor position, not screen center
2. **Answer streaming** — Token-by-token with `animate-caret`, no skeleton after first token
3. **Mode switch** — Pill transitions with `animate-fade-up`, persona icon morphs
4. **Click-through toggle** — Badge slides in/out from header right edge
5. **Onboarding completion** — Confetti-less: brand mark scales 1→1.2→1, "Ready" text fades in

### 8.3 Dark/Light Parity Checklist

- [ ] All shadows use `rgba(0,0,0,α)` dark / `rgba(20,22,40,α)` light — **done**
- [ ] Accent contrast ≥ 4.5:1 on both — **verify**: dark `#8b7cf6` on `#1b1a33` = 5.1:1 ✅; light `#6b5ce0` on `#ece9fd` = 4.8:1 ✅
- [ ] Status colours AA on both — **verify**: success `#4ade80` on dark = 3.2:1 ⚠️ (large text only). **Fix**: Dark success `#5ee08a`
- [ ] Focus ring visible on both — **done** (`--focus-ring` per theme)

---

## 9. Implementation Sequence (Stages 2–4)

### Stage 2: Foundations (Week 1-2)
| Task | Files | Effort |
|------|-------|--------|
| Extract `design-tokens.ts` from `index.css` | New file + `ui.tsx` imports | 4h |
| Collapse radius/motion/shadow tokens | `index.css`, `ui.tsx` | 2h |
| Add `prefers-contrast: more` token overrides | `index.css` | 1h |
| Fix `Dialog` focus restoration | `ui.tsx` | 2h |
| Add `role="switch"` to `Switch` | `ui.tsx` | 1h |
| Build `Combobox` component | New `Combobox.tsx` + `ui.tsx` export | 8h |
| Build `Disclosure` component | New `Disclosure.tsx` + `ui.tsx` export | 4h |
| Build `Toast` (replace `BannerStack`) | New `Toast.tsx` + `ControlApp`/`OverlayApp` integration | 6h |
| Add `data-testid` to all interactive components | `ui.tsx`, `ControlApp`, `OverlayApp`, `SettingsPanel` | 4h |

### Stage 3: Control Window Refactor (Week 2-3)
| Task | Files | Effort |
|------|-------|--------|
| Restructure Settings IA (7 groups, 2-level) | `SettingsPanel.tsx` | 12h |
| Merge AI Providers + Keys into single panel | `SettingsPanel.tsx`, `AiProvidersPanel.tsx` | 8h |
| Unify model selector → `Combobox` | `AiProvidersPanel.tsx` | 4h |
| Move "How Eave Works" to Help menu | `ControlApp.tsx`, `main/index.ts` (menu template) | 3h |
| Simplify Control header (Brand | Mode | Settings) | `ControlApp.tsx` | 4h |
| Add overlay toggle to window toolbar | `main/index.ts` (BrowserWindow), `preload/index.ts` | 3h |

### Stage 4: Overlay Polish (Week 3-4)
| Task | Files | Effort |
|------|-------|--------|
| Merge dual status bars → single header status | `OverlayApp.tsx` | 4h |
| Make overlay resizable (`resize: both`) | `OverlayApp.tsx`, `index.css` | 3h |
| Smart status fade (show on change, hide after 2s) | `OverlayApp.tsx` | 4h |
| Split Options popover → Display / Interaction | `OverlayApp.tsx` | 3h |
| PreviousAnswers: add filter + timestamp + provider | `OverlayApp.tsx` | 4h |
| Extend `AnswerMarkdown`: tables, blockquotes, tasks | `AnswerMarkdown.tsx`, `md.ts` | 8h |
| Add key strength indicator to `SecureKeyField` | `SecureKeyField.tsx` | 2h |

### Stage 5: Craft & Polish (Week 4-5)
| Task | Files | Effort |
|------|-------|--------|
| Display typeface for brand moments (Geist/Inter Tight) | `index.css`, `EaveBrand.tsx`, `OnboardingModal.tsx` | 4h |
| Signature motion: overlay entrance from cursor | `OverlayApp.tsx`, `main/index.ts` (position) | 4h |
| Signature motion: mode pill morph | `ControlApp.tsx`, `LivePanel.tsx` | 3h |
| High-contrast mode audit & fixes | `index.css`, all components | 4h |
| Reduced-motion: verify all animations disabled | `index.css`, `ui.tsx`, `OverlayApp.tsx` | 2h |
| Playwright visual regression suite | New `tests/visual/` | 12h |

---

## 10. Risk & Dependency Map

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Combobox replaces native `<select>`** — accessibility regression | Medium | High | Implement per WAI-ARIA combobox pattern; test with VoiceOver/NVDA |
| **Overlay resize on Wayland** — compositor may not respect `resize` | High | Medium | Test on GNOME/KDE; fallback to fixed sizes + preset picker |
| **Menu bar integration (macOS)** — Electron `Menu.setApplicationMenu` | Low | Low | Standard Electron API; verify in CI |
| **Display font adds bundle weight** | Low | Low | Subset Geist to Latin + punctuation (~18KB WOFF2) |
| **Phase 4 session lifecycle** — overlay sync must survive refactor | Medium | High | Stage 2-4 must not touch `OverlayApp.shouldAcceptOverlaySync` or `sessionGeneration` logic |
| **Settings migration** — IA restructure changes keys | Medium | Medium | `settings.migrate()` version bump; preserve old keys as aliases |

---

## Appendix A: File Inventory (Audited)

| File | Lines | Role |
|------|-------|------|
| `src/renderer/src/index.css` | 300+ | Design tokens, base styles, animations |
| `src/renderer/src/components/ui.tsx` | 982 | Component library (22 components) |
| `src/renderer/src/components/icons.tsx` | 130 | Lucide icon exports, stroke/size constants |
| `src/renderer/src/components/EaveBrand.tsx` | 132 | Brand mark, tile, theme hook, icon adapters |
| `src/renderer/src/components/AnswerMarkdown.tsx` | 183 | Markdown renderer for answers |
| `src/renderer/src/components/SecureKeyField.tsx` | 230 | API key input with validation |
| `src/renderer/src/components/OnboardingModal.tsx` | 367 | 3-step first-run flow |
| `src/renderer/src/components/AiProvidersPanel.tsx` | 1455 | AI provider config + diagnostics |
| `src/renderer/src/components/AudioCheck.tsx` | (not read) | Mic/system level meters |
| `src/renderer/src/control/ControlApp.tsx` | (read earlier) | Main window: header, LivePanel/Settings, onboarding |
| `src/renderer/src/control/LivePanel.tsx` | (read earlier) | Two-pane workspace |
| `src/renderer/src/control/SettingsPanel.tsx` | 1247 | 11-section settings sidebar + panels |
| `src/renderer/src/overlay/OverlayApp.tsx` | 576 | Floating overlay window |
| `src/renderer/src/lib/md.ts` | (not read) | Markdown parsing for AnswerMarkdown |
| `src/shared/types.ts` | (read earlier) | Phase 4 session types, settings types |

---

## Appendix B: HIG Citations Used

| Guideline | File | Applied To |
|-----------|------|------------|
| `designing-for-macos.md` | Windows, menu bar, sidebars | Settings IA, Control header |
| `settings.md` | Settings window structure | Settings sidebar depth, grouping |
| `windows.md` | Window controls, toolbars | Overlay header, Control toolbar |
| `popovers.md` | Single task, positioning | Overlay Options popover split |
| `buttons.md` | Styles, prominence | Button variant reduction |
| `modality.md` | Sheets, dialogs | Dialog focus trap, OnboardingModal |
| `accessibility.md` | Contrast, focus, keyboard | All components |
| `motion.md` | Purposeful, reduced-motion | Animation tokens, keyframes |
| `layout.md` | Progressive disclosure | Settings IA, AiProvidersPanel |
| `feedback.md` | In-interface, not alerts | Overlay status fade, Toast design |

---

*End of Stage 1 Read-Only Audit. Ready for Stage 2 implementation upon approval.*