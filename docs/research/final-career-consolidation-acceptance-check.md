# Final Acceptance Check: Legacy Migration Provenance & Verification Reconciliation

**Date:** 2026-12-06  
**Branch:** `main`  
**Related:** [settings-profile-cv-independent-review.md](file:///home/starnex/Documents/keet/docs/research/settings-profile-cv-independent-review.md), [settings-profile-cv-integration-audit.md](file:///home/starnex/Documents/keet/docs/research/settings-profile-cv-integration-audit.md)

---

## 1. Legacy Migration Verification Semantics

### 1.1 Findings
Inspection of `src/shared/legacyMigration.ts`, `src/shared/career.ts`, `src/shared/profile.ts`, and `src/main/ipc.ts` identified genuine semantic defects in how legacy data without confirmation metadata was assigned `verification: "user-confirmed"`:

1. **`src/shared/legacyMigration.ts` (`migrateLegacySettingsCareerData`):**
   - Legacy `settings.json` career fields (`settings.profile.{role, background, skills, ongoingContext}` and `settings.context.{role, resume}`) contain plain strings with **no provenance, no `lastConfirmedAt` timestamp, and no distinction** between manual draft text, historical auto-CV extractions (`components/CvImportModal.tsx`), or `migrateProfileSettings()` copies (`settings.context.resume` -> `settings.profile.background`).
   - `migrateLegacySettingsIntoCareerStore()` executes automatically on app startup (`src/main/ipc.ts:855`) and on `IPC.careerGet` (`src/main/ipc.ts:865`) without an interactive confirmation step.
   - Previously, `migrateLegacySettingsCareerData` created `prov` with `verification: "user-confirmed"` and `includeInAiContext: true`, causing four problems:
     1. Parsed tokens from `settings.profile.skills` were written to `working.skills` as `verification: "user-confirmed"`, `includeInAiContext: true`.
     2. Parsed sections from `settings.profile.background` / `settings.context.resume` were written to `summaries`, `experience`, `bullets`, `skills`, and `education` with `verification: "user-confirmed"`, `includeInAiContext: true`, while `certifications`, `projects`, and `languages` missed migration re-tagging altogether (retaining `sourceType: "cv-import"`, `verification: "user-confirmed"`).
     3. Empty `identity.headline` / `targetRoles` were populated directly from unverified legacy `role` strings and injected into `selectCareerContextBlocks()` without user review.
     4. A `status: "ready"` `Master CV` draft (`working.cvDrafts`) was auto-created from unconfirmed legacy narrative prose.
2. **`src/shared/career.ts` (`createProvenance`, `createMasterProvenance`, `normalizeProvenance`, `normalizeMasterProvenance`, `composeMasterResumeMarkdown`):**
   - Missing or invalid `verification` fields on records with `sourceType: "ai-draft"` or `"conversation"` defaulted to `"user-confirmed"` (`includeInAiContext: true`) instead of `"ai-suggested"` (`includeInAiContext: false`).
   - `composeMasterResumeMarkdown` filtered `"ai-suggested"` items out of `summaries`, `skills`, `experience`, `bullets`, `achievements`, and `verifiedMetrics`, but omitted the `"ai-suggested"` filter on `projects`, `education`, `certifications`, `publicationsAndAwards`, and object `languages`.
   - `migrateCareerProfileToMaster` (`v1` -> `v2` migration) already preserved existing `"user-confirmed"`, `"user-estimate"`, and `"ai-suggested"` states verbatim without promoting or downgrading records.
3. **`src/renderer/src/career/CareerMemoryPanel.tsx` & `src/renderer/src/control/SettingsPanel.tsx`:**
   - `CareerMemoryPanel` only surfaced unverified `experience`, `skills`, and `summaries` (leaving unverified `education`, `certifications`, `projects`, and `languages` without UI Confirm/Discard controls) and did not promote child `bullets` when confirming an `experience` item.
   - `SettingsPanel`'s `pendingReviewCount` omitted unverified `summaries`, `education`, `certifications`, `projects`, and `languages`.

### 1.2 Minimal Corrections Applied
- **[legacyMigration.ts](file:///home/starnex/Documents/keet/src/shared/legacyMigration.ts):**
  - Replaced `verification: "user-confirmed"` / `includeInAiContext: true` with `buildMigratedReviewProv(fieldSource)`:
    - `sourceType: "manual"`
    - `sourceLabel: "Migrated from legacy Settings (<field>)"` (preserves exact migration provenance)
    - `verification: "ai-suggested"`
    - `lastConfirmedAt: undefined`
    - `includeInAiContext: false`
  - Routed unverified legacy roles (`settings.profile.role`, `settings.context.role`), ambiguous skills prose, conflicting narratives, and ongoing context cleanly to `pendingSuggestions` review (`proposeCareerMemorySuggestion`), without mutating `identity.headline` or `targetRoles`.
  - Applied `buildMigratedReviewProv(nc.source)` uniformly across ALL parsed structured collections (`summaries`, `experience`, `bullets`, `skills`, `education`, `certifications`, `projects`, `languages`), preserved existing verified records (`"user-confirmed"` / `"user-estimate"`) untouched, routed experience conflicts into `pendingSuggestions`, and stopped auto-creating an unconfirmed `"ready"` `Master CV` draft.
- **[career.ts](file:///home/starnex/Documents/keet/src/shared/career.ts):**
  - Updated `createProvenance`, `createMasterProvenance`, `normalizeProvenance`, and `normalizeMasterProvenance` to preserve explicit verification tiers verbatim while defaulting missing `verification` on `"ai-draft"` / `"conversation"` sources to `"ai-suggested"` (`includeInAiContext: false`).
  - Updated `composeMasterResumeMarkdown` to filter `provenance.verification !== "ai-suggested"` on `projects`, `education`, `certifications`, `publicationsAndAwards`, and object `languages`.
  - Updated `reviewCareerMemorySuggestion` so explicitly approving a queued legacy Settings role (`settings.profile.role` / `settings.context.role`) updates `identity.headline` (when blank) and `targetRoles` only upon user approval.
- **[CareerMemoryPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerMemoryPanel.tsx) & [SettingsPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx):**
  - Surfaced unverified `education`, `certifications`, `projects`, and `languages` in `CareerMemoryPanel`'s confirmation queue, promoted child bullets when the user clicks **Confirm** on an unverified role, and updated `pendingReviewCount` in `SettingsPanel.tsx` accordingly.
- **[settingsConsolidation.test.ts](file:///home/starnex/Documents/keet/tests/settingsConsolidation.test.ts):**
  - Updated `"Consolidation migration..."` assertions so migrated unverified Settings data stays `verification: "ai-suggested"` / `includeInAiContext: false`, injects zero unconfirmed items via `selectCareerContextBlocks()` or `composeMasterResumeMarkdown()`, and becomes active only after explicit `reviewCareerMemorySuggestion(..., "approve")`.
  - Added regression test `"Legacy migration provenance semantics: preserves v1 verification levels, blocks AI promotion, and isolates unverified data"` verifying:
    - `v1` -> `v2` migration preserves `"user-confirmed"`, `"user-estimate"`, and `"ai-suggested"` verbatim (zero downgrades, zero promotions).
    - Missing `verification` on `"ai-draft"` / `"conversation"` sources normalizes to `"ai-suggested"` (`includeInAiContext: false`) and is excluded from `composeMasterResumeMarkdown`.

---

## 2. Verification Test Count Reconciliation

### 2.1 Why `101` vs `97` vs Current `107` Differed

| Repository Snapshot / State | Breakdown by Test File | Total Tests |
|---|---|---|
| Commit `640c348` (pre-Career Studio) | `core.test.ts` (65) + `cvImport.test.ts` (4) + `career.test.ts` (8) + `careerLlm.test.ts` (2) + `stage5Hardening.test.ts` (14) | **93** |
| `HEAD` (`a0f9e8e`, pre-Consolidation) | `core.test.ts` (69, `+4`) + `cvImport.test.ts` (4) + `career.test.ts` (8) + `careerLlm.test.ts` (2) + `stage5Hardening.test.ts` (14) | **97** |
| Post-Consolidation (Antigravity report) | `HEAD` (97) + `settingsConsolidation.test.ts` (**+4**) | **101** |
| Post-CV Studio Refinement (prior turn) | Consolidation (101) + `cvStudioRefinement.test.ts` (**+5**) | **106** |
| Current Working Tree (after regression test added) | `106` + `1` new provenance regression test in `settingsConsolidation.test.ts` | **107** |

**Root Cause of the 4-test discrepancy:** Zero tests were removed (`git diff HEAD -- tests/core.test.ts` shows only 2 updated test descriptions and `+0/-0` test count change in `core.test.ts`). Claude's audit report ([settings-profile-cv-independent-review.md](file:///home/starnex/Documents/keet/docs/research/settings-profile-cv-independent-review.md), lines 21 and 224) cited **`97`** while simultaneously stating *"including 4 new end-to-end tests covering the consolidation flows"*. Because `97` is the exact pre-consolidation `HEAD` (`a0f9e8e`) count (`69 + 4 + 8 + 2 + 14 = 97`), the `97` figure excluded the `4` tests in `tests/settingsConsolidation.test.ts` (`97 + 4 = 101`).

### 2.2 Verification Scope Coverage Check
All four requested areas remain included and executed in `npm test` (`tests/core.test.ts` bundle):
- **Migration tests:** `tests/settingsConsolidation.test.ts` lines `72` & `234` (legacy Settings migration + `v1 -> v2` provenance preservation), `tests/career.test.ts` line `77` (`v1` migration), `tests/stage5Hardening.test.ts` line `863` (`settingsPersistence` legacy migration), and `tests/core.test.ts` (`migrateProfileSettings` / `migratePrivacySettings`).
- **CV extraction tests:** `tests/cvImport.test.ts` (all 4 tests), `tests/settingsConsolidation.test.ts` line `314` (`assessCvExtractionQuality`), and `tests/cvStudioRefinement.test.ts` lines `180`, `211`, and `275`.
- **Archive tests:** `tests/settingsConsolidation.test.ts` (`"Complete Career Archive (.zip) vs Portable JSON backup, hash tampering & traversal defense, and restore into fresh store"`).
- **Reset isolation tests:** `tests/settingsConsolidation.test.ts` (`resetCareerProfile()` clears `originals/` without affecting Settings) plus Playwright E2E `verify-consolidation.mjs` steps 7 and 9 (independent Settings vs Career resets).

---

## 3. Exact Check Results (Post-Fix Verification Run)

- `npm run typecheck`: **Passed** (`tsconfig.node.json` & `tsconfig.web.json`, 0 errors)
- `npm run lint`: **Passed** (`eslint .`, 0 errors, 0 warnings)
- `npm run build`: **Passed** (`electron-vite build`)
- `npm test`: **107 / 107 passed** (`0` failed, `0` skipped)
- Playwright Electron E2E (`xvfb-run -a`, isolated `tmpdir()` `--user-data-dir`):
  - `verify-consolidation.mjs`: **Passed** (`SETTINGS_CONSOLIDATION_E2E_PASSED`, 0 page errors) — verified unverified legacy Settings fields remain held out of confirmed counts & Master CV until confirmed in Career Memory, Settings/Career reset isolation, Session Context CV link parity, and Archive export options.
  - `verify-cv-studio-preview.mjs`: **Passed** (`CV_STUDIO_PREVIEW_E2E_PASSED`, 0 page errors) — verified hover/keyboard preview separation, unsaved Markdown switch confirmation dialog, and inline embedded PDF preview.

---

## 4. Final Acceptance Recommendation

**ACCEPT WITH THE APPLIED PROVENANCE FIX.**  
The legacy migration verification flaw (`verification: "user-confirmed"` auto-assigned to unverified `settings.json` fields and missing-verification `"ai-draft"`/`"conversation"` records) is resolved cleanly, the `101` vs `97` vs `107` test count history is fully reconciled, and all `107` automated tests, static checks, production build, and Electron Playwright E2E checks pass.
