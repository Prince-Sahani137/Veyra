//! Resolve recommendation candidates into playable references.
//!
//! Priority: exact local match, then online providers the user already
//! configured (Jamendo, and YouTube Music only when its runtime toggle is on).
//! Unresolved candidates are dropped, never shown as a dead card.

use std::cell::Cell;

use crate::catalog::matching::{score_names, LocalMatcher, MatchCandidate};
use crate::models::recommend::RecommendedTrack;
use crate::providers::types::{ProviderId, ProviderTrack};
use crate::util::error::AppError;

/// A provider that can turn free text into playable tracks.
pub trait OnlineSearch: Send + Sync {
    fn name(&self) -> &'static str;
    fn search_tracks(&self, text: &str, limit: u32) -> Result<Vec<ProviderTrack>, AppError>;
}

/// Cache for online search results. Implemented by the SQLite resolve cache.
pub trait ResolveCache {
    fn get(&self, key: &str) -> Option<Vec<ProviderTrack>>;
    fn put(&self, key: &str, provider: &str, tracks: &[ProviderTrack]);
}

/// At most this many outbound searches per refresh.
pub const ONLINE_RESOLVE_BUDGET: usize = 40;
/// Provider results below this name score are ignored.
const MATCH_THRESHOLD: f64 = 0.84;

pub struct OnlineResolver<'a> {
    searchers: &'a [Box<dyn OnlineSearch>],
    cache: Option<&'a dyn ResolveCache>,
    budget: Cell<usize>,
}

impl<'a> OnlineResolver<'a> {
    pub fn new(
        searchers: &'a [Box<dyn OnlineSearch>],
        cache: Option<&'a dyn ResolveCache>,
        budget: usize,
    ) -> Self {
        Self {
            searchers,
            cache,
            budget: Cell::new(budget),
        }
    }

    /// Whether online resolution is available at all.
    pub fn available(&self) -> bool {
        !self.searchers.is_empty()
    }

    pub fn resolve(
        &self,
        matcher: &LocalMatcher<'_>,
        candidate: &MatchCandidate<'_>,
    ) -> Option<RecommendedTrack> {
        if let Some(local) = matcher.best(candidate, MATCH_THRESHOLD) {
            return Some(local_reference(local));
        }
        for searcher in self.searchers {
            if self.budget.get() == 0 {
                break;
            }
            let query = format!("{} {}", candidate.title, candidate.artist);
            let key = format!("{}:{}", searcher.name(), query.to_lowercase());
            let tracks = match self.cache.and_then(|cache| cache.get(&key)) {
                Some(tracks) => tracks,
                None => {
                    self.budget.set(self.budget.get() - 1);
                    match searcher.search_tracks(&query, 5) {
                        Ok(tracks) => {
                            if let Some(cache) = self.cache {
                                cache.put(&key, searcher.name(), &tracks);
                            }
                            tracks
                        }
                        Err(error) => {
                            tracing::debug!(
                                source = searcher.name(),
                                code = error.code(),
                                "recommendation resolve search failed"
                            );
                            continue;
                        }
                    }
                }
            };
            if let Some(best) = best_provider_match(candidate, &tracks) {
                return Some(provider_reference(best));
            }
        }
        None
    }

    /// Resolve tracks by artist rather than exact title (used for discovery).
    pub fn discover(&self, artist: &str, limit: usize) -> Vec<RecommendedTrack> {
        let mut out = Vec::new();
        for searcher in self.searchers {
            if self.budget.get() == 0 || out.len() >= limit {
                break;
            }
            let key = format!("{}:discover:{}", searcher.name(), artist.to_lowercase());
            let tracks = match self.cache.and_then(|cache| cache.get(&key)) {
                Some(tracks) => tracks,
                None => {
                    self.budget.set(self.budget.get() - 1);
                    match searcher.search_tracks(artist, limit as u32) {
                        Ok(tracks) => {
                            if let Some(cache) = self.cache {
                                cache.put(&key, searcher.name(), &tracks);
                            }
                            tracks
                        }
                        Err(_) => continue,
                    }
                }
            };
            for track in tracks {
                if track.stream_url.is_none() && track.provider != ProviderId::YtMusic {
                    continue;
                }
                if out.len() >= limit {
                    break;
                }
                out.push(provider_reference(&track));
            }
        }
        out
    }
}

pub fn local_reference(track: &crate::models::library::LibraryTrack) -> RecommendedTrack {
    RecommendedTrack {
        id: track.id.clone(),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: (!track.album.is_empty()).then(|| track.album.clone()),
        duration_ms: track.duration_ms,
        artwork_url: track.artwork_url.clone(),
        provider: "local".into(),
        is_local: true,
        reference: crate::models::player::PlayRef::Local {
            track_id: track.id.clone(),
        },
    }
}

pub fn provider_reference(track: &ProviderTrack) -> RecommendedTrack {
    RecommendedTrack {
        id: format!("{}:{}", track.provider.as_str(), track.id),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        duration_ms: track.duration_ms,
        artwork_url: track.artwork_url.clone(),
        provider: track.provider.as_str().to_owned(),
        is_local: false,
        reference: crate::models::player::PlayRef::Provider {
            track: Box::new(track.clone()),
        },
    }
}

fn best_provider_match<'a>(
    candidate: &MatchCandidate<'_>,
    tracks: &'a [ProviderTrack],
) -> Option<&'a ProviderTrack> {
    let mut best: Option<(f64, &ProviderTrack)> = None;
    for track in tracks {
        let score = score_names(
            candidate.title,
            candidate.artist,
            &track.title,
            &track.artist,
        );
        if score >= MATCH_THRESHOLD && best.is_none_or(|(top, _)| score > top) {
            best = Some((score, track));
        }
    }
    best.map(|(_, track)| track)
}

/// Jamendo via its normal provider search.
pub struct JamendoSearch(pub crate::providers::jamendo::JamendoProvider);

impl OnlineSearch for JamendoSearch {
    fn name(&self) -> &'static str {
        "jamendo"
    }

    fn search_tracks(&self, text: &str, limit: u32) -> Result<Vec<ProviderTrack>, AppError> {
        use crate::providers::types::SearchKinds;
        use crate::providers::MusicProvider;
        let query = crate::providers::SearchQuery::new(
            text,
            limit,
            SearchKinds {
                tracks: true,
                albums: false,
                artists: false,
            },
        )?;
        Ok(self.0.search(&query)?.tracks)
    }
}

/// YouTube Music via the existing provider search. The module is never
/// modified here; it is only called when the user enabled it at runtime.
#[cfg(feature = "ytmusic")]
pub struct YtMusicSearch(pub crate::providers::ytmusic::YtMusicProvider);

#[cfg(feature = "ytmusic")]
impl OnlineSearch for YtMusicSearch {
    fn name(&self) -> &'static str {
        "ytmusic"
    }

    fn search_tracks(&self, text: &str, limit: u32) -> Result<Vec<ProviderTrack>, AppError> {
        use crate::providers::types::SearchKinds;
        use crate::providers::MusicProvider;
        let query = crate::providers::SearchQuery::new(
            text,
            limit,
            SearchKinds {
                tracks: true,
                albums: false,
                artists: false,
            },
        )?;
        Ok(self.0.search(&query)?.tracks)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::matching::LocalMatcher;
    use crate::models::library::LibraryTrack;
    use std::cell::RefCell;
    use std::collections::HashMap;

    fn local(id: &str, title: &str, artist: &str) -> LibraryTrack {
        LibraryTrack {
            id: id.into(),
            title: title.into(),
            artist: artist.into(),
            album: "Album".into(),
            album_artist: artist.into(),
            track_number: 1,
            disc_number: 1,
            year: None,
            genre: Some("Ambient".into()),
            duration_ms: 200_000,
            path: format!("/music/{id}.flac"),
            artwork_url: None,
            added_at: "1".into(),
            updated_at: "1".into(),
            play_count: 0,
            last_played_at: None,
        }
    }

    fn remote(id: &str, title: &str, artist: &str) -> ProviderTrack {
        ProviderTrack {
            provider: ProviderId::Jamendo,
            id: id.into(),
            title: title.into(),
            artist: artist.into(),
            album: Some("Remote".into()),
            duration_ms: 200_000,
            artwork_url: None,
            stream_url: Some("https://usercontent.jamendo.com/x.mp3".into()),
            external_url: None,
            license: None,
        }
    }

    struct Scripted {
        name: &'static str,
        results: HashMap<String, Vec<ProviderTrack>>,
    }

    impl Scripted {
        fn new(results: Vec<(&str, Vec<ProviderTrack>)>) -> Self {
            Self {
                name: "scripted",
                results: results
                    .into_iter()
                    .map(|(text, tracks)| (text.to_lowercase(), tracks))
                    .collect(),
            }
        }
    }

    impl OnlineSearch for Scripted {
        fn name(&self) -> &'static str {
            self.name
        }

        fn search_tracks(&self, text: &str, _limit: u32) -> Result<Vec<ProviderTrack>, AppError> {
            Ok(self
                .results
                .get(&text.to_lowercase())
                .cloned()
                .unwrap_or_default())
        }
    }

    struct MemoryCache(RefCell<HashMap<String, Vec<ProviderTrack>>>);

    impl ResolveCache for MemoryCache {
        fn get(&self, key: &str) -> Option<Vec<ProviderTrack>> {
            self.0.borrow().get(key).cloned()
        }

        fn put(&self, key: &str, _provider: &str, tracks: &[ProviderTrack]) {
            self.0.borrow_mut().insert(key.to_owned(), tracks.to_vec());
        }
    }

    #[test]
    fn local_match_wins_before_any_network_call() {
        let tracks = vec![local("l1", "Glasshouse", "Paper Sun")];
        let matcher = LocalMatcher::new(&tracks);
        let searcher = Scripted::new(vec![(
            "glasshouse paper sun",
            vec![remote("r1", "Glasshouse", "Paper Sun")],
        )]);
        let searchers: Vec<Box<dyn OnlineSearch>> = vec![Box::new(searcher)];
        let resolver = OnlineResolver::new(&searchers, None, ONLINE_RESOLVE_BUDGET);
        let resolved = resolver
            .resolve(&matcher, &MatchCandidate::new("Glasshouse", "Paper Sun"))
            .expect("resolved");
        assert!(resolved.is_local);
        assert_eq!(resolved.id, "l1");
    }

    #[test]
    fn remote_results_are_resolved_and_cached() {
        let tracks = vec![local("l1", "Other", "Someone")];
        let matcher = LocalMatcher::new(&tracks);
        let searcher = Scripted::new(vec![(
            "new song new artist",
            vec![remote("r1", "New Song", "New Artist")],
        )]);
        let cache = MemoryCache(RefCell::new(HashMap::new()));
        let searchers: Vec<Box<dyn OnlineSearch>> = vec![Box::new(searcher)];
        let resolver = OnlineResolver::new(&searchers, Some(&cache), ONLINE_RESOLVE_BUDGET);
        let first = resolver
            .resolve(&matcher, &MatchCandidate::new("New Song", "New Artist"))
            .expect("remote");
        assert!(!first.is_local);
        assert_eq!(first.provider, "jamendo");
        assert_eq!(first.id, "jamendo:r1");
        // Second call is served from cache, not a second search.
        let second = resolver
            .resolve(&matcher, &MatchCandidate::new("New Song", "New Artist"))
            .expect("cached");
        assert_eq!(first, second);
        let keys: Vec<String> = cache.0.borrow().keys().cloned().collect();
        assert_eq!(keys.len(), 1, "one cached query");
    }

    #[test]
    fn low_scoring_results_are_dropped() {
        let tracks = vec![local("l1", "Other", "Someone")];
        let matcher = LocalMatcher::new(&tracks);
        let searcher = Scripted::new(vec![(
            "wanted song wanted artist",
            vec![remote("r1", "Different Song", "Different Artist")],
        )]);
        let searchers: Vec<Box<dyn OnlineSearch>> = vec![Box::new(searcher)];
        let resolver = OnlineResolver::new(&searchers, None, ONLINE_RESOLVE_BUDGET);
        assert!(resolver
            .resolve(
                &matcher,
                &MatchCandidate::new("Wanted Song", "Wanted Artist")
            )
            .is_none());
    }

    #[test]
    fn budget_stops_outbound_searches() {
        let tracks = vec![local("l1", "Other", "Someone")];
        let matcher = LocalMatcher::new(&tracks);
        let searcher = Scripted::new(vec![]);
        let searchers: Vec<Box<dyn OnlineSearch>> = vec![Box::new(searcher)];
        let resolver = OnlineResolver::new(&searchers, None, 1);
        let _ = resolver.resolve(&matcher, &MatchCandidate::new("A", "B"));
        assert_eq!(resolver.budget.get(), 0);
        assert!(resolver
            .resolve(&matcher, &MatchCandidate::new("C", "D"))
            .is_none());
    }
}
