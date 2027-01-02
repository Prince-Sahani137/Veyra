import { invoke } from "@tauri-apps/api/core";
import type { AppInfo, AppPaths, AudioSettings, DesktopBackdrop, PlayerSnapshot, PlayRef } from "@/types/models";
import type { AlbumSummary, ArtistSummary, LibraryFolder, LibraryStats, LibraryTrack, PlayHistoryEntry, PlayStats, Playlist, QueueSnapshot, SearchHistoryEntry, TrackMetadataUpdate, TrackQuery } from "@/types/library";
import type { ErrorCode } from "@/types/errors";
import type { DiscoverSeed, IntegrationsStatus, ProviderId, ProviderOverview, ProviderSearchResults, ProviderShelf, ProviderTrack, RemoteAction, RemoteState, SpotifyPlaybackCapabilities, SpotifyPlaybackLogin, YtdlpOptions, YtMusicCacheStatus } from "@/types/providers";
import type { Lyrics } from "@/types/lyrics";
import type { RecommendStatus, Shelves } from "@/types/recommend";
import type {
  ImportReadiness,
  ImportReport,
  ImportSelection,
  ImportedItem,
  SpotifyImportData,
} from "@/types/import";
import { isTauri } from "@/utils/env";

export type { TrackQuery } from "@/types/library";
/** Native IPC is authoritative. The demo transport implements this exact DTO surface. */
export interface CommandMap {
  app_info: { args: Record<string, never>; result: AppInfo };
  app_paths: { args: Record<string, never>; result: AppPaths };
  desktop_backdrop: { args: Record<string, never>; result: DesktopBackdrop };
  app_user_name: { args: Record<string, never>; result: string | null };
  open_external: { args: { url: string }; result: null };
  ping: { args: { message: string }; result: string };
  player_get_state: { args: Record<string, never>; result: PlayerSnapshot };
  player_play_track: { args: { trackId: string }; result: PlayerSnapshot };
  player_play_queue: { args: { index: number }; result: PlayerSnapshot };
  player_pause: { args: Record<string, never>; result: PlayerSnapshot };
  player_resume: { args: Record<string, never>; result: PlayerSnapshot };
  player_toggle: { args: Record<string, never>; result: PlayerSnapshot };
  player_stop: { args: Record<string, never>; result: PlayerSnapshot };
  player_next: { args: Record<string, never>; result: PlayerSnapshot };
  player_previous: { args: Record<string, never>; result: PlayerSnapshot };
  player_seek: { args: { positionMs: number }; result: PlayerSnapshot };
  player_set_volume: { args: { volume: number }; result: PlayerSnapshot };
  player_set_muted: { args: { muted: boolean }; result: PlayerSnapshot };
  player_set_shuffle: { args: { shuffle: boolean }; result: PlayerSnapshot };
  player_set_repeat: { args: { repeat: "off" | "all" | "one" }; result: PlayerSnapshot };
  player_devices: { args: Record<string, never>; result: { id: string; name: string; isDefault: boolean }[] };
  player_set_device: { args: { deviceId: string | null }; result: PlayerSnapshot };
  player_set_gapless: { args: { gapless: boolean }; result: PlayerSnapshot };
  audio_settings: { args: Record<string, never>; result: AudioSettings };
  audio_spectrum: { args: Record<string, never>; result: number[] };
  audio_profiles: { args: Record<string, never>; result: Record<string, AudioSettings> };
  audio_profile_save: { args: { deviceId: string | null; settings: AudioSettings }; result: Record<string, AudioSettings> };
  audio_profile_delete: { args: { deviceId: string | null }; result: Record<string, AudioSettings> };
  set_audio_settings: { args: { settings: AudioSettings }; result: AudioSettings };
  playback_settings: { args: Record<string, never>; result: { autoplay: boolean; shuffleStyle: "random" | "balanced" | "fresh" } };
  set_playback_autoplay: { args: { enabled: boolean }; result: { autoplay: boolean; shuffleStyle: "random" | "balanced" | "fresh" } };
  set_playback_shuffle_style: { args: { style: "random" | "balanced" | "fresh" }; result: { autoplay: boolean; shuffleStyle: "random" | "balanced" | "fresh" } };
  player_play_context: { args: { trackIds: string[]; index: number }; result: PlayerSnapshot };
  /** Plays a mixed local/provider context; unplayable rows are skipped. */
  player_play_refs: { args: { refs: PlayRef[]; index: number }; result: PlayerSnapshot };
  /** Plays a provider track through Veyra's engine (Jamendo, YouTube Music or Spotify). */
  player_play_provider_track: { args: { track: ProviderTrack }; result: PlayerSnapshot };
  library_stats: { args: Record<string, never>; result: LibraryStats };
  library_folders: { args: Record<string, never>; result: LibraryFolder[] };
  library_tracks: { args: TrackQuery; result: LibraryTrack[] };
  library_albums: { args: { query?: string; sort?: string; limit?: number; offset?: number }; result: AlbumSummary[] };
  library_album: { args: { id: string }; result: { album: AlbumSummary; tracks: LibraryTrack[] } };
  library_artists: { args: { query?: string; sort?: string; limit?: number; offset?: number }; result: ArtistSummary[] };
  library_artist: { args: { id: string }; result: { artist: ArtistSummary; tracks: LibraryTrack[]; albums: AlbumSummary[] } };
  library_add_folder: { args: { path: string }; result: LibraryFolder[] };
  library_remove_folder: { args: { path: string }; result: LibraryFolder[] };
  library_scan_start: { args: { path: string }; result: null };
  library_scan_cancel: { args: Record<string, never>; result: null };
  library_artwork: { args: { hash: string }; result: number[] };
  library_update_track: { args: { trackId: string; update: TrackMetadataUpdate }; result: LibraryTrack };
  liked_list: { args: Record<string, never>; result: LibraryTrack[] };
  liked_toggle: { args: { trackId: string }; result: boolean };
  playlist_list: { args: Record<string, never>; result: Playlist[] };
  playlist_create: { args: { name: string; description?: string }; result: Playlist };
  playlist_delete: { args: { id: string }; result: null };
  playlist_add_track: { args: { playlistId: string; trackId: string }; result: Playlist };
  playlist_remove_track: { args: { playlistId: string; trackId: string }; result: Playlist };
  playlist_reorder: { args: { playlistId: string; from: number; to: number }; result: Playlist };
  playlist_update: { args: { id: string; name: string; description?: string }; result: Playlist };
  queue_save_as_playlist: { args: { name: string; description?: string }; result: Playlist };
  queue_list: { args: Record<string, never>; result: QueueSnapshot };
  queue_add: { args: { trackIds: string[] }; result: QueueSnapshot };
  queue_add_refs: { args: { refs: PlayRef[] }; result: QueueSnapshot };
  queue_replace_refs: { args: { refs: PlayRef[]; currentIndex: number | null }; result: QueueSnapshot };
  queue_remove_at: { args: { index: number }; result: QueueSnapshot };
  queue_clear: { args: Record<string, never>; result: QueueSnapshot };
  queue_play_next: { args: { trackIds: string[] }; result: QueueSnapshot };
  queue_reorder: { args: { from: number; to: number }; result: QueueSnapshot };
  queue_shuffle: { args: Record<string, never>; result: QueueSnapshot };
  search_history_list: { args: Record<string, never>; result: SearchHistoryEntry[] };
  search_history_add: { args: { query: string }; result: SearchHistoryEntry[] };
  search_history_clear: { args: Record<string, never>; result: null };
  history_list: { args: { limit?: number; offset?: number }; result: PlayHistoryEntry[] };
  history_record: { args: { trackId: string; msPlayed?: number; completed?: boolean }; result: PlayHistoryEntry };
  history_clear: { args: Record<string, never>; result: null };
  history_enabled_get: { args: Record<string, never>; result: boolean };
  history_enabled_set: { args: { enabled: boolean }; result: boolean };
  stats_get: { args: { limit?: number }; result: PlayStats };
  provider_list: { args: Record<string, never>; result: ProviderOverview };
  /** An empty `clientId` clears the saved ID. */
  provider_set_client_id: { args: { provider: ProviderId; clientId: string }; result: null };
  provider_search: { args: { provider: ProviderId; text: string; limit: number; tracks: boolean; albums: boolean; artists: boolean }; result: ProviderSearchResults };
  /** Fills artist/duration for fast provider search rows (YouTube Music). */
  provider_prefetch_stream: { args: { provider: ProviderId; id: string }; result: void };
  provider_enrich_tracks: { args: { provider: ProviderId; tracks: ProviderTrack[] }; result: ProviderTrack[] };
  /** Downloads a YouTube Music track into Veyra's data folder and imports it. */
  provider_download_track: { args: { track: ProviderTrack }; result: LibraryTrack };
  /** Toggles a runtime-only provider (YouTube Music). Others are enabled by adding a client ID. */
  provider_set_enabled: { args: { provider: ProviderId; enabled: boolean }; result: null };
  provider_ytdlp_options: { args: Record<string, never>; result: YtdlpOptions };
  /** `null` clears the saved cookies file. */
  provider_set_ytdlp_options: { args: { cookiesPath: string | null }; result: YtdlpOptions };
  /** Installs the latest official yt-dlp after verifying its checksum; returns the version. */
  provider_ytdlp_update: { args: Record<string, never>; result: string };
  provider_discover: { args: { seeds: DiscoverSeed[] }; result: ProviderShelf[] };
  /** Returns the authorisation URL; the outcome arrives as a `provider:spotify-auth` event. */
  spotify_auth_start: { args: Record<string, never>; result: string };
  spotify_disconnect: { args: Record<string, never>; result: null };
  spotify_remote_state: { args: Record<string, never>; result: RemoteState | null };
  spotify_remote_control: { args: { action: RemoteAction }; result: null };
  spotify_playback_capabilities: { args: Record<string, never>; result: SpotifyPlaybackCapabilities };
  /** Starts device-code sign-in for native Spotify playback; emits `provider:spotify-playback-auth`. */
  spotify_playback_login_start: { args: Record<string, never>; result: SpotifyPlaybackLogin };
  spotify_playback_status: { args: Record<string, never>; result: boolean };
  spotify_playback_disconnect: { args: Record<string, never>; result: null };
  ytmusic_cache_status: { args: Record<string, never>; result: YtMusicCacheStatus };
  ytmusic_cache_clear: { args: Record<string, never>; result: YtMusicCacheStatus };
  ytmusic_cache_refresh: { args: Record<string, never>; result: null };
  integrations_status: { args: Record<string, never>; result: IntegrationsStatus };
  integrations_set: { args: { discordEnabled?: boolean; closeToTray?: boolean }; result: null };
  /** Local `.lrc` first, then cached/opt-in LRCLIB lookup. */
  lyrics_get: { args: { query: { trackId: string | null; cacheKey: string | null; force: boolean; title: string; artist: string; album: string | null; durationMs: number | null } }; result: Lyrics };
  lyrics_online: { args: Record<string, never>; result: boolean };
  lyrics_set_online: { args: { enabled: boolean }; result: boolean };
  lyrics_save_local: { args: { trackId: string; raw: string }; result: Lyrics };
  recommend_shelves: { args: Record<string, never>; result: Shelves };
  recommend_refresh: { args: { force: boolean }; result: RecommendStatus };
  recommend_status: { args: Record<string, never>; result: RecommendStatus };
  recommend_set_mode: { args: { mode: "local" | "online" }; result: RecommendStatus };
  recommend_set_lastfm_key: { args: { key: string | null }; result: RecommendStatus };
  recommend_clear_cache: { args: Record<string, never>; result: null };
  import_readiness: { args: Record<string, never>; result: ImportReadiness };
  spotify_import_read: { args: Record<string, never>; result: SpotifyImportData };
  import_run_spotify: { args: { selection: ImportSelection }; result: ImportReport };
  import_run_file: { args: { path: string; selection: ImportSelection }; result: ImportReport };
  import_run_spotify_url: { args: { url: string; selection: ImportSelection }; result: ImportReport };
  import_run_spotify_public: { args: { url: string; selection: ImportSelection }; result: ImportReport };
  import_cancel: { args: Record<string, never>; result: boolean };
  import_playlist_items: { args: { playlistId: string }; result: ImportedItem[] };
  import_rematch: { args: { playlistId: string }; result: ImportReport };
}
export type IpcCommand = keyof CommandMap;
export interface IpcTransport { invoke<K extends IpcCommand>(command: K, args: CommandMap[K]["args"]): Promise<CommandMap[K]["result"]>; }
const nativeTransport: IpcTransport = {
  invoke: (command, args) => {
    if (!isTauri()) {
      return Promise.reject(
        new IpcError(
          "UNAVAILABLE",
          "The native bridge is unavailable. Open the desktop app, or start the preview with VITE_DEMO_MODE=true.",
        ),
      );
    }
    return invoke(command, args as Record<string, unknown>);
  },
};
let transport: IpcTransport = nativeTransport;
export function setIpcTransport(next: IpcTransport | null): void { transport = next ?? nativeTransport; }
export class IpcError extends Error {
  readonly code: ErrorCode; readonly retryable: boolean; readonly detail: string | null;
  constructor(code: ErrorCode, message: string, options: { retryable?: boolean; detail?: string | null } = {}) { super(message); this.name = "IpcError"; this.code = code; this.retryable = options.retryable ?? false; this.detail = options.detail ?? null; }
}
const KNOWN_CODES = new Set(["INVALID_INPUT", "NOT_FOUND", "INTERNAL", "IO", "AUDIO_DEVICE", "AUDIO_DEVICE_LOST", "AUDIO_DECODE", "UNAUTHORIZED", "NETWORK", "RATE_LIMITED", "UNSUPPORTED", "UNAVAILABLE"]);
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null; }
export function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcError) return error;
  if (isRecord(error) && typeof error.code === "string" && typeof error.message === "string") return new IpcError(KNOWN_CODES.has(error.code) ? error.code as ErrorCode : "UNKNOWN", error.message, { retryable: error.retryable === true, detail: typeof error.detail === "string" ? error.detail : null });
  if (error instanceof Error) return new IpcError(/command .+ not found|unknown command|not registered|not implemented/i.test(error.message) ? "UNAVAILABLE" : "UNKNOWN", error.message);
  if (typeof error === "string") return new IpcError("UNKNOWN", error);
  return new IpcError("UNKNOWN", "An unexpected error occurred.");
}
export async function call<K extends IpcCommand>(command: K, args?: CommandMap[K]["args"]): Promise<CommandMap[K]["result"]> {
  try { return await transport.invoke(command, (args ?? {}) as CommandMap[K]["args"]); } catch (error) { throw toIpcError(error); }
}
