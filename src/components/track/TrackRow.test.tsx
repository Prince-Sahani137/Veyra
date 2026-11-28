import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { TrackRow } from "@/components/track/TrackRow";
import { TRACKS } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";

const track = TRACKS[0];
if (!track) throw new Error("Mock catalogue needs at least one track");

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
    const playlistId = useLibraryStore.getState().createPlaylist("Test mix", "");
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
