/* Adapted from LastWave Native UI patterns; GPL-3.0. See THIRD_PARTY_NOTICES.md. */
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { cn } from "@/utils/cn";

interface HomeSectionProps {
  eyebrow?: string;
  title: string;
  count?: number;
  action?: { label: string; to: string };
  className?: string;
  children: ReactNode;
}

/** Eyebrow, title with a count, and a "See all" link, as on the new Home. */
export function HomeSection({ eyebrow, title, count, action, className, children }: HomeSectionProps) {
  return (
    <section className={className}>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && (
            <p className="truncate text-[10px] font-bold uppercase tracking-[0.11em] text-accent">
              {eyebrow}
            </p>
          )}
          <div className="mt-0.5 flex items-baseline gap-2">
            <h2 className="text-[20px] font-extrabold tracking-[-0.025em] text-ink">{title}</h2>
            {count !== undefined && (
              <span className="text-[12px] tabular-nums text-ink-3" aria-hidden>
                {count}
              </span>
            )}
          </div>
        </div>
        {action && (
          <Link
            to={action.to}
            className="group inline-flex shrink-0 items-center gap-0.5 text-[12px] text-ink-3 transition-colors hover:text-ink"
          >
            {action.label}
            <ChevronRight
              size={14}
              strokeWidth={1.6}
              className="transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden
            />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** Shared horizontal shelf used by every row on Home and Discover. */
export function Rail({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "no-scrollbar -mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-1",
        className,
      )}
    >
      {children}
    </div>
  );
}
