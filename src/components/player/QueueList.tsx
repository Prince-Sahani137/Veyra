import { ListMusic, Trash2, X } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { EmptyState } from "@/components/common/EmptyState";
import { IconButton } from "@/components/common/IconButton";
import { getAlbum, getArtist, getTrack } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { formatDuration } from "@/utils/format";

interface QueueListProps {
  compact?: boolean;
}

export function QueueList({ compact = false }: QueueListProps) {
  const queue = useLibraryStore((state) => state.queue);
  const removeAt = useLibraryStore((state) => state.removeFromQueueAt);

  if (queue.length === 0) {
    return (
      <EmptyState
        icon={ListMusic}
        title="Queue is empty"
        description="Add tracks from any list — open a track's menu and choose “Add to queue”."
      />
    );
  }

  return (
    <div>
      <ul className="space-y-0.5">
        {queue.map((trackId, index) => {
          const track = getTrack(trackId);
          if (!track) return null;
          const album = getAlbum(track.albumId);
          const artist = getArtist(track.artistId);

          return (
            <li
              key={`${trackId}-${index}`}
              className="group flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-hover"
            >
              <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-ink-3">
                {index + 1}
              </span>
              <Artwork src={album?.artworkUrl} alt="" className="h-9 w-9 shrink-0 rounded-[5px]" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] text-ink">{track.title}</p>
                <p className="truncate text-[11px] text-ink-3">{artist?.name ?? "Unknown artist"}</p>
              </div>
              <span className="shrink-0 text-[11px] tabular-nums text-ink-3">
                {formatDuration(track.durationMs)}
              </span>
              <IconButton
                label={`Remove ${track.title} from queue`}
                icon={<X size={14} />}
                size="sm"
                tooltip={false}
                onClick={() => removeAt(index)}
                className={compact ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}
              />
            </li>
          );
        })}
      </ul>

      <p className="mt-4 flex items-center gap-1.5 px-2 text-[11px] text-ink-3">
        <Trash2 size={11} strokeWidth={1.8} aria-hidden />
        Playback starts in Milestone 4 — the queue is saved in the meantime.
      </p>
    </div>
  );
}
