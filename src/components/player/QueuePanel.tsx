import { AnimatePresence, motion } from "framer-motion";
import { ListMusic, X } from "lucide-react";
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
          className="fixed bottom-[84px] right-0 top-11 z-40 flex w-[360px] max-w-[85vw] flex-col border-l border-line glass-3 glass-edge outline-none"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line/60 px-4 py-3">
            <div className="flex items-center gap-2">
              <ListMusic size={15} strokeWidth={1.7} className="text-ink-3" aria-hidden />
              <h2 className="text-[13px] font-medium text-ink">Queue</h2>
              <span className="text-[11px] tabular-nums text-ink-3">{queue.length}</span>
            </div>
            <div className="flex items-center gap-1">
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={clearQueue}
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
