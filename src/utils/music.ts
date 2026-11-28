import { getAlbum, getTrack } from "@/data/mock";

/** Artwork for a playlist: the cover of its first track, or null when empty. */
export function playlistArtwork(trackIds: readonly string[]): string | null {
  const first = trackIds[0];
  if (!first) return null;
  const track = getTrack(first);
  if (!track) return null;
  return getAlbum(track.albumId)?.artworkUrl ?? null;
}

/** "12 songs" / "1 song", used in card subtitles. */
export function songCount(count: number): string {
  return `${count} ${count === 1 ? "song" : "songs"}`;
}
