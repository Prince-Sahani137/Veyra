//! Bounded, cancellable local-library scanning and artwork extraction.

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::tag::{Accessor, ItemKey, TagExt};
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::database::Database;
use crate::models::library::{LibraryTrack, ScanProgress, ScanReport, TrackMetadataUpdate};
use crate::util::error::AppError;

const EXTENSIONS: &[&str] = &[
    "flac", "mp3", "m4a", "mp4", "aac", "ogg", "oga", "opus", "wav",
];
/// Files per parallel parse batch. Bounds memory and keeps progress/cancel
/// responsive without paying for a transaction per track.
const SCAN_BATCH_SIZE: usize = 128;
/// Metadata parsing plus artwork decoding is CPU and file-I/O bound; a small
/// cap avoids saturating slow disks on machines with many cores.
const MAX_SCAN_WORKERS: usize = 8;
/// Longest edge of cached cover art. Never upscales smaller embedded images.
const MAX_ARTWORK_EDGE: u32 = 640;

const EXISTS_TRACK_SQL: &str = "SELECT EXISTS(SELECT 1 FROM tracks WHERE path = ?1)";
const UPSERT_TRACK_SQL: &str = r#"INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, track_number, disc_number, year, genre, duration_ms, artwork_hash, added_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16)
    ON CONFLICT(path) DO UPDATE SET file_size=excluded.file_size, modified_ns=excluded.modified_ns, title=excluded.title, artist=excluded.artist, album=excluded.album, album_artist=excluded.album_artist, track_number=excluded.track_number, disc_number=excluded.disc_number, year=excluded.year, genre=excluded.genre, duration_ms=excluded.duration_ms, artwork_hash=excluded.artwork_hash, updated_at=excluded.updated_at, missing_since=NULL"#;
const UPSERT_ARTWORK_SQL: &str = "INSERT INTO artwork_cache(hash, path, width, height, mime_type, byte_size, last_used_at) VALUES (?1, ?2, ?3, ?4, 'image/webp', ?5, ?6) ON CONFLICT(hash) DO UPDATE SET path = excluded.path, width = excluded.width, height = excluded.height, mime_type = excluded.mime_type, byte_size = excluded.byte_size, last_used_at = excluded.last_used_at";

#[derive(Default)]
pub struct ScanControl {
    running: Mutex<bool>,
    cancel: Arc<AtomicBool>,
}

impl ScanControl {
    pub fn begin(&self) -> Result<Arc<AtomicBool>, AppError> {
        let mut running = self
            .running
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if *running {
            return Err(AppError::invalid_input("A library scan is already running"));
        }
        *running = true;
        self.cancel.store(false, Ordering::Release);
        Ok(Arc::clone(&self.cancel))
    }

    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::Release);
    }

    pub fn finish(&self) {
        *self
            .running
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = false;
    }
}

#[derive(Clone)]
struct CachedArtwork {
    hash: String,
    path: String,
    width: u32,
    height: u32,
    byte_size: u64,
}

type ArtworkEntry = Arc<OnceLock<Result<CachedArtwork, String>>>;

/// One scan's artwork deduplication table. A hash is decoded/resized at most
/// once even when many tracks embed the same cover or are scanned in parallel.
struct ArtworkCache {
    directory: PathBuf,
    entries: Mutex<HashMap<String, ArtworkEntry>>,
}

impl ArtworkCache {
    fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            entries: Mutex::new(HashMap::new()),
        }
    }

    fn cache(&self, bytes: &[u8]) -> Result<CachedArtwork, AppError> {
        let hash = hex::encode(Sha256::digest(bytes));
        let entry = {
            let mut entries = self
                .entries
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            Arc::clone(
                entries
                    .entry(hash.clone())
                    .or_insert_with(|| Arc::new(OnceLock::new())),
            )
        };
        let result = entry.get_or_init(|| self.write(&hash, bytes));
        match result {
            Ok(cached) => Ok(cached.clone()),
            Err(error) => Err(AppError::internal(error.clone())),
        }
    }

    fn write(&self, hash: &str, bytes: &[u8]) -> Result<CachedArtwork, String> {
        let destination = self.directory.join(format!("{hash}.webp"));
        let (width, height) = if destination.exists() {
            image::image_dimensions(&destination)
                .map_err(|error| format!("Could not read cached artwork dimensions: {error}"))?
        } else {
            let image = image::load_from_memory(bytes)
                .map_err(|error| format!("Could not decode embedded artwork: {error}"))?;
            // `thumbnail` scales to the requested bounds even when the source
            // is smaller (upscaling a 544px cover to 640px wasted most of the
            // scan's artwork time and made cached files larger).
            let original = (image.width(), image.height());
            let (thumbnail, dimensions) =
                if original.0 <= MAX_ARTWORK_EDGE && original.1 <= MAX_ARTWORK_EDGE {
                    (image, original)
                } else {
                    let thumbnail = image.thumbnail(MAX_ARTWORK_EDGE, MAX_ARTWORK_EDGE);
                    let dimensions = (thumbnail.width(), thumbnail.height());
                    (thumbnail, dimensions)
                };
            let temporary = self
                .directory
                .join(format!(".{hash}.{}.tmp", unique_suffix()));
            let written = (|| -> Result<(), String> {
                let mut file = std::fs::File::create(&temporary).map_err(|e| e.to_string())?;
                thumbnail
                    .write_to(&mut file, image::ImageFormat::WebP)
                    .map_err(|error| format!("Could not cache artwork: {error}"))?;
                file.flush().map_err(|e| e.to_string())?;
                drop(file);
                if let Err(error) = std::fs::rename(&temporary, &destination) {
                    // Another process may have produced the same content
                    // while this scan decoded it. Reuse its file.
                    if destination.exists() {
                        let _ = std::fs::remove_file(&temporary);
                    } else {
                        return Err(format!("Could not cache artwork: {error}"));
                    }
                }
                Ok(())
            })();
            if let Err(error) = written {
                let _ = std::fs::remove_file(&temporary);
                return Err(error);
            }
            dimensions
        };
        let byte_size = std::fs::metadata(&destination)
            .map_err(|error| error.to_string())?
            .len();
        Ok(CachedArtwork {
            hash: hash.to_owned(),
            path: destination.to_string_lossy().into_owned(),
            width,
            height,
            byte_size,
        })
    }
}

fn unique_suffix() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!(
        "{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

struct ScannedFile {
    id: String,
    path: String,
    file_size: i64,
    modified_ns: i64,
    title: String,
    artist: String,
    album: String,
    album_artist: String,
    track_number: u32,
    disc_number: u32,
    year: Option<u32>,
    genre: Option<String>,
    duration_ms: i64,
    artwork: Option<CachedArtwork>,
}

struct PendingFile {
    path: PathBuf,
    path_string: String,
    file_size: i64,
    modified_ns: i64,
}

fn is_audio_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str()))
}

fn file_size_and_modified(metadata: &std::fs::Metadata) -> Result<(i64, i64), AppError> {
    let modified_ns = metadata
        .modified()
        .unwrap_or(std::time::UNIX_EPOCH)
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let modified_ns = i64::try_from(modified_ns.min(i64::MAX as u128)).unwrap_or(i64::MAX);
    let file_size = i64::try_from(metadata.len())
        .map_err(|_| AppError::invalid_input("Audio file exceeds the supported size"))?;
    Ok((file_size, modified_ns))
}

fn parse_scanned_file(
    path: &Path,
    path_string: String,
    file_size: i64,
    modified_ns: i64,
    artwork_cache: &ArtworkCache,
) -> Result<ScannedFile, AppError> {
    let tagged = lofty::read_from_path(path)
        .map_err(|error| AppError::internal(format!("Could not read audio metadata: {error}")))?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    let fallback_title = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Unknown track")
        .replace(['_', '-'], " ");
    let parent = path
        .parent()
        .and_then(|value| value.file_name())
        .and_then(|value| value.to_str())
        .unwrap_or("Unknown album");
    let text = |key: ItemKey| {
        tag.and_then(|tag| tag.get_string(key))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
    };
    let title = text(ItemKey::TrackTitle).unwrap_or(fallback_title);
    let artist = text(ItemKey::TrackArtist).unwrap_or_else(|| "Unknown artist".into());
    let album = text(ItemKey::AlbumTitle).unwrap_or_else(|| parent.to_string());
    let album_artist = text(ItemKey::AlbumArtist).unwrap_or_else(|| artist.clone());
    let genre = tag
        .and_then(|tag| tag.genre())
        .map(|value| value.into_owned());
    let track_number = tag.and_then(|tag| tag.track()).unwrap_or(0);
    let disc_number = tag.and_then(|tag| tag.disk()).unwrap_or(0);
    let year = tag
        .and_then(|tag| tag.get_string(ItemKey::Year))
        .and_then(|value| value.get(..4)?.parse::<u32>().ok());
    let duration_ms = tagged
        .properties()
        .duration()
        .as_millis()
        .min(i64::MAX as u128) as i64;
    let artwork = tag
        .and_then(|tag| {
            tag.get_picture_type(PictureType::CoverFront)
                .or_else(|| tag.pictures().first())
        })
        .map(|picture| picture.data())
        .filter(|data| !data.is_empty())
        .map(|data| artwork_cache.cache(data))
        .transpose()?;
    let id = hex::encode(Sha256::digest(path_string.as_bytes()));
    Ok(ScannedFile {
        id,
        path: path_string,
        file_size,
        modified_ns,
        title,
        artist,
        album,
        album_artist,
        track_number,
        disc_number,
        year,
        genre,
        duration_ms,
        artwork,
    })
}

fn write_scanned_file(
    exists: &mut rusqlite::Statement<'_>,
    insert: &mut rusqlite::Statement<'_>,
    artwork: &mut rusqlite::Statement<'_>,
    file: &ScannedFile,
    root: &str,
    seen_artwork: &mut HashSet<String>,
    timestamp: &str,
) -> Result<bool, AppError> {
    if let Some(cached) = &file.artwork {
        if !seen_artwork.contains(&cached.hash) {
            artwork.execute(rusqlite::params![
                cached.hash,
                cached.path,
                cached.width,
                cached.height,
                i64::try_from(cached.byte_size).unwrap_or(i64::MAX),
                timestamp,
            ])?;
            seen_artwork.insert(cached.hash.clone());
        }
    }
    let existed: bool = exists.query_row([&file.path], |row| row.get(0))?;
    let artwork_hash = file.artwork.as_ref().map(|cached| cached.hash.as_str());
    insert.execute(rusqlite::params![
        file.id,
        file.path,
        root,
        file.file_size,
        file.modified_ns,
        file.title,
        file.artist,
        file.album,
        file.album_artist,
        file.track_number,
        file.disc_number,
        file.year,
        file.genre,
        file.duration_ms,
        artwork_hash,
        timestamp,
    ])?;
    Ok(!existed)
}

fn prefetch_existing(
    db: &Database,
    root: &str,
) -> Result<HashMap<String, (i64, i64, bool)>, AppError> {
    db.with_connection(|connection| {
        let mut statement = connection.prepare(
            "SELECT path, file_size, modified_ns, missing_since IS NOT NULL FROM tracks WHERE folder_path = ?1",
        )?;
        let rows = statement.query_map([root], |row| {
            Ok((
                row.get::<_, String>(0)?,
                (
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, bool>(3)?,
                ),
            ))
        })?;
        let mut existing = HashMap::new();
        for row in rows {
            let (path, fingerprint) = row?;
            existing.insert(path, fingerprint);
        }
        Ok(existing)
    })
}

pub fn scan_folder(
    db: &Database,
    root: &Path,
    cache_dir: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(ScanProgress),
) -> Result<ScanReport, AppError> {
    let root = crate::util::fs::simplify(root.canonicalize()?);
    if !root.is_dir() {
        return Err(AppError::invalid_input(
            "The selected library path is not a folder",
        ));
    }
    let root_string = root.to_string_lossy().to_string();
    db.add_folder(&root_string)?;
    db.with_connection(|connection| {
        connection.execute(
            "UPDATE folders SET status = 'scanning' WHERE path = ?1",
            [&root_string],
        )?;
        Ok(())
    })?;

    let artwork_dir = cache_dir.join("artwork");
    std::fs::create_dir_all(&artwork_dir)?;
    let mut report = ScanReport {
        folder: root_string.clone(),
        scanned: 0,
        inserted: 0,
        updated: 0,
        removed: 0,
        errors: 0,
        cancelled: false,
    };

    // Enumerate the folder once. The previous implementation walked the whole
    // tree once just to count files and then again to scan them.
    let mut files: Vec<PathBuf> = Vec::new();
    let mut walk_errors = 0u64;
    for entry in WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
    {
        match entry {
            Ok(entry) => {
                if entry.file_type().is_file() && is_audio_path(entry.path()) {
                    files.push(entry.into_path());
                }
            }
            Err(_) => {
                report.errors += 1;
                walk_errors += 1;
            }
        }
    }
    let total = files.len() as u64;
    progress(ScanProgress {
        folder: root_string.clone(),
        scanned: 0,
        total: Some(total),
        errors: report.errors,
        state: "scanning".into(),
    });

    let existing = prefetch_existing(db, &root_string)?;
    let mut seen = HashSet::with_capacity(files.len());
    let mut restored = Vec::new();
    let mut pending: Vec<PendingFile> = Vec::new();
    for path in files {
        if cancel.load(Ordering::Acquire) {
            report.cancelled = true;
            break;
        }
        let path_string = path.to_string_lossy().to_string();
        seen.insert(path_string.clone());
        if existing
            .get(&path_string)
            .is_some_and(|(_, _, missing)| *missing)
        {
            restored.push(path_string.clone());
        }
        let metadata = match std::fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                report.errors += 1;
                report.scanned += 1;
                tracing::warn!(path = %path.display(), error = %error, "could not scan audio file");
                continue;
            }
        };
        let (file_size, modified_ns) = match file_size_and_modified(&metadata) {
            Ok(values) => values,
            Err(error) => {
                report.errors += 1;
                report.scanned += 1;
                tracing::warn!(path = %path.display(), error = %error, "could not scan audio file");
                continue;
            }
        };
        if existing
            .get(&path_string)
            .is_some_and(|(size, modified, _)| *size == file_size && *modified == modified_ns)
        {
            report.scanned += 1;
            report.updated += 1;
            // A warm rescan is one stat per file; avoid flooding the UI with
            // one event per unchanged track while still reporting progress.
            if report.scanned.is_multiple_of(1024) {
                progress(ScanProgress {
                    folder: root_string.clone(),
                    scanned: report.scanned,
                    total: Some(total),
                    errors: report.errors,
                    state: "scanning".into(),
                });
            }
            continue;
        }
        pending.push(PendingFile {
            path,
            path_string,
            file_size,
            modified_ns,
        });
    }

    if !report.cancelled && !pending.is_empty() {
        let artwork_cache = ArtworkCache::new(artwork_dir);
        let workers = std::thread::available_parallelism()
            .map(|value| value.get())
            .unwrap_or(1)
            .clamp(1, MAX_SCAN_WORKERS);
        let mut seen_artwork: HashSet<String> = HashSet::new();
        for chunk in pending.chunks(SCAN_BATCH_SIZE) {
            if cancel.load(Ordering::Acquire) {
                report.cancelled = true;
                break;
            }
            let mut results: Vec<Option<Result<ScannedFile, AppError>>> =
                (0..chunk.len()).map(|_| None).collect();
            let worker_count = workers.min(chunk.len());
            let chunk_size = chunk.len().div_ceil(worker_count);
            std::thread::scope(|scope| {
                for (input, output) in chunk.chunks(chunk_size).zip(results.chunks_mut(chunk_size))
                {
                    let artwork_cache = &artwork_cache;
                    scope.spawn(move || {
                        for (file, slot) in input.iter().zip(output.iter_mut()) {
                            if cancel.load(Ordering::Acquire) {
                                break;
                            }
                            let result = parse_scanned_file(
                                &file.path,
                                file.path_string.clone(),
                                file.file_size,
                                file.modified_ns,
                                artwork_cache,
                            );
                            if let Err(error) = &result {
                                #[cfg(test)]
                                eprintln!("could not scan {}: {error}", file.path.display());
                                tracing::warn!(
                                    path = %file.path.display(),
                                    error = %error,
                                    "could not scan audio file"
                                );
                            }
                            *slot = Some(result);
                        }
                    });
                }
            });
            let chunk_cancelled = cancel.load(Ordering::Acquire);
            let (chunk_inserted, completed, chunk_errors) = db.with_connection(|connection| {
                let transaction = connection.transaction()?;
                let timestamp = crate::database::timestamp();
                let mut chunk_inserted = 0u64;
                let mut completed = 0u64;
                let mut chunk_errors = 0u64;
                {
                    let mut exists = transaction.prepare(EXISTS_TRACK_SQL)?;
                    let mut insert = transaction.prepare(UPSERT_TRACK_SQL)?;
                    let mut artwork = transaction.prepare(UPSERT_ARTWORK_SQL)?;
                    for result in results.iter_mut().flatten() {
                        completed += 1;
                        match result {
                            Ok(file) => match write_scanned_file(
                                &mut exists,
                                &mut insert,
                                &mut artwork,
                                file,
                                &root_string,
                                &mut seen_artwork,
                                &timestamp,
                            ) {
                                Ok(inserted) => {
                                    if inserted {
                                        chunk_inserted += 1;
                                    }
                                }
                                Err(error) => {
                                    chunk_errors += 1;
                                    tracing::warn!(
                                        path = %file.path,
                                        error = %error,
                                        "could not save scanned audio file"
                                    );
                                }
                            },
                            Err(_) => chunk_errors += 1,
                        }
                    }
                }
                transaction.commit()?;
                Ok((chunk_inserted, completed, chunk_errors))
            })?;
            report.inserted += chunk_inserted;
            report.updated += completed.saturating_sub(chunk_inserted + chunk_errors);
            report.errors += chunk_errors;
            report.scanned += completed;
            progress(ScanProgress {
                folder: root_string.clone(),
                scanned: report.scanned,
                total: Some(total),
                errors: report.errors,
                state: "scanning".into(),
            });
            if chunk_cancelled {
                report.cancelled = true;
                break;
            }
        }
    }

    if !report.cancelled {
        // An incomplete walk cannot tell absent files from unreadable folders.
        // Keep the previous state instead of hiding a whole library by mistake.
        let can_mark_missing = walk_errors == 0;
        let missing: Vec<String> = if can_mark_missing {
            existing
                .keys()
                .filter(|path| !seen.contains(*path))
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        let timestamp = crate::database::timestamp();
        report.removed = db.with_connection(|connection| {
            let transaction = connection.transaction()?;
            {
                let mut clear = transaction
                    .prepare("UPDATE tracks SET missing_since = NULL WHERE path = ?1 AND missing_since IS NOT NULL")?;
                for path in &restored {
                    clear.execute([path])?;
                }
                let mut mark = transaction.prepare(
                    "UPDATE tracks SET missing_since = ?2 WHERE path = ?1 AND missing_since IS NULL",
                )?;
                let mut marked = 0u64;
                for path in &missing {
                    marked += mark.execute(rusqlite::params![path, timestamp])? as u64;
                }
                drop(clear);
                drop(mark);
                transaction.commit()?;
                Ok(marked)
            }
        })?;
    }

    let status = if report.cancelled {
        "cancelled"
    } else {
        "ready"
    };
    db.with_connection(|connection| {
        connection.execute(
            "UPDATE folders SET status = ?1, last_scan_at = ?2 WHERE path = ?3",
            rusqlite::params![status, crate::database::timestamp(), root_string],
        )?;
        Ok(())
    })?;
    Ok(report)
}

/// Imports one audio file and returns its library row.
///
/// Used after a provider download: the file already exists, so a full folder
/// scan would be wasteful. The containing folder is registered first, which
/// makes the download visible under Library and in Settings → Folders.
pub fn import_file(
    db: &Database,
    path: &Path,
    root: &Path,
    cache_dir: &Path,
) -> Result<LibraryTrack, AppError> {
    let artwork_dir = cache_dir.join("artwork");
    std::fs::create_dir_all(&artwork_dir)?;
    let path =
        crate::util::fs::simplify(path.canonicalize().unwrap_or_else(|_| path.to_path_buf()));
    let root =
        crate::util::fs::simplify(root.canonicalize().unwrap_or_else(|_| root.to_path_buf()));
    let root_string = root.to_string_lossy().to_string();
    db.add_folder(&root_string)?;
    let metadata = std::fs::metadata(&path)?;
    let (file_size, modified_ns) = file_size_and_modified(&metadata)?;
    let path_string = path.to_string_lossy().to_string();
    let artwork_cache = ArtworkCache::new(artwork_dir);
    let parsed = parse_scanned_file(
        &path,
        path_string.clone(),
        file_size,
        modified_ns,
        &artwork_cache,
    )?;
    db.with_connection(|connection| {
        let transaction = connection.transaction()?;
        let timestamp = crate::database::timestamp();
        let mut seen_artwork = HashSet::new();
        {
            let mut exists = transaction.prepare(EXISTS_TRACK_SQL)?;
            let mut insert = transaction.prepare(UPSERT_TRACK_SQL)?;
            let mut artwork = transaction.prepare(UPSERT_ARTWORK_SQL)?;
            write_scanned_file(
                &mut exists,
                &mut insert,
                &mut artwork,
                &parsed,
                &root_string,
                &mut seen_artwork,
                &timestamp,
            )?;
        }
        transaction.execute(
            "UPDATE folders SET status = 'ready', last_scan_at = ?1 WHERE path = ?2",
            rusqlite::params![timestamp, root_string],
        )?;
        transaction.commit()?;
        Ok(())
    })?;
    let id = hex::encode(Sha256::digest(path_string.as_bytes()));
    db.track(&id)
}

/// Validates user-edited tags, writes them into the audio file with lofty,
/// then refreshes the library row and embedded-artwork cache from disk.
pub fn edit_tags(
    db: &Database,
    track_id: &str,
    update: &TrackMetadataUpdate,
    cache_dir: &Path,
) -> Result<LibraryTrack, AppError> {
    let title = update.title.trim();
    let artist = update.artist.trim();
    let album = update.album.trim();
    let album_artist = update.album_artist.trim();
    let genre = update
        .genre
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if title.is_empty() {
        return Err(AppError::invalid_input("Title must not be empty"));
    }
    if artist.is_empty() {
        return Err(AppError::invalid_input("Artist must not be empty"));
    }
    if album.is_empty() {
        return Err(AppError::invalid_input("Album must not be empty"));
    }
    if title.chars().count() > 500 || artist.chars().count() > 500 || album.chars().count() > 500 {
        return Err(AppError::invalid_input(
            "Title, artist and album must be at most 500 characters",
        ));
    }
    if album_artist.chars().count() > 500 || genre.is_some_and(|value| value.chars().count() > 200)
    {
        return Err(AppError::invalid_input("Tag value is too long"));
    }
    if update.track_number > 9_999 || update.disc_number > 9_999 {
        return Err(AppError::invalid_input(
            "Track and disc numbers must be between 0 and 9999",
        ));
    }
    if update.year.is_some_and(|year| year > 9_999) {
        return Err(AppError::invalid_input("Year must be between 0 and 9999"));
    }

    let track = db.track(track_id)?;
    let path = Path::new(&track.path);
    if !path.is_file() {
        return Err(AppError::not_found(
            "The audio file is no longer available on disk",
        ));
    }
    let mut tagged = lofty::read_from_path(path)
        .map_err(|error| AppError::internal(format!("Could not read audio metadata: {error}")))?;
    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag_mut().is_none() {
        tagged.insert_tag(lofty::tag::Tag::new(tag_type));
    }
    let tag = tagged
        .primary_tag_mut()
        .ok_or_else(|| AppError::unsupported("This audio format does not support editable tags"))?;
    tag.set_title(title.to_owned());
    tag.set_artist(artist.to_owned());
    tag.set_album(album.to_owned());
    tag.insert_text(
        ItemKey::AlbumArtist,
        if album_artist.is_empty() {
            artist.to_owned()
        } else {
            album_artist.to_owned()
        },
    );
    if update.track_number == 0 {
        tag.remove_track();
    } else {
        tag.set_track(update.track_number);
    }
    if update.disc_number == 0 {
        tag.remove_disk();
    } else {
        tag.set_disk(update.disc_number);
    }
    match update.year {
        Some(year) => {
            tag.insert_text(ItemKey::Year, year.to_string());
        }
        None => {
            tag.remove_key(ItemKey::Year);
        }
    }
    match genre {
        Some(genre) => tag.set_genre(genre.to_owned()),
        None => tag.remove_genre(),
    }
    tag.save_to_path(path, WriteOptions::default())
        .map_err(|error| AppError::internal(format!("Could not write audio tags: {error}")))?;

    refresh_track(db, track_id, cache_dir)
}

/// Re-reads a single library file into SQLite after an external or tag edit.
fn refresh_track(
    db: &Database,
    track_id: &str,
    cache_dir: &Path,
) -> Result<LibraryTrack, AppError> {
    let (path, folder_path) = db.with_connection(|connection| {
        connection
            .query_row(
                "SELECT path, folder_path FROM tracks WHERE id = ?1",
                [track_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::not_found("Track not found"),
                error => error.into(),
            })
    })?;
    let path = PathBuf::from(&path);
    let metadata = std::fs::metadata(&path)?;
    let (file_size, modified_ns) = file_size_and_modified(&metadata)?;
    let artwork_dir = cache_dir.join("artwork");
    std::fs::create_dir_all(&artwork_dir)?;
    let artwork_cache = ArtworkCache::new(artwork_dir);
    let parsed = parse_scanned_file(
        &path,
        path.to_string_lossy().into_owned(),
        file_size,
        modified_ns,
        &artwork_cache,
    )?;
    db.with_connection(|connection| {
        let transaction = connection.transaction()?;
        let timestamp = crate::database::timestamp();
        let mut seen_artwork = HashSet::new();
        {
            let mut exists = transaction.prepare(EXISTS_TRACK_SQL)?;
            let mut insert = transaction.prepare(UPSERT_TRACK_SQL)?;
            let mut artwork = transaction.prepare(UPSERT_ARTWORK_SQL)?;
            write_scanned_file(
                &mut exists,
                &mut insert,
                &mut artwork,
                &parsed,
                &folder_path,
                &mut seen_artwork,
                &timestamp,
            )?;
        }
        transaction.commit()?;
        Ok(())
    })?;
    db.track(track_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_paths_have_stable_ids() {
        let first = hex::encode(Sha256::digest(b"/music/a.flac"));
        let second = hex::encode(Sha256::digest(b"/music/a.flac"));
        assert_eq!(first, second);
        assert_ne!(first, hex::encode(Sha256::digest(b"/music/b.flac")));
    }

    #[test]
    fn scans_a_wav_fixture_idempotently_and_preserves_missing_tracks() {
        let directory = tempfile::tempdir().expect("fixture directory");
        let music = directory.path().join("music");
        std::fs::create_dir(&music).expect("music directory");
        let wav = music.join("silent_fixture.wav");
        let sample_rate = 8_000u32;
        let samples = 8_000u32;
        let data_size = samples * 2;
        let mut bytes = Vec::with_capacity((44 + data_size) as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_size).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_size.to_le_bytes());
        bytes.resize((44 + data_size) as usize, 0);
        std::fs::write(&wav, &bytes).expect("WAV fixture");
        let database = Database::in_memory().expect("database");
        let cancel = AtomicBool::new(false);
        let first =
            scan_folder(&database, &music, directory.path(), &cancel, |_| {}).expect("first scan");
        assert_eq!(first.inserted, 1);
        assert_eq!(first.errors, 0);
        let tracks = database.list_tracks(None, "title", 1, 10).expect("tracks");
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].title, "silent fixture");
        assert_eq!(tracks[0].duration_ms, 1_000);
        assert!(database.toggle_liked_track(&tracks[0].id).expect("like"));
        let playlist = database
            .create_playlist("Keep", "")
            .expect("create playlist");
        database
            .add_playlist_track(&playlist.id, &tracks[0].id)
            .expect("playlist entry");
        let second =
            scan_folder(&database, &music, directory.path(), &cancel, |_| {}).expect("second scan");
        assert_eq!(second.inserted, 0);
        assert_eq!(database.stats().expect("stats").tracks, 1);
        std::fs::remove_file(&wav).expect("remove fixture");
        let third =
            scan_folder(&database, &music, directory.path(), &cancel, |_| {}).expect("third scan");
        assert_eq!(third.removed, 1);
        assert_eq!(database.stats().expect("stats").tracks, 0);
        assert!(database
            .list_tracks(None, "title", 1, 10)
            .expect("tracks")
            .is_empty());
        let folder = &database.folders().expect("folders")[0];
        assert_eq!(folder.track_count, 0);
        let like_count: i64 = database
            .with_connection(|db| {
                Ok(db.query_row("SELECT COUNT(*) FROM liked_tracks", [], |row| row.get(0))?)
            })
            .expect("like count");
        assert_eq!(like_count, 1);
        assert_eq!(
            database.playlists().expect("playlists")[0].track_ids,
            vec![tracks[0].id.clone()]
        );
        std::fs::write(&wav, &bytes).expect("restore fixture");
        let fourth =
            scan_folder(&database, &music, directory.path(), &cancel, |_| {}).expect("fourth scan");
        assert_eq!(fourth.removed, 0);
        assert_eq!(database.stats().expect("stats").tracks, 1);
        let restored = database.liked_tracks().expect("restored like");
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].id, tracks[0].id);
        assert_eq!(
            database.playlists().expect("playlists")[0].track_ids,
            vec![tracks[0].id.clone()]
        );
    }

    #[test]
    fn import_file_adds_one_download_without_a_folder_scan() {
        let directory = tempfile::tempdir().expect("fixture directory");
        let downloads = directory.path().join("downloads");
        std::fs::create_dir(&downloads).expect("downloads directory");
        let file = downloads.join("downloaded.wav");
        std::fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/tagged.wav"),
            &file,
        )
        .expect("copy fixture");
        let database = Database::in_memory().expect("database");
        let track = import_file(&database, &file, &downloads, directory.path()).expect("import");

        assert_eq!(track.title, "Fixture title");
        assert_eq!(track.artist, "Fixture artist");
        assert_eq!(database.stats().expect("stats").tracks, 1);
        let folders = database.folders().expect("folders");
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].status, "ready");
        assert_eq!(folders[0].track_count, 1);
    }

    #[test]
    fn reads_committed_tag_and_artwork_fixtures() {
        let directory = tempfile::tempdir().expect("fixture directory");
        let music = directory.path().join("music");
        std::fs::create_dir(&music).expect("music directory");
        for name in ["tagged.wav", "tagged.flac", "tagged.mp3"] {
            std::fs::copy(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("tests/fixtures")
                    .join(name),
                music.join(name),
            )
            .expect("copy fixture");
        }
        let database = Database::in_memory().expect("database");
        let cancel = AtomicBool::new(false);
        let report = scan_folder(&database, &music, directory.path(), &cancel, |_| {})
            .expect("scan fixtures");
        assert_eq!(
            report.inserted, 3,
            "all fixture files should parse: {report:?}"
        );
        assert_eq!(report.errors, 0, "fixture failures: {report:?}");
        let tracks = database.list_tracks(None, "title", 1, 10).expect("tracks");
        assert!(
            tracks
                .iter()
                .any(|track| track.title == "Fixture title" && track.artist == "Fixture artist"),
            "WAV track: {tracks:?}"
        );
        let flac = tracks
            .iter()
            .find(|track| track.title == "Tagged FLAC")
            .expect("FLAC tags");
        assert_eq!(flac.artist, "Fixture Artist");
        assert_eq!(flac.album, "Fixture Album");
        assert_eq!(flac.album_artist, "Fixture Album Artist");
        assert_eq!(flac.track_number, 3);
        assert_eq!(flac.disc_number, 1);
        assert_eq!(
            flac.year, None,
            "DATE is separate from the explicit YEAR item"
        );
        assert_eq!(flac.genre.as_deref(), Some("Ambient"));
        assert!(tracks
            .iter()
            .any(|track| track.title == "Tagged MP3" && track.album == "Fixture Album"));
        let artwork = flac.artwork_url.as_deref().expect("embedded artwork URL");
        let hash = crate::util::artwork::hash_from_url(artwork).expect("artwork hash");
        assert!(directory
            .path()
            .join("artwork")
            .join(format!("{hash}.webp"))
            .is_file());
    }

    #[test]
    fn cancellation_is_shared() {
        let control = ScanControl::default();
        let token = control.begin().expect("scan can start");
        control.cancel();
        assert!(token.load(Ordering::Acquire));
        control.finish();
        assert!(control.begin().is_ok());
    }
}
