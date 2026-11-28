import { formatDuration } from "@/utils/format";

interface ProgressBarProps {
  positionMs: number;
  durationMs: number;
}

/**
 * Seek bar. Non-interactive until the audio engine lands; the elapsed and total
 * times are still announced as text.
 */
export function ProgressBar({ positionMs, durationMs }: ProgressBarProps) {
  const percent = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;

  return (
    <div className="flex w-full items-center gap-2.5 text-[10.5px] tabular-nums text-ink-3">
      <span className="w-8 text-right">{formatDuration(positionMs)}</span>
      <div
        className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.1]"
        role="presentation"
      >
        <div
          className="h-full rounded-full bg-ink-2/70 transition-[width] duration-300 ease-linear"
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="w-8">{formatDuration(durationMs)}</span>
    </div>
  );
}
