import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ShelfSection } from "@/components/recommend/ShelfSection";
import { usePlayerStore } from "@/stores/playerStore";
import type { RecommendedTrack, Shelf } from "@/types/recommend";

const local: RecommendedTrack = {
  id: "local-1",
  title: "Granite Morning",
  artist: "Aster Vale",
  album: "Field Recordings",
  durationMs: 221_000,
  artworkUrl: null,
  provider: "local",
  isLocal: true,
  reference: { kind: "local", trackId: "local-1" },
};

const remote: RecommendedTrack = {
  id: "jamendo:remote-1",
  title: "Low Tide",
  artist: "Field Notes",
  album: null,
  durationMs: 190_000,
  artworkUrl: null,
  provider: "jamendo",
  isLocal: false,
  reference: {
    kind: "provider",
    track: {
      provider: "jamendo",
      id: "remote-1",
      title: "Low Tide",
      artist: "Field Notes",
      album: null,
      durationMs: 190_000,
      artworkUrl: null,
      streamUrl: "https://usercontent.jamendo.com/low.mp3",
      externalUrl: null,
      license: null,
    },
  },
};

function shelf(overrides: Partial<Shelf> = {}): Shelf {
  return {
    key: "quick-picks",
    kind: "quick-picks",
    title: "Quick picks",
    subtitle: "A fresh set of songs for today.",
    label: "local",
    tracks: [local],
    albums: [],
    ...overrides,
  };
}

describe("ShelfSection", () => {
  const playRefs = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    playRefs.mockClear();
    usePlayerStore.setState({ playRefs });
  });

  it("renders a shelf and plays every card through its full reference context", async () => {
    render(
      <MemoryRouter>
        <ShelfSection shelf={shelf({ tracks: [local, remote], label: "online" })} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Quick picks" })).toBeInTheDocument();
    expect(screen.getByText("Granite Morning")).toBeInTheDocument();
    expect(screen.getByText("Low Tide")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Play Low Tide from Quick picks" }));
    expect(playRefs).toHaveBeenCalledWith([local.reference, remote.reference], 1);
  });

  it("marks online shelves in the subtitle", () => {
    render(
      <MemoryRouter>
        <ShelfSection shelf={shelf({ label: "online" })} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Online · A fresh set of songs/)).toBeInTheDocument();
  });

  it("renders album shelves with album cards", () => {
    render(
      <MemoryRouter>
        <ShelfSection
          shelf={shelf({
            key: "albums",
            kind: "albums",
            title: "Albums for you",
            tracks: [],
            albums: [
              {
                id: "album-1",
                title: "Field Recordings",
                artistId: "artist-1",
                artist: "Aster Vale",
                year: 2024,
                genre: "Ambient",
                artworkUrl: null,
                addedAt: "2026-01-01T00:00:00Z",
                trackCount: 8,
                durationMs: 1_800_000,
              },
            ],
          })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Field Recordings")).toBeInTheDocument();
  });
});
