import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { historyService } from "@/services/history";
import { onLibraryChanged } from "@/services/events";
import { libraryService } from "@/services/library";
import { queueService } from "@/services/queue";
import { bindLibraryQueryClient, libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { isDemoEnabled } from "@/utils/env";
import type { TrackQuery } from "@/types/library";

export function useLocalCatalogue(query: TrackQuery = {}) {
  const queryClient = useQueryClient();
  const result = useQuery({ queryKey: [...libraryKeys.tracks(), query], queryFn: () => libraryService.tracks(query) });
  useEffect(() => {
    const unbind = bindLibraryQueryClient(queryClient);
    let disposed = false; let unlisten: (() => void) | undefined;
    void onLibraryChanged(() => void queryClient.invalidateQueries({ queryKey: libraryKeys.all })).then((fn) => { if (disposed) fn(); else unlisten = fn; });
    return () => { disposed = true; unlisten?.(); unbind(); };
  }, [queryClient]);
  return { ...result, data: result.data ?? [], isLocal: !isDemoEnabled() };
}

export function useLibrarySync() {
  const queryClient = useQueryClient();
  useEffect(() => bindLibraryQueryClient(queryClient), [queryClient]);
  useQuery({ queryKey: libraryKeys.social(), queryFn: async () => {
    const [liked, playlists] = await Promise.all([libraryService.likedList(), libraryService.playlistList()]);
    useLibraryStore.setState({ likedTrackIds: liked.map((track) => track.id), userPlaylists: playlists, socialReady: true, socialError: null });
    return { liked, playlists };
  } });
  useQuery({ queryKey: libraryKeys.queue(), queryFn: async () => {
    const snapshot = await queueService.list(); useLibraryStore.setState({ queue: snapshot.entries.map((entry) => entry.trackId) }); return snapshot;
  } });
  useQuery({ queryKey: libraryKeys.searches(), queryFn: async () => {
    const recentSearches = await historyService.searches(); useLibraryStore.setState({ recentSearches }); return recentSearches;
  } });
}
