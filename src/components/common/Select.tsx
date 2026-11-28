import { ChevronDown } from "lucide-react";

interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}

/** Native select, styled. Native keeps keyboard and screen-reader behaviour free. */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: SelectProps<T>) {
  return (
    <label className={`relative inline-flex items-center ${className ?? ""}`}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="h-8 cursor-pointer appearance-none rounded-full border border-line bg-white/[0.04] pl-3 pr-8 text-[12px] text-ink-2 transition-colors hover:bg-white/[0.07] hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-[var(--canvas-deep)] text-ink">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={13}
        strokeWidth={1.8}
        className="pointer-events-none absolute right-2.5 text-ink-3"
        aria-hidden
      />
    </label>
  );
}
