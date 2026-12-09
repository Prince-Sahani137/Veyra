//! The now-playing message the Android media session receives.
//!
//! Kept free of any JNI or Tauri types so the mapping from the engine's
//! [`PlayerSnapshot`] to the JSON that Kotlin parses is covered by ordinary
//! `cargo test` on a desktop machine. The Kotlin counterpart is
//! `PlaybackInfo.kt`; keep the field names in sync.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use serde::Serialize;

use crate::models::player::{PlaybackStatus, PlayerSnapshot};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPayload {
    /// One of `idle`, `paused`, `playing`, `buffering`.
    pub status: &'static str,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub position_ms: u64,
    /// Absolute file path or `https://` URL for the lock-screen artwork.
    pub artwork: Option<String>,
}

pub fn status_name(snapshot: &PlayerSnapshot) -> &'static str {
    match (&snapshot.track, snapshot.status) {
        (None, _) | (Some(_), PlaybackStatus::Idle) => "idle",
        (Some(_), PlaybackStatus::Paused) => "paused",
        (Some(_), PlaybackStatus::Playing) => "playing",
        (Some(_), PlaybackStatus::Buffering) => "buffering",
    }
}

pub fn build(snapshot: &PlayerSnapshot, artwork: Option<String>) -> SessionPayload {
    let track = snapshot.track.as_ref();
    SessionPayload {
        status: status_name(snapshot),
        title: track.map(|t| t.title.clone()).unwrap_or_default(),
        artist: track.map(|t| t.artist.clone()).unwrap_or_default(),
        album: track.and_then(|t| t.album.clone()),
        duration_ms: if snapshot.duration_ms > 0 {
            snapshot.duration_ms
        } else {
            track.map_or(0, |t| t.duration_ms)
        },
        position_ms: snapshot.position_ms,
        artwork,
    }
}

/// Extracts the 64-hex content hash from one of Veyra's own artwork URLs
/// (`veyra://artwork/<hash>`, `veyra://localhost/artwork/<hash>.webp`,
/// `http://veyra.localhost/artwork/<hash>`). Returns `None` for anything else,
/// including remote URLs, so callers can tell the two kinds apart.
pub fn artwork_hash(url: &str) -> Option<&str> {
    if !(url.starts_with("veyra:") || url.starts_with("http://veyra.localhost")) {
        return None;
    }
    let name = url.rsplit('/').next()?;
    let hash = name.strip_suffix(".webp").unwrap_or(name);
    (hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())).then_some(hash)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::player::TrackSummary;

    const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn track() -> TrackSummary {
        TrackSummary {
            id: "t1".into(),
            title: "Dawn".into(),
            artist: "Aster".into(),
            album: Some("Morning".into()),
            artwork_url: None,
            duration_ms: 200_000,
            provider: "local".into(),
            is_local: true,
            license_name: None,
            license_url: None,
            attribution: None,
        }
    }

    fn snapshot(status: PlaybackStatus, with_track: bool) -> PlayerSnapshot {
        PlayerSnapshot {
            status,
            track: with_track.then(track),
            position_ms: 1_500,
            duration_ms: 0,
            ..PlayerSnapshot::default()
        }
    }

    #[test]
    fn no_track_is_idle_whatever_the_status() {
        assert_eq!(
            status_name(&snapshot(PlaybackStatus::Playing, false)),
            "idle"
        );
    }

    #[test]
    fn maps_every_status_when_a_track_is_loaded() {
        assert_eq!(status_name(&snapshot(PlaybackStatus::Idle, true)), "idle");
        assert_eq!(
            status_name(&snapshot(PlaybackStatus::Paused, true)),
            "paused"
        );
        assert_eq!(
            status_name(&snapshot(PlaybackStatus::Playing, true)),
            "playing"
        );
        assert_eq!(
            status_name(&snapshot(PlaybackStatus::Buffering, true)),
            "buffering"
        );
    }

    #[test]
    fn falls_back_to_the_track_duration() {
        let payload = build(&snapshot(PlaybackStatus::Playing, true), None);
        assert_eq!(payload.duration_ms, 200_000);
        assert_eq!(payload.position_ms, 1_500);
        assert_eq!(payload.title, "Dawn");
        assert_eq!(payload.album.as_deref(), Some("Morning"));
    }

    #[test]
    fn serializes_with_the_keys_kotlin_reads() {
        let payload = build(
            &snapshot(PlaybackStatus::Paused, true),
            Some("/a/b.webp".into()),
        );
        let json = serde_json::to_value(&payload).unwrap();
        for key in [
            "status",
            "title",
            "artist",
            "album",
            "durationMs",
            "positionMs",
            "artwork",
        ] {
            assert!(json.get(key).is_some(), "missing key {key}");
        }
        assert_eq!(json["status"], "paused");
    }

    #[test]
    fn recognises_local_artwork_urls_only() {
        assert_eq!(artwork_hash(&format!("veyra://artwork/{HASH}")), Some(HASH));
        assert_eq!(
            artwork_hash(&format!("veyra://localhost/artwork/{HASH}.webp")),
            Some(HASH)
        );
        assert_eq!(
            artwork_hash(&format!("http://veyra.localhost/artwork/{HASH}")),
            Some(HASH)
        );
        assert_eq!(artwork_hash("https://i.ytimg.com/vi/x/hq.jpg"), None);
        assert_eq!(artwork_hash("veyra://artwork/not-a-hash"), None);
    }
}
