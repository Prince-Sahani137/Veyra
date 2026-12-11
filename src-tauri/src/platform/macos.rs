//! macOS platform capability declaration.
//!
//! The native build ships the Keychain credential backend and the Now Playing /
//! Control Center / media-key integration (see `crate::media::macos`). The
//! `Integrations` flags below describe MPRIS, Discord IPC, tray and secret
//! service, none of which exist on macOS; media controls are reported
//! separately through `integrations_status`.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "macos",
        integrations: Integrations::NONE,
    }
}

pub fn init(_app: &tauri::AppHandle) {
    tracing::debug!("macOS platform initialised");
}
