import { Link } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import type { ArtistSummary } from "@/types/library";
import { cn } from "@/utils/cn";
import { songCount } from "@/utils/music";

interface ArtistCardProps { artist: ArtistSummary; className?: string; priority?: boolean; }
export function ArtistCard({ artist, className, priority }: ArtistCardProps) {
  return <Link to={`/artist/${encodeURIComponent(artist.id)}`} className={cn("group block min-w-0 text-center", className)}>
    <div className="art-frame relative mx-auto aspect-square w-full overflow-hidden rounded-full bg-raised">
      <Artwork src={artist.imageUrl} alt="" priority={priority} className="h-full w-full rounded-full" />
      <div className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-line" />
      <div className="pointer-events-none absolute inset-0 rounded-full opacity-0 ring-2 ring-inset ring-accent/60 transition-opacity duration-300 group-hover:opacity-100" />
    </div>
    <p className="mt-3 truncate text-[13px] font-medium text-ink">{artist.name}</p>
    <p className="mt-0.5 truncate text-[11.5px] text-ink-3">{songCount(artist.trackCount)}</p>
  </Link>;
}
