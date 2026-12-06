import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { TrackRow } from "@/components/track/TrackRow";
import { TRACKS } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import type { LibraryTrack } from "@/types/library";

const source = TRACKS[0];
if (!source) throw new Error("Mock catalogue needs at least one track");
const track: LibraryTrack = {
  id: source.id,
  title: source.title,
  artist: "Nocturne Assembly",
  album: "Night Geometry",
  albumArtist: "Nocturne Assembly",
  trackNumber: source.trackNumber,
  discNumber: 1,
  year: 2024,
  genre: "Electronic",
  durationMs: source.durationMs,
  path: `/music/${source.id}.flac`,
  artworkUrl: null,
  addedAt: "2026-11-19T00:00:00Z",
  updatedAt: "2026-11-19T00:00:00Z",
  playCount: source.plays,
  lastPlayedAt: null,
};

describe("TrackRow", () => {
  beforeEach(() => {
    useLibraryStore.setState({ likedTrackIds: [], userPlaylists: [], queue: [], recentSearches: [] });
  });

  it("queues a track and toggles its liked state without starting playback", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><TrackRow track={track} index={1} /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "More options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add to queue" }));
    expect(useLibraryStore.getState().queue).toEqual([track.id]);

    await user.click(screen.getByRole("button", { name: "Add to Liked Songs" }));
    expect(useLibraryStore.getState().likedTrackIds).toEqual([track.id]);
    await user.click(screen.getByRole("button", { name: "Remove from Liked Songs" }));
    expect(useLibraryStore.getState().likedTrackIds).toEqual([]);
  });

  it("adds a track to a personal playlist from the row menu", async () => {
    const user = userEvent.setup();
    const playlistId = await useLibraryStore.getState().createPlaylist("Test mix", "");
    render(<MemoryRouter><TrackRow track={track} index={1} /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "More options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add to playlist" }));
    const dialog = await screen.findByRole("dialog", { name: "Add to playlist" });
    expect(dialog).toHaveTextContent(track.title);
    await user.click(screen.getByRole("button", { name: /Test mix/ }));
    expect(useLibraryStore.getState().userPlaylists[0]).toMatchObject({
      id: playlistId,
      trackIds: [track.id],
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Add to playlist" })).not.toBeInTheDocument(),
    );
  });
});
