import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

/** Compact page heading. The display serif is reserved for these titles. */
export function PageHeader({ eyebrow, title, description, actions, className }: PageHeaderProps) {
  return (
    <header className={cn("mb-6 flex items-end justify-between gap-6", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="t-micro mb-2 text-ink-3">{eyebrow}</p>}
        <h1 className="t-display text-ink">{title}</h1>
        {description && <p className="mt-2 max-w-[620px] text-[13px] text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2 pb-1">{actions}</div>}
    </header>
  );
}
