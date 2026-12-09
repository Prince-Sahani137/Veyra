//! Music providers behind one capability-declaring interface.
//!
//! - `jamendo`: Creative Commons catalogue with licensed streaming.
//! - `spotify`: metadata plus remote control of an existing Spotify session.
//!   Spotify audio is never played by Veyra.
//!
//! YouTube Music is included in normal builds and enabled by default for new
//! installs. It relies on undocumented endpoints and yt-dlp, so users should
//! review the relevant service terms and can disable it in Settings.

#[cfg(any(target_os = "android", test))]
pub mod android_stream;
pub mod http;
#[cfg(feature = "ytmusic")]
pub mod innertube;
#[cfg(feature = "ytmusic")]
pub mod innertube_parse;
pub mod jamendo;
pub mod spotify;
pub mod spotify_import;
pub mod spotify_public;
pub mod stream_headers;
#[cfg(test)]
pub mod testutil;
pub mod types;
#[cfg(feature = "ytmusic")]
pub mod ytmusic;
#[cfg(feature = "ytmusic")]
pub mod ytmusic_cache;

pub use types::{
    MusicProvider, ProviderCapabilities, ProviderId, RemoteAction, RemoteControl, SearchKinds,
    SearchQuery,
};
pub mod registry;

#[cfg(test)]
mod tests {
    use super::*;

    fn img_sources() -> Vec<String> {
        let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json"))
            .expect("tauri.conf.json must be valid JSON");
        let csp = config["app"]["security"]["csp"]
            .as_str()
            .expect("app.security.csp must be a string");
        let directive = csp
            .split(';')
            .map(str::trim)
            .find_map(|part| part.strip_prefix("img-src "))
            .expect("csp must contain an img-src directive");
        directive.split_whitespace().map(str::to_owned).collect()
    }

    /// `https://*.example.com` covers the root domain and subdomains; an exact
    /// host covers only itself.
    fn covers(sources: &[String], domain: &str) -> bool {
        sources.iter().any(|source| {
            let Some(host) = source.strip_prefix("https://") else {
                return false;
            };
            let host = host.trim_end_matches('/');
            match host.strip_prefix("*.") {
                Some(base) => domain == base || domain.ends_with(&format!(".{base}")),
                None => domain == host,
            }
        })
    }

    #[test]
    fn csp_covers_every_provider_artwork_host() {
        let sources = img_sources();
        assert!(
            !sources
                .iter()
                .any(|source| source == "*" || source == "https:"),
            "img-src must stay a host allowlist, got {sources:?}"
        );

        let mut domains: Vec<&str> = Vec::new();
        domains.extend_from_slice(jamendo::ARTWORK_DOMAINS);
        domains.extend_from_slice(spotify::IMAGE_DOMAINS);
        // YouTube Music builds artwork URLs as https://i.ytimg.com/...; its
        // provider module is deliberately not modified by this check.
        domains.push("i.ytimg.com");
        // Direct YouTube Music search returns album, artist and avatar art here.
        domains.extend_from_slice(&["lh3.googleusercontent.com", "yt3.ggpht.com"]);

        for domain in domains {
            assert!(
                covers(&sources, domain),
                "img-src does not cover provider artwork host {domain}: {sources:?}"
            );
        }
    }
}
