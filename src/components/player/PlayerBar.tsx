import { ListMusic } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { IconButton } from "@/components/common/IconButton";
import { PlayerControls } from "@/components/player/PlayerControls";
import { ProgressBar } from "@/components/player/ProgressBar";
import { VolumeControl } from "@/components/player/VolumeControl";
import { useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

export function PlayerBar() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const queueLength = useLibraryStore((state) => state.queue.length);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  const toggleQueue = useUiStore((state) => state.toggleQueue);
  const queueOpen = useUiStore((state) => state.queueOpen);

  const idle = snapshot.track === null;

  return (
    <div className="absolute inset-x-0 bottom-0 z-30 h-[84px] border-t border-line glass-2 glass-edge">
      <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)] items-center gap-4 px-4">
        {/* Track */}
        <button
          type="button"
          aria-label="Expand Now Playing"
          onClick={() => setNowPlayingOpen(true)}
          className="flex min-w-0 items-center gap-3 rounded-lg text-left"
        >
          <span className="h-12 w-12 shrink-0 overflow-hidden rounded-md border border-line">
            {idle ? (
              <ArtworkPlaceholder iconClassName="h-4 w-4" />
            ) : (
              <Artwork
                src={snapshot.track?.artworkUrl}
                alt=""
                className="h-full w-full"
              />
            )}
          </span>
          <span className="min-w-0">
            <span
              className={cn(
                "block truncate text-[12.5px] font-medium",
                idle ? "text-ink-2" : "text-ink",
              )}
            >
              {idle ? "Nothing playing" : snapshot.track?.title}
            </span>
            <span className="mt-0.5 block truncate text-[11.5px] text-ink-3">
              {idle ? "Your library is ready when you are" : snapshot.track?.artist}
            </span>
          </span>
        </button>

        {/* Transport */}
        <div className="flex min-w-0 flex-col items-center gap-1.5">
          <PlayerControls
            status={snapshot.status}
            shuffle={snapshot.shuffle}
            repeat={snapshot.repeat}
          />
          <div className="w-full max-w-[520px]">
            <ProgressBar positionMs={snapshot.positionMs} durationMs={snapshot.durationMs} />
          </div>
        </div>

        {/* Output */}
        <div className="flex items-center justify-end gap-2">
          <div className="hidden lg:block">
            <VolumeControl />
          </div>
          <div className="relative">
            <IconButton
              label={queueOpen ? "Close queue" : "Open queue"}
              aria-keyshortcuts="q"
              icon={<ListMusic size={16} strokeWidth={1.7} />}
              size="sm"
              active={queueOpen}
              onClick={toggleQueue}
            />
            {queueLength > 0 && (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold tabular-nums text-on-accent">
                {queueLength > 99 ? "99+" : queueLength}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
