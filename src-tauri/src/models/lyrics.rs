//! Lyrics are plain data: a source, a sync flag and ordered lines. Timed lines
//! carry `time_ms`; plain lyrics leave it `null` and are rendered as text.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LyricWord {
    pub time_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: Option<u64>,
    pub text: String,
    /// Enhanced-LRC word timings (`<mm:ss.xx>`). Empty for ordinary lines.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<LyricWord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    pub source: LyricsSource,
    pub synced: bool,
    pub lines: Vec<LyricLine>,
}

impl Lyrics {
    pub fn none() -> Self {
        Self {
            source: LyricsSource::None,
            synced: false,
            lines: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LyricsSource {
    Local,
    Lrclib,
    None,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_lyrics_serialise_with_a_null_free_shape() {
        let json = serde_json::to_value(Lyrics::none()).expect("json");
        assert_eq!(json["source"], "none");
        assert_eq!(json["synced"], false);
        assert_eq!(json["lines"].as_array().map(Vec::len), Some(0));
    }
}
