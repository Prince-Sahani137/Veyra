import { AnimatePresence, motion } from "framer-motion";
import { ListMusic, Shuffle, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { IconButton } from "@/components/common/IconButton";
import { QueueList } from "@/components/player/QueueList";
import { useLibraryStore } from "@/stores/libraryStore";
import { useUiStore } from "@/stores/uiStore";

/** Right-hand queue drawer, opened from the player bar. */
export function QueuePanel() {
  const open = useUiStore((state) => state.queueOpen);
  const setOpen = useUiStore((state) => state.setQueueOpen);
  const queue = useLibraryStore((state) => state.queue);
  const clearQueue = useLibraryStore((state) => state.clearQueue);
  const shuffleQueue = useLibraryStore((state) => state.shuffleQueue);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    const raf = requestAnimationFrame(() => panel.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, setOpen]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.aside
          ref={panel}
          role="dialog"
          aria-label="Playback queue"
          tabIndex={-1}
          initial={{ x: 28, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 28, opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 0.61, 0.36, 1] }}
          className="glass-panel fixed bottom-[110px] right-3 top-[76px] z-40 flex w-[360px] max-w-[85vw] flex-col overflow-hidden rounded-[20px] outline-none"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5">
            <div className="flex items-center gap-2">
              <ListMusic size={15} strokeWidth={1.7} className="text-ink-3" aria-hidden />
              <h2 className="text-[13px] font-medium text-ink">Queue</h2>
              <span className="text-[11px] tabular-nums text-ink-3">{queue.length}</span>
            </div>
            <div className="flex items-center gap-1">
              {queue.length > 1 && (
                <button
                  type="button"
                  onClick={() => void shuffleQueue()}
                  title="Shuffle upcoming tracks"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-ink-3 transition-colors hover:bg-hover hover:text-ink"
                >
                  <Shuffle size={12} aria-hidden />Shuffle
                </button>
              )}
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearQueue()}
                  className="rounded-md px-2 py-1 text-[11.5px] text-ink-3 transition-colors hover:bg-hover hover:text-ink"
                >
                  Clear
                </button>
              )}
              <IconButton
                label="Close queue"
                icon={<X size={15} />}
                size="sm"
                onClick={() => setOpen(false)}
                tooltip={false}
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <QueueList compact />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>,
    document.body,
  );
}
