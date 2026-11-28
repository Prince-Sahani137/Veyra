import { ListMusic } from "lucide-react";
import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { PlayButton } from "@/components/cards/PlayButton";
import { cn } from "@/utils/cn";

interface PlaylistCardProps {
  to: string;
  name: string;
  subtitle: string;
  artworkUrl?: string | null;
  className?: string;
  priority?: boolean;
}

export function PlaylistCard({
  to,
  name,
  subtitle,
  artworkUrl,
  className,
  priority,
}: PlaylistCardProps) {
  return (
    <article className={cn("group relative min-w-0", className)}>
      <div className="relative aspect-square overflow-hidden rounded-card bg-raised shadow-artwork">
        {artworkUrl ? (
          <Artwork
            src={artworkUrl}
            alt=""
            priority={priority}
            className="h-full w-full"
            imageClassName="transition-transform duration-500 ease-out group-hover:scale-[1.035]"
          />
        ) : (
          <ArtworkPlaceholder iconClassName="h-7 w-7" />
        )}
        <div className="pointer-events-none absolute inset-0 bg-black/0 transition-colors duration-300 group-hover:bg-black/15" />
        <span className="pointer-events-none absolute left-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-black/35 text-white/80 backdrop-blur-sm">
          <ListMusic size={12} strokeWidth={1.8} aria-hidden />
        </span>
        <div className="absolute bottom-2.5 right-2.5 z-10 translate-y-1 opacity-0 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100">
          <PlayButton label={`Play ${name}`} size="sm" />
        </div>
      </div>
      <p className="mt-2.5 truncate text-[13px] font-medium text-ink">
        <Link to={to} aria-label={`View playlist ${name}`} className="relative z-0 rounded-sm after:absolute after:inset-0">
          <span className="sr-only">View playlist </span>
          {name}
        </Link>
      </p>
      <p className="mt-0.5 truncate text-[12px] text-ink-3">{subtitle}</p>
    </article>
  );
}
