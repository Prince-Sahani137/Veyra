import { describe, expect, it } from "vitest";

import { buildDiscoverSeeds, toShelf } from "@/hooks/useYtDiscover";
import { artistCreditMatches } from "@/utils/home";
import type { PlayHistoryEntry } from "@/types/library";
import type { TrackSummary } from "@/types/models";
import type { ProviderShelf, ProviderTrack } from "@/types/providers";

const track = (id: string, artist = "Band"): ProviderTrack => ({
  provider: "ytmusic",
  id,
  title: `Song ${id}`,
  artist,
  album: null,
  durationMs: 1000,
  artworkUrl: null,
  streamUrl: null,
  externalUrl: null,
  license: null,
});

describe("artistCreditMatches", () => {
  it("matches complete artist credits and collaborations without matching partial names", () => {
    expect(artistCreditMatches("Chappell Roan", "chappell roan")).toBe(true);
    expect(artistCreditMatches("Chappell Roan, Dan Nigro", "Chappell Roan")).toBe(true);
    expect(artistCreditMatches("Another Artist", "Chappell Roan")).toBe(false);
    expect(artistCreditMatches("Chappell Roan", "Chappell")).toBe(false);
  });
});

describe("buildDiscoverSeeds", () => {
  it("uses the currently playing track before a history row exists", () => {
    const currentTrack: TrackSummary = {
      id: "ytmusic:current-song",
      title: "Current Song",
      artist: "Current Artist",
      album: null,
      artworkUrl: null,
      durationMs: 180_000,
      provider: "ytmusic",
      isLocal: false,
    };

    expect(buildDiscoverSeeds({
      recent: [],
      top: [],
      liked: [],
      history: [],
      onlineLikes: [],
      favoriteArtists: [],
      currentTrack,
    })).toEqual([{ title: "Current Song", artist: "Current Artist" }]);
  });

  it("uses provider playback history even when the local library is empty", () => {
    const online = track("pinkponyclub", "Chappell Roan");
    const history = [{
      id: 1,
      trackId: null,
      track: null,
      title: online.title,
      artist: online.artist,
      album: "",
      playedAt: "2026-12-09T00:00:00Z",
      msPlayed: 30_000,
      completed: false,
      sourceId: online.id,
      playRef: JSON.stringify({ kind: "provider", track: online }),
    }] as PlayHistoryEntry[];

    expect(buildDiscoverSeeds({
      recent: [],
      top: [],
      liked: [],
      history,
      onlineLikes: [],
      favoriteArtists: [],
      currentTrack: null,
    })).toEqual([{ title: online.title, artist: online.artist }]);
  });

  it("uses persisted online likes as seeds and only keeps one seed per artist", () => {
    const first = track("one", "Chappell Roan");
    const duplicate = track("two", "chappell roan");
    const other = track("three", "Mitski");

    expect(buildDiscoverSeeds({
      recent: [],
      top: [],
      liked: [],
      history: [],
      onlineLikes: [first, duplicate, other],
      favoriteArtists: [],
      currentTrack: null,
    })).toEqual([
      { title: first.title, artist: first.artist },
      { title: other.title, artist: other.artist },
    ]);
  });
});

describe("toShelf", () => {
  it("turns a radio into a playable online 'because' shelf", () => {
    const shelf: ProviderShelf = {
      key: "yt-because-abc",
      title: "Because you listened to X",
      subtitle: "More like Band",
      tracks: [track("aaaaaaaaaaa"), track("bbbbbbbbbbb")],
    };
    const result = toShelf(shelf);
    expect(result.kind).toBe("because");
    expect(result.label).toBe("online");
    expect(result.tracks).toHaveLength(2);
    expect(result.tracks[0]).toMatchObject({ isLocal: false, provider: "ytmusic" });
    expect(result.tracks[0]?.reference).toEqual({ kind: "provider", track: shelf.tracks[0] });
  });

  it("treats YouTube's own carousels as quick picks", () => {
    expect(toShelf({ key: "yt-quick-picks", title: "Quick picks", subtitle: null, tracks: [] }).kind).toBe("quick-picks");
  });
});
