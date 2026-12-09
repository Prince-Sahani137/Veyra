import { beforeEach, describe, expect, it } from "vitest";

import { trackId } from "@/data/mock/albums";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useUiStore } from "@/stores/uiStore";

const FIRST_TRACK = trackId("album-night-geometry", 1);

function resetLibrary() {
  useLibraryStore.setState({
    likedTrackIds: [],
    userPlaylists: [],
    queue: [],
    recentSearches: [],
  });
}

describe("libraryStore", () => {
  beforeEach(resetLibrary);

  it("keeps catalogue counts and listening-history stats in separate query caches", () => {
    expect(libraryKeys.stats()).not.toEqual(libraryKeys.playStats());
  });

  it("toggles likes without duplicating a track", () => {
    useLibraryStore.getState().toggleLike(FIRST_TRACK);
    expect(useLibraryStore.getState().likedTrackIds).toEqual([FIRST_TRACK]);
    useLibraryStore.getState().toggleLike(FIRST_TRACK);
    expect(useLibraryStore.getState().likedTrackIds).toEqual([]);
  });

  it("creates, populates and removes a personal playlist", async () => {
    const id = await useLibraryStore.getState().createPlaylist("  Night drive  ", " A quiet mix ");
    expect(useLibraryStore.getState().userPlaylists[0]).toMatchObject({
      id,
      name: "Night drive",
      description: "A quiet mix",
      trackIds: [],
      importedCount: 0,
    });

    await useLibraryStore.getState().addTrackToPlaylist(id, FIRST_TRACK);
    await useLibraryStore.getState().addTrackToPlaylist(id, FIRST_TRACK);
    expect(useLibraryStore.getState().userPlaylists[0]?.trackIds).toEqual([FIRST_TRACK]);

    await useLibraryStore.getState().removeTrackFromPlaylist(id, FIRST_TRACK);
    expect(useLibraryStore.getState().userPlaylists[0]?.trackIds).toEqual([]);
    await useLibraryStore.getState().deletePlaylist(id);
    expect(useLibraryStore.getState().userPlaylists).toEqual([]);
  });

  it("keeps duplicate queue entries independently removable", () => {
    const state = useLibraryStore.getState();
    state.addToQueue(FIRST_TRACK);
    useLibraryStore.getState().addToQueue(FIRST_TRACK);
    useLibraryStore.getState().removeFromQueueAt(0);
    expect(useLibraryStore.getState().queue).toEqual([FIRST_TRACK]);
    useLibraryStore.getState().clearQueue();
    expect(useLibraryStore.getState().queue).toEqual([]);
  });

  it("deduplicates recent searches case-insensitively", async () => {
    await useLibraryStore.getState().addRecentSearch(" Ambient ");
    await useLibraryStore.getState().addRecentSearch("ambient");
    await useLibraryStore.getState().addRecentSearch("   ");
    expect(useLibraryStore.getState().recentSearches.map((entry) => entry.query)).toEqual(["ambient"]);
    await useLibraryStore.getState().clearRecentSearches();
    expect(useLibraryStore.getState().recentSearches).toEqual([]);
  });
});

describe("uiStore", () => {
  it("clamps volume and preserves mute as a preference", () => {
    useUiStore.getState().setVolume(2);
    expect(useUiStore.getState().volume).toBe(1);
    useUiStore.getState().setVolume(-1);
    expect(useUiStore.getState().volume).toBe(0);
    useUiStore.getState().setVolume(0.65);
    useUiStore.getState().toggleMuted();
    expect(useUiStore.getState()).toMatchObject({ volume: 0.65, muted: true });
  });
});
