import { Music2 } from "lucide-react";

import { cn } from "@/utils/cn";

/** Neutral fallback used when artwork is missing or fails to load. */
export function ArtworkPlaceholder({
  className,
  iconClassName,
  label,
}: {
  className?: string;
  iconClassName?: string;
  label?: string;
}) {
  return (
    <div
      className={cn(
        "grid h-full w-full place-items-center bg-[linear-gradient(160deg,var(--raised),var(--surface))]",
        className,
      )}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <Music2
        size={22}
        strokeWidth={1.4}
        className={cn("text-ink-3/70", iconClassName)}
        aria-hidden
      />
    </div>
  );
}
