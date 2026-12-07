import { beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({
  api: {
    likedList: vi.fn(),
    likedToggle: vi.fn(),
    playlistList: vi.fn(),
    createPlaylist: vi.fn(),
    deletePlaylist: vi.fn(),
    playlistAddTrack: vi.fn(),
    playlistRemoveTrack: vi.fn(),
  },
}));

vi.mock("@/utils/env", () => ({ isTauri: () => true }));
vi.mock("@/services/library", () => ({ libraryService: api }));

import { useLibraryStore } from "@/stores/libraryStore";

const track = { id: "track-native-1", title: "Real local track" };
const playlist = {
  id: "playlist-native-1",
  name: "Local favourites",
  description: "Saved by SQLite",
  createdAt: "2026-11-28T00:00:00Z",
  updatedAt: "2026-11-28T00:00:00Z",
  trackIds: [track.id],
  importedCount: 0,
};

describe("native library persistence", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    api.likedList.mockResolvedValue([track]);
    api.playlistList.mockResolvedValue([playlist]);
    await useLibraryStore.getState().hydrateSocial();
  });

  it("hydrates real backend likes and playlists", () => {
    expect(useLibraryStore.getState().likedTrackIds).toEqual([track.id]);
    expect(useLibraryStore.getState().userPlaylists).toEqual([playlist]);
    expect(useLibraryStore.getState().socialError).toBeNull();
  });

  it("saves a like and rolls back an unsuccessful mutation", async () => {
    api.likedToggle.mockResolvedValue(false);
    await useLibraryStore.getState().toggleLike(track.id);
    expect(api.likedToggle).toHaveBeenCalledWith(track.id);
    expect(useLibraryStore.getState().likedTrackIds).toEqual([]);

    api.likedList.mockResolvedValue([]);
    api.likedToggle.mockRejectedValue(new Error("Database unavailable"));
    await useLibraryStore.getState().toggleLike(track.id);
    expect(useLibraryStore.getState().likedTrackIds).toEqual([]);
  });

  it("creates and updates a playlist using returned native records", async () => {
    const created = { ...playlist, id: "playlist-native-2", trackIds: [] };
    api.createPlaylist.mockResolvedValue(created);
    const id = await useLibraryStore.getState().createPlaylist("Local favourites", "Saved by SQLite");
    expect(id).toBe(created.id);
    expect(api.createPlaylist).toHaveBeenCalledWith("Local favourites", "Saved by SQLite");

    api.playlistAddTrack.mockResolvedValue({ ...created, trackIds: [track.id] });
    await useLibraryStore.getState().addTrackToPlaylist(id, track.id);
    expect(useLibraryStore.getState().userPlaylists.find((entry) => entry.id === id)?.trackIds).toEqual([track.id]);

    api.deletePlaylist.mockResolvedValue(null);
    await useLibraryStore.getState().deletePlaylist(id);
    expect(useLibraryStore.getState().userPlaylists.some((entry) => entry.id === id)).toBe(false);
  });
});
