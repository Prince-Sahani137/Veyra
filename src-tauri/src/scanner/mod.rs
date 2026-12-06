//! Bounded, cancellable local-library scanning and artwork extraction.

use std::collections::HashSet;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::tag::{Accessor, ItemKey};
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::database::Database;
use crate::models::library::{LibraryTrack, ScanProgress, ScanReport};
use crate::util::error::AppError;

const EXTENSIONS: &[&str] = &[
    "flac", "mp3", "m4a", "mp4", "aac", "ogg", "oga", "opus", "wav",
];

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
    let mut seen = HashSet::new();
    let total = audio_files(&root).len() as u64;
    progress(ScanProgress {
        folder: root_string.clone(),
        scanned: 0,
        total: Some(total),
        errors: 0,
        state: "scanning".into(),
    });

    for entry in WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
    {
        if cancel.load(Ordering::Acquire) {
            report.cancelled = true;
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                report.errors += 1;
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str()))
        {
            continue;
        }
        let path_string = path.to_string_lossy().to_string();
        seen.insert(path_string.clone());
        match scan_file(db, path, &root_string, &artwork_dir) {
            Ok(inserted) => {
                if inserted {
                    report.inserted += 1;
                } else {
                    report.updated += 1;
                }
            }
            Err(error) => {
                report.errors += 1;
                #[cfg(test)]
                eprintln!("could not scan {}: {error}", path.display());
                tracing::warn!(path = %path.display(), error = %error, "could not scan audio file");
            }
        }
        report.scanned += 1;
        progress(ScanProgress {
            folder: root_string.clone(),
            scanned: report.scanned,
            total: Some(total),
            errors: report.errors,
            state: "scanning".into(),
        });
    }

    if !report.cancelled {
        report.removed = db.with_connection(|connection| {
            let existing = {
                let mut statement =
                    connection.prepare("SELECT path FROM tracks WHERE folder_path = ?1")?;
                let paths = statement.query_map([&root_string], |row| row.get::<_, String>(0))?;
                paths.collect::<Result<HashSet<_>, _>>()?
            };
            let missing: Vec<String> = existing.difference(&seen).cloned().collect();
            let transaction = connection.transaction()?;
            for path in &missing {
                transaction.execute("DELETE FROM tracks WHERE path = ?1", [path])?;
            }
            transaction.commit()?;
            Ok(missing.len() as u64)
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
    scan_file(db, &path, &root_string, &artwork_dir)?;
    db.with_connection(|connection| {
        connection.execute(
            "UPDATE folders SET status = 'ready', last_scan_at = ?1 WHERE path = ?2",
            rusqlite::params![crate::database::timestamp(), root_string],
        )?;
        Ok(())
    })?;
    let id = hex::encode(Sha256::digest(path.to_string_lossy().as_bytes()));
    db.track(&id)
}

fn scan_file(db: &Database, path: &Path, root: &str, artwork_dir: &Path) -> Result<bool, AppError> {
    let metadata = std::fs::metadata(path)?;
    let modified_ns = metadata
        .modified()
        .unwrap_or(std::time::UNIX_EPOCH)
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let modified_ns = i64::try_from(modified_ns.min(i64::MAX as u128)).unwrap_or(i64::MAX);
    let path_string = path.to_string_lossy().to_string();
    let file_size = i64::try_from(metadata.len())
        .map_err(|_| AppError::invalid_input("Audio file exceeds the supported size"))?;
    let unchanged = db.with_connection(|connection| {
        Ok(connection.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE path = ?1 AND file_size = ?2 AND modified_ns = ?3)", rusqlite::params![path_string, file_size, modified_ns], |row| row.get::<_, bool>(0))?)
    })?;
    if unchanged {
        return Ok(false);
    }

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
    let artwork_hash = tag
        .and_then(|tag| {
            tag.get_picture_type(PictureType::CoverFront)
                .or_else(|| tag.pictures().first())
        })
        .map(|picture| picture.data())
        .filter(|data| !data.is_empty())
        .map(|data| cache_artwork(db, artwork_dir, data))
        .transpose()?;
    let id = hex::encode(Sha256::digest(path_string.as_bytes()));
    let inserted = db.with_connection(|connection| {
        let exists = connection.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE path = ?1)", [&path_string], |row| row.get::<_, bool>(0))?;
        connection.execute(r#"INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, track_number, disc_number, year, genre, duration_ms, artwork_hash, added_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16)
            ON CONFLICT(path) DO UPDATE SET file_size=excluded.file_size, modified_ns=excluded.modified_ns, title=excluded.title, artist=excluded.artist, album=excluded.album, album_artist=excluded.album_artist, track_number=excluded.track_number, disc_number=excluded.disc_number, year=excluded.year, genre=excluded.genre, duration_ms=excluded.duration_ms, artwork_hash=excluded.artwork_hash, updated_at=excluded.updated_at"#,
            rusqlite::params![id, path_string, root, file_size, modified_ns, title, artist, album, album_artist, track_number, disc_number, year, genre, duration_ms, artwork_hash, crate::database::timestamp()])?;
        Ok(!exists)
    })?;
    Ok(inserted)
}

fn cache_artwork(db: &Database, directory: &Path, bytes: &[u8]) -> Result<String, AppError> {
    let hash = hex::encode(Sha256::digest(bytes));
    let destination = directory.join(format!("{hash}.webp"));
    let image = if destination.exists() {
        None
    } else {
        Some(image::load_from_memory(bytes).map_err(|error| {
            AppError::internal(format!("Could not decode embedded artwork: {error}"))
        })?)
    };
    if let Some(image) = image {
        let thumbnail = image.thumbnail(640, 640);
        let temporary = directory.join(format!(".{hash}.tmp"));
        {
            let mut file = std::fs::File::create(&temporary)?;
            thumbnail
                .write_to(&mut file, image::ImageFormat::WebP)
                .map_err(|error| AppError::internal(format!("Could not cache artwork: {error}")))?;
            file.flush()?;
        }
        std::fs::rename(&temporary, &destination)?;
    }
    let (width, height) = image::image_dimensions(&destination).unwrap_or((0, 0));
    db.cache_artwork(
        &hash,
        &destination.to_string_lossy(),
        width,
        height,
        std::fs::metadata(&destination)?.len(),
    )?;
    Ok(hash)
}

fn audio_files(root: &Path) -> Vec<std::path::PathBuf> {
    WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.into_path())
        .filter(|path| {
            path.extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| {
                    EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str())
                })
        })
        .collect()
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
    fn scans_a_wav_fixture_idempotently_and_removes_deleted_tracks() {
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
        std::fs::write(&wav, bytes).expect("WAV fixture");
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
        let second =
            scan_folder(&database, &music, directory.path(), &cancel, |_| {}).expect("second scan");
        assert_eq!(second.inserted, 0);
        assert_eq!(database.stats().expect("stats").tracks, 1);
        std::fs::remove_file(wav).expect("remove fixture");
        let third =
            scan_folder(&database, &music, directory.path(), &cancel, |_| {}).expect("third scan");
        assert_eq!(third.removed, 1);
        assert_eq!(database.stats().expect("stats").tracks, 0);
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
