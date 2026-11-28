import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { PlayButton } from "@/components/cards/PlayButton";
import type { Album } from "@/types/music";
import { cn } from "@/utils/cn";

interface AlbumCardProps {
  album: Album;
  artistName: string;
  className?: string;
  priority?: boolean;
}

export function AlbumCard({ album, artistName, className, priority }: AlbumCardProps) {
  return (
    <article className={cn("group relative min-w-0 rounded-card", className)}>
      <div className="relative aspect-square overflow-hidden rounded-card bg-raised shadow-artwork">
        <Artwork
          src={album.artworkUrl}
          alt=""
          priority={priority}
          className="h-full w-full"
          imageClassName="transition-transform duration-500 ease-out group-hover:scale-[1.035]"
        />
        <div className="pointer-events-none absolute inset-0 bg-black/0 transition-colors duration-300 group-hover:bg-black/15" />
        <div className="absolute bottom-2.5 right-2.5 z-10 translate-y-1 opacity-0 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100">
          <PlayButton label={`Play ${album.title}`} size="sm" />
        </div>
      </div>
      <p className="mt-2.5 truncate text-[13px] font-medium text-ink">
        <Link
          to={`/album/${album.id}`}
          aria-label={`View album ${album.title}`}
          className="relative z-0 rounded-sm after:absolute after:inset-0"
        >
          <span className="sr-only">View album </span>
          {album.title}
        </Link>
      </p>
      <p className="mt-0.5 truncate text-[12px] text-ink-3">
        {artistName} <span aria-hidden>·</span> {album.year}
      </p>
    </article>
  );
}
