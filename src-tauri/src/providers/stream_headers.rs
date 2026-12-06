//! Request headers a resolved stream URL has to be fetched with.
//!
//! Some YouTube clients (the Android family in particular) answer 403 unless the
//! request carries the User-Agent the URL was issued for. yt-dlp reports those
//! headers next to the URL; the resolver records them here and the audio source
//! looks them up by URL, so every provider stays unaware of the other.

use std::sync::{Mutex, OnceLock};

type Headers = Vec<(String, String)>;

const MAX_ENTRIES: usize = 64;
const MAX_VALUE_LEN: usize = 512;

/// Never copied: the downloader sets these per request, or they carry secrets.
const SKIPPED: &[&str] = &[
    "host",
    "range",
    "accept-encoding",
    "content-length",
    "connection",
    "transfer-encoding",
    "cookie",
    "authorization",
    "proxy-authorization",
];

fn store() -> &'static Mutex<Vec<(String, Headers)>> {
    static STORE: OnceLock<Mutex<Vec<(String, Headers)>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(Vec::new()))
}

fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn is_valid_value(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_VALUE_LEN
        && value
            .bytes()
            .all(|byte| byte == b'\t' || (0x20..0x7f).contains(&byte))
}

/// Keeps only well-formed, non-sensitive headers.
pub fn sanitize(headers: impl IntoIterator<Item = (String, String)>) -> Headers {
    headers
        .into_iter()
        .filter(|(name, value)| {
            is_valid_name(name)
                && is_valid_value(value)
                && !SKIPPED.contains(&name.to_ascii_lowercase().as_str())
        })
        .collect()
}

/// Remembers the headers for `url`, replacing an earlier entry for it.
pub fn register(url: &str, headers: Headers) {
    if headers.is_empty() {
        return;
    }
    let mut entries = store()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    entries.retain(|(known, _)| known != url);
    if entries.len() >= MAX_ENTRIES {
        entries.remove(0);
    }
    entries.push((url.to_owned(), headers));
}

/// Headers to send with requests to `url`; empty when none were recorded.
pub fn lookup(url: &str) -> Headers {
    store()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .iter()
        .find(|(known, _)| known == url)
        .map(|(_, headers)| headers.clone())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(name: &str, value: &str) -> (String, String) {
        (name.to_owned(), value.to_owned())
    }

    #[test]
    fn sanitize_drops_secrets_per_request_headers_and_malformed_values() {
        let kept = sanitize([
            pair(
                "User-Agent",
                "com.google.android.apps.youtube.vr.oculus/1.60.19",
            ),
            pair("Accept-Language", "en-us,en;q=0.5"),
            pair("Cookie", "SID=secret"),
            pair("Range", "bytes=0-1"),
            pair("Accept-Encoding", "gzip"),
            pair("X-Bad", "line\r\nbreak"),
            pair("Bad Name", "x"),
        ]);
        let names: Vec<&str> = kept.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(names, ["User-Agent", "Accept-Language"]);
    }

    #[test]
    fn registered_headers_are_found_by_url_and_replaced_on_reregister() {
        let url = "https://rr1---sn-test.googlevideo.com/videoplayback?stream_headers_test=1";
        assert!(lookup(url).is_empty());
        register(url, vec![pair("User-Agent", "first")]);
        register(url, vec![pair("User-Agent", "second")]);
        assert_eq!(lookup(url), vec![pair("User-Agent", "second")]);
    }

    #[test]
    fn empty_headers_are_not_stored() {
        let url = "https://rr2---sn-test.googlevideo.com/videoplayback?stream_headers_test=2";
        register(url, Vec::new());
        assert!(lookup(url).is_empty());
    }
}
