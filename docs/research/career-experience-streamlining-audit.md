# EAVE — End-to-End Career Experience Streamlining & Polish Audit

**Date:** 2026-12-06  
**Scope:** Read-only product UX, data reliability, multi-CV consistency, session recovery, backup/restore safety, and visual/Linux performance audit across Career, CV Studio, Interview Prep, Interview Practice, Live Interview Assistance, Career Memory, Unified Session History, Backup & Sync, and Settings.  
**Repository:** `/home/starnex/Documents/keet` (`main`)

---

## Executive Summary

The underlying Career, CV Studio, Interview Practice, Live Interview Assistance, Startup Recovery, and Career Archive (`tar`/`zip`) architecture is strong and already enforces critical safety invariants (immutable original files, separate settings/API storage, non-auto-restarting audio recovery, explicit Live Interview CV snapshot locking, and SHA-256 verified archive bundles).

However, read-only inspection revealed **12 concrete product, reliability, visual clarity, and test-coverage gaps** that weaken first-time clarity, allow silent state divergence on save errors or double-clicks, expose technical internal jargon to end users, leave Version History (`changeHistory`) inaccessible in the active UI, and create inconsistent multi-CV defaults between Live Interview setup and Interview Prep.

---

## Findings

### Finding 1 — `saveCareer` swallows persistence failures and lacks double-click serialization
- **Severity:** High
- **Classification:** `reliability fix` | `data safety`
- **User Impact:** If saving to local disk fails (permission error, validation failure, IPC error), the UI shows an error toast yet callers still close modals, discard unsaved Markdown dirty flags, delete local crash-recovery drafts, or advance selection state—giving users a false sense that changes saved or silently discarding edits. Rapid double-clicks can also fire concurrent saves that create duplicate versions.
- **Reproduction Steps:**
  1. Edit CV Markdown or open Edit Sections / Create New Version / Apply AI Refinement / Sync from Master / Import CV.
  2. Trigger a failed `window.keet.career.save(...)` response.
  3. Observe callers (`handleSaveMarkdown`, `handleEditCVSave`, `handleCreateVersionSave`, `handleApplyStagedProposalToSelected`, `handleSaveStagedProposalAsNew`, `SyncFromMasterModal`, `CvImportModal`) proceed to call `clearUnsavedCvDraft()`, `setMarkdownDirty(false)`, or `onClose()`.
- **Source Files:**
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L225-L244)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L690-L855)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L909-L1067)
  - [CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx#L305-L324)
  - [CreateVersionPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CreateVersionPanel.tsx#L107-L154)
  - [SyncFromMasterModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/SyncFromMasterModal.tsx#L102-L108)
- **Current Behavior:** `saveCareer` returns `Promise<void>` and catches exceptions internally without signaling failure to callers, and has no in-flight mutex/ref guard.
- **Recommended Improvement:** Return `Promise<boolean>` from `saveCareer`, serialize/ignore overlapping writes via `savingRef`, propagate `boolean` through `onSaveCareer` in child modals, and guard every dirty-flag reset, recovery-draft clear, selection update, and modal close behind `ok === true`. Add an in-flight guard on `BackupSyncPanel.handleConfirmRestore` and `CvImportModal` apply as well.
- **Planned Test Coverage:** Unit + Playwright E2E test simulating failed `window.keet.career.save` (verify `markdownDirty` remains true, unsaved draft preserved, modal stays open) + rapid double-click duplicate-prevention E2E test.

---

### Finding 2 — `InterviewPrepWorkspace` guesses Master CV when multiple CVs exist
- **Severity:** High
- **Classification:** `UX simplification` | `data safety`
- **User Impact:** While Live Interview setup explicitly refuses to guess between multiple CVs, Interview Prep still silently picks Master CV (`versionOptions[0]`), risking preparing or starting mock interviews against the wrong CV version. Additionally, linking a saved prep pack whose source CV was later edited or deleted shows no warning inside Interview Prep setup.
- **Reproduction Steps:**
  1. Create or seed 2+ usable CVs (e.g., Master CV and a role-specific tailored CV).
  2. Navigate to `Career` → `Interview prep`.
  3. Observe the CV dropdown immediately defaults to Master CV without prompting explicit choice.
- **Source Files:**
  - [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx#L164-L174)
  - [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx#L300)
  - [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx#L535-L551)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L2165-L2169)
- **Current Behavior:** Initializes `localVersionId` unconditionally from `selectedCvVersionId || versionOptions[0]?.id || "master"` and falls back `selectedVersion ?? versionOptions[0]`.
- **Recommended Improvement:** Reuse `resolveDefaultCvSelection` from `@shared/careerLifecycle`: when 2+ usable CVs exist and no config/explicit CV Studio launch was requested, require explicit selection (`value=""`) with a clear prompt before generating prep notes, saving config, or starting Practice. Also surface a plain-English notice when a linked saved prep pack's source CV was modified or deleted.
- **Planned Test Coverage:** Unit tests for `resolveDefaultCvSelection` + E2E verification across 0, 1, and 2+ CV states in both Interview Prep and Live Interview.

---

### Finding 3 — Version History (`changeHistory`) has no accessible UI in active CV Studio
- **Severity:** High
- **Classification:** `data safety` | `UX simplification`
- **User Impact:** Every CV edit records a snapshot in `changeHistory` and toasts promise `"previous snapshot kept in history"`, yet users in active `CareerWorkspace` have zero UI to inspect, compare, or restore prior CV snapshots (only legacy unused `ApplicationsWorkspace.tsx` referenced `changeHistory`).
- **Reproduction Steps:**
  1. Edit Master CV or a Tailored CV twice.
  2. Look through CV Studio toolbar, sidebar, or menus for version history or snapshot rollback.
- **Source Files:**
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L1294-L1465)
  - [ApplicationsWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/ApplicationsWorkspace.tsx)
- **Current Behavior:** `changeHistory` is written on save but never rendered in active CV Studio.
- **Recommended Improvement:** Add a calm `Version history` dialog accessible from the CV menu (`More`), showing snapshots newest-first with date, save note, rendered preview vs line-diff against current, and a non-destructive `Restore this version` action (which saves the current version to history before restoring).
- **Planned Test Coverage:** Unit tests for version history append/restore non-destructiveness + E2E test editing a CV twice, opening Version History, diffing, and restoring an earlier version.

---

### Finding 4 — Active CV selection resets to Master CV on navigation and restart
- **Severity:** High
- **Classification:** `UX simplification` | `reliability fix`
- **User Impact:** Users working on a tailored CV who switch to Conversations / Settings or restart Eave unexpectedly land back on Master CV, risking accidental edits to Master CV instead of their tailored draft.
- **Reproduction Steps:**
  1. Select a tailored CV in CV Studio.
  2. Switch to `Conversations` tab (or restart Electron) and return to `Career` → `CV Studio`.
  3. Observe selection has reset to `Master CV`.
- **Source Files:**
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L127-L153)
- **Current Behavior:** `selectedTarget` initializes to hardcoded `{ kind: "master" }` on every mount.
- **Recommended Improvement:** Persist the pinned CV target ID in `localStorage`, restore on mount if it still matches a non-archived CV, and fall back cleanly to Master CV if deleted/archived.
- **Planned Test Coverage:** E2E test selecting a tailored CV, navigating away & restarting Electron, and verifying the same tailored CV stays selected.

---

### Finding 5 — Hidden overlay blur compositing and duplicate CSS animation blocks (Linux CPU/GPU polish)
- **Severity:** Medium-High
- **Classification:** `performance` | `visual polish`
- **User Impact:** On Linux X11/Wayland, an active user session showed ~37% renderer CPU and ~31% GPU CPU while idle. Unconditional `backdrop-blur-xl` on the hidden transparent floating overlay window (`OverlayApp.tsx`) and duplicate keyframe/reduced-motion CSS blocks (`index.css`) add avoidable compositor/paint work.
- **Reproduction Steps:**
  1. Launch Eave on Linux where the overlay window is created at startup (`show: false`).
  2. Inspect `OverlayApp.tsx` and `index.css` animation/blur rules.
- **Source Files:**
  - [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx#L286-L308)
  - [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L363-L446)
  - [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L569-L605)
- **Current Behavior:** `OverlayApp` applies `backdrop-blur-xl` and pulse status styles regardless of `document.visibilityState`; `index.css` declares `eave-caret-blink`, `.animate-caret`, and `@media (prefers-reduced-motion: reduce)` twice.
- **Recommended Improvement:** Deduplicate CSS animation/reduced-motion blocks and gate overlay `backdrop-blur-xl` and pulsing dot state on `document.visibilityState === "visible"` so hidden transparent windows avoid idle GPU blur compositing.
- **Planned Test Coverage:** CSS/build verification (`npm run build`), unit/DOM visibility gating check where applicable, plus documented manual CPU observation test for Linux desktop sessions.

---

### Finding 6 — Hardcoded `"Kenya"` fallback, missing `saving` lock in AI panels, unreviewed AI versions, and internal jargon
- **Severity:** Medium
- **Classification:** `UX simplification` | `reliability fix`
- **User Impact:** Users outside Kenya see `"Kenya"` prefilled silently as target country when creating versions or improving CVs. Missing `saving` disable props in `CreateVersionPanel` and `ImproveWithAIPanel` permit duplicate submissions; AI-generated tailored versions lack an explicit unreviewed status cue; UI exposes internal implementation strings (`SKILL.md`, `bundled spec`, `canonical`).
- **Source Files:**
  - [CreateVersionPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CreateVersionPanel.tsx#L68)
  - [CreateVersionPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CreateVersionPanel.tsx#L89-L154)
  - [ImproveWithAIPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/ImproveWithAIPanel.tsx#L248-L267)
  - [ImproveWithAIPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/ImproveWithAIPanel.tsx#L647)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L1830)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L2032)
- **Recommended Improvement:** Default `targetCountry` fallback to `""` with placeholder examples (`"e.g. Kenya, UK, Remote, US"`), pass `saving` into both modals, mark AI-generated new tailored/specialized drafts `reviewStatus: "unreviewed"` until reviewed/saved manually, and replace developer terms with calm plain English (`"Built-in CV quality guide"` / `"Master CV Markdown"`).
- **Planned Test Coverage:** Unit/E2E assertions confirming no internal `SKILL.md`/`bundled spec` jargon renders and AI-generated tailored versions flag review status until acknowledged.

---

### Finding 7 — Crowded CV Studio toolbar and minimal first-time onboarding orientation
- **Severity:** Medium
- **Classification:** `UX simplification` | `visual polish`
- **User Impact:** Showing 9–10 action buttons simultaneously in CV Studio makes the top toolbar visually noisy on medium viewports. First-time users landing on an empty Career workspace need a quick, calm orientation explaining how Master CV, preserved originals, tailored versions, and Interview Prep/Live work together.
- **Source Files:**
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L1294-L1465)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L2103-L2137)
- **Recommended Improvement:** Keep primary daily actions inline (`Preview | Markdown`, `Edit sections`, `Import CV`, `Sync from Master`, `Improve`, `Export`, `New version`) and move secondary lifecycle operations (`Version history`, `Duplicate`, `Rename`, `Archive`, `Delete`) into an accessible `More` (`…`) menu. Enhance the empty-state welcome card with a concise 3-point overview without adding bloat once a user has a CV.
- **Planned Test Coverage:** E2E test verifying onboarding orientation appears when empty, disappears cleanly once CV exists, and all `More` menu actions (`Version history`, `Duplicate`, `Rename`, `Archive`, `Delete`) work smoothly via click and keyboard.

---

### Finding 8 — Duplicate `"Reset Career & Documents"` flow in `CareerMemoryPanel`
- **Severity:** Medium
- **Classification:** `UX simplification`
- **User Impact:** Career reset controls appear in three places (`SettingsPanel`, `BackupSyncPanel`, and at the bottom of `CareerMemoryPanel`), creating redundant danger surfaces with slightly different descriptions.
- **Source Files:**
  - [CareerMemoryPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerMemoryPanel.tsx#L1058-L1086)
  - [BackupSyncPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx#L375-L441)
- **Recommended Improvement:** Remove the redundant Reset button/dialog from `CareerMemoryPanel` so Career cleanup & scoped reset live consistently in `Backup & sync` (with a calm pointer from Career Memory if needed).
- **Planned Test Coverage:** E2E verification that scoped resets (`Clear Interview History`, `Clear Career Memory`, `Reset Career & Documents`) work cleanly from `Backup & sync` while Settings/API keys stay intact.

---

### Finding 9 — Unified Session History lacks search, Practice vs Live summary, and friendly snapshot labels
- **Severity:** Medium
- **Classification:** `UX simplification`
- **User Impact:** Multi-interview users cannot quickly search past Practice or Live sessions by role, company, or CV name, and labels like `(snapshot purged)` or `immutable snapshot` sound overly technical.
- **Source Files:**
  - [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx#L730-L860)
  - [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L2158-L2162)
- **Recommended Improvement:** Add a compact search input above Unified Session History filtering across role, company, CV name, and status alongside `All | Practice | Live`; add a concise one-line distinction between Practice (mock Q&A + feedback) and Live Interview (real-time call assistance); replace `(snapshot purged)` with `(CV text removed)`.
- **Planned Test Coverage:** E2E test searching sessions by company, role, and CV name plus filter switching (`All` / `Practice` / `Live`).

---

### Finding 10 — Backup/Archive UI & warnings expose raw storage paths, crypto terms, and allow double-click restore
- **Severity:** Medium
- **Classification:** `UX simplification` | `data safety`
- **User Impact:** Primary UI prose mentions internal filenames (`career-profile.json`, `career/originals/`, `.bak`, `SHA-256`) and technical conflict phrasing (`ID overlap detected`), and `handleConfirmRestore` lacks an immediate synchronous ref guard against rapid double-click.
- **Source Files:**
  - [BackupSyncPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/BackupSyncPanel.tsx#L155-L349)
  - [careerArchive.ts](file:///home/starnex/Documents/keet/src/main/documents/careerArchive.ts#L398-L402)
  - [LiveInterviewSetupPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LiveInterviewSetupPanel.tsx#L286-L288)
- **Recommended Improvement:** Rewrite primary Backup & Archive and Live Setup descriptions in calm plain English while preserving exact validation guarantees (`SHA-256` manifest check, atomic safety copy before overwrite, conflict count reporting), and guard `handleConfirmRestore` with a synchronous `restoringRef`.
- **Planned Test Coverage:** Unit + E2E test validating empty restore, existing-workspace conflict warning & restore without duplicates, corrupt archive rejection, and double-click restore guard.

---

### Finding 11 — Startup recovery lacks explicit "saved vs not saved" clarity and interrupted CV import tracking
- **Severity:** Medium
- **Classification:** `reliability fix` | `UX simplification`
- **User Impact:** After an unexpected close or crash, users see interrupted sessions and unsaved Markdown drafts, but are not told clearly that spoken/call audio is never saved/recovered, and closing an extraction review mid-import leaves no lightweight prompt to retry.
- **Source Files:**
  - [StartupRecoveryBanner.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/StartupRecoveryBanner.tsx#L97-L204)
  - [CvImportModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CvImportModal.tsx)
- **Recommended Improvement:** Clarify in `StartupRecoveryBanner` what was saved locally vs what was not saved (audio never recorded/recovered), and track an interrupted mid-review CV import lightly in `localStorage` so users can click `Retry import` or `Discard` cleanly on return.
- **Planned Test Coverage:** Unit + E2E test for interrupted Live Interview (`SIGKILL`), interrupted Practice session, unsaved CV Markdown edits, and interrupted CV import recovery.

---

### Finding 12 — Synthetic CV extraction & 44-scenario E2E matrix coverage gaps
- **Severity:** Medium
- **Classification:** `test gap`
- **User Impact:** Extraction heuristics and end-to-end UX resilience are not yet systematically regression-tested across all 11 messy real-world CV document patterns and all 44 multi-CV/recovery/archive/provider-failure user scenarios.
- **Recommended Improvement:** Add deterministic synthetic CV tests covering all 11 document archetypes (`tests/careerExperiencePolish.test.ts`) and an isolated Playwright Electron E2E matrix (`verify-career-experience-matrix.mjs`) executing all major user journeys cleanly against temporary `--user-data-dir` workspaces.

---

## What Is Already Working Well (Deliberately Preserved)

1. **Read-only original document preservation:** Uploaded PDF/DOCX/TXT originals stay untouched in local storage with embedded/external viewing and independent deletion safety.
2. **Strict Verified vs Unreviewed / AI-Suggested boundary:** `excludeAiSuggested` and extraction quality gates (`poor` blocked from Master CV, `unreviewed` flagged before trusting) reliably protect Career Memory and interview context.
3. **Immutable Live Interview context locking:** Lock-before-audio enforcement (`LiveInterviewSetupPanel`) guarantees mid-session CV edits never silently alter an active interview, and system/mic audio never auto-restarts on recovery.
4. **Crash-safe interview turn deduplication & generation fencing:** `submissionKey` idempotency and `sessionGeneration` IPC validation protect Practice sessions against duplicate answers and stale transitions.
5. **Separated Settings vs Career Archive storage:** App preferences and API keys are never overwritten by Career resets or archive restores.
