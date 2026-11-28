import { useEffect } from "react";

import { onPlayerState } from "@/services/events";
import { usePlayerStore } from "@/stores/playerStore";

/**
 * Mounted once by the shell: fetches the initial snapshot and subscribes to
 * engine updates. Components read the store directly, so navigation never
 * re-subscribes or interrupts playback.
 */
export function usePlayerState() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const status = usePlayerStore((state) => state.status);
  const error = usePlayerStore((state) => state.error);
  const connected = usePlayerStore((state) => state.connected);
  const refresh = usePlayerStore((state) => state.refresh);
  const apply = usePlayerStore((state) => state.apply);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void onPlayerState((next) => apply(next))
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Event bridge unavailable (browser preview or engine not started yet);
        // the initial snapshot still drives the UI.
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [apply]);

  return { snapshot, status, error, connected, refresh };
}
