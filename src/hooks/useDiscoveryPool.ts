import { useMemo } from "react";

import { useShelves } from "@/hooks/useShelves";
import { useYtDiscover } from "@/hooks/useYtDiscover";
import { useDontRecommendStore } from "@/stores/dontRecommendStore";
import type { LibraryTrack } from "@/types/library";
import type { Shelf } from "@/types/recommend";
import {
  freshTracks,
  libraryArtistSet,
  libraryKeySet,
  pickHeroPool,
} from "@/utils/discovery";

/**
 * Everything the recommenders suggest, merged: YouTube Music radios seeded by
 * what the listener plays, plus the native engine's shelves. `fresh` is the
 * subset that is not in the library, which is what makes it "discovery".
 */
export function useDiscoveryPool(tracks: readonly LibraryTrack[]) {
  const native = useShelves();
  const yt = useYtDiscover();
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
    loading: yt.resolving || (yt.connected && yt.isPending) || native.isLoading,
  };
}
