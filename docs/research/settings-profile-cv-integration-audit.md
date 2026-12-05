# Eave — Settings, Profile & CV Data Integration Audit
## Read-Only Architectural Audit and Consolidation Plan

**Date:** 2026-12-05  
**Scope:** Read-only architectural audit across Eave's Settings UI, Persistent Profile, Legacy Context, Ephemeral Session Context, dual CV Importers, Career / CV Studio (`MasterProfile`), T3 live AI prompt assembly, Audio/Speech/Provider settings, Backup/Reset handlers, and Overlay privacy boundaries.  
**Reference Audits Considered:**  
- [career-workspace-end-to-end-audit.md](file:///home/starnex/Documents/keet/docs/research/career-workspace-end-to-end-audit.md)  
- [career-workspace-implementation-report.md](file:///home/starnex/Documents/keet/docs/research/career-workspace-implementation-report.md)  
- [context-and-memory-integration-audit.md](file:///home/starnex/Documents/keet/docs/research/context-and-memory-integration-audit.md)  
- [phase5-persistent-profile-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase5-persistent-profile-implementation.md)  
- [phase7-integration-reliability-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase7-integration-reliability-implementation.md)

---

## Executive Summary

### 1. What Is Currently Duplicated
- **Two competing CV upload pipelines & modals:** [src/renderer/src/components/CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/CvImportModal.tsx) (opened by two duplicate buttons inside **Settings → Context → Profile** at [SettingsPanel.tsx:1224,1253](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1224)) vs [src/renderer/src/career/CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx) (used by **Career → CV Studio**).
- **Four overlapping user-background / context text stores entering live LLM prompts:**
  1. `settings.profile` (`role`, `background`, `skills`, `ongoingContext`, `communicationStyle`, `notes`) in `settings.json` ([SettingsPanel.tsx:1212-1467](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1212-L1467)).
  2. `career-profile.json` (`MasterProfile.identity`, `summaries`, `experience`, `skills`, `verifiedMetrics`, `cvDrafts`) in [careerStore.ts](file:///home/starnex/Documents/keet/src/main/careerStore.ts).
  3. Legacy `settings.context` (`role`, `resume`, `jobDescription`, `extraContext`) in `settings.json` ([SettingsPanel.tsx:1551-1627](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1551-L1627)).
  4. Ephemeral `useStore.sessionContext` (`focus`, `instructions`, `sourceCvVersionId`, `sourceCvName`, `sourcePrepId`) in RAM ([store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts)).
- **Duplicate preference control inside Profile:** **Settings → Profile** renders `Preferred answer length` (`settings.behavior.answerStyle`, [SettingsPanel.tsx:1306-1325](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1306-L1325)), duplicating **Settings → Assistant behaviour → Response style** ([SettingsPanel.tsx:1179-1195](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1179-L1195)).
- **Redundant legacy API keys nav item:** `section === "keys"` ([SettingsPanel.tsx:524-544, 1031-1063](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L524-L544)) duplicates inline key inputs inside `AiProvidersPanel` and has zero active deep-links.

### 2. What Is Currently Disconnected
- **Settings CV upload bypasses CV Studio & immutable PDF storage:** Importing a CV via **Settings → Profile → Import CV / Resume** calls `documents.extractBuffer` only, ignores `stagingId`/`sha256`, **never calls `documents.preserveOriginal`**, leaves `career/originals/` and `MasterProfile.sourceDocuments` empty, creates no `MasterCVDraft`, attaches no provenance, and truncates experience/skills into 12,000-char flat prose strings inside `settings.json`.
- **One-way, manual-only bridge back from CV Studio:** Career only updates `settings.profile` when the user manually clicks `Sync Verified Summary to Persistent Profile` inside **Career → Backup & sync** ([BackupSyncPanel.tsx:186-197](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx#L186-L197) → `careerProfileToUserProfileDraft` in [career.ts:3045-3113](file:///home/starnex/Documents/keet/src/shared/career.ts#L3045-L3113)). There is **no reverse sync** from Settings Profile to CV Studio and **no automatic projection**.
- **Duplicate token spend & drift in live prompts:** [prompt.ts:231-360](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L231-L360) injects both `settings.profile` (`profile:*`) and `careerProfile` (`career:memory`) plus legacy `settings.context`. Because `careerProfileToUserProfileDraft` formats summaries differently than `selectCareerContextBlocks`, exact-string `normalizeDedupKey` fails to deduplicate them, risking contradictory or doubled background tokens.
- **Mode permission split across Settings and Career Memory:** **Settings → Conversation modes** ([SettingsPanel.tsx:1140-1144](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1140-L1144)) advertises `Profile` and `Saved context` per-mode access without showing `careerProfile.contextSettings.allowedModes`.
- **Session context CV lineage blind spot in Settings:** `SettingsPanel` checks `hasSessionContext` using only `focus` and `instructions` ([SettingsPanel.tsx:465-466](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L465-L466)), ignoring `sourceCvVersionId` / `sourceCvName` shown by [LivePanel.tsx:636-638, 746-754](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L636-L638).
- **Split reset & backup boundaries:** `window.keet.settings.reset()` clears `settings.json` without touching Career; `window.keet.career.reset()` clears Career + `originals/` without clearing `settings.profile`/`settings.context`; JSON backup excludes binary original files in `career/originals/`.

### 3. What Should Become the Source of Truth
- **Professional facts, CV history, skills, experience, identity & original documents:** **`career-profile.json` (`MasterProfile` + `career/originals/`)** managed inside **CV Studio** and **Career Memory**.
- **Response tone & application-level instructions:** **`settings.json`** should remain authoritative ONLY for behavioral preferences (`communicationStyle`, `behavior.answerStyle`, `persona`, `customSystemPrompt`), non-career general notes (`notes`), AI/STT providers, API keys, audio capture, appearance, and window privacy.

### 4. What Should Remain in Settings
- **Workspace:** `General` (readiness, onboarding trigger, scoped reset), `Appearance` (theme + floating overlay opacity/fontSize/click-through).
- **AI & Preferences:** `AI providers` (consolidated with keys), `Conversation modes` (plus read-only visibility into Career Memory mode status), `Assistant behaviour`.
- **Input:** `Audio` (diagnostics + devices + VAD thresholds), `Speech recognition` (STT provider/model/language).
- **AI Personalization & Session:** `Communication & Style` (`communicationStyle` + general non-career personal notes), live ephemeral `Session context` (focus, instructions, and active CV reference badge), plus legacy `Saved context notes` (`jobDescription`/`extraContext`) clearly deprecated/hidden unless populated or used for non-career calls (meetings/sales/lectures).
- **Privacy, Shortcuts & Help:** `Privacy`, `Keyboard shortcuts`, `How Eave works`.

### 5. What Should Move to CV Studio
- **All CV uploading / PDF extraction / conflict review** (`components/CvImportModal.tsx` retired; redirect any Settings trigger directly to **CV Studio → Import CV**).
- **Editing of professional role/headline, background, employment history, and technical skills** (eliminating editable career copies `settings.profile.role`, `settings.profile.background`, `settings.profile.skills`, `settings.profile.ongoingContext`, and legacy `settings.context.role` / `settings.context.resume`).

### 6. What Should Connect to Career Memory and Interview Prep
- Live interview context (`prompt.ts` & `careerContext.ts`) should consume verified facts + selected `sourceCvVersionId` directly from `MasterProfile` / **Career Memory** (instead of duplicating career text in `settings.profile`), using `settings.profile` solely for lightweight style/communication preferences or explicit read-only projection if fallback compatibility is kept temporarily.
- Mode governance in **Settings → Conversation modes** should reflect **both** mode prompts and `Career Memory` allowed-mode toggles (linking directly to **Career Memory**).

### 7. Safest Implementation Order
1. **Additive bridge & deprecation notice:** Replace `components/CvImportModal.tsx` entry points with a clean shortcut/handoff to **CV Studio → Import CV** and update Settings Session Context panel to surface `sourceCvVersionId`/`sourceCvName`.
2. **Idempotent migration (`profile` / legacy `context` → `MasterProfile`):** Before hiding editable `role`/`background`/`skills`/`ongoingContext` fields in Settings, migrate any non-empty legacy `settings.profile` / `settings.context.{role, resume}` values into `MasterProfile` structured/pending records *only if* `MasterProfile` does not already contain confirmed equivalents (zero overwriting of confirmed CV Studio records).
3. **Eliminate double LLM prompt injection (`prompt.ts`):** When `MasterProfile` supplies verified Career context (`career:memory`), suppress duplicate derived `profile:role/background/skills` prose unless `MasterProfile` is empty & legacy fields exist cleanly.
4. **Refined Settings IA & unified Data Management:** Consolidate `Profile` + `Saved context` + `AI & Keys` navigation cleanly, add explicit **Data Management** controls distinguishing Settings Reset vs Career Reset vs Full App Reset & backup awareness.

### 8. Architectural Decisions Requiring User Approval
1. Should `settings.profile.{role, background, skills, ongoingContext}` be retired immediately once migrated additively into `MasterProfile`, or kept read-only as a legacy mirror for one release?
2. Should `settings.profile.communicationStyle` and `settings.profile.notes` (plus non-career `Saved context notes` for Meeting/Sales/Lecture calls) remain in **Settings → Personalization** so non-job-interview users don't have to visit **Career** to set meeting context?
3. When exporting backups in `BackupSyncPanel`, should Eave add an optional `.zip`/folder bundle mode to include immutable binary PDFs in `career/originals/`, or keep portable JSON lightweight with metadata + file hash verification?
4. Should `settings.reset()` remain strictly preferences/keys reset (leaving CV Studio data safe), paired with a second explicit `"Reset Career & Documents"` action right beside it in General/Privacy?

---

## 1. Complete Settings Inventory

Every Settings surface across Control, Overlay, Onboarding, Tray, and Popover was inspected:

| UI Surface / File | Section / Control Group | Exact Fields / Actions Controlled | Storage / Target |
|---|---|---|---|
| [SettingsPanel.tsx:573-633](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L573-L633) | **Workspace → General** | `Test connection` (`llm.test`), `Open setup guide` (`onOpenOnboarding`), `Reset settings` (`settings.reset()`) | Main `diagnostics` & `settings.json` |
| [SettingsPanel.tsx:635-731](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L635-L731) | **Workspace → Appearance** | Theme (`dark`/`light`/`system`), Floating overlay `opacity` (`0.7–1`), `fontSize` (`12–20`), `clickThrough` | `settings.appearance`, `settings.overlay`, `overlay.setClickThrough` |
| [AiProvidersPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AiProvidersPanel.tsx) | **AI → AI providers** | Active `llm.provider`, per-provider `llm.model` + `providerModels`, `ollamaBaseUrl`, `openaiCompatibleBaseUrl`, inline `SecureKeyField` (`setApiKey`), live `listModels`, `llm.test`, `diagnostics.runBenchmark` | `settings.json` (`safeStorage` encrypted keys) |
| [SettingsPanel.tsx:1031-1063](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1031-L1063) | **Setup → API keys** (`section === "keys"`) | All 6 `SecureKeyField` inputs + OS keychain warning (shown in sidebar only when `!readiness.ready`) | `settings.json` (`encryptedApiKeys` / `apiKeys`) |
| [SettingsPanel.tsx:1065-1170](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1065-L1170) | **AI → Conversation modes** | Active `context.persona` (`interview`, `meeting`, `sales`, `coding`, `lecture`, `custom`), `context.customSystemPrompt` | `settings.context` (`settings.json`) |
| [SettingsPanel.tsx:920-976](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L920-L976) & [AudioCheck.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AudioCheck.tsx) | **Input → Audio** | Live Mic/System probe, `micDeviceId` selector, `micEnabled`, `systemEnabled`, `vadThreshold` (`0.005–0.05`), `silenceMs` (`350–2000`) | `settings.capture` (`settings.json`) & WebAudio `Pipeline` |
| [SettingsPanel.tsx:978-1021](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L978-L1021) | **Input → Speech recognition** | `stt.provider` (`local-whisper`, `groq`, `openai`), `stt.model`, `stt.language` | `settings.stt` (`settings.json`) & `main/stt` / `localWhisperClient` |
| [SettingsPanel.tsx:1212-1467](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1212-L1467) | **Context → Profile** | `Import CV / Resume` (2 buttons), `Clear profile`, `profile.role`, `profile.communicationStyle`, `behavior.answerStyle` (duplicate), `profile.background`, `profile.skills`, `profile.ongoingContext`, `profile.notes`, Save/Discard | `settings.profile` + `settings.behavior` (`settings.json`) |
| [SettingsPanel.tsx:1469-1549](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1469-L1549) | **Context → Session context** | Ephemeral `sessionContext.focus`, `sessionContext.instructions`, `Clear session` | `useStore.sessionContext` + `Pipeline.sessionContext` (RAM only) |
| [SettingsPanel.tsx:1551-1627](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1551-L1627) | **Context → Saved context** | `context.jobDescription`, `context.extraContext`, conditional legacy `context.role` & `context.resume`, `Clear context` | `settings.context` (`settings.json`) |
| [SettingsPanel.tsx:1172-1210](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1172-L1210) | **Preferences → Assistant behaviour** | `behavior.answerStyle` (`concise`/`detailed`), `behavior.autoAnswer`, `behavior.autoAnswerQuestionsOnly` | `settings.behavior` (`settings.json`) |
| [SettingsPanel.tsx:733-918](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L733-L918) | **Preferences → Privacy** | Runtime capture status banner, `overlay.contentProtection`, `overlay.protectMainWindow`, `overlay.autoHideMainOnListen`, `overlay.visibleOnAllWorkspaces`, `Hide all windows` (`panicToggle`), `overlay.neverStealFocus`, `overlay.hideFromDock` | `settings.overlay` + Electron `BrowserWindow` flags |
| [SettingsPanel.tsx:1629-1684](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1629-L1684) | **Preferences → Keyboard shortcuts** | Read-only display + OS global shortcut registration status (`Ctrl/Cmd+\`, `Enter`, `Shift+C`, `Shift+H`) | `getPrivacyRuntimeStatus().shortcuts` |
| [SettingsPanel.tsx:1686](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1686) & [HowEaveWorks.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/HowEaveWorks.tsx) | **Help → How Eave works** | Static architectural overview | Display only |
| [OnboardingModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/OnboardingModal.tsx) | **First-run Modal** | Sets `llm.provider`, API key / Ollama URL, `capture.micEnabled`/`systemEnabled`, `onboarding.completed`/`skipped` | `settings.json` |
| [SetupPopover.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/SetupPopover.tsx) | **Header Readiness Popover** | Triggers `llm.test()`, read-only audio probes (`AudioProbe`), links into `Settings -> AI / Audio` | Transient UI + `diagnostics` |
| [OverlayApp.tsx:215-245](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx#L215-L245) | **Floating Overlay Controls** | Live quick-adjustments for `overlay.opacity`, `overlay.clickThrough`, hide button | Writes back to `settings.overlay` |

---

## 2. Detailed Profile and CV Upload Analysis

### Traced End-to-End Flow of Current Settings Profile & CV Upload

```
Settings -> Context -> Profile (SettingsPanel.tsx:1224 / 1253)
  │
  ▼ Opens src/renderer/src/components/CvImportModal.tsx (Legacy Profile Importer)
  │
  ├─▶ window.keet.documents.extractBuffer({ fileName, data })
  │     │
  │     ▼ IPC.cvExtractBuffer -> src/main/ipc.ts -> extractResumeDocument() + stageOriginalDocument()
  │     └─ Returns text, charCount, warnings, AND stagingId / sha256 / byteSize
  │
  ├─▶ ❌ BUG / DISCONNECTION: components/CvImportModal.tsx IGNORES stagingId & sha256!
  │     • NEVER calls window.keet.documents.preserveOriginal(...)
  │     • Original PDF bytes vanish from memory when modal closes
  │     • Zero record written to career-profile.json or MasterProfile.sourceDocuments
  │
  ├─▶ parseResumeText(res.text) -> buildUserProfileProposalFromCv(...) [cvImport.ts:766]
  │     • Flattens CV into 5 bounded prose strings within 12,000-char cap:
  │       role (240), background (6000), skills (2000), ongoingContext (4000), notes (2000)
  │     • Truncates excess career data silently with only a character-limit warning
  │     • Discards structured provenance (verification, sourceType, timestamps, job metrics)
  │
  └─▶ handleConfirmCvImport() -> window.keet.settings.set({ profile }) -> settings.json
        • Does NOT create MasterCVDraft
        • Does NOT populate career-profile.json experience/skills/education
        • Overwrites/merges flat text in settings.profile ONLY
```

### Diagnosis Against Audit Hypotheses
Evidence across [SettingsPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx), [components/CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/CvImportModal.tsx), [career/CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx), [profile.ts](file:///home/starnex/Documents/keet/src/shared/profile.ts), and [phase5-persistent-profile-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase5-persistent-profile-implementation.md) proves **three simultaneous realities**:

1. **Historical Predecessor (Predated CV Studio):** `settings.profile` (`profileSchemaVersion: 1`) + `components/CvImportModal.tsx` (Stage 3 addition) were built cleanly during Phase 5 *before* the Career / CV Studio subsystem (`career.ts`, `careerStore.ts`, `CareerWorkspace.tsx`) existed.
2. **Duplicate CV Parser Consumer Without Provenance:** When Career Intelligence / CV Studio was added, both workspaces kept importing `@shared/cvImport`, resulting in two separate modals (`components/CvImportModal.tsx` writing prose strings into `settings.json`, vs `career/CvImportModal.tsx` writing immutable originals + structured records + `MasterCVDraft` into `career-profile.json`).
3. **One-Way Manual Projection + Redundant Prompt Consumer:** Today `careerProfileToUserProfileDraft` ([career.ts:3045](file:///home/starnex/Documents/keet/src/shared/career.ts#L3045)) performs a manual, one-way export from `MasterProfile` into `settings.profile`, while [prompt.ts:231-360](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts#L231-L360) feeds **both** into the AI system prompt—causing silent inconsistency whenever the user edits only one side.
4. **One Distinct Supplementary Value Inside `settings.profile`:** `communicationStyle` (`"default" | "direct" | "conversational" | "structured" | "executive"`) and lightweight `notes` (non-CV constraints for any call) represent conversation style/application preferences rather than CV facts and belong in **Settings**, NOT inside a CV document.

---

## 3. Cross-Feature Integration Map

### A. Personal Identity
- **Career / CV Studio (`MasterProfile.identity`):** Owns `fullName`, `headline`, `location`, `targetCountry`, `targetRegions`, `workPreferences`, `links` (`GitHub`, `LinkedIn`, `Portfolio`). Note: `email`/`phone`/`photo` are **not** stored explicitly in either `settings.profile` or `MasterIdentity` (email/phone appear only inside extracted CV Markdown/text).
- **Settings (`settings.profile.role`, legacy `settings.context.role`):** Duplicates `MasterProfile.identity.headline` / `targetRoles[0]`.
- **Verdict:** Canonical home for professional identity, headline, location, and links is **`MasterProfile.identity` / Master CV**. Settings needs zero separate identity/headline editor.

### B. Professional Profile (Employment, Skills, Education, Certifications, Projects, Metrics, CV Upload)
- **Settings (`settings.profile` & legacy `settings.context`):** Stores flat un-provenanced text blobs (`background`, `skills`, `ongoingContext`, `notes`, legacy `resume`).
- **CV Studio & Career Memory (`MasterProfile`):** Stores structured `experience[]`, `bullets[]`, `skills[]`, `education[]`, `certifications[]`, `projects[]`, `languages[]`, `verifiedMetrics[]`, `targetRoles[]`, `cvDrafts[]`, `sourceDocuments[]`, and `career/originals/*` with full `MasterProvenance`.
- **Verdict:** **Settings Profile's CV upload, `role`, `background`, `skills`, and `ongoingContext` are 100% duplicated/superseded by CV Studio + Career Memory.**

### C. AI Personalization, Context & Governance
- **Settings `Persona` + `Custom prompt` (`settings.context.persona`, `customSystemPrompt`):** Application-level conversation mode behavior (`Settings → Conversation modes`) — **distinct, keep in Settings**.
- **Settings `Response style` + `Auto-answer` (`settings.behavior`):** Application response formatting (`concise`/`detailed`) & turn triggers (`Settings → Assistant behaviour`) — **distinct, keep in Settings**, but **remove duplicate copy inside Profile** ([SettingsPanel.tsx:1306](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L1306)).
- **Settings `Preferred communication style` + `Custom notes` (`profile.communicationStyle`, `profile.notes`):** Tone preference & general non-career preferences (e.g., meeting reminders) — **distinct from CV facts**; retain cleanly in Settings AI Personalization.
- **Settings `Saved context notes` (`context.jobDescription`, `context.extraContext`):** Overlaps heavily with ephemeral `Session context` (`focus`, `instructions`) AND Career `jobAnalyses` / Tailored CV `jobDescription`! Moreover, `jobDescription` persisted forever inside `settings.json` leaks stale past job postings into future Coding or Custom sessions (`MODE_ALLOWED_CONTEXT_FIELDS.coding` includes `jobDescription` at [contextModes.ts:45](file:///home/starnex/Documents/keet/src/shared/contextModes.ts#L45)!) without user awareness.
- **Career `contextSettings` (`CareerMemoryPanel.tsx`):** Controls `enabled`, `allowedModes`, `maxContextTokens`, and `allowExternalAiProcessing` cleanly for Career Memory & CV drafts, and stays in **Career Memory**, though Settings `Conversation modes` should surface its per-mode active/excluded status clearly.

### D. AI Provider and Model Settings
Audited [src/main/llm/providerService.ts](file:///home/starnex/Documents/keet/src/main/llm/providerService.ts), [src/main/llm/index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts), [src/main/llm/careerLlm.ts](file:///home/starnex/Documents/keet/src/main/llm/careerLlm.ts), [src/main/llm/summarizer.ts](file:///home/starnex/Documents/keet/src/main/llm/summarizer.ts), and [src/main/stt/index.ts](file:///home/starnex/Documents/keet/src/main/stt/index.ts):
- **Verified Finding (Strong Consistency):** Live interview answers, Career workflows (CV parsing via `cv-ai-import`, tailoring, improvements, Interview Prep), Rolling Summaries, Model Discovery, and Connection Tests **ALL** share `getSettings()`, `getProviderSelectedModel(settings.llm, provider)`, `settings.endpoints`, and encrypted `settings.apiKeys` cleanly—with NO hidden provider fallbacks.
- **Two Minor Findings:**
  1. Legacy `section === "keys"` sidebar link ([SettingsPanel.tsx:524](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L524)) is redundant because [AiProvidersPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AiProvidersPanel.tsx) manages API keys directly alongside each provider.
  2. Cloud STT (`openai` / `groq`) shares `settings.apiKeys[provider]` with LLM ([stt/index.ts:36](file:///home/starnex/Documents/keet/src/main/stt/index.ts#L36)), which is good architecture, yet **Settings → Speech recognition** does not show whether the chosen cloud STT provider's API key is configured.

### E. Audio, Interview Runtime & Privacy Controls
Audited [AudioCheck.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AudioCheck.tsx), [audio.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/audio.ts), [pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts), [windows.ts](file:///home/starnex/Documents/keet/src/main/windows.ts), and [privacyStatus.ts](file:///home/starnex/Documents/keet/src/shared/privacyStatus.ts):
- **Verified Connected:** `micEnabled`, `systemEnabled`, `micDeviceId`, `vadThreshold`, `silenceMs`, `autoAnswer`, `autoAnswerQuestionsOnly`, `protectMainWindow`, `contentProtection`, `autoHideMainOnListen`, `neverStealFocus`, `hideFromDock`, `visibleOnAllWorkspaces` all read/write cleanly end-to-end and reflect runtime OS status accurately. No orphaned audio or privacy controls found.

### F. Application Data Management, Backup, and Reset
- **Three isolated storage roots under `app.getPath("userData")`:**
  1. `settings.json` (`.bak`, `.tmp`, `.corrupt`) — Preferences, encrypted API keys, legacy `context`, `profile`. Reset by `window.keet.settings.reset()`.
  2. `career-profile.json` (`.bak`, `.tmp`, `.corrupt`) + `career/originals/*` — `MasterProfile`, `cvDrafts`, `materials`, immutable binary PDFs/DOCX/TXT. Reset by `window.keet.career.reset()`. Exported/restored as JSON ONLY via [BackupSyncPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx) (metadata of originals exported, binary PDFs stay local).
  3. `diagnostics.json` — Content-free latency/token telemetry (`MAX_REQUEST_HISTORY = 100`). Cleared by `diagnostics.clear()`.
- **Gap Confirmed:** Neither reset informs the user about the other store (`Settings -> General -> Reset` leaves CV Studio + Career Memory + original PDFs untouched without explaining scope, and `BackupSyncPanel` has no unified visibility into Settings state vs Career backup).

---

## 4. Data Ownership and Duplication Matrix

| Information / Field | Current UI Location | Storage / Model | Writers | Readers | Duplicated / Disconnected? | Connected to CV Studio / Prep / Live? | Has Provenance & Approval? | Proposed Classification | Recommended Future Owner |
|---|---|---|---|---|---|---|---|---|---|
| **Full Name, Headline, Location, Links, Work Prefs** | Career CV Studio / `EditCVPanel` | `career-profile.json` (`MasterProfile.identity`) | Career UI, `parseCvMarkdown`, Import | `CVRenderer`, `careerWorkflows`, `careerContext` | Headline/Role duplicated in `settings.profile.role` & `context.role` | Yes (CV Studio, Prep, Live) | Partial (`identity` doesn't carry field-level `MasterProvenance`; confirmed on save) | **Canonical** | **CV Studio (`MasterProfile.identity`)** |
| **Role / Occupation (`profile.role`)** | Settings → Profile | `settings.json` (`UserProfile.role`) | `SettingsPanel`, `components/CvImportModal`, `BackupSyncPanel` (1-way) | `prompt.ts` (`profile:role`) | **Duplicate** of `MasterProfile.identity.headline` | **No** (no reverse sync to CV Studio; no Prep snapshot link) | **No** (unverified blob; no `sourceType` / `verification`) | **Duplicate** | **CV Studio (`MasterProfile.identity.headline`)** (migrate & derive if needed) |
| **Professional Background (`profile.background`)** | Settings → Profile | `settings.json` (`UserProfile.background`) | `SettingsPanel`, `components/CvImportModal`, `BackupSyncPanel` | `prompt.ts` (`profile:background`) | **Duplicate** of `summaries` + `experience` | **No** (flat string; drifts from Master CV) | **No** | **Duplicate** | **CV Studio (`MasterProfile.summaries` & `experience`)** |
| **Skills (`profile.skills`)** | Settings → Profile | `settings.json` (`UserProfile.skills`) | `SettingsPanel`, `components/CvImportModal`, `BackupSyncPanel` | `prompt.ts` (`profile:skills`) | **Duplicate** of `MasterProfile.skills[]` | **No** (no proficiency/evidence/provenance) | **No** | **Duplicate** | **Career Memory / CV Studio (`MasterProfile.skills[]`)** |
| **Ongoing Context (`profile.ongoingContext`)** | Settings → Profile | `settings.json` (`UserProfile.ongoingContext`) | `SettingsPanel`, `components/CvImportModal`, `BackupSyncPanel` | `prompt.ts` (`profile:ongoingContext`) | **Duplicate** of current role + `targetRoles` + `targetCountry` | **No** | **No** | **Duplicate** | **CV Studio** (for current role/target roles) OR **Settings General** if strictly non-career meeting role |
| **Communication Style (`profile.communicationStyle`)** | Settings → Profile | `settings.json` (`UserProfile.communicationStyle`) | `SettingsPanel` | `prompt.ts` (`profile:communicationStyle`) | Distinct preference (not in CV Studio) | Live only | N/A (app preference) | **Configuration** | **Settings (AI Personalization)** |
| **Custom Profile Notes (`profile.notes`)** | Settings → Profile | `settings.json` (`UserProfile.notes`) | `SettingsPanel`, `BackupSyncPanel` (overwrites w/ Edu/Cert!) | `prompt.ts` (`profile:notes`) | **Mixed!** `components/CvImportModal` & `careerProfileToUserProfileDraft` hijack `profile.notes` to dump Education/Certs! | Mixed (`notes` enters `lecture` mode!) | **No** | **Duplicate / Mixed** | Split: Edu/Certs → **CV Studio**; Personal app notes → **Settings** |
| **Settings CV Upload (`components/CvImportModal`)** | Settings → Profile (2 buttons) | Temp buffer only → writes `settings.profile` | `components/CvImportModal` | `settings.profile` | **Duplicate & Disconnected** vs `career/CvImportModal` | **No** (discards original PDF binary; bypasses CV Studio) | **No** | **Duplicate** | **Retire**; route to **CV Studio (`career/CvImportModal`)** |
| **Original PDFs/DOCX/TXT Binaries** | CV Studio Sidebar (`Original PDFs & Docs`) | `career/originals/<id>` + `MasterProfile.sourceDocuments` | `career/CvImportModal`, `originalDocuments.ts` | `openOriginal`, `extractResumeDocument` | Single immutable binary store | Yes (CV Studio; never sent to Live/Overlay) | Yes (immutable `sha256`, `importedAt`) | **Canonical** | **CV Studio (`originals/` + `sourceDocuments`)** |
| **Master CV & Tailored Versions (`cvDrafts`)** | CV Studio | `career-profile.json` (`cvDrafts[]`) | `CareerWorkspace`, `CreateVersionPanel`, `EditCVPanel`, `ImproveWithAIPanel`, `SyncFromMasterModal` | `CVRenderer`, `InterviewPrepWorkspace`, `careerContext` | Canonical in CV Studio; isolated from Overlay | Yes (CV Studio → Prep → Live via `sourceCvVersionId`) | Yes (changeHistory, `sourceVersionId`, provenance sync) | **Canonical / Derived** | **CV Studio (`MasterProfile.cvDrafts`)** |
| **Verified Facts, Pending Queue & Governance** | Career Memory tab | `career-profile.json` (`pendingSuggestions`, `verifiedMetrics`, `experience`, `skills`, `contextSettings`) | `CareerMemoryPanel`, `parseCvMarkdown`, live memory proposals | `careerContext.ts`, `careerWorkflows.ts` | Authoritative structured memory (distinct from Settings `profile`) | Yes (`selectCareerContextBlocks`, gated by `allowedModes`) | Yes (`ai-suggested` strictly isolated from prompts) | **Canonical** | **Career Memory (`MasterProfile`)** |
| **Interview Prep Snapshots** | Interview Prep tab | `career-profile.json` (`materials[]` w/ `sourceCvSnapshot`, `sourceCvVersionId`) | `InterviewPrepWorkspace` | `InterviewPrepWorkspace`, `sessionContext` | Independent snapshot | Yes (Prep → Live) | Yes (immutable snapshot metadata) | **Snapshot** | **Interview Prep (`MasterProfile.materials`)** |
| **Legacy `settings.context.{role, resume}`** | Settings → Saved context (hidden when empty) | `settings.json` (`ContextSettings`) | `SettingsPanel` (if populated) | `prompt.ts` (`selectContextForMode`) | **Duplicate** legacy fields from pre-Phase 5 | Live only (`role`/`resume` leaked alongside `profile` & `career`) | **No** | **Deprecated Duplicate** | **Migrate to `MasterProfile`, then remove** |
| **Legacy `settings.context.{jobDescription, extraContext}`** | Settings → Saved context | `settings.json` (`ContextSettings`) | `SettingsPanel` | `prompt.ts` (`selectContextForMode`) | Overlaps w/ temporary `SessionContext` & Tailored JD | Live (`interview`, `coding`, + `extraContext` in `meeting`/`sales`/`lecture`) | **No** | **Configuration / Deprecated Overlap** | Clarify as **Non-career persistent notes** OR move JD usage to **Session / Tailored CV** |
| **Temporary `SessionContext`** | LivePanel badge, Settings → Session context, Prep `Activate` | Zustand RAM + `Pipeline` (`focus`, `instructions`, `sourceCvVersionId`, `sourceCvName`, `sourcePrepId`) | `SettingsPanel`, `ControlApp`, `CareerWorkspace`, `InterviewPrepWorkspace` | `prompt.ts`, `careerContext.ts`, `LivePanel`, `diagnostics` | **Settings UI misses `sourceCvVersionId`/`sourceCvName`** | Yes (CV Studio / Prep → Live; cleared on session end) | Yes (explicit user load; `Overlay` never sees it) | **Snapshot (Session)** | **Live Session (`Pipeline` / `useStore`)** with **Reference** to `sourceCvVersionId` |
| **Answer Length (`behavior.answerStyle`)** | Settings → Assistant behaviour **AND** Settings → Profile | `settings.json` (`BehaviorSettings.answerStyle`) | Both Settings locations | `prompt.ts` | **Duplicate UI control** for same setting | Yes | N/A | **Configuration** | **Settings → Assistant behaviour** (remove copy in Profile) |
| **Persona & Custom Prompt (`context.persona`, `customSystemPrompt`)** | Settings → Conversation modes, Header Mode dropdown | `settings.json` (`ContextSettings`) | `SettingsPanel`, `ControlApp` | `prompt.ts`, `careerContext.ts`, `OverlayApp` (display) | Distinct | Yes (gates Career Memory & Profile fields) | N/A | **Configuration** | **Settings → Conversation modes** |
| **LLM / STT Providers, Models & API Keys** | Settings → AI providers / Speech / Onboarding | `settings.json` (`llm`, `stt`, `endpoints`, `encryptedApiKeys`) | `AiProvidersPanel`, `SettingsPanel`, `OnboardingModal`, `SecureKeyField` | `llm/index.ts`, `careerLlm.ts`, `summarizer.ts`, `providerService.ts`, `stt/` | UI nav duplicates (`keys` vs inline `AiProvidersPanel`) | Yes (100% shared across Live, Prep, & Career AI) | N/A | **Configuration** | **Settings → AI providers & Speech** (remove legacy `keys` tab) |
| **Audio, Privacy, Appearance & Shortcuts** | Settings → Appearance / Audio / Privacy / Shortcuts, Overlay controls | `settings.json` (`appearance`, `capture`, `overlay`) | `SettingsPanel`, `AudioCheck`, `OverlayApp`, `ControlApp` | `Pipeline`, `AudioEngine`, `OverlayApp`, `windows.ts` | Single store (`settings.json`) | Yes | N/A | **Configuration** | **Settings** |

---

## 5. Sources of Truth Summary & Disconnected / Redundant Workflows

### Current Competing Sources of Truth
Today, if a user wants Eave to know "Who am I and what have I built?" during an interview, **three persisted stores compete**:
1. `career-profile.json` (`MasterProfile` — structured facts, Master CV, Tailored versions, provenance, Career Memory).
2. `settings.json -> profile` (`UserProfile` — flat text strings editable in Settings Profile & populated by a separate CV uploader).
3. `settings.json -> context.{role, resume, jobDescription}` (legacy Phase 1–4 fields still surfaced in Settings Saved context).

### Top Disconnected / Redundant Workflows Verified
1. **CV Import Split-Brain:** Two modals (`components/CvImportModal.tsx` vs `career/CvImportModal.tsx`) parse PDFs identically via `parseResumeText`, yet only Career preserves the immutable PDF binary, records `sourceDocuments`, creates `MasterCVDraft`, and tracks provenance.
2. **Stale One-Way Sync:** Clicking `Sync Verified Summary to Persistent Profile` in `BackupSyncPanel.tsx` snapshots Career records into `settings.profile`, including appending Education/Certifications into `profile.notes`—leaving `settings.profile` permanently out of sync whenever the Master CV is edited later.
3. **Settings Profile Edits Invisible Everywhere in Career:** Typing role/background/skills in Settings Profile never updates Master CV, never populates Interview Prep (`InterviewPrepWorkspace`), and never appears in Tailored CV creation (`CreateVersionPanel`).
4. **Profile UI Control Pollution:** `Settings -> Profile` houses `Preferred answer length` (already in `Assistant behaviour`) alongside two identical `Import CV / Resume` buttons.
5. **`Saved context` Job Description Persistence Bug:** Putting a job description in `Settings → Saved context` applies it across future `interview` **and `coding`** sessions indefinitely until manually deleted—directly competing with per-role Tailored CVs and temporary `Session context`.
6. **Mode Permissions Opacity:** In `Settings → Conversation modes`, Eave tells the user what `Profile` and `Saved context` fields are shared per mode, while omitting `Career Memory` / `CV Studio` mode permissions stored in `careerProfile.contextSettings.allowedModes`.

---

## 6. Recommended Boundary & Destination Mapping for Every Profile / Context Item

| Current Field / Control | Action | Exact Destination & Rationale |
|---|---|---|
| `components/CvImportModal.tsx` + Profile `Import CV / Resume` buttons | **Deprecate / Replace with Link** | Retire `components/CvImportModal.tsx`. Replace with one clean card in Settings linking directly to **CV Studio → Import CV**, so all CV imports preserve immutable original PDFs and feed `MasterProfile`. |
| `profile.role` (`Role or occupation`) | **Move to CV Studio (with one-time additive migration)** | Canonical owner: `MasterProfile.identity.headline` & `targetRoles`. On migration, seed empty `MasterProfile.identity.headline` once without overwriting confirmed CV Studio data. |
| `profile.background` (`Professional background`) | **Move to CV Studio (with one-time additive migration)** | Canonical owner: `MasterProfile.summaries` / `experience` / Master CV Markdown. Migrate non-empty legacy text into an unverified/imported Career summary or pending review item if Career is empty. |
| `profile.skills` (`Skills & areas of expertise`) | **Move to CV Studio / Career Memory (with migration)** | Canonical owner: `MasterProfile.skills[]`. Migrate comma/bullet skills additively with `sourceType: "manual"`, `verification: "user-confirmed"` only when originating from user-saved `settings.profile`. |
| `profile.ongoingContext` (`Ongoing professional context`) | **Deprecate from Career / Clarify** | Role/market ongoing context belongs in `MasterProfile.experience` (`current: true`) + `targetRoles`; call-specific focus belongs in temporary `SessionContext`. |
| `profile.communicationStyle` (`Communication style`) | **Keep in Settings** | Genuine app-wide response tone preference (`direct`, `conversational`, `structured`, `executive`), unrelated to CV facts. Move cleanly under **AI → Assistant behaviour** or **Context → Response preferences**. |
| `profile.notes` (`Custom profile notes`) | **Keep in Settings (pure personal preferences only)** | Keep strictly for general non-CV instructions/constraints across all calls (including lectures). Stop `careerProfileToUserProfileDraft` from overwriting `profile.notes` with Education/Certifications! |
| `behavior.answerStyle` duplicate dropdown inside Profile | **Remove duplicate** | Already owned cleanly under **Preferences → Assistant behaviour → Response style**. |
| Legacy `context.role` & `context.resume` | **Deprecate & remove after additive migration** | Fully superseded by CV Studio / `MasterProfile` + `migrateProfileSettings`. Keep hidden legacy migration read path for old `settings.json` upgrades, then drop UI fields. |
| `context.jobDescription` & `context.extraContext` (`Saved context notes`) | **Consolidate / Clarify Scope** | Job descriptions for specific applications belong in **CV Studio Tailored Versions**, **Interview Prep**, or temporary **Session context** (`sessionContext.focus`), not sticky global `settings.json`. Keep `extraContext` (renamed e.g. `"Default call notes"` or scoped under **Session & Call Context**) only for recurring non-career context (meetings/sales/lectures), or clearly warn when active in `coding`. |
| `sessionContext` UI in Settings | **Keep as Reference + Upgrade Parity** | Show `sourceCvName` / `sourceCvVersionId` badge alongside `focus` & `instructions` (matching `LivePanel`), allow clearing cleanly (`focus`, `instructions`, `sourceCvVersionId`, `sourceCvName`, `sourcePrepId`), and add `"Choose CV in CV Studio →"` shortcut. |
| `section === "keys"` legacy sidebar item | **Remove redundant tab** | Consolidate key management strictly inside **AI → AI providers** (`AiProvidersPanel.tsx`). |

---

## 7. Recommended Settings Information Architecture

Following Kanso / Shibui / Ma (fewer groups, zero duplicated controls, clear ownership):

```
Settings Sidebar (Streamlined)
├─ Workspace
│  ├─ General              (Assistant readiness, onboarding guide, scoped Data Reset options)
│  └─ Appearance           (Theme + Floating assistant surface opacity/size/click-through)
├─ AI & Behaviour
│  ├─ AI providers         (Active provider, models, endpoints, inline encrypted API keys + diagnostics)
│  ├─ Conversation modes   (Mode selector, Custom prompt + unified view of Career Memory mode status)
│  └─ Assistant behaviour  (Response style [single location], Auto-answer toggles, Communication style)
├─ Input
│  ├─ Audio                (Mic/Call probe, input device, enabled toggles, VAD sensitivity)
│  └─ Speech recognition   (STT provider, model, language + API key readiness hint for cloud STT)
├─ Context & Career
│  ├─ Live session context (Temporary focus, instructions, active Source CV badge & link to CV Studio)
│  └─ Professional profile (Read-only summary badge of Master CV / Verified Memory + "Manage in CV Studio", plus optional non-career Personal notes & General Saved Notes)
├─ Privacy & System
│  ├─ Privacy              (Screen-capture exclusion status, main/overlay protection, auto-hide, Linux/macOS flags)
│  └─ Keyboard shortcuts   (Global & in-app shortcut status)
└─ Help
   └─ How Eave works       (Updated to reference CV Studio rather than legacy Profile CV import)
```

---

## 8. Proposed Unified Data Flow (Workflows 1–6)

1. **Workflow 1 — First-Time CV Upload (Single Canonical Entry):**
   - Any CV upload affordance (Settings CTA redirect, Empty Career Studio CTA, Toolbar `Import CV`) opens **CV Studio's unified `Import CV`** (`career/CvImportModal.tsx`).
   - File → `extractResumeDocument` + `stageOriginalDocument` → user reviews (Local Extract or AI-Assisted) → `commitOriginalDocument` saves immutable copy in `career/originals/` → `sourceDocuments` records SHA-256 & path → confirmed records populate `MasterProfile` and seed `Master CV` draft (AI extractions stay isolated as `"ai-suggested"` until approved).
   - Zero separate writes to `settings.profile`.
2. **Workflow 2 — Editing Professional Information:**
   - User edits Master CV (Markdown split editor or `EditCVPanel` sections) → `parseCvMarkdown` + `mergeParsedCvIntoMasterProfile` saves `MasterCVDraft` + updates `MasterProfile` structured fields while preserving provenance and retaining unexpressed/`ai-suggested` fields.
   - Immediately reflected in **CV Studio Preview**, **Sync from Master** badges on tailored versions, **Interview Prep**, and live `selectCareerContextBlocks` — **zero manual "Sync to Persistent Profile" button needed**.
3. **Workflow 3 — AI Suggestions & Provenance Governance:**
   - AI-imported fields and conversation proposals land in `Career Memory` (`pendingSuggestions` or `verification: "ai-suggested"`). Never injected into prompts until user approves (`approve` / `approve as estimate`) in **Career Memory**.
4. **Workflow 4 — Interview Preparation:**
   - User selects **Master CV** or any **Tailored CV** in **Interview Prep** → starting generation captures an immutable `ActivePrepSnapshot` + persists `sourceCvVersionId` / `sourceCvSnapshot` on `materials[]` → edits in CV Studio never silently alter active prep.
5. **Workflow 5 — Live Interview Context:**
   - Activating a CV or Prep pack sets `sessionContext` (`focus`, `instructions`, `sourceCvVersionId`, `sourceCvName`, `sourcePrepId`).
   - Main-process `streamAnswer` → `buildConversationWithSegments` reads:
     - **Settings behavioral layer:** `context.persona`, `customSystemPrompt`, `behavior.answerStyle`, `profile.communicationStyle`, `profile.notes` (non-career personal notes).
     - **Session ephemeral layer:** `sessionContext.focus`, `instructions`.
     - **Career canonical layer:** `selectCareerContextBlocks(masterProfile, mode, sessionContext)` resolving `sourceCvVersionId` + verified Career Memory facts.
     - *(Deduplicated cleanly so Settings never sends stale prose competing with Master CV!)*
   - `OverlayApp` continues receiving strictly sanitized UI status without Career, Profile, or SessionContext CV strings.
6. **Workflow 6 — Backup, Restore & Scoped Reset:**
   - **Export Backup** clearly states whether it exports portable Career JSON (`MasterProfile` + `cvDrafts` + `materials` + original document metadata/hashes) or an optional archive bundle; **Import Backup** validates v1/v2 schemas cleanly without clobbering Settings preferences.
   - **Data Reset Controls** distinguish cleanly between: (a) **Reset Preferences & Keys** (`settings.json`), (b) **Reset Career & Originals** (`career-profile.json` + `originals/`), and (c) **Reset Everything** (explicit opt-in checkbox if user wants full factory wipe).

---

## 9. T3 & Career Architecture Compatibility Assessment

- Preserving `settings.profile.communicationStyle` + `notes` alongside `MasterProfile` requires **zero new storage engines, zero vector stores, and zero breaking schema rewrites**.
- **Critical T3 Synergies Protected:**
  - `budgetConversation` (`src/main/llm/budget.ts`) currently treats `category: "profile"`, `category: "career"`, `category: "session"`, and `category: "summary"` with strict priority & rolling-summary protection (`pendingSummaryReserve`). Removing duplicate `profile:role/background/skills/ongoingContext` prose injection frees substantial input token headroom on tight context windows (`4k–8k` local Ollama / cloud models) for **rolling summaries** and **verified Career Memory / active `sourceCvVersionId` CV grounding**!
  - Mode filtering (`lecture` exclusion) becomes **more trustworthy**: previously, importing a CV in Settings Profile populated `settings.context` fallback paths if legacy fields existed, whereas Career Memory + `sourceCvVersionId` strictly enforces `allowedModes.lecture === false` by default.

---

## 10. Migration Strategy & Backwards Compatibility

All migrations can remain **100% additive and non-destructive**:
1. **Startup / Save-Time Idempotent Migration (`migrateSettingsProfileToMaster`):**
   - Check if legacy `settings.profile` (`role`, `background`, `skills`, `ongoingContext`) or legacy `settings.context` (`role`, `resume`) has non-empty non-secret text **while `careerProfile` has no confirmed records yet (or hasn't recorded migration provenance `sourceLabel: "Legacy Settings Profile"`)**.
   - Map `settings.profile.role` -> `identity.headline` (only if blank), `skills` CSV -> confirmed `MasterSkill[]` (deduped cleanly), `background` -> `MasterSummary` (`sourceType: "manual"`, `sourceLabel: "Migrated from Settings Profile"`, `verification: "user-confirmed"` — because user explicitly saved it in Settings Profile — **never** marking AI text confirmed).
   - Preserve `settings.profile` fields on disk for one version (unread by LLM when `MasterProfile` is active, or read-only fallback if user has never touched CV Studio) so downgrades never lose user text!
2. **Preserve Provenance Boundaries:**
   - Never convert `ai-suggested` entries during migration.
   - Stop `careerProfileToUserProfileDraft` from mixing Education/Certifications into `profile.notes` going forward.
3. **IPC & Validation Compatibility:**
   - Keep `IPC.settingsGet`, `IPC.settingsSet`, `IPC.cvExtractBuffer` contracts backward-compatible; simply stop invoking `components/CvImportModal.tsx` from UI once Settings redirects CV import to CV Studio.

---

## 11. Privacy & Security Implications

1. **Closing Settings Bypass of PDF Security:** Removing `components/CvImportModal.tsx` ensures all CV imports route through one validated path supporting secret stripping, SHA-256 original immutability, and explicit Career Memory consent controls (`allowExternalAiProcessing`).
2. **Preventing Silent Data Persistence Bugs:** Moving job descriptions out of persistent `settings.context.jobDescription` (or warning clearly) prevents an old job posting from leaking silently into unrelated future conversations.
3. **Overlay Isolation Invariant Unchanged:** `stripProfileForOverlay` ([profile.ts](file:///home/starnex/Documents/keet/src/shared/profile.ts)) and `IPC.overlaySync` ([ipc.ts](file:///home/starnex/Documents/keet/src/shared/ipc.ts)) continue withholding all Profile, Career, Master CV, and SessionContext data from the overlay window.
4. **Main-Process API Key Encapsulation:** Consolidated key management stays encrypted via `safeStorage` inside `settings.json`.

---

## 12. Affected Files & Expected Change Types

| File | Expected Change Type | Summary |
|---|---|---|
| [SettingsPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx) | **Major refactor** | Consolidate `Profile` + `Saved context` + remove duplicate `answerStyle` & unused `keys` tab; add `"Manage CV in CV Studio"` link + read-only summary; show `sourceCvName` in `Session context`; show Career Memory mode notice in `Conversation modes`; clarify Reset scope |
| [components/CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/CvImportModal.tsx) | **Deprecate / Remove** | Replaced cleanly by unified [career/CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx) |
| [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) | **Minor** | Pass `onOpenCareer={(tab?, action?) => ...}` deep-link callback to `SettingsPanel` (e.g., jumping straight to CV Studio or triggering Import CV) |
| [HowEaveWorks.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/HowEaveWorks.tsx) | **Minor** | Update copy referencing Profile CV import to reference **CV Studio** |
| [career.ts](file:///home/starnex/Documents/keet/src/shared/career.ts) & [careerStore.ts](file:///home/starnex/Documents/keet/src/main/careerStore.ts) | **Minor additive** | Add idempotent `migrateLegacySettingsToMaster(settings, career)` helper (preserving existing data & provenance); stop mixing Education/Certs into `profile.notes` |
| [prompt.ts](file:///home/starnex/Documents/keet/src/main/llm/prompt.ts) | **Moderate** | Prevent double prompt injection when `MasterProfile` / Career Memory is active, while keeping `profile.communicationStyle` & non-career `notes` cleanly applied |
| [contextModes.ts](file:///home/starnex/Documents/keet/src/shared/contextModes.ts) | **Minor** | Keep profile/context mode helpers accurate & aligned with Career Memory `allowedModes` |
| [BackupSyncPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx) | **Minor** | Remove manual `"Sync Verified Summary to Persistent Profile"` crutch once Settings Profile derives/links directly to CV Studio (or clarify compatibility export scope) |
| [tests/core.test.ts](file:///home/starnex/Documents/keet/tests/core.test.ts) & [tests/cvImport.test.ts](file:///home/starnex/Documents/keet/tests/cvImport.test.ts) | **Update + Add tests** | Update tests assuming `buildUserProfileProposalFromCv` / manual sync if retired; add migration, zero-double-injection, and deep-link tests |

---

## 13. Prioritised Implementation Plan

### Priority Classification
- **Critical:** Fix CV import split-brain (`components/CvImportModal.tsx` dropping originals & bypassing CV Studio); prevent contradictory double-injection in `prompt.ts` between `settings.profile`, `settings.context`, and `careerProfile`.
- **High:** Migrate non-empty `settings.profile` & legacy `settings.context.{role, resume}` into `MasterProfile` non-destructively; remove duplicate editing forms in Settings Profile; expose `sourceCvVersionId`/`sourceCvName` in Settings Session Context; clarify backup/reset scopes across `settings.json` vs `career-profile.json`.
- **Medium:** Remove duplicate `Preferred answer length` dropdown in Profile, duplicate second `Import CV` button, unused `keys` sidebar item; add Career Memory mode link inside `Conversation modes`; add cloud STT key readiness indicator inside `Speech recognition`.
- **Low:** Refresh explanatory copy in `HowEaveWorks.tsx` and subtle badges.

### Sequenced Execution Order
1. **Phase 1 — Migration & Prompt De-duplication Foundation:** Implement idempotent `settings.profile` / legacy `settings.context.{role, resume}` → `MasterProfile` migration helper + tests; update `prompt.ts` so verified `MasterProfile` avoids duplicating flat `profile:role/background/skills` text while honoring `communicationStyle` and `notes`.
2. **Phase 2 — Settings UI & Navigation Consolidation:** Update `ControlApp.tsx` + `SettingsPanel.tsx` so Settings Profile reads live summary/link from `MasterProfile` / CV Studio, remove `components/CvImportModal.tsx` usage, remove duplicate `answerStyle` & `keys` nav item, and surface `sourceCvName` inside Settings `Session context`.
3. **Phase 3 — Governance, Backup & Copy Polish:** Show Career Memory mode status inside `Conversation modes`, add cloud STT key readiness notice in `Speech recognition`, scope Data Reset actions transparently, update `BackupSyncPanel.tsx` and `HowEaveWorks.tsx`, and run full verification suite.

---

## 14. Measurable Acceptance Criteria

1. Only **one** CV Import modal/flow exists across Eave, always preserving immutable original binaries in `userData/career/originals/` and creating/updating `MasterProfile`.
2. Importing a CV from any entry point makes it immediately visible in **CV Studio**, **Career Memory**, **Interview Prep**, and **Live Interview**.
3. Editing Master CV in CV Studio never leaves stale contradictory background text active in `settings.profile` during live LLM calls (`prompt.ts` injects zero duplicate career blocks).
4. Legacy users upgrading with populated `settings.profile` or `settings.context.{role, resume}` see all their saved information inside CV Studio / Master CV cleanly with explicit provenance and **zero data loss**.
5. Settings retains **zero duplicate** `answerStyle`, `keys`, `role`, `background`, `skills`, or CV upload forms.
6. Live session `SessionContext` shows identical active `CV: <name>` & clear behavior across both `LivePanel.tsx` and `SettingsPanel.tsx`.
7. Overlay isolation (`stripProfileForOverlay`, `IPC.overlaySync`), API key `safeStorage` encryption, and `lecture` mode privacy exclusions remain 100% intact.

---

## 15. Testing Strategy & Risks

### Testing Strategy
- **Unit & Integration (`tests/core.test.ts`):**
  - Test idempotent migration from legacy `settings.json` (`profile` + `context.role/resume`) into empty vs already-populated `MasterProfile` (confirming existing confirmed CV Studio records are never overwritten and no unverified entries auto-confirm).
  - Verify `buildConversationWithSegments` produces concise, non-duplicated prompts when `MasterProfile` + `communicationStyle` + `notes` are set.
  - Verify resetting Settings preferences leaves Career intact and resetting Career leaves app preferences/keys intact (or explicit full wipe clears both).
- **Electron Runtime E2E Verification (`xvfb-run` + Playwright):**
  - Click `"Open in CV Studio"` from Settings → import CV → confirm original PDF saved → inspect Master CV + Live Interview context badge in both `LivePanel` and `Settings → Session context`.

### Risks & Open Questions
- **Risk — Overwriting newer Master CV with older `settings.profile` during migration:** Mitigated strictly by only migrating when `MasterProfile` lacks confirmed summary/experience/skills OR routing ambiguous conflicts into `pendingSuggestions` for user approval.
- **Unresolved Questions (awaiting user decision):**
  1. Should `Saved context notes` (`jobDescription` & `extraContext`) be kept strictly for non-career calls or deprecated entirely in favor of temporary `Session context` + Tailored CVs?
  2. Do users need a single `"Export Full App Backup"` bundling both `settings.json` (minus API keys) and `career-profile.json` + originals, or keep Career backup separate?
  3. Confirm immediate retirement vs 1-release read-only retention of `settings.profile.{role, background, skills, ongoingContext}`.
