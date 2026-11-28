import { Search, X } from "lucide-react";
import { forwardRef, type KeyboardEvent } from "react";

import { cn } from "@/utils/cn";

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  size?: "md" | "lg";
  className?: string;
  label?: string;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  {
    value,
    onChange,
    onSubmit,
    placeholder = "Search songs, albums, artists",
    autoFocus,
    size = "md",
    className,
    label = "Search",
    onKeyDown,
  },
  ref,
) {
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
      className={cn("relative flex items-center", className)}
    >
      <Search
        size={size === "lg" ? 17 : 15}
        strokeWidth={1.8}
        className="pointer-events-none absolute left-3.5 text-ink-3"
        aria-hidden
      />
      <input
        ref={ref}
        type="search"
        value={value}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onChange("");
          }
          onKeyDown?.(event);
        }}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        className={cn(
          "w-full rounded-full border border-line bg-white/[0.04] text-ink placeholder:text-ink-3",
          "transition-colors hover:bg-white/[0.06] focus:border-line-strong focus:bg-white/[0.07] focus:outline-none",
          "[&::-webkit-search-cancel-button]:hidden",
          size === "lg" ? "h-11 pl-11 pr-10 text-[14px]" : "h-9 pl-10 pr-9 text-[13px]",
        )}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          }}
          className={cn(
            "absolute right-2.5 grid h-6 w-6 place-items-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink",
          )}
        >
          <X size={13} strokeWidth={2} aria-hidden />
        </button>
      )}
    </form>
  );
});
