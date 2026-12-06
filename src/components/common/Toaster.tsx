import { AnimatePresence, motion } from "framer-motion";

import { useToastStore } from "@/stores/toastStore";

/** Single transient confirmation, floating above the player bar. */
export function Toaster() {
  const message = useToastStore((state) => state.message);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[100px] z-[85] flex justify-center px-4"
    >
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="rounded-[10px] border border-line bg-[var(--canvas-deep)] px-4 py-2 text-[12px] text-ink shadow-menu"
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
