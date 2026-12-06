import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QueueList } from "@/components/player/QueueList";
import { useLibraryStore } from "@/stores/libraryStore";
import { queueService } from "@/services/queue";
import type { LibraryTrack, QueueSnapshot } from "@/types/library";

vi.mock("@/services/queue", () => ({ queueService: { list: vi.fn(), removeAt: vi.fn() } }));

const track: LibraryTrack = {
  id: "native-queue-track", title: "Granite Morning", artist: "Aster Vale",
  album: "Field Recordings", albumArtist: "Aster Vale", trackNumber: 3, discNumber: 1,
  year: 2024, genre: "Ambient", durationMs: 221_000, path: "/music/aster/granite.flac",
  artworkUrl: "veyra://localhost/artwork/aster.webp", addedAt: "2026-11-01T10:00:00Z",
  playCount: 0, lastPlayedAt: null, updatedAt: "2026-11-01T10:00:00Z",
};

function snapshot(ids: string[]): QueueSnapshot {
  return { entries: ids.map((trackId, position) => ({ position, trackId, title: track.title, artist: track.artist, album: track.album, durationMs: track.durationMs, artworkUrl: track.artworkUrl, isLocal: true, provider: null, providerTrack: null })), currentIndex: ids.length ? 0 : null };
}

function renderQueue(ui: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
}

describe("native queue projection", () => {
  beforeEach(() => {
    vi.mocked(queueService.list).mockReset();
    vi.mocked(queueService.removeAt).mockReset();
    localStorage.clear();
    useLibraryStore.setState({ queue: [track.id] });
  });

  it("uses backend track metadata and removes an entry through IPC", async () => {
    const user = userEvent.setup();
    vi.mocked(queueService.list).mockResolvedValue(snapshot([track.id]));
    vi.mocked(queueService.removeAt).mockResolvedValue(snapshot([]));
    renderQueue(<QueueList />);

    expect(await screen.findByText("Granite Morning")).toBeInTheDocument();
    expect(screen.getByText("Aster Vale")).toBeInTheDocument();
    expect(screen.getByText("3:41")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Granite Morning from queue" }));
    expect(queueService.removeAt).toHaveBeenCalledWith(0);
    expect(useLibraryStore.getState().queue).toEqual([]);
    expect(localStorage.getItem("veyra.library")).toBeNull();
  });

  it("does not restore the removed localStorage queue", async () => {
    localStorage.setItem("veyra.library", JSON.stringify({ state: { queue: [track.id] }, version: 2 }));
    vi.mocked(queueService.list).mockResolvedValue(snapshot([]));
    renderQueue(<QueueList />);
    expect(await screen.findByText("Queue is empty")).toBeInTheDocument();
    expect(screen.queryByText("Granite Morning")).not.toBeInTheDocument();
    expect(queueService.list).toHaveBeenCalled();
  });
});
