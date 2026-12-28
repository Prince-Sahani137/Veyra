use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::database::queries::{map_track, TRACK_COLUMNS};
use crate::database::Database;
use crate::models::library::{LibraryTrack, Playlist};
use crate::util::error::AppError;

impl Database {
    pub fn liked_tracks(&self) -> Result<Vec<LibraryTrack>, AppError> {
        self.with_read_connection(|db| {
            let sql = format!(
                "SELECT {TRACK_COLUMNS} FROM liked_tracks l JOIN tracks t ON t.id = l.track_id WHERE t.missing_since IS NULL ORDER BY l.liked_at DESC, t.title COLLATE NOCASE, t.artist COLLATE NOCASE, t.id"
            );
            let mut statement = db.prepare(&sql)?;
            let tracks = statement
                .query_map([], map_track)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(tracks)
        })
    }

    /// Adds or removes a like and returns the resulting liked state.
    pub fn toggle_liked_track(&self, track_id: &str) -> Result<bool, AppError> {
        self.with_connection(|db| {
            ensure_track_exists(db, track_id)?;
            let transaction = db.transaction()?;
            let liked = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM liked_tracks WHERE track_id = ?1)",
                [track_id],
                |row| row.get::<_, bool>(0),
            )?;
            if liked {
                transaction.execute("DELETE FROM liked_tracks WHERE track_id = ?1", [track_id])?;
            } else {
                transaction.execute(
                    "INSERT INTO liked_tracks(track_id, liked_at) VALUES (?1, ?2)",
                    params![track_id, precise_timestamp()],
                )?;
            }
            transaction.commit()?;
            Ok(!liked)
        })
    }

    pub fn playlists(&self) -> Result<Vec<Playlist>, AppError> {
        self.with_read_connection(|db| {
            let mut statement = db.prepare(
                "SELECT id, name, description, created_at, updated_at FROM playlists ORDER BY created_at, name COLLATE NOCASE, id",
            )?;
            let mut rows = statement.query([])?;
            let mut playlists = Vec::new();
            while let Some(row) = rows.next()? {
                playlists.push(playlist_from_row(db, row)?);
            }
            Ok(playlists)
        })
    }

    pub fn create_playlist(&self, name: &str, description: &str) -> Result<Playlist, AppError> {
        self.with_connection(|db| {
            let now = precise_timestamp();
            let id = new_playlist_id(db, name, &now)?;
            db.execute(
                "INSERT INTO playlists(id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, name, description, now, now],
            )?;
            playlist_by_id(db, &id)
        })
    }

    pub fn delete_playlist(&self, playlist_id: &str) -> Result<(), AppError> {
        self.with_connection(|db| {
            ensure_playlist_exists(db, playlist_id)?;
            db.execute("DELETE FROM playlists WHERE id = ?1", [playlist_id])?;
            Ok(())
        })
    }

    pub fn update_playlist(
        &self,
        playlist_id: &str,
        name: &str,
        description: &str,
    ) -> Result<Playlist, AppError> {
        self.with_connection(|db| {
            let changed = db.execute(
                "UPDATE playlists SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
                params![playlist_id, name, description, precise_timestamp()],
            )?;
            if changed == 0 {
                return Err(AppError::not_found("Playlist not found"));
            }
            playlist_by_id(db, playlist_id)
        })
    }

    /// Moves one track within a playlist and rewrites every position so the
    /// order stays dense even after repeated moves or removals.
    pub fn reorder_playlist_track(
        &self,
        playlist_id: &str,
        from: usize,
        to: usize,
    ) -> Result<Playlist, AppError> {
        self.with_connection(|db| {
            ensure_playlist_exists(db, playlist_id)?;
            let mut track_ids = playlist_track_ids(db, playlist_id)?;
            if from >= track_ids.len() || to >= track_ids.len() {
                return Err(AppError::invalid_input(
                    "Playlist position is out of range",
                ));
            }
            if from == to {
                return playlist_by_id(db, playlist_id);
            }
            let moved = track_ids.remove(from);
            track_ids.insert(to, moved);
            let transaction = db.transaction()?;
            for (position, track_id) in track_ids.iter().enumerate() {
                transaction.execute(
                    "UPDATE playlist_tracks SET position = ?3 WHERE playlist_id = ?1 AND track_id = ?2",
                    params![playlist_id, track_id, position as i64],
                )?;
            }
            transaction.execute(
                "UPDATE playlists SET updated_at = ?2 WHERE id = ?1",
                params![playlist_id, precise_timestamp()],
            )?;
            transaction.commit()?;
            playlist_by_id(db, playlist_id)
        })
    }

    pub fn add_playlist_track(
        &self,
        playlist_id: &str,
        track_id: &str,
    ) -> Result<Playlist, AppError> {
        self.with_connection(|db| {
            ensure_playlist_exists(db, playlist_id)?;
            ensure_track_exists(db, track_id)?;
            let transaction = db.transaction()?;
            let inserted = transaction.execute(
                "INSERT INTO playlist_tracks(playlist_id, track_id, position) VALUES (?1, ?2, COALESCE((SELECT MAX(position) + 1 FROM playlist_tracks WHERE playlist_id = ?1), 0)) ON CONFLICT(playlist_id, track_id) DO NOTHING",
                params![playlist_id, track_id],
            )?;
            if inserted > 0 {
                transaction.execute(
                    "UPDATE playlists SET updated_at = ?2 WHERE id = ?1",
                    params![playlist_id, precise_timestamp()],
                )?;
            }
            transaction.commit()?;
            playlist_by_id(db, playlist_id)
        })
    }

    pub fn remove_playlist_track(
        &self,
        playlist_id: &str,
        track_id: &str,
    ) -> Result<Playlist, AppError> {
        self.with_connection(|db| {
            ensure_playlist_exists(db, playlist_id)?;
            ensure_track_exists(db, track_id)?;
            let transaction = db.transaction()?;
            let removed = transaction.execute(
                "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2",
                params![playlist_id, track_id],
            )?;
            if removed > 0 {
                transaction.execute(
                    "UPDATE playlists SET updated_at = ?2 WHERE id = ?1",
                    params![playlist_id, precise_timestamp()],
                )?;
            }
            transaction.commit()?;
            playlist_by_id(db, playlist_id)
        })
    }
}

fn playlist_from_row(db: &Connection, row: &rusqlite::Row<'_>) -> rusqlite::Result<Playlist> {
    let id: String = row.get(0)?;
    let track_ids = playlist_track_ids(db, &id)?;
    let imported_count: i64 = db.query_row(
        "SELECT COUNT(*) FROM imported_items WHERE playlist_id = ?1",
        [&id],
        |count_row| count_row.get(0),
    )?;
    Ok(Playlist {
        id,
        name: row.get(1)?,
        description: row.get(2)?,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
        track_ids,
        imported_count: imported_count.max(0) as u64,
    })
}

pub(crate) fn playlist_by_id(db: &Connection, id: &str) -> Result<Playlist, AppError> {
    db.query_row(
        "SELECT id, name, description, created_at, updated_at FROM playlists WHERE id = ?1",
        [id],
        |row| playlist_from_row(db, row),
    )
    .map_err(|error| match error {
        rusqlite::Error::QueryReturnedNoRows => AppError::not_found("Playlist not found"),
        error => error.into(),
    })
}

fn playlist_track_ids(db: &Connection, playlist_id: &str) -> rusqlite::Result<Vec<String>> {
    let mut statement = db.prepare(
        "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position, track_id",
    )?;
    let ids = statement
        .query_map([playlist_id], |row| row.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ids)
}

fn ensure_track_exists(db: &Connection, track_id: &str) -> Result<(), AppError> {
    let exists = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)",
        [track_id],
        |row| row.get::<_, bool>(0),
    )?;
    if exists {
        Ok(())
    } else {
        Err(AppError::not_found("Track not found"))
    }
}

fn ensure_playlist_exists(db: &Connection, playlist_id: &str) -> Result<(), AppError> {
    let exists = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM playlists WHERE id = ?1)",
        [playlist_id],
        |row| row.get::<_, bool>(0),
    )?;
    if exists {
        Ok(())
    } else {
        Err(AppError::not_found("Playlist not found"))
    }
}

/// Microsecond precision keeps writes ordered even within the same second.
pub(crate) fn precise_timestamp() -> String {
    let micros = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros();
    micros.to_string()
}

pub(crate) fn new_playlist_id(
    db: &Connection,
    name: &str,
    created_at: &str,
) -> Result<String, AppError> {
    // A random component prevents an identical name created in the same
    // microsecond from colliding without requiring a UUID dependency.
    let random: i64 = db.query_row("SELECT abs(random())", [], |row| row.get(0))?;
    let mut hasher = Sha256::new();
    hasher.update(name.as_bytes());
    hasher.update([0]);
    hasher.update(created_at.as_bytes());
    hasher.update([0]);
    hasher.update(random.to_le_bytes());
    Ok(hex::encode(hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(database: &Database, id: &str, title: &str) {
        database
            .with_connection(|db| {
                db.execute("INSERT INTO folders(path) VALUES (?1) ON CONFLICT(path) DO NOTHING", ["/music"])?;
                db.execute(
                    "INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, added_at, updated_at) VALUES (?1, ?2, '/music', 1, 1, ?3, 'Artist', 'Album', 'Artist', '1', '1')",
                    params![id, format!("/music/{id}.flac"), title],
                )?;
                Ok(())
            })
            .expect("insert track");
    }

    #[test]
    fn social_operations_persist_order_and_reject_invalid_references() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let path = directory.path().join("social.sqlite3");
        let playlist_id;
        {
            let database = Database::open(&path).expect("open database");
            track(&database, "one", "First");
            track(&database, "two", "Second");
            track(&database, "three", "Third");

            assert!(database.toggle_liked_track("one").expect("like first"));
            assert!(database.toggle_liked_track("two").expect("like second"));
            assert_eq!(
                database
                    .liked_tracks()
                    .expect("liked tracks")
                    .iter()
                    .map(|track| track.id.as_str())
                    .collect::<Vec<_>>(),
                ["two", "one"]
            );
            assert!(!database.toggle_liked_track("one").expect("unlike first"));
            assert!(database
                .toggle_liked_track("one")
                .expect("like first again"));

            let playlist = database
                .create_playlist("Evening", "A personal selection")
                .expect("create playlist");
            playlist_id = playlist.id.clone();
            assert!(!playlist_id.is_empty());
            assert_eq!(playlist.name, "Evening");
            assert_eq!(playlist.description, "A personal selection");
            assert!(playlist.track_ids.is_empty());

            let playlist = database
                .add_playlist_track(&playlist_id, "one")
                .expect("add first track");
            assert_eq!(playlist.track_ids, ["one"]);
            let playlist = database
                .add_playlist_track(&playlist_id, "two")
                .expect("add second track");
            assert_eq!(playlist.track_ids, ["one", "two"]);
            let duplicate = database
                .add_playlist_track(&playlist_id, "one")
                .expect("duplicate is idempotent");
            assert_eq!(duplicate.track_ids, ["one", "two"]);

            let membership_count: i64 = database
                .with_connection(|db| {
                    Ok(db.query_row(
                        "SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = ?1",
                        [&playlist_id],
                        |row| row.get(0),
                    )?)
                })
                .expect("membership count");
            assert_eq!(membership_count, 2);

            let missing_track = database
                .add_playlist_track(&playlist_id, "missing")
                .expect_err("missing track must fail");
            assert_eq!(missing_track.code(), "NOT_FOUND");
            assert!(database.toggle_liked_track("missing").is_err());
            assert!(database.add_playlist_track("missing", "one").is_err());

            let playlist = database
                .remove_playlist_track(&playlist_id, "one")
                .expect("remove first track");
            assert_eq!(playlist.track_ids, ["two"]);
            let playlist = database
                .add_playlist_track(&playlist_id, "one")
                .expect("append removed track");
            assert_eq!(playlist.track_ids, ["two", "one"]);
        }

        let reopened = Database::open(&path).expect("reopen database");
        assert_eq!(
            reopened.playlists().expect("persisted playlists")[0].track_ids,
            ["two", "one"]
        );
        assert_eq!(reopened.liked_tracks().expect("persisted likes").len(), 2);
        reopened.delete_playlist(&playlist_id).expect("delete");
        assert!(reopened.playlists().expect("empty playlists").is_empty());
        assert_eq!(
            reopened
                .delete_playlist(&playlist_id)
                .expect_err("deleted")
                .code(),
            "NOT_FOUND"
        );
    }

    #[test]
    fn playlist_tracks_reorder_and_rename() {
        let database = Database::in_memory().expect("database");
        for (id, title) in [("one", "First"), ("two", "Second"), ("three", "Third")] {
            track(&database, id, title);
        }
        let playlist = database.create_playlist("Mix", "").expect("playlist");
        for id in ["one", "two", "three"] {
            database
                .add_playlist_track(&playlist.id, id)
                .expect("member");
        }
        let moved = database
            .reorder_playlist_track(&playlist.id, 2, 0)
            .expect("reorder");
        assert_eq!(moved.track_ids, ["three", "one", "two"]);
        assert_eq!(
            database
                .reorder_playlist_track(&playlist.id, 9, 0)
                .expect_err("out of range")
                .code(),
            "INVALID_INPUT"
        );
        let renamed = database
            .update_playlist(&playlist.id, "Road trip", "Windows down")
            .expect("rename");
        assert_eq!(renamed.name, "Road trip");
        assert_eq!(renamed.description, "Windows down");
        assert_eq!(
            database
                .update_playlist("missing", "Nope", "")
                .expect_err("missing playlist")
                .code(),
            "NOT_FOUND"
        );
    }

    #[test]
    fn likes_and_playlist_membership_follow_track_deletion() {
        let database = Database::in_memory().expect("database");
        track(&database, "one", "First");
        let playlist = database.create_playlist("Mix", "").expect("playlist");
        database.toggle_liked_track("one").expect("like");
        database
            .add_playlist_track(&playlist.id, "one")
            .expect("member");
        database
            .with_connection(|db| {
                db.execute("DELETE FROM tracks WHERE id = 'one'", [])?;
                Ok(())
            })
            .expect("delete track");
        assert!(database.liked_tracks().expect("likes").is_empty());
        assert!(database.playlists().expect("playlists")[0]
            .track_ids
            .is_empty());
        assert_eq!(
            database
                .toggle_liked_track("three")
                .expect_err("missing")
                .code(),
            "NOT_FOUND"
        );
        assert_eq!(
            database
                .add_playlist_track(&playlist.id, "three")
                .expect_err("missing")
                .code(),
            "NOT_FOUND"
        );
    }
}
