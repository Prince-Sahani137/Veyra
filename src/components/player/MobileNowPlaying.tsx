import { AnimatePresence, motion, useDragControls } from "framer-motion";
import {
  ChevronDown,
  ListMusic,
  Mic2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { createPortal } from "react-dom";
import { useCallback, useState } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { LikeButton } from "@/components/cards/LikeButton";
import { LyricsPanel } from "@/components/player/LyricsPanel";
import { ProgressBar } from "@/components/player/ProgressBar";
import { QueueList } from "@/components/player/QueueList";
import { useBackClose } from "@/hooks/useBackClose";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";
import { summaryToProviderTrack } from "@/utils/online";

type View = "player" | "lyrics" | "queue";

const FADE_MASK = "linear-gradient(to bottom, transparent 0%, #000 8%, #000 90%, transparent 100%)";

/**
 * Phone Now Playing: a full-screen sheet over the mini player. Cover first,
 * lyrics and queue one tap away, swipe the top bar down (or press back) to close.
 */
export function MobileNowPlaying() {
  const open = useUiStore((state) => state.nowPlayingOpen);
  const setOpen = useUiStore((state) => state.setNowPlayingOpen);
  const snapshot = usePlayerStore((state) => state.snapshot);
  const [view, setView] = useState<View>("player");
  const drag = useDragControls();
  const track = snapshot.track;

  // A stable callback, so the history entry is pushed exactly once per open.
  const close = useCallback(() => setOpen(false), [setOpen]);
  useBackClose(open, close);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-canvas text-ink"
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ type: "spring", stiffness: 380, damping: 42 }}
          drag="y"
          dragControls={drag}
          dragListener={false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 120 || info.velocity.y > 700) setOpen(false);
          }}
        >
          {/* Artwork wash: the cover's own colours, blurred, stay behind everything. */}
          {track?.artworkUrl && (
            <img
              src={track.artworkUrl}
              alt=""
              aria-hidden
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full scale-150 object-cover opacity-45 blur-[70px]"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-canvas/20 via-canvas/55 to-canvas" aria-hidden />

          <header
            onPointerDown={(event) => drag.start(event)}
            className="relative flex h-14 shrink-0 touch-none items-center justify-between px-2 pt-[env(safe-area-inset-top,0px)] box-content"
          >
            <button
              type="button"
              aria-label="Close Now Playing"
              onClick={close}
              className="grid h-12 w-12 place-items-center rounded-full text-ink active:bg-hover"
            >
              <ChevronDown size={26} strokeWidth={1.8} aria-hidden />
            </button>
            <span className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-2">Now playing</span>
            <span className="h-12 w-12" aria-hidden />
          </header>

          <div className="relative flex min-h-0 flex-1 flex-col px-5">
            {view === "player" ? (
              <div className="flex min-h-0 flex-1 flex-col justify-center gap-5 py-2">
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <Artwork
                    src={track?.artworkUrl}
                    alt={track ? `${track.title} artwork` : "No track selected"}
                    priority
                    className="art-frame aspect-square h-full max-h-[min(42vh,calc(100dvh-22rem))] w-auto max-w-full rounded-[24px]"
                  />
                </div>
                <TrackTitle />
              </div>
            ) : (
              <>
                <div className="flex shrink-0 items-center gap-3 pb-3">
                  <Artwork src={track?.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[12px]" />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold">{track?.title ?? "Nothing playing"}</p>
                    <p className="truncate text-[12.5px] text-ink-2">{track?.artist ?? ""}</p>
                  </div>
                </div>
                <div
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                  style={view === "lyrics" ? { WebkitMaskImage: FADE_MASK, maskImage: FADE_MASK } : undefined}
                >
                  {view === "lyrics" ? (
                    <LyricsPanel stage track={track} positionMs={snapshot.positionMs} playing={snapshot.status === "playing"} />
                  ) : (
                    <QueueList compact />
                  )}
                </div>
              </>
            )}
          </div>

          <footer className="relative shrink-0 px-5 pb-[max(env(safe-area-inset-bottom,0px),1rem)] pt-2">
            <ProgressBar />
            <Transport />
            <div className="mt-2 flex items-center justify-center gap-3">
              <ViewButton current={view} value="lyrics" label="Lyrics" icon={Mic2} onPick={setView} />
              <ViewButton current={view} value="queue" label="Up next" icon={ListMusic} onPick={setView} />
            </div>
          </footer>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function TrackTitle() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const buffering = usePlayerStore((state) => state.snapshot.status === "buffering");
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[24px] font-bold leading-tight tracking-[-0.01em]">{track?.title ?? "Nothing playing"}</p>
        <p className="mt-0.5 truncate text-[15px] text-ink-2">
          {buffering ? "Buffering audio…" : track?.artist ?? ""}
        </p>
      </div>
      {track && (
        <LikeButton
          trackId={track.id}
          size={24}
          online={track.isLocal ? undefined : summaryToProviderTrack(track)}
          className="grid h-12 w-12 shrink-0 place-items-center"
        />
      )}
    </div>
  );
}

function ViewButton({
  current,
  value,
  label,
  icon: Icon,
  onPick,
}: {
  current: View;
  value: Exclude<View, "player">;
  label: string;
  icon: typeof Mic2;
  onPick: (view: View) => void;
}) {
  const active = current === value;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onPick(active ? "player" : value)}
      className={cn(
        "flex h-11 items-center gap-2 rounded-full px-5 text-[13px] font-medium transition-colors active:scale-95",
        active ? "bg-accent text-on-accent" : "bg-surface-container-high text-ink-2",
      )}
    >
      <Icon size={16} strokeWidth={1.8} aria-hidden />
      {label}
    </button>
  );
}

function Transport() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const pending = usePlayerStore((state) => state.pending);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const disabled = pending || !snapshot.track;
  const playing = snapshot.status === "playing" || snapshot.status === "buffering";
  const side = "grid h-12 w-12 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-35";

  return (
    <div className="mt-2 flex items-center justify-between">
      <button
        type="button"
        aria-label={snapshot.shuffle ? "Disable shuffle" : "Enable shuffle"}
        aria-pressed={snapshot.shuffle}
        disabled={pending}
        onClick={() => void toggleShuffle()}
        className={cn(side, snapshot.shuffle ? "text-ink" : "text-ink-3")}
      >
        <Shuffle size={20} strokeWidth={1.8} aria-hidden />
      </button>
      <button type="button" aria-label="Previous track" disabled={disabled} onClick={() => void previous()} className={cn(side, "text-ink")}>
        <SkipBack size={28} fill="currentColor" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={playing ? "Pause" : "Play"}
        disabled={disabled}
        onClick={() => void toggle()}
        className="grid h-16 w-16 place-items-center rounded-full bg-accent text-on-accent transition-transform active:scale-95 disabled:opacity-40"
      >
        {playing ? (
          <Pause size={30} fill="currentColor" aria-hidden />
        ) : (
          <Play size={30} fill="currentColor" className="translate-x-[2px]" aria-hidden />
        )}
      </button>
      <button type="button" aria-label="Next track" disabled={disabled} onClick={() => void next()} className={cn(side, "text-ink")}>
        <SkipForward size={28} fill="currentColor" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`Repeat ${snapshot.repeat}`}
        disabled={pending}
        onClick={() => void cycleRepeat()}
        className={cn(side, snapshot.repeat !== "off" ? "text-ink" : "text-ink-3")}
      >
        {snapshot.repeat === "one" ? <Repeat1 size={20} strokeWidth={1.8} aria-hidden /> : <Repeat size={20} strokeWidth={1.8} aria-hidden />}
      </button>
    </div>
  );
}
