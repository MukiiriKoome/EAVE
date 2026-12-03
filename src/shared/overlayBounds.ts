export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const OVERLAY_MIN_WIDTH = 320;
export const OVERLAY_MIN_HEIGHT = 240;
export const OVERLAY_DEFAULT_WIDTH = 420;
export const OVERLAY_DEFAULT_HEIGHT = 500;

/**
 * Clamps any window bounds to the nearest available display workArea so
 * the draggable header always remains reachable on screen (even after monitor
 * disconnects or resolution changes).
 */
export function clampWindowBounds(
  bounds: Rect,
  workAreas: Rect[],
  minWidth: number,
  minHeight: number,
): Rect {
  if (workAreas.length === 0) return bounds;

  const width = Math.max(minWidth, Math.round(bounds.width));
  const height = Math.max(minHeight, Math.round(bounds.height));

  // Pick the display whose center is closest to the window's center.
  const cx = bounds.x + width / 2;
  const cy = bounds.y + height / 2;
  let target = workAreas[0];
  let bestDist = Infinity;
  for (const area of workAreas) {
    const ax = area.x + area.width / 2;
    const ay = area.y + area.height / 2;
    const dist = Math.hypot(cx - ax, cy - ay);
    if (dist < bestDist) {
      bestDist = dist;
      target = area;
    }
  }

  const clampedW = Math.min(width, target.width);
  const clampedH = Math.min(height, target.height);

  // Keep at least 120px horizontally and the top 56px header vertically reachable inside the display.
  const minX = target.x - clampedW + Math.min(120, clampedW);
  const maxX = target.x + target.width - Math.min(120, clampedW);
  const minY = target.y;
  const maxY = target.y + target.height - Math.min(56, clampedH);

  return {
    x: Math.round(Math.max(minX, Math.min(maxX, bounds.x))),
    y: Math.round(Math.max(minY, Math.min(maxY, bounds.y))),
    width: clampedW,
    height: clampedH,
  };
}

/**
 * Clamps floating overlay bounds to the nearest available display workArea.
 */
export function clampOverlayBounds(bounds: Rect, workAreas: Rect[]): Rect {
  return clampWindowBounds(bounds, workAreas, OVERLAY_MIN_WIDTH, OVERLAY_MIN_HEIGHT);
}
