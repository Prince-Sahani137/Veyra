import { call } from "@/services/ipc";
import type { RecommendStatus, Shelves } from "@/types/recommend";

export const recommendService = {
  shelves: () => call("recommend_shelves"),
  refresh: (force = false) => call("recommend_refresh", { force }),
  status: () => call("recommend_status"),
  setMode: (mode: "local" | "online") => call("recommend_set_mode", { mode }),
  setLastfmKey: (key: string | null) => call("recommend_set_lastfm_key", { key }),
  clearCache: () => call("recommend_clear_cache"),
} as const;

export type { RecommendStatus, Shelves };
