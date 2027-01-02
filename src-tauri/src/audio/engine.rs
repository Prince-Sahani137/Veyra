//! Authoritative playback engine and bounded worker coordination.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crossbeam_queue::ArrayQueue;
use rtrb::{Consumer, Producer, RingBuffer};

use crate::events::{PlayerEvent, PlayerEventSink};
use crate::models::audio::AudioSettings;
use crate::models::player::{
    PlaybackStatus, PlayerSnapshot, RepeatMode, ShuffleStyle, TrackSummary,
};
use crate::util::error::AppError;

use super::backend::{
    AudioBackend, AudioFrame, BackendEvent, CpalBackend, OutputConfig, StreamShared, MAX_CHANNELS,
};
use super::decoder::{AudioDecoderWorker, SymphoniaDecoder};
use super::dsp::{replaygain_for, DspChain, ReplayGain, SpectrumSmoother};
use super::listen::{ListenTracker, PlayReport};
use super::queue::QueueNavigator;
use super::source::{CancelSignal, RemoteConfig, Source};

const COMMAND_CAPACITY: usize = 64;
const JOB_CAPACITY: usize = 4;
const RING_FRAMES: usize = 480_000; // Ten seconds at 48 kHz; absorbs network stalls on a phone.

/// Initial remote prebuffer. Every remote play and seek waits for this much
/// decoded audio before the first sample reaches the output, so the old 2.5 s
/// target added a fixed 2.5 s to YouTube/remote start latency. 750 ms absorbs
/// ordinary network jitter; if playback still underruns, the engine grows the
/// target geometrically up to the ring's 75% safety ceiling.
const REMOTE_BUFFER_START_MS: u64 = 750;
/// Audio callbacks are scheduled by the OS. A 100 ms synchronous deadline can
/// reject a healthy output during scheduling jitter or a device transition.
const OUTPUT_CALLBACK_ACK_TIMEOUT: Duration = Duration::from_secs(2);

fn remote_buffer_target_frames(sample_rate: u32) -> u64 {
    let preferred = u64::from(sample_rate) * REMOTE_BUFFER_START_MS / 1_000;
    preferred.min((RING_FRAMES as u64) * 3 / 4)
}

fn next_remote_buffer_target_frames(current: u64) -> u64 {
    current.saturating_mul(2).min((RING_FRAMES as u64) * 3 / 4)
}
/// Bounded device recovery. The first attempt is immediate; later ones back
/// off for up to 3 s because after a Bluetooth sink drops, PipeWire/PulseAudio
/// can take a couple of seconds to move the default output to a live device.
/// Retrying faster than that just rebuilds a stream on the dying sink.
const RECOVERY_ATTEMPTS: u8 = 6;
const RECOVERY_BACKOFF: [Duration; 5] = if cfg!(test) {
    [Duration::from_millis(100); 5]
} else {
    [
        Duration::from_millis(250),
        Duration::from_millis(500),
        Duration::from_millis(1_000),
        Duration::from_millis(2_000),
        Duration::from_millis(3_000),
    ]
};

/// A local file prepared on demand (for example a Spotify track decrypted to
/// the cache the first time that queue row opens).
#[derive(Clone)]
pub struct LocalResolver {
    pub resolve: Arc<dyn Fn() -> Result<PathBuf, AppError> + Send + Sync>,
}

impl std::fmt::Debug for LocalResolver {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("LocalResolver(<lazy>)")
    }
}

/// Where the bytes for a queued track come from.
#[derive(Debug, Clone)]
pub enum TrackSource {
    Local(PathBuf),
    /// Local bytes fetched/decrypted when the track actually opens, so a
    /// queue of provider rows does not download every track up front.
    Prepared(LocalResolver),
    Remote(RemoteTrack),
}

impl TrackSource {
    pub fn local_path(&self) -> Option<&Path> {
        match self {
            Self::Local(path) => Some(path),
            Self::Prepared(_) | Self::Remote(_) => None,
        }
    }
}

/// A provider stream. `resolve` is called when the URL expires (HTTP 403/410)
/// so the track can continue instead of failing.
#[derive(Clone)]
pub struct RemoteTrack {
    pub url: String,
    pub resolve: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>,
    /// Called once when the stream opens but the decoder rejects it (for
    /// example "aac too complex"). It returns a URL for a different codec,
    /// and playback is retried with that instead of failing.
    pub decode_fallback: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>,
    /// Used to open the stream (play, seek) when `url` is empty. It may return
    /// a cached URL. `resolve` stays the "URL expired, get a fresh one" hook.
    pub initial_resolve: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>,
    /// Optional warm-up for this queued stream (for example resolving the next
    /// YouTube URL in the background before the track opens).
    pub warm: Option<Arc<dyn Fn() + Send + Sync>>,
}

impl std::fmt::Debug for RemoteTrack {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never print the query string: provider URLs can carry credentials.
        let safe = url::Url::parse(&self.url)
            .map(|url| {
                format!(
                    "{}://{}{}",
                    url.scheme(),
                    url.host_str().unwrap_or(""),
                    url.path()
                )
            })
            .unwrap_or_else(|_| "remote stream".to_owned());
        formatter
            .debug_struct("RemoteTrack")
            .field("url", &safe)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone)]
pub struct PlaybackTrack {
    pub summary: TrackSummary,
    pub source: TrackSource,
}

impl PlaybackTrack {
    pub fn new(summary: TrackSummary, path: impl Into<PathBuf>) -> Self {
        Self {
            summary,
            source: TrackSource::Local(path.into()),
        }
    }

    /// A local track whose path is produced when the engine opens it.
    pub fn lazy_local(
        summary: TrackSummary,
        resolve: Arc<dyn Fn() -> Result<PathBuf, AppError> + Send + Sync>,
    ) -> Self {
        Self {
            summary,
            source: TrackSource::Prepared(LocalResolver { resolve }),
        }
    }

    pub fn remote(
        summary: TrackSummary,
        url: impl Into<String>,
        resolve: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>,
    ) -> Self {
        Self {
            summary,
            source: TrackSource::Remote(RemoteTrack {
                url: url.into(),
                resolve,
                decode_fallback: None,
                initial_resolve: None,
                warm: None,
            }),
        }
    }

    /// Sets how the stream is opened for play and seek (cached URL allowed).
    pub fn with_initial_resolve(
        mut self,
        initial: Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>,
    ) -> Self {
        if let TrackSource::Remote(remote) = &mut self.source {
            remote.initial_resolve = Some(initial);
        }
        self
    }

    /// Adds a retry used when the decoder rejects the first stream.
    pub fn with_decode_fallback(
        mut self,
        fallback: Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>,
    ) -> Self {
        if let TrackSource::Remote(remote) = &mut self.source {
            remote.decode_fallback = Some(fallback);
        }
        self
    }

    /// Adds an optional background warm-up called when this track becomes the
    /// queue's upcoming entry.
    pub fn with_warm(mut self, warm: Arc<dyn Fn() + Send + Sync>) -> Self {
        if let TrackSource::Remote(remote) = &mut self.source {
            remote.warm = Some(warm);
        }
        self
    }

    pub fn is_local(&self) -> bool {
        matches!(self.source, TrackSource::Local(_) | TrackSource::Prepared(_))
    }
}

type Reply<T = PlayerSnapshot> = mpsc::SyncSender<Result<T, AppError>>;
type DeviceSelection = Arc<dyn Fn(Option<&str>) -> Result<(), AppError> + Send + Sync>;
type DecoderFactory = Arc<
    dyn Fn(
            &TrackSource,
            u32,
            u16,
            u64,
            Arc<CancelSignal>,
        ) -> Result<Box<dyn AudioDecoderWorker>, AppError>
        + Send
        + Sync,
>;
/// Returns `title␟artist` keys (lowercased), most recently played first.
pub type RecentPlays = Arc<dyn Fn() -> Vec<String> + Send + Sync>;
type PlayRecorder = Arc<dyn Fn(&PlayReport) + Send + Sync>;

enum EngineCommand {
    Play {
        tracks: Vec<PlaybackTrack>,
        index: usize,
        reply: Reply,
    },
    Pause(Reply),
    Resume(Reply),
    Stop(Reply),
    Next(Reply),
    Previous(Reply),
    Seek {
        position_ms: u64,
        reply: Reply,
    },
    Volume {
        volume: f32,
        reply: Reply,
    },
    Muted {
        muted: bool,
        reply: Reply,
    },
    ShuffleStyle {
        style: ShuffleStyle,
        recent: RecentPlays,
        reply: Reply,
    },
    Shuffle {
        shuffle: bool,
        reply: Reply,
    },
    Repeat {
        repeat: RepeatMode,
        reply: Reply,
    },
    Snapshot(Reply),
    QueuedIds(Reply<Vec<String>>),
    SyncQueue {
        entries: Vec<(String, Option<PlaybackTrack>)>,
        current: Option<usize>,
        reply: Reply,
    },
    Devices(Reply<Vec<super::backend::AudioDeviceInfo>>),
    SetDevice {
        device_id: Option<String>,
        reply: Reply,
    },
    /// Rebuild the output stream after Android audio focus/route transitions.
    RecoverOutput {
        resume: bool,
        reply: Reply,
    },
    Gapless {
        enabled: bool,
        reply: Reply,
    },
    AudioSettings {
        settings: AudioSettings,
        reply: Reply<AudioSettings>,
    },
    Shutdown,
}

enum DecodeJob {
    Open {
        generation: u64,
        track: PlaybackTrack,
        seek_ms: u64,
        /// Recovery may reopen while paused so a later resume has audio ready.
        force: bool,
        /// Cancels this open's HTTP requests and any blocked response read.
        cancel: Arc<CancelSignal>,
    },
    /// Open the next queue item ahead of the boundary. It is held in the
    /// decoder thread and only published after the current stream reaches EOF.
    Prebuffer {
        generation: u64,
        track: PlaybackTrack,
        seek_ms: u64,
        cancel: Arc<CancelSignal>,
    },
    CancelPrebuffer,
    ReplaceProducer(rtrb::Producer<AudioFrame>),
}

enum DecodeResult {
    Opened { generation: u64, duration_ms: u64 },
    Finished { generation: u64 },
    Failed { generation: u64, error: AppError },
}

#[derive(Clone, Copy)]
enum OpenKind {
    Active,
    Prebuffer,
}

struct OpenedStream {
    kind: OpenKind,
    generation: u64,
    seek_ms: u64,
    force: bool,
    replaygain: ReplayGain,
    buffer_target_frames: u64,
    result: Result<(Box<dyn AudioDecoderWorker>, u64), AppError>,
}

/// Cloneable IPC-facing handle. Every operation is serialized by the worker.
pub struct EngineHandle {
    commands: mpsc::SyncSender<EngineCommand>,
    worker: Option<JoinHandle<()>>,
    decoder: Option<JoinHandle<()>>,
    decoder_stop: Arc<AtomicBool>,
    shared: Arc<StreamShared>,
}

impl EngineHandle {
    fn request(
        &self,
        command: impl FnOnce(Reply) -> EngineCommand,
    ) -> Result<PlayerSnapshot, AppError> {
        let (reply, result) = mpsc::sync_channel(1);
        self.commands
            .try_send(command(reply))
            .map_err(|_| AppError::unavailable("The playback command queue is full or closed"))?;
        result
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::unavailable("The playback engine did not answer the command"))?
    }

    pub fn play(
        &self,
        tracks: Vec<PlaybackTrack>,
        index: usize,
    ) -> Result<PlayerSnapshot, AppError> {
        if tracks.is_empty() || index >= tracks.len() {
            return Err(AppError::invalid_input(
                "A valid track and queue position are required",
            ));
        }
        self.request(|reply| EngineCommand::Play {
            tracks,
            index,
            reply,
        })
    }

    pub fn pause(&self) -> Result<PlayerSnapshot, AppError> {
        self.request(EngineCommand::Pause)
    }

    pub fn resume(&self) -> Result<PlayerSnapshot, AppError> {
        self.request(EngineCommand::Resume)
    }

    pub fn stop(&self) -> Result<PlayerSnapshot, AppError> {
        self.request(EngineCommand::Stop)
    }

    pub fn snapshot(&self) -> Result<PlayerSnapshot, AppError> {
        self.request(EngineCommand::Snapshot)
    }

    pub fn next(&self) -> Result<PlayerSnapshot, AppError> {
        self.request(EngineCommand::Next)
    }

    pub fn previous(&self) -> Result<PlayerSnapshot, AppError> {
        self.request(EngineCommand::Previous)
    }

    pub fn seek(&self, position_ms: u64) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::Seek { position_ms, reply })
    }

    pub fn set_volume(&self, volume: f32) -> Result<PlayerSnapshot, AppError> {
        if !volume.is_finite() || !(0.0..=1.0).contains(&volume) {
            return Err(AppError::invalid_input("Volume must be between 0 and 1"));
        }
        self.request(|reply| EngineCommand::Volume { volume, reply })
    }

    pub fn set_muted(&self, muted: bool) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::Muted { muted, reply })
    }

    pub fn set_shuffle_style(
        &self,
        style: ShuffleStyle,
        recent: RecentPlays,
    ) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::ShuffleStyle {
            style,
            recent,
            reply,
        })
    }

    pub fn set_shuffle(&self, shuffle: bool) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::Shuffle { shuffle, reply })
    }

    pub fn set_repeat(&self, repeat: RepeatMode) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::Repeat { repeat, reply })
    }

    /// Ids of the tracks the engine already holds, so callers only resolve new ones.
    pub fn queued_ids(&self) -> Result<Vec<String>, AppError> {
        let (reply, result) = mpsc::sync_channel(1);
        self.commands
            .try_send(EngineCommand::QueuedIds(reply))
            .map_err(|_| AppError::unavailable("The playback command queue is full or closed"))?;
        result
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::unavailable("The playback engine did not answer the command"))?
    }

    /// Swaps the engine's queue for an edited one without interrupting the
    /// track that is playing. `entries` pairs each id with a freshly resolved
    /// track, or `None` to reuse the one the engine already holds.
    pub fn sync_queue(
        &self,
        entries: Vec<(String, Option<PlaybackTrack>)>,
        current: Option<usize>,
    ) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::SyncQueue {
            entries,
            current,
            reply,
        })
    }

    pub fn devices(&self) -> Result<Vec<super::backend::AudioDeviceInfo>, AppError> {
        // Device inspection is intentionally outside the real-time callback.
        let (reply, result) = mpsc::sync_channel(1);
        self.commands
            .try_send(EngineCommand::Devices(reply))
            .map_err(|_| AppError::unavailable("The playback command queue is full or closed"))?;
        result
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::unavailable("The playback engine did not list audio outputs"))?
    }

    pub fn set_device(&self, device_id: Option<String>) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::SetDevice { device_id, reply })
    }

    /// Reopens the audio output and current decoder at the last audible position.
    /// Used after Android voice-search/assistant overlays invalidate the AAudio route.
    pub fn recover_output(&self, resume: bool) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::RecoverOutput { resume, reply })
    }

    pub fn set_gapless(&self, enabled: bool) -> Result<PlayerSnapshot, AppError> {
        self.request(|reply| EngineCommand::Gapless { enabled, reply })
    }

    /// Latest visualiser band levels, read directly from shared atomics.
    pub fn spectrum(&self) -> [f32; super::dsp::SPECTRUM_BANDS] {
        self.shared.spectrum_levels()
    }

    /// Replaces the live DSP chain settings. The next decoded chunk picks the
    /// new values up; the real-time callback is never touched.
    pub fn set_audio_settings(&self, settings: AudioSettings) -> Result<AudioSettings, AppError> {
        let (reply, result) = mpsc::sync_channel(1);
        self.commands
            .try_send(EngineCommand::AudioSettings { settings, reply })
            .map_err(|_| AppError::unavailable("The playback command queue is full or closed"))?;
        result.recv_timeout(Duration::from_secs(5)).map_err(|_| {
            AppError::unavailable("The playback engine did not apply audio settings")
        })?
    }
}

impl Drop for EngineHandle {
    fn drop(&mut self) {
        self.decoder_stop.store(true, Ordering::Release);
        self.commands.try_send(EngineCommand::Shutdown).ok();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        if let Some(decoder) = self.decoder.take() {
            let _ = decoder.join();
        }
    }
}

pub struct AudioEngine;

impl AudioEngine {
    pub fn start(sink: Arc<dyn PlayerEventSink>) -> Result<EngineHandle, AppError> {
        Self::start_with_backend(
            Box::new(CpalBackend::new()),
            symphonia_factory(),
            None,
            None,
            None,
            sink,
        )
    }

    pub fn start_with_history(
        sink: Arc<dyn PlayerEventSink>,
        record_play: PlayRecorder,
    ) -> Result<EngineHandle, AppError> {
        Self::start_with_history_and_device(sink, record_play, None, None)
    }

    pub fn start_with_history_and_device(
        sink: Arc<dyn PlayerEventSink>,
        record_play: PlayRecorder,
        preferred_device: Option<String>,
        persist_device: Option<DeviceSelection>,
    ) -> Result<EngineHandle, AppError> {
        Self::start_with_backend(
            Box::new(CpalBackend::new()),
            symphonia_factory(),
            Some(record_play),
            preferred_device,
            persist_device,
            sink,
        )
    }

    fn start_with_backend(
        backend: Box<dyn AudioBackend>,
        decoder_factory: DecoderFactory,
        record_play: Option<PlayRecorder>,
        preferred_device: Option<String>,
        persist_device: Option<DeviceSelection>,
        sink: Arc<dyn PlayerEventSink>,
    ) -> Result<EngineHandle, AppError> {
        let mut backend = backend;
        let saved_device = preferred_device.filter(|id| !id.is_empty());
        let mut selected_device = saved_device.clone();
        let config = match saved_device.as_deref() {
            Some(id) => match backend.configure(Some(id)) {
                Ok(config) => config,
                Err(error) => {
                    tracing::warn!(
                        %error,
                        "saved audio output is unavailable at startup; using the system default"
                    );
                    // CPAL ids are session-local and may not survive an OS or
                    // device restart. Keep the persisted preference, but do not
                    // retry this stale id during the current app session.
                    selected_device = None;
                    backend.configure(None)?
                }
            },
            None => backend.configure(None)?,
        };
        let shared = Arc::new(StreamShared::new(0.8, false));
        let (producer, consumer) = RingBuffer::new(RING_FRAMES);
        let (backend_events, backend_results) = mpsc::channel();
        backend.start(
            config,
            consumer,
            Arc::clone(&shared),
            selected_device.as_deref(),
            backend_events.clone(),
        )?;
        if let Err(error) = selected_device
            .as_deref()
            .map(|id| backend.configure(Some(id)))
            .transpose()
        {
            backend.stop();
            let consumer = backend.take_consumer().ok_or_else(|| {
                AppError::internal("The initial audio consumer was not available")
            })?;
            backend.start(
                config,
                consumer,
                Arc::clone(&shared),
                None,
                backend_events.clone(),
            )?;
            tracing::warn!(
                %error,
                "saved audio output could not be started at startup; using the system default"
            );
            selected_device = None;
        }
        let active_device = backend.active_device();

        let (commands, command_receiver) = mpsc::sync_channel(COMMAND_CAPACITY);
        let jobs = Arc::new(ArrayQueue::new(JOB_CAPACITY));
        let (decoder_results, result_receiver) = mpsc::sync_channel(JOB_CAPACITY);
        let (open_sender, open_receiver) = mpsc::channel::<OpenedStream>();
        let decoder_jobs = Arc::clone(&jobs);
        let decoder_stop = Arc::new(AtomicBool::new(false));
        let worker_stop = Arc::clone(&decoder_stop);
        let decoder_shared = Arc::clone(&shared);
        let audio_settings = Arc::new(RwLock::new(AudioSettings::default()));
        let decoder_audio = Arc::clone(&audio_settings);
        let decoder = thread::Builder::new()
            .name("veyra-decoder".into())
            .spawn(move || {
                decoder_worker(
                    decoder_jobs,
                    decoder_results,
                    open_receiver,
                    open_sender,
                    decoder_factory,
                    worker_stop,
                    decoder_shared,
                    decoder_audio,
                    producer,
                    config,
                );
            })
            .map_err(AppError::Io)?;
        let worker_shared = Arc::clone(&shared);
        let worker = thread::Builder::new()
            .name("veyra-engine".into())
            .spawn(move || {
                EngineWorker {
                    backend,
                    config,
                    shared: worker_shared,
                    snapshot: PlayerSnapshot {
                        output_device: active_device,
                        ..PlayerSnapshot::default()
                    },
                    requested_device: selected_device,
                    persist_device,
                    queue: Vec::new(),
                    navigator: QueueNavigator::new(0, None, false, RepeatMode::Off),
                    generation: 0,
                    pending: false,
                    decoder_eof: false,
                    ring_producer: None,
                    jobs,
                    results: result_receiver,
                    backend_events: backend_results,
                    backend_event_sender: backend_events,
                    sink,
                    record_play,
                    listen: ListenTracker::default(),
                    last_position_event: std::time::Instant::now(),
                    starved_since: None,
                    finished: false,
                    recovery: None,
                    reopen: None,
                    awaiting_output_ack_since: None,
                    output_ack_recovery_attempted: false,
                    output_rebuilt_while_paused: false,
                    gapless: true,
                    prebuffer: None,
                    gapless_fallback_since: None,
                    audio_settings,
                    recent_plays: None,
                    active_cancel: Arc::new(CancelSignal::new()),
                    prebuffer_cancel: Arc::new(CancelSignal::new()),
                }
                .run(command_receiver);
            })
            .map_err(AppError::Io)?;
        Ok(EngineHandle {
            commands,
            worker: Some(worker),
            decoder: Some(decoder),
            decoder_stop,
            shared,
        })
    }

    #[cfg(test)]
    pub(crate) fn start_test(
        sink: Arc<dyn PlayerEventSink>,
        decoder_factory: DecoderFactory,
    ) -> Result<EngineHandle, AppError> {
        Self::start_with_backend(
            Box::new(super::backend::SyntheticBackend::new()),
            decoder_factory,
            None,
            None,
            None,
            sink,
        )
    }

    #[cfg(test)]
    fn start_test_with_history(
        backend: Box<dyn AudioBackend>,
        sink: Arc<dyn PlayerEventSink>,
        decoder_factory: DecoderFactory,
        _record_play: PlayRecorder,
    ) -> Result<EngineHandle, AppError> {
        Self::start_with_backend(
            backend,
            decoder_factory,
            Some(_record_play),
            None,
            None,
            sink,
        )
    }

    #[cfg(test)]
    fn start_test_with_device(
        backend: Box<dyn AudioBackend>,
        sink: Arc<dyn PlayerEventSink>,
        decoder_factory: DecoderFactory,
        preferred_device: Option<String>,
        persist_device: Option<DeviceSelection>,
    ) -> Result<EngineHandle, AppError> {
        Self::start_with_backend(
            backend,
            decoder_factory,
            None,
            preferred_device,
            persist_device,
            sink,
        )
    }
}

struct EngineWorker {
    backend: Box<dyn AudioBackend>,
    config: OutputConfig,
    shared: Arc<StreamShared>,
    snapshot: PlayerSnapshot,
    requested_device: Option<String>,
    persist_device: Option<DeviceSelection>,
    queue: Vec<PlaybackTrack>,
    navigator: QueueNavigator,
    generation: u64,
    pending: bool,
    decoder_eof: bool,
    ring_producer: Option<rtrb::Producer<AudioFrame>>,
    jobs: Arc<ArrayQueue<DecodeJob>>,
    results: mpsc::Receiver<DecodeResult>,
    backend_events: mpsc::Receiver<BackendEvent>,
    backend_event_sender: mpsc::Sender<BackendEvent>,
    sink: Arc<dyn PlayerEventSink>,
    record_play: Option<PlayRecorder>,
    listen: ListenTracker,
    last_position_event: std::time::Instant,
    starved_since: Option<std::time::Instant>,
    finished: bool,
    recovery: Option<RecoveryState>,
    /// Track waiting for the output callback before its decoder is opened.
    /// This is also used after an output recovery.
    reopen: Option<(PlaybackTrack, u64, bool)>,
    /// The callback acknowledgement is asynchronous; do not block play/seek
    /// while the audio server schedules the newly-created output stream.
    awaiting_output_ack_since: Option<Instant>,
    /// Prevent endless restart loops if a replacement callback also never runs.
    output_ack_recovery_attempted: bool,
    /// A recovery completed while playback was paused (for example an Android
    /// route invalidation during a call). A following focus-gain recovery only
    /// needs to resume this fresh output instead of rebuilding it again.
    output_rebuilt_while_paused: bool,
    gapless: bool,
    prebuffer: Option<PrebufferPlan>,
    gapless_fallback_since: Option<Instant>,
    /// Shared with the decoder thread; read once per decoded chunk.
    audio_settings: Arc<RwLock<AudioSettings>>,
    recent_plays: Option<RecentPlays>,
    /// Cancellation tokens for the active stream and the gapless standby.
    /// Kept separately so dropping a prebuffer never interrupts playback.
    active_cancel: Arc<CancelSignal>,
    prebuffer_cancel: Arc<CancelSignal>,
}

struct PrebufferPlan {
    generation: u64,
    index: usize,
    track: PlaybackTrack,
}

struct RecoveryState {
    reason: String,
    attempts: u8,
    next_attempt: Instant,
    position_ms: u64,
    was_playing: bool,
    /// The ring consumer is held here between attempts. It is only handed to
    /// the backend after the target device was configured successfully.
    consumer: Option<Consumer<AudioFrame>>,
}

impl EngineWorker {
    fn run(&mut self, commands: mpsc::Receiver<EngineCommand>) {
        let mut shutting_down = false;
        while !shutting_down {
            match commands.recv_timeout(Duration::from_millis(20)) {
                Ok(EngineCommand::Play {
                    tracks,
                    index,
                    reply,
                }) => {
                    reply.send(self.play(tracks, index)).ok();
                }
                Ok(EngineCommand::Pause(reply)) => {
                    self.shared.playing.store(false, Ordering::Release);
                    if let Some(state) = self.recovery.as_mut() {
                        state.was_playing = false;
                    }
                    if self.snapshot.track.is_some() {
                        self.snapshot.status = PlaybackStatus::Paused;
                    }
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Resume(reply)) => {
                    self.output_rebuilt_while_paused = false;
                    self.apply_resume();
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Stop(reply)) => {
                    self.stop();
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Next(reply)) => {
                    reply.send(self.navigate(false)).ok();
                }
                Ok(EngineCommand::Previous(reply)) => {
                    reply.send(self.previous()).ok();
                }
                Ok(EngineCommand::Seek { position_ms, reply }) => {
                    reply.send(self.seek(position_ms)).ok();
                }
                Ok(EngineCommand::Volume { volume, reply }) => {
                    self.snapshot.volume = volume;
                    self.shared
                        .volume_bits
                        .store(volume.to_bits(), Ordering::Release);
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Muted { muted, reply }) => {
                    self.snapshot.muted = muted;
                    self.shared.muted.store(muted, Ordering::Release);
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::ShuffleStyle {
                    style,
                    recent,
                    reply,
                }) => {
                    self.cancel_prebuffer();
                    self.navigator.set_style(style);
                    self.recent_plays = Some(recent);
                    self.refresh_shuffle_hints();
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Shuffle { shuffle, reply }) => {
                    self.cancel_prebuffer();
                    self.snapshot.shuffle = shuffle;
                    self.navigator.set_modes(shuffle, self.snapshot.repeat);
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Repeat { repeat, reply }) => {
                    self.cancel_prebuffer();
                    self.snapshot.repeat = repeat;
                    self.navigator.set_modes(self.snapshot.shuffle, repeat);
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Snapshot(reply)) => {
                    self.refresh_position();
                    reply.send(Ok(self.snapshot.clone())).ok();
                }
                Ok(EngineCommand::QueuedIds(reply)) => {
                    let ids = self
                        .queue
                        .iter()
                        .map(|track| track.summary.id.clone())
                        .collect();
                    reply.send(Ok(ids)).ok();
                }
                Ok(EngineCommand::SyncQueue {
                    entries,
                    current,
                    reply,
                }) => {
                    reply.send(self.sync_queue(entries, current)).ok();
                }
                Ok(EngineCommand::Devices(reply)) => {
                    reply.send(self.backend.devices()).ok();
                }
                Ok(EngineCommand::SetDevice { device_id, reply }) => {
                    reply.send(self.set_device(device_id)).ok();
                }
                Ok(EngineCommand::RecoverOutput { resume, reply }) => {
                    if resume
                        && self.recovery.is_none()
                        && self.output_rebuilt_while_paused
                        && self.snapshot.track.is_some()
                    {
                        // Android route invalidation (for example a phone call)
                        // already forced a disconnect recovery while paused. The
                        // output is new; rebuilding it again on focus gain would
                        // cancel the decoder the recovery just opened.
                        self.output_rebuilt_while_paused = false;
                        self.apply_resume();
                    } else {
                        self.begin_recovery_with_resume(
                            "Android audio route changed after an audio-focus transition",
                            Some(resume),
                            false,
                        );
                    }
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::Gapless { enabled, reply }) => {
                    self.gapless = enabled;
                    self.snapshot.gapless = enabled;
                    if !enabled {
                        self.cancel_prebuffer();
                    }
                    reply.send(Ok(self.publish())).ok();
                }
                Ok(EngineCommand::AudioSettings {
                    mut settings,
                    reply,
                }) => {
                    if !settings.sanitize() {
                        reply
                            .send(Err(AppError::invalid_input(
                                "Audio settings contain a non-finite value",
                            )))
                            .ok();
                    } else {
                        let frames = u64::from(settings.crossfade_ms)
                            .saturating_mul(u64::from(self.config.sample_rate))
                            / 1_000;
                        self.shared
                            .crossfade_frames
                            .store(frames, Ordering::Release);
                        *self.audio_settings.write().expect("audio settings lock") = settings;
                        reply.send(Ok(settings)).ok();
                    }
                }
                Ok(EngineCommand::Shutdown) => shutting_down = true,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => shutting_down = true,
            }
            self.pump_decoder();
            self.drive_recovery();
            self.open_pending_reopen();
            self.handoff_producer();
            self.check_output_ack_timeout();
            self.refresh_position();
            if self.snapshot.status == PlaybackStatus::Playing
                && self.last_position_event.elapsed() >= Duration::from_millis(500)
            {
                self.sink.send(PlayerEvent::Position {
                    position_ms: self.snapshot.position_ms,
                    duration_ms: self.snapshot.duration_ms,
                });
                self.last_position_event = std::time::Instant::now();
            }
            if let Ok(BackendEvent::Disconnected(reason)) = self.backend_events.try_recv() {
                if self.snapshot.track.is_none() {
                    // The idle output can die while the phone sleeps or another
                    // app holds the audio route. Rebuild it now so the next play
                    // has a live callback instead of waiting for an ack timeout.
                    tracing::debug!(%reason, "idle audio output disconnected; rebuilding idle output");
                    self.restore_idle_output();
                } else {
                    self.begin_recovery(&reason);
                }
            }
        }
        self.stop();

        self.backend.stop();
    }

    /// Enter bounded recovery without blocking the command loop. The actual
    /// attempts are driven from `drive_recovery`, which leaves the worker free
    /// to answer commands between attempts.
    /// Resume playback on the existing output after a pause or a focus return.
    fn apply_resume(&mut self) {
        if let Some(state) = self.recovery.as_mut() {
            state.was_playing = true;
        }
        if self.snapshot.track.is_some() {
            self.shared.playing.store(true, Ordering::Release);
            self.snapshot.status =
                if self.shared.active_generation.load(Ordering::Acquire) == self.generation {
                    PlaybackStatus::Playing
                } else {
                    PlaybackStatus::Buffering
                };
        }
    }

    fn begin_recovery(&mut self, reason: &str) {
        // CPAL's stream-error callback is broader than physical device loss.
        // Recover quietly first; notify only if the active output actually
        // changes or recovery ultimately fails.
        self.begin_recovery_with_resume(reason, None, false);
    }

    fn begin_recovery_with_resume(
        &mut self,
        reason: &str,
        resume_override: Option<bool>,
        report_error: bool,
    ) {
        if let Some(recovery) = self.recovery.as_mut() {
            if let Some(resume) = resume_override {
                recovery.was_playing = resume && self.snapshot.track.is_some();
            }
            return;
        }
        if self.snapshot.track.is_none() {
            return;
        }
        let position_ms =
            if self.shared.prepared_generation.load(Ordering::Acquire) == self.generation {
                self.shared.position_ms(self.config.sample_rate)
            } else {
                self.snapshot.position_ms
            };
        let was_playing = resume_override.unwrap_or_else(|| {
            self.shared.playing.load(Ordering::Acquire) && self.snapshot.track.is_some()
        });
        self.shared.playing.store(false, Ordering::Release);
        // A remote decoder may be blocked inside an HTTP body read. Cancel its
        // agent before replacing the ring, otherwise the decoder thread cannot
        // consume the new producer handoff until the network read times out.
        self.replace_active_cancel();
        self.cancel_prebuffer();
        self.awaiting_output_ack_since = None;
        self.output_ack_recovery_attempted = true;
        self.generation = self.generation.wrapping_add(1).max(1);
        self.shared
            .generation
            .store(self.generation, Ordering::Release);
        self.shared.active_generation.store(0, Ordering::Release);
        self.shared.prepared_generation.store(0, Ordering::Release);
        self.shared.finished_generation.store(0, Ordering::Release);
        self.shared.starved_generation.store(0, Ordering::Release);
        self.pending = false;
        self.decoder_eof = false;
        self.finished = false;
        self.reopen = None;
        self.backend.stop();
        // The old callback may have observed the generation change just before
        // stop() completed. Discard that stale acknowledgement so only the
        // replacement stream can mark this generation ready.
        self.shared.prepared_generation.store(0, Ordering::Release);
        // A dying device fires several errors in a burst. Forget the rest, or
        // each one starts another recovery right after this one succeeds.
        while self.backend_events.try_recv().is_ok() {}
        tracing::warn!(%reason, "audio output failed; recovering playback");

        let (producer, consumer) = RingBuffer::new(RING_FRAMES);
        self.ring_producer = Some(producer);
        self.handoff_producer();

        self.snapshot.position_ms = position_ms;
        self.snapshot.status = if was_playing {
            PlaybackStatus::Buffering
        } else {
            PlaybackStatus::Paused
        };
        if report_error {
            self.sink
                .send(PlayerEvent::Error(AppError::audio_device_lost(
                    "Playback will resume on the next working output.",
                )));
        }
        self.recovery = Some(RecoveryState {
            reason: reason.to_owned(),
            attempts: 0,
            next_attempt: Instant::now(),
            position_ms,
            was_playing,
            consumer: Some(consumer),
        });
    }

    /// Move the replacement ring producer to the decoder thread. Kept
    /// non-blocking: if the bounded job queue is briefly full, the next loop
    /// iteration retries before the recovery attempt starts.
    fn handoff_producer(&mut self) {
        let Some(producer) = self.ring_producer.take() else {
            return;
        };
        match self.jobs.push(DecodeJob::ReplaceProducer(producer)) {
            Ok(()) => {}
            Err(DecodeJob::ReplaceProducer(producer)) => self.ring_producer = Some(producer),
            Err(_) => {}
        }
    }

    fn drive_recovery(&mut self) {
        let Some(state) = &self.recovery else {
            return;
        };
        if Instant::now() < state.next_attempt {
            return;
        }
        let attempt = state.attempts.saturating_add(1);
        let position_ms = state.position_ms;
        let was_playing = state.was_playing;
        let requested = self.requested_device.clone();
        // The producer handoff must have reached the decoder before a new
        // stream starts consuming, otherwise it would attach to the old ring.
        self.handoff_producer();
        if self.ring_producer.is_some() {
            return;
        }

        let mut fallback_to_default = false;
        let mut config = match requested.as_deref() {
            Some(id) => match self.backend.configure(Some(id)) {
                Ok(config) => Some(config),
                Err(_) => {
                    fallback_to_default = true;
                    None
                }
            },
            None => None,
        };
        if config.is_none() {
            match self.backend.configure(None) {
                Ok(configured) => config = Some(configured),
                Err(error) => {
                    self.recovery_failed(attempt, error.to_string());
                    return;
                }
            }
        }
        let Some(config) = config else {
            self.recovery_failed(attempt, "no audio output could be configured".into());
            return;
        };
        let Some(consumer) = self
            .recovery
            .as_mut()
            .and_then(|state| state.consumer.take())
        else {
            self.abort_recovery("The audio output kept ownership of the playback stream");
            return;
        };
        let device = if fallback_to_default {
            None
        } else {
            requested.as_deref()
        };
        match self.backend.start(
            config,
            consumer,
            Arc::clone(&self.shared),
            device,
            self.backend_event_sender.clone(),
        ) {
            Ok(()) => self.recovery_succeeded(
                attempt,
                fallback_to_default && requested.is_some(),
                position_ms,
                was_playing,
                config,
            ),
            Err(error) => {
                // CPAL parks the consumer before it fails, so reclaim it for
                // the next attempt instead of dropping a ring the decoder uses.
                if let Some(consumer) = self.backend.take_consumer() {
                    if let Some(state) = self.recovery.as_mut() {
                        state.consumer = Some(consumer);
                    }
                }
                self.recovery_failed(attempt, error.to_string());
            }
        }
    }

    fn recovery_succeeded(
        &mut self,
        attempts: u8,
        fell_back_to_default: bool,
        position_ms: u64,
        was_playing: bool,
        config: OutputConfig,
    ) {
        self.recovery = None;
        self.config = config;
        let previous_device_id = self
            .snapshot
            .output_device
            .as_ref()
            .map(|device| device.id.as_str());
        let active_device = self.backend.active_device();
        let active_device_id = active_device.as_ref().map(|device| device.id.as_str());
        let output_changed = previous_device_id != active_device_id;
        self.snapshot.output_device = active_device;
        self.snapshot.position_ms = position_ms;
        self.snapshot.status = if was_playing {
            PlaybackStatus::Buffering
        } else {
            PlaybackStatus::Paused
        };
        self.pending = true;
        self.decoder_eof = false;
        self.finished = false;
        self.shared
            .seek_offset_ms
            .store(position_ms, Ordering::Release);
        self.shared.active_generation.store(0, Ordering::Release);
        // Do not clear prepared_generation here: backend.start() may already
        // have run the first callback and acknowledged this generation. Clearing
        // it after start would lose that one-shot acknowledgement forever.
        self.shared.finished_generation.store(0, Ordering::Release);
        self.shared.starved_generation.store(0, Ordering::Release);
        self.shared.playing.store(was_playing, Ordering::Release);
        self.awaiting_output_ack_since = Some(Instant::now());
        self.output_rebuilt_while_paused = !was_playing;
        // Reopen at the consumed position rather than trusting the decoder,
        // which may already have buffered frames from before the failure.
        self.reopen = self
            .navigator
            .current()
            .and_then(|index| self.queue.get(index))
            .map(|track| (track.clone(), position_ms, !was_playing));
        tracing::info!(
            attempts,
            fell_back_to_default,
            output_changed,
            "audio output recovered"
        );
        if output_changed {
            self.sink
                .send(PlayerEvent::Error(AppError::audio_device_lost(
                    "The audio output changed. Veyra resumed playback on another available output.",
                )));
        }
        self.publish();
    }

    fn recovery_failed(&mut self, attempt: u8, error: String) {
        if attempt >= RECOVERY_ATTEMPTS {
            let reason = self
                .recovery
                .as_ref()
                .map_or_else(String::new, |state| state.reason.clone());
            self.recovery = None;
            self.reopen = None;
            self.sink
                .send(PlayerEvent::Error(AppError::audio_device_lost(format!(
                    "Audio output recovery failed after {attempt} attempts ({reason}): {error}"
                ))));
            // Never fake success: the engine returns to Idle with no track and
            // remains usable for a fresh play on a working output.
            self.stop();
            // Leave a healthy default stream running (idle) so the next play
            // does not depend on a later device error to rebuild it.
            self.restore_idle_output();
            self.publish();
            return;
        }
        if let Some(state) = self.recovery.as_mut() {
            state.attempts = attempt;
            state.next_attempt =
                Instant::now() + RECOVERY_BACKOFF[usize::from(attempt.saturating_sub(1))];
        }
    }

    fn abort_recovery(&mut self, message: &str) {
        self.recovery = None;
        self.reopen = None;
        self.sink
            .send(PlayerEvent::Error(AppError::audio_device_lost(message)));
        self.stop();
        self.publish();
    }

    /// After an exhausted recovery, bring the default output back up in an
    /// idle state so a later `play` has a live stream to start decoding into.
    fn restore_idle_output(&mut self) {
        // Drop errors queued by the dying stream so they cannot rebuild the
        // fresh idle output in a burst loop.
        while self.backend_events.try_recv().is_ok() {}
        let (producer, consumer) = RingBuffer::new(RING_FRAMES);
        self.ring_producer = Some(producer);
        self.handoff_producer();
        let Ok(config) = self.backend.configure(None) else {
            return;
        };
        if self
            .backend
            .start(
                config,
                consumer,
                Arc::clone(&self.shared),
                None,
                self.backend_event_sender.clone(),
            )
            .is_ok()
        {
            self.config = config;
            self.snapshot.output_device = self.backend.active_device();
            self.shared.playing.store(false, Ordering::Release);
            self.output_rebuilt_while_paused = false;
        }
    }

    /// The decoder may only open after the fresh callback has acknowledged the
    /// generation. This poll runs on the worker thread and never blocks.
    fn open_pending_reopen(&mut self) {
        let Some((track, seek_ms, force)) = self.reopen.clone() else {
            return;
        };
        if self.shared.prepared_generation.load(Ordering::Acquire) != self.generation {
            return;
        }
        // The callback has acknowledged the new generation. Reuse the fresh
        // cancellation token installed by begin()/begin_recovery(); replacing
        // it here would cancel the token associated with the pending open.
        self.awaiting_output_ack_since = None;
        let cancel = Arc::clone(&self.active_cancel);
        let generation = self.generation;
        let first_job = DecodeJob::Open {
            generation,
            track: track.clone(),
            seek_ms,
            force,
            cancel: Arc::clone(&cancel),
        };
        if self.jobs.push(first_job).is_ok() {
            self.reopen = None;
            return;
        }

        // Rapid seeks/play requests can leave obsolete opens in the bounded
        // queue. Drop only stale Open/Prebuffer jobs, preserving producer
        // handoffs and cancellation commands, then retry on the next loop.
        let mut keep = Vec::new();
        while let Some(old) = self.jobs.pop() {
            match old {
                DecodeJob::Open { .. } | DecodeJob::Prebuffer { .. } => {}
                other => keep.push(other),
            }
        }
        for other in keep {
            self.jobs.push(other).ok();
        }
        if self
            .jobs
            .push(DecodeJob::Open {
                generation,
                track,
                seek_ms,
                force,
                cancel,
            })
            .is_ok()
        {
            self.reopen = None;
        }
    }

    fn check_output_ack_timeout(&mut self) {
        let Some(since) = self.awaiting_output_ack_since else {
            return;
        };
        if self.shared.prepared_generation.load(Ordering::Acquire) == self.generation {
            self.awaiting_output_ack_since = None;
            return;
        }
        if since.elapsed() < OUTPUT_CALLBACK_ACK_TIMEOUT {
            return;
        }
        self.awaiting_output_ack_since = None;

        if !self.output_ack_recovery_attempted {
            self.output_ack_recovery_attempted = true;
            tracing::warn!(
                generation = self.generation,
                "audio callback did not acknowledge startup in time; restarting the output once"
            );
            self.begin_recovery("audio callback did not acknowledge the playback generation");
            return;
        }

        tracing::error!(
            generation = self.generation,
            "audio callback did not acknowledge after an output restart"
        );
        self.sink
            .send(PlayerEvent::Error(AppError::audio_device_lost(
                "The audio output did not respond after it was restarted.",
            )));
        self.stop();
        self.restore_idle_output();
        self.publish();
    }

    fn set_device(&mut self, device_id: Option<String>) -> Result<PlayerSnapshot, AppError> {
        let device_id = device_id.filter(|id| !id.is_empty());
        // A device change may change the output sample rate; never carry a
        // decoder prebuffered for the previous format across the switch.
        self.cancel_prebuffer();
        // Validate before disturbing the existing stream. `NOT_FOUND` is part of
        // the public IPC contract and means the selection was not applied.
        let next_config = self.backend.configure(device_id.as_deref())?;
        let was_playing =
            self.shared.playing.load(Ordering::Acquire) && self.snapshot.track.is_some();
        let position_ms = self.shared.position_ms(self.config.sample_rate);
        self.shared.playing.store(false, Ordering::Release);
        let consumer = self.backend.take_consumer().ok_or_else(|| {
            AppError::unavailable("The current audio output could not be replaced")
        })?;
        let old_device = self.snapshot.output_device.clone();
        let old_config = self.config;
        // Reset before start(): the new callback can run immediately. Resetting
        // prepared_generation after start() can erase its only acknowledgement.
        self.shared.active_generation.store(0, Ordering::Release);
        self.shared.prepared_generation.store(0, Ordering::Release);
        self.awaiting_output_ack_since = self.snapshot.track.as_ref().map(|_| Instant::now());
        self.output_ack_recovery_attempted = false;
        match self.backend.start(
            next_config,
            consumer,
            Arc::clone(&self.shared),
            device_id.as_deref(),
            self.backend_event_sender.clone(),
        ) {
            Ok(()) => {
                self.config = next_config;
                if let Some(persist) = &self.persist_device {
                    if let Err(error) = persist(device_id.as_deref()) {
                        self.snapshot.status = PlaybackStatus::Paused;
                        self.snapshot.output_device = self.backend.active_device();
                        self.publish();
                        return Err(error);
                    }
                }
                self.requested_device = device_id;
            }
            Err(error) => {
                // The consumer remains owned by the backend after a failed start.
                // Reclaim it and attempt to restore the previous stream before
                // returning the original selection error.
                if let Some(consumer) = self.backend.take_consumer() {
                    if self
                        .backend
                        .start(
                            old_config,
                            consumer,
                            Arc::clone(&self.shared),
                            old_device.as_ref().map(|device| device.id.as_str()),
                            self.backend_event_sender.clone(),
                        )
                        .is_err()
                    {
                        self.shared.playing.store(false, Ordering::Release);
                        self.snapshot.status = PlaybackStatus::Paused;
                        self.sink
                            .send(PlayerEvent::Error(AppError::audio_device_lost(
                            "The previous audio output could not be restored after a failed switch",
                        )));
                    }
                }
                self.shared.playing.store(false, Ordering::Release);
                return Err(error);
            }
        }
        while self.backend_events.try_recv().is_ok() {}
        self.pending = true;
        self.decoder_eof = false;
        self.shared
            .seek_offset_ms
            .store(position_ms, Ordering::Release);
        self.shared.active_generation.store(0, Ordering::Release);
        self.shared.playing.store(was_playing, Ordering::Release);
        self.snapshot.position_ms = position_ms;
        self.snapshot.output_device = self.backend.active_device();
        self.snapshot.status = if was_playing {
            PlaybackStatus::Buffering
        } else if self.snapshot.track.is_some() {
            PlaybackStatus::Paused
        } else {
            PlaybackStatus::Idle
        };
        Ok(self.publish())
    }

    fn play(
        &mut self,
        tracks: Vec<PlaybackTrack>,
        index: usize,
    ) -> Result<PlayerSnapshot, AppError> {
        self.queue = tracks;
        self.navigator.set_queue(self.queue.len(), Some(index));
        self.refresh_shuffle_hints();
        let track = self
            .queue
            .get(index)
            .cloned()
            .ok_or_else(|| AppError::invalid_input("Queue position is out of range"))?;
        self.begin(track, 0)?;
        Ok(self.publish())
    }

    /// Applies a queue edit made while something is playing. The playing track
    /// is found again by id so it keeps playing; the upcoming order, and the
    /// gapless standby, follow the edited queue. When idle nothing is held, so
    /// the next play reads the saved queue anyway.
    fn sync_queue(
        &mut self,
        entries: Vec<(String, Option<PlaybackTrack>)>,
        saved_current: Option<usize>,
    ) -> Result<PlayerSnapshot, AppError> {
        let Some(old_index) = self.navigator.current() else {
            return Ok(self.publish());
        };
        let Some(playing) = self.queue.get(old_index).cloned() else {
            return Ok(self.publish());
        };
        let mut old_by_id: std::collections::HashMap<String, PlaybackTrack> =
            std::collections::HashMap::with_capacity(self.queue.len());
        for track in &self.queue {
            old_by_id
                .entry(track.summary.id.clone())
                .or_insert_with(|| track.clone());
        }
        let mut next_queue: Vec<PlaybackTrack> = Vec::with_capacity(entries.len());
        // Position each kept track had in the saved queue (entries may be skipped).
        let mut origins: Vec<usize> = Vec::with_capacity(entries.len());
        for (position, (id, fresh)) in entries.into_iter().enumerate() {
            let track = fresh.or_else(|| old_by_id.get(&id).cloned());
            if let Some(track) = track {
                next_queue.push(track);
                origins.push(position);
            }
        }
        let playing_id = playing.summary.id.clone();
        let matches: Vec<usize> = next_queue
            .iter()
            .enumerate()
            .filter(|(_, track)| track.summary.id == playing_id)
            .map(|(index, _)| index)
            .collect();
        let saved = saved_current
            .and_then(|saved| origins.iter().position(|origin| *origin == saved))
            .filter(|index| matches.contains(index));
        let current = saved.or_else(|| {
            matches
                .iter()
                .copied()
                .min_by_key(|index| index.abs_diff(old_index))
        });
        let current = match current {
            Some(index) => index,
            None => {
                // The playing track was removed: let it finish, then carry on.
                next_queue.insert(0, playing);
                0
            }
        };
        self.cancel_prebuffer();
        self.queue = next_queue;
        self.navigator.set_queue(self.queue.len(), Some(current));
        self.refresh_shuffle_hints();
        self.snapshot.queue_index = Some(current);
        self.snapshot.queue_len = self.queue.len();
        self.warm_next_track();
        Ok(self.publish())
    }

    fn refresh_shuffle_hints(&mut self) {
        let recent = self
            .recent_plays
            .as_ref()
            .map_or_else(Vec::new, |load| load());
        let mut ago = std::collections::HashMap::new();
        for (position, key) in recent.into_iter().enumerate() {
            ago.entry(key).or_insert(position);
        }
        let artists = self
            .queue
            .iter()
            .map(|track| track.summary.artist.to_lowercase())
            .collect();
        let recency = self
            .queue
            .iter()
            .map(|track| {
                let key = format!("{}\u{1f}{}", track.summary.title, track.summary.artist);
                ago.get(&key.to_lowercase()).copied()
            })
            .collect();
        self.navigator.set_hints(artists, recency);
    }

    fn warm_next_track(&self) {
        let Some(index) = self.navigator.plan_next(true) else {
            return;
        };
        let Some(track) = self.queue.get(index) else {
            return;
        };
        if let TrackSource::Remote(remote) = &track.source {
            if let Some(warm) = &remote.warm {
                warm();
            }
        }
    }

    fn begin(&mut self, track: PlaybackTrack, seek_ms: u64) -> Result<(), AppError> {
        self.flush_listen();
        self.cancel_prebuffer();
        // Cancel the previous decoder immediately. In particular, this wakes a
        // remote HTTP body read before the next generation waits for the output.
        self.replace_active_cancel();
        self.recovery = None;
        self.reopen = None;
        self.warm_next_track();
        self.awaiting_output_ack_since = Some(Instant::now());
        self.output_ack_recovery_attempted = false;
        self.output_rebuilt_while_paused = false;
        self.shared.playing.store(false, Ordering::Release);
        let buffer_target_frames = if matches!(&track.source, TrackSource::Remote(_)) {
            remote_buffer_target_frames(self.config.sample_rate)
        } else {
            0
        };
        self.shared
            .buffer_target_frames
            .store(buffer_target_frames, Ordering::Release);
        self.generation = self.generation.wrapping_add(1).max(1);
        let generation = self.generation;
        self.shared.generation.store(generation, Ordering::Release);
        self.shared.started_generation.store(0, Ordering::Release);
        self.shared.active_generation.store(0, Ordering::Release);
        self.shared.seek_offset_ms.store(seek_ms, Ordering::Release);
        self.shared.finished_generation.store(0, Ordering::Release);
        self.shared.starved_generation.store(0, Ordering::Release);
        self.snapshot.status = PlaybackStatus::Buffering;
        self.snapshot.position_ms = seek_ms;
        self.snapshot.duration_ms = track.summary.duration_ms;
        self.snapshot.track = Some(track.summary.clone());
        self.snapshot.queue_index = self.navigator.current();
        self.snapshot.queue_len = self.queue.len();
        self.snapshot.source = Some("Local library".into());
        self.pending = true;
        self.decoder_eof = false;
        self.shared.playing.store(true, Ordering::Release);
        self.starved_since = None;
        self.finished = false;

        // Do not block the engine thread waiting for the OS callback. The
        // worker loop queues this decoder open as soon as the callback confirms
        // the generation. A delayed callback must not become a fake device loss.
        self.reopen = Some((track, seek_ms, false));
        Ok(())
    }

    fn stop(&mut self) {
        self.flush_listen();
        self.cancel_prebuffer();
        // Wake a decoder blocked on a remote read so Stop/Next feels instant.
        self.replace_active_cancel();
        self.shared.playing.store(false, Ordering::Release);
        self.shared.buffer_target_frames.store(0, Ordering::Release);
        self.recovery = None;
        self.reopen = None;
        self.awaiting_output_ack_since = None;
        self.output_ack_recovery_attempted = false;
        self.output_rebuilt_while_paused = false;
        self.generation = self.generation.wrapping_add(1).max(1);
        self.shared
            .generation
            .store(self.generation, Ordering::Release);
        self.pending = false;
        self.snapshot = PlayerSnapshot {
            volume: self.snapshot.volume,
            muted: self.snapshot.muted,
            shuffle: self.snapshot.shuffle,
            repeat: self.snapshot.repeat,
            gapless: self.snapshot.gapless,
            ..Default::default()
        };
        self.navigator.set_queue(0, None);
        self.queue.clear();
    }

    fn pump_decoder(&mut self) {
        while let Ok(result) = self.results.try_recv() {
            let generation = match result {
                DecodeResult::Opened { generation, .. }
                | DecodeResult::Finished { generation }
                | DecodeResult::Failed { generation, .. } => generation,
            };
            if generation != self.generation {
                // A failed prebuffer must not leave a plan that would suppress
                // the normal end-of-track advance.
                if self
                    .prebuffer
                    .as_ref()
                    .is_some_and(|plan| plan.generation == generation)
                {
                    if let DecodeResult::Failed { error, .. } = result {
                        self.sink.send(PlayerEvent::Error(error));
                        self.cancel_prebuffer();
                    }
                }
                continue;
            }
            match result {
                DecodeResult::Opened { duration_ms, .. } => {
                    self.snapshot.duration_ms = duration_ms;
                }
                DecodeResult::Finished { .. } => {
                    self.decoder_eof = true;
                }
                DecodeResult::Failed { error, .. } => {
                    self.shared.playing.store(false, Ordering::Release);
                    self.pending = false;
                    self.sink.send(PlayerEvent::Error(error));
                    // A remote URL can expire or fail to resolve. Do not stall
                    // the queue: skip that entry once and try the next one.
                    let failed_remote = self
                        .snapshot
                        .queue_index
                        .and_then(|index| self.queue.get(index))
                        .is_some_and(|track| matches!(track.source, TrackSource::Remote(_)));
                    if failed_remote {
                        if let Some(next) = self.navigator.next(true) {
                            if let Some(track) = self.queue.get(next).cloned() {
                                if self.begin(track, 0).is_ok() {
                                    self.publish();
                                    continue;
                                }
                            }
                        }
                    }
                    self.snapshot.status = PlaybackStatus::Paused;
                    self.publish();
                }
            }
        }
        // The callback adopts a prebuffered frame only after the current
        // track's final frame was consumed. That is the exact gapless boundary.
        if let Some(plan) = &self.prebuffer {
            if self.shared.active_generation.load(Ordering::Acquire) == plan.generation {
                let plan = self.prebuffer.take().expect("checked prebuffer");
                self.adopt_prebuffered(plan);
            }
        }
        if self.pending && self.shared.active_generation.load(Ordering::Acquire) == self.generation
        {
            self.pending = false;
            self.starved_since = None;
            self.snapshot.status = if self.shared.playing.load(Ordering::Acquire) {
                PlaybackStatus::Playing
            } else {
                PlaybackStatus::Paused
            };
            self.last_position_event = std::time::Instant::now();
            self.publish();
        }
        if self.snapshot.status == PlaybackStatus::Playing
            && self.shared.started_generation.load(Ordering::Acquire) == self.generation
        {
            self.refresh_position();
            // The engine polls on a 20 ms cadence, so the first callback can
            // consume audio before this worker observes `started_generation`.
            // Start from the generation's seek offset and advance using the
            // callback's audible-frame counter; this includes every audible
            // frame from the beginning (including very short tracks) without
            // counting frames rendered while muted.
            let listen_start_ms = self.shared.seek_offset_ms.load(Ordering::Acquire);
            let listen_position_ms = self.shared.audible_position_ms(self.config.sample_rate);
            if !self.listen.active() {
                if let Some(track) = &self.snapshot.track {
                    self.listen.start(track, listen_start_ms);
                }
            }
            if let Some(report) = self.listen.advance(listen_position_ms, true) {
                self.emit_play(&report);
            }
        }
        if !self.finished
            && self.shared.playing.load(Ordering::Acquire)
            && self.shared.starved_generation.load(Ordering::Acquire) == self.generation
        {
            let since = self
                .starved_since
                .get_or_insert_with(std::time::Instant::now);
            if since.elapsed() >= Duration::from_millis(100) && !self.pending {
                let current_target = self.shared.buffer_target_frames.load(Ordering::Acquire);
                let next_target = next_remote_buffer_target_frames(current_target);
                if next_target > current_target {
                    self.shared
                        .buffer_target_frames
                        .store(next_target, Ordering::Release);
                    tracing::debug!(
                        previous_buffer_ms = current_target.saturating_mul(1_000)
                            / u64::from(self.config.sample_rate.max(1)),
                        next_buffer_ms = next_target.saturating_mul(1_000)
                            / u64::from(self.config.sample_rate.max(1)),
                        "increased remote prebuffer after sustained underrun"
                    );
                }
                self.pending = true;
                self.snapshot.status = PlaybackStatus::Buffering;
                self.publish();
            }
        } else {
            self.starved_since = None;
        }
        // Prebuffer only inside the final seconds so a long track does not
        // hold a second decoder open indefinitely. Repeat-one plans the same
        // index, which is exactly the seamless loop case.
        if self.gapless
            && self.prebuffer.is_none()
            && self.snapshot.status == PlaybackStatus::Playing
            && self.snapshot.track.is_some()
            && self.shared.active_generation.load(Ordering::Acquire) == self.generation
            && self.snapshot.duration_ms > 0
            && self
                .snapshot
                .position_ms
                .saturating_add(3_000)
                .ge(&self.snapshot.duration_ms)
        {
            self.schedule_prebuffer();
        }
        let output_completed =
            self.shared.finished_generation.load(Ordering::Acquire) == self.generation;
        if !self.finished && output_completed {
            let waiting_for_boundary = if self.prebuffer.is_some() {
                let since = self
                    .gapless_fallback_since
                    .get_or_insert_with(std::time::Instant::now);
                since.elapsed() < Duration::from_millis(250)
            } else {
                false
            };
            if waiting_for_boundary {
                return;
            }
            if self.prebuffer.is_some() {
                // The prebuffer never reached the callback; fall back to the
                // ordinary drained track change rather than stalling.
                self.cancel_prebuffer();
            }
            self.finished = true;
            if let Some(next) = self.navigator.next(true) {
                if let Some(track) = self.queue.get(next).cloned() {
                    let _ = self.begin(track, 0);
                }
            } else {
                self.shared.playing.store(false, Ordering::Release);
                self.snapshot.status = PlaybackStatus::Paused;
                self.publish();
                self.sink.send(PlayerEvent::QueueEnded {
                    track: self.snapshot.track.clone(),
                });
            }
        } else {
            self.gapless_fallback_since = None;
        }
    }

    fn schedule_prebuffer(&mut self) {
        let Some(index) = self.navigator.plan_next(true) else {
            return;
        };
        let Some(track) = self.queue.get(index).cloned() else {
            return;
        };
        let generation = self.generation.wrapping_add(1).max(1);
        let cancel = self.replace_prebuffer_cancel();
        self.shared
            .prebuffer_generation
            .store(generation, Ordering::Release);
        if self
            .jobs
            .push(DecodeJob::Prebuffer {
                generation,
                track: track.clone(),
                seek_ms: 0,
                cancel,
            })
            .is_ok()
        {
            self.prebuffer = Some(PrebufferPlan {
                generation,
                index,
                track,
            });
        } else {
            self.shared.prebuffer_generation.store(0, Ordering::Release);
        }
    }

    fn cancel_prebuffer(&mut self) {
        let had_plan = self.prebuffer.take().is_some();
        self.shared.prebuffer_generation.store(0, Ordering::Release);
        if had_plan {
            // A standby open may be blocked in its first HTTP range request.
            // Cancel only its token; the active stream keeps its own.
            self.replace_prebuffer_cancel();
            self.jobs.push(DecodeJob::CancelPrebuffer).ok();
        }
    }

    fn replace_active_cancel(&mut self) -> Arc<CancelSignal> {
        self.active_cancel.cancel();
        let cancel = Arc::new(CancelSignal::new());
        self.active_cancel = Arc::clone(&cancel);
        cancel
    }

    fn replace_prebuffer_cancel(&mut self) -> Arc<CancelSignal> {
        self.prebuffer_cancel.cancel();
        let cancel = Arc::new(CancelSignal::new());
        self.prebuffer_cancel = Arc::clone(&cancel);
        cancel
    }

    fn adopt_prebuffered(&mut self, plan: PrebufferPlan) {
        self.flush_listen();
        // The standby becomes the active stream, so its cancellation token
        // moves with it. The old active stream is already at EOF.
        self.active_cancel = Arc::clone(&self.prebuffer_cancel);
        self.prebuffer_cancel = Arc::new(CancelSignal::new());
        self.shared
            .generation
            .store(plan.generation, Ordering::Release);
        self.shared.prebuffer_generation.store(0, Ordering::Release);
        self.generation = plan.generation;
        self.navigator.commit_next(plan.index);
        self.snapshot.track = Some(plan.track.summary.clone());
        self.snapshot.queue_index = Some(plan.index);
        self.snapshot.queue_len = self.queue.len();
        self.snapshot.position_ms = 0;
        self.snapshot.duration_ms = plan.track.summary.duration_ms;
        self.snapshot.status = if self.shared.playing.load(Ordering::Acquire) {
            PlaybackStatus::Playing
        } else {
            PlaybackStatus::Paused
        };
        self.pending = false;
        self.decoder_eof = false;
        self.finished = false;
        self.starved_since = None;
        self.gapless_fallback_since = None;
        self.last_position_event = std::time::Instant::now();
        self.warm_next_track();
        self.publish();
    }

    fn navigate(&mut self, automatic: bool) -> Result<PlayerSnapshot, AppError> {
        let next = self
            .navigator
            .next(automatic)
            .ok_or_else(|| AppError::unavailable("No next track is available"))?;
        let track = self
            .queue
            .get(next)
            .cloned()
            .ok_or_else(|| AppError::internal("Queue navigation is inconsistent"))?;
        self.begin(track, 0)?;
        Ok(self.publish())
    }

    fn previous(&mut self) -> Result<PlayerSnapshot, AppError> {
        if self.snapshot.position_ms > 3_000 {
            return self.seek(0);
        }
        let previous = self
            .navigator
            .previous()
            .ok_or_else(|| AppError::unavailable("No previous track is available"))?;
        let track = self
            .queue
            .get(previous)
            .cloned()
            .ok_or_else(|| AppError::internal("Queue navigation is inconsistent"))?;
        self.begin(track, 0)?;
        Ok(self.publish())
    }

    fn seek(&mut self, position_ms: u64) -> Result<PlayerSnapshot, AppError> {
        let track = self
            .queue
            .get(
                self.navigator
                    .current()
                    .ok_or_else(|| AppError::unavailable("No track is loaded"))?,
            )
            .cloned()
            .ok_or_else(|| AppError::internal("Queue navigation is inconsistent"))?;
        let position_ms = if self.snapshot.duration_ms > 0 {
            position_ms.min(self.snapshot.duration_ms)
        } else {
            position_ms
        };
        self.begin(track, position_ms)?;
        Ok(self.publish())
    }

    /// Reports the final listening time of the song that is ending, if any.
    fn flush_listen(&mut self) {
        if let Some(report) = self.listen.finish() {
            self.emit_play(&report);
        }
    }

    fn emit_play(&self, report: &PlayReport) {
        if let Some(record) = &self.record_play {
            record(report);
        }
    }

    fn refresh_position(&mut self) {
        // Until the callback acknowledges the current generation it may still
        // be reporting counters from the previous stream, so a newly started
        // track or seek must report its requested position instead.
        if self.snapshot.track.is_none() || self.pending {
            return;
        }
        self.snapshot.position_ms = self
            .shared
            .position_ms(self.config.sample_rate)
            .min(self.snapshot.duration_ms.max(self.snapshot.position_ms));
    }

    fn publish(&mut self) -> PlayerSnapshot {
        self.refresh_position();
        let snapshot = self.snapshot.clone();
        self.sink
            .send(PlayerEvent::State(Box::new(snapshot.clone())));
        snapshot
    }
}

struct DecoderStream {
    generation: u64,
    decoder: Box<dyn AudioDecoderWorker>,
    seek_ms: u64,
    decoded_frames: u64,
    force: bool,
    buffer_target_frames: u64,
    /// Per-generation filter state, so a seek or track change never leaks EQ
    /// history into the next song.
    dsp: DspChain,
}

impl DecoderStream {
    fn new(
        generation: u64,
        decoder: Box<dyn AudioDecoderWorker>,
        seek_ms: u64,
        force: bool,
        replaygain: super::dsp::ReplayGain,
        buffer_target_frames: u64,
    ) -> Self {
        let dsp = DspChain::new(decoder.output_rate(), decoder.channels(), replaygain);
        Self {
            generation,
            decoder,
            seek_ms,
            decoded_frames: 0,
            force,
            buffer_target_frames,
            dsp,
        }
    }
}

struct PendingChunk {
    samples: Vec<f32>,
    frame: usize,
}

enum DecodeStep {
    Chunk(PendingChunk),
    Eof {
        generation: u64,
        decoded_frames: u64,
    },
    Error {
        generation: u64,
        error: AppError,
    },
    Empty,
    Idle,
}

#[allow(clippy::too_many_arguments)]
fn spawn_decoder_open(
    factory: DecoderFactory,
    outcomes: mpsc::Sender<OpenedStream>,
    kind: OpenKind,
    generation: u64,
    track: PlaybackTrack,
    seek_ms: u64,
    force: bool,
    cancel: Arc<CancelSignal>,
    config: OutputConfig,
) {
    let local_path = track.source.local_path().map(Path::to_path_buf);
    let buffer_target_frames = if matches!(&track.source, TrackSource::Remote(_)) {
        remote_buffer_target_frames(config.sample_rate)
    } else {
        0
    };
    let sender = outcomes.clone();
    let spawned = thread::Builder::new()
        .name("veyra-decoder-open".into())
        .spawn(move || {
            let replaygain = local_path
                .as_deref()
                .map(replaygain_for)
                .unwrap_or_default();
            let result = factory(
                &track.source,
                config.sample_rate,
                config.channels,
                seek_ms,
                cancel,
            )
            .map(|decoder| {
                let duration_ms = decoder.duration_ms();
                (decoder, duration_ms)
            });
            let _ = sender.send(OpenedStream {
                kind,
                generation,
                seek_ms,
                force,
                replaygain,
                buffer_target_frames,
                result,
            });
        });
    if let Err(error) = spawned {
        let _ = outcomes.send(OpenedStream {
            kind,
            generation,
            seek_ms,
            force,
            replaygain: ReplayGain::default(),
            buffer_target_frames,
            result: Err(AppError::internal(format!(
                "Could not start the decoder worker: {error}"
            ))),
        });
    }
}

// The decoder thread owns the queue, producer, shared counters and DSP settings;
// container opening and remote URL resolution run on short-lived opener threads
// so skipping never waits behind a slow previous open.
#[allow(clippy::too_many_arguments)]
fn decoder_worker(
    jobs: Arc<ArrayQueue<DecodeJob>>,
    results: mpsc::SyncSender<DecodeResult>,
    open_results: mpsc::Receiver<OpenedStream>,
    open_sender: mpsc::Sender<OpenedStream>,
    factory: DecoderFactory,
    stop: Arc<AtomicBool>,
    shared: Arc<StreamShared>,
    audio_settings: Arc<RwLock<AudioSettings>>,
    mut producer: Producer<AudioFrame>,
    config: OutputConfig,
) {
    let mut active: Option<DecoderStream> = None;
    let mut standby: Option<DecoderStream> = None;
    let mut pending_chunk: Option<PendingChunk> = None;
    let mut active_eof = false;
    let mut spectrum = SpectrumSmoother::new();
    while !stop.load(Ordering::Acquire) {
        while let Some(job) = jobs.pop() {
            match job {
                DecodeJob::ReplaceProducer(new_producer) => producer = new_producer,
                DecodeJob::CancelPrebuffer => standby = None,
                DecodeJob::Prebuffer {
                    generation,
                    track,
                    seek_ms,
                    cancel,
                } => {
                    if !cancel.is_cancelled()
                        && shared.prebuffer_generation.load(Ordering::Acquire) == generation
                        && shared.generation.load(Ordering::Acquire) != generation
                    {
                        spawn_decoder_open(
                            Arc::clone(&factory),
                            open_sender.clone(),
                            OpenKind::Prebuffer,
                            generation,
                            track,
                            seek_ms,
                            false,
                            cancel,
                            config,
                        );
                    }
                }
                DecodeJob::Open {
                    generation,
                    track,
                    seek_ms,
                    force,
                    cancel,
                } => {
                    if !cancel.is_cancelled()
                        && generation == shared.generation.load(Ordering::Acquire)
                        && shared.prepared_generation.load(Ordering::Acquire) == generation
                    {
                        // A new active open supersedes the previous EOF state.
                        active_eof = false;
                        pending_chunk = None;
                        spawn_decoder_open(
                            Arc::clone(&factory),
                            open_sender.clone(),
                            OpenKind::Active,
                            generation,
                            track,
                            seek_ms,
                            force,
                            cancel,
                            config,
                        );
                    }
                }
            }
        }

        while let Ok(opened) = open_results.try_recv() {
            match opened.kind {
                OpenKind::Active => {
                    // A newer play/seek makes this result stale; discard it
                    // without touching the stream that replaced it.
                    if opened.generation == shared.generation.load(Ordering::Acquire)
                        && shared.prepared_generation.load(Ordering::Acquire) == opened.generation
                    {
                        match opened.result {
                            Ok((decoder, duration_ms)) => {
                                // Pause can arrive between the engine queueing
                                // this open and its result arriving. Still open
                                // and prebuffer so a later resume has a decoder.
                                let force = opened.force || !shared.playing.load(Ordering::Acquire);
                                shared
                                    .buffer_target_frames
                                    .store(opened.buffer_target_frames, Ordering::Release);
                                let total_frames = duration_ms
                                    .saturating_mul(u64::from(decoder.output_rate()))
                                    / 1_000;
                                shared.track_frames.store(total_frames, Ordering::Release);
                                results
                                    .try_send(DecodeResult::Opened {
                                        generation: opened.generation,
                                        duration_ms,
                                    })
                                    .ok();
                                active = Some(DecoderStream::new(
                                    opened.generation,
                                    decoder,
                                    opened.seek_ms,
                                    force,
                                    opened.replaygain,
                                    opened.buffer_target_frames,
                                ));
                                if standby.as_ref().is_some_and(|stream| {
                                    stream.generation
                                        != shared.prebuffer_generation.load(Ordering::Acquire)
                                }) {
                                    standby = None;
                                }
                                pending_chunk = None;
                                active_eof = false;
                            }
                            Err(error) => {
                                active = None;
                                standby = None;
                                pending_chunk = None;
                                active_eof = false;
                                results
                                    .try_send(DecodeResult::Failed {
                                        generation: opened.generation,
                                        error,
                                    })
                                    .ok();
                            }
                        }
                    }
                }
                OpenKind::Prebuffer => {
                    if opened.generation == shared.prebuffer_generation.load(Ordering::Acquire)
                        && shared.generation.load(Ordering::Acquire) != opened.generation
                    {
                        match opened.result {
                            Ok((decoder, duration_ms)) => {
                                let stream = DecoderStream::new(
                                    opened.generation,
                                    decoder,
                                    opened.seek_ms,
                                    false,
                                    opened.replaygain,
                                    opened.buffer_target_frames,
                                );
                                if active_eof && active.is_none() {
                                    // The current stream already reached EOF
                                    // (normal once a long track fills the ring).
                                    // Start decoding the standby immediately so
                                    // the callback still sees a gapless boundary.
                                    active = Some(stream);
                                    active_eof = false;
                                    pending_chunk = None;
                                    shared.decoded_frames.store(0, Ordering::Release);
                                } else {
                                    standby = Some(stream);
                                }
                                results
                                    .try_send(DecodeResult::Opened {
                                        generation: opened.generation,
                                        duration_ms,
                                    })
                                    .ok();
                            }
                            Err(error) => {
                                results
                                    .try_send(DecodeResult::Failed {
                                        generation: opened.generation,
                                        error,
                                    })
                                    .ok();
                            }
                        }
                    }
                }
            }
        }

        if let Some(stream) = &active {
            let wanted = shared.generation.load(Ordering::Acquire);
            let prebuffered = shared.prebuffer_generation.load(Ordering::Acquire);
            let valid = stream.generation == wanted
                || (prebuffered != 0 && stream.generation == prebuffered);
            if !valid {
                active = None;
                standby = None;
                pending_chunk = None;
                active_eof = false;
                continue;
            }
        }

        let step = if let Some(stream) = active.as_mut() {
            if !shared.playing.load(Ordering::Acquire) && !stream.force {
                DecodeStep::Idle
            } else if let Some(chunk) = pending_chunk.take() {
                DecodeStep::Chunk(chunk)
            } else {
                match stream.decoder.next_chunk() {
                    Ok(Some(mut chunk)) if chunk.frames > 0 => {
                        let channels = stream.decoder.channels();
                        let settings = *audio_settings.read().expect("audio settings lock");
                        stream
                            .dsp
                            .process(&mut chunk.samples, usize::from(channels), &settings);
                        if shared.generation.load(Ordering::Acquire) == stream.generation
                            || shared.prebuffer_generation.load(Ordering::Acquire)
                                == stream.generation
                        {
                            let levels = spectrum.analyze(
                                &chunk.samples,
                                usize::from(channels),
                                stream.decoder.output_rate(),
                            );
                            for (slot, level) in shared.spectrum.iter().zip(levels) {
                                slot.store(level.to_bits(), Ordering::Relaxed);
                            }
                        }
                        DecodeStep::Chunk(PendingChunk {
                            samples: chunk.samples,
                            frame: 0,
                        })
                    }
                    Ok(Some(_)) => DecodeStep::Empty,
                    Ok(None) => DecodeStep::Eof {
                        generation: stream.generation,
                        decoded_frames: stream.decoded_frames,
                    },
                    Err(error) => DecodeStep::Error {
                        generation: stream.generation,
                        error,
                    },
                }
            }
        } else {
            DecodeStep::Idle
        };

        match step {
            DecodeStep::Chunk(mut chunk) => {
                let Some(stream) = active.as_mut() else {
                    continue;
                };
                let channels = usize::from(stream.decoder.channels());
                if channels == 0 || chunk.samples.is_empty() {
                    continue;
                }
                let total_frames = chunk.samples.len() / channels;
                while chunk.frame < total_frames {
                    let generation = stream.generation;
                    let valid = generation == shared.generation.load(Ordering::Acquire)
                        || generation == shared.prebuffer_generation.load(Ordering::Acquire);
                    if stop.load(Ordering::Acquire)
                        || (!stream.force && !shared.playing.load(Ordering::Acquire))
                        || !valid
                    {
                        break;
                    }
                    let start = chunk.frame * channels;
                    let frame = AudioFrame {
                        generation,
                        channels: channels as u8,
                        // Duration metadata may include container padding. The
                        // decoder publishes the exact total at EOF for completion.
                        track_frames: stream
                            .decoder
                            .duration_ms()
                            .saturating_mul(u64::from(stream.decoder.output_rate()))
                            / 1_000,
                        seek_offset_ms: stream.seek_ms,
                        buffer_target_frames: stream.buffer_target_frames,
                        samples: frame_samples(&chunk.samples[start..start + channels]),
                    };
                    match producer.push(frame) {
                        Ok(()) => {
                            stream.decoded_frames += 1;
                            chunk.frame += 1;
                            shared
                                .decoded_frames
                                .store(stream.decoded_frames, Ordering::Release);
                        }
                        Err(rtrb::PushError::Full(_)) => {
                            thread::sleep(Duration::from_millis(1));
                        }
                    }
                }
                if chunk.frame < total_frames {
                    let keep = active.as_ref().is_some_and(|stream| {
                        let generation = stream.generation;
                        !stop.load(Ordering::Acquire)
                            && (generation == shared.generation.load(Ordering::Acquire)
                                || generation
                                    == shared.prebuffer_generation.load(Ordering::Acquire))
                    });
                    if keep {
                        // Paused or ring full: keep the remaining frames for
                        // resume instead of dropping the rest of the chunk.
                        pending_chunk = Some(chunk);
                    }
                }
            }
            DecodeStep::Eof {
                generation,
                decoded_frames,
            } => {
                shared.track_frames.store(decoded_frames, Ordering::Release);
                shared
                    .decoded_frames
                    .store(decoded_frames, Ordering::Release);
                results.try_send(DecodeResult::Finished { generation }).ok();
                pending_chunk = None;
                // Seamless handoff: reset the decoded counter before the
                // standby decoder starts publishing its own generation. The
                // callback uses that count to decide when remote audio is safe
                // to start or resume, including at a gapless boundary.
                active = standby.take();
                if active.is_some() {
                    shared.decoded_frames.store(0, Ordering::Release);
                    active_eof = false;
                } else {
                    active_eof = true;
                }
            }
            DecodeStep::Error { generation, error } => {
                tracing::warn!(generation, %error, "audio decoder stream failed");
                results
                    .try_send(DecodeResult::Failed { generation, error })
                    .ok();
                active = None;
                standby = None;
                pending_chunk = None;
                active_eof = false;
            }
            DecodeStep::Empty | DecodeStep::Idle => {
                thread::sleep(Duration::from_millis(2));
            }
        }
    }
}

fn frame_samples(samples: &[f32]) -> [f32; MAX_CHANNELS] {
    let mut frame = [0.0; MAX_CHANNELS];
    for (target, sample) in frame.iter_mut().zip(samples) {
        *target = *sample;
    }
    frame
}

fn symphonia_factory() -> DecoderFactory {
    Arc::new(
        |source, output_rate, channels, seek_ms, cancel| match source {
            TrackSource::Local(path) => Ok(Box::new(SymphoniaDecoder::open(
                path,
                output_rate,
                channels,
                seek_ms,
            )?)),
            TrackSource::Prepared(resolver) => {
                let path = (resolver.resolve)()?;
                Ok(Box::new(SymphoniaDecoder::open(
                    &path,
                    output_rate,
                    channels,
                    seek_ms,
                )?))
            }
            TrackSource::Remote(remote) => {
                let open =
                    |url: String,
                     resolve: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>|
                     -> Result<Box<dyn AudioDecoderWorker>, AppError> {
                        let mut config = RemoteConfig::new(url, "remote stream");
                        config = config.with_cancel(Arc::clone(&cancel));
                        if let Some(resolve) = resolve {
                            config = config.with_resolve(resolve);
                        }
                        let source = Source::remote(config)?;
                        Ok(Box::new(SymphoniaDecoder::open_remote(
                            source,
                            output_rate,
                            channels,
                            seek_ms,
                        )?))
                    };
                let url = initial_remote_url(remote)?;
                match open(url, remote.resolve.clone()) {
                    Err(AppError::AudioDecode(reason)) if remote.decode_fallback.is_some() => {
                        tracing::debug!(%reason, "decoder rejected the stream; retrying with another codec");
                        let fallback = remote.decode_fallback.clone().expect("checked above");
                        let url = fallback()?;
                        open(url, Some(fallback))
                    }
                    other => other,
                }
            }
        },
    )
}

/// Provider URLs that cost a subprocess to obtain (YouTube Music) are left
/// empty until the track actually opens, so clicking a 20-row result list does
/// not resolve every row up front.
fn initial_remote_url(remote: &RemoteTrack) -> Result<String, AppError> {
    if !remote.url.trim().is_empty() {
        return Ok(remote.url.clone());
    }
    match remote.initial_resolve.as_ref().or(remote.resolve.as_ref()) {
        Some(resolve) => resolve(),
        None => Err(AppError::network(
            "The provider stream could not be resolved.",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::decoder::DecodedChunk;
    use std::sync::Mutex;
    use std::time::Instant;

    #[test]
    fn remote_buffer_target_fits_inside_the_audio_ring() {
        assert_eq!(remote_buffer_target_frames(48_000), 36_000);
        assert_eq!(remote_buffer_target_frames(192_000), 144_000);
        assert_eq!(remote_buffer_target_frames(384_000), 288_000);
        // At extreme sample rates the 750 ms preference is capped by the ring.
        assert_eq!(
            remote_buffer_target_frames(960_000),
            (RING_FRAMES as u64) * 3 / 4
        );
    }

    #[test]
    fn remote_buffer_grows_after_underruns_without_exceeding_ring_ceiling() {
        let ceiling = (RING_FRAMES as u64) * 3 / 4;
        let start = remote_buffer_target_frames(48_000);
        assert_eq!(next_remote_buffer_target_frames(start), start * 2);
        assert_eq!(next_remote_buffer_target_frames(start * 2), start * 4);
        assert_eq!(next_remote_buffer_target_frames(ceiling), ceiling);
        assert_eq!(next_remote_buffer_target_frames(0), 0);
    }

    #[test]
    fn lazy_remote_urls_resolve_only_when_opened() {
        let remote = RemoteTrack {
            url: String::new(),
            resolve: Some(Arc::new(|| Ok("https://example.com/stream".to_owned()))),
            decode_fallback: None,
            initial_resolve: None,
            warm: None,
        };
        assert_eq!(
            initial_remote_url(&remote).expect("resolved"),
            "https://example.com/stream"
        );

        let eager = RemoteTrack {
            url: "https://example.com/ready".to_owned(),
            resolve: None,
            decode_fallback: None,
            initial_resolve: None,
            warm: None,
        };
        assert_eq!(
            initial_remote_url(&eager).expect("ready"),
            "https://example.com/ready"
        );

        let unresolvable = RemoteTrack {
            url: String::new(),
            resolve: None,
            decode_fallback: None,
            initial_resolve: None,
            warm: None,
        };
        assert!(initial_remote_url(&unresolvable).is_err());
    }

    struct ScriptedDecoder {
        remaining: usize,
    }
    impl AudioDecoderWorker for ScriptedDecoder {
        fn output_rate(&self) -> u32 {
            48_000
        }
        fn channels(&self) -> u16 {
            2
        }
        fn duration_ms(&self) -> u64 {
            1_000
        }
        fn next_chunk(&mut self) -> Result<Option<DecodedChunk>, AppError> {
            if self.remaining == 0 {
                return Ok(None);
            }
            let frames = self.remaining.min(128);
            self.remaining -= frames;
            Ok(Some(DecodedChunk {
                frames,
                samples: vec![0.25; frames * 2],
            }))
        }
        fn seek(&mut self, _position_ms: u64) -> Result<(), AppError> {
            Ok(())
        }
    }

    #[derive(Default)]
    struct Events(Mutex<Vec<PlayerSnapshot>>);
    impl PlayerEventSink for Events {
        fn send(&self, event: PlayerEvent) {
            if let PlayerEvent::State(snapshot) = event {
                self.0.lock().expect("events").push(*snapshot);
            }
        }
    }

    fn track() -> PlaybackTrack {
        PlaybackTrack::new(
            TrackSummary {
                id: "test".into(),
                title: "Test".into(),
                artist: "Test".into(),
                album: None,
                artwork_url: None,
                duration_ms: 1_000,
                provider: "local".into(),
                is_local: true,
                license_name: None,
                license_url: None,
                attribution: None,
            },
            "unused.wav",
        )
    }

    #[test]
    fn basic_transport_follows_output_consumption() {
        let events = Arc::new(Events::default());
        let handle = AudioEngine::start_test(
            events,
            Arc::new(|_, _, _, _, _| Ok(Box::new(ScriptedDecoder { remaining: 48_000 }))),
        )
        .expect("engine");
        assert_eq!(
            handle.play(vec![track()], 0).expect("play").status,
            PlaybackStatus::Buffering
        );
        let deadline = Instant::now() + Duration::from_secs(2);
        while handle.snapshot().expect("snapshot").status != PlaybackStatus::Playing
            && Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(
            handle.snapshot().expect("playing").status,
            PlaybackStatus::Playing
        );
        assert_eq!(
            handle.pause().expect("pause").status,
            PlaybackStatus::Paused
        );
        assert_eq!(
            handle.resume().expect("resume").status,
            PlaybackStatus::Playing
        );
        assert!(handle.stop().expect("stop").track.is_none());
    }

    #[test]
    fn pause_keeps_the_unconsumed_remainder_of_a_chunk() {
        struct OneChunk {
            frames: usize,
            emitted: bool,
        }
        impl AudioDecoderWorker for OneChunk {
            fn output_rate(&self) -> u32 {
                48_000
            }
            fn channels(&self) -> u16 {
                2
            }
            fn duration_ms(&self) -> u64 {
                1_000
            }
            fn next_chunk(&mut self) -> Result<Option<DecodedChunk>, AppError> {
                if self.emitted {
                    return Ok(None);
                }
                self.emitted = true;
                Ok(Some(DecodedChunk {
                    frames: self.frames,
                    samples: vec![0.25; self.frames * 2],
                }))
            }
            fn seek(&mut self, _position_ms: u64) -> Result<(), AppError> {
                Ok(())
            }
        }

        let jobs = Arc::new(ArrayQueue::new(4));
        let (results, result_receiver) = mpsc::sync_channel(16);
        let (open_sender, open_receiver) = mpsc::channel();
        let (producer, mut consumer) = RingBuffer::new(2);
        let shared = Arc::new(StreamShared::new(1.0, false));
        shared.generation.store(1, Ordering::Release);
        shared.prepared_generation.store(1, Ordering::Release);
        shared.playing.store(true, Ordering::Release);
        let stop = Arc::new(AtomicBool::new(false));
        let factory: DecoderFactory = Arc::new(|_, _, _, _, _| {
            Ok(Box::new(OneChunk {
                frames: 8,
                emitted: false,
            }))
        });
        let worker = {
            let jobs = Arc::clone(&jobs);
            let stop = Arc::clone(&stop);
            let shared = Arc::clone(&shared);
            thread::spawn(move || {
                decoder_worker(
                    jobs,
                    results,
                    open_receiver,
                    open_sender,
                    factory,
                    stop,
                    shared,
                    Arc::new(RwLock::new(AudioSettings::default())),
                    producer,
                    OutputConfig {
                        sample_rate: 48_000,
                        channels: 2,
                    },
                );
            })
        };

        jobs.push(DecodeJob::Open {
            generation: 1,
            track: track(),
            seek_ms: 0,
            force: false,
            cancel: Arc::new(CancelSignal::new()),
        })
        .ok()
        .expect("open job");

        let deadline = Instant::now() + Duration::from_secs(2);
        while shared.decoded_frames.load(Ordering::Acquire) < 2 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(shared.decoded_frames.load(Ordering::Acquire), 2);

        // Pause while the ring is full in the middle of the 8-frame chunk.
        shared.playing.store(false, Ordering::Release);
        thread::sleep(Duration::from_millis(20));
        let mut frames = Vec::new();
        while let Ok(frame) = consumer.pop() {
            frames.push(frame);
        }
        assert_eq!(frames.len(), 2);

        shared.playing.store(true, Ordering::Release);
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut finished = false;
        while !finished && Instant::now() < deadline {
            while let Ok(frame) = consumer.pop() {
                frames.push(frame);
            }
            while let Ok(result) = result_receiver.try_recv() {
                if matches!(result, DecodeResult::Finished { generation: 1 }) {
                    finished = true;
                }
            }
            thread::sleep(Duration::from_millis(2));
        }
        while let Ok(frame) = consumer.pop() {
            frames.push(frame);
        }
        assert!(finished, "resuming should finish the track");
        assert_eq!(frames.len(), 8, "the chunk remainder must survive a pause");

        stop.store(true, Ordering::Release);
        worker.join().expect("decoder thread");
    }

    fn real_track(id: &str) -> PlaybackTrack {
        PlaybackTrack::new(
            TrackSummary {
                id: id.into(),
                title: id.into(),
                artist: "Fixture".into(),
                album: None,
                artwork_url: None,
                duration_ms: 750,
                provider: "local".into(),
                is_local: true,
                license_name: None,
                license_url: None,
                attribution: None,
            },
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/codec-tone.flac"),
        )
    }

    fn wait_for(
        handle: &EngineHandle,
        predicate: impl Fn(&PlayerSnapshot) -> bool,
    ) -> PlayerSnapshot {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let snapshot = handle.snapshot().expect("snapshot");
            if predicate(&snapshot) {
                return snapshot;
            }
            thread::sleep(Duration::from_millis(5));
        }
        panic!("timed out waiting for playback state");
    }

    #[test]
    fn real_file_decodes_seeks_and_completes() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), symphonia_factory())
            .expect("engine");
        handle.play(vec![real_track("flac")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing && snapshot.position_ms > 0
        });
        handle.seek(500).expect("seek");
        let snapshot = wait_for(&handle, |snapshot| snapshot.position_ms >= 500);
        assert_eq!(snapshot.duration_ms, 750);
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Paused && snapshot.position_ms >= 700
        });
    }

    #[test]
    fn replacement_and_settings_are_serialized() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), symphonia_factory())
            .expect("engine");
        handle
            .play(vec![real_track("first"), real_track("second")], 0)
            .expect("play first");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        handle
            .play(vec![real_track("first"), real_track("second")], 1)
            .expect("replace");
        let snapshot = wait_for(&handle, |snapshot| {
            matches!(
                snapshot.status,
                PlaybackStatus::Playing | PlaybackStatus::Paused
            ) && snapshot
                .track
                .as_ref()
                .is_some_and(|track| track.id == "second")
        });
        assert_eq!(snapshot.track.expect("track").id, "second");
        assert!(snapshot.position_ms <= 750);
        handle.set_volume(0.4).expect("volume");
        handle.set_muted(true).expect("mute");
        handle.set_shuffle(true).expect("shuffle");
        handle.set_repeat(RepeatMode::All).expect("repeat");
        let snapshot = handle.snapshot().expect("settings");
        assert_eq!(snapshot.volume, 0.4);
        assert!(snapshot.muted && snapshot.shuffle);
        assert_eq!(snapshot.repeat, RepeatMode::All);
        assert!(handle.set_volume(f32::NAN).is_err());
    }

    #[test]
    fn cancelled_decoder_cannot_record_or_replace_current_track() {
        struct SlowFirstDecoder {
            opened: Arc<AtomicBool>,
            release: Arc<AtomicBool>,
            done: bool,
        }
        impl AudioDecoderWorker for SlowFirstDecoder {
            fn output_rate(&self) -> u32 {
                48_000
            }
            fn channels(&self) -> u16 {
                2
            }
            fn duration_ms(&self) -> u64 {
                1_000
            }
            fn next_chunk(&mut self) -> Result<Option<DecodedChunk>, AppError> {
                self.opened.store(true, Ordering::Release);
                while !self.release.load(Ordering::Acquire) {
                    thread::sleep(Duration::from_millis(2));
                }
                if self.done {
                    return Ok(None);
                }
                self.done = true;
                Ok(Some(DecodedChunk {
                    frames: 128,
                    samples: vec![0.25; 256],
                }))
            }
            fn seek(&mut self, _position_ms: u64) -> Result<(), AppError> {
                Ok(())
            }
        }
        let first_open = Arc::new(AtomicBool::new(false));
        let open = Arc::clone(&first_open);
        let cancelled = Arc::new(AtomicBool::new(false));
        let cancel = Arc::clone(&cancelled);
        let history = Arc::new(Mutex::new(Vec::new()));
        let recorded = Arc::clone(&history);
        let handle = AudioEngine::start_test_with_history(
            Box::new(super::super::backend::SyntheticBackend::new()),
            Arc::new(Events::default()),
            Arc::new(move |source, _, _, _, _| {
                if source.local_path() == Some(Path::new("first")) {
                    return Ok(Box::new(SlowFirstDecoder {
                        opened: Arc::clone(&open),
                        release: Arc::clone(&cancel),
                        done: false,
                    }));
                }
                Ok(Box::new(ScriptedDecoder { remaining: 48_000 }))
            }),
            Arc::new(move |report| {
                recorded
                    .lock()
                    .expect("history")
                    .push(report.track.id.clone())
            }),
        )
        .expect("engine");
        let mut first = real_track("first");
        first.source = TrackSource::Local(PathBuf::from("first"));
        handle.play(vec![first], 0).expect("first");
        let deadline = Instant::now() + Duration::from_secs(2);
        while !first_open.load(Ordering::Acquire) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(2));
        }
        assert!(
            first_open.load(Ordering::Acquire),
            "first decoder was not opened"
        );
        handle
            .play(vec![real_track("second")], 0)
            .expect("replacement");
        cancelled.store(true, Ordering::Release);
        wait_for(&handle, |snapshot| {
            snapshot
                .track
                .as_ref()
                .is_some_and(|track| track.id == "second")
                && snapshot.status == PlaybackStatus::Playing
        });
        assert!(history
            .lock()
            .expect("history")
            .iter()
            .all(|id| id == "second"));
    }

    #[test]
    fn queue_navigation_and_repeat_use_existing_navigator() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), symphonia_factory())
            .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        handle.next().expect("next");
        let snapshot = wait_for(&handle, |snapshot| {
            snapshot
                .track
                .as_ref()
                .is_some_and(|track| track.id == "two")
        });
        assert_eq!(snapshot.queue_index, Some(1));
        handle.previous().expect("previous");
        wait_for(&handle, |snapshot| {
            snapshot
                .track
                .as_ref()
                .is_some_and(|track| track.id == "one")
        });
        handle.set_repeat(RepeatMode::All).expect("repeat");
        handle.next().expect("next");
        handle.next().expect("wrap");
        wait_for(&handle, |snapshot| {
            snapshot
                .track
                .as_ref()
                .is_some_and(|track| track.id == "one")
        });
    }

    #[test]
    fn delayed_output_callback_does_not_reject_track_startup() {
        let events = Arc::new(RecordingEvents::default());
        let backend = super::super::backend::SyntheticBackend::new()
            .with_startup_delay(Duration::from_millis(250));
        let handle = AudioEngine::start_test_with_device(
            Box::new(backend),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");

        // The old synchronous 100 ms handshake returned AUDIO_DEVICE_LOST here.
        let accepted = handle.play(vec![real_track("delayed-output")], 0);
        assert!(
            accepted.is_ok(),
            "a delayed callback must remain a pending start"
        );
        assert_eq!(
            accepted.expect("accepted").status,
            PlaybackStatus::Buffering
        );
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "a delayed but healthy output must not report a disconnection"
        );
        handle.stop().expect("stop");
    }

    #[test]
    fn pause_before_output_ack_still_resumes_later() {
        let backend = super::super::backend::SyntheticBackend::new()
            .with_startup_delay(Duration::from_millis(150));
        let handle = AudioEngine::start_test_with_device(
            Box::new(backend),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");

        handle.play(vec![track()], 0).expect("play");
        let paused = handle.pause().expect("pause before ack");
        assert_eq!(paused.status, PlaybackStatus::Paused);
        // Let the delayed callback acknowledge and the decoder-open job run.
        thread::sleep(Duration::from_millis(300));
        handle.resume().expect("resume");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        handle.stop().expect("stop");
    }

    #[test]
    fn decoder_open_failure_publishes_a_non_buffering_state() {
        let events = Arc::new(RecordingEvents::default());
        let factory: DecoderFactory =
            Arc::new(|_, _, _, _, _| Err(AppError::internal("synthetic decoder rejection")));
        let handle = AudioEngine::start_test_with_device(
            Box::new(super::super::backend::SyntheticBackend::new()),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            factory,
            None,
            None,
        )
        .expect("engine");

        handle
            .play(vec![real_track("decode-failure")], 0)
            .expect("play request");
        let stopped = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Paused
        });
        assert_eq!(
            stopped.track.as_ref().map(|track| track.id.as_str()),
            Some("decode-failure")
        );
        assert!(
            events
                .states
                .lock()
                .expect("states")
                .iter()
                .any(|snapshot| snapshot.status == PlaybackStatus::Paused),
            "decoder failure must publish the final paused state"
        );
        handle.stop().expect("stop");
    }

    #[test]
    fn backend_disconnection_rebuilds_output_without_false_device_warning() {
        let backend = Arc::new(Mutex::new(two_device_backend()));
        let events = Arc::new(RecordingEvents::default());
        let handle = AudioEngine::start_test_with_device(
            Box::new(SharedSyntheticBackend(Arc::clone(&backend))),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![track()], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });

        let previous_count = events.states.lock().expect("states").len();
        backend.lock().expect("backend").disconnect();

        let deadline = Instant::now() + Duration::from_secs(2);
        let mut recovered = false;
        while Instant::now() < deadline {
            let states = events.states.lock().expect("states");
            let mut saw_buffering = false;
            for snapshot in states.iter().skip(previous_count) {
                saw_buffering |= snapshot.status == PlaybackStatus::Buffering;
                if saw_buffering && snapshot.status == PlaybackStatus::Playing {
                    recovered = true;
                    break;
                }
            }
            if recovered {
                break;
            }
            drop(states);
            thread::sleep(Duration::from_millis(5));
        }

        assert!(
            recovered,
            "playback did not resume after rebuilding the output"
        );
        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "recovery on the same output must not report a device-disconnected warning"
        );
        handle.stop().expect("stop");
    }

    fn scripted_factory() -> DecoderFactory {
        Arc::new(|_, _, _, _, _| Ok(Box::new(ScriptedDecoder { remaining: 48_000 })))
    }

    fn two_device_backend() -> super::super::backend::SyntheticBackend {
        use super::super::backend::AudioDeviceInfo;
        super::super::backend::SyntheticBackend::with_devices(vec![
            AudioDeviceInfo {
                id: "default".into(),
                name: "Default output".into(),
                is_default: true,
            },
            AudioDeviceInfo {
                id: "headphones".into(),
                name: "Headphones".into(),
                is_default: false,
            },
        ])
    }

    #[test]
    fn device_switch_preserves_track_queue_and_consumed_position() {
        let handle = AudioEngine::start_test_with_device(
            Box::new(two_device_backend()),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        let before = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing && snapshot.position_ms >= 30
        });
        handle.set_volume(0.35).expect("volume");
        handle.set_muted(true).expect("mute");
        handle.set_shuffle(true).expect("shuffle");
        handle.set_repeat(RepeatMode::All).expect("repeat");
        let switched = handle
            .set_device(Some("headphones".into()))
            .expect("switch");
        assert_eq!(switched.track.expect("track").id, "one");
        assert_eq!(switched.queue_index, Some(0));
        assert_eq!(switched.queue_len, 2);
        assert_eq!(switched.output_device.expect("device").id, "headphones");
        assert_eq!(switched.volume, 0.35);
        assert!(switched.muted && switched.shuffle);
        assert_eq!(switched.repeat, RepeatMode::All);
        let after = handle.snapshot().expect("position");
        assert!(after.position_ms.abs_diff(before.position_ms) <= 100);
        assert_eq!(handle.devices().expect("devices").len(), 2);
        let restored = handle.set_device(None).expect("default");
        assert!(restored.output_device.expect("default").is_default);
    }

    #[test]
    fn unknown_device_does_not_disturb_playback() {
        let handle = AudioEngine::start_test_with_device(
            Box::new(two_device_backend()),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![real_track("one")], 0).expect("play");
        let before = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        let error = handle
            .set_device(Some("missing".into()))
            .expect_err("unknown device");
        assert_eq!(error.code(), "NOT_FOUND");
        let after = handle.snapshot().expect("unchanged");
        assert_eq!(after.status, PlaybackStatus::Playing);
        assert_eq!(after.track, before.track);
        assert_eq!(
            after.output_device.expect("device").id,
            before.output_device.expect("device").id
        );
    }

    #[test]
    fn missing_saved_device_uses_default_and_preserves_preference() {
        struct RecordingEvents {
            errors: Arc<Mutex<Vec<AppError>>>,
        }
        impl PlayerEventSink for RecordingEvents {
            fn send(&self, event: PlayerEvent) {
                if let PlayerEvent::Error(error) = event {
                    self.errors.lock().expect("errors").push(error);
                }
            }
        }
        let errors = Arc::new(Mutex::new(Vec::new()));
        let saved = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
        let writes = Arc::clone(&saved);
        let handle = AudioEngine::start_test_with_device(
            Box::new(two_device_backend()),
            Arc::new(RecordingEvents {
                errors: Arc::clone(&errors),
            }),
            scripted_factory(),
            Some("unplugged".into()),
            Some(Arc::new(move |id| {
                writes.lock().expect("writes").push(id.map(str::to_owned));
                Ok(())
            })),
        )
        .expect("fallback engine");
        let snapshot = handle.snapshot().expect("snapshot");
        assert_eq!(snapshot.output_device.expect("device").id, "default");
        assert!(
            errors.lock().expect("errors").is_empty(),
            "stale saved-device fallback must not emit a false disconnection error"
        );
        assert!(saved.lock().expect("writes").is_empty());
        handle
            .set_device(Some("headphones".into()))
            .expect("select");
        assert_eq!(
            saved.lock().expect("writes").as_slice(),
            &[Some("headphones".into())]
        );
    }

    struct SharedSyntheticBackend(Arc<Mutex<super::super::backend::SyntheticBackend>>);
    impl AudioBackend for SharedSyntheticBackend {
        fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError> {
            self.0.lock().expect("backend").configure(device_id)
        }
        fn start(
            &mut self,
            config: OutputConfig,
            consumer: rtrb::Consumer<AudioFrame>,
            shared: Arc<StreamShared>,
            device_id: Option<&str>,
            events: mpsc::Sender<BackendEvent>,
        ) -> Result<(), AppError> {
            self.0
                .lock()
                .expect("backend")
                .start(config, consumer, shared, device_id, events)
        }
        fn replace_consumer(&mut self, consumer: rtrb::Consumer<AudioFrame>) {
            self.0.lock().expect("backend").replace_consumer(consumer);
        }
        fn take_consumer(&mut self) -> Option<rtrb::Consumer<AudioFrame>> {
            self.0.lock().expect("backend").take_consumer()
        }
        fn stop(&mut self) {
            self.0.lock().expect("backend").stop();
        }
        fn devices(&self) -> Result<Vec<super::super::backend::AudioDeviceInfo>, AppError> {
            self.0.lock().expect("backend").devices()
        }
        fn active_device(&self) -> Option<super::super::backend::AudioDeviceInfo> {
            self.0.lock().expect("backend").active_device()
        }
    }

    use std::sync::atomic::AtomicUsize;

    struct FaultyBackend {
        inner: Arc<Mutex<super::super::backend::SyntheticBackend>>,
        configure_failures: Arc<AtomicUsize>,
    }

    impl AudioBackend for FaultyBackend {
        fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError> {
            let mut remaining = self.configure_failures.load(Ordering::Acquire);
            loop {
                if remaining == 0 {
                    break;
                }
                match self.configure_failures.compare_exchange_weak(
                    remaining,
                    remaining - 1,
                    Ordering::AcqRel,
                    Ordering::Acquire,
                ) {
                    Ok(_) => {
                        return Err(AppError::audio_device("synthetic output is not ready yet"));
                    }
                    Err(actual) => remaining = actual,
                }
            }
            self.inner.lock().expect("backend").configure(device_id)
        }
        fn start(
            &mut self,
            config: OutputConfig,
            consumer: rtrb::Consumer<AudioFrame>,
            shared: Arc<StreamShared>,
            device_id: Option<&str>,
            events: mpsc::Sender<BackendEvent>,
        ) -> Result<(), AppError> {
            self.inner
                .lock()
                .expect("backend")
                .start(config, consumer, shared, device_id, events)
        }
        fn replace_consumer(&mut self, consumer: rtrb::Consumer<AudioFrame>) {
            self.inner
                .lock()
                .expect("backend")
                .replace_consumer(consumer);
        }
        fn take_consumer(&mut self) -> Option<rtrb::Consumer<AudioFrame>> {
            self.inner.lock().expect("backend").take_consumer()
        }
        fn stop(&mut self) {
            self.inner.lock().expect("backend").stop();
        }
        fn devices(&self) -> Result<Vec<super::super::backend::AudioDeviceInfo>, AppError> {
            self.inner.lock().expect("backend").devices()
        }
        fn active_device(&self) -> Option<super::super::backend::AudioDeviceInfo> {
            self.inner.lock().expect("backend").active_device()
        }
    }

    #[derive(Default)]
    struct RecordingEvents {
        states: Mutex<Vec<PlayerSnapshot>>,
        errors: Mutex<Vec<String>>,
    }

    impl PlayerEventSink for RecordingEvents {
        fn send(&self, event: PlayerEvent) {
            match event {
                PlayerEvent::State(snapshot) => self.states.lock().expect("states").push(*snapshot),
                PlayerEvent::Error(error) => {
                    self.errors.lock().expect("errors").push(error.to_string())
                }
                PlayerEvent::Position { .. } => {}
                PlayerEvent::QueueEnded { .. } => {}
            }
        }
    }

    fn faulty_backend(
        inner: Arc<Mutex<super::super::backend::SyntheticBackend>>,
        configure_failures: Arc<AtomicUsize>,
    ) -> FaultyBackend {
        FaultyBackend {
            inner,
            configure_failures,
        }
    }

    #[test]
    fn stale_saved_output_falls_back_without_reporting_a_disconnect() {
        let events = Arc::new(RecordingEvents::default());
        let handle = AudioEngine::start_test_with_device(
            Box::new(two_device_backend()),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            Some("stale-session-device-id".into()),
            None,
        )
        .expect("engine should use the system default");

        assert_eq!(
            handle
                .snapshot()
                .expect("snapshot")
                .output_device
                .unwrap()
                .id,
            "default"
        );
        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "a successful startup fallback should not report a disconnection"
        );
        handle.stop().expect("stop");
    }

    struct CountingBackend {
        inner: Arc<Mutex<super::super::backend::SyntheticBackend>>,
        starts: Arc<AtomicUsize>,
    }

    impl AudioBackend for CountingBackend {
        fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError> {
            self.inner.lock().expect("backend").configure(device_id)
        }
        fn start(
            &mut self,
            config: OutputConfig,
            consumer: rtrb::Consumer<AudioFrame>,
            shared: Arc<StreamShared>,
            device_id: Option<&str>,
            events: mpsc::Sender<BackendEvent>,
        ) -> Result<(), AppError> {
            self.starts.fetch_add(1, Ordering::AcqRel);
            self.inner
                .lock()
                .expect("backend")
                .start(config, consumer, shared, device_id, events)
        }
        fn replace_consumer(&mut self, consumer: rtrb::Consumer<AudioFrame>) {
            self.inner
                .lock()
                .expect("backend")
                .replace_consumer(consumer);
        }
        fn take_consumer(&mut self) -> Option<rtrb::Consumer<AudioFrame>> {
            self.inner.lock().expect("backend").take_consumer()
        }
        fn stop(&mut self) {
            self.inner.lock().expect("backend").stop();
        }
        fn devices(&self) -> Result<Vec<super::super::backend::AudioDeviceInfo>, AppError> {
            self.inner.lock().expect("backend").devices()
        }
        fn active_device(&self) -> Option<super::super::backend::AudioDeviceInfo> {
            self.inner.lock().expect("backend").active_device()
        }
    }

    fn counting_backend(
        inner: Arc<Mutex<super::super::backend::SyntheticBackend>>,
    ) -> (CountingBackend, Arc<AtomicUsize>) {
        let starts = Arc::new(AtomicUsize::new(0));
        (
            CountingBackend {
                inner,
                starts: Arc::clone(&starts),
            },
            starts,
        )
    }

    #[test]
    fn idle_output_disconnect_rebuilds_before_next_play() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let (backend, starts) = counting_backend(Arc::clone(&inner));
        let events = Arc::new(RecordingEvents::default());
        let handle = AudioEngine::start_test_with_device(
            Box::new(backend),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![track()], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        assert!(handle.stop().expect("stop").is_idle());
        let before = starts.load(Ordering::Acquire);

        // Simulate AAudio dropping the idle stream while the phone sleeps.
        inner.lock().expect("backend").disconnect();
        let deadline = Instant::now() + Duration::from_secs(1);
        while starts.load(Ordering::Acquire) == before && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(
            starts.load(Ordering::Acquire) > before,
            "an idle output disconnect must rebuild the idle stream immediately"
        );
        let rebuilt = starts.load(Ordering::Acquire);

        let played_at = Instant::now();
        handle.play(vec![track()], 0).expect("play after idle");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        assert!(
            played_at.elapsed() < Duration::from_millis(1_500),
            "first play waited {:?} for an output callback ack",
            played_at.elapsed()
        );
        assert_eq!(
            starts.load(Ordering::Acquire),
            rebuilt,
            "playing after an idle rebuild must reuse the live output"
        );
        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "a rebuilt idle output must not report a playback error"
        );
        handle.stop().expect("stop");
    }

    #[test]
    fn focus_resume_after_route_recovery_reuses_fresh_output() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let (backend, starts) = counting_backend(Arc::clone(&inner));
        let events = Arc::new(RecordingEvents::default());
        let handle = AudioEngine::start_test_with_device(
            Box::new(backend),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        let before = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing && snapshot.position_ms >= 30
        });
        handle
            .pause()
            .expect("pause for transient audio focus loss");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Paused
        });

        // The call invalidates the AAudio route while playback is paused, and
        // the engine recovers the output before focus returns.
        let states_before = events.states.lock().expect("states").len();
        let starts_before = starts.load(Ordering::Acquire);
        inner.lock().expect("backend").disconnect();
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut recovered_while_paused = false;
        while Instant::now() < deadline {
            let states = events.states.lock().expect("states");
            recovered_while_paused = states.len() > states_before
                && states.last().is_some_and(|snapshot| {
                    snapshot.status == PlaybackStatus::Paused && snapshot.track.is_some()
                });
            if recovered_while_paused {
                break;
            }
            drop(states);
            thread::sleep(Duration::from_millis(5));
        }
        assert!(recovered_while_paused, "route recovery did not complete");
        assert!(starts.load(Ordering::Acquire) > starts_before);
        let starts_after_recovery = starts.load(Ordering::Acquire);

        handle
            .recover_output(true)
            .expect("resume on Android audio focus gain");
        let after = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "one")
        });
        assert_eq!(
            starts.load(Ordering::Acquire),
            starts_after_recovery,
            "focus gain must not rebuild an output that already recovered"
        );
        assert!(
            after.position_ms.abs_diff(before.position_ms) <= 750,
            "position drifted from {} to {}",
            before.position_ms,
            after.position_ms
        );
        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "a recovered output resuming on focus gain must not report an error"
        );
        handle.stop().expect("stop");
    }

    #[test]
    fn transient_stream_error_recovers_on_same_output_without_warning() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let failures = Arc::new(AtomicUsize::new(0));
        let events = Arc::new(RecordingEvents::default());
        let handle = AudioEngine::start_test_with_device(
            Box::new(faulty_backend(Arc::clone(&inner), failures)),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![track()], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });

        inner.lock().expect("backend").disconnect();
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });

        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "recovering on the same output should not show a device-disconnected warning"
        );
        handle.stop().expect("stop");
    }

    #[test]
    fn device_recovery_retries_and_keeps_track_and_position() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let failures = Arc::new(AtomicUsize::new(0));
        let handle = AudioEngine::start_test_with_device(
            Box::new(faulty_backend(Arc::clone(&inner), Arc::clone(&failures))),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        let before = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing && snapshot.position_ms >= 30
        });
        // The next configure (first recovery attempt) fails; the following one
        // must succeed and resume the same queue position near the old spot.
        failures.store(1, Ordering::Release);
        inner.lock().expect("backend").disconnect();
        let recovered = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "one")
        });
        assert_eq!(recovered.queue_index, Some(0));
        assert_eq!(recovered.queue_len, 2);
        assert!(
            recovered.position_ms.abs_diff(before.position_ms) <= 500,
            "position drifted from {} to {}",
            before.position_ms,
            recovered.position_ms
        );
    }

    #[test]
    fn android_focus_recovery_reopens_output_and_resumes_current_track() {
        let events = Arc::new(RecordingEvents::default());
        let handle = AudioEngine::start_test_with_device(
            Box::new(two_device_backend()),
            Arc::clone(&events) as Arc<dyn PlayerEventSink>,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        let before = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing && snapshot.position_ms >= 30
        });

        handle
            .pause()
            .expect("pause for transient audio focus loss");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Paused
        });
        handle
            .recover_output(true)
            .expect("request Android output recovery");

        let after = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "one")
        });
        assert_eq!(after.queue_index, Some(0));
        assert_eq!(after.queue_len, 2);
        assert!(
            after.position_ms.abs_diff(before.position_ms) <= 750,
            "position drifted from {} to {}",
            before.position_ms,
            after.position_ms
        );
        assert!(
            events.errors.lock().expect("errors").is_empty(),
            "a successful focus-route rebuild should not report a playback error"
        );
    }

    #[test]
    fn device_recovery_exhausts_attempts_and_stays_usable() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let failures = Arc::new(AtomicUsize::new(0));
        let events = Arc::new(RecordingEvents::default());
        let sink: Arc<dyn PlayerEventSink> = Arc::clone(&events) as Arc<dyn PlayerEventSink>;
        let handle = AudioEngine::start_test_with_device(
            Box::new(faulty_backend(Arc::clone(&inner), Arc::clone(&failures))),
            sink,
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![real_track("one")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        failures.store(usize::from(RECOVERY_ATTEMPTS), Ordering::Release);
        inner.lock().expect("backend").disconnect();
        let stopped = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Idle && snapshot.track.is_none()
        });
        assert!(stopped.is_idle());
        assert!(events
            .errors
            .lock()
            .expect("errors")
            .iter()
            .any(|error| error.contains(&format!(
                "recovery failed after {RECOVERY_ATTEMPTS} attempts"
            ))));
        // A fresh play must still work once the output is healthy again.
        handle.play(vec![real_track("fresh")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "fresh")
        });
    }

    #[test]
    fn commands_are_answered_while_recovery_waits_between_attempts() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let failures = Arc::new(AtomicUsize::new(0));
        let handle = AudioEngine::start_test_with_device(
            Box::new(faulty_backend(Arc::clone(&inner), Arc::clone(&failures))),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![real_track("one")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        failures.store(usize::from(RECOVERY_ATTEMPTS), Ordering::Release);
        inner.lock().expect("backend").disconnect();
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Buffering && !snapshot.is_idle()
        });
        let started = Instant::now();
        handle.snapshot().expect("snapshot during recovery");
        assert!(
            started.elapsed() < Duration::from_millis(200),
            "command blocked for {:?} during recovery backoff",
            started.elapsed()
        );
    }

    #[test]
    fn shutdown_during_recovery_joins_promptly() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let failures = Arc::new(AtomicUsize::new(0));
        let handle = AudioEngine::start_test_with_device(
            Box::new(faulty_backend(Arc::clone(&inner), Arc::clone(&failures))),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");
        handle.play(vec![real_track("one")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        failures.store(usize::from(RECOVERY_ATTEMPTS), Ordering::Release);
        inner.lock().expect("backend").disconnect();
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Buffering && !snapshot.is_idle()
        });
        let (done, wait) = mpsc::channel();
        let joiner = thread::spawn(move || {
            drop(handle);
            done.send(()).ok();
        });
        assert!(
            wait.recv_timeout(Duration::from_secs(2)).is_ok(),
            "engine did not join within two seconds"
        );
        joiner.join().expect("joiner");
    }

    #[test]
    fn vanished_selected_device_falls_back_and_keeps_preference() {
        let inner = Arc::new(Mutex::new(two_device_backend()));
        let failures = Arc::new(AtomicUsize::new(0));
        let events = Arc::new(RecordingEvents::default());
        let writes = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
        let recorded = Arc::clone(&writes);
        let sink: Arc<dyn PlayerEventSink> = Arc::clone(&events) as Arc<dyn PlayerEventSink>;
        let handle = AudioEngine::start_test_with_device(
            Box::new(faulty_backend(Arc::clone(&inner), Arc::clone(&failures))),
            sink,
            scripted_factory(),
            Some("headphones".into()),
            Some(Arc::new(move |id| {
                recorded.lock().expect("writes").push(id.map(str::to_owned));
                Ok(())
            })),
        )
        .expect("engine");
        handle.play(vec![real_track("one")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        handle
            .set_device(Some("headphones".into()))
            .expect("select headphones");
        assert_eq!(
            writes.lock().expect("writes").as_slice(),
            &[Some("headphones".into())]
        );
        inner.lock().expect("backend").remove_device("headphones");
        inner.lock().expect("backend").disconnect();
        let recovered = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        assert!(recovered.output_device.expect("device").is_default);
        // Recovery must not overwrite the saved preference.
        assert_eq!(
            writes.lock().expect("writes").as_slice(),
            &[Some("headphones".into())]
        );
        assert!(
            events
                .errors
                .lock()
                .expect("errors")
                .iter()
                .any(|error| error.contains("The audio output changed")),
            "a real switch to the default output must be reported"
        );
    }

    fn recorder() -> (PlayRecorder, Arc<Mutex<Vec<String>>>) {
        let plays = Arc::new(Mutex::new(Vec::new()));
        let recorded = Arc::clone(&plays);
        let recorder: PlayRecorder = Arc::new(move |report| {
            let mut plays = recorded.lock().expect("plays");
            if !plays.contains(&report.track.id) {
                plays.push(report.track.id.clone());
            }
        });
        (recorder, plays)
    }

    #[test]
    fn skipping_does_not_wait_for_a_stale_slow_open() {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let entered_tx = Arc::new(Mutex::new(Some(entered_tx)));
        let release_rx = Arc::new(Mutex::new(release_rx));
        let factory: DecoderFactory = Arc::new(move |source, _, _, _, _| {
            if source
                .local_path()
                .is_some_and(|path| path.ends_with("slow.wav"))
            {
                if let Some(sender) = entered_tx.lock().expect("entered").take() {
                    sender.send(()).ok();
                }
                let _ = release_rx.lock().expect("release").recv();
            }
            Ok(Box::new(ScriptedDecoder { remaining: 48_000 }))
        });
        let handle = AudioEngine::start_test(Arc::new(Events::default()), factory).expect("engine");
        let slow = PlaybackTrack::new(track().summary.clone(), "slow.wav");
        let fast = PlaybackTrack::new(
            TrackSummary {
                id: "fast".into(),
                ..track().summary
            },
            "fast.wav",
        );
        handle.play(vec![slow, fast], 0).expect("play slow");
        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("slow open started");
        let switched = handle.next().expect("skip to fast");
        assert_eq!(switched.track.expect("track").id, "fast");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "fast")
        });
        release_tx.send(()).ok();
        handle.stop().expect("stop");
    }

    struct TimedDecoder {
        remaining: usize,
        duration_ms: u64,
    }

    impl AudioDecoderWorker for TimedDecoder {
        fn output_rate(&self) -> u32 {
            48_000
        }
        fn channels(&self) -> u16 {
            2
        }
        fn duration_ms(&self) -> u64 {
            self.duration_ms
        }
        fn next_chunk(&mut self) -> Result<Option<DecodedChunk>, AppError> {
            if self.remaining == 0 {
                return Ok(None);
            }
            let frames = self.remaining.min(2_048);
            self.remaining -= frames;
            Ok(Some(DecodedChunk {
                frames,
                samples: vec![0.25; frames * 2],
            }))
        }
        fn seek(&mut self, _position_ms: u64) -> Result<(), AppError> {
            Ok(())
        }
    }

    #[test]
    fn gapless_prebuffers_after_the_active_decoder_finished_early() {
        let factory: DecoderFactory = Arc::new(|source, _, _, _, _| {
            let long = source
                .local_path()
                .is_some_and(|path| path.ends_with("long.wav"));
            Ok(Box::new(TimedDecoder {
                remaining: if long { 48_000 * 11 } else { 48_000 * 12 },
                duration_ms: if long { 11_000 } else { 12_000 },
            }))
        });
        let backend = super::super::backend::SyntheticBackend::new().with_playback_speed(8.0);
        let handle = AudioEngine::start_test_with_device(
            Box::new(backend),
            Arc::new(Events::default()),
            factory,
            None,
            None,
        )
        .expect("engine");
        let summary = |id: &str, duration_ms: u64| TrackSummary {
            id: id.into(),
            duration_ms,
            ..track().summary
        };
        let long = PlaybackTrack::new(summary("long", 11_000), "long.wav");
        let next = PlaybackTrack::new(summary("next", 12_000), "next.wav");
        handle.play(vec![long, next], 0).expect("play long track");
        let second = wait_for(&handle, |snapshot| {
            snapshot
                .track
                .as_ref()
                .is_some_and(|track| track.id == "next")
        });
        assert_eq!(second.queue_index, Some(1));
        handle.stop().expect("stop");
    }

    #[test]
    fn upcoming_remote_tracks_are_warmed_after_skip_and_gapless_advance() {
        let warmed = Arc::new(Mutex::new(Vec::<String>::new()));
        let make_track = |id: &str| {
            let recorded = Arc::clone(&warmed);
            let id = id.to_owned();
            let target = id.clone();
            PlaybackTrack::remote(
                TrackSummary {
                    id: id.clone(),
                    duration_ms: 1_000,
                    ..track().summary
                },
                format!("https://example.invalid/{id}.m4a"),
                None,
            )
            .with_warm(Arc::new(move || {
                recorded.lock().expect("warm log").push(target.clone());
            }))
        };
        let handle = AudioEngine::start_test(Arc::new(Events::default()), scripted_factory())
            .expect("engine");
        handle
            .play(
                vec![
                    make_track("a"),
                    make_track("b"),
                    make_track("c"),
                    make_track("d"),
                ],
                0,
            )
            .expect("play");
        assert_eq!(warmed.lock().expect("warm log").as_slice(), ["b"]);
        handle.next().expect("skip to b");
        assert_eq!(warmed.lock().expect("warm log").as_slice(), ["b", "c"]);
        wait_for(&handle, |snapshot| {
            snapshot.track.as_ref().is_some_and(|track| track.id == "c")
        });
        assert_eq!(warmed.lock().expect("warm log").as_slice(), ["b", "c", "d"]);
        handle.previous().expect("back to b");
        assert_eq!(
            warmed.lock().expect("warm log").last().map(String::as_str),
            Some("c")
        );
        handle.stop().expect("stop");
    }

    #[test]
    fn gapless_prebuffer_advances_and_records_each_track_once() {
        let (record, plays) = recorder();
        let handle = AudioEngine::start_test_with_history(
            Box::new(super::super::backend::SyntheticBackend::new()),
            Arc::new(Events::default()),
            scripted_factory(),
            record,
        )
        .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        let second = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "two")
        });
        assert_eq!(second.queue_index, Some(1));
        assert!(
            second.position_ms < 500,
            "next track started at {} ms instead of near zero",
            second.position_ms
        );
        let deadline = Instant::now() + Duration::from_secs(5);
        while plays.lock().expect("plays").is_empty() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        // The gapless transition happens only after track "one" finishes,
        // so its report is recorded. Track "two" has just started and has not
        // reached the short-track recent-play threshold yet.
        let recorded = plays.lock().expect("plays").clone();
        assert_eq!(recorded, vec!["one".to_owned()]);
    }

    fn start_sync_engine() -> EngineHandle {
        let (record, _plays) = recorder();
        AudioEngine::start_test_with_history(
            Box::new(super::super::backend::SyntheticBackend::new()),
            Arc::new(Events::default()),
            scripted_factory(),
            record,
        )
        .expect("engine")
    }

    #[test]
    fn sync_queue_reorders_upcoming_tracks_without_interrupting_playback() {
        let handle = start_sync_engine();
        handle
            .play(vec![real_track("a"), real_track("b"), real_track("c")], 0)
            .expect("play");
        let entries = vec![
            ("c".to_owned(), None),
            ("a".to_owned(), None),
            ("b".to_owned(), None),
        ];
        let snapshot = handle.sync_queue(entries, Some(1)).expect("sync");
        assert_eq!(snapshot.track.expect("track").id, "a");
        assert_eq!(snapshot.queue_index, Some(1));
        assert_eq!(snapshot.queue_len, 3);
        assert_eq!(handle.queued_ids().expect("ids"), ["c", "a", "b"]);
        let next = handle.next().expect("next");
        assert_eq!(next.track.expect("track").id, "b");
    }

    #[test]
    fn sync_queue_keeps_a_removed_playing_track_until_it_ends() {
        let handle = start_sync_engine();
        handle
            .play(vec![real_track("a"), real_track("b")], 0)
            .expect("play");
        let snapshot = handle
            .sync_queue(vec![("b".to_owned(), None)], Some(0))
            .expect("sync");
        assert_eq!(snapshot.track.expect("track").id, "a");
        assert_eq!(snapshot.queue_index, Some(0));
        assert_eq!(handle.queued_ids().expect("ids"), ["a", "b"]);
        assert_eq!(handle.next().expect("next").track.expect("track").id, "b");
    }

    #[test]
    fn gapless_repeat_one_loops_without_replacing_the_track() {
        let (record, plays) = recorder();
        let handle = AudioEngine::start_test_with_history(
            Box::new(super::super::backend::SyntheticBackend::new()),
            Arc::new(Events::default()),
            scripted_factory(),
            record,
        )
        .expect("engine");
        handle.set_repeat(RepeatMode::One).expect("repeat");
        handle.play(vec![real_track("loop")], 0).expect("play");
        let deadline = Instant::now() + Duration::from_secs(5);
        while plays.lock().expect("plays").len() < 2 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        let snapshot = handle.snapshot().expect("snapshot");
        assert_eq!(snapshot.track.expect("track").id, "loop");
        assert_eq!(snapshot.queue_index, Some(0));
        assert!(plays.lock().expect("plays").iter().all(|id| id == "loop"));
    }

    #[test]
    fn seek_during_prebuffer_keeps_the_current_track() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), scripted_factory())
            .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        wait_for(&handle, |snapshot| snapshot.position_ms >= 50);
        let after = handle.seek(0).expect("seek during prebuffer");
        assert_eq!(after.track.expect("track").id, "one");
        assert!(after.position_ms < 100);
    }

    #[test]
    fn next_during_prebuffer_selects_the_planned_track_once() {
        let (record, plays) = recorder();
        let handle = AudioEngine::start_test_with_history(
            Box::new(super::super::backend::SyntheticBackend::new()),
            Arc::new(Events::default()),
            scripted_factory(),
            record,
        )
        .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        wait_for(&handle, |snapshot| snapshot.position_ms >= 50);
        let next = handle.next().expect("next during prebuffer");
        assert_eq!(next.track.expect("track").id, "two");
        assert_eq!(next.queue_index, Some(1));
        let deadline = Instant::now() + Duration::from_secs(5);
        while plays.lock().expect("plays").is_empty() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        // Track "one" was skipped before reaching its short-track recent-play
        // threshold, so only the fully listened second track is recorded.
        let recorded = plays.lock().expect("plays").clone();
        assert_eq!(recorded, vec!["two".to_owned()]);
    }

    #[test]
    fn disabled_gapless_falls_back_to_normal_track_change() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), scripted_factory())
            .expect("engine");
        let snapshot = handle.set_gapless(false).expect("disable gapless");
        assert!(!snapshot.gapless);
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        let second = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
                && snapshot
                    .track
                    .as_ref()
                    .is_some_and(|track| track.id == "two")
        });
        assert_eq!(second.queue_index, Some(1));
    }

    #[test]
    fn shutdown_while_prebuffering_joins_promptly() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), scripted_factory())
            .expect("engine");
        handle
            .play(vec![real_track("one"), real_track("two")], 0)
            .expect("play");
        wait_for(&handle, |snapshot| snapshot.position_ms >= 50);
        let (done, wait) = mpsc::channel();
        let joiner = thread::spawn(move || {
            drop(handle);
            done.send(()).ok();
        });
        assert!(
            wait.recv_timeout(Duration::from_secs(2)).is_ok(),
            "engine did not join while prebuffering"
        );
        joiner.join().expect("joiner");
    }

    #[test]
    fn rapid_navigation_keeps_a_consistent_snapshot() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), scripted_factory())
            .expect("engine");
        handle.set_repeat(RepeatMode::All).expect("repeat");
        let queue: Vec<_> = (0..5)
            .map(|index| real_track(&format!("t{index}")))
            .collect();
        handle.play(queue.clone(), 0).expect("play");
        for step in 0..500 {
            let result = match step % 3 {
                0 => handle.next(),
                1 => handle.previous(),
                _ => handle.play(queue.clone(), step % queue.len()),
            };
            result.expect("navigation command");
        }
        let snapshot = wait_for(&handle, |snapshot| {
            matches!(
                snapshot.status,
                PlaybackStatus::Playing | PlaybackStatus::Buffering
            )
        });
        assert_eq!(snapshot.queue_len, queue.len());
        let index = snapshot.queue_index.expect("queue index");
        assert!(index < queue.len());
        assert_eq!(snapshot.track.expect("track").id, format!("t{index}"));
    }

    #[test]
    fn repeated_seeking_clamps_and_never_deadlocks() {
        let handle = AudioEngine::start_test(Arc::new(Events::default()), scripted_factory())
            .expect("engine");
        handle.play(vec![real_track("seek")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        let duration = handle.snapshot().expect("duration").duration_ms;
        for step in 0..1_000u64 {
            let position = match step % 5 {
                0 => 0,
                1 => duration.saturating_add(10_000),
                2 => u64::MAX,
                3 => step,
                _ => duration / 2,
            };
            let snapshot = handle.seek(position).expect("seek");
            assert!(snapshot.position_ms <= duration);
        }
        let snapshot = handle.snapshot().expect("final");
        assert!(snapshot.position_ms <= duration);
    }

    #[test]
    fn pause_resume_and_gain_hammering_while_decoding() {
        let long_factory: DecoderFactory = Arc::new(|_, _, _, _, _| {
            Ok(Box::new(ScriptedDecoder {
                remaining: 48_000 * 60,
            }))
        });
        let handle =
            AudioEngine::start_test(Arc::new(Events::default()), long_factory).expect("engine");
        handle.play(vec![real_track("long")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        for step in 0..200 {
            handle.pause().expect("pause");
            handle
                .set_volume((step % 11) as f32 / 10.0)
                .expect("volume");
            handle.resume().expect("resume");
            handle.set_muted(step % 2 == 0).expect("mute");
        }
        handle.set_muted(false).expect("unmute");
        let snapshot = wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        assert!((0.0..=1.0).contains(&snapshot.volume));
    }

    struct BlockingDevicesBackend {
        inner: super::super::backend::SyntheticBackend,
        entered: Arc<AtomicBool>,
        release: Arc<AtomicBool>,
    }

    impl AudioBackend for BlockingDevicesBackend {
        fn configure(&mut self, device_id: Option<&str>) -> Result<OutputConfig, AppError> {
            self.inner.configure(device_id)
        }

        fn start(
            &mut self,
            config: OutputConfig,
            consumer: rtrb::Consumer<AudioFrame>,
            shared: Arc<StreamShared>,
            device_id: Option<&str>,
            events: mpsc::Sender<BackendEvent>,
        ) -> Result<(), AppError> {
            self.inner
                .start(config, consumer, shared, device_id, events)
        }

        fn replace_consumer(&mut self, consumer: rtrb::Consumer<AudioFrame>) {
            self.inner.replace_consumer(consumer);
        }

        fn take_consumer(&mut self) -> Option<rtrb::Consumer<AudioFrame>> {
            self.inner.take_consumer()
        }

        fn stop(&mut self) {
            self.inner.stop();
        }

        fn devices(&self) -> Result<Vec<super::super::backend::AudioDeviceInfo>, AppError> {
            self.entered.store(true, Ordering::Release);
            while !self.release.load(Ordering::Acquire) {
                thread::sleep(Duration::from_millis(1));
            }
            self.inner.devices()
        }

        fn active_device(&self) -> Option<super::super::backend::AudioDeviceInfo> {
            self.inner.active_device()
        }
    }

    #[test]
    fn full_command_queue_returns_typed_unavailable() {
        let entered = Arc::new(AtomicBool::new(false));
        let release = Arc::new(AtomicBool::new(false));
        let handle = AudioEngine::start_test_with_device(
            Box::new(BlockingDevicesBackend {
                inner: super::super::backend::SyntheticBackend::new(),
                entered: Arc::clone(&entered),
                release: Arc::clone(&release),
            }),
            Arc::new(Events::default()),
            scripted_factory(),
            None,
            None,
        )
        .expect("engine");

        // Hold the worker inside one backend operation, then fill every command
        // slot directly. This tests the public try_send contract without relying
        // on the old synchronous play-start delay to create artificial load.
        let (device_reply, device_result) = mpsc::sync_channel(1);
        handle
            .commands
            .try_send(EngineCommand::Devices(device_reply))
            .expect("queue device request");
        let deadline = Instant::now() + Duration::from_secs(2);
        while !entered.load(Ordering::Acquire) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(1));
        }
        assert!(
            entered.load(Ordering::Acquire),
            "worker did not enter backend"
        );

        let mut queued_results = Vec::with_capacity(COMMAND_CAPACITY);
        for _ in 0..COMMAND_CAPACITY {
            let (reply, result) = mpsc::sync_channel(1);
            handle
                .commands
                .try_send(EngineCommand::Snapshot(reply))
                .expect("fill command queue");
            queued_results.push(result);
        }

        let error = handle
            .pause()
            .expect_err("full queue must reject a command");
        assert_eq!(error.code(), "UNAVAILABLE");

        release.store(true, Ordering::Release);
        device_result
            .recv_timeout(Duration::from_secs(2))
            .expect("device request reply")
            .expect("device request");
        for result in queued_results {
            result
                .recv_timeout(Duration::from_secs(2))
                .expect("queued snapshot reply")
                .expect("queued snapshot");
        }
        handle.snapshot().expect("engine still answers");
    }

    #[test]
    fn shutdown_while_decoding_joins_promptly() {
        let long_factory: DecoderFactory = Arc::new(|_, _, _, _, _| {
            Ok(Box::new(ScriptedDecoder {
                remaining: 48_000 * 60,
            }))
        });
        let handle =
            AudioEngine::start_test(Arc::new(Events::default()), long_factory).expect("engine");
        handle.play(vec![real_track("long")], 0).expect("play");
        wait_for(&handle, |snapshot| {
            snapshot.status == PlaybackStatus::Playing
        });
        let (done, wait) = mpsc::channel();
        let joiner = thread::spawn(move || {
            drop(handle);
            done.send(()).ok();
        });
        assert!(
            wait.recv_timeout(Duration::from_secs(2)).is_ok(),
            "engine did not join while decoding"
        );
        joiner.join().expect("joiner");
    }
}
