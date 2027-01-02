//! Typed event emitters.
//!
//! The frontend contract lives in `src/services/events.ts`. Emitting through
//! these helpers keeps event names and payload shapes in one place.

use tauri::{AppHandle, Emitter, Manager};

use crate::models::player::{PlayerSnapshot, TrackSummary};
use crate::state::AppState;
use crate::util::error::AppError;

pub const PLAYER_STATE: &str = "player:state";
pub const PLAYER_POSITION: &str = "player:position";
pub const PLAYER_ERROR: &str = "player:error";
/// Emitted once when a non-repeating queue reaches its natural end.
pub const PLAYER_QUEUE_ENDED: &str = "player:queue-ended";
pub const PROVIDER_SPOTIFY_AUTH: &str = "provider:spotify-auth";
pub const PROVIDER_SPOTIFY_PLAYBACK_AUTH: &str = "provider:spotify-playback-auth";
/// Progress for a provider download: `{ id, state, percent, message }`.
pub const PROVIDER_DOWNLOAD: &str = "provider:download";
/// Emitted when a recommendation refresh finishes; carries the new shelves.
pub const RECOMMEND_UPDATED: &str = "recommend:updated";
/// Progress for a Spotify or file import.
pub const IMPORT_PROGRESS: &str = "import:progress";
/// Final report after an import finishes.
pub const IMPORT_DONE: &str = "import:done";

pub enum PlayerEvent {
    /// Boxed because a snapshot is much larger than the other variants and this
    /// enum crosses the engine/UI boundary on every state change.
    State(Box<PlayerSnapshot>),
    Position {
        position_ms: u64,
        duration_ms: u64,
    },
    QueueEnded {
        track: Option<TrackSummary>,
    },
    Error(AppError),
}

pub trait PlayerEventSink: Send + Sync {
    fn send(&self, event: PlayerEvent);
}

#[derive(Clone)]
pub struct TauriEventSink(pub AppHandle);

impl PlayerEventSink for TauriEventSink {
    fn send(&self, event: PlayerEvent) {
        match event {
            PlayerEvent::State(snapshot) => {
                let _ = player_state(&self.0, &snapshot);
                // Fan out to Discord Rich Presence and the OS media controls.
                self.0.state::<AppState>().publish_player(&snapshot);
            }
            PlayerEvent::Position {
                position_ms,
                duration_ms,
            } => {
                let _ = player_position(&self.0, position_ms, duration_ms);
            }
            PlayerEvent::QueueEnded { track } => {
                let _ = player_queue_ended(&self.0, track);
            }
            PlayerEvent::Error(error) => {
                let _ = self.0.emit(PLAYER_ERROR, &error);
            }
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionPayload {
    pub position_ms: u64,
    pub duration_ms: u64,
}

pub fn player_state(app: &AppHandle, snapshot: &PlayerSnapshot) -> tauri::Result<()> {
    app.emit(PLAYER_STATE, snapshot)
}

/// Throttled to 2 Hz by the engine; the UI interpolates between ticks.
pub fn player_position(app: &AppHandle, position_ms: u64, duration_ms: u64) -> tauri::Result<()> {
    app.emit(
        PLAYER_POSITION,
        PositionPayload {
            position_ms,
            duration_ms,
        },
    )
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEndedPayload {
    pub track: Option<TrackSummary>,
}

/// Lets the shell optionally append autoplay tracks. The engine itself never
/// decides what to play next beyond the queue it was given.
pub fn player_queue_ended(app: &AppHandle, track: Option<TrackSummary>) -> tauri::Result<()> {
    app.emit(PLAYER_QUEUE_ENDED, QueueEndedPayload { track })
}
