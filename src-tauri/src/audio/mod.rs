//! Playback services. Only the CPAL backend touches an operating-system device.

pub mod backend;
pub mod decoder;
pub mod dsp;
pub mod engine;
pub mod listen;
pub mod queue;
pub mod source;
