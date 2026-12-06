import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ArtistPage } from "@/pages/artist";
import { albumId, artistId } from "@/services/localMusic";
import { libraryService } from "@/services/library";
import { IpcError } from "@/services/ipc";
import { useLibraryStore } from "@/stores/libraryStore";
import { queueService } from "@/services/queue";
import type { AlbumSummary, ArtistSummary, LibraryTrack } from "@/types/library";

vi.mock("@/services/library", () => ({
  libraryService: { artist: vi.fn() },
}));
vi.mock("@/services/events", () => ({
  onLibraryChanged: vi.fn().mockResolvedValue(() => undefined),
}));
vi.mock("@/services/queue", () => ({ queueService: { add: vi.fn() } }));

const tracks: LibraryTrack[] = [
  {
    id: "native-track-1",
    title: "Granite Morning",
    artist: "Aster Vale",
    album: "Field Recordings",
    albumArtist: "Aster Vale",
    trackNumber: 3,
    discNumber: 1,
    year: 2024,
    genre: "Ambient",
    durationMs: 221_000,
    path: "/music/aster/granite.flac",
    artworkUrl: "veyra://localhost/artwork/aster.webp",
    addedAt: "2026-11-01T10:00:00Z",
    playCount: 0, lastPlayedAt: null,
    updatedAt: "2026-11-01T10:00:00Z",
  },
  {
    id: "native-track-2",
    title: "A Quiet Harbour",
    artist: "Aster Vale",
    album: "Field Recordings",
    albumArtist: "Aster Vale",
    trackNumber: 4,
    discNumber: 1,
    year: 2024,
    genre: "Ambient",
    durationMs: 194_000,
    path: "/music/aster/harbour.flac",
    artworkUrl: "veyra://localhost/artwork/aster.webp",
    addedAt: "2026-11-01T10:00:00Z",
    playCount: 0, lastPlayedAt: null,
    updatedAt: "2026-11-01T10:00:00Z",
  },
  {
    id: "native-track-3",
    title: "Glass Study",
    artist: "Aster Vale",
    album: "Studies",
    albumArtist: "Aster Vale",
    trackNumber: 1,
    discNumber: 1,
    year: null,
    genre: "Modern classical",
    durationMs: 183_000,
    path: "/music/aster/glass.flac",
    artworkUrl: "veyra://localhost/artwork/studies.webp",
    addedAt: "2026-10-01T10:00:00Z",
    playCount: 0, lastPlayedAt: null,
    updatedAt: "2026-10-01T10:00:00Z",
  },
];

const artist: ArtistSummary = { id: artistId("Aster Vale"), name: "Aster Vale", imageUrl: "veyra://localhost/artwork/aster.webp", genres: ["Ambient", "Modern classical"], trackCount: 3, albumCount: 2 };
const albums: AlbumSummary[] = [
  { id: albumId("Aster Vale", "Field Recordings"), title: "Field Recordings", artistId: artist.id, artist: artist.name, year: 2024, genre: "Ambient", artworkUrl: "veyra://localhost/artwork/aster.webp", addedAt: "", trackCount: 2, durationMs: 415_000 },
  { id: albumId("Aster Vale", "Studies"), title: "Studies", artistId: artist.id, artist: artist.name, year: null, genre: "Modern classical", artworkUrl: "veyra://localhost/artwork/studies.webp", addedAt: "", trackCount: 1, durationMs: 183_000 },
];
const detail = { artist, albums, tracks };

function renderArtist(id: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[`/artist/${id}`]}>
        <Routes>
          <Route path="/artist/:artistId" element={<ArtistPage />} />
          <Route path="/artists" element={<p>Artists destination</p>} />
          <Route path="/settings" element={<p>Settings destination</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ArtistPage native catalogue", () => {
  beforeEach(() => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    vi.mocked(libraryService.artist).mockReset();
    useLibraryStore.setState({ queue: [] });
    vi.mocked(queueService.add).mockReset();
    vi.mocked(queueService.add).mockImplementation(async (ids) => ({
      entries: ids.map((trackId, position) => {
        const item = tracks.find((track) => track.id === trackId)!;
        return { position, trackId, title: item.title, artist: item.artist, album: item.album, durationMs: item.durationMs, artworkUrl: item.artworkUrl, isLocal: true, provider: null, providerTrack: null };
      }),
      currentIndex: ids.length ? 0 : null,
    }));
  });

  it("uses real native metadata without substituting the mock artist", async () => {
    vi.mocked(libraryService.artist).mockResolvedValue(detail);
    const id = artistId("Aster Vale");
    renderArtist(id);

    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Aster Vale", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Aster Vale portrait" })).toHaveAttribute(
      "src",
      "veyra://localhost/artwork/aster.webp",
    );
    expect(screen.getByText("3 songs in your library · Ambient, Modern classical")).toBeInTheDocument();
    expect(screen.getByText("A Quiet Harbour")).toBeInTheDocument();
    expect(screen.getByText("3:03")).toBeInTheDocument();
    const albumLink = screen.getByRole("link", { name: "View album Field Recordings" });
    expect(albumLink).toHaveAttribute(
      "href",
      `/album/${encodeURIComponent(albumId("Aster Vale", "Field Recordings"))}`,
    );
    expect(albumLink.closest("article")).toHaveTextContent("Aster Vale · 2024");
    expect(screen.getByRole("link", { name: "View album Studies" }).closest("article")).toHaveTextContent(
      "Aster Vale · Year unknown",
    );
    expect(screen.queryByText(/Nocturne Assembly/)).not.toBeInTheDocument();
    expect(screen.queryByText(/monthly listeners/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Music from your local library/)).not.toBeInTheDocument();
  });

  it("resolves native IDs containing literal percent signs and slashes", async () => {
    vi.mocked(libraryService.artist).mockResolvedValue({
      ...detail,
      artist: { ...artist, id: artistId("Aster 100% / Live"), name: "Aster 100% / Live" },
    });
    renderArtist(encodeURIComponent(artistId("Aster 100% / Live")));

    expect(
      await screen.findByRole("heading", { name: "Aster 100% / Live", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View album Field Recordings" })).toBeInTheDocument();
  });

  it("shows the native error and retries the catalogue request", async () => {
    const user = userEvent.setup();
    vi.mocked(libraryService.artist)
      .mockRejectedValueOnce(new Error("Library database is unavailable"))
      .mockResolvedValueOnce(detail);
    renderArtist(artistId("Aster Vale"));

    expect(await screen.findByText("Could not load your library")).toBeInTheDocument();
    expect(screen.getByText("Library database is unavailable")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Aster Vale", level: 1 })).toBeInTheDocument();
    expect(libraryService.artist).toHaveBeenCalledTimes(2);
  });

  it("shows a useful not-found state for an unknown artist", async () => {
    vi.mocked(libraryService.artist).mockRejectedValue(new IpcError("NOT_FOUND", "Artist not found"));
    renderArtist(artistId("Missing Artist"));
    expect(await screen.findByText("Artist not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Artists" })).toHaveAttribute("href", "/artists");
    expect(screen.getByRole("link", { name: "Back to Artists" })).toHaveAttribute("href", "/artists");
  });

  it("queues the native artist's five listed tracks", async () => {
    const user = userEvent.setup();
    vi.mocked(libraryService.artist).mockResolvedValue(detail);
    renderArtist(artistId("Aster Vale"));

    await user.click(await screen.findByRole("button", { name: "Add popular songs to queue" }));
    await screen.findByRole("button", { name: "Add popular songs to queue" });
    expect(useLibraryStore.getState().queue).toHaveLength(3);
    expect(useLibraryStore.getState().queue).toEqual(
      expect.arrayContaining(["native-track-1", "native-track-2", "native-track-3"]),
    );
  });
});
