use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::models::library::{
    AlbumDetails, AlbumSummary, ArtistDetails, ArtistSummary, LibraryFolder, LibraryStats,
    LibraryTrack, Playlist, ScanProgress, TrackFilter,
};
use crate::scanner;
use crate::state::AppState;
use crate::util::error::AppError;

#[tauri::command]
pub fn liked_list(state: State<'_, AppState>) -> Result<Vec<LibraryTrack>, AppError> {
    state.database.liked_tracks()
}

#[tauri::command]
pub fn liked_toggle(state: State<'_, AppState>, track_id: String) -> Result<bool, AppError> {
    let track_id = track_id.trim();
    if track_id.is_empty() {
        return Err(AppError::invalid_input(
            "Track identifier must not be empty",
        ));
    }
    state.database.toggle_liked_track(track_id)
}

#[tauri::command]
pub fn playlist_list(state: State<'_, AppState>) -> Result<Vec<Playlist>, AppError> {
    state.database.playlists()
}

#[tauri::command]
pub fn playlist_create(
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
) -> Result<Playlist, AppError> {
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
    state.database.create_playlist(name, description)
}

#[tauri::command]
pub fn playlist_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    let id = id.trim();
    if id.is_empty() {
        return Err(AppError::invalid_input(
            "Playlist identifier must not be empty",
        ));
    }
    state.database.delete_playlist(id)
}

#[tauri::command]
pub fn playlist_add_track(
    state: State<'_, AppState>,
    playlist_id: String,
    track_id: String,
) -> Result<Playlist, AppError> {
    let (playlist_id, track_id) = validate_membership_ids(&playlist_id, &track_id)?;
    state.database.add_playlist_track(playlist_id, track_id)
}

#[tauri::command]
pub fn playlist_remove_track(
    state: State<'_, AppState>,
    playlist_id: String,
    track_id: String,
) -> Result<Playlist, AppError> {
    let (playlist_id, track_id) = validate_membership_ids(&playlist_id, &track_id)?;
    state.database.remove_playlist_track(playlist_id, track_id)
}

#[tauri::command]
pub fn playlist_reorder(
    state: State<'_, AppState>,
    playlist_id: String,
    from: usize,
    to: usize,
) -> Result<Playlist, AppError> {
    let playlist_id = playlist_id.trim();
    if playlist_id.is_empty() {
        return Err(AppError::invalid_input(
            "Playlist identifier must not be empty",
        ));
    }
    state.database.reorder_playlist_track(playlist_id, from, to)
}

#[tauri::command]
pub fn playlist_update(
    state: State<'_, AppState>,
    id: String,
    name: String,
    description: Option<String>,
) -> Result<Playlist, AppError> {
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
    state.database.update_playlist(id, name, description)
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
pub fn library_stats(state: State<'_, AppState>) -> Result<LibraryStats, AppError> {
    state.database.stats()
}

#[tauri::command]
pub fn library_folders(state: State<'_, AppState>) -> Result<Vec<LibraryFolder>, AppError> {
    state.database.folders()
}

#[tauri::command]
pub fn library_tracks(
    state: State<'_, AppState>,
    query: Option<String>,
    sort: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
    filter: Option<TrackFilter>,
) -> Result<Vec<LibraryTrack>, AppError> {
    let query = query.and_then(|query| {
        let query = query.trim().to_string();
        (!query.is_empty()).then_some(query)
    });
    state.database.search_tracks(
        query.as_deref(),
        filter.as_ref(),
        sort.as_deref().unwrap_or("title"),
        page.unwrap_or(1),
        page_size.unwrap_or(100),
    )
}

#[tauri::command]
pub fn library_albums(
    state: State<'_, AppState>,
    query: Option<String>,
    sort: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<AlbumSummary>, AppError> {
    state.database.albums(
        query.as_deref(),
        sort.as_deref().unwrap_or("title"),
        limit.unwrap_or(1_000),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
pub fn library_album(state: State<'_, AppState>, id: String) -> Result<AlbumDetails, AppError> {
    state.database.album(&id)
}

#[tauri::command]
pub fn library_artists(
    state: State<'_, AppState>,
    query: Option<String>,
    sort: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<ArtistSummary>, AppError> {
    state.database.artists(
        query.as_deref(),
        sort.as_deref().unwrap_or("name"),
        limit.unwrap_or(1_000),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
pub fn library_artist(state: State<'_, AppState>, id: String) -> Result<ArtistDetails, AppError> {
    state.database.artist(&id)
}

#[tauri::command]
pub fn library_add_folder(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<LibraryFolder>, AppError> {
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
    state.database.add_folder(&path.to_string_lossy())?;
    state.database.folders()
}

#[tauri::command]
pub fn library_remove_folder(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<LibraryFolder>, AppError> {
    state.database.remove_folder(path.trim())?;
    state.database.folders()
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

#[tauri::command]
pub fn library_artwork(state: State<'_, AppState>, hash: String) -> Result<Vec<u8>, AppError> {
    if hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::invalid_input("Invalid artwork identifier"));
    }
    Ok(std::fs::read(
        state
            .paths
            .cache_dir
            .join("artwork")
            .join(format!("{hash}.webp")),
    )?)
}
