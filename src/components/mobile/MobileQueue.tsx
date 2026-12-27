import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import {
  Equalizer,
  MobileEmpty,
  MobileScreen,
  SkeletonList,
  SymbolIcon,
} from "@/components/mobile/MobileUI";
import { PullToRefresh } from "@/components/mobile/PullToRefresh";
import { queueService } from "@/services/queue";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { useUiStore } from "@/stores/uiStore";
import { formatTotalDuration } from "@/utils/format";
import { formatClock } from "@/utils/mobileFormat";
import { shuffled } from "@/utils/discovery";

/** Queue screen: now playing, reorderable up-next list, save/clear actions. */
export function MobileQueueScreen() {
  const queue = useQuery({ queryKey: libraryKeys.queue(), queryFn: queueService.list });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pushToast = useToastStore((state) => state.push);
  const removeAt = useLibraryStore((state) => state.removeFromQueueAt);
  const clearQueue = useLibraryStore((state) => state.clearQueue);
  const shuffleQueue = useLibraryStore((state) => state.shuffleQueue);
  const hydrateSocial = useLibraryStore((state) => state.hydrateSocial);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const current = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const source = usePlayerStore((state) => state.snapshot.source);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [visibleCount, setVisibleCount] = useState(40);

  const entries = queue.data?.entries ?? [];
  const visibleEntries = entries.slice(0, visibleCount);
  const currentIndex = queue.data?.currentIndex ?? null;
  const total = entries.reduce((sum, entry) => sum + entry.durationMs, 0);
  const playing = status === "playing" || status === "buffering";

  const handleShuffle = async () => {
    if (entries.length <= 1) return;
    const previousEntries = [...entries];
    const startIndex = (currentIndex ?? -1) + 1;
    const toShuffle = previousEntries.slice(startIndex);
    if (toShuffle.length <= 1) return;
    const shuffledRefs = shuffled(toShuffle.map((e) => ({ kind: "local" as const, trackId: e.trackId })));
    // Optimistic update: immediately show shuffled order (keep current + played tracks at top)
    queryClient.setQueryData(libraryKeys.queue(), (old: typeof queue.data) => {
      if (!old) return old;
      const newEntries = [
        ...old.entries.slice(0, startIndex),
        ...shuffledRefs.map((ref, idx) => {
          const original = toShuffle.find((e) => e && e.trackId === (ref.kind === "local" ? ref.trackId : ""));
          return original ? { ...original, position: startIndex + idx } : null;
        }).filter((e): e is NonNullable<typeof e> => e !== null),
      ];
      const currentEntry = currentIndex !== null ? old.entries[currentIndex] : null;
      const newCurrentIndex = currentEntry != null ? newEntries.findIndex((e) => e.trackId === currentEntry.trackId) : -1;
      return { ...old, entries: newEntries, currentIndex: newCurrentIndex >= 0 ? newCurrentIndex : null };
    });
    try {
      const success = await shuffleQueue();
      if (!success) throw new Error("Shuffle failed");
      await queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
    } catch (error) {
      // Rollback on error
      queryClient.setQueryData(libraryKeys.queue(), (old: typeof queue.data) => {
        if (!old) return old;
        return { ...old, entries: previousEntries, currentIndex };
      });
      pushToast(error instanceof Error ? error.message : "Could not shuffle queue");
    }
  };

  const refreshQueue = async () => {
    try {
      await queue.refetch();
      queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
      pushToast("Refreshed");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not refresh");
    }
  };

  const reorder = async (from: number, to: number) => {
    try {
      await queueService.reorder(from, to);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not reorder queue.");
    }
    await queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
  };

  const saveQueue = async () => {
    if (saving || entries.length === 0) return;
    setSaving(true);
    try {
      const playlist = await queueService.saveAsPlaylist(`Queue · ${new Date().toLocaleDateString()}`);
      await hydrateSocial();
      pushToast("Queue saved as a playlist");
      navigate(`/playlist/${playlist.id}`);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not save the queue.");
    } finally {
      setSaving(false);
    }
  };

  const rowMenu = (index: number): MenuItem[] => [
    { id: "play", label: "Play now", onSelect: () => void playQueue(index) },
    { id: "up", label: "Move up", disabled: index === 0, onSelect: () => void reorder(index, index - 1) },
    {
      id: "down",
      label: "Move down",
      disabled: index === entries.length - 1,
      onSelect: () => void reorder(index, index + 1),
    },
    { id: "remove", label: "Remove", danger: true, separatorBefore: true, onSelect: () => void removeAt(index) },
  ];

  return (
    <MobileScreen
      title="Queue"
      bodyClassName="stitch-screen-body--compact"
      actions={
        <>
          <Link to="/settings" aria-label="Settings" className="stitch-icon-btn">
            <SymbolIcon name="tune" className="text-[22px]" />
          </Link>
          <DropdownMenu
            align="end"
          items={[
            { id: "save", label: saving ? "Saving…" : "Save as playlist", disabled: saving || entries.length === 0, onSelect: () => void saveQueue() },
            { id: "search", label: "Search", onSelect: () => navigate("/search") },
            { id: "settings", label: "Settings", onSelect: () => navigate("/settings") },
          ]}
            trigger={(props) => (
              <button {...props} type="button" aria-label="Queue options" className="stitch-icon-btn">
                <SymbolIcon name="more_vert" className="text-[22px]" />
              </button>
            )}
          />
        </>
      }
    >
      <PullToRefresh onRefresh={refreshQueue}>
        <section aria-labelledby="queue-now" className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 id="queue-now" className="stitch-overline text-accent">
            Now Playing
          </h2>
          <div className="flex items-center gap-2 text-accent">
            <SymbolIcon name="shuffle" className="text-[18px]" />
            <SymbolIcon name="repeat" className="text-[18px]" />
          </div>
        </div>
        <button
          type="button"
          onClick={() => current && setNowPlayingOpen(true)}
          className="stitch-inset-card text-left"
          aria-label={current ? `Now playing ${current.title}` : "Nothing playing"}
        >
          <Artwork src={current?.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[4px]" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="stitch-title-md truncate">{current?.title ?? "Nothing playing"}</span>
            <span className="stitch-body-sm truncate">
              {current ? `${current.artist}${source ? ` · ${source}` : ""}` : "Pick a song to start the queue"}
            </span>
          </span>
          {current ? (
            <span className="flex shrink-0 items-center gap-2 text-accent">
              {playing && <Equalizer />}
              <QueueClock />
            </span>
          ) : null}
        </button>
      </section>

      <section aria-labelledby="queue-upnext" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2 id="queue-upnext" className="stitch-headline-md">
              Up Next
            </h2>
            <span className="stitch-mono-sm shrink-0">
              {entries.length} {entries.length === 1 ? "track" : "tracks"}
              {total > 0 ? ` · ${formatTotalDuration(total)}` : ""}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={entries.length <= 1}
              onClick={handleShuffle}
              className="stitch-glass-chip disabled:opacity-45"
              aria-label="Shuffle queue"
            >
              <SymbolIcon name="shuffle" className="text-[16px]" />
              Shuffle
            </button>
            <button
              type="button"
              disabled={entries.length === 0}
              onClick={() => setConfirmClear(true)}
              className="stitch-glass-chip disabled:opacity-45"
            >
              <SymbolIcon name="delete_sweep" className="text-[16px]" />
              Clear
            </button>
          </div>
        </div>

        {queue.isPending ? (
          <SkeletonList rows={4} />
        ) : queue.isError ? (
          <MobileEmpty
            icon="cloud_off"
            title="Could not load the queue"
            description={queue.error instanceof Error ? queue.error.message : "Try again in a moment."}
          />
        ) : entries.length === 0 ? (
          <MobileEmpty
            icon="queue_music"
            title="Your queue is empty"
            description="Pick a song, open its menu and choose “Add to queue” — it shows up here."
          />
        ) : (
          <ul className="flex flex-col gap-1">
            {visibleEntries.map((entry, index) => {
              const isCurrent = currentIndex === index;
              return (
                <li key={`${entry.trackId}-${index}`} aria-current={isCurrent ? "true" : undefined}>
                  <div className="stitch-list-row">
                    <button
                      type="button"
                      onClick={() => void playQueue(index)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      aria-label={`Play ${entry.title}`}
                    >
                      <Artwork src={entry.artworkUrl} alt="" className="h-11 w-11 shrink-0 rounded-[4px]" />
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate ${isCurrent ? "stitch-title-md text-accent" : "stitch-title-md"}`}>
                          {entry.title}
                        </span>
                        <span className="stitch-body-sm block truncate">
                          {entry.artist}
                          {!entry.isLocal && entry.provider ? ` · ${entry.provider}` : ""}
                        </span>
                      </span>
                    </button>
                    <DropdownMenu
                      align="end"
                      items={rowMenu(index)}
                      trigger={(props) => (
                        <button
                          {...props}
                          type="button"
                          aria-label={`Options for ${entry.title}`}
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-3"
                        >
                          <SymbolIcon name="more_vert" className="text-[19px]" />
                        </button>
                      )}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {entries.length > visibleCount && (
          <button
            type="button"
            onClick={() => setVisibleCount((count) => Math.min(entries.length, count + 40))}
            className="stitch-glass-chip mx-auto"
          >
            Show more ({entries.length - visibleCount} remaining)
          </button>
        )}
        {entries.length > 0 && (
          <p className="stitch-caption-3 flex items-center gap-1.5">
            <SymbolIcon name="info" className="text-[14px]" />
            The queue persists between sessions.
          </p>
        )}
      </section>
      </PullToRefresh>
      <Modal
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="Clear the queue?"
        description="This removes the upcoming queue. It does not delete music or saved playlists."
        footer={
          <>
            <Button size="sm" onClick={() => setConfirmClear(false)}>Keep queue</Button>
            <Button size="sm" variant="danger" onClick={() => { void clearQueue().then(() => { setConfirmClear(false); void queryClient.invalidateQueries({ queryKey: libraryKeys.queue() }); }); }}>Clear queue</Button>
          </>
        }
      >
        <p className="text-[12px] leading-relaxed text-ink-2">You can add songs again at any time.</p>
      </Modal>
    </MobileScreen>
  );
}

function QueueClock() {
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  return <span className="stitch-mono-sm text-accent">{formatClock(positionMs)}</span>;
}
