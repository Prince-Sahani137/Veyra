import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProviderResults } from "@/components/search/ProviderResults";
import type { OnlineSearch } from "@/hooks/useOnlineSearch";
import { providers } from "@/services/providers";
import { useLibraryStore } from "@/stores/libraryStore";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import type { ProviderStatus, ProviderTrack } from "@/types/providers";

vi.mock("@/services/providers", () => ({
  providers: {
    overview: vi.fn(),
    setClientId: vi.fn(),
    search: vi.fn(),
    enrichTracks: vi.fn(),
    downloadTrack: vi.fn(),
    playTrack: vi.fn(),
    playRefs: vi.fn(),
    prefetchStream: vi.fn(),
    setEnabled: vi.fn(),
    spotify: { connect: vi.fn(), disconnect: vi.fn() },
  },
}));

vi.mock("@/services/queue", () => ({
  queueService: {
    add: vi.fn().mockResolvedValue({ entries: [{ trackId: "local-1" }] }),
  },
}));

const jamendo: ProviderStatus = {
  id: "jamendo",
  name: "Jamendo",
  capabilities: {
    searchTracks: true,
    searchAlbums: true,
    searchArtists: true,
    artwork: true,
    streamAudio: true,
    licensingInfo: true,
    attributionRequired: true,
    remoteControl: false,
  },
  configured: true,
  connected: true,
};

const ytmusic: ProviderStatus = {
  id: "ytmusic",
  name: "YouTube Music",
  capabilities: {
    searchTracks: true,
    searchAlbums: false,
    searchArtists: false,
    artwork: true,
    streamAudio: true,
    licensingInfo: true,
    attributionRequired: true,
    remoteControl: false,
  },
  configured: true,
  connected: true,
};

const spotify: ProviderStatus = {
  id: "spotify",
  name: "Spotify",
  capabilities: {
    searchTracks: true,
    searchAlbums: true,
    searchArtists: true,
    artwork: true,
    streamAudio: false,
    licensingInfo: false,
    attributionRequired: false,
    remoteControl: true,
  },
  configured: true,
  connected: true,
};

const track: ProviderTrack = {
  provider: "jamendo",
  id: "1001",
  title: "Valley Fog",
  artist: "Fixture",
  album: "Field Recordings",
  durationMs: 228_000,
  artworkUrl: null,
  streamUrl: "https://prod-1.storage.jamendo.com/?trackid=1001",
  externalUrl: null,
  license: {
    name: "CC BY-NC-ND 3.0",
    url: "https://creativecommons.org/licenses/by-nc-nd/3.0/",
    commercialUseAllowed: false,
    attribution: "“Valley Fog” by Fixture — CC BY-NC-ND 3.0 (creativecommons.org), via Jamendo",
  },
};

const ytTrack: ProviderTrack = {
  provider: "ytmusic",
  id: "Xsf7DtYw5UQ",
  title: "Valley Fog",
  artist: "Peter Guja",
  album: null,
  durationMs: 228_000,
  artworkUrl: null,
  // yt-dlp search results carry no direct URL; the backend resolves it on play.
  streamUrl: null,
  externalUrl: "https://www.youtube.com/watch?v=Xsf7DtYw5UQ",
  license: null,
};

/** The local library row returned after a successful download. */
const savedTrack = {
  id: "local-1",
  title: "Valley Fog",
  artist: "Peter Guja",
  album: "Field Recordings",
  albumArtist: "Peter Guja",
  trackNumber: 0,
  discNumber: 0,
  year: null,
  genre: null,
  durationMs: 228_000,
  path: "/home/user/.local/share/veyra/downloads/Valley Fog [Xsf7DtYw5UQ].m4a",
  artworkUrl: null,
  addedAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  playCount: 0,
  lastPlayedAt: null,
};

const spotifyTrack: ProviderTrack = {
  provider: "spotify",
  id: "sp-1",
  title: "Remote Song",
  artist: "Someone",
  album: null,
  durationMs: 180_000,
  artworkUrl: null,
  streamUrl: null,
  externalUrl: "https://open.spotify.com/track/sp-1",
  license: null,
};

function online(entries: OnlineSearch["entries"]): OnlineSearch {
  return {
    ready: true,
    query: "valley",
    overviewStatus: "success",
    hasProviders: true,
    hasConnectedProviders: entries.length > 0,
    entries,
    isPending: false,
    total: entries.reduce((sum, entry) => sum + entry.tracks.length, 0),
  };
}

function renderResults(value: OnlineSearch) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ProviderResults online={value} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ProviderResults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePlayerStore.setState({ snapshot: IDLE_SNAPSHOT, pending: false, status: "ready", connected: true, error: null });
    useLibraryStore.setState({ likedTrackIds: [], userPlaylists: [], queue: [], recentSearches: [] });
  });

  it("shows licence and attribution and plays the whole result list", async () => {
    const user = userEvent.setup();
    const snapshot = { ...IDLE_SNAPSHOT, status: "playing" as const };
    vi.mocked(providers.playRefs).mockResolvedValue(snapshot);
    renderResults(online([{ provider: jamendo, tracks: [track], error: null, isPending: false }]));

    expect(screen.getByRole("link", { name: "CC BY-NC-ND 3.0" })).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by-nc-nd/3.0/",
    );
    expect(screen.getByText(/“Valley Fog” by Fixture/)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Play Valley Fog by Fixture from Jamendo" }),
    );
    expect(providers.playRefs).toHaveBeenCalledWith([{ kind: "provider", track }], 0);
    await vi.waitFor(() => expect(usePlayerStore.getState().snapshot.status).toBe("playing"));
  });

  it("starts the result list at the clicked row", async () => {
    const user = userEvent.setup();
    const second: ProviderTrack = { ...track, id: "1002", title: "Second Song" };
    vi.mocked(providers.playRefs).mockResolvedValue({ ...IDLE_SNAPSHOT, status: "playing" });
    renderResults(
      online([{ provider: jamendo, tracks: [track, second], error: null, isPending: false }]),
    );

    await user.click(
      screen.getByRole("button", { name: "Play Second Song by Fixture from Jamendo" }),
    );

    expect(providers.playRefs).toHaveBeenCalledWith(
      [
        { kind: "provider", track },
        { kind: "provider", track: second },
      ],
      1,
    );
  });

  it("plays a YouTube Music result even though yt-dlp resolves the stream on play", async () => {
    const user = userEvent.setup();
    const snapshot = { ...IDLE_SNAPSHOT, status: "playing" as const };
    vi.mocked(providers.playRefs).mockResolvedValue(snapshot);
    renderResults(online([{ provider: ytmusic, tracks: [ytTrack], error: null, isPending: false }]));

    const play = screen.getByRole("button", {
      name: "Play Valley Fog by Peter Guja from YouTube Music",
    });
    expect(play).toBeEnabled();

    await user.click(play);
    expect(providers.playRefs).toHaveBeenCalledWith([{ kind: "provider", track: ytTrack }], 0);
    await vi.waitFor(() => expect(usePlayerStore.getState().snapshot.status).toBe("playing"));
  });

  it("downloads a YouTube Music result into the library", async () => {
    const user = userEvent.setup();
    vi.mocked(providers.downloadTrack).mockResolvedValue(savedTrack);
    renderResults(online([{ provider: ytmusic, tracks: [ytTrack], error: null, isPending: false }]));

    await user.click(screen.getByRole("button", { name: "Download Valley Fog" }));

    expect(providers.downloadTrack).toHaveBeenCalledWith(ytTrack);
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Valley Fog downloaded" })).toBeDisabled(),
    );
  });

  it("saves a YouTube Music result before adding it to a playlist", async () => {
    const user = userEvent.setup();
    vi.mocked(providers.downloadTrack).mockResolvedValue(savedTrack);
    useLibraryStore.setState({
      userPlaylists: [
        {
          id: "playlist-1",
          name: "Road trip",
          description: "",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          trackIds: [],
          importedCount: 0,
        },
      ],
    });
    renderResults(online([{ provider: ytmusic, tracks: [ytTrack], error: null, isPending: false }]));

    await user.click(screen.getByRole("button", { name: "Add Valley Fog to a playlist" }));

    expect(providers.downloadTrack).toHaveBeenCalledWith(ytTrack);
    const dialog = await screen.findByRole("dialog", { name: "Add to playlist" });
    expect(dialog).toHaveTextContent("Road trip");
  });

  it("offers Spotify-style actions plus a link back to YouTube Music", async () => {
    const user = userEvent.setup();
    renderResults(online([{ provider: ytmusic, tracks: [ytTrack], error: null, isPending: false }]));

    await user.click(screen.getByRole("button", { name: "More options for Valley Fog" }));

    expect(await screen.findByRole("menuitem", { name: /^Play\s?Enter$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Add to queue" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Add to playlist" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Download\s?Ctrl\+D$/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Open in YouTube Music" })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=Xsf7DtYw5UQ",
    );
  });

  it("saves a YouTube Music result before queuing it", async () => {
    const user = userEvent.setup();
    vi.mocked(providers.downloadTrack).mockResolvedValue(savedTrack);
    renderResults(online([{ provider: ytmusic, tracks: [ytTrack], error: null, isPending: false }]));

    await user.click(screen.getByRole("button", { name: "More options for Valley Fog" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add to queue" }));

    expect(providers.downloadTrack).toHaveBeenCalledWith(ytTrack);
    await vi.waitFor(() => expect(useLibraryStore.getState().queue).toEqual([savedTrack.id]));
  });

  it("sends remote-only providers to their own app instead of faking playback", () => {
    renderResults(online([{ provider: spotify, tracks: [spotifyTrack], error: null, isPending: false }]));
    expect(
      screen.getByRole("link", { name: "Open Remote Song in Spotify" }),
    ).toHaveAttribute("href", "https://open.spotify.com/track/sp-1");
    expect(screen.queryByRole("button", { name: /Play Remote Song/ })).not.toBeInTheDocument();
  });

  it("renders nothing when no provider is connected", () => {
    const { container } = renderResults(online([]));
    expect(container).toBeEmptyDOMElement();
  });
});
