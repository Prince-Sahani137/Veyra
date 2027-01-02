import { beforeEach, describe, expect, it, vi } from "vitest";

import { autoplayCandidates, autoplayRefs } from "@/hooks/useAutoplay";
import { historyService } from "@/services/history";
import { libraryService } from "@/services/library";
import { playbackSettingsService } from "@/services/playbackSettings";
import { recommendService } from "@/services/recommend";
import type { LibraryTrack, PlayHistoryEntry } from "@/types/library";
import type { TrackSummary } from "@/types/models";
import type { RecommendedTrack, Shelves } from "@/types/recommend";

vi.mock("@/services/library", () => ({ libraryService: { tracks: vi.fn() } }));
vi.mock("@/services/history", () => ({ historyService: { played: vi.fn() } }));
vi.mock("@/services/playbackSettings", () => ({
  playbackSettingsService: { get: vi.fn() },
}));
vi.mock("@/services/events", () => ({ onQueueEnded: vi.fn() }));
vi.mock("@/services/recommend", () => ({ recommendService: { shelves: vi.fn() } }));

function track(id: string, artist: string, playCount = 0): LibraryTrack {
  return {
    id,
    title: id,
    artist,
    album: "Album",
    albumArtist: artist,
    trackNumber: 1,
    discNumber: 1,
    year: 2026,
    genre: "Ambient",
    durationMs: 180_000,
    path: `/music/${id}.flac`,
    artworkUrl: null,
    addedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    playCount,
    lastPlayedAt: null,
  };
}

function played(trackId: string, minutesAgo: number): PlayHistoryEntry {
  return {
    id: 1,
    trackId,
    track: null,
    title: trackId,
    artist: "",
    album: "",
    playedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    msPlayed: 0,
    completed: true,
  };
}

const last: TrackSummary = {
  id: "last",
  title: "Last",
  artist: "Aster Vale",
  album: null,
  artworkUrl: null,
  durationMs: 180_000,
  provider: "local",
  isLocal: true,
};

describe("autoplayCandidates", () => {
  beforeEach(() => {
    vi.mocked(playbackSettingsService.get).mockReset().mockResolvedValue({ autoplay: true, shuffleStyle: "random" });
    vi.mocked(historyService.played).mockReset().mockResolvedValue([]);
    vi.mocked(recommendService.shelves).mockReset();
    vi.mocked(libraryService.tracks).mockReset().mockResolvedValue([
      track("last", "Aster Vale", 99),
      track("recent", "Aster Vale", 50),
      track("same", "Aster Vale", 10),
      track("other", "Field Notes", 40),
    ]);
  });

  it("does nothing without a finished track", async () => {
    expect(await autoplayCandidates(null)).toEqual([]);
    expect(libraryService.tracks).not.toHaveBeenCalled();
  });

  it("prefers the same artist and skips the last track and today's plays", async () => {
    vi.mocked(historyService.played).mockResolvedValue([played("recent", 30)]);
    expect(await autoplayCandidates(last)).toEqual(["same", "other"]);
  });

  it("returns nothing when autoplay is off", async () => {
    vi.mocked(playbackSettingsService.get).mockResolvedValue({ autoplay: false, shuffleStyle: "random" });
    expect(await autoplayCandidates(last)).toEqual([]);
  });
});

function recommended(id: string, isLocal = true): RecommendedTrack {
  return {
    id,
    title: id,
    artist: "Aster Vale",
    album: null,
    durationMs: 180_000,
    artworkUrl: null,
    provider: isLocal ? "local" : "jamendo",
    isLocal,
    reference: isLocal
      ? { kind: "local", trackId: id }
      : {
          kind: "provider",
          track: {
            provider: "jamendo",
            id,
            title: id,
            artist: "Aster Vale",
            album: null,
            durationMs: 180_000,
            artworkUrl: null,
            streamUrl: "https://usercontent.jamendo.com/x.mp3",
            externalUrl: null,
            license: null,
          },
        },
  };
}

function shelves(tracks: RecommendedTrack[]): Shelves {
  return {
    generatedAt: 1,
    mode: "online",
    coldStart: false,
    shelves: [
      {
        key: "quick-picks",
        kind: "quick-picks",
        title: "Quick picks",
        subtitle: null,
        label: tracks.some((track) => !track.isLocal) ? "online" : "local",
        tracks,
        albums: [],
      },
    ],
  };
}

describe("autoplayRefs", () => {
  beforeEach(() => {
    vi.mocked(playbackSettingsService.get).mockReset().mockResolvedValue({ autoplay: true, shuffleStyle: "random" });
    vi.mocked(historyService.played).mockReset().mockResolvedValue([]);
    vi.mocked(recommendService.shelves).mockReset();
    vi.mocked(libraryService.tracks).mockReset().mockResolvedValue([
      track("same", "Aster Vale"),
      track("other", "Field Notes"),
    ]);
  });

  it("continues with Quick picks, including provider references", async () => {
    vi.mocked(recommendService.shelves).mockResolvedValue(
      shelves([recommended("last"), recommended("local-1"), recommended("remote-1", false)]),
    );
    const refs = await autoplayRefs(last);
    expect(refs).toEqual([
      { kind: "local", trackId: "local-1" },
      expect.objectContaining({ kind: "provider" }),
    ]);
  });

  it("falls back to the local library when shelves are unavailable", async () => {
    vi.mocked(recommendService.shelves).mockRejectedValue(new Error("no native app"));
    const refs = await autoplayRefs(last);
    expect(refs).toEqual([
      { kind: "local", trackId: "same" },
      { kind: "local", trackId: "other" },
    ]);
  });

  it("does nothing when autoplay is off", async () => {
    vi.mocked(playbackSettingsService.get).mockResolvedValue({ autoplay: false, shuffleStyle: "random" });
    expect(await autoplayRefs(last)).toEqual([]);
    expect(recommendService.shelves).not.toHaveBeenCalled();
  });
});
