//! Read-only/local profiling harness for Veyra's backend hot paths.
//!
//! Run with:
//!   cargo run --release --example profile_backend
//!
//! It uses temporary databases and cache directories only. Source audio files
//! are hard-linked (or copied) into a temp fixture; the originals are untouched.

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use veyra_lib::database::Database;
use veyra_lib::models::library::TrackFilter;
use veyra_lib::scanner;

fn ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

fn time<T>(label: &str, f: impl FnOnce() -> T) -> T {
    let started = Instant::now();
    let value = f();
    println!("{label:<58} {:>9.2} ms", ms(started.elapsed()));
    value
}

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "flac" | "mp3" | "m4a" | "mp4" | "aac" | "ogg" | "oga" | "opus" | "wav"
            )
        })
}

fn collect_audio(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_audio(&path, out);
        } else if path.is_file() && is_audio(&path) {
            out.push(path);
        }
    }
}

fn build_fixture(source: &Path, target: &Path, copies: usize) -> usize {
    let mut files = Vec::new();
    collect_audio(source, &mut files);
    files.sort();
    std::fs::create_dir_all(target).expect("fixture dir");
    let mut count = 0;
    for copy in 0..copies {
        for (index, file) in files.iter().enumerate() {
            let extension = file
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or("mp3");
            let destination = target.join(format!("c{copy:02}-{index:04}.{extension}"));
            if std::fs::hard_link(file, &destination).is_err() {
                std::fs::copy(file, &destination).expect("copy fixture audio");
            }
            count += 1;
        }
    }
    count
}

fn insert_synthetic_tracks(db: &Database, count: usize) {
    let timestamp = "2026-01-01T00:00:00Z";
    db.add_folder("/music").expect("synthetic folder");
    db.with_connection(|connection| {
        let transaction = connection.transaction()?;
        {
            let mut statement = transaction.prepare(
                "INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, track_number, disc_number, year, genre, duration_ms, artwork_hash, added_at, updated_at, play_count, last_played_at)
                 VALUES (?1, ?2, ?3, 1, 1, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11, NULL, ?12, ?12, 0, NULL)",
            )?;
            let genres = ["Rock", "Jazz", "Pop", "Electronic", "Classical", "Hip Hop"];
            for index in 0..count {
                let artist_index = index / 400;
                let album_index = index / 12;
                let artist = format!("Artist {:04}", artist_index % 1000);
                let album = format!("Album {:05}", album_index % 4000);
                let title = format!(
                    "{} Song {:05} {}",
                    ["Midnight", "Golden", "Silent", "Electric", "Velvet", "Distant"]
                        [index % 6],
                    index,
                    ["Road", "Dream", "Night", "Light", "River", "Sky"][index % 6]
                );
                let genre = genres[index % genres.len()];
                statement.execute(rusqlite::params![
                    format!("track-{index:06}"),
                    format!("/music/{index:06}.flac"),
                    "/music",
                    title,
                    artist,
                    album,
                    artist,
                    (index % 20) as i64 + 1,
                    1990 + (index % 35) as i64,
                    genre,
                    180_000 + (index as i64 % 120) * 1000,
                    timestamp,
                ])?;
            }
        }
        transaction.commit()?;
        Ok(())
    })
    .expect("insert synthetic tracks");
}

fn main() {
    let source = PathBuf::from(std::env::var("VEYRA_PROFILE_SOURCE").unwrap_or_else(|_| {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/home/prince".into());
        format!("{home}/music")
    }));
    let copies: usize = std::env::var("VEYRA_PROFILE_COPIES")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(10);
    let synthetic: usize = std::env::var("VEYRA_PROFILE_SYNTHETIC")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(20_000);

    let temp = tempfile::tempdir().expect("temp dir");
    let db_path = temp.path().join("library.sqlite3");
    let cache_dir = temp.path().join("cache");

    println!("source={}", source.display());
    let db = time("Database::open (fresh, migrations)", || {
        Database::open(&db_path).expect("open database")
    });
    println!("SQLite {}", rusqlite::version());

    let fixture = temp.path().join("fixture");
    let files = time("Build fixture (hard links)", || {
        build_fixture(&source, &fixture, copies)
    });
    println!("fixture audio files={files}");

    let cancel = AtomicBool::new(false);
    let progress_events = std::sync::atomic::AtomicU64::new(0);
    let cold = time("scan_folder cold (metadata+artwork+DB)", || {
        scanner::scan_folder(&db, &fixture, &cache_dir, &cancel, |_| {
            progress_events.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        })
        .expect("cold scan")
    });
    let progress_events = progress_events.load(std::sync::atomic::Ordering::Relaxed);
    println!(
        "  scanned={} inserted={} updated={} removed={} errors={} progress_events={progress_events}",
        cold.scanned, cold.inserted, cold.updated, cold.removed, cold.errors
    );

    let warm = time("scan_folder unchanged rescan", || {
        scanner::scan_folder(&db, &fixture, &cache_dir, &cancel, |_| {}).expect("warm scan")
    });
    println!(
        "  scanned={} inserted={} updated={} removed={} errors={}",
        warm.scanned, warm.inserted, warm.updated, warm.removed, warm.errors
    );

    let second_db = Database::open(&temp.path().join("fresh2.sqlite3")).expect("db2");
    let second = time(
        "scan_folder cold (fresh DB, artwork already cached)",
        || {
            scanner::scan_folder(&second_db, &fixture, &cache_dir, &cancel, |_| {})
                .expect("second cold")
        },
    );
    println!(
        "  scanned={} inserted={} updated={} removed={} errors={}",
        second.scanned, second.inserted, second.updated, second.removed, second.errors
    );

    println!("\n--- queries on scanned fixture ({files} tracks) ---");
    time("list_tracks(sort=title, page_size=10000)", || {
        db.list_tracks(None, "title", 1, 10_000).expect("list");
    });
    time("search_tracks(\"rock\", page_size=100)", || {
        db.search_tracks(Some("rock"), None, "title", 1, 100)
            .expect("search");
    });
    time("albums(limit=1000)", || {
        let rows = db.albums(None, "title", 1000, 0).expect("albums");
        println!("  albums={}", rows.len());
    });
    time("artists(limit=1000)", || {
        let rows = db.artists(None, "name", 1000, 0).expect("artists");
        println!("  artists={}", rows.len());
    });

    println!("\n--- synthetic library ({synthetic} tracks) ---");
    let synthetic_temp = tempfile::tempdir().expect("synthetic temp");
    let synthetic_db_path = synthetic_temp.path().join("library.sqlite3");
    let synthetic_db = time("Database::open (synthetic)", || {
        Database::open(&synthetic_db_path).expect("open synthetic db")
    });
    time("insert synthetic tracks + FTS triggers", || {
        insert_synthetic_tracks(&synthetic_db, synthetic)
    });

    type QueryRun<'a> = (&'a str, Box<dyn Fn() + 'a>);
    let query_runs: Vec<QueryRun> = vec![
        (
            "list_tracks(sort=title, page_size=10000)",
            Box::new(|| {
                let rows = synthetic_db
                    .list_tracks(None, "title", 1, 10_000)
                    .expect("list");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "search_tracks(\"midnight road\", page_size=100)",
            Box::new(|| {
                let rows = synthetic_db
                    .search_tracks(Some("midnight road"), None, "title", 1, 100)
                    .expect("search");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "search_tracks(\"night\", page_size=10000)",
            Box::new(|| {
                let rows = synthetic_db
                    .search_tracks(Some("night"), None, "title", 1, 10_000)
                    .expect("search");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "search_tracks(\"Artist 0001\", page_size=100)",
            Box::new(|| {
                let rows = synthetic_db
                    .search_tracks(Some("Artist 0001"), None, "title", 1, 100)
                    .expect("search");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "genre filter Rock, list page_size=10000",
            Box::new(|| {
                let filter = TrackFilter {
                    genre: Some("Rock".into()),
                    ..Default::default()
                };
                let rows = synthetic_db
                    .search_tracks(None, Some(&filter), "title", 1, 10_000)
                    .expect("genre filter");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "albums(limit=1000)",
            Box::new(|| {
                let rows = synthetic_db.albums(None, "title", 1000, 0).expect("albums");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "artists(limit=1000)",
            Box::new(|| {
                let rows = synthetic_db
                    .artists(None, "name", 1000, 0)
                    .expect("artists");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "stats()",
            Box::new(|| {
                let stats = synthetic_db.stats().expect("stats");
                std::hint::black_box(stats.tracks);
            }),
        ),
        (
            "liked_tracks()",
            Box::new(|| {
                let rows = synthetic_db.liked_tracks().expect("liked");
                std::hint::black_box(rows.len());
            }),
        ),
        (
            "playlists()",
            Box::new(|| {
                let rows = synthetic_db.playlists().expect("playlists");
                std::hint::black_box(rows.len());
            }),
        ),
    ];
    for (label, run) in &query_runs {
        let started = Instant::now();
        run();
        println!("{label:<58} {:>9.2} ms", ms(started.elapsed()));
    }

    println!("\n--- 10k-row queue / play-context path ---");
    let queue_ids: Vec<String> = (0..10_000)
        .map(|index| format!("track-{index:06}"))
        .collect();
    let play_refs: Vec<veyra_lib::models::player::PlayRef> = queue_ids
        .iter()
        .map(|track_id| veyra_lib::models::player::PlayRef::Local {
            track_id: track_id.clone(),
        })
        .collect();
    time("tracks_by_ids(10000) batch lookup", || {
        let rows = synthetic_db
            .tracks_by_ids(&queue_ids)
            .expect("batch lookup");
        std::hint::black_box(rows.len());
    });
    time("track() x 10000 sequential lookups (old path)", || {
        let mut found = 0usize;
        for id in &queue_ids {
            if synthetic_db.track(id).is_ok() {
                found += 1;
            }
        }
        std::hint::black_box(found);
    });
    time("replace_queue_refs_only(10000) write-only", || {
        synthetic_db
            .replace_queue_refs_only(&play_refs, Some(5_000))
            .expect("queue write");
    });
    time("replace_queue(10000) write + readback", || {
        let queue = synthetic_db
            .replace_queue(&queue_ids, Some(5_000))
            .expect("queue write + read");
        std::hint::black_box(queue.entries.len());
    });
    time("queue() full snapshot read (10000 rows)", || {
        let queue = synthetic_db.queue().expect("queue");
        std::hint::black_box(queue.entries.len());
    });
}
