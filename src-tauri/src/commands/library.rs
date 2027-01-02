use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::player::blocking;
use crate::models::library::{
    AlbumDetails, AlbumSummary, ArtistDetails, ArtistSummary, LibraryFolder, LibraryStats,
    LibraryTrack, Playlist, ScanProgress, TrackFilter, TrackMetadataUpdate,
};
use crate::scanner;
use crate::state::AppState;
use crate::util::error::AppError;

#[tauri::command]
pub async fn liked_list(app: AppHandle) -> Result<Vec<LibraryTrack>, AppError> {
    blocking(move || app.state::<AppState>().database.liked_tracks()).await
}

#[tauri::command]
pub async fn liked_toggle(app: AppHandle, track_id: String) -> Result<bool, AppError> {
    blocking(move || {
        let track_id = track_id.trim();
        if track_id.is_empty() {
            return Err(AppError::invalid_input(
                "Track identifier must not be empty",
            ));
        }
        app.state::<AppState>()
            .database
            .toggle_liked_track(track_id)
    })
    .await
}

#[tauri::command]
pub async fn playlist_list(app: AppHandle) -> Result<Vec<Playlist>, AppError> {
    blocking(move || app.state::<AppState>().database.playlists()).await
}

#[tauri::command]
pub async fn playlist_create(
    app: AppHandle,
    name: String,
    description: Option<String>,
) -> Result<Playlist, AppError> {
    blocking(move || {
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::invalid_input("Playlist name must not be empty"));
        }
        if name.chars().count() > 200 {
            return Err(AppError::invalid_input(
                "Playlist name must be at most 200 characters",
            ));
        }
        let description = description.unwrap_or_default();
        let description = description.trim();
        if description.chars().count() > 2_000 {
            return Err(AppError::invalid_input(
                "Playlist description must be at most 2000 characters",
            ));
        }
        app.state::<AppState>()
            .database
            .create_playlist(name, description)
    })
    .await
}

#[tauri::command]
pub async fn playlist_delete(app: AppHandle, id: String) -> Result<(), AppError> {
    blocking(move || {
        let id = id.trim();
        if id.is_empty() {
            return Err(AppError::invalid_input(
                "Playlist identifier must not be empty",
            ));
        }
        app.state::<AppState>().database.delete_playlist(id)
    })
    .await
}

#[tauri::command]
pub async fn playlist_add_track(
    app: AppHandle,
    playlist_id: String,
    track_id: String,
) -> Result<Playlist, AppError> {
    blocking(move || {
        let (playlist_id, track_id) = validate_membership_ids(&playlist_id, &track_id)?;
        app.state::<AppState>()
            .database
            .add_playlist_track(playlist_id, track_id)
    })
    .await
}

#[tauri::command]
pub async fn playlist_remove_track(
    app: AppHandle,
    playlist_id: String,
    track_id: String,
) -> Result<Playlist, AppError> {
    blocking(move || {
        let (playlist_id, track_id) = validate_membership_ids(&playlist_id, &track_id)?;
        app.state::<AppState>()
            .database
            .remove_playlist_track(playlist_id, track_id)
    })
    .await
}

#[tauri::command]
pub async fn playlist_reorder(
    app: AppHandle,
    playlist_id: String,
    from: usize,
    to: usize,
) -> Result<Playlist, AppError> {
    blocking(move || {
        let playlist_id = playlist_id.trim();
        if playlist_id.is_empty() {
            return Err(AppError::invalid_input(
                "Playlist identifier must not be empty",
            ));
        }
        app.state::<AppState>()
            .database
            .reorder_playlist_track(playlist_id, from, to)
    })
    .await
}

#[tauri::command]
pub async fn playlist_update(
    app: AppHandle,
    id: String,
    name: String,
    description: Option<String>,
) -> Result<Playlist, AppError> {
    blocking(move || {
        let id = id.trim();
        if id.is_empty() {
            return Err(AppError::invalid_input(
                "Playlist identifier must not be empty",
            ));
        }
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::invalid_input("Playlist name must not be empty"));
        }
        if name.chars().count() > 200 {
            return Err(AppError::invalid_input(
                "Playlist name must be at most 200 characters",
            ));
        }
        let description = description.unwrap_or_default();
        let description = description.trim();
        if description.chars().count() > 2_000 {
            return Err(AppError::invalid_input(
                "Playlist description must be at most 2000 characters",
            ));
        }
        app.state::<AppState>()
            .database
            .update_playlist(id, name, description)
    })
    .await
}

fn validate_membership_ids<'a>(
    playlist_id: &'a str,
    track_id: &'a str,
) -> Result<(&'a str, &'a str), AppError> {
    let playlist_id = playlist_id.trim();
    let track_id = track_id.trim();
    if playlist_id.is_empty() {
        return Err(AppError::invalid_input(
            "Playlist identifier must not be empty",
        ));
    }
    if track_id.is_empty() {
        return Err(AppError::invalid_input(
            "Track identifier must not be empty",
        ));
    }
    Ok((playlist_id, track_id))
}

#[tauri::command]
pub async fn library_stats(app: AppHandle) -> Result<LibraryStats, AppError> {
    blocking(move || app.state::<AppState>().database.stats()).await
}

#[tauri::command]
pub async fn library_folders(app: AppHandle) -> Result<Vec<LibraryFolder>, AppError> {
    blocking(move || app.state::<AppState>().database.folders()).await
}

#[tauri::command]
pub async fn library_tracks(
    app: AppHandle,
    query: Option<String>,
    sort: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
    filter: Option<TrackFilter>,
) -> Result<Vec<LibraryTrack>, AppError> {
    blocking(move || {
        let query = query.and_then(|query| {
            let query = query.trim().to_string();
            (!query.is_empty()).then_some(query)
        });
        app.state::<AppState>().database.search_tracks(
            query.as_deref(),
            filter.as_ref(),
            sort.as_deref().unwrap_or("title"),
            page.unwrap_or(1),
            page_size.unwrap_or(100),
        )
    })
    .await
}

#[tauri::command]
pub async fn library_albums(
    app: AppHandle,
    query: Option<String>,
    sort: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<AlbumSummary>, AppError> {
    blocking(move || {
        app.state::<AppState>().database.albums(
            query.as_deref(),
            sort.as_deref().unwrap_or("title"),
            limit.unwrap_or(1_000),
            offset.unwrap_or(0),
        )
    })
    .await
}

#[tauri::command]
pub async fn library_album(app: AppHandle, id: String) -> Result<AlbumDetails, AppError> {
    blocking(move || app.state::<AppState>().database.album(&id)).await
}

#[tauri::command]
pub async fn library_artists(
    app: AppHandle,
    query: Option<String>,
    sort: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<ArtistSummary>, AppError> {
    blocking(move || {
        app.state::<AppState>().database.artists(
            query.as_deref(),
            sort.as_deref().unwrap_or("name"),
            limit.unwrap_or(1_000),
            offset.unwrap_or(0),
        )
    })
    .await
}

#[tauri::command]
pub async fn library_artist(app: AppHandle, id: String) -> Result<ArtistDetails, AppError> {
    blocking(move || app.state::<AppState>().database.artist(&id)).await
}

#[tauri::command]
pub async fn library_add_folder(
    app: AppHandle,
    path: String,
) -> Result<Vec<LibraryFolder>, AppError> {
    blocking(move || {
        let path = PathBuf::from(path.trim());
        if !path.is_absolute() {
            return Err(AppError::invalid_input("Choose an absolute folder path"));
        }
        let path = crate::util::fs::simplify(path.canonicalize()?);
        if !path.is_dir() {
            return Err(AppError::invalid_input(
                "The selected library path is not a folder",
            ));
        }
        let state = app.state::<AppState>();
        state.database.add_folder(&path.to_string_lossy())?;
        state.database.folders()
    })
    .await
}

#[tauri::command]
pub async fn library_remove_folder(
    app: AppHandle,
    path: String,
) -> Result<Vec<LibraryFolder>, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        state.database.remove_folder(path.trim())?;
        state.database.folders()
    })
    .await
}

#[tauri::command]
pub fn library_scan_start(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), AppError> {
    let path = PathBuf::from(path.trim());
    if !path.is_absolute() {
        return Err(AppError::invalid_input("Choose an absolute folder path"));
    }
    let cancel = state.scan.begin()?;
    let cache_dir = state.paths.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = path.to_string_lossy().to_string();
        let emit = |progress: ScanProgress| {
            let _ = app.emit("library:scan", progress);
        };
        let result = {
            let state = app.state::<AppState>();
            scanner::scan_folder(&state.database, &path, &cache_dir, &cancel, |progress| {
                let _ = app.emit("library:scan", progress);
            })
        };
        match result {
            Ok(report) => emit(ScanProgress {
                folder,
                scanned: report.scanned,
                total: None,
                errors: report.errors,
                state: if report.cancelled {
                    "cancelled".into()
                } else {
                    "ready".into()
                },
            }),
            Err(error) => {
                tracing::warn!(error = %error, "library scan failed");
                emit(ScanProgress {
                    folder,
                    scanned: 0,
                    total: None,
                    errors: 1,
                    state: "error".into(),
                });
            }
        }
        app.state::<AppState>().scan.finish();
        let _ = app.emit("library:changed", ());
    });
    Ok(())
}

#[tauri::command]
pub fn library_scan_cancel(state: State<'_, AppState>) {
    state.scan.cancel();
}

/// Writes edited metadata tags into a local audio file and returns the
/// refreshed library row. Provider tracks have no local file to edit.
#[tauri::command]
pub async fn library_update_track(
    app: AppHandle,
    track_id: String,
    update: TrackMetadataUpdate,
) -> Result<LibraryTrack, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if track_id.trim().is_empty() {
            return Err(AppError::invalid_input(
                "Track identifier must not be empty",
            ));
        }
        crate::scanner::edit_tags(
            &state.database,
            track_id.trim(),
            &update,
            &state.paths.cache_dir,
        )
    })
    .await
}

#[tauri::command]
pub async fn library_artwork(app: AppHandle, hash: String) -> Result<Vec<u8>, AppError> {
    blocking(move || {
        if hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(AppError::invalid_input("Invalid artwork identifier"));
        }
        let state = app.state::<AppState>();
        Ok(std::fs::read(
            state
                .paths
                .cache_dir
                .join("artwork")
                .join(format!("{hash}.webp")),
        )?)
    })
    .await
}
