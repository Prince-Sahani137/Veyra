import { RefreshCw } from "lucide-react";

import { ShelfSection } from "@/components/recommend/ShelfSection";
import { useYtDiscover } from "@/hooks/useYtDiscover";
import { toIpcError } from "@/services/ipc";

/**
 * YouTube Music "Made for you" rows for Home. Renders nothing until the
 * provider is enabled, so a fresh install never looks broken or nags.
 */
export function YtShelves() {
  const discover = useYtDiscover();
  if (!discover.connected) return null;
  if (discover.isPending) {
    return (
      <p role="status" className="text-[12px] text-ink-3">
        Building your YouTube Music mixes…
      </p>
    );
  }
  if (discover.error) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
        Could not load YouTube Music mixes: {toIpcError(discover.error).message}
        <button
          type="button"
          onClick={() => void discover.refetch()}
          className="inline-flex items-center gap-1 rounded-[8px] border border-line px-2 py-0.5 text-[11px] text-ink-2 hover:bg-hover hover:text-ink"
        >
          <RefreshCw size={11} aria-hidden /> Try again
        </button>
      </p>
    );
  }
  const shelves = discover.data ?? [];
  if (shelves.length === 0) return null;
  return (
    <div className="space-y-11" aria-label="YouTube Music mixes">
      {shelves.map((shelf) => (
        <ShelfSection key={shelf.key} shelf={shelf} />
      ))}
    </div>
  );
}
