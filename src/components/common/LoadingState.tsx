import { cn } from "@/utils/cn";

/** Skeleton list used while a data-bound screen is loading. */
export function LoadingState({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("space-y-1.5", className)}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-3 rounded-lg px-2 py-2">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-md bg-hover" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div
              className="h-2.5 animate-pulse rounded-full bg-hover"
              style={{ width: `${46 + ((index * 13) % 30)}%` }}
            />
            <div className="h-2 w-1/4 animate-pulse rounded-full bg-surface" />
          </div>
          <div className="h-2 w-8 animate-pulse rounded-full bg-surface" />
        </div>
      ))}
      <span className="sr-only">Loading content</span>
    </div>
  );
}
