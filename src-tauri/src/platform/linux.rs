//! Linux integrations.
//!
//! Milestone 1: capability declaration only.
//! Milestone 5: Discord IPC socket discovery.
//! Milestone 7: MPRIS (`org.mpris.MediaPlayer2.veyra`), tray, notifications,
//!              media keys and Secret Service token storage.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "linux",
        integrations: Integrations {
            mpris: true,
            discord_ipc: true,
            tray: true,
            global_shortcuts: false,
            secret_service: true,
        },
    }
}

pub fn init(_app: &tauri::AppHandle) {
    tracing::debug!("linux platform initialised (no integrations registered yet)");
}
