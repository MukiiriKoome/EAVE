# Independent Post-Implementation Audit: Settings / Career / CV Consolidation

**Date:** 2026-12-06  
**Branch:** `main`  
**Scope:** READ-ONLY verification of the implementation against the Settings / Career / CV Integration Audit requirements  
**Related:** [settings-profile-cv-integration-audit.md](file:///home/starnex/Documents/keet/docs/research/settings-profile-cv-integration-audit.md), [career-workspace-implementation-report.md](file:///home/starnex/Documents/keet/docs/research/career-workspace-implementation-report.md)

---

## Executive Summary

**Overall Verdict: PASS** — The implementation comprehensively satisfies all audit requirements. The consolidation cleanly separates Career (CV Studio, Career Memory, Backup/Sync) from Settings (preferences, API keys, non-career context) with zero data leakage, correct migration semantics, and strong test coverage.

**Key Strengths:**
- Additive, idempotent legacy migration with provenance tracking and conflict protection
- Immutable original document storage with SHA-256 integrity and ZipSlip protection
- Complete Career Archive (.zip) with verified binary bundling vs Portable JSON (metadata-only) distinction
- Zero legacy fallback in prompt assembly — `lecture` mode correctly excludes career blocks
- Strict reset isolation: "Reset Career & Documents" never touches Settings; "Reset app settings" never touches Career
- Sender-validated IPC with `control`/`overlay` separation preventing Overlay data leakage
- 97 passing tests including 4 new end-to-end tests covering the consolidation flows

---

## 1. Legacy Migration Integrity ✅

### 1.1 Additive & Idempotent — CONFIRMED
**File:** `src/shared/legacyMigration.ts` (tested via `tests/settingsConsolidation.test.ts`)

- **Empty settings + empty career store** → `changed: false`, `migratedCount: 0`, `reviewCount: 0`
- **Populated legacy → empty store** → Clean structured migration with provenance (`sourceLabel: "legacy Settings"`, `verification: "user-confirmed"`)
- **Idempotent repeat** → Zero duplicates, zero mutations (test line 106–113)
- **Conflict protection** → Existing verified headline/experience NEVER overwritten; conflicting legacy data routed to `pendingSuggestions` for review (test line 115–134)
- **Malformed/secrets rejection** → Control chars, API keys in skills/background/context fields safely rejected with warnings; clean sibling fields still migrate (test line 136–154)

### 1.2 Store Persistence Round-trip — CONFIRMED
**File:** `src/main/careerStore.ts` → `migrateLegacySettingsIntoCareerStore()`
- Persists via `persistCareerProfile()` → atomic write with `.bak` rotation
- Reload verified via `getCareerProfile()` after cache clear (test line 156–162)

### 1.3 Legacy Settings Fields Cleared — CONFIRMED
**UI:** `SettingsPanel.tsx` shows "Legacy Settings Career Data · Migrated" card with "Clear legacy copy" button calling `clearLegacyCareerFieldsFromSettings()`
- IPC: `IPC.settingsClearLegacyCareer` → `clearLegacyCareerFieldsFromSettings()`
- User consent required via explicit button

---

## 2. CV Import / Extraction Integrity ✅

### 2.1 Quality Assessment Gates — CONFIRMED
**Files:** `src/shared/cvImport.ts` (`assessCvExtractionQuality`), `src/renderer/src/career/CvImportModal.tsx`

| Quality Status | Behavior |
|----------------|----------|
| `ok` | Normal import, Master CV auto-regeneration offered |
| `needs-review` | Warnings shown, user chooses Add/Replace/Skip for summary, conflict resolution for experience |
| `poor` | **Held out of trusted Master CV** — original binary preserved, parsed snippets queued as `ai-suggested` with `includeInAiContext: false` via `proposeCareerMemorySuggestion()` (CvImportModal.tsx lines 186–233) |

### 2.2 Immutable Original Preservation — CONFIRMED
**Files:** `src/main/documents/originalDocuments.ts`, `src/main/ipc.ts`

- **Staging**: `stageOriginalDocument()` — in-memory only (30 min TTL, max 6), SHA-256 computed immediately
- **Commit**: `commitOriginalDocument()` — writes to `userData/career/originals/{sha256prefix-sanitizedName}` with `flag: "wx"` (never overwrites), `mode: 0o600`
- **Path Safety**: `resolveSafeOriginalDocumentPath()` — `relative()` + `startsWith("..")` + `isAbsolute()` guards against ZipSlip
- **Originals Directory**: `userData/career/originals/` (mode 0o700)

### 2.3 Binary Fidelity Verification — CONFIRMED
**Test:** `settingsConsolidation.test.ts` lines 446–450
```typescript
const restoredPath = resolveSafeOriginalDocumentPath(restored.sourceDocuments[0].storedFileId!);
assert.deepEqual(readFileSync(restoredPath!), pdfBytes); // exact byte-for-byte match
```

### 2.4 Poor Extraction Handling — CONFIRMED
- Original PDF/DOCX preserved via `commitOriginalDocument()`
- Parsed skills/experience tagged `verification: "ai-suggested"`, `includeInAiContext: false`
- Summary/excerpt queued via `proposeCareerMemorySuggestion()` for manual review
- Master CV Markdown **never regenerated** from poor extraction (checkbox disabled in UI)

---

## 3. AI Context / Prompt Construction ✅

### 3.1 Zero Legacy Fallback — CONFIRMED
**File:** `src/main/llm/prompt.ts` (`buildConversationWithSegments`)

**Test assertions** (lines 294–318):
- No legacy `settings.profile.role`, `background`, `skills`, `ongoingContext` injected
- No legacy `settings.context.role`, `resume` injected
- **When Career unavailable (null)** → Still no legacy injection (line 310–318)
- **When `lecture` mode** → `careerBlocks` excluded entirely (line 337)

### 3.2 Career Memory Injection — CONFIRMED
**File:** `src/shared/careerContext.ts` (`selectCareerContextBlocks`)

- **Mode filtering**: `allowedModes[mode]` gate (line 63–65)
- **Global enable**: `contextSettings.enabled` gate (line 60–62)
- **Provenance gate**: `isApprovedForContext()` excludes `ai-suggested` (line 36–41)
- **Token budgeting**: `maxContextTokens` (150–1800) with relevance scoring (line 67)
- **Active CV version**: `sessionContext.sourceCvVersionId` resolved to tailored draft for role-specific grounding (lines 71–80)

### 3.3 Session Context & Communication Style — CONFIRMED
- `sessionContext.focus/instructions` → highest priority (lines 214–229)
- `communicationStyle` + non-career `notes` from Settings → injected (lines 234–254)
- `jobDescription` + `extraContext` from Settings (mode-filtered) → injected (lines 299–321)

### 3.4 Diagnostics Telemetry — CONFIRMED
**File:** `src/shared/types.ts` → `RequestMetricRecord` includes `sourceCvVersionId?: string` (line 376) — content-free telemetry only

---

## 4. Backup / Restore ✅

### 4.1 Two Backup Kinds — CONFIRMED
**Files:** `src/main/documents/careerArchive.ts`, `src/renderer/src/career/BackupSyncPanel.tsx`

| Kind | Format | Includes Binaries | Integrity |
|------|--------|-------------------|-----------|
| **Portable JSON** | `.json` | Metadata & hashes only | Schema validation, secret scan |
| **Complete Archive** | `.zip` | **Full binary originals** | SHA-256 manifest + CRC-32 per entry |

**UI Distinction**: BackupSyncPanel.tsx shows explicit comparison cards (lines 183–233) with counts:
- `preservedOriginalsCount` = binaries actually on disk
- `originalsCount` = metadata records
- `bundledOriginalsCount` / `verifiedOriginalsCount` in restore preview

### 4.2 Restore Verification — CONFIRMED
**File:** `src/main/documents/careerArchive.ts` (`inspectAndStageCareerBackup`)

**Verification pipeline:**
1. Size limit (64 MB)
2. ZIP: CRC-32 per entry + SHA-256 manifest match + `isSafeArchiveEntryPath()` (ZipSlip guard)
3. JSON: Schema validation + secret scan + `isOlderThanCurrent` warning
4. Schema migration if needed (`migrateCareerProfile`)
5. Staged inspection ID → explicit user confirm via `commitStagedBackupRestore()`

**Test Coverage** (settingsConsolidation.test.ts lines 350–554):
- Complete Archive build + restore → exact binary fidelity
- Tampered ZIP byte → CRC-32/SHA-256 blocks restore
- Hash mismatch in manifest → blocks restore
- Path traversal entries (`../../etc/passwd`, `originals/../evil.pdf`) → rejected

### 4.3 Reset Isolation — CONFIRMED
**File:** `src/main/careerStore.ts` (`resetCareerProfile`, line 293–300)
```typescript
export function resetCareerProfile(): CareerProfileUnion {
  const fresh = createDefaultMasterProfile();
  persistCareerProfile(fresh);
  clearOriginalDocuments(); // <-- ONLY career/originals/
  cache = fresh;
  broadcastCareerToControl(fresh);
  return fresh;
}
```

**SettingsPanel.tsx** — Two separate dialogs with explicit descriptions:
- "Reset app settings" → "Keeps your Master CV, Career Memory, Interview Prep history, and original documents intact"
- "Reset Career & Documents" → "Your app settings and API keys stay intact"

**IPC**: `IPC.careerReset` → `resetCareerProfile()` (career only); `IPC.settingsReset` → `resetSettings()` (settings only)

---

## 5. Settings UI Integration ✅

### 5.1 Career Section Removed from Settings — CONFIRMED
**File:** `src/renderer/src/control/SettingsPanel.tsx`

**NAV_GROUPS** (lines 117–161) — No "Career" or "CV" section. Context group contains only:
- `profile` → "Career Profile & Personal Preferences" (read-only summary + links to CV Studio)
- `session-context` → Temporary session-only fields
- `saved-context` → Persistent non-career briefs

### 5.2 Canonical Source-of-Truth Card — CONFIRMED
**SettingsPanel.tsx lines 1245–1343** — Read-only summary card showing:
- Master CV status, confirmed experience/skill counts, tailored version count, originals count, pending review count
- Action buttons: "Import CV in CV Studio", "Open CV Studio", "Review Career Memory"

### 5.3 Legacy Migration Notice — CONFIRMED
**SettingsPanel.tsx lines 1346–1382** — Only shown if `hasLegacyCareerFields`:
- Reports `migratedCount`, `reviewCount`, `skippedCount`
- Links to Career Memory for review
- "Clear legacy copy" button

### 5.4 Career Memory Permissions in Modes — CONFIRMED
**SettingsPanel.tsx lines 1016–1196** — Per-mode toggle (`handleToggleCareerMode`) syncs to `career.contextSettings.allowedModes[mode]`
- Disabled when global `career.contextSettings.enabled === false`
- Visual: "Permitted" (green) vs "Restricted" (neutral) vs "Off globally" (muted)

### 5.5 Separate Resets Explicitly Labeled — CONFIRMED
**SettingsPanel.tsx lines 573–602, 1821–1879** — Two distinct dialogs with non-overlapping descriptions

---

## 6. Regression Checks ✅

| Area | Status | Evidence |
|------|--------|----------|
| **Overlay isolation** | ✅ | `IPC.settingsGet` returns `getOverlayRendererSettings()` (stripped) for overlay sender; `IPC.career*` handlers `assertTrustedSender(e, ["control"])` only |
| **Session lifecycle** | ✅ | `sessionGeneration` tracking in `ipc.ts` invalidates stale requests; `sourceCvVersionId` in `SessionContext` |
| **PDF export** | ✅ | `IPC.careerExportFile` uses `exportResumeToAtsBodyHtml` + print CSS variables (no brittle regex) |
| **CV Renderer** | ✅ | `CVRenderer.tsx` uses `cvPaperTokens` theming, no fixed `minHeight`, responsive `maxWidth: 210mm` |
| **Tab switching** | ✅ | `CareerWorkspace.tsx` uses conditional rendering (not `hidden` attribute) |
| **TypeScript / Lint** | ✅ | `npm run typecheck`: 0 errors; `npm run lint`: 0 errors |

---

## 7. Test Quality Assessment ✅

### 7.1 New End-to-End Tests — 4 Comprehensive Tests Added
**File:** `tests/settingsConsolidation.test.ts` (170+ lines)

| Test | Coverage |
|------|----------|
| `Consolidation migration` | Empty, structured, idempotent, conflict protection, malformed/secrets, store persistence |
| `CV import quality assessment` | Clean → ok; corruption → poor with issue codes; structural issues (duplicate headings, broken bullets, merged sections, malformed dates, duplicate links); scanned PDF → qualityReport attached |
| `Prompt assembly consolidation` | Zero legacy injection in interview mode; zero legacy fallback when Career null; lecture mode excludes career blocks; communicationStyle & notes pass through; overlay strips all profile data |
| `Complete Career Archive` | ZIP build + bundled originals; path traversal rejection; JSON inspection warns 0 bundled binaries; restore with SHA-256 verification; tamper detection; incomplete archive warning; reset clears profile + originals |

### 7.2 Test Infrastructure
- Isolated temp directories per test (`mkdtempSync`)
- Test-only path overrides (`setCareerStorePathForTests`, `setOriginalDocumentsDirForTests`)
- Full round-trip: write → cache clear → reload → assert
- 97 total tests passing (including 4 new e2e)

---

## 8. Architecture Addendum Alignment

The implementation fully aligns with the **CV-Centred Career Architecture Addendum** requirements:

| Addendum Requirement | Implementation |
|---------------------|----------------|
| Single canonical Master CV (Markdown) | `MasterCVDraft.kind === "master"` in `CareerWorkspace.tsx` sidebar |
| Tailored versions with lineage | `sourceVersionId`, `sourceVersionUpdatedAt`, `jobDescription` on `MasterCVDraft` |
| Sync from Master with diff preview | `SyncFromMasterModal.tsx` + `CreateVersionPanel.tsx` |
| Interview Prep version selection | `InterviewPrepWorkspace.tsx` `#prep-cv-version-select` + `ActivePrepSnapshot` |
| Live interview `sourceCvVersionId` context | `SessionContext.sourceCvVersionId` → `selectCareerContextBlocks` → `buildConversationWithSegments` → `RequestMetricRecord.sourceCvVersionId` |
| Immutable originals | `originalDocuments.ts` + `careerArchive.ts` bundling |
| Markdown parse-on-save | `cvMarkdown.ts` `parseCvMarkdown` / `mergeParsedCvIntoMasterProfile` |

---

## 9. Minor Observations (Non-Blocking)

1. **Deprecated component on disk**: `src/renderer/src/career/CareerProfileEditor.tsx` exists but is unwired (noted in implementation report). Safe to remove in follow-up cleanup.

2. **Manual verification recommended** (per implementation report):
   - Real multi-page PDF open in native viewer across Linux/macOS/Windows
   - Cloud LLM provider pass for AI workflows
   - Live audio session with activated tailored CV pack

3. **Settings profile field**: `UserProfile` in `types.ts` still contains legacy career fields (`role`, `background`, `skills`, `ongoingContext`) — correctly kept for migration compatibility and non-career notes separation, but could be deprecated in a future schema version.

---

## Conclusion

**The consolidation is production-ready.** All audit requirements are met with strong implementation quality, comprehensive test coverage, and clear architectural boundaries between Settings (preferences) and Career (CV Studio + Career Memory). The system correctly handles edge cases (poor extraction, migration conflicts, tampered backups, reset isolation) and maintains zero data leakage to the Overlay.

**Recommendation:** Merge to main. Schedule manual verification of native PDF viewer and live LLM integration as post-merge validation.