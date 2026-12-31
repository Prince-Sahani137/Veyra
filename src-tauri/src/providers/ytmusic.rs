//! YouTube Music provider, backed by the bundled `yt-dlp` executable.
//!
//! This module is compiled into normal builds and enabled by default for new
//! installs. It talks to YouTube through yt-dlp
//! rather than a hard-coded Innertube implementation, so signature changes and
//! PO-token rotation are handled by a tool that is updated independently.
//!
//! There is no sanctioned public API here. Personal use only; see the
//! YouTube Music provider notes in README.md.

use std::collections::{HashMap, HashSet};
#[cfg(not(target_os = "android"))]
use std::io::Read;
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;

use super::innertube::InnerTube;
use super::types::{
    MusicProvider, ProviderCapabilities, ProviderId, ProviderShelf, ProviderTrack, SearchKinds,
    SearchQuery, SearchResults,
};
use crate::util::error::AppError;

const SEARCH_TIMEOUT: Duration = Duration::from_secs(25);
const STREAM_TIMEOUT: Duration = Duration::from_secs(30);
/// Hard ceiling for resolving and probing one stream, including every client
/// retry. Slow or congested routes to YouTube can spend 15-25 seconds fetching
/// the player and solving its JavaScript challenge, so this leaves room for a
/// healthy slow attempt plus a fallback identity.
/// Windows gets extra headroom because Defender can cold-start the bundled
/// yt-dlp and its Deno helper alongside the first stream request.
#[cfg(windows)]
const STREAM_RESOLVE_BUDGET: Duration = Duration::from_secs(36);
#[cfg(not(windows))]
const STREAM_RESOLVE_BUDGET: Duration = Duration::from_secs(30);
/// Best-case time given to one client identity before abandoning its hung
/// player/config request and letting the next identity try inside the overall
/// budget. A client that fails immediately still moves on immediately.
#[cfg(windows)]
const STREAM_CLIENT_TIMEOUT: Duration = Duration::from_secs(18);
#[cfg(not(windows))]
const STREAM_CLIENT_TIMEOUT: Duration = Duration::from_secs(14);
/// Bound individual yt-dlp network operations so one stalled YouTube request
/// returns an error (and offers the next client a turn) instead of silently
/// consuming the entire resolution budget.
const YTDLP_SOCKET_TIMEOUT: &str = "10";
/// Windows may spend several seconds cold-starting the bundled executable while
/// Defender inspects it. A packaged install measured 8.27 seconds for `--version`,
/// so give Windows a larger one-time detection window without slowing other OSes.
#[cfg(windows)]
const DETECT_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(all(not(windows), any(not(target_os = "android"), test)))]
const DETECT_TIMEOUT: Duration = Duration::from_secs(5);
/// Downloads include the full transfer, so this is deliberately generous.
#[cfg(not(target_os = "android"))]
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Background cache downloads are throttled so they cannot starve a stream the
/// listener is playing at the same time.
#[cfg(not(target_os = "android"))]
const CACHE_DOWNLOAD_RATE: &str = "2M";
/// YouTube Music's "Songs" search filter. This only exists on the Music site;
/// regular `youtube.com/results` silently ignores it. Encoded once, because the
/// query string itself is URL-decoded by the server (matching yt-dlp's own
/// tests for `music.youtube.com/search`).
const MUSIC_FILTER: &str = "EgWKAQIIAWoKEAoQAxAEEAkQBQ%3D%3D";
/// Format fallback chain. AAC-LC in MP4 comes first (`140`, any m4a, any LC
/// `mp4a`): it resolves and starts fastest and seeks cheaply. WebM/Opus is the
/// fallback (Symphonia's `mkv` feature plus the libopus adapter play it).
/// HE-AAC is skipped (Symphonia fails on it with "aac too complex"), and so is
/// progressive MP4 `18`: every client serving `18` hands out the same
/// unplayable AAC stream despite what its yt-dlp codec label says. Only
/// audio-only HTTPS files are accepted; HLS/DASH manifests have no byte stream
/// for the decoder to probe.
const AUDIO_FORMAT: &str = "140/bestaudio[ext=m4a][acodec!^=mp4a.40.5][acodec!^=mp4a.40.29][protocol=https]/bestaudio[acodec^=mp4a.40.2][protocol=https]/bestaudio[protocol=https]";
/// Retry chain for a track whose AAC stream the decoder rejected ("aac too
/// complex"): WebM/Opus first, then AAC-LC. Slower to start than AAC, so it is
/// only used after a decode failure.
const AUDIO_FORMAT_OPUS: &str = "bestaudio[acodec=opus][protocol=https]/bestaudio[ext=webm][protocol=https]/140/bestaudio[ext=m4a][acodec!^=mp4a.40.5][acodec!^=mp4a.40.29][protocol=https]/bestaudio[protocol=https]";
/// Extra places to look when the process `PATH` is minimal (desktop launches).
/// Covers distro packages, `pipx`/`pip --user`, snap and Homebrew installs.
#[cfg(any(not(target_os = "android"), test))]
const FALLBACK_BINARIES: &[&str] = &[
    "/usr/bin/yt-dlp",
    "/usr/local/bin/yt-dlp",
    "/snap/bin/yt-dlp",
    "/opt/homebrew/bin/yt-dlp",
];

/// User-controlled yt-dlp settings (Settings -> Providers -> YouTube Music).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct YtdlpOptions {
    /// A Netscape-format `cookies.txt` exported from a signed-in browser. This
    /// is the reliable cure for "Sign in to confirm you're not a bot".
    pub cookies_file: Option<PathBuf>,
}

fn options_lock() -> &'static RwLock<YtdlpOptions> {
    static OPTIONS: OnceLock<RwLock<YtdlpOptions>> = OnceLock::new();
    OPTIONS.get_or_init(Default::default)
}

/// Replaces the active yt-dlp options. Takes effect on the next request.
pub fn set_options(options: YtdlpOptions) {
    if let Ok(mut guard) = options_lock().write() {
        *guard = options;
    }
    PREFERRED_SLOT.store(DEFAULT_SLOT, Ordering::Relaxed);
    // A new cookies file can turn a bot check into a success, so a failure
    // cached from the old configuration must not be served again.
    lock(&STREAM_CACHE).clear();
}

pub fn options() -> YtdlpOptions {
    options_lock()
        .read()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

/// YouTube client identities tried, in order, after yt-dlp's own default hits
/// the bot check. Each of these can serve an audio-only AAC-LC or Opus stream
/// that Symphonia decodes; yt-dlp skips clients that cannot use cookies, so the
/// cookie list sticks to web clients.
const CHAINS_ANONYMOUS: &[&str] = &["tv_embedded", "android_music", "ios_music"];
const CHAINS_WITH_COOKIES: &[&str] = &["web_safari", "mweb", "tv"];
/// Slot 0 is yt-dlp's default; slot `n` is `chains[n - 1]`. The last slot that
/// worked is tried first next time, so the bot check costs one request once.
///
/// Slot 0 is yt-dlp's own client choice (TVHTML5 today) and takes about 5 s to
/// solve the JavaScript challenge, but it reliably offers AAC-LC `140` and
/// WebM Opus. The fast `android_vr` client is deliberately not in the chain:
/// it only serves MP4 `18`, which Symphonia rejects ("aac too complex"), so a
/// play that started there always paid for a whole second resolution.
const DEFAULT_SLOT: usize = 0;
static PREFERRED_SLOT: AtomicUsize = AtomicUsize::new(DEFAULT_SLOT);
/// Total time the client chain may keep trying after rejections. Each slow
/// client (`tv`, `mweb`, `web_safari`) costs 4-9 s to say no, so without a cap a
/// video YouTube refuses everywhere would keep the user waiting for minutes.
const CHAIN_BUDGET: Duration = Duration::from_secs(20);

/// Order in which client slots are tried: the remembered one first, then
/// yt-dlp's default (slot 0), then the remaining fallback identities.
fn slot_order(first: usize, slots: usize) -> Vec<usize> {
    let mut order = vec![first];
    for slot in [0, 1].into_iter().chain(2..slots) {
        if slot < slots && !order.contains(&slot) {
            order.push(slot);
        }
    }
    order
}

/// The detected binary is remembered for the session. Detection spawns
/// `yt-dlp --version`, and the old code paid that once per search, per result
/// row and per play. A miss is still retried, so installing yt-dlp later works
/// without restarting the app.
#[cfg(not(target_os = "android"))]
static DETECTED_BINARY: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

#[cfg(not(target_os = "android"))]
fn detected_binary() -> &'static Mutex<Option<PathBuf>> {
    DETECTED_BINARY.get_or_init(|| Mutex::new(None))
}

/// Search results are reused for a short window: the same query arrives again
/// on retries, back/forward navigation and when two screens ask at once.
const SEARCH_CACHE_TTL: Duration = Duration::from_secs(90);
const SEARCH_CACHE_ENTRIES: usize = 24;

struct SearchCacheEntry {
    key: String,
    stored: Instant,
    results: SearchResults,
}

static SEARCH_CACHE: Mutex<Vec<SearchCacheEntry>> = Mutex::new(Vec::new());

/// Resolved CDN URLs. One `yt-dlp -g` run costs several seconds, so a URL is
/// kept for a while and handed straight to the player. A 403/410 refresh uses
/// `stream_url_fresh`, which bypasses the entry instead of returning it again.
const STREAM_CACHE_TTL: Duration = Duration::from_secs(20 * 60);
/// Failed resolutions are remembered briefly so a click during a known failure
/// (the YouTube bot check, for example) reports the real reason instead of
/// repeating a 20-second retry chain.
const STREAM_ERROR_TTL: Duration = Duration::from_secs(30);
const STREAM_CACHE_ENTRIES: usize = 64;

struct StreamCacheEntry {
    video_id: String,
    stored: Instant,
    result: Result<String, String>,
}

static STREAM_CACHE: Mutex<Vec<StreamCacheEntry>> = Mutex::new(Vec::new());

/// One in-flight resolution per video id, so a click that lands while a
/// prefetch is running joins it instead of starting a second `yt-dlp` process.
struct InflightStream {
    result: Mutex<Option<Result<String, String>>>,
    ready: Condvar,
}

static STREAM_INFLIGHT: OnceLock<Mutex<HashMap<String, Arc<InflightStream>>>> = OnceLock::new();

fn inflight() -> &'static Mutex<HashMap<String, Arc<InflightStream>>> {
    STREAM_INFLIGHT.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Prefetching is best effort: cap the background work so a fast typist cannot
/// pile up `yt-dlp` processes. Search warms the rows most likely to be clicked.
const PREFETCH_SEARCH_ROWS: usize = 3;
const PREFETCH_SHELF_ROWS: usize = 4;
const PREFETCH_MAX_RUNNING: usize = 3;

static PREFETCH_RUNNING: AtomicUsize = AtomicUsize::new(0);

/// Reserves one bounded prefetch slot without relying on APIs newer than the
/// project's declared Rust 1.90 minimum.
fn try_acquire_prefetch_slot() -> bool {
    let mut running = PREFETCH_RUNNING.load(Ordering::SeqCst);
    loop {
        if running >= PREFETCH_MAX_RUNNING {
            return false;
        }
        match PREFETCH_RUNNING.compare_exchange_weak(
            running,
            running + 1,
            Ordering::SeqCst,
            Ordering::SeqCst,
        ) {
            Ok(_) => return true,
            Err(actual) => running = actual,
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Decrements the prefetch counter even if the resolution panics.
struct PrefetchSlot;

impl Drop for PrefetchSlot {
    fn drop(&mut self) {
        PREFETCH_RUNNING.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Releases an in-flight slot when the leader returns, including on unwind, so
/// a follower never waits for a resolution that can no longer report back.
struct ResolveLeader {
    video_id: String,
    slot: Arc<InflightStream>,
}

impl Drop for ResolveLeader {
    fn drop(&mut self) {
        {
            let mut state = lock(&self.slot.result);
            if state.is_none() {
                *state = Some(Err("The provider stream could not be resolved.".to_owned()));
            }
        }
        self.slot.ready.notify_all();
        lock(inflight()).remove(&self.video_id);
    }
}

fn search_cache_key(text: &str, limit: u32, kinds: SearchKinds) -> String {
    format!(
        "{}|{}|{}:{}:{}",
        text.trim(),
        limit,
        u8::from(kinds.tracks),
        u8::from(kinds.albums),
        u8::from(kinds.artists)
    )
}

fn cached_search(key: &str) -> Option<SearchResults> {
    let mut cache = lock(&SEARCH_CACHE);
    cache.retain(|entry| entry.stored.elapsed() < SEARCH_CACHE_TTL);
    cache
        .iter()
        .find(|entry| entry.key == key)
        .map(|entry| entry.results.clone())
}

fn store_search(key: String, results: &SearchResults) {
    let mut cache = lock(&SEARCH_CACHE);
    cache.retain(|entry| entry.key != key && entry.stored.elapsed() < SEARCH_CACHE_TTL);
    if cache.len() >= SEARCH_CACHE_ENTRIES {
        cache.remove(0);
    }
    cache.push(SearchCacheEntry {
        key,
        stored: Instant::now(),
        results: results.clone(),
    });
}

fn cached_stream(video_id: &str) -> Option<Result<String, String>> {
    let mut cache = lock(&STREAM_CACHE);
    cache.retain(|entry| {
        let ttl = if entry.result.is_ok() {
            STREAM_CACHE_TTL
        } else {
            STREAM_ERROR_TTL
        };
        entry.stored.elapsed() < ttl
    });
    cache
        .iter()
        .find(|entry| entry.video_id == video_id)
        .map(|entry| entry.result.clone())
}

/// A busy yt-dlp worker (Android's single embedded interpreter) will accept the
/// request again as soon as the previous run ends. Caching that as a playback
/// failure would turn a short overlap into a 30-second outage.
pub fn is_transient_busy_error(message: &str) -> bool {
    message
        .to_ascii_lowercase()
        .contains("still busy with the previous request")
}

/// Timeouts are network conditions, not a verdict on the video. Remembering a
/// timeout for 30 seconds would reject an immediate retry after the route
/// recovers, so let the next click run yt-dlp again.
fn is_transient_resolution_failure(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("did not respond in time")
        || lower.contains("did not finish")
        || lower.contains("timed out")
        || lower.contains("timeout")
}

fn store_stream(video_id: &str, result: &Result<String, String>) {
    // Transient failures must not be remembered as failures; drop any stale
    // entry and let the next call try yt-dlp again.
    if result.as_ref().is_err_and(|message| {
        is_transient_busy_error(message) || is_transient_resolution_failure(message)
    }) {
        lock(&STREAM_CACHE).retain(|entry| entry.video_id != video_id);
        return;
    }
    let mut cache = lock(&STREAM_CACHE);
    cache.retain(|entry| entry.video_id != video_id);
    if cache.len() >= STREAM_CACHE_ENTRIES {
        cache.remove(0);
    }
    cache.push(StreamCacheEntry {
        video_id: video_id.to_owned(),
        stored: Instant::now(),
        result: result.clone(),
    });
}

fn chains(has_cookies: bool) -> &'static [&'static str] {
    if has_cookies {
        CHAINS_WITH_COOKIES
    } else {
        CHAINS_ANONYMOUS
    }
}

/// Builds the full yt-dlp argument list for one attempt.
fn build_args(base: &[&str], options: &YtdlpOptions, slot: usize) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    if let Some(cookies) = &options.cookies_file {
        args.push("--cookies".into());
        args.push(cookies.to_string_lossy().into_owned());
    }
    if slot > 0 {
        if let Some(client) = chains(options.cookies_file.is_some()).get(slot - 1) {
            args.push("--extractor-args".into());
            args.push(format!("youtube:player_client={client}"));
        }
    }
    args.extend(base.iter().map(|arg| (*arg).to_owned()));
    args
}

fn is_bot_check(error: &AppError) -> bool {
    let message = error.to_string().to_lowercase();
    message.contains("not a bot") || message.contains("sign in to confirm")
}

/// YouTube sometimes answers one client with "The page needs to be reloaded"
/// (a stale or throttled session for that client). Another client, or the same
/// one a moment later, normally works, so it must not abort the whole chain.
fn is_reload_needed(error: &AppError) -> bool {
    error
        .to_string()
        .to_lowercase()
        .contains("page needs to be reloaded")
}

/// A client that stalls while fetching YouTube's player/config has not ruled
/// out the video; another client identity may still answer inside the budget.
fn is_timeout(error: &AppError) -> bool {
    let message = error.to_string().to_lowercase();
    message.contains("did not respond in time")
        || message.contains("did not finish")
        || message.contains("timed out")
}

const UNPLAYABLE: &str = "YouTube returned a stream Veyra cannot read";

fn is_unplayable(error: &AppError) -> bool {
    error.to_string().starts_with(UNPLAYABLE)
}

/// True when the first bytes belong to a container the decoder can probe:
/// MP4/M4A (`ftyp`), WebM/Matroska (EBML), Ogg, MP3, FLAC or WAV.
#[cfg(not(test))]
fn is_known_container(head: &[u8]) -> bool {
    head.get(4..8) == Some(b"ftyp".as_slice())
        || head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3])
        || head.starts_with(b"OggS")
        || head.starts_with(b"ID3")
        || head.starts_with(b"fLaC")
        || head.starts_with(b"RIFF")
        || (head.len() > 1 && head[0] == 0xFF && head[1] & 0xE0 == 0xE0)
}

/// Redirects followed while probing a stream URL. googlevideo answers `302` when
/// it hands a request to another cache node; that is a healthy stream, not an
/// unplayable one.
#[cfg(not(test))]
const MAX_STREAM_REDIRECTS: usize = 4;

/// Some YouTube clients hand out a URL that answers `403` for the first couple
/// of seconds (yt-dlp itself "sleeps as required by the site" before it
/// downloads). A probe fired the instant the URL is resolved would write off a
/// perfectly good stream, so a `403` is retried with backoff before it counts.
/// Keep the total wait near two seconds: a permanently forbidden client must
/// not spend six seconds sleeping before the chain tries the next identity.
#[cfg(not(test))]
const FRESH_URL_RETRIES: usize = 3;
#[cfg(not(test))]
const FRESH_URL_RETRY_DELAYS: [Duration; FRESH_URL_RETRIES] = [
    Duration::from_millis(300),
    Duration::from_millis(700),
    Duration::from_millis(1_000),
];

/// Fetches the first bytes of a resolved URL and returns the URL that actually
/// serves them (after any redirect).
///
/// A client whose URL answers 403 or serves something that is not audio (a
/// SABR/UMP stream, an error page) is skipped in favour of the next client
/// instead of failing during playback. Redirects are followed by hand so each
/// hop can be checked with `validate_stream_url` (https only, no credentials).
/// Network trouble here is not held against the URL.
#[cfg(not(test))]
fn verify_stream(
    url: &str,
    headers: &[(String, String)],
    deadline: Instant,
) -> Result<String, AppError> {
    use std::io::Read;

    let mut current = url.to_owned();
    let mut redirects = 0;
    let mut forbidden = 0;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(AppError::network(format!("{UNPLAYABLE} (timed out).")));
        }
        let agent = ureq::Agent::new_with_config(
            ureq::Agent::config_builder()
                .timeout_global(Some(remaining.min(Duration::from_secs(3))))
                .http_status_as_error(false)
                .max_redirects(0)
                .user_agent(concat!("Veyra/", env!("CARGO_PKG_VERSION")))
                .build(),
        );
        let mut request = agent
            .get(&current)
            .header("Range", "bytes=0-15")
            .header("Accept-Encoding", "identity");
        for (name, value) in headers {
            request = request.header(name.as_str(), value.as_str());
        }
        let mut response = request.call().map_err(|error| {
            AppError::network(format!("{UNPLAYABLE} (could not verify stream: {error})."))
        })?;
        let status = response.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let next = response
                .headers()
                .get("location")
                .and_then(|value| value.to_str().ok())
                .and_then(|location| url::Url::parse(&current).ok()?.join(location).ok())
                .map(String::from)
                .filter(|next| crate::audio::source::validate_stream_url(next).is_ok());
            if let Some(next) = next {
                redirects += 1;
                if redirects > MAX_STREAM_REDIRECTS {
                    return Err(AppError::network(format!(
                        "{UNPLAYABLE} (too many redirects)."
                    )));
                }
                current = next;
                continue;
            }
        }
        if status == 403 && forbidden < FRESH_URL_RETRIES {
            let delay = FRESH_URL_RETRY_DELAYS[forbidden];
            forbidden += 1;
            if Instant::now() + delay >= deadline {
                return Err(AppError::network(format!(
                    "{UNPLAYABLE} (HTTP 403, timed out)."
                )));
            }
            tracing::debug!(
                forbidden,
                ?delay,
                "fresh YouTube stream answered 403, retrying"
            );
            std::thread::sleep(delay);
            continue;
        }
        let mut head = Vec::with_capacity(16);
        let _ = response
            .body_mut()
            .as_reader()
            .take(16)
            .read_to_end(&mut head);
        if matches!(status, 200 | 206) && is_known_container(&head) {
            return Ok(current);
        }
        let bytes: Vec<String> = head.iter().map(|byte| format!("{byte:02x}")).collect();
        tracing::warn!(status, head = %bytes.join(" "), "unplayable YouTube stream");
        return Err(AppError::network(format!(
            "{UNPLAYABLE} (HTTP {status}, starts with {}).",
            bytes.join(" ")
        )));
    }
}

#[cfg(test)]
fn verify_stream(
    url: &str,
    _headers: &[(String, String)],
    _deadline: Instant,
) -> Result<String, AppError> {
    Ok(url.to_owned())
}

/// Reads the output of `--print %(url)s --print %(http_headers)j`: the first
/// https line is the stream URL, the first JSON object line its request headers.
fn parse_stream_output(stdout: &str) -> Option<(String, Vec<(String, String)>)> {
    let mut lines = stdout.lines().map(str::trim);
    let url = lines
        .clone()
        .find(|line| line.starts_with("https://"))?
        .to_owned();
    let headers =
        lines
            .find(|line| line.starts_with('{'))
            .and_then(|line| serde_json::from_str::<Value>(line).ok())
            .and_then(|value| {
                value.as_object().map(|map| {
                    crate::providers::stream_headers::sanitize(map.iter().filter_map(
                        |(name, value)| Some((name.clone(), value.as_str()?.to_owned())),
                    ))
                })
            })
            .unwrap_or_default();
    Some((url, headers))
}

fn is_format_unavailable(error: &AppError) -> bool {
    error
        .to_string()
        .to_lowercase()
        .contains("requested format is not available")
}

fn bot_check_help(has_cookies: bool) -> AppError {
    AppError::network(if has_cookies {
        "YouTube still asks for a sign-in check. Your cookies file may have expired: \
         export a fresh cookies.txt from a browser where you are signed in to YouTube, \
         and update yt-dlp in Settings \u{2192} Providers \u{2192} YouTube Music."
    } else {
        "YouTube is asking yt-dlp to confirm you are not a bot. In Settings \u{2192} Providers \
         \u{2192} YouTube Music, choose a cookies.txt exported from a browser where you are \
         signed in to YouTube. Updating yt-dlp there can also help."
    })
}

/// Adds an actionable hint to failures that are not the bot check.
fn explain(error: AppError) -> AppError {
    let message = error.to_string();
    let lower = message.to_lowercase();
    let hint = if lower.contains("javascript runtime")
        || lower.contains("n challenge")
        || lower.contains("nsig")
    {
        " yt-dlp needs a JavaScript runtime such as deno, or a newer release from \
         Settings \u{2192} Providers \u{2192} YouTube Music."
    } else if lower.contains("did not respond in time")
        || lower.contains("did not finish")
        || lower.contains("timed out")
    {
        " YouTube did not answer in time. Check your connection to YouTube and try again; \
         if it keeps happening, update yt-dlp in Settings \u{2192} Providers \u{2192} YouTube Music."
    } else if lower.contains("page needs to be reloaded") {
        " YouTube turned every client away for this video. Try again in a moment, update \
         yt-dlp in Settings \u{2192} Providers \u{2192} YouTube Music, or export a fresh \
         cookies.txt there."
    } else if lower.contains("requested format is not available") {
        " Every YouTube client refused the audio formats. Update yt-dlp in \
         Settings \u{2192} Providers \u{2192} YouTube Music (the bundled copy is used \
         before any system install) and install deno so it can solve YouTube's \
         JavaScript challenge."
    } else {
        return error;
    };
    AppError::network(format!("{message}{hint}"))
}

#[derive(Clone)]
pub struct YtMusicProvider {
    binary: PathBuf,
}

impl YtMusicProvider {
    /// Finds a working `yt-dlp` and checks that it answers `--version`.
    ///
    /// Order: `VEYRA_YTDLP`, then `PATH`, then the common absolute locations
    /// above and `~/.local/bin`. The fallbacks matter because a desktop
    /// launcher often starts the app with a shorter `PATH` than a shell. The
    /// first hit is cached for the session.
    #[cfg(not(target_os = "android"))]
    pub fn detect() -> Option<Self> {
        if let Some(binary) = lock(detected_binary()).clone() {
            return Some(Self { binary });
        }
        let provider = detect_from(candidate_binaries())?;
        *lock(detected_binary()) = Some(provider.binary.clone());
        Some(provider)
    }

    /// Android cannot run yt-dlp; streams come from `android_stream` instead, so
    /// the provider is always available there and the binary path is never used.
    #[cfg(target_os = "android")]
    pub fn detect() -> Option<Self> {
        Some(Self {
            binary: PathBuf::new(),
        })
    }

    #[cfg(all(test, unix))]
    fn with_binary(binary: impl Into<PathBuf>) -> Self {
        Self {
            binary: binary.into(),
        }
    }

    pub fn is_available() -> bool {
        Self::detect().is_some()
    }

    /// Runs `attempt` once per YouTube client identity until one works.
    ///
    /// A bot check or a missing format means *this client* got a poor answer,
    /// so the next client is tried. Anything else (network down, bad id) is
    /// returned straight away. If every client fails, the last real error is
    /// reported rather than a generic sign-in hint.
    fn with_clients<T>(
        &self,
        mut attempt: impl FnMut(&[&str]) -> Result<T, AppError>,
        base: &[&str],
    ) -> Result<T, AppError> {
        self.with_clients_until(CHAIN_BUDGET, |full, _| attempt(full), base)
    }

    /// Runs `attempt` across client slots until `budget` expires, handing each
    /// attempt the absolute deadline so slow work can be cut off instead of
    /// overrunning the chain cap by one whole attempt.
    fn with_clients_until<T>(
        &self,
        budget: Duration,
        mut attempt: impl FnMut(&[&str], Instant) -> Result<T, AppError>,
        base: &[&str],
    ) -> Result<T, AppError> {
        let options = options();
        let has_cookies = options.cookies_file.is_some();
        let slots = chains(has_cookies).len() + 1;
        let first = PREFERRED_SLOT.load(Ordering::Relaxed) % slots;
        let started = Instant::now();
        let deadline = started + budget;
        let mut last_error = None;
        for slot in slot_order(first, slots) {
            if Instant::now() >= deadline {
                tracing::debug!("yt-dlp client chain budget used up");
                break;
            }
            let full = build_args(base, &options, slot);
            let refs: Vec<&str> = full.iter().map(String::as_str).collect();
            match attempt(&refs, deadline) {
                Ok(output) => {
                    PREFERRED_SLOT.store(slot, Ordering::Relaxed);
                    return Ok(output);
                }
                Err(error)
                    if is_bot_check(&error)
                        || is_format_unavailable(&error)
                        || is_unplayable(&error)
                        || is_reload_needed(&error)
                        || is_timeout(&error) =>
                {
                    tracing::debug!(slot, %error, "yt-dlp client rejected, trying the next");
                    last_error = Some(error);
                    if started.elapsed() >= budget {
                        tracing::debug!("yt-dlp client chain budget used up");
                        break;
                    }
                }
                Err(error) => return Err(explain(error)),
            }
        }
        Err(match last_error {
            Some(error) if is_bot_check(&error) => bot_check_help(has_cookies),
            Some(error) => explain(error),
            None => bot_check_help(has_cookies),
        })
    }

    fn run_yt(&self, args: &[&str], timeout: Duration) -> Result<String, AppError> {
        self.with_clients(|full| run(&self.binary, full, timeout), args)
    }

    /// Streaming twin of `run_yt` for downloads.
    #[cfg(not(target_os = "android"))]
    fn run_streaming_yt(
        &self,
        args: &[&str],
        timeout: Duration,
        mut on_line: impl FnMut(&str),
    ) -> Result<Vec<String>, AppError> {
        self.with_clients(
            |full| run_streaming(&self.binary, full, timeout, &mut on_line),
            args,
        )
    }

    /// Searches YouTube Music's "Songs" section and returns the fast pass.
    ///
    /// yt-dlp's flat music search exposes only ids and titles, so this call is
    /// cheap (~2 s) and the UI can render rows immediately. `enrich_tracks`
    /// fills in artist and duration with one batched request afterwards.
    pub fn search_tracks(&self, text: &str, limit: u32) -> Result<Vec<ProviderTrack>, AppError> {
        let limit = limit.clamp(1, 25);
        let end = limit.to_string();
        let stdout = self.run_yt(
            &[
                "--flat-playlist",
                "--dump-json",
                "--no-warnings",
                "--ignore-errors",
                "--playlist-end",
                &end,
                &search_url(text),
            ],
            SEARCH_TIMEOUT,
        )?;

        let mut seen = HashSet::new();
        Ok(stdout
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter_map(parse_entry)
            .filter(|track| seen.insert(track.id.clone()))
            .take(limit as usize)
            .collect())
    }

    /// Fills artist and duration for tracks returned by `search_tracks`.
    ///
    /// A single `watch_videos` request covers every id. Entries the batch omits
    /// keep their fast-pass title, so a partial response never drops a row.
    pub fn enrich_tracks(&self, tracks: &[ProviderTrack]) -> Vec<ProviderTrack> {
        if tracks.is_empty() {
            return Vec::new();
        }
        // Rows from the direct search already carry artist and duration.
        if tracks
            .iter()
            .all(|track| track.duration_ms > 0 && track.artist != "YouTube")
        {
            return tracks.to_vec();
        }
        let ids: Vec<&str> = tracks.iter().map(|track| track.id.as_str()).collect();
        let metadata = self.fetch_metadata(&ids);
        tracks
            .iter()
            .map(|track| {
                metadata
                    .get(&track.id)
                    .map(|value| merge_metadata(track, value))
                    .unwrap_or_else(|| track.clone())
            })
            .collect()
    }

    /// Downloads a track as an m4a file into `directory`.
    ///
    /// Progress is reported as a percentage parsed from yt-dlp's own output.
    /// The final path is returned so the caller can import it into the library.
    pub fn download(
        &self,
        video_id: &str,
        directory: &Path,
        mut on_progress: impl FnMut(u8),
    ) -> Result<PathBuf, AppError> {
        #[cfg(target_os = "android")]
        {
            // No ffmpeg in the APK, so yt-dlp's download post-processing cannot
            // work. Save the native resolver's stream directly.
            let _ = self;
            let path = crate::providers::android_stream::download_audio(video_id, directory)?;
            on_progress(100);
            Ok(path)
        }
        #[cfg(not(target_os = "android"))]
        {
            self.download_with(
                video_id,
                directory,
                &mut on_progress,
                None,
                DownloadMode::ConvertToM4a,
            )
        }
    }

    /// Downloads one track for the background top-ten cache.
    ///
    /// Android uses the native resolver because the embedded Python runtime has
    /// no ffmpeg. Desktop writes the original audio container straight from
    /// yt-dlp without extract-audio or embedding post-processors, so the cache
    /// also works without ffmpeg; it runs at a reduced rate so cache work cannot
    /// monopolise the connection a listener is streaming from.
    pub fn download_cache_audio(
        &self,
        video_id: &str,
        directory: &Path,
    ) -> Result<PathBuf, AppError> {
        #[cfg(target_os = "android")]
        {
            let _ = self;
            crate::providers::android_stream::download_audio(video_id, directory)
        }
        #[cfg(not(target_os = "android"))]
        {
            self.download_with(
                video_id,
                directory,
                &mut |_| {},
                Some(CACHE_DOWNLOAD_RATE),
                DownloadMode::Direct,
            )
        }
    }

    #[cfg(not(target_os = "android"))]
    fn download_with(
        &self,
        video_id: &str,
        directory: &Path,
        on_progress: &mut impl FnMut(u8),
        limit_rate: Option<&str>,
        mode: DownloadMode,
    ) -> Result<PathBuf, AppError> {
        if !valid_video_id(video_id) {
            return Err(AppError::invalid_input("Invalid YouTube video id"));
        }
        if mode == DownloadMode::ConvertToM4a {
            ensure_ffmpeg(&self.binary)?;
        }
        std::fs::create_dir_all(directory)?;
        let dir = directory.to_string_lossy().to_string();
        let watch = format!("https://www.youtube.com/watch?v={video_id}");
        let mut args = vec!["-f", AUDIO_FORMAT];
        if mode == DownloadMode::ConvertToM4a {
            args.extend([
                "--extract-audio",
                "--audio-format",
                "m4a",
                "--audio-quality",
                "0",
                "--embed-metadata",
                "--embed-thumbnail",
                "--convert-thumbnails",
                "jpg",
            ]);
        }
        args.extend(["--newline", "--progress", "--no-playlist", "--no-warnings"]);
        if let Some(rate) = limit_rate {
            args.extend(["--limit-rate", rate]);
        }
        args.extend([
            "-P",
            &dir,
            "-o",
            "%(title)s [%(id)s].%(ext)s",
            "--print",
            "after_move:filepath",
            &watch,
        ]);
        let lines = self.run_streaming_yt(&args, DOWNLOAD_TIMEOUT, |line| {
            if let Some(percent) = parse_percent(line) {
                on_progress(percent);
            }
        })?;

        let printed = lines.iter().rev().find_map(|line| {
            let candidate = PathBuf::from(line.trim());
            (candidate.is_absolute() && candidate.is_file()).then_some(candidate)
        });
        printed
            .or_else(|| find_download(directory, video_id))
            .ok_or_else(|| AppError::internal("yt-dlp finished but no audio file was found."))
    }

    /// Fetches title/artist/duration for a batch of ids in one flat request.
    /// Best effort: an empty map just leaves the search titles in place.
    fn fetch_metadata(&self, ids: &[&str]) -> std::collections::HashMap<String, Value> {
        if ids.is_empty() {
            return std::collections::HashMap::new();
        }
        let url = format!(
            "https://www.youtube.com/watch_videos?video_ids={}",
            ids.join(",")
        );
        let Ok(stdout) = self.run_yt(
            &[
                "--flat-playlist",
                "--dump-json",
                "--no-warnings",
                "--ignore-errors",
                &url,
            ],
            SEARCH_TIMEOUT,
        ) else {
            return std::collections::HashMap::new();
        };
        stdout
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter_map(|value| {
                let id = value.get("id")?.as_str()?.to_owned();
                Some((id, value))
            })
            .collect()
    }

    /// Resolves a direct, seekable audio URL. YouTube URLs expire, so a fresh
    /// one can be requested with `stream_url_fresh` when the CDN answers
    /// 403/410.
    ///
    /// A URL resolved by a recent prefetch or play is returned immediately;
    /// concurrent callers for the same id share one `yt-dlp` run.
    pub fn stream_url(&self, video_id: &str) -> Result<String, AppError> {
        if !valid_video_id(video_id) {
            return Err(AppError::invalid_input("Invalid YouTube video id"));
        }
        if let Some(result) = cached_stream(video_id) {
            return result.map_err(AppError::network);
        }
        self.resolve_shared(video_id)
    }

    /// Resolves without reusing a cached URL. Used by the player's 403/410
    /// refresh hook, where the cached URL is the one that just expired. A
    /// recent resolution failure is still reused so one failed refresh does
    /// not trigger another full client/external retry chain on the next seek.
    pub fn stream_url_fresh(&self, video_id: &str) -> Result<String, AppError> {
        if !valid_video_id(video_id) {
            return Err(AppError::invalid_input("Invalid YouTube video id"));
        }
        if let Some(Err(error)) = cached_stream(video_id) {
            return Err(AppError::network(error));
        }
        self.resolve_shared(video_id)
    }

    /// Resolves a stream that prefers Opus, bypassing the cached URL. The
    /// player calls this once when the AAC stream from `stream_url` failed to
    /// decode, then plays the result. The new URL replaces the cached one so a
    /// replay does not hit the same bad stream again.
    pub fn stream_url_opus(&self, video_id: &str) -> Result<String, AppError> {
        if !valid_video_id(video_id) {
            return Err(AppError::invalid_input("Invalid YouTube video id"));
        }
        if let Some(Err(error)) = cached_stream(video_id) {
            return Err(AppError::network(error));
        }
        let result = self.resolve_stream_url_with(video_id, true);
        store_stream(
            video_id,
            &result.as_ref().map(Clone::clone).map_err(|e| e.to_string()),
        );
        result
    }

    /// Resolves at most once per video id at a time. Followers wait for the
    /// leader's result instead of spawning a second multi-second `yt-dlp` run.
    fn resolve_shared(&self, video_id: &str) -> Result<String, AppError> {
        let (slot, leader) = {
            let mut pending = lock(inflight());
            match pending.get(video_id) {
                Some(slot) => (Arc::clone(slot), false),
                None => {
                    let slot = Arc::new(InflightStream {
                        result: Mutex::new(None),
                        ready: Condvar::new(),
                    });
                    pending.insert(video_id.to_owned(), Arc::clone(&slot));
                    (slot, true)
                }
            }
        };

        if leader {
            let guard = ResolveLeader {
                video_id: video_id.to_owned(),
                slot: Arc::clone(&slot),
            };
            let result = self
                .resolve_stream_url(video_id)
                .map_err(|error| error.to_string());
            store_stream(video_id, &result);
            *lock(&slot.result) = Some(result.clone());
            drop(guard);
            return result.map_err(AppError::network);
        }

        let deadline = Instant::now() + STREAM_RESOLVE_BUDGET + Duration::from_secs(3);
        let mut state = lock(&slot.result);
        loop {
            if let Some(result) = state.as_ref() {
                return result.clone().map_err(AppError::network);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(AppError::network("yt-dlp did not respond in time."));
            }
            let (next, timeout) = slot
                .ready
                .wait_timeout(state, remaining)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state = next;
            if timeout.timed_out() && state.is_none() {
                return Err(AppError::network("yt-dlp did not respond in time."));
            }
        }
    }

    fn resolve_stream_url(&self, video_id: &str) -> Result<String, AppError> {
        self.resolve_stream_url_with(video_id, false)
    }

    fn resolve_stream_url_with(
        &self,
        video_id: &str,
        opus_first: bool,
    ) -> Result<String, AppError> {
        // Android: the native InnerTube resolver answers in one request, while
        // the embedded yt-dlp needs a serialized Python run (several seconds,
        // and up to the client-chain budget when YouTube refuses a client).
        // Try the fast native path first and keep yt-dlp as the fallback.
        #[cfg(target_os = "android")]
        {
            let preference = if opus_first {
                super::android_stream::Preference::OpusFirst
            } else {
                super::android_stream::Preference::AacFirst
            };
            match super::android_stream::resolve_with(video_id, preference) {
                Ok(url) => Ok(url),
                Err(native_error) => {
                    tracing::debug!(%native_error, "native resolver failed; trying yt-dlp");
                    self.resolve_stream_url_ytdlp(video_id, opus_first)
                        .map_err(|ytdlp_error| {
                            if matches!(ytdlp_error, AppError::Unsupported(_)) {
                                native_error
                            } else {
                                ytdlp_error
                            }
                        })
                }
            }
        }
        // Desktop: the same InnerTube request resolves in well under a second
        // on a healthy route. Try it before spawning yt-dlp (which on Windows
        // can pay a long Defender cold-start for yt-dlp and Deno), and keep
        // yt-dlp as the fallback for cookies, bot checks and format retries.
        #[cfg(all(not(target_os = "android"), not(test)))]
        {
            let preference = if opus_first {
                super::android_stream::Preference::OpusFirst
            } else {
                super::android_stream::Preference::AacFirst
            };
            match super::android_stream::resolve_fast(video_id, preference) {
                Ok(url) => return Ok(url),
                Err(native_error) => {
                    tracing::debug!(%native_error, "native resolver failed; trying yt-dlp");
                }
            }
            self.resolve_stream_url_ytdlp(video_id, opus_first)
        }
        // Unit tests exercise the client chain with fake yt-dlp scripts; keep
        // them on that deterministic path instead of making live requests.
        #[cfg(all(not(target_os = "android"), test))]
        {
            self.resolve_stream_url_ytdlp(video_id, opus_first)
        }
    }

    fn resolve_stream_url_ytdlp(
        &self,
        video_id: &str,
        opus_first: bool,
    ) -> Result<String, AppError> {
        let watch = format!("https://www.youtube.com/watch?v={video_id}");
        // `--print` instead of `-g`: the headers yt-dlp reports next to the URL
        // (the client's User-Agent above all) decide whether the CDN answers 403.
        let format = if opus_first {
            AUDIO_FORMAT_OPUS
        } else {
            AUDIO_FORMAT
        };
        let args = [
            "-f",
            format,
            "--print",
            "%(url)s",
            "--print",
            "%(http_headers)j",
            "--no-warnings",
            "--no-playlist",
            // Bound a single stalled YouTube request so the process can fail
            // into the next client identity while the overall budget remains.
            "--socket-timeout",
            YTDLP_SOCKET_TIMEOUT,
            // yt-dlp retries "page needs to be reloaded" itself (seconds per
            // client). The client chain already moves on to a different
            // identity, which is the better retry.
            "--extractor-retries",
            "1",
            &watch,
        ];
        self.with_clients_until(
            STREAM_RESOLVE_BUDGET,
            |full, deadline| {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return Err(AppError::network(format!("{UNPLAYABLE} (timed out).")));
                }
                let client_deadline = deadline.min(Instant::now() + STREAM_CLIENT_TIMEOUT);
                let remaining = client_deadline.saturating_duration_since(Instant::now());
                let stdout = run(&self.binary, full, remaining.min(STREAM_TIMEOUT))?;
                let (candidate, headers) = parse_stream_output(&stdout).ok_or_else(|| {
                    AppError::unavailable("YouTube did not return an audio stream.")
                })?;
                crate::audio::source::validate_stream_url(&candidate)?;
                // The probe may have followed a redirect; hand the player the
                // URL that really serves the audio, with the headers it needs.
                let playable = verify_stream(&candidate, &headers, deadline)?;
                crate::providers::stream_headers::register(&playable, headers);
                Ok(playable)
            },
            &args,
        )
    }

    /// Starts resolving a stream in the background so the next click on that
    /// row can play immediately. Entries are cached for `STREAM_CACHE_TTL`;
    /// failures are cached briefly so the user sees the reason without paying
    /// for the retry chain twice.
    pub fn prefetch_stream(&self, video_id: &str) {
        if !valid_video_id(video_id) || cached_stream(video_id).is_some() {
            return;
        }
        if lock(inflight()).contains_key(video_id) {
            return;
        }
        if !try_acquire_prefetch_slot() {
            return;
        }
        let provider = self.clone();
        let id = video_id.to_owned();
        let spawned = thread::Builder::new()
            .name("yt-dlp-prefetch".into())
            .spawn(move || {
                let _slot = PrefetchSlot;
                let _ = provider.stream_url(&id);
            });
        if spawned.is_err() {
            PREFETCH_RUNNING.fetch_sub(1, Ordering::SeqCst);
        }
    }

    /// Warms the first row of each discover shelf. Clicking a shelf's first
    /// track is the common action, and resolving it ahead of time removes the
    /// `yt-dlp` wait from that click.
    pub fn prefetch_shelves(shelves: &[ProviderShelf]) {
        let Some(provider) = Self::detect() else {
            return;
        };
        let mut warmed = 0;
        for shelf in shelves {
            let Some(track) = shelf.tracks.first() else {
                continue;
            };
            if warmed >= PREFETCH_SHELF_ROWS {
                break;
            }
            provider.prefetch_stream(&track.id);
            warmed += 1;
        }
    }
}

impl MusicProvider for YtMusicProvider {
    fn id(&self) -> ProviderId {
        ProviderId::YtMusic
    }

    fn name(&self) -> &'static str {
        "YouTube Music"
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            search_tracks: true,
            search_albums: true,
            search_artists: true,
            artwork: true,
            stream_audio: true,
            licensing_info: false,
            attribution_required: false,
            remote_control: false,
        }
    }

    /// Songs, artists and albums come from YouTube Music directly (one request
    /// each, complete metadata). The three sections are independent, so they
    /// run at the same time instead of waiting on each other. Songs fall back
    /// to yt-dlp's flat search when the direct request fails; artists and
    /// albums are best effort when songs were also requested.
    fn search(&self, query: &SearchQuery) -> Result<SearchResults, AppError> {
        let key = search_cache_key(&query.text, query.limit, query.kinds);
        if let Some(results) = cached_search(&key) {
            return Ok(results);
        }
        let results = self.run_search(query)?;
        store_search(key, &results);
        // Warm the rows a listener is most likely to click. This is best
        // effort and never delays the response.
        for track in results.tracks.iter().take(PREFETCH_SEARCH_ROWS) {
            self.prefetch_stream(&track.id);
        }
        Ok(results)
    }
}

impl YtMusicProvider {
    fn run_search(&self, query: &SearchQuery) -> Result<SearchResults, AppError> {
        let client = InnerTube::new();
        let limit = query.limit as usize;
        let kinds = query.kinds;
        let text = query.text.as_str();
        // A long phrase is probably a lyric line. YouTube Music matches lyric
        // text when the query says "lyrics", so run that variant alongside.
        let lyric_text = looks_like_lyrics(text).then(|| format!("{text} lyrics"));
        let (tracks, lyric_tracks, artists, albums) = thread::scope(|scope| {
            let tracks = kinds
                .tracks
                .then(|| scope.spawn(|| client.search_tracks(text, limit)));
            let lyric_tracks = lyric_text
                .as_deref()
                .filter(|_| kinds.tracks)
                .map(|phrase| scope.spawn(|| client.search_tracks(phrase, limit)));
            let artists = kinds
                .artists
                .then(|| scope.spawn(|| client.search_artists(text, limit)));
            let albums = kinds
                .albums
                .then(|| scope.spawn(|| client.search_albums(text, limit)));
            (
                tracks.map(join_search),
                lyric_tracks.map(join_search),
                artists.map(join_search),
                albums.map(join_search),
            )
        });

        let mut results = SearchResults::default();
        if let Some(tracks) = tracks {
            results.tracks = match tracks {
                // An empty answer is an answer: the yt-dlp fallback below is a
                // multi-second spawn that would return the same nothing.
                Ok(tracks) => tracks,
                Err(error) => match lyric_tracks {
                    Some(Ok(ref lyrics)) if !lyrics.is_empty() => Vec::new(),
                    _ => self.search_tracks(text, query.limit).map_err(|_| error)?,
                },
            };
            if let Some(Ok(lyrics)) = lyric_tracks {
                results.tracks = merge_unique(std::mem::take(&mut results.tracks), lyrics, limit);
            }
        }
        if let Some(artists) = artists {
            match artists {
                Ok(artists) => results.artists = artists,
                Err(error) if !kinds.tracks => return Err(error),
                Err(_) => tracing::debug!("artist search failed; keeping song results"),
            }
        }
        if let Some(albums) = albums {
            match albums {
                Ok(albums) => results.albums = albums,
                Err(error) if !kinds.tracks && !kinds.artists => return Err(error),
                Err(_) => tracing::debug!("album search failed; keeping other results"),
            }
        }
        Ok(results)
    }
}

/// Four or more words that are not an obvious "artist - title" pair.
fn looks_like_lyrics(text: &str) -> bool {
    text.split_whitespace().count() >= 4
}

/// `first` keeps its order; rows from `second` that it lacks follow, up to `limit`.
fn merge_unique(
    mut first: Vec<ProviderTrack>,
    second: Vec<ProviderTrack>,
    limit: usize,
) -> Vec<ProviderTrack> {
    let mut seen: HashSet<String> = first.iter().map(|track| track.id.clone()).collect();
    first.extend(
        second
            .into_iter()
            .filter(|track| seen.insert(track.id.clone())),
    );
    first.truncate(limit);
    first
}

fn join_search<T>(
    handle: thread::ScopedJoinHandle<'_, Result<T, AppError>>,
) -> Result<T, AppError> {
    handle
        .join()
        .unwrap_or_else(|_| Err(AppError::internal("A YouTube Music request failed")))
}

/// Builds the music-filtered YouTube Music search URL used by `search_tracks`.
///
/// The Songs filter only works on `music.youtube.com`; `youtube.com/results`
/// accepts the parameter but ignores it and returns general videos.
fn search_url(text: &str) -> String {
    let encoded: String = url::form_urlencoded::byte_serialize(text.trim().as_bytes()).collect();
    format!("https://music.youtube.com/search?q={encoded}&sp={MUSIC_FILTER}")
}

/// YouTube auto-generates "Artist - Topic" channels for label uploads.
fn clean_artist(value: &str) -> String {
    let value = value.trim();
    value
        .strip_suffix(" - Topic")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(value)
        .to_owned()
}

fn parse_entry(value: Value) -> Option<ProviderTrack> {
    let id = value.get("id")?.as_str()?.trim().to_owned();
    if !valid_video_id(&id) {
        return None;
    }
    let title = value.get("title")?.as_str()?.trim().to_owned();
    if title.is_empty() {
        return None;
    }
    let artist = value
        .get("uploader")
        .or_else(|| value.get("channel"))
        .or_else(|| value.get("artist"))
        .and_then(Value::as_str)
        .map(clean_artist)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "YouTube".into());
    let duration_ms = value
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|seconds| *seconds > 0.0)
        .map(|seconds| (seconds * 1_000.0) as u64)
        .unwrap_or(0);
    Some(ProviderTrack {
        provider: ProviderId::YtMusic,
        id: id.clone(),
        title,
        artist,
        album: None,
        duration_ms,
        artwork_url: Some(format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg")),
        stream_url: None,
        external_url: Some(format!("https://www.youtube.com/watch?v={id}")),
        license: None,
    })
}

/// Copies the fields the batch lookup actually returned over the fast row.
///
/// The batch entry is a flat playlist item, so a missing key means "unknown",
/// not "empty"; only non-empty values replace what the search already had.
fn merge_metadata(track: &ProviderTrack, value: &Value) -> ProviderTrack {
    let mut merged = track.clone();
    if let Some(title) = value
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| !title.is_empty())
    {
        merged.title = title.to_owned();
    }
    if let Some(artist) = value
        .get("uploader")
        .or_else(|| value.get("channel"))
        .or_else(|| value.get("artist"))
        .and_then(Value::as_str)
        .map(clean_artist)
        .filter(|artist| !artist.is_empty())
    {
        merged.artist = artist;
    }
    if let Some(seconds) = value
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|seconds| *seconds > 0.0)
    {
        merged.duration_ms = (seconds * 1_000.0) as u64;
    }
    merged
}

/// Parses yt-dlp's `[download]  42.3% of …` progress line.
#[cfg(any(not(target_os = "android"), test))]
fn parse_percent(line: &str) -> Option<u8> {
    let rest = line.strip_prefix("[download]")?.trim_start();
    let end = rest.find('%')?;
    rest[..end]
        .trim()
        .parse::<f64>()
        .ok()
        .map(|value| value.clamp(0.0, 100.0) as u8)
}

/// Which post-processing a desktop download requests from yt-dlp.
#[cfg(not(target_os = "android"))]
#[derive(Clone, Copy, PartialEq, Eq)]
enum DownloadMode {
    /// Convert to a tagged m4a and embed artwork (needs ffmpeg).
    ConvertToM4a,
    /// Save the original audio container untouched (no ffmpeg needed).
    Direct,
}

/// Audio extensions yt-dlp can write without an ffmpeg post-processor.
#[cfg(any(not(target_os = "android"), test))]
const DOWNLOAD_AUDIO_EXTENSIONS: &[&str] = &[
    "m4a", "mp4", "webm", "mp3", "ogg", "opus", "mka", "aac", "flac", "wav",
];

/// Finds a completed download by its `[video_id]` suffix.
#[cfg(not(target_os = "android"))]
fn find_download(directory: &Path, video_id: &str) -> Option<PathBuf> {
    let suffix = format!("[{video_id}]");
    std::fs::read_dir(directory)
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.contains(&suffix))
                && path
                    .extension()
                    .and_then(|extension| extension.to_str())
                    .is_some_and(|extension| {
                        DOWNLOAD_AUDIO_EXTENSIONS
                            .iter()
                            .any(|known| extension.eq_ignore_ascii_case(known))
                    })
        })
}

#[cfg(windows)]
const INSTALL_HINT: &str =
    "Veyra's bundled yt-dlp could not be run. Reinstall Veyra, or install it with \
     `winget install yt-dlp.yt-dlp` and set VEYRA_YTDLP to its full path";
#[cfg(all(not(windows), not(target_os = "android")))]
const INSTALL_HINT: &str =
    "Veyra's bundled yt-dlp could not be run. Reinstall Veyra, or install it with \
     `sudo apt install yt-dlp` or `pipx install yt-dlp` and set VEYRA_YTDLP to its full path";

/// Binaries to probe, in order, with duplicates removed later.
#[cfg(any(not(target_os = "android"), test))]
fn candidate_binaries() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(custom) = std::env::var_os("VEYRA_YTDLP") {
        candidates.push(PathBuf::from(custom));
    }
    // A copy installed by the in-app updater wins over the bundled sidecar, so
    // an explicit update takes effect even though the app bundle is read-only.
    if let Some(updated) = managed_ytdlp_path() {
        candidates.push(updated);
    }
    // The copy shipped inside the DEB/AppImage/installer (configured as a Tauri sidecar).
    // Its own name avoids clashing with a distro `yt-dlp` package in /usr/bin.
    if let Some(bundled) = bundled_ytdlp_path() {
        candidates.push(bundled);
    }
    // During `tauri dev`, the downloaded sidecar lives in the source tree rather
    // than beside the debug executable. Release builds must never search the
    // build machine's source tree.
    #[cfg(debug_assertions)]
    {
        let dev_sidecar = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!(
                "veyra-yt-dlp-{}{}",
                env!("VEYRA_TARGET_TRIPLE"),
                std::env::consts::EXE_SUFFIX
            ));
        candidates.push(dev_sidecar);
    }

    // A bare name keeps normal `PATH` lookup (and `PATHEXT` on Windows).
    candidates.push(PathBuf::from("yt-dlp"));
    candidates.extend(FALLBACK_BINARIES.iter().map(PathBuf::from));
    if let Some(home) = std::env::var_os("HOME") {
        let home = PathBuf::from(home);
        candidates.push(home.join(".local/bin/yt-dlp"));
        candidates.push(home.join("bin/yt-dlp"));
    }
    #[cfg(windows)]
    {
        // winget, Scoop and Chocolatey shims, plus a portable yt-dlp.exe beside Veyra.exe.
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join(r"Microsoft\WinGet\Links\yt-dlp.exe"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            candidates.push(PathBuf::from(profile).join(r"scoop\shims\yt-dlp.exe"));
        }
        if let Some(data) = std::env::var_os("ProgramData") {
            candidates.push(PathBuf::from(data).join(r"chocolatey\bin\yt-dlp.exe"));
        }
        if let Some(dir) = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
        {
            candidates.push(dir.join("yt-dlp.exe"));
        }
    }
    candidates
}

/// Path of the yt-dlp executable shipped beside Veyra by the installer.
#[cfg(any(not(target_os = "android"), test))]
fn bundled_ytdlp_path() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .map(|dir| dir.join(format!("veyra-yt-dlp{}", std::env::consts::EXE_SUFFIX)))
}

/// Directory where the in-app updater stores a user-installed yt-dlp copy.
/// It lives in the user's data directory, not the read-only app bundle, and is
/// searched before the bundled sidecar.
#[cfg(any(not(target_os = "android"), test))]
fn managed_ytdlp_dir() -> Option<PathBuf> {
    directories::ProjectDirs::from("io.github", "prince-sahani", "veyra")
        .map(|dirs| dirs.data_dir().join("yt-dlp"))
}

#[cfg(any(not(target_os = "android"), test))]
fn managed_ytdlp_path() -> Option<PathBuf> {
    managed_ytdlp_dir().map(|dir| dir.join(format!("veyra-yt-dlp{}", std::env::consts::EXE_SUFFIX)))
}

#[cfg(not(target_os = "android"))]
const YTDLP_RELEASES_API: &str = "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest";
#[cfg(not(target_os = "android"))]
const YTDLP_DOWNLOAD_BASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/download";
#[cfg(any(not(target_os = "android"), test))]
const MAX_YTDLP_BYTES: u64 = 128 * 1024 * 1024;

/// Asset published by yt-dlp for the running platform.
#[cfg(any(not(target_os = "android"), test))]
fn updater_asset_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "yt-dlp_macos"
    } else if cfg!(target_os = "linux") {
        if cfg!(target_arch = "aarch64") {
            "yt-dlp_linux_aarch64"
        } else {
            "yt-dlp_linux"
        }
    } else {
        "yt-dlp"
    }
}

/// Extracts the lowercase SHA-256 for `asset` from yt-dlp's `SHA2-256SUMS`.
#[cfg(any(not(target_os = "android"), test))]
fn checksum_for(checksums: &str, asset: &str) -> Option<String> {
    checksums.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let expected = parts.next()?;
        let name = parts.next()?.trim_start_matches('*');
        (name == asset && expected.len() == 64 && expected.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| expected.to_ascii_lowercase())
    })
}

#[cfg(any(not(target_os = "android"), test))]
fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(bytes))
}

/// Checks downloaded bytes against the published checksum list before they
/// are ever written into the executable location.
#[cfg(any(not(target_os = "android"), test))]
fn verify_updater_download(bytes: &[u8], checksums: &str, asset: &str) -> Result<String, AppError> {
    let expected = checksum_for(checksums, asset).ok_or_else(|| {
        AppError::network(format!(
            "The yt-dlp release did not publish a SHA-256 checksum for {asset}."
        ))
    })?;
    let actual = sha256_hex(bytes);
    if actual != expected {
        return Err(AppError::network(format!(
            "yt-dlp download failed its SHA-256 checksum (expected {expected}, got {actual})."
        )));
    }
    Ok(actual)
}

#[cfg(not(target_os = "android"))]
fn fetch_github(url: &str, timeout: Duration, limit: u64) -> Result<Vec<u8>, AppError> {
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .timeout_global(Some(timeout))
            .http_status_as_error(false)
            .user_agent(concat!("Veyra/", env!("CARGO_PKG_VERSION")))
            .build(),
    );
    let mut response = agent
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .call()
        .map_err(|error| AppError::network(format!("Could not reach GitHub: {error}")))?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(AppError::network(format!(
            "GitHub answered HTTP {status} while fetching {url}."
        )));
    }
    let mut body = Vec::new();
    response
        .body_mut()
        .with_config()
        .limit(limit)
        .reader()
        .read_to_end(&mut body)
        .map_err(|error| AppError::network(format!("yt-dlp download failed: {error}")))?;
    Ok(body)
}

/// Downloads the latest official yt-dlp release, verifies its SHA-256 against
/// the release's `SHA2-256SUMS`, and stores it in the user data directory.
///
/// The updated copy is searched before the bundled sidecar, so this works even
/// when Veyra is installed in a read-only app bundle.
#[cfg(not(target_os = "android"))]
pub fn update_ytdlp() -> Result<String, AppError> {
    let release_bytes = fetch_github(YTDLP_RELEASES_API, Duration::from_secs(25), 2 * 1024 * 1024)?;
    let release: Value = serde_json::from_slice(&release_bytes).map_err(|error| {
        AppError::network(format!("GitHub returned unreadable release data: {error}"))
    })?;
    let tag = release
        .get("tag_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|tag| {
            !tag.is_empty()
                && tag.len() <= 40
                && tag
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || byte == b'.')
        })
        .ok_or_else(|| AppError::network("GitHub did not report a yt-dlp release version."))?
        .to_owned();
    let asset = updater_asset_name();
    let base = format!("{YTDLP_DOWNLOAD_BASE}/{tag}");
    let checksums = String::from_utf8_lossy(&fetch_github(
        &format!("{base}/SHA2-256SUMS"),
        Duration::from_secs(25),
        2 * 1024 * 1024,
    )?)
    .into_owned();
    // Fail before transferring the large binary if the release has no entry.
    checksum_for(&checksums, asset).ok_or_else(|| {
        AppError::network(format!(
            "The yt-dlp release did not publish a SHA-256 checksum for {asset}."
        ))
    })?;
    let bytes = fetch_github(
        &format!("{base}/{asset}"),
        Duration::from_secs(240),
        MAX_YTDLP_BYTES,
    )?;
    verify_updater_download(&bytes, &checksums, asset)?;

    let dir = managed_ytdlp_dir()
        .ok_or_else(|| AppError::internal("Could not resolve the application data directory."))?;
    std::fs::create_dir_all(&dir)?;
    let destination = dir.join(format!("veyra-yt-dlp{}", std::env::consts::EXE_SUFFIX));
    let temporary = dir.join(format!("veyra-yt-dlp.tmp{}", std::env::consts::EXE_SUFFIX));
    std::fs::write(&temporary, &bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o755))?;
    }
    if std::fs::rename(&temporary, &destination).is_err() {
        // Windows refuses to rename over an existing executable.
        let _ = std::fs::remove_file(&destination);
        std::fs::rename(&temporary, &destination)?;
    }
    *lock(detected_binary()) = None;
    if detect_from(candidate_binaries()).is_none_or(|provider| provider.binary != destination) {
        return Err(AppError::internal(
            "The updated yt-dlp was saved but could not be started.",
        ));
    }
    PREFERRED_SLOT.store(DEFAULT_SLOT, Ordering::Relaxed);
    lock(&STREAM_CACHE).clear();
    Ok(tag)
}

/// Returns the first candidate that answers `--version`.
///
/// The bundled sidecar is trusted by existence: the installer placed it there.
/// Probing it with `--version` on Windows can spend 8-20 seconds waiting for
/// Defender to scan the executable before the first click even starts, and a
/// timeout here used to make playback fail as "yt-dlp unavailable". The actual
/// resolution command still reports any real launch error.
#[cfg(any(not(target_os = "android"), test))]
fn detect_from(candidates: impl IntoIterator<Item = PathBuf>) -> Option<YtMusicProvider> {
    let bundled = bundled_ytdlp_path();
    let mut seen = HashSet::new();
    for binary in candidates {
        if !seen.insert(binary.clone()) {
            continue;
        }
        if bundled.as_ref() == Some(&binary) && binary.is_file() {
            tracing::debug!(path = %binary.display(), "using bundled yt-dlp sidecar");
            return Some(YtMusicProvider { binary });
        }
        if run(&binary, &["--version"], DETECT_TIMEOUT).is_ok() {
            tracing::debug!(path = %binary.display(), "detected yt-dlp");
            return Some(YtMusicProvider { binary });
        }
    }
    None
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// Prepends the sidecar's directory to `PATH` so yt-dlp and the tools it
/// launches (such as ffmpeg) resolve programs shipped beside the app before
/// system-wide installs. macOS apps launched from Finder inherit a minimal
/// launchd `PATH`, so add the usual Homebrew and MacPorts locations there too.
#[cfg(not(target_os = "android"))]
fn with_sidecar_path(command: &mut Command, binary: &Path) {
    let mut paths = Vec::new();
    if let Some(binary_dir) = binary.parent() {
        paths.push(binary_dir.to_path_buf());
    }
    if let Some(existing_path) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&existing_path));
    }
    #[cfg(target_os = "macos")]
    for directory in ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"] {
        let directory = PathBuf::from(directory);
        if directory.is_dir() && !paths.contains(&directory) {
            paths.push(directory);
        }
    }
    if let Ok(updated_path) = std::env::join_paths(paths) {
        command.env("PATH", updated_path);
    }
}

/// Hidden-console flag for helper processes Windows would otherwise flash.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Desktop downloads run yt-dlp's ffmpeg post-processors (m4a conversion,
/// metadata and thumbnail embedding). ffmpeg is not bundled, so check for it up
/// front and fail with an actionable message instead of a cryptic yt-dlp error.
#[cfg(all(not(target_os = "android"), not(test)))]
const FFMPEG_HINT: &str = "Downloading YouTube Music tracks needs ffmpeg on your PATH. \
    Install it (for example `sudo apt install ffmpeg` on Debian/Ubuntu, \
    `brew install ffmpeg` on macOS, or `winget install Gyan.FFmpeg` on Windows), \
    then try again. Streaming and search do not need ffmpeg.";

#[cfg(not(target_os = "android"))]
fn ensure_ffmpeg(binary: &Path) -> Result<(), AppError> {
    #[cfg(test)]
    {
        let _ = binary;
        Ok(())
    }
    #[cfg(not(test))]
    {
        if ffmpeg_available(binary) {
            Ok(())
        } else {
            Err(AppError::unsupported(FFMPEG_HINT))
        }
    }
}

// The test target skips `ensure_ffmpeg`'s probe. It is still exercised by the
// Unix test module; on Windows test builds the function is intentionally unused.
#[cfg(all(not(target_os = "android"), any(not(test), unix)))]
fn ffmpeg_available(binary: &Path) -> bool {
    let mut command = Command::new("ffmpeg");
    command
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    with_sidecar_path(&mut command, binary);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.status().is_ok_and(|status| status.success())
}

/// Spawns yt-dlp, retrying briefly when the kernel reports the binary as busy.
///
/// `ETXTBSY` means the file is still open for writing elsewhere -- for example
/// while a package manager replaces yt-dlp during an upgrade -- and it is
/// transient. Tests that execute a freshly written script hit the same race.
#[cfg(not(target_os = "android"))]
fn spawn(binary: &Path, args: &[&str]) -> Result<std::process::Child, AppError> {
    let mut attempts = 0;
    loop {
        let mut command = Command::new(binary);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        with_sidecar_path(&mut command, binary);

        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Own process group so a timeout can kill yt-dlp's children too.
            command.process_group(0);
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW: without it every yt-dlp call flashes a console
            // window. CREATE_NEW_PROCESS_GROUP keeps console Ctrl+C away from
            // background downloads; timeouts terminate the tree with taskkill.
            command.creation_flags(CREATE_NO_WINDOW | 0x0000_0200);
        }
        match command.spawn() {
            Ok(child) => return Ok(child),
            Err(error)
                if error.kind() == std::io::ErrorKind::ExecutableFileBusy && attempts < 3 =>
            {
                attempts += 1;
                thread::sleep(Duration::from_millis(20));
            }
            Err(error) => {
                return Err(AppError::unsupported(format!(
                    "YouTube Music needs yt-dlp: {INSTALL_HINT} ({error})."
                )))
            }
        }
    }
}

/// Kills a child and any processes it spawned.
///
/// On Unix `spawn` puts the child in its own process group, so signalling the
/// negative pid hits the whole tree. On Windows `taskkill /T` walks the child
/// tree. Both fall back to `Child::kill` if the tree call fails.
#[cfg(not(target_os = "android"))]
fn kill_process_tree(child: &mut std::process::Child) {
    #[cfg(unix)]
    if let Ok(pid) = i32::try_from(child.id()) {
        // SAFETY: kill(2) only sends a signal; the negative pid targets the
        // process group created for this child.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let pid = child.id().to_string();
        let _ = Command::new("taskkill")
            .args(["/PID", &pid, "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    let _ = child.kill();
}

/// Android cannot spawn a process for yt-dlp; the embedded interpreter runs it.
#[cfg(target_os = "android")]
fn run(_binary: &Path, args: &[&str], timeout: Duration) -> Result<String, AppError> {
    crate::platform::android_media::ytdlp_run(args, timeout)
}

#[cfg(not(target_os = "android"))]
fn run(binary: &Path, args: &[&str], timeout: Duration) -> Result<String, AppError> {
    let mut child = spawn(binary, args)?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::internal("yt-dlp did not expose stdout"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::internal("yt-dlp did not expose stderr"))?;

    // Drain both pipes while the process runs. Polling `try_wait` without
    // reading them deadlocks as soon as yt-dlp fills the OS pipe buffer.
    let stdout_reader = thread::spawn(move || {
        let mut stdout = stdout;
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        bytes
    });
    let stderr_reader = thread::spawn(move || {
        let mut stderr = stderr;
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(25)),
            Ok(None) => {
                kill_process_tree(&mut child);
                let _ = child.wait();
                let _ = stdout_reader.join();
                let stderr = stderr_reader.join().unwrap_or_default();
                tracing::debug!(stderr = %stderr, "yt-dlp timed out");
                return Err(AppError::network("yt-dlp did not respond in time."));
            }
            Err(error) => {
                kill_process_tree(&mut child);
                let _ = child.wait();
                let _ = stdout_reader.join();
                let _ = stderr_reader.join();
                return Err(AppError::internal(format!(
                    "yt-dlp could not be polled: {error}"
                )));
            }
        }
    };

    let stdout = stdout_reader.join().unwrap_or_default();
    let stderr = stderr_reader.join().unwrap_or_default();
    if !status.success() {
        let line = stderr
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("no detail");
        return Err(AppError::network(format!("yt-dlp failed: {line}")));
    }
    Ok(String::from_utf8_lossy(&stdout).into_owned())
}

/// Runs yt-dlp while streaming stdout lines to a callback.
///
/// Desktop streams process output incrementally. Android downloads use the
/// native resolver and never compile this path.
#[cfg(not(target_os = "android"))]
fn run_streaming(
    binary: &Path,
    args: &[&str],
    timeout: Duration,
    on_line: impl FnMut(&str),
) -> Result<Vec<String>, AppError> {
    run_streaming_process(binary, args, timeout, on_line)
}

#[cfg(not(target_os = "android"))]
fn run_streaming_process(
    binary: &Path,
    args: &[&str],
    timeout: Duration,
    mut on_line: impl FnMut(&str),
) -> Result<Vec<String>, AppError> {
    use std::io::{BufRead, BufReader, Read};
    use std::sync::mpsc::{self, RecvTimeoutError};

    let mut child = spawn(binary, args)?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::internal("yt-dlp did not expose stdout"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::internal("yt-dlp did not expose stderr"))?;

    let (sender, receiver) = mpsc::channel::<String>();
    let reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if sender.send(line).is_err() {
                break;
            }
        }
    });
    let errors = thread::spawn(move || {
        let mut text = String::new();
        let mut stderr = stderr;
        let _ = stderr.read_to_string(&mut text);
        text
    });

    let deadline = Instant::now() + timeout;
    let mut lines = Vec::new();
    loop {
        match receiver.recv_timeout(Duration::from_millis(40)) {
            Ok(line) => {
                on_line(&line);
                lines.push(line);
            }
            Err(RecvTimeoutError::Timeout) if Instant::now() >= deadline => {
                kill_process_tree(&mut child);
                let _ = child.wait();
                let _ = reader.join();
                let _ = errors.join();
                return Err(AppError::network(
                    "yt-dlp did not finish downloading in time.",
                ));
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }

    let status = child.wait()?;
    let _ = reader.join();
    let stderr = errors.join().unwrap_or_default();
    if !status.success() {
        let line = stderr
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("no detail");
        return Err(AppError::network(format!("yt-dlp failed: {line}")));
    }
    Ok(lines)
}

#[cfg(test)]
mod detection_timeout_tests {
    use super::*;

    #[test]
    fn timeout_allows_a_slow_windows_sidecar_cold_start() {
        #[cfg(windows)]
        {
            assert_eq!(DETECT_TIMEOUT, Duration::from_secs(20));
            assert_eq!(STREAM_RESOLVE_BUDGET, Duration::from_secs(36));
            assert_eq!(STREAM_CLIENT_TIMEOUT, Duration::from_secs(18));
        }

        #[cfg(not(windows))]
        {
            assert_eq!(DETECT_TIMEOUT, Duration::from_secs(5));
            assert_eq!(STREAM_RESOLVE_BUDGET, Duration::from_secs(30));
            assert_eq!(STREAM_CLIENT_TIMEOUT, Duration::from_secs(14));
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn script(body: &str) -> (tempfile::TempDir, PathBuf) {
        let directory = tempfile::tempdir().expect("temp dir");
        let path = directory.path().join("yt-dlp");
        std::fs::write(&path, body).expect("write script");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))
            .expect("make executable");
        (directory, path)
    }

    #[test]
    fn detect_skips_missing_candidates_and_picks_the_first_working_binary() {
        let (_directory, binary) = script("#!/bin/sh\necho 2026.10.26\n");
        let provider = detect_from(vec![PathBuf::from("/nonexistent/yt-dlp"), binary.clone()])
            .expect("detect");
        assert_eq!(provider.binary, binary);
    }

    #[test]
    fn detect_returns_none_when_no_candidate_answers() {
        assert!(detect_from(vec![PathBuf::from("/nonexistent/yt-dlp")]).is_none());
    }

    #[test]
    fn candidates_cover_path_and_common_install_locations() {
        let candidates = candidate_binaries();
        assert!(candidates.iter().any(|path| path == Path::new("yt-dlp")));
        assert!(candidates
            .iter()
            .any(|path| path == Path::new("/usr/bin/yt-dlp")));
    }

    #[test]
    fn search_url_uses_the_music_filter_and_encodes_the_query() {
        let url = search_url("fake plastic trees");
        assert!(url.starts_with("https://music.youtube.com/search?q="));
        assert!(url.contains("fake+plastic+trees"));
        assert!(url.ends_with(&format!("&sp={MUSIC_FILTER}")));

        let trimmed = search_url("  a&b=c  ");
        assert!(trimmed.contains("q=a%26b%3Dc"));
    }

    #[test]
    fn enrich_merges_metadata_from_the_batch_lookup() {
        let (_directory, binary) = script(
            r#"#!/bin/sh
case "$*" in
  *watch_videos*)
    cat <<'JSON'
{"id":"dQw4w9WgXcQ","title":"A song","duration":12,"channel":"Artist"}
JSON
    ;;
  *)
    cat <<'JSON'
{"id":"dQw4w9WgXcQ","title":"A song"}
{"id":"Xsf7DtYw5UQ","title":"No metadata"}
JSON
    ;;
esac
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let fast = provider.search_tracks("x", 10).expect("search");
        assert_eq!(fast.len(), 2);
        assert_eq!(fast[0].artist, "YouTube");

        let tracks = provider.enrich_tracks(&fast);
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].artist, "Artist");
        assert_eq!(tracks[0].duration_ms, 12_000);
        // The batch lookup omitted the second id, so its fast row survives.
        assert_eq!(tracks[1].title, "No metadata");
        assert_eq!(tracks[1].duration_ms, 0);
    }

    #[test]
    fn search_still_returns_titles_when_the_batch_lookup_fails() {
        let (_directory, binary) = script(
            r#"#!/bin/sh
case "$*" in
  *watch_videos*) exit 1 ;;
esac
cat <<'JSON'
{"id":"dQw4w9WgXcQ","title":"A song"}
JSON
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let fast = provider.search_tracks("x", 10).expect("search");
        assert_eq!(fast.len(), 1);
        assert_eq!(fast[0].title, "A song");

        let tracks = provider.enrich_tracks(&fast);
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].title, "A song");
        assert_eq!(tracks[0].artist, "YouTube");
    }

    #[test]
    fn search_parses_entries_and_drops_invalid_ids() {
        let (_directory, binary) = script(
            r#"#!/bin/sh
cat <<'JSON'
{"id":"dQw4w9WgXcQ","title":"  A song  ","duration":12,"uploader":" Artist "}
{"id":"short","title":"bad id","duration":5}
{"id":"abcdefghijk","title":"","duration":5}
{"id":"Xsf7DtYw5UQ","title":"B","duration":null,"channel":"Chan"}
JSON
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let tracks = provider.search_tracks("x", 10).expect("search");

        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].title, "A song");
        assert_eq!(tracks[0].artist, "Artist");
        assert_eq!(tracks[0].duration_ms, 12_000);
        assert_eq!(
            tracks[0].artwork_url.as_deref(),
            Some("https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg")
        );
        assert_eq!(tracks[1].artist, "Chan");
        assert_eq!(tracks[1].duration_ms, 0);
    }

    #[test]
    fn search_drops_duplicate_video_ids() {
        let (_directory, binary) = script(
            r#"#!/bin/sh
cat <<'JSON'
{"id":"dQw4w9WgXcQ","title":"First","duration":12}
{"id":"dQw4w9WgXcQ","title":"Duplicate","duration":12}
{"id":"Xsf7DtYw5UQ","title":"Second","duration":20}
JSON
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let tracks = provider.search_tracks("x", 10).expect("search");

        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].title, "First");
        assert_eq!(tracks[1].title, "Second");
    }

    #[test]
    fn stream_url_requires_a_valid_id() {
        let (_directory, binary) = script("#!/bin/sh\necho https://example.invalid/x\n");
        let provider = YtMusicProvider::with_binary(binary);
        let error = provider.stream_url("../etc/passwd").expect_err("bad id");
        assert_eq!(error.code(), "INVALID_INPUT");
    }

    #[test]
    fn stream_output_yields_the_url_and_the_issued_headers() {
        let out = "https://rr1---sn.googlevideo.com/videoplayback?x=1\n\
                   {\"User-Agent\": \"com.google.android.apps.youtube.vr.oculus/1.60.19\", \"Cookie\": \"SID=x\", \"Accept-Language\": \"en-us\"}\n";
        let (url, headers) = parse_stream_output(out).expect("parsed");
        assert!(url.starts_with("https://rr1---sn.googlevideo.com/"));
        // serde_json keeps object keys sorted, so compare without relying on order.
        let mut names: Vec<&str> = headers.iter().map(|(name, _)| name.as_str()).collect();
        names.sort_unstable();
        assert_eq!(names, ["Accept-Language", "User-Agent"]);
    }

    #[test]
    fn stream_output_without_headers_still_yields_the_url() {
        let (url, headers) =
            parse_stream_output("warning\nhttps://example.com/a.m4a\nNA\n").expect("parsed");
        assert_eq!(url, "https://example.com/a.m4a");
        assert!(headers.is_empty());
        assert!(parse_stream_output("nothing useful\n").is_none());
    }

    #[test]
    fn stream_url_takes_the_first_https_line() {
        let (_directory, binary) = script(
            "#!/bin/sh\nprintf 'warning line\\nhttps://rr1---sn.googlevideo.com/videoplayback?x=1\\n'\n",
        );
        let provider = YtMusicProvider::with_binary(binary);
        let url = provider.stream_url("firstLinT01").expect("stream");
        assert!(url.starts_with("https://rr1---sn.googlevideo.com/"));
    }

    #[test]
    fn a_resolved_url_is_reused_without_running_yt_dlp_again() {
        let _guard = options_guard();
        let directory = tempfile::tempdir().expect("temp dir");
        let marker = directory.path().join("ran");
        let (_script_directory, binary) = script(&format!(
            "#!/bin/sh\necho ran >> '{}'\necho https://example.invalid/from-script\n",
            marker.display()
        ));
        let provider = YtMusicProvider::with_binary(binary);
        store_stream(
            "cacheTEST01",
            &Ok("https://example.invalid/prefetched".into()),
        );

        let url = provider.stream_url("cacheTEST01").expect("cached url");
        assert_eq!(url, "https://example.invalid/prefetched");
        assert!(!marker.exists(), "a cached URL must not spawn yt-dlp");
    }

    #[test]
    fn a_fresh_resolution_bypasses_and_replaces_the_cached_url() {
        let _guard = options_guard();
        let (_directory, binary) = script("#!/bin/sh\necho https://example.invalid/fresh\n");
        let provider = YtMusicProvider::with_binary(binary);
        store_stream("freshTEST01", &Ok("https://example.invalid/stale".into()));

        let fresh = provider
            .stream_url_fresh("freshTEST01")
            .expect("fresh resolution");
        assert_eq!(fresh, "https://example.invalid/fresh");
        assert_eq!(
            provider.stream_url("freshTEST01").expect("replacement"),
            "https://example.invalid/fresh"
        );
    }

    #[test]
    fn a_fresh_resolution_reuses_a_recent_failure_without_running_yt_dlp() {
        let _guard = options_guard();
        let directory = tempfile::tempdir().expect("temp dir");
        let marker = directory.path().join("ran");
        let (_script_directory, binary) = script(&format!(
            "#!/bin/sh\necho ran >> '{}'\necho https://example.invalid/should-not-run\n",
            marker.display()
        ));
        let provider = YtMusicProvider::with_binary(binary);
        store_stream("freshFAIL01", &Err("YouTube asked for a bot check.".into()));

        let error = provider
            .stream_url_fresh("freshFAIL01")
            .expect_err("cached failure");
        assert_eq!(error.code(), "NETWORK");
        assert!(error.to_string().contains("bot check"));
        assert!(!marker.exists(), "a cached failure must not spawn yt-dlp");
    }

    #[test]
    fn a_cached_failure_is_reported_without_another_yt_dlp_run() {
        let _guard = options_guard();
        let directory = tempfile::tempdir().expect("temp dir");
        let marker = directory.path().join("ran");
        let (_script_directory, binary) = script(&format!(
            "#!/bin/sh\necho ran >> '{}'\nexit 1\n",
            marker.display()
        ));
        let provider = YtMusicProvider::with_binary(binary);
        store_stream("failTEST001", &Err("YouTube asked for a bot check.".into()));

        let error = provider
            .stream_url("failTEST001")
            .expect_err("cached failure");
        assert_eq!(error.code(), "NETWORK");
        assert!(error.to_string().contains("bot check"));
        assert!(!marker.exists(), "a cached failure must not spawn yt-dlp");
    }

    #[test]
    fn repeated_queries_reuse_the_cached_search_results() {
        let _guard = options_guard();
        let kinds = SearchKinds {
            tracks: true,
            albums: false,
            artists: false,
        };
        let key = search_cache_key("cache probe", 5, kinds);
        assert!(cached_search(&key).is_none());

        let results = SearchResults {
            tracks: Vec::new(),
            albums: Vec::new(),
            artists: Vec::new(),
        };
        store_search(key.clone(), &results);
        assert!(cached_search(&key).is_some());
        // The kind flags are part of the key, so a different request misses.
        assert!(cached_search(&search_cache_key(
            "cache probe",
            5,
            SearchKinds {
                tracks: true,
                albums: true,
                artists: false
            }
        ))
        .is_none());
    }

    #[test]
    fn a_failing_binary_is_a_network_error() {
        let (_directory, binary) = script("#!/bin/sh\necho 'boom' >&2\nexit 1\n");
        let provider = YtMusicProvider::with_binary(binary);
        let error = provider.search_tracks("x", 5).expect_err("failure");
        assert_eq!((error.code(), error.retryable()), ("NETWORK", true));
    }

    #[test]
    fn a_missing_binary_is_unsupported() {
        let provider = YtMusicProvider::with_binary("/nonexistent/yt-dlp");
        let error = provider.search_tracks("x", 5).expect_err("missing");
        assert_eq!(error.code(), "UNSUPPORTED");
    }

    #[test]
    fn strips_auto_generated_topic_channels() {
        assert_eq!(clean_artist(" Radiohead - Topic "), "Radiohead");
        assert_eq!(clean_artist("Radiohead"), "Radiohead");
    }

    #[test]
    fn parses_download_progress_lines() {
        assert_eq!(parse_percent("[download]   0.0% of 4.49MiB"), Some(0));
        assert_eq!(parse_percent("[download]  42.3% of 4.49MiB"), Some(42));
        assert_eq!(parse_percent("[download] 100% of 4.49MiB"), Some(100));
        assert_eq!(parse_percent("not a progress line"), None);
    }

    #[test]
    fn download_reports_progress_and_returns_the_file() {
        let downloads = tempfile::tempdir().expect("downloads");
        let (_directory, binary) = script(
            r#"#!/bin/sh
dir=""
prev=""
for arg in "$@"; do
  [ "$prev" = "-P" ] && dir="$arg"
  prev="$arg"
done
echo "[download]  42.0% of 1MiB at 1MiB/s"
touch "$dir/Test [dQw4w9WgXcQ].m4a"
echo "$dir/Test [dQw4w9WgXcQ].m4a"
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let mut percents = Vec::new();
        let path = provider
            .download("dQw4w9WgXcQ", downloads.path(), |percent| {
                percents.push(percent)
            })
            .expect("download");

        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some("Test [dQw4w9WgXcQ].m4a")
        );
        assert_eq!(percents, vec![42]);
    }

    #[test]
    fn run_drains_large_output_without_deadlocking() {
        let (_directory, binary) = script(
            "#!/bin/sh\n\
             i=0\n\
             while [ $i -lt 20000 ]; do\n\
               echo '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'\n\
               i=$((i + 1))\n\
             done\n",
        );
        let output = run(&binary, &[], Duration::from_secs(10)).expect("large output");
        assert_eq!(output.lines().count(), 20_000);
    }

    #[test]
    fn timeout_kills_yt_dlp_and_its_children() {
        let directory = tempfile::tempdir().expect("temp dir");
        let child_pid_file = directory.path().join("child.pid");
        let binary = directory.path().join("yt-dlp");
        std::fs::write(
            &binary,
            format!(
                "#!/bin/sh\nsleep 30 &\necho $! > '{}'\nwait\n",
                child_pid_file.display()
            ),
        )
        .expect("write script");
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755))
            .expect("make executable");

        let error = run(&binary, &[], Duration::from_millis(300)).expect_err("timeout");
        assert_eq!(error.code(), "NETWORK");

        let pid: i32 = std::fs::read_to_string(&child_pid_file)
            .expect("child pid written")
            .trim()
            .parse()
            .expect("numeric pid");
        let alive = || unsafe { libc::kill(pid, 0) == 0 };
        let deadline = Instant::now() + Duration::from_secs(2);
        while alive() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!alive(), "child process {pid} survived the timeout");
    }

    #[cfg(all(not(target_os = "android"), unix))]
    #[test]
    fn ffmpeg_is_found_beside_the_sidecar_only_when_it_works() {
        let directory = tempfile::tempdir().expect("temp dir");
        let binary = directory.path().join("yt-dlp");
        std::fs::write(&binary, "#!/bin/sh\nexit 0\n").expect("write yt-dlp");
        let ffmpeg = directory.path().join("ffmpeg");
        std::fs::write(&ffmpeg, "#!/bin/sh\nexit 1\n").expect("write ffmpeg");
        std::fs::set_permissions(&ffmpeg, std::fs::Permissions::from_mode(0o755))
            .expect("make executable");

        assert!(!ffmpeg_available(&binary));

        // The sidecar directory is searched before PATH, so this shadows any
        // system ffmpeg and proves discovery follows the sibling directory.
        std::fs::write(&ffmpeg, "#!/bin/sh\nexit 0\n").expect("rewrite ffmpeg");
        assert!(ffmpeg_available(&binary));
    }

    #[test]
    fn cache_download_writes_direct_audio_without_extract_post_processing() {
        let downloads = tempfile::tempdir().expect("downloads");
        let (_directory, binary) = script(
            r#"#!/bin/sh
dir=""
prev=""
for arg in "$@"; do
  case "$arg" in
    --extract-audio|--audio-format|--embed-thumbnail|--convert-thumbnails|--embed-metadata)
      echo "unexpected post-processing flag: $arg" >&2
      exit 9
      ;;
  esac
  [ "$prev" = "-P" ] && dir="$arg"
  prev="$arg"
done
touch "$dir/Cached [dQw4w9WgXcQ].webm"
echo "$dir/Cached [dQw4w9WgXcQ].webm"
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let path = provider
            .download_cache_audio("dQw4w9WgXcQ", downloads.path())
            .expect("cache download");
        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some("Cached [dQw4w9WgXcQ].webm")
        );
    }

    #[test]
    fn cache_download_finds_unconverted_audio_when_filepath_was_not_printed() {
        let downloads = tempfile::tempdir().expect("downloads");
        let (_directory, binary) = script(
            r#"#!/bin/sh
dir=""
prev=""
for arg in "$@"; do
  [ "$prev" = "-P" ] && dir="$arg"
  prev="$arg"
done
touch "$dir/Cached [dQw4w9WgXcQ].webm"
"#,
        );
        let provider = YtMusicProvider::with_binary(binary);
        let path = provider
            .download_cache_audio("dQw4w9WgXcQ", downloads.path())
            .expect("cache download");
        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some("Cached [dQw4w9WgXcQ].webm")
        );
    }

    #[test]
    fn busy_worker_error_is_not_cached_as_a_stream_failure() {
        let _guard = options_guard();
        let (_dir, binary) = script(
            "#!/bin/sh\necho 'yt-dlp is still busy with the previous request.' >&2\nexit 1\n",
        );
        let provider = YtMusicProvider::with_binary(binary);
        let first = provider.stream_url("busyTrack01").unwrap_err().to_string();
        assert!(first.contains("still busy"), "{first}");
        // The failed busy attempt must not be served from STREAM_ERROR_TTL.
        // Calling again runs yt-dlp again and reports the same real error.
        let second = provider.stream_url("busyTrack01").unwrap_err().to_string();
        assert!(second.contains("still busy"), "{second}");
    }

    #[test]
    fn updater_checksum_parsing_selects_the_platform_asset() {
        let checksums = "aa11bb22cc33dd44ee55ff66aa11bb22cc33dd44ee55ff66aa11bb22cc33dd44  yt-dlp_linux\n\
                         00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff *yt-dlp.exe\n";
        assert_eq!(
            checksum_for(checksums, "yt-dlp_linux"),
            Some("aa11bb22cc33dd44ee55ff66aa11bb22cc33dd44ee55ff66aa11bb22cc33dd44".into())
        );
        assert_eq!(
            checksum_for(checksums, "yt-dlp.exe"),
            Some("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff".into())
        );
        assert_eq!(checksum_for(checksums, "yt-dlp_macos"), None);
    }

    #[test]
    fn updater_rejects_a_checksum_mismatch_before_writing() {
        let checksums = format!("{}  asset\n", "0".repeat(64));
        let error = verify_updater_download(b"not yt-dlp", &checksums, "asset").unwrap_err();
        assert!(error.to_string().contains("checksum"), "{error}");
        let expected = sha256_hex(b"yt-dlp bytes");
        let good = format!("{expected}  asset\n");
        assert_eq!(
            verify_updater_download(b"yt-dlp bytes", &good, "asset").expect("verified"),
            expected
        );
    }

    #[test]
    fn download_failure_is_a_network_error() {
        let downloads = tempfile::tempdir().expect("downloads");
        let (_directory, binary) = script("#!/bin/sh\necho 'download boom' >&2\nexit 1\n");
        let provider = YtMusicProvider::with_binary(binary);
        let error = provider
            .download("dQw4w9WgXcQ", downloads.path(), |_| {})
            .expect_err("failure");
        assert_eq!((error.code(), error.retryable()), ("NETWORK", true));
    }

    #[test]
    fn download_requires_a_valid_id() {
        let downloads = tempfile::tempdir().expect("downloads");
        let provider = YtMusicProvider::with_binary("yt-dlp");
        let error = provider
            .download("../etc/passwd", downloads.path(), |_| {})
            .expect_err("bad id");
        assert_eq!(error.code(), "INVALID_INPUT");
    }

    #[test]
    fn capabilities_are_honest() {
        let provider = YtMusicProvider::with_binary("yt-dlp");
        let caps = provider.capabilities();
        assert!(caps.stream_audio && caps.search_tracks);
        assert!(!caps.licensing_info && !caps.remote_control);
    }

    /// The bot-check tests share process-wide yt-dlp options, so they run one
    /// at a time and always start from a clean slate.
    fn options_guard() -> std::sync::MutexGuard<'static, ()> {
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let guard = LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        set_options(YtdlpOptions::default());
        guard
    }

    const BOT_CHECK: &str =
        "echo \"ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you\u{2019}re not a bot.\" >&2; exit 1";

    #[test]
    fn build_args_adds_cookies_and_client_slot() {
        let options = YtdlpOptions {
            cookies_file: Some(PathBuf::from("/home/me/cookies.txt")),
        };
        assert_eq!(
            build_args(&["-g", "URL"], &options, 0),
            vec!["--cookies", "/home/me/cookies.txt", "-g", "URL"]
        );
        assert_eq!(
            build_args(&["-g"], &options, 1),
            vec![
                "--cookies",
                "/home/me/cookies.txt",
                "--extractor-args",
                "youtube:player_client=web_safari",
                "-g"
            ]
        );
        assert_eq!(
            build_args(&["-g"], &YtdlpOptions::default(), 1),
            vec![
                "--extractor-args",
                "youtube:player_client=tv_embedded",
                "-g"
            ]
        );
    }

    #[test]
    fn cheap_clients_are_tried_before_the_slow_ones() {
        assert_eq!(slot_order(1, 5), vec![1, 0, 2, 3, 4]);
        assert_eq!(slot_order(3, 5), vec![3, 0, 1, 2, 4]);
        assert_eq!(slot_order(0, 4), vec![0, 1, 2, 3]);
    }

    #[test]
    fn bot_check_is_retried_with_another_client() {
        let _guard = options_guard();
        let (_dir, binary) = script(&format!(
            "#!/bin/sh\ncase \"$*\" in *player_client=tv_embedded*) echo https://example.com/a.m4a ;; *) {BOT_CHECK} ;; esac"
        ));
        let provider = YtMusicProvider::with_binary(binary);
        let url = provider
            .stream_url("botRetryT01")
            .expect("second client works");
        assert_eq!(url, "https://example.com/a.m4a");
        // The working client is remembered, so the next real resolution needs
        // one attempt (the cached URL short-circuits before yt-dlp runs).
        assert_eq!(PREFERRED_SLOT.load(Ordering::Relaxed), 1);
        assert!(provider.stream_url_fresh("botRetryT01").is_ok());
    }

    #[test]
    fn a_stalled_client_is_retried_with_the_next_identity() {
        let _guard = options_guard();
        let (_dir, binary) = script(
            "#!/bin/sh\ncase \"$*\" in *player_client=tv_embedded*) echo https://example.com/a.m4a ;; *) echo 'yt-dlp did not respond in time.' >&2; exit 1 ;; esac",
        );
        let provider = YtMusicProvider::with_binary(binary);
        let url = provider
            .stream_url("stallRot101")
            .expect("next client works after timeout");
        assert_eq!(url, "https://example.com/a.m4a");
        assert_eq!(PREFERRED_SLOT.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn stream_resolution_bounds_ytdlp_socket_operations() {
        let _guard = options_guard();
        let (_dir, binary) = script(
            "#!/bin/sh\ncase \"$*\" in *'--socket-timeout 10'*) echo https://example.com/a.m4a ;; *) echo missing >&2; exit 1 ;; esac",
        );
        let provider = YtMusicProvider::with_binary(binary);
        assert_eq!(
            provider
                .stream_url("socketTO101")
                .expect("socket timeout arg"),
            "https://example.com/a.m4a"
        );
    }

    #[test]
    fn a_timeout_failure_is_not_cached_for_the_next_click() {
        let id = "timeoutNoC1";
        store_stream(id, &Err("yt-dlp did not respond in time.".into()));
        assert!(
            cached_stream(id).is_none(),
            "a transient timeout must not block an immediate retry"
        );
    }

    const RELOAD_NEEDED: &str =
        "echo \"ERROR: [youtube] 6gDhsUWCHrg: The page needs to be reloaded.\" >&2; exit 1";

    #[test]
    fn reload_needed_is_retried_with_another_client() {
        let _guard = options_guard();
        let (_dir, binary) = script(&format!(
            "#!/bin/sh\ncase \"$*\" in *player_client=tv_embedded*) echo https://example.com/a.m4a ;; *) {RELOAD_NEEDED} ;; esac"
        ));
        let provider = YtMusicProvider::with_binary(binary);
        let url = provider
            .stream_url("reloadRetr1")
            .expect("another client works");
        assert_eq!(url, "https://example.com/a.m4a");
    }

    #[test]
    fn persistent_reload_needed_explains_what_to_do() {
        let _guard = options_guard();
        let (_dir, binary) = script(&format!("#!/bin/sh\n{RELOAD_NEEDED}\n"));
        let provider = YtMusicProvider::with_binary(binary);
        let error = provider.stream_url("reloadPers1").unwrap_err().to_string();
        assert!(error.contains("Try again in a moment"), "{error}");
        assert!(error.contains("Settings"), "{error}");
        assert!(!error.contains("yt-dlp -U"), "{error}");
    }

    #[test]
    fn persistent_bot_check_explains_how_to_add_cookies() {
        let _guard = options_guard();
        let (_dir, binary) = script(&format!("#!/bin/sh\n{BOT_CHECK}\n"));
        let provider = YtMusicProvider::with_binary(binary);
        let error = provider.stream_url("botPersiT01").unwrap_err().to_string();
        assert!(error.contains("cookies.txt"), "{error}");

        set_options(YtdlpOptions {
            cookies_file: Some(PathBuf::from("/tmp/cookies.txt")),
        });
        let error = provider.stream_url("botPersiT01").unwrap_err().to_string();
        assert!(error.contains("expired"), "{error}");
        set_options(YtdlpOptions::default());
    }

    #[test]
    fn missing_format_is_retried_with_another_client() {
        let _guard = options_guard();
        let (_dir, binary) = script(
            "#!/bin/sh\ncase \"$*\" in *player_client=tv_embedded*) echo https://example.com/b.m4a ;; *) echo 'ERROR: Requested format is not available' >&2; exit 1 ;; esac",
        );
        let provider = YtMusicProvider::with_binary(binary);
        let url = provider
            .stream_url("fmtRetryT01")
            .expect("next client works");
        assert_eq!(url, "https://example.com/b.m4a");
    }

    #[test]
    fn persistent_missing_format_explains_how_to_update_yt_dlp() {
        let _guard = options_guard();
        let (_dir, binary) =
            script("#!/bin/sh\necho 'ERROR: Requested format is not available' >&2; exit 1");
        let provider = YtMusicProvider::with_binary(binary);
        let error = provider.stream_url("fmtPersiT01").unwrap_err().to_string();
        assert!(error.contains("Settings"), "{error}");
        assert!(!error.contains("yt-dlp -U"), "{error}");
    }

    #[test]
    fn other_failures_are_not_retried() {
        let _guard = options_guard();
        let (_dir, binary) = script(
            "#!/bin/sh\necho x >> \"$0.count\"; echo 'ERROR: Video unavailable' >&2; exit 1",
        );
        let provider = YtMusicProvider::with_binary(&binary);
        let error = provider.stream_url("otherFaiT01").unwrap_err().to_string();
        assert!(error.contains("Video unavailable"), "{error}");
        let attempts = std::fs::read_to_string(format!("{}.count", binary.display()))
            .unwrap()
            .lines()
            .count();
        assert_eq!(attempts, 1);
    }

    #[test]
    fn complete_rows_skip_the_batch_lookup() {
        let (_dir, binary) = script("#!/bin/sh\nexit 1\n");
        let provider = YtMusicProvider::with_binary(binary);
        let row = ProviderTrack {
            provider: ProviderId::YtMusic,
            id: "dQw4w9WgXcQ".into(),
            title: "Song".into(),
            artist: "Band".into(),
            album: None,
            duration_ms: 1_000,
            artwork_url: None,
            stream_url: None,
            external_url: None,
            license: None,
        };
        let out = provider.enrich_tracks(std::slice::from_ref(&row));
        assert_eq!(out, vec![row]);
    }

    #[test]
    fn long_phrases_are_treated_as_lyrics() {
        assert!(looks_like_lyrics(
            "things fall apart and time breaks your heart"
        ));
        assert!(!looks_like_lyrics("billie eilish wildflower"));
    }

    #[test]
    fn merge_keeps_order_and_drops_duplicates() {
        let row = |id: &str| ProviderTrack {
            provider: ProviderId::YtMusic,
            id: id.into(),
            title: id.into(),
            artist: "A".into(),
            album: None,
            duration_ms: 1000,
            artwork_url: None,
            stream_url: None,
            external_url: None,
            license: None,
        };
        let merged = merge_unique(
            vec![row("a"), row("b")],
            vec![row("b"), row("c"), row("d")],
            3,
        );
        let ids: Vec<_> = merged.iter().map(|track| track.id.as_str()).collect();
        assert_eq!(ids, ["a", "b", "c"]);
    }
}
