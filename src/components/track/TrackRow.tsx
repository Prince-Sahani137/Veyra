import { Album, Heart, ListEnd, ListPlus, MoreHorizontal, User } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { LikeButton } from "@/components/cards/LikeButton";
import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import { IconButton } from "@/components/common/IconButton";
import { AddToPlaylistModal } from "@/components/playlist/AddToPlaylistModal";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import { getAlbum, getArtist } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import type { Track } from "@/types/music";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

interface TrackRowProps {
  track: Track;
  index: number;
  showArtwork?: boolean;
  showAlbum?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
}

export function TrackRow({
  track,
  index,
  showArtwork = false,
  showAlbum = true,
  onRemove,
  removeLabel = "Remove",
  className,
}: TrackRowProps) {
  const navigate = useNavigate();
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const liked = useLibraryStore((state) => state.likedTrackIds.includes(track.id));
  const toggleLike = useLibraryStore((state) => state.toggleLike);
  const pushToast = useToastStore((state) => state.push);

  const album = getAlbum(track.albumId);
  const artist = getArtist(track.artistId);

  const items: MenuItem[] = [
    {
      id: "queue",
      label: "Add to queue",
      icon: <ListPlus />,
      onSelect: () => {
        addToQueue(track.id);
        pushToast("Added to queue");
      },
    },
    {
      id: "like",
      label: liked ? "Remove from Liked Songs" : "Add to Liked Songs",
      icon: <Heart />,
      onSelect: () => toggleLike(track.id),
    },
    {
      id: "playlist",
      label: "Add to playlist",
      icon: <ListPlus />,
      onSelect: () => setPlaylistOpen(true),
    },
    {
      id: "album",
      label: "Go to album",
      icon: <Album />,
      onSelect: () => album && navigate(`/album/${album.id}`),
    },
    {
      id: "artist",
      label: "Go to artist",
      icon: <User />,
      onSelect: () => artist && navigate(`/artist/${artist.id}`),
    },
    ...(onRemove
      ? [
          {
            id: "remove",
            label: removeLabel,
            icon: <ListEnd />,
            danger: true,
            onSelect: onRemove,
          },
        ]
      : []),
  ];

  return (
    <>
      <div
        className={cn(
          "group flex h-[52px] items-center gap-3 rounded-md px-2 transition-colors",
          "hover:bg-hover focus-within:bg-hover",
          className,
        )}
      >
        <span className="w-5 shrink-0 text-right text-[11.5px] tabular-nums text-ink-3">
          {index}
        </span>

        {showArtwork && (
          <Artwork
            src={album?.artworkUrl}
            alt=""
            className="h-9 w-9 shrink-0 rounded-[5px]"
          />
        )}

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] text-ink">{track.title}</p>
          {artist && (
            <Link
              to={`/artist/${artist.id}`}
              className="block truncate text-[11.5px] text-ink-3 transition-colors hover:text-ink-2"
            >
              {artist.name}
            </Link>
          )}
        </div>

        {showAlbum && album && (
          <Link
            to={`/album/${album.id}`}
            className="hidden w-[24%] truncate text-[12px] text-ink-3 transition-colors hover:text-ink-2 lg:block"
          >
            {album.title}
          </Link>
        )}

        <span className="hidden w-10 shrink-0 text-right text-[11.5px] tabular-nums text-ink-3 sm:block">
          {formatDuration(track.durationMs)}
        </span>

        <LikeButton
          trackId={track.id}
          className={cn(
            "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100",
            liked && "opacity-100",
          )}
        />

        <DropdownMenu
          items={items}
          trigger={(props) => (
            <IconButton
              {...props}
              label="More options"
              icon={<MoreHorizontal size={16} />}
              size="sm"
              tooltip={false}
              className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100"
            />
          )}
        />
      </div>
      <AddToPlaylistModal
        open={playlistOpen}
        trackId={track.id}
        trackTitle={track.title}
        onClose={() => setPlaylistOpen(false)}
        onCreate={() => setCreateOpen(true)}
      />
      <CreatePlaylistModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}
