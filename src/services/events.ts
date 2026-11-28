import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { PlayerSnapshot } from "@/types/models";
import { isTauri } from "@/utils/env";

export const EVENTS = {
  playerState: "player:state",
  playerPosition: "player:position",
} as const;

export interface PositionPayload {
  positionMs: number;
  durationMs: number;
}

/**
 * Subscribes to authoritative playback state. No-op outside Tauri so the same
 * component tree runs in the browser preview and in tests.
 */
export async function onPlayerState(
  handler: (snapshot: PlayerSnapshot) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<PlayerSnapshot>(EVENTS.playerState, (event) => handler(event.payload));
}

export async function onPlayerPosition(
  handler: (payload: PositionPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<PositionPayload>(EVENTS.playerPosition, (event) => handler(event.payload));
}
