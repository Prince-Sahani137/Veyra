import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { NowPlaying } from "@/components/player/NowPlaying";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";

describe("NowPlaying", () => {
  beforeEach(() => {
    usePlayerStore.setState({ snapshot: IDLE_SNAPSHOT });
    useUiStore.setState({ nowPlayingOpen: false });
  });

  it("opens an honest idle view and restores focus on Escape", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button onClick={() => useUiStore.getState().setNowPlayingOpen(true)}>Expand</button>
        <NowPlaying />
      </>,
    );
    const opener = screen.getByRole("button", { name: "Expand" });
    await user.click(opener);
    expect(await screen.findByRole("dialog", { name: "Now Playing" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Nothing playing" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  it("uses backend track metadata rather than a mock current track", async () => {
    usePlayerStore.setState({
      snapshot: {
        ...IDLE_SNAPSHOT,
        status: "paused",
        track: {
          id: "backend-track",
          title: "Backend supplied track",
          artist: "Engine artist",
          album: "Engine album",
          artworkUrl: null,
          durationMs: 100_000,
          provider: "Local",
          isLocal: true,
        },
        source: "Local",
      },
    });
    useUiStore.setState({ nowPlayingOpen: true });
    render(<NowPlaying />);
    expect(screen.getByRole("heading", { name: "Backend supplied track" })).toBeInTheDocument();
    expect(screen.getAllByText("Local").length).toBeGreaterThan(0);
  });
});
