import { Pause, Play, RotateCcw, Square, Volume2 } from "./icons";
import { feedback } from "../lib/feedbackService";
import { ttsController, useTtsPlayback } from "../lib/ttsController";
import { useStore } from "../store";
import { Button, Spinner } from "./ui";

interface Props {
  /** Stable identifier for this specific answer/card so multiple items never collide. */
  id: string;
  /** Markdown or plain text content of the answer to read aloud. */
  text: string;
  /** Optional session/thread scope so switching sessions stops playback cleanly. */
  sessionKey?: string;
  compact?: boolean;
  label?: string;
  onOpenTtsSettings?: () => void;
}

export function SpeakControls({
  id,
  text,
  sessionKey,
  compact = false,
  label = "Read aloud",
  onOpenTtsSettings,
}: Props): JSX.Element | null {
  const settings = useStore((s) => s.settings);
  const playback = useTtsPlayback();

  const ttsEnabled = settings?.tts?.enabled ?? true;
  if (!ttsEnabled || !text.trim()) {
    return null;
  }

  const isThisItem = playback.activeId === id;
  const isPlaying = isThisItem && playback.status === "playing";
  const isLoading = isThisItem && playback.status === "loading";
  const isPaused = isThisItem && playback.status === "paused";
  const hasError = isThisItem && playback.status === "error" && Boolean(playback.error);

  const btnSize = compact ? "xs" : "sm";
  const subtleBtn =
    "border-line-subtle bg-transparent text-ink-secondary hover:border-line hover:bg-bg-elevated hover:text-ink-primary";

  const handlePlay = (): void => {
    void ttsController.play(id, text, settings, sessionKey ? { sessionKey } : undefined).catch((err) => {
      feedback.error(
        err instanceof Error ? err.message : "Could not start speech playback.",
        "tts:play-failed",
      );
    });
  };

  if (!isThisItem || playback.status === "idle") {
    return (
      <Button
        variant={compact ? "ghost" : "secondary"}
        size={btnSize}
        className={compact ? undefined : subtleBtn}
        onClick={handlePlay}
        title="Read this response aloud"
        aria-label={label}
      >
        <Volume2 size={compact ? 12 : 14} aria-hidden="true" />
        <span className={compact ? undefined : "font-body-strong"}>{label}</span>
      </Button>
    );
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1" role="group" aria-label="Speech playback controls">
      {isLoading ? (
        <Button variant="secondary" size={btnSize} disabled>
          <Spinner size={12} />
          <span>Preparing…</span>
        </Button>
      ) : isPlaying ? (
        <Button
          variant="secondary"
          size={btnSize}
          onClick={() => void ttsController.pause()}
          title="Pause speech playback"
          aria-label="Pause"
        >
          <Pause size={compact ? 12 : 13} aria-hidden="true" />
          <span>Pause</span>
        </Button>
      ) : isPaused ? (
        <Button
          variant="primary"
          size={btnSize}
          onClick={() => void ttsController.resume()}
          title="Resume speech playback"
          aria-label="Resume"
        >
          <Play size={compact ? 12 : 13} aria-hidden="true" />
          <span>Resume</span>
        </Button>
      ) : null}

      {(isPlaying || isPaused || isLoading) && (
        <>
          <Button
            variant="ghost"
            size={btnSize}
            onClick={() => ttsController.stop()}
            title="Stop speech playback"
            aria-label="Stop playback"
          >
            <Square size={11} className="fill-current" aria-hidden="true" />
            <span>Stop</span>
          </Button>
          <Button
            variant="ghost"
            size={btnSize}
            onClick={() => void ttsController.replay(id, text, settings)}
            title="Replay from beginning"
            aria-label="Replay"
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>Replay</span>
          </Button>
          {playback.totalChunks > 1 && (
            <span className="px-1 font-caption2 tabular-nums text-ink-muted">
              {playback.chunkIndex + 1}/{playback.totalChunks}
            </span>
          )}
          {playback.fallbackNotice && (
            <span className="px-1 font-caption2 text-state-warning" title={playback.fallbackNotice}>
              Fallback voice
            </span>
          )}
        </>
      )}

      {hasError && (
        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-state-error-border bg-state-error-soft px-2 py-0.5 font-caption2 text-state-error">
          <span>{playback.error}</span>
          <Button variant="ghost" size="xs" onClick={handlePlay}>
            Retry
          </Button>
          {onOpenTtsSettings && (
            <Button variant="ghost" size="xs" onClick={onOpenTtsSettings}>
              Speech settings
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
