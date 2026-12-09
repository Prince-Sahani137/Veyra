//! Android integration.
//!
//! Background playback cannot rely on the desktop audio engine lifecycle: it
//! needs a foreground service with a media notification and `MediaSession`.
//! That service is native Kotlin (`plugins/veyra-android`); `android_media`
//! is the JNI seam that connects it to the Rust engine.

use super::{Integrations, PlatformInfo};

pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: "android",
        integrations: Integrations {
            mpris: false,
            discord_ipc: false,
            tray: false,
            global_shortcuts: false,
            secret_service: true,
        },
    }
}

pub fn init(app: &tauri::AppHandle) {
    super::android_media::init(app);
}
