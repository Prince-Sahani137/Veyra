import type { AlbumSummary } from "@/types/library";
import type { PlayRef } from "@/types/models";

/** Mirrors `models::recommend`. */
export interface RecommendedTrack {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number;
  artworkUrl: string | null;
  provider: string;
  isLocal: boolean;
  /** Pass the whole shelf's references to `player_play_refs`. */
  reference: PlayRef;
}

export type ShelfKind =
  | "daily-mix"
  | "quick-picks"
  | "because"
  | "sound"
  | "explore-mix"
  | "albums";

export interface Shelf {
  key: string;
  kind: ShelfKind;
  title: string;
  subtitle: string | null;
  label: "local" | "online";
  tracks: RecommendedTrack[];
  albums: AlbumSummary[];
}

export interface Shelves {
  generatedAt: number;
  mode: "local" | "online";
  coldStart: boolean;
  shelves: Shelf[];
}

export interface RecommendStatus {
  mode: "local" | "online";
  lastfmConfigured: boolean;
  lastGeneratedAt: number | null;
  refreshing: boolean;
  sources: string[];
}
