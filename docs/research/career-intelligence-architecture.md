# Eave Career Intelligence Workspace Architecture

## 1. Overview & Separation of Concerns

The Career Intelligence Workspace extends Eave into a local-first career companion powered by Eave's configured AI providers while strictly maintaining three separate context layers:

| Layer | Storage | Lifetime & Scope | Role |
|---|---|---|---|
| **1. Career Source of Truth** | Local JSON (`userData/career-profile.json` + `.bak`) | Persistent workspace records | Structured roles, achievements, skills with evidence, verified metrics, education, certifications, projects, publications, source CVs, resume versions, job analyses, application drafts, and pending Career Memory suggestions. |
| **2. Persistent Profile** | Local JSON (`userData/settings.json`, `profile`) | Cross-session summary (12,000-char bounded) | Mode-filtered background injected into live call/interview prompts; synced from Career Profile only when the user clicks **Sync to Persistent Profile**. |
| **3. Session Context** | In-memory Zustand (`sessionContext`) | Temporary active session only | Role, job description, or interview prep loaded for one call/session; clears automatically on End Session / New Session / Quit. |

---

## 2. Data Model, Provenance & Conflict Safety (`src/shared/career.ts`)

- Schema version: `CAREER_SCHEMA_VERSION = 1`.
- Every factual item carries `CareerProvenance`:
  - `sourceType`: `"cv-import" | "manual" | "conversation" | "ai-draft"`
  - `sourceLabel`: human-readable origin label
  - `addedAt`, `updatedAt`, `lastConfirmedAt`
  - `verification`: `"user-confirmed" | "user-estimate" | "ai-suggested"`
  - `includeInAiContext`: boolean
- **Invariant:** Items marked `"ai-suggested"` (and any queued `pendingSuggestions`) NEVER enter live Eave prompts or tailored resume drafts unless the user explicitly reviews and approves them.
- Re-importing an updated CV uses `buildCareerImportPreview()` to match incoming entries against existing verified records, skip exact duplicate skills, and flag matching roles as `skip` (Keep Existing) by default so confirmed records are never overwritten silently.

---

## 3. Conversation Context Injection & Token Budgeting

- `selectCareerContextBlocks()` ([src/shared/careerContext.ts](file:///home/starnex/Documents/keet/src/shared/careerContext.ts)) filters verified, `includeInAiContext`-enabled records by relevance to the active question, session context, and recent history within `contextSettings.maxContextTokens` (default `600`).
- **Mode controls:** Enabled by default for `interview`, `coding`, `meeting`, `sales`, and `custom`; disabled by default for `lecture`.
- **Budget priority** in [src/main/llm/budget.ts](file:///home/starnex/Documents/keet/src/main/llm/budget.ts): Essential system rules & current question > temporary Session Context > rolling conversation summary reserve > Persistent Profile > Career Memory (`category: "career"`) > legacy context > older turns.
- Items marked `"user-estimate"` are tagged `[User estimate]` when included.

---

## 4. ResumeSkills Adaptation Matrix (All 20 Skills, MIT Attribution)

Inspired by and adapted for Eave from [`Paramchoudhary/ResumeSkills`](https://github.com/Paramchoudhary/ResumeSkills) (MIT License) with Eave-native workflows, truthfulness policies, non-US hiring market support (e.g., Kenya KES / East Africa, UK, EU, remote), and prompt-injection hardening:

| # | Reference Skill | Eave Location & Adaptation | Truthfulness & Market Safeguards Added |
|---|---|---|---|
| 1 | `resume-ats-optimizer` | Local `analyzeResumeAtsLocal()` + AI `resume-ats-optimizer` | Heuristic score only; explicit non-prediction disclaimer. |
| 2 | `resume-bullet-writer` | AI `resume-bullet-writer` in Resume Studio | Preserves factual scope; no invented scale or ownership. |
| 3 | `resume-quantifier` | Local `findQuantificationOpportunities()` + AI `resume-quantifier` | Outputs clarification questions instead of fabricated numbers; supports explicit estimate flags. |
| 4 | `resume-formatter` | AI `resume-formatter` + HTML/TXT/MD exporters | Single-column linearizability preserved. |
| 5 | `resume-section-builder` | AI `resume-section-builder` | Grounded strictly in verified Career Source records. |
| 6 | `job-description-analyzer` | Local `analyzeJobDescriptionLocal()` + AI `job-description-analyzer` | Separates `Supported by records`, `Needs confirmation`, and `Missing`; no discouraging pass/fail cutoffs. |
| 7 | `resume-tailor` | AI `resume-tailor` + before/after diff + Save Version | Never adds unconfirmed skills/employers/metrics; requires explicit approval. |
| 8 | `resume-version-manager` | Master/tailored/specialized versions + snapshots + diff + archive/restore + AI `resume-version-manager` | Non-destructive snapshots; preserves original imported CV metadata/excerpt. |
| 9 | `offer-comparison-analyzer` | Local `compareJobOffersLocal()` + AI `offer-comparison-analyzer` | Explicit currency (KES, USD, EUR, etc.), pay period (`monthly`, `annual`, `hourly`), country/market, and currency-mismatch warning. |
| 10 | `cover-letter-generator` | Applications Workspace (`cover-letter-generator`) | References verified achievements only; flags placeholders where motivation is personal. |
| 11 | `linkedin-profile-optimizer` | Applications Workspace (`linkedin-profile-optimizer`) | Dates and achievements stay aligned with verified records. |
| 12 | `portfolio-case-study-writer` | Applications Workspace (`portfolio-case-study-writer`) | No fabricated client metrics or outcomes. |
| 13 | `reference-list-builder` | Applications Workspace (`reference-list-builder`) | Emits `[Placeholder]` fields rather than inventing fake referee contact info. |
| 14 | `interview-prep-generator` | Interview Prep Workspace + Session Context bridge | STAR stories strictly grounded in confirmed roles/projects. |
| 15 | `salary-negotiation-prep` | Offers & Negotiation sub-tab (`salary-negotiation-prep`) | Never invents live market percentiles; adapts scripts to stated country/market. |
| 16 | `tech-resume-optimizer` | Resume Studio Specialty Track | Grounded in verified stack & systems. |
| 17 | `executive-resume-writer` | Resume Studio Specialty Track | No invented P&L, board seats, or headcount. |
| 18 | `academic-cv-builder` | Resume Studio Specialty Track | Confirmed publications/grants/appointments only. |
| 19 | `creative-portfolio-resume` | Resume Studio Specialty Track | Preserves portfolio links and ATS linear readability. |
| 20 | `career-changer-translator` | Resume Studio Specialty Track | Bridges transferable capabilities without altering past titles. |

---

## 5. Provider Architecture & Security Boundaries

- **All 7 Eave Providers Supported:** `runCareerWorkflowWithTransport()` in [src/main/llm/careerLlm.ts](file:///home/starnex/Documents/keet/src/main/llm/careerLlm.ts) delegates to `runProviderCompletion()` in [src/main/llm/index.ts](file:///home/starnex/Documents/keet/src/main/llm/index.ts) across `openai`, `anthropic`, `gemini`, `groq`, `fireworks`, `ollama`, and `openai-compatible` using the user's configured provider, model, encrypted keys, context budgeting (`budgetConversation()`), cancellation (`AbortController`), timeouts, and secret redaction.
- **Explicit Consent Before External Cloud Send:** Unless `contextSettings.allowExternalAiProcessing` is enabled or `userConfirmedExternalSend` is passed for that request, cloud workflows return `consent-required` and prompt the user transparently before transmitting data.
- **Prompt Injection Defense:** External CVs, resume drafts, and pasted job descriptions are wrapped via `wrapUntrustedDocument()` inside sanitized `<UNTRUSTED_DOCUMENT>` boundaries, stripping nested closing tags and instructing the model to treat them purely as passive data.
- **Control-Window Only & Zero Overlay Leakage:** `IPC.careerGet`, `IPC.careerSave`, `IPC.careerReset`, `IPC.careerRunWorkflow`, `IPC.careerCancelWorkflow`, and `IPC.careerExportFile` reject non-control senders (`assertTrustedSender(e, ["control"])`). Overlay IPC (`getOverlayRendererSettings`, `OverlaySyncPayload`) contains zero Career Intelligence records.
- **No CV/PII in Diagnostics or Logs:** `assertCareerProfileNoSecrets()` blocks API keys from persistence, and workflow error messages pass through `redactSecrets()`.

---

## 6. Verification & Known Limitations

- **Verified Automated Suites:** [tests/cvImport.test.ts](file:///home/starnex/Documents/keet/tests/cvImport.test.ts), [tests/career.test.ts](file:///home/starnex/Documents/keet/tests/career.test.ts), and [tests/careerLlm.test.ts](file:///home/starnex/Documents/keet/tests/careerLlm.test.ts) verify document extraction (valid, encrypted, scanned, oversized, malformed), Career schema & prototype-pollution sanitization, `.bak` corrupt recovery, conflict preservation on CV re-import, Career Memory approval/rejection/conflict/deletion, relevance-scored mode-filtered context budgeting under tight windows, all 20 workflow definitions, prompt-injection fencing, consent gating, all 7 mocked provider transports, cancellation/timeout/rate-limit/stale races, and overlay privacy isolation.
- **Limitations & Manual Verification Remaining:**
  - Scanned/image-only PDFs are detected cleanly (`isLikelyScanned`) without local OCR; users are guided to supply text-based PDFs, DOCX, or TXT files.
  - AI workflow runs in automated tests use mocked transports (`CareerWorkflowTransport`); live end-to-end provider generation, OS save/open file pickers, and interactive visual inspection with real API credentials require manual verification.
