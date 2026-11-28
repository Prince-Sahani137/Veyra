import { Heart } from "lucide-react";

import { useLibraryStore } from "@/stores/libraryStore";
import { cn } from "@/utils/cn";

interface LikeButtonProps {
  trackId: string;
  /** Always visible when liked; revealed on hover/focus otherwise. */
  className?: string;
  size?: number;
}

export function LikeButton({ trackId, className, size = 15 }: LikeButtonProps) {
  const liked = useLibraryStore((state) => state.likedTrackIds.includes(trackId));
  const toggleLike = useLibraryStore((state) => state.toggleLike);

  return (
    <button
      type="button"
      aria-label={liked ? "Remove from Liked Songs" : "Add to Liked Songs"}
      aria-pressed={liked}
      onClick={() => toggleLike(trackId)}
      className={cn(
        "grid h-7 w-7 place-items-center rounded-md transition-colors",
        liked ? "text-accent" : "text-ink-3 hover:text-ink",
        className,
      )}
    >
      <Heart size={size} strokeWidth={1.8} fill={liked ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}
