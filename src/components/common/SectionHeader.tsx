import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { cn } from "@/utils/cn";

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  action?: { label: string; to: string };
  children?: ReactNode;
  className?: string;
}

export function SectionHeader({ title, subtitle, action, children, className }: SectionHeaderProps) {
  return (
    <div className={cn("mb-3.5 flex items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <h2 className="t-section text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[12px] text-ink-3">{subtitle}</p>}
      </div>
      {children}
      {action && (
        <Link
          to={action.to}
          className="group inline-flex shrink-0 items-center gap-1 text-[12px] text-ink-2 transition-colors hover:text-ink"
        >
          {action.label}
          <ArrowRight
            size={13}
            strokeWidth={1.8}
            className="transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden
          />
        </Link>
      )}
    </div>
  );
}
