import { motion, useReducedMotion } from "framer-motion";
import { Outlet, useLocation } from "react-router-dom";

import { Sidebar } from "@/components/layout/Sidebar";
import { TitleBar } from "@/components/layout/TitleBar";
import { PlayerBar } from "@/components/player/PlayerBar";
import { usePlayerState } from "@/hooks/usePlayerState";

function PageTransition() {
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      key={location.pathname}
      initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    >
      <Outlet />
    </motion.div>
  );
}

export function AppShell() {
  // Single subscription for the whole shell: navigation never remounts it.
  usePlayerState();

  return (
    <div className="relative flex h-screen flex-col overflow-hidden">
      <div className="aurora" aria-hidden />
      <div className="grain" aria-hidden />

      <TitleBar />

      <div className="relative z-10 flex min-h-0 flex-1">
        <Sidebar />
        <main className="relative min-w-0 flex-1 overflow-y-auto px-8 pb-32 pt-6">
          <div className="mx-auto w-full max-w-[1180px]">
            <PageTransition />
          </div>
        </main>
      </div>

      <PlayerBar />
    </div>
  );
}
