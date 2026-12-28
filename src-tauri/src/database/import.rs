//! Persistence for imported playlists.
//!
//! A Spotify/file playlist becomes a normal Veyra playlist, linked back through
//! `playlists.source_ref`. Each candidate row is also stored in
//! `imported_items`, including the ones that did not resolve, so the playlist
//! page can show them and offer "Find a match".

use rusqlite::{params, OptionalExtension};

use crate::database::social::{new_playlist_id, playlist_by_id, precise_timestamp};
use crate::database::Database;
use crate::models::import::ImportedItem;
use crate::models::library::Playlist;
use crate::util::error::AppError;

/// One row ready to store after matching.
#[derive(Debug, Clone)]
pub struct ResolvedImportItem {
    pub position: u32,
    pub source: String,
    pub source_ref: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub isrc: Option<String>,
    pub duration_ms: u64,
    /// `local`, `jamendo`, `ytmusic` or `unmatched`.
    pub resolved_kind: String,
    /// `PlayRef` JSON for matched rows.
    pub resolved_ref: Option<String>,
}

impl Database {
    /// Find or create the Veyra playlist for an external source reference.
    pub fn upsert_import_playlist(
        &self,
        source: &str,
        source_ref: &str,
        name: &str,
        description: &str,
        snapshot_id: Option<&str>,
    ) -> Result<Playlist, AppError> {
        self.with_connection(|db| {
            let existing: Option<String> = db
                .query_row(
                    "SELECT id FROM playlists WHERE source = ?1 AND source_ref = ?2",
                    params![source, source_ref],
                    |row| row.get(0),
                )
                .optional()?;
            let now = precise_timestamp();
            if let Some(id) = existing {
                db.execute(
                    "UPDATE playlists SET name = ?2, description = ?3, snapshot_id = ?4, updated_at = ?5 WHERE id = ?1",
                    params![id, name, description, snapshot_id, now],
                )?;
                return playlist_by_id(db, &id);
            }
            let id = new_playlist_id(db, name, &now)?;
            db.execute(
                "INSERT INTO playlists(id, name, description, created_at, updated_at, source, source_ref, snapshot_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![id, name, description, now, now, source, source_ref, snapshot_id],
            )?;
            playlist_by_id(db, &id)
        })
    }
    /// Replace the imported rows for a playlist, keeping the playlist itself
    /// and any manual track edits.
    pub fn replace_imported_items(
        &self,
        playlist_id: &str,
        items: &[ResolvedImportItem],
    ) -> Result<(), AppError> {
        self.with_connection(|db| {
            let transaction = db.transaction()?;
            transaction.execute(
                "DELETE FROM imported_items WHERE playlist_id = ?1",
                [playlist_id],
            )?;
            let now = precise_timestamp();
            for item in items {
                let id = format!("{playlist_id}:{}", item.position);
                transaction.execute(
                    "INSERT INTO imported_items(id, playlist_id, position, source, source_ref, title, artist, album, isrc, duration_ms, resolved_kind, resolved_ref, matched_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        id,
                        playlist_id,
                        item.position as i64,
                        item.source,
                        item.source_ref,
                        item.title,
                        item.artist,
                        item.album,
                        item.isrc,
                        item.duration_ms as i64,
                        item.resolved_kind,
                        item.resolved_ref,
                        (item.resolved_kind != "unmatched").then(|| now.clone()),
                    ],
                )?;
            }
            transaction.commit()?;
            Ok(())
        })
    }

    /// Rows for a playlist, matched and unmatched, in import order.
    pub fn imported_items(&self, playlist_id: &str) -> Result<Vec<ImportedItem>, AppError> {
        self.with_read_connection(|db| {
            let mut statement = db.prepare(
                "SELECT id, playlist_id, position, source, source_ref, title, artist, album, isrc, duration_ms, resolved_kind, resolved_ref
                 FROM imported_items WHERE playlist_id = ?1 ORDER BY position, id",
            )?;
            let rows = statement.query_map([playlist_id], |row| {
                Ok(ImportedItem {
                    id: row.get(0)?,
                    playlist_id: row.get(1)?,
                    position: row.get(2)?,
                    source: row.get(3)?,
                    source_ref: row.get(4)?,
                    title: row.get(5)?,
                    artist: row.get(6)?,
                    album: row.get(7)?,
                    isrc: row.get(8)?,
                    duration_ms: row.get::<_, i64>(9)? as u64,
                    resolved_kind: row.get(10)?,
                    resolved_ref: row.get(11)?,
                })
            })?;
            let mut items = Vec::new();
            for row in rows {
                items.push(row?);
            }
            Ok(items)
        })
    }

    /// Link locally matched tracks into the playlist without disturbing manual
    /// order. Returns how many rows were newly added.
    pub fn link_imported_tracks(
        &self,
        playlist_id: &str,
        track_ids: &[String],
    ) -> Result<u64, AppError> {
        self.with_connection(|db| {
            let transaction = db.transaction()?;
            let mut added = 0u64;
            for track_id in track_ids {
                // Imported ids can refer to rows that were deleted since the scan.
                let exists: bool = transaction.query_row(
                    "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)",
                    [track_id],
                    |row| row.get(0),
                )?;
                if !exists {
                    continue;
                }
                added += transaction.execute(
                    "INSERT INTO playlist_tracks(playlist_id, track_id, position)
                     VALUES (?1, ?2, COALESCE((SELECT MAX(position) + 1 FROM playlist_tracks WHERE playlist_id = ?1), 0))
                     ON CONFLICT(playlist_id, track_id) DO NOTHING",
                    params![playlist_id, track_id],
                )? as u64;
            }
            if added > 0 {
                transaction.execute(
                    "UPDATE playlists SET updated_at = ?2 WHERE id = ?1",
                    params![playlist_id, precise_timestamp()],
                )?;
            }
            transaction.commit()?;
            Ok(added)
        })
    }

    /// External source metadata for a playlist, if it was imported.
    pub fn playlist_import_source(
        &self,
        playlist_id: &str,
    ) -> Result<Option<(String, String, Option<String>)>, AppError> {
        self.with_read_connection(|db| {
            Ok(db
                .query_row(
                    "SELECT source, source_ref, snapshot_id FROM playlists WHERE id = ?1 AND source_ref IS NOT NULL",
                    [playlist_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(position: u32, kind: &str) -> ResolvedImportItem {
        ResolvedImportItem {
            position,
            source: "spotify".into(),
            source_ref: format!("spotify:track:{position}"),
            title: format!("Song {position}"),
            artist: "Artist".into(),
            album: Some("Album".into()),
            isrc: None,
            duration_ms: 180_000,
            resolved_kind: kind.into(),
            resolved_ref: (kind != "unmatched")
                .then(|| "{\"kind\":\"local\",\"trackId\":\"x\"}".into()),
        }
    }

    #[test]
    fn upsert_is_idempotent_and_reimport_replaces_items() {
        let database = Database::in_memory().expect("database");
        let first = database
            .upsert_import_playlist("spotify", "p1", "Focus", "Deep work", Some("snap-1"))
            .unwrap();
        let second = database
            .upsert_import_playlist(
                "spotify",
                "p1",
                "Focus renamed",
                "Deep work",
                Some("snap-2"),
            )
            .unwrap();
        assert_eq!(first.id, second.id);
        assert_eq!(second.name, "Focus renamed");
        assert_eq!(
            database.playlist_import_source(&first.id).unwrap(),
            Some(("spotify".into(), "p1".into(), Some("snap-2".into())))
        );

        database
            .replace_imported_items(&first.id, &[item(0, "local"), item(1, "unmatched")])
            .unwrap();
        let items = database.imported_items(&first.id).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[1].resolved_kind, "unmatched");
        assert!(items[1].resolved_ref.is_none());

        database
            .replace_imported_items(&first.id, &[item(0, "jamendo")])
            .unwrap();
        let items = database.imported_items(&first.id).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].resolved_kind, "jamendo");
    }

    #[test]
    fn linking_tracks_skips_missing_rows_and_duplicates() {
        let database = Database::in_memory().expect("database");
        database
            .with_connection(|db| {
                db.execute_batch(
                    "INSERT INTO folders(path) VALUES ('/music');
                     INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, added_at, updated_at)
                     VALUES ('t1', '/music/t1.flac', '/music', 1, 1, 'One', 'A', 'B', 'A', 'now', 'now');",
                )?;
                Ok(())
            })
            .unwrap();
        let playlist = database
            .upsert_import_playlist("spotify", "p2", "P", "", None)
            .unwrap();
        assert_eq!(
            database
                .link_imported_tracks(&playlist.id, &["t1".into(), "missing".into()])
                .unwrap(),
            1
        );
        assert_eq!(
            database
                .link_imported_tracks(&playlist.id, &["t1".into()])
                .unwrap(),
            0
        );
    }
}
