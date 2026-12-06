//! Builds the Rich Presence activity from the authoritative player snapshot.
//!
//! Privacy rules: no file paths ever leave the machine, local artwork is never
//! sent (only https artwork from a provider), and a paused or idle player never
//! shows a running timestamp.

use serde::Serialize;

use crate::models::player::{PlaybackStatus, PlayerSnapshot};

/// Discord rejects fields shorter than 2 or longer than 128 characters.
fn fit(text: &str) -> Option<String> {
    let trimmed: String = text.chars().filter(|c| !c.is_control()).collect();
    let trimmed = trimmed.trim();
    if trimmed.chars().count() < 2 {
        return None;
    }
    Some(trimmed.chars().take(128).collect())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Timestamps {
    pub start: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Assets {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub large_image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub large_text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Activity {
    /// 2 = "Listening to".
    #[serde(rename = "type")]
    pub kind: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamps: Option<Timestamps>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assets: Option<Assets>,
}

/// `None` means "clear the presence".
pub fn build(snapshot: &PlayerSnapshot, now_secs: u64) -> Option<Activity> {
    let track = snapshot.track.as_ref()?;
    let playing = match snapshot.status {
        PlaybackStatus::Playing => true,
        PlaybackStatus::Paused | PlaybackStatus::Buffering => false,
        PlaybackStatus::Idle => return None,
    };
    let duration_ms = if snapshot.duration_ms > 0 {
        snapshot.duration_ms
    } else {
        track.duration_ms
    };

    let timestamps = playing.then(|| {
        let start = now_secs.saturating_sub(snapshot.position_ms / 1000);
        Timestamps {
            start,
            end: (duration_ms > 0).then(|| start + duration_ms / 1000),
        }
    });

    let artist = fit(&track.artist);
    let state = match (artist, playing) {
        (Some(artist), true) => Some(artist),
        (Some(artist), false) => fit(&format!("{artist} \u{b7} Paused")),
        (None, true) => None,
        (None, false) => fit("Paused"),
    };

    let large_image = track
        .artwork_url
        .as_deref()
        .filter(|url| url.starts_with("https://") && url.len() <= 256)
        .map(str::to_owned);
    let large_text = track.album.as_deref().and_then(fit);
    let assets = (large_image.is_some() || large_text.is_some()).then_some(Assets {
        large_image,
        large_text,
    });

    Some(Activity {
        kind: 2,
        details: fit(&track.title),
        state,
        timestamps,
        assets,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::player::TrackSummary;

    fn snapshot(status: PlaybackStatus) -> PlayerSnapshot {
        PlayerSnapshot {
            status,
            track: Some(TrackSummary {
                id: "t1".into(),
                title: "Amber Hours".into(),
                artist: "Field Notes".into(),
                album: Some("Lowlight".into()),
                artwork_url: Some("veyra://localhost/artwork/abc".into()),
                duration_ms: 200_000,
                provider: "local".into(),
                is_local: true,
                license_name: None,
                license_url: None,
                attribution: None,
            }),
            position_ms: 30_000,
            duration_ms: 200_000,
            ..Default::default()
        }
    }

    #[test]
    fn playing_shows_timestamps_derived_from_position() {
        let activity = build(&snapshot(PlaybackStatus::Playing), 10_000).unwrap();
        let stamps = activity.timestamps.unwrap();
        assert_eq!((stamps.start, stamps.end), (9_970, Some(10_170)));
        assert_eq!(activity.details.as_deref(), Some("Amber Hours"));
        assert_eq!(activity.state.as_deref(), Some("Field Notes"));
        assert_eq!(activity.kind, 2);
    }

    #[test]
    fn paused_has_no_timestamps_and_says_paused() {
        let activity = build(&snapshot(PlaybackStatus::Paused), 10_000).unwrap();
        assert!(activity.timestamps.is_none());
        assert!(activity.state.unwrap().ends_with("Paused"));
    }

    #[test]
    fn idle_or_no_track_clears_presence() {
        assert!(build(&snapshot(PlaybackStatus::Idle), 1).is_none());
        assert!(build(&PlayerSnapshot::default(), 1).is_none());
    }

    #[test]
    fn local_artwork_and_paths_are_never_sent() {
        let activity = build(&snapshot(PlaybackStatus::Playing), 1).unwrap();
        let json = serde_json::to_string(&activity).unwrap();
        assert!(!json.contains("veyra://") && !json.contains("large_image"));
        assert!(!json.contains("/home") && !json.contains("file:"));

        let mut remote = snapshot(PlaybackStatus::Playing);
        remote.track.as_mut().unwrap().artwork_url =
            Some("https://usercontent.jamendo.com/x".into());
        let image = build(&remote, 1).unwrap().assets.unwrap().large_image;
        assert_eq!(image.as_deref(), Some("https://usercontent.jamendo.com/x"));
    }

    #[test]
    fn strings_are_trimmed_truncated_and_short_ones_dropped() {
        let mut long = snapshot(PlaybackStatus::Playing);
        {
            let track = long.track.as_mut().unwrap();
            track.title = "x".repeat(500);
            track.artist = "A".into();
        }
        let activity = build(&long, 1).unwrap();
        assert_eq!(activity.details.unwrap().chars().count(), 128);
        assert!(activity.state.is_none(), "one-character fields are omitted");
    }

    #[test]
    fn unknown_duration_omits_the_end_time() {
        let mut stream = snapshot(PlaybackStatus::Playing);
        stream.duration_ms = 0;
        stream.track.as_mut().unwrap().duration_ms = 0;
        assert_eq!(build(&stream, 100).unwrap().timestamps.unwrap().end, None);
    }
}
