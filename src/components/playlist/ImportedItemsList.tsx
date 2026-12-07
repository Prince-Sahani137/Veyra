import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, RefreshCw } from "lucide-react";
import { useState } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { Button } from "@/components/common/Button";
import { importedArtwork } from "@/components/playlist/importedItems.helpers";
import type { ImportedRow } from "@/components/playlist/importedItems.helpers";
import { importService } from "@/services/import";
import { toIpcError } from "@/services/ipc";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

const KIND_LABEL: Record<string, string> = {
  local: "In library",
  jamendo: "Jamendo",
  ytmusic: "YouTube Music",
};

export function ImportedItems({ playlistId, rows, localArtwork }: { playlistId: string; rows: ImportedRow[]; localArtwork?: (trackId: string) => string | null }) {
  const queryClient = useQueryClient();
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pushToast = useToastStore((state) => state.push);
  const [rematching, setRematching] = useState(false);

  if (rows.length === 0) return null;

  const queueSaved = rows.every((row) => row.item.source === "queue");
  const playable = rows.flatMap((row) => (row.ref ? [row.ref] : []));
  const unmatched = rows.length - playable.length;
  // Row i starts playback at its position among the playable refs only.
  let cursor = 0;
  const playIndex = rows.map((row) => (row.ref ? cursor++ : -1));

  async function rematch() {
    if (rematching) return;
    setRematching(true);
    try {
      const report = await importService.rematch(playlistId);
      pushToast(
        report.unmatched === 0
          ? "Every song matched"
          : `${report.unmatched} ${report.unmatched === 1 ? "song" : "songs"} still unmatched`,
      );
      await useLibraryStore.getState().hydrateSocial();
      await queryClient.invalidateQueries({ queryKey: libraryKeys.all });
    } catch (caught) {
      pushToast(toIpcError(caught).message);
    } finally {
      setRematching(false);
    }
  }

  return (
    <section className="mt-8" aria-label={queueSaved ? "Saved queue tracks" : "Imported songs"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-medium text-ink">{queueSaved ? "Tracks in this playlist" : "Imported songs"}</h2>
          <p className="mt-0.5 text-[12px] text-ink-3">
            {playable.length} matched{unmatched > 0 ? ` · ${unmatched} without a match` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={playable.length === 0}
            icon={<Play size={13} aria-hidden />}
            onClick={() => void playRefs(playable, 0)}
          >
            {queueSaved ? "Play playlist" : "Play matched"}
          </Button>
          {!queueSaved && <Button
            size="sm"
            variant="secondary"
            disabled={rematching}
            icon={
              rematching ? (
                <Loader2 size={13} className="animate-spin" aria-hidden />
              ) : (
                <RefreshCw size={13} aria-hidden />
              )
            }
            onClick={() => void rematch()}
          >
            Re-match
          </Button>}
        </div>
      </div>
      <ul className="mt-3 divide-y divide-line/60 rounded-xl border border-line/70">
        {rows.map((row, index) => (
          <li
            key={row.item.id}
            className={cn("flex items-center gap-3 px-3 py-2 text-[12.5px]", row.ref ? "text-ink" : "text-ink-3")}
          >
            <span className="w-6 shrink-0 text-right tabular-nums text-ink-3">{index + 1}</span>
            <button
              type="button"
              disabled={!row.ref}
              aria-label={`Play ${row.item.title}`}
              onClick={() => void playRefs(playable, playIndex[index])}
              className="group/art relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px] disabled:cursor-not-allowed"
            >
              <Artwork src={importedArtwork(row, localArtwork)} alt="" className="h-full w-full" />
              {row.ref && (
                <span className="absolute inset-0 grid place-items-center bg-black/55 text-white opacity-0 transition-opacity group-hover/art:opacity-100" aria-hidden>
                  <Play size={14} fill="currentColor" className="translate-x-[1px]" />
                </span>
              )}
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate">{row.item.title}</p>
              <p className="truncate text-[11.5px] text-ink-3">{row.item.artist}</p>
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
                row.ref ? "border-line text-ink-2" : "border-line/60 text-ink-3",
              )}
            >
              {row.ref ? (KIND_LABEL[row.item.resolvedKind] ?? "Matched") : "No match"}
            </span>
            {row.item.durationMs > 0 && (
              <span className="hidden w-10 shrink-0 text-right tabular-nums text-ink-3 sm:block">
                {formatDuration(row.item.durationMs)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
