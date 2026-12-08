import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { historyService } from "@/services/history";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";

type ClearIntent = "history" | "searches" | null;

/** Local-only history controls backed by the Rust history commands. */
export function HistoryPrivacySettings({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const [intent, setIntent] = useState<ClearIntent>(null);
  const [pending, setPending] = useState(false);

  const clear = async () => {
    if (!intent || pending) return;
    setPending(true);
    try {
      if (intent === "history") {
        await historyService.clearPlayed();
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: libraryKeys.history() }),
          queryClient.invalidateQueries({ queryKey: libraryKeys.playStats() }),
          queryClient.invalidateQueries({ queryKey: ["recommend", "shelves"] }),
        ]);
        pushToast("Listening history cleared");
      } else {
        await historyService.clearSearches();
        useLibraryStore.setState({ recentSearches: [] });
        await queryClient.invalidateQueries({ queryKey: libraryKeys.searches() });
        pushToast("Recent searches cleared");
      }
      setIntent(null);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not clear this data");
    } finally {
      setPending(false);
    }
  };

  const rowClass = compact
    ? "flex items-center justify-between gap-3 rounded-lg bg-panel p-3"
    : "flex items-center justify-between gap-6 border-b border-line/40 py-3 last:border-0";

  return (
    <div>
      <p className={compact ? "stitch-caption leading-relaxed" : "max-w-[560px] text-[12px] leading-relaxed text-ink-3"}>
        Veyra keeps listening history and recent searches on this device. Listening history powers Stats and personal recommendations; search history provides recent-search suggestions.
      </p>
      <div className={compact ? "mt-3 flex flex-col gap-2" : "mt-3 max-w-[620px] divide-y divide-line/40 border-t border-line/50"}>
        <div className={rowClass}>
          <span className="min-w-0">
            <span className={compact ? "block stitch-title-md" : "block text-[12.5px] font-medium text-ink"}>Listening history</span>
            <span className={compact ? "block stitch-caption" : "mt-0.5 block text-[11.5px] text-ink-3"}>Remove saved play sessions and listening stats</span>
          </span>
          <Button size="sm" variant="danger" onClick={() => setIntent("history")}>Clear</Button>
        </div>
        <div className={rowClass}>
          <span className="min-w-0">
            <span className={compact ? "block stitch-title-md" : "block text-[12.5px] font-medium text-ink"}>Recent searches</span>
            <span className={compact ? "block stitch-caption" : "mt-0.5 block text-[11.5px] text-ink-3"}>Remove saved search suggestions</span>
          </span>
          <Button size="sm" variant="danger" onClick={() => setIntent("searches")}>Clear</Button>
        </div>
      </div>

      <Modal
        open={intent !== null}
        onClose={() => { if (!pending) setIntent(null); }}
        title={intent === "history" ? "Clear listening history?" : "Clear recent searches?"}
        description={intent === "history"
          ? "This removes saved play sessions and recalculates local listening stats and recommendations. Your music files and playlists are not deleted."
          : "This removes saved search suggestions. Your library, playlists and listening history are not affected."}
        footer={(
          <>
            <Button size="sm" onClick={() => setIntent(null)} disabled={pending}>Cancel</Button>
            <Button size="sm" variant="danger" onClick={() => void clear()} disabled={pending}>
              {pending ? "Clearing…" : "Clear data"}
            </Button>
          </>
        )}
      >
        <p className="text-[12px] leading-relaxed text-ink-2">This action cannot be undone.</p>
      </Modal>
    </div>
  );
}
