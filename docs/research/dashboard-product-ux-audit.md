# Eave — Complete Dashboard Product, UX & Information Architecture Audit

**Date:** 2026-12-05  
**Scope:** Read-only product, UX, information architecture, visual design, and frontend technical audit of Eave's primary Control Window dashboard ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx)), supporting popovers/modals, navigation shell, and relationship to the floating overlay ([OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx)).  
**Verification Basis:** Full source inspection across renderer, shared, and main process files, visual inspection of the current rendered dashboard screenshot, historical UI audit metrics ([report-1280x800.md](file:///home/starnex/Documents/keet/docs/ui-audit/report-1280x800.md)), and live headless Electron (`xvfb-run` + Playwright) DOM/computed-style inspection at `1120×760` and `760×540` with an isolated `--user-data-dir`.

---

## A. Executive Assessment

### What is working
- **Sound underlying session state machine:** In [pipeline.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts) and [store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts), Eave has a well-engineered session lifecycle (`idle`, `starting`, `active`, `stopping`, `ended`), generation-based stale-result rejection, pause-without-losing-history (`pauseListening` / `resumeListening`), rolling conversation summarization, and manual prompt submission (`startManualSession` + `askManual`).
- **Clear separation between Control Window and Floating Overlay at the IPC boundary:** [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx) already behaves as a focused live-call companion (question badge, streamed answer, `Answer` / `Copy` buttons, collapsible history, opacity/click-through controls), while keeping transcript scrolling, audio setup, and career management in the Control Window.
- **Thoughtful reading typography for streamed answers:** `.answer-body` in [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L505-L661) leads with a slightly larger, primary-contrast first paragraph (`1.12em`), copyable code blocks ([AnswerMarkdown.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AnswerMarkdown.tsx)), and accessible confirmation before clearing a session.

### What is broken or confusing today
1. **Header dropdowns & setup checklist are clipped invisible at runtime (Critical Defect):** `<header>` in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L445) applies `overflow-hidden`, while [Popover](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx#L524-L533) renders `position: absolute; top: 100%` without a portal or fixed positioning. Live Electron DOM inspection confirmed that both the **Conversation mode** listbox (`444px` tall) and **Setup 1 of 3** checklist popover (`366px` tall) are clipped cleanly to `54px` (`clippedByHeaderOverflow: true`)—clicking them appears broken.
2. **Dark Mode typography tokens fail silently, flattening all hierarchy to `16px` (High Defect):** `:root, [data-theme="dark"]` in [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L136-L144) defines `--text-*` instead of `--font-*`, and `[data-theme="light"]` ([index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L263-L271)) assigns invalid `font` shorthand strings (`600 18px/1.3 -0.015em`) that CSS rejects inside both `.font-title1 { font: var(--font-title1) }` and Tailwind's `fontSize: { title1: ["var(--font-title1)", ...] }`. Live inspection verified that `"Eave"`, `"Conversation"`, `"Suggested answer"`, `"Ask, or start listening"`, `"Start listening"`, and `"Ctrl"` all compute to **`16px / weight 400`**.
3. **Permanent onboarding framing & redundant status pills:** Returning users who already configured Eave still see `"Setup 1 of 3"` on every restart because `micCheck` and `systemCheck` in [store.ts](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L78-L92) are volatile in-memory state. Alongside `"Setup 1 of 3"`, the empty dashboard repeats status **six times** (`Setup 1 of 3`, `AI connected`, `• Ready`, `• Idle`, `• AI provider connected`, `• Mic: Enabled | • Call: Enabled`), where `Mic: Enabled` reflects a boolean preference rather than verified live audio hardware.
4. **Session control semantics mismatch (`Stop` vs `Pause` / `End`):** Calling `stop()` in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L323-L326) invokes `pipeline.pauseListening()`, leaving `sessionState === "active"`, yet the button reads `"Stop"` and there is no visible **End session** control (only a trash-can icon labeled `New session` in the Conversation column). Meanwhile, there is **no Cancel button** during slow or wrong-question AI generation.
5. **Broken secondary integrations:** [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L771-L772) passes no-op stubs `async () => {}` for `onLoadIntoSessionContext` and `onResetCareer`, silently breaking "Load into live session context" / "Activate" in [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx#L250-L309) (which still shows a false success toast) and "Reset Career Data" in [CareerMemoryPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerMemoryPanel.tsx#L631). Clicking Career also renders **two stacked headers** (`headersCount: 2`), contains a mislabeled `SlidersHorizontal` button (`aria-label="Open overlay"` that opens AI Settings), and fails to switch to Light theme.

---

## B. Element-by-Element Dashboard Audit

Trace covers every visible element rendered in the main `session` view ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) + [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx)):

| Current element | Actual purpose | Problem | Recommendation | Destination |
|---|---|---|---|---|
| **Eave mark + wordmark** ([ControlApp.tsx:461-464](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L461-L464)) | Static brand identity (`EaveBrandTile` + `"Eave"`). Non-interactive. | Fine as quiet anchor, though typographic hierarchy (`font-title2`) collapses to `16px`. | Keep compact; fix typography token so brand title renders at intended weight/scale. | **Keep on Dashboard** |
| **Mode dropdown (`Interview v`)** ([ControlApp.tsx:467-574](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L467-L574)) | Switches `settings.context.persona` (`interview`, `meeting`, `sales`, `coding`, `lecture`, `custom`). | **Clipped invisible** by `<header overflow-hidden>`; overlaps Setup chip at `760px` width; does not distinguish session mode from workspace switching. | Fix popover portal/overflow; keep as primary session context switch alongside top-level workspace switcher. | **Keep on Dashboard** |
| **Unlock overlay banner button** ([ControlApp.tsx:584-595](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L584-L595)) | Shown only when `settings.overlay.clickThrough` is true; disables click-through (`Ctrl+Shift+C`). | Useful safety hatch when overlay is click-through, though `Ctrl+Shift+C` recovery already exists in tray/hotkey. | Keep conditional recovery pill when `clickThrough` is active. | **Show contextually** |
| **`Setup 1 of 3 v` / `Ready v` chip + `SetupPopover`** ([ControlApp.tsx:600-639](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L600-L639), [SetupPopover.tsx](file:///home/starnex/Documents/keet/src/components/SetupPopover.tsx)) | Computes `[readiness.ready, micReady, sysReady]` and opens a 3-item check popover (`AudioProbe` mic/system test + link to Settings/Onboarding/Panic hide). | Always resets to `1 of 3` on restart because `micCheck`/`systemCheck` are in-memory; **clipped invisible** by `<header overflow-hidden>`; frames returning users as unfinished onboarding; includes unrelated "Hide all Eave windows". | Replace `"Setup X of 3"` with a compact, single-surface readiness/status control (`Ready` / `Action needed` / `Checking`) backed by persistent AI readiness + optional live audio diagnostics in a properly portaled popover or Settings sheet. | **Replace** |
| **`AI connected` / `AI needed` pill** ([ControlApp.tsx:642-658](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L642-L658)) | Non-interactive display of `isAiReady(settings)`. | **Pure duplication** of item 1 inside the setup chip AND item 2 in the empty-state body; takes horizontal space in a tight `760px` header; clicking it does nothing when `AI needed`. | Remove permanent duplicate pill. Show actionable warning only if AI is missing or failed; otherwise show provider/model once in readiness popover or Settings. | **Remove** |
| **`Career` button** ([ControlApp.tsx:663-677](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L663-L677)) | Switches root `view` from `"session"` to `"career"` (`CareerWorkspace`). | Styled like a secondary utility button jammed next to status pills rather than a primary top-level workspace switch; opening it produces double headers and un-wired session context integration. | Promote **Live Interview** and **Career** to clean top-level segmented workspace tabs (or clean two-destination switcher) separated from right-side utility icons and primary session CTA. | **Move to another workspace** |
| **Overlay icon button** ([ControlApp.tsx:680-690](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L680-L690)) | Calls `window.keet.overlay.toggle()`. | `aria-pressed={false}` is hardcoded (never reflects actual overlay visibility!). | Keep in header utilities; bind real overlay visibility state (or keep neutral toggle without misleading hardcoded `aria-pressed="false"`). | **Keep on Dashboard** |
| **Settings icon button** ([ControlApp.tsx:693-704](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L693-L704)) | Opens `SettingsPanel` on `"ai"` section. | Essential utility; good as icon button with tooltip. | Keep in right header utility cluster. | **Keep on Dashboard** |
| **Live status badge (`Listening` / `Transcribing…` + `LiveAcousticBars`)** ([ControlApp.tsx:711-723](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L711-L723)) | Shown only while `listening === true`; animates acoustic bars from `micLevel`/`systemLevel`. | Useful when listening, but duplicates `LiveStatusCompound` (`Listening` + `Them` / `You`) directly below in the Conversation header! | Consolidate listening/transcribing/speaker indicators into one single location (recommended: unified session status bar / left pane header, not both). | **Show contextually** |
| **`Start listening` / `Stop` button** ([ControlApp.tsx:708-739](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L708-L739)) | `Start listening` calls `pipeline.start()` (resumes paused session or starts new + shows overlay); `Stop` calls `pipeline.pauseListening()` (pauses audio without ending session). | Label `"Stop"` misleads users because the session remains `"active"`; no `"Pause / Resume"` vs `"End session"` distinction; shares visual weight/proximity with utility icons on far right. | Make session CTA unambiguously **Start listening** → **Pause** + **End** (or **Resume** + **End** when paused) in a dedicated session control cluster. | **Keep on Dashboard** |
| **BannerStack (persistent alerts)** ([LivePanel.tsx:583](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L583)) | Displays deduplicated unresolved errors/warnings (`ai:missing-*`, `audio:*`) with one-click recovery buttons. | Good pattern; only appears on actual faults. | Keep contextual error/warning banner behavior. | **Show contextually** |
| **`Conversation` pane header + `LiveStatusCompound`** ([LivePanel.tsx:592-640](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L592-L640)) | Shows `"Conversation"`, dynamic `LiveStatusCompound` (`Maintaining context…`, `Context summarized`, `Listening / Them / You`, `Active`, `Ended`), Copy transcript, and New session (`Trash2`). | Reserves an empty `min-w-[200px]` spacer even when `idle`; `"Active"` status when audio is paused feels contradictory; `Trash2` is the hidden "End session" control without clear wording; no quick link to active `SessionContext` notes. | Replace hidden `200px` spacer with compact contextual status + add explicit `Session focus` context pill if `sessionContext` is populated; use explicit `"End"` / `"New session"` semantics instead of ambiguous trash icon alone. | **Keep on Dashboard** |
| **Rolling Summary Drawer (`summaryOpen`)** ([LivePanel.tsx:642-681](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L642-L681)) | Displays temporary `rollingSummary` sections (Objective, Facts, Decisions, Open questions, Next steps) when toggled from `LiveStatusCompound`. | Only clickable after turns cross summary threshold (`summaryStatus === "updated"`). Useful for multi-topic calls. | Keep collapsible/contextual inside Conversation pane. | **Show contextually** |
| **Transcript empty copy (`"Speech from your call will appear here."`)** ([LivePanel.tsx:689-694](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L689-L694)) | Static placeholder inside left scrollable pane before audio arrives. | Helpful and lightweight, though doesn't indicate whether Mic, Call audio, or Both will be captured when started. | Keep calm empty hint, optionally pairing with active input summary (e.g. "Ready for call audio and mic"). | **Keep on Dashboard** |
| **Transcript feed items (`VirtualList` + `Answer` button)** ([LivePanel.tsx:696-761](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L696-L761)) | Lists `"Them"`, `"You"`, `"You · Asked"` turns, highlights current question, offers per-turn `Answer` button and `Latest` scroll pill. | Renders all 200 turns in React tree (`VirtualList` only applies CSS `content-visibility: auto`) and re-renders at ~23Hz during listening due to root `micLevel`/`systemLevel` subscriptions. | Keep feed, memoize turn rows, decouple audio meter subscription, and ensure clicked `Answer` visually anchors the answer pane. | **Keep on Dashboard** |
| **`Ask Eave anything` input + Send button** ([LivePanel.tsx:779-815](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L779-L815)) | Manual question input (`submitManual` -> `pipeline.startManualSession()` + `askManual(q)`). | Works cleanly as a permanent composer, though its location at the bottom-left under `Conversation` separates manual questioning visually from the right-hand empty state `"Ask, or start listening"` (users may look inside the right focal zone to type). Placeholder lacks subtle hint about `Enter`. | Keep permanent composer visible; evaluate anchoring it either cleanly at the bottom of the Conversation pane with higher contrast/clarity OR spanning/docking consistently so users immediately see where `"Ask"` lives. | **Keep on Dashboard** |
| **`Suggested answer` pane header + `• Ready` / state pill + `Answer now`** ([LivePanel.tsx:820-885](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L820-L885)) | Shows `"Suggested answer"`, `"Latest"` badge, AI state pill (`Ready` / `Thinking…` / `Generating…` / `Failed`), provider name, and conditional `Answer now` button. | Shows `"• Ready"` badge even when AI provider is **NOT connected** (`readiness.ready === false`)! Says `"Ready"` while the box right below says `"• Idle"`! Missing a **Cancel / Stop generating** button while `answering === true`. | Fix `"Ready"` bug (do not show Ready when `readiness.ready === false`); hide idle badge when empty; add **Stop generating** action while `answering === true`. | **Keep on Dashboard** (fix states) |
| **Empty state title/description (`EaveMark`, `"Ask, or start listening"`)** ([LivePanel.tsx:1039-1048](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L1039-L1048)) | Centered intro block when no answer/previous answer exists. | Clean premise, but surrounded by 3 redundant status rows, 3 generic example cards, and shortcut footer. | Simplify to a calm focal greeting (mode-aware headline + 1 concise line) without repeating header statuses. | **Keep on Dashboard** (simplify) |
| **Empty state status stack (`Idle`, `AI provider connected`, `Mic: Enabled \| Call: Enabled`)** ([LivePanel.tsx:1050-1097](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L1050-L1097)) | Displays 3 stacked status pills in the middle of the answer canvas (`sessionState`, `readiness.ready`, and boolean settings `capture.micEnabled`/`systemEnabled`). | Heavily cluttered & repetitive (`AI connected` in header + `Ready` above + `Idle` + `AI provider connected`). Misleads user: `Mic: Enabled` shows green dot even when microphone permission is denied or hardware unplugged! | **Remove** `Idle` and duplicate `AI provider connected` from empty canvas. Replace `Mic: Enabled \| Call: Enabled` with concise hardware/capture summary only if needed, or move into single header readiness control. | **Remove** |
| **3 hardcoded example prompt cards (`Help me introduce myself...`, `Explain how REST APIs...`, `How should I respond to a client...`)** ([LivePanel.tsx:57-61, 1099-1116](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L57-L61)) | Click triggers `askManual(q)` if AI ready, or fills input and focuses composer if not ready. | Static `EXAMPLE_QUESTIONS` unrelated to active mode (e.g., sales pricing & REST API examples appear during Coding or Interview mode). Looks like template demo content for experienced users. | Replace global static trio with mode-aware starter prompts shown **only when empty & before first session** (or collapsible), sourced locally with zero background AI calls. | **Replace** |
| **Shortcut hint row (`Ctrl Enter answer now`, `Ctrl \ overlay`)** ([LivePanel.tsx:1118-1129](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L1118-L1129)) | Informational `<Kbd>` hints inside empty answer canvas. | Useful only in empty state; vanishes once an answer appears (fine), though `Ctrl+Enter` tooltip already sits on buttons and overlay button tooltip shows `Ctrl+\`. Keep minimal or limit to 2 hints cleanly styled. | Keep lightweight on empty state only, or collapse once user has prior usage. | **Show contextually** |
| **Warning Notice (`Connect an AI provider...` + `Configure AI`)** ([LivePanel.tsx:1131-1147](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L1131-L1147)) | Shown only when `!readiness.ready`; opens `Settings -> ai`. | Helpful actionable blocker when unconfigured. | Keep contextual; make it the primary prompt when AI is unconfigured instead of green/muted contradiction above it. | **Show contextually** |
| **Active Answer + Actions (`Copy`, `Shorter`, `Regenerate`, `Propose career insight`) + `Previous answers (N)`** ([LivePanel.tsx:901-1036](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L901-L1036)) | Primary reading column with markdown answer, 4 post-answer actions, and collapsible accordion of up to 20 earlier answers. | Core interview value. Missing active question reminder above the answer in Control Window (Overlay shows `lastQuestion` banner at [OverlayApp.tsx:511-518](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx#L511-L518), Control Window only highlights in left pane). Missing Cancel button while streaming. | Keep focal; display quiet 1-line "Answering: …" question header above answer; add Cancel button during streaming; keep Previous answers subordinate. | **Keep on Dashboard** |
| **`⌘K` Command Palette (`CommandPalette`)** ([LivePanel.tsx:378-462, 1186-1192](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L378-L462)) | Keyboard launcher for Answer now, Clear conversation, Copy transcript, Configure AI, Configure audio, Propose career insight, Open Career Workspace. | **Bug:** `"Open Career Workspace"` calls `window.keet.app.showControl()` and does **nothing** to switch `view` to `"career"`. Also missing Start/Pause/End listening and Toggle Overlay commands! | Fix Career navigation callback and add Start/Pause/End Session + Toggle Overlay commands. | **Show contextually** |

---

## C. Setup Panel (`Setup 1 of 3`) Investigation & Recommendation

### Actual implementation traced
- **Where it lives:** Header button `#eave-setup-chip` in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L433-L437,L600-L639) + popover component [SetupPopover.tsx](file:///home/starnex/Documents/keet/src/components/SetupPopover.tsx).
- **The 3 items counted:**
  1. `readiness.ready` (`isAiReady(settings)` in [readiness.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/readiness.ts#L27-L66) — **persisted** check of API key/endpoint presence, NOT whether the key actually works).
  2. `micReady = (listening && settings.capture.micEnabled) || micCheck.status === "ready"` (**volatile in-memory** Zustand state initialized to `"not-configured"` in [store.ts:78-84](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L78-L84)).
  3. `sysReady = (listening && settings.capture.systemEnabled) || systemCheck.status === "ready"` (**volatile in-memory** Zustand state initialized to `"not-configured"` in [store.ts:86-92](file:///home/starnex/Documents/keet/src/renderer/src/store.ts#L86-L92)).
- **Does it disappear after setup is completed?** **No.** When `readyCount === 3`, [ControlApp.tsx:622](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L622) permanently changes its label to green `"Ready v"` right beside `"AI connected"`. Worse, **after every restart**, `micCheck` and `systemCheck` reset to `"not-configured"`, so even a daily user with working hardware sees `"Setup 1 of 3"` again until they start listening or re-run probes.
- **Configuration vs runtime readiness confusion:**
  - Inside the empty state ([LivePanel.tsx:1080-1096](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L1080-L1096)), Eave reads `settings.capture.micEnabled` / `systemEnabled` and displays green dots for `"Mic: Enabled | Call: Enabled"` — even if no microphone is plugged in or OS display-capture permission fails.
  - Meanwhile, inside `SetupPopover`, the header reads `"Before you start"`, lists live hardware diagnostics + `"Open 3-step setup guide"` + `"Hide all Eave windows (restore from tray)"` (an unrelated privacy action), **and is currently clipped invisible** by `<header overflow-hidden>`.
  - What if AI is connected (`1/3`) and Mic works (`2/3`), or the user intentionally disabled Mic (`micEnabled: false`) for a call-audio-only session? Because [ControlApp.tsx:434](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L434) does not exclude disabled sources from the `3`-item denominator, intentionally disabling Mic **permanently locks the header at `"Setup 2 of 3"`** while idle!

### Evaluation of Options
- **Option A — Remove setup panel entirely:** Too risky on desktop. Audio capture (especially PipeWire/BlackHole/WASAPI loopback and permissions) frequently breaks between OS/device changes; users still need quick pre-call audio test access without hunting inside Settings -> Input -> Audio.
- **Option B — First-run onboarding only, dismiss after completion:** Solves `"Setup 1 of 3"` onboarding baggage well (Eave already has `OnboardingModal` persisted via `settings.onboarding.completed`), **but** does not provide a quick pre-call audio level check when switching headsets before an interview.
- **Option C — Compact readiness indicator opening diagnostics/configuration when clicked:** Strongest structural fit if framed around **current session readiness** rather than `"Setup 1 of 3"` onboarding progress, respecting which sources are enabled, and persisting zero false onboarding urgency.
- **Option D — Contextual warnings only when unavailable:** Great complement for missing AI key or disconnected hardware (`BannerStack`), though hardware silence/wrong mic device often isn't known until an optional quick test before a call.

### Recommendation (**Hybrid of Option B + Option C + Option D**)
1. **Reserve "3-step setup" strictly for first-launch `OnboardingModal` ([OnboardingModal.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/OnboardingModal.tsx))** — never display `"Setup X of 3"` in the persistent dashboard header.
2. **Replace the two redundant header pills (`Setup 1 of 3 v` + `AI connected`) with ONE compact Readiness / Audio Check pill:**
   - **When AI is configured and enabled audio sources are not disabled:** Show a quiet, single pill (e.g., `Ready · Gemini` or neutral audio-check icon + `Check audio` / `Mic + Call`), colored warning **only** when an enabled requirement is actually blocking (`AI not set`, `No audio sources`, or last probe `needs-attention`). Clicking opens the fixed/portaled **Pre-call Check** popover (AI provider summary, only enabled audio tests + device indicator, quick link to Audio/AI Settings — remove `"Hide all Eave windows"` and `"3-step setup guide"` from this popover).
   - **If a user disables `micEnabled` (or `systemEnabled`):** Respect that preference instead of counting it as an incomplete setup step.
   - **During active listening:** The readiness pill transitions smoothly or yields to active listening/input-channel telemetry (`Mic + Call active`).

---

## D. `Start listening` Button & Primary Action Hierarchy

### What the code does vs what labels say
- In [ControlApp.tsx:707-740](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L707-L740):
  - Idle/Paused state renders primary button: **`Start listening`** (when `sessionState === "active"` and `!listening`, it still says `"Start listening"`, even though clicking it **resumes** the existing conversation via `pipeline.resumeListening()`!).
  - Listening state renders `[Live badge: Listening + LiveAcousticBars]` + **`Stop`**.
  - Clicking **`Stop`** calls `pipelineRef.current?.stop()`, which runs `pipeline.pauseListening()` ([pipeline.ts:635-638](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L635-L638))! It stops audio capture, triggers rolling summarization, and keeps `sessionState === "active"` with all transcript & answers intact.
  - Ending the session (`pipeline.endSession("clear-session")`) is hidden behind a small **`Trash2` icon** (`New session (clear conversation)`) in the Conversation pane header ([LivePanel.tsx:625-638](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L625-L638)).

### Hierarchy & Channel Visibility Issues
- Putting **`Start listening`** on the extreme far right of a 7-item utility header puts the #1 user action right beside icon buttons (`Overlay`, `Settings`, `Career`), and at `760px` window width header controls collide (`NARROW_760` check).
- When `listening === true`, the button switches from vibrant primary purple (`variant="primary"`) to flat gray `Stop` (`variant="secondary"`), while live audio bars appear in the top header **and** `Mic`/`You` + `Them` indicators appear again in `LiveStatusCompound` below `"Conversation"`.
- A user cannot tell before clicking `Start listening` whether Eave will capture **Mic + Call**, **Call only**, or **Mic only** without reading the small empty-state pill or Settings.

### Placement Evaluation
1. **Option 1 — Top-right of Unified Session Header (current model, refined):**
   - *Pros:* Zero extra vertical height; familiar desktop transport bar; always reachable even as conversation scrolls.
   - *Cons:* Easily crowded by navigation tabs (`Live` / `Career`) and utility icons unless workspace nav lives on the left and redundant header badges are removed.
2. **Option 2 — Dedicated Session Control Bar / Focal Action Card above or anchored to the workspace:**
   - *Pros:* Allows generous pre-session empty-state prominence and side-by-side source toggles (`Mic` / `Call`).
   - *Cons:* Takes vertical height (`52-64px`) away from live reading panes during active interviews, OR creates layout jump if it collapses into the header once active.

### Recommendation (**Option 1: Clean Persistent Session Header Control Cluster**)
Keep **Start listening** as the unambiguous rightmost primary action in the persistent top header—because an interview assistant needs uninterrupted reading height and single-location muscle memory across pre-call, live-call, and paused states—**with four key fixes:**
1. **De-crowd the header first** by removing `"AI connected"`, turning `"Setup X of 3"` into one compact readiness pill, and separating top-level workspace tabs cleanly on the left.
2. **Make button states honest to [Pipeline](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts):**
   - `idle` / `ended`: Primary CTA **`Start listening`** (with subtle input scope tooltip/subtitle, e.g., Mic + Call).
   - `starting`: Disabled loading CTA **`Starting…`**.
   - `active` + `listening`: Secondary **`Pause`** button + quiet **`End`** button (ending the session and resetting/archiving cleanly instead of burying lifecycle end in a trash icon). Show active source capture (`Them` / `You` acoustic indicator) cleanly in **one** place.
   - `active` + `!listening` (paused): Primary **`Resume listening`** button + secondary **`End session`** button so users clearly know history is preserved!
3. **Require confirmation only when clearing/ending a populated session**, or distinguish **End session** (stops audio + marks session ended, keeping transcript/answers readable until dismissed/started fresh) from **New session** (clears workspace). *Note:* Currently `pipeline.endSession()` immediately wipes `transcript` and `previousAnswers` in `store.ts:198-222` (`snap.state === "ended"` triggers `shouldResetTransient`)! Fixing the UX so ending vs clearing is intentional prevents accidental loss of post-interview review.

---

## E. Hardcoded Suggested Questions Investigation

### Confirmed implementation ([LivePanel.tsx:57-61, 546-554, 1099-1116](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L57-L61))
- `EXAMPLE_QUESTIONS` is a **hardcoded 3-string constant**:
  1. `"Help me introduce myself in a job interview"`
  2. `"Explain how REST APIs work in simple terms"`
  3. `"How should I respond to a client who says our price is too high?"`
- Not tied to `settings.context.persona` (you see the sales pricing prompt in Coding mode and Interview mode).
- Not generated from the Career Profile / Master CV / Session Context / conversation transcript.
- Cannot be dismissed or customized; automatically hidden once `answer || answering || previousAnswers.length > 0` (even if `transcript.length > 0` without an answer yet, the empty answer canvas still renders those 3 static prompts!).
- Clicking one calls `handleExampleClick(q)`: if `readiness.ready` is true, it immediately calls `onAskManual(q)` -> `startManualSession()` + `askManual(q)` (which immediately sends a real LLM request and appends `"You · Asked"` to the live transcript!); if `!readiness.ready`, it populates `manualInput` and focuses the composer.

### Evaluation of Alternatives & Recommendation
Do **not** call an LLM in the background to fabricate "smart" suggested questions—that wastes API tokens, adds latency, and triggers unwanted external requests before an interview starts.

Instead:
- **Before a session (empty conversation + empty answer):**
  - **Best balance (Alternative 2 + 4, lightweight & zero-cost):** Keep at most **2–3 compact mode-matched starter prompts** (`PERSONA_STARTERS[activeMode]`), e.g.:
    - *Interview:* `"Give a 60-second intro tailored to my role"`, `"Structure a STAR story for a tough technical tradeoff"` (and if Career `targetRoles[0]` or `SessionContext.focus` exists, interpolate/adapt one label deterministically via string template—no AI call!).
    - *Coding:* `"Outline a brute-force then optimal approach"`, `"Walk through time & space complexity"`
    - *Meeting / Sales / Lecture / Custom:* concise 2-item mode-relevant prompts.
  - Populate the question composer on click (or label clearly as `"Try: …"`) rather than silently firing a billable API turn before the user sees what happens—or label with a clear send affordance (`Ask ->`), only shown when `!readiness.ready ? populate : ask`, with a subtle dismiss/collapse or automatic disappearance as soon as the session starts.
- **During a live interview (`sessionState === "active"` or `transcript.length > 0`):**
  - **Zero starter suggestion cards.** Show **no** generic `EXAMPLE_QUESTIONS` once speech arrives! If a user paused or hasn't generated an answer yet, surface the **detected last question from `"Them"`** with a prominent **`Answer latest`** CTA (`Ctrl+Enter`), rather than generic REST API prompts.
- **When manually asking a question (`"Ask Eave anything"`):**
  - Keep `"Ask Eave anything"` as a permanent, always-available input in the Conversation pane (so users can ask ad-hoc follow-ups mid-call or before starting audio), **and** clarify in placeholder copy (`Ask Eave anything or paste a question (Enter)`) so first-time and power users both notice it works standalone without turning on the mic.

---

## F. Conversation & Suggested Answer Areas + Overlay Relationship

### Current Layout & Competition
- [LivePanel.tsx:586](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L586) uses a CSS grid: `grid-cols-1 md:grid-cols-[minmax(290px,4.4fr)_minmax(0,7.6fr)]` (`~36.7%` left Conversation / `~63.3%` right Suggested answer at `>=768px`; stacked `1fr` below `768px`).
- **What fails during a live interview:**
  1. **Below `768px` (`minWidth = 760px`):** `NARROW_760` test proved that stacking gives Conversation only `151px` total height (~35px scrollable feed!) and pushes `"Suggested answer"` down. Live users resizing Eave beside a video call lose almost all transcript visibility.
  2. **Status bug in right header:** Line 862 renders **`• Ready`** whenever `aiGenerationState === "idle"` — even when **`!readiness.ready` (no AI key configured)**! Meanwhile, lines 1052–1096 show `• Idle`, `• AI provider connected`, `• Mic: Enabled | • Call: Enabled` all at once.
  3. **Missing question context in right reading pane:** When reading the right pane during a call (or reviewing after auto-answer shifts focus), the right pane displays the AI answer **without** repeating which question it answered (unlike [OverlayApp.tsx:511-518](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx#L511-L518), which cleanly shows the `Question` pill above the answer!). Users must scan back across to the left pane's highlighted `Question` card to match answer to question.
  4. **No Cancel control during streaming:** `Pipeline` holds `this.cancelAnswer` ([pipeline.ts:173](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts#L173)), and `pauseListening()` / starting a newer answer aborts it, **but there is no exposed `cancelAnswer()` method or UI "Stop generating" button** when Eave triggers on a non-question or takes too long!
  5. **Collapsed/busy transcript header:** `min-w-[200px]` reserves `200px` in the `Conversation` header bar even when idle, pushing Copy/New icons tight in narrower panes.

### Control Window vs Floating Overlay Division of Labor
Tracing [ControlApp.tsx:242-284](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L242-L284) and [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx):
- **Floating Overlay (`420×500`, always-on-top, click-through/opacity capable):** Designed strictly as the **heads-up teleprompter** during a live call. Shows only: status (`Writing answer…` / `Listening` / `Ready`), current `Question`, current streamed `AnswerMarkdown`, `Answer` + `Copy` buttons, and collapsible `Previous answers (N)`. **Rightly excludes** raw transcript scrolling, manual typing, Career, and Settings.
  - *Gap noted:* Overlay lacks a Pause/Resume indicator distinction (`Paused` shows as generic `"Ready"` because `OverlaySyncPayload` only passes `listening: boolean` and `sessionState`, and `OverlayApp.tsx:294` ignores `sessionState === "active" && !state.listening`!).
- **Control Window (`1120×760`, `min 760×540`):** Should act as the **pre-call cockpit, full-context workspace, manual prompt desk, and dual-pane transcript + answer station**—without duplicating floating-overlay controls (`Opacity`, `Click-through`, except emergency `Unlock overlay` when locked) or turning its answer pane into a tiny clone of a settings checklist.
- **Keep both panes side-by-side (`~36%` Conversation / `~64%` Suggested Answer) at desktop widths**, make the divider collapsible/transcript-toggleable on compact `<820px` windows (rather than crushing Conversation into a 35px-tall top strip!), and give the **latest AI answer** unmistakable visual primacy (`1-line Question anchor` -> `Latest Answer` -> `Actions including Cancel while streaming` -> `Subordinate Previous answers`).

---

## G. Where Career Belongs (Information Architecture)

### Current Reality Traced
- [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx) currently contains 5 substantial horizontal tabs:
  1. `CV` (Master CV + derived tailored versions + Export PDF/MD/Print + Edit CV + Create version + Improve with AI across all 21 ResumeSkills workflows)
  2. `Career profile` (structured source-of-truth fields + deterministic CV import + AI-assisted import)
  3. `Interview prep` (STAR story & prep pack generator + "Load into live session context")
  4. `Career memory` (approved memory governance, provenance, token budget `Compact/Balanced/Detailed`, mode permissions, queued suggestions)
  5. `Backup & sync` (local JSON export/restore + sync verified summary into `settings.profile`)
- **Current IA & wiring problems:**
  1. **Settings vs Career overlap:** [SettingsPanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/SettingsPanel.tsx#L142-L147) ALSO still contains a `Context` group with `Profile`, `Session context`, and `Saved context` (including `CvImportModal`), overlapping conceptually with Career (`Career profile` + `Backup & sync` profile sync) while `Session context` is actually a **per-call live interview input**, not an application setting!
  2. **Broken bridge from Career to Live Interview:** [ControlApp.tsx:771-772](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L771-L772) wires `onLoadIntoSessionContext={async () => {}}` and `onResetCareer={async () => {}}` as empty stubs!
  3. **Double header & wrong button in Career view:** Opening Career keeps `ControlApp`'s header (`<- Session | Career | Overlay | Settings`) visible *above* `CareerWorkspace`'s own `<header>` (`<- Session | Career | <SlidersHorizontal aria-label="Open overlay" onClick={onOpenAiSettings} />`).
  4. **Theme drift in Light mode:** `CareerWorkspace` uses `--color-bg-app` / `--color-text-primary`, which are absent from `[data-theme="light"]` in [index.css:180-303](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L180-L303), leaving Career dark (`rgb(16, 18, 24)`) inside a light window (`rgb(246, 246, 250)`).

### Evaluation of Career IA Options
- **Option A — Career stays a button in the Live header / primary nav:** Good visibility, *only* if styled as an explicit workspace switcher (**Live** | **Career**) rather than a stray pill crowded between status badges and utility buttons.
- **Option B — Top-level Workspace Switcher (`Interview` / `Live` vs `Career`), with `Settings` cleanly separated:** **Strongest fit.** Career is an asynchronous preparation & document workspace (pre-interview / post-interview, weekly/monthly cadence); Live is a real-time low-latency call instrument. Top-level segmented navigation (`Live` | `Career`) gives 1-click access without implying Career happens mid-sentence during a call, and eliminates Career's duplicate `<header>`.
- **Option C — Move Career under Settings:** **Rejected.** Master CV editing, STAR interview prep, and tailored resume generation are core user workflows, not app preferences. Burying them in Settings alongside scroll/hotkey toggles degrades discoverability and bloats Settings (`already 13 sections`).
- **Option D — Contextual Career only via Prep & Profile:** Splits cohesive CV + Interview Prep + Memory governance workflows apart without solving where CV editing/versioning lives.

### Recommended Information Architecture (Flat, 2 Workspaces + Utility Settings)
1. **Top-Level Workspaces (1-click in Main App Shell Header):**
   - **Live Session** (`LivePanel` + inline lightweight **Call Context** drawer/popover for temporary *Session focus & Interview Prep talking points* — moving active call focus out of buried Settings -> Context!).
   - **Career** (`CareerWorkspace`: `CV`, `Career profile`, `Interview prep`, `Career memory`, `Backup & sync` — single shell header owned by `ControlApp`, full light/dark token parity, live wired `onLoadIntoSessionContext` + `onResetCareer`).
2. **Application Configuration (`Settings` utility icon in top-right):**
   - Contains **AI Providers** (`ai`), **Audio & Input** (`audio` + `speech`), **Assistant Behaviour & Modes** (`behavior` + `modes`), **Privacy & Overlay**, **Appearance & General**, **Keyboard Shortcuts**, and **How Eave works**.
   - Keep `Profile` / `Saved context` either synced cleanly with Career or consolidated into Career (`Career profile` + `Career memory`) with a cross-link from Settings, eliminating the confusing "3 different places to paste resume/job info" problem (`Saved context notes`, `Persistent profile`, `Master CV`).

---

## H. Ideal Dashboard Design Across Real User States

### State A — First Launch (Not yet configured)
- **What appears:** Launch `OnboardingModal` (3 steps: AI Provider, Audio Check, Try Eave) cleanly over the quiet Live workspace. If dismissed (`Skip for now`), the Live workspace shows **one** clear warning banner/notice (`Connect an AI provider to start generating responses` + primary `Configure AI` button) and disabled/guarded `Start listening` prompt rather than claiming `• Ready`.
- **What stays hidden:** `"Setup 1 of 3"` chip, duplicate `"AI needed"` pill, `"• Ready"` label, `"• Idle"` pill, `"Mic: Enabled | Call: Enabled"` config pills.
- **Primary action:** `Connect AI provider` (inside Onboarding or empty canvas Notice).

### State B — Returning User, Ready to Interview (Configured previously)
- **What appears immediately:** Clean workspace in the user's last Conversation mode (`Interview v`), quiet readiness indicator (`Ready` + active mode/provider tooltip or audio-check popover trigger), compact empty Conversation pane (`Speech from your call will appear here`), bottom `Ask Eave anything` composer, and calm Answer canvas with **no onboarding progress counters**, max 2 mode-appropriate starter prompts, and shortcut hints (`Ctrl+Enter`, `Ctrl+\`).
- **What stays hidden:** `"Setup X of 3"`, `"AI connected"` duplicate pill, `"Idle"`, `"AI provider connected"`, `"Mic: Enabled | Call: Enabled"`, `"• Ready"` (since nothing has been asked yet).
- **Primary action:** `Start listening` (top-right primary CTA).

### State C — Ready, Not Listening (Pre-call check / focus loaded)
- **What appears:** Same clean ready layout, plus if `SessionContext.focus` was loaded from Interview Prep or Quick Context, a compact dismissible **Context active** chip in the Conversation pane (`Session focus: Staff Backend @ Stripe · Edit`). Clicking the readiness pill opens a crisp `Audio & AI check` popover showing **only enabled channels** (`Mic` / `Call audio`) with live `LevelMeter` testing.
- **Primary action:** `Start listening`.

### State D — Active Interview (Listening & Receiving Speech)
- **What appears:**
  - **Header:** Workspace toggle remains calm/disabled or secondary; primary header controls show live listening indicator (`Listening` / `Transcribing…` + active channel indicator `Them` / `You`) + **`Pause`** + quiet **`End`** button.
  - **Left Pane (`~36%`):** Auto-scrolling live transcript (`Them` vs `You`), highlighting the active detected question; manual composer remains active at bottom; collapsible `Summary` chip only when rolling summary exists.
  - **Right Pane (`~64%`):** **1-line Question anchor** at top (`"Answering: Tell me about a time…"`), followed immediately by the **Latest Suggested Answer** with maximum visual hierarchy, post-answer actions (`Copy`, `Shorter`, `Regenerate`, `Propose insight`), and subordinate accordion for `Previous answers (N)`.
- **What stays hidden:** All empty-state greetings, starter prompts, shortcut rows, redundant `Idle`/`Ready` pills.
- **Primary action:** Reading the latest answer (hands-free auto-answer) or clicking **`Answer latest` (`Ctrl+Enter`)** / **`Pause`**.

### State E — AI Is Generating an Answer (`answering === true`)
- **What appears:**
  - Right pane header swaps `• Ready` / provider metadata for a calm status (`Thinking…` before first token -> `Generating…` while streaming) paired with an explicit **`Stop generating` (`Esc` or click)** button.
  - While `answer === ""`: clean 3-line skeleton loader under the **Question anchor** so the user knows *which* question is being answered.
  - As tokens stream: `AnswerMarkdown` streams lead paragraph first with subtle blinking caret; post-answer action row waits until completion so buttons don't shift under the cursor.
  - **On failure / timeout:** Inline `Notice` in the answer pane (and persistent `BannerStack` for auth/network failures) with **`Retry`** and **`Open AI settings`** actions without wiping previous answers.

### State F — Manual Question (Without Starting Audio)
- **What appears:** User types in `"Ask Eave anything"` and presses `Enter` (works directly from `idle`, `paused`, or `listening` states via `startManualSession()` + `askManual()`). Left pane adds `"You · Asked"` entry; right pane streams answer identically to State E under `"Answering: <question>"`. Header CTA stays `Start listening` (or `Resume` / `Pause`), avoiding audio hardware prompts when user only wants text help.
- **Primary action:** Typing + `Enter` in the composer.

### State G — Paused vs Ended Session
- **Paused (`sessionState === "active" && !listening`):**
  - **What appears:** Conversation transcript, rolling summary, and answers remain fully visible and interactive (`Copy`, `Regenerate`, `Ask Eave anything`, `Answer` per turn). Header displays subtle **`Paused`** status + Primary **`Resume listening`** button + secondary **`End session`** button. Overlay syncs `Paused` accurately instead of saying `"Ready"`.
- **Ended (`sessionState === "ended"`):**
  - Clear visual transition: audio stopped, session locked/summarized for review (until user clicks **`Start new session`** / **`Clear`**) **OR** cleanly transitions back to fresh ready state (State B) when user explicitly clears. Must never leave users wondering whether Eave is still recording or whether `Stop` erased their answers.

---

## I. Visual Design & Interaction Audit (Kanso / Shibui / Ma & Tokens)

1. **Broken CSS Typography System (Root Cause of Visual Flatness):**
   - [tailwind.config.cjs](file:///home/starnex/Documents/keet/tailwind.config.cjs#L71-L81) defines `fontSize.title1`..`caption2` using `var(--font-*)`.
   - [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L741-L749) re-declares `.font-display`..`.font-caption2` via `font: var(--font-*)` **after** `@tailwind utilities`.
   - In **Dark theme** (`:root` lines 136–144), `--font-*` tokens do not exist (only `--text-*` exist), and in **Light theme** (`[data-theme="light"]` lines 263–271) `--font-*` holds invalid `font:` shorthand values containing `letter-spacing` (`600 18px/1.3 -0.015em`) and no `font-family`.
   - **Effect (verified live):** Every dashboard text role collapses to `16px / weight 400`, destroying typographic hierarchy between headers (`18px`/`15px`), body (`13px`), and muted metadata (`11px`/`10px`).
2. **Broken Dark/Light Token Parity (`--bg-*` vs `--color-bg-*`, `--shadow-*`, `--motion-*`):**
   - `:root` defines `--transition-fast/normal/slow` ([index.css:119-121](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L119-L121)) while `.animate-*` & `.transition-*` use `--motion-fast/base/instant` (only defined in Light mode lines 248–250).
   - `:root` defines `--shadow-sm/md/lg/xl` while `ui.tsx` & `.shadow-surface` / `.shadow-float` use `--shadow-surface` and `--shadow-float` (only defined in Light mode lines 233–234).
   - Light mode does NOT override `--color-bg-*` / `--color-text-*`, breaking [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx) and [tokens.ts](file:///home/starnex/Documents/keet/src/renderer/src/lib/tokens.ts) into dark-on-light contrast mismatch (`CAREER_LIGHT_CHECK: outerBg rgb(246,246,250), careerBg rgb(16,18,24)`).
3. **Tailwind/CSS Utility Mismatches:**
   - [ui.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx) references `h-switch-track-h`, `w-switch-track-w`, `h-switch-thumb`, `h-status-dot`, `w-status-dot`, `px-space-3.5`, `gap-space-0.5`, `gap-space-1.5`, `gap-space-2.5` — none exist in `tailwind.config.cjs` or `index.css`.
   - `.rounded-lg` in [index.css:708](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L708) overrides Tailwind's `rounded-lg` (`8px`) with `16px` (`--radius-lg`), bloating small `IconButton`s, chips, and composer corners.
4. **Header Overflow & Narrow Window Collisions (`760×540`):**
   - `<header overflow-hidden>` clips all anchored `<Popover>` menus (`SetupPopover`, Conversation mode listbox).
   - At `760px` (`CONTROL_MIN_WIDTH`), the right-hand `shrink-0` button group forces `Setup 0 of 3` (`left: 124`) to overlap `118px` over `Conversation mode: Interview` (`right: 242`).
5. **Visual Noise vs Kanso / Shibui / Ma:**
   - The empty-state canvas contains a stacked set of **6 rounded pills/cards** (`Idle`, `AI provider connected`, `Mic: Enabled | Call: Enabled`, plus 3 large arrow prompt cards) below an already busy 6-item header bar (`Setup 1 of 3`, `AI connected`, `Career`, `Overlay`, `Settings`, `Start listening`). Removing redundant status badges and static generic cards restores true *Ma* (quiet breathing room) and keeps visual weight strictly on **Start listening**, **Conversation**, and **Suggested answer**.

---

## J. Technical & Performance Audit

Confirmed directly from the implementation:

1. **~23Hz Full-Panel Re-render Storm During Listening ([LivePanel.tsx:323-324](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L323-L324), [audio.ts:317,339](file:///home/starnex/Documents/keet/src/renderer/src/lib/audio.ts#L317)):**
   - Although [ControlApp.tsx:58](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L58) carefully isolates `micLevel` and `systemLevel` inside a `LiveAcousticBars` leaf component, `LivePanel.tsx` subscribes directly to `s.micLevel` and `s.systemLevel` at its root (`line 323-324`). `AudioEngine` uses `ScriptProcessorNode(4096)` firing `onLevel` ~11.7x/sec per channel (~23.4x/sec with Mic + System). Every buffer forces React reconciliation across the entire 1,307-line `LivePanel` (transcript items, `AnswerMarkdown`, `PreviousAnswerItem`s, `CommandPalette`, `Dialog`).
   - *Fix benefit:* Moving `LiveStatusCompound` (or its acoustic/speaking dots) into its own Zustand leaf component eliminates ~23 wasted full-workspace re-renders/sec.
2. **Per-Token Root Re-renders & Full Overlay IPC Serialization ([ControlApp.tsx:234-284](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L234-L284)):**
   - `ControlApp` subscribes to `transcript`, `answer`, `answering`, and `previousAnswers` just to call `window.keet.overlay.push(...)` inside a `useEffect`. Every single streamed token mutates `answer`, re-rendering the root `<ControlApp>` (header, tooltips, modals, `<LivePanel>`) AND cloning `previousAnswers.slice(0, 6)` across IPC.
   - *Fix benefit:* Subscribe via `useStore.subscribe(...)` outside React render (throttling/batching token deltas at ~16–33ms if needed) so streaming only re-renders `<AnswerMarkdown>` in `LivePanel`.
3. **Unmemoized Markdown Re-Parsing During Streaming ([AnswerMarkdown.tsx:29](file:///home/starnex/Documents/keet/src/renderer/src/components/AnswerMarkdown.tsx#L29), [md.ts:98](file:///home/starnex/Documents/keet/src/renderer/src/lib/md.ts#L98)):**
   - `AnswerMarkdown` executes `parseMarkdownBlocks(content)` (plus regex `parseInlineTokens` on every paragraph/list item) unmemoized on every render, compounded by the 23Hz `micLevel` re-render bug above. Even when `answer` isn't changing, speaking noise re-parses the entire markdown document 23 times/second.
   - *Fix benefit:* Wrap `parseMarkdownBlocks` in `useMemo(() => parseMarkdownBlocks(content), [content])` and `React.memo(AnswerMarkdown)` / `React.memo(PreviousAnswerItem)`.
4. **Pseudo-Virtualization (`VirtualList`) Reconciles All 200 DOM Nodes ([ui.tsx:1167-1192](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx#L1167-L1192)):**
   - `VirtualList` maps every transcript item (`<= 200`) into React elements on every render, relying solely on CSS `content-visibility: auto` for paint skipping. Combined with inline callbacks (`onClick={() => onAnswerText(...)}`) and `looksLikeQuestion(entry.text)` inside `renderItem` ([LivePanel.tsx:702-759](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L702-L759)), every turn re-evaluates in JS on every re-render.
   - *Fix benefit:* Memoize `TranscriptRow` with `React.memo` and extract `renderItem` / `itemKey` cleanly.
5. **Eager Heavy Bundle Imports & Always-Mounted Dialogs ([ControlApp.tsx:32-44, 633, 784](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L32-L44)):**
   - `CareerWorkspace` (with 15+ Career subcomponents, markdown exporters, and local analysis modules) and `SettingsPanel` (2,107 lines + `CvImportModal` + `HowEaveWorks`) are eagerly imported in `ControlApp.tsx`, bloating initial startup parse time for users opening Eave solely for a live interview.
   - `OnboardingModal` and `SetupPopover` stay mounted with `useStore` subscriptions and effects even when `open={false}`, and `CommandPalette` runs `useMemo` even when closed (`LivePanel.tsx:1186`). Lazy-loading secondary workspaces (`React.lazy` + `<Suspense>`) and conditionally rendering closed modals/popovers avoids unnecessary startup cost.
6. **Stale / Broken Interactive Bindings & Missing Cancel Shortcut:**
   - `CommandPalette` item `"open-career-workspace"` calls `window.keet.app.showControl()` instead of switching `view` to `"career"`.
   - `ControlApp.tsx:771-772` passes no-ops for `onLoadIntoSessionContext` and `onResetCareer`.
   - `LivePanel.tsx:513` only triggers `Cmd/Ctrl+Enter` when `!answer` (preventing hotkey follow-up/re-trigger on a new `"Them"` turn once a previous answer is still visible on screen!). Wait—notice that subtle UX trap: once Eave has answered Question 1 (`answer` is non-empty), if the interviewer asks Question 2 while `autoAnswer` is off, `hasOtherSpeakerTurn && !answering && !answer` at [LivePanel.tsx:515 & 873](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L515) evaluates to **`false`** — hiding `"Answer now"` AND disabling `Ctrl+Enter`!! The user *cannot* press `Ctrl+Enter` to answer Question 2 in manual mode unless they manually click the small `"Answer"` link on the left transcript! (`Pipeline.answerLatest()` supports answering the latest `"them"` remark anytime, so gating `Ctrl+Enter` on `!answer` instead of `!answering && lastThemText !== activeQuestion` is a real workflow defect!)
   - `Tooltip` in [ui.tsx:711](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx#L711) uses `React.cloneElement`, forwarding cleanly, and event listeners in `ControlApp`, `Pipeline`, `LivePanel`, `OverlayApp`, and `AudioEngine` have clean `return () => ...` teardowns (no major IPC listener leaks observed).

---

## K. Prioritised Findings Summary (Defects vs Design Opportunities)

### Defects (Broken behavior, data loss risk, or invisible UI)

| Severity | Type | Finding | Location |
|---|---|---|---|
| **Critical** | Defect | Header `<header overflow-hidden>` clips `Mode` dropdown (`444px`) and `SetupPopover` (`366px`) invisible at `y > 54px`. | [ControlApp.tsx:445,501,633](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L445), [ui.tsx:524](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx#L524) |
| **Critical** | Defect | `Cmd/Ctrl+Enter` and header `Answer now` button stop working after the 1st answer (`!answer` gate prevents answering Question #2 when `autoAnswer` is off). | [LivePanel.tsx:386,515,873](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L515) |
| **High** | Defect | Dark mode typography tokens (`--font-*`) missing + Light mode shorthands invalid CSS -> all dashboard headings/labels/buttons collapse to `16px / 400`. | [index.css:136-144,263-271,741-749](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L136), [tailwind.config.cjs:71-81](file:///home/starnex/Documents/keet/tailwind.config.cjs#L71) |
| **High** | Defect | `onLoadIntoSessionContext` & `onResetCareer` wired as `async () => {}` no-ops (fake success toast in Interview Prep; Reset Career fails silently). | [ControlApp.tsx:771-772](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L771) |
| **High** | Defect | At min width `760px`, right header `shrink-0` forces `Setup` chip to overlap `118px` across `Mode` dropdown; `<768px` stacks Conversation to `151px` total height. | [ControlApp.tsx:582](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L582), [LivePanel.tsx:586](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L586) |
| **High** | Defect | `"• Ready"` renders in Suggested Answer header even when AI provider is unconfigured (`!readiness.ready`); `"Mic: Enabled"` shows green dot even without hardware/permissions. | [LivePanel.tsx:862,1080-1096](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L862) |
| **High** | Defect | Career view renders 2 headers, mislabels Settings button as `"Open overlay"`, stays dark in Light mode, and breaks `⌘K` `"Open Career Workspace"`. | [CareerWorkspace.tsx:419-442](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx#L419), [LivePanel.tsx:460](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L460), [index.css:180-303](file:///home/starnex/Documents/keet/src/renderer/src/index.css#L180) |
| **Medium** | Defect | `LivePanel` subscribes to `micLevel`/`systemLevel` (~23Hz full-tree re-render) and `ControlApp` re-renders + serializes overlay payload on every LLM token. | [LivePanel.tsx:323-324](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx#L323), [ControlApp.tsx:234-284](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx#L234) |
| **Medium** | Defect | Literal `<strong>Generate stories</strong>` rendered as raw HTML tags in `InterviewPrepWorkspace` empty description; unmapped Tailwind utilities (`h-btn-xs`, `h-status-dot`, `h-switch-*`) + `rounded-lg: 16px` override. | [InterviewPrepWorkspace.tsx:272](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx#L272), [ui.tsx:123,412,1052](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx#L123) |

### Design Opportunities (UX clarity, IA, visual restraint)

| Severity | Type | Opportunity |
|---|---|---|
| **High** | Design | Replace permanent `"Setup 1 of 3"` + duplicate `"AI connected"` with one honest contextual readiness/audio-check trigger; keep 3-step onboarding strictly inside first-run modal. |
| **High** | Design | Align transport labels & lifecycle with `Pipeline`: **Start listening** -> **Pause** + **End**; **Paused** state shows **Resume** + **End** (distinct from destructive clear) and syncs `Paused` to Floating Overlay. |
| **High** | Design | Add an explicit **Stop generating (Cancel)** control when `answering === true` and display the **1-line Question anchor** above the active answer in Control Window (matching Overlay parity). |
| **High** | Design | Establish clean workspace navigation (`Live` \| `Career` on left + utility `Overlay` / `Settings` + primary `Start listening` on right) and expose active `Session focus` directly from Live instead of burying it in Settings. |
| **Medium** | Design | Remove the 3 static `EXAMPLE_QUESTIONS` cards during active calls & replace pre-session suggestions with 2 compact mode-specific starter prompts (zero background AI calls). |
| **Medium** | Design | Strip redundant `Idle` / `AI provider connected` / `Mic: Enabled` badge stack from the right empty canvas to restore calm whitespace (*Ma*) and remove `min-w-[200px]` hidden spacer in Conversation header. |
| **Low** | Performance | Lazy-load `CareerWorkspace` and `SettingsPanel`, memoize `AnswerMarkdown` + transcript rows, and decouple `OverlayApp` sync push from React render cycle. |

---

## L. Proposed Dashboard Hierarchy (Top to Bottom)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ HEADER (52-54px, overflow: visible)                                         │
│ [Eave]  [ Live | Career ]   [Mode: Interview v]   ...   [Ready · Audio v]   │
│         ^ Workspace switch   ^ Live only           [PiP] [Settings] [Start] │
├─────────────────────────────────────────────────────────────────────────────┤
│ CONTEXTUAL BANNER STACK (hidden unless actionable error/warning or unlock)  │
├──────────────────────────────┬──────────────────────────────────────────────┤
│ CONVERSATION (~36%, min 300) │ SUGGESTED ANSWER (~64%, primary focus)       │
│ Header: "Conversation"       │ Header: "Suggested answer"   [Stop/Answer]   │
│   [Session focus pill] [cp]  │         (Provider/Latency muted on right)    │
│                              │                                              │
│ Transcript Feed              │ Active State:                                │
│  - Them / You turns          │  - 1-line Question anchor ("Answering: ...") │
│  - Active Question highlight │  - Streamed AnswerMarkdown (lead emphasis)   │
│  - Inline per-turn [Answer]  │  - Actions: [Copy] [Shorter] [Regen] [+Mem]  │
│  - Optional [Summary v] chip │  - Subordinate: [Previous answers (N)]       │
│                              │                                              │
│                              │ Empty Ready State (Calm):                    │
│                              │  - Centered mark + mode-specific greeting    │
│                              │  - Optional 2 compact mode starters          │
│                              │  - Compact Ctrl+Enter / Ctrl+\ hint          │
│                              │  - (If unconfigured: single Setup notice)    │
│ Composer (fixed bottom)      │                                              │
│ [ Ask Eave anything    (↑) ] │                                              │
└──────────────────────────────┴──────────────────────────────────────────────┘
```

- **Header:** Brand mark (`Eave`) + clean segmented workspace switch (`Live` | `Career`) + `Conversation mode` dropdown (when in `Live`). Right cluster: single compact Readiness/Audio Check pill (`Ready` / `Check audio` / `AI setup needed`), Overlay toggle (reflecting live `aria-pressed`), Settings button, and Primary Session CTACluster (`Start listening` -> `Pause` + `End` -> `Resume` + `End`).
- **Session controls & Readiness indicators:** Audio channel activity (`Them` / `You` + subtle bars) shown in **one** spot while actively listening (next to `Pause` or inside Conversation header—not duplicated in both). Pre-call readiness popover checks *only enabled* audio channels.
- **Conversation area & Manual composer:** Transcript stays clean (`Speech from your call will appear here` when empty); `"Session focus"` quick pill lets users attach/edit temporary call context without opening Settings -> Context. `"Ask Eave anything"` remains permanently docked at the bottom of the Conversation pane.
- **Suggested answer area:** Visually dominant reading column with 1-line Question anchor, streamed answer, **Stop generating** while active, post-answer tools (`Copy`, `Shorter`, `Regenerate`, `Propose insight`), and collapsed `Previous answers`.

---

## M. Prioritised Implementation Roadmap

| Phase | Goal | Specific Changes & Target Files | Dependencies |
|---|---|---|---|
| **1. Immediate Dashboard & Bug Fixes** | Fix broken menus, broken hotkeys, false Ready states, and typography collapse. | - Remove `overflow-hidden` on `<header>` (or portal `Popover` via `createPortal`) in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), [ui.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/ui.tsx).<br>- Unify `--font-*`, `--color-*`, `--shadow-*`, `--motion-*`, `rounded-lg`, and missing utility classes in [index.css](file:///home/starnex/Documents/keet/src/renderer/src/index.css), [tailwind.config.cjs](file:///home/starnex/Documents/keet/tailwind.config.cjs).<br>- Fix `Ctrl+Enter` / `Answer now` gate when an earlier answer is displayed (`!answering` + latest question check) in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).<br>- Fix `"• Ready"` showing when `!readiness.ready`; remove redundant empty-state status stack & `min-w-[200px]` spacer in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx). | None (highest ROI first step) |
| **2. Navigation & Information Architecture** | Unify top-level shell (`Live \| Career \| Settings`), fix broken Career callbacks, remove double header. | - Add `Live \| Career` segmented switcher in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx); remove secondary `<header>` and mislabeled Overlay/Settings button from [CareerWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/CareerWorkspace.tsx).<br>- Wire real `onLoadIntoSessionContext` (`useStore.getState().setSessionContext(...)`) and `onResetCareer` (`window.keet.career.reset()`) in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx).<br>- Fix `CommandPalette` `"Open Career Workspace"` action in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).<br>- Remove literal `<strong>` markup string in [InterviewPrepWorkspace.tsx](file:///home/starnex/Documents/keet/src/renderer/src/career/InterviewPrepWorkspace.tsx). | Phase 1 CSS parity for Career light mode |
| **3. Session Interaction & Readiness** | Replace `"Setup X of 3"` with honest Readiness check; align Pause/Resume/End/Cancel controls. | - Replace `"Setup X of 3"` + `"AI connected"` with single contextual Readiness / Pre-call Audio Check pill ([ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx), [SetupPopover.tsx](file:///home/starnex/Documents/keet/src/components/SetupPopover.tsx)) respecting disabled channels.<br>- Distinguish `Start listening` / `Pause` + `End` / `Resume` + `End`, expose `cancelAnswer()` on [Pipeline](file:///home/starnex/Documents/keet/src/renderer/src/lib/pipeline.ts), add `Stop generating` button in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).<br>- Sync `Paused` state & `lastQuestion` cleanly across [OverlayApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/overlay/OverlayApp.tsx) and [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx); add optional `Session focus` quick drawer in Live. | Phase 1 popover fix |
| **4. Context-Aware Starters** | Replace hardcoded trio with lightweight mode-aware starters shown only before a session. | - Replace `EXAMPLE_QUESTIONS` with `PERSONA_STARTERS[activeMode]` (max 2 concise prompts, hidden as soon as `transcript.length > 0` or `sessionState === "active"` or `!readiness.ready`) in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx). | Phase 1 |
| **5. Responsive & Visual Polish** | Prevent `760px` header overlap and `<768px` crushed Conversation pane. | - Allow responsive header wrapping/compact labels below `900px` and convert `<768px` stacked mode into resizable or tabbed (`Answer` / `Transcript`) view in [ControlApp.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/ControlApp.tsx) & [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx).<br>- Add visible 1-line `Question` anchor above Suggested Answer in [LivePanel.tsx](file:///home/starnex/Documents/keet/src/renderer/src/control/LivePanel.tsx). | Phases 1–3 |
| **6. Performance & Accessibility Hardening** | Eliminate 23Hz audio-meter and per-token root re-renders; reduce startup bundle weight. | - Isolate `micLevel`/`systemLevel` into leaf `AudioChannelDots` component; move `window.keet.overlay.push` from `ControlApp` render to `useStore.subscribe`.<br>- Wrap `parseMarkdownBlocks` in `useMemo` inside [AnswerMarkdown.tsx](file:///home/starnex/Documents/keet/src/renderer/src/components/AnswerMarkdown.tsx); memoize transcript items.<br>- Lazy-load `CareerWorkspace` & `SettingsPanel` (`React.lazy`); conditionally mount closed `OnboardingModal`, `SetupPopover`, and `CommandPalette`; bind real overlay visibility to `aria-pressed`. | Independent of Phases 2–5 |
