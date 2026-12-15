# Eave — Conversation, Interview Prep, Review & Session History UX Redesign Audit

**Date:** 2026-12-15  
**Scope:** Stage A forensic audit of Conversation, Interview Prep, Practice Session Q&A, Interview Review/Report, Interrupted Session Recovery, Live Interview History, T3 Chat / T3 Code interaction patterns, and the `"Selected Links"` CV section mapping addendum.

---

## 1. Forensic Findings & Root Causes

| ID | Severity | Area | Root Cause | Evidence |
|---|---|---|---|---|
| UX-1 | Critical | Conversation persistence & IDs | `conversation-history.json` (`version: 1`) holds a single unnamed `PersistedConversationSnapshot`. Starting a new conversation overwrites the only slot; `hydrateSavedConversation` assigns a fresh random `this.activeSessionId = this.createId()` on every launch instead of keeping a stable thread ID. | `src/shared/types.ts`, `src/main/conversationStore.ts`, `src/renderer/src/control/ControlApp.tsx:259-407`, `src/renderer/src/lib/pipeline.ts:1464-1534` |
| UX-2 | High | Conversation UI layout | Conversation renders Live Interview's two-column transcript/answer split pane with a single-line `<input type="text">` and zero thread navigation (no sidebar, no search, no rename/pin/delete, no temporary chat). | `src/renderer/src/control/LivePanel.tsx:1331-1820` |
| UX-3 | High | Interrupted session recovery | `StartupRecoveryBanner` mounts above both Conversation and Live Interview for unfinished Live Interview metadata-only records, duplicating entries already listed in Interview Prep. Dismissals use ephemeral `useState` so they return on restart. | `src/renderer/src/control/StartupRecoveryBanner.tsx:46,156-260`, `src/renderer/src/control/LivePanel.tsx:1252` |
| UX-4 | High | Overloaded Interview Prep workspace | Combines an 8-field `Configure Practice Interview` form beside mixed Practice + Live Interview session history cards, Saved Configurations, and Saved Prep Packs. Filter tabs clip horizontally on standard laptop viewports. | `src/renderer/src/career/InterviewPrepWorkspace.tsx:981-1396`, user screenshots (`10-43-29.png`, `10-43-57.png`) |
| UX-5 | Medium | Practice Report & Live Review quality | `InterviewReportView` renders all Q&A expanded with no collapsible sections, displays `0 / 10` even with 0 evaluated answers, omits an explicit Improvement Plan and `Retry weak areas` action, and Live Interview review is a modal buried inside Career Interview Prep rather than inside Live Interview. | `src/renderer/src/career/InterviewReportView.tsx:55-243`, `src/renderer/src/career/InterviewPrepWorkspace.tsx:1400-1497` |
| CV-1 | High | `"Selected Links"` CV section warning | Neither `classifyHeading` in `src/shared/cvMarkdown.ts` nor `SECTION_HEADING_MAP` in `src/shared/cvImport.ts` maps `"Selected Links"` / `"Links"` / `"Profiles"` to structured header links. Additionally, `flushUnknownSection` does not deduplicate identical unmapped-section warnings across repeated headings or parses, and header composition emits `Label: url` instead of `[Label](url)`. | `src/shared/cvMarkdown.ts:97-228`, `src/shared/cvImport.ts:240-337`, `src/shared/career.ts:3514-3523`, `src/renderer/src/career/CareerWorkspace.tsx:2034-2038` |

---

## 2. Verified T3 Chat & T3 Code Reference Patterns

Observed directly at `https://t3.chat/` and `https://t3.codes/docs/thread-sidebar`:

- **Collapsible thread sidebar (`t3.chat`):** Searchable left sidebar (`New Chat` CTA, `Search threads`), chronological + pinned thread sections, clean active highlight, rename/delete controls, and a top-right `Temporary chat` toggle for throwaway prompts that do not pollute saved history.
- **Single-column conversation canvas (`t3.chat`):** Calm welcome prompt with starter questions on empty chats, clear visual hierarchy between user prompts and AI Markdown answers, and a rounded bottom-centered multiline composer.
- **Thread states & quiet organization (`t3.codes/docs/thread-sidebar`):** `Pinned` threads stay above `Active` / recent threads; finished or older work stays searchable without cluttering the active workspace; keyboard command palette and collapsible groups reduce noise.

Eave adapts these interaction principles directly into Eave's dark/light design tokens and lavender accent without copying external branding.

---

## 3. Redesigned Architecture

1. **Multi-thread Conversation Store (`version: 2`)**: `conversation-history.json` stores `PersistedConversationStore` (`activeThreadId`, `threads[]`), automatically migrating legacy `version: 1` files on load without data loss, scrubbing secrets atomically, keeping stable thread IDs, and keeping `"interview"` sessions isolated.
2. **Conversation Workspace (`ConversationSidebar` + `ConversationChatView`)**: Searchable collapsible sidebar with `New chat`, `Pinned`, `Today / Yesterday / Previous 7 days / Older`, inline rename, pin, delete; centered Markdown message stream with user edit-and-resend, long-response collapse, copy, `SpeakControls`, `Shorter`, `Regenerate`, `Propose career insight`, temporary-chat mode, and multiline composer with existing voice dictation.
3. **Truthful, Restrained Recovery & Live Interview Separation**:
   - Conversation workspace never renders Live Interview interrupted-session banners.
   - Interrupted Live Interview records live in Live Interview's own **Previous sessions** view with a dedicated, honest `LiveInterviewReviewView` (never inventing scores/transcripts, never auto-restarting audio).
   - Recovery dismissals persist cleanly without deleting records.
4. **Simplified Interview Prep (`home` / `configure` / `report`) + Upgraded `InterviewReportView`**:
   - Separates overview/history (`Practice sessions`, `Saved setups`, `Prep packs`) from progressive setup (`Prepare interview` with `Optional settings` collapsed) and full-width collapsible Q&A review + Actionable Improvement Plan + `Retry weak areas`.
5. **Selected Links & Deduplicated CV Warnings**:
   - Relocate `## Selected Links` URLs into the contact header `[GitHub](url) | [LinkedIn](url) | [Portfolio](url)`, preserve structured GitHub/LinkedIn/Portfolio links in `MasterIdentity.links`, and deduplicate unmapped-section warnings cleanly.
