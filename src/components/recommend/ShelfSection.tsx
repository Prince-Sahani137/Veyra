import { Play } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import type { TrackSummary } from "@/types/models";
import { useDontRecommendStore } from "@/stores/dontRecommendStore";
import type { RecommendedTrack, Shelf } from "@/types/recommend";
import { usePlayerStore } from "@/stores/playerStore";
import { cn } from "@/utils/cn";

function isCurrent(summary: TrackSummary | null, track: RecommendedTrack): boolean {
  if (!summary) return false;
  if (track.reference.kind === "local") return summary.id === track.reference.trackId;
  return summary.id === track.reference.track.id && summary.provider === track.provider;
}

function ShelfTrackCard({
  track,
  index,
  refs,
  shelfTitle,
}: {
  track: RecommendedTrack;
  index: number;
  refs: RecommendedTrack[];
  shelfTitle: string;
}) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const current = usePlayerStore((state) => state.snapshot.track);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  const active = isCurrent(current, track);

  return (
    <article className="group w-[146px] shrink-0 snap-start sm:w-[164px]">
      <div className="art-frame relative aspect-square overflow-hidden rounded-[12px] bg-raised">
        <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        <button
          type="button"
          onClick={() => void playRefs(refs.map((entry) => entry.reference), index)}
          aria-label={`Play ${track.title} from ${shelfTitle}`}
          className={cn(
            "absolute bottom-2 right-2 grid h-9 w-9 place-items-center rounded-full bg-accent text-on-accent",
            "translate-y-1 opacity-0 shadow-menu transition-all duration-200",
            "group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100",
            active && "translate-y-0 opacity-100",
          )}
        >
          {active && playing ? (
            <span className="eq" data-paused="false" aria-hidden>
              <span />
              <span />
              <span />
            </span>
          ) : (
            <Play size={14} strokeWidth={1.8} fill="currentColor" className="translate-x-[1px]" aria-hidden />
          )}
        </button>
      </div>
      <p
        className={cn(
          "mt-2.5 truncate text-[13px] font-medium",
          active ? "text-accent" : "text-ink",
        )}
      >
        {track.title}
      </p>
      <p className="mt-0.5 truncate text-[11.5px] text-ink-3">{track.artist}</p>
    </article>
  );
}

/** One recommendation shelf, rendered with the same cards as the rest of Home. */
export function ShelfSection({ shelf }: { shelf: Shelf }) {
  const hidden = useDontRecommendStore((state) => state.ids);
  const visibleTracks = shelf.tracks.filter(
    (track) => !hidden.includes(track.id) && !hidden.includes(`${track.provider}:${track.id}`),
  );
  if (shelf.albums.length > 0) {
    return (
      <section>
        <SectionHeader title={shelf.title} subtitle={shelf.subtitle ?? undefined} />
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {shelf.albums.map((album) => (
            <AlbumCard key={album.id} album={album} />
          ))}
        </div>
      </section>
    );
  }

  const subtitle = shelf.subtitle
    ? `${shelf.label === "online" ? "Online · " : ""}${shelf.subtitle}`
    : shelf.label === "online"
      ? "Online"
      : undefined;

  return (
    <section>
      <SectionHeader title={shelf.title} subtitle={subtitle} />
      <ScrollRow className="gap-4">
        {visibleTracks.map((track, index) => (
          <ShelfTrackCard
            key={track.id}
            track={track}
            index={index}
            refs={visibleTracks}
            shelfTitle={shelf.title}
          />
        ))}
      </ScrollRow>
    </section>
  );
}
