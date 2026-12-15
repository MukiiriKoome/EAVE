# Eave NVIDIA NIM Architecture Audit & Speech Capability Matrix

## 1. Phase 1 Architecture Audit

### Existing Eave Provider Pipeline
Eave's main-process LLM stack (`src/shared/providers.ts`, `src/main/llm/providerService.ts`, `src/main/llm/prompt.ts`, `src/main/llm/index.ts`, `src/main/llm/budget.ts`, `src/main/llm/liveStreamCore.ts`, `src/main/llm/careerLlm.ts`, `src/main/llm/summarizer.ts`, and `src/main/interviewEngine.ts`) already separates:
- **Provider registry & declarative capabilities** (`PROVIDER_CATALOG` / `ProviderCapabilities` in `src/shared/providers.ts`)
- **Transport routing** (`streamAnthropic`, `streamGemini`, and shared `streamOpenAiCompatible` + `resolveOpenAiCompatibleTarget`)
- **Context budgeting & consent gating** (`executeLiveAnswerStream`, `evaluateLiveExternalConsent`, `isExternalProviderDestination`)
- **Secure key storage** (`safeStorage` encrypted keys in `src/main/settings.ts`, exposed to renderer strictly as masked `ApiKeyStatus` hints via `toRendererSettings`)
- **Live diagnostics & model discovery** (`createProviderTestCoordinator` with 5-minute credential-fingerprinted model caching and abortable `fetchWithTimeout`)

### Adapter Decision: Reuse OpenAI-Compatible Adapter
NVIDIA NIM's hosted chat endpoint (`https://integrate.api.nvidia.com/v1`, `POST /chat/completions`, `GET /models`) implements the OpenAI Chat Completions and Models schema with Bearer token authentication. Rather than adding a parallel proxy or duplicate pipeline:
- Added `nvidia` (`NVIDIA NIM`) as a first-class entry in `PROVIDER_CATALOG` using `protocolFamily: "openai-compatible"` and `messageFormat: "openai-chat"`.
- Added NVIDIA-specific discovery filtering (`filterNvidiaNimTextModels`), configurable SSRF-validated base URL (`endpoints.nvidiaBaseUrl`, defaulting to `https://integrate.api.nvidia.com/v1`), sliding-window RPM & concurrency limiting (`src/main/llm/nvidiaReliability.ts`), reasoning-delta stream keepalive (`delta.reasoning_content`), and NVIDIA error classification.

---

## 2. Study of Free Claude Code (`Alishahryar1/free-claude-code`)

Direct inspection of `Alishahryar1/free-claude-code` (`src/free_claude_code/providers/nvidia_nim/{client.py, models.py, request_options.py, retry.py, voice.py}` and `src/free_claude_code/core/rate_limit.py`) identified the following concrete behaviors:

| FCC Pattern | Where in FCC | Adopted in Eave? | Notes / Adaptation |
|---|---|---|---|
| **Hosted non-chat / 404 exclusions** | `nvidia_nim/models.py` (`HOSTED_MODEL_EXCLUSIONS`) | Yes (`NVIDIA_NIM_HOSTED_MODEL_EXCLUSIONS`) | Filters known hosted 404 / deprecated IDs on `integrate.api.nvidia.com/v1` only; custom self-hosted NIM URLs bypass this filter. |
| **Sliding-window rate & concurrency limiter** | `core/rate_limit.py` (`StrictSlidingWindowLimiter`) | Yes (`SlidingWindowRateLimiter` in `src/main/llm/nvidiaReliability.ts`) | Enforces 40 req / 60s sliding window + 4 max concurrent requests for NVIDIA NIM, respecting `AbortSignal`. |
| **Degraded NVCF function classification** | `nvidia_nim/client.py` (`_is_degraded_function`) | Yes (`SERVER_CAPACITY_RE` in `src/shared/feedback.ts`) | Maps HTTP 400 `"Function id ...: degraded function cannot be invoked"` to transient `server` outage instead of generic bad-request failure. |
| **Negative `max_tokens` context overflow signal** | `nvidia_nim/client.py` (`_is_context_window_exhaustion`) | Yes (`CONTEXT_LENGTH_RE` in `src/shared/feedback.ts`) | Maps `max_tokens must be at least 1, got -...` to `context-length` so Eave's automatic context-budget reduction retry triggers cleanly. |
| **`reasoning_content` handling** | `nvidia_nim/request_options.py` | Yes (streaming keepalive) | Reads `delta.reasoning_content` to reset stream idle timeout (`45s` for NIM) without polluting final answer text or crashing thinking models. |
| **Controlled transient retry** | `providers/openai_compat` retry pattern | Yes (`withNvidiaTransientRetry`) | Max 1 pre-token retry on 429 / 5xx / degraded function; honors `retry-after`; never retries after deltas stream; never silently falls back to another provider. |
| **Local Anthropic-to-OpenAI proxy** | `nvidia_nim/client.py` + FastAPI proxy | Intentionally avoided | Eave already speaks native OpenAI Chat Completions directly from the main process via `streamOpenAiCompatible`. |
| **Riva gRPC hosted ASR** | `nvidia_nim/voice.py` (`grpc.nvcf.nvidia.com:443`) | Inspected & kept separate | Documented in the capability matrix below; not conflated with `/v1/chat/completions`. |

---

## 3. Provider & Speech Capability Matrix

> Checked against NVIDIA NIM documentation (`docs.nvidia.com/nim/speech/latest/...`), `build.nvidia.com`, live unauthenticated `GET https://integrate.api.nvidia.com/v1/models` (34 models returned on check), and `free-claude-code` source code. Unverified claims are never invented.

### A. LLM / Chat Inference Providers

| Provider / Surface | Protocol | Chat Completion | Streaming Chat | Tool Calling | Reasoning Metadata | Vision (API-reported) | Hosted Free Tier | Self-Hosted / Local Option |
|---|---|---|---|---|---|---|---|---|
| **NVIDIA NIM (`integrate.api.nvidia.com/v1`)** | OpenAI-compatible | Yes | Yes (`SSE`) | Model-dependent (`supports_tools` flag when reported) | Model-dependent (`supports_thinking` / `delta.reasoning_content`) | Model-dependent (`model_type: "vlm"`) | Yes — free developer trial/RPM quota on `build.nvidia.com` (40 RPM / rate-limited) | Yes — custom `nvidiaBaseUrl` (self-hosted NIM container with GPU + license) |
| **Google Gemini** | Gemini SDK | Yes | Yes | Model-dependent | Model-dependent | Multimodal models | Yes — AI Studio free tier (quota-limited) | No |
| **Groq** | OpenAI-compatible | Yes | Yes | Model-dependent | No dedicated flag | Selected vision models | Yes — developer free tier (RPM/TPM limits) | No |
| **Fireworks AI** | OpenAI-compatible | Yes | Yes | Model-dependent | Model-dependent | Selected VLMs | Promotional/credit-based | No |
| **Anthropic (Claude)** | Anthropic Messages | Yes | Yes | Yes | Yes | Yes | Paid API | No |
| **OpenAI** | OpenAI Chat | Yes | Yes | Yes | o-series / GPT | Yes | Paid API | No |
| **Ollama** | OpenAI-compatible | Yes | Yes | Model-dependent | Model-dependent | Model-dependent | Free locally | Yes (`localhost:11434` local or remote URL) |
| **Custom OpenAI-compatible** | OpenAI-compatible | Yes | Yes | Endpoint-dependent | Endpoint-dependent | Endpoint-dependent | Endpoint-dependent | Endpoint-dependent (vLLM, LM Studio, LiteLLM, etc.) |

### B. Speech Offerings (STT & TTS — Strictly Separate from Chat)

| Capability / Offering | Endpoint / Transport | Offline Whole-File STT | Real-Time Streaming STT | Text-to-Speech (TTS) | Free Hosted Availability | Self-Hosting Requirements |
|---|---|---|---|---|---|---|
| **NVIDIA NIM Hosted ASR (`Parakeet` / `Whisper`)** *(verified via FCC `voice.py` & NVIDIA docs)* | **Riva gRPC** (`grpc.nvcf.nvidia.com:443`) + per-model NVCF `function-id` metadata (e.g. `nvidia/parakeet-ctc-1.1b-asr`, `nvidia/parakeet-1.1b-rnnt-multilingual-asr`, `openai/whisper-large-v3`) | Yes (Riva `offline_recognize`) | Yes (Riva `StreamingRecognize` where NVCF function supports streaming) | Separate Riva/NVCF functions | Limited NVCF credits via `build.nvidia.com`; NOT exposed on `/v1/chat/completions` | Requires NVIDIA GPU + Riva/NIM container + NVAIE for on-prem |
| **NVIDIA Nemotron Transcribe NIM** | Self-hosted container HTTP (`port 9000`): `POST /v1/audio/transcriptions`, `POST /v1/chat/completions` | Yes (`multipart/form-data`) | No | No | **Not on `integrate.api.nvidia.com/v1` chat endpoint** — container deployment | Dedicated NVIDIA GPU Docker container (`nvcr.io/nim/...`) |
| **NVIDIA Nemotron ASR Streaming NIM** | Self-hosted container gRPC (`50051`) & `POST /v1/realtime/transcription_sessions` (WebSocket) | No | Yes | No | Self-hosted NIM container architecture (not an offline HTTP endpoint) | Dedicated NVIDIA GPU Docker container |
| **NVIDIA Parakeet NIM Containers** | Self-hosted container gRPC (`50051`) & HTTP (`9000`) | Yes | Yes (`StreamingRecognize` / WebSocket) | No | NVCF gRPC functions exist for selected models; HTTP container requires GPU host | Dedicated NVIDIA GPU Docker container |
| **NVIDIA Magpie TTS NIM** | Self-hosted container `GET /v1/audio/list_voices`, `POST /v1/audio/synthesize`, WebSocket | No | No | Yes | Requires self-hosted GPU NIM container or NVCF TTS function | Dedicated NVIDIA GPU Docker container |
| **Eave Local Whisper** *(implemented)* | In-app ONNX/Transformers.js (`Xenova/whisper-*`) | Yes | Segmented / VAD chunking | No | 100% Free & Private offline | Runs locally in Electron (CPU-friendly) |
| **Eave Cloud STT** *(implemented)* | Direct HTTPS (`Groq`, `Deepgram Nova-3`, `Fireworks`, `Gemini`, `OpenAI`) | Yes | Chunked / VAD (`Deepgram` / fast REST) | No | Groq/Gemini/Deepgram developer tiers | Requires explicit external processing consent |
| **Eave TTS** *(implemented)* | Local OS Speech (`spd-say`, `espeak-ng`, `say`, `PowerShell`) + OpenAI Cloud TTS (`POST /v1/audio/speech`) | No | No | Yes (Play/Pause/Stop/Replay, voice & speed controls) | OS Speech is free offline; OpenAI TTS uses OpenAI key | Cloud TTS requires explicit external processing consent |

---

## 4. Shared Eave Speech & TTS Architecture Separation

- **Independent Configuration**: Chat provider (`settings.llm`), STT provider (`settings.stt`), and TTS provider (`settings.tts`) remain strictly decoupled so choosing NVIDIA NIM for chat inference never silently routes microphone audio or text-to-speech through NVIDIA or another cloud provider.
- **Session Ownership**:
  - **Live Interview**: Owns dual-channel system + mic audio capture (`AudioEngine`) and external-consent checks before calling `sttCoordinator`.
  - **Conversation / Interview Prep**: Own independent single-mic push-to-talk dictation (`useVoiceDictation`) gated behind external-processing consent when using cloud STT, while keeping Local Whisper default-private.
  - **TTS Playback**: Controlled per-surface via `ttsController` with explicit cancellation on thread/workspace switches and future interruption hooks.
- **NVIDIA Future Speech Path**: Hosted NVIDIA ASR requires Riva gRPC (`@grpc/grpc-js` or NVCF REST/WebSocket gateway when generally available) rather than OpenAI chat completions. Adding NVIDIA Cloud STT cleanly later requires adding a Riva gRPC/NVCF transport module under `src/main/stt/` without modifying `src/main/llm/`.

---

## 5. Verification & Performance Benchmark Honesty

- **Live API check performed**: Unauthenticated `GET https://integrate.api.nvidia.com/v1/models` succeeded with HTTP 200 and returned **34 models**, confirming schema fields `id`, `owned_by`, `context_window`, `model_type`, `supports_thinking`, `supports_tools`, `supports_structured_output`, and `supported_endpoints` (e.g. `moonshotai/kimi-k3.1-pro` and `qwen/qwen4-35b-a3b` report `1048576` context window, VLM, thinking, tools, and structured outputs; decision-only models report `supported_endpoints: ["/v1/decisions", "/v1/systemone"]`).
- **Live Inference Credentials**: `NVIDIA_API_KEY` / `NVIDIA_NIM_API_KEY` were **absent** from the environment, so live authenticated chat completions / TTFT / tokens-per-second latency measurements against `integrate.api.nvidia.com/v1` were **not executed** and no benchmark numbers are fabricated here.
- **Recommended Workflow Usage** *(verified via Eave's built-in comparison tools)*:
  - Users with an `nvapi-...` key can open **Settings → AI providers → Diagnostics & benchmarks** and run Eave's controlled benchmark (`BENCHMARK_CONTROLLED_PROMPT`) directly against NVIDIA NIM, Groq, Fireworks, Gemini, OpenAI, and Anthropic to compare real TTFT, tokens/sec, and total response latency from their own network.
  - Based strictly on NVIDIA's documented architecture: fast lightweight models (`nvidia/nemotron-3.5-lightning-30b-a3b`, `google/gemma-3-12b-it`) minimize first-token latency for Live Interview; large reasoning/VLM models (`moonshotai/kimi-k3.1-pro`, `nvidia/nemotron-3-ultra-550b-a55b`, `qwen/qwen4-35b-a3b`) trade higher first-token latency for deeper Interview Prep and Conversation reasoning (assisted by Eave's 45s NIM stream idle timeout while `reasoning_content` streams).
