//! Provider-neutral DTOs and the provider traits.

use serde::{Deserialize, Serialize};

use crate::util::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    Jamendo,
    Spotify,
    YtMusic,
}

impl ProviderId {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Jamendo => "jamendo",
            Self::Spotify => "spotify",
            Self::YtMusic => "ytmusic",
        }
    }

    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "jamendo" => Ok(Self::Jamendo),
            "spotify" => Ok(Self::Spotify),
            "ytmusic" => Ok(Self::YtMusic),
            _ => Err(AppError::invalid_input("unknown provider")),
        }
    }
}

/// What a provider can do. The UI is driven by these flags, so a provider can
/// never appear to offer something it does not.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub search_tracks: bool,
    pub search_albums: bool,
    pub search_artists: bool,
    pub artwork: bool,
    /// Veyra's own audio engine may play audio from this provider.
    pub stream_audio: bool,
    pub licensing_info: bool,
    pub attribution_required: bool,
    /// Controls an external player; the audio is not Veyra's.
    pub remote_control: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseInfo {
    pub name: String,
    pub url: String,
    pub commercial_use_allowed: bool,
    /// Text a UI must show next to the track.
    pub attribution: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTrack {
    pub provider: ProviderId,
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub artwork_url: Option<String>,
    /// Only set when `stream_audio` is true for the provider.
    pub stream_url: Option<String>,
    pub external_url: Option<String>,
    pub license: Option<LicenseInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAlbum {
    pub provider: ProviderId,
    pub id: String,
    pub title: String,
    pub artist: String,
    pub artwork_url: Option<String>,
    pub release_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderArtist {
    pub provider: ProviderId,
    pub id: String,
    pub name: String,
    pub image_url: Option<String>,
}

/// A titled, playable row of tracks (a YouTube Music home carousel or a
/// "because you listened to" radio). Only playable songs are included.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderShelf {
    pub key: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub tracks: Vec<ProviderTrack>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub tracks: Vec<ProviderTrack>,
    pub albums: Vec<ProviderAlbum>,
    pub artists: Vec<ProviderArtist>,
}

#[derive(Debug, Clone, Copy)]
pub struct SearchKinds {
    pub tracks: bool,
    pub albums: bool,
    pub artists: bool,
}

impl Default for SearchKinds {
    fn default() -> Self {
        Self {
            tracks: true,
            albums: true,
            artists: true,
        }
    }
}

/// A validated search request.
#[derive(Debug, Clone)]
pub struct SearchQuery {
    pub text: String,
    pub limit: u32,
    pub kinds: SearchKinds,
}

impl SearchQuery {
    pub fn new(text: &str, limit: u32, kinds: SearchKinds) -> Result<Self, AppError> {
        let text = text.trim();
        if text.is_empty() {
            return Err(AppError::invalid_input("search text must not be empty"));
        }
        if text.chars().count() > 200 || text.chars().any(char::is_control) {
            return Err(AppError::invalid_input(
                "search text is too long or invalid",
            ));
        }
        if !(kinds.tracks || kinds.albums || kinds.artists) {
            return Err(AppError::invalid_input("select at least one result type"));
        }
        Ok(Self {
            text: text.to_owned(),
            limit: limit.clamp(1, 50),
            kinds,
        })
    }
}

pub trait MusicProvider: Send + Sync {
    fn id(&self) -> ProviderId;
    fn name(&self) -> &'static str;
    fn capabilities(&self) -> ProviderCapabilities;
    fn search(&self, query: &SearchQuery) -> Result<SearchResults, AppError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase", tag = "kind", content = "positionMs")]
pub enum RemoteAction {
    Play,
    Pause,
    Next,
    Previous,
    Seek(u64),
}

/// State of an *external* player. This is never Veyra's own playback.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteState {
    pub is_playing: bool,
    pub device_name: Option<String>,
    pub track: Option<ProviderTrack>,
    pub progress_ms: u64,
}

pub trait RemoteControl: Send + Sync {
    fn remote_state(&self) -> Result<Option<RemoteState>, AppError>;
    fn remote_control(&self, action: RemoteAction) -> Result<(), AppError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_is_validated_and_clamped() {
        assert!(SearchQuery::new("  ", 10, SearchKinds::default()).is_err());
        assert!(SearchQuery::new("a\nb", 10, SearchKinds::default()).is_err());
        assert!(SearchQuery::new(&"x".repeat(201), 10, SearchKinds::default()).is_err());
        let none = SearchKinds {
            tracks: false,
            albums: false,
            artists: false,
        };
        assert!(SearchQuery::new("ok", 10, none).is_err());
        let query = SearchQuery::new("  lofi  ", 999, SearchKinds::default()).unwrap();
        assert_eq!((query.text.as_str(), query.limit), ("lofi", 50));
        assert_eq!(
            SearchQuery::new("x", 0, SearchKinds::default())
                .unwrap()
                .limit,
            1
        );
    }

    #[test]
    fn provider_ids_parse_strictly() {
        assert_eq!(ProviderId::parse("jamendo").unwrap(), ProviderId::Jamendo);
        assert!(ProviderId::parse("youtube").is_err());
    }
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub id: ProviderId,
    pub name: String,
    pub capabilities: ProviderCapabilities,
    pub configured: bool,
    pub connected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderOverview {
    pub providers: Vec<ProviderStatus>,
    pub credential_backend: String,
    pub spotify_redirect_uri: String,
}

#[cfg(test)]
mod provider_overview_tests {
    use super::*;

    #[test]
    fn provider_status_serializes() {
        let status = ProviderStatus {
            id: ProviderId::Jamendo,
            name: "Jamendo".into(),
            capabilities: ProviderCapabilities::default(),
            configured: true,
            connected: false,
        };
        let _json = serde_json::to_string(&status).unwrap();
    }

    #[test]
    fn provider_overview_serializes() {
        let overview = ProviderOverview {
            providers: vec![],
            credential_backend: "keyring".into(),
            spotify_redirect_uri: "http://localhost:9090".into(),
        };
        let _json = serde_json::to_string(&overview).unwrap();
    }
}
