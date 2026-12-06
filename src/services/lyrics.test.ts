import { describe, expect, it } from "vitest";

import { lyricsCacheKey } from "@/services/lyrics";
import type { TrackSummary } from "@/types/models";

const base: TrackSummary = {
  id: "local-1",
  title: "Night Geometry",
  artist: "Aurora Fields",
  album: "Shapes",
  artworkUrl: null,
  durationMs: 180_000,
  provider: "local",
  isLocal: true,
};

describe("lyricsCacheKey", () => {
  it("uses the library id for local tracks", () => {
    expect(lyricsCacheKey(base)).toBe("local-1");
  });

  it("uses provider, id and duration for remote tracks", () => {
    expect(
      lyricsCacheKey({
        ...base,
        id: "123",
        provider: "jamendo",
        isLocal: false,
      }),
    ).toBe("jamendo:123:180000");
  });
});
