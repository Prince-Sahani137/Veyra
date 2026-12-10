//! macOS platform capability declaration.
//!
//! Phase 1 establishes the native build and Keychain foundation. Control
//! Center, media keys, menu-bar integration and Discord IPC are separate
//! platform-integration work and remain explicitly unavailable for now.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "macos",
        integrations: Integrations::NONE,
    }
}

pub fn init(_app: &tauri::AppHandle) {
    tracing::debug!("macOS platform initialised; native integrations are not enabled yet");
}
