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
      playbackCapabilities: vi.fn(),
      playbackLogin: vi.fn(),
      playbackStatus: vi.fn(),
      playbackDisconnect: vi.fn(),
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

const spotify: ProviderStatus = {
  id: "spotify",
  name: "Spotify",
  capabilities: {
    searchTracks: true,
    searchAlbums: true,
    searchArtists: true,
    artwork: true,
    streamAudio: true,
    licensingInfo: false,
    attributionRequired: false,
    remoteControl: true,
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
    vi.mocked(providers.spotify.playbackCapabilities).mockResolvedValue({
      available: true,
      platformSupported: true,
      requiresPremium: true,
      reason: "Veyra can play Spotify tracks after you connect playback.",
    });
    vi.mocked(providers.spotify.playbackStatus).mockResolvedValue(false);
    vi.mocked(providers.spotify.playbackLogin).mockResolvedValue({
      userCode: "ABCD-1234",
      verificationUri: "https://www.spotify.com/pair",
      verificationUriComplete: "https://www.spotify.com/pair?code=ABCD-1234",
      expiresIn: 300,
    });
    vi.mocked(providers.spotify.playbackDisconnect).mockResolvedValue(null);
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


  it("connects native Spotify playback with a one-time code", async () => {
    const user = userEvent.setup();
    vi.mocked(providers.overview).mockResolvedValue({
      ...overview(),
      providers: [...overview().providers, spotify],
    });
    renderSettings();
    const card = (await screen.findByText("Spotify")).closest("li");
    expect(card).not.toBeNull();
    await user.click(within(card as HTMLElement).getByRole("button", { name: "Connect playback" }));
    await waitFor(() => expect(providers.spotify.playbackLogin).toHaveBeenCalled());
    expect(await within(card as HTMLElement).findByText("ABCD-1234")).toBeInTheDocument();
    expect(within(card as HTMLElement).getByRole("link", { name: /Open Spotify sign-in/ })).toHaveAttribute(
      "href",
      "https://www.spotify.com/pair?code=ABCD-1234",
    );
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
