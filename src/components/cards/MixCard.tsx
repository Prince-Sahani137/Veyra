import { Play } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import type { HomeMix } from "@/utils/home";
import { usePlayerStore } from "@/stores/playerStore";
import { cn } from "@/utils/cn";

interface MixCardProps {
  mix: HomeMix;
  className?: string;
  priority?: boolean;
}

/** Four-up artwork collage for a generated genre mix. */
export function MixCard({ mix, className, priority }: MixCardProps) {
  const playContext = usePlayerStore((state) => state.playContext);
  const pending = usePlayerStore((state) => state.pending);
  const currentId = usePlayerStore((state) => state.snapshot.track?.id ?? null);
  const isCurrent = currentId !== null && mix.trackIds.includes(currentId);
  const tiles = [...mix.artworkUrls.slice(0, 4)];
  while (tiles.length < 4) tiles.push("");

  return (
    <article className={cn("group relative w-[176px] shrink-0 snap-start sm:w-[196px]", className)}>
      <div className="art-frame relative aspect-square overflow-hidden rounded-[16px] bg-raised">
        <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-px">
          {tiles.map((url, index) =>
            url ? (
              <Artwork
                key={`${url}-${index}`}
                src={url}
                alt=""
                priority={priority && index === 0}
                className="h-full w-full"
              />
            ) : (
              <ArtworkPlaceholder key={`empty-${index}`} iconClassName="h-4 w-4" />
            ),
          )}
        </div>
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_45%,rgba(8,6,16,0.55)_100%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
        <button
          type="button"
          onClick={() => void playContext(mix.trackIds, 0)}
          disabled={pending || mix.trackIds.length === 0}
          aria-label={`Play ${mix.title}`}
          className={cn(
            "absolute bottom-2.5 right-2.5 grid h-9 w-9 place-items-center rounded-full bg-accent text-on-accent shadow-menu transition-[opacity,transform] duration-200",
            "translate-y-1.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100",
            isCurrent && "translate-y-0 opacity-100",
            "disabled:cursor-not-allowed disabled:opacity-40",
          )}
        >
          <Play size={14} strokeWidth={1.8} fill="currentColor" className="translate-x-[1px]" aria-hidden />
        </button>
      </div>
      <p className="mt-3 truncate text-[13px] font-medium tracking-[-0.005em] text-ink">
        {mix.title}
      </p>
      <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.45] text-ink-3">
        {mix.description}
      </p>
    </article>
  );
}
