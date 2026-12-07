import { forwardRef, useId, useState, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { ChevronRight } from "./icons";

export interface DisclosureProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

/**
 * Animated, keyboard-accessible disclosure component.
 * Uses native `<details>`/`<summary>` synced through local state so re-renders
 * never override user toggles.
 */
export const Disclosure = forwardRef<HTMLDetailsElement, DisclosureProps>(
  function Disclosure({ summary, children, defaultOpen = false, className = "" }, ref) {
    const [isOpen, setIsOpen] = useState(defaultOpen);
    const panelId = useId();

    return (
      <details
        ref={ref}
        open={isOpen}
        onToggle={(e) => setIsOpen(e.currentTarget.open)}
        className={cn(
          "group overflow-hidden rounded-lg border border-line bg-bg-surface",
          className,
        )}
      >
        <summary
          aria-expanded={isOpen}
          aria-controls={panelId}
          className={cn(
            "flex cursor-pointer list-none items-center justify-between px-4 py-3",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-bg-app",
          )}
        >
          <span className="flex-1">{summary}</span>
          <ChevronRight
            size={15}
            strokeWidth={1.6}
            className={cn(
              "shrink-0 text-ink-muted transition-transform duration-150",
              "group-open:rotate-90",
            )}
            aria-hidden="true"
          />
        </summary>
        <div id={panelId} className="animate-disclosure border-t border-line px-4 pb-3 pt-2">
          {children}
        </div>
      </details>
    );
  },
);

Disclosure.displayName = "Disclosure";
