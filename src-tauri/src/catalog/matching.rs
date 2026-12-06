//! Shared, provider-neutral catalogue matching.
//!
//! Used by the recommendation engine (Phase 3) and the Spotify importer
//! (Phase 4). Nothing here performs I/O.

use std::collections::HashMap;

use crate::models::library::LibraryTrack;

/// A row we want to find in the local library.
#[derive(Debug, Clone, Copy)]
pub struct MatchCandidate<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub duration_ms: Option<u64>,
    pub isrc: Option<&'a str>,
}

impl<'a> MatchCandidate<'a> {
    pub fn new(title: &'a str, artist: &'a str) -> Self {
        Self {
            title,
            artist,
            duration_ms: None,
            isrc: None,
        }
    }

    pub fn with_duration(mut self, duration_ms: u64) -> Self {
        self.duration_ms = Some(duration_ms);
        self
    }

    pub fn with_isrc(mut self, isrc: Option<&'a str>) -> Self {
        self.isrc = isrc;
        self
    }
}

/// Lowercase, strip accents and release decorations, then collapse to a
/// comparison-friendly word sequence.
pub fn normalise(value: &str) -> String {
    let lowered: String = value
        .chars()
        .flat_map(|ch| ch.to_lowercase())
        .map(fold_accent)
        .collect();
    let without_brackets = strip_bracketed(&lowered);
    let without_decorations = strip_decorations(&without_brackets);
    let replaced = without_decorations
        .replace('&', " and ")
        .replace(['\'', '\u{2019}'], "")
        .replace('+', " and ");
    let mut words: Vec<String> = replaced
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect();
    if words.first().is_some_and(|word| word == "the") {
        words.remove(0);
    }
    words.join(" ")
}

fn fold_accent(ch: char) -> char {
    match ch {
        'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' | 'ă' | 'ą' => 'a',
        'é' | 'è' | 'ê' | 'ë' | 'ē' | 'ė' | 'ę' => 'e',
        'í' | 'ì' | 'î' | 'ï' | 'ī' | 'į' => 'i',
        'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'ō' | 'ő' => 'o',
        'ú' | 'ù' | 'û' | 'ü' | 'ū' | 'ů' | 'ű' | 'ų' => 'u',
        'ý' | 'ÿ' => 'y',
        'ñ' | 'ń' => 'n',
        'ç' | 'ć' | 'č' => 'c',
        'š' | 'ś' => 's',
        'ž' | 'ź' | 'ż' => 'z',
        'ł' => 'l',
        'ř' => 'r',
        'ď' => 'd',
        'ť' => 't',
        'ß' => 's',
        _ => ch,
    }
}

/// Removes `(...)`, `[...]` and `{...}` groups, including nested brackets, so
/// "(feat. X)", "[Remastered]" and "(Live at Y)" stop affecting the match.
fn strip_bracketed(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut depth = 0usize;
    for ch in value.chars() {
        match ch {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

/// Removes the ` - remastered 2011`, ` - live`, ... tails services append.
fn strip_decorations(value: &str) -> String {
    const MARKERS: &[&str] = &[
        "remaster",
        "live",
        "mono",
        "stereo",
        "version",
        "edit",
        "demo",
        "remix",
        "instrumental",
        "acoustic",
        "deluxe",
        "bonus",
        "from the ",
        "soundtrack",
    ];
    let mut result = value.to_owned();
    if let Some(position) = result.find(" - ") {
        let tail = &result[position + 3..];
        if MARKERS.iter().any(|marker| tail.contains(marker)) {
            result.truncate(position);
        }
    }
    result.trim().to_owned()
}

/// Jaro similarity in `[0, 1]`.
pub fn jaro(a: &str, b: &str) -> f64 {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() && b.is_empty() {
        return 1.0;
    }
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let distance = (a.len().max(b.len()) / 2).saturating_sub(1);
    let mut a_matched = vec![false; a.len()];
    let mut b_matched = vec![false; b.len()];
    let mut matches = 0usize;
    for (index, ch) in a.iter().enumerate() {
        let start = index.saturating_sub(distance);
        let end = (index + distance + 1).min(b.len());
        for position in start..end {
            if !b_matched[position] && b[position] == *ch {
                a_matched[index] = true;
                b_matched[position] = true;
                matches += 1;
                break;
            }
        }
    }
    if matches == 0 {
        return 0.0;
    }
    let mut transpositions = 0usize;
    let mut b_index = 0usize;
    for (index, matched) in a_matched.iter().enumerate() {
        if !matched {
            continue;
        }
        while !b_matched[b_index] {
            b_index += 1;
        }
        if a[index] != b[b_index] {
            transpositions += 1;
        }
        b_index += 1;
    }
    let matched = matches as f64;
    (matched / a.len() as f64
        + matched / b.len() as f64
        + (matched - transpositions as f64 / 2.0) / matched)
        / 3.0
}

/// Jaro-Winkler with the standard 0.1 prefix boost and 4-character cap.
pub fn jaro_winkler(a: &str, b: &str) -> f64 {
    let jaro = jaro(a, b);
    let prefix = a
        .chars()
        .zip(b.chars())
        .take(4)
        .take_while(|(left, right)| left == right)
        .count() as f64;
    jaro + prefix * 0.1 * (1.0 - jaro)
}

/// Candidate strength against a known local row. `1.0` is an ISRC/exact match.
pub fn match_score(candidate: &MatchCandidate<'_>, local: &LibraryTrack) -> f64 {
    if let (Some(left), Some(right)) = (candidate.isrc, isrc_of(local)) {
        if left.eq_ignore_ascii_case(right) {
            return 1.0;
        }
    }
    let score = score_names(
        candidate.title,
        candidate.artist,
        &local.title,
        &local.artist,
    );
    if score >= 0.95 {
        if let Some(duration) = candidate.duration_ms {
            if local.duration_ms.abs_diff(duration) <= 3_000 {
                return (score + 0.03).min(1.0);
            }
        }
    }
    score
}

/// Name-only score, used for both local tracks and provider results.
pub fn score_names(
    candidate_title: &str,
    candidate_artist: &str,
    local_title_raw: &str,
    local_artist_raw: &str,
) -> f64 {
    let mut candidate = normalise(candidate_title);
    let artist = normalise(candidate_artist);
    if !artist.is_empty() {
        // Downloads often write `Artist - Title` in the title tag.
        if let Some(rest) = candidate.strip_prefix(&format!("{artist} ")) {
            candidate = rest.to_owned();
        }
    }
    if candidate.is_empty() || artist.is_empty() {
        return 0.0;
    }
    let local_title = normalise(local_title_raw);
    let local_artist = normalise(local_artist_raw);
    if candidate == local_title && artist == local_artist {
        return 0.95;
    }
    let title_score = jaro_winkler(&candidate, &local_title);
    let artist_score = jaro_winkler(&artist, &local_artist);
    if title_score >= 0.92 && artist_score >= 0.92 {
        0.85
    } else {
        (title_score * 0.6 + artist_score * 0.4).clamp(0.0, 0.84)
    }
}

/// Library tracks never store ISRCs today; Phase 4 can pass a tag-derived map.
fn isrc_of(_track: &LibraryTrack) -> Option<&str> {
    None
}

/// Indexed matcher so resolving a playlist is not O(items × library).
pub struct LocalMatcher<'a> {
    tracks: &'a [LibraryTrack],
    by_artist: HashMap<String, Vec<usize>>,
}

impl<'a> LocalMatcher<'a> {
    pub fn new(tracks: &'a [LibraryTrack]) -> Self {
        let mut by_artist: HashMap<String, Vec<usize>> = HashMap::new();
        for (index, track) in tracks.iter().enumerate() {
            by_artist
                .entry(normalise(&track.artist))
                .or_default()
                .push(index);
        }
        Self { tracks, by_artist }
    }

    /// Best match above `threshold`, preferring exact artist buckets and
    /// then a bounded title-first scan.
    pub fn best(&self, candidate: &MatchCandidate<'_>, threshold: f64) -> Option<&'a LibraryTrack> {
        let artist = normalise(candidate.artist);
        let mut best: Option<(f64, usize)> = None;
        let candidate_indices: Vec<usize> =
            self.by_artist.get(&artist).cloned().unwrap_or_default();
        let mut consider = |index: usize| {
            let score = match_score(candidate, &self.tracks[index]);
            if score >= threshold && best.is_none_or(|(top, _)| score > top) {
                best = Some((score, index));
            }
        };
        if candidate_indices.is_empty() {
            // Different spelling ("The Beatles" vs "Beatles"): scan, but keep
            // the scan bounded so a huge library stays responsive.
            for index in 0..self.tracks.len().min(4_000) {
                consider(index);
            }
        } else {
            for index in candidate_indices {
                consider(index);
            }
        }
        best.map(|(_, index)| &self.tracks[index])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(title: &str, artist: &str, duration_ms: u64) -> LibraryTrack {
        LibraryTrack {
            id: format!("{artist}-{title}"),
            title: title.into(),
            artist: artist.into(),
            album: "Album".into(),
            album_artist: artist.into(),
            track_number: 1,
            disc_number: 1,
            year: None,
            genre: None,
            duration_ms,
            path: "/music/x.flac".into(),
            artwork_url: None,
            added_at: "1".into(),
            updated_at: "1".into(),
            play_count: 0,
            last_played_at: None,
        }
    }

    #[test]
    fn normalise_strips_noise_and_accents() {
        assert_eq!(normalise("  The  Beatles "), "beatles");
        assert_eq!(normalise("Song (feat. Guest) [Remastered]"), "song");
        assert_eq!(normalise("Café del Mar - Live at Dawn"), "cafe del mar");
        assert_eq!(normalise("AC/DC & Friends"), "ac dc and friends");
        assert_eq!(normalise("Don't Stop Me Now"), "dont stop me now");
        assert_eq!(normalise("Sigur Rós"), "sigur ros");
    }

    #[test]
    fn jaro_winkler_is_bounded_and_prefers_prefixes() {
        assert!((jaro_winkler("martha", "marhta") - 0.961).abs() < 0.01);
        assert!(jaro_winkler("abc", "xyz") < 0.1);
        assert_eq!(jaro_winkler("", ""), 1.0);
        assert!(jaro_winkler("prefix", "presto") > jaro("prefix", "presto"));
    }

    #[test]
    fn real_world_pairs_match_or_do_not_match() {
        // (candidate title, candidate artist, local title, local artist, should match)
        let pairs: &[(&str, &str, &str, &str, bool)] = &[
            (
                "Bohemian Rhapsody",
                "Queen",
                "Bohemian Rhapsody",
                "Queen",
                true,
            ),
            (
                "Bohemian Rhapsody - Remastered 2011",
                "Queen",
                "Bohemian Rhapsody",
                "Queen",
                true,
            ),
            (
                "Bohemian Rhapsody (Remastered 2011)",
                "Queen",
                "Bohemian Rhapsody",
                "Queen",
                true,
            ),
            ("Yesterday", "The Beatles", "Yesterday", "Beatles", true),
            (
                "Here Comes the Sun",
                "The Beatles",
                "Here Comes The Sun",
                "The Beatles",
                true,
            ),
            ("Dancing Queen", "ABBA", "Dancing Queen", "ABBA", true),
            (
                "Don't Stop Me Now",
                "Queen",
                "Dont Stop Me Now",
                "Queen",
                true,
            ),
            (
                "Sweet Child O' Mine",
                "Guns N' Roses",
                "Sweet Child O Mine",
                "Guns N Roses",
                true,
            ),
            ("Highway to Hell", "AC/DC", "Highway to Hell", "ACDC", true),
            (
                "Café del Mar",
                "Energy 52",
                "Cafe del Mar",
                "Energy 52",
                true,
            ),
            (
                "Sigur Rós - Hoppípolla",
                "Sigur Rós",
                "Hoppipolla",
                "Sigur Ros",
                true,
            ),
            (
                "Breathe (In the Air)",
                "Pink Floyd",
                "Breathe",
                "Pink Floyd",
                true,
            ),
            ("Song 2 - Live", "Blur", "Song 2", "Blur", true),
            (
                "Wonderwall - Remastered",
                "Oasis",
                "Wonderwall",
                "Oasis",
                true,
            ),
            (
                "Creep (Acoustic Version)",
                "Radiohead",
                "Creep",
                "Radiohead",
                true,
            ),
            ("Take On Me", "a-ha", "Take On Me", "A-Ha", true),
            ("Toxic", "Britney Spears", "Toxic", "Britney Spears", true),
            (
                "Rolling in the Deep",
                "Adele",
                "Rolling In The Deep",
                "Adele",
                true,
            ),
            (
                "Somebody That I Used to Know (feat. Kimbra)",
                "Gotye",
                "Somebody That I Used To Know",
                "Gotye",
                true,
            ),
            (
                "Get Lucky (feat. Pharrell Williams)",
                "Daft Punk",
                "Get Lucky",
                "Daft Punk",
                true,
            ),
            (
                "Mr. Brightside",
                "The Killers",
                "Mr Brightside",
                "Killers",
                true,
            ),
            (
                "Seven Nation Army",
                "The White Stripes",
                "Seven Nation Army",
                "White Stripes",
                true,
            ),
            (
                "Uptown Funk (feat. Bruno Mars)",
                "Mark Ronson",
                "Uptown Funk",
                "Mark Ronson",
                true,
            ),
            (
                "Titanium (feat. Sia)",
                "David Guetta",
                "Titanium",
                "David Guetta",
                true,
            ),
            (
                "Wake Me Up",
                "Avicii",
                "Wake Me Up - Radio Edit",
                "Avicii",
                true,
            ),
            (
                "Blinding Lights",
                "The Weeknd",
                "Blinding Lights",
                "Weeknd",
                true,
            ),
            (
                "Levitating (feat. DaBaby)",
                "Dua Lipa",
                "Levitating",
                "Dua Lipa",
                true,
            ),
            ("bad guy", "Billie Eilish", "Bad Guy", "Billie Eilish", true),
            (
                "HUMBLE.",
                "Kendrick Lamar",
                "Humble",
                "Kendrick Lamar",
                true,
            ),
            (
                "Smells Like Teen Spirit",
                "Nirvana",
                "Smells Like Teen Spirit",
                "Nirvana",
                true,
            ),
            (
                "Every Breath You Take",
                "The Police",
                "Every Breath You Take",
                "Police",
                true,
            ),
            (
                "Under Pressure",
                "Queen & David Bowie",
                "Under Pressure",
                "Queen",
                true,
            ),
            ("Africa", "Toto", "Rosanna", "Toto", false),
            (
                "Blue Monday",
                "New Order",
                "Blue Monday",
                "Orchestral Manoeuvres",
                false,
            ),
            (
                "Hallelujah",
                "Jeff Buckley",
                "Hallelujah",
                "Leonard Cohen",
                false,
            ),
        ];

        let mut matched = 0;
        for (title, artist, local_title, local_artist, expected) in pairs {
            let local = track(local_title, local_artist, 200_000);
            let candidate = MatchCandidate::new(title, artist);
            let score = match_score(&candidate, &local);
            let actual = score >= 0.84;
            assert_eq!(
                actual, *expected,
                "unexpected match for {title:?} by {artist:?} vs {local_title:?} by {local_artist:?} (score {score:.3})"
            );
            if actual {
                matched += 1;
            }
        }
        assert!(matched >= 28, "expected most positive pairs to match");
    }

    #[test]
    fn duration_tiebreak_and_exact_scores() {
        let local = track("Glasshouse", "Paper Sun", 215_000);
        let close = MatchCandidate::new("Glasshouse", "Paper Sun").with_duration(216_500);
        let far = MatchCandidate::new("Glasshouse", "Paper Sun").with_duration(260_000);
        assert!((match_score(&close, &local) - 0.98).abs() < 1e-9);
        assert!((match_score(&far, &local) - 0.95).abs() < 1e-9);
    }

    #[test]
    fn indexed_matcher_prefers_the_right_artist_bucket() {
        let tracks = vec![
            track("Africa", "Toto", 200_000),
            track("Rosanna", "Toto", 200_000),
            track("Africa", "Weezer", 200_000),
        ];
        let matcher = LocalMatcher::new(&tracks);
        let found = matcher
            .best(&MatchCandidate::new("Africa - Remastered", "Toto"), 0.84)
            .expect("match");
        assert_eq!(found.id, "Toto-Africa");
        assert!(matcher
            .best(&MatchCandidate::new("Africa", "Unknown"), 0.99)
            .is_none());
    }
}
