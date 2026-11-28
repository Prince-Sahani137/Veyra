import { AlbumCard } from "@/components/cards/AlbumCard";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import { TrackList } from "@/components/track/TrackList";
import { RECENTLY_PLAYED, getAlbum, getArtist, getTrack } from "@/data/mock";
import type { Album } from "@/types/music";

export function RecentPage() {
  const entries = RECENTLY_PLAYED.flatMap((entry) => {
    const track = getTrack(entry.trackId);
    return track ? [track] : [];
  });

  const albums = new Map<string, Album>();
  for (const track of entries) {
    const album = getAlbum(track.albumId);
    if (album && !albums.has(album.id)) albums.set(album.id, album);
  }

  return (
    <div>
      <PageHeader
        eyebrow="History"
        title="Recently Played"
        description="A short history of what actually played. This demo list is fixed until the audio engine records real sessions in Milestone 4."
      />

      <section className="mb-10">
        <SectionHeader title="Tracks" />
        <TrackList tracks={entries} showArtwork />
      </section>

      <section>
        <SectionHeader title="Albums you returned to" />
        <ScrollRow>
          {[...albums.values()].map((album) => (
            <div key={album.id} className="w-[158px] shrink-0 snap-start">
              <AlbumCard
                album={album}
                artistName={getArtist(album.artistId)?.name ?? "Unknown artist"}
              />
            </div>
          ))}
        </ScrollRow>
      </section>
    </div>
  );
}
