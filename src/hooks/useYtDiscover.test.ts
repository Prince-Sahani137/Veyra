import { describe, expect, it } from "vitest";

import { toShelf } from "@/hooks/useYtDiscover";
import type { ProviderShelf, ProviderTrack } from "@/types/providers";

const track = (id: string): ProviderTrack => ({
  provider: "ytmusic",
  id,
  title: `Song ${id}`,
  artist: "Band",
  album: null,
  durationMs: 1000,
  artworkUrl: null,
  streamUrl: null,
  externalUrl: null,
  license: null,
});

describe("toShelf", () => {
  it("turns a radio into a playable online 'because' shelf", () => {
    const shelf: ProviderShelf = {
      key: "yt-because-abc",
      title: "Because you listened to X",
      subtitle: "More like Band",
      tracks: [track("aaaaaaaaaaa"), track("bbbbbbbbbbb")],
    };
    const result = toShelf(shelf);
    expect(result.kind).toBe("because");
    expect(result.label).toBe("online");
    expect(result.tracks).toHaveLength(2);
    expect(result.tracks[0]).toMatchObject({ isLocal: false, provider: "ytmusic" });
    expect(result.tracks[0]?.reference).toEqual({ kind: "provider", track: shelf.tracks[0] });
  });

  it("treats YouTube's own carousels as quick picks", () => {
    expect(toShelf({ key: "yt-quick-picks", title: "Quick picks", subtitle: null, tracks: [] }).kind).toBe("quick-picks");
  });
});
