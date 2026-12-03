import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ChangeEvent,
} from "react";
import { Popover } from "./ui";
import { AlertCircle, ChevronDown, X, Loader2, Check } from "./icons";
import { cn } from "../lib/utils";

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
  const [isFiltering, setIsFiltering] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const liveRegionRef = useRef<HTMLDivElement>(null);

  // Filter options based on input
  const filteredOptions = useMemo(() => {
    if (!filterText.trim()) return options;
    const lower = filterText.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(lower) ||
        opt.value.toLowerCase().includes(lower) ||
        opt.description?.toLowerCase().includes(lower),
    );
  }, [options, filterText]);

  // Handle input change - filter but don't change value yet
  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    setFilterText(text);
    setIsFiltering(true);
    // Don't call onChange here - wait for selection or blur
  };

  // Commit the current filter text as value (for custom entry)
  const commitFilterText = () => {
    if (filterText.trim() && allowCustom) {
      onChange(filterText.trim());
      setFilterText("");
    }
  };

  // Select an option
  const selectOption = (option: ComboboxOption) => {
    onChange(option.value);
    setFilterText("");
    setHighlightedIndex(-1);
    setIsOpen(false);
    // Focus will return to input via Popover's onClose
  };

  // Handle keyboard navigation
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const visibleOptions = filteredOptions.filter((o) => !o.disabled);

    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setHighlightedIndex(0);
        } else if (highlightedIndex < visibleOptions.length - 1) {
          setHighlightedIndex((i) => i + 1);
        }
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        if (isOpen && highlightedIndex > 0) {
          setHighlightedIndex((i) => i - 1);
        } else if (isOpen && highlightedIndex === 0) {
          setHighlightedIndex(-1);
          inputRef.current?.focus();
        }
        break;
      }
      case "Enter": {
        if (isOpen && highlightedIndex >= 0 && highlightedIndex < visibleOptions.length) {
          e.preventDefault();
          selectOption(visibleOptions[highlightedIndex]);
        } else if (isOpen && allowCustom && filterText.trim()) {
          e.preventDefault();
          commitFilterText();
        } else if (!isOpen) {
          e.preventDefault();
          setIsOpen(true);
        }
        break;
      }
      case "Escape": {
        if (isOpen) {
          e.preventDefault();
          setFilterText("");
          setHighlightedIndex(-1);
          setIsOpen(false);
        }
        break;
      }
      case "Tab": {
        if (isOpen) {
          if (highlightedIndex >= 0 && highlightedIndex < visibleOptions.length) {
            e.preventDefault();
            selectOption(visibleOptions[highlightedIndex]);
          } else if (allowCustom && filterText.trim()) {
            commitFilterText();
          } else {
            setFilterText("");
            setIsOpen(false);
          }
        }
        break;
      }
      case "Home": {
        if (isOpen) {
          e.preventDefault();
          setHighlightedIndex(0);
        }
        break;
      }
      case "End": {
        if (isOpen) {
          e.preventDefault();
          setHighlightedIndex(visibleOptions.length - 1);
        }
        break;
      }
    }
  };

  // Handle input focus
  const handleFocus = () => {
    if (!isOpen && !disabled) {
      setIsOpen(true);
    }
  };

  // Handle blur - defer to allow click on option
  const handleBlur = () => {
    setTimeout(() => {
      if (isOpen) {
        setFilterText("");
        setHighlightedIndex(-1);
        setIsOpen(false);
      }
    }, 150);
  };

  // Announce result count for screen readers
  useEffect(() => {
    if (isFiltering && liveRegionRef.current) {
      const count = filteredOptions.filter((o) => !o.disabled).length;
      liveRegionRef.current.textContent = count === 1 ? "1 option available" : `${count} options available`;
      setIsFiltering(false);
    }
  }, [filteredOptions, isFiltering]);

  // Sync highlighted index with filter changes
  useEffect(() => {
    if (isOpen) {
      setHighlightedIndex(-1);
    }
  }, [filterText, isOpen]);

  const handleClear = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onChange("");
    setFilterText("");
    setHighlightedIndex(-1);
  };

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
            aria-activedescendant={highlightedIndex >= 0 ? `${listboxId}-option-${highlightedIndex}` : undefined}
            aria-autocomplete="both"
            aria-haspopup="listbox"
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? `${inputId}-error` : undefined}
            aria-label={ariaLabel}
            placeholder={placeholder}
            value={filterText || value}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
            onBlur={handleBlur}
            disabled={disabled}
            className={cn(
              "w-full rounded-lg border bg-bg-surface text-[13.5px] text-ink-primary placeholder:text-ink-muted",
              "transition-[border-color,box-shadow,background-color] duration-150",
              "focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent-soft",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "h-9 appearance-none pl-3 pr-12",
              error ? "border-state-error" : "border-line hover:border-line-strong",
            )}
          />
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none">
            {loading && <Loader2 size={14} strokeWidth={1.5} className="text-ink-muted animate-spin" aria-hidden="true" />}
            <ChevronDown
              size={14}
              strokeWidth={1.5}
              className={cn("text-ink-muted transition-transform", isOpen && "rotate-180")}
              aria-hidden="true"
            />
          </div>
          {(filterText || value) && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-8 top-1/2 -translate-y-1/2 p-0.5 text-ink-muted hover:text-ink-primary transition-colors"
              aria-label="Clear selection"
            >
              <X size={12} strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </div>
        {error && (
          <div id={`${inputId}-error`} className="mt-1.5 flex items-start gap-1.5 text-[12px] leading-snug text-state-error" role="alert">
            <AlertCircle size={13} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span><span className="sr-only">Error: </span>{error}</span>
          </div>
        )}
      </div>

      <Popover
        open={isOpen && !disabled}
        onClose={() => setIsOpen(false)}
        align="left"
        widthClass="w-full max-w-[360px]"
        ariaLabel={ariaLabel}
        role="listbox"
        className="max-h-[300px] overflow-auto"
      >
        <div id={listboxId} role="listbox" aria-label={ariaLabel} aria-multiselectable="false">
          {loading ? (
            <div className="px-4 py-3 flex items-center gap-2 text-ink-muted">
              <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
              <span>{loadingMessage}</span>
            </div>
          ) : filteredOptions.length === 0 ? (
            <div className="px-4 py-3 text-ink-muted text-center">{emptyMessage}</div>
          ) : (
            filteredOptions.map((option, index) => {
              const isHighlighted = index === highlightedIndex;
              const isSelected = option.value === value && !filterText;
              return (
                <div
                  key={option.value}
                  id={`${listboxId}-option-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  className={cn(
                    "flex items-start gap-2.5 px-3 py-2 cursor-pointer",
                    "hover:bg-bg-hover",
                    isHighlighted && "bg-accent-soft outline-none",
                    option.disabled && "opacity-40 pointer-events-none",
                  )}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (!option.disabled) selectOption(option);
                  }}
                  onMouseEnter={() => !option.disabled && setHighlightedIndex(index)}
                >
                  <div className="flex-1 min-w-0">
                    <div className={cn("text-[13px] leading-snug truncate", isSelected ? "font-medium text-ink-primary" : "text-ink-secondary")}>
                      {option.label}
                    </div>
                    {option.description && (
                      <div className="text-[11.5px] text-ink-muted truncate mt-0.5">{option.description}</div>
                    )}
                  </div>
                  {isSelected && (
                    <Check size={14} strokeWidth={2} className="shrink-0 text-accent mt-0.5" aria-hidden="true" />
                  )}
                </div>
              );
            })
          )}
        </div>
      </Popover>

      {/* Live region for screen reader announcements */}
      <div
        ref={liveRegionRef}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      />
    </div>
  );
}