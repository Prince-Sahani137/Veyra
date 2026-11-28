import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-line/70 px-6 py-14 text-center",
        className,
      )}
    >
      <span className="grid h-12 w-12 place-items-center rounded-full border border-line bg-white/[0.03] text-ink-3">
        <Icon size={20} strokeWidth={1.5} aria-hidden />
      </span>
      <h3 className="mt-4 text-[14px] font-medium text-ink">{title}</h3>
      <p className="mt-1.5 max-w-[340px] text-[12.5px] leading-relaxed text-ink-3">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
