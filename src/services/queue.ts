import { call } from "@/services/ipc";
import type { PlayRef } from "@/types/models";
import type { Playlist } from "@/types/library";
export const queueService = {
  list: () => call("queue_list"),
  add: (trackIds: string[]) => call("queue_add", { trackIds }),
  addRefs: (refs: PlayRef[]) => call("queue_add_refs", { refs }),
  playNext: (trackIds: string[]) => call("queue_play_next", { trackIds }),
  removeAt: (index: number) => call("queue_remove_at", { index }),
  clear: () => call("queue_clear"),
  reorder: (from: number, to: number) => call("queue_reorder", { from, to }),
  replaceRefs: (refs: PlayRef[], currentIndex: number | null) =>
    call("queue_replace_refs", { refs, currentIndex }),
  shuffle: () => call("queue_shuffle"),
  saveAsPlaylist: (name: string, description = "Saved from the queue"): Promise<Playlist> =>
    call("queue_save_as_playlist", { name, description }),
};
