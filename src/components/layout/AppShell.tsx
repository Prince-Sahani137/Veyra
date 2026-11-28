import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { DataState } from "@/components/common/DataState";
import { Toaster } from "@/components/common/Toaster";
import { KeyboardShortcuts } from "@/components/layout/KeyboardShortcuts";
import { Sidebar } from "@/components/layout/Sidebar";
import { TitleBar } from "@/components/layout/TitleBar";
import { NowPlaying } from "@/components/player/NowPlaying";
import { PlayerBar } from "@/components/player/PlayerBar";
import { QueuePanel } from "@/components/player/QueuePanel";
import { usePlayerState } from "@/hooks/usePlayerState";
import { useUiStore } from "@/stores/uiStore";

function PageTransition() {
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      key={location.pathname}
      initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
    >
      <Outlet />
    </motion.div>
  );
}

export function AppShell() {
  const theme = useUiStore((state) => state.theme);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  // One subscription for the whole shell: navigation never remounts the player.
  usePlayerState();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    <div className="relative flex h-screen flex-col overflow-hidden">
      <div className="ambient" aria-hidden />
      <div className="grain" aria-hidden />

      <KeyboardShortcuts />
      <TitleBar />

      <div className="relative z-10 flex min-h-0 flex-1">
        <Sidebar />
        <main ref={main} className="relative min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1500px] px-7 pb-[124px] pt-3">
            <DataState>
              <PageTransition />
            </DataState>
          </div>
        </main>
      </div>

      <PlayerBar />
      <QueuePanel />
      <NowPlaying />
      <Toaster />
    </div>
  );
}
