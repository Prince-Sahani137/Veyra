import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LyricsPanel } from "@/components/player/LyricsPanel";
import { lyricsService } from "@/services/lyrics";
import type { TrackSummary } from "@/types/models";

vi.mock("@/services/lyrics", () => ({
  lyricsService: {
    get: vi.fn(),
    online: vi.fn(),
    setOnline: vi.fn(),
  },
}));

const track: TrackSummary = {
  id: "local-1",
  title: "Night Geometry",
  artist: "Aurora Fields",
  album: "Shapes",
  artworkUrl: null,
  durationMs: 180_000,
  provider: "Local",
  isLocal: true,
};

function renderPanel(positionMs = 0, selected: TrackSummary | null = track) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LyricsPanel track={selected} positionMs={positionMs} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(lyricsService.online).mockReset().mockResolvedValue(true);
  vi.mocked(lyricsService.get).mockReset().mockResolvedValue({
    source: "local",
    synced: true,
    lines: [
      { timeMs: 0, text: "Opening line" },
      { timeMs: 5_000, text: "Second line" },
      { timeMs: 9_000, text: "Third line" },
    ],
  });
  vi.mocked(lyricsService.setOnline).mockReset().mockResolvedValue(true);
});

describe("LyricsPanel", () => {
  it("shows an idle message when nothing is playing", () => {
    renderPanel(0, null);
    expect(screen.getByText("Play a track to see its lyrics here.")).toBeInTheDocument();
  });

  it("renders synced lines and marks the current one", async () => {
    renderPanel(6_000);
    expect(await screen.findByText("Second line")).toBeInTheDocument();
    expect(screen.getByText("Second line")).toHaveAttribute("data-active", "true");
    expect(screen.getByText("Opening line")).not.toHaveAttribute("data-active");
    expect(screen.getByText("Local .lrc file")).toBeInTheDocument();
  });

  it("offers to enable online lyrics when they are off", async () => {
    vi.mocked(lyricsService.online).mockResolvedValue(false);
    vi.mocked(lyricsService.get).mockResolvedValue({ source: "none", synced: false, lines: [] });

    renderPanel();
    expect(await screen.findByText("Online lyrics are off.")).toBeInTheDocument();
    expect(screen.getByText(/Only the track title and artist are sent to lrclib.net/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Turn on online lyrics (LRCLIB)" }),
    );
    expect(lyricsService.setOnline).toHaveBeenCalledWith(true);
  });

  it("searches again with force after a cached miss", async () => {
    vi.mocked(lyricsService.get)
      .mockResolvedValueOnce({ source: "none", synced: false, lines: [] })
      .mockResolvedValueOnce({
        source: "lrclib",
        synced: true,
        lines: [{ timeMs: 0, text: "Found on retry" }],
      });
    renderPanel();

    const again = await screen.findByRole("button", { name: "Search again" });
    await userEvent.click(again);

    expect(lyricsService.get).toHaveBeenLastCalledWith(track, { force: true });
    expect(await screen.findByText("Found on retry")).toBeInTheDocument();
  });

  it("shows the backend error with a retry action", async () => {
    vi.mocked(lyricsService.get).mockRejectedValue(new Error("network down"));
    renderPanel();
    expect(await screen.findByText("Lyrics could not be loaded.")).toBeInTheDocument();
    expect(screen.getByText("network down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
