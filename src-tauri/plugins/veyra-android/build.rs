// This plugin exposes no JavaScript commands: playback control and state flow
// over JNI directly between Kotlin and the Rust audio engine (see
// `src/platform/android_media.rs` in the app crate). The plugin exists to ship
// the Kotlin foreground service as a Gradle module.
const COMMANDS: &[&str] = &[];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
