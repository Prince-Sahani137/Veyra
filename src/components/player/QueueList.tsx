import { ArrowDown, ArrowUp, ListMusic, Play, Trash2, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Artwork } from "@/components/artwork/Artwork";
import { EmptyState } from "@/components/common/EmptyState";
import { IconButton } from "@/components/common/IconButton";
import { LoadingState } from "@/components/common/LoadingState";
import { queueService } from "@/services/queue";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { formatDuration } from "@/utils/format";
import { shuffled } from "@/utils/discovery";

export function QueueList({ compact = false }: { compact?: boolean }) {
  const queue = useQuery({ queryKey: libraryKeys.queue(), queryFn: queueService.list });
  const queryClient = useQueryClient();
  const removeAt = useLibraryStore((state) => state.removeFromQueueAt);
  const shuffleQueue = useLibraryStore((state) => state.shuffleQueue);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const pushToast = useToastStore((state) => state.push);
  const reorder = async (from: number, to: number) => {
    try {
      await queueService.reorder(from, to);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not reorder queue.");
    }
    await queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
  };
  const handleShuffle = async () => {
    const entries = queue.data?.entries ?? [];
    if (entries.length <= 1) return;
    const previousEntries = [...entries];
    const currentIndex = queue.data?.currentIndex ?? null;
    const startIndex = (currentIndex ?? -1) + 1;
    const toShuffle = previousEntries.slice(startIndex);
    if (toShuffle.length <= 1) return;
    const shuffledRefs = shuffled(toShuffle.map((e) => ({ kind: "local" as const, trackId: e.trackId })));
    // Optimistic update: keep current + played tracks at top, shuffle only upcoming
    queryClient.setQueryData(libraryKeys.queue(), (old: typeof queue.data) => {
      if (!old) return old;
      const newEntries = [
        ...old.entries.slice(0, startIndex),
        ...shuffledRefs.map((ref, idx) => {
          const original = toShuffle.find((e) => e && e.trackId === (ref.kind === "local" ? ref.trackId : ""));
          return original ? { ...original, position: startIndex + idx } : null;
        }).filter((e): e is NonNullable<typeof e> => e !== null),
      ];
      const currentEntry = currentIndex != null ? old.entries[currentIndex] : null;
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
        return { ...old, entries: previousEntries, currentIndex: old.currentIndex };
      });
      pushToast(error instanceof Error ? error.message : "Could not shuffle queue");
    }
  };
  if (queue.isPending) return <LoadingState rows={3} />;
  if (queue.isError) return <EmptyState icon={ListMusic} title="Could not load queue" description={queue.error instanceof Error ? queue.error.message : "Try again."} />;
  const entries = queue.data.entries;
  if (entries.length === 0) return <EmptyState icon={ListMusic} title="Queue is empty" description="Add tracks from any list — open a track's menu and choose “Add to queue”." />;
  return (
    <div>
      {!compact && entries.length > 1 && (
        <button
          type="button"
          onClick={handleShuffle}
          className="mb-2 flex items-center gap-1.5 px-3 py-1.5 text-[12px] text-ink-2 hover:text-ink transition-colors"
        >
          <X size={14} strokeWidth={1.8} aria-hidden className="text-ink-3" />
          Shuffle queue
        </button>
      )}
      <ul className="space-y-0.5">
        {entries.map((entry, index) => {
          const current = queue.data.currentIndex === index;
          return (
            <li key={`${entry.trackId}-${index}`} className="group flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-hover" aria-current={current ? "true" : undefined}>
              <IconButton label={`Play ${entry.title}`} icon={<Play size={12} fill={current ? "currentColor" : "none"} />} size="sm" tooltip={false} onClick={() => void playQueue(index)} className={current ? "text-accent" : ""} />
              <Artwork src={entry.artworkUrl} alt="" className="h-9 w-9 shrink-0 rounded-[5px]" />
              <div className="min-w-0 flex-1"><p className="truncate text-[12.5px] text-ink">{entry.title}</p><p className="truncate text-[11px] text-ink-3">{entry.artist}{!entry.isLocal && entry.provider ? ` · ${entry.provider}` : ""}</p></div>
              <span className="shrink-0 text-[11px] tabular-nums text-ink-3">{formatDuration(entry.durationMs)}</span>
              {!compact && <div className="flex"><IconButton label={`Move ${entry.title} up`} icon={<ArrowUp size={13} />} size="sm" tooltip={false} disabled={index === 0} onClick={() => void reorder(index, index - 1)} /><IconButton label={`Move ${entry.title} down`} icon={<ArrowDown size={13} />} size="sm" tooltip={false} disabled={index === entries.length - 1} onClick={() => void reorder(index, index + 1)} /></div>}
              <IconButton label={`Remove ${entry.title} from queue`} icon={<X size={14} />} size="sm" tooltip={false} onClick={() => void removeAt(index)} className={compact ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"} />
            </li>
          );
        })}
      </ul>
      <p className="mt-4 flex items-center gap-1.5 px-2 text-[11px] text-ink-3"><Trash2 size={11} strokeWidth={1.8} aria-hidden />The native queue preserves these tracks between sessions.</p>
    </div>
  );
}
