//! Home recommendation commands.
//!
//! `recommend_shelves` paints from cache and kicks a background refresh when
//! the payload is older than 12 hours. No network or database work happens on
//! the Tauri main thread.

use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager};

use crate::events::RECOMMEND_UPDATED;
use crate::models::recommend::{RecommendStatus, Shelves};
use crate::providers::registry::ProviderRegistry;
use crate::providers::ProviderId;
use crate::recommend::{self, EngineInput, STALE_SECS};
use crate::state::AppState;
use crate::util::error::AppError;

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn engine_input<'a>(state: &'a AppState) -> EngineInput<'a> {
    let mut input = EngineInput::from_database(&state.database);
    input.ytmusic_enabled = ProviderRegistry::new(state.database.clone())
        .entry(ProviderId::YtMusic)
        .ok()
        .flatten()
        .is_some_and(|entry| entry.enabled);
    input.excluded_picks = state
        .database
        .previous_quick_picks(now_secs() / 86_400)
        .unwrap_or_default();
    input
}

/// Generates, stores and returns shelves. Callers own the refresh flag.
fn generate_and_store(app: &AppHandle) -> Result<Shelves, AppError> {
    let state = app.state::<AppState>();
    let shelves = recommend::generate(&engine_input(&state))?;
    state.database.recommendation_cache_put(&shelves)?;
    let quick_picks: Vec<String> = shelves
        .shelves
        .iter()
        .find(|shelf| shelf.kind == "quick-picks")
        .map(|shelf| shelf.tracks.iter().map(|track| track.id.clone()).collect())
        .unwrap_or_default();
    if !quick_picks.is_empty() {
        state
            .database
            .store_quick_picks(now_secs() / 86_400, &quick_picks)?;
    }
    Ok(shelves)
}

/// Refresh on the caller's worker thread, then announce the new payload.
fn refresh_sync(app: &AppHandle) -> Result<Shelves, AppError> {
    let state = app.state::<AppState>();
    if state
        .recommendations_refreshing
        .swap(true, Ordering::AcqRel)
    {
        return Err(AppError::unavailable(
            "A recommendation refresh is already running.",
        ));
    }
    let result = generate_and_store(app);
    state
        .recommendations_refreshing
        .store(false, Ordering::Release);
    if let Ok(shelves) = &result {
        let _ = app.emit(RECOMMEND_UPDATED, shelves);
    }
    result
}

fn spawn_refresh(app: AppHandle) {
    {
        let state = app.state::<AppState>();
        if state
            .recommendations_refreshing
            .swap(true, Ordering::AcqRel)
        {
            return;
        }
    }
    std::thread::spawn(move || {
        let result = generate_and_store(&app);
        if let Some(state) = app.try_state::<AppState>() {
            state
                .recommendations_refreshing
                .store(false, Ordering::Release);
        }
        match result {
            Ok(shelves) => {
                let _ = app.emit(RECOMMEND_UPDATED, shelves);
            }
            Err(error) => {
                tracing::warn!(code = error.code(), "recommendation refresh failed");
            }
        }
    });
}

#[tauri::command]
pub async fn recommend_shelves(app: AppHandle) -> Result<Shelves, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let cached = app
            .state::<AppState>()
            .database
            .recommendation_cache_get()?;
        match cached {
            Some((generated_at, shelves)) => {
                if now_secs() - generated_at > STALE_SECS {
                    spawn_refresh(app);
                }
                Ok(shelves)
            }
            None => refresh_sync(&app),
        }
    })
    .await
    .map_err(|error| AppError::internal(format!("Recommendation worker failed: {error}")))?
}

#[tauri::command]
pub async fn recommend_refresh(app: AppHandle, force: bool) -> Result<RecommendStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if state.recommendations_refreshing.load(Ordering::Acquire) {
            return Ok(recommend::status(&state.database, true));
        }
        if !force {
            if let Some(generated_at) = state.database.recommendation_cache_generated_at()? {
                if now_secs() - generated_at <= STALE_SECS {
                    return Ok(recommend::status(&state.database, false));
                }
            }
        }
        refresh_sync(&app)?;
        Ok(recommend::status(&state.database, false))
    })
    .await
    .map_err(|error| AppError::internal(format!("Recommendation worker failed: {error}")))?
}

#[tauri::command]
pub async fn recommend_status(app: AppHandle) -> RecommendStatus {
    let state = app.state::<AppState>();
    recommend::status(
        &state.database,
        state.recommendations_refreshing.load(Ordering::Acquire),
    )
}

#[tauri::command]
pub async fn recommend_set_mode(app: AppHandle, mode: String) -> Result<RecommendStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        recommend::set_mode(&state.database, &mode)?;
        // The cached shelves were built for the previous mode.
        state.database.recommendation_cache_clear()?;
        Ok(recommend::status(&state.database, false))
    })
    .await
    .map_err(|error| AppError::internal(format!("Recommendation worker failed: {error}")))?
}

#[tauri::command]
pub async fn recommend_set_lastfm_key(
    app: AppHandle,
    key: Option<String>,
) -> Result<RecommendStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        recommend::set_lastfm_key(&state.database, key.as_deref())?;
        state.database.recommendation_cache_clear()?;
        Ok(recommend::status(&state.database, false))
    })
    .await
    .map_err(|error| AppError::internal(format!("Recommendation worker failed: {error}")))?
}

#[tauri::command]
pub async fn recommend_clear_cache(app: AppHandle) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>()
            .database
            .recommendation_cache_clear()
    })
    .await
    .map_err(|error| AppError::internal(format!("Recommendation worker failed: {error}")))?
}
