import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils";
import { AlertCircle, Check, ChevronDown, Loader2, X } from "./icons";

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface ComboboxProps {
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  allowCustom?: boolean;
  placeholder?: string;
  loading?: boolean;
  error?: string;
  disabled?: boolean;
  ariaLabel: string;
  emptyMessage?: string;
  loadingMessage?: string;
}

/**
 * Accessible Combobox component implementing WAI-ARIA 1.2 combobox pattern.
 * Supports filtering, custom entry, keyboard navigation, and full screen reader support.
 */
export function Combobox({
  value,
  onChange,
  options,
  allowCustom = true,
  placeholder = "Select or type…",
  loading = false,
  error,
  disabled = false,
  ariaLabel,
  emptyMessage = "No options match",
  loadingMessage = "Loading options…",
}: ComboboxProps): JSX.Element {
  const inputId = useId();
  const listboxId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [filterText, setFilterText] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const liveRegionRef = useRef<HTMLDivElement>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearBlurTimer = (): void => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  useEffect(() => () => clearBlurTimer(), []);

  const filteredOptions = useMemo(() => {
    const query = isEditing ? filterText.trim() : "";
    if (!query) return options;
    const lower = query.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(lower) ||
        opt.value.toLowerCase().includes(lower) ||
        opt.description?.toLowerCase().includes(lower),
    );
  }, [options, filterText, isEditing]);

  const enabledIndices = useMemo(
    () =>
      filteredOptions.reduce<number[]>((acc, opt, idx) => {
        if (!opt.disabled) acc.push(idx);
        return acc;
      }, []),
    [filteredOptions],
  );

  const closeAndResetFilter = (): void => {
    setIsOpen(false);
    setHighlightedIndex(-1);
    setIsEditing(false);
    setFilterText("");
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const text = e.target.value;
    setFilterText(text);
    setIsEditing(true);
    setIsFiltering(true);
    if (!isOpen && !disabled) {
      setIsOpen(true);
    }
  };

  const commitFilterText = (): void => {
    if (filterText.trim() && allowCustom) {
      onChange(filterText.trim());
    }
    closeAndResetFilter();
  };

  const selectOption = (option: ComboboxOption): void => {
    clearBlurTimer();
    onChange(option.value);
    closeAndResetFilter();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    const currentEnabledPos = enabledIndices.indexOf(highlightedIndex);

    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setHighlightedIndex(enabledIndices[0] ?? -1);
        } else if (enabledIndices.length > 0) {
          const nextPos =
            currentEnabledPos < 0
              ? 0
              : Math.min(currentEnabledPos + 1, enabledIndices.length - 1);
          setHighlightedIndex(enabledIndices[nextPos]);
        }
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        if (!isOpen) return;
        if (currentEnabledPos > 0) {
          setHighlightedIndex(enabledIndices[currentEnabledPos - 1]);
        } else if (currentEnabledPos === 0) {
          setHighlightedIndex(-1);
          inputRef.current?.focus();
        }
        break;
      }
      case "Enter": {
        if (isOpen && highlightedIndex >= 0 && !filteredOptions[highlightedIndex]?.disabled) {
          e.preventDefault();
          selectOption(filteredOptions[highlightedIndex]);
        } else if (isOpen && allowCustom && isEditing && filterText.trim()) {
          e.preventDefault();
          commitFilterText();
        } else if (!isOpen) {
          e.preventDefault();
          setIsOpen(true);
        }
        break;
      }
      case "Escape": {
        if (isOpen || isEditing) {
          e.preventDefault();
          closeAndResetFilter();
        }
        break;
      }
      case "Tab": {
        if (isOpen) {
          if (highlightedIndex >= 0 && !filteredOptions[highlightedIndex]?.disabled) {
            e.preventDefault();
            selectOption(filteredOptions[highlightedIndex]);
          } else if (allowCustom && isEditing && filterText.trim()) {
            commitFilterText();
          } else {
            closeAndResetFilter();
          }
        }
        break;
      }
      case "Home": {
        if (isOpen && enabledIndices.length > 0) {
          e.preventDefault();
          setHighlightedIndex(enabledIndices[0]);
        }
        break;
      }
      case "End": {
        if (isOpen && enabledIndices.length > 0) {
          e.preventDefault();
          setHighlightedIndex(enabledIndices[enabledIndices.length - 1]);
        }
        break;
      }
    }
  };

  const handleFocus = (): void => {
    clearBlurTimer();
    if (!isOpen && !disabled) {
      setIsOpen(true);
    }
  };

  const handleBlur = (): void => {
    clearBlurTimer();
    blurTimerRef.current = setTimeout(() => {
      blurTimerRef.current = null;
      closeAndResetFilter();
    }, 150);
  };

  useEffect(() => {
    if (isFiltering && liveRegionRef.current) {
      const count = enabledIndices.length;
      liveRegionRef.current.textContent =
        count === 1 ? "1 option available" : `${count} options available`;
      setIsFiltering(false);
    }
  }, [enabledIndices.length, isFiltering]);

  useEffect(() => {
    if (isOpen) {
      setHighlightedIndex(-1);
    }
  }, [filterText, isOpen]);

  const [portalStyle, setPortalStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  useEffect(() => {
    if (!isOpen || disabled) {
      setPortalStyle(null);
      return;
    }
    const updatePos = (): void => {
      const el = inputRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const margin = 8;
      const maxH = 300;
      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
      const availHeight = Math.max(120, Math.min(maxH, openAbove ? spaceAbove : spaceBelow));
      const top = openAbove ? Math.max(margin, rect.top - availHeight - 6) : rect.bottom + 6;
      setPortalStyle({
        top,
        left: Math.max(margin, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 220) - margin)),
        width: Math.max(rect.width, 220),
        maxHeight: availHeight,
      });
    };
    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [isOpen, disabled]);

  const handleClear = (e: MouseEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    clearBlurTimer();
    onChange("");
    setFilterText("");
    setIsEditing(false);
    setHighlightedIndex(-1);
  };

  const displayValue = isEditing ? filterText : value;

  return (
    <div className="relative w-full">
      <div className="relative">
        <div className="relative">
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            aria-activedescendant={
              highlightedIndex >= 0 ? `${listboxId}-option-${highlightedIndex}` : undefined
            }
            aria-autocomplete="both"
            aria-haspopup="listbox"
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? `${inputId}-error` : undefined}
            aria-label={ariaLabel}
            placeholder={placeholder}
            value={displayValue}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
            onBlur={handleBlur}
            disabled={disabled}
            className={cn(
              "w-full rounded-lg border bg-bg-surface font-body-strong text-ink-primary placeholder:text-ink-muted",
              "transition-[border-color,box-shadow,background-color] duration-150",
              "focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent-soft",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "h-9 appearance-none pl-3 pr-12",
              error ? "border-state-error" : "border-line hover:border-line-strong",
            )}
          />
          <div className="pointer-events-none absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
            {loading && (
              <Loader2
                size={14}
                strokeWidth={1.5}
                className="animate-spin text-ink-muted"
                aria-hidden="true"
              />
            )}
            <ChevronDown
              size={14}
              strokeWidth={1.5}
              className={cn("text-ink-muted transition-transform", isOpen && "rotate-180")}
              aria-hidden="true"
            />
          </div>
          {displayValue && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-8 top-1/2 -translate-y-1/2 p-0.5 text-ink-muted transition-colors hover:text-ink-primary"
              aria-label="Clear selection"
            >
              <X size={12} strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </div>
        {error && (
          <div
            id={`${inputId}-error`}
            className="mt-1.5 flex items-start gap-1.5 font-caption1 leading-snug text-state-error"
            role="alert"
          >
            <AlertCircle size={13} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="sr-only">Error: </span>
              {error}
            </span>
          </div>
        )}
      </div>

      {isOpen && !disabled && portalStyle && typeof document !== "undefined"
        ? createPortal(
            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              aria-multiselectable="false"
              style={{
                position: "fixed",
                top: `${portalStyle.top}px`,
                left: `${portalStyle.left}px`,
                width: `${portalStyle.width}px`,
                maxHeight: `${portalStyle.maxHeight}px`,
              }}
              className="z-[var(--z-tooltip)] overflow-auto rounded-xl border border-line bg-bg-popover py-1 shadow-popover"
            >
              {loading ? (
                <div className="flex items-center gap-2 px-4 py-3 text-ink-muted">
                  <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                  <span>{loadingMessage}</span>
                </div>
              ) : filteredOptions.length === 0 ? (
                <div className="px-4 py-3 text-center text-ink-muted">{emptyMessage}</div>
              ) : (
                filteredOptions.map((option, index) => {
                  const isHighlighted = index === highlightedIndex;
                  const isSelected = option.value === value && !isEditing;
                  return (
                    <div
                      key={option.value}
                      id={`${listboxId}-option-${index}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={option.disabled || undefined}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 px-3 py-2",
                        "hover:bg-bg-hover",
                        isHighlighted && "bg-accent-soft outline-none",
                        option.disabled && "pointer-events-none opacity-40",
                      )}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (!option.disabled) selectOption(option);
                      }}
                      onMouseEnter={() => !option.disabled && setHighlightedIndex(index)}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            "truncate font-caption1 leading-snug",
                            isSelected ? "font-medium text-ink-primary" : "text-ink-secondary",
                          )}
                        >
                          {option.label}
                        </div>
                        {option.description && (
                          <div className="mt-0.5 truncate font-caption2 text-ink-muted">
                            {option.description}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <Check
                          size={14}
                          strokeWidth={2}
                          className="mt-0.5 shrink-0 text-accent"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>,
            document.body,
          )
        : null}

      <div ref={liveRegionRef} aria-live="polite" aria-atomic="true" className="sr-only" />
    </div>
  );
}
