import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import type { CareerProfileUnion } from "../../shared/career";
import { redactSecrets, sanitizeErrorText } from "../../shared/feedback";
import { evaluateCloudTtsExternalConsent } from "../../shared/liveInterviewContext";
import {
  DEFAULT_TTS_SETTINGS,
  getDefaultModelForProvider,
  getVoicesForProvider,
  isCloudTtsProvider,
  resolveVoiceWithFallback,
  wrapPcm16MonoAsWav,
  type CloudTtsProviderId,
  type KokoroStatus,
  type TtsCloudSynthesizeRequest,
  type TtsCloudSynthesizeResult,
  type TtsProviderId,
  type TtsSpeakChunkRequest,
  type TtsSpeakChunkResult,
  type TtsStatus,
  type TtsVoiceInfo,
} from "../../shared/tts";
import type { Settings } from "../../shared/types";
import { localKokoroManager } from "./localKokoroManager";

const OPENAI_TTS_URL = "https://api.openai.com/v1/audio/speech";
const GROQ_TTS_URL = "https://api.groq.com/openai/v1/audio/speech";
const SYSTEM_TTS_TIMEOUT_MS = 90_000;
const CLOUD_TTS_TIMEOUT_MS = 30_000;

export interface SystemTtsBackend {
  kind: "spd-say" | "espeak-ng" | "espeak" | "say" | "powershell" | "none";
  bin: string;
  label: string;
}

export type GeminiTtsSynthesizeFn = (opts: {
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  signal: AbortSignal;
}) => Promise<{ data: Uint8Array; mimeType: string }>;

export interface TtsEngineDeps {
  platform?: NodeJS.Platform;
  findExecutableFn?: (name: string) => string | null;
  execFileSyncFn?: typeof execFileSync;
  listVoicesFn?: (backend: SystemTtsBackend) => TtsVoiceInfo[];
  detectQualityHintFn?: (backend: SystemTtsBackend) => "robotic" | "standard";
  getKokoroStatusFn?: () => KokoroStatus;
  geminiSynthesizeFn?: GeminiTtsSynthesizeFn;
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

export function formatLanguageLabel(rawLang: string): {
  language: string;
  languageLabel: string;
  accent?: string;
} {
  const norm = rawLang.trim().replace(/_/g, "-");
  const lower = norm.toLowerCase();

  const known: Record<string, { label: string; accent?: string }> = {
    "en-us": { label: "English (US)", accent: "American" },
    "en-gb": { label: "English (UK)", accent: "British" },
    "en-gb-scotland": { label: "English (Scotland)", accent: "Scottish" },
    "en-gb-x-rp": { label: "English (UK · RP)", accent: "Received Pronunciation" },
    "en-gb-x-gbclan": { label: "English (UK · Lancashire)", accent: "Northern English" },
    "en-gb-x-gbcwmd": { label: "English (UK · Midlands)", accent: "West Midlands" },
    "en-us-nyc": { label: "English (US · New York)", accent: "New York" },
    "en-029": { label: "English (Caribbean)", accent: "Caribbean" },
    "en-au": { label: "English (Australia)", accent: "Australian" },
    "en-ca": { label: "English (Canada)", accent: "Canadian" },
    "en-in": { label: "English (India)", accent: "Indian" },
    "en-ie": { label: "English (Ireland)", accent: "Irish" },
    "en": { label: "English", accent: "General" },
    "es": { label: "Spanish (Spain)" },
    "es-419": { label: "Spanish (Latin America)" },
    "fr-fr": { label: "French (France)" },
    "fr-be": { label: "French (Belgium)" },
    "fr-ch": { label: "French (Switzerland)" },
    "de": { label: "German" },
    "it": { label: "Italian" },
    "pt-br": { label: "Portuguese (Brazil)" },
    "pt-pt": { label: "Portuguese (Portugal)" },
    "nl": { label: "Dutch" },
    "pl": { label: "Polish" },
    "ru": { label: "Russian" },
    "ja": { label: "Japanese" },
    "ko": { label: "Korean" },
    "hi": { label: "Hindi" },
    "ar": { label: "Arabic" },
    "cmn": { label: "Chinese (Mandarin)" },
  };

  if (known[lower]) {
    return {
      language: norm,
      languageLabel: known[lower].label,
      ...(known[lower].accent ? { accent: known[lower].accent } : {}),
    };
  }

  if (lower.startsWith("en")) {
    return { language: norm, languageLabel: `English (${norm})` };
  }
  return { language: norm || "unknown", languageLabel: norm || "Other" };
}

function sortVoicesEnglishFirst(voices: TtsVoiceInfo[]): TtsVoiceInfo[] {
  const rank = (v: TtsVoiceInfo): number => {
    const l = v.language.toLowerCase();
    if (l === "en-us") return 0;
    if (l === "en-gb") return 1;
    if (l.startsWith("en-gb")) return 2;
    if (l.startsWith("en-us")) return 3;
    if (l.startsWith("en")) return 4;
    return 5;
  };
  return [...voices].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return a.label.localeCompare(b.label);
  });
}

/**
 * Parses `spd-say -L` output without the legacy 40-line cap so English and regional
 * voices are never crowded out by thousands of eSpeak Afrikaans `+variant` permutations.
 */
export function parseSpdSayVoicesOutput(
  stdout: string,
  quality: "standard" | "basic" = "basic",
): TtsVoiceInfo[] {
  const voices: TtsVoiceInfo[] = [];
  const seen = new Set<string>();

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^NAME\s+LANGUAGE/i.test(line)) continue;
    const parts = line.split(/\s{2,}/);
    if (parts.length < 2) continue;

    const id = parts[0].trim();
    const rawLang = parts[1].trim();
    const variant = (parts[2] ?? "").trim();

    // Skip synthetic eSpeak "+variant" permutations (e.g. "+Half-LifeAnnouncementSystem", "+Adam")
    if (!id || id.includes("+") || (variant && variant.toLowerCase() !== "none")) {
      continue;
    }

    const dedupKey = id.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const langInfo = formatLanguageLabel(rawLang);
    voices.push({
      id,
      name: id,
      label: `${id} (${langInfo.languageLabel})`,
      language: langInfo.language,
      languageLabel: langInfo.languageLabel,
      ...(langInfo.accent ? { accent: langInfo.accent } : {}),
      quality,
    });
  }

  return sortVoicesEnglishFirst(voices).slice(0, 160);
}

function defaultListVoices(
  backend: SystemTtsBackend,
  qualityHint: "robotic" | "standard",
  execFn: typeof execFileSync = execFileSync,
): TtsVoiceInfo[] {
  if (backend.kind === "none") return [];
  const quality = qualityHint === "robotic" ? "basic" : "standard";
  try {
    if (backend.kind === "spd-say") {
      const out = execFn(backend.bin, ["-L"], {
        encoding: "utf-8",
        timeout: 3000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      return parseSpdSayVoicesOutput(out, quality);
    }

    if (backend.kind === "espeak-ng" || backend.kind === "espeak") {
      const out = execFn(backend.bin, ["--voices"], {
        encoding: "utf-8",
        timeout: 3000,
        maxBuffer: 2 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const voices: TtsVoiceInfo[] = [];
      const seen = new Set<string>();
      for (const rawLine of out.split(/\r?\n/)) {
        const match = rawLine.trim().match(/^\d+\s+([^\s]+)\s+[MF-]\s+([^\s]+)/i);
        if (!match) continue;
        const langRaw = match[1];
        const voiceName = match[2];
        const langInfo = formatLanguageLabel(langRaw);
        const key = langRaw.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        voices.push({
          id: langRaw,
          name: voiceName,
          label: `${voiceName} (${langInfo.languageLabel})`,
          language: langInfo.language,
          languageLabel: langInfo.languageLabel,
          ...(langInfo.accent ? { accent: langInfo.accent } : {}),
          quality: "basic",
        });
      }
      return sortVoicesEnglishFirst(voices).slice(0, 120);
    }

    if (backend.kind === "say") {
      const out = execFn(backend.bin, ["-v", "?"], {
        encoding: "utf-8",
        timeout: 3000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const voices: TtsVoiceInfo[] = [];
      for (const rawLine of out.split(/\r?\n/)) {
        const match = rawLine.match(/^(.+?)\s{2,}([a-z]{2}[_-][A-Z]{2})\s+#/);
        if (match) {
          const name = match[1].trim();
          const langInfo = formatLanguageLabel(match[2].trim());
          voices.push({
            id: name,
            name,
            label: `${name} (${langInfo.languageLabel})`,
            language: langInfo.language,
            languageLabel: langInfo.languageLabel,
            ...(langInfo.accent ? { accent: langInfo.accent } : {}),
            quality: "standard",
          });
        }
      }
      return sortVoicesEnglishFirst(voices).slice(0, 160);
    }

    if (backend.kind === "powershell") {
      const script =
        "Add-Type -AssemblyName System.Speech; " +
        "(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | " +
        "ForEach-Object { $i = $_.VoiceInfo; Write-Output ($i.Name + '|' + $i.Culture.Name + '|' + $i.Gender) }";
      const out = execFn(backend.bin, ["-NoProfile", "-NonInteractive", "-Command", script], {
        encoding: "utf-8",
        timeout: 3500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const voices: TtsVoiceInfo[] = [];
      for (const rawLine of out.split(/\r?\n/)) {
        const [rawName, rawLang, rawGender] = rawLine.split("|").map((s) => s.trim());
        if (!rawName) continue;
        const langInfo = formatLanguageLabel(rawLang || "en-US");
        const gender =
          rawGender === "Female" || rawGender === "Male" || rawGender === "Neutral"
            ? rawGender
            : undefined;
        voices.push({
          id: rawName,
          name: rawName,
          label: `${rawName} (${langInfo.languageLabel})`,
          language: langInfo.language,
          languageLabel: langInfo.languageLabel,
          ...(langInfo.accent ? { accent: langInfo.accent } : {}),
          ...(gender ? { gender } : {}),
          quality: "standard",
        });
      }
      return sortVoicesEnglishFirst(voices).slice(0, 120);
    }
  } catch {
    return [];
  }
  return [];
}

async function defaultGeminiTtsSynthesize(
  opts: {
    apiKey: string;
    model: string;
    voice: string;
    text: string;
    signal: AbortSignal;
  },
  fetchFn: typeof fetch = fetch,
  secrets: string[] = [],
): Promise<{ data: Uint8Array; mimeType: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": opts.apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: opts.text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: opts.voice,
            },
          },
        },
      },
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    const body = redactSecrets((await res.text()).slice(0, 240), secrets);
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Google Gemini rejected your API key (${res.status}). Update your key in AI providers or switch to Kokoro Local Neural.`,
      );
    }
    if (res.status === 429) {
      throw new Error(
        "Google Gemini speech synthesis rate limit reached (429). Wait a moment or switch to Kokoro Local Neural.",
      );
    }
    throw new Error(
      `Google Gemini speech synthesis failed (${res.status}): ${body || "request error."}`,
    );
  }

  const parsed = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { data?: string; mimeType?: string };
          inline_data?: { data?: string; mime_type?: string };
        }>;
      };
    }>;
  };
  const parts = parsed.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    const b64 = part.inlineData?.data ?? part.inline_data?.data;
    const mime = part.inlineData?.mimeType ?? part.inline_data?.mime_type;
    if (b64) {
      return {
        data: new Uint8Array(Buffer.from(b64, "base64")),
        mimeType: mime || "audio/L16;rate=24000",
      };
    }
  }
  throw new Error("Gemini returned no synthesized audio data.");
}

function parseSampleRateFromMime(mimeType: string): number {
  const m = mimeType.match(/rate=(\d{4,5})/i);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 8_000 && parsed <= 96_000) {
      return parsed;
    }
  }
  return 24_000;
}

export class MainTtsService {
  private readonly platform: NodeJS.Platform;
  private readonly findExecutableFn: (name: string) => string | null;
  private readonly execFileSyncFn: typeof execFileSync;
  private readonly listVoicesFn?: (backend: SystemTtsBackend) => TtsVoiceInfo[];
  private readonly detectQualityHintFn?: (backend: SystemTtsBackend) => "robotic" | "standard";
  private readonly getKokoroStatusFn: () => KokoroStatus;
  private readonly customGeminiSynthesizeFn?: GeminiTtsSynthesizeFn;
  private readonly spawnFn: typeof spawn;
  private readonly fetchFn: typeof fetch;

  private cachedBackend: SystemTtsBackend | null = null;
  private cachedQualityHint: "robotic" | "standard" | null = null;
  private cachedVoices: TtsVoiceInfo[] | null = null;
  private activeSystemChild: ChildProcess | null = null;
  private activeSystemReject: ((err: Error) => void) | null = null;
  private activeSystemSeq = 0;
  private activeCloudControllers = new Map<string, AbortController>();

  constructor(deps?: TtsEngineDeps) {
    this.platform = deps?.platform ?? process.platform;
    this.findExecutableFn = deps?.findExecutableFn ?? defaultFindExecutable;
    this.execFileSyncFn = deps?.execFileSyncFn ?? execFileSync;
    this.listVoicesFn = deps?.listVoicesFn;
    this.detectQualityHintFn = deps?.detectQualityHintFn;
    this.getKokoroStatusFn = deps?.getKokoroStatusFn ?? (() => localKokoroManager.getStatus());
    this.customGeminiSynthesizeFn = deps?.geminiSynthesizeFn;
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

  detectSystemQualityHint(): "robotic" | "standard" {
    if (this.cachedQualityHint) return this.cachedQualityHint;
    const backend = this.detectSystemBackend();
    if (this.detectQualityHintFn) {
      this.cachedQualityHint = this.detectQualityHintFn(backend);
      return this.cachedQualityHint;
    }
    if (backend.kind === "espeak-ng" || backend.kind === "espeak") {
      this.cachedQualityHint = "robotic";
      return this.cachedQualityHint;
    }
    if (backend.kind === "spd-say") {
      try {
        const modules = this.execFileSyncFn(backend.bin, ["-O"], {
          encoding: "utf-8",
          timeout: 2000,
          stdio: ["ignore", "pipe", "ignore"],
        });
        const nonHeader = modules
          .split(/\r?\n/)
          .map((l) => l.trim().toLowerCase())
          .filter((l) => l && !l.startsWith("output modules"));
        const onlyBasicSynth =
          nonHeader.length > 0 &&
          nonHeader.every((m) => m.includes("espeak") || m === "dummy" || m === "festival");
        this.cachedQualityHint = onlyBasicSynth ? "robotic" : "standard";
        return this.cachedQualityHint;
      } catch {
        this.cachedQualityHint = "robotic";
        return this.cachedQualityHint;
      }
    }
    this.cachedQualityHint = "standard";
    return this.cachedQualityHint;
  }

  getVoices(): TtsVoiceInfo[] {
    if (this.cachedVoices) return this.cachedVoices;
    const backend = this.detectSystemBackend();
    const qualityHint = this.detectSystemQualityHint();
    this.cachedVoices = this.listVoicesFn
      ? this.listVoicesFn(backend)
      : defaultListVoices(backend, qualityHint, this.execFileSyncFn);
    return this.cachedVoices;
  }

  getStatus(settings: Settings, career: CareerProfileUnion | null): TtsStatus {
    const backend = this.detectSystemBackend();
    const systemQualityHint = this.detectSystemQualityHint();
    const provider: TtsProviderId = settings.tts?.provider ?? DEFAULT_TTS_SETTINGS.provider;
    const cloudKeysConfigured: Record<CloudTtsProviderId, boolean> = {
      openai: Boolean((settings.apiKeys.openai || "").trim()),
      gemini: Boolean((settings.apiKeys.gemini || "").trim()),
      groq: Boolean((settings.apiKeys.groq || "").trim()),
    };
    const consent = evaluateCloudTtsExternalConsent(settings, career);
    const systemVoices = backend.kind === "none" ? [] : this.getVoices();
    const kokoroStatus = this.getKokoroStatusFn();
    const availableVoices = getVoicesForProvider(provider, systemVoices);
    const voiceResolution = resolveVoiceWithFallback(
      provider,
      settings.tts?.voice ?? "",
      availableVoices,
    );

    if (provider === "kokoro") {
      const ready = kokoroStatus.state === "ready";
      return {
        provider,
        systemBackendAvailable: backend.kind !== "none",
        systemBackendLabel: backend.label,
        systemQualityHint,
        systemVoices,
        kokoroStatus,
        cloudKeyConfigured: cloudKeysConfigured.openai,
        cloudKeysConfigured,
        externalConsentAllowed: true,
        availableVoices,
        resolvedVoiceId: voiceResolution.voiceId,
        ...(voiceResolution.usedFallback ? { voiceFallbackNotice: voiceResolution.fallbackReason } : {}),
        ready,
        detail: kokoroStatus.detail,
      };
    }

    if (isCloudTtsProvider(provider)) {
      const hasKey = cloudKeysConfigured[provider];
      const providerName =
        provider === "gemini"
          ? "Google Gemini TTS"
          : provider === "groq"
            ? "Groq Orpheus TTS"
            : "OpenAI Cloud TTS";
      const ready = hasKey && consent.action === "allow";
      let detail = `${providerName} ready (natural neural speech).`;
      if (!hasKey) {
        const keyLabel = provider === "gemini" ? "Gemini" : provider === "groq" ? "Groq" : "OpenAI";
        detail = `Add your ${keyLabel} API key in AI providers to use ${providerName}.`;
      } else if (consent.action === "block") {
        detail = consent.message || `Enable External AI processing to allow ${providerName}.`;
      }
      return {
        provider,
        systemBackendAvailable: backend.kind !== "none",
        systemBackendLabel: backend.label,
        systemQualityHint,
        systemVoices,
        kokoroStatus,
        cloudKeyConfigured: cloudKeysConfigured.openai,
        cloudKeysConfigured,
        externalConsentAllowed: consent.action === "allow",
        availableVoices,
        resolvedVoiceId: voiceResolution.voiceId,
        ...(voiceResolution.usedFallback ? { voiceFallbackNotice: voiceResolution.fallbackReason } : {}),
        ready,
        detail,
      };
    }

    const systemReady = backend.kind !== "none";
    const roboticHint =
      systemReady && systemQualityHint === "robotic"
        ? " Note: Linux Speech Dispatcher uses eSpeak-NG, which sounds robotic — install Kokoro Neural (free offline) or select a Cloud Neural voice for natural speech."
        : "";
    return {
      provider: "system",
      systemBackendAvailable: systemReady,
      systemBackendLabel: backend.label,
      systemQualityHint,
      systemVoices,
      kokoroStatus,
      cloudKeyConfigured: cloudKeysConfigured.openai,
      cloudKeysConfigured,
      externalConsentAllowed: consent.action === "allow",
      availableVoices,
      resolvedVoiceId: voiceResolution.voiceId,
      ...(voiceResolution.usedFallback ? { voiceFallbackNotice: voiceResolution.fallbackReason } : {}),
      ready: systemReady,
      detail: systemReady
        ? `${backend.label} ready (local offline playback).${roboticHint}`
        : "No local OS speech engine was found. Install Kokoro Neural voices or select a Cloud TTS provider.",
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
          "No local OS speech engine was found on this device. Install Kokoro Neural voices or choose a Cloud TTS provider in Settings.",
      };
    }

    this.stopSystemSpeech();
    const mySeq = ++this.activeSystemSeq;

    const rate = Math.max(0.5, Math.min(2.0, Number.isFinite(req.rate) ? req.rate : 1.0));
    const pitch = Math.max(
      0.75,
      Math.min(1.25, typeof req.pitch === "number" && Number.isFinite(req.pitch) ? req.pitch : 1.0),
    );
    const volume = Math.max(
      0.1,
      Math.min(1.0, typeof req.volume === "number" && Number.isFinite(req.volume) ? req.volume : 1.0),
    );

    const systemVoices = this.getVoices();
    const resolved = resolveVoiceWithFallback("system", req.voice || "", systemVoices);
    const voice = resolved.voiceId;

    let args: string[];

    if (backend.kind === "spd-say") {
      const spdRate = Math.max(-90, Math.min(90, Math.round((rate - 1.0) * 100)));
      const spdPitch = Math.max(-80, Math.min(80, Math.round((pitch - 1.0) * 100)));
      const spdVolume = Math.max(-95, Math.min(0, Math.round((volume - 1.0) * 100)));
      args = [
        "-w",
        "-N",
        "eave",
        "-m",
        "none",
        "-r",
        String(spdRate),
        "-p",
        String(spdPitch),
        "-i",
        String(spdVolume),
        ...(voice ? ["-y", voice] : []),
        "--",
        req.text,
      ];
    } else if (backend.kind === "espeak-ng" || backend.kind === "espeak") {
      const wpm = Math.max(90, Math.min(340, Math.round(170 * rate)));
      const espeakPitch = Math.max(10, Math.min(95, Math.round(50 * pitch)));
      const espeakAmp = Math.max(10, Math.min(200, Math.round(100 * volume)));
      args = [
        "-s",
        String(wpm),
        "-p",
        String(espeakPitch),
        "-a",
        String(espeakAmp),
        ...(voice ? ["-v", voice] : []),
        "--",
        req.text,
      ];
    } else if (backend.kind === "say") {
      const wpm = Math.max(90, Math.min(360, Math.round(175 * rate)));
      args = ["-r", String(wpm), ...(voice ? ["-v", voice] : []), "--", req.text];
    } else {
      const payloadB64 = Buffer.from(req.text, "utf-8").toString("base64");
      const psRate = Math.max(-8, Math.min(8, Math.round((rate - 1.0) * 8)));
      const psVolume = Math.max(10, Math.min(100, Math.round(volume * 100)));
      const safeVoice = voice ? voice.replace(/'/g, "''") : "";
      const script = [
        "Add-Type -AssemblyName System.Speech;",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
        `$s.Rate = ${psRate};`,
        `$s.Volume = ${psVolume};`,
        ...(safeVoice ? [`try { $s.SelectVoice('${safeVoice}'); } catch {}`] : []),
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
            finish({
              ok: true,
              ...(resolved.usedFallback ? { usedFallback: true, fallbackVoiceId: voice } : {}),
            });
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

    const provider: CloudTtsProviderId =
      req.provider === "gemini" || req.provider === "groq" || req.provider === "openai"
        ? req.provider
        : isCloudTtsProvider(settings.tts?.provider ?? "system")
          ? (settings.tts?.provider as CloudTtsProviderId)
          : "openai";

    const consent = evaluateCloudTtsExternalConsent(
      { tts: { ...DEFAULT_TTS_SETTINGS, ...(settings.tts ?? {}), provider } },
      career,
      req,
    );
    if (consent.action === "block") {
      return {
        ok: false,
        errorCode: "consent-required",
        error: consent.message,
      };
    }

    const key = (settings.apiKeys[provider] || "").trim();
    const secrets = Object.values(settings.apiKeys).filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    const providerLabel =
      provider === "gemini" ? "Google Gemini" : provider === "groq" ? "Groq" : "OpenAI";

    if (!key) {
      return {
        ok: false,
        errorCode: "missing-key",
        error: `No ${providerLabel} API key is saved. Add your ${providerLabel} key in Settings → AI providers, or switch Speech playback to Kokoro Local Neural.`,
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

    const voiceCatalog = getVoicesForProvider(provider);
    const voiceResolved = resolveVoiceWithFallback(provider, req.voice || "", voiceCatalog);
    const model = req.model?.trim() || getDefaultModelForProvider(provider);

    try {
      if (provider === "gemini") {
        const result = this.customGeminiSynthesizeFn
          ? await this.customGeminiSynthesizeFn({
              apiKey: key,
              model,
              voice: voiceResolved.voiceId,
              text: req.text,
              signal: controller.signal,
            })
          : await defaultGeminiTtsSynthesize(
              {
                apiKey: key,
                model,
                voice: voiceResolved.voiceId,
                text: req.text,
                signal: controller.signal,
              },
              this.fetchFn,
              secrets,
            );
        if (callerSignal?.aborted || (controller.signal.aborted && !timedOut)) {
          return { ok: false, cancelled: true, error: "Cancelled" };
        }
        if (result.data.byteLength === 0) {
          return { ok: false, errorCode: "unknown", error: "Gemini returned empty audio." };
        }
        const isWav =
          result.mimeType.includes("wav") ||
          (result.data.byteLength >= 4 &&
            result.data[0] === 0x52 &&
            result.data[1] === 0x49 &&
            result.data[2] === 0x46 &&
            result.data[3] === 0x46);
        const isCompressed =
          result.mimeType.includes("mpeg") ||
          result.mimeType.includes("mp3") ||
          result.mimeType.includes("ogg") ||
          result.mimeType.includes("webm");

        if (isWav || isCompressed) {
          return {
            ok: true,
            audio: result.data,
            mimeType: result.mimeType || "audio/wav",
            ...(voiceResolved.usedFallback
              ? { usedFallback: true, fallbackVoiceId: voiceResolved.voiceId }
              : {}),
          };
        }
        const wav = wrapPcm16MonoAsWav(result.data, parseSampleRateFromMime(result.mimeType));
        return {
          ok: true,
          audio: wav,
          mimeType: "audio/wav",
          ...(voiceResolved.usedFallback
            ? { usedFallback: true, fallbackVoiceId: voiceResolved.voiceId }
            : {}),
        };
      }

      const speed = Math.max(0.5, Math.min(2.0, Number.isFinite(req.rate) ? req.rate : 1.0));
      const url = provider === "groq" ? GROQ_TTS_URL : OPENAI_TTS_URL;
      const bodyPayload: Record<string, unknown> =
        provider === "groq"
          ? {
              model,
              voice: voiceResolved.voiceId,
              input: req.text,
              response_format: "wav",
            }
          : {
              model,
              voice: voiceResolved.voiceId,
              input: req.text,
              response_format: "mp3",
              speed,
            };

      const res = await this.fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyPayload),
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
            error: `${providerLabel} rejected your API key for speech synthesis. Update your key in AI providers or switch to Kokoro Local Neural.`,
          };
        }
        if (res.status === 429) {
          return {
            ok: false,
            errorCode: "rate-limit",
            error: `${providerLabel} speech synthesis rate limit reached. Wait a moment or switch to Kokoro Local Neural.`,
          };
        }
        return {
          ok: false,
          errorCode: "unknown",
          error: `${providerLabel} speech synthesis failed (${res.status}): ${body || "request error."}`,
        };
      }

      const audio = new Uint8Array(await res.arrayBuffer());
      if (audio.byteLength === 0) {
        return { ok: false, errorCode: "unknown", error: `${providerLabel} returned empty audio.` };
      }
      return {
        ok: true,
        audio,
        mimeType: provider === "groq" ? "audio/wav" : "audio/mpeg",
        ...(voiceResolved.usedFallback
          ? { usedFallback: true, fallbackVoiceId: voiceResolved.voiceId }
          : {}),
      };
    } catch (err) {
      if (callerSignal?.aborted || (controller.signal.aborted && !timedOut)) {
        return { ok: false, cancelled: true, error: "Cancelled" };
      }
      const msg = redactSecrets(sanitizeErrorText(err, secrets), secrets);
      const isAuth = /\b(401|403|api key|unauthorized|permission)\b/i.test(msg);
      const isRate = /\b(429|rate limit|quota)\b/i.test(msg);
      return {
        ok: false,
        errorCode: isAuth ? "auth" : isRate ? "rate-limit" : "network",
        error: timedOut
          ? `${providerLabel} speech synthesis timed out. Check your connection or switch to Kokoro Local Neural.`
          : `${providerLabel} speech synthesis could not connect: ${msg}`,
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
    localKokoroManager.shutdown();
  }
}

export const mainTtsService = new MainTtsService();
