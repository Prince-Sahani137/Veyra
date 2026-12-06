import { Pause, Play } from "lucide-react";
import type { ReactNode } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { usePlayerStore } from "@/stores/playerStore";
import type { PlayRef } from "@/types/models";
import { cn } from "@/utils/cn";

export interface PlayedRow {
  key: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  /** Player id of the song (`ytmusic:…` or a library id), used to mark the current row. */
  playerId: string;
  ref: PlayRef | null;
  /** Right-hand text such as a play count or duration. */
  trailing?: ReactNode;
}

/** Numbered song rows that replay through their own `PlayRef`, local or online. */
export function PlayedRows({ rows, label }: { rows: PlayedRow[]; label: string }) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const toggle = usePlayerStore((state) => state.toggle);
  const currentId = usePlayerStore((state) => state.snapshot.track?.id ?? null);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  const playable = rows.flatMap((row) => (row.ref ? [row.ref] : []));
  let cursor = 0;
  const startAt = rows.map((row) => (row.ref ? cursor++ : -1));

  return (
    <div role="list" aria-label={label}>
      {rows.map((row, index) => {
        const current = currentId === row.playerId;
        return (
          <div key={row.key} role="listitem" className={cn("group flex h-[56px] items-center gap-3 rounded-[8px] px-2 transition-colors hover:bg-hover", current && "bg-nav-active")}>
            <span className={cn("w-7 text-center text-[11.5px] tabular-nums", current ? "text-accent" : "text-ink-3")}>{String(index + 1).padStart(2, "0")}</span>
            <button
              type="button"
              disabled={!row.ref}
              aria-label={`Play ${row.title}`}
              onClick={() => (current ? void toggle() : void playRefs(playable, startAt[index]))}
              className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px] disabled:cursor-not-allowed"
            >
              <Artwork src={row.artworkUrl} alt="" className="h-full w-full" />
              {row.ref && (
                <span className={cn("absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity", current ? "opacity-100" : "opacity-0 group-hover:opacity-100")} aria-hidden>
                  {current && playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="translate-x-[1px]" />}
                </span>
              )}
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("truncate text-[13px] font-semibold", current ? "text-accent" : "text-ink")}>{row.title}</p>
              <p className="truncate text-[11.5px] text-ink-3">{row.artist}</p>
            </div>
            {row.trailing !== undefined && <span className="shrink-0 pr-2 text-right text-[12px] tabular-nums text-ink-2">{row.trailing}</span>}
          </div>
        );
      })}
    </div>
  );
}
