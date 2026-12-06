import { describe, expect, it } from "vitest";

import {
  becauseYouListen,
  buildMixes,
  madeForYou,
  quickPicks,
  recommendAlbums,
  recommendArtists,
  topArtists,
  topGenres,
} from "@/utils/home";
import type {
  AlbumSummary,
  ArtistSummary,
  LibraryTrack,
  PlayHistoryEntry,
} from "@/types/library";

function track(
  id: string,
  artist: string,
  genre: string,
  playCount = 0,
): LibraryTrack {
  return {
    id,
    title: `Song ${id}`,
    artist,
    album: `${artist} album`,
    albumArtist: artist,
    trackNumber: 1,
    discNumber: 1,
    year: 2026,
    genre,
    durationMs: 180_000,
    path: `/music/${id}.flac`,
    artworkUrl: `veyra://artwork/${id}`,
    addedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    playCount,
    lastPlayedAt: null,
  };
}

function play(track: LibraryTrack, id = 1): PlayHistoryEntry {
  return {
    id,
    trackId: track.id,
    track,
    title: track.title,
    artist: track.artist,
    album: track.album,
    playedAt: "2026-12-05T08:00:00Z",
    msPlayed: 120_000,
    completed: true,
  };
}

const rock1 = track("a1", "Artist A", "Rock");
const rock2 = track("a2", "Artist A", "Rock");
const rock3 = track("a3", "Artist A", "Rock");
const pop1 = track("b1", "Artist B", "Pop");
const pop2 = track("b2", "Artist B", "Pop");
const pop3 = track("b3", "Artist B", "Pop");
const indie = track("c1", "Artist C", "Indie");
const tracks = [rock1, rock2, rock3, pop1, pop2, pop3, indie];
const history = [
  play(pop1, 1),
  play(pop1, 2),
  play(pop1, 3),
  play(pop1, 4),
  play(pop1, 5),
  play(pop2, 6),
];

describe("home taste engine", () => {
  it("ranks genres and artists by real listening", () => {
    expect(topGenres(tracks, history)[0]?.genre).toBe("Pop");
    expect(topArtists(tracks, history)[0]?.artist).toBe("Artist B");
    expect(topGenres(tracks, [])[0]).toBeDefined();
  });

  it("ignores generic provider genre tags", () => {
    const generic = tracks.map((entry) => ({ ...entry, genre: "Music" }));
    expect(topGenres(generic, [])).toEqual([]);
    expect(buildMixes(generic, [], 4).every((mix) => !mix.title.startsWith("Music"))).toBe(true);
  });

  it("builds made-for-you songs around the top artist and genre", () => {
    const picks = madeForYou(tracks, history, 4);
    expect(picks).toHaveLength(4);
    expect(picks[0]?.artist).toBe("Artist B");
    expect(picks[0]?.genre).toBe("Pop");
  });

  it("keeps quick picks stable for a day and respects exclusions", () => {
    const day = new Date(2026, 11, 5, 9);
    const first = quickPicks(tracks, history, new Set(["b1"]), 5, day);
    const second = quickPicks(tracks, history, new Set(["b1"]), 5, day);

    expect(first.map((entry) => entry.id)).toEqual(second.map((entry) => entry.id));
    expect(first).toHaveLength(5);
    expect(first.map((entry) => entry.id)).not.toContain("b1");
  });

  it("opens the because-you-listen rail with the top artist", () => {
    const rail = becauseYouListen(tracks, history, 5);
    expect(rail?.artist).toBe("Artist B");
    expect(rail?.tracks[0]?.id).toBe("b1");
    expect(rail?.tracks.slice(0, 3).every((entry) => entry.artist === "Artist B")).toBe(true);
    expect(rail?.tracks).toHaveLength(5);
  });

  it("creates one mix per strong genre and skips tiny genres", () => {
    const mixes = buildMixes(tracks, history, 4);
    expect(mixes[0]?.title).toBe("Pop mix");
    expect(mixes.map((mix) => mix.title)).toContain("Rock mix");
    expect(mixes.every((mix) => mix.trackIds.length >= 3)).toBe(true);
    expect(mixes.every((mix) => mix.artworkUrls.length > 0)).toBe(true);
  });

  it("falls back to artist mixes without genre tags", () => {
    const untagged = tracks.map((entry) => ({ ...entry, genre: null }));
    const mixes = buildMixes(untagged, [], 4);
    expect(mixes.map((mix) => mix.title)).toEqual(["Artist A mix", "Artist B mix"]);
    expect(mixes.every((mix) => mix.trackIds.length >= 3)).toBe(true);
    expect(mixes.every((mix) => mix.artworkUrls.length > 0)).toBe(true);
  });

  it("falls back to a library mix when nothing else can fill the rail", () => {
    const sparse = [rock1, rock2, pop1, pop2, indie].map((entry) => ({
      ...entry,
      genre: null,
    }));
    const mixes = buildMixes(sparse, [], 4);
    expect(mixes).toHaveLength(1);
    expect(mixes[0]?.id).toBe("mix-library");
    expect(mixes[0]?.trackIds).toHaveLength(sparse.length);
  });

  it("recommends albums and artists by listening weight", () => {
    const albums: AlbumSummary[] = [
      {
        id: "album-a",
        title: "Artist A album",
        artistId: "artist-a",
        artist: "Artist A",
        year: 2026,
        genre: "Rock",
        artworkUrl: null,
        addedAt: "2026-01-02T00:00:00Z",
        trackCount: 3,
        durationMs: 540_000,
      },
      {
        id: "album-b",
        title: "Artist B album",
        artistId: "artist-b",
        artist: "Artist B",
        year: 2026,
        genre: "Pop",
        artworkUrl: null,
        addedAt: "2026-01-01T00:00:00Z",
        trackCount: 3,
        durationMs: 540_000,
      },
    ];
    const artists: ArtistSummary[] = [
      { id: "artist-a", name: "Artist A", imageUrl: null, genres: ["Rock"], trackCount: 3, albumCount: 1 },
      { id: "artist-b", name: "Artist B", imageUrl: null, genres: ["Pop"], trackCount: 3, albumCount: 1 },
    ];

    expect(recommendAlbums(albums, tracks, history, 2)[0]?.id).toBe("album-b");
    expect(recommendArtists(artists, tracks, history, 2)[0]?.id).toBe("artist-b");
  });
});
