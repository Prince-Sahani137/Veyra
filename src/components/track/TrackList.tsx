import { TrackRow } from "@/components/track/TrackRow";
import { trackGrid } from "@/components/track/trackGrid";
import type { LibraryTrack } from "@/types/library";
import { cn } from "@/utils/cn";

interface TrackListProps { tracks: LibraryTrack[]; showArtwork?: boolean; showAlbum?: boolean; onRemove?: (trackId: string) => void; removeLabel?: string; onMove?: (from: number, to: number) => void; className?: string; }
export function TrackList({ tracks, showArtwork = false, showAlbum = true, onRemove, removeLabel, onMove, className }: TrackListProps) {
  const contextIds = tracks.map((track) => track.id);
  const head = "text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3";
  return <div className={cn("w-full", className)}>
    <div className={cn("mb-1 grid h-8 items-center gap-3 border-b border-line px-2", trackGrid(showAlbum), head)}>
      <span aria-hidden />
      <span>Title</span>
      <span className="hidden sm:block">Artist</span>
      {showAlbum && <span className="hidden lg:block">Album</span>}
      <span className="hidden text-right sm:block">Duration</span>
      <span aria-hidden />
      <span aria-hidden />
    </div>
    <div role="list">{tracks.map((track, position) => <div role="listitem" key={`${track.id}-${position}`}><TrackRow track={track} contextIds={contextIds} contextIndex={position} index={position + 1} showArtwork={showArtwork} showAlbum={showAlbum} onRemove={onRemove ? () => onRemove(track.id) : undefined} removeLabel={removeLabel} onMoveUp={onMove && position > 0 ? () => onMove(position, position - 1) : undefined} onMoveDown={onMove && position < tracks.length - 1 ? () => onMove(position, position + 1) : undefined} /></div>)}</div>
  </div>;
}
