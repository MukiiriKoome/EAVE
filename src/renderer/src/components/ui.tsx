import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import type { FeedbackActionKind, FeedbackTone } from "@shared/feedback";
import { feedback, useFeedbackStore } from "../lib/feedbackService";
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
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-accent bg-accent text-accent-fg font-medium hover:border-accent-hover hover:bg-accent-hover disabled:border-line-subtle disabled:bg-bg-elevated disabled:text-ink-muted",
  secondary:
    "border border-line bg-bg-surface text-ink-primary font-normal hover:border-line-strong hover:bg-bg-elevated disabled:opacity-45",
  ghost:
    "border border-transparent bg-transparent text-ink-secondary font-normal hover:bg-bg-hover hover:text-ink-primary disabled:opacity-40",
  destructive:
    "border border-state-error bg-state-error text-white font-medium hover:opacity-90 disabled:opacity-45",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-[28px] px-2.5 text-[12px] rounded-lg gap-1.5",
  md: "h-[32px] px-3 text-[13px] rounded-lg gap-1.5",
  lg: "h-[36px] px-4 text-[13.5px] rounded-lg gap-2",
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
      className={`relative inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,transform,opacity] duration-150 active:scale-[0.98] disabled:pointer-events-none ${FOCUS_RING} ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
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
  size?: "xs" | "sm" | "md";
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
  const dims =
    size === "xs" ? "h-[26px] w-[26px]" : size === "sm" ? "h-[30px] w-[30px]" : "h-[34px] w-[34px]";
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
      className={`inline-flex shrink-0 items-center justify-center transition-[background-color,border-color,color,transform,opacity] duration-150 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-40 ${FOCUS_RING} ${dims} ${radius} ${surface} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});

/* ----------------------------------------------------------- Form Controls */

const FIELD_BASE =
  "w-full rounded-lg border bg-bg-surface text-[13.5px] text-ink-primary placeholder:text-ink-muted transition-[border-color,box-shadow,background-color] duration-150 focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent-soft disabled:cursor-not-allowed disabled:opacity-50";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { error = false, className = "", ...rest },
  ref,
): JSX.Element {
  return (
    <input
      ref={ref}
      aria-invalid={error || undefined}
      className={`${FIELD_BASE} h-9 px-3 ${
        error
          ? "border-state-error focus-visible:border-state-error focus-visible:ring-state-error-soft"
          : "border-line hover:border-line-strong"
      } ${className}`}
      {...rest}
    />
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { error = false, className = "", ...rest },
  ref,
): JSX.Element {
  return (
    <textarea
      ref={ref}
      aria-invalid={error || undefined}
      className={`${FIELD_BASE} resize-y px-3 py-2 leading-relaxed ${
        error
          ? "border-state-error focus-visible:border-state-error focus-visible:ring-state-error-soft"
          : "border-line hover:border-line-strong"
      } ${className}`}
      {...rest}
    />
  );
});

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  options: [string, string][];
  error?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { options, error = false, className = "", ...rest },
  ref,
): JSX.Element {
  return (
    <div className="relative w-full">
      <select
        ref={ref}
        aria-invalid={error || undefined}
        className={`${FIELD_BASE} h-9 appearance-none pl-3 pr-8 ${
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
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
      />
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
      id={id}
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      className={`mt-1.5 flex items-start gap-1.5 text-[12px] leading-snug ${color} ${className}`}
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
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}): JSX.Element {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      onChange(!checked);
    }
  };

  return (
    <label className="inline-flex items-center gap-2 cursor-pointer">
      <span
        role="switch"
        aria-checked={checked}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={handleKeyDown}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING} ${
          checked
            ? "border-accent bg-accent"
            : "border-line-strong bg-bg-elevated hover:border-ink-muted"
        }`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block h-[16px] w-[16px] rounded-full shadow-sm transition-transform duration-150 ${
            checked ? "translate-x-[18px] bg-accent-fg" : "translate-x-[2px] bg-ink-secondary"
          }`}
        />
      </span>
      <span className="text-[13px] text-ink-primary">{label}</span>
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
      className={`inline-flex items-center gap-0.5 rounded-lg border border-line-subtle bg-bg-subtle p-0.5 ${className}`}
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
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${FOCUS_RING} ${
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

/** Anchored floating popover/dropdown with outside-click & Escape handling. */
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
  role?: "dialog" | "menu" | "listbox";
  className?: string;
  children: ReactNode;
}): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const parent = panelRef.current?.parentElement;
      if (parent && !parent.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={panelRef}
      role={role}
      aria-label={ariaLabel}
      className={`animate-popover absolute top-full z-[var(--z-popover)] mt-2 rounded-xl border border-line bg-bg-popover shadow-popover ${
        align === "right" ? "right-0" : "left-0"
      } ${widthClass} ${className}`}
    >
      {children}
    </div>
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
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
}): JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      const prevActive = document.activeElement as HTMLElement;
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
          onClose();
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
        triggerRef.current?.focus?.();
        triggerRef.current = null;
      };
    } else {
      const el = triggerRef.current;
      if (el) {
        el.focus();
        triggerRef.current = null;
      }
    }
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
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
        className="animate-popover w-full max-w-[408px] rounded-2xl border border-line bg-bg-popover p-5 text-ink-primary shadow-dialog outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.01em] text-ink-primary">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
                {description}
              </p>
            )}
          </div>
          <IconButton size="xs" onClick={onClose} aria-label="Close dialog">
            <X size={14} strokeWidth={ICON_STROKE} />
          </IconButton>
        </div>
        {children && <div className="mt-4">{children}</div>}
        {footer && <div className="mt-5 flex items-center justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- Tooltip */

/** Lightweight CSS-positioned tooltip for icon-only controls. */
export function Tooltip({
  label,
  side = "bottom",
  children,
}: {
  label: string;
  side?: "top" | "bottom";
  children: ReactNode;
}): JSX.Element {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute left-1/2 z-[var(--z-popover)] -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-bg-popover px-2 py-1 text-[11px] font-medium text-ink-primary opacity-0 shadow-popover transition-opacity duration-150 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100 ${
          side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5"
        }`}
      >
        {label}
      </span>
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
  info: "border-line",
  warning: "border-state-warning-border",
  error: "border-state-error-border",
};

const TONE_ICONS: Record<ToastTone, ReactNode> = {
  success: <Check size={14} strokeWidth={2} className="shrink-0 text-state-success" aria-hidden="true" />,
  error: (
    <AlertCircle size={14} strokeWidth={ICON_STROKE} className="shrink-0 text-state-error" aria-hidden="true" />
  ),
  warning: (
    <AlertTriangle size={14} strokeWidth={ICON_STROKE} className="shrink-0 text-state-warning" aria-hidden="true" />
  ),
  info: <Info size={14} strokeWidth={ICON_STROKE} className="shrink-0 text-accent-text" aria-hidden="true" />,
};

/** Individual toast component with proper ARIA roles. */
export function Toast({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }): JSX.Element {
  const isError = toast.tone === "error";
  const liveRegion = isError ? "assertive" : "polite";

  return (
    <div
      role="status"
      aria-live={liveRegion}
      className={`animate-entry flex max-w-[440px] items-start gap-2.5 rounded-xl border bg-bg-popover px-3.5 py-2.5 shadow-float ${TONE_CLASSES[toast.tone]}`}
    >
      <div className="shrink-0 mt-0.5">{TONE_ICONS[toast.tone]}</div>
      <div className="flex-1 min-w-0">
        {toast.title && (
          <div className="font-medium text-ink-primary">{toast.title}</div>
        )}
        <div className="text-[12.5px] text-ink-secondary leading-snug">
          <span className="sr-only">{TOAST_SEVERITY_LABEL[toast.tone]}</span>
          {toast.message}
        </div>
      </div>
      {toast.action && (
        <Button variant="ghost" size="sm" onClick={toast.action.onClick}>
          {toast.action.label}
        </Button>
      )}
      <IconButton
        size="xs"
        variant="ghost"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
      >
        <X size={12} strokeWidth={ICON_STROKE} />
      </IconButton>
    </div>
  );
}

/** Toast viewport - accessible notification region. */
export function ToastViewport({ className = "" }: { className?: string }): JSX.Element | null {
  const toasts = useFeedbackStore((s) => s.toasts);
  const dismissToast = useFeedbackStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  // Map legacy ToastItem to new ToastItem format
  const mappedToasts: ToastItem[] = toasts.map((t) => ({
    id: t.id,
    message: t.message,
    tone: t.tone,
  }));

  return (
    <div
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      className={`pointer-events-none fixed bottom-4 right-4 z-[var(--z-toast)] flex w-full max-w-[calc(100vw-2rem)] flex-col gap-2 ${className}`}
    >
      {mappedToasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={dismissToast} />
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
      className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border sm:flex-nowrap ${
        compact ? "px-3 py-2 text-[12px]" : "px-4 py-2.5 text-[12.5px]"
      } ${s.wrap} ${className}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon
          size={15}
          strokeWidth={ICON_STROKE}
          className={`mt-0.5 shrink-0 ${s.icon}`}
          aria-hidden="true"
        />
        <div className="min-w-0 leading-snug">
          <span className="sr-only">{s.sr}</span>
          {title && <span className={`mr-1.5 font-semibold ${s.title}`}>{title}</span>}
          <span className={tone === "error" ? "text-ink-primary" : ""}>{message}</span>
        </div>
      </div>
      {(action || onDismiss) && (
        <div className="flex shrink-0 items-center gap-1.5">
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
  className = "",
}: {
  tone?: StatusTone;
  pulse?: boolean;
  label?: string;
  className?: string;
}): JSX.Element {
  const t = TONE_CLASSES_STATUS[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] text-ink-muted ${className}`}>
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.dot} ${pulse ? "animate-pulse-soft" : ""}`}
        aria-hidden="true"
      />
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
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${t.pill} ${className}`}
    >
      {dot && (
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.dot} ${pulse ? "animate-pulse-soft" : ""}`}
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
        <div className="mb-3.5 grid h-[34px] w-[34px] place-items-center rounded-[10px] bg-accent-tint text-accent-text">
          {icon}
        </div>
      )}
      <div className="text-[18px] font-medium tracking-[-0.015em] text-ink-primary">{title}</div>
      {description && (
        <p className="mt-1 text-[13.5px] leading-relaxed text-ink-secondary">{description}</p>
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
    <div className={`inline-flex items-center gap-2 text-[12.5px] text-ink-muted ${className}`}>
      <Spinner size={14} />
      <span>{label}</span>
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
    <div className={`flex items-center justify-between gap-2 ${className}`}>
      <h2 className="text-[12px] font-medium text-ink-muted">{children}</h2>
      {action}
    </div>
  );
}

export function Card({
  variant = "surface",
  className = "",
  children,
}: {
  variant?: "surface" | "subtle" | "tint";
  className?: string;
  children: ReactNode;
}): JSX.Element {
  const styles =
    variant === "tint"
      ? "bg-accent-tint border border-accent-border"
      : variant === "subtle"
        ? "bg-bg-subtle border border-line-subtle"
        : "bg-bg-surface border border-line-subtle";
  return <div className={`rounded-xl ${styles} ${className}`}>{children}</div>;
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

export function Kbd({ children }: { children: ReactNode }): JSX.Element {
  return (
    <kbd className="inline-flex items-center rounded-[5px] border border-line bg-bg-surface px-1.5 py-[1px] font-mono text-[11px] leading-[1.35] text-ink-secondary">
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
    <div className="flex items-center gap-2">
      <span className="text-[11.5px] text-ink-muted">{label}</span>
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

/* Re-export new components */
export { Combobox } from "./Combobox";
export type { ComboboxOption, ComboboxProps } from "./Combobox";

export { Disclosure } from "./Disclosure";
export type { DisclosureProps } from "./Disclosure";