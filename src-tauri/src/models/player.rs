//! Playback data transfer objects.
//!
//! In Milestone 4 these snapshots are produced by the audio engine. Until the
//! engine exists the application reports an honest `Idle` state with no track —
//! the UI disables transport controls rather than faking playback.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "lowercase")]
#[allow(dead_code)] // Paused/Playing/Buffering are produced by the engine in Milestone 4
pub enum PlaybackStatus {
    #[default]
    Idle,
    Paused,
    Playing,
    Buffering,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "lowercase")]
#[allow(dead_code)] // All/One are produced by the engine in Milestone 4
pub enum RepeatMode {
    #[default]
    Off,
    All,
    One,
}

#[derive(Debug, Clone, Serialize)]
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
}

#[derive(Debug, Clone, Serialize)]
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
    }
}
