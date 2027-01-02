//! Queue traversal is independent of decoding and can therefore be tested exactly.

use std::collections::VecDeque;

use rand::prelude::IndexedRandom;
use rand::SeedableRng;

use crate::models::player::{RepeatMode, ShuffleStyle};

#[derive(Debug, Clone)]
pub struct QueueNavigator {
    len: usize,
    current: Option<usize>,
    shuffle: bool,
    repeat: RepeatMode,
    history: VecDeque<usize>,
    forward: Vec<usize>,
    played: Vec<usize>,
    rng: rand::rngs::SmallRng,
    style: ShuffleStyle,
    /// Per-entry artist and how many plays ago it was last heard (0 = latest).
    artists: Vec<String>,
    recency: Vec<Option<usize>>,
}

impl QueueNavigator {
    pub fn new(len: usize, current: Option<usize>, shuffle: bool, repeat: RepeatMode) -> Self {
        Self {
            len,
            current,
            shuffle,
            repeat,
            history: VecDeque::new(),
            forward: Vec::new(),
            played: Vec::new(),
            rng: rand::rngs::SmallRng::from_os_rng(),
            style: ShuffleStyle::Random,
            artists: Vec::new(),
            recency: Vec::new(),
        }
    }

    pub fn set_modes(&mut self, shuffle: bool, repeat: RepeatMode) {
        self.shuffle = shuffle;
        self.repeat = repeat;
    }

    pub fn set_style(&mut self, style: ShuffleStyle) {
        self.style = style;
    }

    /// Describes the queued entries; call again whenever the queue changes.
    pub fn set_hints(&mut self, artists: Vec<String>, recency: Vec<Option<usize>>) {
        self.artists = artists;
        self.recency = recency;
    }

    fn choose(&mut self, current: usize, mut candidates: Vec<usize>) -> Option<usize> {
        if self.style == ShuffleStyle::Balanced {
            if let Some(artist) = self.artists.get(current) {
                let others: Vec<usize> = candidates
                    .iter()
                    .copied()
                    .filter(|index| self.artists.get(*index) != Some(artist))
                    .collect();
                if !others.is_empty() {
                    candidates = others;
                }
            }
        }
        if self.style == ShuffleStyle::Fresh {
            let recency = &self.recency;
            let weighted = candidates.choose_weighted(&mut self.rng, |index| {
                // Never or long-ago played weighs 1; the latest play 1/100.
                match recency.get(*index).copied().flatten() {
                    Some(ago) => (ago.min(99) + 1) as f32 / 100.0,
                    None => 1.0,
                }
            });
            return weighted.ok().copied();
        }
        candidates.choose(&mut self.rng).copied()
    }

    pub fn current(&self) -> Option<usize> {
        self.current
    }

    pub fn set_queue(&mut self, len: usize, current: Option<usize>) {
        self.len = len;
        self.current = current.filter(|index| *index < len);
        self.history.clear();
        self.forward.clear();
        self.played.clear();
    }

    pub fn select(&mut self, index: usize, record_history: bool) {
        if record_history {
            self.remember_current();
        }
        self.forward.clear();
        self.current = (index < self.len).then_some(index);
    }

    /// Plan the next automatic track without mutating traversal state. Used to
    /// prebuffer before the audio boundary; the plan is committed only once the
    /// next track is actually consumed.
    pub fn plan_next(&self, automatic: bool) -> Option<usize> {
        let mut planned = self.clone();
        planned.next(automatic)
    }

    /// Commit a previously planned track after it became audible.
    pub fn commit_next(&mut self, index: usize) {
        if index >= self.len {
            return;
        }
        // Repeat-one plans the current index. `next` returns it without
        // recording history, so the commit must not either; otherwise a gapless
        // loop would corrupt what `previous` walks back through.
        if self.repeat != RepeatMode::One || self.current != Some(index) {
            self.remember_current();
        }
        self.forward.clear();
        self.current = Some(index);
    }

    pub fn next(&mut self, automatic: bool) -> Option<usize> {
        let current = self.current?;
        if self.len == 0 {
            return None;
        }
        if automatic && self.repeat == RepeatMode::One {
            return Some(current);
        }
        let next = if let Some(next) = self.forward.pop() {
            Some(next)
        } else if self.shuffle && self.len > 1 {
            let mut candidates: Vec<usize> = (0..self.len)
                .filter(|index| *index != current && !self.played.contains(index))
                .collect();
            if candidates.is_empty() {
                self.played.clear();
                candidates = (0..self.len).filter(|index| *index != current).collect();
            }
            self.choose(current, candidates)
        } else if current + 1 < self.len {
            Some(current + 1)
        } else if self.repeat == RepeatMode::All || !automatic {
            Some(0)
        } else {
            None
        };
        if let Some(next) = next {
            self.remember_current();
            self.current = Some(next);
        }
        next
    }

    pub fn previous(&mut self) -> Option<usize> {
        if self.len == 0 {
            return None;
        }
        let previous = self.history.pop_back().unwrap_or_else(|| {
            let current = self.current.unwrap_or(0);
            if current > 0 {
                current - 1
            } else {
                self.len - 1
            }
        });
        if let Some(current) = self.current {
            self.forward.push(current);
        }
        self.current = Some(previous);
        Some(previous)
    }

    fn remember_current(&mut self) {
        if let Some(current) = self.current {
            self.history.push_back(current);
            if self.history.len() > 256 {
                self.history.pop_front();
            }
            if !self.played.contains(&current) {
                self.played.push(current);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sequential_navigation_wraps_only_when_expected() {
        let mut queue = QueueNavigator::new(2, Some(1), false, RepeatMode::Off);
        assert_eq!(queue.next(true), None);
        assert_eq!(queue.next(false), Some(0));
        queue.set_modes(false, RepeatMode::All);
        queue.select(1, false);
        assert_eq!(queue.next(true), Some(0));
    }

    #[test]
    fn previous_uses_actual_shuffle_history() {
        let mut queue = QueueNavigator::new(4, Some(0), true, RepeatMode::All);
        let next = queue.next(false).expect("next");
        assert_ne!(next, 0);
        assert_eq!(queue.previous(), Some(0));
        assert_eq!(queue.next(false), Some(next));
    }

    #[test]
    fn repeat_one_restarts_on_automatic_completion_only() {
        let mut queue = QueueNavigator::new(3, Some(0), false, RepeatMode::One);
        assert_eq!(queue.next(true), Some(0));
        assert_eq!(queue.next(false), Some(1));
    }

    #[test]
    fn balanced_shuffle_avoids_the_same_artist_back_to_back() {
        for _ in 0..50 {
            let mut queue = QueueNavigator::new(4, Some(0), true, RepeatMode::Off);
            queue.set_style(ShuffleStyle::Balanced);
            queue.set_hints(
                ["a", "a", "b", "b"].map(String::from).to_vec(),
                vec![None; 4],
            );
            assert!(queue.next(true).expect("next") >= 2);
        }
    }

    #[test]
    fn fresh_shuffle_favours_unheard_tracks() {
        let mut fresh = 0;
        for _ in 0..300 {
            let mut queue = QueueNavigator::new(3, Some(0), true, RepeatMode::Off);
            queue.set_style(ShuffleStyle::Fresh);
            queue.set_hints(vec![String::new(); 3], vec![None, Some(0), None]);
            fresh += usize::from(queue.next(true) == Some(2));
        }
        assert!(fresh > 270, "{fresh}");
    }

    #[test]
    fn planning_does_not_mutate_traversal_state() {
        let mut queue = QueueNavigator::new(5, Some(3), true, RepeatMode::All);
        let planned = queue.plan_next(true).expect("plan");
        assert_ne!(planned, 3);
        assert_eq!(queue.current(), Some(3));
        queue.commit_next(planned);
        assert_eq!(queue.current(), Some(planned));
        // Committing must record the track we came from so `previous` works.
        assert_eq!(queue.previous(), Some(3));
    }

    #[test]
    fn committing_a_repeat_one_plan_keeps_history_unchanged() {
        let mut queue = QueueNavigator::new(3, Some(2), false, RepeatMode::One);
        assert_eq!(queue.plan_next(true), Some(2));
        queue.commit_next(2);
        assert_eq!(queue.current(), Some(2));
        // `next(true)` returns the same index without remembering it, so
        // `previous` must fall back to the preceding track instead of looping.
        assert_eq!(queue.previous(), Some(1));
    }
}
