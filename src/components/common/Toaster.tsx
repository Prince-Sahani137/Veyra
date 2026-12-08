import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { libraryKeys } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { useUiStore } from "@/stores/uiStore";

/** Single transient confirmation, floating above the player bar. */
export function Toaster() {
  const message = useToastStore((state) => state.message);
  const action = useToastStore((state) => state.action);
  const queryClient = useQueryClient();
  const manualReduceMotion = useUiStore((state) => state.reduceMotion);
  const reduceMotion = useReducedMotion() || manualReduceMotion;

  const runAction = async () => {
    if (!action) return;
    try {
      await action.onClick();
    } finally {
      // An action such as "Download song" adds to the library.
      void queryClient.invalidateQueries({ queryKey: libraryKeys.all });
    }
  };

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[100px] z-[85] flex justify-center px-4"
    >
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: reduceMotion ? 1 : 0, y: reduceMotion ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: reduceMotion ? 1 : 0, y: reduceMotion ? 0 : 4 }}
            transition={{ duration: reduceMotion ? 0 : 0.16, ease: "easeOut" }}
            className="flex max-w-full items-center gap-3 rounded-[10px] border border-line bg-[var(--canvas-deep)] px-4 py-2 text-[12px] text-ink shadow-menu"
          >
            <span className="min-w-0">{message}</span>
            {action && (
              <button
                type="button"
                onClick={() => void runAction()}
                className="pointer-events-auto shrink-0 rounded-[8px] bg-ink px-3 py-1 text-[12px] font-semibold text-[var(--canvas-deep)]"
              >
                {action.label}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
