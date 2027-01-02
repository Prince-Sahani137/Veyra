import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LyricsPanel } from "@/components/player/LyricsPanel";
import { lyricsService } from "@/services/lyrics";
import type { TrackSummary } from "@/types/models";

vi.mock("@/services/lyrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/lyrics")>();
  return {
    ...actual,
    lyricsService: {
      get: vi.fn(),
      online: vi.fn(),
      setOnline: vi.fn(),
      saveLocal: vi.fn(),
    },
  };
});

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
  vi.mocked(lyricsService.saveLocal).mockReset();
  localStorage.clear();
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
  it("highlights enhanced word timings as they are sung", async () => {
    vi.mocked(lyricsService.get).mockResolvedValue({
      source: "local",
      synced: true,
      lines: [
        {
          timeMs: 5_000,
          text: "Hello world",
          words: [
            { timeMs: 5_000, text: "Hello" },
            { timeMs: 5_500, text: "world" },
          ],
        },
      ],
    });
    const view = renderPanel(5_100);
    const hello = await screen.findByText("Hello");
    const world = screen.getByText("world");
    expect(hello).toHaveAttribute("data-sung", "true");
    expect(world).not.toHaveAttribute("data-sung");

    view.rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <LyricsPanel track={track} positionMs={5_700} />
      </QueryClientProvider>,
    );
    // A paused or stepped playhead updates from the position prop.
    expect(await screen.findByText("world")).toHaveAttribute("data-sung", "true");
  });

  it("adjusts and resets the per-track lyric offset", async () => {
    renderPanel(0);
    await screen.findByText("Opening line");
    await userEvent.click(screen.getByRole("button", { name: "Increase lyric offset" }));
    expect(localStorage.getItem("veyra:lyrics-offset:local-1")).toBe("500");
    expect(screen.getByRole("button", { name: "Reset lyric offset" })).toHaveTextContent("+0.5s");
    await userEvent.click(screen.getByRole("button", { name: "Reset lyric offset" }));
    expect(localStorage.getItem("veyra:lyrics-offset:local-1")).toBeNull();
    expect(screen.getByRole("button", { name: "Reset lyric offset" })).toHaveTextContent("Offset 0.0s");
  });

  it("romanises kana lyrics when the preference is toggled", async () => {
    vi.mocked(lyricsService.get).mockResolvedValue({
      source: "local",
      synced: false,
      lines: [{ timeMs: null, text: "こんにちは世界" }],
    });
    renderPanel();
    expect(await screen.findByText("こんにちは世界")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Romanize/ }));
    expect(screen.getByText("konnichiha世界")).toBeInTheDocument();
  });

  it("edits and saves a local .lrc file", async () => {
    vi.mocked(lyricsService.saveLocal).mockResolvedValue({
      source: "local",
      synced: true,
      lines: [{ timeMs: 1_000, text: "Replacement line" }],
    });
    renderPanel();
    await screen.findByText("Opening line");
    await userEvent.click(screen.getByRole("button", { name: "Edit .lrc" }));
    const editor = screen.getByLabelText("LRC editor");
    expect(editor).toHaveValue("[00:00.00]Opening line\n[00:05.00]Second line\n[00:09.00]Third line");
    fireEvent.change(editor, { target: { value: "[00:01.00]Replacement line" } });
    await userEvent.click(screen.getByRole("button", { name: "Save .lrc" }));
    await waitFor(() =>
      expect(lyricsService.saveLocal).toHaveBeenCalledWith("local-1", "[00:01.00]Replacement line"),
    );
    expect(await screen.findByText("Replacement line")).toBeInTheDocument();
  });

  it("shows a save error without closing the editor", async () => {
    vi.mocked(lyricsService.saveLocal).mockRejectedValue(new Error("read-only folder"));
    renderPanel();
    await screen.findByText("Opening line");
    await userEvent.click(screen.getByRole("button", { name: "Edit .lrc" }));
    await userEvent.click(screen.getByRole("button", { name: "Save .lrc" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("read-only folder");
    expect(screen.getByLabelText("LRC editor")).toBeInTheDocument();
  });

});
