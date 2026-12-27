import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

import { call } from "@/services/ipc";
import type { DesktopBackdrop } from "@/types/models";
import { isAndroid, isTauri } from "@/utils/env";

function sameBackdrop(a: DesktopBackdrop | null, b: DesktopBackdrop): boolean {
  if (!a) return false;
  return (
    a.url === b.url &&
    a.revision === b.revision &&
    a.originX === b.originX &&
    a.originY === b.originY &&
    a.width === b.width &&
    a.height === b.height
  );
}

/**
 * Follows Lerp's active wallpaper and the window's position on the monitor.
 * Polling mirrors `local.glassplayer`'s 1.5s config reload; move/resize events
 * keep the sampled crop aligned while the window is being dragged.
 */
export function useDesktopBackdrop(): DesktopBackdrop | null {
  const [backdrop, setBackdrop] = useState<DesktopBackdrop | null>(null);

  useEffect(() => {
    if (!isTauri() || isAndroid()) return;
    let disposed = false;
    let inFlight = false;
    const refresh = () => {
      if (disposed || inFlight) return;
      inFlight = true;
      void call("desktop_backdrop")
        .then((next) => {
          if (disposed) return;
          setBackdrop((previous) => (sameBackdrop(previous, next) ? previous : next));
        })
        .catch(() => {
          // The glass falls back to the compositor/ambient stage if the desktop query fails.
        })
        .finally(() => {
          inFlight = false;
        });
    };

    refresh();
    const timer = window.setInterval(refresh, 1500);
    const win = getCurrentWindow();
    let unlistenMove: (() => void) | undefined;
    let unlistenResize: (() => void) | undefined;
    let cancelled = false;
    void win.onMoved(refresh).then((fn) => {
      if (cancelled) fn();
      else unlistenMove = fn;
    }).catch(() => undefined);
    void win.onResized(refresh).then((fn) => {
      if (cancelled) fn();
      else unlistenResize = fn;
    }).catch(() => undefined);
    window.addEventListener("resize", refresh);

    return () => {
      disposed = true;
      cancelled = true;
      window.clearInterval(timer);
      unlistenMove?.();
      unlistenResize?.();
      window.removeEventListener("resize", refresh);
    };
  }, []);

  return backdrop;
}
