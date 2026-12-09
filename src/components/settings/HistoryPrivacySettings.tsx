import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  const [savingPreference, setSavingPreference] = useState(false);
  const historyPreference = useQuery({
    queryKey: ["history-enabled"],
    queryFn: historyService.recordingEnabled,
    staleTime: Infinity,
    retry: false,
  });
  const historyEnabled = historyPreference.data ?? true;

  const setHistoryEnabled = async (enabled: boolean) => {
    if (savingPreference) return;
    setSavingPreference(true);
    try {
      const saved = await historyService.setRecordingEnabled(enabled);
      queryClient.setQueryData(["history-enabled"], saved);
      pushToast(saved ? "Listening history enabled" : "Listening history paused");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not update listening history");
    } finally {
      setSavingPreference(false);
    }
  };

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
      <div className={compact ? "flex items-center justify-between gap-4 rounded-lg bg-panel p-3" : "flex max-w-[620px] items-center justify-between gap-6 border-b border-line/40 py-3"}>
        <span className="min-w-0">
          <span className={compact ? "block stitch-title-md" : "block text-[12.5px] font-medium text-ink"}>Save listening history</span>
          <span className={compact ? "block stitch-caption leading-relaxed" : "mt-0.5 block text-[11.5px] leading-relaxed text-ink-3"}>
            {historyEnabled
              ? "New listening sessions are saved locally and used for Stats and Made for You."
              : "New listening sessions are not saved. Existing history remains until you clear it."}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={historyEnabled}
          aria-label="Save listening history"
          disabled={savingPreference || historyPreference.isPending || historyPreference.isError}
          onClick={() => void setHistoryEnabled(!historyEnabled)}
          className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-45 ${historyEnabled ? "border-accent bg-accent" : "border-line-strong bg-panel-2"}`}
        >
          <span className={`absolute top-[3px] h-[19px] w-[19px] rounded-full bg-white shadow-sm transition-transform ${historyEnabled ? "translate-x-[23px]" : "translate-x-[3px]"}`} />
        </button>
      </div>
      <p className={compact ? "mt-3 stitch-caption leading-relaxed" : "mt-3 max-w-[560px] text-[12px] leading-relaxed text-ink-3"}>
        Listening history and recent searches stay on this device. Recent searches provide search suggestions; listening history powers Stats and personal recommendations.
        {historyPreference.isError ? " The recording preference could not be loaded, so it was left unchanged." : ""}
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
