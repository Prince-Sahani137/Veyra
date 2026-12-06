import { create } from "zustand";
import { persist } from "zustand/middleware";

interface DontRecommendState {
  /** Backend track ids (`local-id` or `provider:id`) the listener never wants suggested. */
  ids: string[];
  add: (id: string) => void;
  remove: (id: string) => void;
  has: (id: string) => boolean;
}

export const useDontRecommendStore = create<DontRecommendState>()(
  persist(
    (set, get) => ({
      ids: [],
      add: (id) => set((state) => (state.ids.includes(id) ? state : { ids: [...state.ids, id] })),
      remove: (id) => set((state) => ({ ids: state.ids.filter((entry) => entry !== id) })),
      has: (id) => get().ids.includes(id),
    }),
    { name: "veyra.dont-recommend", version: 1 },
  ),
);
