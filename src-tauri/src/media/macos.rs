//! Native macOS Now Playing and media-key integration.
//!
//! This module is compiled only for macOS. Linux MPRIS and Windows SMTC keep
//! using the existing media::integration implementation unchanged.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};

use super::{MediaCommand, PlayerController};
use crate::models::player::{PlaybackStatus, PlayerSnapshot};
use crate::util::error::AppError;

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

pub struct MacOSMediaIntegration {
    controls: Mutex<MediaControls>,
    last_metadata: Mutex<Option<PublishedMetadata>>,
}

impl MacOSMediaIntegration {
    pub fn new(controller: Arc<dyn PlayerController>) -> Result<Self, AppError> {
        // macOS ignores the D-Bus and HWND fields, but Souvlaki 0.9 keeps a
        // single PlatformConfig shape for all supported desktop platforms.
        // Tauri's native AppKit application loop is already running here.
        let mut controls = MediaControls::new(PlatformConfig {
            dbus_name: "veyra",
            display_name: crate::config::identity::APP_NAME,
            hwnd: None,
        })
        .map_err(|error| {
            AppError::unsupported(format!("macOS Now Playing is unavailable: {error:?}"))
        })?;

        controls
            .attach(move |event| {
                if let Some(command) = command_for(&event) {
                    if let Err(error) = controller.handle(command) {
                        tracing::debug!(%error, ?command, "macOS media command not handled");
                    }
                }
            })
            .map_err(|error| {
                AppError::unsupported(format!("could not attach macOS media controls: {error:?}"))
            })?;

        Ok(Self {
            controls: Mutex::new(controls),
            last_metadata: Mutex::new(None),
        })
    }

    /// Publishes track metadata only when one of its visible fields changes.
    /// This also refreshes artwork when Veyra resolves it after playback starts.
    pub fn update(&self, snapshot: &PlayerSnapshot) {
        let next_metadata = snapshot.track.as_ref().map(|track| PublishedMetadata {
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
        });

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
                    // update gets another chance to synchronize Now Playing.
                    tracing::debug!(?error, "could not publish macOS Now Playing metadata");
                }
            }
        }

        if let Err(error) = controls.set_playback(playback_for(snapshot)) {
            tracing::debug!(?error, "could not publish macOS Now Playing playback state");
        }
    }

    /// Clears the track when Veyra exits so macOS does not retain stale metadata.
    pub fn clear(&self) {
        self.update(&PlayerSnapshot::default());
    }
}

fn is_publishable_cover(url: &str) -> bool {
    // file:// URLs are generated from Veyra's own validated artwork cache
    // path; arbitrary file URLs never pass through that resolver.
    url.starts_with("https://") || url.starts_with("file://")
}

fn playback_for(snapshot: &PlayerSnapshot) -> MediaPlayback {
    let progress = Some(MediaPosition(Duration::from_millis(snapshot.position_ms)));
    match (snapshot.status, &snapshot.track) {
        (_, None) | (PlaybackStatus::Idle, _) => MediaPlayback::Stopped,
        (PlaybackStatus::Playing, _) => MediaPlayback::Playing { progress },
        (PlaybackStatus::Paused | PlaybackStatus::Buffering, _) => {
            MediaPlayback::Paused { progress }
        }
    }
}

fn command_for(event: &MediaControlEvent) -> Option<MediaCommand> {
    let signed = |direction: &SeekDirection, milliseconds: i64| match direction {
        SeekDirection::Forward => milliseconds,
        SeekDirection::Backward => -milliseconds,
    };

    Some(match event {
        MediaControlEvent::Play => MediaCommand::Play,
        MediaControlEvent::Pause => MediaCommand::Pause,
        MediaControlEvent::Toggle => MediaCommand::PlayPause,
        MediaControlEvent::Stop => MediaCommand::Stop,
        MediaControlEvent::Next => MediaCommand::Next,
        MediaControlEvent::Previous => MediaCommand::Previous,
        MediaControlEvent::Seek(direction) => {
            MediaCommand::SeekBy(signed(direction, DEFAULT_SEEK_MS))
        }
        MediaControlEvent::SeekBy(direction, amount) => {
            let milliseconds = i64::try_from(amount.as_millis()).unwrap_or(i64::MAX);
            MediaCommand::SeekBy(signed(direction, milliseconds))
        }
        MediaControlEvent::SetPosition(MediaPosition(position)) => {
            MediaCommand::SeekTo(u64::try_from(position.as_millis()).unwrap_or(u64::MAX))
        }
        MediaControlEvent::Raise => MediaCommand::Raise,
        MediaControlEvent::Quit => MediaCommand::Quit,
        // Do not open arbitrary URIs or accept unrelated volume/shuffle changes.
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
                id: "track-1".into(),
                title: "Song".into(),
                artist: "Artist".into(),
                album: Some("Album".into()),
                artwork_url: None,
                duration_ms: 10_000,
                provider: "local".into(),
                is_local: true,
                license_name: None,
                license_url: None,
                attribution: None,
            }),
            position_ms: 2_500,
            duration_ms: 10_000,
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
        let progress = Some(MediaPosition(Duration::from_millis(2_500)));
        assert_eq!(
            playback_for(&snapshot(PlaybackStatus::Playing, true)),
            MediaPlayback::Playing { progress }
        );
        assert_eq!(
            playback_for(&snapshot(PlaybackStatus::Paused, true)),
            MediaPlayback::Paused { progress }
        );
    }

    #[test]
    fn media_events_map_to_existing_player_commands() {
        assert_eq!(
            command_for(&MediaControlEvent::Play),
            Some(MediaCommand::Play)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Pause),
            Some(MediaCommand::Pause)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Toggle),
            Some(MediaCommand::PlayPause)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Next),
            Some(MediaCommand::Next)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Previous),
            Some(MediaCommand::Previous)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Stop),
            Some(MediaCommand::Stop)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Seek(SeekDirection::Backward)),
            Some(MediaCommand::SeekBy(-5_000))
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
            command_for(&MediaControlEvent::Raise),
            Some(MediaCommand::Raise)
        );
        assert_eq!(
            command_for(&MediaControlEvent::Quit),
            Some(MediaCommand::Quit)
        );
        assert_eq!(
            command_for(&MediaControlEvent::OpenUri("file:///etc/passwd".into())),
            None
        );
        assert_eq!(command_for(&MediaControlEvent::SetVolume(0.5)), None);
        assert_eq!(command_for(&MediaControlEvent::SetShuffle(true)), None);
    }
}
