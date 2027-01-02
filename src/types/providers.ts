/** Mirrors `src-tauri/src/providers/types.rs` and `commands/integrations.rs`. */

export type ProviderId = "jamendo" | "spotify" | "ytmusic";

export interface ProviderCapabilities {
  searchTracks: boolean;
  searchAlbums: boolean;
  searchArtists: boolean;
  artwork: boolean;
  /** Veyra's own audio engine may play audio from this provider. */
  streamAudio: boolean;
  licensingInfo: boolean;
  attributionRequired: boolean;
  /** Controls an external player; the audio is not Veyra's. */
  remoteControl: boolean;
}

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  capabilities: ProviderCapabilities;
  /** A client ID has been saved. */
  configured: boolean;
  connected: boolean;
}

export interface ProviderOverview {
  providers: ProviderStatus[];
  credentialBackend: string;
  /** Must be registered in the user's Spotify developer dashboard. */
  spotifyRedirectUri: string;
}

export interface LicenseInfo {
  name: string;
  url: string;
  commercialUseAllowed: boolean;
  /** Text a UI must show next to the track. */
  attribution: string;
}

export interface ProviderTrack {
  provider: ProviderId;
  id: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number;
  artworkUrl: string | null;
  streamUrl: string | null;
  externalUrl: string | null;
  license: LicenseInfo | null;
}

export interface ProviderAlbum {
  provider: ProviderId;
  id: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  releaseDate: string | null;
}

export interface ProviderArtist {
  provider: ProviderId;
  id: string;
  name: string;
  imageUrl: string | null;
}

/** A titled row of playable tracks (YouTube Music home carousel or radio). */
export interface ProviderShelf {
  key: string;
  title: string;
  subtitle: string | null;
  tracks: ProviderTrack[];
}

/** Mirrors `commands::providers::YtdlpOptionsView`. */
export interface YtdlpOptions {
  cookiesPath: string | null;
  /** False in builds without the YouTube Music provider. */
  supported: boolean;
  /** True when the in-app yt-dlp updater is available (desktop builds). */
  updatable?: boolean;
}

/** A song the listener plays a lot; seeds a YouTube Music radio. */
export interface DiscoverSeed {
  title: string;
  artist: string;
}

export interface ProviderSearchResults {
  tracks: ProviderTrack[];
  albums: ProviderAlbum[];
  artists: ProviderArtist[];
}

export type RemoteAction =
  | { kind: "play" }
  | { kind: "pause" }
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "seek"; positionMs: number };

/** Which result groups a provider search asks for. */
export interface SearchKinds {
  tracks: boolean;
  albums: boolean;
  artists: boolean;
}

/** State of the user's *Spotify* player (another app or device), not Veyra's. */
export interface RemoteState {
  isPlaying: boolean;
  deviceName: string | null;
  track: ProviderTrack | null;
  progressMs: number;
}

export interface SpotifyAuthResult {
  connected: boolean;
  message: string | null;
}

/** Mirrors `commands::providers::SpotifyPlaybackCapabilities`. */
export interface SpotifyPlaybackCapabilities {
  available: boolean;
  platformSupported: boolean;
  requiresPremium: boolean;
  reason: string;
}

/** The code to approve while a Spotify device-code sign-in is waiting. */
export interface SpotifyPlaybackLogin {
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
}

/** Summary of the YouTube Music top-ten offline cache. */
export interface YtMusicCacheStatus {
  cached: number;
  limit: number;
  totalBytes: number;
}

/** Progress emitted on `provider:download` while yt-dlp writes a file. */
export interface DownloadProgress {
  id: string;
  state: "downloading" | "ready" | "error";
  percent: number;
  message: string | null;
}

export interface DiscordInfo {
  supported: boolean;
  configured: boolean;
  enabled: boolean;
  status: "disabled" | "disconnected" | "connected";
}

export interface IntegrationsStatus {
  discord: DiscordInfo;
  trayAvailable: boolean;
  closeToTray: boolean;
  /** MPRIS on Linux, system media transport controls on Windows and Now Playing on macOS. */
  mediaControlsActive: boolean;
  /** Keyring backend used for provider tokens, e.g. "secret-service". */
  credentialBackend: string;
}
