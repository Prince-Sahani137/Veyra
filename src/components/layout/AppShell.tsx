import { motion, useReducedMotion } from "framer-motion";
import { Home, Library, Search, Settings } from "lucide-react";
import { Suspense, useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { DataState } from "@/components/common/DataState";
import { LoadingState } from "@/components/common/LoadingState";
import { Toaster } from "@/components/common/Toaster";
import { KeyboardShortcuts } from "@/components/layout/KeyboardShortcuts";
import { Sidebar } from "@/components/layout/Sidebar";
import { TitleBar } from "@/components/layout/TitleBar";
import { NowPlaying } from "@/components/player/NowPlaying";
import { PlayerBar } from "@/components/player/PlayerBar";
import { QueuePanel } from "@/components/player/QueuePanel";
import { usePlayerState } from "@/hooks/usePlayerState";
import { useAutoplay } from "@/hooks/useAutoplay";
import { useLibrarySync } from "@/hooks/useLibraryData";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";
import { installExternalLinkHandler } from "@/utils/externalLinks";

function PageTransition() {
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      key={location.pathname}
      initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 0.61, 0.36, 1] }}
    >
      <Outlet />
    </motion.div>
  );
}

const MOBILE_NAV = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/search", label: "Search", icon: Search },
  { to: "/library", label: "Library", icon: Library },
  { to: "/settings", label: "Settings", icon: Settings },
];

function MobileTabBar() {
  return (
    <nav
      aria-label="Mobile navigation"
      className="flex h-14 shrink-0 items-stretch border-t border-line bg-surface md:hidden"
    >
      {MOBILE_NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cn(
              "flex flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium tracking-[0.02em] transition-colors",
              isActive ? "text-ink" : "text-ink-3 hover:text-ink-2",
            )
          }
        >
          <Icon size={18} strokeWidth={1.6} aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function AppShell() {
  const theme = useUiStore((state) => state.theme);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  // One subscription for the whole shell: navigation never remounts the player.
  usePlayerState();
  useAutoplay();
  useLibrarySync();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => installExternalLinkHandler(), []);

  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-canvas text-ink">
      <KeyboardShortcuts />

      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
          <TitleBar />
          <main ref={main} className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-[1440px] px-5 pb-14 pt-6 sm:px-6">
              <DataState>
                <Suspense fallback={<LoadingState rows={5} />}>
                  <PageTransition />
                </Suspense>
              </DataState>
            </div>
          </main>
        </section>
      </div>

      <PlayerBar />
      <MobileTabBar />

      <QueuePanel />
      <NowPlaying />
      <Toaster />
    </div>
  );
}
