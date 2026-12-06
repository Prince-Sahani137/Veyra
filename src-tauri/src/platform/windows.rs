//! Windows integrations (future target).
//!
//! Discord IPC uses named pipes here instead of Unix sockets; that difference is
//! confined to the `discord` module's transport layer, not to shared state.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "windows",
        integrations: Integrations::NONE,
    }
}

pub fn init(_app: &tauri::AppHandle) {}
