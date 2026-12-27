import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { TrackRow } from "@/components/track/TrackRow";
import { trackGrid } from "@/components/track/trackGrid";
import type { LibraryTrack } from "@/types/library";
import { cn } from "@/utils/cn";

export const TRACK_LIST_SCROLLER_ID = "main-scroll";
/** Every TrackRow is exactly this tall (`h-[56px]`), so rows can be windowed without measurement. */
const ROW_HEIGHT = 56;
const OVERSCAN_ROWS = 8;
const INITIAL_ROWS = 24;
/** Short lists render in one pass; long libraries only mount the visible slice. */
const VIRTUALIZE_AFTER = 48;

interface TrackListProps { tracks: LibraryTrack[]; showArtwork?: boolean; showAlbum?: boolean; onRemove?: (trackId: string) => void; removeLabel?: string; onMove?: (from: number, to: number) => void; className?: string; }

interface RowRange {
  start: number;
  end: number;
}

function clampRange(start: number, end: number, total: number): RowRange {
  if (total <= 0) return { start: 0, end: 0 };
  const safeStart = Math.max(0, Math.min(start, total));
  const fallbackEnd = Math.min(total, safeStart + INITIAL_ROWS);
  const safeEnd = Math.max(safeStart, Math.min(total, end));
  return { start: safeStart, end: validRange(safeStart, safeEnd) ? safeEnd : fallbackEnd };
}

function validRange(start: number, end: number): boolean {
  return end > start;
}

/**
 * Tracks which slice of rows intersects the app's scroll viewport. The list
 * container spans the full height so the scrollbar still reflects every track,
 * while only the visible rows (plus a small overscan) are mounted.
 */
function useVirtualRows(listRef: React.RefObject<HTMLDivElement | null>, total: number, wantWindow: boolean) {
  const [hasScroller, setHasScroller] = useState(wantWindow);
  const [range, setRange] = useState<RowRange>(() => ({ start: 0, end: Math.min(total, INITIAL_ROWS) }));

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      setHasScroller(false);
      setRange({ start: 0, end: total });
      return;
    }
    const scroller =
      document.getElementById(TRACK_LIST_SCROLLER_ID) ??
      (() => {
        let node = list.parentElement;
        while (node) {
          const overflowY = window.getComputedStyle(node).overflowY;
          if (overflowY === "auto" || overflowY === "scroll") return node;
          node = node.parentElement;
        }
        return null;
      })();
    const usable = Boolean(scroller && scroller.clientHeight > 0 && scroller.clientWidth > 0);
    setHasScroller(usable);
    if (!usable || !scroller || !wantWindow) {
      setRange((previous) =>
        previous.start === 0 && previous.end === total ? previous : { start: 0, end: total },
      );
      return;
    }

    let frame = 0;
    const compute = () => {
      const rows = total;
      if (rows <= 0) {
        setRange((previous) => (previous.start === 0 && previous.end === 0 ? previous : { start: 0, end: 0 }));
        return;
      }
      const listRect = list.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const listTop = listRect.top - scrollerRect.top + scroller.scrollTop;
      const viewTop = scroller.scrollTop - listTop;
      const viewBottom = viewTop + scroller.clientHeight;
      const rawStart = Math.max(0, Math.floor(viewTop / ROW_HEIGHT) - OVERSCAN_ROWS);
      const rawEnd = Math.min(rows, Math.ceil(viewBottom / ROW_HEIGHT) + OVERSCAN_ROWS);
      // A list can mount below the fold (or above the current viewport while
      // filtering). Always keep a small slice mounted so there is something
      // to reveal immediately, then let the next scroll event refine it.
      const start = Math.min(rawStart, Math.max(0, rows - 1));
      const end = Math.max(start, Math.min(rows, Math.max(rawEnd, start + INITIAL_ROWS)));
      const next = clampRange(start, end, rows);
      setRange((previous) => (previous.start === next.start && previous.end === next.end ? previous : next));
    };
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        compute();
      });
    };
    const onResize = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      compute();
    };

    compute();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    observer?.observe(scroller);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [listRef, total, wantWindow]);

  return { virtualizing: hasScroller && wantWindow, range };
}

export function TrackList({ tracks, showArtwork = false, showAlbum = true, onRemove, removeLabel, onMove, className }: TrackListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const wantWindow = tracks.length > VIRTUALIZE_AFTER;
  const { virtualizing, range } = useVirtualRows(listRef, tracks.length, wantWindow);
  const contextIds = useMemo(() => tracks.map((track) => track.id), [tracks]);
  const head = "text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3";
  const renderRow = (track: LibraryTrack, position: number) => (
    <div
      role="listitem"
      key={`${track.id}-${position}`}
      aria-setsize={virtualizing ? tracks.length : undefined}
      aria-posinset={virtualizing ? position + 1 : undefined}
      style={virtualizing ? { position: "absolute", top: position * ROW_HEIGHT, left: 0, right: 0, height: ROW_HEIGHT } : undefined}
    >
      <TrackRow
        track={track}
        contextIds={contextIds}
        contextIndex={position}
        index={position + 1}
        showArtwork={showArtwork}
        showAlbum={showAlbum}
        onRemove={onRemove ? () => onRemove(track.id) : undefined}
        removeLabel={removeLabel}
        onMoveUp={onMove && position > 0 ? () => onMove(position, position - 1) : undefined}
        onMoveDown={onMove && position < tracks.length - 1 ? () => onMove(position, position + 1) : undefined}
      />
    </div>
  );
  const visibleRows = virtualizing
    ? tracks.slice(range.start, range.end).map((track, offset) => renderRow(track, range.start + offset))
    : tracks.map(renderRow);
  return <div className={cn("w-full", className)}>
    <div className={cn("mb-1 grid h-8 items-center gap-3 border-b border-line px-2", trackGrid(showAlbum), head)}>
      <span aria-hidden />
      <span>Title</span>
      <span className="hidden sm:block">Artist</span>
      {showAlbum && <span className="hidden lg:block">Album</span>}
      <span className="hidden text-right sm:block">Duration</span>
      <span aria-hidden />
      <span aria-hidden />
    </div>
    <div
      role="list"
      ref={listRef}
      style={virtualizing ? { position: "relative", height: tracks.length * ROW_HEIGHT } : undefined}
    >
      {visibleRows}
    </div>
  </div>;
}
