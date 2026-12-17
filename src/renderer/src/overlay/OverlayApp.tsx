import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { APP_NAME } from "@shared/branding";
import type { OverlaySyncPayload } from "@shared/ipc";
import { shouldAcceptOverlaySync } from "@shared/sessionSync";
import type { RendererSettings } from "@shared/types";
import { sanitizeErrorText } from "@shared/feedback";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { AnswerMarkdown } from "../components/AnswerMarkdown";
import { EaveBrandTile, useApplyTheme } from "../components/EaveBrand";
import {
  AppWindow,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  ICON_STROKE,
  MousePointerClick,
  SlidersHorizontal,
  X,
  Zap,
} from "../components/icons";
import {
  Button,
  CommandPalette,
  FOCUS_RING,
  IconButton,
  Kbd,
  Notice,
  Popover,
  RangeSlider,
  Skeleton,
  StatusIndicator,
  ToastViewport,
  Tooltip,
  type StatusTone,
  type CommandPaletteItem,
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
  previousAnswers: [],
};

const MIN_READABLE_OPACITY = 0.7;

export function OverlayApp(): JSX.Element {
  const [state, setState] = useState<OverlaySyncPayload>(EMPTY);
  const [settings, setSettings] = useState<RendererSettings | null>(null);
  const [dragging, setDragging] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [liveOpacity, setLiveOpacity] = useState<number | null>(null);
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expandedPrevId, setExpandedPrevId] = useState<string | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [isDocumentVisible, setIsDocumentVisible] = useState<boolean>(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible",
  );

  useEffect(() => {
    const handleVisibility = (): void => {
      setIsDocumentVisible(document.visibilityState === "visible");
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  // Determine modifier key label early for use in callbacks and UI
  const isMac = navigator.platform.toLowerCase().includes("mac");
  const modKey = isMac ? "⌘" : "Ctrl";

  const bodyRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const dragPointerId = useRef<number | null>(null);
  const lastGenerationRef = useRef(0);
  const expectedSessionIdRef = useRef<string | null>(null);

  useApplyTheme(settings?.appearance?.theme);

  useEffect(() => {
    const off = window.eave.overlay.onSync((incoming) => {
      if (!shouldAcceptOverlaySync(incoming, lastGenerationRef.current, expectedSessionIdRef.current)) {
        return;
      }
      const nextGen = incoming.sessionGeneration ?? lastGenerationRef.current;
      const sessionChanged = nextGen > lastGenerationRef.current || incoming.sessionId !== expectedSessionIdRef.current;
      lastGenerationRef.current = nextGen;
      expectedSessionIdRef.current = incoming.sessionId ?? null;
      if (sessionChanged || incoming.sessionState === "ended") {
        setHistoryOpen(false);
        setExpandedPrevId(null);
        setShowJumpLatest(false);
      }
      setState(incoming);
    });
    window.eave.overlay.requestSync();
    return off;
  }, []);

  useEffect(() => {
    window.eave.settings.get().then(setSettings);
    return window.eave.settings.onChanged((next) => {
      setSettings(next);
      setLiveOpacity(null);
    });
  }, []);

  // Reset stale drag state if the overlay loses focus mid-drag (e.g. compositor interruption).
  useEffect(() => {
    const onBlur = (): void => {
      if (dragPointerId.current !== null) {
        dragPointerId.current = null;
        setDragging(false);
        window.eave.overlay.dragEnd();
      }
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  // Keyboard shortcuts for overlay (⌘K command palette, ⌘Enter answer, ⌘\ hide)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      } else if (e.key === "Enter") {
        if (!state.answering) {
          e.preventDefault();
          window.eave.overlay.triggerAnswer();
        }
      } else if (e.key === "\\" || e.key === "|") {
        e.preventDefault();
        window.eave.overlay.setVisible(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.answering]);

  // Smart-scroll while streaming: follow bottom unless the user scrolled up to read.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !state.answering) return;
    if (stickToBottomRef.current) {
      el.scrollTo({ top: el.scrollHeight });
    }
  }, [state.answer, state.answering]);

  const onBodyScroll = (): void => {
    const el = bodyRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 48;
    stickToBottomRef.current = nearBottom;
    setShowJumpLatest(!nearBottom && state.answering);
  };

  const jumpToLatest = (): void => {
    const el = bodyRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJumpLatest(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const persistedOpacity = settings?.overlay.opacity ?? 0.95;
  const surfaceOpacity = Math.max(
    MIN_READABLE_OPACITY,
    Math.min(1, liveOpacity ?? persistedOpacity),
  );
  const headerOpacity = Math.min(1, surfaceOpacity + 0.04);
  const fontSize = settings?.overlay.fontSize ?? 14;
  const clickThrough = Boolean(settings?.overlay.clickThrough);

  const onHeaderPointerDown = (e: PointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    // Exclude interactive elements and floating UI from triggering drag
    if (
      target.closest("button, a, input, select, [role='dialog'], [role='menu'], [role='tooltip'], [data-overlay-drag-exclude]")
    ) return;
    e.preventDefault();
    setControlsOpen(false);
    dragPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    window.eave.overlay.dragStart();
  };

  const onHeaderPointerMove = (e: PointerEvent<HTMLElement>): void => {
    if (dragPointerId.current !== e.pointerId) return;
    window.eave.overlay.dragMove();
  };

  const onHeaderPointerUp = (e: PointerEvent<HTMLElement>): void => {
    if (dragPointerId.current !== e.pointerId) return;
    dragPointerId.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    window.eave.overlay.dragEnd();
  };

  const copyText = useCallback(async (text: string, label = "Answer copied"): Promise<void> => {
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      feedback.success(label, "overlay:copy");
    } else {
      feedback.error("Couldn't copy to clipboard. Try again.", "overlay:copy-error");
    }
  }, []);

  const commitOpacity = async (value: number): Promise<void> => {
    const clamped = Math.max(MIN_READABLE_OPACITY, Math.min(1, Number(value.toFixed(2))));
    setLiveOpacity(clamped);
    try {
      const updated = await window.eave.settings.set({ overlay: { opacity: clamped } });
      setSettings(updated);
    } catch (err) {
      setLiveOpacity(null);
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save opacity setting.",
        "overlay:opacity-error",
      );
    }
  };

  const setClickThroughMode = useCallback(async (next: boolean): Promise<void> => {
    setControlsOpen(false);
    window.eave.overlay.setClickThrough(next);
    try {
      const updated = await window.eave.settings.set({ overlay: { clickThrough: next } });
      setSettings(updated);
      if (next) {
        feedback.info(`Click-through enabled (${modKey}+Shift+C to unlock)`, "overlay:click-through");
      } else {
        feedback.info("Click-through disabled", "overlay:click-through");
      }
    } catch (err) {
      window.eave.overlay.setClickThrough(!next);
      feedback.error(
        sanitizeErrorText(err) || "Couldn't save click-through setting.",
        "overlay:settings-error",
      );
    }
  }, [modKey]);

  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [
      {
        id: "answer-now",
        label: "Answer now",
        shortcut: `${modKey}Enter`,
        action: () => window.eave.overlay.triggerAnswer(),
        disabled: state.answering,
      },
      {
        id: "copy-answer",
        label: "Copy suggested answer",
        shortcut: `${modKey}C`,
        action: () => state.answer && copyText(state.answer),
        disabled: !state.answer,
      },
      {
        id: "toggle-click-through",
        label: clickThrough ? "Disable click-through" : "Enable click-through",
        shortcut: `${modKey}⇧C`,
        action: () => void setClickThroughMode(!clickThrough),
      },
      {
        id: "hide-overlay",
        label: "Hide overlay",
        shortcut: `${modKey}\\`,
        action: () => window.eave.overlay.setVisible(false),
      },
      {
        id: "open-main-window",
        label: "Open main Eave window",
        action: () => window.eave.app.showControl(),
      },
    ];
    return items;
  }, [state.answering, state.answer, clickThrough, modKey, setClickThroughMode, copyText]);

  const statusMeta: { label: string; tone: StatusTone; pulse: boolean } = state.answering
    ? { label: "Writing answer…", tone: "accent", pulse: isDocumentVisible }
    : state.transcribing
      ? { label: "Transcribing speech…", tone: "accent", pulse: isDocumentVisible }
      : state.answer
        ? { label: "Suggested answer ready", tone: "success", pulse: false }
        : state.listening
          ? { label: "Listening", tone: "success", pulse: isDocumentVisible }
          : state.sessionState === "active"
            ? { label: "Paused", tone: "neutral", pulse: false }
            : { label: "Ready", tone: "neutral", pulse: false };

  const previousAnswers = state.previousAnswers ?? [];

  return (
    <div className="h-screen w-screen p-2.5 select-none">
      <div
        className={`relative flex h-full flex-col overflow-hidden rounded-2xl border border-line text-ink-primary ${
          isDocumentVisible ? "backdrop-blur-xl" : ""
        }`}
        style={{
          backgroundColor: `rgba(var(--overlay-rgb), ${surfaceOpacity})`,
          boxShadow: "var(--shadow-overlay)",
        }}
      >
        {/* Draggable header bar */}
        <header
          data-overlay-drag-region="true"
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
        >
          <span
            className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-secondary"
            title="Drag to move floating assistant"
            aria-label="Drag handle"
          >
            <GripVertical size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </span>

          <EaveBrandTile size="xs" />

          <span
            translate="no"
            className="shrink-0 text-[13px] font-medium tracking-[-0.015em] text-ink-primary"
          >
            {APP_NAME}
          </span>

          {state.persona && (
            <span className="ml-0.5 truncate rounded-md border border-line-subtle bg-bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
              {state.persona}
            </span>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {clickThrough && (
              <span
                className="inline-flex h-[24px] items-center gap-1 rounded-md border border-state-warning-border bg-state-warning-soft px-2 text-[11px] font-medium text-state-warning"
                title={`Click-through active (${modKey}+Shift+C to unlock)`}
              >
                <MousePointerClick size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Locked</span>
              </span>
            )}

            <div className="relative">
              <Tooltip label="Opacity & click-through">
                <IconButton
                  size="xs"
                  variant="ghost"
                  active={controlsOpen}
                  aria-label="Overlay options"
                  aria-expanded={controlsOpen}
                  onClick={() => setControlsOpen((o) => !o)}
                >
                  <SlidersHorizontal size={14} strokeWidth={ICON_STROKE} />
                </IconButton>
              </Tooltip>

              <Popover
                open={controlsOpen}
                onClose={() => setControlsOpen(false)}
                align="right"
                widthClass="w-[264px]"
                ariaLabel="Overlay display and interaction controls"
              >
                <div className="space-y-3.5 p-3.5">
                  <div>
                    <RangeSlider
                      value={surfaceOpacity}
                      min={MIN_READABLE_OPACITY}
                      max={1}
                      step={0.02}
                      onChange={setLiveOpacity}
                      onCommit={commitOpacity}
                      label="Surface opacity"
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      hint="Kept at 72%–100% so answers remain readable over calls."
                    />
                  </div>

                  <div className="border-t border-line-subtle pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-ink-primary">
                        Click-through mode
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] text-ink-muted">
                        <Kbd ariaLabel="Command key">{modKey}</Kbd>
                        <Kbd ariaLabel="Shift key">⇧</Kbd>
                        <Kbd ariaLabel="C key">C</Kbd>
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
                      Lets mouse clicks pass through this window to your meeting underneath. Use{" "}
                      <span className="font-medium text-ink-secondary">{modKey}+Shift+C</span> or
                      the system tray anytime to regain control.
                    </p>
                    <Button
                      variant={clickThrough ? "secondary" : "primary"}
                      size="sm"
                      className="mt-2.5 w-full"
                      onClick={() => void setClickThroughMode(!clickThrough)}
                    >
                      <MousePointerClick size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      <span>{clickThrough ? "Disable click-through" : "Enable click-through"}</span>
                    </Button>
                  </div>
                </div>
              </Popover>
            </div>

            <Tooltip label="Open main Eave window">
              <IconButton
                size="xs"
                variant="ghost"
                onClick={() => window.eave.app.showControl()}
                aria-label="Open main Eave window"
              >
                <AppWindow size={14} strokeWidth={ICON_STROKE} />
              </IconButton>
            </Tooltip>

            <Tooltip label={`Hide overlay (${modKey}+\\)`}>
              <IconButton
                size="xs"
                variant="ghost"
                onClick={() => window.eave.overlay.setVisible(false)}
                aria-label="Hide overlay"
              >
                <X size={14} strokeWidth={ICON_STROKE} />
              </IconButton>
            </Tooltip>
          </div>
        </header>

        {/* Quiet status & quick actions sub-bar */}
        <div
          aria-live="polite"
          className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line-subtle px-3.5"
        >
          <StatusIndicator
            tone={statusMeta.tone}
            pulse={statusMeta.pulse}
            label={statusMeta.label}
            className="min-w-0 truncate text-[12px] text-ink-secondary"
          />

          <div className="flex shrink-0 items-center gap-1.5">
            <Tooltip label={`Answer now (${modKey}+Enter)`}>
              <Button
                variant="ghost"
                size="sm"
                disabled={state.answering}
                onClick={() => window.eave.overlay.triggerAnswer()}
                className="h-6 px-2 text-[11.5px]"
              >
                <Zap size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Answer</span>
              </Button>
            </Tooltip>

            {state.answer && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void copyText(state.answer)}
                className="h-6 px-2 text-[11.5px]"
                title="Copy suggested response"
              >
                <Copy size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                <span>Copy</span>
              </Button>
            )}
          </div>
        </div>

        {/* Click-through recovery notice */}
        {clickThrough && (
          <div className="shrink-0 px-3 pt-2.5">
            <Notice
              tone="warning"
              compact
              message={`Click-through is active. Press ${modKey}+Shift+C or use the tray icon to regain control.`}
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
        <div className="relative min-h-0 flex-1">
          <div
            ref={bodyRef}
            onScroll={onBodyScroll}
            className="scroll-panel h-full overflow-y-auto overflow-x-hidden px-4 pt-3.5 pb-8 select-text"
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
                surface="overlay"
                style={{ fontSize }}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                <EaveBrandTile size="md" />
                <p className="mt-3 text-[14px] font-medium text-ink-primary">
                  {state.listening ? "Listening for questions" : "Ready when you are"}
                </p>
                <p className="mt-1 max-w-[260px] text-[12px] leading-relaxed text-ink-secondary">
                  {state.listening
                    ? "Suggested answers will appear here automatically."
                    : "Drag the grip at the top to position this window alongside your call."}
                </p>
                <div className="mt-3.5 inline-flex items-center gap-1 text-[11.5px] text-ink-secondary">
                  <Kbd ariaLabel="Command key">{modKey}</Kbd>
                  <Kbd ariaLabel="Backslash key">\</Kbd>
                  <span className="ml-0.5">to hide</span>
                </div>
              </div>
            )}

            {/* Collapsible previous answers */}
            {previousAnswers.length > 0 && (
              <div className="mt-5 border-t border-line-subtle pt-3">
                <button
                  type="button"
                  onClick={() => setHistoryOpen((o) => !o)}
                  className={`flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {historyOpen ? (
                      <ChevronDown size={13} strokeWidth={ICON_STROKE} />
                    ) : (
                      <ChevronRight size={13} strokeWidth={ICON_STROKE} />
                    )}
                    <span>Previous answers ({previousAnswers.length})</span>
                  </span>
                </button>

                {historyOpen && (
                  <div className="mt-2 space-y-2">
                    {previousAnswers.map((prev) => {
                      const expanded = expandedPrevId === prev.id;
                      return (
                        <div
                          key={prev.id}
                          className="rounded-xl border border-line-subtle bg-bg-subtle p-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedPrevId(expanded ? null : prev.id)}
                              className={`min-w-0 flex-1 text-left text-[12px] font-medium text-ink-primary hover:text-accent-text ${FOCUS_RING}`}
                            >
                              <span className="line-clamp-2">{prev.question || "Previous answer"}</span>
                            </button>
                            <IconButton
                              size="xs"
                              variant="ghost"
                              aria-label="Copy previous answer"
                              onClick={() => void copyText(prev.answer, "Previous answer copied")}
                            >
                              <Copy size={12} strokeWidth={ICON_STROKE} />
                            </IconButton>
                          </div>
                          {expanded && (
                            <div className="mt-2 min-w-0 border-t border-line-subtle pt-2">
                              <AnswerMarkdown
                                content={prev.answer}
                                surface="overlay"
                                style={{ fontSize: Math.max(12, fontSize - 1) }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {showJumpLatest && (
            <button
              type="button"
              onClick={jumpToLatest}
              className={`animate-entry absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full border border-line bg-bg-popover px-2.5 py-1 text-[11.5px] font-medium text-ink-primary shadow-toast hover:border-line-strong ${FOCUS_RING}`}
            >
              <ArrowDown size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>Latest</span>
            </button>
          )}
        </div>

        <ToastViewport placement="bottom-right" compact />

        <CommandPalette
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          items={commandPaletteItems}
          placeholder="Search commands…"
          onAction={(item) => void item.action()}
        />
      </div>
    </div>
  );
}
