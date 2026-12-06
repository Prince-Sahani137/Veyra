//! Jamendo (Creative Commons music) via the official v3.0 API.
//!
//! Terms followed here (checked 2026-11-28 against Jamendo's developer pages):
//! - Free non-commercial use is capped at 35,000 requests per month and needs a
//!   client ID. Veyra ships **no** built-in client ID; the user supplies their own.
//! - Every track has its own Creative Commons licence. We expose the licence and
//!   an attribution line for each track and never assume the catalogue is
//!   uniformly free for commercial use.
//! - Commercial use needs a separate agreement with Jamendo, so it is out of scope.
//!
//! The JSON field names below come from Jamendo's documentation and a recorded
//! fixture. They have not been exercised against the live API from this build.

use serde_json::Value;
use ureq::Agent;

use super::http;
use super::types::{
    LicenseInfo, MusicProvider, ProviderAlbum, ProviderArtist, ProviderCapabilities, ProviderId,
    ProviderTrack, SearchQuery, SearchResults,
};
use crate::util::error::AppError;

const API_BASE: &str = "https://api.jamendo.com/v3.0";
const ALLOWED_DOMAINS: &[&str] = &["jamendo.com"];
/// Artwork is served from Jamendo's CDN; keep this list aligned with the
/// `img-src` directive in `tauri.conf.json`.
pub(crate) const ARTWORK_DOMAINS: &[&str] = &["usercontent.jamendo.com"];

pub struct JamendoProvider {
    client_id: String,
    base: String,
    agent: Agent,
}

impl JamendoProvider {
    pub fn new(client_id: &str) -> Result<Self, AppError> {
        Self::with_base(client_id, API_BASE)
    }

    pub(crate) fn with_base(client_id: &str, base: &str) -> Result<Self, AppError> {
        validate_client_id(client_id)?;
        Ok(Self {
            client_id: client_id.to_owned(),
            base: base.trim_end_matches('/').to_owned(),
            agent: http::agent(),
        })
    }

    fn request(&self, path: &str, extra: &[(&str, &str)]) -> Result<Value, AppError> {
        let mut query = vec![("client_id", self.client_id.as_str()), ("format", "json")];
        query.extend_from_slice(extra);
        let response =
            http::get(&self.agent, &format!("{}/{path}/", self.base), &query, None)?.ok()?;
        let headers = &response.body["headers"];
        let code = headers["code"].as_i64().unwrap_or(0);
        if code != 0 || headers["status"].as_str() == Some("failed") {
            tracing::warn!(code, "jamendo rejected a request");
            return Err(AppError::unauthorized(
                "Jamendo rejected the request. Check the client ID in Settings.",
            ));
        }
        Ok(response.body)
    }

    /// Fresh stream URL for a track. Jamendo URLs expire, so the engine calls
    /// this once when a stream answers 403/410.
    pub fn stream_url(&self, track_id: &str) -> Result<String, AppError> {
        let body = self.request(
            "tracks",
            &[
                ("id", track_id),
                ("include", "licenses"),
                ("audioformat", "mp32"),
            ],
        )?;
        let url = items(&body)
            .filter_map(parse_track)
            .find(|track| track.id == track_id)
            .and_then(|track| track.stream_url);
        url.ok_or_else(|| {
            AppError::unavailable("That Jamendo track is no longer available to stream.")
        })
    }
}

/// Jamendo client IDs are short alphanumeric strings.
pub fn validate_client_id(value: &str) -> Result<(), AppError> {
    if (6..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_alphanumeric()) {
        Ok(())
    } else {
        Err(AppError::invalid_input(
            "that does not look like a Jamendo client ID",
        ))
    }
}

impl MusicProvider for JamendoProvider {
    fn id(&self) -> ProviderId {
        ProviderId::Jamendo
    }

    fn name(&self) -> &'static str {
        "Jamendo"
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            search_tracks: true,
            search_albums: true,
            search_artists: true,
            artwork: true,
            stream_audio: true,
            licensing_info: true,
            attribution_required: true,
            remote_control: false,
        }
    }

    fn search(&self, query: &SearchQuery) -> Result<SearchResults, AppError> {
        let limit = query.limit.to_string();
        let mut results = SearchResults::default();
        if query.kinds.tracks {
            let body = self.request(
                "tracks",
                &[
                    ("search", &query.text),
                    ("limit", &limit),
                    ("include", "licenses"),
                    ("audioformat", "mp32"),
                    ("imagesize", "300"),
                ],
            )?;
            results.tracks = items(&body).filter_map(parse_track).collect();
        }
        if query.kinds.albums {
            let body = self.request(
                "albums",
                &[
                    ("namesearch", &query.text),
                    ("limit", &limit),
                    ("imagesize", "300"),
                ],
            )?;
            results.albums = items(&body).filter_map(parse_album).collect();
        }
        if query.kinds.artists {
            let body = self.request(
                "artists",
                &[
                    ("namesearch", &query.text),
                    ("limit", &limit),
                    ("imagesize", "300"),
                ],
            )?;
            results.artists = items(&body).filter_map(parse_artist).collect();
        }
        Ok(results)
    }
}

fn items(body: &Value) -> impl Iterator<Item = &Value> {
    body["results"].as_array().into_iter().flatten()
}

fn text(value: &Value, key: &str) -> Option<String> {
    match &value[key] {
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_owned()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn number(value: &Value, key: &str) -> u64 {
    match &value[key] {
        Value::Number(n) => n.as_u64().unwrap_or(0),
        Value::String(s) => s.parse().unwrap_or(0),
        _ => 0,
    }
}

fn media_url(value: &Value, key: &str) -> Option<String> {
    text(value, key).and_then(|raw| http::https_url_on(&raw, ALLOWED_DOMAINS))
}

fn artwork_url(value: &Value, key: &str) -> Option<String> {
    text(value, key).and_then(|raw| http::https_url_on(&raw, ARTWORK_DOMAINS))
}

fn parse_track(value: &Value) -> Option<ProviderTrack> {
    let id = text(value, "id")?;
    let title = text(value, "name")?;
    let artist = text(value, "artist_name").unwrap_or_else(|| "Unknown artist".to_owned());
    let license = text(value, "license_ccurl")
        .or_else(|| text(value, "licensecurl"))
        .and_then(|raw| http::https_url_upgraded(&raw, &["creativecommons.org"]))
        .map(|url| license_info(&url, &title, &artist));
    Some(ProviderTrack {
        provider: ProviderId::Jamendo,
        id,
        title,
        artist,
        album: text(value, "album_name"),
        duration_ms: number(value, "duration").saturating_mul(1000),
        artwork_url: artwork_url(value, "image").or_else(|| artwork_url(value, "album_image")),
        // A track without a licence is not offered for playback.
        stream_url: license.as_ref().and_then(|_| media_url(value, "audio")),
        external_url: media_url(value, "shareurl"),
        license,
    })
}

fn parse_album(value: &Value) -> Option<ProviderAlbum> {
    Some(ProviderAlbum {
        provider: ProviderId::Jamendo,
        id: text(value, "id")?,
        title: text(value, "name")?,
        artist: text(value, "artist_name").unwrap_or_else(|| "Unknown artist".to_owned()),
        artwork_url: artwork_url(value, "image"),
        release_date: text(value, "releasedate"),
    })
}

fn parse_artist(value: &Value) -> Option<ProviderArtist> {
    Some(ProviderArtist {
        provider: ProviderId::Jamendo,
        id: text(value, "id")?,
        name: text(value, "name")?,
        image_url: artwork_url(value, "image"),
    })
}

/// "https://creativecommons.org/licenses/by-nc-sa/3.0/" -> "CC BY-NC-SA 3.0".
/// Anything that is not a `/licenses/<type>/<version>` or `/publicdomain/...`
/// path falls back to the generic name rather than guessing.
pub fn cc_name(url: &str) -> String {
    let generic = || "Creative Commons".to_owned();
    let Ok(parsed) = url::Url::parse(url) else {
        return generic();
    };
    let segments: Vec<&str> = parsed
        .path_segments()
        .map(|parts| parts.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default();
    match segments.as_slice() {
        [section @ ("licenses" | "publicdomain"), kind, version, ..]
            if !kind.is_empty()
                && kind.bytes().all(|c| c.is_ascii_lowercase() || c == b'-')
                && !version.is_empty()
                && version.bytes().all(|c| c.is_ascii_digit() || c == b'.') =>
        {
            let _ = section;
            format!("CC {} {version}", kind.to_ascii_uppercase())
        }
        _ => generic(),
    }
}

fn license_info(url: &str, title: &str, artist: &str) -> LicenseInfo {
    let name = cc_name(url);
    let commercial = !name.contains("NC");
    LicenseInfo {
        attribution: format!(
            "\u{201c}{title}\u{201d} by {artist} \u{2014} {name} ({url}), via Jamendo"
        ),
        name,
        url: url.to_owned(),
        commercial_use_allowed: commercial,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::testutil::MockServer;
    use crate::providers::types::SearchKinds;

    const TRACKS: &str = r#"{"headers":{"status":"success","code":0,"results_count":3},"results":[
      {"id":"1001","name":"Amber Hours","duration":201,"artist_name":"Field Notes","album_name":"Lowlight",
       "license_ccurl":"https://creativecommons.org/licenses/by-nc-sa/3.0/",
       "audio":"https://prod-1.storage.jamendo.com/?trackid=1001&format=mp32",
       "image":"https://usercontent.jamendo.com/?type=album&id=7&width=300",
       "shareurl":"https://www.jamendo.com/track/1001"},
      {"id":"1002","name":"Hostile","duration":"60","artist_name":"Evil",
       "license_ccurl":"https://creativecommons.org/licenses/by/4.0/",
       "audio":"https://evil.example/a.mp3","image":"http://insecure.jamendo.com/x.jpg","shareurl":"javascript:alert(1)"},
      {"id":"1003","name":"No licence","duration":10,"artist_name":"X",
       "audio":"https://prod-1.storage.jamendo.com/?trackid=1003"}]}"#;

    #[test]
    fn parses_tracks_licenses_and_drops_unsafe_urls() {
        let server = MockServer::start(vec![(200, TRACKS.to_owned())]);
        let provider =
            JamendoProvider::with_base("abc12345", &format!("{}/v3.0", server.base)).unwrap();
        let kinds = SearchKinds {
            tracks: true,
            albums: false,
            artists: false,
        };
        let results = provider
            .search(&SearchQuery::new("lowlight", 10, kinds).unwrap())
            .unwrap();
        let tracks = results.tracks;
        assert_eq!(tracks.len(), 3);

        let first = &tracks[0];
        assert_eq!(first.duration_ms, 201_000);
        assert_eq!(first.license.as_ref().unwrap().name, "CC BY-NC-SA 3.0");
        assert!(!first.license.as_ref().unwrap().commercial_use_allowed);
        assert!(first
            .license
            .as_ref()
            .unwrap()
            .attribution
            .contains("Field Notes"));
        assert!(first.stream_url.is_some() && first.artwork_url.is_some());

        let hostile = &tracks[1];
        assert_eq!(hostile.duration_ms, 60_000);
        assert!(
            hostile.stream_url.is_none(),
            "off-domain audio must be dropped"
        );
        assert!(
            hostile.artwork_url.is_none(),
            "http artwork must be dropped"
        );
        assert!(
            hostile.external_url.is_none(),
            "non-https link must be dropped"
        );

        assert!(
            tracks[2].stream_url.is_none(),
            "unlicensed tracks are not playable"
        );
        let request = &server.requests()[0];
        assert!(request.starts_with("GET /v3.0/tracks/?"), "{request}");
        assert!(request.contains("client_id=abc12345") && request.contains("include=licenses"));
        assert!(request.contains("search=lowlight"));
    }

    #[test]
    fn provider_failure_maps_to_unauthorized() {
        let body =
            r#"{"headers":{"status":"failed","code":5,"error_message":"bad client"},"results":[]}"#;
        let server = MockServer::start(vec![(200, body.to_owned())]);
        let provider =
            JamendoProvider::with_base("abc12345", &format!("{}/v3.0", server.base)).unwrap();
        let error = provider
            .search(&SearchQuery::new("x", 5, SearchKinds::default()).unwrap())
            .unwrap_err();
        assert_eq!(error.code(), "UNAUTHORIZED");
    }

    #[test]
    fn rate_limit_is_retryable() {
        let server = MockServer::start(vec![(429, String::new())]);
        let provider =
            JamendoProvider::with_base("abc12345", &format!("{}/v3.0", server.base)).unwrap();
        let error = provider
            .search(&SearchQuery::new("x", 5, SearchKinds::default()).unwrap())
            .unwrap_err();
        assert_eq!((error.code(), error.retryable()), ("RATE_LIMITED", true));
    }

    #[test]
    fn client_id_and_license_names() {
        assert!(validate_client_id("short").is_err());
        assert!(validate_client_id("has space!").is_err());
        assert!(validate_client_id("abc12345").is_ok());
        assert_eq!(
            cc_name("https://creativecommons.org/licenses/by/4.0/"),
            "CC BY 4.0"
        );
        assert_eq!(
            cc_name("https://creativecommons.org/publicdomain/zero/1.0/"),
            "CC ZERO 1.0"
        );
        assert_eq!(cc_name("https://creativecommons.org/"), "Creative Commons");
    }

    #[test]
    fn http_licence_links_are_upgraded_and_stay_playable() {
        let value: serde_json::Value = serde_json::from_str(
            r#"{"id":"2001","name":"Http licence","duration":30,"artist_name":"A",
                "license_ccurl":"http://creativecommons.org/licenses/by/4.0/",
                "audio":"https://prod-1.storage.jamendo.com/?trackid=2001&format=mp32"}"#,
        )
        .expect("fixture");
        let track = parse_track(&value).expect("track");
        assert_eq!(
            track.license.as_ref().expect("licence").url,
            "https://creativecommons.org/licenses/by/4.0/"
        );
        assert!(track.stream_url.is_some());

        let hostile: serde_json::Value = serde_json::from_str(
            r#"{"id":"2002","name":"Bad licence","duration":30,
                "license_ccurl":"http://evil.example/licenses/by/4.0/",
                "audio":"https://prod-1.storage.jamendo.com/?trackid=2002"}"#,
        )
        .expect("fixture");
        let track = parse_track(&hostile).expect("track");
        assert!(track.license.is_none() && track.stream_url.is_none());
    }

    #[test]
    fn capabilities_are_honest() {
        let provider = JamendoProvider::new("abc12345").unwrap();
        let caps = provider.capabilities();
        assert!(caps.stream_audio && caps.attribution_required && !caps.remote_control);
    }

    #[test]
    fn stream_url_is_looked_up_fresh_per_track() {
        let empty = r#"{"headers":{"status":"success","code":0},"results":[]}"#;
        let server = MockServer::start(vec![(200, TRACKS.to_owned()), (200, empty.to_owned())]);
        let provider =
            JamendoProvider::with_base("abc12345", &format!("{}/v3.0", server.base)).unwrap();

        let url = provider.stream_url("1001").expect("fresh stream URL");
        assert!(url.starts_with("https://prod-1.storage.jamendo.com/"));

        let error = provider.stream_url("9999").expect_err("unknown track");
        assert_eq!(error.code(), "UNAVAILABLE");

        let request = &server.requests()[0];
        assert!(request.starts_with("GET /v3.0/tracks/?"), "{request}");
        assert!(request.contains("id=1001"));
    }
}
