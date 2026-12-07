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

export function QueueList({ compact = false }: { compact?: boolean }) {
  const queue = useQuery({ queryKey: libraryKeys.queue(), queryFn: queueService.list });
  const queryClient = useQueryClient();
  const removeAt = useLibraryStore((state) => state.removeFromQueueAt);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const reorder = async (from: number, to: number) => {
    try {
      await queueService.reorder(from, to);
    } catch (error) {
      useToastStore.getState().push(error instanceof Error ? error.message : "Could not reorder queue.");
    }
    await queryClient.invalidateQueries({ queryKey: libraryKeys.queue() });
  };
  if (queue.isPending) return <LoadingState rows={3} />;
  if (queue.isError) return <EmptyState icon={ListMusic} title="Could not load queue" description={queue.error instanceof Error ? queue.error.message : "Try again."} />;
  const entries = queue.data.entries;
  if (entries.length === 0) return <EmptyState icon={ListMusic} title="Queue is empty" description="Add tracks from any list — open a track's menu and choose “Add to queue”." />;
  return <div><ul className="space-y-[2px]">{entries.map((entry, index) => {
    const current = queue.data.currentIndex === index;
    const shape = entries.length === 1
      ? "rounded-[20px]"
      : index === 0
        ? "rounded-t-[20px] rounded-b-[6px]"
        : index === entries.length - 1
          ? "rounded-t-[6px] rounded-b-[20px]"
          : "rounded-[6px]";
    return <li key={`${entry.trackId}-${index}`} className={`group flex min-h-[64px] items-center gap-2.5 ${shape} ${current ? "bg-[var(--accent-container)]" : "bg-surface-container"} px-2.5 py-2 transition-colors hover:bg-hover`} aria-current={current ? "true" : undefined}>
      <IconButton label={`Play ${entry.title}`} icon={<Play size={13} fill={current ? "currentColor" : "none"} />} size="sm" tooltip={false} onClick={() => void playQueue(index)} className={current ? "text-[var(--on-accent-container)]" : ""} />
      <Artwork src={entry.artworkUrl} alt="" className="h-11 w-11 shrink-0 rounded-[4px]" />
      <div className="min-w-0 flex-1"><p className={`truncate text-[14px] font-medium ${current ? "text-[var(--on-accent-container)]" : "text-ink"}`}>{entry.title}</p><p className={`truncate text-[12px] ${current ? "text-[color-mix(in_srgb,var(--on-accent-container)_78%,transparent)]" : "text-ink-2"}`}>{entry.artist}{!entry.isLocal && entry.provider ? ` · ${entry.provider}` : ""}</p></div>
      <span className={`shrink-0 text-[11px] tabular-nums ${current ? "text-[var(--on-accent-container)]" : "text-ink-3"}`}>{formatDuration(entry.durationMs)}</span>
      {!compact && <div className="flex"><IconButton label={`Move ${entry.title} up`} icon={<ArrowUp size={13} />} size="sm" tooltip={false} disabled={index === 0} onClick={() => void reorder(index, index - 1)} /><IconButton label={`Move ${entry.title} down`} icon={<ArrowDown size={13} />} size="sm" tooltip={false} disabled={index === entries.length - 1} onClick={() => void reorder(index, index + 1)} /></div>}
      <IconButton label={`Remove ${entry.title} from queue`} icon={<X size={14} />} size="sm" tooltip={false} onClick={() => void removeAt(index)} className={compact ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"} />
    </li>;
  })}</ul><p className="mt-4 flex items-center gap-1.5 px-2 text-[11px] text-ink-3"><Trash2 size={11} strokeWidth={1.8} aria-hidden />The native queue preserves these tracks between sessions.</p></div>;
}
