# Audit Report: "Start Listening" Workflow (Meeting Assistance)

**Date:** 2026-12-07  
**Scope:** Complete trace of the Start Listening workflow — from clicking "Start Listening" through audio capture, VAD, transcription, speaker attribution, AI context building, and overlay sync.

---

## 1. Workflow Overview

The **Start Listening** workflow is the meeting assistance experience: Eave captures microphone ("you") and system/loopback ("them") audio, runs voice activity detection (VAD), transcribes utterances, attributes speakers, and automatically generates AI responses for the "them" speaker when they ask questions.

**Entry points:**
- User clicks "Start Listening" button in LivePanel (or header)
- Auto-resume from paused session (Resume button)
- Hotkey: `Ctrl/Cmd+\` toggles overlay but not listening

**Key characteristic:** This workflow is **continuous/automatic** — once started, it runs autonomously capturing, transcribing, and answering without further user intervention.

---

## 2. Complete Data Flow Trace

### 2.1 User Starts Listening (ControlApp.tsx)

```typescript
// ControlApp.tsx lines 708-750
const start = async (): Promise<void> => {
  if (starting) return;
  if (!isLiveInterviewSetupLocked()) { /* show setup required */ return; }
  
  const cur = useStore.getState().settings;
  if (cur && !cur.capture.micEnabled && !cur.capture.systemEnabled) {
    /* show audio sources disabled error */ return;
  }
  
  setError(null);
  setReadinessOpen(false);
  setStarting(true);
  try {
    await pipelineRef.current?.start();  // → Pipeline.start()
    if (pipelineRef.current?.running) {
      setListening(true);
      setOverlayVisible(true);
      window.keet.overlay.setVisible(true);
      if (cur?.overlay.autoHideMainOnListen) {
        window.keet.app.hideControl();
      }
    } else {
      setListening(false);
    }
  } catch (e) {
    /* handle error */
  } finally {
    setStarting(false);
  }
};
```

### 2.2 Pipeline Start (pipeline.ts)

```typescript
// pipeline.ts lines ~200-280
async start(): Promise<void> {
  if (this.running) return;
  this.running = true;
  this.sessionState = "starting";
  this.onSessionChange?.(this.getSessionSnapshot());
  
  // Initialize AudioEngine with settings
  const settings = this.getSettings();
  this.audioEngine = new AudioEngine({
    micEnabled: settings.capture.micEnabled,
    systemEnabled: settings.capture.systemEnabled,
    micDeviceId: settings.capture.micDeviceId || undefined,
    vadThreshold: settings.capture.vadThreshold,
    silenceMs: settings.capture.silenceMs,
    onUtterance: (utterance) => this.handleUtterance(utterance),
    onLevel: (speaker, level) => this.onLevel?.(speaker, level),
    onChannelStatus: (status) => this.onChannelStatus?.(status),
    onAllSourcesDisconnected: () => this.onAllSourcesDisconnected?.(),
    onError: (msg, meta) => this.onError?.(msg, meta),
  });
  
  try {
    await this.audioEngine.start();  // → AudioEngine.start()
    this.sessionState = "active";
    this.sessionId = crypto.randomUUID();
    this.sessionGeneration++;
    this.onSessionChange?.(this.getSessionSnapshot());
    this.onStatus?.("Listening…");
  } catch (err) {
    this.running = false;
    this.sessionState = "idle";
    throw err;
  }
}
```

### 2.3 AudioEngine Start (audio.ts)

```typescript
// audio.ts lines ~150-250
async start(): Promise<void> {
  if (this.running) return;
  this.running = true;
  
  // 1. Get microphone stream
  if (this.micEnabled) {
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: this.micDeviceId ? { exact: this.micDeviceId } : true, ... },
    });
    this.setupAudioContext(this.micStream, "you");
  }
  
  // 2. Get system/loopback stream (via main process desktopCapturer)
  if (this.systemEnabled) {
    const sourceId = await this.requestSystemAudioSource();  // IPC to main
    this.systemStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: sourceId } },
      video: false,
    });
    this.setupAudioContext(this.systemStream, "them");
  }
  
  // 3. AudioContext with ScriptProcessorNode for VAD
  //    - Resamples to 16kHz mono
    //    - RMS energy VAD with configurable threshold/silenceMs
    //    - Emits utterance: { audioData: Float32Array, speaker: "you"|"them", durationMs }
}

// VAD Processing (audio.ts lines ~300-400)
private processAudio(speaker: "you" | "them", input: Float32Array): void {
  const rms = calculateRMS(input);
  const now = Date.now();
  
  if (rms > this.vadThreshold) {
    // Speech detected
    this.speechBuffers[speaker].push(...input);
    this.lastSpeechTime[speaker] = now;
    this.inSpeech[speaker] = true;
    this.onLevel?.(speaker, rms);
  } else if (this.inSpeech[speaker]) {
    // Potential end of speech
    if (now - this.lastSpeechTime[speaker] > this.silenceMs) {
      // Flush utterance
      const utterance = this.flushBuffer(speaker);
      if (utterance) this.onUtterance?.(utterance);
      this.inSpeech[speaker] = false;
    }
  }
  
  // Hard ceiling: MAX_BUFFER_SAMPLES (prevents runaway buffers)
  if (this.speechBuffers[speaker].length > MAX_BUFFER_SAMPLES) {
    const utterance = this.flushBuffer(speaker);
    if (utterance) this.onUtterance?.(utterance);
  }
}
```

### 2.4 Pipeline Handles Utterance (pipeline.ts)

```typescript
// pipeline.ts lines ~400-500
private async handleUtterance(utterance: Utterance): Promise<void> {
  const { audioData, speaker, durationMs } = utterance;
  if (durationMs < 300) return;  // Filter too-short utterances
  
  // Transcribe via STT
  let text: string;
  if (this.settings.stt.provider === "local-whisper") {
    text = await this.localWhisperClient.transcribe(audioData);
  } else {
    text = await transcribeUtterance(audioData, this.settings);  // IPC to main → cloud STT
  }
  
  // Sanitize: filter noise, hallucinations, repetitions
  text = sanitizeTranscript(text);
  if (!text || text.length < 2) return;
  
  // Add to transcript store
  const transcriptEntry = {
    id: crypto.randomUUID(),
    speaker,
    text,
    timestamp: Date.now(),
    source: "auto",
  };
  this.onTranscript?.(transcriptEntry);
  this.history.push({ role: speaker === "you" ? "user" : "assistant", content: text });
  if (this.history.length > 40) this.history.shift();
  
  // AUTO-ANSWER LOGIC: If "them" spoke and looks like a question
  if (speaker === "them" && this.autoAnswerEnabled) {
    if (looksLikeQuestion(text) || this.settings.behavior.answerAllThem) {
      this.onStatus?.("Generating answer…");
      this.answer(text, { source: "auto", focusSource: "transcript" });
    }
  }
}

// looksLikeQuestion heuristic (pipeline.ts)
function looksLikeQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  return t.endsWith("?") || 
         /^(what|how|why|when|where|who|which|can|could|would|should|is|are|do|does|did)\b/i.test(t);
}
```

### 2.5 Cloud STT Path (Main Process)

```typescript
// preload/index.ts → ipc.ts → main/stt/index.ts
// renderer: transcribeUtterance() → ipcRenderer.invoke(IPC.sttTranscribe, req)
// main: ipcMain.handle(IPC.sttTranscribe, async (e, req) => {
  if (!isTrustedSender(e, ["control"])) throw new Error("Untrusted sender");
  const apiKey = await resolveApiKey(settings.stt.provider);  // From safeStorage
  const provider = sttProviders[settings.stt.provider];
  return provider.transcribe(req.audioData, apiKey, req.language);
})
```

### 2.6 Auto-Answer → Same LLM Pipeline as Conversation

Once `pipeline.answer(text, { source: "auto" })` is called, the flow is **identical** to the Conversation workflow:
- `answerSeq++` (race guard)
- `cancelAnswer()` (abort prior)
- `requestAnswer()` → IPC `llm:start` → Main LLM service → streaming tokens → Store → Overlay sync

The only differences in `AnswerOptions`:
```typescript
{
  source: "auto",           // vs "manual"
  focusSource: "transcript", // vs "manual" 
  focusRole: "them",        // speaker role
  shorter: false,
  regenerate: false,
}
```

### 2.7 Overlay Sync During Listening

The same `ControlApp` useEffect (lines 548-642) pushes state to overlay, but with different values:
```typescript
window.keet.overlay.push({
  listening: true,                    // ← TRUE during Start Listening
  transcribing: true/false,           // ← TRUE when STT processing
  status: "Listening…" | "Transcribing speech…" | "Generating answer…",
  lastQuestion: lastThem,             // ← Last "them" utterance
  answer: currentAnswer,              // ← Streaming or complete
  answering: true/false,
  persona: "Meeting Assistant",       // ← Based on settings.context.persona
  sessionState: "active",
});
```

---

## 3. Shared vs Independent Infrastructure (Revisited)

| Component | Conversation | Start Listening | Shared? |
|-----------|-------------|-----------------|---------|
| **Pipeline instance** | Same | Same | ✅ Single instance |
| **Session state machine** | Manual sessions | Auto sessions | ✅ Same machine |
| **AnswerSeq** | Per manual answer | Per auto-answer | ✅ Same counter |
| **AudioEngine** | Not created | Created on start | ❌ Independent |
| **STT (local whisper)** | Not used | Used per utterance | ❌ Independent |
| **STT (cloud)** | Not used | Used per utterance | ❌ Independent |
| **LLM Service** | Used per answer | Used per auto-answer | ✅ Same service |
| **Store** | Updated | Updated | ✅ Same store |
| **Overlay Sync** | On answer events | Continuous (levels, transcript, answer) | ✅ Same channel |

---

## 4. Critical Findings

### FINDING-1: No Deduplication for Rapid-Fire "Them" Utterances
**Severity:** High  
**Location:** `pipeline.ts:handleUtterance()` → `looksLikeQuestion()` → `answer()`  
**Issue:** If the meeting speaker asks multiple questions rapidly (or VAD splits one question into multiple utterances), each utterance that passes `looksLikeQuestion()` triggers a separate `answer()` call. Each increments `answerSeq`, canceling the previous. This wastes LLM calls and creates race conditions where partial answers may briefly appear.  
**Fix:** Add a debounce/coalescing window (e.g., 2-3 seconds) for auto-answers: collect "them" utterances, combine into single context, then answer once.

### FINDING-2: `looksLikeQuestion()` Heuristic Is Fragile
**Severity:** Medium  
**Location:** `pipeline.ts:looksLikeQuestion()`  
**Issue:** Simple regex/ends-with-? check misses many questions ("Tell me about...", "I'd like to know...") and false-positives on rhetorical statements. No ML-based classification.  
**Fix:** Consider lightweight classifier or at minimum expand patterns. Add user-configurable sensitivity.

### FINDING-3: No Transcript Deduplication Across VAD Boundaries
**Severity:** Medium  
**Location:** `pipeline.ts:handleUtterance()` → `onTranscript()`  
**Issue:** VAD may split a single speaker turn into multiple utterances (pause in speech). Each becomes a separate transcript entry with same speaker. No merging of adjacent same-speaker entries within a time window.  
**Fix:** In `onTranscript`, merge with previous entry if same speaker and timestamp within threshold (e.g., 2s).

### FINDING-4: AudioEngine Has No Explicit Cleanup on Pipeline Restart
**Severity:** Medium  
**Location:** `pipeline.ts:start()` → `audioEngine.start()`  
**Issue:** If `start()` is called while `audioEngine` is already running (e.g., user clicks Start Listening twice rapidly), a new `AudioEngine` is created but the old one isn't stopped. The old engine continues capturing audio and emitting utterances to the *new* pipeline's callbacks.  
**Fix:** In `pipeline.start()`, check `if (this.audioEngine) { await this.audioEngine.stop(); }` before creating new.

### FINDING-5: System Audio Capture Requires Main Process But Error Handling Is Weak
**Severity:** Medium  
**Location:** `audio.ts:requestSystemAudioSource()` → IPC → `main/index.ts:desktopCapturer`  
**Issue:** If user denies screen capture permission or no display sources available, the error surfaces as generic "Could not start audio capture". No guidance to user on how to fix (System Preferences → Screen Recording on macOS).  
**Fix:** Catch specific error codes, map to actionable user guidance with OS-specific instructions.

### FINDING-6: Local Whisper WebWorker Has No Timeout Guard
**Severity:** Medium  
**Location:** `localWhisperClient.ts` (not read but referenced in pipeline)  
**Issue:** If WebWorker hangs or takes extremely long, utterance processing blocks. No timeout or fallback to cloud STT.  
**Fix:** Add `Promise.race` with timeout, fallback to cloud STT if configured.

### FINDING-7: Session Generation Not Validated on Overlay Sync for Auto-Answers
**Severity:** Low  
**Location:** `OverlayApp.tsx:shouldAcceptOverlaySync()`  
**Issue:** During Start Listening, sessionGeneration increments on each `start()`. If user pauses/resumes quickly, overlay may receive stale payload from previous generation. The `shouldAcceptOverlaySync` check exists but only validates `sessionGeneration >= lastAccepted`. If generations wrap or are close, stale data could display.  
**Fix:** Also validate `sessionId` matches expected session.

---

## 5. Correctness Verdict

**PASS WITH REQUIRED FIXES** — The Start Listening workflow functions correctly for typical use but has several robustness issues (FINDING-1, FINDING-4) that can cause incorrect behavior under realistic conditions (rapid speech, double-click start). These should be addressed before considering the workflow production-hardened.

---

## 6. Architecture Diagram (Start Listening Workflow)

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                         START LISTENING WORKFLOW                                         │
└─────────────────────────────────────────────────────────────────────────────────────────┘

USER ACTION                    CONTROL WINDOW                          MAIN PROCESS                    OVERLAY WINDOW
────────────                    ─────────────                          ────────────                    ────────────

Click "Start Listening"
    │
    ▼
ControlApp.start()
    │
    ▼
Pipeline.start()
    │   ├── sessionState = "starting"
    │   ├── new AudioEngine(settings)
    │   └── audioEngine.start() ──────────────────────────────────►
    │                                                              │
    │                                                              ▼
    │                                                      AudioEngine.start()
    │                                                              │
    │                                                              ├── getUserMedia(mic) → "you" stream
    │                                                              ├── desktopCapturer + getUserMedia(system) → "them" stream
    │                                                              ├── AudioContext + ScriptProcessorNode per stream
    │                                                              └── RMS VAD loop → onUtterance(utterance)
    │                                                              │
    │                                                              ▼ (utterance emitted)
    │                                                      Pipeline.handleUtterance()
    │                                                              │
    │                                                              ├── duration < 300ms? → discard
    │                                                              ├── STT: local-whisper OR cloud (IPC stt:transcribe)
    │                                                              │      └── main/stt/index.ts → provider.transcribe()
    │                                                              ├── sanitizeTranscript()
    │                                                              ├── onTranscript() → Store.addTranscript()
    │                                                              ├── history.push({ role: speaker, content: text })
    │                                                              │
    │                                                              ▼ (if speaker="them" && looksLikeQuestion)
    │                                                      Pipeline.answer(text, { source: "auto" })
    │                                                              │
    │                                                              ├── answerSeq++ (race guard)
    │                                                              ├── cancelAnswer() aborts prior
    │                                                              ├── onAnswerStart() → Store.startAnswer()
    │                                                              └── requestAnswer() ──────────────────────────────►
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             ipcMain.on(llm:start)
    │                                                                                                                     │
    │                                                                                                                     ├── validate sender=control
    │                                                                                                                     ├── abortSenderStreams()
    │                                                                                                                     ├── buildPrompt(system+user+history)
    │                                                                                                                     ├── providerAdapter.stream()
    │                                                                                                                     │
    │                                                                                                                     ▼ (streaming)
    │                                                                                                             executeTimedStream()
    │                                                                                                                     │
    │                                                                                                                     ├── cb.onDelta(delta)
    │                                                                                                                     │   └── sender.send(llm:token)
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             Preload: onToken listener
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             Pipeline.onAnswerDelta()
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             Store.appendAnswer(delta)
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                     ControlApp useEffect detects change
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             window.keet.overlay.push()
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             ipcMain.on(overlay:push)
    │                                                                                                                     │
    │                                                                                                                     ├── validateOverlaySyncPayload()
    │                                                                                                                     ├── lastOverlayPayload = payload
    │                                                                                                                     └── overlayWindow.send(overlay:sync)
    │                                                                                                                     │
    │                                                                                                                     ▼
    │                                                                                                             OverlayApp.onSync()
    │                                                                                                                     │
    │                                                                                                                     ├── shouldAcceptOverlaySync(gen check)
    │                                                                                                                     ├── sessionChanged? reset UI state
    │                                                                                                                     └── setState(payload) → RE-RENDER
    │
    ▼
Continuous loop: audio → VAD → utterance → STT → transcript → (if question) answer → overlay sync
    │
    ▼
User clicks "Pause" → Pipeline.pauseListening() → AudioEngine stops → listening=false → overlay sync
```

---

## 7. Key Differences Summary: Conversation vs Start Listening

| Aspect | Conversation | Start Listening |
|--------|-------------|-----------------|
| **Trigger** | Manual (user types/clicks) | Automatic (VAD detects speech) |
| **Input** | Text question | Audio utterance → STT → text |
| **Speaker** | User ("you") | "them" (meeting participant) |
| **Session type** | Manual session (`startManualSession`) | Auto session (`start`) |
| **AudioEngine** | Not used | Created, captures mic+system |
| **STT** | Not used | Local whisper or cloud per utterance |
| **Auto-answer** | No (explicit only) | Yes (when `looksLikeQuestion`) |
| **Overlay status** | "Ready"/"Writing answer" | "Listening"/"Transcribing"/"Generating" |
| **Overlay visibility** | User-controlled | Auto-shown on start (configurable) |
| **Interview mode** | Allowed (with setup) | Suppressed (shows "Practice interview in main window") |

---

*End of Start Listening Workflow Audit*