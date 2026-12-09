import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Laptop, Minus, Moon, Square, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import { GlobalSearch } from "@/components/layout/GlobalSearch";
import GlassSurface from "@/components/common/GlassSurface.jsx";
import { useUiStore } from "@/stores/uiStore";
import { isAndroid, isTauri } from "@/utils/env";

const PAGE_TITLES: Record<string, string> = {
  "": "Home",
  discover: "Discover",
  search: "Search",
  library: "Library",
  liked: "Liked Songs",
  playlists: "Playlists",
  albums: "Albums",
  artists: "Artists",
  recent: "Recently Played",
  stats: "Stats",
  album: "Album",
  artist: "Artist",
  playlist: "Playlist",
  queue: "Queue",
  settings: "Settings",
};

function usePageTitle(): string {
  const { pathname } = useLocation();
  const segment = pathname.split("/")[1] ?? "";
  return PAGE_TITLES[segment] ?? "Veyra";
}

function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri() || isAndroid()) return;

    const win = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const sync = () => {
      void win
        .isMaximized()
        .then((value) => {
          if (!disposed) setMaximized(value);
        })
        .catch(() => undefined);
    };

    sync();
    void win
      .onResized(sync)
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return maximized;
}

function WindowControls({ maximized }: { maximized: boolean }) {
  if (!isTauri() || isAndroid()) return null;

  const withWindow = (action: (win: ReturnType<typeof getCurrentWindow>) => Promise<void>) => () => {
    void action(getCurrentWindow()).catch(() => undefined);
  };

  const buttonClass =
    "grid h-8 w-8 place-items-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink";

  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="Minimise window"
        title="Minimise"
        className={buttonClass}
        onClick={withWindow((win) => win.minimize())}
      >
        <Minus size={14} strokeWidth={2} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={maximized ? "Restore window" : "Maximise window"}
        title={maximized ? "Restore" : "Maximise"}
        className={buttonClass}
        onClick={withWindow((win) => win.toggleMaximize())}
      >
        {maximized ? (
          <Copy size={12} strokeWidth={2} aria-hidden />
        ) : (
          <Square size={11} strokeWidth={2} aria-hidden />
        )}
      </button>
      <button
        type="button"
        aria-label="Close window"
        title="Close"
        className="grid h-8 w-8 place-items-center rounded-full text-ink-3 transition-colors hover:bg-[#c4453f] hover:text-white"
        onClick={withWindow((win) => win.close())}
      >
        <X size={14} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}

function ThemeToggle() {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const resolvedTheme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const next = resolvedTheme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      aria-label={theme === "system" ? `System theme active; switch to ${next}` : `Switch to ${next} theme`}
      title={theme === "system" ? `System theme · switch to ${next}` : `Switch to ${next} theme`}
      onClick={() => {
        const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
        setTheme(current === "dark" ? "light" : "dark");
      }}
      className="grid h-8 w-8 place-items-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink"
    >
      {theme === "system" ? (
        <Laptop size={15} strokeWidth={1.7} aria-hidden />
      ) : resolvedTheme === "dark" ? (
        <Sun size={15} strokeWidth={1.7} aria-hidden />
      ) : (
        <Moon size={15} strokeWidth={1.7} aria-hidden />
      )}
    </button>
  );
}

export function TitleBar() {
  const title = usePageTitle();
  const maximized = useMaximized();

  const header = (
    <header
      data-tauri-drag-region={isAndroid() ? undefined : true}
      className="safe-top relative flex h-14 w-full shrink-0 items-center justify-between gap-4 border-b border-line px-5 md:px-6"
    >
      <div
        data-tauri-drag-region={isAndroid() ? undefined : true}
        className="flex min-w-0 select-none items-center gap-2.5"
      >
        <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-ink">
          {title}
        </span>
        <span className="hidden text-[11px] text-ink-3 sm:inline" aria-hidden>
          /
        </span>
        <span className="hidden truncate text-[11.5px] text-ink-3 sm:inline">Your library</span>
      </div>

      <div className="flex items-center gap-2">
        <GlobalSearch />
        <ThemeToggle />
        {!isTauri() && !isAndroid() && (
          <span className="hidden text-[11px] text-ink-3 lg:inline">Preview</span>
        )}
        <WindowControls maximized={maximized} />
      </div>
    </header>
  );

  if (isAndroid()) return header;

  return (
    <GlassSurface
      width="100%"
      height="calc(3.5rem + env(safe-area-inset-top, 0px))"
      borderRadius={0}
      refraction={false}
      blur={16}
      backgroundOpacity={0.14}
      saturation={1.2}
      className="desktop-glass-surface w-full shrink-0"
    >
      {header}
    </GlassSurface>
  );
}
