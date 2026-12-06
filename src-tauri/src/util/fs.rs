//! Small filesystem helpers.

use std::path::PathBuf;

/// On Windows `canonicalize` returns verbatim paths (`\\?\C:\...`). They work,
/// but they leak into the UI and the database, so plain drive paths are used
/// instead. UNC and volume-GUID paths are left alone. No-op elsewhere.
pub fn simplify(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            let bytes = rest.as_bytes();
            if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
                return PathBuf::from(rest.to_string());
            }
        }
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_paths_are_untouched() {
        let path = PathBuf::from("music");
        assert_eq!(simplify(path.clone()), path);
    }

    #[cfg(windows)]
    #[test]
    fn verbatim_drive_paths_lose_the_prefix_but_unc_keeps_it() {
        assert_eq!(
            simplify(PathBuf::from(r"\\?\C:\Music")),
            PathBuf::from(r"C:\Music")
        );
        assert_eq!(
            simplify(PathBuf::from(r"\\?\UNC\server\share")),
            PathBuf::from(r"\\?\UNC\server\share")
        );
    }
}
