import { Disc3, ListPlus } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { PlayButton } from "@/components/cards/PlayButton";
import { Button } from "@/components/common/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import { TrackList } from "@/components/track/TrackList";
import {
  ALBUM_BLURBS,
  albumsByArtist,
  getAlbum,
  getArtist,
  getTracks,
  tracksDuration,
} from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatTotalDuration } from "@/utils/format";
import { songCount } from "@/utils/music";

export function AlbumPage() {
  const { albumId } = useParams();
  const album = albumId ? getAlbum(albumId) : undefined;
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const pushToast = useToastStore((state) => state.push);

  if (!album) {
    return (
      <EmptyState
        icon={Disc3}
        title="Album not found"
        description="This record is not in the catalogue. It may have been removed from the demo data."
        action={
          <Link
            to="/albums"
            className="inline-flex h-8 items-center rounded-full border border-line bg-white/[0.05] px-3.5 text-[12px] text-ink transition-colors hover:bg-white/[0.08]"
          >
            Back to Albums
          </Link>
        }
        className="mt-10 max-w-[560px]"
      />
    );
  }

  const artist = getArtist(album.artistId);
  const tracks = getTracks(album.trackIds);
  const more = albumsByArtist(album.artistId).filter((entry) => entry.id !== album.id);

  const queueAll = () => {
    for (const track of tracks) addToQueue(track.id);
    pushToast(`Added ${tracks.length} songs to queue`);
  };

  return (
    <div>
      <header className="mb-8 flex flex-wrap items-end gap-6">
        <Artwork
          src={album.artworkUrl}
          alt={`${album.title} cover`}
          priority
          className="h-[176px] w-[176px] shrink-0 rounded-lg shadow-artwork sm:h-[200px] sm:w-[200px]"
        />
        <div className="min-w-0 pb-1">
          <p className="t-micro text-ink-3">Album</p>
          <h1 className="t-hero mt-1.5 text-ink">{album.title}</h1>
          <p className="mt-2 text-[13px] text-ink-2">
            {artist && (
              <Link
                to={`/artist/${artist.id}`}
                className="font-medium text-ink transition-opacity hover:opacity-80"
              >
                {artist.name}
              </Link>
            )}
            <span className="mx-1.5 text-ink-3" aria-hidden>
              ·
            </span>
            <span className="text-ink-3">
              {album.year} <span aria-hidden>·</span> {songCount(tracks.length)}{" "}
              <span aria-hidden>·</span> {formatTotalDuration(tracksDuration(album.trackIds))}
            </span>
          </p>
          <p className="mt-3 max-w-[560px] text-[12.5px] leading-relaxed text-ink-2">
            {ALBUM_BLURBS[album.id]}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <PlayButton label={`Play ${album.title}`} />
            <Button
              variant="secondary"
              size="sm"
              icon={<ListPlus size={14} strokeWidth={1.9} />}
              onClick={queueAll}
            >
              Add to queue
            </Button>
          </div>
        </div>
      </header>

      <TrackList tracks={tracks} showAlbum={false} />

      {more.length > 0 && artist && (
        <section className="mt-10">
          <SectionHeader title={`More by ${artist.name}`} />
          <ScrollRow>
            {more.map((entry) => (
              <div key={entry.id} className="w-[158px] shrink-0 snap-start">
                <AlbumCard album={entry} artistName={artist.name} />
              </div>
            ))}
          </ScrollRow>
        </section>
      )}
    </div>
  );
}
