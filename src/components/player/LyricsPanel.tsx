import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useReducedMotion } from "framer-motion";
import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/common/Button";
import { lyricsService } from "@/services/lyrics";
import type { Lyrics } from "@/types/lyrics";
import type { TrackSummary } from "@/types/models";
import { isDemoEnabled } from "@/utils/env";
import { cn } from "@/utils/cn";

interface LyricsPanelProps {
  track: TrackSummary | null;
  positionMs: number;
  playing?: boolean;
  /** Full-screen karaoke look: big lines, white active line, no card. */
  stage?: boolean;
}

/** Lines are timed and sorted, so the active line is the last one at or before `time`. */
function indexAt(lines: Lyrics["lines"], time: number): number {
  let active = -1;
  for (const [index, line] of lines.entries()) {
    if (line.timeMs !== null && line.timeMs <= time) active = index;
    else if (line.timeMs !== null) break;
  }
  return active;
}

/**
 * Highlights lyrics between the 4 Hz store updates. The 150 ms lead makes the
 * line appear as it is sung, and pausing freezes the highlight instead of
 * letting it drift.
 */
function useActiveLine(lyrics: Lyrics | undefined, positionMs: number, playing: boolean) {
  const reduceMotion = useReducedMotion();
  const animate = Boolean(lyrics?.synced) && playing && !reduceMotion;
  const [animated, setAnimated] = useState(-1);

  // Reduced motion and pause skip the frame loop entirely.
  const frozen = useMemo(() => {
    if (!lyrics?.synced) return -1;
    return indexAt(lyrics.lines, positionMs + (playing ? 150 : 0));
  }, [lyrics, positionMs, playing]);

  useEffect(() => {
    if (!animate || !lyrics?.synced) return;
    const base = positionMs;
    const started = performance.now();
    let frame = 0;
    const tick = () => {
      const time = base + (performance.now() - started) + 150;
      const next = indexAt(lyrics.lines, time);
      setAnimated((current) => (current === next ? current : next));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate, lyrics, positionMs]);

  return animate ? animated : frozen;
}

/** Local `.lrc` first, then an opt-in LRCLIB lookup with cached results. */
export function LyricsPanel({ track, positionMs, playing = false, stage = false }: LyricsPanelProps) {
  const queryClient = useQueryClient();
  const online = useQuery({
    queryKey: ["lyrics-online"],
    queryFn: () => lyricsService.online(),
    retry: false,
    staleTime: Infinity,
  });
  const lyrics = useQuery({
    queryKey: ["lyrics", track?.id, online.data],
    queryFn: () => lyricsService.get(track!),
    enabled: Boolean(track) && online.isSuccess,
    retry: false,
  });
  const container = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);

  const activeIndex = useActiveLine(lyrics.data, positionMs, playing);

  useEffect(() => {
    if (activeIndex < 0) return;
    const line = container.current?.querySelector<HTMLElement>('[data-active="true"]');
    line?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [activeIndex]);

  if (!track) {
    return (
      <div className="rounded-[10px] border border-line bg-surface p-5">
        <p className="text-[13px] text-ink-2">Play a track to see its lyrics here.</p>
      </div>
    );
  }

  if (online.isError || lyrics.isError) {
    return (
      <div className="rounded-[10px] border border-line bg-surface p-5">
        <p className="text-[13px] text-ink-2">Lyrics could not be loaded.</p>
        <p className="mt-1 text-[11.5px] text-ink-3">
          {lyrics.error instanceof Error
            ? lyrics.error.message
            : "Check your connection and try again."}
        </p>
        <Button
          variant="ghost"
          size="sm"
          className="mt-3"
          icon={<RefreshCw size={13} aria-hidden />}
          onClick={() => void lyrics.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (lyrics.isPending) {
    return (
      <div className="rounded-[10px] border border-line bg-surface p-5" role="status">
        <span className="sr-only">Loading lyrics</span>
        <Loader2 size={16} className="animate-spin text-ink-3" aria-hidden />
        <div className="mt-4 space-y-3" aria-hidden>
          {[92, 76, 84, 62, 88, 70].map((width, index) => (
            <span
              key={index}
              className="block h-2.5 rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,transparent)]"
              style={{ width: `${width}%` }}
            />
          ))}
        </div>
      </div>
    );
  }

  const result = lyrics.data;

  if (!result || result.lines.length === 0) {
    const onlineOff = online.data === false;
    const searchAgain = async () => {
      if (searching) return;
      setSearching(true);
      try {
        const fresh = await lyricsService.get(track, { force: true });
        queryClient.setQueryData(["lyrics", track.id, online.data], fresh);
      } finally {
        setSearching(false);
      }
    };
    return (
      <div className="rounded-[10px] border border-line bg-surface p-5">
        <p className="text-[13px] text-ink-2">
          {onlineOff
            ? "Online lyrics are off."
            : "No lyrics were found for this track."}
        </p>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
          {onlineOff
            ? "Turn on online lyrics (LRCLIB) to search synced lyrics. Only the track title and artist are sent to lrclib.net."
            : "A local .lrc file beside the audio file will always be used first."}
        </p>
        {onlineOff && (
          <Button
            variant="secondary"
            size="sm"
            className="mt-3"
            disabled={isDemoEnabled()}
            onClick={() => {
              void lyricsService.setOnline(true).then(() => {
                void queryClient.invalidateQueries({ queryKey: ["lyrics-online"] });
                void queryClient.invalidateQueries({ queryKey: ["lyrics"] });
              });
            }}
          >
            {isDemoEnabled() ? "Available in the desktop app" : "Turn on online lyrics (LRCLIB)"}
          </Button>
        )}
        {!onlineOff && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-3"
            icon={<RefreshCw size={13} aria-hidden />}
            disabled={searching}
            onClick={() => void searchAgain()}
          >
            Search again
          </Button>
        )}
      </div>
    );
  }

  if (stage) {
    return (
      <div
        ref={container}
        className="w-full max-w-[640px] py-[38vh]"
        aria-label={`Lyrics from ${result.source === "local" ? "a local LRC file" : "LRCLIB"}`}
      >
        {result.lines.map((line, index) => {
          const active = result.synced && index === activeIndex;
          return (
            <p
              key={`${line.timeMs ?? "plain"}-${index}`}
              data-active={active ? "true" : undefined}
              className={cn(
                "py-2.5 text-[26px] font-bold uppercase leading-[1.15] tracking-[-0.01em] transition-all duration-300 sm:text-[34px]",
                active ? "text-ink" : result.synced ? "text-[color-mix(in_srgb,var(--ink)_30%,transparent)]" : "text-ink-2",
              )}
            >
              {line.text || "\u00a0"}
            </p>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={container}
      className="rounded-[10px] border border-line bg-surface p-5"
      aria-label={`Lyrics from ${result.source === "local" ? "a local LRC file" : "LRCLIB"}`}
    >
      <div className="space-y-1.5">
        {result.lines.map((line, index) => (
          <p
            key={`${line.timeMs ?? "plain"}-${index}`}
            data-active={index === activeIndex ? "true" : undefined}
            className={cn(
              "text-[13px] leading-relaxed transition-colors duration-200",
              result.synced && index === activeIndex
                ? "font-medium text-ink"
                : result.synced
                  ? "text-ink-3"
                  : "text-ink-2",
            )}
          >
            {line.text}
          </p>
        ))}
      </div>
      <p className="mt-5 text-[11px] text-ink-3">
        {result.source === "local"
          ? "Local .lrc file"
          : result.source === "lrclib"
            ? "Lyrics from LRCLIB"
            : ""}
      </p>
    </div>
  );
}
