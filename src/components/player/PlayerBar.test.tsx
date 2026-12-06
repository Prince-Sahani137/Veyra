import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PlayerBar } from "@/components/player/PlayerBar";
import { providers } from "@/services/providers";
import { useLibraryStore } from "@/stores/libraryStore";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import type { LibraryTrack } from "@/types/library";
import type { TrackSummary } from "@/types/models";

vi.mock("@/services/providers", () => ({
  providers: {
    downloadTrack: vi.fn(),
  },
}));

const localTrack: TrackSummary = {
  id: "local-1",
  title: "Fake Plastic Trees",
  artist: "Radiohead",
  album: "The Bends",
  artworkUrl: null,
  durationMs: 290_000,
  provider: "Local",
  isLocal: true,
};

const remoteTrack: TrackSummary = {
  id: "ytmusic:Xsf7DtYw5UQ",
  title: "Fake Plastic Trees",
  artist: "Radiohead",
  album: "The Bends",
  artworkUrl: null,
  durationMs: 290_000,
  provider: "ytmusic",
  isLocal: false,
};

const downloaded: LibraryTrack = {
  id: "local-downloaded",
  title: "Fake Plastic Trees",
  artist: "Radiohead",
  album: "The Bends",
  albumArtist: "Radiohead",
  trackNumber: 1,
  discNumber: 1,
  year: 1995,
  genre: null,
  durationMs: 290_000,
  path: "/home/user/.local/share/veyra/downloads/Fake Plastic Trees [Xsf7DtYw5UQ].m4a",
  artworkUrl: null,
  addedAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  playCount: 0,
  lastPlayedAt: null,
};

function renderBar(track: TrackSummary) {
  usePlayerStore.setState({
    snapshot: { ...IDLE_SNAPSHOT, status: "playing", track },
  });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlayerBar />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PlayerBar actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePlayerStore.setState({ ...usePlayerStore.getState(), snapshot: IDLE_SNAPSHOT, pending: false });
    useLibraryStore.setState({ likedTrackIds: [], userPlaylists: [], queue: [] });
  });

  it("offers playlist, saved-download and more actions for a local track", async () => {
    const user = userEvent.setup();
    renderBar(localTrack);

    expect(screen.getByRole("button", { name: "Add to playlist" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Fake Plastic Trees is saved in your library" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Add to playlist" }));
    expect(await screen.findByRole("dialog", { name: "Add to playlist" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More options" }));
    expect(await screen.findByRole("menuitem", { name: "Go to album" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Go to artist" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Add to Liked Songs" })).toBeInTheDocument();
  });

  it("downloads a YouTube Music track from the bar and then reuses the local row", async () => {
    const user = userEvent.setup();
    vi.mocked(providers.downloadTrack).mockResolvedValue(downloaded);
    renderBar(remoteTrack);

    await user.click(screen.getByRole("button", { name: "Download Fake Plastic Trees" }));

    expect(providers.downloadTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "ytmusic",
        id: "Xsf7DtYw5UQ",
        title: "Fake Plastic Trees",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Fake Plastic Trees is saved in your library" }),
      ).toBeDisabled(),
    );
  });

  it("links a YouTube Music track to its provider in the more menu", async () => {
    const user = userEvent.setup();
    renderBar(remoteTrack);

    await user.click(screen.getByRole("button", { name: "More options" }));
    expect(await screen.findByRole("menuitem", { name: "Open in YouTube Music" })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=Xsf7DtYw5UQ",
    );
  });
});
