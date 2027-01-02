//! Veyra — application entry point for the library target.

use tauri::Manager;

pub mod audio;
pub mod catalog;
mod commands;
pub mod config;
pub mod credentials;
pub mod database;
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub mod discord;
pub mod events;
pub mod import;
pub mod lyrics;
#[cfg(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "macos",
    target_os = "android"
))]
pub mod media;
pub mod models;
pub mod playplay;
mod platform;
pub mod providers;
pub mod recommend;
pub mod scanner;
pub mod state;
pub mod util;

fn log_startup() {
    let platform_info = platform::info();
    tracing::info!(
        app = config::identity::APP_NAME,
        version = config::identity::APP_VERSION,
        os = platform_info.os,
        "starting"
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Desktop resolves its directories up front. Android has no home directory:
    // its paths come from Tauri's resolver, which needs an `AppHandle`, so the
    // state is created inside `setup` there instead.
    #[cfg(not(target_os = "android"))]
    let app_state = {
        let paths =
            config::paths::AppPaths::resolve().expect("failed to resolve application paths");
        util::logging::init(&paths);
        log_startup();
        state::AppState::new(paths)
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol("veyra", |context, request, responder| {
            if request.uri().path() == commands::DESKTOP_WALLPAPER_PATH {
                responder.respond(commands::desktop_wallpaper_response());
                return;
            }
            let hash = request
                .uri()
                .path()
                .trim_start_matches("/artwork/")
                .trim_start_matches('/')
                .to_owned();
            let valid = hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit());
            if !valid {
                responder.respond(
                    tauri::http::Response::builder()
                        .status(400)
                        .body(Vec::new())
                        .expect("bad artwork response"),
                );
                return;
            }
            // The artwork database lookup and file read happen off the UI
            // thread; only the response is handed back to WebKit/WebView2.
            let app = context.app_handle().clone();
            std::thread::spawn(move || {
                let state = app.state::<state::AppState>();
                let path = state
                    .database
                    .artwork_path(&hash)
                    .ok()
                    .flatten()
                    .filter(|path| {
                        std::path::Path::new(path).file_name().is_some_and(|name| {
                            name == std::ffi::OsStr::new(&format!("{hash}.webp"))
                        })
                    })
                    .map(std::path::PathBuf::from)
                    .unwrap_or_else(|| {
                        state
                            .paths
                            .cache_dir
                            .join("artwork")
                            .join(format!("{hash}.webp"))
                    });
                let response = match std::fs::read(path) {
                    Ok(body) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "image/webp")
                        .header("Cache-Control", "public, max-age=31536000, immutable")
                        .body(body)
                        .expect("artwork response"),
                    Err(_) => tauri::http::Response::builder()
                        .status(404)
                        .body(Vec::new())
                        .expect("missing artwork response"),
                };
                responder.respond(response);
            });
        });

    #[cfg(not(target_os = "android"))]
    let builder = builder.manage(app_state);

    // Kotlin foreground service + MediaSession for background playback.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_veyra_android::init());

    // Signed in-app updates and post-install relaunch, desktop only.
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .setup(|app| {
            #[cfg(target_os = "android")]
            {
                let paths = config::paths::AppPaths::from_tauri(app.handle())?;
                util::logging::init(&paths);
                log_startup();
                app.manage(state::AppState::new(paths));
            }
            platform::init(app.handle());
            let state = app.state::<state::AppState>();
            let engine_start = state.player.initialize(
                std::sync::Arc::new(events::TauriEventSink(app.handle().clone())),
                std::sync::Arc::clone(&state.database),
                state.paths.cache_dir.clone(),
            );
            // A missing or busy audio device must not stop the app from opening
            // on any platform: the library, settings and downloads stay usable
            // and playback commands report "engine not initialized" until a
            // device becomes available or the app restarts.
            if let Err(error) = engine_start {
                tracing::error!(%error, "audio engine failed to start; playback disabled");
            }
            #[cfg(feature = "ytmusic")]
            commands::load_ytdlp_options(&state);
            #[cfg(feature = "ytmusic")]
            crate::providers::ytmusic_cache::schedule(
                std::sync::Arc::clone(&state.database),
                state.paths.cache_dir.clone(),
                String::new(),
            );
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            setup_desktop_integrations(app);
            #[cfg(target_os = "macos")]
            setup_macos_integrations(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<state::AppState>();
                let close_to_tray = state
                    .database
                    .setting(media::tray::CLOSE_TO_TRAY_KEY)
                    .ok()
                    .flatten()
                    .as_deref()
                    == Some("true");
                if close_to_tray && window.app_handle().tray_by_id("veyra").is_some() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_paths,
            commands::app_user_name,
            commands::open_external,
            commands::ping,
            commands::player_get_state,
            commands::player_play_track,
            commands::player_play_provider_track,
            commands::player_play_refs,
            commands::player_play_queue,
            commands::player_play_context,
            commands::player_pause,
            commands::player_resume,
            commands::player_toggle,
            commands::player_stop,
            commands::player_next,
            commands::player_previous,
            commands::player_seek,
            commands::player_set_volume,
            commands::player_set_muted,
            commands::player_set_shuffle,
            commands::player_set_repeat,
            commands::player_devices,
            commands::player_set_device,
            commands::player_set_gapless,
            commands::audio_settings,
            commands::audio_spectrum,
            commands::set_audio_settings,
            commands::audio_profiles,
            commands::audio_profile_save,
            commands::audio_profile_delete,
            commands::playback_settings,
            commands::set_playback_autoplay,
            commands::set_playback_shuffle_style,
            commands::library_stats,
            commands::library_folders,
            commands::library_tracks,
            commands::library_albums,
            commands::library_album,
            commands::library_artists,
            commands::library_artist,
            commands::library_add_folder,
            commands::library_remove_folder,
            commands::library_scan_start,
            commands::library_scan_cancel,
            commands::library_artwork,
            commands::library_update_track,
            commands::liked_list,
            commands::liked_toggle,
            commands::playlist_list,
            commands::playlist_create,
            commands::playlist_delete,
            commands::playlist_add_track,
            commands::playlist_remove_track,
            commands::playlist_reorder,
            commands::playlist_update,
            commands::queue_list,
            commands::queue_add,
            commands::queue_add_refs,
            commands::queue_play_next,
            commands::queue_replace,
            commands::queue_replace_refs,
            commands::queue_remove_at,
            commands::queue_set_current,
            commands::queue_reorder,
            commands::queue_shuffle,
            commands::queue_save_as_playlist,
            commands::queue_clear,
            commands::search_history_list,
            commands::search_history_add,
            commands::search_history_clear,
            commands::history_list,
            commands::history_record,
            commands::history_clear,
            commands::history_enabled_get,
            commands::history_enabled_set,
            commands::stats_get,
            commands::provider_list,
            commands::provider_set_client_id,
            commands::provider_search,
            commands::provider_enrich_tracks,
            commands::provider_prefetch_stream,
            commands::provider_download_track,
            commands::provider_set_enabled,
            commands::provider_ytdlp_options,
            commands::provider_set_ytdlp_options,
            commands::provider_ytdlp_update,
            commands::provider_discover,
            commands::spotify_auth_start,
            commands::spotify_disconnect,
            commands::spotify_remote_state,
            commands::spotify_remote_control,
            commands::spotify_playback_capabilities,
            commands::spotify_playback_login_start,
            commands::spotify_playback_status,
            commands::spotify_playback_disconnect,
            commands::ytmusic_cache_status,
            commands::ytmusic_cache_clear,
            commands::ytmusic_cache_refresh,
            commands::integrations_status,
            commands::integrations_set,
            commands::desktop_backdrop,
            commands::lyrics_get,
            commands::lyrics_online,
            commands::lyrics_set_online,
            commands::lyrics_save_local,
            commands::recommend_shelves,
            commands::recommend_refresh,
            commands::recommend_status,
            commands::recommend_set_mode,
            commands::recommend_set_lastfm_key,
            commands::recommend_clear_cache,
            commands::import_readiness,
            commands::spotify_import_read,
            commands::import_run_spotify,
            commands::import_run_file,
            commands::import_run_spotify_url,
            commands::import_run_spotify_public,
            commands::import_cancel,
            commands::import_playlist_items,
            commands::import_rematch,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                app.state::<state::AppState>().shutdown_integrations();
            }
            // With "close to tray" the window is hidden, not closed. Clicking
            // the Dock icon must bring it back on macOS.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } => media::show_main_window(app),
            _ => {}
        });
}

/// Tray icon, OS media controls (MPRIS / SMTC) and media keys. Failures are
/// logged and never prevent the app from starting.
#[cfg(any(target_os = "linux", target_os = "windows"))]
fn setup_desktop_integrations(app: &mut tauri::App) {
    use std::sync::Arc;

    let handle = app.handle().clone();
    let controller: Arc<dyn media::PlayerController> =
        Arc::new(media::AppController::new(handle.clone()));

    if let Err(error) = media::tray::init(&handle, Arc::clone(&controller)) {
        tracing::warn!(%error, "tray icon unavailable");
    }

    #[cfg(target_os = "windows")]
    let hwnd = app
        .get_webview_window("main")
        .and_then(|window| window.hwnd().ok())
        .map(|hwnd| hwnd.0);
    #[cfg(not(target_os = "windows"))]
    let hwnd = None;

    match media::MediaIntegration::new("veyra", config::identity::APP_NAME, hwnd, controller) {
        Ok(integration) => {
            let state = app.state::<state::AppState>();
            integration.update(&state.player.snapshot());
            let _ = state.media.set(integration);
        }
        Err(error) => tracing::warn!(%error, "OS media controls unavailable"),
    }
}

/// Menu-bar icon and native Now Playing / Control Center integration.
/// Failures are logged and never prevent the app from starting.
#[cfg(target_os = "macos")]
fn setup_macos_integrations(app: &mut tauri::App) {
    use std::sync::Arc;

    let controller: Arc<dyn media::PlayerController> =
        Arc::new(media::AppController::new(app.handle().clone()));

    if let Err(error) = media::tray::init(app.handle(), Arc::clone(&controller)) {
        tracing::warn!(%error, "tray icon unavailable");
    }

    match media::MacOSMediaIntegration::new(controller) {
        Ok(integration) => {
            let state = app.state::<state::AppState>();
            if state.media.set(integration).is_ok() {
                state.publish_player(&state.player.snapshot());
            } else {
                tracing::warn!("macOS media controls were already initialised");
            }
        }
        Err(error) => tracing::warn!(%error, "macOS Now Playing unavailable"),
    }
}
