import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

/** Horizontal, snap-scrolling shelf of cards. */
export function ScrollRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "no-scrollbar -mx-1 flex snap-x snap-mandatory gap-4 overflow-x-auto px-1 pb-1",
        className,
      )}
    >
      {children}
    </div>
  );
}
