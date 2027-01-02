import { MotionConfig, motion, useReducedMotion } from "framer-motion";
import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { DataState } from "@/components/common/DataState";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import { LoadingState } from "@/components/common/LoadingState";
import { Toaster } from "@/components/common/Toaster";
import { NotificationStack } from "@/components/notifications/NotificationStack";
import { MobileChrome } from "@/components/mobile/MobileChrome";
import { SimpleMode } from "@/components/mobile/SimpleMode";
import { KeyboardShortcuts } from "@/components/layout/KeyboardShortcuts";
import { AmbientStage } from "@/components/layout/AmbientStage";
import { Sidebar } from "@/components/layout/Sidebar";
import { TitleBar } from "@/components/layout/TitleBar";
import { MobileNowPlaying } from "@/components/player/MobileNowPlaying";
import { NowPlaying } from "@/components/player/NowPlaying";
import { PlayerBar } from "@/components/player/PlayerBar";
import { QueuePanel } from "@/components/player/QueuePanel";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { usePlayerEngine, PlayerPositionTicker } from "@/hooks/usePlayerState";
import { useAutoplay } from "@/hooks/useAutoplay";
import { useLibrarySync } from "@/hooks/useLibraryData";
import { useUiStore } from "@/stores/uiStore";
import { installExternalLinkHandler } from "@/utils/externalLinks";

function PageTransition() {
  const location = useLocation();
  const systemReduceMotion = useReducedMotion();
  const manualReduceMotion = useUiStore((state) => state.reduceMotion);
  const reduced = systemReduceMotion || manualReduceMotion;

  return (
    <motion.div
      key={location.pathname}
      initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.2, ease: [0.22, 0.61, 0.36, 1] }}
    >
      <Outlet />
    </motion.div>
  );
}

export function AppShell() {
  const theme = useUiStore((state) => state.theme);
  const reduceMotion = useUiStore((state) => state.reduceMotion);
  const glassIntensity = useUiStore((state) => state.glassIntensity);
  const appearance = useUiStore((state) => state.appearance);
  const simpleMode = useUiStore((state) => state.simpleMode);
  const main = useRef<HTMLElement>(null);
  const location = useLocation();
  const { pathname } = location;
  // Same breakpoint as Tailwind `md`: below it the phone layout replaces the desktop chrome.
  const mobile = useMediaQuery("(max-width: 767px)");
  // These routes render a full-bleed Stitch screen that supplies its own gutters.
  const stitchRoute = ["/", "/search", "/queue", "/stats", "/playlists", "/settings"].includes(pathname);
  const fullBleed = mobile && stitchRoute;

  // One subscription for the whole shell: navigation never remounts the player.
  usePlayerEngine();
  useAutoplay();
  useLibrarySync();

  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      root.dataset.theme = theme === "system"
        ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
        : theme;
    };

    applyTheme();
    if (theme !== "system") return;

    const media = window.matchMedia("(prefers-color-scheme: light)");
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? "true" : "false";
  }, [reduceMotion]);

  useEffect(() => {
    document.documentElement.dataset.glass = glassIntensity;
  }, [glassIntensity]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.palette = appearance.palette;
    root.dataset.motion = appearance.backgroundMotion ? "on" : "off";
    root.dataset.performance = appearance.performanceMode ? "true" : "false";
    root.style.setProperty("--pane-radius", `${appearance.cornerPx}px`);
    if (appearance.blurPx === null) root.style.removeProperty("--glass-window-blur");
    else root.style.setProperty("--glass-window-blur", `${appearance.blurPx}px`);
  }, [appearance]);

  useEffect(() => installExternalLinkHandler(), []);

  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [pathname]);

  if (simpleMode) {
    return (
      <MotionConfig reducedMotion="always">
        <div
          data-mobile-ui="true"
          className="app-shell relative flex h-dvh flex-col overflow-hidden bg-canvas text-ink"
        >
          <PlayerPositionTicker />
          <ErrorBoundary resetKey="simple-mode">
            <SimpleMode />
          </ErrorBoundary>
          <Toaster />
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
      <div data-mobile-ui={mobile ? "true" : undefined} className={`app-shell relative flex h-dvh flex-col overflow-hidden text-ink ${mobile ? "bg-canvas" : ""}`}>
      {!mobile && <AmbientStage />}
      <PlayerPositionTicker />
      <KeyboardShortcuts />

      <div className="app-shell-body relative z-10 flex min-h-0 flex-1">
        <Sidebar />
        <section className="app-content flex min-w-0 flex-1 flex-col overflow-hidden">
          {!mobile && <TitleBar />}
          <main id="main-scroll" ref={main} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className={`w-full pb-[calc(10.5rem+env(safe-area-inset-bottom,0px))] md:pb-14 ${fullBleed ? "" : "px-5 sm:px-6 md:px-8"} ${mobile ? "pt-[calc(1rem+env(safe-area-inset-top,0px))]" : "pt-6"}`}>
              <ErrorBoundary resetKey={location.key}>
                <DataState>
                  <Suspense fallback={<LoadingState rows={5} />}>
                    <PageTransition />
                  </Suspense>
                </DataState>
              </ErrorBoundary>
            </div>
          </main>
          {!mobile && <PlayerBar />}
        </section>
      </div>

      {mobile ? (
        <>
          <MobileChrome />
          <MobileNowPlaying />
        </>
      ) : (
        <>
          <QueuePanel />
          <NowPlaying />
        </>
      )}
        <Toaster />
        <NotificationStack />
      </div>
    </MotionConfig>
  );
}
