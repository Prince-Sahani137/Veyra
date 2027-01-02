import { call } from "@/services/ipc";
import type { TrackQuery } from "@/types/library";

export const libraryService = {
  stats: () => call("library_stats"),
  folders: () => call("library_folders"),
  tracks: (query: TrackQuery = {}) => call("library_tracks", { page: 1, pageSize: 100, ...query }),
  albums: (query: { query?: string; sort?: string; limit?: number; offset?: number } = {}) => call("library_albums", query),
  album: (id: string) => call("library_album", { id }),
  artists: (query: { query?: string; sort?: string; limit?: number; offset?: number } = {}) => call("library_artists", query),
  artist: (id: string) => call("library_artist", { id }),
  addFolder: (path: string) => call("library_add_folder", { path }),
  removeFolder: (path: string) => call("library_remove_folder", { path }),
  scanStart: (path: string) => call("library_scan_start", { path }),
  scanCancel: () => call("library_scan_cancel"),
  updateTrack: (trackId: string, update: import("@/types/library").TrackMetadataUpdate) => call("library_update_track", { trackId, update }),
  likedList: () => call("liked_list"),
  likedToggle: (trackId: string) => call("liked_toggle", { trackId }),
  playlistList: () => call("playlist_list"),
  createPlaylist: (name: string, description = "") => call("playlist_create", { name, description }),
  deletePlaylist: (id: string) => call("playlist_delete", { id }),
  playlistAddTrack: (playlistId: string, trackId: string) => call("playlist_add_track", { playlistId, trackId }),
  playlistRemoveTrack: (playlistId: string, trackId: string) => call("playlist_remove_track", { playlistId, trackId }),
  playlistReorder: (playlistId: string, from: number, to: number) => call("playlist_reorder", { playlistId, from, to }),
  playlistUpdate: (id: string, name: string, description = "") => call("playlist_update", { id, name, description }),
};
