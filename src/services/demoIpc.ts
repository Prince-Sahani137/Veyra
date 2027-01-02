import { ALBUMS, ARTISTS, PLAYLISTS, RECENTLY_PLAYED, TRACKS, getAlbum, getArtist, getTrack } from "@/data/mock";
import { IpcError, type CommandMap, type IpcCommand, type IpcTransport } from "@/services/ipc";
import type { AlbumSummary, ArtistSummary, LibraryTrack, PlayHistoryEntry, Playlist, QueueSnapshot } from "@/types/library";

/** Explicit, labelled in-memory demo. Never selected in the native application. */
export function createDemoIpcTransport(): IpcTransport {
  const liked = new Set(TRACKS.slice(0, 3).map((track) => track.id));
  let playlists: Playlist[] = PLAYLISTS.map((playlist) => ({ id: playlist.id, name: playlist.name, description: playlist.description, createdAt: playlist.createdAt, updatedAt: playlist.createdAt, trackIds: [...playlist.trackIds], importedCount: 0 }));
  let queue: string[] = [];
  let searches: string[] = [];
  let history: PlayHistoryEntry[] = RECENTLY_PLAYED.map((entry, index) => ({ id: index + 1, trackId: entry.trackId, track: backendTrack(entry.trackId), title: "", artist: "", album: "", playedAt: entry.playedAt, msPlayed: 0, completed: true }));
  let historyEnabled = true;
  function backendTrack(id: string): LibraryTrack | null {
    const track = getTrack(id);
    if (!track) return null;
    const album = getAlbum(track.albumId);
    const artist = getArtist(track.artistId);
    return { id, title: track.title, artist: artist?.name ?? "Unknown artist", album: album?.title ?? "Unknown album", albumArtist: artist?.name ?? "Unknown artist", trackNumber: track.trackNumber, discNumber: 1, year: album?.year ?? null, genre: album?.genre ?? null, durationMs: track.durationMs, path: `demo://${id}`, artworkUrl: album?.artworkUrl ?? null, addedAt: album?.addedAt ?? "", updatedAt: album?.addedAt ?? "", playCount: track.plays, lastPlayedAt: null };
  }
  const albums = (): AlbumSummary[] => ALBUMS.map((album) => ({ id: album.id, title: album.title, artistId: album.artistId, artist: getArtist(album.artistId)?.name ?? "Unknown artist", year: album.year, genre: album.genre, artworkUrl: album.artworkUrl, addedAt: album.addedAt, trackCount: album.trackIds.length, durationMs: album.trackIds.reduce((sum, id) => sum + (getTrack(id)?.durationMs ?? 0), 0) }));
  const artists = (): ArtistSummary[] => ARTISTS.map((artist) => ({ id: artist.id, name: artist.name, imageUrl: artist.imageUrl, genres: artist.genres, trackCount: TRACKS.filter((track) => track.artistId === artist.id).length, albumCount: ALBUMS.filter((album) => album.artistId === artist.id).length }));
  const matches = (track: LibraryTrack, query?: string) => {
    const needle = query?.trim().toLowerCase();
    return !needle || needle.split(/\s+/).every((part) => `${track.title} ${track.artist} ${track.album} ${track.albumArtist} ${track.genre ?? ""}`.toLowerCase().includes(part));
  };
  const queueSnapshot = (): QueueSnapshot => ({ entries: queue.flatMap((trackId, position) => { const track = backendTrack(trackId); return track ? [{ position, trackId, title: track.title, artist: track.artist, album: track.album, durationMs: track.durationMs, artworkUrl: track.artworkUrl, isLocal: true, provider: null, providerTrack: null }] : []; }), currentIndex: queue.length ? 0 : null });
  const missing = (): never => { throw new IpcError("NOT_FOUND", "That demo item does not exist."); };
  const invoke = async <K extends IpcCommand>(command: K, args: CommandMap[K]["args"]): Promise<CommandMap[K]["result"]> => {
    let value: unknown;
    switch (command) {
      case "app_info": value = { name: "Veyra Demo", version: "0.1.0", identifier: "demo.veyra", description: "Explicit in-memory demo transport", homepage: "", platform: "browser-demo", discordConfigured: false }; break;
      case "app_paths": value = { configDir: "demo", dataDir: "demo", cacheDir: "demo", logDir: "demo", downloadsDir: "demo/downloads" }; break;
      case "app_user_name": value = null; break;
      case "open_external": value = null; break;
      case "ping": value = (args as CommandMap["ping"]["args"]).message; break;
      case "player_get_state": value = { status: "idle", track: null, positionMs: 0, durationMs: 0, volume: 0.8, muted: false, shuffle: false, repeat: "off", queueLen: queue.length, queueIndex: null, source: null, outputDevice: null, gapless: true }; break;
      case "player_play_track": case "player_play_context": case "player_play_refs": case "player_play_queue": case "player_pause": case "player_resume": case "player_toggle": case "player_stop": case "player_next": case "player_previous": case "player_seek": case "player_set_volume": case "player_set_muted": case "player_set_shuffle": case "player_set_repeat": value = { status: "idle", track: null, positionMs: 0, durationMs: 0, volume: 0.8, muted: false, shuffle: false, repeat: "off", queueLen: queue.length, queueIndex: null, source: null, outputDevice: null, gapless: true }; break;
      case "player_devices": value = []; break;
      case "player_set_device": throw new IpcError("UNAVAILABLE", "Output device selection requires the desktop app and a native audio device.");
      case "player_set_gapless": throw new IpcError("UNAVAILABLE", "Gapless playback requires the desktop app and a native audio device.");
      case "audio_settings": value = { eqEnabled: false, eqPreampDb: 0, eqBands: Array.from({ length: 10 }, () => 0), normalization: "off", crossfadeMs: 0 }; break;
      case "audio_spectrum": value = Array.from({ length: 16 }, () => 0); break;
      case "audio_profiles": value = {}; break;
      case "audio_profile_save": case "audio_profile_delete": throw new IpcError("UNSUPPORTED", "Device sound profiles need the desktop app and a native audio output.");
      case "set_audio_settings": value = (args as { settings: unknown }).settings; break;
      case "playback_settings": value = { autoplay: true, shuffleStyle: "random" }; break;
      case "set_playback_autoplay": value = { autoplay: (args as { enabled: boolean }).enabled, shuffleStyle: "random" }; break;
      case "set_playback_shuffle_style": value = { autoplay: true, shuffleStyle: (args as { style: string }).style }; break;
      case "library_stats": value = { tracks: TRACKS.length, albums: ALBUMS.length, artists: ARTISTS.length, folders: 1, durationMs: TRACKS.reduce((sum, track) => sum + track.durationMs, 0) }; break;
      case "library_folders": value = [{ path: "demo://music", trackCount: TRACKS.length, lastScanAt: null, status: "demo" }]; break;
      case "library_tracks": {
        const input = args as CommandMap["library_tracks"]["args"];
        const filter = input.filter ?? {};
        const list = TRACKS.flatMap((track) => backendTrack(track.id) ?? []).filter((track) => matches(track, input.query) && (!filter.artist || track.artist === filter.artist) && (!filter.album || track.album === filter.album) && (!filter.albumArtist || track.albumArtist === filter.albumArtist) && (!filter.genre || track.genre === filter.genre) && (!filter.year || track.year === filter.year) && (!filter.liked || liked.has(track.id)) && (!filter.queueOnly || queue.includes(track.id)) && (!filter.ids || filter.ids.includes(track.id)));
        const sort = input.sort ?? "title";
        list.sort((a, b) => sort === "artist" ? a.artist.localeCompare(b.artist) || a.album.localeCompare(b.album) || a.trackNumber - b.trackNumber : sort === "album" ? a.album.localeCompare(b.album) || a.trackNumber - b.trackNumber : sort === "duration" ? b.durationMs - a.durationMs : sort === "recent" ? b.addedAt.localeCompare(a.addedAt) : sort === "plays" ? b.playCount - a.playCount : a.title.localeCompare(b.title));
        const page = input.page ?? 1;
        const size = input.pageSize ?? 100;
        value = list.slice((page - 1) * size, page * size);
        break;
      }
      case "library_albums": {
        const input = args as CommandMap["library_albums"]["args"];
        const needle = input.query?.toLowerCase();
        const list = albums().filter((album) => !needle || `${album.title} ${album.genre} ${album.artist}`.toLowerCase().includes(needle)).sort((a, b) => input.sort === "title" ? a.title.localeCompare(b.title) : input.sort === "year" ? (b.year ?? 0) - (a.year ?? 0) : input.sort === "artist" ? a.artist.localeCompare(b.artist) : b.addedAt.localeCompare(a.addedAt));
        value = list.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 1000));
        break;
      }
      case "library_album": { const id = (args as CommandMap["library_album"]["args"]).id; const album = albums().find((entry) => entry.id === id); if (!album) missing(); value = { album, tracks: ALBUMS.find((entry) => entry.id === id)?.trackIds.flatMap((trackId) => backendTrack(trackId) ?? []) ?? [] }; break; }
      case "library_artists": {
        const input = args as CommandMap["library_artists"]["args"];
        const needle = input.query?.toLowerCase();
        const list = artists().filter((artist) => !needle || `${artist.name} ${artist.genres.join(" ")}`.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name));
        value = list.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 1000));
        break;
      }
      case "library_artist": { const id = (args as CommandMap["library_artist"]["args"]).id; const artist = artists().find((entry) => entry.id === id); if (!artist) missing(); value = { artist, albums: albums().filter((album) => album.artistId === id), tracks: TRACKS.filter((track) => track.artistId === id).flatMap((track) => backendTrack(track.id) ?? []) }; break; }
      case "library_add_folder": case "library_remove_folder": value = [{ path: "demo://music", trackCount: TRACKS.length, lastScanAt: null, status: "demo" }]; break;
      case "library_scan_start": case "library_scan_cancel": value = null; break;
      case "library_artwork": value = []; break;
      case "library_update_track": throw new IpcError("UNSUPPORTED", "Tag editing needs a local file opened in the desktop app.");
      case "liked_list": value = [...liked].flatMap((id) => backendTrack(id) ?? []); break;
      case "liked_toggle": { const id = (args as CommandMap["liked_toggle"]["args"]).trackId; if (!getTrack(id)) missing(); const next = !liked.has(id); if (next) liked.add(id); else liked.delete(id); value = next; break; }
      case "playlist_list": value = playlists; break;
      case "playlist_create": { const input = args as CommandMap["playlist_create"]["args"]; const now = new Date().toISOString(); const created: Playlist = { id: `demo-playlist-${Date.now()}`, name: input.name.trim(), description: input.description?.trim() ?? "", createdAt: now, updatedAt: now, trackIds: [], importedCount: 0 }; playlists = [created, ...playlists]; value = created; break; }
      case "playlist_delete": { const id = (args as CommandMap["playlist_delete"]["args"]).id; playlists = playlists.filter((playlist) => playlist.id !== id); value = null; break; }
      case "playlist_add_track": case "playlist_remove_track": { const input = args as CommandMap["playlist_add_track"]["args"]; const playlist = playlists.find((item) => item.id === input.playlistId); if (!playlist || !getTrack(input.trackId)) return missing(); const adding = command === "playlist_add_track"; playlist.trackIds = adding && !playlist.trackIds.includes(input.trackId) ? [...playlist.trackIds, input.trackId] : adding ? playlist.trackIds : playlist.trackIds.filter((id) => id !== input.trackId); value = { ...playlist }; break; }
      case "playlist_reorder": { const input = args as CommandMap["playlist_reorder"]["args"]; const playlist = playlists.find((item) => item.id === input.playlistId); if (!playlist || input.from >= playlist.trackIds.length || input.to >= playlist.trackIds.length) return missing(); const [moved] = playlist.trackIds.splice(input.from, 1); if (moved === undefined) return missing(); playlist.trackIds.splice(input.to, 0, moved); value = { ...playlist }; break; }
      case "playlist_update": { const input = args as CommandMap["playlist_update"]["args"]; const playlist = playlists.find((item) => item.id === input.id); if (!playlist) return missing(); playlist.name = input.name; playlist.description = input.description ?? ""; value = { ...playlist }; break; }
      case "queue_list": value = queueSnapshot(); break;
      case "queue_add": { const ids = (args as CommandMap["queue_add"]["args"]).trackIds; if (ids.some((id) => !getTrack(id))) missing(); queue = [...queue, ...ids]; value = queueSnapshot(); break; }
      case "queue_remove_at": { const index = (args as CommandMap["queue_remove_at"]["args"]).index; queue = queue.filter((_, position) => position !== index); value = queueSnapshot(); break; }
      case "queue_shuffle": { const [head, ...rest] = queue; for (let i = rest.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j]!, rest[i]!]; } queue = head ? [head, ...rest] : []; value = queueSnapshot(); break; }
      case "queue_save_as_playlist": {
        const input = args as CommandMap["queue_save_as_playlist"]["args"];
        if (queue.length === 0) throw new IpcError("INVALID_INPUT", "The queue is empty.");
        const id = `queue-${Date.now()}`;
        const createdAt = new Date().toISOString();
        const playlist: Playlist = { id, name: input.name, description: input.description ?? "Saved from the queue", createdAt, updatedAt: createdAt, trackIds: [...queue], importedCount: 0 };
        playlists = [playlist, ...playlists];
        value = playlist;
        break;
      }
      case "queue_add_refs": { const ids = (args as CommandMap["queue_add_refs"]["args"]).refs.flatMap((ref) => (ref.kind === "local" ? [ref.trackId] : [])); queue = [...queue, ...ids]; value = queueSnapshot(); break; }
      case "queue_replace_refs": { const refs = (args as CommandMap["queue_replace_refs"]["args"]).refs; queue = refs.flatMap((ref) => (ref.kind === "local" ? [ref.trackId] : [])); value = queueSnapshot(); break; }
      case "queue_clear": queue = []; value = queueSnapshot(); break;
      case "queue_play_next": { const ids = (args as CommandMap["queue_play_next"]["args"]).trackIds; queue = [...ids, ...queue]; value = queueSnapshot(); break; }
      case "queue_reorder": { const { from, to } = args as CommandMap["queue_reorder"]["args"]; const [id] = queue.splice(from, 1); if (id) queue.splice(to, 0, id); value = queueSnapshot(); break; }
      case "search_history_list": value = searches.map((query) => ({ query, createdAt: "", lastUsedAt: "", useCount: 1 })); break;
      case "search_history_add": { const query = (args as CommandMap["search_history_add"]["args"]).query.trim(); searches = query ? [query, ...searches.filter((entry) => entry.toLowerCase() !== query.toLowerCase())].slice(0, 8) : searches; value = searches.map((query) => ({ query, createdAt: "", lastUsedAt: "", useCount: 1 })); break; }
      case "search_history_clear": searches = []; value = null; break;
      case "history_list": value = history; break;
      case "history_record": { const input = args as CommandMap["history_record"]["args"]; const track = backendTrack(input.trackId); if (!track) return missing(); const entry = { id: Date.now(), trackId: input.trackId, track, title: track.title, artist: track.artist, album: track.album, playedAt: new Date().toISOString(), msPlayed: input.msPlayed ?? 0, completed: input.completed ?? false, sourceId: null, playRef: null, artworkUrl: null, durationMs: 0 }; history = [entry, ...history.filter((item) => item.trackId !== input.trackId)].slice(0, 100); value = entry; break; }
      case "history_clear": history = []; value = null; break;
      case "history_enabled_get": value = historyEnabled; break;
      case "history_enabled_set": historyEnabled = (args as CommandMap["history_enabled_set"]["args"]).enabled; value = historyEnabled; break;
      case "stats_get": value = { totalPlays: 0, totalListenedMs: 0, uniqueSongs: 0, songs: [], artists: [], topAlbums: [], topGenres: [], listened24hMs: 0, listened7dMs: 0, listened30dMs: 0, listeningStreakDays: 0 }; break;
      // The browser preview has no network, credentials or OS access, so these are
      // reported as unavailable rather than faked.
      case "provider_list": value = { providers: [], credentialBackend: "unavailable", spotifyRedirectUri: "" }; break;
      case "integrations_status": value = { discord: { supported: false, configured: false, enabled: false, status: "disabled" }, trayAvailable: false, closeToTray: false, mediaControlsActive: false, credentialBackend: "unavailable" }; break;
      case "lyrics_get": value = { source: "none", synced: false, lines: [] }; break;
      case "lyrics_online": value = false; break;
      case "lyrics_save_local": throw new IpcError("UNSUPPORTED", "Saving a local .lrc file needs the desktop app.");
      case "recommend_status": value = { mode: "local", lastfmConfigured: false, lastGeneratedAt: null, refreshing: false, sources: ["local"] }; break;
      case "recommend_set_mode": value = { mode: (args as CommandMap["recommend_set_mode"]["args"]).mode, lastfmConfigured: false, lastGeneratedAt: null, refreshing: false, sources: ["local"] }; break;
      case "recommend_set_lastfm_key": value = { mode: "local", lastfmConfigured: Boolean((args as CommandMap["recommend_set_lastfm_key"]["args"]).key), lastGeneratedAt: null, refreshing: false, sources: ["local"] }; break;
      case "recommend_clear_cache": value = null; break;
      case "import_readiness": value = { connected: false, canImport: false, scopes: [], missingScopes: ["playlist-read-private", "playlist-read-collaborative", "user-library-read", "user-follow-read"] }; break;
      case "import_playlist_items": value = []; break;
      case "lyrics_set_online":
      case "recommend_shelves":
      case "recommend_refresh":
      case "spotify_import_read":
      case "import_run_spotify":
      case "import_run_file":
      case "import_run_spotify_url":
      case "import_run_spotify_public":
      case "import_cancel":
      case "import_rematch":
        throw new IpcError("UNSUPPORTED", "Playlist import needs the desktop app.");
      case "spotify_playback_capabilities": value = { available: false, platformSupported: false, requiresPremium: true, reason: "Spotify playback needs the Veyra desktop or Android app; the browser demo has no native audio engine." }; break;
      case "spotify_playback_status": value = false; break;
      case "spotify_playback_disconnect": value = null; break;
      case "ytmusic_cache_status": case "ytmusic_cache_clear": value = { cached: 0, limit: 10, totalBytes: 0 }; break;
      case "ytmusic_cache_refresh": value = null; break;
      case "provider_set_client_id": case "provider_search": case "provider_enrich_tracks": case "provider_prefetch_stream": case "provider_download_track": case "provider_set_enabled": case "provider_ytdlp_options": case "provider_set_ytdlp_options": case "provider_ytdlp_update": case "provider_discover": case "player_play_provider_track": case "spotify_auth_start": case "spotify_disconnect": case "spotify_remote_state": case "spotify_remote_control": case "spotify_playback_login_start": case "integrations_set": case "desktop_backdrop":
        throw new IpcError("UNSUPPORTED", "This needs the desktop app; the browser preview cannot reach providers or the OS.");
      default: { const exhaustive: never = command; throw new IpcError("UNAVAILABLE", `Demo command ${String(exhaustive)} is not implemented.`); }
    }
    return value as CommandMap[K]["result"];
  };
  return { invoke };
}

export const demoIpcTransport = createDemoIpcTransport();
