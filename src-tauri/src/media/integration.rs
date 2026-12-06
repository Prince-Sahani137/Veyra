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

pub struct MediaIntegration {
    controls: Mutex<MediaControls>,
    last_track: Mutex<Option<String>>,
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
            last_track: Mutex::new(None),
        })
    }

    /// Call on player state changes (not on every position tick).
    pub fn update(&self, snapshot: &PlayerSnapshot) {
        let mut controls = self.controls.lock().unwrap_or_else(|p| p.into_inner());
        let mut last = self.last_track.lock().unwrap_or_else(|p| p.into_inner());
        let track_id = snapshot.track.as_ref().map(|t| t.id.clone());
        if *last != track_id {
            *last = track_id;
            let result = match &snapshot.track {
                Some(track) => {
                    let cover = track
                        .artwork_url
                        .as_deref()
                        .filter(|url| url.starts_with("https://"));
                    controls.set_metadata(MediaMetadata {
                        title: Some(&track.title),
                        artist: Some(&track.artist),
                        album: track.album.as_deref(),
                        cover_url: cover,
                        duration: (snapshot.duration_ms > 0)
                            .then(|| Duration::from_millis(snapshot.duration_ms)),
                    })
                }
                None => controls.set_metadata(MediaMetadata::default()),
            };
            if let Err(error) = result {
                tracing::debug!(?error, "could not publish media metadata");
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
