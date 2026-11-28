import { SearchX, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { Chip } from "@/components/common/Chip";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import { SearchInput } from "@/components/search/SearchInput";
import { TrackList } from "@/components/track/TrackList";
import { CATEGORIES, getArtist, searchCatalogue } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { songCount } from "@/utils/music";

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const deferred = useDeferredValue(query);
  const [selected, setSelected] = useState(0);

  const recentSearches = useLibraryStore((state) => state.recentSearches);
  const addRecentSearch = useLibraryStore((state) => state.addRecentSearch);
  const clearRecentSearches = useLibraryStore((state) => state.clearRecentSearches);

  useEffect(() => {
    const urlQuery = params.get("q") ?? "";
    if (urlQuery) setQuery(urlQuery);
  }, [params]);

  const results = useMemo(() => searchCatalogue(deferred), [deferred]);
  const resultLinks = useMemo(() => {
    const links: { to: string; trackId?: string }[] = [];
    const album = results.albums[0];
    if (album) links.push({ to: `/album/${album.id}` });
    for (const track of results.tracks.slice(0, 5)) links.push({ to: `/album/${track.albumId}`, trackId: track.id });
    for (const album of results.albums) links.push({ to: `/album/${album.id}` });
    for (const artist of results.artists) links.push({ to: `/artist/${artist.id}` });
    for (const playlist of results.playlists) links.push({ to: `/playlist/${playlist.id}` });
    return links;
  }, [results]);
  const hasQuery = deferred.trim().length > 0;
  const total =
    results.tracks.length + results.albums.length + results.artists.length + results.playlists.length;

  const submit = () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setParams({});
      return;
    }
    addRecentSearch(trimmed);
    setParams({ q: trimmed });
  };

  const navigateResult = (queue: boolean) => {
    const result = resultLinks[selected];
    if (!result) return;
    if (queue) {
      if (result.trackId) useLibraryStore.getState().addToQueue(result.trackId);
      return;
    }
    navigate(result.to);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Catalogue"
        title="Search"
        description="One field across every connected provider. Everything here is the local demo catalogue."
      />

      <SearchInput
        value={query}
        onChange={(value) => {
          setQuery(value);
          setSelected(0);
          if (!value) setParams({});
        }}
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape") setParams({});
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setSelected((current) => Math.max(0, Math.min(resultLinks.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
          }
          if (event.key === "Enter" && resultLinks.length > 0) {
            event.preventDefault();
            navigateResult(event.shiftKey);
          }
        }}
        size="lg"
        autoFocus
        className="mb-8 max-w-[620px]"
      />

      {!hasQuery ? (
        <div className="max-w-[900px]">
          {recentSearches.length > 0 && (
            <section className="mb-10">
              <SectionHeader title="Recent searches">
                <button
                  type="button"
                  onClick={clearRecentSearches}
                  className="inline-flex items-center gap-1 text-[11.5px] text-ink-3 transition-colors hover:text-ink"
                >
                  <X size={12} aria-hidden />
                  Clear
                </button>
              </SectionHeader>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <Chip
                    key={term}
                    onClick={() => {
                      setQuery(term);
                      setParams({ q: term });
                    }}
                  >
                    {term}
                  </Chip>
                ))}
              </div>
            </section>
          )}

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
      ) : total === 0 ? (
        <EmptyState
          icon={SearchX}
          title={`No results for “${deferred.trim()}”`}
          description="Try a different spelling, an artist name, or browse the catalogue by genre."
          className="max-w-[620px]"
        />
      ) : (
        <div>
          <p className="mb-6 text-[12px] text-ink-3">
            {total} {total === 1 ? "result" : "results"} for “{deferred.trim()}”
          </p>

          <div className="mb-10 grid gap-8 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.5fr)]">
            {results.albums[0] && (
              <section className="min-w-0">
                <SectionHeader title="Top result" />
                <Link
                  to={`/album/${results.albums[0].id}`}
                  className="group flex items-center gap-4 rounded-xl border border-line bg-white/[0.025] p-3 transition-colors hover:bg-white/[0.05]"
                >
                  <Artwork
                    src={results.albums[0].artworkUrl}
                    alt=""
                    className="h-20 w-20 shrink-0 rounded-md shadow-artwork"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium text-ink">
                      {results.albums[0].title}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-ink-2">
                      {getArtist(results.albums[0].artistId)?.name}
                    </span>
                    <span className="mt-1 block text-[11px] text-ink-3">
                      Album <span aria-hidden>·</span> {results.albums[0].year}
                    </span>
                  </span>
                </Link>
              </section>
            )}

            {results.tracks.length > 0 && (
              <section className="min-w-0">
                <SectionHeader title="Songs" />
                <TrackList tracks={results.tracks.slice(0, 5)} showArtwork showAlbum={false} />
              </section>
            )}
          </div>

          {results.albums.length > 0 && (
            <section className="mb-10">
              <SectionHeader title="Albums" />
              <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-5">
                {results.albums.map((album) => (
                  <AlbumCard
                    key={album.id}
                    album={album}
                    artistName={getArtist(album.artistId)?.name ?? "Unknown artist"}
                  />
                ))}
              </div>
            </section>
          )}

          {results.artists.length > 0 && (
            <section className="mb-10">
              <SectionHeader title="Artists" />
              <ScrollRow>
                {results.artists.map((artist) => (
                  <div key={artist.id} className="w-[138px] shrink-0 snap-start">
                    <ArtistCard artist={artist} />
                  </div>
                ))}
              </ScrollRow>
            </section>
          )}

          {results.playlists.length > 0 && (
            <section>
              <SectionHeader title="Playlists" />
              <ScrollRow>
                {results.playlists.map((playlist) => (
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
          )}
        </div>
      )}
    </div>
  );
}
