import { create } from "zustand";
import type { QueryClient } from "@tanstack/react-query";
import { historyService } from "@/services/history";
import { libraryService } from "@/services/library";
import { queueService } from "@/services/queue";
import type { PlayRef } from "@/types/models";
import { useToastStore } from "@/stores/toastStore";
import type { Playlist, QueueSnapshot, SearchHistoryEntry } from "@/types/library";

export type UserPlaylist = Playlist;
export const libraryKeys = {
  all: ["library"] as const,
  tracks: () => [...libraryKeys.all, "tracks"] as const,
  folders: () => [...libraryKeys.all, "folders"] as const,
  stats: () => [...libraryKeys.all, "stats"] as const,
  playStats: () => [...libraryKeys.all, "play-stats"] as const,
  albums: () => [...libraryKeys.all, "albums"] as const,
  artists: () => [...libraryKeys.all, "artists"] as const,
  social: () => [...libraryKeys.all, "social"] as const,
  queue: () => [...libraryKeys.all, "queue"] as const,
  searches: () => [...libraryKeys.all, "searches"] as const,
  history: () => [...libraryKeys.all, "history"] as const,
};
let queryClient: QueryClient | null = null;
export function bindLibraryQueryClient(client: QueryClient): () => void { queryClient = client; return () => { if (queryClient === client) queryClient = null; }; }
function invalidate(keys: readonly unknown[]): void { if (queryClient) void queryClient.invalidateQueries({ queryKey: keys }); }
interface LibraryState {
  likedTrackIds: string[]; userPlaylists: UserPlaylist[]; socialReady: boolean; socialError: string | null;
  queue: string[]; recentSearches: SearchHistoryEntry[];
  hydrateSocial: () => Promise<void>; hydrateQueue: () => Promise<void>; hydrateSearches: () => Promise<void>;
  toggleLike: (id: string) => Promise<void>;
  createPlaylist: (name: string, description: string) => Promise<string>;
  deletePlaylist: (id: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, id: string) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, id: string) => Promise<void>;
  reorderPlaylistTrack: (playlistId: string, from: number, to: number) => Promise<void>;
  updatePlaylist: (id: string, name: string, description: string) => Promise<void>;
  addToQueue: (id: string | string[]) => Promise<void>;
  playNext: (id: string | string[]) => Promise<void>;
  removeFromQueueAt: (index: number) => Promise<void>;
  clearQueue: () => Promise<void>;
  shuffleQueue: () => Promise<boolean>;
  addRefsToQueue: (refs: PlayRef[]) => Promise<void>;
  restoreQueueSnapshot: (snapshot: QueueSnapshot) => Promise<void>;
  addRecentSearch: (term: string) => Promise<void>;
  clearRecentSearches: () => Promise<void>;
}
function reportError(error: unknown, fallback: string): void { useToastStore.getState().push(error instanceof Error ? error.message : fallback); }
/** Ephemeral UI projection only. Rust/IPC responses replace every mutation. */
export const useLibraryStore = create<LibraryState>()((set, get) => ({
  likedTrackIds: [], userPlaylists: [], socialReady: false, socialError: null, queue: [], recentSearches: [],
  hydrateSocial: async () => {
    set({ socialReady: false, socialError: null });
    try {
      const [likedResult, playlistResult] = await Promise.all([libraryService.likedList(), libraryService.playlistList()]);
      const liked = Array.isArray(likedResult) ? likedResult : [];
      const playlists = Array.isArray(playlistResult) ? playlistResult : [];
      set({ likedTrackIds: liked.map((track) => track.id), userPlaylists: playlists, socialReady: true });
      invalidate(libraryKeys.social());
    }
    catch (error) { set({ socialReady: true, socialError: error instanceof Error ? error.message : "Could not load saved music." }); }
  },
  hydrateQueue: async () => {
    try {
      const snapshot = await queueService.list();
      const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
      set({ queue: entries.map((entry) => entry.trackId) });
      invalidate(libraryKeys.queue());
    } catch (error) { reportError(error, "Could not load queue."); }
  },
  hydrateSearches: async () => {
    try {
      const searches = await historyService.searches();
      set({ recentSearches: Array.isArray(searches) ? searches : [] });
      invalidate(libraryKeys.searches());
    } catch (error) { reportError(error, "Could not load recent searches."); }
  },
  toggleLike: async (id) => {
    const previous = get().likedTrackIds; const liked = !previous.includes(id);
    set({ likedTrackIds: liked ? [id, ...previous] : previous.filter((entry) => entry !== id) });
    try { await libraryService.likedToggle(id); invalidate(libraryKeys.social()); }
    catch (error) { set({ likedTrackIds: previous }); reportError(error, "Could not update Liked Songs."); }
  },
  createPlaylist: async (name, description) => {
    try { const playlist = await libraryService.createPlaylist(name, description); set((state) => ({ userPlaylists: [playlist, ...state.userPlaylists] })); invalidate(libraryKeys.social()); return playlist.id; }
    catch (error) { reportError(error, "Could not create playlist."); throw error; }
  },
  deletePlaylist: async (id) => {
    try { await libraryService.deletePlaylist(id); } catch (error) { reportError(error, "Could not delete playlist."); throw error; }
    set((state) => ({ userPlaylists: state.userPlaylists.filter((playlist) => playlist.id !== id) })); invalidate(libraryKeys.social());
  },
  addTrackToPlaylist: async (playlistId, id) => {
    try { const updated = await libraryService.playlistAddTrack(playlistId, id); set((state) => ({ userPlaylists: state.userPlaylists.map((p) => p.id === playlistId ? updated : p) })); invalidate(libraryKeys.social()); }
    catch (error) { reportError(error, "Could not add track to playlist."); throw error; }
  },
  removeTrackFromPlaylist: async (playlistId, id) => {
    try { const updated = await libraryService.playlistRemoveTrack(playlistId, id); set((state) => ({ userPlaylists: state.userPlaylists.map((p) => p.id === playlistId ? updated : p) })); invalidate(libraryKeys.social()); }
    catch (error) { reportError(error, "Could not remove track from playlist."); throw error; }
  },
  reorderPlaylistTrack: async (playlistId, from, to) => {
    const previous = get().userPlaylists;
    set((state) => ({
      userPlaylists: state.userPlaylists.map((playlist) => {
        if (playlist.id !== playlistId) return playlist;
        const trackIds = [...playlist.trackIds];
        const [moved] = trackIds.splice(from, 1);
        if (!moved) return playlist;
        trackIds.splice(to, 0, moved);
        return { ...playlist, trackIds };
      }),
    }));
    try { const updated = await libraryService.playlistReorder(playlistId, from, to); set((state) => ({ userPlaylists: state.userPlaylists.map((p) => p.id === playlistId ? updated : p) })); invalidate(libraryKeys.social()); }
    catch (error) { set({ userPlaylists: previous }); reportError(error, "Could not reorder playlist."); }
  },
  updatePlaylist: async (id, name, description) => {
    try { const updated = await libraryService.playlistUpdate(id, name, description); set((state) => ({ userPlaylists: state.userPlaylists.map((p) => p.id === id ? updated : p) })); invalidate(libraryKeys.social()); }
    catch (error) { reportError(error, "Could not rename playlist."); throw error; }
  },
  addToQueue: async (value) => {
    const ids = Array.isArray(value) ? value : [value]; if (ids.length === 0) return;
    const previous = get().queue; set({ queue: [...previous, ...ids] });
    try { const snapshot = await queueService.add(ids); set({ queue: snapshot.entries.map((entry) => entry.trackId) }); invalidate(libraryKeys.queue()); }
    catch (error) { set({ queue: previous }); reportError(error, "Could not add to queue."); }
  },
  playNext: async (value) => {
    const ids = Array.isArray(value) ? value : [value]; if (ids.length === 0) return;
    try { const snapshot = await queueService.playNext(ids); set({ queue: snapshot.entries.map((entry) => entry.trackId) }); invalidate(libraryKeys.queue()); }
    catch (error) { reportError(error, "Could not add to queue."); }
  },
  removeFromQueueAt: async (index) => {
    const previous = get().queue;
    set({ queue: previous.filter((_, position) => position !== index) });
    const undoSnapshot = await queueService.list().catch(() => null);
    try {
      const snapshot = await queueService.removeAt(index);
      set({ queue: snapshot.entries.map((entry) => entry.trackId) });
      invalidate(libraryKeys.queue());
      if (undoSnapshot && undoSnapshot.entries.length > index) {
        const removed = undoSnapshot.entries[index];
        useToastStore.getState().push(`Removed ${removed?.title ?? "track"} from queue`, {
          label: "Undo",
          onClick: () => get().restoreQueueSnapshot(undoSnapshot),
        });
      }
    } catch (error) { set({ queue: previous }); reportError(error, "Could not update queue."); }
  },
  clearQueue: async () => {
    const previous = get().queue;
    set({ queue: [] });
    const undoSnapshot = await queueService.list().catch(() => null);
    try {
      await queueService.clear();
      invalidate(libraryKeys.queue());
      if (undoSnapshot && undoSnapshot.entries.length > 0) {
        useToastStore.getState().push("Queue cleared", {
          label: "Undo",
          onClick: () => get().restoreQueueSnapshot(undoSnapshot),
        });
      }
    } catch (error) { set({ queue: previous }); reportError(error, "Could not clear queue."); }
  },
  restoreQueueSnapshot: async (snapshot) => {
    const refs: PlayRef[] = snapshot.entries.flatMap((entry): PlayRef[] => {
      if (entry.isLocal) return [{ kind: "local", trackId: entry.trackId }];
      return entry.providerTrack ? [{ kind: "provider", track: entry.providerTrack }] : [];
    });
    try {
      const restored = await queueService.replaceRefs(refs, snapshot.currentIndex);
      set({ queue: restored.entries.map((entry) => entry.trackId) });
      invalidate(libraryKeys.queue());
    } catch (error) { reportError(error, "Could not restore queue."); }
  },
  addRefsToQueue: async (refs) => {
    if (refs.length === 0) return;
    try { const snapshot = await queueService.addRefs(refs); set({ queue: snapshot.entries.map((entry) => entry.trackId) }); invalidate(libraryKeys.queue()); }
    catch (error) { reportError(error, "Could not add to queue."); throw error; }
  },
  shuffleQueue: async () => {
    try { const snapshot = await queueService.shuffle(); set({ queue: snapshot.entries.map((entry) => entry.trackId) }); invalidate(libraryKeys.queue()); return true; }
    catch (error) { reportError(error, "Could not shuffle queue."); return false; }
  },
  addRecentSearch: async (term) => { const query = term.trim(); if (!query) return; try { set({ recentSearches: await historyService.addSearch(query) }); invalidate(libraryKeys.searches()); } catch (error) { reportError(error, "Could not save search."); } },
  clearRecentSearches: async () => { try { await historyService.clearSearches(); set({ recentSearches: [] }); invalidate(libraryKeys.searches()); } catch (error) { reportError(error, "Could not clear recent searches."); } },
}));
