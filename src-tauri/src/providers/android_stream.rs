//! Native YouTube stream resolver for Android and the fast desktop path.
//!
//! It asks YouTube's `player` endpoint the way the mobile apps do and picks an
//! audio format that already has a plain HTTPS URL. Android cannot spawn
//! yt-dlp, so this is its only resolver. Desktop builds try this first (sub-second
//! on a healthy route) and fall back to bundled yt-dlp when YouTube asks for
//! cookies or rejects the anonymous mobile clients.
//!
//! This module was originally Android-only, so `resolve` keeps the longer mobile
//! request timeout while `resolve_fast` bounds the desktop first attempt.
//!
//! Only clients that hand out unciphered URLs are used (`IOS_PRODUCER`, then
//! `ANDROID_VR`), so there is no JavaScript cipher or n-parameter code to maintain.
//! The regular `IOS` client is deliberately not used: its CDN URLs only serve
//! the first ~1 MiB of the file (any larger or later range answers 403), so a
//! 3-minute song stalled about a minute in even after refreshing the URL.
//! `IOS_PRODUCER` serves every range of the full track. If YouTube starts
//! demanding a PO token from every client, `resolve` fails with a clear error
//! rather than returning a URL that plays nothing; the next step then would be
//! a BotGuard token provider.
//!
//! Android also downloads cached tracks from the same resolved URL instead of
//! running yt-dlp's ffmpeg post-processing, which the APK does not ship.
//!
//! Compiled on Android, on desktop builds with the YouTube Music feature, and
//! in tests so the parsing is checked on every platform.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use serde_json::{json, Value};
use url::Url;

use super::http;
use super::stream_headers;
use crate::util::error::AppError;

const ENDPOINT: &str = "https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false";
const MAX_BODY: u64 = 4 * 1024 * 1024;
/// A ten-minute Opus file is well under this; the cap only stops a runaway
/// server or an endless response from filling the phone's storage.
const MAX_DOWNLOAD_BYTES: u64 = 256 * 1024 * 1024;
const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_READ_TIMEOUT: Duration = Duration::from_secs(30);
/// Desktop first-attempt budget. A healthy InnerTube request takes well under
/// a second; keeping this short makes a blocked route fall back to yt-dlp
/// quickly instead of adding another long wait.
const FAST_RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);

/// One client identity. The values mirror what the official app sends; YouTube
/// accepts slightly old versions, so they only need refreshing if responses
/// stop carrying URLs.
struct Client {
    name: &'static str,
    /// Numeric id for the `X-YouTube-Client-Name` header.
    id: &'static str,
    version: &'static str,
    user_agent: &'static str,
    context: fn() -> Value,
}

fn android_vr_context() -> Value {
    json!({
        "clientName": "ANDROID_VR",
        "clientVersion": "1.60.19",
        "deviceMake": "Oculus",
        "deviceModel": "Quest 3",
        "osName": "Android",
        "osVersion": "12L",
        "androidSdkVersion": 32,
        "hl": "en",
        "gl": "US",
    })
}

fn ios_producer_context() -> Value {
    json!({
        "clientName": "IOS_PRODUCER",
        "clientVersion": "0.147.945",
        "deviceMake": "Apple",
        "deviceModel": "iPhone16,2",
        "userAgent": "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        "osName": "iPhone",
        "osVersion": "18.3.2.22D82",
        "hl": "en",
        "gl": "US",
    })
}

const CLIENTS: &[Client] = &[
    // Plain AAC-LC/Opus URLs with the whole file readable. The regular IOS
    // client's URLs are capped to roughly the first 1 MiB by the CDN.
    Client {
        name: "ios_producer",
        id: "92",
        version: "0.147.945",
        user_agent: "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        context: ios_producer_context,
    },
    Client {
        name: "android_vr",
        id: "28",
        version: "1.60.19",
        user_agent: "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
        context: android_vr_context,
    },
];

/// The audio stream chosen from a player response.
#[derive(Debug, PartialEq)]
pub struct Picked {
    pub url: String,
    pub mime: String,
    pub bitrate: u64,
}

fn request_body(client: &Client, video_id: &str) -> Value {
    json!({
        "context": { "client": (client.context)() },
        "videoId": video_id,
        "contentCheckOk": true,
        "racyCheckOk": true,
        "playbackContext": { "contentPlaybackContext": { "html5Preference": "HTML5_PREF_WANTS" } },
    })
}

/// Only Google's media hosts are acceptable stream targets.
fn is_media_host(url: &str) -> bool {
    Url::parse(url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_owned))
        .is_some_and(|host| host.ends_with(".googlevideo.com") || host.ends_with(".youtube.com"))
}

/// Symphonia only decodes AAC-LC (and Opus). Accept only the containers and
/// codecs the playback source handles; HE-AAC (`mp4a.40.5`/`40.29`) and unknown
/// audio MIME types would otherwise be chosen and fail only at playback.
fn is_decodable(mime: &str) -> bool {
    let mime = mime.to_ascii_lowercase();
    (mime.starts_with("audio/mp4") && mime.contains("mp4a.40.2"))
        || (mime.starts_with("audio/webm") && mime.contains("opus"))
}

/// Which codec family `pick_audio_with` tries first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Preference {
    /// AAC-LC in MP4 first (starts and seeks fastest), then Opus.
    AacFirst,
    /// Opus in WebM first. Used to retry a track whose AAC stream the decoder
    /// rejected ("aac too complex").
    OpusFirst,
}

/// Higher is better, then by bitrate within a family.
fn score(mime: &str, bitrate: u64, preference: Preference) -> u64 {
    let (mp4, webm) = match preference {
        Preference::AacFirst => (2, 1),
        Preference::OpusFirst => (1, 2),
    };
    let family = if mime.starts_with("audio/mp4") {
        mp4
    } else if mime.starts_with("audio/webm") {
        webm
    } else {
        0
    };
    family * 1_000_000_000 + bitrate
}

/// Picks the best audio-only format that carries a ready-to-use URL.
pub fn pick_audio(response: &Value) -> Result<Picked, AppError> {
    pick_audio_with(response, Preference::AacFirst)
}

/// Like `pick_audio`, with the codec order chosen by the caller.
pub fn pick_audio_with(response: &Value, preference: Preference) -> Result<Picked, AppError> {
    let status = response
        .pointer("/playabilityStatus/status")
        .and_then(Value::as_str)
        .unwrap_or("");
    if status != "OK" {
        let reason = response
            .pointer("/playabilityStatus/reason")
            .and_then(Value::as_str)
            .unwrap_or("YouTube would not play this video.");
        return Err(AppError::unavailable(reason.to_owned()));
    }
    let formats = response
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::unavailable("YouTube returned no audio formats."))?;

    formats
        .iter()
        .filter_map(|format| {
            let mime = format.get("mimeType")?.as_str()?;
            if !mime.starts_with("audio/") || !is_decodable(mime) {
                return None;
            }
            // Ciphered formats carry `signatureCipher` instead of `url`.
            let url = format.get("url")?.as_str()?;
            if !is_media_host(url) || crate::audio::source::validate_stream_url(url).is_err() {
                return None;
            }
            let bitrate = format.get("bitrate").and_then(Value::as_u64).unwrap_or(0);
            Some(Picked {
                url: url.to_owned(),
                mime: mime.to_owned(),
                bitrate,
            })
        })
        .max_by_key(|picked| score(&picked.mime, picked.bitrate, preference))
        .ok_or_else(|| AppError::unavailable("YouTube returned no directly playable audio."))
}

/// True when the CDN accepts the URL (2xx, or a redirect to another cache node).
/// Network trouble is not held against the URL.
#[cfg(not(test))]
fn url_is_served(url: &str, user_agent: &str) -> bool {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    let agent = AGENT.get_or_init(|| {
        ureq::Agent::new_with_config(
            ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(3)))
                .http_status_as_error(false)
                .max_redirects(0)
                .build(),
        )
    });
    match agent
        .get(url)
        .header("User-Agent", user_agent)
        .header("Range", "bytes=0-1")
        .call()
    {
        Ok(response) => matches!(response.status().as_u16(), 200..=399),
        Err(_) => true,
    }
}

#[cfg(test)]
fn url_is_served(_url: &str, _user_agent: &str) -> bool {
    true
}

fn ask_with_agent(agent: &ureq::Agent, client: &Client, video_id: &str) -> Result<Value, AppError> {
    let response = http::post_json(
        agent,
        ENDPOINT,
        &[
            ("User-Agent", client.user_agent),
            ("X-YouTube-Client-Name", client.id),
            ("X-YouTube-Client-Version", client.version),
            ("Origin", "https://www.youtube.com"),
        ],
        &request_body(client, video_id),
        MAX_BODY,
    )?;
    match response.status {
        200..=299 => Ok(response.body),
        429 => Err(AppError::rate_limited(
            "YouTube is rate limiting requests. Try again in a minute.",
        )),
        status => Err(AppError::network(format!(
            "YouTube answered HTTP {status}."
        ))),
    }
}

/// Resolves a direct audio URL for `video_id`, trying each client in turn.
/// The User-Agent the URL was issued for is registered so the audio source
/// sends it, exactly as the yt-dlp path does.
pub fn resolve(video_id: &str) -> Result<String, AppError> {
    resolve_with(video_id, Preference::AacFirst)
}

/// `resolve` with an explicit codec preference.
pub fn resolve_with(video_id: &str, preference: Preference) -> Result<String, AppError> {
    let agent = http::agent();
    resolve_media_with(&agent, video_id, preference).map(|(picked, _)| picked.url)
}

/// Fast desktop first attempt. Same clients and format checks as Android, but
/// with a short HTTP budget so a healthy request wins in well under a second
/// and a blocked route falls back to yt-dlp quickly.
pub fn resolve_fast(video_id: &str, preference: Preference) -> Result<String, AppError> {
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .timeout_global(Some(FAST_RESOLVE_TIMEOUT))
            .http_status_as_error(false)
            .max_redirects(0)
            .user_agent(concat!("Veyra/", env!("CARGO_PKG_VERSION")))
            .build(),
    );
    resolve_media_with(&agent, video_id, preference).map(|(picked, _)| picked.url)
}

/// Resolves a format and returns the User-Agent it was issued for, which the
/// downloader has to send or Google's CDN answers 403.
fn resolve_media(
    video_id: &str,
    preference: Preference,
) -> Result<(Picked, &'static str), AppError> {
    let agent = http::agent();
    resolve_media_with(&agent, video_id, preference)
}

fn resolve_media_with(
    agent: &ureq::Agent,
    video_id: &str,
    preference: Preference,
) -> Result<(Picked, &'static str), AppError> {
    let mut last = AppError::unavailable("YouTube would not give out an audio stream.");
    for client in CLIENTS {
        let attempt = ask_with_agent(agent, client, video_id)
            .and_then(|body| pick_audio_with(&body, preference));
        match attempt {
            Ok(picked) if url_is_served(&picked.url, client.user_agent) => {
                tracing::debug!(
                    client = client.name,
                    mime = %picked.mime,
                    bitrate = picked.bitrate,
                    "stream resolved"
                );
                stream_headers::register(
                    &picked.url,
                    vec![("User-Agent".to_owned(), client.user_agent.to_owned())],
                );
                return Ok((picked, client.user_agent));
            }
            Ok(_) => {
                tracing::debug!(client = client.name, "stream URL refused by the CDN");
                last = AppError::unavailable("YouTube refused the audio stream.");
            }
            Err(error) => {
                tracing::debug!(client = client.name, %error, "client could not resolve");
                last = error;
            }
        }
    }
    Err(last)
}

/// Downloads one track's audio into `directory` without yt-dlp or ffmpeg.
///
/// The APK bundles yt-dlp's Python package but no ffmpeg binary, so
/// `--extract-audio` post-processing always fails on Android. The native
/// resolver already yields the same AAC/Opus URL playback uses; saving those
/// bytes gives the cache a real media file with no extra runtime.
pub fn download_audio(video_id: &str, directory: &Path) -> Result<PathBuf, AppError> {
    if !valid_video_id(video_id) {
        return Err(AppError::invalid_input("Invalid YouTube video id"));
    }
    std::fs::create_dir_all(directory)?;

    let mut last_error = None;
    for attempt in 0..2 {
        let (picked, user_agent) = resolve_media(video_id, Preference::AacFirst)?;
        let extension = extension_for(&picked.mime);
        let destination = directory.join(format!("{video_id}.{extension}"));
        match fetch_media(&picked.url, user_agent, &destination) {
            Ok(()) => return Ok(destination),
            Err(error) => {
                let _ = std::fs::remove_file(&destination);
                tracing::debug!(attempt, %error, "YouTube cache download failed");
                last_error = Some(error);
            }
        }
    }
    Err(last_error.unwrap_or_else(|| AppError::network("YouTube download failed.")))
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn extension_for(mime: &str) -> &'static str {
    if mime.starts_with("audio/mp4") {
        "m4a"
    } else if mime.starts_with("audio/webm") {
        "webm"
    } else if mime.starts_with("audio/mpeg") {
        "mp3"
    } else if mime.starts_with("audio/ogg") {
        "ogg"
    } else {
        // `pick_audio_with` only accepts formats that playback already handles;
        // unknown-but-audio mime types still get a neutral extension.
        "audio"
    }
}

fn fetch_media(url: &str, user_agent: &str, destination: &Path) -> Result<(), AppError> {
    if crate::audio::source::validate_stream_url(url).is_err() {
        return Err(AppError::unavailable(
            "YouTube returned an untrusted audio URL.",
        ));
    }
    // No global budget: a long transfer must not be cut off part-way (the same
    // reason the streaming reader uses per-phase timeouts). Reuse one pooled
    // agent so downloads skip fresh DNS/TLS handshakes.
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    let agent = AGENT.get_or_init(|| {
        ureq::Agent::new_with_config(
            ureq::Agent::config_builder()
                .timeout_connect(Some(DOWNLOAD_CONNECT_TIMEOUT))
                .timeout_recv_response(Some(DOWNLOAD_READ_TIMEOUT))
                .timeout_per_read(Some(DOWNLOAD_READ_TIMEOUT))
                .http_status_as_error(false)
                .max_redirects(4)
                .build(),
        )
    });
    let mut response = agent
        .get(url)
        .header("User-Agent", user_agent)
        .header("Accept-Encoding", "identity")
        .call()
        .map_err(|_| AppError::network("Could not reach YouTube's audio server."))?;
    let status = response.status().as_u16();
    if !(200..=299).contains(&status) {
        return Err(AppError::network(format!(
            "YouTube's audio server answered HTTP {status}."
        )));
    }

    let mut file = std::fs::File::create(destination)?;
    let mut reader = response.body_mut().as_reader();
    let mut buffer = [0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|_| AppError::network("YouTube's audio download was interrupted."))?;
        if read == 0 {
            break;
        }
        written += read as u64;
        if written > MAX_DOWNLOAD_BYTES {
            return Err(AppError::network(
                "That YouTube track is too large to cache.",
            ));
        }
        file.write_all(&buffer[..read])?;
    }
    file.sync_all()?;
    if written == 0 {
        return Err(AppError::network("YouTube sent an empty audio response."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": { "adaptiveFormats": [
                { "itag": 137, "mimeType": "video/mp4; codecs=\"avc1\"", "bitrate": 4_000_000,
                  "url": "https://rr1---sn-a.googlevideo.com/videoplayback?itag=137" },
                { "itag": 251, "mimeType": "audio/webm; codecs=\"opus\"", "bitrate": 130_000,
                  "url": "https://rr1---sn-a.googlevideo.com/videoplayback?itag=251" },
                { "itag": 140, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 130_000,
                  "url": "https://rr1---sn-a.googlevideo.com/videoplayback?itag=140" },
                { "itag": 141, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 256_000,
                  "signatureCipher": "s=abc&url=https%3A%2F%2Fexample.invalid" },
            ] },
        })
    }

    #[test]
    fn prefers_aac_lc_and_skips_video_and_ciphered_formats() {
        let picked = pick_audio(&fixture()).expect("a format");
        assert!(picked.url.ends_with("itag=140"), "{picked:?}");
        assert_eq!(picked.bitrate, 130_000);
    }

    #[test]
    fn never_picks_he_aac() {
        let body = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": { "adaptiveFormats": [
                { "itag": 139, "mimeType": "audio/mp4; codecs=\"mp4a.40.5\"", "bitrate": 48_000,
                  "url": "https://rr1---sn-a.googlevideo.com/videoplayback?itag=139" },
            ] },
        });
        assert!(pick_audio(&body).is_err());
    }

    #[test]
    fn falls_back_to_opus_when_there_is_no_aac_lc() {
        let mut body = fixture();
        body["streamingData"]["adaptiveFormats"]
            .as_array_mut()
            .unwrap()
            .retain(|format| format["itag"] != 140);
        assert!(pick_audio(&body).unwrap().url.ends_with("itag=251"));
    }

    #[test]
    fn opus_first_preference_picks_webm() {
        let picked = pick_audio_with(&fixture(), Preference::OpusFirst).expect("a format");
        assert!(picked.url.ends_with("itag=251"), "{picked:?}");
    }

    #[test]
    fn opus_first_still_falls_back_to_aac_lc() {
        let mut body = fixture();
        body["streamingData"]["adaptiveFormats"]
            .as_array_mut()
            .unwrap()
            .retain(|format| format["itag"] != 251);
        let picked = pick_audio_with(&body, Preference::OpusFirst).expect("a format");
        assert!(picked.url.ends_with("itag=140"), "{picked:?}");
    }

    #[test]
    fn reports_the_reason_when_the_video_is_not_playable() {
        let body = json!({ "playabilityStatus": { "status": "LOGIN_REQUIRED", "reason": "Sign in to confirm you are not a bot" } });
        let error = pick_audio(&body).unwrap_err().to_string();
        assert!(error.contains("not a bot"), "{error}");
    }

    #[test]
    fn rejects_urls_outside_googles_media_hosts() {
        let body = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": { "adaptiveFormats": [
                { "mimeType": "audio/mp4", "bitrate": 1, "url": "https://evil.example.com/a.m4a" },
                { "mimeType": "audio/mp4", "bitrate": 1, "url": "http://rr1---sn-a.googlevideo.com/a" },
            ] },
        });
        assert!(pick_audio(&body).is_err());
    }

    #[test]
    fn request_body_names_the_client_and_video() {
        let body = request_body(&CLIENTS[0], "dQw4w9WgXcQ");
        assert_eq!(body["videoId"], "dQw4w9WgXcQ");
        assert_eq!(body["context"]["client"]["clientName"], "IOS_PRODUCER");
    }

    #[test]
    fn rejects_unknown_audio_codecs_before_playback() {
        let body = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": { "adaptiveFormats": [
                { "mimeType": "audio/mpeg", "bitrate": 128_000,
                  "url": "https://rr1---sn-a.googlevideo.com/videoplayback?itag=140" },
            ] },
        });
        assert!(pick_audio(&body).is_err());
    }

    #[test]
    fn cache_downloads_use_the_container_extension_of_the_picked_format() {
        assert_eq!(extension_for("audio/mp4; codecs=\"mp4a.40.2\""), "m4a");
        assert_eq!(extension_for("audio/webm; codecs=\"opus\""), "webm");
        assert_eq!(extension_for("audio/mpeg"), "mp3");
        assert_eq!(extension_for("audio/ogg"), "ogg");
    }

    #[test]
    fn cache_downloads_reject_ids_that_could_escape_the_cache_directory() {
        assert!(valid_video_id("dQw4w9WgXcQ"));
        assert!(!valid_video_id("../../etc/passwd"));
        assert!(!valid_video_id("short"));
        assert!(!valid_video_id("dQw4w9WgXc/"));
    }
}
