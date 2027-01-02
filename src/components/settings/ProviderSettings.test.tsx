import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProviderSettings } from "@/components/settings/ProviderSettings";
import { providers } from "@/services/providers";
import type { ProviderOverview, ProviderStatus } from "@/types/providers";

vi.mock("@/services/providers", () => ({
  providers: {
    overview: vi.fn(),
    setClientId: vi.fn(),
    setEnabled: vi.fn(),
    playTrack: vi.fn(),
    spotify: {
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
    ytmusicCache: {
      status: vi.fn(),
      clear: vi.fn(),
      refresh: vi.fn(),
    },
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
    licensingInfo: false,
    attributionRequired: false,
    remoteControl: false,
  },
  configured: true,
  connected: false,
};

function overview(): ProviderOverview {
  return {
    providers: [jamendo, ytmusic],
    credentialBackend: "secret-service",
    spotifyRedirectUri: "http://127.0.0.1:8898/callback",
  };
}

function renderSettings() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProviderSettings />
    </QueryClientProvider>,
  );
}

describe("ProviderSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(providers.overview).mockResolvedValue(overview());
    vi.mocked(providers.setClientId).mockResolvedValue(null);
    vi.mocked(providers.setEnabled).mockResolvedValue(null);
    vi.mocked(providers.ytmusicCache.status).mockResolvedValue({ cached: 4, limit: 10, totalBytes: 50 * 1024 * 1024 });
    vi.mocked(providers.ytmusicCache.clear).mockResolvedValue({ cached: 1, limit: 10, totalBytes: 10 * 1024 * 1024 });
    vi.mocked(providers.ytmusicCache.refresh).mockResolvedValue(null);
  });

  it("lists providers with honest setup states", async () => {
    renderSettings();
    expect(await screen.findByText("Jamendo")).toBeInTheDocument();
    expect(await screen.findByText("YouTube Music")).toBeInTheDocument();
    expect(screen.getByText("Client ID saved")).toBeInTheDocument();
    expect(screen.getAllByText("Available").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/only the client ID is stored/i).length).toBeGreaterThan(0);
  });

  it("saves the Jamendo client ID from the field", async () => {
    const user = userEvent.setup();
    renderSettings();
    const field = await screen.findByLabelText("Jamendo client ID");
    await user.type(field, "abc12345");
    const card = field.closest("li");
    expect(card).not.toBeNull();
    await user.click(within(card as HTMLElement).getByRole("button", { name: "Save ID" }));
    await waitFor(() => expect(providers.setClientId).toHaveBeenCalledWith("jamendo", "abc12345"));
  });

  it("toggles the optional YouTube Music provider", async () => {
    const user = userEvent.setup();
    renderSettings();
    const button = await screen.findByRole("button", { name: "Enable YouTube Music" });
    await user.click(button);
    await waitFor(() => expect(providers.setEnabled).toHaveBeenCalledWith("ytmusic", true));
  });


  it("shows provider errors instead of silently failing", async () => {
    const user = userEvent.setup();
    vi.mocked(providers.setClientId).mockRejectedValue({
      code: "INVALID_INPUT",
      message: "Jamendo client IDs are eight characters.",
    });
    renderSettings();
    const field = await screen.findByLabelText("Jamendo client ID");
    await user.type(field, "bad");
    await user.click(
      within(field.closest("li") as HTMLElement).getByRole("button", { name: "Save ID" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Jamendo client IDs are eight characters.",
    );
  });
});
