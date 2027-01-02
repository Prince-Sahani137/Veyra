use tauri::{AppHandle, Manager};

use crate::commands::player::blocking;

use crate::lyrics;
use crate::models::lyrics::Lyrics;
use crate::state::AppState;
use crate::util::error::AppError;

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsQuery {
    pub track_id: Option<String>,
    pub cache_key: Option<String>,
    #[serde(default)]
    pub force: bool,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
}

/// Local `.lrc` first, then a cached or opt-in LRCLIB lookup.
///
/// The command wrapper runs this on the blocking pool: it touches SQLite, the
/// filesystem and, when enabled, up to a 15 s LRCLIB request.
pub(crate) fn resolve_lyrics(state: &AppState, query: LyricsQuery) -> Result<Lyrics, AppError> {
    let title = query.title.trim().to_owned();
    let artist = query.artist.trim().to_owned();
    if title.is_empty() {
        return Err(AppError::invalid_input("title must not be empty"));
    }

    if let Some(track_id) = query.track_id.as_deref() {
        let track = state.database.track(track_id)?;
        if let Some(local) = lyrics::local_for(&track.path) {
            return Ok(local);
        }
    }

    // Remote tracks have no library id, so the caller sends a stable
    // `provider:id:duration` key to keep the cache across sessions.
    let key = query
        .cache_key
        .or(query.track_id)
        .unwrap_or_else(|| format!("{artist}-{title}"));
    let cache = lyrics::cache_file(&state.paths.cache_dir, &key);
    if let Some(cached) = lyrics::read_cache(&cache) {
        return Ok(cached);
    }

    if !lyrics::online_enabled(&state.database)? {
        return Ok(Lyrics::none());
    }
    if !query.force && lyrics::recent_miss(&state.paths.cache_dir, &key) {
        return Ok(Lyrics::none());
    }

    let found =
        lyrics::fetch_from_lrclib(&title, &artist, query.album.as_deref(), query.duration_ms)?;
    match &found {
        Some(lyrics) => {
            lyrics::clear_miss(&state.paths.cache_dir, &key);
            lyrics::write_cache(&cache, lyrics);
        }
        None => lyrics::mark_miss(&state.paths.cache_dir, &key),
    }
    Ok(found.unwrap_or_else(Lyrics::none))
}

#[tauri::command]
pub async fn lyrics_get(app: AppHandle, query: LyricsQuery) -> Result<Lyrics, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        resolve_lyrics(&state, query)
    })
    .await
    .map_err(|error| AppError::internal(format!("Lyrics worker failed: {error}")))?
}

/// Saves a user-edited (or brand-new) sibling `.lrc` file for a local track.
#[tauri::command]
pub async fn lyrics_save_local(
    app: AppHandle,
    track_id: String,
    raw: String,
) -> Result<Lyrics, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let track = state.database.track(track_id.trim())?;
        lyrics::save_local(&track.path, &raw)
    })
    .await
}

#[tauri::command]
pub async fn lyrics_online(app: AppHandle) -> Result<bool, AppError> {
    blocking(move || lyrics::online_enabled(&app.state::<AppState>().database)).await
}

#[tauri::command]
pub async fn lyrics_set_online(app: AppHandle, enabled: bool) -> Result<bool, AppError> {
    blocking(move || {
        app.state::<AppState>().database.set_setting(
            lyrics::ONLINE_SETTING,
            if enabled { "true" } else { "false" },
        )?;
        Ok(enabled)
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::atomic::AtomicBool;

    use super::*;
    use crate::config::paths::AppPaths;
    use crate::models::lyrics::LyricsSource;
    use crate::scanner::scan_folder;

    fn paths(root: &Path) -> AppPaths {
        let paths = AppPaths {
            config_dir: root.join("config"),
            data_dir: root.join("data"),
            cache_dir: root.join("cache"),
            log_dir: root.join("logs"),
            downloads_dir: root.join("data/downloads"),
        };
        for path in [
            &paths.config_dir,
            &paths.data_dir,
            &paths.cache_dir,
            &paths.log_dir,
            &paths.downloads_dir,
        ] {
            fs::create_dir_all(path).expect("application directories");
        }
        paths
    }

    #[test]
    fn local_lrc_wins_for_a_scanned_track() {
        let directory = tempfile::tempdir().expect("temporary app directory");
        let music = directory.path().join("music");
        fs::create_dir_all(&music).expect("music directory");
        fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/tagged.flac"),
            music.join("sibling.flac"),
        )
        .expect("audio fixture");
        fs::write(
            music.join("sibling.lrc"),
            "[00:01.00]Local line\n[00:03.50]Second line\n",
        )
        .expect("lyrics fixture");

        let state = AppState::new(paths(directory.path()));
        let report = scan_folder(
            &state.database,
            &music,
            &state.paths.cache_dir,
            &AtomicBool::new(false),
            |_| {},
        )
        .expect("scan fixture");
        assert_eq!(report.errors, 0);

        let tracks = state
            .database
            .list_tracks(None, "title", 1, 10)
            .expect("library tracks");
        let track = tracks.first().expect("scanned track");
        let lyrics = resolve_lyrics(
            &state,
            LyricsQuery {
                track_id: Some(track.id.clone()),
                cache_key: None,
                force: false,
                title: "Ignored title".to_owned(),
                artist: "Ignored artist".to_owned(),
                album: None,
                duration_ms: None,
            },
        )
        .expect("local lyrics");

        assert_eq!(lyrics.source, LyricsSource::Local);
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].text, "Local line");
        assert_eq!(lyrics.lines[0].time_ms, Some(1_000));
    }
}
