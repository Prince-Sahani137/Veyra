use rusqlite::Connection;

use crate::util::error::AppError;

const MIGRATIONS: &[(u32, &str)] = &[
    (
        1,
        r#"
CREATE TABLE folders (
    path TEXT PRIMARY KEY,
    last_scan_at TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
);
CREATE TABLE tracks (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    folder_path TEXT NOT NULL REFERENCES folders(path) ON DELETE CASCADE,
    file_size INTEGER NOT NULL,
    modified_ns INTEGER NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL,
    album_artist TEXT NOT NULL,
    track_number INTEGER NOT NULL DEFAULT 0,
    disc_number INTEGER NOT NULL DEFAULT 0,
    year INTEGER,
    genre TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    artwork_hash TEXT,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX tracks_album ON tracks(album_artist, album);
CREATE INDEX tracks_artist ON tracks(artist);
CREATE INDEX tracks_folder ON tracks(folder_path);
CREATE VIRTUAL TABLE tracks_fts USING fts5(
    title, artist, album, album_artist, genre,
    content='tracks', content_rowid='rowid'
);
CREATE TRIGGER tracks_ai AFTER INSERT ON tracks BEGIN
    INSERT INTO tracks_fts(rowid, title, artist, album, album_artist, genre)
    VALUES (new.rowid, new.title, new.artist, new.album, new.album_artist, new.genre);
END;
CREATE TRIGGER tracks_ad AFTER DELETE ON tracks BEGIN
    INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album, album_artist, genre)
    VALUES ('delete', old.rowid, old.title, old.artist, old.album, old.album_artist, old.genre);
END;
CREATE TRIGGER tracks_au AFTER UPDATE ON tracks BEGIN
    INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album, album_artist, genre)
    VALUES ('delete', old.rowid, old.title, old.artist, old.album, old.album_artist, old.genre);
    INSERT INTO tracks_fts(rowid, title, artist, album, album_artist, genre)
    VALUES (new.rowid, new.title, new.artist, new.album, new.album_artist, new.genre);
END;
CREATE TABLE playlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE playlist_tracks (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, track_id)
);
CREATE TABLE liked_tracks (
    track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    liked_at TEXT NOT NULL
);
CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#,
    ),
    (
        2,
        r#"
ALTER TABLE tracks ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tracks ADD COLUMN last_played_at TEXT;

CREATE TABLE play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
    played_at TEXT NOT NULL,
    ms_played INTEGER NOT NULL DEFAULT 0 CHECK (ms_played >= 0),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL
);
CREATE INDEX play_history_time ON play_history(played_at DESC, id DESC);
CREATE INDEX play_history_track ON play_history(track_id, played_at DESC);

CREATE TABLE queue_entries (
    position INTEGER PRIMARY KEY,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE
);
CREATE TABLE queue_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    current_index INTEGER
);
INSERT INTO queue_state(singleton, current_index) VALUES (1, NULL);

CREATE TABLE search_history (
    normalized_query TEXT PRIMARY KEY,
    query TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    use_count INTEGER NOT NULL DEFAULT 1 CHECK (use_count > 0)
);
CREATE INDEX search_history_used ON search_history(last_used_at DESC);

CREATE TABLE artwork_cache (
    hash TEXT PRIMARY KEY,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    last_used_at TEXT NOT NULL,
    path TEXT NOT NULL
);
"#,
    ),
    (
        3,
        r#"
CREATE TABLE providers (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
);
INSERT INTO providers(id, display_name, enabled, sort_order) VALUES
    ('jamendo', 'Jamendo', 1, 0),
    ('spotify', 'Spotify', 1, 1);
"#,
    ),
    (
        4,
        r#"
CREATE TABLE queue_entries_v4 (
    position INTEGER PRIMARY KEY,
    track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE,
    provider TEXT,
    provider_track_id TEXT,
    payload_json TEXT,
    CHECK (track_id IS NOT NULL OR payload_json IS NOT NULL)
);
INSERT INTO queue_entries_v4(position, track_id)
    SELECT position, track_id FROM queue_entries;
DROP TABLE queue_entries;
ALTER TABLE queue_entries_v4 RENAME TO queue_entries;
"#,
    ),
    (
        5,
        r#"
ALTER TABLE play_history ADD COLUMN listened_ms INTEGER;
CREATE TABLE recommendation_cache (
    shelf_key TEXT PRIMARY KEY,
    generated_at INTEGER NOT NULL,
    payload_json TEXT NOT NULL
);
CREATE TABLE similar_cache (
    artist_key TEXT NOT NULL,
    source TEXT NOT NULL,
    generated_at INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (artist_key, source)
);
CREATE TABLE resolve_cache (
    query_key TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    ref_json TEXT NOT NULL,
    generated_at INTEGER NOT NULL
);
"#,
    ),
    (
        6,
        r#"
ALTER TABLE playlists ADD COLUMN source TEXT;
ALTER TABLE playlists ADD COLUMN source_ref TEXT;
ALTER TABLE playlists ADD COLUMN snapshot_id TEXT;
CREATE UNIQUE INDEX playlists_source_ref ON playlists(source, source_ref)
    WHERE source_ref IS NOT NULL;
CREATE TABLE imported_items (
    id TEXT PRIMARY KEY,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    source TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT,
    isrc TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    resolved_kind TEXT NOT NULL DEFAULT 'unmatched',
    resolved_ref TEXT,
    matched_at TEXT
);
CREATE INDEX imported_items_playlist ON imported_items(playlist_id, position);
"#,
    ),
    (
        7,
        r#"
-- One row per listen. Online songs have no `tracks` row, so they carry their
-- own identity; `session` lets the engine update the same row as it listens.
ALTER TABLE play_history ADD COLUMN session TEXT;
ALTER TABLE play_history ADD COLUMN source_id TEXT;
ALTER TABLE play_history ADD COLUMN play_ref TEXT;
ALTER TABLE play_history ADD COLUMN artwork_url TEXT;
ALTER TABLE play_history ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX play_history_session ON play_history(session) WHERE session IS NOT NULL;
CREATE INDEX play_history_counted ON play_history(completed, track_id, source_id);
"#,
    ),
    (
        8,
        r#"
-- YouTube Music is available and enabled by default in normal builds.
-- INSERT OR IGNORE preserves a user's explicit disabled setting on upgrade.
INSERT OR IGNORE INTO providers(id, display_name, enabled, sort_order)
VALUES ('ytmusic', 'YouTube Music', 1, 2);
"#,
    ),
    (
        9,
        r#"
-- Tracks whose files are temporarily absent stay in the database so likes,
-- playlists and play history keep their references. Normal listings hide
-- them; a later scan clears the marker when the file returns.
ALTER TABLE tracks ADD COLUMN missing_since TEXT;
CREATE INDEX tracks_missing ON tracks(missing_since) WHERE missing_since IS NOT NULL;
"#,
    ),
];

pub fn migrate(connection: &mut Connection) -> Result<(), AppError> {
    let current: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for (version, sql) in MIGRATIONS.iter().filter(|(version, _)| *version > current) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(sql)?;
        transaction.pragma_update(None, "user_version", *version)?;
        transaction.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_is_idempotent_and_creates_fts() {
        let mut db = Connection::open_in_memory().expect("db");
        migrate(&mut db).expect("first migration");
        migrate(&mut db).expect("second migration");
        let version: u32 = db
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("version");
        assert_eq!(version, 9);
        db.execute_batch("INSERT INTO folders(path) VALUES ('/music'); INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, added_at, updated_at) VALUES ('one', '/music/a.flac', '/music', 1, 1, 'A title', 'An artist', 'An album', 'An artist', 'now', 'now');").expect("track");
        let found: String = db
            .query_row(
                "SELECT title FROM tracks_fts WHERE tracks_fts MATCH 'title'",
                [],
                |row| row.get(0),
            )
            .expect("fts");
        assert_eq!(found, "A title");
    }

    #[test]
    fn migration_two_preserves_v1_library_and_creates_persistent_state() {
        let mut db = Connection::open_in_memory().expect("db");
        db.execute_batch(MIGRATIONS[0].1).expect("v1 schema");
        db.pragma_update(None, "user_version", 1)
            .expect("v1 version");
        db.execute_batch("INSERT INTO folders(path, last_scan_at) VALUES ('/music', '123'); INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, added_at, updated_at) VALUES ('one', '/music/a.flac', '/music', 1, 1, 'A title', 'An artist', 'An album', 'An artist', 'now', 'now');").expect("v1 library");
        migrate(&mut db).expect("v2 migration");
        assert_eq!(
            db.query_row("SELECT title FROM tracks WHERE id = 'one'", [], |row| {
                row.get::<_, String>(0)
            })
            .expect("preserved track"),
            "A title"
        );
        assert_eq!(
            db.query_row(
                "SELECT last_scan_at FROM folders WHERE path = '/music'",
                [],
                |row| row.get::<_, String>(0)
            )
            .expect("preserved folder"),
            "123"
        );
        for table in [
            "play_history",
            "queue_entries",
            "queue_state",
            "search_history",
            "artwork_cache",
        ] {
            assert!(
                db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = ?1)",
                    [table],
                    |row| row.get::<_, bool>(0)
                )
                .expect("table"),
                "missing {table}"
            );
        }
        assert!(db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('tracks') WHERE name = 'play_count')", [], |row| row.get::<_, bool>(0)).expect("counter"));
        migrate(&mut db).expect("idempotent v2");
    }

    #[test]
    fn migration_v1_up_and_down_preserve_a_reusable_database() {
        let mut db = Connection::open_in_memory().expect("db");
        migrate(&mut db).expect("upgrade");
        for table in [
            "folders",
            "tracks",
            "tracks_fts",
            "playlists",
            "playlist_tracks",
            "liked_tracks",
            "settings",
        ] {
            let exists: bool = db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .expect("schema inventory");
            assert!(exists, "missing {table}");
        }
        db.pragma_update(None, "user_version", 0)
            .expect("downgrade version marker");
        db.execute_batch("DROP TRIGGER tracks_ai; DROP TRIGGER tracks_ad; DROP TRIGGER tracks_au")
            .expect("downgrade triggers");
        for table in [
            "imported_items",
            "recommendation_cache",
            "similar_cache",
            "resolve_cache",
            "providers",
            "search_history",
            "artwork_cache",
            "queue_entries",
            "queue_state",
            "play_history",
            "liked_tracks",
            "playlist_tracks",
            "playlists",
            "tracks_fts",
            "tracks",
            "folders",
            "settings",
        ] {
            db.execute_batch(&format!("DROP TABLE {table}"))
                .expect("downgrade table");
        }
        migrate(&mut db).expect("upgrade after downgrade");
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .expect("version"),
            9
        );
    }

    #[test]
    fn migration_five_adds_recommendation_caches_and_listened_ms() {
        let mut db = Connection::open_in_memory().expect("db");
        migrate(&mut db).expect("migration");
        for table in ["recommendation_cache", "similar_cache", "resolve_cache"] {
            assert!(
                db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = ?1)",
                    [table],
                    |row| row.get::<_, bool>(0)
                )
                .expect("table"),
                "missing {table}"
            );
        }
        let listened: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('play_history') WHERE name = 'listened_ms')",
                [],
                |row| row.get(0),
            )
            .expect("listened_ms column");
        assert!(listened);
    }

    #[test]
    fn migration_three_seeds_the_provider_registry() {
        let mut db = Connection::open_in_memory().expect("db");
        migrate(&mut db).expect("migration");
        let count: i64 = db
            .query_row("SELECT COUNT(*) FROM providers", [], |row| row.get(0))
            .expect("providers");
        assert_eq!(count, 3);
        let jamendo: i64 = db
            .query_row(
                "SELECT enabled FROM providers WHERE id = 'jamendo'",
                [],
                |row| row.get(0),
            )
            .expect("jamendo");
        assert_eq!(jamendo, 1);
    }

    #[test]
    fn migration_eight_enables_youtube_music_by_default_without_overriding_opt_out() {
        let mut fresh = Connection::open_in_memory().expect("fresh db");
        migrate(&mut fresh).expect("fresh migration");
        let fresh_enabled: i64 = fresh
            .query_row(
                "SELECT enabled FROM providers WHERE id = 'ytmusic'",
                [],
                |row| row.get(0),
            )
            .expect("ytmusic default row");
        assert_eq!(fresh_enabled, 1);

        let mut upgraded = Connection::open_in_memory().expect("upgraded db");
        for (_, sql) in MIGRATIONS.iter().take(3) {
            upgraded.execute_batch(sql).expect("v3 schema");
        }
        upgraded
            .pragma_update(None, "user_version", 3)
            .expect("v3 version");
        upgraded
            .execute(
                "INSERT INTO providers(id, display_name, enabled, sort_order)
             VALUES ('ytmusic', 'YouTube Music', 0, 2)",
                [],
            )
            .expect("explicit opt-out");
        migrate(&mut upgraded).expect("upgrade migration");
        let preserved: i64 = upgraded
            .query_row(
                "SELECT enabled FROM providers WHERE id = 'ytmusic'",
                [],
                |row| row.get(0),
            )
            .expect("preserved ytmusic setting");
        assert_eq!(preserved, 0);
    }

    #[test]
    fn migration_four_keeps_local_queue_rows_and_allows_remote_ones() {
        let mut db = Connection::open_in_memory().expect("db");
        db.pragma_update(None, "foreign_keys", "ON")
            .expect("foreign keys");
        for (_, sql) in MIGRATIONS.iter().take(3) {
            db.execute_batch(sql).expect("v3 schema");
        }
        db.pragma_update(None, "user_version", 3)
            .expect("v3 version");
        db.execute_batch(
            "INSERT INTO folders(path) VALUES ('/music');
             INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, added_at, updated_at)
                VALUES ('one', '/music/a.flac', '/music', 1, 1, 'A title', 'An artist', 'An album', 'An artist', 'now', 'now');
             INSERT INTO queue_entries(position, track_id) VALUES (0, 'one');",
        )
        .expect("v3 queue");

        migrate(&mut db).expect("v4 migration");

        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .expect("version"),
            9
        );
        assert_eq!(
            db.query_row("SELECT track_id FROM queue_entries", [], |row| row
                .get::<_, String>(0))
                .expect("preserved queue row"),
            "one"
        );
        db.execute(
            "INSERT INTO queue_entries(position, track_id, provider, provider_track_id, payload_json)
             VALUES (1, NULL, 'jamendo', '42', '{\"id\":\"42\"}')",
            [],
        )
        .expect("remote queue row");
        assert_eq!(
            db.query_row(
                "SELECT payload_json FROM queue_entries WHERE position = 1",
                [],
                |row| row.get::<_, String>(0)
            )
            .expect("remote payload"),
            "{\"id\":\"42\"}"
        );
    }

    #[test]
    fn migration_six_adds_imported_items_and_playlist_source() {
        let mut db = Connection::open_in_memory().expect("db");
        db.pragma_update(None, "foreign_keys", "ON")
            .expect("foreign keys");
        migrate(&mut db).expect("migration");
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .expect("version"),
            9
        );
        db.execute_batch(
            "INSERT INTO playlists(id, name, description, created_at, updated_at, source, source_ref, snapshot_id)
             VALUES ('p1', 'Imported', '', 'now', 'now', 'spotify', 'spotify-1', 'snap');
             INSERT INTO imported_items(id, playlist_id, position, source, source_ref, title, artist, resolved_kind)
             VALUES ('i1', 'p1', 0, 'spotify', 'spotify:track:1', 'Song', 'Artist', 'unmatched');",
        )
        .expect("import row");
        let source: String = db
            .query_row("SELECT source FROM playlists WHERE id = 'p1'", [], |row| {
                row.get(0)
            })
            .expect("source");
        assert_eq!(source, "spotify");
        let unique = db.execute(
            "INSERT INTO playlists(id, name, description, created_at, updated_at, source, source_ref)
             VALUES ('p2', 'Duplicate', '', 'now', 'now', 'spotify', 'spotify-1')",
            [],
        );
        assert!(unique.is_err(), "one playlist per source ref");
        db.execute("DELETE FROM playlists WHERE id = 'p1'", [])
            .expect("delete");
        let remaining: i64 = db
            .query_row("SELECT COUNT(*) FROM imported_items", [], |row| row.get(0))
            .expect("count");
        assert_eq!(remaining, 0, "imported rows cascade with the playlist");
    }
}
