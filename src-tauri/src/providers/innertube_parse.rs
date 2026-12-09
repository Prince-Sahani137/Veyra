//! Pure parsing of YouTube Music ("InnerTube") JSON into Veyra's provider DTOs.
//!
//! Nothing here touches the network, so every shape is covered by fixture
//! tests. The responses are undocumented and change over time, so each parser
//! drops anything it cannot read instead of failing the whole page.

use std::collections::HashSet;

use serde_json::Value;

use super::types::{ProviderAlbum, ProviderArtist, ProviderId, ProviderShelf, ProviderTrack};

/// Subtitle labels that describe the row type rather than an artist.
const TYPE_LABELS: &[&str] = &[
    "song", "video", "single", "ep", "album", "artist", "playlist", "episode", "profile",
];

/// Collects every value stored under `key`, at any depth.
pub fn find_all<'a>(value: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            for (name, child) in map {
                if name == key {
                    out.push(child);
                } else {
                    find_all(child, key, out);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                find_all(item, key, out);
            }
        }
        _ => {}
    }
}

fn runs(value: Option<&Value>) -> Vec<&Value> {
    value
        .and_then(|value| value.get("runs"))
        .and_then(Value::as_array)
        .map(|runs| runs.iter().collect())
        .unwrap_or_default()
}

fn run_text(run: &Value) -> &str {
    run.get("text").and_then(Value::as_str).unwrap_or("")
}

fn browse_id(run: &Value) -> Option<&str> {
    run.pointer("/navigationEndpoint/browseEndpoint/browseId")
        .and_then(Value::as_str)
}

fn column_runs(item: &Value, index: usize) -> Vec<&Value> {
    let path = format!("/flexColumns/{index}/musicResponsiveListItemFlexColumnRenderer/text");
    runs(item.pointer(&path))
}

/// YouTube video ids are exactly 11 URL-safe base64 characters.
pub fn valid_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// `3:45` -> 225000, `1:02:03` -> 3723000. Anything else is `None`.
pub fn parse_duration(text: &str) -> Option<u64> {
    let parts: Vec<&str> = text.trim().split(':').collect();
    if !(2..=3).contains(&parts.len()) {
        return None;
    }
    let mut seconds = 0u64;
    for part in &parts {
        if part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        seconds = seconds.checked_mul(60)?.checked_add(part.parse().ok()?)?;
    }
    Some(seconds * 1_000)
}

fn is_year(text: &str) -> bool {
    text.len() == 4 && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn clean_artist(value: &str) -> String {
    let value = value.trim();
    value
        .strip_suffix(" - Topic")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(value)
        .to_owned()
}

/// Upgrades protocol-relative URLs and asks Google image hosts for a larger
/// square rendition than the 60px thumbnail YouTube Music sends by default.
pub fn normalize_artwork(url: &str) -> Option<String> {
    let url = match url.strip_prefix("//") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_owned(),
    };
    if !url.starts_with("https://") {
        return None;
    }
    let google_host = url.contains("googleusercontent.com") || url.contains("ggpht.com");
    if google_host {
        if let Some(position) = url.rfind("=w") {
            let digit_follows = url[position + 2..]
                .chars()
                .next()
                .is_some_and(|character| character.is_ascii_digit());
            if digit_follows {
                return Some(format!("{}=w544-h544-l90-rj", &url[..position]));
            }
        }
    }
    Some(url)
}

fn best_thumbnail(thumbnails: Option<&Value>) -> Option<String> {
    let url = thumbnails?.as_array()?.last()?.get("url")?.as_str()?;
    normalize_artwork(url)
}

#[derive(Debug, Default, PartialEq, Eq)]
struct Subtitle {
    artists: Vec<String>,
    album: Option<String>,
    year: Option<String>,
    duration_ms: u64,
    plain: Vec<String>,
}

impl Subtitle {
    fn artist(&self) -> String {
        let mut seen = HashSet::new();
        let linked: Vec<&str> = self
            .artists
            .iter()
            .map(String::as_str)
            .filter(|artist| seen.insert(*artist))
            .collect();
        if !linked.is_empty() {
            return linked.join(", ");
        }
        self.plain
            .iter()
            .find(|text| !TYPE_LABELS.contains(&text.to_lowercase().as_str()))
            .map(|text| clean_artist(text))
            .unwrap_or_else(|| "YouTube Music".to_owned())
    }
}

/// Splits a "Artist • Album • 3:45" run list into typed parts. Artists and
/// albums are recognised by the browse ids their runs link to.
fn parse_subtitle(runs: &[&Value]) -> Subtitle {
    let mut subtitle = Subtitle::default();
    for run in runs {
        let text = run_text(run).trim();
        if text.is_empty() || matches!(text, "•" | "&" | ",") {
            continue;
        }
        match browse_id(run) {
            Some(id) if id.starts_with("MPRE") => subtitle.album = Some(text.to_owned()),
            Some(id) if id.starts_with("UC") => subtitle.artists.push(clean_artist(text)),
            _ => {
                if let Some(duration) = parse_duration(text) {
                    subtitle.duration_ms = duration;
                } else if is_year(text) {
                    subtitle.year = Some(text.to_owned());
                } else {
                    subtitle.plain.push(text.to_owned());
                }
            }
        }
    }
    subtitle
}

fn make_track(
    id: &str,
    title: &str,
    subtitle: &Subtitle,
    artwork: Option<String>,
) -> Option<ProviderTrack> {
    let title = title.trim();
    if !valid_id(id) || title.is_empty() {
        return None;
    }
    Some(ProviderTrack {
        provider: ProviderId::YtMusic,
        id: id.to_owned(),
        title: title.to_owned(),
        artist: subtitle.artist(),
        album: subtitle.album.clone(),
        duration_ms: subtitle.duration_ms,
        artwork_url: artwork.or_else(|| Some(format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg"))),
        stream_url: None,
        external_url: Some(format!("https://music.youtube.com/watch?v={id}")),
        license: None,
    })
}

/// A `musicResponsiveListItemRenderer` that plays a video.
fn track_from_list_item(item: &Value) -> Option<ProviderTrack> {
    let id = item
        .pointer("/playlistItemData/videoId")
        .and_then(Value::as_str)
        .or_else(|| {
            item.pointer(
                "/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId",
            )
            .and_then(Value::as_str)
        })?;
    let title = column_runs(item, 0).first().map(|run| run_text(run))?;
    let subtitle = parse_subtitle(&column_runs(item, 1));
    let artwork =
        best_thumbnail(item.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails"));
    make_track(id, title, &subtitle, artwork)
}

/// A `musicTwoRowItemRenderer` (home carousel card) that plays a video.
fn track_from_two_row(item: &Value) -> Option<ProviderTrack> {
    let id = item
        .pointer("/navigationEndpoint/watchEndpoint/videoId")
        .and_then(Value::as_str)?;
    let title = item.pointer("/title/runs/0/text").and_then(Value::as_str)?;
    let subtitle = parse_subtitle(&runs(item.get("subtitle")));
    let artwork = best_thumbnail(
        item.pointer("/thumbnailRenderer/musicThumbnailRenderer/thumbnail/thumbnails"),
    );
    make_track(id, title, &subtitle, artwork)
}

/// Songs from a search response filtered to "Songs".
pub fn parse_song_search(root: &Value) -> Vec<ProviderTrack> {
    let mut items = Vec::new();
    find_all(root, "musicResponsiveListItemRenderer", &mut items);
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(track_from_list_item)
        .filter(|track| seen.insert(track.id.clone()))
        .collect()
}

/// True when an artist appears in a song's credited artist list.
pub fn artist_credit_matches(credits: &str, artist: &str) -> bool {
    fn normalized(value: &str) -> String {
        clean_artist(value)
            .chars()
            .filter(|character| !character.is_whitespace())
            .flat_map(char::to_lowercase)
            .collect()
    }

    let target = normalized(artist);
    !target.is_empty()
        && credits
            .split(',')
            .any(|credit| normalized(credit) == target)
}

/// Songs found on an artist page, restricted to tracks credited to that artist.
/// Some artist pages expose songs as responsive list items and others as cards.
pub fn parse_artist_tracks(root: &Value, artist: &str) -> Vec<ProviderTrack> {
    let mut tracks = parse_song_search(root);
    let mut cards = Vec::new();
    find_all(root, "musicTwoRowItemRenderer", &mut cards);
    tracks.extend(cards.into_iter().filter_map(track_from_two_row));

    let mut seen = HashSet::new();
    tracks
        .into_iter()
        .filter(|track| artist_credit_matches(&track.artist, artist))
        .filter(|track| seen.insert(track.id.clone()))
        .collect()
}

/// Artists from a search response filtered to "Artists".
pub fn parse_artist_search(root: &Value) -> Vec<ProviderArtist> {
    let mut items = Vec::new();
    find_all(root, "musicResponsiveListItemRenderer", &mut items);
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(|item| {
            let id = item
                .pointer("/navigationEndpoint/browseEndpoint/browseId")
                .and_then(Value::as_str)
                .filter(|id| id.starts_with("UC"))?;
            let name = column_runs(item, 0)
                .first()
                .map(|run| run_text(run).trim().to_owned())
                .filter(|name| !name.is_empty())?;
            Some(ProviderArtist {
                provider: ProviderId::YtMusic,
                id: id.to_owned(),
                name: clean_artist(&name),
                image_url: best_thumbnail(
                    item.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails"),
                ),
            })
        })
        .filter(|artist| seen.insert(artist.id.clone()))
        .collect()
}

/// Albums, singles and EPs from a search response filtered to "Albums".
pub fn parse_album_search(root: &Value) -> Vec<ProviderAlbum> {
    let mut items = Vec::new();
    find_all(root, "musicResponsiveListItemRenderer", &mut items);
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(|item| {
            let id = item
                .pointer("/navigationEndpoint/browseEndpoint/browseId")
                .and_then(Value::as_str)
                .filter(|id| id.starts_with("MPRE"))?;
            let title = column_runs(item, 0)
                .first()
                .map(|run| run_text(run).trim().to_owned())
                .filter(|title| !title.is_empty())?;
            let subtitle = parse_subtitle(&column_runs(item, 1));
            Some(ProviderAlbum {
                provider: ProviderId::YtMusic,
                id: id.to_owned(),
                title,
                artist: subtitle.artist(),
                artwork_url: best_thumbnail(
                    item.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails"),
                ),
                release_date: subtitle.year.clone(),
            })
        })
        .filter(|album| seen.insert(album.id.clone()))
        .collect()
}

fn slug(title: &str) -> String {
    let mut out = String::new();
    for character in title.chars() {
        if character.is_alphanumeric() {
            out.extend(character.to_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_owned()
}

/// Home-page carousels. Only shelves with at least two playable songs are
/// kept; pure album, playlist and artist cards cannot be played from here.
pub fn parse_shelves(root: &Value) -> Vec<ProviderShelf> {
    let mut carousels = Vec::new();
    find_all(root, "musicCarouselShelfRenderer", &mut carousels);
    let mut keys = HashSet::new();
    let mut shelves = Vec::new();
    for carousel in carousels {
        let header = "/header/musicCarouselShelfBasicHeaderRenderer";
        let Some(title) = carousel
            .pointer(&format!("{header}/title/runs/0/text"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|title| !title.is_empty())
        else {
            continue;
        };
        let subtitle = carousel
            .pointer(&format!("{header}/strapline/runs/0/text"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned);
        let mut seen = HashSet::new();
        let mut tracks = Vec::new();
        for entry in carousel
            .get("contents")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let track = entry
                .get("musicResponsiveListItemRenderer")
                .and_then(track_from_list_item)
                .or_else(|| {
                    entry
                        .get("musicTwoRowItemRenderer")
                        .and_then(track_from_two_row)
                });
            if let Some(track) = track {
                if seen.insert(track.id.clone()) {
                    tracks.push(track);
                }
            }
        }
        if tracks.len() < 2 {
            continue;
        }
        let base = slug(title);
        let mut key = format!("yt-{base}");
        let mut counter = 2;
        while !keys.insert(key.clone()) {
            key = format!("yt-{base}-{counter}");
            counter += 1;
        }
        shelves.push(ProviderShelf {
            key,
            title: title.to_owned(),
            subtitle,
            tracks,
        });
    }
    shelves
}

/// Songs from a `next` ("radio") response, without the seed track itself.
pub fn parse_radio(root: &Value, seed: &str) -> Vec<ProviderTrack> {
    let mut items = Vec::new();
    find_all(root, "playlistPanelVideoRenderer", &mut items);
    let mut seen = HashSet::new();
    seen.insert(seed.to_owned());
    items
        .into_iter()
        .filter_map(|item| {
            let id = item.get("videoId").and_then(Value::as_str)?;
            let title = item.pointer("/title/runs/0/text").and_then(Value::as_str)?;
            let mut subtitle = parse_subtitle(&runs(item.get("longBylineText")));
            if subtitle.duration_ms == 0 {
                subtitle.duration_ms = item
                    .pointer("/lengthText/runs/0/text")
                    .or_else(|| item.pointer("/lengthText/simpleText"))
                    .and_then(Value::as_str)
                    .and_then(parse_duration)
                    .unwrap_or(0);
            }
            let artwork = best_thumbnail(item.pointer("/thumbnail/thumbnails"));
            make_track(id, title, &subtitle, artwork)
        })
        .filter(|track| seen.insert(track.id.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn run(text: &str) -> Value {
        json!({ "text": text })
    }
    fn linked(text: &str, browse: &str) -> Value {
        json!({ "text": text, "navigationEndpoint": { "browseEndpoint": { "browseId": browse } } })
    }
    fn column(runs: Vec<Value>) -> Value {
        json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": runs } } })
    }
    fn thumb(url: &str) -> Value {
        json!({ "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [
            { "url": "https://lh3.googleusercontent.com/small=w60-h60", "width": 60 },
            { "url": url, "width": 226 }
        ] } } })
    }

    fn song_item(id: &str, title: &str) -> Value {
        song_item_with_artist_and_album(id, title, "Radiohead", "OK Computer")
    }

    fn song_item_with_artist(id: &str, title: &str, artist: &str) -> Value {
        song_item_with_artist_and_album(id, title, artist, "Album")
    }

    fn song_item_with_artist_and_album(id: &str, title: &str, artist: &str, album: &str) -> Value {
        json!({ "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": id },
            "thumbnail": thumb("https://lh3.googleusercontent.com/abc=w226-h226-l90-rj"),
            "flexColumns": [
                column(vec![run(title)]),
                column(vec![
                    linked(artist, "UCr_iyUANPl9xg9m8vMfLiXg"),
                    run(" • "),
                    linked(album, "MPREb_abc"),
                    run(" • "),
                    run("4:50"),
                ]),
            ]
        } })
    }

    #[test]
    fn durations_parse_and_garbage_does_not() {
        assert_eq!(parse_duration("3:45"), Some(225_000));
        assert_eq!(parse_duration("1:02:03"), Some(3_723_000));
        assert_eq!(parse_duration("1.2M views"), None);
        assert_eq!(parse_duration("45"), None);
        assert_eq!(parse_duration("a:b"), None);
    }

    #[test]
    fn ids_are_validated() {
        assert!(valid_id("dQw4w9WgXcQ"));
        assert!(!valid_id("short"));
        assert!(!valid_id("dQw4w9WgXc!"));
    }

    #[test]
    fn artwork_is_upgraded_and_http_is_rejected() {
        assert_eq!(
            normalize_artwork("https://lh3.googleusercontent.com/abc=w60-h60-l90-rj").as_deref(),
            Some("https://lh3.googleusercontent.com/abc=w544-h544-l90-rj")
        );
        assert_eq!(
            normalize_artwork("//yt3.ggpht.com/x=w120-h120").as_deref(),
            Some("https://yt3.ggpht.com/x=w544-h544-l90-rj")
        );
        assert_eq!(
            normalize_artwork("https://i.ytimg.com/vi/x/mqdefault.jpg").as_deref(),
            Some("https://i.ytimg.com/vi/x/mqdefault.jpg")
        );
        assert_eq!(normalize_artwork("http://evil.example/a.jpg"), None);
    }

    #[test]
    fn song_search_reads_artist_album_and_duration() {
        let root = json!({ "contents": [ song_item("dQw4w9WgXcQ", "Paranoid Android"),
                                         song_item("dQw4w9WgXcQ", "Duplicate"),
                                         song_item("bad", "Dropped") ] });
        let tracks = parse_song_search(&root);
        assert_eq!(tracks.len(), 1);
        let track = &tracks[0];
        assert_eq!(track.title, "Paranoid Android");
        assert_eq!(track.artist, "Radiohead");
        assert_eq!(track.album.as_deref(), Some("OK Computer"));
        assert_eq!(track.duration_ms, 290_000);
        assert_eq!(
            track.artwork_url.as_deref(),
            Some("https://lh3.googleusercontent.com/abc=w544-h544-l90-rj")
        );
        assert_eq!(track.provider, ProviderId::YtMusic);
    }

    #[test]
    fn type_labels_are_not_mistaken_for_artists() {
        let item = json!({ "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": "dQw4w9WgXcQ" },
            "flexColumns": [ column(vec![run("Title")]),
                             column(vec![run("Song"), run(" • "), run("Some Band - Topic"), run(" • "), run("3:00")]) ]
        } });
        let tracks = parse_song_search(&json!([item]));
        assert_eq!(tracks[0].artist, "Some Band");
    }

    #[test]
    fn artist_tracks_excludes_radio_results_from_other_artists() {
        let root = json!({ "contents": [
            song_item_with_artist("aaaaaaaaaaa", "Good Luck, Babe!", "Chappell Roan"),
            song_item_with_artist("bbbbbbbbbbb", "Pink Pony Club", "Chappell Roan"),
            song_item_with_artist("ccccccccccc", "Vaar Jaavan", "Shashwat Sachdev"),
        ] });

        let tracks = parse_artist_tracks(&root, "chappell roan");
        assert_eq!(tracks.len(), 2);
        assert!(tracks
            .iter()
            .all(|track| artist_credit_matches(&track.artist, "Chappell Roan")));
        assert_eq!(tracks[0].title, "Good Luck, Babe!");
    }

    #[test]
    fn artist_credit_matching_handles_collaborations_without_partial_matches() {
        assert!(artist_credit_matches(
            "Chappell Roan, Dan Nigro",
            "Chappell Roan"
        ));
        assert!(!artist_credit_matches("Chappell Roan", "Chappell"));
        assert!(!artist_credit_matches("Another Artist", "Chappell Roan"));
    }

    #[test]
    fn artist_search_keeps_only_channel_ids() {
        let artist = json!({ "musicResponsiveListItemRenderer": {
            "navigationEndpoint": { "browseEndpoint": { "browseId": "UCabc" } },
            "thumbnail": thumb("https://lh3.googleusercontent.com/pic=w226-h226"),
            "flexColumns": [ column(vec![run("Mitski")]), column(vec![run("Artist"), run(" • "), run("2M subscribers")]) ]
        } });
        let album = json!({ "musicResponsiveListItemRenderer": {
            "navigationEndpoint": { "browseEndpoint": { "browseId": "MPREb_x" } },
            "flexColumns": [ column(vec![run("Laurel Hell")]), column(vec![run("Album")]) ]
        } });
        let artists = parse_artist_search(&json!([artist, album]));
        assert_eq!(artists.len(), 1);
        assert_eq!(artists[0].name, "Mitski");
        assert_eq!(artists[0].id, "UCabc");
        assert!(artists[0].image_url.as_deref().unwrap().contains("w544"));
    }

    #[test]
    fn album_search_reads_title_artist_and_year() {
        let album = json!({ "musicResponsiveListItemRenderer": {
            "navigationEndpoint": { "browseEndpoint": { "browseId": "MPREb_abc" } },
            "flexColumns": [ column(vec![run("Laurel Hell")]),
                             column(vec![run("Album"), run(" • "), linked("Mitski", "UCabc"), run(" • "), run("2022")]) ]
        } });
        let albums = parse_album_search(&json!([album]));
        assert_eq!(albums.len(), 1);
        assert_eq!(albums[0].title, "Laurel Hell");
        assert_eq!(albums[0].artist, "Mitski");
        assert_eq!(albums[0].release_date.as_deref(), Some("2022"));
    }

    #[test]
    fn home_shelves_keep_playable_rows_and_unique_keys() {
        let card = |id: &str, title: &str| {
            json!({ "musicTwoRowItemRenderer": {
                "title": { "runs": [ { "text": title } ] },
                "subtitle": { "runs": [ linked("Artist X", "UCx"), run(" • "), run("1M plays") ] },
                "navigationEndpoint": { "watchEndpoint": { "videoId": id } },
                "thumbnailRenderer": thumb("https://lh3.googleusercontent.com/t=w226-h226")
            } })
        };
        let playlist_card = json!({ "musicTwoRowItemRenderer": {
            "title": { "runs": [ { "text": "A playlist" } ] },
            "navigationEndpoint": { "browseEndpoint": { "browseId": "VLPL123" } }
        } });
        let shelf = |title: &str, contents: Vec<Value>| {
            json!({ "musicCarouselShelfRenderer": {
                "header": { "musicCarouselShelfBasicHeaderRenderer": { "title": { "runs": [ { "text": title } ] } } },
                "contents": contents
            } })
        };
        let root = json!({ "contents": [
            shelf("Quick picks", vec![card("aaaaaaaaaaa", "One"), card("bbbbbbbbbbb", "Two"), playlist_card.clone()]),
            shelf("Quick picks", vec![card("ccccccccccc", "Three"), card("ddddddddddd", "Four")]),
            shelf("Only playlists", vec![playlist_card]),
        ] });
        let shelves = parse_shelves(&root);
        assert_eq!(shelves.len(), 2);
        assert_eq!(shelves[0].key, "yt-quick-picks");
        assert_eq!(shelves[1].key, "yt-quick-picks-2");
        assert_eq!(shelves[0].tracks.len(), 2);
        assert_eq!(shelves[0].tracks[0].artist, "Artist X");
    }

    #[test]
    fn radio_skips_the_seed_and_reads_the_byline() {
        let panel = |id: &str, title: &str| {
            json!({ "playlistPanelVideoRenderer": {
                "videoId": id,
                "title": { "runs": [ { "text": title } ] },
                "longBylineText": { "runs": [ linked("Band", "UCband"), run(" • "), linked("Record", "MPREb_r"), run(" • "), run("2024") ] },
                "lengthText": { "runs": [ { "text": "2:30" } ] },
                "thumbnail": { "thumbnails": [ { "url": "https://i.ytimg.com/vi/x/sddefault.jpg" } ] }
            } })
        };
        let root = json!({ "contents": { "tabs": [ panel("seedseedsee", "Seed"),
            { "playlistPanelVideoWrapperRenderer": { "primaryRenderer": panel("aaaaaaaaaaa", "Next") } } ] } });
        let tracks = parse_radio(&root, "seedseedsee");
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].title, "Next");
        assert_eq!(tracks[0].duration_ms, 150_000);
        assert_eq!(tracks[0].album.as_deref(), Some("Record"));
    }
}
