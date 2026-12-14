import { useSyncExternalStore } from "react";
import {
  DEFAULT_TTS_SETTINGS,
  prepareTextForSpeech,
  splitSpeechChunks,
  type TtsPlaybackSnapshot,
  type TtsProviderId,
} from "../../../shared/tts";
import type { RendererSettings } from "../../../shared/types";

interface TtsBackendBridge {
  speakChunk: (req: { requestId: string; text: string; rate: number; voice?: string }) => Promise<{
    ok: boolean;
    cancelled?: boolean;
    error?: string;
  }>;
  stopSystem: () => void;
  synthesizeCloud: (req: {
    requestId: string;
    text: string;
    model: string;
    voice: string;
    rate: number;
    userConfirmedExternalSend?: boolean;
  }) => Promise<{
    ok: boolean;
    audio?: Uint8Array;
    mimeType?: string;
    cancelled?: boolean;
    error?: string;
    errorCode?: string;
  }>;
  cancelCloud: (requestId?: string) => void;
  getStatus: () => Promise<{
    systemBackendAvailable: boolean;
  }>;
}

export interface TtsControllerDeps {
  bridge?: TtsBackendBridge | null;
  createAudio?: (url: string) => HTMLAudioElement;
}

const INITIAL_SNAPSHOT: TtsPlaybackSnapshot = {
  activeId: null,
  status: "idle",
  chunkIndex: 0,
  totalChunks: 0,
  error: null,
};

/**
 * Single authoritative renderer Text-to-Speech controller.
 * Guarantees at most one answer speaks at a time, chunks arbitrarily long answers
 * naturally without truncation, and supports Play, Pause, Resume, Stop, and Replay.
 */
export class TtsController {
  private snapshot: TtsPlaybackSnapshot = { ...INITIAL_SNAPSHOT };
  private listeners = new Set<() => void>();
  private playSeq = 0;

  private activeRawText = "";
  private activeSettings: RendererSettings | null = null;
  private activeProvider: TtsProviderId = "system";
  private chunks: string[] = [];
  private activeCloudRequestId: string | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeBlobUrl: string | null = null;
  private activeChunkWaitResolve: ((ok: boolean) => void) | null = null;
  private paused = false;

  private readonly customBridge?: TtsBackendBridge | null;
  private readonly createAudioFn?: (url: string) => HTMLAudioElement;

  constructor(deps?: TtsControllerDeps) {
    this.customBridge = deps?.bridge;
    this.createAudioFn = deps?.createAudio;
  }

  private getBridge(): TtsBackendBridge | null {
    if (this.customBridge !== undefined) return this.customBridge;
    if (typeof window !== "undefined" && window.keet?.tts) {
      return window.keet.tts;
    }
    return null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): TtsPlaybackSnapshot => {
    return this.snapshot;
  };

  private setSnapshot(next: Partial<TtsPlaybackSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private cleanupAudioElement(): void {
    if (this.activeAudio) {
      try {
        this.activeAudio.onended = null;
        this.activeAudio.onerror = null;
        this.activeAudio.pause();
        this.activeAudio.src = "";
      } catch {
        // Ignore cleanup errors.
      }
      this.activeAudio = null;
    }
    if (this.activeBlobUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(this.activeBlobUrl);
      } catch {
        // Ignore URL cleanup errors.
      }
      this.activeBlobUrl = null;
    }
    if (this.activeChunkWaitResolve) {
      const resolve = this.activeChunkWaitResolve;
      this.activeChunkWaitResolve = null;
      resolve(false);
    }
  }

  private cancelHardwarePlayback(): void {
    const bridge = this.getBridge();
    bridge?.stopSystem();
    if (this.activeCloudRequestId) {
      bridge?.cancelCloud(this.activeCloudRequestId);
      this.activeCloudRequestId = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speechSynthesis errors.
      }
    }
    this.cleanupAudioElement();
  }

  stop(): void {
    this.playSeq += 1;
    this.paused = false;
    this.chunks = [];
    this.activeRawText = "";
    this.cancelHardwarePlayback();
    this.setSnapshot({
      activeId: null,
      status: "idle",
      chunkIndex: 0,
      totalChunks: 0,
      error: null,
      errorAction: undefined,
    });
  }

  /** Stops playback only if the specified answer ID is currently active. */
  stopIfActive(id: string): void {
    if (this.snapshot.activeId === id) {
      this.stop();
    }
  }

  async play(
    id: string,
    rawMarkdown: string,
    settings: RendererSettings | null,
    opts?: { userConfirmedExternalSend?: boolean },
  ): Promise<void> {
    const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(settings?.tts ?? {}) };
    const clean = prepareTextForSpeech(rawMarkdown);
    if (!clean) {
      this.setSnapshot({
        activeId: id,
        status: "error",
        chunkIndex: 0,
        totalChunks: 0,
        error: "Nothing readable to speak in this response.",
        errorAction: undefined,
      });
      return;
    }

    const provider: TtsProviderId = ttsCfg.provider === "openai" ? "openai" : "system";
    const chunkMax = provider === "openai" ? 1800 : 220;
    const chunks = splitSpeechChunks(clean, chunkMax);
    if (chunks.length === 0) {
      this.setSnapshot({
        activeId: id,
        status: "error",
        error: "Nothing readable to speak in this response.",
      });
      return;
    }

    this.playSeq += 1;
    const mySeq = this.playSeq;
    this.paused = false;
    this.cancelHardwarePlayback();

    this.activeRawText = rawMarkdown;
    this.activeSettings = settings;
    this.activeProvider = provider;
    this.chunks = chunks;

    this.setSnapshot({
      activeId: id,
      status: provider === "openai" ? "loading" : "playing",
      chunkIndex: 0,
      totalChunks: chunks.length,
      error: null,
      errorAction: undefined,
    });

    await this.runFromChunk(mySeq, id, 0, opts?.userConfirmedExternalSend);
  }

  async pause(): Promise<void> {
    if (!this.snapshot.activeId || (this.snapshot.status !== "playing" && this.snapshot.status !== "loading")) {
      return;
    }
    this.paused = true;
    this.playSeq += 1;

    if (this.activeProvider === "openai" && this.activeAudio && !this.activeAudio.paused) {
      try {
        this.activeAudio.pause();
      } catch {
        // Ignore audio pause errors.
      }
      this.setSnapshot({ status: "paused" });
      return;
    }

    // For system speech, cancel active chunk and mark paused at current chunkIndex so resume replays cleanly.
    this.cancelHardwarePlayback();
    this.setSnapshot({ status: "paused" });
  }

  async resume(): Promise<void> {
    const activeId = this.snapshot.activeId;
    if (!activeId || this.snapshot.status !== "paused") {
      return;
    }
    this.paused = false;
    const mySeq = ++this.playSeq;

    if (this.activeProvider === "openai" && this.activeAudio) {
      this.setSnapshot({ status: "playing", error: null });
      const audio = this.activeAudio;
      const resumedOk = await new Promise<boolean>((resolve) => {
        this.activeChunkWaitResolve = resolve;
        audio.onended = () => {
          this.activeChunkWaitResolve = null;
          resolve(true);
        };
        audio.onerror = () => {
          this.activeChunkWaitResolve = null;
          resolve(false);
        };
        void audio.play().catch(() => {
          this.activeChunkWaitResolve = null;
          resolve(false);
        });
      });
      if (this.playSeq !== mySeq) return;
      if (!resumedOk) {
        this.setSnapshot({
          status: "error",
          error: "Could not resume audio playback.",
          errorAction: "open-tts-settings",
        });
        return;
      }
      this.cleanupAudioElement();
      const nextIndex = this.snapshot.chunkIndex + 1;
      await this.runFromChunk(mySeq, activeId, nextIndex);
      return;
    }

    this.setSnapshot({ status: "playing", error: null });
    await this.runFromChunk(mySeq, activeId, this.snapshot.chunkIndex);
  }

  async replay(
    id?: string,
    rawMarkdown?: string,
    settings?: RendererSettings | null,
  ): Promise<void> {
    const targetId = id ?? this.snapshot.activeId;
    const targetText = rawMarkdown ?? this.activeRawText;
    const targetSettings = settings !== undefined ? settings : this.activeSettings;
    if (!targetId || !targetText) return;
    await this.play(targetId, targetText, targetSettings);
  }

  private async runFromChunk(
    mySeq: number,
    id: string,
    startIdx: number,
    userConfirmedExternalSend?: boolean,
  ): Promise<void> {
    const bridge = this.getBridge();
    const ttsCfg = { ...DEFAULT_TTS_SETTINGS, ...(this.activeSettings?.tts ?? {}) };

    for (let idx = startIdx; idx < this.chunks.length; idx++) {
      if (this.playSeq !== mySeq || this.paused) return;
      const chunkText = this.chunks[idx];
      this.setSnapshot({
        activeId: id,
        status: this.activeProvider === "openai" ? "loading" : "playing",
        chunkIndex: idx,
        totalChunks: this.chunks.length,
        error: null,
        errorAction: undefined,
      });

      if (this.activeProvider === "openai") {
        if (!bridge) {
          this.setSnapshot({
            status: "error",
            error: "Cloud speech playback bridge is unavailable.",
            errorAction: "open-tts-settings",
          });
          return;
        }
        const requestId = `tts-cloud-${crypto.randomUUID()}`;
        this.activeCloudRequestId = requestId;
        const synth = await bridge.synthesizeCloud({
          requestId,
          text: chunkText,
          model: ttsCfg.model || "tts-1",
          voice: ttsCfg.voice || "alloy",
          rate: ttsCfg.rate || 1.0,
          ...(userConfirmedExternalSend !== undefined ? { userConfirmedExternalSend } : {}),
        });
        if (this.activeCloudRequestId === requestId) {
          this.activeCloudRequestId = null;
        }
        if (this.playSeq !== mySeq || this.paused || synth.cancelled) return;

        if (!synth.ok || !synth.audio) {
          this.setSnapshot({
            status: "error",
            error: synth.error || "OpenAI speech synthesis failed.",
            errorAction:
              synth.errorCode === "missing-key" || synth.errorCode === "auth"
                ? "open-ai-settings"
                : "open-tts-settings",
          });
          return;
        }

        const playedOk = await this.playAudioBytes(mySeq, synth.audio, synth.mimeType || "audio/mpeg");
        if (this.playSeq !== mySeq || this.paused) return;
        if (!playedOk) {
          this.setSnapshot({
            status: "error",
            error: "Audio device could not play the synthesized speech.",
            errorAction: "open-tts-settings",
          });
          return;
        }
      } else {
        // Local system TTS: prefer main-process OS engine (works reliably on Ubuntu speech-dispatcher, macOS say, Windows Speech),
        // with browser Web Speech API fallback if main reports no OS engine AND browser voices exist.
        if (bridge) {
          const res = await bridge.speakChunk({
            requestId: `tts-sys-${crypto.randomUUID()}`,
            text: chunkText,
            rate: ttsCfg.rate || 1.0,
            voice: ttsCfg.voice || undefined,
          });
          if (this.playSeq !== mySeq || this.paused || res.cancelled) return;
          if (!res.ok) {
            const webSpoke = await this.tryWebSpeechFallback(mySeq, chunkText, ttsCfg.rate || 1.0);
            if (this.playSeq !== mySeq || this.paused) return;
            if (!webSpoke) {
              this.setSnapshot({
                status: "error",
                error:
                  res.error ||
                  "Speech playback is unavailable on this device. Check Speech playback settings.",
                errorAction: "open-tts-settings",
              });
              return;
            }
          }
        } else {
          const webSpoke = await this.tryWebSpeechFallback(mySeq, chunkText, ttsCfg.rate || 1.0);
          if (this.playSeq !== mySeq || this.paused) return;
          if (!webSpoke) {
            this.setSnapshot({
              status: "error",
              error: "Speech synthesis is unavailable in this environment.",
              errorAction: "open-tts-settings",
            });
            return;
          }
        }
      }
    }

    if (this.playSeq === mySeq && !this.paused) {
      this.cleanupAudioElement();
      this.setSnapshot({
        activeId: null,
        status: "idle",
        chunkIndex: 0,
        totalChunks: 0,
        error: null,
        errorAction: undefined,
      });
    }
  }

  private async playAudioBytes(mySeq: number, bytes: Uint8Array, mimeType: string): Promise<boolean> {
    this.cleanupAudioElement();
    if (typeof Blob === "undefined" || typeof URL === "undefined") {
      return false;
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mimeType });
    const url = URL.createObjectURL(blob);
    this.activeBlobUrl = url;

    const audio = this.createAudioFn ? this.createAudioFn(url) : new Audio(url);
    this.activeAudio = audio;
    this.setSnapshot({ status: "playing" });

    const ok = await new Promise<boolean>((resolve) => {
      this.activeChunkWaitResolve = resolve;
      audio.onended = () => {
        this.activeChunkWaitResolve = null;
        resolve(true);
      };
      audio.onerror = () => {
        this.activeChunkWaitResolve = null;
        resolve(false);
      };
      void audio.play().catch(() => {
        this.activeChunkWaitResolve = null;
        resolve(false);
      });
    });

    if (this.playSeq === mySeq && !this.paused) {
      this.cleanupAudioElement();
    }
    return ok;
  }

  private async tryWebSpeechFallback(mySeq: number, text: string, rate: number): Promise<boolean> {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      return false;
    }
    const synth = window.speechSynthesis;
    const voices = synth.getVoices();
    if (!voices || voices.length === 0) {
      return false;
    }

    return new Promise<boolean>((resolve) => {
      try {
        synth.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = Math.max(0.5, Math.min(2.0, rate));
        utter.onend = () => resolve(this.playSeq === mySeq);
        utter.onerror = () => resolve(false);
        synth.speak(utter);
      } catch {
        resolve(false);
      }
    });
  }
}

export const ttsController = new TtsController();

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("beforeunload", () => ttsController.stop());
}

export function useTtsPlayback(): TtsPlaybackSnapshot {
  return useSyncExternalStore(ttsController.subscribe, ttsController.getSnapshot);
}
