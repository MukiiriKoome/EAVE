import { app } from "electron";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  appendRequestMetric,
  applyConnectionTestResult,
  applyConnectionTestStart,
  applyModelDiscoveryResult,
  createEmptyHealthRecord,
  MAX_BENCHMARK_HISTORY,
  MAX_REQUEST_HISTORY,
  normalizeHealthRecord,
  sanitizeRequestMetric,
} from "@shared/diagnostics";
import { IPC } from "@shared/ipc";
import { isPlainObject } from "@shared/ipcValidation";
import { isLlmProviderConfigured, LLM_PROVIDER_ORDER } from "@shared/providers";
import type {
  BenchmarkRunRecord,
  DiagnosticsSnapshot,
  LlmProviderId,
  ModelDiscoveryResult,
  ProviderHealthRecord,
  RequestMetricRecord,
  Settings,
  TestConnectionResult,
} from "@shared/types";
import { writeJsonAtomicDurable } from "./atomicWrite";
import { safeSendToWebContents } from "./safeIpc";
import { getControlWindow } from "./windows";

interface PersistedDiagnostics {
  requests: RequestMetricRecord[];
  benchmarks: BenchmarkRunRecord[];
  health: Partial<Record<LlmProviderId, ProviderHealthRecord>>;
}

function emptyActiveMap(): Record<LlmProviderId, number> {
  return {
    groq: 0,
    fireworks: 0,
    nvidia: 0,
    gemini: 0,
    anthropic: 0,
    openai: 0,
    ollama: 0,
    "openai-compatible": 0,
  };
}

let storeCache: PersistedDiagnostics | null = null;
const activeRequests: Record<LlmProviderId, number> = emptyActiveMap();

function diagnosticsPath(): string {
  const dir = app.getPath("userData");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, "diagnostics.json");
}

function loadStore(): PersistedDiagnostics {
  if (storeCache) return storeCache;
  try {
    const file = diagnosticsPath();
    if (!existsSync(file)) {
      storeCache = { requests: [], benchmarks: [], health: {} };
      return storeCache;
    }
    const parsed: unknown = JSON.parse(readFileSync(file, "utf-8"));
    if (!isPlainObject(parsed)) {
      storeCache = { requests: [], benchmarks: [], health: {} };
      return storeCache;
    }
    const requests = Array.isArray(parsed.requests)
      ? (parsed.requests as RequestMetricRecord[]).slice(0, MAX_REQUEST_HISTORY).map(sanitizeRequestMetric)
      : [];
    const benchmarks = Array.isArray(parsed.benchmarks)
      ? (parsed.benchmarks as BenchmarkRunRecord[]).slice(0, MAX_BENCHMARK_HISTORY)
      : [];
    const health = isPlainObject(parsed.health)
      ? (parsed.health as Partial<Record<LlmProviderId, ProviderHealthRecord>>)
      : {};
    storeCache = { requests, benchmarks, health };
    return storeCache;
  } catch {
    storeCache = { requests: [], benchmarks: [], health: {} };
    return storeCache;
  }
}

function persistStore(state: PersistedDiagnostics): void {
  try {
    writeJsonAtomicDurable(diagnosticsPath(), state, {
      skipBackup: true,
      validate: (parsed) => isPlainObject(parsed),
    });
  } catch (err) {
    console.warn("[diagnostics] failed to persist metrics:", err instanceof Error ? err.message : String(err));
  }
}

function ensureHealthRecord(
  store: PersistedDiagnostics,
  provider: LlmProviderId,
  settings: Settings,
): ProviderHealthRecord {
  const configured = isLlmProviderConfigured(provider, {
    endpoints: settings.endpoints,
    apiKeys: settings.apiKeys,
  });
  const normalized = normalizeHealthRecord(provider, store.health[provider], configured);
  store.health[provider] = normalized;
  return normalized;
}

export function getDiagnosticsSnapshot(settings: Settings): DiagnosticsSnapshot {
  const store = loadStore();
  const health = {} as Record<LlmProviderId, ProviderHealthRecord>;
  for (const p of LLM_PROVIDER_ORDER) {
    health[p] = { ...ensureHealthRecord(store, p, settings) };
  }
  return {
    health,
    activeRequests: { ...activeRequests },
    recentRequests: [...store.requests],
    benchmarks: [...store.benchmarks],
  };
}

export function broadcastDiagnostics(settings: Settings): void {
  const control = getControlWindow();
  if (!control || control.isDestroyed()) return;
  safeSendToWebContents(control.webContents, IPC.diagnosticsUpdated, getDiagnosticsSnapshot(settings));
}

export function markProviderRequestStart(provider: LlmProviderId, settings: Settings): void {
  activeRequests[provider] = (activeRequests[provider] ?? 0) + 1;
  broadcastDiagnostics(settings);
}

export function markProviderRequestEnd(
  provider: LlmProviderId,
  metric: RequestMetricRecord,
  settings: Settings,
): void {
  activeRequests[provider] = Math.max(0, (activeRequests[provider] ?? 1) - 1);
  const store = loadStore();
  store.requests = appendRequestMetric(store.requests, metric);
  persistStore(store);
  broadcastDiagnostics(settings);
}

export function markConnectionTestStart(
  provider: LlmProviderId,
  model: string,
  settings: Settings,
): void {
  const store = loadStore();
  const rec = ensureHealthRecord(store, provider, settings);
  applyConnectionTestStart(rec, model);
  broadcastDiagnostics(settings);
}

export function recordConnectionTest(
  provider: LlmProviderId,
  result: TestConnectionResult,
  settings: Settings,
): void {
  const store = loadStore();
  const rec = ensureHealthRecord(store, provider, settings);
  applyConnectionTestResult(rec, result);
  persistStore(store);
  broadcastDiagnostics(settings);
}

export function recordModelDiscovery(
  provider: LlmProviderId,
  result: ModelDiscoveryResult,
  settings: Settings,
): void {
  const store = loadStore();
  const rec = ensureHealthRecord(store, provider, settings);
  applyModelDiscoveryResult(rec, result);
  persistStore(store);
  broadcastDiagnostics(settings);
}

export function recordBenchmarkRun(run: BenchmarkRunRecord, settings: Settings): void {
  const store = loadStore();
  store.benchmarks = [run, ...store.benchmarks].slice(0, MAX_BENCHMARK_HISTORY);
  // Also reflect each tested provider's health telemetry from the real benchmark call.
  for (const res of run.results) {
    const rec = ensureHealthRecord(store, res.provider, settings);
    if (res.status === "success") {
      applyConnectionTestResult(rec, {
        ok: true,
        provider: res.provider,
        model: res.model,
        outcome: "success",
        latencyMs: res.totalDurationMs,
        testedAt: run.ranAt,
        message: "Benchmark succeeded",
      });
    } else if (res.status !== "cancelled") {
      applyConnectionTestResult(rec, {
        ok: false,
        provider: res.provider,
        model: res.model,
        outcome:
          res.errorCategory === "auth"
            ? "auth-failed"
            : res.errorCategory === "invalid-model"
              ? "model-unavailable"
              : res.errorCategory === "timeout"
                ? "timeout"
                : res.errorCategory === "rate-limit"
                  ? "rate-limited"
                  : res.errorCategory === "network"
                    ? "unreachable"
                    : res.errorCategory === "missing-config"
                      ? "missing-credentials"
                      : "inference-failed",
        errorCategory: res.errorCategory ?? "unknown",
        testedAt: run.ranAt,
        message: res.errorMessage ?? "Benchmark failed",
      });
    }
  }
  persistStore(store);
  broadcastDiagnostics(settings);
}

export function resetProviderHealthOnCredentialChange(
  provider: LlmProviderId,
  settings: Settings,
): void {
  const store = loadStore();
  const configured = isLlmProviderConfigured(provider, {
    endpoints: settings.endpoints,
    apiKeys: settings.apiKeys,
  });
  store.health[provider] = createEmptyHealthRecord(provider, configured);
  persistStore(store);
  broadcastDiagnostics(settings);
}

export function clearDiagnosticsHistory(settings: Settings): DiagnosticsSnapshot {
  const store = loadStore();
  store.requests = [];
  store.benchmarks = [];
  persistStore(store);
  const snap = getDiagnosticsSnapshot(settings);
  broadcastDiagnostics(settings);
  return snap;
}

/** Deletes local `diagnostics.json` and any `.bak`/`.corrupt` siblings, clearing memory cache. */
export function eraseDiagnosticsFile(): void {
  storeCache = { requests: [], benchmarks: [], health: {} };
  try {
    const target = diagnosticsPath();
    for (const candidate of [target, `${target}.bak`, `${target}.corrupt`]) {
      rmSync(candidate, { force: true });
    }
  } catch {
    // Best-effort cleanup during full local data erase.
  }
}
