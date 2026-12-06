//! File importers that never touch the network.
//!
//! - Spotify "Download your data" JSON (`Playlist1.json`).
//! - Exportify CSV (header names vary; the common columns are mapped).

use serde_json::Value;

use crate::models::import::{ImportPlaylist, ImportTrack};
use crate::util::error::AppError;

/// Parse a Spotify data-download JSON file with one or more playlists.
pub fn parse_json(text: &str, fallback_name: &str) -> Result<Vec<ImportPlaylist>, AppError> {
    let root: Value = serde_json::from_str(text)
        .map_err(|_| AppError::invalid_input("That file is not valid JSON."))?;
    let playlists = match &root {
        Value::Object(map) => map
            .get("playlists")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        Value::Array(rows) => rows.clone(),
        _ => Vec::new(),
    };
    if playlists.is_empty() {
        return Err(AppError::invalid_input(
            "No playlists were found. Choose Spotify's Playlist JSON export.",
        ));
    }
    let mut out = Vec::new();
    for (index, playlist) in playlists.iter().enumerate() {
        let name = playlist["name"]
            .as_str()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(fallback_name);
        let rows = playlist["items"]
            .as_array()
            .or_else(|| playlist["tracks"].as_array())
            .cloned()
            .unwrap_or_default();
        let mut tracks = Vec::new();
        for row in &rows {
            let object = row
                .get("track")
                .filter(|value| value.is_object())
                .or_else(|| row.get("item").filter(|value| value.is_object()))
                .unwrap_or(row);
            // Download exports use camelCase fields; a few tools use Spotify's
            // API names. Accept both.
            let title = object["trackName"]
                .as_str()
                .or_else(|| object["name"].as_str());
            let artist = object["artistName"]
                .as_str()
                .or_else(|| object["artist"].as_str())
                .or_else(|| artists(object));
            let Some(title) = title.filter(|title| !title.trim().is_empty()) else {
                continue;
            };
            let Some(artist) = artist.filter(|artist| !artist.trim().is_empty()) else {
                continue;
            };
            tracks.push(ImportTrack {
                source: "spotify".into(),
                source_ref: object["trackUri"]
                    .as_str()
                    .or_else(|| object["uri"].as_str())
                    .or_else(|| object["id"].as_str())
                    .map(|value| value.to_owned())
                    .unwrap_or_else(|| format!("spotify:track:{}:{}", name, tracks.len())),
                title: title.to_owned(),
                artist: artist.to_owned(),
                album: object["albumName"]
                    .as_str()
                    .or_else(|| object["album"].as_str())
                    .map(str::to_owned),
                isrc: object["isrc"].as_str().map(str::to_owned),
                duration_ms: object["durationMs"]
                    .as_u64()
                    .or_else(|| object["duration_ms"].as_u64())
                    .unwrap_or(0),
                added_at: row["addedDate"].as_str().map(str::to_owned),
            });
        }
        out.push(ImportPlaylist {
            source: "spotify".into(),
            source_ref: format!("export:{index}:{}", slug(name)),
            name: name.to_owned(),
            description: "Imported from a Spotify data export".into(),
            snapshot_id: None,
            tracks,
        });
    }
    if out.iter().all(|playlist| playlist.tracks.is_empty()) {
        return Err(AppError::invalid_input(
            "That export contains no readable songs.",
        ));
    }
    Ok(out)
}

fn artists(object: &Value) -> Option<&str> {
    // Artist fields in API-shaped rows are arrays; use the first name.
    object["artists"]
        .as_array()
        .and_then(|artists| artists.first())
        .and_then(|artist| artist["name"].as_str())
}

/// Parse one Exportify CSV into a single playlist.
pub fn parse_csv(text: &str, name: &str) -> Result<ImportPlaylist, AppError> {
    let mut records = split_records(text);
    if records.len() < 2 {
        return Err(AppError::invalid_input(
            "That CSV has no song rows. Use an Exportify export with a header row.",
        ));
    }
    let header = records.remove(0);
    let column = |names: &[&str]| {
        header.iter().position(|field| {
            let field = field.trim().to_lowercase();
            names.iter().any(|name| field == name.to_lowercase())
        })
    };
    let title = column(&["Track Name", "Title", "Name"]);
    let artist = column(&["Artist Name(s)", "Artist Name", "Artist", "Artists"]);
    let (Some(title), Some(artist)) = (title, artist) else {
        return Err(AppError::invalid_input(
            "That CSV needs 'Track Name' and 'Artist Name(s)' columns.",
        ));
    };
    let album = column(&["Album Name", "Album"]);
    let duration = column(&["Duration (ms)", "Duration ms", "Duration"]);
    let isrc = column(&["ISRC"]);
    let uri = column(&["Track URI", "URI", "Spotify URI"]);
    let added = column(&["Added At", "Added Date"]);

    let mut tracks = Vec::new();
    for row in records {
        if row.iter().all(|field| field.trim().is_empty()) {
            continue;
        }
        let get = |index: usize| row.get(index).map(String::as_str);
        let get_opt =
            |index: Option<usize>| index.and_then(|index| row.get(index)).map(String::as_str);
        let Some(title) = get(title).filter(|value| !value.trim().is_empty()) else {
            continue;
        };
        let Some(artist) = get(artist).filter(|value| !value.trim().is_empty()) else {
            continue;
        };
        tracks.push(ImportTrack {
            source: "spotify".into(),
            source_ref: get_opt(uri)
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| format!("spotify:track:csv:{name}:{}", tracks.len())),
            title: title.to_owned(),
            artist: artist.to_owned(),
            album: get_opt(album)
                .filter(|value| !value.is_empty())
                .map(str::to_owned),
            isrc: get_opt(isrc)
                .filter(|value| !value.is_empty())
                .map(str::to_owned),
            duration_ms: get_opt(duration)
                .and_then(|value| value.trim().parse::<u64>().ok())
                .unwrap_or(0),
            added_at: get_opt(added)
                .filter(|value| !value.is_empty())
                .map(str::to_owned),
        });
    }
    if tracks.is_empty() {
        return Err(AppError::invalid_input(
            "That CSV contains no readable songs.",
        ));
    }
    Ok(ImportPlaylist {
        source: "spotify".into(),
        source_ref: format!("export:csv:{}", slug(name)),
        name: name.to_owned(),
        description: "Imported from an Exportify CSV".into(),
        snapshot_id: None,
        tracks,
    })
}

fn slug(value: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for ch in value.chars().flat_map(char::to_lowercase) {
        if ch.is_alphanumeric() {
            out.push(ch);
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
    }
    out.trim_matches('-').to_owned()
}

/// RFC 4180-ish table splitter: quoted fields may contain commas, quotes and
/// newlines, and `""` is a literal quote.
fn split_records(text: &str) -> Vec<Vec<String>> {
    let mut records = Vec::new();
    let mut record = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '"' if quoted && chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => record.push(std::mem::take(&mut field)),
            '\r' if !quoted => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                record.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut record));
            }
            '\n' if !quoted => {
                record.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut record));
            }
            _ => field.push(ch),
        }
    }
    if !field.is_empty() || !record.is_empty() {
        record.push(field);
        records.push(record);
    }
    records
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spotify_download_json_shape_is_parsed() {
        let text = r#"{
          "playlists": [{
            "name": "Focus",
            "items": [
              {"track": {"trackName": "Glasshouse", "artistName": "Paper Sun",
                         "albumName": "Field", "trackUri": "spotify:track:t1"}},
              {"track": null},
              {"track": {"trackName": "Low Tide", "artistName": "Field Notes"}}
            ]
          }]
        }"#;
        let playlists = parse_json(text, "Export").unwrap();
        assert_eq!(playlists.len(), 1);
        assert_eq!(playlists[0].name, "Focus");
        assert_eq!(playlists[0].tracks.len(), 2);
        assert_eq!(playlists[0].tracks[0].source_ref, "spotify:track:t1");
        assert_eq!(playlists[0].tracks[1].album, None);
    }

    #[test]
    fn api_shaped_json_is_also_accepted() {
        let text = r#"{
          "items": [],
          "playlists": [{
            "name": "API",
            "tracks": [
              {"track": {"name": "Song", "artists": [{"name": "A"}], "duration_ms": 1234}}
            ]
          }]
        }"#;
        // `items` at the root is ignored; `playlists` wins.
        let playlists = parse_json(text, "Export").unwrap();
        assert_eq!(playlists[0].tracks[0].artist, "A");
        assert_eq!(playlists[0].tracks[0].duration_ms, 1234);
    }

    #[test]
    fn unknown_json_shape_is_reported_clearly() {
        let error = parse_json(r#"{"tracks":[]}"#, "Export").unwrap_err();
        assert_eq!(error.code(), "INVALID_INPUT");
    }

    #[test]
    fn exportify_csv_maps_varied_headers_and_quoted_fields() {
        let text = "Track Name,Artist Name(s),Album Name,Duration (ms),ISRC,Track URI\n\
                    \"Glasshouse, part 2\",Paper Sun,Field,201000,GBAYE0000001,spotify:track:t1\n\
                    Low Tide,Field Notes,Water,180000,,spotify:track:t2\n";
        let playlist = parse_csv(text, "Focus").unwrap();
        assert_eq!(playlist.name, "Focus");
        assert_eq!(playlist.tracks.len(), 2);
        assert_eq!(playlist.tracks[0].title, "Glasshouse, part 2");
        assert_eq!(playlist.tracks[0].isrc.as_deref(), Some("GBAYE0000001"));
        assert_eq!(playlist.tracks[1].duration_ms, 180_000);
    }

    #[test]
    fn csv_without_required_columns_is_rejected() {
        let error = parse_csv("Name,Album\nSong,Album\n", "x").unwrap_err();
        assert_eq!(error.code(), "INVALID_INPUT");
    }

    #[test]
    fn split_records_keeps_newlines_inside_quotes() {
        let records = split_records("a,\"b\nc\",d\r\ne,f,g");
        assert_eq!(records.len(), 2);
        assert_eq!(records[0], vec!["a", "b\nc", "d"]);
        assert_eq!(records[1], vec!["e", "f", "g"]);
    }
}
