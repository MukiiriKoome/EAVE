import { forwardRef, type ReactNode } from "react";
import { ChevronRight } from "./icons";
import { cn } from "../lib/utils";

export interface DisclosureProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

/**
 * Animated, keyboard-accessible disclosure component.
 * Uses native <details>/<summary> with CSS animations.
 * Respects prefers-reduced-motion.
 */
export const Disclosure = forwardRef<HTMLDetailsElement, DisclosureProps>(
  function Disclosure({ summary, children, defaultOpen = false, className = "" }, ref) {
    return (
      <details
        ref={ref}
        open={defaultOpen}
        className={cn(
          "group rounded-xl border border-line bg-bg-surface overflow-hidden",
          className,
        )}
      >
        <summary className={cn(
          "flex items-center justify-between px-4 py-3 list-none cursor-pointer",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-bg-app",
        )}>
          <span className="flex-1">{summary}</span>
          <ChevronRight
            size={15}
            strokeWidth={1.6}
            className={cn(
              "transition-transform duration-150 shrink-0 text-ink-muted",
              "group-open:rotate-90",
            )}
            aria-hidden="true"
          />
        </summary>
        <div className={cn(
          "border-t border-line px-4 pb-3 pt-2 animate-disclosure",
        )}>
          {children}
        </div>
      </details>
    );
  }
);

Disclosure.displayName = "Disclosure";