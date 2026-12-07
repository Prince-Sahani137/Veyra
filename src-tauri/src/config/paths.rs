// XDG-aware application directories.
//
// On Linux, Windows and macOS `directories::ProjectDirs` resolves the correct
// location. Android has no home directory, so there the directories come from
// Tauri's path resolver (app-private storage) instead; see `from_tauri`.

use std::io;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub config_dir: PathBuf,
    pub data_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub log_dir: PathBuf,

    /// Music downloaded through a provider lives here so it is backed up with
    /// the rest of the user's Veyra data and is not hidden in a cache.
    pub downloads_dir: PathBuf,
}

impl AppPaths {
    /// Desktop resolution through the platform's standard directories.
    #[cfg(not(target_os = "android"))]
    pub fn resolve() -> io::Result<Self> {
        let dirs = directories::ProjectDirs::from("io.github", "prince-sahani", "veyra")
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::NotFound, "no home directory available")
            })?;

        let log_dir = dirs
            .state_dir()
            .unwrap_or_else(|| dirs.data_dir())
            .join("logs");

        Self::create(
            dirs.config_dir().to_path_buf(),
            dirs.data_dir().to_path_buf(),
            dirs.cache_dir().to_path_buf(),
            log_dir,
        )
    }

    /// Android resolution through Tauri's path resolver, which maps to the
    /// app-private directories (nothing here needs storage permissions).
    #[cfg(target_os = "android")]
    pub fn from_tauri(app: &tauri::AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        use tauri::Manager;

        let resolver = app.path();
        let data_dir = resolver.app_data_dir()?;
        Ok(Self::create(
            resolver.app_config_dir()?,
            data_dir,
            resolver.app_cache_dir()?,
            resolver.app_log_dir()?,
        )?)
    }

    /// Builds the struct and makes sure every directory exists.
    fn create(
        config_dir: PathBuf,
        data_dir: PathBuf,
        cache_dir: PathBuf,
        log_dir: PathBuf,
    ) -> io::Result<Self> {
        let paths = Self {
            config_dir,
            downloads_dir: data_dir.join("downloads"),
            data_dir,
            cache_dir,
            log_dir,
        };

        for dir in [
            &paths.config_dir,
            &paths.data_dir,
            &paths.cache_dir,
            &paths.log_dir,
            &paths.downloads_dir,
        ] {
            std::fs::create_dir_all(dir)?;
        }

        Ok(paths)
    }
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;
    use directories::ProjectDirs;

    #[test]
    fn resolves_and_creates_directories() {
        let paths = AppPaths::resolve().expect("paths");

        // Resolve the expected directories using the same platform-aware
        // API rather than hardcoding Linux, Windows or macOS path layouts.
        let dirs = ProjectDirs::from("io.github", "prince-sahani", "veyra")
            .expect("project directories should be available");

        let expected_log_base = dirs.state_dir().unwrap_or_else(|| dirs.data_dir());

        // Verify that AppPaths resolves to the correct platform-specific paths.
        assert_eq!(
            paths.config_dir,
            dirs.config_dir(),
            "unexpected config directory"
        );

        assert_eq!(paths.data_dir, dirs.data_dir(), "unexpected data directory");

        assert_eq!(
            paths.cache_dir,
            dirs.cache_dir(),
            "unexpected cache directory"
        );

        assert_eq!(
            paths.log_dir,
            expected_log_base.join("logs"),
            "unexpected log directory"
        );

        assert_eq!(
            paths.downloads_dir,
            dirs.data_dir().join("downloads"),
            "unexpected downloads directory"
        );

        // Every resolved path must be absolute.
        assert!(paths.config_dir.is_absolute());
        assert!(paths.data_dir.is_absolute());
        assert!(paths.cache_dir.is_absolute());
        assert!(paths.log_dir.is_absolute());
        assert!(paths.downloads_dir.is_absolute());

        // Every directory must actually exist.
        assert!(paths.config_dir.is_dir());
        assert!(paths.data_dir.is_dir());
        assert!(paths.cache_dir.is_dir());
        assert!(paths.log_dir.is_dir());
        assert!(paths.downloads_dir.is_dir());
    }
}
