//! Veyra's home recommendation engine.
//!
//! The engine is deliberately transparent: it ranks the user's own library,
//! asks open similarity sources only in "Local + online" mode, resolves
//! playable candidates through the providers the user already enabled, and
//! caches the result so Home paints instantly.

pub mod resolve;
pub mod similar;

use std::collections::{HashMap, HashSet};

use crate::catalog::matching::{LocalMatcher, MatchCandidate};
use crate::database::Database;
use crate::models::library::{AlbumSummary, LibraryTrack, PlayHistoryEntry};
use crate::models::recommend::{RecommendStatus, RecommendedTrack, Shelf, Shelves, SimilarArtist};
use crate::providers::jamendo::JamendoProvider;
use crate::providers::types::{ProviderId, ProviderTrack};
use crate::util::error::AppError;

use resolve::{OnlineResolver, ResolveCache, ONLINE_RESOLVE_BUDGET};
use similar::{LocalCooccurrence, SimilarArtists};

pub const MODE_KEY: &str = "recommend.mode";
pub const LASTFM_KEY: &str = "recommend.lastfm_key";
pub const LASTFM_CREDIT: &str = "Powered by Last.fm";
/// A shelf older than this triggers a background refresh.
pub const STALE_SECS: i64 = 12 * 60 * 60;
const SIMILAR_TTL: i64 = 30 * 24 * 60 * 60;
const RESOLVE_TTL: i64 = 7 * 24 * 60 * 60;
const LIBRARY_LIMIT: u32 = 10_000;
const HISTORY_LIMIT: u32 = 1_000;

// ---- settings -----------------------------------------------------------

pub fn mode(database: &Database) -> String {
    database
        .setting(MODE_KEY)
        .ok()
        .flatten()
        .filter(|value| value == "online")
        .unwrap_or_else(|| "local".to_owned())
}

pub fn set_mode(database: &Database, value: &str) -> Result<String, AppError> {
    match value {
        "local" | "online" => {
            database.set_setting(MODE_KEY, value)?;
            Ok(value.to_owned())
        }
        _ => Err(AppError::invalid_input(
            "Recommendation mode must be 'local' or 'online'",
        )),
    }
}

pub fn lastfm_key(database: &Database) -> Option<String> {
    database
        .setting(LASTFM_KEY)
        .ok()
        .flatten()
        .filter(|value| !value.trim().is_empty())
}

pub fn set_lastfm_key(database: &Database, value: Option<&str>) -> Result<(), AppError> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        Some(key) => {
            similar::validate_api_key(key)?;
            database.set_setting(LASTFM_KEY, key)
        }
        None => database.delete_setting(LASTFM_KEY),
    }
}

pub fn status(database: &Database, refreshing: bool) -> RecommendStatus {
    let mode = mode(database);
    let mut sources = vec!["local".to_owned()];
    if mode == "online" {
        sources.push("listenbrainz".to_owned());
        if lastfm_key(database).is_some() {
            sources.push("lastfm".to_owned());
        }
        if database
            .setting(ProviderId::Jamendo.as_str())
            .ok()
            .flatten()
            .is_some_and(|value| !value.trim().is_empty())
        {
            sources.push("jamendo".to_owned());
        }
        sources.push("resolved".to_owned());
    }
    RecommendStatus {
        mode,
        lastfm_configured: lastfm_key(database).is_some(),
        last_generated_at: database.recommendation_cache_generated_at().ok().flatten(),
        refreshing,
        sources,
    }
}

// ---- cache wrappers -----------------------------------------------------

pub(crate) struct DatabaseResolveCache<'a> {
    pub(crate) database: &'a Database,
}

impl ResolveCache for DatabaseResolveCache<'_> {
    fn get(&self, key: &str) -> Option<Vec<ProviderTrack>> {
        let (_, json) = self
            .database
            .resolve_cache_get(key, RESOLVE_TTL)
            .ok()
            .flatten()?;
        serde_json::from_str(&json).ok()
    }

    fn put(&self, key: &str, provider: &str, tracks: &[ProviderTrack]) {
        if let Ok(json) = serde_json::to_string(tracks) {
            let _ = self
                .database
                .resolve_cache_put(key, provider, &json, now_secs());
        }
    }
}

struct CachedSimilar<'a> {
    inner: Box<dyn SimilarArtists>,
    database: &'a Database,
}

impl SimilarArtists for CachedSimilar<'_> {
    fn name(&self) -> &'static str {
        self.inner.name()
    }

    fn similar(&self, artist: &str, limit: usize) -> Result<Vec<SimilarArtist>, AppError> {
        let key = artist.to_lowercase();
        if let Ok(Some(json)) =
            self.database
                .similar_cache_get(&key, self.inner.name(), SIMILAR_TTL)
        {
            if let Ok(rows) = serde_json::from_str(&json) {
                return Ok(rows);
            }
        }
        let rows = self.inner.similar(artist, limit)?;
        if let Ok(json) = serde_json::to_string(&rows) {
            let _ = self
                .database
                .similar_cache_put(&key, self.inner.name(), &json, now_secs());
        }
        Ok(rows)
    }
}

// ---- engine input -------------------------------------------------------

pub struct EngineInput<'a> {
    pub database: &'a Database,
    pub online: bool,
    pub jamendo_client_id: Option<String>,
    pub ytmusic_enabled: bool,
    pub lastfm_key: Option<String>,
    pub excluded_picks: HashSet<String>,
}

impl<'a> EngineInput<'a> {
    pub fn from_database(database: &'a Database) -> Self {
        let online = mode(database) == "online";
        Self {
            database,
            online,
            jamendo_client_id: database
                .setting(ProviderId::Jamendo.as_str())
                .ok()
                .flatten()
                .filter(|value| !value.trim().is_empty()),
            ytmusic_enabled: false,
            lastfm_key: lastfm_key(database),
            excluded_picks: HashSet::new(),
        }
    }
}

// ---- public generation --------------------------------------------------

pub fn generate(input: &EngineInput<'_>) -> Result<Shelves, AppError> {
    generate_at(input, today(), now_secs())
}

pub(crate) fn generate_at(
    input: &EngineInput<'_>,
    day: i64,
    generated_at: i64,
) -> Result<Shelves, AppError> {
    let tracks = input
        .database
        .search_tracks(None, None, "recent", 1, LIBRARY_LIMIT)?;
    let history = input.database.play_history(HISTORY_LIMIT, 0)?;
    let liked = input.database.liked_tracks()?;
    let albums = input.database.albums(None, "recent", 500, 0)?;
    let signals = Signals::build(&tracks, &history, &liked);
    let cold_start = signals.play_count < 20;
    let matcher = LocalMatcher::new(&tracks);
    let searchers = build_searchers(input);
    let resolve_cache = DatabaseResolveCache {
        database: input.database,
    };
    let resolver = OnlineResolver::new(
        &searchers,
        input.online.then_some(&resolve_cache),
        ONLINE_RESOLVE_BUDGET,
    );
    let similar = build_similar(input, &history);
    let seed = seed_for(day, fingerprint(&tracks));
    let mut rng = Rng::new(seed);

    let mut shelves = Vec::new();
    let top_artists = signals.top_artists(6);
    let top_genres = signals.top_genres(6);
    let similar_for_top = if input.online {
        similar_names(
            &similar,
            top_artists.first().map(|(name, _)| name.as_str()),
            8,
        )
    } else {
        Vec::new()
    };

    // Made for you: three daily mixes seeded by the strongest artists/genres.
    let mix_seeds: Vec<String> = top_artists
        .iter()
        .take(4)
        .map(|(name, _)| name.clone())
        .collect();
    for (index, seed_artist) in mix_seeds.iter().take(3).enumerate() {
        let local_names = similar_names(&similar, Some(seed_artist), 4);
        let picks = build_mix(
            seed_artist,
            top_genres.first().map(|(name, _)| name.as_str()),
            &local_names,
            &tracks,
            &signals,
            &matcher,
            &resolver,
            &mut rng,
            input.online,
        );
        if picks.len() >= 4 {
            shelves.push(track_shelf(
                format!("daily-mix-{}", index + 1),
                "daily-mix",
                format!("Daily Mix {}", index + 1),
                Some(format!(
                    "{} and nearby artists in your {} rotation",
                    seed_artist,
                    top_genres
                        .first()
                        .map(|(name, _)| name.to_lowercase())
                        .unwrap_or_else(|| "listening".into())
                )),
                picks,
            ));
        }
    }

    // Quick picks: favourites, adjacent artists and discovery.
    let quick = build_quick_picks(
        &tracks,
        &signals,
        &similar_for_top,
        &matcher,
        &resolver,
        &mut rng,
        input.online,
        &input.excluded_picks,
    );
    if !quick.is_empty() {
        shelves.push(track_shelf(
            "quick-picks",
            "quick-picks",
            "Quick picks".to_owned(),
            Some(if cold_start {
                "A starting set from your likes and newest albums.".to_owned()
            } else {
                "A fresh set of songs for today.".to_owned()
            }),
            quick,
        ));
    }

    // Your sound: the artists and genres the engine is leaning on.
    let sound = build_your_sound(&tracks, &signals, &top_artists, &top_genres);
    if !sound.is_empty() {
        shelves.push(track_shelf(
            "your-sound",
            "sound",
            "Your sound".to_owned(),
            Some(
                top_artists
                    .iter()
                    .take(3)
                    .map(|(name, _)| name.as_str())
                    .collect::<Vec<_>>()
                    .join(" · "),
            ),
            sound,
        ));
    }

    // Because you listen to {artist}: rotates among the top three.
    if let Some((artist, _)) = rotate_artist(&top_artists, &mut rng) {
        let names = similar_names(&similar, Some(artist), 10);
        let mut picks = Vec::new();
        let mut picker = Picker::new(2);
        for name in &names {
            for track in tracks
                .iter()
                .filter(|track| track.artist.eq_ignore_ascii_case(name))
            {
                if picker.push(track) {
                    picks.push(resolve::local_reference(track));
                }
            }
        }
        for track in tracks
            .iter()
            .filter(|track| track.artist.eq_ignore_ascii_case(artist))
        {
            if picks.len() >= 20 {
                break;
            }
            if picker.push(track) {
                picks.push(resolve::local_reference(track));
            }
        }
        if input.online {
            for name in names.iter().take(2) {
                for track in resolver.discover(name, 4) {
                    if picks.len() >= 20 {
                        break;
                    }
                    if !picks.iter().any(|picked| picked.id == track.id) {
                        picks.push(track);
                    }
                }
            }
        }
        if picks.len() >= 4 {
            shelves.push(track_shelf(
                "because",
                "because",
                format!("Because you listen to {artist}"),
                Some("More from artists that sit next to them.".to_owned()),
                picks,
            ));
        }
    }

    // Mixes to explore: genre-led mixes, then artist mixes if tags are sparse.
    let mut explore = 0;
    for (genre, _) in signals.top_genres(8) {
        if explore >= 4 {
            break;
        }
        let picks = build_genre_mix(&genre, &tracks, &signals, &mut rng);
        if picks.len() >= 4 {
            shelves.push(track_shelf(
                format!("explore-{}", slug(&genre)),
                "explore-mix",
                format!("{genre} mix"),
                Some(format!(
                    "{} songs in your {} rotation",
                    picks.len(),
                    genre.to_lowercase()
                )),
                picks,
            ));
            explore += 1;
        }
    }
    if explore == 0 {
        for (artist, _) in top_artists.iter().take(4) {
            let mut picker = Picker::new(5);
            let picks: Vec<RecommendedTrack> = tracks
                .iter()
                .filter(|track| track.artist.eq_ignore_ascii_case(artist))
                .filter(|track| picker.push(track))
                .map(resolve::local_reference)
                .collect();
            if picks.len() >= 4 {
                shelves.push(track_shelf(
                    format!("explore-artist-{}", slug(artist)),
                    "explore-mix",
                    format!("{artist} mix"),
                    Some("Songs from an artist you play often".to_owned()),
                    picks,
                ));
            }
        }
    }

    // Albums for you: artist affinity, not played in the last week.
    let album_picks = build_albums(&albums, &tracks, &signals, &mut rng);
    if !album_picks.is_empty() {
        shelves.push(Shelf {
            key: "albums".into(),
            kind: "albums".into(),
            title: "Albums for you".into(),
            subtitle: Some("Ranked by the artists you return to.".into()),
            label: "local".into(),
            tracks: Vec::new(),
            albums: album_picks,
        });
    }

    let cold_start = cold_start && !shelves.is_empty();
    Ok(Shelves {
        generated_at,
        mode: if input.online {
            "online".into()
        } else {
            "local".into()
        },
        cold_start,
        shelves,
    })
}

pub(crate) fn build_searchers(input: &EngineInput<'_>) -> Vec<Box<dyn resolve::OnlineSearch>> {
    let mut searchers: Vec<Box<dyn resolve::OnlineSearch>> = Vec::new();
    if !input.online {
        return searchers;
    }
    if let Some(client_id) = input.jamendo_client_id.as_deref() {
        if let Ok(provider) = JamendoProvider::new(client_id) {
            searchers.push(Box::new(resolve::JamendoSearch(provider)));
        }
    }
    #[cfg(feature = "ytmusic")]
    if input.ytmusic_enabled {
        if let Some(provider) = crate::providers::ytmusic::YtMusicProvider::detect() {
            searchers.push(Box::new(resolve::YtMusicSearch(provider)));
        }
    }
    #[cfg(not(feature = "ytmusic"))]
    let _ = input.ytmusic_enabled;
    searchers
}

fn build_similar<'a>(
    input: &EngineInput<'a>,
    history: &[PlayHistoryEntry],
) -> Vec<Box<dyn SimilarArtists + 'a>> {
    let mut sources: Vec<Box<dyn SimilarArtists + 'a>> =
        vec![Box::new(LocalCooccurrence::from_history(history))];
    if input.online {
        sources.push(Box::new(CachedSimilar {
            inner: Box::new(similar::ListenBrainzLabs::default()),
            database: input.database,
        }));
        if let Some(key) = input.lastfm_key.as_deref() {
            if let Ok(lastfm) = similar::LastFm::new(key) {
                sources.push(Box::new(CachedSimilar {
                    inner: Box::new(lastfm),
                    database: input.database,
                }));
            }
        }
    }
    sources
}

fn similar_names(
    sources: &[Box<dyn SimilarArtists + '_>],
    artist: Option<&str>,
    limit: usize,
) -> Vec<String> {
    let Some(artist) = artist else {
        return Vec::new();
    };
    let mut rows = Vec::new();
    for source in sources {
        match source.similar(artist, limit) {
            Ok(source_rows) => rows.push(source_rows),
            Err(error) => tracing::debug!(
                source = source.name(),
                code = error.code(),
                "similarity source failed"
            ),
        }
    }
    similar::merge_similar(&rows, limit)
        .into_iter()
        .filter(|row| !row.name.eq_ignore_ascii_case(artist))
        .map(|row| row.name)
        .collect()
}

// ---- signals ------------------------------------------------------------

pub(crate) struct Signals {
    weight: HashMap<String, f64>,
    /// Lowercased artist key -> (display name, weight).
    artist_weight: HashMap<String, (String, f64)>,
    genre_weight: HashMap<String, f64>,
    liked: HashSet<String>,
    last_played: HashMap<String, i64>,
    play_count: usize,
}

impl Signals {
    pub(crate) fn build(
        tracks: &[LibraryTrack],
        history: &[PlayHistoryEntry],
        liked: &[LibraryTrack],
    ) -> Self {
        let now = now_secs();
        let durations: HashMap<&str, u64> = tracks
            .iter()
            .map(|track| (track.id.as_str(), track.duration_ms))
            .collect();
        let mut weight = HashMap::new();
        for track in tracks {
            weight.insert(track.id.clone(), (1.0 + track.play_count as f64).log2());
        }
        let mut last_played = HashMap::new();
        let mut play_count = 0usize;
        for entry in history {
            let Some(track_id) = entry.track_id.as_deref() else {
                continue;
            };
            let Some(track) = tracks.iter().find(|track| track.id == track_id) else {
                continue;
            };
            let age_days =
                ((now - entry.played_at.parse::<i64>().unwrap_or(now)) as f64 / 86_400.0).max(0.0);
            let decay = 0.5f64.powf(age_days / 30.0);
            let completion = if entry.completed {
                1.0
            } else {
                let duration = durations.get(track_id).copied().unwrap_or(0).max(1);
                (entry.ms_played as f64 / duration as f64).clamp(0.1, 0.6)
            };
            *weight.entry(track.id.clone()).or_insert(0.0) += decay * completion * 3.0;
            last_played.insert(track.id.clone(), entry.played_at.parse().unwrap_or(0));
            play_count += 1;
        }
        let liked: HashSet<String> = liked.iter().map(|track| track.id.clone()).collect();
        for track_id in &liked {
            if let Some(value) = weight.get_mut(track_id) {
                *value *= 2.0;
            }
        }
        let mut artist_weight: HashMap<String, (String, f64)> = HashMap::new();
        let mut genre_weight: HashMap<String, f64> = HashMap::new();
        for track in tracks {
            let value = weight.get(&track.id).copied().unwrap_or(1.0);
            let entry = artist_weight
                .entry(track.artist.to_lowercase())
                .or_insert_with(|| (track.artist.clone(), 0.0));
            entry.1 += value;
            if let Some(genre) = track
                .genre
                .as_deref()
                .filter(|genre| !genre.trim().is_empty())
            {
                *genre_weight.entry(genre.trim().to_owned()).or_insert(0.0) += value;
            }
        }
        Self {
            weight,
            artist_weight,
            genre_weight,
            liked,
            last_played,
            play_count,
        }
    }

    fn track_weight(&self, track: &LibraryTrack) -> f64 {
        self.weight.get(&track.id).copied().unwrap_or(1.0)
    }

    fn top_artists(&self, limit: usize) -> Vec<(String, f64)> {
        let mut rows: Vec<(String, f64)> = self
            .artist_weight
            .values()
            .map(|(name, value)| (name.clone(), *value))
            .collect();
        rows.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        rows.truncate(limit);
        rows
    }

    fn top_genres(&self, limit: usize) -> Vec<(String, f64)> {
        let mut rows: Vec<(String, f64)> = self
            .genre_weight
            .iter()
            .map(|(name, value)| (name.clone(), *value))
            .collect();
        rows.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        rows.truncate(limit);
        rows
    }
}

/// The map is keyed by lowercased artist; `top_artists` returns the display
/// spelling stored with the weight.
fn rotate_artist<'a>(artists: &'a [(String, f64)], rng: &mut Rng) -> Option<(&'a String, f64)> {
    if artists.is_empty() {
        return None;
    }
    let index = (rng.next_u64() % artists.len().min(3) as u64) as usize;
    artists.get(index).map(|(name, score)| (name, *score))
}

// ---- shelf builders -----------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn build_mix(
    seed_artist: &str,
    seed_genre: Option<&str>,
    similar_names: &[String],
    tracks: &[LibraryTrack],
    signals: &Signals,
    matcher: &LocalMatcher<'_>,
    resolver: &OnlineResolver<'_>,
    rng: &mut Rng,
    online: bool,
) -> Vec<RecommendedTrack> {
    let mut scored: Vec<(f64, &LibraryTrack)> = tracks
        .iter()
        .map(|track| {
            let mut score = signals.track_weight(track) * 0.25 + rng.unit() * 0.5;
            if track.artist.eq_ignore_ascii_case(seed_artist) {
                score += 5.0;
            }
            if similar_names
                .iter()
                .any(|name| track.artist.eq_ignore_ascii_case(name))
            {
                score += 2.0;
            }
            if let Some(genre) = seed_genre {
                if track
                    .genre
                    .as_deref()
                    .is_some_and(|value| value.eq_ignore_ascii_case(genre))
                {
                    score += 1.5;
                }
            }
            (score, track)
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
    let mut picker = Picker::new(2);
    let mut picks = Vec::new();
    for (_, track) in scored {
        if picks.len() >= 25 {
            break;
        }
        if picker.push(track) {
            picks.push(resolve::local_reference(track));
        }
    }
    if online {
        for name in similar_names.iter().take(2) {
            for track in resolver.discover(name, 4) {
                if picks.len() >= 25 {
                    break;
                }
                if !picks.iter().any(|picked| picked.id == track.id) {
                    picks.push(track);
                }
            }
        }
        // A few direct resolutions of the seed artist keep the mix specific.
        let request = MatchCandidate::new(seed_artist, seed_artist);
        if let Some(track) = resolver.resolve(matcher, &request) {
            if !picks.iter().any(|picked| picked.id == track.id) {
                picks.insert(0, track);
            }
        }
    }
    diversify(picks, 2)
}

#[allow(clippy::too_many_arguments)]
fn build_quick_picks(
    tracks: &[LibraryTrack],
    signals: &Signals,
    similar_names: &[String],
    matcher: &LocalMatcher<'_>,
    resolver: &OnlineResolver<'_>,
    rng: &mut Rng,
    online: bool,
    excluded: &HashSet<String>,
) -> Vec<RecommendedTrack> {
    let now = now_secs();
    let mut scored: Vec<(f64, &LibraryTrack)> = tracks
        .iter()
        .filter(|track| !excluded.contains(&track.id))
        .filter(|track| {
            // Do not repeat something heard in the last day.
            signals
                .last_played
                .get(&track.id)
                .is_none_or(|played| now - played > 86_400)
        })
        .map(|track| {
            let mut score = signals.track_weight(track) * 0.4 + rng.unit() * 0.9;
            if signals.liked.contains(&track.id) {
                score += 2.5;
            }
            if similar_names
                .iter()
                .any(|name| track.artist.eq_ignore_ascii_case(name))
            {
                score += 1.8;
            }
            if track.play_count == 0 {
                score += 1.0;
            }
            if signals
                .last_played
                .get(&track.id)
                .is_some_and(|played| now - played > 7 * 86_400)
            {
                score += 0.8;
            }
            (score, track)
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
    let mut picker = Picker::new(2);
    let mut picks = Vec::new();
    for (_, track) in scored {
        if picks.len() >= 20 {
            break;
        }
        if picker.push(track) {
            picks.push(resolve::local_reference(track));
        }
    }
    if online && picks.len() < 20 {
        for name in similar_names.iter().take(2) {
            for track in resolver.discover(name, 3) {
                if picks.len() >= 20 {
                    break;
                }
                if !picks.iter().any(|picked| picked.id == track.id) {
                    picks.push(track);
                }
            }
        }
        if picks.is_empty() {
            if let Some(name) = similar_names.first() {
                if let Some(track) = resolver.resolve(matcher, &MatchCandidate::new(name, name)) {
                    picks.push(track);
                }
            }
        }
    }
    diversify(picks, 2)
}

fn build_your_sound(
    tracks: &[LibraryTrack],
    signals: &Signals,
    top_artists: &[(String, f64)],
    top_genres: &[(String, f64)],
) -> Vec<RecommendedTrack> {
    let mut picks = Vec::new();
    let mut picker = Picker::new(3);
    for (artist, _) in top_artists.iter().take(3) {
        for track in tracks
            .iter()
            .filter(|track| track.artist.eq_ignore_ascii_case(artist))
        {
            if picks.len() >= 20 {
                break;
            }
            if picker.push(track) {
                picks.push(resolve::local_reference(track));
            }
        }
    }
    for (genre, _) in top_genres.iter().take(2) {
        for track in tracks.iter().filter(|track| {
            track
                .genre
                .as_deref()
                .is_some_and(|value| value.eq_ignore_ascii_case(genre))
        }) {
            if picks.len() >= 20 {
                break;
            }
            if picks.iter().any(|picked| picked.id == track.id) {
                continue;
            }
            if picker.push(track) {
                picks.push(resolve::local_reference(track));
            }
        }
    }
    picks.sort_by(|a, b| {
        let left = signals.weight.get(&a.id).copied().unwrap_or(0.0);
        let right = signals.weight.get(&b.id).copied().unwrap_or(0.0);
        right.total_cmp(&left).then_with(|| a.id.cmp(&b.id))
    });
    picks
}

fn build_genre_mix(
    genre: &str,
    tracks: &[LibraryTrack],
    signals: &Signals,
    rng: &mut Rng,
) -> Vec<RecommendedTrack> {
    let mut scored: Vec<(f64, &LibraryTrack)> = tracks
        .iter()
        .filter(|track| {
            track
                .genre
                .as_deref()
                .is_some_and(|value| value.eq_ignore_ascii_case(genre))
        })
        .map(|track| (signals.track_weight(track) + rng.unit(), track))
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
    let mut picker = Picker::new(4);
    scored
        .into_iter()
        .filter(|(_, track)| picker.push(track))
        .take(20)
        .map(|(_, track)| resolve::local_reference(track))
        .collect()
}

fn build_albums(
    albums: &[AlbumSummary],
    tracks: &[LibraryTrack],
    signals: &Signals,
    rng: &mut Rng,
) -> Vec<AlbumSummary> {
    let now = now_secs();
    let mut last_album_play: HashMap<(&str, &str), i64> = HashMap::new();
    for track in tracks {
        if let Some(played) = signals.last_played.get(&track.id) {
            let key = (track.album_artist.as_str(), track.album.as_str());
            let entry = last_album_play.entry(key).or_insert(0);
            *entry = (*entry).max(*played);
        }
    }
    let mut scored: Vec<(f64, &AlbumSummary)> = albums
        .iter()
        .filter(|album| {
            last_album_play
                .get(&(album.artist.as_str(), album.title.as_str()))
                .is_none_or(|played| now - played > 7 * 86_400)
        })
        .map(|album| {
            let affinity = signals
                .artist_weight
                .get(&album.artist.to_lowercase())
                .map(|(_, value)| *value)
                .unwrap_or(0.0);
            let genre = album
                .genre
                .as_deref()
                .map(|genre| {
                    signals
                        .genre_weight
                        .iter()
                        .find(|(name, _)| name.eq_ignore_ascii_case(genre))
                        .map(|(_, value)| *value)
                        .unwrap_or(0.0)
                })
                .unwrap_or(0.0);
            (affinity + genre * 0.5 + rng.unit() * 0.4, album)
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.title.cmp(&b.1.title)));
    scored
        .into_iter()
        .take(10)
        .map(|(_, album)| album.clone())
        .collect()
}

fn track_shelf(
    key: impl Into<String>,
    kind: &str,
    title: String,
    subtitle: Option<String>,
    tracks: Vec<RecommendedTrack>,
) -> Shelf {
    let label = if tracks.iter().any(|track| !track.is_local) {
        "online"
    } else {
        "local"
    };
    Shelf {
        key: key.into(),
        kind: kind.to_owned(),
        title,
        subtitle,
        label: label.to_owned(),
        tracks,
        albums: Vec::new(),
    }
}

/// Keep a shelf varied: at most `per_artist` rows per artist.
#[derive(Default)]
struct Picker {
    per_artist: usize,
    seen: HashSet<String>,
    artists: HashMap<String, usize>,
}

impl Picker {
    fn new(per_artist: usize) -> Self {
        Self {
            per_artist,
            seen: HashSet::new(),
            artists: HashMap::new(),
        }
    }

    fn push(&mut self, track: &LibraryTrack) -> bool {
        if !self.seen.insert(track.id.clone()) {
            return false;
        }
        let key = track.artist.to_lowercase();
        let count = self.artists.entry(key).or_insert(0);
        if *count >= self.per_artist {
            return false;
        }
        *count += 1;
        true
    }
}

fn diversify(picks: Vec<RecommendedTrack>, per_artist: usize) -> Vec<RecommendedTrack> {
    let mut seen = HashSet::new();
    let mut artists: HashMap<String, usize> = HashMap::new();
    picks
        .into_iter()
        .filter(|track| {
            if !seen.insert(track.id.clone()) {
                return false;
            }
            let count = artists.entry(track.artist.to_lowercase()).or_insert(0);
            if *count >= per_artist {
                return false;
            }
            *count += 1;
            true
        })
        .collect()
}

// ---- deterministic RNG --------------------------------------------------

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 {
            0x9e37_79b9_7f4a_7c15
        } else {
            seed
        })
    }

    fn next_u64(&mut self) -> u64 {
        let mut value = self.0;
        value ^= value >> 12;
        value ^= value << 25;
        value ^= value >> 27;
        self.0 = value;
        value.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }

    fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
}

pub(crate) fn seed_for(day: i64, fingerprint: u64) -> u64 {
    let mut value = day as u64 ^ fingerprint.rotate_left(17);
    value ^= value >> 33;
    value = value.wrapping_mul(0xff51_afd7_ed55_8ccd);
    value ^= value >> 33;
    value
}

fn fingerprint(tracks: &[LibraryTrack]) -> u64 {
    let mut hash = tracks.len() as u64;
    for track in tracks.iter().take(64).chain(tracks.iter().rev().take(64)) {
        for byte in track.id.bytes() {
            hash = hash.wrapping_mul(31).wrapping_add(u64::from(byte));
        }
    }
    hash
}

fn today() -> i64 {
    now_secs() / 86_400
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn slug(value: &str) -> String {
    let mut out = String::new();
    let mut previous_dash = false;
    for ch in value.chars().flat_map(char::to_lowercase) {
        if ch.is_alphanumeric() {
            out.push(ch);
            previous_dash = false;
        } else if !previous_dash && !out.is_empty() {
            out.push('-');
            previous_dash = true;
        }
    }
    out.trim_matches('-').to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn insert_track(
        database: &Database,
        id: &str,
        title: &str,
        artist: &str,
        genre: &str,
        plays: u64,
    ) {
        database
            .with_connection(|db| {
                db.execute(
                    "INSERT INTO folders(path) VALUES ('/music') ON CONFLICT(path) DO NOTHING",
                    [],
                )?;
                db.execute(
                    "INSERT INTO tracks(id, path, folder_path, file_size, modified_ns, title, artist, album, album_artist, genre, duration_ms, added_at, updated_at, play_count)
                     VALUES (?1, ?2, '/music', 1, 1, ?3, ?4, 'Album', ?4, ?5, 200000, '1', '1', ?6)",
                    rusqlite::params![id, format!("/music/{id}.flac"), title, artist, genre, plays as i64],
                )?;
                Ok(())
            })
            .expect("insert track");
    }

    fn input(database: &Database) -> EngineInput<'_> {
        EngineInput {
            database,
            online: false,
            jamendo_client_id: None,
            ytmusic_enabled: false,
            lastfm_key: None,
            excluded_picks: HashSet::new(),
        }
    }

    #[test]
    fn cold_start_is_labelled_and_uses_recent_library() {
        let database = Database::in_memory().expect("database");
        for index in 0..6 {
            insert_track(
                &database,
                &format!("t{index}"),
                &format!("Song {index}"),
                &format!("Artist {}", index % 2),
                "Ambient",
                0,
            );
        }
        let shelves = generate_at(&input(&database), 20_000, 1).expect("shelves");
        assert!(shelves.cold_start);
        assert!(shelves
            .shelves
            .iter()
            .any(|shelf| shelf.kind == "quick-picks"));
        assert!(shelves.shelves.iter().all(|shelf| shelf.label == "local"));
    }

    #[test]
    fn generation_is_deterministic_for_the_same_day_and_seed() {
        let database = Database::in_memory().expect("database");
        for index in 0..30 {
            insert_track(
                &database,
                &format!("t{index}"),
                &format!("Song {index}"),
                &format!("Artist {}", index % 8),
                if index % 2 == 0 { "Ambient" } else { "Techno" },
                (index % 5) as u64,
            );
        }
        let first = generate_at(&input(&database), 20_000, 1).expect("first");
        let second = generate_at(&input(&database), 20_000, 1).expect("second");
        assert_eq!(first.shelves, second.shelves);
        let other_day = generate_at(&input(&database), 20_001, 1).expect("other day");
        // Different days may differ, but the seed must actually move.
        assert_ne!(seed_for(20_000, 1), seed_for(20_001, 1));
        assert!(!other_day.shelves.is_empty());
    }

    #[test]
    fn diversity_caps_artist_repetition() {
        let database = Database::in_memory().expect("database");
        for index in 0..10 {
            insert_track(
                &database,
                &format!("t{index}"),
                &format!("Song {index}"),
                "One Artist",
                "Ambient",
                2,
            );
        }
        let shelves = generate_at(&input(&database), 20_000, 1).expect("shelves");
        for shelf in &shelves.shelves {
            let mut counts = HashMap::new();
            for track in &shelf.tracks {
                *counts.entry(track.artist.clone()).or_insert(0) += 1;
            }
            for count in counts.values() {
                // Quick picks and mixes cap at 2; genre mixes allow 4.
                assert!(*count <= 4, "shelf {} over-repeated an artist", shelf.key);
            }
        }
    }

    #[test]
    fn skipped_history_weights_less_than_completed_history() {
        let database = Database::in_memory().expect("database");
        insert_track(&database, "a", "Song A", "Artist", "Ambient", 0);
        insert_track(&database, "b", "Song B", "Artist", "Ambient", 0);
        database
            .with_connection(|db| {
                db.execute(
                    "INSERT INTO play_history(track_id, played_at, ms_played, completed, title, artist, album)
                     VALUES ('a', '1000', 200000, 1, 'Song A', 'Artist', 'Album'),
                            ('b', '1001', 10000, 0, 'Song B', 'Artist', 'Album')",
                    [],
                )?;
                Ok(())
            })
            .expect("history");
        let tracks = database
            .search_tracks(None, None, "recent", 1, 100)
            .expect("tracks");
        let history = database.play_history(100, 0).expect("history");
        let signals = Signals::build(&tracks, &history, &[]);
        let a = tracks.iter().find(|track| track.id == "a").expect("a");
        let b = tracks.iter().find(|track| track.id == "b").expect("b");
        assert!(signals.track_weight(a) > signals.track_weight(b));
    }

    #[test]
    fn mode_validation_and_lastfm_key_storage() {
        let database = Database::in_memory().expect("database");
        assert_eq!(mode(&database), "local");
        assert!(set_mode(&database, "sometimes").is_err());
        assert_eq!(set_mode(&database, "online").unwrap(), "online");
        assert_eq!(mode(&database), "online");
        assert!(set_lastfm_key(&database, Some("short")).is_err());
        set_lastfm_key(&database, Some("0123456789abcdef0123456789abcdef")).unwrap();
        assert!(lastfm_key(&database).is_some());
        set_lastfm_key(&database, None).unwrap();
        assert!(lastfm_key(&database).is_none());
    }

    #[test]
    fn seed_is_stable_and_day_sensitive() {
        assert_eq!(seed_for(42, 7), seed_for(42, 7));
        assert_ne!(seed_for(42, 7), seed_for(43, 7));
        assert_ne!(seed_for(42, 7), seed_for(42, 8));
    }
}
