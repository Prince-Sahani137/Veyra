import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useReducedMotion } from "framer-motion";
import { Languages, Loader2, Pencil, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/common/Button";
import { lyricsCacheKey, lyricsService } from "@/services/lyrics";
import type { LyricLine, Lyrics, LyricWord } from "@/types/lyrics";
import type { TrackSummary } from "@/types/models";
import { isDemoEnabled } from "@/utils/env";
import { cn } from "@/utils/cn";
import { romanize } from "@/utils/romanize";

interface LyricsPanelProps {
  track: TrackSummary | null;
  positionMs: number;
  playing?: boolean;
  /** Full-screen karaoke look: big lines, white active line, no card. */
  stage?: boolean;
}

interface Playhead {
  line: number;
  word: number;
}

const LEAD_MS = 150;
const OFFSET_LIMIT_MS = 30_000;
const OFFSET_STEP_MS = 500;

function offsetKey(track: TrackSummary): string {
  return `veyra:lyrics-offset:${lyricsCacheKey(track)}`;
}

function readOffset(key: string): number {
  try {
    const value = Number.parseInt(localStorage.getItem(key) ?? "0", 10);
    return Number.isFinite(value) ? Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, value)) : 0;
  } catch {
    return 0;
  }
}

function writeOffset(key: string, value: number) {
  try {
    if (value === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
    // Storage can be unavailable in restricted webviews; offset still works for the session.
  }
}

function readRomanizePreference(): boolean {
  try {
    return localStorage.getItem("veyra:lyrics-romanize") === "true";
  } catch {
    return false;
  }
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

function wordIndexAt(words: LyricWord[], time: number): number {
  let active = -1;
  for (const [index, word] of words.entries()) {
    if (word.timeMs <= time) active = index;
    else break;
  }
  return active;
}

function playheadFor(lyrics: Lyrics | undefined, time: number): Playhead {
  if (!lyrics?.synced) return { line: -1, word: -1 };
  const line = indexAt(lyrics.lines, time);
  const words = line >= 0 ? lyrics.lines[line]?.words ?? [] : [];
  return { line, word: line >= 0 && words.length > 0 ? wordIndexAt(words, time) : -1 };
}

/**
 * Tracks the active line and word between the 4 Hz store updates. The 150 ms
 * lead makes karaoke text appear as it is sung; pausing freezes the highlight
 * instead of letting it drift. State only changes when the active line or word
 * changes, not on every animation frame.
 */
function usePlayhead(lyrics: Lyrics | undefined, positionMs: number, playing: boolean, offsetMs: number) {
  const reduceMotion = useReducedMotion();
  const animate = Boolean(lyrics?.synced) && playing && !reduceMotion;
  const frozen = useMemo(
    () => playheadFor(lyrics, positionMs + offsetMs + (playing ? LEAD_MS : 0)),
    [lyrics, positionMs, playing, offsetMs],
  );
  const [animated, setAnimated] = useState<Playhead>(frozen);

  useEffect(() => {
    if (!animate || !lyrics?.synced) return;
    const base = positionMs + offsetMs + LEAD_MS;
    const started = performance.now();
    let frame = 0;
    const tick = () => {
      const next = playheadFor(lyrics, base + (performance.now() - started));
      setAnimated((current) =>
        current.line === next.line && current.word === next.word ? current : next,
      );
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate, lyrics, positionMs, offsetMs]);

  return animate ? animated : frozen;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function lrcStamp(ms: number): string {
  const centiseconds = Math.max(0, Math.round(ms / 10));
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = Math.floor((centiseconds % 6000) / 100);
  const fraction = centiseconds % 100;
  return `${pad(minutes)}:${pad(seconds)}.${pad(fraction)}`;
}

/** Rebuilds editable LRC text, including enhanced word tags when present. */
function formatLrc(lyrics: Lyrics): string {
  return lyrics.lines
    .map((line) => {
      if (line.timeMs === null) return line.text;
      if (line.words && line.words.length > 0) {
        const first = line.words[0]?.timeMs ?? line.timeMs;
        return `[${lrcStamp(first)}]${line.words.map((word) => `<${lrcStamp(word.timeMs)}>${word.text}`).join("")}`;
      }
      return `[${lrcStamp(line.timeMs)}]${line.text}`;
    })
    .join("\n");
}

function offsetLabel(ms: number): string {
  if (ms === 0) return "Offset 0.0s";
  return `Offset ${ms > 0 ? "+" : "−"}${(Math.abs(ms) / 1000).toFixed(1)}s`;
}

function LineText({
  line,
  active,
  activeWord,
  romanizeEnabled,
}: {
  line: LyricLine;
  active: boolean;
  activeWord: number;
  romanizeEnabled: boolean;
}) {
  if (line.words && line.words.length > 0) {
    return (
      <>
        {line.words.map((word, index) => (
          <span
            key={`${word.timeMs}-${index}`}
            data-sung={active && index <= activeWord ? "true" : undefined}
          >
            {romanizeEnabled ? romanize(word.text) : word.text}
          </span>
        ))}
      </>
    );
  }
  return <>{romanizeEnabled ? romanize(line.text) : line.text}</>;
}

/** Local `.lrc` first, then an opt-in LRCLIB lookup with cached results. */
export function LyricsPanel(props: LyricsPanelProps) {
  // Remount per track so offsets, the editor draft and errors start clean.
  return <LyricsPanelInner key={props.track?.id ?? "none"} {...props} />;
}

function LyricsPanelInner({ track, positionMs, playing = false, stage = false }: LyricsPanelProps) {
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
  const [romanizeEnabled, setRomanizeEnabled] = useState(readRomanizePreference);
  const trackKey = track ? offsetKey(track) : "veyra:lyrics-offset:none";
  const [offsetState, setOffsetState] = useState(() => ({
    key: trackKey,
    value: readOffset(trackKey),
  }));
  const offsetMs = offsetState.key === trackKey ? offsetState.value : readOffset(trackKey);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const result = lyrics.data;
  const playhead = usePlayhead(result, positionMs, playing, offsetMs);
  const activeIndex = playhead.line;
  const canEdit = Boolean(track?.isLocal) && !isDemoEnabled();

  useEffect(() => {
    if (activeIndex < 0) return;
    const line = container.current?.querySelector<HTMLElement>('[data-active="true"]');
    line?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [activeIndex]);

  const changeOffset = (next: number) => {
    const clamped = Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, next));
    setOffsetState({ key: trackKey, value: clamped });
    writeOffset(trackKey, clamped);
  };

  const toggleRomanize = () => {
    setRomanizeEnabled((current) => {
      const next = !current;
      try {
        localStorage.setItem("veyra:lyrics-romanize", String(next));
      } catch {
        // Session-only preference when storage is unavailable.
      }
      return next;
    });
  };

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

  const openEditor = () => {
    setDraft(result && result.lines.length > 0 ? formatLrc(result) : "");
    setSaveError(null);
    setEditing(true);
  };

  const saveEditor = async () => {
    if (saving || !draft.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await lyricsService.saveLocal(track.id, draft);
      queryClient.setQueryData(["lyrics", track.id, online.data], saved);
      setEditing(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "The .lrc file could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const toolbar = (
    <div className={cn("flex flex-wrap items-center gap-1.5", stage ? "mb-3" : "mb-4")}>
      <div className="inline-flex h-7 items-center overflow-hidden rounded-full border border-line text-[11px] text-ink-2">
        <button
          type="button"
          aria-label="Decrease lyric offset"
          title="Show lyrics 0.5 seconds earlier"
          onClick={() => changeOffset(offsetMs - OFFSET_STEP_MS)}
          className="h-full px-2 transition-colors hover:bg-hover hover:text-ink"
        >
          −
        </button>
        <button
          type="button"
          aria-label="Reset lyric offset"
          title="Reset lyric offset"
          onClick={() => changeOffset(0)}
          className="h-full border-x border-line px-2 font-mono text-[10.5px] transition-colors hover:bg-hover hover:text-ink"
        >
          {offsetLabel(offsetMs)}
        </button>
        <button
          type="button"
          aria-label="Increase lyric offset"
          title="Show lyrics 0.5 seconds later"
          onClick={() => changeOffset(offsetMs + OFFSET_STEP_MS)}
          className="h-full px-2 transition-colors hover:bg-hover hover:text-ink"
        >
          +
        </button>
      </div>
      <button
        type="button"
        aria-pressed={romanizeEnabled}
        onClick={toggleRomanize}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] transition-colors",
          romanizeEnabled
            ? "border-line-strong bg-nav-active text-ink"
            : "border-line text-ink-3 hover:bg-hover hover:text-ink-2",
        )}
      >
        <Languages size={11} aria-hidden />
        Romanize
      </button>
      {canEdit && (
        <button
          type="button"
          onClick={openEditor}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-[11px] text-ink-3 transition-colors hover:bg-hover hover:text-ink-2"
        >
          <Pencil size={11} aria-hidden />
          {result && result.lines.length > 0 ? "Edit .lrc" : "Add .lrc"}
        </button>
      )}
    </div>
  );

  const editor = editing ? (
    <div className={cn("mb-4 rounded-[10px] border border-line-strong bg-surface p-3", stage && "max-w-[640px]")}>
      <label htmlFor="lyrics-lrc-editor" className="text-[11.5px] text-ink-2">
        Local .lrc editor
      </label>
      <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
        Saves beside the audio file. Use <code className="font-mono">[mm:ss.xx]</code> line timestamps and{" "}
        <code className="font-mono">&lt;mm:ss.xx&gt;</code> word timestamps for karaoke timing.
      </p>
      <textarea
        id="lyrics-lrc-editor"
        aria-label="LRC editor"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={stage ? 8 : 6}
        spellCheck={false}
        placeholder={"[00:12.00]First line\n[00:16.50]<00:16.50>Word <00:16.90>by <00:17.20>word"}
        className="mt-2 w-full resize-y rounded-lg border border-line bg-canvas/60 p-2.5 font-mono text-[11.5px] leading-relaxed text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
      />
      {saveError && (
        <p role="alert" className="mt-2 text-[11.5px] text-warning">
          {saveError}
        </p>
      )}
      <div className="mt-2.5 flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={saving} onClick={() => setEditing(false)}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" disabled={saving || !draft.trim()} onClick={() => void saveEditor()}>
          {saving ? "Saving…" : "Save .lrc"}
        </Button>
      </div>
    </div>
  ) : null;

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
      <div className={cn(stage ? "" : "rounded-[10px] border border-line bg-surface p-5", stage && "max-w-[640px]")}>
        {toolbar}
        {editor}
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
        className="w-full max-w-[640px] pb-[38vh]"
        aria-label={`Lyrics from ${result.source === "local" ? "a local LRC file" : "LRCLIB"}`}
      >
        {toolbar}
        {editor}
        <div className="pt-[30vh]">
          {result.lines.map((line, index) => {
            const active = result.synced && index === activeIndex;
            return (
              <p
                key={`${line.timeMs ?? "plain"}-${index}`}
                data-active={active ? "true" : undefined}
                className={cn(
                  "py-2.5 text-[26px] font-bold uppercase leading-[1.15] tracking-[-0.01em] transition-all duration-300 sm:text-[34px]",
                  active
                    ? "text-ink"
                    : result.synced
                      ? "text-[color-mix(in_srgb,var(--ink)_30%,transparent)]"
                      : "text-ink-2",
                )}
              >
                {line.text || line.words?.length ? (
                  <LineText
                    line={line}
                    active={active}
                    activeWord={active ? playhead.word : -1}
                    romanizeEnabled={romanizeEnabled}
                  />
                ) : (
                  "\u00a0"
                )}
              </p>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={container}
      className="rounded-[10px] border border-line bg-surface p-5"
      aria-label={`Lyrics from ${result.source === "local" ? "a local LRC file" : "LRCLIB"}`}
    >
      {toolbar}
      {editor}
      <div className="space-y-1.5">
        {result.lines.map((line, index) => {
          const active = index === activeIndex;
          const hasWords = Boolean(line.words && line.words.length > 0);
          return (
            <p
              key={`${line.timeMs ?? "plain"}-${index}`}
              data-active={active ? "true" : undefined}
              className={cn(
                "text-[13px] leading-relaxed transition-colors duration-200",
                result.synced && active
                  ? "font-medium text-ink"
                  : result.synced
                    ? "text-ink-3"
                    : "text-ink-2",
                active && hasWords && "[&_[data-sung='true']]:text-ink [&_span:not([data-sung='true'])]:text-ink-3",
              )}
            >
              <LineText
                line={line}
                active={result.synced && active}
                activeWord={playhead.word}
                romanizeEnabled={romanizeEnabled}
              />
            </p>
          );
        })}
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
