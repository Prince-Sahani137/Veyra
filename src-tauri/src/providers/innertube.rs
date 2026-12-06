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
const MAX_RADIO_SEEDS: usize = 6;
const SHELF_TRACK_LIMIT: usize = 30;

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
    /// Each seed is a song the listener plays a lot (`title`, `artist`). It is
    /// resolved to a YouTube Music song and expanded through the song radio,
    /// which is the same mechanism behind LastWave's mood and "because you
    /// listened" shelves. YouTube's own home carousels follow. Individual
    /// failures are skipped; an error is returned only when nothing worked.
    pub fn discover(&self, seeds: &[(String, String)]) -> Result<Vec<ProviderShelf>, AppError> {
        // Each seed (search, then radio) and the home feed are independent
        // requests, so they run together instead of one after another.
        let (radios, home) = std::thread::scope(|scope| {
            let workers: Vec<_> = seeds
                .iter()
                .take(MAX_RADIO_SEEDS + 4)
                .map(|(title, artist)| scope.spawn(move || self.seed_radio(title, artist)))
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
            if shelves.len() >= MAX_RADIO_SEEDS {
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
        shelves.retain(|shelf| shelf.tracks.len() >= 3);

        match (shelves.is_empty(), first_error) {
            (true, Some(error)) => Err(error),
            _ => Ok(shelves),
        }
    }

    /// One "Because you listened to" shelf: finds the seed on YouTube Music,
    /// then loads its radio. `None` when the seed or the radio has too little.
    fn seed_radio(
        &self,
        title: &str,
        artist: &str,
    ) -> Result<Option<(String, ProviderShelf)>, AppError> {
        let query = format!("{artist} {title}");
        let Some(seed) = self.search_tracks(query.trim(), 3)?.into_iter().next() else {
            return Ok(None);
        };
        let mut tracks = self.radio(&seed.id)?;
        tracks.truncate(SHELF_TRACK_LIMIT);
        if tracks.len() < 3 {
            return Ok(None);
        }
        let shelf = ProviderShelf {
            key: format!("yt-because-{}", seed.id),
            title: format!("Because you listened to {title}"),
            subtitle: Some(format!("More like {artist}, from YouTube Music")),
            tracks,
        };
        Ok(Some((seed.id, shelf)))
    }
}
