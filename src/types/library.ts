import type { ProviderTrack } from "@/types/providers";

export interface LibraryTrack {
  id: string; title: string; artist: string; album: string; albumArtist: string;
  trackNumber: number; discNumber: number; year: number | null; genre: string | null;
  durationMs: number; path: string; artworkUrl: string | null; addedAt: string; updatedAt: string;
  playCount: number; lastPlayedAt: string | null;
}
export interface TrackFilter { artist?: string; album?: string; albumArtist?: string; genre?: string; year?: number; liked?: boolean; queueOnly?: boolean; ids?: string[]; }
export interface TrackQuery { query?: string; sort?: "title" | "artist" | "album" | "duration" | "recent" | "plays" | "last_played" | "year"; page?: number; pageSize?: number; filter?: TrackFilter; }
export interface AlbumSummary { id: string; title: string; artistId: string; artist: string; year: number | null; genre: string | null; artworkUrl: string | null; addedAt: string; trackCount: number; durationMs: number; }
export interface ArtistSummary { id: string; name: string; imageUrl: string | null; genres: string[]; trackCount: number; albumCount: number; }
export interface Playlist { id: string; name: string; description: string; createdAt: string; updatedAt: string; trackIds: string[]; importedCount: number; }
export interface TrackMetadataUpdate {
  title: string; artist: string; album: string; albumArtist: string;
  trackNumber: number; discNumber: number; year: number | null; genre: string | null;
}
export interface LibraryFolder { path: string; trackCount: number; lastScanAt: string | null; status: string; }
export interface LibraryStats { tracks: number; albums: number; artists: number; folders: number; durationMs: number; }
export interface ScanProgress { folder: string; scanned: number; total: number | null; errors: number; state: "scanning" | "ready" | "cancelled" | "error"; }
export interface QueueEntry { position: number; trackId: string; title: string; artist: string; album: string | null; durationMs: number; artworkUrl: string | null; isLocal: boolean; provider: string | null; providerTrack: ProviderTrack | null; }
export interface QueueSnapshot { entries: QueueEntry[]; currentIndex: number | null; }
export interface SearchHistoryEntry { query: string; createdAt: string; lastUsedAt: string; useCount: number; }
export interface PlayHistoryEntry { id: number; trackId: string | null; track: LibraryTrack | null; title: string; artist: string; album: string; playedAt: string; msPlayed: number; completed: boolean; sourceId?: string | null; playRef?: string | null; artworkUrl?: string | null; durationMs?: number; }
export interface SongStat { key: string; title: string; artist: string; album: string; artworkUrl: string | null; trackId: string | null; playRef: string | null; plays: number; listenedMs: number; lastPlayedAt: string; }
export interface ArtistStat { artist: string; plays: number; songs: number; }
export interface AlbumStat { album: string; artist: string; artworkUrl: string | null; plays: number; listenedMs: number; }
export interface GenreStat { genre: string; plays: number; }
export interface PlayStats {
  totalPlays: number; totalListenedMs: number; uniqueSongs: number;
  songs: SongStat[]; artists: ArtistStat[];
  topAlbums: AlbumStat[]; topGenres: GenreStat[];
  listened24hMs: number; listened7dMs: number; listened30dMs: number;
  listeningStreakDays: number;
}
