import { create } from "zustand";

import { call, IpcError, toIpcError } from "@/services/ipc";
import type { PlayerSnapshot } from "@/types/models";
import { isTauri } from "@/utils/env";

/**
 * Honest empty state: the engine reports `idle` with no track until Milestone 4.
 * The UI disables transport controls from this snapshot rather than faking one.
 */
export const IDLE_SNAPSHOT: PlayerSnapshot = {
  status: "idle",
  track: null,
  positionMs: 0,
  durationMs: 0,
  volume: 0.8,
  muted: false,
  shuffle: false,
  repeat: "off",
  queueLen: 0,
  queueIndex: null,
  source: null,
};

type Status = "loading" | "ready" | "error";

interface PlayerStore {
  snapshot: PlayerSnapshot;
  status: Status;
  connected: boolean;
  error: IpcError | null;
  refresh: () => Promise<void>;
  apply: (snapshot: PlayerSnapshot) => void;
}

export const usePlayerStore = create<PlayerStore>()((set) => ({
  snapshot: IDLE_SNAPSHOT,
  status: "loading",
  connected: false,
  error: null,

  refresh: async () => {
    if (!isTauri()) {
      set({ snapshot: IDLE_SNAPSHOT, status: "ready", connected: false, error: null });
      return;
    }

    set({ status: "loading" });
    try {
      const snapshot = await call("player_get_state");
      set({ snapshot, status: "ready", connected: true, error: null });
    } catch (error) {
      set({ status: "error", connected: false, error: toIpcError(error) });
    }
  },

  apply: (snapshot) => set({ snapshot, status: "ready", connected: true, error: null }),
}));
