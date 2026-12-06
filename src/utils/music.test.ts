import { describe, expect, it } from "vitest";

import type { LibraryTrack, PlayHistoryEntry } from "@/types/library";
import { uniquePlayedTracks } from "@/utils/music";

function track(id: string): LibraryTrack {
  return {
    id,
    title: `Track ${id}`,
    artist: "Artist",
    album: "Album",
    albumArtist: "Artist",
    trackNumber: 1,
    discNumber: 1,
    year: null,
    genre: null,
    durationMs: 1_000,
    path: `/music/${id}.opus`,
    artworkUrl: null,
    addedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    playCount: 0,
    lastPlayedAt: null,
  };
}

function play(id: string, at: string): PlayHistoryEntry {
  return {
    id: Math.random(),
    trackId: id,
    track: track(id),
    title: `Track ${id}`,
    artist: "Artist",
    album: "Album",
    playedAt: at,
    msPlayed: 1_000,
    completed: true,
  };
}

describe("uniquePlayedTracks", () => {
  it("keeps the newest play of each track and preserves order", () => {
    const tracks = uniquePlayedTracks(
      [play("a", "2026-01-03"), play("b", "2026-01-02"), play("a", "2026-01-01")],
      8,
    );

    expect(tracks.map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  it("skips history rows whose track was deleted and respects the limit", () => {
    const missing = { ...play("gone", "2026-01-04"), track: null };
    const tracks = uniquePlayedTracks(
      [missing, play("a", "2026-01-03"), play("b", "2026-01-02")],
      1,
    );

    expect(tracks.map((entry) => entry.id)).toEqual(["a"]);
  });
});
