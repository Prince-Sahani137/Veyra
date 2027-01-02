//! User-facing audio processing settings.
//!
//! The engine consumes these values through `audio::dsp`; the same shape is
//! serialised into the settings table, so it is part of the IPC contract.

use serde::{Deserialize, Serialize};

/// Graphic equalizer bands, in Hz. Ten bands is a compromise between the
/// 15-band audiophile layout and a UI that still fits a laptop.
pub const EQ_BAND_COUNT: usize = 10;
pub const EQ_FREQUENCIES: [u32; EQ_BAND_COUNT] =
    [31, 62, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000];
pub const EQ_MAX_DB: f32 = 12.0;
pub const EQ_MIN_DB: f32 = -12.0;
/// Longest track-to-track fade, in milliseconds.
pub const CROSSFADE_MAX_MS: u32 = 12_000;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NormalizationMode {
    #[default]
    Off,
    Track,
    Album,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioSettings {
    #[serde(default)]
    pub eq_enabled: bool,
    #[serde(default)]
    pub eq_preamp_db: f32,
    #[serde(default = "flat_bands")]
    pub eq_bands: [f32; EQ_BAND_COUNT],
    #[serde(default)]
    pub normalization: NormalizationMode,
    /// Fade-out at the end of a track and fade-in at the start of the next.
    /// Zero disables it and keeps sample-accurate gapless transitions.
    #[serde(default)]
    pub crossfade_ms: u32,
}

fn flat_bands() -> [f32; EQ_BAND_COUNT] {
    [0.0; EQ_BAND_COUNT]
}

impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            eq_enabled: false,
            eq_preamp_db: 0.0,
            eq_bands: flat_bands(),
            normalization: NormalizationMode::Off,
            crossfade_ms: 0,
        }
    }
}

impl AudioSettings {
    /// Clamps every value into a range the DSP chain can apply safely. Returns
    /// `false` when the caller supplied a non-finite number, so the command can
    /// reject it instead of silently writing NaN into the audio path.
    pub fn sanitize(&mut self) -> bool {
        if !self.eq_preamp_db.is_finite() || self.eq_bands.iter().any(|gain| !gain.is_finite()) {
            return false;
        }
        self.eq_preamp_db = self.eq_preamp_db.clamp(EQ_MIN_DB, EQ_MAX_DB);
        for gain in &mut self.eq_bands {
            *gain = gain.clamp(EQ_MIN_DB, EQ_MAX_DB);
        }
        self.crossfade_ms = self.crossfade_ms.min(CROSSFADE_MAX_MS);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_flat_and_off() {
        let settings = AudioSettings::default();
        assert!(!settings.eq_enabled);
        assert_eq!(settings.eq_bands, [0.0; EQ_BAND_COUNT]);
        assert_eq!(settings.normalization, NormalizationMode::Off);
    }

    #[test]
    fn sanitize_clamps_and_rejects_non_finite_values() {
        let mut settings = AudioSettings {
            eq_preamp_db: 40.0,
            eq_bands: [99.0; EQ_BAND_COUNT],
            ..AudioSettings::default()
        };
        assert!(settings.sanitize());
        assert_eq!(settings.crossfade_ms, 0);
        assert_eq!(settings.eq_preamp_db, EQ_MAX_DB);
        assert!(settings.eq_bands.iter().all(|gain| *gain == EQ_MAX_DB));

        let mut broken = AudioSettings {
            eq_bands: [f32::NAN; EQ_BAND_COUNT],
            ..AudioSettings::default()
        };
        assert!(!broken.sanitize());
    }

    #[test]
    fn crossfade_is_clamped_to_the_supported_window() {
        let mut settings = AudioSettings {
            crossfade_ms: 99_000,
            ..AudioSettings::default()
        };
        assert!(settings.sanitize());
        assert_eq!(settings.crossfade_ms, CROSSFADE_MAX_MS);
    }

    #[test]
    fn settings_round_trip_through_json() {
        let settings = AudioSettings {
            eq_enabled: true,
            eq_preamp_db: -2.5,
            eq_bands: [1.0, 2.0, 3.0, 4.0, 5.0, 4.0, 3.0, 2.0, 1.0, 0.0],
            normalization: NormalizationMode::Track,
            crossfade_ms: 4_000,
        };
        let json = serde_json::to_string(&settings).expect("serialize");
        let decoded: AudioSettings = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(decoded, settings);
        assert!(json.contains("\"normalization\":\"track\""));
    }

    #[test]
    fn missing_fields_fall_back_to_flat_defaults() {
        let decoded: AudioSettings =
            serde_json::from_str(r#"{"eqEnabled":true}"#).expect("deserialize");
        assert!(decoded.eq_enabled);
        assert_eq!(decoded.eq_bands, [0.0; EQ_BAND_COUNT]);
        assert_eq!(decoded.crossfade_ms, 0);
        assert_eq!(decoded.normalization, NormalizationMode::Off);
    }
}
