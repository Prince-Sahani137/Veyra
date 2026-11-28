import { ListPlus, Users } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { PlayButton } from "@/components/cards/PlayButton";
import { Button } from "@/components/common/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import { TrackList } from "@/components/track/TrackList";
import { albumsByArtist, getArtist, popularTracksByArtist, relatedArtists } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatPlays } from "@/utils/format";

export function ArtistPage() {
  const { artistId } = useParams();
  const artist = artistId ? getArtist(artistId) : undefined;
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const pushToast = useToastStore((state) => state.push);

  if (!artist) {
    return (
      <EmptyState
        icon={Users}
        title="Artist not found"
        description="This artist is not in the catalogue."
        action={
          <Link
            to="/artists"
            className="inline-flex h-8 items-center rounded-full border border-line bg-white/[0.05] px-3.5 text-[12px] text-ink transition-colors hover:bg-white/[0.08]"
          >
            Back to Artists
          </Link>
        }
        className="mt-10 max-w-[560px]"
      />
    );
  }

  const albums = albumsByArtist(artist.id);
  const popular = popularTracksByArtist(artist.id, 5);
  const related = relatedArtists(artist.id);

  const queuePopular = () => {
    for (const track of popular) addToQueue(track.id);
    pushToast(`Added ${popular.length} songs to queue`);
  };

  return (
    <div>
      <header className="mb-9 flex flex-wrap items-end gap-6">
        <Artwork
          src={artist.imageUrl}
          alt={`${artist.name} portrait`}
          priority
          className="h-[148px] w-[148px] shrink-0 rounded-full shadow-artwork sm:h-[168px] sm:w-[168px]"
        />
        <div className="min-w-0 pb-1">
          <p className="t-micro text-ink-3">Artist</p>
          <h1 className="t-hero mt-1.5 text-ink">{artist.name}</h1>
          <p className="mt-2 text-[12.5px] text-ink-3">
            {formatPlays(artist.monthlyListeners)} monthly listeners
            <span className="mx-1.5" aria-hidden>
              ·
            </span>
            {artist.genres.join(", ")}
          </p>
          <p className="mt-3 max-w-[560px] text-[12.5px] leading-relaxed text-ink-2">{artist.bio}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <PlayButton label={`Play ${artist.name}`} />
            <Button
              variant="secondary"
              size="sm"
              icon={<ListPlus size={14} strokeWidth={1.9} />}
              onClick={queuePopular}
            >
              Add popular songs to queue
            </Button>
          </div>
        </div>
      </header>

      <section className="mb-10">
        <SectionHeader title="Popular" />
        <TrackList tracks={popular} showAlbum />
      </section>

      {albums.length > 0 && (
        <section className="mb-10">
          <SectionHeader title="Albums" />
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {albums.map((album) => (
              <AlbumCard key={album.id} album={album} artistName={artist.name} />
            ))}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section>
          <SectionHeader title="Related artists" />
          <ScrollRow>
            {related.map((entry) => (
              <div key={entry.id} className="w-[138px] shrink-0 snap-start">
                <ArtistCard artist={entry} />
              </div>
            ))}
          </ScrollRow>
        </section>
      )}
    </div>
  );
}
