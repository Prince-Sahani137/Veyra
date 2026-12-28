import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { historyService } from "@/services/history";
import { onLibraryChanged } from "@/services/events";
import { libraryService } from "@/services/library";
import { queueService } from "@/services/queue";
import { bindLibraryQueryClient, libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { isDemoEnabled } from "@/utils/env";
import type { AlbumSummary, ArtistSummary, LibraryTrack, TrackQuery } from "@/types/library";

/** Stable empty payload so disabled queries never invalidate memos each render. */
const EMPTY_TRACKS: LibraryTrack[] = [];
const EMPTY_ALBUMS: AlbumSummary[] = [];
const EMPTY_ARTISTS: ArtistSummary[] = [];
export const LIBRARY_PAGE_SIZE = 100;
export const CATALOGUE_PAGE_SIZE = 60;

interface WiredClient {
  count: number;
  dispose: () => void;
}
const wiredClients = new WeakMap<object, WiredClient>();

/** Shares one native library-change listener per query client across hooks. */
function useLibraryChanges() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let wired = wiredClients.get(queryClient);
    if (!wired) {
      const unbind = bindLibraryQueryClient(queryClient);
      let disposed = false;
      let unlisten: (() => void) | undefined;
      const entry: WiredClient = {
        count: 0,
        dispose: () => {
          disposed = true;
          unlisten?.();
          unbind();
        },
      };
      wired = entry;
      wiredClients.set(queryClient, entry);
      void onLibraryChanged(() => void queryClient.invalidateQueries({ queryKey: libraryKeys.all })).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    }
    const entry = wired;
    entry.count += 1;
    return () => {
      entry.count -= 1;
      if (entry.count <= 0) {
        wiredClients.delete(queryClient);
        entry.dispose();
      }
    };
  }, [queryClient]);
}

export function useLocalCatalogue(query: TrackQuery = {}, options?: { enabled?: boolean }) {
  useLibraryChanges();
  const result = useQuery({
    queryKey: [...libraryKeys.tracks(), query],
    queryFn: () => libraryService.tracks(query),
    enabled: options?.enabled ?? true,
  });
  return { ...result, data: result.data ?? EMPTY_TRACKS, isLocal: !isDemoEnabled() };
}

/** Paginated track queries: only the pages the screen has scrolled through are loaded. */
export function usePagedTracks(query: Omit<TrackQuery, "page" | "pageSize"> = {}, options?: { enabled?: boolean; pageSize?: number }) {
  useLibraryChanges();
  const pageSize = options?.pageSize ?? LIBRARY_PAGE_SIZE;
  const result = useInfiniteQuery({
    queryKey: [...libraryKeys.tracks(), "paged", query, pageSize],
    queryFn: ({ pageParam }) => libraryService.tracks({ ...query, page: pageParam, pageSize }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) => (lastPage.length < pageSize ? undefined : pages.length + 1),
    enabled: options?.enabled ?? true,
  });
  const data = useMemo(() => result.data?.pages.flat() ?? EMPTY_TRACKS, [result.data]);
  return {
    ...result,
    data,
    hasMore: Boolean(result.hasNextPage),
    isFetchingNextPage: result.isFetchingNextPage,
    loadMore: () => {
      if (result.hasNextPage && !result.isFetchingNextPage) void result.fetchNextPage();
    },
    isLocal: !isDemoEnabled(),
  };
}

export function usePagedAlbums(query: { query?: string; sort?: string } = {}, options?: { enabled?: boolean; pageSize?: number }) {
  const pageSize = options?.pageSize ?? CATALOGUE_PAGE_SIZE;
  const result = useInfiniteQuery({
    queryKey: [...libraryKeys.albums(), "paged", query, pageSize],
    queryFn: ({ pageParam }) => libraryService.albums({ ...query, limit: pageSize, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => (lastPage.length < pageSize ? undefined : pages.length * pageSize),
    enabled: options?.enabled ?? true,
  });
  const data = useMemo(() => result.data?.pages.flat() ?? EMPTY_ALBUMS, [result.data]);
  return {
    ...result,
    data,
    hasMore: Boolean(result.hasNextPage),
    isFetchingNextPage: result.isFetchingNextPage,
    loadMore: () => {
      if (result.hasNextPage && !result.isFetchingNextPage) void result.fetchNextPage();
    },
  };
}

export function usePagedArtists(query: { query?: string; sort?: string } = {}, options?: { enabled?: boolean; pageSize?: number }) {
  const pageSize = options?.pageSize ?? CATALOGUE_PAGE_SIZE;
  const result = useInfiniteQuery({
    queryKey: [...libraryKeys.artists(), "paged", query, pageSize],
    queryFn: ({ pageParam }) => libraryService.artists({ ...query, limit: pageSize, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => (lastPage.length < pageSize ? undefined : pages.length * pageSize),
    enabled: options?.enabled ?? true,
  });
  const data = useMemo(() => result.data?.pages.flat() ?? EMPTY_ARTISTS, [result.data]);
  return {
    ...result,
    data,
    hasMore: Boolean(result.hasNextPage),
    isFetchingNextPage: result.isFetchingNextPage,
    loadMore: () => {
      if (result.hasNextPage && !result.isFetchingNextPage) void result.fetchNextPage();
    },
  };
}

/**
 * Loads a playlist's tracks in chunks of 100 while preserving playlist order.
 * The chunk ids are queried together, then reordered to match the playlist so
 * loading the next page appends the right rows.
 */
const PLAYLIST_CHUNK = 100;
export function usePlaylistTracks(playlistId: string, ids: string[], options?: { enabled?: boolean }) {
  useLibraryChanges();
  const chunks = useMemo(() => {
    const result: string[][] = [];
    for (let index = 0; index < ids.length; index += PLAYLIST_CHUNK) {
      result.push(ids.slice(index, index + PLAYLIST_CHUNK));
    }
    return result;
  }, [ids]);
  const result = useInfiniteQuery({
    queryKey: [...libraryKeys.tracks(), "playlist", playlistId, ids],
    queryFn: async ({ pageParam }) => {
      const slice = chunks[pageParam] ?? [];
      if (slice.length === 0) return [];
      const rows = await libraryService.tracks({ filter: { ids: slice }, page: 1, pageSize: slice.length });
      const byId = new Map(rows.map((track) => [track.id, track]));
      return slice.flatMap((id) => byId.get(id) ?? []);
    },
    initialPageParam: 0,
    getNextPageParam: (_lastPage, pages) => (pages.length < chunks.length ? pages.length : undefined),
    enabled: (options?.enabled ?? true) && chunks.length > 0,
  });
  const data = useMemo(() => result.data?.pages.flat() ?? EMPTY_TRACKS, [result.data]);
  return {
    ...result,
    data,
    hasMore: Boolean(result.hasNextPage),
    isFetchingNextPage: result.isFetchingNextPage,
    loadMore: () => {
      if (result.hasNextPage && !result.isFetchingNextPage) void result.fetchNextPage();
    },
  };
}

/** Fetches only the first track of each playlist, which is all the cover art needs. */
export function usePlaylistArtworkTracks(playlists: ReadonlyArray<{ trackIds: string[] }>) {
  const firstIds = useMemo(
    () => [...new Set(playlists.map((playlist) => playlist.trackIds[0]).filter((id): id is string => Boolean(id)))],
    [playlists],
  );
  // Invalidate alongside library changes so renamed/replaced artwork follows.
  useLibraryChanges();
  const result = useQuery({
    queryKey: [...libraryKeys.tracks(), "playlist-artwork", firstIds],
    queryFn: () => libraryService.tracks({ filter: { ids: firstIds }, page: 1, pageSize: Math.max(1, firstIds.length) }),
    enabled: firstIds.length > 0,
  });
  return result.data ?? EMPTY_TRACKS;
}

export function useLibrarySync() {
  const queryClient = useQueryClient();
  useEffect(() => bindLibraryQueryClient(queryClient), [queryClient]);
  useQuery({ queryKey: libraryKeys.social(), queryFn: async () => {
    const [likedResult, playlistResult] = await Promise.all([libraryService.likedList(), libraryService.playlistList()]);
    const liked = Array.isArray(likedResult) ? likedResult : [];
    const playlists = Array.isArray(playlistResult) ? playlistResult : [];
    useLibraryStore.setState({ likedTrackIds: liked.map((track) => track.id), userPlaylists: playlists, socialReady: true, socialError: null });
    return { liked, playlists };
  } });
  useQuery({ queryKey: libraryKeys.queue(), queryFn: async () => {
    const snapshot = await queueService.list();
    const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
    useLibraryStore.setState({ queue: entries.map((entry) => entry.trackId) });
    return { entries, currentIndex: snapshot?.currentIndex ?? null };
  } });
  useQuery({ queryKey: libraryKeys.searches(), queryFn: async () => {
    const result = await historyService.searches();
    const recentSearches = Array.isArray(result) ? result : [];
    useLibraryStore.setState({ recentSearches });
    return recentSearches;
  } });
}
