import { useEffect } from "react";

/**
 * Lets Android's back button close an open sheet instead of leaving the page.
 *
 * Opening pushes one history entry (keeping the router's own state on it);
 * back pops it and calls `close`. When the sheet is closed some other way the
 * entry is popped again, unless a navigation already replaced it. `close` must
 * be a stable function (a store setter or `useCallback`).
 */
export function useBackClose(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    let closedByBack = false;
    window.history.pushState({ ...(window.history.state ?? {}), veyraSheet: true }, "");
    const onPop = () => {
      closedByBack = true;
      close();
    };
    window.addEventListener("popstate", onPop, { once: true });
    return () => {
      window.removeEventListener("popstate", onPop);
      const state = window.history.state as { veyraSheet?: boolean } | null;
      if (!closedByBack && state?.veyraSheet) window.history.back();
    };
  }, [open, close]);
}
