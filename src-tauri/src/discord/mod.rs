//! Discord Rich Presence over the local IPC socket (desktop only).
//!
//! Discord must be running on the same machine. Android has no equivalent, so
//! this module is compiled only for Linux and Windows. Presence is opt-in
//! (`discord.enabled` setting, off by default) and needs a Discord application
//! ID in `app.config.json`. It is cleared when disabled or when Veyra exits.

mod client;
pub mod ipc;
pub mod presence;

pub use client::{Config, DiscordPresence, Status};
