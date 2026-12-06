import { Heart, Pause, Play } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { usePlayerStore } from "@/stores/playerStore";
import type { PlayRef } from "@/types/models";
import type { ProviderTrack } from "@/types/providers";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

/** Liked songs that live online. Same look as library rows; replay streams them. */
export function OnlineLikedList({ tracks, refs, offset }: { tracks: ProviderTrack[]; refs: PlayRef[]; offset: number }) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const toggle = usePlayerStore((state) => state.toggle);
  const currentId = usePlayerStore((state) => state.snapshot.track?.id ?? null);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  const unlike = useOnlineLikesStore((state) => state.toggle);

  return (
    <div role="list" aria-label="Liked online songs">
      {tracks.map((track, index) => {
        const current = currentId === `${track.provider}:${track.id}`;
        return (
          <div
            key={`${track.provider}:${track.id}`}
            role="listitem"
            className={cn("group flex h-[56px] items-center gap-3 rounded-[8px] px-2 transition-colors hover:bg-hover", current && "bg-nav-active")}
          >
            <span className={cn("w-7 text-center text-[11.5px] tabular-nums", current ? "text-accent" : "text-ink-3")}>{String(offset + index + 1).padStart(2, "0")}</span>
            <button
              type="button"
              aria-label={`Play ${track.title}`}
              onClick={() => (current ? void toggle() : void playRefs(refs, offset + index))}
              className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px]"
            >
              <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
              <span className={cn("absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity", current ? "opacity-100" : "opacity-0 group-hover:opacity-100")} aria-hidden>
                {current && playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="translate-x-[1px]" />}
              </span>
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("truncate text-[13px] font-semibold", current ? "text-accent" : "text-ink")}>{track.title}</p>
              <p className="truncate text-[11.5px] text-ink-3">{track.artist}</p>
            </div>
            <span className="hidden w-12 text-right text-[11.5px] tabular-nums text-ink-3 sm:block">{track.durationMs > 0 ? formatDuration(track.durationMs) : ""}</span>
            <button
              type="button"
              aria-label={`Remove ${track.title} from Liked Songs`}
              onClick={() => unlike(track)}
              className="grid h-9 w-9 place-items-center rounded-md text-accent"
            >
              <Heart size={15} strokeWidth={1.8} fill="currentColor" aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
