# Overlay Architecture

This document describes the floating overlay window architecture for Eave, covering its data flow, security model, rendering pipeline, and desktop integration.

## Overview

The overlay is a frameless, always-on-top Electron `BrowserWindow` that displays AI-suggested answers during calls. It receives presentation-only state from the control window via IPC, never directly accessing sensitive data or making network requests.

```
┌─────────────────────────────────────────────────────────────────┐
│                      CONTROL WINDOW (Renderer)                  │
│  ┌─────────────────┐    ┌─────────────────┐                    │
│  │ Live Session    │    │ Settings Store  │                    │
│  │ (Zustand)       │    │ (Zustand)       │                    │
│  └────────┬────────┘    └────────┬────────┘                    │
│           │                      │                             │
│           ▼                      ▼                             │
│  ┌─────────────────────────────────────────┐                  │
│  │         IPC: overlay:push               │                  │
│  │  (OverlaySyncPayload - presentation)    │                  │
│  └────────────────────┬────────────────────┘                  │
└───────────────────────│───────────────────────────────────────┘
                        │
                        ▼
┌─────────────────────────────────────────────────────────────────┐
│                      MAIN PROCESS                               │
│  ┌─────────────────────────────────────────┐                  │
│  │         IPC: overlay:sync (relay)       │                  │
│  └────────────────────┬────────────────────┘                  │
└───────────────────────│───────────────────────────────────────┘
                        │
                        ▼
┌─────────────────────────────────────────────────────────────────┐
│                    OVERLAY WINDOW (Renderer)                    │
│  ┌─────────────────┐    ┌─────────────────┐                    │
│  │ OverlaySync     │    │ Overlay Settings│                    │
│  │ (local state)   │    │ (from main)     │                    │
│  └────────┬────────┘    └────────┬────────┘                    │
│           │                      │                             │
│           ▼                      ▼                             │
│  ┌─────────────────────────────────────────┐                  │
│  │        React Rendering                  │                  │
│  │  (AnswerMarkdown, Status, History)      │                  │
│  └─────────────────────────────────────────┘                  │
└─────────────────────────────────────────────────────────────────┘
```

## Data Flow

### 1. Control → Main → Overlay Push

The control window pushes state changes via `overlay:push` IPC. The main process relays this to the overlay renderer via `overlay:sync`.

**Payload (`OverlaySyncPayload`):**
```typescript
interface OverlaySyncPayload {
  listening: boolean;           // Audio capture active
  transcribing: boolean;        // STT processing
  status: string;               // Human-readable status
  error: string | null;         // Sanitized error message
  lastQuestion: string;         // Current question/utterance
  answer: string;               // AI-generated answer
  answering: boolean;           // LLM streaming in progress
  provider: string;             // Provider identifier (display only)
  persona: string;              // Active persona (display only)
  previousAnswers: OverlayPreviousAnswer[];  // History
  sessionId?: string | null;    // For debugging only
  sessionGeneration?: number;   // Stale message rejection
  sessionState?: SessionLifecycleState;      // Session lifecycle
}
```

### 2. Session Generation Guards

Each session has a monotonically increasing `sessionGeneration` number. The overlay maintains `lastAcceptedGeneration` and rejects any incoming payload with a lower or equal generation (unless undefined for backward compatibility).

```typescript
// shared/sessionSync.ts
export function shouldAcceptOverlaySync(
  incoming: OverlaySyncPayload,
  lastAcceptedGeneration: number
): boolean {
  if (incoming.sessionGeneration === undefined) return true;
  return incoming.sessionGeneration >= lastAcceptedGeneration;
}
```

This prevents:
- Stale answers from previous sessions appearing
- Race conditions between rapid session restarts
- Answers from cancelled LLM requests

### 3. Settings Synchronization

Overlay-specific settings are fetched once on mount and updated via `settings:changed` events:
- `opacity` (0.72–1.0, clamped for readability)
- `fontSize` (12–18px, stepped)
- `clickThrough` (boolean)
- `contentProtection` (boolean)
- `visibleOnAllWorkspaces` (boolean)
- `neverStealFocus` (boolean)

Settings changes are persisted via `settings:set` IPC to the main process.

## Security Model

### Data Minimization

The overlay receives **presentation-only data**:
- No API keys, endpoints, or credentials
- No raw audio or transcripts beyond the current question
- No user profile, resume, or job description
- No conversation history beyond `previousAnswers` (question + answer only)

### Error Sanitization

All error messages passed to the overlay go through `sanitizeErrorText()` which redacts:
- API keys (sk-*, Bearer tokens)
- URLs with credentials
- File paths that may contain user info
- Stack traces

```typescript
// OverlayApp.tsx
function sanitizeOverlayError(error: string | null): string | null {
  if (!error) return null;
  return sanitizeErrorText(error);
}
```

### No Persistent Storage

The overlay maintains no localStorage, IndexedDB, or file system access. All state is ephemeral and derived from the control window push.

### Click-Through Recovery

When click-through mode is enabled, the window ignores mouse events. Recovery mechanisms:
- Global hotkey (`⌘+Shift+C` / `Ctrl+Shift+C`)
- System tray menu
- Automatic disable on overlay hide

The hotkey is registered in the main process and works even when the overlay has focus.

## Rendering Pipeline

### Component Structure

```
OverlayApp
├── Header (drag region, brand, persona, controls popover)
│   ├── Drag handle (GripVertical)
│   ├── EaveBrandTile
│   ├── Persona badge
│   └── Controls Popover
│       ├── Opacity slider (live preview + debounced commit)
│       ├── Font size stepper (buttons + slider)
│       ├── Click-through toggle
│       ├── Content protection toggle
│       └── Visible on all workspaces toggle
├── Status Bar (unified, aria-live="polite")
│   ├── StatusIndicator (icon + label, tiered priority)
│   └── Quick actions (Answer, Copy)
├── Notices (click-through recovery, errors)
├── Body (scrollable, smart-scroll)
│   ├── Question context (accent tint card)
│   ├── Answer / Streaming skeleton / Empty state
│   └── Previous Answers (Disclosure component)
├── Jump-to-latest button (appears when scrolled up during streaming)
├── Live region (sr-only, aria-live="polite")
└── ToastViewport
```

### Smart Scroll

During streaming, the overlay auto-scrolls to bottom unless the user has scrolled up to read. A "Jump to latest" button appears when scrolled away from bottom.

```typescript
const onBodyScroll = useCallback(() => {
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  const nearBottom = distanceFromBottom < 48;
  stickToBottomRef.current = nearBottom;
  setShowJumpLatest(!nearBottom && state.answering);
}, [state.answering]);
```

### Streaming Skeleton

While `answering === true && answer === ""`, skeleton lines simulate the incoming answer structure, reducing perceived latency.

### AnswerMarkdown

Markdown rendering with:
- Headings (h1–h3), paragraphs, lists (ul/ol)
- Inline code, bold, italic
- Fenced code blocks with copy button
- Streaming cursor (`animate-caret`) on last block
- Compact mode for history entries

## Desktop Integration

### Window Configuration

```typescript
// Main process - overlay window creation
const overlay = new BrowserWindow({
  width: 380,
  height: 520,
  frame: false,
  transparent: true,
  alwaysOnTop: true,
  skipTaskbar: true,
  focusable: false,           // neverStealFocus
  movable: true,
  resizable: false,
  hasShadow: false,
  webPreferences: {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    sandbox: true,
  },
});
```

### Platform-Specific Behavior

| Feature | macOS | Windows | Linux |
|---------|-------|---------|-------|
| Click-through | `setIgnoreMouseEvents(true)` | `WS_EX_TRANSPARENT` | `EWMH` hints |
| Content protection | `setContentProtection(true)` | `WDA_EXCLUDEFROMCAPTURE` | Portal/pipewire |
| All workspaces | `setVisibleOnAllWorkspaces(true)` | `SetWindowPos(HWND_TOPMOST)` | `_NET_WM_DESKTOP = 0xFFFFFFFF` |
| Hide from dock | `setSkipTaskbar(true)` | N/A | `.desktop` `NoDisplay` |

### Bounds Persistence

Overlay position is saved to settings on drag end and restored on show, clamped to active display bounds.

```typescript
// Main process - clampOverlayBounds
function clampOverlayBounds(bounds: Rectangle, displays: Display[]): Rectangle {
  // Ensures overlay remains reachable after monitor disconnect/rearrangement
}
```

### Capture Protection

Best-effort exclusion from screen sharing/recording:
- **Windows 10 2004+**: `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`
- **macOS**: `NSWindow.sharingType = .none` (via `setContentProtection`)
- **Linux**: Varies by compositor (PipeWire portal, wlroots, etc.)

The overlay exposes a `contentProtection` toggle in settings. The control window can also be protected via `protectMainWindow`.

## Accessibility

### ARIA Live Regions

- **Status bar**: `role="status" aria-live="polite" aria-atomic="true"` — session/AI status
- **Error notices**: `role="alert" aria-live="assertive"` — errors
- **Body region**: `role="region" aria-label="Suggested answer"` — answer content
- **Live region**: `sr-only` div with `aria-live="polite"` — state changes for SR users
- **Toast viewport**: `role="region" aria-label="Notifications" aria-live="polite"`

### Focus Management

- Drag handle: `tabIndex={0}`, `aria-grabbed`, keyboard drag (future)
- Controls popover: `aria-expanded`, `aria-controls`, focus trap on open
- All interactive elements: visible `focus-visible` ring (`--focus-ring` token)
- Status indicator icons: `aria-hidden="true"`, conveyed via label

### Keyboard Operability

| Action | Key |
|--------|-----|
| Hide overlay | `⌘+\` / `Ctrl+\` |
| Trigger answer | `⌘+Enter` / `Ctrl+Enter` |
| Toggle click-through | `⌘+Shift+C` / `Ctrl+Shift+C` |
| Open main window | Via header button |
| Navigate popover | Arrow keys, Escape to close |
| Copy answer | Button in status bar / history |
| Expand history entry | Enter/Space on entry button |
| Jump to latest | Button (appears on scroll up) |

### Reduced Motion & High Contrast

```css
@media (prefers-reduced-motion: reduce) {
  .animate-caret,
  .animate-entry,
  .animate-popover,
  .animate-disclose-in,
  .animate-disclose-out {
    animation: none;
  }
  * { transition-duration: 0.01ms !important; }
}

@media (prefers-contrast: more) {
  .answer-body { color: var(--text-primary); }
  .answer-body code,
  .answer-body pre { border-width: 2px; }
  .answer-body ul li::marker,
  .answer-body ol li::marker { color: var(--text-primary); }
}
```

## Performance

### Debounced Renders

- Opacity slider: live preview via local state, debounced commit (120ms) to settings
- Font size: immediate local update, committed on slider release
- Settings writes: batched via main process

### Minimal Re-renders

- `OverlaySyncPayload` compared by reference; only changed fields trigger updates
- `useMemo` for status computation
- `useCallback` for event handlers
- History expansion state local to overlay

### Scroll Performance

- `requestAnimationFrame` for scroll handler
- `overscroll-behavior: contain` on scroll panel
- `content-visibility: auto` on history entries (future)

### Skeleton Placeholders

Streaming skeleton lines render immediately while first tokens arrive, avoiding layout shift.

## Testing

### Unit Tests (shared/sessionSync.test.ts)

- Generation guard accepts equal/higher generations
- Rejects lower generations
- Handles undefined generation (backward compat)
- Session change resets history UI state

### Integration Tests (tests/core.test.ts)

- `store archives completed answers into previousAnswers and clears cleanly`
- `Phase 4 session isolation: transcripts, LLM history, refinements, store sync, overlay sync, and IPC schemas`
- `Phase 4 async race protection: stale LLM, STT, audio callbacks... blocked after end/reset`
- `Phase 7 security & privacy boundaries: overlay stripping, forged IPC payload rejection`

### Accessibility Regression

- `eslint-plugin-jsx-a11y` rules enforced
- Manual testing with VoiceOver (macOS) / NVDA (Windows)
- Automated axe-core checks in CI (future)

## IPC Channels

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `overlay:push` | Control → Main | Push presentation state |
| `overlay:sync` | Main → Overlay | Relay presentation state |
| `overlay:request-sync` | Overlay → Main | Request full state on mount |
| `overlay:trigger-answer` | Overlay → Main | Request answer generation |
| `overlay:set-click-through` | Overlay ↔ Main | Toggle click-through |
| `overlay:set-content-protection` | Overlay ↔ Main | Toggle capture protection |
| `overlay:set-visible-on-all-workspaces` | Overlay ↔ Main | Toggle workspace visibility |
| `overlay:drag-start/move/end` | Overlay → Main | Window drag coordination |
| `settings:get/set/changed` | Overlay ↔ Main | Settings sync |

## Error Handling

### Overlay-Side Errors

- Settings write failures: toast notification, rollback local state
- IPC failures: silent retry via `overlay:request-sync`
- Render errors: React error boundary (future) shows generic message

### Main Process Responsibilities

- Validate `OverlaySyncPayload` shape via `ipcValidation.ts`
- Sanitize errors before relay
- Enforce generation guards
- Manage window state (click-through, visibility, bounds)

## Future Enhancements

1. **Keyboard drag**: Arrow keys to move overlay when drag handle focused
2. **Multi-monitor detection**: Auto-move to active call window's display
3. **Answer actions**: "Shorter", "Regenerate" buttons in overlay
4. **Transcript preview**: Show recent other-speaker utterances
5. **Compact mode**: Minimal height for dense workflows
6. **Theme sync**: Faster theme switching via direct IPC
7. **Automated a11y**: axe-core in CI pipeline