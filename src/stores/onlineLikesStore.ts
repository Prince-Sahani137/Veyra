import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { ProviderTrack } from "@/types/providers";

interface OnlineLikesState {
  /** Liked songs that are not in the library, newest first. Kept as full tracks so they replay. */
  tracks: ProviderTrack[];
  isLiked: (provider: string, id: string) => boolean;
  /** Returns the new liked state. Instant: nothing is downloaded. */
  toggle: (track: ProviderTrack) => boolean;
}

const same = (a: { provider: string; id: string }, b: { provider: string; id: string }) =>
  a.provider === b.provider && a.id === b.id;

/**
 * Liking a YouTube Music song used to download it into the library first,
 * which took seconds. Online likes are saved as metadata instead, so the heart
 * answers at once; "Download" stays a separate, explicit action.
 */
export const useOnlineLikesStore = create<OnlineLikesState>()(
  persist(
    (set, get) => ({
      tracks: [],
      isLiked: (provider, id) => get().tracks.some((track) => same(track, { provider, id })),
      toggle: (track) => {
        const liked = !get().isLiked(track.provider, track.id);
        set((state) => ({
          tracks: liked
            ? [track, ...state.tracks]
            : state.tracks.filter((entry) => !same(entry, track)),
        }));
        return liked;
      },
    }),
    { name: "veyra.online-likes", version: 1 },
  ),
);

export function useIsOnlineLiked(provider: string, id: string): boolean {
  return useOnlineLikesStore((state) => state.tracks.some((track) => same(track, { provider, id })));
}
