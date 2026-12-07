//! Android playback service for Veyra.
//!
//! Registers the Kotlin `VeyraPlugin`, which hands the Activity to
//! `VeyraBridge`. From there the foreground service, MediaSession, audio focus
//! and notification live entirely in Kotlin; they talk to the Rust engine
//! through JNI functions exported by the app crate.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "io.github.princesahani.veyra.playback";

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("veyra-android")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin(PLUGIN_IDENTIFIER, "VeyraPlugin")?;
            Ok(())
        })
        .build()
}
