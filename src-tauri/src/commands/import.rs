//! Playlist import commands.
//!
//! Reading Spotify and matching rows run on a blocking worker. Progress is
//! emitted as `import:progress`; cancellation is a shared atomic checked
//! between pages and rows.

use std::io::Read;
use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::player::blocking;
use crate::events::{IMPORT_DONE, IMPORT_PROGRESS};
use crate::import::{file, ImportRunner};
use crate::models::import::{
    ImportPlaylist, ImportProgress, ImportReadiness, ImportReport, ImportSelection, ImportedItem,
    SpotifyImportData,
};
use crate::providers::registry::ProviderRegistry;
use crate::providers::spotify::{self, SpotifyProvider};
use crate::providers::spotify_import::SpotifyImportReader;
use crate::providers::spotify_public::{fetch_public_playlist, resolve_playlist_id};
use crate::providers::ProviderId;
use crate::state::AppState;
use crate::util::error::AppError;

const MAX_IMPORT_FILE_BYTES: u64 = 32 * 1024 * 1024;

fn spotify_provider(state: &AppState) -> Result<SpotifyProvider, AppError> {
    let client_id = state
        .database
        .setting(ProviderId::Spotify.as_str())?
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::unauthorized("Add your Spotify client ID in Settings first."))?;
    SpotifyProvider::new(&client_id, state.credentials.clone())
}

fn ytmusic_enabled(database: &std::sync::Arc<crate::database::Database>) -> bool {
    ProviderRegistry::new(database.clone())
        .entry(ProviderId::YtMusic)
        .ok()
        .flatten()
        .is_some_and(|entry| entry.enabled)
}

fn disconnected_readiness() -> ImportReadiness {
    ImportReadiness {
        connected: false,
        can_import: false,
        scopes: Vec::new(),
        missing_scopes: spotify::IMPORT_SCOPES
            .iter()
            .map(|scope| (*scope).to_owned())
            .collect(),
    }
}

fn readiness_for(state: &AppState) -> ImportReadiness {
    let provider = match spotify_provider(state) {
        Ok(provider) => provider,
        Err(_) => return disconnected_readiness(),
    };
    let connected = provider.is_connected();
    let scopes = provider.scopes();
    let missing_scopes = provider.missing_import_scopes();
    ImportReadiness {
        connected,
        can_import: connected && missing_scopes.is_empty(),
        scopes,
        missing_scopes,
    }
}

/// Whether the stored Spotify token can reach playlist import. Loading the
/// token touches the OS keyring, so it runs on a worker thread.
#[tauri::command]
pub async fn import_readiness(app: AppHandle) -> ImportReadiness {
    blocking(move || Ok::<_, AppError>(readiness_for(&app.state::<AppState>())))
        .await
        .unwrap_or_else(|_| disconnected_readiness())
}

/// Read every playlist and the liked songs. Nothing is written to the library.
#[tauri::command]
pub async fn spotify_import_read(app: AppHandle) -> Result<SpotifyImportData, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let provider = spotify_provider(&state)?;
        let cancel = || state.import_cancelled.load(Ordering::Relaxed);
        let progress = |_: ImportProgress| {};
        SpotifyImportReader::new(&provider, &cancel, &progress)?.read_all()
    })
    .await
}

/// Run a Spotify import for the selected playlists.
#[tauri::command]
pub async fn import_run_spotify(
    app: AppHandle,
    selection: ImportSelection,
) -> Result<ImportReport, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if state.import_active.swap(true, Ordering::AcqRel) {
            return Err(AppError::unavailable("An import is already running."));
        }
        state.import_cancelled.store(false, Ordering::Release);
        let result = (|| {
            let provider = spotify_provider(&state)?;
            let cancel = || state.import_cancelled.load(Ordering::Relaxed);
            let emitter = app.clone();
            let progress = move |event: ImportProgress| {
                let _ = emitter.emit(IMPORT_PROGRESS, event);
            };
            let reader = SpotifyImportReader::new(&provider, &cancel, &progress)?;
            let data = reader.read_all()?;
            if data.cancelled {
                return Ok(ImportReport {
                    cancelled: true,
                    ..ImportReport::default()
                });
            }
            let runner = ImportRunner::new(
                &state.database,
                ytmusic_enabled(&state.database),
                &cancel,
                &progress,
            );
            let mut report = runner.run(data.playlists, &selection)?;
            report.skipped_episodes = data.skipped_episodes;
            report.skipped_local_files = data.skipped_local_files;
            report.skipped_playlists = data.skipped_playlists;
            let _ = app.emit(IMPORT_DONE, &report);
            Ok(report)
        })();
        state.import_active.store(false, Ordering::Release);
        result
    })
    .await
}

/// Import a downloaded Spotify JSON file or an Exportify CSV. No network.
#[tauri::command]
pub async fn import_run_file(
    app: AppHandle,
    path: String,
    selection: ImportSelection,
) -> Result<ImportReport, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if state.import_active.swap(true, Ordering::AcqRel) {
            return Err(AppError::unavailable("An import is already running."));
        }
        state.import_cancelled.store(false, Ordering::Release);
        let result = (|| {
            let metadata = std::fs::metadata(&path)?;
            if metadata.len() > MAX_IMPORT_FILE_BYTES {
                return Err(AppError::invalid_input(
                    "That import file is larger than 32 MB.",
                ));
            }
            let mut text = String::new();
            std::fs::File::open(&path)?.read_to_string(&mut text)?;
            let stem = std::path::Path::new(&path)
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or("Imported playlist");
            let extension = std::path::Path::new(&path)
                .extension()
                .and_then(|extension| extension.to_str())
                .unwrap_or_default()
                .to_lowercase();
            let playlists: Vec<ImportPlaylist> = if extension == "csv" {
                vec![file::parse_csv(&text, stem)?]
            } else {
                file::parse_json(&text, stem)?
            };
            let cancel = || state.import_cancelled.load(Ordering::Relaxed);
            let emitter = app.clone();
            let progress = move |event: ImportProgress| {
                let _ = emitter.emit(IMPORT_PROGRESS, event);
            };
            let runner = ImportRunner::new(
                &state.database,
                ytmusic_enabled(&state.database),
                &cancel,
                &progress,
            );
            let report = runner.run(playlists, &selection)?;
            let _ = app.emit(IMPORT_DONE, &report);
            Ok(report)
        })();
        state.import_active.store(false, Ordering::Release);
        result
    })
    .await
}

/// Import a single Spotify playlist by URL.
/// Supports https://open.spotify.com/playlist/{id} and spotify:playlist:{id}.
#[tauri::command]
pub async fn import_run_spotify_url(
    app: AppHandle,
    url: String,
    selection: ImportSelection,
) -> Result<ImportReport, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if state.import_active.swap(true, Ordering::AcqRel) {
            return Err(AppError::unavailable("An import is already running."));
        }
        state.import_cancelled.store(false, Ordering::Release);
        let result = (|| {
            // Parse playlist ID from URL
            let playlist_id = resolve_playlist_id(&url)?;
            let provider = spotify_provider(&state)?;
            let cancel = || state.import_cancelled.load(Ordering::Relaxed);
            let emitter = app.clone();
            let progress = move |event: ImportProgress| {
                let _ = emitter.emit(IMPORT_PROGRESS, event);
            };
            let reader = SpotifyImportReader::new(&provider, &cancel, &progress)?;
            let playlist = reader.read_playlist(&playlist_id)?;
            let runner = ImportRunner::new(
                &state.database,
                ytmusic_enabled(&state.database),
                &cancel,
                &progress,
            );
            let report = runner.run(vec![playlist], &selection)?;
            let _ = app.emit(IMPORT_DONE, &report);
            Ok(report)
        })();
        state.import_active.store(false, Ordering::Release);
        result
    })
    .await
}

/// Import a public Spotify playlist by URL (no API key, no OAuth).
/// Reads the public embed page (LastWave's method) and matches tracks against local/other providers.
#[tauri::command]
pub async fn import_run_spotify_public(
    app: AppHandle,
    url: String,
    selection: ImportSelection,
) -> Result<ImportReport, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if state.import_active.swap(true, Ordering::AcqRel) {
            return Err(AppError::unavailable("An import is already running."));
        }
        state.import_cancelled.store(false, Ordering::Release);
        let result = (|| {
            // Parse playlist ID from URL
            let playlist_id = resolve_playlist_id(&url)?;
            let cancel = || state.import_cancelled.load(Ordering::Relaxed);
            let emitter = app.clone();
            let progress = move |event: ImportProgress| {
                let _ = emitter.emit(IMPORT_PROGRESS, event);
            };
            // Fetch and parse the public playlist
            let playlist = fetch_public_playlist(&playlist_id)?;
            progress(ImportProgress {
                stage: "matching".into(),
                done: 0,
                total: playlist.tracks.len() as u64,
                message: format!("Matching {} tracks…", playlist.tracks.len()),
            });
            let runner = ImportRunner::new(
                &state.database,
                ytmusic_enabled(&state.database),
                &cancel,
                &progress,
            );
            let report = runner.run(vec![playlist], &selection)?;
            let _ = app.emit(IMPORT_DONE, &report);
            Ok(report)
        })();
        state.import_active.store(false, Ordering::Release);
        result
    })
    .await
}

/// Ask a running import to stop after the current page or row.
#[tauri::command]
pub fn import_cancel(state: State<'_, AppState>) -> bool {
    state.import_cancelled.store(true, Ordering::Release);
    state.import_active.load(Ordering::Acquire)
}

/// Stored rows for a playlist, including unmatched ones.
#[tauri::command]
pub async fn import_playlist_items(
    app: AppHandle,
    playlist_id: String,
) -> Result<Vec<ImportedItem>, AppError> {
    blocking(move || {
        app.state::<AppState>()
            .database
            .imported_items(&playlist_id)
    })
    .await
}

/// Run matching again for an imported playlist after the library changed.
#[tauri::command]
pub async fn import_rematch(app: AppHandle, playlist_id: String) -> Result<ImportReport, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if state.import_active.swap(true, Ordering::AcqRel) {
            return Err(AppError::unavailable("An import is already running."));
        }
        state.import_cancelled.store(false, Ordering::Release);
        let result = (|| {
            let playlist = state
                .database
                .playlists()?
                .into_iter()
                .find(|playlist| playlist.id == playlist_id)
                .ok_or_else(|| AppError::not_found("That playlist no longer exists."))?;
            let (source, source_ref, _) = state
                .database
                .playlist_import_source(&playlist_id)?
                .ok_or_else(|| AppError::invalid_input("That playlist was not imported."))?;
            let items = state.database.imported_items(&playlist_id)?;
            let rebuilt =
                crate::import::playlist_from_items(&playlist.name, &source, &source_ref, &items);
            let cancel = || state.import_cancelled.load(Ordering::Relaxed);
            let emitter = app.clone();
            let progress = move |event: ImportProgress| {
                let _ = emitter.emit(IMPORT_PROGRESS, event);
            };
            let runner = ImportRunner::new(
                &state.database,
                ytmusic_enabled(&state.database),
                &cancel,
                &progress,
            );
            runner.run(
                vec![rebuilt],
                &ImportSelection {
                    skip_duplicates: false,
                    ..ImportSelection::default()
                },
            )
        })();
        state.import_active.store(false, Ordering::Release);
        result
    })
    .await
}
