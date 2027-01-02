use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Transaction};

use crate::audio::listen::PlayReport;
use crate::database::import::ResolvedImportItem;
use crate::database::queries::{row_u64, timestamp, TRACK_COLUMNS};
use crate::database::social::{new_playlist_id, playlist_by_id, precise_timestamp};
use crate::database::Database;
use crate::models::library::{
    AlbumStat, ArtistStat, GenreStat, LibraryTrack, PlayHistoryEntry, PlayStats, PlaybackQueue,
    Playlist, QueueEntry, SearchHistoryEntry, SongStat,
};
use crate::models::player::{PlayRef, TrackSummary};
use crate::providers::types::ProviderTrack;
use crate::util::error::AppError;

impl Database {
    pub fn queue(&self) -> Result<PlaybackQueue, AppError> {
        self.with_read_connection(|db| {
            repair_queue_index(db)?;
            read_queue(db)
        })
    }

    /// Refs-only queue read for playback. Avoids joining every local track row
    /// only for the caller to immediately resolve the same tracks again.
    pub fn queue_refs(&self) -> Result<Vec<PlayRef>, AppError> {
        self.with_read_connection(|db| {
            repair_queue_index(db)?;
            read_queue_refs(db)
        })
    }

    /// Save the complete mixed queue as a normal playlist. Local and provider
    /// references are both persisted in `imported_items`, preserving order.
    pub fn save_queue_as_playlist(
        &self,
        name: &str,
        description: &str,
    ) -> Result<Playlist, AppError> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 200 {
            return Err(AppError::invalid_input(
                "Playlist name must contain between 1 and 200 characters",
            ));
        }

        self.with_connection(|db| {
            repair_queue_index(db)?;
            let transaction = db.transaction()?;
            let entries = queue_entries(&transaction)?;
            if entries.is_empty() {
                return Err(AppError::invalid_input("The queue is empty"));
            }

            let now = precise_timestamp();
            let playlist_id = new_playlist_id(&transaction, name, &now)?;
            transaction.execute(
                "INSERT INTO playlists(id, name, description, created_at, updated_at, source, source_ref, snapshot_id)
                 VALUES (?1, ?2, ?3, ?4, ?4, 'queue', ?5, NULL)",
                params![playlist_id, name, description.trim(), now, format!("queue:{playlist_id}")],
            )?;

            for (position, entry) in entries.iter().enumerate() {
                let play_ref = match &entry.provider_track {
                    Some(track) => PlayRef::Provider {
                        track: Box::new(track.clone()),
                    },
                    None => PlayRef::Local {
                        track_id: entry.track_id.clone(),
                    },
                };
                let resolved_ref = serde_json::to_string(&play_ref).map_err(|error| {
                    AppError::internal(format!("Could not serialize queue item: {error}"))
                })?;
                let resolved_kind = entry.provider.as_deref().unwrap_or("local");
                let item = ResolvedImportItem {
                    position: u32::try_from(position)
                        .map_err(|_| AppError::invalid_input("Queue is too large"))?,
                    source: "queue".into(),
                    source_ref: entry.track_id.clone(),
                    title: entry.title.clone(),
                    artist: entry.artist.clone(),
                    album: entry.album.clone(),
                    isrc: None,
                    duration_ms: entry.duration_ms,
                    resolved_kind: resolved_kind.into(),
                    resolved_ref: Some(resolved_ref),
                };
                transaction.execute(
                    "INSERT INTO imported_items(id, playlist_id, position, source, source_ref, title, artist, album, isrc, duration_ms, resolved_kind, resolved_ref, matched_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        format!("{}:{}", playlist_id, item.position),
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
                        now,
                    ],
                )?;
            }

            let playlist = playlist_by_id(&transaction, &playlist_id)?;
            transaction.commit()?;
            Ok(playlist)
        })
    }

    /// Atomically replaces the queue with local track ids; duplicates are
    /// intentional.
    pub fn replace_queue_only(
        &self,
        track_ids: &[String],
        current_index: Option<usize>,
    ) -> Result<(), AppError> {
        let refs = track_ids
            .iter()
            .map(|track_id| PlayRef::Local {
                track_id: track_id.clone(),
            })
            .collect::<Vec<_>>();
        self.replace_queue_refs_only(&refs, current_index)
    }

    /// Atomically replaces the queue; duplicate track IDs are intentional.
    pub fn replace_queue(
        &self,
        track_ids: &[String],
        current_index: Option<usize>,
    ) -> Result<PlaybackQueue, AppError> {
        let refs = track_ids
            .iter()
            .map(|track_id| PlayRef::Local {
                track_id: track_id.clone(),
            })
            .collect::<Vec<_>>();
        self.replace_queue_refs(&refs, current_index)
    }

    /// Replaces the queue without reading the joined snapshot back. Playback
    /// owns the resolved engine queue and ignores this return value, so paying
    /// for a full queue read/join on every seek-to-row only slows start.
    pub fn replace_queue_refs_only(
        &self,
        references: &[PlayRef],
        current_index: Option<usize>,
    ) -> Result<(), AppError> {
        self.replace_queue_refs_inner(references, current_index, false)?;
        Ok(())
    }

    /// Replaces the queue with mixed local and provider items. Provider stream
    /// URLs are not stored; each entry keeps the search payload instead.
    pub fn replace_queue_refs(
        &self,
        references: &[PlayRef],
        current_index: Option<usize>,
    ) -> Result<PlaybackQueue, AppError> {
        self.replace_queue_refs_inner(references, current_index, true)?
            .ok_or_else(|| AppError::internal("The saved queue could not be read back"))
    }

    fn replace_queue_refs_inner(
        &self,
        references: &[PlayRef],
        current_index: Option<usize>,
        read_back: bool,
    ) -> Result<Option<PlaybackQueue>, AppError> {
        if references.len() > 10_000 {
            return Err(AppError::invalid_input(
                "Queue must contain at most 10000 tracks",
            ));
        }
        self.with_connection(|db| {
            let transaction = db.transaction()?;
            let mut unique: HashSet<&str> = HashSet::new();
            let local_ids: Vec<&str> = references
                .iter()
                .filter_map(|reference| match reference {
                    PlayRef::Local { track_id } => Some(track_id.as_str()),
                    PlayRef::Provider { .. } => None,
                })
                .filter(|track_id| unique.insert(track_id))
                .collect();
            ensure_tracks_exist(&transaction, &local_ids)?;
            let current = validate_queue_index(current_index, references.len())?;
            insert_queue_refs(&transaction, references, current)?;
            let result = if read_back {
                Some(read_queue(&transaction)?)
            } else {
                None
            };
            transaction.commit()?;
            Ok(result)
        })
    }

    pub fn queue_add(&self, track_ids: &[String]) -> Result<PlaybackQueue, AppError> {
        let refs = track_ids
            .iter()
            .map(|track_id| PlayRef::Local {
                track_id: track_id.clone(),
            })
            .collect::<Vec<_>>();
        self.queue_add_refs(&refs)
    }

    pub fn queue_add_refs(&self, references: &[PlayRef]) -> Result<PlaybackQueue, AppError> {
        self.mutate_queue(|items, current, _| {
            items.extend_from_slice(references);
            Ok(current)
        })
    }

    /// Inserts tracks right after the one that is playing (or first when idle).
    pub fn queue_play_next(&self, track_ids: &[String]) -> Result<PlaybackQueue, AppError> {
        let refs = track_ids
            .iter()
            .map(|track_id| PlayRef::Local {
                track_id: track_id.clone(),
            })
            .collect::<Vec<_>>();
        self.mutate_queue(|items, current, len| {
            let at = current.map_or(0, |index| index + 1).min(len);
            items.splice(at..at, refs.iter().cloned());
            Ok(current)
        })
    }

    pub fn queue_remove(&self, position: usize) -> Result<PlaybackQueue, AppError> {
        self.mutate_queue(|items, current, len| {
            if position >= len {
                return Err(AppError::invalid_input("Queue position is out of range"));
            }
            items.remove(position);
            Ok(match current {
                Some(index) if index == position && items.is_empty() => None,
                Some(index) if index == position => Some(index.min(items.len() - 1)),
                Some(index) if index > position => Some(index - 1),
                other => other,
            })
        })
    }

    /// Moves one entry; the playing track keeps playing, so `current` follows it.
    pub fn queue_reorder(&self, from: usize, to: usize) -> Result<PlaybackQueue, AppError> {
        self.mutate_queue(|items, current, len| {
            if from >= len || to >= len {
                return Err(AppError::invalid_input("Queue position is out of range"));
            }
            let item = items.remove(from);
            items.insert(to, item);
            Ok(current.map(|index| {
                if index == from {
                    to
                } else if from < index && to >= index {
                    index - 1
                } else if from > index && to <= index {
                    index + 1
                } else {
                    index
                }
            }))
        })
    }

    /// Shuffles what is still to come; played tracks and the current one stay put.
    pub fn queue_shuffle(&self) -> Result<PlaybackQueue, AppError> {
        use rand::seq::SliceRandom;
        self.mutate_queue(|items, current, _| {
            let start = current.map_or(0, |index| index + 1).min(items.len());
            items[start..].shuffle(&mut rand::rng());
            Ok(current)
        })
    }

    pub fn queue_set_current(
        &self,
        current_index: Option<usize>,
    ) -> Result<PlaybackQueue, AppError> {
        self.mutate_queue(|_, _, _| Ok(current_index))
    }

    fn mutate_queue(
        &self,
        update: impl FnOnce(&mut Vec<PlayRef>, Option<usize>, usize) -> Result<Option<usize>, AppError>,
    ) -> Result<PlaybackQueue, AppError> {
        self.with_connection(|db| {
            repair_queue_index(db)?;
            let transaction = db.transaction()?;
            let mut items = read_queue_refs(&transaction)?;
            let len = items.len();
            let current = current_queue_index(&transaction, len)?;
            let current = validate_queue_index(update(&mut items, current, len)?, items.len())?;
            insert_queue_refs(&transaction, &items, current)?;
            let result = read_queue(&transaction)?;
            transaction.commit()?;
            Ok(result)
        })
    }

    pub fn queue_clear(&self) -> Result<PlaybackQueue, AppError> {
        self.replace_queue(&[], None)
    }

    pub fn search_history(&self, limit: u32) -> Result<Vec<SearchHistoryEntry>, AppError> {
        self.with_read_connection(|db| {
            let mut statement = db.prepare("SELECT query, created_at, last_used_at, use_count FROM search_history ORDER BY last_used_at DESC, query COLLATE NOCASE LIMIT ?1")?;
            let entries = statement.query_map([limit.clamp(1, 100)], |row| Ok(SearchHistoryEntry { query: row.get(0)?, created_at: row.get(1)?, last_used_at: row.get(2)?, use_count: row_u64(row, 3)? }))?.collect::<Result<Vec<_>, _>>()?;
            Ok(entries)
        })
    }

    pub fn record_search(&self, query: &str) -> Result<Vec<SearchHistoryEntry>, AppError> {
        let query = query.trim();
        if query.is_empty() {
            return Err(AppError::invalid_input("Search query must not be empty"));
        }
        if query.chars().count() > 500 {
            return Err(AppError::invalid_input(
                "Search query must be at most 500 characters",
            ));
        }
        let normalized = query
            .to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        self.with_connection(|db| {
            let now = timestamp();
            db.execute("INSERT INTO search_history(normalized_query, query, created_at, last_used_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT(normalized_query) DO UPDATE SET query = excluded.query, last_used_at = excluded.last_used_at, use_count = use_count + 1", params![normalized, query, now])?;
            Ok(())
        })?;
        self.search_history(20)
    }

    pub fn clear_search_history(&self) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute("DELETE FROM search_history", [])?;
            Ok(())
        })
    }

    pub fn record_play(
        &self,
        track_id: &str,
        ms_played: u64,
        completed: bool,
    ) -> Result<PlayHistoryEntry, AppError> {
        self.with_connection(|db| {
            let transaction = db.transaction()?;
            if !track_exists(&transaction, track_id)? {
                return Err(AppError::not_found("Track not found"));
            }
            let now = timestamp();
            let ms_played = i64::try_from(ms_played).map_err(|_| AppError::invalid_input("Played duration is too large"))?;
            transaction.execute("INSERT INTO play_history(track_id, played_at, ms_played, completed, title, artist, album) SELECT id, ?2, ?3, ?4, title, artist, album FROM tracks WHERE id = ?1", params![track_id, now, ms_played, completed])?;
            let id = transaction.last_insert_rowid();
            transaction.execute("UPDATE tracks SET play_count = play_count + 1, last_played_at = ?2 WHERE id = ?1", params![track_id, now])?;
            let entry = history_by_id(&transaction, u64::try_from(id).map_err(|_| AppError::internal("Invalid history identifier"))?)?;
            transaction.commit()?;
            entry.ok_or_else(|| AppError::internal("Recorded play could not be read"))
        })
    }

    /// Stores what the audio engine reports about one listen. The first report
    /// of a session (about 8 s in) creates the "recently played" row; the report
    /// that marks it *counted* flips `completed` and bumps the library counter
    /// exactly once; later reports only refresh the listened time. Songs that
    /// are not in the library (online) keep their own identity in the row.
    pub fn record_listen(&self, report: &PlayReport) -> Result<(), AppError> {
        let track = &report.track;
        let listened = i64::try_from(report.listened_ms).unwrap_or(i64::MAX);
        self.with_connection(|db| {
            let transaction = db.transaction()?;
            let local = track.is_local && track_exists(&transaction, &track.id)?;
            let existing: Option<(i64, bool)> = transaction
                .query_row(
                    "SELECT id, completed FROM play_history WHERE session = ?1",
                    [&report.session],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            let now = timestamp();
            let newly_counted = report.counted && !existing.is_some_and(|(_, counted)| counted);
            match existing {
                Some((id, _)) => {
                    transaction.execute(
                        "UPDATE play_history SET ms_played = MAX(ms_played, ?2), completed = MAX(completed, ?3) WHERE id = ?1",
                        params![id, listened, report.counted],
                    )?;
                }
                None => {
                    let (track_id, source_id, play_ref) = if local {
                        (Some(track.id.as_str()), None, None)
                    } else {
                        (None, Some(track.id.as_str()), Some(online_play_ref(track)))
                    };
                    transaction.execute(
                        "INSERT INTO play_history(track_id, played_at, ms_played, completed, title, artist, album, session, source_id, play_ref, artwork_url, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                        params![
                            track_id,
                            now,
                            listened,
                            report.counted,
                            track.title,
                            track.artist,
                            track.album.as_deref().unwrap_or(""),
                            report.session,
                            source_id,
                            play_ref,
                            track.artwork_url,
                            i64::try_from(track.duration_ms).unwrap_or(i64::MAX),
                        ],
                    )?;
                    if local {
                        transaction.execute(
                            "UPDATE tracks SET last_played_at = ?2 WHERE id = ?1",
                            params![track.id, now],
                        )?;
                    }
                }
            }
            if local && newly_counted {
                transaction.execute(
                    "UPDATE tracks SET play_count = play_count + 1, last_played_at = ?2 WHERE id = ?1",
                    params![track.id, now],
                )?;
            }
            transaction.commit()?;
            Ok(())
        })
    }

    /// Fair listening stats: only counted plays, grouped per song.
    pub fn play_stats(&self, limit: u32) -> Result<PlayStats, AppError> {
        const KEY: &str = "COALESCE(track_id, source_id, lower(title || '|' || artist))";
        self.with_read_connection(|db| {
            let (total_plays, total_listened_ms, unique_songs): (i64, i64, i64) = db.query_row(
                &format!("SELECT COUNT(*), COALESCE(SUM(ms_played), 0), COUNT(DISTINCT {KEY}) FROM play_history WHERE completed = 1"),
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            let mut songs = db.prepare(&format!(
                "SELECT {KEY}, MAX(title), MAX(artist), MAX(album), MAX(artwork_url), MAX(track_id), MAX(play_ref), COUNT(*), COALESCE(SUM(ms_played), 0), MAX(played_at) FROM play_history WHERE completed = 1 GROUP BY {KEY} ORDER BY COUNT(*) DESC, MAX(played_at) DESC LIMIT ?1"
            ))?;
            let songs = songs
                .query_map([limit.min(500)], |row| {
                    Ok(SongStat {
                        key: row.get(0)?,
                        title: row.get(1)?,
                        artist: row.get(2)?,
                        album: row.get(3)?,
                        artwork_url: row.get(4)?,
                        track_id: row.get(5)?,
                        play_ref: row.get(6)?,
                        plays: row_u64(row, 7)?,
                        listened_ms: row_u64(row, 8)?,
                        last_played_at: row.get(9)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let mut artists = db.prepare(&format!(
                "SELECT MAX(artist), COUNT(*), COUNT(DISTINCT {KEY}) FROM play_history WHERE completed = 1 GROUP BY lower(artist) ORDER BY COUNT(*) DESC, MAX(played_at) DESC LIMIT 10"
            ))?;
            let artists = artists
                .query_map([], |row| {
                    Ok(ArtistStat {
                        artist: row.get(0)?,
                        plays: row_u64(row, 1)?,
                        songs: row_u64(row, 2)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let mut albums = db.prepare(
                "SELECT album, MAX(artist), MAX(artwork_url), COUNT(*), COALESCE(SUM(ms_played), 0) \
                 FROM play_history WHERE completed = 1 AND TRIM(album) != '' \
                 GROUP BY lower(album), lower(artist) ORDER BY COUNT(*) DESC, MAX(played_at) DESC LIMIT 10",
            )?;
            let top_albums = albums
                .query_map([], |row| {
                    Ok(AlbumStat {
                        album: row.get(0)?,
                        artist: row.get(1)?,
                        artwork_url: row.get(2)?,
                        plays: row_u64(row, 3)?,
                        listened_ms: row_u64(row, 4)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let mut genres = db.prepare(
                "SELECT COALESCE(NULLIF(TRIM(t.genre), ''), 'Unspecified') AS genre, COUNT(*) \
                 FROM play_history h LEFT JOIN tracks t ON t.id = h.track_id \
                 WHERE h.completed = 1 GROUP BY genre ORDER BY COUNT(*) DESC, genre COLLATE NOCASE LIMIT 8",
            )?;
            let top_genres = genres
                .query_map([], |row| {
                    Ok(GenreStat {
                        genre: row.get(0)?,
                        plays: row_u64(row, 1)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64;
            let day = 86_400i64;
            let (listened_24h, listened_7d, listened_30d): (i64, i64, i64) = db.query_row(
                "SELECT COALESCE(SUM(CASE WHEN CAST(played_at AS INTEGER) >= ?1 THEN ms_played ELSE 0 END), 0), \
                        COALESCE(SUM(CASE WHEN CAST(played_at AS INTEGER) >= ?2 THEN ms_played ELSE 0 END), 0), \
                        COALESCE(SUM(CASE WHEN CAST(played_at AS INTEGER) >= ?3 THEN ms_played ELSE 0 END), 0) \
                 FROM play_history WHERE completed = 1",
                params![now - day, now - 7 * day, now - 30 * day],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            let mut streak_statement = db.prepare(
                "SELECT DISTINCT CAST(played_at AS INTEGER) / 86400 AS day \
                 FROM play_history WHERE completed = 1 AND CAST(played_at AS INTEGER) > 0 \
                 ORDER BY day DESC LIMIT 400",
            )?;
            let play_days = streak_statement
                .query_map([], |row| row.get::<_, i64>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            let today = now / day;
            let mut cursor = if play_days.first() == Some(&today) {
                today
            } else {
                today - 1
            };
            let mut listening_streak_days = 0u64;
            for played_day in play_days {
                if played_day == cursor {
                    listening_streak_days += 1;
                    cursor -= 1;
                } else if played_day < cursor {
                    break;
                }
            }

            Ok(PlayStats {
                total_plays: u64::try_from(total_plays).unwrap_or(0),
                total_listened_ms: u64::try_from(total_listened_ms).unwrap_or(0),
                unique_songs: u64::try_from(unique_songs).unwrap_or(0),
                songs,
                artists,
                top_albums,
                top_genres,
                listened_24h_ms: u64::try_from(listened_24h).unwrap_or(0),
                listened_7d_ms: u64::try_from(listened_7d).unwrap_or(0),
                listened_30d_ms: u64::try_from(listened_30d).unwrap_or(0),
                listening_streak_days,
            })
        })
    }

    /// `title␟artist` keys of the latest plays, newest first, for Fresh shuffle.
    pub fn recent_play_keys(&self) -> Result<Vec<String>, AppError> {
        self.with_read_connection(|db| {
            let mut statement = db.prepare(
                "SELECT title || char(31) || artist FROM play_history ORDER BY played_at DESC, id DESC LIMIT 500",
            )?;
            let keys = statement
                .query_map([], |row| row.get::<_, String>(0))?
                .map(|key| key.map(|key| key.to_lowercase()))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(keys)
        })
    }

    pub fn play_history(&self, limit: u32, offset: u32) -> Result<Vec<PlayHistoryEntry>, AppError> {
        self.with_read_connection(|db| {
            let mut statement = db.prepare(
                "SELECT id FROM play_history ORDER BY played_at DESC, id DESC LIMIT ?1 OFFSET ?2",
            )?;
            let ids = statement
                .query_map(params![limit.min(500), offset], |row| row_u64(row, 0))?
                .collect::<Result<Vec<_>, _>>()?;
            ids.into_iter()
                .map(|id| {
                    history_by_id(db, id)?
                        .ok_or_else(|| AppError::internal("Play history could not be read"))
                })
                .collect()
        })
    }

    pub fn clear_play_history(&self) -> Result<(), AppError> {
        self.with_connection(|db| {
            let transaction = db.transaction()?;
            transaction.execute("DELETE FROM play_history", [])?;
            transaction.execute(
                "UPDATE tracks SET play_count = 0, last_played_at = NULL",
                [],
            )?;
            transaction.commit()?;
            Ok(())
        })
    }

    #[allow(dead_code)]
    pub fn artwork_path(&self, hash: &str) -> Result<Option<String>, AppError> {
        if hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(AppError::invalid_input("Invalid artwork identifier"));
        }
        self.with_read_connection(|db| {
            let path = db
                .query_row(
                    "SELECT path FROM artwork_cache WHERE hash = ?1",
                    [hash],
                    |row| row.get::<_, String>(0),
                )
                .optional()?;
            if path.is_some() {
                db.execute(
                    "UPDATE artwork_cache SET last_used_at = ?2 WHERE hash = ?1",
                    params![hash, timestamp()],
                )?;
            }
            Ok(path)
        })
    }

    #[allow(dead_code)]
    pub fn cache_artwork(
        &self,
        hash: &str,
        path: &str,
        width: u32,
        height: u32,
        byte_size: u64,
    ) -> Result<(), AppError> {
        self.with_connection(|db| {
            db.execute("INSERT INTO artwork_cache(hash, path, width, height, mime_type, byte_size, last_used_at) VALUES (?1, ?2, ?3, ?4, 'image/webp', ?5, ?6) ON CONFLICT(hash) DO UPDATE SET path = excluded.path, width = excluded.width, height = excluded.height, mime_type = excluded.mime_type, byte_size = excluded.byte_size, last_used_at = excluded.last_used_at", params![hash, path, width, height, i64::try_from(byte_size).unwrap_or(i64::MAX), timestamp()])?;
            Ok(())
        })
    }
}

fn read_queue(db: &Connection) -> Result<PlaybackQueue, AppError> {
    let entries = queue_entries(db)?;
    let current_index = current_queue_index(db, entries.len())?;
    Ok(PlaybackQueue {
        entries,
        current_index,
    })
}

fn insert_queue_refs(
    transaction: &Transaction<'_>,
    references: &[PlayRef],
    current: Option<usize>,
) -> Result<(), AppError> {
    transaction.execute("DELETE FROM queue_entries", [])?;
    {
        let mut statement = transaction.prepare(
            "INSERT INTO queue_entries(position, track_id, provider, provider_track_id, payload_json)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for (position, reference) in references.iter().enumerate() {
            match reference {
                PlayRef::Local { track_id } => {
                    statement.execute(params![
                        position as i64,
                        track_id,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None
                    ])?;
                }
                PlayRef::Provider { track } => {
                    // Signed CDN URLs expire; keep only the search payload and
                    // resolve a fresh stream URL when this entry starts.
                    let mut stored = track.as_ref().clone();
                    stored.stream_url = None;
                    let payload = serde_json::to_string(&stored).map_err(|error| {
                        AppError::internal(format!("Could not store queue track: {error}"))
                    })?;
                    statement.execute(params![
                        position as i64,
                        Option::<String>::None,
                        track.provider.as_str(),
                        track.id,
                        payload
                    ])?;
                }
            }
        }
    }
    transaction.execute(
        "UPDATE queue_state SET current_index = ?1 WHERE singleton = 1",
        [current.map(|index| index as i64)],
    )?;
    Ok(())
}

fn read_queue_refs(db: &Connection) -> Result<Vec<PlayRef>, AppError> {
    let mut statement =
        db.prepare("SELECT track_id, payload_json FROM queue_entries ORDER BY position")?;
    let mut rows = statement.query([])?;
    let mut references = Vec::new();
    while let Some(row) = rows.next()? {
        let track_id: Option<String> = row.get(0)?;
        let payload: Option<String> = row.get(1)?;
        match payload {
            Some(payload) => {
                let track: ProviderTrack = serde_json::from_str(&payload).map_err(|error| {
                    AppError::internal(format!("Could not read queue track: {error}"))
                })?;
                references.push(PlayRef::Provider {
                    track: Box::new(track),
                });
            }
            None => references.push(PlayRef::Local {
                track_id: track_id.ok_or_else(|| {
                    AppError::internal("A queue row has neither a library id nor a provider track")
                })?,
            }),
        }
    }
    Ok(references)
}

fn repair_queue_index(db: &Connection) -> Result<(), AppError> {
    db.execute(
        "UPDATE queue_state SET current_index = CASE
            WHEN NOT EXISTS(SELECT 1 FROM queue_entries) THEN NULL
            WHEN current_index IS NULL THEN 0
            WHEN current_index >= (SELECT MAX(position) + 1 FROM queue_entries)
                THEN (SELECT MAX(position) FROM queue_entries)
            ELSE current_index END WHERE singleton = 1",
        [],
    )?;
    Ok(())
}

fn queue_entries(db: &Connection) -> Result<Vec<QueueEntry>, AppError> {
    let mut statement = db.prepare(&format!(
        "SELECT q.position, q.track_id, q.provider, q.payload_json, {TRACK_COLUMNS}
         FROM queue_entries q LEFT JOIN tracks t ON t.id = q.track_id
         ORDER BY q.position"
    ))?;
    let mut rows = statement.query([])?;
    let mut entries = Vec::new();
    while let Some(row) = rows.next()? {
        let position = row_u64(row, 0)? as usize;
        let track_id: Option<String> = row.get(1)?;
        let payload: Option<String> = row.get(3)?;
        if let Some(payload) = payload {
            let track: ProviderTrack = serde_json::from_str(&payload).map_err(|error| {
                AppError::internal(format!("Could not read queue track: {error}"))
            })?;
            entries.push(QueueEntry {
                position,
                track_id: track_id
                    .unwrap_or_else(|| format!("{}:{}", track.provider.as_str(), track.id)),
                title: track.title.clone(),
                artist: track.artist.clone(),
                album: track.album.clone(),
                duration_ms: track.duration_ms,
                artwork_url: track.artwork_url.clone(),
                is_local: false,
                provider: Some(track.provider.as_str().to_owned()),
                provider_track: Some(track),
            });
        } else {
            let track = map_track_with_offset(row, 4)?;
            entries.push(QueueEntry {
                position,
                track_id: track.id.clone(),
                title: track.title.clone(),
                artist: track.artist.clone(),
                album: (!track.album.is_empty()).then_some(track.album.clone()),
                duration_ms: track.duration_ms,
                artwork_url: track.artwork_url.clone(),
                is_local: true,
                provider: None,
                provider_track: None,
            });
        }
    }
    Ok(entries)
}

fn map_track_with_offset(row: &rusqlite::Row<'_>, offset: usize) -> rusqlite::Result<LibraryTrack> {
    let artwork_hash: Option<String> = row.get(offset + 11)?;
    Ok(LibraryTrack {
        id: row.get(offset)?,
        title: row.get(offset + 1)?,
        artist: row.get(offset + 2)?,
        album: row.get(offset + 3)?,
        album_artist: row.get(offset + 4)?,
        track_number: row.get(offset + 5)?,
        disc_number: row.get(offset + 6)?,
        year: row.get(offset + 7)?,
        genre: row.get(offset + 8)?,
        duration_ms: row_u64(row, offset + 9)?,
        path: row.get(offset + 10)?,
        artwork_url: artwork_hash.map(|hash| crate::util::artwork::url(&hash)),
        added_at: row.get(offset + 12)?,
        updated_at: row.get(offset + 13)?,
        play_count: row_u64(row, offset + 14)?,
        last_played_at: row.get(offset + 15)?,
    })
}

fn current_queue_index(db: &Connection, len: usize) -> Result<Option<usize>, AppError> {
    let index = db.query_row(
        "SELECT current_index FROM queue_state WHERE singleton = 1",
        [],
        |row| row.get::<_, Option<i64>>(0),
    )?;
    Ok(index
        .and_then(|index| usize::try_from(index).ok())
        .filter(|index| *index < len))
}

fn validate_queue_index(index: Option<usize>, len: usize) -> Result<Option<usize>, AppError> {
    match index {
        Some(index) if index >= len => Err(AppError::invalid_input(
            "Current queue position is out of range",
        )),
        None if len > 0 => Ok(Some(0)),
        other => Ok(other),
    }
}

/// JSON `PlayRef` that replays an online song straight from its history row.
fn online_play_ref(track: &TrackSummary) -> String {
    let id = track
        .id
        .split_once(':')
        .map_or(track.id.as_str(), |(_, rest)| rest);
    serde_json::json!({
        "kind": "provider",
        "track": {
            "provider": track.provider,
            "id": id,
            "title": track.title,
            "artist": track.artist,
            "album": track.album,
            "durationMs": track.duration_ms,
            "artworkUrl": track.artwork_url,
            "streamUrl": null,
            "externalUrl": null,
            "license": null,
        }
    })
    .to_string()
}

fn track_exists(db: &Connection, id: &str) -> Result<bool, AppError> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)",
        [id],
        |row| row.get(0),
    )?)
}

/// Validates local queue references in batched `IN` queries instead of one
/// `EXISTS` round-trip per unique row.
fn ensure_tracks_exist(db: &Connection, ids: &[&str]) -> Result<(), AppError> {
    for chunk in ids.chunks(500) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let mut statement = db.prepare(&format!(
            "SELECT id FROM tracks WHERE id IN ({placeholders})"
        ))?;
        let found: HashSet<String> = statement
            .query_map(rusqlite::params_from_iter(chunk.iter().copied()), |row| {
                row.get(0)
            })?
            .collect::<Result<_, _>>()?;
        if chunk.iter().any(|id| !found.contains(*id)) {
            return Err(AppError::not_found("Track not found"));
        }
    }
    Ok(())
}

fn history_by_id(db: &Connection, id: u64) -> Result<Option<PlayHistoryEntry>, AppError> {
    let mut statement = db.prepare(&format!("SELECT h.id, h.track_id, h.title, h.artist, h.album, h.played_at, h.ms_played, h.completed, {TRACK_COLUMNS}, h.source_id, h.play_ref, h.artwork_url, h.duration_ms FROM play_history h LEFT JOIN tracks t ON t.id = h.track_id WHERE h.id = ?1"))?;
    let mut rows = statement.query([i64::try_from(id).unwrap_or(i64::MAX)])?;
    let Some(row) = rows.next()? else {
        return Ok(None);
    };
    let track_id: Option<String> = row.get(1)?;
    let track = if track_id.is_some() && row.get::<_, Option<String>>(8)?.is_some() {
        Some(map_track_with_offset(row, 8)?)
    } else {
        None
    };
    Ok(Some(PlayHistoryEntry {
        id: row_u64(row, 0)?,
        track_id,
        title: row.get(2)?,
        artist: row.get(3)?,
        album: row.get(4)?,
        played_at: row.get(5)?,
        ms_played: row_u64(row, 6)?,
        completed: row.get(7)?,
        source_id: row.get(24)?,
        play_ref: row.get(25)?,
        artwork_url: row.get(26)?,
        duration_ms: row_u64(row, 27)?,
        track,
    }))
}

#[cfg(test)]
mod queue_tests {
    use super::*;
    use crate::providers::types::{ProviderId, ProviderTrack};

    fn library_track(database: &Database, id: &str, title: &str) {
        database
            .with_connection(|db| {
                db.execute(
                    "INSERT INTO folders(path) VALUES ('/music') ON CONFLICT(path) DO NOTHING",
                    [],
                )?;
                db.execute(
                    "INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, added_at, updated_at)
                     VALUES (?1, ?2, '/music', 1, 1, ?3, 'Artist', 'Album', 'Artist', '1', '1')",
                    params![id, format!("/music/{id}.flac"), title],
                )?;
                Ok(())
            })
            .expect("insert track");
    }

    fn remote_track(id: &str) -> ProviderTrack {
        ProviderTrack {
            provider: ProviderId::Jamendo,
            id: id.to_owned(),
            title: format!("Remote {id}"),
            artist: "Fixture".to_owned(),
            album: Some("Remote Album".to_owned()),
            duration_ms: 180_000,
            artwork_url: Some("https://usercontent.jamendo.com/a.jpg".to_owned()),
            stream_url: Some("https://usercontent.jamendo.com/expiring.mp3".to_owned()),
            external_url: Some("https://jamendo.com/track/1".to_owned()),
            license: None,
        }
    }

    #[test]
    fn queue_round_trips_mixed_refs_without_stream_urls() {
        let database = Database::in_memory().expect("database");
        library_track(&database, "one", "First");
        library_track(&database, "two", "Second");

        let refs = vec![
            PlayRef::Local {
                track_id: "one".to_owned(),
            },
            PlayRef::Provider {
                track: Box::new(remote_track("remote-1")),
            },
            PlayRef::Local {
                track_id: "two".to_owned(),
            },
        ];
        let queue = database
            .replace_queue_refs(&refs, Some(1))
            .expect("persisted queue");
        assert_eq!(queue.current_index, Some(1));
        assert_eq!(queue.entries.len(), 3);
        assert!(queue.entries[0].is_local);
        assert_eq!(queue.entries[0].title, "First");
        assert!(!queue.entries[1].is_local);
        assert_eq!(queue.entries[1].provider.as_deref(), Some("jamendo"));
        assert_eq!(queue.entries[1].track_id, "jamendo:remote-1");
        assert_eq!(queue.entries[1].title, "Remote remote-1");
        assert_eq!(
            queue.entries[1]
                .provider_track
                .as_ref()
                .and_then(|track| track.stream_url.as_deref()),
            None
        );
        assert!(queue.entries[2].is_local);

        let raw: String = database
            .with_connection(|db| {
                db.query_row(
                    "SELECT payload_json FROM queue_entries WHERE position = 1",
                    [],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
            })
            .expect("payload");
        assert!(!raw.contains("expiring.mp3"));
    }

    #[test]
    fn queue_add_and_remove_preserve_remote_entries() {
        let database = Database::in_memory().expect("database");
        library_track(&database, "one", "First");
        database
            .replace_queue(&["one".to_owned()], None)
            .expect("local queue");
        database
            .queue_add_refs(&[PlayRef::Provider {
                track: Box::new(remote_track("remote-1")),
            }])
            .expect("add remote");
        let queue = database.queue().expect("queue");
        assert_eq!(queue.entries.len(), 2);
        assert_eq!(queue.entries[1].track_id, "jamendo:remote-1");

        let queue = database.queue_remove(0).expect("remove local");
        assert_eq!(queue.entries.len(), 1);
        assert_eq!(queue.entries[0].provider.as_deref(), Some("jamendo"));
        assert_eq!(queue.current_index, Some(0));
    }

    #[test]
    fn saving_mixed_queue_creates_playable_playlist_items_in_queue_order() {
        let database = Database::in_memory().expect("database");
        library_track(&database, "local-1", "Local one");
        let refs = vec![
            PlayRef::Local {
                track_id: "local-1".into(),
            },
            PlayRef::Provider {
                track: Box::new(remote_track("remote-1")),
            },
        ];
        database
            .replace_queue_refs(&refs, Some(0))
            .expect("set mixed queue");

        let playlist = database
            .save_queue_as_playlist("Road trip", "Mixed queue")
            .expect("save queue");
        assert_eq!(playlist.name, "Road trip");
        assert_eq!(playlist.imported_count, 2);
        assert!(playlist.track_ids.is_empty());

        let rows = database
            .imported_items(&playlist.id)
            .expect("playlist rows");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].position, 0);
        assert_eq!(rows[0].title, "Local one");
        assert_eq!(rows[0].resolved_kind, "local");
        assert_eq!(rows[1].position, 1);
        assert_eq!(rows[1].title, "Remote remote-1");
        assert_eq!(rows[1].resolved_kind, "jamendo");
        let saved_ref: PlayRef =
            serde_json::from_str(rows[1].resolved_ref.as_deref().expect("provider ref"))
                .expect("valid provider ref");
        let PlayRef::Provider { track } = saved_ref else {
            panic!("expected provider ref");
        };
        assert!(
            track.stream_url.is_none(),
            "expiring stream URLs must not be saved"
        );
        assert_eq!(
            database
                .playlist_import_source(&playlist.id)
                .unwrap()
                .unwrap()
                .0,
            "queue"
        );
    }

    #[test]
    fn saving_an_empty_queue_is_rejected() {
        let database = Database::in_memory().expect("database");
        let error = database
            .save_queue_as_playlist("Empty", "")
            .expect_err("empty queue cannot become playlist");
        assert_eq!(error.code(), "INVALID_INPUT");
    }

    #[test]
    fn queue_write_only_replacement_and_batched_track_lookup_work() {
        let database = Database::in_memory().expect("database");
        library_track(&database, "one", "First");
        library_track(&database, "two", "Second");
        let ids = vec!["one".to_owned(), "two".to_owned(), "one".to_owned()];
        let tracks = database.tracks_by_ids(&ids).expect("batch tracks");
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks["one"].title, "First");
        assert_eq!(tracks["two"].title, "Second");

        database
            .replace_queue_only(&ids, Some(1))
            .expect("queue write without readback");
        let queue = database.queue().expect("queue");
        assert_eq!(queue.entries.len(), 3);
        assert_eq!(queue.current_index, Some(1));
        assert!(queue.entries.iter().all(|entry| entry.is_local));
    }

    #[test]
    fn queue_write_only_rejects_a_missing_track_without_replacing() {
        let database = Database::in_memory().expect("database");
        library_track(&database, "keep", "Keep");
        let original = database
            .replace_queue(&["keep".to_owned()], Some(0))
            .expect("initial queue");
        assert_eq!(original.entries.len(), 1);
        let error = database
            .replace_queue_only(&["keep".to_owned(), "missing".to_owned()], Some(0))
            .expect_err("missing tracks must be rejected");
        assert_eq!(error.code(), "NOT_FOUND");
        let queue = database.queue().expect("queue after failed replace");
        assert_eq!(queue.entries.len(), 1);
        assert_eq!(queue.entries[0].track_id, "keep");
    }
}
