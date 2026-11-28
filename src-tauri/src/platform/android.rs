//! Android integration (future target).
//!
//! Background playback on Android cannot rely on the desktop audio engine
//! lifecycle: it needs a foreground service with a media notification and
//! `MediaSession` integration. That is a separate native module, intentionally
//! not shared with the desktop engine.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "android",
        integrations: Integrations {
            mpris: false,
            discord_ipc: false,
            tray: false,
            global_shortcuts: false,
            secret_service: false,
        },
    }
}

pub fn init(_app: &tauri::AppHandle) {}
