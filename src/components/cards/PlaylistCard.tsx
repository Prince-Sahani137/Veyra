import { ListMusic } from "lucide-react";
import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { PlayButton } from "@/components/cards/PlayButton";
import { useImportedCover, useImportedRows } from "@/components/playlist/importedItems.helpers";
import { usePlayerStore } from "@/stores/playerStore";
import { cn } from "@/utils/cn";

interface PlaylistCardProps {
  to: string;
  name: string;
  subtitle: string;
  artworkUrl?: string | null;
  trackIds?: string[];
  /** Lets imported playlists borrow the cover of their first matched online song. */
  playlistId?: string;
  className?: string;
  priority?: boolean;
}

export function PlaylistCard({
  to,
  name,
  subtitle,
  artworkUrl,
  trackIds,
  playlistId,
  className,
  priority,
}: PlaylistCardProps) {
  const importedCover = useImportedCover(playlistId, !artworkUrl);
  const { rows: importedRows } = useImportedRows(playlistId ?? "");
  const playRefs = usePlayerStore((state) => state.playRefs);
  const localTrackIds = trackIds ?? [];
  const refs = [
    ...localTrackIds.map((trackId) => ({ kind: "local" as const, trackId })),
    ...importedRows.flatMap((row) => (
      row.ref && (row.ref.kind === "provider" || !localTrackIds.includes(row.ref.trackId))
        ? [row.ref]
        : []
    )),
  ];
  const cover = artworkUrl ?? importedCover;
  return (
    <article className={cn("group relative min-w-0", className)}>
      <div className="art-frame relative aspect-square overflow-hidden rounded-[16px] bg-raised">
        {cover ? (
          <Artwork
            src={cover}
            alt=""
            priority={priority}
            className="h-full w-full"
           
          />
        ) : (
          <ArtworkPlaceholder iconClassName="h-7 w-7" />
        )}
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_45%,rgba(8,6,16,0.55)_100%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
        <span className="pointer-events-none absolute left-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-[6px] border border-white/20 bg-black/35 text-white backdrop-blur-md">
          <ListMusic size={12} strokeWidth={1.5} aria-hidden />
        </span>
        <div className="absolute bottom-2.5 right-2.5 z-10 translate-y-1.5 opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100">
          <PlayButton
            label={`Play ${name}`}
            size="sm"
            disabled={refs.length === 0}
            onClick={() => void playRefs(refs, 0)}
          />
        </div>
      </div>
      <p className="mt-3 truncate text-[13px] font-medium tracking-[-0.005em] text-ink">
        <Link to={to} aria-label={`View playlist ${name}`} className="relative z-0 rounded-sm after:absolute after:inset-0">
          <span className="sr-only">View playlist </span>
          {name}
        </Link>
      </p>
      <p className="mt-0.5 truncate text-[11.5px] text-ink-3">{subtitle}</p>
    </article>
  );
}
