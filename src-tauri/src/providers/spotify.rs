//! Spotify: metadata search and remote control of an *existing* Spotify session.
//!
//! What this deliberately does not do: stream or decode Spotify audio, bypass
//! DRM, or present Spotify's playback as Veyra playback. `stream_audio` is
//! `false`, and `remote_state()` describes another player.
//!
//! Terms (checked 2026-11-28; Spotify's February 2026 Developer Mode changes):
//! - An app in Development Mode needs its owner to have Spotify Premium, allows
//!   at most five authorised users and a reduced set of endpoints. Extended
//!   quota is a separate application. Veyra therefore uses a **bring-your-own
//!   client ID** and never ships one.
//! - Authorisation is Authorization Code with PKCE (no client secret), with a
//!   loopback redirect on `127.0.0.1`, which Spotify requires instead of
//!   `localhost`. The redirect URI must be registered in the user's dashboard.
//! - Controlling playback needs a Premium account; other accounts get a clear
//!   `Unsupported` error.
//!
//! Endpoint paths and fields come from Spotify's documentation and recorded
//! fixtures. They have not been exercised against the live API from this build.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use ureq::Agent;
use url::Url;

use super::http::{self, Method};
use super::types::{
    MusicProvider, ProviderAlbum, ProviderArtist, ProviderCapabilities, ProviderId, ProviderTrack,
    RemoteAction, RemoteControl, RemoteState, SearchQuery, SearchResults,
};
use crate::credentials::CredentialStore;
use crate::util::error::AppError;

pub const LOOPBACK_PORT: u16 = 8898;
pub const TOKEN_KEY: &str = "spotify.tokens";
/// Scopes every connection requests: playback control plus playlist import.
/// Adding scopes means existing tokens must be re-authorised; the import screen
/// detects that from the scopes stored with the token.
const SCOPES: &str = "user-read-playback-state user-modify-playback-state \
     playlist-read-private playlist-read-collaborative user-library-read user-follow-read";
/// The subset the importer needs. Export adds modify scopes separately later.
pub const IMPORT_SCOPES: &[&str] = &[
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-library-read",
    "user-follow-read",
];
/// Keep this list aligned with the `img-src` directive in `tauri.conf.json`.
pub(crate) const IMAGE_DOMAINS: &[&str] = &["scdn.co", "spotifycdn.com"];
const LINK_DOMAINS: &[&str] = &["spotify.com"];
/// Conservative: Spotify reduced search page sizes for Development Mode apps.
const MAX_SEARCH_LIMIT: u32 = 10;

#[derive(Clone)]
pub struct SpotifyEndpoints {
    pub authorize: String,
    pub token: String,
    pub api: String,
}

impl Default for SpotifyEndpoints {
    fn default() -> Self {
        Self {
            authorize: "https://accounts.spotify.com/authorize".to_owned(),
            token: "https://accounts.spotify.com/api/token".to_owned(),
            api: "https://api.spotify.com/v1".to_owned(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Tokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: u64,
    pub scope: String,
}

impl std::fmt::Debug for Tokens {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Tokens")
            .field("access_token", &"<redacted>")
            .field("refresh_token", &"<redacted>")
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

/// An authorisation in progress. Holds the PKCE verifier, so keep it in memory.
pub struct AuthRequest {
    pub url: String,
    pub state: String,
    verifier: String,
    redirect_uri: String,
}

pub struct SpotifyProvider {
    client_id: String,
    endpoints: SpotifyEndpoints,
    agent: Agent,
    store: Arc<dyn CredentialStore>,
    refresh_lock: Mutex<()>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn random_token(bytes: usize) -> Result<String, AppError> {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer)
        .map_err(|_| AppError::internal("the system random generator is unavailable"))?;
    Ok(URL_SAFE_NO_PAD.encode(buffer))
}

/// RFC 7636 S256 challenge.
pub fn code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn validate_client_id(value: &str) -> Result<(), AppError> {
    if value.len() == 32 && value.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(AppError::invalid_input(
            "that does not look like a Spotify client ID",
        ))
    }
}

pub fn redirect_uri(port: u16) -> String {
    format!("http://127.0.0.1:{port}/callback")
}

impl SpotifyProvider {
    pub fn new(client_id: &str, store: Arc<dyn CredentialStore>) -> Result<Self, AppError> {
        Self::with_endpoints(client_id, store, SpotifyEndpoints::default())
    }

    pub(crate) fn with_endpoints(
        client_id: &str,
        store: Arc<dyn CredentialStore>,
        endpoints: SpotifyEndpoints,
    ) -> Result<Self, AppError> {
        validate_client_id(client_id)?;
        Ok(Self {
            client_id: client_id.to_owned(),
            endpoints,
            agent: http::agent(),
            store,
            refresh_lock: Mutex::new(()),
        })
    }

    pub fn is_connected(&self) -> bool {
        matches!(self.load_tokens(), Ok(Some(_)))
    }

    pub fn disconnect(&self) -> Result<(), AppError> {
        self.store.delete(TOKEN_KEY)
    }

    // ---- authorisation -------------------------------------------------

    pub fn begin_auth(&self, port: u16) -> Result<AuthRequest, AppError> {
        let verifier = random_token(64)?;
        let state = random_token(24)?;
        let redirect = redirect_uri(port);
        let mut url = Url::parse(&self.endpoints.authorize)
            .map_err(|_| AppError::internal("invalid Spotify authorisation endpoint"))?;
        url.query_pairs_mut()
            .append_pair("client_id", &self.client_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", &redirect)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &code_challenge(&verifier))
            .append_pair("scope", SCOPES)
            .append_pair("state", &state);
        Ok(AuthRequest {
            url: url.to_string(),
            state,
            verifier,
            redirect_uri: redirect,
        })
    }

    pub fn complete_auth(&self, request: &AuthRequest, code: &str) -> Result<(), AppError> {
        let response = http::post_form(
            &self.agent,
            &self.endpoints.token,
            &[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", &request.redirect_uri),
                ("client_id", &self.client_id),
                ("code_verifier", &request.verifier),
            ],
        )?;
        if response.status != 200 {
            return Err(AppError::unauthorized(
                "Spotify did not accept the sign-in. Check the client ID and redirect URI.",
            ));
        }
        let tokens = parse_tokens(&response.body, None)?;
        self.save_tokens(&tokens)
    }

    fn load_tokens(&self) -> Result<Option<Tokens>, AppError> {
        match self.store.get(TOKEN_KEY)? {
            Some(raw) => Ok(serde_json::from_str(&raw).ok()),
            None => Ok(None),
        }
    }

    fn save_tokens(&self, tokens: &Tokens) -> Result<(), AppError> {
        let raw = serde_json::to_string(tokens)
            .map_err(|_| AppError::internal("could not encode tokens"))?;
        self.store.set(TOKEN_KEY, &raw)
    }

    /// A valid access token, refreshed when it expires within a minute.
    pub(crate) fn access_token(&self) -> Result<String, AppError> {
        let _guard = self.refresh_lock.lock().unwrap_or_else(|p| p.into_inner());
        let tokens = self
            .load_tokens()?
            .ok_or_else(|| AppError::unauthorized("Spotify is not connected."))?;
        if tokens.expires_at > now() + 60 {
            return Ok(tokens.access_token);
        }
        let response = http::post_form(
            &self.agent,
            &self.endpoints.token,
            &[
                ("grant_type", "refresh_token"),
                ("refresh_token", &tokens.refresh_token),
                ("client_id", &self.client_id),
            ],
        )?;
        if response.status != 200 {
            // The refresh token is no longer valid; forget it so the UI offers
            // "Connect" again instead of failing forever.
            let _ = self.store.delete(TOKEN_KEY);
            return Err(AppError::unauthorized(
                "The Spotify session expired. Connect Spotify again.",
            ));
        }
        let refreshed = parse_tokens(&response.body, Some(&tokens))?;
        self.save_tokens(&refreshed)?;
        Ok(refreshed.access_token)
    }

    fn api_url(&self, path: &str) -> String {
        format!("{}{path}", self.endpoints.api)
    }

    /// Scopes stored with the current token, split for display.
    pub fn scopes(&self) -> Vec<String> {
        self.load_tokens()
            .ok()
            .flatten()
            .map(|tokens| tokens.scope.split_whitespace().map(str::to_owned).collect())
            .unwrap_or_default()
    }

    /// Import scopes missing from an older token (`[]` when it is current).
    pub fn missing_import_scopes(&self) -> Vec<String> {
        let scopes = self.scopes();
        IMPORT_SCOPES
            .iter()
            .filter(|scope| !scopes.iter().any(|stored| stored == *scope))
            .map(|scope| (*scope).to_owned())
            .collect()
    }

    /// Base URL for importer calls, which share this provider's token.
    pub(crate) fn api_base(&self) -> &str {
        &self.endpoints.api
    }
}

fn parse_tokens(body: &Value, previous: Option<&Tokens>) -> Result<Tokens, AppError> {
    let access_token = body["access_token"]
        .as_str()
        .ok_or_else(|| AppError::network("Spotify sent an unexpected token response."))?
        .to_owned();
    let refresh_token = body["refresh_token"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| previous.map(|p| p.refresh_token.clone()))
        .ok_or_else(|| AppError::network("Spotify sent no refresh token."))?;
    let lifetime = body["expires_in"].as_u64().unwrap_or(3600);
    Ok(Tokens {
        access_token,
        refresh_token,
        expires_at: now() + lifetime,
        scope: body["scope"]
            .as_str()
            .map(str::to_owned)
            .or_else(|| previous.map(|p| p.scope.clone()))
            .unwrap_or_default(),
    })
}

// ---- loopback redirect -------------------------------------------------

pub fn bind_loopback(port: u16) -> Result<TcpListener, AppError> {
    TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).map_err(|error| {
        AppError::unsupported(format!(
            "Could not listen on 127.0.0.1:{port} for the Spotify sign-in ({error}). \
             Close anything using that port and try again."
        ))
    })
}

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Veyra</title>\
<body style=\"font:16px system-ui;padding:3rem;text-align:center\">{}</body>";

fn respond(stream: &mut std::net::TcpStream, status: &str, message: &str) {
    let body = PAGE.replace("{}", message);
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
}

/// Waits for Spotify to redirect the browser back, returning the auth code.
pub fn wait_for_callback(
    listener: &TcpListener,
    expected_state: &str,
    timeout: Duration,
) -> Result<String, AppError> {
    listener
        .set_nonblocking(true)
        .map_err(|e| AppError::internal(format!("listener error: {e}")))?;
    let deadline = Instant::now() + timeout;
    loop {
        if Instant::now() >= deadline {
            return Err(AppError::unauthorized("The Spotify sign-in timed out."));
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(error) => return Err(AppError::Io(error)),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let mut buffer = [0u8; 8192];
        let mut length = 0;
        while length < buffer.len() {
            match stream.read(&mut buffer[length..]) {
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    length += read;
                    if buffer[..length].windows(2).any(|w| w == b"\r\n") {
                        break;
                    }
                }
            }
        }
        let request = String::from_utf8_lossy(&buffer[..length]);
        let target = request
            .lines()
            .next()
            .and_then(|line| line.strip_prefix("GET "))
            .and_then(|rest| rest.split_whitespace().next());
        let Some(url) = target.and_then(|t| Url::parse(&format!("http://127.0.0.1{t}")).ok())
        else {
            respond(&mut stream, "400 Bad Request", "Bad request.");
            continue;
        };
        if url.path() != "/callback" {
            respond(&mut stream, "404 Not Found", "Not found.");
            continue;
        }
        let param = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.into_owned())
        };
        if param("error").is_some() {
            respond(
                &mut stream,
                "200 OK",
                "Spotify sign-in was cancelled. You can close this tab.",
            );
            return Err(AppError::unauthorized("Spotify sign-in was cancelled."));
        }
        if param("state").as_deref() != Some(expected_state) {
            respond(
                &mut stream,
                "400 Bad Request",
                "This sign-in link is not valid.",
            );
            return Err(AppError::unauthorized(
                "The Spotify sign-in could not be verified.",
            ));
        }
        let Some(code) = param("code").filter(|c| !c.is_empty() && c.len() < 2048) else {
            respond(
                &mut stream,
                "400 Bad Request",
                "Missing authorisation code.",
            );
            return Err(AppError::unauthorized(
                "Spotify returned no authorisation code.",
            ));
        };
        respond(
            &mut stream,
            "200 OK",
            "Veyra is connected to Spotify. You can close this tab.",
        );
        return Ok(code);
    }
}

// ---- search --------------------------------------------------------------

impl MusicProvider for SpotifyProvider {
    fn id(&self) -> ProviderId {
        ProviderId::Spotify
    }

    fn name(&self) -> &'static str {
        "Spotify"
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            search_tracks: true,
            search_albums: true,
            search_artists: true,
            artwork: true,
            // Spotify audio is never decoded or played by Veyra.
            stream_audio: false,
            licensing_info: false,
            attribution_required: true,
            remote_control: true,
        }
    }

    fn search(&self, query: &SearchQuery) -> Result<SearchResults, AppError> {
        let token = self.access_token()?;
        let mut kinds = Vec::new();
        if query.kinds.tracks {
            kinds.push("track");
        }
        if query.kinds.albums {
            kinds.push("album");
        }
        if query.kinds.artists {
            kinds.push("artist");
        }
        let kinds = kinds.join(",");
        let limit = query.limit.min(MAX_SEARCH_LIMIT).to_string();
        let response = http::get(
            &self.agent,
            &self.api_url("/search"),
            &[("q", &query.text), ("type", &kinds), ("limit", &limit)],
            Some(&token),
        )?
        .ok()?;
        let body = &response.body;
        Ok(SearchResults {
            tracks: list(&body["tracks"]).filter_map(parse_track).collect(),
            albums: list(&body["albums"]).filter_map(parse_album).collect(),
            artists: list(&body["artists"]).filter_map(parse_artist).collect(),
        })
    }
}

fn list(section: &Value) -> impl Iterator<Item = &Value> {
    section["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| !v.is_null())
}

fn str_field(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_owned())
}

fn image(value: &Value) -> Option<String> {
    value["images"]
        .as_array()?
        .iter()
        .filter_map(|img| img["url"].as_str())
        .find_map(|raw| http::https_url_on(raw, IMAGE_DOMAINS))
}

fn artists_joined(value: &Value) -> String {
    let names: Vec<&str> = value["artists"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| a["name"].as_str())
        .collect();
    if names.is_empty() {
        "Unknown artist".to_owned()
    } else {
        names.join(", ")
    }
}

fn parse_track(value: &Value) -> Option<ProviderTrack> {
    if value["type"].as_str().is_some_and(|t| t != "track") {
        return None;
    }
    Some(ProviderTrack {
        provider: ProviderId::Spotify,
        id: str_field(value, "id")?,
        title: str_field(value, "name")?,
        artist: artists_joined(value),
        album: str_field(&value["album"], "name"),
        duration_ms: value["duration_ms"].as_u64().unwrap_or(0),
        artwork_url: image(&value["album"]),
        stream_url: None,
        external_url: value["external_urls"]["spotify"]
            .as_str()
            .and_then(|raw| http::https_url_on(raw, LINK_DOMAINS)),
        license: None,
    })
}

fn parse_album(value: &Value) -> Option<ProviderAlbum> {
    Some(ProviderAlbum {
        provider: ProviderId::Spotify,
        id: str_field(value, "id")?,
        title: str_field(value, "name")?,
        artist: artists_joined(value),
        artwork_url: image(value),
        release_date: str_field(value, "release_date"),
    })
}

fn parse_artist(value: &Value) -> Option<ProviderArtist> {
    Some(ProviderArtist {
        provider: ProviderId::Spotify,
        id: str_field(value, "id")?,
        name: str_field(value, "name")?,
        image_url: image(value),
    })
}

// ---- remote control --------------------------------------------------------

impl RemoteControl for SpotifyProvider {
    fn remote_state(&self) -> Result<Option<RemoteState>, AppError> {
        let token = self.access_token()?;
        let response = http::get(&self.agent, &self.api_url("/me/player"), &[], Some(&token))?;
        if response.status == 204 {
            return Ok(None);
        }
        let response = response.ok()?;
        let body = &response.body;
        if body.is_null() {
            return Ok(None);
        }
        Ok(Some(RemoteState {
            is_playing: body["is_playing"].as_bool().unwrap_or(false),
            device_name: str_field(&body["device"], "name"),
            track: parse_track(&body["item"]),
            progress_ms: body["progress_ms"].as_u64().unwrap_or(0),
        }))
    }

    fn remote_control(&self, action: RemoteAction) -> Result<(), AppError> {
        let token = self.access_token()?;
        let seek;
        let (method, path, query): (Method, &str, Vec<(&str, &str)>) = match action {
            RemoteAction::Play => (Method::Put, "/me/player/play", vec![]),
            RemoteAction::Pause => (Method::Put, "/me/player/pause", vec![]),
            RemoteAction::Next => (Method::Post, "/me/player/next", vec![]),
            RemoteAction::Previous => (Method::Post, "/me/player/previous", vec![]),
            RemoteAction::Seek(position) => {
                seek = position.min(86_400_000).to_string();
                (
                    Method::Put,
                    "/me/player/seek",
                    vec![("position_ms", seek.as_str())],
                )
            }
        };
        let response = http::send_empty(&self.agent, method, &self.api_url(path), &query, &token)?;
        match response.status {
            200..=299 => Ok(()),
            403 if response.body["error"]["reason"].as_str() == Some("PREMIUM_REQUIRED") => Err(
                AppError::unsupported("Spotify Premium is required to control playback."),
            ),
            404 => Err(AppError::not_found(
                "No active Spotify device. Start playing in a Spotify app first.",
            )),
            _ => response.ok().map(|_| ()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::MemoryStore;
    use crate::providers::testutil::MockServer;
    use crate::providers::types::SearchKinds;

    const CLIENT_ID: &str = "0123456789abcdef0123456789abcdef";

    fn provider(server: &MockServer, store: Arc<MemoryStore>) -> SpotifyProvider {
        let endpoints = SpotifyEndpoints {
            authorize: format!("{}/authorize", server.base),
            token: format!("{}/api/token", server.base),
            api: format!("{}/v1", server.base),
        };
        SpotifyProvider::with_endpoints(CLIENT_ID, store, endpoints).unwrap()
    }

    fn store_tokens(store: &MemoryStore, expires_at: u64) {
        let tokens = Tokens {
            access_token: "OLD".into(),
            refresh_token: "REFRESH".into(),
            expires_at,
            scope: SCOPES.into(),
        };
        store
            .set(TOKEN_KEY, &serde_json::to_string(&tokens).unwrap())
            .unwrap();
    }

    fn lower(request: &str) -> String {
        request.to_ascii_lowercase()
    }

    #[test]
    fn pkce_challenge_matches_rfc7636_vector() {
        assert_eq!(
            code_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn auth_url_uses_pkce_loopback_and_no_secret() {
        let server = MockServer::start(vec![]);
        let spotify = provider(&server, Arc::new(MemoryStore::default()));
        let request = spotify.begin_auth(LOOPBACK_PORT).unwrap();
        let url = Url::parse(&request.url).unwrap();
        let get = |name: &str| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
        };
        assert_eq!(get("client_id").as_deref(), Some(CLIENT_ID));
        assert_eq!(get("response_type").as_deref(), Some("code"));
        assert_eq!(get("code_challenge_method").as_deref(), Some("S256"));
        assert_eq!(
            get("redirect_uri").as_deref(),
            Some("http://127.0.0.1:8898/callback")
        );
        assert_eq!(
            get("code_challenge").unwrap(),
            code_challenge(&request.verifier)
        );
        assert_eq!(get("state").as_deref(), Some(request.state.as_str()));
        assert!(!request.url.contains("secret"));
        assert!(request.verifier.len() >= 43 && request.verifier.len() <= 128);
        let again = spotify.begin_auth(LOOPBACK_PORT).unwrap();
        assert_ne!(
            request.state, again.state,
            "state must be random per request"
        );
    }

    fn call_callback(port: u16, target: &str) {
        let target = target.to_owned();
        std::thread::spawn(move || {
            let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(stream, "GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut sink = String::new();
            let _ = stream.read_to_string(&mut sink);
        });
    }

    #[test]
    fn callback_returns_code_only_for_matching_state() {
        let listener = bind_loopback(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        call_callback(port, "/callback?code=abc123&state=GOOD");
        let code = wait_for_callback(&listener, "GOOD", Duration::from_secs(5)).unwrap();
        assert_eq!(code, "abc123");

        call_callback(port, "/callback?code=abc123&state=EVIL");
        let error = wait_for_callback(&listener, "GOOD", Duration::from_secs(5)).unwrap_err();
        assert_eq!(error.code(), "UNAUTHORIZED");

        call_callback(port, "/callback?error=access_denied&state=GOOD");
        assert!(wait_for_callback(&listener, "GOOD", Duration::from_secs(5)).is_err());
    }

    #[test]
    fn callback_ignores_other_paths_and_times_out() {
        let listener = bind_loopback(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        call_callback(port, "/favicon.ico");
        let error = wait_for_callback(&listener, "S", Duration::from_millis(600)).unwrap_err();
        assert!(error.to_string().contains("timed out"));
    }

    #[test]
    fn exchange_stores_tokens_and_sends_verifier_not_secret() {
        let body = r#"{"access_token":"ACCESS","token_type":"Bearer","scope":"user-read-playback-state","expires_in":3600,"refresh_token":"REFRESH"}"#;
        let server = MockServer::start(vec![(200, body.to_owned())]);
        let store = Arc::new(MemoryStore::default());
        let spotify = provider(&server, Arc::clone(&store));
        let request = spotify.begin_auth(LOOPBACK_PORT).unwrap();
        spotify.complete_auth(&request, "CODE").unwrap();

        assert!(spotify.is_connected());
        let sent = server.requests().remove(0);
        assert!(sent.starts_with("POST /api/token"));
        assert!(sent.contains("grant_type=authorization_code") && sent.contains("code_verifier="));
        assert!(!lower(&sent).contains("client_secret"));
        let saved: Tokens = serde_json::from_str(&store.get(TOKEN_KEY).unwrap().unwrap()).unwrap();
        assert_eq!(
            (saved.access_token.as_str(), saved.refresh_token.as_str()),
            ("ACCESS", "REFRESH")
        );
        assert!(
            !format!("{saved:?}").contains("ACCESS"),
            "Debug must redact tokens"
        );
    }

    #[test]
    fn rejected_exchange_is_unauthorized_and_stores_nothing() {
        let server = MockServer::start(vec![(400, r#"{"error":"invalid_grant"}"#.to_owned())]);
        let store = Arc::new(MemoryStore::default());
        let spotify = provider(&server, Arc::clone(&store));
        let request = spotify.begin_auth(LOOPBACK_PORT).unwrap();
        assert_eq!(
            spotify.complete_auth(&request, "BAD").unwrap_err().code(),
            "UNAUTHORIZED"
        );
        assert!(!spotify.is_connected());
    }

    const SEARCH: &str = r#"{
      "tracks":{"items":[{"id":"t1","type":"track","name":"Glasshouse","duration_ms":215000,
        "artists":[{"name":"Paper Sun"},{"name":"Guest"}],
        "album":{"name":"Night Geometry","images":[{"url":"https://i.scdn.co/image/abc"}]},
        "external_urls":{"spotify":"https://open.spotify.com/track/t1"}},null]},
      "albums":{"items":[{"id":"a1","name":"Night Geometry","release_date":"2024-05-01",
        "artists":[{"name":"Paper Sun"}],"images":[{"url":"http://i.scdn.co/insecure"},{"url":"https://evil.example/x"}]}]},
      "artists":{"items":[{"id":"r1","name":"Paper Sun","images":[]}]}}"#;

    #[test]
    fn search_refreshes_an_expired_token_and_parses_results() {
        let refresh = r#"{"access_token":"NEW","expires_in":3600}"#;
        let server = MockServer::start(vec![(200, refresh.to_owned()), (200, SEARCH.to_owned())]);
        let store = Arc::new(MemoryStore::default());
        store_tokens(&store, 1);
        let spotify = provider(&server, Arc::clone(&store));
        let results = spotify
            .search(&SearchQuery::new("night", 50, SearchKinds::default()).unwrap())
            .unwrap();

        let requests = server.requests();
        assert!(
            requests[0].contains("grant_type=refresh_token")
                && requests[0].contains("refresh_token=REFRESH")
        );
        assert!(requests[1].starts_with("GET /v1/search?"));
        assert!(lower(&requests[1]).contains("authorization: bearer new"));
        assert!(
            requests[1].contains("limit=10"),
            "limit is clamped for Development Mode"
        );
        let saved: Tokens = serde_json::from_str(&store.get(TOKEN_KEY).unwrap().unwrap()).unwrap();
        assert_eq!(
            saved.refresh_token, "REFRESH",
            "refresh token is kept when not rotated"
        );

        assert_eq!(results.tracks.len(), 1);
        let track = &results.tracks[0];
        assert_eq!(
            (track.artist.as_str(), track.duration_ms),
            ("Paper Sun, Guest", 215_000)
        );
        assert!(track.stream_url.is_none() && track.license.is_none());
        assert!(track.artwork_url.is_some() && track.external_url.is_some());
        assert!(
            results.albums[0].artwork_url.is_none(),
            "insecure/off-domain artwork dropped"
        );
        assert_eq!(results.artists[0].name, "Paper Sun");
    }

    #[test]
    fn dead_refresh_token_disconnects() {
        let server = MockServer::start(vec![(400, r#"{"error":"invalid_grant"}"#.to_owned())]);
        let store = Arc::new(MemoryStore::default());
        store_tokens(&store, 1);
        let spotify = provider(&server, Arc::clone(&store));
        let error = spotify
            .search(&SearchQuery::new("x", 5, SearchKinds::default()).unwrap())
            .unwrap_err();
        assert_eq!(error.code(), "UNAUTHORIZED");
        assert!(store.get(TOKEN_KEY).unwrap().is_none());
    }

    #[test]
    fn not_connected_is_unauthorized() {
        let server = MockServer::start(vec![]);
        let spotify = provider(&server, Arc::new(MemoryStore::default()));
        assert_eq!(spotify.remote_state().unwrap_err().code(), "UNAUTHORIZED");
    }

    fn connected(server: &MockServer) -> SpotifyProvider {
        let store = Arc::new(MemoryStore::default());
        store_tokens(&store, now() + 3600);
        provider(server, store)
    }

    #[test]
    fn remote_control_maps_requests_and_errors() {
        let premium = r#"{"error":{"status":403,"reason":"PREMIUM_REQUIRED"}}"#;
        let server = MockServer::start(vec![
            (204, String::new()),
            (204, String::new()),
            (403, premium.to_owned()),
            (404, r#"{"error":{"reason":"NO_ACTIVE_DEVICE"}}"#.to_owned()),
            (429, String::new()),
        ]);
        let spotify = connected(&server);
        spotify.remote_control(RemoteAction::Seek(61_000)).unwrap();
        spotify.remote_control(RemoteAction::Next).unwrap();
        assert_eq!(
            spotify
                .remote_control(RemoteAction::Pause)
                .unwrap_err()
                .code(),
            "UNSUPPORTED"
        );
        assert_eq!(
            spotify
                .remote_control(RemoteAction::Play)
                .unwrap_err()
                .code(),
            "NOT_FOUND"
        );
        assert_eq!(
            spotify
                .remote_control(RemoteAction::Previous)
                .unwrap_err()
                .code(),
            "RATE_LIMITED"
        );

        let requests = server.requests();
        assert!(requests[0].starts_with("PUT /v1/me/player/seek?position_ms=61000"));
        assert!(requests[1].starts_with("POST /v1/me/player/next"));
        assert!(requests[2].starts_with("PUT /v1/me/player/pause"));
    }

    #[test]
    fn remote_state_handles_idle_and_active_devices() {
        let active = r#"{"is_playing":true,"progress_ms":42000,"device":{"name":"Living room"},
          "item":{"id":"t9","type":"track","name":"Song","duration_ms":100000,"artists":[{"name":"A"}],"album":{"name":"B"}}}"#;
        let episode = r#"{"is_playing":false,"progress_ms":1,"item":{"id":"e","type":"episode","name":"Pod"}}"#;
        let server = MockServer::start(vec![
            (204, String::new()),
            (200, active.to_owned()),
            (200, episode.to_owned()),
        ]);
        let spotify = connected(&server);
        assert!(spotify.remote_state().unwrap().is_none());
        let state = spotify.remote_state().unwrap().unwrap();
        assert!(state.is_playing);
        assert_eq!(state.device_name.as_deref(), Some("Living room"));
        assert_eq!(state.track.unwrap().title, "Song");
        assert!(spotify.remote_state().unwrap().unwrap().track.is_none());
    }

    #[test]
    fn capabilities_never_claim_streaming() {
        let server = MockServer::start(vec![]);
        let spotify = provider(&server, Arc::new(MemoryStore::default()));
        let caps = spotify.capabilities();
        assert!(!caps.stream_audio && caps.remote_control);
        assert!(validate_client_id("short").is_err());
        assert!(validate_client_id(CLIENT_ID).is_ok());
    }
}
