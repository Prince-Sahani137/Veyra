//! Home recommendation payloads shared with the frontend.
//!
//! Shelf payloads are cached as JSON, so every type here is serialisable and
//! round-trips through the database unchanged.

use serde::{Deserialize, Serialize};

use crate::models::library::AlbumSummary;
use crate::models::player::PlayRef;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendedTrack {
    /// Stable key: the library id for local rows, `provider:providerId` for remote rows.
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub artwork_url: Option<String>,
    pub provider: String,
    pub is_local: bool,
    /// Sent straight back to `player_play_refs`; remote stream URLs resolve on play.
    pub reference: PlayRef,
}

impl RecommendedTrack {
    pub fn key(&self) -> String {
        match &self.reference {
            PlayRef::Local { track_id } => format!("local:{track_id}"),
            PlayRef::Provider { track } => format!("{}:{}", track.provider.as_str(), track.id),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shelf {
    pub key: String,
    /// `mix`, `quick-picks`, `because`, `mixes`, `albums`, `sound`.
    pub kind: String,
    pub title: String,
    pub subtitle: Option<String>,
    /// `local` or `online`; shown as a small label beside the shelf title.
    pub label: String,
    pub tracks: Vec<RecommendedTrack>,
    pub albums: Vec<AlbumSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shelves {
    pub generated_at: i64,
    pub mode: String,
    pub cold_start: bool,
    pub shelves: Vec<Shelf>,
}

impl Shelves {
    pub fn is_empty(&self) -> bool {
        self.shelves.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendStatus {
    pub mode: String,
    pub lastfm_configured: bool,
    pub last_generated_at: Option<i64>,
    pub refreshing: bool,
    /// Which similarity/resolve sources this mode may use.
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimilarArtist {
    pub name: String,
    pub mbid: Option<String>,
    pub score: u32,
}
