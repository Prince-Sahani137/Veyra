import type { LibraryTrack, PlayHistoryEntry } from "@/types/library";

export function playlistArtwork(trackIds: readonly string[], tracks: LibraryTrack[]): string | null {
  const first = trackIds[0];
  return tracks.find((track) => track.id === first)?.artworkUrl ?? null;
}

/**
 * Most-recent unique tracks for a "Recently played" rail.
 *
 * Play history is one row per play, so the same track can appear several
 * times. Keep the first (newest) occurrence and cap the result.
 */
export function uniquePlayedTracks(
  entries: readonly PlayHistoryEntry[],
  limit: number,
): LibraryTrack[] {
  const seen = new Set<string>();
  const tracks: LibraryTrack[] = [];
  for (const entry of entries) {
    const track = entry.track;
    if (!track || seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
    if (tracks.length >= limit) break;
  }
  return tracks;
}
export function songCount(count: number): string { return `${count} ${count === 1 ? "song" : "songs"}`; }
