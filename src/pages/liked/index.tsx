import { Heart } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import likedArtwork from "@/assets/artwork/liked-songs.webp";
import { Artwork } from "@/components/artwork/Artwork";
import { PlayButton } from "@/components/cards/PlayButton";
import { EmptyState } from "@/components/common/EmptyState";
import { Select } from "@/components/common/Select";
import { TrackList } from "@/components/track/TrackList";
import { getArtist, getTracks, tracksDuration } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { formatTotalDuration } from "@/utils/format";
import { songCount } from "@/utils/music";

type SortKey = "recent" | "title" | "artist";

const SORTS: ReadonlyArray<{ value: SortKey; label: string }> = [
  { value: "recent", label: "Recently liked" },
  { value: "title", label: "Title" },
  { value: "artist", label: "Artist" },
];

export function LikedPage() {
  const likedTrackIds = useLibraryStore((state) => state.likedTrackIds);
  const [sort, setSort] = useState<SortKey>("recent");

  const tracks = useMemo(() => {
    const list = getTracks(likedTrackIds);
    if (sort === "title") return [...list].sort((a, b) => a.title.localeCompare(b.title));
    if (sort === "artist")
      return [...list].sort((a, b) =>
        (getArtist(a.artistId)?.name ?? "").localeCompare(getArtist(b.artistId)?.name ?? ""),
      );
    return list;
  }, [likedTrackIds, sort]);

  const totalMs = tracksDuration(tracks.map((track) => track.id));

  return (
    <div>
      <header className="mb-8 flex flex-wrap items-end gap-6">
        <Artwork
          src={likedArtwork}
          alt="Liked Songs artwork"
          priority
          className="h-[168px] w-[168px] shrink-0 rounded-lg shadow-artwork"
        />
        <div className="min-w-0 pb-1">
          <p className="t-micro text-ink-3">Playlist</p>
          <h1 className="t-hero mt-1.5 text-ink">Liked Songs</h1>
          <p className="mt-2 text-[12.5px] text-ink-2">
            {songCount(tracks.length)}
            {tracks.length > 0 && (
              <>
                {" "}
                <span aria-hidden>·</span> {formatTotalDuration(totalMs)}
              </>
            )}
          </p>
          <div className="mt-5 flex items-center gap-3">
            <PlayButton label="Play Liked Songs" />
            <Select<SortKey> label="Sort by" value={sort} options={SORTS} onChange={setSort} />
          </div>
        </div>
      </header>

      {tracks.length === 0 ? (
        <EmptyState
          icon={Heart}
          title="No liked songs yet"
          description="Tap the heart beside any track and it will show up here."
          action={
            <Link
              to="/library"
              className="inline-flex h-8 items-center rounded-full border border-line bg-white/[0.05] px-3.5 text-[12px] text-ink transition-colors hover:bg-white/[0.08]"
            >
              Browse your library
            </Link>
          }
          className="max-w-[560px]"
        />
      ) : (
        <TrackList tracks={tracks} showArtwork />
      )}

      {tracks.length > 0 && (
        <p className="mt-5 px-2 text-[11px] text-ink-3">
          Likes are stored locally by the interface. The database takes over in Milestone 3.
        </p>
      )}
    </div>
  );
}
