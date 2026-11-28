import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Heart, Info, ListMusic } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { IconButton } from "@/components/common/IconButton";
import { PlayerControls } from "@/components/player/PlayerControls";
import { ProgressBar } from "@/components/player/ProgressBar";
import { QueueList } from "@/components/player/QueueList";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

/** Full-window, backend-driven view. No mock track is substituted while idle. */
export function NowPlaying() {
  const open = useUiStore((state) => state.nowPlayingOpen);
  const setOpen = useUiStore((state) => state.setNowPlayingOpen);
  const snapshot = usePlayerStore((state) => state.snapshot);
  const panel = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"queue" | "info">("queue");

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      if (event.key === "Tab") {
        const controls = panel.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex="0"]',
        );
        const first = controls?.[0];
        const last = controls?.[controls.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const frame = requestAnimationFrame(() => panel.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [open, setOpen]);

  const track = snapshot.track;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
          tabIndex={-1}
          className="fixed inset-0 z-[70] overflow-y-auto bg-canvas outline-none"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.22 }}
        >
          {track?.artworkUrl && (
            <Artwork
              src={track.artworkUrl}
              alt=""
              className="pointer-events-none absolute inset-0 h-full w-full scale-110 opacity-[0.16] blur-2xl"
              imageClassName="saturate-150"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,var(--canvas)_90%)]" />
          <div className="relative mx-auto flex min-h-full w-full max-w-[1600px] flex-col p-6 sm:p-10">
            <header className="flex items-center justify-between">
              <IconButton label="Collapse Now Playing" icon={<ChevronDown size={22} />} onClick={() => setOpen(false)} />
              <p className="t-micro text-ink-3">Now Playing</p>
              <span className="w-8" aria-hidden />
            </header>

            <div className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(300px,0.9fr)] lg:gap-16">
              <section className="mx-auto w-full max-w-[560px]">
                <motion.div layoutId="now-playing-artwork">
                  <Artwork
                    src={track?.artworkUrl}
                    alt={track ? `${track.title} artwork` : "No track selected"}
                    className="aspect-square w-full rounded-card shadow-artwork"
                    priority
                  />
                </motion.div>
                <div className="mt-7 flex items-end justify-between gap-4">
                  <div className="min-w-0">
                    <p className="t-micro text-ink-3">{track?.provider ?? "Audio engine not connected"}</p>
                    <h1 className="t-hero mt-2 text-ink">{track?.title ?? "Nothing playing"}</h1>
                    <p className="mt-2 text-[14px] text-ink-2">
                      {track ? `${track.artist}${track.album ? ` · ${track.album}` : ""}` : "Your library is ready when you are."}
                    </p>
                  </div>
                  {track && <IconButton label="Like current track" icon={<Heart size={20} />} disabled title="Like control arrives with the engine library connection" />}
                </div>
                <div className="mt-7 flex flex-col items-center gap-4">
                  <PlayerControls status={snapshot.status} shuffle={snapshot.shuffle} repeat={snapshot.repeat} />
                  <ProgressBar positionMs={snapshot.positionMs} durationMs={snapshot.durationMs} />
                </div>
              </section>

              <section className="min-w-0 self-stretch py-3 lg:max-w-[460px]">
                <div role="tablist" aria-label="Now Playing details" className="flex gap-1 border-b border-line">
                  {(["queue", "info"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      id={`now-playing-tab-${value}`}
                      aria-selected={tab === value}
                      aria-controls={`now-playing-panel-${value}`}
                      tabIndex={tab === value ? 0 : -1}
                      onClick={() => setTab(value)}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                          event.preventDefault();
                          setTab(value === "queue" ? "info" : "queue");
                          document.getElementById(`now-playing-tab-${value === "queue" ? "info" : "queue"}`)?.focus();
                        }
                      }}
                      className={cn("flex items-center gap-2 border-b-2 px-3 py-2.5 text-[12px] capitalize", tab === value ? "border-accent text-ink" : "border-transparent text-ink-3 hover:text-ink")}
                    >
                      {value === "queue" ? <ListMusic size={14} aria-hidden /> : <Info size={14} aria-hidden />}
                      {value}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" id={`now-playing-panel-${tab}`} aria-labelledby={`now-playing-tab-${tab}`} className="pt-5">
                  {tab === "queue" ? (
                    <>
                      <p className="mb-4 text-[12px] text-ink-3">Your saved queue, ready for the audio engine in Milestone 4.</p>
                      <QueueList compact />
                    </>
                  ) : (
                    <dl className="space-y-4 text-[12.5px]">
                      <div><dt className="text-ink-3">Source</dt><dd className="mt-1 text-ink-2">{snapshot.source ?? track?.provider ?? "No source connected"}</dd></div>
                      <div><dt className="text-ink-3">Track ID</dt><dd className="mt-1 break-all font-mono text-[11px] text-ink-2">{track?.id ?? "No track selected"}</dd></div>
                      <div><dt className="text-ink-3">Audio details</dt><dd className="mt-1 text-ink-2">Codec, bitrate and sample rate are supplied by the audio engine in Milestone 4.</dd></div>
                    </dl>
                  )}
                </div>
              </section>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
