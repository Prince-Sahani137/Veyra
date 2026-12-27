import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TrackList } from "@/components/track/TrackList";
import { TRACKS } from "@/data/mock";
import type { LibraryTrack } from "@/types/library";

const source = TRACKS[0];
if (!source) throw new Error("Mock catalogue needs at least one track");

function makeTracks(count: number): LibraryTrack[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `track-${index}`,
    title: `Track ${index + 1}`,
    artist: "Nocturne Assembly",
    album: "Night Geometry",
    albumArtist: "Nocturne Assembly",
    trackNumber: index + 1,
    discNumber: 1,
    year: 2024,
    genre: "Electronic",
    durationMs: source!.durationMs,
    path: `/music/track-${index}.flac`,
    artworkUrl: null,
    addedAt: "2026-11-19T00:00:00Z",
    updatedAt: "2026-11-19T00:00:00Z",
    playCount: 0,
    lastPlayedAt: null,
  }));
}

describe("TrackList", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("windows long libraries instead of mounting every row", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.id === "main-scroll" ? 400 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.id === "main-scroll" ? 800 : 0;
    });

    const tracks = makeTracks(200);
    render(
      <MemoryRouter>
        <main id="main-scroll">
          <TrackList tracks={tracks} showArtwork />
        </main>
      </MemoryRouter>,
    );

    const items = screen.getAllByRole("listitem");
    expect(items.length).toBeLessThan(200);
    expect(items[0]).toHaveAttribute("aria-setsize", "200");
    expect(items[0]).toHaveAttribute("aria-posinset", "1");
    expect(screen.getByText("Track 1")).toBeInTheDocument();
    expect(screen.queryByText("Track 200")).not.toBeInTheDocument();
    expect(screen.getByRole("list").style.height).toBe(`${200 * 56}px`);
  });

  it("renders short lists in one pass", () => {
    const tracks = makeTracks(12);
    render(
      <MemoryRouter>
        <main id="main-scroll">
          <TrackList tracks={tracks} />
        </main>
      </MemoryRouter>,
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(12);
    expect(screen.getByText("Track 12")).toBeInTheDocument();
  });
});
