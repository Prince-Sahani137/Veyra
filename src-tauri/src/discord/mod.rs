//! Discord Rich Presence over the local IPC transport (desktop only).
//!
//! Discord must be running on the same machine. Android uses a separate Kotlin
//! SDK path (see `ANDROID_DISCORD_RICH_PRESENCE.md`); this module is compiled
//! for Linux, Windows and macOS. Presence is opt-in (`discord.enabled` setting,
//! off by default) and needs a Discord application ID in `app.config.json`. It
//! is cleared when disabled or when Veyra exits.

mod client;
pub mod ipc;
pub mod presence;

pub use client::{Config, DiscordPresence, Status};
