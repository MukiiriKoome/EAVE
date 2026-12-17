import React, {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import type { FeedbackActionKind, FeedbackTone } from "@shared/feedback";
import { feedback, useFeedbackStore } from "../lib/feedbackService";
import { cn } from "../lib/utils";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ICON_STROKE,
  Info,
  X,
} from "./icons";

export const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-bg-app";

/* ------------------------------------------------------------------ Button */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";
export type ButtonSize = "xs" | "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-accent bg-accent text-accent-fg font-medium hover:border-accent-hover hover:bg-accent-hover disabled:border-line-subtle disabled:bg-bg-elevated disabled:text-ink-muted",
  secondary:
    "border border-line bg-bg-surface text-ink-primary font-normal hover:border-line-strong hover:bg-bg-elevated disabled:opacity-45",
  ghost:
    "border border-transparent bg-transparent text-ink-secondary font-normal hover:bg-bg-hover hover:text-ink-primary disabled:opacity-40",
  destructive:
    "border border-state-error-border bg-state-error-soft text-state-error font-medium hover:bg-state-error hover:text-ink-inverse disabled:opacity-45",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: "h-btn-sm px-space-3 font-caption2 rounded-md gap-space-1.5",
  sm: "h-btn-sm px-space-3 font-body rounded-md gap-space-2",
  md: "h-btn-md px-space-4 font-body rounded-md gap-space-2",
  lg: "h-btn-lg px-space-5 font-body-strong rounded-lg gap-space-2.5",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

/**
 * Production Button primitive with consistent heights, explicit variants,
 * visible focus rings, and zero-layout-shift loading overlay.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    loading = false,
    disabled,
    className = "",
    type = "button",
    children,
    ...rest
  },
  ref,
): JSX.Element {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`relative inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,transform,opacity] transition-fast active:scale-[0.98] disabled:pointer-events-none ${FOCUS_RING} ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading && (
        <span className="absolute inset-0 grid place-items-center" aria-hidden="true">
          <Spinner size={size === "sm" ? 12 : 14} />
        </span>
      )}
      <span className={`inline-flex items-center gap-[inherit] ${loading ? "invisible" : ""}`}>
        {children}
      </span>
    </button>
  );
});

/* -------------------------------------------------------------- IconButton */

export type IconButtonVariant = "ghost" | "bordered" | "primary";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  "aria-label": string;
  size?: "xs" | "sm" | "md" | "lg";
  variant?: IconButtonVariant;
  active?: boolean;
  rounded?: "lg" | "full";
}

/** Compact square utility/toolbar button that enforces an accessible name. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    size = "sm",
    variant = "ghost",
    active = false,
    rounded = "lg",
    className = "",
    type = "button",
    children,
    ...rest
  },
  ref,
): JSX.Element {
  const dims = size === "xs" ? "h-btn-xs w-btn-xs" : size === "sm" ? "h-btn-sm w-btn-sm" : size === "md" ? "h-btn-md w-btn-md" : "h-btn-lg w-btn-lg";
  const radius = rounded === "full" ? "rounded-full" : "rounded-lg";

  const surface =
    variant === "primary"
      ? "border border-accent bg-accent text-accent-fg hover:border-accent-hover hover:bg-accent-hover disabled:border-line-subtle disabled:bg-bg-elevated disabled:text-ink-muted"
      : active
        ? "border border-accent-border bg-accent-tint text-accent-text"
        : variant === "bordered"
          ? "border border-line bg-bg-surface text-ink-secondary hover:border-line-strong hover:bg-bg-elevated hover:text-ink-primary"
          : "border border-transparent text-ink-secondary hover:bg-bg-hover hover:text-ink-primary";

  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex shrink-0 items-center justify-center transition-[background-color,border-color,color,transform,opacity] transition-fast active:scale-[0.96] disabled:pointer-events-none disabled:opacity-40 ${FOCUS_RING} ${dims} ${radius} ${surface} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});

/* ----------------------------------------------------------- Form Controls */

const FIELD_BASE =
  "w-full rounded-lg border bg-bg-surface font-body placeholder:text-ink-muted transition-[border-color,box-shadow,background-color] transition-fast focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent-soft disabled:cursor-not-allowed disabled:opacity-50";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
  errorId?: string;
  hintId?: string;
  label?: string;
  labelId?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { error = false, errorId, hintId, label, labelId, className = "", children, ...rest },
  ref,
): JSX.Element {
  const inputId = useId();
  const finalLabelId = labelId ?? (label ? `${inputId}-label` : undefined);

  return (
    <div className="w-full">
      {label ? (
        <label id={finalLabelId} className="block mb-space-1 font-caption2 font-medium text-ink-secondary">
          {label}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error || undefined}
            aria-describedby={error ? errorId : hintId}
            className={`${FIELD_BASE} h-input-md px-space-3 mt-space-1 ${
              error
                ? "border-state-error focus-visible:border-state-error focus-visible:ring-state-error-soft"
                : "border-line hover:border-line-strong"
            } ${className}`}
            {...rest}
          />
        </label>
      ) : (
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error || undefined}
          aria-describedby={error ? errorId : hintId}
          aria-labelledby={finalLabelId}
          className={`${FIELD_BASE} h-input-md px-space-3 ${
            error
              ? "border-state-error focus-visible:border-state-error focus-visible:ring-state-error-soft"
              : "border-line hover:border-line-strong"
          } ${className}`}
          {...rest}
        />
      )}
      {children}
    </div>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
  errorId?: string;
  hintId?: string;
  label?: string;
  labelId?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { error = false, errorId, hintId, label, labelId, className = "", children, ...rest },
  ref,
): JSX.Element {
  const textareaId = useId();
  const finalLabelId = labelId ?? (label ? `${textareaId}-label` : undefined);

  return (
    <div className="w-full">
      {label ? (
        <label id={finalLabelId} className="block mb-space-1 font-caption2 font-medium text-ink-secondary">
          {label}
          <textarea
            ref={ref}
            id={textareaId}
            aria-invalid={error || undefined}
            aria-describedby={error ? errorId : hintId}
            className={`${FIELD_BASE} min-h-[96px] resize-y px-space-3 py-space-2 leading-relaxed mt-space-1 ${
              error
                ? "border-state-error focus-visible:border-state-error focus-visible:ring-state-error-soft"
                : "border-line hover:border-line-strong"
            } ${className}`}
            {...rest}
          />
        </label>
      ) : (
        <textarea
          ref={ref}
          id={textareaId}
          aria-invalid={error || undefined}
          aria-describedby={error ? errorId : hintId}
          aria-labelledby={finalLabelId}
          className={`${FIELD_BASE} min-h-[96px] resize-y px-space-3 py-space-2 leading-relaxed ${
            error
              ? "border-state-error focus-visible:border-state-error focus-visible:ring-state-error-soft"
              : "border-line hover:border-line-strong"
          } ${className}`}
          {...rest}
        />
      )}
      {children}
    </div>
  );
});

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  options: [string, string][];
  error?: boolean;
  label?: string;
  labelId?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { options, error = false, label, labelId, className = "", ...rest },
  ref,
): JSX.Element {
  const selectId = useId();
  const finalLabelId = labelId ?? (label ? `${selectId}-label` : undefined);

  return (
    <div className="w-full">
      {label ? (
        <label id={finalLabelId} className="block mb-space-1 font-caption2 font-medium text-ink-secondary">
          {label}
          <div className="relative mt-space-1">
            <select
              ref={ref}
              id={selectId}
              aria-invalid={error || undefined}
              className={`${FIELD_BASE} h-input-md appearance-none pl-space-3 pr-8 ${
                error ? "border-state-error" : "border-line hover:border-line-strong"
              } ${className}`}
              {...rest}
            >
              {options.map(([value, label]) => (
                <option key={value} value={value} className="bg-bg-surface text-ink-primary">
                  {label}
                </option>
              ))}
            </select>
            <ChevronDown
              size={14}
              strokeWidth={ICON_STROKE}
              aria-hidden="true"
              className="pointer-events-none absolute right-space-3 top-1/2 -translate-y-1/2 text-ink-muted"
            />
          </div>
        </label>
      ) : (
        <div className="relative">
          <select
            ref={ref}
            id={selectId}
            aria-invalid={error || undefined}
            aria-labelledby={finalLabelId}
            className={`${FIELD_BASE} h-input-md appearance-none pl-space-3 pr-8 ${
              error ? "border-state-error" : "border-line hover:border-line-strong"
            } ${className}`}
            {...rest}
          >
            {options.map(([value, label]) => (
              <option key={value} value={value} className="bg-bg-surface text-ink-primary">
                {label}
              </option>
            ))}
          </select>
          <ChevronDown
            size={14}
            strokeWidth={ICON_STROKE}
            aria-hidden="true"
            className="pointer-events-none absolute right-space-3 top-1/2 -translate-y-1/2 text-ink-muted"
          />
        </div>
      )}
    </div>
  );
});

/**
 * Accessible inline validation / guidance message linked directly to a form control.
 * Never relies on colour alone: pairs an explicit icon and semantic label with clear copy.
 */
export function FieldMessage({
  id,
  tone = "error",
  message,
  className = "",
}: {
  id?: string;
  tone?: "error" | "warning" | "info";
  message: string | null | undefined;
  className?: string;
}): JSX.Element | null {
  const generatedId = useId();
  const stableId = id ?? generatedId;
  if (!message) return null;
  const Icon = tone === "error" ? AlertCircle : tone === "warning" ? AlertTriangle : Info;
  const color =
    tone === "error"
      ? "text-state-error"
      : tone === "warning"
        ? "text-state-warning"
        : "text-ink-muted";
  const prefix = tone === "error" ? "Error: " : tone === "warning" ? "Warning: " : "Note: ";

  return (
    <div
      id={stableId}
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      className={`mt-1.5 flex items-start gap-1.5 font-caption1 leading-snug ${color} ${className}`}
    >
      <Icon size={13} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">{prefix}</span>
        {message}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ Switch */

/**
 * Accessible toggle switch (role="switch") with full keyboard + focus-visible support.
 * Space/Enter toggles, announces state to screen readers.
 */
export function Switch({
  id,
  checked,
  onChange,
  label,
  hideLabel = false,
  disabled = false,
  describedBy,
}: {
  id?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hideLabel?: boolean;
  disabled?: boolean;
  describedBy?: string;
}): JSX.Element {
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      onChange(!checked);
    }
  };

  return (
    <label className="inline-flex shrink-0 items-center gap-space-2 cursor-pointer">
      <button
        type="button"
        id={switchId}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={describedBy}
        disabled={disabled}
        onKeyDown={handleKeyDown}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative inline-flex h-switch-track-h w-switch-track-w shrink-0 cursor-pointer items-center rounded-full border transition-colors transition-fast disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING} ${
          checked
            ? "border-accent bg-accent"
            : "border-line-strong bg-bg-elevated hover:border-ink-muted"
        }`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block h-switch-thumb w-switch-thumb rounded-full shadow-sm transition-transform transition-fast ${
            checked ? "translate-x-[18px] bg-accent-fg" : "translate-x-[2px] bg-ink-secondary"
          }`}
        />
      </button>
      {!hideLabel && <span className="font-body text-ink-primary">{label}</span>}
    </label>
  );
}

/* -------------------------------------------------------------------- Tabs */

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = "",
}: {
  items: { id: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
}): JSX.Element {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-space-0.5 rounded-lg border border-line-subtle bg-bg-subtle p-space-0.5 ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`inline-flex items-center gap-space-1.5 rounded-md px-space-2.5 py-space-1 font-caption2 font-medium transition-colors ${FOCUS_RING} ${
              active
                ? "bg-bg-elevated text-ink-primary shadow-sm"
                : "text-ink-muted hover:text-ink-primary"
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------- Popover / Menu */

/** Anchored floating popover/dropdown with portal rendering, viewport clamping, outside-click & Escape handling. */
export function Popover({
  open,
  onClose,
  align = "right",
  widthClass = "w-[300px]",
  ariaLabel,
  role = "dialog",
  className = "",
  children,
}: {
  open: boolean;
  onClose: () => void;
  align?: "left" | "right";
  widthClass?: string;
  ariaLabel: string;
  role?: "dialog" | "menu" | "listbox" | "presentation";
  className?: string;
  children: ReactNode;
}): JSX.Element | null {
  const anchorMarkerRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    anchorWidth?: number;
  } | null>(null);

  const updatePosition = useCallback((): void => {
    const anchorParent = anchorMarkerRef.current?.parentElement;
    if (!anchorParent || typeof window === "undefined") return;

    const anchorRect = anchorParent.getBoundingClientRect();
    const panelEl = panelRef.current;
    const panelWidth = panelEl?.offsetWidth || (widthClass.includes("w-full") ? anchorRect.width : 300);
    const panelHeight = panelEl?.offsetHeight || 260;

    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = align === "right" ? anchorRect.right - panelWidth : anchorRect.left;
    left = Math.max(8, Math.min(left, vw - panelWidth - 8));

    const spaceBelow = vh - anchorRect.bottom - gap - 8;
    const spaceAbove = anchorRect.top - gap - 8;
    const openAbove = panelHeight > spaceBelow && spaceAbove > spaceBelow;

    const maxHeight = Math.max(120, openAbove ? spaceAbove : spaceBelow);
    const effectiveHeight = Math.min(panelHeight, maxHeight);
    const top = openAbove
      ? Math.max(8, anchorRect.top - effectiveHeight - gap)
      : Math.max(8, Math.min(anchorRect.bottom + gap, vh - effectiveHeight - 8));

    setCoords({
      top,
      left,
      maxHeight,
      ...(widthClass.includes("w-full") ? { anchorWidth: anchorRect.width } : {}),
    });
  }, [align, widthClass]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
    const raf = window.requestAnimationFrame(() => updatePosition());
    const onViewportChange = (): void => updatePosition();
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node | null;
      const anchorParent = anchorMarkerRef.current?.parentElement;
      if (
        target &&
        !panelRef.current?.contains(target) &&
        !anchorParent?.contains(target)
      ) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        const trigger = anchorMarkerRef.current?.parentElement?.querySelector<HTMLElement>(
          "button, [href], input, select, [tabindex]:not([tabindex='-1'])",
        );
        trigger?.focus();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const portalStyle: CSSProperties = coords
    ? {
        position: "fixed",
        top: coords.top,
        left: coords.left,
        maxHeight: coords.maxHeight,
        ...(coords.anchorWidth ? { width: coords.anchorWidth } : {}),
      }
    : {
        position: "fixed",
        top: -9999,
        left: -9999,
        visibility: "hidden",
      };

  const panel =
    open && typeof document !== "undefined" ? (
      <div
        ref={panelRef}
        role={role}
        aria-label={ariaLabel}
        style={portalStyle}
        className={`animate-popover z-[var(--z-popover)] overflow-y-auto rounded-lg border border-line bg-bg-popover shadow-popover ${widthClass} ${className}`}
      >
        {children}
      </div>
    ) : null;

  return (
    <>
      <span ref={anchorMarkerRef} style={{ display: "none" }} aria-hidden="true" />
      {panel ? createPortal(panel, document.body) : null}
    </>
  );
}

/* ------------------------------------------------------------------ Dialog */

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible confirmation / modal dialog for destructive or important decisions.
 * Features safe-default initial focus, keyboard Tab focus trapping, Escape close,
 * and automatic focus restoration to the invoking control.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  headerBadge,
  children,
  footer,
  widthClass = "max-w-[408px]",
  paddingClass = "p-space-5",
  titleClassName = "text-title3 font-semibold tracking-[-0.01em] text-ink-primary",
  descriptionClassName = "mt-space-1.5 font-body text-ink-secondary leading-relaxed",
  footerClassName = "mt-space-5 flex items-center justify-end gap-space-2",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  headerBadge?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
  paddingClass?: string;
  titleClassName?: string;
  descriptionClassName?: string;
  footerClassName?: string;
}): JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const prevActive = document.activeElement as HTMLElement | null;
    triggerRef.current = prevActive;

    const root = dialogRef.current;
    if (root) {
      const safeBtn = root.querySelector<HTMLElement>('[data-dialog-safe="true"]');
      const closeBtn = root.querySelector<HTMLElement>('button[aria-label="Close dialog"]');
      (safeBtn ?? closeBtn ?? root).focus();
    }

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const prev = triggerRef.current;
      triggerRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/55 p-space-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className={`animate-popover flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden ${widthClass} rounded-2xl border border-line bg-bg-popover ${paddingClass} text-ink-primary shadow-dialog outline-none`}
      >
        <div className="flex shrink-0 items-start justify-between gap-space-3">
          <div className="min-w-0 flex-1">
            {headerBadge && <div className="mb-3.5">{headerBadge}</div>}
            <h2 id={titleId} className={titleClassName}>
              {title}
            </h2>
            {description && (
              <p id={descId} className={descriptionClassName}>
                {description}
              </p>
            )}
          </div>
          <IconButton size="xs" onClick={onClose} aria-label="Close dialog">
            <X size={14} strokeWidth={ICON_STROKE} />
          </IconButton>
        </div>
        {children && <div className="scroll-panel mt-space-4 min-h-0 flex-1 overflow-y-auto">{children}</div>}
        {footer && <div className={`shrink-0 ${footerClassName}`}>{footer}</div>}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- Tooltip */

/** Accessible tooltip with proper ARIA semantics for keyboard and screen-reader support. */
export function Tooltip({
  label,
  side = "bottom",
  children,
  delayMs = 150,
}: {
  label: string;
  side?: "top" | "bottom";
  children: ReactNode;
  delayMs?: number;
}): JSX.Element {
  const [isVisible, setIsVisible] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const tooltipId = useId();
  const timeoutRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);

  // Only one child element is allowed
  const child = React.Children.only(children) as React.ReactElement;

  const showTooltip = useCallback(() => {
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => setIsVisible(true), delayMs);
  }, [delayMs]);

  const hideTooltip = useCallback(() => {
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    setIsVisible(false);
    setPos(null);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      hideTooltip();
      (e.currentTarget as HTMLElement | null)?.blur?.();
    }
  };

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  // Keep tooltip clamped inside viewport edges and auto-flip when needed
  useLayoutEffect(() => {
    if (!isVisible) {
      setPos(null);
      return;
    }
    const triggerEl = triggerRef.current;
    const tipEl = tooltipRef.current;
    if (!triggerEl || !tipEl || typeof window === "undefined") return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const tipRect = tipEl.getBoundingClientRect();
    const margin = 10;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = triggerRect.left + triggerRect.width / 2 - tipRect.width / 2;
    left = Math.max(margin, Math.min(left, vw - tipRect.width - margin));

    let top =
      side === "top"
        ? triggerRect.top - gap - tipRect.height
        : triggerRect.bottom + gap;

    if (
      side === "bottom" &&
      top + tipRect.height > vh - margin &&
      triggerRect.top - gap - tipRect.height >= margin
    ) {
      top = triggerRect.top - gap - tipRect.height;
    } else if (
      side === "top" &&
      top < margin &&
      triggerRect.bottom + gap + tipRect.height <= vh - margin
    ) {
      top = triggerRect.bottom + gap;
    }

    top = Math.max(margin, Math.min(top, vh - tipRect.height - margin));
    setPos({ left, top });
  }, [isVisible, label, side]);

  // Dismiss on scroll, resize, window blur, or Escape
  useEffect(() => {
    if (!isVisible || typeof window === "undefined") return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") hideTooltip();
    };
    window.addEventListener("scroll", hideTooltip, { capture: true, passive: true });
    window.addEventListener("resize", hideTooltip);
    window.addEventListener("blur", hideTooltip);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("scroll", hideTooltip, true);
      window.removeEventListener("resize", hideTooltip);
      window.removeEventListener("blur", hideTooltip);
      window.removeEventListener("keydown", onEscape);
    };
  }, [isVisible, hideTooltip]);

  // Clone child with enhanced props (preserving any child ref)
  const enhancedChild = React.cloneElement(child, {
    "aria-describedby": isVisible ? tooltipId : child.props["aria-describedby"],
    onMouseEnter: (e: React.MouseEvent) => {
      if (!child.props.disabled) {
        child.props.onMouseEnter?.(e);
        showTooltip();
      }
    },
    onMouseLeave: (e: React.MouseEvent) => {
      child.props.onMouseLeave?.(e);
      hideTooltip();
    },
    onFocus: (e: React.FocusEvent) => {
      if (!child.props.disabled) {
        child.props.onFocus?.(e);
        showTooltip();
      }
    },
    onBlur: (e: React.FocusEvent) => {
      child.props.onBlur?.(e);
      hideTooltip();
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      child.props.onKeyDown?.(e);
      handleKeyDown(e);
    },
  });

  const tooltipNode =
    isVisible && typeof document !== "undefined"
      ? createPortal(
          <span
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={
              pos
                ? { left: `${pos.left}px`, top: `${pos.top}px`, visibility: "visible" }
                : { left: "0px", top: "0px", visibility: "hidden" }
            }
            className="pointer-events-none fixed z-[var(--z-tooltip)] max-w-[min(280px,calc(100vw-20px))] whitespace-normal rounded-md border border-line bg-bg-popover px-2.5 py-1 text-center font-caption2 font-medium leading-snug text-ink-primary shadow-popover"
          >
            {label}
          </span>,
          document.body,
        )
      : null;

  return (
    <span ref={triggerRef} className="inline-flex">
      {enhancedChild}
      {tooltipNode}
    </span>
  );
}

/* ------------------------------------------------------------------- Toast */

export type ToastTone = FeedbackTone;

export interface ToastItem {
  id: string;
  title?: string;
  message: string;
  tone: ToastTone;
  action?: {
    label: string;
    onClick: () => void;
  };
}

/** Trigger a subtle, deduplicated toast via the unified feedback service. */
export function showToast(
  message: string,
  tone: ToastTone = "success",
  durationMs?: number,
  dedupeKey?: string,
): void {
  feedback.toast(message, { tone, durationMs, dedupeKey });
}

const TOAST_SEVERITY_LABEL: Record<ToastTone, string> = {
  success: "Success: ",
  info: "Info: ",
  warning: "Warning: ",
  error: "Error: ",
};

const TONE_CLASSES: Record<ToastTone, string> = {
  success: "border-state-success-border",
  info: "border-line-strong",
  warning: "border-state-warning-border",
  error: "border-state-error-border",
};

const TONE_BADGE_CLASSES: Record<ToastTone, string> = {
  success: "border-state-success-border bg-state-success-soft text-state-success",
  info: "border-accent-border bg-accent-tint text-accent-text",
  warning: "border-state-warning-border bg-state-warning-soft text-state-warning",
  error: "border-state-error-border bg-state-error-soft text-state-error",
};

function ToastGlyph({ tone, size }: { tone: ToastTone; size: number }): JSX.Element {
  switch (tone) {
    case "success":
      return <Check size={size} strokeWidth={2.1} aria-hidden="true" />;
    case "error":
      return <AlertCircle size={size} strokeWidth={1.85} aria-hidden="true" />;
    case "warning":
      return <AlertTriangle size={size} strokeWidth={1.85} aria-hidden="true" />;
    case "info":
      return <Info size={size} strokeWidth={1.85} aria-hidden="true" />;
  }
}

/** Individual desktop notification banner with hover-pause, accessible ARIA roles, and clean laptop proportions. */
export function Toast({
  toast,
  onDismiss,
  onPause,
  onResume,
  compact = false,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
  onPause?: (id: string) => void;
  onResume?: (id: string) => void;
  compact?: boolean;
}): JSX.Element {
  const isError = toast.tone === "error";
  const liveRegion = isError ? "assertive" : "polite";
  const singleLine = !toast.title && !toast.action;

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={liveRegion}
      onMouseEnter={() => onPause?.(toast.id)}
      onMouseLeave={() => onResume?.(toast.id)}
      onFocus={() => onPause?.(toast.id)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onResume?.(toast.id);
        }
      }}
      className={`pointer-events-auto eave-toast-surface animate-toast-in flex border transition-[border-color,transform] duration-150 ${
        singleLine ? "items-center" : "items-start"
      } ${
        compact
          ? "w-[310px] max-w-[calc(100vw-1.5rem)] gap-3 rounded-xl px-3.5 py-2.5"
          : "w-[384px] sm:w-[424px] max-w-[calc(100vw-2.5rem)] gap-3.5 rounded-2xl px-4 py-3.5"
      } ${TONE_CLASSES[toast.tone]}`}
    >
      <div
        className={`flex shrink-0 items-center justify-center border ${
          compact
            ? `${singleLine ? "" : "mt-0.5"} h-7 w-7 rounded-lg`
            : `${singleLine ? "" : "mt-0.5"} h-9 w-9 rounded-[11px]`
        } ${TONE_BADGE_CLASSES[toast.tone]}`}
        aria-hidden="true"
      >
        <ToastGlyph tone={toast.tone} size={compact ? 14 : 18} />
      </div>

      <div className="min-w-0 flex-1">
        <span className="sr-only">{TOAST_SEVERITY_LABEL[toast.tone]}</span>
        {toast.title ? (
          <>
            <div
              className={`${
                compact ? "text-[12.5px]" : "text-[13.5px]"
              } font-semibold leading-[1.35] tracking-[-0.01em] text-ink-primary break-words`}
            >
              {toast.title}
            </div>
            <div
              className={`mt-1 ${
                compact ? "text-[12px]" : "text-[13px]"
              } leading-[1.45] text-ink-secondary break-words`}
            >
              {toast.message}
            </div>
          </>
        ) : (
          <div
            className={`${
              compact ? "text-[12.5px]" : "text-[13.5px]"
            } font-medium leading-[1.45] text-ink-primary break-words`}
          >
            {toast.message}
          </div>
        )}

        {toast.action && (
          <div className={compact ? "mt-2" : "mt-2.5"}>
            <Button
              variant="secondary"
              size={compact ? "xs" : "sm"}
              onClick={() => {
                toast.action?.onClick();
                onDismiss(toast.id);
              }}
            >
              {toast.action.label}
            </Button>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className={`-mr-1 ${
          singleLine ? "" : "-mt-0.5"
        } inline-flex shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${
          compact ? "h-6 w-6" : "h-7 w-7"
        } ${FOCUS_RING}`}
      >
        <X size={compact ? 13 : 14} strokeWidth={ICON_STROKE} />
      </button>
    </div>
  );
}

/** Toast viewport - accessible desktop notification region. */
export function ToastViewport({
  placement = "top-right",
  compact = false,
  className = "",
}: {
  placement?: "top-right" | "bottom-right";
  compact?: boolean;
  className?: string;
}): JSX.Element | null {
  const toasts = useFeedbackStore((s) => s.toasts);
  const dismissToast = useFeedbackStore((s) => s.dismissToast);
  const pauseToast = useFeedbackStore((s) => s.pauseToast);
  const resumeToast = useFeedbackStore((s) => s.resumeToast);

  if (toasts.length === 0) return null;

  // Map service ToastItem fields into Toast component props.
  const mappedToasts: ToastItem[] = toasts.map((t) => ({
    id: t.id,
    title: t.title,
    message: t.message,
    tone: t.tone,
    action: t.action,
  }));

  const posClasses =
    placement === "bottom-right"
      ? "bottom-3 right-3 gap-2"
      : "top-[64px] right-3 sm:right-5 gap-3";

  return (
    <div
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      className={`pointer-events-none fixed z-[var(--z-toast)] flex max-w-[calc(100vw-1.5rem)] flex-col items-end ${posClasses} ${className}`}
    >
      {mappedToasts.map((toast) => (
        <Toast
          key={toast.id}
          toast={toast}
          compact={compact}
          onDismiss={dismissToast}
          onPause={pauseToast}
          onResume={resumeToast}
        />
      ))}
    </div>
  );
}

/* --------------------------------------------------------- Notice / Banner */

export type NoticeTone = FeedbackTone;

const NOTICE_STYLES: Record<NoticeTone, { wrap: string; icon: string; title: string; sr: string }> = {
  info: {
    wrap: "border-line-subtle bg-bg-subtle text-ink-secondary",
    icon: "text-state-info",
    title: "text-ink-primary",
    sr: "Notice: ",
  },
  success: {
    wrap: "border-state-success-border bg-state-success-soft text-ink-primary",
    icon: "text-state-success",
    title: "text-state-success",
    sr: "Success: ",
  },
  warning: {
    wrap: "border-state-warning-border bg-state-warning-soft text-ink-primary",
    icon: "text-state-warning",
    title: "text-state-warning",
    sr: "Warning: ",
  },
  error: {
    wrap: "border-state-error-border bg-state-error-soft text-ink-primary",
    icon: "text-state-error",
    title: "text-state-error",
    sr: "Error: ",
  },
};

/** Unified inline notification / error / status banner with optional action & dismiss. */
export function Notice({
  tone = "info",
  title,
  message,
  action,
  onDismiss,
  compact = false,
  className = "",
}: {
  tone?: NoticeTone;
  title?: string;
  message: string;
  action?: ReactNode;
  onDismiss?: () => void;
  compact?: boolean;
  className?: string;
}): JSX.Element {
  const s = NOTICE_STYLES[tone];
  const Icon =
    tone === "error"
      ? AlertCircle
      : tone === "warning"
        ? AlertTriangle
        : tone === "success"
          ? Check
          : Info;

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      className={`flex flex-wrap items-center justify-between gap-space-2.5 rounded-lg border ${
        compact ? "px-space-3 py-space-2 font-caption2" : "px-space-4 py-space-2.5 font-body"
      } ${s.wrap} ${className}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-space-2.5">
        <Icon
          size={15}
          strokeWidth={ICON_STROKE}
          className={`mt-0.5 shrink-0 ${s.icon}`}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 break-words leading-snug">
          <span className="sr-only">{s.sr}</span>
          {title && <span className={`mr-space-1.5 font-semibold ${s.title}`}>{title}</span>}
          <span className={tone === "error" ? "text-ink-primary" : ""}>{message}</span>
        </div>
      </div>
      {(action || onDismiss) && (
        <div className="flex shrink-0 items-center gap-space-1.5">
          {action}
          {onDismiss && (
            <IconButton
              size="xs"
              onClick={onDismiss}
              aria-label="Dismiss notice"
              title="Dismiss"
              className="text-current opacity-70 hover:opacity-100"
            >
              <X size={13} strokeWidth={ICON_STROKE} />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Renders deduplicated persistent banners from `useFeedbackStore`.
 * Keeps unresolved issues calm, compact, actionable, and cleanly stacked on small windows.
 * @deprecated Use ToastViewport for transient notifications. BannerStack remains for persistent banners.
 */
export function BannerStack({
  onAction,
  className = "",
}: {
  onAction: (kind: FeedbackActionKind) => void;
  className?: string;
}): JSX.Element | null {
  const banners = useFeedbackStore((s) => s.banners);
  const resolveBanner = useFeedbackStore((s) => s.resolveBanner);
  if (banners.length === 0) return null;

  return (
    <div
      aria-label="Active alerts"
      className={`shrink-0 space-y-1.5 border-b border-line-subtle bg-bg-app px-4 py-2 ${className}`}
    >
      {banners.map((b) => (
        <Notice
          key={b.id}
          tone={b.tone}
          compact
          title={b.title}
          message={b.message}
          action={
            b.action ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onAction(b.action!.kind)}
              >
                {b.action.label}
              </Button>
            ) : undefined
          }
          onDismiss={b.dismissible ? () => resolveBanner(b.dedupeKey) : undefined}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------ Status Indicator & Chips */

export type StatusTone = "neutral" | "accent" | "success" | "warning" | "error";

const TONE_CLASSES_STATUS: Record<StatusTone, { pill: string; dot: string }> = {
  neutral: { pill: "bg-bg-elevated text-ink-secondary", dot: "bg-ink-muted" },
  accent: { pill: "bg-accent-tint text-accent-text", dot: "bg-accent" },
  success: { pill: "bg-state-success-soft text-state-success", dot: "bg-state-success" },
  warning: { pill: "bg-state-warning-soft text-state-warning", dot: "bg-state-warning" },
  error: { pill: "bg-state-error-soft text-state-error", dot: "bg-state-error" },
};

export function StatusIndicator({
  tone = "neutral",
  pulse = false,
  label,
  icon,
  className = "",
}: {
  tone?: StatusTone;
  pulse?: boolean;
  label?: string;
  icon?: React.ReactNode;
  className?: string;
}): JSX.Element {
  const t = TONE_CLASSES_STATUS[tone];
  return (
    <span className={`inline-flex items-center gap-space-1.5 font-caption2 text-ink-muted ${className}`}>
      {icon ? (
        <span className="shrink-0" aria-hidden="true">{icon}</span>
      ) : (
        <span
          className={`h-status-dot w-status-dot shrink-0 rounded-full ${t.dot} ${pulse ? "animate-pulse-soft" : ""}`}
          aria-hidden="true"
        />
      )}
      {label && <span>{label}</span>}
    </span>
  );
}

export function StatusPill({
  tone = "neutral",
  pulse = false,
  dot = true,
  className = "",
  children,
}: {
  tone?: StatusTone;
  pulse?: boolean;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}): JSX.Element {
  const t = TONE_CLASSES_STATUS[tone];
  return (
    <span
      className={`inline-flex items-center gap-space-1.5 rounded-full px-space-2.5 py-space-0.5 font-caption2 font-medium ${t.pill} ${className}`}
    >
      {dot && (
        <span
          className={`h-status-dot w-status-dot shrink-0 rounded-full ${t.dot} ${pulse ? "animate-pulse-soft" : ""}`}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}

/* ------------------------------------------- Empty, Loading & Skeleton UI */

export function EmptyState({
  icon,
  title,
  description,
  children,
  className = "",
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div className={`flex flex-col ${className}`}>
      {icon && (
        <div className="mb-space-3.5 grid h-icon-md w-icon-md place-items-center rounded-lg bg-accent-tint text-accent-text">
          {icon}
        </div>
      )}
      <div className="font-title3 font-medium tracking-[-0.015em] text-ink-primary">{title}</div>
      {description && (
        <p className="mt-space-1 font-body leading-relaxed text-ink-secondary">{description}</p>
      )}
      {children}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse-soft rounded-md bg-bg-elevated ${className}`}
    />
  );
}

export function LoadingState({
  label = "Loading…",
  className = "",
}: {
  label?: string;
  className?: string;
}): JSX.Element {
  return (
    <div className={`inline-flex items-center gap-space-2 font-caption2 text-ink-muted ${className}`}>
      <Spinner size={14} />
      <span>{label}</span>
    </div>
  );
}

/* ----------------------------------------- Virtual List (CSS content-visibility based) */

export interface VirtualListProps<T> {
  items: T[];
  renderItem: (item: T, index: number) => ReactNode;
  itemKey: (item: T, index: number) => string;
  /** Estimated height of each item in pixels for contain-intrinsic-size */
  estimatedItemHeight?: number;
  /** Additional className for the list container */
  className?: string;
  /** Role for the list container */
  role?: string;
  /** Aria label for the list container */
  ariaLabel?: string;
}

/**
 * VirtualList using CSS content-visibility: auto for efficient rendering.
 * This leverages the browser's native content visibility optimization to skip
 * rendering off-screen items without requiring a fixed-height container or
 * external dependencies. Works best when items have similar heights.
 */
export function VirtualList<T>({
  items,
  renderItem,
  itemKey,
  estimatedItemHeight = 120,
  className = "",
  role = "list",
  ariaLabel,
}: VirtualListProps<T>): JSX.Element {
  return (
    <div role={role} aria-label={ariaLabel} className={className}>
      {items.map((item, index) => (
        <div
          key={itemKey(item, index)}
          role="listitem"
          style={{
            contentVisibility: "auto",
            containIntrinsicSize: `${estimatedItemHeight}px`,
          }}
        >
          {renderItem(item, index)}
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------------- Section Heading, Surface & Kbd */

export function SectionHeading({
  children,
  action,
  className = "",
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div className={`flex items-center justify-between gap-space-2 ${className}`}>
      <h2 className="font-caption2 font-medium text-ink-muted">{children}</h2>
      {action}
    </div>
  );
}

export function Card({
  variant = "surface",
  className = "",
  children,
  ...rest
}: {
  variant?: "surface" | "subtle" | "tint" | "borderless";
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLDivElement>): JSX.Element {
  const styles =
    variant === "tint"
      ? "bg-accent-tint border border-accent-border"
      : variant === "subtle"
        ? "bg-bg-subtle"
        : variant === "borderless"
        ? "bg-bg-surface"
        : "bg-bg-surface border border-line-subtle";
  return <div {...rest} className={`rounded-lg p-card ${styles} ${className}`}>{children}</div>;
}

export function Spinner({
  size = 13,
  className = "",
}: {
  size?: number;
  className?: string;
}): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={`shrink-0 animate-spin ${className}`}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Kbd({ children, ariaLabel }: { children: ReactNode; ariaLabel: string }): JSX.Element {
  return (
    <kbd aria-label={ariaLabel} className="inline-flex items-center rounded-[5px] border border-line bg-bg-surface px-space-2 py-[1px] font-mono font-caption2 leading-[1.35] text-ink-secondary">
      {children}
    </kbd>
  );
}

/**
 * Compositor-friendly live audio meter using transform: scaleX(...) instead of width
 * layout thrashing.
 */
export function LevelMeter({
  level,
  active,
  label = "Input level",
}: {
  level: number;
  active: boolean;
  label?: string;
}): JSX.Element {
  const scale = active ? Math.min(1, Math.max(0, level * 9)) : 0;
  return (
    <div className="flex items-center gap-space-2">
      <span className="font-caption2 text-ink-muted">{label}</span>
      <div
        className="h-1.5 w-28 overflow-hidden rounded-full bg-bg-elevated"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(scale * 100)}
      >
        <div
          className="h-full w-full origin-left rounded-full bg-state-success transition-transform duration-75"
          style={{ transform: `scaleX(${scale})` }}
        />
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- RangeSlider */

/** Accessible range slider with proper ARIA semantics, keyboard support, and value announcements. */
export interface RangeSliderProps {
  /** Current value */
  value: number;
  /** Minimum value */
  min: number;
  /** Maximum value */
  max: number;
  /** Step increment */
  step?: number;
  /** Called when value changes (during drag) */
  onChange: (value: number) => void;
  /** Called when user commits the value (on mouse up, key up, touch end) */
  onCommit?: (value: number) => void;
  /** Accessible label for the slider (also used as visible label) */
  label: string;
  /** Format function for aria-valuetext (e.g., value => `${value}%`) */
  formatValue?: (value: number) => string;
  /** Optional ID for the slider */
  id?: string;
  /** Whether the slider is disabled */
  disabled?: boolean;
  /** Show current value on thumb as visual tooltip */
  showValue?: boolean;
  /** Optional hint text displayed below the slider */
  hint?: string;
}

export function RangeSlider({
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  label,
  formatValue,
  id,
  disabled = false,
  showValue = false,
  hint,
}: RangeSliderProps): JSX.Element {
  const sliderId = useId();
  const finalId = id ?? sliderId;
  const labelId = `${finalId}-label`;
  const valueId = `${finalId}-value`;
  const hintId = hint ? `${finalId}-hint` : undefined;
  const [isFocused, setIsFocused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const [announcedValue, setAnnouncedValue] = useState<string>("");

  // Calculate percentage for visual track
  const percentage = ((value - min) / (max - min)) * 100;

  // Generate accessible value text
  const valueText = formatValue ? formatValue(value) : `${Math.round(value)}`;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = parseFloat(e.target.value);
    if (!Number.isNaN(newValue)) {
      onChange(newValue);
      // Update announced value for screen readers
      const announcement = formatValue ? formatValue(newValue) : `${Math.round(newValue)}`;
      setAnnouncedValue(announcement);
    }
  };

  const handleCommit = () => {
    onCommit?.(value);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    let newValue = value;
    const stepValue = step;

    switch (e.key) {
      case "ArrowRight":
      case "ArrowUp":
        e.preventDefault();
        newValue = Math.min(max, value + stepValue);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        e.preventDefault();
        newValue = Math.max(min, value - stepValue);
        break;
      case "Home":
        e.preventDefault();
        newValue = min;
        break;
      case "End":
        e.preventDefault();
        newValue = max;
        break;
      case "PageUp":
        e.preventDefault();
        newValue = Math.min(max, value + stepValue * 10);
        break;
      case "PageDown":
        e.preventDefault();
        newValue = Math.max(min, value - stepValue * 10);
        break;
    }

    if (newValue !== value) {
      onChange(newValue);
      // Announce new value to screen readers via live region
      const announcement = formatValue ? formatValue(newValue) : `${Math.round(newValue)}`;
      setAnnouncedValue(announcement);
    }
  };

  const handleMouseDown = () => setIsDragging(true);
  const handleMouseUp = () => {
    if (isDragging) {
      setIsDragging(false);
      handleCommit();
    }
  };
  const handleTouchEnd = () => handleCommit();
  const handleBlur = () => {
    setIsFocused(false);
    handleCommit();
  };

  // Build the aria-describedby list
  const describedBy = [valueId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="relative range-slider-value" onMouseEnter={() => !disabled && setShowTooltip(true)} onMouseLeave={() => setShowTooltip(false)}>
      {/* Visible label */}
      <label id={labelId} htmlFor={finalId} className="block mb-1.5 font-caption2 font-medium text-ink-secondary">
        {label}
      </label>

      <div className="relative">
        <input
          id={finalId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onTouchEnd={handleTouchEnd}
          onFocus={() => setIsFocused(true)}
          onBlur={handleBlur}
          disabled={disabled}
          aria-labelledby={labelId}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={valueText}
          aria-orientation="horizontal"
          aria-describedby={describedBy}
          className={`h-slider-track-h w-full cursor-pointer accent-accent appearance-none bg-transparent ${FOCUS_RING} ${
            disabled ? "opacity-40 cursor-not-allowed" : ""
          }`}
          style={{
            // Custom track styling via CSS variables
            "--slider-track-bg": "var(--bg-subtle)",
            "--slider-track-active": "var(--accent)",
            "--slider-thumb-size": "var(--slider-thumb-size)",
          } as React.CSSProperties}
        />
        {/* Visual track with filled portion */}
        <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
          <div
            className="absolute left-0 top-1/2 h-slider-track-h -translate-y-1/2 rounded-full bg-bg-subtle"
            style={{ width: "100%" }}
          />
          <div
            className="absolute left-0 top-1/2 h-slider-track-h -translate-y-1/2 rounded-full bg-accent transition-all duration-75 ease-out"
            style={{ width: `${percentage}%` }}
          />
          {/* Thumb */}
          <div
            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-slider-thumb h-slider-thumb rounded-full bg-accent border-2 border-bg-app shadow-sm transition-transform duration-75 ease-out ${
              isFocused || isDragging ? "scale-110" : ""
            }`}
            style={{ left: `${percentage}%` }}
          >
            {showValue && (isFocused || isDragging || showTooltip) && (
              <span
                id={`${finalId}-tooltip`}
                role="tooltip"
                className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-mono font-medium text-ink-inverse bg-ink-primary shadow-lg animate-fade-in pointer-events-none"
                style={{ transform: "translate(-50%, -4px)" }}
              >
                {valueText}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Live region for value announcements */}
      <span id={valueId} className="sr-only" aria-live="polite" aria-atomic="true">
        {announcedValue || valueText}
      </span>

      {/* Hint text */}
      {hint && (
        <p id={hintId} className="mt-1 text-[11px] leading-snug text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------- SegmentedControl */

export type SegmentedControlSize = "sm" | "md";

export interface SegmentedControlOption<T> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T> {
  options: SegmentedControlOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: SegmentedControlSize;
  ariaLabel: string;
  className?: string;
  fullWidth?: boolean;
}

/**
 * Segmented control (WAI-ARIA role="radiogroup") for mutually exclusive choices.
 * Keyboard: ArrowLeft/Right to navigate, Enter/Space to select, Home/End for first/last.
 */
export function SegmentedControl<T>({
  options,
  value,
  onChange,
  size = "md",
  ariaLabel,
  className = "",
  fullWidth = false,
}: SegmentedControlProps<T>): JSX.Element {
  const radiogroupId = useId();
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const enabledIndices = options
      .map((opt, i) => (!opt.disabled ? i : -1))
      .filter((i) => i !== -1);
    const currentPos = enabledIndices.indexOf(index);
    let nextIndex = index;

    switch (e.key) {
      case "ArrowRight":
        e.preventDefault();
        if (currentPos < enabledIndices.length - 1) nextIndex = enabledIndices[currentPos + 1];
        break;
      case "ArrowLeft":
        e.preventDefault();
        if (currentPos > 0) nextIndex = enabledIndices[currentPos - 1];
        break;
      case "Home":
        e.preventDefault();
        nextIndex = enabledIndices[0];
        break;
      case "End":
        e.preventDefault();
        nextIndex = enabledIndices[enabledIndices.length - 1];
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (!options[index].disabled) onChange(options[index].value);
        return;
    }

    if (nextIndex !== index) {
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  const isSmall = size === "sm";
  const btnClass = isSmall
    ? "h-7 px-2 text-[11px] font-medium"
    : "h-btn-sm px-3 font-body rounded-md";
  const containerClass = isSmall ? "rounded-lg p-0.5" : "rounded-lg p-0.5";

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      id={radiogroupId}
      className={cn(
        "inline-flex items-center gap-0.5 bg-bg-subtle border border-line",
        containerClass,
        fullWidth && "w-full",
        className,
      )}
    >
      {options.map((option, index) => {
        const isSelected = option.value === value;
        return (
          <button
            key={String(option.value)}
            ref={(el) => (buttonRefs.current[index] = el)}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-disabled={option.disabled || undefined}
            disabled={option.disabled}
            onClick={() => !option.disabled && onChange(option.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              "relative inline-flex items-center justify-center gap-1.5 rounded-md transition-colors",
              FOCUS_RING,
              btnClass,
              isSelected
                ? "bg-bg-elevated text-ink-primary shadow-sm"
                : "text-ink-secondary hover:text-ink-primary",
              option.disabled && "opacity-40 cursor-not-allowed",
            )}
          >
            {option.icon && <span className="shrink-0" aria-hidden="true">{option.icon}</span>}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------- SettingRow */

export interface SettingRowProps {
  label: string;
  description?: string;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
  /** Optional leading icon or status indicator */
  leading?: ReactNode;
}

/**
 * Consistent settings row layout: label + description on left, control on right.
 * Matches macOS System Settings / Apple HIG patterns.
 */
export function SettingRow({
  label,
  description,
  htmlFor,
  children,
  className = "",
  leading,
}: SettingRowProps): JSX.Element {
  return (
    <div
      className={cn(
        "flex flex-wrap sm:flex-nowrap items-start gap-space-4 px-space-4 py-space-3 rounded-lg border border-line-subtle bg-bg-surface hover:bg-bg-hover transition-colors",
        className,
      )}
    >
      {leading && <div className="shrink-0 mt-0.5" aria-hidden="true">{leading}</div>}
      <div className="flex-1 min-w-0">
        <label htmlFor={htmlFor} className="font-body font-medium text-ink-primary">
          {label}
        </label>
        {description && (
          <p className="mt-0.5 font-caption1 text-ink-secondary leading-snug">{description}</p>
        )}
      </div>
      <div className="shrink-0 ml-auto">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------- NavItem */

export interface NavItemProps {
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  className?: string;
  /** Additional aria attributes */
  "aria-current"?: "page" | "step" | "location" | "date" | "time" | "true" | "false";
  role?: "menuitem" | "tab" | "button" | "link";
}

/**
 * Navigation item for sidebars, menus, or tab bars.
 * Follows Apple HIG: consistent hit area, clear active state, optional badge.
 */
export function NavItem({
  label,
  icon,
  badge,
  active = false,
  disabled = false,
  onClick,
  onKeyDown,
  className = "",
  "aria-current": ariaCurrent,
  role = "button",
}: NavItemProps): JSX.Element {
  const handleClick = () => {
    if (!disabled && onClick) onClick();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (onClick) onClick();
    }
    onKeyDown?.(e);
  };

  return (
    <button
      type="button"
      role={role}
      aria-current={ariaCurrent}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left transition-colors",
        FOCUS_RING,
        active ? "bg-accent-tint text-accent-text" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary",
        disabled && "opacity-40 cursor-not-allowed",
        className,
      )}
    >
      {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
      <span className="flex-1 truncate font-body">{label}</span>
      {badge !== undefined && (
        <span
          className={cn(
            "inline-flex items-center justify-center min-w-[20px] h-4 rounded-full px-1.5 font-caption2 font-semibold",
            active ? "bg-accent-border text-accent-text" : "bg-bg-elevated text-ink-muted",
          )}
          aria-label={typeof badge === "number" ? `${badge} items` : String(badge)}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

/* ----------------------------------------------------------- StatusDot */

export type StatusDotTone = "neutral" | "accent" | "success" | "warning" | "error";
export type StatusDotSize = "sm" | "md" | "lg";

export interface StatusDotProps {
  tone?: StatusDotTone;
  pulse?: boolean;
  size?: StatusDotSize;
  className?: string;
  /** Accessible label for screen readers */
  label?: string;
}

const TONE_CLASSES_DOT: Record<StatusDotTone, string> = {
  neutral: "bg-ink-muted",
  accent: "bg-accent",
  success: "bg-state-success",
  warning: "bg-state-warning",
  error: "bg-state-error",
};

const SIZE_CLASSES_DOT: Record<StatusDotSize, string> = {
  sm: "h-1.5 w-1.5",
  md: "h-status-dot w-status-dot",
  lg: "h-3 w-3",
};

/**
 * Minimal status indicator dot. Use inline with text or as a leading indicator.
 * Semantic colors only—no hardcoded values.
 */
export function StatusDot({
  tone = "neutral",
  pulse = false,
  size = "md",
  className = "",
  label,
}: StatusDotProps): JSX.Element {
  const dotClass = cn(
    "shrink-0 rounded-full",
    TONE_CLASSES_DOT[tone],
    SIZE_CLASSES_DOT[size],
    pulse && "animate-pulse-soft",
    className,
  );

  if (label) {
    return (
      <span className="inline-flex items-center gap-1.5 font-caption1 text-ink-secondary" role="status" aria-label={label}>
        <span className={dotClass} aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  return <span className={dotClass} aria-hidden="true" />;
}

/* ---------------------------------------------------------- CommandPalette */

export interface CommandPaletteItem {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  keywords?: string[];
  section?: string;
  action: () => void;
  disabled?: boolean;
  shortcut?: string;
}

export interface CommandPaletteProps {
  items: CommandPaletteItem[];
  open: boolean;
  onClose: () => void;
  onAction: (item: CommandPaletteItem) => void;
  placeholder?: string;
  className?: string;
}

/**
 * Command Palette (⌘K) — fuzzy search over actions with keyboard navigation.
 * Follows macOS Spotlight / Raycast patterns: instant filtering, arrow nav, Enter to execute.
 */
export function CommandPalette({
  items,
  open,
  onClose,
  onAction,
  placeholder = "Search commands…",
  className = "",
}: CommandPaletteProps): JSX.Element | null {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousActiveRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  // Filter items by query (fuzzy match on label, description, keywords)
  const filteredItems = useMemo(() => {
    if (!query.trim()) return items;
    const q = query.toLowerCase();
    return items
      .filter((item) => {
        if (item.disabled) return false;
        const haystack = [item.label, item.description, ...(item.keywords || [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return q.split(" ").every((part) => haystack.includes(part));
      })
      .slice(0, 20);
  }, [items, query]);

  // Reset selection when query or items change
  useEffect(() => {
    setSelectedIndex(0);
  }, [query, filteredItems]);

  // Focus input on open and restore previous focus when closed
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      previousActiveRef.current = document.activeElement as HTMLElement | null;
      setTimeout(() => inputRef.current?.focus(), 0);
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const prev = previousActiveRef.current;
      previousActiveRef.current = null;
      requestAnimationFrame(() => prev?.focus());
    }
  }, [open]);

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        onClose();
        break;
      case "ArrowDown":
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, filteredItems.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
        break;
      case "Enter":
        e.preventDefault();
        if (filteredItems[selectedIndex]) {
          onAction(filteredItems[selectedIndex]);
          onClose();
        }
        break;
      case "Tab":
        e.preventDefault();
        if (filteredItems.length > 0) {
          setSelectedIndex((i) =>
            e.shiftKey
              ? (i - 1 + filteredItems.length) % filteredItems.length
              : (i + 1) % filteredItems.length,
          );
        }
        break;
    }
  };

  if (!open) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 z-[var(--z-modal)] flex items-start justify-center pt-16 px-4 pointer-events-none",
        className,
      )}
      onClick={onClose}
    >
      <div
        className="pointer-events-auto w-full max-w-2xl animate-popover rounded-2xl border border-line bg-bg-popover shadow-dialog overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative p-3">
          <label htmlFor="command-palette-input" className="sr-only">
            Command palette search
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="w-full h-10 rounded-lg border border-line bg-bg-surface pl-10 pr-4 font-body text-ink-primary placeholder:text-ink-muted focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent-soft"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-mono font-medium text-ink-muted" aria-hidden="true">
            ⌘K
          </kbd>
        </div>
        <div
          ref={listRef}
          role="listbox"
          aria-label="Commands"
          className="max-h-[400px] overflow-auto"
        >
          {filteredItems.length === 0 ? (
            <div className="px-4 py-6 text-center text-ink-muted">No commands match</div>
          ) : (
            filteredItems.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={index === selectedIndex}
                aria-disabled={item.disabled || undefined}
                disabled={item.disabled}
                onClick={() => {
                  if (!item.disabled) {
                    onAction(item);
                    onClose();
                  }
                }}
                onMouseEnter={() => setSelectedIndex(index)}
                className={cn(
                  "w-full flex items-start gap-3 px-3 py-2.5 text-left transition-colors",
                  index === selectedIndex ? "bg-accent-soft" : "hover:bg-bg-hover",
                  item.disabled && "opacity-40 cursor-not-allowed",
                )}
              >
                {item.icon && <span className="shrink-0 mt-0.5" aria-hidden="true">{item.icon}</span>}
                <div className="flex-1 min-w-0">
                  <div className="font-body text-ink-primary truncate">{item.label}</div>
                  {item.description && (
                    <div className="mt-0.5 font-caption2 text-ink-muted truncate">{item.description}</div>
                  )}
                  {item.section && (
                    <div className="mt-0.5 font-caption2 text-ink-muted">{item.section}</div>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* Re-export Disclosure */
export type { ComboboxOption, ComboboxProps } from "./Combobox";

export { Disclosure } from "./Disclosure";
export type { DisclosureProps } from "./Disclosure";