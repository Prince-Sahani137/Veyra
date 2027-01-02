//! Provider commands: configuration, search and Spotify remote control.
//!
//! Every network call runs on a blocking worker, never on the UI thread.

use std::sync::atomic::Ordering;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::player::blocking;
use crate::events::{PROVIDER_SPOTIFY_AUTH, PROVIDER_SPOTIFY_PLAYBACK_AUTH};
use crate::models::library::LibraryTrack;
use crate::providers::jamendo::JamendoProvider;
use crate::providers::registry::ProviderRegistry;
use crate::providers::spotify::{self, SpotifyProvider};
use crate::providers::types::{
    ProviderOverview, ProviderShelf, ProviderStatus, ProviderTrack, RemoteState, SearchResults,
};
use crate::providers::{
    MusicProvider, ProviderId, RemoteAction, RemoteControl, SearchKinds, SearchQuery,
};
use crate::state::AppState;
use crate::util::error::AppError;

/// How long the browser sign-in may stay open before the loopback listener gives up.
const SPOTIFY_AUTH_TIMEOUT: Duration = Duration::from_secs(180);

/// Payload for the `provider:spotify-auth` event.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SpotifyAuthPayload {
    connected: bool,
    message: Option<String>,
}

/// Reads a user-supplied provider client ID from settings.
fn client_id(state: &AppState, id: ProviderId) -> Result<String, AppError> {
    state
        .database
        .setting(id.as_str())?
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            AppError::unauthorized(format!(
                "Add your {} client ID in Settings first.",
                provider_name(id)
            ))
        })
}

fn provider_name(id: ProviderId) -> &'static str {
    match id {
        ProviderId::Jamendo => "Jamendo",
        ProviderId::Spotify => "Spotify",
        ProviderId::YtMusic => "YouTube Music",
    }
}

fn spotify(state: &AppState) -> Result<SpotifyProvider, AppError> {
    SpotifyProvider::new(
        &client_id(state, ProviderId::Spotify)?,
        state.credentials.clone(),
    )
}

/// Status row for the bundled YouTube Music provider.
#[cfg(feature = "ytmusic")]
fn ytmusic_status(enabled: bool) -> ProviderStatus {
    let provider = crate::providers::ytmusic::YtMusicProvider::detect();
    let available = provider.is_some();
    ProviderStatus {
        id: ProviderId::YtMusic,
        name: "YouTube Music".into(),
        capabilities: provider.map(|p| p.capabilities()).unwrap_or_default(),
        configured: available,
        connected: available && enabled,
    }
}

/// Turns the bundled YouTube Music provider on or off. Other providers are enabled by
/// saving a client ID, so they reject this command.
#[tauri::command]
pub async fn provider_set_enabled(
    app: AppHandle,
    provider: String,
    enabled: bool,
) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let id = ProviderId::parse(&provider)?;
        if id != ProviderId::YtMusic {
            return Err(AppError::unsupported(
                "Only YouTube Music uses an enable switch; other providers are enabled by adding a client ID.",
            ));
        }

        #[cfg(feature = "ytmusic")]
        {
            if enabled && !crate::providers::ytmusic::YtMusicProvider::is_available() {
                return Err(AppError::unsupported(
                    "The bundled yt-dlp executable is unavailable. Reinstall Veyra or install yt-dlp separately, then retry.",
                ));
            }
            ProviderRegistry::new(state.database.clone()).set_enabled(id, enabled)
        }

        #[cfg(not(feature = "ytmusic"))]
        {
            let _ = (state, enabled);
            Err(AppError::unsupported(
                "This build does not include the YouTube Music provider.",
            ))
        }
    })
    .await
}

/// List enabled providers from the registry, with their capabilities and connection status.
#[tauri::command]
pub async fn provider_list(app: AppHandle) -> Result<ProviderOverview, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let registry = ProviderRegistry::new(state.database.clone());
        let entries = registry.enabled().unwrap_or_default();
        let mut providers = Vec::new();
        for entry in &entries {
            let configured = state
                .database
                .setting(entry.id.as_str())?
                .is_some_and(|value| !value.trim().is_empty());
            let (capabilities, connected) = match entry.id {
                // Jamendo has no account: a saved client ID is what makes it usable,
                // so "connected" means "configured" and the search page picks it up.
                ProviderId::Jamendo => (
                    JamendoProvider::new("placeholder").map(|p| p.capabilities())?,
                    configured,
                ),
                ProviderId::Spotify => (
                    SpotifyProvider::new(
                        "0123456789abcdef0123456789abcdef",
                        state.credentials.clone(),
                    )
                    .map(|p| p.capabilities())?,
                    configured && spotify(&state).is_ok_and(|p| p.is_connected()),
                ),
                ProviderId::YtMusic => continue,
            };
            providers.push(ProviderStatus {
                id: entry.id,
                name: entry.display_name.clone(),
                capabilities,
                configured,
                connected,
            });
        }
        #[cfg(feature = "ytmusic")]
        {
            // Shown even when disabled, so the settings toggle can re-enable it.
            let enabled = registry
                .entry(ProviderId::YtMusic)?
                .is_some_and(|entry| entry.enabled);
            providers.push(ytmusic_status(enabled));
        }
        Ok(ProviderOverview {
            providers,
            credential_backend: state.credentials.backend().to_string(),
            spotify_redirect_uri: spotify::redirect_uri(spotify::LOOPBACK_PORT),
        })
    })
    .await
    .map_err(|_| AppError::internal("provider task failed"))?
}

/// Saves (or, when empty, clears) the user's own client ID.
#[tauri::command]
pub async fn provider_set_client_id(
    app: AppHandle,
    provider: String,
    client_id: String,
) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let id = ProviderId::parse(&provider)?;
        match id {
            ProviderId::Jamendo => {
                if client_id.is_empty() {
                    state.database.delete_setting(id.as_str())?;
                } else {
                    crate::providers::jamendo::validate_client_id(&client_id)?;
                    state.database.set_setting(id.as_str(), &client_id)?;
                }
            }
            ProviderId::Spotify => {
                if client_id.is_empty() {
                    state.database.delete_setting(id.as_str())?;
                } else {
                    crate::providers::spotify::validate_client_id(&client_id)?;
                    state.database.set_setting(id.as_str(), &client_id)?;
                }
            }
            ProviderId::YtMusic => {}
        }
        Ok(())
    })
    .await
}

/// Search one provider. Jamendo, YouTube Music and Spotify can all play
/// through Veyra's engine (Spotify needs playback connected in Settings).
#[tauri::command]
pub async fn provider_search(
    app: AppHandle,
    provider: String,
    text: String,
    limit: u32,
    tracks: bool,
    albums: bool,
    artists: bool,
) -> Result<SearchResults, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let id = ProviderId::parse(&provider)?;
        let query = SearchQuery::new(
            &text,
            limit,
            SearchKinds {
                tracks,
                albums,
                artists,
            },
        )?;
        match id {
            ProviderId::Jamendo => JamendoProvider::new(&client_id(&state, id)?)?.search(&query),
            ProviderId::Spotify => spotify(&state)?.search(&query),
            ProviderId::YtMusic => {
                #[cfg(feature = "ytmusic")]
                {
                    let provider = crate::providers::ytmusic::YtMusicProvider::detect()
                        .ok_or_else(|| {
                            AppError::unsupported(
                                "The bundled yt-dlp executable is unavailable. Reinstall Veyra or install yt-dlp separately, then retry.",
                            )
                        })?;
                    provider.search(&query)
                }
                #[cfg(not(feature = "ytmusic"))]
                {
                    Err(AppError::unsupported(
                        "This build does not include the YouTube Music provider.",
                    ))
                }
            }
        }
    })
    .await
}

/// Payload for the `provider:download` event.
#[cfg(feature = "ytmusic")]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgressPayload {
    id: String,
    state: &'static str,
    percent: u8,
    message: Option<String>,
}

/// Starts resolving a YouTube Music stream in the background (row hover), so
/// the click that follows plays without the multi-second wait. Never fails.
#[tauri::command]
pub async fn provider_prefetch_stream(provider: String, id: String) {
    let _ = blocking(move || {
        #[cfg(feature = "ytmusic")]
        if ProviderId::parse(&provider).is_ok_and(|parsed| parsed == ProviderId::YtMusic) {
            if let Some(yt) = crate::providers::ytmusic::YtMusicProvider::detect() {
                yt.prefetch_stream(&id);
            }
        }
        #[cfg(not(feature = "ytmusic"))]
        let _ = (provider, id);
        Ok(())
    })
    .await;
}

/// Fills artist and duration for the fast YouTube Music search rows.
#[tauri::command]
pub async fn provider_enrich_tracks(
    provider: String,
    tracks: Vec<ProviderTrack>,
) -> Result<Vec<ProviderTrack>, AppError> {
    blocking(move || {
        let id = ProviderId::parse(&provider)?;
        match id {
            ProviderId::YtMusic => {
                #[cfg(feature = "ytmusic")]
                {
                    let provider = crate::providers::ytmusic::YtMusicProvider::detect()
                        .ok_or_else(|| {
                            AppError::unsupported(
                                "The bundled yt-dlp executable is unavailable. Reinstall Veyra or install yt-dlp separately, then retry.",
                            )
                        })?;
                    Ok(provider.enrich_tracks(&tracks))
                }
                #[cfg(not(feature = "ytmusic"))]
                {
                    let _ = tracks;
                    Err(AppError::unsupported(
                        "This build does not include the YouTube Music provider.",
                    ))
                }
            }
            // Other providers already return complete rows.
            _ => Ok(tracks),
        }
    })
    .await
}

/// Downloads a YouTube Music track into Veyra's own data folder and imports it.
#[tauri::command]
pub async fn provider_download_track(
    app: AppHandle,
    track: ProviderTrack,
) -> Result<LibraryTrack, AppError> {
    blocking(move || {
        if track.provider != ProviderId::YtMusic {
            return Err(AppError::unsupported(
                "Only YouTube Music tracks can be downloaded.",
            ));
        }
        #[cfg(feature = "ytmusic")]
        {
            let state = app.state::<AppState>();
            let provider =
                crate::providers::ytmusic::YtMusicProvider::detect().ok_or_else(|| {
                    AppError::unsupported("The bundled yt-dlp executable is unavailable. Reinstall Veyra or install yt-dlp separately, then retry.")
                })?;
            let downloads = state.paths.downloads_dir.clone();
            std::fs::create_dir_all(&downloads)?;
            let emit = |state_name: &'static str, percent: u8, message: Option<String>| {
                let _ = app.emit(
                    crate::events::PROVIDER_DOWNLOAD,
                    DownloadProgressPayload {
                        id: track.id.clone(),
                        state: state_name,
                        percent,
                        message,
                    },
                );
            };
            emit("downloading", 0, None);
            let result = provider
                .download(&track.id, &downloads, |percent| {
                    emit("downloading", percent, None);
                })
                .and_then(|path| {
                    crate::scanner::import_file(
                        &state.database,
                        &path,
                        &downloads,
                        &state.paths.cache_dir,
                    )
                });
            match result {
                Ok(library_track) => {
                    emit("ready", 100, None);
                    Ok(library_track)
                }
                Err(error) => {
                    emit("error", 0, Some(error.to_string()));
                    Err(error)
                }
            }
        }
        #[cfg(not(feature = "ytmusic"))]
        {
            let _ = app;
            let _ = track;
            Err(AppError::unsupported(
                "This build does not include the YouTube Music provider.",
            ))
        }
    })
    .await
}

/// Capability report for native Spotify playback through the device-flow
/// session and local PlayPlay decoder.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyPlaybackCapabilities {
    pub available: bool,
    pub platform_supported: bool,
    pub requires_premium: bool,
    pub reason: String,
}

#[tauri::command]
pub fn spotify_playback_capabilities() -> SpotifyPlaybackCapabilities {
    SpotifyPlaybackCapabilities {
        available: true,
        platform_supported: true,
        requires_premium: true,
        reason: "Veyra's native audio engine can play Spotify tracks after you connect Spotify playback. Spotify Premium may be required, and availability depends on Spotify's service."
            .to_owned(),
    }
}

/// Response shown while a Spotify device-code sign-in is waiting for approval.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyPlaybackLogin {
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: u64,
}

/// Starts the device-code sign-in for native Spotify playback. Opens the
/// approval page in the browser and polls on a background thread; the result
/// arrives as a `provider:spotify-playback-auth` event.
#[tauri::command]
pub async fn spotify_playback_login_start(
    app: AppHandle,
) -> Result<SpotifyPlaybackLogin, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if state
            .spotify_auth_active
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Err(AppError::invalid_input(
                "A Spotify sign-in is already in progress.",
            ));
        }
        let login = match crate::providers::spotify_playback::start_device_login() {
            Ok(login) => login,
            Err(error) => {
                state.spotify_auth_active.store(false, Ordering::Release);
                return Err(error);
            }
        };
        let target = if login.verification_uri_complete.is_empty() {
            login.verification_uri.clone()
        } else {
            login.verification_uri_complete.clone()
        };
        let _ = crate::util::browser::open_url(&target);
        let view = SpotifyPlaybackLogin {
            user_code: login.user_code.clone(),
            verification_uri: login.verification_uri.clone(),
            verification_uri_complete: login.verification_uri_complete.clone(),
            expires_in: login.expires_in,
        };
        let store = state.credentials.clone();
        let worker_login = login.clone();
        let emitter = app.clone();
        if let Err(error) = std::thread::Builder::new()
            .name("spotify-playback-auth".into())
            .spawn(move || {
                let result =
                    crate::providers::spotify_playback::wait_for_device_login(&store, &worker_login);
                let state = emitter.state::<AppState>();
                state.spotify_auth_active.store(false, Ordering::Release);
                let payload = match result {
                    Ok(()) => SpotifyAuthPayload {
                        connected: true,
                        message: None,
                    },
                    Err(error) => SpotifyAuthPayload {
                        connected: false,
                        message: Some(error.to_string()),
                    },
                };
                let _ = emitter.emit(PROVIDER_SPOTIFY_PLAYBACK_AUTH, payload);
            })
        {
            state.spotify_auth_active.store(false, Ordering::Release);
            return Err(AppError::internal(format!(
                "Could not start the Spotify sign-in: {error}"
            )));
        }
        Ok(view)
    })
    .await
}

/// Whether native Spotify playback is connected.
#[tauri::command]
pub async fn spotify_playback_status(app: AppHandle) -> Result<bool, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        Ok(crate::providers::spotify_playback::is_connected(
            &state.credentials,
        ))
    })
    .await
}

/// Forgets the native Spotify playback session.
#[tauri::command]
pub async fn spotify_playback_disconnect(app: AppHandle) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        crate::providers::spotify_playback::disconnect(&state.credentials)
    })
    .await
}

/// Status of the YouTube Music top-ten offline cache.
#[tauri::command]
pub async fn ytmusic_cache_status(
    app: AppHandle,
) -> Result<crate::providers::ytmusic_cache::CacheStatus, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        Ok(crate::providers::ytmusic_cache::status(
            &state.paths.cache_dir,
        ))
    })
    .await
}

/// Clears the offline cache (except the active playback file) so the next
/// reconciliation can re-download from scratch.
#[tauri::command]
pub async fn ytmusic_cache_clear(
    app: AppHandle,
) -> Result<crate::providers::ytmusic_cache::CacheStatus, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        crate::providers::ytmusic_cache::clear(&state.paths.cache_dir)
    })
    .await
}

/// Requests an immediate background reconciliation of the top-ten cache.
#[tauri::command]
pub async fn ytmusic_cache_refresh(app: AppHandle) -> Result<(), AppError> {
    #[cfg(feature = "ytmusic")]
    {
        let state = app.state::<AppState>();
        crate::providers::ytmusic_cache::schedule(
            std::sync::Arc::clone(&state.database),
            state.paths.cache_dir.clone(),
            String::new(),
        );
        Ok(())
    }
    #[cfg(not(feature = "ytmusic"))]
    {
        let _ = app;
        Err(AppError::unsupported(
            "This build does not include the YouTube Music provider.",
        ))
    }
}

/// Starts the Spotify OAuth PKCE flow: binds the loopback listener, returns the
/// authorisation URL and opens it in the default browser. The outcome arrives
/// as a `provider:spotify-auth` event, never as the command result.
#[tauri::command]
pub async fn spotify_auth_start(app: AppHandle) -> Result<String, AppError> {
    let request = blocking({
        let app = app.clone();
        move || {
            let state = app.state::<AppState>();
            let provider = spotify(&state)?;
            let listener = spotify::bind_loopback(spotify::LOOPBACK_PORT)?;
            let request = provider.begin_auth(spotify::LOOPBACK_PORT)?;
            let url = request.url.clone();
            crate::util::browser::open_url(&url)?;

            let emitter = app.clone();
            std::thread::Builder::new()
                .name("spotify-auth".into())
                .spawn(move || {
                    let result =
                        spotify::wait_for_callback(&listener, &request.state, SPOTIFY_AUTH_TIMEOUT)
                            .and_then(|code| provider.complete_auth(&request, &code));
                    let payload = match result {
                        Ok(()) => SpotifyAuthPayload {
                            connected: true,
                            message: None,
                        },
                        Err(error) => SpotifyAuthPayload {
                            connected: false,
                            message: Some(error.to_string()),
                        },
                    };
                    let _ = emitter.emit(PROVIDER_SPOTIFY_AUTH, payload);
                })
                .map_err(|error| {
                    AppError::internal(format!("Could not start the Spotify sign-in: {error}"))
                })?;
            Ok(url)
        }
    })
    .await?;
    Ok(request)
}

/// Removes the stored Spotify refresh token. Works even if the client ID was
/// cleared from settings in the meantime. Keyring calls block on the OS
/// credential store, so they run on a worker rather than the main thread.
#[tauri::command]
pub async fn spotify_disconnect(app: AppHandle) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        state.credentials.delete(spotify::TOKEN_KEY)
    })
    .await
}

/// Mirrors the user's active Spotify Connect session. `None` means no device.
#[tauri::command]
pub async fn spotify_remote_state(app: AppHandle) -> Result<Option<RemoteState>, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        spotify(&state)?.remote_state()
    })
    .await
}

/// Sends play/pause/next/previous/seek to the active Spotify device.
#[tauri::command]
pub async fn spotify_remote_control(app: AppHandle, action: RemoteAction) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        spotify(&state)?.remote_control(action)
    })
    .await
}

// ---------------------------------------------------------------------------
// YouTube Music: yt-dlp options and "Made for you" discovery
// ---------------------------------------------------------------------------

/// Settings key holding the path to the user's exported `cookies.txt`.
const YTDLP_COOKIES_KEY: &str = "ytmusic_cookies_file";
const MAX_COOKIES_BYTES: u64 = 10 * 1024 * 1024;

/// What the settings screen shows for the yt-dlp options.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YtdlpOptionsView {
    pub cookies_path: Option<String>,
    /// False in builds without the YouTube Music provider.
    pub supported: bool,
    /// True when the in-app yt-dlp updater can replace the bundled copy.
    pub updatable: bool,
}

/// One song the listener plays a lot; used to seed YouTube Music radios.
#[cfg_attr(not(feature = "ytmusic"), allow(dead_code))]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverSeed {
    pub title: String,
    pub artist: String,
}

/// Applies the saved yt-dlp options. Called once at startup and after changes.
#[cfg(feature = "ytmusic")]
pub fn load_ytdlp_options(state: &AppState) {
    let path = state
        .database
        .setting(YTDLP_COOKIES_KEY)
        .ok()
        .flatten()
        .filter(|path| !path.is_empty());
    crate::providers::ytmusic::set_options(crate::providers::ytmusic::YtdlpOptions {
        cookies_file: path.map(std::path::PathBuf::from),
    });
}

/// Accepts only an existing, reasonably small Netscape-format cookies file.
/// The path is never logged: it names the user's home directory.
fn validate_cookies_file(raw: &str) -> Result<std::path::PathBuf, AppError> {
    use std::io::Read;

    let path = std::path::PathBuf::from(raw.trim());
    if !path.is_absolute() {
        return Err(AppError::invalid_input(
            "Enter the full path to your cookies.txt file.",
        ));
    }
    let metadata = std::fs::metadata(&path)
        .map_err(|_| AppError::invalid_input("That file does not exist."))?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_COOKIES_BYTES {
        return Err(AppError::invalid_input(
            "That does not look like a cookies.txt file.",
        ));
    }
    let mut head = Vec::new();
    std::fs::File::open(&path)?
        .take(4096)
        .read_to_end(&mut head)?;
    let head = String::from_utf8_lossy(&head);
    let looks_right = head.lines().any(|line| {
        line.starts_with("# Netscape HTTP Cookie File")
            || line.starts_with("# HTTP Cookie File")
            || line.split('\t').count() >= 7
    });
    if !looks_right {
        return Err(AppError::invalid_input(
            "That file is not in the Netscape cookies.txt format. Export it with a browser \
             extension that saves cookies.txt while you are signed in to YouTube.",
        ));
    }
    Ok(path)
}

#[tauri::command]
pub async fn provider_ytdlp_options(app: AppHandle) -> Result<YtdlpOptionsView, AppError> {
    blocking(move || {
        Ok(YtdlpOptionsView {
            cookies_path: app
                .state::<AppState>()
                .database
                .setting(YTDLP_COOKIES_KEY)?
                .filter(|path| !path.is_empty()),
            supported: cfg!(feature = "ytmusic"),
            updatable: cfg!(all(feature = "ytmusic", not(target_os = "android"))),
        })
    })
    .await
}

/// Downloads the latest official yt-dlp release, checks its SHA-256 against the
/// release's checksum file, and stores it in the user data directory where it
/// takes priority over the bundled sidecar. Returns the installed version.
#[tauri::command]
pub async fn provider_ytdlp_update() -> Result<String, AppError> {
    blocking(|| {
        #[cfg(all(feature = "ytmusic", not(target_os = "android")))]
        {
            crate::providers::ytmusic::update_ytdlp()
        }
        #[cfg(all(feature = "ytmusic", target_os = "android"))]
        {
            Err(AppError::unsupported(
                "Android updates yt-dlp with the app.",
            ))
        }
        #[cfg(not(feature = "ytmusic"))]
        {
            Err(AppError::unsupported(
                "This build does not include the YouTube Music provider.",
            ))
        }
    })
    .await
}

/// Saves (or clears, when `None`) the cookies file yt-dlp should use.
#[tauri::command]
pub async fn provider_set_ytdlp_options(
    app: AppHandle,
    cookies_path: Option<String>,
) -> Result<YtdlpOptionsView, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let path = cookies_path
            .map(|path| path.trim().to_owned())
            .filter(|path| !path.is_empty());
        match path {
            Some(path) => {
                let valid = validate_cookies_file(&path)?;
                state
                    .database
                    .set_setting(YTDLP_COOKIES_KEY, &valid.to_string_lossy())?;
            }
            None => state.database.delete_setting(YTDLP_COOKIES_KEY)?,
        }
        #[cfg(feature = "ytmusic")]
        load_ytdlp_options(&state);
        Ok(YtdlpOptionsView {
            cookies_path: state
                .database
                .setting(YTDLP_COOKIES_KEY)?
                .filter(|path| !path.is_empty()),
            supported: cfg!(feature = "ytmusic"),
            updatable: cfg!(all(feature = "ytmusic", not(target_os = "android"))),
        })
    })
    .await
}

/// "Made for you" rows from YouTube Music: a song radio for each seed plus the
/// service's own home carousels. Requires YouTube Music to be enabled.
#[tauri::command]
pub async fn provider_discover(
    app: AppHandle,
    seeds: Vec<DiscoverSeed>,
) -> Result<Vec<ProviderShelf>, AppError> {
    blocking(move || {
        #[cfg(feature = "ytmusic")]
        {
            let state = app.state::<AppState>();
            let enabled = ProviderRegistry::new(state.database.clone())
                .entry(ProviderId::YtMusic)?
                .is_some_and(|entry| entry.enabled);
            if !enabled {
                return Err(AppError::unsupported("YouTube Music is turned off."));
            }
            let seeds: Vec<(String, String)> = seeds
                .into_iter()
                .map(|seed| (seed.title.trim().to_owned(), seed.artist.trim().to_owned()))
                .filter(|(title, artist)| {
                    !title.is_empty()
                        && !artist.is_empty()
                        && title.len() < 200
                        && artist.len() < 200
                })
                .take(10)
                .collect();
            let shelves = crate::providers::innertube::InnerTube::new().discover(&seeds)?;
            // Warm the first row of each shelf so clicking one starts fast.
            crate::providers::ytmusic::YtMusicProvider::prefetch_shelves(&shelves);
            Ok(shelves)
        }
        #[cfg(not(feature = "ytmusic"))]
        {
            let _ = (app, seeds);
            Err(AppError::unsupported(
                "This build does not include the YouTube Music provider.",
            ))
        }
    })
    .await
}

#[cfg(test)]
mod ytdlp_option_tests {
    use super::*;

    fn write(dir: &tempfile::TempDir, body: &str) -> String {
        let path = dir.path().join("cookies.txt");
        std::fs::write(&path, body).unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn accepts_netscape_cookie_files() {
        let dir = tempfile::tempdir().unwrap();
        let header = write(&dir, "# Netscape HTTP Cookie File\n");
        assert!(validate_cookies_file(&header).is_ok());
        let rows = write(&dir, ".youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tabc\n");
        assert!(validate_cookies_file(&format!("  {rows}  ")).is_ok());
    }

    #[test]
    fn rejects_relative_missing_and_wrong_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(validate_cookies_file("cookies.txt").is_err());
        assert!(validate_cookies_file("/definitely/not/here.txt").is_err());
        assert!(validate_cookies_file(&write(&dir, "")).is_err());
        assert!(validate_cookies_file(&write(&dir, "just some notes\n")).is_err());
        assert!(validate_cookies_file(&dir.path().to_string_lossy()).is_err());
    }
}
