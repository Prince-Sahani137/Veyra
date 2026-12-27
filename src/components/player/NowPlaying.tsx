import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronRight, ListMusic, Mic2, Minus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { LikeButton } from "@/components/cards/LikeButton";
import { IconButton } from "@/components/common/IconButton";
import { PlayerControls } from "@/components/player/PlayerControls";
import { ProgressBar } from "@/components/player/ProgressBar";
import { LyricsPanel } from "@/components/player/LyricsPanel";
import { QueueList } from "@/components/player/QueueList";
import { VolumeControl } from "@/components/player/VolumeControl";
import { queueService } from "@/services/queue";
import { libraryKeys } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";
import { summaryToProviderTrack } from "@/utils/online";

const OFFSET_STEP_MS = 500;
const FADE_MASK = "linear-gradient(to bottom, transparent 0%, #000 12%, #000 82%, transparent 100%)";

/** Full-window view: cover and up-next on the left, big lyrics on the right, transport bar below. */
export function NowPlaying() {
  const open = useUiStore((state) => state.nowPlayingOpen);
  const setOpen = useUiStore((state) => state.setNowPlayingOpen);
  const tab = useUiStore((state) => state.nowPlayingTab);
  const setTab = useUiStore((state) => state.setNowPlayingTab);
  const manualReduceMotion = useUiStore((state) => state.reduceMotion);
  const ambientGlow = useUiStore((state) => state.artworkAmbientGlow);
  const reduceMotion = useReducedMotion() || manualReduceMotion;
  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const panel = useRef<HTMLDivElement>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const queue = useQuery({ queryKey: libraryKeys.queue(), queryFn: queueService.list, enabled: open });
  const upNext = queue.data ? queue.data.entries[(queue.data.currentIndex ?? -1) + 1] : undefined;

  // A manual lyric offset only makes sense for the song it was set on. Reset it
  // during render when the track changes instead of in an effect, so switching
  // songs never causes a second render pass.
  const [offsetTrackId, setOffsetTrackId] = useState(track?.id);
  if (offsetTrackId !== track?.id) {
    setOffsetTrackId(track?.id);
    setOffsetMs(0);
  }

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    const frame = requestAnimationFrame(() => panel.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [open, setOpen]);

  const offsetLabel = `${offsetMs >= 0 ? "" : "-"}${(Math.abs(offsetMs) / 1000).toFixed(1)}s`;
  const step = "grid h-7 w-7 place-items-center text-ink-3 transition-colors hover:text-ink";

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          tabIndex={-1}
          className="fixed inset-0 z-[70] isolate flex flex-col overflow-hidden bg-canvas outline-none"
          initial={{ opacity: reduceMotion ? 1 : 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: reduceMotion ? 1 : 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.24 }}
        >
          {ambientGlow && track?.artworkUrl && (
            <div className="now-playing-backdrop" aria-hidden>
              <img src={track.artworkUrl} alt="" draggable={false} />
            </div>
          )}
          <div className="now-playing-backdrop-shade" aria-hidden />
          <div className="relative z-10 mx-auto grid min-h-0 w-full max-w-[1200px] flex-1 grid-rows-[auto_minmax(0,1fr)] px-5 pt-4 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-x-14">
            {/* Toolbar, top right */}
            <div className="flex items-center justify-between gap-3 lg:col-start-2">
              <div className="min-w-0 lg:hidden">
                <h1 className="truncate text-[14px] font-semibold text-ink">{track?.title ?? "Nothing playing"}</h1>
                <p className="truncate text-[11.5px] text-ink-3">{track?.artist ?? ""}</p>
              </div>
              <div className="np-toolbar ml-auto flex items-center gap-2 px-3 py-1.5">
                <span className="mr-2 hidden text-[12px] font-medium text-ink sm:block">{tab === "lyrics" ? "Lyrics" : "Queue"}</span>
                <button type="button" aria-label={tab === "lyrics" ? "Show queue" : "Show lyrics"} aria-pressed={tab === "queue"} onClick={() => setTab(tab === "lyrics" ? "queue" : "lyrics")} className="grid h-7 w-7 place-items-center rounded-[6px] text-ink-2 transition-colors hover:bg-hover hover:text-ink">
                  {tab === "lyrics" ? <ListMusic size={15} strokeWidth={1.6} aria-hidden /> : <Mic2 size={15} strokeWidth={1.6} aria-hidden />}
                </button>
                {tab === "lyrics" && (
                  <div className="flex items-center rounded-[8px] border border-line" aria-label="Lyrics timing offset">
                    <button type="button" aria-label="Show lyrics later" onClick={() => setOffsetMs((value) => value - OFFSET_STEP_MS)} className={step}><Minus size={13} aria-hidden /></button>
                    <span className="w-10 text-center text-[11.5px] tabular-nums text-ink-2">{offsetLabel}</span>
                    <button type="button" aria-label="Show lyrics earlier" onClick={() => setOffsetMs((value) => value + OFFSET_STEP_MS)} className={step}><Plus size={13} aria-hidden /></button>
                  </div>
                )}
                <IconButton label="Close Now Playing" icon={<X size={16} strokeWidth={1.6} />} size="sm" onClick={() => setOpen(false)} tooltip={false} />
              </div>
            </div>

            {/* Cover, title and up next, left */}
            <section className="hidden min-h-0 flex-col justify-center gap-7 lg:col-start-1 lg:row-start-2 lg:flex">
              <div className="np-cover mx-auto w-full max-w-[440px]">
                <Artwork src={track?.artworkUrl} alt={track ? `${track.title} artwork` : "No track selected"} priority className="art-frame aspect-square w-full rounded-[24px]" />
              </div>
              <div className="mx-auto w-full max-w-[440px]">
                <p className="truncate text-[30px] font-bold leading-[1.08] tracking-[-0.025em] text-ink">{track?.title ?? "Nothing playing"}</p>
                <p className="mt-1.5 truncate text-[15px] text-ink-2">{track?.artist ?? ""}</p>
                {track?.attribution && (
                  <p className="mt-1 truncate text-[10.5px] text-ink-3">
                    {track.licenseUrl ? <a href={track.licenseUrl} target="_blank" rel="noreferrer noopener" className="underline decoration-line-strong underline-offset-2 hover:text-ink-2">{track.attribution}</a> : track.attribution}
                  </p>
                )}
                {upNext && (
                  <button type="button" onClick={() => setTab("queue")} className="mt-3 flex w-full items-center gap-2 border-t border-line pt-3 text-left">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3">Up next</span>
                    <span className="min-w-0 truncate text-[12.5px] font-semibold uppercase text-ink">{upNext.title}</span>
                    <span className="min-w-0 truncate text-[11.5px] text-ink-3">· {upNext.artist}</span>
                    <ChevronRight size={15} className="ml-auto shrink-0 text-ink-3" aria-hidden />
                  </button>
                )}
              </div>
            </section>

            {/* Lyrics or queue, right */}
            <div
              role="tabpanel"
              className="np-panel min-h-0 overflow-y-auto px-3 sm:px-5 lg:col-start-2 lg:row-start-2"
              style={tab === "lyrics" ? { WebkitMaskImage: FADE_MASK, maskImage: FADE_MASK } : undefined}
            >
              {tab === "lyrics" ? (
                <LyricsStage track={track} status={status} offsetMs={offsetMs} />
              ) : (
                <div className="max-w-[620px] py-4"><QueueList compact /></div>
              )}
            </div>
          </div>

          {/* Transport bar */}
          <footer className="now-playing-dock relative z-10 px-5 pb-4 pt-3 sm:px-8">
            <div className="mx-auto grid w-full max-w-[1200px] grid-cols-[1fr_minmax(0,560px)_1fr] items-center gap-4">
              <div className="flex items-center gap-1">{track && <LikeButton trackId={track.id} size={18} online={track.isLocal ? undefined : summaryToProviderTrack(track)} />}</div>
              <div className="flex flex-col items-center gap-1">
                <PlayerControls />
                <ProgressBar />
              </div>
              <div className={cn("hidden justify-end sm:flex")}><VolumeControl /></div>
            </div>
          </footer>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Keeps the 4 Hz position subscription inside the lyrics pane. */
function LyricsStage({
  track,
  status,
  offsetMs,
}: {
  track: ReturnType<typeof usePlayerStore.getState>["snapshot"]["track"];
  status: ReturnType<typeof usePlayerStore.getState>["snapshot"]["status"];
  offsetMs: number;
}) {
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  return (
    <LyricsPanel stage track={track} positionMs={positionMs + offsetMs} playing={status === "playing"} />
  );
}
