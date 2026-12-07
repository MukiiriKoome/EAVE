# Eave — Empty CV States, Guided Setup & Progressive Onboarding Report

## 1. Empty & Missing CV State Audit Across Every Surface

Every CV selection surface in Eave was audited for empty profiles (`0` CVs), Master-only profiles (`1` CV, `0` tailored versions), multi-CV profiles (`2+` CVs), and stale/deleted/archived selections:

| Surface | Previous Behaviour | Updated Behaviour |
| --- | --- | --- |
| **CV Studio** (`CareerWorkspace.tsx`) | Always rendered clickable `"Master CV"` in sidebar and synthesized Master CV from Career Memory on preview. | Shows clickable Master CV only when `masterDraft` exists. Empty Master slot displays `"No Master CV yet."` + **Add Master CV** (+ **Restore** if archived). Zero-CV main pane renders `EmptyCvStateCard` with explicit **Upload CV**, **Write Master CV**, conditional **Build from Career Memory**, and **Restore Backup** actions. |
| **Live Interview Setup** (`LiveInterviewSetupPanel.tsx`) | Rendered a `<select>` showing `"No usable CV draft found — import a CV first"` inside a dense single-page form, and silently defaulted `cvSourceKind` to `"career-memory-only"` if verified Career Memory existed. | Step 1 renders `EmptyCvStateCard` (`"No CV added yet"` + **Add your CV** + **Open CV Studio**) with no empty `<select>`. When verified Career Memory exists without a CV, users see an explicit selectable radio card (**Continue without a CV file — Verified Career Memory only**). Auto-sanitizes `cvVersionId` if the active CV is deleted/archived while setup is open. |
| **Interview Prep** (`InterviewPrepWorkspace.tsx`) | Always injected a synthetic `"Master CV"` option via `composeMasterResumeMarkdown(career)` even when zero CVs existed, and defaulted config snapshots to `"master"` / `"Master CV"`. | Builds `versionOptions` strictly from active `cvDrafts` / `resumeVersions`. When `0` CVs exist, replaces `#prep-cv-version-select` with `EmptyCvStateCard` offering **Add your CV**, **Continue without a CV** (`"none"` opt-in), and **Open CV Studio**. Single Master CV shows preselected Master CV + calm note about creating tailored versions later. Automatically clears stale `localVersionId` when a selected CV is deleted/archived. |
| **Settings → Session Context** (`SettingsPanel.tsx`) | Rendered stale `sourceCvName` or raw CV IDs even if the linked CV had been deleted/archived, and gave no distinct empty-CV state. | Verifies `sessionContext.sourceCvVersionId` against active drafts. Displays `"<Name> is no longer active"` warning if stale/deleted, `"No CV added yet"` + **Add your CV** CTA when `0` CVs exist, or active CV / Career Memory default cleanly. |
| **Quick Practice Picker** (`InterviewRoomPanes.tsx`) | Only detected archived tailored CVs; failed to flag deleted CVs or deleted/archived Master CVs (`"master"`). | Checks both `hasActiveMaster` and `activeCvIds` (ignoring explicit `"none"`), labels unavailable saved configs clearly, and disables broken `Start` actions until updated in Interview Prep. |

## 2. Live Interview Guided Step-by-Step Setup (`LiveInterviewSetupPanel.tsx`)

Replaced the single stacked form with a calm, keyboard-accessible **4-step guided workflow** that preserves all existing validation, prefill, continue-session, consent, retention, and immutable snapshot invariants:

1. **Step 1 — Choose CV (`CV`):**
   - Selectable radio cards showing CV name, kind pill (`Master CV` / `Tailored` / `Specialized`), version count, updated date, source file, and readiness/extraction badge (`Ready`, `Unreviewed`, `Needs review`, or `Poor extraction`).
   - Selecting a poor-extraction CV displays an actionable block notice (**Open CV Studio**) and disables advancing to Step 2.
   - Inline **Import CV** opens `CvImportModal` and selects the newly imported CV upon save so users return straight to Step 1 ready to continue.
2. **Step 2 — Opportunity (`Opportunity`):**
   - Clean focus on **Target role / title** (minimum `LIVE_INTERVIEW_MIN_ROLE_CHARS = 2`, inline guidance if `< 2`) and optional **Company**.
3. **Step 3 — Job details (`Job details`):**
   - Job description textarea with live character readiness feedback (`Add at least 30 characters so Eave can match your experience (N/30)` transitioning to green `Job description ready (N characters)` using exported `LIVE_INTERVIEW_MIN_JD_CHARS`).
   - Collapsible `Disclosure` holds optional fields (**Interviewer Name / Panel**, **Assessment Areas**, **Reference Interview Prep Pack**, and **Session Instructions**) so first-time users are not overwhelmed.
4. **Step 4 — Review & Start (`Review`):**
   - Concise 3-row summary (**Candidate CV**, **Opportunity**, **Job description**) with **Edit** actions jumping back to Steps 1–3 without losing any entered state.
   - **Session History & Privacy** retention selector (`metadata-only` default, `recap-and-summary`, `full-transcript`), external AI session consent checkbox when required, and system audio off reminder.
   - **Smart entry:** Interrupted-session continuation and complete prefilled configs land directly on Step 4 Review so returning users can inspect and start immediately, while incomplete/deleted-CV continuations start on Step 1.

## 3. Audit of Other Setup & Prerequisite Flows

| Flow / Component | Decision | Rationale |
| --- | --- | --- |
| **`OnboardingModal.tsx`** | Kept existing 4-step wizard | Already uses progressive disclosure (`Welcome -> AI Setup -> Audio Check -> Ready`) cleanly. |
| **`CvAiImport.tsx` & `CvImportModal.tsx`** | Retained existing 2–3 stage import flow (`Choose -> Review -> Apply`), upgraded target clarity & Replace CV mode | Already sequential; adding extra artificial clicks would slow single-file uploads. Improved copy and safety blocking instead. |
| **`InterviewPrepWorkspace.tsx`** | Kept single workspace layout + upgraded empty/multi-CV state | Used repeatedly by returning users to tweak role, focus areas, JD, and run saved configs side-by-side with Interview Session History; keeping fields visible while eliminating fake CVs and empty dropdowns fits this workspace better than a strict wizard. |
| **`BackupSyncPanel.tsx` & `SettingsPanel.tsx`** | Kept direct controls | Independent toggles and one-click backup/restore tools work best without multi-step ceremony. |

## 4. Design Skills & Verification Status

### UI/UX Skills Applied
- Applied `apple-design` cross-platform restraint & visual hierarchy, `impeccable` craft-floor minimalism (ran `/home/starnex/.claude/skills/impeccable/scripts/impeccable detect --json` on all 8 modified/created `.tsx` files: `0` issues `[]`), and `web-design-guidelines` (`autoComplete="off"`, `tabular-nums` counters, `aria-current="step"`, `aria-live="polite"`, wrapping radio labels for full hit targets, `…` ellipses, and `760px` narrow overflow checks).

### Verified
- `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (`146/146` passing including new `tests/cvManagementAndGuidedSetup.test.ts`), and `git diff --check` all exited `0`.
- Headless Electron E2E (`verify-cv-management-and-guided-setup.mjs`) verified all empty CV states (`0` `<select>` dropdowns, `"No CV added yet"` cards, `"No Master CV yet."` sidebar), `760px` no-horizontal-overflow check, and end-to-end 4-step Live Interview progression including `<30` char JD block -> `>=30` char ready -> Step 4 Edit Step 2 state preservation -> `Lock Context (Manual Ready)` with `0` page errors.
- Visual screenshot inspection (`read_file`) across 9 captured PNGs caught and fixed a missing `$` template interpolation (`Target: ${...}`) in `CareerWorkspace.tsx` and capitalization polish in `LiveInterviewSetupPanel.tsx`, then re-verified both fixes via rebuild + re-capture.
- All existing E2E suites passed against the updated UI (`verify-all-9-journeys.mjs`, `verify-interview-mode.mjs`, `verify-live-interview-context.mjs`, `verify-career-experience-matrix.mjs`, `verify-post-audit-remediation.mjs`, `verify-durability-and-documents.mjs`).

### Partially Verified
- **Visual inspection scope:** Screenshots were captured in Dark theme (`1180x820` default viewport) across empty CV states, Replace CV modal, post-Master-delete studio, and Guided Steps 1–4; Light theme visual parity for the new 4-step card was checked via semantic theme tokens in code rather than separate Light-theme screenshots.
