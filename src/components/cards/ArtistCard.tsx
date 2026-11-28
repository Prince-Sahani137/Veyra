import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import type { Artist } from "@/types/music";
import { cn } from "@/utils/cn";

interface ArtistCardProps {
  artist: Artist;
  className?: string;
  priority?: boolean;
}

export function ArtistCard({ artist, className, priority }: ArtistCardProps) {
  return (
    <Link
      to={`/artist/${artist.id}`}
      className={cn("group block min-w-0 text-center", className)}
    >
      <div className="relative mx-auto aspect-square w-full overflow-hidden rounded-full bg-raised shadow-artwork">
        <Artwork
          src={artist.imageUrl}
          alt=""
          priority={priority}
          className="h-full w-full rounded-full"
          imageClassName="transition-transform duration-500 ease-out group-hover:scale-[1.04]"
        />
        <div className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/[0.06]" />
      </div>
      <p className="mt-3 truncate text-[13px] font-medium text-ink">{artist.name}</p>
      <p className="mt-0.5 truncate text-[11.5px] text-ink-3">Artist</p>
    </Link>
  );
}
