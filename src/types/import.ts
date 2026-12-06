/** Mirrors Rust `models::import`. */
export interface ImportTrack {
  source: string;
  sourceRef: string;
  title: string;
  artist: string;
  album: string | null;
  isrc: string | null;
  durationMs: number;
  addedAt: string | null;
}

export interface ImportPlaylist {
  source: string;
  sourceRef: string;
  name: string;
  description: string;
  snapshotId: string | null;
  tracks: ImportTrack[];
}

export interface SpotifyImportData {
  playlists: ImportPlaylist[];
  liked: ImportTrack[];
  savedAlbums: string[];
  followedArtists: string[];
  skippedEpisodes: number;
  skippedLocalFiles: number;
  skippedPlaylists: number;
  cancelled: boolean;
}

export interface ImportSelection {
  playlistRefs?: string[];
  liked?: boolean;
  skipDuplicates?: boolean;
  createLikedPlaylist?: boolean;
}

export interface UnmatchedItem {
  title: string;
  artist: string;
  album: string | null;
  sourceRef: string;
}

export interface ImportReport {
  playlists: number;
  items: number;
  matchedLocal: number;
  matchedJamendo: number;
  matchedYtmusic: number;
  unmatched: number;
  skippedDuplicates: number;
  skippedEpisodes: number;
  skippedLocalFiles: number;
  skippedPlaylists: number;
  unmatchedItems: UnmatchedItem[];
  playlistIds: string[];
  cancelled: boolean;
}

export interface ImportProgress {
  stage: string;
  done: number;
  total: number;
  message: string;
}

export interface ImportReadiness {
  connected: boolean;
  canImport: boolean;
  scopes: string[];
  missingScopes: string[];
}

export interface ImportedItem {
  id: string;
  playlistId: string;
  position: number;
  source: string;
  sourceRef: string;
  title: string;
  artist: string;
  album: string | null;
  isrc: string | null;
  durationMs: number;
  resolvedKind: string;
  resolvedRef: string | null;
}
