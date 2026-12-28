import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePagedAlbums, usePagedTracks } from "@/hooks/useLibraryData";
import { libraryService } from "@/services/library";
import type { AlbumSummary, LibraryTrack } from "@/types/library";

vi.mock("@/services/events", () => ({
  onLibraryChanged: vi.fn().mockResolvedValue(() => undefined),
}));
vi.mock("@/services/library", () => ({
  libraryService: {
    tracks: vi.fn(),
    albums: vi.fn(),
  },
}));
vi.mock("@/services/history", () => ({
  historyService: { searches: vi.fn() },
}));
vi.mock("@/services/queue", () => ({
  queueService: { list: vi.fn() },
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function track(id: string): LibraryTrack {
  return {
    id,
    title: id,
    artist: "Artist",
    album: "Album",
    albumArtist: "Artist",
    trackNumber: 1,
    discNumber: 1,
    year: 2024,
    genre: "Electronic",
    durationMs: 180_000,
    path: `/music/${id}.mp3`,
    artworkUrl: null,
    addedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    playCount: 0,
    lastPlayedAt: null,
  };
}

function album(id: string): AlbumSummary {
  return {
    id,
    title: id,
    artistId: "artist",
    artist: "Artist",
    year: 2024,
    genre: "Electronic",
    artworkUrl: null,
    addedAt: "2026-01-01T00:00:00Z",
    trackCount: 1,
    durationMs: 180_000,
  };
}

describe("paged library hooks", () => {
  beforeEach(() => {
    vi.mocked(libraryService.tracks).mockReset();
    vi.mocked(libraryService.albums).mockReset();
  });

  it("requests tracks one page at a time and exposes the next page", async () => {
    vi.mocked(libraryService.tracks)
      .mockResolvedValueOnce([track("one"), track("two")])
      .mockResolvedValueOnce([track("three")]);

    const { result } = renderHook(() => usePagedTracks({ sort: "recent" }, { pageSize: 2 }), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(result.current.hasMore).toBe(true);
    expect(libraryService.tracks).toHaveBeenLastCalledWith({ sort: "recent", page: 1, pageSize: 2 });

    act(() => result.current.loadMore());

    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(result.current.hasMore).toBe(false);
    expect(libraryService.tracks).toHaveBeenLastCalledWith({ sort: "recent", page: 2, pageSize: 2 });
  });

  it("requests albums with limit and offset pages", async () => {
    vi.mocked(libraryService.albums)
      .mockResolvedValueOnce([album("a"), album("b")])
      .mockResolvedValueOnce([album("c")]);

    const { result } = renderHook(() => usePagedAlbums({ sort: "title" }, { pageSize: 2 }), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(libraryService.albums).toHaveBeenLastCalledWith({ sort: "title", limit: 2, offset: 0 });

    act(() => result.current.loadMore());

    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(result.current.hasMore).toBe(false);
    expect(libraryService.albums).toHaveBeenLastCalledWith({ sort: "title", limit: 2, offset: 2 });
  });
});
