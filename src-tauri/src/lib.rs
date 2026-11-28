//! Veyra — application entry point for the library target.

mod commands;
mod config;
mod events;
mod models;
mod platform;
mod state;
mod util;

pub fn run() {
    let paths = config::paths::AppPaths::resolve().expect("failed to resolve application paths");
    util::logging::init(&paths);

    let platform_info = platform::info();
    tracing::info!(
        app = config::identity::APP_NAME,
        version = config::identity::APP_VERSION,
        os = platform_info.os,
        "starting"
    );

    let app_state = state::AppState::new(paths);

    tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            platform::init(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_paths,
            commands::ping,
            commands::player_get_state,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
