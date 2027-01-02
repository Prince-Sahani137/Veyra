//! Playback data transfer objects.
//!
//! Snapshots are produced by the authoritative audio engine.

use serde::{Deserialize, Serialize};

use crate::audio::backend::AudioDeviceInfo;
use crate::providers::types::ProviderTrack;

/// A playable reference used to queue mixed local and provider results.
///
/// Local refs resolve from the library; provider refs resolve a stream URL
/// when the context starts. The frontend sends this shape to `player_play_refs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PlayRef {
    Local { track_id: String },
    Provider { track: Box<ProviderTrack> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackStatus {
    #[default]
    Idle,
    Paused,
    Playing,
    Buffering,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepeatMode {
    #[default]
    Off,
    All,
    One,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ShuffleStyle {
    #[default]
    Random,
    Balanced,
    Fresh,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackSummary {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub duration_ms: u64,
    pub provider: String,
    pub is_local: bool,
    /// Present for provider tracks that carry a licence the UI must show.
    pub license_name: Option<String>,
    pub license_url: Option<String>,
    pub attribution: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSnapshot {
    pub status: PlaybackStatus,
    pub track: Option<TrackSummary>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume: f32,
    pub muted: bool,
    pub shuffle: bool,
    pub repeat: RepeatMode,
    pub queue_len: usize,
    pub queue_index: Option<usize>,
    /// Human-readable audio origin, e.g. "Local library" or "Jamendo".
    pub source: Option<String>,
    pub output_device: Option<AudioDeviceInfo>,
    pub gapless: bool,
}

impl Default for PlayerSnapshot {
    fn default() -> Self {
        Self {
            status: PlaybackStatus::Idle,
            track: None,
            position_ms: 0,
            duration_ms: 0,
            volume: 0.8,
            muted: false,
            shuffle: false,
            repeat: RepeatMode::Off,
            queue_len: 0,
            queue_index: None,
            source: None,
            output_device: None,
            gapless: true,
        }
    }
}

impl PlayerSnapshot {
    #[allow(dead_code)] // asserted in tests; used by the tray and MPRIS in Milestone 7
    pub fn is_idle(&self) -> bool {
        self.status == PlaybackStatus::Idle && self.track.is_none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_snapshot_is_idle() {
        let snapshot = PlayerSnapshot::default();
        assert!(snapshot.is_idle());
        assert_eq!(snapshot.status, PlaybackStatus::Idle);
        assert!(snapshot.track.is_none());
    }

    #[test]
    fn serializes_to_camel_case() {
        let json = serde_json::to_value(PlayerSnapshot::default()).expect("serialize");
        assert_eq!(json["positionMs"], 0);
        assert_eq!(json["queueIndex"], serde_json::Value::Null);
        assert_eq!(json["repeat"], "off");
        assert_eq!(json["outputDevice"], serde_json::Value::Null);
        assert_eq!(json["gapless"], true);
    }
}
