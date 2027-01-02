//! Audio output abstraction and the allocation-free CPAL sample callback.

use crossbeam_queue::ArrayQueue;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
#[cfg(any(test, feature = "test-utils"))]
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rtrb::Consumer;
use serde::Serialize;

use super::dsp::SPECTRUM_BANDS;
use crate::util::error::AppError;

pub const MAX_CHANNELS: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OutputConfig {
    pub sample_rate: u32,
    pub channels: u16,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone)]
pub enum BackendEvent {
    Disconnected(String),
}

/// Implemented by CPAL in production and a deterministic renderer in tests.
pub trait AudioBackend: Send {
    fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError>;
    fn start(
        &mut self,
        config: OutputConfig,
        consumer: Consumer<AudioFrame>,
        shared: Arc<StreamShared>,
        device_id: Option<&str>,
        events: mpsc::Sender<BackendEvent>,
    ) -> Result<(), AppError>;
    fn replace_consumer(&mut self, consumer: Consumer<AudioFrame>);
    fn take_consumer(&mut self) -> Option<Consumer<AudioFrame>>;
    fn stop(&mut self);
    fn devices(&self) -> Result<Vec<AudioDeviceInfo>, AppError>;
    fn active_device(&self) -> Option<AudioDeviceInfo>;
}

#[derive(Clone, Copy)]
pub struct AudioFrame {
    pub generation: u64,
    pub channels: u8,
    pub track_frames: u64,
    pub seek_offset_ms: u64,
    /// Minimum queued frames required before remote playback starts or resumes.
    pub buffer_target_frames: u64,
    pub samples: [f32; MAX_CHANNELS],
}

impl AudioFrame {
    pub const SILENT: Self = Self {
        generation: 0,
        channels: 0,
        track_frames: 0,
        seek_offset_ms: 0,
        buffer_target_frames: 0,
        samples: [0.0; MAX_CHANNELS],
    };
}

/// Lock-free observations shared by the decoder, engine and audio callback.
pub struct StreamShared {
    pub generation: AtomicU64,
    pub prepared_generation: AtomicU64,
    pub active_generation: AtomicU64,
    /// Generation of the gaplessly prebuffered next track. It becomes
    /// `generation` only when the callback consumes its first frame.
    pub prebuffer_generation: AtomicU64,
    pub started_generation: AtomicU64,
    pub consumed_frames: AtomicU64,
    pub audible_frames: AtomicU64,
    pub track_frames: AtomicU64,
    pub decoded_frames: AtomicU64,
    pub finished_generation: AtomicU64,
    pub starved_generation: AtomicU64,
    /// Remote playback waits for this much decoded audio before starting or
    /// resuming after an underrun. Local files keep this at zero.
    pub buffer_target_frames: AtomicU64,
    pub seek_offset_ms: AtomicU64,
    pub playing: AtomicBool,
    pub volume_bits: AtomicU32,
    pub muted: AtomicBool,
    /// Latest smoothed visualiser levels published by the decoder thread.
    pub spectrum: [AtomicU32; SPECTRUM_BANDS],
    /// Length of the fade-out/fade-in envelope, in output frames. Zero means
    /// no envelope (bit-exact gapless).
    pub crossfade_frames: AtomicU64,
}

impl StreamShared {
    pub fn new(volume: f32, muted: bool) -> Self {
        Self {
            generation: AtomicU64::new(0),
            prepared_generation: AtomicU64::new(0),
            active_generation: AtomicU64::new(0),
            prebuffer_generation: AtomicU64::new(0),
            started_generation: AtomicU64::new(0),
            consumed_frames: AtomicU64::new(0),
            audible_frames: AtomicU64::new(0),
            track_frames: AtomicU64::new(0),
            decoded_frames: AtomicU64::new(0),
            finished_generation: AtomicU64::new(0),
            starved_generation: AtomicU64::new(0),
            buffer_target_frames: AtomicU64::new(0),
            seek_offset_ms: AtomicU64::new(0),
            playing: AtomicBool::new(false),
            volume_bits: AtomicU32::new(volume.to_bits()),
            muted: AtomicBool::new(muted),
            spectrum: std::array::from_fn(|_| AtomicU32::new(0)),
            crossfade_frames: AtomicU64::new(0),
        }
    }

    pub fn position_ms(&self, sample_rate: u32) -> u64 {
        let base = self.seek_offset_ms.load(Ordering::Relaxed);
        let frames = self.consumed_frames.load(Ordering::Acquire);
        base.saturating_add(frames.saturating_mul(1_000) / u64::from(sample_rate.max(1)))
    }

    /// Position advanced through audible output, excluding frames rendered
    /// while muted. The seek offset is the baseline for the current generation.
    /// Lock-free snapshot for the visualiser; silent whenever playback is not
    /// actively producing audible frames.
    pub fn spectrum_levels(&self) -> [f32; SPECTRUM_BANDS] {
        if !self.playing.load(Ordering::Acquire) || self.muted.load(Ordering::Relaxed) {
            return [0.0; SPECTRUM_BANDS];
        }
        std::array::from_fn(|index| f32::from_bits(self.spectrum[index].load(Ordering::Relaxed)))
    }

    pub fn audible_position_ms(&self, sample_rate: u32) -> u64 {
        let base = self.seek_offset_ms.load(Ordering::Relaxed);
        let frames = self.audible_frames.load(Ordering::Acquire);
        base.saturating_add(frames.saturating_mul(1_000) / u64::from(sample_rate.max(1)))
    }
}

struct CallbackState {
    generation: u64,
    track_generation: u64,
    gain: f32,
    buffering: bool,
    pending_frame: Option<AudioFrame>,
}

/// Render into an existing device buffer: no allocation, I/O, locks or logging.
fn render(
    consumer: &mut Consumer<AudioFrame>,
    output: &mut [f32],
    output_channels: usize,
    shared: &StreamShared,
    state: &mut CallbackState,
) {
    let wanted_generation = shared.generation.load(Ordering::Acquire);
    // A gapless switch advances `state.generation` before the engine can adopt
    // it. Keep that generation live instead of resetting it back to the old
    // track while the prebuffer generation is still published.
    let gapless_ahead = state.generation != 0
        && state.generation != wanted_generation
        && shared.prebuffer_generation.load(Ordering::Acquire) == state.generation;
    if state.generation != wanted_generation && !gapless_ahead {
        // The callback alone resets playback counters. The engine waits for
        // this acknowledgement before allowing a new decoder to publish.
        while consumer.pop().is_ok() {}
        shared.decoded_frames.store(0, Ordering::Release);
        shared.track_frames.store(0, Ordering::Release);
        shared.consumed_frames.store(0, Ordering::Release);
        shared.audible_frames.store(0, Ordering::Release);
        shared.finished_generation.store(0, Ordering::Release);
        shared.starved_generation.store(0, Ordering::Release);
        shared.active_generation.store(0, Ordering::Release);
        shared
            .prepared_generation
            .store(wanted_generation, Ordering::Release);
        state.generation = wanted_generation;
        state.track_generation = wanted_generation;
        state.gain = 0.0;
        state.pending_frame = None;
        state.buffering = shared.buffer_target_frames.load(Ordering::Acquire) > 0;
    }

    let playing = shared.playing.load(Ordering::Acquire);
    if !playing {
        output.fill(0.0);
        return;
    }
    let volume = f32::from_bits(shared.volume_bits.load(Ordering::Relaxed));
    let target_gain = if !shared.muted.load(Ordering::Relaxed) {
        volume * volume
    } else {
        0.0
    };
    // Approximately 15 ms at 48 kHz, independent of callback buffer size.
    let ramp = (target_gain - state.gain) / 720.0;
    let mut starved = false;
    let mut completed = false;

    // Check the remote prebuffer once per device callback, not once per sample.
    let mut waiting_for_buffer = state.buffering;
    if waiting_for_buffer {
        let target_frames = shared.buffer_target_frames.load(Ordering::Acquire);
        let decoded = shared.decoded_frames.load(Ordering::Acquire);
        let consumed = shared.consumed_frames.load(Ordering::Acquire);
        let total = shared.track_frames.load(Ordering::Acquire);
        let required = if total > 0 {
            target_frames.min(total.saturating_sub(consumed))
        } else {
            target_frames
        };
        // `decoded_frames` already includes a pending gapless frame because the
        // decoder publishes it only after the containing chunk has been pushed.
        let queued = decoded.saturating_sub(consumed);
        if target_frames == 0 || required == 0 || queued >= required {
            state.buffering = false;
            waiting_for_buffer = false;
        }
    }

    for device_frame in output.chunks_exact_mut(output_channels) {
        if waiting_for_buffer {
            device_frame.fill(0.0);
            starved = true;
            state.gain = (state.gain + ramp).clamp(0.0, 1.0);
            continue;
        }

        let frame = state.pending_frame.take().or_else(|| consumer.pop().ok());
        if let Some(frame) = frame {
            let consumed = shared.consumed_frames.load(Ordering::Acquire);
            let total = shared.track_frames.load(Ordering::Acquire);
            let gapless =
                total > 0 && consumed >= total && frame.generation > state.track_generation;
            if frame.generation != state.track_generation && gapless {
                state.track_generation = frame.generation;
                // Adopt the prebuffered generation so the engine's later
                // `shared.generation` update does not reset live counters.
                state.generation = frame.generation;
                shared
                    .seek_offset_ms
                    .store(frame.seek_offset_ms, Ordering::Release);
                shared.consumed_frames.store(0, Ordering::Release);
                shared.audible_frames.store(0, Ordering::Release);
                // Keep the next decoder's count. The decoder worker resets it
                // at the exact moment it activates the standby stream.
                shared
                    .track_frames
                    .store(frame.track_frames, Ordering::Release);
                shared
                    .buffer_target_frames
                    .store(frame.buffer_target_frames, Ordering::Release);
                shared.finished_generation.store(0, Ordering::Release);
                shared.starved_generation.store(0, Ordering::Release);
                state.gain = 1.0;
                if frame.buffer_target_frames > 0 {
                    // Hold the new track's first frame while its initial remote
                    // buffer is assembled, avoiding a short fragment then gap.
                    state.pending_frame = Some(frame);
                    state.buffering = true;
                    waiting_for_buffer = true;
                    shared.active_generation.store(0, Ordering::Release);
                    device_frame.fill(0.0);
                    starved = true;
                    continue;
                }
            }
            if frame.generation != state.track_generation {
                device_frame.fill(0.0);
                state.gain = (state.gain + ramp).clamp(0.0, 1.0);
                continue;
            }
            if shared.consumed_frames.load(Ordering::Acquire) == 0 {
                shared
                    .track_frames
                    .store(frame.track_frames, Ordering::Release);
            }
            shared
                .active_generation
                .store(frame.generation, Ordering::Release);
            let fade_frames = shared.crossfade_frames.load(Ordering::Relaxed);
            let mut envelope = 1.0f32;
            if fade_frames > 0 {
                let consumed = shared.consumed_frames.load(Ordering::Acquire);
                if consumed < fade_frames {
                    envelope *= consumed as f32 / fade_frames as f32;
                }
                let total = shared.track_frames.load(Ordering::Acquire);
                if total > 0 {
                    let remaining = total.saturating_sub(consumed);
                    if remaining <= fade_frames {
                        envelope *= remaining as f32 / fade_frames as f32;
                    }
                }
            }
            shared.consumed_frames.fetch_add(1, Ordering::AcqRel);
            if target_gain > 0.0 {
                shared
                    .started_generation
                    .store(frame.generation, Ordering::Release);
                shared.audible_frames.fetch_add(1, Ordering::AcqRel);
            }
            let gain = state.gain * envelope;
            for (channel, sample) in device_frame.iter_mut().enumerate() {
                let input = if frame.channels == 0 {
                    0.0
                } else {
                    frame.samples[channel % usize::from(frame.channels)]
                };
                *sample = input * gain;
            }
        } else {
            device_frame.fill(0.0);
            // A missing frame in the middle of a callback is an underrun too.
            // Do not resume remote playback on its next single arriving frame.
            let target_frames = shared.buffer_target_frames.load(Ordering::Acquire);
            let consumed = shared.consumed_frames.load(Ordering::Acquire);
            let total = shared.track_frames.load(Ordering::Acquire);
            if target_frames > 0 && !(total > 0 && consumed >= total) {
                state.buffering = true;
                waiting_for_buffer = true;
                shared.active_generation.store(0, Ordering::Release);
            }
            starved = true;
        }
        state.gain = (state.gain + ramp).clamp(0.0, 1.0);
    }

    if starved || state.buffering {
        shared
            .starved_generation
            .store(state.track_generation, Ordering::Release);
    } else {
        shared.starved_generation.store(0, Ordering::Release);
    }
    if state.buffering {
        shared.active_generation.store(0, Ordering::Release);
    }

    let mut total = shared.track_frames.load(Ordering::Acquire);
    if total == 0 && shared.decoded_frames.load(Ordering::Acquire) > 0 {
        total = shared.decoded_frames.load(Ordering::Acquire);
    }
    let consumed = shared.consumed_frames.load(Ordering::Acquire);
    if total > 0 && consumed >= total {
        completed = true;
    }
    if completed {
        shared
            .finished_generation
            .store(state.track_generation, Ordering::Release);
    }
}

type SharedConsumer = Arc<ArrayQueue<Consumer<AudioFrame>>>;

struct ConsumerRenderer {
    handoff: SharedConsumer,
    retired: SharedConsumer,
    reclaim: Arc<AtomicBool>,
    active: Option<Consumer<AudioFrame>>,
}

impl ConsumerRenderer {
    fn new(handoff: SharedConsumer, retired: SharedConsumer, reclaim: Arc<AtomicBool>) -> Self {
        Self {
            handoff,
            retired,
            reclaim,
            active: None,
        }
    }

    fn render(
        &mut self,
        output: &mut [f32],
        channels: usize,
        shared: &StreamShared,
        state: &mut CallbackState,
    ) {
        if let Some(consumer) = self.handoff.pop() {
            if let Some(previous) = self.active.replace(consumer) {
                let _ = self.retired.force_push(previous);
            }
        }
        if self.reclaim.swap(false, Ordering::AcqRel) {
            if let Some(consumer) = self.active.take() {
                let _ = self.retired.force_push(consumer);
            }
        }
        let Some(consumer) = &mut self.active else {
            output.fill(0.0);
            return;
        };
        render(consumer, output, channels, shared, state);
    }
}

pub struct CpalBackend {
    stream: Option<cpal::Stream>,
    pending_consumer: SharedConsumer,
    retired_consumer: SharedConsumer,
    reclaim_consumer: Arc<AtomicBool>,
    active_device: Option<AudioDeviceInfo>,
}

impl CpalBackend {
    pub fn new() -> Self {
        Self {
            stream: None,
            pending_consumer: Arc::new(ArrayQueue::new(1)),
            retired_consumer: Arc::new(ArrayQueue::new(1)),
            reclaim_consumer: Arc::new(AtomicBool::new(false)),
            active_device: None,
        }
    }

    /// CPAL supplies a session-local opaque identifier. On Linux it commonly
    /// derives from the PulseAudio/PipeWire device name; on Windows it derives
    /// from the WASAPI endpoint ID. These are not persistent hardware UUIDs:
    /// reconnects, driver changes and duplicate names may change them. They
    /// are safe to persist as preferences, never as proof of device identity.
    fn device(device_id: Option<&str>) -> Result<(cpal::Device, bool), AppError> {
        let host = cpal::default_host();
        if let Some(id) = device_id {
            let device = host
                .output_devices()
                .map_err(|error| {
                    AppError::audio_device(format!("Could not list audio outputs: {error}"))
                })?
                .find(|device| {
                    device.id().ok().map(|value| value.to_string()).as_deref() == Some(id)
                })
                .ok_or_else(|| AppError::not_found("The selected audio output is unavailable"))?;
            return Ok((device, false));
        }
        host.default_output_device()
            .map(|device| (device, true))
            .ok_or_else(|| AppError::audio_device("No default audio output is available"))
    }
}

impl Default for CpalBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioBackend for CpalBackend {
    fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError> {
        let (device, _) = Self::device(device_id)?;
        let config = device.default_output_config().map_err(|error| {
            AppError::audio_device(format!("Could not configure audio output: {error}"))
        })?;
        let channels = config.channels();
        if channels == 0 || usize::from(channels) > MAX_CHANNELS {
            return Err(AppError::unsupported(
                "This audio output has an unsupported channel layout",
            ));
        }
        Ok(OutputConfig {
            sample_rate: config.sample_rate(),
            channels,
        })
    }

    fn start(
        &mut self,
        config: OutputConfig,
        consumer: Consumer<AudioFrame>,
        shared: Arc<StreamShared>,
        device_id: Option<&str>,
        events: mpsc::Sender<BackendEvent>,
    ) -> Result<(), AppError> {
        self.stop();
        let _ = self.pending_consumer.force_push(consumer);
        let mut pending_consumer = ConsumerRenderer::new(
            Arc::clone(&self.pending_consumer),
            Arc::clone(&self.retired_consumer),
            Arc::clone(&self.reclaim_consumer),
        );
        let (device, _) = Self::device(device_id)?;
        let stream_config = cpal::StreamConfig {
            channels: config.channels,
            sample_rate: config.sample_rate,
            buffer_size: cpal::BufferSize::Default,
        };
        let supported = device.default_output_config().map_err(|error| {
            AppError::audio_device(format!("Could not inspect audio output: {error}"))
        })?;
        let format = supported.sample_format();
        let error_callback = |events: mpsc::Sender<BackendEvent>| {
            move |error: cpal::Error| {
                // An underrun, a refused real-time promotion or an already
                // rerouted default stream is not a lost output. Rebuilding the
                // stream for these would drop audio and reset the player.
                if matches!(
                    error.kind(),
                    cpal::ErrorKind::Xrun
                        | cpal::ErrorKind::RealtimeDenied
                        | cpal::ErrorKind::DeviceChanged
                ) {
                    return;
                }
                let _ = events.send(BackendEvent::Disconnected(error.to_string()));
            }
        };
        let stream = match format {
            cpal::SampleFormat::F32 => {
                let stream_shared = Arc::clone(&shared);
                let mut state = CallbackState {
                    generation: 0,
                    track_generation: 0,
                    gain: 0.0,
                    buffering: false,
                    pending_frame: None,
                };
                device
                    .build_output_stream(
                        stream_config,
                        move |output: &mut [f32], _info| {
                            pending_consumer.render(
                                output,
                                usize::from(config.channels),
                                &stream_shared,
                                &mut state,
                            );
                        },
                        error_callback(events.clone()),
                        None,
                    )
                    .map_err(|error| {
                        AppError::audio_device(format!("Could not start audio output: {error}"))
                    })?
            }
            cpal::SampleFormat::I16 => {
                let stream_shared = Arc::clone(&shared);
                let mut consumer = ConsumerRenderer::new(
                    Arc::clone(&self.pending_consumer),
                    Arc::clone(&self.retired_consumer),
                    Arc::clone(&self.reclaim_consumer),
                );
                let mut state = CallbackState {
                    generation: 0,
                    track_generation: 0,
                    gain: 0.0,
                    buffering: false,
                    pending_frame: None,
                };
                let mut renderer = TypedRenderer::<i16>::new();
                device
                    .build_output_stream(
                        stream_config,
                        move |output: &mut [i16], _info| {
                            renderer.render(
                                &mut consumer,
                                output,
                                usize::from(config.channels),
                                &stream_shared,
                                &mut state,
                            );
                        },
                        error_callback(events.clone()),
                        None,
                    )
                    .map_err(|error| {
                        AppError::audio_device(format!("Could not start audio output: {error}"))
                    })?
            }
            cpal::SampleFormat::U16 => {
                let stream_shared = Arc::clone(&shared);
                let mut consumer = ConsumerRenderer::new(
                    Arc::clone(&self.pending_consumer),
                    Arc::clone(&self.retired_consumer),
                    Arc::clone(&self.reclaim_consumer),
                );
                let mut state = CallbackState {
                    generation: 0,
                    track_generation: 0,
                    gain: 0.0,
                    buffering: false,
                    pending_frame: None,
                };
                let mut renderer = TypedRenderer::<u16>::new();
                device
                    .build_output_stream(
                        stream_config,
                        move |output: &mut [u16], _info| {
                            renderer.render(
                                &mut consumer,
                                output,
                                usize::from(config.channels),
                                &stream_shared,
                                &mut state,
                            );
                        },
                        error_callback(events.clone()),
                        None,
                    )
                    .map_err(|error| {
                        AppError::audio_device(format!("Could not start audio output: {error}"))
                    })?
            }
            _ => {
                return Err(AppError::unsupported(
                    "This audio output requires an unsupported sample format",
                ))
            }
        };
        stream.play().map_err(|error| {
            AppError::audio_device(format!("Could not play audio output: {error}"))
        })?;
        self.stream = Some(stream);
        self.active_device = Some(Self::device(device_id).and_then(|(device, is_default)| {
            device
                .id()
                .map_err(|error| {
                    AppError::audio_device(format!("Could not identify audio output: {error}"))
                })
                .map(|id| AudioDeviceInfo {
                    id: id.to_string(),
                    name: device.description().map_or_else(
                        |_| "Audio output".into(),
                        |description| description.to_string(),
                    ),
                    is_default,
                })
        })?);
        Ok(())
    }

    fn stop(&mut self) {
        self.stream = None;
        self.active_device = None;
    }

    fn replace_consumer(&mut self, consumer: Consumer<AudioFrame>) {
        let _ = self.pending_consumer.force_push(consumer);
    }

    fn take_consumer(&mut self) -> Option<Consumer<AudioFrame>> {
        self.reclaim_consumer.store(true, Ordering::Release);
        // Do not stop the old stream until it has returned its consumer. The
        // callback remains allocation- and lock-free during this handoff.
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(250);
        loop {
            if let Some(consumer) = self
                .pending_consumer
                .pop()
                .or_else(|| self.retired_consumer.pop())
            {
                // The handoff for the next stream starts from a clean slate;
                // otherwise its first render would immediately retire it.
                self.reclaim_consumer.store(false, Ordering::Release);
                self.stream = None;
                self.active_device = None;
                return Some(consumer);
            }
            if std::time::Instant::now() >= deadline {
                self.stream = None;
                self.active_device = None;
                return None;
            }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
    }

    fn devices(&self) -> Result<Vec<AudioDeviceInfo>, AppError> {
        let host = cpal::default_host();
        let default = host
            .default_output_device()
            .and_then(|device| device.id().ok().map(|id| id.to_string()));
        let devices = host.output_devices().map_err(|error| {
            AppError::audio_device(format!("Could not list audio outputs: {error}"))
        })?;
        Ok(devices
            .filter_map(|device| {
                device.id().ok().map(|id| {
                    (
                        id.to_string(),
                        device.description().map_or_else(
                            |_| "Audio output".into(),
                            |description| description.to_string(),
                        ),
                    )
                })
            })
            .map(|(id, name)| AudioDeviceInfo {
                is_default: default.as_ref() == Some(&id),
                id,
                name,
            })
            .collect())
    }

    fn active_device(&self) -> Option<AudioDeviceInfo> {
        self.active_device.clone()
    }
}

/// CPAL's typed callback supports f32 directly. Integer formats use a fixed
/// stack scratch buffer, never a heap allocation in the audio callback.
struct TypedRenderer<T> {
    scratch: [f32; 4096],
    marker: std::marker::PhantomData<T>,
}

trait FromFloat: Copy {
    fn from_float(sample: f32) -> Self;
}
impl FromFloat for i16 {
    fn from_float(sample: f32) -> Self {
        (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)) as i16
    }
}
impl FromFloat for u16 {
    fn from_float(sample: f32) -> Self {
        ((sample.clamp(-1.0, 1.0) * 0.5 + 0.5) * f32::from(u16::MAX)) as u16
    }
}

impl<T: FromFloat> TypedRenderer<T> {
    fn new() -> Self {
        Self {
            scratch: [0.0; 4096],
            marker: std::marker::PhantomData,
        }
    }

    fn render(
        &mut self,
        consumer: &mut ConsumerRenderer,
        output: &mut [T],
        channels: usize,
        shared: &StreamShared,
        state: &mut CallbackState,
    ) {
        // Whole frames only: a chunk that ends mid-frame would drop samples and
        // shift every channel after it (5.1 output, for example).
        let step = (self.scratch.len() / channels.max(1)).max(1) * channels.max(1);
        for output in output.chunks_mut(step) {
            let input = &mut self.scratch[..output.len()];
            consumer.render(input, channels, shared, state);
            for (target, sample) in output.iter_mut().zip(input.iter()) {
                *target = T::from_float(*sample);
            }
        }
    }
}

#[cfg(any(test, feature = "test-utils"))]
pub struct SyntheticBackend {
    stop: Option<Arc<AtomicBool>>,
    worker: Option<std::thread::JoinHandle<()>>,
    events: Option<mpsc::Sender<BackendEvent>>,
    consumer: SharedConsumer,
    retired_consumer: SharedConsumer,
    reclaim_consumer: Arc<AtomicBool>,
    available_devices: Vec<AudioDeviceInfo>,
    active_device: Option<AudioDeviceInfo>,
    startup_delay: Duration,
    playback_speed: f64,
}

#[cfg(any(test, feature = "test-utils"))]
impl SyntheticBackend {
    pub fn new() -> Self {
        Self {
            stop: None,
            worker: None,
            events: None,
            consumer: Arc::new(ArrayQueue::new(1)),
            retired_consumer: Arc::new(ArrayQueue::new(1)),
            reclaim_consumer: Arc::new(AtomicBool::new(false)),
            available_devices: vec![AudioDeviceInfo {
                id: "synthetic".into(),
                name: "Synthetic output".into(),
                is_default: true,
            }],
            active_device: None,
            startup_delay: Duration::ZERO,
            playback_speed: 8.0 / 3.0,
        }
    }

    /// Delay the synthetic callback to reproduce OS scheduling jitter in tests.
    pub fn with_startup_delay(mut self, delay: Duration) -> Self {
        self.startup_delay = delay;
        self
    }

    /// Sets the synthetic playback rate relative to real time. The callback
    /// renders by elapsed time so playback speed does not depend on the host's
    /// sleep granularity (which is especially coarse on Windows and macOS).
    pub fn with_playback_speed(mut self, speed: f64) -> Self {
        self.playback_speed = speed.max(0.0);
        self
    }

    pub fn with_devices(devices: Vec<AudioDeviceInfo>) -> Self {
        Self {
            available_devices: devices,
            ..Self::new()
        }
    }

    pub fn disconnect(&self) {
        if let Some(events) = &self.events {
            let _ = events.send(BackendEvent::Disconnected("synthetic disconnect".into()));
        }
    }

    /// Test-only: simulate a selected output disappearing from the host.
    pub fn remove_device(&mut self, id: &str) {
        self.available_devices.retain(|device| device.id != id);
    }
}

#[cfg(any(test, feature = "test-utils"))]
impl Default for SyntheticBackend {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(any(test, feature = "test-utils"))]
impl AudioBackend for SyntheticBackend {
    fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError> {
        if let Some(id) = device_id {
            if !self.available_devices.iter().any(|device| device.id == id) {
                return Err(AppError::not_found(
                    "The selected audio output is unavailable",
                ));
            }
        }
        Ok(OutputConfig {
            sample_rate: 48_000,
            channels: 2,
        })
    }

    fn start(
        &mut self,
        config: OutputConfig,
        consumer: Consumer<AudioFrame>,
        shared: Arc<StreamShared>,
        device_id: Option<&str>,
        events: mpsc::Sender<BackendEvent>,
    ) -> Result<(), AppError> {
        let selected = if let Some(id) = device_id {
            self.available_devices
                .iter()
                .find(|device| device.id == id)
                .cloned()
                .ok_or_else(|| AppError::not_found("The selected audio output is unavailable"))?
        } else {
            self.available_devices
                .iter()
                .find(|device| device.is_default)
                .or_else(|| self.available_devices.first())
                .cloned()
                .ok_or_else(|| AppError::not_found("No audio output is available"))?
        };
        self.stop();
        let _ = self.consumer.force_push(consumer);
        let mut consumer = ConsumerRenderer::new(
            Arc::clone(&self.consumer),
            Arc::clone(&self.retired_consumer),
            Arc::clone(&self.reclaim_consumer),
        );
        self.events = Some(events);
        let stop = Arc::new(AtomicBool::new(false));
        let worker_stop = Arc::clone(&stop);
        let startup_delay = self.startup_delay;
        let playback_speed = self.playback_speed;
        self.worker = Some(std::thread::spawn(move || {
            if !startup_delay.is_zero() {
                std::thread::sleep(startup_delay);
            }
            let mut state = CallbackState {
                generation: 0,
                track_generation: 0,
                gain: 0.0,
                buffering: false,
                pending_frame: None,
            };
            let mut output = [0.0_f32; 128];
            let channels = usize::from(config.channels);
            let frames_per_render = output.len() / channels;
            let rate = f64::from(config.sample_rate) * playback_speed;
            let max_frames_per_wake = usize::try_from(config.sample_rate).unwrap_or(48_000);
            let mut last = Instant::now();
            let mut credit = 0.0_f64;
            while !worker_stop.load(Ordering::Relaxed) {
                let now = Instant::now();
                let elapsed = now.saturating_duration_since(last).as_secs_f64();
                last = now;
                if rate > 0.0 && shared.playing.load(Ordering::Acquire) {
                    credit = (credit + elapsed * rate).min(max_frames_per_wake as f64);
                    let mut frames = credit.floor() as usize;
                    credit -= frames as f64;
                    while frames > 0 && !worker_stop.load(Ordering::Relaxed) {
                        let chunk = frames.min(frames_per_render);
                        consumer.render(
                            &mut output[..chunk * channels],
                            channels,
                            &shared,
                            &mut state,
                        );
                        frames -= chunk;
                    }
                } else {
                    credit = 0.0;
                    consumer.render(&mut output, channels, &shared, &mut state);
                }
                std::thread::sleep(Duration::from_micros(500));
            }
        }));
        self.stop = Some(stop);
        self.active_device = Some(selected);
        Ok(())
    }

    fn stop(&mut self) {
        if let Some(stop) = self.stop.take() {
            stop.store(true, Ordering::Relaxed);
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        self.active_device = None;
    }

    fn replace_consumer(&mut self, consumer: Consumer<AudioFrame>) {
        let _ = self.consumer.force_push(consumer);
    }

    fn take_consumer(&mut self) -> Option<Consumer<AudioFrame>> {
        self.reclaim_consumer.store(true, Ordering::Release);
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(250);
        loop {
            if let Some(consumer) = self.consumer.pop().or_else(|| self.retired_consumer.pop()) {
                self.reclaim_consumer.store(false, Ordering::Release);
                self.stop();
                return Some(consumer);
            }
            if std::time::Instant::now() >= deadline {
                self.stop();
                return None;
            }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
    }

    fn devices(&self) -> Result<Vec<AudioDeviceInfo>, AppError> {
        Ok(self.available_devices.clone())
    }

    fn active_device(&self) -> Option<AudioDeviceInfo> {
        self.active_device.clone()
    }
}

#[cfg(any(test, feature = "test-utils"))]
mod tests {
    use super::*;

    #[test]
    fn consumed_frames_not_decoded_frames_drive_position() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(4);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(7, Ordering::Release);
        let mut state = CallbackState {
            generation: 0,
            track_generation: 0,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut output = [0.0; 4];
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.prepared_generation.load(Ordering::Acquire), 7);
        shared.playing.store(true, Ordering::Release);
        producer
            .push(AudioFrame {
                generation: 7,
                channels: 1,
                track_frames: 0,
                seek_offset_ms: 0,
                buffer_target_frames: 0,
                samples: [1.0; MAX_CHANNELS],
            })
            .expect("frame");
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 1);
        assert_eq!(shared.position_ms(1_000), 1);
        assert_eq!(shared.audible_position_ms(1_000), 1);
    }

    #[test]
    fn crossfade_envelope_fades_track_edges_without_touching_the_middle() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(16);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(3, Ordering::Release);
        shared.prepared_generation.store(3, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        shared.track_frames.store(10, Ordering::Release);
        shared.crossfade_frames.store(4, Ordering::Release);
        for _ in 0..10 {
            producer
                .push(AudioFrame {
                    generation: 3,
                    channels: 1,
                    track_frames: 10,
                    seek_offset_ms: 0,
                    buffer_target_frames: 0,
                    samples: [1.0; MAX_CHANNELS],
                })
                .expect("frame");
        }
        let mut state = CallbackState {
            generation: 3,
            track_generation: 3,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let expected = [0.0, 0.25, 0.5, 0.75, 1.0, 1.0, 1.0, 0.75, 0.5, 0.25];
        for value in expected {
            let mut output = [0.0; 2];
            render(&mut consumer, &mut output, 2, &shared, &mut state);
            assert!(
                (output[0] - value).abs() < 1e-4,
                "expected {value}, got {}",
                output[0]
            );
            assert_eq!(output[0], output[1]);
        }
    }

    #[test]
    fn remote_playback_waits_for_a_buffer_before_starting() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(8);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(9, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        shared.buffer_target_frames.store(2, Ordering::Release);
        let mut state = CallbackState {
            generation: 0,
            track_generation: 0,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut output = [1.0; 2];

        // First callback acknowledges the generation and keeps output silent.
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.prepared_generation.load(Ordering::Acquire), 9);
        assert_eq!(output, [0.0; 2]);

        shared.track_frames.store(10, Ordering::Release);
        producer
            .push(AudioFrame {
                generation: 9,
                channels: 1,
                track_frames: 10,
                seek_offset_ms: 0,
                buffer_target_frames: 2,
                samples: [0.5; MAX_CHANNELS],
            })
            .expect("first remote frame");
        shared.decoded_frames.store(1, Ordering::Release);
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 0);
        assert_eq!(output, [0.0; 2]);

        producer
            .push(AudioFrame {
                generation: 9,
                channels: 1,
                track_frames: 10,
                seek_offset_ms: 0,
                buffer_target_frames: 2,
                samples: [0.5; MAX_CHANNELS],
            })
            .expect("second remote frame");
        shared.decoded_frames.store(2, Ordering::Release);
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 1);
        assert_eq!(shared.active_generation.load(Ordering::Acquire), 9);
        assert!(output[0] > 0.0);
    }

    #[test]
    fn remote_underrun_rebuffers_before_resuming() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(8);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(3, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        shared.buffer_target_frames.store(2, Ordering::Release);
        let mut state = CallbackState {
            generation: 0,
            track_generation: 0,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut output = [0.0; 4];
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        shared.track_frames.store(100, Ordering::Release);
        for _ in 0..2 {
            producer
                .push(AudioFrame {
                    generation: 3,
                    channels: 1,
                    track_frames: 100,
                    seek_offset_ms: 0,
                    buffer_target_frames: 2,
                    samples: [0.5; MAX_CHANNELS],
                })
                .expect("buffered frame");
        }
        shared.decoded_frames.store(2, Ordering::Release);
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 2);

        // The next empty callback arms rebuffering and marks the generation starved.
        let mut output = [0.0; 2];
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert!(state.buffering);
        assert_eq!(shared.active_generation.load(Ordering::Acquire), 0);
        assert_eq!(shared.starved_generation.load(Ordering::Acquire), 3);

        producer
            .push(AudioFrame {
                generation: 3,
                channels: 1,
                track_frames: 100,
                seek_offset_ms: 0,
                buffer_target_frames: 2,
                samples: [0.5; MAX_CHANNELS],
            })
            .expect("partial refill");
        shared.decoded_frames.store(3, Ordering::Release);
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 2);
        assert_eq!(output, [0.0; 2]);

        producer
            .push(AudioFrame {
                generation: 3,
                channels: 1,
                track_frames: 100,
                seek_offset_ms: 0,
                buffer_target_frames: 2,
                samples: [0.5; MAX_CHANNELS],
            })
            .expect("complete refill");
        shared.decoded_frames.store(4, Ordering::Release);
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 3);
        assert_eq!(shared.active_generation.load(Ordering::Acquire), 3);
        assert!(!state.buffering);
    }

    #[test]
    fn audible_position_excludes_muted_frames_and_preserves_seek_offset() {
        let shared = StreamShared::new(1.0, false);
        shared.seek_offset_ms.store(500, Ordering::Release);
        shared.consumed_frames.store(48_000, Ordering::Release);
        shared.audible_frames.store(12_000, Ordering::Release);

        assert_eq!(shared.position_ms(48_000), 1_500);
        assert_eq!(shared.audible_position_ms(48_000), 750);
    }

    #[test]
    fn integer_output_fills_buffers_larger_than_the_scratch_space() {
        let handoff: SharedConsumer = Arc::new(ArrayQueue::new(1));
        let retired: SharedConsumer = Arc::new(ArrayQueue::new(1));
        let (mut producer, consumer) = rtrb::RingBuffer::<AudioFrame>::new(8192);
        let _ = handoff.force_push(consumer);
        let mut renderer =
            ConsumerRenderer::new(handoff, retired, Arc::new(AtomicBool::new(false)));
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(1, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        let mut state = CallbackState {
            generation: 0,
            track_generation: 0,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut typed = TypedRenderer::<i16>::new();
        // The first callback only acknowledges the generation.
        typed.render(&mut renderer, &mut [0_i16; 2], 2, &shared, &mut state);
        for _ in 0..5_000 {
            producer
                .push(AudioFrame {
                    generation: 1,
                    channels: 1,
                    track_frames: 0,
                    seek_offset_ms: 0,
                    buffer_target_frames: 0,
                    samples: [1.0; MAX_CHANNELS],
                })
                .expect("frame");
        }
        let mut output = vec![i16::MIN; 10_000];
        typed.render(&mut renderer, &mut output, 2, &shared, &mut state);
        assert!(
            output.iter().all(|sample| *sample != i16::MIN),
            "samples past the first scratch chunk were never written"
        );
    }

    #[test]
    fn stale_frames_are_silent_after_seek() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(2);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(2, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        producer
            .push(AudioFrame {
                generation: 1,
                channels: 1,
                track_frames: 0,
                seek_offset_ms: 0,
                buffer_target_frames: 0,
                samples: [1.0; MAX_CHANNELS],
            })
            .expect("frame");
        let mut state = CallbackState {
            generation: 0,
            track_generation: 0,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut output = [1.0; 2];
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        assert_eq!(output, [0.0; 2]);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 0);
    }

    #[test]
    fn gapless_remote_track_keeps_its_prebuffer_count() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(8);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(1, Ordering::Release);
        shared.prebuffer_generation.store(2, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        shared.track_frames.store(1, Ordering::Release);
        // Simulate the decoder worker having activated the standby stream and
        // already published three decoded frames for generation 2.
        shared.decoded_frames.store(3, Ordering::Release);
        producer
            .push(AudioFrame {
                generation: 1,
                channels: 1,
                track_frames: 1,
                seek_offset_ms: 0,
                buffer_target_frames: 0,
                samples: [0.5; MAX_CHANNELS],
            })
            .expect("last frame of current track");
        for _ in 0..3 {
            producer
                .push(AudioFrame {
                    generation: 2,
                    channels: 1,
                    track_frames: 100,
                    seek_offset_ms: 0,
                    buffer_target_frames: 2,
                    samples: [0.25; MAX_CHANNELS],
                })
                .expect("prebuffered next-track frame");
        }
        let mut state = CallbackState {
            generation: 1,
            track_generation: 1,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut output = [0.0; 2];
        render(&mut consumer, &mut output, 1, &shared, &mut state);
        assert!(state.buffering);
        assert_eq!(shared.decoded_frames.load(Ordering::Acquire), 3);
        assert_eq!(shared.active_generation.load(Ordering::Acquire), 0);

        let mut resumed = [0.0; 1];
        render(&mut consumer, &mut resumed, 1, &shared, &mut state);
        assert_eq!(resumed[0], 0.25);
        assert_eq!(shared.active_generation.load(Ordering::Acquire), 2);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 1);
    }

    #[test]
    fn gapless_boundary_has_no_inserted_silence() {
        let (mut producer, mut consumer) = rtrb::RingBuffer::<AudioFrame>::new(4);
        let shared = StreamShared::new(1.0, false);
        shared.generation.store(1, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        producer
            .push(AudioFrame {
                generation: 1,
                channels: 1,
                track_frames: 1,
                seek_offset_ms: 0,
                buffer_target_frames: 0,
                samples: [0.5; MAX_CHANNELS],
            })
            .expect("first track frame");
        producer
            .push(AudioFrame {
                generation: 2,
                channels: 1,
                track_frames: 1,
                seek_offset_ms: 0,
                buffer_target_frames: 0,
                samples: [0.25; MAX_CHANNELS],
            })
            .expect("next track frame");
        let mut state = CallbackState {
            generation: 1,
            track_generation: 1,
            gain: 1.0,
            buffering: false,
            pending_frame: None,
        };
        let mut output = [0.0; 4];
        render(&mut consumer, &mut output, 2, &shared, &mut state);
        // Frame one is the last frame of the current track, frame two is the
        // first frame of the prebuffered next track. Neither may be silent.
        assert_eq!(output[0], 0.5);
        assert_eq!(output[2], 0.25);
        assert!(output.iter().all(|sample| *sample > 0.0));
        assert_eq!(state.track_generation, 2);
        assert_eq!(shared.active_generation.load(Ordering::Acquire), 2);
        assert_eq!(shared.consumed_frames.load(Ordering::Acquire), 1);
    }
}
