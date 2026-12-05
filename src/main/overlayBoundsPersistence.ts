import { validateOverlayDragDelta } from "../shared/ipcValidation";

export const OVERLAY_BOUNDS_DEBOUNCE_MS = 350;

export interface DebouncedBoundsSaver {
  schedule(): void;
  flush(): void;
  cancel(): void;
  hasPending(): boolean;
}

/**
 * Coalesces rapid overlay movement/resize persistence calls so repeated arrow-key
 * presses move the window immediately without rewriting `settings.json` on every keystroke,
 * while guaranteeing explicit `flush()` on window close or app quit.
 */
export function createDebouncedBoundsSaver(
  onFlush: () => void,
  delayMs = OVERLAY_BOUNDS_DEBOUNCE_MS,
): DebouncedBoundsSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    schedule(): void {
      dirty = true;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        if (!dirty) return;
        dirty = false;
        onFlush();
      }, delayMs);
    },
    flush(): void {
      clearTimer();
      if (!dirty) return;
      dirty = false;
      onFlush();
    },
    cancel(): void {
      dirty = false;
      clearTimer();
    },
    hasPending(): boolean {
      return dirty;
    },
  };
}

/**
 * Authorizes and dispatches an `overlay:drag-by` IPC payload to `moveFn`.
 * Kept pure so authorization, argument-count checks, clamping, and rejection are unit-testable.
 */
export function dispatchOverlayDragBy(
  trusted: boolean,
  args: unknown[],
  moveFn: (dx: number, dy: number) => void,
): boolean {
  if (!trusted) return false;
  if (args.length !== 2) return false;
  const delta = validateOverlayDragDelta(args[0], args[1]);
  if (!delta) return false;
  moveFn(delta.dx, delta.dy);
  return true;
}
