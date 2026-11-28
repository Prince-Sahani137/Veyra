import { create } from "zustand";
import { persist } from "zustand/middleware";

import { trackId } from "@/data/mock/albums";

/**
 * Frontend-only library state: likes, personal playlists, the queue and search
 * history. It is intentionally separate from `playerStore`, which mirrors the
 * Rust engine. Nothing here implies that audio is playing.
 */
export interface UserPlaylist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: string;
}

interface LibraryState {
  likedTrackIds: string[];
  userPlaylists: UserPlaylist[];
  queue: string[];
  recentSearches: string[];

  toggleLike: (id: string) => void;
  createPlaylist: (name: string, description: string) => string;
  deletePlaylist: (id: string) => void;
  addTrackToPlaylist: (playlistId: string, id: string) => void;
  removeTrackFromPlaylist: (playlistId: string, id: string) => void;

  addToQueue: (id: string) => void;
  removeFromQueueAt: (index: number) => void;
  clearQueue: () => void;

  addRecentSearch: (term: string) => void;
  clearRecentSearches: () => void;
}

const SEED_LIKES = [
  trackId("album-night-geometry", 2),
  trackId("album-night-geometry", 6),
  trackId("album-paper-sun", 1),
  trackId("album-paper-sun", 5),
  trackId("album-tidal", 1),
  trackId("album-slow-static", 3),
  trackId("album-amber-hours", 1),
  trackId("album-understory", 8),
];

const SEED_PLAYLISTS: UserPlaylist[] = [
  {
    id: "playlist-personal-rotation",
    name: "My Rotation",
    description: "Whatever has been on repeat this month.",
    createdAt: "2026-11-12",
    trackIds: [
      trackId("album-signal", 3),
      trackId("album-glasshouse", 5),
      trackId("album-slow-static", 7),
      trackId("album-paper-sun", 2),
      trackId("album-vermilion", 5),
    ],
  },
];

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set) => ({
      likedTrackIds: SEED_LIKES,
      userPlaylists: SEED_PLAYLISTS,
      queue: [],
      recentSearches: [],

      toggleLike: (id) =>
        set((state) => ({
          likedTrackIds: state.likedTrackIds.includes(id)
            ? state.likedTrackIds.filter((liked) => liked !== id)
            : [id, ...state.likedTrackIds],
        })),

      createPlaylist: (name, description) => {
        const id = `playlist-personal-${Date.now().toString(36)}`;
        set((state) => ({
          userPlaylists: [
            {
              id,
              name: name.trim(),
              description: description.trim(),
              trackIds: [],
              createdAt: new Date().toISOString().slice(0, 10),
            },
            ...state.userPlaylists,
          ],
        }));
        return id;
      },

      deletePlaylist: (id) =>
        set((state) => ({
          userPlaylists: state.userPlaylists.filter((playlist) => playlist.id !== id),
        })),

      addTrackToPlaylist: (playlistId, id) =>
        set((state) => ({
          userPlaylists: state.userPlaylists.map((playlist) =>
            playlist.id === playlistId && !playlist.trackIds.includes(id)
              ? { ...playlist, trackIds: [...playlist.trackIds, id] }
              : playlist,
          ),
        })),

      removeTrackFromPlaylist: (playlistId, id) =>
        set((state) => ({
          userPlaylists: state.userPlaylists.map((playlist) =>
            playlist.id === playlistId
              ? { ...playlist, trackIds: playlist.trackIds.filter((track) => track !== id) }
              : playlist,
          ),
        })),

      addToQueue: (id) => set((state) => ({ queue: [...state.queue, id] })),

      removeFromQueueAt: (index) =>
        set((state) => ({ queue: state.queue.filter((_, position) => position !== index) })),

      clearQueue: () => set({ queue: [] }),

      addRecentSearch: (term) =>
        set((state) => {
          const trimmed = term.trim();
          if (!trimmed) return state;
          return {
            recentSearches: [
              trimmed,
              ...state.recentSearches.filter(
                (entry) => entry.toLowerCase() !== trimmed.toLowerCase(),
              ),
            ].slice(0, 6),
          };
        }),

      clearRecentSearches: () => set({ recentSearches: [] }),
    }),
    { name: "veyra.library", version: 1 },
  ),
);
