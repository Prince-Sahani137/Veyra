import { useMemo, useState } from "react";

import { AlbumCard } from "@/components/cards/AlbumCard";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { PageHeader } from "@/components/common/PageHeader";
import { Select } from "@/components/common/Select";
import { TrackList } from "@/components/track/TrackList";
import { ALBUMS, ARTISTS, PLAYLISTS, TRACKS, getAlbum, getArtist } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { playlistArtwork, songCount } from "@/utils/music";
import { cn } from "@/utils/cn";

type Tab = "all" | "albums" | "artists" | "playlists";
type SortKey = "recent" | "title" | "artist" | "year" | "name";

const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: "all", label: "All" },
  { value: "albums", label: "Albums" },
  { value: "artists", label: "Artists" },
  { value: "playlists", label: "Playlists" },
];

const SORTS: Record<Tab, ReadonlyArray<{ value: SortKey; label: string }>> = {
  all: [
    { value: "recent", label: "Recently added" },
    { value: "title", label: "Title" },
    { value: "artist", label: "Artist" },
  ],
  albums: [
    { value: "recent", label: "Recently added" },
    { value: "title", label: "Title" },
    { value: "year", label: "Release year" },
    { value: "artist", label: "Artist" },
  ],
  artists: [{ value: "name", label: "Name" }],
  playlists: [{ value: "name", label: "Name" }],
};

export function LibraryPage() {
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const userPlaylists = useLibraryStore((state) => state.userPlaylists);

  const options = SORTS[tab];
  const activeSort = options.some((option) => option.value === sort)
    ? sort
    : (options[0]?.value ?? "recent");

  const tracks = useMemo(() => {
    const list = [...TRACKS];
    if (activeSort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (activeSort === "artist")
      list.sort(
        (a, b) =>
          (getArtist(a.artistId)?.name ?? "").localeCompare(getArtist(b.artistId)?.name ?? "") ||
          a.trackNumber - b.trackNumber,
      );
    else
      list.sort(
        (a, b) =>
          (getAlbum(b.albumId)?.addedAt ?? "").localeCompare(getAlbum(a.albumId)?.addedAt ?? "") ||
          a.trackNumber - b.trackNumber,
      );
    return list;
  }, [activeSort]);

  const albums = useMemo(() => {
    const list = [...ALBUMS];
    if (activeSort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (activeSort === "year") list.sort((a, b) => b.year - a.year);
    else if (activeSort === "artist")
      list.sort((a, b) => (getArtist(a.artistId)?.name ?? "").localeCompare(getArtist(b.artistId)?.name ?? ""));
    else list.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    return list;
  }, [activeSort]);

  const artists = useMemo(() => [...ARTISTS].sort((a, b) => a.name.localeCompare(b.name)), []);

  const playlists = useMemo(() => {
    const curated = PLAYLISTS.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      subtitle: songCount(playlist.trackIds.length),
      artworkUrl: playlist.artworkUrl as string | null,
      to: `/playlist/${playlist.id}`,
    }));
    const personal = userPlaylists.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      subtitle: `Your playlist · ${songCount(playlist.trackIds.length)}`,
      artworkUrl: playlistArtwork(playlist.trackIds),
      to: `/playlist/${playlist.id}`,
    }));
    return [...personal, ...curated].sort((a, b) => a.name.localeCompare(b.name));
  }, [userPlaylists]);

  return (
    <div>
      <PageHeader
        eyebrow="Collection"
        title="Library"
        description="Everything you own, indexed locally. Sorting and filtering are live; scanning arrives with the database in Milestone 3."
        actions={
          <Select<SortKey>
            label="Sort by"
            value={activeSort}
            options={options}
            onChange={setSort}
          />
        }
      />

      <div
        role="tablist"
        aria-label="Library sections"
        className="mb-6 inline-flex gap-1 rounded-full border border-line bg-white/[0.025] p-1"
      >
        {TABS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            role="tab"
            aria-selected={tab === entry.value}
            aria-controls="library-panel"
            id={`library-tab-${entry.value}`}
            tabIndex={tab === entry.value ? 0 : -1}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const index = TABS.findIndex((item) => item.value === tab);
              const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
              const next = TABS[nextIndex];
              if (next) {
                setTab(next.value);
                document.getElementById(`library-tab-${next.value}`)?.focus();
              }
            }}
            onClick={() => setTab(entry.value)}
            className={cn(
              "h-7 rounded-full px-3 text-[12px] transition-colors",
              tab === entry.value
                ? "bg-white/[0.09] text-ink"
                : "text-ink-3 hover:bg-hover hover:text-ink-2",
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div id="library-panel" role="tabpanel" aria-labelledby={`library-tab-${tab}`}>
      {tab === "all" && (
        <div>
          <p className="mb-2 text-[11.5px] text-ink-3">{songCount(TRACKS.length)}</p>
          <TrackList tracks={tracks} showArtwork />
        </div>
      )}

      {tab === "albums" && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {albums.map((album) => (
            <AlbumCard
              key={album.id}
              album={album}
              artistName={getArtist(album.artistId)?.name ?? "Unknown artist"}
            />
          ))}
        </div>
      )}

      {tab === "artists" && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {artists.map((artist) => (
            <ArtistCard key={artist.id} artist={artist} />
          ))}
        </div>
      )}

      {tab === "playlists" && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {playlists.map((playlist) => (
            <PlaylistCard
              key={playlist.id}
              to={playlist.to}
              name={playlist.name}
              subtitle={playlist.subtitle}
              artworkUrl={playlist.artworkUrl}
            />
          ))}
        </div>
      )}
      </div>
    </div>
  );
}
