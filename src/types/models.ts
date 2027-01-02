/** Mirrors the Rust DTOs in `src-tauri/src/models`. Keep both in sync. */

import type { ProviderTrack } from "@/types/providers";

export type PlaybackStatus = "idle" | "paused" | "playing" | "buffering";
export type RepeatMode = "off" | "all" | "one";

/** Mirrors `models::player::PlayRef`: a local row or a provider track. */
export type PlayRef =
  | { kind: "local"; trackId: string }
  | { kind: "provider"; track: ProviderTrack };

export interface TrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  artworkUrl: string | null;
  durationMs: number;
  provider: string;
  isLocal: boolean;
  /** Present when the playing provider requires visible attribution. */
  licenseName?: string | null;
  licenseUrl?: string | null;
  attribution?: string | null;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
}

export type NormalizationMode = "off" | "track" | "album";

/** Mirrors `src-tauri/src/models/audio.rs`. */
export interface AudioSettings {
  eqEnabled: boolean;
  eqPreampDb: number;
  /** Ten gains in dB, ordered 31 Hz → 16 kHz. */
  eqBands: number[];
  normalization: NormalizationMode;
  /** Fade-out/fade-in at track boundaries, 0–12000 ms. */
  crossfadeMs: number;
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
  outputDevice: AudioDeviceInfo | null;
  gapless: boolean;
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
  downloadsDir: string;
}

/** Mirrors `commands::desktop::DesktopBackdrop`: the window's crop of the Lerp wallpaper. */
export interface DesktopBackdrop {
  /** Revisioned `veyra:` wallpaper URL, or null when Lerp has no readable wallpaper. */
  url: string | null;
  revision: string;
  /** Window offset inside the monitor and monitor size, in CSS pixels. */
  originX: number;
  originY: number;
  width: number;
  height: number;
}
