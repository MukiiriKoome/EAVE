/** Shared text-to-speech types, curated presets, and Markdown speech preparation helpers. */

export type TtsProviderId = "system" | "openai";

export interface TtsSettings {
  /** Master toggle showing/hiding read-aloud speaker controls. Default true. */
  enabled: boolean;
  /** Speech backend ("system" runs locally via OS speech; "openai" uses OpenAI cloud TTS). */
  provider: TtsProviderId;
  /** Provider-specific voice identifier ("" = system default / "alloy"). */
  voice: string;
  /** Cloud TTS model ID ("tts-1" | "gpt-4o-mini-tts"). */
  model: string;
  /** Speech playback rate multiplier (0.75 - 1.5). Default 1.0. */
  rate: number;
  /** Opt-in: automatically read completed AI answers aloud in Conversation. Default false. */
  autoRead: boolean;
}

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  enabled: true,
  provider: "system",
  voice: "",
  model: "tts-1",
  rate: 1.0,
  autoRead: false,
};

export const OPENAI_TTS_MODELS = ["tts-1", "tts-1-hd", "gpt-4o-mini-tts"] as const;

export const OPENAI_TTS_VOICES = [
  { id: "alloy", label: "Alloy (Balanced)" },
  { id: "ash", label: "Ash (Warm)" },
  { id: "coral", label: "Coral (Expressive)" },
  { id: "echo", label: "Echo (Calm)" },
  { id: "fable", label: "Fable (Clear)" },
  { id: "nova", label: "Nova (Crisp)" },
  { id: "onyx", label: "Onyx (Deep)" },
  { id: "sage", label: "Sage (Steady)" },
  { id: "shimmer", label: "Shimmer (Bright)" },
] as const;

export interface TtsVoiceInfo {
  id: string;
  label: string;
  language?: string;
}

export interface TtsStatus {
  provider: TtsProviderId;
  systemBackendAvailable: boolean;
  systemBackendLabel: string;
  systemVoices: TtsVoiceInfo[];
  cloudKeyConfigured: boolean;
  externalConsentAllowed: boolean;
  ready: boolean;
  detail: string;
}

export type TtsPlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface TtsPlaybackSnapshot {
  activeId: string | null;
  status: TtsPlaybackStatus;
  chunkIndex: number;
  totalChunks: number;
  error: string | null;
  errorAction?: "open-tts-settings" | "open-ai-settings";
}

export interface TtsSpeakChunkRequest {
  requestId: string;
  text: string;
  rate: number;
  voice?: string;
}

export interface TtsSpeakChunkResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface TtsCloudSynthesizeRequest {
  requestId: string;
  text: string;
  model: string;
  voice: string;
  rate: number;
  userConfirmedExternalSend?: boolean;
}

export interface TtsCloudSynthesizeResult {
  ok: boolean;
  audio?: Uint8Array;
  mimeType?: string;
  cancelled?: boolean;
  error?: string;
  errorCode?: "missing-key" | "consent-required" | "auth" | "rate-limit" | "network" | "unknown";
}

/**
 * Converts Markdown-formatted AI responses into natural spoken prose while preserving
 * sentence endings and paragraph pauses, replacing raw symbols and long code blocks cleanly.
 */
export function prepareTextForSpeech(rawMarkdown: string): string {
  if (!rawMarkdown) return "";

  let text = rawMarkdown.replace(/\r\n/g, "\n");

  // Replace fenced code blocks with a brief spoken cue (unless tiny single-line expression).
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_match, body: string) => {
    const trimmed = body.trim();
    if (!trimmed) return "";
    const lineCount = trimmed.split("\n").length;
    if (lineCount <= 1 && trimmed.length <= 60) {
      return ` ${trimmed}. `;
    }
    return "\nCode example omitted from speech.\n";
  });

  // Unwrap markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
  // Remove images ![alt](url)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  // Strip inline code backticks
  text = text.replace(/`([^`]+)`/g, "$1");
  // Strip bold / italic / strikethrough markers while keeping words
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");
  text = text.replace(/~~(.*?)~~/g, "$1");

  // Normalize headings to natural paused lines
  text = text.replace(/^\s{0,3}#{1,6}\s+(.+)$/gm, (_m, heading: string) => {
    const clean = heading.trim();
    return /[.!?:]$/.test(clean) ? `\n${clean}\n` : `\n${clean}.\n`;
  });

  // Normalize blockquotes and horizontal rules
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*([-*_]){3,}\s*$/gm, "\n");

  // Convert list bullets into clean sentence lines so TTS pauses naturally between bullets
  text = text.replace(/^\s*[-*•]\s+(.+)$/gm, (_m, item: string) => {
    const clean = item.trim();
    return /[.!?:,;]$/.test(clean) ? clean : `${clean}.`;
  });
  text = text.replace(/^\s*(\d+)[.)]\s+(.+)$/gm, (_m, num: string, item: string) => {
    const clean = item.trim();
    const ended = /[.!?:,;]$/.test(clean) ? clean : `${clean}.`;
    return `${num}. ${ended}`;
  });

  // Strip stray pipe tables / excessive punctuation clutter
  text = text.replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, "");
  text = text.replace(/\|/g, ", ");

  // Collapse multiple blank lines to double newline (paragraph boundary)
  text = text
    .split(/\n{2,}/)
    .map((para) =>
      para
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean)
    .join("\n\n");

  return text.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Splits prepared speech text into natural paragraph/sentence chunks without truncating
 * any part of long answers.
 */
export function splitSpeechChunks(preparedText: string, maxChars = 220): string[] {
  const clean = preparedText.trim();
  if (!clean) return [];
  const limit = Math.max(80, Math.min(4000, maxChars));

  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const para of paragraphs) {
    if (para.length <= limit) {
      chunks.push(para);
      continue;
    }

    // Split on sentence boundaries while keeping terminal punctuation.
    const sentences = para.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [para];
    let current = "";

    const flushCurrent = (): void => {
      const trimmed = current.trim();
      if (trimmed) chunks.push(trimmed);
      current = "";
    };

    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;

      if (sentence.length > limit) {
        flushCurrent();
        // Split extra-long sentences at clause punctuation or word boundaries without dropping words.
        let remaining = sentence;
        while (remaining.length > limit) {
          const slice = remaining.slice(0, limit);
          let breakAt = Math.max(
            slice.lastIndexOf(", "),
            slice.lastIndexOf("; "),
            slice.lastIndexOf(": "),
            slice.lastIndexOf(" — "),
          );
          if (breakAt < Math.floor(limit * 0.4)) {
            breakAt = slice.lastIndexOf(" ");
          }
          if (breakAt <= 0) {
            breakAt = limit;
          } else {
            breakAt += 1;
          }
          const part = remaining.slice(0, breakAt).trim();
          if (part) chunks.push(part);
          remaining = remaining.slice(breakAt).trim();
        }
        if (remaining) current = remaining;
        continue;
      }

      if (!current) {
        current = sentence;
      } else if (current.length + 1 + sentence.length <= limit) {
        current = `${current} ${sentence}`;
      } else {
        flushCurrent();
        current = sentence;
      }
    }

    flushCurrent();
  }

  return chunks;
}
