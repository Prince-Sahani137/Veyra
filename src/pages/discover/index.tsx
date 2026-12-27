import { useQuery } from "@tanstack/react-query";
import { Compass } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";

import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { HeroPanel } from "@/components/home/HeroPanel";
import { ArtistTile, InfoNote, TrackCard } from "@/components/home/HomeCards";
import { HomeSection, Rail } from "@/components/home/HomeSection";
import { useDiscoveryPool } from "@/hooks/useDiscoveryPool";
import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { useRadio } from "@/hooks/useRadio";
import { useRecommendStatus } from "@/hooks/useShelves";
import { historyService } from "@/services/history";
import { libraryKeys } from "@/stores/libraryStore";
import type { PlayHistoryEntry } from "@/types/library";
import {
  artistKey,
  forgottenFavorites,
  freshTracks,
  localToRecommended,
  neverPlayed,
  newArtists,
  refsOf,
  visibleTracks,
} from "@/utils/discovery";
import { topGenres } from "@/utils/home";

const EMPTY_HISTORY: PlayHistoryEntry[] = [];

/**
 * Discover looks past the library: songs and artists the listener has not
 * heard, steered by what they play most, played last and like, plus a way
 * back into the library's forgotten corners.
 */
export function DiscoverPage() {
  const catalogue = useLocalCatalogue({ sort: "recent", pageSize: 10_000 });
  const history = useQuery({
    queryKey: libraryKeys.history(),
    queryFn: () => historyService.played(),
  });
  const status = useRecommendStatus();
  const tracks = catalogue.data;
  const played = history.data ?? EMPTY_HISTORY;
  const pool = useDiscoveryPool(tracks, played, !catalogue.isPending);

  const lead = useMemo(
    () => (pool.fresh.length >= 4 ? pool.fresh.slice(0, 30) : null),
    [pool.fresh],
  );
  const startRadio = useRadio(lead ?? undefined, pool.ytConnected);

  // One row per radio or recommendation shelf, keeping only songs new to the listener.
  const rows = useMemo(
    () =>
      pool.shelves
        .filter((shelf) => shelf.albums.length === 0 && ["because", "quick-picks"].includes(shelf.kind))
        .map((shelf) => ({
          shelf,
          tracks: freshTracks([{ ...shelf, tracks: visibleTracks(shelf, pool.hidden) }], pool.owned, pool.hidden),
        }))
        .filter((row) => row.tracks.length >= 3),
    [pool.shelves, pool.hidden, pool.owned],
  );

  const artists = useMemo(() => newArtists(pool.fresh, pool.libraryArtists, 10), [pool.fresh, pool.libraryArtists]);
  const genres = useMemo(() => topGenres(tracks, played, 8), [tracks, played]);
  const forgotten = useMemo(() => forgottenFavorites(tracks).map(localToRecommended), [tracks]);
  const unplayed = useMemo(() => neverPlayed(tracks).map(localToRecommended), [tracks]);

  const online = pool.ytConnected || status.data?.mode === "online";
  const hasAnything = lead !== null || rows.length > 0 || forgotten.length > 0 || unplayed.length > 0;

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow="Made from your listening"
        title="Discover"
        description="Songs and artists you haven't heard yet, picked from what you play, replay and like."
        className="mb-0"
      />

      {!online && (
        <InfoNote>
          Discover can look beyond your library. Turn on YouTube Music in{" "}
          <Link to="/settings" className="text-ink underline underline-offset-2">
            Settings
          </Link>{" "}
          to get new songs and artists that match your taste. Until then, this page brings back
          music already in your library.
        </InfoNote>
      )}

      {pool.loading && (
        <p role="status" className="text-[12px] text-ink-3">
          Finding music you haven't heard…
        </p>
      )}

      {lead && (
        <HeroPanel
          label="Discovery mix · new to you"
          tracks={lead}
          onRadio={() => void startRadio()}
          moreLabel="Also new"
        />
      )}

      {rows.map(({ shelf, tracks: rowTracks }) => {
        const refs = refsOf(rowTracks);
        return (
          <HomeSection
            key={shelf.key}
            eyebrow={shelf.kind === "because" ? "Based on your listening" : "Online"}
            title={shelf.title}
            count={rowTracks.length}
          >
            <Rail>
              {rowTracks.map((track, index) => (
                <TrackCard key={track.id} track={track} refs={refs} index={index} caption="New to you" />
              ))}
            </Rail>
          </HomeSection>
        );
      })}

      {artists.length > 0 && (
        <HomeSection eyebrow="Beyond your library" title="Artists to Explore" count={artists.length}>
          <Rail className="gap-6">
            {artists.map((artist) => (
              <ArtistTile
                key={artistKey(artist.name)}
                to={`/online-artist/${encodeURIComponent(artist.name)}`}
                name={artist.name}
                imageUrl={artist.artworkUrl}
              />
            ))}
          </Rail>
        </HomeSection>
      )}

      {genres.length > 0 && (
        <HomeSection eyebrow="Your sound" title="Explore Your Genres" count={genres.length}>
          <div className="flex flex-wrap gap-2">
            {genres.map(({ genre, trackCount }) => (
              <Link
                key={genre}
                to={`/search?q=${encodeURIComponent(genre)}`}
                className="inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-[12.5px] text-ink-2 transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-accent/80" aria-hidden />
                <span className="font-medium">{genre}</span>
                <span className="text-[11px] tabular-nums text-ink-3">{trackCount}</span>
              </Link>
            ))}
          </div>
        </HomeSection>
      )}

      {forgotten.length > 0 && (
        <HomeSection eyebrow="Rediscover" title="Forgotten Favorites" count={forgotten.length}>
          <Rail>
            {forgotten.map((track, index) => (
              <TrackCard
                key={track.id}
                track={track}
                refs={refsOf(forgotten)}
                index={index}
                caption="Not played in a while"
              />
            ))}
          </Rail>
        </HomeSection>
      )}

      {unplayed.length > 0 && (
        <HomeSection eyebrow="In your library" title="Never Played" count={unplayed.length}>
          <Rail>
            {unplayed.map((track, index) => (
              <TrackCard
                key={track.id}
                track={track}
                refs={refsOf(unplayed)}
                index={index}
                caption="Not played yet"
              />
            ))}
          </Rail>
        </HomeSection>
      )}

      {!hasAnything && !pool.loading && (
        <EmptyState
          icon={Compass}
          title="Nothing to discover yet"
          description="Play a few songs, like the ones you love, or turn on YouTube Music. Discover learns from what you listen to."
        />
      )}
    </div>
  );
}

