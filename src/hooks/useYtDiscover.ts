import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { providers } from "@/services/providers";
import { useFavoriteArtistsStore } from "@/stores/favoriteArtistsStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { usePlayerStore } from "@/stores/playerStore";
import type { PlayHistoryEntry, LibraryTrack } from "@/types/library";
import type { TrackSummary } from "@/types/models";
import type { DiscoverSeed, ProviderShelf, ProviderTrack } from "@/types/providers";
import type { Shelf } from "@/types/recommend";
import { parsePlayRef } from "@/utils/online";
import { isTauri } from "@/utils/env";

/** Radios are one request each, so seed from a few different artists only. */
const MAX_SEEDS = 8;

const CACHE_KEY = "veyra.yt-discover.v3";

interface CachedShelves {
  savedAt: number;
  shelves: Shelf[];
}

interface DiscoverSeedInput {
  recent: readonly LibraryTrack[];
  top: readonly LibraryTrack[];
  liked: readonly LibraryTrack[];
  history: readonly PlayHistoryEntry[];
  onlineLikes: readonly ProviderTrack[];
  favoriteArtists: readonly { name: string }[];
  currentTrack: TrackSummary | null;
}

/**
 * Build YouTube Music radio seeds from all of the listener's activity.
 * Provider listens, online likes and the current track matter just as much as
 * local-library plays.
 */
export function buildDiscoverSeeds({
  recent,
  top,
  liked,
  history,
  onlineLikes,
  favoriteArtists,
  currentTrack,
}: DiscoverSeedInput): DiscoverSeed[] {
  const artists = new Set<string>();
  const picked: DiscoverSeed[] = [];
  const add = (title: string, artist: string) => {
    const key = artist.trim().toLowerCase();
    if (!title.trim() || !key || artists.has(key) || picked.length >= MAX_SEEDS) return;
    artists.add(key);
    picked.push({ title: title.trim(), artist: artist.trim() });
  };

  // A newly started stream may not have a history row yet.
  if (currentTrack) add(currentTrack.title, currentTrack.artist);

  // History is newest-first and includes provider tracks that do not live in
  // the local catalogue. Keep those seeds so streaming-only listeners work.
  for (const entry of history) {
    const ref = parsePlayRef(entry.playRef);
    if (ref?.kind === "provider") add(ref.track.title || entry.title, ref.track.artist || entry.artist);
  }

  const pools = [recent, top, liked];
  const longest = Math.max(...pools.map((pool) => pool.length));
  for (let index = 0; index < longest; index += 1) {
    for (const pool of pools) {
      const track = pool[index];
      if (track && (track.playCount > 0 || pool === liked)) add(track.title, track.artist);
    }
  }

  // Online likes are persisted separately from the local library.
  for (const track of onlineLikes) add(track.title, track.artist);
  for (const favorite of favoriteArtists) add(favorite.name, favorite.name);

  return picked;
}

/** The previous discovery result, so the page paints at once while it refreshes. */
function readCache(): CachedShelves | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedShelves>;
    return typeof parsed.savedAt === "number" && Array.isArray(parsed.shelves)
      ? { savedAt: parsed.savedAt, shelves: parsed.shelves }
      : null;
  } catch {
    return null;
  }
}

function writeCache(shelves: Shelf[]): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), shelves }));
  } catch {
    // Storage is full or unavailable; discovery still works without a cache.
  }
}

export function toShelf(shelf: ProviderShelf): Shelf {
  return {
    key: shelf.key,
    kind: shelf.key.startsWith("yt-because") ? "because" : "quick-picks",
    title: shelf.title,
    subtitle: shelf.subtitle,
    label: "online",
    albums: [],
    tracks: shelf.tracks.map((track) => ({
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
      artworkUrl: track.artworkUrl,
      provider: track.provider,
      isLocal: false,
      reference: { kind: "provider", track },
    })),
  };
}

const EMPTY_HISTORY: readonly PlayHistoryEntry[] = [];

/**
 * "Made for you" rows from YouTube Music: radios seeded by local and online
 * listening, followed by YouTube's own home carousels. Runs on desktop and Android
 * whenever the provider is enabled.
 *
 * `catalogue` lets Home and Discover reuse the track list they already loaded.
 * Pass `null` while that list is still loading, or omit it to use the narrow
 * seed queries (other callers).
 */
export function useYtDiscover(
  history: readonly PlayHistoryEntry[] = EMPTY_HISTORY,
  catalogue?: readonly LibraryTrack[] | null,
) {
  const overview = useQuery({
    queryKey: ["providers"],
    queryFn: () => providers.overview(),
    enabled: isTauri(),
    retry: false,
    staleTime: 30_000,
  });
  const connected = overview.data?.providers.some((provider) => provider.id === "ytmusic" && provider.connected) ?? false;
  const seedQueriesEnabled = connected && catalogue === undefined;
  const topQuery = useLocalCatalogue({ sort: "plays", pageSize: 25 }, { enabled: seedQueriesEnabled });
  const recentQuery = useLocalCatalogue({ sort: "last_played", pageSize: 10 }, { enabled: seedQueriesEnabled });
  const likedQuery = useLocalCatalogue({ sort: "recent", filter: { liked: true }, pageSize: 10 }, { enabled: seedQueriesEnabled });
  const likedTrackIds = useLibraryStore((state) => state.likedTrackIds);
  const derived = useMemo(() => {
    if (catalogue === undefined) return null;
    if (catalogue === null || !connected) {
      return { top: [] as LibraryTrack[], recent: [] as LibraryTrack[], liked: [] as LibraryTrack[] };
    }
    const top = [...catalogue]
      .filter((track) => track.playCount > 0)
      .sort((a, b) => b.playCount - a.playCount)
      .slice(0, 25);
    const recent = catalogue
      .filter((track) => track.lastPlayedAt)
      .map((track) => ({ track, at: Date.parse(track.lastPlayedAt ?? "") || 0 }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 10)
      .map((entry) => entry.track);
    const byId = new Map(catalogue.map((track) => [track.id, track]));
    const likedSet = new Set(likedTrackIds);
    const liked = likedTrackIds.length > 0
      ? likedTrackIds
          .map((id) => byId.get(id))
          .filter((track): track is LibraryTrack => Boolean(track))
          .slice(0, 10)
      : catalogue.filter((track) => likedSet.has(track.id)).slice(0, 10);
    return { top, recent, liked };
  }, [catalogue, connected, likedTrackIds]);
  const topData = derived ? derived.top : topQuery.data;
  const recentData = derived ? derived.recent : recentQuery.data;
  const likedData = derived ? derived.liked : likedQuery.data;
  const favoriteArtists = useFavoriteArtistsStore((state) => state.artists);
  const onlineLikes = useOnlineLikesStore((state) => state.tracks);
  const currentTrack = usePlayerStore((state) => state.snapshot.track);

  const seeds = useMemo(
    () => buildDiscoverSeeds({
      recent: recentData,
      top: topData,
      liked: likedData,
      history,
      onlineLikes,
      favoriteArtists,
      currentTrack,
    }),
    [recentData, topData, likedData, history, onlineLikes, favoriteArtists, currentTrack],
  );

  const seedKey = seeds.map((seed) => `${seed.artist}\u0000${seed.title}`).join("\u0001");
  const seedQueriesPending = catalogue === undefined
    && (topQuery.isPending || recentQuery.isPending || likedQuery.isPending);
  const seedsReady = catalogue !== null && !seedQueriesPending;
  const query = useQuery({
    queryKey: ["yt-discover", "artist-shelves-v3", seedKey],
    queryFn: async () => {
      const shelves = (await providers.discover(seeds)).map(toShelf);
      writeCache(shelves);
      return shelves;
    },
    initialData: () => readCache()?.shelves,
    initialDataUpdatedAt: () => readCache()?.savedAt,
    enabled: connected && seedsReady,
    retry: false,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  });

  // Until the provider list has answered we cannot tell whether YouTube Music
  // is enabled, so callers must treat that window as loading, not disconnected.
  const resolving = isTauri() && overview.isPending;
  const error = query.error ?? overview.error ?? null;
  return { ...query, connected, resolving, error };
}
