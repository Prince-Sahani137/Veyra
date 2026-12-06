import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { NowPlaying } from "@/components/player/NowPlaying";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";

function renderNowPlaying(ui: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
}

describe("NowPlaying", () => {
  beforeEach(() => {
    usePlayerStore.setState({ snapshot: IDLE_SNAPSHOT });
    useUiStore.setState({ nowPlayingOpen: false });
  });

  it("opens an honest idle view and restores focus on Escape", async () => {
    const user = userEvent.setup();
    renderNowPlaying(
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
    renderNowPlaying(<NowPlaying />);
    expect(screen.getByRole("heading", { name: "Backend supplied track" })).toBeInTheDocument();
    expect(screen.getAllByText("Engine artist").length).toBeGreaterThan(0);
  });

  it("shows the licence and attribution for provider tracks", async () => {
    const attribution = "“Valley Fog” by Fixture — CC BY-NC-ND 3.0, via Jamendo";
    usePlayerStore.setState({
      snapshot: {
        ...IDLE_SNAPSHOT,
        status: "playing",
        track: {
          id: "jamendo:1001",
          title: "Valley Fog",
          artist: "Fixture",
          album: null,
          artworkUrl: null,
          durationMs: 228_000,
          provider: "jamendo",
          isLocal: false,
          licenseName: "CC BY-NC-ND 3.0",
          licenseUrl: "https://creativecommons.org/licenses/by-nc-nd/3.0/",
          attribution,
        },
        source: "Jamendo",
      },
    });
    useUiStore.setState({ nowPlayingOpen: true });
    renderNowPlaying(<NowPlaying />);
    const link = await screen.findByRole("link", { name: attribution });
    expect(link).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by-nc-nd/3.0/",
    );
  });
});
