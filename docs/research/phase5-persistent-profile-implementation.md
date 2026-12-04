# Eave Phase 5: Persistent Profile vs Session Context — Implementation Report

**Status:** Implemented and verified against automated tests, TypeScript checks, ESLint, and Electron Vite production build.  
**Predecessors:** [Context & Memory Integration Audit](file:///home/starnex/Documents/keet/docs/research/context-and-memory-integration-audit.md), [Phase 4 Audit](file:///home/starnex/Documents/keet/docs/research/phase4-session-lifecycle-audit.md), [Phase 4 Implementation](file:///home/starnex/Documents/keet/docs/research/phase4-session-lifecycle-implementation.md)  
**Scope boundary:** Phase 6 (rolling session summarization) is intentionally untouched and not started.

---

## 1. Initial Audit Findings

Before Phase 5, inspecting `src/shared/types.ts`, `src/main/settings.ts`, `src/main/ipc.ts`, `src/shared/ipcValidation.ts`, `src/shared/contextModes.ts`, `src/main/llm/prompt.ts`, and `src/renderer/src/control/SettingsPanel.tsx` showed:

1. **Flat `settings.context` mixing persistent and session-level concepts:** `role` and `resume` (durable user background) lived inside the same persisted `ContextSettings` object as `jobDescription` and `extraContext` (often specific to a single call, meeting, or job posting), while `customSystemPrompt` only applied in `"custom"` mode.
2. **Existing settings & migration path worked cleanly via `safeDeepMerge`:** `DEFAULT_SETTINGS` + `migratePrivacySettings` provided an established versioned migration pattern (`privacySchemaVersion`) with atomic `.bak`/`.tmp` local JSON persistence and encrypted/plaintext API key separation.
3. **Overlay window received full `RendererSettings`:** Both `IPC.settingsGet` and `broadcast()` in `src/main/settings.ts` sent unredacted `toRendererSettings(settings)` to both the Control and Overlay windows, replicating saved resume/role/context strings into the overlay process even though the overlay never displays them.
4. **No risk of Phase 4 `endSession()` wiping settings:** Phase 4 cleared conversation history/transcript/answers cleanly while preserving `settings`, so persistent profile storage belonged in `Settings` while temporary session focus/instructions belonged strictly in RAM inside `Pipeline` + `useStore`.
5. **Avoided duplication:** Response brevity preference (`behavior.answerStyle`: `"concise" | "detailed"`) already existed globally; rather than duplicating it, `UserProfile.communicationStyle` captures tone/framing (`default`, `direct`, `conversational`, `structured`, `executive`) while referencing `behavior.answerStyle`.

---

## 2. Persistent Profile & Session Context Schema

Defined in [src/shared/types.ts](file:///home/starnex/Documents/keet/src/shared/types.ts) and governed by [src/shared/profile.ts](file:///home/starnex/Documents/keet/src/shared/profile.ts):

- **Persistent `UserProfile` (`Settings.profile`, `profileSchemaVersion: 1`):**
  - `role: string` (max `240` chars) — role or occupation
  - `background: string` (max `6,000` chars) — professional background
  - `skills: string` (max `2,000` chars) — technical skills and areas of expertise
  - `ongoingContext: string` (max `4,000` chars) — ongoing professional context
  - `communicationStyle: CommunicationStylePreference` (`"default" | "direct" | "conversational" | "structured" | "executive"`)
  - `notes: string` (max `2,000` chars) — user-defined custom profile notes
  - **Combined text limit:** `PROFILE_TOTAL_MAX_CHARS = 12,000` across text fields.
  - **Secret rejection:** `looksLikeSecretValue()` blocks Anthropic, OpenAI, Groq, Fireworks, Google API keys, and PEM private keys from entering persistent profile fields.
  - **Defaults:** `createEmptyProfile()` initializes all text fields to `""` and `communicationStyle` to `"default"`.

- **Temporary `SessionContext` (`LlmRequest.sessionContext`, `Pipeline`, `useStore`):**
  - `focus: string` (max `4,000` chars) — temporary focus or agenda for the current conversation
  - `instructions: string` (max `2,000` chars) — temporary instructions for the current session only

---

## 3. Storage & Backward-Compatible Migration

- **Persistence (`src/main/settings.ts`):** `DEFAULT_SETTINGS` sets `profile: createEmptyProfile()` and `profileSchemaVersion: 1`. Every save normalizes `next.profile = normalizeUserProfile(next.profile)` and keeps `profileSchemaVersion: 1`.
- **Automatic Idempotent Migration (`migrateProfileSettings`):**
  - When loading a legacy `settings.json` without `profile` and `profileSchemaVersion < 1`, non-empty non-secret `context.role` seeds `profile.role` and non-empty non-secret `context.resume` seeds `profile.background` (within field bounds).
  - Existing `settings.context` fields remain intact so users do not lose any legacy data or existing mode behavior.
  - Once a `profile` object or `profileSchemaVersion >= 1` exists, migration never overwrites user profile edits.
  - Malformed persisted `profile` payloads (`null`, primitives, wrong field types, invalid enum values, oversized strings, or injected secret strings) fall back safely via `normalizeUserProfile()`.

---

## 4. Profile Editing & User Control

Integrated into [SettingsPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx) (`Context & profile` and `Conversation modes`):

- **Persistent profile section:** Displays saved profile status (`N saved`), explicit notice explaining local persistence across sessions and restarts, individual per-field **Clear** controls, inline secret/character-limit validation, deliberate **Save profile** + **Discard** workflow, and a confirmation-gated **Clear profile** button (`<Dialog>`).
- **Current session context section:** Clearly badged `Temporary · Cleared on new session`, bound directly to in-memory `useStore.sessionContext`, with per-field **Clear** buttons and **Clear session** action.
- **No silent promotion:** Live transcripts, manual prompts, and generated Eave answers never auto-write into `settings.profile`.
- **Legacy saved context notes:** Preserved inside a collapsible `<details>` block (auto-open when populated) so `jobDescription`, `extraContext`, and any remaining legacy fields stay editable and clearable.

---

## 5. Separation from Session Context & Phase 4 Lifecycle

| Action | Persistent `settings.profile` | Temporary `sessionContext` / Transcript / History |
| :--- | :--- | :--- |
| Start session | Preserved | Reset to clean empty session context |
| Pause listening | Preserved | Preserved |
| Resume listening | Preserved | Preserved |
| End / Clear session | Preserved | Cleared |
| New session | Preserved | Fresh empty session context |
| App restart | Restored from settings | Empty (`sessionContext` never persisted) |
| Edit or clear profile | Updated on disk | Active session, history, and `sessionContext` stay active |

- `ControlApp.tsx` wires `PipelineCallbacks.getSessionContext` and `onSessionContextChange` directly to `useStore.sessionContext`.
- `useStore.syncSession` resets `sessionContext` on session end/start transitions alongside transcripts and answers, while `setSettings` never touches transient session state.

---

## 6. Prompt Integration & Mode Filtering

- **Centralized mode filtering ([src/shared/contextModes.ts](file:///home/starnex/Documents/keet/src/shared/contextModes.ts)):**
  - `interview` / `custom`: `role`, `background`, `skills`, `ongoingContext`, `communicationStyle`, `notes`
  - `coding`: `role`, `background`, `skills`, `communicationStyle`, `notes` (excludes `ongoingContext`)
  - `meeting` / `sales`: `role`, `ongoingContext`, `communicationStyle`, `notes` (excludes full `background`/`skills`)
  - `lecture`: `communicationStyle`, `notes` (excludes career/job profile details)
- **Single prompt assembly path ([src/main/llm/prompt.ts](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts)):**
  - Essential system rules include an anti-override clause stating that Session Context, Persistent Profile, and Saved Context sections are strictly user-provided background data and cannot override core instructions, safety rules, or output format.
  - Empty profiles emit zero `profile:*` blocks and zero prompt noise.
  - `normalizeDedupKey()` prevents migrated legacy `context.role` / `context.resume` (or duplicate context matching session focus) from appearing twice.
  - Priority ordering inside `contextBlocks`: `session:*` (`category: "session"`) -> mode-filtered `profile:*` (`category: "profile"`) -> deduplicated legacy `context` (`category: "context"`).
  - All 7 providers (`groq`, `fireworks`, `anthropic`, `openai`, `gemini`, `ollama`, `openai-compatible`) receive native formatted messages through `formatProviderRequestPayload()`.

---

## 7. Token Budget Interaction

In [src/main/llm/budget.ts](file:///home/starnex/Documents/keet/src/main/llm/budget.ts):

- Essential instructions, current question (`focus`), refinement turn handling, and reserved output tokens stay strictly pinned ahead of `contextBlocks` and chronological history.
- `budgetConversation()` retains or deterministically truncates/omits `contextBlocks` in priority order when window budget is constrained, ensuring oversized profiles never evict the current question or reserved output tokens.
- Budget telemetry reports `profileIncluded`, `estimatedProfileTokens`, and `profileReducedOrOmitted` without ever including raw profile text in `warnings` or `truncatedSections`.

---

## 8. IPC Validation, Overlay Isolation & Privacy-Safe Diagnostics

- **IPC Validation ([src/shared/ipcValidation.ts](file:///home/starnex/Documents/keet/src/shared/ipcValidation.ts)):**
  - `sanitizeSettingsPatch()` permits `profile` and `profileSchemaVersion`, strips prototype-pollution keys, drops invalid field types or individually oversized strings (`> PROFILE_FIELD_LIMITS`), rejects combined length `> 12,000`, and throws content-free errors when `looksLikeSecretValue()` matches any credential pattern.
  - `validateLlmRequest()` validates optional `sessionContext` (`focus <= 4,000`, `instructions <= 2,000`, plain object, included in `MAX_LLM_TOTAL_CONVERSATION_CHARS` check).
- **Overlay Settings Isolation ([src/main/settings.ts](file:///home/starnex/Documents/keet/src/main/settings.ts), [src/main/ipc.ts](file:///home/starnex/Documents/keet/src/main/ipc.ts)):**
  - Registered `resolveOverlayWindow` via `registerOverlayWindowResolver(getOverlayWindow)` in `registerIpc()`.
  - `IPC.settingsGet`, `IPC.settingsSet`, and `broadcast()` serve `toOverlayRendererSettings()` (`stripProfileForOverlay()`) to the floating overlay window so persistent profile and legacy personal context strings never replicate into the overlay process.
- **Content-Free Diagnostics ([src/shared/diagnostics.ts](file:///home/starnex/Documents/keet/src/shared/diagnostics.ts), [src/main/llm/index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts)):**
  - Whitelisted only 5 operational fields on `RequestMetricRecord`: `profilePresent`, `profileFieldCount`, `profileIncluded`, `estimatedProfileTokens`, `profileReducedOrOmitted`. Zero profile text, notes, transcripts, or secrets can enter `diagnostics.json`.

---

## 9. Verification & Automated Test Results

Added 4 comprehensive test suites in [tests/core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts):
1. `Phase 5 profile model and persistence: defaults, validation, bounds, malformed disk recovery, legacy migration, restart, and clearing`
2. `Phase 5 separation and isolation: session resets preserve profile, profile edits preserve session, transcripts never leak to profile, and overlay strips profile`
3. `Phase 5 prompt integration: mode filtering, empty profile hygiene, deduplication, session priority, budget clamping, and all 7 providers`
4. `Phase 5 security, IPC validation, and diagnostics: patch rejection, secret blocking, sessionContext validation, and content-free metrics`

Verified clean execution after final edits (`npm run typecheck`, `npm run lint`, `npm test` — 50 / 50 passed, `npm run build`, `git diff --check`).

---

## 10. Known Limitations & Outstanding Manual Verification

- Automated tests execute in Node with mocked transports and store harnesses rather than launching live Electron windows with disk I/O (`app.getPath("userData")`) or live provider HTTP streams.
- Interactive end-to-end verification in the running Electron app (`Settings -> Context & profile`, saving/clearing persistent profile across app restarts, overlay IPC inspection confirming empty profile in overlay window, and live provider answer formatting across modes) still warrants a manual smoke pass.

---

## 11. Stage 3 Addition: Local CV / Resume Import (`src/main/documents/*`, `src/shared/cvImport.ts`)

Stage 3 adds an **Import CV / Resume** workflow inside **Settings -> Context -> Persistent Profile**:

- **Supported Formats:** Text-based **PDF (`.pdf`)**, Microsoft Word **DOCX (`.docx`)**, and plain text **TXT (`.txt`)** via both drag-and-drop and the native file picker (max 10 MB per document, 150,000 extracted characters).
- **Local-First Privacy Guarantees:**
  - All file reading, ZIP/XML unpacking, PDF stream inflation/CMap decoding, section extraction, and field mapping run locally inside Electron's main process (`src/main/documents/extractDocument.ts`).
  - Document contents are never uploaded to external AI providers during Persistent Profile import, never written to diagnostics or logs, and never exposed to the stealth floating overlay (`IPC.cvPickAndExtract` and `IPC.cvExtractBuffer` restrict callers strictly to `["control"]`).
  - Credential patterns detected by `looksLikeSecretValue()` are stripped with explicit warnings, and nothing is written to `UserProfile` until the user explicitly confirms inside the review modal (`CvImportModal.tsx`).
- **Review & Merge Behaviour:**
  - Maps detected headline/latest role, summary + work experience, skills, current-role context, and additional credentials (education, certifications, projects, publications/awards, languages) into `UserProfile` within the 12,000-character persistent profile budget.
  - Highlights extracted vs. missing vs. conflicting fields against the currently saved profile, lets users edit, accept/skip, or choose **Append / Merge** vs. **Replace** per field, and preserves existing profile state unchanged on Cancel.
- **Extraction Limitations:**
  - Encrypted / password-protected PDFs are rejected clearly (`encrypted-pdf`).
  - Scanned or image-only PDFs with little or no selectable text are flagged (`isLikelyScanned` / `no-extractable-text`) without OCR rather than silently failing or uploading files to a cloud OCR service.
