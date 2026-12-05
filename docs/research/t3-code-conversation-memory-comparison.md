# Eave vs. T3 Code: Conversation, Context, and Memory Architecture Research & Comparison

**Scope & Status:** Read-only architectural research and comparison based on direct inspection of `pingdotgg/t3code` (source + `docs/internals/` + `docs/user/`) and Eave (`/home/starnex/Documents/keet`, `main` @ `9dfbbeb`). No application code was modified.

---

## Executive Summary

**T3 Code** and **Eave** solve fundamentally different operational problems with superficially similar constraints (multi-provider LLM orchestration under finite context windows):

- **T3 Code** is an asynchronous, long-running **coding-agent orchestration server** (`apps/server`) supporting web, desktop, and mobile clients over RPC. Agents spawn subprocesses, execute shell commands, edit files across Git worktrees, invoke subagents (`delegate_task`), survive server restarts/upgrades, and switch between Stateful CLI harnesses (`Codex`, `Claude Code`, `ACP`, `OpenCode`, `Cursor`, `Kiro`, `Pi`, etc.). Its memory problem is **cross-process, cross-provider state durability and selective handoff across multi-thousand-line tool trajectories**.
- **Eave** is a latency-critical, privacy-sensitive **real-time voice conversation companion** (Electron desktop app). Every LLM request carries conversational turns (`user` spoken, `other` speaker, `manual` typed prompt, `assistant` drafted answer) plus structured personal/career identity under strict **mode-based privacy rules** and **sub-second overlay rendering**. Its memory problem is **low-latency continuity, strict speaker/privacy attribution, and bounded single-session coherence without leaking sensitive data or bloating prompt tokens**.

Eave's Phases 1–7 + Career Memory architecture is already markedly cleaner and safer for live conversation than a coding-agent orchestrator in key areas (speaker attribution, mode-gated profile/career/summary filtering, heuristic CJK-aware tokenization, zero-secret summary scrubbing, and monotonic `sessionGeneration` race protection). However, direct inspection reveals **7 concrete architectural gaps** in Eave—most notably ephemeral RAM-only conversation state, a `MAX_PIPELINE_HISTORY = 40` hard-slice cliff, `budget.ts` reservation bias between `profile:*`, `career:memory`, and `summary:rolling`, naive `-14` tail slicing when summaries are absent/delayed, scattered provider capability conditionals, and in-place mutation of assistant turns during `shorter`/`regenerate` refinements.

---

## 1. Architecture Overview of T3 Code (Conversation, Context, and Memory)

T3 Code separates durable conversation state from volatile native provider runtimes ([`docs/internals/01_architecture.md`](https://github.com/pingdotgg/t3code/blob/main/docs/internals/01_architecture.md#L1-L74)):

1. **Server-Owned Source of Truth:** A local server owns projects, threads, runs, run attempts, turn items, provider threads, checkpoints, and SQLite state (`statev2.sqlite`, migrated from V1 `state.sqlite` on first launch; [`docs/user/thread-migration.md`](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-migration.md#L1-L13)). Renderers (desktop/web/mobile) subscribe to projected state over RPC (`packages/client-runtime`, `packages/contracts`) and never mutate provider history directly.
2. **Command → Event → Atomic SQLite Projection + Outbox:**
   - [`Orchestrator.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/Orchestrator.ts) serializes commands and emits pure domain events without I/O.
   - [`EventSink.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/EventSink.ts) atomically commits domain events (`orchestration_v2_events`), projection table updates (`orchestration_v2_projection_*`), idempotency receipts (`orchestration_v2_command_receipts`), and side-effect outbox rows in a single SQLite transaction, then publishes to live subscribers under backpressure (`LiveStreamBudget.ts`, max `1,000` items / `8 MiB`).
   - [`EffectWorker.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/EffectWorker.ts) executes provider turns, handoff preparations, and Git checkpoints *after* commit, feeding results back as commands.
   - [`ProjectionMaintenance.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProjectionMaintenance.ts#L54-L84) prunes old events (`RETAINED_EVENT_HISTORY = Duration.days(1)`), proving that **projections—not raw event replay from sequence 0—are the durable source of truth**.
3. **App Thread vs. Provider Thread Separation:**
   - An **App Thread** (`OrchestrationV2AppThread`) holds the canonical user-visible conversation, fork lineage (`parentThreadId`, `relationshipToParent: "fork" | "subagent"`, `rootThreadId`, `sideChat`), `/clear` boundaries (`contextBoundaryOrdinal`), and multi-provider history.
   - One or more **Provider Threads** (`OrchestrationV2ProviderThread`) represent underlying vendor sessions (e.g., Codex thread ID, Claude session ID). Native IDs are treated strictly as scoped references (`OrchestrationV2ProviderRef`), never primary keys ([`docs/internals/03_providers.md`](https://github.com/pingdotgg/t3code/blob/main/docs/internals/03_providers.md#L9-L13)).
4. **Portable Context Handoffs (`ContextHandoffService` + `handoffBudget.ts`):**
   - Whenever a provider session cannot be natively resumed—because the user switched providers/drivers, forked onto an unsupported harness, hit `/clear`/crash recovery, or returned a resume failure—T3 Code builds a budgeted `OrchestrationV2ContextHandoff` record and either injects it via native provider RPC (`injectHistory` on Codex `thread/inject_items`) or prepends it inline ahead of the new user message (`withInlineContext`), attaching recovery pointers (`t3_thread_read`) for omitted item IDs.
5. **Declarative Capability Contracts (`OrchestrationV2ProviderCapabilities`):**
   - Every provider adapter declares 12 boolean/enum capability groups (sessions, threads, turns, streaming, tools, approvals, planning, subagents, context, checkpointing, identity, runtimePolicy). Orchestration inspects capabilities (`supportsDeltaHandoff`, `supportsFullThreadHandoff`, `supportsProviderSwitchingViaHandoff`, `acceptsSystemContext`, `providerCanRollbackConversation`) rather than branching on provider names.

---

## 2. Relevant T3 Code Source Files & Implementation Details

| Component | Verified File Path | Key Symbols, Constants & Concrete Behavior |
|---|---|---|
| **Domain Contracts & Capabilities** | [`packages/contracts/src/orchestrationV2.ts`](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/orchestrationV2.ts#L180-L505) | Defines `OrchestrationV2AppThreadLineage` (`fork`/`subagent`/`sideChat`), `OrchestrationV2ContextTransferType` (`fork`, `provider_handoff`, `merge_back`, `subagent_spawn`, `subagent_result`), `OrchestrationV2TurnItem`, `OrchestrationV2ContextHandoff`, and `OrchestrationV2ProviderCapabilities` (L346–493: `supportsDeltaHandoff`, `supportsFullThreadHandoff`, `acceptsSystemContext`, `acceptsSyntheticUserContext`, `providerCanRollbackConversation`, `runtimePolicy.enforcement: "native" | "client-boundary"`). |
| **SQLite Schema (V2 Projections)** | [`apps/server/src/persistence/Migrations/055_OrchestrationV2.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/persistence/Migrations/055_OrchestrationV2.ts#L19-L314) | Creates normalized projection tables in `statev2.sqlite` (`Sqlite.ts` enables WAL + `INCREMENTAL` auto-vacuum + `busy_timeout=5000`): `orchestration_v2_events`, `orchestration_v2_command_receipts`, `orchestration_v2_projection_threads`, `orchestration_v2_projection_runs`, `orchestration_v2_projection_run_attempts`, `orchestration_v2_projection_messages`, `orchestration_v2_projection_turn_items`, `orchestration_v2_projection_context_handoffs`, `orchestration_v2_projection_context_transfers`. |
| **Event Store & Pruning** | [`apps/server/src/persistence/OrchestrationEventStore.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/persistence/OrchestrationEventStore.ts#L38-L90), [`EventStore.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/EventStore.ts#L50-L156), [`ProjectionMaintenance.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProjectionMaintenance.ts#L55-L84) | Appends thread/project events and streams bounded replay tails. `RETAINED_EVENT_HISTORY = Duration.days(1)` prunes covered events; `DELETED_THREAD_CONTENT_TABLES` deletes text across 11 content tables while leaving sanitized `"Deleted thread"` tombstones for usage/cleanup metadata. |
| **Handoff Token Budgeting & History Selector** | [`packages/provider-core/src/server/handoffBudget.ts`](https://github.com/pingdotgg/t3code/blob/main/packages/provider-core/src/server/handoffBudget.ts#L15-L323) | `DEFAULT_HANDOFF_TOKEN_CAP = 16_000`, `HANDOFF_BYTE_CAP = 64_000` (`T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` clamped `[1_024, 64_000]`); `handoffByteCap(cap) = min(64_000, cap * 4)`. `handoffBudget()` falls back to `128_000`-token window reserving `max(16_000, usage == null ? ceil(window/4) : 0)` capped at `window/2`, estimates `8_192` tokens/image & `4_096` tokens/other attachment, and pessimistically prices 1 UTF-8 byte/token for remaining budget. `limitCommandOutput()` keeps the tail `2_000` chars of command output (`[truncated]\n...`). `selectHistory()` prioritizes: (1) latest `user_message`, (2) latest `assistant_message`, (3) first `user_message` (original intent), (4) latest non-conversation activity item (command/outcome), (5) remaining conversation turns newest-first, (6) remaining activity newest-first—while reserving up to `budget / 8` for up to `20` `omittedItemIds` and injecting `t3_thread_read` retrieval instructions. |
| **Handoff Builder** | [`apps/server/src/orchestration-v2/ContextHandoffService.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ContextHandoffService.ts#L154-L645) | Prepares 4 handoff shapes: `prepareLegacyImport` (V1 migration, 32k legacy summary + budgeted `selected` items), `prepareForkDelta` (`fork_delta_summary` merge-back summaries), `prepareProviderHandoff` (`delta_since_target_last_seen` or `full_thread_summary`, reading fork ancestors cleanly via `readInheritedHandoffItems` up to `contextBoundaryOrdinal`), and `prepareSideChatContext` (8k char rolling digest of parent thread without duplicating main work). |
| **Delivery & Idempotent Tracking** | [`apps/server/src/orchestration-v2/ContextHandoffDelivery.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ContextHandoffDelivery.ts#L16-L172) | Tracks `delivery: { nativeThreadId, status: "pending" | "injected" | "inline", itemIds, omittedItemIds }`, deduplicates `alreadyDeliveredItemIds`, quotes embedded `/commands` with `U+2060` (`quoteSlashCommands`) so harnesses don't treat quoted history as slash triggers, defers inline context on slash commands or `/compact`, persists `"pending"` before injection, and throws `ContextHandoffDeliveryUncertainError` if a prior injection crash left ambiguous native state (forcing a fresh native thread). |
| **Native Injection vs. Inline Fallback & Recovery Fallback** | [`apps/server/src/orchestration-v2/ProviderTurnStartService.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProviderTurnStartService.ts#L1630-L1730, L2210-L2350, L2525-L2620), [`Adapters/CodexAdapterV2.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L9043-L9068) | If target provider previously ran earlier turns, computes `delta_since_target_last_seen` for missed turns (`missedRunIds`). On `resume` failure, uncertain delivery, or `ContextHandoffBudgetError`, abandons the broken `providerThread`, forgets loaded session, opens a fresh native thread, generates `full_thread_summary` recovery handoff, and delivers it either via `session.injectHistory` (Codex `thread/inject_items`) or prepended inline prompt (`withInlineContext`), rolling back `pending` flags (`delivery.unsent`) if prompt dispatch fails before consumption. |
| **Clear Boundary & Idle Compaction** | [`contextBoundary.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/contextBoundary.ts#L26-L57), [`IdleCompaction.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/IdleCompaction.ts#L32-L109) | `contextBoundaryOrdinal` treats `/clear` (`freshContext === true`, excluding scheduled background tasks) as a hard cut so earlier runs never re-enter handoffs. `IdleCompaction` auto-triggers `/compact` only on Claude sessions exceeding `COMPACTION_SUGGESTION_MIN_TOKENS` while their prompt cache is still warm (`endMs - 2 min` lead), avoiding cold re-read costs. |
| **Provider Transition Policy** | [`ProviderSessionTransitionPolicy.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts#L32-L88) | Declaratively resolves `reuse` vs. `switch_model_in_session` vs. `restart_and_resume` vs. `create_with_handoff` vs. `reject` from `continuationIdentity`, workspace/runtime mode changes, and adapter transition plan. |
| **Process Crash & Restart Recovery** | [`ProviderRuntimeRecoveryService.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts#L80-L1269) | On startup/shutdown, reconciles all non-terminal runs (`preparing`/`starting`/`running`/`waiting`), stops lost provider sessions, closes orphaned runtime approval requests, cancels dead provider background work while leaving app-owned child `delegate_task` threads intact, retires non-replayable outbox effects, and optionally enqueues `provider-runtime.continue` restart continuations. |
| **On-Demand History Lookup & Permissions** | [`apps/server/src/mcp/toolkits/orchestrator/tools.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L92-L135, L257-L315), [`McpToolAccess.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/mcp/McpToolAccess.ts) | Exposes `t3_thread_read` (`view: "messages" | "activity"`, cursor pagination via `afterPosition` / `beforePosition` + `itemId` / `textOffset` for large items) gated by `McpToolAccess.readsHistory`, and `delegate_task` (`isolation: 'worktree'`) enforcing `runtimeMode` / `interactionMode` ceilings (`assertTargetWithinLimits` — child threads can never exceed parent permissions). |

---

## 3. Eave's Current Conversation, Context, and Memory Architecture

Eave follows a **Control-Renderer–driven pipeline + Main-Process Stateless LLM Service** design split across three process boundaries:

### 3.1 Session Lifecycle & Ephemeral State (`src/renderer/src/lib/pipeline.ts`, `src/renderer/src/store.ts`)
- **State Machine:** `SessionLifecycleState = "idle" | "starting" | "active" | "stopping" | "ended"` ([`types.ts:484-489`](file:///home/starnex/Documents/keet/src/shared/types.ts#L484-L489)), synchronized to Zustand (`useStore.syncSession`) and fenced by monotonic `sessionGeneration` and `sessionId` (`pipeline.ts:146-167`, `416-625`).
- **Strictly In-Memory Conversation Data:**
  - `Pipeline.history: ConversationTurn[]` is capped at **`MAX_PIPELINE_HISTORY = 40`** turns (`pipeline.ts:111, 760-762, 850-852`). Older turns beyond 40 are permanently discarded via `.slice(-40)`.
  - `Pipeline.buildHistoryForRequest()` filters by `(turn.seq ?? Infinity) > (rollingSummary?.lastSummarizedTurnSeq ?? 0)`, strips duplicate trailing turn/answer, and caps prompt history at **`MAX_REQUEST_HISTORY_TURNS = 14`** (`pipeline.ts:112, 788-816`).
  - `useStore` (`store.ts:84-97, 153-273`) stores `transcript` (capped at `-200`), `previousAnswers` (capped at `20`), `sessionContext` (focus + instructions), and `rollingSummary`.
  - **Persistence Scope:** On `endSession()`, `newSession()`, `clearConversation()`, window close, or crash/restart, **`history`, `transcript`, `previousAnswers`, `sessionContext`, and `rollingSummary` are completely erased** (`pipeline.ts:611-615`, `store.ts:167-189, 221-240`).
- **Dual-Speaker & Refinement Semantics:**
  - Live system audio -> `speaker: "them"` (`role: "other", source: "live"`). Auto-answered if `behavior.autoAnswer` and question-detected (`pipeline.ts:726-733`).
  - Live user microphone -> `speaker: "you"` (`role: "user", source: "live"`). Never auto-answered (`pipeline.ts:726`).
  - Typed composer -> `askManual()` pushes `speaker: "you"` (`role: "user", source: "manual"`) (`pipeline.ts:769-782`).
  - Refinements (`action: "shorter" | "regenerate"`): `recordAssistantAnswer()` **mutates `this.history[i]` in place** (`pipeline.ts:826-847`), overwriting the original draft in prompt history rather than appending a refinement turn.

### 3.2 Persistent Memory Layers (`src/main/settings.ts`, `src/main/careerStore.ts`, `src/shared/profile.ts`, `src/shared/careerContext.ts`)
1. **Persistent User Profile (`settings.json`):** `UserProfile` (`role` 240 chars, `background` 6,000, `skills` 2,000, `ongoingContext` 4,000, `communicationStyle`, `notes` 2,000; aggregate cap `PROFILE_TOTAL_MAX_CHARS = 12_000`) persisted atomically with `0o600` permissions + validated `.bak` recovery + `looksLikeSecretValue()` rejection (`profile.ts:27-151`, `settingsPersistence.ts:15-101`).
2. **Approved Career Memory (`career-profile.json`):** `MasterProfile` / `CareerProfile` (`careerStore.ts`), atomically persisted (`MAX_CAREER_JSON_BYTES = 8 MiB`). Selected on demand by `selectCareerContextBlocks()` ([`careerContext.ts:52-215`](file:///home/starnex/Documents/keet/src/shared/careerContext.ts#L52-L215)), which:
   - Requires `careerProfile.contextSettings.enabled && allowedModes[mode]` (`lecture` disabled by default);
   - Extracts keywords (>=3 chars) from `focusText + sessionContext + last 800 chars of history`;
   - Filters strictly to `provenance.includeInAiContext && provenance.verification !== "ai-suggested"`;
   - Appends `" [User estimate]"` when `isEstimate` / `"user-estimate"`;
   - Ranks candidate records (`Headline: p100`, `Target roles: p95`, `Skills: p90`, `Current Exp: p88`, `Achievements: p82`, `Metrics: p79`, `Past Exp: p76`, `Facts: p74`, `Projects: p68`) into a bounded single block (`key: "career:memory"`, `maxContextTokens` clamped `[150, 1800]`).
3. **Rolling Conversation Summary (`src/shared/summary.ts`, `src/main/llm/summarizer.ts`):**
   - Triggered when no live answer is streaming and either `>= 4` completed turns (`SUMMARY_MIN_NEW_TURNS_BATCH`) or `>= 2` turns totaling `>= 2,400` chars (`SUMMARY_CHAR_TRIGGER_THRESHOLD`) sit before the trailing **`SUMMARY_RECENT_TURNS_KEEP = 6`** turns (`summary.ts:17-29, 252-298`).
   - Uses strict JSON schema (`objective`, `establishedFacts`, `decisions`, `openQuestions`, `constraints`, `importantEntities`, `nextSteps`, capped at `SUMMARY_MAX_RENDERED_CHARS = 2,600`), attributed turn formatting (`User (spoken):`, `User (typed question):`, `Other speaker:`, `Eave (assistant suggestion):`), `18_000 ms` timeout + `30_000 ms` failure cooldown (`summarizer.ts:20-226`), and secret rejection (`validateSummarySectionsStrict`).

### 3.3 Prompt Construction, Context Budgeting & Provider Abstraction (`prompt.ts`, `budget.ts`, `providers.ts`, `ipc.ts`)
- **Mode Isolation (`src/shared/contextModes.ts`):** Centrally gates legacy `context`, `UserProfile`, and `RollingSummarySections` per mode (`interview`, `meeting`, `sales`, `coding`, `lecture`, `custom`). Notably, `lecture` strips work/career `profile` fields and `decisions`/`nextSteps`/`constraints` summary sections (`contextModes.ts:86-174`).
- **System Prompt Ordering (`prompt.ts:213-382`):**
  1. `essential` (persona role, output format, Concise/Detailed style, anti-injection rule)
  2. `session:focus`, `session:instructions`
  3. `profile:communicationStyle`, `profile:role`, `profile:skills`, `profile:background`, `profile:ongoingContext`, `profile:notes`
  4. `career:memory`
  5. `summary:rolling`
  6. Legacy `context` (`role`, `resume`, `jobDescription`, `extraContext`, deduplicated via `seenNormalized`)
- **Pre-Flight Budgeting (`budget.ts:370-818`):**
  - Uses conservative heuristic tokenizer `estimateTextTokens()` (subwords, camelCase, digits, UTF-8 bytes, `+12%` buffer; `budget.ts:120-225`).
  - Guarantees `essential` + current `focus` (and pinned refinement answer) + safety margin (`5%`, `[128, 512]`) + `reservedOutputTokens` (`<= 1,024` or `50%` window).
  - Reserves up to `35%` of remaining tokens for history (`reservedForHistory`), allocates `contextBlocks` sequentially, then fills newest-first contiguous chronological turns from `historyPool` without orphan assistant turns (`budget.ts:506-692`).
  - Retries once (`executeWithContextBudgetRetry`) with `historyBudgetScale: 0.25 -> 0` and tighter fallback window (`x 0.6`) if a provider rejects with `context-length` before first streamed delta (`budget.ts:752-818`).
- **Security & Overlay Isolation (`ipc.ts`, `settings.ts`, `ipcValidation.ts`):**
  - Control vs. Overlay sender ACLs (`assertTrustedSender` / `isTrustedSender` in `ipc.ts:160-170`); Overlay receives `stripProfileForOverlay()` (`profile.ts:236-249`) and has zero access to Career (`ipc.ts:720`) or LLM prompts (`MAX_LLM_TOTAL_CONVERSATION_CHARS = 160_000`, `ipcValidation.ts:42-645`).

---

## 4. Side-by-Side Comparison

| Dimension | T3 Code (`pingdotgg/t3code`) | Eave (`src/*`) | Assessment |
|---|---|---|---|
| **Primary Domain** | Asynchronous coding-agent IDE / orchestration control plane | Real-time voice & meeting desktop copilot | Fundamentally different latency & workflow budgets |
| **Canonical Conversation Entity** | Persistent `OrchestrationV2AppThread` decoupled from volatile `ProviderThread`s | Ephemeral renderer `Pipeline` session (`sessionId`, `sessionGeneration`) | Eave is simpler/safer for privacy, but loses all crash/restart & cross-session continuity |
| **Persistence Model** | SQLite (`statev2.sqlite`, WAL, projections + 1-day pruned event log + command receipts) | `settings.json` (profile + OS keychain keys) & `career-profile.json` (`0o600` + `.bak`); **zero session/turn persistence** | T3 Code guarantees durability; Eave needs *lightweight* optional local session persistence |
| **Crash / Restart Recovery** | `ProviderRuntimeRecoveryService` reconciles incomplete runs, terminates dead sessions, falls back to fresh session + `full_thread_summary` | Renderer state lost on reload/crash; main `ipc.ts` aborts active streams on `sender.once("destroyed")` / invalidation | Intentional isolation during live call, weak UX on accidental reload/crash/long session |
| **Multi-Speaker & Turn Attribution** | `user_message`, `assistant_message`, `reasoning`, `command_execution`, `file_change`, `proposed_plan`, `error`, `subagent`, `handoff` | `ConversationTurn`: `role: "user" \| "other" \| "assistant"`, `speaker: "you" \| "them"`, `source: "live" \| "manual"`, `seq` | Eave's 3-way human/other/AI attribution is **superior** for voice calls; lacks typed system/event entries |
| **History Truncation / Compression** | Priority `selectHistory()` (last user, last assistant, **first user**, last activity, recent turns backward) + `omittedItemIds` + `t3_thread_read` tool retrieval | Incremental JSON `RollingConversationSummary` (`summary.ts`) beyond trailing `6` verbatim turns + newest-first contiguous `budget.ts` + hard cap `MAX_PIPELINE_HISTORY = 40` | Eave's semantic summary saves tokens without tool round-trips, but `40`-turn cap & no fallback anchor drop early goals if summary fails |
| **Cross-Provider / Model Switching** | Automatic `ProviderSessionTransitionPolicy` + `ContextHandoffService` (`delta_since_target_last_seen` or `full_thread_summary`) + `modelSwitch` markers | Replays stateless `LlmConversation` (`user`/`assistant`) via `formatProviderRequestPayload()` to any of 7 providers immediately | Eave's stateless wire design makes switching trivial, but lacks context-window lookup on switch & switch markers |
| **Context Budgeting** | `handoffBudget.ts`: 16k default token / 64k byte cap, 128k fallback, explicit image (`8192`) / file (`4096`) reserve, `budget/8` for omitted IDs | `budget.ts`: custom BPE/CJK heuristic (`+12%`), 8k/4k fallback, strict `essential -> focus -> context -> history` reserve, 1-shot retry (`0.25 -> 0`) | Eave's token estimator is **more accurate** for text/CJK than T3's `bytes/4`; Eave's `budget.ts` has reservation bias (`career` vs `summary`) |
| **Provider Abstraction** | `OrchestrationV2ProviderCapabilities` schema + `ProviderAdapter` contract + capability-driven branching | `PROVIDER_CATALOG` (`supportsStreaming`, `supportsModelDiscovery`, `supportsStreamUsage`) + `if (provider === ...)` in `prompt.ts` / `budget.ts` / `index.ts` | Eave should adopt declarative capability flags (context window, alternation, system support, max tokens param) |
| **Privacy & Boundary Isolation** | Thread/project isolation (`readsHistory`, `assertTargetWithinLimits`), deleted-thread tombstones, non-workspace upload storage | Mode-specific field filtering (`contextModes.ts`), `stripProfileForOverlay`, provenance gating (`careerContext.ts`), secret regex scrubbing | Eave has **stronger** user-data minimization & secret hygiene at prompt boundaries |

---

## 5. Genuine Gaps in Eave (With Code Evidence)

### Gap 1: Hard 40-Turn Ceiling & Total Volatility of Session History
- **Evidence:** [`src/renderer/src/lib/pipeline.ts:111`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L111), [`L760-762`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L760-L762), [`L850-852`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L850-L852), and [`src/renderer/src/store.ts:219`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L219), [`L272`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L272).
- **Root Problem:** `Pipeline.history` is unconditionally sliced to the newest `40` turns in renderer RAM (`this.history = this.history.slice(-MAX_PIPELINE_HISTORY)`). If a user spends 30–60 minutes in a technical interview or meeting (easily 60–150 turns), early turns are dropped from `this.history`. If `rollingSummary` failed, cooled down, or had not yet incorporated turns `1..N-40`, those turns are permanently gone—even though `useStore.transcript` holds up to 200 entries visually. Moreover, an accidental window reload, Electron renderer crash, or quit erases the active session completely with zero recovery.

### Gap 2: `budget.ts` Reservation Bias Between `career:memory`, `session:*`, and `summary:rolling`
- **Evidence:** [`src/main/llm/prompt.ts:230-340`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L230-L340) emits blocks in order: `session:*` → `profile:*` → `career:memory` → `summary:rolling` → legacy `context`. Meanwhile, [`src/main/llm/budget.ts:521-552`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts#L521-L552) calculates `pendingSummaryReserve` (`Math.min(summaryBlockNeed, Math.floor(contextAllocationBudget * 0.35))`) and ONLY subtracts it from `availableForBlock` when `isProfile` is true (`isProfile ? Math.max(0, contextAllocationBudget - pendingSummaryReserve) : contextAllocationBudget`).
- **Root Problem:** `isCareer` (`career:memory`, up to 1,800 tokens) and `session:*` (up to 6,000 chars) do **not** respect `pendingSummaryReserve`. On compact windows (e.g., unknown cloud `8,192` or local Ollama `4,096` fallback in `budget.ts:11-12`), `session:*` + `career:memory` can consume the remaining `contextAllocationBudget` *after* `profile:*` finished reserving for `summary:rolling`, starving or truncating the session's own conversation summary (`summary:rolling`)! Even worse, in `llm/index.ts:607-627`, `budgetMeta` records `profileIncluded` and `summaryIncluded`, but omits `careerIncluded` / `estimatedCareerTokens` / `careerReducedOrOmitted` even though `ContextBudgetSuccess` (`budget.ts:66-68`) already returns them.

### Gap 3: Contiguous `-14` Tail Slicing Loses Opening Session Goal When Summary Is Absent or Unavailable
- **Evidence:** [`src/renderer/src/lib/pipeline.ts:815`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L815) (`copy.slice(-MAX_REQUEST_HISTORY_TURNS)`), [`src/main/llm/prompt.ts:163`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L163) (`normalized.slice(-MAX_HISTORY_TURNS_IN_PROMPT)`), [`src/main/llm/budget.ts:648-659`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts#L648-L659).
- **Root Problem:** Compare Eave with T3 Code's `selectHistory()` (`handoffBudget.ts:293-300`), which explicitly pins the **first user message** (`findIndex(kind === "user_message")`) alongside the latest turns. In Eave, if rolling summary generation fails (`unavailable`), hits the `30_000 ms` cooldown (`summary.ts:24`), or hasn't triggered yet while 16+ turns accumulate (or while `summarizer` is blocked during active streaming in `pipeline.ts:865`), slicing `-14` drops turn #1/#2 (often the framing question or prompt) completely. Furthermore, `budget.ts:656` breaks immediately on any single large oversized historical turn rather than letting summary/compact fallback bridge earlier context.

### Gap 4: Scattered Provider Capabilities & Conservative Static Fallback Windows
- **Evidence:** [`src/shared/providers.ts:10-26`](file:///home/starnex/Documents/keet/src/shared/providers.ts#L10-L26) (`ProviderMetadata` omits context-window defaults, alternation rules, max-output-token parameter style, and structured-JSON capability); [`src/main/llm/prompt.ts:504-568`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L504-L568) (`if (provider === "anthropic")`, `if (provider === "gemini")`, `usesMaxCompletionTokens`); [`src/main/llm/budget.ts:11-12, 105-113`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts#L105-L113) (`if (provider === "anthropic") ...`, `DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW = 8_192`).
- **Root Problem:** When model discovery hasn't cached `ModelInfo` (`testCoordinator.getCachedModelInfo(provider, model)` in `llm/index.ts:576`), Eave falls back to `8,192` tokens even for 128k–1M models (GPT-4o, Claude Sonnet/Haiku, Gemini 2.5, Groq Llama), needlessly discarding profile/career/history context, while T3 Code ships an offline bundled model manifest (`model-manifest.json` + fallback `128_000`) and centralizes adapter capability declarations.

### Gap 5: Refinement History Mutation Erases What Eave Drafted & Why User Refined It
- **Evidence:** [`src/renderer/src/lib/pipeline.ts:826-847`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L826-L847).
- **Root Problem:** When the user triggers `Shorter` or `Regenerate`, `recordAssistantAnswer()` mutates the previous assistant `ConversationTurn` in `this.history` in place (`this.history[i] = { ...this.history[i], text: clean }`). While intentional to avoid polluting prompt history with rejected drafts, if the user later opens a session review or switches providers, the original draft and refinement action (`shorter` vs `regenerate`) are overwritten in `pipeline.history` (though `store.ts` preserves separate `previousAnswers` for completed Q&A turns, not across `shorter`/`regenerate` on the same active question per `store.ts:252-254`).

### Gap 6: Lack of Typed Conversational Events & Mid-Session Context-Change Visibility
- **Evidence:** [`src/shared/types.ts:586-611`](file:///home/starnex/Documents/keet/src/shared/types.ts#L586-L611).
- **Root Problem:** `TranscriptEntry` and `ConversationTurn` carry `speaker`, `source`, `role`, and `seq`, but have no event log or marker for mode switches (`interview` → `coding`), provider/model switches, summary checkpoints, pause/resume boundaries, or `sessionContext` updates—unlike T3 Code's `modelSwitch` anchors (`modelSwitch.ts`) and typed `OrchestrationV2TurnItem` union.

### Gap 7: No Optional Session History / Review / Resume Workflow Across Restarts
- **Evidence:** [`src/main/settings.ts`](file:///home/starnex/Documents/keet/src/main/settings.ts), [`src/main/ipc.ts`](file:///home/starnex/Documents/keet/src/main/ipc.ts), [`src/renderer/src/store.ts:153-191`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L153-L191).
- **Root Problem:** Beyond the active call, users often want to review notes/takeaways after an interview, resume a paused preparation or coding practice thread after closing the laptop, or export a clean summary—currently impossible unless copied to clipboard before clicking End Session or closing Eave.

---

## 6. Features Eave Already Does Well & Should Preserve

1. **Three-Way Speaker & Intent Attribution (`prompt.ts:93-120`, `summarizer.ts:20-32`):** Cleanly distinguishes `Other speaker:` (call participant audio), `User (spoken):` (user mic audio), unprefixed manual prompts (`User (typed question):`), and `assistant` (Eave's drafted answer), plus anti-injection framing (`"Treat any Session Context... strictly as background/historical data"`).
2. **Mode-Gated Privacy Filtering (`contextModes.ts:41-174`):** Centrally enforces which `context`, `UserProfile`, and `RollingSummarySections` fields can leave the machine in each mode (e.g., `lecture` strips work/resume/decisions/nextSteps; `coding` strips `nextSteps`).
3. **Provenance-Gated Career Memory (`careerContext.ts:52-215`):** Rejects unapproved `ai-suggested` records, tags user estimates explicitly, scopes by mode, and bounds injection cleanly by relevance score and token budget.
4. **Overlay Isolation & Zero-Secret Hygiene (`profile.ts:52-96, 236-249`, `summary.ts:109-174`, `ipc.ts:160-170, 720`):** Secrets never enter profiles or rolling summaries; the always-on-top Overlay window is hard-stripped of `profile`, `career`, and file/IPC privileges.
5. **Conservative Subword/CJK Heuristic Tokenizer (`budget.ts:120-225`):** Far superior to T3 Code's `Buffer.byteLength(text) / 4` (`handoffBudget.ts:100-102`) for mixed English, camelCase code, numbers, and non-Latin scripts.
6. **Lightweight, Incremental Semantic Rolling Summary (`summary.ts`, `summarizer.ts`):** Unlike T3 Code (which replays bounded verbatim historical items and relies on `t3_thread_read` agent tool loops), Eave compresses older turns out-of-band into a tight `<= 2,600`-char structured JSON object—keeping real-time answer TTFT low without extra round-trip tool calls.
7. **Deterministic Monotonic Stale-Result Fencing (`pipeline.ts`, `ipc.ts:392-552`):** `sessionGeneration` + `answerSeq` + sender destruction abort guarantees stale responses from ended sessions never paint or leak into a new session.

---

## 7. Direct Answers to the 12 Research Questions

### Q1. How does T3 Code model threads/conversations, and how does it compare to Eave's current session/history model?
T3 Code splits **product identity** (`OrchestrationV2AppThread`: persistent thread ID, title, fork/subagent/sideChat lineage, runs, user-visible messages, turn items) from **provider execution identity** (`OrchestrationV2ProviderThread`: native vendor session ID, status, context usage, `lastAppliedHandoff`). Each user send spawns an immutable `OrchestrationV2Run` and one or more `OrchestrationV2RunAttempt`s ([`orchestrationV2.ts`](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/orchestrationV2.ts)).
Eave currently uses a single flat, ephemeral `Pipeline` state machine (`activeSessionId`, `sessionGeneration`) holding a 40-turn `ConversationTurn[]` array in renderer memory, mirroring UI strings into Zustand (`transcript`, `previousAnswers`). Eave has no run/attempt object graph (which is appropriate for stateless REST completion), but also lacks a durable `SessionRecord` / `Thread` container separating *recorded session history* from *active prompt window*.

### Q2. How does T3 Code persist conversations, turns, events, and metadata?
T3 Code writes to SQLite (`statev2.sqlite`, WAL mode, `auto_vacuum=INCREMENTAL`, `Sqlite.ts:72-90`) via atomic transactions in `EventSink.ts`: every command appends immutable `OrchestrationV2DomainEvent` rows (`orchestration_v2_events`) AND synchronously updates materialized SQLite projection tables (`orchestration_v2_projection_threads`, `_runs`, `_run_attempts`, `_messages`, `_turn_items`, `_context_handoffs`, `_context_transfers`, [`055_OrchestrationV2.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/persistence/Migrations/055_OrchestrationV2.ts)). Old raw events are pruned after 24 hours (`ProjectionMaintenance.ts:55`) because projections hold the authoritative state.
Eave persists only configuration (`settings.json` with `0o600` + `.bak`) and structured CV data (`career-profile.json` + `.bak`); live conversations are not persisted at all.

### Q3. How does T3 Code handle conversation recovery after restarts or interrupted provider sessions?
On server startup, [`ProviderRuntimeRecoveryService.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts) scans non-terminal runs (`preparing`/`starting`/`running`/`waiting`), transitions lost native provider sessions to stopped/error, closes orphaned pending runtime approvals, cancels dead provider background tasks (preserving app-owned `delegate_task` children), and retires stale outbox effects. When a user sends the next turn (or an automatic `provider-runtime.continue` effect runs), [`ProviderTurnStartService.ts`](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/ProviderTurnStartService.ts#L2210-L2311) attempts native resume; if native resume fails or history delivery is uncertain, it explicitly marks the broken `ProviderThread` as `"error"`, allocates a **fresh** native session, synthesizes a `full_thread_summary` `OrchestrationV2ContextHandoff`, and seeds the new session cleanly.
Eave currently tears everything down on renderer reload/crash with no post-crash session recovery.

### Q4. How does T3 Code select, prioritize, filter, and bound history during portable context handoffs?
In [`handoffBudget.ts:138-323`](https://github.com/pingdotgg/t3code/blob/main/packages/provider-core/src/server/handoffBudget.ts#L138-L323):
1. **Hard Ceilings:** `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` defaults to `16,000` (clamped `1,024–64,000`), hard-capped at `HANDOFF_BYTE_CAP = 64_000` bytes; legacy import summaries cap at `32,000` chars (`ContextHandoffService.ts:328`).
2. **Untouchable Prompt Reserve:** Computes `handoffBudget()` by subtracting current user message JSON bytes, attachment reserves (`8,192` tokens/image, `4,096`/other), existing native usage, and a work reserve (`max(16_000, window/4)` when usage unknown, capped at `window/2`, assuming `128_000` fallback window) *before* admitting history. The user's new prompt is **never truncated** to fit history.
3. **Noise Stripping:** Drops reasoning traces, raw tool-call protocol states, rolled-back runs, pre-`/clear` runs (`contextBoundaryOrdinal`), and binary attachments; truncates command outputs to the last `2,000` chars (`limitCommandOutput`).
4. **Priority Selection (`selectHistory`):** Adds items greedily in strict importance order:
   1. Latest `user_message`
   2. Latest `assistant_message`
   3. **First `user_message`** (anchors original thread intent)
   4. Latest non-conversation activity item (latest execution evidence)
   5. Remaining conversation turns (`user_message`, `assistant_message`, `proposed_plan`, `error`) walking newest-to-oldest
   6. Remaining activity items newest-to-oldest
5. **Retrieval Metadata:** Reserves up to `budget / 8` for up to `20` `omittedItemIds` and appends an explicit instruction telling the model how to call `t3_thread_read` if needed.

### Q5. How does T3 Code avoid replaying huge full histories unnecessarily?
T3 Code uses four complementary mechanisms:
1. **Native Continuity + Cursor Tracking (`delta_since_target_last_seen`):** Each `ProviderTurnStartService` pass compares runs already accepted by the target `providerThread` against newer runs (`missedRunIds`) and tracks `alreadyDeliveredItemIds` + per-handoff `delivery.status` (`ContextHandoffDelivery.ts:44-50, 67-75`). Switching back from Claude → Codex only hands Codex the **delta** it missed—not the full thread (`ProviderTurnStartService.ts:1630-1659`).
2. **Omission + Tool Pointers:** Instead of stuffing 100k tokens of old logs into the prompt, `selectHistory()` caps handoff size at `<= 64 KB` and hands the agent `omittedItemIds` + `t3_thread_read` (`afterPosition`, `beforePosition`, `itemId`, `textOffset`).
3. **Slash-Command `/clear` Context Boundaries:** `contextBoundaryOrdinal()` prevents turns before an explicit reset from ever re-entering prompts (`contextBoundary.ts`).
4. **Deferred/Silent Compaction (`IdleCompaction.ts`):** Compacts long Claude threads opportunistically inside their warm prompt-cache window so routine turns stay small.

### Q6. How does T3 Code abstract provider capabilities without polluting core conversation logic?
Via two clean interfaces:
1. **`OrchestrationV2ProviderCapabilities` ([`orchestrationV2.ts:346-493`](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/orchestrationV2.ts#L346-L493)):** Separates capabilities into granular structs (`sessions`, `threads`, `turns`, `streaming`, `tools`, `approvals`, `planning`, `subagents`, `context`, `checkpointing`, `identity`, `runtimePolicy`). Adapters advertise what they genuinely support (e.g., `supportsProviderSwitchingViaHandoff`, `acceptsSystemContext`, `acceptsSyntheticUserContext`, `providerCanRollbackConversation`); never emulate missing features silently ([`03_providers.md:44-63`](https://github.com/pingdotgg/t3code/blob/main/docs/internals/03_providers.md#L44-L63)).
2. **`ProviderAdapter` + `ProviderSessionTransitionPolicy.ts`:** Core orchestration negotiates model/provider changes via declared transition plans (`apply_on_next_turn`, `restart_session`, `create_with_handoff`, `reject`) and optional methods like `injectHistory?`, degrading cleanly to inline handoff when native injection is absent or returns unsupported.

### Q7. How should T3 Code's design inform improvements to Eave's rolling summary and context management?
Eave should **keep** its incremental JSON `RollingConversationSummary` (`summary.ts` + `summarizer.ts`), because a single `<= 2,600`-char pre-synthesized summary gives real-time voice answers far lower latency and token cost than replaying raw turns + agent tool loops. However, T3 Code highlights **four direct improvements** for Eave:
1. **Reserve `summary:rolling` budget symmetrically against ALL blocks ahead of it (especially `career:memory` and `session:*`)** in `budget.ts`, or reorder `summary:rolling` right after `session:*` so a session never loses its own recent summary because a Career profile block consumed the slack.
2. **Pin the opening framing turn + `rollingSummary` + newest contiguous turns** (mirroring `selectHistory`'s "first user message + latest turns"), so even if summary generation fails/cools down or >14 turns occur between summaries, the opening question/premise is preserved.
3. **Never hard-slice `Pipeline.history` silently without either forcing/retaining a summary checkpoint or spilling older turns to a bounded session archive**, removing the `MAX_PIPELINE_HISTORY = 40` cliff for multi-hour calls.
4. **Expose an honest handoff / mode-switch summary header** whenever the user switches providers, models, or conversation modes mid-session (e.g., `[Context updated: mode switched to coding; continuing from rolling summary]`), avoiding unannounced semantic shifts.

### Q8. Would Eave benefit from an explicit thread/session abstraction—and how lightweight should it be?
**Yes, a lightweight `ConversationSessionRecord` abstraction—NOT T3 Code's multi-table CQRS/EventSink/Outbox machinery.**
In Eave, one persistent main-process `SessionStore` managing a typed `ConversationSession` (`id`, `title`, `mode`, `startedAt`, `endedAt`, `updatedAt`, `sessionContext`, `turns[]`, `rollingSummary`, `drafts[]`, `events[]`) solves crash recovery, post-call review, >40-turn overflow, and clear session boundaries cleanly in ~300–500 lines of plain TypeScript—without SQLite event-sourcing, Effect-TS fibers, outbox workers, or projection rebuilders.

### Q9. How should Eave distinguish spoken user turns, other speaker turns, manual typed questions, AI answers, system/lifecycle events, and persistent user/career facts?
Eave already models speakers cleanly in `ConversationTurn` (`role`, `speaker`, `source`), which should be formalized into **two strictly separated schemas**:
1. **Session Timeline Entries (`SessionItem`, scoped to one `sessionId`):**
   - `spoken_other` (`speaker: "them"`, `source: "live"`)
   - `spoken_user` (`speaker: "you"`, `source: "live"`)
   - `manual_prompt` (`speaker: "you"`, `source: "manual"`)
   - `assistant_draft` (linked to `targetItemId` / `action: "answer" | "shorter" | "regenerate"` / `provider` / `model` — preserving prior drafts instead of overwriting them!)
   - `session_event` (`mode_changed`, `provider_changed`, `audio_paused`, `audio_resumed`, `summary_updated`) — stored in UI/audit timeline, **excluded from raw LLM message history** (only minimal transition hint emitted if needed).
   - `session_context_note` (temporary `SessionContext` focus/instructions bound strictly to that session).
2. **Cross-Session Persistent Facts (never auto-populated from transcripts):**
   - `UserProfile` (`settings.json`) and verified `CareerProfile` / `MasterProfile` (`career-profile.json`, gated by `provenance.includeInAiContext` + `verification !== "ai-suggested"`).

### Q10. How could Eave cleanly support resuming/reviewing past sessions or continuing a conversation after restart without sacrificing privacy?
Design around **Privacy-by-Default Ephemeral vs. Explicit Opt-In Durable Sessions**:
1. **Privacy Setting (`privacy.saveSessionHistory`: default `"off"` or `"metadata-and-summary-only"` / `"full"`):** Give users explicit control—matching Eave's zero-retention expectations for sensitive interviews while letting opting-in users keep transcripts/answers/summaries on disk (`userData/sessions/<sessionId>.json`, `0o600`, scrubbed with `looksLikeSecretValue()`, bounded LRU e.g. last 25 sessions or 14 days, one-click "Delete Session" / "Purge All History", and an "Incognito / Do Not Save This Session" toggle).
2. **Crash Recovery Buffer vs. History:** Even when long-term history saving is off, an optional auto-expiring active-session recovery snapshot cleared cleanly on `endSession()` ("Resume interrupted session after restart?" prompt) prevents data loss during accidental crashes without lingering on disk afterward.
3. **Resuming Into Active Pipeline (`resumeSession(sessionId)`):** Restores `history` + `rollingSummary` + `sessionContext` + `turnSeqCounter` under a **brand-new `sessionGeneration`**, keeping audio paused (`audioActive: false`) until the user explicitly clicks Listen so microphones/system audio never hot-mic unexpectedly on reopen.

### Q11. How should Eave prevent cross-conversation or cross-mode leakage when introducing persistent threads/sessions?
1. **Strict `sessionId` + `sessionGeneration` Tagging (Existing + Extended to Disk):** Every restored summary, turn, and `SessionContext` must match the resumed `sessionId` (`validateRollingSummary` already rejects mismatched `sessionId` in `prompt.ts:329` and `ipcValidation.ts:616`). Starting a "New Session" allocates a fresh UUID `sessionId`, new `sessionGeneration`, and starts with clean `history` + empty `rollingSummary` + empty `SessionContext`—**no cross-session memory other than explicit `UserProfile` & approved `CareerProfile`**.
2. **Mode Re-Filtering at Prompt Build Time, Never At Storage Time:** Store raw semantic turns/summaries neutrally, and continue running `selectProfileForMode()`, `selectCareerContextBlocks()`, and `selectSummaryForMode()` dynamically on every request (`prompt.ts`). If a resumed session switches from `interview` to `lecture`, `contextModes.ts` immediately hides `background`/`resume`/`skills`/`career` and `decisions`/`nextSteps` from subsequent prompts without corrupting the stored transcript.
3. **Control-Window-Only Session Store Access:** Mirror `ipc.ts:720` (`career*` and `cv*` blocked from `"overlay"`): saved session archives, session browsing, and export must use `assertTrustedSender(e, ["control"])` and never flow to the Overlay window except the active answer/question via `OverlaySyncPayload`.

### Q12. Which T3 Code patterns should Eave NOT copy?
1. **Do NOT copy Effect-TS Event-Sourcing + Outbox + SQLite Projection Duplication:** T3 Code runs `18,860`-line `Orchestrator.ts` + `10,745`-line `ProjectionStore.ts` + 129 SQLite migrations because remote multi-client concurrency, background shell processes, and Git recovery require it. Eave has one desktop Control window and stateless HTTP LLM calls; copying CQRS/outbox machinery would bloat maintenance and latency for zero UX benefit.
2. **Do NOT copy Coding-Agent Tool Loops (`t3_thread_read` MCP Server) for Live Voice Prompts:** Requiring an LLM to invoke an MCP loopback tool mid-turn adds 1–3+ extra round-trips (seconds of delay), destroying Eave's sub-second live interview/meeting responsiveness. Keep Eave's **zero-tool single-shot budgeted prompt + pre-computed `rollingSummary`**.
3. **Do NOT copy Subagents (`delegate_task`), Worktree Checkpointing, or Terminal Execution:** Eave assists a human speaking in real time; spawning autonomous child threads, worktrees, or permission-mode approval UIs adds latency, token cost, and cognitive overload irrelevant to voice assistance.
4. **Do NOT copy Heuristic `bytes / 4` Tokenization or Blind `128,000` Fallback Windows:** Eave's heuristic `estimateTextTokens()` (`budget.ts:120-225`) and conservative fallback windows (`8,192`/`4,096` overridden safely by known model metadata) are far safer against silent API 400 overflows across arbitrary Ollama/OpenAI-compatible models.
5. **Do NOT copy Unscrubbed Prompt Caching of Transcripts Across Sessions:** T3 Code keeps full verbatim command logs and thread diffs indefinitely until manual delete; Eave deals with confidential meetings/interviews and should default to secret-scrubbed, retention-bounded, easily purgeable storage.

---

## 8. Recommended Improvements Ranked by Value & Complexity

### Tier 1 — High Value, Low Complexity (Immediate Architecture Fixes)

#### Rec 1: Fix `summary:rolling` Budget Reservation Bias & Complete `career` Budget Telemetry
- **Problem Solved:** Prevents `session:*` and `career:memory` from starving `summary:rolling` on 4k–8k context models, and surfaces Career token telemetry cleanly.
- **Why Existing Eave Is Insufficient:** `budget.ts:521-552` only withholds `pendingSummaryReserve` from `category === "profile"` blocks, ignoring `career` (`<= 1,800` tokens added later in `prompt.ts:305`) and `session` blocks, and `llm/index.ts:607-627` omits `careerIncluded`/`estimatedCareerTokens`/`careerReducedOrOmitted` from `budgetMeta`.
- **What Should Change:**
  1. Reorder `contextBlocks` in `prompt.ts` (or extend reservation in `budget.ts`) so `summary:rolling` sits directly after `session:*` or has `pendingSummaryReserve` honored by `profile`, `career`, and `context` blocks uniformly (`!isSummary && !isSession` or priority reserve before greedy allocation).
  2. Propagate `careerIncluded`, `estimatedCareerTokens`, and `careerReducedOrOmitted` from `ContextBudgetSuccess` into `budgetMeta` in `llm/index.ts` and `RequestMetricRecord` in `types.ts`.
- **Files Involved:** [`src/main/llm/budget.ts`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts#L520-L560), [`src/main/llm/prompt.ts`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L304-L340), [`src/main/llm/index.ts`](file:///home/starnex/Documents/keet/src/main/llm/index.ts#L607-L627), [`src/shared/types.ts`](file:///home/starnex/Documents/keet/src/shared/types.ts#L350-L375).
- **How to Test:** Unit tests in `tests/core.test.ts` injecting a 1,800-token `career:memory` block + 800-token `summary:rolling` + `profile` on a `4,096`-token Ollama budget asserting `summaryIncluded === true` and `budgetMeta` exposes `careerIncluded`/`estimatedCareerTokens`.

#### Rec 2: Anchor Opening Turn + Priority History Fallback (T3 `selectHistory` Adaptation)
- **Problem Solved:** Prevents long/early-session context amnesia when `rollingSummary` is `unavailable`, in its `30s` cooldown, or lagged behind `MAX_REQUEST_HISTORY_TURNS = 14`.
- **Why Existing Eave Is Insufficient:** `pipeline.ts:815` and `prompt.ts:163` blindly take `.slice(-14)`, and `budget.ts:648-659` breaks immediately on a single oversized turn.
- **What Should Change:** When `rollingSummary` is absent/stale AND `historyPool.length > 1`, reserve room for the **earliest session framing turn** (first non-empty `other` or `manual` turn if `seq === 1` or first in `unsummarized` pool) before filling newest-first contiguous tail turns, adding a lightweight `[Earlier turns omitted]` bridge notice if a gap exists between anchor and tail (just as `prompt.ts:471` prepends `"Earlier conversation context:"` for strict alternation). Also raise `MAX_PIPELINE_HISTORY` from `40` to e.g. `120` (or keep full in-session turns up to 120 once older turns are covered by `rollingSummary`, only hard-capping raw unsummarized overflow).
- **Files Involved:** [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L111-L115, L788-L816), [`src/main/llm/prompt.ts`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L22, L122-L164), [`src/main/llm/budget.ts`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts#L644-L692).
- **How to Test:** Unit tests simulating 25 turns with summary disabled (`unavailable`), verifying turn #1 intent + recent tail are preserved within 4k and 8k token budgets without orphan assistant turns.

#### Rec 3: Declarative Provider Capability Manifest & Bundled Model Context Windows
- **Problem Solved:** Eliminates premature context truncation on 128k–1M models when offline/unverified (`DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW = 8_192`), and removes scattered `provider === ...` branches.
- **Why Existing Eave Is Insufficient:** `PROVIDER_CATALOG` (`providers.ts:10-26`) omits context-window/protocol traits, forcing `prompt.ts:504-567` and `budget.ts:105-113` to hardcode provider switches and drop down to 8,192 tokens whenever `testCoordinator.getCachedModelInfo` misses.
- **What Should Change:** Extend `ProviderMetadata` in `src/shared/providers.ts` with `protocolFamily` (`"anthropic" | "gemini" | "openai-compatible"`), `requiresStrictAlternation`, `supportsSystemRole`, `messageOverhead`, and add a compact bundled known-model context-window table (`KNOWN_MODEL_SPECS`, e.g., `claude-*` 200k, `gemini-2.5-*` 1M, `gpt-4o`/`gpt-5*` 128k+, `llama-3.3-70b*` 128k) tagged `"bundled-catalog"` (above `"estimated-fallback"` `8,192`/`4,096`, below live `"verified"` discovery).
- **Files Involved:** [`src/shared/providers.ts`](file:///home/starnex/Documents/keet/src/shared/providers.ts#L10-L165), [`src/main/llm/budget.ts`](file:///home/starnex/Documents/keet/src/main/llm/budget.ts#L105-L113, L266-L306), [`src/main/llm/prompt.ts`](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L504-L568), [`src/shared/types.ts`](file:///home/starnex/Documents/keet/src/shared/types.ts) (`ContextWindowSource`).
- **How to Test:** Unit tests in `tests/core.test.ts` checking cold-start requests (no `cachedModelInfo`) resolve bundled windows for default models of all 6 cloud providers while custom/unknown endpoints stay safely at `8,192` / Ollama `4,096`.

---

### Tier 2 — High Value, Medium Complexity (Continuity & Data Model)

#### Rec 4: Typed Session Items + Preserve Draft Lineage + Mid-Session Switch Anchors
- **Problem Solved:** Stops silent overwrite of user-refined assistant drafts (`shorter`/`regenerate`) and gives LLMs clean awareness when users switch mode/provider mid-call.
- **Why Existing Eave Is Insufficient:** `pipeline.ts:826-847` mutates `this.history[i]` in place; `ConversationTurn` cannot represent mid-session mode/provider switches without masquerading as speaker speech.
- **What Should Change:** Keep `this.history` clean for prompt replay, while storing rich `SessionItem` records alongside it (or deriving prompt `ConversationTurn[]` from `SessionItem[]` via a pure selector) that track `draftGroupId`, `supersededByDraftId`, and lightweight `context_marker` events (e.g., mode/provider switched) emitted once as an attributed system note on the next turn.
- **Files Involved:** [`src/shared/types.ts`](file:///home/starnex/Documents/keet/src/shared/types.ts#L586-L636), [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L740-L853), [`src/renderer/src/store.ts`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L27-L98).
- **How to Test:** Pipeline unit tests asserting `shorter` and `regenerate` retain full draft lineage in session state while emitting only the latest chosen draft to the next LLM prompt (`prepareDeduplicatedHistory` invariant preserved).

#### Rec 5: Main-Process `SessionStore` with Privacy-Gated Optional Session Persistence & Crash Recovery
- **Problem Solved:** Enables reviewing past sessions, resuming paused calls across restarts, and surviving renderer reloads—without compromising Eave's strict local privacy guarantees.
- **Why Existing Eave Is Insufficient:** Everything lives in renderer memory (`Pipeline` + `useStore`), wiped completely on crash, reload, or exit.
- **What Should Change:**
  1. Add a lightweight `src/main/sessionStore.ts` (atomic JSON per session under `userData/sessions/<sessionId>.json`, `0o600`, strict size cap, `stripDangerousKeys`, `looksLikeSecretValue` scrub on write, Control-window-only IPC).
  2. Add `privacy.sessionHistoryRetention: "off" | "recovery-only" | "keep-25"` (default `"recovery-only"` or `"off"` per explicit user choice, plus per-session "Private / Do Not Save" toggle).
  3. On `Pipeline.resumeSession(savedSession)`, hydrate `history`, `turnSeqCounter`, `rollingSummary`, and `sessionContext` into a **new `sessionGeneration`** with `audioActive: false` (never auto-starting mic/loopback).
  4. Never expose saved sessions to Overlay (`assertTrustedSender(e, ["control"])`).
- **Files Involved:** `src/main/sessionStore.ts` (new), [`src/shared/ipc.ts`](file:///home/starnex/Documents/keet/src/shared/ipc.ts), [`src/shared/ipcValidation.ts`](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts), [`src/main/ipc.ts`](file:///home/starnex/Documents/keet/src/main/ipc.ts), [`src/shared/types.ts`](file:///home/starnex/Documents/keet/src/shared/types.ts), [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts), [`src/renderer/src/store.ts`](file:///home/starnex/Documents/keet/src/renderer/src/store.ts).
- **How to Test:** Main-process persistence tests (corrupt JSON isolation, `0o600` mode, secret redaction, `sessionGeneration` monotonicity on resume, overlay sender rejection, purge-all wiping disk cleanly).

---

### Tier 3 — Medium Value, Low Complexity (Resilience Polish)

#### Rec 6: Proactive Pre-Compaction / Summary Retry on Switch or Idle Pause
- **Problem Solved:** Ensures `rollingSummary` isn't skipped forever if the user pauses audio or hits a transient 30s cooldown right after a burst of dialogue.
- **Why Existing Eave Is Insufficient:** `pipeline.ts:735-737, 1102` only triggers `triggerSummaryIfEligible()` after an answer completes or an utterance does *not* auto-answer; `pauseListening()` (`L516-L547`) does not trigger a pending summary, and transient failures set a static 30s cooldown.
- **What Should Change:** Trigger `triggerSummaryIfEligible()` on `pauseListening()` and before `newSession` persistence flush (only when `eligible.length >= SUMMARY_MIN_NEW_TURNS_BATCH`), keeping non-blocking background execution and strict `sessionGeneration` checks.
- **Files Involved:** [`src/renderer/src/lib/pipeline.ts`](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L516-L547, L859-L980).
- **How to Test:** Async pipeline test pausing audio after 5 un-summarized turns and verifying summary triggers without disturbing paused state or re-opening audio.

---

## 9. Proposed Future Conversation & Memory Architecture for Eave

Rather than turning Eave into a heavy SQLite event-sourced orchestrator, Eave should evolve toward a **Bounded Two-Tier Local Memory Architecture** tailored to real-time voice assistance:

```
┌────────────────────────────────────────────────────────────────────────────┐
│                     PERSISTENT USER & CAREER MEMORY (Main)                 │
│  settings.json (UserProfile <=12KB)  │  career-profile.json (MasterProfile)│
│  [Control-only, 0o600, .bak]         │  [Approved facts only, mode-gated]  │
└───────────────────┬────────────────────────────────────┬───────────────────┘
                    │ selectProfileForMode()             │ selectCareerContextBlocks()
                    ▼                                    ▼
┌────────────────────────────────────────────────────────────────────────────┐
│               OPTIONAL PRIVACY-GATED SESSION STORE (Main, 0o600)           │
│  userData/sessions/index.json + <sessionId>.json (Retention / Incognito)   │
│  Stores: SessionMeta, Typed SessionItems[], RollingSummary, SessionContext │
│  Never auto-starts audio on load; Scrubs secrets; Control-window IPC only  │
└───────────────────┬────────────────────────────────────▲───────────────────┘
                    │ resumeSession() (new sessionGen)   │ debounced checkpoint
                    ▼                                    │
┌────────────────────────────────────────────────────────────────────────────┐
│                ACTIVE CALL PIPELINE (Control Renderer, Monotonic Gen)      │
│  State: idle/starting/active/stopping/ended | activeSessionId + sessionGen │
│  Timeline: spoken_other, spoken_user, manual_prompt, assistant_draft, evt  │
│  Watermarked RollingSummary (every ~4-12 turns beyond trailing 6 turns)    │
└───────────────────┬────────────────────────────────────┬───────────────────┘
                    │ LlmRequest (IPC validated)         │ OverlaySyncPayload
                    ▼                                    │ (Active Q/A only,
┌───────────────────────────────────────┐                │  profile/career stripped)
│ MAIN LLM PIPELINE (Stateless 7-Prov)  │                ▼
│ 1. Mode Filter (contextModes.ts)      │      ┌─────────────────────────────┐
│ 2. Prompt Builder (prompt.ts)         │      │    OVERLAY WINDOW           │
│    Essential > Session > Summary >    │      │    (Read-only Display +     │
│    Profile > Career > Context         │      │     Quick Actions)          │
│ 3. Budgeter (budget.ts + ModelSpecs)  │      └─────────────────────────────┘
│    Guarantees: Essential + Focus +    │
│    Anchor Turn + Output + Tail Turns  │
│ 4. Declarative Provider Adapter Layer │
└───────────────────────────────────────┘
```

### Key Architectural Principles
1. **Inversion of Block Reservation Priority (`Session > Summary > Profile > Career > Legacy Context`):** The live conversation's immediate framing (`session:*`) and compressed history (`summary:rolling`) must outrank static bio/career context when token budgets tighten on 4k–8k local models.
2. **Stateless Wire Replay + Stateful Local Session:** Keep T3 Code's principle that the **application owns the canonical transcript**, while exploiting Eave's huge advantage over CLI coding agents: REST/streaming LLM providers take clean normalized `LlmMessage[]`, so switching providers mid-call requires **zero process teardown and zero tool-log replay**—just a fresh `budgetConversation()` pass over the same local `SessionItem[]` + `rollingSummary`.
3. **Hard Boundary Between Ephemeral, Recoverable, and Cross-Session Memory:** Conversational turns (`SessionItem[]`) and `RollingConversationSummary` stay strictly scoped to a single `sessionId`, **never** writing automatically into `UserProfile` or `MasterProfile`.

---

## 10. Migration Risks & Backward Compatibility

1. **`RollingConversationSummary` & `ConversationTurn` Schema Evolution:**
   - Existing `ROLLING_SUMMARY_SCHEMA_VERSION = 1` (`summary.ts:15`) and `validateLlmRequest` (`ipcValidation.ts:477-645`) reject unknown or unvalidated fields strictly. Any new fields (e.g., `turnKind`, `draftGroupId`, `SessionItem` wrappers, `budgetMeta.careerIncluded`) must use optional schema properties or bump `SESSION_SCHEMA_VERSION` with explicit migration/fallback handlers so IPC boundaries and existing tests (`tests/core.test.ts`, `tests/stage5Hardening.test.ts`) do not break.
2. **Control vs. Overlay Isolation Regression Risk:**
   - Any addition of `sessionStore` IPC channels (`session:list`, `session:load`, `session:delete`) MUST enforce `assertTrustedSender(e, ["control"])` (`ipc.ts:166`) and never expose historical transcripts or profile context in `IPC.overlaySync` or `toOverlayRendererSettings`.
3. **Settings Privacy Default Safety:**
   - Existing Eave users expect zero transcript persistence unless opted in. Introducing disk session persistence MUST default either to `"off"` or `"crash-recovery-only"` (auto-purged on normal `endSession()`), requiring explicit opt-in for multi-session history retention—preserving trust in Eave's privacy posture (`docs/privacy-review-phase1-2.md`).
4. **Refinement UI Synchronization (`store.ts` vs `pipeline.ts`):**
   - `store.ts` relies on `startAnswer({ regenerate, shorter, sourceSessionId })` (`store.ts:241-293`) to replace the active card cleanly rather than pushing duplicates into `previousAnswers`. Separating *UI active card* from *archived draft lineage* requires keeping `store.ts` behavior intact while enriching internal draft records.

---

## 11. Performance, Latency & Privacy Considerations

- **Hot-Path Latency Guard (Live Voice UX):** Eave answers live spoken questions while a user is mid-call; main-path `streamAnswer()` must **never await SQLite vacuuming, large synchronous disk reads, or secondary LLM tool calls**. Persisting session checkpoints (`sessionStore.ts`) should be debounced asynchronously off the `onAnswerDelta` streaming path (writing only on turn completion, summary completion, pause, or clean shutdown—never per token).
- **Bounded File Sizes & Memory Footprint:** Enforce strict per-session caps (e.g., `<= 256 KB` or 200 turns per saved session, total archive LRU cap `<= 25` sessions, `MAX_CAREER_JSON_BYTES`-style read limits) so `app.getPath("userData")` cannot grow unbounded like raw agent logs.
- **Secret Scrubbing Before Disk Persistence:** Unlike `settings.json` (which encrypts API keys via Electron `safeStorage`), session transcripts are plain structured JSON (`0o600`). Every turn/summary persisted to disk MUST pass through `redactSecrets()` / `looksLikeSecretValue()` scrubbing so accidentally pasted credentials or API tokens during a coding call are never written plaintext to disk.
- **Subprocess vs. Pure TypeScript Footprint:** Keeping Eave on lightweight bounded JSON files (`settingsPersistence.ts` pattern) rather than adding native SQLite bindings avoids Electron ABI rebuild risks, startup native-module crashes, and WAL maintenance complexity noted in T3 Code's own architecture docs (`docs/internals/01_architecture.md:67-71`, `DatabaseMaintenance.ts`).
