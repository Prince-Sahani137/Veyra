import { call } from "@/services/ipc";
import { demoPlayer } from "@/services/demoPlayer";
import type { PlayerSnapshot, PlayRef, RepeatMode } from "@/types/models";
import { isDemoEnabled } from "@/utils/env";

/** Every transport action returns the authoritative player snapshot. */
const nativePlayer = {
  playTrack: (trackId: string): Promise<PlayerSnapshot> => call("player_play_track", { trackId }),
  playQueue: (index: number): Promise<PlayerSnapshot> => call("player_play_queue", { index }),
  playContext: (trackIds: string[], index = 0): Promise<PlayerSnapshot> =>
    call("player_play_context", { trackIds, index }),
  playRefs: (refs: PlayRef[], index = 0): Promise<PlayerSnapshot> =>
    call("player_play_refs", { refs, index }),
  pause: (): Promise<PlayerSnapshot> => call("player_pause"),
  resume: (): Promise<PlayerSnapshot> => call("player_resume"),
  toggle: (): Promise<PlayerSnapshot> => call("player_toggle"),
  stop: (): Promise<PlayerSnapshot> => call("player_stop"),
  next: (): Promise<PlayerSnapshot> => call("player_next"),
  previous: (): Promise<PlayerSnapshot> => call("player_previous"),
  seek: (positionMs: number): Promise<PlayerSnapshot> => call("player_seek", { positionMs }),
  setVolume: (volume: number): Promise<PlayerSnapshot> => call("player_set_volume", { volume }),
  setMuted: (muted: boolean): Promise<PlayerSnapshot> => call("player_set_muted", { muted }),
  setShuffle: (shuffle: boolean): Promise<PlayerSnapshot> => call("player_set_shuffle", { shuffle }),
  setRepeat: (repeat: RepeatMode): Promise<PlayerSnapshot> => call("player_set_repeat", { repeat }),
  // No-op in native; demo player uses this for queue-end detection.
  subscribe: (): (() => void) => () => undefined,
};

/**
 * The browser preview swaps in a client-side simulation so every transport
 * control is real. The native app always talks to the Rust engine.
 */
export const playerService = isDemoEnabled() ? demoPlayer : nativePlayer;
