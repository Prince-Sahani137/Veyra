import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Disc3,
  Flame,
  Heart,
  Library,
  Music2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { MobileStitchHome } from "@/components/mobile/MobileStitchHome";
import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { HeroPanel } from "@/components/home/HeroPanel";
import { AlbumTile, LibraryArtistTile, TrackCard, TrackRow } from "@/components/home/HomeCards";
import { HomeSection, Rail } from "@/components/home/HomeSection";
import { useDiscoveryPool } from "@/hooks/useDiscoveryPool";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { useRadio } from "@/hooks/useRadio";
import { useUserName } from "@/hooks/useUserName";
import { historyService } from "@/services/history";
import { libraryService } from "@/services/library";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { usePlayerStore } from "@/stores/playerStore";
import type { PlayHistoryEntry } from "@/types/library";
import type { RecommendedTrack } from "@/types/recommend";
import {
  localToRecommended,
  neverPlayed,
  refsOf,
  trackKey,
  type HeroPool,
} from "@/utils/discovery";
import { homeGreeting, shortDate } from "@/utils/format";
import {
  becauseYouListen,
  madeForYou,
  quickPicks as chooseQuickPicks,
  recommendAlbums,
  recommendArtists,
  topArtists,
} from "@/utils/home";
import { playedRecommended, providerToRecommended } from "@/utils/online";

const EMPTY_HISTORY: PlayHistoryEntry[] = [];

function QuickAccessTile({
  to,
  label,
  detail,
  icon: Icon,
  artworkUrl,
}: {
  to: string;
  label: string;
  detail: string;
  icon: LucideIcon;
  artworkUrl?: string | null;
}) {
  return (
    <Link
      to={to}
      className="quick-access-tile group flex min-w-0 items-center gap-3 rounded-[12px] border border-line bg-raised/80 px-3 py-3 transition-colors hover:border-line-strong hover:bg-panel"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[9px] bg-panel-2 text-accent">
        {artworkUrl ? <Artwork src={artworkUrl} alt="" className="h-full w-full" /> : <Icon size={17} strokeWidth={1.7} aria-hidden />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-semibold text-ink">{label}</span>
        <span className="mt-0.5 block truncate text-[11px] text-ink-3">{detail}</span>
      </span>
      <ArrowUpRight size={14} className="shrink-0 text-ink-3 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" aria-hidden />
    </Link>
  );
}

function FreshFindTile({
  track,
  refs,
  index,
}: {
  track: RecommendedTrack;
  refs: ReturnType<typeof refsOf>;
  index: number;
}) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);
  return (
    <button
      type="button"
      onClick={() => void playRefs(refs, index)}
      disabled={pending}
      aria-label={`Play ${track.title} by ${track.artist}`}
      className="fresh-find-tile group flex w-[220px] shrink-0 snap-start flex-col overflow-hidden rounded-[13px] border border-line bg-raised text-left transition-colors hover:border-line-strong hover:bg-panel disabled:opacity-50"
    >
      <span className="relative block aspect-[16/10] w-full overflow-hidden bg-panel-2">
        <Artwork src={track.artworkUrl} alt="" className="h-full w-full transition-transform duration-500 group-hover:scale-[1.035]" />
        <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-80" />
        <span className="absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-accent text-on-accent shadow-menu">
          <Music2 size={14} strokeWidth={1.8} aria-hidden />
        </span>
      </span>
      <span className="flex min-w-0 flex-col gap-1 px-3 py-2.5">
        <span className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-accent">
          {track.provider === "local" ? "In your library" : track.provider}
        </span>
        <span className="truncate text-[13px] font-semibold text-ink">{track.title}</span>
        <span className="truncate text-[11.5px] text-ink-3">{track.artist}</span>
      </span>
    </button>
  );
}

function ArtistSpotlight({
  artist,
}: {
  artist: {
    id: string;
    name: string;
    imageUrl: string | null;
    genres: string[];
    trackCount: number;
  };
}) {
  return (
    <Link
      to={`/artist/${encodeURIComponent(artist.id)}`}
      className="artist-spotlight group flex min-w-0 items-center gap-5 overflow-hidden rounded-[15px] border border-line bg-raised p-4 transition-colors hover:border-line-strong hover:bg-panel"
    >
      <Artwork
        src={artist.imageUrl}
        alt={`${artist.name} artist portrait`}
        className="h-[112px] w-[112px] shrink-0 rounded-[11px]"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-semibold uppercase tracking-[0.13em] text-accent">Artist spotlight</span>
        <span className="mt-1 block truncate text-[20px] font-semibold tracking-[-0.025em] text-ink">{artist.name}</span>
        <span className="mt-1 block truncate text-[12px] text-ink-2">
          {artist.genres.slice(0, 2).join(" · ") || `${artist.trackCount} tracks in your library`}
        </span>
        <span className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-semibold text-ink-3 transition-colors group-hover:text-accent">
          View artist <ArrowUpRight size={13} aria-hidden />
        </span>
      </span>
    </Link>
  );
}

export function HomePage() {
  const mobile = useMediaQuery("(max-width: 767px)");
  // Home only needs a recent sample for its shelves; full counts come from stats.
  const catalogue = useLocalCatalogue({ sort: "recent", pageSize: mobile ? 300 : 500 });
  const stats = useQuery({
    queryKey: libraryKeys.stats(),
    queryFn: () => libraryService.stats(),
  });
  const albums = useQuery({
    queryKey: [...libraryKeys.albums(), "home"],
    queryFn: () => libraryService.albums({ sort: "recent", limit: 24 }),
  });
  const artists = useQuery({
    queryKey: [...libraryKeys.artists(), "home"],
    queryFn: () => libraryService.artists({ sort: "recent", limit: 24 }),
  });
  const history = useQuery({
    queryKey: libraryKeys.history(),
    queryFn: () => historyService.played(),
    staleTime: 0,
  });

  const userName = useUserName();
  const tracks = catalogue.data;
  const played = history.data ?? EMPTY_HISTORY;
  const pool = useDiscoveryPool(tracks, played, !catalogue.isPending);
  const likedTrackIds = useLibraryStore((state) => state.likedTrackIds);
  const onlineLikes = useOnlineLikesStore((state) => state.tracks);

  const recent = useMemo(() => playedRecommended(played, 8, localToRecommended), [played]);
  const recentRefs = useMemo(() => (mobile ? [] : refsOf(recent)), [mobile, recent]);
  const topArtist = useMemo(
    () => (mobile ? null : topArtists(tracks, played, 1)[0]?.artist ?? null),
    [mobile, tracks, played],
  );

  const hero = useMemo<HeroPool | null>(() => {
    if (mobile) return null;
    if (pool.hero) return pool.hero;
    const local = madeForYou(tracks, played, 8).map(localToRecommended);
    return local.length >= 2 ? { tracks: local, online: false, label: "For you · Made for you" } : null;
  }, [mobile, pool.hero, tracks, played]);

  const quickPickTracks = useMemo(() => {
    if (mobile) return [];
    const excluded = new Set(
      played.map((entry) => entry.trackId).filter((id): id is string => typeof id === "string"),
    );
    const local = chooseQuickPicks(tracks, played, excluded, 6).map(localToRecommended);
    const onlineShelf = pool.shelves.find((shelf) => shelf.kind === "quick-picks")?.tracks ?? [];
    const remote = onlineShelf.length > 0 ? onlineShelf : pool.fresh.slice(0, 3);
    const seen = new Set<string>();
    return [...remote, ...local].filter((track) => {
      const key = trackKey(track.title, track.artist);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 6);
  }, [mobile, tracks, played, pool.shelves, pool.fresh]);
  const quickPickRefs = useMemo(
    () => (mobile ? [] : refsOf(quickPickTracks)),
    [mobile, quickPickTracks],
  );

  const fresh = useMemo(() => {
    if (mobile) return [];
    const online = pool.fresh.slice(0, 6);
    return online.length > 0 ? online : neverPlayed(tracks, 6).map(localToRecommended);
  }, [mobile, pool.fresh, tracks]);
  const freshRefs = useMemo(() => (mobile ? [] : refsOf(fresh)), [mobile, fresh]);

  const because = useMemo(
    () => (mobile ? null : becauseYouListen(tracks, played, 6)),
    [mobile, tracks, played],
  );
  const becauseTracks = useMemo(() => {
    if (mobile) return [];
    if (because?.tracks.length) return because.tracks.map(localToRecommended);
    if (!topArtist) return [];
    return recent.filter((track) => track.artist.toLowerCase() === topArtist.toLowerCase()).slice(0, 4);
  }, [mobile, because, topArtist, recent]);
  const becauseRefs = useMemo(
    () => (mobile ? [] : refsOf(becauseTracks)),
    [mobile, becauseTracks],
  );

  const forYouAlbums = useMemo(
    () => (mobile ? [] : recommendAlbums(albums.data ?? [], tracks, played, 6)),
    [mobile, albums.data, tracks, played],
  );

  const forYouArtists = useMemo(
    () => recommendArtists(artists.data ?? [], tracks, played, 6),
    [artists.data, tracks, played],
  );
  const spotlightArtist = forYouArtists[0] ?? null;

  const localFavorites = useMemo(
    () => (mobile ? [] : tracks.filter((track) => likedTrackIds.includes(track.id)).map(localToRecommended)),
    [mobile, tracks, likedTrackIds],
  );
  const likedCover = useMemo(() => {
    if (mobile) return null;
    const topId = likedTrackIds[0];
    const localTop = topId ? tracks.find((track) => track.id === topId)?.artworkUrl : null;
    return localTop ?? onlineLikes[0]?.artworkUrl ?? null;
  }, [mobile, likedTrackIds, tracks, onlineLikes]);
  const favorites = useMemo(
    () => (mobile ? [] : [...onlineLikes.map(providerToRecommended), ...localFavorites].slice(0, 6)),
    [mobile, onlineLikes, localFavorites],
  );
  const favoriteRefs = useMemo(
    () => (mobile ? [] : refsOf(favorites)),
    [mobile, favorites],
  );

  const startRadio = useRadio(mobile ? undefined : hero?.tracks ?? undefined, pool.ytConnected);
  const pending = catalogue.isPending || albums.isPending || artists.isPending || history.isPending;
  const error = catalogue.error ?? albums.error ?? artists.error ?? history.error;
  const nothing = !pending && tracks.length === 0 && pool.shelves.length === 0 && !pool.loading;
  const subtitle = [
    userName ? `For ${userName}` : null,
    shortDate(),
    "picked from your listening",
  ].filter(Boolean).join(" · ");

  return (
    <div className={mobile ? "space-y-7" : "space-y-8"}>
      {!mobile && (
        <header className="home-heading flex flex-wrap items-end justify-between gap-3 pt-1">
          <div>
            <h1 className="font-display text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[30px]">
              {homeGreeting()}{userName ? `, ${userName}` : ""}
            </h1>
            <p className="mt-2 text-[13px] text-ink-3">{subtitle}</p>
          </div>
          <span className="hidden pb-1 text-[11px] text-ink-3 lg:block">Built from your library and listening history</span>
        </header>
      )}

      <CatalogueState
        pending={pending}
        error={error}
        onRetry={() => {
          void catalogue.refetch();
          void albums.refetch();
          void artists.refetch();
          void history.refetch();
        }}
      >
        {nothing && !mobile && (
          <EmptyState
            icon={Music2}
            title="Your listening space is ready"
            description={
              pool.error
                ? `YouTube Music recommendations could not load: ${pool.error}`
                : pool.ytConnected
                  ? "Play or like a few songs and Veyra will start shaping this page around your taste."
                  : "Add a music folder or enable YouTube Music in Settings. Your listening feed will grow as you play."
            }
            action={
              <Link
                to="/settings"
                className="inline-flex h-9 items-center rounded-full bg-accent px-4 text-[12.5px] font-semibold text-on-accent hover:bg-accent-hover"
              >
                Open settings
              </Link>
            }
          />
        )}

        {mobile ? (
          <MobileStitchHome
            userName={userName}
            subtitle={subtitle}
            tracks={tracks}
            played={played}
            recent={recent}
            pool={pool}
            albums={albums.data ?? []}
            artists={forYouArtists}
          />
        ) : (
          <div className="flex flex-col gap-8">
            {hero && (
              <HomeSection eyebrow="Your rotation" title="Made For You" action={{ label: "Open Mix Lab", to: "/discover" }}>
                <HeroPanel label={hero.label} tracks={hero.tracks} onRadio={() => void startRadio()} />
              </HomeSection>
            )}

            <HomeSection title="Quick Access" count={5}>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
                <QuickAccessTile to="/stats" label="Most Played" detail={`${tracks.filter((track) => track.playCount > 0).length} tracks`} icon={Flame} />
                <QuickAccessTile to="/liked" label="Liked Songs" detail={`${likedTrackIds.length + onlineLikes.length} saved`} icon={Heart} artworkUrl={likedCover} />
                <QuickAccessTile to="/library" label="Library" detail={`${stats.data?.tracks ?? tracks.length} tracks`} icon={Library} />
                <QuickAccessTile to="/albums" label="Albums" detail={`${stats.data?.albums ?? albums.data?.length ?? 0} albums`} icon={Disc3} />
                <QuickAccessTile to="/artists" label="Artists" detail={`${stats.data?.artists ?? artists.data?.length ?? 0} artists`} icon={Users} />
              </div>
            </HomeSection>

            {quickPickTracks.length > 0 && (
              <HomeSection eyebrow="A daily rotation" title="Quick Picks" count={quickPickTracks.length} action={{ label: "More picks", to: "/discover" }}>
                <Rail>
                  {quickPickTracks.map((track, index) => (
                    <TrackCard key={track.id} track={track} refs={quickPickRefs} index={index} caption={track.provider === "local" ? "From your library" : track.provider} />
                  ))}
                </Rail>
              </HomeSection>
            )}

            {becauseTracks.length > 0 && (
              <HomeSection eyebrow="A familiar sound" title={`Because You Listened To ${topArtist ?? because?.artist ?? "Your Favorites"}`} count={becauseTracks.length}>
                <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
                  {becauseTracks.slice(0, 3).map((track, index) => (
                    <TrackRow key={track.id} track={track} refs={becauseRefs} index={index} artClassName="h-12 w-12 rounded-[8px]" className="rounded-[11px] border border-line bg-raised/70 px-2.5 py-2 hover:bg-panel" />
                  ))}
                </div>
              </HomeSection>
            )}

            {fresh.length > 0 && (
              <HomeSection eyebrow="New to your rotation" title="Fresh Finds" count={fresh.length} action={{ label: "Explore more", to: "/discover" }}>
                <Rail className="gap-3">
                  {fresh.map((track, index) => (
                    <FreshFindTile key={track.id} track={track} refs={freshRefs} index={index} />
                  ))}
                </Rail>
              </HomeSection>
            )}

            {recent.length > 0 && (
              <HomeSection eyebrow="Jump back in" title="Continue Listening" count={recent.length} action={{ label: "Listening history", to: "/recent" }}>
                <Rail>
                  {recent.map((track, index) => (
                    <TrackCard key={track.id} track={track} refs={recentRefs} index={index} caption="Recently played" />
                  ))}
                </Rail>
              </HomeSection>
            )}

            {forYouAlbums.length > 0 && (
              <HomeSection eyebrow="From your rotation" title="Albums For You" count={forYouAlbums.length} action={{ label: "See all", to: "/albums" }}>
                <Rail>
                  {forYouAlbums.map((album) => <AlbumTile key={album.id} album={album} />)}
                </Rail>
              </HomeSection>
            )}

            {forYouArtists.length > 0 && (
              <HomeSection eyebrow="From your collection" title="Artists For You" count={forYouArtists.length} action={{ label: "See all", to: "/artists" }}>
                <div className="mb-3 max-w-[680px]">
                  {spotlightArtist && <ArtistSpotlight artist={spotlightArtist} />}
                </div>
                {forYouArtists.length > 1 && (
                  <Rail className="gap-6">
                    {forYouArtists.slice(1).map((artist) => <LibraryArtistTile key={artist.id} artist={artist} />)}
                  </Rail>
                )}
              </HomeSection>
            )}

            {favorites.length > 0 && (
              <HomeSection eyebrow="Saved for another listen" title="Favorites to Revisit" count={favorites.length} action={{ label: "All liked songs", to: "/liked" }}>
                <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
                  {favorites.map((track, index) => (
                    <TrackRow key={track.id} track={track} refs={favoriteRefs} index={index} artClassName="h-11 w-11 rounded-[7px]" className="rounded-none border-b border-line/70 px-1.5 py-2" />
                  ))}
                </div>
              </HomeSection>
            )}
          </div>
        )}
      </CatalogueState>
    </div>
  );
}
