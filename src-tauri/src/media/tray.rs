//! System tray (Linux/Windows) and menu bar icon (macOS): show/hide, transport
//! shortcuts and quit.
//!
//! On GNOME the tray icon needs the AppIndicator extension, so closing to the
//! tray is opt-in (`tray.close_to_tray`, off by default). Otherwise a hidden
//! window could become unreachable. On macOS the icon lives in the menu bar and
//! the Dock icon also reopens the hidden window.

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;

use super::{show_main_window, MediaCommand, PlayerController};
use crate::config::identity::APP_NAME;

pub const CLOSE_TO_TRAY_KEY: &str = "tray.close_to_tray";

/// `libappindicator-sys` panics instead of returning an error when its shared
/// library is missing (a Flatpak runtime, for example). Probe first so the app
/// still starts without a tray.
#[cfg(target_os = "linux")]
fn appindicator_available() -> bool {
    [
        "libayatana-appindicator3.so.1",
        "libappindicator3.so.1",
        "libayatana-appindicator3.so",
        "libappindicator3.so",
    ]
    .iter()
    .any(|name| unsafe { libloading::Library::new(name).is_ok() })
}

pub fn init(
    app: &AppHandle,
    controller: Arc<dyn PlayerController>,
) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "linux")]
    if !appindicator_available() {
        return Err(Box::new(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "AppIndicator library is not installed",
        )));
    }

    let show = MenuItem::with_id(app, "show", format!("Show {APP_NAME}"), true, None::<&str>)?;
    let play_pause = MenuItem::with_id(app, "play_pause", "Play / Pause", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next", true, None::<&str>)?;
    let previous = MenuItem::with_id(app, "previous", "Previous", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", format!("Quit {APP_NAME}"), true, None::<&str>)?;
    let rule_a = PredefinedMenuItem::separator(app)?;
    let rule_b = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &rule_a,
            &play_pause,
            &previous,
            &next,
            &rule_b,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("veyra")
        .tooltip(APP_NAME)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            let command = match event.id().as_ref() {
                "show" => MediaCommand::Raise,
                "play_pause" => MediaCommand::PlayPause,
                "next" => MediaCommand::Next,
                "previous" => MediaCommand::Previous,
                "quit" => MediaCommand::Quit,
                _ => return,
            };
            if command == MediaCommand::Raise {
                show_main_window(app);
            } else if let Err(error) = controller.handle(command) {
                tracing::debug!(%error, "tray command not handled");
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
