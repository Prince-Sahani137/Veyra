import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

interface ChipProps {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

/** Filter/suggestion pill. Renders a button only when it is interactive. */
export function Chip({ children, active, onClick, className }: ChipProps) {
  const classes = cn(
    "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] transition-colors",
    active
      ? "border-transparent bg-ink text-[var(--canvas)]"
      : "border-line bg-white/[0.035] text-ink-2 hover:bg-white/[0.07] hover:text-ink",
    className,
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={classes}>
        {children}
      </button>
    );
  }

  return <span className={classes}>{children}</span>;
}
