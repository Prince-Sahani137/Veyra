import type { HTMLAttributes } from "react";

import { cn } from "@/utils/cn";

/** The standard glass surface. Maximum one per view alongside the chrome. */
export function GlassPanel({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-[24px] border border-line glass-3 glass-edge shadow-glass",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
