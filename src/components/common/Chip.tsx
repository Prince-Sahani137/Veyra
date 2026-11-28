import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

export function Chip({
  children,
  muted = false,
}: {
  children: ReactNode;
  muted?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px]",
        muted
          ? "border-line/70 text-ink-3"
          : "border-line bg-white/[0.04] text-ink-2",
      )}
    >
      {children}
    </span>
  );
}

export function StatusDot({ tone = "accent" }: { tone?: "accent" | "muted" }) {
  return (
    <span
      className={cn(
        "inline-block h-1.5 w-1.5 rounded-full",
        tone === "accent" ? "bg-accent" : "bg-ink-3",
      )}
      aria-hidden
    />
  );
}
