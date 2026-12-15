const STORAGE_KEY = "eave:dismissed-recovery-v1";

type DismissedMap = Record<string, number>;

function readMap(): DismissedMap {
  try {
    if (typeof window === "undefined" || !window.localStorage) return {};
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const clean: DismissedMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeMap(map: DismissedMap): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Checks whether a recovery reminder has already been dismissed by the user
 * at or after the item's timestamp (so a newer interruption resurfaces honestly).
 */
export function isRecoveryItemDismissed(itemId: string, itemTimestamp: number): boolean {
  const map = readMap();
  const dismissedAt = map[itemId];
  return typeof dismissedAt === "number" && dismissedAt >= itemTimestamp;
}

export function dismissRecoveryItem(itemId: string, itemTimestamp = Date.now()): void {
  const map = readMap();
  map[itemId] = Math.max(itemTimestamp, Date.now());
  writeMap(map);
}

export function clearDismissedRecoveryItem(itemId: string): void {
  const map = readMap();
  if (itemId in map) {
    delete map[itemId];
    writeMap(map);
  }
}
