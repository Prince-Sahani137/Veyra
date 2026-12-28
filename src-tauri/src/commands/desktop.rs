//! Desktop backdrop for Veyra's Liquid Glass.
//!
//! The Lerp desktop player draws its glass lens by cropping the live wallpaper
//! at the widget's position on the monitor. Veyra does the same: this module
//! resolves the wallpaper Lerp is using (`bar.wallpaperPath`, falling back to
//! the glassplayer plugin's own wallpaper), serves it through the `veyra`
//! scheme, and reports the window's crop of the monitor in CSS pixels.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

/// Path handled by the `veyra` custom scheme that streams the current wallpaper.
pub const DESKTOP_WALLPAPER_PATH: &str = "/desktop-wallpaper";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopBackdrop {
    /// Revisioned wallpaper URL; `None` when Lerp has no readable wallpaper.
    pub url: Option<String>,
    pub revision: String,
    /// Window crop inside the monitor, in CSS pixels.
    pub origin_x: f64,
    pub origin_y: f64,
    pub width: f64,
    pub height: f64,
}

impl DesktopBackdrop {
    fn empty() -> Self {
        Self {
            url: None,
            revision: String::new(),
            origin_x: 0.0,
            origin_y: 0.0,
            width: 0.0,
            height: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct BackdropRect {
    origin_x: f64,
    origin_y: f64,
    width: f64,
    height: f64,
}

struct WallpaperSource {
    path: PathBuf,
    revision: String,
}

fn lerp_config_dir() -> Option<PathBuf> {
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(xdg).join("lerp"));
    }
    directories::BaseDirs::new().map(|dirs| dirs.config_dir().join("lerp"))
}

fn read_config_value(path: &Path) -> Option<serde_json::Value> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn resolve_wallpaper_path(raw: &str, config_dir: &Path) -> Option<PathBuf> {
    let raw = raw.trim();
    if raw.is_empty() || raw.contains("/YOU/") {
        return None;
    }
    let expanded = if let Some(rest) = raw.strip_prefix("~/") {
        directories::BaseDirs::new()?.home_dir().join(rest)
    } else {
        PathBuf::from(raw)
    };
    let path = if expanded.is_absolute() {
        expanded
    } else {
        config_dir.join(expanded)
    };
    path.is_file().then_some(path)
}

fn configured_wallpaper(config_dir: &Path) -> Option<PathBuf> {
    // Lerp's own active wallpaper wins (same precedence as local.glassplayer).
    let main = read_config_value(&config_dir.join("config.json"));
    let active = main
        .as_ref()
        .and_then(|value| value.pointer("/bar/wallpaperPath"))
        .and_then(serde_json::Value::as_str)
        .and_then(|path| resolve_wallpaper_path(path, config_dir));
    if active.is_some() {
        return active;
    }

    // Fallback: the glassplayer plugin's manual wallpaper setting.
    let plugin = read_config_value(&config_dir.join("plugins/local.glassplayer/config.json"));
    plugin
        .as_ref()
        .and_then(|value| value.get("wallpaper"))
        .and_then(serde_json::Value::as_str)
        .and_then(|path| resolve_wallpaper_path(path, config_dir))
}

fn wallpaper_source() -> Option<WallpaperSource> {
    let config_dir = lerp_config_dir()?;
    let path = configured_wallpaper(&config_dir)?;
    let metadata = std::fs::metadata(&path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let revision = format!("{:x}-{:x}", modified, metadata.len());
    Some(WallpaperSource { path, revision })
}

fn wallpaper_url(revision: &str) -> String {
    #[cfg(windows)]
    let base = format!("http://veyra.localhost{DESKTOP_WALLPAPER_PATH}");
    #[cfg(not(windows))]
    let base = format!("veyra://localhost{DESKTOP_WALLPAPER_PATH}");
    format!("{base}?rev={revision}")
}

fn wallpaper_mime(path: &Path, bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return "image/png";
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return "image/jpeg";
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return "image/webp";
    }
    if bytes.starts_with(b"GIF8") {
        return "image/gif";
    }
    if bytes.starts_with(b"BM") {
        return "image/bmp";
    }
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        _ => "application/octet-stream",
    }
}

/// Serves the current Lerp wallpaper through the `veyra` custom scheme.
pub fn desktop_wallpaper_response() -> tauri::http::Response<Vec<u8>> {
    let not_found = || {
        tauri::http::Response::builder()
            .status(404)
            .body(Vec::new())
            .expect("wallpaper not-found response")
    };
    let Some(source) = wallpaper_source() else {
        return not_found();
    };
    match std::fs::read(&source.path) {
        Ok(body) => tauri::http::Response::builder()
            .status(200)
            .header("Content-Type", wallpaper_mime(&source.path, &body))
            .header("Cache-Control", "public, max-age=31536000, immutable")
            .body(body)
            .expect("wallpaper response"),
        Err(_) => not_found(),
    }
}

#[cfg(target_os = "linux")]
fn hyprland_crop() -> Option<BackdropRect> {
    use std::io::{Read, Write};
    use std::os::unix::net::UnixStream;
    use std::time::Duration;

    fn query(command: &str) -> Option<serde_json::Value> {
        let runtime = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .or_else(|| {
                // Hyprland falls back to /run/user/<uid> when XDG_RUNTIME_DIR is absent.
                use std::os::unix::fs::MetadataExt;
                let uid = std::fs::metadata("/proc/self").ok()?.uid();
                Some(PathBuf::from(format!("/run/user/{uid}")))
            })?;
        let signature = std::env::var("HYPRLAND_INSTANCE_SIGNATURE").ok()?;
        let socket_path = runtime.join("hypr").join(signature).join(".socket.sock");
        let mut stream = UnixStream::connect(socket_path).ok()?;
        let timeout = Some(Duration::from_millis(500));
        let _ = stream.set_read_timeout(timeout);
        let _ = stream.set_write_timeout(timeout);
        stream.write_all(command.as_bytes()).ok()?;
        let _ = stream.shutdown(std::net::Shutdown::Write);
        let mut response = String::new();
        stream.read_to_string(&mut response).ok()?;
        serde_json::from_str(&response).ok()
    }

    fn at(value: &serde_json::Value, key: &str) -> Option<f64> {
        value.get(key)?.as_f64()
    }

    let clients = query("j/clients")?;
    let clients = clients.as_array()?;
    let pid = u64::from(std::process::id());
    let client = clients
        .iter()
        .find(|client| client.get("pid").and_then(serde_json::Value::as_u64) == Some(pid))
        .or_else(|| {
            clients.iter().find(|client| {
                client.get("class").and_then(serde_json::Value::as_str) == Some("veyra")
            })
        })?;
    let monitor_id = client.get("monitor").and_then(serde_json::Value::as_i64)?;
    let client_x = client.get("at")?.get(0)?.as_f64()?;
    let client_y = client.get("at")?.get(1)?.as_f64()?;

    let monitors = query("j/monitors")?;
    let monitors = monitors.as_array()?;
    let monitor = monitors.iter().find(|monitor| {
        monitor.get("id").and_then(serde_json::Value::as_i64) == Some(monitor_id)
    })?;
    let monitor_x = at(monitor, "x")?;
    let monitor_y = at(monitor, "y")?;
    let width = at(monitor, "width")?;
    let height = at(monitor, "height")?;

    Some(BackdropRect {
        origin_x: client_x - monitor_x,
        origin_y: client_y - monitor_y,
        width,
        height,
    })
}

#[cfg(not(target_os = "linux"))]
fn hyprland_crop() -> Option<BackdropRect> {
    None
}

fn window_size_css(window: &tauri::WebviewWindow) -> Option<(f64, f64)> {
    let scale = window.scale_factor().ok()?.max(f64::EPSILON);
    let size = window.inner_size().ok()?;
    Some((
        f64::from(size.width) / scale,
        f64::from(size.height) / scale,
    ))
}

/// Position of the window inside its monitor, for compositors that expose it.
/// Wayland does not give clients global coordinates, so Hyprland is asked over
/// its IPC socket instead; other Wayland sessions fall back to the centred crop.
fn native_crop(window: &tauri::WebviewWindow) -> Option<BackdropRect> {
    if cfg!(target_os = "linux") && std::env::var_os("WAYLAND_DISPLAY").is_some() {
        return None;
    }
    let scale = window.scale_factor().ok()?.max(f64::EPSILON);
    let position = window.inner_position().ok()?;
    let monitor = window.current_monitor().ok().flatten()?;
    let monitor_position = monitor.position();
    let monitor_size = monitor.size();
    let monitor_scale = monitor.scale_factor().max(f64::EPSILON);
    Some(BackdropRect {
        origin_x: f64::from(position.x - monitor_position.x) / scale,
        origin_y: f64::from(position.y - monitor_position.y) / scale,
        width: f64::from(monitor_size.width) / monitor_scale,
        height: f64::from(monitor_size.height) / monitor_scale,
    })
}

fn centred_crop(window: &tauri::WebviewWindow) -> Option<BackdropRect> {
    let (window_width, window_height) = window_size_css(window)?;
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor().max(f64::EPSILON);
        let size = monitor.size();
        let width = f64::from(size.width) / scale;
        let height = f64::from(size.height) / scale;
        return Some(BackdropRect {
            origin_x: ((width - window_width) / 2.0).max(0.0),
            origin_y: ((height - window_height) / 2.0).max(0.0),
            width,
            height,
        });
    }
    Some(BackdropRect {
        origin_x: 0.0,
        origin_y: 0.0,
        width: window_width,
        height: window_height,
    })
}

/// Returns the current Lerp wallpaper crop for this window.
#[tauri::command]
pub async fn desktop_backdrop(window: tauri::WebviewWindow) -> DesktopBackdrop {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(source) = wallpaper_source() else {
            return DesktopBackdrop::empty();
        };
        let Some(rect) = hyprland_crop()
            .or_else(|| native_crop(&window))
            .or_else(|| centred_crop(&window))
        else {
            return DesktopBackdrop::empty();
        };
        DesktopBackdrop {
            url: Some(wallpaper_url(&source.revision)),
            revision: source.revision,
            origin_x: rect.origin_x,
            origin_y: rect.origin_y,
            width: rect.width,
            height: rect.height,
        }
    })
    .await
    .unwrap_or_else(|_| DesktopBackdrop::empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_absolute_wallpaper() {
        let path = std::env::temp_dir().join(format!("veyra-wallpaper-{}.png", std::process::id()));
        std::fs::write(&path, b"png").expect("fixture");
        let resolved = resolve_wallpaper_path(path.to_str().expect("utf8"), Path::new("/tmp"))
            .expect("resolved");
        let _ = std::fs::remove_file(&path);
        assert_eq!(resolved, path);
    }

    #[test]
    fn ignores_placeholder_and_missing_wallpaper() {
        assert!(resolve_wallpaper_path("/YOU/", Path::new("/tmp")).is_none());
        assert!(resolve_wallpaper_path("", Path::new("/tmp")).is_none());
        assert!(resolve_wallpaper_path(
            "/definitely/missing/veyra-wallpaper.png",
            Path::new("/tmp")
        )
        .is_none());
    }

    #[test]
    fn sniffs_image_mime() {
        assert_eq!(
            wallpaper_mime(Path::new("frame.bin"), b"\x89PNG\r\n"),
            "image/png"
        );
        assert_eq!(
            wallpaper_mime(Path::new("frame.bin"), b"\xff\xd8\xff"),
            "image/jpeg"
        );
        assert_eq!(
            wallpaper_mime(Path::new("frame.bin"), b"RIFF\0\0\0\0WEBP"),
            "image/webp"
        );
    }
}
