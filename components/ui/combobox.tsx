"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

export type ComboboxOption = { value: string; label: string; hint?: string };

/**
 * A styled suggestion list under a free-text input. Keeps the typed text as the
 * field's value, so a name can be entered without picking a suggestion.
 */
export function Combobox({
  value,
  onChange,
  items,
  onSelect,
  onKeyDown,
  onBlur,
  ariaLabel,
  placeholder,
  disabled,
  autoFocus,
  openOnFocus = true,
  emptyLabel,
  bare,
  overlay,
  className,
  inputClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  items: ComboboxOption[];
  onSelect: (option: ComboboxOption) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Parent opens only after typing, because its list holds every open bead. */
  openOnFocus?: boolean;
  emptyLabel?: string;
  /** A borderless input, for a field that already draws its own box. */
  bare?: boolean;
  /** Float the list, for a field whose box must not grow. */
  overlay?: boolean;
  className?: string;
  inputClassName?: string;
}) {
  const listId = React.useId().replace(/:/g, "");
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const [highlight, setHighlight] = React.useState(-1);
  // The filter starts empty so opening the field lists every suggestion, even
  // when the field already holds a value. Typing narrows it from there.
  const [query, setQuery] = React.useState("");

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? items.filter((item) => `${item.value} ${item.label}`.toLowerCase().includes(needle))
      : items;
  }, [items, query]);
  const active = highlight >= 0 && highlight < filtered.length ? highlight : -1;

  const choose = (option: ComboboxOption) => {
    onSelect(option);
    setQuery("");
    setOpen(false);
    setHighlight(-1);
  };

  // Close on any click outside the input or its list. A click on a neighbouring
  // button runs first, so the list collapses after the button has received it.
  React.useEffect(() => {
    if (!open) return;
    const onDocumentClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    // Defer the listener: the click that opened the editor also bubbles to the
    // document, and React may flush this effect before that bubble finishes.
    const timer = window.setTimeout(() => document.addEventListener("click", onDocumentClick));
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [open]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setHighlight((current) => Math.min(current + 1, filtered.length - 1));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((current) => Math.max(current - 1, 0));
      return;
    }
    if (event.key === "Enter" && open && active >= 0) {
      event.preventDefault();
      choose(filtered[active]);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      setHighlight(-1);
    }
    // A plain Enter commits the typed text through the parent. Clear the filter
    // so a click or another Enter lists every remaining suggestion again.
    if (event.key === "Enter") setQuery("");
    onKeyDown?.(event);
  };

  return (
    <div ref={rootRef} className={cn("relative min-w-0", className)}>
      <input
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
          setQuery(event.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onFocus={() => {
          if (openOnFocus) {
            setQuery("");
            setOpen(true);
          }
        }}
        onClick={() => {
          if (!open) setQuery("");
          setOpen(true);
        }}
        onBlur={(event) => {
          onBlur?.(event);
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          "w-full min-w-0 outline-none placeholder:text-[var(--text-3)] disabled:cursor-not-allowed disabled:opacity-50",
          bare
            ? "h-auto border-none bg-transparent px-0 py-0 text-[12.5px] text-[var(--text)]"
            : "h-9 rounded-[9px] border border-border bg-[var(--surface-2)] px-[10px] text-[13px] text-[var(--text)] focus:border-[var(--brand)]",
          inputClassName
        )}
      />
      {open && (filtered.length > 0 || emptyLabel) && (
        <ul
          id={listId}
          role="listbox"
          className={cn(
            "max-h-56 overflow-y-auto rounded-[9px] bg-popover p-1 shadow-md ring-1 ring-foreground/10",
            overlay ? "absolute left-0 top-full z-50 mt-1 w-[max(100%,220px)]" : "mt-1 w-full"
          )}
        >
          {filtered.length === 0 ? (
            <li className="px-2 py-1.5 text-[12px] text-[var(--text-3)]">{emptyLabel}</li>
          ) : (
            filtered.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => choose(option)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--text)] hover:bg-[var(--surface-3)]",
                  index === active && "bg-[var(--surface-3)]"
                )}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.hint && (
                  <span className="shrink-0 text-[10px] uppercase text-[var(--text-3)]">
                    {option.hint}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
