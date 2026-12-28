//! File decoding and sample-rate conversion. Nothing here runs on the CPAL thread.

use std::fs::File;
use std::path::Path;
use std::sync::atomic::Ordering;

use rubato::{FftFixedIn, Resampler};
use symphonia::core::codecs::audio::{
    well_known::{CODEC_ID_AAC, CODEC_ID_OPUS},
    AudioDecoder, AudioDecoderOptions,
};
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::{MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::{Time, TimeBase, Timestamp};

use crate::util::error::AppError;

use super::source::Source;

#[derive(Debug, Clone)]
pub struct DecodedChunk {
    pub samples: Vec<f32>,
    pub frames: usize,
}

pub trait AudioDecoderWorker: Send {
    fn output_rate(&self) -> u32;
    fn channels(&self) -> u16;
    fn duration_ms(&self) -> u64;
    fn next_chunk(&mut self) -> Result<Option<DecodedChunk>, AppError>;
    fn seek(&mut self, position_ms: u64) -> Result<(), AppError>;
}

pub struct SymphoniaDecoder {
    reader: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track_id: u32,
    source_rate: u32,
    source_channels: u16,
    source_time_base: TimeBase,
    output_rate: u32,
    output_channels: u16,
    resampler: Option<FftFixedIn<f32>>,
    pending: Vec<f32>,
    duration_ms: u64,
    duration_known: bool,
    duration_source_frames: Option<u64>,
    seek_target_frame: Option<u64>,
    remaining_source_frames: Option<u64>,
    initial_delay_frames: u64,
    preroll_source_frames: Option<u64>,
    packet_timestamp_base: Option<Timestamp>,
    resampler_input: Vec<Vec<f32>>,
    source_frames_seen: u64,
    reader_eof: bool,
    remaining_output_frames: Option<u64>,
    resampled_frames: u64,
    output_frames_target: Option<u64>,
    resampler_delay: usize,
    resampler_latency_pending: usize,
    reached_eof: bool,
    resampler_draining: bool,
    source_label: String,
}

impl SymphoniaDecoder {
    pub fn open(
        path: &Path,
        output_rate: u32,
        output_channels: u16,
        seek_ms: u64,
    ) -> Result<Self, AppError> {
        let source = Source::local(path)?;
        Self::open_source(source, Some(path), output_rate, output_channels, seek_ms)
    }

    /// Opens a track whose bytes are not on disk (an HTTP stream). MP4 edit
    /// lists are only read for local files; remote containers rely on the
    /// timestamps Symphonia reports.
    pub fn open_remote(
        source: Source,
        output_rate: u32,
        output_channels: u16,
        seek_ms: u64,
    ) -> Result<Self, AppError> {
        Self::open_source(source, None, output_rate, output_channels, seek_ms)
    }

    fn open_source(
        source: Source,
        local_path: Option<&Path>,
        output_rate: u32,
        output_channels: u16,
        seek_ms: u64,
    ) -> Result<Self, AppError> {
        if output_rate == 0 || output_channels == 0 {
            return Err(AppError::invalid_input(
                "Audio output configuration is invalid",
            ));
        }

        let label = source.label().to_owned();
        let extension = source.hint().map(str::to_owned);
        let seekability = source.seekability();
        let media = MediaSourceStream::new(Box::new(source), MediaSourceStreamOptions::default());
        let mut hint = Hint::new();
        if let Some(extension) = extension.as_deref() {
            hint.with_extension(extension);
        }
        let reader = symphonia::default::get_probe()
            .probe(
                &hint,
                media,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|error| decode_error(&label, error))?;
        // Remote sources are non-seekable only while the container is probed;
        // seeking is restored before the player can seek or read packets.
        seekability.store(true, Ordering::Release);
        let track = reader
            .default_track(TrackType::Audio)
            .cloned()
            .ok_or_else(|| AppError::internal("No audio track was found in this file"))?;
        let params = track
            .codec_params
            .as_ref()
            .and_then(|params| params.audio())
            .cloned()
            .ok_or_else(|| AppError::internal("The selected track is not audio"))?;
        let source_rate = params
            .sample_rate
            .filter(|rate| *rate > 0)
            .ok_or_else(|| AppError::internal("The audio sample rate is unknown or invalid"))?;
        let channels = params
            .channels
            .as_ref()
            .filter(|channels| channels.count() > 0)
            .cloned()
            .ok_or_else(|| AppError::internal("The audio channel count is unknown"))?;
        let source_channels = u16::try_from(channels.count())
            .map_err(|_| AppError::internal("Too many audio channels"))?;

        let decoder = if params.codec == CODEC_ID_OPUS {
            let mut registry = CodecRegistry::new();
            symphonia::default::register_enabled_codecs(&mut registry);
            registry.register_audio_decoder::<symphonia_adapter_libopus::OpusDecoder>();
            registry.make_audio_decoder(&params, &AudioDecoderOptions::default())
        } else {
            symphonia::default::get_codecs()
                .make_audio_decoder(&params, &AudioDecoderOptions::default())
        }
        .map_err(|error| decode_error(&label, error))?;

        let source_time_base = track
            .time_base
            .or_else(|| TimeBase::try_from_recip(source_rate))
            .ok_or_else(|| AppError::internal("The audio time base is invalid"))?;
        let edit = if params.codec == CODEC_ID_AAC {
            local_path.map(read_aac_edit_list).transpose()?.flatten()
        } else {
            None
        };
        let duration_time = track
            .time_base
            .zip(track.duration)
            .and_then(|(base, duration)| base.calc_duration(duration));
        let duration_time = edit.map_or(duration_time, |edit| {
            let seconds = edit.segment_duration / u64::from(source_rate);
            let remainder = edit.segment_duration % u64::from(source_rate);
            Time::try_new(
                seconds.min(i64::MAX as u64) as i64,
                (u128::from(remainder) * 1_000_000_000 / u128::from(source_rate)) as u32,
            )
        });
        let duration_ms = duration_time
            .map(|time| {
                (time.as_nanos().max(0) as u128 / 1_000_000).min(u128::from(u64::MAX)) as u64
            })
            .or_else(|| {
                track
                    .num_frames
                    .map(|frames| frames.saturating_mul(1_000) / u64::from(source_rate))
            })
            .unwrap_or(0);
        let duration_known = duration_time.is_some() || track.num_frames.is_some();
        let duration_source_frames = edit
            .map_or(track.num_frames, |edit| Some(edit.segment_duration))
            .or_else(|| {
                duration_time.map(|time| {
                    ((time.as_nanos().max(0) as u128 * u128::from(source_rate)) / 1_000_000_000)
                        .min(u128::from(u64::MAX)) as u64
                })
            });
        let resampler = (source_rate != output_rate)
            .then(|| {
                FftFixedIn::new(
                    source_rate as usize,
                    output_rate as usize,
                    1_024,
                    1,
                    channels.count(),
                )
            })
            .transpose()
            .map_err(|error| {
                AppError::internal(format!("Could not configure audio resampling: {error}"))
            })?;

        let resampler_delay = resampler.as_ref().map_or(0, Resampler::output_delay);
        let mut this = Self {
            reader,
            decoder,
            track_id: track.id,
            source_rate,
            source_channels,
            source_time_base,
            output_rate,
            output_channels,
            resampler,
            pending: Vec::new(),
            duration_ms,
            duration_known,
            duration_source_frames,
            seek_target_frame: None,
            remaining_source_frames: None,
            initial_delay_frames: edit.map_or(0, |edit| edit.media_time),
            preroll_source_frames: None,
            packet_timestamp_base: None,
            resampler_input: Vec::new(),
            source_frames_seen: 0,
            reader_eof: false,
            remaining_output_frames: None,
            resampled_frames: 0,
            output_frames_target: None,
            resampler_delay,
            resampler_latency_pending: 0,
            reached_eof: false,
            resampler_draining: false,
            source_label: label,
        };
        this.reset_stream();
        if seek_ms > 0 {
            this.seek(seek_ms)?;
        }
        Ok(this)
    }

    fn reset_stream(&mut self) {
        self.pending.clear();
        self.resampler_input.clear();
        self.source_frames_seen = 0;
        self.seek_target_frame =
            (self.initial_delay_frames > 0).then_some(self.initial_delay_frames);
        self.packet_timestamp_base = None;
        self.preroll_source_frames = None;
        self.remaining_source_frames = self.duration_source_frames;
        self.reader_eof = false;
        self.output_frames_target = self
            .duration_source_frames
            .map(|frames| scale_frames(frames, self.source_rate, self.output_rate));
        self.remaining_output_frames = self.output_frames_target;
        self.resampled_frames = 0;
        self.reached_eof = false;
        self.resampler_draining = false;
        self.resampler_latency_pending = self.resampler_delay;
        if let Some(resampler) = &mut self.resampler {
            resampler.reset();
        }
    }

    fn source_frame(&self, timestamp: Timestamp) -> u64 {
        let ticks = i128::from(timestamp.get()).max(0) as u128;
        let numerator = ticks
            .saturating_mul(u128::from(self.source_time_base.numer.get()))
            .saturating_mul(u128::from(self.source_rate));
        (numerator / u128::from(self.source_time_base.denom.get())).min(u128::from(u64::MAX)) as u64
    }

    fn signed_source_frame(&self, timestamp: Timestamp) -> i128 {
        i128::from(timestamp.get())
            .saturating_mul(i128::from(self.source_time_base.numer.get()))
            .saturating_mul(i128::from(self.source_rate))
            / i128::from(self.source_time_base.denom.get())
    }

    fn decode_source_packet(&mut self) -> Result<Option<Vec<Vec<f32>>>, AppError> {
        let packet = loop {
            match self.reader.next_packet() {
                Ok(Some(packet)) if packet.track_id == self.track_id => break packet,
                Ok(Some(_)) => continue,
                Ok(None) => {
                    self.reader_eof = true;
                    return Ok(None);
                }
                Err(SymphoniaError::IoError(error))
                    if error.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    self.reader_eof = true;
                    return Ok(None);
                }
                Err(error) => return Err(decode_error(&self.source_label, error)),
            }
        };
        let decoded = match self.decoder.decode(&packet) {
            Ok(decoded) => decoded,
            // A damaged packet need not terminate playback of the remaining stream.
            Err(SymphoniaError::DecodeError(_)) => return Ok(Some(Vec::new())),
            Err(error) => return Err(decode_error(&self.source_label, error)),
        };
        if decoded.spec().rate() != self.source_rate
            || decoded.spec().channels().count() != usize::from(self.source_channels)
        {
            return Err(AppError::internal(
                "The audio format changed while decoding",
            ));
        }

        let frames = decoded.frames();
        let mut planes = vec![vec![0.0; frames]; usize::from(self.source_channels)];
        decoded.copy_to_slice_planar::<f32, _>(&mut planes);

        // Symphonia's audio decoders apply `packet.trim_start`/`packet.trim_end`
        // themselves (gapless playback is enabled by default), so `planes`
        // already contains only the valid frames. The first valid frame of this
        // packet sits at `pts + trim_start` on the track timeline. Re-applying
        // the trims here would drop the encoder delay and padding twice.
        let trim_start = self.source_frame(Timestamp::new(
            packet.trim_start.get().min(i64::MAX as u64) as i64,
        )) as i128;
        let packet_start = match self.packet_timestamp_base.take() {
            Some(base) => self.signed_source_frame(base),
            None => self.signed_source_frame(packet.pts) + trim_start,
        };
        let packet_end = packet_start.saturating_add(frames as i128);

        let mut start = 0usize;
        let mut count_start = 0usize;
        let mut end = frames;

        if let Some(target) = self.seek_target_frame {
            let target = i128::from(target);
            if packet_end <= target {
                if self.resampler.is_some() && self.preroll_source_frames.is_some() {
                    // Feed pre-roll into the resampler so its filter history
                    // matches a continuous decode at the target. The matching
                    // output is discarded by `resampler_latency_pending`.
                    return Ok(Some(planes));
                }
                return Ok(Some(Vec::new()));
            }
            if packet_start < target {
                let offset = usize::try_from(target - packet_start)
                    .unwrap_or(usize::MAX)
                    .min(frames);
                // Frames before the target still count as history when a
                // resampler is primed, but not towards the playable budget.
                count_start = offset;
                if self.resampler.is_none() {
                    // Without a resampler there is no filter history to prime,
                    // so discard the source frames before the target directly.
                    start = offset;
                }
            } else if i128::from(self.initial_delay_frames) == target {
                // MP4's edit offset is media time, not a reason to discard the
                // packet containing the first playable sample.
                self.initial_delay_frames = 0;
            }
            self.preroll_source_frames = None;
            self.seek_target_frame = None;
        }

        if let Some(remaining) = &mut self.remaining_source_frames {
            let available = end.saturating_sub(count_start);
            let take = available.min(usize::try_from(*remaining).unwrap_or(usize::MAX));
            end = count_start + take;
            *remaining = remaining.saturating_sub(take as u64);
            if *remaining == 0 {
                self.reached_eof = true;
            }
        }

        self.source_frames_seen = self.source_frames_seen.saturating_add((end - start) as u64);
        if start == end {
            return Ok(Some(Vec::new()));
        }
        for plane in &mut planes {
            plane.drain(..start);
            plane.truncate(end - start);
        }
        Ok(Some(planes))
    }

    fn resample(&mut self, planes: Vec<Vec<f32>>) -> Result<Vec<f32>, AppError> {
        if self.resampler_input.is_empty() {
            self.resampler_input = vec![Vec::new(); planes.len()];
        }
        for (input, decoded) in self.resampler_input.iter_mut().zip(planes) {
            input.extend(decoded);
        }
        let Some(resampler) = &mut self.resampler else {
            return Ok(std::mem::take(&mut self.resampler_input)
                .into_iter()
                .next()
                .unwrap_or_default());
        };
        let source_channels = self.source_channels;
        let mut converted_all: Vec<Vec<f32>> = Vec::new();
        loop {
            let frames_needed = resampler.input_frames_next();
            if self
                .resampler_input
                .first()
                .is_none_or(|plane| plane.len() < frames_needed)
            {
                break;
            }
            let input: Vec<&[f32]> = self
                .resampler_input
                .iter()
                .map(|plane| &plane[..frames_needed])
                .collect();
            let converted = resampler
                .process(&input, None)
                .map_err(|error| AppError::internal(format!("Audio resampling failed: {error}")))?;
            for plane in &mut self.resampler_input {
                plane.drain(..frames_needed);
            }
            if converted_all.is_empty() {
                converted_all = vec![Vec::new(); converted.len()];
            }
            for (pending, converted) in converted_all.iter_mut().zip(converted) {
                pending.extend(converted);
            }
        }
        if converted_all.is_empty() {
            return Ok(Vec::new());
        }
        // Only the frames converted during this call are returned. The caller
        // consumes them once; keeping previously returned frames here would
        // replay the whole stream on every packet.
        Ok(remix(
            &interleave(&converted_all),
            source_channels,
            self.output_channels,
        ))
    }

    fn drain_resampler(&mut self) -> Result<Vec<f32>, AppError> {
        let Some(resampler) = &mut self.resampler else {
            return Ok(Vec::new());
        };
        let source_channels = self.source_channels;
        let mut converted_all: Vec<Vec<f32>> = vec![Vec::new(); usize::from(source_channels)];
        // `FftFixedIn` only emits a block once it has accumulated a full FFT
        // chunk, so the last short partial has to be followed by zero padding
        // until the flush actually produces samples.
        for _ in 0..1_024 {
            let available = self.resampler_input.first().map_or(0, Vec::len);
            let frames_needed = resampler.input_frames_next();
            let take = available.min(frames_needed);
            let padding;
            let input: Vec<&[f32]> = if take == 0 {
                // No buffered input left: feed silence to flush the resampler's
                // internal delay.
                padding = vec![vec![0.0; frames_needed]; usize::from(source_channels)];
                padding.iter().map(Vec::as_slice).collect()
            } else {
                self.resampler_input
                    .iter()
                    .map(|plane| &plane[..take])
                    .collect()
            };
            let converted = resampler
                .process_partial(Some(&input), None)
                .map_err(|error| AppError::internal(format!("Audio resampling failed: {error}")))?;
            for plane in &mut self.resampler_input {
                plane.drain(..take);
            }
            if converted_all[0].is_empty() {
                // (Re)initialise in case the channel count changed.
                converted_all = vec![Vec::new(); converted.len()];
            }
            for (pending, converted) in converted_all.iter_mut().zip(converted) {
                pending.extend(converted);
            }
            // Keep going until every buffered frame has been consumed and the
            // zero-padding flush has produced its output.
            if available == 0 && !converted_all[0].is_empty() {
                break;
            }
        }
        if converted_all.first().is_none_or(Vec::is_empty) {
            return Ok(Vec::new());
        }
        Ok(remix(
            &interleave(&converted_all),
            source_channels,
            self.output_channels,
        ))
    }
}

impl AudioDecoderWorker for SymphoniaDecoder {
    fn output_rate(&self) -> u32 {
        self.output_rate
    }

    fn channels(&self) -> u16 {
        self.output_channels
    }

    fn duration_ms(&self) -> u64 {
        self.duration_ms
    }

    fn next_chunk(&mut self) -> Result<Option<DecodedChunk>, AppError> {
        loop {
            if self.remaining_output_frames == Some(0) {
                return Ok(None);
            }
            if !self.pending.is_empty() {
                let mut samples = std::mem::take(&mut self.pending);
                let channels = usize::from(self.output_channels);
                let latency_samples = self.resampler_latency_pending.saturating_mul(channels);
                if latency_samples > 0 {
                    let skipped = latency_samples.min(samples.len());
                    samples.drain(..skipped);
                    self.resampler_latency_pending -= skipped / channels;
                }
                if samples.is_empty() {
                    continue;
                }
                self.resampled_frames = self
                    .resampled_frames
                    .saturating_add((samples.len() / channels) as u64);
                if let Some(remaining) = &mut self.remaining_output_frames {
                    samples.truncate(usize::try_from(*remaining).unwrap_or(usize::MAX) * channels);
                    *remaining = remaining.saturating_sub((samples.len() / channels) as u64);
                }
                let frames = samples.len() / channels;
                return Ok(Some(DecodedChunk { samples, frames }));
            }

            if self.resampler.is_some() && self.reached_eof {
                self.resampler_draining = true;
                let target = self.output_frames_target.map_or(u64::MAX, |target| {
                    target.saturating_add(self.resampler_delay as u64)
                });
                if self.resampled_frames >= target {
                    return Ok(None);
                }
                self.pending = self.drain_resampler()?;
                if self.pending.is_empty() {
                    return Ok(None);
                }
                continue;
            }

            match self.decode_source_packet()? {
                Some(planes) if planes.first().is_some_and(|plane| !plane.is_empty()) => {
                    self.pending = if self.resampler.is_some() {
                        self.resample(planes)?
                    } else {
                        remix(
                            &interleave(&planes),
                            self.source_channels,
                            self.output_channels,
                        )
                    };
                }
                Some(_) => {}
                None => {
                    self.reached_eof = true;
                    if self.resampler.is_none() {
                        return Ok(None);
                    }
                }
            }
        }
    }

    fn seek(&mut self, position_ms: u64) -> Result<(), AppError> {
        let position_ms = if self.duration_known {
            position_ms.min(self.duration_ms)
        } else {
            position_ms
        };
        let seconds = i64::try_from(position_ms / 1_000)
            .map_err(|_| AppError::invalid_input("Audio seek position is too large"))?;
        let time = Time::try_new(seconds, ((position_ms % 1_000) * 1_000_000) as u32)
            .expect("millisecond nanoseconds are in range");
        let required_ts = self
            .source_time_base
            .calc_timestamp(time)
            .ok_or_else(|| AppError::invalid_input("Audio seek position is out of range"))?;
        let seek_mode = SeekMode::Accurate;
        let seek_to = SeekTo::Time {
            time,
            track_id: Some(self.track_id),
        };
        let actual_ts = match self.reader.seek(seek_mode, seek_to) {
            Ok(seeked) => Some(seeked.actual_ts),
            Err(SymphoniaError::IoError(error))
                if error.kind() == std::io::ErrorKind::UnexpectedEof
                    && self.duration_known
                    && position_ms >= self.duration_ms =>
            {
                None
            }
            Err(error) => return Err(decode_error(&self.source_label, error)),
        };
        self.decoder.reset();
        self.reset_stream();
        self.packet_timestamp_base = actual_ts;
        let target = self.source_frame(required_ts);
        self.seek_target_frame = (target > 0).then_some(target);
        let actual = actual_ts.map_or(target, |ts| self.source_frame(ts));
        if self.resampler.is_some() {
            // Prime the resampler with the source between the demuxer's actual
            // position and the target. This reproduces the filter history of a
            // continuous decode; the corresponding output is discarded by the
            // latency counter rather than skipped from the source.
            let preroll = target.saturating_sub(actual);
            self.preroll_source_frames = Some(preroll);
            self.resampler_latency_pending = self
                .resampler_latency_pending
                .saturating_add(scale_frames(preroll, self.source_rate, self.output_rate) as usize);
        }
        self.remaining_source_frames = self
            .duration_source_frames
            .map(|frames| frames.saturating_sub(target));
        self.output_frames_target =
            self.duration_source_frames.map(|frames| {
                scale_frames(frames, self.source_rate, self.output_rate)
                    .saturating_sub(scale_frames(target, self.source_rate, self.output_rate))
            });
        self.remaining_output_frames =
            self.duration_source_frames.map(|frames| {
                scale_frames(frames, self.source_rate, self.output_rate)
                    .saturating_sub(scale_frames(target, self.source_rate, self.output_rate))
            });
        if self.remaining_source_frames == Some(0) {
            self.reached_eof = true;
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
struct AacEdit {
    media_time: u64,
    segment_duration: u64,
}

/// Symphonia 0.6 does not apply an MP4 edit list to its audio duration. Read
/// the common single-entry normal-rate AAC edit; unknown layouts use Symphonia.
fn read_aac_edit_list(path: &Path) -> Result<Option<AacEdit>, AppError> {
    use std::io::Read;
    let file = File::open(path)?;
    let file_len = file.metadata()?.len().min(64 * 1024 * 1024);
    let mut bytes = Vec::with_capacity(file_len as usize);
    file.take(file_len).read_to_end(&mut bytes)?;
    let Some(elst) = bytes.windows(4).position(|window| window == b"elst") else {
        return Ok(None);
    };
    if elst < 4 || elst + 24 > bytes.len() {
        return Ok(None);
    }
    let declared =
        u32::from_be_bytes(bytes[elst - 4..elst].try_into().expect("four bytes")) as usize;
    if declared < 28 || elst + declared > bytes.len() {
        return Ok(None);
    }
    let body = &bytes[elst + 4..elst + declared];
    let version = body[0];
    let count = u32::from_be_bytes(body[4..8].try_into().expect("four bytes"));
    if count != 1 {
        return Ok(None);
    }
    let (duration, media_time, rate) = match version {
        0 if body.len() >= 20 => (
            u64::from(u32::from_be_bytes(
                body[8..12].try_into().expect("four bytes"),
            )),
            u64::from(u32::from_be_bytes(
                body[12..16].try_into().expect("four bytes"),
            )),
            i16::from_be_bytes(body[16..18].try_into().expect("two bytes")),
        ),
        1 if body.len() >= 28 => (
            u64::from_be_bytes(body[8..16].try_into().expect("eight bytes")),
            u64::from_be_bytes(body[16..24].try_into().expect("eight bytes")),
            i16::from_be_bytes(body[24..26].try_into().expect("two bytes")),
        ),
        _ => return Ok(None),
    };
    if rate != 1 || media_time > i64::MAX as u64 {
        return Ok(None);
    }
    Ok(Some(AacEdit {
        media_time,
        segment_duration: duration,
    }))
}

fn scale_frames(frames: u64, input_rate: u32, output_rate: u32) -> u64 {
    ((u128::from(frames) * u128::from(output_rate)) / u128::from(input_rate))
        .min(u128::from(u64::MAX)) as u64
}

fn interleave(planes: &[Vec<f32>]) -> Vec<f32> {
    let frames = planes.first().map_or(0, Vec::len);
    let mut output = Vec::with_capacity(frames * planes.len());
    for frame in 0..frames {
        for plane in planes {
            output.push(plane[frame]);
        }
    }
    output
}

fn remix(input: &[f32], input_channels: u16, output_channels: u16) -> Vec<f32> {
    if input_channels == output_channels {
        return input.to_vec();
    }
    let input_channels = usize::from(input_channels);
    let output_channels = usize::from(output_channels);
    let mut output = Vec::with_capacity(input.len() / input_channels * output_channels);
    for frame in input.chunks_exact(input_channels) {
        match (output_channels, frame.len()) {
            (1, _) => output.push(frame.iter().sum::<f32>() / frame.len() as f32),
            (_, 1) => output.extend(std::iter::repeat_n(frame[0], output_channels)),
            _ => {
                for channel in 0..output_channels {
                    output.push(frame[channel % frame.len()]);
                }
            }
        }
    }
    output
}

fn decode_error(label: &str, error: SymphoniaError) -> AppError {
    match error {
        SymphoniaError::IoError(error) => AppError::Io(error),
        error => AppError::audio_decode(format!("Could not decode {label}: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mono_to_stereo_does_not_allocate_per_frame() {
        let output = remix(&[0.25, -0.5, 1.0], 1, 2);
        assert_eq!(output, [0.25, 0.25, -0.5, -0.5, 1.0, 1.0]);
    }

    #[test]
    fn stereo_to_mono_averages_channels() {
        let output = remix(&[1.0, -1.0, 0.5, 0.25], 2, 1);
        assert_eq!(output, [0.0, 0.375]);
    }
}
