//! Offline DSP applied to decoded samples before they enter the ring buffer.
//!
//! Running here (the decoder thread) keeps the real-time CPAL callback free of
//! locks and allocations. Settings are read once per decoded chunk, and the
//! biquad coefficients are only rebuilt when a value actually changes.

use std::path::Path;

use lofty::file::TaggedFileExt;
use lofty::tag::{ItemKey, Tag};

use crate::models::audio::{AudioSettings, NormalizationMode, EQ_BAND_COUNT, EQ_FREQUENCIES};

use super::backend::MAX_CHANNELS;

/// Octave-wide peaking filters: ten bands cover roughly 31 Hz–16 kHz.
const BAND_Q: f32 = 1.4;
const MAX_GAIN: f32 = 16.0;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct BiquadState {
    z1: f32,
    z2: f32,
}

impl Biquad {
    /// RBJ peaking EQ, normalised by `a0`.
    fn peaking(frequency: f32, gain_db: f32, sample_rate: f32) -> Self {
        if sample_rate <= 0.0 || frequency <= 0.0 || frequency >= sample_rate / 2.0 {
            return Self::identity();
        }
        if gain_db.abs() < 1e-6 {
            return Self::identity();
        }
        let a = 10f32.powf(gain_db / 40.0);
        let w0 = 2.0 * std::f32::consts::PI * frequency / sample_rate;
        let cos = w0.cos();
        let alpha = w0.sin() / (2.0 * BAND_Q);
        let a0 = 1.0 + alpha / a;
        Self {
            b0: (1.0 + alpha * a) / a0,
            b1: (-2.0 * cos) / a0,
            b2: (1.0 - alpha * a) / a0,
            a1: (-2.0 * cos) / a0,
            a2: (1.0 - alpha / a) / a0,
        }
    }

    fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
        }
    }

    /// Direct Form II Transposed — one state pair per band and channel.
    fn process(&self, state: &mut BiquadState, input: f32) -> f32 {
        let output = self.b0 * input + state.z1;
        state.z1 = self.b1 * input - self.a1 * output + state.z2;
        state.z2 = self.b2 * input - self.a2 * output;
        output
    }
}

/// ReplayGain values read once when a local track opens.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ReplayGain {
    pub track: Option<f32>,
    pub album: Option<f32>,
}

impl ReplayGain {
    pub fn gain_for(&self, mode: NormalizationMode) -> f32 {
        match mode {
            NormalizationMode::Off => 1.0,
            NormalizationMode::Track => self.track.unwrap_or(1.0),
            NormalizationMode::Album => self.album.or(self.track).unwrap_or(1.0),
        }
    }
}

/// Reads `REPLAYGAIN_*` tags from a local file. Remote streams have no tags and
/// simply return the default (unity) values.
pub fn replaygain_for(path: &Path) -> ReplayGain {
    let Ok(tagged) = lofty::read_from_path(path) else {
        return ReplayGain::default();
    };
    let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) else {
        return ReplayGain::default();
    };
    ReplayGain {
        track: gain_from_tag(
            tag,
            ItemKey::ReplayGainTrackGain,
            ItemKey::ReplayGainTrackPeak,
        ),
        album: gain_from_tag(
            tag,
            ItemKey::ReplayGainAlbumGain,
            ItemKey::ReplayGainAlbumPeak,
        ),
    }
}

fn gain_from_tag(tag: &Tag, gain_key: ItemKey, peak_key: ItemKey) -> Option<f32> {
    let gain_db = parse_db(tag.get_string(gain_key)?)?;
    let peak = tag
        .get_string(peak_key)
        .and_then(parse_peak)
        .filter(|peak| *peak > 0.0);
    let mut gain = 10f32.powf(gain_db / 20.0).clamp(0.0, MAX_GAIN);
    if let Some(peak) = peak {
        // Never push a peak above full scale.
        gain = gain.min(1.0 / peak);
    }
    Some(gain)
}

/// Accepts `-7.23 dB`, `−7.23 dB`, `+2.0` and similar tag spellings.
pub fn parse_db(raw: &str) -> Option<f32> {
    let cleaned = raw
        .trim()
        .replace(['−', '–'], "-")
        .trim_end_matches(|character: char| {
            character.is_ascii_alphabetic() || character.is_whitespace()
        })
        .trim()
        .to_owned();
    let value = cleaned.parse::<f32>().ok()?;
    value.is_finite().then_some(value.clamp(-60.0, 24.0))
}

pub fn parse_peak(raw: &str) -> Option<f32> {
    let value = raw.trim().parse::<f32>().ok()?;
    value.is_finite().then_some(value)
}

/// Per-stream DSP state. A new chain is created for every decoder stream so a
/// seek or track change never leaks filter history into the next song.
pub struct DspChain {
    sample_rate: f32,
    filters: [Biquad; EQ_BAND_COUNT],
    states: [[BiquadState; MAX_CHANNELS]; EQ_BAND_COUNT],
    replaygain: ReplayGain,
    last: AudioSettings,
    preamp: f32,
}

impl DspChain {
    pub fn new(sample_rate: u32, _channels: u16, replaygain: ReplayGain) -> Self {
        let mut chain = Self {
            sample_rate: sample_rate as f32,
            filters: [Biquad::identity(); EQ_BAND_COUNT],
            states: [[BiquadState::default(); MAX_CHANNELS]; EQ_BAND_COUNT],
            replaygain,
            // A settings value that can never be current forces the first
            // `process` call to build coefficients.
            last: AudioSettings {
                eq_enabled: true,
                eq_preamp_db: f32::NAN,
                eq_bands: [f32::NAN; EQ_BAND_COUNT],
                normalization: NormalizationMode::Off,
                crossfade_ms: 0,
            },
            preamp: 1.0,
        };
        chain.rebuild(&AudioSettings::default());
        chain
    }

    fn rebuild(&mut self, settings: &AudioSettings) {
        self.last = *settings;
        self.preamp = if settings.eq_enabled {
            10f32.powf(settings.eq_preamp_db / 20.0)
        } else {
            1.0
        };
        for (index, frequency) in EQ_FREQUENCIES.iter().enumerate() {
            self.filters[index] = Biquad::peaking(
                *frequency as f32,
                settings.eq_bands[index],
                self.sample_rate,
            );
        }
    }

    /// Processes interleaved samples in place. `settings` is the current
    /// snapshot; coefficients update only when it differs from the last chunk.
    pub fn process(&mut self, samples: &mut [f32], channels: usize, settings: &AudioSettings) {
        if *settings != self.last {
            self.rebuild(settings);
        }
        let channels = channels.clamp(1, MAX_CHANNELS);
        let gain = self.replaygain.gain_for(settings.normalization) * self.preamp;
        let bypass = !settings.eq_enabled && (gain - 1.0).abs() < 1e-6;
        if bypass {
            return;
        }
        for (index, sample) in samples.iter_mut().enumerate() {
            let channel = index % channels;
            let mut value = *sample * gain;
            if settings.eq_enabled {
                for band in 0..EQ_BAND_COUNT {
                    value = self.filters[band].process(&mut self.states[band][channel], value);
                }
            }
            *sample = value.clamp(-1.0, 1.0);
        }
    }
}

/// Live spectrum visualiser bands, log-spaced from 30 Hz upward.
pub const SPECTRUM_BANDS: usize = 16;
const SPECTRUM_WINDOW: usize = 1024;

/// Fixed-size radix-2 FFT, in place. `re` and `im` must have equal power-of-two
/// length; the visualiser always uses `SPECTRUM_WINDOW`.
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2usize;
    while len <= n {
        let angle = -2.0 * std::f32::consts::PI / len as f32;
        let (w_re, w_im) = (angle.cos(), angle.sin());
        let mut start = 0usize;
        while start < n {
            let (mut cur_re, mut cur_im) = (1.0f32, 0.0f32);
            for k in 0..len / 2 {
                let i = start + k;
                let j = i + len / 2;
                let t_re = cur_re * re[j] - cur_im * im[j];
                let t_im = cur_re * im[j] + cur_im * re[j];
                re[j] = re[i] - t_re;
                im[j] = im[i] - t_im;
                re[i] += t_re;
                im[i] += t_im;
                let next_re = cur_re * w_re - cur_im * w_im;
                cur_im = cur_re * w_im + cur_im * w_re;
                cur_re = next_re;
            }
            start += len;
        }
        len <<= 1;
    }
}

/// Converts decoded chunks into smoothed 0..1 band levels for the UI. This
/// runs on the decoder thread, never in the real-time output callback.
#[derive(Default)]
pub struct SpectrumSmoother {
    levels: [f32; SPECTRUM_BANDS],
}

impl SpectrumSmoother {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn analyze(
        &mut self,
        samples: &[f32],
        channels: usize,
        sample_rate: u32,
    ) -> [f32; SPECTRUM_BANDS] {
        let channels = channels.max(1);
        let frames = samples.len() / channels;
        if frames == 0 || sample_rate == 0 {
            return self.levels;
        }
        let take = frames.min(SPECTRUM_WINDOW);
        let offset_frames = frames - take;
        let mut re = [0.0f32; SPECTRUM_WINDOW];
        let mut im = [0.0f32; SPECTRUM_WINDOW];
        let n = SPECTRUM_WINDOW as f32;
        for frame in 0..take {
            let mut mono = 0.0f32;
            for channel in 0..channels {
                mono += samples[(offset_frames + frame) * channels + channel];
            }
            mono /= channels as f32;
            // Hann window, with the newest samples near the end of the window.
            let window = 0.5
                - 0.5
                    * (2.0 * std::f32::consts::PI * frame as f32 / (take.max(2) - 1) as f32).cos();
            let index = SPECTRUM_WINDOW - take + frame;
            re[index] = mono * window;
        }
        fft(&mut re, &mut im);

        let nyquist = sample_rate as f32 / 2.0;
        let high = 16_000f32.min(nyquist * 0.95).max(60.0);
        let low = 30f32;
        let ratio = high / low;
        for (band, level) in self.levels.iter_mut().enumerate() {
            let f0 = low * ratio.powf(band as f32 / SPECTRUM_BANDS as f32);
            let f1 = low * ratio.powf((band + 1) as f32 / SPECTRUM_BANDS as f32);
            let bin0 = ((f0 * n / sample_rate as f32).floor() as usize).max(1);
            let bin1 = ((f1 * n / sample_rate as f32).ceil() as usize)
                .min(SPECTRUM_WINDOW / 2)
                .max(bin0 + 1);
            let mut power = 0.0f32;
            let mut count = 0usize;
            for bin in bin0..bin1.min(SPECTRUM_WINDOW / 2 + 1) {
                let magnitude = (re[bin] * re[bin] + im[bin] * im[bin]).sqrt() / n;
                power += magnitude;
                count += 1;
            }
            let amplitude = if count > 0 {
                // Hann's coherent gain is 0.5; rescale so a full sine reads near 1.
                (power / count as f32) * 4.0
            } else {
                0.0
            };
            let db = 20.0 * amplitude.max(1e-5).log10();
            let target = ((db + 60.0) / 60.0).clamp(0.0, 1.0);
            let previous = *level;
            *level = if target > previous {
                previous + (target - previous) * 0.55
            } else {
                previous * 0.82 + target * 0.18
            };
        }
        self.levels
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(frequency: f32, rate: f32, frames: usize) -> Vec<f32> {
        (0..frames)
            .map(|index| (2.0 * std::f32::consts::PI * frequency * index as f32 / rate).sin() * 0.5)
            .collect()
    }

    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn flat_settings_leave_samples_essentially_unchanged() {
        let settings = AudioSettings {
            eq_enabled: true,
            ..AudioSettings::default()
        };
        let original = sine(440.0, 48_000.0, 4_800);
        let mut processed = original.clone();
        let mut chain = DspChain::new(48_000, 1, ReplayGain::default());
        chain.process(&mut processed, 1, &settings);
        let error = original
            .iter()
            .zip(&processed)
            .map(|(left, right)| (left - right).abs())
            .fold(0.0, f32::max);
        assert!(error < 1e-4, "flat EQ error was {error}");
    }

    #[test]
    fn centre_band_boost_roughly_doubles_a_sine() {
        let mut settings = AudioSettings {
            eq_enabled: true,
            ..AudioSettings::default()
        };
        settings.eq_bands[5] = 6.0; // 1 kHz
        let original = sine(1_000.0, 48_000.0, 48_000);
        let mut processed = original.clone();
        let mut chain = DspChain::new(48_000, 1, ReplayGain::default());
        chain.process(&mut processed, 1, &settings);
        let ratio = rms(&processed) / rms(&original);
        assert!(
            (1.7..2.3).contains(&ratio),
            "expected roughly 2x, got {ratio}"
        );
    }

    #[test]
    fn output_is_clamped_and_stereo_state_is_independent() {
        let mut settings = AudioSettings {
            eq_enabled: true,
            eq_preamp_db: 12.0,
            ..AudioSettings::default()
        };
        settings.eq_bands[5] = 12.0;
        let mut samples = vec![0.9, -0.9, 0.8, -0.8];
        let mut chain = DspChain::new(48_000, 2, ReplayGain::default());
        chain.process(&mut samples, 2, &settings);
        assert!(samples.iter().all(|sample| sample.abs() <= 1.0));
        assert!(samples.iter().any(|sample| sample.abs() > 0.9));
    }

    #[test]
    fn replaygain_mode_selects_the_right_gain() {
        let gain = ReplayGain {
            track: Some(0.5),
            album: Some(0.25),
        };
        assert_eq!(gain.gain_for(NormalizationMode::Off), 1.0);
        assert_eq!(gain.gain_for(NormalizationMode::Track), 0.5);
        assert_eq!(gain.gain_for(NormalizationMode::Album), 0.25);
        let track_only = ReplayGain {
            track: Some(0.5),
            album: None,
        };
        assert_eq!(track_only.gain_for(NormalizationMode::Album), 0.5);
    }

    #[test]
    fn replaygain_tag_strings_are_parsed_tolerantly() {
        assert_eq!(parse_db("-7.23 dB"), Some(-7.23));
        assert_eq!(parse_db("−7.23 dB"), Some(-7.23));
        assert_eq!(parse_db("+2.0"), Some(2.0));
        assert_eq!(parse_db(" 3 dB "), Some(3.0));
        assert_eq!(parse_db("not a number"), None);
        assert_eq!(parse_peak("0.987"), Some(0.987));
        assert_eq!(parse_peak("nan"), None);
    }

    #[test]
    fn peak_limits_a_boost_that_would_clip() {
        let gain = gain_from_peak(6.0, Some(0.9));
        // 6 dB is ~2x, but a 0.9 peak caps it at ~1.11x.
        assert!((gain - 1.0 / 0.9).abs() < 1e-5);
    }

    fn gain_from_peak(db: f32, peak: Option<f32>) -> f32 {
        let mut gain = 10f32.powf(db / 20.0);
        if let Some(peak) = peak {
            gain = gain.min(1.0 / peak);
        }
        gain
    }
    #[test]
    fn spectrum_emphasises_the_band_containing_a_tone() {
        let mut smoother = SpectrumSmoother::new();
        let samples = sine(1_000.0, 48_000.0, 1024);
        let mut levels = smoother.analyze(&samples, 1, 48_000);
        for _ in 0..8 {
            levels = smoother.analyze(&samples, 1, 48_000);
        }
        let loudest = levels
            .iter()
            .enumerate()
            .max_by(|left, right| left.1.partial_cmp(right.1).expect("finite"))
            .map(|(index, _)| index)
            .expect("bands");
        let centre = ((1_000f32.ln() - 30f32.ln()) / (16_000f32 / 30f32).ln()
            * SPECTRUM_BANDS as f32)
            .floor() as usize;
        assert!(
            loudest.abs_diff(centre) <= 1,
            "loudest {loudest}, expected near {centre}"
        );
        assert!(levels[loudest] > 0.6);

        let silence = vec![0.0f32; 1024];
        let mut quiet = [1.0f32; SPECTRUM_BANDS];
        for _ in 0..120 {
            quiet = smoother.analyze(&silence, 1, 48_000);
        }
        assert!(quiet.iter().all(|level| *level < 0.05));
    }
}
