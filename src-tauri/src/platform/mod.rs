//! Platform capability detection.
//!
//! Everything OS-specific lives in a child module behind `cfg`, so the shared
//! models, provider interfaces and player state never depend on Linux details.
//! Android's background-playback service lives in `android_media` (Rust side)
//! and `plugins/veyra-android` (Kotlin foreground service and MediaSession).

use serde::Serialize;

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "android")]
pub(crate) mod android_media;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

/// What the operating system can support. This is not a statement that a
/// feature is implemented — each feature reports its own availability.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Integrations {
    pub mpris: bool,
    pub discord_ipc: bool,
    pub tray: bool,
    pub global_shortcuts: bool,
    pub secret_service: bool,
}

impl Integrations {
    #[allow(dead_code)] // used by platforms without a dedicated module (e.g. macOS)
    pub const NONE: Self = Self {
        mpris: false,
        discord_ipc: false,
        tray: false,
        global_shortcuts: false,
        secret_service: false,
    };
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub integrations: Integrations,
}

#[cfg(target_os = "linux")]
pub fn info() -> PlatformInfo {
    linux::info()
}

#[cfg(target_os = "windows")]
pub fn info() -> PlatformInfo {
    windows::info()
}

#[cfg(target_os = "android")]
pub fn info() -> PlatformInfo {
    android::info()
}

#[cfg(target_os = "macos")]
pub fn info() -> PlatformInfo {
    macos::info()
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "android",
    target_os = "macos"
)))]
pub fn info() -> PlatformInfo {
    PlatformInfo {
        os: std::env::consts::OS,
        integrations: Integrations::NONE,
    }
}

/// Initialise platform integrations. Milestone 1 registers nothing; MPRIS,
/// the tray and notifications attach here in Milestone 7.
#[cfg(target_os = "linux")]
pub fn init(app: &tauri::AppHandle) {
    linux::init(app);
}

#[cfg(target_os = "windows")]
pub fn init(app: &tauri::AppHandle) {
    windows::init(app);
}

#[cfg(target_os = "android")]
pub fn init(app: &tauri::AppHandle) {
    android::init(app);
}

#[cfg(target_os = "macos")]
pub fn init(app: &tauri::AppHandle) {
    macos::init(app);
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "android",
    target_os = "macos"
)))]
pub fn init(_app: &tauri::AppHandle) {}
