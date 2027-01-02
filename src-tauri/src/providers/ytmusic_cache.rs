//! Persistent cache for the ten most-listened YouTube Music tracks.
//!
//! The ranking comes from counted listening history (not queue additions or
//! search activity). Downloads run on a dedicated worker and never block the
//! playback or UI threads. The cache directory holds real media files; the
//! small `index.json` records what is complete and when a failed download may
//! be retried, but every lookup also validates the file on disk so a corrupt
//! or half-written index can never hide a playable track.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use crate::database::Database;
use crate::models::library::SongStat;
use crate::models::player::PlayRef;
use crate::providers::types::ProviderId;
use crate::util::error::AppError;

const CACHE_LIMIT: usize = 10;
/// Directory under the app cache directory, on every platform.
pub const CACHE_DIR_NAME: &str = "ytmusic-top10";
const INDEX_FILE: &str = "index.json";
const INDEX_VERSION: u32 = 1;
/// A real audio file is far larger than this. The floor rejects empty files and
/// HTML/error pages that a CDN might have returned instead of audio.
const MIN_CACHE_BYTES: u64 = 16 * 1024;
/// How long a failed download is left alone before it is attempted again.
const RETRY_AFTER_SECS: u64 = 30 * 60;
const AUDIO_EXTENSIONS: &[&str] = &[
    "m4a", "mp4", "webm", "mp3", "ogg", "opus", "mka", "aac", "flac", "wav", "audio",
];

#[derive(Default)]
struct Worker {
    running: bool,
    pending: bool,
}

static WORKER: Mutex<Worker> = Mutex::new(Worker {
    running: false,
    pending: false,
});
/// The track the player has resolved, so eviction never removes the file under
/// an active or just-starting playback. Held across the cache directory only.
static ACTIVE: Mutex<String> = Mutex::new(String::new());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct IndexEntry {
    file: String,
    bytes: u64,
    completed_at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct CacheIndex {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    entries: BTreeMap<String, IndexEntry>,
    #[serde(default)]
    failed: BTreeMap<String, u64>,
}

impl CacheIndex {
    fn fresh() -> Self {
        Self {
            version: INDEX_VERSION,
            ..Self::default()
        }
    }
}

/// Schedule a best-effort reconciliation. Calls made while a reconciliation is
/// already running are coalesced into one more pass, so a track that enters the
/// top ten during a long download is picked up without waiting for another
/// listen.
pub fn schedule(database: Arc<Database>, cache_dir: PathBuf, active_track_id: String) {
    note_active(&active_track_id);

    let mut worker = lock(&WORKER);
    if !claim(&mut worker) {
        return;
    }
    drop(worker);

    let spawned = std::thread::Builder::new()
        .name("veyra-ytmusic-cache".into())
        .spawn(move || loop {
            if let Err(error) = reconcile(&database, &cache_dir) {
                tracing::warn!(%error, "YouTube Music top-ten cache reconciliation failed");
            }

            if !release_for_next(&mut lock(&WORKER)) {
                return;
            }
        });

    if spawned.is_err() {
        lock(&WORKER).running = false;
        tracing::warn!("could not start the YouTube Music cache worker");
    }
}

/// Claims the single worker slot. A second request while it runs is folded
/// into one extra pass instead of piling up threads or being lost.
fn claim(worker: &mut Worker) -> bool {
    if worker.running {
        worker.pending = true;
        false
    } else {
        worker.running = true;
        true
    }
}

/// Ends one pass. Returns `true` when another pass was requested meanwhile.
fn release_for_next(worker: &mut Worker) -> bool {
    if worker.pending {
        worker.pending = false;
        true
    } else {
        worker.running = false;
        false
    }
}

/// Marks a track as resolved by playback. Eviction keeps it on disk even when
/// it is no longer in the top ten, until another track replaces it.
pub fn note_active(track_id: &str) {
    let id = track_id.strip_prefix("ytmusic:").unwrap_or(track_id);
    if !valid_video_id(id) {
        return;
    }
    let mut active = lock(&ACTIVE);
    if active.as_str() != id {
        active.clear();
        active.push_str(id);
    }
}

fn active_id() -> String {
    lock(&ACTIVE).clone()
}

/// Returns a validated cache file for `video_id`, or `None` for a miss.
///
/// The lookup is deliberately independent of `index.json`: it scans the known
/// audio extensions and checks the file header, so a broken index or a
/// truncated download falls through to the normal streaming path instead of
/// blocking playback.
pub fn cached_file(cache_dir: &Path, video_id: &str) -> Option<PathBuf> {
    if !valid_video_id(video_id) {
        return None;
    }
    let root = cache_dir.join(CACHE_DIR_NAME);
    for extension in AUDIO_EXTENSIONS {
        let path = root.join(format!("{video_id}.{extension}"));
        if path.is_file() {
            if is_playable_audio_file(&path) {
                return Some(path);
            }
            // A file that is not audio must never be treated as cache; remove
            // it so the next reconciliation can try again cleanly.
            let _ = std::fs::remove_file(&path);
        }
    }
    None
}

/// Summary shown in Settings so the offline cache is inspectable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStatus {
    pub cached: usize,
    pub limit: usize,
    pub total_bytes: u64,
}

/// Reports the validated, playable offline cache entries.
pub fn status(cache_dir: &Path) -> CacheStatus {
    let root = cache_dir.join(CACHE_DIR_NAME);
    let entries = scan_entries(&root);
    CacheStatus {
        cached: entries.len(),
        limit: CACHE_LIMIT,
        total_bytes: entries.values().map(|path| file_len(path)).sum(),
    }
}

/// Removes every cached file except the currently playing track (keeping it
/// avoids yanking a file out from under the decoder) and resets failure state.
pub fn clear(cache_dir: &Path) -> Result<CacheStatus, AppError> {
    let root = cache_dir.join(CACHE_DIR_NAME);
    std::fs::create_dir_all(&root)?;
    let pinned = active_id();
    for (id, path) in scan_entries(&root) {
        if id != pinned {
            let _ = std::fs::remove_file(path);
        }
    }
    // Failed entries should be retried after an explicit clear.
    let mut index = load_index(&root);
    index.version = INDEX_VERSION;
    index.failed.clear();
    let remaining = scan_entries(&root);
    index.entries = remaining
        .iter()
        .map(|(id, path)| {
            (
                id.clone(),
                IndexEntry {
                    file: path
                        .file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or_default()
                        .to_owned(),
                    bytes: file_len(path),
                    completed_at: now_secs(),
                },
            )
        })
        .collect();
    save_index(&root, &index)?;
    Ok(status(cache_dir))
}

fn ranked_ytmusic_ids(songs: &[SongStat]) -> Vec<String> {
    let mut candidates: Vec<(u64, u64, String)> = songs
        .iter()
        .filter_map(|song| {
            let raw = song.play_ref.as_deref()?;
            let reference: PlayRef = serde_json::from_str(raw).ok()?;
            match reference {
                PlayRef::Provider { track }
                    if track.provider == ProviderId::YtMusic && valid_video_id(&track.id) =>
                {
                    Some((
                        song.plays,
                        song.last_played_at.parse::<u64>().unwrap_or(0),
                        track.id,
                    ))
                }
                _ => None,
            }
        })
        .collect();

    // Counted plays first, then the most recent listen, then the stable video id
    // so equal rows always produce the same order.
    candidates.sort_by(|left, right| {
        right
            .0
            .cmp(&left.0)
            .then_with(|| right.1.cmp(&left.1))
            .then_with(|| left.2.cmp(&right.2))
    });

    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter(|(_, _, id)| seen.insert(id.clone()))
        .map(|(_, _, id)| id)
        .take(CACHE_LIMIT)
        .collect()
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// Container check shared by the cache and the stream prober. It accepts the
/// formats Veyra's decoder plays; anything else (HTML, JSON, a truncated
/// fragment) is not a cache entry.
fn has_audio_container(head: &[u8]) -> bool {
    head.get(4..8) == Some(b"ftyp".as_slice())
        || head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3])
        || head.starts_with(b"OggS")
        || head.starts_with(b"ID3")
        || head.starts_with(b"fLaC")
        || head.starts_with(b"RIFF")
        || (head.len() > 1 && head[0] == 0xFF && head[1] & 0xE0 == 0xE0)
}

fn is_valid_audio_file(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() || metadata.len() < MIN_CACHE_BYTES {
        return false;
    }
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut head = [0u8; 16];
    use std::io::Read;
    let read = file.read(&mut head).unwrap_or(0);
    has_audio_container(&head[..read])
}

/// A cache entry is only usable when the decoder can actually open it. This
/// catches truncated containers that still carry a valid header, so a broken
/// file falls through to the normal streaming path instead of failing playback
/// forever.
fn is_playable_audio_file(path: &Path) -> bool {
    is_valid_audio_file(path)
        && crate::audio::decoder::SymphoniaDecoder::open(path, 48_000, 2, 0).is_ok()
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Valid cache files currently on disk, keyed by video id.
fn scan_entries(root: &Path) -> BTreeMap<String, PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return BTreeMap::new();
    };
    let mut found: BTreeMap<String, PathBuf> = BTreeMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            // A failed or interrupted download only ever leaves its staging
            // directory behind; removing it on every pass makes restarts and
            // evictions self-healing.
            if path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(".staging-"))
            {
                let _ = std::fs::remove_dir_all(&path);
            }
            continue;
        }
        let Some(id) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        if !valid_video_id(id) || !has_known_extension(&path) {
            continue;
        }
        if !is_playable_audio_file(&path) {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        match found.get(id) {
            Some(existing) if file_len(existing) >= file_len(&path) => {
                // Keep the larger (complete) copy and drop the other one.
                let _ = std::fs::remove_file(&path);
            }
            Some(previous) => {
                let _ = std::fs::remove_file(previous);
                found.insert(id.to_owned(), path);
            }
            None => {
                found.insert(id.to_owned(), path);
            }
        }
    }
    found
}

fn has_known_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            let lower = extension.to_ascii_lowercase();
            AUDIO_EXTENSIONS.iter().any(|known| *known == lower)
        })
}

fn file_len(path: &Path) -> u64 {
    std::fs::metadata(path)
        .map(|metadata| metadata.len())
        .unwrap_or(0)
}

fn load_index(root: &Path) -> CacheIndex {
    let path = root.join(INDEX_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return CacheIndex::fresh();
    };
    match serde_json::from_str::<CacheIndex>(&text) {
        Ok(index) if index.version == INDEX_VERSION => index,
        Ok(_) => CacheIndex::fresh(),
        Err(error) => {
            tracing::debug!(%error, "cache metadata was unreadable; rebuilding from disk");
            CacheIndex::fresh()
        }
    }
}

fn save_index(root: &Path, index: &CacheIndex) -> Result<(), AppError> {
    let destination = root.join(INDEX_FILE);
    let temporary = root.join(format!("{INDEX_FILE}.tmp"));
    let text = serde_json::to_vec(index)
        .map_err(|error| AppError::internal(format!("cache metadata: {error}")))?;
    std::fs::write(&temporary, text)?;
    // Unix replaces atomically; Windows refuses to replace, so remove first.
    if std::fs::rename(&temporary, &destination).is_err() {
        let _ = std::fs::remove_file(&destination);
        std::fs::rename(&temporary, &destination)?;
    }
    Ok(())
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn recently_failed(index: &CacheIndex, id: &str) -> bool {
    index
        .failed
        .get(id)
        .is_some_and(|failed_at| now_secs().saturating_sub(*failed_at) < RETRY_AFTER_SECS)
}

/// Ids on disk that should be removed because they are neither desired nor
/// currently playing.
fn stale_entries(
    existing: &BTreeSet<String>,
    desired: &HashSet<String>,
    pinned: &str,
) -> Vec<String> {
    existing
        .iter()
        .filter(|id| !desired.contains(*id) && id.as_str() != pinned)
        .cloned()
        .collect()
}

fn reconcile(database: &Database, cache_dir: &Path) -> Result<(), AppError> {
    use crate::providers::ytmusic::YtMusicProvider;

    let root = cache_dir.join(CACHE_DIR_NAME);
    std::fs::create_dir_all(&root)?;

    let statistics = database.play_stats(500)?;
    let ranked = ranked_ytmusic_ids(&statistics.songs);
    let desired: HashSet<String> = ranked.iter().cloned().collect();
    let pinned = active_id();

    let existing = scan_entries(&root);
    let mut index = load_index(&root);
    // Disk state is authoritative. This adopts files written before the index
    // existed (or while it was corrupt) and drops vanished entries.
    index.version = INDEX_VERSION;
    index.entries = existing
        .iter()
        .map(|(id, path)| {
            (
                id.clone(),
                IndexEntry {
                    file: path
                        .file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or_default()
                        .to_owned(),
                    bytes: file_len(path),
                    completed_at: now_secs(),
                },
            )
        })
        .collect();
    index
        .failed
        .retain(|id, _| desired.contains(id) || existing.contains_key(id));

    for id in stale_entries(&existing.keys().cloned().collect(), &desired, &pinned) {
        if let Some(path) = existing.get(&id) {
            let _ = std::fs::remove_file(path);
        }
        index.entries.remove(&id);
        index.failed.remove(&id);
    }

    let Some(provider) = YtMusicProvider::detect() else {
        return save_index(&root, &index);
    };

    for video_id in ranked {
        if existing
            .get(&video_id)
            .is_some_and(|path| is_playable_audio_file(path))
        {
            continue;
        }
        if recently_failed(&index, &video_id) {
            continue;
        }

        let staging = root.join(format!(".staging-{video_id}"));
        if staging.exists() {
            let _ = std::fs::remove_dir_all(&staging);
        }
        std::fs::create_dir_all(&staging)?;

        let outcome = provider.download_cache_audio(&video_id, &staging);
        match outcome {
            Ok(downloaded) if is_playable_audio_file(&downloaded) => {
                let extension = cache_extension(&downloaded);
                let destination = root.join(format!("{video_id}.{extension}"));
                remove_other_copies(&root, &video_id, &destination);
                // Windows refuses to rename over an existing file.
                if destination.exists() {
                    let _ = std::fs::remove_file(&destination);
                }
                match std::fs::rename(&downloaded, &destination) {
                    Ok(()) => {
                        index.failed.remove(&video_id);
                        index.entries.insert(
                            video_id.clone(),
                            IndexEntry {
                                file: destination
                                    .file_name()
                                    .and_then(|name| name.to_str())
                                    .unwrap_or_default()
                                    .to_owned(),
                                bytes: file_len(&destination),
                                completed_at: now_secs(),
                            },
                        );
                    }
                    Err(error) => {
                        tracing::debug!(%video_id, %error, "could not promote cached audio");
                        let _ = std::fs::remove_file(&downloaded);
                        index.failed.insert(video_id.clone(), now_secs());
                    }
                }
            }
            Ok(downloaded) => {
                // yt-dlp can exit successfully after writing an error page.
                let _ = std::fs::remove_file(&downloaded);
                tracing::debug!(%video_id, "cached download was not playable audio");
                index.failed.insert(video_id.clone(), now_secs());
            }
            Err(error) => {
                tracing::debug!(%video_id, %error, "top-ten cache download skipped");
                record_download_failure(&mut index, &video_id, &error);
            }
        }
        let _ = std::fs::remove_dir_all(&staging);
    }

    index
        .entries
        .retain(|_, entry| root.join(&entry.file).is_file());
    save_index(&root, &index)
}

/// Records a failed download so it is skipped for [`RETRY_AFTER_SECS`].
/// A busy yt-dlp worker means "not now", not "this track cannot be cached":
/// leave it unrecorded so the next pass retries immediately.
fn record_download_failure(index: &mut CacheIndex, video_id: &str, error: &AppError) {
    if crate::providers::ytmusic::is_transient_busy_error(&error.to_string()) {
        return;
    }
    index.failed.insert(video_id.to_owned(), now_secs());
}

fn cache_extension(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    AUDIO_EXTENSIONS
        .iter()
        .find(|known| **known == extension)
        .copied()
        .unwrap_or("m4a")
}

fn remove_other_copies(root: &Path, video_id: &str, keep: &Path) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path == keep || path.extension().is_none() {
            continue;
        }
        if path.file_stem().and_then(|stem| stem.to_str()) == Some(video_id) {
            let _ = std::fs::remove_file(path);
        }
    }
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

    fn played(play_ref: Option<String>, plays: u64, last_played_at: &str) -> SongStat {
        SongStat {
            plays,
            last_played_at: last_played_at.to_owned(),
            ..song(play_ref)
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

    fn write_audio(path: &Path) {
        // A real, decodable container: the cache validates with the decoder, so
        // a hand-written header would be rejected by design.
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/tagged.wav");
        let bytes = std::fs::read(fixture).expect("read fixture");
        std::fs::write(path, bytes).expect("write fixture");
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

    #[test]
    fn cache_ranking_handles_fewer_than_ten_tracks() {
        let songs = vec![
            song(Some(provider_ref("ytmusic", "abcdefghijk"))),
            song(Some(provider_ref("ytmusic", "lmnopqrstuv"))),
        ];
        assert_eq!(ranked_ytmusic_ids(&songs).len(), 2);
    }

    #[test]
    fn cache_ranking_orders_by_plays_then_recency_then_id() {
        let songs = vec![
            played(Some(provider_ref("ytmusic", "ccccccccccc")), 3, "100"),
            played(Some(provider_ref("ytmusic", "bbbbbbbbbbb")), 5, "90"),
            played(Some(provider_ref("ytmusic", "aaaaaaaaaaa")), 5, "90"),
            played(Some(provider_ref("ytmusic", "ddddddddddd")), 5, "95"),
        ];
        assert_eq!(
            ranked_ytmusic_ids(&songs),
            vec![
                "ddddddddddd".to_owned(),
                "aaaaaaaaaaa".to_owned(),
                "bbbbbbbbbbb".to_owned(),
                "ccccccccccc".to_owned(),
            ]
        );
    }

    #[test]
    fn cache_ranking_skips_invalid_video_ids() {
        let songs = vec![
            song(Some(provider_ref("ytmusic", "../../escape"))),
            song(Some(provider_ref("ytmusic", "too-short"))),
            song(Some(provider_ref("ytmusic", "abcdefghijk"))),
        ];
        assert_eq!(ranked_ytmusic_ids(&songs), vec!["abcdefghijk".to_owned()]);
    }

    #[test]
    fn cache_ranking_reads_real_counted_play_history() {
        let database = Database::in_memory().expect("in-memory database");
        let rows = [
            ("ytmusic:aaaaaaaaaaa", 5, 1),
            ("ytmusic:bbbbbbbbbbb", 9, 1),
            ("ytmusic:ccccccccccc", 9, 1),
            // Queue additions or skipped plays must never make a track popular.
            ("ytmusic:ddddddddddd", 50, 0),
        ];
        database
            .with_connection(|connection| {
                for (source_id, plays, completed) in rows {
                    for _ in 0..plays {
                        connection.execute(
                            "INSERT INTO play_history(played_at, ms_played, completed, title, artist, album, source_id, play_ref) VALUES ('100', 5000, ?1, 'title', 'artist', '', ?2, ?3)",
                            rusqlite::params![
                                completed,
                                source_id,
                                provider_ref("ytmusic", source_id.trim_start_matches("ytmusic:"))
                            ],
                        )?;
                    }
                }
                Ok(())
            })
            .expect("seed play history");

        let statistics = database.play_stats(500).expect("stats");
        assert_eq!(
            ranked_ytmusic_ids(&statistics.songs),
            vec![
                "bbbbbbbbbbb".to_owned(),
                "ccccccccccc".to_owned(),
                "aaaaaaaaaaa".to_owned(),
            ]
        );
    }

    #[test]
    fn stale_entries_are_evicted_but_the_active_track_is_pinned() {
        let existing: BTreeSet<String> = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"]
            .into_iter()
            .map(str::to_owned)
            .collect();
        let desired: HashSet<String> = ["aaaaaaaaaaa"].into_iter().map(str::to_owned).collect();
        assert_eq!(
            stale_entries(&existing, &desired, "bbbbbbbbbbb"),
            vec!["ccccccccccc".to_owned()]
        );
    }

    #[test]
    fn audio_container_detection_rejects_error_pages() {
        assert!(has_audio_container(b"\0\0\0\x20ftypM4A "));
        assert!(has_audio_container(&[0x1A, 0x45, 0xDF, 0xA3, 0, 0]));
        assert!(has_audio_container(b"ID3\x04\0\0"));
        assert!(!has_audio_container(b"<html>nope</html>"));
        assert!(!has_audio_container(b""));
    }

    #[test]
    fn cache_lookup_ignores_and_removes_non_audio_files() {
        let root = tempfile::tempdir().expect("temp dir");
        let cache = root.path().join(CACHE_DIR_NAME);
        std::fs::create_dir_all(&cache).expect("cache dir");
        let path = cache.join("abcdefghijk.m4a");
        std::fs::write(&path, b"<html>error</html>").expect("write");
        assert_eq!(cached_file(root.path(), "abcdefghijk"), None);
        assert!(!path.exists(), "an invalid cache file is removed");
    }

    #[test]
    fn cache_lookup_finds_a_valid_file_and_ignores_path_traversal_ids() {
        let root = tempfile::tempdir().expect("temp dir");
        let cache = root.path().join(CACHE_DIR_NAME);
        std::fs::create_dir_all(&cache).expect("cache dir");
        write_audio(&cache.join("abcdefghijk.wav"));
        assert_eq!(
            cached_file(root.path(), "abcdefghijk"),
            Some(cache.join("abcdefghijk.wav"))
        );
        assert_eq!(cached_file(root.path(), "../escape"), None);
    }

    #[test]
    fn scan_adopts_complete_files_and_cleans_staging_directories() {
        let root = tempfile::tempdir().expect("temp dir");
        let cache = root.path().join(CACHE_DIR_NAME);
        std::fs::create_dir_all(cache.join(".staging-abcdefghijk")).expect("staging");
        std::fs::write(
            cache.join(".staging-abcdefghijk/abcdefghijk.m4a.part"),
            b"partial",
        )
        .expect("partial");
        write_audio(&cache.join("lmnopqrstuv.wav"));

        let entries = scan_entries(&cache);
        assert!(entries.contains_key("lmnopqrstuv"));
        assert!(
            !cache.join(".staging-abcdefghijk").exists(),
            "interrupted downloads are discarded on the next pass"
        );
    }

    #[test]
    fn index_round_trips_and_corruption_rebuilds_cleanly() {
        let root = tempfile::tempdir().expect("temp dir");
        let mut index = CacheIndex::fresh();
        index.entries.insert(
            "abcdefghijk".into(),
            IndexEntry {
                file: "abcdefghijk.m4a".into(),
                bytes: 10,
                completed_at: 1,
            },
        );
        index.failed.insert("lmnopqrstuv".into(), now_secs());
        save_index(root.path(), &index).expect("save");
        let loaded = load_index(root.path());
        assert_eq!(loaded.entries, index.entries);
        assert_eq!(loaded.failed, index.failed);

        std::fs::write(root.path().join(INDEX_FILE), b"{not json").expect("corrupt");
        let rebuilt = load_index(root.path());
        assert!(rebuilt.entries.is_empty());
        assert!(rebuilt.failed.is_empty());
    }

    #[test]
    fn failed_downloads_back_off_before_being_retried() {
        let mut index = CacheIndex::fresh();
        index.failed.insert("abcdefghijk".into(), now_secs());
        assert!(recently_failed(&index, "abcdefghijk"));
        index.failed.insert("lmnopqrstuv".into(), 0);
        assert!(!recently_failed(&index, "lmnopqrstuv"));
    }

    #[test]
    fn a_second_schedule_during_a_run_is_coalesced_into_one_extra_pass() {
        let mut worker = Worker::default();
        assert!(claim(&mut worker), "the first request starts the worker");
        assert!(
            !claim(&mut worker),
            "a second request does not start a thread"
        );
        assert!(worker.pending, "but it is remembered");
        assert!(release_for_next(&mut worker), "one more pass runs");
        assert!(!release_for_next(&mut worker), "then the worker exits");
        assert!(!worker.running);
    }

    #[test]
    fn cache_extension_preserves_the_downloaded_container() {
        assert_eq!(cache_extension(Path::new("x/abcdefghijk.webm")), "webm");
        assert_eq!(cache_extension(Path::new("x/abcdefghijk.m4a")), "m4a");
        assert_eq!(cache_extension(Path::new("x/abcdefghijk")), "m4a");
    }

    #[test]
    fn a_busy_ytdlp_worker_is_not_recorded_as_a_failed_download() {
        let mut index = CacheIndex::fresh();
        let busy = AppError::network("yt-dlp is still busy with the previous request.");
        record_download_failure(&mut index, "abcdefghijk", &busy);
        assert!(
            !recently_failed(&index, "abcdefghijk"),
            "a busy worker must be retried on the next cache pass"
        );

        let real = AppError::network("yt-dlp failed: Video unavailable");
        record_download_failure(&mut index, "lmnopqrstuv", &real);
        assert!(recently_failed(&index, "lmnopqrstuv"));
    }
}
