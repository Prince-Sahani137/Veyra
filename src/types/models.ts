/** Mirrors the Rust DTOs in `src-tauri/src/models`. Keep both in sync. */

export type PlaybackStatus = "idle" | "paused" | "playing" | "buffering";
export type RepeatMode = "off" | "all" | "one";

export interface TrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  artworkUrl: string | null;
  durationMs: number;
  provider: string;
  isLocal: boolean;
}

export interface PlayerSnapshot {
  status: PlaybackStatus;
  track: TrackSummary | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  queueLen: number;
  queueIndex: number | null;
  source: string | null;
}

export interface AppInfo {
  name: string;
  version: string;
  identifier: string;
  description: string;
  homepage: string;
  platform: string;
  discordConfigured: boolean;
}

export interface AppPaths {
  configDir: string;
  dataDir: string;
  cacheDir: string;
  logDir: string;
}
