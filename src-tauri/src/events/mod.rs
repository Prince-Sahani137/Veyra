//! Typed event emitters.
//!
//! The frontend contract lives in `src/services/events.ts`. Emitting through
//! these helpers keeps event names and payload shapes in one place.

use tauri::{AppHandle, Emitter};

use crate::models::player::PlayerSnapshot;

pub const PLAYER_STATE: &str = "player:state";
pub const PLAYER_POSITION: &str = "player:position";

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionPayload {
    pub position_ms: u64,
    pub duration_ms: u64,
}

/// Wired to the audio engine in Milestone 4.
#[allow(dead_code)]
pub fn player_state(app: &AppHandle, snapshot: &PlayerSnapshot) -> tauri::Result<()> {
    app.emit(PLAYER_STATE, snapshot)
}

/// Throttled to 2 Hz by the engine; the UI interpolates between ticks.
#[allow(dead_code)]
pub fn player_position(app: &AppHandle, position_ms: u64, duration_ms: u64) -> tauri::Result<()> {
    app.emit(
        PLAYER_POSITION,
        PositionPayload {
            position_ms,
            duration_ms,
        },
    )
}
