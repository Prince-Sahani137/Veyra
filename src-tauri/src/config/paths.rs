//! XDG-aware application directories.
//!
//! `directories::ProjectDirs` resolves the correct location on Linux, Windows
//! and macOS, so this module stays platform-independent. Android resolves
//! through the same API once the mobile target is added.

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
    pub fn resolve() -> io::Result<Self> {
        let dirs = directories::ProjectDirs::from("io.github", "prince-sahani", "veyra")
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::NotFound, "no home directory available")
            })?;

        let log_dir = dirs
            .state_dir()
            .unwrap_or_else(|| dirs.data_dir())
            .join("logs");

        let paths = Self {
            config_dir: dirs.config_dir().to_path_buf(),
            data_dir: dirs.data_dir().to_path_buf(),
            cache_dir: dirs.cache_dir().to_path_buf(),
            log_dir,
            downloads_dir: dirs.data_dir().join("downloads"),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_and_creates_directories() {
        let paths = AppPaths::resolve().expect("paths");
        let config_name = paths
            .config_dir
            .file_name()
            .expect("config directory should have a name")
            .to_string_lossy();

        assert!(
            config_name.eq_ignore_ascii_case("veyra"),
            "unexpected config directory: {:?}",
            paths.config_dir
        );
        assert!(paths.data_dir.ends_with("veyra"));
        assert!(paths.cache_dir.ends_with("veyra"));
        assert!(paths.log_dir.ends_with("logs"));
        assert!(paths.downloads_dir.ends_with("downloads"));
        assert!(paths.config_dir.is_dir());
        assert!(paths.data_dir.is_dir());
        assert!(paths.downloads_dir.is_dir());
    }
}
