//! macOS platform capability declaration.
//!
//! The native build ships the Keychain credential backend, Discord Rich
//! Presence over the Unix IPC socket, the menu bar icon (close-to-tray) and the
//! Now Playing / Control Center / media-key integration (see
//! `crate::media::macos`). Media controls are reported separately through
//! `integrations_status`. The `secret_service` flag is Linux-specific; macOS
//! uses Apple Keychain instead.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "macos",
        integrations: Integrations {
            mpris: false,
            discord_ipc: true,
            tray: true,
            global_shortcuts: false,
            secret_service: false,
        },
    }
}

pub fn init(_app: &tauri::AppHandle) {
    tracing::debug!("macOS platform initialised");
}
