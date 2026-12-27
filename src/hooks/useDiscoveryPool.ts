import { useMemo } from "react";

import { useShelves } from "@/hooks/useShelves";
import { useYtDiscover } from "@/hooks/useYtDiscover";
import { useDontRecommendStore } from "@/stores/dontRecommendStore";
import type { PlayHistoryEntry, LibraryTrack } from "@/types/library";
import type { Shelf } from "@/types/recommend";
import {
  freshTracks,
  libraryArtistSet,
  libraryKeySet,
  pickHeroPool,
} from "@/utils/discovery";

const EMPTY_HISTORY: readonly PlayHistoryEntry[] = [];

/**
 * Everything the recommenders suggest, merged: YouTube Music radios seeded by
 * local and online listening, plus the native engine's shelves.
 */
export function useDiscoveryPool(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[] = EMPTY_HISTORY,
  catalogueReady = true,
) {
  const native = useShelves();
  const yt = useYtDiscover(history, catalogueReady ? tracks : null);
  const hidden = useDontRecommendStore((state) => state.ids);

  const shelves = useMemo<Shelf[]>(
    () => [...(yt.data ?? []), ...(native.data?.shelves ?? [])],
    [yt.data, native.data],
  );
  const owned = useMemo(() => libraryKeySet(tracks), [tracks]);
  const libraryArtists = useMemo(() => libraryArtistSet(tracks), [tracks]);
  const fresh = useMemo(() => freshTracks(shelves, owned, hidden), [shelves, owned, hidden]);
  const hero = useMemo(() => pickHeroPool(shelves, hidden), [shelves, hidden]);

  return {
    shelves,
    fresh,
    hero,
    hidden,
    libraryArtists,
    owned,
    ytConnected: yt.connected,
    error: yt.error instanceof Error ? yt.error.message : yt.error ? String(yt.error) : null,
    loading: yt.resolving || (yt.connected && yt.isPending) || native.isLoading,
  };
}
