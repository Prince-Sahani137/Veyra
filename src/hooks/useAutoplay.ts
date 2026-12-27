import { useEffect, useRef } from "react";

import { onQueueEnded } from "@/services/events";
import { historyService } from "@/services/history";
import { libraryService } from "@/services/library";
import { playbackSettingsService } from "@/services/playbackSettings";
import { recommendService } from "@/services/recommend";
import { usePlayerStore } from "@/stores/playerStore";
import { playerService } from "@/services/player";
import type { PlayRef, TrackSummary } from "@/types/models";
import { isDemoEnabled, isTauri } from "@/utils/env";
import { parseTimestampMs } from "@/utils/format";

const DAY_MS = 24 * 60 * 60 * 1000;
export const AUTOPLAY_LIMIT = 10;

/**
 * Local tracks to continue with after a queue ends. Same artist first, then
 * the most-played library tracks, skipping anything played in the last day.
 */
export async function autoplayCandidates(last: TrackSummary | null): Promise<string[]> {
  if (!last) return [];
  const [settings, tracks, history] = await Promise.all([
    playbackSettingsService.get(),
    libraryService.tracks({ sort: "plays", pageSize: 500 }),
    historyService.played(50),
  ]);
  if (!settings.autoplay) return [];

  const now = Date.now();
  const recent = new Set(
    history
      .filter((entry) => entry.trackId && now - parseTimestampMs(entry.playedAt) < DAY_MS)
      .map((entry) => entry.trackId as string),
  );
  const pool = tracks.filter((track) => track.id !== last.id && !recent.has(track.id));
  const sameArtist = pool.filter((track) => track.artist === last.artist);
  const ordered = [...sameArtist, ...pool.filter((track) => track.artist !== last.artist)];

  const ids: string[] = [];
  for (const track of ordered) {
    if (ids.length >= AUTOPLAY_LIMIT) break;
    if (!ids.includes(track.id)) ids.push(track.id);
  }
  return ids;
}

/**
 * Autoplay candidates as playable references. The native engine's Quick picks
 * shelf comes first so autoplay can continue with provider tracks too; when it
 * is unavailable the local library fallback keeps playing.
 */
export async function autoplayRefs(last: TrackSummary | null): Promise<PlayRef[]> {
  if (!last) return [];
  try {
    const settings = await playbackSettingsService.get();
    if (!settings.autoplay) return [];
    const shelves = await recommendService.shelves();
    const shelf =
      shelves.shelves.find((entry) => entry.kind === "quick-picks") ??
      shelves.shelves.find((entry) => entry.tracks.length >= 4);
    if (shelf) {
      const refs = shelf.tracks
        .filter((track) =>
          track.reference.kind === "local"
            ? track.reference.trackId !== last.id
            : track.reference.track.id !== last.id,
        )
        .map((track) => track.reference)
        .slice(0, AUTOPLAY_LIMIT);
      if (refs.length > 0) return refs;
    }
  } catch {
    // Fall back to the local pool; a recommendation failure is not fatal.
  }
  const ids = await autoplayCandidates(last);
  return ids.map((trackId) => ({ kind: "local" as const, trackId }));
}

/**
 * Mounted once by the shell. The engine reports a natural queue end; the
 * shell then starts recommendations unless the user turned autoplay off
 * or stopped playback (Stop clears the queue, so no end event is emitted).
 *
 * In demo mode we subscribe to the simulated player and detect queue end
 * when playback reaches the end of the last track with repeat off.
 */
export function useAutoplay() {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const triggeredRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const handleQueueEnded = async (track: TrackSummary | null) => {
      // Prevent duplicate triggers for the same queue end.
      if (track && triggeredRef.current === track.id) return;
      try {
        const refs = await autoplayRefs(track);
        if (!cancelled && refs.length > 0) {
          if (track) triggeredRef.current = track.id;
          await playRefs(refs, 0);
        }
      } catch {
        // Autoplay is best-effort; a failed read must not interrupt playback.
      }
    };

    if (isTauri()) {
      void onQueueEnded(async ({ track }) => {
        await handleQueueEnded(track);
      }).then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      });
    } else if (isDemoEnabled()) {
      // Demo player: subscribe to snapshots and detect natural queue end.
      const unsubscribe = playerService.subscribe((snap) => {
        if (cancelled) return;
        // Queue end: playing -> paused at track end, last track, repeat off.
        const atEnd = snap.positionMs >= snap.durationMs - 1;
        const lastTrack = snap.queueIndex !== null && snap.queueIndex >= snap.queueLen - 1;
        if (
          snap.status === "paused" &&
          atEnd &&
          lastTrack &&
          snap.repeat === "off" &&
          snap.track
        ) {
          handleQueueEnded(snap.track);
        }
      });
      unlisten = unsubscribe;
    }

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [playRefs]);
}
