import { useEffect, useRef, useState, type PointerEvent } from "react";
import { APP_NAME } from "@shared/branding";
import type { OverlaySyncPayload } from "@shared/ipc";
import type { RendererSettings } from "@shared/types";
import { sanitizeErrorText } from "@shared/feedback";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { EaveBrandTile, useApplyTheme } from "../components/EaveBrand";
import {
  AppWindow,
  Copy,
  GripVertical,
  ICON_STROKE,
  MousePointerClick,
  X,
  Zap,
} from "../components/icons";
import {
  Button,
  IconButton,
  Kbd,
  Notice,
  Skeleton,
  StatusIndicator,
  ToastViewport,
  type StatusTone,
} from "../components/ui";

const EMPTY: OverlaySyncPayload = {
  listening: false,
  transcribing: false,
  status: "Ready when you are.",
  error: null,
  lastQuestion: "",
  answer: "",
  answering: false,
  provider: "",
  persona: "",
};

export function OverlayApp(): JSX.Element {
  const [state, setState] = useState<OverlaySyncPayload>(EMPTY);
  const [settings, setSettings] = useState<RendererSettings | null>(null);
  const [dragging, setDragging] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dragPointerId = useRef<number | null>(null);

  useApplyTheme(settings?.appearance?.theme);

  useEffect(() => {
    const off = window.keet.overlay.onSync(setState);
    window.keet.overlay.requestSync();
    return off;
  }, []);

  useEffect(() => {
    window.keet.settings.get().then(setSettings);
    return window.keet.settings.onChanged(setSettings);
  }, []);

  useEffect(() => {
    if (state.answering) {
      bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
    }
  }, [state.answer, state.answering]);

  const rawOpacity = settings?.overlay.opacity ?? 0.95;
  const surfaceOpacity = Math.max(0.7, Math.min(1, rawOpacity));
  const headerOpacity = Math.min(1, surfaceOpacity + 0.04);
  const fontSize = settings?.overlay.fontSize ?? 14;
  const clickThrough = Boolean(settings?.overlay.clickThrough);

  const onHeaderPointerDown = (e: PointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, a, input, select")) return;
    e.preventDefault();
    dragPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    window.keet.overlay.dragStart();
  };

  const onHeaderPointerMove = (e: PointerEvent<HTMLElement>): void => {
    if (dragPointerId.current !== e.pointerId) return;
    window.keet.overlay.dragMove();
  };

  const onHeaderPointerUp = (e: PointerEvent<HTMLElement>): void => {
    if (dragPointerId.current !== e.pointerId) return;
    dragPointerId.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    window.keet.overlay.dragEnd();
  };

  const copyAnswer = async (): Promise<void> => {
    if (!state.answer) return;
    const ok = await copyTextToClipboard(state.answer);
    if (ok) {
      feedback.success("Answer copied", "overlay:copy");
    } else {
      feedback.error("Couldn't copy to clipboard. Try again.", "overlay:copy-error");
    }
  };

  const toggleClickThrough = async (): Promise<void> => {
    const next = !clickThrough;
    window.keet.overlay.setClickThrough(next);
    try {
      const updated = await window.keet.settings.set({ overlay: { clickThrough: next } });
      setSettings(updated);
      if (next) feedback.info("Click-through enabled", "overlay:click-through");
    } catch (err) {
      window.keet.overlay.setClickThrough(!next);
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save click-through setting.",
        "overlay:settings-error",
      );
    }
  };

  const isMac = navigator.platform.toLowerCase().includes("mac");
  const modKey = isMac ? "⌘" : "Ctrl";

  const statusMeta: { label: string; tone: StatusTone; pulse: boolean } = state.answering
    ? { label: "Writing answer…", tone: "accent", pulse: true }
    : state.transcribing
      ? { label: "Transcribing speech…", tone: "accent", pulse: true }
      : state.answer
        ? { label: "Suggested answer ready", tone: "success", pulse: false }
        : state.listening
          ? { label: "Listening", tone: "success", pulse: true }
          : { label: "Ready", tone: "neutral", pulse: false };

  return (
    <div className="h-screen w-screen p-2.5 select-none">
      <div
        className="relative flex h-full flex-col overflow-hidden rounded-2xl border border-line text-ink-primary backdrop-blur-xl"
        style={{
          backgroundColor: `rgba(var(--overlay-rgb), ${surfaceOpacity})`,
          boxShadow: "var(--shadow-overlay)",
        }}
      >
        {/* Draggable header bar */}
        <header
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={onHeaderPointerUp}
          onPointerCancel={onHeaderPointerUp}
          className={`flex h-11 shrink-0 items-center gap-1.5 border-b border-line-subtle px-2.5 ${
            dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          style={{
            backgroundColor: `rgba(var(--overlay-header-rgb), ${headerOpacity})`,
          }}
          title="Drag to move floating assistant"
        >
          <GripVertical
            size={14}
            strokeWidth={ICON_STROKE}
            className="shrink-0 text-ink-muted/75"
            aria-hidden="true"
          />

          <EaveBrandTile size="xs" />

          <span
            translate="no"
            className="shrink-0 text-[13px] font-medium tracking-[-0.015em] text-ink-primary"
          >
            {APP_NAME}
          </span>

          {state.persona && (
            <span className="ml-0.5 truncate rounded-md border border-line-subtle bg-bg-surface/80 px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
              {state.persona}
            </span>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void toggleClickThrough()}
              className={
                clickThrough
                  ? "h-[26px] border-state-warning-border bg-state-warning-soft px-2 text-[11px] text-state-warning hover:border-state-warning"
                  : "h-[26px] px-2 text-[11px] text-ink-secondary"
              }
              title={
                clickThrough
                  ? `Click-through active (${modKey}+Shift+C to unlock)`
                  : `Enable click-through mode (${modKey}+Shift+C to toggle)`
              }
            >
              <MousePointerClick size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>{clickThrough ? "Locked" : "Pass-through"}</span>
            </Button>

            <IconButton
              size="xs"
              variant="ghost"
              onClick={() => window.keet.app.showControl()}
              title="Open main Eave window"
              aria-label="Open main Eave window"
            >
              <AppWindow size={14} strokeWidth={ICON_STROKE} />
            </IconButton>

            <IconButton
              size="xs"
              variant="ghost"
              onClick={() => window.keet.overlay.triggerAnswer()}
              title={`Answer latest remark (${modKey}+Enter)`}
              aria-label="Answer now"
            >
              <Zap size={14} strokeWidth={ICON_STROKE} />
            </IconButton>

            <IconButton
              size="xs"
              variant="ghost"
              onClick={() => window.keet.overlay.setVisible(false)}
              title={`Hide overlay (${modKey}+\\)`}
              aria-label="Hide overlay"
            >
              <X size={14} strokeWidth={ICON_STROKE} />
            </IconButton>
          </div>
        </header>

        {/* Quiet status & quick-copy sub-bar */}
        <div
          aria-live="polite"
          className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line-subtle px-3.5"
        >
          <StatusIndicator
            tone={statusMeta.tone}
            pulse={statusMeta.pulse}
            label={statusMeta.label}
            className="text-[12px] text-ink-secondary"
          />

          {state.answer && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyAnswer()}
              className="h-6 px-2 text-[11.5px]"
              title="Copy suggested response"
            >
              <Copy size={12} strokeWidth={ICON_STROKE} />
              <span>Copy</span>
            </Button>
          )}
        </div>

        {/* Click-through recovery notice */}
        {clickThrough && (
          <div className="shrink-0 px-3 pt-2.5">
            <Notice
              tone="warning"
              compact
              message={`Click-through is on. Press ${modKey}+Shift+C or use the tray icon to regain control.`}
            />
          </div>
        )}

        {/* Inline error notice */}
        {state.error && (
          <div className="shrink-0 px-3 pt-2.5">
            <Notice tone="error" compact message={state.error} />
          </div>
        )}

        {/* Response body */}
        <div
          ref={bodyRef}
          className="scroll-panel min-h-0 flex-1 overflow-y-auto px-4 py-3.5 select-text"
        >
          {state.lastQuestion && (state.answer || state.answering) && (
            <div className="mb-3.5 rounded-[10px] bg-accent-tint px-3 py-2">
              <div className="mb-0.5 text-[10.5px] font-medium text-accent-text">Question</div>
              <div className="text-[12.5px] leading-snug text-ink-primary">
                {state.lastQuestion}
              </div>
            </div>
          )}

          {state.answering && !state.answer ? (
            <div className="space-y-2.5 pt-1" aria-label="Generating response">
              <Skeleton className="mb-3.5 h-3.5 w-[64%]" />
              <Skeleton className="h-3 w-[94%]" />
              <Skeleton className="h-3 w-[86%]" />
              <Skeleton className="h-3 w-[68%]" />
            </div>
          ) : state.answer ? (
            <AnswerMarkdown
              content={state.answer}
              streaming={state.answering}
              style={{ fontSize }}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center">
              <EaveBrandTile size="md" />
              <p className="mt-3 text-[14px] font-medium text-ink-primary">
                {state.listening ? "Listening for questions" : "Ready when you are"}
              </p>
              <p className="mt-1 max-w-[260px] text-[12px] leading-relaxed text-ink-muted">
                {state.listening
                  ? "Suggested answers will appear here automatically."
                  : "Drag the top bar to position this window alongside your call."}
              </p>
              <div className="mt-3.5 inline-flex items-center gap-1 text-[11.5px] text-ink-muted">
                <Kbd>{modKey}</Kbd>
                <Kbd>\</Kbd>
                <span className="ml-0.5">to hide</span>
              </div>
            </div>
          )}
        </div>

        <ToastViewport className="bottom-3" />
      </div>
    </div>
  );
}
