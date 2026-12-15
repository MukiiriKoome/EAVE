import { create } from "zustand";
import type { FeedbackActionKind, FeedbackTone, FormattedFeedback } from "@shared/feedback";

export interface ToastItem {
  id: string;
  dedupeKey: string;
  title?: string;
  message: string;
  tone: FeedbackTone;
  durationMs: number;
  createdAt: number;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface BannerItem {
  id: string;
  dedupeKey: string;
  tone: FeedbackTone;
  title?: string;
  message: string;
  dismissible: boolean;
  action?: {
    label: string;
    kind: FeedbackActionKind;
  };
}

export interface ToastOptions {
  tone?: FeedbackTone;
  title?: string;
  durationMs?: number;
  /** Deduplication key. Defaults to `${tone}:${message}` so identical rapid events never stack. */
  dedupeKey?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface BannerInput {
  dedupeKey: string;
  tone: FeedbackTone;
  title?: string;
  message: string;
  dismissible?: boolean;
  action?: {
    label: string;
    kind: FeedbackActionKind;
  };
}

export const DEFAULT_TOAST_DURATION_MS = 4200;
const MAX_VISIBLE_TOASTS = 3;
const MAX_VISIBLE_BANNERS = 3;

interface ToastTimerEntry {
  timer: ReturnType<typeof setTimeout> | null;
  startedAt: number;
  remainingMs: number;
  paused: boolean;
}

const toastTimers = new Map<string, ToastTimerEntry>();
let seq = 0;

function clearToastTimer(id: string): void {
  const existing = toastTimers.get(id);
  if (existing?.timer) {
    clearTimeout(existing.timer);
  }
  toastTimers.delete(id);
}

function scheduleToastTimer(
  id: string,
  durationMs: number,
  onExpire: () => void,
): void {
  clearToastTimer(id);
  if (durationMs <= 0) return;
  const timer = setTimeout(() => {
    toastTimers.delete(id);
    onExpire();
  }, durationMs);
  toastTimers.set(id, {
    timer,
    startedAt: Date.now(),
    remainingMs: durationMs,
    paused: false,
  });
}

interface FeedbackStore {
  toasts: ToastItem[];
  banners: BannerItem[];

  notifyToast: (message: string, opts?: ToastOptions) => string;
  pauseToast: (id: string) => void;
  resumeToast: (id: string) => void;
  dismissToast: (id: string) => void;
  clearToasts: () => void;

  upsertBanner: (input: BannerInput) => string;
  pushFormatted: (fb: FormattedFeedback) => void;
  resolveBanner: (dedupeKey: string) => void;
  resolveBannersByPrefix: (prefix: string) => void;
  clearBanners: () => void;
}

export const useFeedbackStore = create<FeedbackStore>()((set, get) => ({
  toasts: [],
  banners: [],

  notifyToast: (message, opts = {}) => {
    const tone: FeedbackTone = opts.tone ?? "success";
    const defaultDuration =
      tone === "error"
        ? 5600
        : tone === "warning"
          ? 4800
          : DEFAULT_TOAST_DURATION_MS;
    const minActionDuration = opts.action ? 5500 : defaultDuration;
    const durationMs =
      opts.durationMs ?? Math.max(defaultDuration, minActionDuration);
    const dedupeKey = opts.dedupeKey ?? `${tone}:${opts.title ? `${opts.title}:` : ""}${message}`;
    const current = get().toasts;
    const existing = current.find((t) => t.dedupeKey === dedupeKey);

    if (existing) {
      // Refresh existing toast cleanly without duplicating it.
      clearToastTimer(existing.id);
      const updated: ToastItem = {
        ...existing,
        title: opts.title,
        message,
        tone,
        durationMs,
        createdAt: Date.now(),
        action: opts.action,
      };
      set({
        toasts: current.map((t) => (t.id === existing.id ? updated : t)),
      });
      scheduleToastTimer(existing.id, durationMs, () => get().dismissToast(existing.id));
      return existing.id;
    }

    const id = `toast-${++seq}`;
    const item: ToastItem = {
      id,
      dedupeKey,
      title: opts.title,
      message,
      tone,
      durationMs,
      createdAt: Date.now(),
      action: opts.action,
    };

    const next = [...current, item];
    while (next.length > MAX_VISIBLE_TOASTS) {
      const dropped = next.shift();
      if (dropped) clearToastTimer(dropped.id);
    }

    set({ toasts: next });
    scheduleToastTimer(id, durationMs, () => get().dismissToast(id));
    return id;
  },

  pauseToast: (id) => {
    const entry = toastTimers.get(id);
    if (!entry || entry.paused) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    const elapsed = Date.now() - entry.startedAt;
    entry.remainingMs = Math.max(1200, entry.remainingMs - elapsed);
    entry.paused = true;
  },

  resumeToast: (id) => {
    const entry = toastTimers.get(id);
    if (!entry || !entry.paused) return;
    const delay = Math.max(1200, entry.remainingMs);
    scheduleToastTimer(id, delay, () => get().dismissToast(id));
  },

  dismissToast: (id) => {
    clearToastTimer(id);
    set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) }));
  },

  clearToasts: () => {
    for (const id of Array.from(toastTimers.keys())) {
      clearToastTimer(id);
    }
    set({ toasts: [] });
  },

  upsertBanner: (input) => {
    const current = get().banners;
    const existing = current.find((b) => b.dedupeKey === input.dedupeKey);
    const dismissible = input.dismissible ?? true;

    if (existing) {
      const updated: BannerItem = {
        ...existing,
        tone: input.tone,
        title: input.title,
        message: input.message,
        dismissible,
        action: input.action,
      };
      set({
        banners: current.map((b) => (b.id === existing.id ? updated : b)),
      });
      return existing.id;
    }

    const id = `banner-${++seq}`;
    const item: BannerItem = {
      id,
      dedupeKey: input.dedupeKey,
      tone: input.tone,
      title: input.title,
      message: input.message,
      dismissible,
      action: input.action,
    };

    const next = [...current, item].slice(-MAX_VISIBLE_BANNERS);
    set({ banners: next });
    return id;
  },

  pushFormatted: (fb) => {
    get().upsertBanner({
      dedupeKey: fb.dedupeKey,
      tone: fb.tone,
      title: fb.title,
      message: fb.message,
      dismissible: true,
      action: fb.action,
    });
  },

  resolveBanner: (dedupeKey) => {
    set((st) => ({
      banners: st.banners.filter((b) => b.dedupeKey !== dedupeKey && b.id !== dedupeKey),
    }));
  },

  resolveBannersByPrefix: (prefix) => {
    set((st) => ({
      banners: st.banners.filter((b) => !b.dedupeKey.startsWith(prefix)),
    }));
  },

  clearBanners: () => set({ banners: [] }),
}));

/** Clean imperative API used across controllers, hooks, and components. */
export const feedback = {
  toast: (message: string, opts?: ToastOptions): string =>
    useFeedbackStore.getState().notifyToast(message, opts),
  success: (message: string, dedupeKey?: string): string =>
    useFeedbackStore.getState().notifyToast(message, { tone: "success", dedupeKey }),
  info: (message: string, dedupeKey?: string): string =>
    useFeedbackStore.getState().notifyToast(message, { tone: "info", dedupeKey }),
  warning: (message: string, dedupeKey?: string): string =>
    useFeedbackStore.getState().notifyToast(message, { tone: "warning", dedupeKey }),
  error: (message: string, dedupeKey?: string): string =>
    useFeedbackStore
      .getState()
      .notifyToast(message, { tone: "error", dedupeKey, durationMs: 5600 }),
  pauseToast: (id: string): void => useFeedbackStore.getState().pauseToast(id),
  resumeToast: (id: string): void => useFeedbackStore.getState().resumeToast(id),
  banner: (input: BannerInput): string => useFeedbackStore.getState().upsertBanner(input),
  formatted: (fb: FormattedFeedback): void => useFeedbackStore.getState().pushFormatted(fb),
  resolveBanner: (dedupeKey: string): void =>
    useFeedbackStore.getState().resolveBanner(dedupeKey),
  resolveBannersByPrefix: (prefix: string): void =>
    useFeedbackStore.getState().resolveBannersByPrefix(prefix),
  dismissToast: (id: string): void => useFeedbackStore.getState().dismissToast(id),
  clearAll: (): void => {
    useFeedbackStore.getState().clearToasts();
    useFeedbackStore.getState().clearBanners();
  },
};
