import { useRef, useState, type CSSProperties } from "react";

import { useScrub } from "@/hooks/useScrub";
import { usePlayerStore } from "@/stores/playerStore";
import { formatDuration } from "@/utils/format";

export function ProgressBar() {
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  const durationMs = usePlayerStore((state) => state.snapshot.durationMs);
  const seek = usePlayerStore((state) => state.seek);
  const pending = usePlayerStore((state) => state.pending);
  const scrub = useScrub(positionMs, seek);
  const shown = scrub.value;
  const percent = durationMs > 0 ? Math.min(100, (shown / durationMs) * 100) : 0;
  const track = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const fraction = (event.clientX - rect.left) / rect.width;
    setHover(Math.min(1, Math.max(0, fraction)));
  };

  return (
    <div className="flex w-full items-center gap-2.5 text-[10.5px] tabular-nums text-ink-3">
      <span className="w-9 shrink-0 text-right">{formatDuration(shown)}</span>
      <div
        ref={track}
        className="relative flex-1 py-1.5"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHover(null)}
      >
        <input
          type="range"
          min={0}
          max={Math.max(0, Math.round(durationMs))}
          step={100}
          value={Math.min(shown, durationMs)}
          disabled={!durationMs || pending}
          aria-label="Playback position"
          aria-valuetext={`${formatDuration(shown)} of ${formatDuration(durationMs)}`}
          {...scrub.inputProps}
          style={{ "--pct": `${percent}%` } as CSSProperties}
          className="volume-range w-full"
        />
        {hover !== null && durationMs > 0 && (
          <span
            className="pointer-events-none absolute top-1/2 z-10 whitespace-nowrap rounded-[4px] border border-line bg-surface px-1.5 py-0.5 text-[10px] tabular-nums text-ink shadow-menu"
            style={{
              left: `${hover * 100}%`,
              // Sit beside the cursor on the scrubber line: never over the transport.
              transform:
                hover > 0.55
                  ? "translate(calc(-100% - 10px), -50%)"
                  : "translate(10px, -50%)",
            }}
            aria-hidden
          >
            {formatDuration(hover * durationMs)}
          </span>
        )}
      </div>
      <span className="w-9 shrink-0">{formatDuration(durationMs)}</span>
    </div>
  );
}
