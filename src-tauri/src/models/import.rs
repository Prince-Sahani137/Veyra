//! Playlist import payloads shared by the Spotify and file importers.
//!
//! Everything here is provider-agnostic: the Spotify reader fills the same
//! structures that the JSON/CSV parsers produce, and the matcher resolves both
//! through the shared catalogue matcher.

use serde::{Deserialize, Serialize};

/// One track as it appears in an external playlist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportTrack {
    pub source: String,
    pub source_ref: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub isrc: Option<String>,
    pub duration_ms: u64,
    pub added_at: Option<String>,
}

/// One playlist from Spotify or a file, before it becomes a Veyra playlist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPlaylist {
    pub source: String,
    pub source_ref: String,
    pub name: String,
    pub description: String,
    pub snapshot_id: Option<String>,
    pub tracks: Vec<ImportTrack>,
}

/// Everything a Spotify account import can read, plus what it skipped.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyImportData {
    pub playlists: Vec<ImportPlaylist>,
    pub liked: Vec<ImportTrack>,
    pub saved_albums: Vec<String>,
    pub followed_artists: Vec<String>,
    pub skipped_episodes: u64,
    pub skipped_local_files: u64,
    pub skipped_playlists: u64,
    pub cancelled: bool,
}

/// What the user selected in the wizard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSelection {
    /// Spotify playlist ids (or file playlist source refs).
    #[serde(default)]
    pub playlist_refs: Vec<String>,
    #[serde(default)]
    pub liked: bool,
    #[serde(default = "default_true")]
    pub skip_duplicates: bool,
    #[serde(default)]
    pub create_liked_playlist: bool,
}

fn default_true() -> bool {
    true
}

impl Default for ImportSelection {
    fn default() -> Self {
        Self {
            playlist_refs: Vec::new(),
            liked: false,
            skip_duplicates: true,
            create_liked_playlist: false,
        }
    }
}

/// A row that did not resolve to anything playable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnmatchedItem {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub source_ref: String,
}

/// The final import report shown by the wizard.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub playlists: u64,
    pub items: u64,
    pub matched_local: u64,
    pub matched_jamendo: u64,
    pub matched_ytmusic: u64,
    pub unmatched: u64,
    pub skipped_duplicates: u64,
    pub skipped_episodes: u64,
    pub skipped_local_files: u64,
    pub skipped_playlists: u64,
    pub unmatched_items: Vec<UnmatchedItem>,
    pub playlist_ids: Vec<String>,
    pub cancelled: bool,
}

/// Progress emitted through `import:progress` while a job runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    /// `reading`, `matching`, `writing` or `done`.
    pub stage: String,
    pub done: u64,
    pub total: u64,
    pub message: String,
}

/// Readiness for the import screen, including whether the stored Spotify token
/// has the scopes the import needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReadiness {
    pub connected: bool,
    pub can_import: bool,
    pub scopes: Vec<String>,
    pub missing_scopes: Vec<String>,
}

/// One stored imported row, shown greyed in a playlist until it is matched.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedItem {
    pub id: String,
    pub playlist_id: String,
    pub position: u32,
    pub source: String,
    pub source_ref: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub isrc: Option<String>,
    pub duration_ms: u64,
    /// `local`, `jamendo`, `ytmusic` or `unmatched`.
    pub resolved_kind: String,
    /// JSON-encoded `PlayRef` when matched.
    pub resolved_ref: Option<String>,
}
