use rusqlite::OptionalExtension;

use crate::database::Database;
use crate::models::library::{LibraryFolder, LibraryStats, LibraryTrack, TrackFilter};
use crate::util::error::AppError;

pub(crate) fn timestamp() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .to_string()
}

impl Database {
    pub fn setting(&self, key: &str) -> Result<Option<String>, AppError> {
        self.with_read_connection(|db| {
            db.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(Into::into)
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute(
                "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                rusqlite::params![key, value],
            )?;
            Ok(())
        })
    }

    pub fn delete_setting(&self, key: &str) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute("DELETE FROM settings WHERE key = ?1", [key])?;
            Ok(())
        })
    }

    pub fn add_folder(&self, path: &str) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute(
                "INSERT INTO folders(path) VALUES (?1) ON CONFLICT(path) DO NOTHING",
                [path],
            )?;
            Ok(())
        })
    }

    pub fn remove_folder(&self, path: &str) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute("DELETE FROM folders WHERE path = ?1", [path])?;
            Ok(())
        })
    }

    pub fn folders(&self) -> Result<Vec<LibraryFolder>, AppError> {
        self.with_read_connection(|db| {
            let mut statement = db.prepare("SELECT f.path, COUNT(t.id), f.last_scan_at, f.status FROM folders f LEFT JOIN tracks t ON t.folder_path = f.path AND t.missing_since IS NULL GROUP BY f.path ORDER BY f.path")?;
            let rows = statement.query_map([], |row| Ok(LibraryFolder { path: row.get(0)?, track_count: row_u64(row, 1)?, last_scan_at: row.get(2)?, status: row.get(3)? }))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
    }

    pub fn stats(&self) -> Result<LibraryStats, AppError> {
        self.with_read_connection(|db| {
            Ok(db.query_row("SELECT COUNT(*), COUNT(DISTINCT album_artist || char(31) || album), COUNT(DISTINCT artist), COALESCE(SUM(duration_ms), 0) FROM tracks WHERE missing_since IS NULL", [], |row| Ok(LibraryStats { tracks: row_u64(row, 0)?, albums: row_u64(row, 1)?, artists: row_u64(row, 2)?, duration_ms: row_u64(row, 3)?, folders: 0 })).map(|mut stats| { stats.folders = db.query_row("SELECT COUNT(*) FROM folders", [], |row| row_u64(row, 0)).unwrap_or(0); stats })?)
        })
    }

    pub fn list_tracks(
        &self,
        query: Option<&str>,
        sort: &str,
        page: u32,
        page_size: u32,
    ) -> Result<Vec<LibraryTrack>, AppError> {
        self.search_tracks(query, None, sort, page, page_size)
    }

    pub fn search_tracks(
        &self,
        query: Option<&str>,
        filter: Option<&TrackFilter>,
        sort: &str,
        page: u32,
        page_size: u32,
    ) -> Result<Vec<LibraryTrack>, AppError> {
        let page_size = page_size.clamp(1, 10_000);
        let offset = page.saturating_sub(1).saturating_mul(page_size);
        let order = match sort {
            "artist" => "t.artist COLLATE NOCASE, t.album COLLATE NOCASE, t.disc_number, t.track_number, t.title COLLATE NOCASE, t.id",
            "album" => "t.album COLLATE NOCASE, t.album_artist COLLATE NOCASE, t.disc_number, t.track_number, t.title COLLATE NOCASE, t.id",
            "duration" => "t.duration_ms DESC, t.title COLLATE NOCASE, t.id",
            "recent" if filter.is_some_and(|filter| filter.liked == Some(true)) => "liked.liked_at DESC, t.title COLLATE NOCASE, t.id",
            "recent" => "t.added_at DESC, t.title COLLATE NOCASE, t.id",
            "plays" => "t.play_count DESC, t.title COLLATE NOCASE, t.id",
            "last_played" => "t.last_played_at IS NULL, t.last_played_at DESC, t.title COLLATE NOCASE, t.id",
            "year" => "t.year IS NULL, t.year DESC, t.title COLLATE NOCASE, t.id",
            _ => "t.title COLLATE NOCASE, t.artist COLLATE NOCASE, t.id",
        };
        let mut predicates: Vec<String> = vec!["t.missing_since IS NULL".into()];
        let mut values = Vec::new();
        let mut sql = format!("SELECT {TRACK_COLUMNS} FROM tracks t");
        let query = query.and_then(|query| {
            let pattern = fts_query(query);
            (!pattern.is_empty()).then_some(pattern)
        });
        if let Some(pattern) = &query {
            sql.push_str(" JOIN tracks_fts ON tracks_fts.rowid = t.rowid");
            predicates.push("tracks_fts MATCH ?".into());
            values.push(rusqlite::types::Value::Text(pattern.clone()));
        }
        if let Some(filter) = filter {
            for (column, value) in [
                ("t.artist", filter.artist.as_ref()),
                ("t.album", filter.album.as_ref()),
                ("t.album_artist", filter.album_artist.as_ref()),
                ("t.genre", filter.genre.as_ref()),
            ] {
                if let Some(value) = value {
                    predicates.push(format!("{column} = ?"));
                    values.push(rusqlite::types::Value::Text(value.clone()));
                }
            }
            if let Some(year) = filter.year {
                predicates.push("t.year = ?".into());
                values.push(rusqlite::types::Value::Integer(i64::from(year)));
            }
            if filter.liked == Some(true) {
                sql.push_str(" JOIN liked_tracks liked ON liked.track_id = t.id");
            }
            if filter.queue_only == Some(true) {
                sql.push_str(" JOIN (SELECT DISTINCT track_id FROM queue_entries) queued ON queued.track_id = t.id");
            }
            if let Some(ids) = &filter.ids {
                if ids.is_empty() {
                    return Ok(Vec::new());
                }
                let placeholders = vec!["?"; ids.len()].join(",");
                predicates.push(format!("t.id IN ({placeholders})"));
                values.extend(ids.iter().cloned().map(rusqlite::types::Value::Text));
            }
        }
        sql.push_str(" WHERE ");
        sql.push_str(&predicates.join(" AND "));
        sql.push_str(&format!(" ORDER BY {order} LIMIT ? OFFSET ?"));
        values.push(rusqlite::types::Value::Integer(i64::from(page_size)));
        values.push(rusqlite::types::Value::Integer(i64::from(offset)));
        self.with_read_connection(|db| {
            let mut statement = db.prepare(&sql)?;
            let tracks = statement
                .query_map(rusqlite::params_from_iter(values), map_track)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(tracks)
        })
    }

    pub fn track(&self, track_id: &str) -> Result<LibraryTrack, AppError> {
        self.with_read_connection(|db| {
            db.query_row(
                &format!("SELECT {TRACK_COLUMNS} FROM tracks t WHERE t.id = ?1"),
                [track_id],
                map_track,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::not_found("Track not found"),
                error => error.into(),
            })
        })
    }

    /// Fetches many library tracks in batched `IN` queries. Used when a play
    /// context replaces the queue, where one query per row turned a large
    /// library click into thousands of round-trips through the database mutex.
    pub fn tracks_by_ids(
        &self,
        track_ids: &[String],
    ) -> Result<std::collections::HashMap<String, LibraryTrack>, AppError> {
        let mut unique = std::collections::HashSet::with_capacity(track_ids.len());
        let ids: Vec<&str> = track_ids
            .iter()
            .map(String::as_str)
            .filter(|id| unique.insert(*id))
            .collect();
        let mut tracks = std::collections::HashMap::with_capacity(ids.len());
        if ids.is_empty() {
            return Ok(tracks);
        }
        self.with_read_connection(|db| {
            for chunk in ids.chunks(500) {
                let placeholders = vec!["?"; chunk.len()].join(",");
                let mut statement = db.prepare(&format!(
                    "SELECT {TRACK_COLUMNS} FROM tracks t WHERE t.id IN ({placeholders})"
                ))?;
                let rows = statement
                    .query_map(rusqlite::params_from_iter(chunk.iter().copied()), map_track)?;
                for row in rows {
                    let track = row?;
                    tracks.insert(track.id.clone(), track);
                }
            }
            Ok(())
        })?;
        Ok(tracks)
    }
}

pub(super) fn fts_query(query: &str) -> String {
    query
        .split_whitespace()
        .map(|part| format!("\"{}\"*", part.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" AND ")
}

pub(super) const TRACK_COLUMNS: &str = "t.id, t.title, t.artist, t.album, t.album_artist, t.track_number, t.disc_number, t.year, t.genre, t.duration_ms, t.path, t.artwork_hash, t.added_at, t.updated_at, t.play_count, t.last_played_at";

pub(super) fn row_u64(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<u64> {
    let value: i64 = row.get(index)?;
    u64::try_from(value).map_err(|_| {
        rusqlite::Error::FromSqlConversionFailure(
            index,
            rusqlite::types::Type::Integer,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "negative unsigned database value",
            )),
        )
    })
}

pub(super) fn map_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<LibraryTrack> {
    let artwork_hash: Option<String> = row.get(11)?;
    Ok(LibraryTrack {
        id: row.get(0)?,
        title: row.get(1)?,
        artist: row.get(2)?,
        album: row.get(3)?,
        album_artist: row.get(4)?,
        track_number: row.get(5)?,
        disc_number: row.get(6)?,
        year: row.get(7)?,
        genre: row.get(8)?,
        duration_ms: row_u64(row, 9)?,
        path: row.get(10)?,
        artwork_url: artwork_hash.map(|hash| crate::util::artwork::url(&hash)),
        added_at: row.get(12)?,
        updated_at: row.get(13)?,
        play_count: row_u64(row, 14)?,
        last_played_at: row.get(15)?,
    })
}
