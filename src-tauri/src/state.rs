//! Process-wide application state, managed by Tauri and injected into commands.

use std::sync::atomic::AtomicBool;
use std::sync::{Arc, OnceLock};

use crate::audio::engine::EngineHandle;
use crate::config::paths::AppPaths;
use crate::credentials::{self, CredentialStore};
use crate::database::Database;
use crate::events::PlayerEventSink;
use crate::models::audio::AudioSettings;
use crate::models::player::PlayerSnapshot;
use crate::scanner::ScanControl;

pub struct AppState {
    pub paths: AppPaths,
    pub player: PlayerHandle,
    pub database: Arc<Database>,
    pub scan: ScanControl,
    pub credentials: Arc<dyn CredentialStore>,
    /// Guards against two simultaneous Spotify sign-ins.
    pub spotify_auth_active: AtomicBool,
    /// Guards against overlapping recommendation refreshes.
    pub recommendations_refreshing: AtomicBool,
    /// Set by `import_cancel`; the import worker checks it between rows.
    pub import_cancelled: AtomicBool,
    /// Guards against two simultaneous import jobs.
    pub import_active: AtomicBool,
    /// Present only when a Discord application ID is configured (desktop only).
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    pub discord: Option<crate::discord::DiscordPresence>,
    /// OS media controls (MPRIS / SMTC); set once the window exists.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    pub media: OnceLock<crate::media::MediaIntegration>,
    /// Native macOS Now Playing and Control Center integration.
    #[cfg(target_os = "macos")]
    pub media: OnceLock<crate::media::MacOSMediaIntegration>,
}

pub const DISCORD_ENABLED_KEY: &str = "discord.enabled";
pub const AUDIO_SETTINGS_KEY: &str = "audio.settings";
pub const HISTORY_ENABLED_KEY: &str = "history.enabled";

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
fn start_discord(database: &Database) -> Option<crate::discord::DiscordPresence> {
    use crate::config::identity;
    use crate::discord::{ipc::SystemConnector, Config, DiscordPresence};
    if !identity::discord_configured() {
        return None;
    }
    // Opt-in: presence is off until the user turns it on.
    let enabled = database
        .setting(DISCORD_ENABLED_KEY)
        .ok()
        .flatten()
        .as_deref()
        == Some("true");
    Some(DiscordPresence::start(
        Config::new(identity::DISCORD_APPLICATION_ID),
        Arc::new(SystemConnector),
        enabled,
    ))
}

impl AppState {
    pub fn new(paths: AppPaths) -> Self {
        let database = Database::open(&paths.data_dir.join("library.sqlite3"))
            .expect("failed to open local library database");
        #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
        let discord = start_discord(&database);
        Self {
            paths,
            player: PlayerHandle::new(),
            #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
            discord,
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            media: OnceLock::new(),
            #[cfg(target_os = "macos")]
            media: OnceLock::new(),
            database: Arc::new(database),
            scan: ScanControl::default(),
            credentials: credentials::default_store(),
            spotify_auth_active: AtomicBool::new(false),
            recommendations_refreshing: AtomicBool::new(false),
            import_cancelled: AtomicBool::new(false),
            import_active: AtomicBool::new(false),
        }
    }

    /// Single fan-out point for player state changes. The audio event sink calls
    /// this on state changes (not on position ticks) so Discord and the OS stay
    /// in sync with the authoritative engine.
    pub fn publish_player(&self, snapshot: &PlayerSnapshot) {
        #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
        {
            if let Some(discord) = &self.discord {
                discord.update(snapshot);
            }
            if let Some(media) = self.media.get() {
                let snapshot = self.with_file_artwork(snapshot);
                media.update(&snapshot);
            }
        }
        #[cfg(target_os = "android")]
        crate::platform::android_media::publish(snapshot);
        #[cfg(not(any(
            target_os = "linux",
            target_os = "windows",
            target_os = "macos",
            target_os = "android"
        )))]
        let _ = snapshot;
    }

    /// Resolves the cached artwork path after validating Veyra’s content hash.
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    fn artwork_file_for_os_media(&self, hash: &str) -> std::path::PathBuf {
        self.database
            .artwork_path(hash)
            .ok()
            .flatten()
            .filter(|path| {
                std::path::Path::new(path)
                    .file_name()
                    .is_some_and(|name| name == std::ffi::OsStr::new(&format!("{hash}.webp")))
            })
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| {
                self.paths
                    .cache_dir
                    .join("artwork")
                    .join(format!("{hash}.webp"))
            })
    }

    /// Replace Veyra’s custom artwork scheme with a file URL for OS media controls.
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    fn with_file_artwork(&self, snapshot: &PlayerSnapshot) -> PlayerSnapshot {
        let mut snapshot = snapshot.clone();
        if let Some(track) = &mut snapshot.track {
            track.artwork_url = track.artwork_url.as_deref().and_then(|url| {
                crate::media::artwork_url_for_os_media(url, |hash| {
                    self.artwork_file_for_os_media(hash)
                })
            });
        }
        snapshot
    }

    /// Clears Discord presence and closes its socket (called on exit).
    pub fn shutdown_integrations(&self) {
        #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
        if let Some(discord) = &self.discord {
            discord.shutdown();
        }
        #[cfg(target_os = "macos")]
        if let Some(media) = self.media.get() {
            media.clear();
        }
    }
}

/// Engine-backed playback service. Commands never mutate a separate UI snapshot.
pub struct PlayerHandle {
    engine: OnceLock<EngineHandle>,
}

impl PlayerHandle {
    pub fn new() -> Self {
        Self {
            engine: OnceLock::new(),
        }
    }

    pub fn initialize(
        &self,
        sink: Arc<dyn PlayerEventSink>,
        database: Arc<Database>,
        cache_dir: std::path::PathBuf,
    ) -> Result<(), crate::util::error::AppError> {
        let preferred_device = database.setting("audio.output_device")?;
        // Gapless defaults to on; only an explicit stored "false" disables it.
        let gapless = database.setting("audio.gapless")?.as_deref() != Some("false");
        let audio_settings = database
            .setting(AUDIO_SETTINGS_KEY)?
            .and_then(|raw| serde_json::from_str::<AudioSettings>(&raw).ok())
            .unwrap_or_default();
        let settings = Arc::clone(&database);
        let history_database = Arc::clone(&database);
        let engine = crate::audio::engine::AudioEngine::start_with_history_and_device(
            sink,
            Arc::new(move |report| {
                // Privacy preference is read only when a session crosses a
                // listening threshold, not on every audio position tick.
                let history_enabled = database
                    .setting(HISTORY_ENABLED_KEY)
                    .ok()
                    .flatten()
                    .as_deref()
                    != Some("false");
                if history_enabled {
                    if let Err(error) = database.record_listen(report) {
                        tracing::warn!(%error, "could not record audible playback");
                    } else if report.counted {
                        #[cfg(feature = "ytmusic")]
                        crate::providers::ytmusic_cache::schedule(
                            Arc::clone(&database),
                            cache_dir.clone(),
                            report.track.id.clone(),
                        );
                    }
                }
            }),
            preferred_device,
            Some(Arc::new(move |device_id| {
                settings.set_setting("audio.output_device", device_id.unwrap_or(""))
            })),
        )?;
        engine.set_gapless(gapless)?;
        engine.set_audio_settings(audio_settings)?;
        let history = Arc::clone(&history_database);
        engine.set_shuffle_style(
            crate::commands::stored_shuffle_style(&history_database),
            Arc::new(move || history.recent_play_keys().unwrap_or_default()),
        )?;
        self.engine.set(engine).map_err(|_| {
            crate::util::error::AppError::internal("The playback engine was initialized twice")
        })
    }

    pub fn engine(&self) -> Result<&EngineHandle, crate::util::error::AppError> {
        self.engine.get().ok_or_else(|| {
            crate::util::error::AppError::unavailable("The playback engine is not initialized")
        })
    }

    pub fn snapshot(&self) -> PlayerSnapshot {
        self.engine()
            .and_then(EngineHandle::snapshot)
            .unwrap_or_default()
    }
}

impl Default for PlayerHandle {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::player::PlaybackStatus;

    #[test]
    fn starts_idle() {
        let handle = PlayerHandle::new();
        assert_eq!(handle.snapshot().status, PlaybackStatus::Idle);
    }

    #[test]
    fn unavailable_engine_does_not_fake_playback() {
        let handle = PlayerHandle::new();
        assert!(handle.engine().is_err());
        assert!(handle.snapshot().is_idle());
    }
}
