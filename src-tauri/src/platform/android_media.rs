//! Rust half of the Android playback service.
//!
//! Kotlin (`VeyraBridge`, in `plugins/veyra-android`) owns the foreground
//! service, MediaSession, notification and audio focus. This module is the JNI
//! seam:
//!
//! * Rust -> Kotlin: [`publish`] sends the engine state as JSON to
//!   `VeyraBridge.onPlayerState`.
//! * Kotlin -> Rust: [`Java_..._nativeCommand`] turns lock-screen, headset and
//!   notification presses into [`MediaCommand`]s on the same [`AppController`]
//!   the desktop media keys use, so there is a single authority: the engine.
//!
//! JNI symbol names encode the Kotlin package. If the package in
//! `plugins/veyra-android` changes, these two function names must change too.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, OnceLock};
use std::time::Duration;

use jni::objects::{GlobalRef, JClass, JObject, JString, JValue};
use jni::sys::{jint, jlong};
use jni::{JNIEnv, JavaVM};
use tauri::{AppHandle, Manager};

use crate::media::session_payload::{self, SessionPayload};
use crate::media::{AppController, MediaCommand, PlayerController};
use crate::models::player::PlayerSnapshot;
use crate::state::AppState;
use crate::util::error::AppError;

static APP: OnceLock<AppHandle> = OnceLock::new();
static CONTROLLER: OnceLock<AppController> = OnceLock::new();
static BRIDGE: OnceLock<Bridge> = OnceLock::new();
static DISCORD_SYNCED: AtomicBool = AtomicBool::new(false);

struct Bridge {
    vm: JavaVM,
    /// Global ref to `VeyraBridge`. Native threads cannot look app classes up
    /// themselves (they only see the system class loader), so it is captured
    /// here, on a Java thread, during `nativeInit`.
    class: GlobalRef,
}

impl Bridge {
    /// Runs `body` on an attached thread with the `VeyraBridge` class, then
    /// clears any Java exception it left pending (which would otherwise abort
    /// the process on the next JNI call).
    fn with_env<T>(
        &self,
        body: impl FnOnce(&mut JNIEnv, &JClass) -> jni::errors::Result<T>,
    ) -> jni::errors::Result<T> {
        let mut env = self.vm.attach_current_thread()?;
        let class = JClass::from(env.new_local_ref(&self.class)?);
        let outcome = body(&mut env, &class);
        if env.exception_check()? {
            env.exception_describe()?;
            env.exception_clear()?;
        }
        outcome
    }

    fn call_bool(&self, method: &str, strings: &[&str]) -> jni::errors::Result<bool> {
        self.with_env(|env, class| {
            let args = strings
                .iter()
                .map(|text| env.new_string(*text))
                .collect::<jni::errors::Result<Vec<_>>>()?;
            let values: Vec<JValue> = args.iter().map(JValue::from).collect();
            let signature = format!("({})Z", "Ljava/lang/String;".repeat(strings.len()));
            env.call_static_method(class, method, &signature, &values)?
                .z()
        })
    }

    fn call_bool_no_args(&self, method: &str) -> jni::errors::Result<bool> {
        self.with_env(|env, class| env.call_static_method(class, method, "()Z", &[])?.z())
    }

    fn run_ytdlp(&self, args: &[String]) -> jni::errors::Result<String> {
        self.with_env(|env, class| {
            let string_class = env.find_class("java/lang/String")?;
            let array = env.new_object_array(args.len() as i32, string_class, JObject::null())?;
            for (index, arg) in args.iter().enumerate() {
                let text = env.new_string(arg)?;
                env.set_object_array_element(&array, index as i32, &text)?;
            }
            let output = env
                .call_static_method(
                    class,
                    "runYtDlp",
                    "([Ljava/lang/String;)Ljava/lang/String;",
                    &[JValue::from(&array)],
                )?
                .l()?;
            Ok(env.get_string(&JString::from(output))?.into())
        })
    }

    fn secret_get(&self, key: &str) -> jni::errors::Result<Option<String>> {
        self.with_env(|env, class| {
            let key = env.new_string(key)?;
            let value = env
                .call_static_method(
                    class,
                    "secretGet",
                    "(Ljava/lang/String;)Ljava/lang/String;",
                    &[JValue::from(&key)],
                )?
                .l()?;
            if value.is_null() {
                return Ok(None);
            }
            let text: String = env.get_string(&JString::from(value))?.into();
            Ok(Some(text))
        })
    }

    fn send_state(&self, json: &str) -> jni::errors::Result<()> {
        let mut env = self.vm.attach_current_thread()?;
        let class = JClass::from(env.new_local_ref(&self.class)?);
        let argument = env.new_string(json)?;
        let outcome = env.call_static_method(
            &class,
            "onPlayerState",
            "(Ljava/lang/String;)V",
            &[JValue::from(&argument)],
        );
        // A Java exception left pending would abort the process on the next JNI call.
        if env.exception_check()? {
            env.exception_describe()?;
            env.exception_clear()?;
        }
        outcome.map(|_| ())
    }
}

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let _ = CONTROLLER.set(AppController::new(app.clone()));
}

fn bridge() -> Result<&'static Bridge, AppError> {
    BRIDGE
        .get()
        .ok_or_else(|| AppError::unsupported("The Android bridge is not ready yet."))
}

fn jni_failure(error: jni::errors::Error) -> AppError {
    tracing::warn!(%error, "android bridge call failed");
    AppError::unsupported("The Android bridge call failed.")
}

/// Opens an http(s) link in the system browser.
pub fn open_url(url: &str) -> Result<(), AppError> {
    match bridge()?
        .call_bool("openUrl", &[url])
        .map_err(jni_failure)?
    {
        true => Ok(()),
        false => Err(AppError::unsupported(
            "No app on this phone can open that link.",
        )),
    }
}

/// Runs the embedded yt-dlp with the same arguments the desktop executable gets
/// and returns its stdout. A single bounded worker owns the serialized Python
/// interpreter: when a call times out the worker is not duplicated (which would
/// pile up blocked threads behind Python's lock), and new calls fail fast until
/// it finishes.
pub fn ytdlp_run(args: &[&str], timeout: Duration) -> Result<String, AppError> {
    let _ = bridge()?;
    struct Job {
        args: Vec<String>,
        reply: mpsc::Sender<Result<String, AppError>>,
    }
    static WORKER: OnceLock<Result<mpsc::SyncSender<Job>, String>> = OnceLock::new();
    let worker = match WORKER.get_or_init(|| {
        // Rendezvous channel: one in-flight call at most, no queued backlog.
        let (sender, receiver) = mpsc::sync_channel::<Job>(0);
        std::thread::Builder::new()
            .name("veyra-ytdlp".into())
            .spawn(move || {
                while let Ok(job) = receiver.recv() {
                    let result = match bridge() {
                        Ok(bridge) => bridge
                            .run_ytdlp(&job.args)
                            .map_err(jni_failure)
                            .and_then(|json| parse_ytdlp_output(&json)),
                        Err(error) => Err(error),
                    };
                    let _ = job.reply.send(result);
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(sender)
    }) {
        Ok(sender) => sender,
        Err(message) => {
            return Err(AppError::internal(format!(
                "could not start yt-dlp worker: {message}"
            )))
        }
    };

    let (sender, receiver) = mpsc::channel();
    let owned = args.iter().map(|arg| (*arg).to_owned()).collect();
    match worker.try_send(Job {
        args: owned,
        reply: sender,
    }) {
        Ok(()) => {}
        Err(mpsc::TrySendError::Full(_)) => {
            return Err(AppError::network(
                "yt-dlp is still busy with the previous request.",
            ))
        }
        Err(mpsc::TrySendError::Disconnected(_)) => {
            return Err(AppError::internal(
                "the yt-dlp worker stopped unexpectedly.",
            ))
        }
    }
    match receiver.recv_timeout(timeout) {
        Ok(result) => result,
        Err(_) => Err(AppError::network("yt-dlp did not respond in time.")),
    }
}

fn parse_ytdlp_output(json: &str) -> Result<String, AppError> {
    let value: serde_json::Value = serde_json::from_str(json)
        .map_err(|_| AppError::internal("yt-dlp returned an unreadable answer."))?;
    if let Some(reason) = value.get("unavailable").and_then(|v| v.as_str()) {
        return Err(AppError::unsupported(format!(
            "yt-dlp is unavailable: {reason}"
        )));
    }
    let text = |key: &str| value.get(key).and_then(|v| v.as_str()).unwrap_or("");
    if value.get("code").and_then(|v| v.as_i64()).unwrap_or(1) != 0 {
        let line = text("stderr")
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("no detail");
        return Err(AppError::network(format!("yt-dlp failed: {line}")));
    }
    Ok(text("stdout").to_owned())
}

/// True only when the local Discord Social SDK AAR initialized successfully.
pub fn discord_supported() -> bool {
    bridge()
        .and_then(|bridge| {
            bridge
                .call_bool_no_args("discordSdkAvailable")
                .map_err(jni_failure)
        })
        .unwrap_or(false)
}

/// Whether Discord has acknowledged the latest Android presence update.
pub fn discord_connected() -> bool {
    bridge()
        .and_then(|bridge| {
            bridge
                .call_bool_no_args("discordPresenceConnected")
                .map_err(jni_failure)
        })
        .unwrap_or(false)
}

/// Applies the persisted opt-in setting through the Android Discord SDK bridge.
pub fn discord_set_enabled(enabled: bool) -> Result<(), AppError> {
    match bridge()?
        .call_bool(
            "setDiscordEnabled",
            &[if enabled { "true" } else { "false" }],
        )
        .map_err(jni_failure)?
    {
        true => {
            DISCORD_SYNCED.store(true, Ordering::Release);
            Ok(())
        }
        false => Err(AppError::unsupported(
            "The local Discord Social SDK AAR is missing or could not be initialized.",
        )),
    }
}

pub fn secret_get(key: &str) -> Result<Option<String>, AppError> {
    bridge()?.secret_get(key).map_err(jni_failure)
}

pub fn secret_set(key: &str, value: &str) -> Result<(), AppError> {
    match bridge()?
        .call_bool("secretSet", &[key, value])
        .map_err(jni_failure)?
    {
        true => Ok(()),
        false => Err(AppError::unsupported(
            "The Android Keystore could not store the credential.",
        )),
    }
}

pub fn secret_delete(key: &str) -> Result<(), AppError> {
    match bridge()?
        .call_bool("secretDelete", &[key])
        .map_err(jni_failure)?
    {
        true => Ok(()),
        false => Err(AppError::internal(
            "The Android Keystore could not delete the credential.",
        )),
    }
}

/// Mirrors the engine state into the Android media session. Called on state
/// changes only (never per position tick), from whichever thread the engine
/// event sink runs on.
pub fn publish(snapshot: &PlayerSnapshot) {
    let (Some(app), Some(bridge)) = (APP.get(), BRIDGE.get()) else {
        return;
    };
    let artwork = snapshot
        .track
        .as_ref()
        .and_then(|track| track.artwork_url.as_deref())
        .and_then(|url| artwork_source(app, url));
    // Reapply the saved opt-in value once after startup, or after a failed
    // attempt (SDK not initialized yet). Settings changes go through
    // `discord_set_enabled` directly instead of reading the DB on every publish.
    if !DISCORD_SYNCED.load(Ordering::Acquire) {
        let enabled = app
            .state::<AppState>()
            .database
            .setting(crate::state::DISCORD_ENABLED_KEY)
            .ok()
            .flatten()
            .as_deref()
            == Some("true");
        if !enabled
            || bridge
                .call_bool("setDiscordEnabled", &["true"])
                .unwrap_or(false)
        {
            DISCORD_SYNCED.store(true, Ordering::Release);
        }
    }

    send(bridge, &session_payload::build(snapshot, artwork));
}

fn send(bridge: &Bridge, payload: &SessionPayload) {
    let Ok(json) = serde_json::to_string(payload) else {
        return;
    };
    if let Err(error) = bridge.send_state(&json) {
        tracing::warn!(%error, "could not update the Android media session");
    }
}

/// Lock-screen artwork: Veyra's own artwork resolves to a file on disk, remote
/// artwork stays an https URL for Kotlin to download, anything else is skipped.
fn artwork_source(app: &AppHandle, url: &str) -> Option<String> {
    if let Some(hash) = session_payload::artwork_hash(url) {
        let state = app.state::<AppState>();
        let path = state
            .database
            .artwork_path(hash)
            .ok()
            .flatten()
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                state
                    .paths
                    .cache_dir
                    .join("artwork")
                    .join(format!("{hash}.webp"))
            });
        return path.is_file().then(|| path.to_string_lossy().into_owned());
    }
    url.starts_with("https://").then(|| url.to_owned())
}

/// Must match the `CMD_*` constants in `VeyraBridge.kt`.
fn command_from_code(code: i32, argument: i64) -> Option<MediaCommand> {
    match code {
        1 => Some(MediaCommand::Play),
        2 => Some(MediaCommand::Pause),
        3 => Some(MediaCommand::Next),
        4 => Some(MediaCommand::Previous),
        5 => Some(MediaCommand::SeekTo(argument.max(0) as u64)),
        6 => Some(MediaCommand::Stop),
        7 => Some(MediaCommand::RecoverOutput),
        _ => None,
    }
}

/// `VeyraBridge.nativeInit()`: called once when the plugin loads.
#[no_mangle]
pub extern "system" fn Java_io_github_princesahani_veyra_playback_VeyraBridge_nativeInit(
    env: JNIEnv,
    class: JClass,
) {
    let linked = env
        .get_java_vm()
        .and_then(|vm| env.new_global_ref(&class).map(|class| Bridge { vm, class }));
    match linked {
        Ok(bridge) => {
            let _ = BRIDGE.set(bridge);
            tracing::info!("android media bridge linked");
        }
        Err(error) => tracing::error!(%error, "could not link the android media bridge"),
    }
}

/// `VeyraBridge.nativeCommand(code, arg)`: lock screen, headset and notification presses.
#[no_mangle]
pub extern "system" fn Java_io_github_princesahani_veyra_playback_VeyraBridge_nativeCommand(
    _env: JNIEnv,
    _class: JClass,
    code: jint,
    argument: jlong,
) {
    let Some(command) = command_from_code(code, argument) else {
        tracing::warn!(code, "unknown media command from Android");
        return;
    };
    // Never block Android's main thread on the engine.
    let spawned = std::thread::Builder::new()
        .name("veyra-android-media".into())
        .spawn(move || {
            if let Some(controller) = CONTROLLER.get() {
                if let Err(error) = controller.handle(command) {
                    tracing::warn!(%error, ?command, "media command failed");
                }
            }
        });
    if let Err(error) = spawned {
        tracing::error!(%error, "could not spawn the media command thread");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_codes_match_the_kotlin_constants() {
        assert_eq!(command_from_code(1, 0), Some(MediaCommand::Play));
        assert_eq!(command_from_code(2, 0), Some(MediaCommand::Pause));
        assert_eq!(command_from_code(3, 0), Some(MediaCommand::Next));
        assert_eq!(command_from_code(4, 0), Some(MediaCommand::Previous));
        assert_eq!(
            command_from_code(5, 42_000),
            Some(MediaCommand::SeekTo(42_000))
        );
        assert_eq!(command_from_code(6, 0), Some(MediaCommand::Stop));
        assert_eq!(command_from_code(7, 0), Some(MediaCommand::RecoverOutput));
        assert_eq!(command_from_code(99, 0), None);
    }

    #[test]
    fn ytdlp_output_maps_success_failure_and_missing_runtime() {
        let ok = r#"{"code":0,"stdout":"https://x/y\n","stderr":""}"#;
        assert_eq!(parse_ytdlp_output(ok).unwrap(), "https://x/y\n");
        let failed = r#"{"code":1,"stdout":"","stderr":"WARNING: a\nERROR: Sign in to confirm you are not a bot\n\n"}"#;
        let error = parse_ytdlp_output(failed).unwrap_err().to_string();
        assert!(error.contains("not a bot"), "{error}");
        let missing = r#"{"unavailable":"yt-dlp is not bundled in this build"}"#;
        assert!(parse_ytdlp_output(missing)
            .unwrap_err()
            .to_string()
            .contains("not bundled"));
    }

    #[test]
    fn a_negative_seek_clamps_to_zero() {
        assert_eq!(command_from_code(5, -10), Some(MediaCommand::SeekTo(0)));
    }
}
