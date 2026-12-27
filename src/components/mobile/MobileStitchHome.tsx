import { useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { historyService } from "@/services/history";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { useFavoriteArtistsStore } from "@/stores/favoriteArtistsStore";
import { recommendService } from "@/services/recommend";
import { useToastStore } from "@/stores/toastStore";
import { PullToRefresh } from "@/components/mobile/PullToRefresh";
import type {
  ArtistSummary,
  LibraryTrack,
  PlayHistoryEntry,
  PlayStats,
  SongStat,
} from "@/types/library";
import type { PlayRef } from "@/types/models";
import type { RecommendedTrack, Shelf } from "@/types/recommend";
import {
  artistCreditMatches,
  becauseYouListen,
  quickPicks,
  topArtists,
} from "@/utils/home";
import {
  localToRecommended,
  shuffled,
  trackKey,
  type HeroPool,
} from "@/utils/discovery";
import { parsePlayRef, providerToRecommended, summaryToProviderTrack } from "@/utils/online";

interface DiscoveryPoolView {
  shelves: Shelf[];
  fresh: RecommendedTrack[];
  hidden: string[];
  loading: boolean;
  hero: HeroPool | null;
  error: string | null;
}

interface MobileStitchHomeProps {
  userName: string | null;
  subtitle: string;
  tracks: readonly LibraryTrack[];
  played: readonly PlayHistoryEntry[];
  recent: readonly RecommendedTrack[];
  pool: DiscoveryPoolView;
  albums: readonly { id: string; artworkUrl: string | null }[];
  artists: readonly ArtistSummary[];
}

interface TrackPresentation {
  title: string;
  artist: string;
  artworkUrl: string | null;
  durationMs: number;
  plays?: number;
  ref: PlayRef;
}

/** A most-played song as a playable recommendation (local or online). */
function statToRecommended(song: SongStat): RecommendedTrack | null {
  const ref: PlayRef | null = parsePlayRef(song.playRef) ?? (song.trackId ? { kind: "local", trackId: song.trackId } : null);
  if (!ref) return null;
  if (ref.kind === "provider") return { ...providerToRecommended(ref.track), artworkUrl: song.artworkUrl ?? ref.track.artworkUrl };
  return {
    id: ref.trackId,
    title: song.title,
    artist: song.artist,
    album: song.album || null,
    durationMs: 0,
    artworkUrl: song.artworkUrl,
    provider: "local",
    isLocal: true,
    reference: ref,
  };
}

const iconClass = "material-symbols-outlined select-none";

function SymbolIcon({
  name,
  className = "",
  filled = false,
}: {
  name: string;
  className?: string;
  filled?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`${iconClass} ${className}`}
      style={{ fontVariationSettings: `'FILL' ${filled ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24` }}
    >
      {name}
    </span>
  );
}

function SectionTitle({
  children,
  action,
}: {
  children: ReactNode;
  action?: { label: string; to?: string; onClick?: () => void };
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="stitch-headline-md min-w-0 truncate">{children}</h2>
      {action?.to ? (
        <Link to={action.to} className="stitch-section-action shrink-0">
          {action.label}
        </Link>
      ) : action?.onClick ? (
        <button type="button" onClick={action.onClick} className="stitch-section-action shrink-0">
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

function HorizontalRail({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 stitch-no-scrollbar">
      {children}
    </div>
  );
}

function durationLabel(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "—";
  const total = Math.floor(durationMs / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function QuickAccessTile({
  to,
  label,
  icon,
  artwork,
  wide = false,
}: {
  to: string;
  label: string;
  icon?: string;
  artwork?: { src: string | null; alt: string; round?: boolean };
  wide?: boolean;
}) {
  return (
    <Link
      to={to}
      className={`stitch-quick-tile ${wide ? "col-span-2 justify-between" : ""}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {artwork ? (
          <Artwork
            src={artwork.src}
            alt={artwork.alt}
            className={`h-10 w-10 shrink-0 ${artwork.round ? "rounded-full" : "rounded-[4px]"}`}
          />
        ) : (
          <span className="stitch-quick-icon">
            <SymbolIcon name={icon ?? "music_note"} className="text-[21px]" />
          </span>
        )}
        <span className="truncate">{label}</span>
      </div>
      {wide && <SymbolIcon name="chevron_right" className="pr-1 text-[19px] text-ink-3" />}
    </Link>
  );
}

function SongCard({
  track,
  onPlay,
}: {
  track: RecommendedTrack;
  onPlay: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPlay}
      className="stitch-song-card text-left"
      aria-label={`Play ${track.title} by ${track.artist}`}
    >
      <div className="relative block aspect-square w-36 overflow-hidden rounded-[8px]">
        <Artwork src={track.artworkUrl} alt={`${track.title} artwork`} className="h-full w-full" />
        <span className="stitch-card-play">
          <SymbolIcon name="play_arrow" filled className="text-[20px]" />
        </span>
      </div>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="stitch-song-title truncate">{track.title}</span>
        <span className="stitch-body-sm truncate">{track.artist}</span>
      </span>
    </button>
  );
}

function TrackListRow({
  track,
  onPlay,
  provider,
}: {
  track: RecommendedTrack;
  onPlay: () => void;
  provider?: string;
}) {
  return (
    <li>
      <button type="button" onClick={onPlay} className="stitch-track-row w-full text-left">
        <Artwork
          src={track.artworkUrl}
          alt={`${track.title} artwork`}
          className="h-12 w-12 shrink-0 rounded-[4px]"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate stitch-song-title">{track.title}</span>
          <span className="block truncate stitch-body-sm">
            {track.artist}{provider ? ` · ${provider}` : track.provider ? ` · ${track.provider}` : ""}
          </span>
        </span>
        <span className="stitch-mono-sm tabular-nums">{durationLabel(track.durationMs)}</span>
      </button>
    </li>
  );
}

export function MobileStitchHome({
  userName,
  subtitle,
  tracks,
  played,
  recent,
  pool,
  albums,
  artists,
}: MobileStitchHomeProps) {
  const likedTrackIds = useLibraryStore((state) => state.likedTrackIds);
  const playRefs = usePlayerStore((state) => state.playRefs);
  const currentTrack = usePlayerStore((state) => state.snapshot.track);
  const pending = usePlayerStore((state) => state.pending);
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const stats = useQuery<PlayStats>({
    queryKey: libraryKeys.playStats(),
    queryFn: () => historyService.stats(100),
  });

  const refreshAll = async () => {
    try {
      await recommendService.refresh(true);
      queryClient.invalidateQueries({ queryKey: ["recommend", "shelves"] });
      queryClient.invalidateQueries({ queryKey: ["yt-discover"] });
      queryClient.invalidateQueries({ queryKey: ["providers"] });
      queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
      queryClient.invalidateQueries({ queryKey: libraryKeys.history() });
      queryClient.invalidateQueries({ queryKey: libraryKeys.playStats() });
      pushToast("Refreshed");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not refresh");
    }
  };



  const topStat = stats.data?.songs?.[0] ?? null;
  const statSongs = stats.data?.songs;
  const localMostPlayed = useMemo(() => {
    let best: LibraryTrack | null = null;
    for (const track of tracks) {
      if (track.playCount > 0 && (!best || track.playCount > best.playCount)) best = track;
    }
    return best;
  }, [tracks]);
  const featured: TrackPresentation | null = useMemo(() => {
    if (topStat) {
      const local = topStat.trackId ? tracks.find((track) => track.id === topStat.trackId) : null;
      const ref = parsePlayRef(topStat.playRef) ?? (local ? { kind: "local" as const, trackId: local.id } : null);
      if (ref) {
        return {
          title: topStat.title,
          artist: topStat.artist,
          artworkUrl: topStat.artworkUrl ?? local?.artworkUrl ?? null,
          durationMs: local?.durationMs ?? 0,
          plays: topStat.plays,
          ref,
        };
      }
    }
    if (currentTrack) {
      return {
        title: currentTrack.title,
        artist: currentTrack.artist,
        artworkUrl: currentTrack.artworkUrl,
        durationMs: currentTrack.durationMs,
        ref: currentTrack.isLocal
          ? { kind: "local", trackId: currentTrack.id }
          : { kind: "provider", track: summaryToProviderTrack(currentTrack) },
      };
    }
    if (localMostPlayed) {
      return {
        title: localMostPlayed.title,
        artist: localMostPlayed.artist,
        artworkUrl: localMostPlayed.artworkUrl,
        durationMs: localMostPlayed.durationMs,
        plays: localMostPlayed.playCount,
        ref: { kind: "local", trackId: localMostPlayed.id },
      };
    }
    // A recent online listen is a valid feature before it is counted in all-time stats.
    const fallback = recent[0] ?? pool.hero?.tracks[0] ?? pool.shelves.flatMap((shelf) => shelf.tracks)[0];
    return fallback
      ? {
          title: fallback.title,
          artist: fallback.artist,
          artworkUrl: fallback.artworkUrl,
          durationMs: fallback.durationMs,
          ref: fallback.reference,
        }
      : null;
  }, [topStat, tracks, localMostPlayed, currentTrack, recent, pool.hero, pool.shelves]);

  const quickPickTracks = useMemo(() => {
    const serverShelf = pool.shelves.find((shelf) => shelf.kind === "quick-picks" && shelf.tracks.length > 0)
      ?? pool.shelves.find((shelf) => shelf.tracks.length > 0);
    if (serverShelf?.tracks.length) {
      return serverShelf.tracks.filter((track) => !pool.hidden.includes(track.id)
        && !pool.hidden.includes(`${track.provider}:${track.id}`)).slice(0, 8);
    }
    const excluded = new Set(recent.filter((track) => track.isLocal).map((track) => track.id));
    return quickPicks(tracks, played, excluded, 8).map(localToRecommended);
  }, [pool.shelves, pool.hidden, tracks, played, recent]);

  const hasListeningData =
    Boolean(currentTrack) || played.length > 0 || (stats.data?.totalPlays ?? 0) > 0 || localMostPlayed !== null;

  // The artist heard most, from all-time stats first, then history, then the local library.
  const heardArtist = useMemo(() => {
    const fromStats = stats.data?.artists?.[0]?.artist?.trim();
    if (fromStats) return fromStats;
    const counts = new Map<string, number>();
    for (const entry of played) {
      const name = entry.artist.trim();
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const fromHistory = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    return fromHistory ?? topArtists(tracks, played, 1)[0]?.artist ?? null;
  }, [stats.data, played, tracks]);

  const playedSongs = useMemo(() => (statSongs ?? []).map(statToRecommended).filter((track): track is RecommendedTrack => track !== null), [statSongs]);

  const becauseShelf = hasListeningData ? pool.shelves.find((shelf) => shelf.kind === "because" && shelf.tracks.length > 0) : undefined;
  const localBecause = useMemo(() => hasListeningData ? becauseYouListen(tracks, played, 8) : null, [tracks, played, hasListeningData]);
  const becauseArtist = hasListeningData
    ? becauseShelf?.subtitle?.trim() || localBecause?.artist || heardArtist
    : null;
  const becauseTracks = useMemo(() => {
    if (!hasListeningData || !becauseArtist) return [];
    const matchesArtist = (track: RecommendedTrack) => artistCreditMatches(track.artist, becauseArtist);

    // Be defensive at the presentation layer too: never put a neighbouring
    // artist in a shelf whose heading names a single artist.
    if (becauseShelf) {
      const artistTracks = becauseShelf.tracks.filter(matchesArtist);
      if (artistTracks.length) return artistTracks.slice(0, 6);
    }
    if (localBecause?.tracks.length) {
      const artistTracks = localBecause.tracks
        .map(localToRecommended)
        .filter(matchesArtist);
      if (artistTracks.length) return artistTracks.slice(0, 6);
    }

    // A single online listen can still supply its own row while the artist
    // catalogue loads, but results from other artists are never mixed in.
    const seen = new Set<string>();
    return [...pool.shelves.flatMap((shelf) => shelf.tracks), ...pool.fresh, ...playedSongs, ...recent]
      .filter((track) => {
        const key = `${track.provider}:${track.id}`;
        if (seen.has(key) || !matchesArtist(track)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);
  }, [hasListeningData, becauseArtist, becauseShelf, localBecause, pool.shelves, pool.fresh, playedSongs, recent]);

  const heardKeys = useMemo(
    () => new Set([
      ...played.map((entry) => trackKey(entry.title, entry.artist)),
      ...(currentTrack ? [trackKey(currentTrack.title, currentTrack.artist)] : []),
    ]),
    [played, currentTrack],
  );
  const freshTracks = useMemo(() => {
    const online = pool.fresh.filter((track) => !heardKeys.has(trackKey(track.title, track.artist))).slice(0, 6);
    if (online.length > 0) return online;
    const heardIds = new Set(played.flatMap((entry) => entry.trackId ? [entry.trackId] : []));
    return tracks
      .filter((track) => !heardIds.has(track.id) && !track.lastPlayedAt && track.playCount === 0)
      .slice(0, 6)
      .map(localToRecommended);
  }, [pool.fresh, heardKeys, played, tracks]);

  const artistArtIndex = useMemo(() => {
    const index = new Map<string, string>();
    const put = (artist: string, artworkUrl: string | null | undefined) => {
      const key = artist.toLowerCase();
      if (artworkUrl && !index.has(key)) index.set(key, artworkUrl);
    };
    for (const song of statSongs ?? []) put(song.artist, song.artworkUrl);
    for (const entry of played) put(entry.artist, entry.artworkUrl);
    for (const track of tracks) put(track.artist, track.artworkUrl);
    return index;
  }, [statSongs, played, tracks]);
  const artistArt = (name: string | null): string | null =>
    name ? artistArtIndex.get(name.toLowerCase()) ?? null : null;
  const spotlight = useMemo(() => {
    const lower = heardArtist?.toLowerCase();
    return (lower ? artists.find((artist) => artist.name.toLowerCase() === lower) : null) ?? artists[0] ?? null;
  }, [artists, heardArtist]);
  const spotlightName = spotlight?.name ?? heardArtist;
  const spotlightArt = spotlight?.imageUrl ?? artistArt(spotlightName);
  const spotlightTopSong = useMemo(() => {
    const lower = spotlightName?.toLowerCase();
    return playedSongs.find((track) => track.artist.toLowerCase() === lower) ?? playedSongs[0] ?? null;
  }, [playedSongs, spotlightName]);
  const onlineLikes = useOnlineLikesStore((state) => state.tracks);
  const favorites = useMemo(() => {
    const liked = new Set(likedTrackIds);
    const local = tracks
      .filter((track) => liked.has(track.id))
      .map((track) => ({ track, at: track.lastPlayedAt ? Date.parse(track.lastPlayedAt) || 0 : 0 }))
      .sort((a, b) => a.at - b.at || a.track.title.localeCompare(b.track.title))
      .map(({ track }) => localToRecommended(track));
    const online = onlineLikes.map(providerToRecommended);
    const likedList = [...local, ...online];
    if (likedList.length > 0) return { items: likedList.slice(0, 5), liked: true };
    // Nothing liked yet: revisit what you play most (works after a single listen).
    return { items: playedSongs.slice(0, 5), liked: false };
  }, [tracks, likedTrackIds, onlineLikes, playedSongs]);

  const play = (ref: PlayRef) => {
    if (!pending) void playRefs([ref]);
  };
  const playList = (items: readonly RecommendedTrack[], shuffle = false) => {
    if (pending || items.length === 0) return;
    const refs = items.map((item) => item.reference);
    void playRefs(shuffle ? shuffled(refs) : refs);
  };

  const anyArt = useMemo(() => {
    const trackArt = tracks.find((track) => track.artworkUrl)?.artworkUrl;
    if (trackArt) return trackArt;
    const statArt = statSongs?.find((song) => song.artworkUrl)?.artworkUrl;
    if (statArt) return statArt;
    const playedArt = played.find((entry) => entry.artworkUrl)?.artworkUrl;
    if (playedArt) return playedArt;
    const recentArt = recent.find((track) => track.artworkUrl)?.artworkUrl;
    if (recentArt) return recentArt;
    for (const shelf of pool.shelves) {
      const shelfArt = shelf.tracks.find((track) => track.artworkUrl)?.artworkUrl;
      if (shelfArt) return shelfArt;
    }
    return null;
  }, [tracks, statSongs, played, recent, pool.shelves]);
  const firstLibraryArt = anyArt;
  const firstAlbumArt = useMemo(() => {
    const albumArt = albums.find((album) => album.artworkUrl)?.artworkUrl;
    if (albumArt) return albumArt;
    for (const shelf of pool.shelves) {
      const shelfArt = shelf.albums.find((album) => album.artworkUrl)?.artworkUrl;
      if (shelfArt) return shelfArt;
    }
    return anyArt;
  }, [albums, pool.shelves, anyArt]);
  // The Artists tile shows the artist you favourited most recently.
  const favoriteArtists = useFavoriteArtistsStore((state) => state.artists);
  const latestFavoriteArt = useMemo(() => {
    let best: { url: string; at: number } | null = null;
    for (const artist of favoriteArtists) {
      if (!artist.imageUrl) continue;
      const at = Date.parse(artist.addedAt) || 0;
      if (!best || at > best.at) best = { url: artist.imageUrl, at };
    }
    return best?.url ?? null;
  }, [favoriteArtists]);
  const firstArtistArt = useMemo(
    () => latestFavoriteArt ?? artists.find((artist) => artist.imageUrl)?.imageUrl ?? spotlightArt ?? anyArt,
    [latestFavoriteArt, artists, spotlightArt, anyArt],
  );
  const greeting = hasListeningData ? (userName ? `Good evening, ${userName}` : "Good evening") : "Welcome";

  return (
    <div className="stitch-mobile-home">
      <header className="stitch-home-header">
        <div className="flex min-w-0 flex-col">
          <span className="stitch-brand">VEYRA</span>
          <span className="stitch-header-greeting">{greeting}</span>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/search" aria-label="Open search" className="stitch-header-icon">
            <SymbolIcon name="search" className="text-[22px]" />
          </Link>
          <Link to="/settings" aria-label="Profile and settings" className="stitch-header-icon">
            <SymbolIcon name="tune" className="text-[22px]" />
          </Link>
        </div>
      </header>

      <PullToRefresh onRefresh={refreshAll}>
        <main className="flex flex-col gap-7 px-4 pb-2 pt-2">
        {pool.error && pool.shelves.length === 0 && (
          <div role="alert" className="rounded-2xl border border-line bg-raised px-4 py-3">
            <p className="stitch-song-title">YouTube Music recommendations could not load</p>
            <p className="mt-1 break-words stitch-body-sm">{pool.error}</p>
            <button
              type="button"
              onClick={() => void queryClient.invalidateQueries({ queryKey: ["yt-discover"] })}
              className="mt-3 text-sm font-semibold text-accent"
            >
              Try again
            </button>
          </div>
        )}
        {hasListeningData ? (
          <section aria-labelledby="stitch-made-for-you" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h1 id="stitch-made-for-you" className="stitch-headline-lg">Made for You</h1>
              <span className="stitch-eyebrow shrink-0">{featured?.plays ? "Your Most Played" : "Picked for You"}</span>
            </div>
            {featured ? (
              <article className="stitch-feature-card">
                <button
                  type="button"
                  onClick={() => play(featured.ref)}
                  className="block aspect-square w-full overflow-hidden rounded-[8px] text-left"
                  aria-label={`Play ${featured.title} by ${featured.artist}`}
                >
                  <Artwork src={featured.artworkUrl} alt={`${featured.title} artwork`} className="h-full w-full" priority />
                </button>
                <div className="flex flex-col gap-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <h2 className="stitch-feature-title">{featured.title}</h2>
                    <p className="stitch-body-md truncate">{featured.artist}{featured.plays ? ` · ${featured.plays.toLocaleString()} plays` : ""}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => play(featured.ref)} className="stitch-primary-button" disabled={pending}>
                      <SymbolIcon name="play_arrow" filled className="text-[20px]" />
                      Play
                    </button>
                    <button
                      type="button"
                      onClick={() => playList(quickPickTracks.length ? quickPickTracks : recent, true)}
                      aria-label="Shuffle recommendations"
                      className="stitch-secondary-icon"
                      disabled={pending || (quickPickTracks.length === 0 && recent.length === 0)}
                    >
                      <SymbolIcon name="shuffle" className="text-[21px]" />
                    </button>
                  </div>
                </div>
              </article>
            ) : (
              <div className="stitch-empty-note">Play a few songs and Veyra will build your personal listening pick here.</div>
            )}
            <p className="sr-only">{subtitle}</p>
          </section>
  
  
        ) : (
          <section aria-labelledby="stitch-welcome-title" className="flex flex-col gap-3">
            <div className="relative overflow-hidden rounded-[18px] border border-line bg-raised p-5">
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/[0.07] via-transparent to-transparent" aria-hidden />
              <div className="relative flex flex-col gap-3">
                <span className="stitch-eyebrow">Welcome to Veyra</span>
                <h1 id="stitch-welcome-title" className="stitch-headline-lg">Your listening space is ready</h1>
                <p className="stitch-body-sm max-w-[38ch]">
                  Find music, scan folders on this device, or import a playlist. As you listen, Veyra will build a home around your taste.
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Link to="/search" className="stitch-primary-button">
                    <SymbolIcon name="search" className="text-[18px]" />
                    Find music
                  </Link>
                  <Link to="/import" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-line px-4 text-[13px] font-semibold text-ink">
                    <SymbolIcon name="playlist_add" className="text-[18px]" />
                    Import music
                  </Link>
                </div>
              </div>
            </div>
          </section>
        )}

        <section aria-label="Quick access" className="grid grid-cols-2 gap-2">
          <h2 className="stitch-headline-md col-span-2">Quick Access</h2>
          <QuickAccessTile to="/stats" label="Most Played" icon="trending_up" />
          <QuickAccessTile to="/liked" label="Liked Songs" icon="favorite" />
          <QuickAccessTile to="/library" label="Library" artwork={{ src: firstLibraryArt, alt: "Your library" }} />
          <QuickAccessTile to="/albums" label="Albums" artwork={{ src: firstAlbumArt, alt: "Your albums" }} />
          <QuickAccessTile to="/artists" label="Artists" artwork={{ src: firstArtistArt, alt: "Artists", round: true }} wide />
          <QuickAccessTile to="/recent" label="Recent" icon="history" />
          <QuickAccessTile to="/import" label="Import music" icon="file_download" />
        </section>

        <section aria-labelledby="stitch-quick-picks">
          <SectionTitle action={quickPickTracks.length ? { label: "Play all", onClick: () => playList(quickPickTracks) } : undefined}>
            <span id="stitch-quick-picks">Quick Picks</span>
          </SectionTitle>
          {quickPickTracks.length ? (
            <HorizontalRail>
              {quickPickTracks.map((track) => (
                <SongCard key={`${track.provider}:${track.id}`} track={track} onPlay={() => play(track.reference)} />
              ))}
            </HorizontalRail>
          ) : (
            <p className="stitch-empty-note">Your personalized quick picks will appear here as Veyra learns what you enjoy.</p>
          )}
        </section>

        <section aria-labelledby="stitch-because">
          <div className="mb-3 flex items-center gap-3">
            <Artwork
              src={artistArt(becauseArtist) ?? spotlightArt ?? becauseTracks[0]?.artworkUrl ?? null}
              alt={becauseArtist ?? "Listening inspiration"}
              className="h-10 w-10 shrink-0 rounded-full"
            />
            <div className="flex min-w-0 flex-col">
              <span className="stitch-eyebrow">Because You Listened To</span>
              <h2 id="stitch-because" className="stitch-headline-md truncate">{becauseArtist ?? "Your listening"}</h2>
            </div>
          </div>
          {becauseTracks.length ? (
            <ul className="flex flex-col gap-1">
              {becauseTracks.map((track) => (
                <TrackListRow key={`${track.provider}:${track.id}`} track={track} onPlay={() => play(track.reference)} />
              ))}
            </ul>
          ) : (
            <p className="stitch-empty-note">Listen to a few artists and we'll build a shelf around your taste.</p>
          )}
        </section>

        <section aria-labelledby="stitch-fresh-finds">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="stitch-fresh-finds" className="stitch-headline-md">Fresh Finds</h2>
            <span className="stitch-body-sm shrink-0">New to you</span>
          </div>
          {freshTracks.length ? (
            <HorizontalRail>
              {freshTracks.map((track) => (
                <button
                  key={`${track.provider}:${track.id}`}
                  type="button"
                  onClick={() => play(track.reference)}
                  className="stitch-fresh-card text-left"
                >
                  <Artwork src={track.artworkUrl} alt={`${track.title} artwork`} className="h-16 w-16 shrink-0 rounded-[4px]" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="stitch-fresh-provider">{track.provider.toUpperCase()} · NEW</span>
                    <span className="stitch-song-title truncate">{track.title}</span>
                    <span className="stitch-body-sm truncate">{track.artist}</span>
                  </span>
                </button>
              ))}
            </HorizontalRail>
          ) : (
            <p className="stitch-empty-note">New-to-you recommendations will appear here when a provider has fresh music to suggest.</p>
          )}
        </section>

        <section aria-labelledby="stitch-jump-back">
          <SectionTitle><span id="stitch-jump-back">Jump Back In</span></SectionTitle>
          {recent.length ? (
            <HorizontalRail>
              {recent.slice(0, 8).map((track) => (
                <button
                  key={`${track.provider}:${track.id}`}
                  type="button"
                  onClick={() => play(track.reference)}
                  className="stitch-recent-card text-left"
                >
                  <Artwork src={track.artworkUrl} alt={`${track.title} artwork`} className="h-28 w-28 rounded-[8px]" />
                  <span className="stitch-song-title block w-28 truncate">{track.title}</span>
                </button>
              ))}
            </HorizontalRail>
          ) : (
            <p className="stitch-empty-note">Recently played songs and albums will show up here.</p>
          )}
        </section>

        <section aria-labelledby="stitch-artist-spotlight">
          <SectionTitle><span id="stitch-artist-spotlight">Artist Spotlight</span></SectionTitle>
          {spotlightName ? (
            spotlight ? (
              <Link to={`/artist/${encodeURIComponent(spotlight.id)}`} className="stitch-spotlight-card">
                <Artwork src={spotlightArt} alt={`${spotlight.name} portrait`} className="h-20 w-20 shrink-0 rounded-full" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="stitch-fresh-provider">{hasListeningData ? "Based on your listening" : "In your library"}</span>
                  <span className="stitch-spotlight-name truncate">{spotlight.name}</span>
                  <span className="stitch-body-sm truncate">{spotlight.genres.slice(0, 2).join(" · ") || `${spotlight.trackCount} tracks in your library`}</span>
                </span>
              </Link>
            ) : (
              <button
                type="button"
                className="stitch-spotlight-card w-full text-left"
                disabled={pending || !spotlightTopSong}
                onClick={() => spotlightTopSong && play(spotlightTopSong.reference)}
              >
                <Artwork src={spotlightArt} alt={`${spotlightName} portrait`} className="h-20 w-20 shrink-0 rounded-full" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="stitch-fresh-provider">Based on your listening</span>
                  <span className="stitch-spotlight-name truncate">{spotlightName}</span>
                  <span className="stitch-body-sm truncate">{spotlightTopSong ? `Play ${spotlightTopSong.title}` : "Your top artist"}</span>
                </span>
              </button>
            )
          ) : (
            <p className="stitch-empty-note">Your most-listened artists will be featured here.</p>
          )}
        </section>

        <section aria-labelledby="stitch-favorites">
          <SectionTitle>
            <span id="stitch-favorites">Favorites to Revisit</span>
          </SectionTitle>
          {favorites.items.length ? (
            <ul className="stitch-favorites-list">
              {favorites.items.map((track) => (
                <li key={`${track.provider}:${track.id}`}>
                  <button type="button" onClick={() => play(track.reference)} className="stitch-favorite-row">
                    <Artwork src={track.artworkUrl} alt={`${track.title} artwork`} className="h-11 w-11 shrink-0 rounded-[4px]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate stitch-song-title">{track.title}</span>
                      <span className="block truncate stitch-body-sm">{track.artist}{track.isLocal ? " · In your library" : ""}</span>
                    </span>
                    <SymbolIcon name={favorites.liked ? "favorite" : "replay"} filled={favorites.liked} className="text-[20px] text-accent" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="stitch-empty-note">Songs you like or play often will show up here so you can revisit them.</p>
          )}
        </section>
      </main>
      </PullToRefresh>
    </div>
  );
}
