import { Play } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import type { LibraryTrack } from "@/types/library";
import { usePlayerStore } from "@/stores/playerStore";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

interface QuickPickCardProps {
  track: LibraryTrack;
  index: number;
  ids: string[];
  className?: string;
}

/** Compact list row used by the Home "Quick picks" grid. */
export function QuickPickCard({ track, index, ids, className }: QuickPickCardProps) {
  const playContext = usePlayerStore((state) => state.playContext);
  const pending = usePlayerStore((state) => state.pending);
  const currentId = usePlayerStore((state) => state.snapshot.track?.id ?? null);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  const isCurrent = currentId === track.id;

  return (
    <button
      type="button"
      onClick={() => void playContext(ids, index)}
      disabled={pending}
      aria-label={`Play ${track.title} by ${track.artist}`}
      className={cn(
        "group flex w-full items-center gap-3 rounded-[10px] border border-transparent px-2 py-2 text-left transition-colors",
        "hover:border-line hover:bg-hover focus-visible:border-line-strong focus-visible:bg-hover",
        isCurrent && "border-line bg-surface",
        "disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
    >
      <div className="art-frame relative h-11 w-11 shrink-0 overflow-hidden rounded-[7px] bg-raised">
        <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
        <span
          className={cn(
            "absolute inset-0 grid place-items-center bg-black/45 text-white transition-opacity duration-200",
            isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
          aria-hidden
        >
          {isCurrent && playing ? (
            <span className="eq" data-paused="false">
              <span />
              <span />
              <span />
            </span>
          ) : (
            <Play size={13} strokeWidth={1.8} fill="currentColor" className="translate-x-[1px]" />
          )}
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[13px] font-medium", isCurrent ? "text-accent" : "text-ink")}>
          {track.title}
        </p>
        <p className="mt-0.5 truncate text-[11.5px] text-ink-3">
          {track.artist}
          {track.album ? <span className="text-ink-3/70"> · {track.album}</span> : null}
        </p>
      </div>

      <span className="shrink-0 pr-1 text-[11px] tabular-nums text-ink-3" aria-hidden>
        {formatDuration(track.durationMs)}
      </span>
    </button>
  );
}
