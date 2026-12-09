import { ChevronUp, ListMusic, Mic2 } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import GlassSurface from "@/components/common/GlassSurface.jsx";
import { isAndroid } from "@/utils/env";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { IconButton } from "@/components/common/IconButton";
import { PlayerActions, type PlayerActionParts } from "@/components/player/PlayerActions";
import { PlayerControls } from "@/components/player/PlayerControls";
import { ProgressBar } from "@/components/player/ProgressBar";
import { SleepTimer } from "@/components/player/SleepTimer";
import { VolumeControl } from "@/components/player/VolumeControl";
import { useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

export function PlayerBar() {
  const track = usePlayerStore((state) => state.snapshot.track);
  if (track) {
    return (
      <PlayerActions key={track.id} track={track}>
        {(parts) => <BarLayout parts={parts} />}
      </PlayerActions>
    );
  }
  return <BarLayout parts={null} />;
}

function BarLayout({ parts }: { parts: PlayerActionParts | null }) {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const queueLength = useLibraryStore((state) => state.queue.length);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  const setNowPlayingTab = useUiStore((state) => state.setNowPlayingTab);
  const toggleQueue = useUiStore((state) => state.toggleQueue);
  const queueOpen = useUiStore((state) => state.queueOpen);

  const idle = snapshot.track === null;

  const openNowPlaying = (tab: "queue" | "lyrics" = "lyrics") => {
    setNowPlayingTab(tab);
    setNowPlayingOpen(true);
  };

  return (
    <footer className="dock relative z-30 shrink-0 border-t border-line">
      {!isAndroid() && (
        <GlassSurface
          width="100%"
          height="100%"
          borderRadius={0}
          refraction={false}
          blur={18}
          backgroundOpacity={0.18}
          saturation={1.25}
          className="veyra-glass-overlay pointer-events-none absolute inset-0 z-0"
        />
      )}
      <div className="relative z-10 grid h-16 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-3 md:h-[84px] md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] md:gap-4 md:px-5">
        {/* Track */}
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label="Expand Now Playing"
            onClick={() => openNowPlaying("lyrics")}
            className="group flex min-w-0 items-center gap-3 rounded-[10px] text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-line-strong"
          >
            <span className="art-frame h-10 w-10 shrink-0 overflow-hidden rounded-[8px] md:h-[52px] md:w-[52px] md:rounded-[10px]">
              {idle ? (
                <ArtworkPlaceholder iconClassName="h-4 w-4" />
              ) : (
                <Artwork src={snapshot.track?.artworkUrl} alt="" className="h-full w-full" />
              )}
            </span>
            <span className="min-w-0">
              <span
                className={cn(
                  "block truncate text-[13px] font-medium tracking-[-0.005em]",
                  idle ? "text-ink-2" : "text-ink",
                )}
              >
                {idle ? "Nothing playing" : snapshot.track?.title}
              </span>
              <span className="mt-0.5 block truncate text-[11.5px] text-ink-3">
                {idle ? "Pick a track to begin" : snapshot.track?.artist}
              </span>
            </span>
          </button>
          {parts && (
            <div className="flex shrink-0 items-center">
              {parts.heart}
              {parts.more && <div className="hidden sm:block">{parts.more}</div>}
            </div>
          )}
        </div>

        {/* Transport */}
        <div className="flex min-w-0 flex-col items-center gap-1">
          <PlayerControls />
          <div className="hidden w-full max-w-[560px] md:block">
            <ProgressBar />
          </div>
        </div>

        {/* Output */}
        <div className="flex items-center justify-end gap-1">
          {parts?.extras && <div className="hidden md:flex">{parts.extras}</div>}
          <IconButton
            label="Lyrics"
            icon={<Mic2 size={16} strokeWidth={1.6} />}
            size="sm"
            onClick={() => openNowPlaying("lyrics")}
            className="hidden 2xl:grid"
          />
          <div className="relative hidden sm:block">
            <IconButton
              label={queueOpen ? "Close queue" : "Open queue"}
              aria-keyshortcuts="q"
              icon={<ListMusic size={16} strokeWidth={1.6} />}
              size="sm"
              active={queueOpen}
              onClick={toggleQueue}
            />
            {queueLength > 0 && (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-ink px-1 text-[9px] font-semibold tabular-nums text-canvas">
                {queueLength > 99 ? "99+" : queueLength}
              </span>
            )}
          </div>
          <div className="hidden lg:block">
            <SleepTimer />
          </div>
          <div className="hidden xl:block">
            <VolumeControl />
          </div>
          <IconButton
            label="Expand Now Playing"
            icon={<ChevronUp size={16} strokeWidth={1.6} />}
            size="sm"
            onClick={() => openNowPlaying("lyrics")}
          />
        </div>
      </div>
    </footer>
  );
}
