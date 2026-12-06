import { ALBUM_SEEDS, trackId } from "@/data/mock/albums";
import type { Track } from "@/types/music";

function toMs(value: string): number {
  const [minutes = "0", seconds = "0"] = value.split(":");
  return (Number(minutes) * 60 + Number(seconds)) * 1000;
}

/**
 * Tracks are derived from the album seeds so ids, ordering and durations can
 * never disagree between the two lists.
 */
export const TRACKS: Track[] = ALBUM_SEEDS.flatMap((seed) =>
  seed.tracks.map(([title, duration], index) => ({
    id: trackId(seed.id, index + 1),
    title,
    artistId: seed.artistId,
    albumId: seed.id,
    trackNumber: index + 1,
    durationMs: toMs(duration),
    plays: 9_400 + ((index * 7_919 + seed.id.length * 1_331) % 940_000),
  })),
);

const TRACK_INDEX = new Map(TRACKS.map((track) => [track.id, track]));

export function getTrack(id: string): Track | undefined {
  return TRACK_INDEX.get(id);
}

export function getTracks(ids: readonly string[]): Track[] {
  return ids.flatMap((id) => {
    const track = TRACK_INDEX.get(id);
    return track ? [track] : [];
  });
}
