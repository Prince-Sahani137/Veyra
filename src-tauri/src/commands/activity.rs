use tauri::{AppHandle, Manager};

use crate::audio::engine::PlaybackTrack;
use crate::commands::player::{blocking, playback_track, resolve_provider_playback};
use crate::models::library::{PlayHistoryEntry, PlaybackQueue, Playlist, SearchHistoryEntry};
use crate::models::player::PlayRef;
use crate::state::{AppState, HISTORY_ENABLED_KEY};
use crate::util::error::AppError;

/// Mirrors a saved-queue edit into the audio engine so what plays next matches
/// what the queue shows. Best effort: the edit is already saved, and an idle
/// or unavailable engine simply reads the saved queue on its next play.
fn sync_engine(state: &AppState, queue: &PlaybackQueue) {
    let Ok(engine) = state.player.engine() else {
        return;
    };
    if !engine
        .snapshot()
        .is_ok_and(|snapshot| snapshot.track.is_some())
    {
        return;
    }
    let Ok(known) = engine.queued_ids() else {
        return;
    };
    let known: std::collections::HashSet<String> = known.into_iter().collect();
    let mut entries: Vec<(String, Option<PlaybackTrack>)> = Vec::new();
    let mut current = None;
    for (position, entry) in queue.entries.iter().enumerate() {
        let fresh = if known.contains(&entry.track_id) {
            None
        } else {
            let resolved = match &entry.provider_track {
                Some(track) => resolve_provider_playback(state, track, false),
                None => state.database.track(&entry.track_id).map(playback_track),
            };
            match resolved {
                Ok(track) => Some(track),
                // Unplayable rows stay in the saved queue but not the engine.
                Err(_) => continue,
            }
        };
        if queue.current_index == Some(position) {
            current = Some(entries.len());
        }
        entries.push((entry.track_id.clone(), fresh));
    }
    let _ = engine.sync_queue(entries, current);
}

/// Runs a saved-queue edit off the UI thread, then syncs the engine.
async fn edit_queue(
    app: AppHandle,
    edit: impl FnOnce(&AppState) -> Result<PlaybackQueue, AppError> + Send + 'static,
) -> Result<PlaybackQueue, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let queue = edit(&state)?;
        sync_engine(&state, &queue);
        Ok(queue)
    })
    .await
}

#[tauri::command]
pub async fn queue_list(app: AppHandle) -> Result<PlaybackQueue, AppError> {
    blocking(move || app.state::<AppState>().database.queue()).await
}

#[tauri::command]
pub async fn queue_add(app: AppHandle, track_ids: Vec<String>) -> Result<PlaybackQueue, AppError> {
    if track_ids.is_empty() || track_ids.iter().any(|id| id.trim().is_empty()) {
        return Err(AppError::invalid_input(
            "Queue additions need at least one track identifier",
        ));
    }
    edit_queue(app, move |state| state.database.queue_add(&track_ids)).await
}

#[tauri::command]
pub async fn queue_add_refs(app: AppHandle, refs: Vec<PlayRef>) -> Result<PlaybackQueue, AppError> {
    if refs.is_empty() {
        return Err(AppError::invalid_input(
            "Queue additions need at least one track",
        ));
    }
    edit_queue(app, move |state| state.database.queue_add_refs(&refs)).await
}

#[tauri::command]
pub async fn queue_play_next(
    app: AppHandle,
    track_ids: Vec<String>,
) -> Result<PlaybackQueue, AppError> {
    if track_ids.is_empty() || track_ids.iter().any(|id| id.trim().is_empty()) {
        return Err(AppError::invalid_input(
            "Play next needs at least one track identifier",
        ));
    }
    edit_queue(app, move |state| state.database.queue_play_next(&track_ids)).await
}

#[tauri::command]
pub async fn queue_replace(
    app: AppHandle,
    track_ids: Vec<String>,
    current_index: Option<usize>,
) -> Result<PlaybackQueue, AppError> {
    if track_ids.iter().any(|id| id.trim().is_empty()) {
        return Err(AppError::invalid_input(
            "Track identifier must not be empty",
        ));
    }
    blocking(move || {
        app.state::<AppState>()
            .database
            .replace_queue(&track_ids, current_index)
    })
    .await
}

/// Replaces the complete saved queue with mixed local/provider refs. Used to
/// undo destructive queue edits and to restore a queue snapshot verbatim.
#[tauri::command]
pub async fn queue_replace_refs(
    app: AppHandle,
    refs: Vec<PlayRef>,
    current_index: Option<usize>,
) -> Result<PlaybackQueue, AppError> {
    if refs.len() > 10_000 {
        return Err(AppError::invalid_input(
            "Queue must contain at most 10000 tracks",
        ));
    }
    edit_queue(app, move |state| {
        state.database.replace_queue_refs(&refs, current_index)
    })
    .await
}

#[tauri::command]
pub async fn queue_remove_at(app: AppHandle, index: usize) -> Result<PlaybackQueue, AppError> {
    edit_queue(app, move |state| state.database.queue_remove(index)).await
}

#[tauri::command]
pub async fn queue_reorder(
    app: AppHandle,
    from: usize,
    to: usize,
) -> Result<PlaybackQueue, AppError> {
    edit_queue(app, move |state| state.database.queue_reorder(from, to)).await
}

#[tauri::command]
pub async fn queue_shuffle(app: AppHandle) -> Result<PlaybackQueue, AppError> {
    edit_queue(app, move |state| state.database.queue_shuffle()).await
}

#[tauri::command]
pub async fn queue_save_as_playlist(
    app: AppHandle,
    name: String,
    description: Option<String>,
) -> Result<Playlist, AppError> {
    let name = name.trim().to_owned();
    let description = description.unwrap_or_else(|| "Saved from the queue".into());
    blocking(move || {
        app.state::<AppState>()
            .database
            .save_queue_as_playlist(&name, &description)
    })
    .await
}

#[tauri::command]
pub async fn queue_set_current(
    app: AppHandle,
    index: Option<usize>,
) -> Result<PlaybackQueue, AppError> {
    blocking(move || app.state::<AppState>().database.queue_set_current(index)).await
}

#[tauri::command]
pub async fn queue_clear(app: AppHandle) -> Result<PlaybackQueue, AppError> {
    edit_queue(app, move |state| state.database.queue_clear()).await
}

#[tauri::command]
pub async fn search_history_list(
    app: AppHandle,
    limit: Option<u32>,
) -> Result<Vec<SearchHistoryEntry>, AppError> {
    blocking(move || {
        app.state::<AppState>()
            .database
            .search_history(limit.unwrap_or(20))
    })
    .await
}

#[tauri::command]
pub async fn search_history_add(
    app: AppHandle,
    query: String,
) -> Result<Vec<SearchHistoryEntry>, AppError> {
    blocking(move || app.state::<AppState>().database.record_search(&query)).await
}

#[tauri::command]
pub async fn search_history_clear(app: AppHandle) -> Result<(), AppError> {
    blocking(move || app.state::<AppState>().database.clear_search_history()).await
}

#[tauri::command]
pub async fn history_list(
    app: AppHandle,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<PlayHistoryEntry>, AppError> {
    blocking(move || {
        app.state::<AppState>()
            .database
            .play_history(limit.unwrap_or(100), offset.unwrap_or(0))
    })
    .await
}

/// The audio engine calls this after actual playback; queueing never records a play.
#[tauri::command]
pub async fn history_record(
    app: AppHandle,
    track_id: String,
    ms_played: Option<u64>,
    completed: Option<bool>,
) -> Result<PlayHistoryEntry, AppError> {
    blocking(move || {
        let track_id = track_id.trim();
        if track_id.is_empty() {
            return Err(AppError::invalid_input(
                "Track identifier must not be empty",
            ));
        }
        app.state::<AppState>().database.record_play(
            track_id,
            ms_played.unwrap_or(0),
            completed.unwrap_or(false),
        )
    })
    .await
}

/// Listening stats built from counted plays only (see `audio::listen`).
#[tauri::command]
pub async fn stats_get(
    app: AppHandle,
    limit: Option<u32>,
) -> Result<crate::models::library::PlayStats, AppError> {
    blocking(move || {
        app.state::<AppState>()
            .database
            .play_stats(limit.unwrap_or(100))
    })
    .await
}

#[tauri::command]
pub async fn history_clear(app: AppHandle) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        state.database.clear_play_history()?;
        #[cfg(feature = "ytmusic")]
        crate::providers::ytmusic_cache::schedule(
            std::sync::Arc::clone(&state.database),
            state.paths.cache_dir.clone(),
            state
                .player
                .snapshot()
                .track
                .map(|track| track.id)
                .unwrap_or_default(),
        );
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn history_enabled_get(app: AppHandle) -> Result<bool, AppError> {
    blocking(move || {
        Ok(app
            .state::<AppState>()
            .database
            .setting(HISTORY_ENABLED_KEY)?
            .as_deref()
            != Some("false"))
    })
    .await
}

/// Persist the listening-history preference. Disabling recording leaves
/// existing history intact; the user can clear it separately.
#[tauri::command]
pub async fn history_enabled_set(app: AppHandle, enabled: bool) -> Result<bool, AppError> {
    blocking(move || {
        app.state::<AppState>()
            .database
            .set_setting(HISTORY_ENABLED_KEY, if enabled { "true" } else { "false" })?;
        Ok(enabled)
    })
    .await
}
