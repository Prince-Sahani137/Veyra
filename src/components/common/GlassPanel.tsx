import type { HTMLAttributes } from "react";

import { cn } from "@/utils/cn";

type GlassLevel = "subtle" | "medium" | "strong";

const LEVELS: Record<GlassLevel, string> = {
  subtle: "glass-1",
  medium: "glass-2",
  strong: "glass-3",
};

interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  level?: GlassLevel;
  /** Hairline border. Off for surfaces that sit inside another panel. */
  bordered?: boolean;
}

/**
 * A translucent surface. Used for the sidebar, the player bar and overlays —
 * never wrapped around every element in a list.
 */
export function GlassPanel({
  level = "strong",
  bordered = true,
  className,
  children,
  ...props
}: GlassPanelProps) {
  return (
    <div
      className={cn(
        "rounded-[22px]",
        LEVELS[level],
        bordered && "border border-line shadow-none",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
