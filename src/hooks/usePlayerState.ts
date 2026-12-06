import { useEffect } from "react";

import { onPlayerError, onPlayerPosition, onPlayerState } from "@/services/events";
import { demoPlayer } from "@/services/demoPlayer";
import { usePlayerStore } from "@/stores/playerStore";
import { isDemoEnabled } from "@/utils/env";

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
  const reportError = usePlayerStore((state) => state.reportError);
  const setPosition = usePlayerStore((state) => state.setPosition);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Browser demo: the simulated engine owns track, status and position.
  useEffect(() => {
    if (!isDemoEnabled()) return;
    const unsubscribe = demoPlayer.subscribe((next) => apply(next));
    apply(demoPlayer.getSnapshot());
    return unsubscribe;
  }, [apply]);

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

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void onPlayerError(reportError)
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // A snapshot/command failure remains visible if the error bridge is unavailable.
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [reportError]);

  useEffect(() => {
    if (isDemoEnabled()) return;
    if (snapshot.status !== "playing") return;
    const started = performance.now();
    const base = snapshot.positionMs;
    const timer = window.setInterval(() => {
      setPosition(Math.min(snapshot.durationMs, base + performance.now() - started), snapshot.durationMs);
    }, 250);
    return () => window.clearInterval(timer);
  }, [snapshot.status, snapshot.positionMs, snapshot.durationMs, snapshot.track?.id, setPosition]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void onPlayerPosition(({ positionMs, durationMs }) => setPosition(positionMs, durationMs))
      .then((fn) => {
        if (cancelled) fn(); else unlisten = fn;
      })
      .catch(() => {
        // The interval above keeps the position moving if the event bridge is unavailable.
      });
    return () => { cancelled = true; unlisten?.(); };
  }, [setPosition]);

  return { snapshot, status, error, connected, refresh };
}
