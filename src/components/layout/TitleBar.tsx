import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import { GlobalSearch } from "@/components/layout/GlobalSearch";
import { isTauri } from "@/utils/env";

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
    if (!isTauri()) return;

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
  if (!isTauri()) return null;

  const withWindow = (action: (win: ReturnType<typeof getCurrentWindow>) => Promise<void>) => () => {
    void action(getCurrentWindow()).catch(() => undefined);
  };

  const buttonClass =
    "grid h-7 w-7 place-items-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink";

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
        className="grid h-7 w-7 place-items-center rounded-md text-ink-3 transition-colors hover:bg-[#c4453f] hover:text-white"
        onClick={withWindow((win) => win.close())}
      >
        <X size={14} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}

export function TitleBar() {
  const title = usePageTitle();
  const maximized = useMaximized();

  return (
    <header
      data-tauri-drag-region
      className="relative z-30 flex h-11 shrink-0 items-center justify-between gap-4 pl-4 pr-2"
    >
      <div
        data-tauri-drag-region
        className="flex min-w-0 select-none items-center gap-2 text-[10.5px] uppercase tracking-[0.16em] text-ink-3"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" aria-hidden />
        <span className="truncate">{title}</span>
      </div>

      <div className="flex items-center gap-2">
        <GlobalSearch />
        {!isTauri() && (
          <span className="hidden rounded-full border border-line px-2.5 py-0.5 text-[10px] uppercase tracking-[0.12em] text-ink-3 lg:inline">
            Preview
          </span>
        )}
        <WindowControls maximized={maximized} />
      </div>
    </header>
  );
}
