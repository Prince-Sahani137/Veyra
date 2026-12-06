import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ProviderResults } from "@/components/search/ProviderResults";
import type { OnlineSearch } from "@/hooks/useOnlineSearch";
import type { ProviderStatus } from "@/types/providers";

vi.mock("@/services/providers", () => ({
  providers: { downloadTrack: vi.fn(), playRefs: vi.fn(), playTrack: vi.fn(), enrichTracks: vi.fn() },
}));
vi.mock("@/services/queue", () => ({ queueService: { add: vi.fn() } }));

const ytmusic: ProviderStatus = {
  id: "ytmusic",
  name: "YouTube Music",
  capabilities: {
    searchTracks: true,
    searchAlbums: true,
    searchArtists: true,
    artwork: true,
    streamAudio: true,
    licensingInfo: false,
    attributionRequired: false,
    remoteControl: false,
  },
  configured: true,
  connected: true,
};

describe("ProviderResults artists and albums", () => {
  it("shows artist and album cards that search for them, even with no songs", () => {
    const online = {
      ready: true,
      query: "mitski",
      overviewStatus: "success",
      hasProviders: true,
      hasConnectedProviders: true,
      isPending: false,
      total: 2,
      entries: [
        {
          provider: ytmusic,
          tracks: [],
          artists: [{ provider: "ytmusic", id: "UCabc", name: "Mitski", imageUrl: null }],
          albums: [{ provider: "ytmusic", id: "MPREb_x", title: "Laurel Hell", artist: "Mitski", artworkUrl: null, releaseDate: "2022" }],
          error: null,
          isPending: false,
        },
      ],
    } as unknown as OnlineSearch;

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ProviderResults online={online} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const artists = screen.getByRole("list", { name: "Artists" });
    expect(within(artists).getByRole("link", { name: "Show songs by Mitski" })).toHaveAttribute("href", "/online-artist/Mitski");
    const albums = screen.getByRole("list", { name: "Albums" });
    expect(within(albums).getByRole("link", { name: "Search songs from Laurel Hell" })).toHaveAttribute(
      "href",
      "/search?q=Laurel%20Hell%20Mitski",
    );
  });
});
