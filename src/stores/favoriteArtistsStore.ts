import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface FavoriteArtist {
  name: string;
  imageUrl: string | null;
  addedAt: string;
}

interface FavoriteArtistsState {
  artists: FavoriteArtist[];
  isFavorite: (name: string) => boolean;
  toggle: (name: string, imageUrl: string | null) => boolean;
}

const key = (name: string) => name.trim().toLowerCase();

/** Online (YouTube Music) artists the listener saved; shown on the Artists page. */
export const useFavoriteArtistsStore = create<FavoriteArtistsState>()(
  persist(
    (set, get) => ({
      artists: [],
      isFavorite: (name) => get().artists.some((artist) => key(artist.name) === key(name)),
      toggle: (name, imageUrl) => {
        const exists = get().isFavorite(name);
        set((state) => ({
          artists: exists
            ? state.artists.filter((artist) => key(artist.name) !== key(name))
            : [...state.artists, { name: name.trim(), imageUrl, addedAt: new Date().toISOString() }],
        }));
        return !exists;
      },
    }),
    { name: "veyra.favorite-artists", version: 1 },
  ),
);
