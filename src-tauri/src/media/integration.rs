//! Publishes player state to the OS and turns OS events into [`MediaCommand`]s.

use std::ffi::c_void;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};

use super::{MediaCommand, PlayerController};
use crate::models::player::{PlaybackStatus, PlayerSnapshot};
use crate::util::error::AppError;

/// Step used when the OS asks to seek without an amount.
const DEFAULT_SEEK_MS: i64 = 5_000;

#[derive(Debug, Clone, PartialEq, Eq)]
struct PublishedMetadata {
    track_id: String,
    title: String,
    artist: String,
    album: Option<String>,
    artwork_url: Option<String>,
    duration_ms: u64,
}

impl PublishedMetadata {
    fn from_snapshot(snapshot: &PlayerSnapshot) -> Option<Self> {
        let track = snapshot.track.as_ref()?;
        Some(Self {
            track_id: track.id.clone(),
            title: track.title.clone(),
            artist: track.artist.clone(),
            album: track.album.clone(),
            artwork_url: track
                .artwork_url
                .as_deref()
                .filter(|url| is_publishable_cover(url))
                .map(str::to_owned),
            duration_ms: if snapshot.duration_ms > 0 {
                snapshot.duration_ms
            } else {
                track.duration_ms
            },
        })
    }
}

fn is_publishable_cover(url: &str) -> bool {
    // file:// URLs are generated from Veyra's own validated artwork cache
    // path; arbitrary file URLs never pass through that resolver.
    url.starts_with("https://") || url.starts_with("file://")
}

pub struct MediaIntegration {
    controls: Mutex<MediaControls>,
    last_metadata: Mutex<Option<PublishedMetadata>>,
}

impl MediaIntegration {
    /// `hwnd` is required on Windows (the main window handle) and ignored on Linux.
    pub fn new(
        dbus_name: &str,
        display_name: &str,
        hwnd: Option<*mut c_void>,
        controller: Arc<dyn PlayerController>,
    ) -> Result<Self, AppError> {
        let mut controls = MediaControls::new(PlatformConfig {
            dbus_name,
            display_name,
            hwnd,
        })
        .map_err(|error| {
            AppError::unsupported(format!("OS media controls are unavailable: {error:?}"))
        })?;
        controls
            .attach(move |event| {
                if let Some(command) = command_for(&event) {
                    if let Err(error) = controller.handle(command) {
                        tracing::debug!(%error, ?command, "media command not handled");
                    }
                }
            })
            .map_err(|error| {
                AppError::unsupported(format!("could not attach media controls: {error:?}"))
            })?;
        Ok(Self {
            controls: Mutex::new(controls),
            last_metadata: Mutex::new(None),
        })
    }

    /// Call on player state changes (not on every position tick).
    pub fn update(&self, snapshot: &PlayerSnapshot) {
        let next_metadata = PublishedMetadata::from_snapshot(snapshot);
        let mut controls = self.controls.lock().unwrap_or_else(|p| p.into_inner());
        let mut last_metadata = self.last_metadata.lock().unwrap_or_else(|p| p.into_inner());
        if *last_metadata != next_metadata {
            let result = match next_metadata.as_ref() {
                Some(metadata) => controls.set_metadata(MediaMetadata {
                    title: Some(&metadata.title),
                    artist: Some(&metadata.artist),
                    album: metadata.album.as_deref(),
                    cover_url: metadata.artwork_url.as_deref(),
                    duration: (metadata.duration_ms > 0)
                        .then(|| Duration::from_millis(metadata.duration_ms)),
                }),
                None => controls.set_metadata(MediaMetadata::default()),
            };
            match result {
                Ok(()) => *last_metadata = next_metadata,
                Err(error) => {
                    // Do not cache a failed publication; the next player-state
                    // update gets another chance to synchronize the OS metadata.
                    tracing::debug!(?error, "could not publish media metadata");
                }
            }
        }
        if let Err(error) = controls.set_playback(playback_for(snapshot)) {
            tracing::debug!(?error, "could not publish playback state");
        }
    }
}

pub fn playback_for(snapshot: &PlayerSnapshot) -> MediaPlayback {
    let progress = Some(MediaPosition(Duration::from_millis(snapshot.position_ms)));
    match (snapshot.status, &snapshot.track) {
        (_, None) | (PlaybackStatus::Idle, _) => MediaPlayback::Stopped,
        (PlaybackStatus::Playing, _) => MediaPlayback::Playing { progress },
        (PlaybackStatus::Paused | PlaybackStatus::Buffering, _) => {
            MediaPlayback::Paused { progress }
        }
    }
}

/// Maps OS events to commands. Volume, shuffle and `OpenUri` are deliberately
/// ignored: URIs from other apps must never be opened.
pub fn command_for(event: &MediaControlEvent) -> Option<MediaCommand> {
    let signed = |direction: &SeekDirection, ms: i64| match direction {
        SeekDirection::Forward => ms,
        SeekDirection::Backward => -ms,
    };
    Some(match event {
        MediaControlEvent::Play => MediaCommand::Play,
        MediaControlEvent::Pause => MediaCommand::Pause,
        MediaControlEvent::Toggle => MediaCommand::PlayPause,
        MediaControlEvent::Next => MediaCommand::Next,
        MediaControlEvent::Previous => MediaCommand::Previous,
        MediaControlEvent::Stop => MediaCommand::Stop,
        MediaControlEvent::Seek(direction) => {
            MediaCommand::SeekBy(signed(direction, DEFAULT_SEEK_MS))
        }
        MediaControlEvent::SeekBy(direction, amount) => {
            let ms = i64::try_from(amount.as_millis()).unwrap_or(i64::MAX);
            MediaCommand::SeekBy(signed(direction, ms))
        }
        MediaControlEvent::SetPosition(MediaPosition(position)) => {
            MediaCommand::SeekTo(u64::try_from(position.as_millis()).unwrap_or(u64::MAX))
        }
        MediaControlEvent::Raise => MediaCommand::Raise,
        MediaControlEvent::Quit => MediaCommand::Quit,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::player::TrackSummary;

    fn snapshot(status: PlaybackStatus, with_track: bool) -> PlayerSnapshot {
        PlayerSnapshot {
            status,
            track: with_track.then(|| TrackSummary {
                id: "t".into(),
                title: "Song".into(),
                artist: "Artist".into(),
                album: None,
                artwork_url: None,
                duration_ms: 1000,
                provider: "local".into(),
                is_local: true,
                license_name: None,
                license_url: None,
                attribution: None,
            }),
            position_ms: 2500,
            ..Default::default()
        }
    }

    #[test]
    fn metadata_refreshes_when_artwork_or_duration_resolves() {
        let mut initial = snapshot(PlaybackStatus::Playing, true);
        let first = PublishedMetadata::from_snapshot(&initial).unwrap();
        assert_eq!(first.artwork_url, None);
        assert_eq!(first.duration_ms, 1000);

        initial.track.as_mut().unwrap().artwork_url = Some("file:///cache/a.webp".into());
        initial.duration_ms = 200_000;
        let resolved = PublishedMetadata::from_snapshot(&initial).unwrap();
        assert_ne!(
            first, resolved,
            "same track id must refresh when artwork or duration resolves"
        );
        assert_eq!(
            resolved.artwork_url.as_deref(),
            Some("file:///cache/a.webp")
        );
        assert_eq!(resolved.duration_ms, 200_000);
    }

    #[test]
    fn metadata_only_publishes_https_and_file_covers() {
        let mut value = snapshot(PlaybackStatus::Playing, true);
        value.track.as_mut().unwrap().artwork_url = Some("http://insecure.example/a.jpg".into());
        assert_eq!(
            PublishedMetadata::from_snapshot(&value)
                .unwrap()
                .artwork_url,
            None
        );
        value.track.as_mut().unwrap().artwork_url = Some("https://cdn.example/cover.jpg".into());
        assert_eq!(
            PublishedMetadata::from_snapshot(&value)
                .unwrap()
                .artwork_url
                .as_deref(),
            Some("https://cdn.example/cover.jpg")
        );
        assert!(
            PublishedMetadata::from_snapshot(&snapshot(PlaybackStatus::Playing, false)).is_none()
        );
    }

    #[test]
    fn playback_state_mapping() {
        assert_eq!(
            playback_for(&snapshot(PlaybackStatus::Idle, false)),
            MediaPlayback::Stopped
        );
        assert_eq!(
            playback_for(&snapshot(PlaybackStatus::Playing, false)),
            MediaPlayback::Stopped
        );
        let expected = Some(MediaPosition(Duration::from_millis(2500)));
        assert_eq!(
            playback_for(&snapshot(PlaybackStatus::Playing, true)),
            MediaPlayback::Playing { progress: expected }
        );
        assert_eq!(
            playback_for(&snapshot(PlaybackStatus::Buffering, true)),
            MediaPlayback::Paused { progress: expected }
        );
    }

    #[test]
    fn events_map_to_commands_and_unsafe_ones_are_ignored() {
        assert_eq!(
            command_for(&MediaControlEvent::Toggle),
            Some(MediaCommand::PlayPause)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Next),
            Some(MediaCommand::Next)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Seek(SeekDirection::Backward)),
            Some(MediaCommand::SeekBy(-5000))
        );
        assert_eq!(
            command_for(&MediaControlEvent::SeekBy(
                SeekDirection::Forward,
                Duration::from_secs(10)
            )),
            Some(MediaCommand::SeekBy(10_000))
        );
        assert_eq!(
            command_for(&MediaControlEvent::SetPosition(MediaPosition(
                Duration::from_secs(61)
            ))),
            Some(MediaCommand::SeekTo(61_000))
        );
        assert_eq!(
            command_for(&MediaControlEvent::OpenUri("file:///etc/passwd".into())),
            None
        );
        assert_eq!(command_for(&MediaControlEvent::SetVolume(2.0)), None);
        assert_eq!(command_for(&MediaControlEvent::SetShuffle(true)), None);
    }
}
