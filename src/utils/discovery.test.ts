import { describe, expect, it } from "vitest";

import type { LibraryTrack } from "@/types/library";
import type { RecommendedTrack, Shelf } from "@/types/recommend";
import {
  buildMixItems,
  forgottenFavorites,
  freshTracks,
  neverPlayed,
  newArtists,
  pickHeroPool,
  shuffled,
  trackKey,
} from "@/utils/discovery";

const online = (id: string, artist = "Band", title = `Song ${id}`): RecommendedTrack => ({
  id: `ytmusic:${id}`,
  title,
  artist,
  album: null,
  durationMs: 1000,
  artworkUrl: `https://img/${id}.jpg`,
  provider: "ytmusic",
  isLocal: false,
  reference: {
    kind: "provider",
    track: {
      provider: "ytmusic",
      id,
      title,
      artist,
      album: null,
      durationMs: 1000,
      artworkUrl: null,
      streamUrl: null,
      externalUrl: null,
      license: null,
    },
  },
});

const local = (id: string): RecommendedTrack => ({
  id,
  title: `Local ${id}`,
  artist: "Home",
  album: null,
  durationMs: 1000,
  artworkUrl: null,
  provider: "local",
  isLocal: true,
  reference: { kind: "local", trackId: id },
});

const shelf = (key: string, kind: string, tracks: RecommendedTrack[], title = key): Shelf => ({
  key,
  kind: kind as Shelf["kind"],
  title,
  subtitle: null,
  label: "online",
  tracks,
  albums: [],
});

const libraryTrack = (over: Partial<LibraryTrack>): LibraryTrack => ({
  id: "t",
  title: "T",
  artist: "A",
  album: "Al",
  albumArtist: "A",
  trackNumber: 1,
  discNumber: 1,
  year: null,
  genre: null,
  durationMs: 1000,
  path: "/m/t.flac",
  artworkUrl: null,
  addedAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  playCount: 0,
  lastPlayedAt: null,
  ...over,
});

describe("trackKey", () => {
  it("ignores case, punctuation and bracketed suffixes", () => {
    expect(trackKey("Song (feat. X) [Remastered]", "The Band!")).toBe(trackKey("song", "the band"));
  });
});

describe("freshTracks", () => {
  it("keeps only online songs that are not in the library, once each", () => {
    const owned = new Set([trackKey("Song a", "Band")]);
    const shelves = [
      shelf("s1", "because", [online("a"), online("b"), local("l1")]),
      shelf("s2", "quick-picks", [online("b"), online("c")]),
    ];
    const ids = freshTracks(shelves, owned, []).map((track) => track.id);
    expect(ids).toEqual(["ytmusic:b", "ytmusic:c"]);
  });

  it("drops songs the listener hid", () => {
    const shelves = [shelf("s1", "because", [online("a"), online("b")])];
    expect(freshTracks(shelves, new Set(), ["ytmusic:a"]).map((track) => track.id)).toEqual(["ytmusic:b"]);
  });
});

describe("pickHeroPool", () => {
  it("prefers the YouTube Music mix and labels it", () => {
    const tracks = [online("1"), online("2"), online("3"), online("4")];
    const pool = pickHeroPool(
      [shelf("quick-picks", "quick-picks", tracks), shelf("yt-quick-picks", "quick-picks", tracks)],
      [],
    );
    expect(pool?.label).toBe("For you · YouTube Music mix");
    expect(pool?.online).toBe(true);
  });

  it("skips shelves that are too short and returns null when none fit", () => {
    expect(pickHeroPool([shelf("quick-picks", "quick-picks", [local("1"), local("2")])], [])).toBeNull();
  });
});

describe("buildMixItems", () => {
  it("makes two daily mixes and a discovery mix from new songs", () => {
    const four = (prefix: string) => ["1", "2", "3", "4"].map((n) => local(`${prefix}${n}`));
    const shelves = [
      shelf("daily-mix-1", "daily-mix", four("a"), "Daily Mix 1"),
      shelf("daily-mix-2", "daily-mix", four("b"), "Daily Mix 2"),
      shelf("daily-mix-3", "daily-mix", four("c"), "Daily Mix 3"),
    ];
    const fresh = ["1", "2", "3", "4"].map((n) => online(n));
    const items = buildMixItems(shelves, fresh, [], []);
    expect(items.map((item) => item.title)).toEqual(["Daily Mix 1", "Daily Mix 2", "Discovery Mix"]);
  });

  it("falls back to library mixes when nothing else exists", () => {
    const items = buildMixItems(
      [],
      [],
      [{ id: "m1", title: "Rock mix", description: "", trackIds: ["x"], artworkUrls: ["art.jpg"] }],
      [],
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.refs).toEqual([{ kind: "local", trackId: "x" }]);
  });
});

describe("newArtists", () => {
  it("lists artists missing from the library, most suggested first", () => {
    const fresh = [online("1", "Known"), online("2", "New A"), online("3", "New B"), online("4", "New B")];
    const result = newArtists(fresh, new Set(["known"]));
    expect(result.map((artist) => artist.name)).toEqual(["New B", "New A"]);
  });
});

describe("library rediscovery", () => {
  it("finds favourites not heard for a month and never-played tracks", () => {
    const now = Date.parse("2026-12-06T00:00:00Z");
    const tracks = [
      libraryTrack({ id: "old", playCount: 9, lastPlayedAt: "2026-01-01T00:00:00Z" }),
      libraryTrack({ id: "fresh", playCount: 9, lastPlayedAt: "2026-12-01T00:00:00Z" }),
      libraryTrack({ id: "new", playCount: 0 }),
    ];
    expect(forgottenFavorites(tracks, now).map((track) => track.id)).toEqual(["old"]);
    expect(neverPlayed(tracks).map((track) => track.id)).toEqual(["new"]);
  });
});

describe("shuffled", () => {
  it("keeps every item and does not mutate the input", () => {
    const input = [1, 2, 3, 4, 5];
    const result = shuffled(input, () => 0.3);
    expect([...result].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});
