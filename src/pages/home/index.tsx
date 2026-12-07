/* Adapted from LastWave Native UI patterns; GPL-3.0. See THIRD_PARTY_NOTICES.md. */
import { useQuery } from "@tanstack/react-query";
import { ListMusic, Music, Search, Settings } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";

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
import type { PlayHistoryEntry } from "@/types/library";
import { useUiStore } from "@/stores/uiStore";
import logoDark from "@/assets/brand/logo-dark.svg";
import logoLight from "@/assets/brand/logo.svg";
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
  const history = useQuery({
    queryKey: libraryKeys.history(),
    queryFn: () => historyService.played(),
    // Listens are recorded while the app runs; always show the latest ones.
    staleTime: 0,
  });
  const userName = useUserName();
  const theme = useUiStore((state) => state.theme);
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
    <div className={mobile ? "space-y-4" : "space-y-10"}>
      {mobile ? (
        <MobileHomeHeader logo={theme === "dark" ? logoDark : logoLight} />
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
          <div className="space-y-4">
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
                      <TrackCard key={track.id} track={track} refs={recentRefs} index={index} caption="Recently played" />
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
                <Rail>
                  {mixes.map((mix, index) => <MixTile key={mix.key} mix={mix} index={index} />)}
                </Rail>
              </HomeSection>
            )}

            {forYouAlbums.length > 0 && (
              <HomeSection eyebrow="Rotation" title="Albums For You" count={forYouAlbums.length} action={{ label: "See all", to: "/albums" }}>
                <Rail>{forYouAlbums.map((album) => <AlbumTile key={album.id} album={album} />)}</Rail>
              </HomeSection>
            )}

            {forYouArtists.length > 0 && (
              <HomeSection eyebrow="Artists" title="Artists For You" count={forYouArtists.length} action={{ label: "See all", to: "/artists" }}>
                <Rail className="gap-3">{forYouArtists.map((artist) => <LibraryArtistTile key={artist.id} artist={artist} />)}</Rail>
              </HomeSection>
            )}

            {fresh.length > 0 && (
              <HomeSection eyebrow="Discovery" title="Fresh Finds" count={fresh.length} action={{ label: "See all", to: "/discover" }}>
                <div className="max-w-[520px] space-y-0.5">
                  {fresh.map((track, index) => <TrackRow key={track.id} track={track} refs={freshRefs} index={index} />)}
                </div>
              </HomeSection>
            )}

            <Link to="/import" className="flex min-h-12 items-center justify-between rounded-[16px] border border-line bg-surface-container px-4 text-[13px] font-semibold text-ink transition-colors active:bg-hover">
              <span>Import music from Spotify</span>
              <span aria-hidden className="text-accent">↗</span>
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


function MobileHomeHeader({ logo }: { logo: string }) {
  return (
    <header className="lastwave-expressive-header -mx-5 -mt-[calc(1rem+env(safe-area-inset-top,0px))] mb-0 px-5 pb-4 pt-[calc(env(safe-area-inset-top,0px)+14px)]">
      <div className="flex h-12 items-center justify-between gap-3">
        <Link to="/" aria-label="Veyra Home" className="flex min-w-0 items-center gap-3">
          <img src={logo} alt="VEYRA" className="h-[32px] w-[124px] object-contain object-left" />
        </Link>
        <div className="flex shrink-0 items-center gap-1.5">
          <Link to="/search" aria-label="Search music" className="lastwave-header-action"><Search size={19} strokeWidth={1.9} aria-hidden /></Link>
          <Link to="/queue" aria-label="Queue" className="lastwave-header-action"><ListMusic size={19} strokeWidth={1.9} aria-hidden /></Link>
          <Link to="/settings" aria-label="Settings" className="lastwave-header-action"><Settings size={19} strokeWidth={1.9} aria-hidden /></Link>
        </div>
      </div>
      <nav aria-label="Home filters" className="no-scrollbar -mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-0.5">
        <span className="lastwave-filter lastwave-filter-active">All</span>
        <Link to="/discover" className="lastwave-filter">Discover</Link>
        <Link to="/liked" className="lastwave-filter">Liked songs</Link>
        <Link to="/library" className="lastwave-filter">Library</Link>
      </nav>
    </header>
  );
}
