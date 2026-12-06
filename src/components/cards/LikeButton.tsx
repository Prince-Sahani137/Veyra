import { Heart } from "lucide-react";

import { useLibraryStore } from "@/stores/libraryStore";
import { useIsOnlineLiked, useOnlineLikesStore } from "@/stores/onlineLikesStore";
import type { ProviderTrack } from "@/types/providers";
import { cn } from "@/utils/cn";

interface LikeButtonProps {
  trackId: string;
  /** Always visible when liked; revealed on hover/focus otherwise. */
  className?: string;
  size?: number;
  /** For songs that are not in the library: likes them instantly, with no download. */
  online?: ProviderTrack;
}

export function LikeButton({ trackId, className, size = 15, online }: LikeButtonProps) {
  const localLiked = useLibraryStore((state) => state.likedTrackIds.includes(trackId));
  const onlineLiked = useIsOnlineLiked(online?.provider ?? "", online?.id ?? "");
  const liked = online ? onlineLiked : localLiked;
  const toggleLike = useLibraryStore((state) => state.toggleLike);
  const toggleOnline = useOnlineLikesStore((state) => state.toggle);

  return (
    <button
      type="button"
      aria-label={liked ? "Remove from Liked Songs" : "Add to Liked Songs"}
      aria-pressed={liked}
      onClick={() => (online ? void toggleOnline(online) : void toggleLike(trackId))}
      className={cn(
        "grid h-9 w-9 place-items-center rounded-md transition-colors",
        liked ? "text-accent" : "text-ink-3 hover:text-ink",
        className,
      )}
    >
      <Heart size={size} strokeWidth={1.8} fill={liked ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}
