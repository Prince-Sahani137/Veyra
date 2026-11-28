import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import { TrackList } from "@/components/track/TrackList";
import {
  ALBUMS,
  ARTISTS,
  FEATURED_PLAYLIST_ID,
  PLAYLISTS,
  RECENTLY_PLAYED,
  getAlbum,
  getArtist,
  getPlaylist,
  getTrack,
} from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { greeting, longDate } from "@/utils/format";
import { playlistArtwork, songCount } from "@/utils/music";
import type { Album, Playlist } from "@/types/music";

const JUMP_ALBUM_IDS = ["album-signal", "album-night-geometry", "album-paper-sun"] as const;

function CompactPlaylist({
  to,
  name,
  subtitle,
  artworkUrl,
}: {
  to: string;
  name: string;
  subtitle: string;
  artworkUrl: string | null;
}) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-hover"
    >
      <Artwork src={artworkUrl} alt="" className="h-10 w-10 shrink-0 rounded-[6px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium text-ink">{name}</span>
        <span className="block truncate text-[11.5px] text-ink-3">{subtitle}</span>
      </span>
    </Link>
  );
}

export function HomePage() {
  const userPlaylists = useLibraryStore((state) => state.userPlaylists);

  const recentTracks = RECENTLY_PLAYED.slice(0, 6).flatMap((entry) => {
    const track = getTrack(entry.trackId);
    return track ? [track] : [];
  });

  const jumpAlbums = JUMP_ALBUM_IDS.map((id) => getAlbum(id)).filter(
    (album): album is Album => Boolean(album),
  );
  const jumpPlaylists = [FEATURED_PLAYLIST_ID, "playlist-deep-focus"]
    .map((id) => getPlaylist(id))
    .filter((playlist): playlist is Playlist => Boolean(playlist));

  const newReleases = [...ALBUMS]
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    .slice(0, 6);

  const artists = ARTISTS.slice(0, 6);

  return (
    <div>
      <header className="mb-8">
        <p className="t-micro text-ink-3">{longDate()}</p>
        <h1 className="t-display mt-1.5 text-ink">{greeting()}</h1>
      </header>

      <section className="mb-9">
        <SectionHeader
          title="Jump back in"
          action={{ label: "Library", to: "/library" }}
        />
        <ScrollRow>
          {jumpAlbums.map((album, index) => {
            const artist = getArtist(album.artistId);
            return (
              <div key={album.id} className="w-[158px] shrink-0 snap-start">
                <AlbumCard
                  album={album}
                  artistName={artist?.name ?? "Unknown artist"}
                  priority={index === 0}
                />
              </div>
            );
          })}
          {jumpPlaylists.map((playlist) => (
            <div key={playlist.id} className="w-[158px] shrink-0 snap-start">
              <PlaylistCard
                to={`/playlist/${playlist.id}`}
                name={playlist.name}
                subtitle={songCount(playlist.trackIds.length)}
                artworkUrl={playlist.artworkUrl}
              />
            </div>
          ))}
        </ScrollRow>
      </section>

      <div className="mb-9 grid gap-x-8 gap-y-9 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <section className="min-w-0">
          <SectionHeader title="Recently played" action={{ label: "See all", to: "/recent" }} />
          <TrackList tracks={recentTracks} showArtwork />
        </section>

        <section className="min-w-0">
          <SectionHeader title="Your playlists" action={{ label: "All", to: "/playlists" }} />
          <div className="space-y-0.5">
            {userPlaylists.slice(0, 4).map((playlist) => (
              <CompactPlaylist
                key={playlist.id}
                to={`/playlist/${playlist.id}`}
                name={playlist.name}
                subtitle={songCount(playlist.trackIds.length)}
                artworkUrl={playlistArtwork(playlist.trackIds)}
              />
            ))}
            {PLAYLISTS.slice(0, 2).map((playlist) => (
              <CompactPlaylist
                key={playlist.id}
                to={`/playlist/${playlist.id}`}
                name={playlist.name}
                subtitle={`By ${playlist.owner}`}
                artworkUrl={playlist.artworkUrl}
              />
            ))}
          </div>
        </section>
      </div>

      <section className="mb-9">
        <SectionHeader title="New releases" action={{ label: "All albums", to: "/albums" }} />
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {newReleases.map((album) => (
            <AlbumCard
              key={album.id}
              album={album}
              artistName={getArtist(album.artistId)?.name ?? "Unknown artist"}
            />
          ))}
        </div>
      </section>

      <section>
        <SectionHeader title="Artists for you" action={{ label: "All artists", to: "/artists" }} />
        <ScrollRow>
          {artists.map((artist) => (
            <div key={artist.id} className="w-[138px] shrink-0 snap-start">
              <ArtistCard artist={artist} />
            </div>
          ))}
        </ScrollRow>
      </section>
    </div>
  );
}
