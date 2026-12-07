# UI audit: wave6

Total violations: 137
Skipped screens: 0

## Totals by rule
- button-padding: 51
- title-case-label: 17
- card-in-card: 14
- sparkle-icon: 12
- input-no-visible-label: 10
- icon-label-gap: 9
- low-contrast: 8
- button-height-variance: 7
- radius-sprawl: 4
- layout-shift-on-open: 2
- menu-outside-viewport: 2
- shell-scrolls: 1

## Global
- none

## session@1280x800
Metrics: {"buttons":12,"buttonHeights":[22,23,28],"radii":[0,4,8,10,9999],"fontSizes":{"10":7,"11":7,"13":6,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.18}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "Conversation mode: Meeting": inset left 11px, right 11px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "AI not configured": inset left 11px, right 11px (need >= 12)
- [radius-sprawl] body "EaveLiveCareerMeetingAI not configuredSt": distinct radii on controls: 4, 8, 9999, 10, 0 (target: 6, 8, 12)

## mode-menu@1280x800
Metrics: {"buttons":18,"buttonHeights":[22,23,28,53],"radii":[0,4,8,10,9999],"fontSizes":{"10":7,"11":14,"13":12,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.13}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "Conversation mode: Meeting": inset left 11px, right 11px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "AI not configured": inset left 11px, right 11px (need >= 12)
- [button-height-variance] body "EaveLiveCareerMeetingAI not configuredSt": distinct heights: 23, 28, 22, 53
- [radius-sprawl] body "EaveLiveCareerMeetingAI not configuredSt": distinct radii on controls: 4, 8, 9999, 10, 0 (target: 6, 8, 12)

## setup-popover@1280x800
Metrics: {"buttons":32,"buttonHeights":[22,24,27,28,34,42],"radii":[4,8,10],"fontSizes":{"10":35,"11":10,"13":32,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.18}

- [layout-shift-on-open] "Toggle floating assistant": moved 173px horizontally
- [menu-outside-viewport] div.space-y-1: top 262, bottom 1128, window height 800
- [button-padding] button.inline-flex.items-center "Website": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Website": gap 4px (need >= 6)
- [button-padding] button.inline-flex.items-center "Anthropic Console": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Anthropic Console": gap 4px (need >= 6)
- [button-height-variance] body "LiveSettingsWorkspaceGeneralAppearanceAI": distinct heights: 28, 27, 42, 24, 22, 34
- [input-no-visible-label] input.w-full.rounded-lg "Anthropic (Claude) API key": no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg "Anthropic (Claude) model": no <label>; placeholder is acting as label
- [low-contrast] span.rounded.bg-bg-elevated "Ready": 4.39:1 at 10px (need 4.5:1)

## career-cv-studio@1280x800
Metrics: {"buttons":22,"buttonHeights":[23,28,52],"radii":[4,6,8,10],"fontSizes":{"10":13,"11":7,"13":16,"15":3},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.2}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-padding] button.relative.inline-flex "Preview": inset left 8px, right 8px (need >= 12)
- [button-padding] button.relative.inline-flex "Markdown": inset left 8px, right 8px (need >= 12)
- [sparkle-icon] button.relative.inline-flex "Improve": AI sparkle glyph on a button
- [title-case-label] button.relative.inline-flex "Practise in Interview Prep": use sentence case
- [sparkle-icon] button.relative.inline-flex "Practise in Interview Prep": AI sparkle glyph on a button
- [title-case-label] button.relative.inline-flex "Use in Live Interview": use sentence case
- [card-in-card] div.rounded-lg.border "1. Master CV & OriginalsYour main editab": bordered card inside bordered card
- [card-in-card] div.rounded-lg.border "2. Tailored VersionsCreate role-specific": bordered card inside bordered card
- [card-in-card] div.rounded-lg.border "3. Practice & Live HelpRehearse with a m": bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## career-interview-prep@1280x800
Metrics: {"buttons":15,"buttonHeights":[23,28,34],"radii":[4,6,8,10],"fontSizes":{"10":10,"11":18,"13":8,"15":1,"16":4,"18":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.18}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [sparkle-icon] button.relative.inline-flex "Suggest focus areas from JD": AI sparkle glyph on a button
- [button-padding] button.relative.inline-flex "All (0)": inset left 8px, right 8px (need >= 12)
- [button-padding] button.relative.inline-flex "Practice (0)": inset left 8px, right 8px (need >= 12)
- [button-padding] button.relative.inline-flex "Live (0)": inset left 8px, right 8px (need >= 12)
- [input-no-visible-label] input.w-full.rounded-lg "Assessment focus areas": no <label>; placeholder is acting as label
- [card-in-card] textarea.w-full.rounded-lg: bordered card inside bordered card
- [card-in-card] textarea.w-full.rounded-lg: bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph

## career-career-memory@1280x800
Metrics: {"buttons":19,"buttonHeights":[20,23,28,32],"radii":[4,8,10,9999],"fontSizes":{"10":13,"11":6,"13":13,"15":1,"16":7,"18":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.22}

- [shell-scrolls] body "EaveLiveCareerCV StudioInterview prepCar": document 1274x1023 vs window 1280x800
- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-height-variance] body "EaveLiveCareerCV StudioInterview prepCar": distinct heights: 23, 28, 20, 32

## career-backup-sync@1280x800
Metrics: {"buttons":14,"buttonHeights":[23,28],"radii":[4,8,10],"fontSizes":{"10":6,"11":8,"13":17,"15":2},"fontWeights":[400,500,600,700],"titleLeft":null,"borderedRatio":0.18}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [title-case-label] button.relative.inline-flex "Export Complete Archive (.zip)": use sentence case
- [title-case-label] button.relative.inline-flex "Clear Interview History": use sentence case
- [title-case-label] button.relative.inline-flex "Clear Career Memory": use sentence case
- [title-case-label] button.relative.inline-flex "Reset Career & Documents": use sentence case

## settings-general@1280x800
Metrics: {"buttons":19,"buttonHeights":[28,34],"radii":[8,10],"fontSizes":{"10":1,"11":12,"13":24,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.12}

- [title-case-label] button.relative.inline-flex "Reset Career & Documents": use sentence case

## settings-appearance@1280x800
Metrics: {"buttons":19,"buttonHeights":[20,28,85],"radii":[8,10,9999],"fontSizes":{"10":4,"11":13,"13":21,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.11}

- [icon-label-gap] button.rounded-lg.border "DarkDeep navy & soft lavender": gap -30px (need >= 6)
- [icon-label-gap] button.rounded-lg.border "LightCool alabaster & crisp ink": gap -31px (need >= 6)
- [icon-label-gap] button.rounded-lg.border "SystemMatches your OS theme": gap -47px (need >= 6)
- [low-contrast] div.mt-0.5.font-caption2 "Deep navy & soft lavender": 4.46:1 at 10px (need 4.5:1)

## settings-ai-providers@1280x800
Metrics: {"buttons":32,"buttonHeights":[22,24,27,28,34,42],"radii":[4,8,10],"fontSizes":{"10":35,"11":10,"13":32,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.18}

- [button-padding] button.inline-flex.items-center "Website": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Website": gap 4px (need >= 6)
- [button-padding] button.inline-flex.items-center "Anthropic Console": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Anthropic Console": gap 4px (need >= 6)
- [button-height-variance] body "LiveSettingsWorkspaceGeneralAppearanceAI": distinct heights: 28, 27, 42, 24, 22, 34
- [input-no-visible-label] input.w-full.rounded-lg "Anthropic (Claude) API key": no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg "Anthropic (Claude) model": no <label>; placeholder is acting as label
- [low-contrast] span.rounded.bg-bg-elevated "Ready": 4.39:1 at 10px (need 4.5:1)

## settings-conversation-modes@1280x800
Metrics: {"buttons":28,"buttonHeights":[20,28,175,189,190],"radii":[4,8,10],"fontSizes":{"10":63,"11":14,"13":22,"15":1},"fontWeights":[400,500,600,700],"titleLeft":null,"borderedRatio":0.15}

- [button-padding] button.flex.w-full "InterviewHelps formulate clear, natural ": inset left 0px, right 0px (need >= 12)
- [title-case-label] button.flex.w-full "InterviewHelps formulate clear, natural ": use sentence case
- [button-padding] button.rounded.px-2 "Allow Career Memory in Interview mode": inset left 9px, right 9px (need >= 12)
- [button-padding] button.flex.w-full "MeetingActiveHelps understand discussion": inset left 0px, right 0px (need >= 12)
- [title-case-label] button.flex.w-full "MeetingActiveHelps understand discussion": use sentence case
- [button-padding] button.rounded.px-2 "Allow Career Memory in Meeting mode": inset left 9px, right 9px (need >= 12)
- [button-padding] button.flex.w-full "SalesHelps with customer conversations, ": inset left 0px, right 0px (need >= 12)
- [title-case-label] button.flex.w-full "SalesHelps with customer conversations, ": use sentence case
- [button-padding] button.rounded.px-2 "Allow Career Memory in Sales mode": inset left 9px, right 9px (need >= 12)
- [button-padding] button.flex.w-full "CodingGives concise technical approaches": inset left 0px, right 0px (need >= 12)
- [title-case-label] button.flex.w-full "CodingGives concise technical approaches": use sentence case
- [button-padding] button.rounded.px-2 "Allow Career Memory in Coding mode": inset left 9px, right 9px (need >= 12)
- [button-padding] button.flex.w-full "LectureExplains complex topics in plain ": inset left 0px, right 0px (need >= 12)
- [title-case-label] button.flex.w-full "LectureExplains complex topics in plain ": use sentence case
- [button-padding] button.rounded.px-2 "Allow Career Memory in Lecture mode": inset left 9px, right 9px (need >= 12)
- [button-padding] button.flex.w-full "CustomFollows your own custom system ins": inset left 0px, right 0px (need >= 12)
- [title-case-label] button.flex.w-full "CustomFollows your own custom system ins": use sentence case
- [button-padding] button.rounded.px-2 "Allow Career Memory in Custom mode": inset left 9px, right 9px (need >= 12)
- [title-case-label] button.relative.inline-flex "Open Career Memory": use sentence case
- [button-height-variance] body "LiveSettingsWorkspaceGeneralAppearanceAI": distinct heights: 28, 190, 20, 175, 189
- [low-contrast] div "Output: Crisp summaries, trade-offs, and": 4.46:1 at 10px (need 4.5:1)
- [low-contrast] div "Example: "Should we ship this behind a f": 4.46:1 at 10px (need 4.5:1)
- [low-contrast] div "Settings prefs: Communication style, Per": 4.46:1 at 10px (need 4.5:1)
- [low-contrast] div "Saved context: Additional context": 4.46:1 at 10px (need 4.5:1)

## settings-audio@1280x800
Metrics: {"buttons":19,"buttonHeights":[20,28],"radii":[8,10,9999],"fontSizes":{"10":8,"11":34,"13":24,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.1}

No violations.

## settings-speech-recognition@1280x800
Metrics: {"buttons":15,"buttonHeights":[28],"radii":[8,10],"fontSizes":{"10":2,"11":6,"13":19,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.11}

No violations.

## settings-profile@1280x800
Metrics: {"buttons":19,"buttonHeights":[28],"radii":[8,10],"fontSizes":{"10":5,"11":9,"13":23,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.12}

- [title-case-label] button.relative.inline-flex "Review Career Memory": use sentence case
- [sparkle-icon] button.relative.inline-flex "Review Career Memory": AI sparkle glyph on a button
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [sparkle-icon] svg: sparkle glyph

## settings-session-context@1280x800
Metrics: {"buttons":16,"buttonHeights":[28],"radii":[8,10],"fontSizes":{"10":5,"11":7,"13":19,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.12}

- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label
- [input-no-visible-label] textarea.w-full.rounded-lg: no <label>; placeholder is acting as label

## settings-saved-context@1280x800
Metrics: {"buttons":15,"buttonHeights":[28],"radii":[8,10],"fontSizes":{"10":5,"11":6,"13":18,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.13}

No violations.

## settings-assistant-behaviour@1280x800
Metrics: {"buttons":19,"buttonHeights":[20,28],"radii":[8,10,9999],"fontSizes":{"10":3,"11":9,"13":23,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.15}

No violations.

## settings-privacy@1280x800
Metrics: {"buttons":21,"buttonHeights":[20,28],"radii":[8,10,9999],"fontSizes":{"10":10,"11":22,"13":29,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.16}

No violations.

## settings-keyboard-shortcuts@1280x800
Metrics: {"buttons":15,"buttonHeights":[28],"radii":[8,10],"fontSizes":{"10":10,"11":11,"13":21,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.1}

No violations.

## settings-how-eave-works@1280x800
Metrics: {"buttons":15,"buttonHeights":[28],"radii":[8,10],"fontSizes":{"10":20,"11":27,"13":15,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.13}

- [card-in-card] div.relative.flex "1. Audio inputControl rendererCaptures y": bordered card inside bordered card
- [card-in-card] div.relative.flex "2. Speech recognitionLocal worker / Clou": bordered card inside bordered card
- [card-in-card] div.relative.flex "3. Context & promptPipeline + MainCombin": bordered card inside bordered card
- [card-in-card] div.relative.flex "4. AI providerMain processStreams the re": bordered card inside bordered card
- [card-in-card] div.relative.flex "5. Streamed responseIPC + StoreTokens st": bordered card inside bordered card
- [card-in-card] div.relative.flex "6. Floating overlayLightweight viewerSep": bordered card inside bordered card

## session@800x600
Metrics: {"buttons":12,"buttonHeights":[22,23,28],"radii":[0,4,8,10,9999],"fontSizes":{"10":7,"11":7,"13":6,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.18}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "Conversation mode: Meeting": inset left 11px, right 11px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "AI not configured": inset left 11px, right 11px (need >= 12)
- [radius-sprawl] body "EaveLiveCareerMeetingAI not configuredSt": distinct radii on controls: 4, 8, 9999, 10, 0 (target: 6, 8, 12)

## mode-menu@800x600
Metrics: {"buttons":18,"buttonHeights":[22,23,28,53],"radii":[0,4,8,10,9999],"fontSizes":{"10":7,"11":14,"13":12,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.13}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "Conversation mode: Meeting": inset left 11px, right 11px (need >= 12)
- [button-padding] button.inline-flex.h-btn-sm "AI not configured": inset left 11px, right 11px (need >= 12)
- [button-height-variance] body "EaveLiveCareerMeetingAI not configuredSt": distinct heights: 23, 28, 22, 53
- [radius-sprawl] body "EaveLiveCareerMeetingAI not configuredSt": distinct radii on controls: 4, 8, 9999, 10, 0 (target: 6, 8, 12)

## setup-popover@800x600
Metrics: {"buttons":32,"buttonHeights":[22,24,27,28,34,42],"radii":[4,8,10],"fontSizes":{"10":35,"11":10,"13":32,"15":1,"16":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.18}

- [layout-shift-on-open] "Toggle floating assistant": moved 173px horizontally
- [menu-outside-viewport] div.space-y-1: top 284, bottom 599, window height 600
- [button-padding] button.inline-flex.items-center "Website": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Website": gap 4px (need >= 6)
- [button-padding] button.inline-flex.items-center "Anthropic Console": inset left 9px, right 9px (need >= 12)
- [icon-label-gap] button.inline-flex.items-center "Anthropic Console": gap 4px (need >= 6)
- [button-height-variance] body "LiveSettingsWorkspaceGeneralAppearanceAI": distinct heights: 28, 27, 42, 24, 22, 34
- [input-no-visible-label] input.w-full.rounded-lg "Anthropic (Claude) API key": no <label>; placeholder is acting as label
- [input-no-visible-label] input.w-full.rounded-lg "Anthropic (Claude) model": no <label>; placeholder is acting as label
- [low-contrast] span.rounded.bg-bg-elevated "Ready": 4.39:1 at 10px (need 4.5:1)

## career-cv-studio@800x600
Metrics: {"buttons":22,"buttonHeights":[23,28,52],"radii":[4,6,8,10],"fontSizes":{"10":13,"11":7,"13":16,"15":2},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.2}

- [button-padding] button.rounded.px-2.5 "Live": inset left 10px, right 10px (need >= 12)
- [button-padding] button.rounded.px-2.5 "Career": inset left 10px, right 10px (need >= 12)
- [button-padding] button.relative.inline-flex "Preview": inset left 8px, right 8px (need >= 12)
- [button-padding] button.relative.inline-flex "Markdown": inset left 8px, right 8px (need >= 12)
- [sparkle-icon] button.relative.inline-flex "Improve": AI sparkle glyph on a button
- [title-case-label] button.relative.inline-flex "Practise in Interview Prep": use sentence case
- [sparkle-icon] button.relative.inline-flex "Practise in Interview Prep": AI sparkle glyph on a button
- [title-case-label] button.relative.inline-flex "Use in Live Interview": use sentence case
- [card-in-card] div.rounded-lg.border "1. Master CV & OriginalsYour main editab": bordered card inside bordered card
- [card-in-card] div.rounded-lg.border "2. Tailored VersionsCreate role-specific": bordered card inside bordered card
- [card-in-card] div.rounded-lg.border "3. Practice & Live HelpRehearse with a m": bordered card inside bordered card
- [sparkle-icon] svg: sparkle glyph
- [sparkle-icon] svg: sparkle glyph

## settings-privacy@800x600
Metrics: {"buttons":21,"buttonHeights":[20,28],"radii":[8,10,9999],"fontSizes":{"10":10,"11":22,"13":29,"15":1},"fontWeights":[400,500,600],"titleLeft":null,"borderedRatio":0.16}

No violations.
