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
        "relative flex flex-col items-center justify-center overflow-hidden rounded-[16px] border border-line bg-surface px-6 py-16 text-center",
        className,
      )}
    >
      <span className="relative grid h-14 w-14 place-items-center rounded-full border border-line bg-hover text-ink-2 shadow-none">
        <Icon size={22} strokeWidth={1.5} aria-hidden />
      </span>
      <h3 className="relative mt-4 text-[14.5px] font-medium text-ink">{title}</h3>
      <p className="relative mt-1.5 max-w-[360px] text-[12.5px] leading-relaxed text-ink-3">{description}</p>
      {action && <div className="relative mt-5">{action}</div>}
    </div>
  );
}
