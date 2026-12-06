import { useCallback } from "react";

import { providers } from "@/services/providers";
import { usePlayerStore } from "@/stores/playerStore";
import type { PlayRef } from "@/types/models";
import type { RecommendedTrack } from "@/types/recommend";
import { refsOf, shuffled } from "@/utils/discovery";

/**
 * "Radio" for the lead track: a YouTube Music radio when the lead is an online
 * song and the provider is on, otherwise a shuffled run of the same picks.
 */
export function useRadio(tracks: readonly RecommendedTrack[] | undefined, ytConnected: boolean) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  return useCallback(async () => {
    const lead = tracks?.[0];
    if (!tracks || !lead) return;
    if (lead.reference.kind === "provider" && ytConnected) {
      try {
        const shelves = await providers.discover([{ title: lead.title, artist: lead.artist }]);
        const radio = shelves.find((shelf) => shelf.tracks.length > 0);
        if (radio) {
          await playRefs(
            radio.tracks.map((track): PlayRef => ({ kind: "provider", track })),
            0,
          );
          return;
        }
      } catch {
        // Fall back to a shuffled run of the same picks.
      }
    }
    await playRefs(shuffled(refsOf(tracks)), 0);
  }, [tracks, ytConnected, playRefs]);
}
