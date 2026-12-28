import { Heart } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import defaultLikedArtwork from "@/assets/artwork/liked-songs.webp";
import { CatalogueState } from "@/components/common/CatalogueState";
import { LoadMore } from "@/components/common/LoadMore";
import { EmptyState } from "@/components/common/EmptyState";
import { CollectionHeader } from "@/components/track/CollectionHeader";
import { OnlineLikedList } from "@/components/track/OnlineLikedList";
import { TrackList } from "@/components/track/TrackList";
import { useTrackToolbar } from "@/components/track/useTrackToolbar";
import { usePagedTracks } from "@/hooks/useLibraryData";
import { useLibraryStore } from "@/stores/libraryStore";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import type { PlayRef } from "@/types/models";

export function LikedPage() {
  const catalogue = usePagedTracks({ sort: "recent", filter: { liked: true } });
  const likedTrackIds = useLibraryStore((state) => state.likedTrackIds);
  const online = useOnlineLikesStore((state) => state.tracks);
  const tracks = catalogue.data;
  const { visible, toolbar } = useTrackToolbar(tracks, "Filter liked songs...");
  // One play order for both kinds: library songs first, then online ones.
  // Use the hydrated id list so Play all still covers pages not scrolled into view.
  const refs = useMemo<PlayRef[]>(
    () => [
      ...likedTrackIds.map((trackId) => ({ kind: "local" as const, trackId })),
      ...online.map((track) => ({ kind: "provider" as const, track })),
    ],
    [likedTrackIds, online],
  );
  const total = Math.max(likedTrackIds.length, tracks.length) + online.length;
  const coverArtwork = tracks[0]?.artworkUrl ?? online[0]?.artworkUrl ?? defaultLikedArtwork;
  return <div>
    <CollectionHeader kind="Playlist" title="Liked Songs" summary={`${total} ${total === 1 ? "track" : "tracks"}`} artworkUrl={coverArtwork} trackIds={tracks.map((track) => track.id)} refs={refs} />
    <CatalogueState pending={catalogue.isPending} error={catalogue.error} onRetry={() => void catalogue.refetch()} empty={false}>
      {total ? <>
        {tracks.length > 0 && <>{toolbar}<TrackList tracks={visible} showArtwork /><LoadMore hasMore={catalogue.hasMore} loading={catalogue.isFetchingNextPage} onLoadMore={catalogue.loadMore} label="Load more liked songs" /></>}
        {online.length > 0 && <div className={tracks.length > 0 ? "mt-6" : ""}><OnlineLikedList tracks={online} refs={refs} offset={tracks.length} /></div>}
      </> : <EmptyState icon={Heart} title="No liked songs yet" description="Tap the heart beside any track and it will show up here." action={<Link to="/search" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Search for music</Link>} />}
    </CatalogueState>
  </div>;
}
