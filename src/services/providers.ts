import { call } from "@/services/ipc";
import type { PlayRef } from "@/types/models";
import type { DiscoverSeed, ProviderId, ProviderTrack, RemoteAction, SearchKinds } from "@/types/providers";

export const providers = {
  overview: () => call("provider_list"),
  setClientId: (provider: ProviderId, clientId: string) => call("provider_set_client_id", { provider, clientId }),
  search: (provider: ProviderId, text: string, kinds: SearchKinds = { tracks: true, albums: true, artists: true }, limit = 20) =>
    call("provider_search", { provider, text, limit, ...kinds }),
  /** Fills artist and duration for fast search rows; a no-op for other providers. */
  enrichTracks: (provider: ProviderId, tracks: ProviderTrack[]) =>
    call("provider_enrich_tracks", { provider, tracks }),
  /** Fire and forget: warms the stream URL so the next click starts fast. */
  prefetchStream: (provider: ProviderId, id: string) =>
    void call("provider_prefetch_stream", { provider, id }).catch(() => undefined),
  /** Saves a YouTube Music track into Veyra's data folder and adds it to the library. */
  downloadTrack: (track: ProviderTrack) => call("provider_download_track", { track }),
  /** Plays a provider track in Veyra itself (Jamendo, YouTube Music or Spotify). */
  playTrack: (track: ProviderTrack) => call("player_play_provider_track", { track }),
  /** Plays a whole result list (local + provider) from the clicked row. */
  playRefs: (refs: PlayRef[], index: number) => call("player_play_refs", { refs, index }),
  /** Runtime toggle for YouTube Music; other providers are enabled by a client ID. */
  setEnabled: (provider: ProviderId, enabled: boolean) => call("provider_set_enabled", { provider, enabled }),
  /** yt-dlp settings (cookies file for the "confirm you're not a bot" check). */
  ytdlpOptions: () => call("provider_ytdlp_options"),
  setYtdlpOptions: (cookiesPath: string | null) => call("provider_set_ytdlp_options", { cookiesPath }),
  /** Downloads the latest official yt-dlp, verifies its SHA-256 and installs it for this user. */
  updateYtdlp: () => call("provider_ytdlp_update"),
  /** YouTube Music radios for the given songs plus its home carousels. */
  discover: (seeds: DiscoverSeed[]) => call("provider_discover", { seeds }),
  spotify: {
    connect: () => call("spotify_auth_start"),
    disconnect: () => call("spotify_disconnect"),
    remoteState: () => call("spotify_remote_state"),
    control: (action: RemoteAction) => call("spotify_remote_control", { action }),
    playbackCapabilities: () => call("spotify_playback_capabilities"),
    playbackLogin: () => call("spotify_playback_login_start"),
    playbackStatus: () => call("spotify_playback_status"),
    playbackDisconnect: () => call("spotify_playback_disconnect"),
  },
  /** Inspect, clear or refresh the YouTube Music top-ten offline cache. */
  ytmusicCache: {
    status: () => call("ytmusic_cache_status"),
    clear: () => call("ytmusic_cache_clear"),
    refresh: () => call("ytmusic_cache_refresh"),
  },
};

export const integrations = {
  status: () => call("integrations_status"),
  setDiscordEnabled: (discordEnabled: boolean) => call("integrations_set", { discordEnabled }),
  setCloseToTray: (closeToTray: boolean) => call("integrations_set", { closeToTray }),
};
