import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { PlayButton } from "@/components/cards/PlayButton";
import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import {
  ALBUMS,
  ALBUM_BLURBS,
  ARTISTS,
  CATEGORIES,
  FEATURED_ALBUM_ID,
  PLAYLISTS,
  getAlbum,
  getArtist,
  tracksDuration,
} from "@/data/mock";
import { formatTotalDuration } from "@/utils/format";
import { songCount } from "@/utils/music";

export function DiscoverPage() {
  const featured = getAlbum(FEATURED_ALBUM_ID);
  const featuredArtist = featured ? getArtist(featured.artistId) : undefined;
  const newReleases = [...ALBUMS].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 8);

  return (
    <div>
      <PageHeader
        eyebrow="Editorial"
        title="Discover"
        description="New records, curated collections and artists worth following."
      />

      {featured && featuredArtist && (
        <section className="mb-11 grid items-end gap-6 sm:grid-cols-[200px_minmax(0,1fr)] lg:grid-cols-[232px_minmax(0,1fr)]">
          <Link to={`/album/${featured.id}`} className="group block">
            <Artwork
              src={featured.artworkUrl}
              alt={`${featured.title} cover`}
              priority
              className="aspect-square w-full rounded-lg shadow-artwork"
              imageClassName="transition-transform duration-500 group-hover:scale-[1.02]"
            />
          </Link>
          <div className="min-w-0 pb-1">
            <p className="t-micro text-ink-3">Featured release</p>
            <h2 className="t-hero mt-2 text-ink">
              <Link to={`/album/${featured.id}`} className="transition-opacity hover:opacity-90">
                {featured.title}
              </Link>
            </h2>
            <Link
              to={`/artist/${featuredArtist.id}`}
              className="mt-1 inline-block text-[14px] text-ink-2 transition-colors hover:text-ink"
            >
              {featuredArtist.name}
            </Link>
            <p className="mt-3 max-w-[560px] text-[13px] leading-relaxed text-ink-2">
              {ALBUM_BLURBS[featured.id]}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <PlayButton label={`Play ${featured.title}`} />
              <span className="text-[12px] text-ink-3">
                {featured.year} <span aria-hidden>·</span>{" "}
                {songCount(featured.trackIds.length)} <span aria-hidden>·</span>{" "}
                {formatTotalDuration(tracksDuration(featured.trackIds))}
              </span>
            </div>
          </div>
        </section>
      )}

      <section className="mb-10">
        <SectionHeader title="New releases" action={{ label: "All albums", to: "/albums" }} />
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
          {newReleases.map((album) => (
            <AlbumCard
              key={album.id}
              album={album}
              artistName={getArtist(album.artistId)?.name ?? "Unknown artist"}
            />
          ))}
        </div>
      </section>

      <section className="mb-10">
        <SectionHeader title="Curated playlists" action={{ label: "All playlists", to: "/playlists" }} />
        <ScrollRow>
          {PLAYLISTS.map((playlist) => (
            <div key={playlist.id} className="w-[164px] shrink-0 snap-start">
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

      <section className="mb-10">
        <SectionHeader title="Artists to follow" action={{ label: "All artists", to: "/artists" }} />
        <ScrollRow>
          {ARTISTS.map((artist) => (
            <div key={artist.id} className="w-[142px] shrink-0 snap-start">
              <ArtistCard artist={artist} />
            </div>
          ))}
        </ScrollRow>
      </section>

      <section>
        <SectionHeader title="Browse by genre" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {CATEGORIES.map((category) => (
            <Link
              key={category.id}
              to={`/search?q=${encodeURIComponent(category.query)}`}
              className="group relative aspect-[16/9] overflow-hidden rounded-card"
            >
              <Artwork
                src={category.artworkUrl}
                alt=""
                className="h-full w-full"
                imageClassName="opacity-60 transition-all duration-500 group-hover:scale-[1.03] group-hover:opacity-80"
              />
              <span className="absolute inset-0 bg-black/35" aria-hidden />
              <span className="absolute bottom-3 left-4 text-[13.5px] font-medium text-white">
                {category.name}
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
