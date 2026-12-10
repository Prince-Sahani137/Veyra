//! Operating-system media integration: MPRIS (Linux), System Media Transport
//! Controls (Windows), hardware media keys and the tray menu.
//!
//! Everything here funnels into one [`PlayerController`]. Transport commands are
//! forwarded to the authoritative audio engine, so OS controls and the UI drive
//! the same playback state. On Android the controller is shared too: the Kotlin
//! MediaSession forwards presses over JNI (see `platform/android_media.rs`).

pub mod session_payload;

#[cfg(any(target_os = "linux", target_os = "windows"))]
mod integration;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(any(target_os = "linux", target_os = "windows"))]
pub mod tray;

#[cfg(any(target_os = "linux", target_os = "windows"))]
pub use integration::MediaIntegration;

#[cfg(target_os = "macos")]
pub(crate) use macos::{artwork_url_for_now_playing, MacOSMediaIntegration};

use tauri::{AppHandle, Manager};

use crate::models::player::PlaybackStatus;
use crate::state::AppState;
use crate::util::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaCommand {
    Play,
    Pause,
    PlayPause,
    Stop,
    Next,
    Previous,
    /// Absolute position in milliseconds.
    SeekTo(u64),
    /// Relative seek in milliseconds (negative = backwards).
    SeekBy(i64),
    /// Reopen the audio output after an Android audio-focus route transition.
    RecoverOutput,
    /// Bring the main window to the front.
    Raise,
    Quit,
}

pub trait PlayerController: Send + Sync {
    fn handle(&self, command: MediaCommand) -> Result<(), AppError>;
}

pub struct AppController {
    app: AppHandle,
}

impl AppController {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        // Tauri's unminimize API is desktop-only; Android has no
        // desktop window manager, so exclude this call from mobile builds.
        #[cfg(desktop)]
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

impl PlayerController for AppController {
    fn handle(&self, command: MediaCommand) -> Result<(), AppError> {
        match command {
            MediaCommand::Raise => {
                show_main_window(&self.app);
                Ok(())
            }
            MediaCommand::Quit => {
                self.app.exit(0);
                Ok(())
            }
            MediaCommand::RecoverOutput => {
                let state = self.app.state::<AppState>();
                state.player.engine()?.recover_output(true).map(|_| ())
            }
            transport => {
                let state = self.app.state::<AppState>();
                let engine = state.player.engine()?;
                match transport {
                    MediaCommand::Play => engine.resume().map(|_| ()),
                    MediaCommand::Pause => engine.pause().map(|_| ()),
                    MediaCommand::PlayPause => {
                        if engine.snapshot()?.status == PlaybackStatus::Playing {
                            engine.pause().map(|_| ())
                        } else {
                            engine.resume().map(|_| ())
                        }
                    }
                    MediaCommand::Stop => engine.stop().map(|_| ()),
                    MediaCommand::Next => engine.next().map(|_| ()),
                    MediaCommand::Previous => engine.previous().map(|_| ()),
                    MediaCommand::SeekTo(position_ms) => engine.seek(position_ms).map(|_| ()),
                    MediaCommand::SeekBy(delta) => {
                        let snapshot = engine.snapshot()?;
                        let target = if delta >= 0 {
                            snapshot.position_ms.saturating_add(delta.unsigned_abs())
                        } else {
                            snapshot.position_ms.saturating_sub(delta.unsigned_abs())
                        };
                        engine.seek(target).map(|_| ())
                    }
                    MediaCommand::Raise | MediaCommand::Quit | MediaCommand::RecoverOutput => {
                        Ok(())
                    }
                }
            }
        }
    }
}
