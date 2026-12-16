import { classifyProviderError } from "../../shared/feedback";

export interface RateLimiterOptions {
  rateLimit: number;
  windowMs: number;
  maxConcurrency: number;
  now?: () => number;
}

/**
 * Sliding-window request pacer and concurrency gate inspired by Free Claude Code's
 * strict NVIDIA NIM rate limiter. Prevents agentic bursts or rapid retries from
 * exhausting NVIDIA's per-minute RPM and concurrency ceilings.
 */
export class SlidingWindowRateLimiter {
  private readonly rateLimit: number;
  private readonly windowMs: number;
  private readonly maxConcurrency: number;
  private readonly now: () => number;
  private readonly timestamps: number[] = [];
  private readonly concurrencyWaiters: Array<() => void> = [];
  private inFlight = 0;

  constructor(opts: RateLimiterOptions) {
    if (opts.rateLimit <= 0) throw new Error("rateLimit must be > 0");
    if (opts.windowMs <= 0) throw new Error("windowMs must be > 0");
    if (opts.maxConcurrency <= 0) throw new Error("maxConcurrency must be > 0");
    this.rateLimit = opts.rateLimit;
    this.windowMs = opts.windowMs;
    this.maxConcurrency = opts.maxConcurrency;
    this.now = opts.now ?? (() => Date.now());
  }

  private prune(currentNow: number): void {
    const cutoff = currentNow - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
  }

  /** Current statistics for testing and diagnostics. */
  getStats(): { inFlight: number; recentCount: number } {
    this.prune(this.now());
    return { inFlight: this.inFlight, recentCount: this.timestamps.length };
  }

  /**
   * Acquires one request slot, waiting asynchronously if either the sliding RPM
   * window or in-flight concurrency cap is reached. Rejects immediately on abort.
   * Caller MUST invoke the returned release callback in a `finally` block.
   */
  async acquire(signal?: AbortSignal): Promise<() => void> {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("Request aborted while waiting for provider slot", "AbortError");
      }

      const currentNow = this.now();
      this.prune(currentNow);

      if (this.inFlight < this.maxConcurrency && this.timestamps.length < this.rateLimit) {
        this.inFlight += 1;
        this.timestamps.push(currentNow);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          this.inFlight = Math.max(0, this.inFlight - 1);
          const next = this.concurrencyWaiters.shift();
          next?.();
        };
      }

      if (this.inFlight >= this.maxConcurrency) {
        await waitForConcurrencyOrAbort(this.concurrencyWaiters, signal);
      } else {
        const oldest = this.timestamps[0] ?? currentNow;
        const waitMs = Math.max(10, oldest + this.windowMs - currentNow);
        await sleepAbortable(waitMs, signal);
      }
    }
  }
}

function waitForConcurrencyOrAbort(waiters: Array<() => void>, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new DOMException("Request aborted while waiting for provider concurrency", "AbortError"),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const wake = (): void => {
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
      resolve();
    };
    const onAbort = (): void => {
      const idx = waiters.indexOf(wake);
      if (idx >= 0) waiters.splice(idx, 1);
      reject(
        new DOMException("Request aborted while waiting for provider concurrency", "AbortError"),
      );
    };
    waiters.push(wake);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted during retry backoff", "AbortError"));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException("Aborted during retry backoff", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Returns true only for transient NVIDIA NIM errors (HTTP 429 rate-limit,
 * 5xx capacity/server errors, or NVCF "degraded function cannot be invoked").
 * Never matches auth, invalid-model, context-length, or cancellation errors.
 */
export function isTransientNvidiaError(err: unknown): boolean {
  const category = classifyProviderError(err);
  return category === "rate-limit" || category === "server";
}

/** Extracts bounded `retry-after` delay in ms when present on an HTTP/SDK error. */
export function parseRetryAfterMs(err: unknown, maxMs = 4_000): number | null {
  if (!err || typeof err !== "object") return null;
  const headers = (err as { headers?: unknown }).headers;
  if (!headers || typeof headers !== "object") return null;

  let raw: string | null = null;
  if (typeof (headers as { get?: unknown }).get === "function") {
    const val = (headers as { get: (name: string) => string | null }).get("retry-after");
    raw = typeof val === "string" ? val : null;
  } else {
    const rec = headers as Record<string, unknown>;
    const v = rec["retry-after"] ?? rec["Retry-After"];
    raw = typeof v === "string" ? v : typeof v === "number" ? String(v) : null;
  }

  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.max(250, Math.min(maxMs, Math.round(seconds * 1000)));
}

export const REASONING_RETRY_MAX_TOKENS = 8_192;

/**
 * Computes an increased `max_tokens` retry budget when an OpenAI-compatible
 * reasoning model consumes its entire initial output allocation on internal
 * thinking without emitting visible answer tokens. Returns `null` when no
 * safe higher budget exists.
 */
export function computeReasoningRetryMaxTokens(opts: {
  initialMaxTokens: number;
  contextWindowTokens?: number | null;
  estimatedInputTokens?: number | null;
  hardCap?: number;
}): number | null {
  const cap = opts.hardCap ?? REASONING_RETRY_MAX_TOKENS;
  const initial = Math.max(1, Math.trunc(opts.initialMaxTokens));
  if (initial >= cap) return null;

  const retryCeiling =
    typeof opts.contextWindowTokens === "number" &&
    opts.contextWindowTokens > 0 &&
    typeof opts.estimatedInputTokens === "number" &&
    opts.estimatedInputTokens >= 0
      ? Math.max(initial, opts.contextWindowTokens - opts.estimatedInputTokens - 128)
      : cap;

  const next = Math.min(cap, retryCeiling, Math.max(initial * 2, 4_096));
  return next > initial ? next : null;
}

/**
 * Executes an NVIDIA NIM call with at most one controlled retry for transient
 * pre-stream errors (429 / 503 / degraded function). Never retries once tokens
 * have started streaming, never ignores caller cancellation, and never switches
 * providers silently.
 */
export async function withNvidiaTransientRetry<T>(opts: {
  signal: AbortSignal;
  hasStreamedOutput: () => boolean;
  isSessionValid?: () => boolean;
  backoffMs?: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  run: () => Promise<T>;
}): Promise<T> {
  const backoffMs = opts.backoffMs ?? 800;
  const sleep = opts.sleepFn ?? sleepAbortable;

  try {
    return await opts.run();
  } catch (err) {
    if (
      opts.signal.aborted ||
      opts.isSessionValid?.() === false ||
      opts.hasStreamedOutput() ||
      !isTransientNvidiaError(err)
    ) {
      throw err;
    }

    const delayMs = parseRetryAfterMs(err) ?? backoffMs;
    await sleep(delayMs, opts.signal);

    if (opts.signal.aborted || opts.isSessionValid?.() === false || opts.hasStreamedOutput()) {
      throw err;
    }

    return opts.run();
  }
}
