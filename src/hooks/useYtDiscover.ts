import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { providers } from "@/services/providers";
import { useFavoriteArtistsStore } from "@/stores/favoriteArtistsStore";
import type { Shelf } from "@/types/recommend";
import type { DiscoverSeed, ProviderShelf } from "@/types/providers";
import { isTauri } from "@/utils/env";

/** Radios are one request each, so seed from a few different artists only. */
const MAX_SEEDS = 8;

const CACHE_KEY = "veyra.yt-discover.v2";

interface CachedShelves {
  savedAt: number;
  shelves: Shelf[];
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

/**
 * "Made for you" rows from YouTube Music: a song radio for the tracks played
 * most, followed by YouTube's own carousels. Only runs in the desktop app and
 * only when the YouTube Music provider is enabled.
 */
export function useYtDiscover() {
  const overview = useQuery({
    queryKey: ["providers"],
    queryFn: () => providers.overview(),
    enabled: isTauri(),
    retry: false,
    staleTime: 30_000,
  });
  const connected = overview.data?.providers.some((provider) => provider.id === "ytmusic" && provider.connected) ?? false;
  const top = useLocalCatalogue({ sort: "plays", pageSize: 25 });
  const recent = useLocalCatalogue({ sort: "last_played", pageSize: 10 });
  const liked = useLocalCatalogue({ sort: "recent", filter: { liked: true }, pageSize: 10 });
  const favoriteArtists = useFavoriteArtistsStore((state) => state.artists);

  // Alternate between what was played last, played most and liked, so the
  // radios follow today's listening as well as long-term favourites. Liked
  // songs and favourite artists count even with no play count: people who
  // mostly stream online have no local play history to seed from.
  const seeds = useMemo<DiscoverSeed[]>(() => {
    const artists = new Set<string>();
    const picked: DiscoverSeed[] = [];
    const add = (title: string, artist: string) => {
      const key = artist.trim().toLowerCase();
      if (!title.trim() || !key || artists.has(key) || picked.length >= MAX_SEEDS) return;
      artists.add(key);
      picked.push({ title: title.trim(), artist: artist.trim() });
    };
    const pools = [recent.data, top.data, liked.data];
    const longest = Math.max(...pools.map((pool) => pool.length));
    for (let index = 0; index < longest; index += 1) {
      for (const pool of pools) {
        const track = pool[index];
        if (track && (track.playCount || pool === liked.data)) add(track.title, track.artist);
      }
      const favorite = favoriteArtists[index];
      if (favorite) add(favorite.name, favorite.name);
    }
    return picked;
  }, [recent.data, top.data, liked.data, favoriteArtists]);

  const seedKey = seeds.map((seed) => `${seed.artist}\u0000${seed.title}`).join("\u0001");
  const query = useQuery({
    queryKey: ["yt-discover", seedKey],
    queryFn: async () => {
      const shelves = (await providers.discover(seeds)).map(toShelf);
      writeCache(shelves);
      return shelves;
    },
    initialData: () => readCache()?.shelves,
    initialDataUpdatedAt: () => readCache()?.savedAt,
    enabled: connected && !top.isPending && !recent.isPending && !liked.isPending,
    retry: false,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  });
  // Until the provider list has answered we cannot tell whether YouTube Music
  // is enabled, so callers must treat that window as "still loading" rather
  // than "not connected" (otherwise Home flashes its empty state on refresh).
  const resolving = isTauri() && overview.isPending;
  return { ...query, connected, resolving };
}
