import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { historyService } from "@/services/history";
import { onLibraryChanged } from "@/services/events";
import { libraryService } from "@/services/library";
import { queueService } from "@/services/queue";
import { bindLibraryQueryClient, libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { isDemoEnabled } from "@/utils/env";
import type { LibraryTrack, TrackQuery } from "@/types/library";

/** Stable empty payload so disabled queries never invalidate memos each render. */
const EMPTY_TRACKS: LibraryTrack[] = [];

export function useLocalCatalogue(query: TrackQuery = {}, options?: { enabled?: boolean }) {
  const queryClient = useQueryClient();
  const result = useQuery({
    queryKey: [...libraryKeys.tracks(), query],
    queryFn: () => libraryService.tracks(query),
    enabled: options?.enabled ?? true,
  });
  useEffect(() => {
    const unbind = bindLibraryQueryClient(queryClient);
    let disposed = false; let unlisten: (() => void) | undefined;
    void onLibraryChanged(() => void queryClient.invalidateQueries({ queryKey: libraryKeys.all })).then((fn) => { if (disposed) fn(); else unlisten = fn; });
    return () => { disposed = true; unlisten?.(); unbind(); };
  }, [queryClient]);
  return { ...result, data: result.data ?? EMPTY_TRACKS, isLocal: !isDemoEnabled() };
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
