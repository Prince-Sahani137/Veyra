use rusqlite::{params, Connection};

use crate::database::queries::{fts_query, map_track, row_u64, TRACK_COLUMNS};
use crate::database::Database;
use crate::models::library::{AlbumDetails, AlbumSummary, ArtistDetails, ArtistSummary};
use crate::util::error::AppError;

pub(crate) fn artist_id(name: &str) -> String {
    format!("local-artist:{}", name)
}

pub(crate) fn album_id(artist: &str, album: &str) -> String {
    format!("local-album:{artist}:{album}")
}

impl Database {
    pub fn albums(
        &self,
        query: Option<&str>,
        sort: &str,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<AlbumSummary>, AppError> {
        let (predicate, pattern) = match query.and_then(|query| {
            let pattern = fts_query(query);
            (!pattern.is_empty()).then_some(pattern)
        }) {
            Some(pattern) => (
                "JOIN tracks_fts ON tracks_fts.rowid = t.rowid WHERE tracks_fts MATCH ?1 AND t.missing_since IS NULL",
                Some(pattern),
            ),
            None => ("WHERE t.missing_since IS NULL", None),
        };
        let order = match sort {
            "year" => {
                "year IS NULL, year DESC, t.album COLLATE NOCASE, t.album_artist COLLATE NOCASE"
            }
            "artist" => "t.album_artist COLLATE NOCASE, t.album COLLATE NOCASE",
            "recent" => "added_at DESC, t.album COLLATE NOCASE, t.album_artist COLLATE NOCASE",
            _ => "t.album COLLATE NOCASE, t.album_artist COLLATE NOCASE",
        };
        let sql = format!("SELECT {ALBUM_COLUMNS} FROM tracks t {predicate} GROUP BY t.album_artist, t.album ORDER BY {order} LIMIT ?2 OFFSET ?3");
        self.with_read_connection(|db| {
            let mut statement = db.prepare(&sql)?;
            let mut rows = if let Some(pattern) = pattern {
                statement.query(params![pattern, limit.min(10_000), offset])?
            } else {
                statement.query(params![
                    rusqlite::types::Value::Null,
                    limit.min(10_000),
                    offset
                ])?
            };
            let mut albums = Vec::new();
            while let Some(row) = rows.next()? {
                albums.push(map_album(row)?);
            }
            Ok(albums)
        })
    }

    pub fn album(&self, id: &str) -> Result<AlbumDetails, AppError> {
        self.with_read_connection(|db| {
            let (artist, album) = decode_album_id(id)?;
            let mut statement = db.prepare(&format!("SELECT {TRACK_COLUMNS} FROM tracks t WHERE t.album_artist = ?1 AND t.album = ?2 AND t.missing_since IS NULL ORDER BY t.disc_number, t.track_number, t.title COLLATE NOCASE, t.id"))?;
            let tracks = statement.query_map(params![artist, album], map_track)?.collect::<Result<Vec<_>, _>>()?;
            if tracks.is_empty() {
                return Err(AppError::not_found("Album not found"));
            }
            let summary = db.query_row(&format!("SELECT {ALBUM_COLUMNS} FROM tracks t WHERE t.album_artist = ?1 AND t.album = ?2 AND t.missing_since IS NULL GROUP BY t.album_artist, t.album"), params![artist, album], map_album)?;
            Ok(AlbumDetails { album: summary, tracks })
        })
    }

    pub fn artists(
        &self,
        query: Option<&str>,
        sort: &str,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<ArtistSummary>, AppError> {
        let (predicate, pattern) = match query.and_then(|query| {
            let pattern = fts_query(query);
            (!pattern.is_empty()).then_some(pattern)
        }) {
            Some(pattern) => (
                "JOIN tracks_fts ON tracks_fts.rowid = t.rowid WHERE tracks_fts MATCH ?1 AND t.missing_since IS NULL",
                Some(pattern),
            ),
            None => ("WHERE t.missing_since IS NULL", None),
        };
        let order = match sort {
            "recent" => "added_at DESC, t.artist COLLATE NOCASE",
            "albums" => "album_count DESC, t.artist COLLATE NOCASE",
            _ => "t.artist COLLATE NOCASE",
        };
        let sql = format!("SELECT t.artist, (SELECT artwork_hash FROM tracks art WHERE art.artist = t.artist AND art.artwork_hash IS NOT NULL AND art.missing_since IS NULL ORDER BY art.added_at, art.id LIMIT 1), COUNT(*), COUNT(DISTINCT t.album_artist || char(31) || t.album), MIN(t.added_at) AS added_at FROM tracks t {predicate} GROUP BY t.artist ORDER BY {order} LIMIT ?2 OFFSET ?3");
        self.with_read_connection(|db| {
            let mut statement = db.prepare(&sql)?;
            let mut rows = if let Some(pattern) = pattern {
                statement.query(params![pattern, limit.min(10_000), offset])?
            } else {
                statement.query(params![
                    rusqlite::types::Value::Null,
                    limit.min(10_000),
                    offset
                ])?
            };
            let mut artists = Vec::new();
            while let Some(row) = rows.next()? {
                let name: String = row.get(0)?;
                let artwork: Option<String> = row.get(1)?;
                artists.push(ArtistSummary {
                    id: artist_id(&name),
                    image_url: artwork.map(|hash| crate::util::artwork::url(&hash)),
                    genres: artist_genres(db, &name)?,
                    name,
                    track_count: row_u64(row, 2)?,
                    album_count: row_u64(row, 3)?,
                });
            }
            Ok(artists)
        })
    }

    pub fn artist(&self, id: &str) -> Result<ArtistDetails, AppError> {
        let name = decode_artist_id(id)?;
        self.with_read_connection(|db| {
            let summary = db.query_row("SELECT t.artist, (SELECT artwork_hash FROM tracks art WHERE art.artist = t.artist AND art.artwork_hash IS NOT NULL AND art.missing_since IS NULL ORDER BY art.added_at, art.id LIMIT 1), COUNT(*), COUNT(DISTINCT t.album_artist || char(31) || t.album) FROM tracks t WHERE t.artist = ?1 AND t.missing_since IS NULL GROUP BY t.artist", [name], |row| {
                let artwork: Option<String> = row.get(1)?;
                Ok(ArtistSummary {
                    id: artist_id(name),
                    name: name.to_string(),
                    image_url: artwork.map(|hash| crate::util::artwork::url(&hash)),
                    genres: Vec::new(),
                    track_count: row_u64(row, 2)?,
                    album_count: row_u64(row, 3)?,
                })
            }).map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::not_found("Artist not found"),
                error => error.into(),
            })?;
            let summary = ArtistSummary { genres: artist_genres(db, name)?, ..summary };
            let mut statement = db.prepare(&format!("SELECT {TRACK_COLUMNS} FROM tracks t WHERE t.artist = ?1 AND t.missing_since IS NULL ORDER BY t.album COLLATE NOCASE, t.disc_number, t.track_number, t.title COLLATE NOCASE, t.id"))?;
            let tracks = statement.query_map([name], map_track)?.collect::<Result<Vec<_>, _>>()?;
            let mut albums = db.prepare(&format!("SELECT {ALBUM_COLUMNS} FROM tracks t WHERE t.artist = ?1 AND t.missing_since IS NULL GROUP BY t.album_artist, t.album ORDER BY t.album COLLATE NOCASE"))?;
            let albums = albums.query_map([name], map_album)?.collect::<Result<Vec<_>, _>>()?;
            Ok(ArtistDetails { artist: summary, tracks, albums })
        })
    }
}

const ALBUM_COLUMNS: &str = "t.album, t.album_artist, MIN(t.year) AS year, MIN(t.genre) AS genre, (SELECT artwork_hash FROM tracks art WHERE art.album_artist = t.album_artist AND art.album = t.album AND art.artwork_hash IS NOT NULL AND art.missing_since IS NULL ORDER BY art.added_at, art.id LIMIT 1), MIN(t.added_at) AS added_at, COUNT(*), COALESCE(SUM(t.duration_ms), 0)";

fn map_album(row: &rusqlite::Row<'_>) -> rusqlite::Result<AlbumSummary> {
    let title: String = row.get(0)?;
    let artist: String = row.get(1)?;
    let artwork: Option<String> = row.get(4)?;
    Ok(AlbumSummary {
        id: album_id(&artist, &title),
        artist_id: artist_id(&artist),
        title,
        artist,
        year: row.get(2)?,
        genre: row.get(3)?,
        artwork_url: artwork.map(|hash| crate::util::artwork::url(&hash)),
        added_at: row.get(5)?,
        track_count: row_u64(row, 6)?,
        duration_ms: row_u64(row, 7)?,
    })
}

fn artist_genres(db: &Connection, name: &str) -> rusqlite::Result<Vec<String>> {
    let mut statement = db.prepare("SELECT DISTINCT genre FROM tracks WHERE artist = ?1 AND missing_since IS NULL AND genre IS NOT NULL AND genre != '' ORDER BY genre COLLATE NOCASE")?;
    let rows = statement.query_map([name], |row| row.get(0))?;
    rows.collect()
}

fn decode_artist_id(id: &str) -> Result<&str, AppError> {
    id.strip_prefix("local-artist:")
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Invalid artist identifier"))
}

fn decode_album_id(id: &str) -> Result<(&str, &str), AppError> {
    let value = id
        .strip_prefix("local-album:")
        .ok_or_else(|| AppError::invalid_input("Invalid album identifier"))?;
    let (artist, album) = value
        .split_once(':')
        .ok_or_else(|| AppError::invalid_input("Invalid album identifier"))?;
    if artist.is_empty() || album.is_empty() {
        return Err(AppError::invalid_input("Invalid album identifier"));
    }
    Ok((artist, album))
}
