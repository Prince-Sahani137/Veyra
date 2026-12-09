import { call } from "@/services/ipc";
export const historyService = {
  searches: () => call("search_history_list"),
  addSearch: (query: string) => call("search_history_add", { query }),
  clearSearches: () => call("search_history_clear"),
  played: (limit = 100, offset = 0) => call("history_list", { limit, offset }),
  recordPlayed: (trackId: string, msPlayed = 0, completed = false) => call("history_record", { trackId, msPlayed, completed }),
  clearPlayed: () => call("history_clear"),
  recordingEnabled: () => call("history_enabled_get"),
  setRecordingEnabled: (enabled: boolean) => call("history_enabled_set", { enabled }),
  stats: (limit = 100) => call("stats_get", { limit }),
};
