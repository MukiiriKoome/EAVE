# Eave — Phase 6: Floating Assistant Transformation

## 1. Audit Findings
- **Unbounded dragging & missing persistence**: `moveOverlayDrag()` in `src/main/windows.ts` moved the overlay without clamping to display `workArea` bounds, allowing users to drag the header off-screen. Position and size were not persisted across restarts, and `display-removed` events did not pull the overlay back onto a remaining monitor.
- **Stale drag state on focus loss**: If the overlay lost focus (`blur`) mid-drag on Linux/Wayland, `dragAnchor` in main and `dragging` state in the renderer could remain stuck.
- **Missing inline opacity control**: Adjusting overlay opacity required opening Main Window → Settings → Appearance.
- **Accidental click-through lockouts**: A single click on the header `Pass-through` button enabled click-through immediately without explaining how to recover first.
- **Aggressive streaming auto-scroll & no history**: Scrolling up to read the start of a long streaming answer was overridden by unconditional scroll-to-bottom, and previous answers from the session were not accessible in the overlay.

## 2. Design Decisions & Changes Implemented
- **Bounds Clamping & Persistence** (`src/shared/overlayBounds.ts`, `src/shared/types.ts`, `src/main/windows.ts`):
  - Added `clampOverlayBounds(bounds, workAreas)` so the draggable header always remains reachable across screen edges, resolution changes, and monitor disconnects.
  - Restores persisted `settings.overlay.bounds` on creation and saves updated bounds on drag end and debounced resize.
  - Cleans up both `display-metrics-changed` and `display-removed` listeners on `closed` to prevent duplicate listeners across close/recreate cycles, and resets `dragAnchor` on `blur`, `hide`, and `closed`.
- **Redesigned Floating Assistant** (`src/renderer/src/overlay/OverlayApp.tsx`, `src/shared/ipc.ts`, `src/renderer/src/control/ControlApp.tsx`):
  - **Compact Header**: Dedicated visible drag handle grip, Eave identity, active mode badge, compact **Overlay options** popover (`SlidersHorizontal`), **Open main window**, and **Hide overlay** (`Tooltip`-labelled).
  - **Opacity & Click-Through Popover**: Live surface opacity slider (`72%–100%` so text remains readable over calls) with immediate visual feedback + persistence, and an explicit **Click-through mode** section explaining `Ctrl+Shift+C` / tray recovery *before* enabling.
  - **Click-Through Active State**: Displays a prominent `Locked` pill in the header and a warning recovery notice at the top of the body.
  - **Smart-Scrolling Answer Area & Previous Answers**: Follows streaming answers only when near the bottom, offers a **Latest ↓** jump pill if scrolled up, preserves Markdown & copyable code blocks, and adds a collapsible **Previous answers** section synced from the main store.

## 3. Screenshots (Actual Electron App)

### Normal Overlay (Dark)
![Normal overlay dark](screenshots/phase6-overlay-normal-dark.png)

### Code Block & Copy Action (Dark)
![Overlay code block dark](screenshots/phase6-overlay-code-block-dark.png)

### Long Answer & Scrollable Layout (Dark)
![Overlay long answer dark](screenshots/phase6-overlay-long-answer-dark.png)

### Opacity & Click-Through Popover (78% Opacity)
![Overlay opacity popover dark](screenshots/phase6-overlay-opacity-popover-dark.png)

### Click-Through Active (`Locked` + Recovery Notice)
![Overlay click-through dark](screenshots/phase6-overlay-clickthrough-dark.png)

### Light Theme
![Overlay light theme](screenshots/phase6-overlay-light.png)

## 4. Files Modified
- `src/shared/overlayBounds.ts` (new pure bounds-clamping helper)
- `src/shared/types.ts` (added optional persisted `overlay.bounds`)
- `src/shared/ipc.ts` (added `OverlayPreviousAnswer` and `previousAnswers` to `OverlaySyncPayload`)
- `src/main/windows.ts` (bounds clamping, persistence, display-removal recovery, blur drag reset, listener cleanup)
- `src/renderer/src/overlay/OverlayApp.tsx` (redesigned header, Opacity & Click-Through popover, smart scroll, Previous answers)
- `src/renderer/src/control/ControlApp.tsx` (syncs `previousAnswers` to overlay)
- `src/renderer/src/components/icons.tsx` (exported `ArrowDown`, `ChevronRight`)
- `tests/core.test.ts` (added `clampOverlayBounds` unit tests)

## 5. Verification Summary
- **Automated (`npm run typecheck && npm run lint && npm test && npm run build`)**: Passed (0 TypeScript errors, 0 ESLint errors, **19/19** unit tests passing, production bundle built).
- **Real Electron Overlay Verification (`verify_phase6_overlay.mjs`)**:
  - Verified header pointer drag IPC (`dragStart: 1, dragMove: 1, dragEnd: 1`), button clicks (`showControlCalls: 1`) not triggering drag, and `isAlwaysOnTop: true`.
  - Verified live opacity slider adjustment (`78%`), click-through activation (`setIgnoreMouseEvents(true, { forward: true })`) with `Locked` badge & warning notice, and Light/Dark theme rendering.
  - Verified close & recreate lifecycle without duplicate windows.
- **Remaining Limitations / Manual Desktop Verification**:
  - Physical Wayland mouse-drag feel across multi-monitor setups, physical `Ctrl+Shift+C` global hotkey recovery while another app is focused, and live call audio continuing while the main window is hidden should be verified interactively on your desktop.
  - Screen-capture privacy remains honestly reported as unsupported for full-desktop sharing on Ubuntu GNOME Wayland.
