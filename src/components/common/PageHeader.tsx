/* Adapted from LastWave Native UI patterns; GPL-3.0. See THIRD_PARTY_NOTICES.md. */
import type { ReactNode } from "react";
import { ListMusic, Settings } from "lucide-react";
import { Link } from "react-router-dom";

import { cn } from "@/utils/cn";

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

/** Expressive Material 3 page heading adapted from LastWave Native. */
export function PageHeader({ eyebrow, title, description, actions, className }: PageHeaderProps) {
  return (
    <header className={cn("lastwave-page-header mb-6 flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.11em] text-accent">{eyebrow}</p>}
        <h1 className="text-[26px] font-extrabold leading-[1.08] tracking-[-0.04em] text-ink">{title}</h1>
        {description && (
          <p className="mt-2 max-w-[620px] text-[13px] leading-relaxed text-ink-2">{description}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 pb-1">
        {actions}
        {title !== "Queue" && (
          <Link to="/queue" aria-label="Queue" title="Queue" className="lastwave-header-action lastwave-page-settings">
            <ListMusic size={19} strokeWidth={1.9} aria-hidden />
          </Link>
        )}
        {title !== "Settings" && (
          <Link to="/settings" aria-label="Settings" title="Settings" className="lastwave-header-action lastwave-page-settings">
            <Settings size={19} strokeWidth={1.9} aria-hidden />
          </Link>
        )}
      </div>
    </header>
  );
}
