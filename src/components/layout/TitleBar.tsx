import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, Sun, X, Search, SunMoon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useUiStore } from "@/stores/uiStore";
import { isAndroid, isTauri } from "@/utils/env";
import { cn } from "@/utils/cn";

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

  const buttonClass = cn(
    "grid h-7 w-7 place-items-center rounded text-ink-3",
    "transition-colors duration-fast ease-button",
    "hover:bg-hover hover:text-ink"
  );

  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="Minimize window"
        title="Minimize"
        className={buttonClass}
        onClick={withWindow((win) => win.minimize())}
      >
        <Minus size={12} strokeWidth={2} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={maximized ? "Restore window" : "Maximize window"}
        title={maximized ? "Restore" : "Maximize"}
        className={buttonClass}
        onClick={withWindow((win) => win.toggleMaximize())}
      >
        {maximized ? (
          <Copy size={10} strokeWidth={2} aria-hidden />
        ) : (
          <Square size={10} strokeWidth={2} aria-hidden />
        )}
      </button>
      <button
        type="button"
        aria-label="Close window"
        title="Close"
        className="grid h-7 w-7 place-items-center rounded text-ink-3 transition-colors duration-fast ease-button hover:bg-danger hover:text-on-error"
        onClick={withWindow((win) => win.close())}
      >
        <X size={12} strokeWidth={2} aria-hidden />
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
      className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-hover/50 border border-line/50 text-ink-3 transition-colors duration-fast ease-button hover:text-ink hover:border-accent/50"
    >
      <SunMoon size={14} strokeWidth={1.7} aria-hidden />
      <span className="font-label text-label-md">Theme</span>
    </button>
  );
}

function AudioStatus() {
  return (
    <span className="hidden xl:inline-flex items-center gap-1.5 font-mono text-mono-sm text-ink-3 px-3 py-1 rounded-full bg-hover/50 border border-line/50">
      <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden />
      24-bit · WASAPI
    </span>
  );
}

export function TitleBar() {
  const maximized = useMaximized();

  const header = (
    <header
      data-tauri-drag-region={isAndroid() ? undefined : true}
      className={cn(
        "safe-top sticky top-0 z-30",
        "flex h-11 w-full shrink-0 items-center justify-between gap-4",
        "px-gutter-lg",
        "glass-l1",
        "border-b border-line",
        "backdrop-blur-xl"
      )}
    >
      <div
        data-tauri-drag-region={isAndroid() ? undefined : true}
        className="flex items-center gap-gutter-md"
      >
        <button
          id="sidebar-toggle"
          type="button"
          aria-label="Toggle sidebar"
          className="inline-flex items-center justify-center w-7 h-7 rounded text-ink-3 transition-colors duration-fast ease-button hover:text-ink hover:bg-hover"
        >
          <Search size={14} strokeWidth={1.7} aria-hidden />
        </button>
        <div className="flex items-center gap-gutter-sm">
          <div className="w-5 h-5 rounded-sm bg-accent flex items-center justify-center text-on-accent">
            <Sun size={12} strokeWidth={2} aria-hidden />
          </div>
          <span className="font-title text-title-md text-ink tracking-tight">Veyra</span>
        </div>
      </div>

      {/* Global Search Trigger */}
      <div className="flex-1 max-w-md">
        <Link
          to="/search"
          className={cn(
            "w-full flex items-center justify-between gap-gutter-md",
            "px-gutter-md py-1 rounded-full",
            "bg-surface-container/80 border border-line/50",
            "text-ink-3 transition-colors duration-search ease-search",
            "hover:border-accent/50"
          )}
        >
          <span className="flex items-center gap-gutter-sm">
            <Search size={14} strokeWidth={1.7} aria-hidden />
            <span className="font-body text-body-md">Search tracks, albums, artists, or local files</span>
          </span>
          <span className="font-mono text-mono-sm px-gutter-xs py-0.5 rounded-sm bg-hover/50 border border-line/50">Ctrl K</span>
        </Link>
      </div>

      {/* Contextual Status & Window Controls */}
      <div className="flex items-center gap-gutter-sm">
        <ThemeToggle />
        <AudioStatus />
        <div className="flex items-center gap-gutter-xs pl-gutter-sm border-l border-line/50">
          <WindowControls maximized={maximized} />
        </div>
      </div>
    </header>
  );

  if (isAndroid()) return header;

  return header;
}