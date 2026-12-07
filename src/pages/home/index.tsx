import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Music, Pause, Play, Search, Settings } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { HeroPanel } from "@/components/home/HeroPanel";
import {
  AlbumTile,
  LibraryArtistTile,
  MixTile,
  TrackCard,
  TrackRow,
} from "@/components/home/HomeCards";
import { HomeSection, Rail } from "@/components/home/HomeSection";
import { useDiscoveryPool } from "@/hooks/useDiscoveryPool";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { useRadio } from "@/hooks/useRadio";
import { useUserName } from "@/hooks/useUserName";
import { historyService } from "@/services/history";
import { libraryService } from "@/services/library";
import { libraryKeys } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import type { PlayHistoryEntry } from "@/types/library";
import {
  buildMixItems,
  localToRecommended,
  neverPlayed,
  refsOf,
  type HeroPool,
} from "@/utils/discovery";
import { homeGreeting, shortDate } from "@/utils/format";
import { buildMixes, madeForYou, recommendAlbums, recommendArtists, topArtists } from "@/utils/home";
import { playedRecommended } from "@/utils/online";

const EMPTY_HISTORY: PlayHistoryEntry[] = [];

export function HomePage() {
  const catalogue = useLocalCatalogue({ sort: "recent", pageSize: 10_000 });
  const albums = useQuery({
    queryKey: [...libraryKeys.albums(), "home"],
    queryFn: () => libraryService.albums({ sort: "recent", limit: 24 }),
  });
  const artists = useQuery({
    queryKey: [...libraryKeys.artists(), "home"],
    queryFn: () => libraryService.artists({ sort: "recent", limit: 24 }),
  });
  const libraryStats = useQuery({
    queryKey: libraryKeys.stats(),
    queryFn: () => libraryService.stats(),
  });
  const history = useQuery({
    queryKey: libraryKeys.history(),
    queryFn: () => historyService.played(),
    // Listens are recorded while the app runs; always show the latest ones.
    staleTime: 0,
  });
  const userName = useUserName();
  const mobile = useMediaQuery("(max-width: 767px)");

  const tracks = catalogue.data;
  const played = history.data ?? EMPTY_HISTORY;
  const pool = useDiscoveryPool(tracks);

  const recent = useMemo(
    () => playedRecommended(played, 6, localToRecommended),
    [played],
  );
  const recentRefs = useMemo(() => refsOf(recent), [recent]);
  const topArtist = useMemo(() => topArtists(tracks, played, 1)[0]?.artist ?? null, [tracks, played]);

  const hero = useMemo<HeroPool | null>(() => {
    if (pool.hero) return pool.hero;
    const local = madeForYou(tracks, played, 8).map(localToRecommended);
    return local.length >= 2 ? { tracks: local, online: false, label: "For you · Made for you" } : null;
  }, [pool.hero, tracks, played]);

  const localMixes = useMemo(() => buildMixes(tracks, played, 3), [tracks, played]);
  const mixes = useMemo(
    () => buildMixItems(pool.shelves, pool.fresh, localMixes, pool.hidden, 3),
    [pool.shelves, pool.fresh, localMixes, pool.hidden],
  );

  const forYouAlbums = useMemo(() => {
    const native = pool.shelves.find((shelf) => shelf.kind === "albums")?.albums ?? [];
    const source = native.length > 0 ? native : recommendAlbums(albums.data ?? [], tracks, played, 6);
    return source.slice(0, 6);
  }, [pool.shelves, albums.data, tracks, played]);
  const forYouArtists = useMemo(
    () => recommendArtists(artists.data ?? [], tracks, played, 6),
    [artists.data, tracks, played],
  );

  const fresh = useMemo(() => {
    const online = pool.fresh.slice(0, 5);
    return online.length > 0 ? online : neverPlayed(tracks, 5).map(localToRecommended);
  }, [pool.fresh, tracks]);
  const freshRefs = useMemo(() => refsOf(fresh), [fresh]);

  const startRadio = useRadio(hero?.tracks, pool.ytConnected);

  const pending = catalogue.isPending || albums.isPending || artists.isPending || history.isPending;
  const error = catalogue.error ?? albums.error ?? artists.error ?? history.error;
  const nothing = !pending && tracks.length === 0 && pool.shelves.length === 0 && !pool.loading;

  const subtitle = [
    userName ? `For ${userName}` : null,
    shortDate(),
    "picked from your taste",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={mobile ? "space-y-7" : "space-y-10"}>
      {mobile ? (
        <MobileHomeHeader userName={userName} subtitle={subtitle} />
      ) : (
        <header className="pt-1">
          <h1 className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[28px]">
            {userName ? `${homeGreeting()}, ${userName}` : homeGreeting()}
          </h1>
          <p className="mt-1.5 text-[12px] text-ink-3">{subtitle}</p>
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
        {nothing && (
          <EmptyState
            icon={Music}
            title="Nothing to show yet"
            description="Add a music folder, or turn on YouTube Music in Settings, and Home fills up with music picked from your taste."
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
          <div className="space-y-8">
            <MobileListeningStats
              plays={played.length}
              tracks={libraryStats.data?.tracks ?? tracks.length}
              artists={libraryStats.data?.artists ?? artists.data?.length ?? 0}
              albums={libraryStats.data?.albums ?? albums.data?.length ?? 0}
            />
            <MobileCurrentTrack />
            {!nothing && (
              <MobileTrackSection title="Recently played" tracks={recent} refs={recentRefs} empty="Play a few songs and your recent rotation will appear here." />
            )}
            {fresh.length > 0 && (
              <MobileTrackSection title="Picked for you" tracks={fresh} refs={freshRefs} />
            )}
            <Link
              to="/import"
              className="flex min-h-12 items-center justify-between rounded-2xl bg-surface px-4 text-[13px] font-medium text-ink transition-colors active:bg-hover"
            >
              <span>Import music from Spotify</span>
              <ArrowUpRight size={17} strokeWidth={1.7} aria-hidden />
            </Link>
          </div>
        ) : (
          <>
        {hero && <HeroPanel label={hero.label} tracks={hero.tracks} onRadio={() => void startRadio()} />}

        {!nothing && (
          <HomeSection
            eyebrow="History"
            title="Continue Listening"
            count={recent.length}
            action={{ label: "See all", to: "/recent" }}
          >
            {recent.length > 0 ? (
              <Rail>
                {recent.map((track, index) => (
                  <TrackCard
                    key={track.id}
                    track={track}
                    refs={recentRefs}
                    index={index}
                    caption="Recently played"
                  />
                ))}
              </Rail>
            ) : (
              <p className="text-[12.5px] text-ink-3">Songs you play will show up here.</p>
            )}
          </HomeSection>
        )}

        {mixes.length > 0 && (
          <HomeSection
            eyebrow={topArtist ? `Because you listened to ${topArtist}` : "Picked for you"}
            title="Made For You"
            count={mixes.length}
            action={{ label: "Open Mix Lab", to: "/discover" }}
          >
            <Rail className="gap-5">
              {mixes.map((mix, index) => (
                <MixTile key={mix.key} mix={mix} index={index} />
              ))}
            </Rail>
          </HomeSection>
        )}

        {forYouAlbums.length > 0 && (
          <HomeSection
            eyebrow="Rotation"
            title="Albums For You"
            count={forYouAlbums.length}
            action={{ label: "See all", to: "/albums" }}
          >
            <Rail>
              {forYouAlbums.map((album) => (
                <AlbumTile key={album.id} album={album} />
              ))}
            </Rail>
          </HomeSection>
        )}

        {forYouArtists.length > 0 && (
          <HomeSection
            eyebrow="Artists"
            title="Artists For You"
            count={forYouArtists.length}
            action={{ label: "See all", to: "/artists" }}
          >
            <Rail className="gap-6">
              {forYouArtists.map((artist) => (
                <LibraryArtistTile key={artist.id} artist={artist} />
              ))}
            </Rail>
          </HomeSection>
        )}

        {fresh.length > 0 && (
          <HomeSection
            eyebrow="Discovery"
            title="Fresh Finds"
            count={fresh.length}
            action={{ label: "See all", to: "/discover" }}
          >
            <div className="max-w-[520px] space-y-0.5">
              {fresh.map((track, index) => (
                <TrackRow key={track.id} track={track} refs={freshRefs} index={index} />
              ))}
            </div>
          </HomeSection>
        )}
          </>
        )}
      </CatalogueState>
    </div>
  );
}


function MobileHomeHeader({ userName, subtitle }: { userName: string | null; subtitle: string }) {
  return (
    <header className="flex items-center justify-between gap-3 pt-1">
      <div className="min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-3">Your listening space</p>
        <h1 className="mt-1 truncate text-[28px] font-semibold leading-[1.05] tracking-[-0.04em] text-ink">
          {userName ? `${homeGreeting()}, ${userName}` : homeGreeting()}
        </h1>
        <p className="mt-1.5 truncate text-[11.5px] text-ink-3">{subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Link
          to="/search"
          aria-label="Search music"
          className="grid h-11 w-11 place-items-center rounded-full bg-surface text-ink transition-colors active:bg-hover"
        >
          <Search size={19} strokeWidth={1.8} aria-hidden />
        </Link>
        <Link
          to="/settings"
          aria-label="Settings"
          className="grid h-11 w-11 place-items-center rounded-full bg-surface text-ink transition-colors active:bg-hover"
        >
          <Settings size={19} strokeWidth={1.8} aria-hidden />
        </Link>
      </div>
    </header>
  );
}

function MobileListeningStats({ plays, tracks, artists, albums }: { plays: number; tracks: number; artists: number; albums: number }) {
  return (
    <section className="rounded-[24px] bg-surface px-4 py-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-3">Your listening stats</p>
        <Link to="/stats" className="inline-flex items-center gap-1 text-[11.5px] text-ink-2 active:text-ink">
          Stats <ArrowUpRight size={13} aria-hidden />
        </Link>
      </div>
      <div className="flex items-end gap-2">
        <p className="text-[42px] font-semibold leading-none tracking-[-0.055em] tabular-nums text-ink">{plays.toLocaleString()}</p>
        <p className="pb-1 text-[12px] text-ink-3">plays</p>
      </div>
      <div className="mt-4 grid grid-cols-3 border-t border-line/80 pt-3">
        {[{ label: "Tracks", value: tracks }, { label: "Artists", value: artists }, { label: "Albums", value: albums }].map(({ label, value }, index) => (
          <div key={label} className={index === 0 ? "min-w-0" : "min-w-0 border-l border-line pl-3"}>
            <p className="text-[20px] font-semibold leading-none tabular-nums text-ink">{value.toLocaleString()}</p>
            <p className="mt-1.5 text-[10.5px] text-ink-3">{label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function MobileCurrentTrack() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  const pending = usePlayerStore((state) => state.pending);
  const toggle = usePlayerStore((state) => state.toggle);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  if (!track) return null;

  return (
    <section>
      <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.12em] text-ink-3">Now playing</p>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setNowPlayingOpen(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-80">
          <Artwork src={track.artworkUrl} alt={`${track.title} artwork`} className="h-[68px] w-[68px] shrink-0 rounded-[15px]" priority />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-semibold text-ink">{track.title}</span>
            <span className="mt-1 block truncate text-[12.5px] text-ink-2">{track.artist}</span>
          </span>
        </button>
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          disabled={pending}
          onClick={() => void toggle()}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent text-on-accent active:scale-95 disabled:opacity-40"
        >
          {playing ? <Pause size={20} fill="currentColor" aria-hidden /> : <Play size={20} fill="currentColor" aria-hidden />}
        </button>
      </div>
    </section>
  );
}

function MobileTrackSection({
  title,
  tracks,
  refs,
  empty,
}: {
  title: string;
  tracks: ReturnType<typeof playedRecommended>;
  refs: ReturnType<typeof refsOf>;
  empty?: string;
}) {
  return (
    <section>
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">{title}</h2>
        <span className="text-[11px] tabular-nums text-ink-3">{tracks.length}</span>
      </div>
      {tracks.length > 0 ? (
        <div className="divide-y divide-line/70">
          {tracks.slice(0, 6).map((track, index) => (
            <TrackRow key={track.id} track={track} refs={refs} index={index} artClassName="h-12 w-12 rounded-[10px]" className="rounded-none px-0 py-2.5" />
          ))}
        </div>
      ) : (
        <p className="text-[12.5px] leading-relaxed text-ink-3">{empty ?? "Nothing here yet."}</p>
      )}
    </section>
  );
}
