# Eave — Provider Connection-Test Routing & Reliability Verification

**Date:** 2026-12-03  
**Repository:** `/home/starnex/Documents/keet`  
**Scope:** Cross-provider connection testing, independent health state, error attribution, model discovery isolation, and regression tests.

---

## 1. Root Cause Analysis

When selecting **Groq**, saving a Groq API key, and clicking **Test connection** while Google Gemini was the active provider, Eave displayed:

> *Error: Google Gemini is having a temporary service issue, so this answer couldn't be generated. Wait a moment and try again.*

And the Groq card remained `Provider health: Not tested`, `Last OK: Never`, `Models: Not fetched`, `Model source: Curated fallback`.

Tracing the full call chain from UI to main process revealed both a **live process mismatch** and **underlying defensive gaps**:

1. **Stale Preload & Main Process During `electron-vite dev`:**
   - Inspection (`ps aux`) showed an earlier `electron-vite dev` instance (`PID 80678` / Electron `PID 80700`) had been running since `16:49`—prior to the new provider/diagnostics code written between `17:09` and `17:20`.
   - Vite HMR updated the renderer module (`AiProvidersPanel.tsx`) in place, calling `window.keet.llm.test(provider, model)` and `window.keet.diagnostics.get()`, while Electron kept the `16:49` `out/preload/index.js` (zero-arg `llm.test()`) and `out/main/index.js` (`testLlmConnection(getSettings())` testing only the active provider `gemini`, and `listProviderModels` returning static/fallback lists for non-Gemini providers).
   - `AiProvidersPanel` trusted the returned `TestConnectionResult` without verifying `res.provider === provider`, so Gemini's error rendered on Groq's card while Groq's health remained `Not tested`.
2. **Silent Fallback on Invalid Override (`src/main/ipc.ts` & `src/main/llm/index.ts`):**
   - `IPC.llmTest` coerced any non-matching `provider` argument into `undefined`, causing `testLlmConnection` to silently test `settings.llm.provider` instead of failing loudly.
3. **Answer-Generation Error Wording (`src/main/llm/index.ts`):**
   - `testLlmConnection` formatted failures with `formatProviderError` ("...so this answer couldn't be generated") instead of dedicated connection-test wording.
4. **Incomplete Health State Machine & Concurrent Test Race (`src/shared/types.ts`, `src/main/diagnostics.ts`, `AiProvidersPanel.tsx`):**
   - Health status lacked `testing` and `inference-failed`, did not record `testedModelId` or `lastModelDiscoveryStatus`, and lacked per-provider monotonic sequence guards to block slow earlier tests from overwriting newer results.
5. **Model Discovery Not Refreshed After Saving Key (`AiProvidersPanel.tsx`):**
   - Saving an API key updated `apiKeyStatus`, but cached fallback entries in `discoveryByProvider` prevented automatic live refresh after key entry.

---

## 2. Explicit Routing & State Isolation Guarantees

- **Strict Target Resolution ([`resolveConnectionTestTarget`](file:///home/starnex/Documents/keet/src/shared/providers.ts)):**
  - When `rawProvider` is omitted (`undefined`), defaults to the active provider.
  - When `rawProvider` is supplied, validates strictly against all 7 `LlmProviderId` values and rejects invalid values **without ever falling back to `settings.llm.provider`**.
- **Independent Provider Adapter Execution ([`providerService.ts`](file:///home/starnex/Documents/keet/src/main/llm/providerService.ts)):**
  - Dedicated lightweight inference test (`max_tokens: 8`, `"Reply with OK."`, zero transcript/history/personal context) routed explicitly to the requested provider's client, endpoint URL, and key (`groq`, `fireworks`, `gemini`, `anthropic`, `openai`, `ollama`, `openai-compatible`).
- **Dedicated Connection-Test Error Classification ([`formatConnectionTestError`](file:///home/starnex/Documents/keet/src/shared/feedback.ts)):**
  - Distinguishes 8 outcomes: `success`, `missing-credentials`, `auth-failed`, `unreachable`, `timeout`, `rate-limited`, `model-unavailable`, and `inference-failed`.
  - Always names the tested provider and scrubs all known keys/tokens.
- **Independent Health & Model Discovery State ([`shared/diagnostics.ts`](file:///home/starnex/Documents/keet/src/shared/diagnostics.ts), [`main/diagnostics.ts`](file:///home/starnex/Documents/keet/src/main/diagnostics.ts)):**
  - Health states: `not-tested`, `testing`, `connected`, `auth-failed`, `unavailable`, `inference-failed`, plus `testedModelId`, `lastOutcome`, and independent `lastModelDiscoveryStatus` (`not-run` | `live` | `fallback` | `error`).
  - Per-provider sequence counters (`seqCounters` in main, `testSeqRef` in renderer) prevent out-of-order overwrites.
- **Renderer Routing Mismatch Guard ([`AiProvidersPanel.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/components/AiProvidersPanel.tsx), [`OnboardingModal.tsx`](file:///home/starnex/Documents/keet/src/renderer/src/components/OnboardingModal.tsx)):**
  - Verifies `res.provider === requestedProvider` before attributing any result, alerting clearly if an outdated main/preload runtime is loaded.
  - Clearing stale discovery on key save triggers live discovery immediately once a provider becomes configured.

---

## 3. Regression Tests Added ([`tests/core.test.ts`](file:///home/starnex/Documents/keet/tests/core.test.ts))

Added two comprehensive Stage 4 integration/unit test suites exercising `createProviderTestCoordinator()`, `createInMemoryHealthTracker()`, `resolveConnectionTestTarget()`, and `formatConnectionTestError()` with endpoint/HTTP interception:
1. Gemini active → test Groq (asserts only `https://api.groq.com/openai/v1` and Groq key called; active stays Gemini; Groq health `connected`, Gemini stays `not-tested`).
2. Gemini active → test Fireworks (asserts only `https://api.fireworks.ai/inference/v1` and Fireworks key called; active stays Gemini).
3. Groq active → test Gemini (asserts only Gemini receives request; active stays Groq).
4. Explicit override routing across `anthropic`, `openai`, `ollama`, and `openai-compatible` with exact URL/key checks.
5. Active provider immutability verified across all connection tests.
6. Invalid overrides (`"nonexistent"`, `""`, `null`, `42`) rejected with zero outgoing requests.
7. Independent per-provider health states across successes, auth failures, missing credentials, and inference failures (completed tests never remain `not-tested`).
8. Exact tested-provider error attribution without generic answer wording.
9. Concurrent slow-vs-fast test race on the same provider verified not to overwrite newer `connected` state.
10. Model discovery (`GET /openai/v1/models` on Groq, `GET /v1/accounts/fireworks/models` on Fireworks) verified independent from inference health status.
11. Secret hygiene verified across error messages and serialized health records.

---

## 4. Verification Summary

- Executed after final edit: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `git diff --check`.
- Exact results recorded in this task's verification run output.
- **Runtime note:** Because an earlier `electron-vite dev` instance cannot hot-reload `out/main/index.js` or `out/preload/index.js` while Electron is already open, live GUI testing requires restarting `npm run dev` so the newly built main/preload bundles load.
