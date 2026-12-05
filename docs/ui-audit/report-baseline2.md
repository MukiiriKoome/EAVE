# UI audit: baseline2

Total violations: 744

## Totals by rule
- button-padding: 315
- tracked-uppercase: 72
- icon-label-gap: 71
- sparkle-icon: 71
- input-no-visible-label: 44
- low-contrast: 33
- keycap-padding: 25
- title-case-label: 25
- uniform-weight: 18
- shell-scrolls: 14
- button-height-variance: 11
- textarea-too-short: 11
- layout-shift-on-open: 10
- placeholder-truncated: 10
- text-clipped: 6
- card-in-card: 5
- menu-outside-viewport: 2
- border-everywhere: 1

## Global
- none

## session@1280x800
Metrics: {"buttons":12,"buttonHeights":[16,28,32,36,44,66],"radii":[0,10,16,9999],"fontSizes":{"16":25},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.17}

- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [icon-label-gap] button.relative.inline-flex "Start listening": gap 0px (need >= 6)
- [button-height-variance] body "EaveInterviewSetup 1 of 3AI connectedCar": distinct heights: 32, 28, 36, 16, 44, 66
- [input-no-visible-label] input.h-7.min-w-0 "Ask Eave anything": no <label>; placeholder is acting as label
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Enter key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Backslash key": padding 0px/0px
- [uniform-weight] body "EaveInterviewSetup 1 of 3AI connectedCar": only weight 400 used; headings and labels need hierarchy

## mode-menu@1280x800
Metrics: {"buttons":18,"buttonHeights":[16,28,32,36,44,66,114,138],"radii":[0,10,16,9999],"fontSizes":{"16":38},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.13}

- [layout-shift-on-open] "Setup 1 of 3": moved -6px horizontally
- [layout-shift-on-open] "Career": moved -6px horizontally
- [layout-shift-on-open] "Toggle floating assistant": moved -6px horizontally
- [layout-shift-on-open] "Settings": moved -6px horizontally
- [layout-shift-on-open] "Start listening": moved -6px horizontally
- [menu-outside-viewport] div.animate-popover: top 51, bottom 831, window height 760
- [shell-scrolls] body "EaveInterviewConversation modeInterviewH": document 1114x831 vs window 1120x760
- [button-padding] button.flex.w-full "InterviewHelps formulate clear, natural ": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "MeetingHelps understand discussion point": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "SalesHelps with customer conversations, ": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "CodingGives concise technical approaches": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "LectureExplains complex topics in plain ": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "CustomFollows your own custom system ins": inset left 10px, right 10px (need >= 12)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [icon-label-gap] button.relative.inline-flex "Start listening": gap 0px (need >= 6)
- [button-height-variance] body "EaveInterviewConversation modeInterviewH": distinct heights: 32, 138, 114, 28, 36, 16, 44, 66
- [input-no-visible-label] input.h-7.min-w-0 "Ask Eave anything": no <label>; placeholder is acting as label
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Enter key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Backslash key": padding 0px/0px
- [low-contrast] div.px-2.5.pb-1.5 "Conversation mode": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Helps understand discussion points, form": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Helps with customer conversations, objec": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Gives concise technical approaches, clea": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Explains complex topics in plain languag": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Follows your own custom system instructi": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Helps formulate clear, natural answers t": 4.46:1 at 16px (need 4.5:1)
- [uniform-weight] body "EaveInterviewConversation modeInterviewH": only weight 400 used; headings and labels need hierarchy

## setup-popover@1280x800
Metrics: {"buttons":18,"buttonHeights":[16,28,32,36,44,52,66],"radii":[0,10,16,9999],"fontSizes":{"16":38},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.2}

- [button-padding] button.relative.inline-flex "Change": inset left 11px, right 11px (need >= 12)
- [button-padding] button.relative.inline-flex "Test": inset left 11px, right 11px (need >= 12)
- [button-padding] button.relative.inline-flex "Test": inset left 11px, right 11px (need >= 12)
- [button-padding] button.flex.w-full "Audio devices & diagnostics": inset left 0px, right 0px (need >= 12)
- [button-padding] button.mt-1.5.flex "Open 3-step setup guide": inset left 0px, right 0px (need >= 12)
- [button-padding] button.mt-1.5.flex "Hide all Eave windows (restore from tray": inset left 0px, right 0px (need >= 12)
- [icon-label-gap] button.mt-1.5.flex "Hide all Eave windows (restore from tray": gap 1px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [icon-label-gap] button.relative.inline-flex "Start listening": gap 0px (need >= 6)
- [button-height-variance] body "EaveInterviewSetup 1 of 3Before you star": distinct heights: 32, 28, 52, 36, 16, 44, 66
- [input-no-visible-label] input.h-7.min-w-0 "Ask Eave anything": no <label>; placeholder is acting as label
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Enter key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Backslash key": padding 0px/0px
- [low-contrast] div.px-3.5.pb-2 "Before you start": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.truncate.font-caption1 "Groq · qwen/qwen3.8-27b": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.truncate.font-caption1 "Not tested": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.truncate.font-caption1 "Not tested": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] span "Audio devices & diagnostics": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] span "Hide all Eave windows (restore from tray": 4.39:1 at 16px (need 4.5:1)
- [uniform-weight] body "EaveInterviewSetup 1 of 3Before you star": only weight 400 used; headings and labels need hierarchy

## career-overview@1280x800
Metrics: {"buttons":17,"buttonHeights":[28,34,36,166],"radii":[10,16],"fontSizes":{"16":34},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.15}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Import your CV": gap 0px (need >= 6)
- [title-case-label] button.group.rounded-lg "My Career ProfileInspect and edit struct": use sentence case
- [title-case-label] button.group.rounded-lg "Resume StudioRun heuristic ATS checks, r": use sentence case
- [title-case-label] button.group.rounded-lg "Job Match & TailoringAnalyze a job posti": use sentence case
- [title-case-label] button.group.rounded-lg "Applications, Versions & OffersManage Ma": use sentence case
- [button-height-variance] body "SessionCareerOverviewMy Career ProfileRe": distinct heights: 28, 36, 34, 166
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## career-my-career-profile@1280x800
Metrics: {"buttons":21,"buttonHeights":[28,34,36],"radii":[10,16],"fontSizes":{"16":36},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.31}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [button-padding] button.relative.inline-flex "Import CV (.pdf/.docx/.txt)": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Import CV (.pdf/.docx/.txt)": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Build Master CV": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Build Master CV": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Sync to Persistent Profile": inset left 1px, right 1px (need >= 12)
- [title-case-label] button.relative.inline-flex "Sync to Persistent Profile": use sentence case
- [button-padding] button.relative.inline-flex "Export JSON backup": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Export JSON backup": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Restore JSON backup": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Add": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Add": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Add Skill": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Add Skill": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Add Metric": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Add Metric": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Add Education": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Add Education": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Add": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Add": gap 0px (need >= 6)
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "e.g. Senior Backend Engineer · Payments " needs 482px, has 365px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "e.g. Remote-first, Hybrid Nairobi, Finte" needs 369px, has 367px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Skill (e.g. TypeScript)" needs 161px, has 94px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Optional evidence (e.g. Production servi" needs 389px, has 350px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Metric (e.g. API p99 latency)" needs 216px, has 158px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Value (e.g. 420ms -> 95ms)" needs 210px, has 158px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Degree / Award" needs 117px, has 94px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [border-everywhere] body "SessionCareerOverviewMy Career ProfileRe": 31% of boxes have borders (target under 25%)

## career-resume-studio@1280x800
Metrics: {"buttons":17,"buttonHeights":[28,34,36],"radii":[10,16],"fontSizes":{"16":22},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.15}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [button-padding] button.relative.inline-flex "Run Local ATS & Metrics Check": inset left 1px, right 1px (need >= 12)
- [title-case-label] button.relative.inline-flex "Run Local ATS & Metrics Check": use sentence case
- [button-padding] button.relative.inline-flex "Save Snapshot": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Export .md": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Export .md": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Export ATS .html": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Export .txt": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Run Selected Workflow": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Run Selected Workflow": gap 0px (need >= 6)
- [title-case-label] button.relative.inline-flex "Run Selected Workflow": use sentence case
- [sparkle-icon] button.relative.inline-flex "Run Selected Workflow": AI sparkle glyph on a button
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Optional focus instructions (e.g. tighte" needs 511px, has 367px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## career-job-match@1280x800
Metrics: {"buttons":16,"buttonHeights":[28,34,36],"radii":[10,16],"fontSizes":{"16":19},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.17}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [button-padding] button.relative.inline-flex "Import JD file (.pdf/.docx/.txt)": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Import JD file (.pdf/.docx/.txt)": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Use in Live Interview Session": inset left 1px, right 1px (need >= 12)
- [title-case-label] button.relative.inline-flex "Use in Live Interview Session": use sentence case
- [button-padding] button.relative.inline-flex "Analyze Locally": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "AI Deep Analysis": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "AI Deep Analysis": gap 0px (need >= 6)
- [title-case-label] button.relative.inline-flex "AI Deep Analysis": use sentence case
- [sparkle-icon] button.relative.inline-flex "AI Deep Analysis": AI sparkle glyph on a button
- [button-padding] button.relative.inline-flex "Generate Tailored Resume": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Generate Tailored Resume": gap 0px (need >= 6)
- [title-case-label] button.relative.inline-flex "Generate Tailored Resume": use sentence case
- [sparkle-icon] button.relative.inline-flex "Generate Tailored Resume": AI sparkle glyph on a button
- [placeholder-truncated] input.w-full.rounded-lg: "Role title (e.g. Senior Backend Engineer" needs 304px, has 233px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [placeholder-truncated] input.w-full.rounded-lg: "Country / Market (e.g. Kenya, Remote)" needs 290px, has 233px
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## career-applications-versions@1280x800
Metrics: {"buttons":17,"buttonHeights":[28,32,34,36],"radii":[10,16],"fontSizes":{"16":23},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.08}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [button-padding] button.inline-flex.items-center "Versions (0)": inset left 0px, right 0px (need >= 12)
- [button-padding] button.inline-flex.items-center "Cover Letter": inset left 0px, right 0px (need >= 12)
- [button-padding] button.inline-flex.items-center "LinkedIn": inset left 0px, right 0px (need >= 12)
- [button-padding] button.inline-flex.items-center "Case Studies": inset left 0px, right 0px (need >= 12)
- [button-padding] button.inline-flex.items-center "References": inset left 0px, right 0px (need >= 12)
- [button-padding] button.inline-flex.items-center "Offers & Negotiation": inset left 0px, right 0px (need >= 12)
- [button-height-variance] body "SessionCareerOverviewMy Career ProfileRe": distinct heights: 28, 36, 34, 32
- [text-clipped] span.sr-only "Notice:": content 54px in 1px box
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [card-in-card] div.flex.flex-wrap "Notice: No resume versions saved yet. Im": bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph

## career-interview-prep@1280x800
Metrics: {"buttons":12,"buttonHeights":[28,34,36],"radii":[10,16],"fontSizes":{"16":15},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.16}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [button-padding] button.relative.inline-flex "Generate STAR Stories & Practice Questio": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Generate STAR Stories & Practice Questio": gap 0px (need >= 6)
- [title-case-label] button.relative.inline-flex "Generate STAR Stories & Practice Questio": use sentence case
- [sparkle-icon] button.relative.inline-flex "Generate STAR Stories & Practice Questio": AI sparkle glyph on a button
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## career-career-memory@1280x800
Metrics: {"buttons":20,"buttonHeights":[2,28,34,36],"radii":[10,16,9999],"fontSizes":{"16":35},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.2}

- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.flex.items-center "Overview": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "My Career Profile": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.items-center "My Career Profile": use sentence case
- [button-padding] button.flex.items-center "Resume Studio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Job Match": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Applications & Versions": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.items-center "Interview Prep": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.items-center "Interview Prep": AI sparkle glyph on a button
- [button-padding] button.flex.items-center "Career Memory": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Groq · qwen/qwen3.8-27bReady": inset left 5px, right 5px (need >= 12)
- [button-padding] button.relative.inline-flex "Reset All Career Data": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Reset All Career Data": gap 0px (need >= 6)
- [title-case-label] button.relative.inline-flex "Reset All Career Data": use sentence case
- [button-height-variance] body "SessionCareerOverviewMy Career ProfileRe": distinct heights: 28, 36, 34, 2
- [text-clipped] span.sr-only "Notice:": content 54px in 1px box
- [uniform-weight] body "SessionCareerOverviewMy Career ProfileRe": only weight 400 used; headings and labels need hierarchy
- [card-in-card] div.flex.flex-wrap "Notice: No pending suggestions. You can ": bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph

## settings-general@1280x800
Metrics: {"buttons":19,"buttonHeights":[28,36],"radii":[10,16],"fontSizes":{"16":36},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.13}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [button-padding] button.relative.inline-flex "Open setup guide": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Reset settings": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Reset settings": gap 0px (need >= 6)
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [uniform-weight] body "SessionSettingsCareerWorkspaceGeneralApp": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-appearance@1280x800
Metrics: {"buttons":20,"buttonHeights":[2,28,36,123],"radii":[10,16,9999],"fontSizes":{"16":40},"fontWeights":[400,500],"titleLeft":null,"borderedRatio":0.11}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [icon-label-gap] button.rounded-lg.border "DarkDeep navy & soft lavender": gap -36px (need >= 6)
- [icon-label-gap] button.rounded-lg.border "LightCool alabaster & crisp ink": gap -37px (need >= 6)
- [icon-label-gap] button.rounded-lg.border "SystemMatches your OS theme": gap -56px (need >= 6)
- [button-height-variance] body "SessionSettingsCareerWorkspaceGeneralApp": distinct heights: 28, 36, 123, 2
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [low-contrast] div.mt-0.5.font-caption2 "Deep navy & soft lavender": 4.46:1 at 16px (need 4.5:1)
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-ai-providers@1280x800
Metrics: {"buttons":35,"buttonHeights":[16,28,34,36,44,46,50],"radii":[0,4,10,16],"fontSizes":{"16":81},"fontWeights":[400,600],"titleLeft":null,"borderedRatio":0.2}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [button-padding] button.inline-flex.items-center "Website": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Website": gap 4px (need >= 6)
- [button-padding] button.inline-flex.items-center "Groq Console": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Groq Console": gap 4px (need >= 6)
- [button-padding] button.inline-flex.items-center "Groq Console": inset left 4px, right 4px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Groq Console": gap 4px (need >= 6)
- [button-padding] button.relative.inline-flex "Replace": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Disconnect": inset left 1px, right 1px (need >= 12)
- [button-padding] button.relative.inline-flex "Refresh models": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Refresh models": gap 0px (need >= 6)
- [button-height-variance] body "SessionSettingsCareerWorkspaceGeneralApp": distinct heights: 28, 36, 50, 46, 34, 16, 44
- [input-no-visible-label] input.w-full.rounded-lg "Groq discovered models": no <label>; placeholder is acting as label
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [low-contrast] span.rounded.bg-bg-elevated "Ready": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] span.rounded.bg-bg-elevated "Ready": 4.39:1 at 16px (need 4.5:1)
- [card-in-card] div.rounded-lg.p-card "Groq API keyGroq ConsoleStored in main p": bordered card inside bordered card
- [card-in-card] div.rounded-lg.border "Provider health (reachability & auth onl": bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-conversation-modes@1280x800
Metrics: {"buttons":22,"buttonHeights":[28,36,366,390,414],"radii":[10,16],"fontSizes":{"16":86},"fontWeights":[400,500],"titleLeft":null,"borderedRatio":0.09}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [title-case-label] button.flex.flex-col "InterviewActiveHelps formulate clear, na": use sentence case
- [title-case-label] button.flex.flex-col "MeetingHelps understand discussion point": use sentence case
- [title-case-label] button.flex.flex-col "SalesHelps with customer conversations, ": use sentence case
- [title-case-label] button.flex.flex-col "CodingGives concise technical approaches": use sentence case
- [title-case-label] button.flex.flex-col "LectureExplains complex topics in plain ": use sentence case
- [title-case-label] button.flex.flex-col "CustomFollows your own custom system ins": use sentence case
- [button-height-variance] body "SessionSettingsCareerWorkspaceGeneralApp": distinct heights: 28, 36, 414, 390, 366
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [low-contrast] div "Output: Concise, first-person talking po": 4.46:1 at 16px (need 4.5:1)
- [low-contrast] div "Example: "Tell me about a time you handl": 4.46:1 at 16px (need 4.5:1)
- [low-contrast] div "Profile: Role / occupation, Professional": 4.46:1 at 16px (need 4.5:1)
- [low-contrast] div "Saved context: Role, Resume / CV, Job de": 4.46:1 at 16px (need 4.5:1)
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-audio@1280x800
Metrics: {"buttons":20,"buttonHeights":[2,28,36],"radii":[10,16,9999],"fontSizes":{"16":69},"fontWeights":[400,500],"titleLeft":null,"borderedRatio":0.1}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [button-padding] button.relative.inline-flex "Test microphone": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Test microphone": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Test call audio": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Test call audio": gap 0px (need >= 6)
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-speech-recognition@1280x800
Metrics: {"buttons":16,"buttonHeights":[28,36],"radii":[10,16],"fontSizes":{"16":29},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.13}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [uniform-weight] body "SessionSettingsCareerWorkspaceGeneralApp": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-profile@1280x800
Metrics: {"buttons":19,"buttonHeights":[28,36],"radii":[10,16],"fontSizes":{"16":42},"fontWeights":[400,600],"titleLeft":null,"borderedRatio":0.16}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [button-padding] button.relative.inline-flex "Import CV / Resume": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Import CV / Resume": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Import CV / Resume": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Import CV / Resume": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Save profile": inset left 1px, right 1px (need >= 12)
- [input-no-visible-label] input.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [text-clipped] span.sr-only "Notice:": content 54px in 1px box
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-session-context@1280x800
Metrics: {"buttons":16,"buttonHeights":[28,36],"radii":[10,16],"fontSizes":{"16":30},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.13}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [text-clipped] span.sr-only "Notice:": content 54px in 1px box
- [uniform-weight] body "SessionSettingsCareerWorkspaceGeneralApp": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-saved-context@1280x800
Metrics: {"buttons":16,"buttonHeights":[28,36],"radii":[10,16],"fontSizes":{"16":30},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.15}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [textarea-too-short] textarea.w-full.rounded-lg: 36px tall (need >= 96)
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [text-clipped] span.sr-only "Notice:": content 54px in 1px box
- [uniform-weight] body "SessionSettingsCareerWorkspaceGeneralApp": only weight 400 used; headings and labels need hierarchy
- [card-in-card] div.flex.flex-wrap "Notice: Everything below stays local and": bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-assistant-behaviour@1280x800
Metrics: {"buttons":18,"buttonHeights":[2,28,36],"radii":[10,16,9999],"fontSizes":{"16":32},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.12}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [uniform-weight] body "SessionSettingsCareerWorkspaceGeneralApp": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-privacy@1280x800
Metrics: {"buttons":21,"buttonHeights":[2,28,36],"radii":[10,16,9999],"fontSizes":{"16":51},"fontWeights":[400,600],"titleLeft":null,"borderedRatio":0.15}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [button-padding] button.relative.inline-flex "Hide all windows": inset left 1px, right 1px (need >= 12)
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [text-clipped] span.sr-only "Warning:": content 68px in 1px box
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-keyboard-shortcuts@1280x800
Metrics: {"buttons":16,"buttonHeights":[28,36],"radii":[10,16],"fontSizes":{"16":44},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.12}

- [shell-scrolls] body "SessionSettingsCareerWorkspaceGeneralApp": document 1114x860 vs window 1120x760
- [button-padding] button.relative.inline-flex "Session": inset left 1px, right 1px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Session": gap 0px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [button-padding] button.flex.w-full "General": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Appearance": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "AI providers": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Conversation modes": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Conversation modes": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Audio": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Speech recognition": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Profile": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Session context": inset left 4px, right 4px (need >= 12)
- [sparkle-icon] button.flex.w-full "Session context": AI sparkle glyph on a button
- [button-padding] button.flex.w-full "Saved context": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Assistant behaviour": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Privacy": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "Keyboard shortcuts": inset left 4px, right 4px (need >= 12)
- [button-padding] button.flex.w-full "How Eave works": inset left 4px, right 4px (need >= 12)
- [keycap-padding] kbd.inline-flex.items-center "Ctrl / Cmd + \": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl / Cmd + Enter": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl / Cmd + Shift + C": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl / Cmd + Shift + H": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Enter": padding 0px/0px
- [tracked-uppercase] div.px-1.pb-0.5 "Workspace": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "AI": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Input": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Context": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Preferences": uppercase with letter-spacing
- [tracked-uppercase] div.px-1.pb-0.5 "Help": uppercase with letter-spacing
- [uniform-weight] body "SessionSettingsCareerWorkspaceGeneralApp": only weight 400 used; headings and labels need hierarchy
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## mode-menu@900x600
Metrics: {"buttons":18,"buttonHeights":[16,28,32,36,44,66,114,138],"radii":[0,10,16,9999],"fontSizes":{"16":38},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.13}

- [layout-shift-on-open] "Setup 1 of 3": moved -6px horizontally
- [layout-shift-on-open] "Career": moved -6px horizontally
- [layout-shift-on-open] "Toggle floating assistant": moved -6px horizontally
- [layout-shift-on-open] "Settings": moved -6px horizontally
- [layout-shift-on-open] "Start listening": moved -6px horizontally
- [menu-outside-viewport] div.animate-popover: top 51, bottom 831, window height 760
- [shell-scrolls] body "EaveInterviewConversation modeInterviewH": document 1114x831 vs window 1120x760
- [button-padding] button.flex.w-full "InterviewHelps formulate clear, natural ": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "MeetingHelps understand discussion point": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "SalesHelps with customer conversations, ": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "CodingGives concise technical approaches": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "LectureExplains complex topics in plain ": inset left 10px, right 10px (need >= 12)
- [button-padding] button.flex.w-full "CustomFollows your own custom system ins": inset left 10px, right 10px (need >= 12)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [icon-label-gap] button.relative.inline-flex "Start listening": gap 0px (need >= 6)
- [button-height-variance] body "EaveInterviewConversation modeInterviewH": distinct heights: 32, 138, 114, 28, 36, 16, 44, 66
- [input-no-visible-label] input.h-7.min-w-0 "Ask Eave anything": no <label>; placeholder is acting as label
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Enter key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Backslash key": padding 0px/0px
- [low-contrast] div.px-2.5.pb-1.5 "Conversation mode": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Helps understand discussion points, form": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Helps with customer conversations, objec": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Gives concise technical approaches, clea": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Explains complex topics in plain languag": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Follows your own custom system instructi": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.mt-0.5.font-caption1 "Helps formulate clear, natural answers t": 4.46:1 at 16px (need 4.5:1)
- [uniform-weight] body "EaveInterviewConversation modeInterviewH": only weight 400 used; headings and labels need hierarchy

## setup-popover@900x600
Metrics: {"buttons":18,"buttonHeights":[16,28,32,36,44,52,66],"radii":[0,10,16,9999],"fontSizes":{"16":38},"fontWeights":[400],"titleLeft":null,"borderedRatio":0.2}

- [button-padding] button.relative.inline-flex "Change": inset left 11px, right 11px (need >= 12)
- [button-padding] button.relative.inline-flex "Test": inset left 11px, right 11px (need >= 12)
- [button-padding] button.relative.inline-flex "Test": inset left 11px, right 11px (need >= 12)
- [button-padding] button.flex.w-full "Audio devices & diagnostics": inset left 0px, right 0px (need >= 12)
- [button-padding] button.mt-1.5.flex "Open 3-step setup guide": inset left 0px, right 0px (need >= 12)
- [button-padding] button.mt-1.5.flex "Hide all Eave windows (restore from tray": inset left 0px, right 0px (need >= 12)
- [icon-label-gap] button.mt-1.5.flex "Hide all Eave windows (restore from tray": gap 1px (need >= 6)
- [button-padding] button.relative.inline-flex "Career": inset left 11px, right 11px (need >= 12)
- [icon-label-gap] button.relative.inline-flex "Career": gap 0px (need >= 6)
- [icon-label-gap] button.relative.inline-flex "Start listening": gap 0px (need >= 6)
- [button-height-variance] body "EaveInterviewSetup 1 of 3Before you star": distinct heights: 32, 28, 52, 36, 16, 44, 66
- [input-no-visible-label] input.h-7.min-w-0 "Ask Eave anything": no <label>; placeholder is acting as label
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Enter key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Ctrl key": padding 0px/0px
- [keycap-padding] kbd.inline-flex.items-center "Backslash key": padding 0px/0px
- [low-contrast] div.px-3.5.pb-2 "Before you start": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.truncate.font-caption1 "Groq · qwen/qwen3.8-27b": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.truncate.font-caption1 "Not tested": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] div.truncate.font-caption1 "Not tested": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] span "Audio devices & diagnostics": 4.39:1 at 16px (need 4.5:1)
- [low-contrast] span "Hide all Eave windows (restore from tray": 4.39:1 at 16px (need 4.5:1)
- [uniform-weight] body "EaveInterviewSetup 1 of 3Before you star": only weight 400 used; headings and labels need hierarchy
