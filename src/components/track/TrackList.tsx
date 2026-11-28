import { TrackRow } from "@/components/track/TrackRow";
import type { Track } from "@/types/music";
import { cn } from "@/utils/cn";

interface TrackListProps {
  tracks: Track[];
  showArtwork?: boolean;
  showAlbum?: boolean;
  onRemove?: (trackId: string) => void;
  removeLabel?: string;
  className?: string;
}

/** Numbered track list with a hairline header. */
export function TrackList({
  tracks,
  showArtwork = false,
  showAlbum = true,
  onRemove,
  removeLabel,
  className,
}: TrackListProps) {
  return (
    <div className={cn("w-full", className)}>
      <div className="mb-1 flex h-8 items-center gap-3 border-b border-line/60 px-2 text-[10.5px] uppercase tracking-[0.12em] text-ink-3">
        <span className="w-5 text-right">#</span>
        {showArtwork && <span className="w-9" aria-hidden />}
        <span className="min-w-0 flex-1">Title</span>
        {showAlbum && <span className="hidden w-[24%] lg:block">Album</span>}
        <span className="hidden w-10 text-right sm:block">Time</span>
        <span className="w-7" aria-hidden />
        <span className="w-7" aria-hidden />
      </div>

      <div role="list">
        {tracks.map((track, position) => (
          <div role="listitem" key={`${track.id}-${position}`}>
            <TrackRow
              track={track}
              index={position + 1}
              showArtwork={showArtwork}
              showAlbum={showAlbum}
              onRemove={onRemove ? () => onRemove(track.id) : undefined}
              removeLabel={removeLabel}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
