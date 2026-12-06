//! Fair play counting.
//!
//! A play is counted only after the listener really heard a good part of the
//! song: half of it, capped at four minutes (the Last.fm rule), and never less
//! than 15 seconds. Time is measured from how far playback actually advanced,
//! so skipping ahead, seeking to the end or scrubbing back and forth adds
//! nothing, and a song counts once however long it plays.
//!
//! A play is also *reported* early (after 8 s) without being counted, so
//! "Recently played" shows what is on right now. The database merges the
//! reports of one session into a single history row.

use std::time::{SystemTime, UNIX_EPOCH};

use crate::models::player::TrackSummary;

/// Real listening time before a song appears in "Recently played".
pub const RECENT_AFTER_MS: u64 = 8_000;
/// Largest position step that still counts as normal playback; bigger jumps are seeks.
const MAX_STEP_MS: u64 = 3_000;
const MIN_COUNT_MS: u64 = 15_000;
const MAX_COUNT_MS: u64 = 240_000;
const UNKNOWN_DURATION_COUNT_MS: u64 = 30_000;

#[derive(Debug, Clone, PartialEq)]
pub struct PlayReport {
    /// Same for every report of one listen, so the database can update one row.
    pub session: String,
    pub track: TrackSummary,
    pub listened_ms: u64,
    pub counted: bool,
}

/// Listening time needed before a song of `duration_ms` counts as one play.
pub fn needed_ms(duration_ms: u64) -> u64 {
    if duration_ms == 0 {
        return UNKNOWN_DURATION_COUNT_MS;
    }
    (duration_ms / 2)
        .clamp(MIN_COUNT_MS, MAX_COUNT_MS)
        .min(duration_ms)
}

struct Session {
    key: String,
    track: TrackSummary,
    last_position_ms: u64,
    listened_ms: u64,
    reported: bool,
    counted: bool,
}

#[derive(Default)]
pub struct ListenTracker {
    session: Option<Session>,
    sequence: u64,
}

impl ListenTracker {
    pub fn active(&self) -> bool {
        self.session.is_some()
    }

    /// Begins measuring `track`, whose audio has just started at `position_ms`.
    pub fn start(&mut self, track: &TrackSummary, position_ms: u64) {
        self.sequence += 1;
        let epoch = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_millis());
        self.session = Some(Session {
            key: format!("{epoch}-{}", self.sequence),
            track: track.clone(),
            last_position_ms: position_ms,
            listened_ms: 0,
            reported: false,
            counted: false,
        });
    }

    /// Feed the current position. Returns a report when the song first becomes
    /// "recent" and when it first counts; `None` the rest of the time.
    pub fn advance(&mut self, position_ms: u64, playing: bool) -> Option<PlayReport> {
        let session = self.session.as_mut()?;
        if playing {
            let step = position_ms.saturating_sub(session.last_position_ms);
            if step > 0 && step <= MAX_STEP_MS {
                session.listened_ms += step;
            }
        }
        session.last_position_ms = position_ms;

        let needed = needed_ms(session.track.duration_ms);
        let becomes_counted = !session.counted && session.listened_ms >= needed;
        let becomes_recent =
            !session.reported && session.listened_ms >= RECENT_AFTER_MS.min(needed);
        if !becomes_counted && !becomes_recent {
            return None;
        }
        session.counted |= becomes_counted;
        session.reported = true;
        Some(report(session))
    }

    /// Ends the session. Returns a last report (with the final listening time)
    /// only if the song was already reported, so a skipped song leaves no trace.
    pub fn finish(&mut self) -> Option<PlayReport> {
        let session = self.session.take()?;
        session.reported.then(|| report(&session))
    }
}

fn report(session: &Session) -> PlayReport {
    PlayReport {
        session: session.key.clone(),
        track: session.track.clone(),
        listened_ms: session.listened_ms,
        counted: session.counted,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(duration_ms: u64) -> TrackSummary {
        TrackSummary {
            id: "t".into(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: None,
            artwork_url: None,
            duration_ms,
            provider: "local".into(),
            is_local: true,
            license_name: None,
            license_url: None,
            attribution: None,
        }
    }

    /// Plays `seconds` of audio in 250 ms steps from `from_ms`, collecting reports.
    fn play(tracker: &mut ListenTracker, from_ms: u64, seconds: u64) -> Vec<PlayReport> {
        (1..=seconds * 4)
            .filter_map(|step| tracker.advance(from_ms + step * 250, true))
            .collect()
    }

    #[test]
    fn threshold_is_half_capped_with_a_floor() {
        assert_eq!(needed_ms(200_000), 100_000);
        assert_eq!(needed_ms(900_000), 240_000);
        assert_eq!(needed_ms(20_000), 15_000);
        assert_eq!(needed_ms(10_000), 10_000);
        assert_eq!(needed_ms(0), 30_000);
    }

    #[test]
    fn a_skipped_song_leaves_no_trace() {
        let mut tracker = ListenTracker::default();
        tracker.start(&track(200_000), 0);
        assert!(play(&mut tracker, 0, 5).is_empty());
        assert!(tracker.finish().is_none());
    }

    #[test]
    fn recent_after_eight_seconds_then_counted_at_half() {
        let mut tracker = ListenTracker::default();
        tracker.start(&track(100_000), 0);
        let reports = play(&mut tracker, 0, 60);
        assert_eq!(reports.len(), 2);
        assert!(!reports[0].counted && reports[0].listened_ms >= RECENT_AFTER_MS);
        assert!(reports[1].counted && reports[1].listened_ms >= 50_000);
        assert_eq!(reports[0].session, reports[1].session);
        // Listening on after it counted never reports a second count.
        assert!(play(&mut tracker, 60_000, 30).is_empty());
        let last = tracker.finish().expect("final report");
        assert!(last.counted && last.listened_ms >= 89_000);
    }

    #[test]
    fn seeking_to_the_end_does_not_count() {
        let mut tracker = ListenTracker::default();
        tracker.start(&track(180_000), 0);
        assert!(play(&mut tracker, 0, 3).is_empty());
        // Jump to the last seconds, listen to the final 10 s.
        assert!(tracker.advance(170_000, true).is_none());
        let reports = play(&mut tracker, 170_000, 10);
        assert!(reports.iter().all(|report| !report.counted));
        assert!(!tracker.finish().is_some_and(|report| report.counted));
    }

    #[test]
    fn pausing_adds_no_time() {
        let mut tracker = ListenTracker::default();
        tracker.start(&track(100_000), 0);
        for _ in 0..1000 {
            assert!(tracker.advance(1_000, false).is_none());
        }
        assert!(tracker.finish().is_none());
    }
}
