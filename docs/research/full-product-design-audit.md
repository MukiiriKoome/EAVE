# Eave Full-Product Design Audit

**Date:** 2026-12-04  
**Version:** 1.0  
**Scope:** Complete product-wide UI/UX audit covering all screens, components, and interactions  
**Status:** AUDIT ONLY — No implementation changes made

---

## 1. Executive Assessment

Eave is a technically sophisticated Electron-based desktop application that delivers a genuinely differentiated product: a privacy-first, local-first AI copilot for live interviews and meetings, augmented by a deep Career Intelligence workspace. The engineering quality is high—TypeScript strictness, careful state management via Zustand, thoughtful IPC boundaries, and a well-structured component library in `ui.tsx` all signal a mature codebase.

**However, the visual and interaction design has not kept pace with the product's capability.** The UI feels like a collection of well-built but independently conceived screens rather than a cohesive system. There is no single, recognizable design language—color, spacing, typography, and component behavior drift across the three main views (Session, Career, Settings) and the floating Overlay. AI-generated patterns (excessive status chips, eyebrow text, cards-in-cards, decorative icons) create visual noise that undermines the product's core promise of calm, focused assistance. Accessibility gaps remain in focus management, ARIA patterns, and keyboard navigation despite recent hardening work.

**Overall Rating:** **Needs Work** — Strong engineering foundation, but the design layer requires systematic unification and intentional refinement before it matches the product's ambition.

**Design Thesis (what's missing):** *"Calm, local-first intelligence that earns trust through restraint."* The product should be remembered for how little it demands of the user's attention while delivering high-value output. Currently, the UI competes for attention with too many badges, borders, and decorative elements.

---

## 2. Design Direction & Visual Language

### Current State: Fragmented Visual Language

| Surface | Visual Character | Deviations |
|---------|-----------------|------------|
| **Control Window (Session/Career/Settings)** | Dense, utility-first; heavy use of `border-line-subtle`, `bg-bg-surface`, `bg-bg-subtle`; inconsistent card padding (p-3, p-4, p-5, p-6) | No consistent container rhythm; header treatment varies per view |
| **Overlay (Floating Assistant)** | Darker, glass-like (`bg-bg-popover`, `backdrop-blur`); distinct iconography; custom opacity/font-size controls | Shares no visual vocabulary with Control Window; feels like a separate app |
| **Modals (Onboarding, CV Import, Dialogs)** | `bg-bg-popover` with `rounded-2xl`, `shadow-dialog`; consistent but heavy | Overuse of `border-line-subtle` dividers; icon headers repeat pattern without variation |
| **Career Workspace** | Left nav rail + content panels; heavy card usage; status pills everywhere | 7-section nav rail uses buttons-as-tabs pattern inconsistently; metric cards differ from Overview cards |

### Missing: A Coherent Design System

**No single source of truth for:**
- **Spacing scale** — Values used: 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 9 (rem-based but no named tokens)
- **Border radius** — `rounded`, `rounded-md`, `rounded-lg`, `rounded-xl`, `rounded-2xl`, `rounded-full` used interchangeably
- **Shadow/elevation** — Only `shadow-dialog` defined; no elevation scale for cards, popovers, dropdowns
- **Color semantics** — `bg-bg-surface`, `bg-bg-subtle`, `bg-bg-elevated`, `bg-bg-app`, `bg-bg-popover` used without clear hierarchy rules
- **Typography scale** — Ad-hoc `text-[11px]` through `text-[18px]` with `font-medium`/`font-semibold`; no named styles
- **Interaction states** — Hover/focus/active/disabled handled per-component; no shared system

### Recommended Design Direction: Japanese Minimalism (Kanso, Shibui, Ma)

| Principle | Application to Eave |
|-----------|---------------------|
| **Kanso (Simplicity)** | Remove every element that doesn't serve the user's immediate task. One status indicator per context, not five. No decorative icons. No eyebrow text unless it conveys unique information. |
| **Shibui (Subtle Refinement)** | Refine the few remaining elements to perfection: one card style, one button hierarchy, one focus ring, one transition timing. Quality over quantity. |
| **Ma (Intentional Negative Space)** | Use spacing as structure. Replace borders and cards with breathing room. Group by proximity, not boxes. Let content hierarchy emerge from alignment and type scale. |

**Signature Element:** A single, refined "focus ring" color (the existing `--focus-ring` CSS variable) used consistently across all interactive elements—this becomes the brand's visual anchor without a logo or accent color overload.

---

## 3. Screen-by-Screen Findings

### 3.1 Onboarding Modal (`OnboardingModal.tsx`)

**Structure:** 3-step wizard (AI Provider → Audio Check → Try Sample) using `role="tablist"` stepper

| Finding | Severity | Detail |
|---------|----------|--------|
| Stepper uses `role="tab"` but lacks `aria-controls` linking to panels | High | Violates ARIA tabs pattern; screen readers won't associate tabs with content |
| Step 1: Provider Combobox + API key input + Test button crammed together | Medium | Cognitive overload; consider progressive disclosure (show key field only after provider selected) |
| Step 2: `AudioCheck` component embedded — not reviewed here | — | Needs separate audit |
| Step 3: Sample answer renders in `AnswerMarkdown` with `max-h-[160px]` — scrollable but no scroll indicator | Low | Users may not realize content is truncated |
| "Skip for now" button in footer has `data-dialog-safe="true"` but no visible distinction from destructive actions | Low | Consider `variant="ghost"` with clear label |

### 3.2 Live Workspace — ControlApp + LivePanel (`ControlApp.tsx`, `LivePanel.tsx`)

**Structure:** Asymmetric two-pane (Conversation transcript + Suggested Answer), pill composer, top header with mode selector, AI status, Career button, overlay toggle, settings button

| Finding | Severity | Detail |
|---------|----------|--------|
| Header packs 7+ controls into one row: mode selector, setup popover, AI status pill, Career button, overlay toggle, settings button, listening CTA | High | Violates "one primary action per screen" principle; users must scan entire row to find what they need |
| Mode selector (`Combobox`) shows 6 personas — no descriptions, no keyboard shortcut hints | Medium | Power users need faster switching; consider `⌘1–6` or palette |
| Conversation transcript uses `AnswerMarkdown` with auto-scroll — no "new message" indicator when scrolled up | High | Critical for live interview context; user loses place |
| Suggested Answer pane: no copy button, no "regenerate", no feedback (thumbs up/down) | Medium | Core workflow incomplete |
| Pill composer: `Textarea` with `rows={1}` expands on input — no character count, no shortcut hint (`Enter` to send, `Shift+Enter` for newline) | Medium | Discoverability gap |
| Live status indicators (listening, transcribing, AI readiness) use `StatusPill` + `StatusIndicator` — 4+ simultaneous pills possible | High | Visual noise; consolidate into single compound indicator |
| No keyboard shortcut to focus composer from anywhere | High | Power users trapped in tab navigation |

### 3.3 Career Intelligence — CareerWorkspace + 7 Sections (`CareerWorkspace.tsx` + section components)

**Structure:** Left nav rail (7 icon+label buttons) + right content panel; `CareerOverview` as landing

#### 3.3.1 CareerOverview (`CareerOverview.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Empty state: Well-designed CTA card with "Import CV" / "Build manually" — best empty state in product | — | **Positive pattern** |
| Populated state: Header with name, headline pill, market pill, "Last updated" text, 2 action buttons | Medium | Headline pill uses `StatusPill tone="accent"` — misleading (not a status) |
| 3 metric cards (Career Source, Persistent Profile, Resume Versions) — inconsistent icon treatment (Layers, ShieldCheck, FileText) | Low | Icons don't form a coherent set; metric cards differ from Settings cards |
| 4 workflow entry buttons (Profile, Studio, Job Match, Applications) — good grouping, but buttons masquerade as cards | Medium | `button` elements styled as cards; no `role="card"` — confusing for AT |

#### 3.3.2 CareerProfileEditor (`CareerProfileEditor.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Single massive component (868 lines) — 12+ distinct sections stacked vertically | High | No progressive disclosure; user scrolls through Identity, Experience, Skills, Metrics, Education, Projects, Import/Export, JSON backup |
| Quick-add forms inline with lists — no visual separation between "adding" and "viewing" | Medium | Consider Disclosure/Accordion for each section |
| Merge mode radio group in CV import review: custom `button role="radio"` implementation | High | Works but fragile; no `aria-roledescription`; keyboard support minimal |
| StatusPill used for "Verified" on every experience entry — redundant noise | Medium | All entries are verified by definition; remove pill |
| Skill chips with inline × delete button — button inside interactive chip = nested interactive | High | Accessibility violation; use separate delete button or menu |

#### 3.3.3 ResumeStudio (`ResumeStudio.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Toolbar: version selector, local checks, save, 3 export buttons — 6 controls in one row | Medium | Group exports into dropdown/menu |
| Local ATS results: grid of check cards with StatusPill per check — 10+ pills visible | High | Overuse of StatusPill; use simple pass/warn/fail icons + text |
| Quantification opportunities: hardcoded `slice(0, 5)` — no "show more" | Low | Truncation without indication |
| AI Workflow selector: Combobox with 11 workflows — no categorization, no descriptions in dropdown | Medium | Overwhelming; group by "Optimize" vs "Specialty Tracks" |
| WorkflowOutputCard: handles consent, running, error, success, diff — massive component doing too much | High | Should be split; diff viewer (`CareerDiffViewer`) is reusable but embedded |

#### 3.3.4 JobMatchWorkspace (`JobMatchWorkspace.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Top card: JD input + 3 metadata fields + 4 action buttons (Use in Session, Analyze Locally, AI Deep Analysis, Generate Tailored) | High | 4 primary actions competing; "Generate Tailored" should be primary, others secondary/tertiary |
| Local analysis results: 3-column evidence breakdown (Supported/Needs Confirmation/Missing) — good pattern | — | **Positive: clear visual triage** |
| WorkflowOutputCard + CareerDiffViewer duplicated from ResumeStudio | Medium | DRY violation; extract shared "AI Result + Diff" pattern |

#### 3.3.5 ApplicationsWorkspace (`ApplicationsWorkspace.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Tabs component used for 6 sub-tabs — labels too long ("Cover Letter", "Case Studies", "Offers & Negotiation") | Medium | Tab labels should be ≤2 words; consider "Letters", "LinkedIn", "Cases", "Refs", "Offers" |
| Versions tab: each version card has status Select, Archive/Restore, Export, snapshot history — dense | Medium | Snapshot history buttons are tiny (`text-[11px]`) — touch target < 44px |
| Version compare: two Selects + AI Compare + DiffViewer — good but Selects lack labels | High | Missing `<label>` for "Compare versions" selects |
| Offer comparison: local multi-currency calculator — excellent feature, but form is 2-column grid with 8 fields per offer | Medium | Consider stepwise entry or table layout |

#### 3.3.6 InterviewPrepWorkspace (`InterviewPrepWorkspace.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Simple, focused — single workflow (Interview Prep Generator) | — | **Positive: restraint** |
| Saved prep packs list: each has "Activate for Session" button — good integration with Live Session | — | **Positive: cross-view workflow** |
| No local analysis fallback (unlike Job Match) | Low | Consistency gap |

#### 3.3.7 CareerMemoryPanel (`CareerMemoryPanel.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Two Switch controls at top (Enable injection, Allow external AI) — good use of Switch | — | **Positive: appropriate component choice** |
| Allowed modes: 6 toggle buttons with `aria-pressed` — correct pattern | — | **Positive: accessible toggle group** |
| Pending suggestions queue: each suggestion has Edit/Reject/Approve as Estimate/Approve Fact — 4 actions per row | High | Action density too high; consider progressive disclosure (show primary Approve/Reject, hide Edit under menu) |
| Confirmed facts table: each row has Switch (include in AI) + Delete — Switch label duplicates row label | Medium | Switch `label={`Include ${fact.label} in AI context`}` repeats visible label |
| Reset Career Data: destructive action in Dialog with `variant="destructive"` — correct | — | **Positive: proper destructive confirmation** |

### 3.4 CV Import Modal (`CvImportModal.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| Drop zone: `role="region" aria-label="CV file drop zone"` with full drag/drop + keyboard support | — | **Positive: accessible drop zone** |
| Field proposals: checkbox + StatusPill + merge mode radio group per field — 4 interactive elements per row | High | Cognitive overload; merge mode only relevant if accepted — hide until checked |
| Source notes displayed as muted text — good | — | **Positive** |
| Secret detection warning: FieldMessage inline — appropriate | — | **Positive** |

### 3.5 AI Providers Panel (`AiProvidersPanel.tsx`)

| Finding | Severity | Detail |
|---------|----------|--------|
| 3 data tables (Providers, Models, Benchmarks) — dense, technical | Medium | Tables lack `scope="col"` on headers (fixed in recent a11y work?) |
| Diagnostics: run test per provider — results in Notice components | Low | Consider inline status instead of toast-like notices |
| Benchmark comparison: hardcoded test prompts — no user customization | Low | Power user gap |

### 3.6 Settings Panel (`SettingsPanel.tsx`)

**Structure:** Left nav (6 groups × 13 sections) + right content; each section is a Card stack

| Finding | Severity | Detail |
|---------|----------|--------|
| 13 sections across 6 nav groups — no search/filter in nav | High | Users must memorize section locations |
| Section content: heavy use of `SettingGroup` + `ToggleRow` + `ShortcutRow` + `RangeField` — consistent but repetitive | Medium | Visual monotony; no hierarchy within sections |
| `ShortcutRow` uses `Kbd` components — recently fixed for `ariaLabel` | — | **Positive: a11y fix applied** |
| `RangeField` (slider) for context tokens — native `<input type="range">` with custom thumb | Medium | No tick marks, no value display during drag |
| Audio/Speech settings: device selectors (Combobox) — no test button inline | Medium | User must leave Settings to test mic |
| No "unsaved changes" indicator or global save — each control auto-saves via IPC | Medium | Implicit save model; no confirmation, but also no rollback |

### 3.7 Floating Overlay (`OverlayApp.tsx`)

**Structure:** Draggable header (logo, session state, opacity/font controls, click-through toggle, close), content area (conversation + suggested answer), previous answers disclosure, smart scroll

| Finding | Severity | Detail |
|---------|----------|--------|
| Header: 6 interactive elements in 48px height — extremely dense | Critical | Fitts's Law violation; touch targets ~24px |
| Opacity slider + font size slider: native range inputs, no labels, no value display | High | Inaccessible; no keyboard control; no ARIA |
| Click-through toggle: `IconButton` with `aria-pressed` — correct but tiny (24×24) | High | Below 44×44 minimum |
| Draggable header: `onMouseDown` on entire header — conflicts with button clicks | High | Buttons inside draggable region receive mousedown; use handle or exclude buttons |
| Previous answers: `Disclosure` with `Summary` — native, accessible | — | **Positive** |
| Smart scroll: auto-scroll only when near bottom — good UX | — | **Positive** |
| No keyboard shortcut to focus overlay from Control Window | Medium | Cross-window navigation gap |

### 3.8 Dialogs, Popovers, Dropdowns, Tooltips, Tabs, Badges, Notifications

| Component | Findings |
|-----------|----------|
| **Dialog** (`ui.tsx`) | Uses `role="dialog" aria-modal="true"` — correct; focus trap implemented; `onClose` on backdrop click — good |
| **Popover** (`ui.tsx`) | `role="dialog"` but non-modal — should be `role="menu"` or `role="listbox"` depending on content; focus management incomplete |
| **Combobox** (`ui.tsx`) | Custom implementation; `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-activedescendant` — largely correct but option selection via Enter/Space only, no type-ahead |
| **Select** (`ui.tsx`) | Wrapper around native `<select>` — accessible but styled inconsistently (some have `FOCUS_RING`, some don't) |
| **Tabs** (`ui.tsx`) | `role="tablist"` + `role="tab"` + `role="tabpanel"` — correct pattern; but `aria-controls`/`aria-labelledby` missing in some usages |
| **Tooltip** (`ui.tsx`) | CSS-only (`[data-tooltip]`) — not accessible (no `role="tooltip"`, no keyboard trigger) |
| **Toast/Notice** (`ui.tsx`) | `role="status"` + `aria-live="polite"` — correct; `BannerStack` uses `aria-label="Active alerts"` — good |
| **StatusPill/StatusIndicator** | Used for everything (status, labels, categories, metadata) — semantic dilution; `aria-hidden="true"` on dots — correct |
| **Kbd** | Fixed `ariaLabel` prop required — all usages updated; good |

### 3.9 Empty, Loading, Error States

| State | Coverage | Quality |
|-------|----------|---------|
| **Empty** | CareerOverview, ResumeStudio, Applications, InterviewPrep, CareerMemory | Good: `EmptyState` component with icon, title, description, action |
| **Loading** | CV extraction, AI workflows, connection tests | `Spinner` + `LoadingState` — consistent but no skeleton screens for heavy lists |
| **Error** | Inline `FieldMessage`, `Notice` (error), Dialog errors | Consistent tone system (info/warning/error/success); but error copy varies in specificity |

---

## 4. Career Intelligence Navigation Recommendation

### Current Architecture: Left Nav Rail (7 sections)

```
Overview → Profile → Studio → Job Match → Applications → Interview → Memory
```

### Problems with Current Approach

1. **7 items exceeds Miller's Law (7±2)** — at capacity, no room for growth
2. **No hierarchy** — all sections equal weight, but user workflows are sequential
3. **Nav rail consumes 64px width** — significant horizontal space on laptop screens
4. **No contextual awareness** — "Memory" relevant only after using other sections
5. **Icons don't form a system** — GraduationCap, FileText, Target, Briefcase, Sparkles, ShieldCheck, Layers — mixed metaphors

### Option A: Progressive Disclosure Nav (Recommended)

**Structure:** Primary workflow (4 steps) + Secondary tools (collapsible)

```
┌─────────────────────────────────────────────┐
│  Career Intelligence                        │
├─────────────────────────────────────────────┤
│  1  Profile          ●●○○○○  [Enter]        │
│  2  Job Match        ○○○○○○  [Enter]        │
│  3  Resume Studio    ○○○○○○  [Enter]        │
│  4  Applications     ○○○○○○  [Enter]        │
├─────────────────────────────────────────────┤
│  ▼  Interview Prep                         │
│  ▼  Career Memory                          │
│  ▼  Settings & Sync                        │
└─────────────────────────────────────────────┘
```

**Rationale:** Matches the natural user journey (Profile → Match → Tailor → Apply). Progress indicators show completion. Secondary tools collapse by default. Keyboard: `1–4` for primary, `Tab` into secondary.

### Option B: Top Tab Bar (Mac-like)

**Structure:** Horizontal tabs at top of content area (like macOS Settings)

```
[Profile] [Job Match] [Studio] [Applications] [Interview] [Memory] [⋮ More]
```

**Pros:** Familiar macOS pattern; scales to ~8 tabs; visible all at once
**Cons:** Consumes vertical space; tabs don't act (HIG: tabs navigate, not act) — but here they do navigate

### Option C: Command Palette Primary (Power-user first)

**Structure:** Minimal persistent UI (back button + title); `⌘K` opens palette with all sections + actions

**Pros:** Maximum content space; extensible; power-user efficient
**Cons:** High learning curve; discoverability poor for new users

### Option D: Hybrid — Workflow Tabs + Contextual Sidebar

**Structure:** Top tabs for 4 main workflows; right sidebar shows contextual tools based on active tab

| Active Tab | Sidebar Shows |
|------------|---------------|
| Profile | Import CV, Sync to Persistent, Export Backup |
| Job Match | Recent Analyses, Saved Tailored Versions |
| Studio | Local ATS Check, Quantification, AI Workflows |
| Applications | Version Manager, Materials, Offers |

**Rationale:** Best of both — primary navigation visible, contextual actions accessible, scales with content.

### Recommendation: **Option A (Progressive Disclosure Nav)** for v1, with **Option D** as v2 evolution.

**Implementation notes:**
- Keep left rail but reduce to 4 primary + collapsible "More"
- Add progress rings (●●○○○○) per section based on data completeness
- Keyboard shortcuts: `⌘1–4` for primary sections
- Persist collapse state per user

---

## 5. AI-Generated Pattern Identification

The following patterns appear throughout the codebase and are hallmarks of LLM-generated UI code. They create visual noise and cognitive load without adding value.

### 5.1 Excessive StatusPill / StatusIndicator Usage

| Location | Count | Problem |
|----------|-------|---------|
| CareerOverview header | 2 | Headline + Market — neither is a status |
| CareerProfileEditor experience entries | N (per entry) | "Verified" on every row — redundant |
| ResumeStudio ATS checks | 10+ | Pass/Warn/Fail per check — use simple icons |
| JobMatchWorkspace evidence breakdown | 3 | Supported/Needs/Missing — good triage but pill overkill |
| CareerMemoryPanel facts/achievements | 2 per row | Verification status + Include in AI — Switch already shows inclusion |
| LivePanel status area | 4+ simultaneous | Listening, Transcribing, AI Ready, Rolling Summary — consolidate |
| Overlay header | 2 | Session state + Transcription state — merge |

**Fix:** Reserve `StatusPill` for **system state only** (connected, error, syncing, processing). Use plain text + icon for categories, labels, metadata.

### 5.2 Eyebrow Text (Small uppercase labels above content)

| Location | Example | Problem |
|----------|---------|---------|
| CareerOverview metric cards | "Layer 1 · Career Source of Truth" | Redundant with card content |
| Settings sections | "Workspace", "AI", "Input" (in nav) | Nav already shows this |
| ResumeStudio toolbar | "Active Resume Draft" | Title already says this |
| JobMatchWorkspace | "Target Job Description" | Self-evident |

**Fix:** Remove eyebrow text unless it disambiguates visually similar sections. Use hierarchy (size/weight) instead.

### 5.3 Cards-in-Cards (Nested bordered containers)

| Location | Nesting Depth |
|----------|---------------|
| CareerProfileEditor | Card → Card (import preview) → Card (conflict item) |
| ResumeStudio | Card (toolbar) → Card (ATS results) → Card (check item) |
| ApplicationsWorkspace | Card (versions) → Card (version) → Card (snapshot history) |
| SettingsPanel | Card (section) → Card (SettingGroup) → Card (nested group) |

**Fix:** Maximum 1 card level. Use spacing, dividers, or background tint (`bg-bg-subtle`) for grouping instead.

### 5.4 Decorative Icons (Icons without semantic purpose)

| Location | Icon | Why Decorative |
|----------|------|----------------|
| CareerOverview metric cards | Layers, ShieldCheck, FileText | Don't clarify metric; purely decorative |
| OnboardingModal stepper | Cpu, Mic, Sparkles | Step labels already clear |
| CareerProfileEditor section headers | Briefcase, GraduationCap, etc. | Section titles self-explanatory |
| ResumeStudio workflow selector | Sparkles on every AI button | "AI" already in label |
| Overlay header | Multiple icons in 48px | Clutter |

**Fix:** Icons only when: (a) icon-only button with aria-label, (b) status indicator with meaning, (c) navigating to iconic concept (e.g., "Download"). Remove otherwise.

### 5.5 Borders as Layout Crutch

**Pattern:** `border border-line-subtle` on virtually every Card, div, section

**Count:** 200+ occurrences in career components alone

**Fix:** Use spacing scale (Ma) and background hierarchy (`bg-bg-app` → `bg-bg-surface` → `bg-bg-elevated`) instead. Reserve borders for: input focus, selected state, modal boundaries.

### 5.6 Gradients (Rare but present)

**Locations:** `bg-accent-tint` (solid, not gradient), `animate-pulse-soft` on dots — no true gradients found. **Good.**

### 5.7 Generic Copy

| Location | Copy | Better Alternative |
|----------|------|-------------------|
| Onboarding step 3 | "Ask a sample question below without starting a live call" | "Try Eave with a practice question" |
| CareerOverview empty | "Build your verified career source of truth" | "Import your resume or add roles manually" |
| ResumeStudio placeholder | "Paste a resume draft, import a CV in Career Profile, or build from your verified career records…" | "Paste a resume or build from your Career Profile" |
| Settings sections | "Configure how Eave captures and processes audio" | "Audio Input" (short) + tooltip for detail |

**Fix:** Write for scanning. Front-load keywords. Cut filler.

---

## 6. Design System Consistency Review

### 6.1 Design Tokens (CSS Variables → Tailwind-like Classes)

**Current:** `src/renderer/src/index.css` defines ~80 CSS custom properties (`--color-*`, `--space-*`, `--radius-*`, `--font-*`, `--shadow-*`, `--z-*`, `--focus-ring`)

**Gap:** No TypeScript token map. Components use raw values (`text-[13.5px]`, `rounded-xl`, `p-3.5`) instead of semantic tokens.

**Recommendation:** Create `src/renderer/src/lib/tokens.ts` mapping CSS vars to semantic names:

```ts
export const tokens = {
  color: {
    bg: { app: 'var(--color-bg-app)', surface: 'var(--color-bg-surface)', elevated: 'var(--color-bg-elevated)', popover: 'var(--color-bg-popover)', subtle: 'var(--color-bg-subtle)' },
    text: { primary: 'var(--color-text-primary)', secondary: 'var(--color-text-secondary)', muted: 'var(--color-text-muted)', inverse: 'var(--color-text-inverse)' },
    border: { subtle: 'var(--color-border-subtle)', default: 'var(--color-border-default)', strong: 'var(--color-border-strong)', focus: 'var(--focus-ring)' },
    status: { success: 'var(--color-success)', warning: 'var(--color-warning)', error: 'var(--color-error)', accent: 'var(--color-accent)' },
  },
  space: { 1: 'var(--space-1)', 2: 'var(--space-2)', 3: 'var(--space-3)', 4: 'var(--space-4)', 5: 'var(--space-5)', 6: 'var(--space-6)', 8: 'var(--space-8)', 10: 'var(--space-10)' },
  radius: { sm: 'var(--radius-sm)', md: 'var(--radius-md)', lg: 'var(--radius-lg)', xl: 'var(--radius-xl)', full: 'var(--radius-full)' },
  type: { xs: 'var(--text-xs)', sm: 'var(--text-sm)', base: 'var(--text-base)', lg: 'var(--text-lg)', xl: 'var(--text-xl)', '2xl': 'var(--text-2xl)' },
  shadow: { popover: 'var(--shadow-popover)', dialog: 'var(--shadow-dialog)', card: 'var(--shadow-card)' },
  transition: { fast: 'var(--transition-fast)', normal: 'var(--transition-normal)' },
} as const;
```

### 6.2 Typography Scale

**Current (ad-hoc):**
- `text-[11px]` / `text-[11.5px]` / `text-[12px]` / `text-[12.5px]` / `text-[13px]` / `text-[13.5px]` / `text-[14px]` / `text-[15.5px]` / `text-[16px]` / `text-[18px]`
- Weights: `font-medium` (500), `font-semibold` (600) — no `font-normal` (400) or `font-bold` (700) used

**Recommended Scale (macOS-aligned):**

| Token | Size | Weight | Line Height | Use Case |
|-------|------|--------|-------------|----------|
| `display` | 28px | 600 | 1.2 | Modal titles (rare) |
| `title1` | 18px | 600 | 1.3 | Page/section headers |
| `title2` | 15px | 600 | 1.35 | Card headers |
| `title3` | 13px | 600 | 1.4 | Subsection headers |
| `body` | 13px | 400 | 1.5 | Primary body text |
| `bodyStrong` | 13px | 500 | 1.5 | Emphasized body |
| `callout` | 12px | 400 | 1.5 | Secondary text, descriptions |
| `caption1` | 11px | 400 | 1.4 | Metadata, timestamps |
| `caption2` | 10px | 400 | 1.4 | Fine print, keyboard shortcuts |

**Line height rule:** ≥1.5 for body text (WCAG 2.1); current `leading-relaxed` (1.625) is good.

### 6.3 Spacing System

**Current:** Ad-hoc `p-3`, `p-3.5`, `p-4`, `p-5`, `p-6`, `gap-1.5`, `gap-2`, `gap-2.5`, `gap-3`, `gap-3.5`, `gap-4`

**Recommended:** 4px base unit → `space-1` (4px) through `space-10` (40px)

| Token | Value | Use Case |
|-------|-------|----------|
| `space-1` | 4px | Icon gaps, inline element spacing |
| `space-2` | 8px | Button internal padding, form field gaps |
| `space-3` | 12px | Card internal padding (default) |
| `space-4` | 16px | Section gaps, card-to-card |
| `space-5` | 20px | Major section separation |
| `space-6` | 24px | Page margins, modal padding |
| `space-8` | 32px | Large layout gaps |
| `space-10` | 40px | Full-screen section breaks |

**Card padding standard:** `space-3` (12px) — currently `p-3.5` (14px) and `p-4` (16px) mixed.

### 6.4 Component Variant Consistency

| Component | Current Variants | Issues |
|-----------|-----------------|--------|
| **Button** | primary, secondary, ghost, destructive, outline | `outline` unused; `destructive` only in CareerMemory reset — good |
| **IconButton** | size: xs/sm/md/lg; variant: none | No variant system; all same style |
| **Input/Textarea** | error state via `error` prop | No `success` or `warning` state |
| **Select** | Native select styled | Inconsistent focus ring; some lack `FOCUS_RING` |
| **Combobox** | Custom, single implementation | No `multiple` or `searchable` variants |
| **Switch** | Single style | Good |
| **Tabs** | Single style (underline) | Good |
| **Card** | variant: surface/tint/border | `tint` used only in CareerOverview empty state — unclear semantics |
| **StatusPill** | tone: neutral/accent/success/warning/error | Overused (see §5.1) |
| **Notice** | tone: info/warning/error/success; compact | Good |
| **Dialog** | Single style | Good |
| **Popover** | Single style | Role confusion (see §3.8) |

### 6.5 Icon System

**Current:** `src/renderer/src/components/icons.tsx` — 50+ inline SVG components, each with hardcoded `strokeWidth={1.5}` (`ICON_STROKE`)

**Issues:**
- No size tokens (sizes: 12, 13, 14, 15, 16, 18, 20, 64 used ad-hoc)
- No `currentColor` enforcement — some use `className="text-accent-text"` others inherit
- No icon naming convention (some `PascalCase`, some `camelCase`)

**Recommendation:** Standardize on 4 sizes (12, 16, 20, 24) matching touch targets. All icons `stroke="currentColor"`, size via `width/height` props.

---

## 7. Accessibility & Interaction Findings

### 7.1 Navigation Predictability

| Issue | Location | Severity |
|-------|----------|----------|
| ControlApp header: 7 controls, no logical grouping | `ControlApp.tsx` | High |
| CareerWorkspace nav rail: buttons act as tabs but no `role="tablist"` | `CareerWorkspace.tsx` | High |
| Overlay: no keyboard access from Control Window | Cross-window | Medium |
| Settings nav: no search, no "jump to section" | `SettingsPanel.tsx` | Medium |

### 7.2 Action Discoverability

| Issue | Location | Severity |
|-------|----------|----------|
| LivePanel composer: no shortcut hint (`Enter` to send) | `LivePanel.tsx` | High |
| Overlay opacity/font sliders: no labels, no value display | `OverlayApp.tsx` | Critical |
| CareerProfileEditor: merge mode radio group hidden until checkbox checked | `CvImportModal.tsx` | Medium |
| ResumeStudio: 11 workflows in Combobox with no descriptions | `ResumeStudio.tsx` | High |
| ApplicationsWorkspace: snapshot restore buttons at `text-[11px]` | `ApplicationsWorkspace.tsx` | Medium |

### 7.3 State Clarity

| Issue | Location | Severity |
|-------|----------|----------|
| LivePanel: 4+ simultaneous status pills | `LivePanel.tsx` | High |
| CareerMemoryPanel: Switch label duplicates row content | `CareerMemoryPanel.tsx` | Medium |
| ResumeStudio: AI workflow running state shows spinner but no progress | `WorkflowOutputCard.tsx` | Medium |
| Overlay: click-through mode no visual indicator beyond icon toggle | `OverlayApp.tsx` | Medium |

### 7.4 Destructive Confirmations

| Action | Confirmation | Severity |
|--------|--------------|----------|
| Archive resume version | Inline button (no dialog) | Medium — should confirm |
| Delete experience/skill/metric/education/project | Inline button (no dialog) | Medium — should confirm |
| Reject career suggestion | Inline button (no dialog) | Low — reversible |
| Reset all Career Data | Dialog with `variant="destructive"` | **Good** |
| Delete CV import proposal | "Choose another file" button | **Good** (non-destructive) |

### 7.5 Dialog Consistency

| Dialog | Pattern | Issues |
|--------|---------|--------|
| OnboardingModal | Custom `Dialog` component | Stepper `role="tab"` missing `aria-controls` |
| CvImportModal | Custom modal div | Correct `role="dialog" aria-modal="true"` |
| CareerMemoryPanel reset | `Dialog` component | Good |
| Settings (none) | — | Settings uses inline saves — no dialogs |

### 7.6 Keyboard Navigation

| Component | Support | Gaps |
|-----------|---------|------|
| **ControlApp header** | Tab order logical | No shortcuts for primary actions |
| **CareerWorkspace nav** | Arrow keys not supported | Should support ←/→ or ↑/↓ |
| **Combobox** | ↑/↓, Enter, Escape | No type-ahead, no Home/End |
| **Tabs** | ←/→, Home/End | Good |
| **Radio group (merge mode)** | ←/→ implemented | Good |
| **Slider (RangeField)** | Native arrow keys | No value announcement |
| **Overlay header** | Buttons reachable | Drag region intercepts mousedown |

### 7.7 Focus Management

| Scenario | Current | Required |
|----------|---------|----------|
| Modal open | Focus close button | ✅ Good |
| Modal close | Restore trigger | ✅ Good |
| Tab change (Career) | Focus content panel | ❌ Missing |
| Stepper change (Onboarding) | Focus first input | ❌ Missing |
| AI workflow complete | Focus extra actions | ❌ Missing |
| Overlay open | Focus overlay content | ❌ Missing |

### 7.8 Screen Reader Support

| Element | ARIA | Status |
|---------|------|--------|
| **StatusPill dot** | `aria-hidden="true"` | ✅ Good |
| **IconButton** | `aria-label` required | ✅ Enforced |
| **Combobox** | `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant` | ✅ Mostly |
| **Tabs** | `role="tablist/tab/tabpanel"` | ⚠️ Missing `aria-controls`/`aria-labelledby` |
| **Switch** | Native `<input type="checkbox" role="switch">` | ✅ Good |
| **Slider** | Native `<input type="range">` | ⚠️ No `aria-valuetext` |
| **Toast/Notice** | `role="status" aria-live="polite"` | ✅ Good |
| **Dialog** | `role="dialog" aria-modal="true" aria-labelledby` | ✅ Good |
| **Drop zone** | `role="region" aria-label` | ✅ Good |
| **Tooltip** | None (CSS-only) | ❌ Critical — not accessible |

### 7.9 Form Validation & Error Handling

| Pattern | Coverage |
|---------|----------|
| Inline `FieldMessage` (error/warning) | Good — used consistently |
| Input `error` prop → `aria-invalid` + border | Good |
| Required field indication | Inconsistent — some have `*`, some don't |
| Validation on blur vs submit | Mixed — mostly on change |
| Error summary at top of form | Missing — no pattern |

### 7.10 Empty States

| Screen | Empty State Component | Quality |
|--------|----------------------|---------|
| CareerOverview | `Card variant="tint"` with CTA | **Excellent** — model for others |
| ResumeStudio | `Notice` in Card | Good |
| Applications (versions) | `Notice` in Card | Good |
| InterviewPrep | None (shows generator directly) | Acceptable |
| CareerMemory (suggestions) | `Notice` in Card | Good |
| CareerMemory (facts) | None (empty list) | Poor — no guidance |

### 7.11 Loading States

| Trigger | Indicator | Quality |
|---------|-----------|---------|
| CV extraction | `Spinner` + text in drop zone | Good |
| AI workflow run | `Spinner` + "Running via {provider}" | Good — shows provider |
| Connection test | Button `loading` prop | Good |
| Settings save | None (auto-save) | Risk — no feedback |
| Overlay content | None (streams in) | Acceptable |

### 7.12 Responsive Layouts

**Context:** Electron desktop app — minimum window ~900×600, typical 1200×800+

| Viewport | Control Window | Career Workspace | Overlay |
|----------|----------------|------------------|---------|
| **Narrow (<1000px)** | Header wraps; composer full-width | Nav rail collapses to icons? (not implemented) | Fixed width ~360px — OK |
| **Standard** | Good | Good | Good |
| **Wide (>1600px)** | Excessive whitespace in transcript | Content panel max-width? (not enforced) | N/A |

**Gap:** No responsive breakpoints defined. CareerWorkspace nav rail doesn't collapse. SettingsPanel nav doesn't collapse.

---

## 8. Performance Concerns

### 8.1 Re-render Cascades

| Component | Trigger | Impact |
|-----------|---------|--------|
| **ControlApp** | Any store change (session, settings, career) | Re-renders entire header + active panel |
| **CareerWorkspace** | Any career store change | Re-renders all 7 section components (even inactive) |
| **SettingsPanel** | Any setting change | Re-renders all 13 section components |
| **LivePanel** | Transcript updates (per token) | `AnswerMarkdown` re-renders full conversation |

**Mitigation needed:** React.memo on section components; selector granularity in Zustand; virtualized transcript.

### 8.2 Markdown Rendering (`AnswerMarkdown.tsx`)

- **Current:** `remark` + `rehype` + custom components per render
- **Issue:** Full re-parse on every token delta during streaming
- **Fix:** Incremental rendering; memoize parsed AST; use `react-markdown` with `components` prop

### 8.3 Heavy Screens

| Screen | Complexity | Risk |
|--------|------------|------|
| CareerProfileEditor | 868 lines, 12+ sections, 50+ state variables | High — consider code splitting |
| ApplicationsWorkspace | 708 lines, 6 sub-tabs, offer calculator | Medium |
| ResumeStudio | 389 lines, diff viewer, 11 workflows | Medium |

### 8.4 Animation Performance

| Animation | Implementation | Concern |
|-----------|----------------|---------|
| `animate-popover` (modals) | CSS keyframes | Good |
| `animate-pulse-soft` (status dots) | CSS keyframes, runs continuously | Multiple simultaneous = composite layer thrashing |
| Overlay drag | `requestAnimationFrame` + transform | Good |
| Smart scroll | `scrollIntoView` + behavior:smooth | Good |

**Fix:** Reduce concurrent pulse animations; use `will-change: transform` on draggable elements.

### 8.5 Icon Dependencies

- 50+ inline SVG components in `icons.tsx` — all bundled
- No tree-shaking (all imported in `ui.tsx` barrel)
- **Fix:** Split into `icons/` directory with individual exports; lazy-load rarely used

### 8.6 Data Processing in Render

| Location | Operation | Frequency |
|----------|-----------|-----------|
| CareerOverview | `countPopulatedProfileFields`, `filter` on versions | Every render |
| CareerProfileEditor | `career.experience.map`, `skills.map`, etc. | Every render |
| JobMatchWorkspace | `analyzeJobDescriptionLocal` on button click | User-triggered — OK |
| ResumeStudio | `analyzeResumeAtsLocal`, `findQuantificationOpportunities` | User-triggered — OK |
| ApplicationsWorkspace | `compareJobOffersLocal` on button click | User-triggered — OK |

**Fix:** Memoize derived data with `useMemo` or move to selectors.

### 8.7 Overlay Update Frequency

- Transcript updates: per token (streaming) → `AnswerMarkdown` re-render
- Suggested answer: per token → full re-render
- Status pills: per state change
- **Risk:** Overlay is always-on-top; forced composite layer; 60fps target

**Fix:** Virtualize transcript; debounce answer updates to 100ms; use `canvas` or `OffscreenCanvas` for streaming text (investigate).

---

## 9. Prioritized Recommendations

### Critical (Do First — Accessibility & Usability Blockers)

| # | Recommendation | Effort | Impact |
|---|----------------|--------|--------|
| 1 | **Fix Tooltip accessibility** — replace CSS-only with `role="tooltip"`, `aria-describedby`, keyboard trigger | 2 days | Screen reader users can access all tooltip content |
| 2 | **Overlay sliders** — add `<label>`, `aria-valuetext`, keyboard support, value display | 2 days | Overlay usable by keyboard/screen reader |
| 3 | **Consolidate LivePanel status** — single compound indicator replacing 4+ pills | 3 days | Reduces cognitive load; clearer system state |
| 4 | **Focus management on tab/step change** — CareerWorkspace, OnboardingModal, AI workflow completion | 3 days | Keyboard users don't lose focus |
| 5 | **Draggable header exclusion** — Overlay header buttons must not receive drag mousedown | 1 day | Buttons inside draggable region work |

### High (Design System & Major UX)

| # | Recommendation | Effort | Impact |
|---|----------------|--------|--------|
| 6 | **Create design token system** (`tokens.ts`) + migrate all components | 1 week | Consistency; theming; maintainability |
| 7 | **Implement Progressive Disclosure Nav (Option A)** for CareerWorkspace | 1 week | Navigation clarity; scalability |
| 8 | **Reduce StatusPill usage by 70%** — reserve for system state only | 3 days | Visual calm; faster scanning |
| 9 | **Remove eyebrow text** across all screens | 2 days | Cleaner hierarchy |
| 10 | **Flatten cards-in-cards** — max 1 card level, use spacing/tint | 1 week | Visual simplicity |
| 11 | **Add keyboard shortcuts** — `⌘1–4` Career sections, `⌘Enter` send, `⌘K` command palette | 1 week | Power user efficiency |
| 12 | **Virtualize transcript** in LivePanel and Overlay | 1 week | Performance at scale |

### Medium (Polish & Consistency)

| # | Recommendation | Effort | Impact |
|---|----------------|--------|--------|
| 13 | **Standardize typography scale** — 9 tokens, replace all ad-hoc sizes | 3 days | Visual rhythm |
| 14 | **Standardize spacing scale** — 8 tokens, replace all ad-hoc padding/gaps | 3 days | Layout consistency |
| 15 | **Icon system overhaul** — 4 sizes, `currentColor`, tree-shakeable | 3 days | Bundle size; consistency |
| 16 | **Settings search/filter** in nav rail | 2 days | Discoverability |
| 17 | **ResumeStudio/JobMatch shared AI Result + Diff component** | 3 days | DRY; consistency |
| 18 | **Destructive action confirmations** for archive/delete in Career | 2 days | Data safety |
| 19 | **Empty state for CareerMemory facts** — guidance to add first fact | 1 day | Onboarding |
| 20 | **Overlay cross-window focus** — `⌘\` toggles and focuses | 2 days | Workflow integration |

### Low (Nice to Have)

| # | Recommendation | Effort | Impact |
|---|----------------|--------|--------|
| 21 | **Command palette** (`⌘K`) for all actions | 1 week | Power users |
| 22 | **Skeleton screens** for heavy lists (Career, Settings) | 2 days | Perceived performance |
| 23 | **Responsive breakpoints** for CareerWorkspace nav collapse | 3 days | Narrow windows |
| 24 | **Settings unsaved indicator** (even with auto-save) | 2 days | User confidence |
| 25 | **Keyboard shortcut hints** in tooltips/context menus | 2 days | Discoverability |

---

## 10. Proposed Information Architecture

### 10.1 Top-Level (Control Window)

```
Eave Control Window
├── Session (Live Interview)
│   ├── Conversation Transcript
│   ├── Suggested Answer
│   └── Composer
├── Career Intelligence
│   ├── 1. Profile ← Primary workflow start
│   ├── 2. Job Match
│   ├── 3. Resume Studio
│   ├── 4. Applications
│   └── More ▼
│       ├── Interview Prep
│       ├── Career Memory
│       └── Sync & Backup
├── Settings
│   ├── Workspace
│   ├── AI
│   ├── Input
│   ├── Context
│   ├── Preferences
│   └── Help
└── Overlay Toggle (floating window)
```

### 10.2 Career Intelligence — Section Detail

| Section | Purpose | Primary Actions | Secondary (Collapsible) |
|---------|---------|-----------------|------------------------|
| **1. Profile** | Structured career source of truth | Import CV, Add role/skill/metric, Sync to Persistent | Export JSON, Restore JSON, Source CVs |
| **2. Job Match** | Analyze JD against verified records | Paste/Import JD, Analyze Locally, AI Deep Analysis, Generate Tailored | Save to Session Context, View History |
| **3. Resume Studio** | Edit, optimize, export resumes | Version selector, Local ATS/Metrics, AI Workflows, Save Snapshot | Export MD/HTML/TXT, Compare Versions |
| **4. Applications** | Manage versions, materials, offers | Versions (status/history), Cover Letter, LinkedIn, Case Studies, References, Offers | Version Compare, AI Compare Strategy |
| **Interview Prep** | STAR stories & practice questions | Generate Prep, Load to Session, Save Prep Pack | View Saved Preps |
| **Career Memory** | Control AI injection, review suggestions | Enable Injection, Allow External AI, Mode toggles, Context budget | Review Queue, Confirmed Facts, Reset |
| **Sync & Backup** | Data portability | Export Career JSON, Import JSON, Sync Persistent Profile | Auto-sync toggle (future) |

### 10.3 Overlay (Floating Window)

```
Overlay
├── Header (draggable)
│   ├── App Icon + Session State
│   ├── Opacity Slider (labeled)
│   ├── Font Size Slider (labeled)
│   ├── Click-Through Toggle
│   └── Close
├── Content
│   ├── Conversation Transcript (virtualized)
│   └── Suggested Answer (streaming)
└── Previous Answers (Disclosure)
```

### 10.4 Modals & Overlays

| Trigger | Type | Purpose |
|---------|------|---------|
| First run | OnboardingModal (Dialog) | 3-step setup |
| Career → Import CV | CvImportModal (Dialog) | Extract, review, merge |
| Settings → Reset Career | Dialog (destructive) | Confirm reset |
| Career → Delete items | Inline (no dialog) — **change to Dialog** | Confirm delete |
| Any → AI consent | CareerConsentPrompt (inline in WorkflowOutputCard) | Approve external AI |

---

## 11. Visual Design Principles (Kanso, Shibui, Ma)

### 11.1 Kanso (Simplicity) — "Eliminate the non-essential"

**Applied to Eave:**
- One status indicator per context (not 4)
- One card style (not surface/tint/border variants)
- One button hierarchy (primary/secondary/ghost — destructive only for irreversible)
- No decorative icons — every icon earns its place
- No eyebrow text — hierarchy via type scale
- No borders for grouping — use space

**Checklist for every screen:**
- [ ] Can I remove one element without loss?
- [ ] Is every color conveying unique meaning?
- [ ] Is every border necessary?
- [ ] Are there multiple ways to do the same thing?

### 11.2 Shibui (Subtle Refinement) — "Beauty in restraint"

**Applied to Eave:**
- Focus ring: the single brand moment — `--focus-ring` color, 2px, consistent everywhere
- Transitions: 150ms ease-out for all state changes (hover, focus, open, close)
- Shadows: 2 elevations only (card, popover/dialog) — no more
- Typography: 9 tokens, each with precise size/weight/line-height
- Spacing: 8 tokens, multiples of 4px
- Icons: 4 sizes, stroke=1.5, `currentColor`, optical alignment

**Quality bar:**
- [ ] Hover/focus/active states feel identical across all buttons
- [ ] Focus ring never clipped, never missing
- [ ] Text reads at 200% zoom without horizontal scroll
- [ ] Dark mode is not "inverted light mode" — semantic colors work

### 11.3 Ma (Intentional Negative Space) — "Space gives meaning"

**Applied to Eave:**
- Card padding: 16px (space-4) standard — content breathes
- Section gaps: 24px (space-6) — clear visual separation
- Inline gaps: 8px (space-2) — related elements grouped
- No "card soup" — max 1 card depth per view
- Lists use space, not borders, between items
- Modals/Overlay: 24px margin from viewport edge

**Layout rule:** "Group by proximity, separate by space, never by box."

### 11.4 Color Semantics (Strict)

| Semantic Role | Light | Dark | Usage |
|---------------|-------|------|-------|
| `--color-bg-app` | Base background | Base background | Window root |
| `--color-bg-surface` | Cards, panels | Cards, panels | Primary containers |
| `--color-bg-elevated` | Hover, active | Hover, active | Interactive elevation |
| `--color-bg-popover` | Modals, dropdowns | Modals, dropdowns | Overlay layer |
| `--color-bg-subtle` | Alternating rows, secondary grouping | Same | Subtle distinction |
| `--color-text-primary` | Headings, body | Headings, body | Primary content |
| `--color-text-secondary` | Descriptions, secondary | Same | Supporting content |
| `--color-text-muted` | Metadata, placeholders | Same | Tertiary content |
| `--color-border-subtle` | Dividers, input borders | Same | Structure |
| `--color-border-default` | Selected, focused | Same | Emphasis |
| `--color-border-strong` | Error, critical | Same | High emphasis |
| `--focus-ring` | **Brand color** | **Brand color** | **Single focus indicator** |
| `--color-accent` | Primary actions, links | Primary actions, links | **Only interactive accent** |
| `--color-success` | Confirmed, online | Confirmed, online | Positive state |
| `--color-warning` | Needs review, estimate | Needs review, estimate | Caution state |
| `--color-error` | Destructive, failed | Destructive, failed | Negative state |

**Rule:** Accent color (`--color-accent`) appears **only** on: primary buttons, focused inputs, active toggle, selected tab, links. Never on decorative elements.

---

## Appendix: Component Audit Checklist

### UI Components (`ui.tsx`) — Status

| Component | A11y | Tokens | Variants | Notes |
|-----------|------|--------|----------|-------|
| Button | ✅ | ❌ | ✅ | Good |
| IconButton | ✅ | ❌ | ❌ | Needs variant system |
| Input/Textarea | ✅ | ❌ | ⚠️ | No success/warning state |
| Select | ⚠️ | ❌ | ❌ | Inconsistent focus ring |
| Combobox | ✅ | ❌ | ❌ | No type-ahead |
| Switch | ✅ | ❌ | ✅ | Good |
| Tabs | ⚠️ | ❌ | ✅ | Missing aria-controls |
| Dialog | ✅ | ❌ | ✅ | Good |
| Popover | ❌ | ❌ | ❌ | Role confusion |
| Tooltip | ❌ | ❌ | ❌ | **Critical — CSS only** |
| Toast/Notice | ✅ | ❌ | ✅ | Good |
| StatusPill | ✅ | ❌ | ✅ | **Overused** |
| Kbd | ✅ | ❌ | ✅ | Fixed ariaLabel |
| RangeField | ⚠️ | ❌ | ❌ | No ARIA valuetext |
| ToggleRow/ShortcutRow | ✅ | ❌ | ✅ | Good |
| SectionShell/SettingGroup | ✅ | ❌ | ✅ | Good |
| Card | ✅ | ❌ | ⚠️ | Variant semantics unclear |
| EmptyState/Skeleton/LoadingState | ✅ | ❌ | ✅ | Good |
| SectionHeading | ✅ | ❌ | ✅ | Good |
| BannerStack | ✅ | ❌ | ✅ | Good |
| Spinner | ✅ | ❌ | ✅ | Good |

### Career Components — Status

| Component | Lines | Sections | A11y | Perf | Refactor Priority |
|-----------|-------|----------|------|------|-------------------|
| CareerWorkspace | 400+ | 1 | ⚠️ | ⚠️ | High (nav rewrite) |
| CareerOverview | 220 | 1 | ✅ | ✅ | Low |
| CareerProfileEditor | 868 | 12 | ⚠️ | ❌ | **Critical (split)** |
| ResumeStudio | 389 | 1 | ⚠️ | ⚠️ | High (extract diff) |
| JobMatchWorkspace | 339 | 1 | ✅ | ✅ | Medium |
| ApplicationsWorkspace | 708 | 6 | ⚠️ | ⚠️ | High (split tabs) |
| InterviewPrepWorkspace | 213 | 1 | ✅ | ✅ | Low |
| CareerMemoryPanel | 444 | 1 | ✅ | ✅ | Low |

---

**End of Audit Document**

*This audit is complete as of 2026-12-04. No implementation changes have been made. Next step: stakeholder review and prioritization.*