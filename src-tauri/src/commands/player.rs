use tauri::{AppHandle, Manager};

use crate::audio::backend::AudioDeviceInfo;
use crate::audio::engine::PlaybackTrack;
use crate::database::Database;
use crate::models::audio::AudioSettings;
use crate::models::library::LibraryTrack;
use crate::models::player::{PlayRef, PlayerSnapshot, RepeatMode, ShuffleStyle};
use crate::providers::jamendo::JamendoProvider;
use crate::providers::types::{ProviderId, ProviderTrack};
use crate::state::{AppState, AUDIO_SETTINGS_KEY};
use crate::util::error::AppError;
use std::collections::BTreeMap;
use std::sync::Arc;

/// Refreshes a provider stream URL when the CDN answers 403/410.
type ResolveStream = std::sync::Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>;

pub(crate) fn playback_track(track: LibraryTrack) -> PlaybackTrack {
    PlaybackTrack::new(
        crate::models::player::TrackSummary {
            id: track.id,
            title: track.title,
            artist: track.artist,
            album: (!track.album.is_empty()).then_some(track.album),
            artwork_url: track.artwork_url,
            duration_ms: track.duration_ms,
            provider: "local".into(),
            is_local: true,
            license_name: None,
            license_url: None,
            attribution: None,
        },
        track.path,
    )
}

fn tracks(state: &AppState, track_ids: &[String]) -> Result<Vec<PlaybackTrack>, AppError> {
    let by_id = state.database.tracks_by_ids(track_ids)?;
    track_ids
        .iter()
        .map(|id| {
            by_id
                .get(id)
                .cloned()
                .map(playback_track)
                .ok_or_else(|| AppError::not_found("Track not found"))
        })
        .collect()
}

pub(crate) async fn blocking<T>(
    operation: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError>
where
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|error| AppError::internal(format!("Playback worker failed: {error}")))?
}

/// Resolves a mixed context into engine tracks, skipping entries whose stream
/// cannot be prepared. If the requested row itself fails, its error wins so
/// the UI can explain why nothing started.
fn resolve_play_refs(
    state: &AppState,
    references: &[PlayRef],
    requested: usize,
) -> Result<(Vec<PlaybackTrack>, Vec<PlayRef>, usize), AppError> {
    let local_ids: Vec<String> = references
        .iter()
        .filter_map(|reference| match reference {
            PlayRef::Local { track_id } => Some(track_id.clone()),
            PlayRef::Provider { .. } => None,
        })
        .collect();
    let local_tracks = state.database.tracks_by_ids(&local_ids)?;
    let mut tracks = Vec::new();
    let mut playable = Vec::new();
    let mut positions = Vec::new();
    for (position, reference) in references.iter().enumerate() {
        let resolved = match reference {
            PlayRef::Local { track_id } => local_tracks
                .get(track_id)
                .cloned()
                .map(playback_track)
                .ok_or_else(|| AppError::not_found("Track not found")),
            PlayRef::Provider { track } => {
                resolve_provider_playback(state, track, position == requested)
            }
        };
        match resolved {
            Ok(track) => {
                tracks.push(track);
                playable.push(reference.clone());
                positions.push(position);
            }
            Err(error) if position == requested => return Err(error),
            Err(_) => {}
        }
    }
    if tracks.is_empty() {
        return Err(AppError::unsupported(
            "None of those tracks can be played in Veyra.",
        ));
    }
    Ok((tracks, playable, choose_start(&positions, requested)))
}

/// The saved queue's `track_id` for a reference. Local rows use the library
/// id; remote rows use the same `provider:id` label the queue UI shows.
fn play_ref_id(reference: &PlayRef) -> String {
    match reference {
        PlayRef::Local { track_id } => track_id.clone(),
        PlayRef::Provider { track } => format!("{}:{}", track.provider.as_str(), track.id),
    }
}

#[tauri::command]
pub async fn player_play_track(
    app: AppHandle,
    track_id: String,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        // Refs-only read: this path only searches for the clicked row and then
        // resolves the queue anyway, so joining every track row is wasted work.
        let references = state.database.queue_refs()?;
        let engine = state.player.engine()?;
        if let Some(index) = references
            .iter()
            .position(|reference| play_ref_id(reference) == track_id)
        {
            if engine
                .snapshot()?
                .track
                .as_ref()
                .is_some_and(|track| track.id == track_id)
            {
                return engine.resume();
            }
            let (tracks, _, start) = resolve_play_refs(&state, &references, index)?;
            return engine.play(tracks, start);
        }
        let tracks = tracks(&state, std::slice::from_ref(&track_id))?;
        engine.play(tracks, 0)
    })
    .await
}

#[tauri::command]
pub async fn player_play_queue(app: AppHandle, index: usize) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let references = state.database.queue_refs()?;
        if index >= references.len() {
            return Err(AppError::invalid_input("Queue position is out of range"));
        }
        let (tracks, _, start) = resolve_play_refs(&state, &references, index)?;
        state.player.engine()?.play(tracks, start)
    })
    .await
}

#[tauri::command]
pub async fn player_play_context(
    app: AppHandle,
    track_ids: Vec<String>,
    index: Option<usize>,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if track_ids.is_empty() {
            return Err(AppError::invalid_input(
                "Play context must contain at least one track",
            ));
        }
        let start = index.unwrap_or(0).min(track_ids.len() - 1);
        let tracks = tracks(&state, &track_ids)?;
        state.database.replace_queue_only(&track_ids, Some(start))?;
        state.player.engine()?.play(tracks, start)
    })
    .await
}

/// YouTube Music needs a `yt-dlp` run per stream, so a multi-row context
/// defers each run until that row actually starts.
///
/// Returns `(url, refresh, initial)`. `initial` opens the stream for play and
/// for every seek, and may reuse a URL resolved recently (a seek must not cost
/// a new yt-dlp run). `refresh` is the engine recovering an expired URL after a
/// 403/410, so it always resolves again.
#[cfg(feature = "ytmusic")]
fn youtube_stream_lazy(
    track: &ProviderTrack,
) -> Result<(String, ResolveStream, ResolveStream), AppError> {
    use crate::providers::ytmusic::YtMusicProvider;

    let provider = std::sync::Arc::new(YtMusicProvider::detect().ok_or_else(|| {
        AppError::unsupported("The bundled yt-dlp executable is unavailable. Reinstall Veyra or install yt-dlp separately, then retry.")
    })?);
    let video_id = track.id.clone();
    let refresh_provider = provider.clone();
    let refresh_id = video_id.clone();
    Ok((
        String::new(),
        std::sync::Arc::new(move || refresh_provider.stream_url_fresh(&refresh_id)),
        std::sync::Arc::new(move || provider.stream_url(&video_id)),
    ))
}

fn provider_track_summary(track: &ProviderTrack) -> crate::models::player::TrackSummary {
    crate::models::player::TrackSummary {
        id: format!("{}:{}", track.provider.as_str(), track.id),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        artwork_url: track.artwork_url.clone(),
        duration_ms: track.duration_ms,
        provider: track.provider.as_str().to_owned(),
        is_local: false,
        license_name: track.license.as_ref().map(|license| license.name.clone()),
        license_url: track.license.as_ref().map(|license| license.url.clone()),
        attribution: track
            .license
            .as_ref()
            .map(|license| license.attribution.clone()),
    }
}

/// Turn a provider search row into an engine track. `eager` resolves the
/// requested row's stream URL before playback starts so its error can be
/// reported immediately; other context rows stay lazy and only hit the
/// provider API when they actually open.
pub(crate) fn resolve_provider_playback(
    state: &AppState,
    track: &ProviderTrack,
    eager: bool,
) -> Result<PlaybackTrack, AppError> {
    #[cfg(feature = "ytmusic")]
    if track.provider == ProviderId::YtMusic {
        crate::providers::ytmusic_cache::note_active(&track.id);
        if let Some(cached) =
            crate::providers::ytmusic_cache::cached_file(&state.paths.cache_dir, &track.id)
        {
            return Ok(PlaybackTrack::new(provider_track_summary(track), cached));
        }
    }

    let summary = provider_track_summary(track);
    match track.provider {
        ProviderId::Jamendo => {
            if track.license.is_none() {
                return Err(AppError::unsupported(
                    "That track does not carry a licence, so it cannot be played.",
                ));
            }
            let client_id = state
                .database
                .setting(ProviderId::Jamendo.as_str())?
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| {
                    AppError::unauthorized("Add your Jamendo client ID in Settings first.")
                })?;
            let provider = JamendoProvider::new(&client_id)?;
            if let Some(url) = &track.stream_url {
                crate::audio::source::validate_stream_url(url)?;
            }
            let playback = jamendo_playback(summary, track, std::sync::Arc::new(provider), eager)?;
            Ok(with_ytmusic_fallback(playback, track))
        }
        ProviderId::YtMusic => {
            #[cfg(feature = "ytmusic")]
            {
                let (url, resolve, initial) = youtube_stream_lazy(track)?;
                let playback = PlaybackTrack::remote(summary, url, Some(resolve))
                    .with_initial_resolve(initial);
                Ok(with_ytmusic_fallback(playback, track))
            }
            #[cfg(not(feature = "ytmusic"))]
            {
                Err(AppError::unsupported(
                    "This build does not include the YouTube Music provider.",
                ))
            }
        }
        ProviderId::Spotify => {
            let store = state.credentials.clone();
            let cache_dir = state.paths.cache_dir.clone();
            let device_id = crate::providers::spotify_playback::read_device_id(&state.database)?;
            let track_id = track.id.clone();
            if eager {
                let path = crate::providers::spotify_playback::fetch_track_to_cache(
                    &store,
                    &cache_dir,
                    &device_id,
                    &track_id,
                )?;
                Ok(PlaybackTrack::new(summary, path))
            } else {
                Ok(PlaybackTrack::lazy_local(
                    summary,
                    Arc::new(move || {
                        crate::providers::spotify_playback::fetch_track_to_cache(
                            &store,
                            &cache_dir,
                            &device_id,
                            &track_id,
                        )
                    }),
                ))
            }
        }
    }
}

/// Builds a Jamendo engine track. A queue of Jamendo rows used to resolve one
/// stream URL per row over HTTP before the first sound. Resolve only the
/// requested row eagerly; every other row looks its URL up when the engine
/// opens it, and reuses that URL across seeks until the CDN rejects it.
fn jamendo_playback(
    summary: crate::models::player::TrackSummary,
    track: &ProviderTrack,
    provider: std::sync::Arc<JamendoProvider>,
    eager: bool,
) -> Result<PlaybackTrack, AppError> {
    let cached = std::sync::Arc::new(std::sync::Mutex::new(track.stream_url.clone()));
    let resolve_provider = provider;
    let resolve_id = track.id.clone();
    let resolve_cache = std::sync::Arc::clone(&cached);
    let resolve: ResolveStream = std::sync::Arc::new(move || {
        let url = resolve_provider.stream_url(&resolve_id)?;
        crate::audio::source::validate_stream_url(&url)?;
        *resolve_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(url.clone());
        Ok(url)
    });
    let initial: ResolveStream = {
        let cached = std::sync::Arc::clone(&cached);
        let resolve = std::sync::Arc::clone(&resolve);
        std::sync::Arc::new(move || {
            if let Some(url) = cached
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone()
            {
                return Ok(url);
            }
            resolve()
        })
    };
    let url = if eager || track.stream_url.is_some() {
        initial()?
    } else {
        String::new()
    };
    Ok(PlaybackTrack::remote(summary, url, Some(resolve)).with_initial_resolve(initial))
}

/// Adds the AAC-rejection fallback for YouTube rows; other providers keep the
/// engine track unchanged.
fn with_ytmusic_fallback(mut playback: PlaybackTrack, track: &ProviderTrack) -> PlaybackTrack {
    #[cfg(feature = "ytmusic")]
    if track.provider == ProviderId::YtMusic {
        // The first stream can be AAC that Symphonia rejects ("aac too
        // complex"). The engine then retries once with an Opus-first stream.
        if let Some(provider) = crate::providers::ytmusic::YtMusicProvider::detect() {
            let provider = std::sync::Arc::new(provider);
            let video_id = track.id.clone();
            let decode_provider = std::sync::Arc::clone(&provider);
            let decode_id = video_id.clone();
            playback = playback.with_decode_fallback(std::sync::Arc::new(move || {
                decode_provider.stream_url_opus(&decode_id)
            }));
            playback = playback.with_warm(std::sync::Arc::new(move || {
                provider.prefetch_stream(&video_id);
            }));
        }
    }
    let _ = &mut playback;
    playback
}

/// Play a single provider track. Kept for the explicit “Play now” action; row
/// clicks use `player_play_refs` so the whole result list advances.
#[tauri::command]
pub async fn player_play_provider_track(
    app: AppHandle,
    track: ProviderTrack,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let playback = resolve_provider_playback(&state, &track, true)?;
        state.player.engine()?.play(vec![playback], 0)
    })
    .await
}

/// Play a mixed local/provider context. Unplayable provider entries are
/// skipped; if the requested row itself is unplayable, its real error is
/// returned so the UI can explain why.
fn choose_start(positions: &[usize], requested: usize) -> usize {
    positions
        .iter()
        .position(|position| *position >= requested)
        .unwrap_or_else(|| positions.len().saturating_sub(1))
}

#[tauri::command]
pub async fn player_play_refs(
    app: AppHandle,
    refs: Vec<PlayRef>,
    index: Option<usize>,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        if refs.is_empty() {
            return Err(AppError::invalid_input(
                "Play context must contain at least one track",
            ));
        }
        let requested = index.unwrap_or(0).min(refs.len() - 1);
        let (tracks, playable, start) = resolve_play_refs(&state, &refs, requested)?;
        state
            .database
            .replace_queue_refs_only(&playable, Some(start))?;
        let snapshot = state.player.engine()?.play(tracks, start)?;
        warm_next_provider(&playable, start);
        Ok(snapshot)
    })
    .await
}

/// Resolves the next provider row in the background so the engine's gapless
/// prebuffer does not pay the `yt-dlp` wait when the current track ends.
#[cfg(feature = "ytmusic")]
fn warm_next_provider(refs: &[PlayRef], start: usize) {
    use crate::providers::ytmusic::YtMusicProvider;

    let next = refs
        .iter()
        .skip(start + 1)
        .find_map(|reference| match reference {
            PlayRef::Provider { track } if track.provider == ProviderId::YtMusic => {
                Some(track.id.clone())
            }
            _ => None,
        });
    if let Some(video_id) = next {
        if let Some(provider) = YtMusicProvider::detect() {
            provider.prefetch_stream(&video_id);
        }
    }
}

#[cfg(not(feature = "ytmusic"))]
fn warm_next_provider(_refs: &[PlayRef], _start: usize) {}

#[tauri::command]
pub async fn player_pause(app: AppHandle) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.pause()).await
}

#[tauri::command]
pub async fn player_resume(app: AppHandle) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.resume()).await
}

#[tauri::command]
pub async fn player_toggle(app: AppHandle) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let engine = state.player.engine()?;
        if engine.snapshot()?.status == crate::models::player::PlaybackStatus::Playing {
            engine.pause()
        } else {
            engine.resume()
        }
    })
    .await
}

#[tauri::command]
pub async fn player_stop(app: AppHandle) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.stop()).await
}

#[tauri::command]
pub async fn player_next(app: AppHandle) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.next()).await
}

#[tauri::command]
pub async fn player_previous(app: AppHandle) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.previous()).await
}

#[tauri::command]
pub async fn player_seek(app: AppHandle, position_ms: u64) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.seek(position_ms)).await
}

#[tauri::command]
pub async fn player_set_volume(app: AppHandle, volume: f32) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.set_volume(volume)).await
}

#[tauri::command]
pub async fn player_set_muted(app: AppHandle, muted: bool) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.set_muted(muted)).await
}

#[tauri::command]
pub async fn player_set_shuffle(app: AppHandle, shuffle: bool) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        app.state::<AppState>()
            .player
            .engine()?
            .set_shuffle(shuffle)
    })
    .await
}

#[tauri::command]
pub async fn player_set_repeat(
    app: AppHandle,
    repeat: RepeatMode,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.set_repeat(repeat)).await
}

#[tauri::command]
pub async fn player_devices(app: AppHandle) -> Result<Vec<AudioDeviceInfo>, AppError> {
    blocking(move || app.state::<AppState>().player.engine()?.devices()).await
}

#[tauri::command]
pub async fn player_set_device(
    app: AppHandle,
    device_id: Option<String>,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let engine = state.player.engine()?;
        let snapshot = engine.set_device(device_id)?;
        // Apply the saved sound profile for the output that actually became
        // active, so headphones and speakers can keep different EQ curves.
        let key = snapshot
            .output_device
            .as_ref()
            .map(|device| device.id.clone())
            .unwrap_or_else(|| "default".to_owned());
        if let Some(profile) = read_audio_profiles(&state)?.get(&key).copied() {
            if let Ok(applied) = engine.set_audio_settings(profile) {
                if let Ok(raw) = serde_json::to_string(&applied) {
                    let _ = state.database.set_setting(AUDIO_SETTINGS_KEY, &raw);
                }
            }
        }
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub async fn player_set_gapless(app: AppHandle, gapless: bool) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        state
            .database
            .set_setting("audio.gapless", if gapless { "true" } else { "false" })?;
        state.player.engine()?.set_gapless(gapless)
    })
    .await
}

#[tauri::command]
pub async fn audio_settings(app: AppHandle) -> Result<AudioSettings, AppError> {
    let state = app.state::<AppState>();
    Ok(state
        .database
        .setting(AUDIO_SETTINGS_KEY)?
        .and_then(|raw| serde_json::from_str::<AudioSettings>(&raw).ok())
        .unwrap_or_default())
}

/// Live equaliser/visualiser band levels. Reads atomics only, so this can be
/// polled while the UI animates without touching the playback thread.
#[tauri::command]
pub fn audio_spectrum(app: AppHandle) -> Result<Vec<f32>, AppError> {
    Ok(app.state::<AppState>().player.engine()?.spectrum().to_vec())
}

/// Applies equaliser and normalisation settings to the live DSP chain and
/// persists them so the next launch starts with the same sound.
#[tauri::command]
pub async fn set_audio_settings(
    app: AppHandle,
    mut settings: AudioSettings,
) -> Result<AudioSettings, AppError> {
    if !settings.sanitize() {
        return Err(AppError::invalid_input(
            "Equaliser values must be finite numbers",
        ));
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let applied = state.player.engine()?.set_audio_settings(settings)?;
        let raw = serde_json::to_string(&applied).map_err(|error| {
            AppError::internal(format!("Could not save audio settings: {error}"))
        })?;
        state.database.set_setting(AUDIO_SETTINGS_KEY, &raw)?;
        Ok(applied)
    })
    .await
}

const AUDIO_PROFILES_KEY: &str = "audio.device_profiles";

fn read_audio_profiles(state: &AppState) -> Result<BTreeMap<String, AudioSettings>, AppError> {
    let Some(raw) = state.database.setting(AUDIO_PROFILES_KEY)? else {
        return Ok(BTreeMap::new());
    };
    if raw.trim().is_empty() {
        return Ok(BTreeMap::new());
    }
    serde_json::from_str(&raw)
        .map_err(|error| AppError::internal(format!("Could not read audio profiles: {error}")))
}

fn write_audio_profiles(
    state: &AppState,
    profiles: &BTreeMap<String, AudioSettings>,
) -> Result<(), AppError> {
    let raw = serde_json::to_string(profiles)
        .map_err(|error| AppError::internal(format!("Could not save audio profiles: {error}")))?;
    state.database.set_setting(AUDIO_PROFILES_KEY, &raw)?;
    Ok(())
}

fn profile_key(state: &AppState, device_id: Option<String>) -> Result<String, AppError> {
    if let Some(id) = device_id.filter(|id| !id.trim().is_empty()) {
        return Ok(id);
    }
    Ok(state
        .player
        .engine()?
        .snapshot()?
        .output_device
        .map(|device| device.id)
        .unwrap_or_else(|| "default".to_owned()))
}

/// Saved equaliser/normalisation curves keyed by audio output id.
#[tauri::command]
pub async fn audio_profiles(app: AppHandle) -> Result<BTreeMap<String, AudioSettings>, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        read_audio_profiles(&state)
    })
    .await
}

/// Saves the supplied sound settings as the profile for `device_id`, or for
/// the active output when omitted.
#[tauri::command]
pub async fn audio_profile_save(
    app: AppHandle,
    device_id: Option<String>,
    mut settings: AudioSettings,
) -> Result<BTreeMap<String, AudioSettings>, AppError> {
    if !settings.sanitize() {
        return Err(AppError::invalid_input(
            "Equaliser values must be finite numbers",
        ));
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let key = profile_key(&state, device_id)?;
        let mut profiles = read_audio_profiles(&state)?;
        profiles.insert(key, settings);
        write_audio_profiles(&state, &profiles)?;
        Ok(profiles)
    })
    .await
}

/// Removes the saved profile for `device_id` (or the active output).
#[tauri::command]
pub async fn audio_profile_delete(
    app: AppHandle,
    device_id: Option<String>,
) -> Result<BTreeMap<String, AudioSettings>, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let key = profile_key(&state, device_id)?;
        let mut profiles = read_audio_profiles(&state)?;
        profiles.remove(&key);
        write_audio_profiles(&state, &profiles)?;
        Ok(profiles)
    })
    .await
}

/// Autoplay appends local recommendations when a queue ends naturally.
pub const AUTOPLAY_KEY: &str = "playback.autoplay";

#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSettings {
    pub autoplay: bool,
    pub shuffle_style: ShuffleStyle,
}

pub const SHUFFLE_STYLE_KEY: &str = "playback.shuffle_style";

pub fn stored_shuffle_style(database: &Database) -> ShuffleStyle {
    database
        .setting(SHUFFLE_STYLE_KEY)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn read_playback_settings(state: &AppState) -> Result<PlaybackSettings, AppError> {
    Ok(PlaybackSettings {
        autoplay: state
            .database
            .setting(AUTOPLAY_KEY)?
            .as_deref()
            .is_none_or(|value| value != "false"),
        shuffle_style: stored_shuffle_style(&state.database),
    })
}

#[tauri::command]
pub async fn playback_settings(app: AppHandle) -> Result<PlaybackSettings, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        read_playback_settings(&state)
    })
    .await
}

#[tauri::command]
pub async fn set_playback_autoplay(
    app: AppHandle,
    enabled: bool,
) -> Result<PlaybackSettings, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        state
            .database
            .set_setting(AUTOPLAY_KEY, if enabled { "true" } else { "false" })?;
        read_playback_settings(&state)
    })
    .await
}

#[tauri::command]
pub async fn set_playback_shuffle_style(
    app: AppHandle,
    style: ShuffleStyle,
) -> Result<PlaybackSettings, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let raw = serde_json::to_string(&style)
            .map_err(|_| AppError::internal("Could not save the shuffle style"))?;
        state.database.set_setting(SHUFFLE_STYLE_KEY, &raw)?;
        let database = Arc::clone(&state.database);
        state.player.engine()?.set_shuffle_style(
            style,
            Arc::new(move || database.recent_play_keys().unwrap_or_default()),
        )?;
        read_playback_settings(&state)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestEvents;
    impl crate::events::PlayerEventSink for TestEvents {
        fn send(&self, _event: crate::events::PlayerEvent) {}
    }

    #[test]
    fn blocking_player_work_returns_engine_snapshot() {
        let snapshot = tauri::async_runtime::block_on(blocking(|| {
            let engine = crate::audio::engine::AudioEngine::start_test(
                std::sync::Arc::new(TestEvents),
                std::sync::Arc::new(|_, _, _, _, _| {
                    Err(AppError::audio_decode(
                        "No decoder needed for an idle transport",
                    ))
                }),
            )?;
            engine.pause()
        }))
        .expect("transport snapshot");
        assert!(snapshot.is_idle());
    }

    #[test]
    fn play_refs_choose_the_nearest_playable_start() {
        assert_eq!(choose_start(&[0, 1, 2], 1), 1);
        // Position 1 was skipped, so the next surviving entry starts.
        assert_eq!(choose_start(&[0, 2], 1), 1);
        assert_eq!(choose_start(&[2, 3], 0), 0);
        // Requested past the end falls back to the last playable entry.
        assert_eq!(choose_start(&[0, 1], 5), 1);
    }

    #[test]
    fn play_ref_serialises_from_the_frontend_shape() {
        let local: PlayRef =
            serde_json::from_value(serde_json::json!({ "kind": "local", "trackId": "abc" }))
                .expect("local ref");
        assert!(matches!(local, PlayRef::Local { track_id } if track_id == "abc"));

        let provider: PlayRef = serde_json::from_value(serde_json::json!({
            "kind": "provider",
            "track": {
                "provider": "jamendo",
                "id": "1",
                "title": "T",
                "artist": "A",
                "album": null,
                "durationMs": 1,
                "artworkUrl": null,
                "streamUrl": null,
                "externalUrl": null,
                "license": null
            }
        }))
        .expect("provider ref");
        assert!(matches!(provider, PlayRef::Provider { track } if track.id == "1"));
    }

    fn jamendo_track() -> ProviderTrack {
        ProviderTrack {
            provider: ProviderId::Jamendo,
            id: "1001".to_owned(),
            title: "Amber Hours".to_owned(),
            artist: "Field Notes".to_owned(),
            album: None,
            duration_ms: 201_000,
            artwork_url: None,
            stream_url: None,
            external_url: None,
            license: Some(crate::providers::types::LicenseInfo {
                name: "CC".to_owned(),
                url: "https://creativecommons.org/licenses/by/4.0/".to_owned(),
                attribution: "Field Notes".to_owned(),
                commercial_use_allowed: true,
            }),
        }
    }

    const JAMENDO_STREAM_BODY: &str = r#"{"headers":{"status":"success","code":0},"results":[
      {"id":"1001","name":"Amber Hours","duration":201,"artist_name":"Field Notes",
       "license_ccurl":"https://creativecommons.org/licenses/by/4.0/",
       "audio":"https://prod-1.storage.jamendo.com/?trackid=1001&format=mp32"}]}"#;

    fn jamendo_playback_for_test(
        base: &str,
        track: &ProviderTrack,
        eager: bool,
    ) -> Result<PlaybackTrack, AppError> {
        let provider = JamendoProvider::with_base("abc12345", base).expect("provider");
        let summary = provider_track_summary(track);
        jamendo_playback(summary, track, std::sync::Arc::new(provider), eager)
    }

    #[test]
    fn non_requested_jamendo_rows_stay_lazy_until_opened() {
        use crate::audio::engine::TrackSource;
        let server = crate::providers::testutil::MockServer::start(vec![(
            200,
            JAMENDO_STREAM_BODY.to_owned(),
        )]);
        let base = format!("{}/v3.0", server.base);
        let track = jamendo_track();
        let playback = jamendo_playback_for_test(&base, &track, false).expect("lazy track");
        let TrackSource::Remote(remote) = &playback.source else {
            panic!("Jamendo playback must be remote");
        };
        assert!(remote.url.is_empty(), "no URL fetch for unrequested rows");
        let initial = remote.initial_resolve.as_ref().expect("initial resolver");
        let url = initial().expect("first open resolves the URL");
        assert!(url.starts_with("https://prod-1.storage.jamendo.com/"));
        // A second seek reuses the resolved URL without another API request.
        assert_eq!(initial().expect("cached resolver"), url);
    }

    #[test]
    fn requested_jamendo_rows_resolve_before_play_returns() {
        use crate::audio::engine::TrackSource;
        let server = crate::providers::testutil::MockServer::start(vec![(
            200,
            JAMENDO_STREAM_BODY.to_owned(),
        )]);
        let base = format!("{}/v3.0", server.base);
        let track = jamendo_track();
        let playback = jamendo_playback_for_test(&base, &track, true).expect("eager track");
        let TrackSource::Remote(remote) = &playback.source else {
            panic!("Jamendo playback must be remote");
        };
        assert!(remote
            .url
            .starts_with("https://prod-1.storage.jamendo.com/"));
    }
}
