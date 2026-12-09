//! Persistent cache for the ten most-listened YouTube Music tracks.
//!
//! The ranking comes from counted listening history (not queue additions or
//! search activity). Downloads run on a dedicated worker and never block the
//! playback or UI threads.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::database::Database;
use crate::models::library::SongStat;
use crate::models::player::PlayRef;
use crate::providers::types::ProviderId;

const CACHE_LIMIT: usize = 10;
static RECONCILING: AtomicBool = AtomicBool::new(false);

/// Schedule a best-effort reconciliation. Calls made while a reconciliation is
/// already running are coalesced; the next counted listen schedules another.
pub fn schedule(database: Arc<Database>, cache_dir: PathBuf, active_track_id: String) {
    if RECONCILING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }

    let spawned = std::thread::Builder::new()
        .name("veyra-ytmusic-cache".into())
        .spawn(move || {
            if let Err(error) = reconcile(&database, &cache_dir, &active_track_id) {
                tracing::warn!(%error, "YouTube Music top-ten cache reconciliation failed");
            }
            RECONCILING.store(false, Ordering::Release);
        });

    if spawned.is_err() {
        RECONCILING.store(false, Ordering::Release);
    }
}

fn ranked_ytmusic_ids(songs: &[SongStat]) -> Vec<String> {
    let mut seen = HashSet::new();
    songs
        .iter()
        .filter_map(|song| {
            let raw = song.play_ref.as_deref()?;
            let reference: PlayRef = serde_json::from_str(raw).ok()?;
            match reference {
                PlayRef::Provider { track }
                    if track.provider == ProviderId::YtMusic
                        && valid_video_id(&track.id)
                        && seen.insert(track.id.clone()) =>
                {
                    Some(track.id)
                }
                _ => None,
            }
        })
        .take(CACHE_LIMIT)
        .collect()
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn reconcile(
    database: &Database,
    cache_dir: &std::path::Path,
    active_track_id: &str,
) -> Result<(), crate::util::error::AppError> {
    use crate::providers::ytmusic::YtMusicProvider;

    let stats = database.play_stats(500)?;
    let ranked = ranked_ytmusic_ids(&stats.songs);
    let desired: HashSet<String> = ranked.iter().cloned().collect();
    let active_id = active_track_id
        .strip_prefix("ytmusic:")
        .unwrap_or(active_track_id);
    let root = cache_dir.join("ytmusic-top10");
    std::fs::create_dir_all(&root)?;

    // Remove stale completed entries first. Keep a stale active file pinned
    // until playback moves on; Windows also refuses to delete open files.
    for entry in std::fs::read_dir(&root)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("m4a") {
            continue;
        }
        let id = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        if !desired.contains(id) && id != active_id {
            let _ = std::fs::remove_file(path);
        }
    }

    let Some(provider) = YtMusicProvider::detect() else {
        return Ok(());
    };

    for video_id in ranked {
        let destination = root.join(format!("{video_id}.m4a"));
        if destination.is_file()
            && destination
                .metadata()
                .is_ok_and(|metadata| metadata.len() > 0)
        {
            continue;
        }

        // Isolate each yt-dlp run so its title/thumbnail sidecars cannot be
        // mistaken for a cache entry or collide with another track.
        let staging = root.join(format!(".staging-{video_id}"));
        if staging.exists() {
            let _ = std::fs::remove_dir_all(&staging);
        }
        std::fs::create_dir_all(&staging)?;
        let downloaded = provider.download(&video_id, &staging, |_| {});
        match downloaded {
            Ok(path) => {
                if destination.exists() {
                    let _ = std::fs::remove_file(&destination);
                }
                std::fs::rename(path, &destination)?;
                let _ = std::fs::remove_dir_all(&staging);
            }
            Err(error) => {
                let _ = std::fs::remove_dir_all(&staging);
                tracing::debug!(video_id = %video_id, %error, "top-ten cache download skipped");
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(play_ref: Option<String>) -> SongStat {
        SongStat {
            key: "key".into(),
            title: "title".into(),
            artist: "artist".into(),
            album: String::new(),
            artwork_url: None,
            track_id: None,
            play_ref,
            plays: 1,
            listened_ms: 10_000,
            last_played_at: String::new(),
        }
    }

    fn provider_ref(provider: &str, id: &str) -> String {
        serde_json::json!({
            "kind": "provider",
            "track": {
                "provider": provider,
                "id": id,
                "title": "title",
                "artist": "artist",
                "album": null,
                "durationMs": 1000,
                "artworkUrl": null,
                "streamUrl": null,
                "externalUrl": null,
                "license": null
            }
        })
        .to_string()
    }

    #[test]
    fn cache_ranking_keeps_only_unique_youtube_music_tracks_in_stats_order() {
        let songs = vec![
            song(Some(provider_ref("jamendo", "jam"))),
            song(Some(provider_ref("ytmusic", "abcdefghijk"))),
            song(Some(provider_ref("ytmusic", "abcdefghijk"))),
            song(Some(provider_ref("spotify", "spotify"))),
            song(Some(provider_ref("ytmusic", "lmnopqrstuv"))),
        ];
        assert_eq!(
            ranked_ytmusic_ids(&songs),
            vec!["abcdefghijk".to_owned(), "lmnopqrstuv".to_owned()]
        );
    }

    #[test]
    fn cache_ranking_is_limited_to_ten_youtube_music_tracks() {
        let songs = (0..15)
            .map(|index| song(Some(provider_ref("ytmusic", &format!("video{index:06}")))))
            .collect::<Vec<_>>();
        let ranked = ranked_ytmusic_ids(&songs);
        assert_eq!(ranked.len(), CACHE_LIMIT);
        assert_eq!(ranked[0], "video000000");
        assert_eq!(ranked[9], "video000009");
    }
}
