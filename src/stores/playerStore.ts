import { create } from "zustand";
import { playerService } from "@/services/player";
import { demoPlayer } from "@/services/demoPlayer";
import { call, IpcError, toIpcError } from "@/services/ipc";
import type { PlayerSnapshot, PlayRef, RepeatMode } from "@/types/models";
import { isDemoEnabled, isTauri } from "@/utils/env";
import { useToastStore } from "@/stores/toastStore";
import { useUiStore } from "@/stores/uiStore";
import { humanizeError } from "@/types/errors";
import { offerLocalCopy } from "@/utils/decodeFix";

export const IDLE_SNAPSHOT: PlayerSnapshot = {
  status: "idle", track: null, positionMs: 0, durationMs: 0, volume: 0.8,
  muted: false, shuffle: false, repeat: "off", queueLen: 0, queueIndex: null, source: null, outputDevice: null, gapless: true,
};

interface PlayerStore {
  snapshot: PlayerSnapshot;
  status: "loading" | "ready" | "error";
  connected: boolean;
  error: IpcError | null;
  pending: boolean;
  refresh: () => Promise<void>;
  apply: (snapshot: PlayerSnapshot) => void;
  reportError: (error: unknown) => void;
  setPosition: (positionMs: number, durationMs: number) => void;
  playTrack: (trackId: string) => Promise<void>;
  playQueue: (index: number) => Promise<void>;
  playContext: (trackIds: string[], index?: number) => Promise<void>;
  playRefs: (refs: PlayRef[], index?: number) => Promise<void>;
  toggle: () => Promise<void>;
  stop: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  toggleMuted: () => Promise<void>;
  setShuffle: (shuffle: boolean) => Promise<boolean>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
}

export const usePlayerStore = create<PlayerStore>()((set, get) => {
  const command = async (action: () => Promise<PlayerSnapshot>) => {
    if (get().pending) return;
    set({ pending: true });
    try {
      get().apply(await action());
    } catch (error) {
      get().reportError(error);
      await get().refresh();
    } finally {
      set({ pending: false });
    }
  };
  return {
    snapshot: IDLE_SNAPSHOT, status: "loading", connected: false, error: null, pending: false,
    refresh: async () => {
      if (isDemoEnabled()) {
        set({
          snapshot: demoPlayer.getSnapshot(),
          status: "ready",
          connected: true,
          error: null,
        });
        return;
      }
      if (!isTauri()) {
        set({ status: "ready", connected: false, error: null });
        return;
      }
      try {
        const snapshot = await call("player_get_state");
        set({ snapshot, status: "ready", connected: true, error: null });
      } catch (error) {
        set({ status: "error", connected: false, error: toIpcError(error) });
      }
    },
    apply: (snapshot) => set({ snapshot, status: "ready", connected: true, error: null }),
    reportError: (error) => {
      const typed = toIpcError(error);
      const previous = get().error;
      const duplicate = previous?.code === typed.code && previous.message === typed.message
        && previous.retryable === typed.retryable && previous.detail === typed.detail;
      set({ error: typed });
      if (!duplicate) {
        if (typed.code === "AUDIO_DECODE" && offerLocalCopy(get().snapshot.track)) return;
        const prefix = humanizeError(typed.code);
        const detail = typed.message.trim();
        useToastStore.getState().push(detail && detail !== prefix ? `${prefix} ${detail}` : prefix);
      }
    },
    setPosition: (positionMs, durationMs) => set((state) => ({
      snapshot: { ...state.snapshot, positionMs, durationMs },
    })),
    playTrack: async (trackId) => command(() => playerService.playTrack(trackId)),
    playQueue: async (index) => command(() => playerService.playQueue(index)),
    playContext: async (trackIds, index = 0) => command(() => playerService.playContext(trackIds, index)),
    playRefs: async (refs, index = 0) => command(() => playerService.playRefs(refs, index)),
    toggle: async () => command(() => playerService.toggle()),
    stop: async () => command(() => playerService.stop()),
    next: async () => command(() => playerService.next()),
    previous: async () => command(() => playerService.previous()),
    seek: async (positionMs) => command(() => playerService.seek(positionMs)),
    setVolume: async (volume) => {
      useUiStore.getState().setVolume(volume);
      await command(() => playerService.setVolume(volume));
    },
    toggleMuted: async () => {
      const muted = !get().snapshot.muted;
      useUiStore.setState({ muted });
      await command(() => playerService.setMuted(muted));
    },
    setShuffle: async (shuffle) => {
      await command(() => playerService.setShuffle(shuffle));
      return get().snapshot.shuffle === shuffle;
    },
    toggleShuffle: async () => command(() => playerService.setShuffle(!get().snapshot.shuffle)),
    cycleRepeat: async () => {
      const next: RepeatMode = { off: "all", all: "one", one: "off" }[get().snapshot.repeat] as RepeatMode;
      await command(() => playerService.setRepeat(next));
    },
  };
});
