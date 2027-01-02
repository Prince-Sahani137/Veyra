import { describe, expect, it } from "vitest";

import { searchableOnlineProviders } from "@/hooks/useOnlineSearch";
import type { ProviderCapabilities, ProviderStatus } from "@/types/providers";

const capabilities: ProviderCapabilities = {
  searchTracks: true,
  searchAlbums: false,
  searchArtists: false,
  artwork: true,
  streamAudio: true,
  licensingInfo: false,
  attributionRequired: false,
  remoteControl: false,
};

const provider = (overrides: Partial<ProviderStatus> & Pick<ProviderStatus, "id" | "name">): ProviderStatus => ({
  capabilities,
  configured: true,
  connected: true,
  ...overrides,
});

const ytmusic = provider({ id: "ytmusic", name: "YouTube Music" });
const spotify = provider({ id: "spotify", name: "Spotify", capabilities: { ...capabilities, remoteControl: true } });

describe("searchableOnlineProviders", () => {
  it("includes connected YouTube Music without Spotify playback", () => {
    expect(searchableOnlineProviders([ytmusic, spotify], false).map((entry) => entry.id)).toEqual(["ytmusic"]);
  });

  it("includes Spotify when search and native playback are connected", () => {
    expect(searchableOnlineProviders([ytmusic, spotify], true).map((entry) => entry.id)).toEqual([
      "ytmusic",
      "spotify",
    ]);
  });

  it("never searches a disconnected account", () => {
    const disconnected = { ...spotify, connected: false };
    expect(searchableOnlineProviders([disconnected], true)).toEqual([]);
  });

  it("leaves providers without native playback out of search", () => {
    const other = provider({ id: "jamendo", name: "Jamendo" });
    expect(searchableOnlineProviders([other], true)).toEqual([]);
  });
});
