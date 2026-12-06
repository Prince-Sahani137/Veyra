import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Select } from "@/components/common/Select";
import type { LibraryTrack } from "@/types/library";

export type OrderKey = "default" | "title" | "artist";
const ORDERS = [{ value: "default", label: "Default order" }, { value: "title", label: "Title" }, { value: "artist", label: "Artist" }] as const;

/** Filter box + count on the left, order picker in the middle, as in the playlist layout. */
export function useTrackToolbar(tracks: LibraryTrack[], placeholder: string) {
  const [filter, setFilter] = useState("");
  const [order, setOrder] = useState<OrderKey>("default");
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const matched = needle ? tracks.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(needle)) : tracks;
    if (order === "default") return matched;
    return [...matched].sort((a, b) => (order === "title" ? a.title.localeCompare(b.title) : a.artist.localeCompare(b.artist)));
  }, [tracks, filter, order]);
  const toolbar = (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <label className="relative flex h-9 w-full max-w-[340px] items-center">
        <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
        <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={placeholder} aria-label={placeholder} spellCheck={false} className="h-full w-full rounded-[10px] border border-line bg-surface pl-9 pr-3 text-[12.5px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none [&::-webkit-search-cancel-button]:hidden" />
      </label>
      <span className="text-[12px] text-ink-3">{visible.length} {visible.length === 1 ? "track" : "tracks"}</span>
      <div className="flex flex-1 justify-center"><Select<OrderKey> label="Order" value={order} options={ORDERS} onChange={setOrder} /></div>
    </div>
  );
  return { visible, toolbar };
}
