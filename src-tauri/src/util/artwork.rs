//! Artwork URLs served by the `veyra` custom protocol.
//!
//! WebKitGTK (Linux) loads `veyra://artwork/<hash>` directly. WebView2
//! (Windows) cannot, and Tauri exposes the same handler as
//! `http://veyra.localhost/...` instead, which the CSP already allows.

#[cfg(windows)]
const BASE: &str = "http://veyra.localhost/artwork/";
#[cfg(not(windows))]
const BASE: &str = "veyra://artwork/";

/// URL the webview uses to load the cached artwork with this content hash.
pub fn url(hash: &str) -> String {
    format!("{BASE}{hash}")
}

/// Inverse of [`url`]; `None` when the URL is not a local artwork URL.
#[cfg(test)]
pub fn hash_from_url(url: &str) -> Option<&str> {
    url.strip_prefix(BASE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips() {
        assert_eq!(hash_from_url(&url("abc123")), Some("abc123"));
        assert_eq!(hash_from_url("https://example.com/a.jpg"), None);
    }
}
