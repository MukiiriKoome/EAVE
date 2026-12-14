import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import type { CareerProfileUnion } from "../../shared/career";
import { redactSecrets, sanitizeErrorText } from "../../shared/feedback";
import { evaluateCloudTtsExternalConsent } from "../../shared/liveInterviewContext";
import {
  DEFAULT_TTS_SETTINGS,
  type TtsCloudSynthesizeRequest,
  type TtsCloudSynthesizeResult,
  type TtsSpeakChunkRequest,
  type TtsSpeakChunkResult,
  type TtsStatus,
  type TtsVoiceInfo,
} from "../../shared/tts";
import type { Settings } from "../../shared/types";

const OPENAI_TTS_URL = "https://api.openai.com/v1/audio/speech";
const SYSTEM_TTS_TIMEOUT_MS = 90_000;
const CLOUD_TTS_TIMEOUT_MS = 25_000;

export interface SystemTtsBackend {
  kind: "spd-say" | "espeak-ng" | "espeak" | "say" | "powershell" | "none";
  bin: string;
  label: string;
}

export interface TtsEngineDeps {
  platform?: NodeJS.Platform;
  findExecutableFn?: (name: string) => string | null;
  listVoicesFn?: (backend: SystemTtsBackend) => TtsVoiceInfo[];
  spawnFn?: typeof spawn;
  fetchFn?: typeof fetch;
}

function defaultFindExecutable(name: string): string | null {
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(cmd, [name], {
      encoding: "utf-8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const first = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

function defaultListVoices(backend: SystemTtsBackend): TtsVoiceInfo[] {
  if (backend.kind === "none") return [];
  try {
    if (backend.kind === "spd-say") {
      const out = execFileSync(backend.bin, ["-L"], {
        encoding: "utf-8",
        timeout: 2500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const voices: TtsVoiceInfo[] = [];
      const seen = new Set<string>();
      for (const rawLine of out.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^NAME\s+LANGUAGE/i.test(line)) continue;
        const parts = line.split(/\s{2,}/);
        if (parts.length >= 2) {
          const id = parts[0].trim();
          const language = parts[1].trim();
          const variant = (parts[2] ?? "").trim();
          if (id && !seen.has(id)) {
            seen.add(id);
            voices.push({
              id,
              language,
              label: variant && variant !== "none" ? `${id} (${language})` : `${id} (${language})`,
            });
          }
        }
        if (voices.length >= 40) break;
      }
      return voices;
    }

    if (backend.kind === "say") {
      const out = execFileSync(backend.bin, ["-v", "?"], {
        encoding: "utf-8",
        timeout: 2500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const voices: TtsVoiceInfo[] = [];
      for (const rawLine of out.split(/\r?\n/)) {
        const match = rawLine.match(/^(.+?)\s{2,}([a-z]{2}[_-][A-Z]{2})\s+#/);
        if (match) {
          voices.push({
            id: match[1].trim(),
            language: match[2].trim(),
            label: `${match[1].trim()} (${match[2].trim()})`,
          });
        }
        if (voices.length >= 40) break;
      }
      return voices;
    }
  } catch {
    return [];
  }
  return [];
}

export class MainTtsService {
  private readonly platform: NodeJS.Platform;
  private readonly findExecutableFn: (name: string) => string | null;
  private readonly listVoicesFn: (backend: SystemTtsBackend) => TtsVoiceInfo[];
  private readonly spawnFn: typeof spawn;
  private readonly fetchFn: typeof fetch;

  private cachedBackend: SystemTtsBackend | null = null;
  private cachedVoices: TtsVoiceInfo[] | null = null;
  private activeSystemChild: ChildProcess | null = null;
  private activeSystemReject: ((err: Error) => void) | null = null;
  private activeSystemSeq = 0;
  private activeCloudControllers = new Map<string, AbortController>();

  constructor(deps?: TtsEngineDeps) {
    this.platform = deps?.platform ?? process.platform;
    this.findExecutableFn = deps?.findExecutableFn ?? defaultFindExecutable;
    this.listVoicesFn = deps?.listVoicesFn ?? defaultListVoices;
    this.spawnFn = deps?.spawnFn ?? spawn;
    this.fetchFn = deps?.fetchFn ?? fetch;
  }

  detectSystemBackend(): SystemTtsBackend {
    if (this.cachedBackend) return this.cachedBackend;

    if (this.platform === "linux") {
      const spd = this.findExecutableFn("spd-say");
      if (spd) {
        this.cachedBackend = {
          kind: "spd-say",
          bin: spd,
          label: "System speech (Speech Dispatcher)",
        };
        return this.cachedBackend;
      }
      const espeakNg = this.findExecutableFn("espeak-ng");
      if (espeakNg) {
        this.cachedBackend = {
          kind: "espeak-ng",
          bin: espeakNg,
          label: "System speech (eSpeak NG)",
        };
        return this.cachedBackend;
      }
      const espeak = this.findExecutableFn("espeak");
      if (espeak) {
        this.cachedBackend = {
          kind: "espeak",
          bin: espeak,
          label: "System speech (eSpeak)",
        };
        return this.cachedBackend;
      }
      this.cachedBackend = { kind: "none", bin: "", label: "Unavailable" };
      return this.cachedBackend;
    }

    if (this.platform === "darwin") {
      const sayBin = this.findExecutableFn("say") || "/usr/bin/say";
      this.cachedBackend = { kind: "say", bin: sayBin, label: "macOS Speech (say)" };
      return this.cachedBackend;
    }

    if (this.platform === "win32") {
      const ps = this.findExecutableFn("powershell") || "powershell";
      this.cachedBackend = {
        kind: "powershell",
        bin: ps,
        label: "Windows Speech (System.Speech)",
      };
      return this.cachedBackend;
    }

    this.cachedBackend = { kind: "none", bin: "", label: "Unavailable" };
    return this.cachedBackend;
  }

  getVoices(): TtsVoiceInfo[] {
    if (this.cachedVoices) return this.cachedVoices;
    const backend = this.detectSystemBackend();
    this.cachedVoices = this.listVoicesFn(backend);
    return this.cachedVoices;
  }

  getStatus(settings: Settings, career: CareerProfileUnion | null): TtsStatus {
    const backend = this.detectSystemBackend();
    const provider = settings.tts?.provider ?? DEFAULT_TTS_SETTINGS.provider;
    const cloudKeyConfigured = Boolean((settings.apiKeys.openai || "").trim());
    const consent = evaluateCloudTtsExternalConsent(settings, career);
    const systemVoices = backend.kind === "none" ? [] : this.getVoices();

    if (provider === "openai") {
      const ready = cloudKeyConfigured && consent.action === "allow";
      let detail = "OpenAI Cloud Speech ready.";
      if (!cloudKeyConfigured) {
        detail = "Add your OpenAI API key in AI providers to use cloud speech playback.";
      } else if (consent.action === "block") {
        detail = consent.message || "Enable External AI processing to allow OpenAI speech synthesis.";
      }
      return {
        provider,
        systemBackendAvailable: backend.kind !== "none",
        systemBackendLabel: backend.label,
        systemVoices,
        cloudKeyConfigured,
        externalConsentAllowed: consent.action === "allow",
        ready,
        detail,
      };
    }

    const systemReady = backend.kind !== "none";
    return {
      provider: "system",
      systemBackendAvailable: systemReady,
      systemBackendLabel: backend.label,
      systemVoices,
      cloudKeyConfigured,
      externalConsentAllowed: consent.action === "allow",
      ready: systemReady,
      detail: systemReady
        ? `${backend.label} ready (100% local offline playback).`
        : "No local OS speech engine was found. Install speech-dispatcher / espeak-ng or select OpenAI Cloud TTS.",
    };
  }

  stopSystemSpeech(): void {
    this.activeSystemSeq += 1;
    const child = this.activeSystemChild;
    const rejectPending = this.activeSystemReject;
    this.activeSystemChild = null;
    this.activeSystemReject = null;

    if (child && !child.killed) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited child process.
      }
    }

    const backend = this.cachedBackend;
    if (backend?.kind === "spd-say") {
      try {
        const stopProc = this.spawnFn(backend.bin, ["-C", "-N", "eave"], { stdio: "ignore" });
        stopProc.on("error", () => undefined);
        stopProc.unref?.();
      } catch {
        // Best-effort cancellation of queued speech-dispatcher utterance.
      }
    }

    rejectPending?.(new DOMException("Aborted", "AbortError"));
  }

  async speakSystemChunk(
    req: TtsSpeakChunkRequest,
    signal?: AbortSignal,
  ): Promise<TtsSpeakChunkResult> {
    if (signal?.aborted) {
      return { ok: false, cancelled: true, error: "Cancelled" };
    }

    const backend = this.detectSystemBackend();
    if (backend.kind === "none") {
      return {
        ok: false,
        error:
          "No local OS speech engine was found on this device. Install speech-dispatcher / espeak-ng or configure OpenAI Cloud TTS in Settings.",
      };
    }

    this.stopSystemSpeech();
    const mySeq = ++this.activeSystemSeq;

    const rate = Math.max(0.5, Math.min(2.0, Number.isFinite(req.rate) ? req.rate : 1.0));
    const voice = (req.voice || "").trim();
    let args: string[];

    if (backend.kind === "spd-say") {
      const spdRate = Math.max(-90, Math.min(90, Math.round((rate - 1.0) * 100)));
      args = [
        "-w",
        "-N",
        "eave",
        "-m",
        "none",
        "-r",
        String(spdRate),
        ...(voice ? ["-y", voice] : []),
        "--",
        req.text,
      ];
    } else if (backend.kind === "espeak-ng" || backend.kind === "espeak") {
      const wpm = Math.max(90, Math.min(340, Math.round(170 * rate)));
      args = ["-s", String(wpm), ...(voice ? ["-v", voice] : []), "--", req.text];
    } else if (backend.kind === "say") {
      const wpm = Math.max(90, Math.min(360, Math.round(175 * rate)));
      args = ["-r", String(wpm), ...(voice ? ["-v", voice] : []), "--", req.text];
    } else {
      // Windows System.Speech via encoded command reading UTF-8 base64 payload
      const payloadB64 = Buffer.from(req.text, "utf-8").toString("base64");
      const psRate = Math.max(-8, Math.min(8, Math.round((rate - 1.0) * 8)));
      const script = [
        "Add-Type -AssemblyName System.Speech;",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
        `$s.Rate = ${psRate};`,
        `$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${payloadB64}'));`,
        "$s.Speak($t);",
      ].join(" ");
      args = ["-NoProfile", "-NonInteractive", "-Command", script];
    }

    return new Promise<TtsSpeakChunkResult>((resolvePromise) => {
      let settled = false;
      const finish = (res: TtsSpeakChunkResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (this.activeSystemSeq === mySeq) {
          this.activeSystemChild = null;
          this.activeSystemReject = null;
        }
        resolvePromise(res);
      };

      const onAbort = (): void => {
        this.stopSystemSpeech();
        finish({ ok: false, cancelled: true, error: "Cancelled" });
      };

      const timer = setTimeout(() => {
        this.stopSystemSpeech();
        finish({ ok: false, error: "System speech playback timed out." });
      }, SYSTEM_TTS_TIMEOUT_MS);

      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        const child = this.spawnFn(backend.bin, args, { stdio: "ignore" });
        this.activeSystemChild = child;
        this.activeSystemReject = () => finish({ ok: false, cancelled: true, error: "Cancelled" });

        child.once("error", (err) => {
          finish({
            ok: false,
            error: `System speech playback failed: ${sanitizeErrorText(err) || "unknown error."}`,
          });
        });

        child.once("close", (code, sig) => {
          if (mySeq !== this.activeSystemSeq || signal?.aborted || sig === "SIGTERM" || sig === "SIGKILL") {
            finish({ ok: false, cancelled: true, error: "Cancelled" });
            return;
          }
          if (code === 0 || code === null) {
            finish({ ok: true });
          } else {
            finish({
              ok: false,
              error: `System speech engine exited with code ${code}. Check Speech playback settings.`,
            });
          }
        });
      } catch (err) {
        finish({
          ok: false,
          error: `Could not launch system speech engine: ${sanitizeErrorText(err)}`,
        });
      }
    });
  }

  async synthesizeCloudChunk(
    req: TtsCloudSynthesizeRequest,
    settings: Settings,
    career: CareerProfileUnion | null,
    callerSignal?: AbortSignal,
  ): Promise<TtsCloudSynthesizeResult> {
    if (callerSignal?.aborted) {
      return { ok: false, cancelled: true, error: "Cancelled" };
    }

    const consent = evaluateCloudTtsExternalConsent(settings, career, req);
    if (consent.action === "block") {
      return {
        ok: false,
        errorCode: "consent-required",
        error: consent.message,
      };
    }

    const key = (settings.apiKeys.openai || "").trim();
    const secrets = Object.values(settings.apiKeys).filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    if (!key) {
      return {
        ok: false,
        errorCode: "missing-key",
        error: "No OpenAI API key is saved. Add your OpenAI key in Settings or switch Speech playback to Local System Speech.",
      };
    }

    const requestId = req.requestId.trim();
    this.activeCloudControllers.get(requestId)?.abort();
    const controller = new AbortController();
    this.activeCloudControllers.set(requestId, controller);

    const onCallerAbort = (): void => controller.abort();
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLOUD_TTS_TIMEOUT_MS);

    try {
      const speed = Math.max(0.5, Math.min(2.0, Number.isFinite(req.rate) ? req.rate : 1.0));
      const res = await this.fetchFn(OPENAI_TTS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: req.model || "tts-1",
          voice: req.voice || "alloy",
          input: req.text,
          response_format: "mp3",
          speed,
        }),
        signal: controller.signal,
      });

      if (callerSignal?.aborted || (controller.signal.aborted && !timedOut)) {
        return { ok: false, cancelled: true, error: "Cancelled" };
      }

      if (!res.ok) {
        const body = redactSecrets((await res.text()).slice(0, 240), secrets);
        if (res.status === 401 || res.status === 403) {
          return {
            ok: false,
            errorCode: "auth",
            error: "OpenAI rejected your API key for speech synthesis. Update your key in AI providers or switch to Local System Speech.",
          };
        }
        if (res.status === 429) {
          return {
            ok: false,
            errorCode: "rate-limit",
            error: "OpenAI speech synthesis rate limit reached. Wait a moment or switch to Local System Speech.",
          };
        }
        return {
          ok: false,
          errorCode: "unknown",
          error: `OpenAI speech synthesis failed (${res.status}): ${body || "request error."}`,
        };
      }

      const audio = new Uint8Array(await res.arrayBuffer());
      if (audio.byteLength === 0) {
        return { ok: false, errorCode: "unknown", error: "OpenAI returned empty audio." };
      }
      return { ok: true, audio, mimeType: "audio/mpeg" };
    } catch (err) {
      if (callerSignal?.aborted || (controller.signal.aborted && !timedOut)) {
        return { ok: false, cancelled: true, error: "Cancelled" };
      }
      const msg = redactSecrets(sanitizeErrorText(err, secrets), secrets);
      return {
        ok: false,
        errorCode: "network",
        error: timedOut
          ? "OpenAI speech synthesis timed out. Check your connection or switch to Local System Speech."
          : `OpenAI speech synthesis could not connect: ${msg}`,
      };
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
      if (this.activeCloudControllers.get(requestId) === controller) {
        this.activeCloudControllers.delete(requestId);
      }
    }
  }

  cancelCloud(requestId?: string): number {
    if (requestId?.trim()) {
      const ctrl = this.activeCloudControllers.get(requestId.trim());
      if (!ctrl) return 0;
      ctrl.abort();
      this.activeCloudControllers.delete(requestId.trim());
      return 1;
    }
    const count = this.activeCloudControllers.size;
    for (const ctrl of this.activeCloudControllers.values()) {
      ctrl.abort();
    }
    this.activeCloudControllers.clear();
    return count;
  }

  abortAll(): void {
    this.stopSystemSpeech();
    this.cancelCloud();
  }
}

export const mainTtsService = new MainTtsService();
