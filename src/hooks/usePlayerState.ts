import { createElement, useEffect } from "react";

import { onPlayerError, onPlayerPosition, onPlayerState } from "@/services/events";
import { demoPlayer } from "@/services/demoPlayer";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { usePlayerStore } from "@/stores/playerStore";
import { isDemoEnabled } from "@/utils/env";

/**
 * Engine wiring for the shell. Reads the store imperatively so playback ticks
 * never subscribe (and re-render) the entire routed app.
 */
export function usePlayerEngine() {
  useEffect(() => {
    void usePlayerStore.getState().refresh();
  }, []);

  // Browser demo: the simulated engine owns track, status and position.
  useEffect(() => {
    if (!isDemoEnabled()) return;
    const unsubscribe = demoPlayer.subscribe((next) => usePlayerStore.getState().apply(next));
    usePlayerStore.getState().apply(demoPlayer.getSnapshot());
    return unsubscribe;
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void onPlayerState((next) => usePlayerStore.getState().apply(next))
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
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void onPlayerError((error) => usePlayerStore.getState().reportError(error))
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
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void onPlayerPosition(({ positionMs, durationMs }) =>
      usePlayerStore.getState().setPosition(positionMs, durationMs),
    )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Desktop position interpolation below keeps the UI moving if events fail.
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
}

/**
 * Isolated 4 Hz desktop interpolation. Android already receives throttled
 * position events from the engine, so it skips the extra timer and subscribes
 * to nothing at all on this path.
 */
export function PlayerPositionTicker() {
  const mobile = useMediaQuery("(max-width: 767px)");
  if (mobile || isDemoEnabled()) return null;
  return createElement(DesktopPositionTicker);
}

function DesktopPositionTicker() {
  const status = usePlayerStore((state) => state.snapshot.status);
  const trackId = usePlayerStore((state) => state.snapshot.track?.id);
  const setPosition = usePlayerStore((state) => state.setPosition);

  useEffect(() => {
    if (status !== "playing") return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const elapsed = now - last;
      last = now;
      const snap = usePlayerStore.getState().snapshot;
      if (!snap.track) return;
      setPosition(Math.min(snap.durationMs, snap.positionMs + elapsed), snap.durationMs);
    }, 250);
    return () => window.clearInterval(timer);
  }, [status, trackId, setPosition]);

  return null;
}

/**
 * Reactive variant used by tests and callers that need the latest snapshot.
 * The application shell uses `usePlayerEngine` plus `PlayerPositionTicker` so
 * position updates stay out of the shell's render path.
 */
export function usePlayerState() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const status = usePlayerStore((state) => state.status);
  const error = usePlayerStore((state) => state.error);
  const connected = usePlayerStore((state) => state.connected);
  const refresh = usePlayerStore((state) => state.refresh);
  usePlayerEngine();
  return { snapshot, status, error, connected, refresh };
}
