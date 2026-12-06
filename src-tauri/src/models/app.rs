use serde::Serialize;

use crate::config::paths::AppPaths;
use crate::{config::identity, platform};

/// Static application identity, exposed to the UI so it never has to hardcode
/// the product name or version.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub identifier: &'static str,
    pub description: &'static str,
    pub homepage: &'static str,
    pub platform: &'static str,
    pub discord_configured: bool,
}

impl AppInfo {
    pub fn current() -> Self {
        Self {
            name: identity::APP_NAME,
            version: identity::APP_VERSION,
            identifier: identity::APP_IDENTIFIER,
            description: identity::APP_DESCRIPTION,
            homepage: identity::APP_HOMEPAGE,
            platform: platform::info().os,
            discord_configured: identity::discord_configured(),
        }
    }
}

/// Filesystem locations, surfaced in Settings → Diagnostics.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPathsInfo {
    pub config_dir: String,
    pub data_dir: String,
    pub cache_dir: String,
    pub log_dir: String,
    pub downloads_dir: String,
}

impl From<&AppPaths> for AppPathsInfo {
    fn from(paths: &AppPaths) -> Self {
        let display = |p: &std::path::Path| p.to_string_lossy().into_owned();
        Self {
            config_dir: display(&paths.config_dir),
            data_dir: display(&paths.data_dir),
            cache_dir: display(&paths.cache_dir),
            log_dir: display(&paths.log_dir),
            downloads_dir: display(&paths.downloads_dir),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_is_populated() {
        let info = AppInfo::current();
        assert!(!info.name.is_empty());
        assert!(!info.version.is_empty());
        assert!(info.identifier.contains('.'));
        assert!(!info.platform.is_empty());
    }
}
