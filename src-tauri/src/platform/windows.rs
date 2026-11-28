//! Windows integrations (future target).
//!
//! Discord IPC uses named pipes here instead of Unix sockets; that difference is
//! confined to the `discord` module's transport layer, not to shared state.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "windows",
        integrations: Integrations {
            mpris: false,
            discord_ipc: true,
            tray: true,
            global_shortcuts: true,
            secret_service: true, // Windows Credential Manager
        },
    }
}

pub fn init(_app: &tauri::AppHandle) {}
