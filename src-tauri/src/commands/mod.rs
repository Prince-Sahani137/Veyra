//! Tauri commands.
//!
//! Commands stay thin: validate input, delegate to a service, return a typed
//! result. Business logic belongs in `audio/`, `providers/` or `database/`.

mod activity;
mod desktop;
mod import;
mod integrations;
mod library;
mod lyrics;
mod player;
mod providers;
mod recommend;

pub use activity::*;
pub use desktop::*;
pub use import::*;
pub use integrations::*;
pub use library::*;
pub use lyrics::*;
pub use player::*;
pub use providers::*;
pub use recommend::*;

use tauri::{AppHandle, Manager};

use crate::commands::player::blocking;

use crate::models::app::{AppInfo, AppPathsInfo};
use crate::models::player::PlayerSnapshot;
use crate::state::AppState;
use crate::util::error::AppError;

/// Static identity of the running application.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo::current()
}

/// OS account name, used by the Home greeting. `None` when the environment has none.
#[tauri::command]
pub fn app_user_name() -> Option<String> {
    ["USER", "USERNAME", "LOGNAME"]
        .iter()
        .find_map(|key| std::env::var(key).ok())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// Opens an http(s) link in the system browser. Every other scheme is refused.
///
/// The webview's own `target="_blank"` handling differs per OS (WebView2 opens
/// a bare in-app window), so the frontend routes external links through here.
#[tauri::command]
pub async fn open_external(url: String) -> Result<(), AppError> {
    blocking(move || {
        let url = url.trim();
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err(AppError::invalid_input(
                "Only http and https links can be opened",
            ));
        }
        crate::util::browser::open_url(url)
    })
    .await
}

/// Filesystem locations used by the application.
#[tauri::command]
pub fn app_paths(app: AppHandle) -> AppPathsInfo {
    AppPathsInfo::from(&app.state::<AppState>().paths)
}

/// Round-trip probe used by Settings → Diagnostics.
#[tauri::command]
pub fn ping(message: String) -> Result<String, AppError> {
    let message = message.trim();
    if message.is_empty() {
        return Err(AppError::invalid_input("message must not be empty"));
    }
    Ok(format!("pong: {message}"))
}

/// Authoritative playback state. Idle until the audio engine lands.
#[tauri::command]
pub async fn player_get_state(app: AppHandle) -> PlayerSnapshot {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().player.snapshot())
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_echoes_the_message() {
        assert_eq!(ping("hello".into()).expect("ok"), "pong: hello");
    }

    #[test]
    fn ping_rejects_blank_input() {
        let err = ping("   ".into()).expect_err("blank input must fail");
        assert_eq!(err.code(), "INVALID_INPUT");
    }

    #[test]
    fn app_info_reports_the_generated_identity() {
        let info = app_info();
        assert_eq!(info.name, crate::config::identity::APP_NAME);
        assert_eq!(info.identifier, crate::config::identity::APP_IDENTIFIER);
        assert_eq!(info.platform, std::env::consts::OS);
    }
}
