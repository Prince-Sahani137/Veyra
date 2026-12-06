import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AlbumCard } from "@/components/cards/AlbumCard";
import { libraryService } from "@/services/library";
import type { AlbumSummary, LibraryTrack } from "@/types/library";

const { playContext } = vi.hoisted(() => ({ playContext: vi.fn().mockResolvedValue(undefined) }));

vi.mock("@/stores/playerStore", () => ({
  usePlayerStore: (selector: (state: { playContext: typeof playContext }) => unknown) =>
    selector({ playContext }),
}));
vi.mock("@/services/library", () => ({
  libraryService: { album: vi.fn() },
}));

const album: AlbumSummary = {
  id: "album-1",
  title: "Field Recordings",
  artistId: "artist-1",
  artist: "Aster Vale",
  year: 2024,
  genre: "Ambient",
  artworkUrl: null,
  addedAt: "2026-11-01T10:00:00Z",
  trackCount: 2,
  durationMs: 400_000,
};

function track(id: string, number: number): LibraryTrack {
  return {
    id,
    title: `Track ${number}`,
    artist: "Aster Vale",
    album: "Field Recordings",
    albumArtist: "Aster Vale",
    trackNumber: number,
    discNumber: 1,
    year: 2024,
    genre: "Ambient",
    durationMs: 200_000,
    path: `/music/${id}.flac`,
    artworkUrl: null,
    addedAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-11-01T10:00:00Z",
    playCount: 0,
    lastPlayedAt: null,
  };
}

describe("AlbumCard", () => {
  beforeEach(() => {
    playContext.mockClear();
    vi.mocked(libraryService.album).mockReset().mockResolvedValue({
      album,
      tracks: [track("a", 1), track("b", 2)],
    });
  });

  it("plays the whole album in order, not only the first track", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AlbumCard album={album} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "Play Field Recordings" }));

    expect(libraryService.album).toHaveBeenCalledWith("album-1");
    expect(playContext).toHaveBeenCalledWith(["a", "b"], 0);
  });
});
