//! Local `.lrc` lyrics and an optional LRCLIB lookup.
//!
//! Local files always win: a user who drops `Song.lrc` beside `Song.flac`
//! should not need the network. Online results are cached by track key so
//! repeated opens do not hit LRCLIB again.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::database::Database;
use crate::models::lyrics::{LyricLine, Lyrics, LyricsSource};
use crate::providers::http;
use crate::util::error::AppError;

pub const ONLINE_SETTING: &str = "lyrics.online";

/// LRCLIB asks clients to identify themselves and avoid bursts.
const LRCLIB_GET: &str = "https://lrclib.net/api/get";
const LRCLIB_SEARCH: &str = "https://lrclib.net/api/search";
const NEGATIVE_CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const CACHE_LIMIT_BYTES: u64 = 50 * 1024 * 1024;

/// At most one LRCLIB request per second per process.
struct RateLimiter {
    last: Mutex<Option<Instant>>,
    interval: Duration,
}

impl RateLimiter {
    const fn new(interval: Duration) -> Self {
        Self {
            last: Mutex::new(None),
            interval,
        }
    }

    fn wait(&self) {
        let mut last = self
            .last
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(previous) = *last {
            let elapsed = previous.elapsed();
            if elapsed < self.interval {
                std::thread::sleep(self.interval - elapsed);
            }
        }
        *last = Some(Instant::now());
    }
}

static LRCLIB_LIMITER: RateLimiter = RateLimiter::new(Duration::from_secs(1));

pub fn online_enabled(database: &Database) -> Result<bool, AppError> {
    Ok(database.setting(ONLINE_SETTING)?.as_deref() == Some("true"))
}

/// Reads the sibling `.lrc` file for a local track, if one exists.
pub fn local_for(track_path: &str) -> Option<Lyrics> {
    let path = Path::new(track_path);
    let stem = path.file_stem()?;
    let parent = path.parent()?;

    let direct = path.with_extension("lrc");
    if let Some(lyrics) = read_lrc(&direct) {
        return Some(lyrics);
    }

    // Some libraries store the extension as `.LRC`; compare case-insensitively.
    for entry in fs::read_dir(parent).ok()?.flatten().take(4_000) {
        let candidate = entry.path();
        let is_lrc = candidate
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("lrc"));
        if is_lrc && candidate.file_stem() == Some(stem) {
            if let Some(lyrics) = read_lrc(&candidate) {
                return Some(lyrics);
            }
        }
    }
    None
}

fn read_lrc(path: &Path) -> Option<Lyrics> {
    let raw = fs::read_to_string(path).ok()?;
    let mut lyrics = parse_lrc(&raw)?;
    lyrics.source = LyricsSource::Local;
    Some(lyrics)
}

/// Writes a sibling `.lrc` file beside a local audio file and returns the
/// parsed result. The editor can also create a new file when none existed.
pub fn save_local(audio_path: &str, raw: &str) -> Result<Lyrics, AppError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(AppError::invalid_input("Lyrics text must not be empty"));
    }
    let path = Path::new(audio_path);
    if !path.is_file() {
        return Err(AppError::not_found("The audio file is no longer available"));
    }
    let parsed = parse_lrc(raw)
        .ok_or_else(|| AppError::invalid_input("Add at least one lyric line or LRC timestamp"))?;
    let target = path.with_extension("lrc");
    let mut content = raw.to_owned();
    if !content.ends_with('\n') {
        content.push('\n');
    }
    fs::write(&target, content)
        .map_err(|error| AppError::io(format!("Could not save {}: {error}", target.display())))?;
    Ok(parsed)
}

/// Parses LRC timestamps. Unknown bracket tags are treated as text, so section
/// markers such as `[Chorus]` survive in plain lyrics. Enhanced LRC word tags
/// (`<mm:ss.xx>`) are parsed into per-line `words` as well.
pub fn parse_lrc(raw: &str) -> Option<Lyrics> {
    let mut offset_ms = 0i64;
    let mut timed: Vec<(u64, String, Vec<crate::models::lyrics::LyricWord>)> = Vec::new();
    let mut plain: Vec<String> = Vec::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (stamps, text, line_offset) = parse_line(trimmed);
        if let Some(value) = line_offset {
            offset_ms = value;
        }
        if text.is_empty() {
            continue;
        }
        let (display, words) = parse_words(&text, stamps.first().copied());
        let display = if display.is_empty() { text } else { display };
        if display.is_empty() {
            continue;
        }
        if stamps.is_empty() {
            plain.push(display);
        } else {
            for stamp in stamps {
                timed.push((stamp, display.clone(), words.clone()));
            }
        }
    }

    if !timed.is_empty() {
        timed.sort_by_key(|(time, _, _)| *time);
        let lines = timed
            .into_iter()
            .map(|(time, text, words)| LyricLine {
                time_ms: Some(shift(time, offset_ms)),
                text,
                words: words
                    .into_iter()
                    .map(|word| crate::models::lyrics::LyricWord {
                        time_ms: shift(word.time_ms, offset_ms),
                        text: word.text,
                    })
                    .collect(),
            })
            .collect();
        return Some(Lyrics {
            source: LyricsSource::Local,
            synced: true,
            lines,
        });
    }

    if !plain.is_empty() {
        return Some(Lyrics {
            source: LyricsSource::Local,
            synced: false,
            lines: plain
                .into_iter()
                .map(|text| LyricLine {
                    time_ms: None,
                    text,
                    words: Vec::new(),
                })
                .collect(),
        });
    }
    None
}

/// Splits an enhanced-LRC line into plain display text and timed word chunks.
/// Text before the first `<...>` word tag uses the line timestamp.
fn parse_words(
    input: &str,
    fallback_time: Option<u64>,
) -> (String, Vec<crate::models::lyrics::LyricWord>) {
    use crate::models::lyrics::LyricWord;

    let mut display = String::with_capacity(input.len());
    let mut words: Vec<LyricWord> = Vec::new();
    let mut active: Option<LyricWord> = fallback_time.map(|time_ms| LyricWord {
        time_ms,
        text: String::new(),
    });
    let mut saw_tag = false;
    let mut rest = input;

    while let Some(open) = rest.find('<') {
        let before = &rest[..open];
        display.push_str(before);
        if let Some(word) = active.as_mut() {
            word.text.push_str(before);
        }
        let after = &rest[open + 1..];
        if let Some(close) = after.find('>') {
            let tag = &after[..close];
            if let Some(time_ms) = parse_timestamp(tag) {
                if let Some(word) = active.take() {
                    if !word.text.is_empty() {
                        if word.text.trim().is_empty() {
                            if let Some(previous) = words.last_mut() {
                                previous.text.push_str(&word.text);
                            }
                        } else {
                            words.push(word);
                        }
                    }
                }
                active = Some(LyricWord {
                    time_ms,
                    text: String::new(),
                });
                saw_tag = true;
                rest = &after[close + 1..];
                continue;
            }
        }
        display.push('<');
        if let Some(word) = active.as_mut() {
            word.text.push('<');
        }
        rest = &rest[open + 1..];
    }

    display.push_str(rest);
    if let Some(word) = active.as_mut() {
        word.text.push_str(rest);
    }
    if let Some(word) = active.take() {
        if !word.text.is_empty() {
            if word.text.trim().is_empty() {
                if let Some(previous) = words.last_mut() {
                    previous.text.push_str(&word.text);
                }
            } else {
                words.push(word);
            }
        }
    }

    let display = display.trim().to_string();
    if !saw_tag {
        return (display, Vec::new());
    }
    if let Some(first) = words.first_mut() {
        first.text = first.text.trim_start().to_string();
    }
    if let Some(last) = words.last_mut() {
        last.text = last.text.trim_end().to_string();
    }
    words.retain(|word| !word.text.is_empty());
    (display, words)
}

fn parse_line(line: &str) -> (Vec<u64>, String, Option<i64>) {
    let mut rest = line;
    let mut stamps = Vec::new();
    let mut offset = None;

    while let Some(inner) = rest.strip_prefix('[') {
        let Some(end) = inner.find(']') else { break };
        let tag = &inner[..end];

        if let Some(time) = parse_timestamp(tag) {
            stamps.push(time);
            rest = &inner[end + 1..];
            continue;
        }
        if let Some(value) = tag.strip_prefix("offset:") {
            offset = value.trim().parse::<i64>().ok();
            rest = &inner[end + 1..];
            continue;
        }
        if is_metadata_tag(tag) {
            rest = &inner[end + 1..];
            continue;
        }
        // Not a tag we understand: keep the bracket in the lyric text.
        break;
    }

    (stamps, rest.trim().to_string(), offset)
}

fn is_metadata_tag(tag: &str) -> bool {
    matches!(
        tag.split_once(':').map(|(name, _)| name.trim()),
        Some("ar" | "al" | "ti" | "au" | "by" | "re" | "ve" | "length")
    )
}

fn parse_timestamp(tag: &str) -> Option<u64> {
    let (minutes, seconds) = tag.split_once(':')?;
    let minutes = minutes.trim().parse::<u64>().ok()?;
    let seconds = seconds.trim().replace(',', ".").parse::<f64>().ok()?;
    if !seconds.is_finite() || !(0.0..60.0).contains(&seconds) {
        return None;
    }
    Some(minutes.saturating_mul(60_000) + (seconds * 1_000.0).round() as u64)
}

fn shift(time: u64, offset_ms: i64) -> u64 {
    if offset_ms >= 0 {
        time.saturating_add(offset_ms as u64)
    } else {
        time.saturating_sub(offset_ms.unsigned_abs())
    }
}

/// Best-effort LRCLIB lookup. A 404 or an empty result is `None`, not an error.
pub fn fetch_from_lrclib(
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> Result<Option<Lyrics>, AppError> {
    fetch_from_lrclib_at(
        LRCLIB_GET,
        LRCLIB_SEARCH,
        &LRCLIB_LIMITER,
        title,
        artist,
        album,
        duration_ms,
    )
}

fn fetch_from_lrclib_at(
    get_url: &str,
    search_url: &str,
    limiter: &RateLimiter,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> Result<Option<Lyrics>, AppError> {
    let title = normalise_title(title);
    let artist = normalise_artist(artist);
    if title.is_empty() || artist.is_empty() {
        return Ok(None);
    }

    let agent = http::agent();

    // 1. Exact lookup when the album and duration are known.
    if let (Some(album), Some(duration_ms)) = (album, duration_ms) {
        let seconds = (duration_ms as f64 / 1_000.0).round();
        if seconds > 0.0 {
            limiter.wait();
            let duration = format!("{seconds:.0}");
            let query = [
                ("track_name", title.as_str()),
                ("artist_name", artist.as_str()),
                ("album_name", album),
                ("duration", duration.as_str()),
            ];
            if let Some(body) = get_json(&agent, get_url, &query)? {
                if let Some(lyrics) = lyrics_from_entry(&body, Some(duration_ms)) {
                    return Ok(Some(lyrics));
                }
            }
        }
    }

    // 2. Search by the normalised title and artist.
    let by_name = [
        ("track_name", title.as_str()),
        ("artist_name", artist.as_str()),
    ];
    limiter.wait();
    if let Some(entries) = search(&agent, search_url, &by_name)? {
        if let Some(lyrics) = best_entry(entries, &title, &artist, album, duration_ms) {
            return Ok(Some(lyrics));
        }
    }

    // 3. Free-text fallback, which still helps when tags disagree.
    let free_text = format!("{artist} {title}");
    limiter.wait();
    if let Some(entries) = search(&agent, search_url, &[("q", free_text.as_str())])? {
        return Ok(best_entry(entries, &title, &artist, album, duration_ms));
    }
    Ok(None)
}

fn get_json(
    agent: &ureq::Agent,
    url: &str,
    query: &[(&str, &str)],
) -> Result<Option<Value>, AppError> {
    let response = http::get(agent, url, query, None)?;
    if response.status == 404 {
        return Ok(None);
    }
    Ok(Some(response.ok()?.body))
}

fn search(
    agent: &ureq::Agent,
    url: &str,
    query: &[(&str, &str)],
) -> Result<Option<Vec<Value>>, AppError> {
    let Some(body) = get_json(agent, url, query)? else {
        return Ok(None);
    };
    Ok(Some(body.as_array().cloned().unwrap_or_default()))
}

fn best_entry(
    entries: Vec<Value>,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> Option<Lyrics> {
    let mut best: Option<(i32, Lyrics)> = None;
    for entry in entries {
        let score = score_candidate(&entry, title, artist, album, duration_ms);
        let Some(lyrics) = lyrics_from_entry(&entry, duration_ms) else {
            continue;
        };
        if best
            .as_ref()
            .is_none_or(|(best_score, _)| score > *best_score)
        {
            best = Some((score, lyrics));
        }
    }
    best.map(|(_, lyrics)| lyrics)
}

fn lyrics_from_entry(entry: &Value, duration_ms: Option<u64>) -> Option<Lyrics> {
    if entry.get("instrumental").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    // A clearly different recording is not a useful match.
    if let (Some(duration_ms), Some(candidate)) =
        (duration_ms, entry.get("duration").and_then(Value::as_f64))
    {
        if (candidate * 1_000.0 - duration_ms as f64).abs() > 3_000.0 {
            return None;
        }
    }
    entry
        .get("syncedLyrics")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .and_then(parse_lrc)
        .map(|mut lyrics| {
            lyrics.source = LyricsSource::Lrclib;
            lyrics
        })
        .or_else(|| plain_from_entry(entry))
}

fn score_candidate(
    entry: &Value,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> i32 {
    let mut score = 0;
    if normalised_field_equals(entry, "trackName", title, false) {
        score += 4;
    }
    if normalised_field_equals(entry, "artistName", artist, true) {
        score += 3;
    }
    if album.is_some_and(|album| field_equals(entry, "albumName", album)) {
        score += 1;
    }
    if let Some(duration_ms) = duration_ms {
        if let Some(candidate) = entry.get("duration").and_then(Value::as_f64) {
            if (candidate * 1_000.0 - duration_ms as f64).abs() <= 3_000.0 {
                score += 1;
            }
        }
    }
    if entry
        .get("syncedLyrics")
        .and_then(Value::as_str)
        .is_some_and(|value| !value.trim().is_empty())
    {
        score += 2;
    }
    score
}

fn field_equals(entry: &Value, field: &str, expected: &str) -> bool {
    entry
        .get(field)
        .and_then(Value::as_str)
        .is_some_and(|value| value.trim().eq_ignore_ascii_case(expected.trim()))
}

fn normalised_field_equals(entry: &Value, field: &str, expected: &str, artist: bool) -> bool {
    entry
        .get(field)
        .and_then(Value::as_str)
        .is_some_and(|value| {
            let normalised = if artist {
                normalise_artist(value)
            } else {
                normalise_title(value)
            };
            normalised == expected
        })
}

/// Lowercase and strip the parts of a title that commonly differ between tags
/// and LRCLIB: brackets, feature credits and remaster/live qualifiers.
pub fn normalise_title(raw: &str) -> String {
    let mut text = strip_brackets(&raw.to_lowercase());
    for marker in [
        " - remaster",
        " - live",
        " - mono",
        " - stereo",
        " - version",
        " - edit",
        " remastered",
        " remaster",
        " explicit",
    ] {
        if let Some(index) = text.find(marker) {
            text.truncate(index);
        }
    }
    for marker in [" feat. ", " feat "] {
        if let Some(index) = text.find(marker) {
            text.truncate(index);
        }
    }
    collapse(&text)
}

/// Keep the first credited artist; collaboration separators make LRCLIB miss.
pub fn normalise_artist(raw: &str) -> String {
    let lower = raw.to_lowercase();
    let cut = lower
        .find([',', '&', ';'])
        .or_else(|| lower.find(" feat. "))
        .or_else(|| lower.find(" feat "));
    let first = cut.map_or(lower.as_str(), |index| &lower[..index]);
    collapse(first)
}

fn strip_brackets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut depth = 0usize;
    for character in input.chars() {
        match character {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(character),
            _ => {}
        }
    }
    out
}

fn collapse(input: &str) -> String {
    input
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|character: char| !character.is_alphanumeric())
        .to_string()
}

fn plain_from_entry(entry: &Value) -> Option<Lyrics> {
    let text = entry.get("plainLyrics").and_then(Value::as_str)?.trim();
    if text.is_empty() {
        return None;
    }
    let lines: Vec<LyricLine> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|text| LyricLine {
            time_ms: None,
            text: text.to_owned(),
            words: Vec::new(),
        })
        .collect();
    (!lines.is_empty()).then_some(Lyrics {
        source: LyricsSource::Lrclib,
        synced: false,
        lines,
    })
}

/// Stable, filesystem-safe cache name. Track ids are hashes already, but remote
/// ids contain a provider prefix.
pub fn cache_file(cache_dir: &Path, key: &str) -> PathBuf {
    let mut safe = String::with_capacity(key.len().min(120));
    for character in key.chars().take(120) {
        if character.is_ascii_alphanumeric() || character == '-' || character == '_' {
            safe.push(character);
        } else {
            safe.push('_');
        }
    }
    if safe.is_empty() {
        safe.push_str("unknown");
    }
    cache_dir.join("lyrics").join(format!("{safe}.json"))
}

pub fn read_cache(path: &Path) -> Option<Lyrics> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn write_cache(path: &Path, lyrics: &Lyrics) {
    let Some(parent) = path.parent() else { return };
    if fs::create_dir_all(parent).is_err() {
        return;
    }
    if let Ok(raw) = serde_json::to_string(lyrics) {
        let _ = fs::write(path, raw);
    }
    if let Some(cache_dir) = parent.parent() {
        prune_cache(cache_dir);
    }
}

/// Marker for a confirmed online miss, so the same track is not re-queried
/// on every panel open. "Search again" bypasses it.
pub fn miss_file(cache_dir: &Path, key: &str) -> PathBuf {
    cache_file(cache_dir, key).with_extension("miss")
}

pub fn recent_miss(cache_dir: &Path, key: &str) -> bool {
    recent_miss_with(cache_dir, key, NEGATIVE_CACHE_TTL)
}

fn recent_miss_with(cache_dir: &Path, key: &str, ttl: Duration) -> bool {
    fs::metadata(miss_file(cache_dir, key))
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|age| age < ttl)
}

pub fn mark_miss(cache_dir: &Path, key: &str) {
    let path = miss_file(cache_dir, key);
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(path, b"");
}

pub fn clear_miss(cache_dir: &Path, key: &str) {
    let _ = fs::remove_file(miss_file(cache_dir, key));
}

/// Keep the lyrics cache under 50 MB by deleting the oldest files first.
pub fn prune_cache(cache_dir: &Path) {
    let directory = cache_dir.join("lyrics");
    let Ok(entries) = fs::read_dir(&directory) else {
        return;
    };
    let mut files: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let modified = metadata.modified().unwrap_or(std::time::UNIX_EPOCH);
        total = total.saturating_add(metadata.len());
        files.push((entry.path(), metadata.len(), modified));
    }
    if total <= CACHE_LIMIT_BYTES {
        return;
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    let mut remaining = total;
    for (path, size, _) in files {
        if remaining <= CACHE_LIMIT_BYTES {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            remaining = remaining.saturating_sub(size);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_synced_lrc_with_multiple_timestamps() {
        let lyrics = parse_lrc(
            "[ar:Night Geometry]\n[00:01.00]First line\n[00:05.50][00:10.00]Repeated\n[00:12]Last",
        )
        .expect("lyrics");
        assert!(lyrics.synced);
        assert_eq!(lyrics.source, LyricsSource::Local);
        assert_eq!(
            lyrics
                .lines
                .iter()
                .map(|line| (line.time_ms, line.text.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (Some(1_000), "First line"),
                (Some(5_500), "Repeated"),
                (Some(10_000), "Repeated"),
                (Some(12_000), "Last"),
            ]
        );
    }

    #[test]
    fn applies_a_negative_offset_and_keeps_section_markers_as_text() {
        let lyrics = parse_lrc("[offset:-500]\n[00:01.00]One\n[Chorus]\nTwo").expect("lyrics");
        assert!(lyrics.synced);
        assert_eq!(lyrics.lines[0].time_ms, Some(500));
        let plain = parse_lrc("[Chorus]\nSing it").expect("plain");
        assert!(!plain.synced);
        assert_eq!(plain.lines[0].text, "[Chorus]");
    }

    #[test]
    fn plain_lyrics_have_no_timestamps() {
        let lyrics = parse_lrc("First\n\nSecond\n").expect("lyrics");
        assert!(!lyrics.synced);
        assert_eq!(
            lyrics
                .lines
                .iter()
                .map(|line| line.text.as_str())
                .collect::<Vec<_>>(),
            vec!["First", "Second"]
        );
    }

    #[test]
    fn missing_or_blank_files_produce_none() {
        assert!(parse_lrc("").is_none());
        assert!(parse_lrc("   \n  ").is_none());
    }

    #[test]
    fn cache_names_are_safe_and_stable() {
        let path = cache_file(Path::new("/tmp/cache"), "ytmusic:abc/123");
        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some("ytmusic_abc_123.json")
        );
        assert!(path
            .parent()
            .is_some_and(|parent| parent.ends_with("lyrics")));
    }

    #[test]
    fn cache_round_trips_lyrics() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = cache_file(dir.path(), "track-1");
        let lyrics = parse_lrc("[00:01.00]One").expect("lyrics");
        write_cache(&path, &lyrics);
        assert_eq!(read_cache(&path), Some(lyrics));
    }

    #[test]
    fn normalisation_strips_noise_from_tags() {
        let cases = [
            ("Song (Remastered 2011)", "song"),
            ("Song - Live at Wembley", "song"),
            ("Song [feat. Someone]", "song"),
            ("Song feat. Someone", "song"),
            ("  Spaced   Out  ", "spaced out"),
        ];
        for (raw, expected) in cases {
            assert_eq!(normalise_title(raw), expected, "title {raw}");
        }
        assert_eq!(normalise_artist("A & B"), "a");
        assert_eq!(normalise_artist("A, B and C"), "a");
        assert_eq!(normalise_artist("A feat. B"), "a");
        assert_eq!(normalise_artist("Single Artist"), "single artist");
    }

    #[test]
    fn falls_back_to_free_text_search_when_tagged_search_misses() {
        let entry = serde_json::json!([{
            "trackName": "Valley Fog",
            "artistName": "Fixture",
            "albumName": "Fixture Album",
            "duration": 180.0,
            "instrumental": false,
            "syncedLyrics": "[00:01.00]First line\n"
        }]);
        let server = crate::providers::testutil::MockServer::start(vec![
            (200, "[]".to_owned()),
            (200, entry.to_string()),
        ]);
        let limiter = RateLimiter::new(Duration::ZERO);

        let found = fetch_from_lrclib_at(
            &format!("{}/api/get", server.base),
            &format!("{}/api/search", server.base),
            &limiter,
            "Valley Fog",
            "Fixture",
            Some("Fixture Album"),
            Some(180_000),
        )
        .expect("lookup")
        .expect("lyrics");

        assert!(found.synced);
        assert_eq!(found.lines[0].text, "First line");
        assert_eq!(found.source, LyricsSource::Lrclib);
        let requests = server.requests();
        assert_eq!(requests.len(), 2);
        assert!(requests[0].starts_with("GET /api/get?"));
        assert!(requests[1].starts_with("GET /api/search?"));
    }

    #[test]
    fn negative_cache_expires_after_its_ttl() {
        let dir = tempfile::tempdir().expect("tempdir");
        assert!(!recent_miss(dir.path(), "missing"));
        mark_miss(dir.path(), "missing");
        assert!(recent_miss(dir.path(), "missing"));
        // A zero TTL models a marker older than 24 hours.
        assert!(!recent_miss_with(dir.path(), "missing", Duration::ZERO));
        clear_miss(dir.path(), "missing");
        assert!(!recent_miss(dir.path(), "missing"));
    }

    #[test]
    fn parses_enhanced_lrc_word_timings_and_offsets() {
        let lyrics =
            parse_lrc("[offset:500]\n[00:02.00]<00:02.00>Hello <00:02.40>world <00:02.90>again\n")
                .expect("enhanced lyrics");
        assert!(lyrics.synced);
        let line = &lyrics.lines[0];
        assert_eq!(line.time_ms, Some(2_500));
        assert_eq!(line.text, "Hello world again");
        assert_eq!(
            line.words
                .iter()
                .map(|word| (word.time_ms, word.text.as_str()))
                .collect::<Vec<_>>(),
            vec![(2_500, "Hello "), (2_900, "world "), (3_400, "again"),]
        );
    }

    #[test]
    fn literal_angle_brackets_stay_in_plain_lyrics() {
        let lyrics = parse_lrc("[00:01.00]x < y > z").expect("lyrics");
        assert_eq!(lyrics.lines[0].text, "x < y > z");
        assert!(lyrics.lines[0].words.is_empty());
    }

    #[test]
    fn saves_a_local_lrc_beside_the_audio_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let audio = dir.path().join("song.flac");
        fs::write(&audio, b"not audio, only the path matters").expect("fixture");
        let saved = save_local(
            audio.to_str().expect("utf8 path"),
            "[00:01.00]<00:01.00>Hello <00:01.50>there",
        )
        .expect("saved");
        assert_eq!(saved.source, LyricsSource::Local);
        assert_eq!(saved.lines[0].words.len(), 2);
        let written = fs::read_to_string(dir.path().join("song.lrc")).expect("lrc");
        assert!(written.contains("<00:01.50>there"));
        assert!(local_for(audio.to_str().expect("utf8 path")).is_some());
        assert!(save_local(audio.to_str().expect("utf8 path"), "  ").is_err());
    }

    #[test]
    fn rate_limiter_spaces_requests() {
        let limiter = RateLimiter::new(Duration::from_millis(80));
        let start = Instant::now();
        limiter.wait();
        limiter.wait();
        assert!(start.elapsed() >= Duration::from_millis(80));
    }
}
