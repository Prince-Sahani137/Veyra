import { useScrub } from "@/hooks/useScrub";
import { AnimatePresence, motion, useDragControls, useReducedMotion } from "framer-motion";
import { createPortal } from "react-dom";
import { useCallback, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { Artwork } from "@/components/artwork/Artwork";
import { LikeButton } from "@/components/cards/LikeButton";
import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import { Equalizer, SymbolIcon } from "@/components/mobile/MobileUI";
import { LyricsPanel } from "@/components/player/LyricsPanel";
import { PlayerActions } from "@/components/player/PlayerActions";
import { SleepTimer } from "@/components/player/SleepTimer";
import { QueueList } from "@/components/player/QueueList";
import { useBackClose } from "@/hooks/useBackClose";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { useUiStore } from "@/stores/uiStore";
import { libraryKeys } from "@/stores/libraryStore";
import { cn } from "@/utils/cn";
import { formatClock } from "@/utils/mobileFormat";
import { shuffled } from "@/utils/discovery";
import { summaryToProviderTrack } from "@/utils/online";
import type { TrackSummary } from "@/types/models";

type View = "player" | "lyrics" | "queue";

const FADE_MASK = "linear-gradient(to bottom, transparent 0%, #000 8%, #000 90%, transparent 100%)";

/**
 * Phone Now Playing, Stitch layout: ambient artwork wash, dominant cover,
 * title + like, seek bar, transport row, provider chip and queue access.
 */
export function MobileNowPlaying() {
  const open = useUiStore((state) => state.nowPlayingOpen);
  const ambientGlow = useUiStore((state) => state.artworkAmbientGlow);
  const manualReduceMotion = useUiStore((state) => state.reduceMotion);
  const reduceMotion = useReducedMotion() || manualReduceMotion;
  const setOpen = useUiStore((state) => state.setNowPlayingOpen);
  // Select individual fields: position ticks update only SeekBar/Lyrics.
  const track = usePlayerStore((state) => state.snapshot.track);
  const source = usePlayerStore((state) => state.snapshot.source);
  const status = usePlayerStore((state) => state.snapshot.status);
  const queueLen = usePlayerStore((state) => state.snapshot.queueLen);
  const [view, setView] = useState<View>("player");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const drag = useDragControls();
  const lyricsOpen = view === "lyrics";

  // A stable callback, so the history entry is pushed exactly once per open.
  const close = useCallback(() => setOpen(false), [setOpen]);
  useBackClose(open, close);

  const handleShuffle = async () => {
    const queueData = queryClient.getQueryData<{ entries: Array<{ trackId: string }>; currentIndex: number | null }>(libraryKeys.queue());
    const entries = queueData?.entries ?? [];
    if (entries.length <= 1) return;
    const previousEntries = [...entries];
    const currentIndex = queueData?.currentIndex ?? null;
    const startIndex = (currentIndex ?? -1) + 1;
    const toShuffle = previousEntries.slice(startIndex);
    if (toShuffle.length <= 1) return;
    const shuffledRefs = shuffled(toShuffle.map((e) => ({ kind: "local" as const, trackId: e.trackId })));
    // Optimistic update: keep current + played tracks at top, shuffle only upcoming
    queryClient.setQueryData(libraryKeys.queue(), (old: typeof queueData) => {
      if (!old) return old;
      const newEntries = [
        ...old.entries.slice(0, startIndex),
        ...shuffledRefs.map((ref, idx) => {
          const original = toShuffle.find((e) => e && e.trackId === (ref.kind === "local" ? ref.trackId : ""));
          return original ? { ...original, position: startIndex + idx } : null;
        }).filter((e): e is NonNullable<typeof e> => e !== null),
      ];
      const currentEntry = currentIndex !== null ? old.entries[currentIndex] : null;
      const newCurrentIndex = currentEntry != null ? newEntries.findIndex((e) => e.trackId === currentEntry.trackId) : -1;
      return { ...old, entries: newEntries, currentIndex: newCurrentIndex >= 0 ? newCurrentIndex : null };
    });
    try {
      const { queueService } = await import("@/services/queue");
      await queueService.shuffle();
      await queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
    } catch (error) {
      // Rollback on error
      queryClient.setQueryData(libraryKeys.queue(), (old: typeof queueData) => {
        if (!old) return old;
        return { ...old, entries: previousEntries, currentIndex };
      });
      pushToast(error instanceof Error ? error.message : "Could not shuffle queue");
    }
  };

  const menuItems: MenuItem[] = [
    {
      id: "queue-view",
      label: "Queue",
      icon: <SymbolIcon name="queue_music" className="text-[16px]" />,
      onSelect: () => setView("queue"),
    },
    {
      id: "lyrics",
      label: "Lyrics",
      icon: <SymbolIcon name="lyrics" className="text-[16px]" />,
      onSelect: () => setView("lyrics"),
    },
    {
      id: "queue-page",
      label: "Open queue page",
      icon: <SymbolIcon name="open_in_new" className="text-[16px]" />,
      onSelect: () => {
        close();
        navigate("/queue");
      },
    },
  ];

  return createPortal(
    <AnimatePresence onExitComplete={() => setView("player")}>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          data-mobile-ui="true"
          className="stitch-screen fixed inset-0 z-[70] max-w-none overflow-hidden bg-canvas text-ink"
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 42 }}
          drag="y"
          dragControls={drag}
          dragListener={false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 120 || info.velocity.y > 700) setOpen(false);
          }}
        >
          {/* Ambient wash from the cover, blurred behind the glass. */}
          {ambientGlow && track?.artworkUrl && (
            <img
              src={track.artworkUrl}
              alt=""
              aria-hidden
              draggable={false}
              className="pointer-events-none absolute inset-x-0 top-0 h-96 w-full scale-150 object-cover opacity-25 blur-3xl"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-canvas/10 via-canvas/55 to-canvas" aria-hidden />

          <div className="relative flex min-h-0 flex-1 flex-col gap-5 px-4 pb-[max(env(safe-area-inset-bottom,0px),1.25rem)] pt-[max(env(safe-area-inset-top,0px),1rem)]">
            <header
              onPointerDown={(event) => drag.start(event)}
              className="flex shrink-0 touch-none items-center justify-between gap-3"
            >
              <button
                type="button"
                aria-label="Collapse player"
                onClick={close}
                className="stitch-icon-btn"
              >
                <SymbolIcon name="keyboard_arrow_down" className="text-[24px]" />
              </button>
              <div className="flex min-w-0 flex-col items-center text-center">
                <span className="stitch-label-md uppercase tracking-[0.08em] text-ink-2">Playing From</span>
                <span className="stitch-title-md max-w-[26ch] truncate">
                  {source ?? (track?.isLocal ? "Local library" : "Veyra")}
                </span>
              </div>
              {view === "player" ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <SleepTimer />
                  {track ? (
                    <PlayerActions track={track} extraItems={menuItems}>
                      {({ more }) => more ?? (
                        <DropdownMenu
                          align="end"
                          items={menuItems}
                          trigger={(props) => (
                            <button {...props} type="button" aria-label="More options" className="stitch-icon-btn">
                              <SymbolIcon name="more_horiz" className="text-[24px]" />
                            </button>
                          )}
                        />
                      )}
                    </PlayerActions>
                  ) : (
                    <DropdownMenu
                      align="end"
                      items={menuItems}
                      trigger={(props) => (
                        <button {...props} type="button" aria-label="More options" className="stitch-icon-btn">
                          <SymbolIcon name="more_horiz" className="text-[24px]" />
                        </button>
                      )}
                    />
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="Back to player"
                  onClick={() => setView("player")}
                  className="stitch-icon-btn"
                >
                  <SymbolIcon name="close" className="text-[22px]" />
                </button>
              )}
            </header>

            {view === "player" ? (
              <>
                <div className="flex min-h-0 flex-1 flex-col justify-center gap-5">
                  <div className="flex min-h-0 flex-1 items-center justify-center">
                    <Artwork
                      src={track?.artworkUrl}
                      alt={track ? `${track.title} artwork` : "No track selected"}
                      priority
                      className="aspect-square h-auto w-full max-w-full rounded-xl shadow-2xl"
                    />
                  </div>
                  <TrackTitle trackId={track?.id ?? null} />
                </div>

                <SeekBar />

                <Transport />

                <footer className="flex items-center justify-between gap-3 pt-1">
                  <span className="stitch-glass-chip max-w-[58%] truncate px-3.5 py-1.5">
                    <SymbolIcon name={track?.isLocal ? "album" : "podcasts"} className="text-[17px] text-accent" />
                    <span className="stitch-mono-sm truncate">
                      {track ? (track.isLocal ? "Local file" : source ?? "Streaming") : "Nothing playing"}
                    </span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-pressed={lyricsOpen}
                      onClick={() => setView(lyricsOpen ? "player" : "lyrics")}
                      className="stitch-glass-chip px-3.5 py-1.5 text-ink data-[on=true]:text-accent"
                      data-on={lyricsOpen ? "true" : undefined}
                    >
                      <SymbolIcon name="lyrics" className="text-[17px]" />
                      <span className="stitch-label-md">Lyrics</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setView("queue")}
                      className="stitch-glass-chip px-3.5 py-1.5 text-ink"
                    >
                      <SymbolIcon name="queue_music" className="text-[17px]" />
                      <span className="stitch-label-md">Queue</span>
                    </button>
                  </div>
                </footer>
              </>
            ) : (
              <>
                <div className="flex shrink-0 items-center gap-3">
                  <Artwork src={track?.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg" />
                  <div className="flex min-w-0 flex-col">
                    <p className="stitch-title-md truncate">{track?.title ?? "Nothing playing"}</p>
                    <p className="stitch-body-sm truncate">{track?.artist ?? ""}</p>
                  </div>
                  {view === "lyrics" && <Equalizer paused={status !== "playing"} />}
                </div>
                <div
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                  style={view === "lyrics" ? { WebkitMaskImage: FADE_MASK, maskImage: FADE_MASK } : undefined}
                >
                  {view === "lyrics" ? (
                    <LyricsView track={track} playing={status === "playing"} />
                  ) : (
                    <>
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="stitch-headline-sm">Up Next</h3>
                        <button
                          type="button"
                          onClick={handleShuffle}
                          disabled={!track || queueLen <= 1}
                          className="stitch-pill px-3 text-[12px] disabled:opacity-45"
                        >
                          <SymbolIcon name="shuffle" className="text-[16px]" />
                          Shuffle
                        </button>
                      </div>
                      <QueueList compact />
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function TrackTitle({ trackId }: { trackId: string | null }) {
  const track = usePlayerStore((state) => state.snapshot.track);
  const buffering = usePlayerStore((state) => state.snapshot.status === "buffering");
  return (
    <section aria-label="Track details" className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h1 className="stitch-display truncate">{track?.title ?? "Nothing playing"}</h1>
        <p className="stitch-body-md truncate text-ink-2">{buffering ? "Buffering audio…" : track?.artist ?? ""}</p>
      </div>
      {track && trackId && (
        <LikeButton
          trackId={trackId}
          size={22}
          online={track.isLocal ? undefined : summaryToProviderTrack(track)}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-raised"
        />
      )}
    </section>
  );
}

function SeekBar() {
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  const durationMs = usePlayerStore((state) => state.snapshot.durationMs);
  const seek = usePlayerStore((state) => state.seek);
  const pending = usePlayerStore((state) => state.pending);
  const scrub = useScrub(positionMs, seek);
  const shown = scrub.value;
  const percent = durationMs > 0 ? Math.min(100, (shown / durationMs) * 100) : 0;
  const remaining = Math.max(0, durationMs - shown);
  return (
    <section aria-label="Playback progress" className="flex flex-col gap-2">
      <input
        type="range"
        min={0}
        max={Math.max(0, Math.round(durationMs))}
        step={100}
        value={Math.min(shown, durationMs)}
        disabled={!durationMs || pending}
        aria-label="Seek track position"
        aria-valuetext={`${formatClock(shown)} of ${formatClock(durationMs)}`}
        {...scrub.inputProps}
        style={{ "--pct": `${percent}%` } as CSSProperties}
        className="stitch-range"
      />
      <div className="flex justify-between">
        <span className="stitch-mono-sm">{formatClock(shown)}</span>
        <span className="stitch-mono-sm">{durationMs > 0 ? `-${formatClock(remaining)}` : "0:00"}</span>
      </div>
    </section>
  );
}

function LyricsView({ track, playing }: { track: TrackSummary | null; playing: boolean }) {
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  return <LyricsPanel stage track={track} positionMs={positionMs} playing={playing} />;
}

function Transport() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const shuffle = usePlayerStore((state) => state.snapshot.shuffle);
  const repeat = usePlayerStore((state) => state.snapshot.repeat);
  const pending = usePlayerStore((state) => state.pending);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const disabled = pending || !track;
  const playing = status === "playing" || status === "buffering";
  const side = "grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink transition-transform active:scale-90 disabled:opacity-35";
  const idle = "text-ink-2";

  return (
    <section aria-label="Playback controls" className="flex items-center justify-between px-1">
      <button
        type="button"
        aria-label={shuffle ? "Disable shuffle" : "Enable shuffle"}
        aria-pressed={shuffle}
        disabled={pending}
        onClick={() => void toggleShuffle()}
        className={cn(side, shuffle ? "text-accent" : idle)}
      >
        <SymbolIcon name="shuffle" className="text-[22px]" />
      </button>
      <button type="button" aria-label="Previous track" disabled={disabled} onClick={() => void previous()} className={side}>
        <SymbolIcon name="skip_previous" filled className="text-[30px]" />
      </button>
      <button
        type="button"
        aria-label={playing ? "Pause" : "Play"}
        disabled={disabled}
        onClick={() => void toggle()}
        className="grid h-16 w-16 place-items-center rounded-full bg-accent text-on-accent shadow-lg transition-transform active:scale-95 disabled:opacity-40"
      >
        <SymbolIcon name={playing ? "pause" : "play_arrow"} filled className="text-[32px]" />
      </button>
      <button type="button" aria-label="Next track" disabled={disabled} onClick={() => void next()} className={side}>
        <SymbolIcon name="skip_next" filled className="text-[30px]" />
      </button>
      <button
        type="button"
        aria-label={`Repeat ${repeat}`}
        disabled={pending}
        onClick={() => void cycleRepeat()}
        className={cn(side, repeat !== "off" ? "text-accent" : idle)}
      >
        <SymbolIcon name={repeat === "one" ? "repeat_one" : "repeat"} className="text-[22px]" />
      </button>
    </section>
  );
}
