import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import {
  MobileEmpty,
  MobileScreen,
  SkeletonList,
  SymbolIcon,
} from "@/components/mobile/MobileUI";
import { useDebouncedValue, type OnlineSearch } from "@/hooks/useOnlineSearch";
import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { providers } from "@/services/providers";
import { libraryService } from "@/services/library";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import type { AlbumSummary, ArtistSummary, LibraryTrack, SearchHistoryEntry } from "@/types/library";
import type { PlayRef } from "@/types/models";
import type { ProviderTrack } from "@/types/providers";
import { formatDuration } from "@/utils/format";

type Category = "all" | "songs" | "albums" | "artists" | "playlists" | "local";
type Source = "all" | "local" | "ytmusic";

const CATEGORIES: { id: Category; label: string }[] = [
  { id: "all", label: "All" },
  { id: "songs", label: "Songs" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
  { id: "playlists", label: "Playlists" },
  { id: "local", label: "Local" },
];

const SOURCES: { id: Source; label: string }[] = [
  { id: "all", label: "All Providers" },
  { id: "local", label: "Local" },
  { id: "ytmusic", label: "YouTube Music" },
];

function matches(haystack: string | null | undefined, needle: string): boolean {
  return (haystack ?? "").toLowerCase().includes(needle);
}

interface MobileSearchProps {
  query: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onPickSearch: (text: string) => void;
  online: OnlineSearch;
  recentSearches: SearchHistoryEntry[];
  onClearRecent: () => void;
}

/**
 * Search, phone layout: a compact field, recent and suggested searches, browse
 * categories, then a results view with category and source filters.
 */
export function MobileSearchScreen({ query, onChange, onSubmit, onPickSearch, online, recentSearches, onClearRecent }: MobileSearchProps) {
  const navigate = useNavigate();
  const trimmed = query.trim();
  const needle = trimmed.toLowerCase();
  const searching = trimmed.length > 0;
  const searchText = useDebouncedValue(trimmed, 150);
  const localSearching = searching && searchText.length > 0;
  const connected = useOnlineStatus();

  const [category, setCategory] = useState<Category>("all");
  const [source, setSource] = useState<Source>("all");

  const localTracks = useLocalCatalogue(
    { query: searchText, pageSize: 60 },
    { enabled: localSearching },
  );
  const albumsQuery = useQuery({
    queryKey: [...libraryKeys.albums(), "mobile-search", searchText],
    queryFn: () => libraryService.albums({ query: searchText, limit: 12, sort: "title" }),
    enabled: localSearching,
  });
  const artistsQuery = useQuery({
    queryKey: [...libraryKeys.artists(), "mobile-search", searchText],
    queryFn: () => libraryService.artists({ query: searchText, limit: 12, sort: "name" }),
    enabled: localSearching,
  });
  const playlists = useLibraryStore((state) => state.userPlaylists);

  const localMatches = useMemo(() => {
    if (!searching) return { tracks: [] as LibraryTrack[], albums: [] as AlbumSummary[], artists: [] as ArtistSummary[], playlists: [] as typeof playlists };
    return {
      tracks: localSearching ? localTracks.data : [],
      albums: localSearching ? albumsQuery.data ?? [] : [],
      artists: localSearching ? artistsQuery.data ?? [] : [],
      playlists: playlists.filter((playlist) => matches(playlist.name, needle)).slice(0, 12),
    };
  }, [searching, localSearching, localTracks.data, albumsQuery.data, artistsQuery.data, playlists, needle]);

  const onlineTracks = useMemo(
    () => (source === "local" ? [] : online.entries.flatMap((entry) => entry.tracks)),
    [online.entries, source],
  );
  const onlineAlbums = useMemo(
    () => (source === "local" ? [] : online.entries.flatMap((entry) => entry.albums ?? [])),
    [online.entries, source],
  );
  const onlineArtists = useMemo(
    () => (source === "local" ? [] : online.entries.flatMap((entry) => entry.artists ?? [])),
    [online.entries, source],
  );
  const onlineProviderName = (provider: string) =>
    online.entries.find((entry) => entry.provider.id === provider)?.provider.name ?? provider;
  const localContext = useMemo(
    () => localMatches.tracks.map((entry) => ({ kind: "local" as const, trackId: entry.id })),
    [localMatches.tracks],
  );
  const onlineContext = useMemo(
    () => onlineTracks.map((entry) => ({ kind: "provider" as const, track: entry })),
    [onlineTracks],
  );

  const showLocal = source !== "ytmusic";
  const showOnline = source !== "local" && category !== "local" && online.hasConnectedProviders;
  const songs = (showLocal ? localMatches.tracks.length : 0) + (showOnline ? onlineTracks.length : 0);
  const albumCount = (showLocal ? localMatches.albums.length : 0) + (showOnline ? onlineAlbums.length : 0);
  const artistCount = (showLocal ? localMatches.artists.length : 0) + (showOnline ? onlineArtists.length : 0);
  const playlistCount = showLocal ? localMatches.playlists.length : 0;

  const loading = searching && (!localSearching || localTracks.isPending || (showOnline && online.isPending));
  const providerError = online.entries.find((entry) => entry.error)?.error ?? null;
  const nothing = searching && !loading && songs + albumCount + artistCount + playlistCount === 0;

  const showSongs = category === "all" || category === "songs" || category === "local";
  const showAlbums = category === "all" || category === "albums";
  const showArtists = category === "all" || category === "artists";
  const showPlaylists = category === "all" || category === "playlists";

  const topArtist = showOnline ? onlineArtists[0] ?? null : null;
  const topLocalArtist = !topArtist && showLocal ? localMatches.artists[0] ?? null : null;
  const topTrackArtist = !topArtist && !topLocalArtist && showLocal ? localMatches.tracks[0] ?? null : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <MobileScreen
      title="Search"
      bodyClassName="stitch-screen-body--compact"
      actions={
        <>
          <Link to="/settings" aria-label="Settings" className="stitch-icon-btn">
            <SymbolIcon name="tune" className="text-[22px]" />
          </Link>
        </>
      }
      subheader={
        <>
          <form role="search" onSubmit={submit} className="stitch-field">
            <SymbolIcon name="search" className="text-[20px] text-ink-2" />
            <input
              type="search"
              value={query}
              onChange={(event) => onChange(event.target.value)}
              placeholder="Songs, albums, artists, local…"
              aria-label="Search songs, albums, artists and local music"
              autoFocus
              enterKeyHint="search"
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="grid h-6 w-6 place-items-center rounded-full text-ink-2">
                <SymbolIcon name="close" className="text-[18px]" />
              </button>
            )}
          </form>
          {searching && (
            <div className="flex flex-col gap-2">
              <div className="stitch-rail" role="tablist" aria-label="Category filters">
                {CATEGORIES.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="tab"
                    aria-selected={category === entry.id}
                    onClick={() => setCategory(entry.id)}
                    className="stitch-pill px-3.5"
                    data-active={category === entry.id ? "true" : undefined}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              <div className="stitch-rail flex items-center gap-1.5" aria-label="Source filters">
                <span className="stitch-label-md shrink-0 text-ink-2">Source:</span>
                {SOURCES.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={source === entry.id}
                    onClick={() => setSource(entry.id)}
                    className="stitch-pill stitch-pill--outline"
                    data-active={source === entry.id ? "true" : undefined}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      }
    >
      {!searching ? (
        <IdleSearch
          recentSearches={recentSearches}
          onClearRecent={onClearRecent}
          onPick={onPickSearch}
          navigate={navigate}
          hasProviders={online.hasConnectedProviders}
        />
      ) : (
        <>
          {!connected && (
            <div className="stitch-card flex items-start gap-3 p-4">
              <SymbolIcon name="cloud_off" className="text-[22px] text-ink-2" />
              <div className="min-w-0">
                <p className="stitch-title-md">You are offline</p>
                <p className="stitch-body-sm">Streaming providers are unavailable. Showing local music only.</p>
              </div>
            </div>
          )}

          {!online.hasConnectedProviders && connected && (
            <div className="stitch-card flex items-center gap-3 p-4">
              <SymbolIcon name="podcasts" className="text-[22px] text-accent" />
              <div className="min-w-0 flex-1">
                <p className="stitch-title-md">YouTube Music is off</p>
                <p className="stitch-body-sm">Connect it in Settings to search the whole catalogue.</p>
              </div>
              <Link to="/settings" className="stitch-pill shrink-0 px-3">
                Turn on
              </Link>
            </div>
          )}

          {providerError && connected && (
            <div className="stitch-card flex items-start gap-3 p-4">
              <SymbolIcon name="error_outline" className="text-[22px] text-warning" />
              <div className="min-w-0 flex-1">
                <p className="stitch-title-md">Provider request failed</p>
                <p className="stitch-body-sm">{providerError.message}</p>
              </div>
            </div>
          )}

          {loading ? (
            <SkeletonList rows={5} />
          ) : nothing ? (
            <MobileEmpty
              icon="search_off"
              title="No matching results"
              description="Try another artist, track title, or switch providers."
            />
          ) : (
            <>
              {(topArtist || topLocalArtist || topTrackArtist) && (
                <TopResult
                  onlineArtist={topArtist}
                  localArtist={topLocalArtist}
                  track={topTrackArtist}
                />
              )}

              {showSongs && songs > 0 && (
                <section aria-labelledby="songs-heading" className="flex flex-col gap-2">
                  <h2 id="songs-heading" className="stitch-overline">
                    Songs
                  </h2>
                  <div className="flex flex-col gap-1">
                    {showLocal &&
                      localMatches.tracks.map((track, index) => (
                        <LocalSongRow
                          key={track.id}
                          track={track}
                          context={localContext}
                          contextIndex={index}
                        />
                      ))}
                    {showOnline &&
                      onlineTracks.map((track, index) => (
                        <OnlineSongRow
                          key={`${track.provider}:${track.id}`}
                          track={track}
                          providerName={onlineProviderName(track.provider)}
                          context={onlineContext}
                          contextIndex={index}
                        />
                      ))}
                  </div>
                </section>
              )}

              {showAlbums && albumCount > 0 && (
                <section aria-labelledby="albums-heading" className="flex flex-col gap-2">
                  <h2 id="albums-heading" className="stitch-overline">
                    Albums
                  </h2>
                  <ul className="flex flex-col gap-1">
                    {showLocal &&
                      localMatches.albums.map((album) => (
                        <li key={album.id}>
                          <button type="button" onClick={() => navigate(`/album/${album.id}`)} className="stitch-list-row">
                            <Artwork src={album.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[4px]" />
                            <span className="min-w-0 flex-1">
                              <span className="stitch-title-md block truncate">{album.title}</span>
                              <span className="stitch-body-sm block truncate">
                                Album · {album.artist} · {album.trackCount} tracks
                              </span>
                            </span>
                            <SymbolIcon name="chevron_right" className="shrink-0 text-[20px] text-ink-2" />
                          </button>
                        </li>
                      ))}
                    {showOnline &&
                      onlineAlbums.map((album) => (
                        <li key={`${album.provider}:${album.id}`}>
                          <button
                            type="button"
                            onClick={() => onPickSearch(`${album.title} ${album.artist}`)}
                            className="stitch-list-row"
                          >
                            <Artwork src={album.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[4px]" />
                            <span className="min-w-0 flex-1">
                              <span className="stitch-title-md block truncate">{album.title}</span>
                              <span className="stitch-body-sm block truncate">Album · {album.artist}</span>
                            </span>
                            <SymbolIcon name="chevron_right" className="shrink-0 text-[20px] text-ink-2" />
                          </button>
                        </li>
                      ))}
                  </ul>
                </section>
              )}

              {showArtists && artistCount > 0 && (
                <section aria-labelledby="artists-heading" className="flex flex-col gap-2">
                  <h2 id="artists-heading" className="stitch-overline">
                    Artists
                  </h2>
                  <ul className="flex flex-col gap-1">
                    {showLocal &&
                      localMatches.artists.map((artist) => (
                        <li key={artist.id}>
                          <button type="button" onClick={() => navigate(`/artist/${encodeURIComponent(artist.id)}`)} className="stitch-list-row">
                            <Artwork src={artist.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-full" />
                            <span className="min-w-0 flex-1">
                              <span className="stitch-title-md block truncate">{artist.name}</span>
                              <span className="stitch-body-sm block truncate">
                                Artist · {artist.trackCount} {artist.trackCount === 1 ? "track" : "tracks"}
                              </span>
                            </span>
                            <SymbolIcon name="chevron_right" className="shrink-0 text-[20px] text-ink-2" />
                          </button>
                        </li>
                      ))}
                    {showOnline &&
                      onlineArtists.map((artist) => (
                        <li key={`${artist.provider}:${artist.id}`}>
                          <button
                            type="button"
                            onClick={() => navigate(`/online-artist/${encodeURIComponent(artist.name)}`, { state: { imageUrl: artist.imageUrl } })}
                            className="stitch-list-row"
                          >
                            <Artwork src={artist.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-full" />
                            <span className="min-w-0 flex-1">
                              <span className="stitch-title-md block truncate">{artist.name}</span>
                              <span className="stitch-body-sm block truncate">Artist · {onlineProviderName(artist.provider)}</span>
                            </span>
                            <SymbolIcon name="chevron_right" className="shrink-0 text-[20px] text-ink-2" />
                          </button>
                        </li>
                      ))}
                  </ul>
                </section>
              )}

              {showPlaylists && playlistCount > 0 && (
                <section aria-labelledby="playlists-heading" className="flex flex-col gap-2">
                  <h2 id="playlists-heading" className="stitch-overline">
                    Playlists
                  </h2>
                  <ul className="flex flex-col gap-1">
                    {localMatches.playlists.map((playlist) => (
                      <li key={playlist.id}>
                        <button type="button" onClick={() => navigate(`/playlist/${playlist.id}`)} className="stitch-list-row">
                          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[4px] bg-panel-2 text-accent">
                            <SymbolIcon name="queue_music" className="text-[22px]" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="stitch-title-md block truncate">{playlist.name}</span>
                            <span className="stitch-body-sm block truncate">
                              Playlist · {playlist.trackIds.length + playlist.importedCount} tracks
                            </span>
                          </span>
                          <SymbolIcon name="chevron_right" className="shrink-0 text-[20px] text-ink-2" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}
    </MobileScreen>
  );
}

function IdleSearch({
  recentSearches,
  onClearRecent,
  onPick,
  navigate,
  hasProviders,
}: {
  recentSearches: SearchHistoryEntry[];
  onClearRecent: () => void;
  onPick: (text: string) => void;
  navigate: ReturnType<typeof useNavigate>;
  hasProviders: boolean;
}) {
  const suggestions = ["Ambient piano", "Late night focus", "Lossless", "Acoustic", "Lo-fi beats"];
  return (
    <>
      {recentSearches.length > 0 && (
        <section aria-labelledby="recent-searches" className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 id="recent-searches" className="stitch-headline-md">
              Recent Searches
            </h2>
            <button type="button" onClick={onClearRecent} className="stitch-label-md text-ink-2">
              Clear all
            </button>
          </div>
          <ul className="flex flex-col gap-1">
            {recentSearches.slice(0, 6).map((entry) => (
              <li key={entry.query}>
                <button type="button" onClick={() => onPick(entry.query)} className="stitch-list-row">
                  <SymbolIcon name="history" className="text-[20px] text-ink-2" />
                  <span className="stitch-body-md min-w-0 flex-1 truncate text-left">{entry.query}</span>
                  <SymbolIcon name="north_west" className="text-[18px] text-ink-2" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="suggested-searches" className="flex flex-col gap-2.5">
        <h2 id="suggested-searches" className="stitch-headline-md">
          Suggested Searches
        </h2>
        <div className="flex flex-wrap gap-2">
          {suggestions.map((text) => (
            <button key={text} type="button" onClick={() => onPick(text)} className="stitch-pill px-4">
              <SymbolIcon name="search" className="text-[16px] text-accent" />
              {text}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="browse-categories" className="flex flex-col gap-3">
        <h2 id="browse-categories" className="stitch-headline-md">
          Browse Categories
        </h2>
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" onClick={() => navigate("/library")} className="stitch-card flex items-center justify-between gap-2 p-3.5 text-left">
            <span className="flex flex-col">
              <span className="stitch-title-md">Local Files</span>
              <span className="stitch-body-sm">FLAC &amp; more</span>
            </span>
            <SymbolIcon name="folder" className="text-[22px] text-accent" />
          </button>
          <button type="button" onClick={() => navigate("/albums")} className="stitch-card flex items-center justify-between gap-2 p-3.5 text-left">
            <span className="flex flex-col">
              <span className="stitch-title-md">Albums</span>
              <span className="stitch-body-sm">Your records</span>
            </span>
            <SymbolIcon name="album" className="text-[22px] text-ink-2" />
          </button>
          <button type="button" onClick={() => navigate("/artists")} className="stitch-card flex items-center justify-between gap-2 p-3.5 text-left">
            <span className="flex flex-col">
              <span className="stitch-title-md">Artists</span>
              <span className="stitch-body-sm">Everyone</span>
            </span>
            <SymbolIcon name="person" className="text-[22px] text-ink-2" />
          </button>
          <button type="button" onClick={() => navigate(hasProviders ? "/playlists" : "/settings")} className="stitch-card flex items-center justify-between gap-2 p-3.5 text-left">
            <span className="flex flex-col">
              <span className="stitch-title-md">{hasProviders ? "Playlists" : "Streaming"}</span>
              <span className="stitch-body-sm">{hasProviders ? "Saved collections" : "Connect a provider"}</span>
            </span>
            <SymbolIcon name={hasProviders ? "queue_music" : "podcasts"} className="text-[22px] text-ink-2" />
          </button>
        </div>
      </section>
    </>
  );
}

function TopResult({
  onlineArtist,
  localArtist,
  track,
}: {
  onlineArtist: { name: string; imageUrl: string | null } | null;
  localArtist: ArtistSummary | null;
  track: LibraryTrack | null;
}) {
  const navigate = useNavigate();
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);
  const name = onlineArtist?.name ?? localArtist?.name ?? track?.artist ?? "";
  const imageUrl = onlineArtist?.imageUrl ?? localArtist?.imageUrl ?? track?.artworkUrl ?? null;
  const subtitle = onlineArtist ? "Artist · YouTube Music" : localArtist ? `Artist · ${localArtist.trackCount} tracks in your library` : "";
  const open = () => {
    if (onlineArtist) navigate(`/online-artist/${encodeURIComponent(onlineArtist.name)}`, { state: { imageUrl: onlineArtist.imageUrl } });
    else if (localArtist) navigate(`/artist/${encodeURIComponent(localArtist.id)}`);
    else if (track && !pending) void playRefs([{ kind: "local", trackId: track.id }]);
  };
  return (
    <section aria-labelledby="top-result" className="flex flex-col gap-2">
      <h2 id="top-result" className="stitch-overline">
        Top Result
      </h2>
      <div className="stitch-card flex items-center gap-3.5 p-3.5">
        <Artwork src={imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-full" />
        <button type="button" onClick={open} className="min-w-0 flex-1 text-left">
          <span className="stitch-title-lg block truncate">{name}</span>
          <span className="stitch-body-sm block truncate">{subtitle}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (track && !pending) void playRefs([{ kind: "local", trackId: track.id }]);
            else open();
          }}
          aria-label={`Open ${name}`}
          className="stitch-icon-btn stitch-icon-btn--accent shrink-0"
        >
          <SymbolIcon name={track ? "play_arrow" : "chevron_right"} filled={Boolean(track)} className="text-[20px]" />
        </button>
      </div>
    </section>
  );
}

function LocalSongRow({ track, context, contextIndex }: { track: LibraryTrack; context: PlayRef[]; contextIndex: number }) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const playNext = useLibraryStore((state) => state.playNext);
  const liked = useLibraryStore((state) => state.likedTrackIds.includes(track.id));
  const toggleLike = useLibraryStore((state) => state.toggleLike);
  const pushToast = useToastStore((state) => state.push);

  const items: MenuItem[] = [
    { id: "play", label: "Play", onSelect: () => void playRefs(context, contextIndex) },
    { id: "next", label: "Play next", onSelect: () => void playNext(track.id).then(() => pushToast("Playing next")) },
    { id: "queue", label: "Add to queue", onSelect: () => void addToQueue(track.id).then(() => pushToast("Added to queue")) },
    { id: "like", label: liked ? "Unlike" : "Like", separatorBefore: true, onSelect: () => void toggleLike(track.id) },
  ];

  return (
    <div className="stitch-list-row">
      <button
        type="button"
        disabled={pending}
        onClick={() => void playRefs(context, contextIndex)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <Artwork src={track.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[4px]" />
        <span className="min-w-0 flex-1">
          <span className="stitch-title-md block truncate">{track.title}</span>
          <span className="stitch-body-sm block truncate">
            {track.artist} · Local
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Add ${track.title} to queue`}
        onClick={() => void addToQueue(track.id).then(() => pushToast("Added to queue"))}
        className="grid h-9 w-9 shrink-0 place-items-center text-ink-2"
      >
        <SymbolIcon name="playlist_add" className="text-[19px]" />
      </button>
      <DropdownMenu
        align="end"
        items={items}
        trigger={(props) => (
          <button {...props} type="button" aria-label={`More options for ${track.title}`} className="grid h-9 w-9 shrink-0 place-items-center text-ink-2">
            <SymbolIcon name="more_vert" className="text-[19px]" />
          </button>
        )}
      />
    </div>
  );
}

function OnlineSongRow({
  track,
  providerName,
  context,
  contextIndex,
}: {
  track: ProviderTrack;
  providerName: string;
  context: PlayRef[];
  contextIndex: number;
}) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const playNext = useLibraryStore((state) => state.playNext);
  const toggleOnline = useOnlineLikesStore((state) => state.toggle);
  const liked = useOnlineLikesStore((state) => state.tracks.some((entry) => entry.provider === track.provider && entry.id === track.id));
  const pushToast = useToastStore((state) => state.push);
  const [busy, setBusy] = useState(false);

  const ensureLocal = async () => {
    setBusy(true);
    try {
      return await providers.downloadTrack(track);
    } finally {
      setBusy(false);
    }
  };

  const queue = async () => {
    try {
      const local = await ensureLocal();
      await addToQueue(local.id);
      pushToast("Added to queue");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not queue that track.");
    }
  };

  const nextUp = async () => {
    try {
      const local = await ensureLocal();
      await playNext(local.id);
      pushToast("Playing next");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not queue that track.");
    }
  };

  const items: MenuItem[] = [
    { id: "play", label: "Play", onSelect: () => void playRefs(context, contextIndex) },
    { id: "next", label: "Play next", disabled: busy, onSelect: () => void nextUp() },
    { id: "queue", label: "Add to queue", disabled: busy, onSelect: () => void queue() },
    {
      id: "like",
      label: liked ? "Remove from Liked Songs" : "Add to Liked Songs",
      separatorBefore: true,
      onSelect: () => {
        const now = toggleOnline(track);
        pushToast(now ? "Added to Liked Songs" : "Removed from Liked Songs");
      },
    },
    ...(track.externalUrl
      ? [{ id: "open", label: `Open in ${providerName}`, href: track.externalUrl, separatorBefore: true }]
      : []),
  ];

  return (
    <div className="stitch-list-row">
      <button
        type="button"
        disabled={pending}
        onClick={() => void playRefs(context, contextIndex)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <Artwork src={track.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[4px]" />
        <span className="min-w-0 flex-1">
          <span className="stitch-title-md block truncate">{track.title}</span>
          <span className="stitch-body-sm block truncate">
            {track.artist} · {providerName}
            {track.durationMs > 0 ? ` · ${formatDuration(track.durationMs)}` : ""}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Add ${track.title} to queue`}
        disabled={busy}
        onClick={() => void queue()}
        className="grid h-9 w-9 shrink-0 place-items-center text-ink-2 disabled:opacity-40"
      >
        <SymbolIcon name={busy ? "hourglass" : "playlist_add"} className="text-[19px]" />
      </button>
      <DropdownMenu
        align="end"
        items={items}
        trigger={(props) => (
          <button {...props} type="button" aria-label={`More options for ${track.title}`} className="grid h-9 w-9 shrink-0 place-items-center text-ink-2">
            <SymbolIcon name="more_vert" className="text-[19px]" />
          </button>
        )}
      />
    </div>
  );
}
