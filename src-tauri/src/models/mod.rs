//! Platform-independent data models shared across the IPC boundary.
//!
//! These types are the contract with the frontend (`src/types/models.ts`).
//! Provider-specific payloads must never leak into this module.

pub mod app;
pub mod player;
