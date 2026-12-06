import { afterEach, describe, expect, it, vi } from "vitest";

import { IpcError, setIpcTransport, toIpcError } from "@/services/ipc";
import { integrations, providers } from "@/services/providers";
import type { ProviderTrack } from "@/types/providers";

afterEach(() => setIpcTransport(null));

function record() {
  const invoke = vi.fn().mockResolvedValue(null);
  setIpcTransport({ invoke });
  return invoke;
}

describe("provider and integration IPC wrappers", () => {
  it("sends camelCase arguments the Rust commands expect", async () => {
    const invoke = record();
    const track: ProviderTrack = {
      provider: "jamendo",
      id: "1001",
      title: "Tone",
      artist: "Fixture",
      album: null,
      durationMs: 750,
      artworkUrl: null,
      streamUrl: "https://prod-1.storage.jamendo.com/?trackid=1001",
      externalUrl: null,
      license: {
        name: "CC BY 4.0",
        url: "https://creativecommons.org/licenses/by/4.0/",
        commercialUseAllowed: true,
        attribution: "Tone by Fixture",
      },
    };
    await providers.setClientId("jamendo", "abc12345");
    await providers.search("jamendo", "lofi", { tracks: true, albums: false, artists: false }, 10);
    await providers.enrichTracks("ytmusic", [track]);
    await providers.downloadTrack(track);
    await providers.playTrack(track);
    await providers.setEnabled("ytmusic", true);
    await providers.spotify.control({ kind: "seek", positionMs: 61000 });
    await integrations.setDiscordEnabled(true);
    await integrations.setCloseToTray(false);
    expect(invoke.mock.calls).toEqual([
      ["provider_set_client_id", { provider: "jamendo", clientId: "abc12345" }],
      ["provider_search", { provider: "jamendo", text: "lofi", limit: 10, tracks: true, albums: false, artists: false }],
      ["provider_enrich_tracks", { provider: "ytmusic", tracks: [track] }],
      ["provider_download_track", { track }],
      ["player_play_provider_track", { track }],
      ["provider_set_enabled", { provider: "ytmusic", enabled: true }],
      ["spotify_remote_control", { action: { kind: "seek", positionMs: 61000 } }],
      ["integrations_set", { discordEnabled: true }],
      ["integrations_set", { closeToTray: false }],
    ]);
  });

  it("keeps the new backend error codes instead of collapsing them to UNKNOWN", () => {
    for (const code of ["UNAUTHORIZED", "NETWORK", "RATE_LIMITED", "UNSUPPORTED"] as const) {
      const error = toIpcError({ code, message: "x", retryable: code === "NETWORK" });
      expect(error).toBeInstanceOf(IpcError);
      expect(error.code).toBe(code);
    }
    expect(toIpcError({ code: "MADE_UP", message: "x" }).code).toBe("UNKNOWN");
  });
});
