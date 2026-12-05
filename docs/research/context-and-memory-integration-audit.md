# Eave — Context, Memory, Profile, and Prompt Integration Audit

**Audit scope:** Read-only code & architecture audit of Eave (`/home/starnex/Documents/keet`)  
**Status:** Audit complete — **zero application source files modified**

---

## Executive Summary

Eave already has a **single, consistent prompt construction path** (`buildPrompt()` in `src/main/llm/prompt.ts`) shared across all seven LLM providers, immediate main-process settings persistence (`settings.json`), operational-only diagnostics (`diagnostics.json`), and strict connection-test / benchmark isolation.

However, Eave currently behaves closer to a **stateless per-utterance responder with static background injection** than a true context-aware conversational companion:

1. **Prior AI answers are never sent back to the model (`CTX-001`, Critical):** `useStore.previousAnswers` and `useStore.answer` live purely in renderer UI state (`src/renderer/src/store.ts`). `Pipeline.history` (`src/renderer/src/lib/pipeline.ts`) records only spoken/manual `{ speaker: "you" | "them", text }` turns. Follow-ups referencing Eave's earlier answer (e.g., *"Why?"*, *"Elaborate on point 2"*, *"Make that shorter"*) cannot see what Eave previously suggested.
2. **Manual prompts are mislabeled and duplicated (`CTX-002`, High):** `Pipeline.askManual()` pushes the user's typed question into `history` as `speaker: "them"`, then calls `answer(clean)`. The prompt wraps the user's own question as `Other: <question>` inside `Conversation so far:` **and** repeats it immediately below inside `The other speaker just said: "<question>"`. Live utterances suffer the same duplication.
3. **UI privacy/scoping promise disagrees with `buildPrompt()` (`CTX-003`, High):** `SettingsPanel.tsx` (`section === "modes"`) tells users each mode only uses specific context fields (e.g., *Lecture* -> *"Additional context"*; *Meeting* -> *"Role, Additional context"*), whereas `buildPrompt()` unconditionally injects **all four** populated fields (`role`, `resume`, `jobDescription`, `extraContext`) on every request across all modes.
4. **No token budgeting, context-window awareness, or context-length error handling (`CTX-004`, High):** Up to `332,512` chars of static context + `192,000` chars of history + `32,000` chars of focus can reach providers verbatim, even though `ModelInfo.contextWindow` is already discovered for Groq, Fireworks, and Gemini. There is no rolling summarization and no dedicated context-length error category in `src/shared/feedback.ts`.
5. **No session boundary or automatic reset across meetings (`CTX-005`, High):** Stopping and starting listening does **not** clear `Pipeline.history` or `useStore` conversation state, silently leaking up to 12 turns from Meeting A into Meeting B unless the user clicks **Clear**.

---

## 1. Complete AI Request Lifecycle Trace

Every AI answer in Eave—whether triggered automatically from live speech, manually via the composer, via **Answer now** / `Ctrl+Enter`, via **Shorter** / **Regenerate**, or via Onboarding Step 3—converges on `IPC.llmStart` -> `streamAnswer()` -> `buildPrompt()`.

### Entry Paths (`ControlWindow` Renderer)

1. **Live speech utterance (`Pipeline.handleUtterance`):**
   - Audio arrives from `startMicCapture` / `startSystemCapture` + `attachUtteranceDetector` (`src/renderer/src/lib/audio.ts`) as 16 kHz mono `Float32Array` segments.
   - `transcribeUtterance()` (`src/renderer/src/lib/stt.ts`) dispatches to Local Whisper WebWorker (`whisper.worker.ts`) or Cloud STT (`IPC.sttTranscribe` -> `src/main/stt/index.ts`).
   - `Pipeline.handleUtterance()` (`src/renderer/src/lib/pipeline.ts:184-247`) sanitizes text, deduplicates identical same-speaker segments within 3.5 seconds, and calls `this.pushEntry(speaker, text)`.
   - `pushEntry()` emits `onTranscript` -> `useStore.addTranscript` (caps UI array at **200** entries) and appends `{ speaker, text }` to `Pipeline.history` (caps internal buffer at **40** entries).
   - If `speaker === "them"` and `settings.behavior.autoAnswer === true` and (`!settings.behavior.autoAnswerQuestionsOnly || looksLikeQuestion(text)` via `src/renderer/src/lib/questions.ts`), `handleUtterance` invokes `this.answer(text)`.
2. **Manual composer (`LivePanel.tsx` -> `ControlApp.triggerManual` -> `Pipeline.askManual`):**
   - Pressing `Enter` or clicking Send in `LivePanel.tsx:374-404` calls `ControlApp.triggerManual()` (`src/renderer/src/control/ControlApp.tsx:324-327`), updating `lastFocus` and calling `Pipeline.askManual(question)` (`src/renderer/src/lib/pipeline.ts:263-268`).
   - `askManual` calls `this.pushEntry("them", clean)` and `this.answer(clean)`.
3. **Answer now / `Ctrl+Enter` / Overlay Answer button (`ControlApp.triggerAnswer` / `IPC.overlayAnswerNow`):**
   - Without specific text, calls `Pipeline.answerLatest()` (`pipeline.ts:331-343`), which scans `this.history` backwards for the latest `speaker === "them"` entry and calls `this.answer(...)`.
4. **Per-turn `Answer`, `Shorter`, `Regenerate` (`LivePanel.tsx:307, 479, 489, 518`):**
   - Clicking `Answer` on any `"them"` transcript turn calls `triggerAnswer(entry.text)`.
   - Clicking `Shorter` on the latest answer calls `triggerAnswer(activeQuestionText, { shorter: true, regenerate: true })`.
   - Clicking `Regenerate` on the latest or a previous answer calls `triggerAnswer(question, { regenerate: true })`.
5. **Onboarding Step 3 sample prompt (`OnboardingModal.tsx:119-149`):**
   - `handleTrySample()` bypasses `Pipeline` and `useStore` and calls `window.keet.llm.start({ requestId, focus: samplePrompt.trim(), history: [] })` directly. Note that `streamAnswer()` still runs `buildPrompt()` with saved `settings.context`.

### IPC, Prompt Construction & Provider Execution (`Main Process`)

1. `Pipeline.answer()` (`pipeline.ts:270-329`) cancels any in-flight stream (`this.answerSeq++`, `this.cancelAnswer?.()`), builds `LlmRequest` with `history: this.history.slice(-12)`, `focus`, and optional `shorter`, notifies `onAnswerStart`, and calls `requestAnswer()` (`src/renderer/src/lib/llm.ts`).
2. `streamLlm()` passes `{ requestId, history, focus, shorter }` through preload `window.keet.llm.start` (`src/preload/index.ts`) over `IPC.llmStart`.
3. `src/main/ipc.ts:238-308` verifies trusted `["control"]` sender, enforces `MAX_CONCURRENT_LLM_STREAMS = 2`, validates payload via `validateLlmRequest()` (`src/shared/ipcValidation.ts:369-399`), and invokes `streamAnswer(getSettings(), validReq, onDelta, controller.signal)`.
4. `streamAnswer()` (`src/main/llm/index.ts:490-514`) reads active `provider` & `model`, calls `buildPrompt(settings, req)` (`src/main/llm/prompt.ts:54-108`), and executes `executeTimedStream()` (`MAX_TOKENS = 1024`, idle timeout `35s`, total timeout `120s`) targeting `streamAnthropic`, `streamGemini`, or `streamOpenAiCompatible`.
5. Diagnostics (`src/main/diagnostics.ts`) record timestamps, latency breakdown, token usage, and error categories via `sanitizeRequestMetric()` — **never prompt text, transcript text, or answer text**.
6. Tokens stream back via `IPC.llmToken` -> `useStore.appendAnswer` and finalize via `IPC.llmEnd` -> `useStore.endAnswer()`.
7. `ControlApp.tsx:214-244` reactively pushes `OverlaySyncPayload` (`lastQuestion`, `answer`, `answering`, up to **6** `previousAnswers`) through `IPC.overlaySync` -> `validateOverlaySyncPayload()` -> `OverlayWindow` (`src/renderer/src/overlay/OverlayApp.tsx`).

### End-to-End Request Lifecycle Diagram

```mermaid
flowchart TD
  Mic["Audio Mic / System Capture (audio.ts)"] -->|"16kHz PCM segment"| Stt["STT Engine (Local Whisper / Groq / OpenAI)"]
  Stt -->|"Sanitized text"| HandleUtt["Pipeline.handleUtterance (pipeline.ts)"]
  Manual["Manual Composer (LivePanel.tsx)"] -->|"triggerManual()"| AskManual["Pipeline.askManual (labeled speaker='them')"]
  Trigger["Answer Now / Regenerate / Shorter / Turn Click"] -->|"triggerAnswer()"| AnsFn["Pipeline.answer(focus, opts)"]
  HandleUtt -->|"pushEntry() -> cap 40"| AnsFn
  AskManual -->|"pushEntry('them') -> cap 40"| AnsFn

  Onboard["Onboarding Sample (OnboardingModal.tsx)"] -->|"history: []"| IpcStart["IPC.llmStart (control-only, validLlmRequest)"]
  AnsFn -->|"history.slice(-12), NO prev answers"| LlmLib["requestAnswer / streamLlm (llm.ts)"]
  LlmLib --> IpcStart

  IpcStart -->|"streamAnswer(getSettings(), req)"| BuildPrompt["buildPrompt(settings, req) (prompt.ts)"]
  SettingsDisk["settings.json (via getSettings)"] -->|"context.* + behavior.answerStyle"| BuildPrompt
  BuildPrompt -->|"{ system, user (single string) }"| ExecStream["executeTimedStream (MAX_TOKENS=1024)"]

  ExecStream --> AdaptAnthropic["Anthropic Messages API"]
  ExecStream --> AdaptGemini["Gemini generateContentStream"]
  ExecStream --> AdaptOpenAI["OpenAI / Groq / Fireworks / Ollama / Custom"]

  ExecStream -->|"Operational metrics only"| Diag["diagnostics.json (zero text stored)"]
  ExecStream -->|"IPC.llmToken / IPC.llmEnd"| Store["useStore (answer, previousAnswers[20], transcript[200])"]
  Store --> ControlUI["LivePanel.tsx (Main Window)"]
  Store -->|"ControlApp effect -> IPC.overlaySync (top 6 prevAnswers)"| OverlayUI["OverlayApp.tsx (Floating Assistant)"]
```

---

## 2. Conversation Continuity Investigation

### Answers to the 12 Continuity Questions

1. **Are AI requests sent as single-turn prompts or multi-turn message arrays?**  
   **Single-turn requests.** `buildPrompt()` (`src/main/llm/prompt.ts:94-107`) flattens conversation history into plain text (`User: ...` / `Other: ...`) inside a single `user` string. Anthropic (`llm/index.ts:144`), OpenAI-compatible adapters (`llm/index.ts:216`), and Gemini (`llm/index.ts:180`) all receive **one user message** alongside system instructions.

2. **Are prior user questions / turns sent in follow-up requests?**  
   **Partially.** Only items inside `Pipeline.history` (`src/renderer/src/lib/pipeline.ts:67`) are sent, sliced to the most recent **12 turns** (`pipeline.ts:276` and `prompt.ts:95`). Turns are stored as `{ speaker: "you" | "them", text }`.

3. **Are prior AI answers sent back to the model in follow-up requests?**  
   **No.** `useStore.answer` and `useStore.previousAnswers` (up to 20 entries, `src/renderer/src/store.ts:66, 142`) exist purely for UI rendering and overlay mirroring. Neither `Pipeline`, `LlmRequest`, `validateLlmRequest()`, nor `buildPrompt()` accepts or transmits previous assistant responses.

4. **Are live transcript utterances included in context?**  
   **Yes, within a 12-turn window.** Every live finalized segment from microphone (`"you"`) or call/system audio (`"them"`) is pushed to `Pipeline.history` (`pipeline.ts:258`) and rendered in `user` as `User: <text>` or `Other: <text>` (`prompt.ts:96`). Anything older than 12 turns is omitted from the request; anything older than 40 turns is evicted from `Pipeline.history`.

5. **Are manually typed questions merged into conversation history?**  
   **Yes, but with two defects:** `Pipeline.askManual()` (`pipeline.ts:263-268`) pushes the typed question into `this.history` as `speaker: "them"` (mislabeling the Eave user as the other speaker / interviewer!) and then immediately calls `this.answer(clean)`, which includes `this.history.slice(-12)` in `req.history` — causing the typed question to appear **both** as the last `Other:` line of `Conversation so far:` and inside `The other speaker just said: "<clean>"`.

6. **How well do follow-ups like `"Why?"`, `"What about the second option?"`, or `"Can you elaborate?"` work?**  
   - Follow-ups referencing **what the other speaker recently said** within the last 12 turns work reasonably well because the speaker's verbatim words remain in `Conversation so far:`.
   - Follow-ups referencing **what Eave just answered** (`"What about option 2?"`, `"Why?"` after Eave's bullet list, `"Elaborate on what you suggested"`) **fail or force the model to guess**, because the model has zero visibility into its previous answer (unless the user read parts of it aloud into the mic and got transcribed as `User:`).
   - Follow-ups referencing discussion from **>12 turns earlier** fail because Eave drops older turns with no summary.

7. **Do the main window and floating overlay share the same conversation state?**  
   **Yes, asymmetrically.** `ControlApp` owns the sole `Pipeline` instance and `useStore`. `OverlayApp` receives mirrored read-only snapshots via `IPC.overlaySync` (`lastQuestion`, `answer`, up to **6** `previousAnswers`). Clicking `Answer now` in the overlay emits `IPC.overlayAnswerNow` -> `ControlApp` (`ControlApp.tsx:206`), triggering `Pipeline.answerLatest()` in the shared session.

8. **What happens when the user clicks `Regenerate`?**  
   - `LivePanel.tsx:489` / `518` calls `onAnswerText(question)` -> `ControlApp.triggerAnswer(text, { regenerate: true })` -> `Pipeline.answer(text, { regenerate: true })`.
   - `buildPrompt()` has **no regeneration awareness** and sees **no previous answer**; it sends the exact same prompt framing plus whatever `this.history.slice(-12)` happens to be **right now** (meaning regenerating an older answer from `Previous answers` sends turns spoken *after* that question was originally asked!).
   - Additionally, `ControlApp.tsx:180-186` drops `meta.regenerate`, and `useStore.startAnswer()` (`store.ts:130-143`) archives the discarded answer into `previousAnswers` before starting the regenerated response.

9. **What happens when the user clicks `Shorter`?**  
   - `LivePanel.tsx:479` passes `{ shorter: true, regenerate: true }`.
   - `buildPrompt()` (`prompt.ts:73-75`) replaces `styleGuidance()` with a 30-second brevity instruction, but **does not pass the existing answer to condense**. The model generates a brand-new short response from scratch (and again `startAnswer()` archives the longer answer into `previousAnswers`).

10. **What happens when the user stops and restarts listening?**  
    - `Pipeline.stop()` (`pipeline.ts:153-182`) and `Pipeline.start()` (`pipeline.ts:93-151`) **do not clear** `this.history`, `this.lastUtterance`, `useStore.transcript`, `useStore.answer`, `useStore.previousAnswers`, or `lastFocus`. Stopping after Meeting A and clicking **Start listening** for Meeting B silently leaks Meeting A's last 12 turns into Meeting B's prompts.

11. **What happens when the user switches AI provider, model, or mode mid-conversation?**  
    - In-memory `Pipeline.history` and `useStore` stay intact.
    - Because `IPC.llmStart` reads fresh `getSettings()` (`src/main/ipc.ts:276`), switching provider, model, `answerStyle`, or `persona` takes effect immediately on the very next request with identical prompt construction.

12. **What happens when the user clicks `Clear` or restarts Eave?**  
    - Clicking **Clear** (`ControlApp.tsx:316-322` — button in header) calls `pipelineRef.current?.reset()` and `clearConversation()`. This empties `Pipeline.history`, `lastUtterance`, `transcript`, `answer`, `previousAnswers`, and `lastFocus` cleanly while preserving `settings.context`.
    - Restarting Eave discards **all** conversation history, transcripts, and answers because none are persisted to disk; only `settings.json` and `diagnostics.json` survive restart.

### Local UI State vs Provider-Transmitted Data

| Data Item | Where Stored | Cap / Lifetime | Sent to LLM Provider? | Sent to Overlay? |
|---|---|---|---|---|
| `Pipeline.history` (`speaker: "you" \| "them"`) | RAM (`pipeline.ts:67`) | 40 turns / app session | **Last 12 turns only** | No |
| `useStore.transcript` | RAM (`store.ts:56`) | 200 turns / app session | Only the subset inside `history.slice(-12)` | No |
| `useStore.answer` (latest AI response) | RAM (`store.ts:58`) | Overwritten on next question / Clear | **No** | Yes (`OverlaySyncPayload.answer`) |
| `useStore.previousAnswers` | RAM (`store.ts:66`) | 20 entries / app session | **No** | Top 6 items only |
| `settings.context.*` (role, resume, JD, extra, persona, custom prompt) | Disk (`settings.json` + `.bak`) | Persistent until edited/cleared | **Yes** (role/resume/JD/extra on every request; `customSystemPrompt` only when `persona === "custom"`) | Sent via `RendererSettings` IPC, **not rendered** |
| `settings.behavior.answerStyle` | Disk (`settings.json`) | Persistent | **Yes** (except when `req.shorter` overrides) | Not rendered |
| `diagnostics.json` | Disk (`diagnostics.json`) | 100 requests, 15 benchmarks | Never | No (Main + Control only) |

---

## 3. Complete Context Settings Audit

Every configurable context and assistant-behavior field lives under `settings.context` and `settings.behavior` (`src/shared/types.ts:68-84`, `src/main/settings.ts:55-67`, `src/shared/ipcValidation.ts:184-229`).

| Field | UI Control & Location | Default & IPC Bounds | Persisted & IPC Path | Prompt Integration (`prompt.ts`) | Provider Diff? | Effect Timing |
|---|---|---|---|---|---|---|
| `context.persona` | Mode cards in `SettingsPanel.tsx` (`modes` L908 & `context` L998) + top-bar switcher in `ControlApp.tsx` | `"interview"`; enum of 6 | `settings.json`; `IPC.settingsSet` | Selects `MODE_SPECS[persona]` (`role`, `format`, `closing`) | None | Immediate next request |
| `context.customSystemPrompt` | `DebouncedTextArea` in `SettingsPanel.tsx:1053-1068` (visible **only** when `persona === "custom"`) | `""`; max `32,000` chars | `settings.json`; `IPC.settingsSet` | Replaces `spec.role` and omits `spec.format` **only when `persona === "custom"` & non-empty**; silently ignored otherwise | None | 400ms debounce / `onBlur`, then immediate |
| `context.role` | `DebouncedInput` (`SettingsPanel.tsx:1093-1099`) | `""`; max `512` chars | `settings.json`; `IPC.settingsSet` | Always appended as `The user's role / target role: ...` if non-empty | None | `onBlur` (`DebouncedInput`), then immediate |
| `context.resume` | `DebouncedTextArea` (`SettingsPanel.tsx:1100-1106`) | `""`; max `100,000` chars | `settings.json`; `IPC.settingsSet` | Always appended verbatim as `The user's background / resume...` if non-empty | None | 400ms debounce / `onBlur`, then immediate |
| `context.jobDescription` | `DebouncedTextArea` (`SettingsPanel.tsx:1108-1114`) | `""`; max `100,000` chars | `settings.json`; `IPC.settingsSet` | Always appended verbatim as `Conversation / role context:...` if non-empty | None | 400ms debounce / `onBlur`, then immediate |
| `context.extraContext` | `DebouncedTextArea` (`SettingsPanel.tsx:1116-1122`) | `""`; max `100,000` chars | `settings.json`; `IPC.settingsSet` | Always appended verbatim as `Additional context:...` if non-empty | None | 400ms debounce / `onBlur`, then immediate |
| `behavior.answerStyle` | `Select` in `SettingsPanel.tsx:953-968` | `"concise"`; `"concise" \| "detailed"` | `settings.json`; `IPC.settingsSet` | Maps to `styleGuidance()` (overridden only when `req.shorter` is true) | None | Immediate next request |
| `behavior.autoAnswer` | `ToggleRow` in `SettingsPanel.tsx:970-975` | `true`; boolean | `settings.json`; `IPC.settingsSet` | Renderer-only (`Pipeline.handleUtterance:244`); controls auto-triggering | N/A | Immediate |
| `behavior.autoAnswerQuestionsOnly` | `ToggleRow` in `SettingsPanel.tsx:976-981` | `true`; boolean | `settings.json`; `IPC.settingsSet` | Renderer-only (`looksLikeQuestion(text)` in `pipeline.ts:245`) | N/A | Immediate |

### Verified Context Integration Discrepancies

1. **UI vs Code Mismatch on Mode-Scoped Context (`SettingsPanel.tsx:871-905` vs `prompt.ts:79-92`):**  
   The **Conversation modes** screen explicitly tells the user:
   - *Interview* -> `Uses: Role, Resume / CV, Job description, Additional context`
   - *Meeting* -> `Uses: Role, Additional context`
   - *Sales* -> `Uses: Role, Additional context`
   - *Coding* -> `Uses: Role, Resume / CV, Job description`
   - *Lecture* -> `Uses: Additional context`
   - *Custom* -> `Uses: Custom instructions + all saved context fields`
   
   **Actual runtime behavior:** `buildPrompt()` (`src/main/llm/prompt.ts:79-92`) checks **only** `.trim()` on each of `role`, `resume`, `jobDescription`, and `extraContext`—with **zero filtering by `context.persona`**. A resume or job description saved during an interview is still transmitted on every *Lecture*, *Sales*, *Meeting*, and *Coding* request.
2. **Clear context (`SettingsPanel.tsx:275-288`):** Clears `role`, `resume`, `jobDescription`, and `extraContext`, intentionally preserving `persona` and `customSystemPrompt`.
3. **Custom prompt hidden/ignored outside `custom` mode:** Setting `customSystemPrompt` only affects prompts while `persona === "custom"`. Switching to another mode hides the textarea and stops sending `customSystemPrompt`, though it remains saved in `settings.json`.
4. **Onboarding sample includes saved context (`OnboardingModal.tsx:138-142`):** Clicking **Ask** in Onboarding Step 3 calls `IPC.llmStart`, which runs `buildPrompt()` with any already-saved `settings.context`.
5. **Minor React debounce quirk (`SettingsPanel.tsx:1394-1398`):** `DebouncedTextArea` puts `onCommit` in its `useEffect` dependency array while callers pass inline arrow functions, resetting the 400ms timer if parent state re-renders during typing (`onBlur` still commits reliably). Meanwhile `DebouncedInput` (`role`, L1364-1375) commits **only on blur** (`onBlur`), not on debounce timer.

---

## 4. Complete Profile Settings Audit

1. **What exists:** Eave does **not** have a dedicated `ProfileSettings` schema or user profile module. The sidebar section labeled **Context & profile** (`SettingsPanel.tsx:93, 988`) edits only `settings.context` (`role`, `resume`, `jobDescription`, `extraContext`, `persona`, `customSystemPrompt`).
2. **Where saved & how used:** Saved persistently in `<userData>/settings.json` (+ `.bak`), read fresh by `getSettings()` inside `IPC.llmStart` (`src/main/ipc.ts:276`), formatted into `system` by `buildPrompt()`, and delivered identically to all 7 providers on every live, manual, and onboarding sample request (never on connection tests or benchmarks).
3. **What is missing (creating friction and ambiguity):**
   - **No separation between persistent identity and ephemeral meeting context:** `jobDescription` ("Job description or meeting agenda") and `extraContext` ("Additional notes") mix permanent personal background (`resume`, `role`) with one-off meeting details (counterparty, current call goal, agenda). Users must remember to overwrite or clear context between meetings, or leak old context.
   - **No dedicated user profile fields:** No user name/pronunciation, spoken tone/voice persona beyond `concise`/`detailed`, language/spelling preference, or persistent "always follow" personal instructions independent of switching `persona`.
   - **No reusable profiles/presets:** Users who switch contexts (e.g., *Backend Interview*, *Client Discovery Call*, *University Lecture*) must re-paste context manually.

---

## 5. Prompt Builder (`buildPrompt()`) Deep Inspection

`src/main/llm/prompt.ts:54-108` is the **sole prompt builder** in the codebase. Adapters in `src/main/llm/index.ts` perform zero prompt rewriting beyond placing `(system, user)` into each SDK's native payload shape.

### Exact Redacted Prompt Structure

```text
=== SYSTEM PROMPT (systemParts.join("\n\n")) ===
[1] <persona === "custom" && customSystemPrompt.trim() ? customSystemPrompt.trim() : MODE_SPECS[persona].role>

[2] <MODE_SPECS[persona].format>   (OMITTED iff persona === "custom" AND customSystemPrompt.trim() != "")

[3] <req.shorter
      ? "Make this response notably shorter and punchier than usual: at most 2–3 tight sentences or 3 concise bullets the user can say in under 30 seconds. Lead with the direct point."
      : styleGuidance(behavior.answerStyle)>

[4] "Output only what the user needs — no filler like 'Sure!' or 'Here is a response'. Never mention that you are an AI or transcribing audio. Use clean Markdown."

[5] (if role.trim())           "The user's role / target role: <role>"
[6] (if resume.trim())         "The user's background / resume (use for specific, grounded examples):\n<resume>"
[7] (if jobDescription.trim()) "Conversation / role context:\n<jobDescription>"
[8] (if extraContext.trim())   "Additional context:\n<extraContext>"

=== USER MESSAGE ([...].filter(Boolean).join("\n")) ===
[1] (if req.history.length > 0)
    "Conversation so far:\n" + req.history.slice(-12).map(t => `${t.speaker === "you" ? "User" : "Other"}: ${t.text}`).join("\n")

[2] "\nThe other speaker just said:\n\"<req.focus>\""

[3] "\n<MODE_SPECS[persona].closing>"
```

### Structural Defects, Conflicts & Gaps

1. **Duplicate `req.focus` in every live auto-answer and manual question:**  
   - `handleUtterance` (`pipeline.ts:241-245`) calls `pushEntry("them", text)` **before** `answer(text)`.
   - `askManual` (`pipeline.ts:266-267`) calls `pushEntry("them", clean)` **before** `answer(clean)`.
   - Consequently, the exact same string appears as the final line (`Other: <text>`) of `Conversation so far:` **and** immediately below in `The other speaker just said: "<text>"`.
2. **Manual questions framed as third-party speech (`askManual`):**  
   Typing `"Compare SQL vs NoSQL for this scenario"` sends `Other: Compare SQL vs NoSQL...` followed by `The other speaker just said: "Compare SQL vs NoSQL..."`. In *Interview* or *Sales* mode, the LLM is instructed that `"The other speaker is the interviewer"` and `"Draft what the user should SAY next, in the first person"`, which can clash with direct meta-questions to Eave.
3. **Complete omission of assistant responses:**  
   No `Assistant:` lines in flattened text and no native `{ role: "assistant" }` turns.
4. **Custom mode instruction conflict & framing leakage:**  
   Even when a user writes explicit instructions in `customSystemPrompt` (e.g., *"Reply in JSON"* or *"You are my coding reviewer"*), `buildPrompt()` still appends `"Output only what the user needs... Never mention that you are an AI or transcribing audio. Use clean Markdown."` + `styleGuidance()` in `system`, and wraps every prompt in `The other speaker just said:` + `"Draft the response now."` in `user`.
5. **Global `MAX_TOKENS = 1024` (`src/main/llm/index.ts:47`):**  
   Static cap across all modes, models, and both `concise` and `detailed` styles.

---

## 6. Context Limits & Token Management

### Answers to the 8 Token & Limit Questions

1. **What happens as context grows large (long resume + JD + long utterances)?**  
   Every character is concatenated verbatim into `{ system, user }` and dispatched over the network with **no size check, warning, or budget**. Based on `sanitizeSettingsPatch()` (`src/shared/ipcValidation.ts:189-198`) and `validateLlmRequest()` (`ipcValidation.ts:380-388`):
   - `role` (`512`) + `resume` (`100,000`) + `jobDescription` (`100,000`) + `extraContext` (`100,000`) + `customSystemPrompt` (`32,000`) = **`332,512` chars** max static context.
   - `req.history.slice(-12)` × `16,000` chars = **`192,000` chars** max history.
   - `req.focus` = **`32,000` chars** max.
   - Combined worst-case accepted payload: **`~556,512` chars (~139k tokens)** per single request.
2. **How are older turns or sections truncated?**  
   Only conversation history is bounded, strictly by **message count**: `Pipeline.history` drops turns beyond the newest **40** (`pipeline.ts:259`), and both `Pipeline.answer` (`pipeline.ts:276`) and `buildPrompt` (`prompt.ts:95`) slice to the newest **12** turns. Static `context` fields are **never** truncated or compacted.
3. **Can profile, resume, or instructions get silently truncated or pushed out?**  
   Eave itself never drops `role`, `resume`, `jobDescription`, or `extraContext`. However, downstream runtimes with small context windows (notably **Ollama**'s common 2K–8K default `num_ctx`, or small-window custom endpoints) may silently shift/drop earlier tokens—which happen to be the **system prompt, mode instructions, and resume** at the top of `system` (`Needs runtime verification`).
4. **Is there any summarization or rolling memory?**  
   **No.** Turns older than 12 vanish completely.
5. **Is there pre-flight token estimation?**  
   **No.** Token counts (`inputTokens`, `outputTokens`) are only read post-response from provider stream usage events (`llm/index.ts:154, 193, 234`).
6. **Are model context windows (`contextWindow`) consulted?**  
   **No.** `ModelInfo.contextWindow` (`src/shared/types.ts:249`) is already populated from Groq, Fireworks, and Gemini model discovery (`src/main/llm/providerService.ts`) and rendered in `AiProvidersPanel.tsx`, but `buildPrompt()` and `streamAnswer()` ignore it.
7. **How are context-length / payload-too-large errors handled?**  
   `classifyProviderError()` and `formatProviderError()` (`src/shared/feedback.ts:108-152, 277-426`) handle `missing-config`, `timeout`, `auth`, `invalid-model` (404), `rate-limit` (429), `network`, `server` (5xx), and fallback `"unknown"`. There is **no match** for `context_length_exceeded`, `maximum context length`, `413 Payload Too Large`, or prompt-too-long errors—so users see an unhelpful generic failure (`"<Provider> request failed"`), or `"Rate limit reached"` when hitting TPM quotas.
8. **Does `MAX_TOKENS = 1024` create output truncation risk?**  
   Likely yes for `answerStyle === "detailed"`, complex `coding` answers with explanations + code + complexity, or reasoning models whose output cap includes hidden chain-of-thought tokens (`Needs runtime verification`).

---

## 7. Memory, Session Isolation & Persistence

| Memory Scope | Current Implementation | Storage & Retention | Isolation & Staleness Risks |
|---|---|---|---|
| **1. Short-term conversation memory** | `Pipeline.history` (`speaker: "you" \| "them"`, cap 40, sent last 12) + `useStore.transcript` (cap 200) | RAM only; lost on restart; reset only via **Clear** | Assistant replies absent; turns >12 lost without trace; manual prompts mixed in as `"them"` |
| **2. Meeting / session memory** | None (flat app-lifetime arrays in `Pipeline` & `useStore`; `Pipeline.sessionId` only cancels stale async audio/STT callbacks) | RAM only; no session ID, title, start time, or session notes | **Session bleed:** Stopping Meeting A and starting Meeting B reuses Meeting A's `history` (up to 12 turns) and `previousAnswers` in the next prompt and UI |
| **3. Persistent user profile** | Conflated into `settings.context` (`role`, `resume`, etc.) | Disk (`settings.json` + `.bak`) indefinitely | No user-global tone/name/cross-mode instructions; stale resume leaks into non-interview modes |
| **4. Persistent custom context** | `settings.context.customSystemPrompt`, `jobDescription`, `extraContext` | Disk (`settings.json` + `.bak`) indefinitely | Old meeting agenda or job description persists silently across days/weeks unless manually cleared; `customSystemPrompt` inert outside `custom` mode |
| **5. Rolling summaries** | **Missing** | N/A | Long interviews/meetings lose early framing (e.g., speaker introductions, architectural constraints stated at start of call) after 12 turns |
| **6. Cross-session memory** | **Missing** (no session archive or cross-meeting recall) | Only `settings.json` and operational `diagnostics.json` persist | Acceptable for privacy by default, but users wanting session notes/export or continuity across multi-part calls have no opt-in mechanism |

---

## 8. Cross-Provider Context Consistency

Inspected in `src/main/llm/index.ts` and `src/main/llm/providerService.ts`:

| Provider | System Prompt Mapping | User / History Mapping | Output Cap | Usage Telemetry | Streaming / Non-Streaming | Live Runtime Caveats |
|---|---|---|---|---|---|---|
| `anthropic` | Top-level `system: system \|\| undefined` (`L143`) | Single `messages: [{ role: "user", content: user }]` (`L144`) | `max_tokens: 1024` | `message_start` + `message_delta` | Answer: stream only; Test: non-stream (`max_tokens: 8`) | `Needs runtime verification` |
| `gemini` | `config.systemInstruction` (`L182`) | Single `contents: user` string (`L180`) | `maxOutputTokens: 1024` | `chunk.usageMetadata` | Answer: stream only; Test: non-stream (`maxOutputTokens: 8`) | Reasoning/thinking tokens on 2.5 models may share output budget (`Needs runtime verification`) |
| `openai` | `{ role: "system", content: system }` (`L215`) | Single `{ role: "user", content: user }` (`L216`) | `max_tokens: 1024` | `stream_options: { include_usage: true }` | Answer: stream only; Test: non-stream | Reasoning models (`o4-mini`) support/cap nuances (`Needs runtime verification`) |
| `groq` | OpenAI-compatible `role: "system"` (`L215`) | Single `role: "user"` (`L216`) | `max_tokens: 1024` | `stream_options: { include_usage: true }` | Answer: stream only; Test: non-stream | Free/dev tier TPM limits make huge static context vulnerable to 413/429 (`Needs runtime verification`) |
| `fireworks` | OpenAI-compatible `role: "system"` (`L215`) | Single `role: "user"` (`L216`) | `max_tokens: 1024` | `stream_options: { include_usage: true }` | Answer: stream only; Test: non-stream | Model context windows vary by open-weight checkpoint (`Needs runtime verification`) |
| `ollama` | OpenAI-compatible `role: "system"` (`L215`) | Single `role: "user"` (`L216`) | `max_tokens: 1024` | `stream_options: { include_usage: true }` | Answer: stream only; Test: non-stream | Ollama defaults often cap `num_ctx` (e.g. 2048/4096/8192) unless overridden, risking silent system-prompt truncation (`Needs runtime verification`) |
| `openai-compatible` | OpenAI-compatible `role: "system"` (`L215`) | Single `role: "user"` (`L216`) | `max_tokens: 1024` | `stream_options` omitted (`L218`) | Answer: stream only; Test: non-stream | Custom proxies/models vary widely in `system` role compliance & context window (`Needs runtime verification`) |

### Isolation Verification
- **`testLlmConnection` (`llm/index.ts:60-109, 517-526`):** Sends only `"Reply with OK."` with `max_tokens: 8` (`maxOutputTokens: 8`) and zero system prompt, zero `settings.context`, zero transcript, and zero history. Routing to `overrideProvider`/`overrideModel` is cleanly isolated.
- **`runProviderBenchmark` (`llm/index.ts:547-623`):** Sends a fixed system prompt (`"You are a concise technical assistant..."`) and `BENCHMARK_CONTROLLED_PROMPT` (`MAX_OUTPUT_TOKENS = 160`) — zero `settings.context`, transcript, or history leakage.

---

## 9. Privacy & Security Implications

1. **Local-only vs Transmitted Data:**
   - **Never leaves main process:** Raw API keys (stored via OS `safeStorage` `encryptedApiKeys`, falling back to `apiKeys` in `settings.json` only when OS keyring is unavailable; renderer receives masked `••••1234` hints only).
   - **Never transmitted to LLMs by Eave:** `diagnostics.json` metrics (`sanitizeRequestMetric()` strictly whitelists numeric latencies, counts, status, and error category), transcript items beyond the last 12 turns, `useStore.answer`, and `useStore.previousAnswers`.
   - **Transmitted to active LLM provider:** Built `system` (including all populated `settings.context.*` fields + persona prompt) + `user` (`history.slice(-12)` + `focus`). Note: selecting `ollama` keeps LLM inference local; selecting `local-whisper` keeps STT audio local, whereas `groq` / `openai` STT uploads 16 kHz WAV utterances to those endpoints.
2. **Stage 1 & Stage 2 Security Hygiene Preserved:**
   - Overlay IPC privilege separation (`IPC-011`, `src/main/ipc.ts:120-141`) strips every section except `{ opacity, clickThrough, fontSize }` when `overlayWindow` calls `IPC.settingsSet`, and `IPC.llmStart`, `IPC.settingsSetApiKey`, `IPC.sttTranscribe` require `["control"]` sender.
   - `redactSecrets()` and `sanitizeErrorText()` strip secrets and stack traces before errors hit UI or diagnostics.
3. **Two Concrete Privacy Findings from This Audit:**
   - **Unannounced Context Transmission (`CTX-003`):** Because `Conversation modes` UI tells users *Lecture* only uses *Additional context* and *Meeting*/*Sales* do not use *Resume / CV* or *Job description*, transmitting Resume and Job Description on *Lecture* or *Sales* calls surprises privacy-conscious users.
   - **Over-broad Settings Broadcast to `overlayWindow` (`CTX-011`):** `broadcast()` (`src/main/settings.ts:218-225`) and `IPC.settingsGet` (`src/main/ipc.ts:111-114`) send full `RendererSettings` (including `context.resume`, `jobDescription`, `extraContext`) to `overlayWindow`, even though `OverlayApp.tsx` only uses `appearance.theme` and `overlay.{opacity,fontSize,clickThrough}`. Scoping the overlay's settings payload strengthens renderer compromise isolation.
4. **Constraints for Future Context/Memory Features:**
   - Must keep all Stage 1/2 privacy protections intact (capture protection, panic hide, overlay isolation).
   - No background/automatic cloud persistence, analytics, or silent cross-session memory; any saved session notes or summaries must be RAM-only or explicitly opt-in with 1-click deletion and zero logging in `diagnostics.json`.

---

## 10. Prioritised Findings Table

| ID | Severity | Classification | Files & Functions | Evidence | Consequence | Recommendation | Dependencies / Risks |
|---|---|---|---|---|---|---|---|
| **CTX-001** | **Critical** | `Missing` / `Disconnected` | `src/shared/types.ts` (`LlmRequest`); `src/renderer/src/store.ts`; `src/renderer/src/lib/pipeline.ts` (`answer`); `src/main/llm/prompt.ts` (`buildPrompt`) | `LlmRequest` has only `{ requestId, history: {speaker,text}[], focus, shorter }`. `useStore.answer` & `previousAnswers` are never passed to `Pipeline` or `buildPrompt()`. | Follow-ups like *"Why?"*, *"Elaborate on point 2"*, or *"What about the second option?"* fail or hallucinate because Eave cannot see what it just answered. | Include recent question–answer pairs (or assistant turns) in request history with strict budget bounds. | Requires careful formatting/role mapping so assistant turns don't bloat small-context prompts. |
| **CTX-002** | **High** | `Partially integrated` | `src/renderer/src/lib/pipeline.ts` (`handleUtterance:241-246`, `askManual:263-268`); `src/main/llm/prompt.ts` (`buildPrompt:94-105`) | `askManual()` calls `pushEntry("them", clean)` then `answer(clean)`; `handleUtterance()` calls `pushEntry(speaker, text)` then `answer(text)`. | Typed questions are mislabeled `Other:` / `"The other speaker just said"`, AND the current turn is duplicated back-to-back in `user`. | Introduce explicit request intent (`"live-utterance" \| "manual-question" \| "refinement"`) and exclude the active `focus` turn from `Conversation so far:`. | Update `validateLlmRequest` and `LivePanel` / `ControlApp` callbacks cleanly; verify `answerLatest()` logic. |
| **CTX-003** | **High** | `Partially integrated` | `src/renderer/src/control/SettingsPanel.tsx` (`modes:871-905`); `src/main/llm/prompt.ts` (`buildPrompt:79-92`) | `SettingsPanel` documents per-mode field usage (`lecture` -> `Additional context`, etc.), but `buildPrompt()` injects all 4 non-empty `context` fields unconditionally. | Wastes context tokens and transmits sensitive Resume/JD data during modes where the UI implies they are unused. | Either enforce mode-scoped context filtering in `buildPrompt()` matching UI metadata, or add explicit per-field toggles / session scoping. | Changing inclusion rules needs clear UI indicators so users aren't surprised if a field is omitted. |
| **CTX-004** | **High** | `Missing` | `src/main/llm/prompt.ts`; `src/main/llm/index.ts`; `src/shared/providers.ts` (`ModelInfo.contextWindow`); `src/shared/feedback.ts` (`classifyProviderError`, `formatProviderError`) | Up to ~556k chars allowed via IPC (`ipcValidation.ts`); `history.slice(-12)` is the only limit; `ModelInfo.contextWindow` unused; no `context-length` error category. | Large resumes/JDs + verbose speech silently blow budgets, risk Ollama system-prompt eviction, or show unhelpful generic/rate-limit errors. | Build a deterministic char-based Context Budget Manager using `ModelInfo.contextWindow` (with safe fallback) + add `context-length` error handling in `feedback.ts`. | Conservative char-to-token ratio (~3.5–4 chars/tok) avoids heavy tokenizer libs on modest hardware. |
| **CTX-005** | **High** | `Partially integrated` | `src/renderer/src/lib/pipeline.ts` (`start`, `stop`, `reset`); `src/renderer/src/control/ControlApp.tsx` (`start`, `stop`, `clearConversation`) | `Pipeline.start()` / `stop()` never clear `history`, `lastUtterance`, `lastFocus`, `transcript`, `answer`, or `previousAnswers`. | Stopping Meeting A and starting Meeting B leaks up to 12 stale turns from Meeting A into Meeting B's AI prompts. | Add a distinct `Session` lifecycle (`id`, `startedAt`, `notes`) and offer/perform clean session boundary handling on new listening sessions. | Avoid wiping `transcript` unexpectedly if a user briefly toggles Stop/Start mid-meeting (e.g., audio reconnect) — detect gap or offer explicit "New meeting". |
| **CTX-006** | **Medium** | `Partially integrated` | `src/shared/types.ts` (`ContextSettings`); `src/main/settings.ts`; `src/renderer/src/control/SettingsPanel.tsx:986-1126` | Persistent user identity/preferences and ephemeral meeting notes/agenda are merged into 4 global fields; no name, global voice/style rules, or reusable presets. | Users must edit/wipe `settings.json` between different calls or interviews; global preferences can't follow across modes. | Split persistent **User Profile** (global across sessions) from **Session Context** (ephemeral per-meeting agenda/notes/counterparty). | Keep `settings.json` migration backward-compatible with existing `context.*` fields. |
| **CTX-007** | **Medium** | `Partially integrated` | `src/main/llm/prompt.ts:65-77, 99-103`; `src/renderer/src/control/SettingsPanel.tsx:1053-1068` | `customSystemPrompt` ignored whenever `persona !== "custom"`; Custom mode still injects `styleGuidance()`, anti-AI clause, and `"The other speaker just said:"` wrapper. | Persistent personal instructions vanish when switching modes, and Custom prompts can be overridden by hardcoded interview/conversational framing. | Add separate persistent **Global Instructions** vs **Custom Mode System Prompt**, and use neutral user framing in `custom` mode. | Ensure `validateCustomPrompt` & UI hints accurately explain precedence. |
| **CTX-008** | **Medium** | `Partially integrated` | `src/renderer/src/control/LivePanel.tsx:479, 489, 518`; `ControlApp.tsx:180-186`; `src/renderer/src/store.ts:128-156`; `src/main/llm/prompt.ts` | `Shorter` / `Regenerate` don't transmit the prior answer; `ControlApp.onAnswerStart` drops `meta.regenerate`, causing `useStore.startAnswer` to archive the discarded answer into `previousAnswers`. | `Shorter` rewrites from scratch instead of condensing the existing answer; regenerating an earlier question uses post-question transcript turns and duplicates entries in `previousAnswers`. | Pass `priorAnswer` for `shorter`/`refine` requests, respect `regenerate` in `startAnswer()` (or group versions), and optionally attach historical turn index for earlier-turn regeneration. | Minimal IPC expansion (`priorAnswer` bounded in `validateLlmRequest`). |
| **CTX-009** | **Medium** | `Partially integrated` | `src/main/llm/prompt.ts:94-106`; `src/main/llm/index.ts:127-242` | Adapter interfaces take single `(system, user)` strings; turns are flattened into plain text inside one `user` message. | Misses native chat-model conversational attention over alternating `user` / `assistant` turns once assistant replies are included. | Refactor `buildPrompt()` -> `{ system, messages: LlmMessage[] }` and map multi-turn arrays cleanly to Anthropic, Gemini `contents[]`, and OpenAI-compatible `messages[]`. | Verify single-turn fallback/normalization for any strict OpenAI-compatible proxy requiring alternating roles. |
| **CTX-010** | **Low** | `Partially integrated` | `src/main/llm/index.ts:47, 508` | `MAX_TOKENS = 1024` hardcoded for every mode, style, and model. | Can cut off `detailed` answers, multi-file/complete `coding` solutions, or reasoning models consuming output tokens on thinking. | Compute `maxTokens` adaptively by `answerStyle` + `persona` + model `contextWindow` headroom (e.g., 768–1024 concise, 2048–3072 detailed/coding). | Respect provider/model ceilings when known. |
| **CTX-011** | **Low** | `Partially integrated` | `src/main/settings.ts:218-225`; `src/main/ipc.ts:111-114` | `toRendererSettings()` & `broadcast()` send `context.resume`, `jobDescription`, `extraContext` to `overlayWindow`, which never displays them. | Unnecessary in-memory exposure of private resume/meeting context to the lightweight overlay renderer. | Scope `IPC.settingsGet` and `broadcast()` for `overlayWindow` to visual/overlay/appearance subset (plus safe non-sensitive status flags). | Confirm `OverlayApp` only needs `appearance.theme`, `overlay.*`, and active mode label (already in `OverlaySyncPayload`). |
| **CTX-012** | **Low** | `Partially integrated` | `src/renderer/src/control/SettingsPanel.tsx:1093-1123, 1340-1411` | `DebouncedInput` only commits on blur; `DebouncedTextArea` resets 400ms timer whenever inline `onCommit` prop identity changes across re-renders. | Brief delay or missed save if app closes while focused without blur (though `onBlur` catches normal tab/click away). | Stabilize `onCommit` refs inside `DebouncedTextArea` and flush pending changes on unmount/window close. | Low risk; keep existing `SettingsPanel` styling intact. |
| **CTX-013** | **Info** | `Working` | `src/main/llm/prompt.ts`; `src/main/llm/index.ts`; `src/main/settings.ts`; `src/main/diagnostics.ts` | Unified `buildPrompt()`, fresh `getSettings()` per request, clean `diagnostics.json` whitelisting, and 100% isolated `testLlmConnection` / `runProviderBenchmark`. | Reliable cross-provider parity today with zero credential/prompt leakage in telemetry or provider tests. | Preserve these invariants across all future context/memory phases. | None. |
| **CTX-014** | **Medium** | `Needs runtime verification` | `src/main/llm/index.ts`; all 7 provider APIs | Untested live execution of large prompts across Ollama default `num_ctx`, Groq/Fireworks payload/TPM caps, Gemini thinking token allocation, and arbitrary custom endpoints. | Real-world provider limits and role-alternation tolerances may differ from API assumptions. | Add live integration smoke checks / manual QA matrix across providers once budgeter & multi-turn builder are implemented. | Requires live API keys / local Ollama instance. |

---

## 11. Recommended Layered Context Architecture

To make Eave genuinely context-aware while remaining lightweight and predictable on modest hardware (Intel i5-7200U / 7 GB RAM), context should be separated into **five explicit layers** with strict priority and token-budget allocation:

```mermaid
flowchart LR
  subgraph Current["Current Architecture (Flat)"]
    C1["settings.context.* (always all 4 fields)"] --> C3["buildPrompt()"]
    C2["Pipeline.history.slice(-12) (no assistant answers, duplicated focus)"] --> C3
    C3 --> C4["Single system + single user string (no budget check)"]
  end

  subgraph Target["Recommended Layered Architecture"]
    L1["Layer A: Persistent Profile (Name, Bio/Resume, Role, Default Voice)"] --> Budget["Context Budget Manager (ModelInfo.contextWindow)"]
    L2["Layer B: Mode Spec + Global Rules (Custom or Mode-Scoped Rules)"] --> Budget
    L3["Layer C: Active Session Context (Session Topic, Agenda/JD, Ephemeral Notes)"] --> Budget
    L4["Layer D: Rolling Continuity (Optional Rolling Summary + Recent Transcript & Eave Answers)"] --> Budget
    L5["Layer E: Current Request Intent (Live Speech vs Direct User Question vs Refine/Shorter)"] --> Budget
    Budget -->|"Priority-allocated, never exceeds context window"| MultiTurn["buildPrompt() -> { system, messages[] }"]
    MultiTurn --> Adapters["Unified 7-Provider Adapter Mapper"]
  end
```

### Layer Definitions & Precedence

1. **Layer A — Global User Profile (Persistent, Disk):** Identity/role, condensed career background / resume, persistent personal instructions ("always use concise British English", etc.). Editable in **Profile** settings; persists across meetings and restarts.
2. **Layer B — Mode & Behavioral Spec (Persistent, Disk):** Active `PersonaId` instructions (with honest mode-scoped field inclusion) + `answerStyle` (`concise` / `detailed`) + `maxTokens` target.
3. **Layer C — Active Session Context (Ephemeral Per-Session, RAM / Optional Session Save):** Session ID, started timestamp, session title/topic, meeting agenda / target role / job description, counterparty/audience notes, and ephemeral scratchpad. **Isolated per meeting** — cleared on "New meeting" without touching Layer A.
4. **Layer D — Rolling Conversation Continuity (Ephemeral Per-Session, RAM):**
   - *Rolling Summary (optional Layer D1):* Compact (~150–250 tokens) running summary of earlier turns beyond the live window.
   - *Recent Window (Layer D2):* Chronological recent transcript turns (`user` / `other`) interleaved cleanly with **Eave's recent answers** (`assistant`), excluding the active focus turn.
5. **Layer E — Current Request & Intent (Per-Request, Highest Priority):**
   - Explicitly typed request intent:
     - `live-utterance`: `"<Other speaker> just said: ..."` -> generate first-person spoken reply.
     - `manual-question`: Direct question from user to Eave -> answer user directly while keeping meeting awareness.
     - `refine`: `Regenerate` or `Shorter` (or `"Make more technical"`) carrying bounded `priorAnswer` so Eave refines rather than starting blind.

### Lightweight Context Budget Manager Design

- **Deterministic estimator (zero tokenizer dependency overhead):** Estimate tokens as `Math.ceil(chars / 3.5) + 4` per message (safe conservative margin for English/code across BPE tokenizers without loading tiktoken/WASM in main).
- **Window lookup:** Resolve `modelInfo.contextWindow` from cached model discovery / curated catalog metadata, defaulting to a conservative fallback (e.g., `8,192` tokens for unknown/Ollama/custom models unless configured).
- **Budget math:** `availableInputTokens = contextWindow - reservedOutputTokens - safetyMargin(512)`.
- **Priority eviction order (never evict top-down blindness):**
  1. **Pinned (Never dropped):** Layer B core mode/safety rule + Layer E current request/focus.
  2. **High Priority:** Layer A Role + Global Instructions, Layer D2 last 4 turns + latest Eave answer.
  3. **Medium Priority:** Layer C active session notes/agenda, Layer D1 rolling summary, remaining Layer D2 turns (newest-first fit).
  4. **Elastic Truncation (with clean notice):** Very large Layer A `resume` / `jobDescription` truncated deterministically at paragraph/sentence boundary with an `[...truncated for model window]` marker + non-blocking UI notice if trimmed, rather than overflowing API limits.

---

## 12. Practical 6-Phase Implementation Roadmap

Sized to minimize regressions, keep CPU/RAM footprint near zero on i5-7200U (no vector DB, no local embedding models), and remain independently testable at every phase:

### Phase 1 — Prompt Correctness & Continuity Quick Wins
- **Files:** `src/shared/types.ts`, `src/shared/ipcValidation.ts`, `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/store.ts`, `src/renderer/src/control/ControlApp.tsx`, `src/main/llm/prompt.ts`.
- **Behavior:**
  - Add `kind?: "live" | "manual" | "refine"`, `recentAnswers` (last 3–5 `{ question, answer }` pairs, truncated cleanly), and `priorAnswer` (for `Shorter`/`Regenerate`) to `LlmRequest`.
  - Stop pushing `manual` questions as `speaker: "them"`; introduce `"assistant"` or distinct manual prompt formatting and **strip the active `focus` item from `req.history`** so it is never duplicated.
  - Honor `meta.regenerate` in `ControlApp.onAnswerStart` / `useStore.startAnswer` so regenerating/shortening replaces or groups neatly without cluttering `previousAnswers`.
  - Align `buildPrompt()` with UI-documented mode field scoping (or surface explicit checkboxes per field) and fix `customSystemPrompt` conflict in `custom` mode.
- **Tests:** Unit tests for `buildPrompt()`, `Pipeline` deduplication/askManual framing, and `validateLlmRequest()`.
- **Risks:** Slight wording shift in prompts; guard against regressions with snapshot/assertion tests in `tests/`.

### Phase 2 — Native Multi-Turn Message Assembly Across All 7 Providers
- **Files:** `src/main/llm/prompt.ts`, `src/main/llm/index.ts`, `src/shared/types.ts`.
- **Behavior:**
  - Return `{ system: string, messages: { role: "user" | "assistant"; content: string }[] }` from `buildPrompt()`.
  - Map cleanly to Anthropic `messages[]`, Gemini `contents[]` (`user` / `model`), and OpenAI-compatible `messages[]` (`system` + alternating `user`/`assistant`).
  - Keep `testLlmConnection` and `runProviderBenchmark` isolated.
- **Tests:** Adapter payload unit tests with mocked SDK transports across Anthropic, Gemini, and OpenAI-compatible paths.
- **Risks:** Some strict OpenAI-compatible proxies/models reject consecutive `user` messages or empty `assistant` turns -> normalize/merge adjacent same-role turns in the shared mapper (`Needs runtime verification` on target endpoints).

### Phase 3 — Context Budget Manager, Adaptive Output Caps & Context-Length Errors
- **Files:** `src/main/llm/budget.ts` (new), `src/main/llm/prompt.ts`, `src/main/llm/index.ts`, `src/shared/feedback.ts`, `src/shared/types.ts`.
- **Behavior:**
  - Implement char-based token estimator + priority truncation using `ModelInfo.contextWindow` (from `providerService` cache / fallback table).
  - Replace hardcoded `MAX_TOKENS = 1024` with adaptive output budget (e.g., `1024` concise, `2048` detailed/coding, bounded by remaining window).
  - Add `"context-length"` error category + actionable 3-part guidance in `classifyProviderError()` / `formatProviderError()`.
- **Tests:** Unit tests covering tiny-window truncation (e.g., 4K Ollama window preserving Layer E + system instructions), 100K resume trimming, and 413/`context_length_exceeded` error formatting.

### Phase 4 — Session Lifecycle & Bleed Prevention
- **Files:** `src/renderer/src/store.ts`, `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/control/ControlApp.tsx`, `src/renderer/src/control/LivePanel.tsx`.
- **Behavior:**
  - Model an explicit active `Session` (`id`, `startedAt`, `label`, `sessionNotes`) in `useStore` + `Pipeline`.
  - Add an unambiguous **"New session"** button separate from **Stop/Pause**, and when starting listening after a long pause (>10 min) with existing history, prompt a lightweight confirmation/toast to start fresh or continue the current meeting.
- **Tests:** Unit tests for session reset isolation vs pause/resume continuity.

### Phase 5 — Separate Persistent Profile vs Ephemeral Session Context + Overlay Scoping
- **Files:** `src/shared/types.ts`, `src/main/settings.ts`, `src/shared/ipcValidation.ts`, `src/main/ipc.ts`, `src/renderer/src/control/SettingsPanel.tsx`.
- **Behavior:**
  - Split `settings.profile` (user name, persistent background/resume, global instructions applied across all modes) from active **Session Context** (agenda, job posting, meeting notes), with automatic lossless migration from legacy `settings.context`.
  - Filter `IPC.settingsGet` and `broadcast()` for `overlayWindow` so sensitive profile/resume data is never replicated into the overlay process.
- **Tests:** Settings migration tests in `tests/` + IPC overlay isolation checks.

### Phase 6 — Optional Lightweight Rolling Session Summary
- **Files:** `src/main/llm/summarizer.ts` (new), `src/renderer/src/lib/pipeline.ts`, `src/renderer/src/store.ts`, `src/shared/ipc.ts`.
- **Behavior:**
  - Opt-in toggle (`context.enableRollingSummary`, default off or lightweight): when turn count exceeds the active window (>12 turns), asynchronously summarize evicted turns into a ~200-token RAM-only session summary using the active (or fastest configured) LLM, triggered only at turn milestones (every ~8–10 evicted turns) so CPU/API overhead stays negligible.
  - Clear immediately on **New session** / **Clear** / exit; never written to `diagnostics.json`.
- **Verification:** `typecheck`, `lint`, `npm test`, `npm run build`, and live provider smoke matrix.

---

## 13. Exact Files and Functions Inspected

- `src/main/llm/prompt.ts` — `MODE_SPECS`, `styleGuidance`, `buildPrompt`
- `src/main/llm/index.ts` — `MAX_TOKENS`, `createOpenAiCompatibleClient`, `streamAnthropic`, `streamGemini`, `streamOpenAiCompatible`, `executeTimedStream`, `streamAnswer`, `testLlmConnection`, `listProviderModels`, `runProviderBenchmark`
- `src/main/llm/providerService.ts` — key/endpoint resolution, model discovery (`contextWindow`), connection test coordinator
- `src/main/settings.ts` — `DEFAULT_SETTINGS`, `loadApiKeys`, `persist`, `toRendererSettings`, `broadcast`, `getSettings`, `saveSettings`, `setApiKey`, `resetSettings`
- `src/main/ipc.ts` — `isTrustedSender`, `registerIpc` (`IPC.settingsGet`, `IPC.settingsSet`, `IPC.settingsSetApiKey`, `IPC.llmStart`, `IPC.llmTest`, `IPC.overlaySync`)
- `src/main/diagnostics.ts` — `getDiagnosticsSnapshot`, `broadcastDiagnostics`, `markProviderRequestStart`, `markProviderRequestEnd`, `recordConnectionTest`, `recordBenchmarkRun`
- `src/shared/types.ts` — `ContextSettings`, `BehaviorSettings`, `Settings`, `RendererSettings`, `LlmRequest`, `ConversationTurn`, `LlmErrorCategory`, `ModelInfo`, `LLM_DEFAULT_MODELS`, `LLM_MODEL_SUGGESTIONS`
- `src/shared/ipcValidation.ts` — `safeDeepMerge`, `sanitizeSettingsPatch`, `validateLlmRequest`, `validateSttRequest`, `validateOverlaySyncPayload`, `buildContentSecurityPolicy`
- `src/shared/providers.ts` — `PROVIDER_CATALOG`, `LLM_PROVIDER_ORDER`, `formatModelDisplayName`
- `src/shared/feedback.ts` — `redactSecrets`, `sanitizeErrorText`, `classifyProviderError`, `formatProviderError`, `formatSttError`, `validateCustomPrompt`
- `src/shared/diagnostics.ts` — `sanitizeRequestMetric`, `appendRequestMetric`, `summarizeRequestWindow`, `buildBenchmarkAssessment`
- `src/renderer/src/lib/pipeline.ts` — `Pipeline` (`start`, `stop`, `handleUtterance`, `pushEntry`, `askManual`, `answer`, `answerLatest`, `reset`)
- `src/renderer/src/lib/llm.ts`, `src/renderer/src/lib/stt.ts`, `src/renderer/src/lib/questions.ts`, `src/renderer/src/lib/audio.ts`
- `src/renderer/src/store.ts` — `useStore` (`addTranscript`, `clearConversation`, `startAnswer`, `appendAnswer`, `endAnswer`)
- `src/renderer/src/control/ControlApp.tsx` — `start`, `stop`, `handleModeChange`, `triggerAnswer`, `triggerManual`, `overlaySync` effect
- `src/renderer/src/control/LivePanel.tsx` — transcript pane, manual composer, `Answer` / `Shorter` / `Regenerate` actions, `PreviousAnswers`
- `src/renderer/src/control/SettingsPanel.tsx` — sections `modes`, `behavior`, `context`, `shortcuts`, `handleClearContext`, `DebouncedInput`, `DebouncedTextArea`
- `src/renderer/src/components/OnboardingModal.tsx` — `handleTrySample`, Step 1–3 onboarding flow
- `src/renderer/src/overlay/OverlayApp.tsx` — overlay sync state reception and read-only answer/history rendering

---

## 14. Phase 1 Implementation Summary (Prompt Correctness & Conversation Continuity)

Phase 1 has been implemented on top of this audit while preserving Stage 1 & Stage 2 privacy hardening, strict provider routing, and zero extra dependencies.

### What Was Fixed

1. **Previous AI answers included chronologically (`CTX-001`):**
   - Extended `ConversationTurn` and `LlmRequest` (`src/shared/types.ts`, validated in `src/shared/ipcValidation.ts`) to represent normalized roles (`"user" | "other" | "assistant"`), input origin (`"live" | "manual"`), and action intent (`"answer" | "shorter" | "regenerate"`).
   - `Pipeline.answer()` (`src/renderer/src/lib/pipeline.ts`) records completed non-empty answers into `Pipeline.history` (`role: "assistant"`) bounded at 40 entries and sends the trailing 14 deduplicated chronological turns to `buildPrompt()` (`src/main/llm/prompt.ts`).
2. **Manual vs live speaker separation & zero duplicate current question (`CTX-002`):**
   - `Pipeline.askManual()` now records typed prompts as `speaker: "you", source: "manual"` (`role: "user", source: "manual"`), cleanly separated from live call audio (`role: "other", source: "live"`) and live microphone speech (`role: "user", source: "live"`).
   - `LivePanel.tsx` renders manual entries as `You · Asked` with hover **Answer** actions, while `Pipeline.answerLatest()` never treats live microphone speech as another speaker's question.
   - Both `Pipeline.buildHistoryForRequest()` and `buildPrompt()` strip trailing duplicates so the active `focus` question appears **once** in the prompt.
3. **Refinement semantics for Shorter & Regenerate (`CTX-008`):**
   - `ControlApp.tsx` now propagates `meta.regenerate`, `focusRole`, and `focusSource` into `useStore.startAnswer()` (`src/renderer/src/store.ts`), preventing discarded drafts from polluting `previousAnswers` when regenerating or shortening the active answer.
   - `LivePanel.tsx` passes `previousAnswer`, `focusRole`, and `focusSource` on `Shorter` and `Regenerate`. `Pipeline.recordAssistantAnswer()` updates the corresponding `assistant` turn in place rather than appending duplicate conversation turns, and `buildPrompt()` clearly labels `previousAnswer` as content to shorten or reference-only context rather than a new user instruction.
4. **Centralized mode-specific context filtering (`CTX-003`):**
   - Created `src/shared/contextModes.ts` (`MODE_ALLOWED_CONTEXT_FIELDS`, `selectContextForMode`, `formatAllowedContextSummary`) shared by both `buildPrompt()` (`src/main/llm/prompt.ts`) and the Modes settings screen (`src/renderer/src/control/SettingsPanel.tsx`).
   - Verified mode context mapping:
     - `interview`: `role`, `resume`, `jobDescription`, `extraContext`
     - `meeting`: `role`, `extraContext`
     - `sales`: `role`, `extraContext`
     - `coding`: `role`, `resume`, `jobDescription`
     - `lecture`: `extraContext`
     - `custom`: `customSystemPrompt` + all 4 saved context fields (`role`, `resume`, `jobDescription`, `extraContext`)
5. **Cross-provider consistency preserved:**
   - Extracted pure `formatProviderRequestPayload()` in `src/main/llm/prompt.ts` and wired `streamAnthropic`, `streamGemini`, and `streamOpenAiCompatible` (`src/main/llm/index.ts`) to use it directly, ensuring all 7 providers receive identical logical context while keeping connection tests and benchmarks isolated.

### Deferred to Phase 2+ & Runtime Verification Notes

- **Deferred to Phase 2:** Native `{ system, messages: [{ role: "user" | "assistant" }] }` multi-turn SDK message arrays (`CTX-009`), token budget manager & `ModelInfo.contextWindow` clamping (`CTX-004`), adaptive output caps (`CTX-010`), explicit meeting session boundaries (`CTX-005`), profile/session split (`CTX-006`, `CTX-007`), overlay settings scoping (`CTX-011`), and optional rolling session summarization.
- **Needs runtime verification:** Live multi-turn quality, model adherence, and real token/context limits across all 7 live provider endpoints require interactive testing with real credentials/local Ollama (`CTX-014`).

---

## 15. Phase 2 Implementation Summary (Native Multi-Turn Message Assembly)

Phase 2 replaced the flattened `{ system, user }` prompt format with a provider-independent native multi-turn structure (`LlmConversation`) and native adapter translation across all 7 supported providers.

### Architectural Change

- **Before (Phase 1):** `buildPrompt()` returned `{ system, user }`, embedding chronological `User:` / `Other speaker:` / `Eave (previous answer):` lines into one combined `user` string.
- **After (Phase 2):** `buildConversation()` (`src/main/llm/prompt.ts`, with `buildPrompt` preserved as an alias) returns `LlmConversation`:
  ```ts
  type LlmMessageRole = "user" | "assistant";
  interface LlmMessage { role: LlmMessageRole; content: string; }
  interface LlmConversation { system: string; messages: LlmMessage[]; }
  ```
  `system` remains cleanly separated from chronological conversation messages.

### Role Mapping Table

| Internal Turn Role (`ConversationTurn`) | Provider Message Role | Prefix / Attribution in `content` |
|---|---|---|
| `user` (`source: "manual"`) | `"user"` | Direct user text (unprefixed) |
| `user` (`source: "live"`) | `"user"` | `User (spoken): <text>` |
| `other` | `"user"` | `Other speaker: <text>` |
| `assistant` | `"assistant"` (Gemini: `"model"`) | Native Eave assistant text (bounded to `1,600` chars in history) |

### Provider Native Request Translation (`formatProviderRequestPayload` & `src/main/llm/index.ts`)

- **OpenAI, Groq, Fireworks, Ollama, OpenAI-compatible:** Sends leading `{ role: "system", content: system }` (when non-empty) followed verbatim by chronological native `{ role: "user" | "assistant", content }` messages via Chat Completions (`/v1/chat/completions` on Ollama invokes its native chat endpoint). Preserves `stream_options: { include_usage: true }` for OpenAI/Groq/Fireworks/Ollama.
- **Anthropic (`streamAnthropic`):** Sends top-level `system` plus `normalizeStrictAlternation(messages)` (`user` / `assistant` alternation; consecutive same-role user turns merged with `\n\n`; assistant-first slices anchored with `"Earlier conversation context:"` so assistant history is never dropped).
- **Google Gemini (`streamGemini`):** Sends `config.systemInstruction` plus `contents` as native `{ role: "user" | "model", parts: [{ text }] }[]` normalized via `normalizeStrictAlternation()`.
- **Connection Tests & Benchmarks:** Remain 100% isolated (`testLlmConnection` uses `"Reply with OK."`; `runProviderBenchmark` uses a standalone single-turn `conversation` with `BENCHMARK_CONTROLLED_PROMPT`).

### Shorter & Regenerate Behavior

- Both actions emit `[...deduplicatedHistory, { role: "user", content: originalQuestion }, { role: "assistant", content: previousAnswer }, { role: "user", content: instruction }]` (condense vs fresh-alternative instruction), updating `Pipeline.history` and `useStore` in place without duplicating assistant turns.

### Security & Validation

- Added aggregate conversation size limit `MAX_LLM_TOTAL_CONVERSATION_CHARS = 160_000` in `validateLlmRequest()` (`src/shared/ipcValidation.ts`), preserving all existing per-field bounds (`history <= 60`, `focus <= 32_000`, `text <= 16_000`) and adding `validateLlmConversation()`.

### Verification & Deferred Phases

- Automated suite verified with mocked pipelines and payload assertions: `npm run typecheck`, `npm run lint`, `npm test` (**37/37 passed**), `npm run build`, `git diff --check`.
- **Live runtime verification pending:** Actual responses across real Anthropic, Gemini, OpenAI, Groq, Fireworks, Ollama, and custom HTTP endpoints require live API/server runs.
- **Deferred to Phases 3–6:** Pre-flight token budgeting & `ModelInfo.contextWindow` sizing (Phase 3), session lifecycle & cross-meeting boundaries (Phase 4), profile vs ephemeral session context separation (Phase 5), and optional rolling summarization (Phase 6).

---

## 16. Phase 3 Implementation Summary (Token Budgeting and Context-Window Management)

Phase 3 introduced pre-flight context budgeting and intelligent history reduction inside the live LLM execution pipeline (`src/main/llm/budget.ts` -> `src/main/llm/index.ts`) so every request across all 7 provider families fits within known or fallback model limits while preserving core instructions, the current question, and the output reserve.

### Budget Manager Architecture (`src/main/llm/budget.ts`)

- **Request flow integration (`streamAnswer` in `src/main/llm/index.ts`):**
  1. `buildConversationWithSegments(settings, req)` (`src/main/llm/prompt.ts`) separates `systemSegments.essential`, mode-filtered `systemSegments.contextBlocks` (`role`, `resume`, `jobDescription`, `extraContext`), chronological `LlmConversation.messages`, and `preserveTrailingRefinementTurns`.
  2. `testCoordinator.getCachedModelInfo(provider, model)` (`src/main/llm/providerService.ts`) reads in-memory cached discovery metadata with **zero** extra network requests.
  3. `executeWithContextBudgetRetry` runs `budgetConversation(...)` before dispatching the SDK stream, passing the **budgeted** `conversation` and clamped `requestedOutputTokens` into `executeTimedStream`.
  4. If essential instructions + current question alone exceed `availableInputTokens`, `ContextBudgetError` aborts before any provider API call and records a sanitized `errorCategory: "context-length"` operational metric.

### Token Estimation Method & Limitations

- `estimateTextTokens()`, `estimateMessageTokens()`, and `estimateConversationTokens()` use a lightweight, dependency-free O(N) heuristic combining subword word-length/camelCase scaling, numeric chunking, punctuation/code symbol density, UTF-8 multi-byte byte density for non-ASCII/CJK/emoji, and provider-specific structural overhead (`getProviderOverheadAssumptions`), multiplied by a `1.12x` uncertainty buffer.
- **Honest distinction:** Results always carry `exact: false` and `method: "heuristic-estimate"`. Heuristic estimates are conservative approximations rather than exact model-specific BPE/SentencePiece counts (`Needs runtime verification` against real provider token usage telemetry).

### Model Context-Window Metadata & Unknown-Model Fallback

- **Verified metadata sources:** Preserves API-reported `ModelInfo.contextWindow` (and `ModelInfo.maxOutputTokens` when reported) from cached discovery for Groq (`context_window`), Fireworks (`contextLength` / `context_length`, `maxOutputTokens`), and Gemini (`inputTokenLimit`, `outputTokenLimit`).
- **Validation & unknown fallback (`resolveModelContextWindow`):** Rejects `null`, `0`, negative, non-integer, `< 1,024`, or `> 4,000,000` values and marks fallbacks explicitly as `contextWindowSource: "estimated-fallback"`:
  - `ollama`: **`4,096` tokens** (`DEFAULT_UNKNOWN_OLLAMA_CONTEXT_WINDOW`, reflecting typical local Ollama default `num_ctx`).
  - Cloud / custom endpoints: **`8,192` tokens** (`DEFAULT_UNKNOWN_CLOUD_CONTEXT_WINDOW`).

### Allocation Priorities & History Reduction (`budgetConversation`)

1. Essential system instructions + provider structural overhead + safety margin (`clamp(5% of window, 128..512)` tokens).
2. Output reserve (`min(desiredOutput, verifiedModelMaxOutput, 50% of window)`) — never consumed by input history.
3. Current question (plus `Shorter` / `Regenerate` instruction; `previousAnswer` kept inside refinement or cleanly shortened with `\n[... shortened to fit context limit]` if tight).
4. Mode-filtered saved `contextBlocks` (`role`, `resume`, `jobDescription`, `extraContext`), reserving up to 35% of remaining slack for active history when both exist and shortening overflowing context blocks cleanly with an explicit marker.
5. Chronological history retained **newest-first**, dropping oldest turns first, removing any orphaned leading `assistant` turn whose preceding `user` turn was omitted, and keeping role attribution intact.

### Provider Output-Token Parameters, Error Classification & Retry

- **Output limit mapping (`formatProviderRequestPayload` + `streamOpenAiCompatible`):**
  - Anthropic: `max_tokens`
  - Gemini: `maxOutputTokens`
  - OpenAI reasoning models (`/o[134](-|$)/i`): `max_completion_tokens`
  - OpenAI GPT, Groq, Fireworks, Ollama, OpenAI-compatible: `max_tokens`
- **Error classification (`src/shared/feedback.ts`):** Added `"context-length"` and `"output-limit"` to `classifyProviderError()` and `formatProviderError()`. HTTP 500–504 / `"No capacity available for model ..."` checks execute **before** context-length heuristics so 503 capacity errors remain `"server"`.
- **Single controlled retry:** If the provider still returns `"context-length"` before any output token streams (`!aborted && !hasStreamedOutput()`), `executeWithContextBudgetRetry` shrinks history (`historyBudgetScale: 0.25` -> `0` if needed) and shrinks fallback window by 40% (down to `1,024`) for **at most 1 retry**. Never retries on 503 capacity, 429 rate-limit, auth, output-limit, timeout, or cancellation.

### Diagnostics & UI (`src/shared/diagnostics.ts`, `src/renderer/src/components/AiProvidersPanel.tsx`)

- Extended whitelisted `RequestMetricRecord` with `contextWindowTokens`, `contextWindowSource`, `estimatedInputTokens`, `reservedOutputTokens`, `requestedOutputTokens`, `retainedMessageCount`, `omittedMessageCount`, `historyReduced`, and `budgetRetries` (zero prompt/transcript/answer text stored).
- Updated `AiProvidersPanel` **Recent requests** table (`Tokens` column) and status labels (`"Context limit"`, `"Output limit"`) without altering the overlay or redesigning the UI.

### Verification & Deferred Phases

- Verified with mocked SDK/pipeline tests: `npm run typecheck`, `npm run lint`, `npm test` (**41 / 41 passed, 0 failed, 0 skipped**), `npm run build`, `git diff --check`.
- **Live runtime verification pending:** Real token usage calibration and provider error responses across live API endpoints / Ollama require manual end-to-end tests with credentials (`CTX-014`).
- **Deferred to Phases 4–6:** Session lifecycle isolation (Phase 4), profile vs ephemeral session context separation (Phase 5), and optional rolling session summarization (Phase 6).

---

## 17. Phase 4 Status Summary (Session Lifecycle & Conversation Isolation)

Phase 4 has been implemented on top of Phases 1–3; detailed architecture and verification notes are documented in [phase4-session-lifecycle-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase4-session-lifecycle-implementation.md).

- **Explicit lifecycle state machine (`idle -> starting -> active -> stopping -> ended`):** Enforced in `Pipeline` (`src/renderer/src/lib/pipeline.ts`) with UUID `sessionId`, monotonic `sessionGeneration`, idempotent start/stop handling, failed-start cleanup to `ended`, and explicit pause/resume vs end/new-session separation.
- **Cross-layer isolation & race protection:** Added `sessionId`/`sessionGeneration` checks across `Pipeline`, `useStore`, `IPC.llmInvalidateSession`, `main/ipc.ts` (`senderSessionGeneration`, `latestOverlayGeneration`), `executeWithContextBudgetRetry` (`isSessionValid`), `shouldAcceptOverlaySync` (`src/shared/sessionSync.ts`), and `OverlayApp` (plus `sourceSessionId` matching on `Shorter`/`Regenerate`).
- **Resource & shutdown hygiene:** Added `stopping` guards and buffer clearing to `AudioEngine`, worker termination on `app-shutdown`, `abortAllActiveLlmStreams()` on Electron `will-quit`, and bounded secret-free `SessionDiagnosticsState` (max 20 transitions).
- **Automated verification:** 46 / 46 tests in `tests/core.test.ts` passed (mocked transport/audio harnesses); live Electron + audio hardware + real API end-to-end verification remains manual; Phases 5 and 6 remain deferred.

---

## 18. Phase 5 Status Summary (Persistent Profile vs Session Context)

Phase 5 has been implemented on top of Phases 1–4; detailed schema, security, prompt, and UI notes are documented in [phase5-persistent-profile-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase5-persistent-profile-implementation.md).

- **Persistent profile model & migration (`src/shared/profile.ts`, `src/main/settings.ts`):** Added validated local `UserProfile` (`role`, `background`, `skills`, `ongoingContext`, `communicationStyle`, `notes`) with bounded field/total limits (`12,000` chars), secret detection, malformed-input recovery, and idempotent v1 migration from legacy `context.role`/`context.resume`.
- **Ephemeral session context (`SessionContext`, `Pipeline`, `useStore`):** Added in-memory `focus` + `instructions` per active session that clear on session end/new-session/restart while surviving pause/resume and never mutating persistent profile fields.
- **Mode filtering, deduplication, budget & overlay isolation:** Mode-filtered profile blocks via `selectProfileForMode` (`src/shared/contextModes.ts`), prioritized session context before optional profile in `buildConversationWithSegments()`, deduplicated migrated legacy fields, enforced Phase 3 budget clamping with content-free telemetry (`profilePresent`, `profileFieldCount`, `profileIncluded`, `estimatedProfileTokens`, `profileReducedOrOmitted`), blocked secret leaks in `sanitizeSettingsPatch()`, and stripped persistent profile/context from overlay `IPC.settingsGet`/`settingsChanged` payloads (`stripProfileForOverlay`).
- **Settings UI (`src/renderer/src/control/SettingsPanel.tsx`):** Added explicit **Persistent profile** save/discard/clear controls alongside **Current session context (Temporary)** controls without promoting transcripts or answers into persistent storage.
- **Deferred:** Phase 6 (optional lightweight rolling session summarization) remains intentionally unstarted.

---

## 19. Phase 6 Status Summary (Rolling Conversation Summaries)

Phase 6 has been implemented on top of Phases 1–5; detailed architecture, safeguards, and verification notes are documented in [phase6-rolling-summary-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase6-rolling-summary-implementation.md).

- **Session-scoped summary model (`src/shared/summary.ts`, `src/shared/types.ts`):** Added validated `RollingConversationSummary` (`schemaVersion: 1`) with structured attributed sections (`objective`, `establishedFacts`, `decisions`, `openQuestions`, `constraints`, `importantEntities`, `nextSteps`), strict bounds, and secret filtering (`looksLikeSecretValue`), paired with monotonic `ConversationTurn.seq` tracking.
- **Incremental non-recursive generation (`src/main/llm/summarizer.ts`, `src/main/llm/index.ts`, `src/main/ipc.ts`):** Runs asynchronously after completed answers via `IPC.llmSummarize` (`activeSummaries` map isolated from `activeLlm`) whenever `>= 4` unsummarized turns (or `>= 2` turns totaling `>= 2,400` chars) sit older than the verbatim trailing `6`-turn recent window, reusing all 7 provider adapters with configured active credentials.
- **Prompt, mode & token-budget integration (`src/main/llm/prompt.ts`, `src/main/llm/budget.ts`, `src/shared/contextModes.ts`):** Mode-filters summary sections via `selectSummaryForMode`, frames summary content strictly as non-overriding historical context, deduplicates covered turns by `seq`, and protects essential rules, current question, recent turns, and output reserve under budget constraints.
- **Lifecycle, failure safety & privacy (`Pipeline`, `useStore`, `LivePanel.tsx`, `src/shared/diagnostics.ts`):** Preserves summaries across pause/resume and profile edits; clears on end/new/clear session; rejects stale/overlapping jobs; retains last valid summary with cooldown on errors/timeouts; exposes subtle progressive disclosure in `LivePanel`; never leaks summary text into `OverlaySyncPayload` or `diagnostics.json` (`summaryPresent`, `summaryIncluded`, `summaryCoveredTurns`, `estimatedSummaryTokens`, `summaryReducedOrOmitted`).
- **Scope boundary:** Phase 7 has not been started; no cross-session memory, vector store, or cloud persistence exists.

---

## 20. Phase 7 Status Summary (End-to-End Integration, Reliability & Privacy Hardening)

Phase 7 systematically audited and hardened Phases 1–6 across the renderer, preload, IPC, main process, prompt builder, token budgeter, summarizer, overlay boundaries, and Claude's UI/UX implementation (`bf1e377`, `5953232`); full findings and verification results are documented in [phase7-integration-reliability-implementation.md](file:///home/starnex/Documents/keet/docs/research/phase7-integration-reliability-implementation.md).

- **Hardening fixes applied:** Fixed mid-startup cancellation state sync, added `sourceSessionId` on banner `retry-answer`, and added zero-copy backward transcript scan in `ControlApp.tsx`; added `audioStartSeq` cancellation guards across `startSession()` and `resumeListening()` in `Pipeline`; triggered eligible rolling summaries in listen-only (`autoAnswer: false` / non-question) sessions, enforced exact `summaryVersion`/`lastSummarizedTurnSeq` validation, and prevented cancelled summary jobs from triggering failure cooldowns in `Pipeline`; added `AbortSignal` `Promise.race` protection in `generateRollingSummaryWithTransport`; reserved up to 35% of remaining context-block headroom for rolling summaries when competing against large profiles in `budgetConversation()`; unified `senderSessionGeneration` tracking and `destroyed` cleanup in `src/main/ipc.ts`.
- **UI/UX integration fixes:** Restored missing accent/shadow CSS tokens (`--accent-hover`, `--accent-fg`, `--accent-tint`, `--accent-text`, `--shadow-{popover,dialog,toast,overlay}`) in `src/renderer/src/index.css` + `tailwind.config.cjs`, stabilized `Dialog` input focus on re-renders, fixed `Switch` `<button role="switch">` label duplication & disabled behavior, restored `Toast` `pointer-events-auto`, and fixed `Combobox`/`Disclosure` interaction edge cases.
- **Verification:** `npm run typecheck`, `npm run lint`, `npm test` (**59 / 59 passed**, adding 4 multi-layer Phase 7 integration suites), `npm run build`, and `git diff --check` all exited `0`, plus an isolated Ubuntu GNOME Wayland Electron boot and live UI interaction check against `out/renderer/{control,overlay}.html`. Interactive multi-turn live-provider and audio-hardware testing remains manual per Section 6 of the Phase 7 report.

---

## 21. CV Studio & T3 Live Career Context Lineage Summary

Following the approved Career Workspace & CV Studio implementation (see [career-workspace-implementation-report.md](file:///home/starnex/Documents/keet/docs/research/career-workspace-implementation-report.md)):

- **SessionContext CV Lineage (`src/shared/types.ts`, `src/shared/profile.ts`, `src/shared/ipcValidation.ts`):** Extended ephemeral `SessionContext` additively with bounded optional `sourceCvVersionId`, `sourceCvName`, and `sourcePrepId` fields. These fields are validated in `validateLlmRequest` (`ipcValidation.ts`), displayed as a subtle active `CV:` badge inside Control's `LivePanel.tsx`, and cleared automatically with session resets (`useStore.syncSession`).
- **CV-Version-Aware Live Injection (`src/shared/careerContext.ts`, `src/main/llm/prompt.ts`, `src/main/llm/index.ts`, `src/shared/diagnostics.ts`):** When Career Memory injection is enabled and permitted for the active conversation mode (`lecture` remains excluded by default), `selectCareerContextBlocks` resolves `sessionContext.sourceCvVersionId` against active non-archived CV drafts in `MasterProfile.cvDrafts` (or v1 `resumeVersions`), uses that draft's target role/company for relevance ranking, injects a bounded excerpt of the selected approved CV version under anti-override system rules, and records content-free `sourceCvVersionId` on `RequestMetricRecord` diagnostics while preserving all Tier 1 `budgetConversation` protections for rolling summaries and reserved output tokens.
- **Interview Prep Snapshot Stability (`src/renderer/src/career/InterviewPrepWorkspace.tsx`, `src/shared/career.ts`):** Interview preparation sessions capture an immutable `sourceCvSnapshot` + `sourceCvVersionId` on generation and in saved `interview-prep` materials so subsequent edits to the Master CV or tailored versions do not silently mutate active or archived prep sessions.
- **Overlay & Privacy Invariant Preserved:** `OverlaySyncPayload` (`src/shared/ipc.ts`) and `stripProfileForOverlay` (`src/shared/profile.ts`) continue to strip/exclude all `careerProfile`, `cvDrafts`, and `SessionContext` CV text from the separate transparent overlay renderer.



