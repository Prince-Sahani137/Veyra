//! Artist-similarity sources, merged by the recommendation engine.
//!
//! Local co-occurrence works offline and is always on. ListenBrainz Labs and
//! Last.fm are only used when the user chooses "Local + online". Results are
//! cached by the caller (`recommendation_cache`/`similar_cache`), so a refresh
//! does not repeat the same request.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
#[cfg(test)]
use serde_json::Value;
use ureq::Agent;

use crate::models::library::PlayHistoryEntry;
use crate::models::recommend::SimilarArtist;
use crate::providers::http;
use crate::util::error::AppError;

pub trait SimilarArtists: Send + Sync {
    fn name(&self) -> &'static str;
    fn similar(&self, artist: &str, limit: usize) -> Result<Vec<SimilarArtist>, AppError>;
}

/// Artists played in the same 30-minute listening session.
pub struct LocalCooccurrence {
    cooccurrence: HashMap<String, HashMap<String, u32>>,
}

impl LocalCooccurrence {
    pub fn from_history(history: &[PlayHistoryEntry]) -> Self {
        let mut entries: Vec<(i64, &str)> = history
            .iter()
            .filter(|entry| !entry.artist.trim().is_empty())
            .map(|entry| {
                (
                    entry.played_at.parse::<i64>().unwrap_or(0),
                    entry.artist.as_str(),
                )
            })
            .collect();
        entries.sort_by_key(|(played_at, _)| *played_at);
        let mut cooccurrence: HashMap<String, HashMap<String, u32>> = HashMap::new();
        let mut session: Vec<&str> = Vec::new();
        let mut last = 0i64;
        let flush = |session: &mut Vec<&str>, map: &mut HashMap<String, HashMap<String, u32>>| {
            for (index, artist) in session.iter().enumerate() {
                for other in session.iter().skip(index + 1) {
                    if artist.eq_ignore_ascii_case(other) {
                        continue;
                    }
                    *map.entry(artist.to_lowercase())
                        .or_default()
                        .entry((*other).to_owned())
                        .or_default() += 1;
                    *map.entry(other.to_lowercase())
                        .or_default()
                        .entry((*artist).to_owned())
                        .or_default() += 1;
                }
            }
            session.clear();
        };
        for (played_at, artist) in entries {
            if !session.is_empty() && played_at - last > 30 * 60 {
                flush(&mut session, &mut cooccurrence);
            }
            session.push(artist);
            last = played_at;
        }
        flush(&mut session, &mut cooccurrence);
        Self { cooccurrence }
    }
}

impl SimilarArtists for LocalCooccurrence {
    fn name(&self) -> &'static str {
        "local"
    }

    fn similar(&self, artist: &str, limit: usize) -> Result<Vec<SimilarArtist>, AppError> {
        let key = artist.to_lowercase();
        let Some(peers) = self.cooccurrence.get(&key) else {
            return Ok(Vec::new());
        };
        let mut rows: Vec<(&String, &u32)> = peers.iter().collect();
        rows.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));
        Ok(rows
            .into_iter()
            .take(limit)
            .map(|(name, count)| SimilarArtist {
                name: name.clone(),
                mbid: None,
                score: *count,
            })
            .collect())
    }
}

/// ListenBrainz Labs similar-artists, resolving artist names to MBIDs through
/// the MusicBrainz search API first.
pub struct ListenBrainzLabs {
    labs_base: String,
    musicbrainz_base: String,
    agent: Agent,
    throttle: Mutex<Option<Instant>>,
    throttle_for: Duration,
}

/// A documented, current ListenBrainz Labs algorithm string (verified live
/// 2026-12-05 against `labs.api.listenbrainz.org/similar-artists/json`).
pub const LISTENBRAINZ_ALGORITHM: &str =
    "session_based_days_7500_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30";

impl Default for ListenBrainzLabs {
    fn default() -> Self {
        Self::new(
            "https://labs.api.listenbrainz.org",
            "https://musicbrainz.org/ws/2",
        )
    }
}

impl ListenBrainzLabs {
    pub fn new(labs_base: &str, musicbrainz_base: &str) -> Self {
        Self {
            labs_base: labs_base.trim_end_matches('/').to_owned(),
            musicbrainz_base: musicbrainz_base.trim_end_matches('/').to_owned(),
            agent: http::agent(),
            throttle: Mutex::new(None),
            // MusicBrainz asks for at most one request per second.
            throttle_for: Duration::from_secs(1),
        }
    }

    #[cfg(test)]
    fn without_throttle(labs_base: &str, musicbrainz_base: &str) -> Self {
        Self {
            throttle_for: Duration::ZERO,
            ..Self::new(labs_base, musicbrainz_base)
        }
    }

    fn respect_throttle(&self) {
        let mut last = self
            .throttle
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(previous) = *last {
            let elapsed = previous.elapsed();
            if elapsed < self.throttle_for {
                std::thread::sleep(self.throttle_for - elapsed);
            }
        }
        *last = Some(Instant::now());
    }

    fn resolve_mbid(&self, artist: &str) -> Result<Option<String>, AppError> {
        self.respect_throttle();
        let escaped = artist.replace('"', " ");
        let query = format!("artist:\"{escaped}\"");
        let response = http::get(
            &self.agent,
            &format!("{}/artist", self.musicbrainz_base),
            &[("query", &query), ("fmt", "json"), ("limit", "3")],
            None,
        )?
        .ok()?;
        Ok(response.body["artists"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|row| row["score"].as_u64().unwrap_or(0) >= 80)
            .find_map(|row| row["id"].as_str().map(str::to_owned)))
    }
}

#[derive(Deserialize)]
struct LabsRow {
    name: Option<String>,
    artist_mbid: Option<String>,
    score: Option<u64>,
}

impl SimilarArtists for ListenBrainzLabs {
    fn name(&self) -> &'static str {
        "listenbrainz"
    }

    fn similar(&self, artist: &str, limit: usize) -> Result<Vec<SimilarArtist>, AppError> {
        let Some(mbid) = self.resolve_mbid(artist)? else {
            return Ok(Vec::new());
        };
        let response = http::get(
            &self.agent,
            &format!("{}/similar-artists/json", self.labs_base),
            &[
                ("artist_mbids", &mbid),
                ("algorithm", LISTENBRAINZ_ALGORITHM),
            ],
            None,
        )?;
        if response.status == 404 {
            return Ok(Vec::new());
        }
        let response = response.ok()?;
        let rows: Vec<LabsRow> = serde_json::from_value(response.body).map_err(|_| {
            AppError::network("ListenBrainz sent an unreadable similarity response.")
        })?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                Some(SimilarArtist {
                    name: row.name?,
                    mbid: row.artist_mbid,
                    score: u32::try_from(row.score.unwrap_or(0)).unwrap_or(u32::MAX),
                })
            })
            .take(limit)
            .collect())
    }
}

/// Optional Last.fm source. The user supplies the API key in Settings.
pub struct LastFm {
    api_key: String,
    base: String,
    agent: Agent,
}

impl LastFm {
    pub fn new(api_key: &str) -> Result<Self, AppError> {
        validate_api_key(api_key)?;
        Ok(Self::with_base(
            api_key,
            "https://ws.audioscrobbler.com/2.0/",
        ))
    }

    pub(crate) fn with_base(api_key: &str, base: &str) -> Self {
        Self {
            api_key: api_key.to_owned(),
            base: base.trim_end_matches('/').to_owned(),
            agent: http::agent(),
        }
    }
}

pub fn validate_api_key(value: &str) -> Result<(), AppError> {
    if value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(AppError::invalid_input(
            "that does not look like a Last.fm API key",
        ))
    }
}

impl SimilarArtists for LastFm {
    fn name(&self) -> &'static str {
        "lastfm"
    }

    fn similar(&self, artist: &str, limit: usize) -> Result<Vec<SimilarArtist>, AppError> {
        let limit_param = limit.to_string();
        let response = http::get(
            &self.agent,
            &self.base,
            &[
                ("method", "artist.getSimilar"),
                ("artist", artist),
                ("api_key", &self.api_key),
                ("format", "json"),
                ("limit", &limit_param),
            ],
            None,
        )?
        .ok()?;
        if let Some(code) = response.body["error"].as_u64() {
            return Err(match code {
                6 => AppError::not_found("Last.fm could not find that artist."),
                10 | 26 => AppError::unauthorized("Last.fm rejected the API key."),
                29 => AppError::RateLimited("Last.fm is rate limiting requests.".into()),
                _ => AppError::network("Last.fm returned an error."),
            });
        }
        Ok(response.body["similarartists"]["artist"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|row| {
                Some(SimilarArtist {
                    name: row["name"].as_str()?.to_owned(),
                    mbid: row["mbid"]
                        .as_str()
                        .filter(|v| !v.is_empty())
                        .map(str::to_owned),
                    score: row["match"]
                        .as_str()
                        .and_then(|value| value.parse::<f64>().ok())
                        .map(|value| (value * 100.0) as u32)
                        .unwrap_or(0),
                })
            })
            .take(limit)
            .collect())
    }
}

/// Merge rows from several sources, keeping the strongest score per name.
pub fn merge_similar(sources: &[Vec<SimilarArtist>], limit: usize) -> Vec<SimilarArtist> {
    let mut merged: HashMap<String, SimilarArtist> = HashMap::new();
    for source in sources {
        for row in source {
            let key = row.name.to_lowercase();
            match merged.get(&key) {
                Some(existing) if existing.score >= row.score => {}
                _ => {
                    merged.insert(key, row.clone());
                }
            }
        }
    }
    let mut rows: Vec<SimilarArtist> = merged.into_values().collect();
    rows.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.name.cmp(&b.name)));
    rows.truncate(limit);
    rows
}

/// Parse the `similar` payload from a ListenBrainz labs fixture in tests.
#[cfg(test)]
fn parse_labs(body: Value) -> Vec<SimilarArtist> {
    serde_json::from_value::<Vec<LabsRow>>(body)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|row| {
            Some(SimilarArtist {
                name: row.name?,
                mbid: row.artist_mbid,
                score: u32::try_from(row.score.unwrap_or(0)).unwrap_or(u32::MAX),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::library::PlayHistoryEntry;
    use crate::providers::testutil::MockServer;

    fn history(rows: &[(&str, &str, i64)]) -> Vec<PlayHistoryEntry> {
        rows.iter()
            .enumerate()
            .map(|(index, (id, artist, played_at))| PlayHistoryEntry {
                id: index as u64,
                track_id: Some((*id).to_owned()),
                track: None,
                title: "Track".into(),
                artist: (*artist).to_owned(),
                album: "Album".into(),
                played_at: played_at.to_string(),
                ms_played: 120_000,
                completed: true,
                source_id: None,
                play_ref: None,
                artwork_url: None,
                duration_ms: 0,
            })
            .collect()
    }

    #[test]
    fn local_cooccurrence_groups_sessions() {
        let rows = history(&[
            ("a", "Alpha", 1_000),
            ("b", "Beta", 1_300),
            ("c", "Gamma", 1_600),
            // A two-hour gap starts a new session; Delta never meets Alpha.
            ("d", "Delta", 9_000),
        ]);
        let source = LocalCooccurrence::from_history(&rows);
        let similar = source.similar("Alpha", 5).unwrap();
        let names: Vec<&str> = similar.iter().map(|row| row.name.as_str()).collect();
        assert!(names.contains(&"Beta") && names.contains(&"Gamma"));
        assert!(!names.contains(&"Delta"));
        assert!(source.similar("Nobody", 5).unwrap().is_empty());
    }

    #[test]
    fn musicbrainz_then_listenbrainz_is_used_for_online_similarity() {
        let mb = r#"{"artists":[{"id":"mbid-1","name":"Radiohead","score":100}]}"#;
        let labs = r#"[{"artist_mbid":"mbid-2","name":"Portishead","score":900},
                       {"artist_mbid":null,"name":"Massive Attack","score":800}]"#;
        let server = MockServer::start(vec![(200, mb.to_owned()), (200, labs.to_owned())]);
        let source = ListenBrainzLabs::without_throttle(&server.base, &server.base);
        let similar = source.similar("Radiohead", 10).unwrap();
        assert_eq!(similar.len(), 2);
        assert_eq!(
            (similar[0].name.as_str(), similar[0].score),
            ("Portishead", 900)
        );
        assert_eq!(similar[1].mbid, None);
        let requests = server.requests();
        assert!(requests[0].contains("GET /artist?"));
        assert!(requests[0].contains("query=artist%3A%22Radiohead%22"));
        assert!(requests[1].contains("/similar-artists/json?"));
        assert!(requests[1].contains(LISTENBRAINZ_ALGORITHM));
    }

    #[test]
    fn missing_mbid_does_not_call_listenbrainz_and_404_is_empty() {
        let server = MockServer::start(vec![(200, r#"{"artists":[]}"#.to_owned())]);
        let source = ListenBrainzLabs::without_throttle(&server.base, &server.base);
        assert!(source.similar("Nobody Known", 5).unwrap().is_empty());
        assert_eq!(server.requests().len(), 1);

        let mbid = r#"{"artists":[{"id":"m","name":"X","score":99}]}"#;
        let server = MockServer::start(vec![(200, mbid.to_owned()), (404, String::new())]);
        let source = ListenBrainzLabs::without_throttle(&server.base, &server.base);
        assert!(source.similar("X", 5).unwrap().is_empty());
    }

    #[test]
    fn lastfm_requires_a_valid_key_and_parses_errors() {
        assert!(validate_api_key("short").is_err());
        assert!(validate_api_key("0123456789abcdef0123456789abcdef").is_ok());

        let server = MockServer::start(vec![(200, r#"{"error":10,"message":"bad"}"#.to_owned())]);
        let source = LastFm::with_base("0123456789abcdef0123456789abcdef", &server.base);
        assert_eq!(source.similar("X", 5).unwrap_err().code(), "UNAUTHORIZED");
    }

    #[test]
    fn lastfm_parses_similar_artists_and_credits_source() {
        let body = r#"{"similarartists":{"artist":[
            {"name":"Portishead","mbid":"m1","match":"0.93"},
            {"name":"Massive Attack","mbid":"","match":"0.71"}]}}"#;
        let server = MockServer::start(vec![(200, body.to_owned())]);
        let source = LastFm::with_base("0123456789abcdef0123456789abcdef", &server.base);
        let rows = source.similar("Radiohead", 5).unwrap();
        assert_eq!(rows[0].name, "Portishead");
        assert_eq!(rows[0].score, 93);
        assert_eq!(rows[1].mbid, None);
        assert!(server.requests()[0].contains("method=artist.getSimilar"));
    }

    #[test]
    fn merging_keeps_one_row_per_artist_and_sorts_by_score() {
        let merged = merge_similar(
            &[
                vec![
                    SimilarArtist {
                        name: "Beta".into(),
                        mbid: None,
                        score: 10,
                    },
                    SimilarArtist {
                        name: "Alpha".into(),
                        mbid: None,
                        score: 40,
                    },
                ],
                vec![
                    SimilarArtist {
                        name: "beta".into(),
                        mbid: None,
                        score: 90,
                    },
                    SimilarArtist {
                        name: "Gamma".into(),
                        mbid: None,
                        score: 5,
                    },
                ],
            ],
            2,
        );
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].name, "beta");
        assert_eq!(merged[0].score, 90);
        assert_eq!(merged[1].name, "Alpha");
    }

    #[test]
    fn labs_fixture_parser_is_tolerant() {
        let rows = parse_labs(serde_json::json!([
            {"artist_mbid":"a","name":"One","score":5},
            {"name":"Two"},
            {"score":1}
        ]));
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].score, 0);
    }
}
