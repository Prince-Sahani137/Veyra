//! Process-wide application state, managed by Tauri and injected into commands.

use std::sync::RwLock;

use crate::config::paths::AppPaths;
use crate::models::player::PlayerSnapshot;

pub struct AppState {
    pub paths: AppPaths,
    pub player: PlayerHandle,
}

impl AppState {
    pub fn new(paths: AppPaths) -> Self {
        Self {
            paths,
            player: PlayerHandle::new(),
        }
    }
}

/// Owner of the authoritative playback snapshot.
///
/// Milestone 4 replaces the inner value with the audio engine handle; commands
/// and the UI keep reading through this same accessor, so no call site changes.
pub struct PlayerHandle {
    snapshot: RwLock<PlayerSnapshot>,
}

impl PlayerHandle {
    pub fn new() -> Self {
        Self {
            snapshot: RwLock::new(PlayerSnapshot::default()),
        }
    }

    pub fn snapshot(&self) -> PlayerSnapshot {
        self.snapshot
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// Used by the audio engine (Milestone 4) and by tests.
    #[allow(dead_code)]
    pub fn replace(&self, snapshot: PlayerSnapshot) {
        let mut guard = self
            .snapshot
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = snapshot;
    }
}

impl Default for PlayerHandle {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::player::PlaybackStatus;

    #[test]
    fn starts_idle() {
        let handle = PlayerHandle::new();
        assert_eq!(handle.snapshot().status, PlaybackStatus::Idle);
    }

    #[test]
    fn replace_is_visible_to_readers() {
        let handle = PlayerHandle::new();
        handle.replace(PlayerSnapshot {
            volume: 0.25,
            ..Default::default()
        });
        assert_eq!(handle.snapshot().volume, 0.25);
    }
}
