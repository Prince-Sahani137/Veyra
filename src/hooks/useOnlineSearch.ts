import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { toIpcError, type IpcError } from "@/services/ipc";
import { providers } from "@/services/providers";
import type { ProviderAlbum, ProviderArtist, ProviderStatus, ProviderTrack } from "@/types/providers";

/** Provider APIs are not free to call, so wait for a pause before searching. */
const DEBOUNCE_MS = 300;
/** One-letter queries return noise and burn quota. */
export const ONLINE_MIN_QUERY = 2;
const RESULT_LIMIT = 20;
export const ARTIST_RESULT_LIMIT = 50;

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export interface OnlineProviderResult {
  provider: ProviderStatus;
  tracks: ProviderTrack[];
  /** Only YouTube Music returns these today. */
  artists?: ProviderArtist[];
  albums?: ProviderAlbum[];
  error: IpcError | null;
  isPending: boolean;
}

/**
 * Providers whose results can be searched and played right now. YouTube Music
 * streams directly; Spotify needs both its search login and native playback.
 */
export function searchableOnlineProviders(
  all: ProviderStatus[],
  spotifyPlaybackConnected: boolean,
): ProviderStatus[] {
  return all.filter((provider) => {
    if (!provider.connected) return false;
    if (provider.id === "ytmusic") {
      return (
        provider.capabilities.searchTracks ||
        provider.capabilities.searchAlbums ||
        provider.capabilities.searchArtists
      );
    }
    if (provider.id === "spotify") {
      return spotifyPlaybackConnected && provider.capabilities.searchTracks;
    }
    return false;
  });
}

/**
 * Searches every provider the user has actually connected. A client ID alone is
 * not enough for Spotify: the account must be linked, otherwise every search
 * would fail with `UNAUTHORIZED`.
 */
export function useOnlineSearch(rawQuery: string) {
  const text = rawQuery.trim();
  const query = useDebouncedValue(text, DEBOUNCE_MS);
  const ready = query.length >= ONLINE_MIN_QUERY;

  const overview = useQuery({
    queryKey: ["providers"],
    queryFn: () => providers.overview(),
    retry: false,
    staleTime: 30_000,
  });

  const providerList = overview.data?.providers ?? [];
  const spotifyConnected = providerList.some(
    (provider) => provider.id === "spotify" && provider.connected && provider.capabilities.searchTracks,
  );
  // Spotify rows are only playable once native playback is connected, so keep
  // the login check separate from the regular OAuth search connection.
  const spotifyPlayback = useQuery({
    queryKey: ["spotify-playback-status"],
    queryFn: () => providers.spotify.playbackStatus(),
    enabled: spotifyConnected,
    retry: false,
    staleTime: 30_000,
  });
  const available = searchableOnlineProviders(providerList, spotifyPlayback.data === true);

  // Songs, albums and artists are separate requests: songs are what people
  // want first, and a slow artist lookup must not hold their rows back.
  const kindQueries = available.flatMap((provider) => {
    const full = provider.id === "ytmusic";
    return [
      { kind: "tracks" as const, provider, on: provider.capabilities.searchTracks },
      { kind: "albums" as const, provider, on: full && provider.capabilities.searchAlbums },
      { kind: "artists" as const, provider, on: full && provider.capabilities.searchArtists },
    ].filter((entry) => entry.on);
  });
  const kindResults = useQueries({
    queries: kindQueries.map(({ kind, provider }) => ({
      queryKey: ["provider-search", provider.id, kind, query],
      queryFn: () =>
        providers.search(
          provider.id,
          query,
          { tracks: kind === "tracks", albums: kind === "albums", artists: kind === "artists" },
          RESULT_LIMIT,
        ),
      enabled: ready,
      retry: false,
      staleTime: 60_000,
      gcTime: 5 * 60_000,
    })),
  });
  const searches = available.map((provider) => {
    const mine = kindQueries
      .map((entry, index) => ({ entry, result: kindResults[index] }))
      .filter(({ entry }) => entry.provider.id === provider.id);
    const of = (kind: "tracks" | "albums" | "artists") => mine.find(({ entry }) => entry.kind === kind)?.result;
    const songs = of("tracks");
    return {
      data: {
        tracks: songs?.data?.tracks ?? [],
        albums: of("albums")?.data?.albums ?? [],
        artists: of("artists")?.data?.artists ?? [],
      },
      // Only the song request decides pending/error; the others fill in later.
      error: songs?.error ?? null,
      isPending: songs?.isPending ?? true,
    };
  });

  // YouTube Music's flat search is fast but title-only. Enrich in a second
  // request so rows appear immediately instead of waiting for artist/duration.
  // Direct InnerTube results are already complete, so skip the extra call.
  const enrichments = useQueries({
    queries: available.map((provider, index) => {
      const tracks = searches[index]?.data.tracks ?? [];
      const incomplete = tracks.length > 0
        && tracks.some((track) => track.durationMs <= 0 || track.artist === "YouTube");
      return {
        queryKey: [
          "provider-enrich",
          provider.id,
          query,
          tracks.map((track) => track.id).join(","),
        ],
        queryFn: () => providers.enrichTracks(provider.id, tracks),
        enabled: ready && provider.id === "ytmusic" && incomplete,
        retry: false,
        staleTime: 5 * 60_000,
        gcTime: 10 * 60_000,
      };
    }),
  });

  const entries: OnlineProviderResult[] = available.map((provider, index) => {
    const search = searches[index];
    const fast = search?.data.tracks ?? [];
    const enriched = enrichments[index]?.data;
    return {
      provider,
      tracks: enriched && enriched.length === fast.length ? enriched : fast,
      artists: search?.data.artists ?? [],
      albums: search?.data.albums ?? [],
      error: search?.error ? toIpcError(search.error) : null,
      isPending: ready && (search?.isPending ?? true),
    };
  });

  return {
    /** True once the debounced query is long enough to call a provider. */
    ready,
    query,
    overviewStatus: overview.status,
    hasProviders: (overview.data?.providers.length ?? 0) > 0,
    hasConnectedProviders: available.length > 0,
    entries,
    isPending: ready && entries.some((entry) => entry.isPending),
    total: entries.reduce(
      (sum, entry) => sum + entry.tracks.length + (entry.artists?.length ?? 0) + (entry.albums?.length ?? 0),
      0,
    ),
  };
}

export type OnlineSearch = ReturnType<typeof useOnlineSearch>;
