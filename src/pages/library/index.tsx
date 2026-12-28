import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { AlbumCard } from "@/components/cards/AlbumCard";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { CatalogueState } from "@/components/common/CatalogueState";
import { LoadMore } from "@/components/common/LoadMore";
import { PageHeader } from "@/components/common/PageHeader";
import { Select } from "@/components/common/Select";
import { TrackList } from "@/components/track/TrackList";
import { usePagedAlbums, usePagedArtists, usePagedTracks, usePlaylistArtworkTracks } from "@/hooks/useLibraryData";
import { libraryService } from "@/services/library";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { playlistArtwork, songCount } from "@/utils/music";
import { cn } from "@/utils/cn";

type Tab = "all" | "albums" | "artists" | "playlists";
type SortKey = "recent" | "title" | "artist" | "year" | "name";
const TABS = [{ value: "all", label: "All" }, { value: "albums", label: "Albums" }, { value: "artists", label: "Artists" }, { value: "playlists", label: "Playlists" }] as const;
const SORTS: Record<Tab, ReadonlyArray<{ value: SortKey; label: string }>> = { all: [{ value: "recent", label: "Recently added" }, { value: "title", label: "Title" }, { value: "artist", label: "Artist" }], albums: [{ value: "recent", label: "Recently added" }, { value: "title", label: "Title" }, { value: "year", label: "Release year" }, { value: "artist", label: "Artist" }], artists: [{ value: "name", label: "Name" }], playlists: [{ value: "name", label: "Name" }] };

export function LibraryPage() {
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [searchParams, setSearchParams] = useSearchParams();
  const genre = searchParams.get("genre")?.trim() || null;
  const options = SORTS[tab];
  const activeSort = options.some((option) => option.value === sort) ? sort : options[0]!.value;
  const tracks = usePagedTracks({
    sort: activeSort === "title" || activeSort === "artist" || activeSort === "recent" ? activeSort : "title",
    filter: genre ? { genre } : undefined,
  });
  const albums = usePagedAlbums({ sort: activeSort }, { enabled: tab === "albums" });
  const artists = usePagedArtists({ sort: activeSort }, { enabled: tab === "artists" });
  const playlists = useLibraryStore((state) => state.userPlaylists);
  const playlistArtworkTracks = usePlaylistArtworkTracks(playlists);
  const stats = useQuery({ queryKey: libraryKeys.stats(), queryFn: () => libraryService.stats() });
  const current = tab === "albums" ? albums : tab === "artists" ? artists : tracks;

  const clearGenre = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("genre");
    setSearchParams(next, { replace: true });
  };

  return (
    <div>
      <PageHeader
        eyebrow="Collection"
        title="Library"
        description="Your local music, indexed on this machine. Sorting and filtering use the persistent library database."
        actions={<Select<SortKey> label="Sort by" value={activeSort} options={options} onChange={setSort} />}
      />

      {genre && (
        <div className="mb-4 flex items-center gap-2">
          <button
            type="button"
            onClick={clearGenre}
            className="inline-flex h-8 items-center gap-2 rounded-full border border-line-strong bg-hover pl-3 pr-2 text-[12px] text-ink transition-colors hover:border-ink-3"
            aria-label={`Clear ${genre} filter`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
            <span className="font-medium">{genre}</span>
            <X size={13} strokeWidth={1.8} className="text-ink-3" aria-hidden />
          </button>
          <span className="text-[11.5px] text-ink-3">Showing songs tagged {genre}.</span>
        </div>
      )}

      <div role="tablist" aria-label="Library sections" className="mb-6 inline-flex gap-0.5 rounded-[8px] border border-line bg-surface p-0.5">
        {TABS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            role="tab"
            aria-selected={tab === entry.value}
            id={`library-tab-${entry.value}`}
            tabIndex={tab === entry.value ? 0 : -1}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const index = TABS.findIndex((item) => item.value === tab);
              const next = TABS[event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length]!;
              setTab(next.value);
              document.getElementById(`library-tab-${next.value}`)?.focus();
            }}
            onClick={() => setTab(entry.value)}
            className={cn("h-7 rounded-[6px] px-3 text-[12px]", tab === entry.value ? "bg-nav-active text-ink" : "text-ink-3 hover:bg-hover")}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-labelledby={`library-tab-${tab}`}>
        <CatalogueState
          pending={current.isPending}
          error={current.error}
          empty={tab === "all" ? tracks.data.length === 0 : tab === "albums" ? albums.data.length === 0 : tab === "artists" ? artists.data.length === 0 : false}
          onRetry={() => void current.refetch()}
        >
          {tab === "all" && (
            <>
              <p className="mb-2 text-[11.5px] text-ink-3">
                {songCount(genre ? tracks.data.length : (stats.data?.tracks ?? tracks.data.length))}
                {genre ? ` in ${genre}` : ""}
              </p>
              <TrackList tracks={tracks.data} showArtwork />
              <LoadMore hasMore={tracks.hasMore} loading={tracks.isFetchingNextPage} onLoadMore={tracks.loadMore} label="Load more tracks" />
            </>
          )}
          {tab === "albums" && (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {albums.data.map((album) => <AlbumCard key={album.id} album={album} />)}
              </div>
              <LoadMore hasMore={albums.hasMore} loading={albums.isFetchingNextPage} onLoadMore={albums.loadMore} label="Load more albums" />
            </>
          )}
          {tab === "artists" && (
            <>
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {artists.data.map((artist) => <ArtistCard key={artist.id} artist={artist} />)}
              </div>
              <LoadMore hasMore={artists.hasMore} loading={artists.isFetchingNextPage} onLoadMore={artists.loadMore} label="Load more artists" />
            </>
          )}
          {tab === "playlists" && (playlists.length ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {[...playlists].sort((a, b) => a.name.localeCompare(b.name)).map((playlist) => (
                <PlaylistCard
                  playlistId={playlist.id}
                  key={playlist.id}
                  to={`/playlist/${playlist.id}`}
                  name={playlist.name}
                  subtitle={songCount(playlist.trackIds.length)}
                  artworkUrl={playlistArtwork(playlist.trackIds, playlistArtworkTracks)}
                  trackIds={playlist.trackIds}
                />
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-ink-3">No playlists yet.</p>
          ))}
        </CatalogueState>
      </div>
    </div>
  );
}
