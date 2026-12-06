import { call } from "@/services/ipc";
import type {
  ImportPlaylist,
  ImportProgress,
  ImportReadiness,
  ImportReport,
  ImportSelection,
  ImportedItem,
  SpotifyImportData,
} from "@/types/import";

export const importService = {
  readiness: (): Promise<ImportReadiness> => call("import_readiness"),
  spotifyRead: (): Promise<SpotifyImportData> => call("spotify_import_read"),
  runSpotify: (selection: ImportSelection): Promise<ImportReport> =>
    call("import_run_spotify", { selection }),
  runFile: (path: string, selection: ImportSelection): Promise<ImportReport> =>
    call("import_run_file", { path, selection }),
  runSpotifyUrl: (url: string, selection: ImportSelection): Promise<ImportReport> =>
    call("import_run_spotify_url", { url, selection }),
  runSpotifyPublic: (url: string, selection: ImportSelection): Promise<ImportReport> =>
    call("import_run_spotify_public", { url, selection }),
  cancel: (): Promise<boolean> => call("import_cancel"),
  playlistItems: (playlistId: string): Promise<ImportedItem[]> =>
    call("import_playlist_items", { playlistId }),
  rematch: (playlistId: string): Promise<ImportReport> =>
    call("import_rematch", { playlistId }),
} as const;

export type {
  ImportPlaylist,
  ImportProgress,
  ImportReadiness,
  ImportReport,
  ImportSelection,
  ImportedItem,
  SpotifyImportData,
};
