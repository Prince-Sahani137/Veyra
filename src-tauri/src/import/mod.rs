//! Matching and storage for imported playlists.
//!
//! Matching uses the same precedence as home recommendations: local library
//! first, then Jamendo, then YouTube Music when the provider is enabled in Settings. Unmatched rows are stored so the UI can offer a manual search.

pub mod file;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use crate::catalog::matching::{LocalMatcher, MatchCandidate};
use crate::database::import::ResolvedImportItem;
use crate::database::Database;
use crate::models::import::{
    ImportPlaylist, ImportProgress, ImportReport, ImportSelection, ImportTrack, UnmatchedItem,
};
use crate::providers::types::ProviderTrack;
use crate::recommend::resolve::{OnlineResolver, OnlineSearch, ResolveCache};
use crate::recommend::{build_searchers, DatabaseResolveCache, EngineInput};
use crate::util::error::AppError;

/// At most this many online searches per import job (cached ones do not count).
const IMPORT_RESOLVE_BUDGET: usize = 600;
/// Online matches run this many at a time (LastWave uses 5 as well).
const MATCH_WORKERS: usize = 5;

/// Answers from the parallel warm-up first, then the SQLite cache.
struct WarmCache<'a> {
    warm: HashMap<String, Vec<ProviderTrack>>,
    database: DatabaseResolveCache<'a>,
}

impl ResolveCache for WarmCache<'_> {
    fn get(&self, key: &str) -> Option<Vec<ProviderTrack>> {
        self.warm
            .get(key)
            .cloned()
            .or_else(|| self.database.get(key))
    }

    fn put(&self, key: &str, provider: &str, tracks: &[ProviderTrack]) {
        self.database.put(key, provider, tracks);
    }
}

pub struct ImportRunner<'a> {
    database: &'a Database,
    resolver_engine: EngineInput<'a>,
    cancel: &'a dyn Fn() -> bool,
    progress: &'a dyn Fn(ImportProgress),
}

impl<'a> ImportRunner<'a> {
    pub fn new(
        database: &'a Database,
        ytmusic_enabled: bool,
        cancel: &'a dyn Fn() -> bool,
        progress: &'a dyn Fn(ImportProgress),
    ) -> Self {
        let mut engine = EngineInput::from_database(database);
        // An explicit import is a user action, so online matching is allowed
        // even while home recommendations stay local-only.
        engine.online = true;
        engine.ytmusic_enabled = ytmusic_enabled;
        Self {
            database,
            resolver_engine: engine,
            cancel,
            progress,
        }
    }

    /// Resolve, store and report one import job.
    pub fn run(
        &self,
        mut playlists: Vec<ImportPlaylist>,
        selection: &ImportSelection,
    ) -> Result<ImportReport, AppError> {
        let wanted: HashSet<&str> = selection.playlist_refs.iter().map(String::as_str).collect();
        if !wanted.is_empty() {
            playlists.retain(|playlist| wanted.contains(playlist.source_ref.as_str()));
        }

        let tracks = self
            .database
            .search_tracks(None, None, "recent", 1, 10_000)?;
        let matcher = LocalMatcher::new(&tracks);
        let searchers = build_searchers(&self.resolver_engine);
        let warm = self.warm_online_matches(&playlists, &matcher, &searchers);
        let cache = WarmCache {
            warm,
            database: DatabaseResolveCache {
                database: self.database,
            },
        };
        let resolver = OnlineResolver::new(&searchers, Some(&cache), IMPORT_RESOLVE_BUDGET);
        let total: u64 = playlists.iter().map(|p| p.tracks.len() as u64).sum();

        let mut report = ImportReport {
            skipped_episodes: 0,
            skipped_local_files: 0,
            ..ImportReport::default()
        };
        let mut done = 0u64;

        for playlist in &playlists {
            if (self.cancel)() {
                report.cancelled = true;
                break;
            }
            let playlist_id = self.import_playlist(
                playlist,
                selection,
                &matcher,
                &resolver,
                &mut report,
                &mut done,
                total,
            )?;
            report.playlists += 1;
            report.playlist_ids.push(playlist_id);
        }

        (self.progress)(ImportProgress {
            stage: "done".into(),
            done,
            total,
            message: if report.cancelled {
                "Import cancelled".into()
            } else {
                format!(
                    "Matched {} of {} songs",
                    report.items - report.unmatched,
                    report.items
                )
            },
        });
        Ok(report)
    }

    /// Searches every track that has no local match, `MATCH_WORKERS` at a time.
    ///
    /// The sequential pass that follows then finds each answer already in the
    /// returned map, so a 100-song playlist costs about a fifth of the time
    /// and is no longer cut off after the first few dozen searches.
    fn warm_online_matches(
        &self,
        playlists: &[ImportPlaylist],
        matcher: &LocalMatcher<'_>,
        searchers: &[Box<dyn OnlineSearch>],
    ) -> HashMap<String, Vec<ProviderTrack>> {
        let cache = DatabaseResolveCache {
            database: self.database,
        };
        let mut wanted: Vec<(String, String, usize)> = Vec::new();
        let mut seen = HashSet::new();
        for track in playlists.iter().flat_map(|playlist| &playlist.tracks) {
            let candidate = MatchCandidate::new(&track.title, &track.artist)
                .with_duration(track.duration_ms)
                .with_isrc(track.isrc.as_deref());
            if matcher.best(&candidate, 0.84).is_some() {
                continue;
            }
            let query = format!("{} {}", track.title, track.artist);
            for (index, searcher) in searchers.iter().enumerate() {
                let key = format!("{}:{}", searcher.name(), query.to_lowercase());
                if seen.insert(key.clone()) && cache.get(&key).is_none() {
                    wanted.push((key, query.clone(), index));
                }
            }
        }
        if wanted.is_empty() {
            return HashMap::new();
        }
        let workers = MATCH_WORKERS.min(wanted.len());
        let next = AtomicUsize::new(0);
        let finished = AtomicUsize::new(0);
        let stop = AtomicBool::new(false);
        let results = std::sync::Mutex::new(HashMap::new());
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| {
                    while !stop.load(Ordering::Relaxed) {
                        let at = next.fetch_add(1, Ordering::Relaxed);
                        let Some((key, query, index)) = wanted.get(at) else {
                            break;
                        };
                        if let Ok(tracks) = searchers[*index].search_tracks(query, 5) {
                            if let Ok(mut map) = results.lock() {
                                map.insert(key.clone(), tracks);
                            }
                        }
                    }
                    finished.fetch_add(1, Ordering::Release);
                });
            }
            // `cancel` is not `Sync`, so only this thread may call it.
            while finished.load(Ordering::Acquire) < workers {
                if (self.cancel)() {
                    stop.store(true, Ordering::Relaxed);
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        });
        results.into_inner().unwrap_or_default()
    }

    #[allow(clippy::too_many_arguments)]
    fn import_playlist(
        &self,
        playlist: &ImportPlaylist,
        selection: &ImportSelection,
        matcher: &LocalMatcher<'_>,
        resolver: &OnlineResolver<'_>,
        report: &mut ImportReport,
        done: &mut u64,
        total: u64,
    ) -> Result<String, AppError> {
        let stored = self
            .database
            .upsert_import_playlist(
                &playlist.source,
                &playlist.source_ref,
                &playlist.name,
                &playlist.description,
                playlist.snapshot_id.as_deref(),
            )?
            .id;

        let mut seen = HashSet::new();
        let mut rows = Vec::new();
        let mut local_ids = Vec::new();
        for (position, track) in playlist.tracks.iter().enumerate() {
            if (self.cancel)() {
                report.cancelled = true;
                break;
            }
            *done += 1;
            if selection.skip_duplicates {
                let key = format!(
                    "{}|{}",
                    crate::catalog::matching::normalise(&track.title),
                    crate::catalog::matching::normalise(&track.artist)
                );
                if !seen.insert(key) {
                    report.skipped_duplicates += 1;
                    continue;
                }
            }
            report.items += 1;
            let row = resolve_track(matcher, resolver, track, position as u32);
            match row.resolved_kind.as_str() {
                "local" => {
                    report.matched_local += 1;
                    if let Ok(crate::models::player::PlayRef::Local { track_id }) =
                        serde_json::from_str::<crate::models::player::PlayRef>(
                            row.resolved_ref.as_deref().unwrap_or("null"),
                        )
                    {
                        local_ids.push(track_id);
                    }
                }
                "jamendo" => report.matched_jamendo += 1,
                "ytmusic" => report.matched_ytmusic += 1,
                _ => {
                    report.unmatched += 1;
                    report.unmatched_items.push(UnmatchedItem {
                        title: track.title.clone(),
                        artist: track.artist.clone(),
                        album: track.album.clone(),
                        source_ref: track.source_ref.clone(),
                    });
                }
            }
            rows.push(row);
            if (*done).is_multiple_of(10) || *done == total {
                (self.progress)(ImportProgress {
                    stage: "matching".into(),
                    done: *done,
                    total,
                    message: format!("Matching {}", playlist.name),
                });
            }
        }

        self.database.replace_imported_items(&stored, &rows)?;
        self.database.link_imported_tracks(&stored, &local_ids)?;
        Ok(stored)
    }
}

fn resolve_track(
    matcher: &LocalMatcher<'_>,
    resolver: &OnlineResolver<'_>,
    track: &ImportTrack,
    position: u32,
) -> ResolvedImportItem {
    let candidate = MatchCandidate::new(&track.title, &track.artist)
        .with_duration(track.duration_ms)
        .with_isrc(track.isrc.as_deref());
    let resolved = resolver.resolve(matcher, &candidate);
    let (kind, reference) = match resolved {
        Some(found) if found.is_local => ("local", Some(found.reference)),
        Some(found) => (
            match found.provider.as_str() {
                "jamendo" => "jamendo",
                "ytmusic" => "ytmusic",
                _ => "unmatched",
            },
            Some(found.reference),
        ),
        None => ("unmatched", None),
    };
    let resolved_ref = reference.and_then(|reference| serde_json::to_string(&reference).ok());
    ResolvedImportItem {
        position,
        source: track.source.clone(),
        source_ref: track.source_ref.clone(),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        isrc: track.isrc.clone(),
        duration_ms: track.duration_ms,
        resolved_kind: kind.into(),
        resolved_ref,
    }
}

/// Rebuild an import playlist from stored rows so "Re-match" can run again.
pub fn playlist_from_items(
    name: &str,
    source: &str,
    source_ref: &str,
    items: &[crate::models::import::ImportedItem],
) -> ImportPlaylist {
    ImportPlaylist {
        source: source.to_owned(),
        source_ref: source_ref.to_owned(),
        name: name.to_owned(),
        description: String::new(),
        snapshot_id: None,
        tracks: items
            .iter()
            .map(|item| ImportTrack {
                source: item.source.clone(),
                source_ref: item.source_ref.clone(),
                title: item.title.clone(),
                artist: item.artist.clone(),
                album: item.album.clone(),
                isrc: item.isrc.clone(),
                duration_ms: item.duration_ms,
                added_at: None,
            })
            .collect(),
    }
}
