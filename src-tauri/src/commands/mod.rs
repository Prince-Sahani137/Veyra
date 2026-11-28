//! Tauri commands.
//!
//! Commands stay thin: validate input, delegate to a service, return a typed
//! result. Business logic belongs in `audio/`, `providers/` or `database/`.

use tauri::State;

use crate::models::app::{AppInfo, AppPathsInfo};
use crate::models::player::PlayerSnapshot;
use crate::state::AppState;
use crate::util::error::AppError;

/// Static identity of the running application.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo::current()
}

/// Filesystem locations used by the application.
#[tauri::command]
pub fn app_paths(state: State<'_, AppState>) -> AppPathsInfo {
    AppPathsInfo::from(&state.paths)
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
pub fn player_get_state(state: State<'_, AppState>) -> PlayerSnapshot {
    state.player.snapshot()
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
        assert_eq!(info.platform, "linux");
    }
}
