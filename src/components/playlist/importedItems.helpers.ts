import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { importService } from "@/services/import";
import { libraryKeys } from "@/stores/libraryStore";
import type { ImportedItem } from "@/types/import";
import type { PlayRef } from "@/types/models";

export interface ImportedRow {
  item: ImportedItem;
  /** Parsed `resolvedRef`; null for rows that did not match anything playable. */
  ref: PlayRef | null;
}

function parseRef(raw: string | null): PlayRef | null {
  if (!raw) return null;

  try {
    const value = JSON.parse(raw) as PlayRef | null;
    return value && (value.kind === "local" || value.kind === "provider")
      ? value
      : null;
  } catch {
    return null;
  }
}

/** Cover for an imported row: the matched online song's art, or the library copy's. */
export function importedArtwork(
  row: ImportedRow,
  localArtwork?: (trackId: string) => string | null,
): string | null {
  if (row.ref?.kind === "provider") return row.ref.track.artworkUrl;
  if (row.ref?.kind === "local") return localArtwork?.(row.ref.trackId) ?? null;
  return null;
}

/** First matched cover of an imported playlist; only queried when the playlist has no library art. */
export function useImportedCover(
  playlistId: string | undefined,
  enabled: boolean,
): string | null {
  const { rows } = useImportedRows(enabled && playlistId ? playlistId : "");
  return rows.map((row) => importedArtwork(row)).find(Boolean) ?? null;
}

/** Every import row for a playlist, ordered by its original position. */
export function useImportedRows(
  playlistId: string,
): { rows: ImportedRow[]; pending: boolean } {
  const query = useQuery({
    queryKey: [...libraryKeys.all, "import-items", playlistId],
    queryFn: () => importService.playlistItems(playlistId),
    enabled: Boolean(playlistId),
  });

  const rows = useMemo<ImportedRow[]>(
    () =>
      [...(query.data ?? [])]
        .sort((a, b) => a.position - b.position)
        .map((item) => ({
          item,
          ref: item.resolvedKind === "unmatched" ? null : parseRef(item.resolvedRef),
        })),
    [query.data],
  );

  return { rows, pending: query.isPending };
}
