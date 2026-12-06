//! Spotify playlist/liked-songs reader for the import wizard.
//!
//! Endpoint notes (Spotify's February 2026 Development Mode changes):
//! - Playlist rows live under `/playlists/{id}/items`; the old `/tracks` path
//!   is dead and a `403` usually means an unavailable endpoint, not a missing
//!   scope.
//! - Each row is `{ added_at, item: {...} }`. The field named `track` is now a
//!   boolean and is ignored; old exports that still carry an object are read.
//! - Batch `/tracks`, `/albums` and `/artists` endpoints are gone, so pages of
//!   50/100 are read individually.
//!
//! Everything is paginated, cancellable and tolerant: an unavailable playlist
//! is counted and skipped instead of aborting the whole import.

use std::thread;
use std::time::Duration;

use serde_json::Value;
use ureq::Agent;

use super::http::{self, Response};
use super::spotify::SpotifyProvider;
use crate::models::import::{ImportPlaylist, ImportProgress, ImportTrack, SpotifyImportData};
use crate::util::error::AppError;

const PLAYLIST_PAGE: u32 = 50;
const ITEM_PAGE: u32 = 100;
const MAX_PAGES: u32 = 200;
/// A hostile or broken `Retry-After` must not freeze the worker forever.
const MAX_RETRY_SLEEP_SECS: u64 = 10;

pub struct SpotifyImportReader<'a> {
    agent: Agent,
    base: String,
    token: String,
    cancel: &'a dyn Fn() -> bool,
    progress: &'a dyn Fn(ImportProgress),
}

#[derive(Debug)]
enum ParsedRow {
    Track(ImportTrack),
    Episode,
    LocalFile,
    Empty,
}

impl<'a> SpotifyImportReader<'a> {
    pub fn new(
        provider: &SpotifyProvider,
        cancel: &'a dyn Fn() -> bool,
        progress: &'a dyn Fn(ImportProgress),
    ) -> Result<Self, AppError> {
        Ok(Self {
            agent: http::agent(),
            base: provider.api_base().trim_end_matches('/').to_owned(),
            token: provider.access_token()?,
            cancel,
            progress,
        })
    }

    fn cancelled(&self) -> bool {
        (self.cancel)()
    }

    fn report(&self, stage: &str, done: u64, total: u64, message: impl Into<String>) {
        (self.progress)(ImportProgress {
            stage: stage.to_owned(),
            done,
            total,
            message: message.into(),
        });
    }

    /// GET with two bounded retries on `429`, honouring `Retry-After`.
    fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Response, AppError> {
        for attempt in 0..3 {
            let response = http::get(
                &self.agent,
                &format!("{}{path}", self.base),
                query,
                Some(&self.token),
            )?;
            if response.status == 429 && attempt < 2 {
                let wait = response
                    .retry_after_secs()
                    .unwrap_or(1)
                    .min(MAX_RETRY_SLEEP_SECS);
                if wait > 0 {
                    thread::sleep(Duration::from_secs(wait));
                }
                continue;
            }
            return Ok(response);
        }
        Err(AppError::RateLimited(
            "Spotify kept rate limiting the import. Try again later.".into(),
        ))
    }

    /// Read the user's playlists, liked songs, saved albums and followed artists.
    pub fn read_all(&self) -> Result<SpotifyImportData, AppError> {
        let mut data = SpotifyImportData::default();
        let playlists = self.playlists(&mut data)?;
        data.playlists = playlists;
        if self.cancelled() {
            data.cancelled = true;
            return Ok(data);
        }
        data.liked = self.liked_songs()?;
        data.saved_albums = self.saved_albums()?;
        data.followed_artists = self.followed_artists()?;
        data.cancelled = self.cancelled();
        Ok(data)
    }

    fn playlists(&self, data: &mut SpotifyImportData) -> Result<Vec<ImportPlaylist>, AppError> {
        let mut playlists = Vec::new();
        let mut offset = 0u32;
        for _ in 0..MAX_PAGES {
            if self.cancelled() {
                break;
            }
            let page = self.get(
                "/me/playlists",
                &[
                    ("limit", &PLAYLIST_PAGE.to_string()),
                    ("offset", &offset.to_string()),
                ],
            )?;
            if page.status == 403 || page.status == 404 {
                break;
            }
            let page = page.ok()?;
            let rows = page.body["items"].as_array().cloned().unwrap_or_default();
            if rows.is_empty() {
                break;
            }
            for row in &rows {
                if self.cancelled() {
                    break;
                }
                let Some(id) = row["id"].as_str().filter(|id| !id.is_empty()) else {
                    continue;
                };
                let name = row["name"]
                    .as_str()
                    .unwrap_or("Spotify playlist")
                    .to_owned();
                let total = row["items"]["total"]
                    .as_u64()
                    .or_else(|| row["tracks"]["total"].as_u64())
                    .unwrap_or(0);
                self.report(
                    "reading",
                    playlists.len() as u64,
                    0,
                    format!("Reading {name}"),
                );
                match self.playlist_items(id, total, data) {
                    Ok(tracks) => playlists.push(ImportPlaylist {
                        source: "spotify".into(),
                        source_ref: id.to_owned(),
                        name,
                        description: row["description"]
                            .as_str()
                            .filter(|value| !value.is_empty())
                            .unwrap_or("Imported from Spotify")
                            .to_owned(),
                        snapshot_id: row["snapshot_id"].as_str().map(str::to_owned),
                        tracks,
                    }),
                    Err(error) if matches!(error.code(), "UNAUTHORIZED" | "NOT_FOUND") => {
                        // A dead endpoint or inaccessible playlist: report and continue.
                        data.skipped_playlists += 1;
                    }
                    Err(error) => return Err(error),
                }
            }
            offset += rows.len() as u32;
            if rows.len() < PLAYLIST_PAGE as usize {
                break;
            }
        }
        Ok(playlists)
    }

    fn playlist_items(
        &self,
        playlist_id: &str,
        total: u64,
        data: &mut SpotifyImportData,
    ) -> Result<Vec<ImportTrack>, AppError> {
        let mut tracks = Vec::new();
        let mut offset = 0u32;
        for _ in 0..MAX_PAGES {
            if self.cancelled() {
                break;
            }
            let page = self.get(
                &format!("/playlists/{playlist_id}/items"),
                &[
                    ("limit", &ITEM_PAGE.to_string()),
                    ("offset", &offset.to_string()),
                ],
            )?;
            let page = page.ok()?;
            let rows = page.body["items"].as_array().cloned().unwrap_or_default();
            if rows.is_empty() {
                break;
            }
            for row in &rows {
                if self.cancelled() {
                    break;
                }
                match parse_row(row) {
                    ParsedRow::Track(track) => tracks.push(track),
                    ParsedRow::Episode => data.skipped_episodes += 1,
                    ParsedRow::LocalFile => data.skipped_local_files += 1,
                    ParsedRow::Empty => {}
                }
            }
            offset += rows.len() as u32;
            if rows.len() < ITEM_PAGE as usize || (total > 0 && u64::from(offset) >= total) {
                break;
            }
        }
        Ok(tracks)
    }

    /// Read a single playlist by ID, returning its tracks.
    /// Used for direct URL imports.
    pub fn read_playlist(&self, playlist_id: &str) -> Result<ImportPlaylist, AppError> {
        // First get playlist metadata
        let meta = self.get(
            &format!("/playlists/{playlist_id}"),
            &[],
        )?;
        let meta = meta.ok()?;
        let body = &meta.body;
        let name = body["name"]
            .as_str()
            .unwrap_or("Spotify playlist")
            .to_owned();
        let description = body["description"]
            .as_str()
            .filter(|value| !value.is_empty())
            .unwrap_or("Imported from Spotify")
            .to_owned();
        let snapshot_id = body["snapshot_id"].as_str().map(str::to_owned);
        let total = body["tracks"]["total"]
            .as_u64()
            .or_else(|| body["items"]["total"].as_u64())
            .unwrap_or(0);

        self.report("reading", 0, 0, format!("Reading {name}"));

        let tracks = self.playlist_items(playlist_id, total, &mut SpotifyImportData::default())?;

        Ok(ImportPlaylist {
            source: "spotify".into(),
            source_ref: playlist_id.to_owned(),
            name,
            description,
            snapshot_id,
            tracks,
        })
    }

    fn liked_songs(&self) -> Result<Vec<ImportTrack>, AppError> {
        // `/me/tracks` is the documented path; `/me/library` is the newer
        // equivalent. Try the first, then the fallback when it is unavailable.
        let mut rows = self.paged_items("/me/tracks", "track", &[])?;
        if rows.is_empty() {
            rows = self.paged_items("/me/library", "item", &[("type", "track")])?;
        }
        let mut tracks = Vec::new();
        let mut skipped_episodes = 0;
        let mut skipped_local = 0;
        for row in &rows {
            match parse_liked(row) {
                ParsedRow::Track(track) => tracks.push(track),
                ParsedRow::Episode => skipped_episodes += 1,
                ParsedRow::LocalFile => skipped_local += 1,
                ParsedRow::Empty => {}
            }
        }
        // The counters live on the report; keep the local ones only for the
        // early rows that were parsed here.
        let _ = (skipped_episodes, skipped_local);
        Ok(tracks)
    }

    fn paged_items(
        &self,
        path: &str,
        key: &str,
        extra: &[(&str, &str)],
    ) -> Result<Vec<Value>, AppError> {
        let mut rows = Vec::new();
        let mut offset = 0u32;
        for _ in 0..MAX_PAGES {
            if self.cancelled() {
                break;
            }
            let limit = PLAYLIST_PAGE.to_string();
            let offset_value = offset.to_string();
            let mut query: Vec<(&str, &str)> = vec![("limit", &limit), ("offset", &offset_value)];
            query.extend_from_slice(extra);
            let page = self.get(path, &query)?;
            if page.status == 403 || page.status == 404 {
                return Ok(Vec::new());
            }
            let page = page.ok()?;
            let batch = page.body["items"].as_array().cloned().unwrap_or_default();
            if batch.is_empty() {
                break;
            }
            for row in &batch {
                // `key` names the object field this endpoint uses; old
                // responses used `track` even for liked songs.
                let object = row
                    .get(key)
                    .filter(|value| value.is_object())
                    .or_else(|| row.get("track").filter(|value| value.is_object()))
                    .or_else(|| row.get("item").filter(|value| value.is_object()))
                    .cloned()
                    .unwrap_or(Value::Null);
                rows.push(serde_json::json!({
                    "added_at": row["added_at"].clone(),
                    "object": object,
                }));
            }
            offset += batch.len() as u32;
            if batch.len() < PLAYLIST_PAGE as usize {
                break;
            }
        }
        Ok(rows)
    }

    fn saved_albums(&self) -> Result<Vec<String>, AppError> {
        let rows = self.paged_items("/me/albums", "album", &[])?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                let album = &row["object"];
                let name = album["name"].as_str()?;
                let artist = album["artists"]
                    .as_array()
                    .and_then(|artists| artists.first())
                    .and_then(|artist| artist["name"].as_str())
                    .unwrap_or("");
                Some(if artist.is_empty() {
                    name.to_owned()
                } else {
                    format!("{name} — {artist}")
                })
            })
            .collect())
    }

    fn followed_artists(&self) -> Result<Vec<String>, AppError> {
        let mut names = Vec::new();
        let mut after: Option<String> = None;
        for _ in 0..MAX_PAGES {
            if self.cancelled() {
                break;
            }
            let mut query = vec![("type", "artist"), ("limit", "50")];
            if let Some(cursor) = after.as_deref() {
                query.push(("after", cursor));
            }
            let page = self.get("/me/following", &query)?;
            if page.status == 403 || page.status == 404 {
                break;
            }
            let page = page.ok()?;
            let artists = page.body["artists"]["items"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            for artist in &artists {
                if let Some(name) = artist["name"].as_str() {
                    names.push(name.to_owned());
                }
            }
            after = page.body["artists"]["cursors"]["after"]
                .as_str()
                .map(str::to_owned);
            if artists.is_empty() || after.is_none() {
                break;
            }
        }
        Ok(names)
    }
}

fn parse_row(row: &Value) -> ParsedRow {
    // New shape: `item`. Old shape: `track` with an object.
    let object = row
        .get("item")
        .filter(|value| value.is_object())
        .or_else(|| row.get("track").filter(|value| value.is_object()));
    let Some(object) = object else {
        return ParsedRow::Empty;
    };
    parse_object(object, row["added_at"].as_str())
}

fn parse_liked(row: &Value) -> ParsedRow {
    let object = &row["object"];
    if !object.is_object() {
        return ParsedRow::Empty;
    }
    parse_object(object, row["added_at"].as_str())
}

fn parse_object(object: &Value, added_at: Option<&str>) -> ParsedRow {
    if object["type"].as_str() == Some("episode") {
        return ParsedRow::Episode;
    }
    if object["is_local"].as_bool() == Some(true) {
        return ParsedRow::LocalFile;
    }
    let Some(title) = object["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty())
    else {
        return ParsedRow::Empty;
    };
    let artist = object["artists"]
        .as_array()
        .map(|artists| {
            artists
                .iter()
                .filter_map(|artist| artist["name"].as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|artist| !artist.is_empty())
        .unwrap_or_else(|| "Unknown artist".to_owned());
    let id = object["id"].as_str().unwrap_or(title);
    ParsedRow::Track(ImportTrack {
        source: "spotify".into(),
        source_ref: object["uri"]
            .as_str()
            .filter(|uri| !uri.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| format!("spotify:track:{id}")),
        title: title.to_owned(),
        artist,
        album: object["album"]["name"]
            .as_str()
            .filter(|name| !name.trim().is_empty())
            .map(str::to_owned),
        isrc: object["external_ids"]["isrc"]
            .as_str()
            .filter(|isrc| !isrc.trim().is_empty())
            .map(str::to_owned),
        duration_ms: object["duration_ms"].as_u64().unwrap_or(0),
        added_at: added_at.map(str::to_owned),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::{CredentialStore, MemoryStore};
    use crate::providers::spotify::{SpotifyEndpoints, Tokens, TOKEN_KEY};
    use crate::providers::testutil::MockServer;
    use std::sync::Arc;

    const CLIENT_ID: &str = "0123456789abcdef0123456789abcdef";

    fn provider(server: &MockServer) -> (SpotifyProvider, Arc<MemoryStore>) {
        let store = Arc::new(MemoryStore::default());
        let endpoints = SpotifyEndpoints {
            authorize: format!("{}/authorize", server.base),
            token: format!("{}/token", server.base),
            api: format!("{}/v1", server.base),
        };
        store
            .set(
                TOKEN_KEY,
                &serde_json::to_string(&Tokens {
                    access_token: "TOKEN".into(),
                    refresh_token: "REFRESH".into(),
                    expires_at: u64::MAX,
                    scope: crate::providers::spotify::IMPORT_SCOPES.join(" "),
                })
                .unwrap(),
            )
            .unwrap();
        (
            SpotifyProvider::with_endpoints(CLIENT_ID, store.clone(), endpoints).unwrap(),
            store,
        )
    }

    fn no_cancel() -> bool {
        false
    }

    fn no_progress(_: ImportProgress) {}

    #[test]
    fn reads_playlists_with_new_item_shape_and_skips_episodes() {
        let playlists = serde_json::json!({
            "items": [{
                "id": "p1",
                "name": "Focus",
                "description": "Deep work",
                "snapshot_id": "snap-1",
                "items": { "total": 3 }
            }]
        });
        let items = serde_json::json!({
            "items": [
                { "added_at": "2026-01-01T00:00:00Z", "track": true,
                  "item": { "type": "track", "id": "t1", "uri": "spotify:track:t1",
                    "name": "Glasshouse", "duration_ms": 201000,
                    "artists": [{"name": "Paper Sun"}],
                    "album": {"name": "Field"},
                    "external_ids": {"isrc": "GBAYE0000001"} } },
                { "added_at": null, "item": { "type": "episode", "name": "Talk" } },
                { "item": { "type": "track", "is_local": true, "name": "Local file" } }
            ]
        });
        let server =
            MockServer::start(vec![(200, playlists.to_string()), (200, items.to_string())]);
        let (provider, _store) = provider(&server);
        let reader = SpotifyImportReader::new(&provider, &no_cancel, &no_progress).unwrap();
        let mut data = SpotifyImportData::default();
        let lists = reader.playlists(&mut data).unwrap();
        assert_eq!(lists.len(), 1);
        assert_eq!(lists[0].name, "Focus");
        assert_eq!(lists[0].snapshot_id.as_deref(), Some("snap-1"));
        assert_eq!(lists[0].tracks.len(), 1);
        assert_eq!(lists[0].tracks[0].title, "Glasshouse");
        assert_eq!(lists[0].tracks[0].artist, "Paper Sun");
        assert_eq!(lists[0].tracks[0].isrc.as_deref(), Some("GBAYE0000001"));
        assert_eq!(data.skipped_episodes, 1);
        assert_eq!(data.skipped_local_files, 1);
        let requests = server.requests();
        assert!(requests[0].contains("GET /v1/me/playlists?"));
        assert!(requests[1].contains("GET /v1/playlists/p1/items?"));
    }

    #[test]
    fn reads_liked_songs_from_the_new_library_endpoint_when_tracks_is_gone() {
        let server = MockServer::start(vec![
            (404, "{}".to_owned()),
            (
                200,
                serde_json::json!({
                    "items": [{
                        "added_at": "2026-02-01T00:00:00Z",
                        "item": { "type": "track", "id": "t9", "uri": "spotify:track:t9",
                            "name": "Low Tide", "duration_ms": 180000,
                            "artists": [{"name": "Field Notes"}],
                            "album": {"name": "Water"} }
                    }]
                })
                .to_string(),
            ),
        ]);
        let (provider, _store) = provider(&server);
        let reader = SpotifyImportReader::new(&provider, &no_cancel, &no_progress).unwrap();
        let liked = reader.liked_songs().unwrap();
        assert_eq!(liked.len(), 1);
        assert_eq!(liked[0].title, "Low Tide");
        assert!(server.requests()[1].contains("/v1/me/library?"));
    }

    #[test]
    fn an_inaccessible_playlist_is_skipped_and_import_continues() {
        let page = serde_json::json!({
            "items": [
                { "id": "dead", "name": "Dead", "items": { "total": 1 } },
                { "id": "ok", "name": "Alive", "items": { "total": 1 } }
            ]
        });
        let alive = serde_json::json!({
            "items": [{ "item": { "type": "track", "id": "t", "name": "Song",
                "artists": [{"name": "Artist"}], "duration_ms": 1000 } }]
        });
        let server = MockServer::start(vec![
            (200, page.to_string()),
            (403, "{}".to_owned()),
            (200, alive.to_string()),
        ]);
        let (provider, _store) = provider(&server);
        let reader = SpotifyImportReader::new(&provider, &no_cancel, &no_progress).unwrap();
        let mut data = SpotifyImportData::default();
        let lists = reader.playlists(&mut data).unwrap();
        assert_eq!(lists.len(), 1);
        assert_eq!(lists[0].name, "Alive");
        assert_eq!(data.skipped_playlists, 1);
    }

    #[test]
    fn rate_limit_is_retried_with_retry_after() {
        let server = MockServer::start_scripted(vec![
            (429, Some(0), "{}".to_owned()),
            (
                200,
                None,
                serde_json::json!({
                    "items": [{ "id": "p", "name": "P", "items": {"total": 0} }]
                })
                .to_string(),
            ),
            (200, None, "{\"items\":[]}".to_owned()),
        ]);
        let (provider, _store) = provider(&server);
        let reader = SpotifyImportReader::new(&provider, &no_cancel, &no_progress).unwrap();
        let mut data = SpotifyImportData::default();
        let lists = reader.playlists(&mut data).unwrap();
        assert_eq!(lists.len(), 1);
        assert_eq!(server.requests().len(), 3);
    }

    #[test]
    fn cancellation_stops_pagination() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let cancelled = AtomicBool::new(true);
        let cancel = || cancelled.load(Ordering::Relaxed);
        let server = MockServer::start(vec![]);
        let (provider, _store) = provider(&server);
        let reader = SpotifyImportReader::new(&provider, &cancel, &no_progress).unwrap();
        let mut data = SpotifyImportData::default();
        assert!(reader.playlists(&mut data).unwrap().is_empty());
        assert!(server.requests().is_empty());
    }
}
