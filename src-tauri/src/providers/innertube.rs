//! Direct YouTube Music ("InnerTube") client for browsing: search, home shelves
//! and radio. Compiled into normal builds by default.
//!
//! This is the same family of private endpoints the YouTube Music web app
//! uses, and the same approach LastWave takes for its catalogue. It needs no
//! account, no cookies and no `yt-dlp`, and it returns artists, albums and
//! full song metadata in one request. Streaming and downloads still go through
//! `yt-dlp` (see `ytmusic.rs`). Personal use only; see the YouTube Music
//! provider notes in README.md.
//!
//! The endpoints are undocumented and can change. Parsing lives in
//! `innertube_parse.rs` and is fixture-tested; this file is only transport.

use serde_json::{json, Value};
use ureq::Agent;

use super::http;
use super::innertube_parse as parse;
use super::types::{ProviderAlbum, ProviderArtist, ProviderShelf, ProviderTrack};
use crate::util::error::AppError;

const BASE: &str = "https://music.youtube.com/youtubei/v1";
/// Web client identity. YouTube accepts older versions, so this only needs an
/// occasional refresh when responses start changing shape.
const CLIENT_VERSION: &str = "1.20251201.01.00";
const USER_AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0";
/// Search "params" filters, as sent by the web app's chips.
const SONGS_FILTER: &str = "EgWKAQIIAWoKEAkQBRAKEAMQBA==";
const ALBUMS_FILTER: &str = "EgWKAQIYAWoKEAkQBRAKEAMQBA==";
const ARTISTS_FILTER: &str = "EgWKAQIgAWoKEAkQBRAKEAMQBA==";
/// Home and search pages are far larger than the default provider cap.
const MAX_BODY: u64 = 8 * 1024 * 1024;
/// How many "because you listened to" shelves one discover call builds.
const MAX_ARTIST_SHELVES: usize = 6;
const SHELF_TRACK_LIMIT: usize = 30;

/// Stable, filesystem-safe identity for an artist shelf and duplicate seeds.
fn artist_key(name: &str) -> String {
    let mut out = String::new();
    for character in name.chars() {
        if character.is_alphanumeric() {
            out.extend(character.to_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_owned()
}

pub struct InnerTube {
    agent: Agent,
}

impl Default for InnerTube {
    fn default() -> Self {
        Self::new()
    }
}

impl InnerTube {
    pub fn new() -> Self {
        Self {
            agent: http::agent(),
        }
    }

    fn call(&self, endpoint: &str, mut body: Value) -> Result<Value, AppError> {
        body["context"] = json!({
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": CLIENT_VERSION,
                "hl": "en",
            }
        });
        let url = format!("{BASE}/{endpoint}?prettyPrint=false");
        let response = http::post_json(
            &self.agent,
            &url,
            &[
                ("Origin", "https://music.youtube.com"),
                ("Referer", "https://music.youtube.com/"),
                ("User-Agent", USER_AGENT),
            ],
            &body,
            MAX_BODY,
        )?;
        match response.status {
            200..=299 => Ok(response.body),
            429 => Err(AppError::rate_limited(
                "YouTube Music is rate limiting requests. Try again in a minute.",
            )),
            status => Err(AppError::network(format!(
                "YouTube Music answered HTTP {status}."
            ))),
        }
    }

    fn search_raw(&self, text: &str, filter: &str) -> Result<Value, AppError> {
        self.call("search", json!({ "query": text, "params": filter }))
    }

    pub fn search_tracks(&self, text: &str, limit: usize) -> Result<Vec<ProviderTrack>, AppError> {
        let mut tracks = parse::parse_song_search(&self.search_raw(text, SONGS_FILTER)?);
        tracks.truncate(limit);
        Ok(tracks)
    }

    pub fn search_artists(
        &self,
        text: &str,
        limit: usize,
    ) -> Result<Vec<ProviderArtist>, AppError> {
        let mut artists = parse::parse_artist_search(&self.search_raw(text, ARTISTS_FILTER)?);
        artists.truncate(limit);
        Ok(artists)
    }

    pub fn search_albums(&self, text: &str, limit: usize) -> Result<Vec<ProviderAlbum>, AppError> {
        let mut albums = parse::parse_album_search(&self.search_raw(text, ALBUMS_FILTER)?);
        albums.truncate(limit);
        Ok(albums)
    }

    /// YouTube Music's own home carousels (quick picks, mixes, charts).
    /// Without an account these are general rather than personal.
    pub fn home(&self) -> Result<Vec<ProviderShelf>, AppError> {
        let root = self.call("browse", json!({ "browseId": "FEmusic_home" }))?;
        Ok(parse::parse_shelves(&root))
    }

    /// Songs YouTube Music considers similar to `video_id` (its song radio).
    pub fn radio(&self, video_id: &str) -> Result<Vec<ProviderTrack>, AppError> {
        if !parse::valid_id(video_id) {
            return Err(AppError::invalid_input("Invalid YouTube video id"));
        }
        let root = self.call(
            "next",
            json!({
                "videoId": video_id,
                "playlistId": format!("RDAMVM{video_id}"),
                "params": "wAEB",
                "isAudioOnly": true,
            }),
        )?;
        Ok(parse::parse_radio(&root, video_id))
    }

    /// Builds the "Made for you" rows for Home.
    ///
    /// A "Because you listened to" shelf is an artist catalogue, not a song
    /// radio: every returned track must credit the artist in the seed. YouTube's
    /// general home carousels follow separately. Individual failures are
    /// skipped; an error is returned only when nothing worked.
    pub fn discover(&self, seeds: &[(String, String)]) -> Result<Vec<ProviderShelf>, AppError> {
        // Each seed (search, then radio) and the home feed are independent
        // requests, so they run together instead of one after another.
        let (radios, home) = std::thread::scope(|scope| {
            let workers: Vec<_> = seeds
                .iter()
                .take(MAX_ARTIST_SHELVES + 4)
                .map(|(_, artist)| scope.spawn(move || self.seed_artist_shelf(artist)))
                .collect();
            let home = scope.spawn(|| self.home());
            let radios: Vec<_> = workers
                .into_iter()
                .map(|worker| {
                    worker.join().unwrap_or_else(|_| {
                        Err(AppError::internal("A YouTube Music request failed"))
                    })
                })
                .collect();
            let home = home
                .join()
                .unwrap_or_else(|_| Err(AppError::internal("A YouTube Music request failed")));
            (radios, home)
        });

        let mut shelves = Vec::new();
        let mut first_error: Option<AppError> = None;
        let mut used_seed_ids = std::collections::HashSet::new();
        for radio in radios {
            if shelves.len() >= MAX_ARTIST_SHELVES {
                break;
            }
            match radio {
                Ok(Some((seed_id, shelf))) => {
                    if used_seed_ids.insert(seed_id) {
                        shelves.push(shelf);
                    }
                }
                Ok(None) => {}
                Err(error) => {
                    first_error.get_or_insert(error);
                }
            }
        }

        match home {
            Ok(home) => shelves.extend(home.into_iter().take(10)),
            Err(error) => {
                first_error.get_or_insert(error);
            }
        }

        // The same hit often tops several radios and carousels. Show each song
        // once, in the first shelf that has it, and drop shelves left thin.
        let mut shown = std::collections::HashSet::new();
        for shelf in &mut shelves {
            shelf.tracks.retain(|track| shown.insert(track.id.clone()));
        }
        shelves.retain(|shelf| {
            if shelf.key.starts_with("yt-because-") {
                !shelf.tracks.is_empty()
            } else {
                shelf.tracks.len() >= 3
            }
        });

        match (shelves.is_empty(), first_error) {
            (true, Some(error)) => Err(error),
            _ => Ok(shelves),
        }
    }

    /// Gets a YouTube Music artist page, then falls back to a song search
    /// filtered by exact artist credits when the page shape changes.
    fn artist_tracks(&self, artist: &str) -> Result<(String, Vec<ProviderTrack>), AppError> {
        let mut artist_name = artist.trim().to_owned();
        let mut tracks = Vec::new();

        if let Ok(artists) = self.search_artists(artist, 5) {
            if let Some(found) = artists
                .into_iter()
                .find(|candidate| parse::artist_credit_matches(&candidate.name, artist))
            {
                artist_name = found.name;
                match self.call("browse", json!({ "browseId": found.id })) {
                    Ok(root) => tracks = parse::parse_artist_tracks(&root, &artist_name),
                    Err(error) => {
                        tracing::debug!(%error, artist = %artist_name, "artist page unavailable; falling back to song search")
                    }
                }
            }
        }

        if tracks.len() < 3 {
            let searched = self.search_tracks(&artist_name, SHELF_TRACK_LIMIT * 3)?;
            let mut seen: std::collections::HashSet<String> =
                tracks.iter().map(|track| track.id.clone()).collect();
            for track in searched {
                if parse::artist_credit_matches(&track.artist, &artist_name)
                    && seen.insert(track.id.clone())
                {
                    tracks.push(track);
                }
            }
        }

        tracks.truncate(SHELF_TRACK_LIMIT);
        Ok((artist_name, tracks))
    }

    /// One "Because you listened to" shelf. Only songs credited to the seed
    /// artist are included; neighbouring artists belong in Quick Picks instead.
    fn seed_artist_shelf(&self, artist: &str) -> Result<Option<(String, ProviderShelf)>, AppError> {
        if artist.trim().is_empty() {
            return Ok(None);
        }
        let (artist_name, tracks) = self.artist_tracks(artist)?;
        if tracks.is_empty() {
            return Ok(None);
        }

        let artist_key = artist_key(&artist_name);
        let shelf = ProviderShelf {
            key: format!("yt-because-{artist_key}"),
            title: format!("Because you listened to {artist_name}"),
            subtitle: Some(artist_name),
            tracks,
        };
        Ok(Some((artist_key, shelf)))
    }
}
