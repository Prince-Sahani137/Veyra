use serde::{Deserialize, Serialize};

use crate::providers::types::ProviderTrack;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub track_number: u32,
    pub disc_number: u32,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    pub path: String,
    pub artwork_url: Option<String>,
    pub added_at: String,
    pub updated_at: String,
    pub play_count: u64,
    pub last_played_at: Option<String>,
}

/// User-editable tags written back to a local audio file.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrackMetadataUpdate {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub track_number: u32,
    #[serde(default)]
    pub disc_number: u32,
    pub year: Option<u32>,
    pub genre: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub created_at: String,
    pub updated_at: String,
    pub track_ids: Vec<String>,
    /// Rows stored in `imported_items` (including provider-only queue saves).
    pub imported_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFolder {
    pub path: String,
    pub track_count: u64,
    pub last_scan_at: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub tracks: u64,
    pub albums: u64,
    pub artists: u64,
    pub folders: u64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub folder: String,
    pub scanned: u64,
    pub total: Option<u64>,
    pub errors: u64,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub folder: String,
    pub scanned: u64,
    pub inserted: u64,
    pub updated: u64,
    pub removed: u64,
    pub errors: u64,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrackFilter {
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub liked: Option<bool>,
    pub queue_only: Option<bool>,
    pub ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AlbumSummary {
    pub id: String,
    pub title: String,
    pub artist_id: String,
    pub artist: String,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub artwork_url: Option<String>,
    pub added_at: String,
    pub track_count: u64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AlbumDetails {
    pub album: AlbumSummary,
    pub tracks: Vec<LibraryTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistSummary {
    pub id: String,
    pub name: String,
    pub image_url: Option<String>,
    pub genres: Vec<String>,
    pub track_count: u64,
    pub album_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistDetails {
    pub artist: ArtistSummary,
    pub tracks: Vec<LibraryTrack>,
    pub albums: Vec<AlbumSummary>,
}

/// One row of the persisted play queue. Local rows carry a library id; remote
/// rows carry the provider track payload so they can be re-resolved on play.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QueueEntry {
    pub position: usize,
    /// Library id for local rows, `provider:providerId` for remote rows.
    pub track_id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub artwork_url: Option<String>,
    pub is_local: bool,
    pub provider: Option<String>,
    /// Present only for remote rows. The stream URL is resolved on play.
    pub provider_track: Option<ProviderTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackQueue {
    pub entries: Vec<QueueEntry>,
    pub current_index: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHistoryEntry {
    pub query: String,
    pub created_at: String,
    pub last_used_at: String,
    pub use_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlayHistoryEntry {
    pub id: u64,
    pub track_id: Option<String>,
    pub track: Option<LibraryTrack>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub played_at: String,
    pub ms_played: u64,
    /// True once the play was *counted*: enough of the song was really heard.
    pub completed: bool,
    /// Provider track identifier (`ytmusic:…`) for songs that are not in the library.
    pub source_id: Option<String>,
    /// JSON of the `PlayRef` that replays an online song.
    pub play_ref: Option<String>,
    pub artwork_url: Option<String>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongStat {
    pub key: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork_url: Option<String>,
    pub track_id: Option<String>,
    pub play_ref: Option<String>,
    pub plays: u64,
    pub listened_ms: u64,
    pub last_played_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistStat {
    pub artist: String,
    pub plays: u64,
    pub songs: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumStat {
    pub album: String,
    pub artist: String,
    pub artwork_url: Option<String>,
    pub plays: u64,
    pub listened_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreStat {
    pub genre: String,
    pub plays: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayStats {
    pub total_plays: u64,
    pub total_listened_ms: u64,
    pub unique_songs: u64,
    pub songs: Vec<SongStat>,
    pub artists: Vec<ArtistStat>,
    pub top_albums: Vec<AlbumStat>,
    pub top_genres: Vec<GenreStat>,
    /// Rolling windows measured from the moment stats are requested.
    pub listened_24h_ms: u64,
    pub listened_7d_ms: u64,
    pub listened_30d_ms: u64,
    /// Consecutive UTC calendar days with at least one counted play.
    pub listening_streak_days: u64,
}
