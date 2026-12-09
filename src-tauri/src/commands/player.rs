use tauri::{AppHandle, Manager};

use crate::audio::backend::AudioDeviceInfo;
use crate::audio::engine::PlaybackTrack;
use crate::models::audio::AudioSettings;
use crate::models::library::LibraryTrack;
use crate::models::player::{PlayRef, PlayerSnapshot, RepeatMode};
use crate::providers::jamendo::JamendoProvider;
use crate::providers::types::{ProviderId, ProviderTrack};
use crate::state::{AppState, AUDIO_SETTINGS_KEY};
use crate::util::error::AppError;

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

fn tracks(state: &AppState, track_ids: Vec<String>) -> Result<Vec<PlaybackTrack>, AppError> {
    track_ids
        .into_iter()
        .map(|id| state.database.track(&id).map(playback_track))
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

fn queue_ref(entry: &crate::models::library::QueueEntry) -> Result<PlayRef, AppError> {
    match &entry.provider_track {
        Some(track) => Ok(PlayRef::Provider {
            track: Box::new(track.clone()),
        }),
        None => Ok(PlayRef::Local {
            track_id: entry.track_id.clone(),
        }),
    }
}

/// Resolves a mixed context into engine tracks, skipping entries whose stream
/// cannot be prepared. If the requested row itself fails, its error wins so
/// the UI can explain why nothing started.
fn resolve_play_refs(
    state: &AppState,
    references: &[PlayRef],
    requested: usize,
) -> Result<(Vec<PlaybackTrack>, Vec<PlayRef>, usize), AppError> {
    let mut tracks = Vec::new();
    let mut playable = Vec::new();
    let mut positions = Vec::new();
    for (position, reference) in references.iter().enumerate() {
        let resolved = match reference {
            PlayRef::Local { track_id } => state.database.track(track_id).map(playback_track),
            PlayRef::Provider { track } => resolve_provider_playback(state, track),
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

#[tauri::command]
pub async fn player_play_track(
    app: AppHandle,
    track_id: String,
) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let queue = state.database.queue()?;
        let engine = state.player.engine()?;
        if let Some(index) = queue
            .entries
            .iter()
            .position(|entry| entry.track_id == track_id)
        {
            if engine
                .snapshot()?
                .track
                .as_ref()
                .is_some_and(|track| track.id == track_id)
            {
                return engine.resume();
            }
            let references = queue
                .entries
                .iter()
                .map(queue_ref)
                .collect::<Result<Vec<_>, _>>()?;
            let (tracks, _, start) = resolve_play_refs(&state, &references, index)?;
            return engine.play(tracks, start);
        }
        let tracks = tracks(&state, vec![track_id.clone()])?;
        engine.play(tracks, 0)
    })
    .await
}

#[tauri::command]
pub async fn player_play_queue(app: AppHandle, index: usize) -> Result<PlayerSnapshot, AppError> {
    blocking(move || {
        let state = app.state::<AppState>();
        let queue = state.database.queue()?;
        if index >= queue.entries.len() {
            return Err(AppError::invalid_input("Queue position is out of range"));
        }
        let references = queue
            .entries
            .iter()
            .map(queue_ref)
            .collect::<Result<Vec<_>, _>>()?;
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
        let tracks = tracks(&state, track_ids.clone())?;
        state.database.replace_queue(&track_ids, Some(start))?;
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

/// Turn a provider search row into an engine track. The URL is resolved now,
/// and `resolve` refreshes it if the CDN later answers 403/410.
pub(crate) fn resolve_provider_playback(
    state: &AppState,
    track: &ProviderTrack,
) -> Result<PlaybackTrack, AppError> {
    #[cfg(feature = "ytmusic")]
    if track.provider == ProviderId::YtMusic
        && track.id.len() == 11
        && track
            .id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        let cached = state
            .paths
            .cache_dir
            .join("ytmusic-top10")
            .join(format!("{}.m4a", track.id));
        if cached.is_file() {
            return Ok(PlaybackTrack::new(provider_track_summary(track), cached));
        }
    }

    #[allow(unused_mut)]
    let mut initial_resolve: Option<ResolveStream> = None;
    let (url, resolve): (String, Option<ResolveStream>) = match track.provider {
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
            let provider = std::sync::Arc::new(JamendoProvider::new(&client_id)?);
            let url = match track.stream_url.clone() {
                Some(url) => url,
                None => provider.stream_url(&track.id)?,
            };
            crate::audio::source::validate_stream_url(&url)?;

            let track_id = track.id.clone();
            let resolve_provider = provider.clone();
            (
                url,
                Some(std::sync::Arc::new(move || {
                    resolve_provider.stream_url(&track_id)
                })),
            )
        }
        ProviderId::YtMusic => {
            #[cfg(feature = "ytmusic")]
            {
                let (url, resolve, initial) = youtube_stream_lazy(track)?;
                initial_resolve = Some(initial);
                (url, Some(resolve))
            }
            #[cfg(not(feature = "ytmusic"))]
            {
                return Err(AppError::unsupported(
                    "This build does not include the YouTube Music provider.",
                ));
            }
        }
        ProviderId::Spotify => {
            return Err(AppError::unsupported(
                "Spotify audio cannot play in Veyra; use remote control instead.",
            ));
        }
    };

    let summary = provider_track_summary(track);

    #[allow(unused_mut)]
    let mut playback = PlaybackTrack::remote(summary, url, resolve);
    if let Some(initial) = initial_resolve {
        playback = playback.with_initial_resolve(initial);
    }
    #[cfg(feature = "ytmusic")]
    if track.provider == ProviderId::YtMusic {
        // The first stream can be AAC that Symphonia rejects ("aac too
        // complex"). The engine then retries once with an Opus-first stream.
        if let Some(provider) = crate::providers::ytmusic::YtMusicProvider::detect() {
            let provider = std::sync::Arc::new(provider);
            let video_id = track.id.clone();
            playback = playback.with_decode_fallback(std::sync::Arc::new(move || {
                provider.stream_url_opus(&video_id)
            }));
        }
    }
    Ok(playback)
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
        let playback = resolve_provider_playback(&state, &track)?;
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
        state.database.replace_queue_refs(&playable, Some(start))?;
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
        app.state::<AppState>()
            .player
            .engine()?
            .set_device(device_id)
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

/// Autoplay appends local recommendations when a queue ends naturally.
pub const AUTOPLAY_KEY: &str = "playback.autoplay";

#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSettings {
    pub autoplay: bool,
}

fn read_playback_settings(state: &AppState) -> Result<PlaybackSettings, AppError> {
    Ok(PlaybackSettings {
        autoplay: state
            .database
            .setting(AUTOPLAY_KEY)?
            .as_deref()
            .is_none_or(|value| value != "false"),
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
}
