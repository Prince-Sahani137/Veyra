import { call } from "@/services/ipc";
import type { TrackSummary } from "@/types/models";

/** A stable cache identity so remote lyrics survive restarts. */
export function lyricsCacheKey(track: TrackSummary): string {
  if (track.isLocal) return track.id;
  return `${track.provider}:${track.id}:${track.durationMs}`;
}

/** Local `.lrc` first; the backend falls back to cached/opt-in LRCLIB results. */
export const lyricsService = {
  /**
   * `force` bypasses the 24-hour negative cache when the user asks to search
   * again for a track that had no online match.
   */
  get: (track: TrackSummary, options: { force?: boolean } = {}) =>
    call("lyrics_get", {
      query: {
        trackId: track.isLocal ? track.id : null,
        cacheKey: lyricsCacheKey(track),
        force: options.force ?? false,
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
      },
    }),
  online: () => call("lyrics_online"),
  setOnline: (enabled: boolean) => call("lyrics_set_online", { enabled }),
  /** Writes an edited or brand-new `.lrc` beside a local audio file. */
  saveLocal: (trackId: string, raw: string) =>
    call("lyrics_save_local", { trackId, raw }),
};
