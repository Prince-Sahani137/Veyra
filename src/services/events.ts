import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { PlayerSnapshot, TrackSummary } from "@/types/models";
import type { ScanProgress } from "@/types/library";
import type { DownloadProgress, SpotifyAuthResult } from "@/types/providers";
import type { Shelves } from "@/types/recommend";
import type { ImportProgress, ImportReport } from "@/types/import";
import { isTauri } from "@/utils/env";

export const EVENTS = {
  playerState: "player:state",
  playerPosition: "player:position",
  playerError: "player:error",
  playerQueueEnded: "player:queue-ended",
  libraryScan: "library:scan",
  libraryChanged: "library:changed",
  spotifyAuth: "provider:spotify-auth",
  spotifyPlaybackAuth: "provider:spotify-playback-auth",
  providerDownload: "provider:download",
  recommendUpdated: "recommend:updated",
  importProgress: "import:progress",
  importDone: "import:done",
} as const;

export interface PositionPayload {
  positionMs: number;
  durationMs: number;
}

export interface QueueEndedPayload {
  track: TrackSummary | null;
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

export async function onPlayerError(handler: (error: unknown) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<unknown>(EVENTS.playerError, (event) => handler(event.payload));
}

export async function onLibraryScan(handler: (progress: ScanProgress) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<ScanProgress>(EVENTS.libraryScan, (event) => handler(event.payload));
}

export async function onLibraryChanged(handler: () => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen(EVENTS.libraryChanged, handler);
}

export async function onPlayerPosition(
  handler: (payload: PositionPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<PositionPayload>(EVENTS.playerPosition, (event) => handler(event.payload));
}

/** Fires once when a non-repeating queue reaches its natural end. */
export async function onQueueEnded(
  handler: (payload: QueueEndedPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<QueueEndedPayload>(EVENTS.playerQueueEnded, (event) => handler(event.payload));
}

/** Fires once when the Spotify browser sign-in finishes or fails. */
export async function onSpotifyAuth(handler: (result: SpotifyAuthResult) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<SpotifyAuthResult>(EVENTS.spotifyAuth, (event) => handler(event.payload));
}

/** Fires once when the Spotify playback device-code sign-in finishes or fails. */
export async function onSpotifyPlaybackAuth(handler: (result: SpotifyAuthResult) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<SpotifyAuthResult>(EVENTS.spotifyPlaybackAuth, (event) => handler(event.payload));
}

/** Progress for a provider download (`provider:download`). */
export async function onProviderDownload(
  handler: (progress: DownloadProgress) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<DownloadProgress>(EVENTS.providerDownload, (event) => handler(event.payload));
}

/** Emitted after a recommendation refresh finishes, with the new shelves. */
export async function onRecommendUpdated(
  handler: (shelves: Shelves) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<Shelves>(EVENTS.recommendUpdated, (event) => handler(event.payload));
}

export async function onImportProgress(
  handler: (progress: ImportProgress) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<ImportProgress>(EVENTS.importProgress, (event) => handler(event.payload));
}

export async function onImportDone(
  handler: (report: ImportReport) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<ImportReport>(EVENTS.importDone, (event) => handler(event.payload));
}
