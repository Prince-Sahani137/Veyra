//! Public Spotify playlist import: no API key, no OAuth.
//!
//! Spotify's normal playlist page is a client-rendered app, so scraping it
//! finds no tracks. The *embed* page (`/embed/playlist/<id>`) is server
//! rendered and ships the whole track list inside a `__NEXT_DATA__` JSON blob.
//! LastWave imports playlists the same way, then matches every row to a
//! playable YouTube Music track. Only public playlists work, and the embed
//! page lists at most the first 100 tracks.

use serde_json::Value;

use crate::models::import::{ImportPlaylist, ImportTrack};
use crate::providers::http::agent;
use crate::util::error::AppError;

const EMBED_URL: &str = "https://open.spotify.com/embed/playlist/";
const BROWSER_UA: &str =
    "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0";
const MAX_SHORT_LINK_HOPS: usize = 4;

/// Playlist id from any form people paste: a web link (with or without a
/// locale such as `/intl-de/`), an embed link, a `spotify:playlist:` URI or the
/// bare 22-character id. Short links need the network; see `resolve_playlist_id`.
pub fn parse_playlist_id(input: &str) -> Option<String> {
    let input = input.trim();
    if let Some(rest) = input.strip_prefix("spotify:playlist:") {
        return clean_id(rest);
    }
    if is_spotify_id(input) {
        return Some(input.to_owned());
    }
    let after_host = input
        .strip_prefix("https://")
        .or_else(|| input.strip_prefix("http://"))?;
    let (host, path) = after_host.split_once('/')?;
    if host != "open.spotify.com" && host != "play.spotify.com" {
        return None;
    }
    let mut segments = path.split('/');
    while let Some(segment) = segments.next() {
        if segment == "playlist" {
            return clean_id(segments.next()?);
        }
    }
    None
}

fn clean_id(raw: &str) -> Option<String> {
    let id = raw.split(['?', '#', '/']).next()?.trim();
    is_spotify_id(id).then(|| id.to_owned())
}

fn is_spotify_id(value: &str) -> bool {
    value.len() == 22 && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

/// `parse_playlist_id`, plus `spotify.link` / `spotify.app.link` short links,
/// which are followed one redirect at a time (the shared agent never follows
/// redirects on its own).
pub fn resolve_playlist_id(input: &str) -> Result<String, AppError> {
    if let Some(id) = parse_playlist_id(input) {
        return Ok(id);
    }
    let mut url = input.trim().to_owned();
    let is_short = |value: &str| {
        value.starts_with("https://spotify.link/")
            || value.starts_with("https://spotify.app.link/")
    };
    if !is_short(&url) {
        return Err(AppError::invalid_input(
            "Paste a public Spotify playlist link (open.spotify.com/playlist/…).",
        ));
    }
    for _ in 0..MAX_SHORT_LINK_HOPS {
        let response = agent()
            .get(&url)
            .header("User-Agent", BROWSER_UA)
            .call()
            .map_err(|error| {
                AppError::network(format!("Could not open the short link: {error}"))
            })?;
        let location = response
            .headers()
            .get("location")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        match location {
            Some(next) => {
                if let Some(id) = parse_playlist_id(&next) {
                    return Ok(id);
                }
                url = next;
            }
            None => break,
        }
    }
    Err(AppError::invalid_input(
        "That short link does not lead to a Spotify playlist.",
    ))
}

/// Fetches and parses a public playlist through its embed page.
pub fn fetch_public_playlist(playlist_id: &str) -> Result<ImportPlaylist, AppError> {
    let mut response = agent()
        .get(&format!("{EMBED_URL}{playlist_id}"))
        .header("User-Agent", BROWSER_UA)
        .header("Accept", "text/html,application/xhtml+xml")
        .call()
        .map_err(|error| AppError::network(format!("Failed to fetch the playlist: {error}")))?;
    match response.status().as_u16() {
        200 => {}
        404 => {
            return Err(AppError::not_found(
                "Playlist not found. Make sure it is public on Spotify.",
            ))
        }
        status => {
            return Err(AppError::network(format!(
                "Spotify answered with status {status}."
            )))
        }
    }
    let html = response
        .body_mut()
        .read_to_string()
        .map_err(|error| AppError::network(format!("Failed to read the playlist: {error}")))?;
    parse_embed_html(&html, playlist_id)
}

fn parse_embed_html(html: &str, playlist_id: &str) -> Result<ImportPlaylist, AppError> {
    let json = next_data(html).ok_or_else(|| {
        AppError::unavailable("Spotify's playlist page changed and could not be read.")
    })?;
    let root: Value = serde_json::from_str(json)
        .map_err(|_| AppError::unavailable("Spotify sent unreadable playlist data."))?;

    let mut tracks = Vec::new();
    collect_tracks(&root, &mut tracks);
    if tracks.is_empty() {
        return Err(AppError::not_found(
            "No tracks found. The playlist may be private, empty or not a playlist.",
        ));
    }
    let name = find_string(&root, &["name", "title"]).unwrap_or_else(|| "Spotify playlist".into());
    Ok(ImportPlaylist {
        source: "spotify".into(),
        source_ref: playlist_id.to_owned(),
        name,
        description: "Imported from Spotify".into(),
        snapshot_id: None,
        tracks,
    })
}

/// The JSON inside `<script id="__NEXT_DATA__" …>…</script>`.
fn next_data(html: &str) -> Option<&str> {
    let marker = html.find("id=\"__NEXT_DATA__\"")?;
    let open = html[marker..].find('>')? + marker + 1;
    let close = html[open..].find("</script>")? + open;
    Some(&html[open..close])
}

/// Walks the whole document for objects shaped like a track row
/// (`uri: spotify:track:…`, `title`), so a renamed wrapper does not break import.
fn collect_tracks(value: &Value, out: &mut Vec<ImportTrack>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| collect_tracks(item, out)),
        Value::Object(map) => {
            let uri = map.get("uri").and_then(Value::as_str).unwrap_or("");
            let title = map
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if uri.starts_with("spotify:track:") && !title.is_empty() {
                let artist = map
                    .get("subtitle")
                    .and_then(Value::as_str)
                    .map(|text| text.replace('\u{a0}', " ").trim().to_owned())
                    .unwrap_or_default();
                if !out.iter().any(|track| track.source_ref == uri) {
                    out.push(ImportTrack {
                        source: "spotify".into(),
                        source_ref: uri.to_owned(),
                        title: title.to_owned(),
                        artist: if artist.is_empty() {
                            "Unknown artist".into()
                        } else {
                            artist
                        },
                        album: None,
                        isrc: None,
                        duration_ms: map.get("duration").and_then(Value::as_u64).unwrap_or(0),
                        added_at: None,
                    });
                }
                return;
            }
            map.values().for_each(|child| collect_tracks(child, out));
        }
        _ => {}
    }
}

/// First string stored under one of `keys` in an object that also has a track list.
fn find_string(value: &Value, keys: &[&str]) -> Option<String> {
    match value {
        Value::Object(map) => {
            if map.contains_key("trackList") {
                for key in keys {
                    if let Some(text) = map.get(*key).and_then(Value::as_str) {
                        if !text.trim().is_empty() {
                            return Some(text.trim().to_owned());
                        }
                    }
                }
            }
            map.values().find_map(|child| find_string(child, keys))
        }
        Value::Array(items) => items.iter().find_map(|item| find_string(item, keys)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "37i9dQZF1DXcBWIGoYBM5M";

    #[test]
    fn parses_every_common_link_shape() {
        for input in [
            format!("https://open.spotify.com/playlist/{ID}?si=abc"),
            format!("https://open.spotify.com/intl-de/playlist/{ID}"),
            format!("https://open.spotify.com/embed/playlist/{ID}?utm_source=x"),
            format!("spotify:playlist:{ID}"),
            ID.to_owned(),
        ] {
            assert_eq!(parse_playlist_id(&input).as_deref(), Some(ID), "{input}");
        }
        assert_eq!(parse_playlist_id("https://example.com/playlist/abc"), None);
        assert_eq!(parse_playlist_id("https://open.spotify.com/album/x"), None);
    }

    #[test]
    fn reads_tracks_from_next_data() {
        let html = r#"<html><script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"state":{"data":{"entity":{"name":"Road trip",
        "trackList":[
          {"uri":"spotify:track:aaa","title":"Karma Police","subtitle":"Radiohead","duration":264000},
          {"uri":"spotify:track:bbb","title":"Paro","subtitle":"Aditya Rikhari,\u00a0UNPLG'd","duration":180000},
          {"uri":"spotify:track:aaa","title":"Karma Police","subtitle":"Radiohead","duration":264000}
        ]}}}}}}</script></html>"#;
        let playlist = parse_embed_html(html, ID).unwrap();
        assert_eq!(playlist.name, "Road trip");
        assert_eq!(playlist.tracks.len(), 2, "duplicates are dropped");
        assert_eq!(playlist.tracks[0].artist, "Radiohead");
        assert_eq!(playlist.tracks[0].duration_ms, 264000);
        assert_eq!(playlist.tracks[1].artist, "Aditya Rikhari, UNPLG'd");
    }

    #[test]
    fn missing_data_is_an_error_not_an_empty_playlist() {
        assert!(parse_embed_html("<html></html>", ID).is_err());
        let empty = r#"<script id="__NEXT_DATA__" type="application/json">{"props":{}}</script>"#;
        assert!(parse_embed_html(empty, ID).is_err());
    }
}
