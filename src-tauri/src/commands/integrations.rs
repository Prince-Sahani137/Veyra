//! Settings and status for Discord Rich Presence, the tray and OS media controls.

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::commands::player::blocking;

use crate::state::AppState;
#[cfg(any(
    target_os = "linux",
    target_os = "windows",
    target_os = "macos",
    target_os = "android"
))]
use crate::state::DISCORD_ENABLED_KEY;
use crate::util::error::AppError;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordInfo {
    /// Rich Presence is supported when the platform transport and its dependency are available.
    pub supported: bool,
    /// A Discord application ID is set in `app.config.json`.
    pub configured: bool,
    pub enabled: bool,
    /// `disabled`, `disconnected` (Discord unavailable) or `connected`.
    pub status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationsStatus {
    pub discord: DiscordInfo,
    pub tray_available: bool,
    pub close_to_tray: bool,
    /// MPRIS on Linux, system media transport controls on Windows, Now Playing
    /// on macOS.
    pub media_controls_active: bool,
    /// Keyring backend used for provider tokens, e.g. `secret-service`.
    pub credential_backend: String,
}

fn flag(state: &AppState, key: &str) -> bool {
    state.database.setting(key).ok().flatten().as_deref() == Some("true")
}

#[tauri::command]
pub async fn integrations_status(app: AppHandle) -> IntegrationsStatus {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
        let (discord, media_controls_active, tray_available) = {
            use crate::discord::Status;
            let status = match state.discord.as_ref().map(|d| d.status()) {
                Some(Status::Connected) => "connected",
                Some(Status::Disconnected) => "disconnected",
                _ => "disabled",
            };
            let configured = state.discord.is_some();
            (
                DiscordInfo {
                    supported: true,
                    configured,
                    enabled: configured && flag(&state, DISCORD_ENABLED_KEY),
                    status,
                },
                state.media.get().is_some(),
                // Report the real tray/menu-bar icon: initialisation can fail on
                // Linux (missing AppIndicator) and we must not claim it exists.
                app.tray_by_id("veyra").is_some(),
            )
        };

        #[cfg(target_os = "android")]
        let (discord, media_controls_active, tray_available) = {
            let configured = crate::config::identity::discord_configured();
            let supported = configured && crate::platform::android_media::discord_supported();
            let enabled = supported && flag(&state, DISCORD_ENABLED_KEY);
            let status = if !enabled {
                "disabled"
            } else if crate::platform::android_media::discord_connected() {
                "connected"
            } else {
                "disconnected"
            };
            (
                DiscordInfo {
                    supported,
                    configured,
                    enabled,
                    status,
                },
                false,
                false,
            )
        };

        #[cfg(not(any(
            target_os = "linux",
            target_os = "windows",
            target_os = "android",
            target_os = "macos"
        )))]
        let (discord, media_controls_active, tray_available) = (
            DiscordInfo {
                supported: false,
                configured: false,
                enabled: false,
                status: "disabled",
            },
            false,
            false,
        );

        IntegrationsStatus {
            discord,
            tray_available,
            close_to_tray: flag(&state, "tray.close_to_tray"),
            media_controls_active,
            credential_backend: state.credentials.backend().to_string(),
        }
    })
    .await
    .unwrap_or_else(|_| IntegrationsStatus {
        discord: DiscordInfo {
            supported: false,
            configured: false,
            enabled: false,
            status: "disabled",
        },
        tray_available: false,
        close_to_tray: false,
        media_controls_active: false,
        credential_backend: "unavailable".into(),
    })
}

/// Updates whichever options are provided.
#[tauri::command]
pub async fn integrations_set(
    app: AppHandle,
    discord_enabled: Option<bool>,
    close_to_tray: Option<bool>,
) -> Result<(), AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if let Some(enabled) = discord_enabled {
            #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
            {
                let discord = state.discord.as_ref().ok_or_else(|| {
                    AppError::unsupported(
                        "Discord Rich Presence needs a Discord application ID in app.config.json.",
                    )
                })?;
                state
                    .database
                    .set_setting(DISCORD_ENABLED_KEY, if enabled { "true" } else { "false" })?;
                discord.set_enabled(enabled);
            }

            #[cfg(target_os = "android")]
            {
                if !crate::config::identity::discord_configured() {
                    return Err(AppError::unsupported(
                        "Discord Rich Presence needs an application ID in app.config.json.",
                    ));
                }
                crate::platform::android_media::discord_set_enabled(enabled)?;
                state
                    .database
                    .set_setting(DISCORD_ENABLED_KEY, if enabled { "true" } else { "false" })?;
            }

            #[cfg(not(any(
                target_os = "linux",
                target_os = "windows",
                target_os = "macos",
                target_os = "android"
            )))]
            {
                let _ = enabled;
                return Err(AppError::unsupported(
                    "Discord Rich Presence is not supported on this platform.",
                ));
            }
        }

        if let Some(value) = close_to_tray {
            state
                .database
                .set_setting("tray.close_to_tray", if value { "true" } else { "false" })?;
        }
        Ok(())
    })
    .await
}
